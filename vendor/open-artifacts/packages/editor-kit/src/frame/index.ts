// 已修改（Coda Artifacts）：新增文件。把一份网页放进客户端的隔离框里跑：白板的网页卡片和整页的网页用同一份。样式另引 `@openartifactsai/editor-kit/frame.css`。见 vendor/open-artifacts/CHANGES.md。
export { FLUSH_STYLE, type HandLine } from './boot.ts';
export { canRunAgain, type StopReason } from './guards.ts';
export type { KeyboardHost } from './keyboard.ts';
export { PageFrame, WHY, type PageFrameProps } from './PageFrame.tsx';
export type { HandHost, PageState } from './run.ts';
export type { FrameHost, NotRunning } from './start.ts';
export { resetStarts } from './starts.ts';
