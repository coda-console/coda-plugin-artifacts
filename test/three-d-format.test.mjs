// `.glb` 接进模块从头走到尾：真的缓冲层、批注、工具和路由；样本是进仓库的和现造的。
import assert from 'node:assert/strict';
import { unlinkSync } from 'node:fs';
import fsPromises, { mkdir, readFile, stat, truncate, writeFile } from 'node:fs/promises';
import { syncBuiltinESMExports } from 'node:module';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { pathToFileURL } from 'node:url';
import { gunzipSync } from 'node:zlib';
import { formatFor, registerFormat } from '../plugin/lib/formats/index.mjs';
import { threeDFormat } from '../plugin/lib/formats/three-d.mjs';
import { DECODERS, SCRIPTS, THREE } from '../plugin/lib/libs.mjs';
import { activate, deactivate } from '../plugin/main.mjs';
import { matterFor } from '../plugin/lib/matter.mjs';
import { readAt } from '../plugin/lib/place.mjs';
import { readGlb } from '../plugin/lib/three-d/glb.mjs';
import { formOf, labelsOf, tableOf } from '../plugin/lib/three-d/parts.mjs';
import { mockCoda, tempDir } from './support/mock-coda.mjs';
import { hash, renumbered as renumber, rewritten } from './support/three-d-edit.mjs';
import { env } from './support/three-d-env.mjs';
import { CHANGES, exported, model, tagsOf } from './fixtures/three-d/changes.mjs';
import { builder, glb, random } from './fixtures/three-d/make.mjs';

const ROUNDS = Number(process.env.THREE_D_ROUNDS ?? 8);
const fixture = (name) => readFile(new URL(`./fixtures/three-d/${name}`, import.meta.url));
/** 几件摆开的东西：[名字, x, 高, 三角形数, 动画?]，节点号照 `order`。 */
function scene(list, { clips = [], order = list.map((one, n) => n) } = {}) {
  const b = builder();
  const nodes = [];
  for (const n of order) {
    const [name, x, tall = 1, tris = 4] = list[n];
    nodes[n] = b.node({ ...(name ? { name } : {}), translation: [x, 0, 0], mesh: b.mesh([b.shape([1, tall, 1], tris)]) });
  }
  b.roots(b.node({ name: 'room' }, nodes));
  const made = b.finish();
  if (clips.length) {
    const animations = clips.map((entry) => {
      const [name, long, x] = typeof entry === 'string' ? [entry, 2, 0] : entry;
      const input = b.accessor(new Float32Array([0, long]), 5126, 'SCALAR', { min: [0], max: [long] });
      const output = b.accessor(new Float32Array([0, 0, 0, x, 0, 0]), 5126, 'VEC3');
      return { name, channels: [{ sampler: 0, target: { node: nodes[0], path: 'translation' } }], samplers: [{ input, output }] };
    });
    const again = b.finish();
    again.json.animations = animations;
    return glb(again.json, again.bin);
  }
  return glb(made.json, made.bin);
}
const ROOM = [['chair', 0, 1, 4], ['table', 5, 0.5, 6], ['lamp', 10, 3, 8]];
const lineFor = (parts, name) => parts.find((one) => one.at.includes(`${name}」`)).at;
const places = async (e, path, thread) => (await e.call('threads', { file: path, thread })).thread.places;

