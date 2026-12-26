// 改动前后，旧的一段字到哪去了：还在、改写成了别的，还是删掉了。纯函数，视图里也能用。锚跟着改动走时用（anchor.mjs 的 follow）。
//
// 只按改动段换算位置（diff.mjs 的 mapStart、mapEnd）分不出最后两样：一段删掉、挨着的一段又补了半句，两处连成一片，
// 换算出来的正是那半句。所以先认行：旧的哪一行成了新的哪一行，指着的那段字只能落在
// - 它自己那一行里，或者
// - 没有主的一行里（这次新写出来的，可以算它改写成的），或者
// - 并进了别的行、可字还是它自己的那几个里。
// 都没有就是删掉了。行认准了，在那一行里再按句（表格按格）认一遍。它自己那一行挪走了的，原处没有主的新行不算它。
import { lineage, lines, mapEnd, mapStart, textHunks, tokens } from './diff.mjs';

const CLOSE = 0.4; // 对着的两行有这么像，就是同一行改了几个字
const MOVED = 0.6; // 挪到了别处的要更像一点
const MOST = 4000; // 找挪走的行时最多比这么多对

/** 有意思的字：标点、空格、列表和标题的记号哪一行都有，不能凭它们说两行像。 */
const words = (text) => tokens(text).filter((token) => /[\p{L}\p{N}]/u.test(token));
/** `piece` 里的字有多少是 `source` 里有的（0–1）。 */
function borrowed(piece, source) {
  const count = new Map();
  for (const word of source) count.set(word, (count.get(word) ?? 0) + 1);
  let shared = 0;
  for (const word of piece) {
    const left = count.get(word) ?? 0;
    if (left > 0) count.set(word, left - 1);
    if (left > 0) shared += 1;
  }
  return piece.length === 0 ? 0 : shared / piece.length;
}
const isRow = (text) => /^\s*\|/.test(text); // 表格的一行
/** 表格里一行叫什么：第一格的字。不是表格的行、第一格还没写完的是 ''。 */
export const rowName = (row) => /^\s*\|\s*([^|]*[^|\s])\s*\|/.exec(row)?.[1] ?? '';

/** 表格里各行叫什么：每个名字下面是哪几样后面几格（几张表可以有同名的行）、每样后面几格在哪几个名字下面、同一张表里重了的名字。 */
function namesOf(list) {
  const [under, whose, twice] = [new Map(), new Map(), new Set()];
  const put = (map, key, value) => map.set(key, (map.get(key) ?? new Set()).add(value));
  let table = new Set();
  for (const row of list) {
    const name = rowName(row);
    if (!isRow(row)) table = new Set();
    if (name === '') continue;
    const cells = row.slice(row.indexOf(name) + name.length).trim();
    if (table.has(name)) twice.add(name);
    table.add(name);
    put(under, name, cells);
    put(whose, cells, name);
  }
  return { under, whose, twice };
}
/**
 * 说得准的行名：两边都有、一张表里只有一行叫它，后面几格也没有原样换到别的名字下面（编号重排、行改了名）。
 * 这样的名字认定同一行；别的（是／否、序号）只当两行更像一点。
 */
function firmNames(olds, news) {
  const [was, now] = [namesOf(olds), namesOf(news)];
  const kept = (name, here, there) => [...here.under.get(name)].every((cells) => [...(there.whose.get(cells) ?? [])].every((other) => here.whose.get(cells).has(other)));
  return new Set([...was.under.keys()].filter((name) => now.under.has(name) && !was.twice.has(name) && !now.twice.has(name) && kept(name, was, now) && kept(name, now, was)));
}

