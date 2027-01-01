// 藏和只看它的规则。页面和后台画图引同一份：纯函数，不引 node:。
//
// Shown = { hidden: string[], solo: string[] }，两列装的都是 parts/<节点号>，都空是全露着。
// 一件看得见 = 它和它的上层都不在 hidden，并且（solo 空着，或它、它的某个上层在 solo 里）。
// 不归任何一件的网格（'model'）：solo 空着才看得见。
// hidden 只记最上面那几件；solo 空不空决定是不是「只看着」，所以藏从不动 solo。
// 两列合计最多 MOST 个号：批注的位置、停在哪、焦点三处因此都装得下。上限只在这里管。
//
// 只有两个问题：这一片网格画不画（seenIn），这一件露着没有、连底下的（stateOf 不是 off）。说着的一处看得见没有（showsIn）照它带没带点问其中一个。
// 两个都查同一张表（sheetOf）：一份 Shown 配一张零件表整个算一次、记住。Shown 交出来以后谁也不改。

import { sameSource } from './view.mjs';

export const MOST = 200;
export const ALL = Object.freeze({ hidden: Object.freeze([]), solo: Object.freeze([]) });
const MODEL = 'model';
const PART = /^parts\/\d+$/;

/** 这一件和它一路的上层，从它往上。 */
function chainOf(table, part) {
  const out = [];
  for (let path = part; path !== MODEL && table.has(path); path = `parts/${table.get(path).up}`) out.push(path);
  return out;
}
const within = (table, part, above) => chainOf(table, part).includes(above);

// 表不改，「谁底下是谁、哪几件自己有网格、上层在前的一个先后」记一次就够。
const shaped = new WeakMap();
function treeOf(table) {
  let tree = shaped.get(table);
  if (tree) return tree;
  const ups = new Map(), tris = new Map();
  for (const [path, data] of table) {
    if (path === MODEL) continue;
    ups.set(path, data.up === null ? null : `parts/${data.up}`);
    tris.set(path, data.tris);
  }
  const kids = new Map(), below = new Map(), order = [];
  let rooted = 0;
  for (const [path, up] of ups) {
    // 上层不在表里的当它直接在整个模型底下。
    if (up === null || !ups.has(up)) {
      order.push(path);
      rooted += tris.get(path);
      continue;
    }
    if (!kids.has(up)) kids.set(up, []);
    kids.get(up).push(path);
    below.set(up, (below.get(up) ?? 0) + tris.get(path));
  }
  // 记录拼回来的表不保证上层在前：从根往下排。
  for (let n = 0; n < order.length; n += 1) order.push(...(kids.get(order[n]) ?? []));
  // 一件的三角形数含下层的：比下层加起来多的那部分是它自己的网格。整个模型的同样算。
  const own = new Set(order.filter((path) => tris.get(path) > (below.get(path) ?? 0)));
  if (table.get(MODEL)?.tris > rooted) own.add(MODEL);
  shaped.set(table, tree = { kids, ups, own, order });
  return tree;
}

