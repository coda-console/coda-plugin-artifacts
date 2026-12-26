// 已修改（Coda Artifacts）：新增文件。点在一个地方，指的是哪一样东西，还是空着的一点。见 vendor/open-artifacts/CHANGES.md。
import type { Placed, Rect } from './inside-talk.ts';

/** 点到的那一层，或它外面的一层，长什么样。 */
export interface Thing {
  /** 按钮、链接、输入框、选项这类人会去按的。 */
  control: boolean;
  /** 一张图：`svg`、`img`、`canvas`、视频。 */
  art: boolean;
  /** 和字排在一行里（`display: inline`），或自己不成一块（`contents`）。 */
  inline: boolean;
  /** 有自己的底色、边框或影子。 */
  box: boolean;
  /** 有底色、影子或一圈边（只在下面画一条线的不算）：外面几层到它这里算另起一片。 */
  framed: boolean;
  /** 是一块东西（{@link isPiece}），点它的留白就是选它。只在 `framed` 时看。 */
  piece: boolean;
  /** 一段字：字直接写在它里面。 */
  prose: boolean;
  /** 里面只有字，没有按钮、图。 */
  bare: boolean;
  /** 点就落在它的字上，或紧挨着。 */
  near: boolean;
  /** 里面有图。 */
  arts: boolean;
  /** 看得见的字，太长的只有前面一截。 */
  words: string;
  /** 里面有东西：字、图、可以按的。 */
  full: boolean;
  width: number;
  height: number;
}

/** 点到的：从里往外数第几层，是它本身还是它里面空着的一点。到 `<body>` 都没有合适的是 -1，就是整页里的一点。 */
export interface Picked {
  at: number;
  empty: boolean;
}

/** 图标多大为止算按钮的一部分，再大就是一张图。 */
const ICON = 48;
/** 外面那一圈框比里面的字高出多少为止，还是同一样东西。 */
const FRAME = 48;
/** 没有字的小色块多大为止自己算一样。 */
const SWATCH = 64;
/** 两条边差多少以内算贴着。 */
const FLUSH = 4;
/** 占了画面多大一片，就不是「一块」了，是铺在底下的。 */
const VAST = 0.5;

/**
 * 有自己的底色、影子或一圈边的一块，算不算一样东西。铺满一行的（导航条、通栏的一节）、占了大半个画面的不算，点它的留白是点空处。
 *
 * 「铺满一行」比的是外面最近的、也有自己样子的那一层（`around`，没有就是画面）：左右两边都贴着它，才是铺满。不按占画面几成算，
 * 手机上卡片本来就差不多一样宽；标题栏铺满的是一个窗口，不是画面。侧栏里两边各留 8 像素的一行不算铺满。
 * 拿 24 份真实网页对过人眼：1000 和 390 两种宽，空处 181 个点里对 179 个。
 */
export function isPiece(one: Rect, around: Rect, view: { width: number; height: number }): boolean {
  if (one.x - around.x <= FLUSH && around.x + around.width - one.x - one.width <= FLUSH) return false;
  const across = Math.min(one.x + one.width, view.width) - Math.max(one.x, 0);
  const down = Math.min(one.y + one.height, view.height) - Math.max(one.y, 0);
  return Math.max(0, across) * Math.max(0, down) < VAST * view.width * view.height;
}

/**
 * 从点到的最里层往外数，选第几层；`at(i)` 给第几层的样子，到 `<body>` 为止（不含）没有了是 `undefined`。
 *
 * 选的是「一样东西」，不是最里面那个标签：
 * - 按钮、链接里的，选按钮、链接；大图包在链接里、旁边没有字的，选图。
 * - 图里的，选整张图。
 * - 一段话里加粗的、标成代码的，选这段话；有自己底色、边框的小块，字里带着图标的一项，选它自己。
 * - 单独一个箭头、圆点，选它所在的那一行；框里只有这几个字的，连框一起选。
 * - 一块东西的留白，选这一块。
 *
 * 别的地方是空处：排版用的几层、占满一行的标题右边。答装着这一点的最里面那个有内容的容器。
 */
export function choose(at: (i: number) => Thing | undefined): Picked {
  const it = (i: number): Picked => ({ at: i, empty: false });
  let control = -1;
  let art = -1;
  for (let i = 0; at(i); i += 1) {
    if (at(i)!.art) art = i;
    if (control < 0 && at(i)!.control) control = i;
  }
  const picture = at(art);
  if (control >= 0) {
    const whole = !picture || control < art || at(control)!.words !== '' || Math.max(picture.width, picture.height) <= ICON;
    return it(whole ? control : art);
  }
  if (picture) return it(art);

  let i = 0;
  while (at(i)?.inline && !at(i)!.box && !at(i)!.arts && at(i + 1)) i += 1;
  const one = at(i);
  if (one?.prose && (one.near || (one.framed && one.piece))) {
    const outer = at(i + 1);
    if (!outer || one.box || one.words === '') return it(i);
    if (one.words.length <= 2 && !/[\p{L}\p{N}]/u.test(one.words)) return it(outer.height <= one.height * 4 + 16 && outer.words !== one.words ? i + 1 : i);
    return it(outer.box && outer.words === one.words && outer.height - one.height <= FRAME ? i + 1 : i);
  }
  if (one?.box && !one.full && Math.min(one.width, one.height) <= SWATCH && Math.min(one.width, one.height) > 0) return it(i);
  for (let j = i; at(j); j += 1) if (at(j)!.framed) {
    if (at(j)!.piece) return it(j);
    break;
  }
  if (one?.prose && one.bare && !one.box) i += 1;
  while (at(i) && !at(i)!.full && !at(i)!.box) i += 1;
  return { at: at(i) ? i : -1, empty: true };
}

