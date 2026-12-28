// 把技能 image 的 references/asks.md 读成一条条做法，再照文里说的算法填上这一张图的数：考题（image-asks.test.mjs）做的就是文里写的，不另有一套。
import { readFile } from 'node:fs/promises';

const text = await readFile(new URL('../../plugin/skills/image/references/asks.md', import.meta.url), 'utf8');

/** 旋钮那一条：{ inputs: [{ id, label, min, max, value }], compute(kit, 各颗的值) }；没有为 null。 */
function knobsOf(part) {
  const line = /^- 旋钮：(.+)$/m.exec(part)?.[1];
  if (!line) return null;
  const inputs = [...line.matchAll(/`(\w+)`「([^」]+)」(-?[\d.]+)～(-?[\d.]+)，现在 (-?[\d.]+)/g)].map(([, id, label, min, max, value]) => ({ id, label, min: Number(min), max: Number(max), value: Number(value) }));
  const code = /`(kit\..+?)`/.exec(line)[1], run = new Function('kit', 'inputs', `const { ${inputs.map(({ id }) => id).join(', ')} } = inputs; return ${code};`);
  return { inputs, code, compute: (kit, values) => run(kit, values) };
}
/** 节名 → { title, words: 词名 → { json（文里那一段，原样）, more（后面还有的几段）, knobs, part（这一段的原文） } }。 */
export const sections = new Map(text.split(/^## /m).slice(2).map((body) => {
  const [head, ...parts] = body.split(/^### /m), title = head.split('\n', 1)[0].trim();
  return [title, new Map(parts.map((part) => {
    const jsons = [...part.matchAll(/^```json\n([\s\S]*?)\n```$/gm)].map(([, one]) => JSON.parse(one));
    return [part.split('\n', 1)[0].trim(), { part, json: jsons[0], more: jsons.slice(1), knobs: knobsOf(part) }];
  }))];
}));
/** 开头那张表：附注里写的 → 哪一节。 */
export const index = new Map([...text.split(/^## /m)[0].matchAll(/^\| (.+?) \| (.+?) \|$/gm)].slice(2).flatMap(([, from, to]) => from.split('、').map((one) => [one, to])));
/** 词表里的一个词在文里的那一段。 */
export function recipeOf({ rowTitle, title }) {
  const section = index.get(`${rowTitle}·${title}`) ?? index.get(rowTitle);
  return { section, ...sections.get(section)?.get(title) };
}

const clone = (value) => structuredClone(value);
const whole = Math.round;
/** 「椭圆」：绕着外框，半径是一半的 `more` 倍，32 点。 */
export const oval = ([x, y, w, h], more) => ovalOf([x + w / 2, y + h / 2], (w / 2) * more, (h / 2) * more, 32);
const ovalOf = ([x, y], rx, ry, n) => Array.from({ length: n }, (_, i) => {
  const turn = (i / n) * 2 * Math.PI;
  return [whole(x + rx * Math.cos(turn)), whole(y + ry * Math.sin(turn))];
});
const rgbOf = (color) => [1, 3, 5].map((i) => Number.parseInt(color.slice(i, i + 2), 16));
/** 「融进去」里说的浓淡：平均色的（最大 − 最小）÷（最大 ＋ 最小）。 */
export const deep = (color) => { const all = rgbOf(color), [high, low] = [Math.max(...all), Math.min(...all)]; return high + low === 0 ? 0 : (high - low) / (high + low); };
/** 「椭圆外面」：画布四角走一圈，再走椭圆一圈。 */
export const outside = (w, h, ring) => [[0, 0], [w, 0], [w, h], [0, h], [0, 0], ...ring, ring[0]];
const shape = (area, points, feather) => ({ ...area, points, feather: Math.min(500, whole(feather)) });

/** 文里的例子照这么大的画布写。 */
const PAGE = 1200;
/** 「托出主角」：主角本来就暗的，低于多少算、对比和提亮写多少。 */
const DIM = /低于 (\d+) 的（黑猫、暗处的人），`contrast` 只写 (\d+)，`light` 写 (\d+)/.exec(text).slice(1).map(Number);
/** 「别抢眼」：前面刚做过「颜色」的，浓淡只写多少。 */
const AFTER_COLOR = Number(/「颜色」的，`saturation` 只写 (-\d+)/.exec(text)[1]);
/** 文里写着「原来 64 号、500」的那几段：照现在的字号、粗细换算。 */
const resized = (patch, now) => ({ ...patch, ...(patch.size === undefined ? {} : { size: whole((now.size * patch.size) / 64) }), ...(patch.weight === undefined ? {} : { weight: Math.min(900, Math.max(300, now.weight + patch.weight - 500)) }) });

/**
 * 照文里的算法填数。`at`：{ w, h, star（主角外框）, mid（主角中间那一块的中间亮度）, area（圈的一块：{ points, short }）, light（量到的三个数）, logo（{ points（小图的形状）, size }）, ord（影子排在哪）,
 * own、kin（小图、同类各自的 { light, mean }）, wrote（头一步写进去的明暗）, white（底图里该是白的那处的 mean）, paper（底图的三个数）, colored（前面刚做过「颜色」）, ink（标题照底的深浅定的颜色）, now（要改的那行字现在的 text）, top（标题能用的那一条的高）, spot（算好的位置，{ at, size? }）, color（从画面里取的） }。回答 { 层的编号: 内容 }，和文里一样的形状；用不着填的原样。
 */
export function fill(json, { w, h, star, mid, area, light, logo, own, kin, wrote, white, paper, ord, now, top, spot, color, colored, ink }) {
  const made = clone(json), short = Math.min(w, h);
  for (const [id, data] of Object.entries(made)) {
    if (id === 'title' && data.kind === 'text') {
      const size = whole(Math.min(top * 0.6, (w * 0.6) / [...data.text.t].length));
      Object.assign(data.text, { size, ...(ink ? { color: ink } : {}) });
      data.at = [whole(w / 2), whole(top / 2 + short * 0.025 + size * 0.38)];
    } else if (data.text && now) data.text = resized(data.text, now);
    if (data.text?.color && color) data.text.color = color;
    if (data.at && spot) data.at = spot.at;
    if (spot?.size) data.text = { ...data.text, size: spot.size };
    if (data.kind !== 'adjust') continue;
    if (area) data.area = { type: 'polygon', points: area.points, feather: whole(area.short / (id === 'faded' ? 8 : 5)) };
    if (id === 'quieter' && colored) data.adjust.saturation = AFTER_COLOR;
    if (id === 'clear') {
      const low = light[0] * 0.7, high = 255 - (255 - light[2]) * 0.7, mid = light[1];
      data.adjust.rgb = [[low, 0], [(low + mid) / 2, mid / 2 - 8], [mid, mid], [(mid + high) / 2, (mid + 255) / 2 + 8], [high, 255]].map((point) => point.map((v) => Math.min(255, Math.max(0, whole(v)))));
    }
    if (id === 'around') data.area = shape(data.area, outside(w, h, oval(star, 1.4)), Math.min(star[2], star[3]) * 0.45);
    if (id === 'star') data.area = shape(data.area, oval(star, 1.1), Math.min(star[2], star[3]) * 0.3);
    if (id === 'star' && mid < DIM[0]) Object.assign(data.adjust, { contrast: DIM[1], light: DIM[2] });
    if (id === 'corners') data.area = shape(data.area, outside(w, h, oval([0, 0, w, h], 1.04)), short * 0.22);
    if (id === 'match' || id === 'ends') data.area = shape(data.area, logo.points, 0);
    if (id === 'match' && kin) {
      const off = deep(kin.mean) / deep(own.mean) - 1, light = (wrote ?? 0) + kin.light[1] - own.light[1];
      Object.assign(data.adjust, { light: Math.min(60, Math.max(-60, light)), warm: 0, saturation: wrote === undefined ? 0 : whole(off < 0 ? Math.max(-30, off * 60) : Math.min(60, off * 80)) });
    }
    if (id === 'match' && white) Object.assign(data.adjust, { light: own.light[2] < paper[2] / 2 ? 30 : 0, warm: rgbOf(white)[0] - rgbOf(white)[2], saturation: 0 });
    if (id === 'ends') {
      const [black, , bright] = own.light, [low, , high] = paper;
      Object.assign(data.adjust, { black, white: bright, outBlack: low - black >= 10 ? low : black, outWhite: bright - high >= 10 ? high : bright });
    }
    if (id === 'shadow' && logo.stands) {
      const { box: [x, y, wide, high] } = logo, tall = wide * 0.24;
      data.area = shape(data.area, ovalOf([x + wide / 2 + wide * 0.1, y + high], wide * 0.45, tall / 2, 24), Math.min(wide, high) * 0.1);
      data.place.ord = ord;
    } else if (id === 'shadow') {
      const edge = Math.min(...logo.size);
      data.area = shape(data.area, logo.points.map(([x, y]) => [whole(x + edge * 0.03), whole(y + edge * 0.05)]), edge * 0.05);
      data.place.ord = ord;
    }
  }
  return made;
}
/** 「给几个我挑」的一个样子：`kit.set` 用的那几项，字号照画布大小换算。 */
export const lookOf = (items, { w, now }) => Object.fromEntries(Object.entries(items).map(([key, value]) => [key, key === 'text.size' ? whole(now ? (now.size * value) / 64 : (value * w) / PAGE) : value]));