// 一张表上最近问过的几份各算成一张，照两列的内容认（问的人多半每回递一个新的对象）。
const sheets = new WeakMap();
const KEPT = 8;
/** → { draws: (part) => 它自己的几片画不画, state: (part) => 它连底下露了几成 }。表里没有的号当没藏。 */
function sheetOf(table, { hidden, solo }) {
  let kept = sheets.get(table);
  if (!kept) sheets.set(table, kept = new Map());
  const key = `${hidden.join()}|${solo.join()}`;
  let sheet = kept.get(key);
  if (sheet) return sheet;
  const { ups, own, order } = treeOf(table);
  const off = new Set(hidden), on = new Set(solo), free = on.size === 0;
  // 从上往下：藏和「在只看的里头」都传给底下的。
  const gone = new Set(), looked = new Set(), drawn = new Map([[MODEL, free]]);
  for (const path of order) {
    const up = ups.get(path);
    if (off.has(path) || gone.has(up)) gone.add(path);
    if (on.has(path) || looked.has(up)) looked.add(path);
    drawn.set(path, !gone.has(path) && (free || looked.has(path)));
  }
  // 从下往上：连底下一共几片（以件算）、画着几片。
  const tally = new Map();
  const add = (path, all, lit) => {
    const had = tally.get(path) ?? [0, 0];
    tally.set(path, [had[0] + all, had[1] + lit]);
  };
  if (own.has(MODEL)) add(MODEL, 1, free ? 1 : 0);
  for (let n = order.length - 1; n >= 0; n -= 1) {
    const path = order[n], up = ups.get(path);
    if (own.has(path)) add(path, 1, drawn.get(path) ? 1 : 0);
    const [all, lit] = tally.get(path) ?? [0, 0];
    add(drawn.has(up) && up !== null ? up : MODEL, all, lit);
  }
  const draws = (part) => drawn.get(part) ?? free;
  const states = new Map();
  for (const path of drawn.keys()) {
    const [all, lit] = tally.get(path) ?? [0, 0];
    states.set(path, all === 0 ? (draws(path) ? 'on' : 'off') : lit === all ? 'on' : lit === 0 ? 'off' : 'some');
  }
  sheet = { draws, state: (part) => states.get(part) ?? (free ? 'on' : 'off') };
  if (kept.size >= KEPT) kept.delete(kept.keys().next().value);
  kept.set(key, sheet);
  return sheet;
}

/** 藏着的里头，上层也藏着的去掉：只记最上面那几件。 */
function outermost(table, paths) {
  const marked = new Set(paths);
  return paths.filter((path) => !chainOf(table, path).slice(1).some((up) => marked.has(up)));
}

const listed = (value, table) => (Array.isArray(value) ? [...new Set(value.filter((path) => typeof path === 'string' && PART.test(path) && table.has(path)))] : []);

/**
 * 从一处、seeing、停在哪读。缺的当空，表里没有的号丢掉。
 * 带着 `src` 而和这张表的对不上：节点号是照别的原件说的，一个都不认。超过上限的（别处写来的）宁可多露。
 */
export function readShown(from, table) {
  if (from && !sameSource(from, table.get(MODEL))) return ALL;
  let hidden = outermost(table, listed(from?.hidden, table));
  let solo = listed(from?.solo, table);
  if (solo.length > MOST) solo = [];
  hidden = hidden.slice(0, MOST - solo.length);
  return { hidden, solo };
}

/** 写到位置、seeing、停在哪上的两项；空的一列不写。 */
export const writeShown = ({ hidden, solo }) => ({ ...(hidden.length > 0 ? { hidden: [...hidden] } : {}), ...(solo.length > 0 ? { solo: [...solo] } : {}) });

/** 这一片网格画不画：→ (part) => 归这一件（或 'model'）的网格画不画。 */
export const seenIn = (table, shown) => sheetOf(table, shown).draws;

/** 清单的勾，也是「这一件露着没有」：看它和它底下自己有网格的那几件，'on' 全画着、'off' 一片没画、'some' 一部分。 */
export const stateOf = (table, shown, part) => sheetOf(table, shown).state(part);

/**
 * 说着的一处看得见没有：→ (place, on) => boolean。`place`：{ part, point? }；`on`：那一点落在哪一件的网格上，只有拿着几何的说得出。
 * 带着点的问那一片画没画（说不出落在哪的照这一件自己的）；没带点的问这一件露着没有，连底下的。
 */
export function showsIn(table, shown) {
  const { draws, state } = sheetOf(table, shown);
  return ({ part, point }, on) => (point ? draws(on ?? part) : state(part) !== 'off');
}

