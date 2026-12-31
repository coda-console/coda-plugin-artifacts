// 批注的位置跟着版本走：锚（anchor.mjs）记的位置在哪一版上都是准的，来了新的一版就照这一版改了哪几处平移。白板、文档、网页里的几个字共用，纯函数，视图里也能用。
//
// 规则：
//   一、改动在它外面，只平移；在它里面，跟着伸缩；整段没了、只剩下标点空白，就是没了。
//   二、例外只有一条：它自己、它那一句、它那一行，改前改后都正好只有一份的，就在那里（挪走了、比错了行）。没了以后，记着的这几样原样只回来一份，也认回来。
//   三、整份文字和以前某一版一字不差（撤销、恢复），就用那一版的位置。
// 改了哪几处：写的人说得准就用他的（spans.mjs），说不出才比两份文字，一层一层比：行 → 句（表格是格，网页是标签和标签之间的字）→ 词。
// 上一层认准了谁是谁才往里比，所以不会对到别的行、别的句子里去。比出来的、又没有例外那几样作证的位置，标上「推的」（soft），界面说「可能是这儿」。
//
// 锚上另有一个键 at 记这里要用的：{ soft?（位置是推的）, keys?（没了：凭它们认回来）, was?（以前几版的指纹和那时的位置） }；没了的还写 lost，旧版本也认得。
import { MAX_JSON, carry, digest, edged, fits, isAnchor, locate, makeAnchor, nearest, repeated, roomFor } from './anchor.mjs';
import { lineage, lines, mapEnd, mapStart, offsets, textHunks, tokenDiff, tokens } from './diff.mjs';
import { hunksOf, fits as whole } from './spans.mjs';

const LATER = 6; // 没了以后回来的，至少这么长才认：太短的到处都是
const KEY = 400; // 记着的一样最多这么长
const WIDE = 4000; // 一行很长时（整页写成一行的网页），只看它前后这么多字
const VERSIONS = 4; // 以前的位置最多记这么多版

const sentences = (text) => text.match(/^\s*\|/.test(text) ? /[^|]*\||[^|]+$/g : /[^。！？；!?;\n]*(?:[。！？；!?;\n]+|$)/g).filter(Boolean);
/** 一层一层怎么分：先分行，行里再怎么分。`many(行)`（可选）：一行里装着好几样，两行整个不像时不算一行改写成了另一行，接着往里比。 */
export const PROSE = [lines, sentences];

/** 两头一样的去掉，剩下的是换掉的：[开头几个字, 末尾几个字]。 */
function trimmed(was, now) {
  const most = Math.min(was.length, now.length);
  let head = 0;
  while (head < most && was.charCodeAt(head) === now.charCodeAt(head)) head += 1;
  let tail = 0;
  while (tail < most - head && was.charCodeAt(was.length - 1 - tail) === now.charCodeAt(now.length - 1 - tail)) tail += 1;
  return [head, tail];
}

const once = (make) => { let made; return () => (made ??= make()); };

/** 比两份文字：换了哪几处（写法同 diff.mjs 的 hunks）。 */
export function segments(before, after, levels = PROSE) {
  const [head, tail] = trimmed(before, after);
  const whole = { oldStart: head, oldEnd: before.length - tail, newStart: head, newEnd: after.length - tail };
  // 只是添了字、只是删了字、只是换掉一个词：就是那一处，不用比。跨着几句、挨着的字又一样的，说不清少的多的是哪一句，还得比。
  const [cut, added] = [before.slice(head, whole.oldEnd), after.slice(head, whole.newEnd)];
  const either = (one) => head > 0 && one.at(-1) === before[head - 1] && levels[1](one).length > 1;
  if (cut === '' && added === '') return [];
  if (added === '' ? !either(cut) : cut === '' ? !either(added) : tokens(cut).length <= 1) return [whole];
  const out = [];
  const put = (oldStart, oldEnd, newStart, newEnd) => (oldEnd > oldStart || newEnd > newStart) && out.push({ oldStart, oldEnd, newStart, newEnd });
  /** 一样换一样：两头没变的字（换行、列表记号、半个词）不算换掉的。 */
  const swap = (from, end, start, stop) => {
    const [same, alike] = trimmed(before.slice(from, end), after.slice(start, stop));
    put(from + same, end - alike, start + same, stop - alike);
  };
  const within = (a, b, at, to, depth) => {
    const split = levels[depth] ?? tokens;
    const [x, y] = [split(a), split(b)];
    const [p, q] = [offsets(x), offsets(y)];
    if (split === tokens) return tokenDiff(x, y).forEach((one) => swap(at + p[one.as], at + p[one.ae], to + q[one.bs], to + q[one.be]));
    // 改动的一片太大，比不过来：几行还是几行的，一行对一行（整份换了个词、重新缩进）；不然只看哪几片一样，别的算删了、新写的。
    const pairs = lineage(x, y) ?? (x.length === y.length ? x.map((_, n) => n) : null);
    if (!pairs) {
      for (const one of textHunks(a, b)) {
        put(at + one.oldStart, at + one.oldEnd, to + one.newStart, to + one.newStart);
        put(at + one.oldEnd, at + one.oldEnd, to + one.newStart, to + one.newEnd);
      }
      return;
    }
    const wordy = (list, from, end) => list.slice(from, end).filter((one) => one.trim() !== '').length;
    let [i, j] = [0, 0];
    for (let n = 0; n <= x.length; n += 1) {
      const m = n === x.length ? y.length : pairs[n];
      if (m < 0) continue;
      const [from, end, start, stop] = [at + p[i], at + p[n], to + q[j], to + q[m]];
      // 没有着落的几项：一项换一项是改写；多了少了的，分不清谁改成了谁，旧的是删了、新的是新写的。
      if (wordy(x, i, n) === 1 && wordy(y, j, m) === 1) {
        const [was, now] = [before.slice(from, end), after.slice(start, stop)];
        if (depth === 0 && (levels.many?.(was) || levels.many?.(now))) within(was, now, from, start, 1);
        else swap(from, end, start, stop);
      } else {
        put(from, end, start, start);
        put(end, end, start, stop);
      }
      if (n < x.length && x[n] !== y[m]) within(x[n], y[m], at + p[n], to + q[m], depth + 1);
      [i, j] = [n + 1, m + 1];
    }
  };
  within(before, after, 0, 0, 0);
  return out;
}

