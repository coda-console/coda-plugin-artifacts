// 裁过的图写回、看一眼、另存：成品多大、朝哪边、原来的位数和格子留没留住。随机的在 support/kept-rounds.mjs，每条配故意写坏的几份。
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { finish, render, soft } from '../plugin/lib/image/core.mjs';
import { open as openFile, saving } from '../plugin/lib/image/file.mjs';
import { enough, frameOf, KIT } from '../plugin/lib/image/frame.mjs';
import { headOf } from '../plugin/lib/image/head.mjs';
import { read as readJpg } from '../plugin/lib/image/jpg.mjs';
import { isExif, jpegParts } from '../plugin/lib/image/parts.mjs';
import { resize } from '../plugin/lib/image/pixels.mjs';
import { scene, shotAt } from '../plugin/lib/image/scene.mjs';
import { draw } from '../plugin/lib/image/type.mjs';
import { photoOn } from '../plugin/lib/image/warp.mjs';
import { allHit, counter, randomFrame, slow } from './support/frame-rounds.mjs';
import { look } from './support/image-files.mjs';
import { fileOf, inside, opened } from './support/image-inside.mjs';
import { another, blob, reddens } from './support/image-world.mjs';
import { facingUp, samplesStay } from './support/kept-rounds.mjs';
import { random } from './support/random.mjs';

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

