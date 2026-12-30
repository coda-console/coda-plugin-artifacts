// 页面要哪几块原图（pieces.ts）：同一格只要一次；裁过以后整块落在照片外面的不要、也不等。模块是假的，照接口收和拒。
import assert from 'node:assert/strict';
import test from 'node:test';
import * as geometry from '../plugin/lib/image/frame.mjs';
import { createPieces } from '../vendor/open-artifacts/packages/image-editor/src/pieces.ts';
import { png } from './support/image-fake.mjs';

const SRC = 'a'.repeat(64);
// 页面解图前要问一下屏幕认不认得 P3：这里当认不得。
globalThis.document ??= { createElement: () => ({ getContext: () => null }) };
const turns = async (n = 20) => { for (let i = 0; i < n; i += 1) await new Promise(setImmediate); };
/** 页面解 PNG 走流，回话要过几拍：等到 `done` 为止，不按毫秒。 */
async function until(done, why) {
  for (let i = 0; i < 2000 && !done(); i += 1) await new Promise(setImmediate);
  assert.ok(done(), why);
}

/** 假模块：`refuse` 收一趟请求，回真模块会拒的话就抛；别的照要的几格回不透明的小块。`gate`：头一趟先扣住。 */
function module_({ w, h }, { gate, refuse = () => null } = {}) {
  const asked = [];
  const tile = png({ w: 4, h: 4, data: new Uint8Array(64).fill(255) });
  return {
    asked,
    layers: {
      page: 'p-one',
      code: { frame: geometry },
      async made(body) {
        if (body.do !== 'tiles') return {};
        asked.push({ n: body.n, tiles: body.tiles, cut: Boolean(body.box || body.pose) });
        if (asked.length === 1) await gate;
        const no = refuse(body);
        if (no) throw Object.assign(new Error(no), { code: 'invalid' });
        if (new Set(body.tiles.map(String)).size < body.tiles.length) throw Object.assign(new Error('tiles 里同一块写了两次'), { code: 'invalid' });
        return { tiles: body.tiles.map((one) => ({ tile: one, key: 'k' })) };
      },
      bytes: async () => tile,
    },
  };
}

function piecesOn(t, fake, budget = 64e6) {
  const failed = [];
  const pieces = createPieces({ layers: fake.layers, budget, arrived() {}, failed: (why) => failed.push(why) });
  t.after(() => pieces.stop());
  return { pieces, failed };
}

test('画面要的和裁剪小图要的同一格：一趟里只写一次，画面要的排在前头；断了线再试，没有一格被拒掉', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const canvas = { src: SRC, w: 1600, h: 1200, kind: 'png', space: 'srgb' };
  let drop;
  const fake = module_(canvas, { gate: new Promise((_, reject) => { drop = reject; }) });
  const { pieces, failed } = piecesOn(t, fake);
  pieces.picture(canvas);
  pieces.want(1, [[0, 1]]); // 画面正看着左下那一格，头一趟扣着
  pieces.cropping(true); // 进了裁剪：没裁的小图也是这一档，整张都要
  drop(Object.assign(new Error('当前离线'), { code: 'unavailable' }));
  await turns();
  t.mock.timers.tick(400); // 断线等一等再试
  const all = [[0, 0], [1, 0], [0, 1], [1, 1]];
  await until(() => failed.length > 0 || all.every((one) => pieces.has(1, one)), '四格没到齐');
  assert.deepEqual(failed, [], '没有一趟被拒');
  assert.deepEqual(fake.asked.map(({ tiles }) => tiles), [[[0, 1]], [[0, 1], [0, 0], [1, 0], [1, 1]]]);
  assert.deepEqual(all.map((one) => [pieces.has(1, one), pieces.coming(1, one)]), all.map(() => [true, false]));
  assert.equal(pieces.settled(), true);
});
