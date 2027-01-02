// 已修改（Coda Artifacts）：新增文件。可调方案面板里和格式无关的部分，从 whiteboard-editor/src/collab/proposal-panel.ts 挪出来，白板和文档共用。见 vendor/open-artifacts/CHANGES.md。
/**
 * An adjustable proposal's panel, as far as it does not depend on the format (`docs/runtime.md`, section 4). What the
 * artifact is, how an effect is drawn and how an adoption goes into the editor are the format's ({@link ProposalFormat}).
 *
 * - One computation at a time: moves made meanwhile wait, and only the latest is computed next, so a drag keeps up even
 *   when computing is slow. What came out for a setting already left is still drawn on the way.
 * - When the artifact changes underneath, the effect is worked out again from the artifact as it is.
 * - What goes in is what was shown when the person asked for it: should others change one of the very places it writes
 *   before it is sent, or should it come out otherwise, nothing is written, the effect is redrawn and the person decides
 *   again ({@link ProposalPanel.ground}). What changed anywhere else goes along. Once sent, any change refuses it: the
 *   version it stands on is that of the very documents it was worked out over.
 * - Whether it went in may stay unknown (the answers got lost). The panel is free again then and says so; the format
 *   keeps its place in the undo history ({@link Step.keep}), and the host is asked, never sent it again, until it is
 *   known: gone in, it ends as any other adoption; not gone in, the place goes.
 * - One that had not gone in when asked may still be on its way to the host. It can only become the very next version
 *   after the one it stands on, so as soon as the artifact goes past that version a place is kept again and the host is
 *   asked once more, without a word: that settles it ({@link overtake}).
 * - The person's step is the exact pair: the documents held at the commit, and those with what this adoption wrote.
 * - Adjusting an adopted proposal again starts from the artifact as it is, with what the adoption changed put back to
 *   before it, back to before the first of those it stood on. Once someone changed one of those places again, it starts
 *   from the artifact as it is and the controls go back to where the proposal put them.
 * - What could not be read is not taken for what is not there: rather no effect than one that piles up.
 * - What a setting would do can be seen before it is picked ({@link ProposalPanel.peek}): drawn as if it were, while the
 *   controls, what they were moved to and what an adoption writes stay those of the setting picked.
 */

import type { Proposal, ProposalArtifact, ProposalAsk, ProposalBasis, ProposalChanges, ProposalInputs, ProposalReceipt, ProposalsCapability, ProposalSettle } from '@openartifactsai/runtime';
import { FLASH_MS, MOST_OUTLINED, NAME_FLASH_MS, type Outlined } from './tune/outline.ts';

/** After the artifact changed underneath, wait for a pause this long before working the effect out again. */
const RECOMPUTE_MS = 150;
/** The latest adoptions of a proposal kept at hand; any other is read from the version history when the artifact stands at it. */
const ADOPTIONS = 10;
/** Moving a control waits at most this long for what was adopted before to be read; then the panel says so and goes on trying. */
const LEARN_MS = 1500;
const LEARN_RETRY_MS = [250, 500, 1000, 2000, 5000] as const;
/** An adoption waits at most this long for the page to have read the artifact as it is. */
const GROUND_MS = 10_000;
const GROUND_STEP_MS = 50;
/** The pointer going from one option to the next is off both this long at most: the picture does not go back in between. */
const LEAVE_MS = 90;

export const delay = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

/** Where a panel stands. */
export interface PanelState {
  inputs: ProposalInputs;
  /** The controls stand somewhere the artifact does not: an effect shows, or is on its way. */
  dirty: boolean;
  /** The last effect worked out changes something, and it is of the latest inputs. */
  ready: boolean;
  busy: boolean;
  skipped: number;
  /** Something was left as it is that may be the moved controls' to change: a setting that would tell could not be worked out. */
  vague: boolean;
  /** The controls moved this time of which something could not be written: they are not recorded as adopted. */
  missed?: readonly string[];
  news: string | null;
  problem: string | null;
  /** Adoptions sent of which it is not known yet whether they went in. */
  unsure: number;
  /** The inputs last adopted, while the adoption stands (undo takes it back): where the controls rest. */
  adopted: ProposalInputs | null;
  /** The last adoption, whatever became of it since. */
  last: { inputs: ProposalInputs; version: number } | null;
  /**
   * Whether the artifact is as {@link PanelState.last} left it: `undefined` while its version tells; after an undo `null`
   * (it is not), after a redo what tells the artifact apart then (until it changes again).
   */
  standsOn?: unknown;
  /** The effect is put aside (the person went back to the document): the controls keep their place until moved again. */
  hidden?: boolean;
  /**
   * Where the controls stand by the artifact as it is ({@link Proposal.start}, or {@link ProposalFormat.follow}): only
   * the ones it answers for. Set on a panel that goes by the artifact.
   */
  measured?: ProposalInputs;
  /** The controls the person moved since they were last at rest. */
  touched?: readonly string[];
  /** Every place its adoptions changed is back as it was before them: it counts as never adopted. */
  revoked?: boolean;
}

/** No effect is drawn, and there is nothing to say about one. */
const NO_EFFECT = { ready: false, skipped: 0, vague: false, missed: undefined } as const;

export const defaultsOf = (proposal: Proposal): ProposalInputs => Object.fromEntries(proposal.controls.map((control) => [control.id, control.value]));
/**
 * Where the controls stand when nothing is being tried: where the artifact as it is says (`measured`), else at what was
 * adopted, else where the proposal put them.
 */
export const restOf = (proposal: Proposal, adopted: ProposalInputs | null, measured?: ProposalInputs): ProposalInputs => ({ ...defaultsOf(proposal), ...adopted, ...measured });
export const sameJson = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b);
/**
 * A panel that goes by the artifact: the controls nobody moved stand where the artifact is, and only what the moved ones
 * reach is changed. The others (no `start`) put their own settings forward.
 */
export const goesBy = (proposal: Proposal, state: Pick<PanelState, 'measured'>): boolean => proposal.start !== undefined || state.measured !== undefined;
/** `rest`, but for the controls the person moved. */
const held = (rest: ProposalInputs, { inputs, touched = [] }: Pick<PanelState, 'inputs' | 'touched'>): ProposalInputs => ({ ...rest, ...Object.fromEntries(touched.filter((id) => id in inputs).map((id) => [id, inputs[id]!])) });

/**
 * Where panels are kept, by proposal: the format's editor says how it is watched. `listed`: whether the host still has
 * it (not once its thread was deleted or another panel took its place); nothing is kept for a panel that is gone.
 */
export function panelStore(read: (id: string) => PanelState | undefined, write: (id: string, state: PanelState) => void, listed: (id: string) => boolean) {
  const panelOf = (proposal: Proposal): PanelState => {
    const known = read(proposal.id);
    if (known) return known;
    const last = proposal.adopted.at(-1) ?? null;
    return { inputs: restOf(proposal, last?.inputs ?? null), dirty: false, ...NO_EFFECT, busy: false, news: null, problem: null, unsure: 0, adopted: last?.inputs ?? null, last };
  };
  const patch = (proposal: Proposal, change: Partial<PanelState>): void => {
    if (listed(proposal.id)) write(proposal.id, { ...panelOf(proposal), ...change });
  };
  /**
   * The artifact now stands at what was adopted with `adopted` (`null`: at none of it). The controls follow, but for
   * those the person moved: on a panel that goes by the artifact always, on the others while an effect is being tried.
   * Until the record is read a page takes the last adoption to stand, so a control moved in that time must not leave the
   * others where that guess put them: adopted, they would be applied once more.
   */
  const standAt = (proposal: Proposal, adopted: ProposalInputs | null): void => {
    const state = panelOf(proposal);
    const rest = restOf(proposal, adopted, state.measured);
    const inputs = goesBy(proposal, state) || state.dirty ? held(rest, state) : rest;
    // (The same object while nothing moved: what was put forward on opening is told by it.)
    patch(proposal, { adopted, ...(sameJson(inputs, state.inputs) ? {} : { inputs }) });
  };
  return { panelOf, patch, standAt, listed };
}
export type PanelStore = ReturnType<typeof panelStore>;

/** Documents by path, as a proposal reads them. */
export type Docs = ProposalArtifact['docs'];

/** What every format knows about an adoption besides what it changed. */
export interface AdoptionOf {
  version: number;
  inputs: ProposalInputs;
}

/** Documents `docs` as they are once `changes` (`null`: deleted) are written over them. */
export function writtenOver(docs: Docs, changes: ProposalChanges): Docs {
  const next = { ...docs };
  for (const [path, data] of Object.entries(changes)) {
    if (data === null) delete next[path];
    else next[path] = data as Docs[string];
  }
  return next;
}

