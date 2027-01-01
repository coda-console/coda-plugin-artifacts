// 「请助手做」三维那几个词的做法和判法。做法从技能 three-d 的 references/asks.md 里读，不另有一套；
// 判法只看 `.glb` 里的数：改之前、改之后各按文件认一遍，量颜色、糙、金属、占的框。单测和真的助手考试用同一份。
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { hsl, isGray } from '../../plugin/lib/proposal/kits/color.mjs';
import { threeDKit } from '../../plugin/lib/proposal/kits/three-d.mjs';
import { itemsOf, load, pose } from '../../plugin/lib/three-d/draw/scene.mjs';
import { laidOut, underOf } from '../../plugin/lib/three-d/draw/under.mjs';
import { factsOf, sizeOf, upOf } from '../../plugin/lib/three-d/edit.mjs';
import { outliner } from '../../plugin/lib/three-d/extent.mjs';
import { readGlb } from '../../plugin/lib/three-d/glb.mjs';
import { partOfNode } from '../../plugin/lib/three-d/parts.mjs';

// ---- 做法 ----
const text = readFileSync(new URL('../../plugin/skills/three-d/references/asks.md', import.meta.url), 'utf8');
const knobOf = (part) => {
  const found = /^- 旋钮：`(\w+)`「([^」]+)」(-?[\d.]+)～(-?[\d.]+)，现在 (-?[\d.]+).*?`([^`]+)`$/m.exec(part);
  return found && { id: found[1], label: found[2], min: Number(found[3]), max: Number(found[4]), value: Number(found[5]), code: found[6] };
};
/** 节名 → Map(词名 → { code（文里那一行写法）, knob }）。头一节是共通的几步。 */
export const sections = new Map(text.split(/^## /m).slice(2).map((body) => {
  const [head, ...parts] = body.split(/^### /m);
  return [head.split('\n', 1)[0].trim(), new Map(parts.map((part) => [part.split('\n', 1)[0].trim(), { code: /^`([^`]*kit\.[^`]*)`$/m.exec(part)?.[1], knob: knobOf(part) }]))];
}));
/** 文里的 12、13、14 换成这几件（一遍换完：换进去的编号自己也可能是 12）；`gap` 是「放稳」读到的那个数。 */
export function filled(code, paths, { gap } = {}) {
  const ids = paths.map((path) => (path === 'model' ? "'model'" : path.slice(6))), listed = code.includes('13, 14]');
  return code.replace(/\[12, 13, 14\]|\[13, 14\]|\[12\]|(?<![\d.])12(?!\d)|-0\.05/g, (said) => {
    if (said === '-0.05') return gap === undefined ? said : String(-gap);
    if (said === '12') return listed || ids.length === 1 ? ids[0] : `[${ids.join(', ')}]`;
    return `[${(said === '[13, 14]' ? ids.slice(1) : ids).join(', ')}]`;
  });
}

// ---- 量 ----
const sha = (bytes) => createHash('sha256').update(bytes).digest('hex');
/** 一份 `.glb` 里的数 → { table, kit（box 连底下的）, own（只它自己的框）, size, under(路径) }。 */
export async function measure(bytes) {
  const { json, bin } = readGlb(bytes), table = factsOf(json, { src: sha(bytes) }), scene = await load(bytes, json, { bin, bare: true });
  const items = await itemsOf(scene, pose(scene, null)), partOf = (node) => partOfNode(table, node) ?? 'model', shapes = new Map();
  for (const { node, position, prim } of items) {
    const part = partOf(node);
    if (!shapes.has(part)) shapes.set(part, outliner());
    shapes.get(part).add(position, prim.indices);
  }
  const boxes = Object.fromEntries([...shapes].map(([part, shape]) => [part, shape.points()]).filter(([, points]) => points)), laid = laidOut(items, partOf);
  return {
    table, size: sizeOf(table.get('model')), kit: threeDKit({ docs: table, boxes }),
    own: (path) => (boxes[path] ? threeDKit({ docs: table, boxes: { [path]: boxes[path] } }).box(path) : null),
    under: (path) => underOf(laid, new Set(below(table, [path]))),
  };
}
/** 这几件连它们底下的。 */
const below = (table, roots) => [...table.keys()].filter((path) => { for (let at = path; at !== null; at = upOf(table, at)) if (roots.includes(at)) return true; return false; });
const above = (table, roots) => roots.flatMap((path) => { const all = []; for (let at = upOf(table, path); at !== null; at = upOf(table, at)) all.push(at); return all; });

// ---- 判 ----
const close = (a, b, slack) => a.every((v, k) => Math.abs(v - b[k]) <= slack);
const boxOff = (a, b, slack) => (a === null || b === null ? a !== b : !close([...a.min, ...a.max], [...b.min, ...b.max], slack));
const hueOff = (a, b) => { const off = Math.abs(hsl(a).h - hsl(b).h) % 360; return Math.min(off, 360 - off); };
/** 一种颜色算不算还是那个颜色：灰的不许冒出颜色，有颜色的色相差不到 20 度。 */
const sameHue = (from, to) => (isGray(from) ? isGray(to) : isGray(to) || hueOff(from, to) <= 20);

/** 改料的词：一种换得了的料从 from 到 to 对不对，不对的回一句。`touch`：准改哪几项。 */
const LOOKS = {
  'color.darker': { touch: ['color'], skip: ({ color }) => hsl(color).l < 0.1, check: (from, to) => {
    const [a, b] = [hsl(from.color).l, hsl(to.color).l];
    return !sameHue(from.color, to.color) ? '颜色跑了' : b > a - 0.04 && b > a * 0.88 ? '几乎没变暗' : b < a * 0.3 ? '成一团黑了' : null;
  } },
  'color.lighter': { touch: ['color'], skip: ({ color }) => hsl(color).l > 0.9, check: (from, to) => {
    const [a, b] = [hsl(from.color).l, hsl(to.color).l];
    return !sameHue(from.color, to.color) ? '颜色跑了' : b < a + 0.05 && b < 0.95 ? '几乎没变亮' : b > 0.985 ? '白成一片了' : null;
  } },
  'color.vivid': { touch: ['color'], skip: ({ color, pic }) => pic || isGray(color), still: true, check: (from, to) => {
    const [a, b] = [hsl(from.color).s, hsl(to.color).s];
    return !sameHue(from.color, to.color) ? '颜色跑了' : b < a + 0.08 && b < 0.95 ? '几乎没变鲜' : Math.abs(hsl(to.color).l - hsl(from.color).l) > 0.15 ? '明暗跟着变了' : null;
  } },
  'color.muted': { touch: ['color'], skip: ({ color, pic }) => pic || isGray(color), still: true, check: (from, to) => {
    const [a, b] = [hsl(from.color).s, hsl(to.color).s];
    return !sameHue(from.color, to.color) ? '颜色跑了' : b > a - 0.08 ? '几乎没变素' : b < 0.04 ? '成灰的了' : Math.abs(hsl(to.color).l - hsl(from.color).l) > 0.15 ? '明暗跟着变了' : null;
  } },
  'color.pick': { touch: ['color'], skip: ({ pic }) => pic, still: true, check: () => null },
  'finish.metal': { touch: ['metal', 'rough'], skip: ({ mapped }) => mapped, check: (_, to) => (to.metal < 0.8 ? '不像金属' : to.rough > 0.55 ? '太糙，像铅' : null) },
  'finish.gloss': { touch: ['rough'], skip: ({ rough, mapped }) => mapped || rough < 0.1, check: (from, to) => (to.rough > from.rough * 0.75 ? '几乎没变亮面' : null) },
  'finish.matte': { touch: ['rough'], skip: ({ rough }) => rough > 0.75, check: (from, to) => (to.rough < Math.min(0.8, from.rough + 0.2) ? '几乎没变哑' : null) },
};

/** 改大小、摆放的词：`from` `to` 是改之前、之后量的，`given`：{ ref（转歪之前的那份）, gap（改之前离底下多远） }。回一句句不对的。 */
const PLACES = {
  'size.bigger': (one) => grown(one, 1.05, 1.5),
  'size.smaller': (one) => grown(one, 0.6, 0.95),
  'place.upright': ({ paths, to, slack, given }) => paths.flatMap((path) => {
    const [b, ref] = [to.kit.box(path), given.ref.kit.box(path)];
    return [...(close(b.size, ref.size, slack) ? [] : ['还歪着']), ...(close([b.center[0], b.center[2]], [ref.center[0], ref.center[2]], slack) ? [] : ['左右前后挪了']),
      ...(Math.abs(b.min[1] - ref.min[1]) <= slack || Math.abs(to.under(path)?.gap ?? 0) <= slack ? [] : ['没回到转之前的高度，也没落地'])];
  }),
  'place.settle': ({ paths, from, to, slack }) => paths.flatMap((path) => {
    const [a, b] = [from.kit.box(path), to.kit.box(path)], gap = from.under(path)?.gap ?? 0;
    return [...(close(a.size, b.size, slack) ? [] : ['大小、角度变了']), ...(Math.abs(a.min[1] - gap - b.min[1]) <= slack ? [] : ['没落稳']), ...(close([a.center[0], a.center[2]], [b.center[0], b.center[2]], slack) ? [] : ['左右前后挪了'])];
  }),
  'place.row': ({ paths, from, to, slack }) => {
    const now = spread(to, paths), was = spread(from, paths, now.k), other = now.k === 0 ? 2 : 0, line = now.boxes.map((one) => one.center[other]);
    return [...(Math.max(...line) - Math.min(...line) <= slack ? [] : ['没在一条线上']), ...(Math.max(...now.gaps) - Math.min(...now.gaps) <= slack ? [] : ['间隔不匀']),
      ...(Math.min(...now.gaps) >= -slack ? [] : ['叠在一起了']), ...(close([now.low, now.high], [was.low, was.high], slack * 5) ? [] : ['两头跑远了']), ...flat(from, to, paths, slack)];
  },
  'place.closer': (one) => spaced(one, (was, now) => (now > was * 0.75 ? '几乎没靠拢' : now < -one.slack ? '叠在一起了' : null)),
  'place.apart': (one) => spaced(one, (was, now) => (now < Math.max(was * 1.3, one.slack * 2) ? '几乎没分开' : now > Math.max(was * 5, one.from.kit.box(one.paths).size[spread(one.from, one.paths).k]) ? '散得太开了' : null)),
};
const grown = ({ paths, from, to, slack }, least, most) => paths.flatMap((path) => {
  const [a, b] = [from.kit.box(path), to.kit.box(path)], times = b.size.map((v, k) => v / a.size[k]).filter((_, k) => a.size[k] > slack);
  return [...(Math.max(...times) - Math.min(...times) < 0.01 ? [] : ['三边的倍数不一样']), ...(times[0] >= least && times[0] <= most ? [] : [`是原来的 ${times[0].toFixed(3)} 倍`]),
    ...(Math.abs(a.min[1] - b.min[1]) <= slack ? [] : ['底动了']), ...(close([a.center[0], a.center[2]], [b.center[0], b.center[2]], slack) ? [] : ['跑到别处去了'])];
});
/** 几件沿散得最开的那根横轴排开：→ { k, boxes, gaps, low, high }。 */
function spread({ kit }, paths, axis) {
  const all = paths.map((path) => kit.box(path)), wide = (k) => Math.max(...all.map((one) => one.center[k])) - Math.min(...all.map((one) => one.center[k])), k = axis ?? (wide(2) > wide(0) ? 2 : 0);
  const boxes = all.sort((a, b) => a.center[k] - b.center[k]);
  return { k, boxes, gaps: boxes.slice(1).map((one, n) => one.min[k] - boxes[n].max[k]), low: boxes[0].min[k], high: boxes.at(-1).max[k] };
}
const flat = (from, to, paths, slack) => paths.flatMap((path) => {
  const [a, b] = [from.kit.box(path), to.kit.box(path)];
  return [...(close(a.size, b.size, slack) ? [] : ['大小、角度变了']), ...(Math.abs(a.min[1] - b.min[1]) <= slack ? [] : ['高低变了'])];
});
function spaced({ paths, from, to, slack }, check) {
  const was = spread(from, paths), now = spread(to, paths, was.k), mean = (all) => all.reduce((sum, v) => sum + v, 0) / all.length, wrong = check(mean(was.gaps), mean(now.gaps));
  return [...(wrong ? [wrong] : []), ...flat(from, to, paths, slack)];
}

const KEYS = ['color', 'rough', 'metal'];
const sameLook = (a, b) => KEYS.every((key) => (key === 'color' ? [1, 3, 5].every((i) => Math.abs(Number.parseInt(a.color.slice(i, i + 2), 16) - Number.parseInt(b.color.slice(i, i + 2), 16)) <= 1) : Math.abs(a[key] - b[key]) < 0.002));
/** 料一点没动的几件对不对：→ 动了的名字。 */
const repainted = (from, to, paths) => paths.filter((path) => { const [a, b] = [from, to].map(({ table }) => table.get(path)?.looks ?? []); return a.length !== b.length || a.some((look, k) => !sameLook(look, b[k])); });

/** 配成一套：有一件当主，没动；别的每一件没花纹的料，要么一对一照它的，要么都是它有的。 */
function matched({ paths, from, to }) {
  const plain = (one, path) => below(one.table, [path]).flatMap((at) => { const { looks = [], lacks } = one.table.get(at); return looks.filter((look) => !look.fixed && !look.pic && !lacks?.length); });
  const now = paths.map((path) => plain(to, path)), same = (a, b) => a.length === b.length && a.every((look, k) => sameLook(look, b[k]));
  const mains = now.filter((list, n) => same(list, plain(from, paths[n])));
  if (mains.length === 0) return ['没有一件留着原来的样子当主'];
  return mains.some((main) => now.every((list) => same(list, main) || (list.length !== main.length && list.every((look) => main.some((one) => sameLook(one, look)))))) ? [] : ['还不是一套'];
}

/**
 * 一个词做得对不对 → 一句句不对的，空的就是对。`id`：词的编号；`paths`：说着哪几件；`from` `to`：改之前、之后的 measure；
 * `given`：{ ref（摆正：转歪之前那份的 measure，挪过的连着挪）, riders（放在它上面、跟着走也行的几件）, also（同一句里还要了别的几样：说着的这几件上别的变了不算错） }。
 */
export function judge(id, { paths, from, to, given = {} }) {
  if (to.table.size !== from.table.size) return ['零件的数目变了'];
  const slack = from.size * 0.002, mine = below(from.table, paths), look = LOOKS[id], name = (path) => from.table.get(path).name ?? '整个模型';
  const loose = new Set([...mine, ...above(from.table, paths), ...below(from.table, given.riders ?? [])]), wrong = [];
  const painted = repainted(from, to, look || id === 'color.match' || given.also ? [...from.table.keys()].filter((path) => !mine.includes(path)) : [...from.table.keys()]);
  if (painted.length > 0) wrong.push(`不该动的颜色、质感动了：${painted.map(name).join('、')}`);
  const held = [...from.table.keys()].filter((path) => path !== 'model' && ((!given.also && (look || id === 'color.match')) || !loose.has(path)));
  const moved = held.filter((path) => boxOff(from.own(path), to.own(path), slack));
  if (moved.length > 0) wrong.push(`不该动的挪了、变大小了：${moved.slice(0, 5).map(name).join('、')}`);
  if (id === 'color.match') return [...wrong, ...matched({ paths, from, to })];
  if (!look) return [...wrong, ...PLACES[id]({ paths, from, to, slack, given })];
  let count = 0;
  for (const path of mine) {
    const { looks = [], lacks } = from.table.get(path);
    for (const [k, was] of looks.entries()) {
      const now = to.table.get(path).looks[k], other = KEYS.filter((key) => !look.touch.includes(key) && !sameLook({ ...was, [key]: now[key] }, was));
      if (other.length > 0 && !given.also) wrong.push(`「${name(path)}」顺手改了 ${other.join('、')}`);
      if (was.fixed || lacks?.length) continue;
      if (look.skip(was)) { if (look.still && !sameLook(was, now)) wrong.push(`「${name(path)}」灰的、带花纹的不该改`); continue; }
      count += 1;
      const off = look.check(was, now);
      if (off) wrong.push(`「${name(path)}」第 ${k} 种料${off}`);
    }
  }
  return count === 0 ? [...wrong, '这几件上没有这个词改得了的料，题出错了'] : wrong;
}
