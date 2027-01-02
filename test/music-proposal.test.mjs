// 音乐的方案，模块这一半：单子落到文档上（music/asked.mjs）、Worker 里的现成算法（proposal/kits/music.mjs）、采纳走公共的 commit。
// 走真的 Worker、真的缓冲层、真的 .dawproject；页面怎么画不在这里。
import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { test } from 'node:test';
import { LIMITS } from '../plugin/lib/proposal/schema.mjs';
import { applyWrites, diffWrites } from '../plugin/lib/proposal/apply.mjs';
import { musicKit } from '../plugin/lib/proposal/kits/music.mjs';
import { createRunner } from '../plugin/lib/proposal/sandbox.mjs';
import { carryOut, PANEL_APPLY, settleOn, versionsNamed } from '../plugin/lib/music/asked.mjs';
import { dialItems } from '../plugin/lib/music/dials.mjs';
import { nodeSpawn } from '../plugin/lib/node-spawn.mjs';
import { audio, daw, lane, project, track, warps, wav } from './fixtures/music/make.mjs';
import { editorSource } from './support/editor.mjs';
import { at, band, desk, editsIn, lanesOf, PACK, SONG } from './support/music-env.mjs';

const choice = (options, value = options[0][0]) => ({ id: 'pick', kind: 'choice', label: '怎么剪', options: options.map(([one, label]) => ({ value: one, label })), value });
/** 三个方案：剪副歌前那八拍；把它挪到最后；不动编排，琴小一半、鼓静音。 */
const THREE = {
  title: '三种剪法',
  controls: [choice([['now', '原样'], ['cut', '剪掉'], ['move', '挪到最后'], ['soft', '只调音量']])],
  compute: `function ({ pick }, artifact, { 剪, 挪, 音量, 静音 }) {
    const part = '${SONG}@1#time[8b:16b]';
    return { now: [], cut: 剪(part), move: 挪(part, 'end'), soft: [音量('tracks/t1', 0.5), 静音('tracks/t0')] }[pick];
  }`,
};

/** 一页上的面板：交一块，看某组取值的效果（和页面的 compute 一样走），采纳。地址里写明的那几版先取好。 */
async function panel(t, e, given = THREE) {
  const { proposal } = await e.call('propose', { file: SONG, at: `${SONG}@${await e.version()}#tracks/t0`, say: '三种剪法，你听听', ...given }, 's2');
  const runner = createRunner({ spawn: nodeSpawn, kit: musicKit });
  t.after(() => runner.close());
  const past = new Map();
  let n = 0;
  return {
    proposal,
    at: (version) => past.get(version),
    async see(inputs, docs) {
      docs ??= await e.now();
      for (const version of versionsNamed(given.compute)) if (!past.has(version)) past.set(version, await e.at(SONG, version));
      runner.load({ proposal: given, artifact: { docs } });
      const done = await runner.run(inputs);
      assert.equal(done.ok, true, done.message);
      const { changed } = applyWrites(docs, done.writes, PANEL_APPLY);
      return { writes: done.writes, ...settleOn({ file: SONG, at: (version) => past.get(version) })(docs, changed) };
    },
    async adopt(inputs, to, version) {
      const body = { session: 's1', stack: 'st', basis: { kind: 'artifact', version: version ?? await e.version() }, operation: `view-${(n += 1)}-${proposal}`, proposal, inputs, writes: diffWrites(await e.now(), to) };
      const res = await e.ask('POST', `/files/${e.id(SONG)}/commit`, body);
      return res.json();
    },
  };
}
const { changesOf } = await editorSource()('editor-kit/src/dials/index');
const dials = changesOf(dialItems);
/** 退掉这几次采纳（先后，各 { before, after }）以后的样子：面板又来调时从它算起。 */
function takenBack(now, adopted) {
  const all = (docs) => Object.fromEntries(docs);
  const own = adopted.reduce((earlier, { before, after }) => dials.adoptionOf({ version: 0, inputs: {} }, all(before), all(after), earlier), undefined);
  return own ? new Map(Object.entries(dials.startOf(own, { docs: all(now), boxes: {} }).docs)) : now;
}
const over = (docs, changes) => new Map([...docs, ...changes]);
const was = (documents) => Object.values(lanesOf(documents)).map((list) => list.map(([span]) => span));
const ops = async (e) => readFile(join(e.state, 'files', e.id(SONG), 'ops.jsonl'));

