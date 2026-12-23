// 文字的切分和两份之间的差异。纯函数，不引 node: 模块，视图里也能用。合并（merge.mjs）、局部替换（edits.mjs）、锚（anchor.mjs）共用。
//
// - 行带着自己的换行符（lines(t).join('') === t）：LF、CRLF、混用、末尾有没有换行都原样。单独的 \r 不算换行。
// - 行内再切成词（tokens）：拉丁字母和数字连成词，空格连成一段，汉字假名等一字一个，其余按字素（表情、组合符不拆开）。
// - diff 回答改动段 [{ as, ae, bs, be }]（a 的 [as, ae) 换成 b 的 [bs, be)，按下标），同样的两份总给同样的结果。

/** 改动的步数超过它就不再逐步找最短差异：先按两边都只出现一次的项分段，分不开的整段算换掉。 */
const MAX_COST = 1000;

export const lines = (text) => text.match(/[^\n]*\n|[^\n]+$/g) ?? [];

/** 一行去掉换行符。 */
export const bare = (line) => line.replace(/\r?\n$/, '');

/** 文字里用得多的换行符（'\r\n' 或 '\n'）；一个换行都没有回答 null。 */
export function dominantEol(text) {
  const crlf = text.split('\r\n').length - 1;
  const all = text.split('\n').length - 1;
  if (all === 0) return null;
  return crlf * 2 > all ? '\r\n' : '\n';
}

/**
 * `piece` 要接在 `before` 后面：`before` 以单独的 \r 结尾、`piece` 以 \n 开头时，直接拼会凑成一个 \r\n，人看到的两行就并成了一行。
 * 回答改好的 `piece`：开头连着的几个 \n 写成 \r，长度不变。只用在本来不挨着的两段上。
 */
export const abut = (before, piece) => (before.endsWith('\r') && piece.startsWith('\n') ? piece.replace(/^\n+/, (run) => '\r'.repeat(run.length)) : piece);

let segmenter = null;
const CJK = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/u;
const WORD = /^[\p{L}\p{N}_]/u;
const SPACE = /^[^\S\r\n]+$/;

export function tokens(text) {
  segmenter ??= new Intl.Segmenter(undefined, { granularity: 'grapheme' });
  const out = [];
  let run = null; // 正在连着的一类：'word'、'space' 或 null
  for (const { segment } of segmenter.segment(text)) {
    const kind = SPACE.test(segment) ? 'space' : WORD.test(segment) && !CJK.test(segment) ? 'word' : null;
    if (kind !== null && kind === run) out[out.length - 1] += segment;
    else out.push(segment);
    run = kind;
  }
  return out;
}

// Myers 的最短编辑：改动步数超过 MAX_COST 回答 null。
function shortest(a, b) {
  const n = a.length;
  const m = b.length;
  const max = Math.min(n + m, MAX_COST);
  const offset = max + 1;
  const v = new Int32Array(2 * max + 3);
  const trace = []; // trace[d]：走了 d 步之后各对角线走到的最远处（k 从 -d 到 d）
  for (let d = 0; d <= max; d += 1) {
    for (let k = -d; k <= d; k += 2) {
      let x = k === -d || (k !== d && v[offset + k - 1] < v[offset + k + 1]) ? v[offset + k + 1] : v[offset + k - 1] + 1;
      let y = x - k;
      while (x < n && y < m && a[x] === b[y]) {
        x += 1;
        y += 1;
      }
      v[offset + k] = x;
      if (x >= n && y >= m) return backtrack(trace, d, n, m);
    }
    trace.push(v.slice(offset - d, offset + d + 1));
  }
  return null;
}

function backtrack(trace, depth, n, m) {
  const steps = [];
  let x = n;
  let y = m;
  for (let d = depth; d > 0; d -= 1) {
    const previous = trace[d - 1];
    const at = (k) => previous[k + d - 1];
    const k = x - y;
    const down = k === -d || (k !== d && at(k - 1) < at(k + 1)); // 往下：插入 b 的一项；往右：删掉 a 的一项
    const px = at(down ? k + 1 : k - 1);
    const py = px - (down ? k + 1 : k - 1);
    steps.push(down ? { as: px, ae: px, bs: py, be: py + 1 } : { as: px, ae: px + 1, bs: py, be: py });
    x = px;
    y = py;
  }
  const hunks = [];
  for (const step of steps.reverse()) {
    const last = hunks.at(-1);
    if (last && last.ae === step.as && last.be === step.bs) {
      last.ae = step.ae;
      last.be = step.be;
    } else hunks.push(step);
  }
  return hunks;
}

