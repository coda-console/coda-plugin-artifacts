// 换了原件，哪段对哪段：交给公共时间线的凭据（Edge，样子见 timeline/README.md）。给不出凭据的，位置一律是说不准。不引 node:。
// 现在只有单条录音有：圈的是第几秒到第几秒，录音换了一份、长短一样，那几秒就还是那几秒。工程换了一份，一条都不给。
import { sub } from '../timeline/q.mjs';

/** 总长差不到这么多秒算一样长：转一道码，头尾会多出、少掉几十毫秒。 */
const SLACK = 0.1;

/** 单条录音的那一个片段；工程不算，哪怕它正好也只有一段按秒的录音：录音自己就是原件的，只有单条录音。 */
function recordingOf({ src, unit, length, tracks, clips }) {
  const [clip] = clips;
  return unit === 's' && tracks.length === 1 && clips.length === 1 && clip.media === src && clip.at[0] === 0 && clip.at[1] === length ? clip : null;
}

/** 两份原件的编排（`T`）→ 凭据。 */
export function evidence(was, now) {
  const [from, to] = [recordingOf(was), recordingOf(now)];
  if (!from || !to || Math.abs(sub(was.length, now.length)) >= SLACK) return [];
  // 中间一秒都不挪，差的那一点全摊在最末一小截上：头对头、尾对尾，圈到末尾的也留得住。
  const knee = sub(Math.min(was.length, now.length), SLACK);
  const points = [[0, 0], ...(knee > 0 ? [[knee, knee]] : []), [was.length, now.length]];
  const edge = (old, next, more) => ({
    from: { ...old, time: { start: 0, end: was.length } }, to: { ...next, time: { start: 0, end: now.length } }, points, why: '单条录音，长短一样', sure: 'likely', ...more,
  });
  return [edge({}, {}), edge({ track: from.track }, { track: to.track }), edge({ track: from.track, clip: from.key }, { track: to.track, clip: to.key }, { changed: ['media'] })];
}
