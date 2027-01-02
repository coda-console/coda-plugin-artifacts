// 已修改（Coda Artifacts）：新增文件。见 vendor/open-artifacts/CHANGES.md。
/**
 * 看旧版本时三维交给公用控制器（editor-kit 的 collab/version-viewer.ts）的那几样：翻到哪一版，就取那一版的原件画出来看。
 * 「和现在比」两边都拿版本记录里的整份零件表（页面照原件现算的那一份没有形状指纹，拿来比会件件「变了」）。
 * 这里不动画面穿什么：那一版记下的表原样交出去，穿在哪只有 main.ts 的 rewear 定。
 */
import type { Chrome } from '@openartifactsai/editor-kit/chrome';
import { connectVersionViewer, createVersionViewer } from '@openartifactsai/editor-kit/versions';
import type { HistoryCapability, HistoryVersion } from '@openartifactsai/runtime';
import { MODEL, modelOf, type ModelCode, type PartData, type Table } from './host.ts';
import type { World } from './world.ts';

const PREFIX = 'db/';

/** 和现在不一样的一处。`changed`、`unsure` 的号是那一版的，`added` 的是现在的；`file`：文件换过，一件都说不出来；`unchecked`：两版认法不同，有几项没比，`note` 是那句话。 */
export type Difference = { part: string; kind: 'changed' | 'unsure' | 'added' } | { kind: 'file' } | { kind: 'unchecked'; note: string };

/** 从它往上一路的几件。 */
function above(table: Table, id: string): string[] {
  const out: string[] = [];
  for (let up = (table.get(id) as PartData).up; up !== null; up = (table.get(out.at(-1)!) as PartData).up) out.push(`parts/${up}`);
  return out;
}

/** 两版零件表比出要给人看的那几处：差在哪和助手比两版是同一份（`code.compare`），这里只去掉「跟着底下变了的」上层。 */
export function differencesOf(code: ModelCode, before: Table, after: Table): Difference[] {
  const { added, unsure, changed, model, note } = code.compare(before, after);
  const listed = changed.filter((one) => one.fields?.length || one.moved); // 只换了号的不算；只是挪了的没有 `fields`
  // 表里的包围盒、面数、指纹都连底下的一起算：上层这几项变了，底下已经列了一件的，就是跟着它变的。
  const covered = new Set<string>();
  for (const { part } of [...listed, ...unsure]) for (const up of above(before, part)) covered.add(up);
  // 现在多了件的那几层，面数一定变了，都在 `changed` 里：照它认回那一版的号。
  const from = new Map(changed.map(({ part, to }) => [to ?? part, part]));
  const grown = new Set<string>();
  for (const { part } of added) for (const up of above(after, part)) {
    grown.add(up);
    const was = from.get(up);
    if (was !== undefined) covered.add(was);
  }
  // 它自己的事照样列：自己挪了、改了名、自己那几种料换了样。整个模型也是上层，同一个问法。
  let worn: readonly [Table, Table] | undefined;
  const dressed = (from: string, to = from): boolean => {
    const [then, now] = (worn ??= [code.edit.nowOf(before), code.edit.nowOf(after)]);
    return JSON.stringify((then.get(from) as PartData).looks) !== JSON.stringify((now.get(to) as PartData).looks);
  };
  const itself = (one: (typeof listed)[number]): boolean => Boolean(one.moved) || Boolean(one.fields?.includes('name')) || dressed(one.part, one.to);
  const out: Difference[] = [
    // 整个模型挪了、它自己那几片换了样：件件相对上一层都没动，只有它自己说得出来。
    ...(model?.includes('moved') || (model?.includes('finish') && dressed(MODEL)) ? [{ part: MODEL, kind: 'changed' as const }] : []),
    ...listed.filter((one) => !covered.has(one.part) || itself(one)).map(({ part }) => ({ part, kind: 'changed' as const })),
    ...unsure.map(({ part }) => ({ part, kind: 'unsure' as const })),
    ...added.filter(({ part }) => !grown.has(part)).map(({ part }) => ({ part, kind: 'added' as const })),
  ];
  if (out.length === 0 && modelOf(before).src !== modelOf(after).src) out.push({ kind: 'file' });
  if (note !== undefined) out.push({ kind: 'unchecked', note });
  return out;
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
  /** 去看第 `n` 版。 */
  open(n: number): void;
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
  /** 换上这一份，穿那一版记下的表；`null` 是读不出来，什么也不摆。 */
  show(world: World | null, record: Table | null): void;
  /** 回到现在的那一份。 */
  hide(): void;
  /** 要回到这一版了，`src` 是它的原件：手上和路上的改动都有了准话就回 true，等不到回 false。 */
  restoring(src: string): Promise<boolean>;
  redraw(): void;
  notify(text: string): void;
}

export function connectVersions({ chrome, history, code, table, onTable, open, show, hide, restoring, redraw, notify }: VersionsHost): Versions {
  const viewer = createVersionViewer<{ world: World; table: Table; n: number }, Difference, never>({
    noun: '模型',
    origin: '打开时的版本',
    async load(from, n) {
      const paths = Object.keys(await from.files(n)).filter((path) => path.startsWith(PREFIX));
      const record = new Map(await Promise.all(paths.map(async (path) => [path.slice(PREFIX.length), JSON.parse(await from.read(n, path))] as const))) as Table;
      return { world: await open(modelOf(record).src, record), table: record, n };
    },
    show: (content) => show(content?.world ?? null, content?.table ?? null),
    hide,
    // 「回到这一版」之前：还有一步在路上就写，那一步会落在恢复出来的那一版上。
    async settle() {
      if (!(await restoring(modelOf(viewer.store.getState().content!.table).src))) throw new Error('还有没保存的改动，存好以后再点一次。');
    },
    differences: (content) => differencesOf(code, content.table, table()),
    // 现在多出来的旧画面上没有、一件都说不出的没处描：写在哪一版后面。
    unlit(differences) {
      const added = differences.filter((one) => one.kind === 'added').length;
      if (added > 0) return `现在多出 ${added} 件`;
      if (differences.some((one) => one.kind === 'unchecked')) return '有几项没比';
      return differences.some((one) => one.kind === 'file') ? '说不出改了哪几件' : null;
    },
    onNow: onTable,
    describe: (version: HistoryVersion & { summary?: { say?: string } }) => version.summary?.say ?? '',
    notify: ({ title, description }) => notify(description ? `${title}：${description}` : title),
  });
  const { store } = viewer;
  /** 底边那一条只放得下几个字：没比的是哪几项，开「和现在比」时整句说一遍。 */
  let said: number | null = null;
  const explain = (): void => {
    const { comparing, viewing, differences } = store.getState();
    const unchecked = comparing ? differences.find((one) => one.kind === 'unchecked') : undefined;
    if (unchecked && said !== viewing!.n) notify(unchecked.note);
    said = unchecked ? viewing!.n : null;
  };
  const stops = [connectVersionViewer(chrome, viewer), store.subscribe(redraw), store.subscribe(explain)];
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
    open: (n) => void viewer.show(n),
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