/** What a proposal is worked out over, and the adoption taken back to get there. */
export interface Start<A> {
  artifact: ProposalArtifact;
  adoption?: A;
}

/** What an adoption about to be written does in the editor. */
export interface Step<A> {
  /** What it changed, from the documents it stood on (`before`) to them with what was written (`after`). */
  adoption(own: AdoptionOf, before: Docs, after: Docs, earlier: A | undefined): A;
  /**
   * Whether it went in is not known: keep the step's place in the undo history and let go of everything else held for
   * it, so the person's work goes on. {@link Step.land} or {@link Step.drop} still follows, however much later. Left
   * out: {@link ProposalFormat.begin} holds nothing but the place.
   */
  keep?(): Promise<void>;
  /**
   * The write is confirmed: put it in as the person's own step. `tidied`: the host wrote more than was asked, and
   * `after` has its word. Not called when nothing was written ({@link Step.drop} is).
   */
  land(result: { version: number; changed: readonly string[]; after: Docs; tidied: boolean }): Promise<void>;
  /**
   * Nothing goes in: the commit failed, was refused or changed nothing. Called then without fail, so that whatever
   * {@link ProposalFormat.begin} kept for the step (a place in the undo history) is given back; more than once is fine.
   */
  drop(): void;
}

/** What a format says about itself to {@link ProposalPanel}. */
export interface ProposalFormat<A extends AdoptionOf> {
  /** The artifact as a proposal reads it (the same object while nothing the algorithm gets changed); `null`: not known. */
  now(): ProposalArtifact | null;
  /** The last {@link ProposalFormat.now} answered. */
  last(): ProposalArtifact | null;
  /** Stored documents as this page holds them (every field in its place). */
  tidy(docs: Docs): Docs;
  /** What an adoption changed by itself: enough to tell whether documents stand at it. */
  ownChange(own: AdoptionOf, before: Docs, after: Docs): A;
  /** What it and those it stood on (`earlier`) changed, for one read from the version history. */
  adoptionOf(own: A, before: Docs, after: Docs, earlier: A | undefined): A;
  /** The last of `adoptions` (oldest first) that `docs` stand at. */
  standing(adoptions: readonly A[], docs: Docs): A | undefined;
  /**
   * Whether `docs` may stand at `own`, an adoption told without those it stood on. Left out: as {@link standing} says.
   */
  mayStand?(own: A, docs: Docs): boolean;
  /** `now` with `adoption` taken back. */
  startOf(adoption: A, now: ProposalArtifact): ProposalArtifact;
  /** The effect worked out over `start`, as changes over `now`. */
  overNow(changes: ProposalChanges, start: Start<A>, now: ProposalArtifact): ProposalChanges;
  /**
   * With an adoption standing: what moving the controls does to `now`, place by place. `rest` and `changes` are both
   * worked out over `start`, at where the controls rest and at where they were moved: a place the same in both stays as
   * it is now, however it came to be so; of the others, the move from one to the other goes on top of what is there.
   * `picked`: on the way from rest another option of a choice was picked, which the format may have nothing to go on top of.
   * Left out: {@link overNow} says.
   */
  landed?(rest: ProposalChanges, changes: ProposalChanges, start: Start<A>, now: ProposalArtifact, picked: boolean): ProposalChanges;
  settle?: ProposalSettle;
  /**
   * Where the controls this format knows about stand by `now`, without the proposal saying how (a parameter file: the
   * controls named like its parameters). A panel it answers anything for goes by the artifact; `start` has the last word.
   */
  follow?(proposal: Proposal, now: ProposalArtifact): ProposalInputs;
  /** Draws `changes` over `now`; nothing is written. */
  show(changes: ProposalChanges, now: ProposalArtifact): void;
  clear(): void;
  /**
   * Outlines places on the artifact as it is drawn, until the next (`null`: none any more), and answers how many there
   * are; more than {@link MOST_OUTLINED} are not drawn. Left out: this format has no way to.
   */
  outline?(what: Outlined | null): number | Promise<number>;
  /**
   * What is wrong with the artifact with `changes` drawn over `now` that is not without them, worst first. Asked once
   * nothing moves, with them on screen. Left out: there is nothing this format looks for.
   */
  troubles?(changes: ProposalChanges, now: ProposalArtifact): Promise<readonly Trouble[]>;
  /** Brings what is wrong into sight and outlines it for a moment. */
  seek?(trouble: Trouble): void;
  /** Sends the person's own edits; `false` when they cannot be saved. */
  settleEdits(): Promise<boolean>;
  /** The page has nothing unsaved and nothing it heard of left to read. */
  caughtUp(): boolean;
  /**
   * Goes up each time a change of someone else's came into {@link ProposalFormat.now}: until it does, whatever changed is
   * the person's own. Left out: every change is someone else's.
   */
  theirs?(): number;
  /**
   * Right before writing `changes` over `now`; `null` when it cannot be done now. `there`: whether the change may show
   * in the editor by now, though the step is not in yet; from then on an undo had better wait for it than take back an
   * earlier step. What it answers may change whenever the host tells of something (`onChange`).
   */
  begin(proposal: Proposal, now: ProposalArtifact, changes: ProposalChanges, there: () => boolean): Step<A> | null;
  /**
   * The same step for an adoption that was taken for not gone in and is asked about once more ({@link overtake}): its
   * place is on top now, and nothing is to be held. {@link Step.keep} is not called, and {@link Step.adoption} of the
   * step it was sent with is used. Left out: {@link ProposalFormat.begin}.
   */
  again?(proposal: Proposal, now: ProposalArtifact, changes: ProposalChanges, there: () => boolean): Step<A> | null;
  words: {
    recomputed: string;
    stale: string;
    unread: string;
    unsaved: string;
    lagging: string;
    /** Under the controls while it is not known whether an adoption went in, and what became of it. */
    unsure: string;
    landed: string;
    lost: string;
    lostAtRest: string;
  };
}

/** What a page's adoptions changed, oldest first, as far as it knows: shared by every panel of the page. */
export function adoptionBook<A extends AdoptionOf>(format: ProposalFormat<A>, store: PanelStore) {
  const adoptions = new Map<string, readonly A[]>();
  /** Those found not to have gone in while they still could, by operation: until the artifact goes past the version they stand on ({@link overtake}). */
  const lost = new Map<string, Sent<A>>();
  /** The version of the latest adoption this page made itself, by proposal. */
  const own = new Map<string, number>();
  let open: ProposalPanel<A> | null = null;
  let begun: { now: ProposalArtifact; adoption: A; artifact: ProposalArtifact } | null = null;
  /** Whether the step each adoption is stands or was taken back, as the host's record of steps says: proposal → version → that. Not in it: the record cannot tell. */
  const told = new Map<string, ReadonlyMap<number, boolean>>();
  const of = (id: string): readonly A[] => adoptions.get(id) ?? [];
  const stands = (id: string, adoption: A, docs: Docs): boolean => told.get(id)?.get(adoption.version) ?? format.standing([adoption], docs) !== undefined;
  const standing = (id: string, docs: Docs): A | undefined => of(id).findLast((one) => stands(id, one, docs));
  return {
    of,
    /** Whether an adoption stands: by the step it is, where that is on record; else by what `docs` hold. */
    stands,
    told: (id: string): ReadonlyMap<number, boolean> | undefined => told.get(id),
    tell(id: string, made: Awaited<ReturnType<ProposalsCapability['adoptionsOf']>>): void {
      told.set(id, new Map(made.flatMap(({ version, stands: is }) => (is === undefined ? [] : [[version, is] as const]))));
    },
    lost,
    own,
    /** The panel on screen: it opened (`true`) or closed. */
    opened(panel: ProposalPanel<A>, on: boolean): void {
      if (on) open = panel;
      else if (open === panel) open = null;
    },
    panel: (id: string): ProposalPanel<A> | null => (open?.proposal.id === id ? open : null),
    standing,
    remember(id: string, adoption: A): void {
      const others = of(id).filter((one) => one.version !== adoption.version);
      adoptions.set(id, [...others, adoption].sort((a, b) => a.version - b.version).slice(-ADOPTIONS));
    },
    /** What a proposal works from: the artifact now, or, standing at an adoption, with that taken back (the same object while neither changed). */
    startFor(id: string, now: ProposalArtifact): Start<A> {
      const adoption = standing(id, now.docs);
      if (!adoption) return { artifact: now };
      if (begun?.now !== now || begun.adoption !== adoption) begun = { now, adoption, artifact: format.startOf(adoption, now) };
      return { artifact: begun.artifact, adoption };
    },
    /** The controls rest at the adoption the artifact stands at; at none, where the proposal put them. */
    rest(proposal: Proposal): void {
      const now = format.now();
      if (!now) return;
      const at = standing(proposal.id, now.docs)?.inputs ?? null;
      if (!sameJson(at, store.panelOf(proposal).adopted)) store.standAt(proposal, at);
    },
    /** These proposals are gone from the list. */
    forget(ids: Iterable<string>): void {
      for (const id of ids) {
        adoptions.delete(id);
        told.delete(id);
      }
    },
    clear(): void {
      adoptions.clear();
      told.clear();
      lost.clear();
      own.clear();
      begun = null;
    },
  };
}
export type AdoptionBook<A extends AdoptionOf> = ReturnType<typeof adoptionBook<A>>;

