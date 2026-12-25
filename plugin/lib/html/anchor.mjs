// 网页批注的锚：指着源码里的一个元素。纯函数，不引 node: 模块，画面和模块用同一份。
//
// 存进批注线程的 location：{ text, element, view? }，整个的 JSON 不超过 4096 字（comments.mjs）。
// - text：现有的文字锚（text/anchor.mjs），指着整个元素的源码，或元素里的一段（这时 element.part 为 true）；
// - element：{ tag, attrs: [[名, 值]…], words（自己的字）, around: [往上两层的字], n（那时是第几个开始标签）, line,
//     hash（整个元素的指纹：标签、属性、字、里面的全部，空白折掉）, kin?（外面有和它一样的开始标签、或只装着它的同名的壳时，外面各层的指纹）, id?（全文只有它叫这个 id）,
//     only?（全文没有第二个一模一样的）, lone?（带属性的开始标签全文只有它这样写）, kids?: [直接装着的头两个、末两个元素的指纹],
//     near?（别处有几个和 frame 那一块像的、和它自己像的）,
//     frame?: [指纹, 在树上往后数第几个, 那一块的 kin]（自己不够独特时，包着它的、最近的独特的一块）, same?: [一样的有几个, 我是第几个], part?, seen?, sure? }。
//   sure：记下它的时候就不是准的。
//   seen：光凭源码里的元素说不清是画面上哪一样时才有：{ words（看见的字）, trail?, copy?, near? }，几项照框里的手说的原样收着（editor-kit 的 frame/inside-talk.ts）。
//     有 trail 的是脚本画出来的，元素是它最近的带记号的祖先；只有 copy 的，元素就是它，画面上有好几份。
// - view：人是在画面上怎么指的，元素怎么变都不动它：{ wide（那时网页多宽）, of: [它那时多宽, 多高], at?: [从左, 从上]（点在它的哪里，0～1）,
//     empty?（指的不是它，是它里面空着的那一点）, beside?: { tag, words }（空处旁边最近的是谁） }。
//
// 源码里一个对得上的开始标签都没有（没写 <body> 的网页，点了空白处）时，锚的是整份：{ whole: true, view?, seen? }。
//
// 认回来带把握，协议的四档：准的、推的、猜的、没了。「准的」只在有凭据、而且凭据在新的这份里只对得上一处时才说：
//   1. 知道是哪几处替换（edits 的 spans），开始标签和结束标签都没被动到；
//   2. 它自己、或包着它的一块原样还在（指纹一样），那一块够独特，前后两份里都只有一处，别处也没多出一块像它的；
//   3. 只有它叫这个 id，字也还像；
//   4. 它的源码连同前后各 32 个字原样还在，都只有一处，别处也没多出一个像它的；
//   5. 整页只能有一个的（html、head、body）。
// 只比对两份文字、看开始标签「没被改动段碰到」不算凭据：相同的几张卡片删掉一张，比出来的改动段会滑到隔壁，标签对上的是另一张。
// 凭据都没有时按样子认（标签、自己的字、属性、往上两层的字），认得出的是推的；一样好的有好几个、或只剩文字锚认得出的是猜的；再不行就是没了。
import { isAnchor, locate, locateKept, makeAnchor, follow as followText, touches } from '../text/anchor.mjs';
import { textHunks } from '../text/diff.mjs';
import { cut } from '../text.mjs';
import { fewIn } from './words.mjs';
import { edgesOf, hashOf, idOf, innermost, lineOf, pageOf } from './page.mjs';

/** 把握，从好到差。 */
export const GRADES = ['exact', 'likely', 'guess', 'gone'];
export const worst = (...grades) => GRADES[Math.max(...grades.map((one) => GRADES.indexOf(one ?? 'exact')))];

const ROOM = 4000; // location 整个的 JSON，留一点给别的键
const ELEMENT_ROOM = 1400;
const PICTURE_ROOM = 1600; // seen 和 view 合起来：剩下的留给文字锚，它最少也要 900 左右
const SEEN = 120; // 框里的手给的字最多这么长（inside-find.ts 的 WORDS）：再截就和画面上的对不上了，所以存满
const SAME_SPOT = 12; // 空处的两点横竖都差不到这么多像素，算同一处
const DISTINCT = 12; // 字不少于这么多（不算空白），才算独特：再短的删掉一处、别处又写一处是常事
const LONE = new Set(['html', 'head', 'body']);
const NAMES = ['id', 'class', 'name', 'type', 'href', 'src']; // 记不下全部属性时先记这几样

