// 看旧版本时「恢复这一段」（markdown-editor/src/paragraphs.ts）：旧的一版里选中的几段，放回现在的正文该改哪几处。
// 认错位置会改坏文件：随机那几条记着每一段的来历（笨办法），和按字认出来的比。
import assert from 'node:assert/strict';
import test from 'node:test';
import { paragraphs } from './support/markdown-tools.mjs';
import { random } from './support/random.mjs';

const { differences, piecesAt, piecesOf, putBack } = paragraphs;
/** 旧版里 `words` 所在的几段放回去：写成的正文，或没写的原因。 */
const back = (before, after, words) => {
  const from = before.indexOf(words);
  assert.ok(from >= 0);
  const range = piecesAt(before, { from, to: from + words.length });
  const found = putBack(before, after, range);
  return found.text ?? found.how;
};

test('切成一段一段：标题、段落、列表的每一项、整张表、整块代码、开头的信息；空行不算', () => {
  const text = '---\nname: 甲\n---\n\n# 标题\n正文第一行\n第二行\n\n- 一\n  接着\n  - 二\n- [ ] 三\n\n> 引用\n>\n> 又一段\n\n```js\na\n\nb\n```\n\n| 甲 | 乙 |\n| --- | --- |\n| 1 | 2 |\n\n<div>\n\n---\n尾';
  const pieces = piecesOf(text);
  assert.deepEqual(pieces.map((one) => one.text), ['---\nname: 甲\n---', '# 标题', '正文第一行\n第二行', '- 一\n  接着', '  - 二', '- [ ] 三', '> 引用', '> 又一段', '```js\na\n\nb\n```', '| 甲 | 乙 |\n| --- | --- |\n| 1 | 2 |', '<div>', '---', '尾']);
  for (const { from, to, text: own } of pieces) assert.equal(text.slice(from, to), own);
  assert.deepEqual([piecesOf(''), piecesOf('\n\n')], [[], []]);
});

test('改过的换回去，别处不动；没有了的放回原来的前后之间；和现在一样的不写', () => {
  const before = '# 计划\n\n周五发内测。\n\n- 文案\n- 截图\n- 官网\n\n尾巴。\n';
  assert.equal(back(before, '# 计划\n\n周六发内测。\n\n- 文案\n- 截图\n- 官网\n\n新的尾巴。\n', '周五'), '# 计划\n\n周五发内测。\n\n- 文案\n- 截图\n- 官网\n\n新的尾巴。\n');
  assert.equal(back(before, '# 计划\n\n周五发内测。\n\n- 文案\n- 官网\n\n尾巴。\n', '截图'), before);
  assert.equal(back(before, '# 计划\n\n- 文案\n- 截图\n- 官网\n\n尾巴。\n', '周五'), before);
  assert.equal(back(before, '周五发内测。\n\n- 文案\n- 截图\n- 官网\n\n尾巴。\n', '计划'), before);
  assert.equal(back(before, '# 计划\n\n周五发内测。\n\n- 文案\n- 截图\n- 官网\n', '尾巴'), before);
  assert.equal(back(before, before.replace('截图', '图'), '官网'), 'same');
  // 新加的几段留着。
  assert.equal(back(before, '# 计划\n\n周六发内测。\n\n新加的一段，讲别的事。\n\n- 文案\n- 截图\n- 官网\n\n尾巴。\n', '周五'), '# 计划\n\n周五发内测。\n\n新加的一段，讲别的事。\n\n- 文案\n- 截图\n- 官网\n\n尾巴。\n');
  // 选了几段：各换各的，中间新加的留着。
  assert.equal(back('甲甲甲\n\n乙乙乙\n\n丙\n', '甲甲甲改\n\n插的\n\n乙乙乙改\n\n丙\n', '甲甲甲\n\n乙乙乙'), '甲甲甲\n\n插的\n\n乙乙乙\n\n丙\n');
  assert.equal(back('甲\n', '', '甲'), '甲\n');
});

