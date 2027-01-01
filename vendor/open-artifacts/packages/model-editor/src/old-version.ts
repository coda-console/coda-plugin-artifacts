// 已修改（Coda Artifacts）：新增文件。见 vendor/open-artifacts/CHANGES.md。
/**
 * 看旧版本时三维交给公用控制器（editor-kit 的 collab/version-viewer.ts）的那几样：翻到哪一版，就取那一版的原件画出来看。
 * 三维现在只看不写，也还没有两版叠着比，所以底边那一条上没有「和现在比」「回到这一版」。
 */
import type { Chrome } from '@openartifactsai/editor-kit/chrome';
import { connectVersionViewer, createVersionViewer } from '@openartifactsai/editor-kit/versions';
import type { HistoryCapability, HistoryVersion } from '@openartifactsai/runtime';
import { MODEL, type ModelData } from './host.ts';
import type { World } from './world.ts';

export interface Versions {
  viewing(): boolean;
  /** 看的是第几版；没在看是 `null`。 */
  n(): number | null;
  /** 读不出来的那句，画在本来画模型的地方；读得出来是 `null`。 */
  blank(): string | null;
  loading(): boolean;
  /** 再打开时接着看第 `n` 版：没有了、读不出来的，留在现在。 */
  again(n: number): Promise<void>;
  /** 回到现在；本来就在现在是 `false`。 */
  leave(): boolean;
  stop(): void;
}
export interface VersionsHost {
  chrome: Chrome;
  history: HistoryCapability;
  /** 那一版的原件画得出来的样子；取不到、画不了就抛一句给人看的话。 */
  open(src: string): Promise<World>;
  /** 换上这一份；`null` 是读不出来，什么也不摆。 */
  show(world: World | null): void;
  /** 回到现在的那一份。 */
  hide(): void;
  redraw(): void;
  notify(text: string): void;
}

export function connectVersions({ chrome, history, open, show, hide, redraw, notify }: VersionsHost): Versions {
  const viewer = createVersionViewer<World, never, never>({
    noun: '模型',
    origin: '打开时的版本',
    async load(from, n) {
      const { src } = JSON.parse(await from.read(n, `db/${MODEL}`)) as ModelData;
      return open(src);
    },
    show,
    hide,
    differences: () => [],
    describe: (version: HistoryVersion & { summary?: { say?: string } }) => version.summary?.say ?? '',
    notify: ({ title, description }) => notify(description ? `${title}：${description}` : title),
  });
  const { store } = viewer;
  const stops = [connectVersionViewer(chrome, viewer, { compare: false, restore: false }), store.subscribe(redraw)];
  viewer.start(history);
  return {
    viewing: () => store.getState().viewing !== null,
    n: () => store.getState().viewing?.n ?? null,
    blank: () => (store.getState().viewing ? store.getState().error : null),
    loading: () => store.getState().loading,
    async again(n) {
      await viewer.show(n);
      const { viewing, error } = store.getState();
      if (viewing?.n === n && error !== null) viewer.now();
    },
    leave() {
      if (store.getState().viewing === null) return false;
      viewer.now();
      return true;
    },
    stop() {
      for (const stop of stops) stop();
      viewer.stop();
    },
  };
}
