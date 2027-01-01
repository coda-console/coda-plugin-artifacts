// 三维后台画图（plugin/lib/three-d/draw/）：像素对不对、镜头摆得对不对、记号和图底的字、坏文件和超大的。在本进程里算。
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { cameraOf } from '../plugin/lib/three-d/draw/camera.mjs';
import { captioned, HEIGHT as BAR, words } from '../plugin/lib/three-d/draw/caption.mjs';
import { multiply, perspective } from '../plugin/lib/three-d/draw/math.mjs';
import { picture } from '../plugin/lib/three-d/draw/picture.mjs';
import { cover, setup } from '../plugin/lib/three-d/draw/raster.mjs';
import { render } from '../plugin/lib/three-d/draw/render.mjs';
import { itemsOf, load, pose } from '../plugin/lib/three-d/draw/scene.mjs';
import { viewOf } from '../plugin/lib/three-d/desk.mjs';
import { readGlb } from '../plugin/lib/three-d/glb.mjs';
import { tableOf } from '../plugin/lib/three-d/parts.mjs';
import { closer, directionOf, extent, fit, OPEN, writeArea } from '../plugin/lib/three-d/view.mjs';
import { REMOTE, cached } from './fixtures/three-d/fetch.mjs';
import { builder, glb, random, randomScene } from './fixtures/three-d/make.mjs';
import { model, skip, square, textured } from './support/three-d-draw.mjs';

const fixture = (name) => readFileSync(new URL(`./fixtures/three-d/${name}.glb`, import.meta.url));

/** 64 见方，从 z = 5 正对着看，z = 0 那面上一个单位是 16 个像素。 */
const FRONT = { view: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, -5, 1], proj: perspective((2 * Math.atan(0.4) * 180) / Math.PI, 1, 0.1, 100) };
async function drawn(bytes, { camera = FRONT, time = 0, ss = 1 } = {}) {
  const scene = await load(bytes, readGlb(bytes).json);
  return render(await itemsOf(scene, pose(scene, time, 0)), camera, { w: 64, h: 64, ss });
}
const count = (made, node) => made.ids.reduce((n, id) => n + (id === node), 0);
const centre = (made, node) => {
  let sum = 0, n = 0;
  made.ids.forEach((id, i) => {
    if (id === node) [sum, n] = [sum + (i % made.width), n + 1];
  });
  return sum / n + 0.5;
};
const at = ({ data, width }, x, y) => [...data.subarray((y * width + x) * 4, (y * width + x) * 4 + 3)];
/** 挪开一丝：挂在场景上、没挪过的几片网格会认成一件（parts.mjs 的「只因材质拆开」）。 */
const APART = { fields: { translation: [0, 0, 0.001] } };
/** 从正面整个放进来看。 */
const head = { yaw: 0, pitch: 0 };
const small = { width: 160, height: 120, ss: 1 };
const orange = (made, rows = made.height) => {
  let n = 0;
  for (let p = 0; p < made.width * rows; p++) if (made.data[p * 4] === 255 && made.data[p * 4 + 1] === 150 && made.data[p * 4 + 2] === 0) n++;
  return n;
};

test('共边的两个三角形：每个像素归且只归一个', { skip }, async () => {
  const bytes = model((add) => add('q', square())), scene = await load(bytes, readGlb(bytes).json);
  const list = setup(await itemsOf(scene, pose(scene, 0)), multiply(FRONT.proj, FRONT.view), 64, 64), hits = new Int32Array(64 * 64);
  for (let t = 0; t < list.count; t++) cover(list, t, 64, 64, (p) => hits[p]++);
  assert.equal(hits.filter((n) => n === 1).length, 32 * 32);
  assert.equal(hits.filter((n) => n > 1).length, 0);
});

test('顶点颜色（归一化整数）', { skip }, async () => {
  const made = await drawn(model((add) => add('q', square(), { color: [255, 0, 0] })));
  assert.deepEqual(at(made, 32, 32), [255, 0, 0]);
});

test('伸到镜头后面的三角形：在近平面切开，地平线上下分得对', { skip }, async () => {
  const bytes = model((add) => add('floor', [-100, -1, -100, 100, -1, -100, 0, -1, 100], { indices: [0, 2, 1] }));
  const made = await drawn(bytes, { camera: { view: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1], proj: perspective(60, 1, 0.1, 1000) } });
  for (let x = 0; x < 64; x += 9) {
    assert.equal(made.ids[10 * 64 + x], -1, `天上 ${x}`);
    assert.equal(made.ids[60 * 64 + x], 0, `脚下 ${x}`);
  }
});

