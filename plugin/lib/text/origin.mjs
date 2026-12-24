// 文字面板采纳之后再调从哪里算起（docs/runtime.md 第 4.5 节；白板的那一份按元素认，这里按差异认）：
// 现在的字，只把那次采纳改到的几处换回采纳前的。别处后来改过的留着；那几处自己又被改过（别人改的、自己改的、撤销了），
// 就没有「采纳前」可回，从现在的字算。
//
// 「几处」是采纳前后按差异认出来的改动段：先按行，改动的那一块里把相像的行配成对，配上的再按词比。所以同一段里别的句子
// 改过不算改到这一处，删掉一行也不会让下一段被认成删了重写。纯函数，不引 node: 模块。
import { charFrom, charUpTo, diff, lines, tokenDiff, tokens, whole, wordwise } from './diff.mjs';

/**
 * 一次采纳：`before` 是这块面板动手之前这几处的样子（连着采纳过几次的，各处都取第一次之前的），`after` 是写进去的整份。
 * `over` 是这一次写在哪份上（和 `before` 不同时才记）：它自己改到的几处后来被改过，这次采纳也就不立了——
 * 包括拉回原样的那一次，它的 `before` 和 `after` 可以一字不差，撤销它只能从这里认出来。
 */
export function adoptionOf({ version, inputs }, before, after, earlier) {
  const origin = earlier ? startOf(earlier, before) : before;
  return { version, inputs, before: origin, after, ...(origin === before ? {} : { over: before }) };
}

// 按行比时空行哪儿都一样，常被拿来当锚点：一处删一段、一处插一段，会认成把后一段改写成了新插的那段。
const BLANK = /^[ \t]*\r?\n?$/;
/**
 * 按行比，空行跟着它前面那一行算（只用来认对应行，内容照旧）。不用 diff.mjs 的 lineDiff：它只把挨着的几处在块内重新对齐，
 * 找回「改到了哪几处」时仍会认错段。
 */
function paragraphDiff(a, b) {
  const keyed = (list) => {
    let last = '';
    return list.map((line) => (BLANK.test(line) ? `\0${last}${line}` : (last = line)));
  };
  // 这样认出的改动段两头可能带着一字不差的空行，去掉：冲突和记号照旧只落在真改了的行上。
  return diff(keyed(a), keyed(b)).map(({ as, ae, bs, be }) => {
    while (ae > as && be > bs && a[ae - 1] === b[be - 1]) [ae, be] = [ae - 1, be - 1];
    while (ae > as && be > bs && a[as] === b[bs]) [as, bs] = [as + 1, bs + 1];
    return { as, ae, bs, be };
  }).filter(({ as, ae, bs, be }) => ae > as || be > bs);
}

const ALIKE = 0.4; // 两行的相邻字对有这么多是共有的，才算同一行改出来的
const ENDS = 8; // 或者头尾一字不差的部分加起来有这么长（一行里换了整整一句，别的句子还在）
const MAX_PAIRS = 40_000; // 改动块两边的行数之积超过它就不配对了，整块换

const pairsIn = (line) => {
  const found = new Set();
  const bare = line.trimEnd();
  for (let i = 0; i < Math.max(1, bare.length - 1); i += 1) found.add(bare.slice(i, i + 2));
  return found;
};
const likeness = (a, b) => {
  let shared = 0;
  for (const one of a) if (b.has(one)) shared += 1;
  return (2 * shared) / (a.size + b.size);
};
/** 两行开头、结尾各有多长一字不差（不算行末的换行和空白）。 */
const ends = (one, other) => {
  const [a, b] = [one.trimEnd(), other.trimEnd()];
  const most = Math.min(a.length, b.length);
  let head = 0;
  while (head < most && a[head] === b[head]) head += 1;
  let tail = 0;
  while (tail < most - head && a[a.length - 1 - tail] === b[b.length - 1 - tail]) tail += 1;
  return head + tail;
};

const empty = (line) => line.trim() === '';
const UNIT = /[\p{L}\p{N}_]/u; // 数和词里的字
const PAIR = 8; // 对上一行抵得上多留住几个字：两边行数一样时按先后一行对一行，不当成删一行、又插一行
const LABEL = 40; // 开头的名目一样（「地点：」）抵得上多留住这么多字：内容整个换掉了，也还是那一行
const labelOf = (line) => /^[^：:。]{1,12}[：:]/.exec(line)?.[0];

