// 两版的差别收成几处，给人看、给助手说：哪一段没了、多了、挪了。只归拢 pair.mjs 的 `pair` 答的那一份，自己不判断哪段对哪段。
import { gather, long, seal, without } from './q.mjs';

const isTime = ({ was, now }) => (was ?? now).track === undefined;
const edge = ({ at: [start, end] }) => ({ time: { start, end } });

/** `pair` 答的「大家的时间」那几条，写成 pair.mjs 的 `joined` 要的凭据。说不准的不算凭据。 */
export const timeEdges = (links) => links.filter((link) => isTime(link) && link.sure !== 'guess').map(({ was, now, sure }) => ({
  from: was && edge(was), to: now && edge(now), points: was && now ? [[was.at[0], now.at[0]], [was.at[1], now.at[1]]] : [], why: '两版比出来的', ...(sure ? { sure } : {}),
}));

/**
 * 大家的时间里换了先后的几截：照旧版排好，新版里也是越排越后的、加起来最长的那一串没挪，别的就是挪了的。
 * 一样长的，后面那截算挪了。
 */
function reordered(rows) {
  const list = rows.toSorted((a, b) => a.was[0] - b.was[0]), best = [];
  list.forEach((row, n) => {
    const before = best.reduce((top, one, k) => (list[k].now[0] < row.now[0] && one.sum > (top?.sum ?? 0) ? { ...one, k } : top), null);
    best[n] = { sum: (before?.sum ?? 0) + long(row.was), k: before?.k ?? -1 };
  });
  const still = new Set();
  for (let n = best.reduce((top, { sum }, k) => (top < 0 || sum > best[top].sum ? k : top), -1); n >= 0; n = best[n].k) still.add(n);
  return list.filter((_, n) => !still.has(n));
}

/**
 * 从旧版到新版变了的几处：[{ kind, tracks?, was, now }]。
 * - kind：gone 没了（只有 was），more 多了（只有 now），moved 挪了（两边都有）；was、now 各是那一版的现在；
 * - 没写 tracks 的是大家的时间：全部的轨一起。几条轨上同一段的变化合成一处；
 * - 跟着大家的时间一起没了、一起多了、一起挪的，不在轨上再说一遍；说不准的（没有凭据）不在里头；
 * - 照旧版的先后，多了的照新版的。
 */
export function differences(links) {
  const known = links.filter(({ sure }) => sure !== 'guess'), out = [];
  const spans = (list, side) => gather(list.map((one) => one[side].at));
  const time = known.filter(isTime), own = known.filter((link) => !isTime(link));
  const only = (list, side, other) => list.filter((one) => one[side] && !one[other]);
  const both = (list) => list.map(({ was, now }) => ({ was: was.at, now: now.at }));
  const SIDES = [['gone', 'was', 'now'], ['more', 'now', 'was']];
  for (const [kind, side, other] of SIDES) for (const span of spans(only(time, side, other), side)) out.push({ kind, was: null, now: null, [side]: span });
  const met = seal(both(time.filter(({ was, now }) => was && now)).sort((a, b) => a.was[0] - b.was[0]), 'was', 'now', () => true);
  for (const row of reordered(met)) out.push({ kind: 'moved', ...row });

  const lanes = new Map(); // 同一段变化 → 哪几条轨
  const put = (track, row) => {
    const key = JSON.stringify(row);
    lanes.set(key, [...lanes.get(key) ?? [], track]);
  };
  for (const [track, list] of Map.groupBy(own, ({ was, now }) => (was ?? now).track)) {
    for (const [kind, side, other] of SIDES) {
      const whole = spans(only(time, side, other), side), mine = spans(only(list, side, other), side);
      for (const { at } of without(mine.map((at) => ({ at, same: at })), 'at', 'same', whole)) put(track, { kind, was: null, now: null, [side]: at });
    }
    const moved = both(list.filter((one) => one.moved)).sort((a, b) => a.was[0] - b.was[0]);
    for (const row of seal(moved, 'was', 'now', () => true)) put(track, { kind: 'moved', ...row });
  }
  for (const [key, tracks] of lanes) out.push({ ...JSON.parse(key), tracks });
  const first = ({ was, now }) => (was ?? now)[0];
  return out.sort((a, b) => first(a) - first(b));
}
