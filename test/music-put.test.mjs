// 写回（music/put.mjs、rewrite.mjs）：该换的换对，没动的一个字不动，写不了的说清楚、什么都不写。随机的在 music-put-random.test.mjs。
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { act } from '../plugin/lib/music/edit.mjs';
import { bytesOf, entriesOf } from '../plugin/lib/music/pack.mjs';
import { put, refusal } from '../plugin/lib/music/put.mjs';
import { readProject } from '../plugin/lib/music/daw.mjs';
import { index, read } from '../plugin/lib/music/read.mjs';
import { differs } from '../plugin/lib/music/same.mjs';
import { parseXml } from '../plugin/lib/music/xml.mjs';
import { project as replayed } from '../plugin/lib/timeline/plan.mjs';
import { q } from '../plugin/lib/timeline/q.mjs';
import { record } from '../plugin/lib/timeline/record.mjs';
import { cached } from './fixtures/music/fetch.mjs';
import { audio, clip, daw, lane, project, room, track, warps, wav, zip } from './fixtures/music/make.mjs';
import { all, tree } from './fixtures/music/songs.mjs';

const here = room();
test.after(() => here.done());
const PACK = { 'audio/a.wav': wav({ frames: 800, rate: 8000 }) };
const sample = audio('audio/a.wav', 400, { rate: 8000 });
/** 拉着放：一拍半秒。 */
const loop = warps(sample, [[0, 0], [64, 32]]);
const at = (time, duration, more = {}, inside = loop) => clip({ time, duration, contentTimeUnit: 'beats', ...more }, inside);

const editsIn = (documents) => [...documents].flatMap(([path, one]) => (path.startsWith('edits/') ? [one] : []));
let steps = 0;
/** 照现在的样子做一步；`now` 给 track 的是音量、静音。 */
function after(documents, now) {
  if (now.track) return new Map([...documents, ...act({ do: 'level', track: now.track, set: now.set }, documents)]);
  const edits = editsIn(documents), { src, id, op } = record(replayed(index(documents), edits), now, `s${(steps += 1)}`, edits);
  return new Map([...documents, ...act({ do: 'edit', edit: { src, id, op } }, documents)]);
}
const openBytes = async (bytes) => {
  const source = here.put(bytes), { documents, problem } = await read(source, 'dawproject');
  assert.equal(problem, undefined);
  return { source, documents };
};
const open = (parts) => openBytes(daw(typeof parts === 'string' ? parts : project(parts), PACK));
const xmlIn = (source) => bytesOf(source, entriesOf(source).get('project.xml'), 1 << 25).toString('utf8');
let outs = 0;
/** 做完几步写出来：{ path, source, text, clips(轨) → 每个 <Clip> 的属性, documents }。 */
async function wrote({ source, documents }, ...moves) {
  const done = moves.reduce(after, documents), path = join(here.dir, `out${(outs += 1)}`);
  const hash = await put(source, done, path), made = here.source(path);
  assert.equal(hash, made.hash);
  const text = xmlIn(made), root = tree(text);
  const clips = (key) => all(root, 'Lanes').find(({ attrs }) => attrs.track === key).children.find(({ name }) => name === 'Clips').children.map(({ attrs }) => attrs);
  return { path, source: made, text, root, clips, documents: done, again: (await read(made, 'dawproject')).documents };
}
/** 每一组点：[[哪一刻, 几个属性…], …]。 */
const pointsOf = ({ root }, name, ...values) => all(root, name).map(({ children }) => children.filter((one) => one.name !== 'Target').map(({ attrs }) => [Number(attrs.time), ...values.map((value) => attrs[value])]));
const points = (id, inside) => `<Points><Target parameter="${id}"/>${inside}</Points>`;
const over = (bpm) => `<TempoAutomation unit="bpm"><Target parameter="tempo"/>${bpm}</TempoAutomation>`;
const brief = (list, ...names) => list.map((attrs) => names.map((name) => (attrs[name] === undefined ? undefined : Number(attrs[name]))));
const TWO = { tracks: track({ id: 't0', name: '鼓' }) + track({ id: 't1', name: '琴' }), lanes: lane('t0', at(0, 8) + at(12, 8)) + lane('t1', at(4, 12)) };

// ---- 换对了 ----

test('剪、挪、音量、静音各做一次：写出来再认一遍和重放逐段一样；再撤，和原件逐字节一样；写两次一样', async () => {
  const song = await open(TWO), original = readFileSync(song.source.path);
  const ways = [{ do: 'cut', time: [3, 5] }, { do: 'cut', time: [3, 5], tracks: ['t0'] }, { do: 'move', time: [2, 6], to: 16 }, { do: 'move', time: [2, 6], to: 10, tracks: ['t1'] }, { do: 'move', time: [2, 6], to: 4, tracks: ['t0'] }, { track: 't0', set: { gain: 0.25 } }, { track: 't1', set: { mute: true } }];
  for (const now of ways) {
    const made = await wrote(song, now), plan = replayed(index(made.documents), editsIn(made.documents)), got = replayed(index(made.again), []);
    for (const [key, pieces] of plan.lanes) assert.deepEqual(got.lanes.get(key).map((piece) => piece.now), pieces.map((piece) => piece.now), JSON.stringify(now));
    assert.ok(!readFileSync(made.path).equals(original));
    assert.ok(readFileSync((await wrote({ ...song, documents: made.documents })).path).equals(readFileSync(made.path)), '写两次');
    const undone = new Map([...made.documents].filter(([path]) => !path.startsWith('edits/')));
    const back = now.track ? after(made.documents, { track: now.track, set: { gain: null, mute: null } }) : undone;
    assert.ok(readFileSync((await wrote({ ...song, documents: back })).path).equals(original), `撤了 ${JSON.stringify(now)}`);
  }
});

