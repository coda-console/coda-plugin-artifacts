// 已修改（Coda Artifacts）：新增文件。见 vendor/open-artifacts/CHANGES.md。
/**
 * 摆在哪，不碰界面：临时的一块停哪、内容让多少、底边收掉哪几颗、层和贴着的那条落在哪。数字见 docs/design.md「尺寸」。
 * 坐标都是页面坐标。
 */
import type { BlockId, Rect } from './index.ts';

/** 页面宽到这个数算宽。 */
export const WIDE = 640;
export const RIGHT_WIDTH = 280;
/** 离页面边的距离。 */
export const EDGE = 8;
/** 左上、右上两块占到的高（含上下的空）。 */
export const TOP_STRIP = 44;
/** iPhone 上两块看着 32，点得到 44。 */
export const TOP_STRIP_TOUCH = 48;
export const BAR_HEIGHT = 40;
export const BAR_HEIGHT_TOUCH = 44;
export const BAR_GAP = 12;
/** 底边那条连上下的空一共占多少。 */
export const BAR_STRIP = BAR_HEIGHT + BAR_GAP + EDGE + 4;
/** iPhone 上一直开着的那张卡片最多占屏幕高的几成；屏幕矮过 `low` 时放宽到 `more`，四行词不用滚就看得完。 */
export const STAY_SHARE = { usual: 0.6, low: 640, more: 0.76 } as const;
export const stayCap = (height: number): number => height * (height < STAY_SHARE.low ? STAY_SHARE.more : STAY_SHARE.usual);
/** 临时的一块停下面时最多占页面高的几成（编辑器可以另给，见 `ChromeOptions.share`）。 */
export const BLOCK_SHARE: Record<BlockId, number> = { tune: 0.4, comments: 0.6, layers: 0.44 };

export type Dock = 'none' | 'right' | 'bottom' | 'float';

export const isWide = (width: number): boolean => width >= WIDE;

export function dockOf(o: {
  block: BlockId | null; popped: boolean; wide: boolean; side: boolean;
  /** 页面宽，和调整停右边以后内容至少要留多宽：两样都给了才管。 */
  width?: number; keeps?: number;
}): Dock {
  if (o.block === null) return 'none';
  if (!o.wide) return 'bottom';
  if (o.popped && o.block === 'tune') return 'float';
  if (o.side) return 'bottom';
  return o.block === 'tune' && o.width !== undefined && o.keeps !== undefined && o.width - RIGHT_WIDTH < o.keeps ? 'bottom' : 'right';
}

/** 停下面的一块最高多少。 */
export const blockCap = (block: BlockId, pageHeight: number, share: Partial<Record<BlockId, number>> = {}): number => Math.round(pageHeight * (share[block] ?? BLOCK_SHARE[block]));

/**
 * 内容元素要让出多少。`blockHeight` 是停下面那一块现在的高；`bar` 是底下有没有那一条（块停在它上面，内容再往上让）；
 * `side` 是常驻在右边那一列的宽。
 */
export function yieldOf(o: { dock: Dock; blockHeight: number; bar: boolean; side: number }): { right: number; bottom: number } {
  const right = (o.dock === 'right' ? RIGHT_WIDTH : 0) + o.side;
  const bottom = o.dock === 'bottom' ? o.blockHeight + (o.bar ? BAR_STRIP : 0) : 0;
  return { right, bottom };
}

/**
 * 提示条（固定在窗口上）离右边、底边各让开多少。`taken` 是内容让出的，`covered` 是底下浮着的那一条或那颗压住的高，
 * `inset` 是底边安全区，`sheet` 是触屏上从底下升起的框有多高，`lift` 是键盘把贴底的东西顶起来多少。
 */
export function toastOf(o: { taken: { right: number; bottom: number }; covered: number; inset: number; sheet: number; lift: number }): { right: number; foot: number } {
  const under = o.taken.bottom ? o.taken.bottom + o.inset : o.covered;
  return { right: o.taken.right, foot: Math.max(16, Math.max(under, o.sheet) + o.lift + 12) };
}

/** 提示条大约多高（两条叠着时）。 */
const TOAST_BAND = 56;

