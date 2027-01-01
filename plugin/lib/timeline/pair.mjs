// 两版哪段对哪段。跟批注、比两版、切着听用的是同一份答案。Edge、Delta 的样子见 README.md。
// 同一份原件的，两边各自反查回原件，落在同一刻、同一截内容上的就是一对；换了原件的，中间多接一段凭据（Edge）。
// 没有凭据的只能是说不准：不当成没了，也不当成新来的。
import { image, lay, narrow, spanOf, through, without } from './q.mjs';

/** 说的是谁的时间：一个片段的（键在这份原件里不重）、一条轨的，还是大家的。 */
const keyOf = ({ track, clip }) => (clip !== undefined ? `clip ${clip}` : track !== undefined ? `track ${track}` : '');
const whose = ({ track, clip }) => ({ ...(track === undefined ? {} : { track }), ...(clip === undefined ? {} : { clip }) });

/**
 * 凭据摊成一截一截的对应：[{ key, was, then?, to?, sure?, changed? }]，没有 `to` 的是确证没了。
 * 两条凭据争同一截（旧的一截对出两处，或者两截都说自己成了新的同一截），那一截两条都不算：当没有凭据。
 */
export function cellsOf(edges) {
  const cells = edges.flatMap(({ from, to, points, sure, changed }) => {
    const more = { key: keyOf(from), ...(sure ? { sure } : {}), ...(changed?.length ? { changed } : {}) };
    if (!to) return [{ ...more, was: spanOf(from.time), then: spanOf(from.time) }];
    return points.slice(1).map((point, n) => ({ ...more, to, was: [points[n][0], point[0]], then: [points[n][1], point[1]] }));
  });
  return cells.flatMap((cell) => {
    const rivals = cells.filter((one) => one !== cell);
    const alone = without([cell], 'was', 'then', rivals.filter(({ key }) => key === cell.key).map(({ was }) => was));
    return cell.to ? without(alone, 'then', 'was', rivals.filter(({ to }) => to && keyOf(to) === keyOf(cell.to)).map(({ then }) => then)) : alone;
  });
}

/** 一版里的东西：大家的时间，和每条轨上的内容。`at` 是现在在哪，`was` 是原件上的哪一段。 */
const thingsIn = (plan) => [
  ...lay(plan.length > 0 ? plan.toThen([0, plan.length]) : [], 'was', 'at').map((one) => ({ who: {}, ...one })),
  ...[...plan.lanes].flatMap(([track, pieces]) => pieces.map(({ clip, was, now }) => ({ who: { track, clip }, was, at: now }))),
];

/**
 * 从 `a` 到 `b`：[{ was, now, sure?, moved?, changed? }]，was、now 是 { track?, clip?, at: Span }，各是那一版的现在，没写轨的是大家的时间。
 * - 两边都有：还在。`moved`：内容离开了它原来待的那一刻（大家的时间一起平移的不算）；`changed`：凭据说改了哪几样；
 * - 只有 was：没了；只有 now：新来的；
 * - sure：likely 是推的，guess 是说不准（只有一边，不能当成没了或新来的）。
 */
