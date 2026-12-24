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
 * What does not depend on the board (one computation at a time, the basis of
 * an adoption, where adjusting again starts from) is `ProposalPanel` of
 * `@openartifactsai/editor-kit/proposals`; here is what the board says about
 * itself.
 *
 * - When the board changes underneath, the effect is worked out again from
 *   the board as it is, once the person's own gesture has ended.
 * - Adopting writes through the host as one version. The change comes back
 *   as anyone's would; it is recorded here as this person's own undo step.
 *   The effect stays drawn until the change is in, so nothing flashes. While
 *   it is not known whether it went in, the step's place is simply kept.
 * - Once the change of an adoption may show on the board, undo waits until
 *   its step is there (or is known not to be), rather than taking back an
 *   earlier one.
 * - What an adoption changed and how it is taken back, element by element, is
 *   `lib/origin.ts`.
 * - The view holds still while a control is dragged. Once it is let go, what
 *   the effect changed comes into sight if it is not (`lib/room.ts`), counted
 *   each time from the view the panel opened with: it comes back as large as
 *   that once there is room, and all the way when the card closes.
 */

import { create } from 'zustand';
import type { Proposal, ProposalArtifact, ProposalChanges, ProposalInputs, ProposalsCapability, ProposalSettle } from '@openartifactsai/runtime';
import { adoptedElsewhere, adoptionBook, defaultsOf, delay, goneFrom, overtake, panelStore, ProposalPanel, sameJson, type PanelState, type ProposalFormat, type Start, type Step } from '@openartifactsai/editor-kit/proposals';
import { canonicalValuesEqual, elementBounds, settleDocuments, unionBounds, type BoardElement, type Box, type DocumentMap, type DocumentValue, type ElementMeasure } from '@openartifactsai/whiteboard-core';
import { surfaceRef } from '../canvas/surface.ts';
import { maybeSession } from '../services/session.ts';
import { syncForProposals, type ProposalSync } from '../services/sync.ts';
import { cameraGliding, glideCamera, stopCameraGlide } from '../services/viewport.ts';
import { sameCamera, type Camera } from '../lib/camera.ts';
import { adoptionOf, boxesOf, contentOf, mayStand, rebased, sameSize, standing, startOf, tidy, type Adoption, type Docs } from '../lib/origin.ts';
import { bringIntoSight, crosses, inSight, onScreen, type Sides } from '../lib/room.ts';
import { useBoard } from '../state/board.ts';
import { lookingBack } from '../state/looking-back.ts';
import { useCamera } from '../state/camera.ts';
import { currentMeasures, shownMeasures } from '../state/measures.ts';
import { clearPreview, showPreview, useShownBoard } from '../state/shown-board.ts';

export { defaultsOf, sameJson, type PanelState };

/** A card waits at most this long for what its panel changes to be known. */
const AREA_MS = 400;
/** The view follows a key pressed or a letter typed after a pause this long: more are likely to come. */
export const TYPING_MS = 400;
/** Most settings a proposal is tried at, unseen, to know what it changes. */
const PROBES = 10;
/** An adoption waits at most this long for its step to go in; then the panel goes on without it. */
const LANDING_MS = 10_000;
const LANDING_STEP_MS = 50;

/** What the panel says besides what is wrong. */
export const NOTES = {
  recomputed: '白板变了，效果已按现在的样子重算',
  stale: '白板刚变了，效果已经重画，再看一眼',
  unread: '采纳之前的样子还没读到，正在重试',
  unsaved: '白板还有没保存的改动',
  lagging: '白板的同步没跟上，请稍后再点一次',
  unsure: '还不确定写进去没有，连上就查',
  landed: '刚才那次已经写进去了',
  lost: '刚才那次没写进去，可以再点「采纳」',
  lostAtRest: '刚才那次没写进去',
} as const;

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

const store = panelStore(
  (id) => useProposals.getState().panels[id],
  (id, panel) => useProposals.setState((state) => ({ panels: { ...state.panels, [id]: panel } })),
  (id) => useProposals.getState().proposals.some((one) => one.id === id),
);
export const panelOf = store.panelOf;

/* ------------------------------------------------------------------------ */
/* What the board says about itself                                         */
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

