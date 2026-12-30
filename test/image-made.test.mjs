// 页面要裁过的照片块、要一个颜色时，模块这一侧怎么核对、怎么交给台面（serve.mjs 的 made）。台面是假的，只记下交给它什么；真的算在 image-child.test.mjs。
import assert from 'node:assert/strict';
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';
import { problemOf } from '../plugin/lib/image/doc.mjs';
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

test('底色换到这张图的色彩空间，和字的颜色是同一个算法', async () => {
  const dir = await tempDir(), path = join(dir, 'a.png');
  await writeFile(path, make({ w: 4, h: 4, data: new Uint8ClampedArray(64).fill(255) }, { icc: iccOf() }));
  const serve = await serveOn({}), hand = { id: 'f', store: {}, source: async () => path, held: async () => null, from: (_, run) => run(async () => path) };
  const { color } = await serve.made({ do: 'color', src: SRC, color: '#ff2200' }, documentsOf({ space: 'other' }), hand);
  assert.deepEqual(color, colorIn('#ff2200', profileOf(iccOf())));
  assert.notDeepEqual(color, [255, 34, 0]);
});
