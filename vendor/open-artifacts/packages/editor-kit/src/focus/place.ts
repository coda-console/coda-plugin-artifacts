// 已修改（Coda Artifacts）：新增文件。见 vendor/open-artifacts/CHANGES.md。
/**
 * 助手指着的几处怎么摆，不碰界面：哪几处看得见、看不见的在哪边、那一小句贴在哪、边上那一条停在哪。坐标都是页面坐标。
 */
import type { Rect } from '../chrome/index.ts';

export type Side = 'up' | 'down' | 'left' | 'right';
export interface Size { w: number; h: number }

/** 圈离东西 6，那一小句再离圈 4。 */
export const RING_GAP = 6;
export const SAY_GAP = 10;
/** 离露着的那一块的边多远。 */
const EDGE = 8;
/** 边上那一条离挡着它的东西多远。 */
const GAP = 4;
/** 露出这么多才算看得见。 */
const SEEN = 8;

export const overlap = (a: Rect, b: Rect): number =>
  Math.max(0, Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x)) * Math.max(0, Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y));

const clamp = (value: number, low: number, high: number): number => Math.max(low, Math.min(value, Math.max(low, high)));

export function isSeen(box: Rect, clear: Rect): boolean {
  const w = Math.min(box.x + box.w, clear.x + clear.w) - Math.max(box.x, clear.x);
  const h = Math.min(box.y + box.h, clear.y + clear.h) - Math.max(box.y, clear.y);
  return w >= Math.min(SEEN, box.w, clear.w) && h >= Math.min(SEEN, box.h, clear.h) && w > 0 && h > 0;
}

/** 看不见的那一处在哪边：差得最远的那一边。`vertical`：只分上下。 */
export function sideOf(box: Rect, clear: Rect, vertical = false): Side {
  const beyond: [Side, number][] = [
    ['up', clear.y - (box.y + box.h)],
    ['down', box.y - (clear.y + clear.h)],
    ...(vertical ? [] : ([['left', clear.x - (box.x + box.w)], ['right', box.x - (clear.x + clear.w)]] as [Side, number][])),
  ];
  return beyond.reduce((best, one) => (one[1] > best[1] ? one : best))[0];
}

export interface SayPlace { x: number; y: number }

/**
 * 那一小句贴着 `box` 摆：先试 `tail`（文档里那一段末尾空着的地方），再依次上、下、右、左（`below`：先下），头一个谁都不压的就是它；
 * 四边都有东西就往外挪过它，挪得最少的那边；还是都压着就挑压得最少的。`avoid` 是不许压的（贴身条、卡片、四角、正打字的那一行），
 * `others` 是指着的别的几处，压住它们没那么要紧。
 */
