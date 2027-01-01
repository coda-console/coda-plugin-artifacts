// 面板的改动里哪些算谁的（docs/runtime.md 第 4.2、4.5 节）。几个纯函数，视图和模块共用，不认识任何一种格式：
// 文档是路径 → 对象，对象按键一层层看；文字一行一行看，调用的给了切法的（一行里常写着好几样的格式）一行里再按切出来的段看；
// 元素先后表两两看；别的值整个看。
import { alike, bare, diff, dominantEol, lines, textHunks } from '../text/diff.mjs';
import { stands, takeBack } from '../text/origin.mjs';
import { entriesOf, equal, isPlainObject } from './values.mjs';

const has = (object, key) => Object.prototype.hasOwnProperty.call(object, key);
const keysOf = (...objects) => [...new Set(objects.flatMap((one) => Object.keys(one)))];

/* -------------------------------------------------------------------------- */
/* 只留跟着拨过的控件变的                                                       */
/* -------------------------------------------------------------------------- */

// 两串按先后一一对认（`score(i, j)` 大于 0 才认得上，取总分最高的认法）。最高分的认法不止一种时，分不清的那几对不认；
// `same(i, j)` 说一字不差的照认：认哪一个结果都一样。回答 [[i, j]]。
function pairUp(n, m, score, same) {
  const worth = Array.from({ length: n }, (_, i) => Array.from({ length: m }, (_, j) => score(i, j)));
  const best = Array.from({ length: n + 1 }, () => new Float64Array(m + 1));
  for (let i = n - 1; i >= 0; i -= 1) {
    for (let j = m - 1; j >= 0; j -= 1) best[i][j] = Math.max(best[i + 1][j], best[i][j + 1], worth[i][j] > 0 ? worth[i][j] + best[i + 1][j + 1] : 0);
  }
  // 能跳过左边的就先跳左边，和反过来的，是最高分认法的两个边界：两头都认的那一对，每种认法里都有。
  const walk = (leftFirst) => {
    const pairs = [];
    for (let i = 0, j = 0; i < n && j < m;) {
      const skipLeft = best[i][j] === best[i + 1][j];
      const skipRight = best[i][j] === best[i][j + 1];
      if (leftFirst ? skipLeft : skipRight) leftFirst ? (i += 1) : (j += 1);
      else if (worth[i][j] > 0 && best[i][j] === worth[i][j] + best[i + 1][j + 1]) pairs.push([i++, j++]);
      else leftFirst ? (j += 1) : (i += 1);
    }
    return pairs;
  };
  const other = new Set(walk(false).map(([i, j]) => `${i} ${j}`));
  return walk(true).filter(([i, j]) => same(i, j) || other.has(`${i} ${j}`));
}

const MAX_CELLS = 1_000_000; // 要认的两边行数之积超过它，只认按行比出来一字不差的（给了切法的见 byShape）
const PIECE_CELLS = 40_000; // 一行里按段认的同一条界线：段多，逐对比像不像很费时
const SAMPLE = 2_000; // 多长算很长（见 likeness）

/**
 * 两行（去掉换行符）认在一起值多少分。`loose`：不是一字不差的也能认（像的优先，整个不像的按前后位置认）。
 * 一字不差的空行比任何「只是像」的都值：段落靠它隔开，不能为了认一行相像的把段错开。
 * `sampled`（给了切法的格式）：很长的只比头尾各一截，挤成一行的网页整行比一次要好几秒。
 */
function likeness(one, other, loose, sampled) {
  const blank = one.trim() === '';
  if (one === other) return blank ? 25 : 1000;
  if (!loose || blank || other.trim() === '') return 0;
  const part = (text) => (sampled && text.length > SAMPLE ? text.slice(0, SAMPLE / 2) + text.slice(-SAMPLE / 2) : text);
  const like = alike(part(one), part(other));
  return like >= 0.5 ? 10 + Math.round(10 * like) : 1;
}

/**
 * 给了切法的格式，两两认不过来时：先按去掉值的样子对（`cut.shape`，对得上的一一认），对不上的小段再两两认，大段放着不认。
 * 回答 [[i, j]]。`inPiece`（认一行里的段时）：样子对得上的直接认，不用比像不像；两两认到更小为止，只凭前后位置认上的
 * 要两边项数一样。
 */
function byShape(a, b, score, same, cut, inPiece = false) {
  const cells = inPiece ? PIECE_CELLS : MAX_CELLS;
  const pairs = [];
  let i = 0;
  let j = 0;
  for (const hunk of [...diff(a.map(cut.shape), b.map(cut.shape)), { as: a.length, ae: a.length, bs: b.length, be: b.length }]) {
    for (; i < hunk.as; i += 1, j += 1) if (inPiece || score(i, j) > 0) pairs.push([i, j]);
    const [n, m, x0, y0] = [hunk.ae - hunk.as, hunk.be - hunk.bs, i, j];
    if (n * m <= cells) {
      for (const [x, y] of pairUp(n, m, (x, y) => score(x0 + x, y0 + y), (x, y) => same(x0 + x, y0 + y))) {
        if (!inPiece || n === m || score(x0 + x, y0 + y) > 1) pairs.push([x0 + x, y0 + y]);
      }
    }
    i = hunk.ae;
    j = hunk.be;
  }
  return pairs;
}