/**
 * 助手说的几处，常是整句整行地给：每处里面再细分。原来只是一句、细分下来什么都没留下的，就是这一句改写成了那几句。
 * 一处里几行都变了的，哪行变成哪行还是比出来的（`loose`）。
 */
function told(before, after, spans, levels, typed) {
  const segs = [];
  const loose = [];
  for (const { oldStart, oldEnd, newStart, newEnd } of hunksOf(spans)) {
    const [was, now] = [before.slice(oldStart, oldEnd), after.slice(newStart, newEnd)];
    if (was.trim().includes('\n')) loose.push([oldStart, oldEnd]);
    if (typed) {
      segs.push({ oldStart, oldEnd, newStart, newEnd });
      continue;
    }
    let inside = segments(was, now, levels);
    if (!blank(now) && levels[1](was).filter((part) => !blank(part)).length === 1 && !slide(was, now, { start: 0, end: was.length }, inside)) {
      const [head, tail] = trimmed(was, now);
      inside = [{ oldStart: head, oldEnd: was.length - tail, newStart: head, newEnd: now.length - tail }];
    }
    for (const one of inside) {
      segs.push({ oldStart: one.oldStart + oldStart, oldEnd: one.oldEnd + oldStart, newStart: one.newStart + newStart, newEnd: one.newEnd + newStart });
    }
  }
  return { segs, loose };
}

/**
 * 一段文字的一次改动，给 {@link drift} 用；很多条批注共用一份，比一遍就够。
 * `s`：写的人说的换了哪几处，没有、或套上去得不到 `after`（记录里坏了的）就比；`actor` 是 person 的是一下一下打出来的，照样用。
 */
export function changeOf(before, after, { s = null, actor = null, levels = PROSE } = {}) {
  const work = () => {
    if (!s || !whole(before, after, s)) return { segs: segments(before, after, levels), loose: [[0, before.length]] };
    return told(before, after, s, levels, actor === 'person');
  };
  return {
    before, after, levels,
    split: once(work),
    prints: { before: once(() => digest(before)), after: once(() => digest(after)) },
  };
}

const blank = (text) => !/[\p{L}\p{N}]/u.test(text); // 只剩空白、标点、列表记号
/** 一：旧文字里的一段到了新文字的哪里；没了回答 null。 */
export function slide(before, after, { start, end }, segs = segments(before, after)) {
  const at = { start: mapStart(segs, start), end: mapEnd(segs, end) };
  return at.end <= at.start || (blank(after.slice(at.start, at.end)) && !blank(before.slice(start, end))) ? null : at;
}

