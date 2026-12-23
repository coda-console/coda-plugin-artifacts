// 已修改（Coda Artifacts）：新增文件。见 vendor/open-artifacts/CHANGES.md。
/**
 * 撤销历史：从 `@codemirror/commands` 6.11.2 的 `dist/index.js` 抄来 history 那一段，补上类型，注释和先后照旧。
 * 整个编辑器只用这一份，不要再从 `@codemirror/commands` 引撤销、重做和它们的标注（两边的标注互不相认）。
 *
 * 改了两处，原来那份只会按位置挪，都没有留口子：
 * - 别处的改动可以带上 {@link Frozen}，说哪几段从此冻住，撤销、重做都不动它们（{@link freeze}）：撤销里「删掉新字」那一半挪得掉，
 *   「放回旧字」那一半挪不掉。
 * - 弹出一步时先问 {@link deciding}：这一步实际动哪几处。没照位置动的地方，那一摞里更早的几步在那儿也冻住。
 * 没带标注、没人回答的，和原来那份一样。加的几段前面都写着「Coda Artifacts」。
 *
 * MIT License
 *
 * Copyright (C) 2018-2021 by Marijn Haverbeke <marijn@haverbeke.berlin> and others
 *
 * Permission is hereby granted, free of charge, to any person obtaining a copy
 * of this software and associated documentation files (the "Software"), to deal
 * in the Software without restriction, including without limitation the rights
 * to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
 * copies of the Software, and to permit persons to whom the Software is
 * furnished to do so, subject to the following conditions:
 *
 * The above copyright notice and this permission notice shall be included in
 * all copies or substantial portions of the Software.
 *
 * THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
 * IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
 * FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
 * AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
 * LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
 * OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN
 * THE SOFTWARE.
 */
import {
  Annotation, ChangeDesc, ChangeSet, EditorSelection, Facet, StateEffect, StateField, Transaction, combineConfig,
  type ChangeSpec, type EditorState, type Extension, type StateCommand, type Text, type TransactionSpec,
} from '@codemirror/state';
import { EditorView, type KeyBinding } from '@codemirror/view';

/** BranchName：0 是 Done，1 是 Undone。 */
type BranchName = 0 | 1;

const fromHistory = Annotation.define<{ side: BranchName; rest: Branch; selection: EditorSelection }>();
/**
Transaction annotation that will prevent that transaction from
being combined with other transactions in the undo history. Given
`"before"`, it'll prevent merging with previous transactions. With
`"after"`, subsequent transactions won't be combined with this
one. With `"full"`, the transaction is isolated on both sides.
*/
export const isolateHistory = Annotation.define<'before' | 'after' | 'full'>();
/**
This facet provides a way to register functions that, given a
transaction, provide a set of effects that the history should
store when inverting the transaction. This can be used to
integrate some kinds of effects in the history, so that they can
be undone (and redone again).
*/
export const invertedEffects = Facet.define<(tr: Transaction) => readonly StateEffect<any>[]>();

/** Coda Artifacts：标在不进历史的改动上。这一笔之前的坐标里，这几段从此冻住（按先后、互不相接）。 */
export const Frozen = Annotation.define<readonly Span[]>();
interface Span {
  readonly from: number;
  readonly to: number;
}

/** Coda Artifacts：历史里的一步：撤销（重做）它按位置动哪几处，带着什么记号。 */
export interface Step {
  readonly changes: ChangeSet;
  readonly effects: readonly StateEffect<any>[];
}
/** Coda Artifacts：弹出一步时实际动哪几处。`shift`：从「全照位置动」的正文到实际的正文差在哪，更早的几步在这些地方冻住；没差是 null。 */
export interface Popped {
  readonly changes: ChangeSet;
  readonly shift: ChangeDesc | null;
}
/** Coda Artifacts：撤销、重做弹出一步时先问它，实际动哪几处；回答 null 的全照位置动。答的标在那条事务上（{@link Pop}）。 */
export const deciding = Facet.define<(state: EditorState, step: Step, undoing: boolean) => Popped | null>();
export const Pop = Annotation.define<Popped>();

