// 已修改（Coda Artifacts）：新增文件。见 vendor/open-artifacts/CHANGES.md。
/**
 * 旧的一版和现在，一段一段地对：哪几段不一样（标给人看），把其中几段放回现在的正文里该改哪几处。不碰页面，单测直接测。
 *
 * - 一段：标题、一段话、列表的一项、整张表格、整块代码……各算一段，按行切，段和段之间只隔着空行（引用里的 `>` 空行也是）。
 *   标出来的、点得中的、放回去的都是同一套。
 * - 对得上：两份最长的公共的那几段里，只有一种对法的才算数（一模一样的有好几处、说不清是哪一处的不算）。夹在两处对得上的中间、
 *   又对不上的，按字像不像认；一段换成一段的，不像也算。
 * - 放回去：现在的样子找得到就换掉它；没有了，就放在原来挨着的前后两段中间，这两段现在也得挨着。认不准的整个不写。
 *   写完再切一遍核对：该换的换了，别的一段没动，才算数。
 */
import { GFM, parser } from '@lezer/markdown';
import type { TextRange } from '@openartifactsai/runtime';

const language = parser.configure(GFM);

export interface Piece extends TextRange { text: string }

const LEAF = /^(?:Paragraph|Task|(?:ATX|Setext)Heading\d|FencedCode|CodeBlock|Table|HTMLBlock|CommentBlock|ProcessingInstructionBlock|HorizontalRule|LinkReference)$/;
const FRONT_MATTER = /^---\n(?:.*\n)*?(?:---|\.\.\.)(?=\n|$)/;
const EMPTY = /^[\s>]*$/;

/** 切成一段一段。没切到段里的行都是空的。 */
export function piecesOf(text: string): Piece[] {
  const starts = [0];
  for (let at = text.indexOf('\n'); at >= 0; at = text.indexOf('\n', at + 1)) starts.push(at + 1);
  const endOf = (line: number): number => (line + 1 < starts.length ? starts[line + 1]! - 1 : text.length);
  /** 每一行属于从哪一行开始的一段。 */
  const first = starts.map((_, line) => line);
  const inside = new Set<number>();
  let line = 0;
  const lineAt = (at: number): number => {
    while (line > 0 && starts[line]! > at) line -= 1;
    while (line + 1 < starts.length && starts[line + 1]! <= at) line += 1;
    return line;
  };
  const join = (from: number, to: number): void => {
    const [a, b] = [first[lineAt(from)]!, lineAt(Math.max(from, to - 1))];
    for (let n = a + 1; n <= b; n += 1) {
      first[n] = a;
      inside.add(n);
    }
  };
  const meta = FRONT_MATTER.exec(text)?.[0].length ?? 0;
  if (meta > 0) join(0, meta);
  language.parse(text).iterate({
    enter({ name, from, to }) {
      if (!LEAF.test(name)) return true;
      if (from >= meta) join(from, to);
      return false;
    },
  });
  const pieces: Piece[] = [];
  for (let n = 0; n < starts.length;) {
    let end = n;
    while (end + 1 < starts.length && inside.has(end + 1)) end += 1;
    const [from, to] = [starts[n]!, endOf(end)];
    const own = text.slice(from, to);
    if (end > n || !EMPTY.test(own)) pieces.push({ from, to, text: own });
    n = end + 1;
  }
  return pieces;
}

