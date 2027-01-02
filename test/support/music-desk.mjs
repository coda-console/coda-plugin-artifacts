// 音乐页面的单测和走查共用的：拼一份编排，和宿主交给编辑器的那几个函数（view/host/formats/music.mjs 的 code 同一份）。
import { musicCode } from '../../plugin/view/host/formats/music.mjs';
import { project } from '../../plugin/lib/timeline/plan.mjs';
import { timelinePlaces } from '../../plugin/lib/formats/music-places.mjs';
import { newScore } from '../../vendor/open-artifacts/packages/music-editor/src/score.ts';

export const code = await musicCode();

/** `single`：一条录音当一首歌的（模块认得出：录音就是这份文件自己）。`tracks`：{ 键: [[起, 止, { loop, media, … }], …] }。片段的键是 `<轨>-<第几个>`。 */
export function piece({ length, unit = 'b', tempo = unit === 'b' ? [[0, 120, 'hold']] : [], meter = [[0, 4, 4]], tracks, edits = [], marks = [], single = false }) {
  const order = Object.keys(tracks), documents = new Map([['timeline', { src: 'a'.repeat(64), by: 1, unit, length, tempo, meter, marks, media: { m1: { in: single ? 'self' : 'zip' } }, order }]]);
  for (const key of order) {
    const clips = tracks[key].map(([from, to, more = {}], n) => ({ key: `${key}-${n + 1}`, at: [from, to], media: 'm1', in: 0, out: to - from, name: `${key} ${n + 1}`, ...more }));
    documents.set(`tracks/${key}`, { name: key, kind: 'audio', up: null, level: 1, clips });
  }
  const plan = project(code.index(documents), edits);
  for (const edit of edits) documents.set(`edits/${edit.id}`, edit);
  return { documents, plan, score: newScore(code, documents, plan) };
}
/** 这一处的地址，没有就是 null。 */
export function addressOf({ documents }, place) {
  const { path, blocks = [] } = timelinePlaces.tell(place, documents);
  return path ? `${path.join('/')}${blocks.map((block) => `[${block}]`).join('')}` : null;
}
