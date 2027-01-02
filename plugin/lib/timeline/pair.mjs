// 两版哪段对哪段。跟批注、比两版、切着听用的是同一份答案。Edge、Delta 的样子见 README.md。
// 同一份原件的，两边各自反查回原件，落在同一刻、同一截内容上的就是一对；换了原件的，中间多接一段凭据（Edge）。
// 没有凭据的只能是说不准：不当成没了，也不当成新来的。
import { image, lay, minus, narrow, q, spanOf, through, without } from './q.mjs';

/** 说的是谁的时间：一个片段的（键在这份原件里不重）、一条轨的，还是大家的。 */
const keyOf = ({ track, clip }) => (clip !== undefined ? `clip ${clip}` : track !== undefined ? `track ${track}` : '');
const whose = ({ track, clip }) => ({ ...(track === undefined ? {} : { track }), ...(clip === undefined ? {} : { clip }) });

/**
 * 凭据摊成一截一截的对应：[{ key, was, then, to?, sure?, changed?, frame? }]。没有 `to` 的是确证没了（then 照 was 写着，只为截短时两边一样办）；
 * `key` 是 null 的是确证新来的，同样 was 照 then 写着，谁都找不到它头上去。
 * 两条凭据争同一截（旧的一截对出两处、又说没了，或者两截都说自己成了新的同一截、又说是新来的），那一截都不算：当没有凭据。
 * `frame`（新画面的整幅是旧画面里的哪一块）跟着那一截，截短了也带着。`guess` 的只是候选（places.mjs 的 maybe），不算凭据。
 */
export function cellsOf(edges) {
  const cells = edges.filter(({ sure }) => sure !== 'guess').flatMap(({ from, to, points, sure, changed, frame }) => {
    const more = { key: from && keyOf(from), ...(sure ? { sure } : {}), ...(changed?.length ? { changed } : {}), ...(frame ? { frame } : {}) };
    if (!from || !to) { const span = spanOf((from ?? to).time); return [{ ...more, ...(to ? { to } : {}), was: span, then: span }]; }
    return points.slice(1).map((point, n) => ({ ...more, to, was: [points[n][0], point[0]], then: [points[n][1], point[1]] }));
  });
  return cells.flatMap((cell) => {
    const rivals = cells.filter((one) => one !== cell);
    const alone = cell.key === null ? [cell] : without([cell], 'was', 'then', rivals.filter(({ key }) => key === cell.key).map(({ was }) => was));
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

/**
 * 比两版用的一根轴：两版的时间依次排在一根上，各自一刻不漏、一刻不重。[{ kind, at, was, now }]，后三样是区间，缺的那一边是 null：
 * both 两边都有，cut 旧的剪掉了，new 新加的，unsure 没对上（没凭据，不能说剪掉、新加）。
 * 照新版的先后排；只有旧版有的，跟在旧版里它前面那一截的后头。两边都有的那截长短照新版，旧版在里头均匀地走。只比大家的时间，不看轨。
 */
export function joined(edges, was, now) {
  const cells = cellsOf(edges).filter(({ key, to }) => !key && (!to || keyOf(to) === ''));
  const both = cells.filter(({ key, to }) => key === '' && to).map((cell) => ({ kind: 'both', was: cell.was, now: cell.then }));
  /** 一边对不上另一边的：`known` 是确证了的那几段，叫 `name`，别的是没对上。 */
  const rest = (side, length, name, known) => {
    const left = minus(length > 0 ? [[0, length]] : [], both.map((one) => one[side])), unsure = minus(left, known);
    return [[name, minus(left, unsure)], ['unsure', unsure]].flatMap(([kind, spans]) => spans.map((span) => ({ kind, was: null, now: null, [side]: span })));
  };
  const rows = [...both, ...rest('now', now.length, 'new', cells.filter(({ key }) => key === null).map(({ then }) => then))].sort((a, b) => a.now[0] - b.now[0]);
  for (const one of rest('was', was.length, 'cut', cells.filter(({ to }) => !to).map(({ was: span }) => span)).sort((a, b) => a.was[0] - b.was[0])) {
    const before = rows.findIndex((row) => row.was && row.was[1] === one.was[0]);
    rows.splice(before < 0 ? 0 : before + 1, 0, one);
  }
  let at = 0;
  return rows.map(({ kind, ...row }) => {
    const [start, end] = row.now ?? row.was, from = at;
    at = q(at + end - start);
    return { kind, at: [from, at], ...row };
  });
}

/** 一刻从一根换到另一根：{ row, x }，`from`、`to` 各是 'at'（合起来的轴）、'was'、'now'。那一边在这一截什么都没有，x 是 null；`from` 上没有这一刻回 null。 */
export function onJoined(rows, from, to, x) {
  const row = rows.find((one) => one[from] && one[from][0] <= x && x < one[from][1]);
  return row ? { row, x: row[to] ? image(row, from, to, x) : null } : null;
}
