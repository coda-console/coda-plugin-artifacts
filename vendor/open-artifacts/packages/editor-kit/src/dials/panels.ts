// 已修改（Coda Artifacts）：新增文件。见 vendor/open-artifacts/CHANGES.md。
/**
 * 内容是一份份文档、切得成项的格式上的可调面板（docs/runtime.md 第 4 节）：面板自己怎么走在 proposals.ts，这里是这几种格式一样的那一层。
 *
 * - 效果只盖在画面上（{@link PanelFormat.cover}），不写。采纳由模块记进人那一栈，撤一次整个退回，这里不占撤销的位置。
 * - 采纳过的面板照那几处现在的数停（{@link Changes.follow}）。
 *
 * 不碰页面。同时只开一块。
 */
import type { JsonRecord, Proposal, ProposalArtifact, ProposalChanges, ProposalInputs, ProposalsCapability, ProposalSettle } from '@openartifactsai/runtime';
import {
  adoptedElsewhere, adoptionBook, delay, goneFrom, overtake, panelStore, ProposalPanel, restOf, watchRevoked, writtenOver, type PanelState, type ProposalFormat,
} from '../proposals.ts';
import type { DockPanel } from '../tune/dock.ts';
import { changesBetween, changesOf, type ItemAdoption, type ItemCode } from './changes.ts';
import { same } from './same.ts';

/** 面板算的那份内容，从哪儿来。 */
export interface PanelSource {
  ready(): boolean;
  /** 只能看的说为什么；能改是 `null`。 */
  readOnly(): unknown;
  /** 现在的每一份：没变就还是同一个对象。 */
  docs(): ReadonlyMap<string, object>;
  version(): number | null;
  settled(): Promise<boolean>;
  caughtUp(): boolean;
  /** `agent`：有就是别人刚改的。 */
  onChange(listener: (event: { agent?: unknown }) => void): () => void;
  words: Readonly<Record<string, string>>;
  /** 这块面板照着出的那份内容整个换过了，不能再用：说给人的那一句；还能用是 `null`。不给就是一直能用。 */
  ended?(proposal: Proposal): string | null;
}

type Boxes = ProposalArtifact['boxes'];
/** 盖着的是哪一块面板、照哪组取值算的。 */
export interface Drawn { proposal: Proposal; inputs: ProposalInputs }
/** 格式自己的几个小函数。采纳改了哪几处、怎么退、怎么接着拨，照它怎么切成项（{@link ItemCode}）由公用的算。`G`：{@link fetch} 取来的。 */
export interface PanelFormat<G = unknown> extends ItemCode {
  /** 一条路径是画面上的哪一样：描边、选中、带到眼前都叫这个号。 */
  idOf(path: string): string;
  /**
   * 每样东西占哪儿，算法拿去对齐，样子由格式定。`had` 是给过的：照旧留着，不来回差一点。`whole`：都量到了；没有就等会儿再问一遍。
   * 不给就是没有框。
   */
  boxes?(docs: ReadonlyMap<string, object>, had: Boxes): { boxes: Boxes; whole: boolean };
  /** 框和内容现在怎样不相干（照原样量的）：从采纳前的样子算起时也拿得到。不给就是跟着内容变，那时没有框。 */
  still?: boolean;
  /** 开始算之前要先取到手的，取来的交给 `settle`；取不到就抛，面板说 `words.unfetched`，隔一会儿再要，这时不算。不给就是没有要取的。 */
  fetch?(proposal: Proposal): Promise<G>;
  /** 写进去会是什么样，写不进的说为什么。`proposal`：算的是哪一块。`landed`：不是算法交出来的，是接在现在上面的那一份（{@link ProposalFormat.landed}），上次采纳的在里头改了、去掉了。 */
  settle(docs: ReadonlyMap<string, JsonRecord>, changed: ReadonlyMap<string, JsonRecord | null>, proposal: Proposal, fetched: G, landed?: boolean): ReturnType<ProposalSettle>;
  /** 把效果盖在现在的内容上，`null` 收起来。不写。 */
  cover(changes: ProposalChanges | null, drawn?: Drawn): void;
  /** 算完了、没有什么可盖：换到的那一格和现在一样，或者算不出来。盖着的已经收了。 */
  bare?(): void;
}

