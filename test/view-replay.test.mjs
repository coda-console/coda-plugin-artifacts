// 白板视图在模块重启后重发同一批：版本记录记完、回执没回来、模块重启、助手接着改、视图用原编号重发。
// 真的缓冲层和 files 服务，真的视图数据层（connectBoard，方案能力按生产的接法喂事件），真的编辑器文档和撤销栈。
// 「重启」不关旧的缓冲层（进程没有关停的机会，记上的批还没写回），用同一份状态目录另起一套、换掉处理函数、掐断事件流。
// 两种先后都走：重发先到模块（事件流还没连上），或事件流先续不上、重取完快照，重发才到。
// 每条核对：视图和服务端一致、助手后来的改动和人后来没发出去的改动都在、逐步撤销的结果、basis() 给的版本和视图手里的文档是同一版。
// 期望值和「只是断线、模块没重启」时一样（写这份用例时逐格比过）。
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import test from 'node:test';
import { isDeepStrictEqual } from 'node:util';
import { createBuffer } from '../plugin/lib/buffer.mjs';
import { createComments } from '../plugin/lib/comments.mjs';
import { readHistory, stateAt } from '../plugin/lib/history.mjs';
import { filesHandler } from '../plugin/lib/service.mjs';
import { connectFile } from '../plugin/view/host/capabilities/index.mjs';
import { board } from '../plugin/view/host/formats/board.mjs';
import { setup, sleep, waitFor } from './support/mock-coda.mjs';

const hooks = registerHooks({
  resolve(name, context, next) {
    const match = /^@openartifactsai\/([^/]+)(?:\/(.+))?$/.exec(name);
    if (!match) return next(name, context);
    return next(new URL(`../vendor/open-artifacts/packages/${match[1]}/src/${match[2] ?? 'index'}.ts`, import.meta.url).href, context);
  },
});
const CORE = '../vendor/open-artifacts/packages/whiteboard-core/src/';
const { createLiveBoardDocument } = await import(`${CORE}sync/live-board.ts`);
const { createCommandHistory } = await import(`${CORE}history/command-history.ts`);
const { createBoardStepCommitter } = await import(`${CORE}history/board-steps.ts`);
const { decomposeBoard } = await import(`${CORE}codec.ts`);
hooks.deregister();

const SERVICE = 'coda-view://service/';
const elementsOf = (documents) => new Map([...documents].filter(([path]) => path.startsWith('elements/')));
const differing = (one, other) => [...new Set([...one.keys(), ...other.keys()])].filter((path) => path.startsWith('elements/') && !isDeepStrictEqual(one.get(path), other.get(path)));