export interface PanelDeps<A extends AdoptionOf> {
  format: ProposalFormat<A>;
  store: PanelStore;
  book: AdoptionBook<A>;
  /** The host's capability as it is now (`null`: this page stopped). */
  host(): ProposalsCapability | null;
}

/** An adoption as it was sent: what its step is made of, whenever it is known that it went in. */
export interface Sent<A extends AdoptionOf> {
  deps: PanelDeps<A>;
  host: ProposalsCapability;
  proposal: Proposal;
  basis: ProposalBasis;
  inputs: ProposalInputs;
  changes: ProposalChanges;
  /** The artifact it stood on, and the adoption that stood at. */
  now: ProposalArtifact;
  from: A | undefined;
  step: Step<A>;
}

/** It went in: its step goes where its place was kept, and adjusting it again starts from before it. */
async function land<A extends AdoptionOf>(sent: Sent<A>, { operation, version, changed }: ProposalReceipt): Promise<void> {
  const { deps, host, proposal, inputs, now, step, from } = sent;
  deps.book.own.set(proposal.id, Math.max(version, deps.book.own.get(proposal.id) ?? version));
  // The step is what this adoption changed, over the documents it stood on, whatever the artifact came to look like by
  // the time its event got here. The host may have tidied something along with it: then that version has the last
  // word. Should it not be readable, the step is what was asked for.
  const changes: Record<string, ProposalChanges[string]> = { ...sent.changes };
  let tidied = false;
  if (changed.some((path) => !(path in changes))) {
    const states = await host.statesOf(operation).catch(() => null);
    if (states) {
      for (const path of changed) changes[path] = (states.after[path] ?? null) as ProposalChanges[string];
      tidied = true;
    }
  }
  // (As this page holds them: deleting an element changes the drawing order too, which only the host may have said.)
  const docs = deps.format.tidy(writtenOver(now.docs, changes));
  const adoption = step.adoption({ version, inputs }, now.docs, docs, from);
  if (changed.length > 0) await step.land({ version, changed, after: docs, tidied });
  else step.drop();
  if (deps.host() === host && deps.store.listed(proposal.id)) deps.book.remember(proposal.id, adoption);
}

/** The panel after its adoption went in: at rest at it, unless the person has gone on to something else since. */
function settlePanel<A extends AdoptionOf>({ deps, host, proposal, inputs }: Sent<A>, version: number): void {
  const { store, book, format } = deps;
  if (deps.host() !== host || !store.listed(proposal.id)) return;
  const panel = book.panel(proposal.id);
  const { dirty, inputs: at, last } = store.panelOf(proposal);
  // Adopted once more since.
  if (last && last.version > version) return;
  // What was measured was measured before this went in.
  const { measured } = store.panelOf(proposal);
  const adopted = { adopted: inputs, last: { inputs, version }, standsOn: undefined, revoked: false, ...(measured ? { measured: {} } : {}) };
  panel?.forgetMeasure();
  if (dirty && !sameJson(at, inputs)) {
    store.patch(proposal, { ...adopted, news: format.words.landed });
    panel?.changed();
  } else {
    panel?.drop();
    // 写进去了：提交途中「重算过」之类的话这时已经过时。
    store.patch(proposal, { ...adopted, inputs, touched: [], dirty: false, ready: false, news: null, problem: null });
  }
  book.rest(proposal);
}

/** Resolves once no other adoption under way has the panel (`false`: this page stopped). */
async function free<A extends AdoptionOf>({ deps, host, proposal }: Sent<A>): Promise<boolean> {
  while (deps.host() === host && deps.store.panelOf(proposal).busy) await delay(GROUND_STEP_MS);
  return deps.host() === host;
}

/** Finds out what became of an adoption that may have gone in, and ends it accordingly. The panel is free meanwhile. */
async function follow<A extends AdoptionOf>(sent: Sent<A>, operation: string): Promise<void> {
  const { deps, host, proposal, basis, step } = sent;
  const { store, book, format } = deps;
  await step.keep?.();
  let receipt: ProposalReceipt | null;
  let settled: boolean;
  try {
    do {
      // Not gone in says so for good only when asked after the artifact went past its basis: before, it may have gone
      // in since the answer was given.
      settled = host.isPast(basis.version);
      receipt = await host.outcomeOf(operation);
    } while (!receipt && !settled && host.isPast(basis.version));
  } catch {
    // This page stopped.
    return step.drop();
  }
  if (receipt) await land(sent, receipt);
  else {
    step.drop();
    if (deps.host() === host && !settled) book.lost.set(operation, sent);
  }
  if (!(await free(sent))) return;
  const { dirty, unsure } = store.panelOf(proposal);
  // (Gone from the list and back meanwhile, it starts over.)
  store.patch(proposal, { unsure: Math.max(0, unsure - 1) });
  if (receipt) settlePanel(sent, receipt.version);
  // Said unless this page has since got one of its own in: another window's adoption says nothing about this one.
  else if (!((book.own.get(proposal.id) ?? 0) > basis.version)) store.patch(proposal, { news: dirty ? format.words.lost : format.words.lostAtRest });
}

/**
 * To be called whenever the host told of something (`onChange`). Those taken for not gone in whose basis the artifact
 * has gone past have gone in by now or never will: each gets a place again and is asked about for the last time.
 */
export function overtake<A extends AdoptionOf>(book: AdoptionBook<A>): void {
  for (const [operation, sent] of book.lost) {
    const { deps: { format }, host, proposal, now, changes, basis } = sent;
    if (!host.isPast(basis.version)) continue;
    const there = (): boolean => host.isPast(basis.version);
    const step = format.again ? format.again(proposal, now, changes, there) : format.begin(proposal, now, changes, there);
    if (!step) continue;
    book.lost.delete(operation);
    // What it changed is told as when it was sent.
    void lookAgain({ ...sent, step: { ...step, adoption: sent.step.adoption } }, operation);
  }
}

/** Without a word on the panel until it turns out to have gone in. */
async function lookAgain<A extends AdoptionOf>(sent: Sent<A>, operation: string): Promise<void> {
  // (Rejected: this page stopped.)
  const receipt = await sent.host.outcomeOf(operation).catch(() => null);
  if (!receipt) return sent.step.drop();
  await land(sent, receipt);
  if (await free(sent)) settlePanel(sent, receipt.version);
}

/**
 * To be called whenever the artifact or the list changed: finds out which of the adopted proposals have every place
 * their adoptions changed back as it was (undone, or put back by hand). Those count as never adopted, until it is redone
 * or they are adopted again; the host marks its list the same way.
 */
export function watchRevoked({ format, store, host: hostOf }: { format: Pick<ProposalFormat<AdoptionOf>, 'now' | 'tidy'>; store: PanelStore; host(): ProposalsCapability | null }, proposals: readonly Proposal[]): void {
  const host = hostOf();
  const now = format.now();
  if (!host || !now) return;
  for (const proposal of proposals) {
    if (proposal.adopted.length === 0 || store.panelOf(proposal).busy) continue;
    void host.reverted(proposal.id, now.docs, format.tidy).then(
      (revoked) => {
        if (revoked !== null && hostOf() === host && (store.panelOf(proposal).revoked ?? false) !== revoked) store.patch(proposal, { revoked });
      },
      // Not readable just now: asked again at the next change.
      () => {},
    );
  }
}

/**
 * Whether the artifact changed since the panel was given. One kept from before that was recorded counts as changed:
 * all there is to go by then is whether its settings still work out to something.
 */
export const movedSince = (proposal: Proposal, version: number | undefined): boolean =>
  proposal.givenVersion === undefined || (version !== undefined && version > proposal.givenVersion);

