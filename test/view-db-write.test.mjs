// 视图的 db 能力接真实的缓冲层（接法见 support/view-db.mjs）：写入带 ifMatch 和冲突、回执丢了重发同一批（写入编号）；
// 写入的时限（每次请求、一批的总时限，过了就停手交给编辑器重试）；读快照的时限。
import assert from 'node:assert/strict';
import test from 'node:test';
import { connectHistory } from '../plugin/view/host/capabilities/history.mjs';
import { waitFor } from './support/mock-coda.mjs';
import { start, textOf, within, docOf } from './support/view-db.mjs';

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

test('不是模块的失败回答（平台拒收等）不重发：交给编辑器当 unavailable，之后的写照常发出', { timeout: 3000 }, async (t) => {
  const { db, net } = await start(t);
  net.answerWrite = () => new Response('请求体太大', { status: 413 });
  const error = await db.capability.write([{ op: 'update', path: 'elements/e3', patch: { text: '太大' } }]).then(() => null, (failure) => failure);
  assert.equal(error?.code, 'unavailable');
  assert.equal(net.writes.length, 1);
  const receipt = await db.capability.write([{ op: 'update', path: 'elements/e4', patch: { text: '下一批' } }]);
  assert.equal(receipt.documents['elements/e4'].text, '下一批');
});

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