test('看着、没采纳：三个方案都算过，文件的字节、版本号、版本记录、撤销账一样没动', async (t) => {
  const e = await desk(t), me = e.person();
  await me.edit({ do: 'cut', time: [20, 22] });
  const bytes = await e.written(), p = await panel(t, e), log = await ops(e), steps = await me.steps(), docs = await e.now();
  await e.untouched(async () => {
    for (const [pick, count] of [['now', 0], ['cut', 1], ['move', 1], ['soft', 2], ['cut', 1]]) {
      const { changes, unreadable } = await p.see({ pick });
      assert.deepEqual([changes.size, unreadable], [count, []], pick);
    }
  });
  assert.ok((await e.written()).equals(bytes));
  assert.ok((await ops(e)).equals(log));
  assert.deepEqual([await me.steps(), await e.version()], [steps, 2]);
  assert.deepEqual([...await e.now()], [...docs]);
});

test('面板开着时助手剪了前面两拍：方案说的还是原来那几拍，采纳进去也落在那里', async (t) => {
  const e = await desk(t), p = await panel(t, e);
  const before = await p.see({ pick: 'cut' });
  assert.deepEqual([...before.changes.values()].map(({ op }) => op), [{ cut: [[8, 16]] }]);
  await e.agent([{ op: 'set', path: 'edits/front', data: { cut: '#time[0b:2b]' } }]);
  const { changes } = await p.see({ pick: 'cut' });
  const [[path, edit]] = changes;
  assert.deepEqual([edit.op, edit.order, path], [{ cut: [[8, 16]] }, [2, 0], `edits/${edit.id}`]);
  assert.equal((await p.adopt({ pick: 'cut' }, over(await e.now(), changes))).error, undefined);
  assert.deepEqual(was(await e.now()), [[[2, 8], [16, 40]], [[2, 8], [16, 40]]]);
  await e.written();

  // 落到几条轨上的挪也一样：抽的、落的都是原来那几拍。
  const q = await panel(t, e, { ...THREE, compute: `(i, a, kit) => i.pick === 'now' ? [] : kit.挪('${SONG}@1#tracks/t1[20b:22b]', '${SONG}@1#time[30b]')` });
  const moved = await q.see({ pick: 'cut' });
  assert.deepEqual([...moved.changes.values()].map(({ op }) => [op.onto, op.paste[0].parts[0].part.time]), [[[[30, 32]], { start: 20, end: 22 }]]);
});

test('三个方案轮着看、采纳一个、撤一次：文件回到采纳前，一个字节不差；重做又是采纳那份', async (t) => {
  for (const pick of ['cut', 'move', 'soft']) {
    const e = await desk(t), me = e.person();
    await me.level('t0', { gain: 0.8 });
    const before = await e.written(), docs = await e.now(), p = await panel(t, e);
    let found;
    for (const one of ['cut', 'move', 'soft', pick]) found = await p.see({ pick: one });
    const v = await e.version(), receipt = await p.adopt({ pick }, over(docs, found.changes));
    assert.equal(receipt.error, undefined);
    assert.equal(await e.version(), v + 1, '一次写进去，算一版');
    assert.deepEqual([...await e.now()].sort(), [...over(docs, found.changes)].sort(), '看到的就是写进去的');
    const made = await e.written();
    assert.ok(!made.equals(before));
    assert.deepEqual(await me.steps(), ['采纳了「三种剪法」', null]);
    assert.equal((await me.undo()).undone.done, true);
    assert.ok((await e.written()).equals(before), pick);
    assert.deepEqual([...await e.now()].sort(), [...docs].sort());
    assert.equal((await me.redo()).undone.done, true);
    assert.ok((await e.written()).equals(made));
    await e.close();
  }
});

