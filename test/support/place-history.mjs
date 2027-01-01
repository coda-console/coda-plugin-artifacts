// 给 lib/place.mjs 的 walk、bring 用的假历史。真的版本记录在 lib/place-history.mjs。
import { changedPaths } from '../../plugin/lib/changed-paths.mjs';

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
          if (!paths || paths.includes(path)) yield { v, path, before: { v: v - 1, data: at(v - 1).get(path) ?? null }, after: { v, data: at(v).get(path) ?? null }, ...spans[v] };
        }
      }
    },
    read: (one) => (broken.includes(one.v) ? missing(one.v) : one.data),
    at: async (v) => (lost.includes(v) || broken.includes(v) ? missing(v) : at(v)),
  };
}
