// 已修改（Coda Artifacts）：新增文件。见 vendor/open-artifacts/CHANGES.md。
/** 看旧版本：网页换成那一版，也真的在跑。「和现在比」「恢复这一样」还没有。 */
import { connectVersionViewer, createVersionViewer } from '@openartifactsai/editor-kit';
import type { Chrome } from '@openartifactsai/editor-kit/chrome';
import type { Desk } from './desk.ts';

export function connectVersions(chrome: Chrome, { page, caps, notify }: Desk): () => void {
  const viewer = createVersionViewer<number>({
    noun: '网页',
    async load(_, n) {
      await page.look(n);
      return n;
    },
    show: () => {},
    hide: () => void page.look(null),
    differences: () => [],
    notify,
  });
  const stop = connectVersionViewer(chrome, viewer);
  viewer.start(caps.history);
  return () => {
    stop();
    viewer.stop();
  };
}
