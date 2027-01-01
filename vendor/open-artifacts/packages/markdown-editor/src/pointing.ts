// 已修改（Coda Artifacts）：新增文件。见 vendor/open-artifacts/CHANGES.md。
/**
 * 文档的焦点，两半都在这里接：人看着第几行、选着哪段字（助手来问时答），和助手指着的几处画在正文上（那句话、边上的指路、怎么收掉，
 * 是各编辑器共用的 `@openartifactsai/editor-kit/focus`）。
 *
 * 指着的几处按锚找到以后跟着正文走（tracker.ts）；字比锚晚到、一时找不到的，正文再变时重找。
 */
import { RING_GAP, around, createPointed, createWorking } from '@openartifactsai/editor-kit/focus';
import type { FocusCapability, JsonRecord, PointedSpot, Sight, TextHunk, TextRange, WorkMark } from '@openartifactsai/runtime';
import { FOUND_AT, type Box, type Sheet } from './sheet.ts';
import { createTracker, type Tools } from './tracker.ts';

/** 正文停下来这么久，再找一遍还没找到的（毫秒）。 */
const RETRY_MS = 200;

export interface PointingOptions {
  focus: FocusCapability;
  tools: Tools;
  page: HTMLElement;
  text(): string;
  /** 正文是哪一版；手上有没交上的、还没合进来的，或说不准，是 `null`。 */
  version(): number | null;
  /** 现在这一种看法。 */
  sheet(): Sheet;
  /** 正一处一处加减时，选着的几处的锚。 */
  several(): readonly string[];
  /** 没被盖住的一截。 */
  clear(): { top: number; bottom: number };
  /** 正打字的那一行；没在打字是 `null`。 */
  typing(): Box | null;
  /** 正组着字：先不动正文上的标记。 */
  composing(): boolean;
  /** 正在看旧版本（可能还在读）。 */
  away(): boolean;
  /** 看着旧版本（哪一版、露着第几行、选着哪段）；没在看是 `null`。 */
  old(): { version: number; text: string; lines: { from: number; to: number } | null; picked: TextRange | null } | null;
  /** 效果正盖在正文上的那块面板；没盖着（只是开着面板、松开了）是 `null`。 */
  trying(): string | null;
  /** 停在哪、怎么看，写给宿主记着；说不出是 `null`。 */
  stay(): JsonRecord | null;
  /** 要带人过去了：之前替人记着的「回到哪」作废。 */
  leaving(): void;
}

export interface Pointing {
  /** 画面动了：滚、改了大小、选了别的、换了看法。 */
  moved(): void;
  /** 正文改了；参数同 {@link Tracker.moved}。 */
  edited(hunks: readonly TextHunk[], byPerson: boolean, before: () => string): void;
  /** 标记要重画：换了看法、预览重画了、组完字。 */
  redraw(): void;
  dismiss(): boolean;
  stop(): void;
}

export const noPointing: Pointing = { moved: () => {}, edited: () => {}, redraw: () => {}, dismiss: () => false, stop: () => {} };

