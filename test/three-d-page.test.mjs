// 三维页面里不带画面的那两样：换文件只认最后一次（model-editor/src/latest.ts）；正写着的草稿、挑中的那一件跟着换过的文件走，
// 用的是模块跟批注的同一份 follow（model-editor/src/host.ts）。
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { registerHooks } from 'node:module';
import { test } from 'node:test';
import { carried, dotsOn, stillPicked } from '../vendor/open-artifacts/packages/model-editor/src/host.ts';
import { latestOnly } from '../vendor/open-artifacts/packages/model-editor/src/latest.ts';
import { compare } from '../plugin/lib/three-d/compare.mjs';
import { nowOf } from '../plugin/lib/three-d/edit.mjs';
import { threeD } from '../plugin/view/host/formats/three-d.mjs';
import { threeDFormat } from '../plugin/lib/formats/three-d.mjs';
import { threeDPlaces } from '../plugin/lib/formats/three-d-places.mjs';
import { builder } from './fixtures/three-d/make.mjs';

// 看旧版本那一份还引着公用的版本控制器（要打过包才有的库），这里只用它比两版的那一个函数：控制器给个空壳。
const SHELL = 'data:text/javascript,export const connectVersionViewer = null, createVersionViewer = null;';
const hooks = registerHooks({ resolve: (name, context, next) => (name === '@openartifactsai/editor-kit/versions' ? { url: SHELL, format: 'module', shortCircuit: true } : next(name, context)) });
const { differencesOf } = await import('../vendor/open-artifacts/packages/model-editor/src/old-version.ts');
hooks.deregister();

/** 一趟假的打开：`table` 是表上现在是哪一份，`finish(src)`、`break(src)` 让那一份载好、载坏。 */
function loader() {
  const world = { table: 'A', shown: null, failed: [], dropped: [], pending: new Map(), asked: [] };
  const latest = latestOnly({
    wanted: () => world.table,
    shown: () => world.shown,
    load(src, signal) {
      world.asked.push(src);
      return new Promise((resolve, reject) => world.pending.set(src, { signal, resolve: () => resolve(src), reject }));
    },
    show: (made) => (world.shown = made),
    fail: (error) => world.failed.push(error.message),
    discard: (made) => world.dropped.push(made),
  });
  const turn = () => new Promise((done) => setImmediate(done));
  return {
    world,
    latest,
    async to(src) {
      world.table = src;
      void latest.take();
      await turn();
    },
    async finish(src) {
      world.pending.get(src).resolve();
      await turn();
    },
    async break(src, message) {
      world.pending.get(src).reject(new Error(message));
      await turn();
    },
  };
}

const code = await (async () => {
  const [glb, parts, view, size] = await Promise.all(['glb', 'parts', 'view', 'size'].map((name) => import(`../plugin/lib/three-d/${name}.mjs`)));
  return { glb, parts, view, size, places: threeDPlaces };
})();

test('看着 A，换成 B 还在载又换回 A：B 作废，载好了也不摆上来', async () => {
  const e = loader();
  await e.to('A');
  await e.finish('A');
  await e.to('B');
  await e.to('A');
  assert.equal(e.world.pending.get('B').signal.aborted, true);
  await e.finish('B');
  assert.equal(e.world.shown, 'A');
  assert.deepEqual([e.world.asked, e.world.dropped, e.world.failed], [['A', 'B'], ['B'], []]);
});

test('接连换两次只认最后一次；作废的那次载坏了不报；同一份的消息再来不重新载', async () => {
  const e = loader();
  await e.to('A');
  await e.to('A');
  assert.deepEqual(e.world.asked, ['A']);
  await e.to('B');
  await e.to('C');
  await e.finish('C');
  await e.break('B', 'B 坏了');
  await e.finish('A');
  assert.deepEqual([e.world.shown, e.world.failed, e.world.dropped], ['C', [], ['A']]);
  await e.to('D');
  await e.break('D', 'D 坏了');
  assert.deepEqual(e.world.failed, ['D 坏了']);
});

test('表换了还没来得及叫 take：载好、载坏都再核一遍表上的是不是这一份', async () => {
  const e = loader();
  await e.to('A');
  e.world.table = 'B';
  await e.finish('A');
  assert.deepEqual([e.world.shown, e.world.dropped], [null, ['A']]);
  await e.to('B');
  e.world.table = 'C';
  await e.break('B', 'B 坏了');
  assert.deepEqual(e.world.failed, []);
});

