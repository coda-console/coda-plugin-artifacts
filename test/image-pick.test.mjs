// 点一样东西圈上它：算式（pick.mjs），页面点一下和助手写 `pick` 进文件的整条路（经真的缓冲层、路由、适配器）。台面是假的；
// 台面上的先后在 image-pick-desk.test.mjs，真进程在 image-pick-child.test.mjs。
import assert from 'node:assert/strict';
import { readFile, writeFile } from 'node:fs/promises';
import test from 'node:test';
import { inflateSync } from 'node:zlib';
import { BufferError } from '../plugin/lib/errors.mjs';
import { intakeHands } from '../plugin/lib/hands.mjs';
import { sha256 } from '../plugin/lib/files.mjs';
import { maskOf } from '../plugin/lib/image/mask.mjs';
import { LONG, chosen, evenUnsure, packSmall, promptOf, ringFrom, ringsFrom, smallSize, unpackSmall } from '../plugin/lib/image/pick.mjs';
import { greyPng, make } from '../plugin/lib/image/png.mjs';
import { applied } from '../plugin/lib/merge-patch.mjs';
import { imageEnv } from './support/image-env.mjs';
import { chunksOf } from './support/image-files.mjs';
import { tempDir } from './support/mock-coda.mjs';
import { random } from './support/random.mjs';

test('给模型看的缩图：长边 1024，小的也放大到这么长，短边至少 1；存成的样子长短、宽高对不上的不认', () => {
  assert.equal(LONG, 1024);
  assert.deepEqual([smallSize(4032, 3024), smallSize(3024, 4032), smallSize(100, 50), smallSize(9000, 2)], [[1024, 768], [768, 1024], [1024, 512], [1024, 1]]);
  const data = Uint8Array.from({ length: 1024 * 512 * 4 }, (_, i) => i % 251), bytes = packSmall([100, 50], { w: 1024, h: 512, data });
  const back = unpackSmall(bytes, [100, 50]);
  assert.deepEqual([back.size, back.w, back.h], [[100, 50], 1024, 512]);
  assert.ok(Buffer.from(data).equals(back.data));
  for (const [it, size] of [[bytes.subarray(0, bytes.length - 1), [100, 50]], [bytes, [200, 100]], [bytes, [100, 51]], [Buffer.alloc(3), [100, 50]]]) assert.equal(unpackSmall(it, size), null);
});

test('告诉模型的话：要 1、不要 0、框的两个角 2 和 3，没给框垫一个 −1；点照缩图的大小换', () => {
  const size = [2048, 1024], small = [1024, 512], said = (points) => { const got = promptOf(points, size, small); return [[...got.coords], [...got.labels], got.one]; };
  assert.deepEqual(said({ on: [[200, 100]] }), [[100, 50, 0, 0], [1, -1], true]);
  assert.deepEqual(said({ on: [[200, 100], [400, 300]] }), [[100, 50, 200, 150, 0, 0], [1, 1, -1], false]);
  assert.deepEqual(said({ on: [[200, 100]], not: [[600, 500]] }), [[100, 50, 300, 250, 0, 0], [1, 0, -1], false]);
  assert.deepEqual(said({ box: [200, 100, 400, 300] }), [[100, 50, 300, 200], [2, 3], false]);
  assert.deepEqual(said({ on: [[200, 100]], box: [200, 100, 400, 300] }), [[100, 50, 100, 50, 300, 200], [1, 2, 3], false]);
});

test('几张候选：只点一处的从后三张里挑自评最高的；别的问法用第 0 张', () => {
  assert.equal(chosen([0.99, 0.5, 0.9, 0.7], true), 2);
  assert.equal(chosen([0.1, 0.5, 0.6, 0.7], true), 3);
  assert.equal(chosen([0.1, 0.9, 0.9, 0.9], false), 0);
  assert.equal(chosen([0.4], true), 0);
});

// ---- 分数换成像素圈 ----

