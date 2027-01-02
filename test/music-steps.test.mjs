// 音乐按步撤销和重做，走真文件：各撤各的，会让别的内容听不到的不撤，写不进的不撤；撤干净了文件和原件逐字节一样。
import assert from 'node:assert/strict';
import { unlink } from 'node:fs/promises';
import { join } from 'node:path';
import { test } from 'node:test';
import { BufferError } from '../plugin/lib/errors.mjs';
import { musicFormat } from '../plugin/lib/formats/music.mjs';
import { index, read } from '../plugin/lib/music/read.mjs';
import { project as replayed } from '../plugin/lib/timeline/plan.mjs';
import { record } from '../plugin/lib/timeline/record.mjs';
import { audio, daw, lane, project, room, track, warps } from './fixtures/music/make.mjs';
import { at, band, desk, editsIn, lanesOf, PACK, planOf, SONG } from './support/music-env.mjs';

const here = room();
test.after(() => here.done());
/** 磁盘上的那份再认一遍，和重放的逐段一样。 */
async function asReplayed(bytes, documents) {
  const again = replayed(index((await read(here.put(bytes), 'dawproject')).documents), []), plan = planOf(documents);
  for (const [key, pieces] of plan.lanes) assert.deepEqual(again.lanes.get(key).map(({ now }) => now), pieces.map(({ now }) => now));
}
const now = (documents, key) => lanesOf(documents)[key].map(([, span]) => span);

test('剪、挪、音量各做一次再撤：文件写成要的样子，撤完和原件逐字节一样；重做又写成那份', async (t) => {
  const original = band();
  for (const step of [(p) => p.edit({ do: 'cut', time: [4, 8] }), (p) => p.edit({ do: 'move', time: [4, 8], to: 20, tracks: ['t0'] }), (p) => p.level('t0', { gain: 0.5 }), (p) => p.level('t1', { mute: true })]) {
    const e = await desk(t, original), me = e.person();
    await step(me);
    const made = await e.written();
    assert.ok(!made.equals(original));
    await asReplayed(made, await e.now());
    const { undone } = await me.undo();
    assert.deepEqual([undone.done, undone.skipped], [true, []]);
    assert.ok((await e.written()).equals(original), '撤完');
    assert.equal((await me.redo()).undone.done, true);
    assert.ok((await e.written()).equals(made), '重做');
    await e.close();
  }
});

test('人剪、助手剪、人撤：助手那刀还在原来那两拍；人改音量、助手改静音、人撤：静音还在', async (t) => {
  const e = await desk(t), me = e.person();
  await me.edit({ do: 'cut', time: [4, 8] });
  assert.equal((await e.agent([{ op: 'set', path: 'edits/hook', data: { cut: '#time[10b:12b]' } }])).written, true);
  assert.deepEqual((await e.now()).get('edits/hook').op, { cut: [[14, 16]] });
  assert.equal((await me.undo()).undone.done, true);
  assert.deepEqual(editsIn(await e.now()).map(({ id }) => id), ['hook']);
  assert.deepEqual(lanesOf(await e.now()).t0, [[[0, 14], [0, 14]], [[16, 40], [14, 38]]]);
  await asReplayed(await e.written(), await e.now());

  await me.level('t0', { gain: 0.5 });
  assert.equal((await e.agent([{ op: 'update', path: 'tracks/t0', patch: { mute: true }, ifMatch: await e.hash('tracks/t0') }])).written, true);
  await me.undo();
  const { gain, mute } = (await e.now()).get('tracks/t0');
  assert.deepEqual([gain, mute], [undefined, true]);
});