/** An effect as it is drawn: what it was worked out over, and how far others had got by then ({@link ProposalFormat.theirs}). */
interface Shown {
  changes: ProposalChanges;
  inputs: ProposalInputs;
  over: ProposalArtifact;
  theirs: number | undefined;
}

/** What a proposal comes to at some settings, as changes over the artifact as it is. */
interface Effect {
  changes: ProposalChanges;
  skipped: number;
}
/** {@link Effect}, only what the controls moved have a say in. */
interface Work extends Effect {
  vague: boolean;
  missed: string[];
}
/** Most of those kept at hand. */
const EFFECTS = 64;

/** Something the settings together do wrong: in words, and where (the format's own names; none: nowhere to go). */
export interface Trouble {
  words: string;
  at: ReadonlyArray<string | number>;
}

/** What the panel says about what is on screen this very moment: never kept, nor taken to the next page. */
export interface Asides {
  /** So many places differ that they are not outlined. */
  many: number | null;
  /** The controls moved that do nothing as the others are, each with the one that has the say instead (`null`: no single one). */
  idle: Readonly<Record<string, string | null>>;
  /** The worst of what is wrong with what is picked, and how many more there are. */
  trouble: (Trouble & { more: number }) | null;
  /** An option is looked at: what is on screen is not what `trouble` is about. */
  looking: boolean;
}
const NO_ASIDES: Asides = { many: null, idle: {}, trouble: null, looking: false };
/** Once an effect is drawn and nothing moved for this long, what is to be said of it is worked out, for at most so long. */
const PAUSE_MS = 250;
const PONDER_MS = 1500;
const PATIENT_MS = 16;

/** The panel whose effect the artifact shows. */
export class ProposalPanel<A extends AdoptionOf> {
  protected closed = false;
  protected running: Promise<void> | null = null;
  private again = false;
  protected timer: ReturnType<typeof setTimeout> | undefined;
  /** The effect drawn: what goes in when adopted. */
  protected shown: Shown | null = null;
  protected adopting = false;
  /** Under way: finding out what adoptions this page did not make changed. */
  private learning: Promise<void> | null = null;
  /** The settings put forward on opening, while the person has not touched them. */
  private offered: ProposalInputs | null = null;
  /** Working those out to see whether there is anything to put forward: nothing of the panel says so meanwhile. */
  private trying = false;
  /** The settings looked at before picking them, and what is drawn for them: over {@link shown}, never adopted. */
  private wished: ProposalInputs | null = null;
  private glimpse: Pick<Shown, 'changes' | 'over'> | null = null;
  private glancing = false;
  private leaving: ReturnType<typeof setTimeout> | undefined;
  asides: Asides = NO_ASIDES;
  /** Which outlining is the latest asked for, and whether any is drawn. */
  private outlining = 0;
  private outlined: Outlined['what'] | null = null;
  private fading: ReturnType<typeof setTimeout> | undefined;
  /** Which name the pointer is on: the latest. */
  private naming = 0;
  /** The control whose name the pointer rests on. */
  private pointed: string | null = null;
  /** Shows again what was looked at when the window lost the focus ({@link windowLeft}); `null`: nothing to show. */
  private back: (() => void) | null = null;
  /** Where the controls were before a finger picked something: what differs is shown for a moment once it is drawn. */
  private before: { inputs: ProposalInputs; touched: readonly string[] } | null = null;
  /** Which working out of what is to be said is the latest, and when it starts. */
  private pondering = 0;
  private pausing: ReturnType<typeof setTimeout> | undefined;
  /** What the person waits for this moment (an option looked at, a name rested on): what is worked out for later lets it by. */
  private awaited = 0;
  /** Resolves once what opening does by itself is done. */
  protected opening: Promise<void> | null = null;
  /** Computes once that is known, after having waited for it in vain. */
  private late: Promise<void> | null = null;
  /** What was worked out over the artifact as it is, by settings ({@link effectAt}). */
  private worked: { now: ProposalArtifact; start: ProposalArtifact; rest: string | null; effects: Map<string, Effect>; resting: Promise<ProposalChanges> | null } | null = null;
  /** The artifact {@link PanelState.measured} was taken from. */
  private measuredOn: ProposalArtifact | null = null;
  private measuring: Promise<void> | null = null;
  /** The adoptions on record, as of a version of the artifact. */
  private listed: { version: number | undefined; made: Awaited<ReturnType<ProposalsCapability['adoptionsOf']>> } | null = null;
  /** What each of them changed by itself, by operation; `null`: it, or what it stood on, is not on record (any more). */
  private readonly alone = new Map<string, A | null>();

  readonly proposal: Proposal;
  protected readonly deps: PanelDeps<A>;

  constructor(proposal: Proposal, deps: PanelDeps<A>) {
    this.proposal = proposal;
    this.deps = deps;
  }

  get state(): PanelState {
    return this.deps.store.panelOf(this.proposal);
  }

  protected patch(change: Partial<PanelState>): void {
    this.deps.store.patch(this.proposal, change);
  }

  /** The panel opened (again): the artifact shows what the controls say. */
  protected start(): void {
    this.deps.book.opened(this, true);
    globalThis.window?.addEventListener?.('blur', this.windowLeft);
    this.patch({ ready: false });
    if (this.state.dirty && !this.state.hidden) void this.compute();
    else this.opening = this.settleRest().then(() => this.offer());
  }

  /**
   * A panel whose own settings already change the artifact shows that as soon as it is opened: not once the artifact
   * has changed since it was given (they were chosen over something else), nor once it was adopted.
   */
  private async offer(): Promise<void> {
    const version = this.deps.host()?.version();
    const state = this.state;
    const { dirty, hidden, last, unsure, busy } = state;
    // One that goes by the artifact has nothing of its own to put forward.
    if (this.closed || this.adopting || dirty || hidden || last || unsure > 0 || busy || goesBy(this.proposal, state)) return;
    if (version === undefined || movedSince(this.proposal, version)) return;
    this.trying = true;
    try {
      await this.compute();
    } finally {
      this.trying = false;
    }
  }

  /** Where the controls rest, once it is known what was adopted before; again whenever that may have changed. */
  async settleRest(): Promise<void> {
    await this.learn();
    if (!this.closed && !this.adopting) this.deps.book.rest(this.proposal);
    if (!this.closed && !this.adopting) await this.measure();
  }

  /**
   * Where the controls stand by the artifact as it is (not by an effect drawn over it): asked once for each artifact,
   * and only the controls nobody moved go there.
   */
  protected measure(): Promise<void> {
    this.measuring ??= (async () => {
      const { format } = this.deps;
      for (;;) {
        const host = this.deps.host();
        const now = format.now();
        if (this.closed || !host || !now || this.measuredOn === now) return;
        const own = format.follow?.(this.proposal, now) ?? {};
        if (this.proposal.start === undefined && Object.keys(own).length === 0) {
          // What they followed was taken back: they rest as if it had never been. (Of a format that lands nothing, what
          // they followed may only be gone from the artifact: they stay.)
          if (format.landed && this.state.measured) this.patch({ measured: undefined, inputs: held(restOf(this.proposal, this.state.adopted), this.state) });
          return;
        }
        // (`null`: given up for a newer artifact, or with the panel.)
        const said = this.proposal.start === undefined ? {} : await host.measure(this.proposal.id, now).catch(() => ({}));
        if (this.closed || this.deps.host() !== host) return;
        if (format.now() !== now) continue;
        if (said === null) return;
        this.measuredOn = now;
        const state = this.state;
        const measured = { ...own, ...said };
        this.patch({ measured, inputs: held(restOf(this.proposal, state.adopted, measured), state) });
      }
    })().finally(() => {
      this.measuring = null;
    });
    return this.measuring;
  }

  /** What was measured no longer says where the controls rest (an adoption of this panel went in). */
  forgetMeasure(): void {
    this.measuredOn = null;
  }

  /**
   * Adoptions this page did not make (before it was loaded, or in another window) are read from the version history:
   * the one the artifact stands at, and what it stood on, back to before the first. While that cannot be read it is tried
   * again, for as long as the panel is open.
   */
  protected learn(): Promise<void> {
    this.learning ??= (async () => {
      for (let tries = 0; !this.closed; tries += 1) {
        try {
          return await this.recall();
        } catch {
          await delay(LEARN_RETRY_MS[Math.min(tries, LEARN_RETRY_MS.length - 1)]!);
        }
      }
    })().finally(() => {
      this.learning = null;
    });
    return this.learning;
  }