// 两边都只出现一次的项里，顺序一致的最长一串（[a 的下标, b 的下标]）。
function uniqueAnchors(a, b) {
  const count = (list) => {
    const seen = new Map();
    list.forEach((item, index) => seen.set(item, seen.has(item) ? -1 : index));
    return seen;
  };
  const inB = count(b);
  const pairs = [...count(a)].filter(([item, i]) => i >= 0 && inB.get(item) >= 0).map(([item, i]) => [i, inB.get(item)]).sort((p, q) => p[0] - q[0]);
  const tails = []; // tails[n]：长 n+1 的递增串里结尾最小的那一对的下标
  const previous = [];
  pairs.forEach(([, j], index) => {
    let low = 0;
    let high = tails.length;
    while (low < high) {
      const mid = (low + high) >> 1;
      if (pairs[tails[mid]][1] < j) low = mid + 1;
      else high = mid;
    }
    previous[index] = low > 0 ? tails[low - 1] : -1;
    tails[low] = index;
  });
  const chain = [];
  for (let index = tails.at(-1) ?? -1; index >= 0; index = previous[index]) chain.push(pairs[index]);
  return chain.reverse();
}

export function diff(a, b) {
  const out = [];
  const walk = (a0, a1, b0, b1) => {
    while (a0 < a1 && b0 < b1 && a[a0] === b[b0]) {
      a0 += 1;
      b0 += 1;
    }
    while (a0 < a1 && b0 < b1 && a[a1 - 1] === b[b1 - 1]) {
      a1 -= 1;
      b1 -= 1;
    }
    if (a0 === a1 && b0 === b1) return;
    if (a0 === a1 || b0 === b1) return void out.push({ as: a0, ae: a1, bs: b0, be: b1 });
    const left = a.slice(a0, a1);
    const right = b.slice(b0, b1);
    const found = shortest(left, right);
    if (found) {
      for (const hunk of found) out.push({ as: hunk.as + a0, ae: hunk.ae + a0, bs: hunk.bs + b0, be: hunk.be + b0 });
      return;
    }
    const anchors = uniqueAnchors(left, right);
    if (anchors.length === 0) return void out.push({ as: a0, ae: a1, bs: b0, be: b1 });
    let pa = a0;
    let pb = b0;
    for (const [i, j] of anchors) {
      walk(pa, a0 + i, pb, b0 + j);
      pa = a0 + i + 1;
      pb = b0 + j + 1;
    }
    walk(pa, a1, pb, b1);
  };
  walk(0, a.length, 0, b.length);
  return out;
}

const ALIGN = 4000; // 两边行数的乘积超过它就不重新对齐

// 两行有几分像：共有的词占多少（0–1）。
function alike(one, other) {
  const [a, b] = [tokens(one), tokens(other)];
  const count = new Map();
  for (const token of a) count.set(token, (count.get(token) ?? 0) + 1);
  let common = 0;
  for (const token of b) {
    const left = count.get(token) ?? 0;
    if (left === 0) continue;
    common += 1;
    count.set(token, left - 1);
  }
  return (2 * common) / (a.length + b.length);
}

// 一段里哪行对哪行：一样的行最先，像的行其次，空行只在不碍事时对上。回答改动段（挨着的接成一段）。
function align(a, b) {
  const blank = (line) => line.trim() === '';
  const weigh = (i, j) => {
    if (blank(a[i]) || blank(b[j])) return a[i] === b[j] ? 0.1 : 0;
    if (a[i] === b[j]) return 2;
    const like = alike(a[i], b[j]);
    return like >= 0.5 ? like : 0;
  };
  const width = b.length + 1;
  const best = new Float64Array((a.length + 1) * width);
  const pairs = new Float64Array(a.length * b.length);
  for (let i = a.length - 1; i >= 0; i -= 1) {
    for (let j = b.length - 1; j >= 0; j -= 1) {
      const pair = weigh(i, j);
      pairs[i * b.length + j] = pair;
      best[i * width + j] = Math.max(best[(i + 1) * width + j], best[i * width + j + 1], pair > 0 ? pair + best[(i + 1) * width + j + 1] : 0);
    }
  }
  const out = [];
  const add = (as, ae, bs, be) => {
    const last = out.at(-1);
    if (last && last.ae === as && last.be === bs) [last.ae, last.be] = [ae, be];
    else out.push({ as, ae, bs, be });
  };
  let i = 0;
  let j = 0;
  while (i < a.length || j < b.length) {
    const pair = i < a.length && j < b.length ? pairs[i * b.length + j] : 0;
    if (pair > 0 && best[i * width + j] === pair + best[(i + 1) * width + j + 1]) {
      if (a[i] !== b[j]) add(i, i + 1, j, j + 1);
      i += 1;
      j += 1;
    } else if (i < a.length && best[i * width + j] === best[(i + 1) * width + j]) {
      add(i, i + 1, j, j);
      i += 1;
    } else {
      add(i, i, j, j + 1);
      j += 1;
    }
  }
  return out;
}