test('按钮上、版本列表里说得出是哪一步；另一页的步是另一条栈；关掉重开还是那几步', async (t) => {
  const e = await desk(t), me = e.person(), other = e.person('other');
  await me.edit({ do: 'cut', time: [4, 8] });
  await me.edit({ do: 'cut', time: [4, 6], tracks: ['t0'] });
  await me.edit({ do: 'move', time: [0, 2], to: 10 });
  await me.edit({ do: 'move', time: [0, 2], to: 20, tracks: ['t1'] });
  assert.deepEqual(await me.steps(), ['把「琴」第 0～2 拍挪到第 20 拍', null]);
  await e.restart();
  await e.open(SONG);
  const said = [];
  for (let k = 0; k < 4; k += 1) said.push((await me.undo()).undone.say);
  assert.deepEqual(said, ['把「琴」第 0～2 拍挪到第 20 拍', '把第 0～2 拍挪到第 10 拍', '剪掉「鼓」第 4～6 拍，那里空着', '剪掉第 4～8 拍，后面的往前合']);
  assert.deepEqual(await other.steps(), [null, null]);
  await me.level('t0', { gain: 0.5 });
  await e.person('st', 's3').level('t0', { mute: true });
  await e.person('st', 's4').level('t0', { gain: null, mute: null });
  const { versions } = await e.call('versions', { file: SONG });
  const text = JSON.stringify(versions);
  for (const words of ['「鼓」音量 0.5 倍', '「鼓」静音', '「鼓」音量退回原样、取消静音']) assert.ok(text.includes(words), `${words}：${text.slice(0, 600)}`);
});

// 反例甲：撤了会有东西听不到。
for (const [name, mine, theirs, held] of [
  ['挪走以后，空出来的地方别人放了东西', { do: 'move', time: [4, 8], to: 20, tracks: ['t0'] }, { move: '#tracks/t0[30b:34b]', before: '#time[4b]' }, { track: 't0', at: [4, 8] }],
  ['挪走以后，空出来的地方别人剪掉了', { do: 'move', time: [0, 4], to: 20, tracks: ['t0'] }, { cut: '#time[0b:4b]' }, { track: 't0', at: [0, 4] }],
]) {
  test(`撤不掉：${name}。说得出是哪一步占着哪几拍，文件不动；助手去掉自己先前那步走同一关`, async (t) => {
    const e = await desk(t), me = e.person();
    await me.edit(mine, 'mine');
    assert.equal((await e.agent([{ op: 'set', path: 'edits/filler', data: theirs }])).written, true);
    const before = await e.now();
    const { undone } = await e.untouched(() => me.undo());
    assert.equal(undone.done, false);
    const [one] = undone.skipped;
    assert.deepEqual([one.holder, one.by], ['edits/filler', 'agent']);
    assert.deepEqual(one.held.map(({ by, track, at: span }) => ({ by, track, at: span })), [{ by: 'edits/filler', ...held }]);
    assert.match(one.why, /「鼓」/);
    assert.doesNotMatch(one.why, /去掉.*就/, '不许诺');
    assert.deepEqual([...await e.now()], [...before]);

    // 助手去掉这一步也是同一关；占着的那步去掉以后就去得掉。
    const drop = async (id) => e.agent([{ op: 'delete', path: `edits/${id}`, ifMatch: await e.hash(`edits/${id}`) }]);
    await e.untouched(() => assert.rejects(drop('mine'), /「鼓」/));
    assert.equal((await drop('filler')).written, true);
    assert.equal((await drop('mine')).written, true);
    assert.ok((await e.written()).equals(band()));
  });
}

test('重做也过同一关：撤了以后老地方被别人占了，重做会盖掉它，不做', async (t) => {
  const e = await desk(t), me = e.person();
  await me.edit({ do: 'move', time: [4, 8], to: 20, tracks: ['t0'] }, 'mine');
  await me.undo();
  await e.agent([{ op: 'set', path: 'edits/theirs', data: { move: '#tracks/t0[30b:34b]', before: '#time[22b]' } }]);
  const { undone } = await e.untouched(() => me.redo());
  assert.equal(undone.done, false);
  assert.match(undone.skipped[0].why, /「鼓」/);
});