function likeness(olds, news) {
  const known = new Map();
  const of = (text) => known.get(text) ?? known.set(text, words(text)).get(text);
  const firm = firmNames(olds, news);
  return (one, other) => {
    const [name, its] = [rowName(one), rowName(other)];
    if (name !== its && (firm.has(name) || firm.has(its))) return 0;
    const [a, b] = [of(one), of(other)];
    if (a.length === 0 || b.length === 0) return 0;
    const like = (2 * borrowed(a, b) * a.length) / (a.length + b.length);
    if (name === '' || name !== its) return like;
    // 几行同名的，还看后面几格哪一行更像。
    return firm.has(name) ? 1 + like : (1 + like) / 2;
  };
}

const spread = (parts) => {
  let at = 0;
  return parts.map((text) => ({ text, start: at, end: (at += text.length), wordy: words(text).length > 0 }));
};
const rows = (text) => spread(lines(text));
/** 一行里的句子；表格的一行是一格一格的。 */
const sentences = (text) => spread(text.match(isRow(text) ? /[^|]*\||[^|]+$/g : /(?:[^。！？；!?;.]|[!?;.](?!\s))*(?:[。！？；]+|[!?;.](?=\s))[”’」』）)]*|(?:[^。！？；!?;.]|[!?;.](?!\s))+$/g) ?? []);

/** 每一项（不看头尾空白）有几份。 */
function timesOf(list) {
  const times = new Map();
  for (const { text } of list) times.set(text.trim(), (times.get(text.trim()) ?? 0) + 1);
  return times;
}

/**
 * 旧的每一项成了新的哪一项：`to`（-1 是没有着落）、`from`（新的每一项原来是谁，-1 是没有主的）；`inOrder` 是先后没变的那些，不含挪走的。
 * 改动太大比不过来回答 null。`theirs`：新的里已经知道是别人的那几项，不和谁对。
 */
function family(a, b, theirs = null) {
  const [olds, news] = [a, b].map((list) => list.map((one) => one.text));
  const like = likeness(olds, news);
  // 两边都只有一份、一字不差的还是它自己：两项都是这样，再像也不是谁改成了谁。
  // 只有一项是的不拦：可能是这一项改成了那一项原来的样子。表格的行照行名认，不走这里。
  const [was, now] = [a, b.filter((one) => !theirs?.(one.text))].map(timesOf);
  const still = (text) => !isRow(text) && was.get(text.trim()) === 1 && now.get(text.trim()) === 1;
  const close = (one, other) => {
    if (one.trim() !== other.trim() && still(one) && still(other)) return 0;
    const value = like(one, other);
    return value >= CLOSE ? value : 0;
  };
  const inOrder = lineage(olds, news, close)?.map((j) => (j >= 0 && theirs?.(news[j]) ? -1 : j)) ?? null;
  if (inOrder === null) return null;
  const to = [...inOrder];
  const from = new Array(b.length).fill(-1);
  to.forEach((j, i) => j >= 0 && (from[j] = i));
  const pair = (i, j) => {
    if (to[i] < 0 && from[j] < 0) [to[i], from[j]] = [j, i];
  };
  const left = () => [a.flatMap((one, i) => (one.wordy && to[i] < 0 ? [i] : [])), b.flatMap((one, j) => (one.wordy && from[j] < 0 && !theirs?.(one.text) ? [j] : []))];
  let [lost, fresh] = left();
  // 挪走的：一字不差的先认，再认改过几个字的。
  for (const i of lost) for (const j of fresh) if (olds[i].trim() === news[j].trim()) pair(i, j);
  [lost, fresh] = left();
  if (lost.length * fresh.length <= MOST) {
    lost.flatMap((i) => fresh.map((j) => ({ i, j, like: like(olds[i], news[j]) }))).filter((one) => one.like >= MOVED).sort((x, y) => y.like - x.like).forEach(({ i, j }) => pair(i, j));
  }
  return { to, from, inOrder };
}