/** 一段要是表格，它的每一行、每一行的每一格（分隔线那一行不算）在这一段里的位置；不是表格是 null。空着的格子也占一格。 */
export function cellsOf(text: string): TextRange[][] | null {
  const rows: TextRange[][] = [];
  let bars: number[] | null = null;
  language.parse(text).iterate({
    enter({ name, from, to, node }) {
      if (name === 'Document' || name === 'Table') return true;
      if (name === 'TableDelimiter' && bars) bars.push(from);
      if (name !== 'TableHeader' && name !== 'TableRow') return false;
      if (node.parent?.name !== 'Table') return false;
      bars = [];
      rows.push([{ from, to }]);
      return true;
    },
    leave({ name, from, to }) {
      if (name !== 'TableHeader' && name !== 'TableRow') return;
      const edges = [from, ...bars!.map((at) => at + 1)];
      const ends = [...bars!, to];
      const cells = edges.map((start, n) => ({ from: start, to: ends[n]! }));
      // 两头的竖线外面不是格子。
      if (cells.length > 1 && text.slice(cells[0]!.from, cells[0]!.to).trim() === '') cells.shift();
      if (cells.length > 1 && text.slice(cells.at(-1)!.from, cells.at(-1)!.to).trim() === '') cells.pop();
      rows[rows.length - 1] = cells.map((cell) => {
        const own = text.slice(cell.from, cell.to);
        const lead = own.length - own.trimStart().length;
        return own.trim() === '' ? cell : { from: cell.from + lead, to: cell.from + own.trimEnd().length };
      });
      bars = null;
    },
  });
  return rows.length > 0 ? rows : null;
}

/* ---- 对 ---- */

/** 比两串段最多用这么大的表。 */
const TABLE = 4_000_000;
/** 按字比像不像，最多比这么多对。 */
const LOOKS = 40_000;
const ALIKE = 0.5;
/** 最像的那个要比别的都像出这么多。 */
const CLEAR = 0.12;

interface Matching {
  old: readonly Piece[];
  now: readonly Piece[];
  /** 旧的第几段现在是第几段：一字不差的、改过的；没有是 -1。 */
  to: Int32Array;
  from: Int32Array;
  /** 旧的这一段一字未改。 */
  same: Uint8Array;
  /** 这一段附近一模一样的有好几处，说不清是哪一处。 */
  unclear: Uint8Array;
}

