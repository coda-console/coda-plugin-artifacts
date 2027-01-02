// 已修改（Coda Artifacts）：新增文件。见 vendor/open-artifacts/CHANGES.md。
/**
 * 音乐上的可调面板（docs/runtime.md 第 4 节）：和格式无关的都在 editor-kit 的 proposals.ts，这里是音乐自己的那几样。
 *
 * - 算法交出的是一张动作单子，变成文档的那一步是宿主的 `code.asked`，和采纳时模块用的是同一份；效果盖在现在的编排上画、放（`tracks.lay`），不写。
 * - 单子里的地址照着哪几版，那几版先取到手才算：没取到不是算不出来。
 * - 采纳由模块记进人那一栈，撤一次整个退回，这里不占撤销的位置。
 *
 * 不碰页面。同时只开一块。
 */
import type { JsonRecord, MusicLaid, Proposal, ProposalArtifact, ProposalChanges, ProposalControl, ProposalInputs, ProposalsCapability, TracksCapability } from '@openartifactsai/runtime';
import {
  adoptedElsewhere, adoptionBook, delay, goneFrom, overtake, panelStore, ProposalPanel, sameJson, watchRevoked, writtenOver, type AdoptionOf, type Docs, type PanelState, type ProposalFormat,
} from '@openartifactsai/editor-kit/proposals';
import type { DockPanel } from '@openartifactsai/editor-kit/tune';

export interface MusicPanels {
  /** 打开这一块，原来开着的关掉；已经不在了是 `null`。 */
  open(id: string, changed: () => void): DockPanel | null;
  /** 正盖着效果的那一块叫什么；没有是 `null`。 */
  trying(): string | null;
  forget(ids: readonly string[]): void;
  stop(): void;
}
export interface PanelsHost {
  host: ProposalsCapability;
  tracks: TracksCapability;
  /** 没在放时点了一个方案：从它说的那一段前面放起。那一段就在开头，要等换过去再放的，回 `false`。 */
  start(thread: string): boolean;
}

type Documents = ReadonlyMap<string, unknown>;
/** 接连采纳的几次，各改了哪几份，改之前、之后是什么样。 */
interface MusicAdoption extends AdoptionOf { turns: readonly { before: Documents; after: Documents }[] }

const AGAIN_MS = [250, 500, 1000, 2000, 5000] as const;
const TRACK = 'tracks/';
const mapOf = (docs: Docs): Documents => new Map(Object.entries(docs));
const other = (a: unknown, b: unknown): boolean => a !== b && !sameJson(a, b);
/** `before` 到 `after` 要写的；一样的不在里面。 */
function between(before: Docs, after: Docs): ProposalChanges {
  const paths = [...new Set([...Object.keys(before), ...Object.keys(after)])];
  return Object.fromEntries(paths.filter((path) => other(before[path], after[path])).map((path) => [path, after[path] ?? null])) as ProposalChanges;
}
/** 拨着的：还是那个方案，改的是多少。别的控件换一格就是换了一个方案。 */
const dialled = ({ kind }: ProposalControl): boolean => kind === 'slider' || kind === 'stepper' || kind === 'pad';

class OpenPanel extends ProposalPanel<MusicAdoption> {
  begin(): void {
    this.start();
  }
  tell(problem: string | null): void {
    if (this.state.problem !== problem) this.patch({ problem });
  }
  /** 正画着的是哪一个方案：拨了多少不算。 */
  called(): string {
    const { inputs } = this.shown ?? this.state;
    return JSON.stringify([this.proposal.id, ...this.proposal.controls.filter((one) => !dialled(one)).map(({ id }) => inputs[id])]);
  }
}

