// 已修改（Coda Artifacts）：新增文件。见 vendor/open-artifacts/CHANGES.md。
/**
 * 看旧版本时音乐交给公用控制器（editor-kit 的 collab/version-viewer.ts）的那几样：翻到哪一版，就画那一版的编排、听那一版的声音。
 * 只看不写，所以没有「回到这一版」；两版比着听是以后的事，也没有「和现在比」。
 */
import type { Chrome } from '@openartifactsai/editor-kit/chrome';
import { connectVersionViewer, createVersionViewer } from '@openartifactsai/editor-kit/versions';
import type { HistoryCapability, HistoryVersion, MusicPlan, TracksCapability } from '@openartifactsai/runtime';

export interface Past { n: number; documents: ReadonlyMap<string, unknown>; plan: MusicPlan }
export interface Versions {
  /** 看着的那一版；没在看、还没取到是 `null`。 */
  past(): Past | null;
  viewing(): boolean;
  n(): number | null;
  /** 读不出来的那句；读得出来是 `null`。 */
  blank(): string | null;
  /** 再打开时接着看第 `n` 版。 */
  again(n: number): Promise<void>;
  leave(): boolean;
  stop(): void;
}

/** 宿主手上没有就去取，取到了叫一声；取不到的那一声带着话。 */
function fetched(tracks: TracksCapability, n: number): Promise<Past> {
  return new Promise((done, fail) => {
    let off = (): void => {};
    const look = ({ said }: { said?: string } = {}): boolean => {
      const [documents, plan] = said ? [null, null] : [tracks.documents(n), tracks.plan(n)];
      if (!said && !(documents && plan)) return false;
      off();
      if (documents && plan) done({ n, documents, plan });
      else fail(new Error(said));
      return true;
    };
    if (!look()) off = tracks.onChange(look);
  });
}

export function connectVersions({ chrome, history, tracks, changed, entered, notify }: {
  chrome: Chrome; history: HistoryCapability; tracks: TracksCapability;
  /** 眼前换了一份：重画。 */
  changed(): void;
  entered(): void;
  notify(text: string): void;
}): Versions {
  let past: Past | null = null;
  const put = (next: Past | null): void => {
    past = next;
    tracks.hear(next?.n ?? null);
    changed();
  };
  const viewer = createVersionViewer<Past, never, never>({
    noun: '音乐',
    origin: '打开时的版本',
    load: (_, n) => fetched(tracks, n),
    show(content) {
      entered();
      put(content ?? null);
    },
    hide: () => put(null),
    differences: () => [],
    onNow: (listener) => tracks.onChange(listener),
    describe: (version: HistoryVersion & { summary?: { say?: string } }) => version.summary?.say ?? '',
    notify: ({ title, description }) => notify(description ? `${title}：${description}` : title),
  });
  const { store } = viewer;
  const stops = [connectVersionViewer(chrome, viewer, { restore: false, compare: false }), store.subscribe(changed)];
  viewer.start(history);
  return {
    past: () => past,
    viewing: () => store.getState().viewing !== null,
    n: () => store.getState().viewing?.n ?? null,
    blank: () => (store.getState().viewing ? store.getState().error : null),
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
