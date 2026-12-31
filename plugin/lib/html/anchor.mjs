// 网页批注的锚：指着源码里的一个元素。纯函数，不引 node: 模块，画面和模块用同一份。
//
// 存进批注线程的 location：{ text, element, view? }，整个的 JSON 不超过 4096 字（comments.mjs）。
// - text：现有的文字锚（text/anchor.mjs），指着整个元素的源码，或元素里的一段（这时 element.part 为 true）；
// - element：{ tag, attrs: [[名, 值]…], words（自己的字）, around: [往上两层的字], n（那时是第几个开始标签）, line,
//     hash（整个元素的指纹：标签、属性、字、里面的全部，空白折掉；id 不算，编号会顺延）, kin?（外面有和它一样的开始标签、或只装着它的同名的壳时，外面各层的指纹）, id?（全文只有它叫这个 id）,
//     step?（写在字里的编号）, only?（全文没有第二个一模一样的）, lone?（带属性的开始标签全文只有它这样写）, kids?: [直接装着的头两个、末两个元素的指纹],
//     near?（别处有几个和 frame 那一块像的、和它自己像的）,
//     frame?: [指纹, 在树上往后数第几个, 那一块的 kin]（自己不够独特时，包着它的、最近的独特的一块）, same?: [一样的有几个, 我是第几个], part?, seen?, sure?, doubt?, gone? }。
//   sure：记下它的时候就不是准的（记的是照旧锚认出来的那一处）。
//   doubt：记的还是原话，可后来只能猜着跟。存的是猜之前装着它的、被那次改动动到的最小一块和再外面一层的指纹；别处再怎么改都还是猜的，那一块原样回来了才去掉（见 regained）。
//   gone：已经没了，它没之前是什么样（见 lost）；别的几项照旧留着，原样回来了再去掉。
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
//   3. 只有它叫这个 id，字没变；字变了但还像、同名的里面没有别的比它更像的，单看一份只算推的（编号顺延以后，那个 id 是隔壁的），
//      有前后两份、改之前别的同名的又各有各的去处时，才是准的（contested）；
//   4. 它的源码连同前后各 32 个字原样还在，都只有一处，别处也没多出一个像它的；
//   5. 整页只能有一个的（html、head、body）。
// 只比对两份文字、看开始标签「没被改动段碰到」不算凭据：相同的几张卡片删掉一张，比出来的改动段会滑到隔壁，标签对上的是另一张。
// 有前后两份文字时，两头都要认到对方：从旧的认到新的，再反过来认，得回到原来那一个；回不来就换下一个像的，都回不来是没了（partnerOf）。
// 指着里面几个字的（part）跟的是字，不是元素：和文档一样照改动一版一版推（text/drift.mjs），元素就是现在装着它们的那个；字没了，元素才照上面这些认。
// 凭据都没有时按样子认（标签、自己的字、属性、往上两层的字），认得出的是推的；一样好的有好几个、或只剩文字锚认得出的是猜的；再不行就是没了。
import { carry, fits, isAnchor, locate, locateKept, makeAnchor, repeated } from '../text/anchor.mjs';
import { lines, textHunks, unix } from '../text/diff.mjs';
import { changeOf, drift } from '../text/drift.mjs';
import { fits as adds, hunksOf, spansOf } from '../text/spans.mjs';
import { cut } from '../text.mjs';
import { fewIn } from './words.mjs';
import { edgesOf, hashOf, idOf, innermost, lineOf, pageOf } from './page.mjs';

/** 把握，从好到差。 */
export const GRADES = ['exact', 'likely', 'guess', 'gone'];
export const worst = (...grades) => GRADES[Math.max(...grades.map((one) => GRADES.indexOf(one ?? 'exact')))];

const ROOM = 3950; // location 整个的 JSON，留一点给后来才记上的 doubt、gone
const ELEMENT_ROOM = 1400;
const PICTURE_ROOM = 1600; // seen 和 view 合起来：剩下的留给文字锚，它最少也要 900 左右
const SEEN = 120; // 框里的手给的字最多这么长（inside-find.ts 的 WORDS）：再截就和画面上的对不上了，所以存满
const SAME_SPOT = 12; // 空处的两点横竖都差不到这么多像素，算同一处
const DISTINCT = 12; // 字不少于这么多（不算空白），才算独特：再短的删掉一处、别处又写一处是常事
const LONE = new Set(['html', 'head', 'body']);
const NAMES = ['id', 'class', 'name', 'type', 'href', 'src']; // 记不下全部属性时先记这几样

const bareOf = (text) => text.replace(/\s+/g, '');
const memo = (known, one, make) => known.get(one) ?? known.set(one, make(one)).get(one);
const tags = new WeakMap();
/** 开始标签写成什么样。`id` 不算：前面插一张，后面的编号就都顺延了。 */
const startTag = (each) => memo(tags, each, (one) => `${one.tag}\0${one.attrs.filter(([name]) => name !== 'id').map(([name, value]) => `${name}=${value}`).sort().join('\0')}`);

const DEEP = 512; // 往外最多看这么多层：浏览器自己也只认这么多
/** 从外往里一层一层记住 `make(这一层, 外面一层的)`：一层只算一次，几千层的嵌套也不会按平方涨。 */
function inward(known, one, make) {
  const path = [];
  for (let up = one; up && !known.has(up); up = up.parent) path.push(up);
  while (path.length > 0) {
    const at = path.pop();
    known.set(at, make(at, at.parent && known.get(at.parent)));
  }
  return known.get(one);
}
const outers = new WeakMap(); // 外面各层都是什么
const holders = new WeakMap(); // 同上，头几层只装着它的另作记号
const outersOf = (one) => inward(outers, one, ({ parent }, up) => (parent ? hashOf(`${startTag(parent)}\n${up}`) : ''));
const holdersOf = (one) => inward(holders, one, (at) => {
  const { parent } = at;
  if (!parent) return '';
  const alone = parent.kids.length === 1 && bareOf(parent.words) === bareOf(at.words);
  return hashOf(alone ? `${startTag(parent)}\0=\n${holders.get(parent)}` : `${startTag(parent)}\n${outersOf(parent)}`);
});
/**
 * 外面有和它一样的开始标签（<div> 里的 <div>），或外面有只装着它的同名的壳时，外面一层一层都是什么、是不是只装着它；没有就是空串。
 * 里面多包一层一样的、和外面多包一层一样的，写出来一个字不差，分不清哪层是原来的：这时外面要一层不变，才能说准。
 */
