// 已修改（Coda Artifacts）：去掉 collab/PresenceViews.tsx（别人的光标、选中框和头像，多人协作界面已裁掉）；导出方案面板的控件 TunePanel.tsx、批注的头像（文档自己画标记时用）；导出 hostCommentList、hostNear、NearCard、connectTalk。导出 hostPicking、pressPick、PlaceLines、PlacesHead、mountOver。见 vendor/open-artifacts/CHANGES.md。
/**
 * `@openartifactsai/editor-kit/react`: the views editors share. Every one is
 * driven by a controller from the pure entry (`@openartifactsai/editor-kit`)
 * plus props for what differs per editor. Include
 * `@openartifactsai/editor-kit/styles.css` so Tailwind sees their classes.
 */
export * from './collab/CommentViews.tsx';
export * from './collab/CommentList.tsx';
export * from './collab/TunePanel.tsx';
export * from './collab/TuneBlock.tsx';
export * from './collab/TuneDock.tsx';
export { adoptedWords, tuneWords } from './collab/tune-words.ts';
export { CommentsLayer, InLayer } from './collab/cds/layer.tsx';
export { Avatar } from './collab/cds/cds.tsx';
export { commentListRoom } from './collab/comment-layout.ts';
export { hostCommentList, hostNear, useNearChrome } from './collab/list-host.ts';
export { hostPicking, pressPick } from './collab/picking.ts';
export { PlaceLines, PlacesHead } from './collab/PlaceLines.tsx';
export { connectTalk, type TalkDesk } from './collab/talk-chrome.ts';
export { mountOver } from './collab/over.tsx';
export { NearCard, type NearCardProps, type NearSpot } from './collab/NearCard.tsx';
export * from './collab/HistoryViews.tsx';
export * from './Announcer.tsx';
export * from './chrome.tsx';
export { menuFit } from './menu-fit.ts';
export * from './FindBar.tsx';
export * from './PanelEdge.tsx';
export { useWheelZooms, WheelZoomMenuItem } from './WheelZoomItem.tsx';
/** Key labels for the chrome's shortcut chips (also in the pure entry). */
export { ALT, MOD, SHIFT } from './keys.ts';
