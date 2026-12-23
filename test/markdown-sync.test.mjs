// 同步核心（plugin/lib/text/sync.mjs）：人打字、别人同时改、请求丢失和迟到。
import assert from 'node:assert/strict';
import test from 'node:test';
import { fromEditor, toEditor } from '../plugin/lib/text/sync.mjs';
import { random } from './support/random.mjs';
import { serverEdit, world } from './support/sync-world.mjs';

/** 人在编辑器里打字：在第一处 `after` 后面插进 `text`。 */
const type = (w, after, text) => {
  const at = w.editor.text().indexOf(after);
  assert.ok(at >= 0, `找不到「${after}」`);
  w.editor.replace(at + after.length, at + after.length, text);
  w.sync.edited();
};
const settled = async (w) => {
  await w.clock.run();
  assert.equal(w.sync.state().status, 'saved');
  assert.equal(w.editor.text(), toEditor(w.server.now().text), '两边要一致');
};

test('停手一会儿交一次；一直打字也最多攒到上限就交', async () => {
  const w = world({ raw: '甲\n' });
  type(w, '甲', '一');
  await w.clock.run(700);
  assert.equal(w.stats.writes, 0);
  await w.clock.run(900);
  assert.equal(w.stats.writes, 1);
  await settled(w);
  // 每 0.5 秒打一个字：停不下来，但每 5 秒要交一次。
  const before = w.stats.writes;
  for (let i = 0; i < 24; i += 1) {
    type(w, '甲', '字');
    await w.clock.run(w.clock.now() + 500);
  }
  assert.ok(w.stats.writes - before >= 2, `12 秒里交了 ${w.stats.writes - before} 次`);
  await settled(w);
});

test('助手同时改别处：两边都在；套进编辑器的只是改到的那几个字', async () => {
  const w = world({ raw: '第一段。\n\n第二段。\n' });
  type(w, '第一段', '（我写的）');
  serverEdit(w.server, 'agent', (text) => text.replace('第二段。', '第二段，助手补了一句。'));
  await settled(w);
  assert.equal(w.editor.text(), '第一段（我写的）。\n\n第二段，助手补了一句。\n');
  assert.deepEqual(w.editor.log.map(({ changes, meta }) => [changes.map((one) => one.insert), meta.actor]), [[['，助手补了一句'], 'agent']]);
});

test('改到同一句：两边都留，标成一处冲突；留这份、留那份', async () => {
  for (const side of ['mine', 'theirs']) {
    const w = world({ raw: '# 题\n\n周五发布。\n\n结尾。\n' });
    type(w, '周', '一或周');
    serverEdit(w.server, 'agent', (text) => text.replace('周五发布。', '下周二发布。'));
    await settled(w);
    const [conflict, ...rest] = w.sync.conflicts();
    assert.equal(rest.length, 0);
    assert.deepEqual([conflict.mine, conflict.theirs], ['周一或周五发布。\n', '下周二发布。\n']);
    const marked = w.editor.text().slice(conflict.from, conflict.to);
    assert.ok(marked.includes('周一或周五发布。') && marked.includes('下周二发布。'), marked);
    // 在冲突前面打字，标记跟着走。
    type(w, '# 题', '目');
    assert.equal(w.editor.text().slice(...[w.sync.conflicts()[0].from, w.sync.conflicts()[0].to]), marked);
    assert.equal(w.sync.resolve(conflict.id, side), true);
    await settled(w);
    assert.equal(w.editor.text(), `# 题目\n\n${side === 'mine' ? '周一或周五发布。' : '下周二发布。'}\n\n结尾。\n`);
    assert.deepEqual(w.sync.state().conflicts, []);
  }
});

test('人自己把冲突改成其中一份，标记跟着消失', async () => {
  const w = world({ raw: '周五发布。\n' });
  type(w, '周', '末周');
  serverEdit(w.server, 'agent', () => '下周二发布。\n');
  await settled(w);
  const [conflict] = w.sync.conflicts();
  w.editor.replace(conflict.from, conflict.to, '下周二发布。\n');
  w.sync.edited();
  assert.deepEqual(w.sync.conflicts(), []);
});

