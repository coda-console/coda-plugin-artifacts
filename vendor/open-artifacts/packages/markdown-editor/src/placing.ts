// 已修改（Coda Artifacts）：新增文件。见 vendor/open-artifacts/CHANGES.md。
/**
 * 采纳这一步放在撤销历史的哪儿：放在它发生的位置，不是回执到的位置。
 *
 * 提交期间人打的字照样进了历史；回执到了直接往上套，撤销会先退采纳、再退那几个字。编辑器的历史不能往中间插一步，所以：
 * 把那几个字退回提交开始时，套上采纳这一步，再按换过的位置把字原样放回来，整个在一次更新里做完。
 *
 * - 提交的那一下里撤销、重做不响应：退到一半就说不清采纳该插在哪了。
 * - 打字的地方和采纳改的地方挤在一起、放回去对不上合出来的字时，按平常的套在最上面。
 *
 * 撤销历史按位置记：别处改写了采纳那句中间几个字，按位置退会删掉剩下的标点和空行，别处的字粘到下一行；改走又改回来，位置早丢了。
 * 所以这一步另带一个记号（按位置改没了也留在历史里）。只有别处动过它改的那几处、而按位置这一退只会动标点和换行（或什么也不动）
 * 时，才按字认（{@link TextTurns}）：改到的几处都还是那个样子就照它换；否则会动到换行的补回原样，只动标点的照位置。其余照位置，
 * 和打的字一样。这样改的字不归历史里任何一步，碰到还等着重做的那几步时（人先退了后来的几步才退到采纳），改了重做就对不上，所以那时
 * 也照位置走。
 *
 * 不知道写没写成的（回答丢到了总时限），或回执到了、写进去的字还没到的：提交开始的位置上先放一步什么也不改的
 * （{@link Placing.keep}），按住的同步和撤销键随即放开。当时没查到、正文后来越过了依据的，最上面再占一步。改动还不可能看得见时，
 * 撤销到这一步什么也不做，接着退下一步；重做完它下面那一步，也顺带把它带回来。可能看得见了（`there`）起，撤销停在这一步上等它
 * 了结，不越过它去退更早的编辑：写成了退它，没写成照常退更早的；等的时候按重做取消一下，又打了字、又记下一步就不再等。停下来时
 * 历史一步没动（先看这一下会弹哪一步，再决定做不做）。占位置不丢掉能重做的步子；占了以后什么也没做过就查到写成了的，和当时
 * 记下一样丢掉。
 *
 * 查到写成了，写进去的字这时多半已经当别处的改动套进来了。没有等着重做的步子时，照上面的办法把占的那一步换成一步平常的采纳：撤到它
 * 那里，换回采纳前（不进历史），套上采纳这一步，再把撤掉的几步原样放回。整批下来字没变，批注等听改动的都不跟着挪。撤到一半（重做
 * 那一摞不空）时不能这么做，挪了就丢了重做：那一步留着，撤销、重做到它时按字认，改到的几处里没被别人动过的换回去；改到的几处挤着
 * 还等着重做的步子时这一下什么也不退、接着退下一步。重做那一摞一空（全重做了，或又打了字），再换成平常的一步；刚才那种已经被新打
 * 的字挤出历史的，补在最上面。
 */
import { ChangeSet, EditorState, StateEffect, Transaction, type Extension, type StateCommand, type Text, type TransactionSpec } from '@codemirror/state';
import type { TextChange, TextTurns } from '@openartifactsai/runtime';
import { Adopted, Remote, hold, holding, waits } from './changes.ts';
import { historyField, invertedEffects, isolateHistory, redo, redoDepth, undo, undoDepth } from './history.ts';

