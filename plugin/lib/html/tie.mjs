// 两份网页的元素谁是谁：旧的那份里的一样，在新的那份里是哪一样，照它在哪、和谁挨着说。纯函数，不引 node: 模块。
//
// 锚（anchor.mjs）只有记下来的那几个字，这里手上有整整两份，用的是锚用不上的东西，给「放回一样」（put-back.mjs）把关：
// - 牢靠的线索：里面够长的一块前后都只有一处、原样还在；一段够长的字开头或结尾前后都只有一处；前后都只有它叫这个 id。
//   带数字的 id 不算（plan-1、plan-2 前面插一张，后面的号都顺延，叫 plan-2 的是另一张了）。对上一处，往外一层层也对上；对出两种说法的都不算。
//   没写结束标签的、和紧跟着它的，到此为止：它里面装着谁看后面跟着谁，删掉一个，后面的就归了前面那一个。
// - 位置：从外往里一层层走，每一层先对上没变的，看它落在哪两个没变的中间；中间同名的前后一样多，按先后对；一个同名的都没有了，就是没了；多了少了的说不准。
// 两样说得不一样的，说不准。
import { edgesOf, idOf } from './page.mjs';
import { tagsIn } from './scan.mjs';

const DISTINCT = 12; // 和 anchor.mjs 的一样：再短的，删掉一处、别处又写一处是常事
const SHELL = new Set(['html', 'head', 'body']); // 写不写都行，不当一层
const VOID = new Set(['area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input', 'link', 'meta', 'source', 'track', 'wbr']);
const isDistinct = (one) => one.words.length >= DISTINCT && one.words.replace(/\s+/g, '').length >= DISTINCT;

/** 装着它的那一样；直接在页面上的是 null。 */
function outerOf(one) {
  let up = one.parent;
  while (up && SHELL.has(up.tag)) up = up.parent;
  return up;
}

/**
 * 它到哪为止说不说得准。没写结束标签、里面又装着东西的说不准：看后面跟着什么。里面有一个谁的都不是的结束标签的也说不准：
 * `<span><p>字</span><span>…</span>`，里面的 <p> 没写完，头一个 </span> 浏览器不认，外面那一个一直到后面别人的 </span> 才完。
 */
export function isBounded(page, one) {
  if (isOpenEnded(one)) return false;
  const ends = new Set([one.endTag?.start]);
  for (let { n } = one; page.elements[n]?.start < one.end; n += 1) ends.add(page.elements[n].endTag?.start);
  for (const { kind, start } of tagsIn(page.text.slice(one.start, one.end))) if (kind === 'close' && !ends.has(one.start + start)) return false;
  return true;
}

const MAY = new Set(['li', 'p', 'dt', 'dd', 'option', 'optgroup', 'tr', 'td', 'th', 'thead', 'tbody', 'tfoot', 'colgroup', 'caption', 'rt', 'rp']); // 结束标签可以不写的
const isOpenEnded = (one) => one.endTag === null && one.kids.length > 0;

/** 写坏了的：结束标签该写没写、或套错了位置被提前结束的，和没写完、里面有这种的。它们里面的会被挤到外面、排在它们后面。 */
function brokenIn(page) {
  const found = new Set();
  for (let k = page.tree.length - 1; k >= 0; k -= 1) { // 里面的先看
    const one = page.tree[k];
    if (one.endTag === null && !VOID.has(one.tag) && !SHELL.has(one.tag) && page.text[one.tagEnd - 2] !== '/' && (!MAY.has(one.tag) || one.kids.some((kid) => found.has(kid)))) found.add(one);
  }
  return found;
}

/** 装着谁靠不住的：没写结束标签的（本来就不用写的 `<br>` 不算），和紧跟着这种的。 */
function looseIn(layers) {
  const found = new Set();
  for (const list of layers.values()) {
    list.forEach((one, i) => {
      if (one.endTag === null && !VOID.has(one.tag)) found.add(one).add(list[i + 1]);
    });
  }
  return found;
}

/** 只出现一次的：名字 → 元素。 */
function onceBy(elements, keysOf) {
  const found = new Map();
  for (const one of elements) for (const key of keysOf(one)) found.set(key, found.has(key) ? null : one);
  return found;
}
const clues = [
  (one) => (isDistinct(one) ? [one.hash] : []),
  (one) => (one.kids.length === 0 ? edgesOf(one).map((edge) => `${one.tag}\0${edge}`) : []),
  (one) => (idOf(one) && !/\d/.test(idOf(one)) ? [`${one.tag}\0${idOf(one)}`] : []),
];

/** 牢靠的线索对上的：两边各一张表，元素 → 另一份里的那一个；对出两种说法的是 null。每个元素最多记一次、改一次，不管套多深都是一遍。 */
function tiesOf(old, now, mine, theirs) {
  const loose = [looseIn(mine), looseIn(theirs)];
  const ties = [new Map(), new Map()];
  const tie = (a, b) => {
    for (let [one, other] = [a, b]; one && other && one.tag === other.tag; [one, other] = [outerOf(one), outerOf(other)]) {
      if (one !== a && (loose[0].has(one) || loose[1].has(other))) return;
      const [was, is] = [ties[0].get(one), ties[1].get(other)];
      if (was === other || was === null || is === null) return;
      if (was === undefined && is === undefined) {
        ties[0].set(one, other);
        ties[1].set(other, one);
        continue;
      }
      if (was) ties[1].set(was, null);
      if (is) ties[0].set(is, null);
      ties[0].set(one, null);
      ties[1].set(other, null);
    }
  };
  for (const keysOf of clues) {
    const there = onceBy(now.elements, keysOf);
    for (const [key, one] of onceBy(old.elements, keysOf)) if (one && there.get(key)) tie(one, there.get(key));
  }
  return ties;
}