  private async recall(): Promise<void> {
    const { format, book } = this.deps;
    const host = this.deps.host();
    const { id } = this.proposal;
    for (;;) {
      // A change reaches the page before the version it makes is told, in the same turn.
      await null;
      const now = format.now();
      if (!host || !now) return;
      // The documents, their version and the adoptions on record go together: the list of proposals is told on its own,
      // and an empty one says nothing about whether this version came of an adoption. Only one made here at this very
      // version does.
      const version = host.version();
      const at = book.standing(id, now.docs);
      if (at && version !== undefined && at.version >= version) return;
      if (!this.listed || this.listed.version !== version) {
        this.listed = { version, made: await host.adoptionsOf(id) };
        if (this.deps.host() === host) book.tell(id, this.listed.made);
      }
      await this.trace(host, now.docs, this.listed.made, this.listed.made.length);
      // The artifact may have gone on meanwhile.
      if (this.closed || (format.now() === now && host.version() === version)) return;
    }
  }

  /**
   * The host told of a new version, which may come after what it changed: whether the adoption this stands on is still
   * there is asked again, and the panel looks again when it is not the same one.
   */
  async heard(): Promise<void> {
    if (this.adopting || this.closed) return;
    const stood = (): A | undefined => {
      const now = this.deps.format.now();
      return now ? this.deps.book.standing(this.proposal.id, now.docs) : undefined;
    };
    const was = stood();
    await this.learn();
    if (stood() !== was) this.changed();
  }

  /**
   * The last of the first `count` adoptions `made` that `docs` stand at, with every place it and those it stood on
   * changed. `undefined`: at none. `null`: one of them is not on record any more, so where it all started cannot be
   * told; some state on the way must never be taken for it.
   */
  private async trace(host: ProposalsCapability, docs: Docs, made: ReadonlyArray<{ operation: string; version: number }>, count: number): Promise<A | null | undefined> {
    const { format, book } = this.deps;
    const { id } = this.proposal;
    const known = (index: number): A | undefined => book.of(id).find((one) => one.version === made[index]!.version);
    const mayStand = (own: A, at: Docs): boolean => book.told(id)?.get(own.version) ?? format.mayStand?.(own, at) ?? book.stands(id, own, at);
    for (let index = count - 1; index >= 0; index -= 1) {
      const { operation, version } = made[index]!;
      if (book.told(id)?.get(version) === false) continue;
      const whole = known(index);
      if (whole) {
        if (book.stands(id, whole, docs)) return whole;
        continue;
      }
      let own = this.alone.get(operation);
      if (own && !mayStand(own, docs)) continue;
      const states = own === null ? null : await host.statesOf(operation);
      if (!states) {
        this.alone.set(operation, null);
        return null;
      }
      own = format.ownChange({ version, inputs: states.inputs ?? {} }, format.tidy(states.before), format.tidy(states.after));
      this.alone.set(operation, own);
      if (!mayStand(own, docs)) continue;
      // Adopted one right after another, each started where the one before it left off: the first tells what was before them all.
      let first = index;
      while (first > 0 && !known(first) && made[first - 1]!.version === made[first]!.version - 1) first -= 1;
      const start = first === index ? states : await host.statesOf(made[first]!.operation);
      const before = start && format.tidy(start.before);
      const earlier = before && (await this.trace(host, before, made, first));
      if (!before || earlier === null) {
        this.alone.set(operation, null);
        return null;
      }
      const adoption = format.adoptionOf(own, before, format.tidy(states.after), earlier);
      if (this.deps.host() === host) book.remember(id, adoption);
      if (book.stands(id, adoption, docs)) return adoption;
    }
    return undefined;
  }

  /**
   * Whether the settings the controls rest at change the artifact as it is now, over what stands adopted taken back.
   * Worked out, never drawn. `null`: cannot be told just now.
   */
  async restChanges(): Promise<boolean | null> {
    await this.opening;
    await this.running;
    await this.learn();
    const { format, book } = this.deps;
    const host = this.deps.host();
    const now = format.now();
    if (!host || !now || this.closed) return null;
    // One that goes by the artifact is never behind it.
    if (goesBy(this.proposal, this.state)) return false;
    const start = book.startFor(this.proposal.id, now);
    try {
      const { changes } = await this.effectAt(host, restOf(this.proposal, this.state.adopted), start, now, false);
      if (this.closed || format.now() !== now) return null;
      return Object.keys(changes).length > 0;
    } catch {
      // Whatever is wrong with it shows once a control is moved.
      return null;
    }
  }

  /** The person moved these controls, if only to where they already were: from now on they stay where they are put. */
  touch(ids: readonly string[]): void {
    const { busy, touched = [] } = this.state;
    if (!busy) this.patch({ touched: [...new Set([...touched, ...ids])] });
  }

  /** Moves controls; the effect follows. */
  set(inputs: ProposalInputs): void {
    if (this.state.busy) return;
    // (What is drawn of the option just picked stays until its effect is.)
    this.unwish();
    this.naming += 1;
    this.trying = false;
    this.touch(Object.keys(inputs).filter((id) => !sameJson(inputs[id], this.state.inputs[id])));
    this.patch({ inputs, dirty: true, hidden: false, news: null });
    this.pondering += 1;
    void this.compute();
  }

  /**
   * Puts the controls and the artifact back where they were (after an adoption: to what was adopted). A change that is
   * still to be looked at ({@link changed}) stays due: where the controls rest is asked of the artifact it left.
   */
  reset(): void {
    this.unwish();
    this.shown = null;
    this.again = false;
    this.trying = false;
    this.deps.format.clear();
    this.hush();
    this.patch({ inputs: restOf(this.proposal, this.state.adopted, this.state.measured), touched: [], dirty: false, hidden: false, ...NO_EFFECT, news: null, problem: null });
  }

  /**
   * The person went back to the document: the effect goes, the controls keep their place until one is moved again (those
   * nobody moved still follow a change that is yet to be looked at).
   */
  putAside(news: string | null): void {
    if (this.adopting || this.closed) return;
    if (!this.state.dirty || this.state.hidden) return this.peek(null, true);
    this.unwish();
    this.shown = null;
    this.again = false;
    this.deps.format.clear();
    this.hush();
    this.patch({ hidden: true, ...NO_EFFECT, news: this.missed() ?? news, problem: null });
  }

  /**
   * The window lost the focus (another app, another tab): as if the pointer had left, since a leave may never come.
   * Not when the focus went into a frame of this page (a web page being edited). The mouse moving again where it was
   * brings the look back.
   */
  private readonly windowLeft = (): void => {
    if (typeof document !== 'undefined' && document.hasFocus?.()) return;
    const { wished, pointed, back } = this;
    if (!wished && pointed === null) return;
    this.peek(null, true);
    this.naming += 1;
    this.pointed = null;
    if (this.outlined === 'governed') this.outline(null);
    this.back = wished ? () => this.peek(wished) : pointed === null ? back : () => this.name(pointed);
    globalThis.window?.addEventListener?.('pointermove', this.mouseStirred, true);
  };

  private readonly mouseStirred = (event: Event): void => {
    if ((event as PointerEvent).pointerType !== 'mouse') return;
    globalThis.window?.removeEventListener?.('pointermove', this.mouseStirred, true);
    this.back?.();
  };

  close(): void {
    this.closed = true;
    globalThis.window?.removeEventListener?.('blur', this.windowLeft);
    globalThis.window?.removeEventListener?.('pointermove', this.mouseStirred, true);
    this.unwish();
    this.naming += 1;
    this.outline(null);
    this.hush();
    this.deps.book.opened(this, false);
    clearTimeout(this.timer);
    // What is said while the panel is closed is still news when it opens.
    this.patch({ news: null });
    // Put forward and left alone: nothing of the person's to keep, and the next opening looks again.
    if (!this.adopting && this.offered !== null && this.state.inputs === this.offered) this.patch({ dirty: false, hidden: false, ready: false });
    this.deps.host()?.release(this.proposal.id);
    // An adoption on its way keeps the effect drawn until it is in.
    if (!this.adopting) this.deps.format.clear();
  }

  /** What is said of an adoption that did not go in: it stays until the person has seen it (moves a control, adopts again, closes). */
  private missed(): string | null {
    const { news } = this.state;
    const { words } = this.deps.format;
    return news === words.lost || news === words.lostAtRest ? news : null;
  }

  /** Takes the effect off the artifact: it is in now. */
  drop(): void {
    this.shown = null;
    this.hush();
    this.draw();
  }

