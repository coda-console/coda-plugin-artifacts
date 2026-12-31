// 一份文件的版本记录，给 place.mjs 的 walk、bring 用（要什么见那边）。一次调用起一份，用完就扔；更新的版本写的记录由叫的人先拦下（newerProblem）。
import { blobStore } from './blobs.mjs';
import { documentChanges } from './changes.mjs';
import { BufferError } from './errors.mjs';
import { compactStateAt, gapsOf, readHistory, stateAt } from './history.mjs';

/** `state`、`id`：哪个文件；`log`：已经读好的版本记录，没给就读；`now`：手上有的一版 { v, documents }（文件现在的内容），给了的，前面缺过记录也拼得出它和它往回的几版。 */
export async function placeHistory(state, id, log, now) {
  const history = log ?? await readHistory(state, id);
  const store = blobStore(state, id);
  const texts = new Map(); // 一次调用里用几回同一版，只拼一遍
  const lacks = (low, high) => {
    const gap = gapsOf(history, high).find(([, to]) => to >= low);
    return gap ? Math.max(gap[0], low) : null;
  };
  const steps = function* (low, high, paths) {
    for (const { version, ...change } of documentChanges(history, { since: low, upTo: high, paths })) yield { v: version.v, ...change };
  };
  const whole = async (v) => {
    if (v === now?.v) return now.documents;
    // 从最近的一份快照（没有就是头一版）到第 v 版，中间缺了就拼不全：拼出来的「没有这一样」不能信。
    const { base } = await compactStateAt(state, id, v, history);
    if (lacks(base + 1, v) === null) return stateAt(state, id, v, history);
    if (!(v < now?.v) || lacks(v + 1, now.v) !== null) throw new BufferError('not_found', `拼不全第 ${v} 版`);
    const documents = new Map(now.documents); // 缺口在它前面：从手上的一版一步一步退回去
    for (const { path, before } of [...steps(v, now.v)].reverse()) before === null ? documents.delete(path) : documents.set(path, await store.resolve(before));
    return documents;
  };
  return {
    head: history.head,
    first: history.versions[0]?.v ?? history.head,
    /** 那一刻（ISO 时间）以前最后记的是第几版；比留着的都早，是最早那一版的前一版。 */
    asOf: (time) => history.versions.findLast(({ at }) => at < time)?.v ?? (history.versions[0]?.v ?? 1) - 1,
    lacks,
    steps,
    read: (value) => store.resolve(value),
    at(v) {
      if (!texts.has(v)) texts.set(v, whole(v));
      return texts.get(v);
    },
  };
}
