// 已修改（Coda Artifacts）：去掉 downloads.ts（只给整板导出用，导出已裁掉）和 collab/presence.ts（经 room 的在线状态，多人协作界面已裁掉）；加上从白板挪来的 coalesce.ts、restore-points.ts、side-panels.ts。交出 saidNote、focusComposer、MAYBE。交出一句话说着几处的那几样（places、picks）和头几次才说的提示（told）。见 vendor/open-artifacts/CHANGES.md。
/**
 * `@openartifactsai/editor-kit`: the logic every artifact editor shares. This
 * entry is pure TypeScript (no JSX), so node's test runner loads it; the
 * React views are in `@openartifactsai/editor-kit/react`.
 */
export * from './collab/comments.ts';
export * from './collab/places.ts';
export * from './collab/picks.ts';
export * from './collab/told.ts';
export * from './collab/history.ts';
export * from './collab/version-viewer.ts';
export * from './collab/version-chrome.ts';
export * from './collab/text-version.ts';
export * from './collab/peer-colors.ts';
export * from './collab/collab.ts';
export * from './collab/pins.ts';
export * from './collab/composer-focus.ts';
export * from './collab/said-note.ts';
export * from './collab/maybe.ts';
export * from './collab/coalesce.ts';
export * from './collab/restore-points.ts';
export * from './collab/side-panels.ts';
export * from './announce.ts';
export * from './page-link.ts';
export * from './stash.ts';
export * from './merge.ts';
export * from './project-sync.ts';
export * from './read-retries.ts';
export * from './keys.ts';
export * from './roles.ts';
export * from './session.ts';
export * from './shell.ts';
export * from './agent.ts';
export * from './clipboard.ts';
export * from './follow-link.ts';
export * from './find.ts';
export * from './file-drop.ts';
export * from './right-drag-pan.ts';
export * from './wheel-zoom.ts';
export * from './design-systems.ts';
export { createFollower, IDLE_FOLLOW, viewOf as followView, type Follower, type FollowCamera, type FollowHost, type FollowRect, type FollowState, type Heading } from './follow.ts';
