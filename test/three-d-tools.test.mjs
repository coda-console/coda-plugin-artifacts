// 助手这一半：从工具进去走到头。look 三种看法、写和面板的拒绝、focus 交出能直接抄给 look 的那串字、read 在几百件时看不看得过来。
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { appendFile, mkdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';
import { activate, buffer, comments, deactivate } from '../plugin/main.mjs';
import { fileIdOf } from '../plugin/lib/files.mjs';
import { headOf } from '../plugin/lib/image/head.mjs';
import { formatOf } from '../plugin/lib/formats/index.mjs';
import { ARTIFACT_KIND } from '../plugin/lib/protocols.mjs';
import { readGlb } from '../plugin/lib/three-d/glb.mjs';
import { tableOf } from '../plugin/lib/three-d/parts.mjs';
import { readArea, writeArea } from '../plugin/lib/three-d/view.mjs';
import { deskFor, viewOf } from '../plugin/lib/three-d/desk.mjs';
import { threeDPlaces } from '../plugin/lib/formats/three-d-places.mjs';
import { shelfAt } from '../plugin/lib/matter.mjs';
import { builder, random } from './fixtures/three-d/make.mjs';
import { mockCoda, request, tempDir, workspaceOf } from './support/mock-coda.mjs';
import { skip } from './support/three-d-draw.mjs';
import { learned } from './support/items.mjs';

const fixture = (name) => readFile(new URL(`./fixtures/three-d/${name}`, import.meta.url));
const sha = (bytes) => createHash('sha256').update(bytes).digest('hex');

/** 几件摆开的东西，带一段叫 `clip` 的动画：[名字, x, 高, 三角形数]。 */
function room(list, { clips = [], long = 2 } = {}) {
  const b = builder();
  const nodes = list.map(([name, x, tall = 1, tris = 4]) => b.node({ name, translation: [x, 0, 0], mesh: b.mesh([b.shape([1, tall, 1], tris)]) }));
  b.roots(b.node({ name: 'room' }, nodes));
  const made = b.finish();
  if (clips.length === 0) return b.bytes();
  const time = b.accessor(new Float32Array([0, long]), 5126, 'SCALAR', { min: [0], max: [long] });
  const move = b.accessor(new Float32Array(6), 5126, 'VEC3');
  b.json.animations = clips.map((name) => ({ name, channels: [{ sampler: 0, target: { node: nodes[0], path: 'translation' } }], samplers: [{ input: time, output: move }] }));
  made.json.animations = b.json.animations;
  return b.bytes();
}
const ROOM = [['chair', 0, 1, 4], ['table', 5, 0.5, 6], ['lamp', 10, 3, 8]];

async function env(t, files) {
  const root = await tempDir(), state = join(root, 'state'), checkout = join(root, 'work');
  await Promise.all([mkdir(state), mkdir(checkout)]);
  for (const [name, bytes] of Object.entries(files)) await writeFile(join(checkout, name), bytes);
  const mock = mockCoda({ state, threads: { s1: workspaceOf(checkout) } });
  await activate(mock.coda, { livePort: 0 });
  t.after(deactivate);
  const api = {
    mock, state, checkout,
    call: (operation, input) => mock.invoke(ARTIFACT_KIND, operation, input, 's1'),
    look: async (input) => {
      const response = await mock.openStream(ARTIFACT_KIND, 'look', input, 's1');
      return Buffer.from(await response.arrayBuffer());
    },
    ask: (method, route, body) => request(mock.services.get('files'), method, route, body),
    id: (path) => fileIdOf(api.real, path),
    real: null,
    async replace(path, bytes) {
      await writeFile(join(checkout, `${path}.new`), bytes);
      await rename(join(checkout, `${path}.new`), join(checkout, path));
      await api.call('read', { file: path });
    },
    /** 起过的算图进程。 */
    children: () => mock.spawned.filter(({ args }) => args.some((arg) => arg.endsWith(join('three-d', 'child.mjs')))),
  };
  api.real = await (await import('node:fs/promises')).realpath(checkout);
  return api;
}

/** 这份文件第一件叫 `name` 的整行地址。 */
const lineOf = async (e, file, name) => (await e.call('read', { file })).parts.find((one) => one.at.includes(`${name}」`)).at;
/** 页面发一条带位置的批注。 */
async function remark(e, file, location, text = '这里改一下') {
  const res = await e.ask('POST', `/files/${e.id(file)}/comments/create`, { anchor: JSON.stringify(location), label: '一件', location, text });
  assert.equal(res.status, 200, await res.clone().text());
  return (await res.json()).thread.id;
}
const tableFrom = (bytes) => tableOf(readGlb(bytes).json, { src: sha(bytes) });
const partNamed = (table, name) => [...table].find(([path, data]) => path !== 'model' && data.name === name)[0];
/** 台面照同样的「看哪儿」直接画一张：工具交回的该是它，一个字节不差。 */
async function drawn(t, bytes, how) {
  const dir = await tempDir(), { host } = mockCoda({ state: dir }), desk = deskFor(host), store = shelfAt(join(dir, 'made')), file = join(dir, 'a.glb');
  t.after(() => desk.close());
  await writeFile(file, bytes);
  const { key } = await desk.look({ documents: tableFrom(bytes), source: async () => file, store, ...how });
  return readFile(store.path(key));
}
const png = (bytes) => {
  const head = headOf(bytes);
  return [head.kind, head.w, head.h];
};

test('look 不加参数：整个模型一张 PNG；area 换个角度、换个时刻；写错回一句话', { skip }, async (t) => {
  const e = await env(t, { '机器人.glb': await fixture('robot.glb') });
  const whole = await e.look({ file: '机器人.glb' });
  assert.deepEqual(png(whole), ['png', 1024, 804]);
  const left = await e.look({ file: '机器人.glb', area: '左 [Walking 0.8s]' });
  assert.deepEqual(png(left), ['png', 1024, 804]);
  assert.ok(!left.equals(whole));
  await assert.rejects(e.look({ file: '机器人.glb', area: '斜着' }), { code: 'invalid_input', message: /认不得「斜着」/ });
  await assert.rejects(e.look({ file: '机器人.glb', area: '[飞 1s]' }), { message: /没有叫「飞」的动画/ });
});

test('look only 给地址：凑近那件；没带版本的编号不收', { skip }, async (t) => {
  const e = await env(t, { 'a.glb': room(ROOM) });
  const whole = await e.look({ file: 'a.glb' });
  const line = await lineOf(e, 'a.glb', 'lamp');
  const near = await e.look({ file: 'a.glb', only: line });
  assert.ok(!near.equals(whole));
  await assert.rejects(e.look({ file: 'a.glb', only: 'parts/0' }), { message: /只在写明的那一版里作数/ });
  await assert.rejects(e.look({ file: 'a.glb', only: 'a.glb@1#parts/999' }), { code: 'not_found' });
  assert.ok((await e.look({ file: 'a.glb', only: 'lamp' })).equals(near), '独一份的名字也认');
});

test('look only 给批注：照当时的角度和时刻看，指着的那件描框，那一点画出来', { skip }, async (t) => {
  const bytes = room(ROOM, { clips: ['Walk'] });
  const e = await env(t, { 'a.glb': bytes });
  await e.call('read', { file: 'a.glb' });
  const table = tableFrom(bytes), lamp = partNamed(table, 'lamp'), src = sha(bytes).slice(0, 16);
  const turn = { yaw: -1.1, pitch: 0.4, dist: 7, target: [10, 0, 0] };
  const location = { part: lamp, src, words: 'room › lamp', point: [0, 0.5, 0.5], normal: [0, 0, 1], turn, clip: 'Walk', time: 1.3 };
  const thread = await remark(e, 'a.glb', location);
  const shown = await e.look({ file: 'a.glb', only: `${thread}:1` });
  // 和把这条位置原样交给画图的台面是同一张：镜头、时刻、框、点都在。
  const view = viewOf(table, { place: location });
  assert.deepEqual([view.yaw, view.pitch, view.dist, view.target], [turn.yaw, turn.pitch, turn.dist, turn.target]);
  assert.deepEqual([view.clip, view.time, view.mark, view.spot], ['Walk', 1.3, lamp, { part: lamp, point: location.point }]);
  assert.ok(shown.equals(await drawn(t, bytes, { place: location })), '工具画的就是照记下那一眼画的');
  // 台面按「怎么看」给图编号：同一个看法是同一张，算图进程不再起。
  const before = e.children().length;
  assert.ok((await e.look({ file: 'a.glb', only: `${thread}:1` })).equals(shown));
  assert.equal(e.children().length, before);
  const whole = await e.look({ file: 'a.glb' });
  assert.ok(!shown.equals(whole));
  // 另说了角度：照那个角度凑近指着的那件，不用记下的远近
  const turned = await e.look({ file: 'a.glb', only: `${thread}:1`, area: '背' });
  assert.ok(turned.equals(await drawn(t, bytes, { only: lamp, area: '背', place: location })), '另说了角度就凑近那件，时刻和点照记的');
});

test('换了文件认不出是哪件的批注：look 不描错的框，说清说不准', { skip }, async (t) => {
  // 两把一模一样的椅子，两把都挪了、高矮也变了：认不出哪把是哪把
  const two = room([['chair', 0, 1, 4], ['chair', 3, 1, 4]]);
  const e = await env(t, { 'a.glb': two });
  await e.call('read', { file: 'a.glb' });
  const table = tableFrom(two), chair = partNamed(table, 'chair');
  const thread = await remark(e, 'a.glb', { part: chair, src: sha(two).slice(0, 16), words: 'room › 椅子 1', turn: { yaw: 0, pitch: 0, dist: 8, target: [1.5, 0, 0] } });
  await e.look({ file: 'a.glb', only: `${thread}:1` }); // 现在认得
  await e.replace('a.glb', room([['chair', 1, 2, 4], ['chair', 2, 2, 4]]));
  const [listed] = (await e.call('threads', { file: 'a.glb' })).threads;
  assert.equal(listed.places[0].sure, 'guess');
  await assert.rejects(e.look({ file: 'a.glb', only: `${thread}:1` }), { code: 'not_found', message: /说不准/ });
});

test('停了模块：算图进程跟着走', { skip }, async (t) => {
  const e = await env(t, { 'a.glb': room(ROOM) });
  const real = e.mock.coda.spawn.bind(e.mock.coda);
  const exited = [];
  e.mock.coda.spawn = async (...args) => {
    const child = await real(...args);
    exited.push(child.exited);
    return child;
  };
  await e.look({ file: 'a.glb' });
  assert.equal(exited.length, 1);
  await deactivate();
  assert.ok(await Promise.race([exited[0].then(() => true), new Promise((resolve) => setTimeout(resolve, 5000, false).unref())]));
});

test('做不了的各回一句现在能怎么办：write、restore、propose', async (t) => {
  const e = await env(t, { 'a.glb': room(ROOM.slice(1)) });
  // `unwritable` 是另一件事（合起来读不回来的原因，buffer.mjs 接着说「删短就会自己写进去」），三维不占它。
  assert.equal(formatOf('a.glb').unwritable, undefined);
  await e.call('read', { file: 'a.glb' });
  await e.replace('a.glb', room(ROOM));
  const say = /三维现在只能看和说。要改就用脚本改文件，存回原处/;
  await assert.rejects(e.call('write', { file: 'a.glb', writes: [{ op: 'delete', path: 'parts/0', ifMatch: null }] }), { message: say });
  await assert.rejects(e.call('restore', { file: 'a.glb', version: 1, current: 2 }), { message: say });
  const [part] = (await e.call('read', { file: 'a.glb' })).parts;
  await assert.rejects(e.call('propose', { file: 'a.glb', at: part.at }), (error) => {
    assert.match(error.message, /模型这种文件还不支持可调的面板/);
    assert.match(error.message, say);
    assert.doesNotMatch(error.message, /要改就直接改/);
    return true;
  });
});

test('focus 交出的 area 原样抄给 look 就是人看的那个角度和时刻', async (t) => {
  const e = await env(t, { 'a.glb': room(ROOM, { clips: ['Walk'] }) });
  await e.call('read', { file: 'a.glb' });
  const rnd = random(7);
  for (let n = 1; n <= 40; n += 1) {
    const turn = { yaw: (rnd.next() - 0.5) * 8, pitch: (rnd.next() - 0.5) * 3, dist: 3, target: [0, 0, 0] };
    const time = rnd.next() * 2;
    const res = await e.ask('POST', `/files/${e.id('a.glb')}/focus`, { session: 's1', view: 'v1', n, visible: true, version: 1, seeing: { turn, clip: 'Walk', time } });
    assert.equal(res.status, 200);
    const [open] = (await e.call('focus', {})).open;
    const { area } = open.seeing;
    const read = readArea(area, [{ name: 'Walk', long: 2 }]);
    assert.equal(read.problem, undefined, area);
    assert.equal(writeArea(read), area, `写出来读回再写一字不差：${area}`);
    assert.equal(read.time, Math.round(time * 100) / 100);
    const degrees = 180 / Math.PI, gap = Math.abs(((read.yaw - turn.yaw) * degrees + 540) % 360 - 180);
    assert.ok(gap <= 0.051 && Math.abs(read.pitch - turn.pitch) * degrees <= 0.051, `${area}：${turn.yaw} ${turn.pitch}`);
  }
});

test('两百件的树：read 一件一行带整行地址，总量在助手看得过来的范围', async (t) => {
  const b = builder(), tops = [];
  for (let room = 0; room < 10; room += 1) {
    const things = [];
    for (let n = 0; n < 20; n += 1) things.push(b.node({ name: n % 4 === 0 ? '' : `thing ${n % 7}`, translation: [n, room, 0], mesh: b.mesh([b.shape([1, 1 + (n % 3), 1], 4 + n)]) }));
    tops.push(b.node({ name: `room ${room}` }, things));
  }
  b.roots(b.node({ name: 'house' }, tops));
  const e = await env(t, { 'house.glb': b.bytes() });
  const got = await e.call('read', { file: 'house.glb' });
  assert.ok(got.parts.length >= 200);
  const size = JSON.stringify(got).length;
  assert.ok(size < 30_000, `两百件 read 出来 ${size} 字`);
});

test('助手写的时刻超出动画长度：area 和地址都不收，回一共多长', { skip }, async (t) => {
  const e = await env(t, { 'a.glb': room(ROOM, { clips: ['Walk'] }) });
  const say = /「Walk」一共 2 秒，没有 3 秒/;
  await assert.rejects(e.look({ file: 'a.glb', area: '左 [Walk 3s]' }), say);
  const line = await lineOf(e, 'a.glb', 'chair');
  await assert.rejects(e.look({ file: 'a.glb', only: line.replace('「', '[Walk 3s]「') }), say);
  assert.deepEqual(png(await e.look({ file: 'a.glb', only: line.replace('「', '[Walk 2s]「') }))[0], 'png');
});

test('批注记的时刻：换过文件以后那段没了画第一段开头、短了画最后一刻，不报错；写出去的地址指得回来', () => {
  const documents = (clips) => new Map([['model', { src: 'a'.repeat(64), clips }], ['parts/0', { name: 'chair', up: null, at: 0, nodes: [0], box: { center: [0, 0, 0], size: [1, 1, 1] } }]]);
  const place = { part: 'parts/0', src: 'a'.repeat(16), clip: 'Walk', time: 1.3 };
  const moment = (clips) => {
    const { clip, time } = viewOf(documents(clips), { place });
    return [clip, time];
  };
  assert.deepEqual(moment([{ name: 'Run', long: 1 }, { name: 'Walk', long: 2 }]), ['Walk', 1.3]);
  assert.deepEqual(moment([{ name: 'Walk', long: 0.5 }]), ['Walk', 0.5]);
  assert.deepEqual(moment([{ name: 'Run', long: 1 }]), ['Run', 0]);
  assert.deepEqual(moment([]), [undefined, undefined]);
  const written = (clips) => threeDPlaces.tell(place, documents(clips)).blocks;
  assert.deepEqual(written([{ name: 'Walk', long: 2 }]), ['Walk 1.3s']);
  assert.deepEqual(written([{ name: 'Walk', long: 0.958333 }]), ['Walk 0.96s']);
  assert.deepEqual(written([{ name: 'Run', long: 1 }]), ['Run 0s'], '段没了：地址写的就是图上画的那一刻');
  assert.equal(written([]), undefined);
});

test('本来就只能看，不算毛病：read 把那句话放进 note，不带 problem；来信的附注只写编号，不提写入工具', async (t) => {
  const e = await env(t, { 'a.glb': room(ROOM) });
  const read = await e.call('read', { file: 'a.glb' });
  assert.equal(read.problem, undefined);
  assert.match(read.note, /三维现在只能看和说/);
  const id = await remark(e, 'a.glb', { part: 'model' });
  assert.equal((await e.ask('POST', `/files/${e.id('a.glb')}/queue/add`, { session: 's1', threads: [id] })).status, 200);
  assert.equal((await e.ask('POST', `/files/${e.id('a.glb')}/queue/handout`, { session: 's1' })).status, 200);
  const { thread } = await e.call('threads', { file: 'a.glb', thread: id });
  const note = thread.messages.map((one) => one.pluginNote).filter(Boolean).join('\n');
  assert.match(note, /这一条的条目编号是 t-[0-9a-f]+#1。/);
  assert.doesNotMatch(note, /写入工具|item 填|写入被拒绝/);
  assert.match(note, /工具说这一条已被撤回，是用户把它收回了：不要再做这一条。/);
});

test('撤回了的一轮：回报时工具说它被撤回了，附注里那一句靠的就是它', async (t) => {
  const e = await env(t, { 'a.glb': room(ROOM) });
  await e.call('read', { file: 'a.glb' });
  const id = await remark(e, 'a.glb', { part: 'model' });
  assert.equal((await e.ask('POST', `/files/${e.id('a.glb')}/queue/add`, { session: 's1', threads: [id] })).status, 200);
  assert.equal((await e.ask('POST', `/files/${e.id('a.glb')}/queue/handout`, { session: 's1' })).status, 200);
  const back = await e.ask('POST', `/files/${e.id('a.glb')}/queue/withdraw`, { session: 's1', item: `${id}#1` });
  assert.equal(back.status, 200, await back.clone().text());
  const answer = await e.call('reply', { file: 'a.glb', thread: `${id}#1`, text: '改好了', result: 'done' });
  assert.match(answer.notice, /已被人撤回/);
});

test('真出了毛病的只能看照旧是 problem，不收进 note', async (t) => {
  const e = await env(t, { 'a.glb': room(ROOM) });
  await e.call('read', { file: 'a.glb' });
  const log = join(e.state, 'files', e.id('a.glb'), 'ops.jsonl');
  await deactivate();
  // deactivate 不关缓冲层（真平台上旧进程退了才起新的）：同一进程里旧的那份得自己收掉，不然它看见文件变了又往记录里写。
  await buffer.close();
  // 记录里说到过一个大得没边的版本号，外面又换了一份：记不下新的一版了。
  await appendFile(log, `${JSON.stringify({ type: 'written', at: 'x', hash: 'h', v: Number.MAX_SAFE_INTEGER })}\n`);
  await writeFile(join(e.checkout, 'a.glb'), room([['stool', 0, 1, 4]]));
  const mock = mockCoda({ state: e.state, threads: { s1: workspaceOf(e.checkout) } });
  await activate(mock.coda, { livePort: 0 });
  const read = await mock.invoke(ARTIFACT_KIND, 'read', { file: 'a.glb' }, 's1');
  assert.equal(read.problem?.code, 'read_only', JSON.stringify(read));
  assert.match(read.problem.message, /版本号/);
  assert.doesNotMatch(read.note ?? '', /版本号/);
});

test('read 的工具说明只说能改的带 hash', async () => {
  const { contributes } = JSON.parse(await readFile(new URL('../plugin/package.json', import.meta.url), 'utf8'));
  const artifact = contributes.protocols.find(({ name }) => name.endsWith('/artifact@1'));
  assert.match(artifact.operations.read.description, /每件一行摘要，能改的带 hash（作 ifMatch）/);
});

test('三维的文件不在了：模块只说不在了，不说写不写（它本来就不写）', async (t) => {
  const e = await env(t, { 'a.glb': room(ROOM) });
  await e.call('read', { file: 'a.glb' });
  await rm(join(e.checkout, 'a.glb'));
  const id = fileIdOf(e.real, 'a.glb');
  await buffer.snapshot(id, { checkDisk: true });
  assert.deepEqual((await buffer.snapshot(id)).problem, { code: 'missing', message: '文件不在了' });
});

test('一条说两处：页面发得进来，助手看得到两行地址', async (t) => {
  const bytes = room(ROOM);
  const e = await env(t, { 'a.glb': bytes });
  await e.call('read', { file: 'a.glb' });
  const table = tableFrom(bytes), src = sha(bytes).slice(0, 16);
  const spot = (name) => ({ part: partNamed(table, name), src, words: name });
  const res = await e.ask('POST', `/files/${e.id('a.glb')}/comments/create`, { anchor: JSON.stringify(spot('chair')), label: 'chair 等 2 处', location: spot('chair'), places: [spot('table')], text: '这两件换个样' });
  assert.equal(res.status, 200, await res.clone().text());
  const told = JSON.stringify(await e.call('threads', { file: 'a.glb' }));
  for (const name of ['chair', 'table']) assert.match(told, new RegExp(`${partNamed(table, name)}[^」]*「${name}」`), told);
});

test('只看着、藏着什么：focus 和来信都说得出；不是照这一版说的不答', async (t) => {
  const bytes = room(ROOM);
  const e = await env(t, { 'a.glb': bytes });
  await e.call('read', { file: 'a.glb' });
  const table = tableFrom(bytes), src = sha(bytes).slice(0, 16);
  const [chair, desk, lamp] = ['chair', 'table', 'lamp'].map((name) => partNamed(table, name));
  const turn = { yaw: -1.5708, pitch: 0, dist: 3, target: [0, 0, 0] };
  let n = 0;
  const shownFor = async (seeing) => {
    const res = await e.ask('POST', `/files/${e.id('a.glb')}/focus`, { session: 's1', view: 'v1', n: (n += 1), visible: true, version: 1, seeing });
    assert.equal(res.status, 200);
    return (await e.call('focus', {})).open[0].seeing?.shown;
  };
  assert.equal(await shownFor({ turn, src, solo: [chair] }), '只看着「chair」');
  assert.equal(await shownFor({ turn, src, hidden: [chair, desk, lamp] }), '藏着 3 件：「chair」「table」「lamp」');
  assert.equal(await shownFor({ turn, src, solo: [chair, desk], hidden: [desk] }), '只看着 2 件：「chair」「table」，藏着 1 件：「table」');
  assert.equal(await shownFor({ turn, src: '0'.repeat(16), solo: [chair] }), undefined);
  assert.equal(await shownFor({ turn, solo: [chair] }), undefined);
  assert.equal(await shownFor({ turn, src }), undefined);
  // 来信里那一行接的是同一句。
  const format = formatOf('a.glb');
  assert.equal(format.sightForAgent(format.focusForAgent({ seeing: { turn, src, solo: [chair] } }, table), ''), '从左方看着模型，只看着「chair」');
  assert.equal(format.tell({ part: chair, src, turn, hidden: [desk, lamp], solo: [chair] }, table).note, '从左方看的；当时藏着 2 件；当时只看着 1 件');
  assert.match(format.pointNote, /藏起来/);
});

test('选着整个模型：focus 和来信都照说，一行地址就是这份文件第几版；没选着、认不出的不说', async (t) => {
  const bytes = room(ROOM);
  const e = await env(t, { 'a.glb': bytes });
  await e.call('read', { file: 'a.glb' });
  const src = sha(bytes).slice(0, 16), seeing = { turn: { yaw: -1.5708, pitch: 0, dist: 3, target: [0, 0, 0] }, src };
  const whole = { part: 'model', src, words: '整个模型' };
  let n = 0;
  const told = async (selected, version = 1) => {
    const res = await e.ask('POST', `/files/${e.id('a.glb')}/focus`, { session: 's1', view: 'v1', n: (n += 1), visible: true, version, seeing, selected });
    assert.equal(res.status, 200);
    return (await e.call('focus', {})).open[0].selected;
  };
  assert.deepEqual(await told(whole), { places: [{ at: 'a.glb@1' }] });
  assert.deepEqual(await told(whole, null), { places: [{ note: '整个模型' }] }, '说不出第几版时只给叫法');
  for (const selected of [null, {}, { element: { tag: 'p' } }, { text: 1 }]) assert.equal(await told(selected), undefined, JSON.stringify(selected));
  // 来信里「选着……」那一句说的是同一样。
  const thread = await remark(e, 'a.glb', whole);
  await comments.send(e.id('a.glb'), thread, { session: 's1', view: { version: 1, seeing, selected: whole } });
  assert.match(await learned(e), /发的时候人看着 从左方看着模型（第 1 版）；选着 a\.glb@1$/m);
});