// 改动块里哪一行改成了哪一行：[[from 的下标, to 的下标]]，两边都从前到后。看留住了多少字，头尾没动的算两遍（改的多是中间一句）。
function aligned(from, to) {
  if (from.length * to.length > MAX_PAIRS) return [];
  const [a, b] = [from.map(pairsIn), to.map(pairsIn)];
  const labels = [from.map(labelOf), to.map(labelOf)];
  const worth = a.map((one, i) => b.map((other, j) => {
    if (empty(from[i]) || empty(to[j])) return from[i] === to[j] ? 0.1 : 0;
    const same = ends(from[i], to[j]);
    const alike = likeness(one, other);
    const [mine, theirs] = [labels[0][i], labels[1][j]];
    if (mine && theirs && mine !== theirs && alike < ALIKE && same < ENDS) return 0;
    return PAIR + (mine && mine === theirs ? LABEL : 0) + same + Math.max(same, (alike * (from[i].length + to[j].length)) / 2);
  }));
  const best = Array.from({ length: from.length + 1 }, () => new Float64Array(to.length + 1));
  for (let i = from.length - 1; i >= 0; i -= 1) {
    for (let j = to.length - 1; j >= 0; j -= 1) {
      best[i][j] = Math.max(best[i + 1][j], best[i][j + 1], worth[i][j] > 0 ? worth[i][j] + best[i + 1][j + 1] : 0);
    }
  }
  const out = [];
  for (let i = 0, j = 0; i < from.length && j < to.length;) {
    if (worth[i][j] > 0 && best[i][j] === worth[i][j] + best[i + 1][j + 1]) out.push([i++, j++]);
    else if (best[i][j] === best[i + 1][j]) i += 1;
    else j += 1;
  }
  return out;
}

/**
 * 两份按行的改动块，连同块里哪一行改成了哪一行：[{ as, ae, bs, be, pairs: [[块内旧下标, 块内新下标]] }]。
 * 没配上的旧行是删掉的，没配上的新行是多出来的。`a`、`b` 是两份的行（lines()）。看效果时的记号也用它（marks.mjs）。
 */
export function alignedBlocks(a, b) {
  // 只隔着空行的几处并成一块：空行哪儿都一样，按行比时常拿它当锚点，把同一段的前后两版拆到两块里。
  const blocks = [];
  for (const hunk of paragraphDiff(a, b)) {
    const last = blocks.at(-1);
    if (last && a.slice(last.ae, hunk.as).every((line) => line.trim() === '')) Object.assign(last, { ae: hunk.ae, be: hunk.be });
    else blocks.push({ ...hunk });
  }
  return blocks.map((block) => ({ ...block, pairs: aligned(a.slice(block.as, block.ae), b.slice(block.bs, block.be)) }));
}

// 一行里改了哪几段。两行不怎么像的，头尾没动的留着，中间整个算换掉：按词比出来的都是碰巧相同的字。
function within(was, is) {
  const [x, y] = [tokens(was), tokens(is)];
  if (likeness(pairsIn(was), pairsIn(is)) >= ALIKE || ends(was, is) >= ENDS) return { x, y, hunks: tokenDiff(x, y).map((hunk, k, all) => bySentence(x, y, hunk, all[k - 1], all[k + 1])) };
  let [as, ae, be] = [0, x.length, y.length];
  while (as < ae && as < be && x[as] === y[as]) as += 1;
  while (ae > as && be > as && x[ae - 1] === y[be - 1]) [ae, be] = [ae - 1, be - 1];
  return { x, y, hunks: [{ as, ae, bs: as, be }] };
}

// 只插入、只删除的一段挪到正好是整句：「附一。附二。」删掉后一句，删的是「附二。」，不是「一。附」。
const STOP = /[。！？；.!?;\n]$/;
function bySentence(x, y, hunk, before, after) {
  const removed = hunk.bs === hunk.be;
  if (!removed && hunk.as !== hunk.ae) return hunk;
  const [list, from, to] = removed ? [x, hunk.as, hunk.ae] : [y, hunk.bs, hunk.be];
  const sentence = (by) => STOP.test(list[to + by - 1]) && (from + by === 0 || STOP.test(list[from + by - 1]));
  const moved = (by) => ({ as: hunk.as + by, ae: hunk.ae + by, bs: hunk.bs + by, be: hunk.be + by });
  if (sentence(0)) return hunk;
  const low = Math.max((before?.ae ?? -1) + 1 - hunk.as, (before?.be ?? -1) + 1 - hunk.bs);
  const high = Math.min((after?.as ?? x.length + 1) - 1 - hunk.ae, (after?.bs ?? y.length + 1) - 1 - hunk.be);
  for (let by = 1; by <= high && list[from + by - 1] === list[to + by - 1]; by += 1) if (sentence(by)) return moved(by);
  for (let by = -1; by >= low && list[from + by] === list[to + by]; by -= 1) if (sentence(by)) return moved(by);
  return hunk;
}

