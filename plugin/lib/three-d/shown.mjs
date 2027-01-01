// 藏和只看它的规则。页面和后台画图引同一份：纯函数，不引 node:。
//
// Shown = { hidden: string[], solo: string[] }，两列装的都是 parts/<节点号>，都空是全露着。
// 一件看得见 = 它和它的上层都不在 hidden，并且（solo 空着，或它、它的某个上层在 solo 里）。
// 不归任何一件的网格（'model'）：solo 空着才看得见。
// hidden 只记最上面那几件；solo 空不空决定是不是「只看着」，所以藏从不动 solo。
// 两列合计最多 MOST 个号：批注的位置、停在哪、焦点三处因此都装得下。上限只在这里管。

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

// 表不改，「谁底下是谁、哪几件自己有网格」记一次就够。
const shaped = new WeakMap();
function treeOf(table) {
  let tree = shaped.get(table);
  if (tree) return tree;
  const kids = new Map(), below = new Map();
  for (const [path, data] of table) {
    if (path === MODEL || data.up === null) continue;
    const up = `parts/${data.up}`;
    if (!kids.has(up)) kids.set(up, []);
    kids.get(up).push(path);
    below.set(up, (below.get(up) ?? 0) + data.tris);
  }
  // 一件的三角形数含下层的：比下层加起来多的那部分是它自己的网格。
  shaped.set(table, tree = { kids, own: (path) => table.get(path).tris > (below.get(path) ?? 0) });
  return tree;
}

const listed = (value, table) => (Array.isArray(value) ? [...new Set(value.filter((path) => typeof path === 'string' && PART.test(path) && table.has(path)))] : []);

/**
 * 从一处、seeing、停在哪读。缺的当空，表里没有的号丢掉。
 * 带着 `src` 而和这张表的对不上：节点号是照别的原件说的，一个都不认。超过上限的（别处写来的）宁可多露。
 */
export function readShown(from, table) {
  const src = table.get(MODEL)?.src;
  if (from?.src !== undefined && !(typeof from.src === 'string' && typeof src === 'string' && src.startsWith(from.src))) return ALL;
  const all = listed(from?.hidden, table);
  const marked = new Set(all);
  let hidden = all.filter((path) => !chainOf(table, path).slice(1).some((up) => marked.has(up)));
  let solo = listed(from?.solo, table);
  if (solo.length > MOST) solo = [];
  hidden = hidden.slice(0, MOST - solo.length);
  return { hidden, solo };
}

/** 写到位置、seeing、停在哪上的两项；空的一列不写。 */
export const writeShown = ({ hidden, solo }) => ({ ...(hidden.length > 0 ? { hidden: [...hidden] } : {}), ...(solo.length > 0 ? { solo: [...solo] } : {}) });

/** → (part) => 这一件（或 'model'）看不看得见。 */
export function seenIn(table, { hidden, solo }) {
  const off = new Set(hidden), on = new Set(solo);
  return (part) => {
    if (part === MODEL) return on.size === 0;
    const chain = chainOf(table, part);
    return !chain.some((path) => off.has(path)) && (on.size === 0 || chain.some((path) => on.has(path)));
  };
}

/** 清单的勾：看它和它底下自己有网格的那几件，'on' 全看得见、'off' 全看不见、'some' 一部分。 */
export function stateOf(table, shown, part) {
  const { kids, own } = treeOf(table), seen = seenIn(table, shown);
  let on = 0, off = 0;
  const walk = (path) => {
    if (own(path)) seen(path) ? on += 1 : off += 1;
    for (const kid of kids.get(path) ?? []) walk(kid);
  };
  walk(part);
  if (on + off === 0) return seen(part) ? 'on' : 'off';
  return off === 0 ? 'on' : on === 0 ? 'off' : 'some';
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
 * 换了文件以后（`found`：parts.matchParts 的结果）。号准的换过去；推的、说不准的放回来，`lost` 是放回来了几件。
 * 只看着的里头有一件认不准，就不再只看着：只去掉它的话，它反而看不见了。
 */
export function carryShown(shown, found) {
  let lost = 0;
  const carry = (list) => [...new Set(list.flatMap((path) => {
    const hit = found.get(path);
    if (hit?.to && hit.sure) return [hit.to];
    lost += 1;
    return [];
  }))];
  const hidden = carry(shown.hidden), before = lost, solo = carry(shown.solo);
  return { shown: { hidden, solo: lost > before ? [] : solo }, lost };
}

/**
 * 照一处看该藏着什么：这一处带了 `turn` 就用它记的（没记藏着的就是当时全露着），没带的照眼前的 `now`；说着的那一件总露出来。
 * 说在整个模型上的点落在不归任何一件的网格上，只有「只看着」挡得住它。
 */
export function shownAt(table, location, now) {
  const base = location?.turn ? readShown(location, table) : now;
  const part = location?.part === MODEL ? (location.point ? MODEL : null) : location?.part;
  if (!part || seenIn(table, base)(part)) return base;
  return show(table, base, [part]);
}