export interface Panels {
  /** 打开这一块，原来开着的关掉；已经不在了是 `null`。 */
  open(id: string, changed: () => void): DockPanel | null;
  /** 效果正画在画面上的那一块叫什么；没有是 `null`。 */
  trying(): string | null;
  /** 停在控件上时描出来的那几样。 */
  lit(): readonly string[];
  /** 这一块上次采纳动的是哪几样；没采纳过是空的。 */
  about(id: string): readonly string[];
  forget(ids: readonly string[]): void;
  stop(): void;
}

/** 没取到的隔这么久再要。 */
const AGAIN_MS = [250, 500, 1000, 2000, 5000] as const;

class OpenPanel extends ProposalPanel<ItemAdoption> {
  begin(): void {
    this.sit();
    this.start();
  }

  tell(problem: string | null): void {
    if (this.state.problem !== problem) this.patch({ problem });
  }

  /** 画着的照的是哪组取值；只是先看一眼的不算。 */
  drawnAt(): ProposalInputs {
    return (this.shown ?? this.state).inputs;
  }

  /** 照现在的内容停好；人没拨过的才动。 */
  sit(): void {
    const { format } = this.deps;
    const now = format.now();
    const here = now ? format.follow!(this.proposal, now) : {};
    const { adopted, inputs, touched = [], busy } = this.state;
    if (busy || Object.keys(here).length === 0) return;
    const measured = { ...this.state.measured, ...here };
    this.patch({ measured, inputs: { ...restOf(this.proposal, adopted, measured), ...Object.fromEntries(touched.filter((id) => id in inputs).map((id) => [id, inputs[id]])) } });
  }
}