const [W, H] = [1024, 768];
/** 一张分数图：`of(x, y)` 是那一点的分数。 */
const field = (of, w = W, h = H) => Float32Array.from({ length: w * h }, (_, i) => of((i % w) + 0.5, Math.floor(i / w) + 0.5));
const disc = (cx, cy, r) => (x, y) => r - Math.hypot(x - cx, y - cy);
const either = (...parts) => (x, y) => Math.max(...parts.map((part) => part(x, y)));
/** 照片里 (x, y) 那一格的深浅；圈外的是 0。 */
function at(ring, size, x, y) {
  const cell = ring.box[2] / ring.of[0], col = Math.floor((x - ring.box[0]) / cell), row = Math.floor((y - ring.box[1]) / cell);
  return col < 0 || row < 0 || col >= ring.of[0] || row >= ring.of[1] ? 0 : ring.data[row * ring.of[0] + col];
}

test('认出一个圆：里头全认、外头全不认，边是软的、约一格宽、在该在的地方；框是整格，占几成对得上', () => {
  for (const [size, k] of [[[2048, 1536], 2], [[1024, 768], 1], [[8192, 6144], 8]]) {
    const ring = ringFrom(field(disc(400, 300, 100.25)), [W, H], size) /* 半径带零头：正好压在格线上的边没有过渡 */, cell = ring.box[2] / ring.of[0];
    assert.equal(cell, Math.ceil(size[0] / 4096), `${size}`);
    assert.ok(ring.box.every((v) => v % cell === 0), `${ring.box}`);
    assert.deepEqual([ring.data.length, ring.box[3] / cell], [ring.of[0] * ring.of[1], ring.of[1]]);
    // 四条边：比圆略往外（软边和留边），不往里。
    const [x, y, bw, bh] = ring.box;
    for (const out of [300 * k - x, 200 * k - y, x + bw - 500 * k, y + bh - 400 * k]) assert.ok(out >= 0 && out <= 2 * k + 2 * cell, `${size} 框 ${ring.box}`);
    assert.equal(at(ring, size, 400 * k, 300 * k), 255);
    assert.equal(at(ring, size, 520 * k, 300 * k), 0);
    // 过圆心那一行从左到右：0，一两格过渡，255，一两格过渡，0。
    const row = Math.floor((300 * k - ring.box[1]) / cell), line = [...ring.data.subarray(row * ring.of[0], (row + 1) * ring.of[0])];
    const soft = line.filter((v) => v > 0 && v < 255).length, solid = line.filter((v) => v === 255).length;
    assert.ok(soft >= 1 && soft <= 4, `${size} 过渡 ${soft} 格`);
    assert.ok(Math.abs(solid + soft / 2 - (200.5 * k) / cell) <= 1.5, `${size} 直径 ${solid + soft / 2} 格`);
    assert.ok(Math.abs(ring.share - (Math.PI * 100.25 * 100.25) / (W * H)) < 0.001, `${size} 占 ${ring.share}`);
  }
});

test('什么都没认出是 null；整张都认出的整张是 255', () => {
  assert.equal(ringFrom(field(() => -3), [W, H], [2048, 1536]), null);
  const all = ringFrom(field(() => 3), [W, H], [2048, 1536]);
  assert.deepEqual([all.box, all.of, all.share, all.data.every((v) => v === 255)], [[0, 0, 2048, 1536], [2048, 1536], 1, true]);
});

test('小碎点清掉、小洞补上；够大的那一块、够大的洞留着；本来就只有一小点的也留着', () => {
  const main = disc(300, 300, 150), size = [W, H];
  /** 两圈一样。逐字节比：`deepEqual` 在不一样时给几十万个数排差别，要排一分多钟。 */
  const same = (got, want, why) => assert.ok(String(got.box) === String(want.box) && Buffer.from(got.data).equals(Buffer.from(want.data)), `${why} ${got.box} ${want.box}`);
  const speck = (s) => (x, y) => (Math.abs(x - 800) <= s / 2 && Math.abs(y - 600) <= s / 2 ? 2 : -2);
  const hole = (s) => (x, y) => (Math.abs(x - 300) <= s / 2 && Math.abs(y - 300) <= s / 2 ? -2 : main(x, y));
  const clean = ringFrom(field(main), [W, H], size);
  same(ringFrom(field(either(main, speck(4))), [W, H], size), clean, '4×4 的碎点不在了');
  same(ringFrom(field(hole(4)), [W, H], size), clean, '4×4 的洞补上了');
  const two = ringFrom(field(either(main, speck(30))), [W, H], size);
  assert.equal(at(two, size, 800, 600), 255);
  assert.equal(at(ringFrom(field(hole(30)), [W, H], size), size, 300, 300), 0);
  const tiny = ringFrom(field(speck(4)), [W, H], size);
  assert.equal(at(tiny, size, 800, 600), 255);
});