test('认不准的不写：整份重写、挪走又改过、一模一样的好几处说不清是哪一处；只是挪了地方的也不写', () => {
  assert.equal(back('甲甲甲甲\n\n乙乙乙乙\n\n丙丙丙丙\n', '完全\n\n不同\n\n的字\n\n四段\n', '乙乙'), 'unsure');
  assert.equal(back('头\n\n这一段要挪走的话\n\n中\n\n尾\n', '头\n\n中\n\n这一段要挪走的话，还改了\n\n尾\n', '要挪走'), 'unsure');
  assert.equal(back('头\n\n这一段要挪走的话\n\n中\n\n尾\n', '头\n\n中\n\n尾\n\n这一段要挪走的话\n', '要挪走'), 'moved');
  // 占着原处的是从别处挪来的一段：不能盖掉它。
  assert.equal(back('头\n\n原来的字\n\n中\n\n另外很长的一段说明\n\n尾\n', '头\n\n另外很长的一段说明，改了\n\n中\n\n尾\n', '原来的字'), 'unsure');
  assert.equal(back('- 待定\n- 待定\n- 待定\n', '- 待定\n- 待定\n', '待定'), 'unsure');
  // 一模一样的好几处，但前后说得清：只动那一处。
  assert.equal(back('甲\n\n---\n\n乙乙乙\n\n---\n\n丙\n', '甲\n\n---\n\n乙乙改\n\n---\n\n丙\n', '乙乙乙'), '甲\n\n---\n\n乙乙乙\n\n---\n\n丙\n');
});

test('放回去会和上下连成一段的，把原来的空行也放回去；还是不成就不写', () => {
  assert.equal(back('甲\n\n乙\n\n丙\n', '甲\n# 乙\n丙丙\n', '乙'), 'unsure');
  assert.equal(back('甲\n\n乙\n\n丙\n', '甲\n\n丙\n', '乙'), '甲\n\n乙\n\n丙\n');
  assert.equal(back('# 甲\n乙\n# 丙\n', '# 甲\n# 丙\n', '乙'), '# 甲\n乙\n# 丙\n');
  assert.equal(back('甲\n\n乙\n\n# 丙\n', '甲\n# 丙\n', '乙'), '甲\n\n乙\n# 丙\n', '现在挨着的，下面照现在的');
  assert.equal(back('甲\n\n# 乙\n丙\n', '甲\n\n丙\n', '乙'), '甲\n\n# 乙\n丙\n', '剩下的空行是它上面的：下面照原来挨着');
});

test('标出来的：改过的带着现在的字，没有了的，现在多出来的在原来的哪里', () => {
  const before = '甲\n\n乙乙乙\n\n丙\n\n丁\n';
  assert.deepEqual(differences(before, '甲\n\n乙乙改\n\n丁\n\n戊\n\n己\n'), [
    { how: 'changed', from: 3, to: 6, now: '乙乙改' }, { how: 'gone', from: 8, to: 9 }, { how: 'added', from: before.length, to: before.length, now: '戊\n己' },
  ]);
  assert.deepEqual(differences(before, before), []);
  assert.deepEqual(differences(before, before.replace('甲\n\n', '甲\n\n\n')), [], '只差空行，没有哪一段不一样');
});

/* ---- 随机：记着每一段的来历 ---- */

