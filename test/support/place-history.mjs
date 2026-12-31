// 给 lib/place.mjs 的 walk、bring 用的历史，接的是真的版本记录。
import { blobStore } from '../../plugin/lib/blobs.mjs';
import { changedPaths } from '../../plugin/lib/changed-paths.mjs';
import { documentChanges } from '../../plugin/lib/changes.mjs';
import { BufferError } from '../../plugin/lib/errors.mjs';
import { compactStateAt, gapsOf, readHistory, stateAt } from '../../plugin/lib/history.mjs';

/** `state`、`id`：哪个文件。要 `log` 的（自己先改一改再用），传读好的那份。 */
export async function placeHistory(state, id, log) {
  const history = log ?? await readHistory(state, id);
  const store = blobStore(state, id);
  const texts = new Map(); // 一次调用里用几回同一版，只拼一遍
  const lacks = (low, high) => {
    const gap = gapsOf(history, high).find(([, to]) => to >= low);
    return gap ? Math.max(gap[0], low) : null;
  };
  const whole = async (v) => {
    // 从最近的一份快照（没有就是头一版）到第 v 版，中间缺了就拼不全：拼出来的「没有这一样」不能信。
    const { base } = await compactStateAt(state, id, v, history);
    if (lacks(base + 1, v) !== null) throw new BufferError('not_found', `拼不全第 ${v} 版`);
    return stateAt(state, id, v, history);
  };
  return {
    head: history.head,
    first: history.versions[0]?.v ?? history.head,
    lacks,
    * steps(low, high, paths) {
      for (const { version, ...change } of documentChanges(history, { since: low, upTo: high, paths })) yield { v: version.v, ...change };
    },
    read: (value) => store.resolve(value),
    at(v) {
      if (!texts.has(v)) texts.set(v, whole(v));
      return texts.get(v);
    },
  };
}

/** 假的：`states[0]` 是第 1 版的全部文档，往后一项一版；`spans`：版本 → { s, actor }（写的人说的换了哪几处）。 */
export function madeHistory(states, { spans = {}, lost = [], broken = [] } = {}) {
  const at = (v) => states[v - 1] ?? new Map();
  const missing = (v) => { throw new Error(`第 ${v} 版读不出来`); };
  return {
    head: states.length,
    first: [...states.keys()].map((n) => n + 1).find((v) => !lost.includes(v)),
    lacks: (low, high) => lost.filter((v) => v >= low && v <= high).sort((a, b) => a - b)[0] ?? null,
    * steps(low, high, paths) {
      for (let v = low + 1; v <= high; v += 1) {
        if (lost.includes(v)) continue;
        for (const path of changedPaths(at(v - 1), at(v))) {
          if (paths.includes(path)) yield { v, path, before: { v: v - 1, data: at(v - 1).get(path) ?? null }, after: { v, data: at(v).get(path) ?? null }, ...spans[v] };
        }
      }
    },
    read: (one) => (broken.includes(one.v) ? missing(one.v) : one.data),
    at: async (v) => (lost.includes(v) || broken.includes(v) ? missing(v) : at(v)),
  };
}
