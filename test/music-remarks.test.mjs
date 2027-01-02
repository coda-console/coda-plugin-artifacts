// 音乐页面上说一句话，从圈着的一处走到模块的批注账：页面的批注那一路（music-editor 的 remarks.ts、picked.ts、places.ts）、
// 宿主的换算（text-comments.mjs）、模块的路由和账都是真的。
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { musicFormat } from '../plugin/lib/formats/music.mjs';
import { project } from '../plugin/lib/timeline/plan.mjs';
import { placedComments } from '../plugin/view/host/capabilities/text-comments.mjs';
import { musicAnchors } from '../plugin/view/host/formats/music.mjs';
import { wav } from './fixtures/music/make.mjs';
import { editorSource } from './support/editor.mjs';
import { code } from './support/music-desk.mjs';
import { env } from './support/three-d-env.mjs';

const memory = new Map();
globalThis.localStorage ??= { getItem: (key) => memory.get(key) ?? null, setItem: (key, value) => void memory.set(key, value), removeItem: (key) => void memory.delete(key) };
const load = editorSource({
  'editor-kit/src/ask/react': ['ask', 'cover', 'shelf'].map((file) => `export * from '@openartifactsai/editor-kit/ask/${file}';`).join(''),
  'editor-kit/src/collab/restore-points': 'export const createRestorePoints = () => ({ reset() {}, useItems: () => [] }), useRestoreItems = () => [], forgetRestorePoints = () => {};',
});
const { createRemarks } = await load('music-editor/src/remarks');
const { newPicked } = await load('music-editor/src/picked');
const { anchorOf, newPlaces } = await load('music-editor/src/places');
const { newScore } = await load('music-editor/src/score');

const SONG = '歌.wav', MOST = code.most, LOOP = [2, 6];
let scopes = 0;
/** 打开着一条 20 秒的录音，循环着一段、只听着这一条轨。 */
async function opened(t) {
  const e = await env(t, { [SONG]: wav({ frames: 44100 * 20 }) }, { format: musicFormat });
  await e.open(SONG);
  const documents = await e.documents(SONG), plan = project(code.index(documents), []), score = newScore(code, documents, plan);
  const said = [], picked = newPicked(() => {}), places = newPlaces(code, () => ({ plan, score }));
  const comments = placedComments({
    list: async () => [], onChange: () => () => {},
    async create({ look: _, ...input }) {
      const response = await e.ask('POST', `/files/${e.id(SONG)}/comments/create`, { session: 's1', ...input }), answer = await response.json();
      if (response.status !== 200) throw new Error(answer.error?.message ?? JSON.stringify(answer));
      return answer.thread;
    },
  }, musicAnchors);
  const remarks = createRemarks({
    scope: `music-${(scopes += 1)}`, places, caps: { comments, agent: null, links: null }, alone: () => true, hand: picked.hand,
    hearing: () => code.hearing(plan, { loop: LOOP, solo: ['t1'] }), goTo() {}, recall() {}, opened() {}, notify: (text) => said.push(text),
  });
  t.after(() => remarks.stop());
  await new Promise((done) => setImmediate(done));
  return {
    e, plan, picked, places, remarks, said,
    /** 圈着这一处，开卡片，说一句：回答账里存下的那一处，没发出去是 null。 */
    async say(place) {
      picked.hand.write([{ id: `p${scopes}`, anchor: anchorOf(place) }]);
      assert.equal(remarks.comments.picks.say(), true);
      const { open } = remarks.comments.store.getState();
      const sent = await remarks.comments.create(open.anchor, '这里闷', { draft: open.id });
      const { threads } = await e.comments.list(e.id(SONG));
      return sent ? threads.at(-1).location : null;
    },
  };
}
/** 圈了很多小段的一处，写成 JSON 正好 `size` 个字。 */
function wide(src, size) {
  const parts = [];
  const place = () => ({ src, parts }), long = () => JSON.stringify(place()).length;
  for (let n = 0; long() < size - 140; n += 1) parts.push({ time: { start: n / 4, end: n / 4 + 0.125 }, track: 't1', clip: 't1-1' });
  // 剩下的几个字拿小数位补：末几段的止各多写几位。
  for (let n = parts.length - 1; long() < size; n -= 1) {
    const { time } = parts[n], whole = String(time.end), room = Math.min(size - long(), 6 - (whole.split('.')[1] ?? '').length);
    if (room > 0) time.end = Number(`${whole}${whole.includes('.') ? '' : '.'}${'1'.repeat(room)}`);
  }
  assert.equal(long(), size);
  return place();
}
const spot = ({ hear: _, words: __, ...place }) => place;

test('圈得很多、位置刚好不到上限：话发得出去，位置一字不少，听法、叫法放不下就不带', async (t) => {
  for (const size of [MOST, MOST - 1, MOST - 40]) {
    const w = await opened(t), place = wide(w.plan.src, size);
    const stored = await w.say(place);
    assert.deepEqual(w.said, [], `${size} 字：没有被拒`);
    assert.ok(stored, `${size} 字：发出去了`);
    assert.equal(JSON.stringify(spot(stored)), JSON.stringify(place), `${size} 字：位置一字不少`);
    assert.ok(JSON.stringify(stored).length <= MOST);
  }
});

test('放得下的照旧都带着；只放得下叫法的，听法先去掉', async (t) => {
  const w = await opened(t), { src } = w.plan, place = { src, parts: [{ time: { start: 3, end: 5.5 }, track: 't1', clip: 't1-1' }] };
  const stored = await w.say(place);
  assert.deepEqual([spot(stored), stored.words, stored.hear], [place, '3–5.5 秒', code.hearing(w.plan, { loop: LOOP, solo: ['t1'] })]);
  const tight = await opened(t), wider = wide(src, MOST - 60), kept = await tight.say(wider);
  assert.deepEqual([tight.said, spot(kept), kept.hear], [[], wider, undefined]);
  assert.match(kept.words, /^0–.* 秒等 \d+ 段$/);
});

test('交给助手的附注：单条录音收不了面板，回报那一行不提面板', async (t) => {
  const w = await opened(t), id = w.e.id(SONG);
  await w.say({ src: w.plan.src, parts: [{ time: { start: 3, end: 5.5 }, track: 't1', clip: 't1-1' }] });
  const { threads: [thread] } = await w.e.comments.list(id);
  await w.e.comments.send(id, thread.id, { session: 's1', to: 's1' });
  const note = (await w.e.call('threads', { file: SONG, thread: `${thread.id}#1` })).thread.messages[0].pluginNote;
  assert.match(note, /\n- 做完用 coda-artifacts_artifact_reply 回报：file 填 歌\.wav，/);
  assert.doesNotMatch(note.split('\n').find((line) => line.startsWith('- 做完用')), /面板/);
});