/**
 * 换过值算的一份和算出来的一份按行对起来 [{ p?, o?: own 里第几行 }]（两份都是算的，差别只在换了值的那个控件管的行上）。
 * `cut` 见 carry。
 */
function aligned(probe, own, cut) {
  const [a, b] = [probe.map(bare), own.map(bare)];
  const out = [];
  let i = 0;
  let j = 0;
  for (const hunk of [...diff(a, b), { as: a.length, ae: a.length, bs: b.length, be: b.length }]) {
    while (i < hunk.as) out.push({ p: probe[i++], o: j++ });
    const [n, m] = [hunk.ae - hunk.as, hunk.be - hunk.bs];
    const score = (x, y) => likeness(a[hunk.as + x], b[hunk.bs + y], true, cut);
    const same = (x, y) => a[hunk.as + x] === b[hunk.bs + y];
    let pairs = [];
    if (n * m <= MAX_CELLS) pairs = pairUp(n, m, score, same);
    else if (cut) pairs = byShape(a.slice(hunk.as, hunk.ae), b.slice(hunk.bs, hunk.be), score, same, cut);
    for (const [x, y] of [...pairs, [n, m]]) {
      while (i < hunk.as + x) out.push({ p: probe[i++] });
      while (j < hunk.bs + y) out.push({ o: j++ });
      if (x < n) out.push({ p: probe[i++], o: j++ });
    }
  }
  return out;
}

/**
 * 几份试算并成一串位置 [{ o?, ps, added }]：`o` 是算出来的那一行，`ps` 是它在某份试算里不一样的写法，`added` 是某份试算里没有它。
 * 只有某份试算里有的行（控件删掉的）没有 `o`。
 */
function slotsOf(probes, own, mine, cut) {
  const rows = own.map((o) => ({ o, ps: [], added: false }));
  const gaps = Array.from({ length: own.length + 1 }, () => []); // 算出来的第几行前面删掉了哪些
  for (const probe of probes) {
    const removed = new Map(); // 位置 → 这一份在那儿多出的行
    let next = 0;
    for (const { p, o } of aligned(probe, own, cut)) {
      if (o === undefined) (removed.get(next) ?? removed.set(next, []).get(next)).push(p);
      else {
        if (p === undefined) rows[o].added = true;
        else if (bare(p) !== bare(own[o])) rows[o].ps.push(p);
        next = o + 1;
      }
    }
    // 几份都删了同一行的只记一次。
    for (const [at, list] of removed) {
      const had = gaps[at].map((slot) => bare(slot.ps[0]));
      for (const p of list) {
        const found = had.indexOf(bare(p));
        if (found >= 0) had[found] = null;
        else gaps[at].push({ o: undefined, ps: [p], added: false });
      }
    }
  }
  // 不同试算删掉的行谁在前，试算之间看不出来：照它们在现在的文字里的先后。
  const found = (slot) => (mine.indexOf(bare(slot.ps[0])) + 1 || Infinity);
  const sorted = gaps.map((gap) => [...gap].sort((a, b) => (found(a) === found(b) ? 0 : found(a) - found(b))));
  return sorted.flatMap((gap, at) => (at < rows.length ? [...gap, rows[at]] : gap));
}

// 整行不像、只凭前后位置认上的（`score` 是 1）不一定是那一行：人多留了一行、又少了一行，行数照样对得上。只在认准了的两对之间
// 一行对一个位置，或者行数和位置数相等、这些位置又全是拨过的控件管的时候才认。
function sureOnly(pairs, slots, score, lineCount) {
  const out = [];
  let run = []; // 上一对认准的之后、只凭位置认上的
  let from = [-1, -1];
  const settle = (i, k) => {
    const both = slots.slice(from[1] + 1, k).filter((slot) => slot.o !== undefined && !(slot.added && slot.ps.length === 0));
    const lines = i - from[0] - 1;
    if (run.length > 0 && lines === both.length && (lines === 1 || both.every((slot) => slot.ps.length > 0))) for (const pair of run) out.push(pair);
    run = [];
    from = [i, k];
  };
  for (const [i, k] of pairs) {
    if (score(i, k) === 1) run.push([i, k]);
    else {
      settle(i, k);
      out.push([i, k]);
    }
  }
  settle(lineCount, slots.length);
  return out;
}

/**
 * 一行里的两串段对起来 [[i, j]]：按样子认，`cut.clash` 说不是一个的不认。给了 `like`（`like[j]` 是 b 的第 j 段可能写成的样子，
 * 和 a 一样长短的一串就行）的，先把一字不差的（两头空白不算）认准：一行里挨着几个一样样子的东西、其中一个被删掉时，只看样子会串位。
 */