test('一边删掉、一边改了：改的那份留着并标出来，可以选删掉', async () => {
  const w = world({ raw: '头。\n\n要删的一句。\n\n尾。\n' });
  w.editor.replace(4, 12, '');
  w.sync.edited();
  serverEdit(w.server, 'agent', (text) => text.replace('要删的一句。', '要删的一句，改过了。'));
  await settled(w);
  const [conflict] = w.sync.conflicts();
  assert.ok(w.editor.text().slice(conflict.from, conflict.to).includes('改过了'), JSON.stringify(conflict));
  assert.equal(w.sync.resolve(conflict.id, 'mine'), true);
  await settled(w);
  assert.ok(!w.editor.text().includes('改过了'));
});

test('回执丢了：用同一个 writeId 重发，不会写两遍', async () => {
  const w = world({ raw: '甲\n', rng: random(1), chance: { lostResponse: 1 }, delay: 50 });
  w.server.publish = () => {};
  type(w, '甲', '乙');
  await w.clock.run(w.clock.now() + 3000);
  assert.equal(w.server.now().text, '甲乙\n');
  assert.equal(w.sync.state().status, 'offline');
  type(w, '甲乙', '丙');
  assert.ok(w.stats.writes >= 2);
});

test('回执丢了、事件先到：按自己的事件认作写成了', async () => {
  const w = world({ raw: '甲\n', rng: random(2), chance: { lostResponse: 1 }, delay: 20 });
  type(w, '甲', '乙');
  await settled(w);
  assert.equal(w.server.now().text, '甲乙\n');
});

test('写进去了、回执丢了、服务重启过，人又接着打：已经写进去的字不出现第二遍', async () => {
  const w = world({ raw: '开头。\n' });
  const write = w.server.write;
  let first = true;
  w.server.write = (request) => {
    const receipt = write(request);
    if (!first) return receipt;
    first = false;
    w.server.restart();
    throw new Error('回执没回来');
  };
  w.server.publish = () => {};
  type(w, '开头', '甲');
  await w.clock.run(900);
  type(w, '开头甲', '乙');
  await settled(w);
  assert.equal(w.editor.text(), '开头甲乙。\n');
  assert.deepEqual(w.sync.state().conflicts, []);
});

// 「写进去没有」猜错时只许多出一份，不许删掉人的字：别人新写的话里恰好有同样的字，不能当成自己那次写进去了。
for (const [name, typed, theirs] of [
  ['别处加了含同样几个字的话', '好的', '今天很好，是的。'],
  ['同一行后面加了含同样几个字的话', '好的', null],
  ['别处本来就有一模一样的一行', '- 好的\n', '- 好的，收到。'],
]) {
  test(`请求没发到、服务重启、${name}：人打的字还在`, async () => {
    const raw = typed.startsWith('-') ? '- 好的\n\n结尾。\n' : '甲。\n\n结尾。\n';
    const w = world({ raw });
    const write = w.server.write;
    let first = true;
    w.server.write = (request) => {
      if (!first) return write(request);
      first = false;
      w.server.restart();
      if (theirs === null) serverEdit(w.server, 'agent', (text) => text.replace('甲。', '甲。很好，是的。'));
      else serverEdit(w.server, 'agent', (text) => `${text}${theirs}\n`);
      throw new Error('请求没到');
    };
    w.server.publish = () => {};
    const at = typed.startsWith('-') ? w.editor.text().indexOf('结尾') : 1;
    w.editor.replace(at, at, typed);
    w.sync.edited();
    await settled(w);
    const count = (text) => text.split(typed.trim()).length - 1;
    const wanted = count(raw) + 1 + (theirs?.includes(typed.trim()) ? 1 : 0);
    assert.ok(count(w.editor.text()) >= wanted, `「${typed.trim()}」应有至少 ${wanted} 处：${JSON.stringify(w.editor.text())}`);
  });
}