/** `redraw`：描的换了。`learned`：{@link Panels.about} 的回答是问来的，问到了叫一声：选着那一样的几处要再看一遍。 */
export function createPanels<G = unknown>(host: ProposalsCapability, source: PanelSource, format: PanelFormat<G>, redraw: () => void, learned: () => void): Panels {
  const { idOf, cover } = format;
  const { ownChange, adoptionOf, startOf, stands, follow, touched, landed } = changesOf(format);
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

  let taken: { from: ReadonlyMap<string, object>; artifact: ProposalArtifact; whole: boolean } | null = null;
  const now = (): ProposalArtifact | null => {
    if (!source.ready() || source.readOnly()) return null;
    const from = source.docs();
    if (taken?.from === from && taken.whole) return taken.artifact;
    const { boxes, whole } = format.boxes?.(from, taken?.from === from ? taken.artifact.boxes : {}) ?? { boxes: {}, whole: true };
    if (taken?.from !== from) taken = { from, whole, artifact: { docs: Object.fromEntries(from) as unknown as ProposalArtifact['docs'], boxes } };
    else if (Object.keys(boxes).length > Object.keys(taken.artifact.boxes).length) taken = { from, whole, artifact: { ...taken.artifact, boxes } };
    return taken.artifact;
  };
  /** 每一块采纳改了哪几处：手上最晚的那一次。 */
  const learnt = new Map<string, ItemAdoption>();
  /** 最近一次采纳的；手上的比清单里的旧，就当还不知道。这一页刚采纳的会比清单先到。 */
  const latest = ({ id, adopted }: Proposal): ItemAdoption | undefined => {
    const own = learnt.get(id);
    return own && own.version >= (adopted.at(-1)?.version ?? 0) ? own : undefined;
  };
  async function learn(id: string): Promise<void> {
    const proposal = listed(id);
    const last = proposal?.adopted.at(-1);
    if (!last || latest(proposal!)) return;
    const states = await host.statesOf(last.operation).catch(() => null);
    const now = listed(id);
    if (!states || !now || now.adopted.at(-1)?.operation !== last.operation || latest(now)) return; // 问着的时候又采纳了：那一次另问着，这一份不要
    learnt.set(id, ownChange(last, states.before, states.after));
    if (open?.proposal.id === id) open.sit();
    learned();
  }

  let open: OpenPanel | null = null;
  /** 每一块要先取到手的。 */
  const fetched = new Map<string, G>();
  const had = (id: string): boolean => !format.fetch || fetched.has(id);
  async function fetchFor(panel: OpenPanel): Promise<void> {
    const { proposal } = panel;
    for (let tries = 0; open === panel && !had(proposal.id); tries += 1) {
      try {
        fetched.set(proposal.id, await format.fetch!(proposal));
      } catch {
        if (open !== panel) return;
        panel.tell(source.words['unfetched'] ?? null);
        await delay(AGAIN_MS[Math.min(tries, AGAIN_MS.length - 1)]!);
      }
    }
    if (open !== panel) return;
    panel.tell(null);
    panel.begin();
  }
  let theirs = 0;
  let shown: string | null = null;
  let lit: readonly string[] = [];
  let unlit: ReturnType<typeof setTimeout> | undefined;
  const light = (ids: readonly string[], ms?: number): void => {
    clearTimeout(unlit);
    if (ms !== undefined && ids.length > 0) unlit = setTimeout(() => light([]), ms);
    if (same(ids, lit)) return;
    lit = ids;
    redraw();
  };
  const clear = (by: string): void => {
    if (shown !== null && shown !== by) return;
    if (shown !== null) {
      shown = null;
      host.cleared?.();
      cover(null);
    }
    format.bare?.();
  };

  /** 停了的那一块说的话。 */
  const ended = (id: string): string | null => {
    const proposal = listed(id);
    return (proposal && source.ended?.(proposal)) ?? null;
  };

  const sideOf = (id: string): ProposalFormat<ItemAdoption> => {
    const keep = (adoption: ItemAdoption): ItemAdoption => {
      if (id !== '') learnt.set(id, adoption);
      return adoption;
    };
    return {
      now: () => (ended(id) === null && (id === '' || had(id)) ? now() : null),
      last: () => taken?.artifact ?? null,
      tidy: (docs) => docs,
      ownChange, adoptionOf,
      startOf: (adoption, at) => ({ ...startOf(adoption, at), ...(format.still ? { boxes: at.boxes } : {}) }),
      standing: (adoptions, docs) => adoptions.findLast((one) => stands(one, docs)),
      follow(proposal, { docs }) {
        const own = book.standing(proposal.id, docs) ?? (book.told(proposal.id) || store.panelOf(proposal).revoked ? undefined : latest(proposal)); // 账还没问到的，先照最近一次
        return own ? follow(proposal, own, docs) : {};
      },
      landed: (rest, changes, { artifact, adoption }, at, picked) => landed(adoption, artifact.docs, rest, changes, at.docs, picked),
      overNow: (changes, { artifact }, at) => changesBetween(at.docs, writtenOver(artifact.docs, changes)),
      settle: (docs, changed, over) => format.settle(docs, changed, listed(id) ?? open!.proposal, fetched.get(id) as G, over),
      show(changes) {
        if (open?.proposal.id !== id) return;
        if (Object.keys(changes).length === 0) return clear(id);
        shown = id;
        cover(changes, { proposal: open.proposal, inputs: open.drawnAt() });
      },
      clear: () => clear(id),
      outline(what) {
        if (!what) return light([]), 0;
        const { from, to, over: { docs } } = what;
        const looks = (changes: ProposalChanges, path: string): unknown => (path in changes ? changes[path] : docs[path]);
        const ids = [...new Set([from, ...to].flatMap(Object.keys))].filter((path) => to.some((one) => !same(looks(one, path), looks(from, path)))).map(idOf);
        light(ids, what.ms);
        return ids.length;
      },
      settleEdits: () => source.settled(),
      caughtUp: () => source.caughtUp() && (source.version() ?? undefined) === host.version(),
      theirs: () => theirs,
      begin: () => ({
        adoption: (own, before, after, earlier) => keep(adoptionOf(own, before, after, earlier)),
        land: async () => {},
        drop() {},
      }),
      words: source.words as unknown as ProposalFormat<ItemAdoption>['words'],
    };
  };
  const base = sideOf('');
  const book = adoptionBook(base, store);
  let before = host.list();
  let heard = host.version();
  let stopped = false;
  /** 撤掉了、又重做了：清单上跟着变。 */
  const revoke = (): void => watchRevoked({ format: base, store, host: () => (stopped ? null : host) }, host.list());
  let judged = source.docs();

  const stops = [
    source.onChange(({ agent }) => {
      if (agent) theirs += 1;
      if (open && ended(open.proposal.id) !== null) {
        open.putAside(null); // 算好的、正停着看的、「可以采纳」一起作废
        clear(open.proposal.id);
        light([]); // 描着的是换过以前的那几样
      } else if (open && (open.state.hidden || (open.state.ready && shown !== open.proposal.id))) {
        // 又换回来了：照旋钮停着的重新算，画出来了才点得着。停下时正采纳着的那一次，作废的留到这时。
        open.putAside(null);
        open.set(open.state.inputs);
      }
      open?.changed();
      if (source.docs() === judged) return;
      judged = source.docs();
      open?.sit();
      revoke();
    }),
    host.onChange(() => {
      const proposals = host.list();
      const gone = goneFrom(before, proposals);
      book.forget(gone);
      for (const id of gone) {
        states.delete(id);
        fetched.delete(id);
      }
      adoptedElsewhere(store, Object.fromEntries(states), before, proposals, (proposal) => {
        if (open?.proposal.id === proposal.id) void open.settleRest();
      });
      before = proposals;
      for (const { id } of proposals) void learn(id);
      if (host.version() !== heard) {
        heard = host.version();
        if (open && listed(open.proposal.id)?.adopted.length) void open.heard();
      }
      overtake(book);
      revoke();
      tell();
    }),
  ];
  for (const { id } of before) void learn(id);
  revoke();

  const shut = (): void => {
    const panel = open;
    panel?.close();
    if (panel) clear(panel.proposal.id);
    open = null;
    light([]);
    listeners.clear();
  };

  return {
    open(id, changed) {
      shut();
      const proposal = listed(id);
      if (!proposal) return null;
      const panel = new OpenPanel(proposal, { format: sideOf(id), store, book, host: () => host });
      open = panel;
      listeners.add(changed);
      if (had(id)) panel.begin();
      else void fetchFor(panel);
      let { state } = panel;
      return {
        state: () => (listed(id) ? (state = panel.state) : state), // 已经不在清单里的，关掉之前还是最后的样子
        enabled: (control, inputs) => host.isEnabled(id, control, inputs),
        ended: () => ended(id),
        stands: () => panel.state.adopted !== null && same(panel.state.adopted, panel.state.last?.inputs),
        restChanges: () => panel.restChanges(),
        asides: () => panel.asides,
        set(control, value) {
          panel.touch([control]);
          panel.set({ ...panel.state.inputs, [control]: value });
        },
        preset(inputs: ProposalInputs) {
          panel.touch(Object.keys(inputs));
          panel.set({ ...panel.state.inputs, ...inputs });
        },
        hold: () => {},
        peek: (inputs) => panel.peek(inputs),
        name: (control, tap) => panel.name(control, tap),
        tapped: () => panel.tapped(),
        adopt() {
          if (ended(id) === null) void panel.adopt();
        },
        reset() {
          if (!panel.state.busy) panel.reset();
        },
        close() {
          if (open === panel) shut();
        },
      };
    },
    trying: () => (shown === null ? null : listed(shown)?.title ?? ''),
    lit: () => lit,
    about(id) {
      const proposal = listed(id);
      const last = proposal && latest(proposal);
      return [...new Set((last ? touched(last) : []).map(idOf))];
    },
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
