// 已修改（Coda Artifacts）：新增文件。框里的那只手：指一处、描边和标记贴着走、当场换样式和字。见 vendor/open-artifacts/CHANGES.md。
/**
 * 网页在隔离框里跑，外面的页面看不见里面的元素，只能递话。这一段跟着引导脚本进框（`boot.ts` 的 `hand`），在网页自己的脚本之前跑，
 * 认元素、描边、画标记、报位置、就地换。说的话见 `inside-talk.ts`；选哪一样见 `inside-pick.ts`；怎么找回来见 `inside-find.ts`。
 *
 * - 画的东西全在一个封闭的影子根里，挂点是 `<html>` 的第一个孩子（放在 `<body>` 后面会让 `body:last-child` 不成立），有东西要画才挂。
 *   一层按文档的坐标放，跟着网页一起滚；目标固定在屏幕上时放另一层。都不撑大能滚的范围。
 * - 有目标才量位置：动的时候逐帧，静下来每 {@link REST} 毫秒看一眼（没有事件的动静靠它发现），没有目标全停。
 * - 拦点按的几个监听一开始就挂着，平时直接放行：晚挂就轮不到它先听。`document.open()` 会清掉它们，引导脚本查出来真没了就叫这里挂回来。
 *
 * 样式由外面给，认这几个名字：`.ring`（描的一圈，盒子正好是那样东西，边用 `outline` 画在外面）、`.ring.selected`、`.ring.hover`、
 * `.mark`（点得到的那一块，摆在正中的 `.mark > .dot` 是看得见的标记）；`data-tone` 是外面给的名字。指着空处的：描的是装着那一点的
 * 那一块，写 `.ring.empty`，里面的 `.spot` 没有大小，摆在那一点上。那一点现在压着别的东西了，`.mark`、`.ring` 上多一个 `.taken`。
 * 说的是里面几个字的，圈上多 `.few`，里面一行一个 `<i>`（`inside-few.ts`，用到才送进来）。
 */
import type { few } from './inside-few.ts';
import { ABOVE, OUT, STACK } from './inside-pins.ts';
import { CONTROL, HANDY, USES } from './inside-uses.ts';
import type { Described, InsideHears, InsideSays, Mark, Placed, Rect, Target } from './inside-talk.ts';
import {
  Sheet, Watcher, boxOf, cancelLater, childCount, contains, create, dataOf, drop, elementsAt, find as findIn, firstChild, frame, gapAt, halt, hold, insertBefore, isConnected, isElement,
  isText, later, listen, localName, matches, mute, nextSibling, now, outer, parentNode, root, setAttr, shadowOf, styleOf, textContent, unlisten, visible, within, wordsBox, scrollBy,
} from './inside-dom.ts';
import { createFinder, flat, stampOf, wordsOf } from './inside-find.ts';
import { createPatcher } from './inside-patch.ts';
import { beneath, choose, fresh, isPiece, meet, outOf, rings, type Hold, type Layer, type Thing } from './inside-pick.ts';

/** 引导脚本给的口子（`boot.ts` 的 HandLine）。 */
export interface InsideLine {
  say(message: InsideSays): void;
  listen(hear: (message: unknown) => void): void;
  lost(back: () => void): void;
  stay(): void;
}

/** 静下来多久看一眼，毫秒。 */
const REST = 200;
/** 两次重新认元素至少隔多久，毫秒。 */
const RESOLVE = 100;
/** 手指抬起离落点多远以内算点了一下。 */
const TAP = 8;
/** 鼠标在字上拖过多远开始选字；按住多久以后抬起不算点了一下。 */
const SLIP = 4;
/** 空处的圆点多大一圈算点着它：半径，像素；手指的大一些。 */
const [DOT, DOT_TOUCH] = [12, 22];
const LONG = 500;
/** 滚轮、键盘往下一共滚过这么多，算开始用网页了。 */
const YIELD = 48;
/** 离字多远以内，点的还是这一段字。 */
const BESIDE = 16;
/** 找旁边最近的，最多看这么多个。 */
const SEEK = 800;
/** 眼前露着哪几样：从上到下约 40 像素看一行、最多几行，每行三处；停下来多久再看，毫秒。 */
const ROWS = 40;
const GLANCE = 200;
/** 一帧里最多看几个标记有没有被别的盖住。 */
const COVERS = 8;
/** 看这几个最多花多久，毫秒：大网页上看一个要零点几毫秒。至少看一个。 */
const SPARE = 0.5;
/** 选中的字最多报多长、前后各带多少。 */
const PICKED = 2000;
const AROUND = 40;

type Landed = 'empty' | 'unsure' | undefined;
const ART = 'svg,img,canvas,video,audio,object,embed,iframe,math';
const FULL = `${ART},button,input,select,textarea`;
/** 没有内容、可是有用处的：不当成装饰。 */
const USED = '[onclick],[tabindex],[role]:not([role=presentation],[role=none])';
const DIALOG = '[aria-modal=true],[role=dialog],[role=alertdialog],dialog[open]';

// 里面的都是绝对定位，两层和最外面不写宽高就是 0。
const BASE = `:host{all:initial!important;position:absolute!important;top:0!important;left:0!important;z-index:2147483647!important;pointer-events:none!important}
.page,.screen,.rule,.ring,.mark,.spot{position:absolute;top:0;left:0;box-sizing:border-box}.screen{position:fixed}
.rule{width:10px;height:10px;visibility:hidden}
.mark{width:24px;height:24px;display:grid;place-items:center;pointer-events:auto;cursor:pointer;-webkit-user-select:none;user-select:none;-webkit-tap-highlight-color:transparent}
.shield{position:fixed;inset:0;pointer-events:auto}
[hidden]{display:none!important}
@media(pointer:coarse){.mark{width:44px;height:44px}}@media print{:host{display:none!important}}`;
/** 指的时候：十字光标；哪里的字都选得了；手指长按链接、图片不弹菜单。 */
const POINTING = '*{cursor:crosshair!important;-webkit-user-select:text!important;user-select:text!important;-webkit-touch-callout:none!important}';
/** 多选的时候十字旁边多一个加号、减号。 */
const SIGNS = {
  plus: '*{cursor:url("data:image/svg+xml,%3Csvg xmlns=%22http://www.w3.org/2000/svg%22 width=%2232%22 height=%2232%22%3E%3Cpath d=%22M12 3v18M3 12h18%22 stroke=%22%23fff%22 stroke-width=%223.4%22/%3E%3Cpath d=%22M12 3v18M3 12h18%22 stroke=%22%23111%22 stroke-width=%221.4%22/%3E%3Ccircle cx=%2225.5%22 cy=%2221%22 r=%226%22 fill=%22%232563eb%22 stroke=%22%23fff%22/%3E%3Cpath d=%22M22 21h7M25.5 17.5v7%22 stroke=%22%23fff%22 stroke-width=%221.8%22/%3E%3C/svg%3E") 12 12,copy!important}',
  minus: '*{cursor:url("data:image/svg+xml,%3Csvg xmlns=%22http://www.w3.org/2000/svg%22 width=%2232%22 height=%2232%22%3E%3Cpath d=%22M12 3v18M3 12h18%22 stroke=%22%23fff%22 stroke-width=%223.4%22/%3E%3Cpath d=%22M12 3v18M3 12h18%22 stroke=%22%23111%22 stroke-width=%221.4%22/%3E%3Ccircle cx=%2225.5%22 cy=%2221%22 r=%226%22 fill=%22%232563eb%22 stroke=%22%23fff%22/%3E%3Cpath d=%22M22 21h7%22 stroke=%22%23fff%22 stroke-width=%221.8%22/%3E%3C/svg%3E") 12 12,default!important}',
};
/** 指的时候，嵌着的网页不收点按：落进去的那一下只有里层知道。从它上面滑照常滚（里层滚得动的，手指滚的是里层）。 */
const NESTED = 'iframe,object,embed';

const GESTURES = ['pointerdown', 'pointerup', 'pointermove', 'pointercancel', 'mousedown', 'mouseup', 'mousemove', 'click', 'auxclick', 'dblclick', 'contextmenu', 'dragstart', 'touchstart', 'touchmove', 'touchend', 'touchcancel'];
/** 有东西要跟的时候，这些事一来就重新量。 */
const STIRS = ['scroll', 'load', 'toggle', 'transitionrun', 'transitionend', 'animationstart', 'animationend', 'input', 'change', 'pointerup', 'keyup', 'focusin', 'fullscreenchange', 'resize'];

interface Clip {
  /** 会裁掉它的几层。 */
  by: Element[];
  /** 固定在屏幕上。 */
  fixed: boolean;
  /** 横着只到字为止（占满一行的标题、段落）。 */
  tight: boolean;
  /** 自己会滚：里面的一点跟着内容走。 */
  scrolls: boolean;
}

/** 量出来的一处：看得见的那一块，和它整个（没裁过，算上滚出去的）。 */
interface Size {
  rect: Rect;
  all: Rect;
}

