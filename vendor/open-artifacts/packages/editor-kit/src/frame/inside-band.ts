// 已修改（Coda Artifacts）：新增文件。指的时候拖着圈一片：用到才送进框里的一段。见 vendor/open-artifacts/CHANGES.md。
/**
 * 手的脚本每份网页都带、大小有上限，这一段在开始指的时候单独送（`inside.ts` 的 `add`）：拖出来的框、框到的每样描一圈、
 * 判哪几样在框里，拖着选几个字，和认这一点落在指着的哪一处（点下去、指针旁边的加减号都问它）。没送到、网页不许跑，就只能一处一处点。
 * 认是什么、量看得见的一圈用手里现成的（{@link BandHand}）。送进来时网页可能已经改写过浏览器的方法，出错就当没圈到，不让手停下。
 */
import { boxOf, cancelLater, drop, firstChild, gapAt, isElement, isText, later, matches, nextSibling, now, outer, root, setAttr, shadowOf, visible } from './inside-dom.ts';
import { TICK } from './inside-pins.ts';
import type { InsideSays, Mark, Rect } from './inside-talk.ts';
import type { Thing } from './inside-pick.ts';

interface Point { x: number; y: number }
type Edges = Map<Element, DOMRect>;

/** 手借给这一段用的几样。 */
export interface BandHand {
  /** 在屏幕那一层里添一样，顺手把挂点挂上。 */
  put(kind: string): HTMLElement;
  /** 看得见的那一圈：标题、段落按字的宽，被外面裁掉的不算。判在不在框里、拖着描的、松手以后描的，都是它。 */
  seen(el: Element, edges: Edges): Rect | undefined;
  thingOf(el: Element): Thing;
  prose(el: Element): boolean;
  /** 画着的几处。 */
  marks: ReadonlyMap<string, { mark: Mark; place: { el: Element | null; rect: Rect | null; spot: Rect | null | undefined; node: HTMLElement | null } }>;
  /** 这一点最里面的那一层；从它往外挑，点下去指的是哪一样。 */
  hit(x: number, y: number): Element | null;
  pick(from: Element, x: number, y: number): { el: Element; empty: boolean };
  /** 挡板：量字缝的时候先让开。 */
  shield: HTMLElement;
  say(message: InsideSays): void;
}

export interface Band {
  /** 多选的时候十字旁边多一个加号，停在指着的一处上面是减号：接在十字光标后面的样式。照鼠标最近一次问的 {@link own}。 */
  sign(): string;
  /**
   * 这一点落在画着圈的哪几处，点下去先去掉的在前（去掉了它，就轮到下一处）。圈会晚一拍才撤，所以都说，由外面认。多选时、按着 ⇧ 时才有。先认画着的蓝勾、空处的圆点（看得见多大认多大）；
   * 再从点中的那样往外找，几圈叠着的是最里头那一处，说几个字的只认那几行；手指在空处点偏了一点，也算点着勾和圆点。
   */
  own(x: number, y: number, touch?: boolean): string[];
  /** 指的时候按着 ⇧ 没有：外面的选中条要让开。变了才说；在打字的不算。 */
  shift(on: boolean): void;
  key(event: KeyboardEvent): void;
  /** 这一点正好在字缝边上，不是离得最近的字：从这里拖起来是选字，不是圈一片。回答那道字缝。 */
  onWords(x: number, y: number): Range | null;
  /** 从那道字缝选到这里；这里没有字就是 `false`。自己来选，不靠浏览器：放行按下那一下，网页里正在填的框会失去焦点，链接会被拖起来。 */
  sweep(from: Range, to: Point): boolean;
  stretch(from: Point, to: Point): void;
  clear(): void;
  /** 从 `x`、`y` 拖到这里松手了：框里是哪几样，离松手的地方最近的是第几样。 */
  caught(x: number, y: number, to: { clientX: number; clientY: number }): [at: Element[], near: number];
}

/** 手指在空处点偏了一点，离勾、圆点多近还算点着它。 */
const NEAR = 22;
/** 一条最多指几处：拆开以后比这还多，就不拆。 */
const MOST = 12;
/** 九成以上在框里，就算整个在里面：手没那么准。 */
const ENOUGH = 0.9;

