// 同步核心（plugin/lib/text/sync.mjs）：人打字、别人同时改、请求丢失和迟到。
import assert from 'node:assert/strict';
import test from 'node:test';
import { applyChanges, fromEditor, fromReceipt, spliceBetween, toEditor } from '../plugin/lib/text/sync.mjs';
import { recoverText } from '../plugin/view/host/capabilities/unsent-text.mjs';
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

test('写进去了、回执丢了，重启后模块不认得那个编号（如旧版本写的记录）：撞 409 重新合并，只会多出、不会少字', async () => {
  const w = world({ raw: '开头。\n' });
  const write = w.server.write;
  let first = true;
  w.server.write = (request) => {
    if (!first) return write(request);
    first = false;
    write(request);
    w.server.restart({ forget: true });
    serverEdit(w.server, 'agent', (text) => `${text}结尾。\n`);
    throw new Error('回执没回来');
  };
  w.server.publish = () => {};
  type(w, '开头', '甲');
  await settled(w);
  // 只会多出一份（两边改在挨着的行上，各留各的，标成冲突给人收拾），不会少字。
  assert.equal(w.sync.state().conflicts.length, 1);
  assert.equal(w.editor.text(), '开头甲。\n开头甲。\n结尾。\n');
  assert.equal(w.server.now().text, w.editor.text());
});

// 请求压根没到模块：别人新写的话里恰好有同样的字，不能当成自己那次写进去了。编号没记过，重发撞 409 后合并。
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
    assert.equal(count(w.editor.text()), wanted, `「${typed.trim()}」应正好 ${wanted} 处：${JSON.stringify(w.editor.text())}`);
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

test('以单独的 \\r 结尾的行后面接上空行：空行的换行也写成 \\r，不和它并成一个 \\r\\n', () => {
  const check = (raw, edited, written) => {
    assert.equal(toEditor(fromEditor(raw, edited)), edited);
    assert.equal(fromEditor(raw, edited), written);
  };
  check('a\rb\nc\n', 'a\n\nb\nc\n', 'a\r\rb\nc\n'); // 新插的空行
  check('a\rb\nc\n', 'a\n\n\n\nb\nc\n', 'a\r\r\r\rb\nc\n');
  check('a\rb\nc\n', 'a\n\nc\n', 'a\r\rc\n'); // 夹在中间那一行的字删光
  check('a\rb\n\n\nc\r\n', 'a\n\n\nc\n', 'a\r\r\rc\r\n'); // 删掉整行，两个没改过的原行挨到一起
  check('a\rb\n\r\nc\n', 'a\n\nc\n', 'a\r\r\nc\n'); // 接的是 \r\n 的空行：本来就分得开
});

test('按版本记录认出的重发：正文是第几版看 current，没给就不知道，不拿当初写成的那一版顶替', () => {
  const receipt = { epoch: 'e', seq: 4, documents: { a: { text: '现在的' } }, hashes: { a: 'h' }, version: 2 };
  const versionOf = (more) => fromReceipt({ ...receipt, ...more }, 'a').version;
  assert.equal(versionOf({}), 2);
  assert.equal(versionOf({ recorded: true, current: 3 }), 3);
  assert.equal(versionOf({ recorded: true }), undefined);
  assert.equal(versionOf({ recorded: true, current: null }), undefined);
});