// 空行、分隔线、空的列表项，别人随手就能写出一样的，不能拿来证明自己那次写进去了。
for (const [name, typed] of [['一个空行', '\n'], ['一条分隔线', '---\n'], ['一个空列表项', '- \n']]) {
  test(`请求没发到、服务重启、只打了${name}，别人在别处也写了一样的：人打的还在`, async () => {
    const w = world({ raw: '甲。\n乙。\n' });
    const write = w.server.write;
    let first = true;
    w.server.write = (request) => {
      if (!first) return write(request);
      first = false;
      w.server.restart();
      serverEdit(w.server, 'agent', (text) => `${text}${typed}丙。\n`);
      throw new Error('请求没到');
    };
    w.server.publish = () => {};
    const at = w.editor.text().indexOf('乙');
    w.editor.replace(at, at, typed);
    w.sync.edited();
    await settled(w);
    assert.equal(w.editor.text(), `甲。\n${typed}乙。\n${typed}丙。\n`);
  });
}

test('组字中：不套远端改动，也不把拼音交上去；上屏后两边都在', async () => {
  const w = world({ raw: '第一段。\n\n第二段。\n' });
  const at = '第一段'.length;
  w.editor.setComposing(true);
  w.editor.replace(at, at, 'zhong');
  w.sync.edited();
  serverEdit(w.server, 'agent', (text) => text.replace('第二段', '第二段（助手）'));
  await w.clock.run();
  assert.equal(w.stats.writes, 0);
  assert.equal(w.editor.text(), '第一段zhong。\n\n第二段。\n');
  assert.equal(w.sync.resolve('没有', 'mine'), false);
  w.editor.replace(at, at + 5, '中');
  w.editor.setComposing(false);
  w.sync.edited();
  w.sync.composed();
  await settled(w);
  assert.equal(w.editor.text(), '第一段中。\n\n第二段（助手）。\n');
});

test('换行符：没改到的行原样，改了的行沿用原来的，新行用多数的那种', async () => {
  assert.equal(fromEditor('a\r\nb\nc\r\n', 'a\nB\nc\n'), 'a\r\nB\nc\r\n');
  assert.equal(fromEditor('a\r\nb\r\n', 'a\nx\nb\n'), 'a\r\nx\r\nb\r\n');
  assert.equal(fromEditor('a\rb\rc', 'a\nb2\nc'), 'a\rb2\rc');
  assert.equal(fromEditor('a\r\nb', 'a\nb\n'), 'a\r\nb\r\n');
  assert.equal(fromEditor('a\r\nb\r\n', 'a\nb'), 'a\r\nb');
  for (const raw of ['', '\n\n\n', '\r\n\r\n', 'a\r\nb\nc\rd', '🙂\r\n　\r\n\ttab  \r\n', 'x\u2028y\r\n']) assert.equal(fromEditor(raw, toEditor(raw)), raw, JSON.stringify(raw));
  const w = world({ raw: '甲\r\n乙\n丙\r\n\r\n丁' });
  type(w, '丙', '！');
  serverEdit(w.server, 'agent', (text) => text.replace('甲', '甲甲'));
  await settled(w);
  assert.equal(w.server.now().text, '甲甲\r\n乙\n丙！\r\n\r\n丁');
});

test('服务端拒收（太大之类）不反复重交，人再改了才再试', async () => {
  const w = world({ raw: '甲\n' });
  const write = w.server.write;
  w.server.write = () => {
    throw Object.assign(new Error('太大'), { code: 'invalid' });
  };
  type(w, '甲', '乙');
  await w.clock.run();
  assert.deepEqual([w.stats.writes, w.sync.state().status, w.sync.state().error.code], [1, 'error', 'invalid']);
  // 这时别人改了文件：照样套进来，但不趁机把拒收过的那份再交一遍。
  serverEdit(w.server, 'agent', (text) => text + '丁\n');
  await w.clock.run();
  assert.deepEqual([w.stats.writes, w.editor.text()], [1, '甲乙\n丁\n']);
  w.server.write = write;
  type(w, '甲乙', '丙');
  await settled(w);
});

