// 已修改（Coda Artifacts）：新增文件。见 vendor/open-artifacts/CHANGES.md。
/** 看旧版本时图片交给公用控制器（editor-kit 的 collab/version-viewer.ts）的那几样：那一版的图层整份换上来看，不能改；图层那一块照样能开。 */
import type { Chrome } from '@openartifactsai/editor-kit/chrome';
import { connectVersionViewer, createVersionViewer } from '@openartifactsai/editor-kit/versions';
import type { HistoryCapability, HistoryVersion, PictureDocs, PictureLayer } from '@openartifactsai/runtime';
import type { Desk } from './desk.ts';
import { pathOf, seen } from './sight.ts';

const PREFIX = 'db/';
/** 裁剪不是一层，没有哪一块可亮：比出来不一样就说一句。图层的编号里没有斜杠，不会和它同名。 */
const FRAME = '/frame';

export interface Versions {
  viewing(): boolean;
  /** 看的是第几版；没在看是 `null`。 */
  n(): number | null;
  /** 读不出来的那句，画在本来画图的地方；读得出来是 `null`。 */
  blank(): string | null;
  /** 开着「和现在比」时，和现在不一样的那几层。 */
  differs(): readonly string[];
  /** 去看第 `n` 版。 */
  open(n: number): void;
  /** 再打开时接着看第 `n` 版：没有了、读不出来的，留在现在。 */
  again(n: number): Promise<void>;
  /** 看着的那一版画出来了；没在看也算。 */
  drawn(): boolean;
  /** 回到现在；本来就在现在是 `false`。 */
  leave(): boolean;
  stop(): void;
}
export interface VersionsHost {
  chrome: Chrome;
  desk: Desk;
  history: HistoryCapability;
  /** 换上一版、收掉：没说完的批注先收起来，图层那一块开着看。 */
  entered(): void;
  redraw(): void;
}

export function connectVersions({ chrome, desk, history, entered, redraw }: VersionsHost): Versions {
  const { layers } = desk;
  const { doc } = layers.code;
  let shown = false;
  const viewer = createVersionViewer<PictureDocs, string, never>({
    noun: '图片',
    origin: '原图',
    async load(from, n) {
      const paths = Object.keys(await from.files(n)).filter((path) => path.startsWith(PREFIX));
      const docs = new Map(await Promise.all(paths.map(async (path) => [path.slice(PREFIX.length), JSON.parse(await from.read(n, path))] as const)));
      // 有不认识的内容：画出来就不是那一版的样子，不画。
      if (!docs.has('canvas') || [...docs].some(([path, data]) => !doc.known(path, data))) throw new Error('里面有更新的版本加的内容，更新插件以后才看得了');
      return docs as PictureDocs;
    },
    show(content) {
      desk.see(content ?? new Map(layers.docs()));
      if (!shown) entered();
      shown = true;
      redraw();
    },
    hide() {
      shown = false;
      desk.see(null);
      redraw();
    },
    /** 看得出不一样的那几层；多出来的、后来没了的都算。 */
    differences(content) {
      const now = layers.docs();
      return [...new Set([...content.keys(), ...now.keys()])].filter((path) => path !== 'canvas' && JSON.stringify(content.get(path)) !== JSON.stringify(now.get(path))).map((path) => (path === 'frame' ? FRAME : path.slice(pathOf('').length)));
    },
    onNow: (listener) => layers.onChange(() => listener()),
    async settle() {
      desk.settle();
      if (!(await layers.settled())) throw new Error('还有没保存的改动，存好以后再点一次。');
    },
    describe: (version: HistoryVersion & { summary?: { say?: string } }) => version.summary?.say ?? '',
    notify: ({ title, description }) => desk.say(description ? `${title}：${description}` : title),
  });
  const { store } = viewer;
  let told = false;
  const stops = [connectVersionViewer(chrome, viewer), store.subscribe(({ viewing, comparing, differences }) => {
    const reframed = viewing !== null && comparing && differences.includes(FRAME);
    if (reframed && !told) desk.say(differences.length > 1 ? '裁剪也和现在不一样' : '只有裁剪和现在不一样');
    told = reframed;
    redraw();
  })];
  viewer.start(history);
  return {
    viewing: () => store.getState().viewing !== null,
    n: () => store.getState().viewing?.n ?? null,
    blank: () => (store.getState().viewing ? store.getState().error : null),
    differs() {
      const { comparing, viewing, differences, content } = store.getState();
      // 藏着的画不出框来，不算。
      return viewing && comparing ? differences.filter((id) => [content, layers.docs()].some((docs) => { const layer = docs?.get(pathOf(id)) as PictureLayer | undefined; return layer !== undefined && seen(layer); })) : [];
    },
    open: (n) => void viewer.show(n),
    async again(n) {
      await viewer.show(n);
      const { viewing, error } = store.getState();
      if (viewing?.n === n && error !== null) viewer.now();
    },
    drawn() {
      const { viewing, content, loading } = store.getState();
      return viewing === null ? !shown : content !== null && !loading;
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
