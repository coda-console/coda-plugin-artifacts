// 会话换了工作目录、页面还开着：名单里那一份还在原来的目录，新目录里有同名的一份。照名字打开会开成另一份，接着写的就进了那一份。
// 所以页面把编号一起交来，模块在登记之前比（files.mjs 的 locateFile）。
import assert from 'node:assert/strict';
import { chmod, mkdir, readdir, readFile, rename, rm, symlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';
import { boardsHandler } from '../plugin/lib/boards.mjs';
import { createBuffer } from '../plugin/lib/buffer.mjs';
import { filesHandler } from '../plugin/lib/service.mjs';
import { bindContexts, chooseFile, keepsListed } from '../plugin/view/host/entry.mjs';
import { createOpened } from '../plugin/view/host/opened.mjs';
import { pageOrder, switcher } from '../plugin/view/host/reload.mjs';
import { createScreen } from '../plugin/view/host/screen.mjs';
import { createTrail } from '../plugin/view/host/trail.mjs';
import { failRead } from './support/faults.mjs';
import { mockCoda, request, SAMPLE, tempDir, workspaceOf } from './support/mock-coda.mjs';

const ELSEWHERE = '它在会话原来的目录里，现在打不开';

async function setup(t) {
  const [one, two, state] = [await tempDir('one-'), await tempDir('two-'), await tempDir('state-')];
  for (const [dir, what] of [[one, '原目录'], [two, '新目录']]) for (const name of ['甲.md', '乙.md']) await writeFile(join(dir, name), `${what}的${name}`);
  await writeFile(join(one, '只有原来有.md'), '原目录');
  const { host, threads } = mockCoda({ state, threads: { s1: workspaceOf(one) } });
  const buffer = createBuffer({ host, state });
  t.after(() => buffer.close());
  const files = filesHandler(buffer, null, state);
  const boards = boardsHandler(host, SAMPLE, state);
  const post = async (route, body) => {
    const [, service, path] = /^(files|boards)(\/.*)$/.exec(route);
    const answer = await (await request(service === 'files' ? files : boards, 'POST', path, body)).json();
    if (answer.error) throw Object.assign(new Error(answer.error.message), { code: answer.error.code });
    return answer;
  };
  const open = (path, id) => post('files/open', { session: 's1', path, format: 'markdown', ...(id ? { id } : {}) });
  const list = (dir) => readdir(join(state, dir)).then((names) => names.sort(), () => []);
  return { one, two, state, threads, post, open, list, move: () => { threads.s1 = workspaceOf(two); } };
}

test('/open 带着编号：不是那一份的不开、不登记、不动「上次打开」；不带的照旧', async (t) => {
  const it = await setup(t);
  const { id } = await it.open('甲.md');
  await it.post('boards/remember', { session: 's1', id });
  assert.equal((await it.open('甲.md', id)).id, id);
  await assert.rejects(it.open('乙.md', id), { code: 'elsewhere' }, '名字和编号对不上');
  const before = [await it.list('files'), await Promise.all((await it.list('last')).map((name) => readFile(join(it.state, 'last', name), 'utf8')))];
  it.move();
  await assert.rejects(it.open('甲.md', id), { code: 'elsewhere', message: ELSEWHERE });
  assert.deepEqual([await it.list('files'), await Promise.all((await it.list('last')).map((name) => readFile(join(it.state, 'last', name), 'utf8')))], before);
  assert.deepEqual((await it.post('boards/recent', { session: 's1' })).files, []);
  assert.notEqual((await it.open('甲.md')).id, id, '从聊天里点的没有编号，开的是新目录里的');
});

test('/open 带着编号：新目录里没有同名的也说在原来的目录里；还在这个目录、文件没了的照旧说不存在；换成链接指到别处的不开', async (t) => {
  const it = await setup(t);
  const [only, gone, linked] = [await it.open('只有原来有.md'), await it.open('甲.md'), await it.open('乙.md')];
  await rm(join(it.one, '甲.md'));
  await assert.rejects(it.open('甲.md', gone.id), { code: 'not_found' });
  await rm(join(it.one, '乙.md'));
  await symlink(join(it.one, '只有原来有.md'), join(it.one, '乙.md'));
  await assert.rejects(it.open('乙.md', linked.id), { code: 'elsewhere' });
  it.move();
  await assert.rejects(it.open('只有原来有.md', only.id), { code: 'elsewhere' });
  await assert.rejects(it.open('甲.md', 'f'.repeat(24)), { code: 'elsewhere' }, '没登记过的编号也对不上');
});

test('一时进不去那个文件夹，不说成文件不存在：打开时留在名单里；真没了照旧说没了', async (t) => {
  const it = await setup(t);
  const dir = join(it.one, '资料');
  const path = '资料/里面/丙.md';
  await mkdir(join(dir, '里面'), { recursive: true });
  await writeFile(join(it.one, path), '丙');
  const { id } = await it.open(path);
  const listed = async () => (await it.post('boards/recent', { session: 's1', opened: [id] })).opened;
  const code = () => it.open(path, id).then(() => 'opened', (error) => error.code);
  t.after(() => chmod(dir, 0o700).catch(() => {}));
  await chmod(dir, 0);
  assert.deepEqual([await code(), keepsListed('unavailable'), await listed()], ['unavailable', true, []]);
  await chmod(dir, 0o700);
  assert.deepEqual([await code(), (await listed()).map((one) => one.path)], ['opened', [path]]);
  await rename(dir, join(it.one, '挪走了'));
  assert.deepEqual([await code(), keepsListed('not_found'), await listed()], ['not_found', false, []]);
});

test('换过去、退回来、点链接退回：编号一路跟到打开', async (t) => {
  const entry = { querySelector: () => ({}) };
  globalThis.document = { getElementById: () => entry, createElement() { assert.fail('意外退回首页'); } };
  t.after(() => { delete globalThis.document; });
  const asked = [];
  let view;
  bindContexts({ session: 's1', args: { path: '甲.md' }, opening: 1 }, (now) => {
    view = now;
    view.ready = chooseFile({
      session: view.session, path: view.path, id: view.id, switched: view.switched, fallback: view.fallback, signal: view.signal,
      open: async (path, id) => {
        asked.push([path, id]);
        if (path === '乙.md') throw new Error('断了');
        return path;
      },
    });
  });
  await view.ready;
  const checks = [];
  const control = switcher({ ask() {}, unsaved: () => null, check: async (path, signal, id) => { checks.push([path, id]); }, go: (target) => view.go({ ...target, fallback: { path: '甲.md', id: 'a' } }), setTimer: () => 0, clearTimer() {} });
  control.to({ path: '乙.md', id: 'b' });
  await new Promise((done) => setImmediate(done));
  await view.ready;
  assert.deepEqual([checks, asked], [[['乙.md', 'b']], [['甲.md', undefined], ['乙.md', 'b'], ['甲.md', 'a']]]);

  const trail = createTrail();
  trail.arrived('乙.md', { kind: 'follow', from: { path: '甲.md', id: 'a', name: '甲' } }, '乙.md');
  assert.deepEqual(trail.back(), { path: '甲.md', id: 'a', via: { kind: 'back', length: 0 } });
});

test('切会话再切回来，上次那一份在原来的目录里：带着编号去开，打不开也留在名单里', async (t) => {
  globalThis.document = { getElementById: () => ({ querySelector: () => ({}) }) };
  t.after(() => { delete globalThis.document; });
  const calls = [];
  await chooseFile({ session: 's1', last: '甲.md', lastId: 'a', open: async (path, id) => (calls.push([path, id]), path) });
  assert.deepEqual(calls, [['甲.md', 'a']]);
  assert.deepEqual(['elsewhere', 'unavailable', 'internal', 'not_found', 'bad_file'].map(keepsListed), [true, true, true, false, false]);
});

test('首页：在原来目录里的那一份还列在开着的几份里，但不占着名字，新目录里同名的照样找得到', async (t) => {
  const it = await setup(t);
  const screen = createScreen({ on: 'mac', order: pageOrder(), ask: it.post });
  const opened = createOpened({ screen, ask: it.post });
  const where = { session: 's1', opening: 1, asked: '甲.md' };
  await screen.enter(where);
  for (const name of ['甲.md', '乙.md']) screen.front(where, { id: (await it.open(name)).id, name });
  await screen.settled('s1');
  const recent = async () => {
    const ids = opened.ids('s1');
    opened.named('s1', (await it.post('boards/recent', { session: 's1', opened: ids })).opened, ids);
  };
  await recent();
  assert.deepEqual([opened.rows('s1').map((one) => one.path), opened.taken('s1')], [['甲.md', '乙.md'], ['甲.md', '乙.md']]);
  it.move();
  await recent();
  assert.deepEqual([opened.rows('s1').map((one) => one.path), opened.taken('s1')], [['甲.md', '乙.md'], []]);
});

test('首页：在原来目录里的那一份登记一时读不出，也不占着名字；它还列在开着的几份里', async (t) => {
  const it = await setup(t);
  const screen = createScreen({ on: 'mac', order: pageOrder(), ask: it.post });
  const opened = createOpened({ screen, ask: it.post });
  const where = { session: 's1', opening: 1, asked: '甲.md' };
  await screen.enter(where);
  const { id } = await it.open('甲.md');
  screen.front(where, { id, name: '甲.md' });
  await screen.settled('s1');
  it.move();
  const undo = failRead(join(it.state, 'files', id, 'meta.json'));
  t.after(undo);
  opened.named('s1', (await it.post('boards/recent', { session: 's1', opened: [id] })).opened, [id]);
  assert.deepEqual([opened.rows('s1').map((one) => one.path), opened.taken('s1')], [['甲.md'], []], '搜索里要看得见新目录的那一份');
});
