// 已修改（Coda Artifacts）：新增文件。见 vendor/open-artifacts/CHANGES.md。
/**
 * 看旧版本时文档交给公用控制器（editor-kit 的 collab/version-viewer.ts）的那几样。
 *
 * - 换过去以前，打了一半的字先收尾、存一次；看着的时候别处照改，现在的那份照收，画面不动。
 * - 「恢复这一段」是往现在的正文里写一笔普通的改动（paragraphs.ts 的 `putBack` 认位置）：能撤销，照平常的路存。
 *   点的那一刻才照现在的正文认；认不准不写，说一句。
 *
 * 控制器比文档活得久：外框先挂上，文档后打开。正文经 `DocVersionsHost` 交进来，不碰页面，单测直接跑。
 */
import { createVersionViewer, type VersionViewer } from '@openartifactsai/editor-kit';
import type { HistoryCapability, HistoryVersion, TextRange } from '@openartifactsai/runtime';
import { describeVersion, type TextSummary } from './chrome/describe.ts';
import { OLD, WORDS } from './choices.ts';
import { differences, putBack, type Difference, type RestoreChoice } from './paragraphs.ts';

export interface DocVersionsHost {
  /** 现在的正文，没存的也算。 */
  text(): string;
  /** 正文变了叫一声；回答怎么不听。 */
  onText(listener: () => void): () => void;
  /** 打了一半的字收尾，没存的存一次；不用等很久。 */
  leave(): Promise<void> | void;
  /** 没存的都存完；存不完回答 `false`。 */
  settle(): Promise<boolean>;
  /** 文件不在了：写进正文的字进不了文件。 */
  missing(): boolean;
  /** 往正文里写一步。 */
  write(changes: readonly { from: number; to: number; insert: string }[]): void;
  /** 正文换成这一版；`null` 是读不出来。 */
  show(text: string | null): void;
  /** 收掉，回到现在的。 */
  hide(): void;
  notify(message: { title: string; description?: string }): void;
}

export type DocViewer = VersionViewer<string, Difference, TextRange & { choice?: RestoreChoice }>;

export interface DocVersions {
  readonly viewer: DocViewer;
  open(host: DocVersionsHost, history: HistoryCapability | null): void;
  close(): void;
}

/** 正文停下来这么久再重新比（毫秒）。 */
const COMPARE_MS = 300;

/** 一份文档只有正文这一样东西；那一版还没有文件就是空的。 */
export async function readOldText(history: Pick<HistoryCapability, 'files' | 'read'>, n: number): Promise<string> {
  const [path] = Object.keys(await history.files(n));
  return path === undefined ? '' : history.read(n, path);
}

export function createDocVersions(): DocVersions {
  let host: DocVersionsHost | null = null;
  const viewer: DocViewer = createVersionViewer<string, Difference, TextRange & { choice?: RestoreChoice }>({
    noun: '文档',
    async load(history, n) {
      if (viewer.store.getState().content === null) await host?.leave();
      return readOldText(history, n);
    },
    show: (text) => host?.show(text),
    hide: () => host?.hide(),
    differences: (text) => (host ? differences(text, host.text()) : []),
    onNow(listener) {
      let timer: ReturnType<typeof setTimeout> | undefined;
      const off = host?.onText(() => {
        clearTimeout(timer);
        timer = setTimeout(listener, COMPARE_MS);
      });
      return () => {
        clearTimeout(timer);
        off?.();
      };
    },
    restorePart(range, { content }) {
      if (!host) return null;
      if (host.missing()) return OLD.missing;
      const found = putBack(content, host.text(), range, range.choice);
      if (found.how !== 'write') return found.how === 'same' ? OLD.same : found.how === 'moved' ? OLD.moved : OLD.unsure;
      host.write(found.changes);
      return OLD.done;
    },
    // 文件不在了的照样交给模块：恢复不恢复得了、为什么，由它回答。
    async settle() {
      if (host && !(await host.settle())) throw new Error(WORDS.unrestored);
    },
    // 摘要由宿主放在版本上；没有就不说改了什么。
    describe: (version: HistoryVersion & { summary?: TextSummary }) => describeVersion(version, version.summary),
    notify: (message) => host?.notify(message),
  });
  return {
    viewer,
    open(next, history) {
      host = next;
      viewer.start(history);
    },
    close() {
      viewer.stop();
      host = null;
    },
  };
}
