// 已修改（Coda Artifacts）：新增文件。见 vendor/open-artifacts/CHANGES.md。
/**
 * 看旧版本时音乐交给公用控制器（editor-kit 的 collab/version-viewer.ts）的那几样：翻到哪一版，就画那一版的编排、听那一版的声音。
 * 「回到这一版」也是公用的那一份：手上和路上的改动先有准话，再请模块恢复，记成这一页撤得回的一步；回不去的说模块那一句。
 * 单条录音只听只说，没有这一颗。开着「和现在比」时，眼前和耳边的一起在旧的、现在的两版之间切；
 * 差在哪、哪几块要标只问宿主的 `code.compared`，切过去停在哪、那一刻没有了怎么说是宿主换编排的那一处，这里都不另算。
 */
import type { Chrome } from '@openartifactsai/editor-kit/chrome';
import { connectVersionViewer, createVersionViewer } from '@openartifactsai/editor-kit/versions';
import type { HistoryCapability, HistoryVersion, MusicCompared, MusicPlan, MusicSpan, MusicSpot, TracksCapability } from '@openartifactsai/runtime';
import type { Differs, Mark } from './marks.ts';

export interface Past { n: number; documents: ReadonlyMap<string, unknown>; plan: MusicPlan }
export interface Versions {
  /** 眼前的旧版；眼前是现在的、还没取到是 `null`。 */
  past(): Past | null;
  /** 在看旧版，比着时切到了现在的也算。 */
  viewing(): boolean;
  /** 眼前是第几版；眼前是现在的是 `null`。 */
  n(): number | null;
  /** 开着「和现在比」：差在哪一句，另一版怎么叫；没开是 `null`。 */
  comparing(): { text: string; label: string } | null;
  /** 眼前这一边要标的几块。 */
  marks(): readonly Mark[];
  /** 换成另一版看、听。 */
  flip(): void;
  /** 读不出来的那句；读得出来是 `null`。 */
  blank(): string | null;
  /** 去看第 `n` 版。 */
  open(n: number): void;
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

const KINDS = [['gone', '没了'], ['moved', '挪了'], ['more', '多了']] as const;
/** 两版差在哪，一句。 */
export function differsWords({ spots, levels, unsure }: MusicCompared): string {
  const all = KINDS.flatMap(([kind, word]) => {
    const many = spots.filter((spot) => spot.kind === kind).length;
    return many > 0 ? [`${word} ${many} 段`] : [];
  });
  const which = [levels.some(({ was, now }) => was.times !== now.times) && '音量', levels.some(({ was, now }) => was.mute !== now.mute) && '静音'].filter(Boolean);
  if (levels.length > 0) all.push(`${levels.length} 条轨的${which.join('、')}改过`);
  if (unsure) all.push('音乐换过，有对不上的');
  return all.length > 0 ? all.join('　') : '和现在一样';
}
/** 一边要标的几块。看旧的：没了的、挪走的；看现在的：没了的留下的空或者那道缝、多了的、挪来的。后画的压在上面。 */
export function differsMarks({ spots }: MusicCompared, side: 'was' | 'now'): Mark[] {
  const where = (spot: MusicSpot): readonly MusicSpan[] => (spot.kind === 'gone' && side === 'now' ? spot.left! : spot[side] ? [spot[side]] : []);
  const of = (look: Differs): Mark[] => spots.filter(({ kind }) => kind === look).map((spot) => ({
    look, targets: where(spot).flatMap((now) => (spot.tracks ? spot.tracks.map((track) => ({ track, now })) : [{ now }])),
  }));
  return [...of('gone'), ...of('more'), ...of('moved')].filter(({ targets }) => targets.length > 0);
}

export function connectVersions({ chrome, history, tracks, alone = false, changed, all, entered, notify }: {
  chrome: Chrome; history: HistoryCapability; tracks: TracksCapability;
  /** 单条录音：改不了，也就恢复不了。 */
  alone?: boolean;
  /** 眼前换了一份：重画。 */
  changed(): void;
  /** 看整首：标的几块不然在眼前以外。 */
  all(): void;
  entered(): void;
  notify(text: string): void;
}): Versions {
  /** 翻到的那一版，和眼前是它还是现在的。 */
  let [past, side]: [Past | null, 'was' | 'now'] = [null, 'was'];
  const put = (next: Past | null, to: 'was' | 'now' = 'was'): void => {
    [past, side] = [next, to];
    tracks.hear(to === 'was' ? next?.n ?? null : null, next !== null);
    changed();
  };
  /** 和现在差在哪。每帧都问，两边的文档没换就用上回的。 */
  let had: { was: unknown; now: unknown; found: MusicCompared; marks: { was: Mark[]; now: Mark[] } } | null = null;
  const compare = ({ documents }: Past): NonNullable<typeof had> => {
    const now = tracks.documents();
    if (had?.was !== documents || had.now !== now) {
      const found = tracks.code.compared(documents, now);
      had = { was: documents, now, found, marks: { was: differsMarks(found, 'was'), now: differsMarks(found, 'now') } };
    }
    return had;
  };
  const viewer = createVersionViewer<Past, unknown, never>({
    noun: '音乐',
    origin: '打开时的版本',
    load: (_, n) => fetched(tracks, n),
    show(content) {
      entered();
      put(content ?? null);
    },
    hide: () => put(null),
    // 还有一步在路上就写，那一步会落在恢复出来的那一版上。
    async settle() {
      if (!(await tracks.settled())) throw new Error('还有没保存的改动，存好以后再点一次。');
    },
    differences(content) {
      const { spots, levels, unsure } = compare(content).found;
      return [...spots, ...levels, ...(unsure ? ['unsure'] : [])];
    },
    onNow: (listener) => tracks.onChange(listener),
    describe: (version: HistoryVersion & { summary?: { say?: string } }) => version.summary?.say ?? '',
    notify: ({ title, description }) => notify(description ? `${title}：${description}` : title),
  });
  const { store } = viewer;
  const comparing = (): Past | null => (store.getState().viewing && store.getState().comparing ? past : null);
  /** 「和现在比」开了：看整首；关了，或者换了一版：眼前回到旧的。离开旧版由 `hide` 管。 */
  let was = false;
  const watch = (): void => {
    const { comparing: on, viewing } = store.getState();
    const turned = on !== was;
    was = on;
    if (turned && on) all();
    if (turned && !on && viewing && side === 'now') put(past);
    else changed();
  };
  const stops = [connectVersionViewer(chrome, viewer, { restore: !alone }), store.subscribe(watch)];
  viewer.start(history);
  return {
    past: () => (side === 'was' ? past : null),
    viewing: () => store.getState().viewing !== null,
    n: () => (side === 'was' ? store.getState().viewing?.n ?? null : null),
    comparing() {
      const one = comparing();
      return one && { text: differsWords(compare(one).found), label: side === 'was' ? '听现在的' : '听旧的' };
    },
    marks() {
      const one = comparing();
      return one ? compare(one).marks[side] : [];
    },
    flip() {
      const one = comparing();
      // 正在取另一版：取到了就换过去，这一下不算。
      if (one && !store.getState().loading) put(one, side === 'was' ? 'now' : 'was');
    },
    blank: () => (store.getState().viewing ? store.getState().error : null),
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