test('切开的片段抄成两份、收窄两头，原来的写法照旧；第二份里的编号另起，里面互相指着的跟着改', async () => {
  const inside = `<Clips id="in"><Clip time="0" duration="3"><Warps id="w" timeUnit="beats" contentTimeUnit="seconds">${sample.replace('<Audio', '<Audio id="a"')}<Warp time="0" contentTime="0"/><Warp time="64" contentTime="32"/></Warps></Clip><Clip time="3" duration="9" reference="w"/></Clips>`;
  const made = await wrote(await open({ tracks: track({ id: 't0' }), lanes: lane('t0', `\n    ${at('0.0', '12.0', { playStart: '0.0', name: '甲' }, inside)}`) }), { do: 'cut', time: [4, 6] });
  assert.match(made.text, /\n {4}<Clip time="0.0" duration="4" contentTimeUnit="beats" playStart="0.0" name="甲"><Clips id="in">/);
  assert.match(made.text, /\n {4}<Clip time="4" duration="6" contentTimeUnit="beats" playStart="6" name="甲"><Clips id="in-2">/);
  assert.match(made.text, /<Warps id="w-2"[\s\S]*id="a-2"[\s\S]*reference="w-2"/);
  const ids = [...made.text.matchAll(/ id="([^"]*)"/g)].map(([, id]) => id);
  assert.equal(new Set(ids).size, ids.length);
});

test('片段里是音符的：切成两份，音符一个不少；里头有编号的第二份另起，指着它的跟着改', async () => {
  const notes = '<Notes id="n"><Note time="0" duration="1" key="60"/><Note time="5" duration="1" key="62"><Points id="p"><Target parameter="k"/><RealPoint time="0" value="1"/></Points></Note></Notes>';
  const devices = '<Devices><Vst3Plugin deviceName="x" deviceRole="instrument"><Parameters><RealParameter id="n-2" value="1"/></Parameters></Vst3Plugin></Devices>';
  const made = await wrote(await open({ tracks: track({ id: 't0', type: 'notes', channel: devices }), lanes: lane('t0', clip({ time: 0, duration: 12 }, notes)) }), { do: 'cut', time: [4, 6] });
  const found = all(made.root, 'Clip').map(({ children }) => children[0]);
  assert.deepEqual(found.map(({ attrs }) => attrs.id), ['n', 'n-3'], '「n-2」插件的参数占着');
  assert.deepEqual(all(made.root, 'Points').map(({ attrs }) => attrs.id), ['p', 'p-2']);
  assert.equal(all(made.root, 'Note').length, 4);
});

test('音符几十万的工程：打得开就写得回去，音符照抄', async () => {
  const notes = '<Note time="1" duration="0.5" key="60"/>'.repeat(300_000), song = { tracks: track({ id: 'n', type: 'notes' }) + track({ id: 't0' }), lanes: lane('n', clip({ time: 0, duration: 8 }, `<Notes>${notes}</Notes>`) + clip({ time: 8, duration: 8 }, `<Notes>${notes}</Notes>`)) + lane('t0', at(0, 8)) };
  const made = await wrote(await open(song), { do: 'cut', time: [1, 2], tracks: ['t0'] }, { do: 'cut', time: [14, 16] });
  assert.equal(made.text.split(notes).length, 3);
  assert.equal(made.clips('n').length, 2);
});

test('音符里头的自动化管着这条轨的音量：照样看得见，不收音量', async () => {
  const notes = '<Notes><Note time="0" duration="1" key="60"/><Points><Target parameter="t0-vol"/><RealPoint time="0" value="1"/></Points></Notes>';
  const { source, documents } = await open({ tracks: track({ id: 't0', name: '琴', type: 'notes' }), lanes: lane('t0', clip({ time: 0, duration: 4 }, notes)) });
  assert.match(String(refusal(source, after(documents, { track: 't0', set: { gain: 0.5 } }))), /「琴」的音量有自动化管着/);
});

test('循环的照第几遍切：第三遍中间切开，入点折回那一遍里；正好切在一遍末尾的，从循环头起', async () => {
  const song = await open({ tracks: track({ id: 't0' }), lanes: lane('t0', at(0, 16, { playStart: 1, loopStart: 2, loopEnd: 6 })) });
  // 第一遍放 [1,6) 占 [0,5)，往后每遍四拍：[5,9) [9,13) [13,16)。
  const names = ['time', 'duration', 'playStart', 'loopStart', 'loopEnd'];
  assert.deepEqual(brief((await wrote(song, { do: 'cut', time: [4, 10] })).clips('t0'), ...names), [[0, 4, 1, 2, 6], [4, 6, 3, 2, 6]]);
  assert.deepEqual(brief((await wrote(song, { do: 'cut', time: [4, 9] })).clips('t0'), ...names), [[0, 4, 1, 2, 6], [4, 7, 2, 2, 6]]);
});

