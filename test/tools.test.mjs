// agent 工具（plugin/lib/tools.mjs）：经登记的处理函数当会话去调（ctx.caller.parent 是会话）。
// 读白板、带 ifMatch 改、冲突交回现在的版本、批注的列出、读、回复、标记已处理；改动和回复经事件流推给视图。
// 读写看、批注和版本在 coda-artifacts/artifact@1，按文字读写在 coda-artifacts/text@1，各登记恰好一条记录。
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';
import { createBuffer } from '../plugin/lib/buffer.mjs';
import { createComments } from '../plugin/lib/comments.mjs';
import { filesHandler } from '../plugin/lib/service.mjs';
import { ARTIFACT_KIND, registerTools, TEXT_KIND } from '../plugin/lib/tools.mjs';
import { kindOf, PLUGIN, readEvents, readOps, request, setup, waitFor } from './support/mock-coda.mjs';
import { learned } from './support/items.mjs';

async function start(t) {
  const env = await setup();
  const buffer = createBuffer({ host: env.mock.host, state: env.state, writeDelayMs: 60_000, idleMs: 60_000, heartbeatMs: 60_000, watchDelayMs: 20 });
  t.after(() => buffer.close());
  const comments = createComments({ host: env.mock.host, state: env.state, buffer });
  await registerTools(env.mock.host, { buffer, comments });
  const { id } = await buffer.open({ session: 's1', path: 'board.board.json' });
  const call = (operation, input, session = 's1') => env.mock.invoke(kindOf(operation), operation, input, session);
  const controller = new AbortController();
  const stream = readEvents(await request(filesHandler(buffer, comments), 'GET', `/files/${id}/events`, undefined, { signal: controller.signal }), controller);
  t.after(() => stream.close());
  return { ...env, buffer, comments, id, call, stream };
}

const docOf = async (buffer, id, path) => (await buffer.snapshot(id)).documents.find((doc) => doc.path === path);

test('没有调用的会话就拒绝（no_session）；文件按调用会话的工作目录核对，和 /open 同样的规则', async (t) => {
  const { call } = await start(t);
  await assert.rejects(call('read', { file: 'board.board.json' }, null), { code: 'no_session', effects: 'none' });
  await assert.rejects(call('read', { file: '../board.board.json' }), { code: 'not_found' });
  await assert.rejects(call('read', { file: 'notes.txt' }), { code: 'not_board' });
  await assert.rejects(call('read', { file: 'board.board.json' }, 's-unknown'), { code: 'unavailable' });
});

// 清单里不写 minLength、minimum（省会话工具的字节）：空的编号、不像样的版本号由模块自己拦，什么也不写。
test('空的文件、编号、文字和不像样的版本号，模块自己拒绝', async (t) => {
  const { call, comments, buffer, id } = await start(t);
  const file = 'board.board.json';
  const thread = await comments.create(id, { anchor: '#wb-e3', label: 'Shape', location: { ids: ['e3'] }, text: '看看' });
  const before = [(await comments.list(id)).rev, (await buffer.snapshot(id)).version];
  const bad = [
    ['read', { file: '' }], ['write', { file: '', writes: [] }], ['write', { file, writes: [{ op: 'delete', path: 'elements/e3' }], item: '' }],
    ['threads', { file: '' }], ['threads', { file, thread: '' }], ['reply', { file, thread: '', text: '好' }], ['reply', { file, thread: thread.id, text: '' }], ['resolve', { file, thread: '' }],
    ['versions', { file: '' }], ['versions', { file, version: 0 }], ['versions', { file, version: -1 }], ['compare', { file, from: 0, to: 0 }],
    ['propose', { file: '', at: 'e3' }],
  ];
  for (const [name, input] of bad) await assert.rejects(call(name, input), (error) => ['invalid', 'not_board', 'not_found'].includes(error.code), `${name} ${JSON.stringify(input)}`);
  // 恢复先核对 current：对不上照常回答没恢复。
  const { version } = await buffer.snapshot(id);
  assert.equal((await call('restore', { file, version: 1, current: -1 })).restored, false);
  await assert.rejects(call('restore', { file, version: 0, current: version }), { code: 'not_found' });
  assert.deepEqual([(await comments.list(id)).rev, (await buffer.snapshot(id)).version], before);
});

