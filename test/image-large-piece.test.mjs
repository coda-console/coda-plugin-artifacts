// 小图画得很大：细的那几档后台不单给，页面拿粗一档的放大，只做看得见的几块（image-editor/src/pieces.ts、stage.ts）。这里把「给不给」的线压得很低，小图也走得到。
import assert from 'node:assert/strict';
import test from 'node:test';
import { render } from '../plugin/lib/image/core.mjs';
import * as doc from '../plugin/lib/image/doc.mjs';
import { scene } from '../plugin/lib/image/scene.mjs';
import { inflate } from '../vendor/open-artifacts/packages/image-editor/src/png.ts';
import { partsOf, roomOf, scaledTo } from '../vendor/open-artifacts/packages/image-editor/src/knobs.ts';
import { frame, imageWorld, openPage, until } from './support/image-desk.mjs';
import { picture, png } from './support/image-fake.mjs';
import { random } from './support/random.mjs';

const W = 1040, H = 700, LINE = 60_000; // 一档超过这么多个点就不给
const given = (size, n) => { const [w, h] = doc.sizeAt(size, n); return w * h <= LINE; };

/** 一张图，上面铺一张 1240×840 的背景，中间挖空一块。`asked` 是问后台要过的小图；不给的那几档，要了就是错。`gate()`：先不答，回答放行的那一下。 */
async function backed(t, { sizeGiven = given } = {}) {
  const it = await imageWorld(t, { 'a.png': picture(W, H, { seed: 3 }) }), { layers, again } = await it.open('a.png');
  const [w, h] = [310, 210], r = random(7);
  const { key } = await layers.upload(new Blob([png({ w, h, data: Uint8Array.from({ length: w * h * 4 }, (_, i) => (i % 4 === 3 ? (i % 52 === 3 ? 90 : 255) : r.int(256))) })]));
  await layers.act({ do: 'add', layer: 'back', data: { kind: 'picture', name: '背景', px: key, of: [w, h], at: [-100, -70], size: [1240, 840],
    area: { type: 'polygon', points: [[300, 200], [700, 180], [760, 600], [280, 620]], feather: 6, invert: true } } });
  const asked = [];
  let gate = null;
  const code = { ...layers.code, doc: { ...doc, sizeGiven } };
  const strict = new Proxy(layers, { get: (from, name) => (name === 'code' ? code : name === 'made' ? async (body, ...more) => {
    if (body.do === 'scale') {
      asked.push({ n: body.n, size: body.size });
      if (!sizeGiven(body.size, body.n)) throw Object.assign(new Error('画得太大，这一档不给'), { code: 'invalid', said: true });
      await gate;
    }
    return layers.made(body, ...more);
  } : from[name]) });
  /** 照最笨的办法整张算：背景取给得了的那一档，整张放大到这一档那么大，再和照片合。 */
  async function slow(page, n) {
    const docs = page.desk.docs(), layer = docs.get('layers/back');
    let to = n;
    while (!given(layer.size, to)) to *= 2;
    const made = await layers.made({ do: 'scale', n: to, slot: 'slow', src: docs.get('canvas').src, px: layer.px, size: layer.size }), data = await inflate(await layers.bytes(made.key));
    const [bw, bh] = doc.sizeAt(layer.size, n), big = new Uint8Array(bw * bh * 4);
    for (let y = 0; y < bh; y += 1) for (let x = 0; x < bw; x += 1) {
      const from = (Math.min(made.h - 1, Math.floor(((y + 0.5) * made.h) / bh)) * made.w + Math.min(made.w - 1, Math.floor(((x + 0.5) * made.w) / bw))) * 4;
      for (let c = 0; c < 4; c += 1) big[(y * bw + x) * 4 + c] = data[from + c];
    }
    const [one, get] = scene(docs, { n, framed: true, pieceOf: (which) => (which.kind === 'photo' ? page.pieces.of(n, { ...which, id: 'photo' }) : { w: bw, h: bh, at: [0, 0], data: big }) });
    return (x, y, w, h) => Buffer.from(render(one, get, x, y, w, h));
  }
  return { layers: strict, arrive: () => until(() => layers.caughtUp(), '那几步一直没写成', again), asked, slow, close() { let go; gate = new Promise((resolve) => { go = resolve; }); return () => { gate = null; go(); }; } };
}

