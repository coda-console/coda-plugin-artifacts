// 一份文件的版本记录，给 place.mjs 的 walk、bring 用（要什么见那边）。一次调用起一份，用完就扔；更新的版本写的记录由叫的人先拦下（newerProblem）。
import { blobStore } from './blobs.mjs';
import { documentChanges } from './changes.mjs';
import { BufferError } from './errors.mjs';
import { compactStateAt, gapsOf, readHistory, stateAt } from './history.mjs';

/** `state`、`id`：哪个文件；`log`：已经读好的版本记录，没给就读。 */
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
    /** 那一刻（ISO 时间）以前最后记的是第几版；比留着的都早，是最早那一版的前一版。 */
    asOf: (time) => history.versions.findLast(({ at }) => at < time)?.v ?? (history.versions[0]?.v ?? 1) - 1,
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
