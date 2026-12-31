// 裁过的图怎么画的随机核对（scene 的 framed、finish、warp.mjs）：每条一个函数，收「哪一份代码」和种子，回各种情形碰到几次。
import assert from 'node:assert/strict';
import * as CORE from '../../plugin/lib/image/core.mjs';
import { shotAt } from '../../plugin/lib/image/scene.mjs';
import { aim, apply, layersOf } from '../../plugin/lib/image/doc.mjs';
import { frameOf, KIT, planeOf } from '../../plugin/lib/image/frame.mjs';
import { resize } from '../../plugin/lib/image/pixels.mjs';
import { photoOn } from '../../plugin/lib/image/warp.mjs';
import { counter, randomFrame, slow } from './frame-rounds.mjs';
import { blob, fresh, world } from './image-world.mjs';
import { random } from './random.mjs';

const same = (a, b, why) => {
  if (Buffer.from(a.buffer, a.byteOffset, a.length).equals(Buffer.from(b.buffer, b.byteOffset, b.length))) return;
  const at = a.findIndex((v, i) => v !== b[i]);
  assert.fail(`${why}：第 ${at >> 2} 个点起不一样，${[...a.subarray(at & ~3, (at & ~3) + 4)]} 和 ${[...b.subarray(at & ~3, (at & ~3) + 4)]}`);
};
/** `whole` × `tall` 切成随便大小的几格，先后也随便。 */
export function cellsOf(r, whole, tall, size) {
  const out = [];
  for (let y = 0; y < tall; y += size) for (let x = 0; x < whole; x += size) out.splice(r.int(out.length + 1), 0, [x, y, Math.min(size, whole - x), Math.min(size, tall - y)]);
  return out;
}
const put = (all, whole, [x, y, w, h], one) => { for (let j = 0; j < h; j++) all.set(one.subarray(j * w * 4, (j + 1) * w * 4), ((y + j) * whole + x) * 4); };

/** 一张随机的图，带一份随机的裁法；画布不太大。`pieceOf` 里的原图是没裁的那张。 */
function framedWorld(seed, { steps = 5, most = 260_000, cells = false } = {}) {
  const it = world(seed, { cells }), { r, documents } = it, canvas = documents.get('canvas');
  for (let i = 0; i < 4; i++) it.add();
  for (let i = 0; i < steps; i++) it.step();
  for (const [path, data] of documents) if (data.area && r.int(2)) documents.set(path, { ...data, area: { ...data.area, feather: r.pick([500, r.int(501)]) } }); // world 里的羽化都很小
  for (let i = 0; ; i++) {
    const frame = randomFrame(r, canvas, { calm: true }), plane = planeOf(canvas, frame);
    if (i < 200 && plane.w * plane.h > most) continue;
    if (i < 200) documents.set('frame', frame);
    break;
  }
  const photo = { w: canvas.w, h: canvas.h, data: blob(random(seed + 5), canvas.w, canvas.h, canvas.kind === 'jpeg') }, own = it.pieceOf(1);
  return { ...it, canvas, photo, frame: documents.get('frame') ?? {}, sizeOf: (layer) => { const { w, h, at } = own(layer); return { w, h, at }; } };
}

/**
 * 一格一格拼的和整张算的一个字节不差。页面那边：照片一块一块取、画面一格一格画、一格一格垫底切角，还隔着取几点；整张那边：照片整块取、整张画、整张收尾，缓存从头开始。
 * `page`：页面用的那一份 { scene, render, finish, soft, photoOn }。
 */
