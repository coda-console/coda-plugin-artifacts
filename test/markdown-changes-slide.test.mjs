// 别处的插入、删除往旁边挪几个字结果也一样时挑哪一处、写到了哪几行（markdown-editor/src/changes.ts）：一遍算出来的，和一个位置
// 一个位置试的老写法对结果。老写法照字面写在这里，只跑小文档。
import assert from 'node:assert/strict';
import test from 'node:test';
import { histories } from './support/headless-markdown.mjs';
import { random } from './support/random.mjs';

const { own, changes: { arriving, typed }, EditorState } = histories;
const PAIRS = ['⟦⟧', '（）', '()', '“”'];
const LOW = /[\udc00-\udfff]/;

/* ---------- 老写法：每个位置都把字切出来比 ---------- */

function slid(doc, { from, to, insert }, by) {
  const next = { from: from + by, to: to + by };
  if (next.from < 0 || next.to > doc.length || [next.from, next.to].some((at) => LOW.test(doc[at] ?? ''))) return null;
  const change = { ...next, insert };
  if (insert !== '') change.insert = by > 0 ? (insert + doc.slice(from, from + by)).slice(by) : (doc.slice(from + by, from) + insert).slice(0, insert.length);
  const apply = (one) => doc.slice(0, one.from) + one.insert + doc.slice(one.to);
  return apply(change) === apply({ from, to, insert }) ? change : null;
}
const unpaired = (text) => {
  let count = 0;
  for (const [open, close] of PAIRS) {
    let depth = 0;
    for (const char of text) {
      if (char === open) depth += 1;
      else if (char === close && depth > 0) depth -= 1;
      else if (char === close) count += 1;
    }
    count += depth;
  }
  return count;
};
function whole(doc, change) {
  const chunk = (one) => one.insert || doc.slice(one.from, one.to);
  let best = { change, left: unpaired(chunk(change)) };
  for (const way of [-1, 1]) {
    for (let n = 1; best.left > 0 && n <= chunk(change).length; n += 1) {
      const moved = slid(doc, change, way * n);
      if (moved && unpaired(chunk(moved)) < best.left) best = { change: moved, left: unpaired(chunk(moved)) };
    }
  }
  return best.change;
}
/** 写到了哪几行。整行插在行与行之间的，算在那里。 */
function touched(doc, change) {
  for (let by = -change.insert.length; by <= change.insert.length; by += 1) {
    const moved = slid(doc, change, by);
    if (!moved) continue;
    const { from, insert } = moved;
    if ((insert.endsWith('\n') && (from === 0 || doc[from - 1] === '\n')) || (insert.startsWith('\n') && (from === doc.length || doc[from] === '\n'))) return { from, to: from, between: true };
  }
  return { from: doc.lastIndexOf('\n', change.from - 1) + 1, to: (doc.indexOf('\n', change.to) + 1 || doc.length + 1) - 1 };
}

/* ---------- 对结果 ---------- */

const start = (doc) => EditorState.create({ doc, extensions: [own.history(), typed] });
/** 整份都是人打的。 */
const typing = (text) => start('').update({ changes: { from: 0, insert: text } }).state;
const letters = (rng, most, set) => Array.from({ length: rng.int(most + 1) }, () => rng.pick(set)).join('');

test('挑括号成对的那一处：和一个位置一个位置试的结果一样', () => {
  let moved = 0;
  for (let seed = 1; seed <= 6000; seed += 1) {
    const rng = random(seed);
    const set = ['a', '⟦', '⟧', '（', '）', '🙂', ...(seed % 2 ? ['\n', '(', ')', '“', '”'] : [])];
    const doc = letters(rng, 14, set);
    const cuts = [...Array(doc.length + 1).keys()].filter((at) => !LOW.test(doc[at] ?? ''));
    const from = rng.pick(cuts);
    // 一半插、一半删；插的常和旁边的字一样，才挪得动。
    const near = cuts.filter((at) => at > from);
    let one;
    if (rng.next() < 0.5 && near.length > 0) one = { from, to: rng.pick(near), insert: '' };
    else {
      const twin = doc.slice(from, near.length > 0 ? rng.pick(near) : from);
      one = { from, to: from, insert: (rng.next() < 0.7 ? twin : '') + letters(rng, 4, set) || 'a' };
      if (rng.next() < 0.3) one.insert = one.insert.repeat(2);
    }
    // 没有人打的字：只剩挑括号这一步。
    const tr = start(doc).update(arriving(start(doc), [one], 'agent'));
    const got = [];
    tr.changes.iterChanges((a, b, _a, _b, text) => got.push({ from: a, to: b, insert: text.toString() }));
    const want = whole(doc, one);
    if (want !== one) moved += 1;
    assert.deepEqual(got, [want], `种子 ${seed}：${JSON.stringify({ doc, one })}`);
  }
  assert.ok(moved > 300, `${moved}`);
});

