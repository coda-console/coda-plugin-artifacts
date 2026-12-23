// 已修改（Coda Artifacts）：新增 reserve：先占住一步的位置，晚些再放进去（或不要了），之后做的步骤和重做都不动，几个占位之间保持先后；这一步的改动已经在白板上时，撤销等它有着落。将白板编辑器文案改为中文。见 vendor/open-artifacts/CHANGES.md。
/**
 * Undo and redo: a stack of steps, a wrapper that announces what happened
 * (for screen readers and toasts), and a hook a step uses to say something
 * other than "Undone".
 */

/** One undoable step. */
export interface HistoryStep {
  /** What the step did (`move`, `paste`, …); shown and announced by the UI. */
  label?: string;
  do(): void;
  undo(): void;
  /** `false` blocks redo (and {@link CommandHistory.exec}). */
  canDo?(): boolean;
  /** `false` blocks undo. */
  canUndo?(): boolean;
}

/** An undo stack. */
export interface CommandHistory {
  /** Runs a step and records it (unless `canDo` says no). */
  exec(step: HistoryStep): void;
  /** Records a step already applied. */
  seed(step: HistoryStep): void;
  /**
   * Keeps this place for a step that is known only later; the function returned records it there. What was done, undone
   * or redone meanwhile stays; with nothing done meanwhile it is as {@link CommandHistory.seed} would have been. Places
   * kept one after another stay in that order, whichever step comes first. `null`: there is no step, the place goes.
   *
   * `there`: whether what the step did shows by now. An undo that comes to the place passes it by until then; from then
   * on it waits for the step, never undoing an earlier one in its stead, and goes ahead once that is known (a redo
   * calls it off, and so does a step done meanwhile).
   */
  reserve(there?: () => boolean): (step: HistoryStep | null) => void;
  undo(): void;
  redo(): void;
  canUndo(): boolean;
  canRedo(): boolean;
  /** Steps on the redo stack. */
  redoDepth(): number;
  clear(): void;
  /** Steps recorded after `step`, or `undefined` when it is not on the undo stack. */
  above(step: HistoryStep): HistoryStep[] | undefined;
  /** The redo stack, oldest first. */
  waiting(): HistoryStep[];
  /** Removes `step` when it is the latest and nothing waits to be redone. */
  drop(step: HistoryStep): boolean;
  subscribe(listener: () => void): () => void;
}

/** Steps kept, at most. */
export const HISTORY_LIMIT = 200;

/** A place kept in the stack for a step known only later. `quiet`: nothing happened since; `undos`: those waiting for it. */
interface Place {
  quiet: boolean;
  undos: number;
  there(): boolean;
}

