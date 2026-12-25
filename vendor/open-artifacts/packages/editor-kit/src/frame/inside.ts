// 已修改（Coda Artifacts）：新增文件。框里的那只手：指一处、描边和标记贴着走、当场换样式和字。见 vendor/open-artifacts/CHANGES.md。
/**
 * 网页在隔离框里跑，外面的页面看不见里面的元素，只能递话。这一段跟着引导脚本进框（`boot.ts` 的 `hand`），在网页自己的脚本之前跑，
 * 认元素、描边、画标记、报位置、就地换。说的话见 `inside-talk.ts`；选哪一样见 `inside-pick.ts`；怎么找回来见 `inside-find.ts`。
 *
 * - 画的东西全在一个封闭的影子根里，挂点是 `<html>` 的第一个孩子（放在 `<body>` 后面会让 `body:last-child` 不成立），有东西要画才挂。
 *   一层按文档的坐标放，跟着网页一起滚；目标固定在屏幕上时放另一层。都不撑大能滚的范围。
 * - 有目标才量位置：动的时候逐帧，静下来每 {@link REST} 毫秒看一眼（没有事件的动静靠它发现），没有目标全停。
 * - 拦点按的几个监听一开始就挂着，平时直接放行：晚挂就轮不到它先听。`document.open()` 会清掉它们，看见了再挂回来。
 *
 * 样式由外面给，认这几个名字：`.ring`（描的一圈，盒子正好是那样东西，边用 `outline` 画在外面）、`.ring.selected`、`.ring.hover`、
 * `.mark`（点得到的那一块，摆在正中的 `.mark > .dot` 是看得见的标记）；`data-tone` 是外面给的名字。
 */
import type { Described, InsideHears, InsideSays, Mark, Rect, Target } from './inside-talk.ts';
import {
  Sheet, Watcher, boxOf, cancelLater, childCount, create, drop, elementsAt, find as findIn, firstChild, frame, halt, hold, insertBefore, isConnected, isElement,
  later, listen, matches, nextSibling, now, outer, parentNode, root, setAttr, shadowOf, styleOf, unlisten, visible, within, wordsBox, intoView,
} from './inside-dom.ts';
import { createFinder, flat, wordsOf } from './inside-find.ts';
import { createPatcher } from './inside-patch.ts';
import { choose, type Thing } from './inside-pick.ts';

/** 引导脚本给的口子（`boot.ts` 的 HandLine）。 */
export interface InsideLine {
  say(message: InsideSays): void;
  listen(hear: (message: unknown) => void): void;
}

/** 静下来多久看一眼，毫秒。 */
const REST = 200;
/** 两次重新认元素至少隔多久，毫秒。 */
const RESOLVE = 100;
/** 手指抬起离落点多远以内算点了一下。 */
const TAP = 10;
/** 标记的中心在那样东西右上角外面多少。 */
const OUT = { x: 17, y: 1 };
/** 一帧里最多看几个标记有没有被别的盖住。 */
const COVERS = 8;
/** 选中的字最多报多长、前后各带多少。 */
const PICKED = 2000;
const AROUND = 40;

const CONTROL = 'a[href],button,input,select,textarea,label,summary,option,[role=button],[role=link],[role=tab],[role=menuitem],[role=option],[role=checkbox],[role=radio],[role=switch]';
const ART = 'svg,img,canvas,video,audio,object,embed,iframe,math';
const FULL = `${ART},button,input,select,textarea`;

const BASE = `:host{all:initial!important;position:absolute!important;top:0!important;left:0!important;width:0!important;height:0!important;display:block!important;z-index:2147483647!important;pointer-events:none!important}
.page,.screen{position:absolute;top:0;left:0;width:0;height:0}.screen{position:fixed}
.rule{position:absolute;top:0;left:0;width:10px;height:10px;visibility:hidden}
.ring,.mark{position:absolute;top:0;left:0;box-sizing:border-box}
.mark{width:24px;height:24px;display:grid;place-items:center;pointer-events:auto;cursor:pointer;-webkit-user-select:none;user-select:none;-webkit-tap-highlight-color:transparent}
.shield{position:fixed;inset:0;pointer-events:auto}
[hidden]{display:none!important}
@media(pointer:coarse){.mark{width:44px;height:44px}}@media print{:host{display:none!important}}`;
/** 指的时候：十字光标，手指长按不弹菜单、不选字。 */
const POINTING = '*{cursor:crosshair!important;-webkit-user-select:none!important;user-select:none!important;-webkit-touch-callout:none!important}';