test('镜像过的节点：单面材质照样看得见正面；背过去的看不见', { skip }, async () => {
  assert.equal(count(await drawn(model((add) => add('q', square(), { fields: { scale: [-1, 1, 1] } }))), 0), 32 * 32);
  assert.equal(count(await drawn(model((add) => add('q', square(), { indices: [0, 2, 1, 0, 3, 2] }))), 0), 0);
});

test('超采样：边上的像素是中间色，节点号仍是整的', { skip }, async () => {
  const bytes = model((add) => add('q', square(1 / 32, 0, 0, 1))); // 边正好落在半个像素上
  const made = await drawn(bytes, { ss: 2 });
  const [r] = at(made, 16, 32);
  assert.ok(r > 60 && r < 250, `边上是 ${r}`);
  assert.ok(made.ids.every((id) => id === -1 || id === 0));
});

test('动画停在某一秒；过了末尾停在末尾，不绕回开头；null 是静止姿势', { skip }, async () => {
  const bytes = model((add, b) => {
    const node = add('q', square(0, 0, 0, 0.25));
    const input = b.accessor(new Float32Array([0, 1]), 5126, 'SCALAR', { min: [0], max: [1] });
    const output = b.accessor(new Float32Array([-1, 0, 0, 1, 0, 0]), 5126, 'VEC3');
    b.json.animations = [{ name: 'slide', samplers: [{ input, output }], channels: [{ sampler: 0, target: { node, path: 'translation' } }] }];
  });
  const where = async (time) => Math.round(centre(await drawn(bytes, { time }), 0));
  assert.deepEqual([await where(0), await where(0.5), await where(0.75), await where(1), await where(2.5), await where(null)], [16, 32, 40, 48, 48, 32]);
});

function lastFrameMove(interpolation, long) {
  return model((add, b) => {
    const node = add('q', square());
    const input = b.accessor(new Float32Array([0, long]), 5126, 'SCALAR', { min: [0], max: [long] });
    const output = b.accessor(new Float32Array([0, 0, 0, 10, 0, 0]), 5126, 'VEC3');
    b.json.animations = [{ name: 'slide', samplers: [{ input, output, interpolation }], channels: [{ sampler: 0, target: { node, path: 'translation' } }] }];
  });
}

for (const [interpolation, time, x] of [['STEP', 0.99, 0], ['STEP', 1, 10], ['LINEAR', 1, 10]]) {
  test(`动画末帧：${interpolation} 在 ${time} 秒的位置`, { skip }, async () => {
    const bytes = lastFrameMove(interpolation, 1);
    const scene = await load(bytes, readGlb(bytes).json);
    assert.equal(pose(scene, time).world[0][12], x);
  });
}

test('动画末帧：百分之一秒的地址读回还是最后一帧', { skip }, async () => {
  const long = 1.2345, bytes = lastFrameMove('STEP', long);
  const { json } = readGlb(bytes), scene = await load(bytes, json);
  const documents = tableOf(json, { src: 'x' });
  const view = viewOf(documents, { area: writeArea({ clip: 'slide', time: long }) });
  assert.equal(view.changed, undefined);
  assert.equal(view.time, long);
  assert.equal(pose(scene, view.time).world[0][12], 10);
});

test('短于 5 毫秒的段：写 0 秒的停在开头，记在末尾的仍是最后一帧', { skip }, async () => {
  const bytes = lastFrameMove('STEP', 0.004);
  const { json } = readGlb(bytes), scene = await load(bytes, json);
  const documents = tableOf(json, { src: 'x' }), { long } = documents.get('model').clips[0];
  for (const [what, from, x] of [
    ['地址里的 0s', { area: '[slide 0s]' }, 0],
    ['记在开头的批注', { place: { part: 'model', clip: 'slide', time: 0 } }, 0],
    ['记在末尾的批注', { place: { part: 'model', clip: 'slide', time: long } }, 10],
  ]) {
    const view = viewOf(documents, from);
    assert.equal(view.changed, undefined, what);
    assert.equal(pose(scene, view.time).world[0][12], x, what);
  }
});

