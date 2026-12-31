// 页面要裁过的照片块、要一个颜色时，模块这一侧怎么核对、怎么交给台面（serve.mjs 的 made）。台面是假的，只记下交给它什么；真的算在 image-child.test.mjs。
import assert from 'node:assert/strict';
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';
import { problemOf } from '../plugin/lib/image/doc.mjs';
import { tilted } from '../plugin/lib/image/frame.mjs';
import { colorIn, profileOf } from '../plugin/lib/image/icc.mjs';
import { make } from '../plugin/lib/image/png.mjs';
import * as served from '../plugin/lib/image/serve.mjs';
import { iccOf } from './support/image-files.mjs';
import { another } from './support/image-world.mjs';
import { tempDir } from './support/mock-coda.mjs';

const SRC = 'c'.repeat(64);
/** `frame` 这份文档还不收的时候，换一份收得下 box、pose 的 doc.mjs。 */
async function serveOn(desk) {
  if (problemOf('frame', { pose: { turn: 1 } }) === undefined) return served.serveOn(desk);
  const doc = await another('doc.mjs', [['export function problemOf(path, data) {', "export function problemOf(path, data) {\n  if (path === 'frame') return Object.keys(data).every((key) => data[key] && typeof data[key] === 'object') ? undefined : '不对';"]]);
  return (await another('serve.mjs', [], { './doc.mjs': doc.url })).serveOn(desk);
}
const documentsOf = (more) => new Map([['canvas', { v: 1, w: 3000, h: 1500, src: SRC, kind: 'png', space: 'srgb', ...more }]]);

test('裁过的照片块：格子照平面里四边以内那一块数；没给 box、pose 的，交给台面的一样不多', async () => {
  const asked = [], serve = await serveOn({ tiles: async ({ canvas, source, store, signal, ...rest }) => (asked.push(rest), { tiles: [] }) });
  const hand = { id: 'f', store: {}, held: async () => null, from: (_, run) => run(async () => '') }, made = (body) => serve.made({ do: 'tiles', src: SRC, n: 1, ...body }, documentsOf(), hand);
  await made({ tiles: [[2, 1]] });
  await made({ tiles: [[1, 2]], pose: { turn: 1 } });
  await made({ n: 512, tiles: [[0, 0]], box: { at: [0, 0], size: [5000, 20], tilt: 0 } });
  await made({ tiles: [[4, 0]], slot: 's', box: { at: [0, 0], size: [5000, 20], tilt: 0 } });
  assert.deepEqual(asked, [
    { tiles: [[2, 1]], n: 1 }, { tiles: [[1, 2]], n: 1, pose: { turn: 1 } }, { tiles: [[0, 0]], n: 512, box: { at: [0, 0], size: [5000, 20], tilt: 0 } },
    { tiles: [[4, 0]], n: 1, slot: 'f s', box: { at: [0, 0], size: [5000, 20], tilt: 0 } },
  ]);
  for (const body of [{ tiles: [[2, 1]], pose: { turn: 1 } }, { tiles: [[1, 2]] }, { tiles: [[4, 1]], box: { at: [0, 0], size: [5000, 20], tilt: 0 } }]) await assert.rejects(made(body), { code: 'invalid' }, JSON.stringify(body));
});

test('助手问歪几度：框照整份裁剪换过去；四边加过边的只换角度；框里放不下照片的、量不准的都是空', async () => {
  const hand = { id: 'f', store: {}, from: (_, run) => run(async () => '') }, ask = async (level, frame) => {
    const documents = documentsOf();
    if (frame) documents.set('frame', frame);
    return (await serveOn({ level: async () => ({ level }) })).level(documents, hand);
  };
  const found = { tilt: 15, along: 'vertical' }, at = { w: 3000, h: 1500 }, box = { at: [100, 100], size: [800, 600], tilt: 2 };
  for (const frame of [undefined, { pose: { turn: 1 } }, { box }]) assert.deepEqual(await ask(found, frame), { ...found, box: tilted(at, frame, 15) });
  assert.deepEqual(await ask(found, { box, pad: [0, 0, 5, 0] }), { ...found, box: { ...box, tilt: 15 } });
  assert.equal(await ask(found, { box: { at: [0, 0], size: [3000, 20], tilt: 0 } }), null);
  assert.equal(await ask(null, { box }), null);
});

test('自动摆平：框和朝向核对过才交给台面；问换掉的那张旧图，答的是旧的那张；没有的图、写坏的框不收', async () => {
  const asked = [], OLD = 'd'.repeat(64), path = join(await tempDir(), 'old.png');
  await writeFile(path, make({ w: 40, h: 30, data: new Uint8ClampedArray(4800).fill(255) }));
  const serve = await serveOn({ level: async ({ canvas, source, store, signal, ...rest }) => (asked.push([canvas.src, canvas.w, await source(canvas.src), rest]), { level: null }) });
  const hand = { id: 'f', store: {}, held: async (src) => (src === OLD ? path : null), source: async () => '留着的', from: (_, run) => run(async () => '现在的') };
  const ask = (body, more) => serve.made({ do: 'level', src: SRC, ...body }, documentsOf(more), hand), box = { at: [5, 6], size: [30, 20], tilt: 1.5 };
  for (const body of [{}, { box, pose: { turn: 1 } }, { src: OLD, box }]) assert.deepEqual(await ask(body), { level: null });
  assert.deepEqual(asked, [[SRC, 3000, '现在的', {}], [SRC, 3000, '现在的', { box, pose: { turn: 1 } }], [OLD, 40, '留着的', { box }]]);
  for (const body of [{ src: 'e'.repeat(64) }, { src: undefined }, { box: { ...box, tilt: 60 } }, { pose: { turn: 9 } }, { box: null }]) await assert.rejects(ask(body), { code: 'invalid' }, JSON.stringify(body));
  assert.equal(asked.length, 3);
});

test('底色换到这张图的色彩空间，和字的颜色是同一个算法', async () => {
  const dir = await tempDir(), path = join(dir, 'a.png');
  await writeFile(path, make({ w: 4, h: 4, data: new Uint8ClampedArray(64).fill(255) }, { icc: iccOf() }));
  const serve = await serveOn({}), hand = { id: 'f', store: {}, source: async () => path, held: async () => null, from: (_, run) => run(async () => path) };
  const { color } = await serve.made({ do: 'color', src: SRC, color: '#ff2200' }, documentsOf({ space: 'other' }), hand);
  assert.deepEqual(color, colorIn('#ff2200', profileOf(iccOf())));
  assert.notDeepEqual(color, [255, 34, 0]);
});
