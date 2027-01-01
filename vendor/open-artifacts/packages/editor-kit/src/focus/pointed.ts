// 已修改（Coda Artifacts）：新增文件。见 vendor/open-artifacts/CHANGES.md。
/**
 * 把助手指着的几处画出来，和格式无关：圈（或由编辑器自己标字）、贴着的一小句、看不见的那几处在哪边、点别处和 Esc 收掉。
 * 编辑器只交一份 {@link PointSurface}：每一处画在哪、怎么过去、什么时候别画。
 *
 * - 只画，不抢焦点、不挪画面（人看见它的点、为它换过来的那一次例外：看不见就带过去）；那一小句按不到，点得到的只有边上那一条。
 * - 助手写的那句只当文字放进去（`textContent`）。
 * - 画面动了调 `moved()`：圈和那句当场跟着，摆在哪边下一帧再定。
 */
import type { FocusCapability, PointedSpot } from '@openartifactsai/runtime';
import type { Rect } from '../chrome/index.ts';
import { edgeAt, isSeen, RING_GAP, sayAt, sideOf, type SayPlace, type Side } from './place.ts';
import { POINTED_CSS } from './styles.ts';

/** `bare`: the editor has marked it itself ({@link PointSurface.paint}), so no ring round it. */
type Spotted = Rect & { out?: Side; bare?: boolean };

export interface PointSurface {
  /** 露着内容的那一块：滚的是它，或白板的画布。四边被外框压住多少从它的 `--ca-covered-*` 读。 */
  frame(): HTMLElement;
  /**
   * 放在哪个元素里。`near`：圈和那一小句，`edge`：边上那几条。`edge` 是盖着内容的一整块；两样给同一个的，内容动了由 `moved()` 跟着挪；
   * `near` 另给一个的，那一个自己跟着内容滚（从内容左上角起、高是 0 的一条）。
   */
  layer(): { near: HTMLElement; edge: HTMLElement };
  /** 第 `n` 处现在画在哪（页面坐标，滚出去的也说）；认不出、没画出来回答 `null`。在内容自己的滚动框里滚出去的，`out` 说往哪边滚。 */
  box(spot: PointedSpot, n: number): Spotted | null;
  /** 编辑器自己标的在这里标（给字加底色、在框里画）；`null` 收起。指着的换了、收了才叫。哪一处不画圈，看它的 {@link box} 带不带 `bare`。 */
  paint?(spots: readonly PointedSpot[] | null): void;
  /** 那一段末尾空着的地方，从哪里起、有多宽多高；没有回答 `null`。 */
  tail?(spot: PointedSpot, n: number): Rect | null;
  /** 正打字的那一行或那一格：那句话别压住它。 */
  typing?(): Rect | null;
  /** 带人去那一处。 */
  go(spot: PointedSpot, n: number): void;
  /** 上下是一行行的字（文档）：看不见的只分上下，那句话先往下贴。 */
  vertical?: boolean;
  /** 现在别画：看着旧版本、正套着面板的效果。变了要叫 `moved()`。 */
  hidden(): boolean;
  /** 位置要去别处问的（网页在框里）：这几处都问回来了没有，认不出的也算问回来。没问回来不说画上了，问回来了叫 `moved()`。不给就是当场就有。 */
  ready?(): boolean;
}

export interface Pointed {
  /** 画面动了（滚、缩放、内容变了、开始打字）。可以每帧调。 */
  moved(): void;
  /** 点了一下内容，页面坐标：不在指着的那几样上就收掉。内容在另一个框里、这里听不见的，由编辑器转告；`away`：按下时手机的四角正藏着（`cornersAway`）；`id`：按下时指着的是哪一处（没有是 null），换了就不收。 */
  tap(x: number, y: number, away?: boolean, id?: string | null): void;
  /** Esc 轮到它了：收掉，回答有没有。一处都认不出、画面上什么也没有的不收，回答没有。 */
  dismiss(): boolean;
  stop(): void;
}

const ARROW: Record<Side, string> = { up: '↑', down: '↓', left: '←', right: '→' };
const WHERE: Record<Side, string> = { up: '上面', down: '下面', left: '左边', right: '右边' };
/** 按下到抬起挪了不到这么多像素、没按太久，算点一下。 */
const TAP = 6;
const LONG_MS = 500;
const SETTLE_MS = 250;
/** 点一下以后，外框这么久之内会把四角放出来。 */
const FREED_MS = 60;
/** 放在段末空处时离字多远。 */
const TAIL_GAP = 8;