/** 看得见的那一块，照这一档要出来的、贴在屏幕上的，都和整张放大以后再合的一样。 */
async function looksRight(it, { desk, stage, camera, settled, pixels, ...page }, zoom, why) {
  await it.arrive();
  await settled();
  const n = stage.facts().n, whole = await it.slow({ desk, ...page }, n), [x, y] = camera.fromScreen([0, 0]).map((v) => Math.max(0, Math.floor(v / n)));
  const [w, h] = [Math.min(300, Math.ceil(W / n) - x), Math.min(280, Math.ceil(H / n) - y)];
  assert.ok(Buffer.from(stage.look(n, x, y, w, h)).equals(whole(x, y, w, h)), `${why}：${n} 档，从 ${x}, ${y} 起`);
  if (n !== zoom) return;
  // 屏幕上贴的那张画布也是它：一点对一点。
  const seen = pixels(), want = whole(x, y, w, h), off = camera.toScreen([x * n, y * n]).map(Math.round);
  for (let j = 0; j < h; j += 7) for (let i = 0; i < w; i += 3) {
    const [u, v] = [i + off[0], j + off[1]];
    if (u < 0 || v < 0 || u >= 420 || v >= 300) continue;
    assert.deepEqual([...seen.subarray((v * 420 + u) * 4, (v * 420 + u) * 4 + 3)], [...want.subarray((j * w + i) * 4, (j * w + i) * 4 + 3)], `${why}：屏幕上 ${u}, ${v}`);
  }
}

test('粗一档放大的，和整张放大以后再切逐字节一样；挪着看、拖角、挪、撤销，看得见的一直是对的；不给的那档从来没要过，一句话没弹', async (t) => {
  const it = await backed(t), page = openPage(it.layers, { view: [420, 300] }), { desk, stage, camera } = page;
  const met = { 挪着看: 0, 拖角: 0, 拖着时看: 0, 过线: 0, 撤: 0, 缩小看: 0 };
  let zoom = 1;
  const look = (why) => looksRight(it, page, zoom, why);
  await look('刚打开');
  const r = random(20_261_231);
  for (let i = 0; i < 26; i += 1) {
    const what = r.pick(['挪着看', '挪着看', '拖角', '拖角', '拖着时看', '撤', '缩小看']);
    met[what] += 1;
    if (what === '挪着看') camera.take([r.int(W - 420), r.int(H - 300)], [0, 0], 1 / zoom);
    else if (what === '缩小看') {
      zoom = 3 - zoom;
      camera.take([0, 0], [0, 0], 1 / zoom);
    } else if (what === '撤') {
      desk.undo();
      await it.arrive();
      if (!desk.layer('back')) desk.redo(); // 撤到头了，背景还得在
    }
    else {
      for (let k = 0; k < 1 + r.int(4); k += 1) {
        const before = given(desk.layer('back').size, 1), side = r.pick([150, 230, 600, 1300]);
        desk.attempt('back', { at: [r.int(300) - 200, r.int(200) - 150], size: [side, Math.round(side * 0.68)] }, true);
        if (before !== given(desk.layer('back').size, 1)) met.过线 += 1;
        await frame();
        if (what === '拖着时看') camera.take([r.int(W - 420), r.int(H - 300)], [0, 0], 1 / zoom);
      }
      desk.land(r.int(5) > 0);
      desk.settle();
    }
    await look(`第 ${i} 步，${what}`);
  }
  assert.deepEqual(Object.entries(met).filter(([, n]) => n === 0), [], JSON.stringify(met));
  assert.deepEqual(it.asked.filter(({ n, size }) => !given(size, n)), []);
  assert.deepEqual(page.said, []);
  page.stop();
});

test('要的时候给得了，排着队又拉大了、不给了：去要粗一档的，不拿不给的那档去碰', async (t) => {
  const it = await backed(t), page = openPage(it.layers), { desk } = page;
  await page.settled();
  await desk.act({ do: 'set', layer: 'back', set: { size: [240, 160] } });
  await until(() => it.asked.some(({ n, size }) => n === 1 && size[0] === 240), '小的时候要的是不缩的');
  await page.settled();
  const open = it.close();
  void desk.act({ do: 'set', layer: 'back', set: { size: [241, 160] } });
  await until(() => it.asked.at(-1).size[0] === 241, '一趟在路上');
  void desk.act({ do: 'set', layer: 'back', set: { size: [1000, 700] } }); // 路上的那一趟回来，同一条道接着要：已经不给了
  await frame();
  open();
  await page.settled();
  assert.deepEqual(page.said, []);
  assert.deepEqual(it.asked.filter(({ n, size }) => !given(size, n)), []);
  const { n } = page.pieces.held(desk.layer('back'));
  assert.ok(page.pieces.fresh(1, desk.layer('back')), `手上是 ${n} 档的，问不缩的那一档到了没有，算到了`);
  page.stop();
});