test('打开一份机器人：read 每件带整行地址，原件真的留下，页面取得到', async (t) => {
  const bytes = await fixture('robot.glb');
  const e = await env(t, { '机器人.glb': bytes });
  await e.open('机器人.glb');
  const got = await e.call('read', { file: '机器人.glb' });
  assert.equal(got.model.parts, got.parts.length);
  assert.ok(got.model.clips.length > 3);
  for (const one of got.parts) assert.match(one.at, /^机器人\.glb@1#parts\/\d+「.+」$/);
  assert.equal(got.at, '机器人.glb@1');
  assert.deepEqual([got.note, got.problem], [undefined, undefined]);
  // 给 ids 回那几件全部的数
  const id = readAt(got.parts[0].at, ['机器人.glb']).path[1];
  const [full] = (await e.call('read', { file: '机器人.glb', ids: [id, '99999'] })).parts;
  assert.equal(full.at, got.parts[0].at);
  assert.ok(full.data.box && full.data.nodes.length > 0);
  assert.deepEqual((await e.call('read', { file: '机器人.glb', ids: [id, '99999'] })).missing, ['parts/99999']);

  const src = (await e.documents('机器人.glb')).get('model').src;
  const res = await e.ask('GET', `/files/${e.id('机器人.glb')}/matter/${src}`);
  assert.equal(res.status, 200);
  assert.equal(res.headers.get('content-length'), String(bytes.length));
  assert.equal(res.headers.get('cache-control'), 'private, max-age=31536000, immutable');
  assert.equal(res.headers.get('content-encoding'), null);
  assert.ok(Buffer.from(await res.arrayBuffer()).equals(bytes));
  const kept = await stat(join(e.state, 'files', e.id('机器人.glb'), 'matter', src));
  assert.notEqual(kept.ino, (await stat(join(e.checkout, '机器人.glb'))).ino);
  assert.ok((await e.disk('机器人.glb')).equals(bytes));
});

test('不成样子的面板、页面的 /write、另存都不收，文件一个字节不变', async (t) => {
  const bytes = scene(ROOM);
  const e = await env(t, { 'a.glb': scene(ROOM.slice(1)) });
  await e.open('a.glb');
  await e.call('read', { file: 'a.glb' });
  await e.replace('a.glb', bytes); // 有了第 2 版，才有可恢复的
  const before = (await stat(join(e.checkout, 'a.glb'))).mtimeMs;
  await assert.rejects(e.call('write', { file: 'a.glb', writes: [{ op: 'set', path: 'whatever', data: {} }] }), /只能写 model、parts/);
  const [part] = (await e.call('read', { file: 'a.glb' })).parts;
  await assert.rejects(e.call('propose', { file: 'a.glb', at: part.at, panel: {} }), { code: 'invalid' });
  const res = await e.ask('POST', `/files/${e.id('a.glb')}/write`, { writes: [{ op: 'delete', path: 'parts/0' }], session: 's1' });
  assert.equal((await res.json()).error?.code ?? res.status, 'invalid'); // 人的改动走 /act
  assert.equal((await e.ask('POST', `/files/${e.id('a.glb')}/save-as`, {})).status, 404);
  assert.ok((await e.disk('a.glb')).equals(bytes));
  assert.equal((await stat(join(e.checkout, 'a.glb'))).mtimeMs, before);
});

test('换了文件：批注跟着走；认不出说不准；换回来接着认；旧版的地址指得到现在的', async (t) => {
  const e = await env(t, { 'a.glb': scene(ROOM, { clips: ['Walk'] }) });
  await e.open('a.glb');
  const first = await e.call('read', { file: 'a.glb' });
  const lamp = lineFor(first.parts, 'lamp');
  const path = readAt(lamp, ['a.glb']).path.join('/');
  const v1 = await e.documents('a.glb');
  // 页面交上来的样子：位置里带着照的是哪一份
  const said = await e.comments.create(e.id('a.glb'), { anchor: '', label: 'lamp', text: '太高了', location: { part: path, src: v1.get('model').src.slice(0, 16), point: [0.1, 1.5, 0], turn: { yaw: -0.8, pitch: 0.5, dist: 9, target: [0, 0, 0] }, clip: 'Walk', time: 1.3 } });
  let [place] = await places(e, 'a.glb', said.id);
  assert.match(place.at, /^a\.glb@1#parts\/\d+\[0\.1,1\.5,0\]\[Walk 1\.3s\]「room › lamp」$|^a\.glb@1#parts\/\d+\[0\.1,1\.5,0\]\[Walk 1\.3s\]「lamp」$/);
  assert.equal(place.note, '从左前上方看的');

  // 节点号打乱了，件没变
  await e.replace('a.glb', scene(ROOM, { clips: ['Walk'], order: [2, 0, 1] }));
  [place] = await places(e, 'a.glb', said.id);
  const second = await e.call('read', { file: 'a.glb' });
  assert.ok(place.at.startsWith('a.glb@2#') && place.at.includes('lamp」'), place.at);
  assert.equal(readAt(place.at, ['a.glb']).path.join('/'), readAt(lineFor(second.parts, 'lamp'), ['a.glb']).path.join('/'));
  // 拿第 1 版的地址指：走到现在
  const pointed = await e.call('point', { file: 'a.glb', at: lamp });
  assert.ok(pointed.places[0].at.startsWith('a.glb@2#') && pointed.places[0].at.includes('lamp」'), JSON.stringify(pointed.places));

  // 又改名又挪又改样子：说不准，不说没了
  await e.replace('a.glb', scene([ROOM[0], ROOM[1], ['pole', 30, 2, 12]]));
  [place] = await places(e, 'a.glb', said.id);
  assert.equal(place.sure, 'guess', JSON.stringify(place));
  assert.equal(place.gone, undefined);
  assert.match(place.note, /说不准.*lamp/);
  assert.equal(place.at, `${said.id}:1`);
  const stored = (await e.comments.thread(e.id('a.glb'), said.id)).location;
  assert.equal(stored.sure, 'guess');

  // 原来那份换回来：又认得了，算推的
  await e.replace('a.glb', scene(ROOM, { clips: ['Walk'], order: [2, 0, 1] }));
  [place] = await places(e, 'a.glb', said.id);
  assert.ok(place.at?.startsWith('a.glb@4#') && place.at.includes('lamp」'), JSON.stringify(place));
  assert.equal(place.sure, 'likely');

  // 版本和比较
  const list = await e.call('versions', { file: 'a.glb' });
  assert.equal(list.current, 4);
  assert.equal((await e.call('versions', { file: 'a.glb', version: 1 })).parts.length, 3);
  const diff = await e.call('compare', { file: 'a.glb', from: 2, to: 3 });
  assert.ok(diff.unsure.some(({ name }) => name.endsWith('lamp')) && diff.added.some(({ name }) => name.endsWith('pole')), JSON.stringify(diff));
});

for (const [title, after, clip, changes] of [
  ['纯换序', [2, 1], '第2段', [{ was: '第1段', clip: '第2段' }, { was: '第2段', clip: '第1段' }]],
  ['换序又改了一段', [2, 3], '第2段', [{ was: '第1段', clip: '第2段', fields: ['motion'] }, { was: '第2段', clip: '第1段' }]],
  ['两段动作都改了', [3, 4], '', [{ was: '第1段', unsure: true }, { was: '第2段', unsure: true }, { clip: '第1段', added: true }, { clip: '第2段', added: true }]],
]) {
  test(`同名等长动画：${title}`, async (t) => {
    const made = (xs) => scene(ROOM, { clips: xs.map((x) => ['Walk', 1, x]) });
    const e = await env(t, { 'a.glb': made([1, 2]) });
    await e.open('a.glb');
    const model = (await e.documents('a.glb')).get('model');
    const said = await e.comments.create(e.id('a.glb'), {
      anchor: '', label: '整个模型', text: '这里抖了一下',
      location: { part: 'model', src: model.src.slice(0, 16), clip: '第1段', time: 0.5 },
    });
    await e.replace('a.glb', made(after));
    const { location } = await e.comments.thread(e.id('a.glb'), said.id);
    assert.equal(location.clip, clip);
    assert.deepEqual((await e.call('compare', { file: 'a.glb', from: 1, to: 2 })).clips, changes);
  });
}

/** 两件各有一段一样的动画；`names`：两段叫什么；`twins`：两件长得一模一样。 */
function swings(names, { twins = false } = {}) {
  const b = builder(), nodes = [0, 5].map((x, i) => b.node({ name: ['左门', '右门'][i], translation: [x, 0, 0], mesh: b.mesh([b.shape([1, twins ? 1 : i + 1, 1])]) }));
  b.roots(b.node({ name: 'room' }, nodes));
  const input = b.accessor(new Float32Array([0, 1]), 5126, 'SCALAR', { min: [0], max: [1] }), output = b.accessor(new Float32Array([0, 0, 0, 0, 1, 0]), 5126, 'VEC3');
  b.json.animations = nodes.map((node, i) => ({ name: names[i], samplers: [{ input, output }], channels: [{ sampler: 0, target: { node, path: 'translation' } }] }));
  return b.bytes();
}

test('说在整个模型上的一刻、藏着的一件也照零件认：两段只对调了名字，跟着动的那扇门走', async (t) => {
  const e = await env(t, { 'a.glb': swings(['开', '合']) });
  await e.open('a.glb');
  const documents = await e.documents('a.glb'), src = documents.get('model').src.slice(0, 16);
  const hidden = [...documents.keys()].filter((path) => documents.get(path).name === '右门');
  const said = await e.comments.create(e.id('a.glb'), { anchor: '', label: '整个模型', text: '这里抖了一下', location: { part: 'model', src, clip: '开', time: 0.5, hidden } });
  await e.replace('a.glb', swings(['合', '开']));
  const { location } = await e.comments.thread(e.id('a.glb'), said.id);
  assert.deepEqual([location.clip, location.hidden], ['合', hidden]);
});

for (const kept of [true, false]) test(`装着 0.4.0 记下的表升上来：同一份文件打开不多记一版，批注不重跟；往后换文件${kept ? '，改了名的段照动作认得' : '，从前的原件没留着的只照名字认段'}`, async (t) => {
  // 0.4.0 的表：没有「认的」另记的几样，每段只记 `motion` 一个指纹。
  const old = (bytes) => {
    const { json, bin } = readGlb(bytes), documents = tableOf(json, { src: hash(bytes), form: hash(formOf(json)), bin, hash }), model = documents.get('model');
    return { documents: documents.set('model', { ...model, clips: model.clips.map(({ name, long }, i) => ({ name, long, motion: `${i}`.repeat(16) })) }), viewOnly: { message: '只能看', saveAs: false } };
  };
  const format = { ...threeDFormat, parse: old, refresh: undefined };
  const e = await env(t, { 'a.glb': swings(['开', '合']) }, { format });
  await e.open('a.glb');
  const model = (await e.documents('a.glb')).get('model');
  assert.ok(model.clips.every((clip) => clip.motion && !clip.curves), '前提：记的是从前那种表');
  const src = model.src.slice(0, 16), door = [...await e.documents('a.glb')].find(([, one]) => one.name === '左门')[0];
  const list = [];
  for (const location of [{ part: door, src, clip: '开', time: 0.5 }, { part: 'model', src, clip: '合', time: 0.5 }]) list.push(await e.comments.create(e.id('a.glb'), { anchor: '', label: 'x', text: '看看', location }));
  const stored = () => Promise.all(list.map(async ({ id }) => (await e.comments.thread(e.id('a.glb'), id)).location));
  const was = await stored();

  await e.buffer.close();
  Object.assign(format, { parse: threeDFormat.parse, refresh: threeDFormat.refresh });
  await e.restart();
  await e.open('a.glb');
  await e.buffer.snapshot(e.id('a.glb'), { checkDisk: true });
  assert.equal((await e.call('versions', { file: 'a.glb' })).current, 1);
  assert.ok((await e.documents('a.glb')).get('model').clips.every((clip) => clip.curves && !clip.motion), '照原件重认过');
  assert.deepEqual(await stored(), was);

  // 第一版里记着的还是从前那张表：原件留着就照它重认了再跟、再比；没留着的只有名字可照，不说动作变了。
  if (!kept) unlinkSync(join(e.state, 'files', e.id('a.glb'), 'matter', model.src));
  await e.replace('a.glb', swings(['开', '合 ']));
  const changes = kept ? [{ clip: '合 ', was: '合', fields: ['name'] }] : [{ was: '合', unsure: true }, { clip: '合 ', added: true }];
  assert.deepEqual((await e.call('compare', { file: 'a.glb', from: 1, to: 2 })).clips, changes);
  assert.deepEqual((await stored()).map(({ clip, sure }) => [clip, sure]), [['开', undefined], [kept ? '合 ' : '', undefined]]);
});

test('挪过几件再换文件：照挪过以后的样子认，两扇一样的门不认混；点在整个模型上的，件又回了原处就标推的', async (t) => {
  const first = swings(['', ''], { twins: true }), e = await env(t, { 'a.glb': first });
  await e.open('a.glb');
  const id = e.id('a.glb'), documents = await e.documents('a.glb'), { src } = documents.get('model');
  const doors = ['左门', '右门'].map((name) => [...documents].find(([, one]) => one.name === name)[0]);
  const body = await (await e.ask('POST', `/files/${id}/act`, { session: 's1', writeId: 'w', stack: 'st', src, do: 'put', set: { [doors[0]]: { 'move.0': -2 }, [doors[1]]: { 'move.0': 2 } } })).json();
  assert.equal(body.error, undefined, body.error?.message);
  const say = async (location) => (await e.comments.create(id, { anchor: '', label: '整个模型', text: '看看', location: { part: 'model', src: src.slice(0, 16), ...location } })).id;
  const moment = await say({ clip: '第2段', time: 0.5 });
  const where = async (one) => (await e.comments.thread(id, one)).location;
  await e.buffer.flush(id);
  const bytes = await e.disk('a.glb'), { json } = readGlb(bytes);
  renumber(json);
  json.animations.reverse();
  await e.replace('a.glb', rewritten(bytes, json));
  assert.equal((await where(moment)).clip, '第1段');

  // 换回原件再来：说的时候门挪开了，换进来的文件里门在原处。
  await e.replace('a.glb', first);
  const back = await (await e.ask('POST', `/files/${id}/act`, { session: 's1', writeId: 'w2', stack: 'st', src, do: 'put', set: { [doors[0]]: { 'move.0': -2 } } })).json();
  assert.equal(back.error, undefined, back.error?.message);
  const again = await say({ point: [0, 0.5, 0] });
  assert.equal((await where(again)).sure, undefined);
  const resaved = readGlb(first).json;
  resaved.asset.generator = '另存了一份';
  await e.replace('a.glb', rewritten(first, resaved));
  assert.equal((await where(again)).sure, 'likely');
});

test('改颜色、挪动、脚本换文件、撤销跨过换文件、恢复：说着一段动画的批注一直指着那一段', async (t) => {
  const first = swings(['开', '合']), e = await env(t, { 'a.glb': first });
  await e.open('a.glb');
  const model = async () => (await e.documents('a.glb')).get('model'), id = e.id('a.glb'), src = (await model()).src.slice(0, 16);
  const [left, right] = ['左门', '右门'];
  const doorOf = async (name) => [...await e.documents('a.glb')].find(([, one]) => one.name === name)[0];
  const list = [];
  for (const location of [{ part: await doorOf(left), src, clip: '开', time: 0.5 }, { part: 'model', src, clip: '合', time: 0.5 }]) list.push((await e.comments.create(id, { anchor: '', label: 'x', text: '看看', location })).id);
  /** 两条批注各在哪一段、动的是哪扇门，该是左、右。 */
  const keeps = async (names, what) => {
    const clips = (await model()).clips, got = await Promise.all(list.map(async (one) => (await e.comments.thread(id, one)).location));
    assert.deepEqual(got.map(({ clip, time }) => [clip, time]), names.map((name) => [name, 0.5]), what);
    for (const [n, name] of [left, right].entries()) assert.deepEqual(clips.find((clip) => clip.name === names[n]).moves, [[Number((await doorOf(name)).slice(6))]], `${what}：${name}`);
  };
  let n = 0;
  const act = async (body) => {
    const answer = await (await e.ask('POST', `/files/${id}/act`, { session: 's1', writeId: `w-${(n += 1)}`, stack: 'st', src: (await model()).src, ...body })).json();
    assert.equal(answer.error, undefined, answer.error?.message);
    return answer;
  };
  /** 脚本照磁盘上那份改描述场景的那段，存回原处。 */
  const script = async (change) => {
    await e.buffer.flush(id);
    const bytes = await e.disk('a.glb'), { json } = readGlb(bytes);
    change(json);
    await e.replace('a.glb', rewritten(bytes, json));
  };
  const crossed = (json) => { [json.animations[0].name, json.animations[1].name] = [json.animations[1].name, json.animations[0].name]; };

  await act({ do: 'put', set: { [await doorOf(left)]: { 'move.1': 2 } } });
  await keeps(['开', '合'], '人挪了左门');
  const read = await e.call('read', { file: 'a.glb' }), line = read.parts.find(({ at }) => at.endsWith('右门」'));
  const done = await e.call('write', { file: 'a.glb', writes: [{ op: 'update', path: await doorOf(right), patch: { move: [0, 0, 3], paint: { 0: { color: '#3355aa' } } }, ifMatch: line.hash }] });
  assert.equal(done.written, true, JSON.stringify(done));
  await keeps(['开', '合'], '助手挪了右门、换了色');
  const edited = (await e.call('versions', { file: 'a.glb' })).current;
  assert.equal((await e.call('compare', { file: 'a.glb', from: 1, to: edited })).clips, undefined, '只改了几样：不说动画变了');

  await script(crossed);
  await keeps(['合', '开'], '脚本对调两段的名字');
  assert.deepEqual((await act({ do: 'undo' })).undone.skipped, []);
  await keeps(['合', '开'], '撤销跨过这次换文件');
  await script((json) => { renumber(json); json.animations.reverse(); });
  await keeps(['合', '开'], '脚本重编号、段换了先后');
  await e.call('read', { file: 'a.glb' });
  await e.call('restore', { file: 'a.glb', version: edited, current: (await e.call('versions', { file: 'a.glb' })).current });
  await keeps(['开', '合'], '恢复到换文件之前那一版');
});

test('删掉一段同名的动画：说在它上面的批注说没了，不指到顶上来的那一段；账上记着的还能再交', async (t) => {
  const e = await env(t, { 'a.glb': scene(ROOM, { clips: ['Walk', 'Walk', 'Idle'] }) });
  await e.open('a.glb');
  const src = async () => (await e.documents('a.glb')).get('model').src.slice(0, 16);
  const say = async (location) => e.comments.create(e.id('a.glb'), { anchor: '', label: '整个模型', text: '这里抖了一下', location });
  const said = await say({ part: 'model', src: await src(), clip: '第2段', time: 1.3 });
  assert.equal((await places(e, 'a.glb', said.id))[0].at, 'a.glb@1#model[第2段 1.3s]');

  await e.replace('a.glb', scene(ROOM, { clips: ['Walk', 'Idle'] }));
  const [place] = await places(e, 'a.glb', said.id);
  assert.deepEqual([place.at, place.note, place.sure], ['a.glb@2#model[Walk 0s]', '当时那段动画找不到了', undefined]);
  const { location } = await e.comments.thread(e.id('a.glb'), said.id);
  assert.deepEqual(location, { part: 'model', src: await src(), clip: '', time: 1.3 });

  // 照账上的位置原样再交一条、照印出来的地址指：都收
  const again = await say(location);
  assert.equal((await places(e, 'a.glb', again.id))[0].note, '当时那段动画找不到了');
  assert.equal((await e.call('point', { file: 'a.glb', at: place.at })).places[0].at, place.at);
});

test('人拖过标记就是新位置：推的、说不准的都没了', async (t) => {
  const e = await env(t, { 'a.glb': scene(ROOM) });
  await e.open('a.glb');
  const parts = (await e.call('read', { file: 'a.glb' })).parts;
  const [chair, table] = ['chair', 'table'].map((name) => readAt(lineFor(parts, name), ['a.glb']).path.join('/'));
  const src = (await e.documents('a.glb')).get('model').src.slice(0, 16);
  const said = await e.comments.create(e.id('a.glb'), { anchor: '', label: 'chair', text: '歪了', location: { part: chair, src } });
  await e.replace('a.glb', scene([['stool', 40, 2, 20], ROOM[1], ROOM[2]]));
  assert.equal((await places(e, 'a.glb', said.id))[0].sure, 'guess');
  const now = (await e.documents('a.glb')).get('model').src.slice(0, 16);
  const thread = await e.comments.thread(e.id('a.glb'), said.id);
  await e.comments.move(e.id('a.glb'), said.id, '', { part: table, src: now }, thread.anchor, thread.location);
  const [place] = await places(e, 'a.glb', said.id);
  assert.equal(place.sure, undefined);
  assert.ok(place.at.includes('table」'), place.at);
});

/** 认到的和暗记对不上时：认到的那件面数、外框一样，又占着同名或原地里的一样，而真身不比它更像（删了，或两样都不占）。 */
function indistinct({ was, path, tags }, now, got) {
  const p = was.table.get(path);
  const reach = 0.005 * Math.hypot(...was.table.get('model').box.size);
  const has = (x) => [x.name === p.name, Math.hypot(...p.box.center.map((v, k) => v - x.box.center[k])) <= reach, x.tris === p.tris && x.box.size.every((v, k) => Math.abs(v - p.box.size[k]) <= 0.02 * Math.max(v, p.box.size[k]))];
  const hit = has(now.table.get(got));
  const truth = [...now.table.keys()].filter((k) => k !== 'model' && tagsOf(now, k).some((tag) => tags.includes(tag))).map((k) => has(now.table.get(k)));
  return hit[2] && (hit[0] || hit[1]) && !truth.some((one) => one.every((v, k) => v || !hit[k]) && one.some((v, k) => v && !hit[k]));
}

test(`随机 ${ROUNDS} 轮：外面连换几次夹着人说话，每条批注说的那一版和那版的表对得上`, async (t) => {
  let checked = 0, unsure = 0, caughtUp = 0, alike = 0;
  for (let seed = 1; seed <= ROUNDS; seed += 1) {
    const r = random(seed * 977);
    const m = model(r);
    let now = exported(m);
    if (now.table.get('model').over) continue;
    const e = await env(t, { 'm.glb': now.bytes });
    await e.open('m.glb');
    const said = []; // { id, tags, v }
    const kinds = Object.keys(CHANGES);
    for (let step = 0; step < 4; step += 1) {
      const documents = await e.documents('m.glb');
      const paths = [...documents.keys()].filter((path) => path !== 'model');
      for (let n = 0; n < 2 && paths.length; n += 1) {
        const path = r.pick(paths);
        const thread = await e.comments.create(e.id('m.glb'), { anchor: '', label: 'x', text: '看看', location: { part: path, src: documents.get('model').src.slice(0, 16) } });
        said.push({ id: thread.id, tags: tagsOf(now, path), was: now, path });
      }
      // 有时账没跟着、外面连换两份，回头照版本记录补。
      const late = r.chance(0.4);
      const made = [];
      for (let k = late ? 2 : 1; k > 0; k -= 1) {
        for (let n = 1 + r.pick([0, 0, 1]); n > 0; n -= 1) CHANGES[r.pick(kinds)](r, m);
        made.push(exported(m));
      }
      if (made.some((one) => one.table.get('model').over)) break;
      if (late) {
        await e.behind('m.glb', made.map((one) => one.bytes));
        caughtUp += 1;
      } else await e.replace('m.glb', made[0].bytes);
      now = made.at(-1);
      const current = (await e.call('versions', { file: 'm.glb' })).current;
      const table = await e.at('m.glb', current);
      const names = labelsOf(table);
      for (const one of said) {
        const [place] = await places(e, 'm.glb', one.id);
        const why = `种子 ${seed} 第 ${step + 1} 步 ${one.path} ${JSON.stringify(place)}`;
        assert.equal(place.gone, undefined, why);
        checked += 1;
        if (place.sure === 'guess') {
          unsure += 1;
          continue;
        }
        const address = readAt(place.at, ['m.glb']);
        assert.equal(address.v, current, why);
        const path = address.path.join('/');
        assert.ok(table.has(path), why);
        assert.ok(names.get(path).path.endsWith(address.words.split('…').at(-1)), why);
        // 认到的是上一次认准的那一件。不是的话，只能是文件里本来分不出的那种（口径同 three-d-follow 的 tellable）。
        if (!tagsOf(now, path).some((tag) => one.tags.includes(tag))) {
          assert.ok(indistinct(one, now, path), why);
          // 号、名字、位置、形状全一样的（这一件在文件里跟没动过一个样），说是准的没错；别的分不出的只能说是推的。
          const [was, got] = [one.was.table.get(one.path), table.get(path)];
          if (path !== one.path || was.name !== got.name || String(was.box.center) !== String(got.box.center)) assert.equal(place.sure, 'likely', why);
          alike += 1;
        }
        Object.assign(one, { tags: tagsOf(now, path), was: now, path });
      }
    }
    await e.close();
  }
  t.diagnostic(`核了 ${checked} 次，说不准 ${unsure}，文件里本来分不出 ${alike}，其中照记录补账 ${caughtUp} 回`);
  assert.ok(checked > ROUNDS * 4);
  assert.ok(unsure < checked * 0.5, `说不准的太多：${unsure} / ${checked}`);
  assert.ok(caughtUp > 0);
});

test('坏文件、超大的：各回一句话，别的文件照开', async (t) => {
  const good = scene(ROOM);
  const loop = builder();
  const a = loop.node({ name: 'a' }, [1]);
  loop.node({ name: 'b' }, [0]);
  loop.roots(a);
  const out = builder();
  out.roots(out.node({ mesh: 7 }));
  const many = glb({ asset: { version: '2.0' }, scenes: [{ nodes: [0] }], nodes: Array.from({ length: 1_000_000 }, () => ({})) });
  const long = Buffer.from(good);
  long.writeUInt32LE(good.length + 4, 8);
  const bad = {
    '截断.glb': good.subarray(0, good.length >> 1),
    '长度错.glb': long,
    '成圈.glb': loop.bytes(),
    '越界.glb': out.bytes(),
    '百万节点.glb': many,
    '超大.glb': Buffer.concat([good, Buffer.alloc(101 * 1024 * 1024)]),
    '空.glb': Buffer.alloc(0),
    '不是.glb': Buffer.from('<html>hello</html>'),
  };
  const why = { '截断.glb': /长度/, '长度错.glb': /长度/, '成圈.glb': /圈/, '越界.glb': /越界/, '百万节点.glb': /节点超过/, '超大.glb': /超过 100 MB/, '空.glb': /不是 \.glb/, '不是.glb': /不是 \.glb/ };
  const e = await env(t, { '好.glb': good, ...bad });
  const said = [];
  for (const name of Object.keys(bad)) {
    const outcome = await e.open(name).then(async () => (await e.buffer.snapshot(e.id(name))).problem?.message, (error) => error.message);
    said.push(`${name}：${outcome}`);
    assert.match(String(outcome), why[name], name);
    assert.ok(typeof outcome === 'string' && outcome.length > 0 && !outcome.includes('\n') && outcome.length < 80, `${name}：${outcome}`);
    assert.doesNotMatch(outcome, /Error|undefined|\/Users|\/tmp/, name);
  }
  t.diagnostic(said.join('｜'));
  await e.open('好.glb');
  assert.equal((await e.call('read', { file: '好.glb' })).parts.length, 3);

  // 好好的换成坏的：说一句，原来认的还在；再换好了接着走
  await e.replace('好.glb', good.subarray(0, 100));
  const snapshot = await e.buffer.snapshot(e.id('好.glb'), { checkDisk: true });
  assert.equal(snapshot.problem.code, 'bad_file');
  assert.equal(snapshot.documents.length, 4);
  const fixed = await e.replace('好.glb', scene(ROOM.slice(0, 2)));
  assert.equal(fixed.documents.length, 3);
  assert.equal((await e.call('read', { file: '好.glb' })).parts.length, 2);
});

test('账没跟着的时候换了两份：回来照记录一版一版补，认得的还认得', async (t) => {
  const e = await env(t, { 'a.glb': scene(ROOM) });
  await e.open('a.glb');
  const lamp = readAt(lineFor((await e.call('read', { file: 'a.glb' })).parts, 'lamp'), ['a.glb']).path.join('/');
  const src = (await e.documents('a.glb')).get('model').src.slice(0, 16);
  const said = await e.comments.create(e.id('a.glb'), { anchor: '', label: 'lamp', text: '高', location: { part: lamp, src } });
  await e.behind('a.glb', [scene(ROOM, { order: [2, 0, 1] }), scene(ROOM, { order: [1, 2, 0] })]);
  const [place] = await places(e, 'a.glb', said.id);
  assert.ok(place.at?.startsWith('a.glb@3#') && place.at.includes('lamp」'), JSON.stringify(place));
  assert.notEqual(place.sure, 'guess');
  const stored = (await e.comments.thread(e.id('a.glb'), said.id)).location;
  assert.equal(stored.src, (await e.documents('a.glb')).get('model').src.slice(0, 16));
});

test('大得离谱的文件：先问大小，不整份读进来，话和差一点超的一样', async (t) => {
  const e = await env(t, { '好.glb': scene(ROOM), '巨大.glb': Buffer.alloc(0) });
  // 空洞文件，不占盘。整份读的话（过了 2 GiB）读不进来，回的是别的话。
  await truncate(join(e.checkout, '巨大.glb'), 3 * 1024 ** 3);
  await assert.rejects(e.open('巨大.glb'), { code: 'bad_file', message: '文件超过 100 MB' });
  await e.open('好.glb');
  await truncate(join(e.checkout, '好.glb'), 3 * 1024 ** 3);
  const snapshot = await e.buffer.snapshot(e.id('好.glb'), { checkDisk: true });
  assert.deepEqual(snapshot.problem, { code: 'bad_file', message: '文件超过 100 MB' });
  assert.equal(snapshot.documents.length, 4, '原来认的还在');
  const back = await e.replace('好.glb', scene(ROOM.slice(0, 2)));
  assert.equal(back.problem, null, '换回能读的：什么毛病都没有了');
  assert.equal(back.documents.length, 3);
});

test('超过 2,000 件：照开，只给整个模型', async (t) => {
  const many = Array.from({ length: 2001 }, (_, n) => [`p${n}`, n * 2]);
  const e = await env(t, { '多.glb': scene(many) });
  await e.open('多.glb');
  const got = await e.call('read', { file: '多.glb' });
  assert.deepEqual(got.parts, []);
  assert.match(got.model.over, /超过 2000 件/);
  const said = await e.comments.create(e.id('多.glb'), { anchor: '', label: '整个模型', text: '太挤', location: {} });
  assert.equal((await places(e, '多.glb', said.id))[0].at, '多.glb@1');
});

test('看就是看：随机开、读、指、转、播、说、翻旧版本，文件一个字节不变', async (t) => {
  const bytes = scene(ROOM, { clips: ['Walk'] });
  const e = await env(t, { 'a.glb': bytes });
  await e.open('a.glb');
  const before = (await stat(join(e.checkout, 'a.glb'))).mtimeMs;
  const parts = (await e.call('read', { file: 'a.glb' })).parts;
  const id = e.id('a.glb');
  const src = (await e.documents('a.glb')).get('model').src;
  const r = random(7);
  const threads = [];
  let n = 0;
  const turn = () => ({ yaw: r.next() * 6 - 3, pitch: r.next() - 0.5, dist: 5, target: [0, 0, 0] });
  const deeds = [
    () => e.open('a.glb'),
    () => e.call('read', { file: 'a.glb' }),
    () => e.ask('POST', `/files/${id}/focus`, { session: 's1', view: 'v1', n: (n += 1), visible: true, version: 1, seeing: { turn: turn(), clip: 'Walk', time: r.next() * 2 } }),
    () => e.call('focus', {}),
    () => e.call('point', { file: 'a.glb', at: r.pick(parts).at, say: '这件' }),
    async () => threads.push((await e.comments.create(id, { anchor: '', label: 'x', text: '看看', location: { part: readAt(r.pick(parts).at, ['a.glb']).path.join('/'), src: src.slice(0, 16), turn: turn() } })).id),
    async () => threads.length && e.call('reply', { file: 'a.glb', thread: r.pick(threads), text: '好' }),
    async () => threads.length && e.ask('POST', `/files/${id}/comments/resolve`, { thread: r.pick(threads), resolved: r.chance(0.5) }),
    () => e.call('threads', { file: 'a.glb', status: 'all' }),
    () => e.call('versions', { file: 'a.glb', version: 1 }),
    () => e.ask('GET', `/files/${id}/matter/${src}`),
    () => e.buffer.flush(id),
    () => e.restart().then(() => e.open('a.glb')),
  ];
  for (let i = 0; i < 120; i += 1) await r.pick(deeds)();
  await e.buffer.flush(id);
  assert.ok((await e.disk('a.glb')).equals(bytes));
  assert.equal((await stat(join(e.checkout, 'a.glb'))).mtimeMs, before);
  assert.equal((await e.call('versions', { file: 'a.glb' })).current, 1);
});

test('人正看着哪：从哪个方向、动画停在哪一刻', async (t) => {
  const e = await env(t, { 'a.glb': scene(ROOM, { clips: ['Walk'] }) });
  await e.open('a.glb');
  const res = await e.ask('POST', `/files/${e.id('a.glb')}/focus`, { session: 's1', view: 'v1', n: 1, visible: true, version: 1, seeing: { turn: { yaw: -Math.PI / 4, pitch: 0.5, dist: 3, target: [0, 0, 0] }, clip: 'Walk', time: 1.2999999 } });
  assert.equal(res.status, 200);
  const [open] = (await e.call('focus', {})).open;
  assert.deepEqual(open.seeing, { from: '左前上方', clip: 'Walk', time: 1.3, area: '-45,28.6 [Walk 1.3s]' });
  assert.equal(threeDFormat.sightForAgent({ seeing: open.seeing }, '（第 1 版）'), '从左前上方看着模型，动画停在「Walk」1.3 秒（第 1 版）');
});

test('旧原件有个总数：最近三版一定留，更早的超了就清；翻回去说没留着，版本和比较照开', async (t) => {
  const sizes = [];
  const off = registerFormat({ ...threeDFormat, name: 'three-d-small', extensions: ['.glbs'], originals: { ...threeDFormat.originals, bytes: 1 } });
  t.after(off);
  const versions = Array.from({ length: 6 }, (_, n) => scene(ROOM.map(([name, x, tall, tris]) => [name, x + n, tall, tris])));
  const e = await env(t, { 'a.glbs': versions[0] });
  await e.open('a.glbs');
  const srcs = [(await e.documents('a.glbs')).get('model').src];
  for (const bytes of versions.slice(1)) {
    await e.replace('a.glbs', bytes);
    srcs.push((await e.documents('a.glbs')).get('model').src);
  }
  const fetched = async (src) => e.ask('GET', `/files/${e.id('a.glbs')}/matter/${src}`);
  for (const [n, src] of srcs.entries()) {
    const res = await fetched(src);
    sizes.push(res.status);
    if (n < 3) assert.deepEqual(await res.json(), { error: { code: 'not_found', message: '那一版的模型没留着' } });
  }
  assert.deepEqual(sizes, [404, 404, 404, 200, 200, 200]);
  await e.restart();
  await e.open('a.glbs');
  assert.equal((await e.buffer.snapshot(e.id('a.glbs'))).problem, null); // 没留着旧原件不算坏了
  assert.equal((await e.call('versions', { file: 'a.glbs', version: 1 })).parts.length, 3);
  assert.equal((await e.call('compare', { file: 'a.glbs', from: 1, to: 6 })).changed.length, 3);
  // 换回清掉过的那一份：原件又留下了
  await e.replace('a.glbs', versions[0]);
  assert.equal((await fetched(srcs[0])).status, 200);
});

test('清旧原件：撤、重做还回得去的那几份不清；换过原件以后那几步回不去了，就照总数清', async (t) => {
  const made = Array.from({ length: 5 }, (_, n) => scene(ROOM.map(([name, x, tall, tris]) => (name === 'chair' ? [name, x + n / 4, tall, n === 3 ? tris * 200 : tris] : [name, x, tall, tris]))));
  const [small, large] = [made[0].length, made[3].length];
  const bytes = small * 3 + 64;
  assert.ok(small + large > bytes);
  const off = registerFormat({ ...threeDFormat, name: 'three-d-small', extensions: ['.glbs'], originals: { ...threeDFormat.originals, bytes } });
  t.after(off);
  const e = await env(t, { 'a.glbs': made[0] });
  await e.open('a.glbs');
  const id = e.id('a.glbs'), srcOf = async () => (await e.documents('a.glbs')).get('model').src;
  const srcs = [await srcOf()];
  for (const one of made.slice(1, 4)) {
    await e.replace('a.glbs', one);
    srcs.push(await srcOf());
  }
  let n = 0;
  const ask = async (route, body) => {
    const answer = await (await e.ask('POST', `/files/${id}/${route}`, { session: 's1', stack: 'st', ...body })).json();
    assert.equal(answer.error, undefined, answer.error?.message);
    return answer;
  };
  const act = async (body) => ask('act', { writeId: `w-${(n += 1)}`, src: await srcOf(), ...body });
  const kept = async () => Promise.all(srcs.map((src) => stat(join(e.state, 'files', id, 'matter', src)).then(() => true, () => false)));

  for (const version of [3, 2, 1]) await ask('history/restore', { version, current: (await e.buffer.snapshot(id)).version });
  await e.buffer.flush(id);
  const documents = await e.documents('a.glbs'), part = [...labelsOf(documents)].find(([, { label }]) => label === 'lamp')[0], data = documents.get(part); // 几份里都一样的那一件
  await e.buffer.write(id, [{ op: 'set', path: part, data: { ...data, move: [0, 1, 0] } }], { actor: 'agent', session: 's2' });
  await e.buffer.flush(id);
  await e.replace('a.glbs', made[0]); // 原件没换，只是改动没了：先前的步都还在
  assert.deepEqual(await kept(), [true, true, true, true]);
  for (const src of [srcs[1], srcs[2], srcs[3]]) {
    const { undone } = await act({ do: 'undo' });
    assert.deepEqual([undone.done, undone.skipped], [true, []]);
    assert.equal(await srcOf(), src);
  }
  await act({ do: 'redo' });
  await e.restart(); // 账照记录重建的，也说得出还要哪几份
  await e.open('a.glbs');
  await act({ do: 'redo' });
  assert.equal(await srcOf(), srcs[1]);
  await e.buffer.flush(id);
  await e.replace('a.glbs', made[4]); // 真换了原件：哪一步都回不到从前那几份了
  assert.deepEqual(await kept(), [false, true, true, false]);
});

test('正有人读着原件（排着队等画的已经拿到了路径）：换版也不清，读完下一次换版再清', async (t) => {
  const off = registerFormat({ ...threeDFormat, name: 'three-d-small', extensions: ['.glbs'], originals: { ...threeDFormat.originals, bytes: 1 } });
  t.after(off);
  const versions = Array.from({ length: 6 }, (_, n) => scene(ROOM.map(([name, x, tall, tris]) => [name, x + n, tall, tris])));
  const e = await env(t, { 'a.glbs': versions[0] });
  await e.open('a.glbs');
  const first = (await e.documents('a.glbs')).get('model').src;
  const held = await e.buffer.original(e.id('a.glbs'), first, async (path) => {
    for (const bytes of versions.slice(1, 5)) await e.replace('a.glbs', bytes);
    assert.ok((await readFile(path)).equals(versions[0]), '还在读的那一份原件还在');
    return path;
  });
  await e.replace('a.glbs', versions[5]);
  await assert.rejects(stat(held), { code: 'ENOENT' }, '读完了，下一次换版清掉');
});

test('页面取原件：先打开再回。回完了原件才被删，照样读得完；找到以后、打开之前没了，照没有这一块回；中途不要了，句柄关掉', async (t) => {
  const bytes = scene(ROOM);
  const e = await env(t, { 'a.glb': bytes });
  await e.open('a.glb');
  const src = (await e.documents('a.glb')).get('model').src;
  const kept = join(e.state, 'files', e.id('a.glb'), 'matter', src);
  const fetched = () => e.ask('GET', `/files/${e.id('a.glb')}/matter/${src}`);

  const gone = await fetched();
  unlinkSync(kept);
  assert.ok(Buffer.from(await gone.arrayBuffer()).equals(bytes));
  await writeFile(kept, bytes);

  const handles = [], real = fsPromises.open;
  let before = () => {};
  t.mock.method(fsPromises, 'open', async (path, ...more) => {
    if (path !== kept) return real(path, ...more);
    await before();
    const handle = await real(path, ...more);
    handles.push(handle);
    return handle;
  });
  syncBuiltinESMExports();
  t.after(() => {
    t.mock.restoreAll();
    syncBuiltinESMExports();
  });
  const cut = await fetched();
  assert.equal(handles.length, 1);
  await cut.body.cancel();
  for (let n = 0; n < 100 && handles[0].fd !== -1; n += 1) await new Promise((done) => setImmediate(done));
  assert.equal(handles[0].fd, -1, '不要了的那一次没关句柄');

  before = () => unlinkSync(kept);
  const late = await fetched();
  assert.equal(late.status, 404);
  assert.deepEqual(await late.json(), { error: { code: 'not_found', message: '那一版的模型没留着' } });
});

test('预算够的全留着', async (t) => {
  const root = await tempDir(), matter = matterFor(root);
  const keys = [];
  for (let n = 0; n < 8; n += 1) keys.push(await matter.put('f', Buffer.alloc(100, n)));
  keys.reverse();
  assert.equal(await matter.trim('f', keys, { keep: 3, bytes: 700 }), 0);
  assert.equal(await matter.trim('f', keys, { keep: 3, bytes: 450 }), 3);
  assert.deepEqual(await matter.missing('f', keys), keys.slice(5));
  assert.equal(await matter.trim('f', keys, { keep: 3, bytes: 0 }), 2);
  assert.deepEqual(await matter.missing('f', keys), keys.slice(3));
});

test('递库：名单上的几份，裸名换成相对地址，压过、长缓存；别的没有', async (t) => {
  const e = await env(t, {});
  const root = await tempDir();
  await writeFile(join(root, 'package.json'), '{"type":"module"}');
  let total = 0;
  for (const path of [...SCRIPTS, ...DECODERS]) {
    const res = await e.ask('GET', `/libs/three/${THREE}/${path}`);
    assert.equal(res.status, 200, path);
    assert.equal(res.headers.get('content-encoding'), 'gzip');
    assert.equal(res.headers.get('cache-control'), 'public, max-age=31536000, immutable');
    assert.equal(res.headers.get('content-type'), path.endsWith('.wasm') ? 'application/wasm' : 'text/javascript; charset=utf-8');
    const packed = Buffer.from(await res.arrayBuffer());
    assert.equal(res.headers.get('content-length'), String(packed.length));
    total += packed.length;
    const bytes = gunzipSync(packed);
    assert.doesNotMatch(path.endsWith('.js') ? bytes.toString() : '', /\bfrom\s*['"]three['"]/, path);
    await mkdir(dirname(join(root, path)), { recursive: true });
    await writeFile(join(root, path), bytes);
  }
  t.diagnostic(`${SCRIPTS.length + DECODERS.length} 份，gzip 后 ${total} 字节`);
  // 照递出去的样子从头载得进来：相对地址都指得到
  for (const path of SCRIPTS) await import(pathToFileURL(join(root, path)).href);
  for (const path of ['three/0.188.0/package.json', 'three/0.187.0/build/three.module.js', 'three/0.188.0/build/three.cjs', 'three/0.188.0/examples/jsm/loaders/../../../package.json', 'three/0.188.0/build%2Fthree.module.js', 'gltf-transform/x.js', '']) {
    assert.equal((await e.ask('GET', `/libs/${path}`)).status, 404, path);
  }
});

test('模块起来时登记 .glb，停了取消', async () => {
  const root = await tempDir();
  const { coda } = mockCoda({ state: join(root, 'state') });
  const known = () => formatFor('a.glb')?.name;
  assert.equal(known(), undefined);
  await activate(coda, { livePort: 0 });
  try {
    assert.equal(known(), 'three-d');
  } finally {
    await deactivate();
  }
  assert.equal(known(), undefined);
});

test('比两版只看值：读记录拼回来的键序不同，不算变了', () => {
  const model = { src: 'x', by: '', name: '', clips: [], tris: 4, parts: 1, box: { center: [0, 0, 0], size: [1, 1, 1] } };
  const part = { name: 'a', up: null, at: 0, nodes: [0], box: { center: [0, 0, 0], size: [1, 1, 1] }, tris: 4, bone: false, count: 0, lacks: [] };
  const turned = (data) => ({ ...data, box: { size: data.box.size, center: data.box.center } });
  const before = new Map([['model', model], ['parts/0', part]]), after = new Map([['model', turned(model)], ['parts/0', turned(part)]]);
  assert.deepEqual(threeDFormat.compareForAgent(before, after), { added: [], unsure: [], changed: [] });
});
