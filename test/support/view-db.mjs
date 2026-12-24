// test/view-db-*.test.mjs 和 test/view-capabilities.test.mjs 共用：视图的能力接真实的缓冲层，在 Node 里把视图的 fetch 接到 files 服务的处理函数上。
import { createBuffer } from '../../plugin/lib/buffer.mjs';
import { createComments } from '../../plugin/lib/comments.mjs';
import { filesHandler } from '../../plugin/lib/service.mjs';
import { connectDb } from '../../plugin/view/host/capabilities/db.mjs';
import { setup } from './mock-coda.mjs';

export const SERVICE = 'coda-view://service/';

/**
 * 缓冲层、files 服务，和视图用的 fetch（装到 globalThis 上）。
 * `writeDelayMs` 默认很长：不写回，就没有 saved 事件占序号。net.drop() 断开所有事件流；net.blocked 为真时事件流的请求回答 503；net.rewrite 改写请求的地址（模拟模块那边纪元变了、文件编号没了）；
 * net.loseReceipt 是函数时，下一个写请求照常交给模块，然后调它，再让 fetch 失败（回执在路上丢了）；它回答 Response 的话就拿来换掉回执（桥接层自己的回答）；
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
 * `unsent` 也是（留底的那一格，见 support/kept.mjs；要在 prepare 里先 opened）。
 * `prepare({ buffer, comments, id, net, takers })`：连上之前先做（准备批注、没写回的改动，挡住事件流，接上要收启动那份快照的）。
 */
export async function start(t, { writeDelayMs = 60_000, signal, stallMs, readMs, attemptMs, limitMs, unsent, prepare = async () => {} } = {}) {
  const env = await setup();
  const buffer = createBuffer({ host: env.mock.host, state: env.state, writeDelayMs, idleMs: 60_000, heartbeatMs: 60_000, watchDelayMs: 20 });
  const comments = createComments({ host: env.mock.host, state: env.state, buffer });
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
    const instead = await lose();
    if (instead instanceof Response) return instead;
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
  const db = await connectDb({ id, session: 's1', report, signal, stallMs, readMs, attemptMs, limitMs, unsent });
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

export const textOf = async (db, path) => (await db.capability.get(path))?.text;

// 「一直不落定」要红在断言上：等到 `ms` 还没落定就回答 NEVER（计时器随后清掉）。
export const NEVER = '一直没落定';

export async function within(promise, ms) {
  let timer;
  try {
    return await Promise.race([promise, new Promise((resolve) => { timer = setTimeout(() => resolve(NEVER), ms); })]);
  } finally {
    clearTimeout(timer);
  }
}

export const docOf = async (buffer, id, path) => (await buffer.snapshot(id)).documents.find((doc) => doc.path === path)?.data ?? null;
