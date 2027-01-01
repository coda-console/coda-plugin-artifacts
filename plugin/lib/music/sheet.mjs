// 编排 → 放音的谱：每条轨从第几帧到第几帧，放哪段录音的哪里。走带（页面的 transport.ts）只认它，不认识编排、改动、文件。不引 node:。
//
// 帧只在原件的时间上取整一次：原件第 x 刻是第 F(x) 帧，剪掉、挪动都是整帧地搬。所以剪口两边不多一帧不少一帧，
// 几条轨一起剪、一起挪以后还是对得一帧不差，前面剪了一刀、后面没动的，放的还是原来那些帧。
import { materialOf } from '../timeline/plan.mjs';
import { clockOf, lay, narrow, spanFrom, long } from '../timeline/q.mjs';

/** 走带开在哪个采样率：录音里用得最多的那个，一样多取高的；都不知道就 44,100。模块照它转，页面照它放，问的是同一个函数。 */
export function rateOf(media = {}) {
  const count = new Map();
  for (const { rate } of Object.values(media)) if (Number.isInteger(rate) && rate >= 8000 && rate <= 96_000) count.set(rate, (count.get(rate) ?? 0) + 1);
  return [...count].sort((a, b) => b[1] - a[1] || b[0] - a[0])[0]?.[0] ?? 44_100;
}

/** 秒 → 帧。正好落在半帧上的，差一点点浮点也归同一边。 */
const frames = (seconds, rate) => Math.floor(seconds * rate + 0.5 + 1e-6);

/** 这个片段为什么放不出来，放得出回 null。 */
function mute(clip) {
  if (clip.media === undefined) return '这一段没有录音（音符、乐器要在音乐软件里先转成录音）';
  if (clip.stretch !== undefined) return '拉伸过的录音，这一版还放不出来';
  return null;
}

/**
 * 每条轨现在多响（线性）：自己的乘上外面每一层编组的、母线的；静音的是 0。`solo` 里有轨时只听它们，点了编组就是听整组。
 * 改的 `gain`、`mute` 盖过原件的 `level`、`muted`。
 */
export function levelsOf(documents, solo = []) {
  const order = documents.get('timeline')?.order ?? [], of = new Map(order.map((key) => [key, documents.get(`tracks/${key}`)]));
  const own = (one) => ((one.mute ?? one.muted ?? false) ? 0 : one.gain ?? one.level ?? 1), only = new Set(solo);
  const out = new Map();
  for (const [key, track] of of) {
    const chain = [];
    for (let at = key; of.has(at) && !chain.includes(at); at = of.get(at).up) chain.push(at);
    const master = order.filter((other) => of.get(other).kind === 'master' && !chain.includes(other));
    const heard = only.size === 0 || track.kind === 'master' || chain.some((one) => only.has(one));
    out.set(key, heard ? [...chain, ...master].reduce((level, one) => level * own(of.get(one)), 1) : 0);
  }
  return out;
}

/**
 * `t`：原件里的编排，`plan`：现在的编排（timeline/plan.mjs），`rate`：走带的采样率，`why(片段)`：这一段另外放不出来的原因（录音丢了、解不开）。回：
 * - lanes：[{ key, track, pieces: [{ start, end, media, from }] }]，start、end 是现在的第几帧（含起不含止），from 是录音里的第几帧。
 *   一行里不叠，照先后；同一条轨上叠着的分成几行，一起响。停用的片段（level 为 0）不在里头；
 * - lacks：放不出来的 [{ track, clip, span, say }]，span 是现在的时间；
 * - length：一共多少帧；frameAt(现在的一刻)、timeAt(帧)；
 * - then(帧) → 原件时间的第几帧，now(原件时间的第几帧) → { at, lost? }：剪掉了的落在它后面头一处，标 lost。
 */
export function sheetOf(t, plan, rate, why = () => null) {
  const clock = clockOf(t.unit, t.tempo), at = (x) => frames(clock.seconds(x), rate);
  let length = 0;
  const axis = lay(plan.length > 0 ? plan.toThen([0, plan.length]) : [], 'on', 'now').map((one) => {
    const [from, to] = one.on.map(at), start = length;
    length += to - from;
    return { ...one, from, to, start };
  });
  const clips = new Map(t.clips.map((clip) => [clip.key, clip])), material = new Map();
  const lanes = [], lacks = [];
  for (const [track, pieces] of plan.lanes) {
    const rows = [];
    for (const { clip: key, pass, was, now } of pieces) {
      const clip = clips.get(key), say = mute(clip) ?? why(clip);
      if (clip.level === 0) continue;
      if (say) {
        lacks.push({ track, clip: key, span: now, say });
        continue;
      }
      if (!material.has(key)) material.set(key, materialOf(t, clip));
      for (const seg of axis) {
        const there = narrow(seg, 'now', 'on', now);
        if (!there) continue;
        const [on, end] = there.on.map(at), here = spanFrom(was[0], long([now[0], there.now[0]]) || 0)[1];
        // 录音和时间差几帧：整截只算这一次。
        const off = frames(material.get(key).media(here, pass) - clock.seconds(there.on[0]), rate);
        if (on === end) continue;
        const piece = { start: seg.start + on - seg.from, end: seg.start + end - seg.from, media: clip.media, from: on + off };
        const row = rows.find((one) => one.at(-1).end <= piece.start), last = row?.at(-1);
        if (last && last.end === piece.start && last.media === piece.media && last.from - last.start === piece.from - piece.start) last.end = piece.end;
        else if (row) row.push(piece);
        else rows.push([piece]);
      }
    }
    lanes.push(...rows.map((row, n) => ({ key: n === 0 ? track : `${track}#${n + 1}`, track, pieces: row })));
  }
  const inSpan = (key, x) => axis.find((seg) => seg[key] <= x && x < seg[key] + seg.to - seg.from);
  return {
    rate, length, lanes, lacks,
    frameAt(x) {
      const seg = axis.find(({ now }) => now[0] <= x && x < now[1]);
      return seg ? seg.start + at(spanFrom(seg.on[0], x - seg.now[0])[1]) - seg.from : x < 0 ? 0 : length;
    },
    timeAt(frame) {
      const seg = inSpan('start', frame);
      if (!seg) return frame < 0 ? 0 : plan.length;
      const on = clock.axis((frame - seg.start + seg.from) / rate);
      return spanFrom(seg.now[0], Math.max(0, Math.min(on, seg.on[1]) - seg.on[0]))[1];
    },
    then(frame) {
      const seg = inSpan('start', frame);
      return seg ? frame - seg.start + seg.from : null;
    },
    now(then) {
      const seg = inSpan('from', then);
      if (seg) return { at: seg.start + then - seg.from };
      const next = axis.filter(({ from }) => from > then).sort((a, b) => a.from - b.from)[0];
      return { at: next ? next.start : length, lost: true };
    },
  };
}