test('有一步收不了：看效果时说清是第几步、说的什么、为什么，一样都不画；硬交上去模块也整个不写', async (t) => {
  const moves = '<Points id="v1"><Target parameter="t1-vol"/><RealPoint time="0" value="1"/><RealPoint time="8" value="0.5"/></Points>';
  const e = await desk(t, daw(project({ tracks: track({ id: 't0', name: '鼓' }) + track({ id: 't1', name: '琴' }), lanes: lane('t0', at(0, 40)) + lane('t1', at(0, 40), moves) }), PACK));
  const compute = `({ pick }, a, { 剪, 挪, 音量 }) => pick === 'now' ? [] : [
    剪('${SONG}@1#time[36b:38b]'),
    pick === 'cut' ? 音量('tracks/' + 'none', 0.5) : pick === 'move' ? 挪('${SONG}@1#tracks/t0[20b:22b]', '${SONG}@1#time[4b]') : pick === 'soft' ? 音量('tracks/t1', 0.5) : [],
  ]`;
  const p = await panel(t, e, { ...THREE, compute });
  await e.agent([{ op: 'set', path: 'edits/front', data: { cut: '#time[4b:6b]' } }]);
  for (const [pick, reason] of [
    ['cut', /^第 2 步（「none」音量）：没有轨 none$/],
    ['move', /^第 2 步（把「鼓」第 20～22 拍挪到第 4 拍）：要挪到的那几拍刚被剪掉了/],
    ['soft', /^第 2 步（「琴」音量）：「琴」的音量有自动化管着，改不了$/],
  ]) {
    const { changes, unreadable: [one, ...more] } = await p.see({ pick });
    assert.deepEqual([changes.size, more, one.n], [0, [], 2], pick);
    assert.match(one.reason, reason);
  }
  // 页面说错了、跳过了这一关的：模块自己也不收，文件和版本不动。
  const docs = await e.now(), src = docs.get('timeline').src;
  const step = (id, op, more = {}) => [`edits/${id}`, { src, id, order: [9, 0], hid: [], op, ...more }];
  for (const [to, code, message] of [
    [over(docs, [step('good', { cut: [[30, 31]] }), ['tracks/t1', { ...docs.get('tracks/t1'), gain: 0.5 }]]), 'invalid', /自动化/],
    [over(docs, [step('good', { cut: [[30, 31]] }), step('bad', { cut: [[39, 41]] })]), 'invalid', /0 到 40/],
    [over(docs, [step('old', { cut: [[30, 31]] }, { src: '0'.repeat(64) })]), 'stale', /工程换过/],
    [over(docs, [['edits/other', step('good', { cut: [[30, 31]] })[1]]]), 'invalid', /编号对不上/],
    [over(docs, [['tracks/t0', { ...docs.get('tracks/t0'), name: '锣' }]]), 'invalid', /只能改音量、静音/],
    [over(docs, [['timeline', { ...docs.get('timeline'), length: 50 }]]), 'invalid', /面板只能/],
  ]) {
    await e.untouched(async () => {
      const { error } = await p.adopt({ pick: 'cut' }, to);
      assert.equal(error?.code, code, JSON.stringify(error));
      assert.match(error.message, message);
    });
  }
  await e.untouched(async () => assert.equal((await p.adopt({ pick: 'cut' }, over(docs, [step('late', { cut: [[30, 31]] })]), 1)).error.code, 'stale', '依据旧了'));
});

test('次序号、盖掉的由模块重算：页面写错了也记对的，撤、重做照它', async (t) => {
  const e = await desk(t), p = await panel(t, e), docs = await e.now(), { changes } = await p.see({ pick: 'cut' });
  const [[path, edit]] = changes;
  await p.adopt({ pick: 'cut' }, over(docs, [[path, { ...edit, order: [700, 3], hid: [] }]]));
  assert.deepEqual((await e.now()).get(path), edit);
  assert.ok(edit.hid.length > 0);
});