/** The effect as changes over the board now. Worked out from an earlier state, it is settled once more: others may have built on what it takes away. */
function overNow(changes: ProposalChanges, { artifact, adoption }: Start<Adoption>, now: ProposalArtifact): ProposalChanges {
  if (!adoption) return changes;
  const moved = rebased(changes, adoption, artifact.docs, now.docs) as ProposalChanges;
  return Object.fromEntries(settle(new Map(Object.entries(now.docs)), new Map(Object.entries(moved))).changes);
}

/** The effect as it would be stored. */
const settle: ProposalSettle = (docs, changes) => settleDocuments(docs as DocumentMap, changes as ReadonlyMap<string, DocumentValue | null>) as ReturnType<ProposalSettle>;

/**
 * Resolves once the board on this page holds what was written as `version` (`false`: this page stopped). Its event may
 * be waiting behind the documents being read again (just reconnected).
 */
async function arrived(host: ProposalsCapability, sync: ProposalSync, version: number, changed: readonly string[], after: Docs): Promise<boolean> {
  while (capability === host && syncForProposals() === sync) {
    if (sync.caughtUp() && (host.version() ?? 0) >= version) return true;
    // Someone going on typing keeps it from having caught up.
    const docs = sync.documents();
    if (changed.every((path) => canonicalValuesEqual(docs.get(path) ?? null, after[path] ?? null))) return true;
    await delay(LANDING_STEP_MS);
  }
  return false;
}

/** An adoption about to be written, or asked about once more: the step it will be on this board. */
function begin(proposal: Proposal, now: ProposalArtifact, there: () => boolean): Step<Adoption> | null {
  const host = capability;
  const sync = syncForProposals();
  if (!host || !sync) return null;
  const measures = currentMeasures();
  // Whatever is done on the board from here on comes after it, however late the answer.
  const record = sync.reserve(there);
  // The place is kept until the step is known or there is none: dropped unused, it is given back.
  let kept = true;
  return {
    adoption: (own, from, to, earlier) => adoptionOf(own, from, to, earlier, (id) => measures.get(id)),
    async land({ version, changed, after: docs }) {
      const [before, after] = [contentOf(now.docs), contentOf(docs)];
      const ids = new Set(changed.flatMap((path) => /^elements\/([^/]+)$/.exec(path)?.[1] ?? []));
      kept = false;
      const recorded = arrived(host, sync, version, changed, docs).then((held) => {
        // Before the board holds it there is nothing to take back: a step undone by then would be spent for nothing.
        record(held ? {
          label: `采纳「${proposal.title}」`,
          before,
          after,
          ids,
          onTurn: (on) => {
            book.rest(proposal);
            store.patch(proposal, { standsOn: on ? useBoard.getState().board.content : null });
          },
        } : null);
      });
      // Longer than this the panel does not wait; the step still goes in when the board has it.
      await Promise.race([recorded, delay(LANDING_MS)]);
    },
    drop() {
      if (kept) record(null);
      kept = false;
    },
  };
}

/** The board as {@link ProposalPanel} sees it; `owner` is whose preview it draws. */
function boardFormat(owner: object): ProposalFormat<Adoption> {
  return {
    now: artifactNow,
    last: () => taken?.artifact ?? null,
    tidy: (docs) => tidy(docs as Docs) as ProposalArtifact['docs'],
    ownChange: (own, before, after) => adoptionOf(own, before, after, undefined, () => undefined),
    adoptionOf(own, before, after, earlier) {
      const { byId } = useBoard.getState();
      const measures = currentMeasures();
      // Nothing of then is on screen: what is drawn at the same size now is as large as it was; other text is laid out to see.
      return adoptionOf(own, before, after, earlier, (element, doc) => {
        const there = byId.get(element);
        const then = { ...doc, id: element } as unknown as BoardElement;
        return there && sameSize(there, then) ? measures.get(element) : measureUnseen(then);
      });
    },
    standing: (adoptions, docs) => standing(adoptions, docs),
    mayStand,
    startOf: (adoption, now) => startOf(adoption, now.docs, currentMeasures()) as ProposalArtifact,
    overNow,
    settle,
    show: (changes) => showPreview(owner, new Map(Object.entries(changes)) as ReadonlyMap<string, DocumentValue | null>),
    clear: () => clearPreview(owner),
    settleEdits: async () => (await syncForProposals()?.settle()) ?? false,
    caughtUp: () => syncForProposals()?.caughtUp() ?? false,
    begin: (proposal, now, _changes, there) => begin(proposal, now, there),
    words: NOTES,
  };
}