const documents = (bytes) => threeDFormat.parse(bytes).documents;
/** 一间屋：一块半个四边形的板（`upper` 换另一半，外框面数一样）和一张桌子；`inside`：板和它上一层同名，归进上一层那一件。 */
function room({ upper = false, inside = false } = {}) {
  const b = builder();
  const board = {
    attributes: { POSITION: b.accessor(new Float32Array([0, 0, 0, 1, 0, 0, 1, 1, 0, 0, 1, 0]), 5126, 'VEC3', { min: [0, 0, 0], max: [1, 1, 0] }) },
    indices: b.accessor(new Uint16Array(upper ? [0, 2, 3] : [0, 1, 2]), 5123, 'SCALAR'),
  };
  const leaf = b.node({ name: inside ? '架子' : '板', translation: [0, 1, 0], mesh: b.mesh([board]) });
  const shelf = b.node({ name: '架子' }, [leaf, b.node({ name: '腿', mesh: b.mesh([b.shape([0.1, 1, 0.1], 12)]) })]);
  b.roots(b.node({ name: '屋' }, [shelf, b.node({ name: '桌子', translation: [5, 0, 0], mesh: b.mesh([b.shape([1, 1, 1], 6)]) })]));
  return b.bytes();
}
const idOf = (table, name) => [...table.keys()].find((path) => table.get(path).name === name);
const draftOn = (table, part) => ({ part, src: table.get('model').src.slice(0, 16), point: [0.25, 0.25, 0], turn: { yaw: 0, pitch: 0, dist: 3, target: [0, 0, 0] } });

test('正写着的草稿走模块那一份 follow：形状没变是准的，换了数据块标推的，归进别的件里点不留', () => {
  const before = documents(room());
  const board = idOf(before, '板');
  const same = carried(code, draftOn(before, board), before, documents(room()));
  assert.equal(same.sure, undefined);
  const recut = carried(code, draftOn(before, board), before, documents(room({ upper: true })));
  assert.deepEqual([recut.part, recut.point, recut.sure], [board, [0.25, 0.25, 0], 'likely']);
  const merged = documents(room({ inside: true }));
  const moved = carried(code, draftOn(before, board), before, merged);
  if (moved.sure !== 'guess') assert.deepEqual([moved.point, moved.sure], [undefined, 'likely']);
  assert.notEqual(moved.sure, undefined);
});

test('挑中的那一件：认得准才接着挑着，推的、说不准的放下', () => {
  const before = documents(room());
  const board = idOf(before, '板'), desk = idOf(before, '桌子');
  assert.equal(stillPicked(code, board, before, documents(room())), board);
  assert.equal(stillPicked(code, desk, before, documents(room({ upper: true }))), desk);
  assert.equal(stillPicked(code, 'parts/999', before, documents(room())), null);
  const gone = new Map(documents(room()));
  gone.delete(desk);
  assert.equal(stillPicked(code, desk, before, gone), null);
});

test('时间轴上的点和画图、地址用同一种找法：段短了点停在末尾，段没了点在第一段开头', () => {
  const clips = [{ name: '走', long: 2 }, { name: '跳', long: 1 }];
  const notes = [
    { id: 'kept', place: { clip: '跳', time: 0.5 } },
    { id: 'short', place: { clip: '走', time: 3 } },
    { id: 'gone', place: { clip: '挥手', time: 0.8 } },
    { id: 'still', place: { clip: '走' } },
    { id: 'none', place: null },
    { id: 'numbered', place: { clip: '第2段', time: 0.5, src: 'b'.repeat(16) } },
  ];
  assert.deepEqual(dotsOn(code, { src: 'a'.repeat(64), clips }, '走', notes), [{ id: 'short', time: 2 }, { id: 'gone', time: 0 }, { id: 'numbered', time: 0 }], '照别的一版说的「第2段」不照号点');
  assert.deepEqual(dotsOn(code, { src: 'a'.repeat(64), clips }, '跳', notes), [{ id: 'kept', time: 0.5 }]);
});

