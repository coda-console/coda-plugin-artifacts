// 白板上的图片卡面：照磁盘上那个文件画、只看不登记、画好的放在共用的 made/（formats/image.mjs、faces.mjs、matter.mjs 的 sharedMade）。
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { utimesSync } from 'node:fs';
import { readdir, readFile, rm, stat, utimes, writeFile, mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';
import { promisify } from 'node:util';
import { recentFiles } from '../plugin/lib/boards.mjs';
import { createFaces } from '../plugin/lib/faces.mjs';
import { fileIdOf, sha256 } from '../plugin/lib/files.mjs';
import { imageFormatOn } from '../plugin/lib/formats/image.mjs';
import { headOf, parse } from '../plugin/lib/image/head.mjs';
import { packProfile } from '../plugin/lib/image/icc.mjs';
import { webpParts } from '../plugin/lib/image/parts.mjs';
import { BufferError } from '../plugin/lib/errors.mjs';
import { sharedMade } from '../plugin/lib/matter.mjs';
import { filesHandler } from '../plugin/lib/service.mjs';
import { imageEnv } from './support/image-env.mjs';
import { chunk, iccOf, look, pngOf, webpOf } from './support/image-files.mjs';
import { picture } from './support/image-fake.mjs';
import { request, tempDir } from './support/mock-coda.mjs';
import { random } from './support/random.mjs';

const MAC = process.platform === 'darwin';
const run = promisify(execFile);
const BOARD = '板.board.json';
const EMPTY = JSON.stringify({ format: 'open-artifacts-whiteboard', version: 1, title: '板', items: [] });
const ask = { session: 's1', view: 'v-one', width: 1024, height: 768, dark: false };

/** 真缓冲层、真算图进程，板上问卡面走真路由。 */
async function world(t, files) {
  const env = await imageEnv(t, { '照片.png': picture(1600, 1200), [BOARD]: EMPTY, ...files });
  const made = sharedMade(env.state);
  const { buffer, comments, state, host } = env;
  const boardIds = new Map();
  async function board(name = BOARD) {
    if (!boardIds.has(name)) boardIds.set(name, (await buffer.open({ session: 's1', path: name })).id);
    return boardIds.get(name);
  }
  function module() {
    const faces = createFaces({ host, state, buffer, made });
    t.after(() => faces.close());
    const handler = filesHandler(buffer, comments, state, { faces });
    return {
      faces,
      async face(path = '照片.png', extra = {}, name = BOARD) {
        const id = await board(name);
        return (await request(handler, 'POST', `/files/${id}/face`, { ...ask, path, ...extra })).json();
      },
      async look(answer, name = BOARD) {
        return request(handler, 'GET', `/files/${await board(name)}/faces/${answer.ticket}/look.webp`);
      },
    };
  }
  const imageId = (path = '照片.png') => fileIdOf(env.checkout, path);
  return { ...env, made, ...module(), imageId };
}
const sizeOf = async (answer) => {
  const bytes = Buffer.from(await answer.arrayBuffer()), { w, h } = headOf(bytes);
  return [w, h];
};
const spawnedLanes = (env) => env.spawned.map(([, args]) => args?.[1]).filter(Boolean);

test('卡面照磁盘上的文件画：长边到要的那一档，走轻的那条队；看过不多出它的状态目录、不进最近', async (t) => {
  const w = await world(t);
  const before = await readdir(join(w.state, 'files')).catch(() => []);
  const answer = await w.face();
  const content = sha256(await readFile(join(w.checkout, '照片.png')));
  assert.deepEqual([answer.kind, answer.format, answer.name, answer.rev, answer.width, answer.height], ['pixels', 'image', '照片.png', `${content}-1024`, 1024, 768]);
  const got = await w.look(answer);
  assert.equal(got.status, 200);
  assert.equal(got.headers.get('content-type'), 'image/webp');
  assert.equal(got.headers.get('cache-control'), 'no-store');
  assert.deepEqual(await sizeOf(got), [1024, 768]);
  assert.deepEqual(spawnedLanes(w), ['light']);
  const after = await readdir(join(w.state, 'files'));
  assert.deepEqual(after.filter((id) => !before.includes(id)), [await w.imageId(BOARD)]);
  assert.ok(!after.includes(w.imageId()));
  assert.ok(!(await recentFiles(w.state, w.checkout)).some((one) => JSON.stringify(one).includes('照片')));
});

test('裁过的图：卡面是裁好的样子，长宽比跟着变；去掉裁剪又是原来那张', async (t) => {
  const w = await world(t), before = await w.face(), { id } = await w.buffer.open({ session: 's1', path: '照片.png' }), was = await look(Buffer.from(await (await w.look(before)).arrayBuffer()));
  const crop = async (set, n) => {
    const src = (await w.buffer.snapshot(id)).documents.find(({ path }) => path === 'canvas').data.src;
    const answer = await request(filesHandler(w.buffer, w.comments, w.state), 'POST', `/files/${id}/act`, { session: 's1', origin: 'p', stack: 's', src, writeId: `w-${n}`, do: 'frame', set });
    assert.equal(answer.status, 200, await answer.clone().text());
    await w.buffer.flush(id);
  };
  await crop({ box: { at: [800, 600], size: [800, 300], tilt: 0 } }, 1);
  const answer = await w.face('照片.png', { have: before.rev });
  assert.deepEqual([answer.kind, answer.width, answer.height], ['pixels', 800, 300]);
  const got = await look(Buffer.from(await (await w.look(answer)).arrayBuffer()));
  for (const [x, y] of [[100, 50], [700, 250]]) for (let q = 0; q < 3; q++) assert.ok(Math.abs(got.data[(y * got.w + x) * 4 + q] - was.data[(Math.round((y + 600) * 0.64) * was.w + Math.round((x + 800) * 0.64)) * 4 + q]) < 30, `${x},${y}`);
  await crop({ box: null }, 2);
  assert.equal((await w.face('照片.png', { have: before.rev })).kind, 'same');
});

test('手里有的那一档回 same；别的档重画一张清楚的；不比原图大', async (t) => {
  const w = await world(t);
  const first = await w.face();
  assert.equal((await w.face('照片.png', { have: first.rev })).kind, 'same');
  const sharper = await w.face('照片.png', { width: 2048, height: 1536, have: first.rev });
  assert.deepEqual([sharper.kind, sharper.width, sharper.height], ['pixels', 1600, 1200]);
  assert.notEqual(sharper.rev, first.rev);
});

test('清掉了 made/ 里那一份：票取不到，再要一次自己画回来，手里的那一版照样回 same', async (t) => {
  const w = await world(t);
  const first = await w.face();
  await rm(join(w.state, 'made'), { recursive: true });
  const gone = await w.look(first);
  assert.equal(gone.status, 404);
  assert.deepEqual(await gone.json(), { error: { code: 'not_found', message: '没有这张卡面' } });
  const again = await w.face('照片.png', { have: first.rev });
  assert.equal(again.kind, 'same');
  assert.deepEqual(await sizeOf(await w.look(again)), [1024, 768]);
  // 不带 have 的也一样。
  await rm(join(w.state, 'made'), { recursive: true });
  const fresh = await w.face();
  assert.deepEqual(await sizeOf(await w.look(fresh)), [1024, 768]);
});

test('图开着、改了还没写进文件：卡片照磁盘上那份画；卡面走轻的队，不占人正看着的那条', async (t) => {
  const w = await world(t);
  await w.open();
  const title = { kind: 'text', name: '标题', at: [40, 200], text: { t: '改了', size: 120, weight: 700, color: '#ffffff', align: 'left', line: 1.2 } };
  assert.equal((await w.call('write', { writes: [{ op: 'set', path: 'layers/title', data: title }] })).written, true);
  const disk = await readFile(join(w.checkout, '照片.png'));
  assert.equal((await w.documents()).has('layers/title'), true);
  const before = w.spawned.length;
  const answer = await w.face();
  assert.equal(answer.rev, `${sha256(disk)}-1024`);
  assert.deepEqual(spawnedLanes({ spawned: w.spawned.slice(before) }).filter((lane) => lane === 'heavy'), []);
});

test('两块板放着同一张照片，只画一次', async (t) => {
  const w = await world(t, { '二.board.json': EMPTY });
  let looks = 0;
  const real = w.desk.look;
  w.desk.look = (...input) => (looks++, real(...input));
  const [one, two] = await Promise.all([w.face(), w.face('照片.png', {}, '二.board.json')]);
  assert.equal(one.rev, two.rev);
  await w.face('照片.png', {}, '二.board.json');
  await w.face();
  assert.equal(looks, 1);
});

test('超过约 3900 万像素的走重的那条队、排在最后；以内的走轻的', async (t) => {
  const asked = [];
  const desk = { look: async (input) => (asked.push([input.quick, input.last, input.max]), { key: 'a'.repeat(64), w: 4, h: 3 }) };
  const format = imageFormatOn(desk, { made: {} }), dir = await tempDir();
  const big = (w, h) => {
    const head = Buffer.alloc(13);
    head.writeUInt32BE(w);
    head.writeUInt32BE(h, 4);
    head[8] = 8;
    head[9] = 2;
    return Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), chunk('IHDR', head), chunk('IDAT', Buffer.alloc(8)), chunk('IEND', Buffer.alloc(0))]);
  };
  for (const [name, w, h] of [['a.png', 6000, 4000], ['b.png', 8000, 5000], ['c.png', 6000, 6000]]) {
    await writeFile(join(dir, name), big(w, h));
    await format.face({ real: join(dir, name), width: 2048, height: 1024 });
  }
  assert.deepEqual(asked, [[true, true, 2048], [false, true, 2048], [true, true, 2048]]);
});