test('切口那一侧的淡入淡出去掉，另一侧的留着；比剩下的还长的到头为止', async () => {
  const song = await open({ tracks: track({ id: 't0' }), lanes: lane('t0', at(0, 12, { fadeTimeUnit: 'beats', fadeInTime: 2, fadeOutTime: 3 })) }), names = ['time', 'duration', 'fadeInTime', 'fadeOutTime'];
  assert.deepEqual(brief((await wrote(song, { do: 'cut', time: [5, 7] })).clips('t0'), ...names), [[0, 5, 2, 0], [5, 5, 0, 3]]);
  assert.deepEqual(brief((await wrote(song, { do: 'cut', time: [1, 11] })).clips('t0'), ...names), [[0, 1, 1, 0], [1, 1, 0, 1]]);
  assert.deepEqual(brief((await wrote(song, { do: 'cut', time: [0, 0.5] })).clips('t0'), ...names), [[0, 11.5, 0, 3]]);
});

test('放到 playStop 为止、没写多长的：切了补上多长', async () => {
  const song = await open({ tracks: track({ id: 't0' }), lanes: lane('t0', clip({ time: 2, playStart: 1, playStop: 9, contentTimeUnit: 'beats' }, loop)) });
  assert.deepEqual(brief((await wrote(song, { do: 'cut', time: [4, 5] })).clips('t0'), 'time', 'duration', 'playStart', 'playStop'), [[2, 2, 1, 3], [4, 5, 4, 9]]);
});

test('一个片段里套着好几段：里头的空隙不切开，原样搬；空隙里落了别的才在内容边上收住', async () => {
  const inside = `<Clips>${at(1, 2)}${at(5, 2)}</Clips>`;
  const song = await open({ tracks: track({ id: 't0' }) + track({ id: 't1' }), lanes: lane('t0', at(0, 8, {}, inside) + at(20, 1)) + lane('t1', at(0, 30)) });
  assert.deepEqual(brief((await wrote(song, { do: 'move', time: [0, 8], to: 10, tracks: ['t0'] })).clips('t0'), 'time', 'duration', 'playStart'), [[10, 8, undefined], [20, 1, undefined]]);
  assert.deepEqual(brief((await wrote(song, { do: 'move', time: [20, 21], to: 3, tracks: ['t0'] })).clips('t0'), 'time', 'duration', 'playStart'), [[0, 3, undefined], [5, 3, 5], [3, 1, undefined]]);
});

test('片段尾巴上没声的那截，后面接上来的速度变了就不留：不然藏在后面的内容会冒出来', async () => {
  const inside = `<Clips>${[0, 4].map((time) => clip({ time, duration: 2, contentTimeUnit: 'seconds' }, sample)).join('')}</Clips>`;
  const song = await open({
    tracks: track({ id: 't0' }) + track({ id: 't1' }), lanes: lane('t0', at(0, 6, { contentTimeUnit: 'seconds' }, inside)) + lane('t1', at(0, 30)),
    after: over('<RealPoint time="0" value="120"/><RealPoint time="20" value="30"/>'),
  });
  assert.deepEqual(brief((await wrote(song, { do: 'cut', time: [5, 20] })).clips('t0'), 'time', 'duration'), [[0, 4]]);
  assert.deepEqual(brief((await wrote(song, { do: 'cut', time: [5, 15] })).clips('t0'), 'time', 'duration'), [[0, 6]], '速度没变的照旧');
});

test('全部的轨：速度、拍号、标记、自动化一起走，接缝两边补点；只动几条轨的，这些一个字不动', async () => {
  const song = await open({
    ...TWO,
    lanes: lane('t0', at(0, 20), '<Points unit="linear"><Target parameter="t0-vol"/><RealPoint time="0" value="0" interpolation="linear"/><RealPoint time="10" value="1" interpolation="hold"/><RealPoint time="16" value="0.5"/></Points>') + lane('t1', at(0, 20), '<Points><Target parameter="t1-mute"/><BoolPoint time="0" value="false"/><BoolPoint time="5" value="true"/><BoolPoint time="9" value="false"/></Points>'),
    after: '<Markers><Marker time="1" name="甲"/><Marker time="5" name="乙"/><Marker time="30" name="尾"/></Markers><TempoAutomation unit="bpm"><Target parameter="tempo"/><RealPoint time="0" value="100" interpolation="linear"/><RealPoint time="10" value="200"/><RealPoint time="25" value="90"/></TempoAutomation><TimeSignatureAutomation><Target parameter="meter"/><TimeSignaturePoint time="0" numerator="4" denominator="4"/><TimeSignaturePoint time="5" numerator="3" denominator="4"/></TimeSignatureAutomation>',
  });
  const made = await wrote(song, { do: 'cut', time: [4, 8] });
  const points = (...names) => pointsOf(made, ...names);
  assert.deepEqual(points('Points', 'value', 'interpolation'), [
    [[0, '0', 'linear'], [4, '0.4', 'hold'], [4, '0.8', 'linear'], [6, '1', 'hold'], [12, '0.5', undefined]],
    [[0, 'false', undefined], [4, 'true', undefined], [5, 'false', undefined]],
  ]);
  assert.deepEqual(points('TempoAutomation', 'value'), [[[0, '100'], [4, '140'], [4, '180'], [6, '200'], [21, '90']]]);
  assert.deepEqual(points('TimeSignatureAutomation', 'numerator'), [[[0, '4'], [4, '3']]]);
  assert.deepEqual(points('Markers', 'name'), [[[1, '甲'], [26, '尾']]]);
  const local = await wrote(song, { do: 'cut', time: [4, 8], tracks: ['t0'] }), from = (text) => text.slice(text.indexOf('<Markers'));
  assert.equal(from(local.text), from(xmlIn(song.source)));
  assert.equal(all(local.root, 'Points').map(({ text }) => text).join(), all(tree(xmlIn(song.source)), 'Points').map(({ text }) => text).join());
});

