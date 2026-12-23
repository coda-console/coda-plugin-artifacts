// 三方合并（底稿、我的、对方的）。纯函数，不引 node: 模块：模块合并外部改动用它，视图在人打字、助手同时改的时候也能用它。
//
// - 先按行：只有一边改到的行直接用那一边的；两边改到的行不重叠（含挨着）也都保留。
// - 两边改到同一些行：再按词切开合一次（diff.mjs 的 tokens）。词上不重叠就合上；还重叠才算冲突。
// - 冲突以整段行为单位。默认两边的整段都留在结果里（按字典序排，交换 mine、theirs 结果一样）；
//   conflict: 'mine' | 'theirs' 时结果只用那一边，另一边在 conflicts 里，一个字不丢。
import { diff, dominantEol, lines, tokenDiff, tokens } from './diff.mjs';

// 底稿 base（数组）上两边的改动段归成簇：重叠的归一簇；只挨着不算重叠，同一处的两个插入算。
function clusters(base, mine, theirs, differ) {
  const all = [
    ...differ(base, mine).map((hunk) => ({ ...hunk, side: 0 })),
    ...differ(base, theirs).map((hunk) => ({ ...hunk, side: 1 })),
  ].sort((a, b) => a.as - b.as || a.ae - b.ae);
  const out = [];
  for (const hunk of all) {
    const last = out.at(-1);
    if (last && (hunk.as < last.end || (hunk.as === hunk.ae && last.start === last.end && hunk.as === last.start))) {
      last.end = Math.max(last.end, hunk.ae);
      last.hunks.push(hunk);
    } else out.push({ start: hunk.as, end: hunk.ae, hunks: [hunk] });
  }
  return out;
}

// 簇里某一边的样子：底稿这一段套上这一边的改动段。
function sideOf(base, side, cluster, which) {
  const out = [];
  let at = cluster.start;
  for (const hunk of cluster.hunks) {
    if (hunk.side !== which) continue;
    out.push(...base.slice(at, hunk.as), ...side.slice(hunk.bs, hunk.be));
    at = hunk.ae;
  }
  return out.concat(base.slice(at, cluster.end));
}

// 同一些行两边都改了：按词再合一次；有一处重叠就回答 null（整段算冲突）。
function mergeTokens(base, mine, theirs) {
  const b = tokens(base);
  const m = tokens(mine);
  const t = tokens(theirs);
  let out = '';
  let at = 0;
  for (const cluster of clusters(b, m, t, tokenDiff)) {
    const left = sideOf(b, m, cluster, 0).join('');
    const right = sideOf(b, t, cluster, 1).join('');
    const sides = new Set(cluster.hunks.map((hunk) => hunk.side));
    if (sides.size === 2 && left !== right) return null;
    out += b.slice(at, cluster.start).join('') + (sides.has(0) ? left : right);
    at = cluster.end;
  }
  return out + b.slice(at).join('');
}

/**
 * 回答 { text, conflicts: [{ start, end, base, mine, theirs }] }：start、end 是这处冲突在 text 里的位置。
 * `conflict`：冲突处结果里放什么：'both'（默认，两边都放）、'mine'、'theirs'。
 * `words`：同一些行两边都改时要不要再按词合；false 就整段算冲突（底稿靠不住、怕拼出少字的结果时用）。
 */
export function merge3(base, mine, theirs, { conflict = 'both', words = true } = {}) {
  if (mine === theirs || base === theirs) return { text: mine, conflicts: [] };
  if (base === mine) return { text: theirs, conflicts: [] };
  const b = lines(base);
  const m = lines(mine);
  const t = lines(theirs);
  const eol = dominantEol(base) ?? (mine.includes('\r\n') || theirs.includes('\r\n') ? '\r\n' : '\n');
  let text = '';
  const conflicts = [];
  // 接上一段行。前面停在半行上（某一边删掉了末尾换行）而后面还有内容时补一个换行，不把两行粘成一行。
  const join = (head, tail) => (head !== '' && tail !== '' && !head.endsWith('\n') ? head + eol + tail : head + tail);
  let at = 0;
  for (const cluster of clusters(b, m, t, diff)) {
    text = join(text, b.slice(at, cluster.start).join(''));
    at = cluster.end;
    const left = sideOf(b, m, cluster, 0).join('');
    const right = sideOf(b, t, cluster, 1).join('');
    const sides = new Set(cluster.hunks.map((hunk) => hunk.side));
    if (sides.size === 1 || left === right) {
      text = join(text, sides.has(0) ? left : right);
      continue;
    }
    const before = b.slice(cluster.start, cluster.end).join('');
    const merged = words ? mergeTokens(before, left, right) : null;
    if (merged !== null) {
      text = join(text, merged);
      continue;
    }
    const chosen = conflict === 'mine' ? left : conflict === 'theirs' ? right : join(...[left, right].sort());
    const head = join(text, chosen);
    conflicts.push({ start: head.length - chosen.length, end: head.length, base: before, mine: left, theirs: right });
    text = head;
  }
  return { text: join(text, b.slice(at).join('')), conflicts };
}
