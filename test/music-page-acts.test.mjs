// 页面那一头（view/host/capabilities/tracks.mjs）接上「人做一步、模块照做」，对着真的模块和真的工程：先画再交，收不得的退回去说清楚。
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { connectTracks } from '../plugin/view/host/capabilities/tracks.mjs';
import { createLink } from '../plugin/view/host/link.mjs';
import { ServiceError } from '../plugin/view/host/service.mjs';
import { createUnsent } from '../plugin/view/host/unsent.mjs';
import { audio, daw, lane, project, track, wav, warps } from './fixtures/music/make.mjs';
import { at, band, desk, PACK, SONG } from './support/music-env.mjs';

/** 开一页。`line.cut` 为真时连不上：模块收没收到都答不出；`lost` 是收到了、回音丢了。 */
async function open(t, e, file = SONG) {
  const id = e.id(file), unsent = createUnsent({ coda: () => null }), sent = [], said = [], line = { cut: false, lost: false };
  unsent.opened(id, 's1');
  const gone = () => Object.assign(new ServiceError('unavailable', '连不上'), { unknown: true });
  const tracks = connectTracks({
    id, session: 's1', link: createLink(), report: () => {}, unsent, timing: { retryMs: [1], conflictMs: 1 }, shown: { now: () => true, onChange: () => () => {} },
    async call(path, body) {
      if (line.cut) throw gone();
      const answer = await (await e.ask(body === undefined ? 'GET' : 'POST', `/${path.replace(/^files\//, '')}`, body)).json();
      if (path.endsWith('/act')) {
        sent.push(structuredClone(body));
        if (line.lost) throw gone();
      }
      if (answer.error) throw Object.assign(new ServiceError(answer.error.code, answer.error.message), { said: true });
      return answer;
    },
    bytes: async () => new Uint8Array(0),
  });
  t.after(() => tracks.close());
  const page = tracks.capability;
  page.onChange((event) => event?.said && said.push(event.said));
  tracks.take({ type: 'connection', connected: true });
  const snapshot = async () => tracks.take({ type: 'snapshot', ...(await e.buffer.snapshot(id)) });
  await snapshot();
  t.after(await e.buffer.connect(id, { since: null, epoch: null }, { send: (event) => event.type === 'change' && tracks.take(event), end() {} }));
  const lanes = () => Object.fromEntries([...page.plan().lanes].map(([key, list]) => [key, list.map(({ now }) => now)]));
  return { page, sent, said, line, snapshot, lanes, until: async (ok) => { for (let n = 0; n < 400 && !ok(); n += 1) await new Promise((done) => setTimeout(done, 5)); assert.ok(ok(), '等不到'); } };
}
const WHOLE = { t0: [[0, 40]], t1: [[0, 40]] };

test('剪几条轨留空、剪全部轨往前合：画面当场就是做完的样子，模块收下、写进文件；撤回原样', async (t) => {
  const original = band(), e = await desk(t, original), { page, lanes, sent } = await open(t, e);
  const going = page.act({ do: 'cut', time: [4, 8], tracks: ['t0'] });
  assert.deepEqual(lanes(), { t0: [[0, 4], [8, 40]], t1: [[0, 40]] }, '还没等回音');
  assert.ok((await going).done);
  await page.act({ do: 'cut', time: [0, 4] });
  assert.deepEqual([lanes(), page.plan().length], [{ t0: [[4, 36]], t1: [[0, 36]] }, 36]);
  assert.deepEqual(await e.now(), new Map(page.documents()), '页面画的就是模块记的');
  assert.ok(!(await e.written()).equals(original));
  for (const say of ['剪掉第 0～4 拍', '剪掉「鼓」第 4～8 拍']) {
    const { turned, say: of } = await page.undo();
    assert.deepEqual([turned, of.startsWith(say)], [true, true], of);
  }
  assert.deepEqual(lanes(), WHOLE);
  assert.ok((await e.written()).equals(original));
  assert.equal(sent.length, 4);
  assert.equal(page.steps().undo, null);
  assert.ok((await page.redo()).turned);
});

