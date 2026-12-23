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
 * 撤销历史按位置记，别处改写了采纳的字，按位置就退不回采纳前。所以这一步另带一个记号（按位置改没了也留在历史里），撤销它时：
 * 1. 别处没碰过它改的那几处：按位置退，和打的字一样。
 * 2. 碰过，但每一处都还是采纳留下的样子（改走又改回来，或只是旁边打的字被改、连带冻住了）：按字整次退回采纳前（{@link TextTurns}）。
 * 3. 碰过，有的已经不是了：按位置退没冻住的，冻住的不动。
 * 重做放回的正是撤销退掉的。按字改的不归历史里任何一步：会碰到还等着重做的、人打的字时（改了它们就对不上），也按位置走；按字补回的
 * 那几处，历史里没有位置了，和别处写过的一样冻住，免得等着重做的采纳按位置拼在旁边（它们自己能按字放回）。
 *
 * 一个字也不会变的一步（冻住了、改没了的采纳，打了又删掉的字）：这一下接着退更早的，按钮不为它亮。按钮和按键问的是同一个
 * 判断（{@link outcome}），历史是唯一的一份账：还等着重做的有哪些、各在哪，都从它现读（{@link popping}）。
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
import { ChangeSet, EditorState, StateEffect, Transaction, type ChangeDesc, type Extension, type StateCommand, type Text, type TransactionSpec } from '@codemirror/state';
import type { TextChange, TextRange, TextTurns } from '@openartifactsai/runtime';
import { Adopted, Remote, hold, holding, waits } from './changes.ts';
import { Frozen, invertedEffects, isolateHistory, popping, redo, redoDepth, undo, undoDepth } from './history.ts';