test('轻的那条队装不下，换重的画；重的也装不下才说画不出', async (t) => {
  const file = join(await tempDir(), 'a.png');
  await writeFile(file, picture(40, 30));
  const faceWith = async (fits) => {
    const asked = [];
    const look = async ({ quick }) => {
      asked.push(quick);
      if (!fits(quick)) throw new BufferError('too_large', '原话', { final: true });
      return { key: 'a'.repeat(64), w: 4, h: 3 };
    };
    const said = await imageFormatOn({ look }, { made: {} }).face({ real: file, width: 256, height: 256 }).then(() => 'ok', (error) => error.code);
    return [said, asked];
  };
  assert.deepEqual(await faceWith(() => true), ['ok', [true]]);
  assert.deepEqual(await faceWith((quick) => !quick), ['ok', [true, false]]);
  assert.deepEqual(await faceWith(() => false), ['too_large', [true, false]]);
});

test('画不了的说一句、还能再试的回 503、半路换过的重取', async (t) => {
  const dir = await tempDir();
  const file = join(dir, 'a.png');
  await writeFile(file, picture(40, 30));
  const failing = (error, also = () => {}) => imageFormatOn({ look: async () => { also(); throw error; } }, { made: {} });
  const code = async (format) => format.face({ real: file, width: 256, height: 256 }).then(() => 'ok', (error) => [error.code, error.message]);
  assert.deepEqual(await code(failing(new BufferError('too_large', '原话', { final: true }))), ['too_large', '这张图太大，画不出小样']);
  assert.deepEqual(await code(failing(new BufferError('bad_file', '这张图坏了，打不开', { final: true }))), ['bad_file', '这张图坏了，打不开']);
  assert.deepEqual(await code(failing(new BufferError('unavailable', '没做成', { final: true }))), ['bad_file', '这张图画不出小样']);
  assert.deepEqual(await code(failing(new BufferError('unavailable', '没做成'))), ['unavailable', '没做成']);
  assert.deepEqual((await code(failing(new BufferError('bad_file', '原料和编号对不上'), () => utimesSync(file, new Date(1), new Date(1)))))[0], 'unavailable');
  await writeFile(file, 'broken');
  assert.equal((await code(failing(new Error('不会走到'))))[0], 'bad_file');
});