const WORDS = ['周五发内测', '文案过一遍', '导出先做 PDF', '旧格式要不要兼容', '图片以后再说', '官网改版', '客服话术', '退款规则', '白板上的便签', '第二轮评审', '报名截止', '会议室换到三楼'];
const NEW = ['新写的一句别的话', '临时加的提醒', '另起一段讲预算', 'TODO', '补一条说明在这里'];
const SHAPES = [(words) => words, (words) => `# ${words}`, (words) => `- ${words}`, (words) => `> ${words}`, (words) => `\`\`\`\n${words}\n\n${words}\n\`\`\``, (words) => `| ${words} | 值 |\n| --- | --- |\n| 1 | 2 |`, () => '---', (words) => `- [ ] ${words}`];
const TIGHT = /^(?:- |#|> )/;

/** 几段合成一份：挨着的列表项之间有时不空行。每一段切出来还是它自己。 */
function written(rng, items) {
  let text = rng.int(8) === 0 ? '\n' : '';
  items.forEach((item, n) => {
    if (n > 0) text += TIGHT.test(item.text) && /^- /.test(items[n - 1].text) && /^- /.test(item.text) && rng.int(3) > 0 ? '\n' : rng.int(6) === 0 ? '\n\n\n' : '\n\n';
    text += item.text;
  });
  text += ['\n', '', '\n\n'][rng.int(3)];
  const pieces = piecesOf(text);
  return pieces.length === items.length && pieces.every((one, n) => one.text === items[n].text) ? text : null;
}

/** 随手改：每一段记着从旧的哪一段来（`id`），新写的没有。`plain`：不放一样的几段，不挪。 */
function edited(rng, old, plain) {
  const now = old.map((one) => ({ ...one }));
  const words = (text) => {
    const at = 2 + rng.int(Math.max(1, text.length - 2));
    return rng.int(2) === 0 ? `${text.slice(0, at)}改${text.slice(at)}` : text.length > 7 ? text.slice(0, at) + text.slice(at + 1) : `${text}呢`;
  };
  for (let times = 1 + rng.int(4); times > 0; times -= 1) {
    const at = rng.int(now.length);
    const what = rng.int(plain ? 4 : 7);
    if (what === 0) now.splice(at, now.length > 1 ? 1 : 0);
    else if (what === 1) now.splice(rng.int(now.length + 1), 0, { id: null, text: rng.pick(SHAPES.slice(0, 3))(`${rng.pick(NEW)}${plain ? rng.int(1e6) : ''}`) });
    else if (what === 2 || what === 3) now[at] = { ...now[at], text: words(now[at].text), touched: true };
    else if (what === 4) now[at] = { id: now[at].id, moved: now[at].moved, text: rng.pick(NEW), touched: true, rewritten: true };
    else if (what === 5) now.splice(rng.int(now.length), 0, ...now.splice(at, 1).map((one) => ({ ...one, moved: true })));
    else {
      // 抄了一份：字一样，看不出哪份是原来的。
      const { id, copy = id, text } = now[at];
      now.splice(rng.int(now.length + 1), 0, { id: null, copy, text });
    }
  }
  // 整段重写又挪了地方的，光看字已经认不出是谁：算新写的一段。
  return now.map((one) => (one.rewritten && one.moved ? { id: null, text: one.text } : one));
}

/** 照来历该写成什么样：每一段是谁。放不回去（前后不挨着了）是 null。 */
function honest(old, now, picked) {
  const out = now.map((one) => ({ ...one }));
  for (const id of picked) {
    const there = out.findIndex((one) => one.id === id);
    if (there >= 0) {
      out[there] = { id, text: old[id].text };
      continue;
    }
    let [p, q] = [id - 1, id + 1];
    while (p >= 0 && !out.some((one) => one.id === p)) p -= 1;
    while (q < old.length && !out.some((one) => one.id === q)) q += 1;
    const [left, right] = [p < 0 ? -1 : out.findIndex((one) => one.id === p), q === old.length ? out.length : out.findIndex((one) => one.id === q)];
    if (right !== left + 1) return null;
    out.splice(right, 0, { id, text: old[id].text });
  }
  return out;
}

/** 两段共有的字（按先后）占多少：笨办法，和被测的算法不是一回事。 */
function shared(a, b) {
  const row = new Array(b.length + 1).fill(0);
  for (const char of a) for (let j = 1, corner = 0; j <= b.length; j += 1) [corner, row[j]] = [row[j], char === b[j - 1] ? corner + 1 : Math.max(row[j], row[j - 1])];
  return (2 * row[b.length]) / (a.length + b.length);
}

/** 旧的第 `id` 段没有了。一模一样的几段分不出谁是谁：少了一处就算。 */
function gone(old, now, id) {
  const twins = old.filter((one) => one.text === old[id].text).map((one) => one.id);
  return now.filter((one) => twins.includes(one.id) && !one.rewritten).length < twins.length;
}

/** 旧的第 `id` 段没有了，现在的第 `n` 段正在它前后还留着的两段中间（那两段按来历或者按字认）。 */
function vacant(old, now, id, n) {
  const kept = (was) => now.flatMap((one, k) => (k !== n && !one.rewritten && (one.id === was.id || one.text === was.text) ? [k] : []));
  const [before, after] = [old.slice(0, id).map(kept).findLast((at) => at.length > 0), old.slice(id + 1).map(kept).find((at) => at.length > 0)];
  return gone(old, now, id) && (!before || before.some((k) => k < n)) && (!after || after.some((k) => k > n));
}

const UNLIKE = 0.3; // 按字的先后算，比这还低的就是一点也不像

/** 要人选的那几回：换掉的话，只换那几段；都留的话，现在的每一段都在、先后不变，旧的插在它前面。写完再放一次就没有可改的。 */
function chosen(before, after, range, where) {
  const spots = piecesOf(after).map((one) => one.text);
  const wanted = piecesOf(before).filter((one) => one.from < range.to && one.to > range.from).map((one) => one.text);
  const [replaced, both] = ['replace', 'keep'].map((choice) => putBack(before, after, range, choice));
  for (const [choice, done] of Object.entries({ replaced, both })) {
    assert.equal(done.how, 'write', `${choice} ${where()}`);
    const result = piecesOf(done.text).map((one) => one.text);
    for (const text of wanted) assert.ok(result.includes(text), `${choice}：没放回去。${where()}`);
    let [text, end] = ['', 0];
    for (const change of done.changes) {
      text += after.slice(end, change.from) + change.insert;
      end = change.to;
    }
    assert.equal(text + after.slice(end), done.text, where());
  }
  // 都留：被换掉的只能是像的那几段（改过的字换回去），别的一段不少、先后不变。
  const lost = both.changes.filter((one) => one.to > one.from);
  for (const one of lost) assert.ok(shared(after.slice(one.from, one.to), one.insert) >= UNLIKE, `说好都留，却换掉了一段。${where()}`);
  const result = piecesOf(both.text).map((one) => one.text);
  let at = 0;
  for (const text of spots) {
    if (lost.some((one) => after.slice(one.from, one.to) === text)) continue;
    at = result.indexOf(text, at) + 1;
    assert.ok(at > 0, `说好都留，少了「${text}」。${where()}`);
  }
  assert.ok(replaced.changes.filter((one) => one.to > one.from).length > lost.length, `要人选，两样却没有差别。${where()}`);
}

function round(seed, plain) {
  const rng = random(seed);
  const count = 2 + rng.int(8);
  const texts = new Set();
  const old = Array.from({ length: count }, (_, id) => {
    for (;;) {
      const text = rng.pick(SHAPES)(rng.pick(WORDS) + (plain ? rng.pick(['，先问前台', '。', '（待定）', '，再看']) : ''));
      if (plain && texts.has(text)) continue;
      texts.add(text);
      return { id, text };
    }
  });
  const now = edited(rng, old, plain);
  const [before, after] = [written(rng, old), written(rng, now)];
  if (before === null || after === null) return null;
  const start = rng.int(count);
  const picked = Array.from({ length: Math.min(count - start, 1 + rng.int(3)) }, (_, n) => start + n);
  const pieces = piecesOf(before);
  const range = { from: pieces[picked[0]].from, to: pieces[picked.at(-1)].to };
  assert.deepEqual(piecesAt(before, range), range);
  const found = putBack(before, after, range);
  const where = () => `种子 ${seed}：${JSON.stringify({ before, after, picked, found, now }, null, 1)}`;
  const truth = honest(old, now, picked);
  const same = picked.every((id) => now.some((one) => one.id === id && one.text === old[id].text));
  if (found.how === 'choose') chosen(before, after, range, where);
  if (found.how !== 'write') {
    if (found.how === 'same') for (const id of picked) assert.ok(now.some((one) => one.text === old[id].text), `说和现在一样，其实没有这一段。${where()}`);
    return { how: found.how, same, truth, where, now, old, picked };
  }
  // 改动之外一个字不动；照改动写出来就是它说的那样。
  let [text, end] = ['', 0];
  for (const change of found.changes) {
    assert.ok(change.from >= end && change.to >= change.from, where());
    text += after.slice(end, change.from) + change.insert;
    end = change.to;
  }
  assert.equal(text + after.slice(end), found.text, where());
  // 没问过人就换掉的，新旧两段一定有几分像；一点也不像的要先问（choose）。
  for (const change of found.changes) if (change.to > change.from) assert.ok(shared(after.slice(change.from, change.to), change.insert) >= UNLIKE, `没问就盖掉了不像的一段。${where()}`);
  // 换掉的只能是选中的那几段自己；它们没有了的话，可以是原处新写的一段。别的哪一段都不许动。
  const spots = piecesOf(after);
  const hit = new Set(found.changes.flatMap((change) => spots.flatMap((one, n) => (change.from < one.to && change.to > one.from ? [n] : []))));
  for (const n of hit) {
    let { id, copy = id } = now[n];
    // 整段重写了的，或者原来的字又被抄了一份留在别处的，照字看已经不是它：两样占一样、又正在选中那段的老位置上，或者两样都占，算新写的。
    if (id !== null) {
      const copied = now.some((one, k) => k !== n && (one.text === old[id].text || one.copy === id));
      const { rewritten = false } = now[n];
      if ((copied && rewritten) || ((copied || rewritten) && picked.some((one) => vacant(old, now, one, n)))) [id, copy] = [null, null];
    }
    if (picked.includes(copy)) continue;
    const twin = old.some((one) => picked.includes(one.id) && one.text === old[copy]?.text);
    // 新写的一段：选中的那段没有了，或者它和选中的很像（只看字，分不出是不是改出来的）。
    if (id === null && picked.some((one) => shared(now[n].text, old[one].text) >= 0.4)) continue;
    assert.ok(twin || (id === null && picked.some((one) => gone(old, now, one))), `盖掉了没选的「${now[n].text}」。${where()}`);
  }
  const result = piecesOf(found.text);
  assert.ok(result.length >= spots.length && result.length - spots.length <= picked.length, where());
  for (const id of picked) assert.ok(result.some((one) => one.text === old[id].text), `没放回去。${where()}`);
  // 放回去以后再放一次：没有可改的了。
  const again = putBack(before, found.text, range);
  assert.ok(again.how !== 'write', `放了两次。${where()}`);
  return { how: 'write', same, truth, result: result.map((one) => one.text), where, now, old, picked };
}

const [FIRST, ROUNDS] = [Number(process.env.PUT_BACK_FIRST ?? 0), Number(process.env.PUT_BACK_ROUNDS ?? 4000)];

test('随机：每段都不一样、没挪过的，写出来就是照来历该写成的样子，说得清的都写了', () => {
  const seen = { write: 0, same: 0, moved: 0, unsure: 0, choose: 0 };
  for (let seed = FIRST; seed < FIRST + ROUNDS; seed += 1) {
    const done = round(seed, true);
    if (!done) continue;
    seen[done.how] += 1;
    if (done.how === 'same') assert.ok(done.same, done.where());
    if (done.how === 'write' && done.truth) assert.deepEqual(done.result, done.truth.map((one) => one.text), done.where());
  }
  assert.ok(seen.write > 1000 && seen.unsure < seen.write / 4, JSON.stringify(seen));
});

test('随机：有一模一样的、挪走的、整段重写的，不盖掉没选的，不多写一份', () => {
  const seen = { write: 0, same: 0, moved: 0, unsure: 0, choose: 0 };
  for (let seed = FIRST; seed < FIRST + ROUNDS; seed += 1) {
    const done = round(seed, false);
    if (done) seen[done.how] += 1;
  }
  assert.ok(seen.write + seen.choose > 800 && seen.choose > 0, JSON.stringify(seen));
});

test('原位置换成不相像的新段落，要确认才能替换，也可以两段都留', () => {
  const old = '开始\n\n周五开会讨论计划\n\n结束\n';
  const now = '开始\n\n采购已付款\n\n结束\n';
  const from = old.indexOf('周五');
  const range = { from, to: old.indexOf('\n', from) };
  assert.equal(putBack(old, now, range).how, 'choose');
  assert.equal(putBack(old, now, range, 'replace').text, old);
  assert.equal(putBack(old, now, range, 'keep').text, '开始\n\n周五开会讨论计划\n\n采购已付款\n\n结束\n');
});