test('挪回原处不成一步：什么都不交；挪到别处盖住的、放不下的照 act 和 record 答', async (t) => {
  const e = await desk(t, band()), { page, lanes, sent } = await open(t, e);
  assert.deepEqual([page.can({ do: 'move', time: [4, 8], tracks: ['t0'], to: 4 }), await page.act({ do: 'move', time: [4, 8], to: 4 })], [null, null]);
  assert.match((await page.act({ do: 'move', time: [4, 8], tracks: ['t0'], to: 38 })).why, /放不下/);
  assert.deepEqual([sent, lanes()], [[], WHOLE]);
  await page.act({ do: 'move', time: [4, 8], tracks: ['t0'], to: 20 });
  assert.deepEqual(lanes().t0, [[0, 4], [8, 20], [20, 24], [24, 40]]);
});

test('音量、静音：几条轨一起静音是一步；拨回原件的样子就不记；有自动化管着的事先就问得出为什么', async (t) => {
  const bytes = daw(project({
    tracks: track({ id: 't0', name: '鼓', volume: 0.8 }) + track({ id: 't1', name: '琴' }) + track({ id: 't2', name: '弦' }),
    lanes: lane('t0', at(0, 40)) + lane('t1', at(0, 40)) + lane('t2', at(0, 40), '<Points><Target parameter="t2-vol"/><RealPoint time="0" value="1"/><RealPoint time="8" value="0.5"/></Points>'),
  }), PACK);
  const e = await desk(t, bytes), { page, sent } = await open(t, e), track1 = (key) => page.documents().get(`tracks/${key}`);
  await page.act({ do: 'level', tracks: ['t0', 't1'], set: { mute: true } });
  assert.deepEqual([track1('t0').mute, track1('t1').mute, sent.length], [true, true, 1]);
  assert.equal((await page.undo()).say, '「鼓」静音；「琴」静音');
  assert.deepEqual([track1('t0').mute, track1('t1').mute, page.steps().undo], [undefined, undefined, null]);
  assert.match(page.can({ do: 'level', tracks: ['t2'], set: { gain: 0.5 } }).why, /「弦」的音量有自动化管着/);
  assert.deepEqual(page.can({ do: 'level', tracks: ['t0'], set: { gain: 0.5 } }), {});
  assert.equal(page.can({ do: 'level', tracks: ['t0'], set: { gain: null } }), null, '本来就是原件的样子');
  assert.equal(sent.length, 2);
});

test('音量说的是原来的几倍：几条轨一起拨，各照各的原样；拨回一倍就不记；说得出是原来的百分之几', async (t) => {
  const bytes = daw(project({
    tracks: track({ id: 't0', name: '鼓', volume: 0.8 }) + track({ id: 't1', name: '琴', volume: 0.5 }) + track({ id: 't2', name: '弦', volume: 0 }) + track({ id: 't3', name: '笛' }),
    lanes: ['t0', 't1', 't2', 't3'].map((id) => lane(id, at(0, 40))).join(''),
  }), PACK);
  const e = await desk(t, bytes), { page, sent } = await open(t, e), gains = () => ['t0', 't1', 't2', 't3'].map((key) => page.documents().get(`tracks/${key}`).gain);
  const to = (times, tracks = ['t0', 't1']) => page.act({ do: 'level', tracks, set: { times } });
  assert.ok((await to(0.6)).done);
  assert.deepEqual(gains(), [0.48, 0.3, undefined, undefined]);
  assert.equal(await to(0.6), null, '又拨到同一处：什么都不交');
  assert.equal((await page.undo()).say, '「鼓」音量 0.48 倍，原来的 60%；「琴」音量 0.3 倍，原来的 60%');
  await to(1.3);
  assert.deepEqual(gains().slice(0, 2), [1.04, 0.65]);
  await to(1);
  assert.deepEqual(gains().slice(0, 2), [undefined, undefined]);
  await to(0.5, ['t2', 't3']);
  assert.deepEqual(gains().slice(2), [0.5, 0.5], '原来就是零的，照一倍算，不然拨不动');
  assert.equal((await page.undo()).say, '「弦」音量 0.5 倍；「笛」音量 0.5 倍');
  assert.match((await to(-1)).why, /音量是/);
  assert.match((await page.act({ do: 'level', tracks: ['t0'], set: { gain: 1, times: 1 } })).why, /只写一样/);
  assert.equal(sent.length, 6);
});

