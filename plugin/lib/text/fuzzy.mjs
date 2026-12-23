// 在一大段文字里找和一小段最像的地方（允许错、漏、多几个字）。纯函数。锚的重新定位（anchor.mjs）和局部替换对不上时的提示（edits.mjs）用。
// 先用这一小段里的几截原样的字找候选位置（票多的优先），再只在候选附近算编辑距离：整份文字几 MB 也不慢。
// 代价是改得太碎（每一截都被改到）的找不到，这时回答空。

const SEEDS = 10;
const SEED_HITS = 30; // 一截最多看它出现的前这么多处
const CANDIDATES = 12;
const MAX_PATTERN = 1500;

const isLow = (code) => code >= 0xdc00 && code <= 0xdfff;
/** 把一段的两端挪到不拆代理对的位置。 */
export function wholeSpan(text, start, end) {
  if (start > 0 && isLow(text.charCodeAt(start))) start -= 1;
  if (end < text.length && isLow(text.charCodeAt(end))) end += 1;
  return { start, end };
}

// pattern 在 window 里最像的一段：编辑距离最小，一样时长度最接近 pattern。
function align(window, pattern) {
  const m = pattern.length;
  let cost = Int32Array.from({ length: m + 1 }, (_, i) => i);
  let from = new Int32Array(m + 1); // 到这一格的最好对法从 window 的哪里起
  let next = new Int32Array(m + 1);
  let nextFrom = new Int32Array(m + 1);
  let best = { start: 0, end: 0, distance: m };
  for (let j = 1; j <= window.length; j += 1) {
    next[0] = 0;
    nextFrom[0] = j;
    for (let i = 1; i <= m; i += 1) {
      let value = cost[i - 1] + (window.charCodeAt(j - 1) === pattern.charCodeAt(i - 1) ? 0 : 1);
      let origin = from[i - 1];
      if (next[i - 1] + 1 < value) {
        value = next[i - 1] + 1;
        origin = nextFrom[i - 1];
      }
      if (cost[i] + 1 < value) {
        value = cost[i] + 1;
        origin = from[i];
      }
      next[i] = value;
      nextFrom[i] = origin;
    }
    [cost, next] = [next, cost];
    [from, nextFrom] = [nextFrom, from];
    const found = { start: from[m], end: j, distance: cost[m] };
    if (found.distance < best.distance || (found.distance === best.distance && Math.abs(found.end - found.start - m) < Math.abs(best.end - best.start - m))) best = found;
  }
  return best;
}

/** 编辑距离（只用于不长的两段）。 */
export function distance(a, b) {
  let previous = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i += 1) {
    const row = [i];
    for (let j = 1; j <= b.length; j += 1) row.push(Math.min(row[j - 1] + 1, previous[j] + 1, previous[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1)));
    previous = row;
  }
  return previous[b.length];
}

/**
 * 回答 [{ start, end, distance }]，按距离从小到大、互不重叠，距离不超过 pattern 长度的 `maxRatio`。
 * `hints`：另外也要看一看的起点（原来的位置）。pattern 短于 4 个字不找（什么都像）。
 */
export function fuzzyFind(text, pattern, { maxRatio = 0.3, hints = [] } = {}) {
  const needle = pattern.slice(0, MAX_PATTERN);
  const m = needle.length;
  if (m < 4 || text === '') return [];
  const size = Math.min(6, Math.max(2, Math.floor(m / 4)));
  const votes = new Map(); // 起点（按 8 一格）→ { start, count }
  for (let n = 0; n < SEEDS; n += 1) {
    const offset = Math.floor((n * (m - size)) / (SEEDS - 1));
    const seed = needle.slice(offset, offset + size);
    for (let at = text.indexOf(seed), hits = 0; at >= 0 && hits < SEED_HITS; at = text.indexOf(seed, at + 1), hits += 1) {
      const start = at - offset;
      const bucket = Math.floor(start / 8);
      const one = votes.get(bucket) ?? { start, count: 0 };
      one.count += 1;
      votes.set(bucket, one);
    }
  }
  const starts = [...hints, ...[...votes.values()].sort((a, b) => b.count - a.count || a.start - b.start).slice(0, CANDIDATES).map((one) => one.start)];
  const slack = Math.ceil(m * maxRatio) + 8;
  const found = [];
  for (const start of starts) {
    const from = Math.max(0, start - slack);
    const window = text.slice(from, Math.max(0, start) + m + slack);
    const best = align(window, needle);
    if (best.distance <= m * maxRatio && best.end > best.start) found.push({ ...wholeSpan(text, from + best.start, from + best.end), distance: best.distance });
  }
  const out = [];
  for (const one of found.sort((a, b) => a.distance - b.distance || a.start - b.start)) {
    if (out.every((other) => one.end <= other.start || one.start >= other.end)) out.push(one);
  }
  return out;
}
