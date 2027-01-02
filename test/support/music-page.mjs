// 音乐面板的页面这一半的台子：真的模块和缓冲层、真的 .dawproject、真的 tracks 和 proposals 能力、真的面板和走带；
// 只有声音设备、钟和页面的外框是假的。一秒 8000 帧，一拍半秒。
import assert from 'node:assert/strict';
import { nodeSpawn } from '../../plugin/lib/node-spawn.mjs';
import { connectMusic } from '../../plugin/view/host/formats/music.mjs';
import { createLink } from '../../plugin/view/host/link.mjs';
import { SERVICE } from '../../plugin/view/host/service.mjs';
import { createUnsent } from '../../plugin/view/host/unsent.mjs';
import { createTransport } from '../../vendor/open-artifacts/packages/music-editor/src/transport.ts';
import { audio, clip, daw, lane, project, track, wav } from '../fixtures/music/make.mjs';
import { countedDials } from './dials-counted.mjs';
import { editorSource } from './editor.mjs';
import { desk, SONG } from './music-env.mjs';
import { random } from './random.mjs';
import { soundDesk } from './sound-desk.mjs';

const load = editorSource(countedDials()), { createPanels } = await load('music-editor/src/panels'), { ProposalPanel } = await load('editor-kit/src/proposals');
/** 开着的那块面板本身：把手上问不到「那一下算完了没有」。 */
let live = null;
const { start } = ProposalPanel.prototype;
ProposalPanel.prototype.start = function (...given) { live = this; return start.apply(this, given); };
export const RATE = 8000, BEAT = RATE / 2, SECONDS = 40, LONG = SECONDS * 2;
function noise(seed) {
  const bytes = wav({ frames: RATE * SECONDS, rate: RATE }), next = random(seed), at = bytes.length - RATE * SECONDS * 2;
  for (let n = 0; n < RATE * SECONDS; n += 1) bytes.writeInt16LE(next.int(20_000) - 10_000 || 1, at + n * 2);
  return bytes;
}
const A = noise(1), B = noise(2);
const sampleOf = (bytes, n) => bytes.readInt16LE(bytes.length - RATE * SECONDS * 2 + n * 2) / 32_768;
/** 鼓、琴各一条录音放到底；`points` 是鼓那条轨上的自动化。 */
export const tune = (points = '') => daw(project({
  tracks: track({ id: 't0', name: '鼓' }) + track({ id: 't1', name: '琴' }),
  lanes: lane('t0', clip({ time: 0, duration: LONG }, audio('a.wav', SECONDS, { rate: RATE })), points) + lane('t1', clip({ time: 0, duration: LONG }, audio('b.wav', SECONDS, { rate: RATE }))),
}), { 'a.wav': A, 'b.wav': B });
const TUNE = tune();

export const choice = (...options) => ({ id: 'pick', kind: 'choice', label: '怎么剪', options: options.map(([value, label]) => ({ value, label })), value: options[0][0] });
export const THREE = {
  title: '三种剪法',
  controls: [choice(['now', '原样'], ['cut', '剪掉'], ['move', '挪到最后'], ['soft', '鼓小一半'])],
  compute: `({ pick }, artifact, { 剪, 挪, 音量 }) => ({ now: [], cut: 剪('${SONG}@1#time[8b:16b]'), move: 挪('${SONG}@1#time[8b:16b]', 'end'), soft: 音量('tracks/t0', 0.5) })[pick]`,
};
export const SLIDE = {
  title: '剪几拍',
  controls: [{ id: 'many', kind: 'slider', label: '剪几拍', min: 0, max: 12, step: 1, value: 0 }],
  compute: `({ many }, artifact, kit) => (many > 0 ? kit.剪(\`${SONG}@1#time[4b:\${4 + many}b]\`) : [])`,
};

