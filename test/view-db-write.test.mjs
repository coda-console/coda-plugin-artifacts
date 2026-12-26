// 视图的 db 能力接真实的缓冲层（接法见 support/view-db.mjs）：写入带 ifMatch 和冲突、回执丢了重发同一批（写入编号）；
// 写入的时限（每次请求、一批的总时限，过了就停手交给编辑器重试）；读快照的时限。
import assert from 'node:assert/strict';
import { copyFile, rm } from 'node:fs/promises';
import { registerHooks } from 'node:module';
import { join } from 'node:path';
import test from 'node:test';
import { createBuffer } from '../plugin/lib/buffer.mjs';
import { createComments } from '../plugin/lib/comments.mjs';
import { filesHandler } from '../plugin/lib/service.mjs';
import { connectDb } from '../plugin/view/host/capabilities/db.mjs';
import { connectHistory } from '../plugin/view/host/capabilities/history.mjs';
import { digest } from '../plugin/view/host/capabilities/unsent-board.mjs';
import { createLiveStore } from '../vendor/open-artifacts/packages/live-store/src/engine.ts';
import { slot } from './support/kept.mjs';
import { readOps, setup, tempDir, waitFor, workspaceOf } from './support/mock-coda.mjs';
import { random } from './support/random.mjs';
import { start, textOf, within, docOf } from './support/view-db.mjs';

const hooks = registerHooks({
  resolve(name, context, next) {
    const match = /^@openartifactsai\/([^/]+)(?:\/(.+))?$/.exec(name);
    if (!match) return next(name, context);
    return next(new URL(`../vendor/open-artifacts/packages/${match[1]}/src/${match[2] ?? 'index'}.ts`, import.meta.url).href, context);
  },
});
const { settleWrite } = await import('../vendor/open-artifacts/packages/whiteboard-core/src/settle.ts');
const { createLiveBoardDocument } = await import('../vendor/open-artifacts/packages/whiteboard-core/src/sync/live-board.ts');
hooks.deregister();

test('人的写：update 不带 ifMatch，按字段合并、后写的赢；set、delete 带 ifMatch，模块里先变了就以 conflict 失败，记下现在的哈希后重试成功', async (t) => {
  const { db, agent, net, buffer, id, reported } = await start(t);
  // 断开事件流，这一页听不到 agent 的改动。
  net.blocked = true;
  net.drop();
  // agent 改了 e3 的文字，人改同一个文档的颜色：不带 ifMatch，两边都保住。
  await agent('elements/e3', 'agent 先改的');
  await db.capability.write([{ op: 'update', path: 'elements/e3', patch: { color: 'yellow' } }]);
  assert.equal('ifMatch' in net.writes.at(-1).writes[0], false);
  assert.deepEqual(await db.capability.get('elements/e3').then(({ text, color }) => [text, color]), ['agent 先改的', 'yellow']);
  // 两边改同一个字段：人的后到，人的赢。
  await agent('elements/e4', 'agent 改的');
  await db.capability.write([{ op: 'update', path: 'elements/e4', patch: { text: '人改的' } }]);
  assert.equal(await textOf(db, 'elements/e4'), '人改的');
  // set 照旧带 ifMatch：模块里先变了就 conflict。
  await agent('elements/e5', 'agent 又改了');
  const replace = [{ op: 'set', path: 'elements/e5', data: { type: 'shape', x: 0, y: 0, w: 100, h: 100, text: '整个换掉' } }];
  const error = await db.capability.write(replace).then(() => null, (failure) => failure);
  assert.equal(error?.name, 'ArtifactError');
  assert.equal(error.code, 'conflict');
  const actual = (await buffer.snapshot(id)).documents.find((doc) => doc.path === 'elements/e5').sha256;
  assert.deepEqual(error.paths.map(({ path, actual: hash }) => [path, hash]), [['elements/e5', actual]]);
  // 外壳收到的：冲突是暂时性的，不算搁置。
  assert.deepEqual(reported.filter((event) => event.type === 'write-failed').map(({ paths, parked }) => [paths, parked]), [[['elements/e5'], false]]);
  await db.capability.write(replace);
  assert.equal(net.writes.at(-1).writes[0].ifMatch, actual);
  assert.equal(await textOf(db, 'elements/e5'), '整个换掉');
  // 新元素：没见过，不带 ifMatch；同一批里的 update 都不带。
  await db.capability.write([
    { op: 'set', path: 'elements/n1', data: { type: 'text', x: 0, y: 0, text: '新的' } },
    { op: 'update', path: 'elements/e4', patch: { text: '一' } },
    { op: 'update', path: 'elements/e4', patch: { text: '二' } },
  ]);
  assert.deepEqual(net.writes.at(-1).writes.map((write) => 'ifMatch' in write), [false, false, false]);
  // agent 删了的文档，人还在改：按契约以 not_found 失败（编辑器认作被删了），不把补丁当成新文档写进去。
  await buffer.write(id, [{ op: 'delete', path: 'elements/e8' }], { actor: 'agent' });
  const gone = await db.capability.write([{ op: 'update', path: 'elements/e8', patch: { text: '还在改' } }]).then(() => null, (failure) => failure);
  assert.equal(gone?.code, 'not_found');
  assert.equal(await db.capability.get('elements/e8'), null);
  net.blocked = false;
  // 模块拒收（invalid）：编辑器搁置这一条，外壳收到 parked 和这批的路径。
  const bad = await db.capability.write([{ op: 'set', path: 'elements/bad', data: { type: '不认识' } }]).then(() => null, (failure) => failure);
  assert.equal(bad?.code, 'invalid');
  assert.deepEqual(reported.filter((event) => event.type === 'write-failed').map(({ paths, parked }) => [paths, parked]).at(-1), [['elements/bad'], true]);
  // 模块不认这个文件编号了（not_found）：当 unavailable 交给编辑器，让它稍后重试，而不是当元素被删了。
  net.rewrite = (path) => path.replace(id, '0'.repeat(24));
  const lost = await db.capability.write([{ op: 'update', path: 'elements/e3', patch: { text: '模块不认了' } }]).then(() => null, (failure) => failure);
  net.rewrite = (path) => path;
  assert.equal(lost?.code, 'unavailable');
});

test('agent 加元素的同时人改层级：模块合并 order，两边都保住', async (t) => {
  const { db, net, buffer, id } = await start(t);
  const order = (await db.capability.get('board/meta')).order;
  // 这一页听不到 agent 的改动：它手里的 order 没有 n1。
  net.blocked = true;
  net.drop();
  const meta = (await buffer.snapshot(id)).documents.find((doc) => doc.path === 'board/meta');
  await buffer.write(id, [
    { op: 'set', path: 'elements/n1', data: { type: 'text', x: 0, y: 900, text: 'agent 加的' }, ifMatch: null },
    { op: 'update', path: 'board/meta', patch: { order: [order[0], 'n1', ...order.slice(1)] }, ifMatch: meta.sha256 },
  ], { actor: 'agent', session: 's1' });
  // 人把 e3 提到最上层（放到最后）。
  const moved = [...order.filter((one) => one !== 'e3'), 'e3'];
  await db.capability.write([{ op: 'update', path: 'board/meta', patch: { order: moved } }]);
  const merged = (await buffer.snapshot(id)).documents.find((doc) => doc.path === 'board/meta').data.order;
  assert.equal(merged.at(-1), 'e3', '人调的层级');
  assert.ok(merged.includes('n1'), 'agent 加的元素还在顺序里');
  assert.equal(merged[merged.indexOf('n1') - 1], order[0], 'n1 留在原来的相对位置（紧跟着它在 agent 那边的前一个）');
  assert.deepEqual(merged.filter((one) => one !== 'n1'), moved);
  // 回执里是合并后的 order：这一页随之跟上。
  assert.deepEqual((await db.capability.get('board/meta')).order, merged);
});

// 第六块评审 #2（issue #1）：回执丢了，编辑器重试时这一页按那时知道的哈希重算 ifMatch，会把这批的旧值盖到之后 agent 的改动上。
test('回执丢了：原样重发同一批（同一写入编号、同样的 ifMatch），模块交回原来的回执，不盖掉之后别人的改动', async (t) => {
  const { db, net, agent, buffer, id } = await start(t);
  // 第一次写进了模块，回执在路上丢了；这期间 agent 改了同一字段。
  net.loseReceipt = () => agent('elements/e3', 'agent 后改的');
  const receipt = await db.capability.write([{ op: 'update', path: 'elements/e3', patch: { text: '人改的' } }]);
  assert.equal(receipt.documents['elements/e3'].text, '人改的'); // 原来的回执
  assert.equal(net.writes.length, 2);
  assert.deepEqual(net.writes[1], net.writes[0]);
  assert.match(net.writes[0].writeId, /^view-.+-1$/);
  assert.equal((await buffer.snapshot(id)).documents.find((doc) => doc.path === 'elements/e3').data.text, 'agent 后改的');
  assert.equal(await textOf(db, 'elements/e3'), 'agent 后改的');
  // 之后的写是新的一批、新的编号。
  await db.capability.write([{ op: 'update', path: 'elements/e4', patch: { text: '下一批' } }]);
  assert.match(net.writes.at(-1).writeId, /^view-.+-2$/);
  // 新建的元素没见过、不带 ifMatch：回执丢了的重放只靠写入编号挡住。
  net.loseReceipt = () => agent('elements/n1', 'agent 改的');
  await db.capability.write([{ op: 'set', path: 'elements/n1', data: { type: 'text', x: 0, y: 0, text: '人新建的' } }]);
  assert.equal('ifMatch' in net.writes.at(-1).writes[0], false);
  assert.deepEqual(net.writes.at(-1), net.writes.at(-2));
  assert.equal((await buffer.snapshot(id)).documents.find((doc) => doc.path === 'elements/n1').data.text, 'agent 改的');
});

// 限时：重发不该重发的失败时，这次写永远不结束。
test('回执正文读不出（读到一半断开、解析不了）也算结果不明：同一编号原样重发，交回原来的回执，不盖掉之后别人的改动', async (t) => {
  const { db, net, agent, buffer, id } = await start(t);
  for (const how of ['cut', 'garbled']) {
    const before = net.writes.length;
    net.breakBody = { how, then: () => agent('elements/e3', `agent 后改的（${how}）`) };
    const receipt = await db.capability.write([{ op: 'update', path: 'elements/e3', patch: { text: `人改的（${how}）` } }]);
    assert.equal(receipt.documents['elements/e3'].text, `人改的（${how}）`, how); // 原来的回执
    assert.equal(net.writes.length, before + 2, how);
    assert.deepEqual(net.writes.at(-1), net.writes.at(-2), how);
    assert.equal((await buffer.snapshot(id)).documents.find((doc) => doc.path === 'elements/e3').data.text, `agent 后改的（${how}）`, how);
  }
});

test('桥接层拿自己的 502 换掉了回执：结果不明，原样重发同一批，只落地一次，不报失败', { timeout: 5000 }, async (t) => {
  const { db, net, reported, agent, buffer, id } = await start(t);
  // 模块写成之后、重发之前，别人又改了同一处：重发认出编号，不盖回去。
  net.loseReceipt = async () => (await agent('elements/e3', '别人后改的'), new Response('网关出错', { status: 502 }));
  const receipt = await db.capability.write([{ op: 'update', path: 'elements/e3', patch: { text: '改的' } }]);
  assert.equal(receipt.documents['elements/e3'].text, '改的');
  assert.equal(net.writes.length, 2);
  assert.deepEqual(net.writes[0], net.writes[1]);
  assert.deepEqual(reported.filter(({ type }) => type.startsWith('write-')).map(({ type }) => type), ['write-start', 'write-end']);
  assert.equal((await docOf(buffer, id, 'elements/e3')).text, '别人后改的');
  // 没送到模块的 502：重发就写进去了。
  net.answerWrite = () => new Response('网关出错', { status: 502 });
  await db.capability.write([{ op: 'update', path: 'elements/e4', patch: { text: '下一批' } }]);
  assert.equal((await docOf(buffer, id, 'elements/e4')).text, '下一批');
  assert.equal(net.writes.length, 4);
});

// 413（请求体太大）再发也一样，当没收下（invalid，编辑器搁置）；其余的过一会儿可能就好了（unavailable，编辑器稍后重试）。
for (const [status, code] of [[429, 'unavailable'], [413, 'invalid']]) {
  test(`不是模块的失败回答（平台拒收 ${status}）不重发：交给编辑器当 ${code}，之后的写照常发出`, { timeout: 3000 }, async (t) => {
    const { db, net } = await start(t);
    net.answerWrite = () => new Response('平台拒收', { status });
    const error = await db.capability.write([{ op: 'update', path: 'elements/e3', patch: { text: '太大' } }]).then(() => null, (failure) => failure);
    assert.equal(error?.code, code);
    assert.equal(net.writes.length, 1);
    const receipt = await db.capability.write([{ op: 'update', path: 'elements/e4', patch: { text: '下一批' } }]);
    assert.equal(receipt.documents['elements/e4'].text, '下一批');
  });
}

// 模块的版本记录里写到 `path` 的人的批（不含规整一并改的）。
async function personVersions(id, path) {
  const view = connectHistory({ id, session: 's1' });
  view.setScope('all');
  try {
    return (await view.capability.list()).versions.filter((v) => v.author.kind === 'person' && v.files.some((file) => file.path === `db/${path}`));
  } finally {
    view.close();
  }
}

