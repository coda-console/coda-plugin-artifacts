// 助手读写裁剪（plugin/lib/formats/image-agent.mjs、serve.mjs 的 boxesFor）：读到什么、回执说什么、盖不盖得掉人的。账和校验在 image-crop.test.mjs。
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import test from 'node:test';
import { createBuffer } from '../plugin/lib/buffer.mjs';
import { BufferError } from '../plugin/lib/errors.mjs';
import { finish, render } from '../plugin/lib/image/core.mjs';
import { boxOf, matrixOf, sawOf } from '../plugin/lib/image/doc.mjs';
import { flatOf, frameOf, KIT, tilted } from '../plugin/lib/image/frame.mjs';
import { levelOf } from '../plugin/lib/image/level.mjs';
import { resize } from '../plugin/lib/image/pixels.mjs';
import { make } from '../plugin/lib/image/png.mjs';
import { scene, shotAt } from '../plugin/lib/image/scene.mjs';
import { boxesFor } from '../plugin/lib/image/serve.mjs';
import { draw } from '../plugin/lib/image/type.mjs';
import { photoOn } from '../plugin/lib/image/warp.mjs';
import { ARTIFACT_KIND } from '../plugin/lib/tools.mjs';
import { imageEnv } from './support/image-env.mjs';
import { look, pngOf } from './support/image-files.mjs';
import { CANVAS, photo, wall } from './support/leaning.mjs';
import { random } from './support/random.mjs';

const W = 300, H = 200, png = pngOf({ w: W, h: H, bits: 8, type: 6, samples: Array.from({ length: W * H * 4 }, (_, i) => (i % 4 === 3 ? 255 : (i * 7) % 256)) }, random(1));
const TITLE = { kind: 'text', name: '标题', at: [150, 60], text: { t: '好', size: 20, weight: 700, color: '#ff0000', align: 'left', line: 1.2 } };
const BOX = { at: [100, 50], size: [150, 100], tilt: 0 }, QUAD = [[20, 10], [280, 20], [270, 190], [30, 180]];
const set = (path, data) => ({ op: 'set', path, data }), update = (patch, ifMatch) => ({ op: 'update', path: 'frame', patch, ifMatch });

test('读：没裁过一句不提，要了也只说没有；裁过的给成品多大、加了多少边、拉没拉正、原图到成品怎么换', async (t) => {
  const env = await imageEnv(t, { '图.png': png });
  await env.open();
  const plain = await env.call('read', { ids: ['frame', 'canvas'] });
  assert.equal('frame' in plain, false);
  assert.deepEqual(plain.full[0], { id: 'frame', path: 'frame', data: null, hash: null, level: null });
  assert.deepEqual(plain.layers.map(({ id }) => id), ['photo']);
  const frame = { box: { ...BOX, quad: QUAD, tilt: 3 }, pose: { turn: 1 }, pad: [0, 0, 20, 0], size: { w: 90 } }, wrote = await env.call('write', { writes: [set('frame', frame)] });
  const { frame: crop, canvas, full } = await env.call('read', { ids: ['frame'] }), { out } = frameOf(await env.documents());
  assert.deepEqual([canvas.w, canvas.h], [W, H]); // 坐标还是原图的
  assert.deepEqual([full[0].data, full[0].hash, crop.hash], [frame, wrote.hashes.frame, wrote.hashes.frame]);
  const { map, hash, ...rest } = crop;
  assert.deepEqual(rest, { path: 'frame', w: out.w, h: out.h, quad: true, pad: [0, 0, 20, 0] });
  assert.deepEqual([out.w === 90 || out.h === 90, map.length], [true, 9]);
  // 四角拉正：换到成品上，左上角那一点在哪，和一步一步算的一样。
  const { map: exact, w, h } = frameOf(await env.documents()), go = (m, [x, y]) => { const k = m[6] * x + m[7] * y + m[8]; return [(m[0] * x + m[1] * y + m[2]) / k, (m[3] * x + m[4] * y + m[5]) / k]; };
  for (const point of [...QUAD, [150, 100]]) {
    const [got, want] = [go(map, point), go(exact, point)];
    assert.ok(Math.abs(got[0] - (want[0] * out.w) / w) < 0.01 && Math.abs(got[1] - (want[1] * out.h) / h) < 0.01, `${got} ${want}`);
  }
});