interface HistoryConfig {
  /** The minimum depth (amount of events) to store. Defaults to 100. */
  minDepth?: number;
  /** The maximum time (in milliseconds) that adjacent events can be apart and still be grouped together. Defaults to 500. */
  newGroupDelay?: number;
  /**
   * By default, when close enough together in time, changes are joined into an existing undo event if they touch any of the
   * changed ranges from that event. You can pass a custom predicate here to influence that logic.
   */
  joinToEvent?: (tr: Transaction, isAdjacent: boolean) => boolean;
}
const historyConfig = Facet.define<HistoryConfig, Required<HistoryConfig>>({
  combine(configs) {
    return combineConfig<Required<HistoryConfig>>(configs, {
      minDepth: 100,
      newGroupDelay: 500,
      joinToEvent: (_t, isAdjacent) => isAdjacent,
    }, {
      minDepth: Math.max,
      newGroupDelay: Math.min,
      joinToEvent: (a, b) => (tr, adj) => a(tr, adj) || b(tr, adj),
    });
  },
});
const historyField_ = StateField.define<HistoryState>({
  create() {
    return HistoryState.empty;
  },
  update(state, tr) {
    let config = tr.state.facet(historyConfig);
    let fromHist = tr.annotation(fromHistory);
    if (fromHist) {
      let item = HistEvent.fromTransaction(tr, fromHist.selection), from = fromHist.side;
      let other = from == 0 /* BranchName.Done */ ? state.undone : state.done;
      if (item)
        other = updateBranch(other, other.length, config.minDepth, item);
      else
        other = addSelection(other, tr.startState.selection);
      return new HistoryState(from == 0 /* BranchName.Done */ ? fromHist.rest : other, from == 0 /* BranchName.Done */ ? other : fromHist.rest);
    }
    let isolate = tr.annotation(isolateHistory);
    if (isolate == 'full' || isolate == 'before')
      state = state.isolate();
    if (tr.annotation(Transaction.addToHistory) === false) {
      // Coda Artifacts
      let frozen = tr.annotation(Frozen);
      if (frozen?.length)
        return state.addFrozen(tr.changes.desc, frozen);
      return !tr.changes.empty ? state.addMapping(tr.changes.desc) : state;
    }
    let event = HistEvent.fromTransaction(tr);
    let time = tr.annotation(Transaction.time)!, userEvent = tr.annotation(Transaction.userEvent);
    if (event)
      state = state.addChanges(event, time, userEvent, config, tr);
    else if (tr.selection)
      state = state.addSelection(tr.startState.selection, time, userEvent, config.newGroupDelay);
    if (isolate == 'full' || isolate == 'after')
      state = state.isolate();
    return state;
  },
  toJSON(value) {
    return { done: value.done.map(e => e.toJSON()), undone: value.undone.map(e => e.toJSON()) };
  },
  fromJSON(json) {
    return new HistoryState(json.done.map(HistEvent.fromJSON), json.undone.map(HistEvent.fromJSON));
  },
});
/**
Create a history extension with the given configuration.
*/
export function history(config: HistoryConfig = {}): Extension {
  return [
    historyField_,
    historyConfig.of(config),
    EditorView.domEventHandlers({
      beforeinput(e, view) {
        let command = e.inputType == 'historyUndo' ? undo : e.inputType == 'historyRedo' ? redo : null;
        if (!command)
          return false;
        e.preventDefault();
        return command(view);
      },
    }),
  ];
}
/**
The state field used to store the history data. Should probably
only be used when you want to
[serialize](https://codemirror.net/6/docs/ref/#state.EditorState.toJSON) or
[deserialize](https://codemirror.net/6/docs/ref/#state.EditorState^fromJSON) state objects in a way
that preserves history.
*/
export const historyField = historyField_;
function cmd(side: BranchName, selection: boolean): StateCommand {
  return function ({ state, dispatch }) {
    if (!selection && state.readOnly)
      return false;
    let historyState = state.field(historyField_, false);
    if (!historyState)
      return false;
    let tr = historyState.pop(side, state, selection);
    if (!tr)
      return false;
    dispatch(tr);
    return true;
  };
}
/**
Undo a single group of history events. Returns false if no group
was available.
*/
export const undo = cmd(0 /* BranchName.Done */, false);
/**
Redo a group of history events. Returns false if no group was
available.
*/
export const redo = cmd(1 /* BranchName.Undone */, false);
/**
Undo a change or selection change.
*/
export const undoSelection = cmd(0 /* BranchName.Done */, true);
/**
Redo a change or selection change.
*/
export const redoSelection = cmd(1 /* BranchName.Undone */, true);
function depth(side: BranchName) {
  return function (state: EditorState): number {
    let histState = state.field(historyField_, false);
    if (!histState)
      return 0;
    let branch = side == 0 /* BranchName.Done */ ? histState.done : histState.undone;
    return branch.length - (branch.length && !branch[0]!.changes ? 1 : 0);
  };
}
/**
The amount of undoable change events available in a given state.
*/
export const undoDepth = depth(0 /* BranchName.Done */);
/**
The amount of redoable change events available in a given state.
*/
export const redoDepth = depth(1 /* BranchName.Undone */);
/**
 * Coda Artifacts：只读。撤销（`undoing`）或重做那一摞，从最上面往下按弹出时的样子一步步给出：每一步的位置是按到它的那一刻的
 * （上面几步都弹过了），攒着没往下推的先推一步。`next(as)`：刚给的那一步实际动的是哪几处（{@link deciding}），不给就是全照位置动。
 */