const bareOf = (text) => text.replace(/\s+/g, '');
const startTag = (one) => `${one.tag}\0${one.attrs.map(([name, value]) => `${name}=${value}`).sort().join('\0')}`;
/**
 * 外面有和它一样的开始标签（<div> 里的 <div>），或外面有只装着它的同名的壳时，外面一层一层都是什么、是不是只装着它；没有就是空串。
 * 里面多包一层一样的、和外面多包一层一样的，写出来一个字不差，分不清哪层是原来的：这时外面要一层不变，才能说准。
 */
function kinOf(one) {
  const mine = startTag(one);
  const words = bareOf(one.words);
  const outer = []; // 每一层：开始标签，和它是不是只装着这一块
  let alike = false;
  let alone = true;
  for (let up = one.parent; up; up = up.parent) {
    alone &&= up.kids.length === 1 && bareOf(up.words) === words;
    const tag = startTag(up);
    if (tag === mine || (alone && up.tag === one.tag)) alike = true;
    outer.push(alone ? `${tag}\0=` : tag);
  }
  return alike ? hashOf(outer.join('\n')) : '';
}
/** 往上最近的两层、字和里面一层不一样的（只包了一层壳的跳过）。 */
function aroundOf(one, size) {
  const found = [];
  let inner = one.words;
  for (let up = one.parent; up && found.length < 2; up = up.parent) {
    if (up.words === inner) continue;
    found.push(cut(up.words, size));
    inner = up.words;
  }
  return found;
}
const only = (page, one) => page.byHash.get(one.hash).length === 1;
const isDistinct = (one) => bareOf(one.words).length >= DISTINCT;

/**
 * 别处有几个和它像、又不是一模一样的（字的开头或结尾一样，整段也有六成像；或者也直接装着它里面够长的一块；包着它的、它里面的不算）。字太短的看外面最近的、字够长的那一层；没有这样一层就数同名的。
 * 抄一份、再把原来那份改几个字，和「新写了一份像它的」分不清：这个数比记下时多了，就不能说准。
 */
function nearOf(page, one) {
  let look = one;
  while (look && !isDistinct(look)) look = look.parent;
  if (!look) return page.byTag.get(one.tag).length;
  const found = new Set();
  const apart = (other) => other.hash !== look.hash && !found.has(other) && !(other.start <= one.start && other.end >= one.end) && !(other.start >= look.start && other.end <= look.end);
  for (const key of edgesOf(look)) {
    for (const other of page.edges.get(key)) if (apart(other) && alike(cut(other.words, 80), cut(look.words, 80)) >= 0.6) found.add(other);
  }
  for (const kid of look.kids.filter(isDistinct).slice(0, 4)) {
    for (const { parent } of page.byHash.get(kid.hash)) if (parent && apart(parent)) found.add(parent);
  }
  return found.size;
}

/** 和它一模一样、外面也一样、按记下来的东西分不开的那几个（含自己），按先后。 */
function twinsOf(page, one) {
  const alike = page.byHash.get(one.hash);
  if (alike.length === 1) return alike;
  const mine = aroundOf(one, 60).join('\0');
  return alike.filter((other) => other === one || aroundOf(other, 60).join('\0') === mine);
}

/** 一个元素值得记下的东西。 */
function describe(page, one) {
  const id = idOf(one);
  let frame = one;
  while (frame && !(only(page, frame) && isDistinct(frame))) frame = frame.parent;
  const twins = twinsOf(page, one);
  const mine = startTag(one);
  const lone = one.attrs.length > 0 && page.byTag.get(one.tag).filter((other) => startTag(other) === mine).length === 1;
  const kin = kinOf(one);
  const near = [frame ? nearOf(page, frame) : 0, only(page, one) ? nearOf(page, one) : 0];
  const frameKin = frame ? kinOf(frame) : '';
  const order = [...one.attrs].sort((a, b) => (NAMES.indexOf(a[0]) + 1 || 99) - (NAMES.indexOf(b[0]) + 1 || 99));
  for (let size = 80; ; size = Math.floor(size / 2)) {
    const element = {
      tag: cut(one.tag, 40), words: cut(one.words, size), attrs: order.slice(0, 6).map(([name, value]) => [cut(name, 30), cut(value, size)]), around: aroundOf(one, Math.min(size, 60)),
      n: one.n, line: lineOf(page, one.start), hash: one.hash,
      ...(only(page, one) ? { only: true } : {}),
      ...(lone ? { lone: true } : {}),
      ...(one.kids.length > 0 ? { kids: [...new Set([...one.kids.slice(0, 2), ...one.kids.slice(-2)].map((kid) => kid.hash))] } : {}),
      ...(kin ? { kin } : {}),
      ...(near[0] || near[1] ? { near } : {}),
      ...(id && id.length <= 60 && page.ids.get(id) === 1 ? { id } : {}),
      ...(frame ? { frame: [frame.hash, one.k - frame.k, frameKin] } : {}),
      ...(twins.length > 1 ? { same: [twins.length, twins.indexOf(one) + 1] } : {}),
    };
    if (JSON.stringify(element).length <= ELEMENT_ROOM || size < 5) return element;
  }
}

