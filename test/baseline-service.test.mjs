// 视图用的服务地址的结果基线：files 服务（打开、快照、写入、事件、批注、提问、投递记录、版本列表、读某一版、比较、恢复）和 boards 服务
// （白板列表、示例白板、上次打开那一组、能发批注的会话）。每个地址的完整回答（状态码、两个响应头、JSON 体）整体比对，
// 基线在 test/fixtures/baseline/service.json，规整规则见 test/support/golden.mjs。成功和失败的回答各走一遍。
import assert from 'node:assert/strict';
import { copyFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';
import { MAX_ASK_BYTES } from '../plugin/lib/comments.mjs';
import { sha256 } from '../plugin/lib/files.mjs';
import { baselineEnv, editFile, seedHistory } from './support/baseline.mjs';
import { FILE } from './support/env.mjs';
import { baseline } from './support/golden.mjs';
import { SAMPLE, readEvents, request, tempDir, waitFor, workspaceOf } from './support/mock-coda.mjs';

const golden = baseline('service');
const update = (path, patch, ifMatch) => ({ op: 'update', path, patch, ...(ifMatch === undefined ? {} : { ifMatch }) });

test('files /open：登记信息；不是白板、不在工作目录里、没有这个文件、会话查不到工作目录都按错误码回答', async (t) => {
  const env = await baselineEnv(t, { open: false });
  const elsewhere = await tempDir('coda-artifacts-elsewhere-');
  await copyFile(SAMPLE, join(elsewhere, FILE)); // 真实存在、但在工作目录之外的白板
  const opened = await env.svc('POST', '/open', { session: 's1', path: FILE });
  assert.equal(opened.body.id, sha256(`${env.workspace}\0${FILE}`).slice(0, 24), '文件编号由检出目录和路径派生');
  const exact = { ...env.exact, [elsewhere]: '<ELSEWHERE>', [opened.body.id]: '<FILE_ID>' };
  await golden.check('open.ok', opened, exact);
  await golden.check('open.errors', {
    notBoard: await env.svc('POST', '/open', { session: 's1', path: 'notes.txt' }),
    missing: await env.svc('POST', '/open', { session: 's1', path: 'nope.board.json' }),
    outside: await env.svc('POST', '/open', { session: 's1', path: join(elsewhere, FILE) }),
    outsideMissing: await env.svc('POST', '/open', { session: 's1', path: join(elsewhere, 'never-created.board.json') }), // 本测试独占的目录里从没创建过的文件
    noSession: await env.svc('POST', '/open', { path: FILE }),
    unknownSession: await env.svc('POST', '/open', { session: 'nobody', path: FILE }),
    notObject: await env.svc('POST', '/open', undefined),
    unknownRoute: await env.svc('GET', '/nowhere'),
  }, exact);
});

test('files /snapshot、/write：快照整块；人的写（origin、writeId 重放交回原回执、规整掉悬空的箭头）；写被拒绝的各种回答', async (t) => {
  const env = await baselineEnv(t);
  const { id } = env;
  await golden.check('snapshot', await env.svc('GET', `/files/${id}/snapshot`), env.exact);
  const write = { session: 's1', origin: 'page-1', writeId: 'w-1', writes: [update('elements/e3', { text: '人改的' }), { op: 'set', path: 'elements/a9', data: { type: 'arrow', from: 'e3', to: 'ghost' } }] };
  const first = await env.svc('POST', `/files/${id}/write`, write);
  await golden.check('write.ok', first, env.exact);
  assert.deepEqual(await env.svc('POST', `/files/${id}/write`, write), first, '同一个 writeId 重放，交回原回执');
  const e4 = (await env.svc('GET', `/files/${id}/snapshot`)).body.documents.find((doc) => doc.path === 'elements/e4').sha256;
  await golden.check('write.ok.ifMatch', await env.svc('POST', `/files/${id}/write`, { session: 's1', writes: [update('elements/e4', { text: 'ifMatch 写' }, e4), { op: 'set', path: 'board/inks', data: { colors: { a: '#fff' } } }] }), env.exact);
  await golden.check('snapshot.after', await env.svc('GET', `/files/${id}/snapshot`), env.exact);
  await golden.check('write.errors', {
    conflict: await env.svc('POST', `/files/${id}/write`, { session: 's1', writes: [update('elements/e4', { text: 'x' }, e4)] }),
    missingUpdate: await env.svc('POST', `/files/${id}/write`, { session: 's1', writes: [update('elements/ghost', { text: 'x' })] }),
    badOp: await env.svc('POST', `/files/${id}/write`, { session: 's1', writes: [{ op: 'nonsense', path: 'elements/e3' }] }),
    badPath: await env.svc('POST', `/files/${id}/write`, { session: 's1', writes: [{ op: 'delete', path: 'whatever' }] }),
    notArray: await env.svc('POST', `/files/${id}/write`, { session: 's1', writes: 'x' }),
    badWriteId: await env.svc('POST', `/files/${id}/write`, { session: 's1', writeId: '', writes: [] }),
    notElement: await env.svc('POST', `/files/${id}/write`, { session: 's1', writes: [{ op: 'set', path: 'elements/n9', data: { type: 'nonsense' } }] }),
    unknownFile: await env.svc('POST', `/files/${'0'.repeat(24)}/write`, { session: 's1', writes: [] }),
    badId: await env.svc('GET', '/files/zz/snapshot'),
  }, env.exact);
});

test('files /events：事件流按行输出（先 ping、续不上发 reset），人的写、规整、批注、投递、写回、外部改动和冲突各是什么事件；补发和续不上', async (t) => {
  const env = await baselineEnv(t);
  const { id } = env;
  const open = async (query = '') => {
    const controller = new AbortController();
    const response = await request(env.handler, 'GET', `/files/${id}/events${query}`, undefined, { signal: controller.signal });
    const stream = readEvents(response, controller);
    t.after(() => stream.close());
    return { response, stream };
  };
  const live = await open();
  await waitFor(() => live.stream.events.length === 1, 'reset');
  const epoch = live.stream.events[0].epoch;
  // 连接建立时一定先发的第一个 ping 整体比；之后的心跳和冲刷 ping 受调度影响，不比个数和位置。
  const head = ({ response, stream }) => ({ status: response.status, headers: Object.fromEntries(response.headers), firstEvent: stream.raw[0] });
  await golden.check('events.head', { ...head(live), events: live.stream.events.slice(0, 1) }, env.exact);

  await env.svc('POST', `/files/${id}/write`, { session: 's1', origin: 'page-1', writes: [update('elements/e3', { text: '人改的' }), { op: 'set', path: 'elements/a9', data: { type: 'arrow', from: 'e3', to: 'ghost' } }] }); // 规整掉悬空的箭头：另推一条不带 origin 的
  const thread = (await env.svc('POST', `/files/${id}/comments/create`, { anchor: '', label: 'Whole board', text: '看看' })).body.thread;
  await env.svc('POST', `/files/${id}/comments/send`, { thread: thread.id, session: 's1' });
  await env.svc('POST', `/files/${id}/ask`, { session: 's1', request: { text: '排整齐' } });
  await env.buffer.flush(id);
  await env.svc('POST', `/files/${id}/write`, { session: 's1', writes: [update('elements/e4', { text: '没写回的' })] });
  await editFile(env, (value) => { // 外部改了 e4（和内存里没写回的冲突，以文件为准）和 e8
    value.items.find((item) => item.id === 'e4').text = '外部的';
    value.items.find((item) => item.id === 'e8').text = '外部改的 e8';
  });
  await waitFor(() => live.stream.events.filter((event) => event.type === 'saved').length >= 2, '外部改动合并后的 saved');
  await golden.check('events.all', live.stream.events.slice(1), { ...env.exact, [thread.id]: '<THREAD>' });
  const all = live.stream.events.slice(1); // 去掉开头的 reset（不占序号）

  // 补发：带 epoch 和 since 重连，收到 since 之后的事件；续不上（纪元不同、since 太新）发 reset。
  const replay = await open(`?since=3&epoch=${epoch}`);
  await waitFor(() => replay.stream.events.length === all.filter((event) => event.seq > 3).length, '补发');
  await golden.check('events.replay', { ...head(replay), events: replay.stream.events }, { ...env.exact, [thread.id]: '<THREAD>' });
  assert.deepEqual(replay.stream.events, all.filter((event) => event.seq > 3));
  assert.ok(replay.stream.events.length > 3 && replay.stream.types[0] === 'ping', '补发的是 since 之后的事件，先发一个 ping');
  const wrongEpoch = await open(`?since=3&epoch=${'0'.repeat(16)}`);
  await waitFor(() => wrongEpoch.stream.events.length === 1, '换纪元');
  await golden.check('events.reset', { ...head(wrongEpoch), events: wrongEpoch.stream.events }, env.exact);
  const tooNew = await open(`?since=${all.at(-1).seq + 5}&epoch=${epoch}`);
  await waitFor(() => tooNew.stream.events.length === 1, '太新');
  assert.equal(tooNew.stream.events[0].type, 'reset');
  await golden.check('events.errors', {
    unknownFile: await env.svc('GET', `/files/${'0'.repeat(24)}/events`),
  }, env.exact);
});

test('files /comments、/comments/<动作>：列出；创建、回复、改、表情、已处理、重新打开、拖动、删除、发给会话；失败的回答', async (t) => {
  const env = await baselineEnv(t);
  const { id } = env;
  const post = (action, body) => env.svc('POST', `/files/${id}/comments/${action}`, body);
  await golden.check('comments.empty', await env.svc('GET', `/files/${id}/comments`), env.exact);
  const created = await post('create', { anchor: '#wb-e3', label: 'Shape "e3"', detail: '数据库形状', location: { x: 40, y: 170, ids: ['e3'] }, text: '这个改成红色', to: ['Agent'] });
  const thread = created.body.thread;
  const message = thread.messages[0].id;
  const exact = { ...env.exact, [thread.id]: '<THREAD>', [message]: '<MESSAGE>' };
  await golden.check('comments.create', created, exact);
  await golden.check('comments.reply', await post('reply', { thread: thread.id, text: '再加个边框' }), exact);
  await golden.check('comments.edit', await post('edit', { thread: thread.id, message, text: '这个改成深红色', to: ['Agent', '别人'] }), exact);
  await golden.check('comments.react', await post('react', { thread: thread.id, message, emoji: '👍', on: true }), exact);
  await golden.check('comments.react.off', await post('react', { thread: thread.id, message, emoji: '👍', on: false }), exact);
  await golden.check('comments.resolve', await post('resolve', { thread: thread.id, resolved: true }), exact);
  await golden.check('comments.reopen', await post('resolve', { thread: thread.id, resolved: false }), exact);
  await golden.check('comments.move', await post('move', { thread: thread.id, anchor: '#wb-e4', location: { x: 320, y: 170, ids: ['e4'] }, from: '#wb-e3' }), exact);
  await golden.check('comments.send', await post('send', { thread: thread.id, session: 's1', to: 's2' }), exact);
  await golden.check('comments.list', await env.svc('GET', `/files/${id}/comments`), exact);
  const other = (await post('create', { anchor: '', label: 'Whole board', text: '另一条' })).body.thread;
  await golden.check('comments.remove.message', await post('remove', { thread: thread.id, message: thread.messages[0].id }), exact);
  await golden.check('comments.remove', await post('remove', { thread: other.id }), { ...exact, [other.id]: '<OTHER>' });
  await golden.check('comments.errors', {
    emptyText: await post('create', { anchor: '', label: 'x', text: '  ' }),
    badAnchor: await post('create', { anchor: 1, label: 'x', text: 'x' }),
    badLocation: await post('create', { anchor: '', label: 'x', location: 'x', text: 'x' }),
    badRecipients: await post('create', { anchor: '', label: 'x', text: 'x', to: 'x' }),
    missingThread: await post('reply', { thread: 't-000000000000', text: 'x' }),
    missingMessage: await post('edit', { thread: thread.id, message: 'm-000000000000', text: 'x' }),
    badEmoji: await post('react', { thread: thread.id, message, emoji: '', on: true }),
    moveConflict: await post('move', { thread: thread.id, anchor: '#wb-e5', from: '#wb-e3' }),
    sendNoSession: await post('send', { thread: thread.id }),
    sendToUnknown: await post('send', { thread: thread.id, session: 's1', to: 'nobody' }),
    unknownAction: await post('explode', { thread: thread.id }),
    unknownFile: await env.svc('POST', `/files/${'0'.repeat(24)}/comments/create`, { anchor: '', label: 'x', text: 'x' }),
    notObject: await env.svc('POST', `/files/${id}/comments/create`, undefined),
    listUnknownFile: await env.svc('GET', `/files/${'0'.repeat(24)}/comments`),
  }, exact);
});

test('files /ask、/deliveries：问 agent（送到、没送到、请求太大）、按投递编号重发；每个线程最近一次投递和最近一次提问', async (t) => {
  const env = await baselineEnv(t, { tell: (session) => (session === 's3' ? { told: false } : { told: true }) });
  const { id } = env;
  await golden.check('deliveries.empty', await env.svc('GET', `/files/${id}/deliveries`), env.exact);
  const thread = (await env.svc('POST', `/files/${id}/comments/create`, { anchor: '', label: 'Whole board', text: '看看' })).body.thread;
  const exact = { ...env.exact, [thread.id]: '<THREAD>' };
  await env.svc('POST', `/files/${id}/comments/send`, { thread: thread.id, session: 's1' });
  await env.svc('POST', `/files/${id}/comments/send`, { thread: thread.id, session: 's1', to: 's3' }); // 没送到
  await golden.check('ask.ok', await env.svc('POST', `/files/${id}/ask`, { session: 's1', request: { title: '整理布局', text: '把三个形状排整齐', context: { ids: ['e3', 'e4'] } } }), exact);
  await golden.check('ask.notTold', await env.svc('POST', `/files/${id}/ask`, { session: 's1', to: 's3', request: { text: '没送到的请求' } }), exact);
  await golden.check('ask.tooLarge', await env.svc('POST', `/files/${id}/ask`, { session: 's1', request: { text: '看看这些', context: { selection: 'x'.repeat(MAX_ASK_BYTES) } } }), exact);
  await golden.check('ask.errors', {
    noText: await env.svc('POST', `/files/${id}/ask`, { session: 's1', request: { text: ' ' } }),
    noRequest: await env.svc('POST', `/files/${id}/ask`, { session: 's1' }),
    noSession: await env.svc('POST', `/files/${id}/ask`, { request: { text: 'x' } }),
    unknownSession: await env.svc('POST', `/files/${id}/ask`, { session: 's1', to: 'nobody', request: { text: 'x' } }),
    noDelivery: await env.svc('POST', `/files/${id}/ask`, { session: 's1', delivery: 'd-000000000000' }),
    unknownFile: await env.svc('POST', `/files/${'0'.repeat(24)}/ask`, { session: 's1', request: { text: 'x' } }),
  }, exact);
  await golden.check('deliveries.list', await env.svc('GET', `/files/${id}/deliveries`), exact);
  const sent = (await env.svc('POST', `/files/${id}/ask`, { session: 's1', request: { text: '第二次问' } }));
  assert.equal(sent.status, 200);
  const resendable = (await env.svc('GET', `/files/${id}/deliveries`)).body.ask;
  await golden.check('deliveries.resendable', { ask: resendable, told: env.mock.told.length }, exact);
  await golden.check('ask.resend', await env.svc('POST', `/files/${id}/ask`, { session: 's1', delivery: resendable.id }), exact);
  await golden.check('deliveries.afterResend', await env.svc('GET', `/files/${id}/deliveries`), exact);
  await golden.check('deliveries.unknownFile', await env.svc('GET', `/files/${'0'.repeat(24)}/deliveries`), exact);
});

test('files /history：版本列表（全部、只看一个会话）、读某一版（整块和哈希）、一版里一个文档的前后、恢复（整版、只恢复几个文档）；失败的回答', async (t) => {
  const env = await baselineEnv(t);
  const { id } = env;
  const head = await seedHistory(env);
  const post = (path, body) => env.svc('POST', `/files/${id}/history${path}`, body);
  await golden.check('history.list', await post('', { session: 's1', scope: 'all' }), env.exact);
  await golden.check('history.list.default', await post('', {}), env.exact);
  await golden.check('history.list.session', await post('', { session: 's1', scope: 'session' }), env.exact);
  await golden.check('history.list.sessionOther', await post('', { session: 's2', scope: 'session' }), env.exact);
  await golden.check('history.version', await env.svc('GET', `/files/${id}/history/6`), env.exact);
  await golden.check('history.version.head', await env.svc('GET', `/files/${id}/history/${head}`), env.exact);
  await golden.check('history.diff', {
    added: await post('/diff', { version: 6, path: 'elements/n1' }),
    edited: await post('/diff', { version: 3, path: 'elements/e3' }),
    editedTooLong: await post('/diff', { version: 4, path: 'elements/e8' }),
    deleted: await post('/diff', { version: 8, path: 'elements/n2' }),
    meta: await post('/diff', { version: 8, path: 'board/meta' }),
    unchanged: await post('/diff', { version: 8, path: 'elements/e1' }),
    external: await post('/diff', { version: 9, path: 'elements/e2' }),
  }, env.exact);
  await golden.check('history.restore.paths', await post('/restore', { session: 's1', version: 1, paths: ['elements/e3', 'elements/e4'] }), env.exact);
  await golden.check('history.restore.whole', await post('/restore', { session: 's2', version: 3 }), env.exact);
  await golden.check('history.restore.same', await post('/restore', { session: 's2', version: 3 }), env.exact);
  await golden.check('history.list.afterRestore', await post('', { session: 's1', scope: 'all' }), env.exact);
  await golden.check('history.errors', {
    missingVersion: await env.svc('GET', `/files/${id}/history/99`),
    notNumber: await env.svc('GET', `/files/${id}/history/abc`),
    diffMissing: await post('/diff', { version: 99, path: 'elements/e1' }),
    restoreMissing: await post('/restore', { session: 's1', version: 99 }),
    restoreBadPaths: await post('/restore', { session: 's1', version: 1, paths: ['board/inks'] }),
    restoreNotArray: await post('/restore', { session: 's1', version: 1, paths: 'x' }),
    unknownFile: await env.svc('POST', `/files/${'0'.repeat(24)}/history`, {}),
    unknownRoute: await post('/nowhere', {}),
  }, env.exact);
});

test('boards 服务：示例白板、上次打开（记下、读回、清掉、换了工作目录）、能发批注的会话；失败的回答', async (t) => {
  const env = await baselineEnv(t, { open: false });
  await writeFile(`${env.workspace}/sub.txt`, 'x');
  await golden.check('boards.sample', await env.boardsSvc('/sample', { session: 's1' }), env.exact);
  await golden.check('boards.sample.again', await env.boardsSvc('/sample', { session: 's1' }), env.exact);
  await golden.check('boards.last.none', await env.boardsSvc('/last', { session: 's1' }), env.exact);
  const { id } = await env.buffer.open({ session: 's1', path: 'sample.board.json' });
  await golden.check('boards.remember', await env.boardsSvc('/remember', { session: 's1', id }), env.exact);
  await golden.check('boards.last', await env.boardsSvc('/last', { session: 's1' }), env.exact);
  const other = await baselineEnv(t, { open: false });
  env.mock.threads.s1 = workspaceOf(other.workspace);
  await golden.check('boards.last.otherWorkspace', await env.boardsSvc('/last', { session: 's1' }), env.exact);
  env.mock.threads.s1 = workspaceOf(env.workspace);
  await golden.check('boards.forget', await env.boardsSvc('/forget', { session: 's1' }), env.exact);
  await golden.check('boards.last.afterForget', await env.boardsSvc('/last', { session: 's1' }), env.exact);
  const exact = { ...env.exact, [id]: '<FILE_ID>' };
  await golden.check('boards.sessions', await env.boardsSvc('/sessions', { session: 's1', id }), exact);
  env.mock.coda.list = async () => { throw new Error('平台不支持'); };
  await golden.check('boards.sessions.unlisted', await env.boardsSvc('/sessions', { session: 's1', id }), exact);
  await golden.check('boards.errors', {
    noSession: await env.boardsSvc('/files', {}),
    unknownSession: await env.boardsSvc('/files', { session: 'nobody' }),
    rememberNoId: await env.boardsSvc('/remember', { session: 's1' }),
    sessionsUnknownFile: await env.boardsSvc('/sessions', { session: 's1', id: '0'.repeat(24) }),
    unknownRoute: await env.boardsSvc('/nowhere', { session: 's1' }),
    notObject: await env.boardsSvc('/files', undefined),
  }, exact);
  assert.equal((await request(env.boards, 'GET', '/files')).status, 404, 'GET 一律 404');
});
