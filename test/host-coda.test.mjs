// 现宿主（Coda）的适配实现（plugin/lib/host/coda.mjs）：把假 coda 的形状翻成适配对象的形状。内核测试经它跑，这里单独核对每个成员。
import assert from 'node:assert/strict';
import { createInterface } from 'node:readline';
import test from 'node:test';
import { text } from 'node:stream/consumers';
import { START_WORKFLOW, createCodaHost } from '../plugin/lib/host/coda.mjs';
import { CAPABILITIES } from '../plugin/lib/host/interface.mjs';
import { ARTIFACT_KIND, TEXT_KIND } from '../plugin/lib/protocols.mjs';
import { mockCoda, tempDir, workspaceOf } from './support/mock-coda.mjs';
import { platform } from './support/platform.mjs';
import { platform as wakePlatform } from './support/wake-platform.mjs';

const STATE = '/state';

test('能力查询只认登记过的能力；状态目录取 coda.plugin.state', () => {
  const { host } = mockCoda({ state: STATE });
  assert.deepEqual([...CAPABILITIES], ['workspace', 'sessions', 'tell', 'start', 'wake', 'turns', 'spawn', 'tools', 'views', 'services']);
  assert.equal(Object.isFrozen(CAPABILITIES), true);
  for (const name of CAPABILITIES) assert.equal(host.can(name), true, name);
  for (const name of ['', 'nope', undefined, null]) assert.equal(host.can(name), false, String(name));
  assert.equal(host.stateDir, STATE);
});

test('工具名：协议名换成 <命名空间>_<协议短名>，加操作名；不依赖 this', () => {
  const { toolName } = mockCoda({ state: STATE }).host;
  assert.equal(toolName(ARTIFACT_KIND, 'reply'), 'coda-artifacts_artifact_reply');
  assert.equal(toolName(TEXT_KIND, 'write'), 'coda-artifacts_text_write');
});

test('workspace：就绪的给 { path, project }，没准备好或没有路径给 null，查询失败照抛', async () => {
  const { host } = mockCoda({ state: STATE, threads: { ready: workspaceOf('/ws'), preparing: workspaceOf(null, 'preparing'), empty: workspaceOf(''), bare: { state: 'ready', path: '/bare' }, broken: new Error('没有权限') } });
  assert.deepEqual(await host.workspace('ready'), { path: '/ws', project: { id: 'project-1', name: '示例项目' } });
  assert.equal(await host.workspace('preparing'), null);
  assert.equal(await host.workspace('empty'), null);
  assert.deepEqual(await host.workspace('bare'), { path: '/bare', project: null });
  await assert.rejects(host.workspace('broken'), { message: '没有权限' });
  await assert.rejects(host.workspace('unknown'), { code: 'not_found' });
});

test('workspace：宿主给了上传目录就带上，没给、给的不是字（旧宿主）就没有这一项', async () => {
  const ready = workspaceOf('/ws');
  const { host } = mockCoda({ state: STATE, threads: { with: { ...ready, uploadsPath: '/up' }, none: ready, empty: { ...ready, uploadsPath: '' }, odd: { ...ready, uploadsPath: 1 } } });
  assert.equal((await host.workspace('with')).uploadsPath, '/up');
  for (const one of ['none', 'empty', 'odd']) assert.equal('uploadsPath' in await host.workspace(one), false, one);
});

test('sessions：会话记录翻成 { id, title, project: { id }, archived }，会话自己或所在一族归档都算归档；列不出在取记录时抛，形状不对在 read() 时抛', async () => {
  const entry = (id, status, project = 'project-1') => ({ id, spec: { project, parent: null }, status });
  const { host } = mockCoda({ state: STATE, sessions: [entry('a', { title: '甲' }), entry('b', { title: '乙', archived: true }), entry('c', { familyArchived: true }, 'p2')] });
  assert.deepEqual((await host.sessions()).read(), [
    { id: 'a', title: '甲', project: { id: 'project-1' }, archived: false },
    { id: 'b', title: '乙', project: { id: 'project-1' }, archived: true },
    { id: 'c', title: undefined, project: { id: 'p2' }, archived: true },
  ]);
  await assert.rejects(mockCoda({ state: STATE, sessions: new Error('平台不支持') }).host.sessions(), { message: '平台不支持' });
  // 取记录成功、形状不对：取记录这一步不抛，read() 才抛（内核据此区分「列不出」和内部错误）。
  for (const answer of [{}, null, [null]]) {
    const one = mockCoda({ state: STATE });
    one.coda.list = async () => answer;
    const listing = await one.host.sessions();
    assert.throws(() => listing.read(), TypeError, JSON.stringify(answer));
  }
});