/** 边上那一条写什么。`say` 只在那几处全看不见时有；`total` 是一共几处。 */
export function edgeWords(side: Side, count: number, { say, from, total, all }: { say: string | null; from: string | null; total: number; all: boolean }): string {
  const words = !all ? `还有 ${count} 处` : `${from === null ? '' : `「${from}」`}${say ?? `助手指的在${WHERE[side]}`}${total > 1 ? `（共 ${total} 处）` : ''}`;
  return side === 'right' ? `${words} →` : `${ARROW[side]} ${words}`;
}

export const rectOf = (node: Element): Rect => {
  const { left, top, width, height } = node.getBoundingClientRect();
  return { x: left, y: top, w: width, h: height };
};

/** 手机上四角正藏着。 */
export const cornersAway = (): boolean => document.querySelector('.ca-chrome.cc-away') !== null;
/** 外框的这一样让开了（Mac 整套收着，手机划过以后藏着）：只是淡出，还占着原来的大小，底下已经露出来了。 */
const isAway = (node: Element): boolean => node.matches('.cc-tucked, .cc-away > *') && getComputedStyle(node).pointerEvents === 'none';
/** 外框在这一边的几样是不是都让开了。没有摆着的不算让开。 */
const freed = (parts: string): boolean => {
  const there = [...document.querySelectorAll(parts)].filter((node) => node.getClientRects().length > 0);
  return there.length > 0 && there.every(isAway);
};

/**
 * 露着、没被外框和键盘压住的那一块。外框让开时不改 `--ca-covered-*`（内容才不会跟着挪），这里自己扣掉：
 * 让开的那一边只剩屏幕圆角、刘海那一截（`edge` 的内边距）。
 */
export function clearOf(frame: HTMLElement, edge: HTMLElement): Rect {
  const box = rectOf(frame);
  const style = getComputedStyle(frame);
  const inset = getComputedStyle(edge);
  const free = { top: freed('.ca-chrome > .cc-tl, .ca-chrome > .cc-tr'), bottom: freed('.ca-chrome > .cc-bar, .ca-chrome > .cc-plus') };
  const covered = (side: 'top' | 'right' | 'bottom' | 'left'): number => {
    const by = parseFloat(style.getPropertyValue(`--ca-covered-${side}`)) || 0;
    if (side === 'top' && free.top) return Math.min(by, parseFloat(inset.paddingTop) || 0);
    if (side === 'bottom' && free.bottom) return Math.min(by, parseFloat(inset.paddingBottom) || 0);
    return by;
  };
  const seen = window.visualViewport ? window.visualViewport.offsetTop + window.visualViewport.height : window.innerHeight;
  const [x, y] = [box.x + covered('left'), box.y + covered('top')];
  return { x, y, w: box.x + box.w - covered('right') - x, h: Math.min(box.y + box.h, seen) - covered('bottom') - y };
}

/** 批注气泡画在这几层的影子树里。 */
const CARDS = '[data-comment-layer], [data-comments-layer], [data-md-cards]';
/** 浮着的每一样：外框的四角、贴身条、卡片、底边、提示，和批注的气泡、标记。让开了的不算；细条连鼠标移上去长出来的「展开」那一颗一起算。 */
export const floats = (): Rect[] =>
  [...[...document.querySelectorAll('.ca-chrome > :not(style), .ca-chrome > .cc-strip > .cc-strip-pill')].filter((node) => !isAway(node)), ...[...document.querySelectorAll(CARDS)].flatMap((host) => [...(host.shadowRoot?.querySelectorAll('[data-comment-card], [data-comment-pin]') ?? [])])]
    .map(rectOf).filter(({ w, h }) => w > 1 && h > 1);

/**
 * 画面上助手写的那句话是一颗按钮：点它回一句。这里只喊一声 `ca-reply-mark`，批注那边接着（`collab/comments.ts`）。
 * `what`：这时点到的是哪一句、回话落在哪。
 */