// 第二次整体评审 #2：宿主无限期重发、编辑器 60 秒后另发一批，两套重试叠在一起。现在宿主只在总时限内把同一批送到，之后交给编辑器。
const tries = (net, writeId) => net.writes.filter((body) => body.writeId === writeId);

test('模块连不上超过总时限：宿主停手、以 unavailable 失败，那一批之后不再发出；编辑器重试的新一批落地一次，版本记录里没有重复的批', { timeout: 10_000 }, async (t) => {
  const { db, net, id } = await start(t, { attemptMs: 1000, limitMs: 3000 });
  net.failWrites = Infinity;
  const started = performance.now();
  const error = await db.capability.write([{ op: 'update', path: 'elements/e3', patch: { text: '断线时改的' } }]).then(() => null, (failure) => failure);
  assert.equal(error?.code, 'unavailable');
  assert.ok(performance.now() - started < 3000, `过了总时限还在重发：${Math.round(performance.now() - started)} 毫秒`);
  const abandoned = net.writes.at(-1).writeId;
  const sent = tries(net, abandoned).length;
  assert.ok(sent > 1, '时限内结果不明时重发了同一批');
  // 恢复，编辑器重试：新的一批、新的编号，落地一次；放弃的那一批没有再发出。
  net.failWrites = 0;
  const receipt = await db.capability.write([{ op: 'update', path: 'elements/e3', patch: { text: '断线时改的' } }]);
  assert.equal(receipt.documents['elements/e3'].text, '断线时改的');
  assert.notEqual(net.writes.at(-1).writeId, abandoned);
  assert.equal(tries(net, net.writes.at(-1).writeId).length, 1);
  assert.equal(tries(net, abandoned).length, sent);
  assert.equal((await personVersions(id, 'elements/e3')).length, 1);
});

test('过了总时限时中止在途的请求：一直不回答的那次被中止，不再重发；之后的写照常落地', { timeout: 10_000 }, async (t) => {
  const { db, net, id } = await start(t, { attemptMs: 60_000, limitMs: 1000 });
  net.holdWrites = 1;
  const error = await db.capability.write([{ op: 'update', path: 'elements/e3', patch: { text: '没送到' } }]).then(() => null, (failure) => failure);
  assert.equal(error?.code, 'unavailable');
  assert.equal(net.abortedWrites, 1);
  const abandoned = net.writes.at(-1).writeId;
  await db.capability.write([{ op: 'update', path: 'elements/e4', patch: { text: '下一批' } }]);
  assert.equal(tries(net, abandoned).length, 1);
  assert.equal(await textOf(db, 'elements/e4'), '下一批');
  assert.equal((await personVersions(id, 'elements/e3')).length, 0);
});

test('一次请求一直不回答：到了每次请求的时限就中止、用同一编号重发，后面排着的写照常发出、落地', { timeout: 10_000 }, async (t) => {
  const { db, net, id } = await start(t, { attemptMs: 1000, limitMs: 8000 });
  net.holdWrites = 1;
  const first = db.capability.write([{ op: 'update', path: 'elements/e3', patch: { text: '第一批' } }]);
  const second = db.capability.write([{ op: 'update', path: 'elements/e4', patch: { text: '第二批' } }]);
  const [one, two] = await Promise.all([first, second]);
  assert.equal(one.documents['elements/e3'].text, '第一批');
  assert.equal(two.documents['elements/e4'].text, '第二批');
  assert.equal(net.abortedWrites, 1);
  const [held, again] = tries(net, net.writes.find((body) => body.writes?.[0]?.path === 'elements/e3').writeId);
  assert.deepEqual(again, held);
  assert.equal((await personVersions(id, 'elements/e3')).length, 1);
  assert.equal((await personVersions(id, 'elements/e4')).length, 1);
});

test('时限内恢复：第一次进了模块、回执丢了，之后连不上两次，再恢复；一直用同一编号重发，模块只记一次', { timeout: 10_000 }, async (t) => {
  const { db, net, id } = await start(t, { attemptMs: 1000, limitMs: 8000 });
  net.loseReceipt = () => { net.failWrites = 2; };
  const receipt = await db.capability.write([{ op: 'update', path: 'elements/e3', patch: { text: '人改的' } }]);
  assert.equal(receipt.documents['elements/e3'].text, '人改的');
  const sent = tries(net, net.writes.at(-1).writeId);
  assert.equal(sent.length, 4);
  for (const body of sent) assert.deepEqual(body, sent[0]);
  assert.equal((await personVersions(id, 'elements/e3')).length, 1);
});

// 0.1.2 第 3 块 #1：编辑器的读（get、list、listing）共用的那次取快照原来没有时限，模块不回答时之后所有的读都挂在它上面。
test('读快照有时限：模块不回答时到时限中止、同时的读一起以 unavailable 结束，下一次读另发请求', { timeout: 10_000 }, async (t) => {
  const { db, net, buffer, id } = await start(t, { readMs: 200 });
  net.holdSnapshot = true;
  const from = net.snapshotAt.length;
  const first = db.capability.get('elements/e3').then(() => '读到了', (error) => error);
  const second = db.capability.listing('elements').then(() => '读到了', (error) => error);
  const outcome = await within(first, 3000);
  assert.equal(outcome?.code, 'unavailable', `读的结果：${outcome?.code ?? outcome}`);
  assert.equal((await within(second, 1000))?.code, 'unavailable');
  assert.equal(net.snapshotAt.length - from, 1, '同时的读共用一次请求');
  assert.equal(net.abortedSnapshots, 1, '到时限中止了请求');
  net.holdSnapshot = false;
  assert.equal(await within(textOf(db, 'elements/e3'), 3000), (await docOf(buffer, id, 'elements/e3')).text);
  assert.equal(net.snapshotAt.length - from, 2, '下一次读另发了请求');
});

// 评审后：事件流 reset 之后后台重取在途时，编辑器的读共用它，但读自己的时限（readMs）照样生效，不跟着后台重取的 stallMs 走。
test('事件流 reset 后后台重取在途：编辑器的读到读取时限就以 unavailable 结束，之后的读另发请求；后台重取不被打断，仍按自己的时限结束', { timeout: 10_000 }, async (t) => {
  const { db, net, reported } = await start(t, { stallMs: 3000, readMs: 150 });
  await waitFor(() => db.sync.connected, '连上');
  net.holdSnapshot = true;
  let once = true;
  net.rewrite = (path) => (once && /\/events/.test(path) ? ((once = false), path.replace(/epoch=[^&]+/, 'epoch=0000')) : path);
  const background = net.nextSnapshot();
  net.drop();
  await background; // 后台重取的请求到了，模块不回答
  const requests = net.snapshotAt.length;
  const reconnects = db.sync.reconnects;
  const disconnects = () => reported.filter((event) => event.type === 'connection' && event.connected === false).length;
  const before = disconnects(); // 断流那一下已经报过一次
  // 1. 这次读共用后台重取的请求，但到读取时限就结束，不用等后台重取的 3 秒。
  const first = await within(db.capability.get('elements/e3').then(() => '读到了', (error) => error), 1500);
  assert.equal(first?.code, 'unavailable', `读的结果：${first?.code ?? first}`);
  assert.equal(net.snapshotAt.length, requests, '读共用了在途的请求');
  assert.equal(net.abortedSnapshots, 0, '读超时不中止后台重取的请求');
  // 2. 之后的读不再占着那个在途的请求，另发一次，到读取时限也以 unavailable 结束；这一次是它自己中止的。
  const second = await within(db.capability.listing('elements').then(() => '读到了', (error) => error), 1500);
  assert.equal(second?.code, 'unavailable');
  assert.equal(net.snapshotAt.length, requests + 1, '之后的读另发了请求');
  assert.equal(net.abortedSnapshots, 1, '只中止了读自己的那次，后台重取的还在');
  assert.equal(disconnects(), before, '后台重取没有因为读超时被打断');
  assert.equal(db.sync.reconnects, reconnects, '读超时没有引出重连');
  // 3. 后台重取到自己的时限才中止，报断开、退避，之后回答了照常接上。
  await waitFor(() => net.abortedSnapshots === 2, '后台重取到自己的时限', 5000);
  await waitFor(() => disconnects() === before + 1, '报断开');
  net.holdSnapshot = false;
  await waitFor(() => db.sync.connected && db.sync.snapshots === 2, '回答了照常接上', 6000);
});

// ---- 没交上的改动：在客户端留一份底，下次打开补交（../plugin/view/host/unsent.mjs、capabilities/unsent-board.mjs） ----

const codec = { // 值就是「路径 → 文档」，只管 elements
  collections: ['elements'],
  metaPath: 'board/meta',
  decompose: (value) => new Map(Object.entries(value)),
  compose: (documents) => ({ value: Object.fromEntries(documents) }),
  replaceOnly: () => false,
  refuse: () => undefined,
};

/**
 * 一块白板、一格留底，开几页就调几次 open()：真的缓冲层、真的同步引擎。
 * net.down：写请求送不到；net.blind：快照取不到；net.deaf：写进去了、回答丢了。
 * net.asked：补交问完编号、取快照之前做一次的事；net.read：取完快照、写之前做一次的事；net.steps：补交依次做了什么。
 * net.hang(哪一步, 请求体)：补交的每个请求来问一次，回答真就悬挂（一直不回答，直到被中止）：'lost' 没到模块，'landed' 模块收下做完了，
 * 数字是中止之后过这么多毫秒模块才做（记在 net.late，等它们做完用）。net.hung：悬挂着的几个；net.reasons：悬挂的各因为什么被中止。net.writing：交给模块还没做完的写。
 * net.hold(请求体)：编辑器自己的每个写请求来问一次，等它有了结果才交给模块（还在路上），结果是 'lost' 就一直不回答。net.mute 是 Promise 时，事件流压到它落定（页面还没听说）。restart()：模块重启（页面还连着旧的，就当宿主停下了）。
 */
async function desk(t) {
  const env = await setup();
  const options = { host: env.mock.host, state: env.state, writeDelayMs: 5, idleMs: 60_000, heartbeatMs: 60_000, watchDelayMs: 20 };
  const load = () => {
    env.buffer = createBuffer(options);
    env.handler = filesHandler(env.buffer, createComments({ host: env.mock.host, state: env.state, buffer: env.buffer }), env.state);
  };
  load();
  const net = { down: false, deaf: false, blind: false, writes: [], asked: null, read: null, steps: [], hang: null, hung: 0, reasons: [], late: [], writing: 0, hold: null, mute: null, drops: [] };
  let asking = 0; // 还没答完的编号：编辑器自己这时也会取快照，不能当成补交在取
  let starting = false; // 正在连上：这时取的快照是启动那一份
  /** 这一步之前有事要做就做一次。 */
  const meanwhile = async (when) => {
    const act = net[when];
    net[when] = null;
    await act?.();
  };
  /** 一直不回答，直到被中止。 */
  const hanging = (signal) => new Promise((_, reject) => {
    net.hung += 1;
    const stop = () => {
      net.hung -= 1;
      net.reasons.push(signal.reason.message);
      reject(signal.reason);
    };
    if (signal?.aborted) stop();
    else signal?.addEventListener('abort', stop, { once: true });
  });
  const real = globalThis.fetch;
  globalThis.fetch = async (url, init = {}) => {
    const path = String(url).slice('coda-view://service/files/'.length);
    const writing = path.endsWith('/write');
    if ((writing && net.down) || (net.blind && path.endsWith('/snapshot'))) throw new TypeError('Failed to fetch');
    const request = new Request(`http://service/${path}`, init);
    const body = writing ? JSON.parse(init.body) : null;
    if (writing) net.writes.push(body);
    const step = body?.origin?.startsWith('unsent-') ? (body.writes[0].path === 'elements/unsent-probe' ? '问' : '写')
      : path.endsWith('/snapshot') && net.steps.at(-1) === '问' && asking === 0 && !starting ? '取' : null;
    if (step && net.steps.at(-1) !== step) net.steps.push(step);
    if (step === '取') await meanwhile('asked');
    if (step === '写') await meanwhile('read');
    if (step === '问') asking += 1;
    const handle = (signal = new AbortController().signal) => {
      if (writing) net.writing += 1;
      return env.handler(request, { caller: { local: true }, signal }).finally(() => {
        if (writing) net.writing -= 1;
      });
    };
    const answered = async () => {
      const how = step ? net.hang?.(step, body) : writing && await net.hold?.(body);
      if (!how) return handle(init.signal);
      if (how === 'landed') await handle();
      return hanging(init.signal).finally(() => {
        if (typeof how === 'number') net.late.push(new Promise((resolve) => setTimeout(resolve, how)).then(() => handle()));
      });
    };
    const answer = await answered().finally(() => {
      if (step === '问') asking -= 1;
    });
    init.signal?.throwIfAborted(); // 页面没了：等着的请求当场中止，不会接着往下做
    if (writing && net.deaf) throw new TypeError('Failed to fetch');
    if (!/\/events(\?|$)/.test(path) || !answer.ok) return answer;
    return new Response(answer.body.pipeThrough(new TransformStream({
      start(stream) {
        net.drops.push(() => stream.error(new TypeError('断了')));
      },
      async transform(chunk, stream) {
        await net.mute;
        stream.enqueue(chunk);
      },
    })), answer);
  };
  const { id } = await env.buffer.open({ session: 's1', path: 'board.board.json' });
  const client = slot();
  const pages = [];
  t.after(async () => {
    for (const page of pages) page.die();
    await new Promise((resolve) => setTimeout(resolve, 20));
    globalThis.fetch = real;
    await env.buffer.close();
  });
  return {
    net, client, id,
    /** 一页：`session` 的会话。die() 是页面被换掉，之后它什么都做不了。 */
    async open(session = 's1', { limitMs = 2000, attemptMs = 300, id: file = id, board = false, ...timing } = {}) {
      const { unsent, told, coda } = client.page();
      unsent.opened(file, session);
      const reported = [];
      starting = true;
      const db = await connectDb({ id: file, session, report: (event) => reported.push(event), unsent, attemptMs, limitMs, ...timing }).finally(() => {
        starting = false;
      });
      // 留底时照写进文件的样子记，和编辑器接 db 时一样（whiteboard-editor/src/services/sync.ts）。
      const transport = { ...db.capability, unsent: (changes) => db.capability.unsent(changes, settleWrite) };
      const live = board ? createLiveBoardDocument({ transport }) : createLiveStore({ transport, codec, initial: {} }); // board：照真白板接，先后（board/meta）也管
      await waitFor(() => live.getSnapshot().loadState === 'live', '编辑器载入');
      let dead = false;
      const page = {
        db, live, unsent, told, reported,
        type: (name, patch) => live.commit({ ...live.value(), [`elements/${name}`]: { ...live.value()[`elements/${name}`], ...patch } }),
        remove(name) {
          const { [`elements/${name}`]: _, ...rest } = live.value();
          live.commit(rest);
        },
        /** 页面要走：先发，再存。 */
        leave() {
          live.flush();
          unsent.leave();
        },
        die() {
          if (dead) return;
          dead = true;
          coda.setState = () => {};
          live.dispose();
          db.close();
        },
      };
      pages.push(page);
      return page;
    },
    async restart() {
      await env.buffer.close();
      load();
      await env.buffer.open({ session: 's1', path: 'board.board.json' });
    },
    /** 模块不再认这个文件了：视图重连时收到 not_found，停止同步。 */
    async gone(page) {
      await rm(env.file);
      await env.buffer.close();
      load();
      for (const drop of net.drops.splice(0)) drop();
      await waitFor(() => page.db.sync.gone !== null, '停止同步', 8000);
    },
    /** 会话 s1 换到另一个工作目录，那里有一份内容一样、名字也一样的白板。回答它的文件编号。 */
    async move() {
      const there = await tempDir('coda-artifacts-ws-');
      await copyFile(env.file, join(there, 'board.board.json'));
      env.mock.threads.s1 = workspaceOf(there);
      return (await env.buffer.open({ session: 's1', path: 'board.board.json' })).id;
    },
    ops: () => readOps(env.state, id),
    now: (name, file = id) => docOf(env.buffer, file, `elements/${name}`),
    meta: () => docOf(env.buffer, id, 'board/meta'),
    version: async () => (await env.buffer.snapshot(id)).version,
    agent: (name, data, op = 'update') => env.buffer.write(id, [{ op, path: `elements/${name}`, [op === 'set' ? 'data' : 'patch']: data }], { actor: 'agent' }),
    drop: (name) => env.buffer.write(id, [{ op: 'delete', path: `elements/${name}` }], { actor: 'agent' }),
  };
}
/** 等这一页把上次留下的都补交完。 */
const recovered = (page, count = 1) => waitFor(() => page.told.length >= count, '补交完');
const NOTE = { type: 'text', x: 0, y: 900, text: '刚写的' };