  /** The one place that says which effect is drawn: of what is looked at, else of what is picked, else none. */
  private draw(): void {
    const { format } = this.deps;
    const on = this.glimpse ?? this.shown;
    if (on) format.show(on.changes, on.over);
    else format.clear();
    this.outline(null);
    this.aside({ looking: this.glimpse !== null });
  }

  /** Says something of what is on screen, in place of what it said before. */
  protected aside(next: Partial<Asides>): void {
    if (Object.entries(next).every(([key, value]) => sameJson(this.asides[key as keyof Asides], value))) return;
    this.asides = { ...this.asides, ...next };
    // (Nothing of the state changes: whoever draws the panel looks again.)
    this.patch({});
  }

  /** What was said of the effect goes with it. */
  private hush(): void {
    clearTimeout(this.pausing);
    this.pondering += 1;
    this.aside({ idle: {}, trouble: null });
  }

  /** The effect stands: once nothing moves for a while, says what is to be said of it. What was said before stays till then. */
  private ponder(): void {
    clearTimeout(this.pausing);
    const mine = ++this.pondering;
    const { shown } = this;
    if (!shown) return this.hush();
    const standing = (): boolean => mine === this.pondering && this.shown === shown && !this.closed && !this.adopting;
    this.pausing = setTimeout(() => void this.consider(shown, standing), PAUSE_MS);
  }

  private async consider(shown: Shown, standing: () => boolean): Promise<void> {
    const idle = await this.idling(shown, standing);
    if (!standing()) return;
    this.aside({ idle });
    // What is looked at is not what is picked: wait till that is back on screen.
    while (this.glimpse && standing()) await delay(PAUSE_MS);
    if (!standing()) return;
    const { format } = this.deps;
    const found = Object.keys(shown.changes).length > 0 ? await format.troubles?.(shown.changes, shown.over).catch(() => null) : null;
    if (standing()) this.aside({ trouble: found?.[0] ? { ...found[0], more: found.length - 1 } : null });
  }

  /** The controls moved that do nothing as the others are ({@link Asides.idle}). */
  private async idling(shown: Shown, standing: () => boolean): Promise<Asides['idle']> {
    const until = performance.now() + PONDER_MS;
    const { inputs, adopted, measured } = this.state;
    const rest = restOf(this.proposal, adopted, measured);
    const inTime = (): boolean => standing() && performance.now() < until;
    const host = this.deps.host();
    // One control moved: there is no other to keep it from anything.
    while (host && inTime() && this.proposal.controls.filter(({ id }) => !sameJson(inputs[id], rest[id])).length > 1) {
      try {
        const ask = this.asking(host, this.deps.book.startFor(this.proposal.id, shown.over), shown.over, inTime);
        const tries = await host.tries(this.proposal.id);
        const patient: ProposalAsk = async (at, options) => {
          while (inTime() && (this.awaited > 0 || this.running)) await delay(PATIENT_MS);
          return ask(at, options);
        };
        return await tries.overruled({ inputs, rest }, patient);
      } catch (error) {
        // Given way to what the person waits for: once more, most of it is at hand by now.
        if ((error as { code?: string } | null)?.code !== 'superseded') break;
        await delay(PATIENT_MS);
      }
    }
    return {};
  }

  /** The person asks where that is. */
  seek(): void {
    const { trouble } = this.asides;
    if (!trouble) return;
    this.peek(null, true);
    this.deps.format.seek?.(trouble);
  }

  private outline(what: Outlined | null): void {
    const { outline } = this.deps.format;
    if (!outline || (!what && !this.outlined)) return;
    clearTimeout(this.fading);
    const mine = ++this.outlining;
    this.outlined = what?.what ?? null;
    const told = (count: number): void => {
      if (mine === this.outlining && !this.closed) this.aside({ many: count > MOST_OUTLINED ? count : null });
    };
    const count = outline(what);
    if (typeof count === 'number') told(count);
    else void count.then(told, () => {});
    if (what?.ms) this.fading = setTimeout(() => this.outline(null), what.ms);
  }

  /** What is picked, as changes over `over`. */
  private picked(over: ProposalArtifact): ProposalChanges {
    return this.shown?.over === over ? this.shown.changes : {};
  }

  /** The next move is a finger's on an option: there is no looking first, so what it changed shows for a moment after. */
  tapped(): void {
    const { inputs, touched = [], dirty } = this.state;
    this.before = { inputs, touched: dirty ? touched : [] };
  }

  private async flash(): Promise<void> {
    // What is drawn is of an earlier move: the one after it is on its way.
    if (this.again) return;
    const { before, shown } = this;
    this.before = null;
    const host = this.deps.host();
    if (!before || !shown || !host || !this.deps.format.outline) return;
    const standing = (): boolean => this.shown === shown && !this.glimpse && !this.closed;
    // Tapped in a row, the one in between may never have been drawn: it is worked out for this.
    this.awaited += 1;
    const was = await this.workOut(host, before.inputs, before.touched, shown.over, standing, true).catch(() => null).finally(() => (this.awaited -= 1));
    if (was && standing()) this.outline({ what: 'differs', from: was.changes, to: [shown.changes], over: shown.over, ms: FLASH_MS });
  }

  /** The pointer rests on a control's name: what that control has a say in is outlined. `null`: it left. `tap`: a finger's, for a moment. */
  name(control: string | null, tap = false): void {
    this.back = null;
    this.pointed = tap ? null : control;
    clearTimeout(this.leaving);
    const mine = ++this.naming;
    if (control === null) this.leaving = setTimeout(() => mine === this.naming && this.outline(null), LEAVE_MS);
    else if (this.mayPeek() && this.deps.format.outline) {
      this.awaited += 1;
      void this.governed(control, tap, () => mine === this.naming && !this.closed).catch(() => {}).finally(() => (this.awaited -= 1));
    }
  }

  private async governed(control: string, tap: boolean, standing: () => boolean): Promise<void> {
    this.peek(null, true);
    await this.opening;
    await this.running;
    await this.learn();
    await this.measure();
    const host = this.deps.host();
    const now = this.deps.format.now();
    if (!host || !now || !standing()) return;
    const { inputs, adopted, measured } = this.state;
    const ask = this.asking(host, this.deps.book.startFor(this.proposal.id, now), now, () => standing() && this.deps.format.now() === now);
    const to = await (await host.tries(this.proposal.id)).governs(control, { inputs, rest: restOf(this.proposal, adopted, measured) }, ask);
    const from = await ask(inputs, { quiet: true });
    this.outline({ what: 'governed', from, to, over: now, ...(tap ? { ms: NAME_FLASH_MS } : {}) });
  }

  /**
   * The pointer rests on something to pick (`inputs`: what it would put in place): it is drawn as if it were picked, and
   * nothing else changes. `null`: it left, and what is picked is drawn again, a moment later unless `now`.
   */
  peek(inputs: ProposalInputs | null, now = false): void {
    this.back = null;
    clearTimeout(this.leaving);
    if (inputs) {
      this.naming += 1;
      if (this.outlined === 'governed') this.outline(null);
    }
    if (inputs && this.mayPeek()) {
      this.wished = inputs;
      void this.look();
    } else if (this.wished && (now || inputs)) {
      const drawn = this.glimpse !== null;
      this.unwish();
      if (drawn) this.draw();
    } else if (this.wished) this.leaving = setTimeout(() => this.peek(null, true), LEAVE_MS);
  }

  /** Whether an effect may be drawn just for looking. */
  protected mayPeek(): boolean {
    return !this.closed && !this.adopting && !this.state.busy && !this.busyHand();
  }

  /** Whether the picture as it runs can show these changes. */
  protected canDraw(_changes: ProposalChanges, _now: ProposalArtifact): boolean {
    return true;
  }

  /** What is looked at counts no more; what is drawn of it is the caller's to put right. */
  private unwish(): void {
    clearTimeout(this.leaving);
    this.wished = null;
    this.glimpse = null;
  }

  /** An option is being looked at. */
  get peeking(): boolean {
    return this.wished !== null;
  }

  /** The picture turned out not to take what is looked at: as if the pointer were not there. */
  protected blind(): void {
    if (!this.glimpse) return;
    this.glimpse = null;
    this.draw();
  }

