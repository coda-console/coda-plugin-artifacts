// 采纳还在不在（lib/steps.mjs 的 standingOf），直接喂版本记录：工具和页面不容易摆出来的几种。走真的工具的在 three-d-adopt.test.mjs，打乱了来的在两份 adopt-random。
import assert from 'node:assert/strict';
import test from 'node:test';
import { standingOf } from '../plugin/lib/steps.mjs';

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

test('采纳加了一份文档：整份去掉才算退回来', () => {
  const docs = [{}, { p0: part('left', 1) }, { p0: part('left', 2), p1: part('new', 1) }], undo = { 2: ADOPT, 3: { stack: 'st', undoes: 'b2' } };
  assert.equal(told([...docs, { p0: part('left', 1) }], undo), false);
  assert.equal(told([...docs, { p0: part('left', 1), p1: part('new', 1) }], undo), undefined);
  assert.equal(told([...docs, docs[1], docs[2]], { ...undo, 4: { stack: 'st', undoes: 'b3', redo: true } }), true);
});

test('记录缺了一版，那时什么样说不出：恢复到它附近的说不准，不猜', () => {
  const docs = [{}, { p0: part('left', 1) }, { p0: part('left', 2) }, { p0: part('left', 2, 5) }, { p0: part('left', 3, 5) }, { p0: part('left', 1) }], marks = { 2: ADOPT, 5: { stack: 'st', restoredFrom: 1 } };
  assert.equal(told(docs, marks), false);
  assert.equal(told(docs, { ...marks, 5: { stack: 'st', restoredFrom: 3 } }, { lost: [3] }), undefined);
});
