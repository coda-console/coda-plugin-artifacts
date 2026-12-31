// 调颜色那一栏有哪几样、怎么分组、拨到哪写成什么（image-editor/src/knobs.ts）；桌面先画的和模块存下来的是同一份写法。
import assert from 'node:assert/strict';
import test from 'node:test';
import { act } from '../plugin/lib/image/acts.mjs';
import * as doc from '../plugin/lib/image/doc.mjs';
import { ahead } from '../plugin/view/host/capabilities/layers.mjs';
import { stuck, withValues } from '../vendor/open-artifacts/packages/image-editor/src/desk.ts';
import { createDials } from '../vendor/open-artifacts/packages/image-editor/src/dials.ts';
import { dyeOf, knobsOf, partsOf } from '../vendor/open-artifacts/packages/image-editor/src/knobs.ts';
import { open } from './support/picture-desk.mjs';
import { random } from './support/random.mjs';

const ZERO = { type: 'tone', light: 0, contrast: 0, warm: 0, saturation: 0 }, SEED = 1_045_101;
const TONE = (more = {}, looks = {}) => ({ id: 't', kind: 'adjust', name: '调色', by: 'person', place: { in: null, ord: '5' }, adjust: { ...ZERO, ...more }, ...looks });
const AREA = { area: { type: 'polygon', points: [[0, 0], [90, 0], [90, 90]], feather: 20, about: [{ layer: 'photo', was: [1, 0, 0, 1, 0, 0], saw: { px: 'a'.repeat(64) } }] } };
const names = ({ knobs }) => knobs.map(({ control: { label, ends } }) => (ends ? `${label} ${ends.join('／')}` : label));
const at = (layer, id, more) => partsOf(layer, null, 1600, more).flatMap(({ knobs }) => knobs).find(({ control }) => control.id === id);
const desked = (layer) => open({ w: 1600, h: 1200 }, null, { t: (({ id: _, ...data }) => data)(layer) });

test('从上到下四组；圈了一块才有羽化；两头的字、六个色点、色相往两边转到谁', () => {
  const [light, color, dyes, ...rest] = partsOf(TONE(), null, 1600);
  assert.deepEqual(names(light), ['明暗', '对比', '阴影', '高光']);
  assert.deepEqual(names(color), ['冷暖 冷／暖', '浓淡 淡／浓', '鲜艳度 素／鲜']);
  assert.deepEqual(dyes.dyes.map(({ label, css, moved }) => [label, css, moved]), [['红', '#e5484d', false], ['黄', '#eab308', false], ['绿', '#30a46c', false], ['青', '#12b5cb', false], ['蓝', '#3b6cf6', false], ['洋红', '#d6409f', false]]);
  assert.deepEqual(dyes.dyes.map(({ key }) => names(partsOf(TONE(), null, 1600, { dye: key })[2])), [['洋红', '黄'], ['红', '绿'], ['黄', '青'], ['绿', '蓝'], ['青', '洋红'], ['蓝', '红']].map((ends) => [`色相 ${ends.join('／')}`, '浓淡 淡／浓', '明暗 暗／亮']));
  assert.deepEqual(rest, []);
  const ring = partsOf(TONE({}, AREA), null, 1600);
  assert.deepEqual([ring.length, names(ring[3])], [4, ['羽化']]);
  // 别的几种调色没有分组，照旧。
  assert.deepEqual(partsOf(TONE({}, { adjust: { type: 'invert' }, ...AREA }), null, 1600).map((part) => [part.id, names(part)]), [['all', ['强弱', '羽化']]]);
});

test('动过的颜色有记号，头一回点中的就是它；三个都是 0 的不算动过', () => {
  const layer = TONE({ blues: { hue: 0, saturation: 20, lightness: 0 } });
  assert.deepEqual(partsOf(layer, null, 1600)[2].dyes.filter(({ moved }) => moved).map(({ key }) => key), ['blues']);
  assert.deepEqual([dyeOf(layer), dyeOf(TONE()), dyeOf(TONE({ greens: { hue: 0, saturation: 0, lightness: 0 } }))], ['blues', 'reds', 'reds']);
  assert.equal(partsOf(TONE(), null, 1600, { now: layer })[2].dyes[4].moved, true, '正拨着的也算');
});

test('选中的是字、小图：没有颜色可点，那一栏照样画得出来', () => {
  const place = { in: null, ord: '5' }, at = [1, 0, 0, 1, 0, 0];
  const text = { id: 'a', kind: 'text', name: '字', by: 'person', place, at, text: { value: '字', size: 40, weight: 400, color: '#000000', align: 'left', line: 1.2 } };
  assert.equal(dyeOf(text), 'reds');
  assert.equal(dyeOf({ id: 'b', kind: 'image', name: '图', by: 'person', place, at, opacity: 1 }), 'reds');
  assert.deepEqual(partsOf(text, null, 1600, { dye: dyeOf(text) }).map(({ id }) => id), ['all']);
});

test('色相给人 ±30；存着的更大就放宽到它那么大，正拨着的时候两头不动', () => {
  const far = (hue) => { const { min, max } = at(TONE({ greens: { hue, saturation: 0, lightness: 0 } }), 'adjust.greens.hue', { dye: 'greens' }).control; return [min, max]; };
  assert.deepEqual([far(0), far(12), far(-75)], [[-30, 30], [-30, 30], [-75, 75]]);
  const [still, now] = [-75, -10].map((hue) => TONE({ greens: { hue, saturation: 0, lightness: 0 } }));
  const { control } = at(still, 'adjust.greens.hue', { dye: 'greens', now });
  assert.deepEqual([control.min, control.max], [-75, 75]);
});