test('歪了几度：没裁过的也能问；照抄回的框写进去就平了；四边加过边的框不往里收；没要就不量；量的时候出事只在那一项里说', async (t) => {
  const shot = photo(wall, { lean: 3 }), env = await imageEnv(t, { '图.png': make(shot) });
  const leaning = (frame) => { const level = levelOf(shot, CANVAS, frame); return { ...level, box: tilted(CANVAS, frame, level.tilt) }; };
  await env.open();
  assert.equal('full' in await env.call('read'), false);
  const plain = (await env.call('read', { ids: ['frame', 'photo'] })).full;
  assert.deepEqual(plain[0], { id: 'frame', path: 'frame', data: null, hash: null, level: leaning() });
  assert.equal('level' in plain[1], false);
  const { tilt, box } = plain[0].level;
  assert.ok(Math.abs(tilt - 3) <= 0.4 && box.size[0] < 900);
  assert.deepEqual((await env.call('write', { writes: [set('frame', { box })] })).frame, { w: box.size[0], h: box.size[1] }); // 不露空，没有 bare
  const again = (await env.call('read', { ids: ['frame'] })).full[0];
  assert.deepEqual(again.level, leaning({ box }));
  assert.ok(Math.abs(again.level.tilt - tilt) <= 0.2, '摆平了再问，回的还是那个数');
  const { level } = env.desk;
  env.desk.level = async () => { throw new BufferError('unavailable', '算得太久，停了，原图没动'); };
  const late = await env.call('read', { ids: ['frame'] });
  env.desk.level = level;
  assert.deepEqual([late.full[0].level, late.full[0].data], [{ error: '算得太久，停了，原图没动' }, { box }]);
  await env.call('write', { writes: [update({ box: null, pad: [0, 40, 0, 0] }, late.full[0].hash)] });
  const { level: edged } = (await env.call('read', { ids: ['frame'] })).full[0];
  assert.deepEqual(edged.box, { at: [0, 0], size: [CANVAS.w, CANVAS.h], tilt: edged.tilt });
});

test('图层正好叫 frame、canvas 的照样读得到：两份都给、靠 path 分，level 只跟裁剪那一份；没有同名图层的和原来一样', async (t) => {
  const env = await imageEnv(t, { '图.png': png });
  await env.open();
  const alone = (await env.call('read', { ids: ['canvas', 'frame'] })).full;
  assert.deepEqual(alone.map(({ id, path }) => [id, path]), [['canvas', 'canvas'], ['frame', 'frame']]);
  const word = (name) => ({ kind: 'text', name, at: [20, 25], text: { t: name, size: 20, weight: 500, color: '#000000', align: 'left', line: 1 } });
  await env.call('write', { writes: [{ op: 'set', path: 'layers/frame', data: word('相框') }, { op: 'set', path: 'layers/canvas', data: word('画布') }] });
  const { layers, full } = await env.call('read', { ids: ['frame', 'canvas', 'photo'] }), documents = await env.documents();
  assert.deepEqual(layers.map(({ id }) => id).sort(), ['canvas', 'frame', 'photo']);
  assert.deepEqual(full.map(({ id, path }) => [id, path]), [['frame', 'frame'], ['frame', 'layers/frame'], ['canvas', 'canvas'], ['canvas', 'layers/canvas'], ['photo', 'layers/photo']]);
  for (const { path, data, hash, level } of full) {
    assert.deepEqual(data, documents.get(path) ?? null, path);
    assert.equal(hash, layers.find((one) => one.path === path)?.hash ?? (path === 'canvas' ? alone[0].hash : null), path);
    assert.equal(level !== undefined, path === 'frame', path);
  }
  // 读到的哈希拿来改那一层，改得成；裁过以后两份还是各是各的。
  const mine = full[1], wrote = await env.call('write', { writes: [{ op: 'update', path: mine.path, patch: { text: { t: '改过' } }, ifMatch: mine.hash }, set('frame', { round: 10 })] });
  const [crop, layer] = (await env.call('read', { ids: ['frame'] })).full;
  assert.deepEqual([crop.data, crop.hash], [{ round: 10 }, wrote.hashes.frame]);
  assert.deepEqual([layer.data.text.t, layer.hash, 'level' in layer], ['改过', wrote.hashes['layers/frame'], false]);
});

