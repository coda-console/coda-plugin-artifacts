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
 * 撤销、重做采纳只有一条规矩：每一处要么整处换掉，要么原样不动。撤销历史只按位置记，不知道那儿的字还是不是当时写的，所以这一步另带一个
 * 记号，记着它把哪几处换成了什么，其中哪几处此刻该动，跟着实际发生过的走（{@link Memo}）：
 * - 还在生效的（采纳、重做写进去，还没被撤销退掉）：撤销只看这几处。
 * - 上次退掉的：重做只看这几处，放回了哪几处，哪几处又算生效；没放回的从此两边都没有它。
 * 别处怎么改字都不改这两样：改走又改回来的仍算生效；别处自己写出和采纳一样的字，也不因此算采纳写的。
 *
 * 弹出它之前先看（{@link swapped}）该动的那几处：
 * - 历史里的位置上，现在的字正是要换掉的那几个，就照位置换。一个数、一个英文词是一个整体：别处把它接长了，就算它变了；换过去会和旁边
 *   别处写的接成一个的，也不换。记下改了哪几处时用的是同一个切法。
 * - 有哪处不是（别处改过、删掉过一截，连带冻住了），该动的又正好是这次采纳原来的全部几处，看整份正文认不认得出这一次采纳
 *   （{@link TextTurns}）：认得出，差的那几处按字补，整次换掉。这样换的几段切得和原来的几处不一样时，从此照这几段记。
 * - 不是全部，或认不出，只换位置上还是的那几处，别的不动。
 * 弹出的那一下就只动该动的（{@link deciding}），历史记下的正是真动过的几处；没照位置动的地方，更早的几步在那儿的位置也不作数了，一样冻住。
 *
 * 一个字也不会变的一步（冻住了、改没了的采纳，打了又删掉的字）：这一下接着退更早的，按钮不为它亮。按钮和按键问的是同一个判断
 * （{@link outcome}），历史是唯一的一份账，要看哪一步都从它现读（{@link popping}）。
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
 * 那一摞不空）时不能这么做，挪了就丢了重做：那一步留着，撤销到它时按字认，改到的几处里没被别人动过的换回去，从此它就是平常的一步，
 * 改的就是这几处。还没撤到它、重做那一摞先空了（全重做了，或又打了字）的，那时再换成平常的一步；已经被新打的字挤出历史的，补在最上面。
 * 两种都一样：只认得出一部分的，从一开始就不算整次。
 */
import { ChangeSet, EditorState, StateEffect, Transaction, type Extension, type StateCommand, type Text, type TransactionSpec } from '@codemirror/state';
import type { TextChange, TextRange, TextTurns } from '@openartifactsai/runtime';
import { Adopted, hold, holding, waits } from './changes.ts';
import { deciding, invertedEffects, isolateHistory, Pop, popping, redo, redoDepth, undo, undoDepth, type Popped, type Step } from './history.ts';

