// 三维里的一处：批注锚在哪、助手指哪一件、人正看着哪。位置（批注线程的 location）的样子：
//   { part: 'parts/12' | 'model', src?, words?, point?, normal?, turn?, clip?, time?, hidden?, sure? }
// - `part` 里的号是节点号，「第几个」，只在某一版里作数。`src` 记着是照哪一份原件说的（它哈希的前 16 位）：
//   和表里的 `model.src` 对得上，号才能照着认。没记的当是照手上这一份。
// - `words` 是那一件当时叫什么；`point`、`normal` 是那一件自己的坐标；`turn` 是从哪看（不进地址）。
// - `sure`：'likely' 是换文件以后推的，'guess' 是说不准（这时 `part`、`src` 停在最后认得的那一版）。没有就是准的。人拖过标记就是新位置，不带它。
//
// 地址里的路径（写法见 lib/place.mjs）：parts/<节点号> 是一件，什么都没有是整个模型；方括号最多两个：[x,y,z] 那一件上的一点，[段名 1.3s] 动画停着的那一刻。
import { BufferError } from '../errors.mjs';
import { inVersion, quoteOf, sameWords } from '../place.mjs';
import { together } from '../places.mjs';
import { equal } from '../proposal/values.mjs';
import { aligned, comparable, editedIn, motionOf, wholeMoved } from '../three-d/edit.mjs';
import { labelsOf, matchParts } from '../three-d/parts.mjs';
import { carryShown, writeShown } from '../three-d/shown.mjs';
import { clipNow, fromWhere, momentAt, momentIn, momentNote, plainMoment, readPoint, sameSource as same, writePoint } from '../three-d/view.mjs';

export const MODEL = 'model';
export const PART = /^parts\/\d+$/;
export const WHOLE = '整个模型';
const SRC = 16;

const invalid = (message) => new BufferError('invalid', message);
const absent = (message) => new BufferError('not_found', message);
const partOf = (location) => (typeof location?.part === 'string' && PART.test(location.part) ? location.part : null);
const isPoint = (value) => Array.isArray(value) && value.length === 3 && value.every(Number.isFinite);
const hasMoment = (location) => typeof location?.clip === 'string' && Number.isFinite(location.time) && location.time >= 0 && location.time < 1e7;

const srcOf = (model) => model.src.slice(0, SRC);

// 叫法要整张表才编得出来。`model` 那一份随原件变，拿它记着。
const named = new WeakMap();
export function namesIn(documents) {
  const model = documents.get(MODEL);
  let names = named.get(model);
  if (!names) named.set(model, names = labelsOf(documents));
  return names;
}
const labelOf = (documents, part) => namesIn(documents).get(part)?.path ?? '';
/** 记在位置上的叫法：太长的缩写，写法同地址里的原话。 */
const wordsOf = (documents, part) => quoteOf(labelOf(documents, part));

/** 这一处在 `documents` 这一版里认得出来（号照着认得）。 */
const standsIn = (location, documents) => location.sure !== 'guess' && same(location, documents.get(MODEL)) && documents.has(partOf(location));

// ---- 读出 ----

const spotOf = (documents, part, more = {}) => {
  const src = srcOf(documents.get(MODEL));
  if (part === MODEL) return { anchor: '', label: WHOLE, location: { part, src, ...more } };
  return { anchor: '', label: labelOf(documents, part), location: { part, src, words: wordsOf(documents, part), ...more } };
};

/** 地址里写着的一处。 */
function written({ path, blocks, words, v }, documents) {
  const whole = path.length === 0 || (path.length === 1 && path[0] === MODEL);
  const part = whole ? MODEL : path.length === 2 && path[0] === 'parts' ? path.join('/') : null;
  if (part === null || (!whole && !PART.test(part))) throw invalid(`三维的地址写 parts/<编号>，整个模型什么都不写；认不得「${path.join('/')}」`);
  if (!whole) {
    if (v === undefined) throw invalid('零件的编号只在写明的那一版里作数：地址要带 @版本，照 read 给的整行抄');
    if (!documents.has(part)) throw absent(`${inVersion(v)}里没有 ${part}`);
  }
  if (words !== undefined) {
    if (whole) throw invalid('整个模型不带原话');
    const here = labelOf(documents, part);
    if (!sameWords(here, words)) throw invalid(`对不上：写的是「${words}」，${inVersion(v)}那一件叫「${quoteOf(here)}」`);
  }
  const more = {};
  for (const block of blocks) {
    const point = readPoint(block);
    if (point) {
      if (more.point) throw invalid('一处只写一个点');
      more.point = point;
      continue;
    }
    const moment = momentIn(block, documents.get(MODEL).clips);
    if (moment === null) throw invalid('方括号里写 [x,y,z] 是那一件上的一点，[段名 1.3s] 是动画停着的那一刻');
    if (moment.problem) throw absent(`${inVersion(v)}里${moment.problem}`);
    if (more.clip !== undefined) throw invalid('一处只写一个时刻');
    Object.assign(more, moment);
  }
  return spotOf(documents, part, more);
}