/** 正负交界有多长：4 邻里一边认、一边不认的有几对。 */
function edges(w, h, inside) {
  let n = 0;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    if (x + 1 < w && inside(x, y) !== inside(x + 1, y)) n += 1;
    if (y + 1 < h && inside(x, y) !== inside(x, y + 1)) n += 1;
  }
  return n;
}
/** 头一个不一样的在哪；都一样是 -1。不拿整张去 deepEqual。 */
const differs = (a, b) => (a.length === b.length ? a.findIndex((v, i) => v !== b[i]) : 0);
const [SW, SH] = [256, 192];
/** 一张小的分数图：`of(x, y)` 按格的号问。 */
const sheet = (of) => Float32Array.from({ length: SW * SH }, (_, i) => of(i % SW, Math.floor(i / SW)));

test('虚背景交界处分数在零上下抖的一片：切出来的边变顺，两头有把握的照旧', () => {
  const r = random(7), coin = Array.from({ length: 64 * 48 }, () => r.int(2));
  const scores = sheet((x, y) => (x < 112 ? 6 : x >= 144 ? -6 : coin[(y >> 2) * 64 + (x >> 2)] ? 0.6 : -0.6)), was = Float32Array.from(scores);
  assert.ok(edges(SW, SH, (x, y) => scores[y * SW + x] > 0) > 6 * SH, '这一张本来就该是毛的');
  const ring = ringFrom(scores, [SW, SH], [SW, SH]), inside = (x, y) => at(ring, [SW, SH], x, y) >= 128;
  assert.ok(edges(SW, SH, inside) < 1.5 * SH, `边长 ${edges(SW, SH, inside)}`);
  for (let y = 0; y < SH; y++) assert.ok(inside(0, y) && inside(108, y) && !inside(148, y), `第 ${y} 行`);
  assert.equal(differs(scores, was), -1, '传进来的那张不改');
});

test('一格宽、分数高的细线，虚背景上也原样留着', () => {
  const scores = sheet((x, y) => (x === 100 && y >= 20 && y < 170 ? 6 : -0.4));
  assert.equal(differs(evenUnsure(scores, SW, SH), scores), -1);
  const ring = ringFrom(scores, [SW, SH], [SW, SH]);
  for (let y = 20; y < 170; y++) assert.equal(at(ring, [SW, SH], 100, y), 255, `第 ${y} 行`);
});

test('处处都有把握的一张，理顺不理顺一字不差', () => {
  const r = random(8), block = Array.from({ length: 64 * 48 }, () => (r.int(2) ? 1 : -1) * (1 + r.int(5)));
  const scores = sheet((x, y) => (x === 30 ? 1 : x === 31 ? -1 : block[(y >> 2) * 64 + (x >> 2)]));
  assert.equal(differs(evenUnsure(scores, SW, SH), scores), -1);
});