/** 叠在一点上的一层，给 {@link beneath} 看。 */
export interface Layer {
  /** 看得穿：自己没有内容、不收点按，也没把下面遮没。 */
  veil: boolean;
  /** 它用 `::before`、`::after` 盖在自己里面的东西上，而且看得穿。 */
  sheet: boolean;
}

/**
 * 从上往下叠着的几层里，指的是第几层：没有内容的装饰（微光、渐变）盖住了有内容的，看穿它。`holds(a, b)` 是 a 里面装着 b。
 * 底下只剩装着它自己的那几层，就没有盖住什么：它把那一层盖满了，答那一层（`covers`），不然它自己就是一样东西（一块渐变的占位图）。
 */
export function beneath(at: (i: number) => Layer | undefined, holds: (a: number, b: number) => boolean, covers: (a: number, b: number) => boolean): number {
  let i = 0;
  for (let one = at(0); one; one = at(i)) {
    let next = i + 1;
    if (!one.veil) {
      while (at(next) && !holds(i, next)) next += 1;
      if (!at(next) || !one.sheet) break;
    }
    i = next;
  }
  return i === 0 || !at(i) || (holds(i, 0) && !covers(0, i)) ? 0 : i;
}

/** 两层的框差多少才看得出是两层。 */
const APART = 4;
const inside = (a: Rect, b: Rect): boolean => a.x >= b.x - 1 && a.y >= b.y - 1 && a.x + a.width <= b.x + b.width + 1 && a.y + a.height <= b.y + b.height + 1;
const wider = (a: Rect, b: Rect): boolean => Math.max(b.x - a.x, b.y - a.y, a.x + a.width - b.x - b.width, a.y + a.height - b.y - b.height) >= APART;

/**
 * 一圈一圈往外走，停在哪几层。`boxes` 从人点的那一处（空处是没有大小的一点）往外排，最后一个是整页；量不出的是 `null`。
 * 框一样大的几层算一层；没把里面那一圈装下的（浮层挂在一个小盒子里）跳过去；最外面总是整页，和它一样大的不另算。
 */
export function rings(boxes: (Rect | null)[]): number[] {
  const kept = [0];
  const last = boxes.length - 1;
  let now = boxes[0] ?? null;
  for (let i = 1; i < last; i += 1) {
    const box = boxes[i];
    if (!box || (now && !(inside(now, box) && wider(box, now)))) continue;
    kept.push(i);
    now = box;
  }
  const page = boxes[last];
  while (page && kept.length > 0 && boxes[kept.at(-1)!] && !wider(page, boxes[kept.at(-1)!]!)) kept.pop();
  if (kept.length === 0) return [0];
  return last > 0 ? [...kept, last] : kept;
}

/** 和上次说的不一样才说；头一次总说，空的也说（整屏都是固定的一层时，外面要知道有人在看）。 */
export function fresh(): (next: string) => boolean {
  let said: string | null = null;
  return (next) => next !== said && ((said = next), true);
}

/** 两块都占着的那一块；不挨着的宽或高不到零。 */
export function meet(a: Rect, b: Rect): Rect {
  const [x, y] = [Math.max(a.x, b.x), Math.max(a.y, b.y)];
  return { x, y, width: Math.min(a.x + a.width, b.x + b.width) - x, height: Math.min(a.y + a.height, b.y + b.height) - y };
}

/** 会裁掉它的一层，和人在这一层里横着、竖着滚不滚得动。 */
export type Hold = [box: Rect, across: boolean, along: boolean];

/**
 * 被外面几层（从里往外）裁没了的一处，往哪边滚就出来。几层都要滚的，说最外面那一层的：里层自己也还没露出来。
 * 有一层滚不过去（`overflow: hidden` 裁掉的、收成零高的）就出不来，是 `undefined`；没被裁没的也是。
 */
export function outOf(at: Rect, holds: readonly Hold[]): Placed['out'] {
  let out: Placed['out'];
  for (const [box, across, along] of holds) {
    const seen = meet(at, box);
    const [wide, high] = [seen.width <= 0, seen.height <= 0];
    if (!(box.width > 0 && box.height > 0) || (wide && !across) || (high && !along)) return undefined;
    if (high) out = at.y < box.y ? 'up' : 'down';
    else if (wide) out = at.x < box.x ? 'left' : 'right';
    at = wide || high ? box : seen; // 没露着的，滚出来以后在这一层里
  }
  return out;
}