test('采纳过又来调：从去掉上次那几步以后算起，不叠；上次的音量也退回去；换回头一次那个方案写出来一字不差', async (t) => {
  const e = await desk(t), me = e.person(), original = await e.written(), p = await panel(t, e), adopted = [], made = {};
  for (const pick of ['soft', 'cut', 'move', 'cut', 'soft']) {
    const now = await e.now(), documents = takenBack(now, adopted);
    assert.deepEqual([...documents].sort(), [...await e.at(SONG, 1)].sort(), '每次都从头一次采纳之前起');
    const { changes } = await p.see({ pick }, documents);
    assert.equal((await p.adopt({ pick }, over(documents, changes))).error, undefined, pick);
    adopted.push({ before: now, after: await e.now() });
    const bytes = await e.written();
    if (made[pick]) assert.ok(bytes.equals(made[pick]), pick);
    made[pick] = bytes;
    assert.equal(editsIn(await e.now()).length, pick === 'soft' ? 0 : 1);
  }
  for (const _ of adopted) assert.equal((await me.undo()).undone.done, true);
  assert.ok((await e.written()).equals(original));
});

test('又来调时，中间别人加过一步、撤过一步：同一个方案内容不同就是另一个编号，不撞上从前那一步', async (t) => {
  const e = await desk(t), other = e.person('other'), p = await panel(t, e);
  await other.edit({ do: 'cut', time: [10, 12] }, 'theirs');
  const now = await e.now(), first = await p.see({ pick: 'cut' });
  await p.adopt({ pick: 'cut' }, over(now, first.changes));
  const after = await e.now();
  assert.equal((await other.undo()).undone.done, true);
  const documents = takenBack(await e.now(), [{ before: now, after }]), again = await p.see({ pick: 'cut' }, documents);
  assert.notDeepEqual([...again.changes.keys()], [...first.changes.keys()]);
  assert.equal((await p.adopt({ pick: 'cut' }, over(documents, again.changes))).error, undefined);
  assert.deepEqual(was(await e.now())[0], [[0, 8], [16, 40]]);
});

test('又来调时上次那一步去不掉（去掉会有一段听不到，和撤销一句话）：先留着，新的加在它后面；去得掉的照去。音量后来谁改过也从采纳前起', async (t) => {
  const e = await desk(t), compute = `({ pick }, a, kit) => pick === 'now' ? [] : [kit.挪('${SONG}@1#tracks/t0[4b:8b]', '${SONG}@1#time[20b]'), kit.音量('t1', 0.5)]`;
  const p = await panel(t, e, { ...THREE, compute }), before = await e.now();
  await p.adopt({ pick: 'cut' }, over(before, (await p.see({ pick: 'cut' })).changes));
  const after = await e.now(), [[old]] = [...after].filter(([path]) => path.startsWith('edits/'));
  await e.agent([{ op: 'update', path: 'tracks/t1', patch: { gain: 0.25 }, ifMatch: await e.hash('tracks/t1') }]);
  assert.equal(takenBack(await e.now(), [{ before, after }]).get('tracks/t1').gain, undefined);
  /** 上次那一步换成剪第 30～31 拍：接好了的那一份，交给 settle。 */
  const swap = async () => {
    const docs = await e.now(), settle = settleOn({ file: SONG, at: (version) => p.at(version) });
    return settle(docs, new Map([[old, null], ['edits/new', { src: docs.get('timeline').src, op: { cut: [[30, 31]] } }]]), true);
  };
  const off = await swap();
  assert.deepEqual([off.unreadable, off.changes.get(old), [...off.changes.values()].map((edit) => edit?.op ?? null)], [[], null, [null, { cut: [[30, 31]] }]]);
  await e.agent([{ op: 'set', path: 'edits/filler', data: { move: '#tracks/t0[30b:34b]', before: '#time[4b]' } }]);
  const kept = await swap();
  assert.deepEqual([kept.unreadable, [...kept.changes.values()].map(({ op, order }) => [op, order[0]])], [[], [[{ cut: [[30, 31]] }, 3]]]);
  assert.match((await e.person().undo()).undone.skipped[0].why, /「鼓」/);
});