const ratio = (value) => Math.round(Math.min(1, Math.max(0, value)) * 1000) / 1000;
const count = (value) => Math.min(1e7, Math.max(0, Math.round(value)));

/**
 * 把画面上的那几项收拾成放得下的：{ seen?, view? }，JSON 合起来不超过 PICTURE_ROOM。放不下时先不要旁边最近的是谁，再不要外面那一行的字，最后不要路。
 * 没有了外面那一行的字、没有了路，画面上就可能找不回来：那是说「找不到」，不会挂到别的上。字和路不截短、不收拾（第 120 个字正好是空格也留着）：差一点就和画面上的对不上，还占地方。
 */
function pictureOf(seen, view) {
  const words = (value, most) => cut(value ?? '', most);
  const kept = seen && {
    words: words(seen.words, SEEN),
    ...(seen.trail ? { trail: seen.trail.map(([tag, at, of]) => [tag, count(at), count(of)]) } : {}),
    ...(seen.copy ? { copy: seen.copy.map(count) } : {}),
    ...(seen.near ? { near: [count(seen.near[0]), words(seen.near[1], SEEN)] } : {}),
  };
  const looked = view && {
    wide: count(view.wide), of: view.of.map(count),
    ...(view.at ? { at: view.at.map(ratio) } : {}),
    ...(view.at && view.empty ? { empty: true } : {}),
    ...(view.at && view.empty && view.beside ? { beside: { tag: cut(view.beside.tag, 40), words: words(view.beside.words, 40) } } : {}),
  };
  const fits = () => JSON.stringify([kept, looked]).length <= PICTURE_ROOM;
  if (!fits() && looked) delete looked.beside;
  if (!fits() && kept?.near) kept.near = [0, ''];
  if (!fits() && kept?.trail) kept.trail = [];
  return { ...(kept ? { seen: kept } : {}), ...(looked ? { view: looked } : {}) };
}

/**
 * 给第 `n` 个开始标签的元素建锚，回答 location 里的 { text, element, view? }；没有这个元素抛 RangeError。
 * - `from`、`to`：指的是元素里的一段源码（选中的几个字）时给，不给就是整个元素；
 * - `seen`、`view`：画面上看见的是哪一样、点在哪，见文件开头；框里的手说的一句话直接交给 {@link anchorFrom}；
 * - `sure`：这个位置本身就是推的、猜的（照着旧锚认出来又重建的），记下来，以后不会越认越准。
 */
export function anchorOf(text, n, { from, to, seen, view, sure } = {}) {
  const page = pageOf(text);
  const one = page.elements[n];
  if (!one) throw new RangeError(`没有第 ${n} 个开始标签`);
  const [start, end] = from === undefined ? [one.start, one.end] : [from, to];
  const part = start !== one.start || end !== one.end;
  const picture = pictureOf(seen, view);
  const element = { ...describe(page, one), ...(part ? { part: true } : {}), ...(picture.seen ? { seen: picture.seen } : {}), ...(sure && sure !== 'exact' ? { sure } : {}) };
  const rest = { element, ...(picture.view ? { view: picture.view } : {}) };
  return { text: makeAnchor(text, start, end, ROOM - JSON.stringify(rest).length), ...rest };
}

/** 只隔着一层解析器自己补的标签：没写的 `<body>`，直接写着行的表格里的 `<tbody>`。那不是脚本画的，指的就是写着的那一层（`one`；一个标签都没写是 undefined，就是整页）。 */
const implied = (one, trail) => trail?.length === 1 && ((trail[0][0] === 'body' && (!one || one.tag === 'html')) || (trail[0][0] === 'tbody' && one?.tag === 'table' && one.kids.some((kid) => kid.tag === 'tr')));