test('别处插一截算写到了哪几行：和一个位置一个位置试的结果一样', () => {
  const seen = { between: 0, inside: 0, edge: 0 };
  for (let seed = 1; seed <= 6000; seed += 1) {
    const rng = random(seed);
    // 一部分掺上落单的低位代理（表情的后半个）：挪过去的地方不能在它前面。
    const odd = seed % 3 === 0 ? ['\udc00'] : [];
    const doc = `a${letters(rng, 12, ['a', 'b', '\n', '\n', ...odd])}b`;
    const at = 1 + rng.int(doc.length - 1);
    const insert = rng.next() < 0.6 ? doc.slice(at, at + rng.int(6)) + letters(rng, 3, ['a', '\n', ...odd]) : letters(rng, 5, ['a', 'b', '\n', ...odd]);
    if (!insert.includes('\n')) continue;
    const spec = arriving(typing(doc), [{ from: at, to: at, insert }], 'agent');
    const [one] = spec.changes;
    const frozen = spec.annotations.find((note) => note.type === own.Frozen)?.value ?? [];
    // 整份都是人打的一段（两头不是换行）：插在里面的，冻住写到的那几行和两头的换行；挪到了头尾的不算。
    const want = [];
    if (one.from > 0 && one.from < doc.length) {
      const lines = touched(doc, one);
      let { from, to } = lines;
      while (doc[from - 1] === '\n') from -= 1;
      while (doc[to] === '\n') to += 1;
      if (to > from) want.push({ from: Math.min(from, one.from), to: Math.max(to, one.from) });
      seen[lines.between ? 'between' : 'inside'] += 1;
    } else seen.edge += 1;
    assert.deepEqual(frozen, want, `种子 ${seed}：${JSON.stringify({ doc, one })}`);
  }
  assert.ok(seen.between > 300 && seen.inside > 300, JSON.stringify(seen));
});

test('括号一层套一层，越挪越成对：落在最成对的那一处', () => {
  for (const n of [3, 40, 32_000]) {
    const state = start(`${'('.repeat(n)}X`);
    const [one] = arriving(state, [{ from: n, to: n, insert: `${')'.repeat(n)}${'('.repeat(n)}` }], 'agent').changes;
    assert.deepEqual([one.from, one.insert === `${'('.repeat(n)}${')'.repeat(n)}`], [0, true]);
    if (n < 100) assert.deepEqual(one, whole(`${'('.repeat(n)}X`, { from: n, to: n, insert: `${')'.repeat(n)}${'('.repeat(n)}` }));
  }
});

test('一大片一样的字中间插一大片：照样套得进来', () => {
  const body = `X${'a'.repeat(128_000)}Y`;
  const tr = typing(body).update(arriving(typing(body), [{ from: 60_000, to: 60_000, insert: `\n${'a'.repeat(64_000)}` }], 'agent'));
  assert.equal(tr.newDoc.length, body.length + 64_001);
  // 成对的括号一个接一个，也一样。
  const nest = `（${'（）'.repeat(40_000)}`;
  const far = start(nest).update(arriving(start(nest), [{ from: 40_001, to: 40_001, insert: `${'（）'.repeat(20_000)}（` }], 'agent'));
  assert.equal(far.newDoc.length, nest.length + 40_001);
});
