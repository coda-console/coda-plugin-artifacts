// 已修改（Coda Artifacts）：新增文件。助手给的可调方案在白板上的一侧：控件的取值、看效果、采纳（一步撤销，位置在提交前占住）、视角。面板本身在 proposals.tsx。见 vendor/open-artifacts/CHANGES.md。
/**
 * The agent's adjustable proposals on the board (`docs/runtime.md`, section 4).
 *
 * A proposal hangs on a comment thread; its panel shows in the thread's card
 * (`proposals.tsx`). While a card is open and the person has moved a
 * control, the board is drawn as the proposal would leave it
 * (`state/shown-board.ts`): nothing is written, nothing enters undo, no one
 * else sees it. Closing the card puts the board back; the controls keep
 * their place for the next time.
 *
 * - One computation at a time: moves made meanwhile wait, and only the
 *   latest is computed next, so a drag keeps up even when computing is slow.
 *   What came out for a setting already left is still drawn on the way.
 * - When the board changes underneath, the effect is worked out again from
 *   the board as it is, once the person's own gesture has ended.
 * - Adopting writes through the host as one version. The change comes back
 *   as anyone's would; it is recorded here as this person's own undo step.
 *   The effect stays drawn until the change is in, so nothing flashes.
 * - What goes in is what was shown: if the board turns out to have changed,
 *   nothing is written, the effect is redrawn and the person decides again.
 *   The version it stands on is that of the very documents it was worked out
 *   over, also when the page has just reconnected.
 * - Whether it went in may stay unknown (the answers got lost). The panel is
 *   free again then and says so; its place in the undo history is kept, and
 *   the host is asked, never sent it again, until it is known: gone in, it
 *   ends as any other adoption; not gone in, the place goes.
 * - One that had not gone in when asked may still be on its way to the host.
 *   It can only become the very next version after the one it stands on, so
 *   as soon as the board goes past that version a place is kept again and
 *   the host is asked once more, without a word: that settles it.
 * - Once the change of an adoption may show on the board, undo waits until
 *   its step is there (or is known not to be), rather than taking back an
 *   earlier one.
 * - Adjusting an adopted proposal again starts from the board as it is, with
 *   what the adoption changed put back to before it (`lib/origin.ts`), so
 *   effects never pile up. Once someone changed one of those places again,
 *   it starts from the board as it is and the controls go back to where the
 *   proposal put them.
 * - The view holds still while a control is dragged. Once it is let go, what
 *   the effect changed comes into sight if it is not (`lib/room.ts`), counted
 *   each time from the view the panel opened with: it comes back as large as
 *   that once there is room, and all the way when the card closes.
 */

import { create } from 'zustand';
import type { Proposal, ProposalArtifact, ProposalBasis, ProposalChanges, ProposalInputs, ProposalReceipt, ProposalsCapability, ProposalSettle } from '@openartifactsai/runtime';
import { canonicalValuesEqual, elementBounds, settleDocuments, unionBounds, type BoardElement, type Box, type DocumentMap, type DocumentValue, type ElementMeasure } from '@openartifactsai/whiteboard-core';
import { surfaceRef } from '../canvas/surface.ts';
import { maybeSession } from '../services/session.ts';
import { syncForProposals, type ProposalSync } from '../services/sync.ts';
import { cameraGliding, glideCamera, stopCameraGlide } from '../services/viewport.ts';
import { sameCamera, type Camera } from '../lib/camera.ts';
import { adoptionOf, boxesOf, contentOf, mayStand, rebased, sameSize, standing, startOf, tidy, written, type Adoption, type Docs } from '../lib/origin.ts';
import { bringIntoSight, crosses, inSight, onScreen, type Sides } from '../lib/room.ts';
import { useBoard } from '../state/board.ts';
import { useCamera } from '../state/camera.ts';
import { currentMeasures, shownMeasures } from '../state/measures.ts';
import { clearPreview, showPreview, useShownBoard } from '../state/shown-board.ts';

/** After the board changed underneath, wait for a pause this long before working the effect out again. */
const RECOMPUTE_MS = 150;
/** A card waits at most this long for what its panel changes to be known. */
const AREA_MS = 400;
/** The view follows a key pressed or a letter typed after a pause this long: more are likely to come. */
export const TYPING_MS = 400;
/** Most settings a proposal is tried at, unseen, to know what it changes. */
const PROBES = 10;
/** The latest adoptions of a proposal kept at hand; any other is read from the version history when the board stands at it. */
const ADOPTIONS = 10;
/** Moving a control waits at most this long for what was adopted before to be read; then the panel says so and goes on trying. */
const LEARN_MS = 1500;
const LEARN_RETRY_MS = [250, 500, 1000, 2000, 5000] as const;
/** An adoption waits at most this long for the page to have read the board as it is. */
const GROUND_MS = 10_000;
const GROUND_STEP_MS = 50;

/** What the panel says besides what is wrong. */
export const NOTES = {
  recomputed: '白板变了，效果已按现在的样子重算',
  stale: '白板刚变了，效果已经重画，再看一眼',
  unread: '采纳之前的样子还没读到，正在重试',
  unsure: '还不确定写进去没有，连上就查',
  landed: '刚才那次已经写进去了',
  lost: '刚才那次没写进去，可以再点「采纳」',
  lostAtRest: '刚才那次没写进去',
} as const;

const delay = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