/**
 * 框里的手指中的一样东西（inside-talk.ts 的 Described）→ 存下来的 location。`part`：选中的是里面的几个字，源码里的 { start, end }（words.mjs）。
 * 编号和标签名对不上（画面上是旧的一份，或网页自己写了编号）回答 null，让人重新指。
 */
export function anchorFrom(text, { n, tag, words, trail, copy, near, spot, empty, size, wide, beside }, part = null) {
  const one = pageOf(text).elements[n];
  const seen = (trail || copy) && !(n < 0 && !trail) && !implied(one, trail) ? { words, trail, copy, near } : undefined;
  const view = { wide, of: size, at: spot, empty, beside };
  if (n < 0) return part ? anchorAround(text, part.start, part.end) : { whole: true, ...pictureOf(seen, view) };
  return one?.tag === tag ? anchorOf(text, n, { seen, view, ...(part ? { from: part.start, to: part.end } : {}) }) : null;
}

/**
 * 存下来的 location → 画面上的哪一处：{ sure, at }，`at` 交给框里的手（inside-talk.ts 的 Target），说不出来是 null。
 * `sure` 说的是源码里的那个元素，指着里面几个字的，那几个字不在原处了最多是推的；脚本画的东西还在不在，要框里的手认了才知道。
 */
export function targetOf(text, location) {
  const { view } = location;
  const spot = view?.at ? { spot: view.at, ...(view.empty ? { empty: true } : {}) } : {};
  if (location.whole === true) {
    const { seen = { trail: [['body', 0, 1]] } } = location;
    return { sure: 'exact', at: view && seen.trail.length > 0 ? { n: -1, ...seen, ...spot } : null };
  }
  const { sure, element, part } = findAnchor(text, location);
  const { seen } = location.element;
  const few = part && !seen?.trail && fewIn(pageOf(text), element, part);
  return { sure: part === null ? worst(sure, 'likely') : sure, at: !element || seen?.trail?.length === 0 ? null : { n: element.n, ...seen, ...spot, ...(few ? { few } : {}) } };
}

export const isElementAnchor = (location) => typeof location?.element?.tag === 'string' && typeof location.element.hash === 'string' && Array.isArray(location.element.around) && isAnchor(location.text);

// ---- 按样子认 ----

const grams = new Map(); // 一小段字 → 相邻两个字的集合；同一段字一次比较里要用很多回
function gramsOf(text) {
  let found = grams.get(text);
  if (!found) {
    found = new Set(Array.from({ length: Math.max(1, text.length - 1) }, (_, i) => text.slice(i, i + 2)));
    if (grams.size > 5000) grams.clear();
    grams.set(text, found);
  }
  return found;
}
/** 两小段字有几分像（0～1），不看空白。 */
function alike(a, b) {
  if (a === b) return 1;
  const [x, y] = [gramsOf(bareOf(a)), gramsOf(bareOf(b))];
  let both = 0;
  for (const gram of x) if (y.has(gram)) both += 1;
  return (2 * both) / (x.size + y.size);
}
const said = (attrs) => attrs.map(([name, value]) => `${name}=${value}`).join(' ');

function likeness(one, was) {
  const size = Math.max(was.words.length, 5);
  // 装着的东西增删过，开头的字就全变了：还装着几个原来的，也算自己的样子。
  const held = was.kids?.length > 0 ? was.kids.filter((hash) => one.kids.some((kid) => kid.hash === hash)).length / was.kids.length : 0;
  const own = Math.max(held, alike(cut(one.words, was.words.length < 80 && one.words.length <= 80 ? 80 : size), was.words));
  const now = aroundOf(one, 60);
  const around = was.around.length === 0 ? (now.length === 0 ? 1 : 0.5) : was.around.reduce((sum, words, i) => sum + alike(now[i] ?? '', words), 0) / was.around.length;
  const attrs = was.attrs.length === 0 && one.attrs.length === 0 ? 1 : alike(said(was.attrs.map(([name]) => [name, cut(one.attrs.find(([key]) => key === name)?.[1] ?? '', 80)])), said(was.attrs));
  return { one, own, around, attrs, score: 3 * own + 4 * around + attrs + (kinOf(one) === (was.kin ?? '') ? 0.2 : 0) };
}
const passes = ({ own, around, attrs }, was) => around >= 0.6 && own >= 0.4 && (was.words !== '' || attrs >= 0.7);

