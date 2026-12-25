// 已修改（Coda Artifacts）：新增文件。见 vendor/open-artifacts/CHANGES.md。
/** 指的状态：点按归谁，选中了哪一处。 */
import { watched, type Picked, type Pointing } from './desk.ts';
import type { Page } from './page.ts';

export function createPointing({ page }: { page: Pick<Page, 'point'> }): Pointing {
  const state = watched<{ on: boolean; picked: Picked | null }>({ on: false, picked: null });
  return {
    get: state.get,
    subscribe: state.subscribe,
    point(on) {
      page.point(on);
      state.set({ on, picked: null });
    },
    drop: () => state.set({ picked: null }),
  };
}
