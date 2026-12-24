// 已修改（Coda Artifacts）：新增文件。批注列表与详情共用的空间；带面板的详情放在哪、多高（避开面板要动的那一片）；列表停进外框时不给它另留地方。见 vendor/open-artifacts/CHANGES.md。
export const PANEL_WIDTH = 300;
export const PANEL_GAP = 12;
export const CARD_WIDTH = 330;
const PANEL_ROOM = PANEL_WIDTH + 2 * PANEL_GAP;

// 窄屏上打开详情时暂时收起列表。列表的展开、筛选状态仍由原控制器持有。
export function commentListRoom(width: number, open: boolean, card: boolean): number {
  return !hosted && open && (!card || width >= PANEL_ROOM + CARD_WIDTH + PANEL_GAP) ? PANEL_ROOM : 0;
}

/** Coda Artifacts：列表画进界面外框的那一块时内容已经让开了，不用再给它留地方（list-host.ts）。 */
let hosted = false;
export function setCommentListHosted(on: boolean): void {
  hosted = on;
}

/** A rectangle on the comments layer, px. */
export interface Rect {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

const EDGE = 8;
const AWAY = 12;
/** Narrower than this, a card with a panel sits along the bottom, the artifact above it. */
const DOCK_WIDTH = 600;

/**
 * The surface: its size, and from where down a card may go (a bar at the top; default: its edge). `docked`: the
 * artifact beside has no room to give up, so a card with a panel sits along the bottom however wide the surface is.
 */
type Surface = { width: number; height: number; top?: number; docked?: boolean };

const overlap = (a: Rect, b: Rect): number => Math.max(0, Math.min(a.right, b.right) - Math.max(a.left, b.left)) * Math.max(0, Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top));

/** Whether a card with a panel sits along the bottom edge here. */
export const panelDocked = (viewport: Surface): boolean => viewport.docked === true || viewport.width < DOCK_WIDTH;

/** The size a card with a panel may take: more than a plain card, yet on a phone never much more than half the surface. */
export function panelCardSize(viewport: Surface): { width: number; maxHeight: number } {
  if (panelDocked(viewport)) return { width: viewport.width - 2 * EDGE, maxHeight: Math.round(viewport.height * 0.6) };
  return { width: CARD_WIDTH, maxHeight: Math.min(600, viewport.height - EDGE - (viewport.top ?? EDGE)) };
}

/**
 * Where a card with a panel goes: `usual` when it leaves `area` (what the panel changes) in sight, else the nearest
 * place beside, below or above the area that does; when none does, the one that hides the least of it.
 */
export function placePanelCard(card: { width: number; height: number }, viewport: Surface, usual: { left: number; top: number }, area: Rect | null): { left: number; top: number } {
  const clamp = (left: number, top: number) => ({
    left: Math.max(EDGE, Math.min(left, viewport.width - EDGE - card.width)),
    top: Math.max(panelDocked(viewport) ? EDGE : (viewport.top ?? EDGE), Math.min(top, viewport.height - EDGE - card.height)),
  });
  if (panelDocked(viewport)) return clamp(EDGE, viewport.height);
  const first = clamp(usual.left, usual.top);
  if (!area) return first;
  const candidates = [first, clamp(area.right + AWAY, first.top), clamp(area.left - AWAY - card.width, first.top), clamp(first.left, area.bottom + AWAY), clamp(first.left, area.top - AWAY - card.height)];
  const cost = (at: { left: number; top: number }): number =>
    overlap({ ...at, right: at.left + card.width, bottom: at.top + card.height }, area) * 1e6 + Math.hypot(at.left - first.left, at.top - first.top);
  return candidates.reduce((best, at) => (cost(at) < cost(best) ? at : best));
}
