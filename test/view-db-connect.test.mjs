// 视图的 db 能力（plugin/view/host/capabilities/db.mjs）接真实的缓冲层（接法见 support/view-db.mjs）：
// 启动只等请求来的快照、订阅（自己的写不回声）、断线重连（补发；续不上时收 reset、经请求重取快照，不来回重取）不重复不丢。
import assert from 'node:assert/strict';
import test from 'node:test';
import { connectComments } from '../plugin/view/host/capabilities/comments.mjs';
import { connectDb } from '../plugin/view/host/capabilities/db.mjs';
import { connectHistory } from '../plugin/view/host/capabilities/history.mjs';
import { saveState } from '../plugin/view/host/save-state.mjs';
import { sleep, waitFor } from './support/mock-coda.mjs';
import { start, textOf } from './support/view-db.mjs';

test('订阅：自己的写不回声，别人的写带 seq 推来（agent 的带 author）', async (t) => {
  const { db, heard, agent, reported } = await start(t, { writeDelayMs: 40 });
  assert.equal(db.initial.type, 'snapshot');
  assert.equal(db.initial.seq, 0);
  const receipt = await db.capability.write([{ op: 'update', path: 'elements/e3', patch: { text: '自己改的' } }]);
  assert.equal(receipt.seq, 1);
  assert.equal(receipt.documents['elements/e3'].text, '自己改的');
  await agent('elements/e4', 'agent 改的');
  await waitFor(() => heard.length === 1, 'agent 的改动');
  await sleep(50); // 只用来确认没有多余的事：自己的写不回声
  assert.deepEqual(heard.map((event) => [event.seq, event.author, Object.keys(event.changes)]), [[2, 'agent', ['elements/e4']]]);
  // 外壳收到的：请求来的快照（打开时就有，事件流随后才连上），自己的写开始、结束，两条 change（自己的也给外壳，算保存状态），写回后的 saved。
  // 事件流连上、回执谁先到不一定。
  await waitFor(() => reported.some((event) => event.type === 'saved'), '写回');
  const types = reported.map((event) => event.type);
  assert.equal(types[0], 'snapshot');
  assert.deepEqual([...new Set(types)].sort(), ['change', 'connection', 'saved', 'snapshot', 'write-end', 'write-start']);
  assert.equal(types.filter((type) => type === 'change').length, 2);
});

test('断线重连：补发缺的事件，每条只交一次；续不上收 reset，经请求重取快照，转成 resync，读到的是模块现在的样子', async (t) => {
  const { db, heard, agent, net } = await start(t);
  await agent('elements/e4', '一');
  await waitFor(() => heard.length === 1, '第一条');
  // 断开，断着的时候 agent 改了两次：重连后补发这两条。
  net.drop();
  await agent('elements/e4', '二');
  await agent('elements/e5', '三');
  await waitFor(() => heard.length === 3, '补发两条');
  await sleep(100); // 只用来确认没有多余的事：补发的不重复交
  assert.deepEqual(heard.map((event) => event.seq), [1, 2, 3]);
  assert.equal(heard[2].changes['elements/e5'].text, '三');
  assert.equal(db.sync.snapshots, 1);
  assert.equal(db.sync.resets, 0);
  assert.ok(db.sync.reconnects >= 1);
  // 模块那边纪元变了（重启过）：重连时收到 reset，经请求重取快照，交给编辑器一条 resync，不把改动当事件再交一遍。只改下一次连接的纪元。
  let once = true;
  net.rewrite = (path) => (once && /\/events/.test(path) ? ((once = false), path.replace(/epoch=[^&]+/, 'epoch=0000')) : path);
  net.drop();
  await agent('elements/e8', '断线时改的');
  await waitFor(() => db.sync.snapshots === 2, '快照');
  net.rewrite = (path) => path;
  assert.equal(db.sync.resets, 1);
  assert.deepEqual(heard.slice(3), [{ changes: {}, resync: true, epoch: db.sync.position.epoch, seq: 4 }]);
  assert.equal(await textOf(db, 'elements/e8'), '断线时改的');
  const listing = await db.capability.listing('elements');
  assert.equal(listing.seq, 4);
  assert.equal(listing.documents.find((doc) => doc.path === 'elements/e8').data.text, '断线时改的');
  // 之后照常一条一条来。
  await agent('elements/e8', '之后');
  await waitFor(() => heard.length === 5, '实时');
  assert.equal(heard[4].seq, 5);
});