test('几种大小都要：后三张照自评从高到低，认不出来的不列，一模一样的只留前一张；自评最高的有东西，头一张就是不带 every 的那张，它是空的，不带 every 不往下找', () => {
  const size = [2048, 1536], small = disc(300, 300, 40), middle = disc(300, 300, 90), large = disc(300, 300, 160), none = () => -3;
  const asked = (parts, scores, how) => ringsFrom(Float32Array.from(parts.flatMap((part) => [...field(part)])), scores, how, [W, H], size);
  const one = { one: true }, every = { one: true, every: true }, wide = (rings) => rings.map(({ box }) => Math.round(box[2] / 40) * 10); // 半径
  const same = (a, b) => String(a.box) === String(b.box) && Buffer.from(a.data).equals(Buffer.from(b.data));
  const three = asked([disc(300, 300, 200), small, middle, large], [0.99, 0.5, 0.9, 0.7], every);
  assert.deepEqual(wide(three), [90, 160, 40]);
  const [only, ...more] = asked([disc(300, 300, 200), small, middle, large], [0.99, 0.5, 0.9, 0.7], one);
  assert.ok(same(only, three[0]) && more.length === 0);
  assert.deepEqual(wide(asked([large, none, middle, none], [0.99, 0.9, 0.5, 0.7], every)), [90]);
  assert.deepEqual(asked([large, none, none, none], [0.99, 0.9, 0.5, 0.7], every), []);
  assert.deepEqual(asked([large, none, middle, none], [0.99, 0.9, 0.5, 0.7], one), [], '不带 every 的不往下找');
  assert.deepEqual(wide(asked([large, small, middle, small], [0.99, 0.9, 0.8, 0.7], every)), [40, 90]);
  assert.equal(asked([large, disc(300, 300, 90), disc(305, 300, 90), disc(300, 300, 90)], [0.99, 0.9, 0.8, 0.7], every).length, 2, '一样大、不在一处的是两样');
  // 说清了是哪一样的问法：不带 every 用第 0 张，带了照样是另外三张。
  assert.deepEqual([wide(asked([large, small, middle, none], [0.1, 0.5, 0.9, 0.7], { one: false })), wide(asked([large, small, middle, none], [0.1, 0.5, 0.9, 0.7], { one: false, every: true }))], [[160], [90, 40]]);
});

test('蒙版写成的 PNG：过得了蒙版那道核对，解开就是原来那些字节', async () => {
  const data = Uint8Array.from({ length: 37 * 11 }, (_, i) => (i * 7) % 256), png = greyPng({ w: 37, h: 11, data }), path = `${await tempDir()}/m.png`;
  await writeFile(path, png);
  await maskOf(path);
  const raw = inflateSync(Buffer.concat(chunksOf(png).filter(([kind]) => kind === 'IDAT').map(([, part]) => part)));
  for (let y = 0; y < 11; y++) {
    assert.equal(raw[y * 38], 0);
    assert.ok(raw.subarray(y * 38 + 1, (y + 1) * 38).equals(Buffer.from(data.subarray(y * 37, (y + 1) * 37))), `第 ${y} 行`);
  }
});

// ---- 页面点一下、助手写 pick ----

/** `asked`：台面被问过什么。`say`：'none' 什么都没认出，'absent' 没下载，'broken' 蒙版文件不是蒙版，不给就认出一块。 */
async function world(t, [w0, h0] = [60, 40]) {
  const asked = [], state = { say: null, sizes: [] }; // sizes：带 every 时认出的几张，各有多深
  const desk = {
    async out({ documents, to }) {
      const bytes = make({ w: 6, h: 4, data: new Uint8ClampedArray(96).fill(Number.parseInt(sha256(JSON.stringify([...documents])).slice(0, 2), 16)) });
      await writeFile(to, bytes);
      return { hash: sha256(bytes), pixels: sha256(bytes) };
    },
    async pick({ canvas, store, points = null, every = false, slot }) {
      asked.push({ src: canvas.src, points: JSON.stringify(points), slot, ...(every && { every }) });
      if (state.say === 'absent') throw new BufferError('need_model', '点选还没下载（60 MB），要由人在页面上点「下载」。可以先用 polygon 圈。');
      if (!points) return {};
      const key = sha256(JSON.stringify([canvas.src, points]));
      if (every) return { found: await Promise.all(state.sizes.map(async (deep) => {
        const one = sha256(`${key} ${deep}`);
        await store.take([one], ([to]) => writeFile(to, greyPng({ w: 10, h: 8, data: new Uint8Array(80).fill(deep) })));
        return { key: one, of: [10, 8], box: [deep, 3, 10, 8], share: deep / 100 };
      })) };
      if (state.say === 'none') return { key, found: null };
      await store.take([key], ([to]) => writeFile(to, state.say === 'broken' ? '不是图' : greyPng({ w: 10, h: 8, data: new Uint8Array(80).fill(points.on[0]?.[0] ?? 9) })));
      return { key, found: { of: [10, 8], box: [2, 3, 10, 8], share: 0.0333333 } };
    },
    busy: () => false, close: async () => {},
  };
  const env = await imageEnv(t, { '图.png': make({ w: w0, h: h0, data: new Uint8ClampedArray(w0 * h0 * 4).fill(200) }) }, { desk });
  await env.open();
  const made = async (body) => {
    const answer = await env.ask('POST', `/files/${env.id}/made`, { do: 'pick', ...body });
    return { status: answer.status, ...await answer.json() };
  };
  const adjust = (area, id = 'a') => ({ op: 'set', path: `layers/${id}`, data: { kind: 'adjust', name: '圈', adjust: { type: 'invert' }, area } });
  /** 改动单带上读到的那一版。 */
  const write = async (writes) => {
    const { layers } = writes.some((one) => one.op === 'update') ? await env.call('read') : {};
    return env.call('write', { writes: writes.map((one) => (one.op === 'update' ? { ...one, ifMatch: layers.find(({ id }) => `layers/${id}` === one.path).hash } : one)) });
  };
  const layer = async (id) => (await env.documents()).get(`layers/${id}`);
  return { env, asked, state, made, adjust, write, layer };
}