/** 两段重合的那一截；不重合的是空的（end ≤ start）。 */
const common = (one, { start, end }) => ({ start: Math.max(one.start, start), end: Math.min(one.end, end) });
const meets = (one, span) => common(one, span).end > common(one, span).start;
/** 挨着排的几项里，第一个过了 `at` 的是第几项。 */
function reaching(list, at) {
  let [low, high] = [0, list.length];
  while (low < high) {
    const middle = (low + high) >> 1;
    if (list[middle].end > at) high = middle;
    else low = middle + 1;
  }
  return low;
}
const filled = (text, span) => span !== null && span.end > span.start && text.slice(span.start, span.end).trim() !== '';

/**
 * 旧文字里的一段 `was` 在改动之后是哪一段：回答 { start, end }，删掉了回答 null。
 * `found`：照改动段换算到的地方（可以是 null），这里核对它轮不轮得到这一段。
 * `pieces`：改的人明确指出的几处（{ oldStart, oldEnd, newStart, newEnd }）。有一处只换了它这一行的字，就是改写，不用再认。
 * `hunks`：整份的改动段。
 */
export function fate(before, after, was, found, pieces = [], hunks = textHunks(before, after)) {
  const quote = words(before.slice(was.start, was.end));
  // 指着的只有标点、空格：没有字可认。
  if (quote.length === 0) return found;
  const at = trace(before, after, was, found, { pieces, quote, split: rows });
  return at && leftBehind(before, after, was, at, hunks) ? null : at;
}

/**
 * 指着的那段整个落在只删不添的改动里，同一次又把两行接成了一行：认到的 `at` 是那一行里本来就有的字时，不是它改写成的，它没了。
 * 原处换上了新字的不算；原话一字不差、份数也没少的是挪了地方，也不算（少了的，剩下那份是人家的）。
 */
function leftBehind(before, after, was, at, hunks) {
  if (!hunks.some((hunk) => hunk.newStart === hunk.newEnd && hunk.oldStart <= was.start && hunk.oldEnd >= was.end)) return false;
  const lineOf = (text, { start, end }) => {
    const last = text.indexOf('\n', Math.max(start, end - 1));
    return { start: start > 0 ? text.lastIndexOf('\n', start - 1) + 1 : 0, end: last < 0 ? text.length : last };
  };
  // 换行没了（可以换成逗号之类的）、前后又都还有字，才是接成了一行。
  const landed = lineOf(after, at);
  if (!hunks.some((hunk) => hunk.newStart > landed.start && hunk.newEnd < landed.end && before.slice(hunk.oldStart, hunk.oldEnd).includes('\n'))) return false;
  const own = before.slice(was.start, was.end).trim();
  if (after.slice(at.start, at.end).trim() === own && after.split(own).length >= before.split(own).length) return false;
  const row = lineOf(before, was);
  const inside = (from, to) => after.slice(Math.max(from, at.start), Math.max(from, at.start, Math.min(to, at.end)));
  if (hunks.some((hunk) => hunk.oldStart <= row.end && hunk.oldEnd >= row.start && words(inside(hunk.newStart, hunk.newEnd)).length > 0)) return false;
  // 改动段之间没动过的那些里，有没有落在 `at` 里的字。
  return [...hunks, { newStart: after.length }].some((hunk, n) => inside(hunks[n - 1]?.newEnd ?? 0, hunk.newStart).trim() !== '');
}

// 一次改动要问好几条批注：整份按行比过的记着最近一次。
let latest = null;
function compared(before, after, split, theirs) {
  if (split === rows && latest?.before === before && latest.after === after) return latest;
  const [a, b] = [split(before), split(after)];
  const one = { before, after, a, b, kin: family(a, b, theirs) };
  if (split === rows) latest = one;
  return one;
}

