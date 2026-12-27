// 已修改（Coda Artifacts）：新增文件。见 vendor/open-artifacts/CHANGES.md。
/**
 * The agent's adjustable proposals on a text (`docs/runtime.md`, section 4).
 *
 * What does not depend on the format (one computation at a time, the basis of an adoption, the person's step, where
 * adjusting again starts from) is `ProposalPanel` of `@openartifactsai/editor-kit/proposals`; here is what a text says
 * about itself:
 *
 * - The artifact is one document, the whole text with the file's own line breaks, as the editor holds it.
 * - The effect is drawn over the text (`surface`); nothing of it enters the document. Typing, or tapping the text, puts
 *   it aside: the controls keep their place until one is moved again.
 * - What an adoption changed is told apart by difference (the host's `lib/text/origin.mjs`).
 * - The adoption goes into the editor as one step of the person's own; while it is being written, the person's typing is
 *   not sent and what others wrote is not merged in (`hold`).
 * - Should it stay unknown whether it was written, or the receipt be here before the text, the hold ends there and
 *   then: a place in the undo history is kept for it (`keep`) and filled once it turns out written and the text it
 *   wrote has come in as anyone's. From the moment that text may show (`there`) an undo waits at the place.
 *
 * No view in here: the editor draws the controls and the effect.
 */

import type { Proposal, ProposalArtifact, ProposalChanges, ProposalEffectView, ProposalInputs, ProposalsCapability, TextBinding, TextPlace, TextProposals } from '@openartifactsai/runtime';
import {
  adoptedElsewhere,
  adoptionBook,
  delay,
  goneFrom,
  overtake,
  watchRevoked,
  panelStore,
  ProposalPanel,
  sameJson,
  type AdoptionOf,
  type Asides,
  type Docs,
  type PanelState,
  type ProposalFormat,
} from '@openartifactsai/editor-kit/proposals';
import type { Outlined } from '@openartifactsai/editor-kit/tune/outline';

const PATH = 'text/body';
/** After the person typed, this long before looking again at where the controls rest. */
const TYPED_MS = 300;
/** Nothing of the text is touched while an input method composes; looked at again this often. */
const COMPOSING_STEP_MS = 30;
/** The panel waits this long for what was written to reach the text; its step is filled in whenever it does. */
const ARRIVAL_MS = 10_000;
/** After that, how often to look. */
const LATE_STEP_MS = 300;

export interface TextAdoption extends AdoptionOf {
  before: string;
  after: string;
  /** The text it was written over, when that is not `before`. */
  over?: string;
}

/** {@link Outlined}, as texts with `\n` line breaks. */
export interface TextOutlined {
  what: Outlined['what'];
  from: string;
  to: readonly string[];
  ms?: number;
}

export interface EffectSurface {
  /** Draws the effect over the text (`null`: takes it away). */
  show(effect: ProposalEffectView | null): void;
  /** Outlines what is different, or governed, on the text as it is drawn (`null`: takes that away); answers how many places. */
  outline?(what: TextOutlined | null): number;
}

export interface TextPanel {
  proposal(): Proposal;
  state(): PanelState;
  subscribe(listener: () => void): () => void;
  isEnabled(control: string): boolean;
  /** Whether what the last adoption changed is still as it left it. */
  stands(): boolean;
  /** Whether the settings the controls rest at change the text as it is now; `null`: cannot be told just now. */
  restChanges(): Promise<boolean | null>;
  /** What to say while it is not known whether an adoption was written. */
  readonly unsure: string;
  /** Moves some controls (a preset is several at once); the effect follows. */
  set(inputs: ProposalInputs): void;
  /** What picking these would do, drawn without picking them; `null`: back to what is picked. */
  peek(inputs: ProposalInputs | null): void;
  /** Outlines what a control has a say in (`null`: no more); `tap`: a finger's, for a moment. */
  name(control: string | null, tap?: boolean): void;
  /** The `set` that follows is a finger's on an option. */
  tapped(): void;
  /** What to say of what is on screen this very moment. */
  asides(): Asides;
  reset(): void;
  adopt(): Promise<void>;
  /** The person tapped the text: back to the real document. */
  dismiss(): void;
  close(): void;
}

export interface TextPanels {
  /** The panel of proposal `id`, its effect drawn on `surface`; only one at a time. `null` when the proposal is gone. */
  open(id: string, surface: EffectSurface): TextPanel | null;
  /** The person changed the text. */
  typed(): void;
  /** What others wrote came into the text. */
  remote(): void;
  /** The input method finished composing. */
  composed(): void;
  /** Lets go of where the controls of these panels stood (their threads were settled). */
  forget(ids: readonly string[]): void;
  close(): void;
}

export interface TextPanelsDeps {
  host: ProposalsCapability & { text: TextProposals };
  binding: TextBinding;
  composing(): boolean;
  timing?: { typedMs?: number };
}

const textOf = (docs: Docs): string => String((docs[PATH] as { text?: unknown } | undefined)?.text ?? '');
const docsOf = (text: string): Docs => ({ [PATH]: { text } }) as Docs;