const GESTURES = ['pointerdown', 'pointerup', 'pointermove', 'pointercancel', 'mousedown', 'mouseup', 'mousemove', 'click', 'auxclick', 'dblclick', 'contextmenu', 'dragstart', 'touchstart', 'touchmove', 'touchend', 'touchcancel'];
/** 有东西要跟的时候，这些事一来就重新量。 */
const STIRS = ['scroll', 'load', 'toggle', 'transitionrun', 'transitionend', 'animationstart', 'animationend', 'input', 'change', 'pointerup', 'keyup', 'focusin', 'fullscreenchange'];

interface Clip {
  /** 会裁掉它的几层。 */
  by: Element[];
  /** 固定在屏幕上。 */
  fixed: boolean;
  /** 横着只到字为止（占满一行的标题、段落）。 */
  tight: boolean;
}

/** 要跟的一处。 */
interface Place {
  at: Target | null;
  el: Element | null;
  clip: Clip | null;
  /** 现在的位置；看不见是 null。 */
  rect: Rect | null;
  node: HTMLElement | null;
  mark: boolean;
  covered: boolean;
  /** 已经写上的样子，没变就不再写。 */
  drawn: string;
  screen: boolean;
  last: { x: number; y: number; scrolled: number } | null;
}

const place = (at: Target | null, mark = false): Place => ({ at, el: null, clip: null, rect: null, node: null, mark, covered: false, drawn: '', screen: false, last: null });
const round = (value: number): number => Math.round(value * 100) / 100;
const plain = ({ x, y, width, height }: Rect): Rect => ({ x: round(x), y: round(y), width: round(width), height: round(height) });

