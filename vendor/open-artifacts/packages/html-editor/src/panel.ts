// 已修改（Coda Artifacts）：新增文件。见 vendor/open-artifacts/CHANGES.md。
/**
 * 可调面板里网页自己的那一半（`docs/runtime.md` 第 4 节）。算、采纳的依据、再调从哪起都是 editor-kit 的 `ProposalPanel`，白板、文档同一套；
 * 这里说网页的几件事：
 * - 内容就是文件现在的整份文字；看效果是 `page.trial(整份文字)`，网页里的东西一个字节不写。画得慢时只画最新的一份是网页那个框的事。
 * - 看效果画不到的两种照实说：网页没在跑（不画，采纳不可点）；这一档换不了现成的画面（采纳了才看得到，采纳照样能点）。
 * - 看旧版本时框自己不画效果，回到现在就又画上；看着旧版本不能采纳，一动控件先回到现在。
 * - 网页没有撤销，采纳不留撤销里的位置：写进文件、画面跟上就完了，想退回名字里的前一版。
 *
 * 不碰页面，不画东西：`tune.tsx` 把它接到外框上。
 */
import type { DockPanel } from '@openartifactsai/editor-kit/tune';
import {
  adoptedElsewhere,
  adoptionBook,
  delay,
  goneFrom,
  overtake,
  panelStore,
  ProposalPanel,
  sameJson,
  watchRevoked,
  type AdoptionOf,
  type Docs,
  type PanelState,
  type ProposalFormat,
} from '@openartifactsai/editor-kit/proposals';
import { FLASH_MS, MOST_OUTLINED, type OutlineKind } from '@openartifactsai/editor-kit/tune/outline';
import type { PanelSource } from './desk.ts';
import type { PageFlaws, PageState, PageTools, Proposal, ProposalArtifact, ProposalChanges, ProposalsCapability, ShelfPanel, TextProposals } from '@openartifactsai/runtime';

const PATH = 'text/body';
/** 写进去的那一版最多等它到页面上这么久。 */
const ARRIVAL_MS = 10_000;
/** 点「采纳」时画面还没跟上拨着的那一档，最多等这么久。 */
const PAINT_MS = 2000;
const ARRIVAL_STEP_MS = 30;

export const PAGE_WORDS = Object.freeze({
  recomputed: '网页变了，效果已按现在的样子重算',
  stale: '网页刚变了，效果已经重画，再看一眼',
  unread: '采纳之前的样子还没读到，正在重试',
  unsaved: '还有没存上的改动',
  lagging: '网页的同步没跟上，请稍后再点一次',
  unsure: '还不确定写进去没有，连上就查',
  landed: '刚才那次已经写进去了',
  lost: '刚才那次没写进去，可以再点「采纳」',
  lostAtRest: '刚才那次没写进去',
});
/** 这一档换不了现成的画面。 */
export const CANNOT = '这一档要采纳了才看得到';
/** 网页没在跑，效果没处画。 */
export const IDLE = '网页没在跑，看不到效果';

/** 网页那个框里面板用得着的几样（`page.ts` 的 `Page` 就是）。 */
export interface PageSurface {
  file(): { text: string; version?: number };
  state(): PageState;
  trial(text: string | null): void;
  /** 眼前这个框当场换得成 `text` 吗（只算，不换）。 */
  fits(text: string): boolean;
  /** 从 `from` 换到 `to` 里的随便哪一份，动到画面上看得见的哪几样；说不出来是 `null`。 */
  touched(from: string, to: readonly string[]): Promise<readonly number[] | null>;
  /** 画着 `text` 时页面有什么毛病；说不出来是 `null`。 */
  flaws(text: string): Promise<PageFlaws | null>;
  on(kind: 'file', listener: () => void): () => void;
  on(kind: 'state', listener: (state: PageState) => void): () => void;
}
/** 看没看着旧版本（`desk.old`）。 */
export interface OldView {
  get(): { n: number | null };
  subscribe(listener: () => void): () => void;
  now(): void;
}
/** 换了文件再回来，控件停在哪：只记人拨的这几样，别的现读。 */
export type Kept = Pick<PanelState, 'inputs' | 'dirty' | 'hidden' | 'touched'>;

export interface PageAdoption extends AdoptionOf {
  before: string;
  after: string;
}

