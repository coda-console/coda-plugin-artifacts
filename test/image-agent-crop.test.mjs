// 助手读写裁剪（plugin/lib/formats/image-agent.mjs、serve.mjs 的 boxesFor）：读到什么、回执说什么、盖不盖得掉人的。账和校验在 image-crop.test.mjs。
import assert from 'node:assert/strict';
import test from 'node:test';
import { BufferError } from '../plugin/lib/errors.mjs';
import { boxOf, matrixOf, sawOf } from '../plugin/lib/image/doc.mjs';
import { flatOf, frameOf, tilted } from '../plugin/lib/image/frame.mjs';
import { levelOf } from '../plugin/lib/image/level.mjs';
import { make } from '../plugin/lib/image/png.mjs';
import { boxesFor } from '../plugin/lib/image/serve.mjs';
import { imageEnv } from './support/image-env.mjs';
import { pngOf } from './support/image-files.mjs';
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