function byLooks(page, was) {
  // 原来全文独一份、现在也只有一份一模一样的：太短，或外面变了，说不准，但多半就是它。
  const same = was.only ? page.byHash.get(was.hash) : undefined;
  if (same?.length === 1 && (kinOf(same[0]) === (was.kin ?? ''))) return { sure: 'likely', one: same[0] };
  const every = (page.byTag.get(was.tag) ?? []).map((one) => likeness(one, was));
  const scored = every.filter((found) => passes(found, was)).sort((a, b) => b.score - a.score || Math.abs(a.one.n - was.n) - Math.abs(b.one.n - was.n));
  if (scored.length === 0) {
    // 字整个换掉了，可开始标签写得一样的前后都只有这一个，外面也还像：多半是它。
    const alone = was.lone ? every.filter((found) => found.attrs === 1) : [];
    return alone.length === 1 && alone[0].around >= 0.6 ? { sure: 'likely', one: alone[0].one } : null;
  }
  const close = scored.filter((found) => scored[0].score - found.score < 0.15).map((found) => found.one).sort((a, b) => a.n - b.n);
  if (close.length === 1) return { sure: was.same ? 'guess' : 'likely', one: close[0] }; // 原来有几个一样的，现在只剩一个：不知道剩的是不是它
  // 一样好的有几个：个数没变、还是一模一样的那几个，按「第几个」认是推的；个数变了只能猜，排不到那么后面就是没了。
  const [count, k] = was.same ?? [1, 1];
  const twins = close.every((one) => one.hash === close[0].hash);
  if (twins && was.same && close.length === count) return { sure: 'likely', one: close[k - 1], twins: close };
  if (was.same && k > close.length) return null;
  return { sure: 'guess', one: was.same ? close[k - 1] : scored[0].one, twins: close };
}

// ---- 认回来 ----

/** 凭记下来的东西，有没有一处能说准。 */
function pinned(page, { text: anchor, element: was }) {
  if (LONE.has(was.tag)) return page.byTag.get(was.tag)?.[0] ?? null;
  const ok = (one, kin) => (one && one.tag === was.tag && (kin === undefined || kinOf(one) === kin) ? one : null);
  // 多出来一个像它的：可能抄了一份、又改了原来那份，说不准哪个是它。
  const [nearFrame, nearSelf] = was.near ?? [0, 0];
  if (was.frame) {
    const [hash, offset, kin] = was.frame;
    const found = page.byHash.get(hash);
    if (found?.length === 1 && isDistinct(found[0]) && kinOf(found[0]) === kin && nearOf(page, found[0]) <= nearFrame) {
      const one = ok(page.tree[found[0].k + offset]);
      if (one?.hash === was.hash) return one;
    }
  }
  if (was.id && page.ids.get(was.id) === 1) {
    const one = ok((page.byTag.get(was.tag) ?? []).find((each) => idOf(each) === was.id));
    if (one && alike(cut(one.words, 80), was.words) >= 0.5) return one;
  }
  if (was.only && !was.part && anchor.tail === undefined) {
    const whole = anchor.prefix + anchor.quote + anchor.suffix;
    const at = page.text.indexOf(whole);
    if (at >= 0 && page.text.indexOf(whole, at + 1) < 0) {
      const one = ok(page.starts.get(at + anchor.prefix.length), was.kin ?? '');
      if (one?.hash === was.hash && only(page, one) && nearOf(page, one) <= nearSelf) return one;
    }
  }
  return null;
}

/** 文字锚认得出的那一段，落在哪个同名的元素上；要和记下的样子不矛盾。 */
function byText(page, { text: anchor, element: was }) {
  const found = locateKept(page.text, anchor);
  if (!found) return null;
  let best = null;
  for (const one of page.byTag.get(was.tag) ?? []) {
    if (one.start >= found.end) break;
    const share = (Math.min(found.end, one.end) - Math.max(found.start, one.start)) / Math.max(found.end - found.start, one.end - one.start);
    if (share > (best?.share ?? 0)) best = { one, share };
  }
  if (!best) return null;
  const { own, around, attrs } = likeness(best.one, was);
  return around >= 0.6 && own >= 0.4 && attrs >= 0.3 ? best.one : null;
}

/** 元素里的那一段现在在哪：先整份找，落在元素外面的不算，再在元素里找恰好一处的。 */
function partIn(text, anchor, one) {
  const found = locate(text, anchor);
  if (found && found.start >= one.start && found.end <= one.end) return { start: found.start, end: found.end };
  if (anchor.tail !== undefined) return null;
  const inside = text.slice(one.start, one.end);
  const at = inside.indexOf(anchor.quote);
  return at >= 0 && inside.indexOf(anchor.quote, at + 1) < 0 ? { start: one.start + at, end: one.start + at + anchor.quote.length } : null;
}

