// 已修改（Coda Artifacts）：新增文件。见 vendor/open-artifacts/CHANGES.md。
/**
 * 调整面板交给外框什么：右上的数和蓝点、一排名字、现在是哪一块、哪一块算看过了（`docs/design.md`「调整」）。
 * 不碰页面，白板和文档共用；选中的东西归哪几块面板由各自的格式说（`about`）。
 *
 * 外框点「调整」时不先问编辑器，所以 `current` 在块没开着时就得是对的：没开时每次照规矩重挑，开着时钉住。
 * 钉的是批注而不是面板编号：助手在同一条批注上换了一块新的，开着的就跟到新的上。
 */
import type { PanelShelf, ShelfPanel } from '@openartifactsai/runtime';

export interface TuneLatch {
  /** 这一块里现在是哪条批注的面板（没开时：下次打开先看哪条）。 */
  current: string | null;
  /** 上次开着看的是哪条批注的。 */
  last: string | null;
}
export const noLatch: TuneLatch = { current: null, last: null };

export interface TuneTab {
  id: string;
  label: string;
  done: boolean;
  fresh: boolean;
}

export interface TuneNav {
  /** 清单还没读到：和「一块都没有」是两回事。 */
  loading: boolean;
  /** `chrome.assistant` 的 `tune`。0 块也给（按钮一直在）。 */
  counts: { count: number; fresh: boolean };
  /** `chrome.block` 的 `tabs`：一个就当标题，0 个是还没有面板。 */
  tabs: TuneTab[];
  current: ShelfPanel | null;
  /** 选中的那样东西的面板（选中条最前面那颗开它）；没有就不摆那颗。 */
  selected: ShelfPanel | null;
  /** 现在该记成看过的那一块（开着、正摆着、还没看过）。 */
  see: string | null;
  latch: TuneLatch;
}

export interface TuneStep {
  /** 块开没开着。 */
  open: boolean;
  /** 这块面板说的是不是现在选中的东西。 */
  about(panel: ShelfPanel): boolean;
  latch: TuneLatch;
}

/** 选中的那样东西的（几块时没看过的在前）→ 有蓝点的 → 上次开着的 → 最新的。 */
function choose(panels: readonly ShelfPanel[], selected: ShelfPanel | null, last: string | null): ShelfPanel | null {
  const newest = panels.reduce<ShelfPanel | null>((best, panel) => (!best || panel.at > best.at ? panel : best), null);
  return selected ?? panels.find((panel) => !panel.seen) ?? panels.find((panel) => panel.thread === last) ?? newest;
}

export function tuneNav(shelf: PanelShelf | null, { open, about, latch }: TuneStep): TuneNav {
  if (!shelf) return { loading: true, counts: { count: 0, fresh: false }, tabs: [], current: null, selected: null, see: null, latch };
  const { panels } = shelf;
  const touched = panels.filter(about);
  const selected = touched.find((panel) => !panel.seen) ?? touched[0] ?? null;
  const held = open ? panels.find((panel) => panel.thread === latch.current) : undefined;
  const current = held ?? choose(panels, selected, latch.last);
  return {
    loading: false,
    counts: { count: shelf.pending, fresh: shelf.unseen > 0 },
    tabs: panels.map((panel) => ({ id: panel.id, label: panel.title, done: panel.adopted, fresh: !panel.seen })),
    current,
    selected,
    see: open && current && !current.seen ? current.id : null,
    latch: { current: current?.thread ?? null, last: open && current ? current.thread : latch.last },
  };
}

/**
 * 人指名要看哪一块（点名字、点角上的标记、点批注里的小卡片）：记下来，接着按开着算（`open: true`）。
 * 清单里没有这一块就什么都不改。
 */
export function tunePick(shelf: PanelShelf | null, latch: TuneLatch, id: string): TuneLatch {
  const panel = shelf?.panels.find((one) => one.id === id);
  return panel ? { current: panel.thread, last: panel.thread } : latch;
}

/** 白板：批注锚着的元素里有没有选中的（几样一起说的批注带全部编号）。 */
export function aboutElements(selected: Iterable<string>): (panel: ShelfPanel) => boolean {
  const chosen = new Set(selected);
  return (panel) => Array.isArray(panel.location.ids) && panel.location.ids.some((id) => chosen.has(id as string));
}

/**
 * 文档：批注引的那段和选中的那段沾不沾着（光标停在引文里、或紧挨着两头也算）。`rangeOf` 是锚在现在正文里的位置，
 * 找不到（引文没了、说的是整篇）回 `null`。
 */
export function aboutRange(selection: { from: number; to: number } | null, rangeOf: (panel: ShelfPanel) => { from: number; to: number } | null): (panel: ShelfPanel) => boolean {
  return (panel) => {
    const range = selection && rangeOf(panel);
    if (!selection || !range) return false;
    return selection.from === selection.to ? selection.from >= range.from && selection.from <= range.to : selection.from < range.to && selection.to > range.from;
  };
}
