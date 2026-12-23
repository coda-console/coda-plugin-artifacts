// 三方合并（底稿、我的、对方的）。纯函数，不引 node: 模块：模块合并外部改动用它，视图在人打字、助手同时改的时候也能用它。
//
// - 先按行：只有一边改到的行直接用那一边的；两边改到的行不重叠（含挨着）也都保留。
// - 两边改到同一些行：再按词切开合一次（diff.mjs 的 tokens）。词上不重叠就合上；还重叠才算冲突。
// - 冲突以整段行为单位。默认两边的整段都留在结果里（按字典序排，交换 mine、theirs 结果一样）；
//   conflict: 'mine' | 'theirs' 时结果只用那一边，另一边在 conflicts 里，一个字不丢。
import { abut, dominantEol, lineDiff, lines, textHunks, tokenDiff, tokens } from './diff.mjs';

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

// 结果是照着「我的」那份改出来的：留几个字、去掉几个字、加上几个字，一路记成改动。
// 直接记，不拿合完的结果和我的那份再比一遍：比出来的可能把别人的字认成我刚打的（正好有一样的字），之后撤销会退错。
// 每次接上去的是整行或整词，和前面的在哪一份里都不挨着时，单独的 \r 后面接上 \n 会凑成一个换行：那个 \n 写成 \r（diff.mjs 的 abut）。
function writer(mine) {
  let text = '';
  let at = 0; // 我的那份用到哪了
  const changes = [];
  const pass = (length) => {
    text += mine.slice(at, at + length);
    at += length;
  };
  const splice = (drop, insert) => {
    if (drop === 0 && insert === '') return;
    const last = changes.at(-1);
    if (last && last.to === at) {
      last.to += drop;
      last.insert += insert;
    } else changes.push({ from: at, to: at + drop, insert });
    at += drop;
    text += insert;
  };
  return {
    keep(length) {
      const piece = mine.slice(at, at + length);
      const feeds = abut(text, piece) === piece ? 0 : /^\n+/.exec(piece)[0].length;
      splice(feeds, '\r'.repeat(feeds));
      pass(length - feeds);
    },
    change: (drop, insert) => splice(drop, abut(text, insert)),
    /** 这里原来是 `before`（和我的那份一样），换成对方的 `after`。 */
    become(before, after) {
      const start = at;
      const next = abut(text, after);
      for (const hunk of textHunks(before, next)) {
        pass(start + hunk.oldStart - at);
        splice(hunk.oldEnd - hunk.oldStart, next.slice(hunk.newStart, hunk.newEnd));
      }
      pass(start + before.length - at);
    },
    text: () => text,
    changes,
  };
}

// 同一些行两边都改了：按词再合一次，写进 `out`；有一处重叠就什么都不写，回答 false（整段算冲突）。
function mergeTokens(base, mine, theirs, out) {
  const b = tokens(base);
  const m = tokens(mine);
  const t = tokens(theirs);
  const steps = [];
  let at = 0;
  for (const cluster of clusters(b, m, t, tokenDiff)) {
    const left = sideOf(b, m, cluster, 0).join('');
    const right = sideOf(b, t, cluster, 1).join('');
    const sides = new Set(cluster.hunks.map((hunk) => hunk.side));
    if (sides.size === 2 && left !== right) return false;
    steps.push([b.slice(at, cluster.start).join('').length, left.length, sides.has(0) ? null : right]);
    at = cluster.end;
  }
  for (const [same, length, right] of steps) {
    out.keep(same);
    if (right === null) out.keep(length);
    else out.change(length, right);
  }
  out.keep(b.slice(at).join('').length);
  return true;
}

/**
 * 回答 { text, conflicts: [{ start, end, base, mine, theirs }], changes }：start、end 是这处冲突在 text 里的位置；
 * changes 是把 `mine` 改成 text 要做的 [{ from, to, insert }]，坐标都是 mine 的，从前到后、不重叠。
 * `conflict`：冲突处结果里放什么：'both'（默认，两边都放）、'mine'、'theirs'。
 */
export function mergeInto(base, mine, theirs, { conflict = 'both' } = {}) {
  const out = writer(mine);
  const conflicts = [];
  if (mine === theirs || base === theirs) return { text: mine, conflicts, changes: [] };
  if (base === mine) {
    out.become(base, theirs);
    return { text: theirs, conflicts, changes: out.changes };
  }
  const b = lines(base);
  const m = lines(mine);
  const t = lines(theirs);
  const eol = dominantEol(base) ?? (mine.includes('\r\n') || theirs.includes('\r\n') ? '\r\n' : '\n');
  // 接下来要写 `tail`。前面停在半行上（某一边删掉了末尾换行）而后面还有内容时补一个换行，不把两行粘成一行。
  const seam = (tail) => {
    if (out.text() !== '' && tail !== '' && !/[\r\n]$/.test(out.text())) out.change(0, eol);
  };
  let at = 0;
  for (const cluster of clusters(b, m, t, lineDiff)) {
    const same = b.slice(at, cluster.start).join('');
    seam(same);
    out.keep(same.length);
    at = cluster.end;
    const left = sideOf(b, m, cluster, 0).join('');
    const right = sideOf(b, t, cluster, 1).join('');
    const sides = new Set(cluster.hunks.map((hunk) => hunk.side));
    if (sides.has(0) && (sides.size === 1 || left === right)) {
      seam(left);
      out.keep(left.length);
      continue;
    }
    if (sides.size === 1) {
      seam(right);
      out.become(left, right);
      continue;
    }
    const before = b.slice(cluster.start, cluster.end).join('');
    // 合出来是空的（两边合起来全删了）就没有接不接得上的事。
    const probe = writer(left);
    if (mergeTokens(before, left, right, probe)) {
      seam(probe.text());
      mergeTokens(before, left, right, out);
      continue;
    }
    const parts = conflict === 'mine' ? [left] : conflict === 'theirs' ? [right] : [left, right].sort();
    seam(parts.find((part) => part !== '') ?? '');
    const start = out.text().length;
    if (conflict === 'theirs') out.change(left.length, right);
    else {
      for (const part of parts) {
        if (out.text().length > start) seam(part);
        if (part === left) out.keep(left.length);
        else out.change(0, part);
      }
    }
    conflicts.push({ start, end: out.text().length, base: before, mine: left, theirs: right });
  }
  const rest = b.slice(at).join('');
  seam(rest);
  out.keep(rest.length);
  return { text: out.text(), conflicts, changes: out.changes };
}

/** 只要结果：{ text, conflicts }，见 mergeInto。 */
export function merge3(base, mine, theirs, options) {
  const { text, conflicts } = mergeInto(base, mine, theirs, options);
  return { text, conflicts };
}