test('读：元素摘要（编号、类型、文字、位置、大小、连线、hash）、board/meta 的 hash；给 ids 时另回完整元素', async (t) => {
  const { call, buffer, id } = await start(t);
  await buffer.write(id, [{ op: 'update', path: 'elements/e6', patch: { label: '读写\n文件' } }], { actor: 'person' });
  const answer = await call('read', { file: 'board.board.json', ids: ['e3', 'nope'] });
  assert.equal(answer.file, 'board.board.json');
  assert.equal(answer.title, 'Coda Artifacts 示例白板');
  assert.equal(answer.meta.hash, (await docOf(buffer, id, 'board/meta')).sha256);
  const byId = new Map(answer.elements.map((element) => [element.id, element]));
  assert.deepEqual(byId.get('e3'), { id: 'e3', type: 'shape', text: '文件', x: 40, y: 170, w: 180, h: 120, hash: (await docOf(buffer, id, 'elements/e3')).sha256 });
  // 文字按类型取看得到的：箭头的 label、表格的表头。
  assert.deepEqual([byId.get('e6').type, byId.get('e6').text, byId.get('e6').from, byId.get('e6').to], ['arrow', '读写 文件', 'e3', 'e4']);
  assert.equal(byId.get('e10').text, '层, 职责');
  assert.equal(answer.elements.length, (await buffer.snapshot(id)).documents.filter((doc) => doc.path.startsWith('elements/')).length);
  assert.deepEqual(answer.full[0].data, (await docOf(buffer, id, 'elements/e3')).data);
  assert.deepEqual(answer.full[1], { id: 'nope', path: 'elements/nope', data: null, hash: null });
});

test('读：ids 可以带 board/meta，回完整的 meta，hash 直接作写它的 ifMatch；人改过之后旧 hash 冲突', async (t) => {
  const { call, buffer, id } = await start(t);
  const { full } = await call('read', { file: 'board.board.json', ids: ['e1', 'board/meta', '不存在的'] });
  const e1 = await docOf(buffer, id, 'elements/e1');
  const meta = await docOf(buffer, id, 'board/meta');
  assert.deepEqual(full, [
    { id: 'e1', path: 'elements/e1', data: e1.data, hash: e1.sha256 },
    { id: 'board/meta', path: 'board/meta', data: meta.data, hash: meta.sha256 },
    { id: '不存在的', path: 'elements/不存在的', data: null, hash: null },
  ]);
  assert.equal(full[1].data.title, 'Coda Artifacts 示例白板');
  const order = [...full[1].data.order.slice(1), full[1].data.order[0]];
  const answer = await call('write', { file: 'board.board.json', writes: [{ op: 'update', path: 'board/meta', patch: { order }, ifMatch: full[1].hash }] });
  assert.equal(answer.written, true);
  assert.deepEqual((await docOf(buffer, id, 'board/meta')).data.order, order);
  // 人改了标题之后，再拿读到的 hash 写：冲突。
  const { full: [now] } = await call('read', { file: 'board.board.json', ids: ['board/meta'] });
  await buffer.write(id, [{ op: 'update', path: 'board/meta', patch: { title: '人改的' } }], { actor: 'person' });
  await call('read', { file: 'board.board.json' }); // 别人改过：重读后才有新依据，拿旧 hash 写仍逐文档冲突
  const stale = await call('write', { file: 'board.board.json', writes: [{ op: 'update', path: 'board/meta', patch: { title: 'agent 改的' }, ifMatch: now.hash }] });
  assert.equal(stale.written, false);
  assert.deepEqual(stale.conflicts.map((conflict) => conflict.path), ['board/meta']);
});

test('改：带 ifMatch 写进缓冲层，记为 agent 和它的会话，事件推给视图；不带 ifMatch 只能新建', async (t) => {
  const { call, buffer, id, state, stream } = await start(t);
  const { elements } = await call('read', { file: 'board.board.json' });
  const e3 = elements.find((element) => element.id === 'e3');
  const answer = await call('write', { file: 'board.board.json', writes: [
    { op: 'update', path: 'elements/e3', patch: { text: 'agent 改的' }, ifMatch: e3.hash },
    { op: 'set', path: 'elements/n1', data: { type: 'note', x: 0, y: 600, w: 200, h: 200, text: '新便签', color: 'yellow' } },
  ] });
  assert.equal(answer.written, true);
  assert.equal(answer.hashes['elements/e3'], (await docOf(buffer, id, 'elements/e3')).sha256);
  assert.equal((await docOf(buffer, id, 'elements/n1')).data.text, '新便签');
  const change = await waitFor(() => stream.events.find((event) => event.type === 'change'), 'change 事件').then(() => stream.events.find((event) => event.type === 'change'));
  assert.deepEqual([change.actor, change.session], ['agent', 's1']);
  const ops = await readOps(state, id);
  // 新元素没列进 order：写进文件时会排在后面，order 一并规整，记在这一批里（格式适配器的 normalize）。
  assert.deepEqual(ops.map((op) => [op.actor, op.session, op.path]), [['agent', 's1', 'elements/e3'], ['agent', 's1', 'elements/n1'], ['agent', 's1', 'board/meta']]);
  assert.equal((await docOf(buffer, id, 'board/meta')).data.order.at(-1), 'n1');
});

