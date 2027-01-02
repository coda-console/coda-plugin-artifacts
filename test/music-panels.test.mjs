// 音乐面板的页面这一半：看效果、轮着听、采纳、再调。真的模块和缓冲层、真的 .dawproject、真的 tracks 和 proposals 能力、真的面板和走带；
// 只有声音设备、钟和页面的外框是假的。一秒 8000 帧，一拍半秒。
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { test } from 'node:test';
import { nodeSpawn } from '../plugin/lib/node-spawn.mjs';
import { connectMusic } from '../plugin/view/host/formats/music.mjs';
import { createLink } from '../plugin/view/host/link.mjs';
import { SERVICE } from '../plugin/view/host/service.mjs';
import { createUnsent } from '../plugin/view/host/unsent.mjs';
import { createTransport } from '../vendor/open-artifacts/packages/music-editor/src/transport.ts';
import { audio, clip, daw, lane, project, track, wav } from './fixtures/music/make.mjs';
import { countedDials, dialsSeen } from './support/dials-counted.mjs';
import { editorSource } from './support/editor.mjs';
import { desk, SONG } from './support/music-env.mjs';
import { random } from './support/random.mjs';
import { soundDesk } from './support/sound-desk.mjs';

const load = editorSource(countedDials()), { createPanels } = await load('music-editor/src/panels'), { ProposalPanel } = await load('editor-kit/src/proposals');
/** 开着的那块面板本身：把手上问不到「那一下算完了没有」。 */
let live = null;
const { start } = ProposalPanel.prototype;
ProposalPanel.prototype.start = function (...given) { live = this; return start.apply(this, given); };
const RATE = 8000, BEAT = RATE / 2, SECONDS = 40, LONG = SECONDS * 2;
function noise(seed) {
  const bytes = wav({ frames: RATE * SECONDS, rate: RATE }), next = random(seed), at = bytes.length - RATE * SECONDS * 2;
  for (let n = 0; n < RATE * SECONDS; n += 1) bytes.writeInt16LE(next.int(20_000) - 10_000 || 1, at + n * 2);
  return bytes;
}
const A = noise(1), B = noise(2);
const sampleOf = (bytes, n) => bytes.readInt16LE(bytes.length - RATE * SECONDS * 2 + n * 2) / 32_768;
/** 鼓、琴各一条录音放到底；`points` 是鼓那条轨上的自动化。 */
const tune = (points = '') => daw(project({
  tracks: track({ id: 't0', name: '鼓' }) + track({ id: 't1', name: '琴' }),
  lanes: lane('t0', clip({ time: 0, duration: LONG }, audio('a.wav', SECONDS, { rate: RATE })), points) + lane('t1', clip({ time: 0, duration: LONG }, audio('b.wav', SECONDS, { rate: RATE }))),
}), { 'a.wav': A, 'b.wav': B });
const TUNE = tune();

const choice = (...options) => ({ id: 'pick', kind: 'choice', label: '怎么剪', options: options.map(([value, label]) => ({ value, label })), value: options[0][0] });
const THREE = {
  title: '三种剪法',
  controls: [choice(['now', '原样'], ['cut', '剪掉'], ['move', '挪到最后'], ['soft', '鼓小一半'])],
  compute: `({ pick }, artifact, { 剪, 挪, 音量 }) => ({ now: [], cut: 剪('${SONG}@1#time[8b:16b]'), move: 挪('${SONG}@1#time[8b:16b]', 'end'), soft: 音量('tracks/t0', 0.5) })[pick]`,
};
const SLIDE = {
  title: '剪几拍',
  controls: [{ id: 'many', kind: 'slider', label: '剪几拍', min: 0, max: 12, step: 1, value: 0 }],
  compute: `({ many }, artifact, kit) => (many > 0 ? kit.剪(\`${SONG}@1#time[4b:\${4 + many}b]\`) : [])`,
};

