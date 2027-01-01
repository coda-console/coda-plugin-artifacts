// 两版零件表比出哪几件不一样：助手比两版、页面「和现在比」用的是同一份。纯函数，不引 node:。
import { equal } from '../proposal/values.mjs';
import { labelsOf, matchParts } from './parts.mjs';
import { clipKey, matchClips } from './view.mjs';

const MODEL = 'model';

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

/** 两版比：照零件表对（matchParts），对不上的从前那几件是「说不准」，不说没了。 */
export function compare(before, after) {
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
    const fields = ['name', 'box', 'tris', 'bone', 'count', 'lacks', 'shape', 'finish'].filter((key) => !equal(a[key], b[key]));
    if (hit.to === path && fields.length === 0) continue;
    changed.push({ part: path, ...(hit.to === path ? {} : { to: hit.to }), name: now.get(hit.to)?.path, ...(fields.length > 0 ? { fields } : {}), ...(hit.sure ? {} : { guessed: true }) });
  }
  const added = inTree(after).filter((path) => !taken.has(path)).map((path) => ({ part: path, name: now.get(path)?.path }));
  const [a, b] = [before.get(MODEL), after.get(MODEL)];
  const clips = clipChanges(before, after, match);
  const model = ['clips', 'box', 'tris', 'shape', 'finish'].filter((key) => (key === 'clips' ? clips.length > 0 : !equal(a?.[key], b?.[key])));
  return { added, unsure, changed, ...(model.length > 0 ? { model } : {}), ...(clips.length > 0 ? { clips } : {}), ...(a?.src === b?.src ? {} : { original: '换过了' }) };
}
