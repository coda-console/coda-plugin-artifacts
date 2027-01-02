// 视图入口和外壳的 boards 服务：新建示例白板、按会话记住上次打开的白板、列出能发批注的会话；
// 以及入口的按路径打开（输入的整理，和交给 /open 后的核对）。
import assert from 'node:assert/strict';
import { copyFile, mkdir, readdir, readFile, rm, symlink, utimes, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { boardsHandler } from '../plugin/lib/boards.mjs';
import { createBuffer } from '../plugin/lib/buffer.mjs';
import { registerFile, sha256 } from '../plugin/lib/files.mjs';
import { filesHandler } from '../plugin/lib/service.mjs';
import { boardName } from '../plugin/view/host/formats/board.mjs';
import { pathOfInput, problemOfPath } from '../plugin/view/host/entry.mjs';
import { mockCoda, request, SAMPLE, tempDir, workspaceOf } from './support/mock-coda.mjs';

async function start(options = {}) {
  const workspace = await tempDir('coda-artifacts-ws-');
  const state = await tempDir('coda-artifacts-state-');
  const mock = mockCoda({ state, threads: { s1: workspaceOf(workspace) }, ...options });
  return { workspace, state, mock, handler: boardsHandler(mock.host, SAMPLE, state) };
}
const post = async (handler, path, body) => {
  const response = await request(handler, 'POST', path, body);
  return { status: response.status, body: await response.json() };
};

// 在会话的工作目录里放一份白板文件并登记（和视图 /open 一样），回答文件编号。
async function open(env, session, path) {
  const file = join(env.mock.threads[session].path, path);
  await mkdir(dirname(file), { recursive: true });
  await writeFile(file, '{}');
  return (await registerFile(env.mock.host, env.state, { session, path })).id;
}

test('新建示例白板：在工作目录下写 sample.board.json（示例原样），已有的不覆盖', async () => {
  const { workspace, handler } = await start();
  const response = await request(handler, 'POST', '/sample', { session: 's1' });
  assert.deepEqual(await response.json(), { path: 'sample.board.json' });
  const file = join(workspace, 'sample.board.json');
  assert.equal(await readFile(file, 'utf8'), await readFile(SAMPLE, 'utf8'));
  await writeFile(file, '{"mine":true}');
  assert.deepEqual(await (await request(handler, 'POST', '/sample', { session: 's1' })).json(), { path: 'sample.board.json' });
  assert.equal(await readFile(file, 'utf8'), '{"mine":true}');
});

test('缺会话、查不到会话、不认识的地址', async () => {
  const { handler } = await start();
  assert.equal((await request(handler, 'POST', '/files', {})).status, 400);
  const unknown = await request(handler, 'POST', '/sample', { session: 'nobody' });
  assert.equal(unknown.status, 503);
  assert.equal((await unknown.json()).error.code, 'unavailable');
  assert.equal((await request(handler, 'GET', '/files')).status, 404);
});

test('上次打开的白板：按会话记在状态目录里，各会话分开；清掉后没有；会话编号散列后作文件名', async () => {
  const env = await start();
  const { handler, state, workspace, mock } = env;
  mock.threads['s2/../x'] = workspaceOf(workspace);
  mock.threads.s3 = workspaceOf(workspace);
  const a = await open(env, 's1', 'docs/a.board.json');
  const b = await open(env, 's2/../x', 'b.board.json');
  assert.deepEqual((await post(handler, '/last', { session: 's1' })).body, { path: null });
  assert.deepEqual((await post(handler, '/remember', { session: 's1', id: a })).body, {});
  await post(handler, '/remember', { session: 's2/../x', id: b });
  assert.deepEqual((await post(handler, '/last', { session: 's1' })).body, { path: 'docs/a.board.json' });
  assert.deepEqual((await post(handler, '/last', { session: 's2/../x' })).body, { path: 'b.board.json' });
  assert.deepEqual((await post(handler, '/last', { session: 's3' })).body, { path: null });
  for (const name of await readdir(join(state, 'last'))) assert.match(name, /^[0-9a-f]{24}\.json$/);
  // 重启模块（新的处理函数，同一个状态目录）还记得。
  const again = boardsHandler(mockCoda({ state, threads: mock.threads }).host, SAMPLE, state);
  assert.deepEqual((await post(again, '/last', { session: 's1' })).body, { path: 'docs/a.board.json' });
  assert.deepEqual((await post(handler, '/forget', { session: 's1' })).body, {});
  assert.deepEqual((await post(handler, '/last', { session: 's1' })).body, { path: null });
  assert.deepEqual((await post(handler, '/last', { session: 's2/../x' })).body, { path: 'b.board.json' });
});

test('上次打开：/remember 没给文件编号、给的编号没登记过：报错，不写记录', async () => {
  const env = await start();
  const { handler, state } = env;
  const rejected = [{ session: 's1' }, { session: 's1', id: '' }, { session: 's1', path: 'a.board.json' }];
  for (const body of rejected) assert.equal((await post(handler, '/remember', body)).body.error.code, 'invalid');
  for (const id of ['0'.repeat(24), 'not-an-id']) {
    const response = await post(handler, '/remember', { session: 's1', id });
    assert.equal(response.status, 404);
    assert.equal(response.body.error.code, 'not_found');
  }
  assert.deepEqual(await readdir(join(state, 'last')).catch(() => []), []);
  assert.deepEqual((await post(handler, '/last', { session: 's1' })).body, { path: null });
});

test('上次打开：会话换了工作目录后当没有记录，换回来又有；没有工作目录的旧记录当没有', async () => {
  const env = await start();
  const { handler, state, workspace, mock } = env;
  const other = await tempDir('coda-artifacts-ws2-');
  await post(handler, '/remember', { session: 's1', id: await open(env, 's1', 'a.board.json') });
  const file = join(state, 'last', `${sha256('s1').slice(0, 24)}.json`);
  assert.equal(JSON.parse(await readFile(file, 'utf8')).checkout, workspace);
  mock.threads.s1 = workspaceOf(other);
  assert.deepEqual((await post(handler, '/last', { session: 's1' })).body, { path: null });
  mock.threads.s1 = workspaceOf(workspace);
  assert.deepEqual((await post(handler, '/last', { session: 's1' })).body, { path: 'a.board.json' });
  // 0.1.2 之前写下的记录没有 checkout：不论会话现在在哪个工作目录都当没有，视图回到选择页。
  await writeFile(file, JSON.stringify({ session: 's1', path: 'old.board.json', at: '2026-01-01T00:00:00.000Z' }) + '\n');
  assert.deepEqual((await post(handler, '/last', { session: 's1' })).body, { path: null });
  mock.threads.s1 = workspaceOf(other);
  assert.deepEqual((await post(handler, '/last', { session: 's1' })).body, { path: null });
});

// 让 s1 的第 `nth` 次工作目录查询停在测试控制的点上：回答 { release, reached }，reached 在查询到达那一刻落定。
function holdQuery(mock, nth = 1) {
  const query = mock.coda.query;
  let calls = 0;
  let release;
  let reach;
  const gate = new Promise((resolve) => (release = resolve));
  const reached = new Promise((resolve) => (reach = resolve));
  mock.coda.query = async (resource, ...rest) => {
    if (resource.id === 's1' && ++calls === nth) {
      reach();
      await gate;
    }
    return query(resource, ...rest);
  };
  return { release, reached, calls: () => calls };
}

// 发一个请求并等它到达模块：请求体读完就是到达的时刻，从那里到入队只有微任务，再等一轮 setImmediate 它就已经在队里。回答 { done }：回答。
async function sendArrived(handler, path, body) {
  const request = new Request(`http://service${path}`, { method: 'POST', body: JSON.stringify(body), headers: { 'content-type': 'application/json' } });
  let arrive;
  const arrived = new Promise((resolve) => (arrive = resolve));
  const readBody = request.json.bind(request);
  request.json = async () => {
    const parsed = await readBody();
    arrive();
    return parsed;
  };
  const done = handler(request, { caller: { local: true }, signal: new AbortController().signal }).then(async (response) => ({ status: response.status, body: await response.json() }));
  await arrived;
  await new Promise((resolve) => setImmediate(resolve));
  return { done };
}

// 排头的 last 停在查工作目录那一步上，remember、forget 按 order 的先后到达、在它后面排队；放开后按到达的先后执行：
// 先 remember 后 forget，最后没有记录（remember 生效后被清掉）；先 forget 后 remember，最后是 remember 记下的（remember 确实生效）。
for (const [order, expected] of [[['remember', 'forget'], null], [['forget', 'remember'], 'b.board.json']]) {
  test(`上次打开：同一个会话的 last、remember、forget 按到达的先后执行（${order.join('、')}），慢的请求不会盖掉之后到的；别的会话不受影响`, async () => {
    const env = await start();
    const { handler, workspace, mock } = env;
    mock.threads.s2 = workspaceOf(workspace);
    const [a, b, c] = [await open(env, 's1', 'a.board.json'), await open(env, 's1', 'b.board.json'), await open(env, 's2', 'c.board.json')];
    await post(handler, '/remember', { session: 's1', id: a });
    const hold = holdQuery(mock);
    const slow = post(handler, '/last', { session: 's1' });
    try {
      await hold.reached;
      const bodies = { remember: { session: 's1', id: b }, forget: { session: 's1' } };
      const queued = [];
      for (const name of order) queued.push((await sendArrived(handler, `/${name}`, bodies[name])).done);
      // s2 的请求不排在 s1 的后面。
      assert.deepEqual((await post(handler, '/remember', { session: 's2', id: c })).body, {});
      assert.deepEqual((await post(handler, '/last', { session: 's2' })).body, { path: 'c.board.json' });
      hold.release();
      assert.deepEqual((await slow).body, { path: 'a.board.json' }); // 排头的看到的是它之前的记录
      assert.deepEqual(await Promise.all(queued), [{ status: 200, body: {} }, { status: 200, body: {} }]);
      assert.deepEqual((await post(handler, '/last', { session: 's1' })).body, { path: expected });
    } finally {
      hold.release(); // 断言失败时也放开，不让测试挂住
    }
  });
}

test('上次打开：打开 A 之后、/remember 到达之前会话换了工作目录（新目录里也有同名白板）：记的是 A 登记的目录和路径', async () => {
  const env = await start();
  const { handler, state, workspace, mock } = env;
  const other = await tempDir('coda-artifacts-ws2-');
  const a = await open(env, 's1', 'a.board.json');
  mock.threads.s1 = workspaceOf(other);
  await open(env, 's1', 'a.board.json'); // 新目录里的同名白板（会话现在就在这里）
  // A 是在 workspace 里打开的，/remember 到达时会话已经在 other 了。
  assert.deepEqual((await post(handler, '/remember', { session: 's1', id: a })).body, {});
  const saved = JSON.parse(await readFile(join(state, 'last', `${sha256('s1').slice(0, 24)}.json`), 'utf8'));
  assert.equal(saved.checkout, workspace);
  assert.equal(saved.path, 'a.board.json');
  // 新目录下当作没有；回到原目录给出 A。
  assert.deepEqual((await post(handler, '/last', { session: 's1' })).body, { path: null });
  mock.threads.s1 = workspaceOf(workspace);
  assert.deepEqual((await post(handler, '/last', { session: 's1' })).body, { path: 'a.board.json' });
});

test('能发批注的会话：只列检出目录和文件一样的（同项目、未归档、工作目录就绪），本会话在第一个', async (t) => {
  const { workspace, state, mock } = await start();
  const worktree = await tempDir('coda-artifacts-wt-');
  await symlink(workspace, join(worktree, 'link'));
  const thread = (id, project = 'project-1', status = {}) => ({ id, spec: { project, parent: null }, status: { title: `标题 ${id}`, archived: false, ...status } });
  Object.assign(mock.threads, {
    same: workspaceOf(workspace),
    viaLink: workspaceOf(join(worktree, 'link')), // 经链接到同一个目录：按 realpath 比，算同一个
    otherTree: workspaceOf(worktree), // 同项目的另一个工作树
    archived: workspaceOf(workspace),
    preparing: workspaceOf(null, 'preparing'),
    broken: new Error('查不到'),
    otherProject: workspaceOf(workspace),
  });
  const sessions = [thread('s1'), thread('same'), thread('viaLink'), thread('otherTree'), thread('archived', 'project-1', { archived: true }), thread('preparing'), thread('broken'), thread('otherProject', 'project-2')];
  const handler = boardsHandler(mockCoda({ state, threads: mock.threads, sessions }).host, SAMPLE, state);
  const buffer = createBuffer({ host: mock.host, state });
  t.after(() => buffer.close());
  await copyFile(SAMPLE, join(workspace, 'board.board.json'));
  const { id } = await buffer.open({ session: 's1', path: 'board.board.json' });
  const { body } = await post(handler, '/sessions', { session: 's1', id });
  assert.deepEqual(body, { listed: true, sessions: [
    { id: 's1', title: '标题 s1', current: true },
    { id: 'same', title: '标题 same', current: false },
    { id: 'viaLink', title: '标题 viaLink', current: false },
  ] });
  // 列不出（没有 read 权限、平台不支持）：只给本会话，写明原因。
  const refused = boardsHandler(mockCoda({ state, threads: mock.threads, sessions: new Error('没有权限') }).host, SAMPLE, state);
  assert.deepEqual((await post(refused, '/sessions', { session: 's1', id })).body, { listed: false, reason: '列不出会话：没有权限', sessions: [{ id: 's1', title: '当前会话', current: true }] });
  assert.equal((await post(handler, '/sessions', { session: 's1', id: '0'.repeat(24) })).body.error.code, 'not_found');
});

// 畸形值只钉状态码和错误码，不钉回答里的错误文字：文字是运行时对 TypeError 生成的（find、map 因实现而异），不是约定。
test('会话列举：只有列举本身抛错才算列不出（200、listed 为 false）；成功返回但形状不对（{}、null、[null]）是内部错误（500）', async (t) => {
  const { workspace, state, mock } = await start();
  const buffer = createBuffer({ host: mock.host, state });
  t.after(() => buffer.close());
  await copyFile(SAMPLE, join(workspace, 'board.board.json'));
  const { id } = await buffer.open({ session: 's1', path: 'board.board.json' });
  const listing = (answer) => {
    const one = mockCoda({ state, threads: mock.threads });
    one.coda.list = async () => (answer instanceof Error ? Promise.reject(answer) : answer);
    return boardsHandler(one.host, SAMPLE, state);
  };
  const thrown = await post(listing(new Error('没有权限')), '/sessions', { session: 's1', id });
  assert.equal(thrown.status, 200);
  assert.deepEqual(thrown.body, { listed: false, reason: '列不出会话：没有权限', sessions: [{ id: 's1', title: '当前会话', current: true }] });
  for (const answer of [{}, null, [null]]) {
    const { status, body } = await post(listing(answer), '/sessions', { session: 's1', id });
    assert.equal(status, 500, JSON.stringify(answer));
    assert.equal(body.error.code, 'internal', JSON.stringify(answer));
  }
});

test('按路径打开：输入里的引号、空白、file:// 去掉；不是 .board.json 的先挡下；其余交给 /open 核对（相对、绝对、出了工作目录、解开链接后不是白板）', async (t) => {
  assert.equal(pathOfInput('  docs/a.board.json \n'), 'docs/a.board.json');
  assert.equal(pathOfInput('"/home/me/My Board.board.json"'), '/home/me/My Board.board.json');
  assert.equal(pathOfInput("'b.board.json'"), 'b.board.json');
  assert.equal(pathOfInput('file:///home/me/My%20Board.board.json'), '/home/me/My Board.board.json');
  assert.equal(problemOfPath('notes.json'), '只能打开 .board.json、.md、.html、.htm、.jpg、.jpeg、.png、.webp、.heic、.heif、.glb、.dawproject、.mp3、.wav、.m4a 文件');
  assert.equal(problemOfPath('a.board.json'), null);
  assert.equal(problemOfPath('docs/a.md'), null);
  assert.equal(problemOfPath('feel.tune'), null, '不列，照样认');
  assert.equal(problemOfPath('docs/a.html'), null);

  const { workspace, state, mock } = await start();
  const buffer = createBuffer({ host: mock.host, state });
  t.after(() => buffer.close());
  const files = filesHandler(buffer, null, state);
  const outside = await tempDir();
  await mkdir(join(workspace, 'docs'));
  await copyFile(SAMPLE, join(workspace, 'docs', 'plan.board.json'));
  await copyFile(SAMPLE, join(outside, 'x.board.json'));
  await writeFile(join(workspace, 'notes.json'), '{}');
  await symlink(join(workspace, 'notes.json'), join(workspace, 'disguised.board.json'));
  const open = async (typed) => {
    const response = await request(files, 'POST', '/open', { session: 's1', path: pathOfInput(typed) });
    const body = await response.json();
    return response.ok ? body.path : body.error.code;
  };
  assert.equal(await open('docs/plan.board.json'), 'docs/plan.board.json');
  assert.equal(await open('./docs/../docs/plan.board.json'), 'docs/plan.board.json');
  assert.equal(await open(`"${join(workspace, 'docs', 'plan.board.json')}"`), 'docs/plan.board.json');
  assert.equal(await open(`file://${join(workspace, 'docs', 'plan.board.json')}`), 'docs/plan.board.json');
  assert.equal(await open(join(outside, 'x.board.json')), 'outside_workspace');
  assert.equal(await open('../x.board.json'), 'not_found');
  assert.equal(await open('disguised.board.json'), 'not_board');
  assert.equal(await open('nothing.board.json'), 'not_found');
});

test('标题优先取白板名，缺失时仅保留文件名主体', () => {
  assert.equal(boardName('notes/test.board.json', '  项目讨论  '), '项目讨论');
  assert.equal(boardName('notes/第 1.2 版.board.json', '  '), '第 1.2 版');
  assert.equal(boardName('资料/空白.board.json'), '空白');
  assert.equal(boardName(''), '白板');
});

test('最近改过的：只算这个工作目录里登记过的，最后动过的在前；不含现在这个、已经不在的、别的目录的；最多六个', async () => {
  const env = await start();
  const { handler, state, workspace, mock } = env;
  const other = await tempDir('coda-artifacts-ws-');
  mock.threads.s2 = workspaceOf(other);
  const ids = {};
  for (const name of ['a.board.json', 'docs/b.md', 'c.board.json', 'd.md', 'e.md', 'f.md', 'g.md', 'h.md']) ids[name] = await open(env, 's1', name);
  await open(env, 's2', 'elsewhere.md');
  // 只在工作目录里、没在这里打开过的不算。
  await writeFile(join(workspace, 'never.md'), '');
  // 登记时间按名单的先后错开。
  let at = Date.now() / 1000 - 100;
  for (const name of ['a.board.json', 'docs/b.md', 'c.board.json', 'd.md', 'e.md', 'f.md', 'g.md', 'h.md']) await utimes(join(state, 'files', ids[name], 'meta.json'), at, ++at);
  const recent = async (body) => (await post(handler, '/recent', body)).body.files.map((one) => one.path);
  assert.deepEqual(await recent({ session: 's1' }), ['h.md', 'g.md', 'f.md', 'e.md', 'd.md', 'c.board.json']);
  assert.deepEqual(await recent({ session: 's1', id: ids['g.md'] }), ['h.md', 'f.md', 'e.md', 'd.md', 'c.board.json', 'docs/b.md']);
  await rm(join(workspace, 'h.md'));
  assert.deepEqual(await recent({ session: 's1', id: ids['g.md'] }), ['f.md', 'e.md', 'd.md', 'c.board.json', 'docs/b.md', 'a.board.json']);
  // 再打开一次就排到前面。
  await registerFile(mock.host, state, { session: 's1', path: 'a.board.json' });
  assert.deepEqual(await recent({ session: 's1', id: ids['g.md'] }), ['a.board.json', 'f.md', 'e.md', 'd.md', 'c.board.json', 'docs/b.md']);
  assert.deepEqual(await recent({ session: 's2' }), ['elsewhere.md']);
  // 名字和「全部文件」里的是同一个：内容里的标题，没有的用文件名。
  await writeFile(join(workspace, 'docs/b.md'), '# 发布 **计划**\n');
  await writeFile(join(workspace, 'a.board.json'), '{"title":"架构图.json"}');
  const { files } = (await post(handler, '/recent', { session: 's1', id: ids['g.md'] })).body;
  assert.deepEqual(files.filter((one) => ['a.board.json', 'c.board.json', 'docs/b.md'].includes(one.path)).map((one) => [one.path, one.title]), [['a.board.json', '架构图'], ['c.board.json', 'c'], ['docs/b.md', '发布 计划']]);
  const listed = (await post(handler, '/files', { session: 's1' })).body.groups.flatMap((group) => group.files);
  for (const { path, title } of files) assert.equal(listed.find((one) => one.path === path).title, title);
});

test('最近改过的：一个都没登记过时是空的', async () => {
  const { handler } = await start();
  assert.deepEqual((await post(handler, '/recent', { session: 's1' })).body, { files: [], opened: [], unsure: [] });
});

test('晚到的旧请求不能覆盖另一个页面的选择或清除记录，进程重启也一样', async () => {
  const env = await start();
  const { handler, state, mock } = env;
  const a = await open(env, 's1', 'a.board.json');
  const b = await open(env, 's1', 'b.board.json');
  const stamp = (n) => ({ at: 1000 + n, page: n % 2 ? 'a' : 'b' });
  await post(handler, '/remember', { session: 's1', id: b, order: stamp(3) });
  await post(handler, '/forget', { session: 's1', order: stamp(2) });
  assert.deepEqual((await post(handler, '/last', { session: 's1' })).body, { path: 'b.board.json' });
  await post(handler, '/forget', { session: 's1', order: stamp(4) });
  const restarted = boardsHandler(mock.host, SAMPLE, state);
  await post(restarted, '/remember', { session: 's1', id: a, order: stamp(1) });
  assert.deepEqual((await post(restarted, '/last', { session: 's1' })).body, { path: null });
  await post(restarted, '/remember', { session: 's1', id: a, order: stamp(5) });
  assert.deepEqual((await post(restarted, '/last', { session: 's1' })).body, { path: 'a.board.json' });
});

test('「上次打开」的先后隔着页、隔着设备：钟差几秒，晚到的旧请求认得出；快了很多的，几秒以后就挡不住别人；同一页总照它自己的先后', async () => {
  const env = await start();
  const { state, mock } = env;
  const [a, b, c] = [await open(env, 's1', 'a.board.json'), await open(env, 's1', 'b.board.json'), await open(env, 's1', 'c.board.json')];
  let now = 10_000;
  const handler = boardsHandler(mock.host, SAMPLE, state, { now: () => now });
  const remember = (id, at, page) => post(handler, '/remember', { session: 's1', id, order: { at, page } });
  const last = async () => (await post(handler, '/last', { session: 's1' })).body.path;
  // 这台快 2 秒。页面重新载入过：新页的先到，旧页那一次卡在路上，后到。
  await remember(b, 12_500, 'new');
  now = 10_600;
  await remember(a, 12_000, 'old');
  assert.equal(await last(), 'b.board.json');
  // 这台快一分钟。
  now = 20_000;
  await remember(a, 80_002, 'fast');
  now = 20_500;
  await remember(b, 80_001, 'fast');
  assert.equal(await last(), 'a.board.json', '同一页晚到的旧动作');
  now = 26_000;
  await remember(c, 26_000, 'right');
  assert.equal(await last(), 'c.board.json', '别的设备后来选的');
  await remember(b, 25_900, 'other');
  assert.equal(await last(), 'c.board.json', '别的页晚到的旧动作');
  now = 27_000;
  await remember(b, 87_000, 'fast');
  assert.equal(await last(), 'b.board.json');
});