test('框里露空：回执和读到的都写几成，露一点点也不说成没露', async (t) => {
  const env = await imageEnv(t, { '图.png': png });
  await env.open();
  const wrote = async (box) => (await env.call('write', { writes: [set('frame', { box: { tilt: 0, ...box } })].map((one) => ({ ...one, ...(hash ? { ifMatch: hash } : {}) })) }));
  let hash;
  for (const [box, bare] of [[{ at: [-100, 0], size: [200, 200] }, 0.5], [{ at: [-1, 0], size: [301, 200] }, undefined], [{ at: [-2, 0], size: [300, 200] }, 0.01], [{ at: [0, 0], size: [300, 200] }, undefined]]) {
    const { hashes, frame } = await wrote(box);
    hash = hashes.frame;
    assert.deepEqual([frame.bare, (await env.call('read')).frame.bare], [bare, bare], JSON.stringify(box));
  }
});

test('写：回执说成品多大、给谁收住、还拉正着没有；只写层也说；去掉了是 null；没有空的 touched', async (t) => {
  const env = await imageEnv(t, { '图.png': png });
  await env.open();
  const none = await env.call('write', { writes: [set('layers/title', TITLE)] });
  assert.equal('frame' in none, false);
  const first = await env.call('write', { writes: [set('frame', { box: BOX })] });
  assert.deepEqual([first.written, first.frame, 'touched' in first, 'boxes' in first], [true, { w: 150, h: 100 }, false, false]);
  // 标题在框里；挪到框外面，框照旧是原图坐标。
  const hash = async (id) => (await env.call('read', { ids: [id] })).full[0].hash;
  const moved = await env.call('write', { writes: [{ op: 'update', path: 'layers/title', patch: { at: [40, 60] }, ifMatch: await hash('title') }] });
  assert.deepEqual([moved.frame, moved.boxes.title.out, moved.boxes.title.box[0] >= 40], [{ w: 150, h: 100 }, 'all', true]);
  const big = await env.call('write', { writes: [update({ size: { h: 5000 }, box: { quad: QUAD } }, await hash('frame'))] });
  assert.deepEqual([big.frame.held, big.frame.quad, big.frame.h < 5000], ['times', true, true]);
  // 换框没写 quad：原来那四个角还在，回执看得出；写了 null 才没有。
  const kept = await env.call('write', { writes: [update({ box: { ...BOX, size: [120, 90] }, size: { h: null, w: 60 } }, await hash('frame'))] });
  assert.deepEqual(kept.frame, { w: 60, h: 45, quad: true });
  assert.deepEqual((await env.call('write', { writes: [update({ box: { quad: null } }, await hash('frame'))] })).frame, { w: 60, h: 45 });
  await assert.rejects(env.call('write', { writes: [update({ size: { h: 45 } }, await hash('frame'))] }), { code: 'invalid', message: /w、h 只写一样/ });
  assert.equal((await env.call('write', { writes: [update({ box: null, size: null }, await hash('frame'))] })).frame, null);
  await env.call('write', { writes: [update({ round: 10 })] }); // 没有这份，不带哈希的 update 也收
  assert.equal((await env.call('write', { writes: [{ op: 'delete', path: 'frame', ifMatch: await hash('frame') }] })).frame, null);
  await assert.rejects(env.call('write', { writes: [set('canvas', {})] }), { code: 'invalid', message: /只能写 frame、layers\/<编号>：canvas/ });
});