export function* popping(state: EditorState, undoing: boolean): Generator<Step, void, Popped | null | undefined> {
  const { done, undone } = state.field(historyField_);
  for (let branch = undoing ? done : undone; branch.length; ) {
    const event = branch[branch.length - 1]!;
    if (!event.changes) return;
    const as = yield { changes: event.changes, effects: event.effects };
    branch = below(branch, as);
  }
}
function hasSelection(side: BranchName) {
  return function (state: EditorState): boolean {
    let histState = state.field(historyField_, false);
    if (!histState)
      return false;
    let branch = side == 0 /* BranchName.Done */ ? histState.done : histState.undone;
    return branch.length > 0 && branch[branch.length - 1]!.selectionsAfter.length > 0;
  };
}
/**
Test whether there is an undoable selection available.
*/
export const canUndoSelection = hasSelection(0 /* BranchName.Done */);
/**
Test whether there is a redoable selection available.
*/
export const canRedoSelection = hasSelection(1 /* BranchName.Undone */);
// History events store groups of changes or effects that need to be
// undone/redone together.
class HistEvent {
  // The changes in this event. Normal events hold at least one
  // change or effect. But it may be necessary to store selection
  // events before the first change, in which case a special type of
  // instance is created which doesn't hold any changes, with
  // changes == startSelection == undefined
  readonly changes: ChangeSet | undefined;
  // The effects associated with this event
  readonly effects: readonly StateEffect<any>[];
  // Accumulated mapping (from addToHistory==false) that should be
  // applied to events below this one.
  readonly mapped: ChangeDesc | undefined;
  // The selection before this event
  readonly startSelection: EditorSelection | undefined;
  // Stores selection changes after this event, to be used for
  // selection undo/redo.
  readonly selectionsAfter: readonly EditorSelection[];
  constructor(
    changes: ChangeSet | undefined,
    effects: readonly StateEffect<any>[],
    mapped: ChangeDesc | undefined,
    startSelection: EditorSelection | undefined,
    selectionsAfter: readonly EditorSelection[],
  ) {
    this.changes = changes;
    this.effects = effects;
    this.mapped = mapped;
    this.startSelection = startSelection;
    this.selectionsAfter = selectionsAfter;
  }
  setSelAfter(after: readonly EditorSelection[]) {
    return new HistEvent(this.changes, this.effects, this.mapped, this.startSelection, after);
  }
  toJSON() {
    return {
      changes: this.changes?.toJSON(),
      mapped: this.mapped?.toJSON(),
      startSelection: this.startSelection?.toJSON(),
      selectionsAfter: this.selectionsAfter.map(s => s.toJSON()),
    };
  }
  static fromJSON(json: any) {
    return new HistEvent(json.changes && ChangeSet.fromJSON(json.changes), [], json.mapped && ChangeDesc.fromJSON(json.mapped), json.startSelection && EditorSelection.fromJSON(json.startSelection), json.selectionsAfter.map(EditorSelection.fromJSON));
  }
  // This does not check `addToHistory` and such, it assumes the
  // transaction needs to be converted to an item. Returns null when
  // there are no changes or effects in the transaction.
  static fromTransaction(tr: Transaction, selection?: EditorSelection) {
    let effects: readonly StateEffect<any>[] = none;
    for (let invert of tr.startState.facet(invertedEffects)) {
      let result = invert(tr);
      if (result.length)
        effects = effects.concat(result);
    }
    if (!effects.length && tr.changes.empty)
      return null;
    return new HistEvent(tr.changes.invert(tr.startState.doc), effects, undefined, selection || tr.startState.selection, none);
  }
  static selection(selections: readonly EditorSelection[]) {
    return new HistEvent(undefined, none, undefined, undefined, selections);
  }
}
type Branch = readonly HistEvent[];
function updateBranch(branch: Branch, to: number, maxLen: number, newEvent: HistEvent): Branch {
  let start = to + 1 > maxLen + 20 ? to - maxLen - 1 : 0;
  let newBranch = branch.slice(start, to);
  newBranch.push(newEvent);
  return newBranch;
}
function isAdjacent(a: ChangeDesc, b: ChangeDesc): boolean {
  let ranges: number[] = [], isAdjacent = false;
  a.iterChangedRanges((f, t) => ranges.push(f, t));
  b.iterChangedRanges((_f, _t, f, t) => {
    for (let i = 0; i < ranges.length;) {
      let from = ranges[i++]!, to = ranges[i++]!;
      if (t >= from && f <= to)
        isAdjacent = true;
    }
  });
  return isAdjacent;
}
function eqSelectionShape(a: EditorSelection, b: EditorSelection) {
  return a.ranges.length == b.ranges.length &&
    a.ranges.filter((r, i) => r.empty != b.ranges[i]!.empty).length === 0;
}
function conc<T>(a: readonly T[], b: readonly T[]) {
  return !a.length ? b : !b.length ? a : a.concat(b);
}
const none: readonly any[] = [];
const MaxSelectionsPerEvent = 200;
function addSelection(branch: Branch, selection: EditorSelection) {
  if (!branch.length) {
    return [HistEvent.selection([selection])];
  }
  else {
    let lastEvent = branch[branch.length - 1]!;
    let sels = lastEvent.selectionsAfter.slice(Math.max(0, lastEvent.selectionsAfter.length - MaxSelectionsPerEvent));
    if (sels.length && sels[sels.length - 1]!.eq(selection))
      return branch;
    sels.push(selection);
    return updateBranch(branch, branch.length - 1, 1e9, lastEvent.setSelAfter(sels));
  }
}
// Assumes the top item has one or more selectionAfter values
function popSelection(branch: Branch): Branch {
  let last = branch[branch.length - 1]!;
  let newBranch = branch.slice();
  newBranch[branch.length - 1] = last.setSelAfter(last.selectionsAfter.slice(0, last.selectionsAfter.length - 1));
  return newBranch;
}
// Add a mapping to the top event in the given branch. If this maps
// away all the changes and effects in that item, drop it and
// propagate the mapping to the next item.
function addMappingToBranch(branch: Branch, mapping: ChangeDesc): Branch {
  if (!branch.length)
    return branch;
  let length = branch.length, selections: readonly EditorSelection[] = none;
  while (length) {
    let event = mapEvent(branch[length - 1]!, mapping, selections);
    if (event.changes && !event.changes.empty || event.effects.length) { // Event survived mapping
      let result = branch.slice(0, length);
      result[length - 1] = event;
      return result;
    }
    else { // Drop this event, since there's no changes or effects left
      mapping = event.mapped!;
      length--;
      selections = event.selectionsAfter;
    }
  }
  return selections.length ? [HistEvent.selection(selections)] : none;
}
function mapEvent(event: HistEvent, mapping: ChangeDesc, extraSelections: readonly EditorSelection[]) {
  let selections = conc(event.selectionsAfter.length ? event.selectionsAfter.map(s => s.map(mapping)) : none, extraSelections);
  // Change-less events don't store mappings (they are always the last event in a branch)
  if (!event.changes)
    return HistEvent.selection(selections);
  let mappedChanges = event.changes.map(mapping), before = mapping.mapDesc(event.changes, true);
  let fullMapping = event.mapped ? event.mapped.composeDesc(before) : before;
  return new HistEvent(mappedChanges, StateEffect.mapEffects(event.effects, mapping), fullMapping, event.startSelection!.map(before), selections);
}