test('页面：按下先看图回 {}，点一下回像素圈和占百分之几；没认出 area 是 null；写法不对的、没下载的照实说', async (t) => {
  const w = await world(t);
  assert.deepEqual(await w.made({}), { status: 200 });
  const got = await w.made({ on: [[30, 20]] });
  assert.deepEqual([got.status, got.area.type, got.area.of, got.area.box, got.picked], [200, 'pixels', [10, 8], [2, 3, 10, 8], { box: [2, 3, 10, 8], percent: 3.3 }]);
  assert.equal((await w.env.ask('GET', `/files/${w.env.id}/matter/${got.area.px}`)).status, 200);
  assert.deepEqual(w.asked.map((one) => [one.points, one.slot]), [['null', `${w.env.id} see`], [JSON.stringify({ on: [[30, 20]], not: [] }), `${w.env.id} pick`]]);
  w.asked.length = 0;
  // 框出了照片的那一截去掉再问。
  await w.made({ box: [-10, 30, 40, 40], not: [[1, 1]] });
  assert.equal(w.asked[0].points, JSON.stringify({ on: [], not: [[1, 1]], box: [0, 30, 30, 10] }));
  w.asked.length = 0;
  for (const body of [{ on: [] }, { not: [[1, 1]] }, { on: [[61, 1]] }, { on: [[1, -1]] }, { on: [[1]] }, { on: [1, 2] }, { box: [70, 0, 5, 5] }, { box: [0, 0, 0, 5] }, { box: [0, 0, 5] }, { on: Array.from({ length: 33 }, () => [1, 1]) }]) {
    const no = await w.made(body);
    assert.deepEqual([no.status, no.error.code], [400, 'invalid'], JSON.stringify(body));
  }
  assert.equal(w.asked.length, 0);
  w.state.say = 'none';
  assert.deepEqual(await w.made({ on: [[30, 20]] }), { status: 200, area: null });
  w.state.say = 'broken'; // 蒙版和页面交上来的过同一道核对
  assert.equal((await w.made({ on: [[29, 20]] })).error.code, 'invalid');
  w.state.say = 'absent';
  for (const body of [{}, { on: [[30, 20]] }]) {
    const no = await w.made(body);
    assert.deepEqual([no.status, no.error.code], [409, 'need_model']);
  }
});

