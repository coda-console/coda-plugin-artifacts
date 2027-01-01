// 两版零件表比出哪几件不一样：助手比两版、页面「和现在比」用的是同一份。纯函数，不引 node:。
import { equal } from '../proposal/values.mjs';
import { aligned, motionOf, sameBox, sizeOf } from './edit.mjs';
import { labelsOf, matchParts } from './parts.mjs';
import { clipKey, matchClips } from './view.mjs';

const MODEL = 'model';
/** 认法不同的两版：有几项没比（`unchecked`），照实说，不说没变。 */
export const UNCHECKED_NOTE = '这两版是用不同的认法认的，样子、外框和摆在哪没比';

/** 按树的次序排好的几件（表里就是这个次序；记录拼回来的不一定）。 */
export function inTree(documents) {
  const under = new Map();
  for (const path of documents.keys()) {
    if (path === MODEL) continue;
    const { up } = documents.get(path);
    if (!under.has(up)) under.set(up, []);
    under.get(up).push(path);
  }
  const out = [];
  const walk = (up) => {
    for (const path of (under.get(up) ?? []).sort((a, b) => documents.get(a).at - documents.get(b).at)) {
      out.push(path);
      walk(Number(path.slice(path.indexOf('/') + 1)));
    }
  };
  walk(null);
  return out;
}

/** 两版的动画段对一遍（照 view.mjs 的 matchClips 配对）：哪一段变了什么、多了哪段、哪段说不准。 */
function clipChanges(before, after, match) {
  const out = [], matched = matchClips(before, after, match), [old, next] = [before, after].map((table) => table.get(MODEL)?.clips ?? []);
  old.forEach((was, i) => {
    const key = clipKey(old, i), hit = matched.get(i);
    if (!hit) {
      out.push({ was: key, unsure: true });
      return;
    }
    const now = clipKey(next, hit.to);
    const fields = [...['name', 'long'].filter((field) => !equal(was[field], next[hit.to][field])), ...(hit.changed ? ['motion'] : [])];
    if (now !== key || fields.length > 0) out.push({ clip: now, ...(now === key ? {} : { was: key }), ...(fields.length > 0 ? { fields } : {}) });
  });
  const paired = new Set([...matched.values()].map(({ to }) => to));
  next.forEach((_, i) => { if (!paired.has(i)) out.push({ clip: clipKey(next, i), added: true }); });
  return out;
}

const upOf = (data) => (data.up === null ? MODEL : `parts/${data.up}`);
const FIELDS = Object.freeze(['name', 'box', 'tris', 'bone', 'count', 'lacks', 'shape', 'finish']);

/**
 * 两版里的同一件（`from` → `to`）差在哪：比两版、页面「和现在比」、批注「改没改过」都从这儿来。
 * `pair`：edit.mjs 的 aligned 的回答；`match`：换过原件的给（matchParts 的回答）。
 * → { fields：变了的几项；shift：挪了没有（edit.mjs 的 motionOf，说不准的 undefined）；below：自己没变，只是底下有件挪了 }。
 * 摆在哪照相对上一层的摆法比，不照外框：挪了桌子不会说桌上每只碗都变了。没记摆法的（老表）、换了上一层的才看外框。
 */
export function changesIn({ before, after, unchecked }, from, to = from, match = undefined) {
  const [a, b] = [before.get(from), after.get(to)];
  const same = before.get(MODEL).src === after.get(MODEL).src;
  const framed = from === MODEL || ((match ? match.get(upOf(a))?.to ?? (a.up === null ? MODEL : null) : upOf(a)) === upOf(b) && (a.up !== null || Boolean(before.get(MODEL).stand) === Boolean(after.get(MODEL).stand)));
  const shift = unchecked.includes('moved') || !framed ? undefined : motionOf(before, after, from, to);
  // 摆法和形状都知道的，外框就是它们算出来的，不另说。
  const bare = Boolean(a.bareShape && b.bareShape), known = shift !== undefined && (same || bare);
  const skip = known ? [...unchecked, 'box'] : unchecked;
  // 底下有件只是挪了，不算这一件的形状变了：挪了的那件自己会说。
  const alike = {
    shape: () => (bare ? a.bareShape === b.bareShape : a.shape === b.shape),
    box: () => sameBox(a.box, b.box, sizeOf(after.get(MODEL))),
  };
  const fields = FIELDS.filter((key) => !skip.includes(key) && !(alike[key] ?? (() => equal(a[key], b[key])))());
  return { fields, shift, below: !fields.includes('shape') && a.shape !== b.shape };
}

/** 两版比：照零件表对（matchParts），对不上的从前那几件是「说不准」，不说没了。两边都先过 nowOf。 */
export function compare(given, present) {
  const pair = aligned(given, present), { before, after, unchecked } = pair;
  const match = matchParts(before, after);
  const [old, now] = [before, after].map(labelsOf);
  const changed = [], unsure = [], taken = new Set();
  for (const path of inTree(before)) {
    const hit = match.get(path);
    if (!hit?.to) {
      unsure.push({ part: path, name: old.get(path)?.path });
      continue;
    }
    taken.add(hit.to);
    const { fields, shift } = changesIn(pair, path, hit.to, match);
    if (hit.to === path && fields.length === 0 && !shift) continue;
    changed.push({ part: path, ...(hit.to === path ? {} : { to: hit.to }), name: now.get(hit.to)?.path, ...(fields.length > 0 ? { fields } : {}), ...shift, ...(hit.sure ? {} : { guessed: true }) });
  }
  const added = inTree(after).filter((path) => !taken.has(path)).map((path) => ({ part: path, name: now.get(path)?.path }));
  const [a, b] = [before.get(MODEL), after.get(MODEL)];
  const whole = changesIn(pair, MODEL), clips = clipChanges(before, after, match);
  const model = [...(whole.shift ? ['moved'] : []), ...(clips.length > 0 ? ['clips'] : []), ...whole.fields.filter((key) => ['box', 'tris', 'shape', 'finish'].includes(key))];
  return { added, unsure, changed, ...(model.length > 0 ? { model } : {}), ...(clips.length > 0 ? { clips } : {}), ...(a?.src === b?.src ? {} : { original: '换过了' }), ...(unchecked.length > 0 ? { unchecked: [...unchecked], note: UNCHECKED_NOTE } : {}) };
}