test('自动化最后一点写着 linear 的是停在那儿：挪到前面以后，不变成一路滑到下一点', async () => {
  const song = await open({ ...TWO, lanes: lane('t0', at(0, 20), points('t0-vol', '<RealPoint time="0" value="0" interpolation="hold"/><RealPoint time="6" value="1" interpolation="linear"/>')) + lane('t1', at(0, 20)) });
  const made = await wrote(song, { do: 'move', time: [8, 12], to: 2 });
  assert.deepEqual(pointsOf(made, 'Points', 'value', 'interpolation')[0], [[0, '0', 'hold'], [2, '1', 'hold'], [6, '0', 'hold'], [10, '1', 'hold']]);
});

test('按秒记的自动化在按拍的编排里：换算的零头不会把接缝上的两点颠倒', async () => {
  const song = await open({
    ...TWO, lanes: lane('t0', at(0, 100), points('t0-vol', '<RealPoint time="9" value="0" interpolation="linear"/><RealPoint time="18.00003433227539" value="0.8" interpolation="hold"/>').replace('<Points', '<Points timeUnit="seconds"')) + lane('t1', at(0, 100)),
    after: over('<RealPoint time="0" value="90"/><RealPoint time="11" value="200"/><RealPoint time="28" value="173"/>'),
  });
  for (let n = 0; n < 60; n += 1) {
    const made = await wrote(song, { do: 'move', time: [q(83 + n / 13), q(98.964981 - n / 7)], to: q(41.1 - n / 11) }), list = pointsOf(made, 'Points', 'value')[0].map(([time]) => time);
    assert.ok(list.length > 3 && list.every((time, k) => k === 0 || time >= list[k - 1]), list.join());
  }
});

test('标记全剪掉了，外面那层一起去掉：规格不许空着', async () => {
  const made = await wrote(await open({ ...TWO, after: '<Markers><Marker time="1"/></Markers>' }), { do: 'cut', time: [0, 2] });
  assert.equal(made.text.includes('Markers'), false);
});

test('录音按秒、没跟着拍子拉伸的：速度一样的地方随便挪，全部轨一起挪速度跟着走', async () => {
  const song = await open({
    tracks: track({ id: 't0' }) + track({ id: 't1' }), lanes: lane('t0', clip({ time: 0, duration: 8 }, sample)) + lane('t1', at(0, 30)),
    after: '<TempoAutomation unit="bpm"><Target parameter="tempo"/><RealPoint time="0" value="120"/><RealPoint time="16" value="60"/></TempoAutomation>',
  });
  assert.deepEqual(brief((await wrote(song, { do: 'move', time: [2, 6], to: 8, tracks: ['t0'] })).clips('t0'), 'time', 'duration', 'playStart'), [[0, 2, undefined], [6, 2, 3], [8, 4, 1]]);
  assert.deepEqual(brief((await wrote(song, { do: 'move', time: [2, 6], to: 24 })).clips('t0'), 'time', 'duration', 'playStart'), [[0, 2, undefined], [2, 2, 3], [20, 4, 1]]);
});

test('音量照原来的单位写；没写音量、静音的补在规格定的先后上', async () => {
  const bare = (id, inside) => `<Track contentType="audio" id="${id}" name="${id}"><Channel id="${id}-ch"${inside === null ? '/>' : `>${inside}</Channel>`}</Track>`;
  const song = await open({ ...TWO, tracks: track({ id: 't0', unit: 'decibel', volume: -6 }) + bare('t1', '<Pan unit="normalized" value="0.5"/>') + bare('t2', null) });
  const value = (made, key, name) => all(made.root, 'Track').find(({ attrs }) => attrs.id === key).children[0].children.find((one) => one.name === name).attrs.value;
  assert.ok(Math.abs(Number(value(await wrote(song, { track: 't0', set: { gain: 0.1 } }), 't0', 'Volume')) + 20) < 1e-9);
  const made = await wrote(song, { track: 't1', set: { gain: 0.5, mute: true } }, { track: 't2', set: { gain: 0.25, mute: true } });
  for (const key of ['t1', 't2']) assert.equal(value(made, key, 'Mute'), 'true');
  assert.match(made.text, /<Mute value="true"\/><Pan [^>]*\/><Volume unit="linear" value="0.5"\/><\/Channel>/);
  assert.match(made.text, /id="t2-ch"><Mute value="true"\/><Volume unit="linear" value="0.25"\/><\/Channel>/);
});

