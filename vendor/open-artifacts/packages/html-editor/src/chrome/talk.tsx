// 已修改（Coda Artifacts）：新增文件。见 vendor/open-artifacts/CHANGES.md。
/** 批注：右上的数、眼睛、全部批注，和贴着出的线程、留话框。 */
import type { Chrome } from '@openartifactsai/editor-kit/chrome';
import type { Desk } from '../desk.ts';

export function connectTalk(chrome: Chrome, { comments }: Desk): () => void {
  const draw = (): void => chrome.assistant({ tune: null, comments: { count: comments.store.getState().threads.filter((one) => one.status === 'open').length } });
  draw();
  return comments.store.subscribe(draw);
}