/** 开一页，打开助手给的那块面板。`hold(路径)` 回答一个许诺：那一次请求等它。 */
async function open(t, { given = THREE, before = async () => {}, hold = () => null, from, bytes = TUNE } = {}) {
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
    { tracks: { unsent, shown: { now: () => true, onChange: () => () => {} }, rest: (_, run) => { idle.run = run; return () => { if (idle.run === run) idle.run = null; }; } }, proposals: { spawn: nodeSpawn } },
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
  const panel = panels.open(proposal, () => {});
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
    ...d, pass, e, page, tracks, panels, panel, state, lanes, wait, said, asked, idle, sheets, started, thread, proposal, steps,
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
const WHOLE = [[0, LONG], [0, LONG]], CUT = [[[0, 8], [0, 8]], [[16, 80], [8, 72]]], MOVED = [[[0, 8], [0, 8]], [[16, 80], [8, 72]], [[8, 16], [72, 80]]];

test('打开、拨、采纳、还原走的都是公用那一份面板，没有另一份', async (t) => {
  dialsSeen.length = 0;
  const r = await open(t);
  await r.pick('cut');
  r.panel.reset();
  assert.deepEqual([r.state().inputs, r.tracks.laid().documents === r.tracks.documents()], [{ pick: 'now' }, true]);
  await r.pick('move');
  await r.adopt();
  assert.deepEqual(r.state().adopted, { pick: 'move' });
  assert.deepEqual(dialsSeen, ['接上', '打开', '拨', '还原', '拨', '采纳']);
});

test('三个方案轮着听：停在原处接着放，不从头，接着放的和那一份编排逐点一样；没采纳，文件字节、版本号、撤销账都不变', async (t) => {
  const r = await open(t), bytes = await r.e.written(), ops = () => readFile(join(r.e.state, 'files', r.e.id(SONG), 'ops.jsonl'));
  const log = await ops(), steps = await r.steps();
  r.tracks.play(24);
  await r.pass(1000);
  const zero = Math.round(r.tracks.state().at * BEAT) - r.frame(), { length } = r.log;
  await r.e.untouched(async () => {
    for (const [value, less, lanes] of [['cut', 8, CUT], ['move', 8, MOVED], ['soft', 0, [WHOLE]], ['cut', 8, CUT], ['now', 0, [WHOLE]]]) {
      const was = r.tracks.state().at + (r.tracks.laid().plan.toNow([[24, 25]])[0][0] === 16 ? 8 : 0);
      await r.pick(value);
      assert.deepEqual([r.lanes()[0], r.tracks.state().playing], [lanes, true], value);
      assert.ok(Math.abs(r.tracks.state().at - (was - less)) < 1e-6, `${value}：${r.tracks.state().at}，该是 ${was - less}`);
      await r.pass(500);
    }
  });
  assert.equal(r.off(Math.max(0, 24 * BEAT - zero), r.frame(), (c) => c + zero), null);
  assert.deepEqual([r.stops(length), r.said, r.started], [0, [], []]);
  assert.ok((await r.e.written()).equals(bytes));
  assert.ok((await ops()).equals(log));
  assert.deepEqual([await r.steps(), r.asked.filter((path) => /^(act|write|commit)/.test(path))], [steps, []]);
  // 换过去以后走到那一份自己的剪口。
  await r.pick('cut');
  r.tracks.seek(7);
  await r.pass(1500);
  const k = Math.round(r.tracks.state().at * BEAT) - r.frame();
  assert.equal(r.off(r.frame() - RATE / 2, r.frame(), (c) => (c + k < 8 * BEAT ? c + k : c + k + 8 * BEAT)), null);
});

test('没在放时点一个方案：从它说的那一段前面放起；放着的时候点、拖滑杆都不另起', async (t) => {
  const r = await open(t);
  await r.pick('cut');
  assert.deepEqual(r.started, [r.thread]);
  r.tracks.play(30);
  await r.pass(300);
  await r.pick('move');
  assert.equal(r.started.length, 1);
});

test('没在放时点一个方案，起的那一处正好是它剪掉的：从接口接着放，不停住，也不说停在哪；放着的时候换过去才停', async (t) => {
  const r = await open(t, { from: 12 });
  await r.pick('cut');
  await r.pass(300);
  assert.equal(r.tracks.state().playing, true);
  assert.ok(r.tracks.state().at > 8 && r.tracks.state().at < 9.5, String(r.tracks.state().at));
  assert.deepEqual(r.said, []);
  await r.pick('now');
  r.tracks.seek(12);
  await r.pass(300);
  await r.pick('cut');
  assert.deepEqual([r.tracks.state().playing, r.tracks.state().at, r.said.length], [false, 8, 1]);
});

test('替人起了播，那个方案却收不了：下一回放着换过去，正听着的那一刻没有了照样停住、说一句', async (t) => {
  const compute = `({ pick }, a, { 剪 }) => pick === 'move' ? [剪('${SONG}@1#time[90b:91b]')] : pick === 'cut' ? 剪('${SONG}@1#time[8b:16b]') : []`;
  const r = await open(t, { from: 12, given: { ...THREE, compute } });
  await r.pick('move');
  assert.ok(r.state().problem);
  await r.pass(300);
  assert.equal(r.tracks.state().playing, true);
  await r.pick('cut');
  assert.deepEqual([r.tracks.state().playing, r.tracks.state().at, r.said.length], [false, 8, 1]);
});

test('拖滑杆：画面当场跟，走带一下都没动；松手才换，停在原处接着放', async (t) => {
  const r = await open(t, { given: SLIDE });
  await r.pick(1, 'many');
  r.tracks.play(30);
  await r.pass(1000);
  const { length } = r.log, zero = Math.round(r.tracks.state().at * BEAT) - r.frame(), { at } = r.tracks.state(), sheets = r.sheets.given;
  r.panel.hold(true);
  for (let many = 2; many <= 9; many += 1) {
    await r.pick(many, 'many');
    await r.wait(() => r.tracks.laid().plan.length === LONG - many);
    assert.deepEqual([r.tracks.state().at, r.tracks.state().playing], [at - many + 1, true]);
  }
  assert.deepEqual([r.sheets.given, r.log.length], [sheets, length], '走带没有重新起，谱也没换');
  r.panel.hold(false);
  assert.equal(r.sheets.given, sheets + 1);
  assert.equal(r.idle.run, null, '松手就换，不再等');
  await r.pass(700);
  assert.equal(r.stops(length), 0);
  assert.equal(r.off(Math.max(0, 30 * BEAT - zero), r.frame(), (c) => c + zero + BEAT), null, '从头到尾是同一截声音');
  assert.deepEqual(r.said, []);
});

test('面板开着时助手剪了前面两拍：画的还是原来那几拍，采纳也落在那里', async (t) => {
  const r = await open(t);
  await r.pick('cut');
  await r.e.agent([{ op: 'set', path: 'edits/front', data: { cut: '#time[0b:2b]' } }]);
  await r.wait(() => r.state().news !== null);
  assert.deepEqual([r.state().news, r.lanes()[0]], ['工程变了，效果已按现在的重算', [[[2, 8], [0, 6]], [[16, 80], [6, 70]]]]);
  await r.adopt();
  assert.deepEqual([r.state().problem, r.state().adopted], [null, { pick: 'cut' }]);
  assert.deepEqual(r.lanes()[0], [[[2, 8], [0, 6]], [[16, 80], [6, 70]]]);
  assert.ok(r.tracks.laid().documents === r.tracks.documents(), '盖着的收掉了');
  await r.e.written();
});

test('点了「采纳」、还没交出去时助手剪了前面两拍：做的还是同一回事，不叫人再看一眼，照样落在原来那几拍', async (t) => {
  const r = await open(t);
  await r.pick('cut');
  // 点下去以后、交出去以前：依据问两回，头一回正好赶上助手写进来。
  const { capability } = r.page.proposals, { basis } = capability;
  let once = true;
  capability.basis = async () => {
    if (once) {
      once = false;
      await r.e.agent([{ op: 'set', path: 'edits/front', data: { cut: '#time[0b:2b]' } }]);
    }
    return basis();
  };
  await r.adopt();
  assert.deepEqual([r.state().news, r.state().problem, r.state().adopted], [null, null, { pick: 'cut' }]);
  assert.deepEqual(r.lanes()[0], [[[2, 8], [0, 6]], [[16, 80], [6, 70]]]);
});

test('点了「采纳」、还没交出去时要剪的那几拍里别人已经动过：不写，说再听一遍', async (t) => {
  const r = await open(t);
  await r.pick('cut');
  const { capability } = r.page.proposals, { basis } = capability;
  let once = true;
  capability.basis = async () => {
    if (once) {
      once = false;
      await r.e.agent([{ op: 'set', path: 'edits/mid', data: { cut: '#time[10b:12b]' } }]);
    }
    return basis();
  };
  await r.adopt();
  assert.deepEqual([r.state().news, r.state().adopted, await r.e.version()], ['工程刚变了，效果已经重算，再听一遍', null, 2]);
});

test('采纳是一步，撤一次文件一个字节不差；重做回来。采纳过再调，从去掉上次那几步起，不叠', async (t) => {
  for (const value of ['cut', 'move', 'soft']) await t.test(value, async (t) => {
    const r = await open(t, { before: (e) => e.person('st2', 's3').level('t1', { gain: 0.8 }) }), before = await r.e.written(), version = await r.e.version();
    for (const one of ['cut', 'move', 'soft', value]) await r.pick(one);
    const seen = r.lanes();
    await r.adopt();
    assert.deepEqual([r.state().problem, r.lanes(), await r.e.version()], [null, seen, version + 1]);
    assert.ok(!(await r.e.written()).equals(before));
    await r.wait(() => r.tracks.steps().undo !== null);
    assert.equal(r.tracks.steps().undo.say, '采纳了「三种剪法」');
    assert.equal((await r.tracks.undo()).turned, true);
    assert.ok((await r.e.written()).equals(before), '撤一次，一个字节不差');
    assert.equal((await r.tracks.redo()).turned, true);
    await r.wait(() => r.state().adopted !== null && !r.state().revoked);
    const other = value === 'move' ? 'cut' : 'move';
    await r.pick(other);
    assert.deepEqual(r.lanes()[0], other === 'cut' ? CUT : MOVED, '从去掉上次的起');
    await r.adopt();
    assert.deepEqual(r.lanes()[0], other === 'cut' ? CUT : MOVED);
    assert.equal(r.tracks.documents().get('tracks/t0').gain, undefined);
  });
});

test('有一步收不了：话里说得出是第几步、哪一段、为什么；一样都不画，采纳什么都没写', async (t) => {
  const given = { ...THREE, compute: `({ pick }, a, { 剪, 挪 }) => pick === 'now' ? [] : [剪('${SONG}@1#time[36b:38b]'), 挪('${SONG}@1#tracks/t0[20b:22b]', '${SONG}@1#time[4b]')]` };
  const r = await open(t, { given });
  await r.e.agent([{ op: 'set', path: 'edits/front', data: { cut: '#time[4b:6b]' } }]);
  await r.wait(() => r.tracks.plan().length === LONG - 2);
  await r.pick('cut');
  assert.match(r.state().problem, /第 2 步（把「鼓」第 20～22 拍挪到第 4 拍）：要挪到的那几拍刚被剪掉了/);
  assert.deepEqual([r.state().ready, r.tracks.laid().documents === r.tracks.documents()], [false, true]);
  await r.e.untouched(async () => {
    r.panel.adopt();
    await r.pass(100);
  });
  assert.equal(r.asked.filter((path) => path.startsWith('commit')).length, 0);
});

test('版本号和后半截分开写、拼起来的地址，照样取得到那一版', async (t) => {
  for (const code of [`const 曲 = '${SONG}@1'; return { now: [], cut: 剪(曲 + '#time[8b:16b]') }[pick];`, `const v = a.docs ? 1 : 1; return { now: [], cut: 剪(\`${SONG}@\${v}#time[8b:16b]\`) }[pick];`]) await t.test(code, async (t) => {
    const r = await open(t, { given: { ...THREE, compute: `({ pick }, a, { 剪 }) => { ${code} }` } });
    await r.pick('cut');
    assert.deepEqual([r.state().problem, r.lanes()], [null, [CUT, CUT]]);
  });
});

test('采纳时工程文件收不了：面板上说为什么，不是一句通用的；文件、版本都没动', async (t) => {
  const r = await open(t, { bytes: tune('<Points><Target parameter="t0-vol"/><RealPoint time="0" value="1" interpolation="wavy"/><RealPoint time="30" value="0.5"/></Points>') });
  await r.pick('cut');
  assert.deepEqual([r.state().problem, r.state().ready], [null, true]);
  await r.e.untouched(r.adopt);
  assert.match(r.state().problem, /^没能采纳：这一步写不进工程文件，没做：「鼓」/);
  assert.equal(r.state().adopted, null);
});

test('方案照的那几版没取到：不算、也不当成算错报给模块，说正在重试；取到了接着算，点过的还在', async (t) => {
  let down = true;
  const r = await open(t, { hold: (path) => { if (down && path === 'history/1') throw new TypeError('Failed to fetch'); } });
  r.panel.set('pick', 'cut');
  await r.wait(() => r.state().problem !== null);
  assert.equal(r.state().problem, '方案照的那一版还没读到，正在重试');
  assert.ok(r.tracks.laid().documents === r.tracks.documents());
  down = false;
  await r.wait(() => r.state().ready);
  assert.deepEqual([r.lanes()[0], r.state().problem, r.asked.filter((path) => path.endsWith('/trouble'))], [CUT, null, []]);
});

test('关掉面板：盖着的收掉，放着的接着放；换过的取值留着，再打开还是它', async (t) => {
  const r = await open(t);
  await r.pick('cut');
  r.tracks.play(30);
  await r.pass(300);
  const { at } = r.tracks.state();
  r.panel.close();
  assert.deepEqual([r.tracks.laid().documents === r.tracks.documents(), r.tracks.state().playing, r.tracks.state().at], [true, true, at + 8]);
  const again = r.panels.open(r.proposal, () => {});
  await r.wait(() => r.tracks.laid().plan.length === LONG - 8);
  assert.deepEqual(again.state().inputs, { pick: 'cut' });
});