export async function piecesAgree(page, seeds, options) {
  const { seen, hit } = counter();
  for (const seed of seeds) {
    const { r, documents, pieceOf, maskOf, canvas, photo, frame, sizeOf } = framedWorld(seed, options), { out, n: own, way, ...plane } = frameOf(documents), clean = await fresh();
    // 照平面的大小，或者照后台写回那样：成品比平面小的直接合成那么大。
    const n = own > 1 && own < 40 && r.int(2) ? own : 1, size = n > 1 ? [out.w, out.h] : undefined, it = n > 2 ? resize(photo, Math.ceil(photo.w / 2), Math.ceil(photo.h / 2)) : photo;
    const why = `种子 ${seed}，n ${n}，${JSON.stringify(frame)}`, [, , W, H] = shotAt(plane, n, size);
    const taken = photoOn(canvas, frame, it, [W, H]), tiles = [], all = new Uint8ClampedArray(W * H * 4);
    for (const cell of cellsOf(r, W, H, r.pick([64, 97, 150]))) {
      const one = page.photoOn(canvas, frame, it, [W, H], cell);
      tiles.push({ ...one, at: cell.slice(0, 2) });
      put(all, W, cell, one.data);
    }
    same(all, taken.data, `${why}：照片一格一格取`);
    const how = { n, framed: true, size, sizeOf, maskOf }, others = pieceOf(n >= 8 ? 8 : n >= 4 ? 4 : n >= 2 ? 2 : 1);
    const [doc, get] = page.scene(documents, { ...how, pieceOf: (layer) => (layer.kind === 'photo' ? tiles : others(layer)) });
    const [doc2, get2] = clean.scene(documents, { ...how, pieceOf: (layer) => (layer.kind === 'photo' ? { ...taken, at: [0, 0] } : others(layer)) });
    const want = clean.render(doc2, get2, 0, 0, doc2.w, doc2.h), got = new Uint8ClampedArray(want.length);
    const under = frame.fill === 'blur' ? clean.soft(want, doc2.w, doc2.h) : frame.fill ? [r.int(256), r.int(256), r.int(256)] : null;
    const whole = clean.finish(want, { x: 0, y: 0, w: doc2.w, h: doc2.h }, doc2, under);
    for (const cell of cellsOf(r, doc.w, doc.h, r.pick([256, 97, 130]))) {
      const [x, y, w, h] = cell;
      put(got, doc.w, cell, page.finish(page.render(doc, get, x, y, w, h), { x, y, w, h }, doc, under));
    }
    same(got, whole, why);
    const skip = 2 + r.int(3), x = r.int(doc.w), y = r.int(doc.h), w = Math.ceil((doc.w - x) / skip), h = Math.ceil((doc.h - y) / skip);
    const thin = page.finish(page.render(doc, get, x, y, w, h, skip), { x, y, w, h, step: skip }, doc, under);
    for (let k = 0; k < 30; k++) {
      const [a, b] = [r.int(w), r.int(h)], i = ((y + b * skip) * doc.w + x + a * skip) * 4, j = (b * w + a) * 4;
      assert.deepEqual([...thin.subarray(j, j + 4)], [...whole.subarray(i, i + 4)], `${why}，隔 ${skip} 取一个`);
    }
    const { box, pose, pad, round } = frame, hidden = documents.get('layers/photo').hidden;
    hit('照成品的大小合', n > 1), hit('歪了', !!box?.tilt), hit('拉正了', !!box?.quad), hit('转了翻了', !!pose), hit('加了边', !!pad?.some(Boolean)), hit('圆角', !!round && way !== 'same');
    hit('模糊垫底', frame.fill === 'blur' && !!under), hit('一色垫底', Array.isArray(under)), hit('藏了照片的 JPG', !!hidden && canvas.kind === 'jpeg'), hit('带圈的', doc.layers.some((one) => one.mask));
    if (options?.cells) for (const { area, kind: what } of layersOf(documents)) hit(`${what === 'photo' ? '照片' : '调色'}的${area?.type === 'pixels' ? '像素圈' : '点圈'}${area?.invert ? '，反过来' : ''}`, !!area);
    hit('等于没写', way === 'same'), hit('有光晕', doc.layers.some((one) => one.shadow));
  }
  return seen;
}

