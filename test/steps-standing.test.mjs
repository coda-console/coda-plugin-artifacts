// 采纳还在不在（lib/steps.mjs 的 standingOf），直接喂版本记录：工具和页面不容易摆出来的几种。走真的工具的在 three-d-adopt.test.mjs，打乱了来的在两份 adopt-random。
import assert from 'node:assert/strict';
import test from 'node:test';
import { standingOf } from '../plugin/lib/steps.mjs';
import { random } from './support/random.mjs';
import { stepLedger } from './support/step-ledger.mjs';

/** 一份文档：`name` 是认出来的（换过文件就不同），`a`、`b` 是改得动的两项。 */
const format = { isPersisted: () => true, itemsOf: (_, { name, ...rest }) => new Map([['', name], ...Object.entries(rest)]) };
/** `docs`：每一版的全部文档，头一份是第 0 版；`marks`：第几版那一批另记着什么。 */
function told(docs, marks, { lost = [] } = {}) {
  const versions = docs.slice(1).map((after, n) => {
    const before = docs[n], v = n + 1, paths = [...new Set([...Object.keys(before), ...Object.keys(after)])].filter((path) => JSON.stringify(before[path]) !== JSON.stringify(after[path]));
    return { v, actor: 'person', ...marks[v], entries: paths.map((path) => ({ b: `b${v}`, path, before: before[path] ?? null, after: after[path] ?? null })) };
  });
  return standingOf({ versions: versions.filter(({ v }) => !lost.includes(v)), format }).get('op');
}
const ADOPT = { operation: 'op', proposal: { id: 'p' }, stack: 'st' }, part = (name, a, b = 1) => ({ name, a, b });

test('换过文件、编号错开了再撤采纳：比不出来就说不准，不拿同一个号的别的件当它；没错开的照样比得出', () => {
  const left = (a) => part('left', a), other = part('other', 1), marks = { 2: ADOPT, 3: { actor: 'external' }, 4: { stack: 'st', undoes: 'b2' } };
  assert.equal(told([{}, { p0: left(1) }, { p0: left(2) }, { p0: other, p1: left(2) }, { p0: other, p1: left(1) }], marks), undefined);
  assert.equal(told([{}, { p0: left(1) }, { p0: left(2) }, { p0: left(2), p1: other }, { p0: left(1), p1: other }], { ...marks, 3: { actor: 'external' } }), false);
});

test('一份里只退回了一项，也是一部分；采纳没碰过的那一项怎么变都不算', () => {
  const docs = [{}, { p0: part('left', 1, 1) }, { p0: part('left', 2, 2) }];
  for (const [after, want] of [[part('left', 1, 2), undefined], [part('left', 1, 1), false]]) assert.equal(told([...docs, { p0: after }], { 2: ADOPT, 3: { stack: 'st', undoes: 'b2' } }), want);
  const one = [{}, { p0: part('left', 1, 1) }, { p0: part('left', 2, 1) }, { p0: part('left', 2, 7) }, { p0: part('left', 1, 7) }];
  assert.equal(told(one, { 2: ADOPT, 4: { stack: 'st', undoes: 'b2' } }), false);
});

const two = (a, b) => ({ p0: part('left', a), p1: part('right', b) });
test('只恢复一件，没恢复的那件恰好和那一版一样：它没退', () => {
  // 采纳把 1、3 改成 2、2；别的会话把第二件改成 1，再只恢复第一件到最初。
  assert.equal(told([{}, two(1, 1), two(1, 3), two(2, 2), two(2, 1), two(1, 1)], { 3: ADOPT, 4: { stack: 'other' }, 5: { stack: 'st', restoredFrom: 1 } }), undefined);
});

test('采纳添的那一份，后来一次采纳换成了另一份；整份恢复到最初没再写它：说不准', () => {
  const docs = (a, more) => ({ p0: part('left', a), ...more }), one = { e1: part('first', 1) }, two = { e2: part('second', 1) };
  assert.equal(told([{}, docs(1), docs(2, one), docs(2, two), docs(1)], { 2: ADOPT, 3: { ...ADOPT, operation: 'next' }, 4: { stack: 'st', restoredFrom: 1 } }), undefined);
});

test('撤一步，只算它翻过的那几项：没翻过的恰好和那一版一样，还照原来的', () => {
  // 采纳把两件都改成 2；只退第一件；别的会话退了第二件，又自己改成 2；撤掉退第一件的那一步，第二件还是退掉了的。
  assert.equal(told([{}, two(1, 1), two(2, 2), two(1, 2), two(1, 1), two(1, 2), two(2, 2)], { 2: ADOPT, 3: { stack: 'st', restoredFrom: 1 }, 4: { stack: 'other', restoredFrom: 1 }, 5: { stack: 'other' }, 6: { stack: 'st', undoes: 'b3' } }), undefined);
});

test('采纳加了一份文档：整份去掉才算退回来', () => {
  const docs = [{}, { p0: part('left', 1) }, { p0: part('left', 2), p1: part('new', 1) }], undo = { 2: ADOPT, 3: { stack: 'st', undoes: 'b2' } };
  assert.equal(told([...docs, { p0: part('left', 1) }], undo), false);
  assert.equal(told([...docs, { p0: part('left', 1), p1: part('new', 1) }], undo), undefined);
  assert.equal(told([...docs, docs[1], docs[2]], { ...undo, 4: { stack: 'st', undoes: 'b3', redo: true } }), true);
});