/** 两串里一字不差、而且只有一种对法的：[旧下标, 新下标]；`loose` 是没有定论的那几截。 */
function anchors(a: readonly string[], b: readonly string[]): { pairs: [number, number][]; loose: [number, number, number, number][] } {
  const pairs: [number, number][] = [];
  const loose: [number, number, number, number][] = [];
  const walk = (a0: number, a1: number, b0: number, b1: number): void => {
    let head = 0;
    while (a0 + head < a1 && b0 + head < b1 && a[a0 + head] === b[b0 + head]) head += 1;
    let tail = 0;
    while (tail < a1 - a0 - head && tail < b1 - b0 - head && a[a1 - 1 - tail] === b[b1 - 1 - tail]) tail += 1;
    if (a0 + head < a1 || b0 + head < b1) {
      // 两头一样的先拿掉；边上那一段中间也有的，挪一挪还是一样，说不定是哪一处，放回去一起比。
      const middle = new Set([...a.slice(a0 + head, a1 - tail), ...b.slice(b0 + head, b1 - tail)]);
      while (head > 0 && middle.has(a[a0 + head - 1]!)) middle.add(a[a0 + --head]!);
      while (tail > 0 && middle.has(a[a1 - tail]!)) middle.add(a[a1 - tail--]!);
    }
    for (let k = 0; k < head; k += 1) pairs.push([a0 + k, b0 + k]);
    between(a0 + head, a1 - tail, b0 + head, b1 - tail);
    for (let k = tail; k > 0; k -= 1) pairs.push([a1 - k, b1 - k]);
  };
  const between = (a0: number, a1: number, b0: number, b1: number): void => {
    const [n, m] = [a1 - a0, b1 - b0];
    if (n === 0 || m === 0) return;
    if ((n + 1) * (m + 1) > TABLE) return split(a0, a1, b0, b1);
    const width = m + 1;
    const before = new Uint16Array((n + 1) * width);
    const after = new Uint16Array((n + 1) * width);
    for (let i = 1; i <= n; i += 1) for (let j = 1; j <= m; j += 1) before[i * width + j] = a[a0 + i - 1] === b[b0 + j - 1] ? before[(i - 1) * width + j - 1]! + 1 : Math.max(before[(i - 1) * width + j]!, before[i * width + j - 1]!);
    for (let i = n - 1; i >= 0; i -= 1) for (let j = m - 1; j >= 0; j -= 1) after[i * width + j] = a[a0 + i] === b[b0 + j] ? after[(i + 1) * width + j + 1]! + 1 : Math.max(after[(i + 1) * width + j]!, after[i * width + j + 1]!);
    const most = after[0]!;
    /** 每一位上能是谁：只有一个的才算数。 */
    const at: [number, number][] = [];
    const count = new Uint8Array(most);
    for (let i = 0; i < n; i += 1) {
      for (let j = 0; j < m; j += 1) {
        const rank = before[i * width + j]!;
        if (a[a0 + i] !== b[b0 + j] || rank + 1 + after[(i + 1) * width + j + 1]! !== most) continue;
        at[rank] = [a0 + i, b0 + j];
        count[rank] = Math.min(2, count[rank]! + 1);
      }
    }
    let [i, j] = [a0, b0];
    let doubt = false;
    for (let rank = 0; rank <= most; rank += 1) {
      const sure = rank === most || count[rank] === 1;
      if (!sure) doubt = true;
      else {
        const [x, y] = rank === most ? [a1, b1] : at[rank]!;
        if (doubt) loose.push([i, x, j, y]);
        if (rank < most) pairs.push([x, y]);
        [i, j, doubt] = [x + 1, y + 1, false];
      }
    }
  };
  /** 太大了：两边都只有一处的先对上（留最长的不交叉的一串），中间再分头比。 */
  const split = (a0: number, a1: number, b0: number, b1: number): void => {
    const once = (list: readonly string[], from: number, to: number): Map<string, number> => {
      const seen = new Map<string, number>();
      for (let k = from; k < to; k += 1) seen.set(list[k]!, seen.has(list[k]!) ? -1 : k);
      return seen;
    };
    const [mine, theirs] = [once(a, a0, a1), once(b, b0, b1)];
    const both = [...mine].flatMap(([text, i]): [number, number][] => (i >= 0 && (theirs.get(text) ?? -1) >= 0 ? [[i, theirs.get(text)!]] : []));
    const tops: number[] = [];
    const back = new Int32Array(both.length).fill(-1);
    both.forEach(([, j], k) => {
      let [low, high] = [0, tops.length];
      while (low < high) {
        const middle = (low + high) >> 1;
        if (both[tops[middle]!]![1] < j) low = middle + 1;
        else high = middle;
      }
      if (low > 0) back[k] = tops[low - 1]!;
      tops[low] = k;
    });
    const chain: [number, number][] = [];
    for (let k = tops.at(-1) ?? -1; k >= 0; k = back[k]!) chain.push(both[k]!);
    if (chain.length === 0) return void loose.push([a0, a1, b0, b1]);
    let [i, j] = [a0, b0];
    for (const [x, y] of [...chain.reverse(), [a1, b1] as [number, number]]) {
      walk(i, x, j, y);
      if (x < a1) pairs.push([x, y]);
      [i, j] = [x + 1, y + 1];
    }
  };
  walk(0, a.length, 0, b.length);
  return { pairs: pairs.sort((x, y) => x[0] - y[0]), loose };
}

/** 很短的一段，两个字两个字地数太少。 */
const SHORT = 8;
type Grams = Map<string, number>;
/** 一段里挨着的两个字各有几处；`single`：一个一个的字也数。 */
interface Looks { chars: number; pairs: Grams; single: Grams }
function looksOf(text: string): Looks {
  const chars = [...text.replace(/\s+/g, ' ')];
  const [pairs, single]: Grams[] = [new Map(), new Map()];
  chars.forEach((char, k) => {
    single!.set(char, (single!.get(char) ?? 0) + 1);
    if (k > 0) pairs!.set(chars[k - 1]! + char, (pairs!.get(chars[k - 1]! + char) ?? 0) + 1);
  });
  return { chars: chars.length, pairs: pairs!, single: single! };
}
/** 两段有多像：0 到 1。 */
function likeness(a: Looks, b: Looks): number {
  let [both, all] = [0, 0];
  const count = (x: Grams, y: Grams): void => {
    for (const [key, times] of x) {
      all += times;
      both += Math.min(times, y.get(key) ?? 0);
    }
    for (const times of y.values()) all += times;
  };
  count(a.pairs, b.pairs);
  if (Math.min(a.chars, b.chars) < SHORT) count(a.single, b.single);
  return all === 0 ? 0 : (2 * both) / all;
}

