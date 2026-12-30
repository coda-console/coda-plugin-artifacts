// 已修改（Coda Artifacts）：新增文件。助手给的可调方案在白板上的一侧：控件的取值、看效果、采纳（一步撤销，位置在提交前占住）、视角。面板本身画在界面外框的「调整」那一块里（chrome/tune.tsx）。见 vendor/open-artifacts/CHANGES.md。
/**
 * The agent's adjustable proposals on the board (`docs/runtime.md`, section 4).
 *
 * A proposal hangs on a comment thread; its panel shows in the "adjust" block
 * of the chrome (`chrome/tune.tsx`). While it is open and the person has moved
 * a control, the board is drawn as the proposal would leave it
 * (`state/shown-board.ts`): nothing is written, nothing enters undo, no one
 * else sees it. Closing the block puts the board back; the controls keep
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
 * - On opening, what the panel is about (what its thread is on, what its
 *   settings change, the arrows between) comes into sight, large enough to
 *   see (`lib/room.ts`): once that is known and the block has the panel drawn,
 *   since until then the block may cover less than it will. Not once the
 *   person has moved the view, pressed on the board or picked something else.
 * - The view holds still while a control is dragged. Once it is let go, what
 *   the effect changed comes into sight if it is not, counted each time from
 *   the view the panel opened with: it comes back as large as that once there
 *   is room, and all the way when the panel closes.
 */

import { create } from 'zustand';
import type { PanelShelf, Proposal, ProposalArtifact, ProposalChanges, ProposalInputs, ProposalsCapability, ProposalSettle } from '@openartifactsai/runtime';
import { adoptedElsewhere, adoptionBook, defaultsOf, delay, goneFrom, overtake, panelStore, ProposalPanel, restOf, sameJson, watchRevoked, type PanelState, type ProposalFormat, type Start, type Step, type Trouble } from '@openartifactsai/editor-kit/proposals';
import { whenSteady, type Room } from '@openartifactsai/editor-kit/tune/arrive';
import { ANCHOR_KIND_LABELS, anchorTitle, canonicalValuesEqual, elementBounds, settleDocuments, unionBounds, type BoardElement, type Box, type DocumentMap, type DocumentValue, type ElementId, type ElementMeasure } from '@openartifactsai/whiteboard-core';
import { surfaceRef } from '../canvas/surface.ts';
import { anchorPlace, threadAnchor } from './comment-places.ts';
import { canChangeBoard } from '../services/may-change.ts';
import { maybeSession } from '../services/session.ts';
import { syncForProposals, type ProposalSync } from '../services/sync.ts';
import { cameraGliding, glideCamera, stopCameraGlide } from '../services/viewport.ts';
import { sameCamera, type Camera } from '../lib/camera.ts';
import { adoptionOf, boxesOf, contentOf, mayStand, rebased, sameSize, standing, startOf, tidy, type Adoption, type Docs } from '../lib/origin.ts';
import { bringIntoSight, inSight, onScreen, type Sides, type Surface } from '../lib/room.ts';
import { useBoard } from '../state/board.ts';
import { useSelection } from '../state/selection.ts';
import { lookingBack } from '../state/looking-back.ts';
import { useCamera } from '../state/camera.ts';
import { currentMeasures, shownMeasures } from '../state/measures.ts';
import { clearPreview, showPreview, useShownBoard } from '../state/shown-board.ts';
import { drawOutlines, flashOutlines } from './tune-outlines.ts';
import { arrangedOn, droppedOf, placesIn, type Arrangement, type Boxes } from './arranged.ts';

export { defaultsOf, sameJson, type PanelState };

/** What a panel is about is taken for what its thread is on when what its settings change is still not known after this long. */
const AREA_MS = 400;
/** What a panel is about is shown at least this wide (screen px). */
const SEEN = 80;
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
  unsaved: '白板还有没存上的改动',
  lagging: '白板的同步没跟上，请稍后再点一次',
  unsure: '还不确定写进去没有，连上就查',
  landed: '刚才那次已经写进去了',
  lost: '刚才那次没写进去，可以再点「采纳」',
  lostAtRest: '刚才那次没写进去',
} as const;

