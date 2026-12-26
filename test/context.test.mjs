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
    if (url.endsWith('/focus')) return Response.json({ rev: 0, point: null });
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
  const { operation, ...sent } = requests.pop();
  assert.ok(operation, '送给助手的带编号');
  assert.deepEqual([...requests, sent], [{ session: 'B', scope: 'session' }, { thread: 'thread', to: 'B', session: 'B' }]);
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

test('context 和页内换文件共用离开检查，等待中的目标以后到的为准', () => {
  let receive, accept;
  const views = [];
  const bridge = { session: 'A', args: { path: 'a.md' }, on: (_, callback) => { receive = callback; } };
  bindContexts(bridge, (view) => {
    views.push(view);
    view.setLeave?.((target) => { accept = () => view.go(target); });
  });
  receive({ session: 'B', args: { path: 'b.md' } });
  receive({ session: 'C', args: { path: 'c.md' } });
  assert.equal(views.length, 1);
  assert.equal(views[0].signal.aborted, false);
  accept();
  assert.deepEqual(views.map(({ session, path }) => [session, path]), [['A', 'a.md'], ['C', 'c.md']]);
  assert.equal(views[0].signal.aborted, true);
});

test('第二次打开目标失败，回到原文件并保留失败原因', async (t) => {
  const { chooseFile } = await import('../plugin/view/host/entry.mjs');
  const hint = {};
  const entry = { querySelector: () => hint };
  globalThis.document = { getElementById: () => entry, createElement() { assert.fail('意外退回首页'); } };
  t.after(() => { delete globalThis.document; });
  const opened = [];
  let notice;
  const result = await chooseFile({
    session: 'A', path: 'next.md', switched: true, fallback: 'old.md',
    fallbackNotice: (message) => { notice = message; },
    async open(path) {
      opened.push(path);
      if (path === 'next.md') throw Error('连接断了');
      return path;
    },
  });
  assert.deepEqual(opened, ['next.md', 'old.md']);
  assert.equal(result, 'old.md');
  assert.equal(notice, '没能换到 next.md：连接断了');
});

/** 一页视图：`views` 是挂过的几次，`send` 是宿主发来的 context。`leave: 'ask'` 时离开要等 `accept`。 */
function page(first, { ask = false } = {}) {
  const views = [];
  let receive, waiting;
  const mounted = (view) => {
    views.push(view);
    view.setLeave((target) => {
      waiting = target;
      if (target && !ask) view.go(target);
    });
  };
  // 和客户端给的一样：顶上只有会话和参数，编号在 context 里；旧的两样都没有编号。
  const { opening, ...top } = { session: 'A', ...first };
  bindContexts({ ...top, ...(opening === undefined ? {} : { context: { ...top, opening } }), on: (_, bind) => { receive = bind; } }, mounted);
  return {
    views, send: (context) => receive({ session: 'A', ...context }), waiting: () => waiting,
    now: () => views.at(-1), accept: () => views.at(-1).go(waiting),
    tried: () => views.map(({ path, home }) => (home ? '首页' : path)),
  };
}
const at = (path, opening) => ({ args: { path }, ...(opening === undefined ? {} : { opening }) });

test('没打开成的，人再点一次就再试；开着的、正在开的不重新挂', () => {
  for (const [name, one, two, three] of [['宿主给编号', 1, 2, 3], ['旧宿主不给', undefined, undefined, undefined]]) {
    const { views, send, now, tried } = page(at('/repo/a.md', one));
    send(at('/repo/a.md', two));
    assert.equal(views.length, 1, `${name}：正在开，不动`);
    now().at(null);
    send(at('/repo/a.md', three));
    assert.deepEqual(tried(), ['/repo/a.md', '/repo/a.md'], `${name}：再试一次`);
    now().at('a.md');
    send(at('/repo/a.md', one));
    assert.equal(views.length, 2, `${name}：开着，不动`);
  }
});

