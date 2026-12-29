// 已修改（Coda Artifacts）：宿主说页面要走了（openartifacts:leaving）就马上交攒着的改动。同步状态（含搁置的改动）经 host-sync.ts 交给宿主页面。看方案的效果（按「写进去之后的样子」算出一块白板给画的那一层，不动文档）和采纳后的那一步撤销。不替贴纸补写位置（模块写入时已经挪过去了）。将白板编辑器文案改为中文。别人删了选着的几样，说一声少了几处。见 vendor/open-artifacts/CHANGES.md。
/**
 * Live sync and undo: binds the board store to the live board document
 * over the session's `db` capability, and records this person's edits as
 * undo steps.
 *
 * - Local edits arrive through the board store's sink ({@link changeBoard}).
 *   Each becomes one step that records what changed field by field, so
 *   undoing a move never takes back someone else's text edit. Edits with
 *   the same gesture key merge into one step, including across pauses.
 *   Repeated keyboard edits and follow-up corrections merge in quick succession.
 * - The engine's snapshots flow back into the board store: the board, the
 *   save status, refusals and one-time notices (shown as toasts). Once the
 *   fonts have loaded, the board shown is fitted to them (text wraps widen
 *   to their longest word, shapes grow to fit overflowing text); the fitted
 *   sizes are stored with the next edit of the element.
 * - The agent answers by writing to the store. When this page asked the
 *   agent recently, the agent's writes become one step named
 *   {@link AGENT_STEP_LABEL}, so the person can take back the answer at once.
 * - The save state goes to the Shell (when one frames the page), and the
 *   page asks before closing with unsaved edits outside a Shell.
 * - A copy of the board as saved is kept on this device
 *   ({@link savedCopyCache}), so when the store cannot be reached at load
 *   the board still shows, and edits wait until it can.
 */

import { toast } from '@openartifactsai/ui';
import type { ChromeCommand } from '@openartifactsai/runtime';
import {
  AGENT_STEP_LABEL,
  applyBoardDiff,
  composeBoard,
  createBoardStepCommitter,
  createCommandHistory,
  createFontFitContent,
  createLiveBoardDocument,
  createStepSaysUndo,
  createTableEditor,
  decomposeBoard,
  diffAdoption,
  diffBoardContents,
  followStickerHosts,
  parseBoardContent,
  planSectionGrowth,
  sectionStillNeedsGrowth,
  settleWrite,
  shareUnchangedBoard,
  withoutLaterChanges,
  type Board,
  type BoardContent,
  type BoardDiff,
  type BoardStepCommit,
  type DocumentValue,
  type ElementId,
  type HistoryStep,
  type LiveBoardDocument,
  type LiveSnapshot,
  type LiveCache,
  localStorageCache,
  type StepDocument,
  type SyncChangeEvent,
  type SyncTransport,
} from '@openartifactsai/whiteboard-core';
import { onBoardFontsLoaded } from '../lib/fonts.ts';
import { shellSaved } from './save-state.ts';
import { reportHostSync } from './host-sync.ts';
import { setBoardSink, setBoardSnapshot, tellRemoteChange, useBoard, type ChangeOptions, type SyncStatus } from '../state/board.ts';
import { useHistory } from '../state/history.ts';
import { redrawVersion, setPreviewComposer, setVersionComposer } from '../state/shown-board.ts';
import { currentMeasures } from '../state/measures.ts';
import { useSelection } from '../state/selection.ts';
import { useMany } from '../tools/many.ts';
import { isGestureKey } from '../tools/gesture.ts';
import { askedRecently, useAgent } from './agent.ts';
import { installUndoHandler, redo, undo } from './commands.ts';
import { maybeSession, session } from './session.ts';
import { onShellCommand, setShellReport, useShellDraws } from './shell.ts';
import { boardScope } from './storage-scope.ts';
import { setLayerHistory } from './drawing-layers.ts';
import { flushTableCell, setTableEditor } from './table-edits.ts';

/** Longest pause between keyboard edits or follow-up corrections that still merge. */
export const COALESCE_WINDOW_MS = 1500;
/** The agent's writes count as an answer to this page when it asked within this long. */
export const AGENT_ANSWER_WINDOW_MS = 15 * 60 * 1000;
/** An answer ends after this long without agent writes (while the agent is not working). */
export const AGENT_ANSWER_QUIET_MS = 4000;