test('同一个会话换了工作目录：没交上的不补到那边同名的白板里；回到原来那份才补', { timeout: 20_000 }, async (t) => {
  const d = await leftBehind(t);
  const there = await d.move();
  assert.notEqual(there, d.id);
  const before = await d.now('e3', there);
  const other = await d.open('s1', { id: there });
  await new Promise((resolve) => setTimeout(resolve, 200));
  assert.deepEqual([await d.now('e3', there), other.told, d.client.entries().length], [before, [], 1]);
  other.die();
  await recovered(await d.open('s1'));
  assert.deepEqual([(await d.now('e3')).text, await d.now('e3', there), d.client.kept], ['人改的', before, null]);
});

test('攒着还没发，页面就没了：下次打开补上，别人看得到；补上后不再留着', { timeout: 20_000 }, async (t) => {
  const d = await desk(t);
  const page = await d.open();
  page.type('n1', NOTE);
  page.type('e3', { text: '人改的' });
  page.remove('e8');
  await waitFor(() => d.client.entries()[0]?.steps.length >= 3, '留了底');
  assert.equal(d.net.writes.length, 0, '一个写请求都没发出去');
  page.die();
  await d.restart();
  const next = await d.open();
  await recovered(next);
  assert.deepEqual([(await d.now('n1')).text, (await d.now('e3')).text, await d.now('e8')], ['刚写的', '人改的', null]);
  assert.deepEqual(next.told, [{ id: d.id, restored: next.told[0].restored, lost: 0, stuck: null }]);
  assert.ok(next.told[0].restored >= 3);
  await waitFor(() => next.live.value()['elements/n1']?.text === '刚写的', '编辑器也看得到');
  assert.equal(d.client.kept, null);
});

test('人选了放弃再换文件：卸下时最后那几处不再送出去，底也清了，下次打开不会补回来', { timeout: 20_000 }, async (t) => {
  const d = await desk(t);
  const page = await d.open();
  page.type('e3', { text: '不要了' });
  await waitFor(() => d.client.entries()[0]?.steps.length >= 1, '留了底');
  page.unsent.discard(d.id);
  page.leave();
  await page.live.flush().catch(() => {});
  page.db.close();
  await new Promise((resolve) => setTimeout(resolve, 50));
  assert.equal(d.net.writes.length, 0);
  assert.equal(d.client.kept, null);
  const next = await d.open();
  await new Promise((resolve) => setTimeout(resolve, 100));
  assert.deepEqual(next.told, []);
  assert.notEqual((await d.now('e3')).text, '不要了');
});

/** 换文件时放弃、放一边，换过去打不开，同一页马上又接上这块白板。卸下的顺序照页面：编辑器先发、收摊，再关能力。 */
async function switchedBack(t, d, page) {
  page.unsent.discard(d.id, { aside: true });
  page.leave();
  page.live.dispose();
  page.db.close();
  page.unsent.opened(d.id, 's1');
  const db = await connectDb({ id: d.id, session: 's1', report: () => {}, unsent: page.unsent, attemptMs: 1000, limitMs: 2000 });
  t.after(() => db.close());
  page.unsent.arrived(d.id);
}

test('放弃放一边、没换成退回来：在途没到的和还没发的都补上，各写一次，底清掉', { timeout: 20_000 }, async (t) => {
  const d = await desk(t);
  const page = await d.open('s1', { attemptMs: 1000 });
  d.net.hold = () => {
    d.net.hold = null;
    return 'lost';
  };
  page.type('e3', { text: '在途的' });
  await waitFor(() => d.net.writes.length === 1, '第一批在路上');
  page.type('e4', { text: '还没发的' });
  await waitFor(() => d.client.entries()[0]?.steps.length === 2, '两处都留了底');
  await switchedBack(t, d, page);
  await recovered(page);
  assert.deepEqual([(await d.now('e3')).text, (await d.now('e4')).text], ['在途的', '还没发的']);
  assert.deepEqual(page.told.map(({ stuck }) => stuck), [null]);
  const written = (await d.ops()).map((line) => JSON.stringify(line));
  for (const words of ['在途的', '还没发的']) assert.equal(written.filter((line) => line.includes(words)).length, 1, words);
  assert.equal(d.client.kept, null);
});

// 白板的 update 不带 ifMatch：补交要是跑在在途那批前面，旧的写晚到会把后打的字改回去。
test('放弃放一边、没换成退回来：在途那批有了结果才补交，后打的字不被它盖掉', { timeout: 20_000 }, async (t) => {
  const d = await desk(t);
  const page = await d.open('s1', { attemptMs: 10_000, limitMs: 20_000 });
  let release;
  let answered = false;
  d.net.hold = () => {
    d.net.hold = null;
    return new Promise((resolve) => {
      release = () => {
        answered = true;
        resolve();
      };
    });
  };
  const asked = []; // 补交的每个请求发出时，在途那批有没有结果
  d.net.hang = () => {
    asked.push(answered);
  };
  page.type('e3', { text: '在途的旧字' });
  await waitFor(() => d.net.writes.length === 1, '第一批在路上');
  page.type('e3', { text: '后打的新字' });
  await waitFor(() => JSON.stringify(d.client.entries()).includes('后打的新字'), '留了底');
  await switchedBack(t, d, page);
  await new Promise((resolve) => setTimeout(resolve, 200));
  release();
  await recovered(page);
  assert.equal(asked[0], true, '在途那批还没结果就问了');
  assert.equal((await d.now('e3')).text, '后打的新字');
  assert.deepEqual(page.told.map(({ stuck }) => stuck), [null]);
  assert.equal(d.client.kept, null);
});

/** 视图自己发的、写到 e3 的请求照 `how` 办：'landed' 进了模块、回答丢了（只头一次进），'never' 一次都没到；`tried` 记每次的编号。恢复用 heal()。 */
function cutE3(how) {
  const inner = globalThis.fetch;
  const tried = [];
  globalThis.fetch = async (url, init) => {
    const body = init?.body && String(url).endsWith('/write') ? JSON.parse(init.body) : null;
    if (!body?.origin.startsWith('view-') || !body.writes.some((write) => write.path === 'elements/e3')) return inner(url, init);
    tried.push(body.writeId);
    if (how === 'landed' && tried.length === 1) await inner(url, init);
    throw new TypeError('Failed to fetch');
  };
  return { tried, heal: () => { globalThis.fetch = inner; } };
}
/** 版本记录里人把字写成 `words` 的有几次。 */
const written = async (d, words) => (await d.ops()).filter((line) => line.actor === 'person' && line.after?.text === words).length;

// 结果不明、等着原样再交的那批，人选了放弃以后一次也不能再发；没换成、退回原来的文件，它和排在后面的照常补上。
for (const [when, limitMs, gaveUp] of [['视图已经放弃、编辑器等着原样再交', 150, true], ['视图正在两次尝试之间', 20_000, false]]) {
  for (const [how, byAgent] of [['landed', true], ['never', false]]) {
    test(`${when}时选了放弃，退回来：之后不再发；${byAgent ? '进过模块、后来助手改过的不被盖掉' : '没到过模块的补上，只写一次'}`, { timeout: 20_000 }, async (t) => {
      const d = await desk(t);
      const page = await d.open('s1', { attemptMs: 60, limitMs });
      const wire = cutE3(how);
      page.type('e3', { text: '结果不明的' });
      page.live.flush();
      await waitFor(() => (gaveUp ? page.reported.some((event) => event.type === 'write-failed') : wire.tried.length > 0), '前一批结果不明');
      // 发出去了不等于进了模块：机器忙时模块还没执行，助手先改，晚到的那一笔就盖在上面。
      if (how === 'landed') await waitFor(async () => (await d.now('e3')).text === '结果不明的', '前一批进了模块');
      if (byAgent) await d.agent('e3', { text: '助手后改' });
      page.type('e4', { text: '排在后面的' });
      page.unsent.discard(d.id, { aside: true });
      const sent = wire.tried.length;
      page.live.retry(); // 编辑器催它原样再交
      await new Promise((resolve) => setTimeout(resolve, 700)); // 比视图前两次重发的间隔长
      assert.equal(wire.tried.length, sent, '放弃以后又发了那一批');
      page.live.dispose();
      page.db.close();
      wire.heal();
      page.unsent.opened(d.id, 's1');
      const db = await connectDb({ id: d.id, session: 's1', report: () => {}, unsent: page.unsent, attemptMs: 1000, limitMs: 2000 });
      t.after(() => db.close());
      page.unsent.arrived(d.id);
      await recovered(page);
      assert.deepEqual([(await d.now('e3')).text, (await d.now('e4')).text, page.told.map(({ stuck }) => stuck)], [byAgent ? '助手后改' : '结果不明的', '排在后面的', [null]]);
      assert.deepEqual([await written(d, '结果不明的'), await written(d, '排在后面的'), d.client.kept], [1, 1, null]);
    });
  }
}

test('结果不明时选了放弃、重新打开被挡：原来的编号接着再交，排在后面的也交上，各写一次', { timeout: 20_000 }, async (t) => {
  const d = await desk(t);
  // 接通以后那几笔要写得进去：时限给足（断着的时候请求当场就失败，只有放弃前多等这一会儿）。
  const page = await d.open('s1', { attemptMs: 1000, limitMs: 1000 });
  const wire = cutE3('never');
  page.type('e3', { text: '结果不明的' });
  page.live.flush();
  await waitFor(() => page.reported.some((event) => event.type === 'write-failed'), '前一批结果不明');
  page.type('e4', { text: '排在后面的' });
  const resume = page.unsent.discard(d.id);
  const sent = wire.tried.length;
  page.live.retry();
  await new Promise((resolve) => setTimeout(resolve, 100));
  assert.equal(wire.tried.length, sent);
  wire.heal();
  resume();
  page.live.retry();
  await waitFor(() => page.live.getSnapshot().pending === 0, '都交上了');
  assert.equal(new Set(d.net.writes.filter((body) => body.writes[0].path === 'elements/e3').map((body) => body.writeId)).add(wire.tried[0]).size, 1, '用的是原来的编号');
  assert.deepEqual([(await d.now('e3')).text, (await d.now('e4')).text], ['结果不明的', '排在后面的']);
  await waitFor(() => d.client.kept === null, '底清掉');
  assert.deepEqual([await written(d, '结果不明的'), await written(d, '排在后面的')], [1, 1]);
});