/**
 * 锚着的元素在这份文字里是哪个：{ sure: exact | likely | guess | gone, element（pageOf 的那种，没了为 null）, twins?（现在分不开的有几个、它是第几个：{ count, index }）, part?（锚的是里面一段时，那一段的 { start, end }，找不到为 null） }。
 * 脚本画出来的（element.seen.trail）说的是带记号的祖先有几分准；人点的那样东西本身最多是推的。
 */
export function findAnchor(text, location) {
  const page = pageOf(text);
  const { element: was } = location;
  const sure = pinned(page, location);
  let found = sure ? { sure: 'exact', one: sure } : byLooks(page, was);
  if (!found) {
    const one = byText(page, location);
    found = one ? { sure: 'guess', one } : null;
  }
  if (!found) return { sure: 'gone', element: null };
  const twins = found.twins ?? twinsOf(page, found.one);
  return {
    sure: worst(found.sure, was.sure), element: found.one,
    ...(twins.length > 1 ? { twins: { count: twins.length, index: twins.indexOf(found.one) + 1 } } : {}),
    ...(was.part ? { part: partIn(text, location.text, found.one) } : {}),
  };
}

// 换掉的一段里，两头没变的部分各有多长。只有中间变了的全是字、不带标签时才算数：里面的东西挪过、删过时，两头对得上可能只是凑巧（每张卡片都以一样的按钮结尾）。
function unchangedEnds(was, now) {
  const short = Math.min(was.length, now.length);
  let [head, tail] = [0, 0];
  while (head < short && was[head] === now[head]) head += 1;
  while (tail < short - head && was[was.length - 1 - tail] === now[now.length - 1 - tail]) tail += 1;
  return /[<>]/.test(was.slice(head, was.length - tail) + now.slice(head, now.length - tail)) ? [0, 0] : [head, tail];
}
// 知道是哪几处替换时（spans：整段换掉的范围），一个标签有没有原样留下：回答它在新文字里的位置，动到了为 null。
// 助手写的 old 常常多带几个字（连标签一起写进去，只改里面的字）：标签落在换掉的一段两头没变的部分里，也是原样留下。
function kept(before, after, spans, start, end) {
  let shift = 0;
  for (const span of spans) {
    if (span.oldEnd <= start) shift = span.newEnd - span.oldEnd;
    else if (span.oldStart >= end) break;
    else {
      const [head, tail] = unchangedEnds(before.slice(span.oldStart, span.oldEnd), after.slice(span.newStart, span.newEnd));
      if (end > span.oldStart + head) {
        if (start < span.oldEnd - tail) return null;
        shift = span.newEnd - span.oldEnd;
      }
    }
  }
  return start + shift;
}
// 回答它在新文字里是哪个；标签动到了、说不清为 null。`torn`：标签没动，它自己或外面哪一层原来的内容却到别处去了。
function carried(old, now, spans, one) {
  const start = kept(old.text, now.text, spans, one.start, one.tagEnd);
  const next = start === null ? undefined : now.starts.get(start);
  if (!next || next.tag !== one.tag) return null;
  if (one.endTag) {
    if (!next.endTag || kept(old.text, now.text, spans, one.endTag.start, one.endTag.end) !== next.endTag.start) return null;
  } else if (one.end > one.tagEnd) {
    // 没写结束标签：到哪为止要看里面和后面有什么标签，碰到它里面的改动只要带标签就说不准。
    const near = spans.filter((span) => span.oldStart <= one.end && span.oldEnd >= one.tagEnd);
    if (near.some((span) => span.oldStart < one.tagEnd || span.oldEnd > one.end || /[<>]/.test(old.text.slice(span.oldStart, span.oldEnd) + now.text.slice(span.newStart, span.newEnd)))) return null;
  }
  // 里面多出、少掉一层一样的壳：分不清动的是里面那层还是外面这层。
  const shells = (each) => each.kids.filter((kid) => startTag(kid) === startTag(one)).length;
  if (shells(next) !== shells(one)) return null;
  // 壳还在，原来那一整块内容却原样出现在了别处（两个格子、两行、两张卡片对调了里面的字）：是改了字还是换了位置，分不清。它外面的哪一层这样，它也一样说不清。
  for (let [was, is] = [one, next]; was && is; [was, is] = [was.parent, is.parent]) {
    if (was.hash !== is.hash && (now.byHash.get(was.hash)?.length ?? 0) >= old.byHash.get(was.hash).length) return { torn: true };
  }
  return { next };
}

