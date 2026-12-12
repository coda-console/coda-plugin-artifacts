// 视图的 db 能力（plugin/view/host/capabilities/db.mjs）接真实的缓冲层：在 Node 里把视图的 fetch 接到 files 服务的处理函数上，
// 测启动只等请求来的快照、订阅（自己的写不回声）、断线重连（补发；续不上时收 reset、经请求重取快照，不来回重取）不重复不丢、
// 写入带 ifMatch 和冲突、回执丢了重发同一批（写入编号）；写入的时限（每次请求、一批的总时限，过了就停手交给编辑器重试）。
// 读快照的时限；写入结果不明后的对账（接真的编辑器同步引擎 live-store，撤销之后视图和文件一致、栏上先核对再「已保存」）；改的文档已被别处删掉时栏上的说法。
// 视图的 comments 能力（capabilities/comments.mjs）接真实的批注：创建存进模块、别处的改动经事件流交给 onChange、发给 agent。
// 视图的 history 能力（capabilities/history.mjs）接真实的版本：按会话列出、切到全部、读一版、diff、恢复。
import assert from 'node:assert/strict';
import { readFile, rename, writeFile } from 'node:fs/promises';
import test from 'node:test';
import { createBuffer } from '../plugin/lib/buffer.mjs';
import { createComments } from '../plugin/lib/comments.mjs';
import { filesHandler } from '../plugin/lib/service.mjs';
import { connectComments } from '../plugin/view/host/capabilities/comments.mjs';
import { createCapabilities, resendAsk } from '../plugin/view/host/capabilities/index.mjs';
import { connectDb } from '../plugin/view/host/capabilities/db.mjs';
import { connectHistory } from '../plugin/view/host/capabilities/history.mjs';
import { deliveryRows } from '../plugin/view/host/delivery-state.mjs';
import { reloader } from '../plugin/view/host/reload.mjs';
import { saveState } from '../plugin/view/host/save-state.mjs';
import { call } from '../plugin/view/host/service.mjs';
import { createLiveStore } from '../vendor/open-artifacts/packages/live-store/src/engine.ts';
import { readJson, setup, sleep, waitFor } from './support/mock-coda.mjs';

const SERVICE = 'coda-view://service/';

/**
 * 缓冲层、files 服务，和视图用的 fetch（装到 globalThis 上）。
 * `writeDelayMs` 默认很长：不写回，就没有 saved 事件占序号。net.drop() 断开所有事件流；net.blocked 为真时事件流的请求回答 503；net.rewrite 改写请求的地址（模拟模块那边纪元变了、文件编号没了）；
 * net.loseReceipt 是函数时，下一个写请求照常交给模块，然后调它，再让 fetch 失败（回执在路上丢了）；
 * net.failWrites 大于 0 时，写请求不交给模块、让 fetch 失败（连不上），每次减一（Infinity 一直连不上）；
 * net.holdWrites 大于 0 时，下一个写请求不交给模块、一直不回答，直到被中止，每次减一；net.abortedWrites 数被中止的；
 * net.delayWrite 是函数时，下一个写请求先不交给模块、调它，一直不回答直到被中止；之后 net.landDelayed() 才把它交给模块（中止之前模块已经收下、排在队里，晚些才执行）；
 * net.writes 记下每个 POST 的请求体（写请求是每一次发出，不是每一次落地）；
 * net.answerWrite 是函数时，下一个写请求不交给模块，回答它给的 Response（模拟平台拒收）；
 * net.breakBody 为 { how, then } 时，下一个写请求照常交给模块，然后调 then，再回答 200 和读不出的正文：how 为 'cut' 读到一半断开，'garbled' 是解析不了的半截 JSON；
 * net.failComments 大于 0 时，列出批注（GET …/comments）的请求就让 fetch 失败，每次减一；
 * net.answerEvents 是函数时，事件流的请求不交给模块，回答它给的 Response（模拟不是模块回答的 404）。net.eventRequests 数事件流的请求。
 * 取快照的请求：net.snapshotAt 记下每次的时刻；net.nextSnapshot() 回答一个 Promise，下一个请求到了（还没回答）就兑现，是测试的同步点；
 * net.answerSnapshot 是函数时，下一个请求不交给模块，回答它给的 Response（可以是 Promise），不管请求有没有被中止（回答已经在路上）；
 * net.holdSnapshot 为真时，请求一直不回答，直到被中止（中止了就失败，含到达前就已中止的）：net.abortedSnapshots 数被中止的，net.nextAbort() 下一次中止时兑现。
 * `stallMs` 交给 connectDb（事件流和后台重取快照的截止），`readMs` 也是（读和对账取快照的时限）。
 * `prepare({ buffer, comments, id, net, takers })`：连上之前先做（准备批注、没写回的改动，挡住事件流，接上要收启动那份快照的）。
 */