test('结果不明时选了放弃、换到了别的文件：不再发，回来也不补', { timeout: 20_000 }, async (t) => {
  const d = await desk(t);
  const page = await d.open('s1', { attemptMs: 60, limitMs: 150 });
  const wire = cutE3('never');
  const before = [await d.now('e3'), await d.now('e4')];
  page.type('e3', { text: '结果不明的' });
  page.live.flush();
  await waitFor(() => page.reported.some((event) => event.type === 'write-failed'), '前一批结果不明');
  page.type('e4', { text: '排在后面的' });
  page.unsent.discard(d.id, { aside: true });
  const sent = wire.tried.length;
  page.live.retry();
  await new Promise((resolve) => setTimeout(resolve, 100));
  assert.equal(wire.tried.length, sent, '放弃以后又发了那一批');
  page.live.dispose();
  page.db.close();
  page.unsent.opened('other', 's1');
  page.unsent.arrived('other');
  wire.heal();
  const writes = d.net.writes.length;
  const next = await d.open();
  await new Promise((resolve) => setTimeout(resolve, 200));
  assert.deepEqual([await d.now('e3'), await d.now('e4'), next.told, d.client.kept, d.net.writes.length], [...before, [], null, writes]);
});

test('放弃了却没走成（重新打开被挡）：改动还在编辑器里，接着存、接着留底', { timeout: 20_000 }, async (t) => {
  const d = await desk(t);
  const page = await d.open();
  page.type('e3', { text: '还是要的' });
  const undo = page.unsent.discard(d.id);
  await page.live.flush().catch(() => {});
  assert.equal(d.client.kept, null);
  undo();
  assert.equal(d.client.entries().length, 1);
  await waitFor(async () => (await d.now('e3')).text === '还是要的', '自己再试，写进去了');
  await waitFor(() => d.client.kept === null, '底清掉');
});

test('写着的时候底里只有改动：别的元素、没改的字段都不在；交上了就清', { timeout: 20_000 }, async (t) => {
  const d = await desk(t);
  const page = await d.open();
  const before = await d.now('e3');
  page.type('e3', { text: '人改的' });
  page.leave();
  const kept = JSON.stringify(d.client.kept);
  assert.ok(kept.includes('人改的'));
  assert.ok(!kept.includes(before.text), '改之前的字只有摘要');
  assert.deepEqual(d.client.entries()[0].steps.map(({ key }) => key), ['elements/e3']);
  await page.live.flush();
  await waitFor(() => d.client.kept === null, '清掉');
});

for (const restart of [false, true]) {
  test(`写进去了、回答没到就没了${restart ? '，模块还重启过' : ''}：按编号认出来，不重复写、不出提示；之后别人改过的、改回去的都不动`, { timeout: 20_000 }, async (t) => {
    const d = await desk(t);
    const page = await d.open();
    const { text } = await d.now('e3');
    d.net.deaf = true;
    page.type('e3', { text: '人改的' });
    page.type('e4', { text: '人改的四' });
    page.leave();
    await waitFor(async () => (await d.now('e3')).text === '人改的', '写进去了');
    page.die();
    d.net.deaf = false;
    if (restart) await d.restart();
    await d.agent('e3', { text }); // 改回原来的样子：只按内容比的话会以为没写进去
    await d.agent('e4', { text: '助手改的' });
    const version = await d.version();
    const next = await d.open();
    await recovered(next);
    assert.deepEqual([(await d.now('e3')).text, (await d.now('e4')).text], [text, '助手改的']);
    assert.equal(await d.version(), version);
    assert.deepEqual(next.told, [{ id: d.id, restored: 0, lost: 0, stuck: null }]);
    assert.equal(d.client.kept, null);
  });
}

test('写进去了、一直没回答，编辑器把它并回去又接着改，还没对完账就没了：认得出那一批，只补后面的，不说对不上', { timeout: 20_000 }, async (t) => {
  const d = await desk(t);
  const page = await d.open('s1', { limitMs: 100 });
  d.net.deaf = d.net.blind = true;
  page.type('e3', { text: '人一' });
  page.live.flush();
  await waitFor(() => page.reported.some((event) => event.type === 'write-failed' && event.unknown), '放弃这一批');
  d.net.down = true;
  page.type('e3', { text: '人二' });
  page.leave();
  page.die();
  d.net.deaf = d.net.blind = d.net.down = false;
  assert.equal((await d.now('e3')).text, '人一');
  const next = await d.open();
  await recovered(next);
  assert.deepEqual([(await d.now('e3')).text, next.told[0].stuck], ['人二', null]);
});

test('断网前那一批其实写进去了，人接着改、重发的还在路上（或又试了几次）页面就没了：当那一批确认过，只补后面的；撤掉的撤得掉，助手后来改的别处不碍事', { timeout: 30_000 }, async (t) => {
  const starts = (page) => page.reported.filter((event) => event.type === 'write-start').length;
  const text = (words) => (page) => page.type('e3', { text: words });
  const original = (await (await desk(t)).now('e3')).text;
  const cases = {
    '改完才重发': { then: text('人二'), before: 2, after: (doc) => assert.equal(doc.text, '人二') },
    '又试了三次': { then: text('人二'), before: 4, after: (doc) => assert.equal(doc.text, '人二') },
    '重发以后又改': { late: text('人二'), before: 2, after: (doc) => assert.equal(doc.text, '人二') },
    '改回原来的，另改一处': { then: (page) => page.type('e3', { text: original, x: 777 }), before: 2, after: (doc) => assert.deepEqual([doc.text, doc.x], [original, 777]) },
    '另改一处，助手后来改了字': { then: (page) => page.type('e3', { x: 777 }), before: 2, meanwhile: (d) => d.agent('e3', { text: '助手改的' }), after: (doc) => assert.deepEqual([doc.text, doc.x], ['助手改的', 777]) },
    '助手接着改了另一处，对完账、听说了，人又改这一处': { heard: { x: 500 }, late: (page) => page.type('e3', { x: 777 }), before: 1, after: (doc) => assert.deepEqual([doc.text, doc.x], ['人一', 777]) },
    '接着改字，助手后来也改了字': { then: text('人二'), before: 2, meanwhile: (d) => d.agent('e3', { text: '助手改的' }), after: (doc) => assert.equal(doc.text, '助手改的'), stuck: 1 },
  };
  for (const [which, { then, heard, late, before, meanwhile, after, stuck = 0 }] of Object.entries(cases)) {
    const d = await desk(t);
    const page = await d.open('s1', { limitMs: 60 });
    d.net.deaf = d.net.blind = true;
    text('人一')(page);
    page.live.flush();
    await waitFor(() => page.reported.some((event) => event.type === 'write-failed' && event.unknown), `${which}：放弃这一批`);
    assert.equal((await d.now('e3')).text, '人一');
    if (heard) {
      await d.agent('e3', heard);
      d.net.blind = false;
      await waitFor(() => page.reported.some((event) => event.type === 'checked') && page.live.value()['elements/e3'].x === heard.x, `${which}：对完账`);
    }
    d.net.down = true;
    then?.(page);
    await waitFor(() => starts(page) >= before, `${which}：又发了 ${before - 1} 次`, 15_000);
    late?.(page);
    page.leave();
    const [{ steps }] = d.client.entries();
    // 没答复的那一批自己是一步，之后的另记；对账时已经听说它写进去了的，那一步没什么要留。
    assert.deepEqual([steps[0].write.patch.text, steps.slice(1).every((step) => step.after > steps[0].after)], [heard ? undefined : '人一', true], which);
    page.die();
    d.net.deaf = d.net.blind = d.net.down = false;
    await meanwhile?.(d);
    const next = await d.open();
    await recovered(next);
    after(await d.now('e3'));
    assert.equal(next.told[0].stuck?.stuck.count ?? 0, stuck, which);
  }
});

test('断网很久、同一批原样重发了好几次，其中第四次写进去了、又没等到回答，人接着改同一处，页面就没了：认得出来，只补后面的', { timeout: 20_000 }, async (t) => {
  const d = await desk(t);
  const page = await d.open('s1', { limitMs: 30 });
  const failed = () => page.reported.filter((event) => event.type === 'write-failed' && event.unknown).length;
  Object.assign(d.net, { blind: true, mute: new Promise((resolve) => { d.net.unmute = resolve; }) }); // 没对完账，事件也没到
  page.type('e3', { text: '人一' });
  for (let n = 1; n <= 5; n += 1) {
    Object.assign(d.net, { down: n !== 4, deaf: true });
    if (n === 1) page.live.flush();
    else page.live.retry();
    await waitFor(() => failed() >= n, `第 ${n} 次没等到回答`);
  }
  assert.equal((await d.now('e3')).text, '人一');
  page.type('e3', { text: '人二' });
  page.leave();
  page.die();
  d.net.unmute();
  Object.assign(d.net, { down: false, deaf: false, blind: false, mute: null });
  const next = await d.open();
  await recovered(next);
  assert.deepEqual([(await d.now('e3')).text, next.told[0].stuck], ['人二', null]);
});

test('自己新建、没等到回答就又删掉的，页面没了、模块也重启过：别处被人写过也照样删掉；那个元素自己被人改过就不删，说对不上', { timeout: 20_000 }, async (t) => {
  // 删掉那一步记的「改之前」是页面上打的样子，模块写出的是规整过的（多出默认字段），两者的摘要对不上。
  const cases = [['e3', null, null], ['n1', '助手改的', { count: 1, words: [] }]];
  for (const [changed, inFile, stuck] of cases) {
    const d = await desk(t);
    const page = await d.open();
    d.net.deaf = true;
    page.type('n1', NOTE);
    page.live.flush();
    await waitFor(async () => (await d.now('n1')) !== null, '新建写进去');
    d.net.down = true;
    page.remove('n1');
    page.leave();
    await waitFor(() => d.client.entries()[0]?.steps.some((step) => step.write.op === 'delete'), '删掉的那一步留下了底');
    page.die();
    d.net.deaf = d.net.down = false;
    await d.restart();
    await d.agent(changed, { text: '助手改的' });
    const next = await d.open();
    await recovered(next);
    assert.deepEqual([(await d.now('n1'))?.text ?? null, next.told[0].stuck?.stuck ?? null], [inFile, stuck], `助手改的是 ${changed}`);
  }
});

// 「写」发出去了（回答扣着），这时又删掉它；回答到了，删除还没发出去页面就没了。删除那一步记的「改之前」要是模块写出的样子；
// 助手在这中间改了它、页面也听到了的，删除算后写的，和一直开着一样。页面没听说的不删，见上一条。
for (const [what, name, patch, restart, agent] of [
  ['新建', 'n1', NOTE, false, false],
  ['新建、模块重启过', 'n1', NOTE, true, false],
  ['新建、模块重启过、助手又改了它', 'n1', NOTE, true, true],
  ['新建、回答还没到时助手改了它', 'n1', NOTE, false, true],
  // 改已有元素：「关掉」「清空」模块写出时省掉了，页面记的还带着。
  ['清掉标签', 'e3', { label: '' }, false, false],
  ['关掉虚线', 'e3', { dash: false }, false, false],
]) {
  test(`${what}还没回答就删掉，回答到了、删除没发出页面就没了：下次打开照样删掉`, { timeout: 20_000 }, async (t) => {
    const d = await desk(t);
    const page = await d.open('s1', { attemptMs: 100, limitMs: 10_000 });
    const inner = globalThis.fetch;
    const answers = Promise.withResolvers();
    let held = true;
    globalThis.fetch = async (url, init) => {
      const body = init?.body && String(url).endsWith('/write') ? JSON.parse(init.body) : null;
      if (body?.writes.some((write) => write.op === 'delete') && body.origin.startsWith('view-')) throw new TypeError('Failed to fetch'); // 删除一直发不出去
      const answer = await inner(url, init);
      if (body && held) {
        await answers.promise;
        if (restart) throw new TypeError('Failed to fetch'); // 头一回的回答丢了，重启过的模块对重发的那次另外回答
      }
      return answer;
    };
    page.type(name, patch);
    page.live.flush();
    await waitFor(async () => (await d.now(name)) !== null, '写进模块');
    page.remove(name);
    await waitFor(() => d.client.entries()[0]?.steps.some((step) => step.write.op === 'delete'), '删除留下了底');
    if (restart) await d.restart();
    if (agent) await d.agent(name, { text: '助手改的' });
    held = false;
    answers.resolve();
    await waitFor(() => page.reported.some((event) => event.type === 'write-end'), '回答到了');
    await waitFor(() => d.client.entries()[0]?.steps.length === 1, '底里只剩删除');
    // 页面听说了助手改的，才算数。
    if (agent) await waitFor(async () => d.client.entries()[0].steps[0].was[0][1] === digest(await d.now(name)), '页面听到了');
    page.leave();
    page.die();
    globalThis.fetch = inner;
    const next = await d.open();
    await recovered(next);
    assert.deepEqual([(await d.now(name))?.text ?? null, next.told[0].stuck?.stuck ?? null], [null, null]);
  });
}