/**
 * 提示条要出来的那一截上有浮着的小条（贴身条、底中那一句）：让到它上面；上面放不下就不让。
 * `boxes` 是它们在窗口里的上沿和高，`height` 是窗口高，`top` 是顶上要留的一截。
 */
export function toastClear(foot: number, boxes: readonly { y: number; h: number }[], height: number, top: number): number {
  let at = foot;
  // 从最靠下的那一样起：让开它以后可能又撞上更高的那一样。
  for (const box of [...boxes].sort((a, b) => b.y + b.h - a.y - a.h)) {
    if (box.y < height - at && box.y + box.h > height - at - TOAST_BAND) at = height - box.y + 8;
  }
  return at + TOAST_BAND <= height - top ? at : foot;
}

/** 浮着的东西压住内容元素四边各多少。 */
export function coveredOf(o: { dock: Dock; bar: boolean; plus: boolean; touch: boolean }): { top: number; right: number; bottom: number; left: number } {
  const top = o.touch ? TOP_STRIP_TOUCH : TOP_STRIP;
  // 块停下面时，底边那条在块的下面，压不着内容。
  const bottom = o.dock === 'bottom' ? 0 : o.bar ? (o.touch ? BAR_HEIGHT_TOUCH + BAR_GAP + 8 : BAR_STRIP - 8) : o.plus ? 64 : 0;
  return { top, right: 0, bottom, left: 0 };
}

export interface Fit { id: string; width: number; group: number; wide?: boolean; fold?: { into: string; rank: number } }

/** 一条上分组的分隔占多宽。 */
export const SEPARATOR = 9;

/**
 * 面上摆哪些，哪些收进别人的层里。不够宽就按 `rank` 从小到大收；没有能收的就留着（那一条横着滑）。
 * 收进去的那颗自己也被收掉的话，里面的东西跟着它的去处走。
 */
export function fitBar(items: readonly Fit[], available: number, wide: boolean): { shown: string[]; folded: Record<string, string[]>; scroll: boolean } {
  const byId = new Map(items.map((i) => [i.id, i]));
  const gone = new Set(items.filter((i) => i.wide && !wide).map((i) => i.id));
  const width = (): number => {
    const shown = items.filter((i) => !gone.has(i.id));
    return shown.reduce((sum, i) => sum + i.width, 0) + SEPARATOR * Math.max(0, new Set(shown.map((i) => i.group)).size - 1);
  };
  const foldable = items.filter((i) => i.fold && byId.has(i.fold.into) && i.fold.into !== i.id).sort((a, b) => a.fold!.rank - b.fold!.rank);
  for (const item of foldable) {
    if (width() <= available) break;
    gone.add(item.id);
  }
  const folded: Record<string, string[]> = {};
  for (const item of items) {
    if (!gone.has(item.id) || !item.fold) continue;
    let into = item.fold.into;
    const seen = new Set([item.id]);
    while (gone.has(into) && !seen.has(into)) {
      seen.add(into);
      const next = byId.get(into)?.fold?.into;
      if (next === undefined) break;
      into = next;
    }
    if (byId.has(into) && !gone.has(into)) (folded[into] ??= []).push(item.id);
  }
  return { shown: items.filter((i) => !gone.has(i.id)).map((i) => i.id), folded, scroll: width() > available };
}

/**
 * iPhone 左下：撤销、重做排在「请助手做」右边、右下那颗左边。`from`、`to` 是那两颗挨着的边，`each` 是一颗多宽。
 * 回答摆几颗、从哪摆起；中间的空不够各留 `gap` 就两边匀着留，一颗也放不下还是摆一颗。
 */
export function besideAsk(o: { from: number; to: number; each: number; count: number; gap: number }): { count: number; left: number } {
  const room = o.to - o.from;
  const count = Math.max(1, Math.min(o.count, Math.floor((room - 2 * o.gap) / o.each)));
  return { count, left: o.from + Math.max(0, Math.min(o.gap, (room - count * o.each) / 2)) };
}

/**
 * 正在做一件事时，收尾的几颗摆在哪一条的末尾，iPhone 上面那一排靠右有没有一条。`touch` 以外的没有那一排，交了 `beside` 也不看。
 * 「完成」永远最右。
 */
