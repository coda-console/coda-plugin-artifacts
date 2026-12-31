// 「全部文件」列图片（plugin/lib/home.mjs、formats/image.mjs）：名字、小图一轮一轮给全、坏的不挡别的、不要了就停、读的是核过的那一个。
// 算图换成假的台面（不起进程、不靠那三个图片库），时间由测试拨；最后一条用真的。
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { chmod, mkdir, readFile, readdir, realpath, rename, rm, stat, symlink, utimes, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { promisify } from 'node:util';
import { boardsHandler } from '../plugin/lib/boards.mjs';
import { registerFile } from '../plugin/lib/files.mjs';
import { createHome } from '../plugin/lib/home.mjs';
import { imageFormatOn } from '../plugin/lib/formats/image.mjs';
import { registerFormat } from '../plugin/lib/formats/index.mjs';
import { deskFor } from '../plugin/lib/image/desk.mjs';
import { headOf } from '../plugin/lib/image/head.mjs';
import { sharedMade } from '../plugin/lib/matter.mjs';
import { picture } from './support/image-fake.mjs';
import { SAMPLE, mockCoda, request, tempDir, workspaceOf } from './support/mock-coda.mjs';

const DAY = 86_400_000;
const T0 = Date.UTC(2026, 0, 1);
const sha = (bytes) => createHash('sha256').update(bytes).digest('hex');
const board = (title) => JSON.stringify({ format: 'open-artifacts-whiteboard', version: 1, title, items: [] });

/**
 * 假的算图台面：「画」出来的是 `webp:<原文件的 sha256>` 再垫到 `size` 字节，看得出画的是哪一份。
 * `during({ bytes, n, signal })`：画到一半叫一声，能拨时间、能抛错。
 */
function fakeDesk({ size = 0, during } = {}) {
  const asked = [];
  return {
    asked,
    async look({ source, store, max, signal }) {
      const bytes = await readFile(await source());
      asked.push({ sha: sha(bytes), max, signal });
      await during?.({ bytes, n: asked.length, signal });
      if (signal?.aborted) throw new DOMException('不要了', 'AbortError');
      const key = sha(`${max} ${sha(bytes)}`), made = `webp:${sha(bytes)}`;
      await store.take([key], ([to]) => writeFile(to, made.padEnd(size, '.')));
      return { key, w: max, h: max };
    },
  };
}

async function start(t, { desk = fakeDesk(), adapt = (format) => format, now, files = {} } = {}) {
  const [workspace, state] = [await tempDir('home-pictures-ws-'), await tempDir('home-pictures-state-')];
  t.after(registerFormat(adapt(imageFormatOn(desk, { made: sharedMade(state) }))));
  const put = async (path, bytes, at = T0) => {
    await mkdir(dirname(join(workspace, path)), { recursive: true });
    await writeFile(join(workspace, path), bytes);
    await utimes(join(workspace, path), at / 1000, at / 1000);
  };
  let seed = 0;
  for (const [path, bytes] of Object.entries(files)) await put(path, bytes ?? picture(16, 12, { seed: (seed += 1) }), T0 + (seed += 1) * 1000);
  const mock = mockCoda({ state, threads: { s1: workspaceOf(workspace) } });
  const handler = boardsHandler(mock.host, SAMPLE, state);
  const ask = async (route, body = {}, options) => (await request(handler, 'POST', route, { session: 's1', ...body }, options)).json();
  const home = createHome({ state, ...(now && { now }) });
  return { workspace, state, put, ask, home, desk, host: mock.host };
}

/** 小图里画的是哪一份（假台面写进去的 sha256）。 */
const drawnFrom = (one) => (one?.picture ? Buffer.from(one.picture.split(',')[1], 'base64').toString().slice(5, 69) : one);
const shaAt = async (workspace, path) => sha(await readFile(join(workspace, path)));

/** 和页面一样：没轮到的接着要，要到全有了为止。回答 { got（路径 → 那一张）, rounds（每一轮答上了几张） }。 */
async function untilAll(ask, paths) {
  const got = new Map(), rounds = [];
  let left = paths;
  while (left.length > 0) {
    const answer = await ask(left);
    const later = new Set(answer.later);
    left.forEach((path, at) => later.has(at) || got.set(path, answer.thumbs[at]));
    rounds.push(left.length - later.size);
    assert.ok(rounds.at(-1) > 0, `这一轮一张都没答上：${JSON.stringify(rounds)}`);
    left = left.filter((_, at) => later.has(at));
  }
  return { got, rounds };
}

test('列图片：名字带扩展名、不读文件；同名的 a.png、a.jpg 分得开；首页、搜索、「最近改过的」同一个名字，旧页面带 every 照样答', async (t) => {
  const { ask, put, workspace, state, host } = await start(t);
  await put('a.png', picture(4, 4, { seed: 1 }), T0 + 3 * DAY);
  await put('a.jpg', 'x', T0 + 2 * DAY); // 内容读不成图片也照列
  await put('照片/海边.JPG', 'x', T0 + DAY);
  await put('海边笔记.md', '# 海边笔记\n', T0);
  await chmod(join(workspace, '照片/海边.JPG'), 0); // 读不了的也照列：列的时候不读
  const groups = (await ask('/files')).groups;
  assert.deepEqual(groups.map((one) => [one.format, one.files.map((file) => [file.path, file.title])]), [
    ['markdown', [['海边笔记.md', '海边笔记']]],
    ['image', [['a.png', 'a.png'], ['a.jpg', 'a.jpg'], ['照片/海边.JPG', '海边.JPG']]],
  ]);
  const found = async (body) => (await ask('/files', body)).files.map((one) => [one.path, one.title]);
  for (const more of [{}, { every: true }]) {
    assert.deepEqual(await found({ query: '海边', ...more }), [['照片/海边.JPG', '海边.JPG'], ['海边笔记.md', '海边笔记']], JSON.stringify(more));
    assert.deepEqual(await found({ query: 'a.', format: 'image', ...more }), [['a.png', 'a.png'], ['a.jpg', 'a.jpg']]);
  }
  assert.deepEqual((await ask('/files', { every: true })).groups, groups, '旧页面分段时带着 every');
  // 在这里打开过的：「最近改过的」里和首页同一个名字。
  await registerFile(host, state, { session: 's1', path: 'a.png' });
  assert.deepEqual((await ask('/recent')).files.map((one) => [one.path, one.title]), [['a.png', 'a.png']]);
  assert.equal((await ask('/new', { name: 'x', format: 'image', dry: true })).error.code, 'invalid');
  assert.equal((await ask('/new', { name: 'x.png', format: 'markdown', dry: true })).reason, '不能新建图片');
});

test('仓库里只有图标时照样列得出；和别的图放在一起就收起来', async (t) => {
  const { ask, put } = await start(t);
  for (let n = 0; n < 24; n += 1) await put(`icons/${n}.png`, 'x', T0 + n * 1000);
  const of = async () => {
    const [group] = (await ask('/files')).groups;
    return [group.total, group.aside.total, group.aside.why];
  };
  assert.deepEqual(await of(), [24, 0, []]);
  await put('风景.jpg', 'x', T0);
  assert.deepEqual(await of(), [1, 24, ['图标']]);
});

test('24 张都没画过：一轮轮问到全有，每一轮至少一张；时间一到剩下的说还没轮到，不当成没有', async (t) => {
  let time = 0;
  const desk = fakeDesk({ during: () => (time += 700) });
  const files = Object.fromEntries(Array.from({ length: 24 }, (_, n) => [`p${n}.png`]));
  const { home, workspace } = await start(t, { desk, now: () => time, files });
  const paths = Object.keys(files), checkout = await realpath(workspace);
  const first = await home.thumbs(checkout, { paths });
  assert.deepEqual([first.thumbs.filter(Boolean).length, first.later], [3, Array.from({ length: 21 }, (_, n) => n + 3)]);
  const { got, rounds } = await untilAll((some) => home.thumbs(checkout, { paths: some }), paths.slice(3));
  assert.deepEqual([rounds.length, got.size], [7, 21]);
  for (const path of paths.slice(3)) assert.equal(drawnFrom(got.get(path)), await shaAt(workspace, path), path);
  assert.equal(desk.asked.length, 24, '画过的不再画');
  assert.deepEqual([...new Set(desk.asked.map((one) => one.max))], [480]);
});

test('时间一上来就过了也做完头一张', async (t) => {
  let time = 0;
  const { home, workspace } = await start(t, { now: () => (time += 10_000), files: { 'a.png': undefined, 'b.png': undefined } });
  const answer = await home.thumbs(await realpath(workspace), { paths: ['a.png', 'b.png'] });
  assert.deepEqual([Boolean(answer.thumbs[0]), answer.thumbs[1], answer.later], [true, null, [1]]);
});

test('画不了的是 null，不挡别的；坏的、太大的记着不再试，这会儿没做成的说没做成，下回再试', async (t) => {
  const trouble = { 'big.png': Object.assign(new Error('装不下'), { code: 'too_large' }), 'busy.png': Object.assign(new Error('忙着'), { code: 'unavailable' }) };
  const bytes = { 'big.png': picture(4, 4, { seed: 1 }), 'busy.png': picture(4, 4, { seed: 2 }), 'bad.png': Buffer.from('不是图'), 'ok.png': picture(4, 4, { seed: 3 }) };
  const names = new Map(Object.entries(bytes).map(([name, value]) => [sha(value), name]));
  const desk = fakeDesk({ during: ({ bytes: read }) => {
    const error = trouble[names.get(sha(read))];
    if (error) throw error;
  } });
  const { ask, workspace } = await start(t, { desk, files: bytes });
  const paths = Object.keys(bytes);
  for (let round = 0; round < 2; round += 1) {
    const answer = await ask('/thumbs', { paths });
    assert.deepEqual([answer.thumbs.map(drawnFrom), answer.later, answer.failed], [[null, null, null, await shaAt(workspace, 'ok.png')], undefined, [1]], `第 ${round + 1} 次`);
  }
  // 太大的那一份卡面自己在轻重两条队上各试一回（两次），下一次请求不再问。
  assert.deepEqual(desk.asked.map((one) => names.get(one.sha)), ['big.png', 'big.png', 'busy.png', 'ok.png', 'busy.png']);
});

test('三种回答分得开：没有的（坏的、不在了的）、没轮到的、没做成的；好了以后再要就有', async (t) => {
  let time = 0, broken = true;
  const desk = fakeDesk({ during: () => {
    time += 700;
    if (broken) throw Object.assign(new Error('算图没回来'), { code: 'unavailable' });
  } });
  const { home, workspace, put } = await start(t, { desk, now: () => time, files: { 'a.png': undefined, 'b.png': undefined, 'c.png': undefined, 'd.png': undefined } });
  await put('坏的.board.json', '{');
  await put('不是字.board.json', Buffer.from([0x22, 0xff, 0xfe, 0x22]));
  await put('锁着.board.json', board('锁着'));
  await chmod(join(workspace, '锁着.board.json'), 0);
  const checkout = await realpath(workspace), paths = ['坏的.board.json', '不是字.board.json', '没了.board.json', '没了.png', '锁着.board.json', 'a.png', 'b.png', 'c.png', 'd.png'];
  const first = await home.thumbs(checkout, { paths });
  assert.deepEqual([first.thumbs, first.failed, first.later], [paths.map(() => null), [4, 5, 6, 7], [8]]);
  broken = false;
  await chmod(join(workspace, '锁着.board.json'), 0o644);
  const again = await home.thumbs(checkout, { paths: paths.slice(4) });
  assert.deepEqual([again.thumbs[0], again.failed, again.later], [{ blank: true }, undefined, [4]]);
  for (const [at, path] of ['a.png', 'b.png', 'c.png'].entries()) assert.equal(drawnFrom(again.thumbs[at + 1]), await shaAt(workspace, path), path);
});

test('一次回答里的小图合起来不超过 1 MiB，放不下的下一轮给', async (t) => {
  const desk = fakeDesk({ size: 300_000 });
  const files = Object.fromEntries(Array.from({ length: 9 }, (_, n) => [`p${n}.png`]));
  const { ask } = await start(t, { desk, files });
  const { got, rounds } = await untilAll(async (some) => {
    const answer = await ask('/thumbs', { paths: some });
    const size = answer.thumbs.reduce((sum, one) => sum + (one?.picture?.length ?? 0), 0);
    assert.ok(size <= 1024 * 1024, `${size}`);
    return answer;
  }, Object.keys(files));
  assert.deepEqual([rounds, got.size], [[2, 2, 2, 2, 1], 9]);
});

test('页面不要了：信号一路到算图那头，后面的不画，也不记成「没有」', async (t) => {
  const gone = new AbortController();
  const desk = fakeDesk({ during: ({ n }) => n === 1 && gone.abort() });
  const files = { 'a.png': undefined, 'b.png': undefined, 'c.png': undefined };
  const { ask } = await start(t, { desk, files });
  const answer = await ask('/thumbs', { paths: Object.keys(files) }, { signal: gone.signal });
  assert.deepEqual([answer.thumbs, answer.later], [[null, null, null], [0, 1, 2]]);
  assert.deepEqual([desk.asked.length, desk.asked[0].signal.aborted], [1, true]);
  const again = await ask('/thumbs', { paths: Object.keys(files) });
  assert.deepEqual([again.thumbs.filter(Boolean).length, again.later], [3, undefined]);
});

test('读的是核过的那一个：核完到画之间换成了链接、换成了别的文件，都不给；链接本身、命名管道也不给', async (t) => {
  const outside = join(await tempDir('home-pictures-out-'), '外面.png');
  await writeFile(outside, picture(8, 8, { seed: 99 }));
  let swap = async () => {};
  const adapt = (format) => ({ ...format, face: async (asked) => (await swap(asked.real), format.face(asked)) });
  const { ask, workspace, put } = await start(t, { adapt, files: { 'link.png': undefined, 'other.png': undefined, 'ok.png': undefined } });
  await symlink(outside, join(workspace, '出去.png'));
  await promisify(execFile)('mkfifo', [join(workspace, '管道.png')]);
  swap = async (real) => {
    if (real.endsWith('link.png')) {
      await rm(real);
      await symlink(outside, real);
    } else if (real.endsWith('other.png')) {
      await writeFile(`${real}.next`, picture(8, 8, { seed: 98 }));
      await rename(`${real}.next`, real);
    }
  };
  const answer = await ask('/thumbs', { paths: ['link.png', 'other.png', 'ok.png', '出去.png', '管道.png'] });
  assert.deepEqual([answer.thumbs.map(drawnFrom), answer.failed], [[null, null, await shaAt(workspace, 'ok.png'), null, null], [0, 1]], '画到一半换掉的是没赶上，不是没有');
  // 换定了以后：链接就是没有，别的那一份按它现在的样子画。
  swap = async () => {};
  const settled = await ask('/thumbs', { paths: ['link.png'] });
  assert.deepEqual([settled.thumbs, settled.failed], [[null], undefined]);
  assert.equal(drawnFrom((await ask('/thumbs', { paths: ['other.png'] })).thumbs[0]), await shaAt(workspace, 'other.png'));
  await put('ok.png', picture(8, 8, { seed: 97 }), T0 + DAY);
  assert.equal(drawnFrom((await ask('/thumbs', { paths: ['ok.png'] })).thumbs[0]), await shaAt(workspace, 'ok.png'), '改过的重画');
});

test('白板的小图也一样：时间到了没轮到的说还没轮到', async (t) => {
  let time = 0;
  const { home, workspace, put } = await start(t, { now: () => (time += 2000) });
  for (const name of ['一', '二', '三']) await put(`${name}.board.json`, board(name));
  const checkout = await realpath(workspace), paths = ['一.board.json', '二.board.json', '三.board.json'];
  const first = await home.thumbs(checkout, { paths });
  assert.deepEqual([first.thumbs, first.later], [[{ blank: true }, null, null], [1, 2]]);
  const { got } = await untilAll((some) => home.thumbs(checkout, { paths: some }), paths);
  assert.deepEqual([...got.values()], [{ blank: true }, { blank: true }, { blank: true }]);
});

test('真的算图进程：回答里是长边 480 的 WebP', async (t) => {
  const state = await tempDir('home-pictures-state-'), workspace = await tempDir('home-pictures-ws-');
  const mock = mockCoda({ state, threads: { s1: workspaceOf(workspace) } });
  const desk = deskFor(mock.host);
  const unregister = registerFormat(imageFormatOn(desk, { made: sharedMade(state) }));
  t.after(async () => {
    await desk.close();
    unregister();
  });
  await writeFile(join(workspace, '图.png'), picture(1600, 1200));
  const handler = boardsHandler(mock.host, SAMPLE, state);
  const answer = await (await request(handler, 'POST', '/thumbs', { session: 's1', paths: ['图.png'] })).json();
  assert.match(answer.thumbs[0].picture, /^data:image\/webp;base64,/);
  const { kind, w, h } = headOf(Buffer.from(answer.thumbs[0].picture.split(',')[1], 'base64'));
  assert.deepEqual([kind, w, h], ['webp', 480, 360]);
  assert.deepEqual(await readdir(join(state, 'files')).catch(() => []), [], '只列不登记');
});

test('搜索时读标题的名额只算有标题的：前面排着 5000 张更新的图片，旧文档照样按标题搜得到', async (t) => {
  const { workspace, state, put } = await start(t, { files: {} });
  await put('a.md', '# 季度复盘\n');
  const info = await stat(join(workspace, 'a.md'));
  const pictures = Array.from({ length: 5000 }, (_, at) => ({ path: `p${at}.png`, at: T0 + DAY, mtime: T0 + DAY, size: 1 }));
  const list = async () => ({ files: [...pictures, { path: 'a.md', at: T0, mtime: info.mtimeMs, size: info.size }] });
  const { files } = await createHome({ state, list }).files(workspace, { query: '复盘' });
  assert.deepEqual(files.map(({ path, title }) => [path, title]), [['a.md', '季度复盘']]);
});