/* ---------- Coda Artifacts 加的，到 `joinableUserEvent` 为止 ---------- */

/** `range` 里去掉 `holes`（按 `from` 排好）。 */
export function without({ from, to }: Span, holes: readonly Span[]): Span[] {
  const parts: Span[] = [];
  let at = from;
  for (const hole of holes) {
    if (hole.to <= at || hole.from >= to) continue;
    if (hole.from > at) parts.push({ from: at, to: hole.from });
    at = hole.to;
  }
  if (at < to) parts.push({ from: at, to });
  return parts;
}

/** 一处改动：`[from, to)` 换成 `[newFrom, newTo)`。 */
interface Hunk extends Span {
  readonly newFrom: number;
  readonly newTo: number;
  readonly insert: Text;
}
/** 按先后问「碰到 [from, to] 的有哪几段」（两头挨着也算），从上次停下的地方接着找。 */
function nearby(spans: readonly Span[]): (from: number, to: number) => Span[] {
  let first = 0;
  return (from, to) => {
    while (first < spans.length && spans[first]!.to < from) first += 1;
    let end = first;
    while (end < spans.length && spans[end]!.from <= to) end += 1;
    return spans.slice(first, end);
  };
}
/** 几段跟着一步改动挪：开头往左靠、末尾往右靠，和 `mapPos` 的 -1、1 一样；几百处改动、几百段时不用每段从头数。 */
function carry(spans: readonly Span[], hunks: readonly Hunk[]): Span[] {
  const place = (at: number, side: -1 | 1): number => {
    // 第一处末尾不在 `at` 前面的。
    let [low, high] = [0, hunks.length];
    while (low < high) {
      const middle = (low + high) >> 1;
      if (hunks[middle]!.to < at) low = middle + 1;
      else high = middle;
    }
    const hunk = hunks[low];
    const before = hunks[low - 1];
    if (!hunk || at < hunk.from) return before ? at - before.to + before.newTo : at;
    if (hunk.to > hunk.from && at === hunk.from) return hunk.newFrom;
    if (hunk.to > hunk.from && at === hunk.to) return hunk.newTo;
    return side < 0 ? hunk.newFrom : hunk.newTo;
  };
  return spans.map(({ from, to }) => ({ from: place(from, -1), to: place(to, 1) }));
}
/** 挨着的并成一段（空的也留着）。 */
function merged(spans: readonly Span[]): Span[] {
  const out: { from: number; to: number }[] = [];
  for (const { from, to } of [...spans].sort((a, b) => a.from - b.from)) {
    const last = out.at(-1);
    if (last && from <= last.to) last.to = Math.max(last.to, to);
    else out.push({ from, to });
  }
  return out;
}
/**
 * 别处的改动带着冻住的段时怎么挪一摞历史：从最上面一步往下，碰到冻住的段的那几处作废，其余照挪；作废的那几处当它一直在，
 * 下面的步子也绕开它。一次走完，不留 `mapped`。
 */