export function match(before: string, after: string): Matching {
  const [old, now] = [piecesOf(before), piecesOf(after)];
  const { pairs, loose } = anchors(old.map((one) => one.text), now.map((one) => one.text));
  const to = new Int32Array(old.length).fill(-1);
  const from = new Int32Array(now.length).fill(-1);
  const same = new Uint8Array(old.length);
  const unclear = new Uint8Array(old.length);
  const put = (i: number, j: number): void => void ([to[i], from[j]] = [j, i]);
  for (const [i, j] of pairs) {
    put(i, j);
    same[i] = 1;
  }
  for (const [a0, a1, b0, b1] of loose) {
    const count = (list: readonly Piece[], x: number, y: number, text: string): number => list.slice(x, y).filter((one) => one.text === text).length;
    for (let i = a0; i < a1; i += 1) {
      const text = old[i]!.text;
      const mine = b1 - b0 > 400 || a1 - a0 > 400 ? 0 : count(old, a0, a1, text);
      if (mine > 0 && mine === count(now, b0, b1, text)) same[i] = 1;
      else unclear[i] = 1;
    }
  }
  // 对得上的之间，对不上的那几段：先认像的，再认只剩一段对一段的。
  const doubtful = (i: number): boolean => unclear[i] === 1 || (same[i] === 1 && to[i] === -1);
  let [i, j] = [0, 0];
  for (const [x, y] of [...pairs, [old.length, now.length] as [number, number]]) {
    if (x > i && y > j && !doubtful(i)) pairUp(i, x, j, y);
    [i, j] = [x + 1, y + 1];
  }
  function pairUp(a0: number, a1: number, b0: number, b1: number): void {
    const [n, m] = [a1 - a0, b1 - b0];
    if (n === 1 && m === 1) return put(a0, b0);
    if (n * m > LOOKS) return;
    const [mine, theirs] = [old.slice(a0, a1).map((one) => looksOf(one.text)), now.slice(b0, b1).map((one) => looksOf(one.text))];
    const like = mine.map((one) => theirs.map((other) => likeness(one, other)));
    const best = like.map((row) => row.indexOf(Math.max(...row)));
    const found: [number, number][] = [];
    for (let k = 0; k < n; k += 1) {
      const l = best[k]!;
      const much = like[k]![l]!;
      if (much >= ALIKE && like[k]!.every((other, p) => p === l || other < much - CLEAR) && like.every((row, p) => p === k || row[l]! < much - CLEAR)) found.push([a0 + k, b0 + l]);
    }
    for (const [x, y] of found) put(x, y);
    // 像的那几对没有交叉时，它们中间只剩一段对一段的也算。
    if (found.length === 0 || found.some(([, y], k) => k > 0 && found[k - 1]![1] > y)) return;
    let [x0, y0] = [a0, b0];
    for (const [x, y] of [...found, [a1, b1] as [number, number]]) {
      if (x - x0 === 1 && y - y0 === 1) put(x0, y0);
      [x0, y0] = [x + 1, y + 1];
    }
  }
  return { old, now, to, from, same, unclear };
}

let last: { before: string; after: string; found: Matching } | null = null;
/** 同一对字接着问好几次（标出来、选中、放回去）：只算一遍。 */
function matched(before: string, after: string): Matching {
  if (last?.before !== before || last.after !== after) last = { before, after, found: match(before, after) };
  return last.found;
}

/* ---- 标出来 ---- */

/** 旧的一版里和现在不一样的一处。`changed`：现在是 `now` 那个样子；`gone`：现在没有这一段；`added`：现在在这里多了几段（`from` 是它们该在的位置）。 */
export interface Difference extends TextRange { how: 'changed' | 'gone' | 'added'; now?: string }

