// 已修改（Coda Artifacts）：新增文件。给宿主页用的一份（整页打开的网页）：不带 React，由 scripts/build-board-core.mjs 打成 plugin/lib/oa/page-frame.mjs；静态样子另打一个，用到才载入。见 vendor/open-artifacts/CHANGES.md。
export type { StopReason } from './guards.ts';
export { readInside } from './inside-talk.ts';
export { wholeKey } from './key.ts';
export { giftFor, runFrame } from './run.ts';
export { createStarter, newRun, pageClock } from './start.ts';
export { guardWriting } from './writing.ts';