test('送到时内容已经一样的那一批，回答丢了、模块重启、助手又改过：原编号再交不重新执行', { timeout: 20_000 }, async (t) => {
  const d = await desk(t);
  const page = await d.open('s1', { attemptMs: 100, limitMs: 120 });
  const inner = globalThis.fetch;
  let first = null;
  let lost = false;
  globalThis.fetch = async (url, init) => {
    const body = init?.body && String(url).endsWith('/write') ? JSON.parse(init.body) : null;
    if (first || !body?.origin?.startsWith('view-')) return inner(url, init);
    first = body;
    await d.agent('e3', { text: '两边写成一样' });
    const version = await d.version();
    // 不带中止信号：机器慢时走到这里页面已经等过了时限，这一批照样要进模块。
    assert.equal((await (await inner(url, { ...init, signal: undefined })).json()).version, version, '这一批没产生版本');
    lost = true;
    throw new TypeError('Failed to fetch'); // 回答丢了
  };
  page.type('e3', { text: '两边写成一样' });
  page.live.flush();
  await waitFor(() => lost, '第一次写完、回答丢了'); // 只等「发出」不够：模块可能先重启、助手先后写，这一批才头一回到
  await d.restart();
  await d.agent('e3', { text: '助手后写' });
  await waitFor(() => page.reported.some((event) => event.type === 'write-end'), '重发得到回答');
  assert.ok(d.net.writes.filter((body) => body.writeId === first.writeId).length >= 2, '用原编号重发过');
  assert.equal((await d.now('e3')).text, '助手后写');
});

// 「新建」那一批进了模块、回答丢了，人接着把它删掉；视图放弃过这一批（总时限到了）。删掉的不能冒回来。
/** 回答 { page, gaveUp }：`n1` 的新建已经在文件里，页面还不知道。 */
async function createdUnanswered(d) {
  const page = await d.open('s1', { limitMs: 500, attemptMs: 200 });
  d.net.deaf = true;
  page.type('n1', NOTE);
  page.live.flush();
  await waitFor(async () => (await d.now('n1')) !== null, '新建写进去');
  return { page, gaveUp: () => waitFor(() => page.reported.some((event) => event.type === 'write-failed'), '视图放弃了这一批') };
}

for (const when of ['那一批还在路上时', '放弃之后、还连不上时']) {
  test(`${when}删掉刚新建的：连上以后页面和文件里都没有它`, { timeout: 20_000 }, async (t) => {
    const d = await desk(t);
    const { page, gaveUp } = await createdUnanswered(d);
    if (when === '那一批还在路上时') page.remove('n1');
    d.net.blind = true; // 对账的快照也取不到
    await gaveUp();
    if (when !== '那一批还在路上时') {
      d.net.down = true;
      page.remove('n1');
    }
    Object.assign(d.net, { deaf: false, down: false, blind: false });
    await waitFor(async () => (await d.now('n1')) === null && page.live.getSnapshot().pending === 0, '删掉的存下了', 15_000);
    assert.equal(page.live.value()['elements/n1'], undefined);
  });

  test(`${when}删掉刚新建的，页面没了再打开：它不在`, { timeout: 20_000 }, async (t) => {
    const d = await desk(t);
    const { page, gaveUp } = await createdUnanswered(d);
    d.net.blind = true;
    if (when === '那一批还在路上时') page.remove('n1');
    await gaveUp();
    if (when !== '那一批还在路上时') page.remove('n1');
    await waitFor(() => d.client.entries()[0]?.steps.some((step) => step.write.op === 'delete'), '删除留下了底');
    page.leave();
    page.die();
    Object.assign(d.net, { deaf: false, down: false, blind: false });
    const next = await d.open();
    await waitFor(async () => (await d.now('n1')) === null && d.client.kept === null, '补交完', 15_000);
    assert.deepEqual([next.live.value()['elements/n1'], next.told.filter((one) => one.stuck)], [undefined, []]);
  });
}

test('标签末尾打了空格、没等到回答就又删掉箭头：写出时去掉了空格，补交照样删；助手改过它的颜色、页面没听说的就不删，说对不上', { timeout: 20_000 }, async (t) => {
  for (const [restarted, changed] of [[false, false], [true, false], [true, true]]) {
    const d = await desk(t);
    const page = await d.open();
    d.net.mute = new Promise((resolve) => { d.net.unmute = resolve; });
    if (changed) await d.agent('e6', { color: 'purple' });
    d.net.deaf = true;
    page.type('e6', { label: '标签 ' });
    page.live.flush();
    await waitFor(async () => (await d.now('e6')).label === '标签', '标签写进去');
    d.net.down = true;
    page.remove('e6');
    page.leave();
    await waitFor(() => d.client.entries()[0]?.steps.some((step) => step.write.op === 'delete'), '删掉的那一步留下了底');
    page.die();
    d.net.unmute();
    Object.assign(d.net, { mute: null, deaf: false, down: false });
    if (restarted) {
      await d.restart();
      await d.agent('e3', { text: '别处' });
    }
    const next = await d.open();
    await recovered(next);
    assert.deepEqual([(await d.now('e6'))?.color ?? null, next.told[0].stuck?.stuck.count ?? 0], changed ? ['purple', 1] : [null, 0], `重启过 ${restarted}，助手改过 ${changed}`);
  }
});

test('表格原来没涂过色，自己涂的一格没等到回答：旁边那格助手涂了、页面没听说，补交不盖掉它，说对不上', { timeout: 20_000 }, async (t) => {
  for (const restarted of [false, true]) {
    const d = await desk(t);
    await d.agent('e10', { fills: null });
    const page = await d.open();
    d.net.mute = new Promise((resolve) => { d.net.unmute = resolve; });
    await d.agent('e10', { fills: { r2: { c1: 'green' } } });
    d.net.deaf = true;
    page.type('e10', { fills: { r2: { c2: 'pink' } } });
    page.live.flush();
    await waitFor(async () => (await d.now('e10')).fills.r2.c2 === 'pink', '第一格写进去');
    d.net.down = true;
    page.type('e10', { fills: { r2: { c1: 'blue', c2: 'pink' } } });
    page.leave();
    await waitFor(() => d.client.entries()[0]?.steps.length === 2, '两步都留下了底');
    page.die();
    d.net.unmute();
    Object.assign(d.net, { mute: null, deaf: false, down: false });
    if (restarted) await d.restart();
    await d.agent('e3', { text: '别处' });
    const next = await d.open();
    await recovered(next);
    assert.deepEqual([(await d.now('e10')).fills.r2, next.told[0].stuck?.stuck.count], [{ c1: 'green', c2: 'pink' }, 1], `重启过 ${restarted}`);
  }
});

const withoutRow = (page, name, row) => {
  const { [row]: _, ...rows } = page.live.value()[`elements/${name}`].rows;
  page.type(name, { rows });
};

test('删掉涂了色的一行、没等到回答，又删掉整张表：页面上还带着那一行的涂色，写进文件时已经没有了，补交照样删', { timeout: 20_000 }, async (t) => {
  for (const restarted of [false, true]) {
    const d = await desk(t);
    const page = await d.open();
    d.net.mute = new Promise((resolve) => { d.net.unmute = resolve; });
    d.net.deaf = true;
    withoutRow(page, 'e10', 'r4');
    page.live.flush();
    await waitFor(async () => !(await d.now('e10')).rows.r4, '那一行删掉了');
    assert.deepEqual([page.live.value()['elements/e10'].fills, (await d.now('e10')).fills], [{ r4: { c2: 'yellow' } }, undefined]);
    d.net.down = true;
    page.remove('e10');
    page.leave();
    await waitFor(() => d.client.entries()[0]?.steps.some((step) => step.write.op === 'delete'), '删掉的那一步留下了底');
    page.die();
    d.net.unmute();
    Object.assign(d.net, { mute: null, deaf: false, down: false });
    if (restarted) await d.restart();
    const next = await d.open();
    await recovered(next);
    assert.deepEqual([await d.now('e10'), next.told[0].stuck, d.client.kept], [null, null, null], `重启过 ${restarted}`);
  }
});

test('写进去了、一直没回答，编辑器并回去又接着改或删，页面就没了：写进文件时规整过的也认得，不说对不上；别处被助手改过的就不删', { timeout: 30_000 }, async (t) => {
  const label = (words) => (page) => page.type('e6', { label: words });
  const row = (page) => withoutRow(page, 'e10', 'r4');
  const cases = {
    '标签末尾的空格，又改了字': ['e6', label('标签 '), label('新标签 '), (doc) => assert.equal(doc.label, '新标签')],
    '标签末尾的空格，又删掉': ['e6', label('标签 '), (page) => page.remove('e6'), (doc) => assert.equal(doc, null)],
    '删了涂过色的一行，又涂一格': ['e10', row, (page) => page.type('e10', { fills: { ...page.live.value()['elements/e10'].fills, r2: { c1: 'pink' } } }), (doc) => assert.deepEqual([Object.keys(doc.rows), doc.fills], [['r1', 'r2', 'r3'], { r2: { c1: 'pink' } }])],
    '清掉整张表的涂色，又涂一格': ['e10', (page) => {
      const { fills: _, ...rest } = page.live.value()['elements/e10'];
      page.live.commit({ ...page.live.value(), 'elements/e10': rest });
    }, (page) => page.type('e10', { fills: { r4: { c2: 'pink' } } }), (doc) => assert.deepEqual(doc.fills, { r4: { c2: 'pink' } })],
    '删了涂过色的一行，又删整张表': ['e10', row, (page) => page.remove('e10'), (doc) => assert.equal(doc, null)],
    '删了涂过色的一行，又删整张表，助手后来改了表头': ['e10', row, (page) => page.remove('e10'), (doc) => assert.equal(doc.head, false), (d) => d.agent('e10', { head: false })],
  };
  for (const [which, [name, first, then, check, meanwhile]] of Object.entries(cases)) {
    const d = await desk(t);
    const page = await d.open('s1', { limitMs: 100 });
    d.net.deaf = d.net.blind = true;
    first(page);
    page.live.flush();
    await waitFor(() => page.reported.some((event) => event.type === 'write-failed' && event.unknown), `${which}：放弃这一批`);
    d.net.down = true;
    then(page);
    page.leave();
    page.die();
    d.net.deaf = d.net.blind = d.net.down = false;
    await meanwhile?.(d);
    const next = await d.open();
    await recovered(next);
    check(await d.now(name));
    assert.equal(next.told[0].stuck?.stuck.count ?? 0, meanwhile ? 1 : 0, which);
  }
});

/** 「人一」写进去了、「人二」留着底。模块重启过的，编号要从版本记录里认；没重启的认内存里的回执。 */
async function halfway(t, { restarted = true } = {}) {
  const d = await desk(t);
  const page = await d.open();
  d.net.deaf = true;
  page.type('e3', { text: '人一' });
  page.live.flush();
  await waitFor(async () => (await d.now('e3')).text === '人一', '第一笔写进去');
  d.net.down = true;
  page.type('e3', { text: '人二' });
  page.leave();
  page.die();
  d.net.deaf = d.net.down = false;
  assert.equal(d.client.entries()[0].steps.length, 2);
  if (restarted) await d.restart();
  return d;
}

test('补交问完编号、取快照之前，别人改了同一处：不盖掉，没交上的留给人看；改的是别处就照样补上', { timeout: 20_000 }, async (t) => {
  const cases = [['e3', { text: '助手改的' }, '助手改的', { count: 1, words: ['人二'] }], ['e3', { color: 'yellow' }, '人二', undefined], ['e4', { text: '助手改的' }, '人二', undefined]];
  for (const [restarted, [name, patch, text, stuck]] of [true, false].flatMap((one) => cases.map((rest) => [one, rest]))) {
    const d = await halfway(t, { restarted });
    d.net.asked = () => d.agent(name, patch);
    const next = await d.open();
    await recovered(next);
    assert.equal(d.net.asked, null, '赶上了那个时机');
    assert.deepEqual([(await d.now('e3')).text, next.told[0].stuck?.stuck], [text, stuck]);
    for (const [field, value] of Object.entries(patch)) assert.equal((await d.now(name))[field], value);
  }
});

test('补交取完快照、写之前，别人改了：那一写被挡下，编号和快照都重新取，再按新的比', { timeout: 20_000 }, async (t) => {
  for (const [patch, text, stuck, steps] of [[{ text: '助手改的' }, '助手改的', { count: 1, words: ['人二'] }, '问取写问取'], [{ color: 'yellow' }, '人二', undefined, '问取写问取写']]) {
    const d = await halfway(t);
    d.net.read = () => d.agent('e3', patch);
    const next = await d.open();
    await recovered(next);
    assert.deepEqual([(await d.now('e3')).text, next.told[0].stuck?.stuck, d.net.steps.join('')], [text, stuck, steps]);
    for (const [field, value] of Object.entries(patch)) assert.equal((await d.now('e3'))[field], value);
  }
});

test('补交问过编号、没来得及写就又关了，别人再改了同一处：下次打开问到的还是那时的回答，照样不盖掉', { timeout: 20_000 }, async (t) => {
  const d = await halfway(t);
  let late = null;
  d.net.asked = () => late.die();
  const { kept } = d.client;
  late = await d.open();
  await waitFor(() => d.net.asked === null, '问过编号');
  assert.equal((await d.now('e3')).text, '人一');
  d.client.kept = kept;
  await d.agent('e3', { text: '助手改的' });
  const next = await d.open();
  await recovered(next);
  assert.deepEqual([(await d.now('e3')).text, next.told[0].stuck?.stuck], ['助手改的', { count: 1, words: ['人二'] }]);
});