export function pair(a, b, proof = []) {
  const same = a.src === b.src, cells = same ? [] : cellsOf(proof);
  const theirs = Map.groupBy(thingsIn(b), ({ who }) => keyOf(who));
  const out = [], met = new Map([...theirs.keys()].map((key) => [key, []]));
  for (const { who, ...mine } of thingsIn(a)) {
    const key = keyOf(who), spot = (at) => ({ ...who, at });
    const known = same ? [{ ...mine, then: mine.was, to: who }] : cells.filter((cell) => cell.key === key).flatMap(({ key: _, was, ...cell }) => through(mine, 'at', 'was', [{ was, then: cell.then }], 'then').map((one) => ({ ...cell, ...one })));
    for (const { at } of without([mine], 'was', 'at', known.map(({ was }) => was))) out.push({ was: spot(at), now: null, sure: 'guess' });
    for (const { to, sure, changed, ...one } of known) {
      const more = { ...(sure ? { sure } : {}), ...(changed ? { changed } : {}) };
      const key2 = to && keyOf(to), there = to ? (theirs.get(key2) ?? []).flatMap(({ was, at }) => through(one, 'at', 'then', [{ then: was, now: at }], 'now')) : [];
      for (const { at, then, now } of there) {
        out.push({ was: spot(at), now: { ...whose(to), at: now }, ...more });
        met.get(key2).push(then);
      }
      for (const { at } of without([one], 'then', 'at', there.map(({ then }) => then))) out.push({ was: spot(at), now: null, ...more });
    }
  }
  for (const [key, list] of theirs) for (const { who, at } of without(list, 'was', 'at', met.get(key))) out.push({ was: null, now: { ...who, at }, ...(same ? {} : { sure: 'guess' }) });
  return marked(out);
}

/** 标上挪了的：内容对过去的地方，和它原来待的那一刻对过去的地方不是同一处。 */
function marked(links) {
  const time = links.flatMap(({ was, now }) => (was && now && was.track === undefined ? [{ was: was.at, now: now.at }] : []));
  return links.map((link) => {
    const { was, now } = link;
    if (!was || !now || was.track === undefined) return link;
    const along = time.flatMap((one) => narrow(one, 'was', 'now', was.at) ?? []);
    const stays = without([{ was: was.at, now: now.at }], 'was', 'now', along.map((one) => one.was)).length === 0
      && along.every((one) => one.was.every((x, n) => image({ was: was.at, now: now.at }, 'was', 'now', x) === one.now[n]));
    return stays ? link : { ...link, moved: true };
  });
}

/**
 * 换了原件：照凭据把一处换算过去，回 { tracks | clip | parts, sure? }。有一截没凭据就是说不准，回 null；一截都不剩（确证没了）的是空的。
 * `passesIn`：新原件里，一个片段的这一段分在哪几遍（places.mjs 给）。
 */
export function across(here, cells, passesIn) {
  const used = [];
  /** 整条轨、整个片段去了哪：{ track?, clip? }；确证没了是 null，没凭据、去了几处是 undefined。 */
  const whole = (who) => {
    const own = cells.filter(({ key }) => key === keyOf(who)), ends = new Map(own.flatMap(({ to }) => (to ? [[keyOf(to), to]] : [])));
    if (own.length === 0 || ends.size > 1) return undefined;
    used.push(...own);
    return [...ends.values()][0] ?? null;
  };
  const sure = () => (used.some((cell) => cell.sure) ? { sure: 'likely' } : {});
  if (here.tracks) {
    const ends = here.tracks.map((track) => whole({ track }));
    return ends.includes(undefined) ? null : { tracks: ends.flatMap((to) => to?.track ?? []), ...sure() };
  }
  if (here.clip !== undefined) {
    const to = whole({ clip: here.clip });
    return to === undefined ? null : { ...(to ? { clip: to.clip } : { parts: [] }), ...sure() };
  }
  if (here.box) return null; // 画面里的一块要空间上的凭据，这一版没有
  const parts = [];
  for (const part of here.parts) {
    const own = cells.filter(({ key }) => key === keyOf(part)), span = spanOf(part.time);
    const hits = own.flatMap((cell) => narrow(cell, 'was', 'then', span) ?? []);
    if (without([{ was: span, same: span }], 'was', 'same', hits.map(({ was }) => was)).length > 0) return null;
    used.push(...hits);
    for (const { to, then: [start, end] } of hits) {
      if (!to) continue;
      if ('at' in part.time) parts.push({ ...whose(to), time: { at: start } });
      else if (start < end) parts.push(...passesIn(to.clip, [start, end]).map(({ was, ...pass }) => ({ ...whose(to), ...pass, time: { start: was[0], end: was[1] } })));
    }
  }
  return { parts, ...sure() };
}
