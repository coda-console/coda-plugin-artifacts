// 三维画图的台面（plugin/lib/three-d/desk.mjs）和进程（child.mjs）真的起来跑：画得出、不画两遍、坏文件、超大、画到一半被杀、喊停。
// 排队和各种先后在公用的台面里（image-desk.test.mjs 考它）。
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import test, { after } from 'node:test';
import { deskFor } from '../plugin/lib/three-d/desk.mjs';
import { readGlb } from '../plugin/lib/three-d/glb.mjs';
import { tableOf } from '../plugin/lib/three-d/parts.mjs';
import { headOf } from '../plugin/lib/image/head.mjs';
import { shelfAt } from '../plugin/lib/matter.mjs';
import { glb } from './fixtures/three-d/make.mjs';
import { mockCoda, tempDir } from './support/mock-coda.mjs';
import { model, skip, square } from './support/three-d-draw.mjs';

const sha = (bytes) => createHash('sha256').update(bytes).digest('hex');
const robot = new URL('./fixtures/three-d/robot.glb', import.meta.url);
const desks = [];
after(() => Promise.all(desks.map((desk) => desk.close())));

/** 一个台子：原件放在 `dir`，画好的放在 `store`。 */
async function setup(options) {
  const dir = await tempDir(), { host } = mockCoda({ state: dir }), store = shelfAt(join(dir, 'made')), children = [];
  const notes = [];
  const desk = deskFor({ spawn: async (...args) => children[children.push(await host.spawn(...args)) - 1] }, { note: (said) => notes.push(said), ...options });
  desks.push(desk);
  const paths = new Map(), source = async (key) => paths.get(key);
  /** 放进一份文件 → 它的零件表。`claim`：假称是这个哈希。 */
  const put = async (bytes, claim) => {
    const src = claim ?? sha(bytes), path = join(dir, `${paths.size}.glb`);
    await writeFile(path, bytes);
    paths.set(src, path);
    const read = readGlb(bytes);
    return read.problem ? new Map([['model', { src, clips: [] }]]) : tableOf(read.json, { src });
  };
  const look = (documents, how) => desk.look({ documents, source, store, ...how });
  const made = () => readdir(store.dir).catch(() => []);
  return { desk, store, children, notes, put, look, made };
}
/** 进程退干净了没有。 */
const gone = (child) => Promise.race([child.exited.then(() => true), new Promise((resolve) => setTimeout(resolve, 5000, false).unref())]);

test('画得出一张 PNG；同一眼不画两遍；换个看法才另画', { skip }, async () => {
  const world = await setup(), documents = await world.put(await readFile(robot));
  const first = await world.look(documents);
  assert.deepEqual([first.w, first.h], [1024, 804]);
  const head = headOf(await readFile(world.store.path(first.key)));
  assert.deepEqual([head.kind, head.w, head.h], ['png', 1024, 804]);
  world.children[0].kill('SIGKILL'); // 再要画就得另起一个进程
  await world.children[0].exited;
  assert.deepEqual(await world.look(documents), first);
  assert.equal(world.children.length, 1);
  const other = await world.look(documents, { area: '左 [Walking 0.5s]' });
  assert.notEqual(other.key, first.key);
  assert.equal(world.children.length, 2);
});

test('坏文件各回一句话，进程接着画下一张', { skip }, async () => {
  const world = await setup(), whole = await readFile(robot);
  const bad = async (bytes, message, claim) => assert.rejects(world.look(await world.put(bytes, claim)), { code: 'bad_file', message });
  await bad(whole.subarray(0, 1000), /长度和里面写的对不上/);
  await bad(glb({ asset: { version: '2.0' }, buffers: [{ byteLength: 12, uri: 'a.bin' }] }), /引用了别的文件/);
  await bad(model((add) => add('q', square(), { indices: [0, 1, 9, 0, 2, 3] })), /不存在的顶点/);
  await bad(Buffer.concat([whole, Buffer.alloc(4)]), /原件和编号对不上/, 'a'.repeat(64));
  assert.deepEqual(await world.made(), [], '没画成的不留东西');
  assert.equal((await world.look(await world.put(whole))).w, 1024);
  assert.equal(world.children.length, 1);
});

test('超过内存上限：说太大，不留半张图', { skip }, async () => {
  const world = await setup({ megabytes: { three: 80 } }), documents = await world.put(await readFile(robot));
  await assert.rejects(world.look(documents), { code: 'too_large', message: /这个模型太大/ });
  assert.ok(await gone(world.children[0]));
  assert.deepEqual(await world.made(), []);
});

test('画到一半进程被杀：回一句话，不留半张图、不留进程；下一次照画', { skip }, async () => {
  const world = await setup(), documents = await world.put(await readFile(robot));
  let steps = 0;
  const progress = () => {
    if (++steps === 1) world.children[0].kill('SIGKILL');
  };
  await assert.rejects(world.look(documents, { progress }), { code: 'unavailable', message: /没画成/ });
  assert.ok(steps >= 1);
  assert.ok(await gone(world.children[0]));
  assert.deepEqual(await world.made(), []);
  assert.equal((await world.look(documents)).w, 1024);
  assert.equal(world.children.length, 2);
});

test('画到一半不要了：停下、不留东西，同一个进程接着干', { skip }, async () => {
  const world = await setup(), documents = await world.put(await readFile(robot)), stop = new AbortController();
  await assert.rejects(world.look(documents, { signal: stop.signal, progress: () => stop.abort() }), { name: 'AbortError' });
  assert.deepEqual(await world.made(), []);
  assert.equal((await world.look(documents, { area: '背' })).w, 1024);
  assert.equal(world.children.length, 1);
});

test('关掉台面：进程跟着走，正在画的回一句话', { skip }, async () => {
  const world = await setup(), documents = await world.put(await readFile(robot));
  let closing;
  await assert.rejects(world.look(documents, { progress: () => (closing ??= world.desk.close()) }), { code: 'unavailable', message: /插件正在关/ });
  await closing;
  for (const child of world.children) assert.ok(await gone(child));
  assert.deepEqual(await world.made(), []);
});