async function bench(t) {
  const env = await setup();
  const buffers = [];
  let buffer;
  let handler;
  const boot = async () => {
    // 不写回、不自己看文件：旧的那一套留着不关，别让它在新的之外再动文件。
    buffer = createBuffer({ host: env.mock.host, state: env.state, writeDelayMs: 60_000, idleMs: 60_000, heartbeatMs: 60_000, watchDelayMs: 1e9 });
    buffers.push(buffer);
    handler = filesHandler(buffer, createComments({ host: env.mock.host, state: env.state, buffer }), env.state);
    return (await buffer.open({ session: 's1', path: 'board.board.json' })).id;
  };
  const id = await boot();

  // 网络。afterWrite：下一个写请求交给模块之后、回答之前做的事（回答 'lose' 就把回执丢掉）。
  // eventsDown：事件流连不上；holdWrites 是个 Promise 时，写请求等它兑现才交给模块。beforeReceipt：回执到了、编辑器套上之前做的事。
  const net = { streams: new Set(), writes: [], receipts: [], snapshots: 0, afterWrite: null, beforeReceipt: null, eventsDown: false, holdWrites: null };
  const realFetch = globalThis.fetch;
  globalThis.fetch = async (input, init = {}) => {
    const path = String(input).slice(SERVICE.length).replace(/^files\//, '');
    const events = /\/events(\?|$)/.test(path);
    const write = /\/write$/.test(path);
    if (events && net.eventsDown) return new Response(JSON.stringify({ error: { code: 'unavailable', message: '测试里断开' } }), { status: 503 });
    if (/\/snapshot$/.test(path)) await new Promise((resolve) => setImmediate(resolve)); // 像真的 fetch 一样经过一轮 I/O
    if (write) {
      if (net.holdWrites) await net.holdWrites;
      net.writes.push({ ...JSON.parse(init.body), snapshots: net.snapshots });
    }
    const controller = new AbortController();
    init.signal?.addEventListener('abort', () => controller.abort());
    if (events) net.streams.add(controller);
    const response = await handler(new Request(`http://service/${path}`, init), { caller: { local: true }, signal: controller.signal });
    if (/\/snapshot$/.test(path)) net.snapshots += 1;
    if (write) net.receipts.push(await response.clone().json());
    const after = write && net.afterWrite;
    if (!after) return response;
    net.afterWrite = null;
    if ((await after()) === 'lose') throw new TypeError('Failed to fetch');
    return response;
  };
  const drop = () => {
    for (const controller of net.streams) controller.abort();
    net.streams.clear();
  };

  const halt = new AbortController();
  const link = await connectFile({ connect: board.connect, id, session: 's1', target: () => 's1', signal: halt.signal, report: () => {} });
  const { capability } = link.db;
  const doc = createLiveBoardDocument({
    transport: {
      get: (path) => capability.get(path),
      list: (collection) => capability.list(collection),
      listing: (collection) => capability.listing(collection),
      async write(writes) {
        const receipt = await capability.write(writes);
        const before = net.beforeReceipt;
        net.beforeReceipt = null;
        await before?.();
        return receipt;
      },
      onChange: (listener) => capability.onChange(listener),
    },
  });
  await waitFor(() => doc.getSnapshot().loadState === 'live', '编辑器载入');
  const history = createCommandHistory();
  const commit = createBoardStepCommitter({ content: () => doc.content(), setContent: (content) => doc.setContent(content) }, history);

  const shown = () => decomposeBoard(doc.value());
  const served = async () => new Map((await buffer.snapshot(id)).documents.map((one) => [one.path, one.data]));
  const quiet = () => {
    const now = doc.getSnapshot();
    return now.loadState === 'live' && !now.pending && !now.flights && doc.caughtUp();
  };

  // 依据：照采纳的做法，编辑器没有要送的、听说过的改动也都读进来了（caughtUp）才取 basis()，马上和手里的文档比。只有「模块会收下（就是现在的版本）、文档却不是那一版」要紧；
  // 依据比文档旧只会换来一次 stale。版本号一变就取一次，另外整个过程里不停地取。
  const mismatched = [];
  const check = async () => {
    if (!quiet()) return;
    const basis = await link.proposals.capability.basis().catch(() => null);
    if (!basis || !quiet()) return;
    const docs = elementsOf(shown()); // 取到依据的这一刻手里的文档
    if (basis.version !== (await buffer.snapshot(id)).version) return;
    const paths = differing(docs, await stateAt(env.state, id, basis.version, await readHistory(env.state, id)));
    if (paths.length > 0) mismatched.push(`v${basis.version} ${paths}`);
  };
  const checks = [];
  const stop = link.proposals.capability.onChange(() => checks.push(check()));
  let sampling = true;
  const sampler = (async () => {
    while (sampling) {
      await sleep(3);
      await check();
    }
  })();

  t.after(async () => {
    sampling = false;
    stop();
    await Promise.allSettled([sampler, ...checks]);
    doc.dispose();
    halt.abort();
    link.db.close();
    link.comments.close();
    link.history.close();
    globalThis.fetch = realFetch;
    for (const one of buffers) await one.close().catch(() => {});
  });

  return {
    net, doc, history, shown, mismatched, checks,
    /** 视图按快照和事件知道的版本号（事件交给编辑器之后才记）。 */
    version: () => link.proposals.capability.version(),
    agent: (writes) => buffer.write(id, writes, { actor: 'agent', session: 's1' }),
    async restart() {
      await boot();
      drop();
    },
    /** 人的一步：改一个元素的几个字段；`fields` 为 null 是删掉它。 */
    edit(element, fields) {
      const before = doc.content();
      const elements = fields === null ? before.elements.filter((one) => one.id !== element)
        : before.elements.map((one) => (one.id === element ? { ...one, ...fields } : one));
      return commit(`改 ${element}`, before, { ...before, elements });
    },
    /** 编辑器没有要送的、视图和服务端一样了。 */
    async settled() {
      await doc.flush();
      let left = [];
      await waitFor(async () => quiet() && (left = differing(shown(), await served())).length === 0, '视图和服务端一致', 5000)
        .catch((error) => assert.fail(`${error.message}：${left}`));
      assert.deepEqual(doc.getSnapshot().parked, []);
    },
    /** 几个元素现在的样子（服务端的；settled 之后和视图一样）。 */
    async look() {
      const documents = await served();
      const e3 = documents.get('elements/e3');
      return { e3: e3 ? `${e3.text} ${e3.color} ${e3.x}` : null, e4: documents.get('elements/e4')?.text ?? null, e8: documents.get('elements/e8')?.text ?? null };
    },
    /** basis() 追得上现在的版本（重启后事件流续上之后）。 */
    async caughtUp() {
      await waitFor(async () => (await link.proposals.capability.basis()).version === (await buffer.snapshot(id)).version, '依据追上现在的版本', 5000);
    },
  };
}

const update = (element, patch) => ({ op: 'update', path: `elements/${element}`, patch });
const AGENT = {
  '改同一个字段': update('e3', { text: '助手' }),
  '改同一元素的别的字段': update('e3', { color: 'green' }),
  '改别的元素': update('e4', { text: '助手' }),
  '把那个元素删了': { op: 'delete', path: 'elements/e3' },
};
// 重发时手里又攒下、还没发的本地改动。
const LATER = { '没有': null, '同一个字段又改了': ['e3', { text: '人二' }], '同一元素别的字段': ['e3', { x: 60 }], '别的元素': ['e8', { text: '人二' }], '删掉另一个元素': ['e4', null] };

const ORIGINAL = { e3: '文件 blue 40', e4: '缓冲层', e8: '批注送进会话' };
const e3 = (words) => (words === null ? { e3: null } : { e3: words });
// 每格：落定时、撤销一步、（有第二步时）再撤一步。没写的元素照原样。
// '*'：撤销跨过助手改过的同一个字段时它该是什么，等产品上定（现状是盖回旧值，记在 undo-multi.test.mjs），这里不查。
const EXPECTED = {
  '改同一个字段': {
    '没有': [e3('助手 blue 40'), e3('* blue 40')],
    '同一个字段又改了': [e3('人二 blue 40'), e3('人一 blue 40'), {}],
    '同一元素别的字段': [e3('助手 blue 60'), e3('助手 blue 40'), e3('* blue 40')],
    '别的元素': [{ e3: '助手 blue 40', e8: '人二' }, e3('助手 blue 40'), e3('* blue 40')],
    '删掉另一个元素': [{ e3: '助手 blue 40', e4: null }, e3('助手 blue 40'), e3('* blue 40')],
  },
  '改同一元素的别的字段': {
    '没有': [e3('人一 green 40'), e3('文件 green 40')],
    '同一个字段又改了': [e3('人二 green 40'), e3('人一 green 40'), e3('文件 green 40')],
    '同一元素别的字段': [e3('人一 green 60'), e3('人一 green 40'), e3('文件 green 40')],
    '别的元素': [{ e3: '人一 green 40', e8: '人二' }, e3('人一 green 40'), e3('文件 green 40')],
    '删掉另一个元素': [{ e3: '人一 green 40', e4: null }, e3('人一 green 40'), e3('文件 green 40')],
  },
  '改别的元素': {
    '没有': [{ e3: '人一 blue 40', e4: '助手' }, { e4: '助手' }],
    '同一个字段又改了': [{ e3: '人二 blue 40', e4: '助手' }, { e3: '人一 blue 40', e4: '助手' }, { e4: '助手' }],
    '同一元素别的字段': [{ e3: '人一 blue 60', e4: '助手' }, { e3: '人一 blue 40', e4: '助手' }, { e4: '助手' }],
    '别的元素': [{ e3: '人一 blue 40', e4: '助手', e8: '人二' }, { e3: '人一 blue 40', e4: '助手' }, { e4: '助手' }],
    // 人没看到助手的改动就删了这个元素，撤销放回来的是人看到的那一份（不重启也一样）。
    '删掉另一个元素': [{ e3: '人一 blue 40', e4: null }, e3('人一 blue 40'), {}],
  },
  '把那个元素删了': {
    '没有': [e3(null), e3(null)],
    '同一个字段又改了': [e3(null), e3(null), e3(null)],
    '同一元素别的字段': [e3(null), e3(null), e3(null)],
    '别的元素': [{ e3: null, e8: '人二' }, e3(null), e3(null)],
    '删掉另一个元素': [{ e3: null, e4: null }, e3(null), e3(null)],
  },
};

for (const [agentName, agentWrite] of Object.entries(AGENT)) {
  for (const [laterName, later] of Object.entries(LATER)) {
    for (const order of ['重发先到', '重取先完']) {
      test(`重启后重发，助手${agentName}，手里的改动：${laterName}（${order}）`, { timeout: 20_000 }, async (t) => {
        const view = await bench(t);
        const { net } = view;
        let before;
        net.afterWrite = async () => {
          before = net.snapshots;
          if (order === '重发先到') net.eventsDown = true;
          // 事件流续不上时取一份，编辑器照它重读又取一份：两份都回来了才放行重发。
          else net.holdWrites = waitFor(() => net.snapshots >= before + 2, '重取快照').then(() => sleep(30));
          await view.restart();
          await view.agent([agentWrite]);
          if (later) view.edit(...later);
          await sleep(40); // 过了编辑器记下本地改动的那一下（那个窗口另有一条）
          net.afterWrite = () => { net.eventsDown = false; };
          return 'lose';
        };
        view.edit('e3', { text: '人一' });
        await view.settled();
        await view.caughtUp();

        const [sent, again] = net.writes;
        assert.equal(again.writeId, sent.writeId);
        assert.equal(net.receipts[1].recorded, true, '重发是新起的模块按版本记录认出来的');
        assert.equal(order === '重发先到' ? again.snapshots === before : again.snapshots >= before + 2, true, `先后没摆成：${again.snapshots - before}`);

        const [landed, ...undone] = EXPECTED[agentName][laterName];
        assert.deepEqual(await view.look(), { ...ORIGINAL, ...landed });
        for (const [step, expected] of undone.entries()) {
          view.history.undo();
          await view.settled();
          const seen = await view.look();
          if (expected.e3?.startsWith('* ')) seen.e3 = seen.e3.replace(/^\S+/, '*');
          assert.deepEqual(seen, { ...ORIGINAL, ...expected }, `撤销第 ${step + 1} 次`);
        }
        await view.caughtUp();
        await Promise.all(view.checks);
        assert.deepEqual(view.mismatched, [], '依据和手里的文档对不上、模块又会收下');
      });
    }
  }
}

// ---------- 测出来、归视图侧的（和模块重启无关） ----------

// 人的一批在途，这期间助手改了同一个字段（事件已经到了视图），回执回来前的 16 毫秒内人又改了一处：套回执会重组整份值，
// 那处改动得先记下来（live-store 的 settle() 里先 materialize()），不然就不见了，也不会发出去。
test('回执回来前一瞬间的本地改动不丢', { timeout: 20_000 }, async (t) => {
  const view = await bench(t);
  view.net.afterWrite = async () => {
    const from = view.version();
    await view.agent([update('e3', { text: '助手' })]);
    await waitFor(() => view.version() > from, '事件到了视图');
  };
  view.net.beforeReceipt = () => view.edit('e8', { text: '人二' });
  view.edit('e3', { text: '人一' });
  await view.settled();
  assert.equal((await view.look()).e8, '人二');
});

// 同一个窗口，重发的回执也踩得进：它正好把助手的改动带回来，视图一定变。
test('重启后重发的回执回来前一瞬间的本地改动不丢', { timeout: 20_000 }, async (t) => {
  const view = await bench(t);
  view.net.afterWrite = async () => {
    view.net.eventsDown = true;
    await view.restart();
    await view.agent([update('e3', { text: '助手' })]);
    view.net.afterWrite = () => { view.net.eventsDown = false; };
    view.net.beforeReceipt = () => view.edit('e8', { text: '人二' });
    return 'lose';
  };
  view.edit('e3', { text: '人一' });
  await view.settled();
  assert.equal(view.net.receipts[1].recorded, true);
  assert.equal((await view.look()).e8, '人二');
});

// 视图连着、手里没有要送的；模块重启、事件流续不上，期间助手改了别的元素。新快照一到，basis() 的版本号先往前走，编辑器还在重读：
// 这时手里的文档是旧的，模块却会收下。所以谁要取依据，都得先问 caughtUp()（采纳就是这么做的）。
test('重启重连后，依据的版本不跑在编辑器手里的文档前面', { timeout: 20_000 }, async (t) => {
  const view = await bench(t);
  await view.restart();
  await view.agent([update('e4', { text: '助手' })]);
  await waitFor(() => view.shown().get('elements/e4').text === '助手', '视图收到助手的改动', 5000);
  await Promise.all(view.checks);
  assert.deepEqual(view.mismatched, []);
});