test('记录缺着几版，恢复到那里的：那时在不在、什么样说不出，就说不准，不猜', () => {
  const docs = [{}, { p0: part('left', 1) }, { p0: part('left', 2) }, { p0: part('left', 2, 5) }, { p0: part('left', 3, 5) }, { p0: part('left', 2, 5) }], marks = { 2: ADOPT, 5: { stack: 'st', restoredFrom: 3 } };
  assert.equal(told(docs, marks), true);
  for (const lost of [[3], [3, 4]]) assert.equal(told([...docs.slice(0, 5), docs[1]], { ...marks, 5: { stack: 'st', restoredFrom: 1 } }, { lost }), false, '恢复到的那一版没缺，照样说得准');
  assert.equal(told([...docs.slice(0, 5), docs[1], docs[3]], { ...marks, 5: { stack: 'st', restoredFrom: 1 }, 6: { stack: 'st', restoredFrom: 3 } }, { lost: [3] }), undefined);
  assert.equal(told([...docs.slice(0, 5), docs[1], docs[3]], { ...marks, 5: { stack: 'st', restoredFrom: 1 }, 6: { stack: 'st', restoredFrom: 3 } }, { lost: [3, 4] }), undefined);
});

test('采纳写了又写回去、净改动是空的：没有哪一项说得出在不在，不进回答', () => {
  const [one, two] = [part('left', 1), part('left', 2)], line = (before, after) => ({ b: 'b2', path: 'p0', before, after });
  const versions = [{ v: 1, actor: 'person', entries: [{ b: 'b1', path: 'p0', before: null, after: one }] }, { v: 2, actor: 'person', ...ADOPT, entries: [line(one, two), line(two, one)] }];
  assert.deepEqual([...standingOf({ versions, format })], []);
});

const kind = { itemsOf: format.itemsOf, putItem: (_, data, item, value) => ({ ...data, [item]: value }) };
/** 一颗种子：采纳、人改、别的会话改、撤、重做、恢复几份打乱了来。→ { wrong: 头一处不对的, tags }。 */
function shuffled(seed) {
  const r = random(seed), tags = new Set(), log = [], versions = [], docs = Object.fromEntries(['p0', 'p1', 'p2'].map((path) => [path, part(path, 1, 1)])), book = stepLedger(kind, 0, docs);
  const edited = (most) => {
    const next = structuredClone(book.now);
    for (let n = 1 + r.int(most); n > 0; n -= 1) next[r.pick(Object.keys(next))][r.pick(['a', 'b'])] = 1 + r.int(4);
    return next;
  };
  const line = (after, mark) => {
    const v = versions.length + 1;
    versions.push({ v, actor: 'person', ...mark, entries: Object.keys(after).filter((path) => JSON.stringify(after[path]) !== JSON.stringify(book.now[path])).map((path) => ({ b: `b${v}`, path, before: book.now[path], after: after[path] })) });
    return v;
  };
  const ids = new Map(); // 流水的一步 → 批编号
  let next = []; // 撤完常有别人插一手再重做：不连着来，重做时跳过几项的很少碰上
  for (let n = 0; n < 24; n += 1) {
    const act = next.shift() ?? r.pick(['adopt', 'adopt', 'hand', 'other', 'undo', 'undo', 'redo', 'restore', 'restore']);
    if (act === 'undo' && next.length === 0 && r.int(4) === 0) next = ['other', 'redo'];
    log.push(act);
    if (act === 'undo' || act === 'redo') {
      const tip = book.tip(act), one = tip && book.turned(act);
      if (!tip) continue;
      const v = one.landed.length > 0 ? line(one.want, { stack: 'st', undoes: ids.get(tip) }) : versions.length;
      book.turn(act, v, one.want, one);
      if (one.landed.length > 0) ids.set(book.tip(act === 'undo' ? 'redo' : 'undo'), `b${v}`);
      if (one.landed.length > 0 && one.landed.length < tip.changes.length) tags.add(`${act}跳过几项`);
    } else {
      const to = act === 'restore' ? r.pick(book.versions) : undefined, paths = to && Object.keys(docs).filter(() => r.int(2) === 0), after = to ? { ...book.now, ...Object.fromEntries(paths.map((path) => [path, to.docs[path]])) } : edited(act === 'adopt' ? 4 : 2);
      if (JSON.stringify(after) === JSON.stringify(book.now)) continue;
      const v = line(after, { stack: act === 'other' ? 'other' : 'st', ...(to ? { restoredFrom: to.version } : {}), ...(act === 'adopt' ? { operation: `o${book.count()}`, proposal: { id: 'p' } } : {}) });
      book.write(v, after, { to, ours: act !== 'other', ...(act === 'adopt' ? { adopt: {} } : {}) });
      if (act !== 'other') ids.set(book.tip('undo'), `b${v}`);
    }
    const said = standingOf({ versions, format });
    for (let k = 0; k < book.count(); k += 1) {
      const [is, want] = [said.get(`o${k}`), book.all(k)];
      if (is !== want) return { wrong: `种子 ${seed}：${log.join(' ')}，第 ${k + 1} 次采纳账上说 ${is}，该是 ${want}`, tags };
      tags.add(want === undefined ? '只退了一部分' : `说得准：${want}`);
    }
  }
  return { tags };
}

test('打乱了来：账上说在、不在的，和逐项记着退没退的流水一字不差', () => {
  const tags = new Map(), from = Number(process.env.SEED ?? 1), many = Number(process.env.SEEDS ?? 1500);
  for (let seed = from; seed < from + many; seed += 1) {
    const { wrong, tags: met } = shuffled(seed);
    assert.equal(wrong, undefined);
    for (const tag of met) tags.set(tag, (tags.get(tag) ?? 0) + 1);
  }
  if (process.env.SEEDS) console.log([...tags]);
  for (const tag of ['undo跳过几项', 'redo跳过几项', '只退了一部分', '说得准：true', '说得准：false']) assert.ok((tags.get(tag) ?? 0) > 20, `没走到：${tag}`);
});