/** 要跟的一处。 */
interface Place {
  at: Target | null;
  el: Element | null;
  clip: Clip | null;
  /** 现在的位置；看不见是 null。 */
  rect: Rect | null;
  /** 看不见，可是在里层的滚动框里滚一滚就出来。 */
  out: Placed | null;
  /** 里面那一点现在在哪；没要是 undefined，看不见是 null。 */
  spot: Rect | null | undefined;
  node: HTMLElement | null;
  /** 空处的那一点。 */
  dot: HTMLElement | null;
  mark: boolean;
  covered: boolean;
  taken: boolean;
  /** 已经写上的样子，没变就不再写。 */
  drawn: string;
  screen: boolean;
  last: { x: number; y: number; scrolled: number } | null;
  /** 说的是里面几个字：量它们、画它们的那一段。 */
  few?: ReturnType<typeof few> | null;
}

const place = (at: Target | null, mark = false): Place => ({ at, el: null, clip: null, rect: null, out: null, spot: undefined, node: null, dot: null, mark, covered: false, taken: false, drawn: '', screen: false, last: null });
const round = (value: number): number => Math.round(value * 100) / 100;
const plain = ({ x, y, width, height }: Rect): Rect => ({ x: round(x), y: round(y), width: round(width), height: round(height) });
const placed = ({ rect, out, spot, taken }: Place): Placed | null => !rect ? out : { ...plain(rect), ...(spot === undefined ? {} : { spot: spot && { x: round(spot.x), y: round(spot.y), taken } }) };
/** 在一段长度里的几成，到千分之一。 */
const part = (value: number, from: number, size: number): number => (size > 0 ? Math.round(Math.min(1, Math.max(0, (value - from) / size)) * 1000) / 1000 : 0);
const EVERY: Rect = { x: -1e9, y: -1e9, width: 2e9, height: 2e9 };
/** 里面的一点在画面上的哪里。 */
const inAll = (all: Rect, [x, y]: [number, number]): Rect => ({ x: all.x + all.width * x, y: all.y + all.height * y, width: 0, height: 0 });
const away = (x: number, y: number, box: Rect): number => Math.hypot(Math.max(box.x - x, 0, x - box.x - box.width), Math.max(box.y - y, 0, y - box.y - box.height));

/** 一种颜色有多实，0 是透明。 */
const solid = (color: string): number => (color === 'transparent' ? 0 : Number(/(?:\/ |^rgba\(.*, )([\d.]+)\)$/.exec(color)?.[1] ?? 1));
/** 这样写的，人自己滚不动。 */
const FIXED = /hidden|clip/;
const ROLLS = /auto|scroll/;
/** 实到这个程度，下面的就看不见了。 */
const DENSE = 0.9;

/** 问到才送进来的一段（`inside-why.ts`；`inside-tune.ts` 的收法、答法见 `hear`）：收那样东西、那句问话、怎么叫一样东西，答回话里除了 `kind`、`id` 的几项。 */
type Added = (el: Element, question: Extract<InsideHears, { kind: 'why' }>, wordsOf: (el: Element) => string) => Promise<Answered>;
type Tune = typeof import('./inside-tune.ts').tune;
type Answered = Pick<Extract<InsideSays, { kind: 'why' }>, 'found' | 'unread'>;