// 反例乙：散开了，没丢。照撤，说一句。
const ALSO = async (e) => (await e.call('versions', { file: SONG })).versions[0];
test('散开但没丢的照撤，说得出哪几拍现在分成了几处', async (t) => {
  const cases = [
    [[{ do: 'cut', time: [10, 12] }], { move: '#time[8b:14b]', before: '#time[28b]' }, [[8, 10], [24, 30]]],
    [[{ do: 'move', time: [10, 14], to: 34 }], { move: '#tracks/t0[0b:8b]', before: '#time[26b]' }, [[10, 14], [30, 34]]],
    [[{ do: 'move', time: [20, 24], to: 8 }], { move: '#time[30b:32b]', before: '#time[8b]' }, [[0, 8], [20, 22]]],
  ];
  for (const [[mine], theirs, spans] of cases) {
    const e = await desk(t), me = e.person();
    await me.edit(mine);
    assert.equal((await e.agent([{ op: 'set', path: 'edits/theirs', data: theirs }])).written, true);
    const lanes = now(await e.now(), 't0').reduce((sum, [a, b]) => sum + b - a, 0);
    assert.equal((await me.undo()).undone.done, true);
    assert.ok(now(await e.now(), 't0').reduce((sum, [a, b]) => sum + b - a, 0) >= lanes, '一拍没丢');
    const { also } = await ALSO(e);
    assert.equal(also?.length, 1, JSON.stringify(also));
    assert.ok(also[0].endsWith(`原来连着的，现在分成了 2 处：第 ${spans.map(([a, b]) => `${a}～${b}`).join('、')} 拍`), also[0]);
    await asReplayed(await e.written(), await e.now());
    await e.close();
  }
});

test('没散开的撤销不多话：剪一刀撤回来、两步不相干的', async (t) => {
  const e = await desk(t), me = e.person();
  for (const wish of [{ do: 'cut', time: [10, 12] }, { do: 'move', time: [20, 24], to: 8 }, { do: 'move', time: [4, 8], to: 20, tracks: ['t0'] }]) {
    await me.edit(wish);
    assert.equal((await ALSO(e)).also, undefined);
    await me.undo();
    assert.equal((await ALSO(e)).also, undefined, JSON.stringify(wish));
  }
  await me.edit({ do: 'cut', time: [10, 12] });
  await e.agent([{ op: 'set', path: 'edits/far', data: { cut: '#time[30b:32b]' } }]);
  await me.undo();
  assert.equal((await ALSO(e)).also, undefined);
});

test('撤掉以后剩下的写不进工程：不撤，说为什么', async (t) => {
  // 里面的编号本来就重了的片段，抄不成两份。
  const twice = '<Clips><Clip id="x" time="0" duration="4">' + warps(audio('audio/a.wav', 400, { rate: 8000 }), [[0, 0], [64, 32]]) + '</Clip><Clip id="x" time="4" duration="4">' + warps(audio('audio/a.wav', 400, { rate: 8000 }), [[0, 0], [64, 32]]) + '</Clip></Clips>';
  const e = await desk(t, daw(project({ tracks: track({ id: 't0', name: '鼓' }) + track({ id: 't1', name: '琴' }), lanes: lane('t0', at(0, 8, {}, twice)) + lane('t1', at(0, 8)) }), PACK)), me = e.person();
  await me.edit({ do: 'cut', time: [6, 8], tracks: ['t0'] });
  assert.equal((await e.agent([{ op: 'set', path: 'edits/rest', data: { cut: '#tracks/t0[2b:6b]' } }])).written, true);
  const { undone } = await e.untouched(() => me.undo());
  assert.equal(undone.done, false);
  assert.match(undone.skipped[0].why, /编号/);
});

test('自动化只动几条轨时留在原处，说一句', async (t) => {
  const points = '<Points><Target parameter="t0-vol"/><RealPoint time="0" value="1"/><RealPoint time="20" value="0.5"/></Points>';
  const e = await desk(t, band(40, { lanes: lane('t0', at(0, 40), points) + lane('t1', at(0, 40)) })), me = e.person();
  await me.edit({ do: 'cut', time: [4, 8], tracks: ['t0'] });
  assert.match((await ALSO(e)).also.join(), /「鼓」.*自动化.*原处/);
  await e.person('st', 's3').edit({ do: 'cut', time: [4, 8], tracks: ['t1'] });
  assert.equal((await ALSO(e)).also, undefined);
  await e.person('st', 's4').edit({ do: 'cut', time: [20, 22] });
  assert.equal((await ALSO(e)).also, undefined, '全部的轨一起动，自动化跟着走');
});

