// 裁过的图写回、看一眼、另存：成品多大、朝哪边、原来的位数和格子留没留住。随机的在 support/kept-rounds.mjs，每条配故意写坏的几份。
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import test from 'node:test';
import { saving } from '../plugin/lib/image/file.mjs';
import { frameOf } from '../plugin/lib/image/frame.mjs';
import { headOf } from '../plugin/lib/image/head.mjs';
import { read as readJpg } from '../plugin/lib/image/jpg.mjs';
import { isExif, jpegParts } from '../plugin/lib/image/parts.mjs';
import { allHit } from './support/frame-rounds.mjs';
import { look } from './support/image-files.mjs';
import { fileOf, inside, opened } from './support/image-inside.mjs';
import { another, reddens } from './support/image-world.mjs';
import { facingUp, samplesStay } from './support/kept-rounds.mjs';

const sha = (data) => createHash('sha256').update(data).digest('hex');
const FROM = 1_010_501, run = (n) => [FROM, FROM + n - 1];

test('PNG：没动过的点、没动过的通道一位不差，新添的地方照成品写，空的就是空的', async () => allHit(await samplesStay(saving, run(1500)), 5));

test('PNG 的故意写坏几份，上面那条都得红', async () => {
  const file = async (changes, png = [], warp = []) => (await another('file.mjs', changes, { './png.mjs': (await another('png.mjs', png)).url, './warp.mjs': (await another('warp.mjs', warp)).url })).saving;
  for (const [name, args] of Object.entries({
    '没有原来的点，两边都空就跳过': [[], [['if (o >= 0 && (', 'if (o < 0 ? a === 0 : (']]],
    '没有原来的点，当两边都空': [[], [['none = i < 0, hidden = !none && now[p + 3] === 0 && data[o + 3] === 0', 'none = i < 0 && now[p + 3] !== 0, hidden = now[p + 3] === 0 && (i < 0 || data[o + 3] === 0)'], ['v = hadAlpha ? samples[s + had - 1]', 'v = i < 0 ? 255 : hadAlpha ? samples[s + had - 1]']]],
    '切掉的角还当原来的点': [[['gone: frame.round ? goneBy(size, frame.round) : undefined', 'gone: undefined']]],
    '文件自己的方向没并进去': [[['facing({ 6: 8, 8: 6 }[head.turn] ?? head.turn,', 'facing(head.turn,']]],
    '横着竖着走反了': [[['du: step(from.across), dv: step(from.down)', 'du: step(from.down), dv: step(from.across)']]],
    '宽高没换': [[], [['  head.writeUInt32BE(w, 0);\n  head.writeUInt32BE(h, 4);\n  head[8] = deep', '  head[8] = deep']]],
    '方向没写正': [[], [['fresh ? carried(body, size) : withoutThumb(body)', 'withoutThumb(body)']]],
    '露着照片的那一格算宽了': [[], [], [['patch[0], y + patch[1], patch[2]', 'patch[0], y + patch[1], patch[2] + 1']]],
  })) await reddens(async () => samplesStay(await file(...args), run(300)), name);
});

// ---- 八种方向和没写方向 × 三种格式 × 六种裁法 × 带不带字 ----
const COLORS = [[220, 40, 40], [40, 180, 60], [50, 70, 220], [230, 200, 40]]; // 左上、右上、左下、右下，说的是存着的样子
/** 存着 320 × 240 的一张，四个角四种颜色。 */
const quarters = (w = 320, h = 240) => {
  const data = new Uint8ClampedArray(w * h * 4);
  for (let y = 0, o = 0; y < h; y++) for (let x = 0; x < w; x++, o += 4) data.set([...COLORS[(y * 2 >= h ? 2 : 0) + (x * 2 >= w ? 1 : 0)], 255], o);
  return { w, h, data };
};
const WAYS = {
  只转: () => ({ pose: { turn: 1 } }), 只翻: () => ({ pose: { turn: 0, mirror: true } }), 转了又翻: () => ({ pose: { turn: 3, mirror: true } }),
  裁: ({ w, h }) => ({ box: { at: [31, 17], size: [w - 90, h - 50], tilt: 0 } }), 加边: () => ({ pad: [11, 0, 27, 40], fill: '#ffffff' }),
  拉正: ({ w, h }) => ({ box: { at: [0, 0], size: [w - 60, h - 70], tilt: 0, quad: [[20, 30], [w - 40, 10], [w - 20, h - 40], [10, h - 20]] } }),
  改大小: () => ({ size: { w: 555 }, pose: { turn: 1 } }),
};
const WORD = { kind: 'text', name: '字', by: 'person', place: { in: null, ord: '5' }, text: { t: '周末', size: 40, weight: 700, color: '#000000', align: 'center', line: 1.2 } };
const apart = (a, b) => Math.max(...a.map((v, i) => Math.abs(v - b[i])));
const psnr = (a, b) => {
  let sum = 0;
  for (let i = 0; i < a.length; i++) sum += (a[i] - b[i]) ** 2;
  return 10 * Math.log10((255 * 255 * a.length) / sum);
};