test('节点号就是文件里的第几个：认件和画图说的是同一个号', { skip }, async () => {
  const all = [fixture('robot'), fixture('cube-visibility'), ...Array.from({ length: 60 }, (_, seed) => {
    const made = randomScene(seed + 1);
    return glb(made.json, made.bin);
  })];
  for (const [n, bytes] of all.entries()) {
    const { json } = readGlb(bytes), scene = await load(bytes, json);
    assert.equal(scene.nodes.length, json.nodes.length, `第 ${n} 份`);
    json.nodes.forEach((node, i) => {
      assert.equal(scene.nodes[i].getName(), node.name ?? '', `第 ${n} 份节点 ${i}`);
      assert.deepEqual(scene.nodes[i].listChildren().map((child) => scene.index.get(child)), node.children ?? [], `第 ${n} 份节点 ${i}`);
    });
    await itemsOf(scene, pose(scene, 0)); // 骨头、摆多处、变形都摆得出来
  }
});

test('整个放进来：每个点都在画面里，且不是缩成一小团', () => {
  const r = random(3);
  for (let round = 0; round < 40; round++) {
    const points = Float64Array.from({ length: 90 }, (_, i) => (r.next() - 0.5) * [8, 1, 3][i % 3] * 4 + [5, -2, 1][i % 3]);
    const big = extent([points]).radius, how = { yaw: r.next() * 7 - 3.5, pitch: r.next() * 2.6 - 1.3, w: 1024, h: 768, insets: { top: 14, right: 14, bottom: 14, left: 14 }, big };
    const turn = fit([points], how), camera = cameraOf(turn, { big, aspect: 1024 / 768 }), m = multiply(camera.proj, camera.view);
    let far = 0;
    for (let i = 0; i < points.length; i += 3) {
      const [x, y, , w] = [0, 1, 2, 3].map((k) => m[k] * points[i] + m[4 + k] * points[i + 1] + m[8 + k] * points[i + 2] + m[12 + k]);
      assert.ok(w > 0);
      far = Math.max(far, Math.abs(x / w), Math.abs(y / w));
    }
    assert.ok(far <= 1 && far > 0.75, `第 ${round} 轮最靠边的点在 ${far}`);
    // 眼睛在对着的那一点沿 view.mjs 说的方向上
    const eye = [0, 1, 2].map((k) => -(camera.view[k * 4] * camera.view[12] + camera.view[k * 4 + 1] * camera.view[13] + camera.view[k * 4 + 2] * camera.view[14]));
    directionOf(how.yaw, how.pitch).forEach((d, k) => assert.ok(Math.abs((eye[k] - turn.target[k]) / turn.dist - d) < 1e-9));
    assert.ok(closer(turn, big).dist > turn.dist);
  }
});

test('凑近一件、照记下的远近、整个看', { skip }, async () => {
  const bytes = model((add) => {
    add('big', square(-3, 0, 0, 2), APART);
    add('tiny', square(3, 0, 0, 0.1), APART);
  });
  const whole = await picture(bytes, head, small), near = await picture(bytes, { ...head, near: 'parts/1' }, small);
  assert.ok(near.turn.dist < whole.turn.dist / 3, `${near.turn.dist} 对 ${whole.turn.dist}`);
  assert.ok(near.turn.target.every((v, k) => Math.abs(v - [3, 0, 0][k]) < 0.05), String(near.turn.target));
  const kept = await picture(bytes, { ...head, dist: 7, target: [1, 2, 3], near: 'parts/1' }, small);
  assert.deepEqual(kept.turn, { ...head, dist: 7, target: [1, 2, 3] });
});

test('描橙框：被挡住的罩一层淡橙；背对着镜头的也描得出整个剪影', { skip }, async () => {
  const bytes = model((add) => {
    add('front', square(0, 0, 1, 1), APART);
    add('hidden', square(0, 0, 0, 0.5), { indices: [0, 2, 1, 0, 3, 2], ...APART });
  });
  const plain = await picture(bytes, head, small), marked = await picture(bytes, { ...head, mark: 'parts/1' }, small);
  assert.equal(orange(plain, 120), 0);
  assert.ok(orange(marked, 120) > 40);
  const [r, g, b] = at(marked, 80, 60);
  assert.ok(r > b && g > b && r < 256, `挡住的地方是 ${[r, g, b]}`);
  assert.deepEqual(at(plain, 80, 60), [255, 255, 255]);
});

