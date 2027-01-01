// 换了原件，人先前的几步怎么接着退（steps.mjs 的 carry）：前后两张零件表 → 哪一件还认得准、那一项还是不是原来写的样子、值换成相对新原件的多少。纯函数。
// 动手的只认准的：认件只用 matchParts 答 `sure` 的。写进文件以后，从前挪的、换的就成了新原件自己的样子，所以新表里「没改」等于从前改到的那样：
//   设 P、P′ 是上一层换之前、之后到模型坐标，A、A′ 是上面各层的改动，D、D′ 是这一件自己的。要它回到 D0 的样子，就是 D0′ ＝ Q·D0·D⁻¹·Q⁻¹·D′，Q ＝ A′⁻¹·P′·P⁻¹·A。
//   Q 只有挪和同比放大时，D0′ 才照旧拆得成一项一项：挪的差乘上 Q 放大的倍数，大小相除，转右乘逆；转和缩还要绕的是同一个中心。拆不成的算跟不上。
import { equal } from '../proposal/values.mjs';
import { changesIn } from './compare.mjs';
import { above, apart, itemsOf, nowOf, sameTurn, shiftOf, sizeOf, tidy, turnFrom } from './edit.mjs';
import { IDENTITY, inverse, labelsOf, matchParts, times } from './parts.mjs';

const MODEL = 'model';
const upOf = (data) => (data.up === null ? MODEL : `parts/${data.up}`);
const at = (m, p) => [0, 1, 2].map((k) => m[k] * p[0] + m[4 + k] * p[1] + m[8 + k] * p[2] + m[12 + k]);
const shiftIn = (table, path) => (table.get(path).carrier === undefined && shiftOf(table.get(path), table.get(path).box.center)) || IDENTITY;

/** 上面各层的改动连起来，从整个模型往下。 */
function editsAbove(table, path) {
  let out = IDENTITY;
  for (let one = path; one !== MODEL;) {
    one = upOf(table.get(one));
    out = times(shiftIn(table, one), out);
  }
  return out;
}

/** 只有挪和同比放大的，放大了几倍；不是的 null。 */
function evenly(m) {
  const k = Math.hypot(m[0], m[1], m[2]);
  const even = [k, 0, 0, 0, 0, k, 0, 0, 0, 0, k, 0, m[12], m[13], m[14], 1];
  return k > 0 && !apart(even, m, 1) ? k : null;
}

/** 整个模型自己的几片（不归哪一件的），从前的每一片还在原处没有。 */
const piecesInPlace = (a, b, size) => a.own.every((piece, k) => !apart(piece.r || IDENTITY, b.own[k].r || IDENTITY, size));

/**
 * 整个模型自己那几片，还是不是从前那几片。
 * 「整个模型」当一处说话总是准的：一份文件只有一个。当一样东西去换色却不一定：它那几片没有号可认，文件里加一件、拿走一件，归它的就可能换成别的网格，样子还碰巧一样。
 * 所以零件要一件不多不少、件件认得准，那几片的形状和位置也都没变，才算。
 * `pair`：两边都是现在什么样的（nowOf）：人整个挪过的，那几片跟着挪了，不算换。
 */
function modelOwnsSamePieces({ before, after }, found) {
  const [a, b] = [before.get(MODEL), after.get(MODEL)];
  return before.size === after.size && [...found.values()].every(({ sure }) => sure)
    && a.own.length === b.own.length && a.own.every(({ shape }, k) => shape === b.own[k].shape) && piecesInPlace(a, b, sizeOf(b) || 1);
}

/** 整个模型还是不是从前那样：最上面的每一件都认得准、没动过，它自己的那几片也在原处。 */
function wholeStands(pair, found) {
  const { before, after } = pair, [a, b] = [before.get(MODEL), after.get(MODEL)];
  if (Boolean(a.stand) !== Boolean(b.stand)) return false;
  if (a.stand) return changesIn(pair, MODEL, MODEL, found).motion === null;
  const size = sizeOf(b) || 1;
  const tops = [...before].filter(([path, data]) => path !== MODEL && data.up === null);
  return tops.length + a.own.length > 0 && a.own.length <= b.own.length
    && piecesInPlace(a, b, size)
    && tops.every(([path]) => found.get(path).sure && changesIn(pair, path, found.get(path).to, found).motion === null);
}

