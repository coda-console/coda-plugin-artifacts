// 已修改（Coda Artifacts）：新增文件。指的时候拖着圈一片：用到才送进框里的一段。见 vendor/open-artifacts/CHANGES.md。
/**
 * 手的脚本每份网页都带、大小有上限，这一段在开始指的时候单独送（`inside.ts` 的 `add`）：拖出来的框、框到的每样描一圈、
 * 判哪几样在框里，和多选时指针旁边的加减号。没送到、网页不许跑，就只能一处一处点。
 * 认是什么、量看得见的一圈用手里现成的（{@link BandHand}）。送进来时网页可能已经改写过浏览器的方法，出错就当没圈到，不让手停下。
 */
import { boxOf, cancelLater, drop, firstChild, isElement, later, matches, nextSibling, now, root, setAttr, shadowOf, visible } from './inside-dom.ts';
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
  marks: ReadonlyMap<string, { mark: Mark; place: { el: Element | null; spot: Rect | null | undefined } }>;
  say(message: InsideSays): void;
}

export interface Band {
  /** 多选的时候十字旁边多一个加号，停在选了的上面是减号：接在十字光标后面的样式。`dotted`：正停在一处空处的圆点上。 */
  sign(dotted: boolean, over: Element | null | undefined): string;
  /** 多选着的几处空处，这一点在哪一处的圆点上。 */
  dotAt(x: number, y: number, touch?: boolean): Mark | null;
  /** 指的时候按着 ⇧ 没有：外面的选中条要让开。变了才说；在打字的不算。 */
  shift(on: boolean): void;
  key(event: KeyboardEvent): void;
  /** 这一点正好在字缝边上，不是离得最近的字：从这里拖起来是选字，不是圈一片。回答那道字缝。 */
  onWords(gap: Range | null, x: number, y: number): Range | null;
  stretch(from: Point, to: Point): void;
  clear(): void;
  /** 从 `x`、`y` 拖到这里松手了：框里是哪几样，离松手的地方最近的是第几样。 */
  caught(x: number, y: number, to: { clientX: number; clientY: number }): [at: Element[], near: number];
}

/** 空处的圆点多大一圈算点着它：半径，像素；手指的大一些。 */
const [DOT, DOT_TOUCH] = [12, 22];
/** 一条最多指几处：拆开以后比这还多，就不拆。 */
const MOST = 12;
/** 九成以上在框里，就算整个在里面：手没那么准。 */
const ENOUGH = 0.9;

const SIGNS = {
  plus: '*{cursor:url("data:image/svg+xml,%3Csvg xmlns=%22http://www.w3.org/2000/svg%22 width=%2232%22 height=%2232%22%3E%3Cpath d=%22M12 3v18M3 12h18%22 stroke=%22%23fff%22 stroke-width=%223.4%22/%3E%3Cpath d=%22M12 3v18M3 12h18%22 stroke=%22%23111%22 stroke-width=%221.4%22/%3E%3Ccircle cx=%2225.5%22 cy=%2221%22 r=%226%22 fill=%22%232563eb%22 stroke=%22%23fff%22/%3E%3Cpath d=%22M22 21h7M25.5 17.5v7%22 stroke=%22%23fff%22 stroke-width=%221.8%22/%3E%3C/svg%3E") 12 12,copy!important}',
  minus: '*{cursor:url("data:image/svg+xml,%3Csvg xmlns=%22http://www.w3.org/2000/svg%22 width=%2232%22 height=%2232%22%3E%3Cpath d=%22M12 3v18M3 12h18%22 stroke=%22%23fff%22 stroke-width=%223.4%22/%3E%3Cpath d=%22M12 3v18M3 12h18%22 stroke=%22%23111%22 stroke-width=%221.4%22/%3E%3Ccircle cx=%2225.5%22 cy=%2221%22 r=%226%22 fill=%22%232563eb%22 stroke=%22%23fff%22/%3E%3Cpath d=%22M22 21h7%22 stroke=%22%23fff%22 stroke-width=%221.8%22/%3E%3C/svg%3E") 12 12,default!important}',
};

const boxBetween = (a: Point, b: Point): Rect => ({ x: Math.min(a.x, b.x), y: Math.min(a.y, b.y), width: Math.abs(a.x - b.x), height: Math.abs(a.y - b.y) });
const away = ({ x, y }: Point, box: Rect): number => Math.hypot(Math.max(box.x - x, 0, x - box.x - box.width), Math.max(box.y - y, 0, y - box.y - box.height));

/** 看得见的孩子，影子根里的也算。从 `<body>` 数起，手自己的挂点不在里面。 */
function kids(el: Element): Element[] {
  const found: Element[] = [];
  for (let kid = firstChild(shadowOf(el) ?? el); kid; kid = nextSibling(kid)) if (isElement(kid) && visible(kid)) found.push(kid);
  return found;
}

export function band({ put, thingOf, prose, marks, say, ...hand }: BandHand): Band {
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
  const several = () => [...marks.values()].filter(({ mark }) => mark.tone?.includes('multi'));
  return {
    sign: (dotted, over) => SIGNS[dotted || (over && several().some(({ mark, place }) => !mark.at.empty && place.el === over)) ? 'minus' : 'plus'],
    dotAt: (x, y, touch) => several().findLast(({ mark, place: { spot } }) => mark.at.empty && spot && Math.hypot(spot.x - x, spot.y - y) <= (touch ? DOT_TOUCH : DOT))?.mark ?? null,
    shift,
    key(event) {
      const at = event.composedPath()[0] as HTMLElement;
      shift(event.shiftKey && !(isElement(at) && (matches(at, 'input,textarea,select') || at.isContentEditable)));
    },
    clear,
    onWords(gap, x, y) {
      if (!gap) return null;
      const [node, at] = [gap.startContainer as Text, gap.startOffset];
      const about = gap.cloneRange();
      about.setStart(node, Math.max(0, at - 1));
      about.setEnd(node, Math.min(node.length, at + 1));
      return [...about.getClientRects()].some((box) => away({ x, y }, box) <= 2) ? gap : null;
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