function matched(a, b, cut, like = null) {
  const out = [];
  let i = 0;
  let j = 0;
  const trimmed = (piece) => piece.trim();
  const exact = like ? diff(a.map(trimmed), like.map(trimmed)) : [{ as: 0, ae: a.length, bs: 0, be: b.length }];
  for (const hunk of [...exact, { as: a.length, ae: a.length, bs: b.length, be: b.length }]) {
    for (; i < hunk.as; i += 1, j += 1) out.push([i, j]);
    const [here, there] = [a.slice(i, hunk.ae), b.slice(j, hunk.be)];
    const score = (x, y) => (cut.clash(here[x], there[y]) ? 0 : likeness(here[x], there[y], true, true));
    for (const [x, y] of byShape(here, there, score, (x, y) => here[x] === there[y], cut, true)) out.push([i + x, j + y]);
    i = hunk.ae;
    j = hunk.be;
  }
  // 纯插进来的几段常有两种一样对的切法（`; gap` 和 `gap ;`）：一律往前挪到头，几次认法才说得到一处去。
  for (let k = out.length - 1; k >= 0; k -= 1) {
    const [p, next] = [out[k][0], out[k + 1] ?? [a.length, b.length]];
    while (next[0] === p + 1 && next[1] > out[k][1] + 1 && b[out[k][1]] === b[next[1] - 1]) out[k] = [p, next[1] - 1];
  }
  return out;
}

/** 一行里拨过的控件管的那几段写进现在的这一行，别的段照现在的。结构字符各自成段，换掉、加上、拿走的都是整段。 */
function mergePieces(now, own, probes, cut) {
  const managed = new Uint8Array(own.length); // own 里的这一段是拨过的控件定的
  const added = new Uint8Array(own.length); // 某份试算里根本没有它
  const gone = new Set(); // 某份试算里有、算出来的里没有的段
  const here = new Set(now.map((piece) => piece.trim()));
  const like = [...own]; // own 的每一段在现在这一行里写成的样子（认不出的照 own）
  for (const probe of probes) {
    const from = new Int32Array(own.length).fill(-1);
    const used = new Uint8Array(probe.length);
    for (const [p, o] of matched(probe, own, cut)) {
      from[o] = p;
      used[p] = 1;
    }
    for (let o = 0; o < own.length; o += 1) {
      const was = probe[from[o]];
      if (was === own[o]) continue;
      if (was === undefined) added[o] = managed[o] = 1;
      else if (was.trim() !== own[o].trim()) {
        managed[o] = 1;
        if (here.has(was.trim()) && !here.has(like[o].trim())) like[o] = was;
      }
    }
    for (let p = 0; p < probe.length; p += 1) if (!used[p]) gone.add(probe[p]);
  }
  const out = [];
  const push = (list) => {
    for (const piece of list) out.push(piece); // 一段里可能有几十万项，不能摊开当参数传
  };
  let i = 0;
  let o = 0;
  for (const [pi, po] of [...matched(now, own, cut, like), [now.length, own.length]]) {
    // 两对认准的之间：现在的 `mine`、算出来的 `theirs`。
    const [mine, theirs] = [now.slice(i, pi), own.slice(o, po)];
    const all = (flags) => theirs.every((_, at) => flags[o + at] === 1);
    const untouched = mine.every((piece) => gone.has(piece));
    if (theirs.length === 0) push(untouched ? [] : mine);
    else if (untouched && all(mine.length > 0 ? managed : added)) push(theirs);
    else {
      push(mine);
      if (all(added) && cut.standsAlone(theirs)) push(theirs);
    }
    if (po < own.length) out.push(managed[po] ? own[po] : now[pi]);
    i = pi + 1;
    o = po + 1;
  }
  return out;
}

/** 一行里写着好几样的：按切出来的段归。回答这一行（不带换行符）。 */
function refine(line, probes, own, cut) {
  const [now, was, is] = [bare(line), probes.map(bare), bare(own)];
  // 人没碰过这一行（和某份换值试算的一字不差）：和算出来的只差在拨过的控件上。
  if (was.includes(now)) return is;
  return mergePieces(cut.split(now), cut.split(is), was.map(cut.split), cut).join('');
}

/**
 * 把试算之间看出来的行上的改动搬到现在的行上。现在的每一行认到一个位置上：
 * - 两种写法都有的位置，不像也可以按前后位置认；只有一边的（删掉、加上的行）只认一字不差的。
 * - 没认上的现在的行照留。认不准某一行是哪个位置的时候，两边都不动。
 * `cut`（不给就是一般的按行归）：格式给的切法（见 reachedText）。一行里再按段归（refine），两两认不过来的大段按去掉值的样子认。
 */
