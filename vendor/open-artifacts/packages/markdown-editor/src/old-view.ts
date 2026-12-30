// 已修改（Coda Artifacts）：新增文件。见 vendor/open-artifacts/CHANGES.md。
/**
 * 看旧版本时正文换成的那一份：只读，盖在现在的上面，看法（预览、编辑）和现在一样。现在的那份一个字不动，光标、撤销、滚到哪都留着。
 *
 * - 滚到哪认内容：眼前头一段两边一字不差的，换过去还在屏幕上那个高度；看完回来时也这样对回去。
 * - 「和现在比」用看效果的那套记号（effect.ts、preview-marks.ts）：不一样的字上底色，现在多出来的占一行。
 * - 点一段、选几个字，都算选中碰到的那几整段。
 */
import { EditorState } from '@codemirror/state';
import { EditorView } from '@codemirror/view';
import { PRESSABLE, touchLayout } from '@openartifactsai/editor-kit/chrome/facts';
import { selectedIn, watchWords } from '@openartifactsai/editor-kit/chrome/words';
import type { FrameHost } from '@openartifactsai/editor-kit/frame';
import type { EffectMarks, TextRange, TextTools } from '@openartifactsai/runtime';
import { OLD } from './choices.ts';
import { look } from './editor.ts';
import { TAP, decorate, markField, setMarks } from './effect.ts';
import { match, piecesAt, type Difference } from './paragraphs.ts';
import { markDiffering } from './preview-marks.ts';
import { createPreview, type Preview } from './preview.ts';
import { quoted, selectedOnPage, sourceSheet, type Box, type Sheet } from './sheet.ts';
import { steady } from './steady.ts';

export interface OldView {
  /** 换成这份字；`null` 是读不出来，正文的位置上写 `note`。 */
  show(text: string | null): void;
  /** 正文的位置上写的话：读不出来的原因。 */
  note(words: string | null): void;
  /** 标出和现在不一样的；`null` 收起。 */
  compare(differences: readonly Difference[] | null): void;
  /** 选中的那几段（旧文里的位置）。 */
  picked(): TextRange | null;
  /** 选中的那几段是系统正选着的字带出来的，不是点中的。 */
  words(): boolean;
  /** 选中的在屏幕上哪里；滚出去了、没选都是 `null`。 */
  box(): Box | null;
  /** 取消选中，回答刚才有没有选中的。 */
  drop(): boolean;
  /** 收掉，回到现在的。 */
  hide(): void;
  showing(): boolean;
  /** 露着的是旧文的第几行到第几行；还没读出来是 `null`。 */
  lines(): { from: number; to: number } | null;
  /** 画着的那一份和它的滚动框；还没读出来是 `null`。 */
  drawn(): Drawn | null;
}

export interface OldViewOptions {
  page: HTMLElement;
  tools: TextTools | null;
  /** 人在画着旧版本的预览里点了链接；`sheet`、`text` 是那一份。 */
  openLink(href: string, sheet: Sheet, text: string): void;
  /** 文件所在的文件夹。 */
  dir: string;
  /** 画图之前记一笔的那几句。 */
  starts(): Promise<FrameHost | null>;
  /** 现在用的看法和它画的那一份。 */
  now(): { reading: boolean; sheet: Sheet; text: string };
  /** 选中的变了；`moved`：只是在屏幕上挪了地方。 */
  onPick(moved: boolean): void;
}

/** 一份字和它画在哪。 */
export interface Drawn { sheet: Sheet; text: string }

/** 滚动框里看得见的那一截从哪里起：正文顶上留的白之下。 */
function sight({ scroller }: Sheet): { top: number; bottom: number } {
  const { top, bottom } = scroller.getBoundingClientRect();
  return { top: top + (parseFloat(getComputedStyle(scroller).getPropertyValue('--ca-covered-top')) || 0), bottom };
}

/** `there` 滚到和 `here` 现在同一处内容。 */
export function alignTo(here: Drawn, there: Drawn): void {
  if (here.sheet.scroller.scrollTop <= 1) return void (there.sheet.scroller.scrollTop = 0);
  const { old, now, to, same } = match(here.text, there.text);
  const { top } = sight(here.sheet);
  const heightOf = (n: number): number | undefined => here.sheet.box(old[n]!)?.top;
  /** 眼前头一段。 */
  let [low, high] = [0, old.length];
  while (low < high) {
    const middle = (low + high) >> 1;
    if ((heightOf(middle) ?? -Infinity) < top) low = middle + 1;
    else high = middle;
  }
  // 往下最近的一段两边都有的；下面没有就往上找。
  const kept = (n: number): boolean => same[n] === 1 && to[n] !== -1;
  let n = low;
  while (n < old.length && !kept(n)) n += 1;
  if (n === old.length) for (n = low - 1; n >= 0 && !kept(n);) n -= 1;
  const y = n < 0 ? undefined : heightOf(n);
  if (y === undefined) return void (there.sheet.scroller.scrollTop = here.sheet.scroller.scrollTop);
  there.sheet.put(now[to[n]!]!.from, y);
}