/** 写了等于没写的一份：给不给 `framed`，单子和像素都一样，收尾一个点都不碰。`code`：{ scene, render, finish }。 */
export function nothingMoves(code, seeds, options) {
  const { seen, hit } = counter();
  for (const seed of seeds) {
    const it = world(seed, options), { r, documents, pieceOf, maskOf } = it, { w, h, kind } = documents.get('canvas'), n = r.pick([1, 1, 2, 4, 8]);
    for (let i = 0; i < 4; i++) it.add();
    for (let i = 0; i < 4; i++) it.step();
    const frame = r.int(6) === 0 ? undefined : Object.fromEntries(Object.entries({
      box: { at: [0, 0], size: [w, h], tilt: 0, ...(r.int(2) ? { quad: [[0, 0], [w, 0], [w, h], [0, h]] } : {}) }, pose: { turn: 0 }, pad: [0, 0, 0, 0], round: 0, size: r.pick([{ w }, { h }]), ...(kind === 'jpeg' ? { fill: r.pick(['blur', '#ff0000']) } : {}),
    }).filter(() => r.int(2)));
    if (frame) documents.set('frame', frame);
    assert.equal(frameOf(documents).way, 'same', `种子 ${seed}`);
    const plain = code.scene(documents, { n, pieceOf: pieceOf(n), maskOf }), [doc, get] = code.scene(documents, { n, pieceOf: pieceOf(n), maskOf, framed: true }), why = `种子 ${seed} ${JSON.stringify(frame)}`;
    assert.deepEqual(doc, plain[0], why);
    assert.ok(!('end' in doc), why);
    const one = code.render(doc, get, 0, 0, doc.w, doc.h), kept = one.slice();
    same(one, code.render(...plain, 0, 0, doc.w, doc.h), why);
    same(code.finish(one, { x: 0, y: 0, w: doc.w, h: doc.h }, doc, [9, 9, 9]), kept, `${why}：收尾`);
    hit('没有这份', !frame), hit('有这份', !!frame), hit('空的一份', !!frame && Object.keys(frame).length === 0), hit('缩小的', n > 1), hit('写着四个点', !!frame?.box?.quad), hit('JPG 写了底色', !!frame?.fill);
  }
  return seen;
}

/** 照片落在哪：照着几何一点一点反算，拿颜色慢慢变的图比；四边以内该空的空、该有的有。没歪没拉正的一个点一个点照搬。 */
export function photosAgree(take, seeds) {
  const { seen, hit } = counter();
  for (const seed of seeds) {
    const r = random(seed), canvas = { w: 40 + r.int(300), h: 40 + r.int(260), kind: 'png' }, { w, h } = canvas;
    let frame;
    const [side, near] = [20 + r.int(canvas.w >> 2), 30 + r.int(canvas.h >> 2)];
    if (r.int(4) === 0) frame = { box: { at: [-200 - r.int(300), -50 - r.int(100)], size: [500, 300], tilt: r.pick([0, 9]), quad: [[0, 0], [side, 0], [side, near >> 1], [0, near]] } }; // 收得很快：消失线穿过照片，那一头的翻到左边去
    else do frame = randomFrame(r, canvas, { calm: true }); while (planeOf(canvas, frame).w * planeOf(canvas, frame).h > 600_000);
    const { box, pose } = frame, plane = planeOf(canvas, { box, pose }), smooth = { w, h, data: new Uint8ClampedArray(w * h * 4) }, exact = !box?.tilt && !box?.quad;
    for (let y = 0, i = 0; y < h; y++) for (let x = 0; x < w; x++, i += 4) smooth.data.set([(x * 255) / (w - 1), (y * 255) / (h - 1), exact ? (x * 7 + y * 13) % 256 : 90, 255], i);
    const by = exact && r.int(2) ? 1 : r.pick([1, 1.37, 2]), W = Math.ceil(plane.w / by), H = Math.ceil(plane.h / by), { data } = take(canvas, frame, smooth, [W, H]), why = `种子 ${seed}，${by}，${JSON.stringify([w, h, frame])}`;
    for (let k = 0; k < 200; k++) {
      const [u, v] = [r.int(W), r.int(H)], [X, Y] = [((u + 0.5) * plane.w) / W, ((v + 0.5) * plane.h) / H], [a, b, c, d, e, f, g, i, j] = plane.back, o = (v * W + u) * 4, got = [...data.subarray(o, o + 4)];
      const deep = g * X + i * Y + j, at = [(a * X + b * Y + c) / deep, (d * X + e * Y + f) / deep], inside = deep > 0 && at[0] >= 0 && at[1] >= 0 && at[0] <= w && at[1] <= h;
      const rim = Math.min(Math.abs(at[0]), Math.abs(at[1]), Math.abs(at[0] - w), Math.abs(at[1] - h)) < 1e-6 || Math.abs(deep) < 1e-9;
      if (rim) continue;
      assert.equal(got[3], inside ? 255 : 0, `${why} ${[u, v]} 在照片的 ${at}`);
      hit('翻到背后的点', deep < 0), hit('除出来落在照片里、其实在背后的', deep < 0 && at[0] >= 0 && at[1] >= 0 && at[0] <= w && at[1] <= h), hit('照片外面的点', !inside);
      if (!inside) continue;
      if (exact && by === 1) {
        const [x, y] = at.map(Math.floor);
        assert.deepEqual(got.slice(0, 3), [...smooth.data.subarray((y * w + x) * 4, (y * w + x) * 4 + 3)], why);
        hit('照搬的点');
        continue;
      }
      const want = [((Math.min(w - 1, Math.max(0, at[0] - 0.5))) * 255) / (w - 1), ((Math.min(h - 1, Math.max(0, at[1] - 0.5))) * 255) / (h - 1)];
      assert.ok(Math.abs(got[0] - want[0]) < 2.2 && Math.abs(got[1] - want[1]) < 2.2, `${why} ${[u, v]}：${got} 该是 ${want}`); // 2.2：小图上一个点差六级，取样的位置按 1/256 一档，边上三次的那条线会多弯一点
      hit('取样的点');
    }
  }
  return seen;
}

