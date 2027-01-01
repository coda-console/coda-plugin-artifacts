// 已修改（Coda Artifacts）：新增文件。见 vendor/open-artifacts/CHANGES.md。
/**
 * 看旧版本时三维交给公用控制器（editor-kit 的 collab/version-viewer.ts）的那几样：翻到哪一版，就取那一版的原件画出来看。
 * 「和现在比」两边都拿版本记录里的整份零件表（页面照原件现算的那一份没有形状指纹，拿来比会件件「变了」）。
 * 三维只看不写，所以底边那一条上没有「回到这一版」。
 */
import type { Chrome } from '@openartifactsai/editor-kit/chrome';
import { connectVersionViewer, createVersionViewer } from '@openartifactsai/editor-kit/versions';
import type { HistoryCapability, HistoryVersion } from '@openartifactsai/runtime';
import { modelOf, type ModelCode, type PartData, type Table } from './host.ts';
import type { World } from './world.ts';

const PREFIX = 'db/';

/** 和现在不一样的一处。`changed`、`unsure` 的号是那一版的，`added` 的是现在的；`file`：文件换过，一件都说不出来。 */
export type Difference = { part: string; kind: 'changed' | 'unsure' | 'added' } | { kind: 'file' };

/** 从它往上一路的几件。 */
function above(table: Table, id: string): string[] {
  const out: string[] = [];
  for (let up = (table.get(id) as PartData).up; up !== null; up = (table.get(out.at(-1)!) as PartData).up) out.push(`parts/${up}`);
  return out;
}

/** 两版零件表比出要给人看的那几处：和助手比两版是同一份（`code.compare`）。 */
export function differencesOf(code: ModelCode, before: Table, after: Table): Difference[] {
  const { added, unsure, changed } = code.compare(before, after);
  const old: Difference[] = [
    // 只换了号的不算；只是挪了的没有 `fields`，也算。
    ...changed.filter((one) => one.fields?.length || one.moved).map(({ part }) => ({ part, kind: 'changed' as const })),
    ...unsure.map(({ part }) => ({ part, kind: 'unsure' as const })),
  ];
  // 表里的包围盒、面数、指纹都连底下的一起算：底下已经列了一件的，上层不再列。
  const covered = new Set<string>();
  for (const one of old) if (one.kind !== 'file') for (const up of above(before, one.part)) covered.add(up);
  // 现在多了件的那几层，面数一定变了，都在 `changed` 里：照它认回那一版的号。
  const from = new Map(changed.map(({ part, to }) => [to ?? part, part]));
  const grown = new Set<string>();
  for (const { part } of added) for (const up of above(after, part)) {
    grown.add(up);
    const was = from.get(up);
    if (was !== undefined) covered.add(was);
  }
  const out: Difference[] = [
    ...old.filter((one) => one.kind !== 'file' && !covered.has(one.part)),
    ...added.filter(({ part }) => !grown.has(part)).map(({ part }) => ({ part, kind: 'added' as const })),
  ];
  return out.length === 0 && modelOf(before).src !== modelOf(after).src ? [{ kind: 'file' }] : out;
}

export interface Versions {
  viewing(): boolean;
  /** 看的是第几版；没在看是 `null`。 */
  n(): number | null;
  /** 画面上那份历史原件的版本号。 */
  painted(): number | null;
  /** 读不出来的那句，画在本来画模型的地方；读得出来是 `null`。 */
  blank(): string | null;
  loading(): boolean;
  /** 开着「和现在比」时，旧画面上要描的那几件。 */
  differs(): readonly string[];
  /** 再打开时接着看第 `n` 版：没有了、读不出来的，留在现在。 */
  again(n: number): Promise<void>;
  /** 回到现在；本来就在现在是 `false`。 */
  leave(): boolean;
  stop(): void;
}
export interface VersionsHost {
  chrome: Chrome;
  history: HistoryCapability;
  code: ModelCode;
  /** 现在的那张表，和它变了叫一声。 */
  table(): Table;
  onTable(listener: () => void): () => void;
  /** 那一版的原件画得出来的样子；取不到、画不了就抛一句给人看的话。 */
  open(src: string, record: Table): Promise<World>;
  /** 换上这一份；`null` 是读不出来，什么也不摆。 */
  show(world: World | null): void;
  /** 回到现在的那一份。 */
  hide(): void;
  redraw(): void;
  notify(text: string): void;
}

export function connectVersions({ chrome, history, code, table, onTable, open, show, hide, redraw, notify }: VersionsHost): Versions {
  const viewer = createVersionViewer<{ world: World; table: Table; n: number }, Difference, never>({
    noun: '模型',
    origin: '打开时的版本',
    async load(from, n) {
      const paths = Object.keys(await from.files(n)).filter((path) => path.startsWith(PREFIX));
      const record = new Map(await Promise.all(paths.map(async (path) => [path.slice(PREFIX.length), JSON.parse(await from.read(n, path))] as const))) as Table;
      return { world: await open(modelOf(record).src, record), table: record, n };
    },
    show: (content) => show(content?.world ?? null),
    hide,
    differences: (content) => differencesOf(code, content.table, table()),
    // 现在多出来的旧画面上没有、一件都说不出的没处描：写在哪一版后面。
    unlit(differences) {
      const added = differences.filter((one) => one.kind === 'added').length;
      if (added > 0) return `现在多出 ${added} 件`;
      return differences.some((one) => one.kind === 'file') ? '说不出改了哪几件' : null;
    },
    onNow: onTable,
    describe: (version: HistoryVersion & { summary?: { say?: string } }) => version.summary?.say ?? '',
    notify: ({ title, description }) => notify(description ? `${title}：${description}` : title),
  });
  const { store } = viewer;
  const stops = [connectVersionViewer(chrome, viewer, { restore: false }), store.subscribe(redraw)];
  viewer.start(history);
  return {
    viewing: () => store.getState().viewing !== null,
    n: () => store.getState().viewing?.n ?? null,
    painted: () => store.getState().content?.n ?? null,
    blank: () => (store.getState().viewing ? store.getState().error : null),
    loading: () => store.getState().loading,
    differs() {
      const { viewing, comparing, differences } = store.getState();
      return viewing && comparing ? differences.flatMap((one) => (one.kind === 'changed' || one.kind === 'unsure' ? [one.part] : [])) : [];
    },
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