test('没交上的和现在的内容对不上：不写，留着给人看；同一个元素的别的字段变了照样补上；「不要了」就清掉', { timeout: 20_000 }, async (t) => {
  const d = await desk(t);
  const page = await d.open();
  page.type('e3', { text: '人改的' });
  page.type('e4', { text: '人改的四' });
  page.type('e5', { text: '人改的五' });
  await waitFor(() => d.client.entries()[0]?.steps.length === 3, '留了底');
  page.die();
  await d.agent('e3', { text: '助手改的' });
  await d.agent('e4', { color: 'yellow' });
  await d.drop('e5');
  const next = await d.open();
  await recovered(next);
  assert.equal((await d.now('e3')).text, '助手改的');
  assert.deepEqual([(await d.now('e4')).text, (await d.now('e4')).color], ['人改的四', 'yellow']);
  assert.equal(await d.now('e5'), null, '别人删了的不写回来');
  const [{ restored, stuck }] = next.told;
  assert.deepEqual([restored, stuck.stuck], [1, { count: 2, words: ['人改的', '人改的五'] }]);
  // 没点就一直留着：再打开还在，补上的那处不再写一遍。
  next.die();
  await d.agent('e4', { text: '助手又改的' });
  const again = await d.open();
  await recovered(again);
  assert.deepEqual(again.told[0].stuck.stuck, { count: 2, words: ['人改的', '人改的五'] });
  assert.equal((await d.now('e4')).text, '助手又改的');
  again.unsent.settle(again.told[0].stuck);
  assert.equal(d.client.kept, null);
});

// 新元素写进去时，模块把它顺带排进先后（回执里也有 board/meta），那不是这一批点名写的。
test('补上新元素的那一批顺带动了先后：没补上的「调先后」不当成写过，再打开、补到一半断过、模块重启都还留着给人看', { timeout: 20_000 }, async (t) => {
  for (const how of ['再打开一次', '补的那一写没等到回答，同一页重来', '补的那一写没等到回答就关了', '补的那一写没等到回答就关了，模块也重启了']) {
    const d = await desk(t);
    const before = (await d.meta()).order;
    const page = await d.open('s1', { board: true });
    const { elements } = page.live.content();
    const lowest = elements.find((one) => one.id === 'e8');
    page.live.setContent({ ...page.live.content(), elements: [lowest, ...elements.filter((one) => one !== lowest), { id: 'n1', ...NOTE }] });
    await waitFor(() => d.client.entries()[0]?.steps.length === 2, '留了底');
    page.die();
    await d.agent('a1', NOTE, 'set'); // 助手也加了一个：先后和人调的时候不一样了
    if (how !== '再打开一次') {
      let first = true;
      d.net.hang = (step) => step === '写' && first && !(first = false) && 'landed';
      const next = await d.open('s1', { attemptMs: 100, readMs: 100, recoverRetryMs: how.endsWith('重来') ? [1] : [] });
      await waitFor(() => (how.endsWith('重来') ? next.told.length : d.net.reasons.length) === 1, how);
      if (how.endsWith('重来')) assert.equal(next.told[0].stuck?.stuck.count, 1, how);
      next.die();
      d.net.hang = null;
      if (how.endsWith('重启了')) await d.restart();
    }
    for (const nth of [1, 2]) {
      const next = await d.open();
      await recovered(next);
      assert.deepEqual(next.told[0].stuck?.steps.map(({ key }) => key), ['board/meta'], `${how}：第 ${nth} 次再打开`);
      next.die();
    }
    assert.equal((await d.now('n1')).text, NOTE.text, `${how}：便签补上了`);
    assert.deepEqual((await d.meta()).order, [...before, 'a1', 'n1'], `${how}：先后没动`);
  }
});

test('两个会话各开一页：各补各的；别页带着的旧底子早就交上了，回来时悄悄清掉', { timeout: 20_000 }, async (t) => {
  const d = await desk(t);
  const one = await d.open('s1');
  one.type('e3', { text: '甲改的' });
  await waitFor(() => d.client.entries().length === 1, '甲留了底');
  const two = await d.open('s2'); // 载入时看到甲还没交上的那一条
  await recovered(two, 0);
  await one.live.flush(); // 甲的交上了
  d.net.hold = () => 'lost'; // 乙这一批送不到：机器忙时它会赶在页面没了之前自己交上，就没有要补的了
  two.type('e4', { text: '乙改的' });
  await waitFor(() => d.client.entries().length === 2, '乙存的时候原样带着甲的');
  one.die();
  two.die();
  d.net.hold = null;
  await d.agent('e3', { text: '助手后来改的' });
  const [first, second] = [await d.open('s1'), await d.open('s2')];
  await recovered(first);
  await recovered(second);
  assert.deepEqual([(await d.now('e3')).text, (await d.now('e4')).text], ['助手后来改的', '乙改的']);
  assert.deepEqual([first.told, second.told].map(([{ restored, stuck }]) => [restored, stuck]), [[0, null], [1, null]]);
});

/** 编辑器发的头一批扣在路上。回答 { sent：发出去了, release() }。之后的几批照常。 */
function holdFirst(t, net) {
  const { promise, resolve: release } = Promise.withResolvers();
  t.after(release);
  const held = { sent: false, release };
  net.hold = () => {
    net.hold = null;
    held.sent = true;
    return promise;
  };
  return held;
}

for (const [what, act, words] of [
  ['改的字', (page) => page.type('e3', { text: '没发出去的字' }), ['没发出去的字']],
  ['删除', (page) => page.remove('e3'), []],
]) {
  test(`前一批只改了颜色、在路上时助手改了字：补交认出颜色写进去过，后面那笔${what}不跟着放行，助手的字还在，没交上的留给人看`, { timeout: 20_000 }, async (t) => {
    const d = await desk(t);
    const page = await d.open();
    const held = holdFirst(t, d.net);
    d.net.deaf = true;
    page.type('e3', { color: 'yellow' });
    page.live.flush();
    await waitFor(() => held.sent, '颜色在路上');
    act(page);
    page.leave();
    assert.equal(d.client.entries()[0].steps.length, 2);
    page.die();
    await d.agent('e3', { text: '助手改的' });
    held.release();
    await waitFor(async () => (await d.now('e3')).color === 'yellow', '颜色写进去了');
    d.net.deaf = false;
    const next = await d.open('s1', QUICK);
    await recovered(next);
    assert.deepEqual([(await d.now('e3'))?.text, next.told[0].stuck?.stuck], ['助手改的', { count: 1, words }]);
  });
}

test('一条底子分七次才补完：每次用没用过的编号，第七处也真的写进去了才清底', { timeout: 20_000 }, async (t) => {
  const d = await desk(t);
  const page = await d.open();
  const names = Array.from({ length: 7 }, (_, i) => `n${i + 1}`);
  for (const [i, name] of names.entries()) page.type(name, { ...NOTE, x: i * 100, text: '原来的' });
  await page.live.flush();
  for (const name of names) page.type(name, { text: '断网时写的' });
  await waitFor(() => d.client.entries()[0]?.steps.filter(({ write }) => write.patch?.text === '断网时写的').length === names.length, '留了底');
  page.die();
  for (const name of names) await d.agent(name, { text: '别人改过' });
  for (const name of names) { // 一次只放一处对得上
    await d.agent(name, { text: '原来的' });
    const next = await d.open('s1', QUICK);
    await recovered(next);
    next.die();
    assert.deepEqual([(await d.now(name)).text, next.told[0].restored], ['断网时写的', 1], name);
  }
  const used = d.net.writes.filter((body) => isRecovery(body) && !isProbe(body)).map(({ writeId }) => writeId);
  assert.equal(new Set(used).size, names.length);
  assert.equal(d.client.kept, null);
});

test('前一批还在路上时选了放弃改动：排在后面、还没发出去的那一批不再写进文件', { timeout: 20_000 }, async (t) => {
  const d = await desk(t);
  const page = await d.open();
  const before = await d.now('e4');
  const held = holdFirst(t, d.net);
  page.type('e3', { text: '在路上的' });
  page.live.flush();
  await waitFor(() => held.sent, '在路上');
  page.type('e4', { text: '不要了' });
  page.leave();
  page.unsent.discard(d.id);
  page.die();
  held.release();
  await waitFor(() => page.reported.some((event) => event.type === 'write-end'), '前一批有了回答');
  await new Promise((resolve) => setTimeout(resolve, 50));
  assert.deepEqual([(await d.now('e3')).text, await d.now('e4')], ['在路上的', before]);
});

test('关了以后前一批没等到回答：排在后面的不抢先落地，两批都等下次打开按先后补上', { timeout: 20_000 }, async (t) => {
  const d = await desk(t);
  const page = await d.open('s1', { attemptMs: 100 });
  let sent = false;
  d.net.hold = (body) => {
    if (body.writes[0].path !== 'elements/e3') return null;
    sent = true;
    return 'lost';
  };
  const before = await d.now('e4');
  page.type('e3', { text: '前一批' });
  page.live.flush();
  await waitFor(() => sent, '在路上');
  page.type('e4', { text: '后一批' });
  page.leave();
  page.die();
  await waitFor(() => page.reported.filter((event) => event.type === 'write-failed').length === 2, '两批都停了');
  assert.deepEqual(await d.now('e4'), before);
  assert.ok(!d.net.writes.some((body) => body.writes[0].path === 'elements/e4'), '没发出去');
  const next = await d.open('s1', QUICK);
  await recovered(next);
  assert.deepEqual([(await d.now('e3')).text, (await d.now('e4')).text, next.told[0].stuck, d.client.kept], ['前一批', '后一批', null, null]);
});

test('结果不明的那批离页时原样带上别的元素的：页面关了它还是没送到，后面的一批也不发', { timeout: 20_000 }, async (t) => {
  const d = await desk(t);
  const page = await d.open('s1', { attemptMs: 60, limitMs: 150 });
  const inner = globalThis.fetch;
  const tried = []; // 前一批每次交用的编号
  globalThis.fetch = async (url, init) => {
    const body = init?.body && String(url).endsWith('/write') ? JSON.parse(init.body) : null;
    if (body?.origin.startsWith('view-') && body.writes.some((write) => write.path === 'elements/e3')) {
      tried.push(body.writeId);
      throw new TypeError('Failed to fetch');
    }
    return inner(url, init);
  };
  const before = await d.now('e4');
  page.type('e3', { text: '前一批' });
  page.live.flush();
  await waitFor(() => page.reported.some((event) => event.type === 'write-failed'), '视图放弃了前一批');
  const [failed, before3] = [page.reported.length, tried.length];
  page.type('e4', { text: '后一批' });
  page.leave();
  page.die();
  await waitFor(() => page.reported.slice(failed).filter((event) => event.type === 'write-failed').length === 2, '两批都停了');
  assert.deepEqual(await d.now('e4'), before);
  assert.ok(tried.length > before3 && new Set(tried).size === 1, '离页时用原编号又交了前一批');
  globalThis.fetch = inner;
  const next = await d.open('s1', QUICK);
  await recovered(next);
  assert.deepEqual([(await d.now('e3')).text, (await d.now('e4')).text, next.told[0].stuck, d.client.kept], ['前一批', '后一批', null, null]);
});

// 一次请求都没发出去的不算结果不明：改一处再改回去，就什么都不用交了。
for (const [how, options, block] of [
  ['同步已经停了（文件没了）', {}, async (d, page) => d.gone(page)],
  ['排队时就过了时限', { limitMs: 0 }, async () => {}],
  ['人选了放弃（还没走成）', {}, async (d, page) => { page.unsent.discard(d.id); }],
]) {
  test(`${how}时改了一处又改回去：一个请求都没发，待发归零，底里也不留`, { timeout: 20_000 }, async (t) => {
    const d = await desk(t);
    const page = await d.open('s1', options);
    const was = page.live.value()['elements/e3'].text;
    await block(d, page);
    page.type('e3', { text: '改一下' });
    page.live.flush();
    await waitFor(() => page.live.getSnapshot().lastError !== undefined, '这一批没交出去');
    page.type('e3', { text: was });
    await waitFor(() => page.live.getSnapshot().pending === 0, '待发归零');
    await waitFor(() => d.client.kept === null, '底清掉');
    assert.equal(d.net.writes.length, 0);
  });
}

test('排在别的批后面、轮到时人已经选了放弃：没发出去的那一批照样能抵掉', { timeout: 20_000 }, async (t) => {
  const d = await desk(t);
  const page = await d.open('s1', { attemptMs: 10_000, limitMs: 20_000 });
  const answer = Promise.withResolvers();
  d.net.hold = () => {
    d.net.hold = null;
    return answer.promise;
  };
  const was = page.live.value()['elements/e4'].text;
  page.type('e3', { text: '在路上的' });
  page.live.flush();
  await waitFor(() => d.net.writes.length === 1, '在路上');
  page.type('e4', { text: '排在后面' });
  page.live.flush();
  page.unsent.discard(d.id);
  answer.resolve();
  await waitFor(() => page.reported.some((event) => event.type === 'write-failed'), '后一批没发');
  page.type('e4', { text: was });
  await waitFor(() => page.live.getSnapshot().pending === 0, '待发归零');
  assert.equal(d.net.writes.length, 1);
});