/** 描在网页上的几样：编号照画着的那一份数。`ms`：亮一下就收的那种。 */
export interface Ringed {
  at: readonly number[];
  kind: OutlineKind;
  ms?: number;
}

export interface PagePanelsDeps {
  host: ProposalsCapability & { text: TextProposals };
  page: PageSurface;
  old: OldView;
  /** 描这几样；`null` 收起。 */
  ring?(what: Ringed | null): void;
  /** 滚到这一样，露出来就行。 */
  reveal?(n: number): Promise<unknown>;
  /** 按面板记着的取值；关掉时写进去，下回开同一块接着用。 */
  kept?: Map<string, Kept>;
}

export interface PagePanels {
  /** 开一块，回答给外框那一块用的接口；同时只开一块。面板没了是 `null`。 */
  open(id: string): DockPanel | null;
  /** 开着的那一块有变化就叫。 */
  subscribe(listener: () => void): () => void;
  /** 批注处理掉的面板：停着的取值不要了。 */
  forget(ids: readonly string[]): void;
  close(): void;
}

const textOf = (docs: Docs): string => String((docs[PATH] as { text?: unknown } | undefined)?.text ?? '');
const docsOf = (text: string): Docs => ({ [PATH]: { text } }) as Docs;

class OpenPagePanel extends ProposalPanel<PageAdoption> {
  /** 等画面跟上，回答还该不该写（open 里接上）。 */
  painted: () => Promise<boolean> = () => Promise.resolve(true);

  /** 这份文字现在画不画得出来（open 里接上）。 */
  fits: (text: string) => boolean = () => true;

  protected override drawn(): Promise<boolean> {
    return this.painted();
  }

  /** 换不了现成画面的那一档，停上去什么都不变。 */
  protected override canDraw(changes: ProposalChanges, now: ProposalArtifact): boolean {
    return this.fits(textOf(changes[PATH] ? (changes as Docs) : now.docs));
  }

  /** 框说换不成：正先看着的那一档就当没停上去。 */
  refused(): void {
    if (this.peeking) this.blind();
  }

  begin(): void {
    this.start();
  }
}

