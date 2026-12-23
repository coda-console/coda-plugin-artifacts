// 已修改（Coda Artifacts）：新增文件。见 vendor/open-artifacts/CHANGES.md。
/**
 * 正文的改动从哪来、怎么退。不碰页面，随机测试直接用。
 * 别处来的改动（{@link Remote}）不进撤销，撤销只退自己打的。
 */
import { isolateHistory, redo, redoDepth, undo, undoDepth } from '@codemirror/commands';
import { Annotation, Facet, StateEffect, StateField, Transaction, type ChangeSet, type EditorState, type StateCommand, type Text, type TransactionSpec } from '@codemirror/state';
import type { TextActor, TextChange, TextHunk, TextRange, TextTools } from '@openartifactsai/runtime';

/** 标在别处来的改动的事务上。 */
export const Remote = Annotation.define<{ actor: TextActor | null; /** 人自己那次还没查清的采纳的内容。 */ own?: boolean }>();
/**
 * 标在已经写进文件、当作人的一步套进来的改动上（采纳面板）：进撤销，不算新打的字。撤销会退掉它，所以它写进来的字在 {@link typed}
 * 里和人打的一样算：别处后来写的、挨着它的字套进来时同样要让开。
 */
export const Adopted = Annotation.define<boolean>();

const joined = (ranges: readonly TextRange[]): TextRange[] => {
  const out: TextRange[] = [];
  for (const range of [...ranges].sort((a, b) => a.from - b.from)) {
    const last = out.at(-1);
    if (last && range.from <= last.to) last.to = Math.max(last.to, range.to);
    else if (range.to > range.from) out.push({ ...range });
  }
  return out;
};

/**
 * 换掉过原字的段（选中重打、删了接着打、采纳换进来的、撤销和重做换回来的）。撤销它们要把原字放回来，原样换一遍
 * （见 {@link voiding}）挪不掉「放回」，只会拼出新旧两截，所以这些段不作废。
 *
 * 「原字」指这一步撤销之前就有的字：同一步里自己刚打的又换掉（输入法上屏、退格改错字）不算。是不是同一步照撤销历史的：
 * 这一笔之后能撤的步数没变，就是并进了上一步。
 */
export const replaced = StateField.define<{ ranges: readonly TextRange[]; step: readonly TextRange[]; cuts: readonly number[] }>({
  create: () => ({ ranges: [], step: [], cuts: [] }),
  update(value, tr) {
    if (!tr.docChanged) return value;
    const follow = ({ from, to }: TextRange): TextRange => ({ from: tr.changes.mapPos(from, 1), to: tr.changes.mapPos(to, -1) });
    const kept = value.ranges.map(follow);
    if (tr.annotation(Remote)) return { ranges: joined(kept), step: joined(value.step.map(follow)), cuts: value.cuts.map((at) => tr.changes.mapPos(at)) };
    const history = tr.isUserEvent('undo') || tr.isUserEvent('redo');
    const same = !history && undoDepth(tr.state) === undoDepth(tr.startState);
    const [step, cuts] = same ? [value.step, value.cuts] : [[], []];
    const added: TextRange[] = [];
    const cut: number[] = [];
    tr.changes.iterChanges((fromA, toA, from, to) => {
      // 换掉的字是不是原来就有的；改在换进去的段里面的，和它算一处。
      const original = toA > fromA && (!step.some((range) => range.from <= fromA && toA <= range.to) || value.ranges.some((range) => range.from < toA && fromA < range.to));
      if (to === from) {
        if (original) cut.push(from);
      } else {
        added.push({ from, to });
        if (original || cuts.includes(fromA)) kept.push({ from, to });
      }
    });
    if (history) return { ranges: joined(kept), step: [], cuts: [] };
    return { ranges: joined(kept), step: joined([...step.map(follow), ...added]), cuts: [...cuts.map((at) => tr.changes.mapPos(at, -1)), ...cut] };
  },
});

/** 正文里人自己打的那些段（打开以来），按先后，挨着的接成一段。 */
export const typed = StateField.define<readonly TextRange[]>({
  create: () => [],
  provide: () => replaced,
  update(value, tr) {
    if (!tr.docChanged) return value;
    const added: TextRange[] = [];
    tr.changes.iterChanges((_fromA, _toA, from, to) => void (to > from && added.push({ from, to })));
    const kept = value.map(({ from, to }) => ({ from: tr.changes.mapPos(from, 1), to: tr.changes.mapPos(to, -1) }));
    if (!tr.annotation(Remote)) return joined([...kept, ...added]);
    // 别处插在人那一段中间的字不是人打的：从那里分成两段。
    return joined(kept).flatMap((range) => {
      const parts: TextRange[] = [];
      let at = range.from;
      for (const { from, to } of added) {
        if (to <= at || from >= range.to) continue;
        if (from > at) parts.push({ from: at, to: from });
        at = to;
      }
      if (at < range.to) parts.push({ from: at, to: range.to });
      return parts;
    });
  },
});