export function endsOf(o: { done: boolean; cancel: boolean; beside: 'ends' | 'acts' | null; touch: boolean }): { bar: ('cancel' | 'done')[]; beside: ('cancel' | 'done')[] | 'acts' | null } {
  const ends = [...(o.cancel ? ['cancel' as const] : []), ...(o.done ? ['done' as const] : [])];
  if (!o.touch || o.beside === null) return { bar: ends, beside: null };
  return o.beside === 'acts' ? { bar: ends, beside: 'acts' } : { bar: [], beside: ends.length > 0 ? ends : null };
}

export interface Size { width: number; height: number }

const clamp = (v: number, lo: number, hi: number): number => Math.max(lo, Math.min(hi, v));
const overlap = (a: Rect, b: Rect): number =>
  Math.max(0, Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x)) * Math.max(0, Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y));

/**
 * 点按钮开的一层落在哪。`from` 是那颗按钮，`host` 是它所在的那一块；不压住左上、右上两块：
 * `host` 在上半页就往下放，在下半页就往上放；放不下就换一边，还不下就限高（里面滚）。
 * 要看着某样东西变的那一层另给 `away`（那样东西），尽量一点不盖它：见 `clearOf`，`area` 是那时能放的范围。
 * 哪儿都躲不开才压上去：这一条的上下都装得下整层的挑压得少的，不然照上面的摆。
 */
export function placeLayer(o: { from: Rect; host: Rect; size: Size; view: Size; top: number; away?: Rect; area?: Rect }): { x: number; y: number; maxHeight: number } {
  const { from, host, size, view } = o;
  const x = clamp(from.x + from.w / 2 - size.width / 2, EDGE, Math.max(EDGE, view.width - EDGE - size.width));
  const below = { y: host.y + host.h + 6, room: view.height - (host.y + host.h + 6) - EDGE };
  const above = { room: host.y - 6 - o.top };
  const upper = host.y + host.h / 2 < view.height / 2;
  let down = upper ? below.room >= size.height || below.room >= above.room : !(above.room >= size.height || above.room >= below.room);
  if (o.away) {
    const clear = clearOf(from, host, size, view, o.away, o.area ?? { x: EDGE, y: o.top, w: view.width - 2 * EDGE, h: view.height - EDGE - o.top });
    if (clear) return clear;
    const hides = (y: number): number => overlap({ x, y, w: size.width, h: size.height }, o.away!);
    if (below.room >= size.height && above.room >= size.height) {
      const [under, over] = [hides(below.y), hides(host.y - 6 - size.height)];
      if (under !== over) down = under < over;
    }
  }
  if (down) return { x, y: below.y, maxHeight: Math.max(0, below.room) };
  const height = Math.min(size.height, above.room);
  return { x, y: Math.max(o.top, host.y - 6 - height), maxHeight: Math.max(0, above.room) };
}

/**
 * 一点不盖 `away` 的地方，挑头一个放得下的：这一条的上面；那样东西的下面；（宽屏）它的右边、左边。
 * 放得下＝整层在 `area` 里，不压那样东西，也不压开它的这一条。都不行回答 `null`。
 */
function clearOf(from: Rect, host: Rect, size: Size, view: Size, away: Rect, area: Rect): { x: number; y: number; maxHeight: number } | null {
  const { width: w, height: h } = size;
  const right = area.x + area.w;
  const bottom = area.y + area.h;
  const x = clamp(from.x + from.w / 2 - w / 2, area.x, Math.max(area.x, right - w));
  const spots = [
    { x, y: host.y - 6 - h },
    { x, y: Math.max(area.y, away.y + away.h + 6, host.y + host.h + 6) },
  ];
  if (isWide(view.width)) {
    const ys = [clamp(away.y, area.y, Math.max(area.y, bottom - h)), host.y + host.h + 6, host.y - 6 - h];
    for (const side of [Math.max(area.x, away.x + away.w + 6), Math.min(right - w, away.x - 6 - w)]) for (const y of ys) spots.push({ x: side, y });
  }
  const spot = spots.find((s) => {
    const r = { ...s, w, h };
    return s.x >= area.x && s.x + w <= right && s.y >= area.y && s.y + h <= bottom && overlap(r, away) === 0 && overlap(r, host) === 0;
  });
  // 摆在条上沿以上的，限高到条为止。
  return spot ? { ...spot, maxHeight: (spot.y + h <= host.y ? host.y : bottom) - spot.y } : null;
}

