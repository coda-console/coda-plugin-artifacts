// 两版音乐差在哪：哪段对哪段只有 timeline/pair.mjs 的 `pair` 答，时间线上标的、助手读到的、切过去停在哪都从这一份里取。不引 node:。
import { differences, timeEdges } from '../timeline/differ.mjs';
import { joined, onJoined, pair } from '../timeline/pair.mjs';
import { project } from '../timeline/plan.mjs';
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
 * - spots：没了、多了、挪了的几处（timeline/differ.mjs 的 differences）；
 * - levels：音量、静音变了的轨 [{ track, name, was, now }]，was、now 是 { times（原来的几倍）, mute }；
 * - unsure：有对不上的（换过原件），spots 不全；
 * - carry(旧版的一刻) → 新版的哪一刻；那一刻没有了、说不准是 null。
 */
export function compared(was, now) {
  const links = pair(was.plan, now.plan, was.t.src === now.t.src ? [] : evidence(was.t, now.t)), rows = joined(timeEdges(links), was.plan, now.plan);
  return {
    spots: differences(links),
    unsure: links.some(({ sure }) => sure === 'guess'),
    levels: now.t.tracks.flatMap(({ key, name }) => {
      const [old, one] = [was, now].map(({ docs }) => docs.get(`tracks/${key}`));
      if (!old || was.t.src !== now.t.src) return [];
      const [a, b] = [old, one].map((track) => ({ ...heard(track), times: timesOf(track) }));
      const row = ({ times, mute }) => ({ times, mute });
      return a.gain === b.gain && a.mute === b.mute ? [] : [{ track: key, name, was: row(a), now: row(b) }];
    }),
    carry: (at) => onJoined(rows, 'was', 'now', at)?.x ?? null,
  };
}

const WHAT = { gone: '没了', more: '多了' }, NAMED = 3;
const percent = (times) => `${Math.round(times * 100)}%`;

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
    levels: levels.map(({ track, name, was: a, now: b }) => ({
      track,
      say: `「${name}」${[a.times === b.times ? '' : `音量从原来的 ${percent(a.times)} 变成 ${percent(b.times)}`, a.mute === b.mute ? '' : b.mute ? '静音了' : '不静音了'].filter(Boolean).join('，')}`,
    })),
    ...(unsure ? { unsure: '文件换过，有对不上的地方，没说的不等于没变' } : {}),
  };
}