test('文件删掉了：不把手上的字当空文件合并掉，也不再交', async () => {
  const w = world({ raw: '甲\n' });
  type(w, '甲', '乙');
  w.sync.remote({ text: null, hash: null, seq: 5, epoch: 'e1', actor: 'external' });
  await w.clock.run();
  assert.deepEqual([w.stats.writes, w.sync.state().status, w.editor.text()], [0, 'missing', '甲乙\n']);
});

test('页面要藏起来：立刻交；断网等重发时也立刻发', async () => {
  const w = world({ raw: '甲\n' });
  type(w, '甲', '乙');
  w.sync.flush();
  assert.equal(w.stats.writes, 1);
  await settled(w);
  const write = w.server.write;
  w.server.write = () => {
    throw new Error('断网');
  };
  type(w, '甲乙', '丙');
  await w.clock.run(w.clock.now() + 20_000);
  assert.equal(w.sync.state().status, 'offline');
  w.server.write = write;
  const before = w.stats.writes;
  w.sync.flush();
  assert.equal(w.stats.writes, before + 1);
  await settled(w);
});

// ---- 随机交错 ----

const FILLERS = ['甲', '乙', 'word', '🙂', '长'.repeat(40)];
const EOLS = ['\n', '\n', '\r\n'];

// 每段一行，开头「§i」是记号，段间空一行。
function makeDocument(rng, count) {
  const paragraphs = Array.from({ length: count }, (_, i) => `§${i} ${Array.from({ length: 2 + rng.int(4) }, () => rng.pick(FILLERS)).join(' ')} 。`);
  const eol = rng.next() < 0.5 ? () => rng.pick(EOLS) : () => '\n';
  let raw = paragraphs.map((line) => line + eol()).join(eol());
  if (rng.next() < 0.3) raw = raw.replace(/\r?\n$/, '');
  return raw;
}
const spaces = (text, from, to) => {
  const out = [];
  for (let at = text.indexOf(' ', from); at >= 0 && at < to; at = text.indexOf(' ', at + 1)) out.push(at);
  return out;
};
const paragraph = (text, i) => {
  const start = text.indexOf(`§${i} `);
  const end = text.indexOf('\n\n', start);
  return [start, end < 0 ? text.replace(/\n$/, '').length : end];
};
// 在 `text` 的第 `i` 段里挑一种改法，回答 { from, to, insert }。记号只在空格处插，删只删填充词，所以记号一个也不会被删掉或拆开。
function pickEdit(rng, text, i, token) {
  const [start, end] = paragraph(text, i);
  // 不在记号紧后面那个空格处动手：换行插在那里会让「§i 」找不到。
  const at = spaces(text, start + `§${i} `.length, end);
  const roll = rng.next();
  if (roll < 0.15) {
    const filler = rng.pick(FILLERS);
    const found = text.indexOf(` ${filler} `, start);
    if (found >= start + `§${i}`.length + 1 && found + filler.length + 1 < end) return { from: found, to: found + filler.length + 1, insert: '' };
  }
  const position = rng.pick(at);
  const id = token();
  return { from: position, to: position, insert: roll > 0.85 ? `\n续 ${id}` : ` ${id}` };
}
const applyEdit = (text, { from, to, insert }) => text.slice(0, from) + insert + text.slice(to);

