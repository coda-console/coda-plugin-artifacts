// 已修改（Coda Artifacts）：新增文件。见 vendor/open-artifacts/CHANGES.md。
/** 出事的几句（`page.state()`）：上次卡住了、Coda 太旧、素材没载入。外框的 `notice` 来了接上。 */
import type { Chrome } from '@openartifactsai/editor-kit/chrome';
import type { Desk } from './desk.ts';

export function connectStatus(_chrome: Chrome, _desk: Desk): () => void {
  return () => {};
}