test('页面不再自己认件；载大小和跟一步的两份模块都交给了它', async () => {
  const src = new URL('../vendor/open-artifacts/packages/model-editor/src/', import.meta.url);
  // 认件只有 parts.mjs 那一份：页面只经交进来的 `code` 叫它（藏着的号要跟过换了的文件），不引、不另写。
  for (const name of readdirSync(src)) assert.doesNotMatch(readFileSync(new URL(name, src), 'utf8').replaceAll('code.parts.matchParts(', ''), /matchParts/, name);
  assert.equal(typeof threeD.connect, 'function');
  const said = String(threeD.connect);
  assert.match(said, /lib\/three-d\/size\.mjs/);
  assert.match(said, /formats\/three-d-places\.mjs/);
});

test('和现在比：只是挪了的那件也列出来，跟着它走的不列', () => {
  const b = builder(), cube = (name) => b.mesh([b.shape([1, 1, 1], 12)], name);
  const cup = b.node({ name: '杯子', mesh: cube('cup'), translation: [0, 1, 0] });
  const desk = b.node({ name: '桌子', mesh: cube('desk') }, [cup]);
  b.roots(desk, b.node({ name: '椅子', mesh: cube('chair'), translation: [3, 0, 0] }));
  b.finish();
  const { documents: before } = threeDFormat.parse(b.bytes()), path = `parts/${desk}`;
  const after = new Map(before).set(path, { ...before.get(path), move: [0, 0, 2] });
  assert.deepEqual(differencesOf({ compare }, before, after), [{ part: path, kind: 'changed' }]);
});

/** 一张桌子上放着杯子，旁边一把椅子：认出来的那张表，和改它的办法。 */
function desked() {
  const b = builder(), cube = (name) => b.mesh([b.shape([1, 1, 1], 12)], name);
  const cup = b.node({ name: '杯子', mesh: cube('cup'), translation: [0, 1, 0] });
  const desk = b.node({ name: '桌子', mesh: cube('desk') }, [cup]);
  b.roots(desk, b.node({ name: '椅子', mesh: cube('chair'), translation: [3, 0, 0] }));
  b.finish();
  const { documents: before } = threeDFormat.parse(b.bytes());
  const after = (edits) => new Map([...before].map(([path, data]) => [path, edits[path] ? { ...data, ...edits[path] } : data]));
  const differ = (edits) => differencesOf({ compare, edit: { nowOf } }, before, after(edits)).map((one) => one.part ?? one.kind).sort();
  return { before, after, differ, cup: `parts/${cup}`, desk: `parts/${desk}` };
}
const moved = { move: [0, 0, 2] }, red = { paint: { 0: { color: '#ff0000' } } };

test('和现在比：自己也挪过的上层照样列，整个模型挪了列整个模型；只是跟着底下变了的不列', () => {
  const { differ, cup, desk } = desked();
  assert.deepEqual(differ({ [cup]: moved, [desk]: moved }), [cup, desk].sort(), '两件都挪了');
  assert.deepEqual(differ({ [cup]: red, [desk]: moved }), [cup, desk].sort(), '挪了桌子、换了杯子的色');
  assert.deepEqual(differ({ model: moved }), ['model'], '整个模型挪了');
  assert.deepEqual(differ({ [cup]: red }), [cup], '只换了杯子的色，桌子不列');
  assert.deepEqual(differ({ [cup]: moved }), [cup], '只挪了杯子，桌子不列');
  assert.deepEqual(differ({ [cup]: red, [desk]: red }), [cup, desk].sort(), '两件自己都换了色');
});

test('和现在比：整个模型自己换了色（一整块的模型没有零件）照样列它', () => {
  const b = builder();
  b.roots(b.node({ name: '凳子', mesh: b.mesh([b.shape([1, 1, 1], 12)], 'stool') }));
  b.finish();
  const { documents: before } = threeDFormat.parse(b.bytes());
  assert.deepEqual([...before.keys()], ['model']);
  const after = new Map(before).set('model', { ...before.get('model'), ...red });
  assert.deepEqual(differencesOf({ compare, edit: { nowOf } }, before, after), [{ part: 'model', kind: 'changed' }]);
});

test('和现在比：认法不同、有几项没比的，照实说，不当没变', () => {
  const { before } = desked();
  const note = '这两版是用不同的认法认的，样子、外框和摆在哪没比';
  const compareOld = () => ({ added: [], unsure: [], changed: [], unchecked: ['moved'], note });
  assert.deepEqual(differencesOf({ compare: compareOld }, before, before), [{ kind: 'unchecked', note }]);
});