/** Where a panel stands. */
export interface PanelState {
  inputs: ProposalInputs;
  /** The controls stand somewhere the board does not: an effect shows, or is on its way. */
  dirty: boolean;
  /** The last effect worked out changes something, and it is of the latest inputs. */
  ready: boolean;
  busy: boolean;
  skipped: number;
  news: string | null;
  problem: string | null;
  /** Adoptions sent of which it is not known yet whether they went in. */
  unsure: number;
  /** The inputs last adopted, while the adoption stands (undo takes it back): where the controls rest. */
  adopted: ProposalInputs | null;
  /** The last adoption, whatever became of it since. */
  last: { inputs: ProposalInputs; version: number } | null;
  /**
   * Whether the board is as {@link PanelState.last} left it: `undefined` while its version tells; after an undo `null`
   * (it is not), after a redo the content that is (until the board changes again).
   */
  standsOn?: unknown;
}

/** What a proposal changes (board units): those elements as they stand, and as far as the settings tried take them. */
export interface Areas {
  now: Box;
  reach: Box;
}

export interface ProposalsState {
  proposals: readonly Proposal[];
  panels: Readonly<Record<string, PanelState>>;
  /** What each opened proposal changes (`null`: could not be told), so its card keeps off it. */
  areas: Readonly<Record<string, Areas | null>>;
  /** The version the board is as of. */
  version: number | undefined;
  /** The proposal whose panel is on screen. */
  open: string | null;
}

/** The proposals and where their panels stand. */
export const useProposals = create<ProposalsState>()(() => ({ proposals: [], panels: {}, areas: {}, version: undefined, open: null }));

/** Whether a control means anything with the others at `inputs`: the host knows. */
export const enabled = (proposal: Proposal, control: string, inputs: ProposalInputs): boolean => capability?.isEnabled(proposal.id, control, inputs) ?? true;

/** Whether an effect is being looked at: from the first control touched until it is put back, adopted or the card closes. */
export const useTuning = (): boolean => useProposals((state) => state.open !== null && (state.panels[state.open]?.dirty ?? false));

let capability: ProposalsCapability | null = null;
/** How large an element not on the board would be drawn; told by the view, which can lay it out. */
let measureUnseen: (element: BoardElement) => ElementMeasure | undefined = () => undefined;
export function setMeasureUnseen(measure: typeof measureUnseen): void {
  measureUnseen = measure;
}
/** What each proposal's adoptions changed, oldest first, as far as this page knows. */
const adoptions = new Map<string, readonly Adoption[]>();

export const defaultsOf = (proposal: Proposal): ProposalInputs => Object.fromEntries(proposal.controls.map((control) => [control.id, control.value]));
/** Where the controls stand when nothing is being tried: at what was adopted, else where the proposal put them. */
const restOf = (proposal: Proposal, adopted: ProposalInputs | null): ProposalInputs => ({ ...defaultsOf(proposal), ...adopted });
export const sameJson = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b);

export function panelOf(proposal: Proposal): PanelState {
  const known = useProposals.getState().panels[proposal.id];
  if (known) return known;
  const last = proposal.adopted.at(-1) ?? null;
  return { inputs: restOf(proposal, last?.inputs ?? null), dirty: false, ready: false, busy: false, skipped: 0, news: null, problem: null, unsure: 0, adopted: last?.inputs ?? null, last };
}

/** Whether the host still has it: not once its thread was deleted or another panel took its place. */
const listed = (proposal: Proposal): boolean => useProposals.getState().proposals.some((one) => one.id === proposal.id);

/** (Nothing is kept for a panel that is gone.) */
function patch(proposal: Proposal, change: Partial<PanelState>): void {
  if (!listed(proposal)) return;
  useProposals.setState((state) => ({ panels: { ...state.panels, [proposal.id]: { ...panelOf(proposal), ...change } } }));
}

/** The board now stands at what was adopted with `adopted` (`null`: at none of it); the controls follow unless they are being tried. */
function standAt(proposal: Proposal, adopted: ProposalInputs | null): void {
  patch(proposal, { adopted, ...(panelOf(proposal).dirty ? {} : { inputs: restOf(proposal, adopted) }) });
}

/* ------------------------------------------------------------------------ */
/* What a proposal computes from                                            */
/* ------------------------------------------------------------------------ */

let taken: { board: unknown; measures: unknown; artifact: ProposalArtifact } | null = null;

/**
 * The board now: its documents and measured boxes (the same object while neither changed: the title and the drawing
 * order count as much as the elements). The page measures what changed only once it is drawn, after the board store told
 * of it: the same board may come with other boxes a moment later.
 */
function artifactNow(): ProposalArtifact | null {
  const sync = syncForProposals();
  if (!sync) return null;
  const { board } = useBoard.getState();
  const measures = currentMeasures();
  // The documents come of the whole board; a part of it staying the same says nothing about the rest.
  if (taken?.board === board && taken.measures === measures) return taken.artifact;
  const next = { docs: Object.fromEntries(sync.documents()) as ProposalArtifact['docs'], boxes: boxesOf(board.content.elements, measures) };
  const artifact = taken && sameJson(taken.artifact.boxes, next.boxes) && canonicalValuesEqual(taken.artifact.docs, next.docs) ? taken.artifact : next;
  taken = { board, measures, artifact };
  return artifact;
}

let begun: { now: ProposalArtifact; adoption: Adoption; artifact: ProposalArtifact } | null = null;