function carry(now, probes, own, cut) {
  const mine = now.map(bare);
  const slots = slotsOf(probes, own, mine, cut);
  // 挪了地方的行（一头删、一头加，字一样）：删的那头可以按位置认，加的那头摆现在的那一行。
  const gone = new Map();
  for (const slot of slots) {
    if (slot.o === undefined && bare(slot.ps[0]).trim() !== '') gone.set(bare(slot.ps[0]), [...(gone.get(bare(slot.ps[0])) ?? []), slot]);
  }
  for (const slot of slots) {
    const from = slot.added && slot.ps.length === 0 ? gone.get(bare(slot.o))?.shift() : undefined;
    if (from) [slot.from, from.moves] = [from, true];
  }
  const forms = slots.map(({ o, ps }) => [...(o === undefined ? [] : [bare(o)]), ...ps.map(bare)]);
  const loose = slots.map(({ o, ps, added, moves }) => moves === true || (o !== undefined && (ps.length > 0 || !added)));
  const score = (i, k) => Math.max(...forms[k].map((form) => likeness(mine[i], form, loose[k], cut)));
  const same = (i, k) => forms[k].includes(mine[i]);

  // 头尾两边都没动的不用认。
  const still = (i, k) => !slots[k].added && slots[k].o !== undefined && slots[k].ps.length === 0 && same(i, k);
  let head = 0;
  while (head < mine.length && head < slots.length && still(head, head)) head += 1;
  let tail = 0;
  while (tail < mine.length - head && tail < slots.length - head && still(mine.length - 1 - tail, slots.length - 1 - tail)) tail += 1;
  const [n, m] = [mine.length - head - tail, slots.length - head - tail];
  const near = [(i, k) => score(head + i, head + k), (i, k) => same(head + i, head + k)];
  // 大到认不过来的：一般只认按行比出来一字不差的。
  const firsts = () => forms.slice(head, head + m).map(([first]) => first);
  const middle = n * m <= MAX_CELLS ? pairUp(n, m, ...near)
    : cut ? byShape(mine.slice(head, head + n), firsts(), ...near, cut)
      : diff(mine.slice(head, head + n), firsts())
        .concat({ as: n, ae: n, bs: m, be: m })
        .reduce(({ pairs, i, j }, hunk) => {
          while (i < hunk.as) pairs.push([i++, j++]);
          return { pairs, i: hunk.ae, j: hunk.be };
        }, { pairs: [], i: 0, j: 0 }).pairs;
  const pairs = sureOnly([
    ...Array.from({ length: head }, (_, i) => [i, i]),
    ...middle.map(([i, k]) => [head + i, head + k]),
    ...Array.from({ length: tail }, (_, i) => [mine.length - tail + i, slots.length - tail + i]),
  ], slots, score, mine.length);

  const at = new Map(pairs.map(([i, k]) => [slots[k], i]));
  const out = [];
  let i = 0;
  let k = 0;
  for (const [pi, pk] of [...pairs, [mine.length, slots.length]]) {
    // 这一格里认不上的现在的行照留，按先后一行占一个位置（加上的行才插得在对的地方）。
    // 补一种现在没有的写法只在现在的每一行都认上了时做：还有没认上的行时，它可能就是其中一行。
    const spare = now.slice(i, pi);
    let used = 0;
    i = pi;
    while (k < pk) {
      const { o, ps, added, from } = slots[k++];
      if (o === undefined) continue;
      if (added && ps.length === 0) {
        if (!from) out.push(o);
        else if (at.has(from)) out.push(now[at.get(from)]);
      } else if (used < spare.length) out.push(spare[used++]);
      else if (ps.length > 0 && pairs.length === now.length) out.push(o);
    }
    while (used < spare.length) out.push(spare[used++]);
    if (pk === slots.length) break;
    const { o, ps } = slots[k++];
    const line = now[i++];
    if (o === undefined) continue;
    if (ps.length === 0 || bare(o) === bare(line)) out.push(line);
    else out.push((cut ? refine(line, ps, o, cut) : bare(o)) + line.slice(bare(line).length));
  }
  return out;
}

const ends = (text) => text.endsWith('\n');

/**
 * 文字按一行一行归：和「换个值算出来的 `probes`」有分别的行是拨过的控件管的，照 `own`；别的行保持现状，归谁拿不准的也保持现状。
 * 给了 `cut` 的（一行里常写着好几样的格式），管着的行里再按段归。`cut` 由格式给：
 * { split(行)：切成几段，拼回去一字不差，结构字符各自成段；shape(段)：去掉值的样子；clash(段, 段)：认不成一个；
 *   standsAlone(几段)：人也添了东西的地方还接得住 }。
 * 几份都是不带换行、不空、也切不开的一段（颜色、标题这类）的是一个值，整个算；有空的那份说明控件在加、删这一行，照按行归。
 */
function reachedText(now, own, probes, cut) {
  if ([now, own, ...probes].every((text) => text !== '' && !text.includes('\n') && (!cut || cut.split(text).length === 1))) return own;
  const others = probes.filter((probe) => probe !== own);
  const out = carry(lines(now), others.map((probe) => lines(probe)), lines(own), cut);
  const eol = dominantEol(now) ?? dominantEol(own) ?? '\n';
  const text = out.map((line, at) => (at < out.length - 1 && !ends(line) ? line + eol : line)).join('');
  // 末尾有没有换行照现在的；控件改了它、或者现在是空的，照算出来的。
  const want = now === '' || others.some((probe) => ends(probe) !== ends(own)) ? ends(own) : ends(now);
  if (text === '' || ends(text) === want) return text;
  return want ? text + eol : text.replace(/\r?\n$/, '');
}