/** 在某一点平铺（右键、长按）。 */
export function placeAt(at: { x: number; y: number }, size: Size, view: Size, top: number): { x: number; y: number; maxHeight: number } {
  const x = clamp(at.x, EDGE, Math.max(EDGE, view.width - EDGE - size.width));
  const wanted = at.y + size.height + EDGE > view.height ? at.y - size.height : at.y;
  const y = clamp(wanted, top, Math.max(top, view.height - EDGE - size.height));
  return { x, y, maxHeight: Math.max(0, view.height - EDGE - y) };
}

/** 能放的范围上沿比左上右上那一排的下沿低多少。 */
const TOP_GAP = 8;

/**
 * 贴着某样东西的那一条。`below`：放在下面优先（文档的线程），否则上面优先（白板的选中条）。
 * `area` 是能放的范围；那样东西整个在范围外回答 `null`。
 */
export function placeNear(target: Rect, size: Size, area: Rect, below: boolean, gap: number): { x: number; y: number } | null {
  if (target.y + target.h < area.y - 30 || target.y > area.y + area.h || target.x + target.w < area.x || target.x > area.x + area.w) return null;
  const up = target.y - gap - size.height;
  const down = target.y + target.h + gap;
  const bottom = area.y + area.h;
  const y = below ? (down + size.height <= bottom || up < area.y ? down : up) : up >= area.y ? up : down;
  return {
    x: clamp(target.x + target.w / 2 - size.width / 2, area.x, Math.max(area.x, area.x + area.w - size.width)),
    // 能放的范围比它还矮（屏矮、下面停着块）：往上让一点，最多让到顶上那一排的控件下沿（它们和范围之间空着这么多），再不够才压下面的块。
    y: area.h < size.height ? Math.max(0, area.y - TOP_GAP, bottom - size.height) : clamp(y, area.y, bottom - size.height),
  };
}

/**
 * 批注气泡摆在哪。`screen` 是内容那一整块：那样东西整个出了它才回答 `null`。只是压在浮着的那几条下面（在 `area` 外）的，
 * 人还看得见它、点得到它的标记，按夹进 `area` 的位置摆。
 */
export function placeCard(target: Rect, size: Size, screen: Rect, area: Rect, gap: number): { x: number; y: number } | null {
  if (target.y + target.h < screen.y || target.y > screen.y + screen.h || target.x + target.w < screen.x || target.x > screen.x + screen.w) return null;
  return placeNear({ ...target, x: clamp(target.x, area.x - target.w, area.x + area.w), y: clamp(target.y, area.y - target.h, area.y + area.h) }, size, area, true, gap);
}

/** 选中的那样东西的把手露在外面多宽，贴着它的那一条连这一圈也不压。 */
const GRIP = 11;

/** 贴着的那一条在那样东西的哪一边。 */
export type Lie = 'up' | 'down';

/**
 * 同 `placeNear`，另外不盖住 `keep`（那样东西自己的批注标记，手指的热区算在内）。依次找：上下两边（正摆着的那边
 * 没被挡就不换，免得来回跳）、两边横着让开、越过标记再远一点；都不行就取盖住标记中心最少、其次盖住面积最小的。
 * 那样东西自己（连把手）排在标记前面：有一处不压它，就只在不压它的地方里挑；它铺满了能放的范围才不管这一条。
 * 回答里的 `lie` 下次作 `had` 交回来。`keep` 空、上下又放得下时和 `placeNear` 摆在一处。
 */