const kins = new WeakMap();
const kinOf = (each) => memo(kins, each, (one) => {
  const mine = startTag(one);
  let alone = true;
  let [inner, deep] = [one, 0];
  for (let up = one.parent; up && deep < DEEP; [inner, up, deep] = [up, up.parent, deep + 1]) {
    alone &&= up.kids.length === 1 && bareOf(up.words) === bareOf(inner.words);
    if (startTag(up) === mine || (alone && up.tag === one.tag)) return holdersOf(one);
  }
  return '';
});
const wider = new WeakMap(); // 往外第一层字不一样的
const widerOf = (one) => inward(wider, one, ({ parent, words }, up) => (parent && parent.words === words ? up : parent ?? null));
/** 往上最近的两层、字和里面一层不一样的（只包了一层壳的跳过）。 */
function aroundOf(one, size) {
  const first = widerOf(one);
  const second = first && widerOf(first);
  return [first, second].filter(Boolean).map((up) => cut(up.words, size));
}
const only = (page, one) => page.byCore.get(one.core).length === 1;
const isDistinct = (one) => bareOf(one.words).length >= DISTINCT;

/**
 * 别处有几个和它像、又不是一模一样的（字的开头或结尾一样，整段也有六成像；或者也直接装着它里面够长的一块；包着它的、它里面的不算）。字太短的看外面最近的、字够长的那一层；没有这样一层就数同名的。
 * 抄一份、再把原来那份改几个字，和「新写了一份像它的」分不清：这个数比记下时多了，就不能说准。
 */
const nears = new WeakMap();
const nearOf = (page, each) => memo(nears, each, (one) => {
  let look = one;
  while (look && !isDistinct(look)) look = look.parent;
  if (!look) return page.byTag.get(one.tag).length;
  const found = new Set();
  const apart = (other) => other.core !== look.core && !found.has(other) && !(other.start <= one.start && other.end >= one.end) && !(other.start >= look.start && other.end <= look.end);
  for (const key of edgesOf(look)) {
    for (const other of page.edges.get(key)) if (apart(other) && alike(cut(other.words, 80), cut(look.words, 80)) >= 0.6) found.add(other);
  }
  for (const kid of look.kids.filter(isDistinct).slice(0, 4)) {
    for (const { parent } of page.byCore.get(kid.core)) if (parent && apart(parent)) found.add(parent);
  }
  return found.size;
});

/** 和它一模一样、外面也一样、按记下来的东西分不开的那几个（含自己），按先后。 */
function twinsOf(page, one) {
  const alike = page.byCore.get(one.core);
  if (alike.length === 1) return alike;
  const mine = aroundOf(one, 60).join('\0');
  return alike.filter((other) => other === one || aroundOf(other, 60).join('\0') === mine);
}

