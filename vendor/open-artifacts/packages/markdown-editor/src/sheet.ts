// 已修改（Coda Artifacts）：新增文件。见 vendor/open-artifacts/CHANGES.md。
/**
 * 正文的两种画法（编辑、预览）各回答同样几件事：一段字画在哪、滚到哪、现在读到哪、选中了哪段。批注和来回切换只认这些，不管底下是什么。
 * 位置都是源码里的下标，屏幕上的都是视口坐标（像素）。
 */
import { StateEffect, StateField, type ChangeDesc, type Extension } from '@codemirror/state';
import { Decoration, EditorView, type DecorationSet } from '@codemirror/view';
import type { TextRange } from '@openartifactsai/runtime';
import { rangesOf, sameRange } from './tracker.ts';
import { placesOf } from './find.ts';

export interface Box {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

export interface Sheet {
  /** 滚的是它。 */
  readonly scroller: HTMLElement;
  /** 跟着正文一起滚的一层，从正文的左上角算；标记挂在这里。 */
  readonly rail: HTMLElement;
  /** 一段字的四边（视口坐标）；滚出去的也说，可能是估的。没画出来回答 `null`。 */
  box(range: TextRange): Box | null;
  /** 读到哪了：最上面露着的那一行（源码的行号从 1 起，小数是这一行里读过的部分）。在最顶上回答 1。 */
  reading(): number;
  /** 滚到那里。 */
  read(line: number): void;
  /** 滚到第 `at` 个字那一处的顶在屏幕上 `y` 那么高（视口坐标）。 */
  put(at: number, y: number): void;
  /** 屏幕上这一点是源码的哪里：编辑里是那一行，预览里是画出来的那一块的开头。不在正文上回答 `null`。 */
  under(x: number, y: number): TextRange | null;
  /** 屏幕上这一点落在哪一整样：编辑里是那一行（记号不算），预览里是一段、列表的一项、表格的一格、一张图。不在正文上回答 `null`。 */
  piece(x: number, y: number): TextRange | null;
  /** 屏幕上这一点是不是正在这几个字（这张图）上。 */
  onWords(range: TextRange, x: number, y: number): boolean;
  /** 引着的字轻轻标出来，可以是几段；`null`、空的收起。`main`：几段里卡片贴着的那一段，深一点。 */
  light(range: TextRange | readonly TextRange[] | null, main?: TextRange | null): void;
  /** 助手指着的几处，紫底加下划线；空的收起。 */
  point(ranges: readonly TextRange[]): void;
  /** 一段字所在那一行（那一块）的末尾到右边空着的地方；没画出来、没有空处回答 `null`。 */
  tail(range: TextRange): Box | null;
  /** 屏幕上从 `top` 到 `bottom` 露着的是源码的第几行到第几行（从 1 起）。 */
  lines(top: number, bottom: number): { from: number; to: number };
  /** 找字：每一处都标出来，回答各从哪里起（这种看法自己的位置，从小到大）；空的收起。 */
  seek(words: string): readonly number[];
  /** 找到的第 `n` 处标深；给了 `sight`（屏幕上从哪到哪算看得见）而它不在里面，就滚进来。 */
  go(n: number, sight: { top: number; bottom: number } | null): void;
  /** 屏幕上 `y` 那么高往下，头一个字的位置（和 `seek` 同一种）。 */
  sight(y: number): number;
  /** 人选中的那段字（源码里的）。没选、选的不在这里回答 `null`。 */
  selected(): TextRange | null;
  /**
   * 正文要换个排法（让出一列）了：记住 `range`（它露着的话，不然最上面那一行）现在在屏幕上多高。
   * 回答一个函数，排完调它，滚到还在那个高度；可以调不止一次。
   */
  hold(range: TextRange | null): Spot;
}

/** 记下的一处：调它滚回去；`still` 问眼前是不是还停在那儿；正文改了用 `map` 跟上。 */
export interface Spot {
  (): void;
  still(): boolean;
  map(changes: ChangeDesc): void;
  /** 不滚回去，只说那一处在哪；认不出了是 null。 */
  where(): Where | null;
}
/** 记下的时候停在顶上，或者：第 `at` 个字那一行打头，`height` 回答那时别处的字离 scroller 顶多高。 */
export type Where = 'top' | { at: number; height(at: number): number | undefined };
/** 差在这几个像素里算没动（行高重新量过会有零头）。 */
const STILL = 8;

export function railIn(scroller: HTMLElement): HTMLElement {
  const rail = document.createElement('div');
  rail.className = 'md-rail';
  scroller.append(rail);
  return rail;
}

const setLit = StateEffect.define<{ all: readonly TextRange[]; main: TextRange | null }>();
const LIT = [Decoration.mark({ class: 'md-quoted' }), Decoration.mark({ class: 'md-quoted md-quoted-main' })] as const;
const lit = StateField.define<DecorationSet>({
  create: () => Decoration.none,
  update(value, tr) {
    let next = value.map(tr.changes);
    for (const effect of tr.effects) {
      if (!effect.is(setLit)) continue;
      const { all, main } = effect.value;
      next = Decoration.set(all.filter(({ from, to }) => to > from && to <= tr.state.doc.length).map((one) => LIT[sameRange(one, main) ? 1 : 0].range(one.from, one.to)), true);
    }
    return next;
  },
  provide: (field) => EditorView.decorations.from(field),
});
/** 找到的几处，和停着的是第几处。 */
const setFound = StateEffect.define<{ places: readonly (readonly [number, number])[]; at: number }>();
const FOUND = [Decoration.mark({ class: 'md-found' }), Decoration.mark({ class: 'md-found-now' })] as const;
const foundField = StateField.define<DecorationSet>({
  create: () => Decoration.none,
  update(value, tr) {
    let next = value.map(tr.changes);
    for (const effect of tr.effects) if (effect.is(setFound)) next = Decoration.set(effect.value.places.map(([from, to], n) => FOUND[n === effect.value.at ? 1 : 0].range(from, to)));
    return next;
  },
  provide: (field) => EditorView.decorations.from(field),
});
/** 助手指着的几处。 */
const setPointed = StateEffect.define<readonly TextRange[]>();
const POINTED = Decoration.mark({ class: 'md-pointed' });
const pointedField = StateField.define<DecorationSet>({
  create: () => Decoration.none,
  update(value, tr) {
    let next = value.map(tr.changes);
    for (const effect of tr.effects) {
      if (effect.is(setPointed)) next = Decoration.set(effect.value.filter(({ from, to }) => to > from && to <= tr.state.doc.length).map(({ from, to }) => POINTED.range(from, to)), true);
    }
    return next;
  },
  provide: (field) => EditorView.decorations.from(field),
});
export const quoted: Extension = [lit, foundField, pointedField];
/** 找到的那一处不在眼前时，滚到露着的这一截里多高（从上往下的几分之几）。 */
export const FOUND_AT = 0.3;

/** 行首的记号：引用、列表、清单的方框、标题。 */
const MARKERS = /^(?:\s*>)*\s*(?:(?:[-*+]|\d+[.)])\s+(?:\[[ xX]\]\s+)?)?(?:#{1,6}\s+)?/;

export function sourceSheet(view: EditorView): Sheet {
  const scroller = view.scrollDOM;
  /** 正文顶上留的白：左上、右上浮着的那两块占着它，看得见的从它下面算起。 */
  const lead = (): number => view.documentPadding.top;
  const edge = (): number => scroller.getBoundingClientRect().top + lead();
  let places: readonly [number, number][] = [];
  /** 滚到第 `position` 个字的顶离滚动框顶上 `down()` 像素。 */
  const aim = (position: number, down: () => number): void => {
    const go = (): number | undefined => {
      view.dispatch({ effects: EditorView.scrollIntoView(position, { y: 'start', yMargin: down() }) });
      // 问一声位置，编辑器就当场量好、滚过去，不等下一帧。
      return view.coordsAtPos(position)?.top;
    };
    // 差了再滚一次。滚过去以后，上面的标题离开眼前就不再按大字量，整个矮一截，编辑器不会补；刚打开的，这时才量过顶上留多少白。
    const top = go();
    if (top !== undefined && Math.abs(top - scroller.getBoundingClientRect().top - down()) > 1) go();
  };
  return {
    scroller,
    rail: railIn(scroller),
    box(range) {
      if (range.to > view.state.doc.length) return null;
      const [start, end] = [view.coordsAtPos(range.from, 1), view.coordsAtPos(range.to, -1)];
      const around = view.contentDOM.getBoundingClientRect();
      const row = start && end && end.top < start.bottom;
      return {
        top: start?.top ?? view.documentTop + view.lineBlockAt(range.from).top,
        bottom: end?.bottom ?? view.documentTop + view.lineBlockAt(range.to).bottom,
        left: row ? start.left : around.left,
        right: row ? end.right : around.right,
      };
    },
    reading() {
      if (scroller.scrollTop <= 1) return 1;
      const height = edge() - view.documentTop;
      const block = view.lineBlockAtHeight(height);
      const part = block.height > 0 ? Math.min(0.99, Math.max(0, (height - block.top) / block.height)) : 0;
      return view.state.doc.lineAt(block.from).number + part;
    },
    read(at) {
      if (at <= 1) {
        scroller.scrollTop = 0;
        return;
      }
      const line = view.state.doc.line(Math.min(view.state.doc.lines, Math.floor(at)));
      const position = line.from + Math.floor(line.length * (at % 1));
      aim(position, lead);
    },
    put: (at, y) => aim(Math.max(0, Math.min(at, view.state.doc.length)), () => y - scroller.getBoundingClientRect().top),
    under(x, y) {
      // 行尾空着的地方也算那一行，正文下面空着的不算。
      if (y > view.documentTop + view.lineBlockAt(view.state.doc.length).bottom) return null;
      const { from, to } = view.state.doc.lineAt(view.posAtCoords({ x, y }, false));
      return { from, to };
    },
    piece(x, y) {
      const row = this.under(x, y);
      if (!row) return null;
      const words = view.state.doc.sliceString(row.from, row.to);
      const head = MARKERS.exec(words)![0].length;
      return trim(words.slice(head), row.from + head);
    },
    onWords(range, x, y) {
      const at = view.posAtCoords({ x, y });
      return at !== null && at >= range.from && at <= range.to;
    },
    light: (range, main = null) => view.dispatch({ effects: setLit.of({ all: rangesOf(range), main }) }),
    point: (ranges) => view.dispatch({ effects: setPointed.of(ranges) }),
    tail({ to }) {
      if (to > view.state.doc.length) return null;
      const end = view.coordsAtPos(view.state.doc.lineAt(to).to, -1);
      const edge = view.scrollDOM.getBoundingClientRect().left + view.scrollDOM.clientWidth - 8; // 正文右边留的白也能用
      return end && end.right < edge ? { left: end.right, top: end.top, right: edge, bottom: end.bottom } : null;
    },
    lines(top, bottom) {
      const line = (y: number): number => view.state.doc.lineAt(view.lineBlockAtHeight(y - view.documentTop).from).number;
      return { from: line(top), to: Math.max(line(top), line(bottom - 1)) };
    },
    seek(words) {
      places = placesOf(view.state.doc.toString(), words);
      view.dispatch({ effects: setFound.of({ places, at: -1 }) });
      return places.map(([from]) => from);
    },
    go(n, sight) {
      view.dispatch({ effects: setFound.of({ places, at: n }) });
      const place = places[n];
      if (!place || !sight) return;
      const at = view.coordsAtPos(place[0]);
      if (!at || at.top < sight.top || at.bottom > sight.bottom) this.put(place[0], sight.top + (sight.bottom - sight.top) * FOUND_AT);
    },
    sight: (y) => view.lineBlockAtHeight(y - view.documentTop).from,
    hold(range) {
      const { top, bottom } = scroller.getBoundingClientRect();
      const heightOf = (at: number): number | undefined => view.coordsAtPos(Math.min(at, view.state.doc.length), 1)?.top;
      let at = range?.from ?? -1;
      let was = at < 0 ? undefined : heightOf(at);
      if (was === undefined || was < top || was > bottom) {
        at = view.lineBlockAtHeight(edge() - view.documentTop).from;
        was = heightOf(at);
      }
      const go = (): void => {
        // 按位置交给编辑器滚：它量过真实行高才动，改像素会被还没更新的总高卡住。
        if (was !== undefined) view.dispatch({ effects: EditorView.scrollIntoView(Math.min(at, view.state.doc.length), { y: 'start', yMargin: was - top }) });
        // 只有行内边距变时编辑器不一定自己重量行高。
        view.requestMeasure();
      };
      return Object.assign(go, {
        still: () => {
          const now = heightOf(at);
          return was !== undefined && now !== undefined && Math.abs(now - was) <= STILL;
        },
        // 正好在这一行头上插进几行时，认原来那几个字，不认插进来的。
        map: (changes: ChangeDesc) => void (at = changes.mapPos(Math.min(at, changes.length), 1)),
        where: (): Where | null => {
          if (was === undefined) return null;
          const from = Math.min(at, view.state.doc.length);
          // 按行块的顶算相对远近：没画出来的行也问得到。
          const lineTop = (p: number): number => view.lineBlockAt(Math.min(p, view.state.doc.length)).top;
          return { at: from, height: (p) => was - top + lineTop(p) - lineTop(from) };
        },
      });
    },
    selected() {
      const { from, to } = view.state.selection.main;
      return trim(view.state.doc.sliceString(from, to), from);
    },
  };
}

/**
 * 页面此刻在源码里选着的那一段，直接照页面的选区算：编辑器自己记的那份，要等它听到选区变了才跟上。
 * 编辑器只画眼前上下的几行，一头滚到没画出来的地方时，那一头在哪只有它知道。一头在正文外面的算到头。
 */
export function selectedOnPage(view: EditorView): TextRange | null {
  const selection = view.dom.ownerDocument.getSelection();
  if (!selection || selection.isCollapsed || selection.rangeCount === 0) return null;
  const range = selection.getRangeAt(0);
  if (!range.intersectsNode(view.contentDOM)) return null;
  const { state: { doc, selection: { main } }, viewport } = view;
  const at = (node: Node, offset: number, outside: number): number => (view.contentDOM.contains(node) ? view.posAtDOM(node, offset) : outside);
  let [from, to] = [at(range.startContainer, range.startOffset, 0), at(range.endContainer, range.endOffset, doc.length)];
  if (from <= viewport.from && main.from < viewport.from) from = main.from;
  if (to >= viewport.to && main.to > viewport.to) to = main.to;
  return from < to ? trim(doc.sliceString(from, to), from) : null;
}

/** 去掉两头的空白；什么都不剩回答 `null`。 */
export function trim(text: string, from: number): TextRange | null {
  const start = text.length - text.trimStart().length;
  const end = text.trimEnd().length;
  return end > start ? { from: from + start, to: from + end } : null;
}