export interface ProposalsState {
  proposals: readonly Proposal[];
  panels: Readonly<Record<string, PanelState>>;
  /** The panels to show and how many wait; `null` until read, `undefined` where the host keeps none. */
  shelf: PanelShelf | null | undefined;
  /** The version the board is as of. */
  version: number | undefined;
  /** The proposal whose panel is on screen. */
  open: string | null;
}

/** The proposals and where their panels stand. */
export const useProposals = create<ProposalsState>()(() => ({ proposals: [], panels: {}, shelf: undefined, version: undefined, open: null }));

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

/** What the person dragged while looking at a proposal's effect, by proposal; and what it was when that was last adopted. */
const arrangements = new Map<string, Arrangement>();
const adoptedArrangements = new Map<string, Arrangement>();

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

/** How large `then`, an element as stored, was drawn: as large as it is now where it has the same size and text; other text is laid out to see. */
function measureThen(then: BoardElement): ElementMeasure | undefined {
  const there = useBoard.getState().byId.get(then.id);
  return there && sameSize(there, then) ? currentMeasures().get(then.id) : measureUnseen(then);
}

/** What the person knows an element by. */
function called(id: string): string {
  const element = useShownBoard.getState().byId.get(id as ElementId);
  const [words, kind] = element ? [[...anchorTitle(element)], ANCHOR_KIND_LABELS[element.type]] : [[], ''];
  return words.join('') === kind ? kind : `「${words.slice(0, 10).join('')}${words.length > 10 ? '…' : ''}」`;
}

/** What lies on what, and what left its section, as it is drawn right now. */
async function troubles(changes: ProposalChanges, now: ProposalArtifact): Promise<Trouble[]> {
  const drawn = boxesOf(useShownBoard.getState().board.content.elements, shownMeasures());
  const found = (await capability?.troubles(now, changes, drawn)) ?? [];
  return found.map(({ kind, at }) => ({ words: kind === 'out' ? `${called(at[0]!)}跑出了${called(at[1]!)}` : `${called(at[0]!)}和${called(at[1]!)}压住了`, at }));
}