export function createPanels({ host, tracks, start }: PanelsHost): MusicPanels {
  const { asked } = tracks.code;
  const words = tracks.words as unknown as ProposalFormat<MusicAdoption>['words'] & { cut: string; unfetched: string };
  const listed = (id: string): Proposal | undefined => host.list().find((one) => one.id === id);
  const states = new Map<string, PanelState>();
  const listeners = new Set<() => void>();
  const tell = (): void => {
    for (const listener of [...listeners]) listener();
  };
  const store = panelStore((id) => states.get(id), (id, state) => {
    states.set(id, state);
    tell();
  }, (id) => listed(id) !== undefined);

  let taken: { from: Documents; artifact: ProposalArtifact } | null = null;
  const now = (): ProposalArtifact | null => {
    if (!tracks.ready() || tracks.readOnly()) return null;
    const from = tracks.documents();
    if (taken?.from !== from) taken = { from, artifact: { docs: Object.fromEntries(from) as unknown as ProposalArtifact['docs'], boxes: {} } };
    return taken.artifact;
  };

  let open: OpenPanel | null = null;
  let theirs = 0;
  /** 正盖着的是哪一块的、盖的什么。 */
  let shown: { by: string; laid: MusicLaid } | null = null;
  /** 点了一个方案，等它画出来就放。 */
  let owed = false;
  /** 点了一个方案，替人从那一处前面放起来了，那个方案还没画出来。 */
  let begun = false;
  const played = (): void => {
    if (!owed) return;
    owed = false;
    tracks.play(0);
  };
  const clear = (by: string): void => {
    if (shown && shown.by !== by) return;
    if (shown) {
      shown = null;
      host.cleared?.();
      tracks.lay(null, false, begun);
    }
    begun = false;
    played();
  };

  /** 每一块面板的地址照着的那几版；没取齐的不在里面。 */
  const given = new Map<string, ReadonlyMap<number, Documents | undefined>>();
  /** 取齐了才算；取不到的隔一会儿再要，开着就一直要。 */
  async function fetched(panel: OpenPanel): Promise<void> {
    const { proposal } = panel;
    for (let tries = 0; open === panel && !given.has(proposal.id); tries += 1) {
      try {
        given.set(proposal.id, new Map(await Promise.all(asked.versions(proposal).map(async (version) => [version, await tracks.past(version)] as const))));
      } catch {
        if (open !== panel) return;
        panel.tell(words.unfetched);
        await delay(AGAIN_MS[Math.min(tries, AGAIN_MS.length - 1)]!);
      }
    }
    if (open !== panel) return;
    panel.tell(null);
    panel.begin();
  }

  const turnOf = (before: Docs, after: Docs): MusicAdoption['turns'][number] => {
    const paths = Object.keys(between(before, after));
    const only = (docs: Docs): Documents => new Map(paths.flatMap((path) => (path in docs ? [[path, docs[path]]] : [])));
    return { before: only(before), after: only(after) };
  };
  const levelOf = (track: unknown): unknown[] => {
    const { gain = null, mute = null } = (track ?? {}) as { gain?: unknown; mute?: unknown };
    return [gain, mute];
  };
  /** 采纳改的那几处还是它改成的：加的步都在、去掉的都不在，音量静音没再动过。 */
  const stands = ({ turns }: MusicAdoption, docs: Docs): boolean => {
    const made = new Map(turns.flatMap(({ before, after }) => [...new Set([...before.keys(), ...after.keys()])].map((path) => [path, after.get(path)] as const)));
    return [...made].every(([path, after]) => (path.startsWith(TRACK) ? sameJson(levelOf(docs[path]), levelOf(after)) : path in docs === (after !== undefined)));
  };

  const formatOf = (id: string): ProposalFormat<MusicAdoption> => ({
    now: () => (id === '' || given.has(id) ? now() : null),
    last: () => taken?.artifact ?? null,
    tidy: (docs) => docs,
    ownChange: (own, before, after) => ({ ...own, turns: [turnOf(before, after)] }),
    adoptionOf: ({ version, inputs }, before, after, earlier) => ({ version, inputs, turns: [...(earlier?.turns ?? []), turnOf(before, after)] }),
    standing: (adoptions, docs) => adoptions.findLast((one) => stands(one, docs)),
    startOf({ turns }, at) {
      const { documents } = asked.takenBack(mapOf(at.docs), turns);
      return documents ? { docs: Object.fromEntries(documents) as unknown as Docs, boxes: {} } : at; // 去不掉的，照现在的样子起
    },
    overNow: (changes, { artifact }, at) => between(at.docs, writtenOver(artifact.docs, changes)),
    settle: (docs, changes) => asked.settle({ v: listed(id)?.givenVersion, at: (version) => given.get(id)?.get(version) })(docs, changes),
    show(changes) {
      if (open?.proposal.id !== id) return;
      if (Object.keys(changes).length === 0) return clear(id);
      const which = open.called();
      if (shown?.laid.which !== which || !sameJson(shown.laid.changes, changes)) {
        shown = { by: id, laid: { changes: changes as Readonly<Record<string, JsonRecord | null>>, which, gone: words.cut } };
        tracks.lay(shown.laid, true, begun);
      }
      begun = false;
      played();
    },
    clear: () => clear(id),
    settleEdits: () => tracks.settled(),
    caughtUp: () => tracks.caughtUp() && (tracks.version() ?? undefined) === host.version(),
    theirs: () => theirs,
    begin: () => ({
      adoption: (own, before, after, earlier) => ({ ...own, turns: [...(earlier?.turns ?? []), turnOf(before, after)] }),
      land: async () => {},
      drop() {},
    }),
    words,
  });
  const base = formatOf('');
  const book = adoptionBook(base, store);
  let before = host.list();
  let stopped = false;
  /** 撤掉了、又重做了：只看工程现在的样子。 */
  const revoke = (): void => watchRevoked({ format: base, store, host: () => (stopped ? null : host) }, host.list());
  let judged = tracks.documents();

  const stops = [
    tracks.onChange(({ agent }) => {
      if (agent) theirs += 1;
      if (tracks.documents() === judged) return; // 盖上、走带动了一下也叫，和面板没关系
      judged = tracks.documents();
      open?.changed();
      revoke();
    }),
    host.onChange(() => {
      const proposals = host.list();
      const gone = goneFrom(before, proposals);
      book.forget(gone);
      for (const id of gone) {
        states.delete(id);
        given.delete(id);
      }
      adoptedElsewhere(store, Object.fromEntries(states), before, proposals, (proposal) => {
        if (open?.proposal.id === proposal.id) void open.settleRest();
      });
      before = proposals;
      overtake(book);
      revoke();
      tell();
    }),
  ];
  revoke();

  const shut = (): void => {
    const panel = open;
    owed = begun = false;
    panel?.close();
    if (panel) clear(panel.proposal.id);
    open = null;
    listeners.clear();
  };

  return {
    open(id, changed) {
      shut();
      const proposal = listed(id);
      if (!proposal) return null;
      const panel = new OpenPanel(proposal, { format: formatOf(id), store, book, host: () => host });
      open = panel;
      listeners.add(changed);
      void fetched(panel);
      let { state } = panel;
      return {
        state: () => (listed(id) ? (state = panel.state) : state), // 已经不在清单里的，关掉之前还是最后的样子
        enabled: (control, inputs) => host.isEnabled(id, control, inputs),
        stands: () => panel.state.adopted !== null && sameJson(panel.state.adopted, panel.state.last?.inputs),
        restChanges: () => panel.restChanges(),
        asides: () => panel.asides,
        set(control, value) {
          const one = proposal.controls.find((each) => each.id === control);
          // 声音要在手点下去的这一下里起：iPhone 上等算完再放，就放不出来了。
          if (one?.kind === 'choice' && !panel.state.busy && !tracks.state().playing && other(panel.state.inputs[control], value)) {
            begun = start(proposal.thread);
            owed = !begun;
          }
          panel.touch([control]);
          panel.set({ ...panel.state.inputs, [control]: value } as ProposalInputs);
        },
        preset(inputs: ProposalInputs) {
          panel.touch(Object.keys(inputs));
          panel.set({ ...panel.state.inputs, ...inputs });
        },
        hold(on) {
          if (!on && shown) tracks.lay(shown.laid); // 松手：听的不用再等
        },
        adopt: () => void panel.adopt(),
        reset() {
          if (!panel.state.busy) panel.reset();
        },
        close() {
          if (open === panel) shut();
        },
      };
    },
    trying: () => (shown === null ? null : listed(shown.by)?.title ?? ''),
    forget(ids) {
      for (const id of ids) states.delete(id);
    },
    stop() {
      stopped = true;
      shut();
      for (const stop of stops) stop();
    },
  };
}