/** 行一级的差异。空行到处都是，最短的差异常拿它当对齐的地方，把上一段对到下一段上：只隔着空行的几处改动，按哪行像哪行重新对一遍。 */
export function lineDiff(a, b) {
  const hunks = diff(a, b);
  const out = [];
  for (let k = 0; k < hunks.length;) {
    let end = k + 1;
    while (end < hunks.length && a.slice(hunks[end - 1].ae, hunks[end].as).every((line) => line.trim() === '')) end += 1;
    const [first, last] = [hunks[k], hunks[end - 1]];
    if (end - k === 1 || (last.ae - first.as) * (last.be - first.bs) > ALIGN) out.push(...hunks.slice(k, end));
    else for (const hunk of align(a.slice(first.as, last.ae), b.slice(first.bs, last.be))) out.push({ as: hunk.as + first.as, ae: hunk.ae + first.as, bs: hunk.bs + first.bs, be: hunk.be + first.bs });
    k = end;
  }
  return out;
}

/**
 * 词一级的差异，把只隔着一项（不是换行）的两段接成一段：改写一句话时偶然相同的一个字不该把它切开
 * （否则另一边对这个字的改动会混进改写后的句子里）。
 */
export function tokenDiff(a, b) {
  const out = [];
  for (const hunk of diff(a, b)) {
    const last = out.at(-1);
    if (last && hunk.as - last.ae <= 1 && !(hunk.as - last.ae === 1 && a[last.ae].endsWith('\n'))) {
      last.ae = hunk.ae;
      last.be = hunk.be;
    } else out.push({ ...hunk });
  }
  return out.map((hunk, k) => byLine(a, b, hunk, out[k - 1], out[k + 1]));
}

// 只插入、只删除的一段里有换行时，挪到从行首开始（两头有相同的项，挪了结果也一样）：列表里删掉一条，删的是那一行，不是从「- 」后面删到下一行的「- 」。
function byLine(a, b, hunk, before, after) {
  const removed = hunk.bs === hunk.be;
  if (!removed && hunk.as !== hunk.ae) return hunk;
  const [list, from, to] = removed ? [a, hunk.as, hunk.ae] : [b, hunk.bs, hunk.be];
  const atLine = (at) => at === 0 || list[at - 1].endsWith('\n');
  if (atLine(from) || !list.slice(from, to).some((item) => item.endsWith('\n'))) return hunk;
  const moved = (by) => ({ as: hunk.as + by, ae: hunk.ae + by, bs: hunk.bs + by, be: hunk.be + by });
  // 不碰到前后两段。
  const low = Math.max((before?.ae ?? -1) + 1 - hunk.as, (before?.be ?? -1) + 1 - hunk.bs);
  const high = Math.min((after?.as ?? a.length + 1) - 1 - hunk.ae, (after?.bs ?? b.length + 1) - 1 - hunk.be);
  for (let by = -1; by >= low && list[from + by] === list[to + by]; by -= 1) if (atLine(from + by)) return moved(by);
  for (let by = 1; by <= high && list[from + by - 1] === list[to + by - 1]; by += 1) if (atLine(from + by)) return moved(by);
  return hunk;
}

/** 每一项从第几个字开始，最后多一个总长。 */
export const offsets = (parts) => {
  const at = [0];
  for (const part of parts) at.push(at.at(-1) + part.length);
  return at;
};