test('里面只剩一丝听不见的、一半在开头以前的片段：照样剪得了、挪得了', async () => {
  const thin = at(10, 4, { playStart: 2 }, `<Clips>${clip({ time: 0, duration: 2, contentTimeUnit: 'beats' }, loop)}${clip({ time: 5.9999997, duration: 2, contentTimeUnit: 'beats' }, loop)}</Clips>`);
  const song = await open({ ...TWO, lanes: lane('t0', at(-2, 8) + thin) + lane('t1', at(4, 12)) });
  for (const tracks of [undefined, ['t0']]) {
    await wrote(song, { do: 'cut', time: [2, 4], tracks });
    await wrote(song, { do: 'cut', time: [11, 12], tracks });
    await wrote(song, { do: 'move', time: [0, 3], to: 13, tracks });
  }
});

// ---- 写完自己核的那一道 ----

test('写出来的差一点点，核得出来，说得出差在哪', async () => {
  const text = project({
    tracks: track({ id: 't0', name: '鼓' }) + track({ id: 't1', name: '琴' }),
    lanes: lane('t0', at(0, 8, { name: '甲' }) + at(12, 8), points('t0-vol', '<RealPoint time="0" value="0.25" interpolation="linear"/><RealPoint time="10" value="0.75"/>')) + lane('t1', at(4, 12, { playStart: 1, loopStart: 0, loopEnd: 4 })),
    after: `<Markers><Marker time="5" name="乙"/></Markers>${over('<RealPoint time="0" value="120"/><RealPoint time="9" value="90"/>')}<TimeSignatureAutomation><Target parameter="meter"/><TimeSignaturePoint time="0" numerator="4" denominator="4"/><TimeSignaturePoint time="6" numerator="3" denominator="4"/></TimeSignatureAutomation>`,
  });
  const shape = async (one) => {
    const root = parseXml(Buffer.from(one)), daw = readProject(root), { documents } = await open(one), t = index(documents);
    return { root, daw, t, documents, plan: replayed(t, []), time: { segs: [{ on: [0, 1e6], now: [0, 1e6] }], tempo: t.tempo } };
  };
  const was = await shape(text);
  assert.equal(differs(was, was), null);
  const wrong = [
    ['time="12"', 'time="12.001"', /「鼓」改完以后的第 12～20 拍写出来的样子/], ['playStart="1"', 'playStart="1.001"', /「琴」改完以后的第 4～16 拍写出来的样子/],
    ['loopEnd="4"', 'loopEnd="4.5"', /「琴」/], ['name="甲"', 'name="丙"', /「鼓」改完以后的第 0～8 拍/], ['value="0.75"', 'value="0.76"', /「鼓」的自动化/],
    ['time="5" name="乙"', 'time="5.001" name="乙"', /标记/], ['value="90"', 'value="91"', /速度/], ['time="6" numerator="3"', 'time="6" numerator="5"', /拍号/],
    ['<Mute value="false" id="t1-mute"/>', '<Mute value="true" id="t1-mute"/>', /「琴」的静音/], ['value="1" id="t0-vol"', 'value="0.9" id="t0-vol"', /「鼓」的音量/],
  ];
  for (const [from, to, what] of wrong) {
    assert.equal(text.split(from).length, 2, from);
    assert.match(String(differs(was, await shape(text.replace(from, to)))), what, to);
  }
});

// ---- 写不了的 ----