const isIds = (value) => Array.isArray(value) && value.every((one) => typeof one === 'string');
const isOrder = (value) => isIds(value) && new Set(value).size === value.length;

// 一张先后表套上试算之间看出来的调换：`own` 和某份试算里先后不同的那些两两照 own，别的两两照现在的。
function reorder(now, own, probes) {
  const rank = (list) => new Map(list.map((id, index) => [id, index]));
  const [here, is, others] = [rank(now), rank(own), probes.map(rank)];
  const flipped = (a, b) => is.has(a) && is.has(b) && others.some((was) => was.has(a) && was.has(b) && was.get(a) < was.get(b) !== is.get(a) < is.get(b));
  // 拨过的控件删掉的拿走。
  const kept = now.filter((id) => is.has(id) || !others.some((was) => was.has(id)));
  const after = kept.map(() => []);
  const waits = kept.map(() => 0);
  kept.forEach((a, i) => kept.slice(i + 1).forEach((b, off) => {
    const j = i + 1 + off;
    const [first, second] = flipped(a, b) && is.get(a) > is.get(b) ? [j, i] : [i, j];
    after[first].push(second);
    waits[second] += 1;
  }));
  // 能排的里头总挑现在最靠前的。
  let out = [];
  const done = new Set();
  while (out.length < kept.length) {
    const next = waits.findIndex((count, i) => count === 0 && !done.has(i));
    if (next < 0) break;
    done.add(next);
    out.push(kept[next]);
    for (const i of after[next]) waits[i] -= 1;
  }
  // 几处要求绕成了圈（管着的那几个被人另排过）：挪了位置的那几个，在它们现在占的位置上照算出来的先后排。
  if (out.length < kept.length) {
    const moved = (id) => is.has(id) && others.some((was) => was.has(id) && was.get(id) !== is.get(id));
    const order = kept.filter(moved).sort((a, b) => is.get(a) - is.get(b));
    let at = 0;
    out = kept.map((id) => (moved(id) ? order[at++] : id));
  }
  // 拨过的控件加上的：跟在 own 里它前面最近的那一个后面。
  own.forEach((id, index) => {
    if (here.has(id) || !others.some((was) => !was.has(id))) return;
    const before = own.slice(0, index).findLast((one) => out.includes(one));
    const later = own.slice(index + 1).find((one) => out.includes(one));
    out.splice(before !== undefined ? out.indexOf(before) + 1 : later !== undefined ? out.indexOf(later) : out.length, 0, id);
  });
  return out;
}

// `undefined`：没有这一项。
function reached(now, own, probes, cut) {
  if (probes.every((probe) => equal(probe, own))) return now;
  if (isPlainObject(now) && isPlainObject(own) && probes.every(isPlainObject)) {
    const result = {};
    for (const key of keysOf(now, own)) {
      const value = reached(now[key], own[key], probes.map((probe) => probe[key]), cut);
      if (value !== undefined) result[key] = value;
    }
    return result;
  }
  if (typeof now === 'string' && typeof own === 'string' && probes.every((probe) => typeof probe === 'string')) return reachedText(now, own, probes, cut);
  if ([now, own, ...probes].every(isOrder)) return reorder(now, own, probes);
  return own;
}

/**
 * 同一份文档的几个样子各切成哪几项：[Map(项 → 值)]。`items` 是格式说的 { itemsOf(路径, 文档), putItem(路径, 文档, 项, 值) }，
 * 和它按步撤销的是同一份分法；项里头再怎么看照旧（对象按键、文字分段、别的整个）。
 * 没说怎么切、这一份它不切（回答空的）、有一头没有这一份：null，当一个整体。
 */
function splitUp(items, path, docs) {
  if (!items || docs.some((doc) => doc === null || doc === undefined)) return null;
  const split = docs.map((doc) => items.itemsOf(path, doc) ?? null);
  return split.includes(null) ? null : split;
}

/**
 * 几份文档（路径 → 文档）各拆成 { 项: 值 }：往后「一处」最大就是一项，变没变、撞没撞都按项问。切法同 `splitUp`；不切的那一份原样。
 * 只拿来比，不拿来写。
 */
export function inItems(items, docs) {
  const map = new Map(entriesOf(docs));
  if (!items) return map;
  return new Map([...map].map(([path, doc]) => {
    const split = splitUp(items, path, [doc]);
    return [path, split ? Object.fromEntries(split[0]) : doc];
  }));
}

/** 一份文档照项归（见 `reached`），归完一项一项放回 `now`：格式没算作一项的，照现在的。 */
function reachedItems(items, path, now, own, probes, cut) {
  const split = splitUp(items, path, [now, own, ...probes]);
  if (!split) return reached(now, own, probes, cut);
  const [here, mine, ...others] = split;
  let result = now;
  for (const item of new Set([...here.keys(), ...mine.keys()])) {
    const value = reached(here.get(item), mine.get(item), others.map((one) => one.get(item)), cut);
    if (!equal(value, here.get(item))) result = items.putItem(path, result, item, value);
  }
  return result;
}