class OpenTextPanel extends ProposalPanel<TextAdoption> {
  private composing: () => boolean = () => false;
  /** 提交途中人回到了正文。 */
  private away = false;

  begin(composing: () => boolean): void {
    this.composing = composing;
    this.start();
  }

  protected override busyHand(): boolean {
    return this.composing();
  }

  /** The input method finished: an effect that waited for it is worked out. */
  composed(): void {
    if (this.timer !== undefined) this.changed();
  }

  /** Whether the artifact is being written to. */
  get writing(): boolean {
    return this.adopting;
  }

  /** 这一块现在不该往正文上盖东西：人在提交途中回到了正文，或它已经关了（提交还在路上，回来还要重算）。 */
  get mute(): boolean {
    return this.away || this.closed;
  }

  /** 人回到了正文。提交在路上时面板收不了，先让开画面，没写成再把面板收起。 */
  leave(news: string | null): void {
    if (!this.adopting) return this.putAside(news);
    this.away = true;
    this.deps.format.clear();
  }

  override async adopt(): Promise<void> {
    if (this.adopting) return;
    this.away = false;
    await super.adopt();
    if (this.away) {
      // 收起面板，没写成的原因照样留着。
      const { news, problem } = this.state;
      this.putAside(news);
      if (problem !== null) this.patch({ problem });
    }
    this.away = false;
  }
}