const CUT = { do: 'cut', time: [4, 6] }, DRUM = { ...CUT, tracks: ['t0'] };
const withDrum = (extra) => ({ ...TWO, lanes: lane('t0', at(0, 8) + at(12, 8), extra) + lane('t1', at(4, 12)) });
/** 名字 → [工程, 哪一步, 说的话]。 */
const REFUSED = {
  '曲线认不得': [withDrum(points('t0-vol', '<RealPoint time="0" value="0" interpolation="贝塞尔"/><RealPoint time="9" value="1"/>')), CUT, /「鼓」的自动化里有一种曲线（贝塞尔），切开以后补不准/],
  '直线有一头是负无穷': [withDrum(points('t0-vol', '<RealPoint time="0" value="-inf" interpolation="linear"/><RealPoint time="9" value="1"/>')), CUT, /「鼓」的自动化在切口上是多少算不出来/],
  '自动化头一点以前的那段挪到了后面': [withDrum(points('t0-vol', '<RealPoint time="8" value="0"/>')), { do: 'move', time: [0, 4], to: 12 }, /「鼓」的自动化从第 8 拍才开始，更早的那一段挪到了后面/],
  '认不得的点': [withDrum(points('t0-vol', '<Point time="2"/>')), CUT, /「鼓」的自动化里有认不得的点/],
  '速度写得不对': [{ ...TWO, after: over('<RealPoint time="0" value="120"/><RealPoint time="5" value="0"/>') }, CUT, /有的速度写得不对/],
  '渐变的速度记在另一种单位上': [{ ...TWO, after: over('<RealPoint time="0" value="60" interpolation="linear"/><RealPoint time="5" value="120"/>').replace('<TempoAutomation', '<TempoAutomation timeUnit="seconds"') }, CUT, /速度是渐变的，又和编排记的单位不一样/],
  '没跟着拍子拉伸的录音挪到另一种速度上': [{ ...TWO, lanes: lane('t0', clip({ time: 0, duration: 8 }, sample)) + lane('t1', at(0, 30)), after: over('<RealPoint time="0" value="120"/><RealPoint time="16" value="60"/>') }, { do: 'move', time: [2, 6], to: 18, tracks: ['t0'] }, /「鼓」改完以后的第 18～22 拍和它原来待的地方速度不一样/],
  '跟着拍子走的内容在按秒记的编排里挪到另一种速度上': [{ ...TWO, unit: 'seconds', after: over('<RealPoint time="0" value="120"/><RealPoint time="16" value="60"/>').replace('<TempoAutomation', '<TempoAutomation timeUnit="seconds"') }, { do: 'move', time: [2, 6], to: 16, tracks: ['t0'] }, /「鼓」.*速度不一样，里面的内容跟着拍子走，编排却是按秒记的/],
  '有内容不在片段里，剪这条轨': [withDrum('<Notes><Note time="0" duration="1" channel="0" key="60"/></Notes>'), DRUM, /「鼓」有内容直接放在轨上/],
  '有内容不在片段里，剪全部': [withDrum('<Notes><Note time="0" duration="1" channel="0" key="60"/></Notes>'), CUT, /「鼓」有内容直接放在轨上.*搬不动它/],
  '有片段的时间写得不对': [{ ...TWO, lanes: lane('t0', at(0, 8) + clip({ time: '很久', duration: 1 }, loop)) }, DRUM, /「鼓」有片段的时间写得不对/],
  '有片段整个在开头以前': [{ ...TWO, lanes: lane('t0', clip({ time: -4, duration: 2 }, loop) + at(0, 8)) }, CUT, /「鼓」有片段整个在开头以前/],
  '有片段没写多长': [{ ...TWO, lanes: lane('t0', at(0, 8) + clip({ time: 9 }, loop)) }, CUT, /「鼓」有片段没写多长/],
  '编排里有认不得的东西': [{ ...TWO, lanes: `${TWO.lanes}<新东西 time="3"/>` }, CUT, /编排里有认不得的东西/],
  '轨的编号重了': [{ tracks: track({ id: 't0', name: '鼓' }) + track({ id: 't0', name: '鼓' }), lanes: lane('t0', at(0, 8)) + lane('t0', at(0, 8)) }, { ...CUT, tracks: ['t1'] }, /「鼓」轨的编号重了/],
  '剪掉的那段里的内容别处也引用着': [{ ...TWO, lanes: lane('t0', at(0, 4, {}, loop.replace('<Warps', '<Warps id="共用"'))) + lane('t1', clip({ time: 8, duration: 4, contentTimeUnit: 'beats', reference: '共用' })) }, { do: 'cut', time: [0, 4] }, /别的片段也引用着/],
  '片段里的自动化管着音量': [{ ...TWO, lanes: lane('t0', at(0, 8, {}, `<Lanes>${loop}${points('t0-vol', '<RealPoint time="0" value="1"/>')}</Lanes>`)) }, { track: 't0', set: { gain: 0.5 } }, /「鼓」的音量有自动化管着/],
  '分贝写不了 0': [{ ...TWO, tracks: track({ id: 't0', name: '鼓', unit: 'decibel', volume: 0 }) + track({ id: 't1' }) }, { track: 't0', set: { gain: 0 } }, /「鼓」的音量按分贝记，写不了 0/],
  '超过文件写着的上限': [{ ...TWO, tracks: track({ id: 't0', name: '鼓' }).replace('<Volume ', '<Volume max="2" ') + track({ id: 't1' }) }, { track: 't0', set: { gain: 3 } }, /「鼓」的音量最多到 2/],
  '没有通道': [{ ...TWO, tracks: '<Track contentType="audio" id="t0" name="鼓"/>' + track({ id: 't1' }) }, { track: 't0', set: { mute: true } }, /「鼓」没有写音量、静音的地方/],
};
for (const [name, [parts, now, what]] of Object.entries(REFUSED)) {
  test(`写不了的整步不做，收之前就说得出：${name}`, async () => {
    const { source, documents } = await open(parts), done = after(documents, now), path = join(here.dir, `不该有-${name}`);
    const said = refusal(source, done);
    assert.match(String(said), what);
    await assert.rejects(put(source, done, path), { code: 'invalid', message: said });
    assert.equal(existsSync(path), false);
    assert.equal(refusal(source, documents), undefined, '没动过的照样写得了');
  });
}

