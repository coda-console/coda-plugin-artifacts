// 同一份内容的好几种改法，按「一处」对齐了比：每一处在每种改法下各是什么。查两个控件抢同一处用（probe.mjs 的 contested）。
// 一处：对象是最里面那一项（一个元素的一个字段）；文字是改到的那一段，按格式给的切法（一行、一条声明），和 reach.mjs 的 asSeen 同一种切法。
import { textHunks } from '../text/diff.mjs';
import { inItems, wholeLines } from './reach.mjs';
import { equal, isPlainObject } from './values.mjs';

const GONE = Object.freeze({ gone: true });
const keysOf = (...objects) => [...new Set(objects.flatMap((one) => Object.keys(one)))];

/** 一份文字的几种改法：改到的几段（碰在一起的并成一段）各成了什么样。 */
function textPlaces(before, afters, units) {
  const unitOf = units(before);
  const spans = afters.flatMap((after, which) => textHunks(before, after).map(({ oldStart, oldEnd, newStart, newEnd }) => {
    const text = after.slice(newStart, newEnd);
    const [start, end] = unitOf({ from: oldStart, to: oldEnd, text });
    return { start, end, which, from: oldStart, to: oldEnd, text };
  })).sort((a, b) => a.start - b.start || a.end - b.end);
  const blocks = [];
  for (const span of spans) {
    const last = blocks.at(-1);
    if (last && (span.start < last.end || (span.start === last.start && span.end === last.end))) {
      last.end = Math.max(last.end, span.end);
      last.spans.push(span);
    } else blocks.push({ start: span.start, end: span.end, spans: [span] });
  }
  return blocks.map(({ start, end, spans: mine }) => {
    const was = before.slice(start, end);
    const values = afters.map((_, which) => {
      let at = start;
      let text = '';
      for (const one of mine) {
        if (one.which !== which) continue;
        text += before.slice(at, one.from) + one.text;
        at = one.to;
      }
      text += before.slice(at, end);
      if (text === '' && was !== '') return GONE;
      const own = mine.filter((one) => one.which === which);
      return { value: text, spans: own.map(({ from, to }) => [from, to]), cuts: own.filter((one) => one.from < one.to && one.text.trim() === '').map(({ from, to }) => [from, to]) };
    });
    return { was, values };
  });
}

/**
 * `docs`（路径 → 文档）的几种改法 `results`（各是 路径 → 写后的文档，删掉的为 null）改到的每一处：
 * [{ keys: [路径, 一层层的键], was, values }]。`values` 和 `results` 一一对应：{ value }（没有这一项是 undefined），
 * 连同外面那样东西一起没了的是 { gone: true }。都没动的不列。`items`：格式把一份文档切成哪几项（reach.mjs 的 splitUp），键就是 [路径, 项, …]，不给就不切。文字的 `was` 是那一段原来的字，每种改法另带 `spans`（改到原文的哪几截）和
 * `cuts`（其中整截删掉的）。
 */
export function comparedPlaces(docs, results, { units = wholeLines, items } = {}) {
  const from = inItems(items, docs);
  const maps = results.map((one) => inItems(items, one));
  const places = [];
  const walk = (keys, before, afters) => {
    const there = afters.filter((one) => one !== GONE).map(({ value }) => value);
    if (afters.every((one) => one !== GONE && equal(one.value, before))) return;
    if (there.length > 0 && there.every((one) => one === undefined || isPlainObject(one)) && there.some(isPlainObject) && (before === undefined || isPlainObject(before))) {
      const inner = (key) => afters.map((one) => (one === GONE || one.value === undefined ? GONE : { value: one.value[key] }));
      for (const key of keysOf(before ?? {}, ...there.filter(isPlainObject))) walk([...keys, key], before?.[key], inner(key));
      return;
    }
    if (typeof before === 'string' && there.length === afters.length && there.every((one) => typeof one === 'string')) {
      for (const one of textPlaces(before, there, units)) places.push({ keys, ...one });
      return;
    }
    places.push({ keys, was: before, values: afters });
  };
  for (const path of new Set(maps.flatMap((map) => [...map.keys()]))) {
    const before = from.get(path) ?? undefined;
    walk([path], before, maps.map((map) => ({ value: map.has(path) ? map.get(path) ?? undefined : before })));
  }
  return places;
}