/** 手写的：整个模型，或者一件的名字（或带上层的叫法），得正好是一件。编号要带版本，不收短写。 */
function shorthand(short, documents) {
  if (short === MODEL || short === WHOLE) return spotOf(documents, MODEL);
  if (typeof short !== 'string') throw invalid('三维的 at 写 read 给的整行地址，或一件的名字');
  if (PART.test(short)) throw invalid('零件的编号只在写明的那一版里作数：照 read 给的整行地址抄');
  const found = [...namesIn(documents)].filter(([path, one]) => path !== MODEL && (one.path === short || documents.get(path).name === short));
  if (found.length > 1) throw invalid(`叫「${quoteOf(short)}」的有 ${found.length} 件，照 read 给的整行地址抄`);
  if (found.length === 0) throw absent(`没有叫「${quoteOf(short)}」的一件`);
  return spotOf(documents, found[0][0]);
}

/** 账上已经认得的一处：位置原样，照 `documents` 配标题；这一版里认不出的不收。 */
function knownSpot(location, documents) {
  const part = partOf(location);
  if (part === null) return { anchor: '', label: WHOLE, location: location ?? {} };
  if (!standsIn(location, documents)) throw absent('说不准是哪一件了：read 一遍，照现在的地址指');
  // 没记照哪一份说的：当是照手上这一份，这时记上。不记的话，往后漏跟一步就会照着号认成别的。
  return { anchor: '', label: labelOf(documents, part), location: location.src === undefined ? { ...location, src: srcOf(documents.get(MODEL)) } : location };
}

const spotFor = (one, documents) => {
  if (one.location) return knownSpot(one.location, documents);
  return one.short !== undefined ? shorthand(one.short, documents) : written(one, documents);
};
/** 整个模型、又没带点的只能单独说；模型上的一点可以和别的一起。 */
const readPlace = (list, documents) => together(list.map((one) => spotFor(one, documents)), ({ location }) => partOf(location) === null && !location.point);

// ---- 跟一步 ----

// 两张表过一次 nowOf、对一次就够：同一步里每条批注问的是同一对。照两张表本身记：只改了某一件的话，`model` 那一份还是原来那个。
const seenPairs = new WeakMap();
function pairOf({ before, after }) {
  let under = seenPairs.get(before);
  if (!under) seenPairs.set(before, under = new WeakMap());
  let pair = under.get(after);
  if (!pair) under.set(after, pair = aligned(before, after));
  return pair;
}
const matched = new WeakMap();
function match(documents) {
  const pair = pairOf(documents);
  let found = matched.get(pair);
  if (!found) matched.set(pair, found = matchParts(pair.before, pair.after));
  return found;
}
/** 这一件自己变没变：节点号、上一层是「第几个」，换号不算它变了。`unchecked`：两边认法不同、不比的几项。 */
const itself = ({ name, box, tris, bone, count, lacks, shape, finish }, unchecked = []) => comparable({ name, box, tris, bone, count, lacks, shape, finish }, unchecked);
/** 两版里是不是同一副形状（shape.mjs）。不知道的不算是。 */
const sameShape = (a, b) => a?.shape !== undefined && a.shape === b?.shape;
/** 说不准：号和原件停在原来那一版。 */
function guessed(location, before) {
  const stay = { ...location, sure: 'guess' };
  if (typeof before?.src === 'string' && same(location, before)) stay.src = srcOf(before);
  return { location: stay, touched: true, rough: true };
}

/** 记着时刻的：那一段换到新的一份里叫什么（view.mjs 的 clipNow）。`lost`：这一步把它认丢了。 */
function momentNow(location, before, after) {
  if (!hasMoment(location)) return { carried: {}, lost: false };
  const clip = clipNow(before?.clips, after.clips, location.clip);
  return { carried: { clip }, lost: clip === '' && location.clip !== '' };
}

/** 当时藏着的、只看着的几件跟着换号（shown.mjs，推的也算），认不到的放回来。拿不到两版整份的表就一件都不认。 */
function shownCarried(location, documents) {
  const { hidden, solo, ...rest } = location;
  if (!hidden?.length && !solo?.length) return location;
  if (!documents?.before?.get(MODEL) || !documents.after?.get(MODEL)) return rest;
  const listed = (value) => (Array.isArray(value) ? value : []);
  return { ...rest, ...writeShown(carryShown({ hidden: listed(hidden), solo: listed(solo) }, match(documents)).shown) };
}