const LOW = /[\udc00-\udfff]/;
/** 最多挪这么远：再远的相同，多半只是凑巧。 */
const REACH = 2000;

/** 只插入或只删除的一处挪 `by` 个字；挪了结果就不一样的，回答 null。 */
function slid({ from, to, insert }: TextChange, by: number, doc: Text): TextChange | null {
  const next = { from: from + by, to: to + by };
  if ([next.from, next.to].some((at) => LOW.test(doc.sliceString(at, at + 1)))) return null;
  const [start, end] = by > 0 ? [from, next.from] : [next.from, from];
  const passed = doc.sliceString(start, end);
  if (insert === '') return passed === doc.sliceString(start + to - from, end + to - from) ? { ...next, insert } : null;
  const whole = by > 0 ? insert + passed : passed + insert;
  if (!(by > 0 ? whole.startsWith(passed) : whole.endsWith(passed))) return null;
  return { ...next, insert: by > 0 ? whole.slice(by) : whole.slice(0, insert.length) };
}

const PAIRS = ['⟦⟧', '（）', '()', '【】', '[]', '《》', '«»', '‹›', '「」', '『』', '{}', '“”', '‘’'];
/** 有几个括号在这一截里找不到另一半。 */
function unpaired(text: string): number {
  let count = 0;
  for (const [open, close] of PAIRS) {
    let depth = 0;
    for (const char of text) {
      if (char === open) depth += 1;
      else if (char === close && depth > 0) depth -= 1;
      else if (char === close) count += 1;
    }
    count += depth;
  }
  return count;
}

/**
 * 按字比出来的插法、删法可能把成对的括号劈开（「⟦a5⟧」插在前面，比成在「⟦」后面插「a5⟧⟦」）。结果一样的几个位置里挑括号
 * 成对的：不然撤销照位置删掉周围的字，剩下的是半截。
 */
function whole(doc: Text, change: TextChange, low: number, high: number): TextChange {
  const { from, to, insert } = change;
  if ((from === to) === (insert === '')) {
    // 换掉一段时，缺的那半个括号常被当作没变的字留在旁边：紧挨着的正是它，就一起换（结果一样）。
    const [before, after] = [doc.sliceString(Math.max(low, from - 1), from), doc.sliceString(to, Math.min(high, to + 1))];
    if (after !== '' && unpaired(insert + after) < unpaired(insert)) return { from, to: to + 1, insert: insert + after };
    if (before !== '' && unpaired(before + insert) < unpaired(insert)) return { from: from - 1, to, insert: before + insert };
    return change;
  }
  const chunk = (one: TextChange): string => (one.insert === '' ? doc.sliceString(one.from, one.to) : one.insert);
  let best = { change, left: unpaired(chunk(change)) };
  for (const way of [-1, 1]) {
    for (let by = way; best.left > 0 && Math.abs(by) <= chunk(change).length && from + by >= low && to + by <= high; by += way) {
      const moved = slid(change, by, doc);
      // 挪不动了（下一个字不一样），再远的也挪不到。
      if (!moved) {
        if (!LOW.test(doc.sliceString(from + by, from + by + 1))) break;
        continue;
      }
      const left = unpaired(chunk(moved));
      if (left < best.left) best = { change: moved, left };
    }
  }
  return best.change;
}

/**
 * 只插入、只删除的一处，两头有相同的字时，往旁边挪几个字结果也一样。挪到不切开人自己打的那段的地方：
 * 不然人撤销时退掉的是段首段尾那几个相同的字（比如段前的空行），别人的字就粘到旁边那行上。
 */
function clearOf(own: readonly TextRange[], doc: Text, change: TextChange, low: number, high: number): TextChange {
  const { from, to, insert } = change;
  if ((from === to) === (insert === '')) return change;
  // 切开了哪几段：插在一段中间，或只删掉一段的一部分。
  const cut = (by: number): TextRange[] => own.filter((range) => (from === to ? range.from < from + by && from + by < range.to : range.from < to + by && from + by < range.to && (range.from < from + by || to + by < range.to)));
  const now = cut(0);
  let best = { change, cut: now.length };
  // 这一处的一头对上人那段的一头，近的先试。
  const steps = now.flatMap((range) => [range.from - from, range.to - from, range.from - to, range.to - to]).filter((by) => by !== 0 && Math.abs(by) <= REACH && from + by >= low && to + by <= high);
  for (const by of steps.sort((a, b) => Math.abs(a) - Math.abs(b))) {
    const left = cut(by).length;
    const moved = left < best.cut ? slid(change, by, doc) : null;
    if (moved) best = { change: moved, cut: left };
  }
  return best.change;
}