// 改动写在 `docs` 上以后各份文档的样子，没有的为 null。
function written(docs, changes) {
  const map = new Map(entriesOf(changes));
  return (path) => (map.has(path) ? map.get(path) : docs.get(path)) ?? null;
}
const pathsOf = (...changes) => new Set(changes.flatMap(entriesOf).map(([path]) => path));

/**
 * 拨过几个控件以后算出来的改动 `own`（路径 → 写后的文档，删掉的为 null，都是相对 `now` 的），只留跟着拨过的控件变的那部分：
 * `probes` 是把拨过的控件换个值各算一遍的改动（同样相对 `now`），和 `own` 一样的地方不是拨过的控件定的，保持 `now` 原样。
 * 回答改动（路径 → 文档或 null），和 `now` 一样的不列。一个 `probes` 都没有时什么都不留。
 * `pieces`：文字里一行常写着好几样的格式给的切法（见 reachedText）。`items`：格式把一份文档切成哪几项（见 splitUp），一串数里只归跟着变的那几个；
 * 都可以没有。
 */
export function onlyReached(now, own, probes, { pieces, items } = {}) {
  const docs = new Map(entriesOf(now));
  const mine = written(docs, own);
  const others = probes.map((probe) => written(docs, probe));
  const result = {};
  for (const path of pathsOf(own, ...probes)) {
    const before = docs.get(path) ?? null;
    const value = reachedItems(items, path, before, mine(path), others.map((of) => of(path)), pieces);
    if (!equal(value, before)) result[path] = value;
  }
  return result;
}

/**
 * `kept`（`onlyReached` 归出来的）补上这一次拨动了的控件要写的：`still` 是把拨过的控件放回原处算的改动，`by`：
 * [[控件编号, [只换它一个算的改动]]]。格式给了 `pieces.pulled` 的文字才补（见它），别的原样。
 * 回答 { changes, missed: [没写进去的东西归哪几个控件] }。
 */
export function pulledIn(now, kept, own, still, by, { pieces } = {}) {
  const missed = new Set();
  const changes = { ...kept };
  if (!pieces?.pulled) return { changes, missed: [] };
  const docs = new Map(entriesOf(now));
  const [all, some, rest] = [written(docs, own), written(docs, kept), written(docs, still)];
  for (const path of pathsOf(own, still)) {
    const [result, mine, back] = [some(path), all(path), rest(path)];
    if (![result, mine, back].every((doc) => typeof doc?.text === 'string')) continue;
    const others = by.map(([control, probes]) => [control, probes.map((probe) => written(docs, probe)(path)?.text).filter((text) => typeof text === 'string')]);
    const found = pieces.pulled(result.text, mine.text, back.text, others);
    for (const control of found.missed) missed.add(control);
    if (found.text !== result.text) changes[path] = { ...result, text: found.text };
    if (changes[path] && equal(changes[path], docs.get(path) ?? null)) delete changes[path];
  }
  return { changes, missed: [...missed] };
}

/** 改动 `own` 只留下 `kept` 那部分（都相对 `now`）：有没有落下的。 */
export function leavesOut(now, own, kept) {
  const docs = new Map(entriesOf(now));
  const [all, some] = [written(docs, own), written(docs, kept)];
  return [...pathsOf(own, kept)].some((path) => !equal(all(path), some(path)));
}

/* -------------------------------------------------------------------------- */
/* 采纳改过的地方是不是都回去了                                                 */
/* -------------------------------------------------------------------------- */

// 一处：{ keys（路径和一层层的键）, before, after }，没有这一项是 undefined。
function* changedPlaces(before, after, keys) {
  if (equal(before, after)) return;
  if (isPlainObject(before) && isPlainObject(after)) {
    for (const key of keysOf(before, after)) yield* changedPlaces(before[key], after[key], [...keys, key]);
  } else yield { keys, before, after };
}

const valueAt = (value, keys) => keys.reduce((found, key) => (isPlainObject(found) && has(found, key) ? found[key] : undefined), value);
const within = (keys, outer) => outer.length < keys.length && outer.every((key, index) => keys[index] === key);

// `value` 里 `keys` 那一项换成 `to`（回答新的一份）。
function put(value, keys, to) {
  if (keys.length === 0) return to;
  const [key, ...rest] = keys;
  const result = { ...(isPlainObject(value) ? value : {}) };
  const next = put(result[key], rest, to);
  if (next === undefined) delete result[key];
  else result[key] = next;
  return result;
}

const textual = (before, after) => typeof before === 'string' && typeof after === 'string';
const reordered = (before, after) => isOrder(before) && isOrder(after);

/**
 * 几次采纳改到的几处，各记最早那次之前的和最后一次之后的。文字另带 `text`、先后表另带 `steps`：两次之间别处可能被人改过，
 * 只合并每次采纳自己从「之前」到「之后」改的那些。
 */