test('拉正只写四个角：存的是写全的，留的是拉正以后整张；已经裁过的也一样；另带了一两样的不收，说清楚两种写法', async (t) => {
  const env = await imageEnv(t, { '图.png': png });
  await env.open();
  const { w, h } = flatOf({ w: W, h: H }, QUAD), full = { at: [0, 0], size: [w, h], tilt: 0, quad: QUAD }, stored = async () => (await env.documents()).get('frame');
  await env.call('read');
  const first = await env.call('write', { writes: [set('frame', { box: { quad: QUAD }, pad: [5, 5, 5, 5] })] });
  assert.deepEqual([first.frame, await stored()], [{ w: w + 10, h: h + 10, quad: true }, { box: full, pad: [5, 5, 5, 5] }]);
  const next = await env.call('write', { writes: [update({ box: { ...BOX, tilt: 4, quad: null } }, first.hashes.frame)] });
  const again = await env.call('write', { writes: [update({ box: { quad: QUAD } }, next.hashes.frame)] });
  assert.deepEqual(await stored(), { box: full, pad: [5, 5, 5, 5] });
  for (const some of [{ tilt: 2 }, { at: [0, 0], size: [w, h] }]) for (const write of [set('frame', { box: { quad: QUAD, ...some } }), update({ box: { quad: QUAD, ...some } })]) {
    await assert.rejects(env.call('write', { writes: [{ ...write, ifMatch: again.hashes.frame }] }), { code: 'invalid', message: /只有两种写法：只写 quad/ });
  }
  await assert.rejects(env.call('write', { writes: [update({ box: { quad: QUAD.toReversed() } }, again.hashes.frame)] }), { code: 'invalid', message: /写反了/ });
  assert.deepEqual(await stored(), { box: full, pad: [5, 5, 5, 5] });
});

test('人刚裁过，助手的头一次写到得晚：回冲突，盖不掉', async (t) => {
  const env = await imageEnv(t, { '图.png': png });
  await env.open();
  await env.call('read');
  const { src } = (await env.documents()).get('canvas');
  const cut = await env.ask('POST', `/files/${env.id}/act`, { session: 's1', origin: 'p-a', stack: 's-a', src, writeId: 'w-1', do: 'frame', set: { box: BOX } });
  assert.equal(cut.status, 200);
  await env.call('read');
  for (const write of [set('frame', { round: 20 }), update({ round: 20 })]) {
    const answer = await env.call('write', { writes: [write] });
    assert.deepEqual([answer.written, answer.conflicts[0].path, answer.conflicts[0].current], [false, 'frame', { box: BOX }]);
  }
  assert.deepEqual((await env.documents()).get('frame'), { box: BOX });
});

test('出没出画照眼前的成品看：加的边算画里，翻过的照翻过的；整张的调色、跟着一层走的圈不说', () => {
  const SRC = 'a'.repeat(64), common = (name, ord) => ({ name, by: 'agent', place: { in: null, ord } }), logo = { kind: 'picture', ...common('标', '2'), px: 'b'.repeat(64), of: [30, 20], at: [10, 20], size: [30, 20] };
  const tone = { kind: 'adjust', adjust: { type: 'invert' } }, ring = (points, layer, was) => ({ type: 'polygon', points, feather: 0, about: [{ layer, was: matrixOf(was), saw: sawOf(was) }] }), square = [[10, 20], [40, 20], [40, 40], [10, 40]];
  const photo = { kind: 'photo', ...common('照片', '1'), px: SRC };
  const documents = (frame) => new Map(Object.entries({
    canvas: { v: 1, w: W, h: H, src: SRC, kind: 'png', space: 'srgb' }, 'layers/photo': photo, 'layers/logo': logo,
    'layers/all': { ...tone, ...common('整张', '3') }, 'layers/spot': { ...tone, ...common('圈照片', '4'), area: ring(square, 'photo', photo) }, 'layers/on': { ...tone, ...common('圈小图', '5'), area: ring(square, 'logo', logo) },
    ...(frame ? { frame } : {}),
  }));
  const outs = (frame, change = () => {}) => {
    const docs = documents(frame);
    change(docs);
    const boxes = new Map(['photo', 'logo', 'all', 'spot', 'on'].map((id) => [id, boxOf(docs, id)])), told = boxesFor(docs, boxes);
    for (const [id, box] of boxes) assert.deepEqual(told[id].box, box);
    return Object.fromEntries(Object.entries(told).flatMap(([id, { out }]) => (out ? [[id, out]] : [])));
  };
  const put = (at) => (docs) => docs.set('layers/logo', { ...logo, at });
  assert.deepEqual(outs(), {});
  assert.deepEqual(outs(undefined, put([-10, 20])), { logo: 'part', on: 'part' }); // 没裁过的照旧
  assert.deepEqual(outs({ box: BOX }), { logo: 'all', spot: 'all' });
  assert.deepEqual(outs({ box: { ...BOX, at: [20, 0] } }), { logo: 'part', spot: 'part' });
  assert.deepEqual(outs({ pad: [0, 0, 0, 50] }, put([-40, 20])), {});
  assert.deepEqual(outs({ pad: [0, 0, 0, 50] }, put([-60, 20])), { logo: 'part' });
  assert.deepEqual(outs({ pad: [0, 0, 0, 50], pose: { turn: 0, mirror: true } }, put([290, 20])), { logo: 'part' }); // 边翻到右边去了
});

