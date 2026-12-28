import assert from 'node:assert/strict';
import { mkdir, readFile, readdir, rename, stat, symlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';
import { recentFiles } from '../plugin/lib/boards.mjs';
import { createBuffer } from '../plugin/lib/buffer.mjs';
import { createComments } from '../plugin/lib/comments.mjs';
import { createFaces } from '../plugin/lib/faces.mjs';
import { fileIdOf, sha256 } from '../plugin/lib/files.mjs';
import { readHistory } from '../plugin/lib/history.mjs';
import { htmlFormat } from '../plugin/lib/formats/html.mjs';
import { markdownFormat } from '../plugin/lib/formats/markdown.mjs';
import { allFormats } from '../plugin/lib/formats/index.mjs';
import { withBoot, wholeKey } from '../plugin/lib/oa/board-core.mjs';
import { filesHandler } from '../plugin/lib/service.mjs';
import { formatFor as viewFormatFor } from '../plugin/view/host/formats/index.mjs';
import { withImages } from './support/image-listed.mjs';
import { request, setup, tempDir } from './support/mock-coda.mjs';

const defaults = { session: 's1', view: 'v-one', width: 256, height: 192, dark: false };
const CHANGED = { go: false, changed: true };
const GONE = { error: { code: 'not_found', message: '没有这张卡面' } };
const HTML = '<!doctype html><p>第一份<script>1</script>';

async function fixture(t, options = {}) {
  const env = await setup();
  const { workspace, state, mock: { host } } = env;
  const buffer = createBuffer({ host, state, writeDelayMs: 60_000 });
  t.after(() => buffer.close());
  const { id: file } = await buffer.open({ session: 's1', path: 'board.board.json' });
  const comments = createComments({ host, state, buffer });
  function module() {
    const faces = createFaces({ host, state, buffer, ...options });
    t.after(() => faces.close());
    const handler = filesHandler(buffer, comments, state, { faces });
    const base = `/files/${file}`;
    const call = (method, path, body, signal) => request(handler, method, path, body, { signal });
    const ask = async (path, extra) => (await call('POST', base + '/face', { ...defaults, path, ...extra })).json();
    const url = (ticket, name = 'index.html') => `${base}/faces/${ticket}/${name}`;
    let turn = 0;
    const start = async ({ ticket: face, key }, extra) => (await call('POST', '/frames/start', { file, face, key, run: 'facerunn', turn: ++turn, watching: [], ...extra })).json();
    return { faces, call, ask, url, start, base };
  }
  const put = (name, text) => writeFile(join(workspace, name), text);
  return { ...env, buffer, file, module, put, ...module() };
}

async function traces({ state, workspace }, name, format) {
  const id = fileIdOf(workspace, name);
  const log = await readHistory(state, id, format);
  return {
    files: (await readdir(state, { recursive: true })).filter((path) => path !== 'cards.json').sort(),
    mtime: (await stat(join(workspace, name), { bigint: true })).mtimeNs,
    recent: await recentFiles(state, workspace),
    history: [log.head, log.versions, log.snapshots],
  };
}

test('连看 20 次、起跑、收掉，文件和登记历史毫无变化；已交到模块的文字先于写盘可见', async (t) => {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'] });
  const f = await fixture(t);
  await f.put('run.html', HTML);
  const before = await traces(f, 'run.html', htmlFormat);
  let face;
  for (let n = 0; n < 20; n++) {
    face = await f.ask('run.html');
    assert.equal(face.kind, 'drawn');
    assert.deepEqual(face.data, { html: HTML });
  }
  assert.deepEqual(await traces(f, 'run.html', htmlFormat), before);
  await assert.rejects(stat(join(f.state, 'cards.json')), { code: 'ENOENT' });
  assert.equal(face.run.key, wholeKey(fileIdOf(f.workspace, 'run.html'), HTML));
  assert.deepEqual(await f.start(face.run), { go: true, path: f.url(face.run.ticket).slice(1) });
  assert.equal(await (await f.call('GET', f.url(face.run.ticket))).text(), withBoot(HTML));
  const hold = await f.call('GET', '/frames/hold/facerunn');
  t.mock.timers.tick(1999);
  await hold.body.cancel();
  const watch = await f.call('POST', '/frames/watch', { run: 'facerunn', turn: 2, watching: [] });
  assert.equal(watch.status, 200);
  const cards = JSON.parse(await readFile(join(f.state, 'cards.json'), 'utf8'));
  assert.deepEqual([cards.runs, cards.stuck], [{}, {}]);
  assert.deepEqual(await traces(f, 'run.html', htmlFormat), before);

  await f.put('draft.md', '# 原来\n');
  const { id } = await f.buffer.open({ session: 's1', path: 'draft.md', only: markdownFormat });
  const stale = [];
  f.faces.connect(f.file, 'v-one', (event) => stale.push(event));
  await f.ask('draft.md');
  const edited = await f.buffer.write(id, [{ op: 'set', path: 'text/body', data: { text: '# 刚交的\n' } }], { actor: 'person', session: 's1' });
  assert.ok(edited.version > 0);
  assert.deepEqual(stale, [{ type: 'face', paths: ['draft.md'] }]);
  assert.equal(await readFile(join(f.workspace, 'draft.md'), 'utf8'), '# 原来\n');
  assert.deepEqual((await f.ask('draft.md')).data, { text: '# 刚交的\n' });
});

test('票随 view，重连交叠、两个窗口、未连接、重启和失效均各算各的', async (t) => {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'] });
  const f = await fixture(t);
  await f.put('run.html', HTML);
  const first = (await f.ask('run.html')).run;
  const two = (await f.ask('run.html', { view: 'v-two' })).run;
  const never = (await f.ask('run.html', { view: 'v-never' })).run;
  assert.notEqual(two.ticket, first.ticket);
  const close1 = f.faces.connect(f.file, 'v-one', () => {});
  const overlap = f.faces.connect(f.file, 'v-one', () => {});
  const close2 = f.faces.connect(f.file, 'v-two', () => {});
  close1();
  t.mock.timers.tick(59_000);
  assert.equal((await f.ask('run.html')).run.ticket, first.ticket);
  overlap();
  t.mock.timers.tick(59_000);
  const reconnect = f.faces.connect(f.file, 'v-one', () => {});
  assert.deepEqual((await f.ask('run.html')).run, first);
  assert.deepEqual(await (await f.call('GET', f.url(never.ticket))).json(), GONE);
  reconnect();
  t.mock.timers.tick(60_000);
  assert.deepEqual(await f.start(first), CHANGED);
  assert.equal((await f.call('GET', f.url(two.ticket))).status, 200);
  close2();
  const restarted = f.module();
  assert.deepEqual(await (await restarted.call('GET', f.url(two.ticket))).json(), GONE);
  assert.notEqual((await restarted.ask('run.html', { view: 'v-two' })).run.ticket, two.ticket);
});

test('旧内容起跑不记账，框来取也不给，只告诉这一个 view', async (t) => {
  const f = await fixture(t);
  await f.put('run.html', HTML);
  const run = (await f.ask('run.html')).run;
  const stale = [], other = [];
  f.faces.connect(f.file, 'v-one', (event) => stale.push(event));
  f.faces.connect(f.file, 'v-two', (event) => other.push(event));
  await f.put('run.html', HTML + '改过');
  assert.deepEqual(await f.start(run), CHANGED);
  await assert.rejects(stat(join(f.state, 'cards.json')), { code: 'ENOENT' });
  assert.deepEqual(await (await f.call('GET', f.url(run.ticket))).json(), GONE);
  assert.deepEqual(stale, [{ type: 'face', paths: ['run.html'] }]);
  assert.deepEqual(other, []);
});

test('像素占位：变档换 rev，同档 same 带原票，64 张以后丢最久没用的', async (t) => {
  const content = sha256('像素');
  const image = { name: 'image', extensions: ['.fake'], face: async ({ width, height }) => ({ made: 'sample.png', content, width, height }) };
  const f = await fixture(t, { formats: [...allFormats(), image] });
  await f.put('cat.fake', '像素');
  const before = await traces(f, 'cat.fake', image);
  const small = await f.ask('cat.fake');
  assert.match(small.ticket, /^[\w-]{32}$/);
  assert.deepEqual(small, { kind: 'pixels', rev: content + '-256', format: 'image', name: 'cat.fake', cut: false, ticket: small.ticket, width: 256, height: 192 });
  const large = await f.ask('cat.fake', { width: 1024, height: 768, have: small.rev });
  assert.equal(large.kind, 'pixels');
  assert.equal(large.rev, content + '-1024');
  assert.notEqual(large.ticket, small.ticket);
  assert.deepEqual(await f.ask('cat.fake', { width: 1024, height: 768, have: large.rev }), { kind: 'same', rev: large.rev, ticket: large.ticket });
  assert.deepEqual(await f.start({ ticket: small.ticket, key: 'unused' }), CHANGED);
  assert.deepEqual(await traces(f, 'cat.fake', image), before);
  for (let n = 0; n < 63; n++) {
    const path = `cat-${n}.fake`;
    await f.put(path, '像素');
    assert.equal((await f.ask(path)).kind, 'pixels');
  }
  assert.equal((await f.ask('cat.fake', { width: 1024, height: 768 })).ticket, large.ticket);
  assert.notEqual((await f.ask('cat.fake')).ticket, small.ticket);
});

test('三种卡面、链接边界、旁边的文件与旧网页各自核对', async (t) => {
  const f = await fixture(t);
  const dir = await tempDir();
  await writeFile(join(dir, 'away.md'), '不可读');
  await mkdir(join(f.workspace, 'sub'));
  await f.put('sub/run.html', HTML);
  await f.put('sub/a.css', 'p{}');
  await f.put('doc.md', '---\na: b\n---\n# 时间\n原来\n# 时间\n第二处\n## 细节\n细节\n# 下一节\n');
  await symlink('doc.md', join(f.workspace, 'link.md'));
  await symlink(join(dir, 'away.md'), join(f.workspace, 'away.md'));
  assert.deepEqual((await f.ask('link.md', { at: '%E6%97%B6%E9%97%B4-1' })).data, { text: '# 时间\n第二处\n## 细节\n细节\n' });
  assert.equal((await f.ask('away.md')).problem.code, 'outside_workspace');
  assert.equal((await f.ask('board.board.json')).kind, 'drawn');
  const { run } = await f.ask('sub/run.html');
  await f.put('sub/run.html', HTML + '改过');
  assert.equal(await (await f.call('GET', f.url(run.ticket, 'a.css'))).text(), 'p{}');
  await rename(join(f.workspace, 'sub'), join(f.workspace, 'moved'));
  await symlink('moved', join(f.workspace, 'sub'));
  assert.deepEqual(await (await f.call('GET', f.url(run.ticket, 'a.css'))).json(), GONE);
});

test('事件流只给各自要过的原路径；缺文件出现；核对未完不再开一轮，全断停表', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const f = await fixture(t);
  const workspace = f.mock.host.workspace;
  let lookups = 0;
  let gate;
  f.mock.host.workspace = async (session) => {
    lookups++;
    if (gate) {
      gate.arrived.resolve();
      await gate.release.promise;
    }
    return workspace(session);
  };
  const open = async (view) => {
    const response = await f.call('GET', f.base + '/events?view=' + view);
    assert.equal(response.status, 200);
    return response.body.getReader();
  };
  const one = await open('v-one'), overlap = await open('v-one'), two = await open('v-two');
  assert.equal((await f.ask('new.md')).problem.code, 'not_found');
  assert.equal((await f.ask('new.md', { view: 'v-two' })).problem.code, 'not_found');
  await one.cancel();
  await f.put('new.md', '出现了\n');
  const event = { type: 'face', paths: ['new.md'] };
  async function nextFace(reader) {
    for (;;) {
      const { done, value } = await reader.read();
      assert.equal(done, false);
      const item = JSON.parse(Buffer.from(value).toString());
      if (item.type === 'face') return item;
    }
  }
  const before = lookups;
  gate = { arrived: Promise.withResolvers(), release: Promise.withResolvers() };
  t.mock.timers.tick(10_000);
  await gate.arrived.promise;
  t.mock.timers.tick(30_000);
  assert.equal(lookups, before + 1);
  gate.release.resolve();
  assert.deepEqual(await nextFace(overlap), event);
  assert.deepEqual(await nextFace(two), event);
  await overlap.cancel();
  await two.cancel();
  t.mock.timers.tick(40_000);
  assert.equal(lookups, before + 1);
});