function placesOf(adoptions) {
  let places = [];
  for (const { before, after } of adoptions) {
    const [was, is] = [new Map(entriesOf(before)), new Map(entriesOf(after))];
    for (const path of new Set([...was.keys(), ...is.keys()])) {
      for (const found of changedPlaces(was.get(path), is.get(path), [path])) {
        const id = JSON.stringify(found.keys);
        const outer = places.find((one) => JSON.stringify(one.keys) === id || within(found.keys, one.keys));
        if (outer) {
          // 早先整个新建或换掉的那一处：仍按那一处看，只换成现在的样子。
          const rest = found.keys.slice(outer.keys.length);
          if (rest.length === 0 && outer.text && textual(found.before, found.after)) {
            // 这次动手之前的那份里，早先几次改的换回去（还认得出的那些），人在别处改的原样留着。
            outer.text = { before: takeBack(outer.text, found.before), after: found.after };
          }
          if (rest.length === 0 && outer.steps && reordered(found.before, found.after)) outer.steps.push({ before: found.before, after: found.after });
          outer.after = put(outer.after, rest, found.after);
          continue;
        }
        // 这次换掉了整项、早先只改过它里面几处：那几处的「之前」并进来。
        const inner = places.filter((one) => within(one.keys, found.keys));
        let start = found.before;
        for (const one of inner) start = start === undefined ? start : put(start, one.keys.slice(found.keys.length), one.before);
        places = places.filter((one) => !inner.includes(one));
        places.push({
          keys: found.keys, before: start, after: found.after,
          ...(textual(found.before, found.after) ? { text: { before: found.before, after: found.after } } : {}),
          ...(reordered(found.before, found.after) ? { steps: [{ before: found.before, after: found.after }] } : {}),
        });
      }
    }
  }
  return places;
}

// 几次里调换过先后的那些两两：「前 后」→ { a, b, was（头一次调换之前 a 在前没有）, is（最后一次调换之后） }。
function flips(steps) {
  const found = new Map();
  for (const { before, after } of steps) {
    const is = new Map(after.map((id, index) => [id, index]));
    const common = before.filter((id) => is.has(id));
    common.forEach((a, i) => common.slice(i + 1).forEach((b) => {
      if (is.get(a) < is.get(b)) return;
      // 这一次之前 a 在 b 前面，之后反过来。
      const key = a < b ? `${a}\n${b}` : `${b}\n${a}`;
      const first = a < b;
      const had = found.get(key);
      found.set(key, { a: first ? a : b, b: first ? b : a, was: had ? had.was : first, is: !first });
    }));
  }
  return [...found.values()];
}

const changed = ({ before, after, steps }) => (steps ? flips(steps).some(({ was, is }) => was !== is) : !equal(before, after));

function back({ before, after, text, steps }, now) {
  if (equal(now, before)) return true;
  // 反过来当一次「采纳」看：从改过的样子换回原来的，那几处是不是还立着（别处另有改动不算）。
  if (text && typeof now === 'string') return text.before !== text.after && stands({ before: text.after, after: text.before }, now);
  // 先后表：调换过的那些两两现在是不是又照原来的先后。别人添、删、挪别的不算。
  if (steps && isIds(now)) {
    const here = new Map(now.map((id, index) => [id, index]));
    return flips(steps).every(({ a, b, was }) => !here.has(a) || !here.has(b) || here.get(a) < here.get(b) === was);
  }
  return false;
}

/**
 * `adoptions`（[{ before, after }]，先的在前；各是路径 → 文档，没改的路径给不给都行、给就要两边都给）改过的地方，在 `now`（路径 → 文档）
 * 里是不是全都回到了最早那次之前的样子（撤销掉了，或有人改了回去）。什么都没改过、或每一处都来回抵消掉了，回答 false
 * （后一次把前一次改过的那处改回去的，那一处照样要停在最早之前的样子）。`items`：格式把一份文档切成哪几项（见 splitUp），不给就不切。
 */
export function reverted(adoptions, now, { items } = {}) {
  const docs = inItems(items, now);
  const places = placesOf(adoptions.map(({ before, after }) => ({ before: inItems(items, before), after: inItems(items, after) })));
  return places.some(changed) && places.every((place) => {
    const [path, ...keys] = place.keys;
    const doc = docs.get(path);
    return back(place, keys.length === 0 ? doc : valueAt(doc, keys));
  });
}

/* -------------------------------------------------------------------------- */
/* 要写的那几处，和人点「采纳」时看到的还一样不一样                                    */
/* -------------------------------------------------------------------------- */

/** 文字里的一处默认是改到的那几整行；只插进整行的，一行也没碰。 */
export const wholeLines = (text) => ({ from, to }) => {
  const start = text.lastIndexOf('\n', from - 1) + 1;
  if (from === to && from === start) return [from, to];
  const end = to > from && text[to - 1] === '\n' ? to : text.indexOf('\n', to) + 1 || text.length;
  return [start, end];
};

const flat = (text) => text.replaceAll('\r\n', '\n'); // 只换了换行写法的不算改

