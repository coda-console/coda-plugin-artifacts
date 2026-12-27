// 已修改（Coda Artifacts）：新增文件。见 vendor/open-artifacts/CHANGES.md。
/**
 * 参数文件上的可调面板（docs/runtime.md 第 4 节）：和格式无关的都在 editor-kit 的 proposals.ts，这里是参数文件自己的那几样。
 *
 * - 内容是一个参数一个文档；效果就是「哪几个参数会变成什么」，清单照着写 1800 → 3000，宿主拿去推给运行中的画面。
 * - 采纳是这一页撤销里的一步：提交前占住位置，写成了填上（参数能力的 `place`）。
 *
 * - 编号和参数同名的控件跟着参数现在的值停（{@link ParamsCapability.stops}）；人没拨过的不会把谁改的数写回去。
 * - 采纳全撤掉了就当没采纳过：页里的面板、浮窗、名字那一排说的都从这儿来（`watchRevoked`）。
 *
 * 不碰页面。同时只开一块。
 */
import type { CarriedPanel, ParamsCapability, Proposal, ProposalArtifact, ProposalChanges, ProposalInputs, ProposalsCapability } from '@openartifactsai/runtime';
import {
  adoptedElsewhere, adoptionBook, goesBy, goneFrom, overtake, panelStore, ProposalPanel, restOf, sameJson, watchRevoked, writtenOver, type Asides, type PanelState, type ProposalFormat,
} from '@openartifactsai/editor-kit/proposals';
import { adoptionOf, changesBetween, ownChange, stands, startOf, type TuneAdoption } from './changes.ts';

export interface TunePanel {
  proposal(): Proposal;
  state(): PanelState;
  subscribe(listener: () => void): () => void;
  isEnabled(control: string): boolean;
  /** 上次采纳改的还是那样。 */
  stands(): boolean;
  /** 停着的取值在现在的参数上有没有改动（只算不画）；`null`：这会儿算不出来。 */
  restChanges(): Promise<boolean | null>;
  /** 这会儿画面上的事：哪个拨过的控件不起作用、听谁的。 */
  asides(): Asides;
  /** 不知道采纳写进去没有时说什么。 */
  readonly unsure: string;
  /** 动几个控件（预设是一次好几个），效果跟着变。 */
  set(inputs: ProposalInputs): void;
  reset(): void;
  adopt(): Promise<void>;
  /** 收起效果，取值留着。 */
  dismiss(): void;
  close(): void;
}

export interface TunePanels {
  /** 打开这一块，原来开着的关掉；已经不在了是 `null`。 */
  open(id: string): TunePanel | null;
  /** 正试着的效果：路径 → 会变成的文档（`null`：没了）；没在试是 `null`。 */
  effect(): ProposalChanges | null;
  /** 那是哪一块的：它的名字；没在试是 `null`。 */
  trying(): string | null;
  onEffect(listener: () => void): () => void;
  /** 收起效果，取值留着；面板照样开着。 */
  dismiss(): void;
  /** 开着的这一块，连人拨过、正试着的那几个取值：弹成浮窗、从浮窗回来时带过去。没拨过的那边自己照内容停。 */
  carry(): CarriedPanel;
  /** 别处带来的：正开着就照着摆，没开就下次打开时照着摆。取值是 `null` 就是停回原处。 */
  bring(carried: CarriedPanel): void;
  /** 这几块停在哪不用记了（它们的批注处理掉了）。 */
  forget(ids: readonly string[]): void;
  close(): void;
}

class OpenPanel extends ProposalPanel<TuneAdoption> {
  begin(): void {
    this.sit();
    this.start();
  }

