// 三维的页面那一头：零件表跟着快照和事件走，原件收成一块、边收边报进度，三维的库一起开始取，批注位置的换写。
import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as served from '../plugin/lib/libs.mjs';
import { connectParts, loaderOf, SCRIPTS, THREE } from '../plugin/view/host/capabilities/parts.mjs';
import { modelPlaces } from '../plugin/view/host/formats/three-d.mjs';

const snapshot = (seq, version, documents) => ({ type: 'snapshot', epoch: 'e', seq, version, documents: Object.entries(documents).map(([path, data]) => ({ path, data })) });
const change = (seq, version, changes) => ({ type: 'change', epoch: 'e', seq, version, changes });
const parts = (more = {}) => connectParts({ id: 'f1', code: {}, ...more });

test('要取的脚本和模块递的是同一份', () => {
  assert.equal(THREE, served.THREE);
  assert.deepEqual([...SCRIPTS].sort(), [...served.SCRIPTS].sort());
});

test('库的脚本一起开始取；取齐了各归各位；一份没取到就抛一句话，下回重新取', async () => {
  const waiting = [];
  let asked = [];
  const libs = loaderOf((address) => new Promise((resolve, reject) => {
    asked.push(address);
    waiting.push({ address, resolve, reject });
  }));
  const first = libs();
  assert.equal(asked.length, SCRIPTS.length, '没等谁回来就全发出去了');
  assert.ok(asked.every((one) => one.includes(`/libs/three/${served.THREE}/`)));
  waiting.splice(0).forEach((one, at) => (at === 3 ? one.reject(new Error('断了')) : one.resolve({})));
  await assert.rejects(first, (error) => /三维的库没取到/.test(error.message));
  asked = [];
  const second = libs();
  for (const one of waiting.splice(0)) {
    const name = one.address.split('/').pop();
    one.resolve(name === 'three.module.js' ? { marker: 'three' } : name === 'DRACOLoader.js' ? { DRACOLoader: 'D', DRACO_GLTF_CONFIG: 'C' } : { [name.replace('.js', '')]: name, MeshoptDecoder: name });
  }
  const got = await second;
  assert.equal(asked.length, SCRIPTS.length);
  assert.equal(got.three.marker, 'three');
  assert.deepEqual([got.GLTFLoader, got.DRACOLoader, got.DRACO_GLTF_CONFIG, got.KTX2Loader, got.MeshoptDecoder], ['GLTFLoader.js', 'D', 'C', 'KTX2Loader.js', 'meshopt_decoder.module.js']);
  assert.equal(await libs(), got, '整个页面取一次');
});

test('零件表跟着快照和改动走：没变不叫人，旧的序号不收，只换版本号时还是原来那一张', () => {
  const { capability, take } = parts();
  let told = 0;
  capability.onChange(() => (told += 1));
  assert.equal(capability.ready(), false);
  take(snapshot(1, 1, { model: { src: 'a' }, 'parts/1': { name: '腿' }, 'parts/2': { name: '面' } }));
  assert.deepEqual([capability.ready(), capability.version(), capability.table().size, told], [true, 1, 3, 1]);
  const before = capability.table();
  take(snapshot(2, 1, { model: { src: 'a' }, 'parts/1': { name: '腿' }, 'parts/2': { name: '面' } }));
  assert.equal(told, 1);
  take(change(3, 2, {}));
  assert.deepEqual([capability.version(), told, capability.table() === before], [2, 2, true]);
  take(change(4, 3, { 'parts/2': null, model: { src: 'b' } }));
  assert.deepEqual([capability.version(), capability.table().size, capability.table().get('model').src, told], [3, 2, 'b', 3]);
  take(change(2, 9, { model: { src: '旧的' } }));
  assert.deepEqual([capability.version(), capability.table().get('model').src, told], [3, 'b', 3]);
});

const answered = (chunks, headers = {}) => new Response(new ReadableStream({
  start(controller) {
    for (const one of chunks) controller.enqueue(Uint8Array.from(one));
    controller.close();
  },
}), { headers });

test('原件：按哈希取，边收边报；回答说了多大和没说，收到的都是那些字节', async () => {
  for (const headers of [{ 'content-length': '5' }, {}]) {
    const asked = [], steps = [];
    const { capability } = parts({ ask: async (address) => (asked.push(address), answered([[1, 2], [3, 4, 5]], headers)) });
    const got = await capability.matter('abc', { signal: new AbortController().signal, progress: (...now) => steps.push(now) });
    assert.match(asked[0], /files\/files\/f1\/matter\/abc$/);
    assert.equal(got.byteLength, 5);
    assert.deepEqual([...new Uint8Array(got)], [1, 2, 3, 4, 5]);
    const total = Number(headers['content-length'] ?? 0);
    assert.deepEqual(steps, [[2, total], [5, total]]);
  }
});

test('原件取不到：模块说的话照样带出来；连不上是「模型没取到」；不要了照原样抛', async () => {
  const ask = (answer) => parts({ ask: async (_, { signal }) => (signal.throwIfAborted(), answer()) }).capability;
  const run = (capability, signal = new AbortController().signal) => capability.matter('abc', { signal, progress() {} });
  await assert.rejects(run(ask(() => Response.json({ error: { code: 'not_found', message: '那一版的模型没留着' } }, { status: 404 }))), /那一版的模型没留着/);
  await assert.rejects(run(ask(() => { throw new TypeError('fetch failed'); })), /模型没取到：连不上插件/);
  await assert.rejects(run(ask(() => answered([[1]])), AbortSignal.abort()), (error) => error.name === 'AbortError');
});

test('批注位置的换写：整个模型是空串，指着一件或一点是那一段本身', () => {
  assert.equal(modelPlaces.shown({ part: 'model' }), '');
  assert.equal(modelPlaces.shown(undefined), '');
  assert.deepEqual(modelPlaces.stored(''), { part: 'model' });
  for (const location of [{ part: 'parts/3', src: '0123456789abcdef' }, { part: 'model', point: [1, 2, 3], normal: [0, 0, 1] }, { part: 'parts/3', clip: 'Walking', time: 0.8 }]) {
    assert.deepEqual(modelPlaces.stored(modelPlaces.shown(location)), location);
  }
});