interface Memo {
  /** 这次采纳改的那几段现在在哪；动过没有：别处改到、连带冻住了，或它等着重做时位置让别的采纳按字改过。 */
  ranges: { from: number; to: number }[];
  disturbed: boolean;
  /** 它一共改了哪几种几处（{@link sites}）：撤销时按位置动得到的少于这些，就是有的冻住了、位置丢了。 */
  sites: string;
  /** 上一次撤销前、撤销后的字。`words`：重做得按字放回（那次按字退的，或它的位置后来让别的采纳按字改过）；不然照位置就对。 */
  undone: { from: Text; to: Text; words: boolean } | null;
  /** 按字认这一步该得到什么；先占位置的，查到写成了才有。 */
  turns: TextTurns | null;
  /** 按字在这份正文上撤销（重做）该动哪几处；该按位置走的是 null。同一份正文只认一次。 */
  read: { doc: Text; undoing: boolean; changes: ChangeSet | null } | null;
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

/** 历史里的一步：撤销（重做）它按位置动哪几处，带着什么记号。撤销、重做的事务也是这个样子。 */
type Step = Pick<Transaction, 'changes' | 'effects'>;
/** 一步里采纳的记号。 */
const marks = ({ effects }: Step): Turn[] => effects.flatMap((effect) => (effect.is(turn) ? [effect.value] : []));

/** 套上去正文变不变：换成一样的字不算变。 */
const alters = (doc: Text, changes: ChangeSet): boolean => !changes.empty && (changes.newLength !== changes.length || !changes.apply(doc).eq(doc));

/** 按字要动的地方，碰到还等着重做的哪几步。它们各自的位置是重做到那一步时的，换回现在的再比。 */
const touched = (state: EditorState, changes: ChangeSet): Step[] => {
  const out: Step[] = [];
  const back: ChangeDesc[] = [];
  let { doc } = state;
  for (const step of popping(state, false)) {
    if (!alters(doc, step.changes)) continue;
    let hit = false;
    step.changes.iterChangedRanges((from, to) => {
      const [start, end] = back.reduceRight(([low, high], one) => [one.mapPos(low, -1), one.mapPos(high, 1)], [from, to]);
      hit ||= Boolean(changes.touchesRange(start!, end!));
    });
    if (hit) out.push(step);
    back.push(step.changes.invertedDesc);
    doc = step.changes.apply(doc);
  }
  return out;
};
/** 那几步里有打的字：按字改了，它们就对不上了。采纳不怕，它自己能按字放回。 */
const jams = (steps: Step[]): boolean => steps.some((step) => !marks(step).some(({ memo }) => memo.turns));

/**
 * `doc` 上按位置已经动了 `made`，要的是 `want`：还得补哪几处。按位置动过的那几处里已经对了的不碰：收回来再套一遍，历史里记着
 * 的它们的位置就歪了。另补的几处历史里没有位置了，和冻住一样（{@link Frozen}）：等着重做的采纳要放回也只能按字，不拼在旁边。
 */
const missing = (doc: Text, made: ChangeSet, want: Text, between: TextTurns['between']): TransactionSpec => {
  let right: (TextRange & { insert: Text })[] = [];
  const wrong: typeof right = [];
  made.iterChanges((from, to, _from, _to, insert) => void right.push({ from, to, insert }));
  for (;;) {
    const kept = ChangeSet.of(right, doc.length);
    const now = kept.apply(doc);
    const left = ChangeSet.of(between(now.toString(), want.toString()), now.length);
    const fits = ({ from, to }: TextRange): boolean => !left.touchesRange(kept.mapPos(from, -1), kept.mapPos(to, 1));
    if (right.every(fits)) {
      const off = ChangeSet.of(wrong, doc.length).map(kept);
      const frozen: TextRange[] = [];
      left.iterChangedRanges((start, end) => {
        const from = off.mapPos(start, 1);
        frozen.push({ from, to: Math.max(from, off.mapPos(end, -1)) });
      });
      return { changes: off.invert(now).compose(left), annotations: [Transaction.addToHistory.of(false), Frozen.of(frozen)] };
    }
    wrong.push(...right.filter((one) => !fits(one)));
    right = right.filter(fits);
  }
};

/** 撤销这一步动几处，其中几处要删掉写进去的字。 */
const sites = (changes: ChangeDesc): string => {
  let [all, cut] = [0, 0];
  changes.iterChangedRanges((from, to) => void ([all, cut] = [all + 1, cut + Number(to > from)]));
  return `${all}/${cut}`;
};
/** 按字撤销（重做）这次采纳该动哪几处；该按位置走的（认不出，或按位置处处动得到）是 null。 */
const byWords = (state: EditorState, step: Step, memo: Memo, undoing: boolean): ChangeSet | null => {
  const { turns, undone } = memo;
  if (!turns || (undoing ? !memo.late && !memo.disturbed : !undone?.words)) return null;
  const { doc } = state;
  if (memo.read?.doc !== doc || memo.read.undoing !== undoing) {
    const was = doc.toString();
    const want = undoing ? turns.back(was) : undone!.to.eq(doc) ? undone!.from.toString() : turns.forth(was);
    // 撤销时按位置还处处动得到，就照位置走：正文里另有一样的一份时，按字可能认到那一份上；等着重做时别处删掉的，也不又带回来。
    const right = want === null || (undoing ? sites(step.changes) === memo.sites : step.changes.apply(doc).toString() === want);
    memo.read = { doc, undoing, changes: right ? null : ChangeSet.of(turns.between(was, want), was.length) };
  }
  const { changes } = memo.read;
  if (!changes || !undoing) return changes;
  // 按位置退错了地方、要收回来的那几处（正文里另有一样的一份），碰到等着重做的字也一样。
  const [off, want]: [TextChange[], Text] = [[], changes.apply(doc)];
  step.changes.iterChanges((from, to, _from, _to, insert) => {
    if (!want.slice(changes.mapPos(from, -1), changes.mapPos(to, 1)).eq(insert)) off.push({ from, to, insert: insert.toString() });
  });
  return jams([...touched(state, changes), ...touched(state, ChangeSet.of(off, doc.length))]) ? null : changes;
};
/** `state` 上撤销（重做）`step` 这一步，正文一共该动哪几处。按钮和按键都问它。 */
const outcome = (state: EditorState, step: Step, undoing: boolean): ChangeSet => marks(step).map(({ memo }) => byWords(state, step, memo, undoing)).find(Boolean) ?? step.changes;
/** 按到 `step` 这一步有没有用：正文会变，或停在要等的占位上。 */
const moves = (state: EditorState, step: Step, undoing: boolean): boolean => (undoing && marks(step).some(({ memo }) => memo.there?.())) || alters(state.doc, outcome(state, step, undoing));
/** 按一下有没有用：从最上面往下问，问到有用的一步就停。 */
const lit = (state: EditorState, undoing: boolean): boolean => {
  for (const step of popping(state, undoing)) if (moves(state, step, undoing)) return true;
  return false;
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
  const follow = (tr: Transaction): void => {
    const undoing = tr.isUserEvent('undo');
    const redoing = tr.isUserEvent('redo');
    // 人又打了字：等着的撤销不是冲着这几个字的，不再等。
    const typing = !undoing && !redoing && tr.docChanged && !tr.annotation(Adopted) && tr.annotation(Transaction.addToHistory) !== false;
    if (typing) for (const memo of late) memo.owed = 0;
    if (typing || ((undoing || redoing) && !internal.has(tr))) for (const memo of late) memo.quiet = false;
    // 历史里又添了一步：能重做的都没了。
    if (!undoing && !redoing && (tr.docChanged || marks(tr).length > 0) && tr.annotation(Transaction.addToHistory) !== false) {
      for (const memo of late) if (memo.late === 'undone') memo.late = 'gone';
    }
    // 撤掉、重做了占位的那一步；或者挪位置时原样放回：又在历史里了。
    for (const { memo } of marks(tr)) if (memo.late) memo.late = undoing ? 'undone' : 'done';
    // 能重做的刚没有了，又有查到写成了、还没换成的：这一批事务都听完、补完之后再换（`turned`）。
    if (redoDepth(tr.startState) > 0 && redoDepth(tr.state) === 0 && late.some((memo) => memo.turns)) due = true;
    const remote = Boolean(tr.annotation(Remote));
    const frozen = tr.annotation(Frozen) ?? [];
    for (const memo of stepped) {
      const near = (from: number, to: number): void => void (memo.disturbed ||= remote && memo.ranges.some((range) => from <= range.to && to >= range.from));
      tr.changes.iterChangedRanges(near);
      for (const { from, to } of frozen) near(from, to);
      memo.ranges = memo.ranges.map(({ from, to }) => ({ from: tr.changes.mapPos(from, -1), to: tr.changes.mapPos(to, 1) }));
    }
  };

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
    if (redoDepth(target.state) > 0) return void (due = false);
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

  /** 能不能撤销、重做可能变了，而正文和历史没动：发一笔空的事务，听事务的就会重看。 */
  const count = (target: PlacingTarget): void => target.dispatch({ annotations: Transaction.addToHistory.of(false) });

  /** 撤销（`command`）这一下会停在要等的占位上：记下。记得再多，也不超过有东西可退的步数（只在这时数全）。 */
  const wait = (target: PlacingTarget, command: StateCommand): boolean => {
    const { state } = target;
    const made: Transaction[] = [];
    // 只看会弹哪一步，不派发。
    command({ state, dispatch: (tr) => void made.push(tr) });
    const memo = made.flatMap(marks).find((one) => one.memo.there?.())?.memo;
    if (!memo) return false;
    memo.owed = Math.min(memo.owed + 1, [...popping(state, true)].filter((step) => !step.changes.empty || marks(step).some((one) => one.memo.turns || one.memo.there?.())).length);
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
    if (!turns || memo.late !== 'done' || (redoDepth(target.state) > 0 && !memo.quiet)) return count(target);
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
        memo.sites = sites(applied.invertedDesc);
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
    memo.turns = turns.whole ?? turns;
    late.splice(late.indexOf(memo), 1);
    move(target, made);
    memo.ranges = ranges;
    stepped.push(memo);
    count(target);
  };

  return {
    extension: [holding, waits.of({ undo: wait, redo: cancel, can: (state) => ({ undo: lit(state, true), redo: late.some((memo) => memo.owed > 0) || lit(state, false) }), open: () => late.some((memo) => memo.open) }), turning, EditorState.transactionExtender.of(() => (moving ? { annotations: Adopted.of(true) } : null))],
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
      const memo: Memo = { ranges: [], disturbed: false, sites: '', undone: null, turns: null, read: null, late: null, there: there ?? null, owed: 0, quiet: !at?.typed.length, open: true };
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
        const { doc } = tr.startState;
        // 正文这中间又变过的，按位置的留着。
        const all = target.state.doc === tr.newDoc ? outcome(tr.startState, tr, undoing) : tr.changes;
        const words = all !== tr.changes && marks(tr)[0]!.memo.turns;
        for (const { memo } of marks(tr)) [memo.undone, memo.read] = [undoing && alters(doc, all) ? { from: doc, to: all.apply(doc), words: Boolean(words) } : null, null];
        if (words) {
          for (const step of touched(tr.startState, all)) for (const { memo } of marks(step)) if (memo.undone) memo.disturbed = memo.undone.words = true;
          // 不另记一步：撤销、重做到的就是这一步。
          target.dispatch(missing(doc, tr.changes, all.apply(doc), words.between));
        }
        const again = (): void => void redo({ state: target.state, dispatch: (next) => (internal.add(next), target.dispatch([next])) });
        if (alters(doc, all)) {
          // 重做完一步，紧接着是什么也不会变的（占的位置、冻住了的采纳），一起带回来：它原来就在刚重做的那步上面。
          for (let next; !undoing && (next = popping(target.state, false).next().value) && !moves(target.state, next, false); ) again();
        } else if (undoing) back(target);
        else redo({ state: target.state, dispatch: (next) => target.dispatch([next]) });
        if (marks(tr).length > 0) count(target);
      }
      retry(target);
    },
    due: () => due,
    step(target, changes, own, result, turns) {
      const at = mark;
      mark = null;
      const memo: Memo = { ranges: [], disturbed: false, sites: '', undone: null, turns: turns ?? null, read: null, late: null, there: null, owed: 0, quiet: false, open: false };
      // 又记下一步：等着的撤销不是冲着它的。
      for (const one of late) [one.owed, one.quiet] = [0, false];
      const applied = insert(target, at, changes, own, result, turns ? [turn.of({ on: true, memo })] : [], false);
      if (!applied) return;
      applied.iterChangedRanges((_from, _to, from, to) => void memo.ranges.push({ from, to }));
      memo.sites = sites(applied.invertedDesc);
      stepped.push(memo);
    },
  };
}