test('发出去过、没得到回答以后同步才停：那一批仍算结果不明，改回去抵不掉', { timeout: 20_000 }, async (t) => {
  const d = await desk(t);
  const page = await d.open('s1', { attemptMs: 100, limitMs: 20_000 });
  const inner = globalThis.fetch;
  let sent = 0;
  globalThis.fetch = async (url, init) => {
    if (!String(url).endsWith('/write')) return inner(url, init);
    sent += 1;
    throw new TypeError('Failed to fetch');
  };
  const was = page.live.value()['elements/e3'].text;
  page.type('e3', { text: '发出去过' });
  page.live.flush();
  await waitFor(() => sent > 0, '发出去了');
  await d.gone(page);
  await waitFor(() => page.reported.some((event) => event.type === 'write-failed'), '停了');
  page.type('e3', { text: was });
  await new Promise((resolve) => setTimeout(resolve, 100));
  assert.equal(page.live.getSnapshot().pending, 1);
});

test('断网时写的、页面又关了：先发的那一下没到，底子还在；补交时又断网，等连上了再补，不耽误打开', { timeout: 20_000 }, async (t) => {
  const d = await desk(t);
  const page = await d.open();
  d.net.down = true;
  page.type('e3', { text: '断网时写的' });
  page.leave();
  await new Promise((resolve) => setTimeout(resolve, 30));
  page.die();
  assert.notEqual(d.client.kept, null);
  const next = await d.open(); // 打得开
  assert.deepEqual(next.told, []);
  d.net.down = false;
  await recovered(next);
  assert.equal((await d.now('e3')).text, '断网时写的');
});

test('太大留不下的说得出来：有几处没保住；后来自己交上了的不算', { timeout: 20_000 }, async (t) => {
  const d = await desk(t);
  const page = await d.open();
  const picture = (size) => ({ type: 'image', x: 0, y: 900, w: 100, h: 100, src: `data:image/png;base64,${'A'.repeat(size)}` });
  page.type('n1', picture(70_000));
  page.type('n2', { ...picture(70_000), y: 1900 });
  page.type('e3', { text: '小的' });
  page.live.getSnapshot();
  await waitFor(() => d.client.entries()[0]?.lost?.length === 1, '留了底');
  page.die();
  const next = await d.open();
  await recovered(next);
  assert.equal(next.told[0].lost, 1);
  assert.equal((await d.now('e3')).text, '小的');
  // 同样太大，但在走之前交上了。
  next.type('n3', picture(80_000));
  next.type('n4', picture(80_000));
  await waitFor(() => d.client.entries()[0]?.lost?.length === 1, '留了底');
  const { kept } = d.client;
  await next.live.flush();
  next.die();
  d.client.kept = kept;
  const last = await d.open();
  await recovered(last);
  assert.deepEqual([last.told[0].restored, last.told[0].lost, last.told[0].stuck], [0, 0, null]);
});

const [LEDGER_FIRST, LEDGER_LAST] = (process.env.UNSENT_LEDGER_SEEDS ?? '1-24').split('-').map(Number);
test('随机：人改、助手改（前一批还在路上时、补交到一半时也改）、放弃改动、丢请求、丢回答、模块重启、随时换页，对着一本流水账核对：人最后写的不是在文件里，就是别人之后改过，或者说得出对不上；放弃了的不会写进去', { timeout: 120_000 + (LEDGER_LAST - LEDGER_FIRST) * 5000 }, async (t) => {
  const seen = { restored: 0, stuck: 0, asked: 0, read: 0, crossed: 0, discarded: 0 };
  for (let seed = LEDGER_FIRST; seed <= LEDGER_LAST; seed += 1) {
    const d = await desk(t);
    const { int, pick } = random(seed);
    const apart = random(seed + 100_000); // 前一批扣在路上的那几种另用一串，不动上面那串的先后
    const names = ['e3', 'e4', 'e5', 'e8'];
    const fields = ['text', 'x'];
    const mine = new Map(); // 「元素.字段」→ 人最后写的
    const theirs = new Map(); // 「元素.字段」→ 助手最后写的
    const own = new Map(); // 人自己新建的元素 → 它的字（删了的为 null）。助手不碰，所以一定要和人最后留下的一样
    let word = 0;
    let page = await d.open();
    const patchOf = (who, field = pick(fields)) => {
      return { field, patch: { [field]: field === 'text' ? `${who}${(word += 1)}` : 1000 + (word += 1) } };
    };
    for (let round = 0; round < 3; round += 1) {
      for (let act = 0; act < 6; act += 1) {
        const name = pick(names);
        const what = int(9);
        if (what > 5) {
          const alive = [...own].filter(([, words]) => words !== null).map(([one]) => one);
          const one = what === 6 || alive.length === 0 ? `n${own.size}` : pick(alive);
          if (what === 8 && own.has(one)) {
            page.remove(one);
            own.set(one, null);
          } else {
            own.set(one, `新${(word += 1)}`);
            page.type(one, own.has(one) && page.live.value()[`elements/${one}`] ? { text: own.get(one) } : { type: 'text', x: 0, y: 900 + word, text: own.get(one) });
          }
        } else if (what < 3) {
          const { field, patch } = patchOf('人');
          page.type(name, patch);
          mine.set(`${name}.${field}`, patch[field]);
          theirs.delete(`${name}.${field}`);
        } else if (what === 3) {
          const { field, patch } = patchOf('助手');
          await d.agent(name, patch);
          theirs.set(`${name}.${field}`, patch[field]);
        } else if (what === 4) {
          d.net.down = int(2) === 0;
          d.net.deaf = !d.net.down && int(2) === 0;
        } else page.live.flush();
        await new Promise((resolve) => setTimeout(resolve, int(30)));
      }
      // 一半的时候停在最容易认错的地方：同一处写了两笔，头一笔写进去了、没等到回答，后一笔还没发出去。
      // 三分之一的时候换成另外两种：头一笔还扣在路上，助手改了同一个元素里人刚改的另一处（页面还没听说）；或者人选了放弃。
      const how = ['crossed', 'discarded'][apart.int(6)] ?? null;
      const twice = int(2) === 0 && how === null;
      const unheard = new Map(); // 「元素.字段」→ 头一笔在路上时助手写的，页面到关都没听说：补交一定不能盖掉
      let gone = false;
      if (how) {
        Object.assign(d.net, { down: false, deaf: false });
        page.live.flush();
        await waitFor(() => d.client.kept === null, `种子 ${seed} 第 ${round} 轮：前面的都交上`);
        const { promise, resolve: release } = Promise.withResolvers();
        let sent = false;
        d.net.hold = () => {
          d.net.hold = null;
          sent = true;
          return promise;
        };
        const type = (name, field, keep = true) => {
          const { patch } = patchOf('人', field);
          page.type(name, patch);
          if (!keep) return patch[field];
          mine.set(`${name}.${field}`, patch[field]);
          theirs.delete(`${name}.${field}`);
          return patch[field];
        };
        const name = apart.pick(names);
        const [ahead, behind] = apart.int(2) === 0 ? fields : fields.toReversed();
        const first = type(name, ahead);
        page.live.flush();
        await waitFor(() => sent, '头一笔在路上');
        if (how === 'crossed') {
          type(name, behind);
          page.leave();
          d.net.mute = new Promise((resolve) => { d.net.unmute = resolve; });
          const { patch } = patchOf('助手', behind);
          await d.agent(name, patch);
          for (const book of [theirs, unheard]) book.set(`${name}.${behind}`, patch[behind]);
          d.net.deaf = true;
          release();
          await waitFor(async () => (await d.now(name))[ahead] === first, '头一笔写进去了');
          d.net.down = true;
        } else {
          const others = names.filter((one) => one !== name);
          const before = await Promise.all(others.map((one) => d.now(one)));
          for (const one of others) if (apart.int(3) > 0) type(one, apart.pick(fields), false);
          page.leave();
          page.unsent.discard(d.id);
          page.die();
          gone = true;
          release();
          await waitFor(async () => (await d.now(name))[ahead] === first, '头一笔写进去了');
          await new Promise((resolve) => setTimeout(resolve, 20));
          assert.deepEqual(await Promise.all(others.map((one) => d.now(one))), before, `种子 ${seed} 第 ${round} 轮：放弃了的写进去了`);
          d.client.kept = null;
        }
        seen[how] += 1;
      }
      if (twice) {
        const [name, field] = [pick(names), pick(fields)];
        for (const [down, deaf] of [[false, true], [true, false]]) {
          Object.assign(d.net, { down, deaf });
          const value = field === 'text' ? `人${(word += 1)}` : 1000 + (word += 1);
          page.type(name, { [field]: value });
          mine.set(`${name}.${field}`, value);
          theirs.delete(`${name}.${field}`);
          page.live.flush();
          await new Promise((resolve) => setTimeout(resolve, 15));
        }
      }
      if (gone); // 放弃时已经关了
      else if (int(3) > 0) page.leave();
      else await new Promise((resolve) => setTimeout(resolve, 80)); // 没给信号就没了：平时存的那份顶上
      await new Promise((resolve) => setTimeout(resolve, int(20)));
      page.die();
      // 旧页面发出去、还在路上的写先进模块：之后助手改的才是「后写的」。机器忙时它们会拖到助手后面。
      await waitFor(() => d.net.writing === 0, `种子 ${seed} 第 ${round} 轮：旧页面送完`);
      d.net.unmute?.();
      d.net.mute = null;
      d.net.down = false;
      d.net.deaf = false;
      const waiting = d.client.entries().length;
      const quiet = twice && int(3) > 0; // 重启过、补交之前没人动过：最像「自己写进去以后没人再动过」
      if (quiet || int(2) === 0) await d.restart();
      const late = new Map(unheard); // 「元素.字段」→ 页面没了以后（或没听说就没了的）助手写的：补交一定不能盖掉
      const agentLate = async (name, one) => {
        const { field, patch } = patchOf('助手', one);
        await d.agent(name, patch);
        for (const book of [theirs, late]) book.set(`${name}.${field}`, patch[field]);
      };
      for (let more = quiet ? 0 : int(4); more > 0; more -= 1) await agentLate(pick(names));
      // 补交到一半时助手也可能改一次，多半改在正要补的那几处上。
      const pending = d.client.entries().flatMap((entry) => entry.steps.filter((step) => names.includes(step.key.slice(9))).map((step) => [step.key.slice(9), pick(Object.keys(step.write.patch))]));
      for (const when of ['asked', 'read']) {
        const [name, field] = pending.length > 0 && int(4) > 0 ? pick(pending) : [pick(names)];
        d.net[when] = int(2) === 0 ? null : async () => {
          seen[when] += 1;
          await agentLate(name, field);
        };
      }
      const { kept } = d.client;
      page = await d.open();
      if (waiting > 0) await recovered(page);
      d.net.asked = d.net.read = null;
      for (const [at, value] of late) assert.equal((await d.now(at.split('.')[0]))[at.split('.')[1]], value, `种子 ${seed} 第 ${round} 轮 ${at}：助手后写的被盖掉了`);
      for (const [one, words] of own) assert.equal((await d.now(one))?.text ?? null, words, `种子 ${seed} 第 ${round} 轮 ${one}`);
      seen.restored += page.told.reduce((sum, one) => sum + one.restored, 0);
      seen.stuck += page.told.filter((one) => one.stuck).length;
      const stuck = new Map(page.told.flatMap((one) => (one.stuck?.steps ?? []).flatMap(({ key, write }) => Object.entries(write.patch).map(([field, value]) => [`${key.slice(9)}.${field}`, value]))));
      for (const name of names) {
        const doc = await d.now(name);
        for (const field of fields) {
          const at = `${name}.${field}`;
          if (!mine.has(at)) continue;
          const [want, got] = [mine.get(at), doc[field]];
          const fine = got === want || theirs.has(at) && (got === theirs.get(at)) || stuck.get(at) === want;
          assert.ok(fine, `种子 ${seed} 第 ${round} 轮 ${at}：人写的 ${want}，助手写的 ${theirs.get(at)}，文件里 ${got}，对不上的 ${JSON.stringify([...stuck])}`);
        }
      }
      // 同一条底子再来一遍（别页带回来的）：什么都不变。
      const version = await d.version();
      if (kept) {
        d.client.kept = kept;
        const replay = await d.open();
        await recovered(replay);
        assert.equal(await d.version(), version, `种子 ${seed}：补过的又写了一遍`);
        replay.die();
      }
      for (const { stuck: entry } of page.told) if (entry) page.unsent.settle(entry);
      for (const at of stuck.keys()) mine.delete(at);
      d.client.kept = null;
      page.die();
      page = await d.open();
    }
  }
  t.diagnostic(JSON.stringify(seen));
  if (process.env.UNSENT_LEDGER_SEEDS) return;
  assert.ok(seen.restored > 30 && seen.stuck > 3 && seen.asked > 5 && seen.read > 5 && seen.crossed > 3 && seen.discarded > 3, `补上 ${seen.restored} 处，对不上 ${seen.stuck} 次，取快照之前改了 ${seen.asked} 次、写之前改了 ${seen.read} 次`);
});

// 补交的三种请求（问编号、取快照、写）各有时限：悬挂了就中止，隔一会儿重来。
const QUICK = { attemptMs: 200, readMs: 250, recoverRetryMs: [5, 5] };
const isRecovery = (body) => body.origin?.startsWith('unsent-');
const isProbe = (body) => body.writes[0].path === 'elements/unsent-probe';
/** 只让 `step` 这一步的头一个请求悬挂。 */
const hangOnce = (net, step, how = 'lost') => {
  net.hang = (now) => {
    if (now !== step) return null;
    net.hang = null;
    return how;
  };
};
/** 一处改动攒着没发页面就没了。 */
async function leftBehind(t) {
  const d = await desk(t);
  const page = await d.open();
  page.type('e3', { text: '人改的' });
  await waitFor(() => d.client.entries()[0]?.steps.length === 1, '留了底');
  page.die();
  return d;
}

