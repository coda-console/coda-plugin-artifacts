// 助手改音乐这一头：地址换成一步，写错了怎么说，回执说什么，读得到哪几步。和人走同一条路，写回、撤销在 music-steps.test.mjs。
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { musicFormat } from '../plugin/lib/formats/music.mjs';
import { at, band, desk, lanesOf, SONG } from './support/music-env.mjs';
import { lane, track } from './fixtures/music/make.mjs';

const set = (id, data) => ({ op: 'set', path: `edits/${id}`, data });
/** 鼓、琴现在放着原件上的哪几段。 */
const was = (documents) => Object.values(lanesOf(documents)).map((list) => list.map(([span]) => span));
const refuses = (e, write, message, code = 'invalid') => e.untouched(() => assert.rejects(e.agent([].concat(write)), (error) => {
  assert.match(error.message, message);
  assert.equal(error.code, code, error.message);
  return true;
}));

test('地址说了算：整段时间一起剪、往前合；点了轨或片段的只动那几条，空在那里；写满了全部轨的就是整段时间；挪到一刻、挪到最后', async (t) => {
  const cases = [
    [{ cut: '#time[4b:8b]' }, [[[0, 4], [8, 40]], [[0, 4], [8, 40]]], '剪掉第 4～8 拍，后面的往前合'],
    [{ cut: '#tracks/t0[4b:8b]' }, [[[0, 4], [8, 40]], [[0, 40]]], '剪掉「鼓」第 4～8 拍，那里空着'],
    [{ cut: '#clips/t0-1[2s:4s]' }, [[[0, 4], [8, 40]], [[0, 40]]], '剪掉「鼓」第 4～8 拍，那里空着'],
    [{ cut: '#tracks/t0+t1[4b:8b]' }, [[[0, 4], [8, 40]], [[0, 4], [8, 40]]], '剪掉第 4～8 拍，后面的往前合'],
    [{ move: '#time[4b:8b]', before: '#time[20b]' }, [[[0, 4], [8, 20], [4, 8], [20, 40]], [[0, 4], [8, 20], [4, 8], [20, 40]]], '把第 4～8 拍挪到第 20 拍'],
    [{ move: '#time[4b:8b]', before: 'end' }, [[[0, 4], [8, 40], [4, 8]], [[0, 4], [8, 40], [4, 8]]], '把第 4～8 拍挪到最后'],
    [{ move: '#tracks/t1[4b:8b]', before: '#time[20b]' }, [[[0, 40]], [[0, 4], [8, 20], [4, 8], [24, 40]]], '把「琴」第 4～8 拍挪到第 20 拍'],
  ];
  const e = await desk(t);
  for (const [n, [data, lanes, say]] of cases.entries()) {
    const done = await e.agent([set(`s${n}`, data)]);
    assert.deepEqual([done.written, done.say, done.also], [true, say, undefined], JSON.stringify(data));
    assert.deepEqual(was(await e.now()), lanes, JSON.stringify(data));
    await e.agent([{ op: 'delete', path: `edits/s${n}`, ifMatch: await e.hash(`edits/s${n}`) }]);
    assert.ok((await e.written()).equals(band()), '去掉以后和原来一字不差');
  }
});

test('一批里几步：地址都照读到的那一版，不照前一步做完的样子；整批一版，一步错了全不做', async (t) => {
  const e = await desk(t);
  await refuses(e, [set('a', { cut: '#time[4b:8b]' }), set('b', { cut: '#time[50b:60b]' })], /一共 40 拍/, 'not_found');
  const done = await e.agent([set('a', { cut: '#time[4b:8b]' }), set('b', { cut: '#time[12b:16b]' }), { op: 'update', path: 'tracks/t0', patch: { mute: true }, ifMatch: await e.hash('tracks/t0') }]);
  assert.equal(done.say, '剪掉第 4～8 拍，后面的往前合；剪掉第 12～16 拍，后面的往前合；「鼓」静音');
  assert.equal(await e.version(), 2);
  assert.deepEqual(was(await e.now())[1], [[0, 4], [8, 12], [16, 40]]);
});