test('画不准的打斜线，图底写几件、什么原因；看不见的不数', { skip }, async () => {
  const glass = { extensions: { KHR_materials_transmission: { transmissionFactor: 1 } } };
  const bytes = model((add) => {
    add('solid', square(-1.5, 0, 0, 1), APART);
    add('pane', square(1.5, 0, 0, 1), { surface: glass, ...APART });
    add('behind', square(-1.5, 0, -1, 0.2), { surface: glass, ...APART });
  });
  const made = await picture(bytes, head, small);
  const lines = (x0, x1) => {
    const seen = new Set();
    for (let y = 50; y < 70; y++) for (let x = x0; x < x1; x++) seen.add(at(made, x, y).join());
    return seen.size;
  };
  assert.equal(lines(38, 48), 1, '实心那块是一个颜色');
  assert.ok(lines(112, 122) > 1, '玻璃那块有斜线');
  const bar = (one) => Buffer.from(one.data.subarray(one.width * 120 * 4));
  const said = captioned({ width: 160, height: 120, data: new Uint8ClampedArray(160 * 120 * 4) }, { view: head, inexact: { parts: 1, reasons: ['玻璃'] } });
  assert.ok(bar(made).equals(bar(said)), '图底那条字说的是一件画不准');
});

test('图底那条字：看哪、哪一刻、指的是哪件、画不准几件', () => {
  assert.equal(words({ view: { yaw: -Math.PI / 2, pitch: 0.08, clip: 'Walking', time: 1.3 } }), '看：左面 [Walking 1.3s]');
  assert.equal(words({ view: OPEN, marked: '椅子 1 › 靠背', inexact: { parts: 3, reasons: ['玻璃', '清漆'] } }), '看：刚打开时　橙框：椅子 1 › 靠背　3 件画不准（玻璃、清漆），打了斜线');
  assert.equal(words({ view: OPEN, inexact: { parts: 0, reasons: ['反光'] }, empty: true }), '看：刚打开时　有画不准的（反光），打了斜线　里面没有能画的东西');
});

test('图底那条字接在下面，名字再长也不出画面', () => {
  const made = captioned({ width: 300, height: 10, data: new Uint8ClampedArray(300 * 10 * 4).fill(7) }, { view: OPEN, marked: '很长的名字'.repeat(40), inexact: { parts: 2, reasons: ['玻璃'] } });
  assert.deepEqual([made.width, made.height, made.data.length], [300, 10 + BAR, 300 * (10 + BAR) * 4]);
  assert.ok(made.data.subarray(0, 300 * 10 * 4).every((v) => v === 7));
  let ink = 0;
  for (let y = 10; y < made.height; y++) {
    for (let x = 296; x < 300; x++) assert.equal(made.data[(y * 300 + x) * 4], 24, '右边上留着底色');
    for (let x = 0; x < 290; x++) ink += made.data[(y * 300 + x) * 4] > 120;
  }
  assert.ok(ink > 100);
});

test('看哪儿：area 说的压过批注记的，批注记的压过刚打开时', () => {
  const documents = new Map([['model', { clips: [{ name: 'Idle', long: 1 }, { name: 'Walking', long: 2 }] }], ['parts/3', {}], ['parts/4', {}]]);
  const turn = { yaw: 1, pitch: 0.2, dist: 5, target: [1, 2, 3] }, place = { part: 'parts/3', turn, clip: 'Walking', time: 1.3 };
  assert.deepEqual(viewOf(documents), { ...OPEN, clip: 'Idle', time: 0 });
  assert.deepEqual(viewOf(documents, { place }), { ...turn, clip: 'Walking', time: 1.3, mark: 'parts/3' });
  const moved = viewOf(documents, { place, area: '左 [Idle 0.5s]' });
  assert.deepEqual(moved, { yaw: -Math.PI / 2, pitch: 0.08, clip: 'Idle', time: 0.5, mark: 'parts/3' }, '换了角度就重新放进画面');
  assert.deepEqual(viewOf(documents, { only: 'parts/4' }), { ...OPEN, clip: 'Idle', time: 0, near: 'parts/4', mark: 'parts/4' });
  assert.deepEqual(viewOf(documents, { only: 'model' }), { ...OPEN, clip: 'Idle', time: 0 });
  assert.deepEqual(viewOf(documents, { place: { part: 'parts/9', turn } }).mark, undefined, '这一版里没有那件就不描框');
  assert.deepEqual(viewOf(new Map([['model', { clips: [] }]])), OPEN);
  assert.throws(() => viewOf(documents, { only: 'parts/9' }), { code: 'not_found' });
  assert.throws(() => viewOf(documents, { area: '斜着' }), { code: 'invalid_input' });
  assert.throws(() => viewOf(documents, { place: { turn: { ...turn, dist: -1 } } }), { code: 'invalid_input' });
  assert.deepEqual(viewOf(documents, { place: { clip: '没这段', time: 1 } }), { ...OPEN, clip: 'Idle', time: 0, changed: 'gone' }, '记的那段没了：第一段的开头');
  assert.throws(() => viewOf(documents, { place: { clip: 'Idle', time: -1 } }), { code: 'invalid_input' });
});