/** 这一处是整行插在行与行之间的：哪一行的字也没写到。 */
const between = (doc: Text, { from, to, insert }: TextChange): boolean =>
  from === to && ((insert.endsWith('\n') && (from === 0 || doc.sliceString(from - 1, from) === '\n')) || (insert.startsWith('\n') && (from === doc.length || doc.sliceString(from, from + 1) === '\n')));

/** 别处这一处写到了哪几行。整行插进来的，按字比时可能落在一行中间：结果一样的位置里有在行与行之间的就算那里。 */
function touched(doc: Text, change: TextChange): TextRange {
  let { from, to } = change;
  if (from === to && change.insert.includes('\n')) {
    for (let by = -change.insert.length; by <= change.insert.length; by += 1) {
      const moved = from + by < 0 || to + by > doc.length ? null : by === 0 ? change : slid(change, by, doc);
      if (moved && between(doc, moved)) return { from: moved.from, to: moved.from };
    }
  }
  // 换掉的那头是换行、换进来的那头也是：那一行没写到。
  if (to > from && change.insert.endsWith('\n') && doc.sliceString(to - 1, to) === '\n') to -= 1;
  if (to > from && change.insert.startsWith('\n') && doc.sliceString(from, from + 1) === '\n') from += 1;
  return { from: doc.lineAt(from).from, to: doc.lineAt(to).to };
}

/**
 * 别处往人打的段里写了字（改换几个、插在中间；紧挨着头尾的不算）：写到的那几行里人打的部分，连它两头人打的换行。
 * 只删字的不算。
 */
function written(own: readonly TextRange[], doc: Text, changes: readonly TextChange[]): TextRange[] {
  const out: TextRange[] = [];
  for (const change of changes) {
    if (change.insert === '') continue;
    const inside = own.filter((range) => {
      let { from, to } = range;
      // 头尾按字算，不算两头的换行：紧挨着那句话插字不算写进去。
      while (from < to && doc.sliceString(from, from + 1) === '\n') from += 1;
      while (to > from && doc.sliceString(to - 1, to) === '\n') to -= 1;
      return change.from === change.to ? from < change.from && change.from < to : change.from < range.to && change.to > range.from;
    });
    if (inside.length === 0) continue;
    const lines = touched(doc, change);
    for (const range of inside) {
      let [from, to] = [Math.max(lines.from, range.from), Math.min(lines.to, range.to)];
      while (from > range.from && doc.sliceString(from - 1, from) === '\n') from -= 1;
      while (to < range.to && doc.sliceString(to, to + 1) === '\n') to += 1;
      if (to > from) out.push({ from, to });
    }
  }
  return joined(out);
}

/** 标在“原样换一遍”那一笔上：字和位置都没变，跟着正文挪东西的不理它。 */
export const Voiding = Annotation.define<boolean>();

/**
 * 把这几段逐字换成原样的字（不进撤销，算别处的）：撤销历史里撤掉它们的部分就此作废，各个位置一个不挪
 * （整段一次换掉的话，历史里落在中间的插入会被挤到两头）。
 */
function voiding(state: EditorState, ranges: readonly TextRange[], actor: TextActor): TransactionSpec {
  const changes: TextChange[] = [];
  for (const { from, to } of ranges) {
    let at = from;
    for (const char of state.doc.sliceString(from, to)) changes.push({ from: at, to: (at += char.length), insert: char });
  }
  return { changes, selection: state.selection, annotations: [Voiding.of(true), Remote.of({ actor }), Transaction.addToHistory.of(false), isolateHistory.of('full')] };
}

/** `ranges` 里去掉 `holes`。 */
const without = (ranges: readonly TextRange[], holes: readonly TextRange[]): TextRange[] =>
  ranges.flatMap((range) => {
    const parts: TextRange[] = [];
    let at = range.from;
    for (const hole of joined(holes)) {
      if (hole.to <= at || hole.from >= range.to) continue;
      if (hole.from > at) parts.push({ from: at, to: hole.from });
      at = hole.to;
    }
    if (at < range.to) parts.push({ from: at, to: range.to });
    return parts;
  });