export function createPointing(options: PointingOptions): Pointing {
  const { focus, tools, page, text, version, sheet, several, clear, typing, composing, away, old, trying, stay, leaving } = options;
  const tracker = createTracker(tools);
  let spots: readonly PointedSpot[] = [];
  let shownOn: Sheet | null = null;
  let retry: ReturnType<typeof setTimeout> | undefined;

  const entries = (): { id: string; anchor: string; fixed: true }[] => spots.map((spot, n) => ({ id: String(n), anchor: JSON.stringify(spot.location['text']), fixed: true }));
  const rangeAt = (n: number): TextRange | null => tracker.at(String(n));
  const missing = (): boolean => spots.some((_, n) => rangeAt(n) === null);
  const paint = (): void => {
    if (composing()) return; // 组完字会再叫 redraw
    const now = spots.length > 0 ? sheet() : null;
    if (shownOn && shownOn !== now) shownOn.point([]);
    shownOn = now;
    now?.point(spots.flatMap((_, n) => rangeAt(n) ?? []));
  };
  const locate = (): void => {
    tracker.hold([], '');
    tracker.hold(entries(), text());
  };
  const rect = (box: Box | null) => box && { x: box.left, y: box.top, w: box.right - box.left, h: box.bottom - box.top };

  const anchored = (anchor: string): JsonRecord => ({ text: JSON.parse(anchor) as JsonRecord });
  const picked = (within: () => string, range: TextRange | null): JsonRecord | null => (range ? anchored(tools.anchor(within(), range)) : null);
  /** 几处的：头一处照平常的样子，别的跟在 `places` 里（和网页一样）。 */
  const gathered = (): JsonRecord | null => {
    const [first, ...rest] = several();
    return first === undefined ? null : { ...anchored(first), ...(rest.length > 0 ? { places: rest.map(anchored) } : {}) };
  };
  const watching = focus.watch((): Sight | null => {
    const was = old();
    if (was) return { at: was.version, seeing: was.lines && { ...was.lines }, selected: picked(() => was.text, was.picked), old: true };
    // 效果盖着：眼前的不是正文，量出来的是底下那一份的，不说。
    const title = trying();
    if (title !== null) return { at: null, seeing: null, selected: null, trying: title };
    const { top, bottom } = clear();
    return { at: version(), seeing: { ...sheet().lines(top, bottom) }, selected: gathered() ?? picked(text, sheet().selected()) };
  }, stay);

  const pointed = createPointed(focus, {
    frame: () => sheet().scroller,
    layer: () => ({ near: sheet().rail, edge: page }),
    box(_spot, n) {
      const range = rangeAt(n), at = range && rect(sheet().box(range));
      return at && { ...at, bare: true };
    },
    paint(next) {
      spots = next ?? [];
      locate();
      paint();
    },
    tail(_spot, n) {
      const range = rangeAt(n);
      return range && rect(sheet().tail(range));
    },
    typing: () => rect(typing()),
    go(_spot, n) {
      const range = rangeAt(n);
      if (!range) return;
      const { top, bottom } = clear();
      leaving();
      sheet().put(range.from, top + (bottom - top) * FOUND_AT);
    },
    vertical: true,
    hidden: () => away() || trying() !== null,
  });

  /* ---- 助手正弄着的几段 ---- */

  const worked = createTracker(tools);
  let held = ''; // 记着位置的是哪几处的锚
  const keys = (work: WorkMark): { id: string; anchor: string; fixed: true }[] => work.spots.map((spot, n) => ({ id: `${work.id}:${n}`, anchor: JSON.stringify(spot.location['text']), fixed: true }));
  /** 模块那边挪过的（改了字、归了新的几处）照新的锚重新记。 */
  const holding = (): void => {
    const all = (focus.work?.() ?? []).flatMap(keys);
    const next = JSON.stringify(all);
    if (next === held) return;
    held = next;
    worked.hold([], '');
    worked.hold(all, text());
  };
  const working = createWorking(focus, {
    frame: () => sheet().scroller,
    layer: () => ({ near: sheet().rail, edge: page }),
    box(work) {
      holding();
      return around(keys(work).flatMap(({ id }) => {
        const range = worked.at(id);
        return (range && rect(sheet().box(range))) || [];
      }), RING_GAP);
    },
    go(work) {
      holding();
      const range = keys(work).map(({ id }) => worked.at(id)).find(Boolean);
      if (!range) return;
      const { top, bottom } = clear();
      leaving();
      sheet().put(range.from, top + (bottom - top) * FOUND_AT);
    },
    vertical: true,
    hidden: () => away() || trying() !== null,
  });
  const marks = (): void => {
    pointed.moved();
    working.moved();
  };

  const again = (): void => {
    if (!missing()) return;
    locate();
    paint();
    marks();
  };
  return {
    moved() {
      watching.moved();
      marks();
    },
    edited(hunks, byPerson, before) {
      watching.moved();
      if (held !== '' && held !== '[]') {
        worked.moved(hunks, byPerson, text, before);
        working.moved();
      }
      if (spots.length === 0) return;
      // 编辑里的标记自己跟着改动走，这里只记位置。
      tracker.moved(hunks, byPerson, text, before);
      clearTimeout(retry);
      if (missing()) retry = setTimeout(again, RETRY_MS);
      pointed.moved();
    },
    redraw() {
      paint();
      marks();
    },
    dismiss: pointed.dismiss,
    stop() {
      clearTimeout(retry);
      watching.stop();
      pointed.stop();
      working.stop();
    },
  };
}