test('贴图合计超了就收小边长，收到底还超就说太大', { skip }, async () => {
  const bytes = model((add, b) => {
    for (let i = 0; i < 3; i++) add(`q${i}`, square(i * 3), { surface: textured(b, 1024) });
  });
  const { json } = readGlb(bytes), one = (1024 * 1024 * 16) / 3;
  assert.equal((await load(bytes, json)).side, 1024);
  assert.equal((await load(bytes, json, { textureBytes: one * 1.2 })).side, 512);
  await assert.rejects(load(bytes, json, { textureBytes: 1000 }), { code: 'too_large' });
});

test('要摆的顶点超过 400 万：说太大（摆多处的按处数算）', { skip }, async () => {
  const copies = (n) => {
    const b = builder(), position = b.accessor(new Float32Array(9999 * 3), 5126, 'VEC3');
    const at = b.accessor(new Float32Array(n * 3), 5126, 'VEC3');
    b.roots(b.node({ mesh: b.mesh([{ attributes: { POSITION: position } }]), extensions: { EXT_mesh_gpu_instancing: { attributes: { TRANSLATION: at } } } }));
    b.json.extensionsUsed = ['EXT_mesh_gpu_instancing'];
    return b.bytes();
  };
  const under = copies(399), over = copies(401);
  await load(under, readGlb(under).json);
  await assert.rejects(load(over, readGlb(over).json), { code: 'too_large' });
});

test('声明了天量的数、引用别的文件、编号越界：各一句话', { skip }, async () => {
  const huge = model((add, b) => {
    add('q', square());
    b.json.accessors.push({ componentType: 5126, type: 'VEC3', count: 400_000_000 });
  });
  await assert.rejects(picture(huge, head, small), { code: 'too_large' });
  const outside = glb({ asset: { version: '2.0' }, buffers: [{ byteLength: 12, uri: 'a.bin' }], scenes: [{ nodes: [] }], scene: 0 });
  await assert.rejects(picture(outside, head, small), { code: 'bad_file', message: /引用了别的文件/ });
  const astray = model((add) => add('q', square(), { indices: [0, 1, 9, 0, 2, 3] }));
  await assert.rejects(picture(astray, head, small), { code: 'bad_file', message: /不存在的顶点/ });
  await assert.rejects(picture(Buffer.from('glTF 只写了一点'), head, small), { code: 'bad_file' });
});

test('什么网格都没有：画得出一张空的', { skip }, async () => {
  const made = await picture(glb({ asset: { version: '2.0' }, scenes: [{ nodes: [] }], scene: 0 }), head, small);
  assert.equal(made.data.length, 160 * (120 + BAR) * 4);
});