/** What a proposal works from: the board now, or, standing at an adoption, with that taken back (the same object while neither changed). */
function startFor(id: string, now: ProposalArtifact): { artifact: ProposalArtifact; adoption?: Adoption } {
  const adoption = standing(adoptions.get(id) ?? [], now.docs);
  if (!adoption) return { artifact: now };
  if (begun?.now !== now || begun.adoption !== adoption) begun = { now, adoption, artifact: startOf(adoption, now.docs, currentMeasures()) as ProposalArtifact };
  return { artifact: begun.artifact, adoption };
}

function remember(id: string, adoption: Adoption): void {
  const others = (adoptions.get(id) ?? []).filter((one) => one.version !== adoption.version);
  adoptions.set(id, [...others, adoption].sort((a, b) => a.version - b.version).slice(-ADOPTIONS));
}

/** The controls rest at the adoption the board stands at; at none, where the proposal put them. */
function rest(proposal: Proposal): void {
  const now = artifactNow();
  if (!now) return;
  const at = standing(adoptions.get(proposal.id) ?? [], now.docs)?.inputs ?? null;
  if (!sameJson(at, panelOf(proposal).adopted)) standAt(proposal, at);
}

/** The effect as changes over the board now. Worked out from an earlier state, it is settled once more: others may have built on what it takes away. */
function overNow(changes: ProposalChanges, { artifact, adoption }: ReturnType<typeof startFor>, now: ProposalArtifact): ProposalChanges {
  if (!adoption) return changes;
  const moved = rebased(changes, adoption, artifact.docs, now.docs) as ProposalChanges;
  return Object.fromEntries(settle(new Map(Object.entries(now.docs)), new Map(Object.entries(moved))).changes);
}

/* ------------------------------------------------------------------------ */
/* What became of an adoption                                               */
/* ------------------------------------------------------------------------ */

/** An adoption as it was sent: what its undo step and adjusting it again are made of, whenever it is known that it went in. */
interface Sent {
  host: ProposalsCapability;
  sync: ProposalSync;
  proposal: Proposal;
  basis: ProposalBasis;
  inputs: ProposalInputs;
  changes: ProposalChanges;
  /** The board it stood on, as large as it was drawn then, and the adoption that stood at. */
  now: ProposalArtifact;
  measures: ReturnType<typeof currentMeasures>;
  from: Adoption | undefined;
  /** Its place in the undo history. */
  record: ReturnType<ProposalSync['reserve']>;
}

/** Those found not to have gone in while they still could, by operation: until the board goes past the version they stand on. */
const lost = new Map<string, Sent>();

/** Keeps the place of an adoption standing on `basis` in the undo history. */
const placeOf = (host: ProposalsCapability, sync: ProposalSync, basis: ProposalBasis): Sent['record'] => sync.reserve(() => host.isPast(basis.version));

/**
 * Resolves once the board on this page holds what was written as `version` (`false`: this page stopped). Its event may
 * be waiting behind the documents being read again (just reconnected).
 */
async function arrived({ host, sync }: Sent, version: number, changed: readonly string[], after: Docs): Promise<boolean> {
  while (capability === host && syncForProposals() === sync) {
    if (sync.caughtUp() && (host.version() ?? 0) >= version) return true;
    // Someone going on typing keeps it from having caught up.
    const docs = sync.documents();
    if (changed.every((path) => canonicalValuesEqual(docs.get(path) ?? null, after[path] ?? null))) return true;
    await delay(GROUND_STEP_MS);
  }
  return false;
}

/** It went in: its undo step goes where its place was kept, and adjusting it again starts from before it. */
async function land(sent: Sent, { operation, version, changed }: ProposalReceipt): Promise<void> {
  const { host, proposal, inputs, now, measures, record } = sent;
  // The step is what this adoption changed, over the documents it stood on, whatever the board came to look like by
  // the time its event got here. The host may have tidied something along with it: then that version has the last
  // word. Should it not be readable, the step is what was asked for.
  const changes: Record<string, DocumentValue | null> = { ...sent.changes };
  if (changed.some((path) => !(path in changes))) {
    const states = await host.statesOf(operation).catch(() => null);
    if (states) {
      for (const path of changed) changes[path] = states.after[path] ?? null;
    }
  }
  const docs = written(now.docs, changes);
  if (changed.length === 0) record(null);
  else {
    const ids = new Set(changed.flatMap((path) => /^elements\/([^/]+)$/.exec(path)?.[1] ?? []));
    const [before, after] = [contentOf(now.docs), contentOf(docs)];
    const recorded = arrived(sent, version, changed, docs).then((there) => {
      // Before the board holds it there is nothing to take back: a step undone by then would be spent for nothing.
      record(there ? {
        label: `采纳「${proposal.title}」`,
        before,
        after,
        ids,
        onTurn: (on) => {
          rest(proposal);
          patch(proposal, { standsOn: on ? useBoard.getState().board.content : null });
        },
      } : null);
    });
    // Longer than this the panel does not wait; the step still goes in when the board has it.
    await Promise.race([recorded, delay(GROUND_MS)]);
  }
  if (capability === host && listed(proposal)) remember(proposal.id, adoptionOf({ version, inputs }, now.docs, docs, sent.from, (id) => measures.get(id)));
}

