// 去掉一步以后，原来连着的有没有散开：内容一拍没丢，只是不挨着了。丢了的另由 held（record.mjs）拦下。不引 node:。
import { gather, minus, narrow, q, spanOf } from './q.mjs';
import { heard, replay, sliced } from './plan.mjs';

/** 现在听得到的各条轨：{ list（照现在的先后）, of（片段 → 它的几截）, from（现在的哪一刻 → 从那一刻起放的一截） }。 */
const lanesOf = ({ lanes, axis }) => new Map([...lanes].map(([track, pieces]) => {
  const list = heard(pieces, axis).sort((a, b) => a.now[0] - b.now[0]);
  return [track, { list, of: Map.groupBy(list, ({ clip }) => clip), from: new Map(list.map((one) => [one.now[0], one])) }];
}));
/** 哪个片段的第 x 刻（原件上的）往后放着，现在在哪一刻。听不到的是 undefined。 */
const placeOf = (lane, clip, x) => {
  const piece = lane.of.get(clip)?.find(({ was: [start, end] }) => start <= x && x < end);
  return piece && { piece, now: q(piece.now[0] + x - piece.was[0]) };
};
/** 放到片段 `clip` 的第 x 刻为止的那一截，和紧接着它放的是哪个片段的哪一刻；后面空着的没有 `next`。 */
function afterOf(lane, clip, x) {
  const piece = lane.of.get(clip)?.find(({ was: [start, end] }) => start < x && x <= end);
  if (!piece) return undefined;
  if (x < piece.was[1]) return { piece, now: q(piece.now[0] + x - piece.was[0]), next: { clip, x } };
  const next = lane.from.get(piece.now[1]);
  return { piece, now: piece.now[1], ...(next ? { next: { clip: next.clip, x: next.was[0] } } : {}) };
}

/**
 * `was` 去掉几步成了 `next`：原来连着、现在分在几处的 [{ tracks, now: [现在的几段] }]，几条轨上一样的合成一条。没有去掉哪一步的是 []。
 * 算散开的有三种：去掉之前挨着、两边都不归去掉的那几步管的；归它们管的和旁边的，去掉之前、做那几步之前都挨着的；去掉之前听不到、这才补回来的和它旁边的。
 * 只被补回来的东西隔开的不算，那是它本来的地方；去掉之前就已经分开的也不算，不是这一下拆的。
 */
export function split(whole, was, next) {
  const gone = was.filter(({ id }) => !next.some((one) => one.id === id));
  if (gone.length === 0) return [];
  // 只动几条轨的，别的轨散不开。
  const local = gone.every(({ op }) => op.clear || op.paste), keys = whole.tracks.map(({ key }) => key);
  const tracks = local ? [...new Set(gone.flatMap(({ op }) => [...op.clear ?? [], ...op.paste ?? []].map(({ track }) => track)))] : keys;
  const { t, edits } = sliced(whole, was, tracks), stay = edits.filter(({ id }) => next.some((one) => one.id === id));
  const old = replay(t, edits), now = replay(t, stay), before = lanesOf(old), after = lanesOf(now), raw = old.lanes, { axis } = now;
  const times = gone.flatMap(({ op }) => [...op.cut ?? [], ...op.move ?? []]);
  const earliest = gone.reduce((least, { order }) => Math.min(least, order[0]), Infinity);
  const origin = lanesOf(replay(t, stay.filter(({ order }) => order[0] < earliest)));
  /** 补回来的时间，现在在哪。 */
  const back = times.flatMap((span) => axis.flatMap((link) => narrow(link, 'on', 'now', span) ?? [])).map(({ now }) => now);
  const rows = [];
  for (const [track, lane] of after) {
    const parts = gone.flatMap(({ op }) => [...op.clear ?? [], ...(op.paste ?? []).flatMap((row) => row.parts.map(({ part }) => part))]).filter((part) => part.track === track);
    const own = [
      ...parts.map(({ clip, time }) => ({ clip, was: spanOf(time) })),
      ...times.flatMap((span) => raw.get(track).flatMap((piece) => narrow(piece, 'on', 'was', span) ?? [])),
    ];
    const mine = (clip, x, ahead) => own.some((one) => one.clip === clip && (ahead ? one.was[0] < x && x <= one.was[1] : one.was[0] <= x && x < one.was[1]));
    const filled = [...back, ...own.flatMap(({ clip, was: span }) => (lane.of.get(clip) ?? []).flatMap((piece) => narrow(piece, 'was', 'now', span) ?? [])).map(({ now }) => now)];
    const ends = [...new Map([lane, before.get(track), origin.get(track)].flatMap(({ list }) => list).map(({ clip, was: [, end] }) => [`${clip} ${end}`, { clip, end }])).values()];
    // 做那几步之前，紧挨在谁前面的是归它们管的。
    const led = new Set(ends.flatMap(({ clip, end }) => {
      const next = mine(clip, end, true) ? afterOf(origin.get(track), clip, end)?.next : undefined;
      return next ? [`${next.clip} ${next.x}`] : [];
    }));
    const apart = [];
    for (const { clip, end } of ends) {
      const here = afterOf(lane, clip, end);
      if (!here) continue;
      const then = afterOf(before.get(track), clip, end), first = afterOf(origin.get(track), clip, end)?.next;
      for (const follow of [then?.next, first]) {
        const there = follow && placeOf(lane, follow.clip, follow.x);
        if (!there || there.now === here.now) continue;
        const left = mine(clip, end, true), right = mine(follow.clip, follow.x, false);
        const same = (one) => one && one.clip === follow.clip && Math.abs(one.x - follow.x) < 1e-9;
        if (same(then?.next)) {
          if (left && right) continue;
          // 补回来的本来就隔在这两边中间。
          const between = there.now > here.now && (minus([[here.now, there.now]], filled).length === 0 || (first && mine(first.clip, first.x, false) && led.has(`${follow.clip} ${follow.x}`)));
          if (left === right ? between : !same(first)) continue;
        } else if (left === right || (then && placeOf(before.get(track), follow.clip, follow.x))) continue;
        apart.push([here.piece.now[0], here.now], [there.now, there.piece.now[1]]);
      }
    }
    const spans = gather(apart);
    if (spans.length > 1) rows.push({ track, now: spans });
  }
  return [...Map.groupBy(rows, ({ now }) => JSON.stringify(now)).values()].map((list) => ({ tracks: list.map(({ track }) => track), now: list[0].now }));
}