const inside = (ring, [x, y]) => ring.reduce((odd, [ax, ay], i) => {
  const [bx, by] = ring[(i + 1) % ring.length];
  return (ay <= y) !== (by <= y) && x < ax + ((y - ay) / (by - ay)) * (bx - ax) ? !odd : odd;
}, false);
/** 一点离这圈线多近。 */
const gap = (ring, [x, y]) => Math.min(...ring.map(([ax, ay], i) => {
  const [bx, by] = ring[(i + 1) % ring.length], [dx, dy] = [bx - ax, by - ay], t = Math.min(1, Math.max(0, ((x - ax) * dx + (y - ay) * dy) / (dx * dx + dy * dy || 1)));
  return Math.hypot(x - ax - t * dx, y - ay - t * dy);
}));

/**
 * 一层圈的调色：单子里的那一圈（代号里的点）该在哪。照笨办法 `by`（frame-rounds 的 slow）另算，不问换算圈的那个函数。
 * 只圈着一个字、一张小图的：跟着那一层的正中平移，形状不变。别的照照片走：平面上的一点在不在圈里，和它在照片上的那一点在不在圈里是一回事。
 */
function ringPlaced({ documents, layer, drawn, frame, plane, canvas, piece, n, seed, why, hit }) {
  const followed = aim(documents, layer), { about, points } = layer.area;
  if (!followed.ok) return assert.equal(drawn.length, 0, `${why} ${layer.id} 停用了的不画`);
  const by = slow(canvas, frame), aimed = points.map((point) => apply(followed.map, point)), got = drawn[0] && JSON.parse(drawn[0].mask.px.slice(5))[0].map((p) => p.map((v) => v * n));
  const it = about.length === 1 ? documents.get(`layers/${about[0].layer}`) : null, where = `${why} ${layer.id}`;
  const seenIt = (kind) => {
    hit('圈'), hit(kind);
    hit('转过翻过以后的圈', !!frame.pose), hit('摆平以后的圈', !!frame.box?.tilt), hit('拉正以后的圈', !!frame.box?.quad);
  };
  if (it?.kind === 'text' || it?.kind === 'picture') {
    const own = piece(it), box = it.kind === 'text' ? [it.at[0] + own.at[0], it.at[1] + own.at[1], own.w, own.h] : [...it.at, ...it.size], middle = [box[0] + box[2] / 2, box[1] + box[3] / 2];
    if (!(by.depth(middle) > 0)) return assert.equal(drawn.length, 0, `${where}：那一层换不过去，圈也不画`);
    const move = by.to(middle).map((v, i) => v - middle[i]);
    assert.equal(got?.length, aimed.length, where);
    for (const [i, point] of aimed.entries()) for (const k of [0, 1]) {
      // 挪的量取整：正好在半个点上的，两种取法都算对。
      const half = Math.abs(move[k] - Math.floor(move[k]) - 0.5) < 1e-6;
      assert.ok(Math.abs(got[i][k] - point[k] - Math.round(move[k])) <= (half ? 1 : 0) + 1e-6, `${where} 第 ${i} 个点在 ${got[i]}，原图上 ${point}，那一层挪了 ${move}`);
    }
    return seenIt('只圈着一层');
  }
  const depths = aimed.map(by.depth);
  if (depths.every((d) => d <= 0)) return assert.equal(drawn.length, 0, `${where}：整圈在消失线那一头`);
  const onPlane = (p) => p[0] >= 0 && p[1] >= 0 && p[0] <= plane.w && p[1] <= plane.h;
  if (aimed.some((point, i) => depths[i] > 0 && onPlane(by.to(point)))) assert.equal(drawn.length, 1, `${where}：有点在平面上，该画`);
  if (!got) return;
  // 落在平面上的顶点一个不少；整圈都在平面上的，一点都没得切，顶点照着次序一个对一个。平面外面很远的那一截切掉，切在哪不比。
  const behind = depths.some((d) => d <= 0), seats = aimed.map((point, i) => (depths[i] > 0 ? by.to(point) : null)), all = seats.every((at) => at && onPlane(at));
  const meets = (one, at) => [0, 1].every((k) => Math.abs(one[k] - at[k]) <= 1e-6 * (1 + Math.abs(at[k])));
  if (all) assert.equal(got.length, aimed.length, where);
  for (const [i, at] of seats.entries()) {
    if (at && onPlane(at)) assert.ok(all ? meets(got[i], at) : got.some((one) => meets(one, at)), `${where} 第 ${i} 个点该在 ${at}，圈是 ${JSON.stringify(got)}`);
  }
  hit('顶点照着次序比过的', all);
  const dice = random(seed * 31 + 7), where2 = Array.from({ length: 40 }, () => [dice.next() * plane.w, dice.next() * plane.h]);
  for (let i = 0; i < 12; i++) {
    const [a, b, c] = [dice.pick(aimed), dice.pick(aimed), dice.pick(aimed)], p = [0, 1].map((k) => (a[k] + b[k] + c[k]) / 3);
    if (by.depth(p) > 1e-3 && onPlane(by.to(p))) where2.push(by.to(p));
  }
  for (const at of where2) {
    const back = KIT.through(plane.back, at);
    if (back && !(by.depth(back) > 1e-6)) continue;
    if (back) assert.ok(Math.hypot(...by.to(back).map((v, k) => v - at[k])) < 1e-3 * (1 + Math.max(plane.w, plane.h) / 1000), `${where}：平面上 ${at} 换回去对不上`);
    if ((back && gap(aimed, back) < 1e-3 * Math.max(1, ...back.map(Math.abs))) || gap(got, at) < 1e-3) continue;
    const should = !!back && inside(aimed, back);
    assert.equal(inside(got, at), should, `${where}：平面上 ${at}（照片的 ${back}）该${should ? '在' : '不在'}圈里`);
    hit('圈里的点', should);
  }
  seenIt(about.length > 1 ? '圈着两层' : '圈照片');
  hit('圈跨过消失线', behind);
}