/** The board went on: those that have gone in by now, or never will, are asked about for the last time. */
function overtake(host: ProposalsCapability): void {
  for (const [operation, sent] of lost) {
    if (!host.isPast(sent.basis.version)) continue;
    lost.delete(operation);
    void lookAgain({ ...sent, record: placeOf(host, sent.sync, sent.basis) }, operation);
  }
}

async function lookAgain(sent: Sent, operation: string): Promise<void> {
  // (Rejected: this page stopped.)
  const receipt = await sent.host.outcomeOf(operation).catch(() => null);
  if (!receipt) return sent.record(null);
  await land(sent, receipt);
  if (await free(sent)) settlePanel(sent, receipt.version);
}

/** Resolves once no other adoption under way has the panel (`false`: this page stopped). */
async function free({ host, proposal }: Sent): Promise<boolean> {
  while (capability === host && panelOf(proposal).busy) await delay(GROUND_STEP_MS);
  return capability === host;
}

/** The panel after its adoption went in: at rest at it, unless the person has gone on to something else since. */
function settlePanel({ proposal, inputs }: Sent, version: number): void {
  if (!listed(proposal)) return;
  const panel = open?.proposal.id === proposal.id ? open : null;
  const { dirty, inputs: at, last } = panelOf(proposal);
  // Adopted once more since.
  if (last && last.version > version) return;
  const adopted = { adopted: inputs, last: { inputs, version }, standsOn: undefined };
  if (dirty && !sameJson(at, inputs)) {
    patch(proposal, { ...adopted, news: NOTES.landed });
    panel?.boardChanged();
  } else {
    panel?.drop();
    patch(proposal, { ...adopted, inputs, dirty: false, ready: false, news: null, problem: null });
  }
  rest(proposal);
}

/** Finds out what became of an adoption that may have gone in, and ends it accordingly. The panel is free meanwhile. */
async function follow(sent: Sent, operation: string): Promise<void> {
  const { host, proposal, basis, record } = sent;
  const { unsure } = panelOf(proposal);
  patch(proposal, { unsure: unsure + 1 });
  let receipt: ProposalReceipt | null;
  let settled: boolean;
  try {
    do {
      // Not gone in says so for good only when asked after the board went past its basis: before, it may have gone in
      // since the answer was given.
      settled = host.isPast(basis.version);
      receipt = await host.outcomeOf(operation);
    } while (!receipt && !settled && host.isPast(basis.version));
  } catch {
    // This page stopped.
    return record(null);
  }
  if (receipt) await land(sent, receipt);
  else {
    record(null);
    if (capability === host && !settled) lost.set(operation, sent);
  }
  if (!(await free(sent))) return;
  const { dirty, last, unsure: still } = panelOf(proposal);
  // (Gone from the list and back meanwhile, it starts over.)
  patch(proposal, { unsure: Math.max(0, still - 1) });
  if (receipt) settlePanel(sent, receipt.version);
  else if (!last || last.version <= basis.version) patch(proposal, { news: dirty ? NOTES.lost : NOTES.lostAtRest });
}

/** The effect as it would be stored. */
const settle: ProposalSettle = (docs, changes) => settleDocuments(docs as DocumentMap, changes as ReadonlyMap<string, DocumentValue | null>) as ReturnType<ProposalSettle>;

/** Settings that show how far a proposal reaches: every control moved well away, with each option of its choices, and each preset. */
function probesOf({ controls, presets = [] }: Proposal): ProposalInputs[] {
  const away = Object.fromEntries(
    controls.map((control): [string, unknown] => {
      switch (control.kind) {
        case 'slider':
        case 'stepper':
          return [control.id, control.value - control.min > control.max - control.value ? control.min : control.max];
        case 'pad':
          return [control.id, { x: control.value.x > 0.5 ? 0 : 1, y: control.value.y > 0.5 ? 0 : 1 }];
        case 'toggle':
          return [control.id, !control.value];
        case 'seed':
          return [control.id, control.value + 1];
        default:
          return [control.id, control.value];
      }
    }),
  );
  // The others may only mean something with another option picked.
  const picked = controls.flatMap((control) => (control.kind === 'choice' ? control.options.filter((option) => option.value !== control.value).map((option) => ({ ...away, [control.id]: option.value })) : []));
  return [away, ...presets.map((preset) => preset.inputs), ...picked].slice(0, PROBES);
}

/* ------------------------------------------------------------------------ */
/* The open panel                                                           */
/* ------------------------------------------------------------------------ */

/** The panel whose effect the board shows. At most one is open. */
export class OpenPanel {
  private closed = false;
  private running: Promise<void> | null = null;
  private again = false;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private pressed = false;
  /** The effect drawn: what goes in when adopted. */
  private shown: { changes: ProposalChanges; inputs: ProposalInputs; over: ProposalArtifact } | null = null;
  private adopting = false;
  /** A control is held: the view stays where it is. */
  private held = false;
  private following: ReturnType<typeof setTimeout> | undefined;
  /** The elements this proposal was seen to change, at any setting. */
  private readonly touched = new Set<string>();
  private readonly stops: Array<() => void> = [];
  /** Under way: finding out what adoptions this page did not make changed. */
  private learning: Promise<void> | null = null;
  /** Computes once that is known, after having waited for it in vain. */
  private late: Promise<void> | null = null;
  /** The adoptions on record, as of a version of the board. */
  private listed: { version: number | undefined; made: Awaited<ReturnType<ProposalsCapability['adoptionsOf']>> } | null = null;
  /** What each of them changed by itself, by operation; `null`: it, or what it stood on, is not on record (any more). */
  private readonly alone = new Map<string, Adoption | null>();