export function differences(before: string, after: string): Difference[] {
  if (before === after) return [];
  const { old, now, to, from, same } = matched(before, after);
  const out: Difference[] = [];
  let j = 0;
  /** 现在多出来的，说到第 `end` 段为止。 */
  const added = (at: number, end: number): void => {
    const more: string[] = [];
    for (; j < end; j += 1) if (from[j] === -1 && !(old.some((one, i) => same[i] === 1 && to[i] === -1 && one.text === now[j]!.text))) more.push(now[j]!.text);
    if (more.length > 0) out.push({ how: 'added', from: at, to: at, now: more.join('\n') });
  };
  old.forEach((piece, i) => {
    const there = to[i]!;
    if (there >= j) {
      added(piece.from, there);
      j = there + 1;
    }
    if (same[i] === 1) return;
    out.push(there >= 0 ? { how: 'changed', from: piece.from, to: piece.to, now: now[there]!.text } : { how: 'gone', from: piece.from, to: piece.to });
  });
  added(before.length, now.length);
  return out;
}

/* ---- 放回去 ---- */

/** `range` 碰到的那几段，从头一段的开头到末一段的结尾；一段也没碰到是 null。 */
export function piecesAt(text: string, range: TextRange): TextRange | null {
  const pieces = last?.before === text ? last.found.old : piecesOf(text);
  const touched = pieces.filter((one) => one.from < Math.max(range.to, range.from + 1) && one.to >= range.from && (one.to > range.from || one.from === one.to));
  return touched.length > 0 ? { from: touched[0]!.from, to: touched.at(-1)!.to } : null;
}

export type RestoreChoice = 'replace' | 'keep';

export type PutBack =
  | { how: 'choose'; current: string }
  | { how: 'write'; changes: { from: number; to: number; insert: string }[]; text: string }
  /** 和现在一样；`moved`：字一样，只是挪了地方。 */
  | { how: 'same' }
  | { how: 'moved' }
  /** 认不准，不写。 */
  | { how: 'unsure' };