export function sayAt(o: { box: Rect; size: Size; clear: Rect; avoid: readonly Rect[]; others: readonly Rect[]; tail?: SayPlace | null; below?: boolean }): SayPlace {
  const { box, size, clear, avoid, others, tail, below } = o;
  const [left, right] = [clear.x + EDGE, clear.x + clear.w - EDGE - size.w];
  const [top, bottom] = [clear.y + EDGE, clear.y + clear.h - EDGE - size.h];
  const x = clamp(box.x - RING_GAP, left, right);
  const y = clamp(box.y + box.h / 2 - size.h / 2, top, bottom);
  const hits = (place: SayPlace): Rect | undefined => avoid.find((one) => overlap({ ...place, ...size }, one) > 0);
  /** 往 `side` 那边挪过挡着的。 */
  const past = (side: Side, from: SayPlace): { place: SayPlace; by: number } => {
    let place = from;
    for (let n = 0, hit = hits(place); hit && n < avoid.length; n += 1, hit = hits(place)) {
      place = {
        up: { x: place.x, y: hit.y - size.h - 4 },
        down: { x: place.x, y: hit.y + hit.h + 4 },
        left: { x: hit.x - size.w - 4, y: place.y },
        right: { x: hit.x + hit.w + 4, y: place.y },
      }[side];
    }
    return { place, by: Math.abs(place.x - from.x) + Math.abs(place.y - from.y) };
  };
  const [over, under]: [Side, SayPlace][] = [['up', { x, y: box.y - SAY_GAP - size.h }], ['down', { x, y: box.y + box.h + SAY_GAP }]];
  const sides: [Side, SayPlace][] = [
    ...(below ? [under, over] : [over, under]),
    ['right', { x: box.x + box.w + SAY_GAP, y }],
    ['left', { x: box.x - SAY_GAP - size.w, y }],
  ];
  const wanted: { place: SayPlace; by: number }[] = [
    ...(tail ? [{ place: tail, by: 0 }] : []),
    ...sides.map(([, place]) => ({ place, by: 0 })),
    // 大得四边都在外面：压在它自己露着的那一块的上头。
    { place: { x, y: clamp(box.y + SAY_GAP, top, bottom) }, by: 0 },
    ...sides.map(([side, place]) => past(side, place)).filter(({ by }) => by > 0),
  ];
  const cost = ({ place, by }: { place: SayPlace; by: number }, n: number): number => {
    const mine = { ...place, ...size };
    const outside = size.w * size.h - overlap(mine, clear);
    const hit = avoid.reduce((sum, one) => sum + overlap(mine, one), 0);
    const soft = others.reduce((sum, one) => sum + overlap(mine, one), 0);
    return outside * 4 + hit * 4 + soft + (place === tail ? 0 : overlap(mine, box)) + by + n / 100;
  };
  let best = wanted[0]!;
  let least = Infinity;
  wanted.forEach((one, n) => {
    const now = cost(one, n);
    if (now < least) [best, least] = [one, now];
  });
  return { x: clamp(best.place.x, left, right), y: clamp(best.place.y, top, bottom) };
}

/**
 * 停在 `side` 那一边的那一条：尽量对着 `at`（那一处的中间），被别的占着就沿着边往两头挪，找最近的空处；
 * 沿边放不下（窄屏底下正中有一条提示）就往里让过去再找；哪儿都没有空的就停在对着的地方。
 */
export function edgeAt(o: { side: Side; size: Size; clear: Rect; at: { x: number; y: number }; avoid: readonly Rect[] }): SayPlace {
  const { side, size, clear, at, avoid } = o;
  const flat = side === 'up' || side === 'down';
  const [left, right] = [clear.x + EDGE, clear.x + clear.w - EDGE - size.w];
  const [top, bottom] = [clear.y + EDGE, clear.y + clear.h - EDGE - size.h];
  const [low, high] = flat ? [left, right] : [top, bottom];
  const want = clamp(flat ? at.x - size.w / 2 : at.y - size.h / 2, low, high);
  const put = (along: number, deep: number): SayPlace => (flat ? { x: along, y: deep } : { x: deep, y: along });
  const free = (place: SayPlace): boolean => avoid.every((one) => overlap({ ...place, ...size }, one) === 0);
  // 空处的边总挨着谁的边：只试这几个位置。
  const [first, inner] = flat ? [top, bottom] : [left, right];
  const edge = side === 'up' || side === 'left' ? first : inner;
  const past = avoid.map((one) => ({ up: one.y + one.h + GAP, down: one.y - size.h - GAP, left: one.x + one.w + GAP, right: one.x - size.w - GAP })[side])
    .filter((deep) => deep >= first && deep <= inner)
    .sort((a, b) => Math.abs(a - edge) - Math.abs(b - edge));
  const along = [want, ...avoid.flatMap((one) => (flat ? [one.x - size.w - GAP, one.x + one.w + GAP] : [one.y - size.h - GAP, one.y + one.h + GAP]))
    .filter((one) => one >= low && one <= high)
    .sort((a, b) => Math.abs(a - want) - Math.abs(b - want))];
  for (const deep of [edge, ...past]) for (const one of along) if (free(put(one, deep))) return put(one, deep);
  return put(want, edge);
}
