// 已修改（Coda Artifacts）：新增文件。见 vendor/open-artifacts/CHANGES.md。
/** 看旧版本：网页换成那一版，也真的在跑。「和现在比」「恢复这一样」还没有。 */
import { connectVersionViewer, createVersionViewer, type VersionViewer } from '@openartifactsai/editor-kit';
import type { Chrome } from '@openartifactsai/editor-kit/chrome';
import { watched, type Desk, type Old } from './desk.ts';
import type { Page } from './page.ts';

export interface Versions extends Old { readonly viewer: VersionViewer<number, never, never> }

export function createVersions({ page, notify }: { page: Page; notify: Desk['notify'] }): Versions {
  const state = watched<{ n: number | null }>({ n: null });
  const viewer = createVersionViewer<number, never, never>({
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
  viewer.store.subscribe(({ viewing }) => state.set({ n: viewing?.n ?? null }));
  return {
    get: state.get,
    subscribe: state.subscribe,
    viewer,
    show: viewer.show,
    now: () => state.get().n !== null && viewer.now(),
  };
}

export function connectVersions(chrome: Chrome, { caps }: Desk, { viewer }: Versions): () => void {
  const stop = connectVersionViewer(chrome, viewer);
  viewer.start(caps.history);
  return () => {
    stop();
    viewer.stop();
  };
}