test('页面要几种大小：每张各有自己的编号，照台面给的先后；一张都没有是空的；every 只能是 true', async (t) => {
  const w = await world(t), at = { on: [[30, 20]] };
  w.state.sizes = [3, 9, 6];
  const got = await w.made({ ...at, every: true });
  assert.deepEqual([Object.keys(got), got.status], [['status', 'areas'], 200]);
  assert.deepEqual(got.areas.map(({ area: { px, ...area }, picked, ...more }) => [area, picked, more]), [3, 9, 6].map((x) => [{ type: 'pixels', of: [10, 8], box: [x, 3, 10, 8] }, { box: [x, 3, 10, 8], percent: x }, {}]));
  assert.equal(new Set(got.areas.map(({ area }) => area.px)).size, 3);
  for (const { area } of got.areas) assert.equal((await w.env.ask('GET', `/files/${w.env.id}/matter/${area.px}`)).status, 200);
  assert.deepEqual(w.asked.map(({ src, ...one }) => one), [{ points: JSON.stringify({ on: [[30, 20]], not: [] }), slot: `${w.env.id} pick`, every: true }], '只问台面一次，和点一下占同一格');
  await w.made({ ...at, not: [[1, 1]], box: [0, 0, 40, 40], every: true });
  assert.deepEqual([w.asked[1].points, w.asked[1].every], [JSON.stringify({ on: [[30, 20]], not: [[1, 1]], box: [0, 0, 40, 40] }), true]);
  w.state.sizes = [];
  assert.deepEqual(await w.made({ ...at, every: true }), { status: 200, areas: [] });
  w.asked.length = 0;
  for (const body of [{ ...at, every: false }, { ...at, every: null }, { ...at, every: 1 }, { ...at, every: 'true' }, { every: true }, { every: false }]) {
    const no = await w.made(body);
    assert.deepEqual([no.status, no.error?.code], [400, 'invalid'], JSON.stringify(body));
  }
  assert.equal(w.asked.length, 0);
  w.state.say = 'absent';
  assert.deepEqual((({ status, error }) => [status, error.code])(await w.made({ ...at, every: true })), [409, 'need_model']);
});

test('助手写 pick：进去的是认出来的那一圈，别的几项照留；回执带 picked；和页面点同一处是同一个编号', async (t) => {
  const w = await world(t);
  const page = await w.made({ on: [[30, 20]] });
  const receipt = await w.write([w.adjust({ pick: [30, 20], feather: 8 })]);
  // `about`（圈着哪几层）是别的圈一样自己记上的。
  const ringOf = async (id) => { const { about, ...rest } = (await w.layer(id)).area; assert.deepEqual(about.map(({ layer }) => layer), ['photo']); return rest; };
  assert.deepEqual(await ringOf('a'), { type: 'pixels', px: page.area.px, box: [2, 3, 10, 8], of: [10, 8], feather: 8 });
  assert.deepEqual(receipt.picked, { a: { box: [2, 3, 10, 8], percent: 3.3, say: '看一眼对不对' } });
  // 同一笔原样再发（没收到回执时）：照账上那一笔回，picked 还在。
  const same = { writes: [w.adjust({ pick: [30, 20] }, 'again')], operation: 'op-again' };
  const first = await w.env.call('write', same), resent = await w.env.call('write', same);
  assert.deepEqual([Object.keys(resent.picked ?? {}), resent.version], [['again'], first.version]);
  assert.equal(w.asked[1].points, w.asked[0].points, '同样的意思，问台面的话一个字不差');
  await w.write([w.adjust({ pick: { box: [1, 2, 30, 20] }, invert: true, about: [{ layer: 'photo' }] }, 'b')]);
  const b = (await w.layer('b')).area;
  assert.deepEqual([b.type, b.invert, b.of, b.feather], ['pixels', true, [10, 8], 0], '没写 feather 的不化');
  // 改动单把圈过的换成认出来的：原来那一种自己的几项（点）不留，没写的化开多宽照原来的，按点圈的、按像素圈的一个样。
  await w.write([w.adjust({ type: 'polygon', points: [[1, 1], [9, 1], [9, 9]], feather: 6 }, 'c')]);
  const again = (area) => w.write([{ op: 'update', path: 'layers/c', patch: { area } }]);
  await again({ pick: [30, 20] });
  assert.deepEqual(await ringOf('c'), { type: 'pixels', px: page.area.px, box: [2, 3, 10, 8], of: [10, 8], feather: 6 });
  await again({ pick: [31, 20] });
  const next = await ringOf('c');
  assert.deepEqual([next.feather, next.px === page.area.px], [6, false]);
  // 整份换掉、认出来的和原来那张蒙版一样：仍带着多大。
  const { layers } = await w.env.call('read');
  const { area, ...rest } = await w.layer('a');
  await w.write([{ op: 'set', path: 'layers/a', ifMatch: layers.find(({ id }) => id === 'a').hash, data: { ...rest, area: { pick: [30, 20] } } }]);
  assert.deepEqual(await ringOf('a'), { type: 'pixels', px: page.area.px, box: [2, 3, 10, 8], of: [10, 8], feather: 0 });
});

