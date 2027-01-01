// 两版零件表比出哪几件不一样：助手比两版、页面「和现在比」用的是同一份。纯函数，不引 node:。
import { equal } from '../proposal/values.mjs';
import { aligned, editedIn, motionOf, wholeMoved } from './edit.mjs';
import { labelsOf, matchParts } from './parts.mjs';
import { clipIndex, clipKey, clipNow } from './view.mjs';

const MODEL = 'model';
/** 认法不同的两版：有几项没比（`unchecked`），照实说，不说没变。 */
export const UNCHECKED_NOTE = '这两版是用不同的认法认的，样子和外框没比';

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

/** 两版的动画段对一遍（认段照跟一步那一份，view.mjs 的 clipNow）：哪一段变了什么、多了哪段、哪段说不准。 */
function clipChanges(before = [], after = []) {
  const out = [], taken = new Set();
  before.forEach((was, i) => {
    const key = clipKey(before, i);
    const now = clipNow(before, after, key);
    if (now === '') {
      out.push({ was: key, unsure: true });
      return;
    }
    const at = clipIndex(after, now);
    taken.add(at);
    const fields = ['name', 'long', 'motion'].filter((field) => !equal(was[field], after[at][field]));
    if (now !== key || fields.length > 0) out.push({ clip: now, ...(now === key ? {} : { was: key }), ...(fields.length > 0 ? { fields } : {}) });
  });
  after.forEach((_, i) => { if (!taken.has(i)) out.push({ clip: clipKey(after, i), added: true }); });
  return out;
}

/**
 * 两版比：照零件表对（matchParts），对不上的从前那几件是「说不准」，不说没了。两边都先过 nowOf。
 * 有一边是人或助手改过的：位置照相对上一层的摆法比（`moved`），不照外框，挪了桌子不会说桌上每只碗都变了。
 */
export function compare(given, present) {
  const { before, after, unchecked } = aligned(given, present);
  const placed = editedIn(before).edited || editedIn(after).edited;
  const differ = (a, b, keys) => keys.filter((key) => !unchecked.includes(key) && !equal(a?.[key], b?.[key]));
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
    const [a, b] = [before.get(path), after.get(hit.to)];
    const motion = placed ? motionOf(before, after, path, hit.to) : undefined;
    const fields = differ(a, b, ['name', ...(motion === undefined ? ['box'] : []), 'tris', 'bone', 'count', 'lacks', 'shape', 'finish']);
    if (hit.to === path && fields.length === 0 && !motion) continue;
    changed.push({ part: path, ...(hit.to === path ? {} : { to: hit.to }), name: now.get(hit.to)?.path, ...(fields.length > 0 ? { fields } : {}), ...motion, ...(hit.sure ? {} : { guessed: true }) });
  }
  const added = inTree(after).filter((path) => !taken.has(path)).map((path) => ({ part: path, name: now.get(path)?.path }));
  const [a, b] = [before.get(MODEL), after.get(MODEL)];
  const model = differ(a, b, ['clips', ...(placed ? [] : ['box']), 'tris', 'shape', 'finish']);
  if (placed && wholeMoved(before, after)) model.unshift('moved');
  const clips = clipChanges(a?.clips, b?.clips);
  return { added, unsure, changed, ...(model.length > 0 ? { model } : {}), ...(clips.length > 0 ? { clips } : {}), ...(a?.src === b?.src ? {} : { original: '换过了' }), ...(unchecked.length > 0 ? { unchecked: [...unchecked], note: UNCHECKED_NOTE } : {}) };
}
