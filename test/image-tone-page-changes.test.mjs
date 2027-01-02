// 面板采纳了哪几处（image-editor/src/changes.ts）：退回照模块的分法按项，面板的几根跟着停按数。
import assert from 'node:assert/strict';
import test from 'node:test';
import * as doc from '../plugin/lib/image/doc.mjs';
import * as items from '../plugin/lib/image/items.mjs';
import { editorSource } from './support/editor.mjs';
import { randomTone, world } from './support/image-world.mjs';
import { random } from './support/random.mjs';

const { follow, ownChange, stands, startOf } = (await editorSource()('image-editor/src/changes')).changesOf({ doc, items });
const SEED = 1_045_201, ZERO = { type: 'tone', light: 0, contrast: 0, warm: 0, saturation: 0 };
const layer = (adjust, looks = {}) => ({ kind: 'adjust', name: '调色', by: 'agent', place: { in: null, ord: '5' }, adjust, ...looks });
const at = (adjust, looks) => ({ canvas: { w: 1 }, 'layers/t': layer(adjust, looks) });
const back = (adoption, docs) => startOf(adoption, { docs, boxes: {} }).docs;
const panel = (...ids) => ({ controls: ids.map((id) => ({ id, kind: 'slider', min: -100, max: 100, step: 1, value: 0 })) });

test('一种颜色是一项：退回整个退；照值看，全回到采纳前才算不在了', () => {
  const [before, after] = [at({ ...ZERO, greens: { hue: 5, saturation: 0, lightness: 0 } }), at({ ...ZERO, shadows: 30, greens: { hue: 5, saturation: 40, lightness: 0 } })];
  const own = ownChange({ version: 1, inputs: {} }, before, after);
  assert.deepEqual(own.pairs.map(({ item }) => item).sort(), ['adjust.greens', 'adjust.shadows']);
  assert.equal(JSON.stringify(back(own, after)), JSON.stringify(before));
  assert.equal(stands(own, at({ ...ZERO, light: 9, shadows: 30, greens: { hue: 5, saturation: 40, lightness: 0 } })), true, '人动了别的一项');
  assert.equal(stands(own, at({ ...ZERO, shadows: 30, greens: { hue: 12, saturation: 40, lightness: 0 } })), true, '人改了它的色相');
  assert.equal(stands(own, at({ ...ZERO, greens: { hue: 12, saturation: 40, lightness: 0 } })), true, '只拨回了一项');
  assert.equal(stands(own, at({ ...ZERO, light: 9, greens: { hue: 5, saturation: 0, lightness: 0 } })), false, '两项都拨回去了');
});

test('原来没有的一项，退回是去掉，不是写成 null：退完的文档模块收得下', () => {
  const own = ownChange({ version: 1, inputs: {} }, at(ZERO), at({ ...ZERO, vibrance: 20, blues: { hue: 0, saturation: 9, lightness: 0 } }, { glow: undefined, opacity: 0.5 }));
  const docs = back(own, at({ ...ZERO, vibrance: 20, blues: { hue: 0, saturation: 9, lightness: 0 } }, { opacity: 0.5 }));
  assert.equal(JSON.stringify(docs), JSON.stringify(at(ZERO)));
  assert.equal(doc.problemOf('layers/t', docs['layers/t']), undefined);
});

test('跟着停按数：绿的浓淡、羽化各认各的；没写的当 0；两根采纳时同一个数的认不出，不跟', () => {
  const area = (feather) => ({ area: { type: 'polygon', points: [[0, 0], [9, 0], [9, 9]], feather, about: [] } });
  const own = ownChange({ version: 1, inputs: { green: 40, soft: 25, dark: 30 } }, at(ZERO, area(10)), at({ ...ZERO, shadows: 30, greens: { hue: 0, saturation: 40, lightness: 0 } }, area(25)));
  const all = panel('green', 'soft', 'dark');
  assert.deepEqual(follow(all, own, at({ ...ZERO, shadows: 35, greens: { hue: 12, saturation: 55, lightness: 0 } }, area(60))), { green: 55, soft: 60, dark: 35 });
  assert.deepEqual(follow(all, own, at(ZERO, area(25))), { green: 0, soft: 25, dark: 0 }, '人拨回 0，文档里就没有了');
  const cleared = ownChange({ version: 1, inputs: { green: 0 } }, at({ ...ZERO, greens: { hue: 0, saturation: 40, lightness: 0 } }), at(ZERO));
  assert.deepEqual(follow(panel('green'), cleared, at({ ...ZERO, greens: { hue: 0, saturation: 7, lightness: 0 } })), { green: 7 }, '采纳的就是拨回 0');
  const twins = ownChange({ version: 1, inputs: { a: 20, b: 20 } }, at(ZERO), at({ ...ZERO, shadows: 20, highlights: 20 }));
  assert.deepEqual(follow(panel('a', 'b'), twins, at({ ...ZERO, shadows: 50, highlights: 20 })), {});
  assert.deepEqual(follow(panel('green'), own, { canvas: { w: 1 }, 'layers/t': layer({ type: 'invert' }) }), {}, '换成了别的调色，没有这个数');
});

test('随机：采纳什么就退得掉什么，键一个不多一个不少，模块都收得下；退哪几项和模块按步撤销的分法一样', () => {
  let changed = 0;
  for (let seed = SEED; seed < SEED + 60; seed += 1) {
    const it = world(seed), r = random(seed);
    const now = () => structuredClone(Object.fromEntries(it.documents));
    for (let i = 0; i < 4; i += 1) it.add();
    const before = now();
    for (let i = 0; i < 3; i += 1) it.step();
    const tone = [...it.documents].find(([, data]) => data.adjust?.type === 'tone');
    if (tone && r.int(2)) it.documents.set(tone[0], { ...tone[1], adjust: randomTone(r) });
    const after = now(), own = ownChange({ version: 1, inputs: {} }, before, after);
    assert.ok(stands(own, after), `${seed}`);
    const docs = back(own, after);
    for (const path of new Set([...Object.keys(before), ...Object.keys(after)])) {
      assert.deepEqual(docs[path] ?? null, before[path] ?? null, `种子 ${seed} ${path}`);
      if (docs[path]) assert.equal(doc.problemOf(path, docs[path]), undefined, `种子 ${seed} ${path}`);
      if (!before[path] || !after[path]) continue;
      const [a, b] = [items.itemsOf(path, before[path]), items.itemsOf(path, after[path])];
      const mine = own.pairs.filter((one) => one.path === path).map(({ item }) => item).sort();
      assert.deepEqual(mine, [...new Set([...a.keys(), ...b.keys()])].filter((item) => !doc.equal(a.get(item), b.get(item))).sort(), `种子 ${seed} ${path}`);
      changed += mine.length;
    }
    if (own.pairs.length > 0) assert.equal(stands(own, before), false);
  }
  assert.ok(changed > 60, String(changed));
});