test('坏的、太大的、读不到的：回一句话，不起算图进程', async (t) => {
  const w = await world(t, { '坏.jpg': '不是图' });
  const bad = await w.face('坏.jpg');
  assert.deepEqual([bad.kind, bad.problem.code], ['none', 'bad_file']);
  assert.deepEqual([(await w.face('没有.png')).problem.code], ['not_found']);
  assert.deepEqual(spawnedLanes(w), []);
});

test('HEIC、四色的 JPG 画得出来', { skip: !MAC }, async (t) => {
  const source = await tempDir();
  await writeFile(join(source, 'a.jpg'), await webpOf(await look(picture(640, 480)), 90, 'jpeg'));
  await run('/usr/bin/sips', ['-s', 'format', 'heic', join(source, 'a.jpg'), '--out', join(source, 'h.heic')]);
  await run('/usr/bin/sips', ['-m', '/System/Library/ColorSync/Profiles/Generic CMYK Profile.icc', join(source, 'a.jpg'), '--out', join(source, 'c.jpg')]);
  const w = await world(t, { 'h.heic': await readFile(join(source, 'h.heic')), 'c.jpg': await readFile(join(source, 'c.jpg')) });
  for (const path of ['h.heic', 'c.jpg']) {
    const answer = await w.face(path, { width: 256, height: 192 });
    assert.equal(answer.kind, 'pixels', `${path} ${JSON.stringify(answer)}`);
    const got = await w.look(answer);
    assert.equal(got.status, 200);
    assert.deepEqual(await sizeOf(got), [256, 192]);
  }
});