/** Options of {@link startSync}. */
export interface SyncOptions {
  /** Speaks a short message to screen readers (undo, redo, refusals). */
  announce?: (message: string) => void;
}

/** The running live board, for code that needs the document itself (exports, checks). */
let live: LiveBoardDocument | null = null;

/** An adopted proposal as an undo step. */
export interface AdoptedStep {
  label: string;
  before: BoardContent;
  after: BoardContent;
  /** The elements it wrote; omitted, whatever differs. */
  ids?: ReadonlySet<ElementId>;
  /** The step was taken back (`false`) or put on again (`true`). */
  onTurn?(on: boolean): void;
}

/** What a proposal needs of the running sync (see collab/proposal-panel.ts). */
export interface ProposalSync {
  /** The board's documents by path, as this page would save them (waiting edits included). */
  documents(): Map<string, DocumentValue>;
  /** Saves waiting edits; resolves with whether nothing is left to save. */
  settle(): Promise<boolean>;
  /** Whether {@link documents} are the store's as far as this page was told: not while it reads them again after a reconnect, nor with an edit unsaved. */
  caughtUp(): boolean;
  /** How many changes of others came into {@link documents} so far. */
  theirs(): number;
  /**
   * Keeps the place in this person's undo history for a change about to be written to the store; the function returned
   * records it there once the board holds it (never, should it not go in). Writes nothing. Edits made meanwhile, and what
   * they undid, stay as they are, and places kept one after another stay in that order. `null`: nothing was written, the
   * place goes. `there`: whether the change may show on the board by now; from then on an undo waits for it here.
   */
  reserve(there: () => boolean): (step: AdoptedStep | null) => void;
  /** To be called when what a `there` answers may have changed: tells the buttons whether there is something to undo now. */
  recheck(): void;
}

let proposalSync: ProposalSync | null = null;

/** The running sync as proposals use it, or `null` while there is none. */
export function syncForProposals(): ProposalSync | null {
  return proposalSync;
}

/** The version of the board as this page holds it; `null` while an edit is unsaved, documents are read again, or it cannot be told. */
export function boardVersion(): number | null {
  if (!live?.caughtUp() || live.getSnapshot().pending > 0) return null;
  return maybeSession()?.db.version?.() ?? null;
}

/** The live board document, or `null` before sync started. */
export function liveBoard(): LiveBoardDocument | null {
  return live;
}

/**
 * The saved copy of this page's board in local storage, filed by the board's
 * {@link boardScope} and the viewer (another account on this browser, or the
 * same one with another role, never opens someone else's copy). Too large a
 * copy is dropped rather than kept stale; storage that is unavailable
 * (private windows, blocked site data) just means no copy.
 */
export function savedCopyCache(key = savedCopyKey()): LiveCache {
  return localStorageCache(key);
}

/** The key of this viewer's saved copy of this board. */
export function savedCopyKey(scope = boardScope()): string {
  const { viewer } = session();
  return `wb-copy:${scope}:${encodeURIComponent(viewer.id)}:${viewer.role}`;
}

/** Board store status for an engine status. */
function storeStatus(snapshot: LiveSnapshot<Board>): SyncStatus {
  switch (snapshot.status) {
    case 'loading':
      return 'loading';
    case 'cached':
      return 'cached';
    case 'offline':
      return 'offline';
    case 'error':
      return 'error';
    default:
      return 'ready';
  }
}

/** The element id a document path names (`elements/<id>`), if any. */
function elementIdOfPath(path: string): ElementId | undefined {
  const match = /^elements\/([^/]+)$/.exec(path);
  return match?.[1];
}

/** A coalescing step still open for merging. */
interface OpenStep {
  /** The run's coalesce key; `undefined` for a step only a follow-up joins. */
  key: string | undefined;
  label: string;
  /** The content before the first edit of the run. */
  start: BoardContent;
  /** The content after the last edit of the run. */
  end: BoardContent;
  step: HistoryStep;
  at: number;
}

