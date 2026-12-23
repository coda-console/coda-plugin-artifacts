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
  return out;
}

const offsets = (parts) => {
  const at = [0];
  for (const part of parts) at.push(at.at(-1) + part.length);
  return at;
};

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
  for (const hunk of diff(a, b)) {
    const oa = tokens(a.slice(hunk.as, hunk.ae).join(''));
    const ob = tokens(b.slice(hunk.bs, hunk.be).join(''));
    const ta = offsets(oa);
    const tb = offsets(ob);
    for (const inner of tokenDiff(oa, ob)) {
      out.push({ oldStart: atA[hunk.as] + ta[inner.as], oldEnd: atA[hunk.as] + ta[inner.ae], newStart: atB[hunk.bs] + tb[inner.bs], newEnd: atB[hunk.bs] + tb[inner.be] });
    }
  }
  return out;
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