test('描述段里的数随机改坏：要么画出来，要么抛错，不死循环', { skip }, async (t) => {
  const r = random(20270101), seeds = [fixture('cube-visibility'), model((add, b) => {
    add('a', square());
    add('b', square(2), { surface: textured(b, 8) });
  })];
  const odd = () => r.pick([0, -1, 1, 3, 7, 1000, 1e9, 0.5, 5120, 5125, 'VEC2', 'MAT4', null, [], {}]);
  const tally = { drawn: 0, said: 0, other: 0 };
  for (let round = 0; round < 400; round++) {
    const bytes = r.pick(seeds), { json, bin } = readGlb(bytes), places = [];
    (function walk(value) {
      for (const [key, inside] of Object.entries(value)) {
        if (inside && typeof inside === 'object') walk(inside);
        else places.push([value, key]);
      }
    })(json);
    for (let n = 1 + r.int(3); n > 0; n--) {
      const [owner, key] = r.pick(places);
      owner[key] = odd();
    }
    const broken = Buffer.from(bin);
    if (r.chance(0.3)) for (let n = 0; n < 20; n++) broken[r.int(broken.length)] = r.int(256);
    try {
      await picture(glb(json, broken), head, { width: 64, height: 48, ss: 1 });
      tally.drawn++;
    } catch (error) {
      assert.ok(error instanceof Error && error.message, String(error));
      tally[error.code === 'bad_file' || error.code === 'too_large' ? 'said' : 'other']++;
    }
  }
  t.diagnostic(`画出 ${tally.drawn}、说得出原因 ${tally.said}、别的错 ${tally.other}`);
  assert.ok(tally.drawn > 0 && tally.said > 0);
});

test('现取的大样本：每份都画得出、画到了东西', { skip }, async (t) => {
  const missing = [];
  for (const name of Object.keys(REMOTE)) {
    const bytes = cached(name);
    if (!bytes) {
      missing.push(name);
      continue;
    }
    const made = await picture(bytes, OPEN, { width: 320, height: 240, ss: 1 });
    const ground = at(made, 0, 0).join();
    let inked = 0;
    for (let y = 0; y < 240; y++) for (let x = 0; x < 320; x++) inked += at(made, x, y).join() !== ground;
    assert.ok(inked > 2000, `${name} 只画到 ${inked} 个像素`);
    assert.ok(tableOf(readGlb(bytes).json).size > 0);
  }
  if (missing.length) t.diagnostic(`没取到、跳过了：${missing.join('、')}`);
  if (missing.length === Object.keys(REMOTE).length) t.skip('大样本一份都没取');
});

/* ---- 批注指着的那一点 ---- */

const ORANGE = [255, 150, 0];
/** 同一个看法画两张，带点的和不带的 → 点落在哪（改了的像素的正中）、正中现在和原来是什么色。没有改一个像素回 null。 */
async function dotted(bytes, view, spot) {
  const bare = await picture(bytes, view, { ss: 1 }), made = await picture(bytes, { ...view, spot }, { ss: 1 });
  let [sx, sy, n] = [0, 0, 0];
  for (let y = 0; y < made.height; y++) {
    for (let x = 0; x < made.width; x++) {
      if (at(made, x, y).every((v, k) => v === at(bare, x, y)[k])) continue;
      [sx, sy, n] = [sx + x, sy + y, n + 1];
    }
  }
  if (n === 0) return null;
  const x = Math.round(sx / n), y = Math.round(sy / n);
  return { x, y, turn: made.turn, middle: at(made, x, y), under: at(bare, x, y), rim: at(made, x + 8, y) };
}
const filled = (dot) => assert.deepEqual(dot.middle, ORANGE, '该是实心的');
const hollow = (dot) => {
  assert.deepEqual(dot.middle, dot.under, '空心的正中露着原来的画面');
  assert.deepEqual(dot.rim, ORANGE);
};
/** 世界里的 `p` 在这张图上的哪个像素。`all`：画进去的全部顶点。 */
function pixelOf(turn, all, p) {
  const camera = cameraOf(turn, { big: extent([all]).radius, aspect: 1024 / 768 }), m = multiply(camera.proj, camera.view);
  const [x, y, , w] = [0, 1, 2, 3].map((k) => m[k] * p[0] + m[4 + k] * p[1] + m[8 + k] * p[2] + m[12 + k]);
  return [((x / w + 1) / 2) * 1024, ((1 - y / w) / 2) * 768];
}
const near = (dot, want) => assert.ok(Math.hypot(dot.x + 0.5 - want[0], dot.y + 0.5 - want[1]) < 1.5, `点在 ${[dot.x, dot.y]}，该在 ${want.map(Math.round)}`);

