// 记一步，和问一步能不能撤、能不能重做。
// 人是在现在的样子上动手的，记下来的是原件上的哪几拍：别人后来又动过、又撤过，这一步还落在原来那几拍上。
import { BufferError } from '../errors.mjs';
import { gather, isSpan, lay, long, narrow, q, spanFrom, spanOf, sub, through, TICK, without } from './q.mjs';
import { heard, replay } from './plan.mjs';

const invalid = (message) => new BufferError('invalid', message);

/** 现在 `span` 里、这几条轨上的内容：[{ track, clip, pass?, was, now }]。 */
export const within = (plan, tracks, span) => tracks.flatMap((track) => plan.lanes.get(track).flatMap((piece) => narrow(piece, 'now', 'was', span) ?? []).map((piece) => ({ track, ...piece })));
/** 说的是不是全部的轨：没写的、写全了的都是。 */
export const isAll = (plan, tracks) => tracks === undefined || [...plan.lanes.keys()].every((key) => tracks.includes(key));
/** 内容写成 Part。 */
export const partOf = ({ track, clip, pass, was: [start, end] }) => ({ time: { start, end }, track, clip, ...(pass === undefined ? {} : { pass }) });
/** 这几截内容现在各在原件哪一刻：[{ part, at }]。铺在剪口两边的，一边一条。 */
const seated = (plan, pieces) => pieces.flatMap((piece) => through(piece, 'was', 'now', lay(plan.toThen(piece.now), 'on', 'now', piece.now[0]), 'on').map((one) => ({ part: partOf(one), at: one.on[0] })));

/**
 * 在现在的样子上做一步，记成一条改动；原地不动、什么都没动着回 null，写得不对抛 invalid。
 * - 选了全部的轨（不写 `tracks`）动的是时间：剪掉就合拢；挪是抽出来，插到现在第 `to` 刻前面。
 * - 选了几条轨动的是内容：剪掉就空着；挪是铺到从 `to` 起一样长的一段上，盖掉那里原来的，空着的地方也盖。
 */
export function record(plan, { do: what, time, tracks, to }, id, edits) {
  if (!isSpan(time) || time[0] < 0 || time[1] > plan.length) throw invalid(`要动的一段写 [起, 止]，在 0 到 ${plan.length} 之间`);
  if (tracks !== undefined && (tracks.length === 0 || !tracks.every((key) => plan.lanes.has(key)))) throw invalid('要动的轨里有这份里没有的');
  if (!['cut', 'move'].includes(what)) throw invalid('动一段时间只有 cut（剪）和 move（挪）');
  if (what === 'move' && !(Number.isFinite(to) && q(to) === to && to >= 0 && to <= plan.length)) throw invalid(`挪到哪写一刻，在 0 到 ${plan.length} 之间`);
  const all = isAll(plan, tracks), lanes = [...plan.lanes.keys()].filter((key) => all || tracks.includes(key));
  const step = (op, hid) => ({ src: plan.src, id, order: [1 + Math.max(0, ...edits.map(({ order }) => order[0])), 0], hid: seated(plan, hid), op });
  const picked = within(plan, lanes, time);
  if (what === 'cut') {
    if (all) return step({ cut: plan.toThen(time) }, picked);
    return picked.length > 0 ? step({ clear: picked.map(partOf) }, picked) : null;
  }
  if (all) return to >= time[0] && to <= time[1] ? null : step({ move: plan.toThen(time), before: to === plan.length ? 'end' : plan.toThen(spanFrom(to, TICK))[0][0] }, []);
  const landing = spanFrom(to, long(time));
  if (landing[1] > plan.length) throw invalid(`挪过去放不下：这一段长 ${long(time)}，第 ${to} 起只剩 ${sub(plan.length, to)}`);
  const covered = lanes.flatMap((track) => without(within(plan, [track], landing), 'now', 'was', [time])); // 自己也在落处里的不算盖掉
  if (to === time[0] || picked.length + covered.length === 0) return null;
  const paste = lanes.map((track) => ({ track, parts: picked.filter((piece) => piece.track === track).map((piece) => ({ part: partOf(piece), at: sub(piece.now[0], time[0]) })) }));
  return step({ paste, onto: plan.toThen(landing) }, covered);
}

/**
 * 去掉、放回几步之前先问它：`was` 是现在的几步，`next` 是动完的几步。回 null 就可以做；不然是占着的 [{ by, track, at }]：
 * 做了会有内容从听得到变成听不到，`by` 是占着它的那一步（内容退回原位、没有哪一步可说的是 null），`at` 是占着原件上的哪一段。
 *
 * 两遍都重放出来，少了的每一截只问一句：动完以后是谁把它弄没的。
 * - 是别的步：那一步占着它该在的地方。撤销都是这一种。
 * - 正是放回来的这几步：占着的是它自己，它后来又回到了那里。但当初就是这一步盖掉它的（记在 `hid`），如今还在原处，重做本来就该再盖一次，不算。
 */
export function held(t, was, next) {
  const [before, after] = [replay(t, was), replay(t, next)];
  const back = next.filter(({ id }) => !was.some((one) => one.id === id)), mine = new Set(back.map(({ id }) => id));
  const hid = back.flatMap((edit) => edit.hid).map(({ part: { clip, time }, at }) => ({ clip, was: spanOf(time), on: spanFrom(at, long(spanOf(time))) }));
  const found = [];
  for (const [track, pieces] of before.lanes) {
    const still = heard(after.lanes.get(track), after.axis);
    for (const piece of heard(pieces, before.axis)) {
      const same = (one) => one.clip === piece.clip;
      const again = hid.filter((one) => same(one) && sub(one.on[0], one.was[0]) === sub(piece.on[0], piece.was[0]));
      const lost = without([piece], 'was', 'on', [...still.filter(same), ...again].map((one) => one.was));
      for (const one of lost) {
        // 动完以后它在哪、是谁弄没的：被盖掉的记在 gone 里，还在轨上却听不到的是落进了剪掉的时间。
        const ends = [
          ...after.gone.filter(same),
          ...after.lanes.get(track).filter(same).flatMap((left) => after.cuts.flatMap(({ by, span }) => narrow({ ...left, by }, 'on', 'was', span) ?? [])),
        ].flatMap((end) => narrow(end, 'was', 'on', one.was) ?? []);
        const others = ends.filter(({ by }) => !mine.has(by));
        const own = without([one], 'was', 'on', others.map((end) => end.was));
        found.push(...[...others, ...own].map(({ by, on }) => ({ by, track, at: on })));
      }
    }
  }
  if (found.length === 0) return null;
  // 同一步在同一条轨上占着的并成几段。
  const holders = Map.groupBy(found, ({ by, track }) => JSON.stringify([by, track]));
  return [...holders.values()].flatMap((list) => gather(list.map(({ at }) => at)).map((at) => ({ by: list[0].by, track: list[0].track, at })));
}