/** 一份文字里改到的几处，照先后：`was` 是那一处（整行、整条声明）原来的样子，`to` 是写上以后的样子，`is` 是换上去的几段。不记在第几行：上面多一行，它还是它。 */
function textPlaces(before, after, units) {
  const unitOf = units(before);
  const places = [];
  for (const { oldStart, oldEnd, newStart, newEnd } of textHunks(before, after)) {
    const text = after.slice(newStart, newEnd);
    const [start, end] = unitOf({ from: oldStart, to: oldEnd, text });
    let last = places.at(-1);
    if (last && start < last.end) [last.end, last.is] = [Math.max(last.end, end), [...last.is, text]];
    else places.push((last = { start, end, is: [text], newStart: newStart - (oldStart - start) }));
    last.newEnd = newEnd + (last.end - oldEnd); // 两处之间的字没变，前后一样长
  }
  return places.map(({ start, end, is, newStart, newEnd }) => ({ was: flat(before.slice(start, end)), to: flat(after.slice(newStart, newEnd)), is: is.map(flat) }));
}

/** 一份文档从 `before` 到 `after` 改到的几处；格式说了怎么切的，先按项分开（见 splitUp），每一处记着是哪一项里的。 */
function* placesIn(path, before, after, items) {
  const split = splitUp(items, path, [before, after]);
  if (!split) return yield* changedPlaces(before, after, [path]);
  const [was, is] = split;
  for (const item of new Set([...was.keys(), ...is.keys()])) yield* changedPlaces(was.get(item), is.get(item), [path, item]);
}

/** 改动 `changes` 写在 `docs` 上会改到的几处：对象按键一层层看，文字按 `units` 切，先后表只看多了谁、少了谁、哪两个对调了。 */
function placesWritten({ docs, changes }, units, items) {
  const [from, to] = [new Map(entriesOf(docs)), new Map(entriesOf(changes))];
  const places = [];
  for (const [path, after] of to) {
    for (const found of placesIn(path, from.get(path), after ?? undefined, items)) {
      const { keys, before: was, after: is } = found;
      if (textual(was, is)) places.push({ keys, parts: textPlaces(was, is, units) });
      else if (reordered(was, is)) {
        const [had, has] = [new Set(was), new Set(is)];
        places.push({ keys, parts: [{ was: null, is: [is.filter((id) => !had.has(id)).sort(), was.filter((id) => !has.has(id)).sort(), [...flips([{ before: was, after: is }]).values()]] }] });
      } else places.push({ keys, parts: [{ was: was ?? null, is: is ?? null }] });
    }
  }
  return new Map(places.map(({ keys, parts }) => [JSON.stringify(keys), parts]));
}

/**
 * 人点「采纳」时看到的那次改动 `seen`，到真要提交时重算成了 `next`（都是 { docs, changes }）：要写的还是不是那几处，原来的样子、换成的
 * 是不是都没变。别的地方变了不管。`others` 为假（这中间只有人自己的改动）时不看原来的样子，只看写上以后的、或换上去的那几段一样不一样：
 * 自己在同一行上多打了几个字的不算，照内容算、算出来成了另一样的算。
 * `units`：一份文字 → 问「[from, to) 换成 text，碰的是哪一段」，不给就按行。`items`：一份文档切成哪几项（见 splitUp），不给就不切。
 * `settle`：格式的规整（和模块写入时的一致，见 runtime 的 ProposalSettle），可以没有。别处改了甲、规整顺带挪的乙，不是别处改了乙：
 * 乙和人自己改的一样比，不看原来的样子。
 */
export function asSeen(seen, next, { others = true, units = wholeLines, items, settle } = {}) {
  const [one, two] = [placesWritten(seen, units, items), placesWritten(next, units, items)];
  const brought = new Map(); // 路径 → 是不是规整带过去的；对不上了才去问
  const byRule = (path) => {
    if (!brought.has(path)) brought.set(path, Boolean(settle) && broughtAlong(seen.docs, next.docs, path, settle));
    return brought.get(path);
  };
  return one.size === two.size && [...one].every(([key, parts]) => {
    const now = two.get(key);
    if (now?.length !== parts.length) return false;
    if (others && parts.every(({ was, is }, n) => equal(was, now[n].was) && equal(is, now[n].is))) return true;
    if (!parts.every(({ to, is }, n) => equal(is, now[n].is) || (to !== undefined && to === now[n].to))) return false;
    return !others || byRule(JSON.parse(key)[0]);
  });
}

/** 从 `from` 到 `to` 的改动里，`path` 那一份是不是规整顺带改成这样的：把别的改动照写一遍，规整出来的它就是现在这样。 */
function broughtAlong(from, to, path, settle) {
  const [was, now] = [new Map(entriesOf(from)), new Map(entriesOf(to))];
  if (!was.has(path) || !now.has(path)) return false;
  const rest = new Map([...new Set([...was.keys(), ...now.keys()])]
    .filter((one) => one !== path && !equal(was.get(one) ?? null, now.get(one) ?? null))
    .map((one) => [one, now.get(one) ?? null]));
  const { changes } = settle(was, rest);
  return changes.has(path) && equal(changes.get(path), now.get(path));
}