test('读了以后助手自己又剪了一刀：没写版本的方案当场退回、什么都不记；写了版本的收下，落在原来那几拍', async (t) => {
  const e = await desk(t);
  await e.call('read', { file: SONG }, 's2');
  const read = await e.version();
  await e.agent([{ op: 'set', path: 'edits/front', data: { cut: '#time[0b:2b]' } }]);
  const listed = async () => (await (await e.ask('GET', `/files/${e.id(SONG)}/proposals`)).json()).proposals;
  const give = (given) => e.call('propose', { file: SONG, at: `${SONG}@${read}#tracks/t0`, say: '你听听', ...THREE, ...given }, 's2');
  const cutting = (line) => ({ compute: `({ pick }, a, { 剪 }) => pick === 'cut' ? 剪(${line}) : []` });
  const writes = (data) => ({ compute: undefined, controls: [{ ...choice([['now', '原样'], ['cut', '剪掉']]), options: [{ value: 'now', label: '原样', writes: [] }, { value: 'cut', label: '剪掉', writes: [{ op: 'set', path: 'edits/a', data }] }] }] });
  await e.untouched(async () => {
    for (const given of [
      cutting("'time[8b:16b]'"), cutting("'#time[8b:16b]'"), cutting(`'${SONG}#time[8b:16b]'`), cutting("'tracks/t0+t1[8b:16b]'"), cutting("'clips/t0-1'"), cutting('"clips/t0-1[1s:2s]"'),
      cutting('`time[${8}b:16b]`'), cutting('`#time[8b:${16}b]`'), cutting('`tracks/${"t0"}[8b:16b]`'), writes({ cut: 'time[8b:16b]' }),
      { start: "function () { const part = 'time[8b:16b]'; return {}; }" },
    ]) await assert.rejects(give(given), /没写是第几版：照 read 给的整行抄，如 歌\.dawproject@6#time\[8b:16b\]/, JSON.stringify(given));
  });
  assert.deepEqual(await listed(), []);
  // 注释里的、音量静音用的轨、挪到哪的一刻（照挪的那一头）、拼出来要算了才知道的，不在这一关拦。
  for (const fine of [
    `/* 'time[8b:16b]' */ ({ pick }, a, { 剪, 挪, 音量, 静音 }) => { // 原来写的是 'time[8b:16b]'
      return pick === 'cut' ? [音量('tracks/t0', 0.5), 静音('tracks/t1'), 挪('${SONG}@${read}#time[8b:16b]', 'time[20b]')] : []; }`,
    `({ pick }, a, { 剪 }) => pick === 'cut' ? 剪(\`${SONG}@\${${read}}#time[8b:16b]\`) : []`,
    `({ pick }, a, { 剪 }) => pick === 'cut' ? 剪('${SONG}@${read}' + '#time[8b:16b]') : []`,
  ]) assert.ok((await give({ compute: fine })).proposal, fine);
  assert.ok((await give(writes({ move: `${SONG}@${read}#time[8b:16b]`, before: 'time[20b]' }))).proposal);
  // 字面上看不出的，算出来落成文档时说同一句。
  const hidden = await panel(t, e, { ...THREE, compute: `({ pick }, a, { 剪 }) => pick === 'cut' ? 剪('time[' + 8 + 'b:16b]') : []` });
  const { changes, unreadable: [one] } = await hidden.see({ pick: 'cut' });
  assert.equal(changes.size, 0);
  assert.match(one.reason, /没写是第几版：照 read 给的整行抄，如 曲\.dawproject@6#time\[8b:16b\]/);
  const p = await panel(t, e, { ...THREE, ...cutting(`'${SONG}@${read}#time[8b:16b]'`) });
  const found = await p.see({ pick: 'cut' });
  assert.deepEqual([...found.changes.values()].map(({ op }) => op), [{ cut: [[8, 16]] }], '第 2 版上会认成 [10, 18]');
});

test('地址照写明的那一版认，没写版本的收不了；挪的落处没写就照挪的那一头；那一版取不到的收不了', async (t) => {
  const e = await desk(t);
  await e.agent([{ op: 'set', path: 'edits/front', data: { cut: '#time[0b:2b]' } }]);
  const now = await e.now(), at = (v) => [undefined, past, now][v], past = await e.at(SONG, 1);
  const cut = (line, given = { file: SONG, at }) => carryOut([{ op: 'set', path: 'edits/a', data: { cut: line } }], given, now);
  const opOf = ({ changes, stuck }) => stuck[0]?.why ?? [...changes.values()][0].op;
  assert.deepEqual(opOf(cut(`${SONG}@1#time[8b:16b]`)), { cut: [[8, 16]] });
  assert.deepEqual(opOf(cut(`${SONG}@2#time[8b:16b]`)), { cut: [[10, 18]] });
  for (const line of ['time[8b:16b]', '#time[8b:16b]', `${SONG}#time[8b:16b]`]) assert.match(opOf(cut(line)), /没写是第几版：照 read 给的整行抄，如 曲\.dawproject@6#time\[8b:16b\]/, line);
  const move = (from, before) => opOf(carryOut([{ op: 'set', path: 'edits/a', data: { move: from, before } }], { file: SONG, at }, now));
  assert.deepEqual(move(`${SONG}@1#time[8b:16b]`, 'time[20b]'), { move: [[8, 16]], before: 20 });
  assert.match(move(`${SONG}@1#time[8b:16b]`, `${SONG}@2#time[20b]`), /同一版/);
  assert.match(opOf(cut(`${SONG}@7#time[8b:16b]`)), /第 7 版的内容没有了/);
  assert.match(opOf(cut('别的.dawproject@1#time[8b:16b]')), /另一份文件/);
  assert.match(opOf(cut('第八拍')), /认不得/);
  assert.match(opOf(cut(`${SONG}@2#time[8b:99b]`)), /一共 38 拍/);
});

test('原地没动、本来就是那样的不算收不了；同样的单子算出来总是同一份，换算过的再来一遍还是它', async (t) => {
  const e = await desk(t), now = await e.now(), given = { file: SONG, at: () => now };
  const list = [
    { op: 'set', path: 'edits/a', data: { move: `${SONG}@1#time[8b:16b]`, before: 'time[8b]' } },
    { op: 'update', path: 'tracks/t0', patch: { gain: 1 } },
    { op: 'set', path: 'edits/b', data: { cut: `${SONG}@1#clips/t0-1[2s:4s]` } },
    { op: 'set', path: 'edits/c', data: { cut: `${SONG}@1#time[8b:16b]` } },
  ];
  const { changes, stuck, idle } = carryOut(list, given, now);
  assert.deepEqual([stuck, idle, [...changes.values()].map(({ op, order }) => [Object.keys(op)[0], order[0]])], [[], [1, 2], [['clear', 1], ['cut', 2]]]);
  assert.deepEqual([...carryOut(list, given, now).changes], [...changes]);
  assert.deepEqual([...settleOn(given)(now, changes).changes], [...changes]);
  for (const write of [{ op: 'delete', path: 'edits/a' }, { op: 'set', path: 'timeline', data: {} }, { op: 'update', path: 'tracks/t0', patch: { name: '锣' } }, { op: 'set', path: 'edits/a', data: {} }, { op: 'set', path: 'edits/a', data: { op: { cut: [[0, 99]] }, src: now.get('timeline').src } }]) {
    assert.equal(carryOut([write, list[3]], given, now).stuck.length, 1, JSON.stringify(write));
    assert.equal(carryOut([write, list[3]], given, now).changes.size, 0);
  }
});

test('单条录音没有方案：交的时候就说；面板写明要动的轨、片段不在，也当场退回', async (t) => {
  const e = await desk(t, wav({ frames: 8000, rate: 8000 }), '录.wav');
  await assert.rejects(e.call('propose', { file: '录.wav', at: '录.wav@1#time[0s:0.5s]', ...THREE }, 's2'), /单条录音只听只说，不改，没有可调的面板/);
  const docs = await e.documents('录.wav');
  assert.throws(() => carryOut([], { file: '录.wav', v: 1, at: () => docs }, docs), { code: 'read_only' });
  await e.close();

  const song = await desk(t), give = (compute) => song.call('propose', { file: SONG, at: `${SONG}@1#tracks/t0`, ...THREE, compute }, 's2');
  await assert.rejects(give(`(i, a, kit) => kit.音量('tracks/t0+bass', i.pick === 'cut' ? 0.5 : 1)`), /不在：tracks\/bass。现在有的轨：tracks\/t0、tracks\/t1/);
  await assert.rejects(give(`(i, a, kit) => kit.剪("${SONG}@1#clips/t0-9[1s:2s]")`), /clips\/t0-9/);
  for (const fine of ["kit.音量('tracks/t' + 1, 0.5)", 'kit.音量(`tracks/t${1}`, 0.5)', "kit.音量('tracks/t0', 0.5)"]) assert.ok((await give(`(i, a, kit) => ${fine}`)).proposal, fine);
});

test('现成算法：几倍照原样算，和现在一样的不写，退回原样写 null；几串摆在一起就是一个方案；写错了说得出', () => {
  const track = (more) => ({ name: '轨', clips: [], level: 1, ...more });
  const kit = musicKit({ docs: { 'tracks/a': track({ level: 0.5, gain: 0.25 }), 'tracks/b': track({ muted: true }), 'tracks/c': track({ level: 0 }) } });
  const patches = (list) => list.map(({ path, patch }) => [path, patch]);
  assert.deepEqual(patches(kit.音量('tracks/a+b', 2)), [['tracks/a', { gain: 1 }], ['tracks/b', { gain: 2 }]]);
  assert.deepEqual(patches(kit.音量(['曲.dawproject@3#tracks/a', 'b'], 1)), [['tracks/a', { gain: null }]]);
  assert.deepEqual([kit.音量('a', 0.5), patches(kit.音量('c', 0.5))], [[], [['tracks/c', { gain: 0.5 }]]]);
  assert.deepEqual([kit.静音('b'), patches(kit.静音('b', false)), patches(kit.静音('a'))], [[], [['tracks/b', { mute: false }]], [['tracks/a', { mute: true }]]]);
  assert.deepEqual([kit.现在('a'), kit.现在('b')], [{ 音量: 0.5, 静音: false }, { 音量: 1, 静音: true }]);
  const [head, body] = ['曲.dawproject@3#time[0b:4b]', '曲.dawproject@3#time[8b:16b]'];
  const list = kit.settle([kit.剪(head), [kit.音量('a', 2), kit.挪(body, 'end')], kit.静音('a')]);
  assert.deepEqual(list, [
    { op: 'set', path: `edits/剪 ${head}`, data: { cut: head } },
    { op: 'update', path: 'tracks/a', patch: { gain: 1, mute: true } },
    { op: 'set', path: `edits/挪 ${body}`, data: { move: body, before: 'end' } },
  ]);
  assert.throws(() => kit.剪(8), /剪要写一行地址/);
  assert.throws(() => kit.挪(body), /挪到哪要写一行地址/);
  assert.throws(() => kit.音量('a', '大'), /几倍/);
  assert.throws(() => kit.现在('z'), /没有轨 z/);
});

test('公共层里没有一个音乐的字', async () => {
  const lib = new URL('../plugin/lib/', import.meta.url), list = async (dir) => (await readdir(new URL(dir, lib), { recursive: true })).filter((name) => name.endsWith('.mjs') && name !== 'kits/music.mjs').map((name) => `${dir}${name}`);
  const files = [...await list('proposal/'), ...await list('timeline/'), 'buffer.mjs', 'derived.mjs', 'runtime.mjs', 'proposals.mjs', 'steps.mjs', 'try-cli.mjs', '../view/host/capabilities/proposals.mjs'];
  const code = (text) => text.replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, ''); // 说明里举例子不算
  for (const file of files) assert.equal(/音乐|music|dawproject/i.exec(code(await readFile(new URL(file, lib), 'utf8')))?.[0], undefined, file);
});