export function inside(line: InsideLine): void {
  const watcher = new Watcher(changed);
  const watched = new Set<Node>();
  const finder = createFinder((shadow) => watch(shadow));
  const patcher = createPatcher(finder.copies);

  /* ---- 挂点 ---- */

  const host = create('coda-hand');
  const shadow = host.attachShadow({ mode: 'closed' });
  const part = (name: string, inner: HTMLElement | ShadowRoot): HTMLElement => {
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
  const layers = { page: part('page', shadow), screen: part('screen', shadow) };
  const rules = { page: part('rule', layers.page), screen: part('rule', layers.screen) };
  const shield = part('shield', shadow);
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
  function boxed(css: CSSStyleDeclaration): boolean {
    if (!/^(?:transparent|rgba\(.*, 0\)|.*\/ 0\))$/.test(css.backgroundColor) || css.backgroundImage !== 'none' || css.boxShadow !== 'none') return true;
    return (['Top', 'Right', 'Bottom', 'Left'] as const).some((side) => css[`border${side}Style`] !== 'none' && parseFloat(css[`border${side}Width`]) > 0);
  }

  function thingOf(el: Element): Thing {
    let css: CSSStyleDeclaration | undefined;
    let words: string | undefined;
    let arts: boolean | undefined;
    let box: DOMRect | undefined;
    const look = (): CSSStyleDeclaration => (css ??= styles(el));
    return {
      control: matches(el, CONTROL),
      art: matches(el, ART),
      get inline() { return look().display === 'inline' || look().display === 'contents'; },
      get box() { return boxed(look()); },
      get arts() { return (arts ??= childCount(el) > 0 && findIn(el, ART) !== null); },
      get words() { return (words ??= wordsOf(el)); },
      get full() { return this.words !== '' || (childCount(el) > 0 && within(el, FULL).some(visible)); },
      get width() { return (box ??= boxOf(el)).width; },
      get height() { return (box ??= boxOf(el)).height; },
    };
  }

  /** 画面上这一点最里面的那层；自己画的不算。 */
  function hit(x: number, y: number): Element | null {
    let el = elementsAt(x, y).find((one) => one !== host) ?? null;
    for (let inner = el && shadowOf(el); inner; inner = el && shadowOf(el)) {
      const next = elementsAt(x, y, inner)[0];
      if (!next || next === el || next === host) break;
      el = next;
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

  const isPage = (el: Element): boolean => el === root(document) || el === document.body;

  function pick(from: Element, x: number, y: number): Element | null {
    const chain: Element[] = [];
    for (let el: Element | null = from; el && !isPage(el); el = outer(el)) chain.push(el);
    const things: Thing[] = [];
    const found = choose((i) => (chain[i] ? (things[i] ??= thingOf(chain[i])) : undefined));
    return found >= 0 ? chain[found]! : nearest(x, y);
  }

  /** 点在网页的空白上：`<body>` 里最近的有内容的一样。 */
  function nearest(x: number, y: number): Element | null {
    if (!document.body) return null;
    let [best, least]: [Element | null, number] = [null, Infinity];
    for (let kid = firstChild(document.body); kid; kid = nextSibling(kid)) {
      if (!isElement(kid) || !visible(kid)) continue;
      const box = boxOf(kid);
      const far = Math.hypot(Math.max(box.left - x, 0, x - box.right), Math.max(box.top - y, 0, y - box.bottom));
      if (far >= least || !thingOf(kid).full) continue;
      [best, least] = [kid, far];
    }
    return best;
  }

  /* ---- 量位置 ---- */

  function clipOf(el: Element): Clip {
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
    let tight = /^(?:block|list-item|flow-root)$/.test(css.display) && !boxed(css) && !shadowOf(el) && !matches(el, FULL);
    for (let kid = tight ? firstChild(el) : null; kid && tight; kid = nextSibling(kid)) if (isElement(kid)) tight = !matches(kid, FULL) && styles(kid).display === 'inline';
    return { by, fixed, tight };
  }

  function rectOf(el: Element, clip: Clip, boxes: Map<Element, DOMRect>): Rect | null {
    const box = boxOf(el);
    let [left, top, right, bottom] = [box.left, box.top, box.right, box.bottom];
    if (clip.tight && box.width > 0) {
      const words = wordsBox(el);
      if (words.width > 0) [left, right] = [Math.max(left, words.left - 2), Math.min(right, words.right + 2)];
    }
    for (const by of clip.by) {
      let edge = boxes.get(by);
      if (!edge) boxes.set(by, (edge = boxOf(by)));
      left = Math.max(left, edge.left);
      top = Math.max(top, edge.top);
      right = Math.min(right, edge.right);
      bottom = Math.min(bottom, edge.bottom);
    }
    return right > left && bottom > top && visible(el) ? { x: left, y: top, width: right - left, height: bottom - top } : null;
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

  const placesNow = (): Place[] => [...[...marks.values()].map((one) => one.place), ...follows.values(), ...(selected ? [selected] : []), ...(hovered ? [hovered] : [])];

  function watch(node: Node): void {
    if (!following || watched.has(node)) return;
    watched.add(node);
    watcher.observe(node, { subtree: true, childList: true, characterData: true, attributes: true });
    if (node !== document) for (const type of STIRS) listen(node, type, stir, { capture: true, passive: true });
  }

  /** 有没有要跟的变了：有就听着，没有就全停。 */
  function mind(): void {
    const any = marks.size > 0 || follows.size > 0 || selected !== null || pointing;
    if (any && !following) {
      following = true;
      finder.stale();
      watch(document);
      for (const type of STIRS) listen(window, type, stir, { capture: true, passive: true });
      listen(window, 'resize', stir, { passive: true });
    } else if (!any && following) {
      following = false;
      watcher.disconnect();
      for (const node of watched) if (node !== document) for (const type of STIRS) unlisten(node, type, stir, { capture: true });
      watched.clear();
      for (const type of STIRS) unlisten(window, type, stir, { capture: true });
      unlisten(window, 'resize', stir);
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
    for (const one of placesNow()) {
      if (one.at) {
        const sure = one.el && isConnected(one.el) && !one.at.trail && !one.at.copy; // 源文字里写着、只有一份的，认过就是它
        const el = sure ? one.el : finder.find(one.at);
        if (el !== one.el) [one.el, one.last] = [el, null];
      } else if (one.el && !isConnected(one.el)) one.el = null;
      one.clip = one.el && clipOf(one.el);
    }
  }

  function tick(): void {
    running = false;
    if (!following) return;
    if (unsettled && now() - resolvedAt >= RESOLVE) resolve();
    else if (rested) for (const one of placesNow()) one.clip = one.el && clipOf(one.el);
    rested = false;
    measure();
    if (unsettled || now() < activeUntil) {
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

  function measure(): void {
    const list = placesNow();
    const boxes = new Map<Element, DOMRect>();
    const [scrollX, scrollY] = [window.scrollX, window.scrollY];
    let moved = false;
    for (const one of list) {
      const rect = one.el && one.clip && isConnected(one.el) ? rectOf(one.el, one.clip, boxes) : null;
      if (rect?.x !== one.rect?.x || rect?.y !== one.rect?.y || rect?.width !== one.rect?.width || rect?.height !== one.rect?.height) moved = true;
      one.rect = rect;
      if (!rect) continue;
      // 网页滚了它没动，是粘在屏幕上的；跟着网页动，就还放回文档那一层。
      const scrolled = scrollX + scrollY;
      if (!one.last) one.screen = one.clip!.fixed;
      else if (one.last.scrolled !== scrolled) one.screen = Math.abs(rect.x - one.last.x) + Math.abs(rect.y - one.last.y) < 1;
      one.last = { x: rect.x, y: rect.y, scrolled };
    }
    if (moved) activeUntil = Math.max(activeUntil, now() + REST);
    cover(list);
    draw(list);
    tell();
  }

  /** 角上被别的东西（粘住的导航、盖上来的一层）挡着的标记不画。一帧看几个，轮着来。 */
  function cover(list: Place[]): void {
    const seen = list.filter((one) => one.mark && one.rect && one.rect.x + one.rect.width > 0 && one.rect.y + one.rect.height > 0 && one.rect.x < window.innerWidth && one.rect.y < window.innerHeight);
    for (let i = 0; i < Math.min(COVERS, seen.length); i += 1) {
      const one = seen[(turn += 1) % seen.length]!;
      const { x, y, width, height } = one.rect!;
      const [px, py] = [Math.min(x + width - Math.min(4, width / 2), window.innerWidth - 1), Math.max(0, y + Math.min(4, height / 2))];
      const over = hit(px, py);
      one.covered = over !== null && !related(over, one.el!);
    }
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
    const taken = new Map<string, number>();
    for (const one of nodes) {
      const { rect, node } = one;
      if (!node) continue;
      const layer = one.screen ? 'screen' : 'page';
      const { x, y, by } = from[layer];
      let next = '';
      if (rect && !one.mark) next = `translate(${round((rect.x - x) / by)}px,${round((rect.y - y) / by)}px)|${round(rect.width / by)}|${round(rect.height / by)}`;
      else if (rect && !one.covered) {
        const corner = `${Math.round(rect.x + rect.width)} ${Math.round(rect.y)}`;
        const nth = taken.get(corner) ?? 0;
        taken.set(corner, nth + 1);
        const right = Math.max(root(document)!.clientWidth, rect.x + rect.width); // 不伸到能滚的范围外面去
        const left = Math.min(rect.x + rect.width + OUT.x - (size * by) / 2, right - size * by);
        const top = Math.max(rect.y + OUT.y - (size * by) / 2 + nth * 30, layer === 'page' ? -window.scrollY : 0);
        const low = Math.max(window.innerHeight, rect.y + rect.height) - size * by;
        next = `translate(${round((left - x) / by)}px,${round((Math.min(top, low) - y) / by)}px)||`;
      }
      if (next !== one.drawn) {
        one.drawn = next;
        const [transform, width, height] = next.split('|');
        node.hidden = next === '';
        if (next) node.style.cssText = `transform:${transform};${width ? `width:${width}px;height:${height}px` : ''}`;
      }
      if (parentNode(node) !== layers[layer]) insertBefore(layers[layer], node, null);
    }
  }
  const markSize = (): number => (coarse.matches ? 44 : 24);
  const coarse = window.matchMedia('(pointer: coarse)');

  function tell(): void {
    const select = selected?.rect ? plain(selected.rect) : null;
    const places = [...follows].map(([id, { rect }]) => ({ id, rect: rect && plain(rect) }));
    const next = selected || places.length > 0 ? JSON.stringify([select, places]) : '';
    if (next === lastWhere) return;
    lastWhere = next;
    line.say({ kind: 'where', select, places });
  }

  function node(kind: string, tone?: string): HTMLElement {
    const el = part(kind, layers.page);
    el.hidden = true;
    if (tone !== undefined) setAttr(el, 'data-tone', tone);
    return el;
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
      one.node = node(mark.look, mark.tone);
      setAttr(one.node, 'data-id', mark.id);
      if (one.mark) {
        const dot = create('span');
        dot.className = 'dot';
        dot.textContent = mark.text ?? '';
        insertBefore(one.node, dot, null);
      }
      marks.set(mark.id, { place: one, mark, key });
    }
    for (const id of left) {
      drop(marks.get(id)!.place.node);
      marks.delete(id);
    }
    mind();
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
    if (selected) selected.node = node('ring selected');
    mind();
  }

  function hover(el: Element | null): void {
    if ((hovered?.el ?? null) === el) return;
    drop(hovered?.node);
    hovered = el && place(null);
    if (hovered) [hovered.el, hovered.node] = [el, node('ring hover')];
    mind();
  }

  function describe(el: Element): Described {
    return finder.describe(el, plain(rectOf(el, clipOf(el), new Map()) ?? boxOf(el)));
  }

  /* ---- 指一处 ---- */

  let pointing = false;
  /** 这一下的后半截（抬起、点击）还要拦。 */
  let swallow = false;
  let freeing = 0;
  let press: { id: number; x: number; y: number; el: Element } | null = null;
  let over: { x: number; y: number } | null = null;
  let crosshair: CSSStyleSheet | null = null;

  function point(on: boolean): void {
    if (pointing === on) return;
    pointing = on;
    press = null;
    if (on) {
      later(() => finder.copies(0), 0); // 先把编号数好，点下去不用等
      shield.hidden = !late;
      if (late) hang();
      crosshair ??= new Sheet();
      crosshair.replaceSync(POINTING);
      try {
        document.adoptedStyleSheets = [...document.adoptedStyleSheets, crosshair];
      } catch { /* 网页换过文档，光标不变也能指 */ }
    } else {
      document.adoptedStyleSheets = document.adoptedStyleSheets.filter((one) => one !== crosshair);
      hover(null);
    }
    mind();
  }

  function look(): void {
    if (!over) return;
    const { x, y } = over;
    over = null;
    if (!pointing) return;
    const from = hit(x, y);
    hover(from && pick(from, x, y));
  }

  function freed(): void {
    swallow = false;
    shield.hidden = !(pointing && late);
    if (!following) unhang();
  }

  function gesture(event: Event): void {
    if (!event.isTrusted) return;
    const { type } = event;
    const down = type === 'pointerdown';
    if (down) {
      cancelLater(freeing);
      swallow = pointing;
      if (!late) shield.hidden = true;
    }
    if (!pointing && !swallow) {
      if (event.target !== host) return;
      // 点在标记上：网页一点都不知道。
      apart(event);
      if (type === 'click') marked(event as MouseEvent);
      return;
    }
    if (!pointing && /move$/.test(type)) return;
    const pointer = event as PointerEvent;
    const pressed = down && pointer.isPrimary && pointer.button === 0 ? hit(pointer.clientX, pointer.clientY) : null;
    if (pressed && (pointer.pointerType !== 'mouse' || !onBar(pressed, pointer.clientX, pointer.clientY))) {
      press = { id: pointer.pointerId, x: pointer.clientX, y: pointer.clientY, el: pressed };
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
    }
    if (type === 'pointercancel' && press?.id === pointer.pointerId) press = null;
    apart(event);
    if (type === 'pointerup' && press?.id === pointer.pointerId) {
      const { x, y, el } = press;
      press = null;
      freeing = later(freed, pointer.pointerType === 'touch' ? 600 : 50); // 有的浏览器不再补点击
      if (Math.hypot(pointer.clientX - x, pointer.clientY - y) <= TAP) {
        const under = isConnected(el) ? el : hit(x, y); // 按着的时候网页重画了
        const found = under && pick(under, x, y);
        if (found) {
          const at = describe(found);
          point(false);
          line.say({ kind: 'pointed', at });
        }
      }
    }
    if (type === 'click') freed();
  }

  /** 网页收不到；浏览器自己那一下也不做，只有手指的按下和滑动留着，好滚。 */
  function apart(event: Event): void {
    halt(event);
    if (event.cancelable && !(swallow ? /^(?:touchstart|touchmove|pointer)/ : /^(?:touch|pointer)/).test(event.type)) hold(event); // 手指点标记时抬起那一下要留着，拦了就没有点击
  }

  function marked({ clientX, clientY }: MouseEvent): void {
    const under = new Set(elementsAt(clientX, clientY, shadow));
    for (const { place: one, mark } of [...marks.values()].reverse()) {
      if (one.mark && one.rect && under.has(one.node!)) return line.say({ kind: 'mark', id: mark.id, rect: plain(one.rect) });
    }
  }

  function key(event: Event): void {
    if (!event.isTrusted) return;
    const { key: name } = event as KeyboardEvent;
    if (pointing && name === 'Escape') {
      hold(event);
      halt(event);
      point(false);
      line.say({ kind: 'point-end' });
    }
  }

  /** 这几个一直挂着：网页的监听排在后面。 */
  function guard(): void {
    for (const type of GESTURES) listen(window, type, gesture, { capture: true, passive: type === 'touchstart' || type === 'touchmove' });
    listen(window, 'keydown', key, { capture: true });
  }
  guard();
  /** `document.open()` 重写过：网页的监听排到了前面，按下去它先听见。指的时候挡板一直支着，至少落不到它的东西上。 */
  let late = false;
  new Watcher(() => {
    late = true;
    // 监听全清了；同一个再挂一次不会变成两个。
    guard();
    if (hearing.scroll || hearing.words) attend();
    if (following) {
      for (const type of STIRS) listen(window, type, stir, { capture: true, passive: true });
      listen(window, 'resize', stir, { passive: true });
      finder.stale();
      unsettled = true;
      stir();
    }
  }).observe(document, { childList: true });

  /* ---- 滚动、选中的字：外面要了才听 ---- */

  const hearing = { scroll: false, words: false };
  let personUntil = -Infinity;
  let bar = false; // 拖着滚动条
  let scroller: Element | null = null;
  let scrollBy: 'person' | 'page' = 'page';
  let scrollSaid = false;
  let touched = -Infinity;
  let words = '';
  let wordsTimer = 0;

  function person(event: Event): void {
    if (!event.isTrusted) return;
    touched = now();
    const { type } = event;
    if (type === 'wheel' || type === 'touchmove') personUntil = touched + 150;
    else if (type === 'keydown' && /^(?:Page|Arrow|Home$|End$| $)/.test((event as KeyboardEvent).key)) personUntil = touched + 300;
    else if (type === 'pointerdown') bar = (event as PointerEvent).pointerType === 'mouse' && event.target instanceof Element && onBar(event.target, (event as PointerEvent).clientX, (event as PointerEvent).clientY);
    else if (type === 'pointerup' || type === 'pointercancel') bar = false;
  }

  const scrolling = (): Element => document.scrollingElement ?? root(document)!;
  function scrolled(event: Event): void {
    const el = event.target === document || !(event.target instanceof Element) ? scrolling() : event.target;
    // 主要滚的那一块：整个网页，或占了大半个画面的一层。
    if (el !== scrolling() && el.clientWidth * el.clientHeight < (window.innerWidth * window.innerHeight) / 2) return;
    const mine = bar || now() < personUntil;
    if (mine) personUntil = now() + 150; // 惯性还在滚
    [scroller, scrollBy] = [el, mine ? 'person' : 'page'];
    if (scrollSaid) return;
    scrollSaid = true;
    frame(sayScroll);
  }
  function sayScroll(): void {
    scrollSaid = false;
    if (!hearing.scroll) return;
    const el = scroller ?? scrolling();
    const [maxX, maxY] = [Math.max(0, el.scrollWidth - el.clientWidth), Math.max(0, el.scrollHeight - el.clientHeight)];
    line.say({ kind: 'scrolled', x: Math.min(Math.max(0, el.scrollLeft), maxX), y: Math.min(Math.max(0, el.scrollTop), maxY), maxX, maxY, by: scrollBy });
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
    const el = isPage(from) ? from : (pick(from, box.x, box.y) ?? from);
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
    const any = hearing.scroll || hearing.words;
    for (const type of PERSON) (any ? listen : unlisten)(window, type, person, { capture: true, passive: true });
    (hearing.scroll ? listen : unlisten)(window, 'scroll', scrolled, { capture: true, passive: true });
    (hearing.words ? listen : unlisten)(document, 'selectionchange', selecting);
  }

  /* ---- 滚过去 ---- */

  function reveal(at: Target, top = 0, bottom = 0): boolean {
    if (!following) finder.stale();
    const el = finder.find(at);
    if (!el || !visible(el)) return false;
    const room = { top, bottom: window.innerHeight - bottom };
    const clip = clipOf(el);
    const seen = (): Rect | null => rectOf(el, clip, new Map());
    const whole = boxOf(el);
    const now = seen();
    if (now && now.y >= room.top && now.y + now.height <= room.bottom && now.x >= 0 && now.x < window.innerWidth && now.height >= Math.min(whole.height, 40) - 1) return true;
    intoView(el, { block: 'center', inline: 'nearest', behavior: 'instant' });
    const box = boxOf(el);
    const space = room.bottom - room.top;
    const want = box.height < space ? room.top + (space - box.height) / 2 : room.top; // 太高的露出开头
    if (!clip.fixed) window.scrollBy({ top: box.top - want, left: 0, behavior: 'instant' });
    stir();
    return seen() !== null;
  }

  /* ---- 听外面的 ---- */

  function hear(message: InsideHears): void {
    switch (message.kind) {
      case 'point':
        return point(message.on);
      case 'marks':
        return setMarks(message.marks);
      case 'select':
        return setSelected(message.at);
      case 'follow':
        return setFollows(message.places);
      case 'reveal':
        return line.say({ kind: 'revealed', ok: reveal(message.at, message.top, message.bottom) });
      case 'patch': {
        if (!following) finder.stale();
        const ok = patcher.apply(message.changes);
        stir();
        return line.say({ kind: 'patched', id: message.id, ok });
      }
      case 'settle':
        return patcher.settle();
      case 'skin':
        skin.textContent = message.css;
        return stir();
      case 'listen':
        [hearing.scroll, hearing.words] = [message.scroll, message.words];
        attend();
        if (hearing.scroll) sayScroll();
        return undefined;
      default:
        return undefined;
    }
  }
  line.listen((message) => {
    if (typeof message === 'object' && message !== null) hear(message as InsideHears);
  });
  line.say({ kind: 'ready' });
}