/** 开一页，打开助手给的那块面板。`hold(路径)` 回答一个许诺：那一次请求等它。 */
export async function open(t, { given = THREE, before = async () => {}, hold = () => null, from, bytes = TUNE, spawn = nodeSpawn } = {}) {
  const e = await desk(t, bytes), id = e.id(SONG);
  await before(e);
  const { proposal, thread } = await e.call('propose', { file: SONG, at: `${SONG}@${await e.version()}#tracks/t0`, say: '你听听', ...given }, 's2');
  const real = globalThis.fetch, asked = [], said = [], idle = { run: null }, out = new Set(), d = soundDesk(RATE), unsent = createUnsent({ coda: () => null });
  globalThis.fetch = async (input, { method = 'GET', body } = {}) => {
    const path = String(input).slice(SERVICE.length);
    asked.push(path.replace(`files/files/${id}/`, ''));
    await hold(asked.at(-1));
    const going = e.ask(method, `/${path.replace(/^files\//, '')}`, body === undefined ? undefined : JSON.parse(body));
    out.add(going);
    return going.finally(() => out.delete(going));
  };
  t.after(() => { globalThis.fetch = real; });
  unsent.opened(id, 's1');
  const page = await connectMusic(
    { id, path: SONG, session: 's1', link: createLink(), comments: { capability: { list: async () => [], onChange: () => () => {} } }, history: { capability: {} }, reportAs: () => () => {} },
    { tracks: { unsent, shown: { now: () => true, onChange: () => () => {} }, rest: (_, run) => { idle.run = run; return () => { if (idle.run === run) idle.run = null; }; } }, proposals: { spawn } },
  );
  t.after(() => { page.proposals.close(); page.tracks.close(); });
  const tracks = page.tracks.capability, take = (event) => { page.tracks.take(event); page.proposals.take(event); };
  tracks.onChange((event) => event.said && said.push(event.said));
  const wait = async (ok, what = '等不到') => { for (let n = 0; n < 2000; n += 1) { const got = ok(); if (got) return got; await new Promise((done) => setTimeout(done, 5)); } assert.fail(typeof what === 'function' ? what() : what); };
  take({ type: 'snapshot', ...(await e.buffer.snapshot(id)) });
  t.after(await e.buffer.connect(id, { since: null, epoch: null }, { send: (event) => ['change', 'proposals'].includes(event.type) && take(event), end() {} }));
  const sheets = { given: 0 }; // 走带换过几张谱
  tracks.player((options) => {
    const one = createTransport({ ...options, timing: d.timing, context: () => d.context, hush: () => ({ start() {}, rest() {}, stop() {} }) });
    return { ...one, set: (...sheet) => { sheets.given += 1; return one.set(...sheet); } };
  });
  await wait(() => page.proposals.capability.list().length > 0);
  const started = [], panels = createPanels({ host: page.proposals.capability, tracks, start: (one) => { started.push(one); if (from !== undefined) tracks.play(from); return true; } });
  t.after(() => panels.stop());
  let panel = panels.open(proposal, () => {});
  const state = () => panel.state(), lanes = () => [...tracks.laid().plan.lanes.values()].map((list) => list.map(({ was, now }) => [was, now]));
  const steps = async () => (await (await e.ask('GET', `/files/${id}/steps?stack=${page.tracks.stack}`)).json());
  /** 声音是真的去模块取的：假的钟走一小步，就等在路上的都到手。 */
  const pass = async (ms) => {
    for (let gone = 0; gone < ms; gone += 50) {
      await d.pass(50);
      for (let n = 0; n < 3; n += 1) do await new Promise((done) => setImmediate(done)); while (out.size > 0);
    }
  };
  return {
    ...d, pass, e, page, tracks, panels, state, lanes, wait, said, asked, idle, sheets, started, thread, proposal, steps,
    get panel() { return panel; },
    /** 在路上的请求、正算着的一下，有几个。 */
    get going() { return out.size + (live?.running ? 1 : 0); },
    reopen() { panel = panels.open(proposal, () => {}); },
    /** 点一个方案，等它画出来。 */
    async pick(value, control = 'pick') {
      panel.set(control, value);
      await wait(() => live?.proposal.id === proposal);
      while (live.running) await live.running;
      assert.equal(state().inputs[control], value);
    },
    async adopt() {
      panel.adopt();
      await wait(() => !state().busy, () => JSON.stringify(state()));
    },
    /** 声音时钟 [from, to) 里两条轨收到的，是不是录音的第 `at(c)` 帧。 */
    off(from, to, at) {
      const rows = [...d.out.values()];
      for (const [n, bytes] of [[0, A], [1, B]]) for (let c = from; c < to; c += 1) if ((rows[n][c] ?? 0) !== sampleOf(bytes, at(c))) return `轨 ${n}，第 ${c} 帧，该是录音的第 ${at(c)} 帧，听见的是 ${rows[n][c]}`;
      return null;
    },
    stops: (from) => d.log.slice(from).filter(([what]) => what === 'stop').length,
  };
}
