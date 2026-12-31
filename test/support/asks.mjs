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
/** 「裁紧一点」：四边各留主角短边的几成。 */
const ROOM = Number(/各留它短边的 ([\d.]+)/.exec(text)[1]);
/** 照「裁紧一点」那几句算框：主角四边留空，补到 `within`（现在的框，没裁过是整张）的长宽比，伸出去就整个挪回来，比它还大就停在它那儿。没歪没拉正的。 */
export function tight([x, y, w, h], within) {
  const { at, size } = within, room = Math.min(w, h) * ROOM, ratio = size[0] / size[1];
  const tall = Math.min(size[1], Math.max(h + 2 * room, (w + 2 * room) / ratio)), wide = [tall * ratio, tall];
  const corner = [x + w / 2, y + h / 2].map((mid, i) => Math.min(at[i] + size[i] - wide[i], Math.max(at[i], mid - wide[i] / 2)));
  return { ...within, at: corner.map(whole), size: wide.map(whole) };
}
/** 「松紧」紧的那头：照那句话算，四边的空 ÷ 那个方向的边长 × 几，挑最小的取整，有个上限。 */
const [CLOSER, CLOSEST] = /÷ 框在这个方向的边长 × (\d+)」，挑最小的取整，最多 (\d+)/.exec(text).slice(1).map(Number);
export const closest = ([x, y, w, h], { at, size }) => Math.min(CLOSEST, ...[[x - at[0], 0], [y - at[1], 1], [at[0] + size[0] - x - w, 0], [at[1] + size[1] - y - h, 1]].map(([gap, i]) => Math.floor((gap / size[i]) * CLOSER)));
/** 「椭圆」：绕着外框，半径是一半的 `more` 倍，32 点。 */
export const oval = ([x, y, w, h], more) => ovalOf([x + w / 2, y + h / 2], (w / 2) * more, (h / 2) * more, 32);
const ovalOf = ([x, y], rx, ry, n) => Array.from({ length: n }, (_, i) => {
  const turn = (i / n) * 2 * Math.PI;
  return [whole(x + rx * Math.cos(turn)), whole(y + ry * Math.sin(turn))];
});
const rgbOf = (color) => [1, 3, 5].map((i) => Number.parseInt(color.slice(i, i + 2), 16));
/** 「融进去」里说的浓淡：平均色的（最大 − 最小）÷（最大 ＋ 最小）。 */
export const deep = (color) => { const all = rgbOf(color), [high, low] = [Math.max(...all), Math.min(...all)]; return high + low === 0 ? 0 : (high - low) / (high + low); };
/** 「光色跟上底图」有同类的那几步里的数：范围两头各放几成；明暗先写差的几倍、多暗的写几倍、多亮的写几倍、最多多少；浓淡往下往上各乘多少、最少最多多少。 */
const TENTHS = ' 一二三四五';
const WIDER = /最小的减(.)成，到最大的加(.)成/.exec(text).slice(1).map((one) => TENTHS.indexOf(one) / 10);
const [TWICE, DARK, MUCH, BRIGHT, LITTLE, MOST] = /先写差的 (\d) 倍，小图不到 (\d+) 的 (\d) 倍，过了 (\d+) 的 ([\d.]+) 倍；同样三处再量，还差就照刚才升了多少按比例补，最多 ±(\d+)/.exec(text).slice(1).map(Number);
const [LESS, MORE, LEAST, TOP] = /× (\d+)，要加浓的改乘 (\d+)，最少 (-\d+)，最多 (\d+)/.exec(text).slice(1).map(Number);
const middle = (all) => all.sort((a, b) => a - b)[all.length >> 1];
/**
 * 照那几步走。`measure(tone)`：小图写成这样以后三处的 { light, mean }（不给 `tone` 是还没加这一层）；`kin`：参照的三处。
 * 回答这一层该写的 { light, saturation }；一开始就都在范围里的回答 null：不加这一层。
 */
