// 已修改（Coda Artifacts）：新增文件。批注列表与详情共用的空间。见 vendor/open-artifacts/CHANGES.md。
export const PANEL_WIDTH = 300;
export const PANEL_GAP = 12;
export const CARD_WIDTH = 330;
const PANEL_ROOM = PANEL_WIDTH + 2 * PANEL_GAP;

// 窄屏上打开详情时暂时收起列表。列表的展开、筛选状态仍由原控制器持有。
export function commentListRoom(width: number, open: boolean, card: boolean): number {
  return open && (!card || width >= PANEL_ROOM + CARD_WIDTH + PANEL_GAP) ? PANEL_ROOM : 0;
}