test('小图也能写 pick，只认照片上的东西：写圈着自己的、原来就圈着自己又没写改圈谁的，都不收，也不去问模型', async (t) => {
  const w = await world(t), px = sha256(await w.env.disk()), RING = { type: 'polygon', points: [[1, 1], [9, 1], [9, 9]], feather: 2 };
  const back = (area, id = 'back') => ({ op: 'set', path: `layers/${id}`, data: { kind: 'picture', name: '新背景', src: '图.png', at: [-3, -2], size: [66, 44], area } });
  const receipt = await w.write([back({ pick: [30, 20], feather: 2, invert: true })]);
  assert.deepEqual(Object.keys(receipt.picked), ['back']);
  const { about, ...ring } = (await w.layer('back')).area;
  assert.deepEqual([ring.type, ring.box, ring.feather, ring.invert, about], ['pixels', [2, 3, 10, 8], 2, true, [{ layer: 'photo', was: [1, 0, 0, 1, 0, 0], saw: { px } }]]);
  await w.write([back({ ...RING, about: [{ layer: 'own' }] }, 'own')]);
  assert.equal((await w.layer('own')).area.about[0].layer, 'own');
  w.asked.length = 0;
  const change = (area) => ({ op: 'update', path: 'layers/own', patch: { area } }), SAY = /pick 只认照片上的东西.*polygon/;
  for (const one of [back({ pick: [30, 20], about: [{ layer: 'new' }] }, 'new'), change({ pick: [30, 20] }), change({ pick: [30, 20], about: [{ layer: 'own' }] })]) {
    await assert.rejects(w.write([one]), (error) => error.code === 'invalid' && SAY.test(error.message), JSON.stringify(one));
  }
  assert.deepEqual([w.asked, (await w.layer('new')) === undefined, (await w.layer('own')).area.type], [[], true, 'polygon']);
  // 写明改圈照片，或者先删掉再加：收。
  await w.write([change({ pick: [30, 20], about: [{ layer: 'photo' }] })]);
  assert.deepEqual([(await w.layer('own')).area.type, (await w.layer('own')).area.about[0].layer], ['pixels', 'photo']);
  // 改动单里写 null 是删掉这一项，和没有一样：圈在原图上。
  await w.write([back({ ...RING, about: [{ layer: 'cut' }] }, 'cut')]);
  await w.write([{ op: 'update', path: 'layers/cut', patch: { area: { about: null, pick: [30, 20] } } }]);
  assert.deepEqual([(await w.layer('cut')).area.type, (await w.layer('cut')).area.about[0].layer], ['pixels', 'photo']);
  // 整份写的没写就是圈在原图上：原来圈着自己的也收。
  await w.write([back({ ...RING, about: [{ layer: 'full' }] }, 'full')]);
  const { layers } = await w.env.call('read');
  await w.env.call('write', { writes: [{ ...back({ pick: [30, 20] }, 'full'), ifMatch: layers.find(({ id }) => id === 'full').hash }] });
  assert.deepEqual([(await w.layer('full')).area.type, (await w.layer('full')).area.about[0].layer], ['pixels', 'photo']);
});

