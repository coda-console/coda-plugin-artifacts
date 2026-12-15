// 视图入口和外壳的 boards 服务：列出工作目录里的白板、新建示例白板、按会话记住上次打开的白板、列出能发批注的会话；
// 以及入口的按路径打开（输入的整理，和交给 /open 后的核对）。
import assert from 'node:assert/strict';
import { copyFile, mkdir, readdir, readFile, symlink, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { boardsHandler, listBoards } from '../plugin/lib/boards.mjs';
import { createBuffer } from '../plugin/lib/buffer.mjs';
import { registerFile, sha256 } from '../plugin/lib/files.mjs';
import { filesHandler } from '../plugin/lib/service.mjs';
import { boardName } from '../plugin/view/host/shell.mjs';
import { pathOfInput, problemOfInput } from '../plugin/view/host/entry.mjs';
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

test('列出工作目录里的 .board.json：逐层按名字排序，不进 node_modules 和点开头的目录', async () => {
  const { workspace, handler } = await start();
  for (const dir of ['a', 'node_modules', '.git']) await mkdir(join(workspace, dir));
  for (const file of ['board.board.json', 'a/b.board.json', 'node_modules/x.board.json', '.git/y.board.json', 'other.json']) await writeFile(join(workspace, file), '{}');
  const response = await request(handler, 'POST', '/list', { session: 's1' });
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { boards: [{ path: 'a/b.board.json' }, { path: 'board.board.json' }] });
});

test('新建示例白板：在工作目录下写 sample.board.json（示例原样），已有的不覆盖', async () => {
  const { workspace, handler } = await start();
  assert.deepEqual(await (await request(handler, 'POST', '/list', { session: 's1' })).json(), { boards: [] });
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
  assert.equal((await request(handler, 'POST', '/list', {})).status, 400);
  const unknown = await request(handler, 'POST', '/sample', { session: 'nobody' });
  assert.equal(unknown.status, 503);
  assert.equal((await unknown.json()).error.code, 'unavailable');
  assert.equal((await request(handler, 'GET', '/list')).status, 404);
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
  assert.equal(problemOfInput(''), '先输入白板的路径');
  assert.equal(problemOfInput('notes.json'), '只能打开 .board.json 文件');
  assert.equal(problemOfInput('a.board.json'), null);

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

test('新建空白白板可直接打开，支持附带后缀，重名或非法名称不会覆盖已有文件', async () => {
  const { handler, workspace, state, mock } = await start();
  const create = (title) => post(handler, '/create', { session: 's1', title });
  for (const name of [null, '', '   ', '.board.json', '.hidden', '../other', 'a/b', 'a\\b', 'a:b', 'x\0', '长'.repeat(90)]) {
    assert.equal((await create(name)).body.error.code, 'invalid', String(name));
  }
  const path = '空白画布.board.json';
  const results = await Promise.all([create(' 空白画布 '), create(path)]);
  assert.deepEqual(results.map((one) => one.status).sort(), [200, 409]);
  assert.deepEqual(results.find((one) => one.status === 200).body, { path });
  const board = JSON.parse(await readFile(join(workspace, path), 'utf8'));
  assert.equal(board.title, '空白画布');
  assert.deepEqual(board.items, []);
  assert.equal((await registerFile(mock.host, state, { session: 's1', path })).path, path);
  await writeFile(join(workspace, path), '保留原文');
  assert.equal((await create('空白画布')).status, 409);
  assert.equal(await readFile(join(workspace, path), 'utf8'), '保留原文');
});

test('只在确有第 201 块白板时标注截断，读取失败不报空目录', async () => {
  const { workspace, handler } = await start();
  const list = async () => (await post(handler, '/list', { session: 's1' })).body;
  await Promise.all(Array.from({ length: 200 }, (_, i) => writeFile(join(workspace, `${i}.board.json`), '{}')));
  await writeFile(join(workspace, 'z.txt'), '');
  const exact = await list();
  assert.equal(exact.boards.length, 200);
  assert.equal(exact.truncated, undefined);
  await mkdir(join(workspace, 'z'));
  await writeFile(join(workspace, 'z/last.board.json'), '{}');
  assert.deepEqual(await list(), { ...exact, truncated: true });
  await assert.rejects(listBoards(join(workspace, 'z.txt')), { code: 'unavailable', message: /无法读取工作目录/ });
});

test('标题优先取白板名，缺失时仅保留文件名主体', () => {
  assert.equal(boardName('notes/test.board.json', '  项目讨论  '), '项目讨论');
  assert.equal(boardName('notes/第 1.2 版.board.json', '  '), '第 1.2 版');
  assert.equal(boardName('资料/空白.board.json'), '空白');
  assert.equal(boardName(''), '白板');
});