test('随机：三种换行混着的底稿，插行、删行、清空行，写回去再读回来还是编辑器里的字', () => {
  const rng = random(20261223);
  for (let round = 0; round < 3000; round += 1) {
    const row = () => rng.pick(['', '', 'a', 'b', '甲 乙']);
    const raw = Array.from({ length: 1 + rng.int(8) }, () => row() + rng.pick(['\r', '\n', '\r\n'])).join('') + rng.pick(['', '尾']);
    const rows = toEditor(raw).split('\n');
    for (let n = rng.int(4); n >= 0; n -= 1) {
      const at = rng.int(rows.length);
      const kind = rng.int(3);
      if (kind === 0) rows.splice(at, 0, row());
      else if (kind === 1 && rows.length > 1) rows.splice(at, 1);
      else rows[at] = '';
    }
    const edited = rows.join('\n');
    assert.equal(toEditor(fromEditor(raw, edited)), edited, JSON.stringify({ round, raw, edited }));
  }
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

test('拒收之后别处把它删短了：可能就收了，不等人再打字就再交一次', async () => {
  const w = world({ raw: '甲\n丁丁丁\n' });
  const write = w.server.write;
  w.server.write = () => { throw Object.assign(new Error('太大'), { code: 'invalid' }); };
  type(w, '甲', '乙');
  await w.clock.run();
  assert.equal(w.sync.state().status, 'error');
  w.server.write = write;
  serverEdit(w.server, 'agent', (text) => text.replace('丁丁丁\n', ''));
  await w.clock.run();
  assert.deepEqual([w.server.now().text, w.sync.state().status], ['甲乙\n', 'saved']);
});

test('拒收之后重连时再交一次，收下了就不再算没存下', async () => {
  const w = world({ raw: '甲\n' });
  const write = w.server.write;
  w.server.write = () => { throw Object.assign(new Error('记不下来'), { code: 'log_failed' }); };
  type(w, '甲', '乙');
  await w.clock.run();
  assert.equal(w.sync.state().status, 'error');
  w.server.write = write;
  w.sync.flush();
  assert.equal(w.sync.state().status, 'saving');
  await w.clock.run();
  assert.deepEqual([w.server.now().text, w.sync.state().status], ['甲乙\n', 'saved']);
});

test('拒收之后别处的改动合完没有要交的了：不再算没存下', async () => {
  const w = world({ raw: '甲\n' });
  w.server.write = () => { throw Object.assign(new Error('太大'), { code: 'invalid' }); };
  type(w, '甲', '乙');
  await w.clock.run();
  assert.equal(w.sync.state().status, 'error');
  serverEdit(w.server, 'agent', () => '甲乙\n');
  await w.clock.run();
  assert.deepEqual([w.editor.text(), w.sync.state().status], ['甲乙\n', 'saved']);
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

test('随机交错，各方插的是同样几个字、服务常重启：编号认得，每个字的个数正好', async () => {
  const WORDS = ['好', '的', '是', '很'];
  const of = (text, word) => text.split(word).length - 1;
  for (let seed = 1; seed <= 150; seed += 1) {
    const { w, tokens } = await scenario(seed, { owner: APART, words: WORDS, restarts: 0.1, chance: { lostRequest: 0.25, lostResponse: 0.3 } });
    for (const word of WORDS) {
      const wanted = of(tokens.join(''), word);
      assert.equal(of(w.editor.text(), word), wanted, `种子 ${seed}：「${word}」插了 ${wanted} 次，现在 ${of(w.editor.text(), word)} 个`);
    }
  }
});

const clash = async () => {
  const w = world({ raw: '# 题\n\n周五发布。\n\n结尾。\n' });
  type(w, '周', '一或周');
  serverEdit(w.server, 'agent', (text) => text.replace('周五发布。', '下周二发布。'));
  await settled(w);
  return w;
};

test('冲突里的两份都能接着改：选一份时留的是它现在的样子，另一份只是删掉', async () => {
  for (const side of ['mine', 'theirs']) {
    const w = await clash();
    type(w, '一或周五', '下午');
    type(w, '下周二', '上午');
    const [one] = w.sync.conflicts();
    assert.deepEqual([one.mine, one.theirs], ['周一或周五下午发布。\n', '下周二上午发布。\n']);
    assert.deepEqual(one.parts.map((part) => w.editor.text().slice(part.from, part.to)).sort(), ['周一或周五下午发布。', '下周二上午发布。'].sort());
    w.sync.resolve(one.id, side);
    await settled(w);
    assert.equal(w.editor.text(), `# 题\n\n${side === 'mine' ? '周一或周五下午发布。' : '下周二上午发布。'}\n\n结尾。\n`);
  }
});

test('把整个冲突删掉就算处理完，说出去的处数当时就跟上', async () => {
  const w = await clash();
  assert.equal(w.sync.state().conflicts.length, 1);
  const [one] = w.sync.conflicts();
  w.editor.replace(one.from, one.to, '');
  w.sync.edited();
  assert.deepEqual(w.sync.state().conflicts, []);
});

test('冲突还没选，别处又把文字整份换回去：头尾不在行边上的标记去掉，字都在', async () => {
  const w = await clash();
  const [one] = w.sync.conflicts();
  // 冲突末尾后面的空行删掉一个：标记还在，仍旧选得了。
  serverEdit(w.server, 'agent', (text) => text.replace('\n\n结尾', '\n结尾'));
  await settled(w);
  const now = w.sync.conflicts().find((item) => item.id === one.id);
  assert.ok(now);
  w.sync.resolve(now.id, 'mine');
  await settled(w);
  assert.equal(w.editor.text(), '# 题\n\n周一或周五发布。\n结尾。\n');
});

test('整份删空、存下之后再打字：换行符还是这份文件原来的那种', async () => {
  const w = world({ raw: '甲\r\n乙\r\n' });
  w.editor.replace(0, w.editor.text().length, '');
  w.sync.edited();
  await settled(w);
  w.editor.replace(0, 0, '新的\n第二行\n');
  w.sync.edited();
  await settled(w);
  assert.equal(w.server.now().text, '新的\r\n第二行\r\n');
});

test('冲突还没选，别处的改动把它的边换到了一行中间：标记去掉、字都留着，不给一个会截断这行的「留这份」', async () => {
  // 前一种停在头上，后一种停在两份的分界上。
  for (const [raw, from, to, mine, first, then] of [['\n乙。\n', 3, 3, '丙\n', '\n', '- 甲。乙。\n'], ['- 甲。\n\n', 1, 5, '', '乙。\n', '- 甲。\n']]) {
    const w = world({ raw });
    w.editor.replace(from, to, mine);
    w.sync.edited();
    serverEdit(w.server, 'agent', () => first);
    await settled(w);
    assert.equal(w.sync.conflicts().length, 1);
    serverEdit(w.server, 'agent', () => then);
    await settled(w);
    assert.equal(w.editor.text(), then);
    assert.deepEqual(w.sync.state().conflicts, []);
  }
});

test('冲突还没选，别处删掉它上面那条列表、又改了它第二份：标记还在', async () => {
  const w = world({ raw: '- 甲：第一条。\n- 乙：第二条。\n- 丙：第三条。\n' });
  type(w, '乙：第', '我');
  serverEdit(w.server, 'agent', (text) => text.replace('第二条', '换掉'));
  await settled(w);
  const [one] = w.sync.conflicts();
  assert.ok(one);
  serverEdit(w.server, 'agent', (text) => text.replace('- 甲：第一条。\n', '').replace('换掉', '换掉了'));
  await settled(w);
  const [now] = w.sync.conflicts();
  assert.deepEqual([now.id, now.mine, now.theirs], [one.id, one.mine, one.theirs.replace('换掉', '换掉了')]);
});

test('冲突的头被人改得停在一行末尾，别处再改又落进字中间：标记照样去掉', async () => {
  const w = world({ raw: '乙。\n- 甲。\n' });
  const edit = (from, to, insert) => {
    w.editor.replace(from, to, insert);
    w.sync.edited();
  };
  edit(5, 6, '\n');
  serverEdit(w.server, 'agent', () => '乙。\n\n');
  await settled(w);
  edit(1, 4, '\n');
  await settled(w);
  assert.equal(w.editor.text()[w.sync.conflicts()[0].from], '\n');
  serverEdit(w.server, 'agent', () => '乙。\n- 甲。\n');
  await settled(w);
  assert.equal(w.editor.text(), '乙。\n- 甲。\n');
  assert.deepEqual(w.sync.state().conflicts, []);
});

// ---- 没交上的改动：留底时记什么（sync.unsent），下次打开怎么补交（../plugin/view/host/capabilities/unsent-text.mjs） ----

const PATH = 'text/body';
const NEVER = '0'.repeat(64);
/**
 * 把假服务端接成补交要的三个口子；`versions` 记下每一版（版本记录）。
 * `asked`：问完编号、取快照之前做一次的事；`read`：取完快照、写之前做一次的事；`steps`：补交依次做了什么。
 */
function shelf(w) {
  const versions = [];
  const note = () => {
    const { text } = w.server.now();
    if (versions.at(-1) !== text) versions.push(text);
  };
  note();
  const commit = w.server.commit;
  w.server.commit = (...args) => {
    commit(...args);
    note();
  };
  const document = (text) => ({ documents: { [PATH]: { text } }, hashes: { [PATH]: text } });
  const stats = { writes: 0 };
  const steps = [];
  const step = (name) => {
    if (steps.at(-1) !== name) steps.push(name);
  };
  const meanwhile = (when) => {
    const act = made[when];
    made[when] = null;
    act?.();
  };
  const made = {
    versions, stats, steps, asked: null, read: null,
    version: () => versions.length,
    ports: {
      path: PATH, session: 's', retryMs: [1, 1, 1],
      post: async ({ writes: [one], origin, writeId }) => {
        const probing = one.op === 'delete';
        step(probing ? '问' : '写');
        if (!probing) {
          stats.writes += 1;
          meanwhile('read');
        }
        const receipt = w.server.write({ text: probing ? NEVER : one.data.text, ifMatch: one.ifMatch, writeId, origin });
        return { ...receipt, ...document(receipt.text) };
      },
      read: async () => {
        step('取');
        meanwhile('asked');
        return { documents: [{ path: PATH, data: { text: w.server.now().text }, sha256: w.server.now().text }] };
      },
      at: async (n) => document(versions[n - 1]),
    },
  };
  return made;
}
/** 客户端留着的那一条。 */
const kept = (w) => {
  const now = w.sync.unsent();
  return now && structuredClone({ id: 'e', session: 's', path: 'a.md', kind: 'text', at: 0, ...now });
};
const recover = (w, s, entry) => recoverText(entry, s.ports);
/** 打开时那份是第几版：假服务端不给版本号，这里补上。 */
const versioned = (raw, options = {}) => {
  const w = world({ raw, ...options });
  const s = shelf(w);
  const unsent = w.sync.unsent;
  w.sync.unsent = () => {
    const now = unsent();
    return now && { ...now, version: s.versions.lastIndexOf(now.hash) + 1 };
  };
  return { w, s };
};

test('只比头尾之外那一截：套上去就是改后的字，不从一个字中间切开', () => {
  for (let seed = 1; seed <= 500; seed += 1) {
    const { int, pick } = random(seed);
    const piece = () => Array.from({ length: int(12) }, () => pick(['甲', '乙', '\n', '😀', '😁', 'a'])).join('');
    const [head, tail] = [piece(), piece()];
    const [before, after] = [head + piece() + tail, head + piece() + tail];
    const changes = spliceBetween(before, after);
    assert.equal(applyChanges(before, changes), after);
    for (const { insert } of changes) assert.ok(insert.isWellFormed(), `种子 ${seed}`);
  }
  const long = 'x'.repeat(30_000);
  assert.deepEqual(spliceBetween(`甲${long}乙`, `甲${long}丙乙`), [{ from: 30_001, to: 30_001, insert: '丙' }]);
  assert.deepEqual(spliceBetween('一样', '一样'), []);
});

test('停手之前就没了：底里只有打的字；下次打开补上，换行照旧；同一条再补一次不重复写', async () => {
  const { w, s } = versioned('甲\r\n\r\n乙\r\n');
  assert.equal(w.sync.unsent(), null);
  type(w, '甲', '一\n二');
  const entry = kept(w);
  assert.deepEqual(entry.steps.map(({ changes }) => changes), [[{ from: 1, to: 1, insert: '一\n二' }]]);
  w.sync.dispose();
  assert.deepEqual(await recover(w, s, entry), { restored: 1, lost: 0, stuck: null });
  assert.equal(w.server.now().text, '甲一\r\n二\r\n\r\n乙\r\n');
  serverEdit(w.server, 'agent', (text) => text.replace('一', ''));
  w.server.restart();
  assert.deepEqual(await recover(w, s, entry), { restored: 0, lost: 0, stuck: null });
  assert.equal(w.server.now().text, '甲\r\n二\r\n\r\n乙\r\n');
  assert.equal(s.stats.writes, 1);
});

test('发出去了、不知道写没写成，之后又打了字：写成了只补后面的，没写成两样都补；别人改别处照样合进去', async () => {
  for (const landed of [true, false]) {
    const { w, s } = versioned('第一段。\n\n第二段。\n');
    type(w, '第一段', '甲');
    w.sync.flush();
    type(w, '第一段甲', '乙');
    const entry = kept(w);
    assert.equal(entry.steps.length, 2);
    w.sync.dispose();
    if (landed) await w.clock.run();
    assert.equal(w.server.now().text.includes('甲'), landed);
    serverEdit(w.server, 'agent', (text) => text.replace('第二段', '第二段（助手）'));
    w.server.restart();
    assert.deepEqual(await recover(w, s, entry), { restored: 1, lost: 0, stuck: null });
    assert.equal(w.server.now().text, '第一段甲乙。\n\n第二段（助手）。\n');
  }
});

test('补交到一半别人改了（问完编号、取快照之前，或取完快照、写之前）：改别处的合进去，改同一处的不盖掉、留给人看；写被挡下就从问编号重来', async () => {
  const elsewhere = [(text) => text.replace('第二段', '第二段（助手）'), '第一段甲乙。\n\n第二段（助手）。\n', undefined];
  const same = [(text) => text.replace('第一段甲。', '换了一句'), '换了一句\n\n第二段。\n', { count: 1, words: ['第一段甲乙。'] }];
  for (const [when, [change, text, stuck], steps] of [['asked', elsewhere, '问取写'], ['asked', same, '问取'], ['read', elsewhere, '问取写问取写'], ['read', same, '问取写问取']]) {
    const { w, s } = versioned('第一段。\n\n第二段。\n');
    type(w, '第一段', '甲');
    w.sync.flush();
    type(w, '第一段甲', '乙');
    const entry = kept(w);
    w.sync.dispose();
    await w.clock.run();
    w.server.restart();
    s[when] = () => serverEdit(w.server, 'agent', change);
    const result = await recover(w, s, entry);
    assert.deepEqual([w.server.now().text, result.stuck?.stuck, s.steps.join('')], [text, stuck, steps]);
  }
});

test('底子和现在的内容对不上（同一句被别人改了、当时的底稿取不回来）：什么都不写，带着打的字留给人看', async () => {
  const { w, s } = versioned('周五发布。\n');
  type(w, '周', '一或周');
  const entry = kept(w);
  w.sync.dispose();
  serverEdit(w.server, 'agent', () => '下周二发布。\n');
  const { restored, stuck } = await recover(w, s, entry);
  assert.deepEqual([restored, stuck.stuck], [0, { count: 1, words: ['周一或周五发布。'] }]);
  assert.equal(w.server.now().text, '下周二发布。\n');
  // 版本记录清空过，那个版本号现在是别的内容：不拿它当底稿。
  serverEdit(w.server, 'agent', () => '换了一份文字。\n\n别的。\n');
  s.versions[0] = '换了一份文字。\n';
  assert.equal((await recover(w, s, entry)).stuck.stuck.count, 1);
  assert.equal(s.stats.writes, 0);
  // 太大没留下的：说得出来；后来自己交上了的不算。
  const gone = { ...entry, steps: [], lost: [{ after: entry.last }] };
  assert.deepEqual(await recover(w, s, gone), { restored: 0, lost: 1, stuck: null });
  w.server.write({ text: '改过\n', ifMatch: w.server.now().text, writeId: `${entry.prefix}${entry.last + 1}` });
  assert.deepEqual(await recover(w, s, gone), { restored: 0, lost: 0, stuck: null });
});

test('随机：打字、助手改（补交到一半时也改）、丢请求、丢回答、模块重启，随时没了再补：打过的字都在，不重复；助手的字一个不少；补过再补什么都不写', async () => {
  let stuckTimes = 0;
  let restoredTimes = 0;
  const between = { asked: 0, read: 0 };
  for (let seed = 1; seed <= 600; seed += 1) {
    const rng = random(seed);
    const { int, pick } = rng;
    const { w, s } = versioned('一。\n\n二。\n\n三。\n\n四。\n', { rng, chance: { lostRequest: 0.2, lostResponse: 0.2 } });
    const typed = [];
    const helped = [];
    for (let act = 0; act < 4 + int(10); act += 1) {
      const what = int(8);
      const word = `[${seed}-${act}]`;
      const place = pick(['一', '二', '三', '四']);
      if (what < 4 && w.editor.text().includes(place)) {
        type(w, place, word);
        typed.push(word);
      } else if (what < 6) {
        serverEdit(w.server, 'agent', (text) => text.replace(place, `${place}${word}`));
        helped.push(word);
      } else if (what === 6) w.sync.flush();
      else w.restart();
      await w.clock.run(w.clock.now() + int(1500));
    }
    const entry = kept(w);
    w.sync.dispose();
    if (int(2)) await w.clock.run(); // 在路上的请求也可能还是到了
    if (int(2)) w.server.restart();
    const times = (text, word) => text.split(word).length - 1;
    const once = (n) => (w.stats.conflicts.size > 0 ? n >= 1 : n === 1); // 走之前就撞过的，两份都留在文里，会有两份
    if (entry) {
      for (const when of ['asked', 'read']) {
        if (int(2)) continue;
        const [place, word] = [pick(['一', '二', '三', '四']), `[${seed}-${when}]`];
        s[when] = () => {
          between[when] += 1;
          serverEdit(w.server, 'agent', (text) => text.replace(place, `${place}${word}`));
          helped.push(word);
        };
      }
      const result = await recover(w, s, entry);
      s.asked = s.read = null;
      assert.ok(result, `种子 ${seed}`);
      stuckTimes += result.stuck ? 1 : 0;
      restoredTimes += result.restored;
      const { text } = w.server.now();
      const left = result.stuck?.stuck.words.join('') ?? '';
      for (const word of typed) assert.ok(once(times(text, word)) || (times(text, word) === 0 && left.includes(word)), `种子 ${seed}：打的 ${word} 在文件里有 ${times(text, word)} 份`);
      const { writes } = s.stats;
      const again = await recover(w, s, entry);
      assert.deepEqual([again.restored, s.stats.writes, w.server.now().text], [0, writes, text], `种子 ${seed}：又写了一遍`);
    } else for (const word of typed) assert.ok(once(times(w.server.now().text, word)), `种子 ${seed}`);
    for (const word of helped) assert.ok(once(times(w.server.now().text, word)), `种子 ${seed}：助手的 ${word}`);
  }
  assert.ok(restoredTimes > 100 && stuckTimes > 10 && between.asked > 50 && between.read > 50, `补上 ${restoredTimes} 次，对不上 ${stuckTimes} 次，取快照之前改了 ${between.asked} 次、写之前改了 ${between.read} 次`);
});