// 整批不做的。
test('曲线切不准、选段跨出末尾、音量有自动化管着、编号用过：整步不做，文件和版本都不动', async (t) => {
  const points = '<Points><Target parameter="t0-vol"/><RealPoint time="0" value="0" interpolation="贝塞尔"/><RealPoint time="20" value="1"/></Points>';
  const e = await desk(t, band(40, { lanes: lane('t0', at(0, 40), points) + lane('t1', at(0, 40)) }));
  const { src } = (await e.now()).get('timeline');
  const edit = (op, id = 'x', from = src) => ({ do: 'edit', edit: { src: from, id, op } });
  await e.untouched(async () => {
    for (const [body, code, what] of [
      [edit({ cut: [[4, 8]] }), 'invalid', /「鼓」的自动化里有一种曲线/],
      [edit({ cut: [[36, 44]] }), 'invalid', /0 到 40/],
      [edit({ cut: [[4, 8]] }, 'x', 'f'.repeat(64)), 'stale', /换过/],
      [{ do: 'level', track: 't0', set: { gain: 0.5 } }, 'invalid', /自动化管着/],
      [{ do: 'level', track: 't9', set: { mute: true } }, 'missing_document', /不在/],
      [{ do: '画' }, 'invalid', /不会做/],
    ]) {
      const { error } = await e.act('st', body);
      assert.equal(error?.code, code, JSON.stringify(error));
      assert.match(error.message, what);
    }
  });
});

test('原件丢了：不收，文件不动', async (t) => {
  const e = await desk(t), { src } = (await e.now()).get('timeline');
  await e.person().edit({ do: 'cut', time: [4, 8] }, 'a');
  await e.untouched(async () => {
    await unlink(e.matter.pathOf?.(e.id(SONG), src) ?? join(e.state, 'files', e.id(SONG), 'matter', src));
    const { error } = await e.act('st', { do: 'edit', edit: { src, id: 'b', op: { cut: [[20, 24]] } } });
    assert.equal(error?.code, 'missing_pieces', JSON.stringify(error));
  });
});

test('外面换了文件：没有可退的，文件不动；换回我们写过的那份，那几步还在', async (t) => {
  const e = await desk(t), me = e.person();
  await me.edit({ do: 'cut', time: [4, 8] }, 'mine');
  const ours = await e.written();
  await e.replace(SONG, band(40, { bpm: 90 }));
  assert.deepEqual(await me.steps(), [null, null]);
  assert.deepEqual(editsIn(await e.now()), []);
  const { undone } = await e.untouched(() => me.undo());
  assert.deepEqual([undone.done, undone.say], [false, null]);
  await e.replace(SONG, ours);
  assert.deepEqual(editsIn(await e.now()).map(({ id }) => id), ['mine']);
  assert.deepEqual(now(await e.now(), 't0'), [[0, 4], [4, 36]]);
});

test('整版恢复：回到剪之前和原件一字不差，再撤恢复又是剪过的；跨过外面换的文件也回得去', async (t) => {
  const original = band(), e = await desk(t, original), me = e.person();
  await me.edit({ do: 'cut', time: [4, 8] });
  const ours = await e.written();
  const restore = async (version) => (await e.ask('POST', `/files/${e.id(SONG)}/history/restore`, { session: 's1', stack: 'st', version, current: await e.version() })).json();
  assert.equal((await restore(1)).error, undefined);
  assert.ok((await e.written()).equals(original));
  assert.equal((await me.undo()).undone.done, true);
  assert.ok((await e.written()).equals(ours));
  await e.replace(SONG, band(40, { bpm: 90 }));
  assert.equal((await restore(2)).error, undefined);
  assert.ok((await e.written()).equals(ours));
});

test('写的时候原料一时读不到、读回来对不上：还会再试；这一步本来就写不进的不再试', async (t) => {
  const e = await desk(t);
  await e.person().edit({ do: 'cut', time: [4, 8] }, 'mine');
  const good = await e.now(), bad = new Map(good).set('edits/mine', { ...good.get('edits/mine'), op: { cut: [[20, 99]] } });
  const source = async () => here.put(band());
  const failed = (documents, from) => musicFormat.render(documents, { to: join(here.dir, 'out.part'), source: from }).then(() => assert.fail('写成了'), (error) => [error.code, error.final === true]);
  assert.deepEqual(await failed(good, async () => { throw new BufferError('bad_file', '原料不在了，或者坏了'); }), ['bad_file', false]);
  assert.deepEqual(await failed(bad, source), ['invalid', true]);
});