export function placeClear(target: Rect, size: Size, area: Rect, below: boolean, gap: number, marks: readonly Rect[], had?: Lie): { x: number; y: number; lie: Lie } | null {
  // 条摆上去时坐标取整：标记先向外取整，贴着它摆才不会叠进去半个像素。
  const keep = marks.map((r) => ({ x: Math.floor(r.x), y: Math.floor(r.y), w: Math.ceil(r.x + r.w) - Math.floor(r.x), h: Math.ceil(r.y + r.h) - Math.floor(r.y) }));
  const base = placeNear(target, size, area, below, gap);
  if (!base) return null;
  const lie = (y: number): Lie => (y < target.y ? 'up' : 'down');
  const done = (x: number, y: number): { x: number; y: number; lie: Lie } => ({ x, y, lie: lie(y) });
  // 比 `gap` 窄一点：正常那两排贴着它摆，不算压。
  const grip = Math.min(GRIP, gap - 1);
  const own = { x: target.x - grip, y: target.y - grip, w: target.w + 2 * grip, h: target.h + 2 * grip };
  const onOwn = (x: number, y: number): boolean => overlap({ x, y, w: size.width, h: size.height }, own) > 0;
  // 能放的范围比它还矮：没有别处可去。
  if (area.h < size.height || (keep.length === 0 && !onOwn(base.x, base.y))) return done(base.x, base.y);
  const right = Math.max(area.x, area.x + area.w - size.width);
  const bottom = area.y + area.h - size.height;
  const fits = (y: number): boolean => y >= area.y && y <= bottom;
  const covered = (x: number, y: number): number => keep.reduce((sum, r) => sum + overlap({ x, y, w: size.width, h: size.height }, r), 0);
  const sides = [target.y - gap - size.height, target.y + target.h + gap].filter(fits);
  const rows = [base.y, ...sides.filter((y) => y !== base.y)].sort((a, b) => Number(lie(b) === had) - Number(lie(a) === had));
  const nearest = (values: number[], to: number): number[] => values.sort((a, b) => Math.abs(a - to) - Math.abs(b - to));
  const ends = [own, ...keep].flatMap((r) => [r.x - size.width, r.x + r.w]);
  // 最后两排紧贴着它自己：别处都放不下时还有这一点地方。
  const past = [...nearest(keep.flatMap((r) => [r.y - size.height, r.y + r.h]).filter(fits), base.y), ...[own.y - size.height, own.y + own.h].filter(fits)];
  const all = [{ x: base.x, y: base.y }, ...[...rows, ...past].flatMap((y) => [base.x, area.x, right, ...ends, ...keep.flatMap((r) => [r.x + r.w / 2 - size.width - 1, r.x + r.w / 2 + 1])].filter((x) => x >= area.x && x <= right).map((x) => ({ x, y })))];
  const off = all.filter(({ x, y }) => !onOwn(x, y));
  if (off.length + keep.length === 0) return done(base.x, base.y);
  const spots = off.length > 0 ? off : all;
  const free = (x: number, y: number): boolean => covered(x, y) === 0 && (off.length === 0 || !onOwn(x, y));
  const beside = (y: number): number | undefined => nearest([base.x, ...ends].filter((x) => x >= area.x && x <= right && free(x, y)), base.x)[0];
  for (const y of rows) if (free(base.x, y)) return done(base.x, y);
  for (const y of [...rows, ...past]) {
    const x = beside(y);
    if (x !== undefined) return done(x, y);
  }
  // 哪儿都要盖住一点：先让标记的中心露着（那里点得到），再挑盖得少的。
  const hidden = (x: number, y: number): number => keep.filter((r) => { const cx = r.x + r.w / 2; const cy = r.y + r.h / 2; return cx >= x && cx <= x + size.width && cy >= y && cy <= y + size.height; }).length;
  let best = spots[0]!;
  for (const spot of spots) {
    const [a, b] = [hidden(spot.x, spot.y), hidden(best.x, best.y)];
    if (a < b || (a === b && covered(spot.x, spot.y) < covered(best.x, best.y))) best = spot;
  }
  return done(best.x, best.y);
}

/** 一直开着的那张卡片碰到一样东西就算这么多，再加上盖住的几成；离正中每远一点、每抬高一点各算多少；上次在的地方便宜多少；停底边的离那条再远一点。 */
const STAY = { touch: 200, cover: 1000, aside: 0.5, up: 0.2, turn: 40, had: 60, clear: 4 };

/**
 * 一直开着的那张卡片（`Near.stays`）摆在哪。`at` 是说的那样东西，贴着它摆：下、上、右、左；`null` 是停在底边那条的上面：中、左、右。
 * 尽量不压 `keep`，停底边的也可以抬到它们上面去；哪儿都要压就挑压得最少的。总有地方摆，不回答 `null`。
 * 回答里的 `spot` 下次作 `had` 交回来：差不多好就不挪，免得卡片变高变矮时来回跳。
 */