  readonly proposal: Proposal;

  constructor(proposal: Proposal) {
    this.proposal = proposal;
    this.stops.push(
      useBoard.subscribe((state, previous) => {
        if (state.board !== previous.board) this.boardChanged();
      }),
    );
    const down = (event: PointerEvent): void => {
      if (event.target instanceof Node && surfaceRef.current?.contains(event.target)) this.pressed = true;
    };
    const up = (): void => {
      if (!this.pressed) return;
      this.pressed = false;
      if (this.timer !== undefined) this.boardChanged();
    };
    window.addEventListener('pointerdown', down, true);
    for (const type of ['pointerup', 'pointercancel', 'blur'] as const) window.addEventListener(type, up, true);
    this.stops.push(() => {
      window.removeEventListener('pointerdown', down, true);
      for (const type of ['pointerup', 'pointercancel', 'blur'] as const) window.removeEventListener(type, up, true);
    });
    // Opened again where it was left: the board shows what the controls say.
    patch(proposal, { ready: false });
    if (this.state.dirty) void this.compute();
    else void this.settleRest();
    void this.survey();
  }

  /**
   * Finds out, before anything is touched, which part of the board this proposal changes: it is worked out for a few
   * settings away from where the controls stand, and nothing is drawn. Its card then opens clear of that part.
   */
  private async survey(): Promise<void> {
    const { id } = this.proposal;
    const done = (areas: Areas | null): void => {
      if (!(id in useProposals.getState().areas)) useProposals.setState((state) => ({ areas: { ...state.areas, [id]: areas } }));
    };
    const late = setTimeout(done, AREA_MS, null);
    const touched = new Map<string, Box>();
    let reach: Box | undefined;
    try {
      await this.running;
      await this.learn();
      const artifact = artifactNow();
      if (!artifact || !capability) return;
      const start = startFor(id, artifact);
      for (const inputs of probesOf(this.proposal)) {
        // The person's own moves come first: the sandbox works on one setting at a time.
        if (this.closed || this.running) break;
        const effect = await capability.compute(id, { ...defaultsOf(this.proposal), ...inputs }, start.artifact, { settle });
        const changes = overNow(effect.changes, start, artifact);
        const boxes = Object.entries(changes).flatMap(([path, doc]) => {
          this.touched.add(path);
          const box = artifact.boxes[path.slice('elements/'.length)];
          if (box) touched.set(path, box);
          const at = doc as Partial<Box> | null;
          return [box, at && typeof at.x === 'number' && typeof at.y === 'number' ? { x: at.x, y: at.y, w: Number(at.w ?? box?.w) || 0, h: Number(at.h ?? box?.h) || 0 } : undefined].filter((one) => one !== undefined);
        });
        reach = unionBounds([...(reach ? [reach] : []), ...boxes]) ?? reach;
      }
    } catch {
      // Whatever is wrong with it shows once a control is moved.
    } finally {
      clearTimeout(late);
      const now = unionBounds([...touched.values()]) ?? reach;
      done(now && reach ? { now, reach } : null);
    }
  }

  /** Where the controls rest, once it is known what was adopted before; again whenever that may have changed. */
  async settleRest(): Promise<void> {
    await this.learn();
    if (!this.closed && !this.adopting) rest(this.proposal);
  }

  /**
   * Adoptions this page did not make (before it was loaded, or in another window) are read from the version history:
   * the one the board stands at, and what it stood on, back to before the first. While that cannot be read it is tried
   * again, for as long as the panel is open.
   */
  private learn(): Promise<void> {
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
    const host = capability;
    const { id } = this.proposal;
    for (;;) {
      // A change reaches the board before the version it makes is told, in the same turn.
      await null;
      const now = artifactNow();
      if (!host || !now) return;
      // The board, its version and the adoptions on record go together: the list of proposals is told on its own, and an
      // empty one says nothing about whether this version came of an adoption. Only one made here at this very version does.
      const version = host.version();
      const at = standing(adoptions.get(id) ?? [], now.docs);
      if (at && version !== undefined && at.version >= version) return;
      if (!this.listed || this.listed.version !== version) this.listed = { version, made: await host.adoptionsOf(id) };
      await this.trace(host, now.docs, this.listed.made, this.listed.made.length);
      // The board may have gone on meanwhile.
      if (this.closed || (artifactNow() === now && host.version() === version)) return;
    }
  }