/** 字、小图、圈画在哪：照几何另算一遍。`scene`：哪一份。 */
export function placesAgree(scene, seeds) {
  const { seen, hit } = counter();
  for (const seed of seeds) {
    const { r, documents, pieceOf, canvas, frame, sizeOf } = framedWorld(seed, { most: 4e6 }), { way, ...plane } = frameOf(documents);
    if (way === 'same') continue;
    const n = r.pick([1, 2, 4, 1.7]), piece = pieceOf(1), [doc] = scene(documents, { n, framed: true, sizeOf, pieceOf: (layer) => (layer.kind === 'photo' ? null : piece(layer)) }), why = `种子 ${seed}，n ${n}，${JSON.stringify(frame)}`;
    assert.deepEqual([doc.w, doc.h], [Math.ceil(plane.w / n), Math.ceil(plane.h / n)], why);
    for (const layer of layersOf(documents)) {
      const drawn = doc.layers.filter(({ id }) => id === layer.id);
      if (layer.hidden || layer.kind === 'photo') { assert.equal(drawn.length, 0, why); continue; }
      if (layer.kind === 'adjust') {
        if (layer.area) ringPlaced({ documents, layer, drawn, frame, plane, canvas, piece, n, seed, why, hit });
        if (drawn[0]?.mask) {
          const { about, points, feather } = layer.area, one = about.length === 1 && documents.get(`layers/${about[0].layer}`), code = JSON.parse(drawn[0].mask.px.slice(5));
          assert.ok(code[1] * n <= 500 + 1e-9, why);
          if (!frame.box?.quad) assert.ok(Math.abs(code[1] * n - feather) < 1e-6, `${why}：没拉正的，羽化不该变`);
          // 羽化照圈中心放大了多少：没拉正的不变，拉正了的另外量一小段。
          else if (one?.kind === 'photo' && about[0].was.join() === '1,0,0,1,0,0' && feather) {
            const mid = [0, 1].map((k) => (Math.min(...points.map((p) => p[k])) + Math.max(...points.map((p) => p[k]))) / 2), at = (x, y) => KIT.through(plane.map, [mid[0] + x, mid[1] + y]);
            // 伸到平面很外面的一截会先切掉，中心跟着变：那样的圈不拿来比。
            const [a, b, c] = [at(0, 0), at(0.01, 0), at(0, 0.01)], deep = Math.max(...[[0, 0], [plane.w, 0], [0, plane.h], [plane.w, plane.h]].map(([x, y]) => plane.back[6] * x + plane.back[7] * y + plane.back[8]));
            if (a && b && c && points.every(([x, y]) => (plane.map[6] * x + plane.map[7] * y + plane.map[8]) * deep > 0.6)) {
              const grow = Math.sqrt(Math.abs((b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]))) * 100, want = Math.min(500, feather * grow);
              assert.ok(Math.abs(code[1] * n - want) < want * 0.01 + 0.01, `${why}：羽化 ${code[1] * n}，该是 ${want}`);
              hit('拉正以后羽化跟着放大'), hit('羽化收在 500', feather * grow > 500);
            }
          }
        }
        continue;
      }
      const own = piece(layer), box = layer.kind === 'text' ? [layer.at[0] + own.at[0], layer.at[1] + own.at[1], own.w, own.h] : [...layer.at, ...layer.size];
      const to = KIT.through(plane.map, [box[0] + box[2] / 2, box[1] + box[3] / 2]), move = to && [Math.round(to[0] - box[0] - box[2] / 2), Math.round(to[1] - box[1] - box[3] / 2)];
      const out = !move || box[0] + move[0] >= plane.w || box[1] + move[1] >= plane.h || box[0] + move[0] + box[2] <= 0 || box[1] + move[1] + box[3] <= 0;
      assert.equal(drawn.length, out ? 0 : 1, `${why} ${layer.id} 在 ${move}`);
      hit('换不过去的', !move), hit('整个在裁掉的地方', out && !!move), hit('画在边上的', !out && !!frame.pad);
      if (out) continue;
      assert.deepEqual(drawn[0].at, layer.at.map((v, i) => Math.round((v + move[i]) / n) + own.at[i]), `${why} ${layer.id}`);
      hit('挪了的', move.some(Boolean));
    }
    hit(`底是${canvas.kind}`);
  }
  return seen;
}

