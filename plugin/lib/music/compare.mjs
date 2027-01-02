// 两版音乐差在哪：哪段对哪段只有 timeline/pair.mjs 的 `pair` 答，时间线上标的、助手读到的、切过去停在哪都从这一份里取。不引 node:。
import { differences, timeEdges } from '../timeline/differ.mjs';
import { joined, onJoined, pair } from '../timeline/pair.mjs';
import { project } from '../timeline/plan.mjs';
import { gather, narrow } from '../timeline/q.mjs';
import { index } from './documents.mjs';
import { timesOf } from './edit.mjs';
import { newGrid } from './grid.mjs';
import { evidence } from './match.mjs';

/** 一版：{ docs, t, plan }。 */
export const versionOf = (docs) => {
  const t = index(docs);
  return { docs, t, plan: project(t, [...docs].flatMap(([path, edit]) => (path.startsWith('edits/') ? [edit] : []))) };
};

/** 一条轨现在多响、静没静音：改过的盖过原件的。 */
const heard = ({ gain, level, mute, muted }) => ({ gain: gain ?? level ?? 1, mute: mute ?? muted ?? false });

/**
 * `was`、`now` 各是一版（{@link versionOf}）→
 * - spots：没了、多了、挪了的几处（timeline/differ.mjs 的 differences）。没了的多一项 left：它待过的那段时间在新版里是哪几截；
 *   那段时间也没了，就是合上的那一处，头尾同一刻（照旧版往后数，头一处还在的）；
 * - levels：音量、静音变了的轨 [{ track, name, was, now, what }]，was、now 是 { times（原来的几倍）, mute }；what 是变了哪几样（'gain'、'mute'），
 *   照的是增益本身：times 舍过位，两版一样不等于没变。说哪一样变了只照 what；
 * - unsure：有对不上的（换过原件），spots 不全；
 * - carry(旧版的一刻) → 新版的哪一刻；那一刻没有了、说不准是 null。
 */
export function compared(was, now) {
  const links = pair(was.plan, now.plan, was.t.src === now.t.src ? [] : evidence(was.t, now.t)), rows = joined(timeEdges(links), was.plan, now.plan);
  const both = rows.filter((row) => row.was && row.now);
  const left = (span) => {
    const stays = gather(both.flatMap((row) => { const one = narrow(row, 'was', 'now', span); return one ? [one.now] : []; }));
    if (stays.length > 0) return stays;
    const after = both.filter((row) => row.was[0] >= span[1]).sort((a, b) => a.was[0] - b.was[0])[0], at = after ? after.now[0] : now.plan.length;
    return [[at, at]];
  };
  return {
    spots: differences(links).map((spot) => (spot.kind === 'gone' ? { ...spot, left: left(spot.was) } : spot)),
    unsure: links.some(({ sure }) => sure === 'guess'),
    levels: now.t.tracks.flatMap(({ key, name }) => {
      const [old, one] = [was, now].map(({ docs }) => docs.get(`tracks/${key}`));
      if (!old || was.t.src !== now.t.src) return [];
      const [a, b] = [old, one].map((track) => ({ ...heard(track), times: timesOf(track) }));
      const row = ({ times, mute }) => ({ times, mute });
      const what = [a.gain !== b.gain && 'gain', a.mute !== b.mute && 'mute'].filter(Boolean);
      return what.length === 0 ? [] : [{ track: key, name, was: row(a), now: row(b), what }];
    }),
    carry: (at) => onJoined(rows, 'was', 'now', at)?.x ?? null,
  };
}

/**
 * 从 `was` 换到 `now` 接着听，原来在 `at` 这一刻：{ at } 是换过去的哪一刻；没有对应的另带 `lost`，{ at, lost } 是停在哪、怎么说。
 * 剪掉了的停在合上的那一处；说不准的停在原来那个刻度，不借邻近的。`gone`：没有了怎么说（「现在剪掉了」），由换的人给。
 */
export function crossing(was, now, gone) {
  const { spots, carry } = compared(was, now);
  const words = (at) => {
    const grid = newGrid(now.docs.get('timeline'), now.plan);
    if (at >= now.plan.length) return '停在末尾';
    return !grid.beaten ? `停在 ${grid.clock(at)}` : `停在第 ${grid.bar(at)} 小节${grid.cell(at, 'bar')[0] === at ? '' : `第 ${grid.beatIn(at)} 拍`}`;
  };
  return (at) => {
    if (at >= was.plan.length) return { at: now.plan.length };
    const there = carry(at);
    if (there !== null) return { at: there };
    const spot = spots.find(({ kind, tracks, was: span }) => kind === 'gone' && !tracks && span[0] <= at && at < span[1]);
    if (!spot) return { at: Math.min(at, now.plan.length), lost: `音乐换过，说不准这一处在哪了，${words(at)}` };
    const [[stop]] = spot.left;
    return { at: stop, lost: `${newGrid(was.docs.get('timeline'), was.plan).span(spot.was)}${gone}，${words(stop)}` };
  };
}

const WHAT = { gone: '没了', more: '多了' }, NAMED = 3;
const percent = (times) => `${Math.round(times * 100)}%`;
const volume = (from, to) => (from === to ? '音量差不到 1%' : `音量从原来的 ${from} 变成 ${to}`);

/** 说给助手的：{ changes, levels }，一处一句，照听见的小节说；`at` 里的拍（秒）是各自那一版的现在，写地址用它。 */
export function comparedSaid(was, now) {
  const { spots, levels, unsure } = compared(was, now);
  const [old, next] = [was, now].map(({ docs, plan }) => newGrid(docs.get('timeline'), plan)), names = new Map([...was.t.tracks, ...now.t.tracks].map(({ key, name }) => [key, name]));
  const who = (tracks) => (!tracks ? (was.t.tracks.length > 1 ? '全部轨' : '') : `${tracks.slice(0, NAMED).map((key) => `「${names.get(key)}」`).join('')}${tracks.length > NAMED ? `等 ${tracks.length} 条轨` : ''}`);
  return {
    changes: spots.map(({ kind, tracks, was: from, now: to }) => ({
      say: `${who(tracks)}${kind === 'moved' ? `${old.span(from)}挪到${next.span(to)}` : `${kind === 'gone' ? old.span(from) : next.span(to)}${WHAT[kind]}`}`,
      ...(tracks ? { tracks } : {}), ...(from ? { was: from } : {}), ...(to ? { now: to } : {}),
    })),
    levels: levels.map(({ track, name, was: a, now: b, what }) => ({
      track,
      say: `「${name}」${what.map((one) => (one === 'gain' ? volume(percent(a.times), percent(b.times)) : b.mute ? '静音了' : '不静音了')).join('，')}`,
    })),
    ...(unsure ? { unsure: '文件换过，有对不上的地方，没说的不等于没变' } : {}),
  };
}