for (const kind of ['jpeg', 'png', 'webp']) {
  test(`${kind}：八种方向和没写方向，各种裁法，带不带字：别的看图软件打开就是成品的样子`, async () => {
    const { out, look: glance } = await inside();
    for (let turn = 0; turn <= 8; turn++) {
      const file = await fileOf(kind, quarters(), turn), start = headOf(file), up = facingUp(COLORS.reduce((rows, color, i) => (rows[i >> 1].push(color), rows), [[], []]), start.turn);
      assert.equal(start.turn, turn || 1);
      for (const [name, frameFor] of Object.entries(WAYS)) {
        const frame = frameFor(start), plain = opened(file);
        plain.documents.set('frame', frame);
        const { out: size, way, map, shot, w: pw } = frameOf(plain.documents), why = `${kind}，方向 ${turn}，${name}`, k = size.w / pw;
        const made = await out(plain), seen = await look(made.bytes), now = headOf(made.bytes);
        assert.deepEqual([seen.w, seen.h, now.w, now.h], [size.w, size.h, size.w, size.h], why);
        // 四个角各在哪：照片上每一角的正中，在成品上是那个颜色。
        let met = 0;
        up.flat().forEach((color, i) => {
          const [x, y] = [start.w * (i % 2 ? 0.75 : 0.25), start.h * (i > 1 ? 0.75 : 0.25)], p = map[6] * x + map[7] * y + map[8];
          const [u, v] = [Math.floor(((map[0] * x + map[1] * y + map[2]) / p) * k), Math.floor(((map[3] * x + map[4] * y + map[5]) / p) * k)];
          if (u < shot[0] * k || v < shot[1] * k || u >= (shot[0] + shot[2]) * k || v >= (shot[1] + shot[3]) * k) return;
          met++;
          assert.ok(apart([...seen.data.slice((v * seen.w + u) * 4, (v * seen.w + u) * 4 + 3)], color) <= 6, `${why}：第 ${i} 角`);
        });
        assert.equal(met, 4, why);
        const pose = kind === 'jpeg' && way === 'pose';
        if (pose) { // 存着的点还在老地方，系数一位不差
          assert.deepEqual([now.turn > 4 ? [now.h, now.w] : [now.w, now.h]], [[320, 240]], why);
          assert.deepEqual(readJpg(made.bytes).channels.map(({ blocks }) => sha(blocks)), readJpg(file).channels.map(({ blocks }) => sha(blocks)), `${why}：系数`);
        } else assert.equal(now.turn, 1, why);
        // 带字的：成品、另存、写进文件的是同一个样子。
        plain.documents.set('layers/word', { ...WORD, at: [start.w >> 1, (start.h >> 1) - 30] });
        const worded = await look((await out(plain)).bytes), copy = await glance(plain), copied = await look(copy.bytes);
        assert.deepEqual([worded.w, worded.h, copied.w, copied.h, copy.w, copy.h], [size.w, size.h, size.w, size.h, size.w, size.h], why);
        assert.ok(psnr(seen.data, worded.data) < 30, `${why}：没见着字`);
        if (kind === 'jpeg') assert.ok(psnr(worded.data, copied.data) > 32, `${why}：${psnr(worded.data, copied.data)}`);
        else assert.ok(Buffer.from(worded.data).equals(Buffer.from(copied.data)), why);
      }
    }
  });
}

test('存着 320×240、方向 6 的再右转一次：还是 320×240，方向 3；没有拍摄信息的补一段最短的', async () => {
  const { out } = await inside();
  for (const [turn, want] of [[6, 3], [0, 6], [1, 6]]) {
    const plain = opened(await fileOf('jpeg', quarters(), turn));
    plain.documents.set('frame', { pose: { turn: 1 } });
    const { bytes } = await out(plain), { frame, parts } = jpegParts(bytes), said = parts.filter(isExif);
    assert.deepEqual([frame.w, frame.h, headOf(bytes).turn, said.length], [320, 240, want, 1]);
    if (!turn) assert.ok(said[0].data.length < 60, String(said[0].data.length));
  }
});
