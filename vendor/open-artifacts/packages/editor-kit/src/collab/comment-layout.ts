// 已修改（Coda Artifacts）：新增文件。批注列表与详情共用的空间；列表停进外框时不给它另留地方。见 vendor/open-artifacts/CHANGES.md。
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