let compared = null; // 最近比过的一对：一次改动要给每条批注跟一遍，大网页整份比一次就要几十到上百毫秒
function hunksOf(before, after) {
  if (compared?.before !== before || compared.after !== after) compared = { before, after, hunks: textHunks(before, after) };
  return compared.hunks;
}

/**
 * 从 `before` 改成 `after`，锚跟到哪：{ sure, element, location（跟过去的锚；没了、猜的照旧不动）, touched（这一次改动碰没碰到它） }。
 * `spans`：真的知道只换了哪几段时给（text/edits.mjs 的 applyEdits）；没有就按两份文字认。改之前就认不出的回答 gone。
 */
export function followAnchor(location, before, after, spans = null) {
  const was = findAnchor(before, location);
  if (!was.element) return { sure: 'gone', element: null, location, touched: findAnchor(after, location).element !== null };
  if (before === after) return { ...was, location, touched: false };
  const { element: { seen, part }, view } = location;
  // 照改之前的样子重新记一遍再认：凭据是最新的。
  const fresh = { text: location.text, element: anchorOf(before, was.element.n, { seen, view }).element };
  if (part) fresh.element.part = true;
  else fresh.text = anchorOf(before, was.element.n, { seen, view }).text;
  const page = pageOf(after);
  const same = spans && carried(pageOf(before), page, spans, was.element);
  const now = same?.next ? { sure: 'exact', element: same.next } : findAnchor(after, fresh);
  const sure = worst(was.sure, now.sure, same?.torn && now.element ? 'likely' : 'exact');
  if (!now.element) return { sure: 'gone', element: null, location, touched: true };
  let touched = now.element.hash !== was.element.hash || now.sure !== 'exact' || Boolean(same?.torn);
  let place = null;
  if (part && was.part) {
    const hunks = hunksOf(before, after);
    const moved = followText(location.text, before, after, hunks);
    place = moved && moved.start >= now.element.start && moved.end <= now.element.end ? moved : null;
    // 说的是里面一段：同一个元素里别处的字改了不算碰到它。
    if (place && now.sure === 'exact') touched = touches(hunks, was.part) || after.slice(now.element.start, now.element.tagEnd) !== before.slice(was.element.start, was.element.tagEnd);
  }
  if (sure === 'guess') return { ...now, sure, location, touched };
  const next = anchorOf(after, now.element.n, { seen, view, sure, ...(place ? { from: place.start, to: place.end } : {}) });
  if (part && !place) Object.assign(next, { text: location.text, element: { ...next.element, part: true } });
  return { ...now, sure, ...(part ? { part: place && { start: place.start, end: place.end } } : {}), location: { ...location, ...next }, touched };
}

/**
 * 照样子认不出了，可两份文字比下来，它的开始、结束标签都落在没变的地方，自己的字或外面的字也还有一样像：多半就在原处，只是改得多。
 * 回答 { element, part? }，只能当猜的用（相同的几个删掉一个，比出来的会滑到隔壁）；说不出来回答 null。
 */
function stayed(location, before, after) {
  const was = findAnchor(before, location).element;
  const one = was && carried(pageOf(before), pageOf(after), hunksOf(before, after), was)?.next;
  if (!one) return null;
  const { own, around } = likeness(one, describe(pageOf(before), was));
  if (!((was.words !== '' && own >= 0.4) || around >= 0.6)) return null;
  return { element: one, ...(location.element.part ? { part: partIn(after, location.text, one) } : {}) };
}

/**
 * 从 `before` 改成 `after`，存下的锚该换成什么样；不用换回答 null。
 * 旧锚自己还认得出同一个的不换：账不用每次都写，改回去时也还是原来的凭据。跟到的最多和原来一样准，猜的记下来还是猜的。
 */