  /** Works out what is looked at and draws it: one at a time, and always the latest. */
  private async look(): Promise<void> {
    if (this.glancing) return;
    this.glancing = true;
    this.awaited += 1;
    try {
      while (this.wished) {
        // What is picked, and where the controls rest, go first.
        await this.opening;
        await this.running;
        await this.learn();
        await this.measure();
        const { wished } = this;
        const host = this.deps.host();
        const now = this.deps.format.now();
        if (!wished || !host || !now) return;
        if (this.running) continue;
        const { inputs, touched = [] } = this.state;
        const standing = (): boolean => this.wished === wished && this.deps.format.now() === now && this.state.inputs === inputs;
        const work = await this.workOut(host, { ...inputs, ...wished }, [...new Set([...touched, ...Object.keys(wished)])], now, standing, true).catch(() => null);
        if (!standing()) continue;
        if (!work || !this.canDraw(work.changes, now)) return this.blind();
        this.glimpse = { changes: work.changes, over: now };
        this.draw();
        return this.outline({ what: 'differs', from: this.picked(now), to: [work.changes], over: now });
      }
    } finally {
      this.glancing = false;
      this.awaited -= 1;
    }
  }

  /** `true` while the person is in the middle of something: the effect waits for it to end. */
  protected busyHand(): boolean {
    return false;
  }

  /** The artifact changed underneath. */
  changed(): void {
    if (this.adopting || this.closed) return;
    clearTimeout(this.timer);
    this.timer = setTimeout(() => {
      if (this.busyHand()) return; // whoever ends it calls changed() again
      this.timer = undefined;
      if (!this.state.dirty || this.state.hidden) return void this.settleRest().then(() => this.look());
      const drawn = this.shown !== null;
      void this.compute().then(() => {
        void this.look();
        if (drawn && this.shown && this.state.news === null) this.patch({ news: this.deps.format.words.recomputed });
      });
    }, RECOMPUTE_MS);
  }

  /**
   * What the proposal comes to at some settings, as changes over `now`: nothing is drawn, nothing of the panel moves.
   * Remembered for as long as the artifact, what it is worked out from and where the controls rest stay the same ones.
   */
  protected async effectAt(host: ProposalsCapability, inputs: ProposalInputs, start: Start<A>, now: ProposalArtifact, quiet: boolean): Promise<Effect> {
    const { format } = this.deps;
    const keyOf = (at: ProposalInputs): string => JSON.stringify(this.proposal.controls.map(({ id }) => at[id]));
    const at = start.adoption && format.landed ? restOf(this.proposal, start.adoption.inputs, this.state.measured) : null;
    const rest = at && keyOf(at);
    if (this.worked?.now !== now || this.worked.start !== start.artifact || this.worked.rest !== rest) this.worked = { now, start: start.artifact, rest, effects: new Map(), resting: null };
    const { worked } = this, { effects } = worked;
    const key = keyOf(inputs);
    const had = effects.get(key);
    if (had) return had;
    // Where they rest, the artifact is as it is.
    if (key === rest) return { changes: {}, skipped: 0 };
    const settle = at ? this.landing(await (worked.resting ??= this.restingAt(host, at, start, quiet).catch((error) => {
      worked.resting = null;
      throw error;
    })), start, now, this.proposal.controls.some(({ id, kind }) => kind === 'choice' && !sameJson(at[id], inputs[id]))) : format.settle;
    const { changes, skippedLocked } = await host.compute(this.proposal.id, inputs, start.artifact, { ...(settle ? { settle } : {}), quiet });
    const effect = { changes: format.overNow(changes, at ? { artifact: now } : start, now), skipped: skippedLocked };
    // (The oldest goes: each may hold a whole page of text.)
    if (effects.size >= EFFECTS) effects.delete(effects.keys().next().value!);
    effects.set(key, effect);
    return effect;
  }

  /** What the controls come to where they rest, over `start`. It is only held against the rest: whether it could be written does not matter. */
  private async restingAt(host: ProposalsCapability, at: ProposalInputs, start: Start<A>, quiet: boolean): Promise<ProposalChanges> {
    const { settle } = this.deps.format;
    const { changes } = await host.compute(this.proposal.id, at, start.artifact, { ...(settle ? { settle: ((docs, changed) => ({ ...settle(docs, changed), unreadable: [] })) as ProposalSettle } : {}), quiet });
    return changes;
  }

  /**
   * What is to be written of settings worked out over `start`: as it lands on `now` ({@link ProposalFormat.landed}), and that
   * has to be writable too. `picked`: another of several options was picked on the way from rest.
   */
  private landing(rest: ProposalChanges, start: Start<A>, now: ProposalArtifact, picked: boolean): ProposalSettle {
    const { format } = this.deps;
    return (docs, changed) => {
      const asked = format.settle?.(docs, changed) ?? { changes: changed, unreadable: [] };
      if (asked.unreadable.length > 0) return asked;
      const landed = new Map(Object.entries(format.landed!(rest, Object.fromEntries(asked.changes) as ProposalChanges, start, now, picked)));
      return format.settle ? format.settle(new Map(Object.entries(now.docs)), landed, true) : { changes: landed, unreadable: [] };
    };
  }

  /** {@link effectAt}, for the host's own tries; given up once not `standing`. */
  protected asking(host: ProposalsCapability, start: Start<A>, now: ProposalArtifact, standing = (): boolean => true): ProposalAsk {
    return async (inputs, { quiet }) => {
      const { changes } = await this.effectAt(host, inputs, start, now, quiet);
      if (!standing()) throw Object.assign(new Error('no longer asked for'), { code: 'superseded' });
      return changes;
    };
  }

  /** Works the effect out for the controls as they are; resolves once the latest is drawn. */
  protected compute(): Promise<void> {
    if (this.running) {
      this.again = true;
      return this.running;
    }
    this.running = (async () => {
      do {
        this.again = false;
        await this.computeOnce();
      } while (this.again && !this.closed);
    })().finally(() => {
      this.running = null;
    });
    return this.running;
  }

  /** What opening tried did change something and is now drawn. */
  protected putForward(): void {}

  /** Every place an effect was seen to change. */
  protected seen(_changes: ProposalChanges): void {}

  /**
   * What `inputs` come to with the controls `moved` moved: on a panel that goes by the artifact, only what those have a
   * say in. `null`: no longer asked for (`standing`).
   */
  private async workOut(host: ProposalsCapability, inputs: ProposalInputs, moved: readonly string[], now: ProposalArtifact, standing: () => boolean, quiet = false): Promise<Work | null> {
    const start = this.deps.book.startFor(this.proposal.id, now);
    const following = goesBy(this.proposal, this.state);
    // Nothing of it moved: it stands where the artifact does.
    if (following && moved.length === 0) return { changes: {}, skipped: 0, vague: false, missed: [] };
    const { changes, skipped } = await this.effectAt(host, inputs, start, now, quiet);
    if (!standing()) return null;
    return following ? { ...(await this.reached(host, changes, inputs, moved, start, now)), skipped } : { changes, skipped, vague: false, missed: [] };
  }

  private async computeOnce(): Promise<void> {
    const { format, book } = this.deps;
    if (!(await Promise.race([this.learn().then(() => true), delay(LEARN_MS)]))) {
      if (this.closed || !this.state.dirty) return;
      // Worked out over what was adopted, the effect would pile up: rather none, until what was before is read.
      this.drop();
      this.patch({ ...NO_EFFECT, news: this.missed(), problem: format.words.unread });
      this.late ??= this.learn().then(() => {
        this.late = null;
        if (!this.closed && this.state.dirty) void this.compute();
      });
      return;
    }
    const host = this.deps.host();
    // 等起点的工夫面板可能已经关了：这时再算会起一个没人停的 Worker。
    if (this.closed || !host || this.state.hidden) return;
    // Changed again since it was adopted: putting the controls back means where they rest without it.
    book.rest(this.proposal);
    await this.measure();
    const now = format.now();
    if (this.closed || !now || this.state.hidden) return;
    const { inputs, touched = [] } = this.state;
    if (goesBy(this.proposal, this.state) && touched.length === 0) {
      this.drop();
      this.patch({ ...NO_EFFECT, problem: null });
      return;
    }
    const trial = !this.state.dirty;
    // Moved, or put back, while it ran: what comes out is about neither.
    const overtaken = (): boolean => this.closed || this.state.hidden || this.state.dirty === trial || (trial && !this.trying);
    try {
      const work = await this.workOut(host, inputs, touched, now, () => !overtaken() && format.now() === now);
      if (overtaken()) return;
      // The artifact changed while this ran: its result is about one that is gone (on trial: nothing to put forward).
      if (!work || format.now() !== now) {
        this.again = !trial;
        return;
      }
      const { changes, skipped, vague, missed } = work;
      // Tried on opening and nothing would change: as if it had not been.
      if (trial && Object.keys(changes).length === 0) return;
      if (trial) this.offered = this.state.inputs;
      this.seen(changes);
      // What is recorded as adopted: a control of which something could not be written stays where it rested.
      const rest = restOf(this.proposal, this.state.adopted, this.state.measured);
      const recorded = missed.length > 0 ? { ...inputs, ...Object.fromEntries(missed.map((control) => [control, rest[control]!])) } : inputs;
      this.shown = { changes, inputs: recorded, over: now, theirs: format.theirs?.() };
      this.draw();
      void this.flash();
      this.patch({ ...(trial ? { dirty: true } : {}), ready: !this.again && Object.keys(changes).length > 0, skipped, vague, missed: missed.length > 0 ? missed : undefined, problem: null });
      if (trial) this.putForward();
      if (!this.again) this.ponder();
    } catch (error) {
      // Given up for a newer one, or with the panel: there is nothing to say about it.
      const { code } = (error ?? {}) as { code?: string };
      if (this.closed || !this.state.dirty || code === 'superseded' || code === 'closed') return;
      this.drop();
      this.patch({ ...NO_EFFECT, news: this.missed(), problem: `算不出来：${error instanceof Error ? error.message : String(error)}` });
    }
  }