test('读到一半换了文件夹就不给，重新核对后可以复用同一份画面', async (t) => {
  const arrived = Promise.withResolvers(), release = Promise.withResolvers();
  let draws = 0;
  const face = async (ask) => {
    draws++;
    arrived.resolve();
    await release.promise;
    return markdownFormat.face(ask);
  };
  const f = await fixture(t, { formats: allFormats().map((format) => format === markdownFormat ? { ...format, face } : format) });
  await mkdir(join(f.workspace, 'sub'));
  await f.put('sub/doc.md', '原来\n');
  const old = f.ask('sub/doc.md');
  await arrived.promise;
  await rename(join(f.workspace, 'sub'), join(f.workspace, 'moved'));
  await symlink('moved', join(f.workspace, 'sub'));
  release.resolve();
  assert.equal((await old).problem.code, 'read_failed');
  assert.deepEqual((await f.ask('sub/doc.md')).data, { text: '原来\n' });
  assert.equal(draws, 1, '同一内容只算一次画面');
  f.faces.close();
  const closed = await f.call('POST', f.base + '/face', { ...defaults, path: 'sub/doc.md' });
  assert.equal(closed.status, 503);
  assert.equal((await closed.json()).error.code, 'unavailable');
});

test('上传目录的绝对路径只认这块板的根，根最上层的网页不给旁边的文件', async (t) => {
  const f = await fixture(t);
  const uploads = await tempDir();
  f.mock.threads.s1.uploadsPath = uploads;
  const path = join(uploads, 'run.html');
  await writeFile(path, HTML);
  await writeFile(join(uploads, 'a.css'), 'p{}');
  const board = join(uploads, 'uploaded.board.json');
  await writeFile(board, await readFile(join(f.workspace, 'board.board.json')));
  const { id } = await f.buffer.open({ session: 's1', path: board });
  assert.equal((await f.ask(path)).problem.code, 'outside_workspace');
  const response = await f.call('POST', `/files/${id}/face`, { ...defaults, path });
  const { run } = await response.json();
  assert.ok(run.ticket);
  const base = `/files/${id}/faces/${run.ticket}`;
  assert.equal((await f.call('GET', base + '/index.html')).status, 200);
  assert.deepEqual(await (await f.call('GET', base + '/a.css')).json(), GONE);
  const bad = await f.call('POST', `/files/${id}/face`, { ...defaults, path, from: id });
  assert.equal(bad.status, 400);
  f.mock.threads.s1.path = uploads;
  delete f.mock.threads.s1.uploadsPath;
  assert.deepEqual(await (await f.call('GET', base + '/index.html')).json(), GONE);
  const relative = await f.call('POST', `/files/${id}/face`, { ...defaults, path: 'run.html' });
  assert.equal(relative.status, 400);
});

test('图片打得开，卡面还没有：小卡不列「看里面」，写成大卡的照实说一句，不登记、不动文件', async (t) => {
  t.after(withImages());
  const f = await fixture(t);
  const image = allFormats().find(({ name }) => name === 'image');
  await f.put('照片.jpg', '不会去读它');
  const before = await traces(f, '照片.jpg', image);
  assert.deepEqual(await f.ask('照片.jpg'), { kind: 'none', problem: { code: 'not_board', message: '看不到这种文件的里面：照片.jpg' } });
  assert.deepEqual(await traces(f, '照片.jpg', image), before);
  assert.equal(viewFormatFor('照片.jpg').name, 'image');
  for (const [path, inside] of [['照片.jpg', false], ['说明.md', true], ['a.html', true], ['a.board.json', true]]) assert.equal(viewFormatFor(path).face === true, inside, path);
});
