// 三维的一份文档照它自己的「项」归（plugin/lib/proposal/reach.mjs 的 `items`）：交的是撤销用的那份 itemsOf、putItem。
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { asSeen, leavesOut, onlyReached } from '../plugin/lib/proposal/reach.mjs';
import { itemsOf, putItem } from '../plugin/lib/three-d/edit.mjs';
import { builder } from './fixtures/three-d/make.mjs';
import { built } from './support/three-d-edit.mjs';

const items = { itemsOf: (_, data) => itemsOf(data), putItem: (_, data, item, value) => putItem(data, item, value) };
/** 一把椅子、一张桌子，都没改过。 */
function room() {
  const b = builder();
  const wood = b.material('wood');
  const part = (name, x) => b.node({ name, mesh: b.mesh([{ ...b.shape([1, 1, 1], 4), material: wood }]), translation: [x, 0, 0] });
  b.roots(part('chair', 0), part('table', 3));
  const { table } = built(b.finish());
  return [...table].find(([, data]) => data.name === 'chair');
}
const but = (data, changes) => Object.entries(changes).reduce((one, [item, value]) => putItem(one, item, value), data);

test('左右拖过 0.5，面板只拨高低：归完左右还在，颜色也还是人改的', () => {
  const [path, chair] = room();
  const now = { [path]: but(chair, { 'move.0': 0.5, 'paint.0.color': '#ff0000' }) };
  const kept = onlyReached(now, { [path]: but(chair, { 'move.1': 0.2 }) }, [{ [path]: but(chair, { 'move.1': 0.4 }) }], { items });
  assert.deepEqual(kept, { [path]: but(chair, { 'move.0': 0.5, 'move.1': 0.2, 'paint.0.color': '#ff0000' }) });
});

test('拨过的控件管的都归它：就是算出来的那一份；拨回没改过的样子，改动那半就没有了', () => {
  const [path, chair] = room();
  const now = { [path]: but(chair, { 'move.1': 0.5 }) };
  const own = { [path]: but(chair, { 'move.1': 0.2, scale: 2 }) };
  const kept = onlyReached(now, own, [{ [path]: but(chair, { 'move.1': 0.3, scale: 3 }) }], { items });
  assert.deepEqual(kept, own);
  assert.equal(leavesOut(now, own, kept), false);
  assert.deepEqual(onlyReached(now, { [path]: chair }, [now], { items }), { [path]: chair });
});

test('点了「采纳」以后别人只动了左右：要写的高低没变，照写', () => {
  const [path, chair] = room();
  const at = (x, y) => but(chair, { 'move.0': x, 'move.1': y });
  const seen = { docs: { [path]: at(0.5, 0) }, changes: { [path]: at(0.5, 0.2) } };
  assert.equal(asSeen(seen, { docs: { [path]: at(0.9, 0) }, changes: { [path]: at(0.9, 0.2) } }, { items }), true);
  assert.equal(asSeen(seen, { docs: { [path]: at(0.5, 0.1) }, changes: { [path]: at(0.5, 0.2) } }, { items }), false);
});
