// 图片从头走到尾：真的样本、真的算图进程，经缓冲层、助手的三个工具和路由。
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { chmod, readdir, readFile, rename, unlink, utimes, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';
import { createBuffer } from '../plugin/lib/buffer.mjs';
import { readHistory, receiptsOf } from '../plugin/lib/history.mjs';
import { ARTIFACT_KIND } from '../plugin/lib/tools.mjs';
import { imageEnv } from './support/image-env.mjs';
import { COUNT, exifOf, fixture, look, pngOf, samplesOf, webpOf, withParts } from './support/image-files.mjs';
import { waitFor } from './support/mock-coda.mjs';
import { random } from './support/random.mjs';

const TITLE = { kind: 'text', name: '标题', at: [4, 24], text: { t: '好', size: 20, weight: 700, color: '#ff0000', align: 'left', line: 1.2 } };
const set = (path, data) => ({ op: 'set', path, data });
const noise = (w, h, n, seed = 3) => {
  const r = random(seed);
  return Array.from({ length: w * h * n }, () => r.int(256));
};
const png = (w = 60, h = 40) => pngOf({ w, h, bits: 8, type: 6, samples: noise(w, h, 4) }, random(1));
/** 文件自己的数（画布解 PNG 会照伽马换算）：{ w, h, at(x, y) → [r, g, b]，按 0–255 }。 */
async function numbers(bytes) {
  if (bytes[0] !== 0x89) {
    const { w, h, data } = await look(bytes);
    return { w, h, at: (x, y) => [...data.subarray((y * w + x) * 4, (y * w + x) * 4 + 3)] };
  }
  const { w, h, bits, type, samples } = samplesOf(bytes), n = COUNT[type], one = (x, y, c) => samples[(y * w + x) * n + c] / (bits === 16 ? 257 : 1);
  return { w, h, at: (x, y) => (n < 3 ? [0, 0, 0] : [0, 1, 2]).map((c) => one(x, y, c)) };
}
const saved = async (env) => (await env.buffer.flush(env.id), env.disk());

test('真的样本各走一遍：认 → 改一笔 → 出图 → 再认；没碰的地方不变', async (t) => {
  const webp = await webpOf({ w: 48, h: 32, data: noise(48, 32, 4).map((v, i) => (i % 4 === 3 ? 255 : v)) }, 80);
  const samples = { '渐进.jpg': fixture('progressive-420.jpg'), '黑白.jpg': fixture('progressive-gray.jpg'), '灰度.png': fixture('basn0g08.png'), '十六位.png': fixture('basn2c16.png'), '灰度十六位.png': fixture('basn0g16.png'), '方向.jpg': withParts(fixture('plain-420.jpg'), [[0xe1, exifOf({ turn: 6 })]]), '网.webp': webp };
  for (const [name, bytes] of Object.entries(samples)) {
    await t.test(name, async (t) => {
      const env = await imageEnv(t, { [name]: bytes });
      await env.open();
      const before = await numbers(bytes), { canvas } = await env.call('read');
      assert.deepEqual([canvas.w, canvas.h], [before.w, before.h]);
      // 右下角圈一小块反相，左上角不碰。
      const points = [[before.w - 8, before.h - 8], [before.w, before.h - 8], [before.w, before.h], [before.w - 8, before.h]];
      const wrote = await env.call('write', { writes: [set('layers/spot', { kind: 'adjust', name: '反相', adjust: { type: 'invert' }, area: { type: 'polygon', points, feather: 0 } })] });
      assert.deepEqual([wrote.written, wrote.landed ?? true, wrote.boxes], [true, true, { spot: { box: [before.w - 8, before.h - 8, 8, 8] } }]);
      const now = await saved(env);
      assert.notDeepEqual(now, bytes);
      const after = await numbers(now), at = (image, x, y) => image.at(x, y);
      assert.deepEqual([after.w, after.h], [before.w, before.h]);
      const off = (x, y, want) => Math.max(...at(after, x, y).map((v, i) => Math.abs(v - want[i])));
      const loose = /\.jpg$/.test(name) ? 40 : 1; // JPG 一整格一起重编，挨着的会差一点
      assert.ok(off(0, 0, at(before, 0, 0)) <= (/\.jpg$/.test(name) ? 0 : 1), `左上角：${at(after, 0, 0)} 原来 ${at(before, 0, 0)}`);
      assert.ok(off(before.w - 3, before.h - 3, at(before, before.w - 3, before.h - 3).map((v) => 255 - v)) <= loose, `右下角：${at(after, before.w - 3, before.h - 3)} 原来 ${at(before, before.w - 3, before.h - 3)}`);
      const again = env.format.parse(now);
      assert.deepEqual([again.documents.get('canvas').kind, again.viewOnly], [canvas.kind, undefined]);
    });
  }
});

test('有损的 WebP 存回去会变大：没改过时读一次说一次，改过以后不再说', async (t) => {
  const env = await imageEnv(t, { '网.webp': await webpOf({ w: 48, h: 32, data: noise(48, 32, 4).map((v, i) => (i % 4 === 3 ? 255 : v)) }, 80), '图.png': png() });
  for (let i = 0; i < 2; i += 1) assert.match((await env.call('read')).note, /无损/);
  assert.equal((await env.call('write', { writes: [set('layers/title', TITLE)] })).written, true);
  assert.equal((await env.call('read')).note, undefined);
  assert.equal((await env.call('read', { file: '图.png' })).note, undefined);
});

test('只能看的样本：认得出，说得出为什么，打开不动文件', async (t) => {
  // 动图：PNG 里多一段 acTL。
  const moving = pngOf({ w: 60, h: 40, bits: 8, type: 6, samples: noise(60, 40, 4), extra: [['acTL', Buffer.alloc(8)]] }, random(1));
  const env = await imageEnv(t, { '动.png': moving });
  const { viewOnly, documents } = env.format.parse(moving);
  assert.equal(viewOnly.saveAs, false);
  await env.open();
  assert.equal((await env.call('read')).canvas.w, 60);
  assert.deepEqual([...documents.keys()], ['canvas', 'layers/photo']);
  assert.deepEqual(await env.disk(), moving);
});

test('加字、放小图、圈一块：回执说占了哪、出没出画、哪些字换了、哪张缩小了；看得到、数得出', async (t) => {
  const env = await imageEnv(t, { '照片/猫.png': png(), '素材/标.png': png(30, 10) });
  await env.open();
  const wrote = await env.call('write', { writes: [
    set('layers/title', { ...TITLE, text: { ...TITLE.text, t: '好\u{20BB7}\u{2FFF0}' } }),
    set('layers/logo', { kind: 'picture', name: '标', src: '素材/标.png', at: [50, 35], size: [30, 10] }),
  ] });
  assert.equal(wrote.shrunk, undefined);
  assert.deepEqual((await env.documents()).get('layers/logo').of, [30, 10]);
  assert.deepEqual(wrote.boxes.logo, { box: [50, 35, 30, 10], out: 'part' });
  assert.ok(wrote.missing.title.includes('\u{2FFF0}'), JSON.stringify(wrote.missing));
  assert.equal(wrote.touched, undefined); // 都是这个会话自己加的
  const [x, y, w, h] = wrote.boxes.title.box;
  assert.ok(x >= 4 && y < 24 && w > 15 && h > 10, String([x, y, w, h]));

  const read = await env.call('read', { ids: ['title', 'gone', 'canvas'], area: [0, 0, 60, 40] });
  assert.deepEqual(read.canvas, { path: 'canvas', hash: read.full[2].hash, w: 60, h: 40, kind: 'png' });
  assert.deepEqual(read.layers.map(({ id, kind, by, box }) => [id, kind, by, box]), [['photo', 'photo', 'file', [0, 0, 60, 40]], ['title', 'text', 'agent', wrote.boxes.title.box], ['logo', 'picture', 'agent', [50, 35, 30, 10]]]);
  assert.equal(read.layers[1].hash, read.full[0].hash);
  assert.deepEqual(read.full[1], { id: 'gone', path: 'layers/gone', data: null, hash: null });
  assert.deepEqual(read.numbers.area, [0, 0, 60, 40]);
  assert.match(read.numbers.mean, /^#[0-9a-f]{6}$/);
  // 数不出来的只在那一项里说，内容照给。
  const off = await env.call('read', { area: [100, 100, 5, 5] });
  assert.match(off.numbers.error, /全在图外面/);
  assert.equal(off.layers.length, 3);

  // 看：入参经平台拼成了字符串。
  const stream = (input) => env.mock.openStream(ARTIFACT_KIND, 'look', Object.fromEntries(new URLSearchParams({ file: env.path, ...input })), 's1');
  const picture = async (input) => look(Buffer.from(await (await stream(input)).arrayBuffer()));
  assert.deepEqual([(await picture({})).w, (await picture({ area: [50, 30, 20, 20] })).w, (await picture({ only: 'logo' })).h > 0], [60, 800, true]);
  // 小块整数倍放大，长边到 800 左右；坐标照原图：图上的 ÷ 倍数 ＋ area 的左上角，还是那一点的颜色。
  const [all, spot, thin] = [await picture({}), await picture({ area: [20, 10, 30, 14] }), await picture({ area: [0, 0, 60, 1] })], times = spot.w / 30;
  assert.deepEqual([times, spot.h / 14, thin.w, thin.h], [27, 27, 780, 13]);
  const color = ({ data, w }, x, y) => [...data.subarray((y * w + x) * 4, (y * w + x) * 4 + 4)];
  for (const [x, y] of [[0, 0], [13, 5], [29, 13]]) assert.deepEqual(color(spot, x * times + 13, y * times + 13), color(all, 20 + x, 10 + y));
  await assert.rejects(stream({ only: 'gone' }), { code: 'not_found' });
  await assert.rejects(stream({ area: '1,2,x,4' }), { code: 'invalid' });

  // 人加的一层、别的会话加的，动了就在 touched 里；删掉的不给框。
  const again = await env.call('write', { writes: [{ op: 'update', path: 'layers/title', patch: { at: [5, 25] }, ifMatch: read.layers[1].hash }, { op: 'delete', path: 'layers/logo', ifMatch: read.layers[2].hash }] }, 's2').catch((error) => error);
  assert.equal(again.written, false); // 没读过
  await env.call('read', {}, 's2');
  const other = await env.call('write', { writes: [{ op: 'update', path: 'layers/title', patch: { at: [5, 25] }, ifMatch: read.layers[1].hash }, { op: 'delete', path: 'layers/logo', ifMatch: read.layers[2].hash }] }, 's2');
  assert.deepEqual([other.touched, Object.keys(other.boxes)], [['title', 'logo'], ['title']]);
  const { versions } = await env.call('versions');
  assert.match(versions[0].say, /标题/);
});

test('照批注圈的那块写：点由模块填；没圈的、圈在旧图上的说清楚；重交回原来的结果', async (t) => {
  const env = await imageEnv(t, { 'a.png': png() });
  await env.open();
  const canvas = (await env.documents()).get('canvas'), src = canvas.src.slice(0, 16), points = [[10, 10], [30, 10], [30, 30]];
  const circled = await env.comments.create(env.id, { anchor: '', label: '圈的一块', text: '这里偏冷', location: { layer: 'photo', p: [30, 10], at: [30, 10], src, area: { type: 'polygon', points } } });
  const whole = await env.comments.create(env.id, { anchor: '', label: '整张', text: '暗', location: { whole: true, src } });
  const old = await env.comments.create(env.id, { anchor: '', label: '圈的一块', text: '旧', location: { layer: 'photo', p: [30, 10], at: [30, 10], src: 'f'.repeat(16), area: { type: 'polygon', points } } });
  await env.call('read');
  const layer = (item, more) => set('layers/warm', { kind: 'adjust', name: '暖一点', adjust: { type: 'tone', light: 0, contrast: 0, warm: 30, saturation: 0 }, area: { item, feather: 6, ...more } });
  await assert.rejects(env.call('write', { writes: [layer(whole.id)] }), { code: 'invalid', message: /没有圈出一块/ });
  await assert.rejects(env.call('write', { writes: [layer(old.id)] }), { code: 'invalid', message: /以前那张图/ });
  await assert.rejects(env.call('write', { writes: [layer('t-nothing')] }), { code: 'not_found' });
  await assert.rejects(env.call('write', { writes: [layer(circled.id, { points })] }), { code: 'invalid', message: /只给一个/ });
  const input = { operation: 'op-circle-1', writes: [layer(circled.id)] }, first = await env.call('write', input);
  assert.equal(first.written, true);
  const { area } = (await env.documents()).get('layers/warm');
  assert.deepEqual(area, { type: 'polygon', points, feather: 6, about: [{ layer: 'photo', was: [1, 0, 0, 1, 0, 0], saw: { px: canvas.src } }] });
  await env.comments.remove(env.id, circled.id); // 批注没了，重交照样认得
  assert.equal((await env.call('write', input)).version, first.version);
  // 信里说得清锚在哪。
  const thread = await env.comments.thread(env.id, whole.id), documents = await env.documents();
  assert.deepEqual(env.format.tell(thread.location, documents), { docs: [], moves: false, path: [] });
});

test('批注圈的是像素圈的：照样写 area.item，多大由模块量；说的是圈外面的跟着反过来；照片也收；只被批注用着的蒙版不清', async (t) => {
  const env = await imageEnv(t, { 'a.png': png() });
  await env.open();
  const canvas = (await env.documents()).get('canvas'), src = canvas.src.slice(0, 16), about = [{ layer: 'photo', was: [1, 0, 0, 1, 0, 0], saw: { px: canvas.src } }];
  const px = await env.matter.put(env.id, pngOf({ w: 30, h: 20, bits: 8, type: 0, samples: noise(30, 20, 1) }, random(5)));
  const said = (area) => env.comments.create(env.id, { anchor: '', label: '圈的一块', text: '这里偏冷', location: { layer: 'photo', p: [30, 10], at: [30, 10], src, area: { type: 'pixels', px, box: [0, 0, 60, 40], ...area } } });
  const [plain, outside, lost] = [await said({}), await said({ invert: true }), await said({ px: 'f'.repeat(64) })];
  await env.call('read');
  const warm = { kind: 'adjust', name: '暖一点', adjust: { type: 'tone', light: 0, contrast: 0, warm: 30, saturation: 0 } }, ring = { type: 'pixels', px, of: [30, 20], box: [0, 0, 60, 40], feather: 6, about };
  const put = async (id, area) => { await env.call('write', { writes: [set(`layers/${id}`, { ...warm, area })] }); return (await env.documents()).get(`layers/${id}`).area; };
  assert.deepEqual(await put('in', { item: plain.id, feather: 6 }), ring);
  assert.deepEqual(await put('back', { item: plain.id, feather: 6, invert: true }), { ...ring, invert: true });
  assert.deepEqual(await put('out', { item: outside.id, feather: 6 }), { ...ring, invert: true });
  for (const key of ['px', 'box', 'points']) await assert.rejects(put('no', { item: plain.id, feather: 6, [key]: 1 }), { code: 'invalid', message: new RegExp(`item 和 ${key} 只给一个`) });
  await assert.rejects(put('no', { item: lost.id, feather: 6 }), { code: 'missing_pieces' });
  const update = async (id, area) => { const { layers } = await env.call('read'); await env.call('write', { writes: [{ op: 'update', path: `layers/${id}`, ifMatch: layers.find((one) => one.id === id).hash, patch: { area } }] }); return (await env.documents()).get(`layers/${id}`).area; };
  assert.deepEqual(await update('photo', { item: outside.id, feather: 3 }), { ...ring, feather: 3, invert: true }, '照片只留圈外面');
  assert.equal(await update('photo', null), undefined);
  const out = await env.call('threads'); // 列表里说得出框和反没反，一行写不尽，给第几处
  assert.deepEqual([plain, outside].map(({ id }) => out.threads.find((one) => one.id === id).places), [
    [{ at: `${plain.id}:1`, note: '圈的一块，[0, 0, 60, 40] 只是外框' }], [{ at: `${outside.id}:1`, note: '圈的一块以外的地方，[0, 0, 60, 40] 只是那一圈的外框' }],
  ]);
  // 层都删了，只有批注还记着它：放过一天也不清。
  const other = await env.matter.put(env.id, pngOf({ w: 3, h: 2, bits: 8, type: 0, samples: noise(3, 2, 1) }, random(6)));
  const long = new Date(Date.now() - 3 * 86_400_000), only = await env.matter.put(env.id, pngOf({ w: 4, h: 2, bits: 8, type: 0, samples: noise(4, 2, 1) }, random(7)));
  await said({ px: only, box: [0, 0, 4, 2] });
  for (const key of [other, only]) await utimes((await env.matter.hold(env.id, key)).path, long, long);
  await env.matter.clean(env.id, () => true);
  assert.deepEqual([await env.matter.hold(env.id, other), (await env.matter.hold(env.id, only)) !== null], [null, true]);
});

test('助手写不了的：画布、别的路径、删原图、换原图、没交上来的图；锁着的要先解锁', async (t) => {
  const env = await imageEnv(t, { 'a.png': png() }), bytes = await env.disk();
  await env.open();
  const { layers, canvas } = await env.call('read');
  const photo = { path: 'layers/photo', ifMatch: layers[0].hash };
  for (const [write, code] of [
    [{ op: 'update', path: 'canvas', patch: { w: 9 }, ifMatch: canvas.hash }, 'invalid'], [set('elements/x', {}), 'invalid'], [set('layers/大', TITLE), 'invalid'],
    [{ op: 'delete', ...photo }, 'invalid'], [{ op: 'update', ...photo, patch: { px: 'b'.repeat(64) } }, 'invalid'],
    [set('layers/p', { kind: 'picture', name: 'p', px: 'b'.repeat(64), of: [1, 1], at: [0, 0], size: [1, 1] }), 'missing_pieces'],
    [set('layers/t', { ...TITLE, text: { ...TITLE.text, size: 9000 } }), 'invalid'],
  ]) await assert.rejects(env.call('write', { writes: [write] }), { code }, JSON.stringify(write));
  assert.deepEqual(await saved(env), bytes);
  await env.call('write', { writes: [set('layers/t', { ...TITLE, locked: true })] });
  const hash = async () => (await env.call('read')).layers.at(-1).hash;
  await assert.rejects(env.call('write', { writes: [{ op: 'update', path: 'layers/t', patch: { at: [0, 0] }, ifMatch: await hash() }] }), { code: 'locked', message: /"locked": null/ });
  assert.equal((await env.call('write', { writes: [{ op: 'update', path: 'layers/t', patch: { locked: null }, ifMatch: await hash() }] })).written, true);
  assert.equal((await env.call('write', { writes: [{ op: 'update', path: 'layers/t', patch: { at: [0, 20] }, ifMatch: await hash() }] })).written, true);
});

test('直接写编号的小图：原料多大由模块读，写了什么都不认；读不出的不收，不能直接用的先转', async (t) => {
  const env = await imageEnv(t, { 'a.png': png(60, 40) });
  await env.open();
  const src = (await env.documents()).get('canvas').src, put = (bytes) => env.matter.put(env.id, bytes), of = async (id = 'p') => (await env.documents()).get(`layers/${id}`).of;
  const picture = (more) => ({ kind: 'picture', name: 'p', at: [0, 0], size: [6, 4], ...more });
  const hash = async (id = 'p') => (await env.call('read')).layers.find((one) => one.id === id).hash;
  const update = async (patch, id = 'p') => env.call('write', { writes: [{ op: 'update', path: `layers/${id}`, patch, ifMatch: await hash(id) }] });
  await env.call('write', { writes: [set('layers/p', picture({ px: src, of: [10, 10] }))] });
  assert.deepEqual(await of(), [60, 40]);
  await update({ of: [1, 1] });
  assert.deepEqual(await of(), [60, 40]);
  const small = await put(png(7, 5));
  await update({ px: small });
  assert.deepEqual(await of(), [7, 5]);
  await update({ px: src, of: [3, 3] });
  assert.deepEqual(await of(), [60, 40]);
  for (const given of [undefined, [9, 9], '乱写']) {
    await env.call('write', { writes: [set('layers/q', picture({ px: small, ...(given && { of: given }) }))] });
    assert.deepEqual(await of('q'), [7, 5]);
    await env.call('write', { writes: [{ op: 'delete', path: 'layers/q', ifMatch: await hash('q') }] });
  }
  const text = await put(Buffer.from('不是图，是一段字，长一点免得算没写完'));
  await assert.rejects(env.call('write', { writes: [set('layers/q', picture({ px: text, of: [4, 4] }))] }), { code: 'bad_file', message: /^layers\/q：/ });
  await assert.rejects(env.call('write', { writes: [set('layers/q', picture({ px: 'c'.repeat(64), of: [4, 4] }))] }), { code: 'missing_pieces' });
  const deep = await put(pngOf({ w: 6, h: 4, bits: 16, type: 2, samples: noise(6, 4, 3) }, random(1)));
  const { shrunk } = await env.call('write', { writes: [set('layers/q', picture({ px: deep }))] }), made = (await env.documents()).get('layers/q');
  assert.deepEqual([made.of, shrunk, made.px === deep], [[6, 4], undefined, false]);
  await saved(env);
  assert.equal((await env.buffer.snapshot(env.id)).problem ?? null, null);
});

test('原图还没留底（磁盘不能写时复制）：把它自己当小图放，也量得出', async (t) => {
  const env = await imageEnv(t, { 'a.png': png(60, 40) }, { clones: false });
  await env.open();
  const { src } = (await env.documents()).get('canvas');
  assert.equal(await env.matter.hold(env.id, src), null);
  await env.call('write', { writes: [set('layers/p', { kind: 'picture', name: 'p', at: [0, 0], size: [6, 4], px: src, of: [1, 1] })] });
  assert.deepEqual((await env.documents()).get('layers/p').of, [60, 40]);
});

test('以前记进去过太长的画布：换上普通的图就又能改', async (t) => {
  const env = await imageEnv(t, { 'a.png': png(60, 40) });
  await env.open();
  await env.buffer.close();
  const log = join(env.state, 'files', env.id, 'ops.jsonl'), lines = await readFile(log, 'utf8');
  assert.ok(lines.includes('"w":60,'));
  await writeFile(log, lines.replaceAll('"w":60,', '"w":1000001,'));
  await writeFile(env.file, png(30, 20));
  const again = createBuffer({ host: env.host, state: env.state, writeDelayMs: 60_000, idleMs: 60_000, heartbeatMs: 60_000, watchDelayMs: 60_000 });
  t.after(() => again.close());
  await again.open({ session: 's1', path: 'a.png' });
  const { problem, documents } = await again.snapshot(env.id, { checkDisk: true });
  assert.deepEqual([problem ?? null, documents.find(({ path }) => path === 'canvas').data.w], [null, 30]);
  await again.write(env.id, [set('layers/t', TITLE)], { actor: 'agent', session: 's1', waitForLanding: false });
  await again.flush(env.id);
  assert.equal((await numbers(await env.disk())).w, 30);
});

test('请后台算一块：写字、缩小图、原图切块，编号取得到字节；写错的都是 invalid', async (t) => {
  const env = await imageEnv(t, { 'a.png': png(1100, 20) }), made = async (body) => {
    const answer = await env.ask('POST', `/files/${env.id}/made`, body);
    return { status: answer.status, ...await answer.json() };
  };
  await env.open();
  const { src } = (await env.documents()).get('canvas');
  const text = await made({ do: 'text', n: 2, slot: 'p-1', text: TITLE.text, glow: { color: '#00ff00', blur: 3, opacity: 1, dx: 0, dy: 0 } });
  assert.deepEqual([text.status, text.as, text.missing, text.glow], [200, 'rgba-deflate', [], [0, 255, 0]]);
  const bytes = await env.ask('GET', `/files/${env.id}/matter/${text.key}`);
  assert.equal(bytes.status, 200);
  const tiles = await made({ do: 'tiles', n: 1, src, tiles: [[0, 0], [1, 0]] });
  assert.deepEqual(tiles.tiles.map(({ tile, w, h, as }) => [tile, w, h, as]), [[[0, 0], 1024, 20, 'png'], [[1, 0], 76, 20, 'png']]);
  const scaled = await made({ do: 'scale', n: 1, px: src, size: [55, 1] });
  assert.deepEqual([scaled.w, scaled.h], [55, 1]);
  // 画出来的比原料的线大也收；最清楚那一档太大的不单给，粗一档的照给。
  const large = await made({ do: 'scale', n: 1, px: src, size: [6000, 4001] }), half = await made({ do: 'scale', n: 2, px: src, size: [6000, 4001] });
  assert.deepEqual([large.status, half.status, half.w, half.h], [400, 200, 3000, 2001]);
  assert.match(JSON.stringify(large), /这一档太大/);
  assert.deepEqual((await made({ do: 'text', n: 512, text: TITLE.text })).size, text.size, '哪一档都说没缩的时候多大');
  assert.deepEqual(await made({ do: 'color', src, color: '#1040c0' }), { status: 200, color: [0x10, 0x40, 0xc0] });
  for (const body of [
    { do: 'dance', n: 1 }, { do: 'text', n: 3, text: TITLE.text }, { do: 'text', n: 1, text: { ...TITLE.text, size: 1 } }, { do: 'text', n: 1 }, { do: 'text', n: 1, text: TITLE.text, glow: { color: 'red' } },
    { do: 'text', n: 1, slot: '../x', text: TITLE.text }, { do: 'scale', n: 1, px: 'b'.repeat(64), size: [1, 1] }, { do: 'scale', n: 1, px: src, size: [0, 1] }, { do: 'scale', n: 8, px: src, size: [16_385, 1] }, { do: 'scale', n: 8, px: src, size: [8192, 7447] }, { do: 'scale', n: 1, px: 7, size: [1, 1] },
    { do: 'tiles', n: 1, src, tiles: [[2, 0]] }, { do: 'tiles', n: 1, src, tiles: [] }, { do: 'tiles', n: 1, src, tiles: [[0, 0], [0, 0]] }, { do: 'tiles', n: 1, src: 'b'.repeat(64), tiles: [[0, 0]] }, { do: 'tiles', n: 1, tiles: [[0, 0]] },
    { do: 'text', n: 1024, text: TITLE.text }, { do: 'text', n: 0, text: TITLE.text }, { do: 'color', src, color: 'blur' }, { do: 'color', src }, { do: 'color', src: 'b'.repeat(64), color: '#000000' },
  ]) assert.deepEqual([(await made(body)).status], [400], JSON.stringify(body));
});

test('同一张图的两份文件同时要一样的：编号都取得到字节，看一眼、另存也都成', async (t) => {
  const bytes = png(1100, 20), env = await imageEnv(t, { 'a.png': bytes, 'b.png': bytes });
  await env.open();
  const other = (await env.buffer.open({ session: 's1', path: 'b.png' })).id, src = (await env.documents()).get('canvas').src, both = [env.id, other];
  const made = await Promise.all(both.map(async (id) => (await env.ask('POST', `/files/${id}/made`, { do: 'tiles', n: 1, src, tiles: [[0, 0], [1, 0]] })).json()));
  assert.deepEqual(made[0], made[1]);
  for (const id of both) for (const { key } of made[0].tiles) assert.equal((await env.ask('GET', `/files/${id}/matter/${key}`)).status, 200);
  const seen = await Promise.all(['a.png', 'b.png'].map(async (file) => (await env.mock.openStream(ARTIFACT_KIND, 'look', { file }, 's1')).arrayBuffer()));
  assert.deepEqual(Buffer.from(seen[0]), Buffer.from(seen[1]));
  const copies = await Promise.all(both.map((id) => env.ask('POST', `/files/${id}/save-as`, {})));
  assert.deepEqual(copies.map(({ status }) => status), [200, 200]);
});

test('另存一份：存成 PNG 放在旁边，有了就往后排，不盖；只能看又转不了的不收', async (t) => {
  const env = await imageEnv(t, { '照片/小猫.jpg': fixture('progressive-420.jpg'), '照片/小猫 2.png': Buffer.from('别人的') });
  await env.open();
  await env.call('read');
  await env.call('write', { writes: [set('layers/title', TITLE)] });
  const ask = async () => { const answer = await env.ask('POST', `/files/${env.id}/save-as`, { session: 's1' }); return { status: answer.status, ...await answer.json() }; };
  const { w, h } = await look(fixture('progressive-420.jpg'));
  assert.deepEqual(await ask(), { status: 200, path: '照片/小猫 3.png', w, h });
  assert.deepEqual(await Promise.all([ask(), ask()]).then((all) => all.map(({ path }) => path).sort()), ['照片/小猫 4.png', '照片/小猫 5.png']);
  const dir = join(env.checkout, '照片');
  assert.equal(await readFile(join(dir, '小猫 2.png'), 'utf8'), '别人的');
  assert.equal((await look(await readFile(join(dir, '小猫 3.png')))).w, w);
  assert.deepEqual((await readdir(dir)).filter((name) => /tmp|part/.test(name)), []);
  // 只能看的：底子那一支把 parse 的 viewOnly 放进 problem。
  const { snapshot } = env.buffer, problem = { code: 'read_only', message: '超过 5000 万像素，只能看；缩小以后能改', saveAs: false };
  env.buffer.snapshot = async (...args) => ({ ...await snapshot(...args), problem });
  assert.deepEqual(await ask(), { status: 409, error: { code: 'read_only', message: problem.message } });
  problem.saveAs = true;
  assert.equal((await ask()).status, 200);
});

test('一时进不去那个文件夹：打开、写回、放图、另存都不说成文件没了；进得去了接着写，真没了才说没了', async (t) => {
  let home, parts;
  t.after(() => Promise.all([home, parts].map((dir) => chmod(dir, 0o700).catch(() => {})))); // 先放开，再关、再删
  const env = await imageEnv(t, { '照片/里面/猫.png': png(), '素材/里面/标.png': png(30, 10) }, { derived: { retryMs: [20] } });
  [home, parts] = ['照片', '素材'].map((name) => join(env.checkout, name));
  const failed = (doing) => doing.then(() => assert.fail('没有报错'), ({ code, message }) => (assert.doesNotMatch(message, /不在了|不存在/), code));
  const logo = () => env.call('write', { writes: [set('layers/logo', { kind: 'picture', name: '标', src: '素材/里面/标.png', at: [0, 0], size: [30, 10] })] });
  await chmod(home, 0);
  assert.equal(await failed(env.open()), 'unavailable');
  await chmod(home, 0o700);
  await env.open();
  const first = await env.disk();

  await chmod(parts, 0);
  assert.equal(await failed(logo()), 'unavailable');
  await chmod(parts, 0o700);
  await env.buffer.write(env.id, [set('layers/title', { ...TITLE, by: 'person', place: { in: null, ord: '5' } })], { actor: 'person', session: 's1' });
  await chmod(home, 0);
  await env.buffer.flush(env.id);
  const { problem } = await env.buffer.snapshot(env.id);
  assert.equal(problem.code, 'read_failed'); // 不是 missing：那样要等文件有动静才再写
  assert.doesNotMatch(problem.message, /不在了|不存在/);
  assert.equal(await failed(logo()), 'unavailable');
  const other = await (await env.ask('POST', `/files/${env.id}/save-as`, { session: 's1' })).json();
  assert.doesNotMatch(other.error.message, /不在了|不存在/);
  await chmod(home, 0o700);
  assert.deepEqual(await env.disk(), first);
  await waitFor(async () => (await env.buffer.snapshot(env.id)).problem === null, '没人碰它，自己再读');
  await env.buffer.flush(env.id);
  assert.notDeepEqual(await env.disk(), first);
  await logo();

  await rename(parts, join(env.checkout, '挪走了'));
  await assert.rejects(logo(), { code: 'not_found' });
  await rename(home, join(env.checkout, '也挪走了'));
  await env.buffer.snapshot(env.id, { checkDisk: true });
  assert.equal((await env.buffer.snapshot(env.id)).problem.code, 'missing');
});

test('文件写不进去：页面和助手看到的是一句中文，不带英文和本机路径；改动留着，写得进去了就补上', async (t) => {
  const env = await imageEnv(t, { '照片/猫.png': png() }, { derived: { retryMs: [20] } });
  const home = join(env.checkout, '照片');
  t.after(() => chmod(home, 0o700).catch(() => {}));
  await env.open();
  const first = await env.disk();
  t.mock.method(console, 'warn', () => {});
  await chmod(home, 0o500); // 看得到、读得了，写不进去
  await env.call('write', { writes: [set('layers/title', TITLE)] });
  await env.buffer.flush(env.id);
  const { problem } = await env.buffer.snapshot(env.id);
  assert.deepEqual([problem.code, problem.message], ['write_failed', '没写进文件：没有权限']);
  assert.ok(console.warn.mock.calls.some(({ arguments: [line] }) => /EACCES/.test(line)), '原话在日志里');
  assert.deepEqual(await env.disk(), first);
  await chmod(home, 0o700);
  await env.buffer.write(env.id, [{ op: 'update', path: 'layers/title', patch: { at: [6, 24] } }], { actor: 'person', session: 's1' });
  await env.buffer.flush(env.id);
  assert.notDeepEqual(await env.disk(), first);
  assert.equal((await env.buffer.snapshot(env.id)).problem, null);
});

test('交面板：算法里写明的层不在，当场退回、说是哪一层，什么都不记；在的照收，拼出来的编号不猜', async (t) => {
  const env = await imageEnv(t, { '图.png': png() });
  await env.open();
  await env.call('write', { writes: [set('layers/title', TITLE)] });
  const give = (compute, start) => env.call('propose', { at: ['title'], title: '试', controls: [{ id: 'n', kind: 'slider', label: '大小', min: 10, max: 40, step: 1, value: 20 }], compute, ...(start ? { start } : {}) });
  const refused = (id) => (error) => (assert.deepEqual([error.code, error.message.includes(`不在：${id}。`), error.message.includes('photo、title')], ['not_found', true, true], error.message), true);
  await assert.rejects(give("function (inputs, artifact, kit) { return kit.set('titel', { 'text.size': inputs.n }); }"), refused('titel'));
  await assert.rejects(give("(v, a, k) => k.merge(k.set('title', { 'text.size': v.n }), k.align(['title', 'logo'], 'top', { to: 'canvas' }))"), refused('logo'));
  await assert.rejects(give("(v, a, kit) => kit.fade('title', v.n / 40)", "function (artifact, kit) { return { n: kit.get('old', 'opacity') }; }"), refused('old'));
  assert.equal((await env.call('threads')).threads.length, 0);
  // 注释里的、拼出来的、别的对象上同名的方法都不算。
  const made = await give("(v, a, kit) => { /* kit.set('旧的') */ const seen = new Map(); seen.set('谁', 1); const id = 'ti' + 'tle'; return kit.set(id, { 'text.size': v.n }); }", "(a, kit) => ({ n: kit.get('title', 'text.size') })");
  assert.match(made.proposal, /^p-/);
});

test('改字用的字体：名单里的取得到，别的一律没有', async (t) => {
  const env = await imageEnv(t, { 'a.png': png() }), get = (path) => env.ask('GET', `/fonts/${path}`);
  const css = await get('index.css'), text = await css.text();
  assert.deepEqual([css.status, css.headers.get('content-type')], [200, 'text/css; charset=utf-8']);
  const [, name] = /url\(\.\/(files\/[^)]+)\)/.exec(text), font = await get(name);
  assert.deepEqual([font.status, font.headers.get('content-type'), Buffer.from(await font.arrayBuffer()).toString('latin1', 0, 4)], [200, 'font/woff2', 'wOF2']);
  for (const path of ['', 'LICENSE', 'package.json', 'files/', 'files/%2e%2e/package.json', '../package.json', 'files/nope.woff2']) assert.equal((await get(path)).status, 404, path);
  assert.equal(env.spawned.length, 0); // 取字体不起进程
});

test('没打开过图片：白板、文档、网页各用一轮工具，不起进程、不在记录目录里多放东西', async (t) => {
  const env = await imageEnv(t, { 'a.png': png(), 'b.board.json': await readFile(new URL('../plugin/fixtures/sample.board.json', import.meta.url)), 'c.md': '# 好\n', 'd.html': '<p>好</p>' });
  await env.call('read', { file: 'b.board.json' });
  await env.call('write', { file: 'b.board.json', writes: [set('elements/n1', { type: 'note', x: 0, y: 0, text: '好' })] });
  await assert.rejects(env.call('read', { file: 'b.board.json', area: [0, 0, 1, 1] }), { code: 'invalid', message: /白板没有/ });
  await assert.rejects(env.call('read', { file: 'c.md' }), { code: 'not_board', message: /text_read/ });
  for (const file of ['c.md', 'd.html']) await env.mock.invoke('coda-artifacts/text@1', 'read', { file }, 's1');
  assert.deepEqual([env.spawned.length, env.mock.spawned.length], [0, 0]);
  assert.equal(existsSync(join(env.state, 'files', env.id)), false);
  for (const id of await readdir(join(env.state, 'files'))) assert.deepEqual((await readdir(join(env.state, 'files', id))).filter((name) => ['made', 'matter'].includes(name)), []);
  // 别的格式没有这两条路由。
  const { id } = await env.buffer.open({ session: 's1', path: 'b.board.json' });
  for (const action of ['made', 'save-as']) assert.equal((await env.ask('POST', `/files/${id}/${action}`, {})).status, 404);
});

test('助手放图重交：素材已删也回复原来的版本、哈希和缩小信息', async (t) => {
  const name = '标.png';
  const env = await imageEnv(t, { '底.png': png(), [name]: png(8300, 1) });
  const input = { operation: 'place-logo', writes: [set('layers/logo', {
    kind: 'picture', name: '标', src: name, at: [0, 0], size: [10, 1],
  })] };
  const first = await env.call('write', input);
  const shrink = { logo: { from: [8300, 1], to: [8192, 1] } };
  assert.deepEqual(first.shrunk, shrink);
  assert.equal(first.landed, true);
  const history = await readHistory(env.state, env.id, env.format);
  assert.deepEqual(receiptsOf(history).find(({ operation }) => operation === input.operation).shrunk, shrink);
  await unlink(join(env.checkout, name));
  const repeat = await env.call('write', input);
  for (const key of ['version', 'hashes', 'operation', 'shrunk']) assert.deepEqual(repeat[key], first[key]);
  assert.deepEqual((await readdir(env.matter.made(env.id).dir)).filter((file) => file.endsWith('.part')), []);
  await assert.rejects(env.call('write', { ...input, writes: [set('layers/logo', { ...input.writes[0].data, src: '另一张.png' })] }), { code: 'operation_reused' });
});

test('助手放图的素材不是图片，按图片写入接口报 invalid', async (t) => {
  const env = await imageEnv(t, { '底.png': png(), '说明.md': '# 不是图片' });
  await assert.rejects(env.call('write', { writes: [set('layers/logo', {
    kind: 'picture', name: '标', src: '说明.md', at: [0, 0], size: [10, 1],
  })] }), { code: 'invalid' });
});