test('tell 原样交给宿主；toolError 带 effects: none', async () => {
  const { host, told } = mockCoda({ state: STATE, tell: () => ({ told: false }) });
  assert.deepEqual(await host.tell('s1', '文字'), { told: false });
  assert.deepEqual(told, [{ session: 's1', text: '文字' }]);
  const error = host.toolError('invalid', '不行');
  assert.equal(error.code, 'invalid');
  assert.equal(error.effects, 'none');
});

test('start：起的是插件自带的那一条流程，字、会话、编号原样给；收了、上次就收了都是 started，一定没收是 refused，别的说不准', async () => {
  const world = platform();
  const { host } = mockCoda({ state: STATE, platform: world, answerMs: 20 });
  const id = '00000000-0000-4000-8000-000000000001';
  assert.equal(await host.wakes('s1'), true);
  assert.deepEqual(await host.start('s1', '字', { id }), { result: 'started' });
  assert.deepEqual(await host.start('s1', '字', { id }), { result: 'started' });
  assert.deepEqual(world.calls, [{ session: 's1', message: '字', id }, { session: 's1', message: '字', id }]);
  assert.equal(world.taken.length, 1);
  const other = await host.start('s1', '别的字', { id });
  assert.deepEqual([other.result, other.again], ['unknown', false]);
  for (const [how, result] of [['refuse', 'refused'], ['forbidden', 'refused'], ['lost', 'unknown'], ['gone', 'unknown'], ['mute', 'unknown']]) {
    world.answers = () => how;
    assert.equal((await host.start('s1', how, { id: `${how}` })).result, result, how);
  }
  const calls = world.calls.length;
  const flow = (plugin, workflow = START_WORKFLOW) => ({ id: 'x', spec: { plugin, workflow } });
  for (const listing of [{ workflows: [] }, {}, null, { workflows: [null, {}, flow(null), flow('somebody'), flow('coda-artifacts', 'other')] }, new Error('查不了')]) {
    world.listing = listing;
    assert.equal(await host.wakes('s1'), false);
    assert.equal((await host.start('s1', '字', { id })).result, 'refused');
  }
  assert.equal(world.calls.length, calls, '没有自己那条流程，一次都不叫');
  // 旧后端没有这个能力。
  const old = mockCoda({ state: STATE }).host;
  assert.deepEqual([await old.wakes('s1'), (await old.start('s1', '字', { id })).result], [false, 'refused']);
});

test('wake：字、会话、编号原样给，不带时限和信号；收了是 taken，归档是 archived，一定没收是 refused，别的说不准', async () => {
  const world = wakePlatform();
  const { host, told } = mockCoda({ state: STATE, wakes: world });
  const id = '00000000-0000-4000-8000-000000000001';
  assert.deepEqual(await host.wake('s1', '字', { id, signal: new AbortController().signal }), { result: 'taken' });
  assert.deepEqual(await host.wake('s1', '字', { id }), { result: 'taken' });
  assert.deepEqual(world.calls.map(({ session, message, options }) => [session, message, options]), [['s1', '字', { id }], ['s1', '字', { id }]]);
  assert.deepEqual([world.taken.length, told], [1, [{ session: 's1', text: '字', call: id }]]);
  // 平台答过话、说不准的，同一个编号再问也是这一句（again: false）；没等到回答的还能问。
  for (const [how, result, again] of [['archived', 'archived'], ['refuse', 'refused'], ['forbidden', 'refused'], ['reject', 'refused'], ['lost', 'unknown', false], ['gone', 'unknown', false], ['mute', 'unknown'], ['muted', 'unknown']]) {
    world.answers = () => how;
    const said = await host.wake('s1', how, { id: how });
    assert.deepEqual([said.result, said.again], [result, again], how);
  }
  world.answers = () => 'ok';
  const other = await host.wake('s1', '别的字', { id });
  assert.deepEqual([other.result, other.again], ['unknown', false], '编号用过、字对不上：先前那次可能收了，不能当没收');
});

test('wake：平台答的看不懂、说不出后果的错，都当说不准；人这边到点了不再等', async () => {
  const mock = mockCoda({ state: STATE });
  for (const answer of [undefined, null, {}, { told: 'yes' }]) {
    mock.coda.call = async () => answer;
    const said = await mock.host.wake('s1', '字', { id: 'a' });
    assert.deepEqual([said.result, said.again], ['unknown', false], JSON.stringify(answer));
  }
  for (const [error, result] of [[new Error('断了'), 'unknown'], [Object.assign(new Error('没有这个操作'), { effects: 'none' }), 'refused']]) {
    mock.coda.call = async () => { throw error; };
    const said = await mock.host.wake('s1', '字', { id: 'a' });
    assert.deepEqual([said.result, said.message], [result, error.message]);
  }
  mock.coda.call = () => new Promise(() => {});
  const { result, again } = await mock.host.wake('s1', '字', { id: 'a', signal: AbortSignal.abort() });
  assert.deepEqual([result, again], ['unknown', undefined]);
});