/** `turns`：文件写着哪几个方向，0 是没写。 */
async function waysHold({ out, look: glance }, kind, turns) {
  for (const turn of turns) {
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
}

for (const kind of ['jpeg', 'png', 'webp']) test(`${kind}：八种方向和没写方向，各种裁法，带不带字：别的看图软件打开就是成品的样子`, async () => waysHold(await inside(), kind, [0, 1, 2, 3, 4, 5, 6, 7, 8]));

test('朝向的故意写坏几份，上面三条都得红', async () => {
  const tasks = async ({ child = [], file = [], jpg = [] }) => inside(child, { './file.mjs': (await another('file.mjs', file, { './jpg.mjs': (await another('jpg.mjs', jpg)).url })).url });
  for (const [name, kind, broken] of [
    ['只转了的 JPG 没改方向', 'jpeg', { file: [['      jpg.face(inside, turn, was ? undefined : now);\n', '']] }],
    ['先看变没变，没变就不写', 'jpeg', { child: [["    const made = await saving(hand,", "    const made = way === 'pose' ? hand.it.bytes : await saving(hand,"]] }],
    ['原图照新的方向比，全都重编了', 'jpeg', { file: [['was?.head.turn, turn)', 'turn, turn)']] }],
    ['像素照原来的方向倒回去', 'jpeg', { jpg: [['facing(next, w, h), old', 'facing(turn, w, h), old']] }],
    ['裁过的 JPG 方向没写正', 'jpeg', { jpg: [['const next = size ? (said ? carried(said, size) : null) : facingTo', 'const next = size ? said : facingTo']] }],
    ['裁过的 WebP 方向没写正', 'webp', { file: [['flat: now.data, fresh: true', 'flat: now.data']] }],
    ['看一眼整张给的是没裁的', 'png', { child: [["if (!area && only === undefined && !numbers && frameOf(documents).way !== 'same')", 'if (false)']] }],
  ]) await reddens(async () => waysHold(await tasks(broken), kind, [6]), name);
});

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

// ---- 后台整张算的，和页面一块一块拼的 ----
const WHOLE = [1, 0, 0, 1, 0, 0];
/** 一张图加几层：小图、带光晕的字、整张和圈着的调色，照片有时藏了。 */
async function busy(r, { kind = r.pick(['png', 'jpeg', 'webp']), w = 60 + r.int(300), h = 60 + r.int(200), turn = r.pick([0, 0, 3, 6]) } = {}) {
  const it = opened(await fileOf(kind, { w, h, data: blob(r, w, h, kind !== 'png' || r.int(2) === 0) }, turn)), small = opened(await fileOf('png', { w: 30, h: 20, data: blob(r, 30, 20) }, 0)), { canvas, documents } = it;
  const put = (id, ord, data) => documents.set(`layers/${id}`, { name: id, by: 'person', place: { in: null, ord }, ...data }), spot = () => [r.int(canvas.w), r.int(canvas.h)];
  if (r.int(4)) put('logo', '2', { kind: 'picture', px: small.canvas.src, of: [30, 20], at: spot(), size: [20 + r.int(90), 20 + r.int(60)] });
  if (r.int(3)) put('word', '3', { kind: 'text', at: spot(), text: { ...WORD.text, size: 12 + r.int(50), color: '#d02468' }, ...(r.int(2) ? { glow: { color: '#1040c0', blur: 6, opacity: 0.8, dx: 3, dy: 5 } } : {}) });
  if (r.int(3) === 0) put('back', '4', { kind: 'adjust', adjust: { type: 'invert' } });
  if (r.int(2)) put('warm', '5', { kind: 'adjust', adjust: { type: 'tone', light: 15, contrast: 10, warm: 20, saturation: 0 }, area: { type: 'polygon', points: [spot(), spot(), spot()], feather: r.int(20), about: [{ layer: 'photo', was: WHOLE, saw: { px: canvas.src } }] } });
  if (r.int(4) === 0) documents.set('layers/photo', { ...documents.get('layers/photo'), hidden: true });
  return { ...it, pieces: { ...it.pieces, ...small.pieces }, small: small.canvas.src };
}
/** 照页面的办法出成品：照片按 128 见方切着取，画面切成随便大小的格子画，一格一格垫底切角。成品比平面大的回 null。 */
async function asPage(r, { documents, canvas, pieces, small }, photo) {
  const frame = documents.get('frame'), plane = frameOf(documents), { out } = plane;
  if (plane.n !== 1 || out.w !== plane.w || out.h !== plane.h) return null;
  const [, , W, H] = shotAt(plane, 1, [out.w, out.h]), tiles = [];
  for (let y = 0; y < H; y += 128) for (let x = 0; x < W; x += 128) { const part = [x, y, Math.min(128, W - x), Math.min(128, H - y)]; tiles.push({ ...photoOn(canvas, frame, photo, [W, H], part), at: [x, y] }); }
  const drawn = new Map(), sizeOf = ({ text }) => (({ at, w, h }) => ({ at, w, h }))(draw(text)), logo = await openFile(readFileSync(pieces[small]));
  const pieceOf = (layer) => {
    if (layer.kind === 'photo') return tiles;
    if (!drawn.has(layer.id)) drawn.set(layer.id, layer.kind === 'text' ? draw(layer.text, { glow: layer.glow }) : { ...resize(logo, ...layer.size), at: [0, 0] });
    return drawn.get(layer.id);
  };
  const [doc, get] = scene(documents, { framed: true, size: [out.w, out.h], pieceOf, sizeOf }), { fill } = doc.end;
  const under = fill === 'blur' ? soft(render(doc, get, plane.shot[0], plane.shot[1], W, H), W, H) : fill && [1, 3, 5].map((i) => Number.parseInt(fill.slice(i, i + 2), 16));
  const data = new Uint8ClampedArray(out.w * out.h * 4), [cw, ch] = [40 + r.int(200), 40 + r.int(200)];
  for (let y = 0; y < out.h; y += ch) for (let x = 0; x < out.w; x += cw) {
    const [w, h] = [Math.min(cw, out.w - x), Math.min(ch, out.h - y)], cell = finish(render(doc, get, x, y, w, h), { x, y, w, h }, doc, under);
    for (let j = 0; j < h; j++) data.set(cell.subarray(j * w * 4, (j + 1) * w * 4), ((y + j) * out.w + x) * 4);
  }
  return { w: out.w, h: out.h, data };
}
/** 每颗种子两份裁法。`tasks`：inside() 回的那一份。 */
async function sameAsPage(tasks, [from, to]) {
  const { seen, hit } = counter();
  for (let seed = from; seed <= to; seed++) {
    const r = random(seed), it = await busy(r), photo = await openFile(readFileSync(it.pieces[it.canvas.src]));
    for (let k = 0; k < 2; k++) {
      const { size, pad, ...frame } = randomFrame(r, it.canvas, { calm: true }), why = `种子 ${seed}，${it.canvas.kind}，${JSON.stringify(frame)}`;
      if (pad) frame.pad = pad.map((v) => v % 90);
      it.documents.set('frame', frame);
      if (frameOf(it.documents).way === 'same') continue;
      const page = await asPage(r, it, photo);
      if (!page) { hit('放不下，收小了'); continue; }
      const { pixels, bytes, marks } = await tasks.out(it);
      assert.equal(pixels, sha(page.data), why);
      const { w, h } = headOf(bytes), copy = await look((await tasks.look(it)).bytes), want = page.data;
      assert.deepEqual([w, h, copy.w, copy.h], [page.w, page.h, page.w, page.h], why);
      if (want.every((v, i) => i % 4 < 3 || v === 255)) assert.equal(sha(copy.data), pixels, `${why}：另存`);
      assert.ok(marks.every((at, i) => at > (marks[i - 1] ?? 0) && at < 1) && marks.at(-1) > 0.9, `${why}：进度 ${marks}`);
      hit(it.canvas.kind);
      hit('照片藏了', it.documents.get('layers/photo').hidden === true);
      hit('糊的底', frame.fill === 'blur');
      hit('歪的、拉正的', !!(frame.box?.tilt || frame.box?.quad));
      hit('有字', it.documents.has('layers/word'));
    }
  }
  delete seen['放不下，收小了'];
  return seen;
}
test('写进文件的、另存的，和页面一块一块拼的一个字节不差；进度一路往上报', async () => allHit(await sameAsPage(await inside(), run(150)), 5));

test('故意写坏的几份，上面这条都得红', async () => {
  for (const [name, changes] of Object.entries({
    '底没垫': [['      return { end, now, under: soft(it.data, w, h) };', '      return { end, now, under: null };']],
    '糊的底拿整张的料': [['w === now.w && h === now.h ? now : crop(now, shot)', 'now'], ['soft(it.data, w, h)', 'soft(it.data, it.w, it.h)']],
    '切角照这一格的高': [['{ w: now.w, h: now.h, end }, under)', '{ w: now.w, h: low - top, end }, under)']],
    '字当还没量到': [[', framed, size, sizeOf, flat });', ', framed, size, flat });']],
    '藏了的照片没给': [["if (framed && layer.kind === 'photo')", "if (framed && !layer.hidden && layer.kind === 'photo')"]],
    '取照片时没报进度': [['        tell(id, (low / h) * 0.3);', '        tell(id, 0);']],
  })) await reddens(async () => sameAsPage(await inside(changes), run(60)), name);
});

test('缩小的成品横竖比例差一点的：写回和整张看一眼，照片都铺到第一行，不露底', async () => {
  const w = 160, h = 16, data = new Uint8ClampedArray(w * h * 4).map((_, i) => [230, 40, 10, 255][i % 4]);
  const it = opened(await fileOf('png', { w, h, data }, 0)), tasks = await inside();
  it.documents.set('frame', { pad: [5, 0, 3, 0], size: { w: 16 } });
  for (const task of ['out', 'look']) {
    const got = await openFile((await tasks[task](it)).bytes);
    assert.deepEqual([got.w, got.h], [16, 2], task);
    for (const y of [0, 1]) assert.deepEqual([...got.data.subarray(y * 16 * 4, y * 16 * 4 + 4)], [230, 40, 10, 255], `${task} 第 ${y} 行`);
  }
});

// ---- 缩小的成品：和页面一样的地方是同一个颜色 ----
/** 红跟着横、绿跟着竖来回走，一个点差两级：错开几个点，颜色就对不上。 */
const wave = (t) => (t % 510 <= 255 ? t % 510 : 510 - (t % 510));
const waves = (w = 1000, h = 760) => {
  const data = new Uint8ClampedArray(w * h * 4);
  for (let y = 0, o = 0; y < h; y++) for (let x = 0; x < w; x++, o += 4) data.set([wave(2 * x), wave(2 * y), 128, 255], o);
  return { w, h, data };
};
const SHRUNK = {
  缩到四分之一: { box: { at: [96, 80], size: [800, 600], tilt: 0 }, size: { w: 200 } },
  缩到除不尽的大小: { box: { at: [101, 67], size: [703, 509], tilt: 0 }, size: { w: 233 } },
  歪几度再转过来: { box: { at: [150, 120], size: [640, 480], tilt: 4.7 }, pose: { turn: 1 }, size: { w: 157 } },
};
/**
 * 写回、解开，抽几十个点：这一点的颜色就是照几何反算到原图上那个位置的颜色。页面合的是同一块几何，位置对了两边就对上了。
 * 颜色拐弯的地方、照片边上不抽。`slack`：JPG、WebP 重压一次的零头。
 */
async function shrunkHold({ out }, kinds) {
  for (const [kind, slack] of kinds) {
    const file = await fileOf(kind, waves(), 0);
    for (const [name, frame] of Object.entries(SHRUNK)) {
      const it = opened(file), why = `${kind}，${name}`, r = random(FROM + 21_999);
      it.documents.set('frame', frame);
      const plane = frameOf(it.documents), { to } = slow(it.canvas, frame), seen = await look((await out(it)).bytes);
      assert.deepEqual([seen.w, seen.h, plane.n > 1], [plane.out.w, plane.out.h, true], why);
      let met = 0;
      while (met < 60) {
        const [u, v] = [3 + r.int(seen.w - 6), 3 + r.int(seen.h - 6)], at = [((u + 0.5) * plane.w) / seen.w, ((v + 0.5) * plane.h) / seen.h];
        const from = KIT.through(plane.back, at);
        assert.ok(Math.hypot(to(from)[0] - at[0], to(from)[1] - at[1]) < 1e-6, why);
        const [x, y] = from.map((p) => p - 0.5);
        if ([2 * x, 2 * y].some((t) => Math.min(t % 255, 255 - (t % 255)) < 24)) continue;
        met++;
        const got = [...seen.data.slice((v * seen.w + u) * 4, (v * seen.w + u) * 4 + 3)], want = [wave(2 * x), wave(2 * y), 128], off = apart(got, want);
        assert.ok(off <= slack, `${why}：成品的 ${[u, v]} 是 ${got}，原图 ${[x, y]} 是 ${want.map(Math.round)}`);
      }
    }
  }
}
const KINDS = [['png', 2], ['jpeg', 5], ['webp', 2]]; // 实测最多差 1、3、1
test('缩小的成品：裁一刀缩到四分之一、缩到除不尽的大小、歪着缩，三种格式里的颜色都落在原图上对的那一点', async () => shrunkHold(await inside(), KINDS));

test('缩小时框错开几点，上面这条得红', async () => {
  const shifted = 'n > 1 && frame.box ? { ...frame, box: { ...frame.box, at: frame.box.at.map((v) => v + 6) } } : frame';
  const bad = await inside([['photoOn(canvas, frame, it, [w, h], [0, top, w, low - top]', `photoOn(canvas, ${shifted}, it, [w, h], [0, top, w, low - top]`]]);
  for (const one of KINDS) await reddens(async () => shrunkHold(bad, [one]), one[0]);
});

// ---- 框、四边写到两头 ----
const FAR = 200_000, WIDE = { at: [-FAR / 2, -FAR / 2], size: [FAR, FAR], tilt: 0 }, ALL_ROUND = [FAR, FAR, FAR, FAR];
const ENDS = {
  框两百千见方: { box: WIDE },
  照片只在框的一角: { box: { at: [48 - FAR, 36 - FAR], size: [FAR, FAR], tilt: 0 } },
  四边各两百千: { pad: ALL_ROUND },
  框和四边一起再转一下: { box: WIDE, pad: ALL_ROUND, pose: { turn: 1, mirror: true } },
  歪着的: { box: { ...WIDE, tilt: 45 }, pad: [FAR, 0, 0, FAR], pose: { turn: 3 } },
  拉正了再加四边: { box: { at: [0, 0], size: [48, 36], tilt: 0, quad: [[4, 4], [60, 6], [56, 44], [8, 42]] }, pad: ALL_ROUND },
};
/** `run` 这一趟里开过的最大一块有多少点。合成的画布、照片块、蒙版都是这几种数组；装颜色的那种四个格子一个点。 */
async function largest(run) {
  const names = ['Uint8ClampedArray', 'Uint8Array', 'Uint16Array', 'Uint32Array', 'Int32Array', 'Float32Array', 'Float64Array'], kept = names.map((name) => globalThis[name]);
  let most = 0;
  names.forEach((name, i) => { globalThis[name] = new Proxy(kept[i], { construct: (type, args, as) => { const made = Reflect.construct(type, args, as); if (!(args[0] instanceof ArrayBuffer)) most = Math.max(most, name === 'Uint8ClampedArray' ? made.length / 4 : made.length); return made; } }); });
  try {
    return [await run(), most];
  } finally {
    names.forEach((name, i) => { globalThis[name] = kept[i]; });
  }
}
test('框、四边写到两头：写回和看一眼都做得出来，成品照要的大小，开过的哪一块都不过 5000 万点', async () => {
  const tasks = await inside(), W = 64, H = 48;
  for (const kind of ['png', 'jpeg']) {
    const file = await fileOf(kind, quarters(W, H), 0);
    for (const [name, frame] of Object.entries(ENDS)) {
      const it = opened(file), why = `${kind}，${name}`, { box, pad: [top, right, bottom, left] = [0, 0, 0, 0], pose } = frame;
      it.documents.set('layers/ring', { kind: 'adjust', name: '圈', by: 'person', place: { in: null, ord: '2' }, adjust: { type: 'invert' }, area: { type: 'polygon', points: [[-20, 10], [80, 5], [40, 70]], feather: 500, about: [{ layer: 'photo', was: WHOLE, saw: { px: it.canvas.src } }] } });
      it.documents.set('layers/logo', { kind: 'picture', name: '小图', by: 'person', place: { in: null, ord: '3' }, px: it.canvas.src, of: [W, H], at: [10, 10], size: [20, 15] });
      if (box) assert.ok(enough(it.canvas, box), why);
      const [bw, bh] = box?.size ?? [W, H], plane = [left + bw + right, top + bh + bottom];
      if (pose?.turn % 2) plane.reverse();
      const want = [400, Math.max(1, Math.round((plane[1] * 400) / plane[0]))];
      it.documents.set('frame', { ...frame, size: { w: 400 } });
      for (const task of ['out', 'look']) {
        const [made, most] = await largest(() => tasks[task](it)), head = headOf(made.bytes);
        assert.deepEqual([head.w, head.h], want, `${why}，${task}`);
        assert.ok(most >= want[0] * want[1] && most <= 50e6, `${why}，${task}：最大一块 ${most} 点`);
      }
    }
  }
});

test('没有 frame、写了等于没写：三种格式写出来的、看见的一样；带 area、带 only 的和数字，裁过也照原图', async () => {
  const tasks = await inside();
  for (let seed = FROM + 2000; seed < FROM + 2030; seed++) {
    const r = random(seed), it = await busy(r), ask = async () => {
      const [w, h] = [it.canvas.w, it.canvas.h], area = [w >> 3, h >> 3, w >> 1, h >> 1], parts = [];
      for (const more of [{ area, max: 2000, times: 2 }, { only: 'photo', max: 100 }, { area, numbers: true }, { area: [0, 0, w, h], max: 50 }]) if (!(more.only && it.documents.get('layers/photo').hidden)) parts.push(await tasks.look({ ...it, ...more }));
      return parts.map(({ bytes, marks, ...rest }) => [bytes && sha(bytes), rest]);
    }, all = async () => [sha((await tasks.out(it)).bytes), sha((await tasks.look({ ...it, max: 90 })).bytes), sha((await tasks.look(it)).bytes)];
    it.documents.delete('frame');
    const [was, parts] = [await all(), await ask()];
    for (const frame of [{}, { pose: { turn: 0 } }, { round: 0, pad: [0, 0, 0, 0] }, { box: { at: [0, 0], size: [it.canvas.w, it.canvas.h], tilt: 0 } }, ...(it.canvas.kind === 'jpeg' ? [{ fill: 'blur' }] : [])]) {
      it.documents.set('frame', frame);
      assert.equal(frameOf(it.documents).way, 'same');
      assert.deepEqual(await all(), was, `种子 ${seed}，${JSON.stringify(frame)}`);
    }
    it.documents.set('frame', { box: { at: [9, 5], size: [40, 30], tilt: 12 }, pose: { turn: 1 }, round: 30 });
    assert.deepEqual(await ask(), parts, `种子 ${seed}：裁过以后的一块、一层、数字`);
    assert.notDeepEqual(await all(), was);
  }
});