/**
 * 藏了照片的 JPG 底下那张白纸：没歪没拉正的，形状和取一张不透明的图（`photoOn`）不空的地方一个点不差，照原样大小的、缩过的取都一样；也没去要照片的像素。
 * `scene`：哪一份 scene.mjs 的。
 */
export function paperAgrees(scene, seeds) {
  const { seen, hit } = counter(), src = 'a'.repeat(64);
  for (const seed of seeds) {
    const r = random(seed), [w, h] = [16 + r.int(60), 16 + r.int(60)], canvas = { v: 1, w, h, src, kind: 'jpeg', space: 'srgb' };
    let frame;
    do {
      frame = { ...randomFrame(r, canvas, { calm: true }), fill: '#00ff00' };
      if (r.int(3) === 0) frame.box = { at: [r.int(2 * w) - w, r.int(2 * h) - h], size: [16 + r.int(2 * w), 16 + r.int(2 * h)], tilt: 0 };
      if (frame.box) frame.box = { at: frame.box.at, size: frame.box.size, tilt: 0 };
    } while (planeOf(canvas, frame).w * planeOf(canvas, frame).h > 200_000);
    const documents = new Map([['canvas', canvas], ['layers/photo', { kind: 'photo', name: '照片', by: 'file', place: { in: null, ord: '1' }, px: src, hidden: true }], ['frame', frame]]);
    const { out, n: own, way, ...plane } = frameOf(documents);
    if (way === 'same') continue;
    // 照平面的大小、照成品的大小、页面那几档、随便哪个大小：除不尽的、正中刚好压在照片边上的都有。
    const [n, size] = r.pick([[1], [own, own > 1 ? [out.w, out.h] : undefined], [2], [4], ...Array(2).fill([1, 2, 3, 5, 6].map((k) => k + r.int(3) / 2).map((k) => [k, [plane.w, plane.h].map((v) => Math.max(1, Math.round(v / k)))])[r.int(5)])]);
    const why = `种子 ${seed}，n ${n}，${size} ${JSON.stringify([w, h, frame])}`, [X, Y, W, H] = shotAt(plane, n, size);
    const [doc, get] = scene(documents, { n, size, framed: true, pieceOf: () => assert.fail(`${why}：没歪没拉正的不用问照片`) }), { render } = CORE, got = render(doc, get, 0, 0, doc.w, doc.h);
    for (const by of n > 1 ? [1, 2] : [1]) {
      const it = { w: Math.ceil(w / by), h: Math.ceil(h / by) }, taken = photoOn(canvas, frame, { ...it, data: new Uint8ClampedArray(it.w * it.h * 4).fill(255) }, [W, H]).data;
      let bare = 0;
      for (let y = 0; y < doc.h; y++) for (let x = 0; x < doc.w; x++) {
        const inside = x >= X && y >= Y && x < X + W && y < Y + H, a = inside ? taken[((y - Y) * W + x - X) * 4 + 3] : 0, i = (y * doc.w + x) * 4;
        if (got[i + 3] !== a || (a && got[i] !== 255)) assert.fail(`${why}，照片缩 ${by}：第 ${[x, y]} 个点纸是 ${got[i + 3]}，照片是 ${a}`);
        bare += inside && !a;
      }
      hit('框伸到照片外面', bare > 0), hit('照片铺满', bare === 0);
    }
    hit('缩过的', n > 1), hit('横竖比例差一点', !!size && plane.w / size[0] !== plane.h / size[1]), hit('转了 90 度', (frame.pose?.turn ?? 0) % 2 === 1), hit('翻了', !!frame.pose?.mirror);
    const lines = [[plane.shot[2] / W, w, 0], [plane.shot[3] / H, h, 1]].some(([step, most]) => step > 1 && Array.from({ length: Math.min(200, Math.max(W, H)) }, (_, i) => (i + 0.5) * step).some((v) => Number.isInteger(v) && v > 0 && v < most));
    hit('正中落在整数上', lines);
  }
  return seen;
}