/** 套上别处来的改动（按先后、不重叠）。回答要先后派发的几笔。 */
export function arriving(state: EditorState, incoming: readonly TextChange[], actor: TextActor): TransactionSpec[] {
  const own = state.field(typed);
  const placed: TextChange[] = [];
  incoming.forEach((change, index) => {
    const low = placed.at(-1)?.to ?? 0;
    const high = incoming[index + 1]?.from ?? state.doc.length;
    placed.push(clearOf(own, state.doc, whole(state.doc, change, low, high), low, high));
  });
  // 还没查清的采纳这时到的、记着是人写的，当作它自己的内容：人自己点的采纳不作废人打的字。不带身份的（重读现状拿到的）
  // 分不出是谁写的，按别处的算：宁可少撤，不从别处写过的地方抽字。
  const mine = actor === 'person' && (state.facet(waits)?.open() ?? false);
  const spoiled = mine ? [] : without(written(own, state.doc, placed), state.field(replaced).ranges);
  return [...(spoiled.length > 0 ? [voiding(state, spoiled, actor)] : []), { changes: placed, annotations: [Remote.of({ actor, own: mine }), Transaction.addToHistory.of(false)] }];
}
/** 冲突处留下选中的那份：是人的一次改动。 */
export const keeping = (from: number, to: number, insert: string): TransactionSpec => ({ changes: { from, to, insert }, userEvent: 'input.resolve' });

/** 采纳的提交开始（`true`）和结束。 */
export const hold = StateEffect.define<boolean>();
export const holding = StateField.define<boolean>({
  create: () => false,
  update: (value, tr) => tr.effects.reduce((now, effect) => (effect.is(hold) ? effect.value : now), value),
});
/** 提交还没回来：撤销、重做这时不响应。 */
export const isPlacing = (state: EditorState): boolean => state.field(holding, false) ?? false;

type Target = Parameters<StateCommand>[0];
/** 撤销历史里写没写成还没记下的占位（placing.ts 给）：撤销、重做先经它看一眼。 */
export interface Waits {
  /** `command` 这一下会停在一个要等的占位上：记下这一下，回答 true（历史不动）。 */
  undo(target: Target, command: StateCommand): boolean;
  /** 有撤销正等着：取消一下，回答 true。 */
  redo(target: Target): boolean;
  /** 有还没查清的采纳：它写进去的字可能正当别处的改动套进来。 */
  open(): boolean;
  /** 两摞里什么也不会做的步子各几个（按钮不为它们亮着），正等着的撤销几下（有就能按重做取消）。 */
  none(): { undo: number; redo: number; owed: number };
}
export const waits = Facet.define<Waits, Waits | null>({ combine: (values) => values[0] ?? null });

/** 人自己的步骤：能不能退、能不能重做。别处来的改动不在里面。提交还没回来时两个键都不响应。 */
export const steps = {
  state({ state }: { state: EditorState }): { undo: boolean; redo: boolean } {
    if (isPlacing(state)) return { undo: false, redo: false };
    const none = state.facet(waits)?.none() ?? { undo: 0, redo: 0, owed: 0 };
    return { undo: undoDepth(state) > none.undo, redo: redoDepth(state) > none.redo || none.owed > 0 };
  },
  undo: (target: Target): boolean => !isPlacing(target.state) && (target.state.facet(waits)?.undo(target, undo) || undo(target)),
  redo: (target: Target): boolean => !isPlacing(target.state) && (target.state.facet(waits)?.redo(target) || redo(target)),
};

/** 能不能撤销、重做变了就说一声：每一批事务之后叫一次（不只改了字的：提交开始和结束、占位、等着的撤销都变它）。 */
export function stepsWatcher(read: () => { undo: boolean; redo: boolean }, tell: () => void): () => void {
  let told = { undo: false, redo: false };
  return () => {
    const next = read();
    if (next.undo === told.undo && next.redo === told.redo) return;
    told = next;
    tell();
  };
}

/** 一处换掉的字比这长时（全选粘贴、整份重写），再细比一遍换了哪几处：批注才跟得到对的话上。 */
const COARSE = 200;

/** 这次改了哪几处。 */
export function hunksOf(changes: ChangeSet, before: Text, after: Text, tools: Pick<TextTools, 'hunks'>): TextHunk[] {
  const out: TextHunk[] = [];
  changes.iterChanges((fromA, toA, fromB, toB) => {
    if (toA - fromA <= COARSE || toB === fromB) out.push({ oldStart: fromA, oldEnd: toA, newStart: fromB, newEnd: toB });
    else for (const hunk of tools.hunks(before.sliceString(fromA, toA), after.sliceString(fromB, toB))) out.push({ oldStart: fromA + hunk.oldStart, oldEnd: fromA + hunk.oldEnd, newStart: fromB + hunk.newStart, newEnd: fromB + hunk.newEnd });
  });
  return out;
}