const only = (text, key) => { const at = text.indexOf(key); return at >= 0 && text.indexOf(key, at + 1) < 0 ? at : -1; };
const count = (text, key) => { let n = 0; for (let at = text.indexOf(key); at >= 0; at = text.indexOf(key, at + 1)) n += 1; return n; };
/** `key` 改前改后一样多吗。只有碰着改动的才会多会少：每处改动两头各多看差一个字就够一份的，挨得近的几处并着看。 */
function even(before, after, segs, key) {
  const part = (text, from, to) => count(text.slice(Math.max(0, from - key.length + 1), to + key.length - 1), key);
  let more = 0;
  for (let n = 0; n < segs.length;) {
    const first = segs[n];
    let last = first;
    for (n += 1; n < segs.length && segs[n].oldStart - last.oldEnd < key.length; n += 1) last = segs[n];
    more += part(after, first.newStart, last.newEnd) - part(before, first.oldStart, last.oldEnd);
  }
  return more === 0;
}
/** 二：它自己、它那一句、它那一行：[{ text, at（它在里面第几个字）, size }]，最后一个是那一行。 */
function keysOf(text, { start, end }, levels) {
  const [low, high] = [Math.max(0, start - WIDE), Math.min(text.length, end + WIDE)];
  const near = text.slice(low, high);
  const from = low + (start === low ? 0 : near.lastIndexOf('\n', start - low - 1) + 1);
  const stop = near.indexOf('\n', Math.max(start, end - 1) - low);
  const row = near.slice(from - low, stop < 0 ? near.length : stop);
  const wide = [[start, end]];
  const inside = (part, at) => at <= start && at + part.length >= end && wide.push([at + /^\s*/.exec(part)[0].length, at + part.trimEnd().length]);
  let at = from;
  for (const part of levels[1](row)) {
    inside(part, at);
    at += part.length;
  }
  inside(row, from);
  return wide.filter(([a, b], n) => a <= start && b >= end && !wide.slice(n + 1).some(([c, d]) => a === c && b === d)).map(([a, b]) => ({ text: text.slice(a, b), at: start - a, size: end - start }));
}
const found = (text, key) => { const at = only(text, key.text); return at < 0 ? null : { start: at + key.at, end: at + key.at + key.size }; };
/** 记进账里的一样：太长的只留它前后的一截。 */
function kept({ text, at, size }, most) {
  if (text.length <= most) return { text, at, size };
  const from = Math.max(0, Math.min(at - Math.floor(Math.max(0, most - size) / 2), text.length - most));
  return { text: text.slice(from, from + most), at: at - from, size };
}
/** 几样合起来不超过 `room`。 */
function keep(keys, room) {
  for (let most = KEY; ; most = Math.floor(most / 2)) {
    const all = keys.map((key) => kept(key, most));
    if (most < 32 || JSON.stringify(all).length <= room) return all;
  }
}

/** 走一版。回答 { start, end, soft? }，没了是 { keys }。 */
function move(at, { before, after, levels, split }) {
  const keys = keysOf(before, at, levels);
  const { segs, loose } = split();
  const next = slide(before, after, at, segs);
  const row = keys.at(-1);
  const soft = next && (at.soft || loose.some(([from, to]) => from <= at.end && to >= at.start));
  // 整行都没变，就在那里；一模一样的行多了、少了的，说不清哪行是它。
  if (next && after.startsWith(row.text, next.start - row.at)) return { ...next, soft: soft && !even(before, after, segs, row.text) ? soft : at.soft };
  const single = keys.filter((key) => only(before, key.text) >= 0);
  for (const key of single) {
    const there = found(after, key);
    if (there) return there;
  }
  if (!next) return { keys: single };
  return { ...next, soft };
}

/** 没了的，凭什么认回来；没记的用锚上现有的字。 */
const keysIn = ({ at, prefix, quote, tail, suffix, length = quote.length, twins, said, saidMore }) => at?.keys ?? [
  { text: `${prefix}${quote}${tail === undefined ? suffix : ''}`, at: prefix.length, size: length },
  ...(said !== undefined && saidMore === undefined && !twins ? [{ text: said, at: 0, size: said.length }] : []),
];
/** 旧版本记的没了，照它从前的规矩认：引文、不然当初的原话，原样回来，紧挨着的字也一字不差。改之前有没有、多短都不管。 */
const older = (text, anchor) => nearest(text, anchor)
  ?? (anchor.said !== undefined && anchor.saidMore === undefined ? nearest(text, { quote: anchor.said, prefix: anchor.prefix, suffix: anchor.suffix, start: anchor.start }) : null);
function back(before, after, anchor) {
  if (anchor.lost && !anchor.at) return older(after, anchor);
  for (const key of keysIn(anchor)) {
    const there = key.text.length >= LATER && !before.includes(key.text) ? found(after, key) : null;
    if (there) return there;
  }
  // 从前记的、改之前就认不出来：按它当初的认法再找一次。
  const there = anchor.lost ? null : locate(after, anchor, { lines: true });
  return there && there.how !== 'fuzzy' ? there : null;
}

/**
 * 锚在 `text` 里的哪里：{ start, end, soft? }，记的位置就是它。对不上的（从前记的、照别的一版建的）照引文认一次，凭相近的字猜的 how 是 fuzzy；
 * 没了、认不出回答 null。
 */