/** 两版是同一份原件（只改了人和助手改的那几样），两边整份的表都在手上。 */
const editsOnly = (before, after, documents) => before?.src === after?.src && Boolean(documents?.before?.get(MODEL) && documents.after?.get(MODEL));
/** 已经标着推的就原样：不为同一件事再记一遍。 */
const likely = (location) => (location.sure ? location : { ...location, sure: 'likely' });

/**
 * 原件没换、改的换了：这一件挪了、变了色算改过（跟着上一层走的不算），位置不用挪（点记的是件自己的坐标）；
 * 说着一点、而这一件连底下的形状变了（底下有件挪了），标推的。
 */
function followEdit(location, part, documents) {
  const { before, after } = pairOf(documents);
  const [was, now] = [before.get(part), after.get(part)];
  if (!was || !now) return { location, touched: false };
  const motion = motionOf(before, after, part);
  const facet = (data) => ({ ...itself(data), ...(motion === undefined ? {} : { box: undefined }) });
  const touched = Boolean(motion) || !equal(facet(was), facet(now));
  return { location: isPoint(location.point) && !sameShape(was, now) ? likely(location) : location, touched };
}

/** 说在整个模型上的：坐标是模型的，换文件不变，形状变了的点留着、标推的；动画的段、当时藏着的几件照两张表认。 */
function followWhole(location, before, after, documents) {
  if (location.src !== undefined && same(location, after)) {
    if (!isPoint(location.point) || !editsOnly(before, after, documents)) return { location, touched: false };
    const pair = pairOf(documents);
    const reshaped = !sameShape(pair.before.get(MODEL), pair.after.get(MODEL));
    return { location: reshaped ? likely(location) : location, touched: reshaped || wholeMoved(pair.before, pair.after) };
  }
  const there = !before || same(location, before);
  const shapes = documents?.before?.get(MODEL) && documents.after?.get(MODEL) ? pairOf(documents) : null;
  const stands = !isPoint(location.point) || (there && sameShape(shapes ? shapes.before.get(MODEL) : before, shapes ? shapes.after.get(MODEL) : after));
  const { carried, lost } = momentNow(location, there ? before : undefined, after);
  return { location: { ...shownCarried(location, there ? documents : undefined), src: srcOf(after), ...carried, ...(stands ? {} : { sure: 'likely' }) }, touched: !stands || lost };
}

/** 整个模型上带着一点、一刻、藏着几件的。都没带的说的是整个模型，换什么都是它。 */
const pointedWhole = (location) => location?.part === MODEL && isPoint(location.point);
const timedWhole = (location) => location?.part === MODEL && hasMoment(location);
const shownWhole = (location) => location?.part === MODEL && Boolean(location.hidden?.length || location.solo?.length);
const movesWhole = (location) => pointedWhole(location) || timedWhole(location) || shownWhole(location);

/**
 * 只跟 `model` 这一份的改动（原件换了它一定变），号照两张零件表对（three-d/parts.mjs）。
 * 不知道改之前的（重认）：原件对得上就是它，对不上是 missed。
 * 认到了哪一件以后，说着的那一点只在同一副形状、同一个坐标系里照旧算准：形状变了或不知道的标推的；
 * 号也换了的（归进了别的件），点和朝向是照原来那个节点的坐标记的，不留，只说那一件。
 * 改的那几样记在件上：跟 `parts/<n>` 那一份的改动只管原件没换的那种。
 */