/** What each proposal's adoptions changed, as far as this page knows. */
const book = adoptionBook(boardFormat({}), store);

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
export class OpenPanel extends ProposalPanel<Adoption> {
  private pressed = false;
  /** A control is held: the view stays where it is. */
  private held = false;
  private following: ReturnType<typeof setTimeout> | undefined;
  /** The elements this proposal was seen to change, at any setting. */
  private readonly touched = new Set<string>();
  private readonly stops: Array<() => void> = [];

  constructor(proposal: Proposal) {
    super(proposal, {
      format: boardFormat({}),
      store,
      book,
      host: () => capability,
    });
    this.stops.push(
      useBoard.subscribe((state, previous) => {
        if (state.board !== previous.board) this.changed();
      }),
    );
    const down = (event: PointerEvent): void => {
      if (event.target instanceof Node && surfaceRef.current?.contains(event.target)) this.pressed = true;
    };
    const up = (): void => {
      if (!this.pressed) return;
      this.pressed = false;
      if (this.timer !== undefined) this.changed();
    };
    window.addEventListener('pointerdown', down, true);
    for (const type of ['pointerup', 'pointercancel', 'blur'] as const) window.addEventListener(type, up, true);
    this.stops.push(() => {
      window.removeEventListener('pointerdown', down, true);
      for (const type of ['pointerup', 'pointercancel', 'blur'] as const) window.removeEventListener(type, up, true);
    });
    // Opened again where it was left: the board shows what the controls say.
    this.start();
    void this.survey();
  }

  protected override busyHand(): boolean {
    return this.pressed;
  }

  protected override putForward(): void {
    this.follow();
  }

  protected override seen(changes: ProposalChanges): void {
    for (const path of Object.keys(changes)) this.touched.add(path);
  }

  /**
   * Finds out, before anything is touched, which part of the board this proposal changes: it is worked out for a few
   * settings away from where the controls stand, and nothing is drawn. Its card then opens clear of that part.
   */
  private async survey(): Promise<void> {
    const { id } = this.proposal;
    const done = (areas: Areas | null): void => {
      // Closed, or gone from the list, nobody takes it away again.
      if (this.closed || !store.listed(id)) return;
      if (!(id in useProposals.getState().areas)) useProposals.setState((state) => ({ areas: { ...state.areas, [id]: areas } }));
    };
    const late = setTimeout(done, AREA_MS, null);
    const touched = new Map<string, Box>();
    let reach: Box | undefined;
    try {
      // What opening tries by itself goes first: the sandbox works on one setting at a time.
      await this.opening;
      await this.running;
      await this.learn();
      const artifact = artifactNow();
      if (!artifact || !capability) return;
      const start = book.startFor(id, artifact);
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

  /** Moves controls; the effect follows, and the view after it (`pause`: once nothing more came for that long). */
  override set(inputs: ProposalInputs, pause = 0): void {
    if (this.state.busy) return;
    super.set(inputs);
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
  override reset(): void {
    clearTimeout(this.following);
    super.reset();
    moveView(viewBase());
  }

  override close(): void {
    for (const stop of this.stops) stop();
    clearTimeout(this.following);
    // The board may be another by the next time.
    useProposals.setState(({ areas: { [this.proposal.id]: _, ...areas } }) => ({ areas }));
    super.close();
  }

  /** Writes the effect shown (not while an old version is looked at: the effect is not on screen then). */
  override async adopt(): Promise<void> {
    if (syncForProposals() && !lookingBack()) await super.adopt();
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
    if (before) {
      // A glide of ours may still be on its way (the effect was drawn before the card was in place): stopped here, or it
      // would carry on to where the view no longer counts as ours, and closing would leave it there.
      stopCameraGlide();
      moved = { from: before, base: before, to: useCamera.getState().camera };
    }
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
    const gone = goneFrom(before, proposals);
    book.forget(gone);
    const panels = gone.length > 0 ? Object.fromEntries(Object.entries(kept).filter(([id]) => !gone.includes(id))) : kept;
    useProposals.setState({ proposals, panels, version: host.version() });
    adoptedElsewhere(store, panels, before, proposals, (proposal) => {
      if (open?.proposal.id === proposal.id) void open.settleRest();
    });
    overtake(book);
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
    book.clear();
    moved = null;
    panelNode = null;
    useProposals.setState({ proposals: [], panels: {}, areas: {}, version: undefined, open: null });
  };
}