/** The board as {@link ProposalPanel} sees it; `owner` is whose preview it draws. */
function boardFormat(owner: object): ProposalFormat<Adoption> {
  return {
    now: artifactNow,
    last: () => taken?.artifact ?? null,
    tidy: (docs) => tidy(docs as Docs) as ProposalArtifact['docs'],
    ownChange: (own, before, after) => adoptionOf(own, before, after, undefined, () => undefined),
    adoptionOf(own, before, after, earlier) {
      // Nothing of then is on screen.
      return adoptionOf(own, before, after, earlier, (element, doc) => measureThen({ ...doc, id: element } as unknown as BoardElement));
    },
    standing: (adoptions, docs) => standing(adoptions, docs),
    mayStand,
    startOf(adoption, now) {
      const start = startOf(adoption, now.docs, currentMeasures()) as ProposalArtifact;
      return now.arranged ? { ...start, arranged: now.arranged } : start;
    },
    overNow,
    settle,
    show: (changes) => showPreview(owner, new Map(Object.entries(changes)) as ReadonlyMap<string, DocumentValue | null>),
    clear: () => clearPreview(owner),
    outline: (what) => drawOutlines(what, measureThen),
    troubles,
    settleEdits: async () => (await syncForProposals()?.settle()) ?? false,
    caughtUp: () => syncForProposals()?.caughtUp() ?? false,
    theirs: () => syncForProposals()?.theirs() ?? 0,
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

/** The board as one proposal's panel works from it: with what was dragged while looking at it. */
function panelFormat(id: string): ProposalFormat<Adoption> {
  const format = boardFormat({});
  const seen = (artifact: ProposalArtifact | null): ProposalArtifact | null => artifact && arrangedOn(artifact, arrangements.get(id));
  return { ...format, now: () => seen(format.now()), last: () => seen(format.last()), seek };
}

/** What a drag starts from: the board as drawn then, and as it really was. */
export function grabbed(): { drawn: Boxes; real: ReturnType<typeof useBoard.getState>['byId'] } {
  return { drawn: boxesOf(useShownBoard.getState().board.content.elements, shownMeasures()), real: useBoard.getState().byId };
}

/** The panel whose effect the board shows. At most one is open. */
export class OpenPanel extends ProposalPanel<Adoption> {
  private pressed = false;
  /** A control is held: the view stays where it is. */
  private held = false;
  private following: ReturnType<typeof setTimeout> | undefined;
  /** What it is about is known, or is taken for what its thread is on. */
  private known = false;
  /** It was looked at, with the panel drawn, whether that is in sight. */
  private placed = false;
  /** The person has done something on the board since this opened (or gone to a comment). */
  private acted = false;
  /** The elements this proposal was seen to change, at any setting. */
  private readonly touched = new Set<string>();
  private readonly stops: Array<() => void> = [];

  constructor(proposal: Proposal) {
    super(proposal, {
      format: panelFormat(proposal.id),
      store,
      book,
      host: () => capability,
    });
    this.stops.push(
      useBoard.subscribe((state, previous) => {
        if (state.board !== previous.board) this.changed();
      }),
    );
    /** Taken when a press starts on the board while the effect shows. */
    let grab: ReturnType<typeof grabbed> | null = null;
    const down = (event: PointerEvent): void => {
      if (!(event.target instanceof Node && surfaceRef.current?.contains(event.target))) return;
      this.pressed = true;
      this.act();
      grab = this.state.dirty && this.shown ? grabbed() : null;
    };
    const up = (event: Event): void => {
      // Captured on the window, `blur` is also every control losing focus to the press itself; only the window's own ends it.
      if (!this.pressed || (event.type === 'blur' && event.target !== window)) return;
      this.pressed = false;
      const held = grab;
      grab = null;
      // The tool writes where it was dropped in this same event, after us.
      if (held) setTimeout(() => this.dropped(held));
      if (this.timer !== undefined) this.changed();
    };
    window.addEventListener('pointerdown', down, true);
    for (const type of ['pointerup', 'pointercancel', 'blur'] as const) window.addEventListener(type, up, true);
    this.stops.push(() => {
      window.removeEventListener('pointerdown', down, true);
      for (const type of ['pointerup', 'pointercancel', 'blur'] as const) window.removeEventListener(type, up, true);
    });
    const wheel = (event: Event): void => {
      if (event.target instanceof Node && surfaceRef.current?.contains(event.target)) this.act();
    };
    window.addEventListener('wheel', wheel, { capture: true, passive: true });
    this.stops.push(
      () => window.removeEventListener('wheel', wheel, true),
      // Keys and buttons move the view at once; what glides is the page's doing. The view a board opens with is nobody's.
      useCamera.subscribe((state, previous) => {
        if (state.camera !== previous.camera && !gliding && !cameraGliding() && useBoard.getState().revealed) this.act();
      }),
      useSelection.subscribe((state, previous) => {
        if (state.ids !== previous.ids) this.act();
      }),
    );
    // Opened again where it was left: the board shows what the controls say.
    this.start();
    // Known only after it was taken for its thread's place: looked at once more.
    void this.survey().then(() => this.learned());
    void delay(AREA_MS).then(() => {
      if (!this.known) this.learned();
    });
  }

  /** The person did something on the board, or went elsewhere: the view is not moved over for this panel any more. */
  act(): void {
    this.acted = true;
  }

  private learned(): void {
    this.known = true;
    this.place();
  }

  /** The block has this panel drawn. */
  inBlock(): void {
    if (!this.placed) this.place();
  }

  /** The room it has changed (the block docked or floated). */
  fit(): void {
    if (this.placed) this.place(true);
  }

  /** A press on the board ended: what it dragged, if anything, is arranged as dropped. */
  private dropped({ drawn, real }: ReturnType<typeof grabbed>): void {
    if (this.closed || this.adopting) return;
    const places = droppedOf(real, useBoard.getState().byId, useSelection.getState().ids);
    if (!places) return;
    arrangements.set(this.proposal.id, { before: drawn, after: grabbed().drawn, places: [places] });
    this.changed();
  }

  protected override busyHand(): boolean {
    return this.pressed;
  }

  /** Not over an old version, nor under what is being typed. */
  protected override mayPeek(): boolean {
    return super.mayPeek() && !lookingBack() && !useSelection.getState().editing;
  }

  protected override putForward(): void {
    this.follow();
  }

  protected override seen(changes: ProposalChanges): void {
    for (const path of Object.keys(changes)) this.touched.add(path);
  }

  /**
   * Finds out, before anything is touched, which elements this proposal changes: it is worked out for a few settings
   * away from where the controls stand, and nothing is drawn.
   */
  private async survey(): Promise<void> {
    const { id } = this.proposal;
    try {
      // What opening tries by itself goes first: the sandbox works on one setting at a time.
      await this.opening;
      await this.running;
      await this.learn();
      const artifact = this.deps.format.now();
      if (!artifact || !capability) return;
      const start = book.startFor(id, artifact);
      for (const inputs of probesOf(this.proposal)) {
        // The person's own moves come first: the sandbox works on one setting at a time.
        if (this.closed || this.running) break;
        const { adopted, measured } = this.state;
        const { changes } = await this.effectAt(capability, { ...restOf(this.proposal, adopted, measured), ...inputs }, start, artifact, false);
        for (const path of Object.keys(changes)) this.touched.add(path);
      }
    } catch {
      // Whatever is wrong with it shows once a control is moved.
    }
  }

  /** What the panel is about, as it is drawn: what its thread is on, what its settings change, the arrows between. */
  private about(): Box | null {
    const panel = useProposals.getState().shelf?.panels.find((one) => one.id === this.proposal.id);
    const { board, byId } = useShownBoard.getState();
    const { elements } = board.content;
    const measures = shownMeasures();
    const place = panel && anchorPlace(threadAnchor(panel), elements, measures, useCamera.getState().camera.zoom);
    const ids = new Set<string>([...(place?.ids ?? []), ...(place?.id !== undefined ? [place.id] : [])]);
    for (const path of this.touched) if (path.startsWith('elements/')) ids.add(path.slice('elements/'.length));
    const joined = elements.filter((element) => element.type === 'arrow' && [element.from, element.to].every((end) => typeof end === 'string' && ids.has(end)));
    const boxes = [...[...ids].flatMap((id) => byId.get(id) ?? []), ...joined].flatMap((element) => elementBounds(element, measures) ?? []);
    return unionBounds(place?.rect ? [...boxes, place.rect] : boxes) ?? null;
  }

  /**
   * Brings what the panel is about into sight, at least {@link SEEN} wide, once both that is known and the panel is
   * drawn. Looked at again, what shows already stays where it is. `docked`: the room it has changed. Not once the
   * person has acted, the first time or any later one (the rule every format has, `tune/arrive.ts`).
   */
  private place(docked = false): void {
    if (!this.known || painted !== this.proposal.id) return;
    whenSteady(steady, () => {
      if (this.closed) return;
      const again = this.placed && !docked;
      this.placed = true;
      if (this.held || this.acted) return;
      // Moved by hand while a glide of ours was on its way: told apart only once that has ended.
      if ((again || docked) && moved && !ownMove()) return;
      const area = this.about();
      const now = useCamera.getState().camera;
      const surface = surfaceNow();
      if (again && area && inSight(area, ownMove()?.to ?? now, surface)) return;
      // Its effect showing: that is what has to be in sight.
      if (this.state.dirty && this.shown) return this.follow();
      if (!area) return;
      const before = viewBefore();
      const from = before ?? now;
      const to = brought(area, from, surface);
      if (to === from && !before) return;
      // (A glide of ours still on its way would carry on to where the view no longer counts as ours.)
      stopCameraGlide();
      moved = { from, base: to, to };
      glideTo(to);
    });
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
        const surface = surfaceNow();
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
    const { id } = this.proposal;
    const kept = this.state.adopted && adoptedArrangements.get(id);
    if (kept) arrangements.set(id, kept);
    else arrangements.delete(id);
    super.reset();
    moveView(viewBase());
  }

  override close(): void {
    for (const stop of this.stops) stop();
    clearTimeout(this.following);
    super.close();
  }

  /** Writes the effect shown (not while an old version is looked at: the effect is not on screen then; 多选里也不写). */
  override async adopt(): Promise<void> {
    const sync = syncForProposals();
    if (!sync || !canChangeBoard()) return;
    const { id } = this.proposal;
    const arrangement = arrangements.get(id);
    const before = this.state.last;
    await super.adopt();
    if (syncForProposals() !== sync || !arrangement || this.state.last === before) return;
    // The adoption may have moved what was dragged: it is still the person's order, and undone, it is where it was dropped.
    const docs = sync.documents();
    const now = placesIn(Object.keys(arrangement.places[0]!), Object.fromEntries(docs) as ProposalArtifact['docs']);
    const next = now ? { ...arrangement, places: [arrangement.places[0]!, now] } : arrangement;
    arrangements.set(id, next);
    adoptedArrangements.set(id, next);
  }
}

/** The panel on screen. */
export let open: OpenPanel | null = null;

/** Follows which panel is on screen (`null`: none). Closed, the view goes back to where it was. */
export function setOpen(proposal: Proposal | null): void {
  if (open?.proposal.id === proposal?.id) return;
  open?.close();
  open = proposal && new OpenPanel(proposal);
  useProposals.setState({ open: proposal?.id ?? null });
  // Another panel may be coming in its place: only then is the block really gone.
  if (!proposal) setTimeout(() => {
    if (!open) giveRoomBack();
  });
}

/** The panel the block has drawn; told by the chrome's side (`null`: none, or not yet). */
let painted: string | null = null;
export function setDrawn(id: string | null): void {
  painted = id;
  if (id !== null && open?.proposal.id === id) open.inBlock();
}

/* ------------------------------------------------------------------------ */
/* The view while a panel is open                                            */
/* ------------------------------------------------------------------------ */

/** What lies over the board besides its bars (the block floating as a window); told by the chrome's side. */
let cover: () => Sides | null = () => null;
export function setCover(next: () => Sides | null): void {
  cover = next;
}

const surfaceNow = (): Surface => {
  const { width, height, insets } = useCamera.getState();
  return { width, height, insets, card: cover() };
};
/** A block just drawn leaves the surface its room a few frames on. */
const steady: Room = { room: () => JSON.stringify(surfaceNow()), frame: (run) => void requestAnimationFrame(run) };

/** The view is being moved here, not by the person (at once, where less motion is asked for). */
let gliding = false;
function glideTo(to: Camera): void {
  gliding = true;
  try {
    glideCamera(to);
  } finally {
    gliding = false;
  }
}

/** The view that shows `area` of the board, at least {@link SEEN} wide, coming from `from` (`from` itself when that does). */
function brought(area: Box, from: Camera, surface: Surface): Camera {
  let near = from;
  if (area.w * from.zoom < SEEN) {
    const zoom = Math.max(from.zoom, Math.min(1, SEEN / Math.max(area.w, 1)));
    const at = onScreen(from, area);
    if (zoom > from.zoom) near = { x: area.x + area.w / 2 - (at.left + at.right) / 2 / zoom, y: area.y + area.h / 2 - (at.top + at.bottom) / 2 / zoom, zoom };
  }
  return bringIntoSight(area, near, surface) ?? near;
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
  glideTo(to);
}

/** Goes to where `trouble` is, and outlines it for a moment. */
function seek({ at }: Trouble): void {
  const { byId } = useShownBoard.getState();
  const found = at.flatMap((id) => byId.get(id as ElementId) ?? []);
  const area = unionBounds(found.flatMap((element) => elementBounds(element, shownMeasures()) ?? []));
  if (!area) return;
  moveView(brought(area, useCamera.getState().camera, surfaceNow()));
  flashOutlines(found);
}

/** Stops the view where it is, should it be on its way. */
function pauseView(): void {
  if (!moved || !cameraGliding()) return;
  stopCameraGlide();
  moved.to = useCamera.getState().camera;
}

/** Whether the view is to stay where it is when a panel closes (an old version is being opened); told by the chrome's side. */
let stays: () => boolean = () => false;
export function setStay(next: () => boolean): void {
  stays = next;
}

/** The panel closed: the view goes back to where it was, unless the person moved it meanwhile. */
export function giveRoomBack(): void {
  // Coda Artifacts: an old version is seen where the person stood when asking for it, not back where the panel found them.
  if (stays()) pauseView();
  const back = stays() ? null : viewBefore();
  moved = null;
  if (back) glideTo(back);
}

/** The person has looked at a panel. */
export const seePanel = (id: string): void => void capability?.see(id);
/** Asks the agent to make a panel again from how the board is now; whether that got there. */
export const redoPanel = (id: string): Promise<boolean> => capability?.askRedo(id) ?? Promise.resolve(false);
/** The stored settings of panels whose thread was settled are let go. */
export function forgetPanels(ids: readonly string[]): void {
  for (const id of ids) {
    arrangements.delete(id);
    adoptedArrangements.delete(id);
  }
  useProposals.setState(({ panels }) => ({ panels: Object.fromEntries(Object.entries(panels).filter(([id]) => !ids.includes(id))) }));
}

/** Opens a panel where it shows (the chrome's side says how); the pins of threads with one do. */
let opener: (id: string) => void = () => {};
export function setOpener(next: (id: string) => void): void {
  opener = next;
}
export const openPanel = (id: string): void => opener(id);

/** A thread's panel still to be adopted, for its pin: pressing the pin opens it (`fresh`: nobody has looked). */
export function usePinPanel(thread: string): { title: string; fresh: boolean; open(): void } | null {
  const panel = useProposals((state) => state.shelf?.panels.find((one) => one.thread === thread && !one.adopted));
  return panel ? { title: panel.title, fresh: !panel.seen, open: () => opener(panel.id) } : null;
}

/** Starts following the host's proposals; returns a function that stops. */
export function startProposals(): () => void {
  capability = maybeSession()?.proposals ?? null;
  const host = capability;
  if (!host) return () => {};
  const revoke = (): void => watchRevoked({ format: boardFormat({}), store, host: () => capability }, useProposals.getState().proposals);
  const read = (): void => {
    const { proposals: before, panels: kept } = useProposals.getState();
    const proposals = host.list();
    const gone = goneFrom(before, proposals);
    book.forget(gone);
    const panels = gone.length > 0 ? Object.fromEntries(Object.entries(kept).filter(([id]) => !gone.includes(id))) : kept;
    useProposals.setState({ proposals, panels, version: host.version(), shelf: host.shelf() });
    adoptedElsewhere(store, panels, before, proposals, (proposal) => {
      if (open?.proposal.id === proposal.id) void open.settleRest();
    });
    overtake(book);
    // The change of an adoption still unanswered may be on the board by now: an undo is for it.
    syncForProposals()?.recheck();
    revoke();
  };
  const stop = host.onChange(read);
  // Undone or redone: told by the board alone.
  const stopBoard = useBoard.subscribe((state, previous) => {
    if (state.board.content !== previous.board.content) revoke();
  });
  read();
  return () => {
    stopBoard();
    stop();
    setOpen(null);
    capability = null;
    taken = null;
    book.clear();
    arrangements.clear();
    adoptedArrangements.clear();
    moved = null;
    useProposals.setState({ proposals: [], panels: {}, shelf: undefined, version: undefined, open: null });
  };
}
