// 已修改（Coda Artifacts）：新增文件。见 vendor/open-artifacts/CHANGES.md。
/**
 * 焦点，两半都在这里接：人圈着哪、停在哪（助手来问时答）；助手指着的亮在它现在的地方。
 * 圈着的和批注的 `location` 一个样子，圈着几处的另带 `places`。播放头、缩放、滚到哪是这个窗口自己的，不往上交：
 * 报里不写看到哪，也只在圈着的、看的哪一版变了时叫宿主看一眼；停在哪到藏起来、换走那一下才由宿主问去记着，再打开时还给它。
 */
import { createPointed, createWorking } from '@openartifactsai/editor-kit/focus';
import type { Rect } from '@openartifactsai/editor-kit/chrome';
import type { FocusCapability, JsonRecord, PointedSpot } from '@openartifactsai/runtime';
import type { Layout } from './layout.ts';
import { anchorOf, bare, GONE, peek, type Places, type Where } from './places.ts';

/** 报给助手的最多几处。 */
const MOST = 40;
export interface Stayed { scale?: number; from?: number; at?: number; old?: number }
export function stayIn(stayed: JsonRecord | undefined): Stayed {
  const number = (key: string): object => (Number.isFinite(stayed?.[key]) ? { [key]: stayed![key] } : {});
  return { ...number('scale'), ...number('from'), ...number('at'), ...number('old') };
}
export interface FocusHost {
  focus: FocusCapability;
  places: Places;
  content: HTMLElement;
  layer: HTMLElement;
  layout(): Layout;
  /** 停在哪一刻。 */
  at(): number;
  picked(): readonly string[];
  version(): number | null;
  old(): number | null;
  blank(): string | null;
  /** 盖着哪一块面板的效果；没有是 `null`。 */
  trying(): string | null;
  away(): boolean;
  show(found: Where): void;
  redraw(): void;
  notify(text: string): void;
}
export interface PageFocus {
  moved(): void;
  /** 换了一份：指着的照 `to` 跟过去，找不到了的说一声。 */
  carry(to: (anchor: string) => string): void;
  /** 助手指着的几处，现在亮在哪。 */
  lit(): readonly Where[];
  dismiss(): boolean;
  stop(): void;
}

export function connectFocus({ focus, places, content, layer, layout, at, picked, version, old, blank, trying, away, show, redraw, notify }: FocusHost): PageFocus {
  /** 手上问过的每一处 → 一路跟下来现在的样子：模块给的是指的那一刻的。内容变了的模块会收掉，收到以前照新的一份亮，不先说一句找不到了。 */
  const carried = new Map<string, string>();
  const anchor = (spot: PointedSpot): string => {
    const first = anchorOf(spot.location);
    if (!carried.has(first)) carried.set(first, first);
    return carried.get(first)!;
  };
  const where = (spot: PointedSpot): Where | null => places.where(anchor(spot));
  const box = (found: Pick<Where, 'targets'> | null): (Rect & { bare: true; out?: 'left' | 'right' }) | null => {
    if (!found) return null;
    const now = layout();
    const all = now.boxes(found.targets);
    const [left, top] = [Math.min(...all.map((one) => one.x)), Math.min(...all.map((one) => one.y))];
    const [right, end] = [Math.max(...all.map((one) => one.x + one.w)), Math.max(...all.map((one) => one.y + one.h))];
    const seen = now.clip({ x: left, y: top, w: right - left, h: end - top });
    const { x, y } = content.getBoundingClientRect();
    if (seen) return { x: x + seen.x, y: y + seen.y, w: seen.w, h: seen.h, bare: true };
    // 藏在轨名列后面也算滚出去了。
    return { x: x + left, y: y + top, w: right - left, h: end - top, bare: true, ...(right <= now.head ? { out: 'left' as const } : left >= now.body.x + now.body.w ? { out: 'right' as const } : {}) };
  };
  const go = (spot: PointedSpot): void => {
    const found = where(spot);
    if (found) show(found);
  };
  const hidden = (): boolean => old() !== null || away();
  let spots: readonly PointedSpot[] = [];
  /** 说过几处找不到了。 */
  let missing = 0;
  /** 指着的有找不到的就说一声；同一次指的，多了才再说。 */
  const look = (): void => {
    const lost = spots.flatMap((spot) => places.lost(anchor(spot)) ?? []);
    if (lost.length > missing) notify(`助手指的${spots.length > 1 ? `有 ${lost.length} 处找不到了` : lost[0] === GONE ? '那一处没了' : '那一处说不准在哪了，音乐换过'}`);
    missing = lost.length;
  };
  const surface = { frame: () => content, layer: () => ({ near: layer, edge: layer }), hidden };
  const watching = focus.watch(() => {
    const [head, ...more] = picked().slice(0, MOST).flatMap((one) => {
      const said = peek(one);
      return said ? [{ ...bare(said), words: places.name(one) }] : [];
    });
    const count = picked().length;
    const [was, wrong] = [old(), blank()];
    const told = { seeing: null, selected: head ? ({ ...head, ...(more.length > 0 ? { places: more } : {}), ...(count > MOST ? { total: count } : {}) } as unknown as JsonRecord) : null, ...(wrong ? { blank: wrong } : {}) };
    const title = was === null ? trying() : null;
    if (title !== null) return { at: null, ...told, trying: title };
    return was === null ? { at: version(), ...told } : { at: wrong ? null : was, ...told, old: true };
  }, () => ({ scale: layout().view.scale, from: layout().view.from, at: at(), ...(old() === null ? {} : { old: old()! }) }));
  const pointed = createPointed(focus, {
    ...surface,
    box: (spot) => box(where(spot)),
    // 不画圈：断成几段的每一段各一个框，和圈着的画在一处。
    paint(next) {
      spots = next ?? [];
      missing = 0;
      look();
      redraw();
    },
    go,
  });
  const working = createWorking(focus, {
    ...surface,
    box: (work) => {
      const targets = work.spots.flatMap((spot) => where(spot)?.targets ?? []);
      return targets.length > 0 ? box({ targets }) : null;
    },
    go: (work) => work.spots[0] && go(work.spots[0]),
  });
  let said = '';
  return {
    moved() {
      const now = JSON.stringify([picked(), old(), blank(), trying()]);
      if (now !== said) watching.moved();
      said = now;
      pointed.moved();
      working.moved();
    },
    carry(to) {
      for (const [first, now] of carried) carried.set(first, to(now));
      look();
    },
    lit: () => (hidden() ? [] : spots.flatMap((spot) => where(spot) ?? [])),
    dismiss: pointed.dismiss,
    stop() {
      watching.stop();
      pointed.stop();
      working.stop();
    },
  };
}