export function placeStay(at: Rect | null, size: Size, area: Rect, keep: readonly Rect[], gap: number, had?: string): { x: number; y: number; spot: string } {
  const { width: w, height: h } = size;
  const right = Math.max(area.x, area.x + area.w - w);
  const low = Math.max(area.y, area.y + area.h - h - (at ? 0 : STAY.clear));
  const middle = clamp(area.x + (area.w - w) / 2, area.x, right);
  const spots: { x: number; y: number; spot: string; cost: number }[] = [];
  if (at) {
    const x = clamp(at.x + at.w / 2 - w / 2, area.x, right);
    const y = clamp(at.y, area.y, low);
    const tries: [string, number, number][] = [['down', x, at.y + at.h + gap], ['up', x, at.y - gap - h], ['right', at.x + at.w + gap, y], ['left', at.x - gap - w, y]];
    tries.forEach(([spot, left, top], i) => spots.push({ spot, x: clamp(left, area.x, right), y: clamp(top, area.y, low), cost: i * STAY.turn }));
  } else {
    const ys = [low, ...keep.map((one) => one.y - gap - h).filter((y) => y >= area.y && y < low)];
    for (const [spot, x] of [['middle', middle], ['left', area.x], ['right', right]] as const) {
      for (const y of ys) spots.push({ spot: y === low ? spot : `${spot} up`, x, y, cost: Math.abs(x - middle) * STAY.aside + (low - y) * STAY.up });
    }
  }
  for (const one of spots) {
    if (one.spot === had) one.cost -= STAY.had;
    for (const other of at ? [at, ...keep] : keep) {
      const hidden = overlap({ x: one.x, y: one.y, w, h }, other);
      // 比卡片还大的（一整张图）本来就躲不开，只比盖住多少。
      if (hidden > 0) one.cost += (hidden / Math.max(1, Math.min(w * h, other.w * other.h))) * STAY.cover + (other.w * other.h > w * h ? 0 : STAY.touch);
    }
  }
  const { x, y, spot } = spots.reduce((best, one) => (one.cost < best.cost ? one : best));
  return { x, y, spot };
}

/** 弹出去的面板落在哪：四个角里压住 `avoid` 最少的一个，先试右下。 */
export function placeFloat(size: Size, view: Size, avoid: Rect | null, top: number, bottom: number): { x: number; y: number } {
  const right = Math.max(EDGE, view.width - EDGE - size.width);
  const low = Math.max(top, view.height - bottom - size.height);
  const corners = [{ x: right, y: low }, { x: right, y: top }, { x: EDGE, y: low }, { x: EDGE, y: top }];
  if (!avoid) return corners[0]!;
  let best = corners[0]!;
  let least = Number.POSITIVE_INFINITY;
  for (const c of corners) {
    const covered = overlap({ x: c.x, y: c.y, w: size.width, h: size.height }, avoid);
    if (covered < least) {
      best = c;
      least = covered;
    }
  }
  return best;
}

/** 拖动弹出的面板时夹在页面里。 */
export const clampFloat = (at: { x: number; y: number }, size: Size, view: Size): { x: number; y: number } => ({
  x: clamp(at.x, EDGE, Math.max(EDGE, view.width - EDGE - size.width)),
  y: clamp(at.y, EDGE, Math.max(EDGE, view.height - EDGE - size.height)),
});

/**
 * 看旧版本那一条上的字，从长到短：原样（「10:31 你改的」）、去掉「改的」、只留时间、日期叠到几点上面、年份再单占一行。`note` 一直跟在后面，最后自己占一行。
 * 接口只交「哪一版」一个字符串，所以照 version-viewer.ts 的 versionTitle 的写法认。
 */
export function reviewLabels(title: string, note?: string): string[] {
  const [tail, below] = note === undefined ? ['', ''] : [`，${note}`, `\n${note}`];
  const time = /^.*?\d{1,2}:\d{2}/.exec(title)?.[0] ?? title;
  const two = time.replace(/日 (?=\d{1,2}:\d{2})/, '日\n');
  return [...new Set([...[title, title.replace(/改的$/, ''), time, two].map((one) => one + tail), two.replace(/年(?=\d{1,2}月)/, '年\n') + below])];
}
