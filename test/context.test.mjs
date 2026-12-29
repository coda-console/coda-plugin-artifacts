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
    if (/\/focus(\?|$)/.test(url)) return Response.json({ rev: 0, point: null });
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

test('换过去是为了去掉哪一份，带到挂的那一次；退回来的也带着，别的几次没有', () => {
  const views = [];
  bindContexts({ session: 'A', args: { path: 'a.md' } }, (view) => views.push(view));
  views.at(-1).go({ path: 'b.md', id: 'b', closes: 'a', fallback: { path: 'a.md', id: 'a' } });
  views.at(-1).go({ home: true, closes: 'b' });
  views.at(-1).go({ path: 'c.md' });
  assert.deepEqual(views.map(({ closes }) => closes), [undefined, 'a', 'b', undefined]);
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
    session: 'A', path: 'next.md', switched: true, fallback: { path: 'old.md' },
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

test('打不开的写明是哪一份：名字照栏上的叫法，认不得的格式留着扩展名', async () => {
  const { titleOf } = await import('../plugin/view/host/entry.mjs');
  assert.deepEqual(['照片/截断.jpg', '/a/b/外面的.md', '计划.board.json', '说明.pdf'].map(titleOf), ['截断', '外面的', '计划', '说明.pdf']);
});

/** 一页视图：`views` 是挂过的几次，`send` 是宿主发来的 context。`ask`：离开要等 `accept`；`asking`：还没问完自己是谁，这一次开哪一份没定（问完了照 boot.mjs 登记 onAsked）。 */
function page(first, { ask = false, asking = false } = {}) {
  const views = [];
  let receive, waiting;
  const mounted = (view) => {
    views.push(view);
    view.setLeave((target) => {
      waiting = target;
      if (target && !ask) view.go(target);
    });
    if (!asking) view.onAsked(() => {});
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
  now().go({ path: 'b.md', fallback: { path: 'a.md' } });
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

test('宿主按文件点开的（args.file）：照它给的路径开，行号只跟着这一份；开着时点了别的换过去，不像行号的不当行号', () => {
  const file = (path, opening, more) => ({ args: { action: 'open-artifact', file: { name: path.split('/').pop(), path, writable: true, ...more } }, opening });
  const { views, send, now, tried } = page(file('/repo/docs/a.md', 1, { line: 12 }));
  assert.deepEqual([tried(), now().line], [['/repo/docs/a.md'], 12]);
  now().at('docs/a.md');
  now().go({ path: 'b.md' });
  assert.equal(now().line, undefined, '页面里自己换的，和那一行无关');
  now().at('b.md');
  send(file('/repo/docs/a.md', 2, { line: 40 }));
  assert.deepEqual([tried().at(-1), now().line], ['/repo/docs/a.md', 40], '再点一次，照这次的行号');
  now().at('docs/a.md');
  send(file('/repo/c.html', 3));
  assert.deepEqual([tried().at(-1), now().line, views.length], ['/repo/c.html', undefined, 4]);
  for (const line of [0, -1, 1.5, '7', null]) assert.equal(page(file('/repo/a.md', 1, { line })).now().line, undefined, `${line}`);
});

// 同一份已经开着、人又带着行号点了一次：跳过去，不重新挂。
const lined = (path, opening, line) => ({ args: { file: { path, line } }, opening });
/** 照 boot.mjs：挂好能力以后交出「跳到哪一处」。 */
const jumps = (view) => {
  const got = [];
  view.onJump(({ line, place }) => got.push(place ?? line));
  return got;
};

test('开着的那一份又带着行号点开：连着几个行号都跳，不重新挂；同一次点开再发一遍不跳；不带行号的什么也不做', () => {
  const { views, send, now } = page(lined('/repo/a.md', 1, 12));
  now().at('a.md', '/repo/a.md');
  const got = jumps(now());
  for (const [opening, line] of [[2, 40], [3, 40], [4, 7]]) send(lined('/repo/a.md', opening, line));
  assert.deepEqual(got, [40, 40, 7], '同一行再点也跳');
  send(lined('/repo/a.md', 4, 7));
  send(lined('/repo/a.md', 5));
  send(lined('/repo/a.md', 6, 0));
  assert.deepEqual([got, views.length], [[40, 40, 7], 1]);
});

test('还没挂好就又点了一行：挂好时给最后那一行；没打开成的不留给下一份', () => {
  const opening = page(lined('/repo/a.md', 1, 3));
  opening.send(lined('/repo/a.md', 2, 20));
  opening.send(lined('/repo/a.md', 3, 30));
  assert.deepEqual([jumps(opening.now()), opening.views.length], [[30], 1]);
  const failed = page(lined('/repo/a.md', 1, 3));
  failed.send(lined('/repo/a.md', 2, 20));
  failed.now().at(null);
  assert.deepEqual(jumps(failed.now()), []);
});

test('从别的页点链接点过来的，要到的那一处在 at 里：头一次带着，开着时跳过去；写得不对的当没说', () => {
  const spot = (opening, at, line) => ({ args: { file: { path: '/repo/a.md', ...(line ? { line } : {}) }, at }, opening });
  const { views, send, now } = page(spot(1, '第三季度'));
  assert.equal(now().place, '第三季度');
  now().at('a.md', '/repo/a.md');
  const got = jumps(now());
  send(spot(2, 'L12'));
  send(spot(2, 'L12'));
  send(spot(3, '预算', 7));
  for (const [n, at] of [['', 0], [7, 1], [null, 2]].entries()) send(spot(4 + n, at[0]));
  assert.deepEqual([got, views.length], [['L12', '预算'], 1]);
  now().go({ path: 'b.md' });
  assert.equal(now().place, undefined, '页面里自己换的，和它无关');
});

test('页面里自己换走又换回来的：画面上是哪一份认模块的叫法和绝对路径，再点它还是跳，不重新挂', () => {
  const { views, send, now } = page(lined('/repo/a.md', 1));
  now().at('a.md', '/repo/a.md');
  now().go({ path: 'b.md' });
  now().at('b.md', '/repo/b.md');
  now().go({ path: 'a.md' });
  now().at('a.md', '/repo/a.md');
  const got = jumps(now());
  send(lined('/repo/a.md', 2, 9));
  assert.deepEqual([got, views.length], [[9], 3]);
  // 画面上是另一份时点它：照常换过去，带着那一行。
  send(lined('/repo/b.md', 3, 5));
  assert.deepEqual([views.length, now().path, now().line], [4, '/repo/b.md', 5]);
});

test('页面是重来的，开的是上次停着的那一份：宿主重发不动它；人再点宿主那一份，换过去；点的就是眼前这份，不动但记下是哪一次', () => {
  for (const back of ['c.md', null]) { // null：上次停在首页
    const { views, send, now, tried } = page(at('/repo/a.md', 5));
    assert.deepEqual([now().opening, now().asked], [5, '/repo/a.md']);
    now().instead();
    const heard = [];
    now().onAsked((one) => heard.push(one));
    if (back) now().at(back, `/repo/${back}`);
    send(at('/repo/a.md', 5));
    assert.equal(views.length, 1, '重发的不动');
    if (back) {
      send(at(`/repo/${back}`, 6));
      assert.deepEqual([views.length, heard], [1, [{ opening: 6, asked: `/repo/${back}`, going: false }]]);
    }
    send(at('/repo/a.md', 7));
    assert.deepEqual([tried().length, now().path, now().opening], [2, '/repo/a.md', 7], '人点了宿主那一份');
  }
});

test('还没问完自己是谁，人又点了带来的那一份：当成新的一次重新挂，行号照新的；重发的、没带文件的不动；问完了照旧不重新挂', () => {
  const { views, send, now } = page(lined('/repo/a.md', 5, 3), { asking: true });
  send(lined('/repo/a.md', 5, 3));
  assert.equal(views.length, 1, '同一次点开又发一遍');
  send(lined('/repo/a.md', 6, 9));
  assert.deepEqual([views.length, now().path, now().line, now().opening, views[0].signal.aborted], [2, '/repo/a.md', 9, 6, true]);
  views[0].instead(); // 作废的那一次晚到的回答：不算
  views[0].onAsked(() => assert.fail('作废了'));
  send(at('/repo/a.md', 7));
  assert.deepEqual([views.length, now().line], [3, undefined], '还没定，再点还是新的一次');
  const heard = [];
  now().onAsked((one) => heard.push(one));
  send(lined('/repo/a.md', 8, 12));
  assert.deepEqual([views.length, heard, jumps(now())], [3, [{ opening: 8, asked: '/repo/a.md', going: true }], [12]]);

  const bare = page({ opening: 1 }, { asking: true });
  bare.send({ opening: 2 });
  assert.equal(bare.views.length, 1, '没带文件的，等着回上次那一份');
});

test('页面里换文件、回首页，记的还是宿主最后那一次打开', () => {
  const { now } = page(at('/repo/a.md', 5));
  now().at('a.md');
  now().go({ path: 'b.md' });
  assert.deepEqual([now().path, now().opening, now().asked], ['b.md', 5, '/repo/a.md']);
  now().go({ home: true });
  assert.deepEqual([now().home, now().opening, now().asked], [true, 5, '/repo/a.md']);
});