function trace(before, after, was, found, { pieces, quote, split, theirs = null }) {
  const { a, b, kin } = compared(before, after, split, theirs);
  const touching = (list, span) => {
    const found = [];
    for (let n = reaching(list, span.start); n < list.length && list[n].start < span.end; n += 1) {
      const { start, end } = common(list[n], span);
      const text = end > start && list[n].wordy ? words((list === a ? before : after).slice(start, end)) : [];
      if (text.length > 0) found.push({ n, text });
    }
    return found;
  };
  const mine = touching(a, was).map((one) => one.n);
  if (mine.length === 0 || !kin) return found;
  const [first, last] = [mine[0], mine.at(-1)];
  const isMine = (n) => n >= first && n <= last;
  const own = before.slice(was.start, was.end).trim();
  const count = (text) => text.split(own).length - 1;
  // 原话一字不差就在换算到的地方，前后都只有这一份。要数两份全文，用到才算，只算一次。
  let whole;
  const standing = () => (whole ??= found !== null && after.slice(found.start, found.end).trim() === own && count(before) === 1 && count(after) === 1);
  // 新的第 n 项里的这几个字能不能算它的。
  const fits = ({ n, text }) => {
    if (theirs?.(b[n].text)) return false;
    const owner = kin.from[n];
    // 并进了别的行、那一行里又有一句很像的：原话还在（standing）就是它。
    return owner < 0 || isMine(owner) || (borrowed(text, quote) >= 0.6 && borrowed(text, quote) > borrowed(text, words(a[owner].text))) || standing();
  };
  // 这一处有没有盖住别人的字：别的行，或者同一行里别的句子（表格是别的格）。盖住了就说不准换的是谁，照下面的认。
  const beside = mine.length === 1 ? sentences(a[first].text).map((one) => ({ ...one, start: a[first].start + one.start, end: a[first].start + one.end })).filter((one) => !meets(one, was)) : [];
  const mineOnly = (piece) => [...a.filter((one, n) => !isMine(n)), ...beside].every((one) => !one.wordy || !meets(one, { start: piece.oldStart, end: piece.oldEnd }));
  if (pieces.some((piece) => piece.oldStart < was.end && piece.oldEnd > was.start && mineOnly(piece) && filled(after, { start: piece.newStart, end: piece.newEnd }))) return found;
  const settle = (span) => narrow(before, after, was, span, { a, b, kin, mine, quote, split });

  const homes = mine.map((n) => kin.to[n]).filter((n) => n >= 0);
  const landed = filled(after, found) ? touching(b, found) : [];
  const kept = landed.filter(fits);
  if (homes.length > 0) {
    // 换算到了没有主的几行上（拆成了两行）也算。除非那几个字还在自己那一行里、或者更像是在那里（那一行挪走了），换算到的地方又没有原话：
    // 那几行就是原处新写的，和它没关系。一样的话本来有几份、现在少了的不这样看：剩下的可能是另一份。
    const stands = (list) => list.some((n) => b[n].text.includes(own));
    const share = (list) => borrowed(quote, list.flatMap((n) => words(b[n].text)));
    const there = kept.map((one) => one.n);
    const stayed = () => !stands(there) && (stands(homes) ? count(after) >= count(before) : share(homes) >= CLOSE && share(there) < CLOSE);
    if (kept.length > 0 && (homes.some((n) => there.includes(n)) || (kept.length === landed.length && !stayed()))) return settle(clip(b, kept, found));
    // 换算到了别的行上：就在它自己那一行里比一遍。
    const [from, to] = [mine.find((n) => kin.to[n] >= 0), Math.min(...homes)];
    const hunks = textHunks(a[from].text, b[to].text);
    const start = b[to].start + mapStart(hunks, Math.max(0, was.start - a[from].start));
    const end = b[to].start + mapEnd(hunks, Math.min(a[from].text.trimEnd().length, was.end - a[from].start));
    if (filled(after, { start, end })) return settle({ start, end });
    // 按字比，那一句是没了；几句换了先后时它其实还在：按句再认。那一行里有两份一样的不认，说不准剩下的是哪一份。
    if (split !== rows || mine.length !== 1 || count(a[from].text) !== 1) return null;
    return within({ a, b, kin }, from, to, was, null, quote);
  }
  if (kept.length === 0) return null;
  // 没有着落：看同一片里新写出来的几行够不够分。旧的几行都没有着落、新的又比它们少，分不清是哪一行改写成的、哪一行删了，
  // 就当删了：说错了，账没动，恢复旧版、把话写回来都还认得；反过来认错，账上换成一句不相干的话，再也回不来。
  // 字还是它自己的（并进了别的行）不用分。整行都重写了的，里面的句子不分：那一行就是它改写成的。
  const span = clip(b, kept, found);
  if (borrowed(words(after.slice(span.start, span.end)), quote) >= 0.6) return settle(span);
  if (split === sentences && kin.to.every((n) => n < 0)) return span;
  const gap = between(kin.inOrder, first, last, b.length);
  const others = a.filter((one, n) => one.wordy && kin.to[n] < 0 && !isMine(n) && n > gap.low && n < gap.high).length;
  const written = b.filter((one, n) => one.wordy && kin.from[n] < 0 && n > gap.from && n < gap.to).length;
  return written > others ? settle(span) : null;
}