test('纪元一直对不上：刚取完快照又收到 reset 时按退避重取，相邻两次至少隔排定的退避；对上之后停下', { timeout: 20_000 }, async (t) => {
  const { db, net, heard } = await start(t);
  const from = net.snapshotAt.length; // 启动那一次之后
  net.rewrite = (path) => (/\/events/.test(path) ? path.replace(/epoch=[^&]+/, 'epoch=0000') : path);
  net.drop();
  // 断开后重连收到 reset，马上重取（第一次）；之后每次刚取完又收到 reset，至少等 RETRY_MS 的 250、500、1000 毫秒再取。只设下限，机器慢了不误报。
  await waitFor(() => net.snapshotAt.length >= from + 4, '重取四次', 15_000);
  net.rewrite = (path) => path;
  const at = net.snapshotAt.slice(from, from + 4);
  const gaps = at.slice(1).map((time, i) => Math.round(time - at[i]));
  [250, 500, 1000].forEach((least, i) => assert.ok(gaps[i] >= least - 1, `第 ${i + 2} 次重取隔了 ${gaps[i]} 毫秒，应不少于 ${least}（${gaps.join('、')}）`));
  assert.ok(db.sync.resets >= 4);
  await waitFor(() => db.sync.connected && !db.sync.connections.at(-1).reset, '对上后连上', 10_000);
  const settled = { snapshots: db.sync.snapshots, resets: db.sync.resets };
  await sleep(600); // 只用来确认没有多余的事：对上之后不再重取
  assert.deepEqual({ snapshots: db.sync.snapshots, resets: db.sync.resets }, settled, '对上之后不再重取');
  assert.equal(heard.filter((event) => event.resync).length, settled.snapshots - 1, '每取一次快照告诉编辑器重读一次');
});

test('后台重取快照不会一直挂着：过了截止就中止请求、报断开、退避再取；同时的读跟着失败（unavailable）；回答了照常接上', { timeout: 10_000 }, async (t) => {
  const { db, net, reported } = await start(t, { stallMs: 200 });
  await waitFor(() => db.sync.connected, '连上');
  net.holdSnapshot = true;
  let once = true;
  net.rewrite = (path) => (once && /\/events/.test(path) ? ((once = false), path.replace(/epoch=[^&]+/, 'epoch=0000')) : path);
  const background = net.nextSnapshot();
  const aborted = net.nextAbort();
  net.drop();
  // 同步点：后台重取的请求到了。截止（200 毫秒）是计时器，这里接着的微任务一定在它之前：编辑器这时读，共用这次重取。
  await background;
  const read = db.capability.get('elements/e3').then(() => null, (error) => error);
  await aborted;
  assert.equal(net.snapshotAt.length, 2, '编辑器的读没另发请求');
  assert.equal((await read)?.code, 'unavailable');
  await waitFor(() => reported.at(-1)?.type === 'connection' && reported.at(-1).connected === false, '报断开');
  assert.match(db.sync.error.message, /取快照 0.2 秒没有回答/);
  net.holdSnapshot = false;
  await waitFor(() => db.sync.connected && db.sync.snapshots === 2, '回答了照常接上', 6000);
  assert.ok(db.sync.reconnects >= 1);
});

test('关掉时中止后台重取快照的请求', async (t) => {
  const { db, net } = await start(t);
  await waitFor(() => db.sync.connected, '连上');
  net.holdSnapshot = true;
  net.rewrite = (path) => (/\/events/.test(path) ? path.replace(/epoch=[^&]+/, 'epoch=0000') : path);
  const background = net.nextSnapshot();
  const aborted = net.nextAbort();
  net.drop();
  await background;
  db.close();
  await aborted;
  assert.equal(net.abortedSnapshots, 1);
  net.rewrite = (path) => path;
});

test('被后台重取换掉的快照请求，回答晚到也不生效：哈希仍是新纪元的，下一次 set 带新哈希，编辑器的读拿不到旧快照', async (t) => {
  const { db, net, buffer, id } = await start(t);
  await waitFor(() => db.sync.connected, '连上');
  const now = await buffer.snapshot(id);
  const e5 = now.documents.find((doc) => doc.path === 'elements/e5');
  // 1. 编辑器的 listing 在途，它的回答是旧纪元的（e5 的哈希也是旧的），等放行才到。
  const old = { ...now, epoch: 'old-epoch', documents: now.documents.map((doc) => (doc === e5 ? { ...doc, sha256: 'old-hash' } : doc)) };
  let release;
  const gate = new Promise((resolve) => { release = resolve; });
  net.answerSnapshot = async () => {
    await gate;
    return new Response(JSON.stringify(old), { headers: { 'content-type': 'application/json' } });
  };
  const arrived = net.nextSnapshot();
  const listing = db.capability.listing('elements').then((value) => value, (error) => error);
  await arrived;
  // 2. 收到 reset，后台重取以新纪元（模块现在的）完成。
  let once = true;
  net.rewrite = (path) => (once && /\/events/.test(path) ? ((once = false), path.replace(/epoch=[^&]+/, 'epoch=0000')) : path);
  net.drop();
  await waitFor(() => db.sync.snapshots === 2 && db.sync.connected, '后台重取完成、接上');
  assert.equal(db.sync.position.epoch, now.epoch);
  // 3. 旧回答这时才到：不记哈希、不交给编辑器。
  release();
  const got = await listing;
  assert.ok(got?.code === 'unavailable' || got?.epoch === now.epoch, `listing 拿到了 ${got?.epoch ?? got?.code}`);
  await db.capability.write([{ op: 'set', path: 'elements/e5', data: { ...e5.data, text: '换掉之后改的' } }]);
  assert.equal(net.writes.at(-1).writes[0].ifMatch, e5.sha256);
});