for (const [step, name, said, how, steps, restored] of [
  ['问', '问编号', '0.2 秒没有回答', 'lost', '问取写', 1],
  ['取', '取快照', '0.25 秒没有回答', 'lost', '问取问取写', 1],
  ['写', '写', '0.2 秒没有回答', 'lost', '问取写问取写', 1],
  ['写', '写（模块其实已经写进去了）', '0.2 秒没有回答', 'landed', '问取写问取', 0], // 重来时按编号认出来，不算这次补上的
]) {
  test(`补交时${name}悬挂一次：到时限就中止、重来，改动在文件里，只写进去一次`, { timeout: 20_000 }, async (t) => {
    const d = await leftBehind(t);
    const version = await d.version();
    hangOnce(d.net, step, how);
    const next = await d.open('s1', QUICK);
    await recovered(next);
    assert.equal((await d.now('e3')).text, '人改的');
    assert.equal(await d.version(), version + 1);
    assert.deepEqual([d.net.steps.join(''), d.net.reasons], [steps, [said]]);
    assert.deepEqual(next.told, [{ id: d.id, restored, lost: 0, stuck: null }]);
    assert.equal(d.client.kept, null);
  });
}

for (const step of ['问', '取', '写']) {
  test(`补交时「${step}」一直悬挂：试完几次就停，这一条还留着，下次打开接着补；编辑器自己的读写、保存状态不受影响`, { timeout: 20_000 }, async (t) => {
    const d = await leftBehind(t);
    let hangs = 0;
    d.net.hang = (now, body) => {
      if (now !== step || (step === '问' && !body.writeId.endsWith('r0'))) return null; // 问编号是几个一起问的，只悬挂其中一个
      hangs += 1;
      return 'lost';
    };
    const next = await d.open('s1', QUICK);
    await waitFor(() => d.net.hung === 1, '悬挂着');
    next.type('e4', { text: '接着写的' });
    await next.live.flush();
    assert.equal((await d.now('e4')).text, '接着写的');
    await waitFor(() => d.net.reasons.length === 3, '试完三次');
    await new Promise((resolve) => setTimeout(resolve, 100));
    assert.deepEqual([hangs, d.net.hung], [3, 0], '不再试了');
    assert.equal((await next.db.capability.get('elements/e4')).text, '接着写的');
    assert.deepEqual(next.reported.filter((event) => ['write-failed', 'checked', 'gone'].includes(event.type) || event.connected === false), []);
    assert.deepEqual([next.told, d.client.entries().map((entry) => entry.steps[0].write.patch.text)], [[], ['人改的']]);
    next.die();
    d.net.hang = null;
    const last = await d.open('s1', QUICK);
    await recovered(last);
    assert.deepEqual([(await d.now('e3')).text, last.told[0].restored, d.client.kept], ['人改的', 1, null]);
  });
}

for (const step of ['问', '取', '写', null]) {
  test(step ? `补交时「${step}」悬挂着就关了：当场中止，之后不再清底、不再出提示，不留计时器` : '补交顺利做完：三种请求的计时器都清掉', { timeout: 20_000 }, async (t) => {
    const d = await leftBehind(t);
    const timing = { attemptMs: 61_001, readMs: 61_002, limitMs: 61_003 }; // 远长于这条测试；按时长认出是谁的计时器
    const ticking = new Set();
    const { setTimeout: set, clearTimeout: clear } = globalThis;
    t.after(() => Object.assign(globalThis, { setTimeout: set, clearTimeout: clear }));
    globalThis.setTimeout = (run, ms, ...rest) => {
      const timer = set(run, ms, ...rest);
      if (ms === timing.attemptMs || ms === timing.readMs) ticking.add(timer);
      return timer;
    };
    globalThis.clearTimeout = (timer) => {
      ticking.delete(timer);
      clear(timer);
    };
    if (step) hangOnce(d.net, step);
    const next = await d.open('s1', timing);
    if (!step) {
      await recovered(next);
      assert.equal(ticking.size, 0);
      return;
    }
    await waitFor(() => d.net.hung === 1, '悬挂着');
    await waitFor(() => ticking.size === 1, '只有悬挂的那一个在计时');
    const settled = t.mock.method(next.unsent, 'settle');
    const sent = d.net.writes.length;
    next.db.close();
    await new Promise((resolve) => setImmediate(resolve));
    assert.deepEqual([d.net.hung, d.net.reasons.length, ticking.size], [0, 1, 0]);
    await new Promise((resolve) => setTimeout(resolve, 600)); // 比头一次退避长
    assert.deepEqual([settled.mock.callCount(), next.told, d.net.writes.length], [0, [], sent]);
    assert.deepEqual(d.client.entries().map((entry) => entry.steps[0].write.patch.text), ['人改的']);
  });
}

const [HANG_FIRST, HANG_LAST] = (process.env.UNSENT_HANG_SEEDS ?? '1-25').split('-').map(Number);
test('随机：补交的任意一次请求都可能悬挂（没到模块、写进去了没回答、中止之后才写进去），补到一半可能又关了：每处改动最多写进去一次，不是在模块里就是还留在格子里，助手后写的不盖掉', { timeout: 30_000 + (HANG_LAST - HANG_FIRST) * 2000 }, async (t) => {
  const seen = { hangs: 0, landed: 0, late: 0, gaveUp: 0, closed: 0, restored: 0, stuck: 0 };
  const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  const cleanups = [];
  const clean = async () => {
    for (const run of cleanups.splice(0)) await run();
  };
  t.after(clean);
  for (let seed = HANG_FIRST; seed <= HANG_LAST; seed += 1) {
    const d = await desk({ after: (run) => cleanups.push(run) });
    const { int, pick } = random(seed);
    const trace = [];
    let word = 0;
    const fresh = (who, field) => (field === 'text' ? `${who}${(word += 1)}` : 1000 + (word += 1)); // 每个值只用一次，写进去几次数得清
    const typed = []; // 人写的，从旧到新：{ name, field, value }
    const theirs = new Map(); // 「元素.字段」→ 页面没了以后助手最后写的（改回最初的样子不算：和没人动过分不出，补上是对的）
    const touched = new Set(); // 页面没了以后助手碰过的元素
    const first = Object.fromEntries(await Promise.all(['e3', 'e4', 'e5'].map(async (name) => [name, await d.now(name)])));
    const agent = async (when) => {
      // 多半改在正要补的那几处上。
      const pending = d.client.entries().flatMap(({ steps }) => steps.filter(({ key }) => key !== 'elements/n1').flatMap(({ key, write }) => Object.keys(write.patch).map((field) => [key.slice('elements/'.length), field])));
      const [name, field] = pending.length > 0 && int(4) > 0 ? pick(pending) : [pick(['e3', 'e4', 'e5']), pick(['text', 'x'])];
      const back = int(2) === 0; // 改回最初的样子：没认出写进去过的话，会再写一遍
      const value = back ? first[name][field] : fresh('助手', field);
      await d.agent(name, { [field]: value });
      touched.add(name);
      if (back) theirs.delete(`${name}.${field}`);
      else theirs.set(`${name}.${field}`, value);
      trace.push(`${when}助手 ${name}.${field}=${value}`);
    };
    // 笨办法：从操作记录里数每个值写进去过几次，从格子里找它还在不在。
    const check = async (when) => {
      const ops = await d.ops();
      const say = `种子 ${seed} ${when}\n${trace.join('\n')}`;
      const landed = ({ name, field, value }) => ops.filter((op) => op.path === `elements/${name}` && op.after?.[field] === value && op.before?.[field] !== value).length;
      for (const one of typed) assert.ok(landed(one) <= 1, `${say}\n${one.name}.${one.field}=${one.value} 写进去了 ${landed(one)} 次`);
      const last = new Map(typed.map((one) => [`${one.name}.${one.field}`, one]));
      const kept = d.client.entries().flatMap((entry) => entry.steps);
      for (const [at, one] of last) {
        const held = kept.some(({ key, write }) => key === `elements/${one.name}` && (write.patch ?? write.data)?.[one.field] === one.value);
        assert.ok(landed(one) === 1 || held, `${say}\n${at}=${one.value} 不在模块里，也没留着`);
      }
      for (const [at, value] of theirs) {
        const [name, field] = at.split('.');
        assert.equal((await d.now(name))[field], value, `${say}\n${at}：助手后写的被盖掉了`);
      }
      return { landed, last, kept };
    };

    const opening = performance.now();
    const page = await d.open();
    // 到点放弃是考点，时限要短；但好好的请求不能也到点：平常 40 毫秒，模块回答得慢（机器忙）就按打开这一页花的时间放宽。
    const limit = Math.max(40, Math.round(2 * (performance.now() - opening)));
    const quick = { attemptMs: limit, readMs: limit, recoverRetryMs: [1, 3] };
    for (let more = 1 + int(4); more > 0; more -= 1) {
      const name = pick(['e3', 'e4', 'e5', 'n1']);
      const field = name === 'n1' ? 'text' : pick(['text', 'x']);
      const value = fresh('人', field);
      page.type(name, name === 'n1' && !page.live.value()['elements/n1'] ? { ...NOTE, text: value } : { [field]: value });
      typed.push({ name, field, value });
      // 发出去过的：写进去了没等到回答，或者没到。之后的都攒着。
      const how = int(4);
      if (how < 2) {
        Object.assign(d.net, { deaf: how === 0, down: how === 1 });
        page.live.flush();
        await pause(10);
      }
      trace.push(`人 ${name}.${field}=${value}${['，写进去了没回答', '，没到'][how] ?? ''}`);
    }
    d.net.down = !d.net.deaf; // 走的时候再发的那一下，和上面最后一次一样送
    page.leave();
    await pause(5);
    page.die();
    // 关的时候排着队的写还会各送一次：等它们有了结果，之后的写才都是补交的。
    await pause(5);
    await waitFor(() => d.net.writing === 0, '旧页面送完');
    Object.assign(d.net, { deaf: false, down: false });
    await check('页面没了');

    for (let round = int(3) + 1; round >= 0; round -= 1) {
      if (int(3) === 0) {
        await Promise.all(d.net.late);
        await d.restart();
        trace.push('模块重启');
      }
      if (int(3) === 0) await agent('打开之前');
      const nth = {};
      d.net.hang = round === 0 ? null : (step) => {
        const how = ['lost', 'landed', 1 + int(60)][int(step === '问' ? 40 : 6)]; // 问编号一次问好几个，少悬挂些
        nth[step] = (nth[step] ?? 0) + 1;
        if (!how) return null;
        seen.hangs += 1;
        if (how === 'landed') seen.landed += 1;
        else if (how !== 'lost') seen.late += 1;
        trace.push(`${step} 第 ${nth[step]} 个悬挂：${how}`);
        return how;
      };
      for (const when of ['asked', 'read']) d.net[when] = int(4) === 0 ? () => agent(when === 'asked' ? '取快照之前' : '写之前') : null;
      const waiting = d.client.entries().length;
      const next = await d.open('s1', round > 0 ? quick : { ...quick, attemptMs: 4000, readMs: 4000 }); // 最后一次要补成：机器忙时别误中止
      const closing = round > 0 && int(4) === 0;
      if (closing) {
        await pause(int(80));
        seen.closed += 1;
        trace.push('补到一半关了');
      } else if (waiting > 0) {
        // 补完了，或者试完几次停了：一阵子没有新的请求，也没有悬挂着的。
        let [count, since] = [-1, 0];
        await waitFor(() => {
          const now = d.net.writes.length + d.net.reasons.length;
          if (now !== count || d.net.hung > 0) [count, since] = [now, performance.now()];
          return next.told.length > 0 || (round > 0 && performance.now() - since > limit + 20);
        }, `种子 ${seed}：补交有个结果\n${trace.join('\n')}`);
        if (next.told.length === 0) seen.gaveUp += 1;
        trace.push(next.told.length > 0 ? `补完：${JSON.stringify(next.told[0].restored)}，对不上 ${next.told[0].stuck?.steps.length ?? 0}` : '没补成');
        seen.restored += next.told[0]?.restored ?? 0;
        seen.stuck += next.told[0]?.stuck ? 1 : 0;
      }
      d.net.asked = d.net.read = null;
      next.die();
      await waitFor(() => d.net.writing === 0, `种子 ${seed}：这一页送完`);
      await check('关了');
      if (int(2) === 0) await Promise.all(d.net.late);
    }
    await Promise.all(d.net.late);
    // 最后一次没有悬挂：助手没动过的元素，人最后写的一定在文件里，不留着。
    const { last, kept } = await check('最后');
    for (const [at, { name, field, value }] of last) {
      if (touched.has(name)) continue;
      assert.equal((await d.now(name))?.[field], value, `种子 ${seed} ${at}\n${trace.join('\n')}`);
      assert.ok(!kept.some(({ key }) => key === `elements/${name}`), `种子 ${seed} ${at} 还留着\n${trace.join('\n')}`);
    }
    await clean();
  }
  t.diagnostic(JSON.stringify(seen));
  if (process.env.UNSENT_HANG_SEEDS) return;
  assert.ok(seen.hangs > 20 && seen.landed > 3 && seen.late > 3 && seen.restored > 5 && seen.closed > 2, JSON.stringify(seen));
});