// ---- 四处说的是同一张图 ----
/** 不是正方形，四角四个颜色，底色反过来看得出是另一个颜色。 */
const BG = [200, 120, 60], INVERTED = BG.map((v) => 255 - v), CORNERS = [[220, 20, 20], [20, 180, 40], [30, 60, 220], [240, 220, 20]], PINK = [230, 30, 200];
const cornered = make({ w: W, h: H, data: new Uint8ClampedArray(W * H * 4).map((_, i) => {
  const x = (i >> 2) % W, y = Math.floor((i >> 2) / W), mark = (x < 40 || x >= W - 40) && (y < 40 || y >= H - 40) ? CORNERS[(y < 40 ? 0 : 2) + (x < 40 ? 0 : 1)] : BG;
  return i % 4 === 3 ? 255 : mark[i % 4];
}) });
const LOGO = make({ w: 30, h: 20, data: new Uint8ClampedArray(30 * 20 * 4).map((_, i) => [...PINK, 255][i % 4]) });
/** 照原图坐标说的几处，该是什么颜色。圈跨到右边外面，反相。 */
const PLACES = [['左上角', [20, 20], CORNERS[0]], ['右上角', [280, 20], CORNERS[1]], ['左下角', [20, 180], CORNERS[2]], ['右下角', [280, 180], CORNERS[3]],
  ['小图', [115, 100], PINK], ['圈里', [265, 100], INVERTED], ['圈外面', [225, 100], BG], ['圈的下沿里', [262, 134], INVERTED], ['圈的下沿外', [262, 147], BG]];
const flat = flatOf({ w: W, h: H }, [[6, 4], [294, 10], [290, 194], [10, 190]]);
const FRAMES = {
  右转再裁: { pose: { turn: 1 }, box: { at: [6, 4], size: [286, 190], tilt: 0 } },
  拉正再加四边: { box: { at: [0, 0], size: [flat.w, flat.h], tilt: 0, quad: [[6, 4], [294, 10], [290, 194], [10, 190]] }, pad: [34, 10, 12, 40], fill: '#ffffff' },
  缩小: { size: { w: 150 } },
};

