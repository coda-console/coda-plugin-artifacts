// 已修改（Coda Artifacts）：新增文件。见 vendor/open-artifacts/CHANGES.md。
/** 看旧版本时参数页交给公用控制器（editor-kit 的 collab/version-viewer.ts）的那几样。 */
import { createVersionViewer, type VersionViewer } from '@openartifactsai/editor-kit/versions';
import type { HistoryCapability, HistoryVersion, ParamValue } from '@openartifactsai/runtime';

const PREFIX = 'db/keys/';
const nameOf = (path: string): string => path.slice(PREFIX.length);

export type OldParams = ReadonlyMap<string, ParamValue>;

export interface VersionsHost {
  /** 现在的值；没有这个参数是 `undefined`。 */
  now(name: string): ParamValue | undefined;
  /** 现在有哪些参数，和什么时候变了。 */
  names(): string[];
  onNow(listener: () => void): () => void;
  settle(): Promise<boolean>;
  set(name: string, value: ParamValue): void;
  /** 清单换成这一版；`null` 是读不出来。 */
  show(content: OldParams | null): void;
  hide(): void;
  say(text: string): void;
}

export type TuneViewer = VersionViewer<OldParams, string, string>;

export interface TuneVersions {
  readonly viewer: TuneViewer;
  open(host: VersionsHost, history: HistoryCapability | null): void;
  close(): void;
}

export async function readOld(history: Pick<HistoryCapability, 'files' | 'read'>, n: number): Promise<OldParams> {
  const paths = Object.keys(await history.files(n)).filter((path) => path.startsWith(PREFIX));
  const values = await Promise.all(paths.map(async (path) => (JSON.parse(await history.read(n, path)) as { value: ParamValue }).value));
  return new Map(paths.map((path, i) => [nameOf(path), values[i]!]));
}

const LISTED = 2;

/** 列表里那一版「改了什么」；恢复出来的由列表写「回到……那一版」。 */
export function describeVersion({ restoredFrom, files }: Pick<HistoryVersion, 'restoredFrom' | 'files'>): string {
  const keys = files.filter(({ path }) => path.startsWith(PREFIX));
  if (restoredFrom !== undefined || keys.length === 0) return '';
  const all = (op: string): boolean => keys.every((one) => one.op === op);
  const verb = all('added') ? '加了' : all('deleted') ? '去掉了' : '改了';
  return keys.length <= LISTED ? `${verb} ${keys.map(({ path }) => nameOf(path)).join('、')}` : `${verb} ${keys.length} 个参数`;
}

export function createTuneVersions(): TuneVersions {
  let host: VersionsHost | null = null;
  const viewer: TuneViewer = createVersionViewer<OldParams, string, string>({
    noun: '参数',
    load: readOld,
    show: (content) => host?.show(content),
    hide: () => host?.hide(),
    /** 值不一样的、现在没有了的，和那以后才有的。 */
    differences: (content) => (host ? [...new Set([...content.keys(), ...host.names()])].filter((name) => host!.now(name) !== content.get(name)) : []),
    onNow: (listener) => host?.onNow(listener) ?? (() => {}),
    restorePart(name, { content }) {
      const value = content.get(name);
      if (!host || value === undefined) return null;
      if (host.now(name) === value) return '现在就是这个值';
      host.set(name, value);
      return `${name} 已改回 ${typeof value === 'boolean' ? (value ? '开' : '关') : value}`;
    },
    async settle() {
      if (host && !(await host.settle())) throw new Error('还有没保存的改动，存好以后再点一次。');
    },
    describe: describeVersion,
    notify: ({ title, description }) => host?.say(description ? `${title}：${description}` : title),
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