/** 一处：把 `cut` 换成 `put`。 */
interface Swap {
  cut: string;
  put: string;
}
interface Memo {
  /** 这次采纳改的全部几处，按先后；`cut` 是写进去的字，`put` 是原来的。先占位置的，换成平常的一步、或撤销时按字认过才有；按字换过的可能重新切过。 */
  wrote: Swap[] | null;
  /** 还在生效的：`wrote` 里采纳或重做写进去、还没被撤销退掉的几处。 */
  live: readonly Swap[];
  /** 上次撤销退掉的几处，重做只放回它们。 */
  off: readonly Swap[];
  /** 按字认整次该得到什么；先占位置的，查到写成了才有。没记全的（只认得出一部分）没有。 */
  turns: TextTurns | null;
  /** 一段的两头是不是都断得开（{@link TextTurns.whole}）。 */
  whole: TextTurns['whole'] | null;
  /** 在这份正文上撤销（重做）该动哪几处。同一份正文只认一次。 */
  read: { doc: Text; undoing: boolean; outcome: Outcome } | null;
  /** 先占位置、还没换成平常一步的：这一步现在在哪一摞里（撤掉之后又改了别的，就没了）。 */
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

/** 一步（一条事务）里采纳的记号。 */
const marks = ({ effects }: Pick<Step, 'effects'>): Turn[] => effects.flatMap((effect) => (effect.is(turn) ? [effect.value] : []));

/** 套上去正文变不变：换成一样的字不算变。 */
const alters = (doc: Text, changes: ChangeSet): boolean => !changes.empty && (changes.newLength !== changes.length || !changes.apply(doc).eq(doc));

/** 一处改动，和它换掉、换上的字。 */
type Hunk = TextRange & Swap;
const hunks = (doc: Text, changes: ChangeSet): Hunk[] => {
  const out: Hunk[] = [];
  changes.iterChanges((from, to, _from, _to, insert) => void out.push({ from, to, cut: doc.sliceString(from, to), put: insert.toString() }), true);
  return out;
};
const changing = (list: readonly Hunk[], length: number): ChangeSet => ChangeSet.of(list.map(({ from, to, put }) => ({ from, to, insert: put })), length);
/** 反过来换。 */
const flipped = (list: readonly Swap[]): Swap[] => list.map(({ cut, put }) => ({ cut: put, put: cut }));

/** 认出来的一处，和它在历史里的那几段。 */
interface Picked {
  swap: Swap;
  hunks: Hunk[];
}
/** 排好的 `list` 里第 [low, high) 个前 `at` 个字都一样；接下去是 `piece` 的又是哪几个。 */
const narrowed = (list: readonly string[], low: number, high: number, at: number, piece: string): [number, number] => {
  if (piece === '') return [low, high];
  const first = (from: number, fits: (one: string) => boolean): number => {
    for (let to = high; from < to; ) {
      const middle = (from + to) >> 1;
      if (fits(list[middle]!.slice(at, at + piece.length))) to = middle;
      else from = middle + 1;
    }
    return from;
  };
  const from = first(low, (one) => one >= piece);
  return [from, first(from, (one) => one > piece)];
};
/**
 * `found` 的 [from, to) 里，从每一段起往后凑，正好凑成 `aims` 的哪几个：第几个 → 凑到哪一段为止（两头断不开的是 0）。没有哪一个是这样开头的就停。
 * `aims` 各不相同；`sound(start, end)`：这几段的两头是不是都断得开。
 */
const fitting = (found: readonly Swap[], from: number, to: number, aims: readonly Swap[], sound: (start: number, end: number) => boolean): Map<number, number>[] => {
  /** 按换掉的、换上的字各排一遍；`rank`：第几个排在哪。 */
  const sorted = (side: keyof Swap): { order: number[]; words: string[]; rank: Uint32Array } => {
    const order = aims.map((_, n) => n).sort((a, b) => (aims[a]![side] < aims[b]![side] ? -1 : aims[a]![side] > aims[b]![side] ? 1 : 0));
    const rank = new Uint32Array(aims.length);
    order.forEach((n, at) => void (rank[n] = at));
    return { order, words: order.map((n) => aims[n]![side]), rank };
  };
  const [cuts, puts] = [sorted('cut'), sorted('put')];
  const out: Map<number, number>[] = [];
  for (let start = from; start < to; start += 1) {
    const mine = new Map<number, number>();
    let [low, high, least, most, off, on] = [0, aims.length, 0, aims.length, 0, 0];
    for (let end = start, more = true; more && end < to; ) {
      const { cut, put } = found[end++]!;
      [low, high] = narrowed(cuts.words, low, high, off, cut);
      [least, most] = narrowed(puts.words, least, most, on, put);
      [off, on, more] = [off + cut.length, on + put.length, false];
      // 两边都是这样开头的：从少的那边一个一个看。还有更长的才接着凑。
      const fewer = high - low < most - least;
      const [order, first, last] = fewer ? [cuts.order, low, high] : [puts.order, least, most];
      let exact = cuts.words[low]?.length === off && puts.words[least]?.length === on;
      for (let at = first; at < last && (exact || !more); at += 1) {
        const n = order[at]!;
        if (fewer ? puts.rank[n]! < least || puts.rank[n]! >= most : cuts.rank[n]! < low || cuts.rank[n]! >= high) continue;
        if (aims[n]!.cut.length > off || aims[n]!.put.length > on) more = true;
        else {
          exact = false;
          // 头一次凑齐就算数：断不开的也不再往后凑。
          if (!mine.has(n)) mine.set(n, sound(start, end) ? end : 0);
        }
      }
    }
    out.push(mine);
  }
  return out;
};
/**
 * `found` 里哪些正好是 `wanted` 的整处：位置上现在的字，就是要换掉的那几个字（重做时反过来看 `wanted`）。别处删掉了一半的、
 * 删光了又写上别的，都不是；别处在两截中间写了字（没碰掉一个字）的，几截合起来算一处。有几处换的是一样的字时，按先后配得最多的算。
 * `whole(start, end)`：这几段的两头是不是都断得开。
 */
export const intact = (found: readonly Hunk[], wanted: readonly Swap[], undoing: boolean, whole: (start: number, end: number) => boolean): Picked[] => {
  const picked: Picked[] = [];
  const take = (swap: Swap, start: number, end: number): void => void picked.push({ swap, hunks: found.slice(start, end) });
  /** `found` 的第 `at` 段自己就是 `wanted` 的第 `n` 处。 */
  const is = (n: number, at: number): boolean => {
    const [{ cut, put }, one] = [wanted[n]!, found[at]!];
    return (undoing ? one.cut === cut && one.put === put : one.cut === put && one.put === cut) && whole(at, at + 1);
  };
  // 多半只有一两处对不上：两头一处对一段的先配掉，中间剩下的才要挑。
  let [n, k, last, end] = [0, 0, wanted.length, found.length];
  for (; n < last && k < end && is(n, k); [n, k] = [n + 1, k + 1]) take(wanted[n]!, k, k + 1);
  while (last > n && end > k && is(last - 1, end - 1)) [last, end] = [last - 1, end - 1];

  // 换的是一样的字的几处算一种：每一处是第几种。
  const kinds = new Map<string, Map<string, number>>();
  const aims: Swap[] = [];
  const kind = wanted.slice(n, last).map((one) => {
    const aim = undoing ? one : { cut: one.put, put: one.cut };
    const same = kinds.get(aim.cut) ?? new Map<string, number>();
    kinds.set(aim.cut, same);
    if (!same.has(aim.put)) same.set(aim.put, aims.push(aim) - 1);
    return same.get(aim.put)!;
  });
  const fits = fitting(found, k, end, aims, whole);
  // 和谁都配不上的段、一个能配的也没有的处，先放一边：`open`、`asked` 是剩下的。
  const [used, able] = [new Uint8Array(end - k), new Uint8Array(aims.length)];
  fits.forEach((mine, at) => {
    for (const [one, to] of mine) {
      if (to === 0) continue;
      able[one] = 1;
      used.fill(1, at, to - k);
    }
  });
  const open = [...used.keys()].filter((at) => used[at]);
  const asked = [...kind.keys()].filter((at) => able[kind[at]!]);
  const [rows, columns] = [asked.length, open.length];
  /** 剩下的第 `i` 处从剩下的第 `j` 段起配掉几段；配不上是 0。 */
  const size = (i: number, j: number): number => {
    const to = fits[open[j]!]!.get(kind[asked[i]!]!);
    return to ? to - k - open[j]! : 0;
  };
  /**
   * 从第 `i` 处、第 `j` 段往后配得最多时，剩下几处、几段没配上，叫它的差。同一条斜线（`i - j` 不变）上越靠前差越大。差至少是这条斜线
   * 离末尾那条（`base`）多远，多出来的总是双数，叫它绕了几个来回：`reach[q]` 记着每条斜线上，绕不过 `q` 个来回的最靠前到哪个 `i`。
   * 剩下的段通常照先后全配得上，一个来回也不用绕。先当最多绕 `most` 个来回来算，不够再加倍；绕不到的斜线不看。
   */
  const base = rows - columns;
  const far = rows + 1;
  const [left, right] = [Math.min(0, base), Math.max(0, base)];
  let most = 0;
  let reach: Int32Array[] = [];
  /** 斜线 `diagonal` 上，差不超过 `d` 的最靠前到哪个 `i`。 */
  const nearest = (d: number, diagonal: number): number => {
    const q = (d - Math.abs(diagonal - base)) / 2;
    return reach[q]?.[diagonal - left + most - q] ?? far;
  };
  const within = (d: number, i: number, j: number): boolean => i >= nearest(d, i - j);
  const measure = (): void => {
    reach = [];
    for (let q = 0; q <= most; q += 1) {
      const layer = new Int32Array(right - left + 1 + 2 * (most - q)).fill(far);
      reach.push(layer);
      const from = left - most + q;
      const fill = (diagonal: number): void => {
        const d = Math.abs(diagonal - base) + 2 * q;
        const least = Math.max(0, diagonal);
        let i = d === 0 ? rows : Math.max(least, Math.min(nearest(d - 1, diagonal + 1) - 1, nearest(d - 1, diagonal - 1)));
        for (; i > least; i -= 1) {
          const many = size(i - 1, i - 1 - diagonal);
          if (many === 0 || (many > 1 && !within(d - many + 1, i, i - 1 - diagonal + many))) break;
        }
        layer[diagonal - from] = i;
      };
      // 离末尾那条斜线近的先算。
      for (let diagonal = base; diagonal >= from; diagonal -= 1) fill(diagonal);
      for (let diagonal = base + 1; diagonal <= right + most - q; diagonal += 1) fill(diagonal);
    }
  };
  let d = 0;
  if (rows > 0 && columns > 0) {
    const limit = Math.min(rows, columns);
    for (measure(); !within(Math.abs(base) + 2 * most, 0, 0); measure()) most = Math.min(limit, most * 2 || 1);
    for (d = Math.abs(base); !within(d, 0, 0); ) d += 2;
  }
  // 照先后走一遍：能配、配了又不少配的就配，不然跳过一处，再不然跳过一段。放在一边的处当场跳过。
  for (let [i, j, at] = [0, 0, 0]; i < rows && j < columns; ) {
    const usable = open[j] === at;
    const many = usable ? size(i, j) : 0;
    if (many > 0 && within(d - many + 1, i + 1, j + many)) {
      take(wanted[n + asked[i]!]!, k + at, k + at + many);
      [i, j, at, d] = [i + 1, j + many, at + many, d - many + 1];
    } else if (within(d - 1, i + 1, j)) [i, d] = [i + 1, d - 1];
    else {
      at += 1;
      if (usable) [j, d] = [j + 1, d - 1];
    }
  }
  for (; last < wanted.length; [last, end] = [last + 1, end + 1]) take(wanted[last]!, end, end + 1);
  return picked;
};

const NEAR = 64; // 看两头断不断得开时，前后只看这么多字：平常没有更长的数、更长的词
/** 这几段（按先后，挨着的合起来看）两头是不是都断得开，没和旁边的字连成一个数、一个词。 */
const apart = (text: string, whole: TextTurns['whole'], spans: readonly TextRange[]): boolean => {
  for (let n = 0; n < spans.length; n += 1) {
    const { from } = spans[n]!;
    while (spans[n + 1]?.from === spans[n]!.to) n += 1;
    const { to } = spans[n]!;
    const low = Math.max(0, from - NEAR);
    if (!whole(text.slice(low, to + NEAR), from - low, to - low)) return false;
  }
  return true;
};
/** 从 `at` 起往后的字，和前面是断开的；一横紧跟在字母、数字后面不算负号，那个数和前面断不开。 */
const starts = (text: string, whole: TextTurns['whole'], at: number): boolean => {
  const low = Math.max(0, at - NEAR);
  const near = text.slice(low, at + NEAR);
  return whole(near, at - low, near.length);
};
/** 照位置能换的几处：别处把现在的字接长了的不算；换过去会和旁边别处写的字接成一个数、一个词的也不算。 */
const placed = (doc: Text, found: readonly Hunk[], { live, off, whole }: Memo, undoing: boolean): { kept: Hunk[]; swaps: Swap[] } => {
  const text = doc.toString();
  const picked = intact(found, undoing ? live : off, undoing, (start, end) => !whole || apart(text, whole, found.slice(start, end)));
  const on = picked.map(() => true);
  if (whole) {
    /** 挑出来的每一段，和它是哪一处的；每一处从第几段起。 */
    const list = picked.flatMap(({ hunks }, of) => hunks.map((one) => ({ ...one, of })));
    const heads: number[] = [];
    list.forEach(({ of }, at) => void (heads[of] ??= at));
    /** 从第 `at` 段旁边的 `pos` 起，换过之后往前（`step` 是 -1）或往后的几十个字，和这中间碰到的是哪几处。 */
    const beside = (at: number, pos: number, step: 1 | -1): { words: string; met: number[] } => {
      const met: number[] = [];
      let words = '';
      for (let next = at + step; words.length < NEAR; next += step) {
        const one = list[next];
        // 中间原样的字，和那一段换过（没换）之后的字。
        const far = one ? (step < 0 ? one.to : one.from) : step < 0 ? 0 : text.length;
        const plain = step < 0 ? text.slice(Math.max(far, pos - NEAR), pos) : text.slice(pos, Math.min(far, pos + NEAR));
        words = step < 0 ? plain + words : words + plain;
        if (!one || words.length > NEAR) break;
        met.push(one.of);
        const now = on[one.of] ? one.put : text.slice(one.from, one.to);
        words = step < 0 ? now + words : words + now;
        pos = step < 0 ? one.from : one.to;
      }
      return { words, met };
    };
    const around = (of: number): number[] => {
      const [first, last] = [heads[of]!, (heads[of + 1] ?? list.length) - 1];
      return [...beside(first, list[first]!.from, -1).met, ...beside(last, list[last]!.to, 1).met];
    };
    const clear = (of: number): boolean => {
      const { hunks } = picked[of]!;
      const [first, last] = [heads[of]!, heads[of]! + hunks.length - 1];
      let near = beside(first, hunks[0]!.from, -1).words;
      const spans = hunks.map(({ from, put }, n) => {
        if (n > 0) near += text.slice(hunks[n - 1]!.to, from);
        const start = near.length;
        near += put;
        return { from: start, to: near.length };
      });
      const { to } = hunks.at(-1)!;
      near += beside(last, to, 1).words;
      // 紧跟在后面的那个数也不能变：`-5` 前面放回 `10-`，那一横就不是负号了。
      return apart(near, whole, spans) && (starts(near, whole, spans.at(-1)!.to) || !starts(text, whole, to));
    };
    // 有一处不换了，挨着它的可能跟着接上：只重看它前后的，一处带倒一处也不用每次从头看。
    for (let ask = [...picked.keys()]; ask.length > 0; ) {
      const bad = ask.filter((of) => !clear(of));
      const next = new Set(bad.flatMap(around));
      for (const of of bad) on[of] = false;
      for (const of of bad.flatMap(around)) next.add(of);
      ask = [...next].filter((of) => on[of]).sort((a, b) => a - b);
    }
  }
  const kept = picked.filter((_, of) => on[of]);
  return { kept: kept.flatMap((one) => one.hunks), swaps: kept.map((one) => one.swap) };
};

/**
 * 撤销（重做）采纳这一步实际动哪几处。`swaps`：是 `wrote` 里的哪几处；`recut`：不是，是按字换过之后重新切出来的全部几处。`whole`：整次按
 * 字认出来的。
 */
interface Outcome extends Popped {
  swaps: Swap[];
  recut: boolean;
  whole: boolean;
}
/** 该动的几处里，每一处要么整处换掉，要么原样不动：位置上都还是那几个字，就照位置；不然该动的是全部几处，按字认整次；再不然只换位置上还是的。 */
const swapped = (doc: Text, step: Step, memo: Memo, undoing: boolean): Outcome => {
  if (memo.read?.doc === doc && memo.read.undoing === undoing) return memo.read.outcome;
  const { wrote, turns } = memo;
  const wanted = undoing ? memo.live : memo.off;
  const found = hunks(doc, step.changes);
  const { kept, swaps } = placed(doc, found, memo, undoing);
  let outcome: Outcome = { ...acting(doc, step, found, kept), swaps, recut: false, whole: false };
  // 自己没记下改了哪几处的（先占位置的那种）只有撤销时认。
  if (turns && (wrote ? swaps.length < wanted.length && wanted.length === wrote.length : undoing)) {
    const was = doc.toString();
    const strict = undoing ? turns.back(was) : turns.forth(was);
    // 整次认不出，就换还认得出的几处。
    const want = strict ?? (wrote ? null : turns.part?.(was)) ?? null;
    if (want !== null) {
      // 位置上对的那几处照样照位置动：更早的步子在那儿还有位置。
      const words = acting(doc, step, found, kept, (now) => ChangeSet.of(turns.between(now.toString(), want), now.length));
      // 历史里这一步从此是换的这几段。和原来的几处对不上的（改了一处又加了一行，中间写进了别处的字，原来的一处就成了两段），账也照它记，
      // 不然下一次一处也认不出。
      const cut = hunks(doc, words.changes);
      const same = wrote ? intact(cut, wanted, undoing, () => true) : [];
      const recut = same.length < wanted.length || same.flatMap((one) => one.hunks).length < cut.length || !wrote;
      outcome = { ...words, swaps: !recut ? [...wanted] : undoing ? cut : flipped(cut), recut, whole: strict !== null };
    }
  }
  memo.read = { doc, undoing, outcome };
  return outcome;
};
/** 照 `popped` 撤销（重做）过了：哪几处还在生效、哪几处是这次退掉的。 */
const turnedTo = (memo: Memo, { swaps, recut, whole }: Outcome, undoing: boolean): void => {
  memo.read = null;
  if (recut && swaps.length > 0) {
    remember(memo, swaps, whole);
    memo.late = null;
  }
  const moved = new Set(swaps);
  memo.live = undoing ? memo.live.filter((one) => !moved.has(one)) : (memo.wrote ?? []).filter((one) => moved.has(one) || memo.live.includes(one));
  memo.off = undoing ? swaps : [];
};
/** 记下这一步改的全部几处，此刻都在生效。`whole`：没记全的，以后不按字认整次。 */
const remember = (memo: Memo, wrote: Swap[], whole = true): void => {
  [memo.wrote, memo.live, memo.off, memo.read] = [wrote, wrote, [], null];
  if (!whole) memo.turns = null;
};
/** 照位置换 `found` 里的 `kept` 这几处；`more`：再按字补哪些，补在换完之后的字上。 */
const acting = (doc: Text, step: Step, found: Hunk[], kept: Hunk[], more?: (now: Text) => ChangeSet): Popped => {
  if (!more && kept.length === found.length) return { changes: step.changes, shift: null };
  const right = changing(kept, doc.length);
  // 全照位置动的话，还会多动哪几处：收回来。
  const at = new Set(kept);
  const off = changing(found.filter((one) => !at.has(one)), doc.length).map(right).invertedDesc;
  if (!more) return { changes: right, shift: off };
  const rest = more(right.apply(doc));
  return { changes: right.compose(rest), shift: off.composeDesc(rest.desc) };
};

/** `state` 上撤销（重做）`step` 这一步，正文实际动哪几处；不是采纳的是 null，全照位置动。按钮和按键都问它。 */
const outcome = (state: EditorState, step: Step, undoing: boolean): Outcome | null => {
  const [mark] = marks(step);
  return mark ? swapped(state.doc, step, mark.memo, undoing) : null;
};
/** 按到 `step` 这一步有没有用：正文会变，或停在要等的占位上。 */
const moves = (state: EditorState, step: Step, undoing: boolean): boolean => (undoing && marks(step).some(({ memo }) => memo.there?.())) || alters(state.doc, (outcome(state, step, undoing) ?? step).changes);
/** 按一下有没有用：从最上面往下问，问到有用的一步就停。 */
const lit = (state: EditorState, undoing: boolean): boolean => {
  const steps = popping(state, undoing);
  for (let next = steps.next(); !next.done; next = steps.next(outcome(state, next.value, undoing))) if (moves(state, next.value, undoing)) return true;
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
    const popped = tr.annotation(Pop) as Outcome | undefined;
    if (popped) for (const { memo } of marks(tr)) turnedTo(memo, popped, undoing);
    // 能重做的刚没有了，又有查到写成了、还没换成的：这一批事务都听完、补完之后再换（`turned`）。
    if (redoDepth(tr.startState) > 0 && redoDepth(tr.state) === 0 && late.some((memo) => memo.turns && memo.late)) due = true;
  };