test('批注指着的那一点：记的是那一件自己的坐标，画在它此刻所在处', { skip }, async () => {
  const bytes = model((add) => {
    add('a', square(), { fields: { translation: [-2, 0, 0] } });
    add('b', square(), { fields: { translation: [2, 0, 0.001], scale: [2, 2, 1] } });
  });
  const all = [...square(-2, 0, 0), ...square(2, 0, 0.001, 2)];
  const dot = await dotted(bytes, head, { part: 'parts/1', point: [0.5, 0.25, 0] });
  near(dot, pixelOf(dot.turn, all, [3, 0.5, 0.001]));
  filled(dot);
  const whole = await dotted(bytes, head, { part: 'model', point: [-2, 0.5, 0] });
  near(whole, pixelOf(whole.turn, all, [-2, 0.5, 0]));
});

test('点被别的东西挡住画成空心的；半透明的、背对着的单面挡不住', { skip }, async () => {
  const BACKWARDS = [0, 2, 1, 0, 3, 2];
  const behind = (cover) => model((add) => {
    add('back', square(0, 0, 0, 2), APART);
    add('front', square(0, 0, 1, 0.5), { fields: { translation: [0, 0, 0.002] }, ...cover });
  });
  const spot = { part: 'parts/0', point: [0, 0, 0] };
  hollow(await dotted(behind(), head, spot));
  hollow(await dotted(behind({ fields: { translation: [0, 0, 0.002], scale: [-1, 1, 1] } }), head, spot));
  hollow(await dotted(behind({ indices: BACKWARDS, surface: { doubleSided: true } }), head, spot));
  filled(await dotted(behind({ indices: BACKWARDS }), head, spot));
  filled(await dotted(behind({ surface: { alphaMode: 'BLEND', pbrMetallicRoughness: { baseColorFactor: [1, 1, 1, 0.3] } } }), head, spot));
  filled(await dotted(behind(), head, { part: 'parts/1', point: [0, 0, 1] }));
});

test('带骨骼的件：点记的是没摆姿势时的坐标，跟着当时的姿势走', { skip }, async () => {
  const bytes = model((add, b, { tops }) => {
    add('ref', square(), { fields: { translation: [-4, 0, 0] } });
    const skinned = add('soft', square(), { fields: { translation: [0, 5, 0] } }); // 带骨骼的网格不理节点自己的位置
    const { attributes } = b.json.meshes.at(-1).primitives[0];
    attributes.JOINTS_0 = b.accessor(new Uint8Array(16), 5121, 'VEC4');
    attributes.WEIGHTS_0 = b.accessor(new Float32Array([1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0]), 5126, 'VEC4');
    const bone = b.node({ name: 'bone' });
    tops.push(bone);
    b.json.skins = [{ joints: [bone] }];
    b.json.nodes[skinned].skin = 0;
    b.json.animations = [{ name: 'Go', samplers: [{ input: b.accessor(new Float32Array([0, 2]), 5126, 'SCALAR'), output: b.accessor(new Float32Array([0, 0, 0, 4, 2, 0]), 5126, 'VEC3') }], channels: [{ sampler: 0, target: { node: bone, path: 'translation' } }] }];
  });
  const view = { ...head, clip: 'Go', time: 1 }, all = [...square(-4, 0, 0), ...square(2, 1, 0)];
  // 记的点离面一点点：落到最近那个三角上
  const dot = await dotted(bytes, view, { part: 'parts/1', point: [0.5, -0.25, 0.05] });
  near(dot, pixelOf(dot.turn, all, [2.5, 0.75, 0]));
  filled(dot);
});