/** 一场随机的合写。`pick(who)` 决定这一方能改哪几段。 */
async function scenario(seed, { paragraphs: count = 6, steps = 60, owner, chance = { lostRequest: 0.1, lostResponse: 0.15 }, words = null, restarts = 0.02 }) {
  const rng = random(seed);
  const raw = makeDocument(rng, count);
  const w = world({ raw, rng: random(seed + 1000), chance, delay: 900 });
  const tokens = [];
  let serial = 0;
  // `words`：插进去的字从这几个里挑（各方会撞上一样的字）；不给就每次一个独有的记号。
  const newId = (who) => (words ? rng.pick(words) : `${who}${(serial += 1)}`);
  const token = (who) => () => {
    const id = newId(who);
    tokens.push(id);
    return id;
  };
  const touched = new Set();
  const choose = (who) => {
    const i = rng.pick(owner(who, count));
    touched.add(i);
    return i;
  };
  const person = () => {
    const edit = pickEdit(rng, w.editor.text(), choose('person'), token('p'));
    w.editor.replace(edit.from, edit.to, edit.insert);
    w.sync.edited();
  };
  const compose = async () => {
    const [start, end] = paragraph(w.editor.text(), choose('person'));
    const at = rng.pick(spaces(w.editor.text(), start + 4, end));
    w.editor.setComposing(true);
    w.editor.replace(at, at, ' ¤pin');
    w.sync.edited();
    // 组字中间时间照走：远端改动、回执都可能到。
    await w.clock.run(w.clock.now() + rng.int(3000));
    w.editor.replace(at, at + 5, ` ${token('c')()}`);
    w.editor.setComposing(false);
    w.sync.edited();
    w.sync.composed();
  };
  const local = (who) => () => {
    const i = choose(who);
    serverEdit(w.server, who === 'external' ? 'external' : 'agent', (text) => applyEdit(text, pickEdit(rng, text, i, token(who[0]))));
  };
  // 整份重写：先读，过一阵带着读到的哈希写；变了就在新的上面重来。
  const rewrite = () => {
    const attempt = (left) => {
      const read = w.server.now().text;
      let next = toEditor(read);
      const ids = [];
      for (const i of [choose('rewrite'), choose('rewrite')]) {
        // 只记真的插进去的：这一下挑到删填充词时没有新记号。
        next = applyEdit(next, pickEdit(rng, next, i, () => {
          const id = newId('r');
          ids.push(id);
          return id;
        }));
      }
      w.clock.setTimeout(() => {
        if (w.server.now().text !== read) return void (left > 0 && attempt(left - 1));
        const written = fromEditor(read, next);
        w.server.commit(written, 'agent');
        tokens.push(...ids);
      }, rng.int(400));
    };
    attempt(3);
  };
  const moves = [
    [0.45, person], [0.08, compose], [0.15, local('agent')], [0.08, rewrite], [0.07, local('external')],
    [0.04, () => w.disconnect(500 + rng.int(3000))], [restarts, () => w.restart()], [0.03, () => w.sync.flush()],
  ];
  const total = moves.reduce((sum, [weight]) => sum + weight, 0);
  for (let step = 0; step < steps; step += 1) {
    let roll = rng.next() * total;
    const [, move] = moves.find(([weight]) => (roll -= weight) < 0) ?? moves[0];
    await move();
    assert.ok(!w.server.now().text.includes('¤'), '组字中的拼音不能交上去');
    await w.clock.run(w.clock.now() + rng.int(1200));
  }
  const at = { writes: w.stats.writes, published: w.stats.published };
  await w.clock.run(w.clock.now() + 600_000);
  if (w.clock.size() && process.env.DBG) { console.log(seed, w.sync.state(), w.stats, JSON.stringify(w.sync.base()), JSON.stringify(w.server.now()), JSON.stringify(w.editor.text())); process.exit(1); }
  assert.equal(w.clock.size(), 0, '人停手以后定时器要清空');
  assert.equal(w.sync.state().status, 'saved', `种子 ${seed}`);
  assert.equal(w.editor.text(), toEditor(w.server.now().text), `种子 ${seed}：两边要一致`);
  assert.ok(!w.server.now().text.includes('¤'));
  // 停手后只该把剩下的交完：次数不随远端改动数之外的东西涨。
  assert.ok(w.stats.writes - at.writes <= w.stats.published - at.published + 8, `种子 ${seed}：停手后交了 ${w.stats.writes - at.writes} 次`);
  return { w, raw, tokens, touched };
}

