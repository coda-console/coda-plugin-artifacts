// 已修改（Coda Artifacts）：新增文件。见 vendor/open-artifacts/CHANGES.md。
/**
 * 图片上的可调面板（docs/runtime.md 第 4 节）：和格式无关的都在 editor-kit 的 proposals.ts，这里是图片自己的那几样。
 *
 * - 内容是图层文档；效果只盖在画面上（{@link Desk.cover}），不写。采纳由模块记进人那一栈，撤一次整个退回，这里不占撤销的位置。
 * - 采纳过的面板照那几处现在的数停（{@link follow}）。
 *
 * 不碰页面。同时只开一块。
 */
import type { PictureDocs, Proposal, ProposalArtifact, ProposalChanges, ProposalInputs, ProposalsCapability } from '@openartifactsai/runtime';
import {
  adoptedElsewhere, adoptionBook, goneFrom, overtake, panelStore, ProposalPanel, restOf, watchRevoked, writtenOver, type PanelState, type ProposalFormat,
} from '@openartifactsai/editor-kit/proposals';
import type { DockPanel } from '@openartifactsai/editor-kit/tune';
import { changesBetween, changesOf, type PictureAdoption } from './changes.ts';
import { same, type Desk } from './desk.ts';

export interface PicturePanels {
  /** 打开这一块，原来开着的关掉；已经不在了是 `null`。 */
  open(id: string, changed: () => void): DockPanel | null;
  /** 效果正画在画面上的那一块叫什么；没有是 `null`。 */
  trying(): string | null;
  /** 停在控件上时描出来的那几层。 */
  lit(): readonly string[];
  /** 这一块上次采纳动的是哪几层；没采纳过是空的。 */
  about(id: string): readonly string[];
  forget(ids: readonly string[]): void;
  stop(): void;
}