/** 只留 `kept` 那几项里的一截。 */
const clip = (b, kept, span) => ({ start: Math.max(span.start, b[kept[0].n].start), end: Math.min(span.end, b[kept.at(-1).n].end) });

/** 前后最近的两个有着落的邻居之间：旧的从 low 到 high，新的从 from 到 to（都不含两头）。 */
function between(inOrder, first, last, length) {
  let [low, high] = [first - 1, last + 1];
  while (low >= 0 && inOrder[low] < 0) low -= 1;
  while (high < inOrder.length && inOrder[high] < 0) high += 1;
  return { low, high, from: low < 0 ? -1 : inOrder[low], to: high < inOrder.length ? inOrder[high] : length };
}

/**
 * 旧的第 `from` 行成了新的第 `to` 行：在这一行里按句（表格按格）认。`found` 是换算到的地方，可以是 null。
 * 别的旧行并进来的句子不是没有主的：它们在旧文字里原样有，只是不在这一行。这一行里也有一样的一句时看份数：新的里不多出来，就都是人家的。
 */
function within({ a, b, kin }, from, to, was, found, quote) {
  const [row, home] = [a[from], b[to]];
  const spoken = (text) => sentences(text).filter((one) => one.wordy).map((one) => one.text.trim());
  const count = (list, text) => list.filter((one) => one === text).length;
  const joined = isRow(home.text) ? [] : a.filter((one, n) => n !== from && one.wordy && (kin.to[n] < 0 || kin.to[n] === to));
  const said = joined.length > 0 ? spoken(home.text) : [];
  const [mine, their] = [spoken(row.text), joined.filter((one) => said.some((text) => one.text.includes(text))).flatMap((one) => spoken(one.text))];
  const others = new Set(said.filter((text) => their.includes(text) && (!mine.includes(text) || count(said, text) <= count(their, text))));
  const inRow = (one, span) => ({ start: Math.max(0, span.start - one.start), end: Math.min(one.text.length, span.end - one.start) });
  const theirs = others.size > 0 ? (text) => others.has(text.trim()) : null;
  const inside = trace(row.text, home.text, inRow(row, was), found && inRow(home, found), { pieces: [], quote, split: sentences, theirs });
  return inside && { start: home.start + inside.start, end: home.start + inside.end };
}

/** 行认准了，指着的只是那一行里的几个字时，在那一行里按句再认一遍。 */
function narrow(before, after, was, span, { a, b, kin, mine, quote, split }) {
  if (split !== rows || mine.length !== 1) return span;
  const row = a[mine[0]];
  const start = Math.max(was.start, row.start);
  const end = Math.min(was.end, row.end);
  if (words(row.text).length === words(before.slice(start, end)).length) return span;
  const homes = b.flatMap((one, n) => (meets(one, span) ? [n] : []));
  return homes.length === 1 ? within({ a, b, kin }, mine[0], homes[0], was, span, quote) : span;
}