  /** 同名的控件马上照现在的内容停好。底下也会停，但要等版本记录、`start` 问完，或歇够一会儿：打开时先闪一下写死的数，撤销了滑杆慢半拍。 */
  sit(): void {
    const { format } = this.deps;
    const at = format.now();
    const here = at ? format.follow!(this.proposal, at) : {};
    const { adopted, inputs, touched = [], busy } = this.state;
    if (busy || Object.keys(here).length === 0) return;
    const measured = { ...this.state.measured, ...here };
    this.patch({ measured, inputs: { ...restOf(this.proposal, adopted, measured), ...Object.fromEntries(touched.filter((id) => id in inputs).map((id) => [id, inputs[id]])) } });
  }

  /** 照带来的摆：`moved` 是那边拨过的几个，别的停回原处。 */
  take(moved: ProposalInputs): void {
    if (this.state.busy) return;
    const { adopted, measured } = this.state;
    const inputs = restOf(this.proposal, adopted, measured);
    this.patch({ inputs, touched: Object.keys(moved) });
    this.set({ ...inputs, ...moved });
  }

  /** 正试着的那几个；一个都没拨过、停着就有改动的面板是空的，停在原处是 `null`。 */
  get moved(): ProposalInputs | null {
    const { dirty, hidden, inputs, touched = [] } = this.state;
    if (!dirty || hidden || (touched.length === 0 && goesBy(this.proposal, this.state))) return null;
    return Object.fromEntries(touched.filter((id) => id in inputs).map((id) => [id, inputs[id]]));
  }
}