export function sayButton(className: string, what: () => { id: string; session: string; say: string | null; spot: PointedSpot | undefined }): HTMLButtonElement {
  const button = Object.assign(document.createElement('button'), { type: 'button' as const, className, title: '回一句' });
  button.setAttribute('aria-live', 'polite');
  // 不抢焦点：正打着字、键盘开着都不动。
  button.addEventListener('mousedown', (event) => event.preventDefault());
  button.addEventListener('click', (event) => {
    // 不往外冒：正文那边把点在它身上的当成「点了别处」，会把刚起的草稿收掉。
    event.stopPropagation();
    const { id, session, say, spot } = what();
    if (spot) document.dispatchEvent(new CustomEvent('ca-reply-mark', { detail: { mark: { id, session, ...(say === null ? {} : { say }) }, spot } }));
  });
  return button;
}

export function createPointed(focus: FocusCapability, surface: PointSurface): Pointed {
  const style = document.createElement('style');
  style.textContent = POINTED_CSS;
  document.head.append(style);
  /** 圈和那句话；边上那几条总在盖着内容的一整块里。 */
  const near = document.createElement('div');
  const edge = document.createElement('div');
  edge.className = 'ca-pointed ca-point-edges';
  for (const node of [near, edge]) node.dataset['caPointed'] = '';
  const say = sayButton('ca-point-say', () => ({ id: point!.id, session: point!.session, say: point!.say, spot: point!.spots[held?.n ?? 0] }));
  // 气泡出来了，那句话让开它。
  say.addEventListener('click', () => later());
  let point: ReturnType<FocusCapability['point']> = null;
  let drawn = false; // 该画着没有：一处都认不出时也是真，等位置出来
  let bring = false; // 人是为它换过来的，还没带到
  let told: string | null = null; // 说过画上了的那一处
  let loose = false; // 圈和那句话自己跟着内容滚
  let rings: HTMLElement[] = [];
  let chips = new Map<Side, HTMLButtonElement>();
  let frame = 0;
  let settle: ReturnType<typeof setTimeout> | undefined;
  let stood: ReturnType<typeof setTimeout> | undefined; // 一直画着，数到时候就说画上了
  /** 那句话贴着的是第几处、离它多远：画面一动先照这个跟着。 */
  let held: { n: number; dx: number; dy: number } | null = null;
  /** 点了带过去以后停在哪（第几处 → 高度）。带过去已经尽了力：还落在外框占的那一条里是滚到头了，在画面上就算到了。 */
  const landed = new Map<number, number>();

  const put = (node: HTMLElement, { x, y }: SayPlace, origin: Rect): void => {
    const next = `translate(${Math.round(x - origin.x)}px, ${Math.round(y - origin.y)}px)`;
    if (node.style.transform !== next) node.style.transform = next;
  };
  const boxes = (): (Spotted | null)[] => point!.spots.map((spot, n) => surface.box(spot, n));
  /** 画面上真有它：圈、那句话，或边上那一条。 */
  const lit = (): boolean => drawn && point !== null && boxes().some((box) => box !== null);
  const follow = (all: readonly (Spotted | null)[], origin: Rect): void => {
    rings.forEach((ring, n) => {
      const box = all[n];
      ring.hidden = !box || box.bare === true;
      if (!box) return;
      put(ring, { x: box.x - RING_GAP, y: box.y - RING_GAP }, origin);
      ring.style.width = `${Math.round(box.w + 2 * RING_GAP)}px`;
      ring.style.height = `${Math.round(box.h + 2 * RING_GAP)}px`;
    });
    const box = held && all[held.n];
    if (held && box) put(say, { x: box.x + held.dx, y: box.y + held.dy }, origin);
  };

  const unstood = (): void => {
    clearTimeout(stood);
    stood = undefined;
  };
  const erase = (): void => {
    cancelAnimationFrame(frame);
    clearTimeout(settle);
    unstood();
    frame = 0;
    if (!drawn) return;
    drawn = false;
    held = null;
    landed.clear();
    if (told !== null) focus.drew?.((told = null));
    surface.paint?.(null);
    near.remove();
    edge.remove();
    rings = [];
    chips = new Map();
    near.replaceChildren();
    edge.replaceChildren();
    watchChrome.disconnect();
    sizes.disconnect();
  };

  /** 摆一遍：先跟上位置，再定那句话贴哪边、看不见的说在哪边。 */
  const place = (): void => {
    frame = 0;
    if (!point || !drawn) return;
    const host = surface.layer();
    loose = host.near !== host.edge;
    if (near.parentElement !== host.near) host.near.append(near);
    if (edge.parentElement !== host.edge) host.edge.append(edge);
    near.className = loose ? 'ca-pointed ca-loose' : 'ca-pointed';
    const all = boxes();
    const clear = clearOf(surface.frame(), edge);
    const origin = rectOf(near);
    const screen = rectOf(surface.frame());
    const seen = all.map((box, n) => box !== null && !box.out && (isSeen(box, clear) || (landed.get(n) === Math.round(box.y) && isSeen(box, screen))));
    const first = seen.indexOf(true);
    const there = all.findIndex((box) => box !== null);
    if (bring && there >= 0) {
      bring = false;
      if (first < 0) surface.go(point.spots[there]!, there);
    }
    const typing = surface.typing?.() ?? null;
    const avoid = [...floats(), ...[...document.querySelectorAll('[data-ca-working] .ca-work-say')].map(rectOf).filter(({ w }) => w > 1), ...(typing ? [typing] : [])];
    const words = point.say ?? (point.from === null ? null : '指着这里');

    const box = all[first];
    say.hidden = !box || words === null;
    held = null;
    if (box && words !== null) {
      const { width: w, height: h } = say.getBoundingClientRect();
      const tail = surface.tail?.(point.spots[first]!, first);
      const at = sayAt({
        box, size: { w, h }, clear, avoid,
        others: all.filter((one, n): one is Rect => one !== null && n !== first && seen[n]!),
        tail: tail && tail.w >= w + TAIL_GAP ? { x: tail.x + TAIL_GAP, y: tail.y + (tail.h - h) / 2 } : null,
        below: surface.vertical,
      });
      held = { n: first, dx: at.x - box.x, dy: at.y - box.y };
    }
    follow(all, origin);

    // 看不见的那几处各在哪边。
    const away = new Map<Side, { n: number; box: Spotted }[]>();
    all.forEach((one, n) => {
      if (!one || seen[n]) return;
      const side = one.out ?? sideOf(one, clear, surface.vertical);
      away.set(side, [...(away.get(side) ?? []), { n, box: one }]);
    });
    const home = first < 0 ? [...away].find(([, list]) => list.some(({ n }) => n === all.findIndex((one) => one !== null)))?.[0] : undefined;
    for (const [side, chip] of chips) {
      if (away.has(side)) continue;
      chip.remove();
      chips.delete(side);
    }
    const ground = rectOf(edge);
    for (const [side, list] of away) {
      let chip = chips.get(side);
      if (!chip) {
        chip = document.createElement('button');
        chip.type = 'button';
        chip.className = 'ca-point-say ca-point-edge';
        chip.dataset['side'] = side;
        // 不抢焦点：正打着字、键盘开着都不动。
        chip.addEventListener('mousedown', (event) => event.preventDefault());
        edge.append(chip);
        chips.set(side, chip);
      }
      const spread = (one: Rect): number => (side === 'up' ? -one.y - one.h : side === 'down' ? one.y : side === 'left' ? -one.x - one.w : one.x);
      const nearest = list.reduce((best, one) => (spread(one.box) < spread(best.box) ? one : best));
      const next = edgeWords(side, list.length, { say: point.say, from: point.from, total: all.filter((one) => one !== null).length, all: side === home });
      if (chip.textContent !== next) chip.textContent = next;
      const spots = point.spots;
      chip.onclick = () => {
        surface.go(spots[nearest.n]!, nearest.n);
        setTimeout(() => (landed.set(nearest.n, Math.round(surface.box(spots[nearest.n]!, nearest.n)?.y ?? NaN)), later()), SETTLE_MS);
      };
      const { width: w, height: h } = chip.getBoundingClientRect();
      put(chip, edgeAt({ side, size: { w, h }, clear, avoid, at: { x: nearest.box.x + nearest.box.w / 2, y: nearest.box.y + nearest.box.h / 2 } }), ground);
    }
    // 画上了：看不见的写在边上了，认不出的没有更多可画。人看没看过由宿主照这一句定。
    // 一直画着满一会儿才说：人正换走时效果先收，圈会闪一下，那不算。画面一直在动也照数，所以不跟 `settle` 用一个。
    if (told === point.id) return;
    if (surface.ready?.() === false) unstood();
    else stood ??= setTimeout(() => {
      stood = undefined;
      if (point && drawn && !surface.hidden() && surface.ready?.() !== false) focus.drew?.((told = point.id));
    }, SETTLE_MS);
  };
  const later = (): void => {
    if (!drawn) return;
    frame ||= requestAnimationFrame(place);
    // 气泡、滑进来的条要过一会儿才停稳：停下来再摆一遍。
    clearTimeout(settle);
    settle = setTimeout(place, SETTLE_MS);
  };
  /** 贴身条、卡片出来或挪了：那句话让开。只在画着的时候看。 */
  const watchChrome = new MutationObserver(later);
  const sizes = new ResizeObserver(later);

  const draw = (): void => {
    const next = focus.point();
    if (next === null || surface.hidden()) {
      point = next;
      return erase();
    }
    const same = drawn && point?.id === next.id && JSON.stringify(point) === JSON.stringify(next);
    bring = (bring && point?.id === next.id) || focus.brought?.(next.id) === true;
    point = next;
    if (same) return later();
    erase();
    drawn = true;
    const from = document.createElement('span');
    from.className = 'ca-point-from';
    if (next.from !== null) from.textContent = `「${next.from}」`;
    const text = document.createElement('span');
    text.textContent = next.say ?? (next.from === null ? '' : '指着这里');
    say.replaceChildren(...(next.from === null ? [] : [from]), text);
    // 读屏要念出是谁：自己这个会话指的画面上不写名字。
    say.setAttribute('aria-label', `${next.from ?? '助手'}：${text.textContent}`);
    surface.paint?.(next.spots);
    rings = next.spots.map(() => {
      const ring = document.createElement('div');
      ring.className = 'ca-point-ring';
      ring.setAttribute('aria-hidden', 'true');
      return ring;
    });
    near.append(...rings, say);
    const chrome = document.querySelector('.ca-chrome');
    if (chrome) watchChrome.observe(chrome, { childList: true, subtree: true, attributes: true, attributeFilter: ['style', 'hidden', 'class'] });
    sizes.observe(surface.frame());
    place();
  };

  const dismiss = (): boolean => {
    if (!lit()) return false;
    focus.clear(point!.id);
    return true;
  };

  // 点别处收掉。拖、滚、长按不算；点在指着的那几样上也不算；手机上藏着四角时，把它们放出来的那一下也不算。
  /** `point`：按下时亮着、能收的那一处。抬手前、等着收的时候换了一处，什么都不收。 */
  let press: { x: number; y: number; at: number; id: number; away: boolean; point: string } | null = null;
  const down = (event: PointerEvent): void => {
    const target = event.target;
    press = lit() && event.isPrimary && target instanceof Element && surface.frame().contains(target) && !target.closest(`.ca-chrome, [data-ca-pointed] button, [data-ca-working] button, ${CARDS}`)
      ? { x: event.clientX, y: event.clientY, at: event.timeStamp, id: event.pointerId, away: cornersAway(), point: point!.id } : null;
  };
  const up = (event: PointerEvent): void => {
    const from = press;
    press = null;
    if (!from || !drawn || event.pointerId !== from.id || event.type !== 'pointerup' || event.timeStamp - from.at > LONG_MS) return;
    if (Math.hypot(event.clientX - from.x, event.clientY - from.y) > TAP) return;
    tap(event.clientX, event.clientY, from.away, from.point);
  };
  const tap = (x: number, y: number, away = false, id: string | null | undefined = point?.id): void => {
    if (!drawn) return;
    const on = boxes().some((box) => box && !box.out && x >= box.x - RING_GAP && x <= box.x + box.w + RING_GAP && y >= box.y - RING_GAP && y <= box.y + box.h + RING_GAP);
    if (on || point?.id !== id) return;
    if (!away) return void dismiss();
    // 点到的是不是空处外框要等手指抬起才认得：过一会儿四角还藏着，就是点了别的东西。
    setTimeout(() => {
      if (point?.id === id && cornersAway()) dismiss();
    }, FREED_MS);
  };
  document.addEventListener('pointerdown', down, true);
  for (const type of ['pointerup', 'pointercancel'] as const) document.addEventListener(type, up, true);
  window.visualViewport?.addEventListener('resize', later);
  const off = focus.onChange(draw);
  draw();

  return {
    moved() {
      if (!point) return;
      if (surface.hidden() === drawn) return draw();
      if (!drawn) return;
      if (!loose) follow(boxes(), rectOf(near));
      later();
    },
    tap,
    dismiss,
    stop() {
      off();
      erase();
      point = null;
      style.remove();
      document.removeEventListener('pointerdown', down, true);
      for (const type of ['pointerup', 'pointercancel'] as const) document.removeEventListener(type, up, true);
      window.visualViewport?.removeEventListener('resize', later);
    },
  };
}
