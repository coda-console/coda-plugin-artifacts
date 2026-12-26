// 已修改（Coda Artifacts）：新增文件。见 vendor/open-artifacts/CHANGES.md。
/**
 * 调整：右上的数和点、顶上那一排名字、开哪一块（`docs/design.md`「调整」）。不碰页面。
 * 给进来的面板顺序是面板清单的顺序：没采纳的在前，采纳过的在后，各自新的在前。
 */
import type { PanelShelf, ShelfPanel } from '@openartifactsai/runtime';

/** 记一块面板：它的编号，和它挂的批注（助手换了一块新的，批注还是那条）。 */
export interface Picked { id: string; thread: string }

export const pickedOf = ({ id, thread }: Picked): Picked => ({ id, thread });

/** `ready`：清单到手没有。没到手时的 0 不是真的 0。 */
export const tuneCount = (shelf: PanelShelf | null): { count: number; fresh: boolean; ready: boolean } =>
  ({ count: shelf?.pending ?? 0, fresh: (shelf?.unseen ?? 0) > 0, ready: shelf !== null });

export function tabsOf(panels: readonly ShelfPanel[]): { id: string; label: string; done: boolean; fresh: boolean }[] {
  return panels.map((panel) => ({ id: panel.id, label: panel.title, done: panel.adopted, fresh: !panel.seen }));
}

const sameOf = (panels: readonly ShelfPanel[], one: Picked | null): ShelfPanel | undefined =>
  one ? (panels.find((panel) => panel.id === one.id) ?? panels.find((panel) => panel.thread === one.thread)) : undefined;

/**
 * 点开时先开哪一块：选中的那样东西的 → 有蓝点的 → 上次开着的 → 最新的。
 * `selected`：说的是选中那样东西的批注。
 */
export function firstPanel(panels: readonly ShelfPanel[], { selected, last }: { selected: ReadonlySet<string>; last: Picked | null }): Picked | null {
  const found = panels.find((panel) => selected.has(panel.thread))
    ?? panels.find((panel) => !panel.seen)
    ?? sameOf(panels, last)
    ?? panels[0];
  return found ? pickedOf(found) : null;
}

/** 正开着的那一块还在不在：在就还是它，换了新的跟到新的，批注没了回 `null`。 */
export function keptPanel(current: Picked | null, panels: readonly ShelfPanel[]): Picked | null {
  const found = sameOf(panels, current);
  return found ? pickedOf(found) : null;
}