test('收到 reset 后重取快照失败：外壳收到断开（reset 本身不算断开），模块不认这个编号时交 gone', async (t) => {
  const { db, net, reported, id } = await start(t);
  await waitFor(() => db.sync.connected, '连上');
  // 重连时纪元对不上（reset），重取快照时模块不认这个编号（not_found）。
  net.rewrite = (path) => (/\/events/.test(path) ? path.replace(/epoch=[^&]+/, 'epoch=0000') : path.replace(id, '0'.repeat(24)));
  net.drop();
  await waitFor(() => reported.some((event) => event.type === 'gone'), 'gone');
  net.rewrite = (path) => path;
  assert.equal(db.sync.resets, 1);
  const states = reported.filter((event) => event.type === 'connection').map((event) => event.connected);
  assert.deepEqual(states, [true, false, true, false], '连上、断开、重连上、重取失败后断开');
});

test('启动只等请求来的快照，不等事件流：事件流一直连不上也照常打开；批注、版本、保存状态都从这份快照起，不靠任何实时事件', async (t) => {
  const state = saveState();
  let threads = null;
  let versions = 0;
  let views = [];
  const { db, net, buffer, id } = await start(t, {
    async prepare({ buffer, comments, id, net, takers }) {
      await comments.create(id, { anchor: '#wb-e3 > wx50005000:nth-of-type(1)', label: 'Shape "e3"', location: { x: 1, y: 2, ids: ['e3'] }, text: '已有的批注' });
      await buffer.write(id, [{ op: 'update', path: 'elements/e3', patch: { text: 'agent 改了还没写回' } }], { actor: 'agent' });
      net.blocked = true;
      const comment = connectComments({ id, session: 's1' });
      const history = connectHistory({ id, session: 's1' });
      comment.capability.onChange((list) => { threads = list; });
      history.capability.onChange(() => { versions += 1; });
      views = [comment, history];
      takers.add(comment.take);
      takers.add(history.take);
      takers.add(state.take);
    },
  });
  t.after(() => views.forEach((view) => view.close()));
  assert.equal(db.initial.type, 'snapshot');
  assert.equal(db.initial.saved, false);
  // 批注列表、版本面板只靠启动那份快照就有了（编辑器没调 list，事件流一条都没收到）；保存状态是「保存中」（模块里有没写回的改动）。
  await waitFor(() => threads?.length === 1, '批注列出');
  assert.equal(threads[0].messages[0].text, '已有的批注');
  await waitFor(() => versions > 0, '版本面板收到通知');
  // 第一次连事件流就失败：外壳也知道断开了，保存状态照快照的结果。
  await waitFor(() => state.text() === '保存中 · 和插件断开了，正在重连', '保存中，且看得出断开');
  assert.deepEqual([db.sync.events, db.sync.connected], [0, false]);
  assert.ok(net.eventRequests >= 1, '事件流照常在连');
  // 事件流恢复后照常连上，写回的 saved 照常到。
  net.blocked = false;
  await waitFor(() => db.sync.connected, '连上', 6000);
  await buffer.flush(id);
  await waitFor(() => state.text() === '已保存', '已保存');
});