test('批注里的点：viewOf 认它；没有那一件、落在画面外的不画；写坏的说一声', { skip }, async () => {
  const documents = new Map([['model', { clips: [] }], ['parts/3', {}]]), point = [1, 2, 3];
  assert.deepEqual(viewOf(documents, { place: { part: 'parts/3', point } }).spot, { part: 'parts/3', point });
  assert.deepEqual(viewOf(documents, { place: { part: 'model', point } }).spot, { part: 'model', point });
  assert.equal(viewOf(documents, { place: { part: 'parts/3' } }).spot, undefined);
  assert.equal(viewOf(documents, { place: { part: 'parts/9', point } }).spot, undefined);
  for (const bad of [[1, 2], [1, 2, NaN], '1,2,3']) assert.throws(() => viewOf(documents, { place: { part: 'model', point: bad } }), { code: 'invalid_input' });
  const bytes = model((add) => {
    add('a', square(), APART);
    add('b', square(3), APART);
  });
  assert.equal(await dotted(bytes, head, { part: 'parts/0', point: [50, 0, 0] }), null);
  // 刚出右边 3 个像素：不留半颗在画面里。眼睛背后的也不画
  const all = [...square(0, 0, 0.001), ...square(3, 0, 0.001)];
  const { turn } = await picture(bytes, head, { ss: 1 });
  const [left] = pixelOf(turn, all, [0, 0, 0.001]), [right] = pixelOf(turn, all, [1, 0, 0.001]);
  assert.equal(await dotted(bytes, head, { part: 'model', point: [(1027 - left) / (right - left), 0, 0.001] }), null);
  assert.notEqual(await dotted(bytes, head, { part: 'model', point: [(1020 - left) / (right - left), 0, 0.001] }), null);
  assert.equal(await dotted(bytes, head, { part: 'model', point: [turn.target[0], turn.target[1], turn.target[2] + turn.dist + 1] }), null);
});

test('批注记着藏了什么：照它藏的画，说着的那一件总画，图底写藏着几件；没记的全画', { skip }, async () => {
  // 左边一块红的、中间一块绿的（批注说的是它）、右边一块蓝的。
  const bytes = model((add) => {
    add('red', square(), { color: [255, 0, 0], fields: { translation: [-3, 0, 0] } });
    add('green', square(), { color: [0, 255, 0], fields: { translation: [0, 0, 0.002] } });
    add('blue', square(), { color: [0, 0, 255], fields: { translation: [3, 0, 0] } });
  });
  const table = tableOf(readGlb(bytes).json, { src: 'f'.repeat(64) });
  const idOf = (name) => [...table.keys()].find((path) => table.get(path).name === name);
  assert.equal(table.get('model').parts, 3, '前提：认出三件');
  const [red, green, blue] = ['red', 'green', 'blue'].map(idOf);
  const turn = { yaw: 0, pitch: 0, dist: 20, target: [0, 0, 0] };
  const place = { part: green, src: 'f'.repeat(16), turn };
  const shot = async (more) => picture(bytes, viewOf(table, { place: { ...place, ...more } }), small);
  const pure = (made, [r, g, b]) => {
    let n = 0;
    for (let p = 0; p < made.width * small.height; p++) if (made.data[p * 4] === r && made.data[p * 4 + 1] === g && made.data[p * 4 + 2] === b) n++;
    return n;
  };
  const [all, some, one] = [await shot({}), await shot({ hidden: [red, green] }), await shot({ solo: [blue] })];
  assert.ok(pure(all, [255, 0, 0]) > 0 && pure(all, [0, 255, 0]) > 0 && pure(all, [0, 0, 255]) > 0);
  assert.deepEqual([pure(some, [255, 0, 0]), pure(some, [0, 255, 0]) > 0, pure(some, [0, 0, 255]) > 0], [0, true, true], '藏着的红不画，说着的绿总画');
  assert.deepEqual([pure(one, [255, 0, 0]), pure(one, [0, 255, 0]) > 0, pure(one, [0, 0, 255]) > 0], [0, true, true], '只看着蓝的，说着的绿也画');
  const view = viewOf(table, { place: { ...place, hidden: [red, green] } });
  assert.deepEqual([view.hidden, view.solo], [[red], undefined]);
  assert.deepEqual(viewOf(table, { place: { ...place, solo: [blue] } }).solo, [blue, green]);
  assert.deepEqual(['hidden', 'solo'].filter((key) => key in viewOf(table, { place })), []);
  // `area` 另说了角度的照样照它藏；只凑近一件（look only 写零件）、号不是照这一份说的，全画。
  assert.deepEqual(viewOf(table, { area: '左', place: { ...place, hidden: [red] } }).hidden, [red]);
  assert.equal(viewOf(table, { only: green }).hidden, undefined);
  assert.equal(viewOf(table, { place: { ...place, src: '0'.repeat(16), hidden: [red] } }).hidden, undefined);
  assert.equal(words({ view: head, hidden: 3 }), '看：0,0　藏着 3 件');
  assert.equal(words({ view: head, marked: '桌子', solo: 1 }), '看：0,0　橙框：桌子　只画着 1 件');
  assert.notDeepEqual(some.data, all.data);
});