/** The agent's answer being gathered into one step. */
interface AgentAnswer {
  /** The content before the agent's first write. */
  before: BoardContent;
  ids: Set<ElementId>;
  timer: ReturnType<typeof setTimeout> | undefined;
}

/**
 * Starts syncing the board over the session's document store and installs
 * undo. Resolves nothing; the board store shows `loading` until the first
 * snapshot is in. Returns a function that flushes and stops.
 */
export function startSync(options: SyncOptions = {}): () => void {
  const { db, canEdit } = session();
  const announce = options.announce ?? (() => {});
  const stops: Array<() => void> = [];

  // ---- the agent's answers --------------------------------------------------------------------------------------

  // ---- the board as shown (fitted to the loaded fonts) -----------------------------------------------------------

  let fitContent = createFontFitContent();
  let fontsReady = document.fonts?.status === 'loaded';
  let lastRaw: Board | undefined;
  let lastShown: Board | undefined;
  /** The document's board, fitted to the fonts once they have loaded. */
  const shown = (): Board => {
    const raw = doc.value();
    if (!fontsReady) return raw;
    if (raw === lastRaw && lastShown !== undefined) return lastShown;
    const content = fitContent(raw.content);
    lastRaw = raw;
    lastShown = content === raw.content ? raw : { title: raw.title, content };
    return lastShown;
  };

  let answer: AgentAnswer | null = null;
  let commit: BoardStepCommit | null = null;

  const closeAnswer = (): void => {
    const current = answer;
    if (!current || !commit) return;
    answer = null;
    if (current.timer !== undefined) clearTimeout(current.timer);
    const now = shown().content;
    if (current.ids.size > 0 && now !== current.before) commit(AGENT_STEP_LABEL, current.before, now, current.ids);
  };

  const armAnswerEnd = (): void => {
    if (!answer) return;
    if (answer.timer !== undefined) clearTimeout(answer.timer);
    answer.timer = setTimeout(() => {
      if (useAgent.getState().busy) armAnswerEnd();
      else closeAnswer();
    }, AGENT_ANSWER_QUIET_MS);
  };

  /** Called with an agent change before the engine applies it (the document still holds the content before). */
  const noteAgentChange = (event: SyncChangeEvent): void => {
    if (!canEdit || !askedRecently(AGENT_ANSWER_WINDOW_MS)) return;
    const ids = Object.keys(event.changes).flatMap((path) => elementIdOfPath(path) ?? []);
    if (ids.length === 0) return;
    answer ??= { before: shown().content, ids: new Set(), timer: undefined };
    for (const id of ids) answer.ids.add(id);
    armAnswerEnd();
  };

  stops.push(
    useAgent.subscribe((state, previous) => {
      if (previous.busy && !state.busy && answer) armAnswerEnd();
    }),
  );

  // ---- the document -----------------------------------------------------------------------------------------------

  const transport: SyncTransport = {
    get: (path) => db.get(path),
    list: (collection) => db.list(collection),
    listing: async (collection) => (db.listing ? db.listing(collection) : { documents: await db.list(collection) }),
    // Paths come from the board codec, which only writes well-formed document paths.
    write: (writes, again) => db.write(writes as Parameters<typeof db.write>[0], again),
    // What waits or is being written, for a host that keeps it should the page go away.
    unsent: (changes) => db.unsent?.(changes as Parameters<NonNullable<typeof db.unsent>>[0], settleWrite as Parameters<NonNullable<typeof db.unsent>>[1]),
    onChange: (listener) =>
      db.onChange((event) => {
        if (event.author === 'agent') noteAgentChange(event);
        listener(event);
      }),
  };
  const doc = createLiveBoardDocument({
    transport,
    cache: savedCopyCache(),
    readOnly: !canEdit,
    measures: currentMeasures,
    // 宿主挪了，贴纸由模块在写入时一起挪；页面只管照着推出显示位置。
    storeFollowedStickers: false,
    initial: useBoard.getState().board,
    formatTime: (epochMs) => new Date(epochMs).toLocaleTimeString('zh-CN', { hour: 'numeric', minute: '2-digit' }),
  });
  live = doc;

  // ---- previews ---------------------------------------------------------------------------------------------------

  let previewFit = createFontFitContent();
  /**
   * The board with some documents written, as it would come back from the store: laid over the documents this page
   * would save (waiting edits included), composed, normalized, stickers with their hosts, fitted to the fonts.
   */
  setPreviewComposer((changes) => {
    const base = doc.value();
    const documents = decomposeBoard(base);
    for (const [path, value] of changes) {
      if (value === null) documents.delete(path);
      else documents.set(path, value);
    }
    const composed = composeBoard(documents);
    const parsed = parseBoardContent(composed.content);
    const elements = followStickerHosts(parsed.elements, currentMeasures());
    let content: BoardContent = elements === parsed.elements ? parsed : { ...parsed, elements: [...elements] };
    if (fontsReady) {
      // Fitted after the board itself, so shapes the preview leaves alone keep their size.
      previewFit(base.content);
      content = previewFit(content);
    }
    return shareUnchangedBoard(shown(), { title: composed.title, content });
  });
  stops.push(() => setPreviewComposer(null));

  // An old version, drawn as the board itself would be if its documents were these.
  setVersionComposer(({ title, content: old }) => {
    const elements = followStickerHosts(old.elements, currentMeasures());
    let content: BoardContent = elements === old.elements ? old : { ...old, elements: [...elements] };
    if (fontsReady) {
      const fit = createFontFitContent();
      // Fitted after the board itself, so shapes that are as they were keep their size.
      fit(doc.value().content);
      content = fit(content);
    }
    return shareUnchangedBoard(shown(), { title, content });
  });
  stops.push(() => setVersionComposer(null));

  // ---- history ----------------------------------------------------------------------------------------------------

  const raw = createCommandHistory();
  const { undo: history } = createStepSaysUndo(raw, announce);
  let lastSeeded: HistoryStep | undefined;
  let refused = false;
  // Steps read and write the board as shown, so an edit's `before` is what the person saw.
  const stepDoc: StepDocument = { content: () => shown().content, setContent: (content) => doc.setContent(content) };
  commit = createBoardStepCommitter(
    stepDoc,
    {
      seed(step) {
        lastSeeded = step;
        history.seed(step);
      },
    },
    {
      onRefused(message) {
        refused = true;
        toast.add({ title: message });
        announce(message);
      },
      growth: {
        plan: (elements, changed) => planSectionGrowth(elements, changed, currentMeasures()),
        stillNeedsGrowth: (elements, section, height, moved) => sectionStillNeedsGrowth(elements, section, height, currentMeasures(), moved),
      },
    },
  );
  const commitStep = commit;

  let open: OpenStep | null = null;

  // Table content records steps of its own (board steps leave cells, rows and columns as the document has them).
  const tables = createTableEditor(stepDoc, history, {
    onRefused(message) {
      toast.add({ title: message });
      announce(message);
    },
  });
  /** Ends the open run and the agent's answer, so a table or layer step lands after them. */
  const beforeTableEdit = (): void => {
    open = null;
    closeAnswer();
  };
  setTableEditor({
    has: tables.has,
    typeCell: (...args) => (beforeTableEdit(), tables.typeCell(...args)),
    setCell: (...args) => (beforeTableEdit(), tables.setCell(...args)),
    addRow: (...args) => (beforeTableEdit(), tables.addRow(...args)),
    addCol: (...args) => (beforeTableEdit(), tables.addCol(...args)),
    removeRow: (...args) => (beforeTableEdit(), tables.removeRow(...args)),
    removeCol: (...args) => (beforeTableEdit(), tables.removeCol(...args)),
    colWidth: (...args) => (beforeTableEdit(), tables.colWidth(...args)),
    fill: (...args) => (beforeTableEdit(), tables.fill(...args)),
    setFills: (...args) => (beforeTableEdit(), tables.setFills(...args)),
    setHeat: (...args) => (beforeTableEdit(), tables.setHeat(...args)),
  });
  stops.push(() => {
    flushTableCell();
    setTableEditor(null);
  });
  // Layer edits record steps of their own too (undoing one takes back only that layer).
  setLayerHistory({ begin: beforeTableEdit, seed: (step) => history.seed(step) });
  stops.push(() => setLayerHistory(null));

  /**
   * Records a local edit as a step, merging it into the open run when the
   * key matches.
   *
   * The edit always applies as a step of its own first, against the
   * document as it is now. Only then do that step and the run's step become
   * one step from where the run started. (Committing straight from the
   * run's start would rebase the edit onto the document, and a table's
   * cells rebase to what the document holds, dropping the new text.)
   */
  const commitLocal = (before: BoardContent, after: BoardContent, change: ChangeOptions): void => {
    closeAnswer();
    const now = Date.now();
    const coalesce = change.coalesce;
    const sameKey = coalesce !== undefined && open?.key === coalesce;
    const joins = open !== null && (
      (sameKey && isGestureKey(coalesce)) ||
      (now - open.at <= COALESCE_WINDOW_MS && (sameKey || change.follows === true))
    );
    const run = joins ? open : null;
    const label = change.follows === true && run ? run.label : (change.label ?? '编辑');
    const key = change.follows === true && run ? run.key : change.coalesce;
    lastSeeded = undefined;
    refused = false;
    if (!commitStep(label, before, after)) {
      if (!refused) doc.setContent(after);
      return;
    }
    open = null;
    let step = lastSeeded;
    let start = before;
    // Join the run only when its step is right below this one (nothing else was recorded between).
    if (run && step !== undefined && raw.above(run.step)?.length === 1 && raw.drop(step) && raw.drop(run.step)) {
      lastSeeded = undefined;
      // Keep remote changes that arrived between the two local edits out of the undo step.
      const intervening = run.end === before ? null : diffBoardContents(run.end, before);
      start = intervening ? applyBoardDiff(run.start, intervening, 'forward') : run.start;
      // `false`: the run ended where it began (dragged back), so it leaves no step.
      step = commitStep(label, start, stepDoc.content()) ? lastSeeded : undefined;
    }
    if (step !== undefined) open = { key, label, start, end: stepDoc.content(), step, at: now };
  };

  const publishHistory = (): void => {
    useHistory.setState({ canUndo: raw.canUndo(), canRedo: raw.canRedo(), undoLabel: undefined, redoLabel: raw.waiting().at(-1)?.label, redoDepth: raw.redoDepth() });
    setShellReport({
      actions: [
        { id: 'undo', disabled: !raw.canUndo() },
        { id: 'redo', disabled: !raw.canRedo() },
        { id: 'save_now', disabled: doc.getSnapshot().pending === 0 },
      ],
    });
  };
  stops.push(history.subscribe(publishHistory));
  let theirs = 0;
  proposalSync = {
    documents: () => decomposeBoard(doc.value()),
    async settle() {
      flushTableCell();
      await doc.flush();
      return doc.getSnapshot().pending === 0;
    },
    caughtUp: () => doc.caughtUp() && doc.getSnapshot().pending === 0,
    theirs: () => theirs,
    reserve(there) {
      // What is typed from here on comes after it.
      open = null;
      closeAnswer();
      const record = raw.reserve(there);
      return (step) => {
        const diff = step && diffAdoption(step.before, step.after, step.ids);
        if (!step || !diff) return record(null);
        /** Turns the step, on the board as stored (sizes fitted for showing are no part of it); what that came to. */
        const turn = (part: BoardDiff, direction: 'forward' | 'back'): BoardDiff | null => {
          const { content } = doc.value();
          doc.setContent(applyBoardDiff(content, withoutLaterChanges(part, content, direction), direction));
          step.onTurn?.(direction === 'forward');
          const now = doc.value().content;
          return direction === 'forward' ? diffAdoption(content, now) : diffAdoption(now, content);
        };
        // Each turn is the last one the other way: putting it on again is exactly what taking it back took.
        let [on, off]: [BoardDiff, BoardDiff | null] = [diff, null];
        record({
          label: step.label,
          do: () => void (on = turn(off ?? { touched: new Map() }, 'forward') ?? on),
          undo: () => void (off = turn(on, 'back')),
        });
      };
    },
    recheck() {
      const { canUndo, canRedo } = useHistory.getState();
      if (raw.canUndo() !== canUndo || raw.canRedo() !== canRedo) publishHistory();
    },
  };
  stops.push(() => {
    proposalSync = null;
  });

  stops.push(
    installUndoHandler({
      undo() {
        open = null;
        closeAnswer();
        flushTableCell();
        history.undo();
      },
      redo() {
        open = null;
        closeAnswer();
        history.redo();
      },
    }),
  );

  // ---- board store ⇄ document -------------------------------------------------------------------------------------

  let lastNotice = 0;
  const publish = (): void => {
    const snapshot = doc.getSnapshot();
    setBoardSnapshot(shown(), {
      status: storeStatus(snapshot),
      refusal: snapshot.refusal ?? null,
      pending: snapshot.pending,
      error: snapshot.loadState === 'failed' ? snapshot.message : null,
    });
    if (snapshot.notice && snapshot.notice.id !== lastNotice) {
      lastNotice = snapshot.notice.id;
      toast.add({ title: snapshot.notice.message });
    }
    reportHostSync(snapshot);
    setShellReport({
      saved: shellSaved(snapshot),
      leaveLosesWork: snapshot.pending > 0,
      hasContent: snapshot.value.content.elements.length > 0,
    });
    publishHistory();
  };
  stops.push(
    doc.subscribe((change) => {
      const previous = useBoard.getState().board;
      if (change.remote && change.valueChanged) theirs += 1;
      publish();
      if (change.remote && change.valueChanged) {
        const { board, byId } = useBoard.getState();
        const { ids, prune } = useSelection.getState();
        prune((id) => byId.has(id));
        const lost = ids.length - useSelection.getState().ids.length;
        // 几样选着、还没说话：少了几样说一声。正写着的那句话由批注那边说。
        if (ids.length > 1 && lost > 0 && useMany.getState().said === null) toast.add({ title: `有 ${lost} 处已经没了` });
        tellRemoteChange(board, previous);
      }
    }),
  );

  // Fonts that arrive later (a board font first used by a remote edit) refit too.
  stops.push(onBoardFontsLoaded(() => {
    fontsReady = true;
    lastRaw = undefined;
    fitContent = createFontFitContent();
    previewFit = createFontFitContent();
    publish();
    redrawVersion();
  }));

  setBoardSink((next, previous, change) => {
    if (next.title !== previous.title) doc.setTitle(next.title);
    if (next.content !== previous.content) {
      if (change.history === false) doc.setContent(next.content);
      else commitLocal(previous.content, next.content, change);
    }
    // The document may have refused (loading, read-only, full) or normalized the edit.
    if (useBoard.getState().board !== shown()) publish();
  });
  stops.push(() => setBoardSink(null));
  publish();

  // ---- the Shell and leaving --------------------------------------------------------------------------------------

  stops.push(
    onShellCommand((command: ChromeCommand) => {
      if (command.cmd !== 'action') return;
      if (command.id === 'undo') undo();
      else if (command.id === 'redo') redo();
      else if (command.id === 'save_now') {
        doc.retry();
        void doc.flush();
      }
    }),
  );

  const onBeforeUnload = (event: BeforeUnloadEvent): void => {
    if (doc.getSnapshot().pending === 0) return;
    void doc.flush();
    // A Shell asks before closing on its own (it has `leaveLosesWork`).
    if (!useShellDraws.getState().framed) event.preventDefault();
  };
  const onHide = (): void => {
    if (document.visibilityState === 'hidden') void doc.flush();
  };
  // The host says the page is about to go (its own plugin stopping, the page closing): send what waits now, so it is also kept by the host.
  const onLeaving = (): void => void doc.flush();
  window.addEventListener('openartifacts:leaving', onLeaving);
  window.addEventListener('beforeunload', onBeforeUnload);
  document.addEventListener('visibilitychange', onHide);
  stops.push(() => {
    window.removeEventListener('openartifacts:leaving', onLeaving);
    window.removeEventListener('beforeunload', onBeforeUnload);
    document.removeEventListener('visibilitychange', onHide);
  });

  return () => {
    closeAnswer();
    for (const stop of stops.reverse()) stop();
    void doc.flush().finally(() => doc.dispose());
    if (live === doc) live = null;
  };
}

/** Retries a failed load or parked writes now (the status badge's retry). */
export function retrySync(): void {
  live?.retry();
}

/** Writes waiting edits now (a gesture ended: others should see where it landed soon). */
export function flushSync(): void {
  void live?.flush();
}