/** 一个元素值得记下的东西。 */
function describe(page, one) {
  const id = idOf(one);
  const frame = frameOf(page, one);
  const twins = twinsOf(page, one);
  const mine = startTag(one);
  const lone = one.attrs.some(([name]) => name !== 'id') && page.byTag.get(one.tag).filter((other) => startTag(other) === mine).length === 1;
  const kin = kinOf(one);
  const step = stepOf(one);
  const near = [frame ? nearOf(page, frame) : 0, only(page, one) ? nearOf(page, one) : 0];
  const frameKin = frame ? kinOf(frame) : '';
  const order = [...one.attrs].sort((a, b) => (NAMES.indexOf(a[0]) + 1 || 99) - (NAMES.indexOf(b[0]) + 1 || 99));
  for (let size = 80; ; size = Math.floor(size / 2)) {
    const element = {
      tag: cut(one.tag, 40), words: cut(one.words, size), attrs: order.slice(0, 6).map(([name, value]) => [cut(name, 30), cut(value, size)]), around: aroundOf(one, Math.min(size, 60)),
      n: one.n, line: lineOf(page, one.start), hash: one.core,
      ...(only(page, one) ? { only: true } : {}),
      ...(lone ? { lone: true } : {}),
      ...(step ? { step } : {}),
      ...(one.kids.length > 0 ? { kids: [...new Set([...one.kids.slice(0, 2), ...one.kids.slice(-2)].map((kid) => kid.core))] } : {}),
      ...(kin ? { kin } : {}),
      ...(near[0] || near[1] ? { near } : {}),
      ...(id && id.length <= 60 && page.ids.get(id) === 1 ? { id } : {}),
      ...(frame ? { frame: [frame.core, one.k - frame.k, frameKin] } : {}),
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
  const rest = holderOf(page, one, { part, seen, view, sure });
  return { text: makeAnchor(text, start, end, ROOM - JSON.stringify(rest).length), ...rest };
}
/** location 里文字锚以外的那几样。 */
function holderOf(page, one, { part, seen, view, sure }) {
  const picture = pictureOf(seen, view);
  const element = { ...describe(page, one), ...(part ? { part: true } : {}), ...(picture.seen ? { seen: picture.seen } : {}), ...(sure && sure !== 'exact' ? { sure } : {}) };
  return { element, ...(picture.view ? { view: picture.view } : {}) };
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

const grams = new Map(); // 一小段字 → 相邻两个字的集合（排好序、不重复的数）；同一段字一次比较里要用很多回
const SPACE = /\s/;
function gramsOf(text) {
  let found = grams.get(text);
  if (!found) {
    const all = new Uint32Array(Math.max(1, text.length));
    let [size, last] = [0, 0];
    for (let i = 0; i < text.length; i += 1) {
      if (SPACE.test(text[i])) continue;
      const code = text.charCodeAt(i);
      if (last > 0) {
        all[size] = last * 65536 + code;
        size += 1;
      }
      last = code;
    }
    if (size === 0) [all[0], size] = [last * 65536, 1]; // 只有一个字、一个字都没有
    const sorted = all.subarray(0, size).sort();
    found = sorted.filter((gram, i) => i === 0 || gram !== sorted[i - 1]);
    if (grams.size > 40000) grams.clear();
    grams.set(text, found);
  }
  return found;
}
/** 两小段字有几分像（0～1），不看空白。 */
function alike(a, b) {
  if (a === b) return 1;
  const [x, y] = [gramsOf(a), gramsOf(b)];
  let both = 0;
  for (let i = 0, j = 0; i < x.length && j < y.length;) {
    const [one, other] = [x[i], y[j]];
    if (one === other) both += 1;
    if (one <= other) i += 1;
    if (other <= one) j += 1;
  }
  return (2 * both) / (x.length + y.length);
}
/** 写在字里的编号（「第 2 步：安装」）：和 id 里的数、或在同名的几个里排第几一样的那个数，回答它；没有是空串。前面插一个，它就跟着变了，比像不像时折掉。 */
const steps = new WeakMap();
const orders = new WeakMap(); // 一层里的每一个 → 在同名的几个里排第几
function nthOf(one) {
  if (!one.parent) return 1;
  return memo(orders, one.parent, ({ kids }) => {
    const [seen, at] = [new Map(), new Map()];
    for (const kid of kids) at.set(kid, seen.set(kid.tag, (seen.get(kid.tag) ?? 0) + 1).get(kid.tag));
    return at;
  }).get(one);
}
const stepOf = (each) => memo(steps, each, (one) => {
  const numbers = one.words.slice(0, 80).match(/\d+/g);
  if (!numbers) return '';
  const inId = idOf(one)?.match(/\d+/g) ?? [];
  const nth = String(nthOf(one));
  return numbers.find((number) => inId.includes(number) || number === nth) ?? '';
});
const DIGIT = /\d/;
/** 把字里的这个编号折掉：头一个整个等于它的数。 */
function plain(words, step) {
  if (!step) return words;
  for (let at = words.indexOf(step); at >= 0; at = words.indexOf(step, at + 1)) {
    if (!DIGIT.test(words[at - 1] ?? '') && !DIGIT.test(words[at + step.length] ?? '')) return `${words.slice(0, at)}#${words.slice(at + step.length)}`;
  }
  return words;
}
const said = (attrs) => attrs.map(([name, value]) => `${name}=${value}`).join(' ');

function likeness(one, was) {
  const size = Math.max(was.words.length, 5);
  // 装着的东西增删过，开头的字就全变了：还装着几个原来的，也算自己的样子。
  const held = was.kids?.length > 0 ? was.kids.filter((hash) => one.kids.some((kid) => kid.core === hash)).length / was.kids.length : 0;
  const own = Math.max(held, alike(plain(cut(one.words, was.words.length < 80 && one.words.length <= 80 ? 80 : size), stepOf(one)), plain(was.words, was.step)));
  const now = aroundOf(one, 60);
  // 外面再没有别的字的，拿外面最近一层的、再没有就拿自己的字来比：整页只有它一块，外面多出一段不算四周全变了。
  const then = was.around.length > 0 ? was.around : [cut(was.words, 60)];
  const around = was.around.length + now.length === 0 ? 1 : then.reduce((sum, words, i) => sum + alike(now[i] ?? now.at(-1) ?? cut(one.words, 60), words), 0) / then.length;
  const mine = was.attrs.filter(([name]) => name !== 'id'); // 编号会顺延，像不像不看它
  const attrs = mine.length === 0 && one.attrs.length === 0 ? 1 : alike(said(mine.map(([name]) => [name, cut(one.attrs.find(([key]) => key === name)?.[1] ?? '', 80)])), said(mine));
  return { one, own, around, attrs, score: 3 * own + 4 * around + attrs + (kinOf(one) === (was.kin ?? '') ? 0.2 : 0) + (one.core === was.hash ? 0.2 : 0) };
}
const passes = ({ own, around, attrs }, was) => around >= 0.6 && own >= 0.4 && (was.words !== '' || attrs >= 0.7);

/** 同名的各有几分像，像的在前。`every`：连不像的也要。 */
const ranked = (page, was, every = false) => (page.byTag.get(was.tag) ?? []).map((one) => likeness(one, was)).filter((found) => every || passes(found, was))
  .sort((a, b) => b.score - a.score || Math.abs(a.one.n - was.n) - Math.abs(b.one.n - was.n));
const CLOSE = 0.15; // 差不到这么多，算一样像
/** `was` 的 id 在这份里只有它叫的那一个。 */
const named = (page, was) => (was.id && page.ids.get(was.id) === 1 ? (page.byTag.get(was.tag) ?? []).find((one) => idOf(one) === was.id) ?? null : null);

function byLooks(page, was) {
  // 原来全文独一份、现在也只有一份一模一样的：太短，或外面变了，说不准，但多半就是它。
  const same = was.only ? page.byCore.get(was.hash) : undefined;
  if (same?.length === 1 && (kinOf(same[0]) === (was.kin ?? ''))) return { sure: 'likely', one: same[0] };
  const scored = ranked(page, was);
  if (scored.length === 0) {
    // 字整个换掉了，可开始标签写得一样的前后都只有这一个、或还叫那个 id，外面也还像：多半是它。
    const alone = was.lone ? ranked(page, was, true).filter((found) => found.attrs === 1) : [];
    const one = alone.length === 1 ? alone[0].one : named(page, was);
    return one && likeness(one, was).around >= 0.6 ? { sure: 'likely', one } : null;
  }
  const close = scored.filter((found) => scored[0].score - found.score < CLOSE).map((found) => found.one).sort((a, b) => a.n - b.n);
  if (close.length === 1) return { sure: was.same ? 'guess' : 'likely', one: close[0] }; // 原来有几个一样的，现在只剩一个：不知道剩的是不是它
  // 一样好的有几个：个数没变、还是一模一样的那几个，按「第几个」认是推的；个数变了只能猜，排不到那么后面就是没了。
  const [count, k] = was.same ?? [1, 1];
  const twins = close.every((one) => one.core === close[0].core);
  if (twins && was.same && close.length === count) return { sure: 'likely', one: close[k - 1], twins: close };
  const own = named(page, was);
  if (own && close.includes(own)) return { sure: 'guess', one: own, twins: close };
  if (was.same && k > close.length) return null;
  return { sure: 'guess', one: was.same ? close[k - 1] : scored[0].one, twins: close };
}

// ---- 认回来 ----

/**
 * 还叫那个 id、字也还像的那一个。编号顺延的，那个 id 现在是隔壁的：同名的里面没有比它更像的才算。
 * 一模一样的有几个的，个数和它排第几也都要没变：变了就分不清是删了一个还是编号挪了。
 */
function byId(page, was) {
  const own = named(page, was);
  if (!own || alike(cut(own.words, 80), was.words) < 0.5) return null;
  const [count, k] = was.same ?? [1, 1];
  const twins = twinsOf(page, own);
  if (twins.length !== count || twins[k - 1] !== own) return null;
  const same = own.core === was.hash;
  if (same && only(page, own)) return own;
  const { score } = likeness(own, was);
  return page.byTag.get(was.tag).every((one) => one === own || likeness(one, was).score < score || (same && likeness(one, was).score === score)) ? own : null;
}

/** 凭记下来的东西，有没有一处能说准。 */
function pinned(page, { text: anchor, element: was }) {
  if (LONE.has(was.tag)) return page.byTag.get(was.tag)?.[0] ?? null;
  const ok = (one, kin) => (one && one.tag === was.tag && (kin === undefined || kinOf(one) === kin) ? one : null);
  // 多出来一个像它的：可能抄了一份、又改了原来那份，说不准哪个是它。
  const [nearFrame, nearSelf] = was.near ?? [0, 0];
  if (was.frame) {
    const [hash, offset, kin] = was.frame;
    const found = page.byCore.get(hash);
    if (found?.length === 1 && isDistinct(found[0]) && kinOf(found[0]) === kin && nearOf(page, found[0]) <= nearFrame) {
      const one = ok(page.tree[found[0].k + offset]);
      // 几个空壳只有 id 不一样，换过位置：照位置说不准。
      if (one?.core === was.hash && !(was.same && was.id && idOf(one) !== was.id && named(page, was)?.core === was.hash)) return one;
    }
  }
  // 字也变了的，只看这一份分不清是它改了字，还是它没了、隔壁那个接了它的号：要有前后两份才说得准（见 partnerOf）。
  const own = byId(page, was);
  if (own?.core === was.hash) return own;
  if (was.only && !was.part && anchor.tail === undefined) {
    const whole = anchor.prefix + anchor.quote + anchor.suffix;
    const at = page.text.indexOf(whole);
    if (at >= 0 && page.text.indexOf(whole, at + 1) < 0) {
      const one = ok(page.starts.get(at + anchor.prefix.length), was.kin ?? '');
      if (one?.core === was.hash && only(page, one) && nearOf(page, one) <= nearSelf) return one;
    }
  }
  return null;
}

/** 文字锚认得出的那一段，落在哪个同名的元素上；要和记下的样子不矛盾。 */
function byText(page, { text: anchor, element: was }) {
  const found = was.part ? null : locateKept(page.text, anchor);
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

const wordsAt = ({ start, length, quote }) => ({ start, end: start + (length ?? quote.length) });
/** 位置对不上的（从前记的、照别的一版记的），元素里的那一段在哪：先整份找，落在元素外面的不算，再在元素里找恰好一处的。没了的不找。 */
function partIn(text, anchor, one) {
  if (anchor.lost) return null;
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
  const { text: words, element: { part, sure, doubt } } = location;
  if (part && !words.lost && fits(text, words)) {
    const place = wordsAt(words);
    const one = innermost(pageOf(text), place.start, place.end);
    if (one) return { ...answer(text, { element: { sure: worst(sure, doubt && 'guess', words.at?.soft && 'likely') } }, { sure: 'exact', one }), part: place };
  }
  if (location.element.gone) return { sure: 'gone', element: null };
  return answer(text, location, recognise(pageOf(text), location));
}
function recognise(page, location) {
  const sure = pinned(page, location);
  if (sure) return { sure: 'exact', one: sure };
  const own = byId(page, location.element);
  if (own) return { sure: 'likely', one: own };
  const found = byLooks(page, location.element);
  if (found) return found;
  const one = byText(page, location);
  return one ? { sure: 'guess', one } : null;
}
function answer(text, location, found) {
  if (!found) return { sure: 'gone', element: null };
  const { element: was } = location;
  const twins = found.twins ?? twinsOf(pageOf(text), found.one);
  return {
    sure: worst(found.sure, was.sure, was.doubt ? 'guess' : 'exact'), element: found.one,
    ...(twins.length > 1 ? { twins: { count: twins.length, index: twins.indexOf(found.one) + 1 } } : {}),
    ...(was.part ? { part: partIn(text, location.text, found.one) } : {}),
  };
}

const MANY = 64;
/**
 * 一模一样的几个各有各的 id，改完还都在、各自也都认得回原来那个，又没多出一个一样的（插一个、删一个，编号顺延了就对不齐）：照 id 认，是推的。
 * 三颗「立即购买」改了其中一颗的字，靠它分得开。说不出来是 null。
 */
function byIds(old, now, one) {
  const same = twinsOf(old, one);
  if (same.length < 2 || same.length > MANY) return null;
  const pairs = same.map((each) => (old.ids.get(idOf(each)) === 1 ? named(now, { id: idOf(each), tag: each.tag }) : null));
  if (pairs.includes(null) || pairs.some((next) => next.core === one.core && twinsOf(now, next).some((other) => !pairs.includes(other)))) return null;
  if (pairs.some((next, n) => next.core !== one.core && recognise(old, anchorOf(now.text, next.n))?.one !== same[n])) return null;
  return { sure: 'likely', one: pairs[same.indexOf(one)] };
}
const RIVAL = 1; // 像不像差不到这么多，算差不多像
const NEAR = 0.3; // 号还在原处的，比这边差不到这么多，也算有去处
const BESIDE = [16, 64]; // 变了的很多时，只看挨着的：前后各这么多个别的、这么多个去处
const drafts = new WeakMap(); // 一个元素照它那一份记下来是什么样
const draftOf = (page, each) => memo(drafts, each, (one) => describe(page, one));
/** 同名的里字变了的（另一份里没有一样的），`one` 自己、它外面的、里面的不算；最多看前后各 `most` 个。 */
function changedBy(page, other, one, most) {
  const all = page.byTag.get(one.tag).filter((each) => !other.byCore.has(each.core));
  const apart = (list) => list.filter((each) => each.end <= one.start || each.start >= one.end);
  const at = all.filter((each) => each.start < one.start).length;
  return { list: apart(all.slice(Math.max(0, at - most), at + most + 1)), whole: all.length <= most };
}
/** `one` 直接装着的、前后都只有一份的那几样，现在都好好的，却一样都不在 `next` 里：多半是壳拆了、换了标签，`next` 是另一块。 */
function emptied(old, now, one, next) {
  const kept = one.kids.filter((kid) => only(old, kid) && now.byCore.get(kid.core)?.length === 1).map((kid) => now.byCore.get(kid.core)[0]);
  return kept.length > 0 && !kept.some((kid) => kid.start >= next.start && kid.end <= next.end);
}
/**
 * `one` 的字变了，认到 `next`：改之前同名的别的里，有没有哪一个也变了、又没有更像的去处。有，`next` 就可能是那一个改出来的
 * （删掉一张，隔壁那张接了它的号，又改了几个字）。回答还能说多准：都有去处是准的，没去处的不太像是推的，差不多像是猜的。
 */
function contested(old, now, one, next) {
  if (next.core === one.core) return 'likely';
  if (emptied(old, now, one, next)) return 'guess';
  const [rivals, homes] = [changedBy(old, now, one, BESIDE[0]), changedBy(now, old, next, BESIDE[1])];
  const mine = likeness(next, draftOf(old, one)).score;
  let sure = rivals.whole && homes.whole ? 'exact' : 'likely';
  for (const rival of rivals.list) {
    const was = draftOf(old, rival);
    const here = likeness(next, was).score;
    const settled = (home) => likeness(home, was).score > here + (was.id && idOf(home) === was.id ? -NEAR : CLOSE);
    if ((sure === 'exact' || mine - here < RIVAL) && !homes.list.some(settled)) sure = worst(sure, mine - here < RIVAL ? 'guess' : 'likely');
    if (sure === 'guess') break;
  }
  return sure;
}
const TRIES = 6; // 最像的几个都回不来，就是没了
/**
 * `old` 里的 `one`（照它现在的样子记的锚是 `fresh`）在 `now` 里是哪个：**两头都要认到对方**。从旧的认到新的某一个，再从新的那个反过来认，得回到它；
 * 回不来（那一个是隔壁，改之前就在）就换下一个像的试，都回不来是没了，回答 null。
 */
function partnerOf(old, now, one, fresh) {
  const first = recognise(now, fresh);
  if (!first) return null;
  /** 反过来认：就是它、并列的几个里有它（一模一样的，分不清是哪个，只能猜）、不是它。 */
  const back = (other) => {
    const found = recognise(old, anchorOf(now.text, other.n));
    return found?.one === one ? found.sure : found?.sure === 'guess' && found.twins?.includes(one) ? 'guess' : null;
  };
  if (first.one.core === one.core && only(old, one) && only(now, first.one)) return first;
  const own = first.sure === 'exact' ? null : byIds(old, now, one);
  if (own) return own;
  const answered = back(first.one);
  if (answered) {
    if (first.sure === 'exact') return first;
    const sure = answered === 'guess' ? 'guess' : contested(old, now, one, first.one);
    // 字变了的，还叫那个 id、别的又各有各的去处，才说准。
    return { ...first, sure: sure === 'exact' && byId(now, fresh.element) === first.one ? 'exact' : worst(first.sure, sure) };
  }
  for (const { one: next } of ranked(now, fresh.element).filter((found) => found.one !== first.one).slice(0, TRIES)) {
    const again = back(next);
    if (again) return { sure: first.sure === 'guess' || again === 'guess' ? 'guess' : worst('likely', contested(old, now, one, next)), one: next };
  }
  return null;
}
/** `now` 里的 `one` 原来是 `old` 里的哪个；新写的回答 null。 */
function originOf(old, now, one) {
  const found = recognise(old, anchorOf(now.text, one.n))?.one;
  return found && partnerOf(old, now, found, anchorOf(old.text, found.n))?.one === one ? found : null;
}

/** 从 `one`（在 `old` 里）往外，头一块在 `now` 里已经找不到一样的：这次改动动到的最小一块。回答 [它的指纹, 再外面一层的指纹]，外面没有了的、哪块都还在的拿整页的。 */
function touchedBlock(old, now, one) {
  let block = one;
  while (block && now.byCore.has(block.core)) block = block.parent;
  return block ? [block.core, block.parent?.core ?? wholeOf(old)] : [wholeOf(old), ''];
}
/**
 * 猜着跟的（改之前指着 `was`），这一次改动以后原话是不是两头又对上了（撤销、恢复旧版本、改回去）：装着它的那一块和猜之前一模一样，
 * 而且再外面一层也一样，或那一块原来就装着猜的那一处。只是和它一样的另一份不见了、改之前就在的另一块改成了它的样子，都不算。回答去掉那一笔的锚，不算是 null。
 */
function regained(location, before, after, was) {
  const { doubt, ...element } = location.element;
  if (!doubt) return null;
  const [core, up] = doubt;
  const back = { ...location, element };
  const { sure, element: one } = findAnchor(after, back);
  if (!one || sure === 'guess') return null;
  const [old, now] = [pageOf(before), pageOf(after)];
  if (wholeOf(now) === core) return back;
  let block = one;
  while (block && block.core !== core) block = block.parent;
  if (!block || !only(now, block)) return null;
  if ((block.parent?.core ?? wholeOf(now)) === up) return back;
  const from = originOf(old, now, block);
  return from && from.start <= was.start && from.end >= was.end ? back : null;
}

/** 包着它的（也可以是它自己）、最近的独特的一块。 */
function frameOf(page, one) {
  let frame = one;
  while (frame && !(only(page, frame) && isDistinct(frame))) frame = frame.parent;
  return frame;
}
/** 整页的指纹：最外面一层的标签各是什么样。没写 `<body>` 的网页，一排一样的东西外面没有哪一块装着它们，只能看整页。 */
const wholes = new WeakMap();
const wholeOf = (page) => memo(wholes, page, ({ elements }) => hashOf(elements.filter((one) => !one.parent).map((one) => one.core).join('\n')));
/** 记一笔「没了」：锚原样留着，另记它没之前（`page` 里的 `one`）自己、装着它的全文独一份的那一块、再外面一层各是什么样（没有这样一块的记整页），以后每次改动再看一眼。 */
function lost(location, page, one) {
  let frame = one;
  while (frame && !(only(page, frame) && (frame !== one || isDistinct(frame)))) frame = frame.parent;
  const last = frame ? [one.core, frame.core, one.k - frame.k, kinOf(frame), frame.parent?.core ?? ''] : one ? [one.core, wholeOf(page), one.k, '', ''] : [];
  return { ...location, element: { ...location.element, gone: last } };
}
/**
 * 记着没了的，这一次改动是不是让它原样回来了（撤销、恢复旧版本）：连同装着它的那一块和没之前一模一样，或和留话时一模一样、照那时的凭据说得准。
 * 改之前就在的哪一个改成了它的样子不算；再外面一层也和没之前一样时不问这一句：连同四周都退回去了。回答去掉那一笔的锚，没有回来是 null。
 */
function returned(location, before, after) {
  const { gone: [core, hash, offset, kin, up], ...element } = location.element;
  const [old, now] = [pageOf(before), pageOf(after)];
  const was = { ...location, element };
  const frames = core === undefined ? [] : now.byCore.get(hash) ?? [];
  const frame = frames.length === 1 && kinOf(frames[0]) === kin ? frames[0] : null;
  const whole = !frame && core !== undefined && hash === wholeOf(now);
  let one = frame ? now.tree[frame.k + offset] : whole ? now.tree[offset] : null;
  if (!one || one.core !== core) {
    one = element.only ? pinned(now, was) : null;
    if (!one || one.core !== element.hash || !only(now, one) || !(isDistinct(one) || passes(likeness(one, element), element))) return null;
  }
  if (!whole && !(frame && (frame.parent?.core ?? '') === up) && originOf(old, now, one)) return null;
  if (findAnchor(after, was).element === one) return was;
  // 留话以后改过几次、旧的锚自己认不出了：照现在的样子重新记，最多是推的。
  return { ...location, ...anew(was, after, one, worst(element.sure, element.doubt ? 'guess' : 'likely')) };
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
    if (was.core !== is.core && (now.byCore.get(was.core)?.length ?? 0) >= old.byCore.get(was.core).length) return { torn: true };
  }
  return { next };
}

// 最近的一次改动：要给每条批注跟一遍，大网页整份比一次就要几十到上百毫秒。
let latest = null;
/** 一行 → 标签和标签之间的字，一层一层比（text/drift.mjs 的 levels）；整页常写成一行，隔着标签有几段字的就不是一样东西。 */
const tagsAndWords = (row) => row.match(/<[^<>]*>?|[^<]+/g) ?? [];
const MARKUP = Object.assign([lines, tagsAndWords], { many: (row) => tagsAndWords(row).filter((part) => part[0] !== '<' && part.trim() !== '').length > 1 });
/** `spans`、`by`：见 {@link followAnchor}。 */
function changeIn(before, after, spans = null, { s = null, actor = null } = {}) {
  const said = spans ?? s;
  if (latest?.before === before && latest.after === after && latest.said === said) return latest;
  let hunks = null;
  const given = spans ? { s: spans.map((one) => [one.oldStart, one.oldEnd, one.newEnd - one.newStart]), actor: 'agent' } : !/\r/.test(before) && !/\r/.test(after) ? { s, actor } : {}; // s 照 \n 算，锚照原文算
  latest = { before, after, said, words: changeOf(before, after, { ...given, levels: MARKUP }), hunks: () => (hunks ??= textHunks(before, after)) };
  return latest;
}

/** 指着里面几个字的，那几个字照 `text` 记：本来就对得上的原样回来，认不出、已经没了的回答 null。 */
function wordsOn(text, location) {
  const { text: words, element: { sure, doubt } } = location;
  if (words.lost) return null;
  if (fits(text, words)) return words.at || !(sure || doubt) ? words : { ...words, at: { soft: true } };
  const { part, sure: how } = findAnchor(text, location);
  return part ? { ...carry(words, makeAnchor(text, part.start, part.end, ROOM - ELEMENT_ROOM)), ...(how === 'exact' ? {} : { at: { soft: true } }) } : null;
}
/** 位置换成照 `text` 记的：本来就是的原样回来，认不出回答 null。指着整个元素的不记位置，不用换。 */
export function anchorIn(text, location) {
  const words = location.element.part ? wordsOn(text, location) : location.text;
  return words === location.text ? location : words && { ...location, text: words };
}

/** 指着里面几个字的走一步：字还在的回答 { location, part, touched }；没了的回答 { rest（元素照改之前装着那几个字的记，往下照元素认）, touched }。 */
function followWords(location, { before, after, words: change }) {
  const { element: was, view } = location;
  const already = !fits(before, location.text) && fits(after, location.text); // 已经照改完的记了
  const words = (already ? null : wordsOn(before, location)) ?? location.text;
  const room = ROOM - ELEMENT_ROOM - JSON.stringify([was.seen, view]).length;
  const { anchor: next, touched } = drift(words, change, room);
  const holder = (text, { start, end }) => {
    const page = pageOf(text);
    const one = innermost(page, start, end);
    return one && holderOf(page, one, { part: true, seen: was.seen, view });
  };
  if (!next.lost) {
    const part = wordsAt(next);
    if (next === location.text) return { location, part, touched };
    if (JSON.stringify({ ...location.text, start: next.start }) === JSON.stringify(next)) return { location: { ...location, text: next }, part, touched }; // 只是平移
    const rest = holder(after, part);
    if (rest) return { location: { ...location, ...rest, text: next }, part, touched };
  }
  const rest = words.lost ? null : holder(before, wordsAt(words));
  return { rest: next === location.text ? location : { ...location, ...rest, text: { ...next, lost: true } }, touched: !words.lost };
}

/**
 * 从 `before` 改成 `after`，锚跟到哪：{ sure, element, location（跟过去的锚；没了的、猜的各记上一笔）, touched（这一次改动碰没碰到它） }。
 * `spans`：真的知道只换了哪几段时给（text/edits.mjs 的 applyEdits 回答的 pieces）；没有就按两份文字认，两头都要认到对方（{@link partnerOf}）。
 * `by`：版本记录里写的人说的 { s, actor }（text/spans.mjs），只有指着里面几个字的用它：指着元素的，标签没被碰到不算凭据。
 */
export function followAnchor(location, before, after, spans = null, by = {}) {
  if (!location.element.part || before === after) return followElement(location, before, after, spans);
  const words = followWords(location, changeIn(before, after, spans, by));
  if (words.rest) {
    const found = followElement(words.rest, before, after, spans);
    return { ...found, touched: found.touched || words.touched };
  }
  const found = findAnchor(after, words.location);
  const tag = (text, one) => one && text.slice(one.start, one.tagEnd);
  // 说的是里面一段：同一个元素里别处的字改了不算碰到它，装着它的标签换了样子算。
  return { ...found, location: words.location, touched: words.touched || tag(after, found.element) !== tag(before, findAnchor(before, location).element) };
}
function followElement(location, before, after, spans = null) {
  if (location.element.gone) {
    const back = before === after ? null : returned(location, before, after);
    return back ? { ...findAnchor(after, back), location: back, touched: true } : { sure: 'gone', element: null, location, touched: false };
  }
  const was = findAnchor(before, location);
  if (before === after) return { ...was, location, touched: false };
  if (!was.element) return { sure: 'gone', element: null, location: lost(location), touched: true };
  const back = regained(location, before, after, was.element);
  if (back) {
    const found = findAnchor(after, back);
    return { ...found, location: back, touched: found.element.hash !== was.element.hash };
  }
  const fresh = anew(location, before, was.element); // 照改之前的样子重新记一遍再认：凭据是最新的
  const [old, page] = [pageOf(before), pageOf(after)];
  const same = spans && carried(old, page, spans, was.element);
  const found = answer(after, fresh, same?.next ? { sure: 'exact', one: same.next } : partnerOf(old, page, was.element, fresh));
  if (!found.element) {
    const near = stayed(location, before, after, was.element);
    return near ? { sure: 'guess', element: near, location: guessed(location, after, near, old, was), touched: true } : { sure: 'gone', element: null, location: lost(location, old, was.element), touched: true };
  }
  const sure = worst(was.sure, found.sure, same?.torn ? 'likely' : 'exact');
  const touched = found.element.hash !== was.element.hash || found.sure !== 'exact' || Boolean(same?.torn);
  if (sure === 'guess') return { ...found, sure, location: guessed(location, after, found.element, old, was), touched };
  return { ...found, sure, location: { ...location, ...anew(location, after, found.element, sure) }, touched };
}
/** 照 `after` 里的 `one` 重新记；里面那几个字没了的（part），文字锚留着，等它回来。 */
function anew({ text, element: { seen, part }, view }, after, one, sure) {
  const next = anchorOf(after, one.n, { seen, view, sure });
  return part ? { ...next, text, element: { ...next.element, part } } : next;
}

/**
 * 只能猜是 `element` 了，记下来（改之前是 `old` 里的 `was`）：旧锚自己也认到它的，原话留着，添一笔 doubt；认到别处的，照现在这一处重新记，注明是猜的。
 * 不记的话，下一次又从旧锚认起，旁边的字刚好改得不像了，「好几个里猜一个」就成了「只有一个像」。
 */
function guessed(location, after, element, old, was) {
  const { sure, doubt } = location.element;
  const again = findAnchor(after, location);
  if (again.element === element) {
    if (sure === 'guess' || doubt || (again.sure === 'exact' && was.sure !== 'guess')) return location;
    return { ...location, element: { ...location.element, doubt: touchedBlock(old, pageOf(after), was.element) } };
  }
  return { ...location, ...anew(location, after, element, 'guess') };
}

/**
 * 照样子认不出了，可两份文字比下来，它的开始、结束标签都落在没变的地方，自己的字或外面的字也还有一样像：多半就在原处，只是改得多。
 * 回答它，只能当猜的用；说不出来，或那里现在是改之前就在的另一个（相同的几个删掉一个，比出来的会滑到隔壁），回答 null。
 */
function stayed(location, before, after, was) {
  const [old, now] = [pageOf(before), pageOf(after)];
  const one = carried(old, now, changeIn(before, after).hunks(), was)?.next;
  if (!one) return null;
  const { own, around } = likeness(one, describe(old, was));
  if (!((was.words !== '' && own >= 0.4) || around >= 0.6)) return null;
  const from = originOf(old, now, one);
  if (from && from !== was) return null;
  return one;
}

/**
 * 从 `before` 改成 `after`，存下的锚该换成什么样；不用换回答 null。
 * 旧锚自己还认得出同一个的不换：账不用每次都写，改回去时也还是原来的凭据。跟到的最多和原来一样准，猜的记下来还是猜的，直到原话又对上（{@link regained}）。
 * 没了的记一笔（{@link lost}），不挂到旁边长得像的上；原样回来了再去掉。
 */
export function keepAnchor(location, before, after, by = {}) {
  if (before === after) return null;
  if (!location.element.part) return keepElement(location, before, after);
  const words = followWords(location, changeIn(before, after, null, by));
  if (words.location) return words.location === location ? null : words.location;
  return keepElement(words.rest, before, after) ?? (words.rest === location ? null : words.rest);
}
function keepElement(location, before, after) {
  if (location.element.gone) return returned(location, before, after);
  const moved = followElement(location, before, after);
  if (!moved.element || moved.sure === 'guess' || moved.location.element.doubt !== location.element.doubt) return moved.location === location ? null : moved.location;
  const again = findAnchor(after, location);
  if (again.element !== moved.element) return moved.location;
  if (again.sure === 'exact') return null; // 又和留话时一字不差了：改回去、放回来的
  return again.sure === moved.sure ? null : moved.location;
}

// ---- 跟一步 ----

/** 锚着的那一处在 `text` 里站得怎么样：{ element, part?, twins?（同 {@link findAnchor}）, gone?, sure?（likely | guess） }。指着里面几个字的，字没了就是没了，元素还在也一样。 */
export function standing(text, location) {
  const { sure, ...found } = findAnchor(text, location);
  if (!found.element || found.part === null) return { ...found, gone: true };
  return { ...found, ...(sure === 'exact' ? {} : { sure }) };
}

/** unix(text) 里的位置在 `text` 里是第几个字（回答一个函数）。 */
export function rawAt(text) {
  const breaks = [...text.matchAll(/\r\n/g)].map(({ index }, n) => index - n);
  return (at) => {
    let [low, high] = [0, breaks.length];
    while (low < high) {
      const mid = (low + high) >> 1;
      if (breaks[mid] < at) low = mid + 1;
      else high = mid;
    }
    return at + low;
  };
}
/** 写的人说的换了哪几处（照 \n 数的 `s`）换成原文里的 [{ oldStart, oldEnd, newStart, newEnd }]；没说、套上去得不到改完的那份（没换的地方换行写法变了也算）回答 null。 */
function toldSpans(before, after, s) {
  if (!s || !adds(unix(before), unix(after), s)) return null;
  const [old, now] = [before, after].map(rawAt);
  const spans = hunksOf(s).map((one) => ({ oldStart: old(one.oldStart), oldEnd: old(one.oldEnd), newStart: now(one.newStart), newEnd: now(one.newEnd) }));
  return adds(before, after, spansOf(spans)) ? spans : null;
}
let recent = null; // 最近的一次改动：很多条批注共用
function changeFor(before, after, { s = null, actor = null }) {
  if (recent?.before !== before || recent.after !== after || recent.s !== s) {
    const spans = toldSpans(before, after, s);
    recent = { before, after, s, spans, words: changeOf(before, after, { s: spans && spansOf(spans), actor, levels: MARKUP }) };
  }
  return recent;
}

/**
 * 指着元素的一处（{@link isElementAnchor}）跟着网页的源码走一步：{ location, touched, gone?, sure?, rough?, twins?, missed? }，各项的意思同 formats/index.mjs 的 follow。
 * 页面不走 tell，所以改完没了、说不准也在这里答：gone；sure，likely 是推的，guess 是说不准。
 * `before`、`after` 是源码，那时没有这份网页是 null；`before` 是 undefined 就是不知道改之前，照 `after` 重认一次。`by`：写的人说的 { s, actor }。
 *
 * 两头都要认到对方；知道换了哪几段的，开始标签和结束标签都没动到就是它。原来那个锚自己还说得准、认到的也是同一个元素，就原样还回去：
 * 账不用每次都写，改回去时凭据还是原来的。跟到的最多和原来一样准；没了的记一笔，不挂到旁边像的上，原样回来了再去掉。
 */
export function followPlace(location, before, after, by = {}) {
  if (after === null) return before === undefined ? { location, touched: false, missed: true } : { location, touched: before !== null, gone: true };
  const done = (next, touched, more) => {
    const { gone, sure } = standing(after, next);
    return { location: next, touched, ...(gone ? { gone } : {}), ...(sure ? { sure } : {}), ...more };
  };
  if (typeof before !== 'string') {
    const next = anchorIn(after, location);
    const found = next !== null && !standing(after, next).gone;
    if (before === undefined) return found ? done(next, false) : { location, touched: false, missed: true };
    return found ? done(next, true) : { location, touched: false, gone: true };
  }
  if (before === after) return done(location, false);
  const change = changeFor(before, after, by);
  const drawn = location.element.seen?.trail ? { rough: true } : {}; // 脚本画的不知道出自哪一段源码：哪里改了都可能碰到它
  const words = location.element.part ? followWords(location, change) : { rest: location, touched: false };
  if (!words.rest) {
    const { text } = words.location;
    const tag = (source, { element: one }) => one && source.slice(one.start, one.tagEnd);
    // 说的是里面一段：同一个元素里别处的字改了不算碰到它，装着它的标签换了样子算。
    const touched = words.touched || tag(after, findAnchor(after, words.location)) !== tag(before, findAnchor(before, location));
    const twins = repeated(after, text) && (text !== location.text || !repeated(before, text));
    return done(words.location, touched || Boolean(drawn.rough), { ...drawn, ...(twins ? { twins } : {}) });
  }
  const moved = notNeighbour(words.rest, change, followElement(words.rest, before, after, change.spans));
  const next = settled(words.rest, after, moved);
  // 原样还回去了，可它在新的这份里自己说不准，靠的是写的人说的：光看两份字认不出来。
  const twins = change.spans && moved.element && next === location && findAnchor(after, location).sure !== 'exact';
  return done(next, words.touched || moved.touched || Boolean(drawn.rough), { ...drawn, ...(twins ? { twins: true } : {}) });
}
/**
 * 写的人说了换掉哪几段，认到的那一个开始、结束标签却都没动、改之前是另一个元素：那是隔壁的，不是它。换上来的里面有像它的，说可能是那一个；没有就是没了。
 * 改之前就只是猜的不管。
 */
function notNeighbour(location, { before, after, spans }, moved) {
  if (!spans || !moved.element) return moved;
  const [old, now] = [pageOf(before), pageOf(after)];
  const back = spans.map((one) => ({ oldStart: one.newStart, oldEnd: one.newEnd, newStart: one.oldStart, newEnd: one.oldEnd }));
  const was = findAnchor(before, location);
  const other = (one) => { const from = carried(now, old, back, one)?.next; return from !== undefined && from !== was.element; };
  if (!was.element || was.sure === 'guess' || !other(moved.element)) return moved;
  const next = ranked(now, draftOf(old, was.element)).find(({ one }) => !other(one))?.one;
  return next ? { sure: 'guess', element: next, location: guessed(location, after, next, old, was), touched: true }
    : { sure: 'gone', element: null, location: lost(location, old, was.element), touched: true };
}
/** 走过一步以后存哪个：原来那个自己还认得出同一个元素、一样准，就还是它。 */
function settled(location, after, { sure, element: one, location: next }) {
  if (!one || sure === 'guess' || next.element.doubt !== location.element.doubt) return next;
  const again = findAnchor(after, location);
  return again.element === one && (again.sure === 'exact' || again.sure === sure) ? location : next;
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