// 从 `from` 到 `to` 要换掉的几段 [{ start, end, text }]，坐标是 `from` 的，从前到后。按整个数、整个词算（diff.mjs 的 wordwise）：
// 把一个数接长了是换掉它，在它旁边添单位不是。
function editsOf(from, to) {
  const [a, b] = [lines(from), lines(to)];
  const starts = [0];
  for (const line of a) starts.push(starts.at(-1) + line.length);
  const out = [];
  const replace = (start, end, text) => (start < end || text !== '') && out.push({ start, end, text });
  // 换掉几整行。只插、只删的，段落带的是它后面的空行：不然插一段、删一段，时而算在前一段后面，时而算在后一段前面。
  const rows = (as, ae, bs, be) => {
    if (as === ae) while (bs < be && empty(b[bs]) && a[ae] === b[bs] && b[be] === b[bs]) [as, ae, bs, be] = [as + 1, ae + 1, bs + 1, be + 1];
    else if (bs === be) while (empty(a[as]) && a[ae] === a[as] && b[be] === a[as]) [as, ae, bs, be] = [as + 1, ae + 1, bs + 1, be + 1];
    replace(starts[as], starts[ae], b.slice(bs, be).join(''));
  };
  for (const block of alignedBlocks(a, b)) {
    let i = block.as;
    let j = block.bs;
    for (const [pi, pj] of [...block.pairs.map(([p, q]) => [block.as + p, block.bs + q]), [block.ae, block.be]]) {
      rows(i, pi, j, pj);
      if (pi < block.ae) {
        const { x, y, hunks } = within(a[pi], b[pj]);
        const at = [starts[pi]];
        for (const token of x) at.push(at.at(-1) + token.length);
        for (const hunk of hunks) {
          // 数字和单位算在一个词里比出来的，两头一样的字不算换。
          const text = y.slice(hunk.bs, hunk.be).join('');
          let [start, end, head, tail] = [at[hunk.as], at[hunk.ae], 0, text.length];
          for (let one; start < end && head < tail && UNIT.test((one = charFrom(text, head))) && charFrom(from, start) === one; ) [start, head] = [start + one.length, head + one.length];
          for (let one; start < end && head < tail && UNIT.test((one = charUpTo(text, tail))) && charUpTo(from, end) === one; ) [end, tail] = [end - one.length, tail - one.length];
          replace(start, end, text.slice(head, tail));
        }
      }
      i = pi + 1;
      j = pj + 1;
    }
  }
  return wordwise(from, out.map(({ start, end, text }) => ({ from: start, to: end, insert: text }))).map((one) => ({ start: one.from, end: one.to, text: one.insert }));
}

// 后来的一处改动有没有碰到采纳改到的一处（都是「采纳后」里的坐标）。只挨着不算；删掉的地方（空段）要正好插在那里、或把那里包住才算。
function touches(spot, later) {
  if (spot.start === spot.end) return (later.start < spot.start && later.end > spot.start) || (later.start === spot.start && later.end === spot.start);
  if (later.start === later.end) return later.start > spot.start && later.start < spot.end;
  return later.start < spot.end && later.end > spot.start;
}

// 采纳删掉的是结尾那一段时，后来在文末另加的字是别处：只是接在后面，除非加的就是删掉的那段（撤销、贴回来）。
const appended = (spot, later, length) => spot.start === length && spot.end === length && later.start === length && later.end === length && !later.text.includes(spot.text.trim());

// 换回采纳前：在「采纳后」这份上，改回去的几段和后来改的几段互不相碰，就两组一起套上。相碰（含撤销过：后来的改动正是改回去那组）回答 null。
// 文末补一个空行，让每一段都是「字加空行」：不然删、插结尾那一段时，和前一段要抢同一个空行，认成碰上了。
const padded = (text) => (/(^|[^\r\n])\r?\n$/.test(text) ? text + (text.endsWith('\r\n') ? '\r\n' : '\n') : text);
const unpadded = (result, was) => (padded(was) !== was ? result.replace(/(\r?\n)\r?\n$/, '$1') : result);

// 紧挨着有一模一样的一份（「附又。附又。」、同一段插了两遍），采纳的是哪一份分不清：其中一份没被动过，就认那一份。
function twin(full, spot, taken) {
  const words = full.slice(spot.start, spot.end) || spot.text;
  if (spot.start !== spot.end && spot.text !== '') return undefined;
  for (const way of [1, -1]) {
    for (let by = way * words.length; ; by += way * words.length) {
      const [start, end] = [spot.start + by, spot.end + by];
      // 挪过去的那一截和它一字不差，换回去的结果才一样。
      const from = way > 0 ? start + (spot.end - spot.start) - words.length : start;
      if (from < 0 || full.slice(from, from + words.length) !== words) break;
      const other = { ...spot, start, end };
      if (!taken(other)) return other;
    }
  }
  return undefined;
}