test('冲突：改、删已有元素不带 ifMatch，或人改过之后拿旧 hash，整批不写，交回现在的版本', async (t) => {
  const { call, buffer, id } = await start(t);
  const before = (await call('read', { file: 'board.board.json' })).elements.find((element) => element.id === 'e4');
  const missing = await call('write', { file: 'board.board.json', writes: [{ op: 'delete', path: 'elements/e4' }] });
  assert.equal(missing.written, false);
  assert.deepEqual(missing.conflicts.map(({ path, expected, hash }) => [path, expected, hash]), [['elements/e4', null, before.hash]]);
  // 人改了 e4，agent 拿读到的旧 hash 来改：不写，交回人改的版本。
  await buffer.write(id, [{ op: 'update', path: 'elements/e4', patch: { text: '人改的' } }], { actor: 'person', session: 's1' });
  // 人改过之后先整批拒绝（整份依据），重读之后才走逐文档的核对。
  const outdated = await call('write', { file: 'board.board.json', writes: [{ op: 'update', path: 'elements/e4', patch: { text: 'agent 想改的' }, ifMatch: before.hash }] });
  assert.deepEqual([outdated.written, outdated.stale], [false, true]);
  await call('read', { file: 'board.board.json' });
  const stale = await call('write', { file: 'board.board.json', writes: [
    { op: 'update', path: 'elements/e5', patch: { text: '这条也不写' }, ifMatch: (await docOf(buffer, id, 'elements/e5')).sha256 },
    { op: 'update', path: 'elements/e4', patch: { text: 'agent 想改的' }, ifMatch: before.hash },
  ] });
  assert.equal(stale.written, false);
  assert.equal(stale.conflicts.length, 1);
  assert.equal(stale.conflicts[0].current.text, '人改的');
  assert.equal(stale.conflicts[0].hash, (await docOf(buffer, id, 'elements/e4')).sha256);
  assert.equal((await docOf(buffer, id, 'elements/e4')).data.text, '人改的');
  assert.equal((await docOf(buffer, id, 'elements/e5')).data.text, '编辑器');
  // 拿交回的 hash 重做：写进去。
  assert.equal((await call('write', { file: 'board.board.json', writes: [{ op: 'update', path: 'elements/e4', patch: { text: '读过再改' }, ifMatch: stale.conflicts[0].hash }] })).written, true);
  await assert.rejects(call('write', { file: 'board.board.json', writes: [{ op: 'update', path: 'nope/x', patch: {} }] }), { code: 'invalid', effects: 'none' });
  await assert.rejects(call('write', { file: 'board.board.json', writes: [{ op: 'set', path: 'board/inks', data: { colors: {} } }] }), { code: 'invalid', message: /只能写/ });
});

test('冲突：agent 读到 hash 后元素被人删了，再按原 hash 更新，拿到 conflict，hash 和 current 都是 null', async (t) => {
  const { call, buffer, id } = await start(t);
  const e4 = (await call('read', { file: 'board.board.json' })).elements.find((element) => element.id === 'e4');
  await buffer.write(id, [{ op: 'delete', path: 'elements/e4', ifMatch: e4.hash }], { actor: 'person', session: 's1' });
  await call('read', { file: 'board.board.json' }); // 别人改过：重读后才有新依据
  const answer = await call('write', { file: 'board.board.json', writes: [{ op: 'update', path: 'elements/e4', patch: { text: 'agent 想改的' }, ifMatch: e4.hash }] });
  assert.equal(answer.written, false);
  assert.deepEqual(answer.conflicts, [{ path: 'elements/e4', expected: e4.hash, hash: null, current: null }]);
  assert.equal(await docOf(buffer, id, 'elements/e4'), undefined);
});

test('元素里有不是字符串的值（text 为数字 42）：读白板和批注锚点的描述都按 OA 规整后的元素取，不报错', async (t) => {
  const { call, buffer, comments, id, mock } = await start(t);
  const e3 = await docOf(buffer, id, 'elements/e3');
  await buffer.write(id, [{ op: 'update', path: 'elements/e3', patch: { text: 42 }, ifMatch: e3.sha256 }], { actor: 'agent', session: 's1' });
  const answer = await call('read', { file: 'board.board.json', ids: ['e3'] });
  const summary = answer.elements.find((element) => element.id === 'e3');
  assert.deepEqual(summary, { id: 'e3', type: 'shape', x: 40, y: 170, w: 180, h: 120, hash: (await docOf(buffer, id, 'elements/e3')).sha256 });
  assert.equal(answer.full[0].data.text, ''); // 写进来时就按写进文件的样子规整：OA 把不是字符串的 text 换成空字符串
  const thread = await comments.create(id, { anchor: '#wb-e3', label: 'Shape', location: { ids: ['e3'] }, text: '看看这个' });
  await comments.send(id, thread.id, { session: 's1' });
  assert.equal((await learned({ mock })).split('\n').find((line) => line.startsWith('- 锚点：')), '- 锚点：board.board.json@2#elements/e3；形状；标签 Shape');
});