/** 把旧的那一版里 `range` 碰到的几段放回现在的正文。 */
export function putBack(before: string, after: string, range: TextRange, choice?: RestoreChoice): PutBack {
  const { old, now, to, from, same, unclear } = matched(before, after);
  const picked = old.flatMap((one, i) => (one.from < range.to && one.to > range.from ? [i] : []));
  const wrong = picked.filter((i) => same[i] !== 1);
  if (wrong.length === 0) return { how: 'same' };
  if (wrong.some((i) => unclear[i] === 1)) return { how: 'unsure' };
  const lost = old.filter((_, i) => same[i] !== 1);
  const fresh = now.filter((_, j) => from[j] === -1 || same[from[j]!] !== 1);
  /** 现在的正文里别处就有一字不差的一段：挪过去的。原处另有一段像它的也算，字还在，不多写一份。 */
  const moved = wrong.filter((i) => fresh.some((one) => one.text === old[i]!.text));
  if (moved.length > 0) return moved.length === wrong.length ? { how: 'moved' } : { how: 'unsure' };

  // 没有了的、换得一点也不像的：别处还有一段像它（改过又挪走了），或者占着这个位置的更像别的哪一段，就说不准。
  if (wrong.length * (lost.length + fresh.length) > LOOKS) return { how: 'unsure' };
  const different: number[] = [];
  for (const i of wrong) {
    const mine = looksOf(old[i]!.text);
    const there = now[to[i]!];
    const theirs = there && looksOf(there.text);
    const own = theirs ? likeness(mine, theirs) : 0;
    if (own < ALIKE && fresh.some((one) => one !== there && likeness(mine, looksOf(one.text)) >= ALIKE)) return { how: 'unsure' };
    // 那一段自己没有着落的，像就算，不比谁更像。
    if (theirs && old.some((one, k) => k !== i && same[k] !== 1 && likeness(theirs, looksOf(one.text)) >= (to[k] === -1 ? ALIKE : Math.max(ALIKE, own)))) return { how: 'unsure' };
    if (there && own < ALIKE) different.push(to[i]!);
  }

  const expected = now.map((one) => one.text);
  const inserts: { at: number; i: number; k: number }[] = [];
  const changes: { from: number; to: number; insert: string }[] = [];
  const kept: { at: number; i: number }[] = [];
  for (let n = 0; n < wrong.length; n += 1) {
    const i = wrong[n]!;
    const there = to[i]!;
    if (there >= 0) {
      if (choice === 'keep' && different.includes(there)) {
        kept.push({ at: there, i });
        continue;
      }
      changes.push({ from: now[there]!.from, to: now[there]!.to, insert: old[i]!.text });
      expected[there] = old[i]!.text;
      continue;
    }
    // 没有了：和后面挨着的几段没有了的一起放。
    let k = i;
    while (wrong[n + 1] === k + 1 && to[k + 1] === -1) [k, n] = [k + 1, n + 1];
    const near = neighbours(i, k);
    if (near === null) return { how: 'unsure' };
    inserts.push({ at: near, i, k });
  }
  /** 第 `i` 到第 `k` 段该放在现在的第几段前面：原来挨着的前后两段（中间别的也没了的跳过去）现在也挨着。 */
  function neighbours(i: number, k: number): number | null {
    let [p, q] = [i - 1, k + 1];
    while (p >= 0 && to[p] === -1 && same[p] !== 1 && unclear[p] !== 1) p -= 1;
    while (q < old.length && to[q] === -1 && same[q] !== 1 && unclear[q] !== 1) q += 1;
    const left = p < 0 ? -1 : to[p]!;
    const right = q === old.length ? now.length : to[q]!;
    // 前后一段都没有对上的，等于整份都换了：放在哪都是猜。空的正文除外。
    if ((p >= 0 && left < 0) || right < 0 || right !== left + 1 || (p < 0 && q === old.length && now.length > 0)) return null;
    return right;
  }
  // 从后往前放，前面的下标不动。
  const additions = [...inserts, ...kept.map(({ at, i }) => ({ at, i, k: i }))]
    .sort((a, b) => b.at - a.at || b.i - a.i);
  for (const { at, i, k } of additions) expected.splice(at, 0, ...old.slice(i, k + 1).map((one) => one.text));

  /** 空行先照现在的；写出来切得不对（和上下连成一段了），再照原来的。 */
  for (const own of [false, true]) {
    const extra = kept.map(({ at, i }) => ({
      from: now[at]!.from, to: now[at]!.from, insert: old[i]!.text + (own ? '\n' : '\n\n'),
    }));
    const all = [...changes, ...inserts.map(({ at, i, k }) => inserted(at, i, k, own)), ...extra].sort((a, b) => a.from - b.from || a.to - b.to);
    let text = '';
    let end = 0;
    for (const change of all) {
      text += after.slice(end, change.from) + change.insert;
      end = change.to;
    }
    text += after.slice(end);
    const pieces = piecesOf(text);
    if (pieces.length === expected.length && pieces.every((one, n) => one.text === expected[n])) {
      if (!choice && different.length > 0) {
        const words = [...different.map((at) => now[at]!.text).join(' · ').replace(/\s+/g, ' ').trim()];
        return { how: 'choose', current: words.length > 12 ? words.slice(0, 12).join('') + '…' : words.join('') };
      }
      return { how: 'write', changes: all, text };
    }
  }
  return { how: 'unsure' };

  function inserted(at: number, i: number, k: number, own: boolean): { from: number; to: number; insert: string } {
    const words = before.slice(old[i]!.from, old[k]!.to);
    const above = i > 0 ? before.slice(old[i - 1]!.to, old[i]!.from) : '';
    const below = k + 1 < old.length ? before.slice(old[k]!.to, old[k + 1]!.from) : '';
    if (now.length === 0) return { from: 0, to: 0, insert: words + (after === '' && before.length > old[k]!.to ? '\n' : '') };
    if (at === 0) return { from: now[0]!.from, to: now[0]!.from, insert: words + below };
    const from = now[at - 1]!.to;
    if (at === now.length) return { from, to: from, insert: above + words };
    // 剩下的那截空是原来它上面的：放在空的下面，自己带上原来下面的。
    const [gap, next] = [after.slice(from, now[at]!.from), now[at]!.from];
    if (!own && gap === above && gap !== below) return { from: next, to: next, insert: words + below };
    return { from, to: own ? now[at]!.from : from, insert: above + words + (own ? below : '') };
  }
}