  /**
   * The last of the first `count` adoptions `made` that `docs` stand at, with every place it and those it stood on
   * changed. `undefined`: at none. `null`: one of them is not on record any more, so where it all started cannot be
   * told; some state on the way must never be taken for it.
   */
  private async trace(host: ProposalsCapability, docs: Docs, made: ReadonlyArray<{ operation: string; version: number }>, count: number): Promise<Adoption | null | undefined> {
    const { id } = this.proposal;
    const known = (index: number): Adoption | undefined => adoptions.get(id)?.find((one) => one.version === made[index]!.version);
    for (let index = count - 1; index >= 0; index -= 1) {
      const { operation, version } = made[index]!;
      const whole = known(index);
      if (whole) {
        if (standing([whole], docs)) return whole;
        continue;
      }
      let own = this.alone.get(operation);
      if (own && !mayStand(own, docs)) continue;
      const states = own === null ? null : await host.statesOf(operation);
      if (states) this.alone.set(operation, (own = adoptionOf({ version, inputs: states.inputs ?? {} }, tidy(states.before), tidy(states.after), undefined, () => undefined)));
      if (!own || !states) {
        this.alone.set(operation, null);
        return null;
      }
      if (!mayStand(own, docs)) continue;
      // Adopted one right after another, each started where the one before it left off: the first tells what was before them all.
      let first = index;
      while (first > 0 && !known(first) && made[first - 1]!.version === made[first]!.version - 1) first -= 1;
      const start = first === index ? states : await host.statesOf(made[first]!.operation);
      const before = start && tidy(start.before);
      const earlier = before && (await this.trace(host, before, made, first));
      if (!before || earlier === null) {
        this.alone.set(operation, null);
        return null;
      }
      const { byId } = useBoard.getState();
      const measures = currentMeasures();
      // Nothing of then is on screen: what is drawn at the same size now is as large as it was; other text is laid out to see.
      const adoption = adoptionOf(own, before, tidy(states.after), earlier, (element, doc) => {
        const there = byId.get(element);
        const then = { ...doc, id: element } as unknown as BoardElement;
        return there && sameSize(there, then) ? measures.get(element) : measureUnseen(then);
      });
      if (capability === host) remember(id, adoption);
      if (standing([adoption], docs)) return adoption;
    }
    return undefined;
  }

  get state(): PanelState {
    return panelOf(this.proposal);
  }

  /** Moves controls; the effect follows, and the view after it (`pause`: once nothing more came for that long). */
  set(inputs: ProposalInputs, pause = 0): void {
    if (this.state.busy) return;
    patch(this.proposal, { inputs, dirty: true, news: null });
    void this.compute();
    this.follow(pause);
  }

  /** A control is being dragged, or was let go. */
  hold(on: boolean): void {
    this.held = on;
    if (on) pauseView();
    else this.follow();
  }