test('批注：按状态列出、读一个、回复（agent 状态 replied）、标记已处理，改动推 comments 事件', async (t) => {
  const { call, comments, id, stream } = await start(t);
  const thread = await comments.create(id, { anchor: '#wb-e3', label: 'Shape "文件"', location: { ids: ['e3'] }, text: '改成红色' });
  await comments.create(id, { anchor: '', label: 'Whole board', text: '整体再紧凑些' });
  const listed = await call('threads', { file: 'board.board.json' });
  assert.equal(listed.threads.length, 2);
  assert.deepEqual(listed.threads[0], { id: thread.id, label: 'Shape "文件"', places: [{ at: 'board.board.json@1#elements/e3', note: '形状「文件」' }], status: 'open', agent: null, messages: 1, last: { author: 'person', text: '改成红色' } });
  // 读一条：说着的每一处带当初的地址；账里的位置、画面上的锚不给。
  const { location: _location, anchor: _anchor, ...said } = await comments.thread(id, thread.id);
  const at = 'board.board.json@1#elements/e3';
  assert.deepEqual((await call('threads', { file: 'board.board.json', thread: thread.id })).thread, { ...said, places: [{ at, note: '形状「文件」', firstAt: at }] });
  const replied = (await call('reply', { file: 'board.board.json', thread: thread.id, text: '已经改成红色了' })).thread;
  assert.deepEqual(replied.agent, { status: 'replied' });
  assert.deepEqual(replied.messages.at(-1).author, { kind: 'agent', name: 'Agent' });
  const resolved = (await call('resolve', { file: 'board.board.json', thread: thread.id })).thread;
  assert.deepEqual([resolved.status, resolved.resolvedBy], ['resolved', { kind: 'agent', name: 'Agent' }]);
  assert.deepEqual((await call('threads', { file: 'board.board.json' })).threads.map((one) => one.label), ['Whole board']);
  assert.deepEqual((await call('threads', { file: 'board.board.json', status: 'resolved' })).threads.map((one) => one.id), [thread.id]);
  assert.equal((await call('threads', { file: 'board.board.json', status: 'all' })).threads.length, 2);
  await assert.rejects(call('reply', { file: 'board.board.json', thread: 't-nothere', text: '有' }), { code: 'not_found', effects: 'none' });
  const rev = (await comments.list(id)).rev;
  await waitFor(() => stream.events.some((event) => event.type === 'comments' && event.rev === rev), '最后一条 comments 事件');
});

test('两个协议：模块登记的操作和流同清单一致，各登记恰好一条记录（会话省略 target 时用它）', async (t) => {
  const { mock } = await start(t);
  const { contributes } = JSON.parse(await readFile(`${PLUGIN}package.json`, 'utf8'));
  assert.deepEqual(contributes.protocols.map((protocol) => protocol.name), [ARTIFACT_KIND, TEXT_KIND]);
  assert.deepEqual(contributes.protocolImplementations, [ARTIFACT_KIND, TEXT_KIND]);
  const registered = (map, kind) => [...map.keys()].filter((key) => key.startsWith(`${kind} `)).map((key) => key.slice(kind.length + 1)).sort();
  for (const protocol of contributes.protocols) {
    assert.ok(protocol.resource, `${protocol.name} 要有资源声明`);
    assert.deepEqual(registered(mock.operations, protocol.name), Object.keys(protocol.operations).sort(), `${protocol.name} 的操作`);
    assert.deepEqual(registered(mock.streams, protocol.name), Object.keys(protocol.streams ?? {}).sort(), `${protocol.name} 的流`);
    assert.equal(mock.records.get(protocol.name)?.length, 1, `${protocol.name} 恰好一条记录`);
  }
  assert.deepEqual(registered(mock.streams, ARTIFACT_KIND), ['look']);
  assert.deepEqual(mock.records.get(ARTIFACT_KIND)[0].spec, { name: 'Artifacts' });
  assert.deepEqual(mock.records.get(TEXT_KIND)[0].spec, { name: '文档' });
});