export async function follow(measure, kin) {
  const lightOf = ({ light }) => light[1], deepOf = ({ mean }) => deep(mean), now = (own, of) => middle(own.map(of)), within = (v, low, high) => Math.min(high, Math.max(low, v));
  const off = (own, of) => { const all = kin.map(of), v = now(own, of); return within(v, Math.min(...all) * (1 - WIDER[0]), Math.max(...all) * (1 + WIDER[1])) - v; };
  const write = async (light, saturation) => ({ light, saturation, own: await measure({ light, saturation }) });
  const strays = (own) => off(own, lightOf);
  /** 补明暗：还差（`lacks`）多少，先写几倍，再照升了多少补一次。 */
  async function pull(from, lacks = strays) {
    const was = now(from.own, lightOf), short = lacks(from.own);
    if (short === 0) return from;
    const first = await write(within(whole(from.light + short * (was < DARK ? MUCH : was > BRIGHT ? LITTLE : TWICE)), -MOST, MOST), from.saturation), left = lacks(first.own), rose = now(first.own, lightOf) - was;
    return left === 0 || rose === 0 ? first : write(within(whole(first.light + (left * (first.light - from.light)) / rose), -MOST, MOST), from.saturation);
  }
  const bare = { light: 0, saturation: 0, own: await measure() };
  if (off(bare.own, lightOf) === 0 && off(bare.own, deepOf) === 0) return null;
  let made = await pull(bare);
  const far = off(made.own, deepOf) / now(made.own, deepOf);
  if (far !== 0) {
    const thick = await write(made.light, within(whole(far * (far < 0 ? LESS : MORE)), LEAST, TOP));
    const held = now(made.own, lightOf);
    made = await pull(thick, far > 0 ? (own) => Math.max(0, held - now(own, lightOf)) : strays); // 加浓压暗的补回来；减淡提亮的，出了范围才拉
    // 拉明暗又把浓淡带出去了：先顾浓淡，一半一半往回退。
    for (let tries = 0; tries < 3 && off(thick.own, deepOf) === 0 && off(made.own, deepOf) !== 0; tries += 1) made = tries === 2 ? thick : await write(whole((made.light + thick.light) / 2), thick.saturation);
  }
  return { light: made.light, saturation: made.saturation };
}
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
 * tone（有同类的，`follow` 算出来的）, own（没有同类的，小图的 { light, mean }）, white（底图里该是白的那处的 mean）, paper（底图的三个数）, colored（前面刚做过「颜色」）, ink（标题照底的深浅定的颜色）, now（要改的那行字现在的 text）, top（标题能用的那一条的高）, spot（算好的位置，{ at, size? }）, crop（算好的框，null 是量不准、不写）, color（从画面里取的） }。回答 { 层的编号: 内容 }，和文里一样的形状；用不着填的原样。
 */
export function fill(json, { w, h, star, mid, area, light, logo, tone, own, white, paper, ord, now, top, spot, color, colored, ink, crop }) {
  const made = clone(json), short = Math.min(w, h);
  for (const [id, data] of Object.entries(made)) {
    if (id === 'frame') {
      if (crop) data.box = crop;
      else delete made.frame;
      continue;
    }
    if (id === 'title' && data.kind === 'text') {
      const size = whole(Math.min(top * 0.6, (w * 0.6) / [...data.text.t].length));
      Object.assign(data.text, { size, ...(ink ? { color: ink } : {}) });
      data.at = [whole(w / 2), whole(top / 2 + short * 0.025 + size * 0.38)];
    } else if (data.text && now) data.text = resized(data.text, now);
    if (data.text?.color && color) data.text.color = color;
    if (data.at && spot) data.at = spot.at;
    if (spot?.size) data.text = { ...data.text, size: spot.size };
    if (data.kind !== 'adjust') continue;
    if (area && data.area?.invert) data.area = { type: 'polygon', points: area.points, feather: data.area.feather, invert: true }; // 「只调背景」：反着用，羽化照文里的
    else if (area) data.area = { type: 'polygon', points: area.points, feather: whole(area.short / (id === 'faded' ? 8 : 5)) };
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
    if (id === 'match' && tone) Object.assign(data.adjust, { ...tone, warm: 0 });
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
