// 已修改（Coda Artifacts）：新增文件。见 vendor/open-artifacts/CHANGES.md。
/**
 * 正文的改动从哪来、怎么退。不碰页面，随机测试直接用。
 * 别处来的改动（{@link Remote}）不进撤销，撤销只退自己打的。
 */
import { Annotation, Facet, StateEffect, StateField, Transaction, type ChangeSet, type EditorState, type StateCommand, type Text, type TransactionSpec } from '@codemirror/state';
import type { TextActor, TextChange, TextHunk, TextRange, TextTools } from '@openartifactsai/runtime';
import { Frozen, redo, redoDepth, undo, undoDepth, without } from './history.ts';

/** 标在别处来的改动的事务上。 */
export const Remote = Annotation.define<{ actor: TextActor }>();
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

/** 正文里人自己打的那些段（打开以来），按先后，挨着的接成一段。冻住了的不在里面。 */
export const typed = StateField.define<readonly TextRange[]>({
  create: () => [],
  update(value, tr) {
    if (!tr.docChanged) return value;
    const added: TextRange[] = [];
    tr.changes.iterChanges((_fromA, _toA, from, to) => void (to > from && added.push({ from, to })));
    const frozen = tr.annotation(Frozen) ?? [];
    const kept = value.flatMap((range) => without(range, frozen)).map(({ from, to }) => ({ from: tr.changes.mapPos(from, 1), to: tr.changes.mapPos(to, -1) }));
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

/** 哪一头落在一个表情的两半中间。 */
const splits = (doc: Text, { from, to }: TextRange): boolean => [from, to].some((at) => LOW.test(doc.sliceString(at, at + 1)));

/** 只插入或只删除的一处挪 `by` 个字；挪了结果就不一样的，回答 null。 */
function slid({ from, to, insert }: TextChange, by: number, doc: Text): TextChange | null {
  const next = { from: from + by, to: to + by };
  if (splits(doc, next)) return null;
  const [start, end] = by > 0 ? [from, next.from] : [next.from, from];
  const passed = doc.sliceString(start, end);
  if (insert === '') return passed === doc.sliceString(start + to - from, end + to - from) ? { ...next, insert } : null;
  const whole = by > 0 ? insert + passed : passed + insert;
  if (!(by > 0 ? whole.startsWith(passed) : whole.endsWith(passed))) return null;
  return { ...next, insert: by > 0 ? whole.slice(by) : whole.slice(0, insert.length) };
}

/** 只插入或只删除的一处最多往左、往右各能挪几个字而结果不变：比一遍两头相同的字就知道，不用一个一个位置试。 */
function room({ from, to, insert }: TextChange, doc: Text, most: number): { left: number; right: number } {
  const chunk = insert === '' ? doc.sliceString(from, to) : insert;
  const size = Math.min(most, chunk.length);
  const [before, after] = [doc.sliceString(Math.max(0, from - size), from), doc.sliceString(to, to + size)];
  let [left, right] = [0, 0];
  while (left < before.length && before[before.length - 1 - left] === chunk[chunk.length - 1 - left]) left += 1;
  while (right < after.length && after[right] === chunk[right]) right += 1;
  return { left, right };
}

const PAIRS = ['⟦⟧', '（）', '()', '【】', '[]', '《》', '«»', '‹›', '「」', '『』', '{}', '“”', '‘’'];
/**
 * 这一截从第 `turn` 个字转起（前面的挪到末尾），有几个括号找不到另一半。每种括号记一遍「开了几个减关了几个」，每个转法都从它
 * 直接得出，不用一个一个重数。
 */
function unpaired(text: string): (turn: number) => number {
  const kinds = PAIRS.filter(([open, close]) => text.includes(open!) || text.includes(close!)).map(([open, close]) => {
    // 前 n 个字之后开着几个；到 n 为止、从 n 起各自最低到过多少。
    const [sum, before, after] = [new Int32Array(text.length + 1), new Int32Array(text.length + 1), new Int32Array(text.length + 1)];
    for (let n = 1; n <= text.length; n += 1) {
      sum[n] = sum[n - 1]! + (text[n - 1] === open ? 1 : text[n - 1] === close ? -1 : 0);
      before[n] = Math.min(before[n - 1]!, sum[n]!);
    }
    after[text.length] = sum[text.length]!;
    for (let n = text.length - 1; n >= 0; n -= 1) after[n] = Math.min(after[n + 1]!, sum[n]!);
    return { sum, before, after, all: sum[text.length]! };
  });
  return (turn) => kinds.reduce((count, { sum, before, after, all }) => count + all - 2 * Math.min(after[turn]!, all + before[turn]!) + 2 * sum[turn]!, 0);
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
    if (after !== '' && unpaired(insert + after)(0) < unpaired(insert)(0)) return { from, to: to + 1, insert: insert + after };
    if (before !== '' && unpaired(before + insert)(0) < unpaired(insert)(0)) return { from: from - 1, to, insert: before + insert };
    return change;
  }
  const chunk = insert === '' ? doc.sliceString(from, to) : insert;
  const left = unpaired(chunk);
  let best = { by: 0, left: left(0) };
  if (best.left === 0) return change;
  const reach = room(change, doc, chunk.length);
  // 近的先试，往左先于往右。挑好了再挪，只挪一次。
  for (const [way, most] of [[-1, Math.min(reach.left, from - low)], [1, Math.min(reach.right, high - to)]] as const) {
    for (let by = way; best.left > 0 && Math.abs(by) <= most; by += way) {
      const now = left(way < 0 ? chunk.length + by : by);
      if (now < best.left && !splits(doc, { from: from + by, to: to + by })) best = { by, left: now };
    }
  }
  return (best.by !== 0 && slid(change, best.by, doc)) || change;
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

/** 别处这一处写到了哪几行。整行插进来的，按字比时可能落在一行中间：结果一样的位置里有在行与行之间的就算那里，哪一行也没写到。 */
function touched(doc: Text, change: TextChange): TextRange {
  let { from, to } = change;
  if (from === to && change.insert.includes('\n')) {
    const { insert } = change;
    const { left, right } = room(change, doc, insert.length);
    // 范围两头各多带一个字，看得见边上的换行；正文的头尾也算行边。
    const start = from - left;
    const near = `${start === 0 ? '\n' : ''}${doc.sliceString(Math.max(0, start - 1), from + right + 1)}${from + right === doc.length ? '\n' : ''}`;
    for (let by = -left; by <= right; by += 1) {
      // 挪 `by` 个字，插的那截跟着转 `by` 个字：头一个、末一个字各是哪个。
      const at = by + left;
      if (LOW.test(near[at + 1] ?? '')) continue;
      const first = insert.at(by % insert.length);
      const last = insert.at((by - 1) % insert.length);
      if ((near[at] === '\n' && last === '\n') || (near[at + 1] === '\n' && first === '\n')) return { from: from + by, to: from + by };
    }
  }
  // 换掉的那头是换行、换进来的那头也是：那一行没写到。
  if (to > from && change.insert.endsWith('\n') && doc.sliceString(to - 1, to) === '\n') to -= 1;
  if (to > from && change.insert.startsWith('\n') && doc.sliceString(from, from + 1) === '\n') from += 1;
  return { from: doc.lineAt(from).from, to: doc.lineAt(to).to };
}

/**
 * 别处往人打的段里写了字（改换几个、插在中间；紧挨着头尾的不算）：写到的那几行里人打的部分，连它两头人打的换行，
 * 和别处换掉的那一截并在一起（它跨出人打的段时，边上的旧字也不会放进它中间）。只删字的不算。
 */
function written(own: readonly TextRange[], doc: Text, changes: readonly TextChange[]): TextRange[] {
  const out: TextRange[] = [];
  for (const change of changes) {
    if (change.insert === '') continue;
    const inside = own.filter((range) => {
      let { from, to } = range;
      if (change.from === change.to ? change.from <= from || change.from >= to : change.from >= to || change.to <= from) return false;
      // 头尾按字算，不算两头的换行：紧挨着那句话插字不算写进去。
      while (from < to && doc.sliceString(from, from + 1) === '\n') from += 1;
      while (to > from && doc.sliceString(to - 1, to) === '\n') to -= 1;
      return change.from < change.to || (from < change.from && change.from < to);
    });
    if (inside.length === 0) continue;
    const lines = touched(doc, change);
    for (const range of inside) {
      let [from, to] = [Math.max(lines.from, range.from), Math.min(lines.to, range.to)];
      while (from > range.from && doc.sliceString(from - 1, from) === '\n') from -= 1;
      while (to < range.to && doc.sliceString(to, to + 1) === '\n') to += 1;
      if (to > from) out.push({ from: Math.min(from, change.from), to: Math.max(to, change.to) });
    }
  }
  return joined(out);
}

/** 套上别处来的改动（按先后、不重叠）。往人打的字里写过字的那几行从此冻住，撤销、重做都不动（history.ts）。 */
export function arriving(state: EditorState, incoming: readonly TextChange[], actor: TextActor): TransactionSpec {
  const own = state.field(typed);
  const placed: TextChange[] = [];
  incoming.forEach((change, index) => {
    const low = placed.at(-1)?.to ?? 0;
    const high = incoming[index + 1]?.from ?? state.doc.length;
    placed.push(clearOf(own, state.doc, whole(state.doc, change, low, high), low, high));
  });
  // 还没查清的采纳这时到的、记着是人写的，当作它自己的内容：人自己点的采纳不冻住人打的字。不带身份的（重读现状拿到的）
  // 分不出是谁写的，按别处的算：宁可少撤，不从别处写过的地方抽字。
  const mine = actor === 'person' && (state.facet(waits)?.open() ?? false);
  const frozen = mine ? [] : written(own, state.doc, placed);
  return { changes: placed, annotations: [Remote.of({ actor }), Transaction.addToHistory.of(false), ...(frozen.length > 0 ? [Frozen.of(frozen)] : [])] };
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
  none(state: EditorState): { undo: number; redo: number; owed: number };
}
export const waits = Facet.define<Waits, Waits | null>({ combine: (values) => values[0] ?? null });

/** 人自己的步骤：能不能退、能不能重做。别处来的改动不在里面。提交还没回来时两个键都不响应。 */
export const steps = {
  state({ state }: { state: EditorState }): { undo: boolean; redo: boolean } {
    if (isPlacing(state)) return { undo: false, redo: false };
    const none = state.facet(waits)?.none(state) ?? { undo: 0, redo: 0, owed: 0 };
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