async function start(t, { writeDelayMs = 60_000, signal, stallMs, readMs, attemptMs, limitMs, prepare = async () => {} } = {}) {
  const env = await setup();
  const buffer = createBuffer({ coda: env.mock.coda, state: env.state, writeDelayMs, idleMs: 60_000, heartbeatMs: 60_000, watchDelayMs: 20 });
  const comments = createComments({ coda: env.mock.coda, state: env.state, buffer });
  const handler = filesHandler(buffer, comments, env.state);
  const net = { streams: new Set(), writes: [], blocked: false, rewrite: (url) => url, loseReceipt: null, answerWrite: null, breakBody: null, failComments: 0, answerEvents: null, eventRequests: 0, holdSnapshot: false, abortedSnapshots: 0, snapshotAt: [], answerSnapshot: null, failWrites: 0, holdWrites: 0, abortedWrites: 0 };
  const arrivals = [];
  const aborts = [];
  net.nextSnapshot = () => new Promise((resolve) => arrivals.push(resolve));
  net.nextAbort = () => new Promise((resolve) => aborts.push(resolve));
  net.drop = () => {
    for (const controller of net.streams) controller.abort();
    net.streams.clear();
  };
  const realFetch = globalThis.fetch;
  globalThis.fetch = async (input, init = {}) => {
    let path = String(input).slice(SERVICE.length).replace(/^files\//, '');
    const events = /\/events(\?|$)/.test(path);
    if (events) net.eventRequests += 1;
    if (events && net.blocked) return new Response(JSON.stringify({ error: { code: 'unavailable', message: '测试里断开' } }), { status: 503 });
    if (events && net.answerEvents) return net.answerEvents();
    if (/\/snapshot$/.test(path)) {
      net.snapshotAt.push(performance.now());
      for (const arrived of arrivals.splice(0)) arrived();
      // 像真的 fetch 一样经过一轮 I/O：去掉退避时来回重取不会只靠微任务把计时器饿住（那样测试只会整个超时，看不出是哪条断言）。
      await new Promise((resolve) => setImmediate(resolve));
      const answer = net.answerSnapshot;
      net.answerSnapshot = null;
      if (answer) return answer();
      if (net.holdSnapshot) {
        return new Promise((_, reject) => {
          const fail = () => {
            net.abortedSnapshots += 1;
            for (const aborted of aborts.splice(0)) aborted();
            reject(init.signal.reason);
          };
          if (init.signal.aborted) fail();
          else init.signal.addEventListener('abort', fail, { once: true });
        });
      }
    }
    path = net.rewrite(path);
    if (init.body) net.writes.push(JSON.parse(init.body));
    if (/\/write$/.test(path) && net.failWrites > 0) {
      net.failWrites -= 1;
      throw new TypeError('Failed to fetch');
    }
    if (/\/write$/.test(path) && net.delayWrite) {
      const then = net.delayWrite;
      net.delayWrite = null;
      then();
      net.landDelayed = () => handler(new Request(`http://service/${path}`, { method: 'POST', body: init.body }), { caller: { local: true }, signal: new AbortController().signal });
      return new Promise((_, reject) => init.signal.addEventListener('abort', () => {
        net.abortedWrites += 1;
        reject(init.signal.reason);
      }, { once: true }));
    }
    if (/\/write$/.test(path) && net.holdWrites > 0) {
      net.holdWrites -= 1;
      return new Promise((_, reject) => init.signal?.addEventListener('abort', () => {
        net.abortedWrites += 1;
        reject(init.signal.reason);
      }, { once: true }));
    }
    const controller = new AbortController();
    init.signal?.addEventListener('abort', () => controller.abort());
    if (events) net.streams.add(controller);
    if (/\/comments$/.test(path) && !init.method && net.failComments > 0) {
      net.failComments -= 1;
      throw new TypeError('Failed to fetch');
    }
    const answer = /\/write$/.test(path) && net.answerWrite;
    if (answer) {
      net.answerWrite = null;
      return answer();
    }
    const response = await handler(new Request(`http://service/${path}`, init), { caller: { local: true }, signal: controller.signal });
    const broken = /\/write$/.test(path) && net.breakBody;
    if (broken) {
      net.breakBody = null;
      const half = (await response.text()).slice(0, 20);
      await broken.then();
      const body = broken.how === 'cut'
        ? new ReadableStream({ start: (stream) => { stream.enqueue(new TextEncoder().encode(half)); stream.error(new TypeError('network error')); } })
        : half;
      return new Response(body, { status: 200, headers: { 'content-type': 'application/json' } });
    }
    const lose = /\/write$/.test(path) && net.loseReceipt;
    if (!lose) return response;
    net.loseReceipt = null;
    await lose();
    throw new TypeError('Failed to fetch');
  };
  const { id } = await buffer.open({ session: 's1', path: 'board.board.json' });
  const reported = [];
  const takers = new Set(); // 也要收事件流事件的（视图的 comments 能力）
  const report = (event) => {
    reported.push(event);
    for (const take of takers) take(event);
  };
  await prepare({ buffer, comments, id, net, takers });
  const db = await connectDb({ id, session: 's1', report, signal, stallMs, readMs, attemptMs, limitMs });
  t.after(async () => {
    db.close();
    globalThis.fetch = realFetch;
    await buffer.close();
  });
  const heard = [];
  db.capability.onChange((event) => heard.push(event));
  const agent = (path, text) => buffer.write(id, [{ op: 'update', path, patch: { text } }], { actor: 'agent' });
  return { ...env, buffer, comments, id, db, net, heard, reported, takers, agent };
}

const textOf = async (db, path) => (await db.capability.get(path))?.text;

// 「一直不落定」要红在断言上：等到 `ms` 还没落定就回答 NEVER（计时器随后清掉）。
const NEVER = '一直没落定';
async function within(promise, ms) {
  let timer;
  try {
    return await Promise.race([promise, new Promise((resolve) => { timer = setTimeout(() => resolve(NEVER), ms); })]);
  } finally {
    clearTimeout(timer);
  }
}
const reached = (check, ms = 3000) => waitFor(check, '', ms).then(() => true, () => false);

// 真的编辑器同步引擎（OA 的 live-store，我们改过的那份）接这一页的 db 能力：值就是「路径 → 文档」，只管 elements。
const elementsCodec = {
  collections: ['elements'],
  metaPath: 'board/meta',
  decompose: (value) => new Map(Object.entries(value)),
  compose: (documents) => ({ value: Object.fromEntries(documents) }),
  replaceOnly: () => false,
  refuse: () => undefined,
};
async function editorOn(t, db) {
  const live = createLiveStore({ transport: db.capability, codec: elementsCodec, initial: {} });
  t.after(() => live.dispose());
  await waitFor(() => live.getSnapshot().loadState === 'live', '编辑器载入');
  return live;
}
// 外壳栏上的字：db 交给外壳的事件，加编辑器现在的同步状态（没给 live 时当编辑器没有要送的）。
function barOf(reported, live) {
  const state = saveState();
  for (const event of reported) state.take(event);
  const sync = live?.getSnapshot();
  state.take({ type: 'editor-sync', pending: sync?.pending ?? 0, parked: sync?.parked ?? [] });
  return state.text();
}
const docOf = async (buffer, id, path) => (await buffer.snapshot(id)).documents.find((doc) => doc.path === path)?.data ?? null;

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
  assert.match(db.sync.error, /取快照 0.2 秒没有回答/);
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
  await waitFor(() => state.text() === '保存中 · 和模块断开了，正在重连', '保存中，且看得出断开');
  assert.deepEqual([db.sync.events, db.sync.connected], [0, false]);
  assert.ok(net.eventRequests >= 1, '事件流照常在连');
  // 事件流恢复后照常连上，写回的 saved 照常到。
  net.blocked = false;
  await waitFor(() => db.sync.connected, '连上', 6000);
  await buffer.flush(id);
  await waitFor(() => state.text() === '已保存', '已保存');
});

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
  assert.match(db.sync.gone, /没有这个文件编号/);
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

test('批注和 Ask 发给外壳选定的会话（target），发的这一页也靠事件流的 deliveries 事件知道结果；label 是线程的标签', async (t) => {
  const { db, id, mock, takers, workspace } = await start(t);
  mock.threads.s2 = { path: workspace, state: 'ready', project: { id: 'project-1', name: '示例项目' } };
  let target = 's2';
  const view = connectComments({ id, session: 's1', target: () => target });
  t.after(view.close);
  takers.add(view.take);
  const notices = [];
  takers.add((event) => event.type === 'deliveries' && notices.push(event.rev));
  const sent = () => notices.length;
  const created = await view.capability.create({ anchor: '', label: '整块白板', text: '看看' });
  await view.capability.list();
  assert.equal(view.label(created.id), '整块白板');
  assert.equal(view.label('t-nothere'), null);
  assert.deepEqual(view.agents(), []);
  await view.capability.sendToAgent(created.id);
  await waitFor(() => sent() === 1, '批注的 deliveries 事件');
  await waitFor(() => view.agents().length === 1, '列出带 agent 状态的线程');
  assert.deepEqual(view.agents(), [{ thread: created.id, status: 'delivered' }]);
  assert.equal(mock.told.at(-1).session, 's2');
  const { agent } = createCapabilities({ db: db.capability, comments: view.capability, id, session: 's1', target: () => target });
  assert.deepEqual(await agent.send({ text: '排整齐' }), { status: 'delivered' });
  await waitFor(() => sent() === 2, 'Ask 的 deliveries 事件');
  assert.equal(mock.told.at(-1).session, 's2');
});