export function keepAnchor(location, before, after) {
  if (before === after) return null;
  const moved = followAnchor(location, before, after);
  const again = findAnchor(after, location);
  const guessed = ({ element, part }) => {
    const { element: { seen, part: few }, view } = location;
    const next = anchorOf(after, element.n, { seen, view, sure: 'guess', ...(few && part ? { from: part.start, to: part.end } : {}) });
    return { ...location, ...next, ...(few && !part ? { text: location.text, element: { ...next.element, part: true } } : {}) };
  };
  if (!moved.element) {
    const near = again.element ? null : stayed(location, before, after);
    return near && guessed(near);
  }
  if (moved.sure === 'guess') return again.element ? null : guessed(moved);
  if (again.sure === 'exact' && moved.sure !== 'exact') return null; // 又和留话时一字不差了：改回去、放回来的
  if (again.element === moved.element) {
    const same = again.part?.start === moved.part?.start && again.part?.end === moved.part?.end;
    return same && again.sure === moved.sure ? null : moved.location;
  }
  if (moved.sure === 'likely') {
    // 认到的这一个改之前就在，那时它不是指着的那一个：指着的删掉了，不挂到旁边长得像的上。
    const old = pageOf(before).byHash.get(moved.element.hash);
    if (old && !old.includes(findAnchor(before, location).element)) return null;
  }
  return moved.location;
}

/** 两个锚在这份文字里说的是不是同一处；有一个说不准是哪里的不算。空处的两点差不到半指宽的算同一处。 */
export function samePlace(text, a, b) {
  const [one, two] = [a, b].map((location) => (location.whole ? { sure: 'exact', element: null } : findAnchor(text, location)));
  if (![one, two].every(({ sure }) => sure === 'exact' || sure === 'likely') || one.element !== two.element) return false;
  if (Boolean(a.element?.part) !== Boolean(b.element?.part) || (a.element?.part && !(one.part && two.part && one.part.start === two.part.start && one.part.end === two.part.end))) return false;
  const drawn = ({ element, seen = element?.seen }) => JSON.stringify([seen?.trail ?? null, seen?.copy ?? null]);
  if (drawn(a) !== drawn(b) || Boolean(a.view?.empty) !== Boolean(b.view?.empty)) return false;
  return !a.view?.empty || a.view.at.every((value, i) => Math.abs(value * a.view.of[i] - b.view.at[i] * b.view.of[i]) <= SAME_SPOT);
}

/** 整页的那两样：锚着它们的不算套着别的，不然选什么都套在里面。 */
const WHOLE_PAGE = new Set(['html', 'body']);
/** 说的是不是整个网页：锚着整份、`<html>`、`<body>`。脚本在它们里面画出来的不算，那是它自己的一块。 */
export function wholePage(text, location) {
  if ((location.element?.seen ?? location.seen)?.trail?.length) return false;
  return location.whole === true || WHOLE_PAGE.has(findAnchor(text, location).element?.tag);
}
const holds = (outer, inner) => {
  for (let up = inner; up; up = up.parent) if (up === outer) return true;
  return false;
};
/** 一个锚指的东西在源码的哪个元素上；脚本画出来的只知道带记号的祖先。整页的、认不准的回答 null。 */
function standOf(text, location) {
  if (location.whole === true) return null;
  const { sure, element } = findAnchor(text, location);
  if (!element || (sure !== 'exact' && sure !== 'likely')) return null;
  const { seen } = location.element;
  return { element, drawn: Boolean(seen?.trail), copy: seen?.copy };
}

/**
 * 两处的关系（都是存下来的 location）：`a` 和 `b` 是同一个元素（'same'）、套着 `b`（'around'）、在 `b` 里面（'inside'），
 * 还是互不相干、在源码里排在它前面或后面（'before'、'after'）。指着几个字的按它们所在的那个元素算。
 * html、body 不算套着别的。脚本画出来的在源码里只知道带记号的祖先，只答得出它在谁里面。别的、认不准的都回答 null。
 */
export function relationOf(text, a, b) {
  const [one, two] = [a, b].map((location) => standOf(text, location));
  if (!one || !two) return null;
  if (one.drawn || two.drawn) {
    if (one.drawn && two.drawn) return null;
    const [drawn, written] = one.drawn ? [one, two] : [two, one];
    if (!holds(written.element, drawn.element)) return null;
    if (one.drawn) return 'inside';
    return WHOLE_PAGE.has(one.element.tag) ? null : 'around';
  }
  if (one.element === two.element) return !one.copy || !two.copy || String(one.copy) === String(two.copy) ? 'same' : null;
  if (holds(one.element, two.element)) return WHOLE_PAGE.has(one.element.tag) ? null : 'around';
  if (holds(two.element, one.element)) return 'inside';
  return one.element.start < two.element.start ? 'before' : 'after';
}

/** 包住一段源码的最里面那个元素上的锚；一个元素都包不住回答 null。 */
export function anchorAround(text, start, end) {
  const one = innermost(pageOf(text), start, end);
  return one ? anchorOf(text, one.n, { from: start, to: end }) : null;
}
