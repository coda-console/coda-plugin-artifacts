// 已修改（Coda Artifacts）：新增文件。见 vendor/open-artifacts/CHANGES.md。
/**
 * 参数页的焦点，两半都在这里接：人看着哪几个参数、选着哪几个（助手来问时答），和助手指着的那几行画在清单上
 * （圈、那句话、边上的指路、怎么收掉，是各编辑器共用的 `@openartifactsai/editor-kit/focus`）。参数按名字认，不用跟着内容挪。
 */
import { createPointed, RING_GAP } from '@openartifactsai/editor-kit/focus';
import type { Rect } from '@openartifactsai/editor-kit/chrome';
import type { FocusCapability, JsonRecord, Sight } from '@openartifactsai/runtime';
import type { ParamAnchor } from './anchors.ts';

export interface FocusOptions {
  focus: FocusCapability;
  /** 清单叠在哪一块里；滚的是哪一块。 */
  frame: HTMLElement;
  page: HTMLElement;
  /** 眼前露着的几个，从上到下。 */
  seen(): readonly string[];
  /** 选着的，或开着的批注说的。 */
  selected(): ParamAnchor;
  /** 清单是哪一版；手上有还没存好的是 `null`。 */
  version(): number | null;
  /** 看着哪一个旧版本；没在看是 `null`。 */
  old(): number | null;
  /** 效果正画在清单上的那块面板叫什么；没有是 `null`。 */
  trying(): string | null;
  /** 连着的几行合起来在哪。 */
  around(names: readonly string[]): Rect | null;
  /** 这一行名字和值之间空着的地方。 */
  gapOf(name: string): Rect | null;
  /** 正在改值的那一行。 */
  typing(): string | null;
  go(name: string): void;
}

export interface PageFocus {
  /** 画面动了：滚、换了值、选了别的、在看旧版本。 */
  moved(): void;
  /** Esc 轮到它了；回答收掉了没有。 */
  dismiss(): boolean;
  stop(): void;
}

export function connectPageFocus(options: FocusOptions): PageFocus {
  const { focus, frame, page, seen, selected, version, old, trying, around, gapOf, typing, go } = options;
  const keysAt = (location: JsonRecord): readonly string[] => location['keys'] as readonly string[];
  const watching = focus.watch((): Sight => {
    const { keys, from } = selected();
    const sight = { seeing: { ids: [...seen()] }, selected: keys.length === 0 ? null : { keys: [...keys], ...(from === undefined ? {} : { from }) } };
    const was = old();
    if (was !== null) return { at: was, ...sight, old: true };
    const title = trying();
    return title === null ? { at: version(), ...sight } : { at: null, ...sight, trying: title };
  });
  const pointed = createPointed(focus, {
    frame: () => page,
    layer: () => ({ near: frame, edge: frame }),
    // 圈就画在行框上，和选中的一样大：往外让一圈的话，挨着的两行会叠在一起。
    box(spot) {
      const row = around(keysAt(spot.location));
      return row && { x: row.x + RING_GAP, y: row.y + RING_GAP, w: row.w - 2 * RING_GAP, h: row.h - 2 * RING_GAP };
    },
    tail: (spot) => gapOf(keysAt(spot.location)[0]!),
    typing() {
      const name = typing();
      return name === null ? null : around([name]);
    },
    go: (spot) => go(keysAt(spot.location)[0]!),
    vertical: true,
    hidden: () => old() !== null || trying() !== null,
  });
  return {
    moved() {
      watching.moved();
      pointed.moved();
    },
    dismiss: pointed.dismiss,
    stop() {
      watching.stop();
      pointed.stop();
    },
  };
}