// 换掉的一段两头一样的字不算改（`log` → `long log` 只是插了几个字）：引文、冲突的边正好落在词中间时，不把没改的字算进去。
const LOW = /[\udc00-\udfff]/;
function trimmed(before, after, { oldStart, oldEnd, newStart, newEnd }) {
  while (oldStart < oldEnd && newStart < newEnd && before[oldStart] === after[newStart]) [oldStart, newStart] = [oldStart + 1, newStart + 1];
  while (oldStart < oldEnd && newStart < newEnd && before[oldEnd - 1] === after[newEnd - 1]) [oldEnd, newEnd] = [oldEnd - 1, newEnd - 1];
  // 不停在一个表情的两半中间。
  if (LOW.test(before[oldStart] ?? '') || LOW.test(after[newStart] ?? '')) [oldStart, newStart] = [oldStart - 1, newStart - 1];
  if (LOW.test(before[oldEnd] ?? '') || LOW.test(after[newEnd] ?? '')) [oldEnd, newEnd] = [oldEnd + 1, newEnd + 1];
  return { oldStart, oldEnd, newStart, newEnd };
}

/**
 * 两份文字之间改了哪些：[{ oldStart, oldEnd, newStart, newEnd }]（字符串下标，按先后、不重叠）。先按行，改了的行再按词。
 */
export function textHunks(before, after) {
  if (before === after) return [];
  const a = lines(before);
  const b = lines(after);
  const atA = offsets(a);
  const atB = offsets(b);
  const out = [];
  for (const hunk of lineDiff(a, b)) {
    const oa = tokens(a.slice(hunk.as, hunk.ae).join(''));
    const ob = tokens(b.slice(hunk.bs, hunk.be).join(''));
    const ta = offsets(oa);
    const tb = offsets(ob);
    for (const inner of tokenDiff(oa, ob)) {
      out.push(trimmed(before, after, { oldStart: atA[hunk.as] + ta[inner.as], oldEnd: atA[hunk.as] + ta[inner.ae], newStart: atB[hunk.bs] + tb[inner.bs], newEnd: atB[hunk.bs] + tb[inner.be] }));
    }
  }
  return out;
}

const partOfWord = (char) => WORD.test(char) && !CJK.test(char);
/**
 * `text` 上的几处改动 [{ from, to, insert }] 按整个词算：`30` 改成 `60`，换的是整个数，不只是那个 `3`。同一个词里的几处并成一处，
 * 结果一样。汉字一个字就是一个词。
 */
export function wordwise(text, changes) {
  const out = [];
  for (const change of changes) {
    const { from, to, insert } = change;
    const old = text.slice(from, to);
    const one = { from, to, parts: [change] };
    if (partOfWord(old[0] ?? '') || partOfWord(insert[0] ?? '')) while (one.from > 0 && partOfWord(text[one.from - 1])) one.from -= 1;
    if (partOfWord(old.at(-1) ?? '') || partOfWord(insert.at(-1) ?? '')) while (one.to < text.length && partOfWord(text[one.to])) one.to += 1;
    for (let last = out.at(-1); last && one.from < last.to; last = out.at(-1)) {
      out.pop();
      Object.assign(one, { from: Math.min(one.from, last.from), to: Math.max(one.to, last.to), parts: [...last.parts, ...one.parts] });
    }
    out.push(one);
  }
  return out.map(({ from, to, parts }) => {
    let [insert, at] = ['', from];
    for (const part of parts) [insert, at] = [insert + text.slice(at, part.from) + part.insert, part.to];
    return { from, to, insert: insert + text.slice(at, to) };
  });
}

/** 旧文字里一段的开头在新文字里的位置：落在换掉的段里取新段的开头；正好插在它前面的不算进这一段。 */
export function mapStart(hunks, position) {
  let delta = 0;
  for (const hunk of hunks) {
    if (hunk.oldEnd <= position) delta = hunk.newEnd - hunk.oldEnd;
    else if (hunk.oldStart <= position) return hunk.newStart;
    else break;
  }
  return position + delta;
}

/** 旧文字里一段的结尾在新文字里的位置：落在换掉的段里取新段的结尾；正好插在它后面的不算进这一段。 */
export function mapEnd(hunks, position) {
  let delta = 0;
  for (const hunk of hunks) {
    if (hunk.oldEnd < position || (hunk.oldEnd === position && hunk.oldStart < position)) delta = hunk.newEnd - hunk.oldEnd;
    else if (hunk.oldStart < position) return hunk.newEnd;
    else break;
  }
  return position + delta;
}