/** 每一层各装着哪些；直接在页面上的在 null 下。 */
function layersOf(page) {
  const layers = new Map([[null, []]]);
  for (const one of page.tree) {
    if (SHELL.has(one.tag)) continue;
    const up = outerOf(one);
    (layers.get(up) ?? layers.set(up, []).get(up)).push(one);
  }
  return layers;
}

/** 同一层里，`one` 照位置是 `b` 里的哪一样：元素、'gone' 或 'unsure'。`known(one)`、`taken(other)`：已经知道是谁的，不占位置；`broken`：写坏了的，在它后面的不能照位置数。 */
function inLayer(a, b, one, known, taken, broken) {
  const there = onceBy(b, ({ hash }) => [hash]);
  const same = [...onceBy(a, ({ hash }) => [hash])].filter(([hash, each]) => each && there.get(hash)).map(([hash, each]) => [each, there.get(hash)]);
  const at = new Map(b.map((each, j) => [each, j]));
  const pairs = new Map(same);
  if (pairs.has(one)) return pairs.get(one);
  const ends = new Set(pairs.values());
  // 没变的里头，前后次序也没乱的才当界：换了次序的，不知道动的是哪一个。
  const rows = [];
  a.forEach((each, i) => { if (pairs.has(each)) rows.push([i, at.get(pairs.get(each))]); });
  const least = [];
  for (let k = rows.length - 1, low = Infinity; k >= 0; k -= 1) {
    least[k] = low;
    low = Math.min(low, rows[k][1]);
  }
  const mine = a.indexOf(one);
  let [from, to] = [[-1, -1], [a.length, b.length]];
  let most = -1;
  for (const [k, row] of rows.entries()) {
    if (row[1] > most && row[1] < least[k]) {
      if (row[0] < mine) from = row;
      else { to = row; break; }
    }
    most = Math.max(most, row[1]);
  }
  const left = a.slice(from[0] + 1, to[0]).filter((each) => each === one || (!pairs.has(each) && !known(each)));
  const right = b.slice(from[1] + 1, to[1]).filter((each) => !ends.has(each) && !taken(each));
  const [was, is] = [left, right].map((list) => list.filter(({ tag }) => tag === one.tag));
  // 没写完的里面装着的，会被挤到这一层来、又被收进去：这时候数个数不算数。
  const many = (list) => list.filter(isOpenEnded).map(({ tag }) => tag).sort().join();
  if (many(left) !== many(right)) return 'unsure';
  const found = is[was.indexOf(one)];
  if ([...a.slice(0, mine), ...b.slice(0, found ? at.get(found) : to[1])].some((each) => broken.has(each))) return 'unsure';
  if (was.length === is.length) return found;
  // 一个同名的都没有，也没有别的多出来：没了。多出来别的，可能是换了个标签。
  return is.length === 0 && right.length < left.length && right.every(({ tag }) => left.some((each) => each.tag === tag)) ? 'gone' : 'unsure';
}

const none = () => false;

/** 两份网页（pageOf 的那种）对一遍。回答 `(one) => 元素 | 'gone' | 'unsure'`：旧的里的 `one` 在新的里是哪一样。 */
export function tie(old, now) {
  const [mine, theirs] = [layersOf(old), layersOf(now)];
  const [there, back] = tiesOf(old, now, mine, theirs);
  const broken = new Set([...brokenIn(old), ...brokenIn(now)]);
  const sure = (one) => Boolean(there.get(one));
  const find = (wanted) => {
    const path = [];
    for (let one = wanted; one; one = outerOf(one)) path.push(one);
    let up = null; // 外面那一层现在是哪一样
    for (const one of path.reverse()) {
      const b = up === 'gone' || up === 'unsure' ? null : theirs.get(up) ?? [];
      const a = mine.get(outerOf(one));
      const known = there.get(one);
      if (!known) {
        if (b) up = inLayer(a, b, one, sure, (other) => Boolean(back.get(other)), broken);
        continue;
      }
      // 线索说是它，再问位置（不看别的线索）：说的是另一样，就都不信。
      const spot = b ? inLayer(a, b, one, none, none, broken) : 'unsure';
      up = typeof spot === 'string' || spot === known ? known : 'unsure';
    }
    return up;
  };
  return find;
}

/**
 * `one` 里面有没有哪一样，现在到 `other` 外面去了：里面少了几份、外面多了几份。看直接装着的，和里面字够长的。
 */
export function movedOut(old, now, one, other) {
  const inside = (page, hash, home) => page.byHash.get(hash)?.filter((each) => each.start >= home.start && each.end <= home.end).length ?? 0;
  const seen = new Set();
  for (let { n } = one; old.elements[n]?.start < one.end; n += 1) {
    const each = old.elements[n];
    if (each === one || seen.has(each.hash) || (each.parent !== one && !isDistinct(each))) continue;
    seen.add(each.hash);
    const [was, is] = [inside(old, each.hash, one), inside(now, each.hash, other)];
    if (is < was && now.byHash.has(each.hash) && now.byHash.get(each.hash).length - is > old.byHash.get(each.hash).length - was) return true;
  }
  return false;
}