test('重连时模块回答 not_found（文件被删、模块不认这个编号）：不再重连，外壳收到 gone；编辑器收不到任何事件（元素不会被当成删了），写以 unavailable 失败', async (t) => {
  const { db, net, heard, reported, id } = await start(t);
  // 没带正文的 404（不是模块的回答，failureOf 当 unavailable）：照常重连。
  net.answerEvents = () => new Response('', { status: 404 });
  net.drop();
  await waitFor(() => net.eventRequests >= 3, '没带正文的 404 照常重连');
  assert.equal(db.sync.gone, null);
  net.answerEvents = null;
  await waitFor(() => db.sync.connected, '重新连上');
  // 模块自己回答 not_found：交一条 gone，不再重连。
  net.rewrite = (path) => path.replace(id, '0'.repeat(24));
  net.drop();
  await waitFor(() => reported.some((event) => event.type === 'gone'), 'gone');
  const requests = net.eventRequests;
  await sleep(700); // 只用来确认没有多余的事：比前两次重连的等待（250、500 毫秒）都长，不再重连
  assert.equal(net.eventRequests, requests, '不应再重连');
  const gone = reported.find((event) => event.type === 'gone');
  assert.equal(gone.error.code, 'not_found');
  assert.match(db.sync.gone.message, /没有这个文件编号/);
  assert.equal(db.sync.connected, false);
  assert.deepEqual(heard, [], '编辑器不应收到任何事件');
  const writes = net.writes.length;
  const write = await db.capability.write([{ op: 'update', path: 'elements/e3', patch: { text: '断了之后改的' } }]).then(() => null, (failure) => failure);
  assert.equal(write?.code, 'unavailable');
  assert.equal(net.writes.length, writes, '停止同步后写不再发给模块');
  assert.equal(reported.at(-1).type, 'write-failed');
  net.rewrite = (path) => path;
});

test('启动停下（signal 中止）：事件流断开，之后的改动不再交给编辑器和外壳，写不再发给模块、以 unavailable 失败', async (t) => {
  const stop = new AbortController();
  const { db, net, heard, reported, agent } = await start(t, { signal: stop.signal });
  stop.abort();
  await waitFor(() => [...net.streams].every((controller) => controller.signal.aborted), '事件流断开');
  const seen = reported.length;
  const requests = net.eventRequests;
  await agent('elements/e1', '停下之后 agent 改的');
  await sleep(300); // 只用来确认没有多余的事：停下之后 agent 的改动不再交出去、不再重连
  assert.deepEqual(heard, [], '编辑器不应再收到事件');
  assert.equal(reported.length, seen, '外壳不应再收到事件');
  assert.equal(net.eventRequests, requests, '不应再重连');
  const writes = net.writes.length;
  const write = await db.capability.write([{ op: 'update', path: 'elements/e3', patch: { text: '停下之后改的' } }]).then(() => null, (failure) => failure);
  assert.equal(write?.code, 'unavailable');
  assert.equal(net.writes.length, writes, '停下之后写不再发给模块');
});

// 限时：打开不该永远不结束，也不该因为事件流失败而失败。
test('启动：快照请求失败就以失败结束、不连事件流；快照到了而事件流是空的或出错，照常打开，事件流退避重连', { timeout: 5000 }, async (t) => {
  const realFetch = globalThis.fetch;
  t.after(() => { globalThis.fetch = realFetch; });
  const refused = { error: { code: 'not_found', message: '没有这个文件编号' } };
  let events = 0;
  globalThis.fetch = async (input) => {
    if (/\/events/.test(String(input))) events += 1;
    return new Response(JSON.stringify(refused), { status: 404 });
  };
  const error = await connectDb({ id: '0'.repeat(24), session: 's1', report: () => {} }).then(() => null, (failure) => failure);
  assert.deepEqual([error?.code, events], ['not_found', 0]);

  const bodies = {
    empty: () => '',
    broken: () => new ReadableStream({ start: (controller) => controller.error(new Error('流断了')) }),
  };
  for (const [kind, body] of Object.entries(bodies)) {
    let requests = 0;
    globalThis.fetch = async (input) => {
      if (!/\/events/.test(String(input))) return new Response(JSON.stringify({ epoch: 'e', seq: 0, documents: [], problem: null, saved: true, version: 0 }));
      requests += 1;
      return new Response(body(), { headers: { 'content-type': 'application/x-ndjson' } });
    };
    const db = await connectDb({ id: '0'.repeat(24), session: 's1', report: () => {} });
    assert.equal(db.initial.seq, 0, kind);
    await waitFor(() => requests >= 3, `${kind}：事件流退避重连`);
    assert.equal(db.sync.gone, null);
    db.close();
  }
});

test('版本列表带上模块算的摘要：这一版动了哪几个元素', async (t) => {
  const { agent, id } = await start(t);
  await agent('elements/e4', '助手改的');
  const view = connectHistory({ id, session: 's1' });
  t.after(() => view.close());
  view.setScope('all');
  const [newest] = (await view.capability.list()).versions;
  assert.deepEqual(newest.summary, { elements: { count: 1, ids: ['e4'] }, meta: false });
});