export function textPanels({ host, binding, composing, timing: { typedMs = TYPED_MS } = {} }: TextPanelsDeps): TextPanels {
  const text = host.text;
  const listed = (id: string): Proposal | undefined => host.list().find((one) => one.id === id);
  const states = new Map<string, PanelState>();
  const listeners = new Set<() => void>();
  const store = panelStore(
    (id) => states.get(id),
    (id, state) => {
      states.set(id, state);
      for (const listener of listeners) listener();
    },
    (id) => listed(id) !== undefined,
  );

  let taken: { raw: string; artifact: ProposalArtifact } | null = null;
  /** How many times what others wrote came in. */
  let theirs = 0;
  /** The text as it is; the same object while it stays the same. */
  const now = (): ProposalArtifact => {
    const raw = binding.raw();
    if (taken?.raw !== raw) taken = { raw, artifact: { docs: docsOf(raw), boxes: {} } };
    return taken.artifact;
  };

  // Telling whether a text still stands at an adoption compares the two whole: once per text and adoption is enough.
  const stood = new WeakMap<TextAdoption, { text: string; stands: boolean }>();
  const stands = (adoption: TextAdoption, of: string): boolean => {
    const known = stood.get(adoption);
    if (known?.text === of) return known.stands;
    const answer = text.stands(adoption, of);
    stood.set(adoption, { text: of, stands: answer });
    return answer;
  };

  const composed = async (): Promise<void> => {
    while (composing()) await delay(COMPOSING_STEP_MS);
  };
  let stopped = false;
  /** Waits for what was written to be in the text, `limit` at most; false when it is not (or the panels are closed). */
  const arrived = async (version: number, written: string, limit: number, step: number): Promise<boolean> => {
    for (const until = performance.now() + limit; !stopped; await delay(step)) {
      // The version of the text in the editor, not the one the host has heard of: the receipt runs ahead of the text.
      if (binding.raw() === written || (binding.version() ?? 0) >= version) return true;
      if (performance.now() >= until) break;
    }
    return false;
  };
  /** The step goes in once the text it wrote is there: taken back before that, it would find nothing to take back. */
  const fill = async (place: TextPlace | null, version: number, written: string): Promise<void> => {
    const into = async (): Promise<void> => {
      await composed();
      place?.fill(written);
    };
    if (await arrived(version, written, ARRIVAL_MS, COMPOSING_STEP_MS)) return into();
    void arrived(version, written, Infinity, LATE_STEP_MS).then((here) => (here ? into() : undefined));
  };
  const drop = (place: TextPlace | null): void => void composed().then(() => place?.drop());
  const adoptionOf: ProposalFormat<TextAdoption>['adoptionOf'] = (own, before, after, earlier) => text.adoptionOf(own, textOf(before), textOf(after), earlier);

  const format: ProposalFormat<TextAdoption> = {
    now,
    last: () => taken?.artifact ?? null,
    tidy: (docs) => docs,
    ownChange: (own, before, after) => ({ ...own, before: textOf(before), after: textOf(after) }),
    adoptionOf,
    standing: (adoptions, docs) => adoptions.findLast((one) => stands(one, textOf(docs))),
    startOf: (adoption, at) => ({ docs: docsOf(text.startOf(adoption, textOf(at.docs))), boxes: {} }),
    // The changes are over the start; over the text now they are the whole text it would come to, if that differs.
    overNow(changes, { artifact }, at) {
      const result = binding.lined(changes[PATH] ? textOf(changes as Docs) : textOf(artifact.docs));
      return result === textOf(at.docs) ? {} : docsOf(result);
    },
    // Each panel draws on its own surface (`on`).
    show() {},
    clear() {},
    // 编辑器卸下后还会等到收尾的那份存下，采纳不跟着等。
    settleEdits: async () => (await binding.settled()) && !stopped,
    // The version an adoption stands on is that of the very text it was worked out over.
    caughtUp: () => binding.caughtUp() && binding.version() === host.version(),
    theirs: () => theirs,
    begin(_proposal, _now, _changes, there) {
      const hold = binding.hold();
      if (!hold) return null;
      let place: TextPlace | null = null;
      let kept = false;
      const keep = async (): Promise<void> => {
        await composed();
        kept = true;
        place = hold.keep(there);
      };
      return {
        adoption: adoptionOf,
        keep,
        async land({ version, after }) {
          const written = textOf(after);
          if (!kept) {
            await composed();
            if (hold.has(written)) return void hold.adopt(written);
            // The receipt is here before the text: as with no answer, the place is where the adoption was sent.
            await keep();
          }
          await fill(place, version, written);
        },
        drop: () => (kept ? drop(place) : hold.release()),
      };
    },
    again(_proposal, at, _changes, there) {
      const place = binding.keep(textOf(at.docs), there);
      return { adoption: adoptionOf, land: ({ version, after }) => fill(place, version, textOf(after)), drop: () => drop(place) };
    },
    words: text.words,
  };

  /** The format as one panel sees it: its effect goes to its own surface, whatever another panel draws. */
  const on = (surface: EffectSurface, mute: () => boolean): ProposalFormat<TextAdoption> => ({
    ...format,
    show(changes, at) {
      if (mute()) return;
      surface.show(changes[PATH] ? text.effect(textOf(at.docs), textOf(changes as Docs)) : null);
    },
    clear: () => surface.show(null),
    outline(what) {
      if (!what || mute()) return surface.outline?.(null) ?? 0;
      const { over, from, to, ms } = what;
      const left = (changes: ProposalChanges): string => textOf(changes[PATH] ? (changes as Docs) : over.docs).replace(/\r\n?/g, '\n');
      return surface.outline?.({ what: what.what, from: left(from), to: to.map(left), ms }) ?? 0;
    },
  });
  const book = adoptionBook(format, store);
  let open: OpenTextPanel | null = null;
  let resting: ReturnType<typeof setTimeout> | undefined;
  let judging: ReturnType<typeof setTimeout> | undefined;
  let before = host.list();

  /** Undone or redone: told by the text alone. */
  const revoke = (): void => watchRevoked({ format, store, host: () => (stopped ? null : host) }, host.list());
  const stop = host.onChange(() => {
    // A version that leaves the editor's text as it was (other line breaks only) changes nothing on screen, yet it is
    // another text to work from.
    const was = taken?.artifact;
    if (open && was && now() !== was) open.changed();
    const proposals = host.list();
    const gone = goneFrom(before, proposals);
    book.forget(gone);
    for (const id of gone) states.delete(id);
    adoptedElsewhere(store, Object.fromEntries(states), before, proposals, (proposal) => {
      if (open?.proposal.id === proposal.id) void open.settleRest();
    });
    before = proposals;
    // Whether what the places kept stand for may show by now goes by what the host has heard.
    binding.recheck();
    overtake(book);
    revoke();
  });
  revoke();

  const shut = (): void => {
    clearTimeout(resting);
    open?.close();
    open = null;
    listeners.clear();
  };

  return {
    open(id, surface) {
      shut();
      const proposal = listed(id);
      if (!proposal) return null;
      const panel: OpenTextPanel = new OpenTextPanel(proposal, { format: on(surface, () => panel.mute), store, book, host: () => host });
      open = panel;
      panel.begin(composing);
      // Gone from the list, it stays as it was last until the view takes it away.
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
        unsure: text.words.unsure,
        set(inputs) {
          panel.touch(Object.keys(inputs));
          panel.set({ ...panel.state.inputs, ...inputs });
        },
        peek: (inputs) => panel.peek(inputs),
        name: (control, tap) => panel.name(control, tap),
        tapped: () => panel.tapped(),
        asides: () => panel.asides,
        reset() {
          if (!panel.state.busy) panel.reset();
        },
        adopt: () => panel.adopt(),
        dismiss: () => panel.leave(null),
        close() {
          if (open === panel) shut();
        },
      };
    },
    typed() {
      // With or without a panel on screen: its tab and the count go by this.
      clearTimeout(judging);
      judging = setTimeout(revoke, typedMs);
      if (!open) return;
      if (open.writing) return open.leave(text.words.typed);
      open.putAside(text.words.typed);
      // Every key would have it compare the text with what was adopted: once the person pauses is enough.
      clearTimeout(resting);
      resting = setTimeout(() => open?.changed(), typedMs);
    },
    remote() {
      theirs += 1;
      open?.changed();
      revoke();
    },
    composed() {
      open?.composed();
    },
    forget(ids) {
      for (const id of ids) states.delete(id);
    },
    close() {
      stopped = true;
      clearTimeout(judging);
      shut();
      stop();
    },
  };
}