test('挪着看：看得见的那几块没变，像素还是那一份，一格也不重画；挪出去一格，只画新露出来的', async (t) => {
  const it = await backed(t), page = openPage(it.layers, { view: [420, 300] }), { camera, stage, pieces, desk } = page;
  await page.settled();
  const of = () => pieces.of(1, desk.layer('back'), { see: [100, 70, 612, 582] });
  const [one, two] = [of(), of()];
  assert.ok(one.length > 1 && one.every(({ data }, i) => data === two[i].data));
  assert.ok(one.reduce((sum, { w, h }) => sum + w * h, 0) < 1240 * 840, '只做碰得到的几块');
  const pan = async (x, y) => {
    const was = stage.facts().drawn;
    camera.take([x, y], [0, 0], 1);
    await page.settled();
    return stage.facts().drawn - was;
  };
  assert.equal(await pan(20, 20), 0, '还是那几格');
  assert.equal(await pan(120, 20), 2, '右边多一列，两格');
  assert.equal(await pan(120, 230), 3, '底下多一行，三格');
  for (const at of [[620, 400], [0, 400], [620, 0], [0, 0]]) {
    await pan(...at);
    await looksRight(it, page, 1, `挪到 ${at}`);
  }
  page.stop();
});

test('手拖着大的，不一帧去要一份新大小的；松手要一回，画面换成它', async (t) => {
  // 每一档都给：一百万个点以上才算大，背景放大到够大。
  const it = await backed(t, { sizeGiven: () => true }), page = openPage(it.layers, { view: [420, 300] }), { desk } = page;
  await desk.act({ do: 'set', layer: 'back', set: { size: [1300, 900] } });
  await page.settled();
  const before = it.asked.length;
  for (let i = 0; i < 6; i += 1) {
    desk.attempt('back', { size: [1310 + i, 905] }, true);
    await frame();
    await frame();
  }
  assert.equal(it.asked.length, before, '拖着的时候');
  desk.land();
  await until(() => it.asked.some(({ size }) => size[0] === 1315), '松手以后去要');
  await page.settled();
  assert.equal(page.pieces.held(desk.layer('back')).same, true);
  // 拖一下又放回原处：什么都没变，也不用去要。
  desk.attempt('back', { size: [1400, 960] }, true);
  await frame();
  desk.land(false);
  await page.settled();
  assert.ok(!it.asked.some(({ size }) => size[0] === 1400));
  page.stop();
});

test('手按着时换了一档，松手时文档还是那一份：照样去要这一档的，不一直拿粗的顶着', async (t) => {
  // 裁剪时拖着框、台面上一点没变，就是这样松的手。
  const it = await backed(t, { sizeGiven: () => true }), page = openPage(it.layers, { view: [420, 300], zoom: 0.5 }), { desk, stage, camera } = page;
  await desk.act({ do: 'set', layer: 'back', set: { size: [1300, 900] } });
  await page.settled();
  const docs = desk.docs(), fine = () => it.asked.some(({ n, size }) => n === 1 && size[0] === 1300);
  stage.show(docs, { held: true });
  camera.take([0, 0], [0, 0], 1);
  for (let i = 0; i < 6; i += 1) await frame();
  await until(() => page.pieces.has(1, [0, 0]) && page.pieces.settled(), '照片这一档没到');
  for (let i = 0; i < 6; i += 1) await frame();
  assert.deepEqual([stage.facts().n, fine()], [1, false], '按着的时候不去要');
  stage.show(docs, { held: false });
  await until(() => fine(), '松手以后没人去要');
  await page.settled();
  assert.ok(page.pieces.fresh(1, desk.layer('back')));
  page.stop();
});

test('最大多大照文档收得下的算：拖角、拨大小都停在线上，已经到头的不往回缩；和模块收不收一个说法', () => {
  const layer = (size) => ({ kind: 'picture', name: '背景', by: 'person', place: { in: null, ord: '5' }, px: 'c'.repeat(64), of: [4400, 3300], at: [0, 0], size });
  const taken = (size) => doc.problemOf('layers/back', layer(size)) === undefined;
  for (let seed = 1_094_000; seed < 1_095_000; seed += 1) {
    const r = random(seed), size = [1 + r.int(r.pick([60, 9000, 16_384])), 1 + r.int(r.pick([60, 9000, 16_384]))];
    if (!taken(size)) continue;
    const room = roomOf(size, doc.LIMITS), top = scaledTo(size, room, doc.LIMITS);
    assert.ok(room >= 1 && top.every((one, i) => one >= size[i]), `${size} 拉到头是 ${top}`);
    assert.ok(taken(top), `种子 ${seed}：${size} → ${top}`);
    const more = top.map((one) => Math.ceil(one * 1.01) + 1);
    assert.ok(!taken(more), `种子 ${seed}：${size} 停在 ${top}，其实 ${more} 还收`);
    const wide = 1 + r.int(8000), [{ knobs: [knob] }] = partsOf(layer(size), null, wide, { most: doc.LIMITS });
    for (const at of [knob.control.max, knob.control.value, knob.control.min]) assert.ok(taken(knob.set(at).size), `种子 ${seed}：${size}，画宽 ${wide}，拨到 ${at}%`);
    assert.deepEqual(knob.set(knob.control.value).size, size);
  }
  assert.deepEqual(scaledTo([8800, 6600], Math.min(1.5, roomOf([8800, 6600], doc.LIMITS)), doc.LIMITS).map((v) => v > 8800 || v > 6600), [true, true]);
});