/** 十字旁边一个蓝底的小圆，里面是加号、减号：两张图只差里面那几笔和认不出图时的样子。 */
const signed = (strokes: string, look: string): string => {
  const path = (d: string, color: string, width: number): string => `%3Cpath d=%22${d}%22 stroke=%22%23${color}%22 stroke-width=%22${width}%22/%3E`;
  const cross = 'M12 3v18M3 12h18';
  return `*{cursor:url("data:image/svg+xml,%3Csvg xmlns=%22http://www.w3.org/2000/svg%22 width=%2232%22 height=%2232%22%3E${path(cross, 'fff', 3.4)}${path(cross, '111', 1.4)}%3Ccircle cx=%2225.5%22 cy=%2221%22 r=%226%22 fill=%22%232563eb%22 stroke=%22%23fff%22/%3E${path(strokes, 'fff', 1.8)}%3C/svg%3E") 12 12,${look}!important}`;
};

const boxBetween = (a: Point, b: Point): Rect => ({ x: Math.min(a.x, b.x), y: Math.min(a.y, b.y), width: Math.abs(a.x - b.x), height: Math.abs(a.y - b.y) });
const away = ({ x, y }: Point, box: Rect): number => Math.hypot(Math.max(box.x - x, 0, x - box.x - box.width), Math.max(box.y - y, 0, y - box.y - box.height));

/** 看得见的孩子，影子根里的也算。从 `<body>` 数起，手自己的挂点不在里面。 */
function kids(el: Element): Element[] {
  const found: Element[] = [];
  for (let kid = firstChild(shadowOf(el) ?? el); kid; kid = nextSibling(kid)) if (isElement(kid) && visible(kid)) found.push(kid);
  return found;
}

