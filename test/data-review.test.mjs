// 回执、导航和恢复相互穿插时，动作仍使用发起时的依据。
import assert from 'node:assert/strict';
import test from 'node:test';
import { connectHistory } from '../plugin/view/host/capabilities/history.mjs';
import { connectProposals } from '../plugin/view/host/capabilities/proposals.mjs';
import { inTurn, reloader } from '../plugin/view/host/reload.mjs';
import { REDO_WORDS } from '../plugin/lib/proposal/shelf.mjs';
import { editorSource } from './support/editor.mjs';

const tick = () => new Promise(setImmediate);
const { createVersionViewer } = await editorSource()('editor-kit/src/collab/version-viewer');

test('并发刷新版本列表不能替换恢复动作已经核对的依据', async (t) => {
  const history = connectHistory({ id: 'file', session: 's1' });
  t.after(history.close);
  const viewer = createVersionViewer({ load: async () => '旧正文', show() {}, hide() {}, differences: () => [] });
  t.after(viewer.stop);
  const row = (version, actor = 'person') => ({ version, actor, session: 's1', changes: [], first: '', at: '' });
  let posted;
  const held = []; // 还没回答的列表：{ scope, answer(版本头) }
  let started = false;
  const listing = (head) => Response.json({ current: head, versions: [...(head === 4 ? [row(4, 'agent')] : []), row(3), row(2), row(1)] });
  t.mock.method(globalThis, 'fetch', async (url, { body }) => {
    const args = JSON.parse(body);
    if (url.endsWith('/restore')) {
      posted = args.current;
      return args.current === 4 // 助手刚写了第 4 版
        ? Response.json({ version: 5, changed: ['body/text'] })
        : Response.json({ error: { code: 'conflict', message: '版本变了' } }, { status: 409 });
    }
    return started ? new Promise((resolve) => held.push({ scope: args.scope, answer: (head) => resolve(listing(head)) })) : listing(3);
  });
  viewer.start(history.capability);
  await tick();
  await viewer.show(2);
  started = true;
  const restored = viewer.restore();
  await tick();
  while (held[0].scope !== 'all') {
    held.shift().answer(3);
    await tick();
  }
  // 核对用的那一次还是助手写之前的；紧跟着，别处刷新的那一次也回来了，已经是写之后的。
  const other = history.capability.list();
  await tick();
  const [own, theirs] = held.splice(0);
  own.answer(3);
  theirs.answer(4);
  await other;
  await tick();
  started = false;
  for (const one of held.splice(0)) one.answer(4);
  assert.equal(await restored, false);
  assert.equal(posted, 3, '恢复带的是核对过的那一版，不是后来刷新的');
});

test('重新打开失败后重试，核对新打的字', () => {
  let retry, pending = false, jumps = 0, ask;
  let shown;
  const second = reloader({
    location: { replace: () => jumps++ }, entry: '/',
    ask: (state) => { ask = state; }, show: (state) => { shown = state; },
    unsaved: () => pending ? { settling: true, lost: 0 } : null,
    setTimer: (run) => { retry = run; }, clearTimer: () => {},
  });
  pending = false;
  second.confirmReopen();
  retry();
  pending = true;
  shown.again();
  assert.equal(jumps, 1);
  assert.ok(ask.choices.some((x) => x.id === 'wait'));
});

test('上次打开的计时从请求发出开始', async () => {
  const timers = [];
  const send = inTurn({ setTimer: (run) => timers.push(run), clearTimer: () => {} });
  let finish;
  const order = [];
  send(() => new Promise((resolve) => { finish = resolve; order.push('记 A'); }));
  send(() => order.push('清'));
  send(() => order.push('记 B'));
  await tick();
  assert.equal(timers.length, 1);
  timers[0]();
  await tick();
  finish();
  assert.deepEqual(order, ['记 A', '清', '记 B']);
});

test('上一次重做投递给别的助手，不算这次送达', async (t) => {
  const delivered = [];
  t.mock.method(globalThis, 'fetch', async (url) => {
    if (url.endsWith('/proposals')) return Response.json({ rev: 1, proposals: [{ id: 'p', thread: 't', title: '面板', controls: [], adopted: [] }] });
    if (url.endsWith('/comments')) return Response.json({ threads: [{ id: 't', status: 'open', messages: [{ id: 'm', author: { kind: 'person' }, text: REDO_WORDS, at: '2026-01-01' }] }] });
    return Response.json({ threads: { t: { to: 'old', result: 'told', at: '2026-01-02' } } });
  });
  const proposals = connectProposals({ id: 'file', session: 's1', target: () => 'next', format: { words: {} }, comments: {
    onChange: () => () => {}, list: async () => [],
    sendToAgent: (thread, options) => { delivered.push({ thread, to: options.to }); },
  } });
  t.after(proposals.close);
  proposals.take({ type: 'snapshot', epoch: 'one', seq: 0, version: 3 });
  await tick();
  assert.equal(await proposals.capability.askRedo('p'), true);
  assert.deepEqual(delivered, [{ thread: 't', to: 'next' }]);
});

test('换文件后方案的旧依据返回，不能再读取或预留新文件的撤销', async () => {
  const { ProposalPanel } = await editorSource()('editor-kit/src/proposals');
  const basis = Promise.withResolvers();
  const reached = Promise.withResolvers();
  const artifact = { docs: {}, boxes: {} };
  const first = { basis: () => { reached.resolve(); return basis.promise; }, version: () => 1 };
  let current = first;
  let newReads = 0;
  const panel = new ProposalPanel({ id: 'proposal' }, {
    host: () => current,
    store: { panelOf: () => ({ ready: true, dirty: true }), patch() {} },
    book: {},
    format: {
      now() { if (current !== first) newReads++; return artifact; },
      settleEdits: async () => true,
      caughtUp: () => true,
      begin() { assert.fail('为已卸下的方案预留撤销'); },
      words: {},
    },
  });
  panel.shown = { changes: {}, inputs: {}, over: artifact };
  const running = panel.adopt();
  await reached.promise;
  current = { version: () => 1 };
  basis.resolve({ version: 1 });
  await running;
  assert.equal(newReads, 0);
});
