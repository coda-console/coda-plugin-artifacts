// 三维的小图：首页和白板卡面照磁盘上那个文件画一张（formats/three-d.mjs 的 face），走图片那条现成的路。
import assert from 'node:assert/strict';
import { mkdir, realpath, rename, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';
import { activate, deactivate } from '../plugin/main.mjs';
import { fileIdOf } from '../plugin/lib/files.mjs';
import { threeDFormatOn } from '../plugin/lib/formats/three-d.mjs';
import { headOf } from '../plugin/lib/image/head.mjs';
import { sharedMade } from '../plugin/lib/matter.mjs';
import { ARTIFACT_KIND } from '../plugin/lib/protocols.mjs';
import { deskFor } from '../plugin/lib/three-d/desk.mjs';
import { builder } from './fixtures/three-d/make.mjs';
import { mockCoda, request, tempDir, workspaceOf } from './support/mock-coda.mjs';
import { model, skip, square } from './support/three-d-draw.mjs';

const BOARD = '板.board.json';
const EMPTY = JSON.stringify({ format: 'open-artifacts-whiteboard', version: 1, title: '板', items: [] });
const painted = (color) => model((add) => add('q', square(), { color }));
const RED = () => painted([255, 0, 0]);

async function env(t, files) {
  const root = await tempDir(), state = join(root, 'state'), work = join(root, 'work');
  await Promise.all([mkdir(state), mkdir(work)]);
  for (const [name, bytes] of Object.entries(files)) await writeFile(join(work, name), bytes);
  const mock = mockCoda({ state, threads: { s1: workspaceOf(work) } });
  await activate(mock.coda, { livePort: 0 });
  t.after(deactivate);
  const real = await realpath(work);
  const post = async (service, route, body) => request(mock.services.get(service), 'POST', route, body);
  return {
    mock, state, work, real, post,
    thumbs: async (paths) => (await (await post('boards', '/thumbs', { session: 's1', paths })).json()).thumbs,
    async replace(name, bytes) {
      await writeFile(join(work, `${name}.new`), bytes);
      await rename(join(work, `${name}.new`), join(work, name));
    },
  };
}
const webpOf = (picture) => headOf(Buffer.from(picture.slice('data:image/webp;base64,'.length), 'base64'));

test('首页要一张 .glb 的小图：画得出，是没有图底那条字的 WebP；换掉文件小图跟着换', { skip }, async (t) => {
  const e = await env(t, { 'a.glb': RED() });
  const [first] = await e.thumbs(['a.glb']);
  assert.match(first.picture, /^data:image\/webp;base64,/);
  assert.deepEqual([webpOf(first.picture).kind, webpOf(first.picture).w, webpOf(first.picture).h], ['webp', 480, 480]);
  await e.replace('a.glb', painted([0, 0, 255]));
  const [next] = await e.thumbs(['a.glb']);
  assert.notEqual(next.picture, first.picture);
});

test('白板上的卡面：要多大画多大', { skip }, async (t) => {
  const e = await env(t, { 'a.glb': RED(), [BOARD]: EMPTY });
  await e.mock.invoke(ARTIFACT_KIND, 'read', { file: BOARD }, 's1');
  const board = fileIdOf(e.real, BOARD);
  const ask = { session: 's1', view: 'v-one', path: 'a.glb', width: 512, height: 256, dark: false };
  const face = await (await e.post('files', `/files/${board}/face`, ask)).json();
  assert.deepEqual([face.kind, face.format, face.width, face.height], ['pixels', 'three-d', 512, 256], JSON.stringify(face));
});

test('画到一半换掉文件：说这会儿取不了，下次再要画得出来', { skip }, async (t) => {
  const dir = await tempDir(), { host } = mockCoda({ state: dir }), file = join(dir, 'a.glb');
  const desk = deskFor(host);
  t.after(() => desk.close());
  await writeFile(file, RED());
  // 改名换上：两份一样大，原地写要靠盘上的时间够细才认得出。
  let swap = async () => {
    await writeFile(`${file}.new`, painted([0, 255, 0]));
    await rename(`${file}.new`, file);
  };
  const format = threeDFormatOn({ ...desk, look: async (input) => (await swap(), desk.look(input)) }, { made: sharedMade(dir) });
  const face = () => format.face({ real: file, width: 128, height: 128 });
  await assert.rejects(face(), { code: 'unavailable' });
  swap = async () => {};
  assert.equal((await face()).width, 128);
});

test('画不了的说一句：坏文件、要摆的顶点超过电脑那条线（不起进程）', { skip }, async () => {
  const dir = await tempDir(), file = join(dir, 'a.glb'), asked = [];
  const format = threeDFormatOn({ look: async (input) => (asked.push(input), { key: 'a'.repeat(64), w: 4, h: 4 }) }, { made: {} });
  const code = () => format.face({ real: file, width: 128, height: 128 }).then(() => 'ok', (error) => error.code);
  await writeFile(file, 'broken');
  assert.equal(await code(), 'bad_file');
  const b = builder(), points = new Float32Array(100_000 * 3);
  const mesh = b.mesh([{ attributes: { POSITION: b.accessor(points, 5126, 'VEC3', { min: [0, 0, 0], max: [0, 0, 0] }) } }]);
  b.roots(...Array.from({ length: 200 }, (_, n) => b.node({ name: `n${n}`, mesh })));
  await writeFile(file, b.bytes());
  assert.equal(await code(), 'too_large');
  assert.deepEqual(asked, []);
  // 画得了的：排在最后、不带图底那条字。
  await writeFile(file, RED());
  assert.equal(await code(), 'ok');
  assert.deepEqual(asked.map(({ last, bare, as, width, height }) => [last, bare, as, width, height]), [[true, true, 'webp', 128, 128]]);
});

test('助手的看一眼排在小图前面', { skip }, async (t) => {
  const dir = await tempDir(), { host } = mockCoda({ state: dir }), made = sharedMade(dir), file = join(dir, 'a.glb');
  const desk = deskFor(host);
  t.after(() => desk.close());
  await writeFile(file, RED());
  const inputs = [];
  await threeDFormatOn({ look: async (input) => (inputs.push(input), { key: 'a'.repeat(64), w: 4, h: 4 }) }, { made }).face({ real: file, width: 64, height: 64 });
  const [card] = inputs, order = [], done = [];
  const ask = (name, more) => done.push(desk.look({ documents: card.documents, source: card.source, store: made, ...more }).then(() => order.push(name)));
  // 手上先占着一张，小图和看一眼都排在它后面；先来的小图要等看一眼画完。
  ask('手上这张', { area: '左' });
  ask('小图', { width: 96, height: 96, as: 'webp', bare: true, last: true });
  ask('看一眼', { area: '右' });
  await Promise.all(done);
  assert.deepEqual(order, ['手上这张', '看一眼', '小图']);
});