  /**
   * Once the effect of the controls as they are is drawn: brings what it changed into sight, unless a control is held.
   * Counted from the view the panel opened with (or the person's own since), so the view is back at that where all of it
   * shows. What else the panel is about and showed there stays in sight: the two are looked at together.
   */
  follow(pause = 0): void {
    clearTimeout(this.following);
    if (this.held) return;
    this.following = setTimeout(() => {
      void (async () => {
        await this.running;
        // The text it changed is measured once it is drawn.
        await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)));
        if (this.closed || this.held || !this.state.dirty || !this.shown) return;
        const { byId } = useShownBoard.getState();
        const measures = shownMeasures();
        const drawn = (paths: Iterable<string>): Box[] => [...paths].flatMap((path) => {
          const element = byId.get(path.slice('elements/'.length));
          return (element && elementBounds(element, measures)) ?? [];
        });
        const { width, height, insets } = useCamera.getState();
        const surface = { width, height, insets, card: cardNow() };
        const base = viewBase();
        const changed = unionBounds(drawn(Object.keys(this.shown.changes)));
        if (!changed || inSight(changed, base, surface)) return moveView(base);
        const kept = drawn(this.touched).filter((box) => inSight(box, base, surface));
        moveView(bringIntoSight(unionBounds([changed, ...kept]) ?? changed, base, surface) ?? base);
      })();
    }, pause);
  }

  /** Puts the controls and the board back where they were (after an adoption: to what was adopted). */
  reset(): void {
    clearTimeout(this.timer);
    this.timer = undefined;
    clearTimeout(this.following);
    this.shown = null;
    this.again = false;
    clearPreview(this);
    moveView(viewBase());
    patch(this.proposal, { inputs: restOf(this.proposal, this.state.adopted), dirty: false, ready: false, skipped: 0, news: null, problem: null });
  }

  close(): void {
    this.closed = true;
    for (const stop of this.stops) stop();
    clearTimeout(this.timer);
    clearTimeout(this.following);
    // What is said while the panel is closed is still news when it opens.
    patch(this.proposal, { news: null });
    capability?.release(this.proposal.id);
    // The board may be another by the next time.
    useProposals.setState(({ areas: { [this.proposal.id]: _, ...areas } }) => ({ areas }));
    // An adoption on its way keeps the effect drawn until it is in.
    if (!this.adopting) clearPreview(this);
  }

  /** Takes the effect off the board: it is in now. */
  drop(): void {
    this.shown = null;
    clearPreview(this);
  }

  boardChanged(): void {
    if (this.adopting || this.closed) return;
    clearTimeout(this.timer);
    this.timer = setTimeout(() => {
      if (this.pressed) return; // the release starts the wait over
      this.timer = undefined;
      if (!this.state.dirty) return void this.settleRest();
      const drawn = this.shown !== null;
      void this.compute().then(() => {
        if (drawn && this.shown && this.state.news === null) patch(this.proposal, { news: NOTES.recomputed });
      });
    }, RECOMPUTE_MS);
  }

  /** Works the effect out for the controls as they are; resolves once the latest is drawn. */
  private compute(): Promise<void> {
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

  private async computeOnce(): Promise<void> {
    if (!(await Promise.race([this.learn().then(() => true), delay(LEARN_MS)]))) {
      if (this.closed || !this.state.dirty) return;
      // Worked out over what was adopted, the effect would pile up: rather none, until what was before is read.
      this.shown = null;
      clearPreview(this);
      patch(this.proposal, { ready: false, skipped: 0, news: null, problem: NOTES.unread });
      this.late ??= this.learn().then(() => {
        this.late = null;
        if (!this.closed && this.state.dirty) void this.compute();
      });
      return;
    }
    const host = capability;
    const now = artifactNow();
    if (!host || !now) return;
    const start = startFor(this.proposal.id, now);
    // Changed again since it was adopted: putting the controls back means the proposal's own settings.
    rest(this.proposal);
    const { inputs } = this.state;
    try {
      const effect = await host.compute(this.proposal.id, inputs, start.artifact, { settle });
      if (this.closed || !this.state.dirty) return;
      // The board changed while this ran: its result is about a board that is gone.
      if (artifactNow() !== now) {
        this.again = true;
        return;
      }
      const changes = overNow(effect.changes, start, now);
      for (const path of Object.keys(changes)) this.touched.add(path);
      this.shown = { changes, inputs, over: now };
      showPreview(this, new Map(Object.entries(changes)) as ReadonlyMap<string, DocumentValue | null>);
      patch(this.proposal, { ready: !this.again && Object.keys(changes).length > 0, skipped: effect.skippedLocked, problem: null });
    } catch (error) {
      // Given up for a newer one, or with the panel: there is nothing to say about it.
      const { code } = (error ?? {}) as { code?: string };
      if (this.closed || !this.state.dirty || code === 'superseded' || code === 'closed') return;
      this.shown = null;
      clearPreview(this);
      patch(this.proposal, { ready: false, skipped: 0, news: null, problem: `算不出来：${error instanceof Error ? error.message : String(error)}` });
    }
  }

  /**
   * What an adoption stands on: the version, and the documents of that version with the effect worked out over them.
   * The host hears of a new version before the page has read it (just reconnected), so the two are only taken together
   * once the page has caught up. `null` when there is no effect any more.
   */
  private async ground(host: ProposalsCapability, sync: ProposalSync): Promise<{ basis: ProposalBasis; now: ProposalArtifact } | null> {
    const until = performance.now() + GROUND_MS;
    for (;;) {
      // This page's own edits go first, then the version they made is what the commit stands on.
      if (!(await sync.settle())) throw new Error('白板还有没保存的改动');
      if (this.running || this.shown?.over !== artifactNow()) await this.compute();
      if (!this.shown) return null;
      const basis = await host.basis();
      // From here to the commit nothing waits.
      const now = artifactNow();
      if (now && sync.caughtUp() && basis.version === host.version() && this.shown?.over === now) return { basis, now };
      if (performance.now() >= until) throw new Error('白板的同步没跟上，请稍后再点一次');
      await delay(GROUND_STEP_MS);
    }
  }

  /** Writes the effect shown. */
  async adopt(): Promise<void> {
    const host = capability;
    const sync = syncForProposals();
    if (!host || !sync || this.adopting || !this.state.ready) return;
    this.adopting = true;
    patch(this.proposal, { busy: true, news: null, problem: null });
    const { proposal } = this;
    // The place in the undo history, until it is known to be needed.
    let place: ReturnType<ProposalSync['reserve']> | null = null;
    let sent: Sent | null = null;
    try {
      const wanted = this.shown;
      const ground = await this.ground(host, sync);
      const seen = this.shown;
      if (!ground || !wanted || !seen || !sameJson(wanted.changes, seen.changes)) {
        patch(proposal, { news: seen ? NOTES.stale : null });
        return;
      }
      const { basis, now } = ground;
      const { inputs, changes } = seen;
      // Whatever is done on the board from here on comes after it, however late the answer.
      const record = (place = placeOf(host, sync, basis));
      sent = { host, sync, proposal, basis, inputs, changes, now, measures: currentMeasures(), from: standing(adoptions.get(proposal.id) ?? [], now.docs), record };
      const receipt = await host.commit(proposal.id, { basis, inputs, docs: now.docs, changes });
      place = null;
      await land(sent, receipt);
      settlePanel(sent, receipt.version);
    } catch (error) {
      const { code, operation } = (error ?? {}) as { code?: string; operation?: string };
      if (code === 'unsure' && sent && operation !== undefined) {
        // It may be in: the place is kept until that is known.
        place = null;
        void follow(sent, operation);
      } else if (code === 'stale') {
        // What changed may still be on its way here; when it comes the effect is worked out once more.
        await this.compute();
        patch(proposal, { news: NOTES.stale });
      } else patch(proposal, { problem: `没能采纳：${error instanceof Error ? error.message : String(error)}` });
    } finally {
      place?.(null);
      this.adopting = false;
      patch(proposal, { busy: false });
      if (this.closed) clearPreview(this);
      else if (!this.state.dirty) void this.settleRest();
      else {
        const last = this.shown?.over ?? taken?.artifact;
        if (artifactNow() !== last) this.boardChanged();
      }
    }
  }
}

/** The panel on screen; its element is told by the view. */
export let open: OpenPanel | null = null;

/** Follows which panel is on screen (`null`: none). */
export function setOpen(proposal: Proposal | null): void {
  if (open?.proposal.id === proposal?.id) return;
  open?.close();
  open = proposal && new OpenPanel(proposal);
  useProposals.setState({ open: proposal?.id ?? null });
}

/* ------------------------------------------------------------------------ */
/* The view while a panel is open                                            */
/* ------------------------------------------------------------------------ */