export function band({ put, thingOf, prose, marks, hit, pick, shield, say, ...hand }: BandHand): Band {
  const seen = (el: Element, edges: Edges): Rect => hand.seen(el, edges) ?? boxOf(el);
  /** 拖出来的框；框到的每样描的一圈细线。 */
  let frame: HTMLElement | null = null;
  const framed: HTMLElement[] = [];
  /** 等着再描一回；什么时候可以描。 */
  let waiting = 0;
  let due = 0;
  const place = (el: HTMLElement, box: Rect, look: string): void => {
    setAttr(el, 'style', `position:fixed;left:${box.x}px;top:${box.y}px;width:${box.width}px;height:${box.height}px;box-sizing:border-box;pointer-events:none;${look}`);
  };
  /** 落在框里、最外面的那几样。只管排版、没有自己样子又装着两样以上的几层拆开，不然圈三张卡片会算成一整排。 */
  function within(box: Rect, edges: Edges): Element[] {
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
      const now = rough >= 1 || (rough > 0 && inside(seen(el, edges)) >= ENOUGH);
      known.set(el, now);
      return now;
    };
    const collect = (split: boolean): Element[] => {
      const found: Element[] = [];
      const walk = (el: Element): void => {
        const thing = thingOf(el);
        const whole = holds(el);
        const inner = thing.control || thing.art || prose(el) ? [] : kids(el);
        if (whole && thing.full && (!split || inner.length < 2 || thing.framed)) return void found.push(el);
        if (whole && (thing.control || thing.art)) return void found.push(el);
        for (const kid of inner) walk(kid);
      };
      for (const kid of kids(document.body ?? root(document)!)) walk(kid);
      return found;
    };
    const each = collect(true);
    return each.length <= MOST ? each : collect(false).slice(0, 200);
  }
  const wipe = (): void => {
    for (const one of framed.splice(0)) drop(one);
  };
  const clear = (): void => {
    if (waiting) cancelLater(waiting);
    waiting = due = 0;
    drop(frame);
    frame = null;
    wipe();
  };
  /** 描框到的每样。要把整页走一遍，几千行的表格一回就要几十毫秒：这回算了多久，至少隔两倍那么久再算下一回，好让框一直跟手。 */
  const outline = (box: Rect): void => {
    waiting = 0;
    const began = now();
    try {
      wipe();
      const edges: Edges = new Map();
      for (const el of within(box, edges)) {
        const at = seen(el, edges);
        framed.push(put('framed'));
        // 离开那样东西 3px，和松手以后的圈（`.ring`）贴着同一条线。
        place(framed.at(-1)!, { x: at.x - 4, y: at.y - 4, width: at.width + 8, height: at.height + 8 }, 'border:1px solid #2563eb;border-radius:4px');
      }
    } catch { /* 松手时再量 */ }
    due = now() + 2 * (now() - began);
  };
  let shifted = false;
  const shift = (on: boolean): void => {
    if (shifted !== on) say({ kind: 'shift', on: (shifted = on) });
  };
  /** 离这一点最近的字缝：挡板不算。 */
  const gap = ({ x, y }: Point): Range | null => {
    const { hidden } = shield;
    shield.hidden = true;
    const range = gapAt(x, y);
    shield.hidden = hidden;
    return range && isText(range.startContainer) ? range : null;
  };
  type One = typeof marks extends ReadonlyMap<string, infer V> ? V : never;
  /** 勾、圆点的中心离这一点多远；没画着是无穷远。没在多选的那几处没有勾。 */
  const off = (at: Point, { mark, place: { rect, spot } }: One): number => {
    const pin = mark.at.empty ? spot : mark.tone!.includes('multi') && rect && { x: rect.x + rect.width + TICK.x, y: rect.y + TICK.y };
    return pin ? Math.hypot(pin.x - at.x, pin.y - at.y) : Infinity;
  };
  const find = (at: Point, not: string[], touch?: boolean): One | null => {
    const all = [...marks.values()].filter(({ mark: { id, tone = '' } }) => !not.includes(id) && (tone.includes('multi') || (shifted && tone.includes('held'))));
    if (all.length === 0) return null;
    const pin = all.reduce((a, b) => (off(at, b) < off(at, a) ? b : a));
    if (off(at, pin) <= TICK.r) return pin;
    const from = hit(at.x, at.y);
    const to = from && pick(from, at.x, at.y);
    for (let up = from; up; up = outer(up)) {
      let whole: One | null = null;
      for (const one of all) {
        const { el, rect, node } = one.place;
        if (el !== up || !rect || one.mark.at.empty) continue;
        const rows = [...node?.children ?? []]; // 说几个字的，一行一个（inside-few.ts）
        if (rows.some((row) => away(at, boxOf(row)) === 0)) return one;
        if (rows.length === 0 && (away(at, rect) === 0 || (to!.el === up && !to!.empty))) whole = one;
      }
      if (whole) return whole;
    }
    return touch && (!to || to.empty) && off(at, pin) <= NEAR ? pin : null;
  };
  /** 鼠标停着的是哪一处。 */
  let under: string | undefined;
  return {
    sign: () => (under && marks.has(under) ? signed('M22 21h7', 'default') : signed('M22 21h7M25.5 17.5v7', 'copy')),
    own(x, y, touch) {
      const found: string[] = [];
      try {
        for (let one; (one = find({ x, y }, found, touch)); ) found.push(one.mark.id);
      } catch { /* 认不出就当是没指过的 */ }
      if (!touch) under = found[0];
      return found;
    },
    sweep(from, to) {
      const end = gap(to);
      if (end) document.getSelection()?.setBaseAndExtent(from.startContainer, from.startOffset, end.startContainer, end.startOffset);
      return end !== null;
    },
    shift,
    key(event) {
      const at = event.composedPath()[0] as HTMLElement;
      shift(event.shiftKey && !(isElement(at) && (matches(at, 'input,textarea,select') || at.isContentEditable)));
    },
    clear,
    onWords(x, y) {
      const from = gap({ x, y });
      if (!from) return null;
      const [node, at] = [from.startContainer as Text, from.startOffset];
      const about = from.cloneRange();
      about.setStart(node, Math.max(0, at - 1));
      about.setEnd(node, Math.min(node.length, at + 1));
      return [...about.getClientRects()].some((box) => away({ x, y }, box) <= 2) ? from : null;
    },
    stretch(from, to) {
      // 在这里出错会让手整个停下：画不出就不画。
      try {
        const box = boxBetween(from, to);
        place((frame ??= put('band')), box, 'border:1px dashed #2563eb;background:rgba(37,99,235,.07)');
        if (waiting) cancelLater(waiting);
        waiting = 0;
        const left = due - now();
        // 还没到时候：先留着上一回描的；手停下了，到时候照最后的框补描。
        if (left <= 0) outline(box);
        else waiting = later(() => outline(box), left);
      } catch { /* 松手时再量 */ }
    },
    caught(x, y, { clientX, clientY }) {
      clear();
      try {
        const edges: Edges = new Map();
        const at = within(boxBetween({ x, y }, { x: clientX, y: clientY }), edges);
        const far = at.map((el) => away({ x: clientX, y: clientY }, seen(el, edges)));
        return [at, Math.max(0, far.indexOf(Math.min(...far)))];
      } catch {
        return [[], 0];
      }
    },
  };
}