export function placeOf(text, anchor) {
  if (anchor.lost) return null;
  if (!fits(text, anchor)) return locate(text, anchor, { lines: true });
  return { start: anchor.start, end: anchor.start + (anchor.length ?? anchor.quote.length), ...(anchor.at?.soft ? { soft: true } : {}) };
}

/** 照 `text` 建的锚：本来就正好对得上的原样回来；对不上、认得出的在 `text` 上重新建一个；认不出回答 null。 */
export function anchorIn(text, anchor, room = MAX_JSON) {
  if (fits(text, anchor)) return anchor;
  const at = placeOf(text, anchor);
  return at && at.how !== 'fuzzy' ? carry(anchor, makeAnchor(text, at.start, at.end, roomFor({}, room))) : null;
}

/**
 * 这一版改动之后锚是什么样。回答 { anchor, touched（它的字变了、没了、回来了） }；只是平移的只有 start 不一样，不用动的原样回来。
 * `room`：锚的 JSON 最多多长（最少也要 900 左右）。
 */
export function drift(record, change, room = MAX_JSON) {
  const { before, after, prints } = change;
  if (!isAnchor(record) || before === after) return { anchor: record, touched: false };
  const anchor = record;
  if (!anchor.lost && !fits(before, anchor) && fits(after, anchor)) return { anchor, touched: false }; // 已经照改完的这份记了
  const words = (text, at) => text.slice(at.start, at.end);
  const at = placeOf(before, anchor);
  if (at?.how === 'fuzzy') return { anchor: record, touched: false }; // 从前记的，只凭相近的字猜得到：不动它，下一版再认
  const earlier = anchor.at?.was ?? [];
  const known = earlier.find(([print]) => print.startsWith(`${after.length}:`) && print === prints.after()); // 三
  const next = known ? { start: known[1], end: known[2], soft: known[3] === 1 } : at ? move(at, change) : back(before, after, anchor);
  if (!next) return { anchor: anchor.lost ? record : { ...anchor, lost: true }, touched: false };
  const soft = next.soft === true;
  const same = at !== null && !next.keys && words(after, next) === words(before, at);
  const kin = same && soft === (at.soft === true);
  if (kin && fits(after, anchor, next.start) && (edged(after, anchor, next) || !edged(before, anchor, at))) return { anchor: next.start === anchor.start ? record : { ...anchor, start: next.start }, touched: false };
  const was = (at && !kin ? [...earlier, [prints.before(), at.start, at.end, at.soft ? 1 : 0]] : earlier).slice(-VERSIONS);
  const notes = { ...(soft ? { soft } : {}), ...(next.keys ? { keys: keep(next.keys, room / 2) } : {}), ...(was.length > 0 ? { was } : {}) };
  // 没了的留着没之前的样子。
  const made = carry(anchor, next.keys ? makeAnchor(before, at.start, at.end, roomFor(notes, room)) : makeAnchor(after, next.start, next.end, roomFor(notes, room)));
  return { anchor: { ...made, ...(next.keys ? { lost: true } : {}), ...(Object.keys(notes).length > 0 ? { at: notes } : {}) }, touched: !same };
}

/** 锚在这段字里站得怎么样：{ at（没了为 null）, gone?, sure?（likely 是推的，guess 是凭相近的字猜的） }。 */
export function standing(text, anchor) {
  const at = placeOf(text, anchor);
  return { at, ...(at ? {} : { gone: true }), ...(at?.how === 'fuzzy' ? { sure: 'guess' } : at?.soft ? { sure: 'likely' } : {}) };
}

/**
 * 几个字跟着它所在的那一段走一步：{ anchor, touched, gone?, sure?, twins?, missed? }，各项的意思同 formats/index.mjs 的 follow；不用换的 anchor 是传进来的那个。
 * `old` 是 null：那时没有这一段，现在原样在原处的不动；是 undefined：不知道改之前，照 `now` 重认一次。`change()`：这次改动（{@link changeOf}），很多处共用一份时给。
 */
export function stepWords(anchor, old, now, change = () => changeOf(old ?? '', now)) {
  const { anchor: next, touched } = old === undefined ? { anchor: anchorIn(now, anchor), touched: false }
    : old === null && fits(now, anchor) ? { anchor, touched: true } : drift(anchor, change());
  if (next === null) return { anchor, touched, missed: true };
  const { gone, sure } = standing(now, next);
  const twins = !gone && repeated(now, next) && (next !== anchor || typeof old !== 'string' || !repeated(old, anchor));
  return { anchor: next, touched, ...(gone ? { gone } : {}), ...(sure ? { sure } : {}), ...(twins ? { twins } : {}) };
}