/** The proposal a thread's card shows: the newest (a newer one takes the place of those before it). */
export const shownOf = (state: ProposalsState, threadId: string | null): Proposal | undefined => state.proposals.findLast((proposal) => proposal.thread === threadId);

/** The panel's element. */
let panelNode: HTMLElement | null = null;
export function setPanelNode(node: HTMLElement): void {
  panelNode = node;
}
/** The card it is in, on the surface (`null`: in none). */
function cardNow(): Sides | null {
  const card = panelNode?.isConnected ? panelNode.closest('[data-comment-card]')?.getBoundingClientRect() : undefined;
  const surface = surfaceRef.current?.getBoundingClientRect();
  return card && surface ? { left: card.left - surface.left, top: card.top - surface.top, right: card.right - surface.left, bottom: card.bottom - surface.top } : null;
}

/** Where the view was before it moved over for a panel (`from`), what it was with the panel just opened (`base`), and where it is now (`to`). */
let moved: { from: Camera; base: Camera; to: Camera } | null = null;
/** Where the view was, while nobody has moved it since (a glide of ours under way counts as there). */
const ownMove = (): typeof moved => (moved && (cameraGliding() || sameCamera(useCamera.getState().camera, moved.to)) ? moved : null);
const viewBefore = (): Camera | null => ownMove()?.from ?? null;
/** The view an effect is fitted from: the one the panel opened with, or where the person moved to since. */
const viewBase = (): Camera => ownMove()?.base ?? useCamera.getState().camera;

/** Moves the view over for the panel, until its card closes. A view on its way there already goes on. */
function moveView(to: Camera): void {
  const { camera } = useCamera.getState();
  const own = ownMove();
  if (sameCamera(own?.to ?? camera, to)) return;
  moved = { from: own?.from ?? camera, base: own?.base ?? camera, to };
  glideCamera(to);
}

/** Stops the view where it is, should it be on its way. */
function pauseView(): void {
  if (!moved || !cameraGliding()) return;
  stopCameraGlide();
  moved.to = useCamera.getState().camera;
}

/** How much smaller the view may get, as the card opens, to show all of where the panel's effects reach. */
const OPENING = { docked: 0.75, beside: 0.999 };

/** A card with a panel opened at `card`: when it hides what the panel changes, the view moves over so that shows, until the card closes. */
export function makeRoom(threadId: string, card: Sides): void {
  const state = useProposals.getState();
  // From one panel to the next: as if this one were opened first.
  const before = viewBefore();
  const { camera, width, height, insets } = useCamera.getState();
  const from = before ?? camera;
  moved = null;
  // Opened where it was left, its effect showing: that is what has to be in sight.
  if (open?.state.dirty) {
    if (before) moved = { from: before, base: before, to: camera };
    open.follow();
    return;
  }
  const areas = state.areas[shownOf(state, threadId)?.id ?? ''];
  let to = from;
  const least = card.right - card.left > width / 2 ? OPENING.docked : OPENING.beside;
  for (const [area, smallest] of areas ? ([[areas.reach, least], [areas.now, 0]] as const) : []) {
    if (!crosses(onScreen(from, area), card)) break;
    const camera = bringIntoSight(area, from, { width, height, insets, card });
    if (!camera || camera.zoom < from.zoom * smallest) continue;
    to = camera;
    break;
  }
  if (to !== from || before) moved = { from, base: to, to };
  glideCamera(to);
}

/** The card with the panel closed: the view goes back to where it was, unless the person moved it meanwhile. */
export function giveRoomBack(): void {
  const back = viewBefore();
  moved = null;
  if (back) glideCamera(back);
}

/** Starts following the host's proposals; returns a function that stops. */
export function startProposals(): () => void {
  capability = maybeSession()?.proposals ?? null;
  const host = capability;
  if (!host) return () => {};
  const read = (): void => {
    const { proposals: before, panels: kept } = useProposals.getState();
    const proposals = host.list();
    const gone = before.filter(({ id }) => !proposals.some((one) => one.id === id)).map(({ id }) => id);
    for (const id of gone) adoptions.delete(id);
    const panels = gone.length > 0 ? Object.fromEntries(Object.entries(kept).filter(([id]) => !gone.includes(id))) : kept;
    useProposals.setState({ proposals, panels, version: host.version() });
    for (const proposal of proposals) {
      // Adopted from another window. (One adopted here says so itself, once its change is in.)
      const last = proposal.adopted.at(-1);
      const known = before.find((one) => one.id === proposal.id);
      if (panels[proposal.id] && !panels[proposal.id]!.busy && last && known && known.adopted.at(-1)?.operation !== last.operation && panels[proposal.id]!.last?.version !== last.version) {
        standAt(proposal, last.inputs);
        patch(proposal, { last, standsOn: undefined });
        if (open?.proposal.id === proposal.id) void open.settleRest();
      }
    }
    overtake(host);
    // The change of an adoption still unanswered may be on the board by now: an undo is for it.
    syncForProposals()?.recheck();
  };
  const stop = host.onChange(read);
  read();
  return () => {
    stop();
    setOpen(null);
    capability = null;
    taken = null;
    begun = null;
    adoptions.clear();
    lost.clear();
    moved = null;
    panelNode = null;
    useProposals.setState({ proposals: [], panels: {}, areas: {}, version: undefined, open: null });
  };
}
