// 已修改（Coda Artifacts）：新增文件。见 vendor/open-artifacts/CHANGES.md。
/**
 * 调整：右上的数和点、面板那一块。还没接（面板现在仍在批注的气泡里）。接的时候：
 * `chrome.assistant({ tune: { count, fresh }, comments: { count: 0 } })`（`comments` 不看，见 editor-kit 的 chrome/halves.ts），
 * 面板交给 `chrome.block('tune', …)`。
 */
import type { Chrome } from '@openartifactsai/editor-kit/chrome';

export function connectTune(_chrome: Chrome): () => void {
  return () => {};
}