function follow(location, { path, before, after, documents }) {
  const part = partOf(location) ?? (movesWhole(location) ? MODEL : null);
  if (part === null) return { location, touched: false };
  if (path !== MODEL) {
    const model = documents?.after?.get(MODEL);
    const mine = path === part && location.sure !== 'guess' && model && editsOnly(documents.before.get(MODEL), model, documents)
      && (location.src === undefined || same(location, model));
    return mine ? followEdit(location, part, documents) : { location, touched: false };
  }
  if (before === undefined) {
    if (!after || !same(location, after)) return { location, touched: false, missed: true };
    // 没记照哪一份说的（页面新交的、别处来的）：这时记上。
    return { location: location.src === undefined ? { ...location, src: srcOf(after) } : location, touched: false };
  }
  if (!after) return { location, touched: false, missed: true };
  if (part === MODEL) return followWhole(location, before, after, documents);
  // 说不准的只有一条回头路：它记着的那一份原件回来了。别的一概不动，号照着认会认错。
  if (location.sure === 'guess' && !(location.src !== undefined && same(location, after))) return { location, touched: false };
  if (location.src !== undefined && same(location, after)) {
    // 已经是改完的这一份。说不准的那种：原来那份字节回来了，号又认得了；中间怎么过来的说不清，当推的。
    if (location.sure === 'guess') return { location: { ...location, sure: 'likely' }, touched: true, rough: true };
    return editsOnly(before, after, documents) ? followEdit(location, part, documents) : { location, touched: false };
  }
  // 起点不是位置记着的那一份（中间有一步没跟上），或者拿不到整份的表：不认。
  if ((before && !same(location, before)) || !documents?.before?.get(MODEL) || !documents.after?.get(MODEL)) return guessed(location, before);
  const found = match(documents).get(part);
  if (!found?.to) return guessed({ ...location, words: location.words ?? (documents.before.has(part) ? wordsOf(documents.before, part) : undefined) }, before);
  const { carried, lost } = momentNow(location, documents.before.get(MODEL), documents.after.get(MODEL));
  const next = { ...shownCarried(location, documents), part: found.to, src: srcOf(documents.after.get(MODEL)), words: wordsOf(documents.after, found.to), ...carried };
  if (!found.sure || location.sure) next.sure = 'likely'; // 推过一次的，往后还是推的
  const pair = pairOf(documents);
  const [was, now] = [pair.before.get(part), pair.after.get(found.to)];
  if (isPoint(location.point) && !sameShape(was, now)) {
    next.sure = 'likely';
    if (found.to !== part) {
      delete next.point;
      delete next.normal;
    }
  }
  return { location: next, touched: lost || !equal(itself(was, pair.unchecked), itself(now, pair.unchecked)) };
}

// ---- 叫什么 ----

/** 印出去的地址得指得回来：记的那一刻照手上这一版找（view.mjs 的 momentAt）；没给文档的照记的写。 */
function momentOf(location, documents) {
  if (!hasMoment(location)) return { written: null, changed: null };
  const model = documents?.get(MODEL);
  // 认丢了的（clip 是空串）没有叫法可写：手上没有这一版的表，只说那一句。
  if (!model?.clips) return location.clip === '' ? { written: null, changed: 'gone' } : { written: plainMoment(location.clip, location.time), changed: null };
  const { index, clip, time, changed } = momentAt(model, location);
  return { written: index < 0 ? null : plainMoment(clip, time), changed };
}
function blocksOf(location, moment) {
  const blocks = [];
  if (isPoint(location.point)) blocks.push(writePoint(location.point).slice(1, -1));
  if (moment.written !== null) blocks.push(moment.written);
  return blocks;
}
function noteOf(location, { changed }) {
  const from = fromWhere(location.turn), [hidden, solo] = [location.hidden, location.solo].map((list) => (Array.isArray(list) ? list.length : 0));
  return [from && `从${from}看的`, hidden > 0 && `当时藏着 ${hidden} 件`, solo > 0 && `当时只看着 ${solo} 件`, changed && momentNote(changed)].filter(Boolean).join('；');
}

function tell(location, documents) {
  const part = partOf(location), moment = momentOf(location ?? {}, documents);
  const blocks = blocksOf(location ?? {}, moment), note = noteOf(location ?? {}, moment);
  const extra = { ...(blocks.length > 0 ? { blocks } : {}), ...(note ? { note } : {}) };
  // 整个模型：坐标不随换文件变。带着一点的（形状变了标推的）、带着时刻的（段照两版认）、记着藏了几件的（号照两版认）要跟一步。
  if (part === null) {
    const guessed = location?.sure === 'likely' ? { sure: 'likely' } : {};
    const moves = movesWhole(location);
    // 模型上的一点要看整份：底下哪件挪了，它就不一定还在面上。
    return { docs: moves || blocks.length > 0 ? [MODEL] : [], moves, ...(pointedWhole(location) ? { wide: true } : {}), path: blocks.length > 0 ? [MODEL] : [], ...extra, ...guessed };
  }
  const here = documents !== undefined && standsIn(location, documents);
  const words = here ? wordsOf(documents, part) : typeof location.words === 'string' ? location.words : undefined;
  const sure = documents !== undefined && !here ? 'guess' : ['likely', 'guess'].includes(location.sure) ? location.sure : undefined;
  return { docs: [MODEL, part], moves: true, wide: true, path: part.split('/'), ...extra, ...(words ? { words } : {}), ...(sure ? { sure } : {}) };
}

export const threeDPlaces = Object.freeze({ readPlace, follow, tell });