/** 不一样的几处 → 记号。改过的那几段里只标不一样的字；没有字对得上的算整段。 */
export function marksOf(text: string, differences: readonly Difference[], tools: TextTools | null): EffectMarks {
  const added: [number, number][] = [];
  const cuts: number[] = [];
  const gone: { at: number; lines: number; title: string }[] = [];
  for (const { how, from, to, now = '' } of differences) {
    if (how === 'gone') added.push([from, to]);
    else if (how === 'added') gone.push({ at: from, lines: now.split('\n').length, title: titleOf(now) });
    else {
      const hunks = tools?.hunks(text.slice(from, to), now) ?? [];
      if (hunks.length === 0) added.push([from, to]);
      for (const { oldStart, oldEnd } of hunks) {
        if (oldEnd > oldStart) added.push([from + oldStart, from + oldEnd]);
        else cuts.push(from + oldStart);
      }
    }
  }
  return { added, cuts, gone, gaps: [], struck: [], hunks: [] };
}
/** 占位上写的开头：不带记号的头一行。 */
const titleOf = (text: string): string => {
  const words = [...(text.split('\n').find((line) => /[\p{L}\p{N}]/u.test(line)) ?? '').replace(/^[\s>#*+-]*(?:\[[ xX]\]\s|\d+[.)]\s)?/u, '').replace(/[*_`~|]/g, '').trim()];
  return words.length > 24 ? `${words.slice(0, 24).join('')}…` : words.join('');
};

export function createOldView({ page, tools, openLink, dir, starts, now, onPick }: OldViewOptions): OldView {
  /** 正开着的那一份；读不出来的没有 `sheet`。 */
  let open: { layer: HTMLElement; words: HTMLElement; reading: boolean; view: EditorView | null; preview: Preview | null; sheet: Sheet; text: string | null; stop(): void } | null = null;
  let picked: TextRange | null = null;
  let byWords = false;
  let differing: readonly Difference[] | null = null;
  /** 刚盖上时停在哪、现在的正文是哪一份：人没滚过、正文没变，收掉时就不用挪底下的。 */
  let placed = 0;
  let under = '';

  const pick = (range: TextRange | null, system = false): void => {
    const same = range?.from === picked?.from && range?.to === picked?.to;
    if (same && system === byWords) return;
    byWords = system;
    // 字放下了，那几段还选着：只是那一条换个地方摆。
    if (same) return onPick(true);
    picked = range;
    open?.sheet.light(range);
    onPick(false);
  };

  const listen = (layer: HTMLElement, sheet: Sheet): (() => void) => {
    let pressed = { x: 0, y: 0 };
    let holding = false;
    const down = (event: PointerEvent): void => {
      holding = event.pointerType === 'mouse';
      pressed = { x: event.clientX, y: event.clientY };
    };
    /** 选中的字碰到哪几段；没选字回答 `null`。 */
    const chosen = (range = sheet.selected()): TextRange | null => {
      return range && open?.text ? piecesAt(open.text, range) : null;
    };
    const up = (): void => {
      if (!holding) return;
      holding = false;
      setTimeout(() => {
        const range = open?.sheet === sheet ? chosen() : null;
        if (range) pick(range);
      }, 0);
    };
    const words = !touchLayout() ? null : watchWords<TextRange>({
      doc: document,
      read: () => (open?.sheet === sheet && selectedIn(layer) ? chosen(open.view ? selectedOnPage(open.view) : sheet.selected()) : null),
      changed() {
        if (open?.sheet !== sheet) return;
        const range = words!.now();
        if (range) pick(range, true);
        else if (byWords) pick(picked);
      },
    });
    const selection = (): void => {
      if (words || holding || open?.sheet !== sheet) return;
      const range = chosen();
      if (range) pick(range);
    };
    const click = (event: MouseEvent): void => {
      const target = event.target as Element;
      if (target.closest(PRESSABLE) || Math.hypot(event.clientX - pressed.x, event.clientY - pressed.y) > TAP) return;
      if (!(document.getSelection()?.isCollapsed ?? true)) return;
      const spot = sheet.under(event.clientX, event.clientY);
      const range = spot && open?.text ? piecesAt(open.text, spot) : null;
      // 再点一次是取消。
      pick(range && picked && range.from >= picked.from && range.to <= picked.to ? null : range);
    };
    const scrolled = (): void => {
      if (picked) onPick(true);
    };
    layer.addEventListener('pointerdown', down, true);
    layer.addEventListener('click', click);
    sheet.scroller.addEventListener('scroll', scrolled, { passive: true });
    for (const type of ['pointerup', 'pointercancel'] as const) document.addEventListener(type, up, true);
    document.addEventListener('selectionchange', selection);
    const still = steady(sheet);
    return () => {
      still();
      words?.stop();
      for (const type of ['pointerup', 'pointercancel'] as const) document.removeEventListener(type, up, true);
      document.removeEventListener('selectionchange', selection);
    };
  };

  const lay = (reading: boolean): NonNullable<typeof open> => {
    const layer = document.createElement('div');
    layer.className = 'md-old';
    // 手机上点一下是选中一段，不算点空白（外框的规矩）。
    layer.setAttribute('data-ca-own', '');
    const words = layer.appendChild(document.createElement('p'));
    words.className = 'md-old-note';
    words.hidden = true;
    page.append(layer);
    let view: EditorView | null = null;
    let preview: Preview | null = null;
    if (reading) {
      const made = createPreview(layer, tools, { open: (href) => openLink(href, made, open?.text ?? ''), dir, starts });
      preview = made;
    } else {
      const holder = layer.appendChild(document.createElement('div'));
      holder.className = 'md-source';
      view = new EditorView({
        parent: holder,
        state: EditorState.create({ extensions: [look, quoted, markField, EditorState.readOnly.of(true), EditorView.editable.of(false), EditorView.contentAttributes.of({ 'aria-label': '旧版本的正文', tabindex: '0' })] }),
      });
    }
    const sheet = preview ?? sourceSheet(view!);
    const stop = listen(layer, sheet);
    return { layer, words, reading, view, preview, sheet, text: null, stop };
  };
  const take = (): void => {
    if (!open) return;
    open.sheet.light(null);
    open.stop();
    open.view?.destroy();
    open.preview?.stop();
    open.layer.remove();
    open = null;
  };

  const draw = (): void => {
    if (!open || open.text === null) return;
    const { text, preview, view } = open;
    const marks = differing && marksOf(text, differing, tools);
    if (preview) {
      const places = (differing ?? []).filter((one) => one.how !== 'added');
      preview.draw(text, marks ? (drawn) => markDiffering(drawn, text, places, marks, tools, OLD.added) : undefined);
    } else if (view) {
      if (view.state.doc.toString() !== text) view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: text } });
      view.dispatch({ effects: setMarks.of(decorate(view.state, marks ?? { added: [], cuts: [], gone: [], gaps: [], struck: [], hunks: [] }, OLD.added)) });
    }
    if (picked) open.sheet.light(picked);
  };

  return {
    show(text) {
      const { reading, sheet, text: current } = now();
      const from: Drawn = open?.text != null ? { sheet: open.sheet, text: open.text } : { sheet, text: current };
      const before = open;
      if (!before) under = current;
      picked = null;
      byWords = false;
      differing = null;
      // 换一版看：新的画好、对好位置，才收掉前一版。
      open = lay(reading);
      open.text = text;
      open.layer.toggleAttribute('data-unread', text === null);
      draw();
      if (text !== null) alignTo(from, { sheet: open.sheet, text });
      placed = open.sheet.scroller.scrollTop;
      if (before) {
        const next = open;
        open = before;
        take();
        open = next;
      }
      onPick(false);
    },
    note(words) {
      if (!open) return;
      open.words.hidden = words === null;
      open.words.textContent = words ?? '';
    },
    compare(differences) {
      if (!open || (differences === differing)) return;
      const back = open.sheet.hold(null);
      differing = differences;
      draw();
      back();
      if (picked) onPick(true);
    },
    picked: () => picked,
    words: () => picked !== null && byWords,
    box() {
      if (!open || !picked) return null;
      const box = open.sheet.box(picked);
      const { top, bottom } = open.sheet.scroller.getBoundingClientRect();
      return box && box.bottom > top && box.top < bottom ? box : null;
    },
    drop() {
      if (!picked) return false;
      document.getSelection()?.removeAllRanges();
      pick(null);
      return true;
    },
    hide() {
      const { sheet, text } = now();
      if (open?.text != null && (text !== under || Math.abs(open.sheet.scroller.scrollTop - placed) > 2)) alignTo({ sheet: open.sheet, text: open.text }, { sheet, text });
      take();
      under = '';
      differing = null;
      picked = null;
      byWords = false;
      onPick(false);
    },
    showing: () => open !== null,
    lines() {
      if (!open || open.text === null) return null;
      const { top, bottom } = sight(open.sheet);
      return open.sheet.lines(top, bottom);
    },
    drawn: () => (open === null || open.text === null ? null : { sheet: open.sheet, text: open.text }),
  };
}