class OpenPanel extends ProposalPanel<PictureAdoption> {
  begin(): void {
    this.sit();
    this.start();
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

const idOf = (path: string): string => path.slice('layers/'.length);

/** `learned`：{@link PicturePanels.about} 的回答是问来的，问到了叫一声：选着那一层的几处要再看一遍。 */
export function createPanels(host: ProposalsCapability, desk: Desk, redraw: () => void, learned: () => void): PicturePanels {
  const { layers } = desk;
  const { doc, frame } = layers.code;
  const { ownChange, adoptionOf, startOf, stands, follow } = changesOf(layers.code);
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

  let taken: { from: PictureDocs; artifact: ProposalArtifact; whole: boolean } | null = null;
  /** 字、小图各占哪一块，算法拿去对齐。字的像素还没到的先不给，到了再补；给过的不变，放大缩小时不来回差一两点。 */
  const boxesOf = (from: PictureDocs, had: ProposalArtifact['boxes']): { boxes: ProposalArtifact['boxes']; whole: boolean } => {
    const things = desk.sight.list(from).filter(({ kind }) => kind === 'text' || kind === 'picture');
    const boxes = Object.fromEntries(things.flatMap(({ id }) => {
      if (had[id]) return [[id, had[id]]];
      const box = desk.sight.boxOnPaper(from, id);
      return box ? [[id, { x: box[0], y: box[1], w: box[2] - box[0], h: box[3] - box[1] }]] : [];
    }));
    return { boxes, whole: Object.keys(boxes).length === things.length };
  };
  const now = (): ProposalArtifact | null => {
    if (!layers.ready() || layers.readOnly()) return null;
    const from = layers.docs();
    if (taken?.from === from && taken.whole) return taken.artifact;
    const { boxes, whole } = boxesOf(from, taken?.from === from ? taken.artifact.boxes : {});
    if (taken?.from !== from) taken = { from, whole, artifact: { docs: Object.fromEntries(from) as unknown as ProposalArtifact['docs'], boxes } };
    else if (Object.keys(boxes).length > Object.keys(taken.artifact.boxes).length) taken = { from, whole, artifact: { ...taken.artifact, boxes } };
    return taken.artifact;
  };
  /** 每一块采纳改了哪几处：手上最晚的那一次。 */
  const learnt = new Map<string, PictureAdoption>();
  /** 最近一次采纳的；手上的比清单里的旧，就当还不知道。这一页刚采纳的会比清单先到。 */
  const latest = ({ id, adopted }: Proposal): PictureAdoption | undefined => {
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
    if (shown !== by) return;
    shown = null;
    host.cleared?.();
    desk.cover(null);
  };
  const over = (docs: PictureDocs, changes: ProposalChanges): PictureDocs => {
    const next = new Map(docs);
    for (const [path, data] of Object.entries(changes)) data === null ? next.delete(path) : next.set(path, data as never);
    return next;
  };

  const formatOf = (id: string): ProposalFormat<PictureAdoption> => {
    const keep = <A extends PictureAdoption>(adoption: A): A => {
      if (id !== '') learnt.set(id, adoption);
      return adoption;
    };
    return {
      now,
      last: () => taken?.artifact ?? null,
      tidy: (docs) => docs,
      ownChange, adoptionOf, startOf,
      standing: (adoptions, docs) => adoptions.findLast((one) => stands(one, docs)),
      follow(proposal, { docs }) {
        const own = latest(proposal);
        return own ? follow(proposal, own, docs) : {};
      },
      overNow: (changes, { artifact }, at) => changesBetween(at.docs, writtenOver(artifact.docs, changes)),
      settle(before, changes) {
        const after = over(before as unknown as PictureDocs, Object.fromEntries(changes));
        const why = (path: string) => doc.problemOf(path, changes.get(path)) ?? (path === 'frame' ? frame.frameProblem(after, before as unknown as PictureDocs) : undefined);
        return {
          changes,
          unreadable: [...changes].flatMap(([path, data]) => {
            const reason = data === null ? undefined : why(path);
            return reason === undefined ? [] : [{ path, what: path === 'frame' ? '裁剪' : desk.still(idOf(path))?.name ?? idOf(path), reason }];
          }),
        };
      },
      show(changes) {
        if (open?.proposal.id !== id) return;
        if (Object.keys(changes).length === 0) return clear(id);
        shown = id;
        desk.cover((docs) => over(docs, changes));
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
      settleEdits: () => layers.settled(),
      caughtUp: () => layers.caughtUp() && (layers.version() ?? undefined) === host.version(),
      theirs: () => theirs,
      begin: () => ({
        adoption: (own, before, after, earlier) => keep(adoptionOf(own, before, after, earlier)),
        land: async () => {},
        drop() {},
      }),
      words: layers.words as unknown as ProposalFormat<PictureAdoption>['words'],
    };
  };
  const base = formatOf('');
  const book = adoptionBook(base, store);
  let before = host.list();
  let stopped = false;
  /** 撤掉了、又重做了：只看图层现在的样子。 */
  const revoke = (): void => watchRevoked({ format: base, store, host: () => (stopped ? null : host) }, host.list());
  let judged = layers.docs();

  const stops = [
    layers.onChange(({ agent }) => {
      if (agent) theirs += 1;
      open?.changed();
      if (layers.docs() === judged) return;
      judged = layers.docs();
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
      for (const { id } of proposals) void learn(id);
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
      const panel = new OpenPanel(proposal, { format: formatOf(id), store, book, host: () => host });
      open = panel;
      listeners.add(changed);
      panel.begin();
      let { state } = panel;
      return {
        state: () => (listed(id) ? (state = panel.state) : state), // 已经不在清单里的，关掉之前还是最后的样子
        enabled: (control, inputs) => host.isEnabled(id, control, inputs),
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
        adopt: () => void panel.adopt(),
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
      return [...new Set(((proposal && latest(proposal))?.pairs ?? []).map(({ path }) => idOf(path)))];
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