test('卡面是有损的 WebP：带透明的照样透明，卡底露得出来；原图带的色彩配置照带', async (t) => {
  const side = 64, bands = [0, 64, 200, 255], icc = iccOf();
  const rgba = Array.from({ length: side * side * 4 }, (_, i) => (i % 4 === 3 ? bands[((i >> 2) % side) >> 4] : [200, 120, 30][i % 4]));
  const rgb = Array.from({ length: side * side * 3 }, (_, i) => [200, 120, 30][i % 3]);
  const w = await world(t, {
    '透明.png': pngOf({ w: side, h: side, bits: 8, type: 6, samples: rgba }, random(3)),
    '带色彩配置.png': pngOf({ w: side, h: side, bits: 8, type: 2, samples: rgb, extra: [['iCCP', packProfile(icc)]] }, random(4)),
  });
  const faceOf = async (path) => Buffer.from(await (await w.look(await w.face(path))).arrayBuffer());
  const clear = await faceOf('透明.png');
  assert.equal(headOf(clear).kind, 'webp');
  assert.ok(webpParts(clear).some(({ kind }) => kind === 'VP8 '), '该是有损的');
  const { data } = await look(clear);
  assert.deepEqual(bands.map((_, i) => data[(32 * side + i * 16 + 8) * 4 + 3]), bands);
  const colored = webpParts(await faceOf('带色彩配置.png')).find(({ kind }) => kind === 'ICCP');
  assert.ok(colored.data.equals(icc), '色彩配置没带上原图那一份');
});

test('同一份存储里，卡面的 WebP 和看一眼的 PNG 是两个编号，问哪个给哪个', async (t) => {
  const w = await world(t);
  const real = join(w.checkout, '照片.png'), { documents } = parse(await readFile(real));
  const seen = async (as) => {
    const { key } = await w.desk.look({ documents, source: () => real, store: w.made, max: 64, as });
    return { key, kind: headOf(await readFile(w.made.path(key))).kind };
  };
  const png = await seen(), webp = await seen('webp');
  assert.notEqual(webp.key, png.key);
  assert.deepEqual([png.kind, webp.kind], ['png', 'webp']);
});

test('票不对、文件没了：404；网页旁边也叫 look.webp 的照样给旁边那一个', async (t) => {
  const w = await world(t, { 'a.html': '<!doctype html><p>页', 'look.webp': '旁边的' });
  const answer = await w.face();
  assert.equal((await w.look({ ticket: 'x'.repeat(32) })).status, 404);
  const page = await w.face('a.html', { width: 256, height: 192 });
  const beside = await w.look({ ticket: page.run.ticket });
  assert.equal(await beside.text(), '旁边的');
  await rm(join(w.checkout, '照片.png'));
  assert.equal((await w.look(answer)).status, 404);
});

test('共用的 made/：超了从最久没用的删起，一分钟内用过的不删，半路留下的临时文件放满一天才删', async (t) => {
  const state = await tempDir(), dir = join(state, 'made');
  await mkdir(dir, { recursive: true });
  let time = 10 * 86_400_000;
  const made = sharedMade(state, { most: 100, now: () => time });
  const put = async (name, minutesAgo, size = 60) => {
    await writeFile(join(dir, name), Buffer.alloc(size));
    const at = new Date(time - minutesAgo * 60_000);
    await utimes(join(dir, name), at, at);
  };
  const key = (c) => c.repeat(64);
  await put(key('a'), 30);
  await put(key('b'), 20);
  await put(key('c'), 0.5, 150); // 单它一个就超了
  await put('old.part', 25 * 60);
  await put('new.part', 60);
  await made.sweep();
  assert.deepEqual((await readdir(dir)).sort(), [key('c'), 'new.part']);
  // 问到在就算新：问过的那一份留下。
  await put(key('a'), 30);
  await put(key('b'), 20);
  await rm(join(dir, key('c')));
  assert.equal(await made.has(key('a')), true);
  time += 2 * 60_000;
  await made.sweep();
  assert.deepEqual((await readdir(dir)).filter((name) => !name.endsWith('.part')), [key('a')]);
});

test('每存进 20 份清一次', async () => {
  const state = await tempDir();
  let time = Date.now();
  const made = sharedMade(state, { most: 30, now: () => time });
  for (let i = 0; i < 20; i++) {
    time += 120_000;
    if (i === 19) assert.equal((await readdir(made.dir)).length, 19);
    await made.take([String(i).padStart(64, '0')], async ([to]) => writeFile(to, Buffer.alloc(10)));
  }
  assert.ok((await readdir(made.dir)).length <= 3);
});