test('写不了全轨的，只动别的轨照样行：只拦碰得着的', async () => {
  for (const name of ['曲线认不得', '速度写得不对', '有内容不在片段里，剪全部', '编排里有认不得的东西']) await wrote(await open(REFUSED[name][0]), { do: 'cut', time: [5, 6], tracks: ['t1'] });
});

test('记着的和原件认出来的对不上（认法变过、原件拿错了）：不写', async () => {
  const song = await open(TWO), other = await open({ ...TWO, lanes: lane('t0', at(0, 7)) + lane('t1', at(4, 12)) });
  await assert.rejects(put(other.source, after(song.documents, CUT), join(here.dir, 'x')), { code: 'bad_file', message: /对不上/ });
});

// ---- 包 ----

test('别的条目整段照抄：存着不压的、大小写在数据后面的、大文件那套写法、目录先后颠倒的、带备注的', async () => {
  const text = Buffer.from(project(TWO)), noise = Buffer.from(Array.from({ length: 5000 }, (_, n) => (n * n) % 251));
  const entry = (name, data, more) => ({ name, data, ...more });
  const packs = {
    '夹在中间': [[entry('a', noise), entry('project.xml', text), entry('audio/a.wav', PACK['audio/a.wav'], { method: 0 }), entry('目录/', '')]],
    '大小写在数据后面': [[entry('a', noise, { descriptor: true }), entry('project.xml', text, { descriptor: true }), entry('b', noise, { descriptor: true })]],
    '存着不压': [[entry('project.xml', text, { method: 0 }), entry('b', noise, { method: 0 })]],
    '大文件那套': [[entry('a', noise), entry('project.xml', text), entry('b', noise)], { zip64: true, comment: '备注' }],
    '大文件那套，大小又写在后面': [[entry('project.xml', text, { descriptor: true }), entry('b', noise, { descriptor: true })], { zip64: true }],
    '目录颠倒': [[entry('a', noise), entry('project.xml', text), entry('b', noise)], { order: [2, 1, 0], comment: 'PK' }],
    '头里有附加段': [[entry('project.xml', text, { localExtra: Buffer.from([0x55, 0x54, 5, 0, 1, 2, 3, 4, 5, 1, 0, 2, 0, 9, 9]) }), entry('b', noise)]],
  };
  for (const [name, [entries, options]] of Object.entries(packs)) {
    const song = await openBytes(zip(entries, options)), made = await wrote(song, CUT);
    /** 每一条从自己的头到下一条的头，原样一整段。 */
    const raw = (source) => {
      const list = [...entriesOf(source).values()].sort((a, b) => a.header - b.header);
      return list.map((one, n) => [one.name, source.read(one.header, (list[n + 1]?.header ?? one.data + one.packed) - one.header)]);
    };
    const [before, now] = [raw(song.source), raw(made.source)];
    assert.deepEqual(now.map(([one]) => one), before.map(([one]) => one), name);
    for (const [n, [one, bytes]] of before.entries()) if (one !== 'project.xml') assert.ok(bytes.equals(now[n][1]), `${name}：${one}`);
    for (const [one, { fault, size }] of entriesOf(made.source)) {
      assert.equal(fault, undefined);
      assert.equal(bytesOf(made.source, entriesOf(made.source).get(one), 1 << 24).length, size, `${name}：${one} 读得出来`);
    }
    assert.deepEqual([...entriesOf(made.source).keys()], [...entriesOf(song.source).keys()], '目录的先后');
    // 换上的那一条：大小写在头里，不再说写在数据后面；附加段只少了大文件那一项。
    const fields = (source) => {
      const { header, flags } = entriesOf(source).get('project.xml'), head = source.read(header, 30), ids = [], extra = source.read(header + 30 + head.readUInt16LE(26), head.readUInt16LE(28));
      for (let at = 0; at + 4 <= extra.length; at += 4 + extra.readUInt16LE(at + 2)) ids.push(extra.readUInt16LE(at));
      return { ids, late: [flags, head.readUInt16LE(6)].map((one) => one & 8) };
    };
    assert.deepEqual(fields(made.source), { ids: fields(song.source).ids.filter((id) => id !== 1), late: [0, 0] }, name);
    if (options?.comment) assert.ok(readFileSync(made.path).toString('utf8').endsWith(options.comment));
  }
});

test('别的条目本来就坏着：照样改得了，坏的那条原样抄过去，还是那样坏', async () => {
  const noise = Buffer.from(Array.from({ length: 3000 }, (_, n) => (n * n) % 251)), text = project(TWO), rest = { name: 'audio/a.wav', data: PACK['audio/a.wav'] };
  const bad = { header: { localName: '另一个更长的名字' }, locked: { flags: 0x801 }, method: { method: 12, packed: noise }, size: { method: 0, size: 9 } };
  for (const [kind, one] of Object.entries(bad)) {
    for (const entries of [[{ name: '坏的', data: noise, ...one }, { name: 'project.xml', data: text }, rest], [{ name: 'project.xml', data: text }, { name: '坏的', data: noise, ...one }, rest]]) {
      const song = await openBytes(zip(entries)), faulty = (source) => entriesOf(source).get('坏的');
      assert.equal(faulty(song.source).fault[0], kind);
      assert.equal(refusal(song.source, after(song.documents, CUT)), undefined, kind);
      const made = await wrote(song, CUT), bytes = (source) => source.read(faulty(source).header, 30 + Buffer.byteLength(one.localName ?? '坏的') + faulty(source).packed);
      assert.deepEqual([faulty(made.source).fault, bytes(made.source).equals(bytes(song.source))], [faulty(song.source).fault, true], kind);
      assert.ok(readFileSync((await wrote({ ...song, documents: song.documents })).path).equals(readFileSync(song.source.path)), '撤了');
    }
  }
});