test('写错了说得出该怎么写，文件和版本不动', async (t) => {
  const e = await desk(t), me = e.person();
  await me.edit({ do: 'move', time: [4, 8], to: 30 }, 'mine');
  const made = (await e.now()).get('edits/mine');
  const level = (path, patch) => ({ op: 'update', path, patch });
  for (const [write, message] of [
    [set('x', { src: made.src, id: 'x', op: { cut: [[0, 4]] } }), /写 \{ cut: "<整行地址>" \} 或 \{ move/], // 原件上的拍数不收
    [set('x', { cut: '#time[0b:4b]', move: '#time[0b:4b]' }), /一步写/],
    [set('x', { move: '#time[0b:4b]' }), /before/],
    [set('x', 'cut'), /一步写/],
    [set('x', { cut: 4 }), /整行地址/],
    [set('x', { cut: '#time' }), /要写时刻/],

    [set('x', { cut: '#time[4b]' }), /写一段，不是一刻/],
    [set('x', { cut: `${SONG}#time[0b:4b]` }), /没写是第几版/],
    [set('x', { cut: `${SONG}@1#time[0b:4b]` }), /第 1 版的地址.*现在是第 2 版/],
    [set('x', { cut: '别的.dawproject@2#time[0b:4b]' }), /./],
    [set('x', { move: '#time[0b:4b]', before: '#time[10b:12b]' }), /before 写一刻/],
    [set('x', { move: '#time[0b:4b]', before: '#time[0b]' }), /没有什么可做/],
    [set('x', { move: '#time[0b:8b]', before: '#time[2b]' }), /./],
    [set('mine', { cut: '#time[0b:4b]' }), /名字用过了/],
    [set('空 格', { cut: '#time[0b:4b]' }), /编号/],
    [level('edits/mine', { op: { cut: [[0, 4]] } }), /只加/],
    [{ op: 'delete', path: 'edits/none' }, /没有 edits\/none 这一步/],
    [{ op: 'set', path: 'tracks/t0', data: {} }, /用 update/],
    [{ op: 'delete', path: 'tracks/t0' }, /用 update/],
    [level('tracks/t0', { name: '锣' }), /gain, mute/],
    [level('tracks/t0', {}), /gain, mute/],
    [level('tracks/t0', { gain: 9 }), /0 到 4/],
    [level('tracks/t0', { gain: '大' }), /0 到 4/],
    [level('tracks/t0', { mute: 1 }), /true 或 false/],
    [{ op: 'set', path: 'timeline', data: {} }, /只能写/],
  ]) await refuses(e, write, message);
  await refuses(e, level('tracks/none', { mute: true }), /不在/, 'missing_document');
});

test('一段现在分在几处的不猜：指着片段、片段被拆开了', async (t) => {
  const e = await desk(t);
  await e.agent([set('a', { move: '#tracks/t0[4b:8b]', before: '#time[20b]' })]);
  await refuses(e, set('b', { cut: '#clips/t0-1[0s:6s]' }), /分在 \d 处.*只动连着的一段/);
});

test('音量、静音：写数就改，写 null 退回；一样的不出新版', async (t) => {
  const e = await desk(t), level = async (patch) => e.agent([{ op: 'update', path: 'tracks/t0', patch, ifMatch: await e.hash('tracks/t0') }]);
  assert.equal((await level({ gain: 0.5, mute: true })).say, '「鼓」音量 0.5 倍、静音');
  const { tracks } = await e.call('read', { file: SONG });
  assert.deepEqual([tracks[0].level, tracks[0].mute], [0.5, true]);
  assert.equal((await level({ mute: null })).say, '「鼓」取消静音');
  assert.equal((await level({ gain: null })).say, '「鼓」音量退回原样');
  const v = await e.version();
  assert.equal((await level({ gain: null })).say, undefined);
  assert.equal((await level({ gain: 1 })).say, undefined, '和原件一样的不算改');
  assert.equal(await e.version(), v);
  assert.ok((await e.written()).equals(band()));
});

test('read 列出有哪几步，人做的也在；照着给的路径和 hash 去得掉；撤掉的不在', async (t) => {
  const e = await desk(t), me = e.person();
  const edits = async () => (await e.call('read', { file: SONG })).edits;
  assert.equal(await edits(), undefined);
  await me.edit({ do: 'cut', time: [4, 8] }, 'mine');
  await e.agent([set('theirs', { move: '#tracks/t1[0b:2b]', before: '#time[10b]' })]);
  const list = await edits();
  assert.deepEqual(list.map(({ path, say }) => [path, say]), [['edits/mine', '剪掉第 4～8 拍，后面的往前合'], ['edits/theirs', '把「琴」第 0～2 拍挪到第 10 拍']]);
  const done = await e.call('write', { file: SONG, writes: [{ op: 'delete', path: list[1].path, ifMatch: list[1].hash }] }, 's2');
  assert.equal(done.say, '去掉一步：把「琴」第 0～2 拍挪到第 10 拍');
  await me.undo();
  assert.equal(await edits(), undefined);
});

test('换算完、落下之前人、或自己并着发的另一批先动了一步：地址说的拍数不作数了，整批不写；重新读了再写就行', async (t) => {
  let between;
  const { agent } = musicFormat;
  const e = await desk(t, band(), SONG, { ...musicFormat, agent: { ...agent, async check(...given) {
    const made = agent.check(...given), first = between;
    between = undefined;
    await first?.();
    return made;
  } } });
  for (const first of [() => e.person().edit({ do: 'cut', time: [0, 4] }, 'mine'), () => e.agent([set('mine', { cut: '#time[0b:4b]' })])]) { // 人、自己会话并着发的另一批
    between = first;
    const late = await e.agent([set('b', { cut: '#time[10b:12b]' })]);
    assert.deepEqual([late.written, late.stale], [false, true]);
    assert.deepEqual([...(await e.now()).keys()].filter((path) => path.startsWith('edits/')), ['edits/mine']);
    assert.equal((await e.agent([set('b', { cut: '#time[10b:12b]' })])).written, true);
    assert.deepEqual((await e.now()).get('edits/b').op, { cut: [[14, 16]] });
    for (const id of ['b', 'mine']) await e.agent([{ op: 'delete', path: `edits/${id}`, ifMatch: await e.hash(`edits/${id}`) }]);
  }
});

test('自动化留在原处那句、撤开以后散开那句，助手的回执里也有', async (t) => {
  const points = '<Points><Target parameter="t0-vol"/><RealPoint time="0" value="1"/><RealPoint time="20" value="0.5"/></Points>';
  const e = await desk(t, band(40, { lanes: lane('t0', at(0, 40), points) + lane('t1', at(0, 40)) }));
  const one = await e.agent([set('a', { cut: '#tracks/t0[10b:12b]' })]);
  assert.deepEqual(one.also, ['「鼓」有自动化，留在原处，没跟着内容走']);
  const two = await desk(t);
  await two.agent([set('a', { cut: '#time[10b:12b]' })]);
  await two.agent([set('b', { move: '#time[8b:14b]', before: '#time[28b]' })]);
  const back = await two.agent([{ op: 'delete', path: 'edits/a', ifMatch: await two.hash('edits/a') }]);
  assert.deepEqual(back.also, ['原来连着的，现在分成了 2 处：第 8～10、24～30 拍']);
});

test('名字带空格、斜杠的轨照地址写得到', async (t) => {
  const e = await desk(t, band(40, { tracks: track({ id: 'a b/c', name: '鼓' }) + track({ id: 't1', name: '琴' }), lanes: lane('a b/c', at(0, 40)) + lane('t1', at(0, 40)) }));
  const { tracks } = await e.call('read', { file: SONG });
  const spot = tracks[0].at;
  const done = await e.call('write', { file: SONG, writes: [set('x', { cut: `${spot}[4b:8b]` })] }, 's2');
  assert.equal(done.say, '剪掉「鼓」第 4～8 拍，那里空着');
});

test('比较说得出哪条轨的第几小节没了、挪了、音量变成几成，和差在哪几步；看旧版的总长是那一版听到的长度', async (t) => {
  const e = await desk(t), me = e.person();
  await me.edit({ do: 'cut', time: [4, 8] }, 'mine');
  await e.agent([set('theirs', { move: '#tracks/t1[0b:2b]', before: '#time[10b]' }), { op: 'update', path: 'tracks/t0', patch: { gain: 0.5, mute: true }, ifMatch: await e.hash('tracks/t0') }]);
  const compare = (from, to) => e.call('compare', { file: SONG, from, to });
  const cut = { path: 'edits/mine', say: '剪掉第 4～8 拍，后面的往前合' }, move = { path: 'edits/theirs', say: '把「琴」第 0～2 拍挪到第 10 拍' };
  const go = await compare(1, 3);
  assert.deepEqual(go.edits, { added: [cut, move], removed: [] });
  assert.deepEqual(go.changes, [
    { say: '「琴」第 1 小节第 1–2 拍挪到第 3 小节第 3–4 拍', tracks: ['t1'], was: [0, 2], now: [10, 12] },
    { say: '全部轨第 2 小节没了', was: [4, 8] },
    { say: '「琴」第 4 小节第 3–4 拍没了', tracks: ['t1'], was: [14, 16] },
  ]);
  assert.deepEqual(go.levels, [{ track: 't0', say: '「鼓」音量从原来的 100% 变成 50%，静音了' }]);
  const back = await compare(3, 2);
  assert.deepEqual([back.edits, back.changes.map(({ say }) => say)], [{ added: [], removed: [move] }, ['「琴」第 3 小节第 3–4 拍多了', '「琴」第 3 小节第 3–4 拍挪到第 1 小节第 1–2 拍']]);
  assert.deepEqual(back.levels, [{ track: 't0', say: '「鼓」音量从原来的 50% 变成 100%，不静音了' }]);
  const old = await e.call('versions', { file: SONG, version: 3 });
  assert.deepEqual([old.music, old.edits, old.tracks.map(({ level, mute }) => [level, mute])], [{ length: 36, unit: 'b' }, [cut, move], [[0.5, true], [1, undefined]]]);
  assert.deepEqual((await e.call('versions', { file: SONG, version: 3, full: true })).edits.map(({ id }) => id).sort(), ['mine', 'theirs']);
  assert.equal((await e.call('versions', { file: SONG, version: 1 })).edits, undefined);
});