test('拨回 0：后加的几样交 null，旧的四样照写 0；一种颜色整份写，三个都回 0 交 null', () => {
  for (const key of ['shadows', 'highlights', 'vibrance']) assert.deepEqual([at(TONE(), `adjust.${key}`).set(0), at(TONE(), `adjust.${key}`).set(9)], [{ [`adjust.${key}`]: null }, { [`adjust.${key}`]: 9 }]);
  for (const key of ['light', 'contrast', 'warm', 'saturation']) assert.deepEqual(at(TONE(), `adjust.${key}`).set(0), { [`adjust.${key}`]: 0 });
  const greens = TONE({ greens: { hue: 0, saturation: 30, lightness: 0 } }), how = { dye: 'greens' };
  assert.deepEqual(at(greens, 'adjust.greens.hue', how).set(-8), { 'adjust.greens': { hue: -8, saturation: 30, lightness: 0 } });
  assert.deepEqual(at(greens, 'adjust.greens.saturation', how).set(0), { 'adjust.greens': null });
});

test('键盘半秒里接着拨一种颜色的两根：两根都算，一步写完', () => {
  const it = desked(TONE()), dials = createDials({ desk: it.desk, id: 't', pressing() {} });
  for (const [name, value] of [['saturation', 30], ['lightness', -20], ['saturation', 31]]) {
    const still = it.desk.still('t');
    dials.input(at(still, `adjust.greens.${name}`, { dye: 'greens', now: withValues(still, it.desk.trial()?.set ?? {}) }), value);
  }
  it.desk.settle();
  assert.deepEqual([it.acts.length, it.docs().get('layers/t').adjust.greens], [1, { hue: 0, saturation: 31, lightness: -20 }]);
});

test('拨出去再拨回原处：一步都不多，文档一个字没变；六种颜色、后加的三样都是', () => {
  const layer = TONE({ shadows: 20, reds: { hue: 5, saturation: 0, lightness: 0 } });
  for (const dye of ['reds', 'yellows', 'greens', 'cyans', 'blues', 'magentas']) for (const { control } of partsOf(layer, null, 1600, { dye }).flatMap(({ knobs }) => knobs)) {
    const it = desked(layer), was = JSON.stringify([...it.docs()]), dials = createDials({ desk: it.desk, id: 't', pressing() {} });
    const knob = () => at(it.desk.still('t'), control.id, { dye, now: withValues(it.desk.still('t'), it.desk.trial()?.set ?? {}) });
    dials.hold(true);
    dials.input(knob(), 13);
    assert.notEqual(JSON.stringify([...it.desk.docs()]), was, `${control.id} 拨了没动`);
    dials.input(knob(), control.value);
    assert.equal(JSON.stringify(it.desk.docs().get('layers/t').adjust), JSON.stringify(layer.adjust), control.id);
    dials.hold(false);
    assert.deepEqual([it.acts, JSON.stringify([...it.docs()])], [[], was], control.id);
  }
});

test('页面先画的和模块存下来的是同一份：手按着看到的、交出去那一刻的、模块写下的，一个字不差', () => {
  const r = random(SEED), src = 'a'.repeat(64);
  const NEW = ['shadows', 'highlights', 'vibrance', 'reds', 'yellows', 'greens', 'cyans', 'blues', 'magentas'];
  let zeros = 0, kept = 0;
  const start = () => new Map([
    ['canvas', { v: 1, w: 1600, h: 1200, src, kind: 'png', space: 'srgb' }], ['layers/photo', { kind: 'photo', name: '照片', by: 'file', place: { in: null, ord: '1' }, px: src }],
    ['layers/t', (({ id: _, ...data }) => data)(TONE({ shadows: 30, greens: { hue: 10, saturation: 5, lightness: 0 } }))],
  ]);
  for (let i = 0; i < 300; i += 1) {
    const colour = () => r.pick([null, { hue: 0, saturation: 0, lightness: 0 }, { saturation: 1 + r.int(50) }, { hue: 0, saturation: 0, lightness: -0 }, { hue: r.int(60) - 30, saturation: r.int(50), lightness: 0 }]);
    const set = Object.fromEntries(Array.from({ length: 1 + r.int(4) }, () => r.pick(NEW)).map((key) => [`adjust.${key}`, key.endsWith('s') && !['shadows', 'highlights'].includes(key) ? colour() : r.pick([null, 0, r.int(200) - 100])]));
    const it = open({ w: 1600, h: 1200 }, null, { t: start().get('layers/t') });
    assert.ok(it.desk.attempt('t', set, true), JSON.stringify(set));
    const seen = it.desk.docs().get('layers/t');
    const action = { do: 'set', layer: 't', set };
    const [soon, saved] = [ahead(action, start(), doc)['layers/t'], act(action, start()).get('layers/t')];
    for (const one of [seen, soon]) assert.equal(JSON.stringify(one), JSON.stringify(saved), JSON.stringify(set));
    assert.equal(doc.problemOf('layers/t', saved), undefined);
    if (NEW.some((key) => saved.adjust[key])) kept += 1;
    if (Object.values(set).some((value) => value === 0)) zeros += 1;
  }
  assert.ok(zeros > 30 && kept > 100, `${zeros} ${kept}`);
});

test('撤不掉时说得出是哪一样：阴影、绿色，不是笼统的调色', () => {
  const said = (item) => stuck({ done: false, skipped: [{ layer: 't', item, by: 'agent', why: '后来又改过' }] }, '撤', () => TONE());
  assert.deepEqual([said('adjust.shadows'), said('adjust.greens')], ['撤不了：助手后来又改过「调色」的阴影', '撤不了：助手后来又改过「调色」的绿色']);
});
