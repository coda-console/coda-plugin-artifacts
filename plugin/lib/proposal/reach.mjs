// 面板的改动里哪些算谁的（docs/runtime.md 第 4.2、4.5 节）。两个纯函数，视图和模块共用，不认识任何一种格式：
// 文档是路径 → 对象，对象按键一层层看；字符串按差异分段看；别的值整个看。
import { textHunks } from '../text/diff.mjs';
import { adoptionOf, stands } from '../text/origin.mjs';
import { entriesOf, equal, isPlainObject } from './values.mjs';

const has = (object, key) => Object.prototype.hasOwnProperty.call(object, key);
const keysOf = (...objects) => [...new Set(objects.flatMap((one) => Object.keys(one)))];

/* -------------------------------------------------------------------------- */
/* 只留跟着拨过的控件变的                                                       */
/* -------------------------------------------------------------------------- */

// 两段是不是同一处：有重叠；其中一段是空的（那儿删掉了字），挨着也算。
const meets = (a, b) => (a.start === a.end || b.start === b.end ? a.start <= b.end && a.end >= b.start : a.start < b.end && a.end > b.start);

// `[start, end)` 占到的那几行整个的范围。
function linesAt(text, { start, end }) {
  const next = text.indexOf('\n', end - 1);
  return { start: text.lastIndexOf('\n', start - 1) + 1, end: next < 0 ? text.length : next + 1 };
}

/**
 * `now` → `own` 的几处改动里，只套上拨过的控件管得着的：和「换个值算出来的 `probes` → `own`」有分别的那几处相碰的，
 * 以及在这样的字所在的那几行里的（一行要么按算出来的，要么保持现状，不拼出半句手改半句算的）。
 */
function reachedText(now, own, probes) {
  const reach = probes.flatMap((probe) => textHunks(probe, own).map((hunk) => ({ start: hunk.newStart, end: hunk.newEnd })));
  const rows = reach.filter((one) => one.end > one.start).map((one) => linesAt(own, one));
  // 空的那种是删掉了字：行内删的算这一行的；正在行首、删的是整行的，是别的行。
  const inRow = ({ start, end }, gone) => rows.some((row) => (start < end ? start < row.end && end > row.start : start >= row.start && start < row.end && !(start === row.start && gone.endsWith('\n'))));
  let result = '';
  let at = 0;
  for (const hunk of textHunks(now, own)) {
    const here = { start: hunk.newStart, end: hunk.newEnd };
    if (!reach.some((one) => meets(one, here)) && !inRow(here, now.slice(hunk.oldStart, hunk.oldEnd))) continue;
    result += now.slice(at, hunk.oldStart) + own.slice(hunk.newStart, hunk.newEnd);
    at = hunk.oldEnd;
  }
  return result + now.slice(at);
}

// `undefined`：没有这一项。
function reached(now, own, probes) {
  if (probes.every((probe) => equal(probe, own))) return now;
  if (isPlainObject(now) && isPlainObject(own) && probes.every(isPlainObject)) {
    const result = {};
    for (const key of keysOf(now, own)) {
      const value = reached(now[key], own[key], probes.map((probe) => probe[key]));
      if (value !== undefined) result[key] = value;
    }
    return result;
  }
  if (typeof now === 'string' && typeof own === 'string' && probes.every((probe) => typeof probe === 'string')) return reachedText(now, own, probes);
  return own;
}

/**
 * 拨过几个控件以后算出来的改动 `own`（路径 → 写后的文档，删掉的为 null，都是相对 `now` 的），只留跟着拨过的控件变的那部分：
 * `probes` 是把拨过的控件换个值各算一遍的改动（同样相对 `now`），和 `own` 一样的地方不是拨过的控件定的，保持 `now` 原样。
 * 回答改动（路径 → 文档或 null），和 `now` 一样的不列。一个 `probes` 都没有时什么都不留。
 */
export function onlyReached(now, own, probes) {
  const docs = new Map(entriesOf(now));
  const after = (changes) => {
    const map = new Map(entriesOf(changes));
    return (path) => (map.has(path) ? map.get(path) : docs.get(path)) ?? null;
  };
  const mine = after(own);
  const others = probes.map(after);
  const result = {};
  for (const path of new Set([...entriesOf(own), ...probes.flatMap(entriesOf)].map(([path]) => path))) {
    const before = docs.get(path) ?? null;
    const value = reached(before, mine(path), others.map((of) => of(path)));
    if (!equal(value, before)) result[path] = value;
  }
  return result;
}

/* -------------------------------------------------------------------------- */
/* 采纳改过的地方是不是都回去了                                                 */
/* -------------------------------------------------------------------------- */

// 一处：{ keys（路径和一层层的键）, before, after }，没有这一项是 undefined；字符串另带 text（连着几次合起来的那份）。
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

/** 几次采纳改到的几处，各记最早那次之前的和最后一次之后的。 */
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
          const next = put(outer.after, rest, found.after);
          if (textual(outer.after, next)) outer.text = adoptionOf({}, outer.after, next, outer.text);
          outer.after = next;
          continue;
        }
        // 这次换掉了整项、早先只改过它里面几处：那几处的「之前」并进来。
        const inner = places.filter((one) => within(one.keys, found.keys));
        let start = found.before;
        for (const one of inner) start = start === undefined ? start : put(start, one.keys.slice(found.keys.length), one.before);
        places = places.filter((one) => !inner.includes(one));
        places.push({ keys: found.keys, before: start, after: found.after, ...(textual(found.before, found.after) ? { text: adoptionOf({}, found.before, found.after) } : {}) });
      }
    }
  }
  return places;
}

const isIds = (value) => Array.isArray(value) && value.every((one) => typeof one === 'string');

// 顺序表：采纳调换过先后的那些两两之间，现在是不是又照原来的先后。别人添、删、挪别的不算。
function orderBack(before, after, now) {
  const [was, is, here] = [before, after, now].map((list) => new Map(list.map((id, index) => [id, index])));
  const common = before.filter((id) => is.has(id) && here.has(id));
  return common.every((a, i) => common.slice(i + 1).every((b) => is.get(a) < is.get(b) || here.get(a) < here.get(b)));
}

function back({ before, after, text }, now) {
  if (equal(now, before)) return true;
  // 反过来当一次「采纳」看：从改过的样子换回原来的，那几处是不是还立着（别处另有改动不算）。
  if (text && typeof now === 'string') return text.before !== text.after && stands({ before: text.after, after: text.before }, now);
  if (isIds(before) && isIds(after) && isIds(now)) return orderBack(before, after, now);
  return false;
}

/**
 * `adoptions`（[{ before, after }]，先的在前；各是路径 → 文档，没改的路径给不给都行、给就要两边都给）改过的地方，在 `now`（路径 → 文档）
 * 里是不是全都回到了最早那次之前的样子（撤销掉了，或有人改了回去）。什么都没改过、或每一处都来回抵消掉了，回答 false
 * （后一次把前一次改过的那处改回去的，那一处照样要停在最早之前的样子）。
 */
export function reverted(adoptions, now) {
  const docs = new Map(entriesOf(now));
  const places = placesOf(adoptions);
  return places.some(({ before, after }) => !equal(before, after)) && places.every((place) => {
    const [path, ...keys] = place.keys;
    const doc = docs.get(path);
    return back(place, keys.length === 0 ? doc : valueAt(doc, keys));
  });
}