interface Memo {
  /** 这次采纳改的那几段现在在哪；别处动过没有。 */
  ranges: { from: number; to: number }[];
  disturbed: boolean;
  /** 上一次撤销是按字认的：撤销前、撤销后的字，重做照着放回。照位置退的是 null（重做照位置就对）。 */
  undone: { from: string; to: string } | null;
  /** 按字认这一步该得到什么；先占位置的，查到写成了才有。 */
  turns: TextTurns | null;
  /** 先占位置的那种：这一步现在在哪一摞里（撤掉之后又改了别的，就没了）。 */
  late: 'done' | 'undone' | 'gone' | null;
  /** 先占位置的那种，还没了结：改动此刻是不是可能已经看得见了。写成了、没写成之后是 null。 */
  there: (() => boolean) | null;
  /** 停在这一步上等着它了结的撤销有几下。 */
  owed: number;
  /** 占了以后人什么也没做过（没打字、撤销、重做，没记下别的步子）：写成了就和当时记下一样。 */
  quiet: boolean;
  /** 写没写成还没查清。 */
  open: boolean;
}
/** 采纳那一步的记号。`on`：这一笔是套上它（采纳、重做），还是退掉它（撤销）。`memo` 随着这一步走。 */
interface Turn {
  on: boolean;
  memo: Memo;
}
const turn = StateEffect.define<Turn>({ map: (value) => value });
const turning = invertedEffects.of((tr) => tr.effects.flatMap((effect) => (effect.is(turn) ? [turn.of({ ...effect.value, on: !effect.value.on })] : [])));

/** 没有一个字：只有空白和标点。 */
const BARE = /^[\s\p{P}]*$/u;
/** 这一笔删掉、插进的有换行：照位置退剩下的空行，会把前后两行粘在一起。 */
const breaks = (tr: Transaction): boolean => {
  let found = false;
  tr.changes.iterChanges((from, to, _from, _to, insert) => {
    found ||= /\n/.test(tr.startState.doc.sliceString(from, to)) || /\n/.test(insert.toString());
  });
  return found;
};
/** 这一笔删掉、插进的全是空白和标点（什么也没动也算）。 */
const barely = (tr: Transaction): boolean => {
  let bare = true;
  tr.changes.iterChanges((from, to, _from, _to, insert) => {
    bare &&= BARE.test(tr.startState.doc.sliceString(from, to)) && BARE.test(insert.toString());
  });
  return bare;
};

/** 挪历史的那一批里撤销会把页面滚到光标处：带上挪之前的滚动位置，画面不动。没有页面的不用带。 */
const still = (target: PlacingTarget): StateEffect<unknown>[] => {
  const view = target as { scrollSnapshot?(): StateEffect<unknown> };
  return view.scrollSnapshot ? [view.scrollSnapshot()] : [];
};

/** 编辑器视图就是一个；没有页面时（随机测试）另给。`dispatch` 要收得下一串事务。 */
export interface PlacingTarget {
  readonly state: EditorState;
  dispatch(...specs: TransactionSpec[]): void;
  dispatch(transactions: readonly Transaction[]): void;
}

export interface Placing {
  readonly extension: Extension;
  /** 正文每改一次都告诉它。 */
  noticed(transactions: readonly Transaction[]): void;
  /** 提交开始（`true`）和结束。 */
  holding(target: PlacingTarget, on: boolean): void;
  /** 套进采纳这一步：`changes` 对着现在的字，`own` 对着提交开始时的字，`result` 是套完应有的字。 */
  step(target: PlacingTarget, changes: TextChange[], own?: TextChange[], result?: string, turns?: TextTurns): void;
  /**
   * 占一步：提交开始了（`holding`）的放在那时的位置，没有的、和 `top` 的放在最上面。`top` 的和正按着的提交没有关系，等它放开
   * 了再占。写成了 `fill`，没写成 `drop`，可以隔很久。`there`：改动此刻是不是可能已经看得见了。
   */
  keep(target: PlacingTarget, there?: () => boolean, top?: boolean): { fill(turns: TextTurns): void; drop(): void };
  /** `there` 的回答可能变了：按钮重看一眼。 */
  recheck(target: PlacingTarget): void;
  /** 每一批事务套完之后告诉它（在所有听改动的都听过之后）：撤销、重做到采纳那一步的，这里按字对齐。 */
  turned(target: PlacingTarget, transactions: readonly Transaction[]): void;
  /** 有事要等这一批套完了做：没有撤销、重做的批次也得叫一次 {@link turned}。 */
  due(): boolean;
}