export function inside(line: InsideLine): void {
  const watcher = new Watcher(changed);
  const watched = new Set<Node>();
  const finder = createFinder((shadow) => watch(shadow));
  const patcher = createPatcher(finder.copies);

  /* ---- 挂点 ---- */

  const host = create('coda-hand');
  const shadow = host.attachShadow({ mode: 'closed' });
  const add = (name: string, inner: HTMLElement | ShadowRoot): HTMLElement => {
    const el = create('div');
    el.className = name;
    insertBefore(inner, el, null);
    return el;
  };
  const style = (text: string): HTMLStyleElement => {
    const el = create('style') as HTMLStyleElement;
    el.textContent = text;
    insertBefore(shadow, el, null);
    return el;
  };
  style(BASE);
  const skin = style('');
  const layers = { page: add('page', shadow), screen: add('screen', shadow) };
  const rules = { page: add('rule', layers.page), screen: add('rule', layers.screen) };
  const shield = add('shield', shadow);
  shield.hidden = true;
  let hungAt = -Infinity;

  /** 挂上；网页把它清掉了就挂回来，一直清的话不跟它抢着挂。 */
  function hang(): void {
    const top = root(document);
    if (!top || parentNode(host) === top) return;
    if (now() - hungAt < RESOLVE) return;
    hungAt = now();
    insertBefore(top, host, firstChild(top));
  }
  function unhang(): void {
    drop(host);
    hungAt = -Infinity;
  }

  /* ---- 选哪一样 ---- */

  const styles = (el: Element): CSSStyleDeclaration => styleOf(el);
  const page = (): Element => document.body ?? root(document)!;
  const isPage = (el: Element): boolean => el === root(document) || el === document.body;
  const view = (): Rect => ({ x: 0, y: 0, width: window.innerWidth, height: window.innerHeight });
  /** 有底色、影子，或至少 `sides` 条边。 */
  function boxed(css: CSSStyleDeclaration, sides = 1): boolean {
    if (solid(css.backgroundColor) > 0 || css.backgroundImage !== 'none' || css.boxShadow !== 'none') return true;
    return (['Top', 'Right', 'Bottom', 'Left'] as const).filter((side) => css[`border${side}Style`] !== 'none' && parseFloat(css[`border${side}Width`]) > 0).length >= sides;
  }
  /** 只在下面画一条线的不算一块，四面里有三面才算。 */
  const framed = (el: Element): boolean => boxed(styles(el), 3);
  function around(el: Element): Rect {
    for (let up = outer(el); up && !isPage(up); up = outer(up)) if (framed(up)) return boxOf(up);
    return view();
  }

  /** 字直接写在它里面。 */
  function prose(el: Element): boolean {
    for (let kid = firstChild(shadowOf(el) ?? el); kid; kid = nextSibling(kid)) {
      if (isText(kid) ? /\S/.test(dataOf(kid)) : isElement(kid) && !matches(kid, CONTROL) && !matches(kid, FULL) && /\S/.test(textContent(kid) ?? '') && styles(kid).display === 'inline') return true;
    }
    return false;
  }

  function thingOf(el: Element, x = 0, y = 0): Thing {
    let css: CSSStyleDeclaration | undefined;
    let words: string | undefined;
    let arts: boolean | undefined;
    let box: DOMRect | undefined;
    const look = (): CSSStyleDeclaration => (css ??= styles(el));
    const size = (): DOMRect => (box ??= boxOf(el));
    return {
      control: matches(el, CONTROL),
      art: matches(el, ART),
      get inline() { return look().display === 'inline' || look().display === 'contents'; },
      get box() { return boxed(look()); },
      get framed() { return boxed(look(), 3); },
      get piece() { return isPiece(size(), around(el), view()); },
      get prose() { return prose(el); },
      get bare() { return findIn(el, FULL) === null; },
      get near() { return matches(el, 'td,th') || away(x, y, wordsBox(el)) <= BESIDE; },
      get arts() { return (arts ??= childCount(el) > 0 && findIn(el, ART) !== null); },
      get words() { return (words ??= wordsOf(el)); },
      get full() { return this.words !== '' || (childCount(el) > 0 && within(el, FULL).some(visible)); },
      get width() { return size().width; },
      get height() { return size().height; },
    };
  }

  /* 盖在上面的一层看不看得穿 */

  /** 有别的东西摆在它前面，或开着弹窗：它多半是垫在后面收点按的。 */
  function backs(el: Element): boolean {
    const top = root(document)!;
    if (within(top, DIALOG).some((one) => visible(one) && !contains(one, el))) return true;
    const { width, height } = view();
    return [[0.5, 0.5], [0.5, 0.95], [0.05, 0.5], [0.95, 0.5]].some(([x, y]) => {
      const stack = elementsAt(width * x!, height * y!).filter((one) => one !== host);
      const at = stack.indexOf(el);
      return stack.slice(0, Math.max(0, at)).some((one) => !contains(el, one) && !contains(one, el) && thingOf(one).full);
    });
  }
  /** 盖住的是整个画面，不只是网页里的一块。 */
  function overall(el: Element, width: number, height: number, position: string): boolean {
    if (width < window.innerWidth * 0.9 || height < window.innerHeight * 0.9) return false;
    for (let up: Element | null = el; up && !isPage(up); up = outer(up)) {
      const its = up === el ? position : styles(up).position;
      if (its === 'fixed') return true;
      if (up === el || its === 'static') continue;
      const box = boxOf(up); // 归它管：它是不是就是整页
      return box.width >= scrolling().scrollWidth * 0.95 && box.height >= scrolling().scrollHeight * 0.95;
    }
    return true;
  }
  /**
   * 这一层看不看得穿。遮没了下面的不穿；说不准画了什么的图（`url()`）也不穿，除非它淡、或是叠色。
   * 只盖着网页里一块的，别的都穿。盖住整个画面的只有一种穿：画的是半透明的渐变，前面没有别的、也没开着弹窗。
   * 一片匀的颜色、虚化，是弹窗后面那层底；什么都没画的，留着它只能是为了收点按。
   */
  function sheer(el: Element, css: CSSStyleDeclaration, whole: boolean): boolean {
    const opacity = Number(css.opacity);
    const flatly = solid(css.backgroundColor) * opacity;
    const image = css.backgroundImage;
    if (flatly >= DENSE) return false;
    if (image !== 'none' && opacity >= DENSE && css.mixBlendMode === 'normal' && (image.includes('url(') || !(image.match(/[a-z]+\([^()]*\)/g) ?? []).some((color) => solid(color) < DENSE))) return false;
    return !whole || (flatly === 0 && image !== 'none' && /^(?:none|)$/.test(css.backdropFilter ?? '') && !backs(el));
  }
  /** 鼠标移上去变成手的是收点按的。我们的十字光标盖着它，看的时候先撤一下；整页要重算样式，一样只看一次。 */
  const hands = new Map<Element, boolean>();
  function pressable(el: Element): boolean {
    let is = hands.get(el);
    if (is === undefined) {
      if (crosshair) crosshair.disabled = true;
      const up = outer(el);
      hands.set(el, is = styles(el).cursor === 'pointer' && up !== null && styles(up).cursor !== 'pointer');
      if (crosshair) crosshair.disabled = false;
    }
    return is;
  }
  function layerOf(el: Element): Layer {
    return {
      get veil() {
        if (isPage(el) || matches(el, CONTROL) || matches(el, ART) || matches(el, USED) || thingOf(el).full) return false;
        const [css, box] = [styles(el), boxOf(el)];
        return sheer(el, css, overall(el, box.width, box.height, css.position)) && !pressable(el);
      },
      get sheet() {
        if (matches(el, CONTROL) || matches(el, ART)) return false;
        const over = ['::before', '::after'].map((name) => styleOf(el, name)).filter((css) => !/^(?:none|normal)$/.test(css.content) && css.pointerEvents !== 'none' && /absolute|fixed/.test(css.position));
        return over.length > 0 && over.every((css) => sheer(el, css, overall(el, parseFloat(css.width), parseFloat(css.height), css.position)));
      },
    };
  }

  /** 这一点上从上往下叠着的几层，自己画的不算。嵌着的网页在指的时候不收点按，那就不在里面：落在它的地盘上，先放开再看。 */
  function stackAt(x: number, y: number, inner?: ShadowRoot): Element[] {
    const open = !inner && nested !== null && !nested.disabled && within(root(document)!, NESTED).some((one) => away(x, y, boxOf(one)) === 0);
    if (open) nested!.disabled = true;
    const stack = elementsAt(x, y, inner);
    if (open) nested!.disabled = false;
    return stack.filter((one) => one !== host && (!inner || contains(inner, one)));
  }

  /** 画面上这一点最里面的那层；自己画的不算，没有内容的装饰看穿。 */
  function hit(x: number, y: number): Element | null {
    let el: Element | null = null;
    for (let inner: ShadowRoot | null | undefined; inner !== null; inner = shadowOf(el)) {
      const stack = stackAt(x, y, inner);
      if (stack.length === 0) break;
      const layers: Layer[] = [];
      const box = (i: number): DOMRect => boxOf(stack[i]!);
      el = stack[beneath(
        (i) => stack[i] && (layers[i] ??= layerOf(stack[i])),
        (a, b) => contains(stack[a]!, stack[b]!),
        (a, b) => box(a).width >= box(b).width * 0.9 && box(a).height >= box(b).height * 0.9,
      )]!;
    }
    return el;
  }

  /** 按在滚动条上。 */
  function onBar(el: Element, x: number, y: number): boolean {
    if (el === root(document)) return x >= el.clientWidth || y >= el.clientHeight;
    const box = boxOf(el);
    const css = styles(el);
    return (/auto|scroll/.test(css.overflowY) && x >= box.left + el.clientLeft + el.clientWidth && x < box.right - parseFloat(css.borderRightWidth))
      || (/auto|scroll/.test(css.overflowX) && y >= box.top + el.clientTop + el.clientHeight && y < box.bottom - parseFloat(css.borderBottomWidth));
  }

  /** 指着的：一样东西，或它里面空着的一点。 */
  interface Found {
    el: Element;
    empty: boolean;
  }
  function pick(from: Element, x: number, y: number): Found {
    const chain: Element[] = [];
    for (let el: Element | null = from; el && !isPage(el); el = outer(el)) chain.push(el);
    const things: Thing[] = [];
    const { at, empty } = choose((i) => (chain[i] ? (things[i] ??= thingOf(chain[i], x, y)) : undefined));
    return { el: chain[at] ?? page(), empty };
  }

  /** 空处旁边最近的一样：先在这一块里找，没有就往外一层。 */
  function beside(from: Element, x: number, y: number): { words: string; tag: string } | undefined {
    let left = SEEK;
    let best: Element | null = null;
    let least = Infinity;
    const dig = (inner: Element): void => {
      const kids: [number, Element][] = [];
      for (let kid = firstChild(shadowOf(inner) ?? inner); kid && left > 0; kid = nextSibling(kid)) {
        if (!isElement(kid) || kid === host) continue;
        left -= 1;
        const box = boxOf(kid);
        kids.push([box.width > 0 && box.height > 0 ? away(x, y, box) : 0, kid]);
      }
      for (const [far, kid] of kids.sort((a, b) => a[0] - b[0])) {
        if (far >= least) return;
        if (!visible(kid)) continue;
        const own = prose(kid);
        if (!own && !matches(kid, CONTROL) && !matches(kid, ART) && !(framed(kid) && isPiece(boxOf(kid), around(kid), view()) && thingOf(kid).full)) {
          dig(kid);
          continue;
        }
        const box = own ? wordsBox(kid) : boxOf(kid);
        const exact = box.width > 0 ? away(x, y, box) : Infinity;
        if (exact < least) [best, least] = [kid, exact];
      }
    };
    for (let at: Element | null = from; at && !best && left > 0; at = outer(at)) dig(at);
    return best ? { words: wordsOf(best), tag: localName(best) } : undefined;
  }

  /* ---- 量位置 ---- */

  /** `empty`：要的是它里面空着的那一点，字右边的也算在它里面。 */
  function clipOf(el: Element, empty = false): Clip {
    const css = styles(el);
    const by: Element[] = [];
    let { position } = css;
    let fixed = position === 'fixed';
    const top = root(document);
    for (let up = outer(el); up && up !== top; up = outer(up)) {
      const its = styles(up);
      const holds = its.transform !== 'none' || its.perspective !== 'none' || its.filter !== 'none' || /paint|strict|content|layout/.test(its.contain); // 固定、绝对定位的也归它管
      if (position === 'fixed' && !holds) continue;
      if (position === 'absolute' && its.position === 'static' && !holds) continue;
      if (holds) fixed = false;
      const clips = its.overflowX !== 'visible' || its.overflowY !== 'visible' || /paint|strict|content/.test(its.contain);
      if (clips && (up !== document.body || (top && styles(top).overflowX !== 'visible'))) by.push(up); // <body> 上写的通常归整个画面
      ({ position } = its);
      fixed ||= position === 'fixed';
    }
    const scrolls = ROLLS.test(css.overflowX + css.overflowY) && (el !== document.body || (top !== null && styles(top).overflowX !== 'visible'));
    let tight = !empty && /^(?:block|list-item|flow-root)$/.test(css.display) && !boxed(css) && !shadowOf(el) && !matches(el, FULL);
    for (let kid = tight ? firstChild(el) : null; kid && tight; kid = nextSibling(kid)) if (isElement(kid)) tight = !matches(kid, FULL) && styles(kid).display === 'inline';
    return { by, fixed, tight, scrolls };
  }

  /** 自己会滚的，算上滚出去的内容。 */
  function wholeOf(el: Element, box: Rect): Rect {
    if (el.scrollWidth <= el.clientWidth && el.scrollHeight <= el.clientHeight) return box;
    const by = box.width / ((el as HTMLElement).offsetWidth || box.width || 1);
    return { x: box.x + (el.clientLeft - el.scrollLeft) * by, y: box.y + (el.clientTop - el.scrollTop) * by, width: el.scrollWidth * by, height: el.scrollHeight * by };
  }
  function sizeOf(el: Element, clip: Clip, boxes: Map<Element, DOMRect>): Size | null {
    const box = boxOf(el);
    if (isPage(el)) {
      const { scrollWidth: width, scrollHeight: height } = scrolling();
      const all = clip.scrolls ? wholeOf(el, box) : { x: -window.scrollX, y: -window.scrollY, width, height };
      return { rect: all, all };
    }
    let rect = { x: box.x, y: box.y, width: box.width, height: box.height };
    if (clip.tight && box.width > 0) {
      const { x, width } = wordsBox(el);
      if (width > 0) rect = meet(rect, { ...rect, x: x - 2, width: width + 4 });
    }
    const all = clip.scrolls ? wholeOf(el, box) : rect;
    for (const by of clip.by) {
      let edge = boxes.get(by);
      if (!edge) boxes.set(by, (edge = boxOf(by)));
      rect = meet(rect, edge);
    }
    return rect.width > 0 && rect.height > 0 && visible(el) ? { rect, all } : null;
  }

  /** 裁没了的一处，滚得出来的话：它整个在哪，往哪边滚。 */
  function outside(el: Element, clip: Clip, few: Place['few']): Placed | null {
    const box = few?.(EVERY, null) ?? boxOf(el);
    const out = box.width > 0 && box.height > 0 && visible(el) && outOf(box, [...clip.by.map((by): Hold => {
      const { overflowX, overflowY } = styles(by);
      return [boxOf(by), ROLLS.test(overflowX) && by.scrollWidth > by.clientWidth, ROLLS.test(overflowY) && by.scrollHeight > by.clientHeight];
    }), [view(), !clip.fixed, !clip.fixed]]);
    return out ? { ...plain(box), out } : null;
  }

  /* ---- 跟着走 ---- */

  const marks = new Map<string, { place: Place; mark: Mark; key: string }>();
  const follows = new Map<string, Place>();
  let selected: Place | null = null;
  let hovered: Place | null = null;
  let following = false;
  let running = false;
  let timer = 0;
  let activeUntil = 0;
  let unsettled = false; // 树变过，要重新认
  let rested = false; // 歇过一阵，外面几层的样子可能不声不响地变了
  let resolvedAt = -Infinity;
  let lastWhere = '';
  let turn = 0;
  let unseen = 0; // 动过以后，还有几处没看过是不是被盖住了：看完才歇

  const placesNow = (): Place[] => [...[...marks.values()].map((one) => one.place), ...follows.values(), ...(selected ? [selected] : []), ...(hovered ? [hovered] : [])];

  function stirs(on: EventTarget, listening: boolean): void {
    for (const type of STIRS) (listening ? listen : unlisten)(on, type, stir, { capture: true, passive: true });
  }
  function watch(node: Node): void {
    if (!following || watched.has(node)) return;
    watched.add(node);
    watcher.observe(node, { subtree: true, childList: true, characterData: true, attributes: true });
    if (node !== document) stirs(node, true);
  }

  /** 有没有要跟的变了：有就听着，没有就全停。 */
  function mind(): void {
    const any = marks.size > 0 || follows.size > 0 || selected !== null || pointing;
    if (any && !following) {
      following = true;
      finder.stale();
      watch(document);
      stirs(window, true);
    } else if (!any && following) {
      following = false;
      watcher.disconnect();
      for (const node of watched) if (node !== document) stirs(node, false);
      watched.clear();
      stirs(window, false);
      cancelLater(timer);
      unhang();
    }
    if (any) {
      unsettled = true;
      resolvedAt = -Infinity;
      stir();
    }
    if (!any) tell();
  }

  function changed(records: MutationRecord[]): void {
    for (const { type } of records) if (type === 'childList') finder.stale();
    unsettled = true;
    stir();
  }
  function stir(): void {
    if (!following) return;
    activeUntil = now() + REST;
    if (running) return;
    running = true;
    cancelLater(timer);
    frame(tick);
  }

  function resolve(): void {
    unsettled = false;
    resolvedAt = now();
    hands.clear();
    unseen = Infinity;
    for (const one of placesNow()) {
      if (one.at) {
        const sure = one.el && isConnected(one.el) && !one.at.trail && !one.at.copy; // 源文字里写着、只有一份的，认过就是它
        const el = sure ? one.el : finder.find(one.at);
        if (el !== one.el) [one.el, one.last] = [el, null];
      } else if (one.el && !isConnected(one.el)) one.el = null;
      one.clip = one.el && clipOf(one.el, one === hovered ? hoverEmpty : one.at?.empty);
      one.few = fewOf(one.el, one.at);
    }
  }

  function tick(): void {
    running = false;
    if (!following) return;
    if (unsettled && now() - resolvedAt >= RESOLVE) resolve();
    else if (rested) for (const one of placesNow()) one.clip = one.el && clipOf(one.el, one === hovered ? hoverEmpty : one.at?.empty);
    rested = false;
    measure();
    if (unsettled || unseen > 0 || now() < activeUntil) {
      running = true;
      frame(tick);
    } else {
      cancelLater(timer);
      timer = later(() => {
        if (running || !following) return;
        [running, rested] = [true, true];
        frame(tick);
      }, REST);
    }
  }

  const fewOf = (el: Element | null, at: Target | null): Place['few'] => (el && at?.few ? (added.get('few') as unknown as typeof few | undefined)?.(el, at.few) : null);

  function measure(): void {
    const list = placesNow();
    const boxes = new Map<Element, DOMRect>();
    const [scrollX, scrollY] = [window.scrollX, window.scrollY];
    let moved = false;
    for (const one of list) {
      const { el, clip } = one;
      const there = el && clip && isConnected(el);
      const size = there ? sizeOf(el, clip, boxes) : null;
      const rect = size && (one.few ? one.few(size.rect, one.mark ? null : one.node) : size.rect);
      const was = [one.rect, one.spot];
      one.rect = rect;
      one.out = !there || rect || one.mark ? null : outside(el, clip, one.few);
      if (one.at?.spot) {
        const spot = size && inAll(size.all, one.at.spot);
        one.spot = spot && away(spot.x, spot.y, size.rect) < 1 ? spot : null;
      }
      moved ||= [one.rect, one.spot].some((now, i) => (['x', 'y', 'width', 'height'] as const).some((key) => (now as Rect | null)?.[key] !== (was[i] as Rect | null)?.[key]));
      if (!rect) continue;
      // 网页滚了它没动，是粘在屏幕上的；跟着网页动，就还放回文档那一层。
      const scrolled = scrollX + scrollY;
      if (!one.last) one.screen = one.clip!.fixed;
      else if (one.last.scrolled !== scrolled) one.screen = Math.abs(rect.x - one.last.x) + Math.abs(rect.y - one.last.y) < 1;
      one.last = { x: rect.x, y: rect.y, scrolled };
    }
    if (moved) [activeUntil, unseen] = [Math.max(activeUntil, now() + REST), Infinity];
    cover(list);
    draw(list);
    tell();
  }

  /** 看标记的那一点：给了里面一点的是那一点，没给是右上角。 */
  const seat = ({ rect, spot }: Place): { x: number; y: number } | null => (spot !== undefined ? spot
    : rect && { x: Math.min(rect.x + rect.width - Math.min(4, rect.width / 2), window.innerWidth - 1), y: Math.max(0, rect.y + Math.min(4, rect.height / 2)) });
  const onScreen = (rect: Rect | null): boolean => rect !== null && rect.x + rect.width > 0 && rect.y + rect.height > 0 && rect.x < window.innerWidth && rect.y < window.innerHeight;
  /**
   * 被别的东西（粘住的导航、盖上来的一层）挡着的标记不画。指着里面一点的，那里现在压着别的东西（空处来了新的一样；别处的一块挪过来了）
   * 是 `taken`，照画。一帧看几个，轮着来。
   */
  function cover(list: Place[]): void {
    const seen = list.filter((one) => (one.mark || one.at?.spot) && onScreen(one.rect));
    const from = now();
    unseen = Math.min(unseen, seen.length);
    for (let i = 0, left = COVERS; i < seen.length && left > 0 && now() - from < SPARE; i += 1) {
      const one = seen[(turn += 1) % seen.length]!;
      unseen -= 1;
      const at = seat(one);
      if (!at || !onScreen({ ...at, width: 1, height: 1 })) continue;
      left -= 1;
      const over = hit(at.x, at.y);
      const other = over !== null && !related(over, one.el!);
      one.covered = other && (one.spot === undefined || floats(over));
      one.taken = false;
      if (one.spot === undefined || one.covered || !over) continue;
      if (other) one.taken = true;
      else if (one.at!.empty) {
        const { el, empty } = pick(over, at.x, at.y);
        one.taken = !empty && el !== one.el && !contains(el, one.el!);
      }
    }
  }
  /** 浮在网页上面、不跟着滚的。 */
  function floats(el: Element): boolean {
    for (let up: Element | null = el; up && !isPage(up); up = outer(up)) if (/fixed|sticky/.test(styles(up).position)) return true;
    return false;
  }
  function related(a: Element, b: Element): boolean {
    for (let el: Element | null = a; el; el = outer(el)) if (el === b) return true;
    for (let el: Element | null = b; el; el = outer(el)) if (el === a) return true;
    return false;
  }

  function draw(list: Place[]): void {
    const nodes = list.filter((one) => one.node);
    if (nodes.length === 0) return;
    hang();
    const scale = (rule: HTMLElement): { x: number; y: number; by: number } => {
      const box = boxOf(rule);
      return { x: box.x, y: box.y, by: box.width / 10 || 1 };
    };
    const from = { page: scale(rules.page), screen: scale(rules.screen) };
    const size = markSize();
    const used = new Map<string, number>();
    for (const one of nodes) {
      const { rect, node, spot } = one;
      if (!node) continue;
      const layer = one.screen ? 'screen' : 'page';
      const { x, y, by } = from[layer];
      let [left, top]: [number, number] = rect ? [rect.x, rect.y] : [0, 0];
      const shown = rect !== null && !(one.mark && (one.covered || spot === null));
      if (shown && one.mark) {
        const [wide, half] = [size * by, (size * by) / 2];
        const out = one.at?.few ? ABOVE : OUT;
        [left, top] = spot ? [spot.x, spot.y] : [rect.x + rect.width + out.x, rect.y + out.y];
        const where = `${Math.round(left)} ${Math.round(top)}`;
        const nth = used.get(where) ?? 0;
        used.set(where, nth + 1);
        // 不伸到能滚的范围外面去
        left = Math.max(Math.min(left - half, Math.max(root(document)!.clientWidth, rect.x + rect.width) - wide), one.screen ? 0 : -window.scrollX);
        top = Math.min(Math.max(top - half + nth * STACK, one.screen ? 0 : -window.scrollY), Math.max(window.innerHeight, rect.y + rect.height) - wide);
      }
      const to = (value: number): string => `${round(value / by)}px`;
      const style = !shown ? '' : `transform:translate(${to(left - x)},${to(top - y)});${one.mark ? '' : `width:${to(rect.width)};height:${to(rect.height)}`}`;
      const point = one.dot && spot && rect ? `left:${to(spot.x - rect.x)};top:${to(spot.y - rect.y)}` : '';
      const next = `${style}|${point}|${one.taken}`;
      if (next !== one.drawn) {
        one.drawn = next;
        node.hidden = !shown;
        node.style.cssText = style;
        node.classList.toggle('taken', one.taken);
        if (one.dot) [one.dot.hidden, one.dot.style.cssText] = [!point, point];
      }
      if (parentNode(node) !== layers[layer]) insertBefore(layers[layer], node, null);
    }
  }
  const markSize = (): number => (coarse.matches ? 44 : 24);
  const coarse = window.matchMedia('(pointer: coarse)');

  function tell(): void {
    const select = selected && placed(selected);
    const places = [...follows].map(([id, one]) => ({ id, rect: placed(one) }));
    const next = selected || places.length > 0 ? JSON.stringify([select, places]) : '';
    if (next === lastWhere) return;
    lastWhere = next;
    line.say({ kind: 'where', select, places });
  }

  function node(kind: string, tone?: string): HTMLElement {
    const el = add(kind, layers.page);
    el.hidden = true;
    if (tone !== undefined) setAttr(el, 'data-tone', tone);
    return el;
  }

  /** 一处要画的圈；指着空处的，多一个点。 */
  function ringed(one: Place, kind: string, tone?: string): void {
    one.node = node(`ring${kind}${one.at?.empty ? ' empty' : ''}`, tone);
    if (one.at?.empty) one.dot = add('spot', one.node);
  }

  function setMarks(next: Mark[]): void {
    const left = new Set(marks.keys());
    for (const mark of next) {
      left.delete(mark.id);
      const key = JSON.stringify(mark);
      const old = marks.get(mark.id);
      if (old?.key === key) continue;
      drop(old?.place.node);
      const one = place(mark.at, mark.look === 'mark');
      if (old && JSON.stringify(old.mark.at) === JSON.stringify(mark.at)) [one.el, one.clip] = [old.place.el, old.place.clip];
      if (one.mark) one.node = node(mark.at.few ? 'mark few' : 'mark', mark.tone);
      else ringed(one, '', mark.tone);
      setAttr(one.node!, 'data-id', mark.id);
      if (one.mark) {
        const dot = create('span');
        dot.className = 'dot';
        dot.textContent = mark.text ?? '';
        insertBefore(one.node!, dot, null);
      }
      marks.set(mark.id, { place: one, mark, key });
    }
    for (const id of left) {
      drop(marks.get(id)!.place.node);
      marks.delete(id);
    }
    mind();
    signs();
  }

  function setFollows(next: { id: string; at: Target }[]): void {
    const old = new Map(follows);
    follows.clear();
    for (const { id, at } of next) {
      const same = old.get(id);
      follows.set(id, same && JSON.stringify(same.at) === JSON.stringify(at) ? same : place(at));
    }
    mind();
  }

  function setSelected(at: Target | null): void {
    drop(selected?.node);
    selected = at && place(at);
    if (selected) ringed(selected, ' selected');
    mind();
  }

  function hover(found: Found | null): void {
    if ((hovered?.el ?? null) === (found?.el ?? null) && hoverEmpty === (found?.empty ?? false)) return;
    drop(hovered?.node);
    hovered = found && place(null);
    hoverEmpty = found?.empty ?? false;
    if (hovered) [hovered.el, hovered.node] = [found!.el, node(`ring hover${hoverEmpty ? ' empty' : ''}`)];
    mind();
  }
  let hoverEmpty = false;

  /** 说清楚一样东西；给了点在哪，就带上在它里面的哪里。 */
  function describe(el: Element, at?: { x: number; y: number; empty: boolean }): Described {
    const box = boxOf(el);
    const { rect, all } = sizeOf(el, clipOf(el, at?.empty), new Map()) ?? { rect: box, all: box };
    const near = at?.empty ? beside(el, at.x, at.y) : undefined;
    return {
      ...finder.describe(el), rect: plain(rect), size: [Math.round(all.width), Math.round(all.height)], wide: window.innerWidth,
      ...(at ? { spot: [part(at.x, all.x, all.width), part(at.y, all.y, all.height)] } : {}),
      ...(at?.empty ? { empty: true as const } : {}), ...(near ? { beside: near } : {}),
    };
  }

  /** 从 `at` 往外第 `up` 圈。 */
  function ring(at: Target, up: number): void {
    if (!following) finder.stale();
    const from = finder.find(at);
    if (!from) return line.say({ kind: 'ring', at: null, up: 0, more: false });
    const chain: Element[] = [];
    for (let el: Element | null = from; el && !isPage(el); el = outer(el)) chain.push(el);
    chain.push(page());
    const edges = new Map<Element, DOMRect>();
    const sizes = chain.map((el) => sizeOf(el, clipOf(el), edges));
    const boxes = sizes.map((size) => size?.rect ?? null);
    const { all } = (at.empty ? sizeOf(from, clipOf(from, true), edges) : sizes[0]) ?? { all: boxOf(from) };
    const spot = at.spot && { ...inAll(all, at.spot), empty: at.empty === true };
    if (spot?.empty) { // 空处的一点在最里面，外面一圈就是装着它的那一块
      boxes.unshift(spot);
      chain.unshift(from);
    }
    const kept = rings(boxes);
    const now = Math.min(Math.max(0, Math.round(up)), kept.length - 1);
    line.say({ kind: 'ring', at: describe(chain[kept[now]!]!, now === 0 ? spot : undefined), up: now, more: now < kept.length - 1 });
  }

  /* ---- 指一处 ---- */

  let pointing = false;
  /** 这一下的后半截（抬起、点击）还要拦。 */
  let swallow = false;
  let freeing = 0;
  /** 按下的这一下。`mark`：按在自己画的标记上。`from`：按在字上的哪个字缝，拖起来就是选字；`words`：已经选着了。 */
  let press: { id: number; x: number; y: number; at: number; el: Element; mark: Mark | null; from: Range | null; words: boolean; band: boolean } | null = null;
  /** 刚指过的那样：只有从它的字上拖才是选字，从别处拖是圈一片。 */
  let last: Element | null = null;
  let band: HTMLElement | null = null;
  /** 拖着的时候框到的每样，各描一圈细线。 */
  let swept: HTMLElement[] = [];
  /** 正在多选。 */
  let many = false;
  const bandBox = (x: number, y: number): Rect => ({ x: Math.min(press!.x, x), y: Math.min(press!.y, y), width: Math.abs(x - press!.x), height: Math.abs(y - press!.y) });
  const outlined = (kind: string, box: Rect, look: string): HTMLElement => {
    const el = add(kind, layers.screen) as HTMLElement;
    el.setAttribute('style', `position:fixed;left:${box.x}px;top:${box.y}px;width:${box.width}px;height:${box.height}px;box-sizing:border-box;pointer-events:none;${look}`);
    return el;
  };
  function stretch(x: number, y: number): void {
    if (!press) return;
    if (!press.band) hover(null);
    press.band = true;
    unband();
    hang();
    const box = bandBox(x, y);
    band = outlined('band', box, 'border:1px dashed #2563eb;background:rgba(37,99,235,.07)');
    // 离开那样东西 3px，和松手以后的圈（`.ring`）贴着同一条线。
    const edges: Edges = new Map();
    swept = inBand(box, edges).map((el) => {
      const at = seenOf(el, edges);
      return outlined('framed', { x: at.x - 4, y: at.y - 4, width: at.width + 8, height: at.height + 8 }, 'border:1px solid #2563eb;border-radius:4px');
    });
  }
  function unband(): void {
    drop(band ?? undefined);
    band = null;
    for (const one of swept.splice(0)) drop(one);
  }
  /** 一条最多指几处：拆开以后比这还多，就不拆。 */
  const MOST = 12;
  type Edges = Map<Element, DOMRect>;
  /** 看得见的那一圈：标题、段落按字的宽，被外面裁掉的不算。判在不在框里、拖着描的、松手以后描的，都是它。 */
  const seenOf = (el: Element, edges: Edges): Rect => sizeOf(el, clipOf(el), edges)?.rect ?? boxOf(el);
  /** 九成以上在框里，就算整个在里面：手没那么准。 */
  const ENOUGH = 0.9;
  /** 落在框里、最外面的那几样。只管排版、没有自己样子又装着两样以上的几层拆开，不然圈三张卡片会算成一整排。 */
  function inBand(box: Rect, edges: Edges): Element[] {
    const inside = (one: Rect): number => {
      const [wide, high] = [Math.min(one.x + one.width, box.x + box.width) - Math.max(one.x, box.x), Math.min(one.y + one.height, box.y + box.height) - Math.max(one.y, box.y)];
      return wide > 0 && high > 0 ? (wide * high) / (one.width * one.height) : 0;
    };
    const known = new Map<Element, boolean>();
    const holds = (el: Element): boolean => {
      const before = known.get(el);
      if (before !== undefined) return before;
      // 看得见的在它的框里面：框整个在里面、整个在外面的不用再细量。
      const rough = inside(boxOf(el));
      const now = rough >= 1 || (rough > 0 && inside(seenOf(el, edges)) >= ENOUGH);
      known.set(el, now);
      return now;
    };
    const kidsOf = (el: Element): Element[] => {
      const kids: Element[] = [];
      for (let kid = firstChild(shadowOf(el) ?? el); kid; kid = nextSibling(kid)) if (isElement(kid) && kid !== host && visible(kid)) kids.push(kid);
      return kids;
    };
    const collect = (split: boolean): Element[] => {
      const found: Element[] = [];
      const walk = (el: Element): void => {
        const thing = thingOf(el);
        const whole = holds(el);
        const kids = thing.control || thing.art || prose(el) ? [] : kidsOf(el);
        if (whole && thing.full && (!split || kids.length < 2 || thing.framed)) return void found.push(el);
        if (whole && (thing.control || thing.art)) return void found.push(el);
        for (const kid of kids) walk(kid);
      };
      for (const kid of kidsOf(page())) walk(kid);
      return found;
    };
    const each = collect(true);
    return each.length <= MOST ? each : collect(false).slice(0, 200);
  }
  /** 没在指的时候，手指按下的地方。 */
  /** 按着的手指：从哪按下的、点到的是什么、划过了没有。 */
  let finger: { x: number; y: number; at: number; on: Landed; first: Event; swept?: boolean } | null = null;
  /** 这一下是手指长按选字：抬起时不拦，归系统。 */
  let system = false;
  let over: { x: number; y: number } | null = null;
  let crosshair: CSSStyleSheet | null = null;
  let nested: CSSStyleSheet | null = null;

  /** 指针旁边现在画的：停在选了的上面是减号。 */
  let sign: 'plus' | 'minus' | '' = '';
  /** 指针正停在多选着的一处空处的圆点上。 */
  let dotted = false;
  /** 这一点在哪一处空处的圆点上。 */
  function dotAt(x: number, y: number, touch = false): Mark | null {
    if (!many) return null;
    return [...marks.values()].findLast(({ mark, place: { spot } }) => mark.at.empty && mark.tone?.includes('multi') && spot && Math.hypot(spot.x - x, spot.y - y) <= (touch ? DOT_TOUCH : DOT))?.mark ?? null;
  }
  function signs(): void {
    const next = !many || !pointing ? '' : dotted || (hovered?.el && [...marks.values()].some((one) => one.mark.tone?.includes('multi') && !one.mark.at.empty && one.place.el === hovered!.el)) ? 'minus' : 'plus';
    if (next === sign) return;
    sign = next;
    crosshair?.replaceSync(next === '' ? POINTING : POINTING + SIGNS[next]);
  }
  function point(on: boolean, more = false): void {
    many = on && more;
    dotted = false;
    if (!on) shift(false);
    if (pointing === on) return signs();
    pointing = on;
    press = null;
    last = null;
    unband();
    hands.clear();
    if (on) {
      later(() => describe(page(), { x: 0, y: 0, empty: true }), 0); // 先走一遍，编号也数好了，点下去不用等
      shield.hidden = !late;
      if (late) hang();
      crosshair ??= new Sheet();
      crosshair.replaceSync(POINTING);
      sign = '';
      nested ??= new Sheet();
      nested.replaceSync(`${NESTED}{pointer-events:none!important}`);
      try {
        document.adoptedStyleSheets = [...document.adoptedStyleSheets, crosshair, nested];
      } catch { /* 网页换过文档，光标不变也能指 */ }
    } else {
      document.adoptedStyleSheets = document.adoptedStyleSheets.filter((one) => one !== crosshair && one !== nested);
      hover(null);
      if (!swallow) freed(); // 正按着的，等那一下完
    }
    attend();
    mind();
    signs();
  }

  function look(): void {
    if (!over) return;
    const { x, y } = over;
    over = null;
    if (!pointing || press?.words || press?.band) return;
    dotted = dotAt(x, y) !== null;
    const from = dotted || markAt(x, y) ? null : hit(x, y);
    hover(from && pick(from, x, y));
    signs();
  }

  /** 这一点上的字缝：挡板不算；`near` 是要正好在字上，不是离得最近的字。 */
  function gap(x: number, y: number, near = false): Range | null {
    const up = !shield.hidden;
    shield.hidden = true;
    const range = gapAt(x, y);
    shield.hidden = !up;
    const node = range?.startContainer;
    if (!range || !node || !isText(node)) return null;
    if (!near) return range;
    const about = range.cloneRange();
    about.setStart(node, Math.max(0, range.startOffset - 1));
    about.setEnd(node, Math.min(dataOf(node).length, range.startOffset + 1));
    return [...about.getClientRects()].some((box) => away(x, y, box) <= 2) ? range : null;
  }
  /** 自己来选，不靠浏览器：放行按下那一下，网页里正在填的框会失去焦点，链接会被拖起来。 */
  function sweep(x: number, y: number): void {
    const to = gap(x, y);
    if (!to || !press?.from) return;
    press.words = true;
    hover(null);
    document.getSelection()?.setBaseAndExtent(press.from.startContainer, press.from.startOffset, to.startContainer, to.startOffset);
  }
  const picked = (): boolean => document.getSelection()?.isCollapsed === false;
  function unpick(): void {
    if (words === '' && !picked()) return;
    document.getSelection()?.removeAllRanges();
    sayWords();
  }

  function freed(): void {
    cancelLater(freeing);
    swallow = false;
    shield.hidden = !(pointing && late);
    if (!following) unhang();
  }

  function gesture(event: Event): void {
    if (!event.isTrusted) return;
    const { type } = event;
    if (hearing.press && /^touch/.test(type)) fingers(event as TouchEvent, event);
    const down = type === 'pointerdown';
    if (/^pointer(?:down|move)$/.test(type) && !press && (event as PointerEvent).pointerType !== 'touch') shift((event as PointerEvent).shiftKey);
    if (down) {
      cancelLater(freeing);
      swallow = pointing;
      if (!pointing) writing = false; // 人来用网页了，不等外面说
      if (!late) shield.hidden = true;
    }
    if (!pointing && !swallow) {
      if (event.target !== host) return hearing.press ? used(event as PointerEvent) : undefined;
      // 点在标记上：网页一点都不知道。
      apart(event);
      if (type === 'click') sayMark(markAt((event as MouseEvent).clientX, (event as MouseEvent).clientY));
      return;
    }
    if (!pointing && /move$/.test(type)) return;
    const pointer = event as PointerEvent;
    const pressed = down && pointer.isPrimary && pointer.button === 0 ? hit(pointer.clientX, pointer.clientY) : null;
    if (pressed && (pointer.pointerType !== 'mouse' || !onBar(pressed, pointer.clientX, pointer.clientY))) {
      const [x, y, mouse] = [pointer.clientX, pointer.clientY, pointer.pointerType !== 'touch'];
      if (mouse) unpick();
      press = { id: pointer.pointerId, x, y, at: now(), el: pressed, mark: markAt(x, y), from: mouse && !many && last && isConnected(last) && contains(last, pressed) ? gap(x, y, true) : null, words: false, band: false };
      if (mouse) unband();
      // 后面的点击落在这一层上：引导脚本先听到，看见的是链接就会报给外面。手指的不用，抬起时那一下已经拦了；拦早了手指滚不动。
      if (pointer.pointerType !== 'touch') {
        hungAt = -Infinity;
        hang();
        shield.hidden = false;
      }
    }
    if (type === 'pointermove' && pointer.pointerType !== 'touch') {
      if (!over) frame(look);
      over = { x: pointer.clientX, y: pointer.clientY };
      if (press?.from && !press.mark && press.id === pointer.pointerId && (press.words || away(press.x, press.y, { ...over, width: 0, height: 0 }) > SLIP)) sweep(over.x, over.y);
      else if (press && !press.from && !press.mark && press.id === pointer.pointerId && (press.band || away(press.x, press.y, { ...over, width: 0, height: 0 }) > SLIP)) stretch(over.x, over.y);
    }
    const up = type === 'pointerup';
    if (up || type === 'pointercancel') {
      cancelLater(freeing);
      freeing = later(freed, pointer.pointerType === 'touch' ? 600 : 50); // 有的浏览器不再补点击
      if (!up && press?.id === pointer.pointerId) unband(), press = null;
    }
    if (down) system = false;
    if (up && press?.id === pointer.pointerId) {
      const { x, y, at, el, mark, words: swept, band: banded } = press;
      const box = banded ? bandBox(pointer.clientX, pointer.clientY) : null;
      unband();
      const touch = pointer.pointerType === 'touch';
      press = null;
      system = touch && now() - at > LONG;
      apart(event);
      if (swept && picked()) return sayWords();
      if (box) {
        const edges: Edges = new Map();
        const all = inBand(box, edges);
        last = null;
        const from = (el: Element): number => away(pointer.clientX, pointer.clientY, seenOf(el, edges));
        const near = all.reduce((best, el, n) => (from(el) < from(all[best]!) ? n : best), 0);
        return line.say({ kind: 'area', at: all.map((one) => describe(one)), near, ...(pointer.shiftKey ? { add: true } : {}) });
      }
      if (system || Math.hypot(pointer.clientX - x, pointer.clientY - y) > TAP) return;
      if (mark) return sayMark(mark);
      const dot = dotAt(x, y, touch);
      if (dot) return sayMark(dot);
      if (touch) unpick();
      const under = isConnected(el) ? el : hit(x, y); // 按着的时候网页重画了
      if (!under) return;
      const { el: found, empty } = pick(under, x, y);
      last = found;
      return line.say({ kind: 'pointed', at: describe(found, { x, y, empty }), ...(pointer.shiftKey ? { add: true } : {}) });
    }
    apart(event);
    if (type === 'click') freed();
  }

  /** 用网页的时候，人按了一下：鼠标按下就算；手指抬起、没划开才算，等网页也听过了再说：它拦下来的，说不准是不是在用。 */
  function used(event: Event): void {
    const { type } = event;
    if (type === 'pointerdown' && (event as PointerEvent).pointerType !== 'touch' && (event as PointerEvent).isPrimary) {
      line.say({ kind: 'pressed', at: [(event as PointerEvent).clientX, (event as PointerEvent).clientY] });
      const at = event.composedPath()[0] as HTMLElement;
      if (matches(at, 'input,textarea,select') || at.isContentEditable) line.say({ kind: 'swiped' });
    }
    if (type !== 'touchend' || !finger || finger.swept || (event as TouchEvent).touches.length > 0) return;
    const { at, first, x, y } = finger;
    const on = now() - at > 500 || picked() ? undefined : finger.on; // 选着的字，浏览器接着就会放掉
    later(() => line.say({ kind: 'pressed', at: [x, y], ...(on ? { on: event.defaultPrevented || first.defaultPrevented ? 'unsure' : on } : {}) }), 0);
  }
  /** 手指按下、划开。浏览器接管了滚动也照样来，指针事件那时就断了。 */
  function fingers({ type, touches, changedTouches: [one] }: TouchEvent, first: Event): void {
    const { clientX: x, clientY: y } = one!;
    if (type === 'touchstart') {
      if (touches.length > 1) return void (finger && (finger.on = undefined));
      finger = { x, y, at: now(), on: now() < personUntil ? undefined : landed(hit(x, y)), first };
      line.say({ kind: 'down' });
    } else if (type === 'touchmove' && finger && !finger.swept && (touches.length > 1 || Math.hypot(x - finger.x, y - finger.y) > TAP)) {
      finger.swept = true;
      line.say({ kind: 'swiped' });
    }
  }
  /** 点到的是空处（点下去什么也不会发生）、画布（说不准），还是自己有用处的。 */
  function landed(el: Element | null): Landed {
    for (let up = el; up; up = outer(up)) if (matches(up, USES)) return undefined;
    if (!el || (el as HTMLElement).isContentEditable || HANDY.test(styles(el).cursor)) return undefined;
    return matches(el, 'canvas') ? 'unsure' : 'empty';
  }

  /** 网页收不到；浏览器自己那一下也不做，只有手指的按下和滑动留着，好滚。 */
  function apart(event: Event): void {
    halt(event);
    if (/^(?:touchend|contextmenu)$/.test(event.type) && (system || (press && (event as PointerEvent).pointerType === 'touch'))) return;
    if (event.cancelable && !(swallow ? /^(?:touchstart|touchmove|pointer)/ : /^(?:touch|pointer)/).test(event.type)) hold(event); // 手指点标记时抬起那一下要留着，拦了就没有点击
  }

  function markAt(x: number, y: number): Mark | null {
    if (marks.size === 0) return null;
    const under = new Set(elementsAt(x, y, shadow));
    return [...marks.values()].reverse().find(({ place: one }) => one.mark && one.rect && under.has(one.node!))?.mark ?? null;
  }
  function sayMark(mark: Mark | null): void {
    const rect = mark && marks.get(mark.id)?.place.rect;
    if (rect) line.say({ kind: 'mark', id: mark.id, rect: plain(rect) });
  }

  /** 指的时候按着 ⇧ 没有：外面的选中条要让开。 */
  let shifted = false;
  function shift(on: boolean): void {
    if (shifted === on || (on && !pointing)) return;
    shifted = on;
    line.say({ kind: 'shift', on });
  }
  const shiftKey = (event: Event): void => {
    const at = event.composedPath()[0] as HTMLElement;
    if (event.isTrusted && !press) shift((event as KeyboardEvent).shiftKey && !(isElement(at) && (matches(at, 'input,textarea,select') || at.isContentEditable)));
  };

  function key(event: Event): void {
    if (!event.isTrusted) return;
    const { key: name, repeat, metaKey, isComposing, keyCode } = event as KeyboardEvent;
    const pass = (kind: 'escape' | 'tuck'): void => void later(() => event.defaultPrevented || line.say({ kind }), 0); // 等网页听完，它自己用掉的不报
    if (name === 'Escape' && pointing) {
      hold(event);
      halt(event);
      if (!repeat) line.say({ kind: 'point-end' });
    } else if (name === 'Escape' && !repeat && !isComposing && keyCode !== 229) pass('escape');
    if (metaKey && !repeat && name === '\\') pass('tuck');
  }

  /**
   * 人在外框的输入框里写着。网页的 `focus()`、`select()` 这时不起作用；没在写时和没包一样。包在最前面：网页自己留一份、再包一层，用的都是它。
   * 失焦一律不拦：抢在前头的那一下由外面放回，那以后网页再听见失焦、再叫 `focus()` 已经没用了。它一直知道自己没有键盘，写完不用补什么。
   */
  let writing = false;
  for (const { prototype } of [HTMLElement, SVGElement]) mute(prototype, 'focus', () => writing);
  for (const { prototype } of [HTMLInputElement, HTMLTextAreaElement]) mute(prototype, 'select', () => writing);
  mute(window, 'focus', () => writing);

  /** 这几个一直挂着：网页的监听排在后面。 */
  function guard(): void {
    for (const type of GESTURES) listen(window, type, gesture, { capture: true, passive: type === 'touchstart' || type === 'touchmove' });
    listen(window, 'keydown', key, { capture: true });
    for (const type of ['keydown', 'keyup']) listen(window, type, shiftKey, { capture: true });
  }
  guard();
  /** `document.open()` 重写过：网页留着原来那个 `open` 的话，监听会排到前面，按下去它先听见。指的时候挡板一直支着，至少落不到它的东西上。 */
  let late = false;
  line.lost(() => {
    late = true;
    shield.hidden = !pointing;
    guard();
    attend();
    if (following) {
      stirs(window, true);
      finder.stale();
      unsettled = true;
      stir();
    }
  });

  /* ---- 惯性、选中的字：外面要了才听 ---- */

  const hearing = { words: false, press: false, seen: false };
  /** 人滑的还在滚，到这时为止：这时按一下是刹车。 */
  let personUntil = -Infinity;
  let touched = -Infinity;
  let told = -Infinity;
  /** 滚轮、键盘滚的：主要滚的是哪一层、上次在哪、往下一共滚了多少。 */
  let rolled = false;
  let [roller, top, down]: [EventTarget | null, number, number] = [null, 0, 0];
  let words = '';
  let wordsTimer = 0;

  function person(event: Event): void {
    if (!event.isTrusted) return;
    glance();
    touched = now();
    if (/^(?:touchmove|wheel|keydown)$/.test(event.type)) {
      personUntil = touched + 150;
      rolled = event.type !== 'touchmove';
      if (rolled && touched - told > 500) {
        told = touched;
        line.say({ kind: 'rolled' });
      }
    }
  }

  const scrolling = (): Element => document.scrollingElement ?? root(document)!;
  function scrolled({ target }: Event): void {
    glance();
    // 只看主要滚的那一块：整个网页，或占了大半个画面的一层。自己一直在滚的跑马灯不算。
    const el = target === document ? scrolling() : target as Element;
    if (target !== document && el.clientWidth * el.clientHeight < (window.innerWidth * window.innerHeight) / 2) return;
    const was = roller === target ? top : (roller = target, el.scrollTop);
    top = el.scrollTop;
    if (now() >= personUntil) return;
    personUntil = now() + 150;
    if (rolled && (down = Math.max(0, down + top - was)) > YIELD) {
      down = 0;
      line.say({ kind: 'swiped' });
    }
  }

  /** 站在哪，见 inside-talk.ts 的 `first`。 */
  const stands = (el: Element): number => {
    const { y, height } = boxOf(el);
    return y >= 0 ? y / window.innerHeight : y / height;
  };

  let glancing = 0;
  let news = fresh();
  /** 停下来以后看一遍眼前露着哪几样。还在载入就过一会儿再看。 */
  function glance(): void {
    cancelLater(glancing);
    if (!hearing.seen) return;
    glancing = later(() => {
      const at = new Set<number>();
      let first: Element | null = null;
      const tall = (one: Element): number => boxOf(one).height;
      const rows = Math.min(ROWS, Math.ceil(window.innerHeight / 40));
      for (let i = 0; i < rows * 3; i += 1) {
        let el = elementsAt((window.innerWidth * ((i % 3) * 2 + 1)) / 6, (window.innerHeight * (Math.floor(i / 3) + 0.5)) / rows).find((one) => one !== host) ?? null;
        if (!el || floats(el)) continue;
        while (el && stampOf(el) < 0) el = outer(el);
        if (el) at.add(stampOf(el));
        if (el && i % 3 === 1 && tall(el) > 0 && (!first || tall(el) < tall(first))) first = el;
      }
      const told = first && { n: stampOf(first), y: stands(first) };
      if (news(`${[...at]} ${told?.n} ${told?.y.toFixed(3)}`)) line.say({ kind: 'seen', at: [...at], ...(told ? { first: told } : {}) });
      if (document.readyState !== 'complete') glance();
    }, GLANCE);
  }

  function selecting(): void {
    if (words === '' && now() - touched > 1000) return; // 网页自己选的不算
    cancelLater(wordsTimer);
    wordsTimer = later(sayWords, 200);
  }
  function sayWords(): void {
    const selection = document.getSelection();
    const range = selection && selection.rangeCount > 0 && !selection.isCollapsed ? selection.getRangeAt(0) : null;
    const text = range ? flat(selection!.toString()).slice(0, PICKED) : '';
    const around = range?.commonAncestorContainer ?? null;
    const from = around && (isElement(around) ? around : outer(around));
    if (!range || !text || !from) {
      if (words !== '') line.say({ kind: 'words', at: null, text: '', before: '', after: '' });
      words = '';
      return;
    }
    const box = range.getBoundingClientRect();
    const el = isPage(from) ? from : pick(from, box.x, box.y).el;
    if (!following) finder.stale();
    const at = { ...describe(el), rect: plain(box) };
    const [before, after] = [side(el, range, true), side(el, range, false)];
    const next = JSON.stringify([text, before, after, at.n, at.trail]);
    if (next === words) return;
    words = next;
    line.say({ kind: 'words', at, text, before, after });
  }
  /** 同一样东西里，选中的前面、后面几十个字。 */
  function side(el: Element, range: Range, before: boolean): string {
    const part = document.createRange();
    part.selectNodeContents(el);
    if (before) part.setEnd(range.startContainer, range.startOffset);
    else part.setStart(range.endContainer, range.endOffset);
    const text = part.toString().replace(/\s+/g, ' ');
    return before ? text.slice(-AROUND) : text.slice(0, AROUND);
  }

  const PERSON = ['wheel', 'touchmove', 'touchstart', 'pointerdown', 'pointerup', 'pointercancel', 'keydown'];
  function attend(): void {
    const talk = hearing.words || pointing;
    [roller, top] = [document, scrollY];
    for (const type of PERSON) (hearing.press || talk ? listen : unlisten)(window, type, person, { capture: true, passive: true });
    (hearing.press ? listen : unlisten)(window, 'scroll', scrolled, { capture: true, passive: true });
    (talk ? listen : unlisten)(document, 'selectionchange', selecting);
  }

  /* ---- 滚过去 ---- */

  function reveal(at: Target, top = 0, bottom = 0): boolean {
    if (!following) finder.stale();
    const el = finder.find(at);
    if (!el || !visible(el)) return false;
    line.stay();
    const space = window.innerHeight - bottom - top;
    const clip = clipOf(el, at.empty);
    const part = fewOf(el, at);
    /** 要看见的：放得下就是整个；放不下、又给了里面一点的，是那一点上下一截；说的是几个字的，是那几个字。 */
    const goal = (): Rect => {
      const words = part?.(EVERY, null);
      if (words) return words;
      const { rect, all } = sizeOf(el, clip, new Map()) ?? { rect: boxOf(el), all: boxOf(el) };
      if (!at.spot || (all.height <= space && !clip.scrolls)) return isPage(el) ? rect : boxOf(el);
      const { x, y } = inAll(all, at.spot);
      return { x, y: y - 40, width: 0, height: 80 };
    };
    /** 要看见的，现在在画面里露出多高（没被哪一层裁掉的）；一点没露是负的。 */
    const shows = ({ x, y, width, height }: Rect): number => {
      const now = sizeOf(el, clip, new Map())?.rect;
      if (!now || Math.max(now.x, x, 0) > Math.min(now.x + now.width, x + width, window.innerWidth)) return -1;
      return Math.min(now.y + now.height, y + height, window.innerHeight) - Math.max(now.y, y, 0);
    };
    const box = goal();
    if (box.y >= top && box.y + box.height <= top + space && box.x >= 0 && shows(box) >= Math.min(box.height, 40) - 1) return true;
    /** 在 `by` 里滚到正中，太高的露出开头，滚到头为止；横着露出来就行。人自己滚不动的（外壳裁掉的、轮播图）不替网页滚。 */
    const roll = (by: Element, { overflowX, overflowY }: CSSStyleDeclaration, x: number, y: number, wide: number, high: number, scale = 1): void => {
      const to = goal();
      const right = to.x - x + Math.min(0, to.width - wide);
      scrollBy(by, {
        left: FIXED.test(overflowX) ? 0 : Math.min(to.x - x, Math.max(0, right)) / scale,
        top: FIXED.test(overflowY) ? 0 : (to.y - y - Math.max(0, (high - to.height) / 2)) / scale,
        behavior: 'instant',
      });
    };
    for (const by of (at.spot || part) && clip.scrolls && !isPage(el) ? [el, ...clip.by] : clip.by) {
      const { x, y, width, height } = boxOf(by);
      roll(by, styles(by), x, y, width, height, width / (by as HTMLElement).offsetWidth || 1);
    }
    const html = styles(root(document)!);
    if (!clip.fixed) roll(scrolling(), html.overflowX === 'visible' ? styles(page()) : html, 0, top, window.innerWidth, space); // 没写在 <html> 上的，<body> 的归整个画面
    measure(); // 先说现在在哪，再说滚好了
    stir();
    const last = goal();
    return shows(last) >= Math.min(last.height, 8) - 1;
  }

  /** 摆回 `y` 那里：外面几层先滚，滚不动的留给里面的。 */
  function stand(at: Target, y: number): boolean {
    if (!following) finder.stale();
    const el = finder.find(at);
    if (!el || !visible(el)) return false;
    line.stay();
    const off = (): number => {
      const box = boxOf(el);
      return box.y - y * (y >= 0 ? window.innerHeight : box.height);
    };
    for (const by of [scrolling(), ...[...clipOf(el).by].reverse()]) {
      if (!FIXED.test(styles(by).overflowY) && Math.abs(off()) >= 1) scrollBy(by, { left: 0, top: off() / (boxOf(by).width / (by as HTMLElement).offsetWidth || 1), behavior: 'instant' });
    }
    measure();
    stir();
    return Math.abs(off()) < 2;
  }

  /* ---- 问到才送进来的 ---- */

  const added = new Map<string, Added>();
  /** 在自己的影子根里跑一段脚本，它算出来的函数经一个用完就删的名字交回来。不用 `eval`：网页自带的策略多半不许，内联的都许。 */
  function admit(name: string, code: string): boolean {
    const key = name + now();
    const script = create('script');
    const apart = !isConnected(host);
    try {
      Object.defineProperty(window, key, { configurable: true, set: (value: Added) => void added.set(name, value) });
      script.textContent = `window["${key}"]=${code}`;
      if (apart) insertBefore(root(document)!, host, null);
      insertBefore(shadow, script, null);
    } catch { /* 不许跑：下面答没有 */ }
    drop(script);
    if (apart) drop(host);
    delete (window as unknown as Record<string, unknown>)[key];
    return added.has(name);
  }
  function why(question: Extract<InsideHears, { kind: 'why' }>): void {
    if (!following) finder.stale();
    const el = finder.find(question.at);
    const answer = (its?: Answered): void => line.say({ kind: 'why', id: question.id, ...(its ?? { found: null, unread: [] }) });
    const run = el && added.get('why');
    if (run) run(el, question, wordsOf).then(answer, () => answer());
    else answer();
  }

  /* ---- 听外面的 ---- */

  function hear(message: InsideHears): void {
    switch (message.kind) {
      case 'point':
        return point(message.on, message.many);
      case 'marks':
        return setMarks(message.marks);
      case 'select':
        return setSelected(message.at);
      case 'ring':
        return ring(message.at, message.up);
      case 'follow':
        return setFollows(message.places);
      case 'reveal':
        return line.say({ kind: 'revealed', id: message.id, ok: message.y === undefined ? reveal(message.at, message.top, message.bottom) : stand(message.at, message.y) });
      case 'patch': {
        if (!following) finder.stale();
        const ok = patcher.apply(message.changes);
        stir();
        return line.say({ kind: 'patched', id: message.id, ok });
      }
      case 'settle':
        return patcher.settle();
      case 'writing':
        return void (writing = message.on === true);
      case 'add':
        return line.say({ kind: 'added', name: message.name, ok: admit(message.name, message.code) });
      case 'why':
        return why(message);
      case 'tune': {
        let said: number[][] | null = null;
        try {
          said = (added.get('tune') as unknown as Tune)(message.ask);
        } catch { /* 没送进来 */ }
        return line.say({ kind: 'tune', id: message.id, said });
      }
      case 'skin':
        skin.textContent = message.css;
        return stir();
      case 'listen':
        [hearing.words, hearing.press, hearing.seen] = [message.words, message.press === true, message.seen === true];
        news = fresh();
        glance();
        return attend();
      default:
        return undefined;
    }
  }
  line.listen((message) => {
    if (typeof message === 'object' && message !== null) hear(message as InsideHears);
  });
  line.say({ kind: 'ready' });
}