function freeze(branch: Branch, mapping: ChangeDesc, frozen: readonly Span[]): Branch {
  // 上面的步子作废过的地方：位置让冻住的字占着，旧字挨着它也不放回。
  let taken: readonly Span[] = [];
  let selections: readonly EditorSelection[] = none;
  const out: HistEvent[] = [];
  while (branch.length) {
    const event = branch[branch.length - 1]!;
    branch = branch.slice(0, branch.length - 1);
    // 攒着没往下推的先推一步，和弹出这一步时做的一样。
    if (event.mapped) branch = addMappingToBranch(branch, event.mapped);
    selections = conc(event.selectionsAfter.map((one) => one.map(mapping)), selections);
    if (!event.changes) break;

    // 分成照做的和作废的。相邻的几处并成一处看：同一步里删了接着打的，存着的是挨着的一删一插，分开挪会让别处插在它们交界的字隔开。
    const hunks: Hunk[] = [];
    const kept: (Span & { insert?: Text })[] = [];
    const gone: (Span & { insert?: Text })[] = [];
    const [within, beside] = [nearby(frozen), nearby(taken)];
    event.changes.iterChanges((from, to, newFrom, newTo, insert) => {
      hunks.push({ from, to, newFrom, newTo, insert });
      const [held, occupied] = [within(from, to), beside(from, to)];
      const all = [...held, ...occupied].sort((a, b) => a.from - b.from);
      if (insert.length === 0) {
        // 只删字：冻住的部分不删，其余照删。
        const parts = without({ from, to }, all);
        kept.push(...parts);
        gone.push(...without({ from, to }, parts));
        return;
      }
      // 删新字、放回旧字的整处算：新字碰到冻住的就都不动。只放回旧字的：落在冻住的段里面、挨着占了的位置，不放。
      const stuck = to > from ? all.some((one) => one.from < to && one.to > from) : occupied.length > 0 || held.some((one) => one.from < from && from < one.to);
      (stuck ? gone : kept).push({ from, to, insert });
    });
    const { length } = event.changes;
    const keeping = ChangeSet.of(kept, length);
    let below = mapping.mapDesc(keeping, true);
    if (gone.length) below = ChangeSet.of(gone, length).map(keeping).invertedDesc.composeDesc(below);
    const next = keeping.map(mapping);
    if (!next.empty || event.effects.length) {
      out.push(new HistEvent(next, StateEffect.mapEffects(event.effects, mapping), undefined, event.startSelection!.map(below), selections));
      selections = none;
    }
    frozen = carry(frozen, hunks);
    taken = carry(merged([...taken, ...gone]), hunks);
    mapping = below;
  }
  if (selections.length) out.push(HistEvent.selection(selections));
  return out.reverse();
}