export function tunePanels(host: ProposalsCapability, params: ParamsCapability): TunePanels {
  const listed = (id: string): Proposal | undefined => host.list().find((one) => one.id === id);
  const states = new Map<string, PanelState>();
  const listeners = new Set<() => void>();
  const watchers = new Set<() => void>();
  const store = panelStore(
    (id) => states.get(id),
    (id, state) => {
      states.set(id, state);
      for (const listener of [...listeners]) listener();
    },
    (id) => listed(id) !== undefined,
  );

  let taken: ProposalArtifact | null = null;
  const now = (): ProposalArtifact | null => {
    if (!params.ready()) return null;
    const docs = params.docs();
    if (taken?.docs !== docs) taken = { docs, boxes: {} };
    return taken;
  };

  let open: OpenPanel | null = null;
  const brought = new Map<string, ProposalInputs | null>();
  /** 只认这一块有的控件。 */
  const settleIn = (panel: OpenPanel, inputs: ProposalInputs | null): void => {
    if (inputs) panel.take(Object.fromEntries(panel.proposal.controls.flatMap(({ id }) => (Object.hasOwn(inputs, id) ? [[id, inputs[id]]] : []))));
    else if (panel.state.dirty && !panel.state.busy) panel.reset();
  };
  /** 画着的是哪一块的；关掉的面板晚来的「收起」不碰别的块的。 */
  let shown: { by: string; changes: ProposalChanges } | null = null;
  const draw = (next: typeof shown): void => {
    if (!next && !shown) return;
    shown = next;
    for (const watcher of [...watchers]) watcher();
  };
  const clear = (by: string): void => {
    if (shown?.by !== by) return;
    host.cleared?.();
    draw(null);
  };

  const words = params.words as unknown as ProposalFormat<TuneAdoption>['words'];
  const formatOf = (id: string): ProposalFormat<TuneAdoption> => ({
    now,
    last: () => taken,
    tidy: (docs) => docs,
    ownChange,
    adoptionOf,
    standing: (adoptions, docs) => adoptions.findLast((one) => stands(one, docs)),
    startOf,
    follow: (proposal, { docs }) => params.stops(proposal, docs),
    overNow: (changes, { artifact }, at) => changesBetween(at.docs, writtenOver(artifact.docs, changes)),
    settle(_docs, changed) {
      const unreadable = [...changed].flatMap(([path, data]) => {
        const reason = data === null ? undefined : params.fits(path, data);
        return reason === undefined ? [] : [{ path, what: path.slice(path.indexOf('/') + 1), reason }];
      });
      return { changes: changed, unreadable };
    },
    show(changes, at) {
      if (open?.proposal.id !== id) return;
      if (Object.keys(changes).length === 0) return clear(id);
      host.drawn?.(id, { docs: at.docs, changes, version: params.version() });
      draw({ by: id, changes });
    },
    clear: () => clear(id),
    settleEdits: () => params.settled(),
    theirs: () => params.theirs(),
    caughtUp: () => params.caughtUp() && (params.version() ?? undefined) === host.version(),
    begin(proposal, at) {
      const place = params.place(proposal.id);
      return { adoption: adoptionOf, land: async ({ after }) => place.fill(at.docs, after), drop: () => place.drop() };
    },
    words,
  });
  const plain = formatOf('');
  const book = adoptionBook(plain, store);
  let before = host.list();
  let stopped = false;
  /** 撤掉了、又重做了：只看参数现在的样子。 */
  const revoke = (): void => watchRevoked({ format: plain, store, host: () => (stopped ? null : host) }, host.list());
  let judged: ProposalArtifact['docs'] | null = null;

  const stops = [
    params.onChange(() => {
      open?.changed();
      if (params.docs() === judged) return;
      judged = params.docs();
      open?.sit();
      revoke();
    }),
    host.onChange(() => {
      const proposals = host.list();
      const gone = goneFrom(before, proposals);
      book.forget(gone);
      for (const id of gone) states.delete(id);
      adoptedElsewhere(store, Object.fromEntries(states), before, proposals, (proposal) => {
        if (open?.proposal.id === proposal.id) void open.settleRest();
      });
      before = proposals;
      overtake(book);
      revoke();
      for (const listener of [...listeners]) listener();
    }),
  ];
  revoke();

  const shut = (): void => {
    const panel = open;
    // 先收效果再换：它的「收起」要认得出是自己的。
    panel?.close();
    if (panel) clear(panel.proposal.id);
    open = null;
    listeners.clear();
  };

  return {
    open(id) {
      shut();
      const proposal = listed(id);
      if (!proposal) return null;
      const panel = new OpenPanel(proposal, { format: formatOf(id), store, book, host: () => host });
      open = panel;
      panel.begin();
      if (brought.has(id)) settleIn(panel, brought.get(id)!);
      brought.delete(id);
      // 已经不在清单里的，关掉之前还是最后的样子。
      let { state } = panel;
      return {
        proposal: () => listed(id) ?? proposal,
        state: () => (listed(id) ? (state = panel.state) : state),
        subscribe(listener) {
          listeners.add(listener);
          return () => listeners.delete(listener);
        },
        isEnabled: (control) => host.isEnabled(id, control, panel.state.inputs),
        stands: () => panel.state.adopted !== null && sameJson(panel.state.adopted, panel.state.last?.inputs),
        restChanges: () => panel.restChanges(),
        asides: () => panel.asides,
        unsure: words.unsure,
        set(inputs) {
          panel.touch(Object.keys(inputs));
          panel.set({ ...panel.state.inputs, ...inputs });
        },
        reset() {
          if (!panel.state.busy) panel.reset();
        },
        adopt: () => panel.adopt(),
        dismiss: () => panel.putAside(null),
        close() {
          if (open === panel) shut();
        },
      };
    },
    effect: () => shown?.changes ?? null,
    trying: () => (shown ? (listed(shown.by)?.title ?? open?.proposal.title ?? '') : null),
    onEffect(listener) {
      watchers.add(listener);
      return () => watchers.delete(listener);
    },
    dismiss: () => open?.putAside(null),
    carry: () => ({ proposal: open?.proposal.id ?? null, inputs: open?.moved ?? null }),
    bring({ proposal, inputs }) {
      if (proposal === null) return;
      if (open?.proposal.id === proposal) settleIn(open, inputs);
      else brought.set(proposal, inputs);
    },
    forget(ids) {
      for (const id of ids) states.delete(id);
    },
    close() {
      stopped = true;
      shut();
      for (const stop of stops) stop();
      watchers.clear();
    },
  };
}