/** 提交开始时的字，和之后打的（按撤销的一步一步分着）。 */
interface Mark {
  doc: Text;
  typed: ChangeSet[];
  depth: number;
}

export function placing(): Placing {
  let mark: Mark | null = null;
  /** 正在挪位置：这中间的事务都算套进来的，不算人打的。 */
  let moving = false;
  /** 套进来过的采纳：跟着正文看别处动没动过它改的地方。 */
  const stepped: Memo[] = [];
  /** 撤掉了、还能重做的那几步各改到哪几段（最后的最先重做）。按字改动了它们记着的地方，重做就对不上了。 */
  const waiting: { from: number; to: number }[][] = [];
  /** 先占过位置的那些。 */
  const late: Memo[] = [];
  /** 提交开始后要动历史的事：按着的那一步放进去、打的字放回之后按先后做。回答 Promise 的做完了才做下一件。 */
  const deferred: (() => void | Promise<void>)[] = [];
  const drain = (): void => {
    for (let run = deferred.shift(); run; run = deferred.shift()) {
      const wait = run();
      if (wait) return void wait.then(drain);
    }
  };
  /** 重做那一摞刚空，还有查到写成了、没换成平常一步的（{@link retry}）。 */
  let due = false;
  /** 不是人按的撤销、重做（挪位置用的、重做时顺带带回来的）：`turned` 不理它们。 */
  const internal = new WeakSet<Transaction>();
  const touches = (changes: readonly TextChange[]): boolean =>
    waiting.slice(0, -1).some((ranges) => ranges.some((range) => changes.some((change) => change.from <= range.to && change.to >= range.from)));
  const follow = (tr: Transaction): void => {
    const undoing = tr.isUserEvent('undo');
    const redoing = tr.isUserEvent('redo');
    /** 这一笔之前还有等着重做的步子，又有查到写成了、还没换成的。 */
    const stuck = waiting.length > 0 && late.some((memo) => memo.turns);
    if (undoing || redoing) {
      for (const effect of tr.effects) if (effect.is(turn) && effect.value.memo.late) effect.value.memo.late = undoing ? 'undone' : 'done';
    }
    // 人又打了字：等着的撤销不是冲着这几个字的，不再等。
    const typing = !undoing && !redoing && tr.docChanged && !tr.annotation(Adopted) && tr.annotation(Transaction.addToHistory) !== false;
    if (typing) for (const memo of late) memo.owed = 0;
    if (typing || ((undoing || redoing) && !internal.has(tr))) for (const memo of late) memo.quiet = false;
    if (redoing) waiting.pop();
    // 历史里又添了一步：能重做的都没了。
    else if (!undoing && (tr.docChanged || tr.effects.some((effect) => effect.is(turn))) && tr.annotation(Transaction.addToHistory) !== false) {
      waiting.length = 0;
      for (const memo of late) if (memo.late === 'undone') memo.late = 'gone';
    }
    // 别处的改动把等着重做的都冻没了、改没了。
    if (tr.annotation(Remote) && redoDepth(tr.state) === 0) waiting.length = 0;
    // 能重做的没有了：这一批事务都听完、补完之后再换（`turned`）。
    if (stuck && waiting.length === 0) due = true;
    // 挪位置时原样放回的占位步子：又在历史里了。
    if (!undoing && !redoing) for (const effect of tr.effects) if (effect.is(turn) && effect.value.memo.late) effect.value.memo.late = 'done';
    for (const ranges of waiting) for (const range of ranges) [range.from, range.to] = [tr.changes.mapPos(range.from, -1), tr.changes.mapPos(range.to, 1)];
    if (undoing) {
      const ranges: { from: number; to: number }[] = [];
      tr.changes.iterChangedRanges((_from, _to, from, to) => void ranges.push({ from, to }));
      waiting.push(ranges);
    }
    for (const memo of stepped) {
      if (tr.annotation(Remote)) tr.changes.iterChangedRanges((from, to) => void (memo.disturbed ||= memo.ranges.some((range) => from <= range.to && to >= range.from)));
      memo.ranges = memo.ranges.map(({ from, to }) => ({ from: tr.changes.mapPos(from, -1), to: tr.changes.mapPos(to, 1) }));
    }
  };

  /** 一笔事务里采纳的记号。 */
  const marks = (tr: Transaction): Turn[] => tr.effects.flatMap((effect) => (effect.is(turn) ? [effect.value] : []));

  /** 占的那一步放进历史：放在提交开始时（`at`）的位置，没有的放在最上面。能重做的步子照样能重做。 */
  const put = (target: PlacingTarget, memo: Memo, at: Mark | null): void => {
    memo.late = 'done';
    const mark = turn.of({ on: true, memo });
    // 提交开始后打过字的，能重做的早没了。
    if (redoDepth(target.state) === 0 || (at && at.typed.length > 0)) insert(target, at, [], [], target.state.doc.toString(), [mark], true);
    else ahead(target, mark);
    count(target);
  };

  /**
   * 历史里添一步会丢掉能重做的。先在一份影子上把它们都重做一遍记下来，添上占的那一步，照样做一遍再撤掉：正文不动，它们还在
   * 重做那一摞里，垫在下面的多了这一步。
   */
  const ahead = (target: PlacingTarget, mark: StateEffect<Turn>): void => {
    let state = target.state;
    const made: Transaction[] = [];
    const push = (tr: Transaction): void => {
      made.push(tr);
      state = tr.state;
    };
    moving = true;
    try {
      for (let tries = 0; tries < 200 && redo({ state, dispatch: push }); tries += 1);
      const redone = made.splice(0);
      state = target.state;
      push(state.update({ effects: [hold.of(false), mark], annotations: isolateHistory.of('full'), userEvent: 'input.tune' }));
      for (const one of redone) push(state.update({ changes: one.changes, selection: one.newSelection, effects: marks(one).map((value) => turn.of({ ...value, on: true })), annotations: isolateHistory.of('full'), userEvent: 'input' }));
      for (let left = redone.length; left > 0; left -= 1) undo({ state, dispatch: push });
      push(state.update({ selection: target.state.selection, effects: still(target) }));
    } finally {
      moving = false;
    }
    move(target, made);
  };

  /** 只是挪历史的一批（字最后没变）：套进去，采纳记着的那几段不跟着这一退一放挪。 */
  const move = (target: PlacingTarget, made: Transaction[]): void => {
    for (const tr of made) internal.add(tr);
    const kept = stepped.map((one) => [one, one.ranges] as const);
    target.dispatch(made);
    for (const [one, was] of kept) one.ranges = was;
  };

  /**
   * 重做那一摞刚空（{@link due}）：查到写成了、当时还有等着重做的步子没换成的，现在换。撤销过它而什么字也没退、又打了字的，历史里已经
   * 没有它，先补在最上面。正在组字时不动历史，下一批改动时再来；另一次提交正按着时等它放开。
   */
  const retry = (target: PlacingTarget): void => {
    if (!due) return;
    if (waiting.length > 0) return void (due = false);
    const view = target as { composing?: boolean; compositionStarted?: boolean };
    if (view.composing || view.compositionStarted) return;
    due = false;
    if (target.state.field(holding, false)) {
      return void deferred.push(() => {
        due = true;
        retry(target);
      });
    }
    for (const memo of [...late]) {
      if (!memo.turns) continue;
      if (memo.late === 'gone' && !memo.undone) put(target, memo, null);
      settle(target, memo);
    }
  };

  /** 先占位置的那一步重做出什么字；没有可放回的是 null。 */
  const again = (memo: Memo, now: string): string | null => (memo.turns && memo.undone ? (memo.undone.to === now ? memo.undone.from : memo.turns.forth(now)) : null);
  /** 重做完一步之后：紧接着是先占位置的（或只剩记号的，见 {@link none}）、重做了也什么都不会变的那一步，一起带回来（它原来就在刚重做的那步上面）。 */
  const idle = (target: PlacingTarget): boolean => {
    // 看历史里真的那一摞：别处的改动会让其中几步没了，`waiting` 不一定对得齐。
    const next = target.state.field(historyField).undone.at(-1);
    const memo = next?.effects.find((effect) => effect.is(turn) && (effect.value.memo.late || next.changes?.empty))?.value.memo as Memo | undefined;
    if (!memo) return false;
    const now = target.state.doc.toString();
    const want = again(memo, now);
    return want === null || want === now;
  };

  /** 两摞里什么也不会做的步子、等着的撤销。要等的占位停得住撤销，按钮照样亮着。 */
  const none = (state: EditorState): { undo: number; redo: number; owed: number } => {
    const found = { undo: 0, redo: 0, owed: 0 };
    // 平常的采纳，改的地方整个冻住了（或让别处改没了），只剩记号：按字也认不出来的，撤到它、重做到它都什么也不会变。
    const { done, undone } = state.field(historyField);
    for (const { changes, effects } of [...done, ...undone]) {
      if (!changes?.empty) continue;
      for (const effect of effects) {
        if (!effect.is(turn) || effect.value.memo.late || !effect.value.memo.turns) continue;
        const { on, memo } = effect.value;
        const now = state.doc.toString();
        if (((on ? again(memo, now) : memo.turns!.back(now)) ?? now) === now) found[on ? 'redo' : 'undo'] += 1;
      }
    }
    for (const memo of late) {
      found.owed += memo.owed;
      // 查到写成了的照样退得掉；撤过它（那时还没查到）的，重做到它什么也不会做。
      if (!memo.late || memo.late === 'gone' || (memo.turns && (memo.late === 'done' || memo.undone))) continue;
      if (memo.late === 'undone') found.redo += 1;
      else if (!memo.there?.()) found.undo += 1;
    }
    return found;
  };
  /** 能不能撤销、重做可能变了，而正文和历史没动：发一笔空的事务，听事务的就会重看。 */
  const count = (target: PlacingTarget): void => target.dispatch({ annotations: Transaction.addToHistory.of(false) });

  /** 撤销（`command`）这一下会停在要等的占位上：记下。记得再多，也不超过有东西可退的步数。 */
  const wait = (target: PlacingTarget, command: StateCommand): boolean => {
    const made: Transaction[] = [];
    // 只看会弹哪一步，不派发。
    command({ state: target.state, dispatch: (tr) => void made.push(tr) });
    const memo = made[0]?.effects.find((effect) => effect.is(turn) && effect.value.memo.there?.())?.value.memo as Memo | undefined;
    if (!memo) return false;
    memo.owed = Math.min(memo.owed + 1, undoDepth(target.state) - none(target.state).undo);
    count(target);
    return true;
  };
  /** 撤销一下（跳过什么也不做的一步接着退、了结后补做欠着的）：要停下等的照样停下。 */
  const back = (target: PlacingTarget): void => {
    if (!wait(target, undo)) undo({ state: target.state, dispatch: (next) => target.dispatch([next]) });
  };
  /** 重做一下：有撤销正等着的，取消最近的一下。 */
  const cancel = (target: PlacingTarget): boolean => {
    const memo = late.findLast((one) => one.owed > 0);
    if (!memo) return false;
    memo.owed -= 1;
    count(target);
    return true;
  };
  /**
   * 占的那一步了结了：欠着的撤销现在做。一下一下来：编辑器里挪完一下要等听改动的都听过（{@link Placing.turned} 排在微任务里），
   * 这里也排在它后面。做完才回答。
   */
  const owe = (target: PlacingTarget, memo: Memo): Promise<void> | void => {
    let left = memo.owed;
    memo.owed = 0;
    if (left <= 0) return count(target);
    return new Promise((done) => {
      const next = (): void => {
        if (left <= 0) {
          count(target);
          return done();
        }
        left -= 1;
        back(target);
        queueMicrotask(next);
      };
      next();
    });
  };

  /**
   * 套进一步，放在提交开始时（`at`）的位置，放不回去就套在最上面。`marked`：这一步带的记号；`always`：套在最上面也带。
   * 回答记号带上了的话，它在现在的字上改到哪。
   */
  const insert = (target: PlacingTarget, at: Mark | null, changes: TextChange[], own: TextChange[] | undefined, result: string | undefined, marked: StateEffect<Turn>[], always: boolean): ChangeSet | null => {
    // 放不回提交开始的位置、套在打的字上面的（两边改到一处了）不带记号，照位置退：按字认会把挤在一起的那几处都当成改过。
    const over = !always && at && at.typed.length > 0 ? [] : marked;
    // 单独一步：撤销一次退掉整次采纳。
    const onTop = (): ChangeSet | null => {
      const applied = ChangeSet.of(changes, target.state.doc.length);
      target.dispatch({ changes: applied, effects: [hold.of(false), ...over], annotations: [Adopted.of(true), isolateHistory.of('full')], userEvent: 'input.tune' });
      return over.length > 0 ? applied : null;
    };
    if (!at || at.typed.length === 0 || !own || result === undefined) return onTop();
    const adopting = ChangeSet.of(own, at.doc.length);
    // 打的字挪到采纳之后是什么样。
    let past = adopting;
    let doc = adopting.apply(at.doc);
    const later: ChangeSet[] = [];
    for (const typed of at.typed) {
      const moved = typed.map(past);
      past = past.map(typed, true);
      later.push(moved);
      doc = moved.apply(doc);
    }
    if (doc.toString() !== result) return onTop();
    const selection = target.state.selection.map(ChangeSet.of(changes, target.state.doc.length));
    let state = target.state;
    const made: Transaction[] = [];
    const push = (tr: Transaction): void => {
      made.push(tr);
      state = tr.state;
    };
    let placed = false;
    moving = true;
    try {
      // 打过几步就至少退几步：打了又删掉，字和开始时一样了，那两步还在历史里。
      for (let tries = 0; tries < 200 && (tries < at.typed.length || !state.doc.eq(at.doc)); tries += 1) if (!undo({ state, dispatch: push })) break;
      if (state.doc.eq(at.doc)) {
        placed = true;
        push(state.update({ changes: adopting, effects: marked, annotations: isolateHistory.of('full'), userEvent: 'input.tune' }));
        for (const typed of later) push(state.update({ changes: typed, annotations: isolateHistory.of('full'), userEvent: 'input' }));
        push(state.update({ selection, effects: [hold.of(false), ...still(target)] }));
      }
    } finally {
      moving = false;
    }
    // 退不回去（历史太长、裁掉了；组字的字并进了提交前那一步）：按平常的套。
    if (!placed || !state.doc.eq(doc)) return onTop();
    for (const tr of made) internal.add(tr);
    target.dispatch(made);
    // 改到的几段按现在的字认：打的字已经放在上面了。
    return ChangeSet.of(changes, target.state.doc.length - changes.reduce((by, { from, to, insert }) => by + insert.length - (to - from), 0));
  };

  /**
   * 查到写成了的那一步换成平常的采纳；换不了（有等着重做的、没有可换的）就留着按字认。占了以后什么也没做过的，能重做的和当时
   * 记下一样丢掉。
   */
  const settle = (target: PlacingTarget, memo: Memo): void => {
    const turns = memo.turns;
    if (!turns || memo.late !== 'done' || (waiting.length > 0 && !memo.quiet)) return count(target);
    let state = target.state;
    const made: Transaction[] = [];
    const push = (tr: Transaction): void => {
      made.push(tr);
      state = tr.state;
    };
    /** 它上面的几步，撤掉的先后。 */
    const above: Transaction[] = [];
    let found = false;
    /** 这次采纳改的那几段；没换成就是 null。 */
    let ranges: { from: number; to: number }[] | null = null;
    moving = true;
    try {
      for (let tries = 0; tries < 200 && !found && undo({ state, dispatch: push }); tries += 1) {
        const last = made.at(-1)!;
        found = marks(last).some((one) => one.memo === memo);
        if (!found) above.push(last);
      }
      const written = state.doc.toString();
      const before = found ? (turns.back(written) ?? written) : written;
      if (before !== written) {
        push(state.update({ changes: turns.between(written, before), annotations: Transaction.addToHistory.of(false) }));
        const applied = ChangeSet.of(turns.between(before, written), before.length);
        const changed: { from: number; to: number }[] = [];
        applied.iterChangedRanges((_from, _to, from, to) => void changed.push({ from, to }));
        ranges = changed;
        push(state.update({ changes: applied, effects: turn.of({ on: true, memo }), annotations: isolateHistory.of('full'), userEvent: 'input.tune' }));
        for (const one of above.reverse()) {
          const changes = one.changes.invert(one.startState.doc);
          ranges = ranges.map(({ from, to }) => ({ from: changes.mapPos(from, -1), to: changes.mapPos(to, 1) }));
          push(state.update({ changes, effects: marks(one).map((value) => turn.of({ ...value, on: true })), annotations: isolateHistory.of('full'), userEvent: 'input' }));
        }
        push(state.update({ selection: target.state.selection, effects: still(target) }));
      }
    } finally {
      moving = false;
    }
    if (!ranges || !state.doc.eq(target.state.doc)) return count(target);
    memo.late = null;
    memo.undone = null;
    late.splice(late.indexOf(memo), 1);
    move(target, made);
    memo.ranges = ranges;
    stepped.push(memo);
    count(target);
  };

  return {
    extension: [holding, waits.of({ undo: wait, redo: cancel, none, open: () => late.some((memo) => memo.open) }), turning, EditorState.transactionExtender.of(() => (moving ? { annotations: Adopted.of(true) } : null))],
    noticed(transactions) {
      // 撤销、重做、占位的步子就算什么也没动也要记：它们照样占着历史里的一步。
      for (const tr of transactions) if (tr.docChanged || tr.isUserEvent('undo') || tr.isUserEvent('redo') || tr.effects.some((effect) => effect.is(turn))) follow(tr);
      if (!mark) return;
      for (const tr of transactions) {
        if (!tr.docChanged || tr.annotation(Adopted)) continue;
        const depth = undoDepth(tr.state);
        const last = mark.typed.at(-1);
        if (!last || depth > mark.depth) mark.typed.push(tr.changes);
        else mark.typed[mark.typed.length - 1] = last.compose(tr.changes);
        mark.depth = depth;
      }
    },
    holding(target, on) {
      mark = null;
      // 之后打的字另起一步，不和之前的并在一起。
      target.dispatch({ effects: hold.of(on), ...(on ? { annotations: isolateHistory.of('full') } : {}) });
      if (on) mark = { doc: target.state.doc, typed: [], depth: undoDepth(target.state) };
      else drain();
    },
    keep(target, there, top = false) {
      const at = top ? null : mark;
      const memo: Memo = { ranges: [], disturbed: false, undone: null, turns: null, late: null, there: there ?? null, owed: 0, quiet: !at?.typed.length, open: true };
      late.push(memo);
      if (!top) mark = null;
      /** 另一次提交正按着时：它那一步要退回自己开始处、挪着上面打的字，动历史的等它放开。 */
      const free = (run: () => void | Promise<void>): void => {
        if (target.state.field(holding, false)) deferred.push(run);
        else void run();
      };
      const place = (): void => put(target, memo, at);
      if (top) free(place);
      else place();
      return {
        fill(turns) {
          memo.turns = turns;
          memo.there = null;
          memo.open = false;
          free(() => {
            // 撤过它又改了别的，这一步没了：补在最上面。
            if (memo.late === 'gone') put(target, memo, null);
            // 它现在记下了：停在它下面等着的撤销不是冲着它的，不算了。
            for (const below of late.slice(0, late.indexOf(memo))) below.owed = 0;
            for (const other of late) if (other !== memo) other.quiet = false;
            settle(target, memo);
            return owe(target, memo);
          });
        },
        drop() {
          if (memo.turns) return;
          memo.there = null;
          memo.open = false;
          free(() => owe(target, memo));
        },
      };
    },
    recheck(target) {
      if (late.some((memo) => memo.there)) count(target);
    },
    turned(target, transactions) {
      for (const tr of transactions) {
        const undoing = tr.isUserEvent('undo');
        if (!undoing && !tr.isUserEvent('redo')) continue;
        if (internal.has(tr)) {
          count(target);
          continue;
        }
        /** 这一步没什么可做的：这一下接着退（重做）下一步。 */
        const pass = (): void => void (undoing ? back(target) : redo({ state: target.state, dispatch: (next) => target.dispatch([next]) }));
        for (const effect of tr.effects) {
          if (!effect.is(turn)) continue;
          const { memo } = effect.value;
          const turns = memo.turns;
          if (memo.late) {
            const was = target.state.doc.toString();
            let want = turns && (undoing ? turns.back(was) : again(memo, was));
            // 要改的地方挤着还等着重做的步子：按字改了它们就对不上了，这一下不动采纳的字。
            if (turns && undoing && want !== null && want !== was && touches(turns.between(was, want))) want = null;
            // 重做只放回上一次撤销实际退掉的。
            memo.undone = !undoing || want === null || want === was ? null : { from: was, to: want };
            if (turns && want !== null && want !== was) target.dispatch({ changes: turns.between(was, want), annotations: Transaction.addToHistory.of(false) });
            else pass();
            count(target);
            continue;
          }
          if (!turns) continue;
          if (undoing && (!memo.disturbed || !barely(tr))) memo.undone = null;
          else if (undoing || memo.undone) {
            const was = tr.startState.doc.toString();
            const now = target.state.doc.toString();
            const { undone } = memo;
            let want: string | null;
            if (undoing) {
              // 正文不是采纳后的样子：会删掉、插进换行的补回原样；只动标点的照撤销键本来动的走，和打字一样。
              want = turns.back(was) ?? (breaks(tr) ? was : null);
              if (want !== null && want !== now && touches(turns.between(now, want))) want = null;
              memo.undone = want === null || (want === was && tr.changes.empty) ? null : { from: was, to: want };
            } else if (undone!.to === was) want = undone!.from;
            // 中间又有别处的改动：上次什么也没退的照样不动，退过的按字认，认不出照位置的。
            else want = undone!.from === undone!.to ? was : turns.forth(was);
            // 不另记一步：撤销、重做到的就是这一步。
            if (want !== null && want !== now) {
              // 先原样收回这一次撤销、重做动的地方，再套要改的：只按两份文字的差来改，删掉的可能是一样的另一处，历史里记的位置就歪了。
              const changes =
                now === tr.newDoc.toString()
                  ? tr.changes.invert(tr.startState.doc).compose(ChangeSet.of(turns.between(was, want), was.length))
                  : turns.between(now, want);
              target.dispatch({ changes, annotations: Transaction.addToHistory.of(false) });
              continue;
            }
          }
          // 只剩记号的（见 `none`），按字认也没有可动的。
          if (tr.changes.empty) {
            pass();
            count(target);
          }
        }
        while (!undoing && idle(target)) {
          const went = redo({
            state: target.state,
            dispatch(next) {
              internal.add(next);
              target.dispatch([next]);
            },
          });
          if (!went) break;
        }
      }
      retry(target);
    },
    due: () => due,
    step(target, changes, own, result, turns) {
      const at = mark;
      mark = null;
      const memo: Memo = { ranges: [], disturbed: false, undone: null, turns: turns ?? null, late: null, there: null, owed: 0, quiet: false, open: false };
      // 又记下一步：等着的撤销不是冲着它的。
      for (const one of late) [one.owed, one.quiet] = [0, false];
      const applied = insert(target, at, changes, own, result, turns ? [turn.of({ on: true, memo })] : [], false);
      if (!applied) return;
      applied.iterChangedRanges((_from, _to, from, to) => void memo.ranges.push({ from, to }));
      stepped.push(memo);
    },
  };
}