// 绕过 /act 的口子：/commit 原样写文档。
test('提交那个口子收不进假的：改认出来的那半、改已有的一步、写得不对的一步、照别的原件记的', async (t) => {
  const e = await desk(t);
  await e.person().edit({ do: 'cut', time: [4, 8] }, 'mine');
  const docs = await e.now(), mine = docs.get('edits/mine'), drums = docs.get('tracks/t0'), timeline = docs.get('timeline');
  let n = 0;
  const commit = async (writes) => (await e.ask('POST', `/files/${e.id(SONG)}/commit`, { session: 's1', basis: { kind: 'artifact', version: await e.version() }, operation: `00000000-0000-4000-8000-00000000000${(n += 1)}`, writes })).json();
  await e.untouched(async () => {
    for (const write of [
      { op: 'set', path: 'tracks/t0', data: { ...drums, name: '锣' } },
      { op: 'set', path: 'tracks/t0', data: { ...drums, clips: [{ ...drums.clips[0], at: [0, 20] }] } },
      { op: 'set', path: 'tracks/t0', data: { ...drums, gain: 9 } },
      { op: 'set', path: 'timeline', data: { ...timeline, length: 20 } },
      { op: 'delete', path: 'tracks/t1' },
      { op: 'set', path: 'edits/mine', data: { ...mine, op: { cut: [[4, 9]] } } },
      { op: 'set', path: 'edits/b', data: { ...mine, op: { cut: [[20, 24]] } } },
      { op: 'set', path: 'edits/b', data: { ...mine, id: 'b', op: { cut: [[20, 99]] } } },
      { op: 'set', path: 'edits/b', data: { ...mine, id: 'b', src: 'f'.repeat(64) } },
      { op: 'set', path: 'edits/b', data: { ...mine, id: 'b', hid: [{}] } },
      { op: 'set', path: 'edits/b', data: {} },
    ]) assert.equal((await commit([write])).error?.code, write.data?.src === 'f'.repeat(64) ? 'missing_pieces' : 'invalid', JSON.stringify(write).slice(0, 200));
  });
});

test('回执里多说的几句：剪的、撤的当场带着；重交、模块重启以后再交，说的还是那几句；没有话的不带', async (t) => {
  const moving = '<Points><Target parameter="t0-vol"/><RealPoint time="0" value="1" interpolation="linear"/><RealPoint time="8" value="0.5"/></Points>';
  const automated = daw(project({ tracks: track({ id: 't0', name: '鼓' }) + track({ id: 't1', name: '琴' }), lanes: lane('t0', at(0, 40), moving) + lane('t1', at(0, 40)) }), PACK);
  const e = await desk(t, automated), { src } = (await e.now()).get('timeline');
  const edit = (id, now) => ({ do: 'edit', edit: { src, id, op: recordOp(now) } });
  let docs = await e.now();
  const recordOp = (now) => record(planOf(docs), now, 'x', editsIn(docs)).op;
  const send = async (writeId, body) => (await e.ask('POST', `/files/${e.id(SONG)}/act`, { session: 's1', writeId, stack: 'st', src, ...body })).json();
  const cut = edit('one', { do: 'cut', time: [4, 8], tracks: ['t0'] });
  const first = await send('w1', cut);
  assert.deepEqual([first.error, first.also], [undefined, ['「鼓」有自动化，留在原处，没跟着内容走']]);
  assert.deepEqual((await send('w1', cut)).also, first.also, '回执丢了再交');
  docs = await e.now();
  assert.equal((await send('w2', edit('two', { do: 'cut', time: [20, 22] }))).also, undefined, '没有话的不带');
  await e.restart();
  const again = await send('w1', cut);
  assert.deepEqual([again.recorded, again.also], [true, first.also], '重启以后再交');
});

test('撤完原来连着的分成了几处：撤的那张回执上就说，重启以后重交也说', async (t) => {
  const e = await desk(t), me = e.person();
  await me.edit({ do: 'cut', time: [10, 12] });
  await e.person('other', 's2').edit({ do: 'move', time: [8, 14], to: 28, tracks: ['t0'] });
  const { src } = (await e.now()).get('timeline'), undo = async () => (await e.ask('POST', `/files/${e.id(SONG)}/act`, { session: 's1', writeId: 'u1', stack: 'st', src, do: 'undo' })).json();
  const { undone, also } = await undo();
  assert.equal(undone.done, true, JSON.stringify(undone));
  assert.match(also.join(), /原来连着的，现在分成了 \d 处/);
  await e.restart();
  assert.deepEqual((await undo()).also, also);
});