// 一次采纳改到的几处：正文每变一次都要问，采纳本身不变，只算一回。
const known = new WeakMap();
function spotsOf(adoption) {
  if (!known.has(adoption)) {
    const { before, after, over } = adoption;
    const full = padded(after);
    known.set(adoption, { before, after, over, full, spots: editsOf(full, padded(before)), own: over === undefined ? [] : editsOf(full, padded(over)) });
  }
  const kept = known.get(adoption);
  if (kept.before === adoption.before && kept.after === adoption.after && kept.over === adoption.over) return kept;
  known.delete(adoption);
  return spotsOf(adoption);
}

// `some`：只换还认得出的几处，被别处动过的留着。
function restored(adoption, text, some = false) {
  const { before, after } = adoption;
  if (text === after) return before;
  const { full, spots, own } = spotsOf(adoption);
  const later = editsOf(full, padded(text));
  // 两边都从前到后：从头一处够得着的看起，过了就停。
  const hit = (spot) => {
    let [low, high] = [0, later.length];
    while (low < high) {
      const middle = (low + high) >> 1;
      if (later[middle].end < spot.start) low = middle + 1;
      else high = middle;
    }
    for (; low < later.length && later[low].start <= spot.end; low += 1) if (touches(spot, later[low]) && !appended(spot, later[low], full.length)) return true;
    return false;
  };
  if (!some && own.some((spot) => hit(spot) && !twin(full, spot, hit))) return null;
  const free = [];
  for (const spot of spots) {
    free.push(hit(spot) ? twin(full, spot, (one) => hit(one) || spots.some((two) => two !== spot && one.start <= two.end && two.start <= one.end)) : spot);
    if (!some && free.at(-1) === undefined) return null;
  }
  // 删掉的整行又回到了正文里（撤销、贴回来），再换回一次就成了两份。看整份的字，不看改动段：挪过一个换行、按字比成改了
  // 别的行，插进来的那一段就认不出是它。
  const back = (words) => words !== '' && text.includes(words) && !after.includes(words);
  const returned = (spot) => spot.start === spot.end && spot.text.includes('\n') && back(spot.text.trim());
  if (!some && free.some(returned)) return null;
  const others = new Set(later);
  for (let mine = some ? free.filter((spot) => spot && !returned(spot)) : free; ; ) {
    let out = '';
    let at = 0;
    const edges = [];
    // 同一个起点上，只插不删的排在前面。
    for (const edit of [...mine, ...later].sort((a, b) => a.start - b.start || a.end - b.end)) {
      out += full.slice(at, edit.start);
      edges.push([edit, out.length, out.length + edit.text.length]);
      out += edit.text;
      at = edit.end;
    }
    out += full.slice(at);
    // 放回来的和别处写的接成了一个数、一个词：那一处不能放。
    // 紧跟在后面的那个数也不能变：`-5` 前面放回 `10-`，那一横就不是负号了。
    const turned = (edit, end) => whole(full, edit.end, full.length) && !whole(out, end, out.length);
    const glued = new Set(edges.filter(([edit, start, end]) => !others.has(edit) && (!whole(out, start, end) || turned(edit, end))).map(([edit]) => edit));
    if (glued.size === 0) return unpadded(out, text);
    if (!some) return null;
    mine = mine.filter((spot) => !glued.has(spot));
  }
}

/** `text` 里把 `adoption` 改到的几处换回采纳前；已经不立了的回答 null。 */
export const undone = (adoption, text) => restored(adoption, text);

/** `text` 里这次采纳改到的几处是不是都还是它留下的样子。 */
export const stands = (adoption, text) => restored(adoption, text) !== null;

/** `adoptions`（先的在前）里最后一个还立着的；一个也没有回答 undefined。 */
export const standing = (adoptions, text) => adoptions.findLast((one) => stands(one, text));

/** `text` 里把 `adoption` 改到、别处还没动过的那几处换回采纳前（不知道写没写成、后来才补上的那一步撤销时用）。 */
export const takeBack = (adoption, text) => restored(adoption, text, true) ?? text;

/** `text` 里把 `adoption` 改到的几处换回采纳前；已经不立了的回答原样。 */
export const startOf = (adoption, text) => restored(adoption, text) ?? text;