/** Creates an undo stack holding at most `limit` steps. */
export function createCommandHistory(limit = HISTORY_LIMIT): CommandHistory {
  /** The steps done, oldest first, and among them the places kept: nothing but {@link CommandHistory.reserve} sees those. */
  const done: Array<HistoryStep | Place> = [];
  const undone: HistoryStep[] = [];
  const places = new Set<HistoryStep | Place>();
  /** The places right above a step when it was undone: redone, it goes back under them. */
  const under = new WeakMap<HistoryStep, ReadonlySet<HistoryStep | Place>>();
  const listeners = new Set<() => void>();
  const notify = (): void => {
    for (const listener of [...listeners]) listener();
  };
  const steps = (): HistoryStep[] => done.filter((one): one is HistoryStep => !places.has(one));
  /** Where the latest step is (-1: none). */
  const top = (): number => done.findLastIndex((one) => !places.has(one));
  /** Whether an undo passes this by. */
  const passes = (one: HistoryStep | Place): boolean => places.has(one) && !(one as Place).there();
  const stirred = (): void => {
    for (const place of places) (place as Place).quiet = false;
  };
  const trim = (): void => {
    if (done.length - places.size > limit) done.splice(done.findIndex((one) => !places.has(one)), 1);
  };
  const record = (step: HistoryStep): void => {
    stirred();
    for (const place of places) (place as Place).undos = 0;
    done.push(step);
    trim();
    undone.length = 0;
    notify();
  };
  /** The place the latest undo is waiting for (others may have been kept above it since). */
  const awaited = (): Place | undefined => {
    const last = done.findLast((one) => !places.has(one) || (one as Place).undos > 0);
    return last && places.has(last) ? (last as Place) : undefined;
  };
  const undo = (): void => {
    const index = done.findLastIndex((one) => !passes(one));
    const last = done[index];
    if (last === undefined) return;
    if (places.has(last)) {
      // (No more of them than there would be steps to undo.)
      const place = last as Place;
      place.undos = Math.min(place.undos + 1, done.filter((one) => !passes(one)).length);
      // A redo takes it back: there is one now.
      return notify();
    }
    const step = last as HistoryStep;
    if (step.canUndo?.() === false) return;
    stirred();
    under.set(step, new Set(done.slice(index + 1)));
    done.splice(index, 1);
    step.undo();
    undone.push(step);
    notify();
  };
  return {
    exec(step) {
      if (step.canDo?.() === false) return;
      step.do();
      record(step);
    },
    seed: record,
    reserve(there = () => false) {
      const place: Place = { quiet: true, undos: 0, there };
      places.add(place);
      done.push(place);
      notify();
      return (step) => {
        if (!places.delete(place)) return;
        const index = done.indexOf(place);
        done.splice(index, 1, ...(step ? [step] : []));
        if (step) {
          if (place.quiet) undone.length = 0;
          stirred();
          // Undos waiting below were not about this one.
          for (const below of done.slice(0, index)) if (places.has(below)) (below as Place).undos = 0;
        }
        // Something done on top of it meanwhile comes first: the undos were not about that. (Another place there, they
        // go on to wait for that one.)
        const latest = done.slice(step ? index + 1 : index).every((one) => places.has(one));
        trim();
        notify();
        for (let left = latest ? place.undos : 0; left > 0; left -= 1) undo();
      };
    },
    undo,
    redo() {
      const waits = awaited();
      if (waits) {
        waits.undos -= 1;
        return notify();
      }
      const step = undone.at(-1);
      if (step === undefined || step.canDo?.() === false) return;
      stirred();
      undone.pop();
      step.do();
      const index = top() + 1;
      const above = under.get(step);
      done.splice(index + done.slice(index).findLastIndex((place) => !above?.has(place)) + 1, 0, step);
      notify();
    },
    canUndo: () => done.some((one) => !passes(one)),
    canRedo: () => undone.length > 0 || awaited() !== undefined,
    redoDepth: () => undone.length,
    clear() {
      if (top() < 0 && undone.length === 0) return;
      done.splice(0, done.length, ...done.filter((one) => places.has(one)));
      undone.length = 0;
      stirred();
      notify();
    },
    above(step) {
      const all = steps();
      const index = all.lastIndexOf(step);
      return index < 0 ? undefined : all.slice(index + 1);
    },
    waiting: () => [...undone],
    drop(step) {
      const index = top();
      if (done[index] !== step || undone.length > 0) return false;
      stirred();
      done.splice(index, 1);
      notify();
      return true;
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
  };
}

/** What the announced history says. */
export const HISTORY_MESSAGES = {
  nothingToUndo: '没有可撤销的改动。',
  nothingToRedo: '没有可重做的改动。',
  undone: '已撤销。',
  redone: '已重做。',
} as const;

/** The label of a step that applied the agent's answer. */
export const AGENT_STEP_LABEL = '助手的回答';

/** The part of {@link CommandHistory} the announced wrapper exposes. */
export interface AnnouncedHistory {
  exec(step: HistoryStep): void;
  seed(step: HistoryStep): void;
  undo(): void;
  redo(): void;
  canUndo(): boolean;
  canRedo(): boolean;
  redoDepth(): number;
  clear(): void;
  subscribe(listener: () => void): () => void;
}

/** Wraps a history so undo and redo announce what happened (or that nothing could). */
export function createAnnouncedHistory(history: CommandHistory, announce: (message: string) => void): AnnouncedHistory {
  return {
    exec: (step) => history.exec(step),
    seed: (step) => history.seed(step),
    undo() {
      if (!history.canUndo()) return announce(HISTORY_MESSAGES.nothingToUndo);
      const depth = history.redoDepth();
      history.undo();
      if (history.redoDepth() === depth + 1) announce(HISTORY_MESSAGES.undone);
    },
    redo() {
      if (!history.canRedo()) return announce(HISTORY_MESSAGES.nothingToRedo);
      const depth = history.redoDepth();
      history.redo();
      if (history.redoDepth() === depth - 1) announce(HISTORY_MESSAGES.redone);
    },
    canUndo: () => history.canUndo(),
    canRedo: () => history.canRedo(),
    redoDepth: () => history.redoDepth(),
    clear: () => history.clear(),
    subscribe: (listener) => history.subscribe(listener),
  };
}

/** An announced history that also exposes the raw stack. */
export interface StepSaysHistory extends AnnouncedHistory {
  drop(step: HistoryStep): boolean;
  above(step: HistoryStep): HistoryStep[] | undefined;
  waiting(): HistoryStep[];
  /** The raw history: undo and redo without announcements. */
  silent: CommandHistory;
}

/**
 * An announced history where the running step may replace the announcement:
 * a step calls `stepSays(words)` during its `do`/`undo` to say `words`
 * instead (or `null` to say nothing).
 */
export function createStepSaysUndo(history: CommandHistory, say: (message: string) => void): { undo: StepSaysHistory; stepSays(words: string | null): void } {
  let override: string | null | undefined;
  const announced = createAnnouncedHistory(history, (words) => {
    if (override === undefined) say(words);
    else if (override !== null) say(override);
  });
  const run = (action: () => void): void => {
    override = undefined;
    try {
      action();
    } finally {
      override = undefined;
    }
  };
  return {
    undo: {
      ...announced,
      undo: () => run(announced.undo),
      redo: () => run(announced.redo),
      drop: (step) => history.drop(step),
      above: (step) => history.above(step),
      waiting: () => history.waiting(),
      silent: history,
    },
    stepSays(words) {
      override = words;
    },
  };
}