/** 弹出最上面那一步之后剩下的。`as`：它实际动了哪几处。 */
function below(branch: Branch, as: Popped | null | undefined): Branch {
  const event = branch[branch.length - 1]!;
  let rest: Branch = branch.length == 1 ? none : branch.slice(0, branch.length - 1);
  if (event.mapped) rest = addMappingToBranch(rest, event.mapped);
  if (!as?.shift) return rest;
  const spans: Span[] = [];
  as.shift.iterChangedRanges((from, to) => void spans.push({ from, to }));
  return freeze(rest, as.shift, spans);
}

const joinableUserEvent = /^(input\.type|delete)($|\.)/;
class HistoryState {
  readonly done: Branch;
  readonly undone: Branch;
  private readonly prevTime: number;
  private readonly prevUserEvent: string | undefined;
  constructor(done: Branch, undone: Branch, prevTime = 0, prevUserEvent: string | undefined = undefined) {
    this.done = done;
    this.undone = undone;
    this.prevTime = prevTime;
    this.prevUserEvent = prevUserEvent;
  }
  isolate() {
    return this.prevTime ? new HistoryState(this.done, this.undone) : this;
  }
  addChanges(event: HistEvent, time: number, userEvent: string | undefined, config: Required<HistoryConfig>, tr: Transaction): HistoryState {
    let done = this.done, lastEvent = done[done.length - 1];
    if (lastEvent && lastEvent.changes && !lastEvent.changes.empty && event.changes &&
      (!userEvent || joinableUserEvent.test(userEvent)) &&
      ((!lastEvent.selectionsAfter.length &&
        time - this.prevTime < config.newGroupDelay &&
        config.joinToEvent(tr, isAdjacent(lastEvent.changes, event.changes))) ||
        // For compose (but not compose.start) events, always join with previous event
        userEvent == 'input.type.compose')) {
      done = updateBranch(done, done.length - 1, config.minDepth, new HistEvent(event.changes.compose(lastEvent.changes), conc(StateEffect.mapEffects(event.effects, lastEvent.changes), lastEvent.effects), lastEvent.mapped, lastEvent.startSelection, none));
    }
    else {
      done = updateBranch(done, done.length, config.minDepth, event);
    }
    return new HistoryState(done, none, time, userEvent);
  }
  addSelection(selection: EditorSelection, time: number, userEvent: string | undefined, newGroupDelay: number) {
    let last = this.done.length ? this.done[this.done.length - 1]!.selectionsAfter : none;
    if (last.length > 0 &&
      time - this.prevTime < newGroupDelay &&
      userEvent == this.prevUserEvent && userEvent && /^select($|\.)/.test(userEvent) &&
      eqSelectionShape(last[last.length - 1]!, selection))
      return this;
    return new HistoryState(addSelection(this.done, selection), this.undone, time, userEvent);
  }
  addMapping(mapping: ChangeDesc): HistoryState {
    return new HistoryState(addMappingToBranch(this.done, mapping), addMappingToBranch(this.undone, mapping), this.prevTime, this.prevUserEvent);
  }
  // Coda Artifacts：后面打的字另起一步，和 `isolate` 一样。
  addFrozen(mapping: ChangeDesc, frozen: readonly Span[]): HistoryState {
    return new HistoryState(freeze(this.done, mapping, frozen), freeze(this.undone, mapping, frozen));
  }
  pop(side: BranchName, state: EditorState, onlySelection: boolean): Transaction | null {
    let branch = side == 0 /* BranchName.Done */ ? this.done : this.undone;
    if (branch.length == 0)
      return null;
    let event = branch[branch.length - 1]!, selection = event.selectionsAfter[0] ||
      (event.startSelection ? event.startSelection.map(event.changes!.invertedDesc, 1) : state.selection);
    if (onlySelection && event.selectionsAfter.length) {
      return state.update({
        selection: event.selectionsAfter[event.selectionsAfter.length - 1],
        annotations: fromHistory.of({ side, rest: popSelection(branch), selection }),
        userEvent: side == 0 /* BranchName.Done */ ? 'select.undo' : 'select.redo',
        scrollIntoView: true,
      });
    }
    else if (!event.changes) {
      return null;
    }
    else {
      // Coda Artifacts
      let as: Popped | null = null;
      for (let decide of state.facet(deciding)) as ??= decide(state, { changes: event.changes, effects: event.effects }, side == 0 /* BranchName.Done */);
      let rest = below(branch, as);
      return state.update({
        changes: as ? as.changes : event.changes,
        selection: as?.shift ? event.startSelection!.map(as.shift) : event.startSelection,
        effects: event.effects,
        annotations: as ? [fromHistory.of({ side, rest, selection }), Pop.of(as)] : fromHistory.of({ side, rest, selection }),
        filter: false,
        userEvent: side == 0 /* BranchName.Done */ ? 'undo' : 'redo',
        scrollIntoView: true,
      } as TransactionSpec);
    }
  }
  static readonly empty: HistoryState = new HistoryState(none, none);
}
/**
Default key bindings for the undo history.

- Mod-z: [`undo`](https://codemirror.net/6/docs/ref/#commands.undo).
- Mod-y (Mod-Shift-z on macOS) + Ctrl-Shift-z on Linux: [`redo`](https://codemirror.net/6/docs/ref/#commands.redo).
- Mod-u: [`undoSelection`](https://codemirror.net/6/docs/ref/#commands.undoSelection).
- Alt-u (Mod-Shift-u on macOS): [`redoSelection`](https://codemirror.net/6/docs/ref/#commands.redoSelection).
*/
export const historyKeymap: readonly KeyBinding[] = [
  { key: 'Mod-z', run: undo, preventDefault: true },
  { key: 'Mod-y', mac: 'Mod-Shift-z', run: redo, preventDefault: true },
  { linux: 'Ctrl-Shift-z', run: redo, preventDefault: true },
  { key: 'Mod-u', run: undoSelection, preventDefault: true },
  { key: 'Alt-u', mac: 'Mod-Shift-u', run: redoSelection, preventDefault: true },
];