const occurrences = (text, id) => [...text.matchAll(new RegExp(`(?<![a-z0-9])${id}(?![0-9])`, 'g'))].map((match) => match.index);
// 人只改双数段，别人只改单数段：不该有冲突。
const APART = (who, count) => Array.from({ length: count }, (_, i) => i).filter((i) => i % 2 === (who === 'person' ? 0 : 1));
const ANYWHERE = (who, count) => Array.from({ length: count }, (_, i) => i);

test('随机交错，各改各的段：没有冲突，每个记号正好出现一次，别人没碰的行连换行符原样', async () => {
  const sum = { writes: 0, tokens: 0 };
  for (let seed = 1; seed <= 150; seed += 1) {
    const { w, raw, tokens, touched } = await scenario(seed, { owner: APART });
    const final = w.server.now().text;
    assert.equal(w.stats.conflicts.size, 0, `种子 ${seed}：${JSON.stringify([...w.stats.conflicts.values()][0])}`);
    for (const id of tokens) assert.equal(occurrences(final, id).length, 1, `种子 ${seed}：${id} 出现 ${occurrences(final, id).length} 次\n${final}`);
    for (const [line, i] of [...raw.matchAll(/§(\d+) [^\r\n]*(\r?\n)?/g)].map((match) => [match[0], Number(match[1])])) {
      if (!touched.has(i) && line.endsWith('\n')) assert.ok(final.includes(line), `种子 ${seed}：第 ${i} 段没人碰过，却变了`);
    }
    sum.writes += w.stats.writes;
    sum.tokens += tokens.length;
  }
  assert.ok(sum.writes > 1000 && sum.tokens > 4000, JSON.stringify(sum));
});

test('随机交错，随处改：每个记号都在；重复出现的落在标出来的冲突里', async () => {
  let conflicted = 0;
  for (let seed = 1; seed <= 150; seed += 1) {
    const { w, tokens } = await scenario(seed, { paragraphs: 3, owner: ANYWHERE });
    const text = w.editor.text();
    const marks = w.sync.conflicts();
    const reported = [...w.stats.conflicts.values()];
    if (reported.length > 0) conflicted += 1;
    for (const id of tokens) {
      const at = occurrences(text, id);
      assert.ok(at.length >= 1, `种子 ${seed}：${id} 丢了\n${text}`);
      if (at.length === 1) continue;
      assert.ok(reported.some((one) => occurrences(one.mine, id).length + occurrences(one.theirs, id).length > 0), `种子 ${seed}：${id} 重复了却没有报过冲突\n${text}`);
      assert.ok(at.some((position) => marks.some((one) => position >= one.from && position < one.to)), `种子 ${seed}：${id} 重复了，现在没有标记盖着它\n${text}`);
    }
  }
  assert.ok(conflicted > 30, `只有 ${conflicted} 个种子遇到冲突`);
});

test('随机交错，各方插的是同样几个字、服务常重启：每个字的个数只许多、不许少', async () => {
  const WORDS = ['好', '的', '是', '很'];
  const of = (text, word) => text.split(word).length - 1;
  for (let seed = 1; seed <= 150; seed += 1) {
    const { w, tokens } = await scenario(seed, { owner: APART, words: WORDS, restarts: 0.1, chance: { lostRequest: 0.25, lostResponse: 0.3 } });
    for (const word of WORDS) {
      const wanted = of(tokens.join(''), word);
      assert.ok(of(w.editor.text(), word) >= wanted, `种子 ${seed}：「${word}」插了 ${wanted} 次，只剩 ${of(w.editor.text(), word)} 个`);
    }
  }
});