export function pagePanels({ host, page, old, ring = () => {}, reveal = async () => {}, kept = new Map() }: PagePanelsDeps): PagePanels {
  const text = host.text;
  const listed = (id: string): Proposal | undefined => host.list().find((one) => one.id === id);
  const states = new Map<string, PanelState>();
  const listeners = new Set<() => void>();
  const notify = (): void => {
    for (const listener of [...listeners]) listener();
  };
  const store = panelStore(
    (id) => states.get(id),
    (id, state) => {
      states.set(id, state);
      notify();
    },
    (id) => listed(id) !== undefined,
  );

  let taken: { raw: string; artifact: ProposalArtifact } | null = null;
  /** 别处的改动来过几次；这一页自己采纳进去的那一份（`own`）不算。 */
  let theirs = 0;
  let own: string | null = null;
  /** 文件现在的样子；文字没变就还是同一个对象。 */
  const now = (): ProposalArtifact => {
    const raw = page.file().text;
    if (taken?.raw !== raw) {
      if (taken && raw !== own) theirs += 1;
      taken = { raw, artifact: { docs: docsOf(raw), boxes: {} } };
    }
    return taken.artifact;
  };

  // 认一份文字是不是还停在某次采纳上要整份比：网页大，每份文字、每次采纳只比一回。
  const stood = new WeakMap<PageAdoption, { text: string; stands: boolean }>();
  const stands = (adoption: PageAdoption, of: string): boolean => {
    const known = stood.get(adoption);
    if (known?.text === of) return known.stands;
    const answer = text.stands(adoption, of);
    stood.set(adoption, { text: of, stands: answer });
    return answer;
  };

  let stopped = false;
  /** 没在试的时候网页本来就有的毛病，照哪一份文字量的：比它多出来的才说。没量到（打开就带着拨过的、试着的时候文件变了）就不说。 */
  let clean: { text: string; flaws: PageFlaws } | null = null;
  let gauging: string | null = null;
  const gauge = (): void => {
    const { text } = page.file();
    if (!open || clean?.text === text || gauging === text) return;
    gauging = text;
    void page.flaws(text).then((flaws) => {
      if (gauging === text) gauging = null;
      if (flaws && !stopped) clean = { text, flaws };
    });
  };
  /** 描边要问框，答得晚：只认最后问的那一回。 */
  let ringing = 0;
  /** 写进去的那一版到没到页面上。回执跑在事件前面时等一等。 */
  const arrived = async (version: number, written: string): Promise<void> => {
    for (const until = performance.now() + ARRIVAL_MS; !stopped && performance.now() < until; await delay(ARRIVAL_STEP_MS)) {
      const file = page.file();
      if (file.text === written || (file.version ?? 0) >= version) return;
    }
  };

  const adoptionOf: ProposalFormat<PageAdoption>['adoptionOf'] = (own, before, after, earlier) => text.adoptionOf(own, textOf(before), textOf(after), earlier);
  const format: ProposalFormat<PageAdoption> = {
    now,
    last: () => taken?.artifact ?? null,
    tidy: (docs) => docs,
    ownChange: (own, before, after) => ({ ...own, before: textOf(before), after: textOf(after) }),
    adoptionOf,
    standing: (adoptions, docs) => adoptions.findLast((one) => stands(one, textOf(docs))),
    startOf: (adoption, at) => ({ docs: docsOf(text.startOf(adoption, textOf(at.docs))), boxes: {} }),
    // 改动是对起点说的；对现在的这一份，就是整份会变成什么样，和现在一样的不算改动。
    overNow(changes, { artifact }, at) {
      const result = changes[PATH] ? textOf(changes as Docs) : textOf(artifact.docs);
      return result === textOf(at.docs) ? {} : docsOf(result);
    },
    show: (changes) => page.trial(changes[PATH] ? textOf(changes as Docs) : null),
    clear: () => page.trial(null),
    async troubles(changes, at) {
      const [was, text] = [clean, textOf(changes[PATH] ? (changes as Docs) : at.docs)];
      if (was?.text !== textOf(at.docs)) return [];
      const is = await page.flaws(text);
      if (!is) return [];
      // 量的那会儿画面不一样宽（转了屏、换成手机版）：比不出来，等不试了重新量。
      if (is.view !== was.flaws.view) {
        clean = null;
        return [];
      }
      const cut = is.cut.filter((n) => !was.flaws.cut.includes(n));
      return [
        ...(is.over > 1 && was.flaws.over <= 1 ? [{ words: '页面比屏幕宽了', at: is.wide.slice(0, 1) }] : []),
        ...cut.map((n) => ({ words: '有字被切掉了', at: [n] })),
      ];
    },
    seek({ at }) {
      const [n] = at as number[];
      if (n === undefined) return;
      const mine = ++ringing;
      void reveal(n).then(() => {
        if (mine === ringing && !stopped) ring({ at: [n], kind: 'changed', ms: FLASH_MS });
      });
    },
    // 换得了现成画面的改动不会添掉、多出元素：只有「改了的」和「管着的」。
    async outline(what) {
      const mine = ++ringing;
      ring(null);
      if (!what) return 0;
      const whole = (changes: ProposalChanges): string => textOf(changes[PATH] ? (changes as Docs) : what.over.docs);
      const at = (await page.touched(whole(what.from), what.to.map(whole))) ?? [];
      if (mine !== ringing || stopped) return 0;
      if (at.length > 0 && at.length <= MOST_OUTLINED) ring({ at, kind: what.what === 'differs' ? 'changed' : 'governed', ms: what.ms });
      return at.length;
    },
    // 人不在这里打字，没有要先交出去的。
    settleEdits: async () => !stopped,
    // 依据的版本要是算效果用的那份文字自己的版本。
    caughtUp: () => page.file().version === host.version(),
    theirs: () => (now(), theirs),
    begin(_proposal, _now, changes) {
      own = textOf(changes as Docs);
      return {
        adoption: adoptionOf,
        // 画面上试着的就是写进去的这一份：等它到了页面上再撤掉「在试」，中间不闪回改之前。
        land: ({ version, after }) => arrived(version, textOf(after)),
        drop: () => {},
      };
    },
    words: PAGE_WORDS,
  };
  const book = adoptionBook(format, store);
  let open: OpenPagePanel | null = null;
  let before = host.list();

  const revoke = (): void => watchRevoked({ format, store, host: () => (stopped ? null : host) }, host.list());
  /** 文件或版本变了：开着的那一块照现在的再看一眼。 */
  const moved = (): void => {
    const was = taken?.artifact;
    if (open && was && now() !== was) open.changed();
  };
  const stops = [
    host.onChange(() => {
      moved();
      const proposals = host.list();
      const gone = goneFrom(before, proposals);
      book.forget(gone);
      for (const id of gone) {
        states.delete(id);
        kept.delete(id);
      }
      adoptedElsewhere(store, Object.fromEntries(states), before, proposals, (proposal) => {
        if (open?.proposal.id === proposal.id) void open.settleRest();
      });
      before = proposals;
      overtake(book);
      revoke();
    }),
    page.on('file', () => {
      moved();
      revoke();
    }),
    page.on('state', (state) => {
      if (state.trial === 'cannot') open?.refused();
      if (state.trial === 'none') gauge();
      notify();
    }),
    old.subscribe(notify),
  ];
  revoke();

  const shut = (): void => {
    if (!open) return;
    const { id } = open.proposal;
    open.close();
    const state = states.get(id);
    if (state) kept.set(id, { inputs: state.inputs, dirty: state.dirty, hidden: state.hidden, touched: state.touched });
    open = null;
  };

  /** 网页这一侧要多说的一句和采纳能不能点，叠在面板的状态上。输入没变就回同一个对象。 */
  function faced(): (state: PanelState) => PanelState {
    let memo: { state: PanelState; note: string | null; held: boolean; face: PanelState } | null = null;
    return (state) => {
      const { running, how, trial } = page.state();
      const note = !running && how !== 'starting' ? IDLE : trial === 'cannot' && state.ready && !open?.peeking ? CANNOT : null;
      const held = !running || old.get().n !== null;
      if (memo?.state !== state || memo.note !== note || memo.held !== held) {
        const face = note || held
          ? { ...state, ...(note ? { news: [note, state.news].filter(Boolean).join('；') } : {}), ...(held ? { ready: false } : {}) }
          : state;
        memo = { state, note, held, face };
      }
      return memo.face;
    };
  }

  return {
    open(id) {
      shut();
      const proposal = listed(id);
      if (!proposal) return null;
      const before = kept.get(id);
      // 上回停在哪接着用：拨过、还没采纳的那一档，开开就画上。
      if (before && !states.has(id)) states.set(id, { ...store.panelOf(proposal), ...before, ready: false });
      const panel = new OpenPagePanel(proposal, { format, store, book, host: () => (stopped ? null : host) });
      open = panel;
      gauge();
      panel.begin();
      const face = faced();
      // 从清单里没了的，停在最后的样子等外框收走。
      let { state } = panel;
      /** 写进去的要是看得到的那一份：网页没在跑、看着旧版本时不写；画得慢时等画面跟上。 */
      const may = (): boolean => open === panel && page.state().running && old.get().n === null;
      panel.fits = (text) => page.fits(text);
      panel.painted = async () => {
        for (const until = performance.now() + PAINT_MS; page.state().behind && may() && performance.now() < until; ) await delay(ARRIVAL_STEP_MS);
        return may();
      };
      const set = (inputs: Record<string, unknown>): void => {
        // 看着旧版本时效果画不出来：先回到现在。
        old.now();
        panel.touch(Object.keys(inputs));
        panel.set({ ...panel.state.inputs, ...inputs } as PanelState['inputs']);
      };
      return {
        state: () => face(listed(id) ? (state = panel.state) : state),
        enabled: (control, inputs) => host.isEnabled(id, control, inputs),
        stands: () => panel.state.adopted !== null && sameJson(panel.state.adopted, panel.state.last?.inputs),
        restChanges: () => panel.restChanges(),
        set: (control, value) => set({ [control]: value }),
        preset: set,
        hold: () => {},
        // 看着旧版本、网页没在跑：没处先看。
        peek: (inputs) => panel.peek(may() ? inputs : null),
        name: (control, tap) => panel.name(may() ? control : null, tap),
        tapped: () => panel.tapped(),
        seek: () => panel.seek(),
        asides: () => panel.asides,
        adopt: () => void (may() && panel.adopt()),
        reset() {
          if (!panel.state.busy) panel.reset();
        },
        close() {
          if (open === panel) shut();
        },
      };
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    forget(ids) {
      for (const id of ids) {
        states.delete(id);
        kept.delete(id);
      }
    },
    close() {
      shut();
      stopped = true;
      listeners.clear();
      for (const stop of stops) stop();
    },
  };
}

/** 一条批注指着的那样东西；整页、认不出的是 `null`。 */
function spotOf(tools: Pick<PageTools, 'target'>, text: string, anchor: string): { n: number; trail?: unknown; copy?: unknown } | null {
  if (!anchor) return null;
  const { at } = tools.target(text, anchor);
  return (at as { n: number; trail?: unknown; copy?: unknown } | null) ?? null;
}
const sameSpot = (a: ReturnType<typeof spotOf>, b: ReturnType<typeof spotOf>): boolean =>
  a !== null && b !== null && a.n === b.n && sameJson(a.trail, b.trail) && (!a.copy || !b.copy || sameJson(a.copy, b.copy));

/**
 * 归哪几块面板管：面板指的和 `anchor` 是同一样东西的；没有，是套着它的最近一圈；再没有，是它里面的、在文件里最靠前的那一样。
 * 同一样上的几块按清单的先后。
 */
export function panelsOn(panels: readonly ShelfPanel[], tools: Pick<PageTools, 'target' | 'relation'>, text: string, anchor: string): ShelfPanel[] {
  const on = (where: string): ShelfPanel[] => {
    const spot = spotOf(tools, text, where);
    return spot ? panels.filter((panel) => sameSpot(spotOf(tools, text, panel.anchor), spot)) : [];
  };
  const same = on(anchor);
  if (same.length > 0) return same;
  const stands = (how: 'around' | 'inside') => panels.filter((panel) => tools.relation(text, panel.anchor, anchor) === how);
  const between = (a: ShelfPanel, b: ShelfPanel) => tools.relation(text, a.anchor, b.anchor);
  const around = stands('around');
  if (around.length > 0) return around.filter((panel) => !around.some((other) => between(other, panel) === 'inside'));
  const inside = stands('inside');
  if (inside.length === 0) return [];
  const first = inside.reduce((best, panel) => (/^(?:before|around)$/.test(between(panel, best) ?? '') ? panel : best));
  return on(first.anchor);
}

/** 角上的小滑杆现在画不画：和批注的标记一样跟着右上的眼睛，指的时候总看得见；看旧版本时不画。 */
export const slidersShown = ({ old, hidden, pointing }: { old: number | null; hidden: boolean; pointing: boolean }): boolean => old === null && (!hidden || pointing);

/** 交给 `desk.panels` 的那一份：一处归哪块面板管（没采纳的排在前面），和怎么打开。 */
export function panelSource(panels: () => readonly ShelfPanel[], tools: Pick<PageTools, 'target' | 'relation'>, text: () => string, open: (id: string) => void): PanelSource {
  return {
    of(anchor) {
      const on = panelsOn(panels(), tools, text(), anchor);
      return (on.find((panel) => !panel.adopted) ?? on[0])?.id ?? null;
    },
    open,
  };
}

/**
 * 这一条批注是不是一块管整个网页的面板的。这样的角上什么都不画（批注气泡、小滑杆都不画，眼睛开不开一样）：
 * 它的入口是右上的「调整」，网页右上角再画一个正压在我们自己的角上。
 */
export const pageWide = (panels: readonly Pick<ShelfPanel, 'thread'>[], tools: Pick<PageTools, 'wholePage'>, text: string, thread: { id: string; anchor: string }): boolean =>
  panels.some((panel) => panel.thread === thread.id) && tools.wholePage(text, thread.anchor);

/** 要画角上小滑杆标记的几处：还没采纳的面板指着的东西，一样东西只画一个（清单里靠前的那块）；管整个网页的不画。 */
export function tuneMarks(panels: readonly ShelfPanel[], tools: Pick<PageTools, 'target' | 'wholePage'>, text: string): { id: string; at: { n: number } }[] {
  const out: { id: string; at: { n: number } }[] = [];
  const taken: ReturnType<typeof spotOf>[] = [];
  for (const panel of panels) {
    if (panel.adopted || tools.wholePage(text, panel.anchor)) continue;
    const spot = spotOf(tools, text, panel.anchor);
    if (!spot || taken.some((one) => sameSpot(one, spot))) continue;
    taken.push(spot);
    // 能调的是那一样东西：不带点、不带那几个字，画在它的右上角。
    const { spot: _, empty: __, few: ___, ...at } = spot as { n: number; spot?: unknown; empty?: unknown; few?: unknown };
    out.push({ id: panel.id, at });
  }
  return out;
}