test('一批里先改圈着谁、再写 pick：照改过的认', async (t) => {
  const w = await world(t), RING = { type: 'polygon', points: [[1, 1], [9, 1], [9, 9]], feather: 2 };
  const back = (about, id) => ({ op: 'set', path: `layers/${id}`, data: { kind: 'picture', name: '新背景', src: '图.png', at: [-3, -2], size: [66, 44], area: { ...RING, about: [{ layer: about }] } } });
  await w.write([back('own', 'own'), back('photo', 'other')]);
  const change = (id, area) => ({ op: 'update', path: `layers/${id}`, patch: { area } });
  /** 同一层在一批里写几条。直写工具要每条带读到的版本，后几条带不出来，这里直接过 intake（改圈那几步的测试也是这样）。回写完各份是什么样。 */
  const through = async (writes) => {
    const { buffer, host, state, matter, id, format } = w.env, documents = await w.env.documents();
    const hands = intakeHands({ buffer, host, state, session: 's1', matter, id, format });
    try {
      for (const one of (await format.intake(writes, documents, hands)).writes) documents.set(one.path, applied(one, documents.get(one.path)));
      return documents;
    } finally {
      await hands.done();
    }
  };
  // 先改成圈照片：原来圈着自己的也收。认出来以后同一批接着拨羽化，照认出来的那一圈拨。
  const { area } = (await through([change('own', { about: [{ layer: 'photo' }] }), change('own', { pick: [30, 20] }), change('own', { feather: 7 })])).get('layers/own');
  assert.deepEqual([area.type, area.about.map(({ layer }) => layer), area.feather, area.points], ['pixels', ['photo'], 7, undefined]);
  // 先改成圈自己：不收，也不去问模型。
  w.asked.length = 0;
  await assert.rejects(through([change('other', { about: [{ layer: 'other' }] }), change('other', { pick: [30, 20] })]), (error) => error.code === 'invalid' && /pick 只认照片上的东西/.test(error.message));
  assert.deepEqual(w.asked, []);
});

test('没下载、没认出、写法不对：整批不收，一处没写；下载好了同一批就写进去', async (t) => {
  const w = await world(t);
  const batch = () => [{ op: 'set', path: 'layers/t', data: { kind: 'text', name: '字', at: [5, 5], text: { t: '好', size: 10, weight: 500, color: '#ffffff', align: 'left', line: 1.2 } } }, w.adjust({ pick: [30, 20] })];
  w.env.desk.text = async () => ({ w: 10, h: 12, at: [0, 0], missing: [], size: { at: [0, 0], w: 10, h: 12 } });
  const untouched = async () => assert.deepEqual([...(await w.env.documents()).keys()].filter((path) => path.startsWith('layers/') && path !== 'layers/photo'), []);
  for (const [say, code, message] of [['absent', 'need_model', /layers\/a：点选还没下载/], ['none', 'invalid', /layers\/a：那一处没认出什么，整批没有写入/]]) {
    w.state.say = say;
    await assert.rejects(w.write(batch()), (error) => error.code === code && message.test(error.message));
    await untouched();
  }
  w.state.say = null;
  for (const area of [{ pick: [30, 20], type: 'pixels' }, { pick: [30, 20], points: [[1, 1], [9, 1], [9, 9]] }, { pick: [30, 20], box: [0, 0, 5, 5] }, { pick: { at: [1, 1] } }, { pick: 'dog' }, { pick: { on: [[30, 20]], every: true } }, { pick: [30, 20], every: true }, { pick: [99, 1] }, { pick: { not: [[1, 1]] } }]) {
    await assert.rejects(w.write([w.adjust(area)]), { code: 'invalid' }, JSON.stringify(area));
  }
  await untouched();
  const receipt = await w.write(batch());
  assert.deepEqual(Object.keys(receipt.picked), ['a']);
  assert.equal((await w.layer('a')).area.type, 'pixels');
  assert.ok(await w.layer('t'));
});

test('技能里的例子照抄写得进去', async (t) => {
  const text = await readFile(new URL('../plugin/skills/image/references/pick.md', import.meta.url), 'utf8');
  const examples = [...text.matchAll(/^```json\n([\s\S]*?)\n```$/gm)].map(([, body]) => JSON.parse(body));
  assert.equal(examples.length, 1);
  const w = await world(t, [2000, 2400]);
  await w.write([{ op: 'set', path: 'layers/dog', data: examples[0] }]);
  assert.equal((await w.layer('dog')).area.type, 'pixels');
});
