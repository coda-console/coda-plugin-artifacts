import assert from 'node:assert/strict';
import test from 'node:test';
import { bindContexts } from '../plugin/view/host/entry.mjs';
import { connectFile } from '../plugin/view/host/capabilities/index.mjs';
import { board } from '../plugin/view/host/formats/board.mjs';

test('复用视图：A → B → A，各自恢复白板和目标，旧订阅和迟到的回答失效', async (t) => {
  let context;
  const bridge = Object.freeze({
    session: 'A', args: null,
    on(name, callback) {
      assert.equal(name, 'context');
      context = callback;
    },
  });
  const late = Promise.withResolvers();
  const streams = [];
  const remembers = { A: 'a.board.json', B: 'b.board.json' };
  const requests = [];
  const events = [];
  t.mock.method(globalThis, 'fetch', async (url, { signal, body }) => {
    if (url.endsWith('/snapshot')) return Response.json({ documents: [], seq: 1, epoch: 'one' });
    if (url.includes('/events?')) {
      streams.push(signal);
      return new Response(new ReadableStream({ start(controller) {
        signal.addEventListener('abort', () => controller.close());
      } }));
    }
    if (url.endsWith('/comments')) return url.includes('/a.board.json/') && streams.length === 0
      ? late.promise : Response.json({ rev: 0, threads: [] });
    if (url.endsWith('/write')) {
      requests.push({ url, session: JSON.parse(body).session });
      return Response.json({ epoch: 'one', seq: 2, hashes: {}, documents: {} });
    }
    requests.push(JSON.parse(body));
    return Response.json({ current: 1, versions: [] });
  });

  let view;
  const mounts = [];
  bindContexts(bridge, ({ session, path, current, signal }) => {
    const id = path || remembers[session];
    const ready = connectFile({ id, session, signal, connect: board.connect, report: (event) => events.push([session, event.type]) });
    view = { id, ready, current };
    mounts.push(view);
  });
  const first = view;
  const { history, comments, db } = await first.ready;
  history.setScope('all');
  comments.capability.onChange(() => events.push('旧批注'));
  history.capability.onChange(() => events.push('旧历史'));
  const loading = comments.capability.list();
  context({ session: 'A', args: {} });
  assert.equal(view, first);
  const flush = db.capability.write([{ op: 'update', path: 'elements/a', patch: { x: 1 } }]);
  context({ session: 'B' });
  assert.equal(first.current(), false);
  assert.equal(streams[0].aborted, true);
  assert.equal(view.id, 'b.board.json');
  const b = await view.ready;
  await flush;
  assert.deepEqual(requests.shift(), { url: 'coda-view://service/files/files/a.board.json/write', session: 'A' });
  assert.ok(!events.some(([session, type]) => session === 'A' && type.startsWith('write-')));
  await b.history.capability.list();
  await b.comments.capability.sendToAgent('thread');
  assert.deepEqual(requests, [{ session: 'B', scope: 'session' }, { thread: 'thread', to: 'B', session: 'B' }]);
  const before = events.slice();
  late.resolve(Response.json({ rev: 1, threads: [{ id: 'stale' }] }));
  await assert.rejects(loading);
  history.setScope('session');
  assert.deepEqual(events, before);
  context({ session: 'B', args: null });
  assert.equal(mounts.length, 2);
  context({ session: 'A' });
  const again = await view.ready;
  assert.equal(view.id, 'a.board.json');
  await again.comments.capability.sendToAgent('thread');
  assert.equal(requests.at(-1).to, 'A');
  assert.equal(first.current(), false);
  assert.equal(again.history.scope(), 'session');
  assert.equal(streams[1].aborted, true);
  context({ session: 'A', args: { file: 'other.board.json' } });
  await view.ready;
  assert.equal(view.id, 'other.board.json');
  context({ session: 'A', args: { path: 'other.board.json' } });
  assert.equal(mounts.length, 4);
  const last = await view.ready;
  last.db.close();
  last.comments.close();
  last.history.close();
  last.proposals.close();
});

test('没有 on 的视图仍用初始会话启动', () => {
  const sessions = [];
  bindContexts({ session: 'A' }, ({ session }) => sessions.push(session));
  assert.deepEqual(sessions, ['A']);
});

test('切换时快照还在路上，即使旧请求忽略中止并成功返回，也不开流、不通知外壳', async (t) => {
  const late = Promise.withResolvers();
  const requests = [];
  t.mock.method(globalThis, 'fetch', (url) => {
    requests.push(url);
    return late.promise;
  });
  let switchTo;
  let first;
  const reports = [];
  bindContexts({ session: 'A', on: (_, bind) => { switchTo = bind; } }, ({ session, signal }) => {
    if (session === 'A') first = connectFile({ id: 'a', session, signal, report: (event) => reports.push(event) });
  });
  switchTo({ session: 'B' });
  late.resolve(Response.json({ documents: [], seq: 1, epoch: 'one' }));
  await assert.rejects(first, { code: 'unavailable' });
  assert.deepEqual(requests, ['coda-view://service/files/files/a/snapshot']);
  assert.deepEqual(reports, []);
});