for (const [name, frame] of Object.entries(FRAMES)) {
  test(`四处说的是同一张图，${name}：read 的宽高和换算、整张看到的、写回解开的、重开以后合的`, async (t) => {
    const env = await imageEnv(t, { '图.png': cornered, '素材/标.png': LOGO });
    await env.open();
    await env.call('write', { writes: [set('layers/word', { kind: 'text', name: '字', at: [120, 40], text: { t: '周末', size: 24, weight: 700, color: '#000000', align: 'left', line: 1.2 } }),
      set('layers/logo', { kind: 'picture', name: '标', src: '素材/标.png', at: [100, 90], size: [30, 20] }),
      set('layers/ring', { kind: 'adjust', name: '反相', adjust: { type: 'invert' }, area: { type: 'polygon', points: [[245, 60], [340, 60], [340, 140], [245, 140]], feather: 0 } }), set('frame', frame)] });
    const { frame: said, canvas } = await env.call('read');
    assert.deepEqual([canvas.w, canvas.h], [W, H]);
    const picture = async (input) => look(Buffer.from(await (await env.mock.openStream(ARTIFACT_KIND, 'look', { file: env.path, ...input }, 's1')).arrayBuffer()));
    const whole = await picture({});
    // 带 area 的照原图坐标、带 only 的只有那一层，裁过也一样。
    const corner = await picture({ area: '260,160,40,40' }), alone = await picture({ only: 'logo' });
    assert.ok(corner.data.every((v, i) => v === [...CORNERS[3], 255][i % 4]), `${name}：area`);
    assert.deepEqual([...alone.data.subarray(((100 * W) + 115) * 4, ((100 * W) + 115) * 4 + 4)], [...PINK, 255], `${name}：only`);
    await env.buffer.flush(env.id);
    const written = await look(await env.disk());
    // 重开：读回来的文档，照页面的办法合（照片照这份框取，平面多大合多大）。
    await env.buffer.close();
    const again = createBuffer({ host: env.host, state: env.state, writeDelayMs: 60_000, idleMs: 60_000, heartbeatMs: 60_000, watchDelayMs: 60_000 });
    t.after(() => again.close());
    await again.open({ session: 's1', path: env.path });
    const documents = new Map((await again.snapshot(env.id)).documents.map(({ path, data }) => [path, data])), plane = frameOf(documents), sha = (bytes) => createHash('sha256').update(bytes).digest('hex');
    assert.deepEqual([documents.get('canvas').src, documents.get('layers/logo').px, documents.get('frame')], [sha(cornered), sha(LOGO), frame], '重开以后还是这几份');
    const [, , pw, ph] = shotAt(plane, 1), photo = photoOn(documents.get('canvas'), documents.get('frame'), await look(cornered), [pw, ph]), logo = await look(LOGO);
    const sizeOf = ({ text }) => (({ at, w, h }) => ({ at, w, h }))(draw(text));
    const [doc, get] = scene(documents, { framed: true, sizeOf, pieceOf: (layer) => (layer.kind === 'photo' ? { ...photo, at: [0, 0] } : layer.kind === 'text' ? draw(layer.text) : { ...resize(logo, ...layer.size), at: [0, 0] }) });
    const under = doc.end.fill && [1, 3, 5].map((i) => Number.parseInt(doc.end.fill.slice(i, i + 2), 16));
    const page = { w: doc.w, h: doc.h, data: finish(render(doc, get, 0, 0, doc.w, doc.h), { x: 0, y: 0, w: doc.w, h: doc.h }, doc, under) };
    // 宽高：read 说的、看到的、写出来的是一个数；页面的是平面，不缩的就是它。
    assert.deepEqual([[whole.w, whole.h], [written.w, written.h]], [[said.w, said.h], [said.w, said.h]], name);
    assert.deepEqual([page.w, page.h], [plane.w, plane.h], name);
    assert.equal(sha(whole.data), sha(written.data), `${name}：看到的和写回的`);
    if (said.w === plane.w && said.h === plane.h) assert.equal(sha(page.data), sha(written.data), `${name}：重开合的和写回的`);
    else assert.equal(name, '缩小');
    // 换算：read 的 map 指到哪，三张图那儿就是原图上那处的颜色。
    for (const [spot, point, color] of PLACES) {
      const to = KIT.through(said.map, point);
      for (const [which, image, kx, ky] of [['整张看', whole, 1, 1], ['写回', written, 1, 1], ['重开', page, plane.w / said.w, plane.h / said.h]]) {
        const x = Math.floor(to[0] * kx), y = Math.floor(to[1] * ky), got = [...image.data.subarray((y * image.w + x) * 4, (y * image.w + x) * 4 + 3)];
        assert.ok(x >= 0 && y >= 0 && x < image.w && y < image.h && got.every((v, i) => Math.abs(v - color[i]) <= 2), `${name}，${which}，${spot} ${point} → ${[x, y]}：${got}，该是 ${color}`);
      }
    }
    // 字也在：整张里黑色的点有一片。
    assert.ok(whole.data.filter((v, i) => i % 4 === 0 && v < 30 && whole.data[i + 1] < 30 && whole.data[i + 2] < 30).length > 20, `${name}：没见着字`);
  });
}