test('人回了首页、换了别的文件，再点一次回到这一份；不是人点的重发不把人拉回来', () => {
  for (const [name, target, real] of [['首页', { home: true }, null], ['别的文件', { path: 'b.md' }, 'b.md']]) {
    const { views, send, now, tried } = page(at('/repo/a.md', 1));
    now().at('a.md');
    now().go(target);
    if (real) now().at(real);
    send(at('/repo/a.md', 1));
    assert.equal(views.length, 2, `${name}：编号没变，不动`);
    send(at('/repo/a.md', 2));
    assert.deepEqual([tried().at(-1), views.length], ['/repo/a.md', 3], `${name}：编号变了，打开`);
  }
  const old = page(at('/repo/a.md'));
  old.now().at('a.md');
  old.now().go({ home: true });
  old.send(at('/repo/a.md'));
  assert.equal(old.views.length, 2, '旧宿主分不出是不是人点的，不动');
});

test('页面里换走又换回这一份的，再点一次不重新挂；首页里别的文件没打开成，旧宿主重发也不动', () => {
  const { views, send, now } = page(at('/repo/a.md', 1));
  now().at('a.md');
  now().go({ path: 'b.md', fallback: 'a.md' });
  now().at(null);
  now().at('a.md');
  send(at('/repo/a.md', 2));
  assert.equal(views.length, 2, '没换成、退回了这一份');
  const old = page(at('/repo/a.md'));
  old.now().at('a.md');
  old.now().go({ home: true });
  old.now().at(null);
  old.send(at('/repo/a.md'));
  assert.equal(old.views.length, 2);
});

test('再点一次也先问离开；等着换走时点回开着的这一份，就不走了', () => {
  const { views, send, now, waiting, accept, tried } = page(at('/repo/a.md', 1), { ask: true });
  now().at('a.md');
  send(at('/repo/b.md', 2));
  assert.equal(views.length, 1);
  send(at('/repo/a.md', 3));
  assert.equal(waiting(), null, '不走了');
  now().go({ path: 'c.md' });
  now().at('c.md');
  send(at('/repo/a.md', 4));
  assert.deepEqual(tried(), ['/repo/a.md', 'c.md'], '还在问');
  accept();
  assert.equal(tried().at(-1), '/repo/a.md');
});

test('没打开成、人在首页开成了别的：旧宿主重发不把人拉走；那一份也没开成的，照样再试', () => {
  for (const [real, times] of [['b.md', 1], [null, 2]]) {
    const { views, send, now } = page(at('/repo/a.md'));
    now().at(null);
    now().at(real);
    send(at('/repo/a.md'));
    assert.equal(views.length, times);
  }
});

test('没带文件打开的，再点一次停在原来的地方', () => {
  const { views, send, now } = page({ opening: 1 });
  now().at('last.md');
  send({ opening: 2 });
  now().go({ home: true });
  send({ opening: 3 });
  assert.equal(views.length, 2);
});

test('等人答要不要离开时，宿主把同一次点开又发一遍：确认还在，答了能过去；改点了别的才换', () => {
  for (const [target, other] of [['/repo/a.md', '/repo/d.md'], ['/repo/c.md', '/repo/a.md']]) { // 点回宿主开着的那一份、去第三份
    const { send, now, waiting, accept, tried } = page(at('/repo/a.md', 1), { ask: true });
    now().at('a.md');
    now().go({ path: 'b.md' });
    now().at('b.md');
    send(at(target, 2));
    const asked = waiting();
    assert.ok(asked);
    send(at(target, 2));
    assert.equal(waiting(), asked, '没有取消，也没有重新问');
    accept();
    assert.equal(tried().at(-1), target);

    now().at(target);
    send(at(other, 3));
    send(at('/repo/e.md', 4));
    accept();
    assert.equal(tried().at(-1), '/repo/e.md', '改点了别的：照后来的');
  }
});