test('断网做三步再接上：次序不变，只交一次；回音丢了的重交也只算一步', async (t) => {
  const e = await desk(t, band()), { page, lanes, line, until } = await open(t, e), before = await e.version();
  line.cut = true;
  const going = [page.act({ do: 'cut', time: [4, 8], tracks: ['t0'] }), page.act({ do: 'move', time: [20, 24], to: 0 }), page.act({ do: 'level', tracks: ['t1'], set: { gain: 0.5 } })];
  const drawn = lanes();
  assert.deepEqual(drawn.t0, [[0, 4], [4, 8], [12, 24], [24, 40]]);
  await new Promise((done) => setTimeout(done, 30));
  assert.equal(await e.version(), before);
  Object.assign(line, { cut: false, lost: true });
  await until(() => page.version() > before);
  line.lost = false;
  assert.ok((await Promise.all(going)).every(({ done }) => done));
  assert.deepEqual([lanes(), await e.version()], [drawn, before + 3]);
  assert.deepEqual([...(await e.now()).keys()].filter((path) => path.startsWith('edits/')).length, 2);
});

test('写不进文件的：画出来的退回去，说模块那一句；后面照常', async (t) => {
  const curved = '<Points><Target parameter="t0-vol"/><RealPoint time="0" value="1" interpolation="wavy"/><RealPoint time="30" value="0.5"/></Points>';
  const e = await desk(t, daw(project({ tracks: track({ id: 't0', name: '鼓' }) + track({ id: 't1', name: '琴' }), lanes: lane('t0', at(0, 40), curved) + lane('t1', at(0, 40)) }), PACK));
  const { page, lanes } = await open(t, e), going = page.act({ do: 'cut', time: [4, 8] });
  assert.equal(page.plan().length, 36, '先画');
  const { done, why } = await going;
  assert.deepEqual([done, lanes()], [null, WHOLE]);
  assert.match(why, /写不进工程文件.*「鼓」/);
  assert.ok((await page.act({ do: 'cut', time: [4, 8], tracks: ['t1'] })).done);
});

test('老地方被助手占住：撤不成，画面不动，说清哪一步占着哪几拍、现在在哪；钮不灰，再按退的是更早的一步', async (t) => {
  const e = await desk(t, band()), { page, lanes, until } = await open(t, e);
  await page.act({ do: 'level', tracks: ['t1'], set: { mute: true } });
  await page.act({ do: 'move', time: [4, 8], tracks: ['t0'], to: 20 });
  await e.agent([{ op: 'set', path: 'edits/theirs', data: { move: '#tracks/t0[30b:34b]', before: '#time[4b]' } }]);
  await until(() => page.documents().has('edits/theirs'));
  const held = lanes(), { turned, why, at: where } = await page.undo();
  assert.deepEqual([turned, lanes()], [false, held]);
  assert.match(why, /「鼓」原来的第 4～8 拍后来放了别的/);
  assert.match(why, /占着的那一步：把「鼓」第 30～34 拍挪到第 4 拍/);
  assert.deepEqual(where, [{ track: 't0', now: [4, 8] }]);
  assert.ok(page.steps().undo, '还能再按');
  assert.equal((await page.undo()).say, '「琴」静音');
});

test('单条录音：不能改，交什么都不送，说得出为什么', async (t) => {
  const e = await desk(t, wav({ frames: 8000, rate: 8000 }), '一条.wav'), { page, sent } = await open(t, e, '一条.wav');
  const ask = { do: 'cut', time: [0, 0.5] };
  assert.equal(page.readOnly().message, '单条录音只听只说，不改');
  assert.deepEqual([page.can(ask), await page.act(ask), sent], [{ why: page.readOnly().message }, { done: null, why: page.readOnly().message }, []]);
});

test('外面刚换了原件：照旧的那份做的不算，说清楚，画的是新的', async (t) => {
  const e = await desk(t, band()), { page, line } = await open(t, e);
  line.cut = true;
  const going = page.act({ do: 'cut', time: [4, 8] });
  await e.replace(SONG, band(24));
  assert.equal(page.plan().length, 24, '事件先到：画的是新的');
  line.cut = false;
  const { done, why } = await going;
  assert.deepEqual([done, page.plan().length], [null, 24]);
  assert.match(why, /在外面换过/);
});