test('登记工具：处理函数拿到调用者的会话（没有会话身份时为 null），读的流另带参数；记录整份登记', async () => {
  const mock = mockCoda({ state: STATE });
  const seen = [];
  mock.host.tools.handle(ARTIFACT_KIND, 'ping', (input, call) => seen.push({ input, call }));
  await mock.host.tools.stream(ARTIFACT_KIND, 'look', (request, call) => { seen.push({ call }); return new Response('ok'); });
  await mock.host.tools.records(ARTIFACT_KIND, [{ key: 'artifacts', spec: { name: 'Artifacts' }, status: {} }]);
  mock.invoke(ARTIFACT_KIND, 'ping', { a: 1 }, 's1');
  mock.invoke(ARTIFACT_KIND, 'ping', { a: 2 }, null);
  mock.invoke(ARTIFACT_KIND, 'ping', { a: 3 }, 's1', 't1');
  await mock.openStream(ARTIFACT_KIND, 'look', { file: 'x', only: 'e1' }, 's1');
  assert.deepEqual(seen, [
    { input: { a: 1 }, call: { session: 's1', turn: null } },
    { input: { a: 2 }, call: { session: null, turn: null } },
    { input: { a: 3 }, call: { session: 's1', turn: 't1' } },
    { call: { session: 's1', input: { file: 'x', only: 'e1' } } },
  ]);
  assert.deepEqual(mock.records.get(ARTIFACT_KIND), [{ key: 'artifacts', spec: { name: 'Artifacts' }, status: {} }]);
});

test('turns：先说一遍现在知道的，之后开始、结束各说一次；从名单里没了是 undefined；装不上照抛', async () => {
  const mock = mockCoda({ state: STATE });
  mock.turn('s1', 't1');
  mock.turn('s2', null);
  const seen = [];
  await mock.host.turns((session, turn) => seen.push([session, turn]));
  mock.turn('s1', null);
  mock.turn('s2', 't2');
  mock.turn('s2', undefined);
  assert.deepEqual(seen, [['s1', 't1'], ['s2', null], ['s1', null], ['s2', 't2'], ['s2', undefined]]);
  await assert.rejects(mockCoda({ state: STATE, watchError: new Error('没有权限') }).host.turns(() => {}), { message: '没有权限' });
});

test('views.register、serve：处理函数原样交给宿主，服务上下文里的 signal 到得了处理函数', async () => {
  const mock = mockCoda({ state: STATE });
  const provider = { open() {} };
  mock.host.views.register('board', provider);
  assert.equal(mock.views.get('board'), provider);
  const seen = [];
  const handler = (request, ctx) => { seen.push({ url: request.url, signal: ctx.signal }); return new Response('ok'); };
  await mock.host.serve('files', handler);
  assert.equal(mock.services.get('files'), handler);
  const controller = new AbortController();
  const answer = await mock.services.get('files')(new Request('http://service/open'), { signal: controller.signal });
  assert.equal(await answer.text(), 'ok');
  assert.deepEqual(seen.map(({ url }) => url), ['http://service/open']);
  assert.equal(seen[0].signal, controller.signal);
  controller.abort();
  assert.equal(seen[0].signal.aborted, true);
});

test('spawn：命令、参数、选项原样交给宿主，交回的把手也原样；起一个常驻进程，一问一答以后停掉', async () => {
  const mock = mockCoda({ state: STATE });
  const echo = 'process.stdin.setEncoding("utf8"); let rest = ""; process.stdin.on("data", (text) => { const lines = (rest + text).split("\\n"); rest = lines.pop(); for (const line of lines) console.log(`${process.env.WHO} ${process.cwd() === process.argv[1]} ${line}`); });';
  const cwd = await tempDir();
  const options = { cwd, env: { WHO: '回' } };
  const child = await mock.host.spawn(process.execPath, ['-e', echo, cwd], options);
  assert.deepEqual(mock.spawned, [{ command: process.execPath, args: ['-e', echo, cwd], options }]);
  const lines = createInterface({ input: child.stdout })[Symbol.asyncIterator]();
  for (const word of ['一', '二']) {
    child.stdin.write(`${word}\n`);
    assert.equal((await lines.next()).value, `回 true ${word}`);
  }
  child.kill();
  assert.deepEqual(await child.exited, { code: null, signal: 'SIGTERM' });
});

test('spawn：关掉标准输入进程自己退出，退出码照给；起不来的命令抛错', async () => {
  const { host } = mockCoda({ state: STATE });
  const child = await host.spawn(process.execPath, ['-e', 'process.stdin.resume(); process.stdin.on("end", () => { process.stderr.write("完了"); process.exit(3); });']);
  const said = text(child.stderr);
  child.stdout.resume();
  child.stdin.end();
  assert.deepEqual(await child.exited, { code: 3, signal: null });
  assert.equal(await said, '完了');
  await assert.rejects(host.spawn('/nowhere/at-all', []));
});