test('Ask 的重发按那一行的投递编号走模块：重开视图后发的是那一条；另一页后来失败的 Ask，本页列出后重发的是显示的那条，不是本页较早的', async (t) => {
  const { db, id, mock } = await start(t);
  const failing = (session) => { mock.threads[session] = new Error('查不到工作目录'); };
  const rows = async () => deliveryRows(await call(`files/files/${id}/deliveries`));
  // 本页：Ask「先排整齐」没送到。
  failing('gone');
  const pageA = createCapabilities({ db: db.capability, comments: null, id, session: 's1', target: () => 'gone' });
  assert.equal((await pageA.agent.send({ text: '先排整齐' })).status, 'failed');
  // 重开视图：新的一页只从模块取送达状态，那一行能重发，重发的就是「先排整齐」。
  const [first] = await rows();
  assert.deepEqual([first.label, first.ok, first.retry], ['问 agent', false, true]);
  const told = mock.told.length;
  await resendAsk({ id, session: 's1', to: 's1', delivery: first.delivery });
  assert.equal(mock.told.length, told + 1);
  assert.match(mock.told.at(-1).text, /先排整齐/);
  // 另一页后来的 Ask「再改颜色」也没送到：本页列出的是它，重发发出的也是它。
  const pageB = createCapabilities({ db: db.capability, comments: null, id, session: 's9', target: () => 'gone' });
  assert.equal((await pageB.agent.send({ text: '再改颜色' })).status, 'failed');
  const [latest] = await rows();
  assert.deepEqual([latest.ok, latest.retry], [false, true]);
  assert.notEqual(latest.delivery, first.delivery);
  await resendAsk({ id, session: 's1', to: 's1', delivery: latest.delivery });
  assert.match(mock.told.at(-1).text, /再改颜色/);
  assert.doesNotMatch(mock.told.at(-1).text, /先排整齐/);
  // 按编号认：较早那一行的编号仍然发「先排整齐」。
  await resendAsk({ id, session: 's1', to: 's1', delivery: first.delivery });
  assert.match(mock.told.at(-1).text, /先排整齐/);
  // 没存请求原文的老记录、不存在的编号：模块重发不了。
  await assert.rejects(resendAsk({ id, session: 's1', to: 's1', delivery: 'd-000000000000' }), { code: 'not_found' });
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

test('不是模块的失败回答（平台拒收等）不重发：交给编辑器当 unavailable，之后的写照常发出', { timeout: 3000 }, async (t) => {
  const { db, net } = await start(t);
  net.answerWrite = () => new Response('请求体太大', { status: 413 });
  const error = await db.capability.write([{ op: 'update', path: 'elements/e3', patch: { text: '太大' } }]).then(() => null, (failure) => failure);
  assert.equal(error?.code, 'unavailable');
  assert.equal(net.writes.length, 1);
  const receipt = await db.capability.write([{ op: 'update', path: 'elements/e4', patch: { text: '下一批' } }]);
  assert.equal(receipt.documents['elements/e4'].text, '下一批');
});

// 第二次整体评审 #2：宿主无限期重发、编辑器 60 秒后另发一批，两套重试叠在一起。现在宿主只在总时限内把同一批送到，之后交给编辑器。
const tries = (net, writeId) => net.writes.filter((body) => body.writeId === writeId);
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

// 0.1.2 第 3 块 #2：一批写结果不明（模块其实收下了），之后人撤销了：原来编辑器以为模块还是旧值，栏上「已保存」，文件和视图不一致。
test('写入结果不明而模块收下了，随后撤销：对账前栏上在核对、不是「已保存」；对账后视图以模块为准、和文件一致，栏上回到「已保存」', { timeout: 15_000 }, async (t) => {
  const { db, net, buffer, id, reported, file, agent } = await start(t, { writeDelayMs: 40, attemptMs: 1000, limitMs: 600 });
  const live = await editorOn(t, db);
  const before = live.value()['elements/e3'];
  // 第一次请求模块收下了、回执丢了；之后一直连不上，到总时限放弃。
  net.loseReceipt = () => { net.failWrites = Infinity; };
  // 同步点：对账取快照的请求停在这里，放行才回答（回答放行时模块里的样子）。
  let release;
  const gate = new Promise((resolve) => { release = resolve; });
  net.answerSnapshot = async () => {
    await gate;
    return new Response(JSON.stringify(await buffer.snapshot(id)), { headers: { 'content-type': 'application/json' } });
  };
  live.commit({ ...live.value(), 'elements/e3': { ...before, text: '改的' } });
  await live.flush(); // 那批以 unavailable 失败、编辑器排好重试时落定
  net.failWrites = 0;
  assert.equal((await docOf(buffer, id, 'elements/e3')).text, '改的', '模块其实收下了');
  // 编辑器重试之前（最早 300 毫秒后）人撤销了：编辑器没有要送的了。
  live.commit({ ...live.value(), 'elements/e3': before });
  await live.flush();
  assert.equal(live.getSnapshot().pending, 0);
  assert.equal(live.value()['elements/e3'].text, before.text);
  const checking = barOf(reported, live);
  assert.doesNotMatch(checking, /已保存/);
  assert.match(checking, /^正在和模块核对/);
  // agent 随后改了别处，编辑器听到了：对账的快照不比编辑器听到的新，光说「重读」它不会重读，要靠带上的 e3 的值。
  await agent('elements/e4', 'agent 改的');
  assert.ok(await reached(() => live.value()['elements/e4'].text === 'agent 改的'), '编辑器听到 agent 的改动');
  // 放行对账：编辑器以模块的内容为准，视图回到「改的」，和模块、文件一致。
  release();
  assert.ok(await reached(() => live.value()['elements/e3'].text === '改的'), `对账后视图仍是 ${live.value()['elements/e3'].text}`);
  assert.deepEqual(live.value()['elements/e3'], await docOf(buffer, id, 'elements/e3'));
  assert.ok(await reached(() => barOf(reported, live) === '已保存'), `栏上：${barOf(reported, live)}`);
  assert.match(await readFile(file, 'utf8'), /改的/);
});

test('对账请求一直不回答：每次到时限就中止、退避后另发一次；关闭视图后中止在途的、不再发', { timeout: 15_000 }, async (t) => {
  const { db, net, reported } = await start(t, { readMs: 100, attemptMs: 1000, limitMs: 400 });
  const from = net.snapshotAt.length;
  net.holdSnapshot = true;
  net.loseReceipt = () => { net.failWrites = Infinity; };
  let aborted = net.nextAbort();
  const error = await db.capability.write([{ op: 'update', path: 'elements/e3', patch: { text: '改的' } }]).then(() => null, (failure) => failure);
  assert.equal(error?.code, 'unavailable');
  // 连着两次不回答：各自到时限（100 毫秒）中止，退避后另发下一次。
  for (const n of [1, 2]) {
    const next = net.nextSnapshot();
    assert.notEqual(await within(aborted, 2000), NEVER, `第 ${n} 次请求到时限没有中止`);
    assert.equal(net.abortedSnapshots, n);
    assert.notEqual(await within(next, 3000), NEVER, `第 ${n} 次中止后没有另发`);
    assert.equal(net.snapshotAt.length - from, n + 1);
    aborted = net.nextAbort();
  }
  assert.match(barOf(reported), /^正在和模块核对/);
  // 第三次在途时关闭：中止它，之后不再发。
  db.close();
  assert.notEqual(await within(aborted, 2000), NEVER, '关闭没有中止在途的请求');
  assert.equal(net.abortedSnapshots, 3);
  await sleep(1500); // 只用来确认没有多余的事：关了之后不再取（这时的下一档退避是 1 秒）
  assert.equal(net.snapshotAt.length - from, 3);
  assert.equal(reported.some((event) => event.type === 'checked'), false);
});

// 评审 #1：核对完成后栏上按对账那份快照的实际状态算（还没写回、带着写回问题），不回到「已保存」。
test('核对完成时栏上按那份快照算：模块还没写回是「保存中」，带着写回问题就写那个问题', { timeout: 10_000 }, async (t) => {
  const { db, net, buffer, id, reported } = await start(t, { attemptMs: 1000, limitMs: 400 });
  await waitFor(() => db.sync.connected, '连上');
  // 事件流断着：外壳听不到那批的 change，只能从对账的快照知道模块里变了、还没写回。
  net.blocked = true;
  net.drop();
  const doubtful = async (path, text) => {
    net.loseReceipt = () => { net.failWrites = Infinity; };
    const error = await db.capability.write([{ op: 'update', path, patch: { text } }]).then(() => null, (failure) => failure);
    net.failWrites = 0;
    assert.equal(error?.code, 'unavailable');
    const count = reported.filter((event) => event.type === 'checked').length;
    assert.ok(await reached(() => reported.filter((event) => event.type === 'checked').length > count), '对账没完成');
  };
  await doubtful('elements/e3', '一');
  assert.equal((await buffer.snapshot(id)).saved, false);
  assert.match(barOf(reported), /^保存中/);
  // 这一回对账的快照带着写回问题。
  net.answerSnapshot = async () => new Response(JSON.stringify({ ...(await buffer.snapshot(id)), problem: { code: 'write_failed', message: '没有权限' } }), { headers: { 'content-type': 'application/json' } });
  await doubtful('elements/e4', '二');
  assert.match(barOf(reported), /^写回失败：没有权限/);
});

test('对账的快照比事件流已经处理到的旧：不把位置和栏上的保存状态往回拉，核对照样完成', { timeout: 10_000 }, async (t) => {
  const { db, net, buffer, id, reported, heard } = await start(t, { writeDelayMs: 600, attemptMs: 1000, limitMs: 400 });
  await waitFor(() => db.sync.connected, '连上');
  // 对账的请求到达时冻结那时的快照（还没写回），等放行才回答。
  let release;
  let froze;
  const gate = new Promise((resolve) => { release = resolve; });
  const freezing = new Promise((resolve) => { froze = resolve; });
  net.answerSnapshot = async () => {
    const frozen = await buffer.snapshot(id);
    froze(frozen);
    await gate;
    return new Response(JSON.stringify(frozen), { headers: { 'content-type': 'application/json' } });
  };
  net.loseReceipt = () => { net.failWrites = Infinity; };
  assert.equal((await db.capability.write([{ op: 'update', path: 'elements/e3', patch: { text: '改的' } }]).then(() => null, (error) => error))?.code, 'unavailable');
  net.failWrites = 0;
  const frozen = await freezing;
  assert.equal(frozen.saved, false);
  // 写回的 saved 事件先经事件流到了，之后才放行那份旧快照。
  await waitFor(() => reported.some((event) => event.type === 'saved'), '写回');
  const position = db.sync.position.seq;
  assert.ok(position > frozen.seq);
  release();
  assert.ok(await reached(() => reported.some((event) => event.type === 'checked')), '核对没完成');
  assert.equal(db.sync.position.seq, position, '位置往回退了');
  assert.equal(heard.filter((event) => event.resync).at(-1).changes['elements/e3'].text, '改的');
  assert.equal(barOf(reported), '已保存');
});

// 外部「先写临时文件再改名」地把文件里元素 `elementId` 的 text 改成 `text`。
async function editExternally(file, elementId, text) {
  const value = await readJson(file);
  value.items.find((item) => item.id === elementId).text = text;
  await writeFile(`${file}.external`, JSON.stringify(value, null, 2));
  await rename(`${file}.external`, file);
}

// 第二轮评审 #1：对账的快照不推进事件流的位置，之后才到的 conflict 照常交给外壳；快照已含的 change 迟到时不交给编辑器。
test('对账的快照先到、conflict 后到：外壳照常收到冲突通知，快照已含的改动迟到时不把内容改回去', { timeout: 10_000 }, async (t) => {
  const { db, net, buffer, id, reported, heard, file } = await start(t, { attemptMs: 1000, limitMs: 400 });
  await waitFor(() => db.sync.connected, '连上');
  // 事件流断着、位置还在：这期间的事件要等重连补发，晚于对账的快照到。
  net.blocked = true;
  net.drop();
  let release;
  const gate = new Promise((resolve) => { release = resolve; });
  net.answerSnapshot = async () => {
    await gate;
    return new Response(JSON.stringify(await buffer.snapshot(id)), { headers: { 'content-type': 'application/json' } });
  };
  net.loseReceipt = () => { net.failWrites = Infinity; };
  assert.equal((await db.capability.write([{ op: 'update', path: 'elements/e3', patch: { text: '改的' } }]).then(() => null, (error) => error))?.code, 'unavailable');
  net.failWrites = 0;
  // 那批进了模块、还没写回时，文件里同一个元素被外部改了：冲突，外部的赢。
  await editExternally(file, 'e3', '文件里改的');
  await waitFor(async () => (await docOf(buffer, id, 'elements/e3')).text === '文件里改的', '外部改动合并');
  release();
  assert.ok(await reached(() => reported.some((event) => event.type === 'checked')), '核对没完成');
  assert.equal(heard.filter((event) => event.resync).at(-1).changes['elements/e3'].text, '文件里改的');
  assert.equal(reported.some((event) => event.type === 'conflict'), false);
  const after = heard.length;
  // 事件流恢复，补发断着时的事件：冲突通知照常交给外壳，那批（「改的」）和外部合并的 change 快照已经含了，不再交给编辑器。
  net.blocked = false;
  assert.ok(await reached(() => reported.some((event) => event.type === 'conflict')), '冲突通知被吞掉了');
  assert.equal(reported.find((event) => event.type === 'conflict').path, 'elements/e3');
  assert.deepEqual(heard.slice(after).filter((event) => 'elements/e3' in event.changes), [], '快照已含的改动又交给了编辑器');
});

// 真的保存状态加真的 reloader 接在 db 的 report 上（和外壳一样：每条事件交给保存状态，再让确认重新看一遍）。
function leaving() {
  const state = saveState();
  const calls = [];
  const asked = [];
  const control = reloader({ location: { replace: (url) => calls.push(url) }, entry: 'coda-view://view/view/index.html', coda: {}, show: () => {}, ask: (one) => asked.push(one), unsaved: () => state.unsaved(), status: () => state.text(), setTimer: () => null, clearTimer: () => {} });
  const take = (event) => {
    state.take(event);
    control.refresh();
  };
  // 选「等保存完再重新打开」。
  const wait = () => {
    control.confirmReopen();
    asked.at(-1).choices.find((choice) => choice.id === 'wait').run();
  };
  return { state, calls, take, wait };
}

// 模块里的事件（直接接缓冲层，不经视图的事件流）：测试用它知道「模块里发生了什么」，不靠固定等待。
async function moduleEvents(buffer, id) {
  const seen = [];
  const waiting = [];
  await buffer.connect(id, {}, { send(event) { seen.push(event); for (const look of waiting.splice(0)) look(); }, end() {} });
  const until = (check) => new Promise((resolve) => {
    const look = () => (check(seen) ? resolve() : waiting.push(look));
    look();
  });
  return { seen, until };
}

// 评审：第一批写结果不明、对账的快照在路上耽搁了；这期间另一批写成功，回执先到。旧快照晚到，不能把保存状态拉回「已保存」，等保存的页面也不能被提前切走。
test('比已知回执旧的快照晚到：不回到「已保存」，等保存完再切换的页面不跳；事件流补上、写回确认后才跳，只跳一次', { timeout: 15_000 }, async (t) => {
  const page = leaving();
  const { db, net, buffer, id, reported } = await start(t, { writeDelayMs: 40, attemptMs: 1000, limitMs: 400, prepare: ({ takers }) => takers.add(page.take) });
  await waitFor(() => db.sync.connected, '连上');
  const module = await moduleEvents(buffer, id);
  const savedCount = (count) => (seen) => seen.filter((event) => event.type === 'saved').length >= count;
  const firstSaved = module.until(savedCount(1));
  // 事件流断着：回执之后的事件要等重连补发，晚于对账的快照到。
  net.blocked = true;
  net.drop();
  let release;
  let froze;
  const gate = new Promise((resolve) => { release = resolve; });
  const freezing = new Promise((resolve) => { froze = resolve; });
  net.answerSnapshot = async () => {
    await firstSaved; // 第一批已经写回文件，再冻结快照
    const frozen = await buffer.snapshot(id);
    froze(frozen);
    await gate;
    return new Response(JSON.stringify(frozen), { headers: { 'content-type': 'application/json' } });
  };
  net.loseReceipt = () => { net.failWrites = Infinity; };
  assert.equal((await db.capability.write([{ op: 'update', path: 'elements/e3', patch: { text: '改的' } }]).then(() => null, (error) => error))?.code, 'unavailable');
  net.failWrites = 0;
  const frozen = await freezing;
  assert.equal(frozen.saved, true, '对账取到的是已保存的快照');
  assert.match(page.state.text(), /^正在和模块核对/);
  page.wait();
  // 另一批写成功，回执（序号比那份快照新）先到；模块把它写回文件，写回的 saved 事件在断着的事件流里，页面还不知道。
  const receipt = await db.capability.write([{ op: 'update', path: 'elements/e4', patch: { text: '又改的' } }]);
  assert.ok(receipt.seq > frozen.seq);
  await module.until(savedCount(2));
  release();
  assert.ok(await reached(() => reported.some((event) => event.type === 'checked')), '核对没完成');
  assert.doesNotMatch(page.state.text(), /已保存/, `栏上：${page.state.text()}`);
  assert.deepEqual(page.calls, [], '等保存的页面被提前切走了');
  // 事件流补上，写回确认：这才跳，只跳一次。
  net.blocked = false;
  assert.ok(await reached(() => page.calls.length === 1, 8000), `栏上：${page.state.text()}`);
  assert.equal(page.state.text(), '已保存');
  // 补发的事件都处理完（视图的位置追上了模块）之后，仍然只跳过一次。
  const final = (await buffer.snapshot(id)).seq;
  await waitFor(() => db.sync.position.seq === final, '事件流追上模块');
  assert.equal(page.calls.length, 1);
});

// 评审：上面两种时序里，独立的冲突通知照常送达（保存状态的判断只在保存状态里，不挡事件）。
test('旧快照晚到、冲突通知后到：外壳照常收到冲突，保存状态不回到「已保存」', { timeout: 15_000 }, async (t) => {
  const page = leaving();
  const { db, net, buffer, id, reported, file } = await start(t, { attemptMs: 1000, limitMs: 400, prepare: ({ takers }) => takers.add(page.take) });
  await waitFor(() => db.sync.connected, '连上');
  net.blocked = true;
  net.drop();
  let release;
  let froze;
  const gate = new Promise((resolve) => { release = resolve; });
  const freezing = new Promise((resolve) => { froze = resolve; });
  net.answerSnapshot = async () => {
    const frozen = await buffer.snapshot(id);
    froze(frozen);
    await gate;
    return new Response(JSON.stringify(frozen), { headers: { 'content-type': 'application/json' } });
  };
  net.loseReceipt = () => { net.failWrites = Infinity; };
  assert.equal((await db.capability.write([{ op: 'update', path: 'elements/e3', patch: { text: '改的' } }]).then(() => null, (error) => error))?.code, 'unavailable');
  net.failWrites = 0;
  const frozen = await freezing;
  const receipt = await db.capability.write([{ op: 'update', path: 'elements/e4', patch: { text: '又改的' } }]);
  assert.ok(receipt.seq > frozen.seq);
  // 那批进了模块、还没写回时，文件里同一个元素被外部改了：冲突，事件流断着，晚些才到。
  await editExternally(file, 'e3', '文件里改的');
  await waitFor(async () => (await docOf(buffer, id, 'elements/e3')).text === '文件里改的', '外部改动合并');
  release();
  assert.ok(await reached(() => reported.some((event) => event.type === 'checked')), '核对没完成');
  const text = page.state.text();
  assert.doesNotMatch(text, /已保存/);
  net.blocked = false;
  assert.ok(await reached(() => reported.some((event) => event.type === 'conflict'), 8000), '冲突通知被吞掉了');
  assert.equal(reported.find((event) => event.type === 'conflict').path, 'elements/e3');
  assert.doesNotMatch(page.state.text(), /已保存/);
});

test('旧 status 在快照之后到、冲突通知照常到：保存状态不被旧问题盖掉', { timeout: 15_000 }, async (t) => {
  const page = leaving();
  const seen = [];
  const { db, net, buffer, id, reported, file } = await start(t, { attemptMs: 1000, limitMs: 400, prepare: ({ takers }) => takers.add((event) => { page.take(event); seen.push({ type: event.type, text: page.state.text() }); }) });
  await waitFor(() => db.sync.connected, '连上');
  net.blocked = true;
  net.drop();
  let release;
  const gate = new Promise((resolve) => { release = resolve; });
  net.answerSnapshot = async () => {
    await gate;
    return new Response(JSON.stringify(await buffer.snapshot(id)), { headers: { 'content-type': 'application/json' } });
  };
  net.loseReceipt = () => { net.failWrites = Infinity; };
  assert.equal((await db.capability.write([{ op: 'update', path: 'elements/e3', patch: { text: '改的' } }]).then(() => null, (error) => error))?.code, 'unavailable');
  net.failWrites = 0;
  // 模块里文件先变得读不了（status），又恢复、外部改了同一个元素（冲突）：这些事件都在事件流断着时发生。
  const original = await readJson(file);
  await writeFile(file, '这不是 JSON');
  await waitFor(async () => (await buffer.snapshot(id)).problem !== null, '模块报文件读不了');
  const changed = structuredClone(original);
  changed.items.find((item) => item.id === 'e3').text = '文件里改的';
  await writeFile(`${file}.external`, JSON.stringify(changed, null, 2));
  await rename(`${file}.external`, file);
  await waitFor(async () => (await docOf(buffer, id, 'elements/e3')).text === '文件里改的' && (await buffer.snapshot(id)).problem === null, '外部改动合并');
  release(); // 快照含了这一切：问题已解除
  assert.ok(await reached(() => reported.some((event) => event.type === 'checked')), '核对没完成');
  const mark = seen.length;
  net.blocked = false;
  assert.ok(await reached(() => reported.some((event) => event.type === 'conflict'), 8000), '冲突通知被吞掉了');
  const statuses = seen.slice(mark).filter((one) => one.type === 'status');
  assert.ok(statuses.length >= 1, '事件流补发了旧的 status');
  assert.deepEqual(statuses.filter((one) => /文件读不了/.test(one.text)), [], '旧 status 盖掉了快照的状态');
  assert.equal(page.state.problem(), null);
});

// 第二轮评审 #3：对账确认文件编号没了，和事件流收到 not_found 一样收尾。
test('对账时模块回答 not_found：外壳收到 gone（和事件流收到时一样），事件流不再重连', { timeout: 10_000 }, async (t) => {
  const { db, net, reported } = await start(t, { attemptMs: 1000, limitMs: 400 });
  await waitFor(() => db.sync.connected, '连上');
  net.answerSnapshot = () => new Response(JSON.stringify({ error: { code: 'not_found', message: '没有这个文件编号' } }), { status: 404, headers: { 'content-type': 'application/json' } });
  net.loseReceipt = () => { net.failWrites = Infinity; };
  assert.equal((await db.capability.write([{ op: 'update', path: 'elements/e3', patch: { text: '改的' } }]).then(() => null, (error) => error))?.code, 'unavailable');
  net.failWrites = 0;
  assert.ok(await reached(() => reported.some((event) => event.type === 'gone')), '对账收到 not_found 后没有交 gone');
  const gone = reported.find((event) => event.type === 'gone');
  assert.equal(gone.error.code, 'not_found');
  assert.match(db.sync.gone, /没有这个文件编号/);
  assert.ok(reported.some((event) => event.type === 'connection' && !event.connected), '没有报断开');
  const requests = net.eventRequests;
  await sleep(700); // 只用来确认没有多余的事：比前两档重连退避都长，事件流不再重连
  assert.equal(net.eventRequests, requests, '不应再重连');
  assert.equal(db.sync.connected, false);
  assert.equal(reported.filter((event) => event.type === 'gone').length, 1);
});

// 评审 #2：一次请求结果不明之后，重发只收到不是模块给的失败（桥接层没有模块正文的 503），不能把「结果不明」抹掉。
test('结果不明之后重发只收到不是模块给的失败：仍算结果不明，继续重发到总时限，放弃后对账', { timeout: 10_000 }, async (t) => {
  const { db, net, reported, heard } = await start(t, { attemptMs: 1000, limitMs: 1000 });
  // 第一次模块收下了、回执丢了；之后重发都是桥接层回 503、没有模块的正文，直到总时限放弃。
  const bridge = () => {
    net.answerWrite = bridge;
    return new Response('', { status: 503 });
  };
  net.loseReceipt = () => { net.answerWrite = bridge; };
  const error = await db.capability.write([{ op: 'update', path: 'elements/e3', patch: { text: '改的' } }]).then(() => null, (failure) => failure);
  net.answerWrite = null;
  assert.equal(error?.code, 'unavailable');
  assert.ok(net.writes.filter((body) => body.writes?.[0]?.path === 'elements/e3').length >= 2, '重发过');
  assert.equal(reported.filter((event) => event.type === 'write-failed').at(-1).unknown, true);
  assert.ok(await reached(() => reported.some((event) => event.type === 'checked')), '没有对账');
  assert.equal(heard.filter((event) => event.resync).at(-1).changes['elements/e3'].text, '改的');
});

// 评审 #3：对账的请求还在路上时事件流因换纪元重取过更新的快照，对账那份旧的回答晚到要作废。
test('对账的快照被换纪元后的重取赶在前面：晚到的旧纪元回答作废，不交给编辑器、不改哈希；核对按新的那份完成', { timeout: 10_000 }, async (t) => {
  const { db, net, buffer, id, reported, heard } = await start(t, { attemptMs: 1000, limitMs: 400 });
  await waitFor(() => db.sync.connected, '连上');
  const now = await buffer.snapshot(id);
  const e5 = now.documents.find((doc) => doc.path === 'elements/e5');
  // 1. 一批结果不明；对账的请求回答旧纪元的快照，等放行才到。
  let release;
  let answered;
  const gate = new Promise((resolve) => { release = resolve; });
  const late = new Promise((resolve) => { answered = resolve; });
  net.answerSnapshot = async () => {
    const old = { ...(await buffer.snapshot(id)), epoch: 'old-epoch' };
    old.documents = old.documents.map((doc) => (doc.path === 'elements/e5' ? { ...doc, sha256: 'old-hash' } : doc));
    await gate;
    answered();
    return new Response(JSON.stringify(old), { headers: { 'content-type': 'application/json' } });
  };
  const arrived = net.nextSnapshot();
  net.loseReceipt = () => { net.failWrites = Infinity; };
  assert.equal((await db.capability.write([{ op: 'update', path: 'elements/e3', patch: { text: '改的' } }]).then(() => null, (error) => error))?.code, 'unavailable');
  net.failWrites = 0;
  await arrived;
  // 2. 事件流换纪元（reset），重取到模块现在的快照，接上。
  let once = true;
  net.rewrite = (path) => (once && /\/events/.test(path) ? ((once = false), path.replace(/epoch=[^&]+/, 'epoch=0000')) : path);
  net.drop();
  await waitFor(() => db.sync.snapshots === 2 && db.sync.connected, '重取完成、接上');
  // 3. 旧回答这时才到。
  release();
  await late;
  await new Promise((resolve) => setImmediate(resolve));
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(heard.some((event) => event.epoch === 'old-epoch'), false, '旧纪元的快照交给了编辑器');
  assert.equal(db.sync.position.epoch, now.epoch);
  assert.ok(await reached(() => reported.some((event) => event.type === 'checked')), '核对没完成');
  await db.capability.write([{ op: 'set', path: 'elements/e5', data: { ...e5.data, text: '之后改的' } }]);
  assert.equal(net.writes.at(-1).writes[0].ifMatch, e5.sha256);
});

test('结果不明期间又有写：成功的写不清掉「核对」；对账请求在路上时又一批结果不明，再取一轮；那批晚到模块的改动经事件流交给编辑器', { timeout: 15_000 }, async (t) => {
  const { db, net, buffer, id, reported, heard } = await start(t, { writeDelayMs: 40, attemptMs: 1000, limitMs: 500 });
  await waitFor(() => db.sync.connected, '连上');
  const e5 = (await docOf(buffer, id, 'elements/e5')).text;
  // 1. 第一批（e3）：模块收下、回执丢了。对账的请求停在测试控制的点上，回答它到达时模块的样子。
  net.loseReceipt = () => { net.failWrites = Infinity; };
  let release;
  const gate = new Promise((resolve) => { release = resolve; });
  net.answerSnapshot = async () => {
    const now = await buffer.snapshot(id);
    await gate;
    return new Response(JSON.stringify(now), { headers: { 'content-type': 'application/json' } });
  };
  const arrived = net.nextSnapshot();
  assert.equal((await db.capability.write([{ op: 'update', path: 'elements/e3', patch: { text: '一' } }]).then(() => null, (error) => error))?.code, 'unavailable');
  net.failWrites = 0;
  assert.match(barOf(reported), /^正在和模块核对/);
  await arrived;
  // 2. 成功的写（e4）：回执到了，栏上仍在核对。
  await db.capability.write([{ op: 'update', path: 'elements/e4', patch: { text: '二' } }]);
  assert.match(barOf(reported), /^正在和模块核对/);
  // 3. 又一批（e5）结果不明：第一次请求模块收下了、排在队里还没执行（测试放行才执行），之后连不上。
  net.delayWrite = () => { net.failWrites = Infinity; };
  assert.equal((await db.capability.write([{ op: 'update', path: 'elements/e5', patch: { text: '三' } }]).then(() => null, (error) => error))?.code, 'unavailable');
  net.failWrites = 0;
  const from = net.snapshotAt.length;
  // 4. 放行第一轮：它不覆盖 e5 那批，再取一轮才算核对完。
  release();
  assert.ok(await reached(() => reported.some((event) => event.type === 'checked')), '对账没完成');
  assert.equal(net.snapshotAt.length - from, 1, '又取了一轮');
  assert.equal(reported.filter((event) => event.type === 'checked').length, 1);
  const resyncs = heard.filter((event) => event.resync);
  assert.equal(resyncs.at(-1).changes['elements/e3'].text, '一');
  assert.equal(resyncs.at(-1).changes['elements/e5'].text, e5);
  assert.ok(await reached(() => barOf(reported) === '已保存'), `栏上：${barOf(reported)}`);
  // 5. e5 那批这时才在模块里执行：它的 change 带这一页的 origin，也交给编辑器（这批结果不明，编辑器不知道它）。
  await net.landDelayed();
  assert.equal((await docOf(buffer, id, 'elements/e5')).text, '三');
  assert.ok(await reached(() => heard.some((event) => !event.resync && event.changes['elements/e5']?.text === '三')), '晚到的改动没交给编辑器');
  // 成功的那批（e4）照旧不回声。
  assert.equal(heard.some((event) => !event.resync && 'elements/e4' in event.changes), false);
  assert.ok(await reached(() => barOf(reported) === '已保存'), `栏上：${barOf(reported)}`);
});

test('排队时就过了总时限、一次都没发出的批不算结果不明，不对账', { timeout: 10_000 }, async (t) => {
  const { db, net, reported } = await start(t, { attemptMs: 60_000, limitMs: 300 });
  net.holdWrites = 1;
  const first = db.capability.write([{ op: 'update', path: 'elements/e3', patch: { text: '在途' } }]).then(() => null, (error) => error);
  await waitFor(() => net.writes.length === 1, '第一批发出');
  const second = db.capability.write([{ op: 'update', path: 'elements/e4', patch: { text: '排队' } }]).then(() => null, (error) => error);
  // 把页面时钟推过两批的总时限（占住事件循环）：第一批的计时器随后才到点，轮到第二批时它已经过了时限。
  for (const until = performance.now() + 400; performance.now() < until;);
  assert.deepEqual([(await first)?.code, (await second)?.code], ['unavailable', 'unavailable']);
  assert.equal(net.writes.filter((body) => body.writes?.[0]?.path === 'elements/e4').length, 0, '第二批没发出');
  assert.deepEqual(reported.filter((event) => event.type === 'write-failed').map(({ paths, unknown }) => [paths[0], unknown]), [['elements/e3', true], ['elements/e4', false]]);
});

// 0.1.2 第 3 块 #3：update 改的文档已被别人删了，编辑器丢掉这处改动、不再重试；栏上原来却写「正在重试」，露出错误码。
test('改的文档已被别处删掉：编辑器不再重试，栏上照实说、不写「正在重试」', { timeout: 10_000 }, async (t) => {
  const { db, net, buffer, id, reported } = await start(t);
  const live = await editorOn(t, db);
  const before = live.value()['elements/e8'];
  // 断开事件流，这一页听不到 agent 删了 e8。
  net.blocked = true;
  net.drop();
  await buffer.write(id, [{ op: 'delete', path: 'elements/e8' }], { actor: 'agent' });
  live.commit({ ...live.value(), 'elements/e8': { ...before, text: '还在改' } });
  await live.flush();
  assert.deepEqual(live.value()['elements/e8'], before, '编辑器丢掉了这处改动');
  assert.equal(live.getSnapshot().pending, 0, '不再重试');
  const failed = reported.filter((event) => event.type === 'write-failed').at(-1);
  assert.equal(failed.error.code, 'missing_document');
  for (const text of [barOf(reported), barOf(reported, live)]) {
    assert.doesNotMatch(text, /正在重试|missing_document/);
    assert.match(text, /有改动没存下，不再重试：改的元素已被别处删掉/);
  }
});

test('批注能力接模块：创建存进模块；agent 回复经事件流交给 onChange；发给 agent 走 tell 到这一页的会话；错误码照契约', async (t) => {
  const { comments, id, takers, mock } = await start(t);
  const view = connectComments({ id, session: 's1' });
  t.after(view.close);
  takers.add(view.take);
  const heard = [];
  view.capability.onChange((threads) => heard.push(threads));
  assert.deepEqual(await view.capability.list(), []);
  const created = await view.capability.create({ anchor: '#wb-e3 > wx50005000:nth-of-type(1)', label: 'Shape "文件"', location: { ids: ['e3'] }, text: '改成红色' });
  assert.deepEqual((await comments.list(id)).threads.map((thread) => thread.messages[0].text), ['改成红色']);
  await comments.agentReply(id, created.id, '改好了');
  await waitFor(() => heard.at(-1)?.[0]?.agent?.status === 'replied', 'agent 的回复');
  assert.deepEqual(heard.at(-1)[0].messages.map((message) => [message.author.kind, message.text]), [['person', '改成红色'], ['agent', '改好了']]);
  const sent = await view.capability.sendToAgent(created.id);
  assert.deepEqual(sent.agent, { status: 'delivered' });
  assert.equal(mock.told.at(-1).session, 's1');
  const missing = await view.capability.reply('t-nothere', '有').then(() => null, (error) => error);
  assert.deepEqual([missing?.name, missing?.code], ['ArtifactError', 'not_found']);
  await view.capability.remove(created.id);
  await waitFor(() => heard.at(-1)?.length === 0, '删掉的线程');
});

test('批注刷新失败后补上：记住还没读到的版本，失败了过一会儿再取，视图最终显示新批注；过期时 list 也重新列出', async (t) => {
  const { comments, id, takers, net } = await start(t);
  const view = connectComments({ id, session: 's1' });
  t.after(view.close);
  takers.add(view.take);
  const heard = [];
  view.capability.onChange((threads) => heard.push(threads));
  assert.deepEqual(await view.capability.list(), []);
  // 有了新批注，视图第一次去取时失败；之后没有新的事件，全靠重试补上。
  net.failComments = 1;
  const created = await comments.create(id, { anchor: '#wb-e3', label: 'Shape', location: { ids: ['e3'] }, text: '新批注' });
  await waitFor(() => heard.at(-1)?.[0]?.id === created.id, '重试后显示新批注');
  assert.equal(net.failComments, 0);
  // 已知过期时（又来了新版本，正在补的取失败了），list 不交旧的，先重新列出。
  net.failComments = 1;
  const second = await comments.create(id, { anchor: '', label: 'Whole board', text: '第二条' });
  await waitFor(() => net.failComments === 0, '第一次去取失败');
  assert.deepEqual((await view.capability.list()).map((thread) => thread.id), [created.id, second.id]);
});

test('history 能力：默认只列这一页会话的版本（OA 的形状），切到全部；读一版、diff、恢复都经模块，改动后通知重新列出', async (t) => {
  const { db, id, buffer, takers } = await start(t);
  const view = connectHistory({ id, session: 's1' });
  t.after(() => view.close());
  takers.add(view.take);
  let notified = 0;
  view.capability.onChange(() => (notified += 1));
  await db.capability.write([{ op: 'update', path: 'elements/e3', patch: { text: '这一页改的' } }]);
  await buffer.write(id, [{ op: 'update', path: 'elements/e4', patch: { text: '别的会话' } }], { actor: 'person', session: 's2' });
  await buffer.write(id, [{ op: 'delete', path: 'elements/e8' }], { actor: 'agent', session: 's1' });
  await waitFor(() => notified > 0, '改动后通知面板');
  const mine = await view.capability.list();
  assert.deepEqual(mine.versions.map((v) => [v.n, v.author, v.files, v.current]), [
    // 删 e8 时连着它的箭头 e9 一并删掉、order 一并规整（格式适配器的 normalize），都在这一版里。
    [4, { kind: 'agent', id: 'agent:s1', name: 'Agent' }, [{ path: 'db/board/meta', op: 'edited' }, { path: 'db/elements/e8', op: 'deleted' }, { path: 'db/elements/e9', op: 'deleted' }], true],
    [2, { kind: 'person', id: 'owner', name: '我' }, [{ path: 'db/elements/e3', op: 'edited' }], undefined],
  ]);
  assert.deepEqual([mine.notices, mine.canRestore], [[], true]);
  assert.equal(view.scope(), 'session');
  view.setScope('all');
  const all = await view.capability.list();
  assert.deepEqual(all.versions.map((v) => [v.n, v.author.kind, v.author.name]), [[4, 'agent', 'Agent'], [3, 'person', '我（别的会话）'], [2, 'person', '我'], [1, 'agent', '外部改动']]);
  // 读一版：files 列出 db/ 路径，read 是文档的 JSON；同一版只取一次。
  const files = await view.capability.files(2);
  assert.ok(files['db/board/meta'] && files['db/elements/e8'].sha256.length === 64);
  assert.equal(JSON.parse(await view.capability.read(2, 'db/elements/e3')).text, '这一页改的');
  assert.equal(JSON.parse(await view.capability.read(1, 'db/elements/e3')).text, '文件');
  await assert.rejects(view.capability.read(4, 'db/elements/e8'), { code: 'not_found' });
  const diff = await view.capability.diff(4, 'db/elements/e8');
  assert.deepEqual([diff.path, diff.n, diff.op, JSON.parse(diff.before).text, diff.after], ['db/elements/e8', 4, 'deleted', '批注送进会话', null]);
  // 恢复：记为 person 和这一页的会话，是新的一个版本；可以只恢复部分路径。
  const restored = await view.capability.restore(1, ['db/elements/e8']);
  assert.deepEqual(restored, { version: 5, changed: ['db/elements/e8'] });
  assert.equal((await db.capability.get('elements/e8')).text, '批注送进会话');
  const latest = (await view.capability.list()).versions[0];
  assert.deepEqual([latest.n, latest.restoredFrom, latest.author.id, latest.current], [5, 1, 'owner', true]);
  await assert.rejects(view.capability.restore(99), { code: 'not_found' });
});

test('history 能力上的 scope、setScope（编辑器版本面板的「本会话 / 全部」）；编辑器的「恢复选中元素」是带 db/elements/<id> 的局部恢复，记上 restoredFrom', async (t) => {
  const { db, id, buffer, takers } = await start(t);
  const view = connectHistory({ id, session: 's1' });
  t.after(() => view.close());
  takers.add(view.take);
  let notified = 0;
  view.capability.onChange(() => (notified += 1));
  // 编辑器拿到的是 capability：scope、setScope 在它上面，切换后通知面板重新列出。
  assert.equal(view.capability.scope(), 'session');
  await buffer.write(id, [{ op: 'update', path: 'elements/e4', patch: { text: '别的会话' } }], { actor: 'person', session: 's2' });
  const before = notified;
  view.capability.setScope('all');
  assert.equal(view.capability.scope(), 'all');
  assert.equal(view.scope(), 'all');
  assert.ok(notified > before, '切换后通知');
  assert.ok((await view.capability.list()).versions.some((v) => v.author.name === '我（别的会话）'));
  view.capability.setScope('session');
  assert.ok(!(await view.capability.list()).versions.some((v) => v.author.name === '我（别的会话）'));
  assert.throws(() => view.capability.setScope('mine'), { code: 'invalid' });
  // 这一页删掉 e3、改了 e5，再「恢复选中元素」e3：只写 e3，e5 保持，版本记为这一页的会话、restoredFrom 是那一版。
  const { versions } = await view.capability.list();
  const from = versions.at(-1)?.n ?? 1;
  await db.capability.write([{ op: 'delete', path: 'elements/e3' }, { op: 'update', path: 'elements/e5', patch: { text: '这一页改的' } }]);
  // 列表打开后又有写入，整板和局部恢复都不能覆盖它，刷新后才能恢复。
  for (const paths of [undefined, ['db/elements/e3']]) {
    await assert.rejects(view.capability.restore(from, paths), { code: 'conflict', message: /版本 2 之后又变过，现在是版本 3，没有恢复/ });
    assert.equal(await db.capability.get('elements/e3'), null);
    assert.equal(await textOf(db, 'elements/e5'), '这一页改的');
  }
  await view.capability.list();
  const restored = await view.capability.restore(from, ['db/elements/e3']);
  assert.deepEqual(restored.changed, ['db/elements/e3']);
  assert.ok(await db.capability.get('elements/e3'), 'e3 回来了');
  assert.equal(await textOf(db, 'elements/e5'), '这一页改的');
  const latest = (await view.capability.list()).versions[0];
  // order 随 e3 回来一并规整，同在这一版里。
  assert.deepEqual([latest.restoredFrom, latest.author.id, latest.current, latest.files], [from, 'owner', true, [{ path: 'db/board/meta', op: 'edited' }, { path: 'db/elements/e3', op: 'added' }]]);
});

test('history 同一预览连续恢复两批元素，中间不重新列版本', async (t) => {
  const { db, id } = await start(t);
  const { capability: history } = connectHistory({ id, session: 's1' });
  await db.capability.write([
    { op: 'update', path: 'elements/e3', patch: { text: '第一批' } },
    { op: 'update', path: 'elements/e8', patch: { text: '第二批' } },
  ]);
  await history.list();
  assert.deepEqual(await history.restore(1, ['db/elements/e3']), { version: 3, changed: ['db/elements/e3'] });
  assert.deepEqual(await history.restore(1, ['db/elements/e8']), { version: 4, changed: ['db/elements/e8'] });
  assert.equal(await textOf(db, 'elements/e3'), '文件');
  assert.equal(await textOf(db, 'elements/e8'), '批注送进会话');
});

test('history 无变化的恢复保留 current，别的会话推进版本后恢复报冲突并通知面板刷新', async (t) => {
  const { db, id, buffer } = await start(t);
  const { capability: history } = connectHistory({ id, session: 's1' });
  const notices = [];
  history.onChange((event) => notices.push(event));
  await history.list();
  assert.deepEqual(await history.restore(1, ['db/elements/e3']), { version: null, changed: [] });
  await buffer.write(id, [{ op: 'update', path: 'elements/e3', patch: { text: '别的会话' } }], { actor: 'agent', session: 's2' });
  await assert.rejects(history.restore(1, ['db/elements/e3']), { code: 'conflict', message: /版本 1 之后又变过，现在是版本 2/ });
  assert.deepEqual(notices, [{ n: null }]);
  assert.equal(await textOf(db, 'elements/e3'), '别的会话');
});

test('agent 能力：可用、不唤醒；Ask Agent 的请求经模块 tell 到这一页的会话', async (t) => {
  const { db, id, mock } = await start(t);
  const { agent } = createCapabilities({ db: db.capability, comments: null, id, session: 's1' });
  assert.deepEqual(await agent.status(), { available: true, busy: false, name: 'Agent', wakesIdle: false });
  assert.deepEqual(await agent.send({ text: '把三个框排整齐', title: 'Ask agent', context: { ids: ['e3'] }, selectionSnapshot: { big: 'x'.repeat(10) } }, { deliver: 'send' }), { status: 'delivered' });
  assert.equal(mock.told.at(-1).session, 's1');
  assert.match(mock.told.at(-1).text, /^\[Coda Artifacts 请求\][\s\S]*把三个框排整齐/);
  const failed = await agent.send({ text: '' });
  assert.equal(failed.status, 'failed');
  assert.match(failed.reason, /请求要有文字/);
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
