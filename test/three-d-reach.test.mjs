// 三维的一份文档照它自己的「项」归（plugin/lib/proposal/reach.mjs 的 `items`）：交的是撤销用的那份 itemsOf、putItem。
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { applyWrites } from '../plugin/lib/proposal/apply.mjs';
import { threeDKit } from '../plugin/lib/proposal/kits/three-d.mjs';
import { contested } from '../plugin/lib/proposal/probe.mjs';
import { asSeen, leavesOut, onlyReached, reverted } from '../plugin/lib/proposal/reach.mjs';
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

test('撤没撤掉：采纳只动了高低，人后来又左右拖过；高低退回去就是撤掉了，左右拖回去不算', () => {
  const [path, chair] = room();
  const made = [{ before: { [path]: but(chair, { 'move.0': 0.5 }) }, after: { [path]: but(chair, { 'move.0': 0.5, 'move.1': 0.2 }) } }];
  const at = (set) => ({ [path]: but(chair, set) });
  assert.equal(reverted(made, at({ 'move.0': 0.9 }), { items }), true);
  assert.equal(reverted(made, at({ 'move.0': 0.9, 'move.1': 0.2 }), { items }), false);
  assert.equal(reverted(made, at({ 'move.1': 0.2 }), { items }), false);
  // 两次都采纳过、又退回第一次之前：中间人换过颜色，不碍事。
  const again = [...made, { before: at({ 'move.0': 0.5, 'move.1': 0.2, 'paint.0.color': '#ff0000' }), after: at({ 'move.0': 0.5, 'move.1': 0.4, 'paint.0.color': '#ff0000' }) }];
  assert.equal(reverted(again, at({ 'move.0': 1, 'paint.0.color': '#ff0000' }), { items }), true);
  assert.equal(reverted(again, at({ 'move.0': 1, 'move.1': 0.2 }), { items }), false);
  // 不说怎么切：一串数照旧当一个整体。
  assert.equal(reverted(made, at({ 'move.0': 0.9 })), false);
});

test('抢没抢同一处：一个管左右、一个管高低不算抢；两个都管高低才算', async () => {
  const [path, chair] = room();
  const number = (id) => ({ id, kind: 'slider', label: id, min: 0, max: 1, step: 0.5, value: 0 });
  const proposal = { controls: [number('side'), number('high')] };
  const fights = async (write) => (await contested(proposal, { docs: { [path]: chair }, items, ask: async (inputs) => ({ [path]: but(chair, write(inputs)) }) })).found.map(({ loser, winner, places }) => [loser.id, winner.id, places.map(({ keys }) => keys.join(' '))]);
  assert.deepEqual(await fights(({ side, high }) => ({ 'move.0': side, 'move.1': high })), []);
  // 高低那颗一动就盖掉左右那颗写的高低。
  assert.deepEqual(await fights(({ side, high }) => ({ 'move.0': 0.1, 'move.1': high || side })), [['side', 'high', [`${path} move.1`]]]);
});

test('一颗管深浅、一颗管质感，写在同一句 `kit.paint` 里：哪一颗拨回原样都不算抢', async () => {
  const [path, chair] = room(), id = path.slice(6), docs = new Map([['model', { box: { size: [1, 1, 1] } }], [path, chair]]), kit = threeDKit({ docs });
  const { color, rough } = chair.looks[0], slider = (one, min, max, step, value) => ({ id: one, kind: 'slider', label: one, min, max, step, value });
  // 两颗的两头都不是原样；拨回原样时那一项收掉，两颗都回去就整个 `paint` 没了。
  const proposal = { controls: [slider('light', -30, 30, 10, 0), slider('rough', 0, 1, 0.25, rough)] }, asked = [];
  const ask = async (inputs) => {
    const { changed } = applyWrites(docs, kit.settle(kit.paint(id, 0, { color: kit.shift(color, { l: inputs.light / 100 }), rough: inputs.rough })));
    asked.push(JSON.stringify(changed.get(path)?.paint));
    return Object.fromEntries(changed);
  };
  const { found, unsure, left } = await contested(proposal, { docs: Object.fromEntries(docs), items, ask });
  assert.deepEqual([found, unsure, left], [[], [], 0]);
  for (const key of ['color', 'rough']) assert.ok(asked.some((one) => one && Object.keys(JSON.parse(one)[0]).join() === key), `没考到只剩 ${key} 的那一档`);
  assert.ok(asked.includes(undefined), '没考到两颗都在原样的那一档');
});