  /**
   * Of `changes` (over `now`), only what the controls the person moved have a say in. It is worked out once more with
   * all of them put back where they rest: what differs is what moving them did. Then with each of them alone at another
   * setting, for places that come out as they were and are theirs all the same. What is the same every time is left as
   * the artifact has it. So a control nobody moved never takes back what was changed by hand, however roughly it was
   * measured. `vague`: some of what is left may be theirs all the same, there was no telling.
   */
  private async reached(host: ProposalsCapability, changes: ProposalChanges, inputs: ProposalInputs, touched: readonly string[], start: Start<A>, now: ProposalArtifact): Promise<{ changes: ProposalChanges; vague: boolean; missed: string[] }> {
    const { format } = this.deps;
    const { id, controls } = this.proposal;
    const moved = controls.map((control) => control.id).filter((control) => touched.includes(control));
    // All of it moved: all of it is theirs.
    if (moved.length === controls.length) return { changes, vague: false, missed: [] };
    const rest = restOf(this.proposal, this.state.adopted, this.state.measured);
    // Two that do the same show nothing one at a time: put back alone, the other one still does it. So all of them put
    // back comes first; without it there is no telling what moving them did: better no effect than a part of one. A
    // setting nobody chose that cannot be worked out is no reason to refuse the one chosen: the person hears of what it
    // leaves open (`untold`).
    const { still, by, untold, probes } = await (await host.tries(id)).reaching({ moved, inputs, rest }, this.asking(host, start, now));
    // Where `still` differs is what this time's moves ask to have written; `by` says which of it is whose.
    const { changes: kept, left, missed = [] } = await host.only(now.docs, changes, probes, still ? { still, by: by.filter(([control]) => !sameJson(inputs[control], rest[control])) } : undefined);
    const vague = untold && left;
    if (!format.settle) return { changes: kept, vague, missed };
    const { changes: settled } = format.settle(new Map(Object.entries(now.docs)), new Map(Object.entries(kept)), start.adoption !== undefined && format.landed !== undefined);
    return { changes: Object.fromEntries(settled) as ProposalChanges, vague, missed };
  }

  /**
   * What an adoption stands on: the version, and the documents of that version with the effect worked out over them.
   * The host hears of a new version before the page has read it (just reconnected), so the two are only taken together
   * once the page has caught up. `null` when there is no effect any more. `same`: it still writes what `wanted`, the
   * effect the person said yes to, did.
   */
  private async ground(host: ProposalsCapability, wanted: Shown): Promise<{ basis: ProposalBasis; now: ProposalArtifact; seen: Shown; same: boolean } | null> {
    const { format } = this.deps;
    const until = performance.now() + GROUND_MS;
    let judged: { seen: Shown; same: boolean } = { seen: wanted, same: true };
    for (;;) {
      // This page's own edits go first, then the version they made is what the commit stands on.
      if (!(await format.settleEdits())) throw new Error(format.words.unsaved);
      if (this.deps.host() !== host) return null;
      if (this.running || this.shown?.over !== format.now()) await this.compute();
      const seen = this.shown;
      if (!seen) return null;
      if (judged.seen !== seen) {
        const others = seen.theirs === undefined || seen.theirs !== wanted.theirs;
        const same = await host.asSeen({ docs: wanted.over.docs, changes: wanted.changes }, { docs: seen.over.docs, changes: seen.changes }, others, format.settle);
        judged = { seen, same };
      }
      const basis = await host.basis();
      if (this.deps.host() !== host) return null;
      // From here to the commit nothing waits.
      const now = format.now();
      if (now && format.caughtUp() && basis.version === host.version() && this.shown === seen && seen.over === now) return { basis, now, ...judged };
      if (performance.now() >= until) throw new Error(format.words.lagging);
      await delay(GROUND_STEP_MS);
    }
  }

  /** Waits for the effect to reach the screen, where drawing takes a while; `false`: it is not to be written after all. */
  protected drawn(): Promise<boolean> {
    return Promise.resolve(true);
  }

  /** Writes the effect shown. The controls are locked from the click on: what is moved after it is a new change. */
  async adopt(): Promise<void> {
    const { format, book } = this.deps;
    const host = this.deps.host();
    if (!host || this.adopting || !this.state.ready) return;
    // What goes in is what is picked, and that is on screen first ({@link drawn}).
    this.peek(null, true);
    this.adopting = true;
    this.patch({ busy: true, news: null, problem: null });
    const { proposal } = this;
    let step: Step<A> | null = null;
    let sent: Sent<A> | null = null;
    try {
      const wanted = this.shown;
      if (!(await this.drawn())) return;
      const ground = wanted && (await this.ground(host, wanted));
      if (this.deps.host() !== host) return;
      if (!ground?.same) {
        this.patch({ news: this.shown ? format.words.stale : null });
        return;
      }
      const { basis, now } = ground;
      const { inputs, changes } = ground.seen;
      step = format.begin(proposal, now, changes, () => host.isPast(basis.version));
      if (!step) throw new Error(format.words.lagging);
      sent = { deps: this.deps, host, proposal, basis, inputs, changes, now, from: book.standing(proposal.id, now.docs), step };
      const receipt = await host.commit(proposal.id, { basis, inputs, docs: now.docs, changes });
      await land(sent, receipt);
      step = null;
      settlePanel(sent, receipt.version);
    } catch (error) {
      if (this.deps.host() !== host) return;
      const { code, operation } = (error ?? {}) as { code?: string; operation?: string };
      if (code === 'unsure' && sent && operation !== undefined) {
        // It may be in: the place is kept until that is known.
        step = null;
        this.patch({ unsure: this.state.unsure + 1 });
        void follow(sent, operation);
      } else {
        step?.drop();
        step = null;
        if (code === 'stale') {
          // What changed may still be on its way here; when it comes the effect is worked out once more.
          await this.compute();
          this.patch({ news: format.words.stale });
        } else this.patch({ problem: `没能采纳：${error instanceof Error ? error.message : String(error)}` });
      }
    } finally {
      step?.drop();
      this.adopting = false;
      if (this.deps.host() === host) {
        this.patch({ busy: false });
        if (this.closed) format.clear();
        else if (!this.state.dirty) void this.settleRest();
        else {
          const last = this.shown?.over ?? format.last();
          if (format.now() !== last) this.changed();
        }
      }
    }
  }
}

/** Of the proposals `before`, those not among `proposals` any more. */
export const goneFrom = (before: readonly Proposal[], proposals: readonly Proposal[]): string[] => before.filter(({ id }) => !proposals.some((one) => one.id === id)).map(({ id }) => id);

/**
 * Proposals adopted from another window (one adopted here says so itself, once its change is in): puts the panels
 * there and calls `onAdopted` for each.
 */
export function adoptedElsewhere(store: PanelStore, panels: Readonly<Record<string, PanelState>>, before: readonly Proposal[], proposals: readonly Proposal[], onAdopted: (proposal: Proposal) => void): void {
  for (const proposal of proposals) {
    const last = proposal.adopted.at(-1);
    const known = before.find((one) => one.id === proposal.id);
    if (panels[proposal.id] && !panels[proposal.id]!.busy && last && known && known.adopted.at(-1)?.operation !== last.operation && panels[proposal.id]!.last?.version !== last.version) {
      store.standAt(proposal, last.inputs);
      store.patch(proposal, { last, standsOn: undefined });
      onAdopted(proposal);
    }
  }
}