/** 一件：`from`、`to` 是两张表里的路径。→ { path, keeps, value }，见 steps.mjs。 */
function follower({ before, after, pair, found, size }, from, to) {
  const [was, now] = [before.get(from), after.get(to)];
  const [had, has] = [itemsOf(was), itemsOf(now)];
  const placed = (() => { // 摆法照旧的 → { k: 挪的差乘几倍, still: 绕的还是不是同一个中心 }
    if (was.carrier !== undefined || now.carrier !== undefined) return null;
    if (!(from === MODEL ? wholeStands(pair, found) : changesIn(pair, from, to, found).motion === null)) return null;
    const over = (table, path) => above(table, path, table.get(MODEL).stand ?? IDENTITY);
    const [back, own] = [inverse(over(pair.before, from)), inverse(editsAbove(after, to))];
    if (!back || !own) return null;
    const parent = times(over(pair.after, to), back);
    const upper = editsAbove(before, from), k = evenly(times(own, times(parent, upper)));
    if (k === null) return null;
    const [a, b] = [at(times(parent, times(upper, shiftIn(before, from))), was.box.center), at(times(editsAbove(after, to), shiftIn(after, to)), now.box.center)];
    return { k, still: Math.hypot(...a.map((v, n) => v - b[n])) <= 1e-5 * size };
  })();
  const samePieces = from !== MODEL || modelOwnsSamePieces(pair, found);
  const sameLook = (k) => was.looks.length === now.looks?.length && was.spread[k] === now.spread[k];
  return {
    path: to,
    keeps(item) {
      if (!had.has(item) || !has.has(item)) return false;
      const [head, k, field] = item.split('.');
      if (head === 'move') return placed !== null;
      if (head === 'rotate' || head === 'scale') return placed !== null && placed.still;
      return head === 'paint' && samePieces && sameLook(k) && equal(had.get(item), has.get(item)) && (field !== 'plain' || was.looks[k].pic === now.looks[k].pic);
    },
    /** 从前的一个值，在新表里是多少。现在这样的，答的就是新表里现在记的。 */
    value(item, v) {
      const [a, b] = [had.get(item), has.get(item)], [head, k] = item.split('.');
      if (v === undefined || head === 'paint') return v;
      if (equal(v, a) || (head === 'rotate' && sameTurn(v, a))) return b;
      if (head === 'move') return tidy({ move: [0, 1, 2].map((n) => (n === Number(k) ? b + placed.k * (v - a) : 0)) }, size).move?.[k] ?? 0;
      if (head === 'scale') return tidy({ scale: (b * v) / a }).scale ?? 1;
      return tidy({ rotate: turnFrom(v, a, b) }).rotate ?? [0, 0, 0];
    },
  };
}

/**
 * `before`、`after`：换之前、之后的整份零件表 → null：没换原件；Map：从前的每一件 → { path, keeps(项), value(项, 值) }，说不准是哪一件的是 { path: null, name }。
 */
export function carry(before, after) {
  if (before.get(MODEL)?.src === after.get(MODEL)?.src) return null;
  const pair = { before: nowOf(before), after: nowOf(after), unchecked: [] };
  if (!before.get(MODEL)?.own || !after.get(MODEL)?.own) return new Map(); // 从前认的老表、件数太多的：没有记摆法，一件都不跟
  const found = matchParts(pair.before, pair.after), names = labelsOf(before);
  const known = { before, after, pair, found, size: sizeOf(after.get(MODEL)) || 1 };
  return new Map([...before.keys()].map((path) => {
    const hit = found.get(path);
    return [path, hit?.sure ? follower(known, path, hit.to) : { path: null, name: names.get(path)?.path }];
  }));
}