test('改了会把别的条目弄乱的：先就说写不进，一个字节都没写', async () => {
  const bytes = zip([{ name: '坏的', data: 'abc', method: 0 }, { name: 'project.xml', data: project(TWO) }, { name: 'audio/a.wav', data: PACK['audio/a.wav'] }]);
  // 附加段写得比整份还长一个字节：改完长出来的几十个字节正好让它「够长」，这一条就压到后面的头上去了。
  const from = bytes.readUInt32LE(bytes.length - 6), { data, packed } = entriesOf(here.put(bytes)).get('坏的');
  bytes.writeUInt16LE(from - data - packed + 1, 28);
  const song = await openBytes(bytes), now = after(song.documents, { do: 'cut', time: [3, 5], tracks: ['t0'] }), path = join(here.dir, '没写');
  assert.equal(entriesOf(song.source).get('坏的').fault[0], 'header');
  assert.match(refusal(song.source, now), /有坏掉的条目，改了写不回去/);
  await assert.rejects(put(song.source, now, path), { code: 'bad_file', message: /有坏掉的条目/ });
  assert.ok(!existsSync(path));
});

test('系统的 unzip 也说没坏', { skip: !existsSync('/usr/bin/unzip') && '没有 unzip' }, async () => {
  for (const options of [{}, { zip64: true, comment: '备注' }]) execFileSync('/usr/bin/unzip', ['-tqq', (await wrote(await openBytes(daw(project(TWO), PACK, options)), CUT)).path], { stdio: 'pipe' });
});

test('原件按段读：几十兆的录音夹在里头，一次最多只要一小块', async () => {
  const big = Buffer.alloc(40 << 20, 7), { source, documents } = await openBytes(zip([{ name: 'a.bin', data: big, method: 0 }, { name: 'project.xml', data: project(TWO) }, { name: 'b.bin', data: big, method: 0 }, { name: 'audio/a.wav', data: PACK['audio/a.wav'] }]));
  let most = 0;
  const watched = { ...source, read: (from, length) => { most = Math.max(most, length); return source.read(from, length); } };
  await put(watched, after(documents, CUT), join(here.dir, 'big'));
  assert.ok(most < 1 << 20, `一次要了 ${most} 字节`);
});

test('叫停的、写到一半原件没了的：报错，不说写成了', async () => {
  const song = await open(TWO), done = after(song.documents, CUT);
  for (const documents of [done, song.documents]) await assert.rejects(put(song.source, documents, join(here.dir, 'stop'), { signal: AbortSignal.abort() }), { name: 'AbortError' });
  const torn = readFileSync(song.source.path), path = join(here.dir, '抄到一半变了');
  torn.fill(0, entriesOf(song.source).get('audio/a.wav').header, entriesOf(song.source).get('audio/a.wav').data);
  writeFileSync(path, torn);
  await assert.rejects(put({ ...song.source, path }, done, join(here.dir, 'torn')), { code: 'bad_file', message: /读回来对不上/ });
  const gone = { ...song.source, path: join(here.dir, '没有这份') };
  await assert.rejects(put(gone, done, join(here.dir, 'gone')), { code: 'ENOENT' });
});

// ---- 真文件 ----

test('Bitwig 导出的 canon：吉他切开、挪走、调音量，写出来过得了官方的格式定义', { skip: !(cached('canon') && cached('schema')) && '没取样本' }, async (t) => {
  try { execFileSync('xmllint', ['--version'], { stdio: 'pipe' }); } catch { return t.skip('没有 xmllint'); }
  const source = here.source(cached('canon')), song = { source, documents: (await read(source, 'dawproject')).documents };
  const valid = (text) => {
    const path = join(here.dir, 'canon.xml');
    writeFileSync(path, text);
    execFileSync('xmllint', ['--noout', '--schema', cached('schema'), path], { stdio: 'pipe' });
  };
  valid(xmlIn(source));
  const made = await wrote(song, { do: 'cut', time: [10, 12] }, { do: 'move', time: [0, 4], to: 20, tracks: ['id9'] }, { track: 'id9', set: { gain: 0.5, mute: true } });
  valid(made.text);
  assert.deepEqual(made.again.get('tracks/id9').clips.map(({ at: span }) => span), [[4, 10], [10, 20], [20, 24], [24, 46]]);
  assert.deepEqual([made.again.get('tracks/id9').level, made.again.get('tracks/id9').muted], [0.5, true]);
  for (const name of ['Application', 'Transport', 'Scenes']) assert.ok(made.text.includes(tree(xmlIn(source)).children.find((one) => one.name === name).text), `${name} 一个字不动`);
});
