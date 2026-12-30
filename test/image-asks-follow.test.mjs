// 「光色跟上底图」稳不稳：参照的几颗和小图上随机挑几小块，照技能里那几步机械地算，走几百遍。
// 挑到哪几块，结果都不该比做之前离参照更远，也不该调灰；本来就对得上的，多半一动不动。原来的规则（照某一小块走满）放进来要红。
import assert from 'node:assert/strict';
import test from 'node:test';
import { adjuster } from '../plugin/lib/image/core.mjs';
import { crop, numbersOf } from '../plugin/lib/image/pixels.mjs';
import { BOWL, fruit, STUCK } from './support/ask-fruit.mjs';
import { deep, follow } from './support/asks.mjs';
import { random } from './support/random.mjs';

const TIMES = 200;
const toned = (image, { light = 0, saturation = 0 } = {}) => {
  const turn = adjuster({ type: 'tone', light, contrast: 0, warm: 0, saturation }), data = new Uint8ClampedArray(image.data), out = [0, 0, 0];
  for (let i = 0; i < data.length; i += 4) {
    turn(data[i], data[i + 1], data[i + 2], out);
    data.set(out, i);
  }
  return { ...image, data };
};
const thin = ({ data }, step = 11) => { const some = []; for (let i = 0; i < data.length; i += 4 * step) some.push(...data.subarray(i, i + 4)); return { w: some.length / 4, h: 1, data: Uint8ClampedArray.from(some) }; };
/** 整颗（几颗）的平均亮度和浓淡。 */
function whole(...images) {
  const { mean } = numbersOf({ w: images.reduce((n, { w, h }) => n + w * h, 0), h: 1, data: Uint8ClampedArray.from(images.flatMap(({ data }) => [...data])) }), [r, g, b] = [1, 3, 5].map((i) => Number.parseInt(mean.slice(i, i + 2), 16));
  return { light: 0.2126 * r + 0.7152 * g + 0.0722 * b, deep: deep(mean) };
}
/** 一小块，照文里说的取那颗的四分之一到三分之一宽。`third`：只在左、中、右哪一边挑。 */
const patch = (r, image, third) => { const w = Math.round(image.w / 4) + r.int(Math.round(image.w / 12)), h = Math.round(w * 0.8), wide = third === undefined ? image.w : image.w / 3; return crop(image, [Math.round((third ?? 0) * wide) + r.int(Math.max(1, wide - w)), r.int(image.h - h), w, h]); };

/** 现在的规则。 */
const now = (own, kin) => follow((tone) => own.map((one) => numbersOf(tone ? toned(one, tone) : one)), kin);
/** 原来的规则：两边各挑一小块，照那一块走满。 */
const before = ([own], [kin]) => {
  const at = (light) => numbersOf(toned(own, { light })), gap = (light) => kin.light[1] - at(light).light[1], most = (v) => Math.min(60, Math.max(-60, v));
  const first = most(gap(0)), off = deep(kin.mean) / deep(at(first).mean) - 1;
  return { light: most(first + gap(first)), saturation: Math.round(off < 0 ? Math.max(-30, off * 60) : Math.min(60, off * 80)) };
};

/** 走一遍遍，数一数。`pick`：参照的三处从哪来。 */
async function walk(rule, look, { one = false } = {}) {
  const r = random(41), bowl = BOWL.map((each) => fruit(r, each)), [light, color] = STUCK[look], stuck = fruit(r, { light, deep: color }), few = thin(stuck), was = whole(few), all = whole(...bowl.map((each) => thin(each)));
  const count = { 更远: 0, 调灰: 0, 没动: 0 };
  for (let i = 0; i < TIMES; i++) {
    const order = bowl.map((each) => [r.next(), each]).sort(([a], [b]) => a - b).map(([, each]) => each), lone = bowl[i % bowl.length], from = one ? [lone, lone, lone] : order.slice(0, 3), kin = one ? whole(thin(lone)) : all;
    const tone = await rule([0, 1, 2].map((third) => patch(r, stuck, third)), from.map((each, third) => numbersOf(patch(r, each, one ? third : undefined)))), to = whole(toned(few, tone ?? {}));
    // 「更远」：离参照整体的差比原来大。明暗大不过 3 级、做完还在一成以内的，看不出来，不算。
    const further = (of, eye) => Math.abs(to[of] - kin[of]) > Math.max(Math.abs(was[of] - kin[of]) + eye, kin[of] * 0.1);
    if (further('light', 3) || further('deep', 0.01)) count.更远 += 1;
    if (to.deep < Math.min(kin.deep, was.deep) * 0.9) count.调灰 += 1;
    if (!tone || (tone.light === 0 && tone.saturation === 0)) count.没动 += 1;
  }
  return count;
}

/** 六种小图各走一轮，加在一起数。 */
async function all(t, rule, options) {
  const each = [], sum = { 更远: 0, 调灰: 0 };
  for (const look of Object.keys(STUCK)) {
    const count = await walk(rule, look, options);
    each.push(`${look} 更远 ${count.更远}、调灰 ${count.调灰}、没动 ${count.没动}`);
    for (const key of Object.keys(sum)) sum[key] += count[key];
    if (look === '对得上') sum.没动 = count.没动;
  }
  t.diagnostic(`${TIMES * each.length} 次：${each.join('；')}`);
  return sum;
}
// 百分之一：三处碰巧都挑在暗边或亮边上，躲不干净。
test('照现在的规则，随便挑哪几块，结果都不比做之前离参照更远，不调灰；本来对得上的多半不动', async (t) => {
  const { 更远, 调灰, 没动 } = await all(t, now);
  assert.ok(更远 <= TIMES * 6 * 0.01, `更远 ${更远}`);
  assert.equal(调灰, 0);
  assert.ok(没动 >= TIMES * 0.9, `没动 ${没动}`);
});
// 偏鲜的那颗减淡以后平均亮度会高 6 级左右，中间那个数看不出来：浓淡近了一大截，明暗算「更远」。
test('画面里只有一颗同类，在它身上左、中、右各挑一处：也不调灰，更远的不过百分之三', async (t) => {
  const { 更远, 调灰, 没动 } = await all(t, now, { one: true });
  assert.ok(更远 <= TIMES * 6 * 0.03, `更远 ${更远}`);
  assert.equal(调灰, 0);
  assert.ok(没动 >= TIMES * 0.6, `没动 ${没动}`);
});
test('写坏了考得出来：两边各挑一小块、照它走满，本来对得上的多半被带远，还有调灰的', async (t) => {
  const { 更远, 调灰, 没动 } = await all(t, before);
  assert.ok(更远 >= TIMES * 6 * 0.2 && 调灰 > 0 && 没动 < TIMES * 0.05, `更远 ${更远}，调灰 ${调灰}，没动 ${没动}`);
});