/** 藏这几件。回 null：记不下了（超过 MOST），一件都没藏。 */
export function hide(table, shown, parts) {
  let hidden = [...shown.hidden];
  for (const part of parts) {
    if (!PART.test(part) || !table.has(part) || chainOf(table, part).some((path) => hidden.includes(path))) continue;
    hidden = [...hidden.filter((path) => !within(table, path, part)), part];
  }
  return hidden.length + shown.solo.length > MOST ? null : { hidden, solo: [...shown.solo] };
}

/**
 * 露出这几件，连它底下的一起；总做得成。藏着的是它的上层时，上层换成沿路的兄弟。
 * 记不下那么多兄弟，就把上层整个露出来；只看着的时候往 solo 里加一件都放不下，就不再只看着。宁可多露。
 * 'model'（不归任何一件的网格）只有不再只看着才露得出来。
 */
export function show(table, shown, parts) {
  let hidden = [...shown.hidden], solo = [...shown.solo];
  for (const part of parts) {
    if (part === MODEL) { solo = []; continue; }
    if (!table.has(part)) continue;
    const chain = chainOf(table, part);
    hidden = hidden.filter((path) => path === part || !within(table, path, part));
    const top = chain.findLastIndex((path) => hidden.includes(path));
    const siblings = [];
    for (let n = top; n > 0; n -= 1) siblings.push(...treeOf(table).kids.get(chain[n]).filter((path) => path !== chain[n - 1]));
    hidden = hidden.filter((path) => !chain.includes(path));
    if (solo.length > 0 && !chain.some((path) => solo.includes(path))) solo = [...solo.filter((path) => !within(table, path, part)), part];
    if (hidden.length + solo.length > MOST) solo = [];
    if (hidden.length + siblings.length + solo.length <= MOST) hidden.push(...siblings);
  }
  return { hidden, solo };
}

/** 只看这几件，原来藏的清掉。回 null：超过 MOST。里头有 'model'（整个模型）就是全露着。 */
export function only(parts) {
  if (parts.includes(MODEL)) return ALL;
  const solo = [...new Set(parts.filter((path) => PART.test(path)))];
  return solo.length > MOST ? null : { hidden: [], solo };
}

/**
 * 换了文件以后（`found`：parts.matchParts 的结果）。认得到就换号，推的也算：这是看法，认错一件只是少看见一件。
 * 认不到的放回来，`lost` 是放回来了几件。并进别的件里的（`into`）也算认不到：跟过去会把并进去的那一整件一起藏起来。
 * 只看着的里头有一件认不到，就不再只看着：只去掉它的话，它反而看不见了。
 * `table`：换过以后的那张。两件原来平级、换过以后成了上下层的，藏着的只记上面那件（和读进来的一样归整）。
 */
export function carryShown(shown, found, table) {
  let lost = 0;
  const carry = (list) => [...new Set(list.flatMap((path) => {
    const hit = found.get(path);
    if (hit?.to && !hit.into) return [hit.to];
    lost += 1;
    return [];
  }))];
  const hidden = outermost(table, carry(shown.hidden)), before = lost, solo = carry(shown.solo);
  return { shown: { hidden, solo: lost > before ? [] : solo }, lost };
}

/**
 * 照一处看该藏着什么：这一处带了 `turn` 就用它记的（没记藏着的就是当时全露着），没带的照眼前的 `now`；说着的那一处看不见才露。
 * `on` 同 showsIn 的。这一件一片都没露着的整件露出来；露着一些、只是那一点落在的那片没画的，露那一片归的那一件。
 * 整个模型、又没带点的照当时的。说在整个模型上的点落不到哪一件上时，只有「只看着」挡得住它。
 */
export function shownAt(table, location, now, on) {
  const base = location?.turn ? readShown(location, table) : now;
  const part = location?.part;
  if (!part || (part === MODEL && !location.point) || showsIn(table, base)(location, on)) return base;
  const whole = part !== MODEL && stateOf(table, base, part) === 'off';
  return show(table, base, [whole ? part : on ?? part]);
}