  /** 占的那一步放进历史：放在提交开始时（`at`）的位置，没有的放在最上面。能重做的步子照样能重做。 */
  const put = (target: PlacingTarget, memo: Memo, at: Mark | null): void => {
    memo.late = 'done';
    // 提交开始后打过字的，能重做的早没了。
    if (redoDepth(target.state) === 0 || (at && at.typed.length > 0)) insert(target, at, [], [], target.state.doc.toString(), memo);
    else ahead(target, turn.of({ on: true, memo }));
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

  /** 只是挪历史的一批（字最后没变）。 */
  const move = (target: PlacingTarget, made: Transaction[]): void => {
    for (const tr of made) internal.add(tr);
    target.dispatch(made);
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
      if (!memo.turns || !memo.late) continue;
      if (memo.late === 'gone') put(target, memo, null);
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
   * 套进一步，放在提交开始时（`at`）的位置，放不回去就套在最上面。`memo`：这一步的记号带的，改了哪几处记在它上面。
   */
  const insert = (target: PlacingTarget, at: Mark | null, changes: TextChange[], own: TextChange[] | undefined, result: string | undefined, memo: Memo): void => {
    const mark = turn.of({ on: true, memo });
    const writes = (doc: Text, adopted: ChangeSet): ChangeSet => {
      if (!memo.late) remember(memo, flipped(hunks(doc, adopted)));
      return adopted;
    };
    // 单独一步：撤销一次退掉整次采纳。
    const onTop = (): void => {
      // 放不回提交开始的位置、套在打的字上面的（两边改到一处了）只照位置退：按字认会把挤在一起的那几处都当成改过。
      if (!memo.late && at && at.typed.length > 0) memo.turns = null;
      const applied = writes(target.state.doc, ChangeSet.of(changes, target.state.doc.length));
      target.dispatch({ changes: applied, effects: [hold.of(false), mark], annotations: [Adopted.of(true), isolateHistory.of('full')], userEvent: 'input.tune' });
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
        push(state.update({ changes: writes(state.doc, adopting), effects: mark, annotations: isolateHistory.of('full'), userEvent: 'input.tune' }));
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
    /** 这次采纳改的那几处；没换成就是 null。`whole`：整次都认得出。 */
    let [wrote, whole]: [Swap[] | null, boolean] = [null, false];
    moving = true;
    try {
      for (let tries = 0; tries < 200 && !found && undo({ state, dispatch: push }); tries += 1) {
        const last = made.at(-1)!;
        found = marks(last).some((one) => one.memo === memo);
        if (!found) above.push(last);
      }
      const written = state.doc.toString();
      const strict = found ? turns.back(written) : null;
      const before = strict ?? (found ? turns.part?.(written) : null) ?? written;
      whole = strict !== null;
      if (before !== written) {
        push(state.update({ changes: turns.between(written, before), annotations: Transaction.addToHistory.of(false) }));
        const applied = ChangeSet.of(turns.between(before, written), before.length);
        wrote = flipped(hunks(state.doc, applied));
        push(state.update({ changes: applied, effects: turn.of({ on: true, memo }), annotations: isolateHistory.of('full'), userEvent: 'input.tune' }));
        for (const one of above.reverse()) {
          push(state.update({ changes: one.changes.invert(one.startState.doc), effects: marks(one).map((value) => turn.of({ ...value, on: true })), annotations: isolateHistory.of('full'), userEvent: 'input' }));
        }
        push(state.update({ selection: target.state.selection, effects: still(target) }));
      }
    } finally {
      moving = false;
    }
    if (!wrote || !state.doc.eq(target.state.doc)) return count(target);
    memo.late = null;
    remember(memo, wrote, whole);
    late.splice(late.indexOf(memo), 1);
    move(target, made);
    count(target);
  };

  return {
    extension: [holding, waits.of({ undo: wait, redo: cancel, can: (state) => ({ undo: lit(state, true), redo: late.some((memo) => memo.owed > 0) || lit(state, false) }), open: () => late.some((memo) => memo.open) }), turning, deciding.of((state, step, undoing) => (moving ? null : outcome(state, step, undoing))), EditorState.transactionExtender.of(() => (moving ? { annotations: Adopted.of(true) } : null))],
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
      const memo: Memo = { wrote: null, live: [], off: [], turns: null, whole: null, read: null, late: null, there: there ?? null, owed: 0, quiet: !at?.typed.length, open: true };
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
          [memo.turns, memo.whole, memo.read] = [turns, turns.whole, null];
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
        const again = (): void => void redo({ state: target.state, dispatch: (next) => (internal.add(next), target.dispatch([next])) });
        if (alters(tr.startState.doc, tr.changes)) {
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
      const memo: Memo = { wrote: null, live: [], off: [], turns: turns ?? null, whole: turns?.whole ?? null, read: null, late: null, there: null, owed: 0, quiet: false, open: false };
      // 又记下一步：等着的撤销不是冲着它的。
      for (const one of late) [one.owed, one.quiet] = [0, false];
      insert(target, at, changes, own, result, memo);
    },
  };
}
