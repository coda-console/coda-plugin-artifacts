// 页面这一侧的「当场开始」：叫不叫得动问一次；交了以后写什么照这一次的结果；读到了变成在做；没交成的几种各说各的，点一下再试。
import assert from 'node:assert/strict';
import test from 'node:test';
import { HAND_LIMIT_MS, connectComments } from '../plugin/view/host/capabilities/comments.mjs';
import { createCapabilities, resendAsk } from '../plugin/view/host/capabilities/index.mjs';
import { HAND_OVER_MS } from '../plugin/lib/comments.mjs';
import { deliveryRows, unsentLine } from '../plugin/view/host/delivery-state.mjs';
import { editorSource } from './support/editor.mjs';
import { FILE } from './support/env.mjs';
import { defer, onElement, writeText } from './support/items.mjs';
import { waitFor } from './support/mock-coda.mjs';
import { draft, enqueue, handout, post } from './support/queue.mjs';
import { archivedSessions, rowsOf, send, startable } from './support/start.mjs';
import { viaModule } from './support/view-host.mjs';

const load = editorSource({ 'runtime/src/index': 'export const useCapability = async () => null;' });
const { createComments } = await load('editor-kit/src/collab/comments');
const { threadLine } = await load('editor-kit/src/collab/talk');
const { wishOf } = await load('editor-kit/src/tune/body');

/** 一页，接上编辑器的批注控制器：`notices` 是弹过的提示，`line(线程)` 是卡片上人那一句底下的一行。 */
async function page(t, options) {
  const env = await startable(t, options);
  viaModule(t, env);
  const one = await draft(env, 'e3');
  const view = connectComments({ id: env.id, session: 's1' });
  view.take({ type: 'snapshot' });
  const notices = [];
  const editor = createComments({ parse: (anchor) => anchor, serialize: (anchor) => anchor, label: (anchor) => anchor, canComment: () => true, canSendToAgent: () => true, notify: (each) => notices.push(each) });
  t.after(() => { editor.stop(); view.close(); });
  await editor.start(view.capability);
  await waitFor(() => view.capability.handout.ready().includes(one.id), '取到在哪一站');
  const fresh = () => view.take({ type: 'snapshot' });
  const line = () => {
    const thread = editor.store.getState().threads.find((each) => each.id === one.id);
    return threadLine(thread, { handing: editor.store.getState().writing.includes(`send:${one.id}`), unsent: view.capability.handout.ready().includes(one.id), delivery: view.capability.delivery.get()[one.id], sendable: true, queued: '不该看到', drafted: '' });
  };
  return { env, one, view, editor, notices, fresh, line };
}
const shows = async (desk, text) => {
  desk.fresh();
  await waitFor(() => desk.line()?.text === text, `写着「${text}」`);
};

test('交给它了 → 在做（读到了，或写了东西）；提示照这一次的结果', async (t) => {
  const desk = await page(t);
  const { env, one, editor, notices } = desk;
  await editor.sendToAgent(one.id);
  assert.deepEqual(notices, [{ title: '交给它了' }]);
  await shows(desk, '交给它了');
  assert.equal(desk.line().action, undefined);
  await env.call('threads', { file: FILE, thread: `${one.id}#1` }, 's1');
  await shows(desk, '在做');
  await writeText(env, '深一点', { item: `${one.id}#1` });
  await shows(desk, '在做');
});

test('它自己的气泡开着：当场叫到了只写在气泡里，不另弹提示；正写着别的一条、或没叫到的，照旧弹', async (t) => {
  const desk = await page(t);
  const { env, one, editor, notices } = desk;
  editor.store.getState().setActive(one.id);
  await editor.sendToAgent(one.id);
  assert.equal(env.world.taken.length, 1);
  assert.deepEqual(notices, []);
  await shows(desk, '交给它了');
  // 写新的一条时，画面上是那个输入框，不是这条的气泡。
  editor.store.setState({ draft: 'e5' });
  await editor.reply(one.id, '再浅一点', { send: true });
  assert.deepEqual(notices.splice(0), [{ title: '交给它了' }]);
  editor.store.setState({ draft: null });
  // 开着的是别的一条。
  const other = await draft(env, 'e4');
  desk.fresh();
  await waitFor(() => editor.store.getState().threads.some((each) => each.id === other.id), '另一条也来了');
  await editor.sendToAgent(other.id);
  assert.deepEqual(notices, [{ title: '交给它了' }]);
});

test('没听到准话：没听到回音，先记下了，点「再试一次」还是那一封；全部发给助手也这样说', async (t) => {
  const desk = await page(t, { answers: (n) => (n <= 2 ? 'mute' : 'ok') });
  const { env, one, editor, notices } = desk;
  await editor.sendToAgent(one.id);
  await editor.sendAllToAgent();
  assert.deepEqual(notices, Array(2).fill({ title: '没听到回音', description: '它可能已经收到了。再试一次不会多出一条；换一个会话再交，两边可能都会做。' }));
  await shows(desk, '没听到回音，先记下了');
  assert.equal(desk.line().action, 'retry');
  await editor.sendToAgent(one.id);
  await shows(desk, '交给它了');
  assert.equal(new Set(env.world.calls.map((each) => each.id)).size, 1);
});

test('模块一直不回答、页面等满 30 秒：一样是没听到回音，标题和那句都一样；全部发给助手也是', async (t) => {
  const desk = await page(t);
  const { env, one, editor, notices } = desk;
  const plain = globalThis.fetch;
  t.after(() => { globalThis.fetch = plain; });
  let held = 0;
  globalThis.fetch = (url, init) => {
    if (!/\/(comments\/send|queue\/handout)$/.test(String(url))) return plain(url, init);
    held += 1;
    return new Promise((_, stop) => { init.signal.addEventListener('abort', () => stop(init.signal.reason)); });
  };
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const turn = () => new Promise((resolve) => { setImmediate(resolve); });
  for (const [n, go] of [() => editor.sendToAgent(one.id), () => editor.sendAllToAgent()].entries()) {
    const done = go();
    while (held === n) await turn();
    t.mock.timers.tick(HAND_LIMIT_MS - 1);
    for (let left = 20; left > 0; left -= 1) await turn();
    assert.equal(notices.length, n, '还没到时限');
    t.mock.timers.tick(1);
    await done;
  }
  t.mock.timers.reset();
  assert.deepEqual(notices, Array(2).fill({ title: '没听到回音', description: '它可能已经收到了。再试一次不会多出一条；换一个会话再交，两边可能都会做。' }));
  assert.equal(env.world.calls.length, 0);
});

test('向助手提问，没听到回音：原样再点、点左上「再试一次」，都还是那一次，聊天里只有一条', async (t) => {
  for (const again of ['原样再点', '再试一次']) {
    const { env, view } = await page(t, { answers: (n) => (n === 1 ? 'cut' : 'ok') });
    const { agent } = createCapabilities({ id: env.id, session: 's1', numbers: view.numbers, comments: view.capability });
    const ask = () => agent.send({ text: '排整齐' });
    assert.match((await ask()).reason, /不确定送到没有。可以再点一次/);
    if (again === '原样再点') assert.deepEqual(await ask(), { status: 'queued' });
    else {
      const [{ delivery, retry }] = deliveryRows(await env.comments.deliveries(env.id));
      assert.equal(retry, true);
      await resendAsk({ id: env.id, session: 's1', to: 's1', delivery, numbers: view.numbers });
    }
    assert.deepEqual([env.world.calls.length, env.world.taken.length], [2, 1], again);
  }
});

for (const lost of ['模块说没听到回音', '页面没听到回答']) test(`写下就发，${lost}，其实送到了、助手也认下了；人又补一句只记下，再点「发给助手」：补的那句交得出去`, async (t) => {
  const { env, view } = await page(t, { answers: (n) => (n === 1 && lost === '模块说没听到回音' ? 'cut' : 'ok') });
  const { id } = await view.capability.create({ ...onElement(['e4'], '第一句'), operation: 'view-first' });
  if (lost === '页面没听到回答') {
    const real = globalThis.fetch;
    globalThis.fetch = async (...args) => {
      const answer = await real(...args);
      if (!String(args[0]).endsWith('/send')) return answer;
      globalThis.fetch = real;
      throw new TypeError('Failed to fetch');
    };
  }
  await assert.rejects(view.capability.sendToAgent(id, { operation: 'view-first' }), { noEcho: true });
  await env.call('threads', { file: FILE, thread: `${id}#1` }, 's1');
  await post(env, 'comments/reply', { thread: id, text: '第二句', session: 's1' });
  await view.capability.sendToAgent(id);
  assert.deepEqual(env.world.taken.map((one) => one.message.match(/第.句/)[0]), ['第一句', '第二句']);
});

test('归档了：说换一个，没开始；全部发给助手也是', async (t) => {
  const desk = await page(t, { sessions: archivedSessions('s1') });
  await desk.editor.sendToAgent(desk.one.id);
  await shows(desk, '这个会话归档了，换一个');
  assert.equal(desk.line().action, 'retry');
  await desk.editor.sendAllToAgent();
  assert.deepEqual(desk.notices, Array(2).fill({ title: '没有交给助手', description: '这个会话归档了，换一个。' }));
  assert.equal(desk.env.world.taken.length, 0);
});

test('全部发给助手：当场叫到了，说交给它了；页面等得比模块自己的时限久', async (t) => {
  const desk = await page(t);
  const other = await draft(desk.env, 'e4');
  desk.fresh();
  await waitFor(() => desk.view.capability.handout.ready().includes(other.id), '两条都可交');
  await desk.editor.sendAllToAgent();
  assert.deepEqual(desk.notices, [{ title: '交给它了' }]);
  assert.equal(desk.env.world.calls.length, 1);
  assert.ok(HAND_LIMIT_MS > HAND_OVER_MS);
});

/** 再写一条回给 s2 的（带记号），等它也可交。 */
const markedToo = async (desk) => {
  const { thread } = (await post(desk.env, 'comments/create', { anchor: '', label: 'Whole board', location: {}, text: '回给 s2', session: 's1', mark: { id: 'm1', session: 's2', say: '我在改这儿' } })).body;
  desk.fresh();
  await waitFor(() => desk.view.capability.handout.ready().length === 2, '两条都可交');
  return thread;
};

test('全部发给助手，分给两个会话、一个没听到回音：说有几条没听到回音，不说没送到；再点一次还是那一封', async (t) => {
  const answers = { s1: 'ok', s2: 'mute' };
  const desk = await page(t, { answers: (n, { session }) => answers[session] });
  const other = await markedToo(desk);
  await desk.editor.sendAllToAgent();
  assert.deepEqual(desk.notices, [{ title: '有 1 条没听到回音', description: '它可能已经收到了，可以再点一次，不会多出一条。其余 1 条已发给助手。' }]);
  answers.s2 = 'ok';
  desk.fresh();
  await waitFor(() => desk.view.capability.handout.ready().join() === other.id, '只剩那一条可交');
  await desk.editor.sendAllToAgent();
  assert.deepEqual(desk.notices.at(-1), { title: '交给它了' });
  assert.equal(new Set(desk.env.world.calls.filter((each) => each.session === 's2').map((each) => each.id)).size, 1);
});

test('全部发给助手，一条都没成而原因不一样：没送到的、没听到回音的分开说', async (t) => {
  const desk = await page(t, { answers: (n, { session }) => (session === 's1' ? 'archived' : 'mute') });
  await markedToo(desk);
  await desk.editor.sendAllToAgent();
  assert.deepEqual(desk.notices, [{ title: '有 1 条没送到，1 条没听到回音', description: '没送到的原因：会话已归档。没听到回音的，它可能已经收到了。都可以再点一次，不会多出一条。' }]);
  const rows = deliveryRows({ threads: await rowsOf(desk.env) }, {});
  assert.equal(unsentLine(rows).text, '没送到 1 条，1 条没听到回音', '左上和提示一个说法');
  assert.equal(unsentLine(rows).rows.length, 2, '再试一次两样都带上');
});

/** 左上「再试一次」带的那几行。 */
const unsentOf = async (env) => unsentLine(deliveryRows({ threads: await rowsOf(env) }, {}))?.rows ?? [];
const callIds = (env, from = 0) => [...new Set(env.world.calls.slice(from).map((each) => each.id))].toSorted();

test('几条一封没听到回音：弹的那句说几条一起再交、单挑一条各会怎样；左上「再试一次」还是那一封', async (t) => {
  let how = 'mute';
  const desk = await page(t, { answers: () => how });
  const { env, one, view } = desk;
  const other = await draft(env, 'e4');
  desk.fresh();
  await waitFor(() => view.capability.handout.ready().length === 2, '两条都可交');
  await desk.editor.sendAllToAgent();
  assert.deepEqual(desk.notices, [{ title: '没听到回音', description: '它可能已经收到了。几条一起再交一次不会多出一条，单挑一条再试可能会；换一个会话再交，两边可能都会做。' }]);
  const before = env.world.calls.length;
  how = 'ok';
  const rows = await unsentOf(env);
  assert.deepEqual(rows.map((row) => row.thread).toSorted(), [one.id, other.id].toSorted());
  assert.deepEqual(await view.resend(rows), []);
  assert.equal(env.world.calls.length, before + 1);
  assert.equal(callIds(env).length, 1);
  assert.deepEqual(await unsentOf(env), []);
});

test('左上「再试一次」照原来那几封各再交一次：分开按的三十条，合起来放不下，各发各的还是原来那三十个编号', async (t) => {
  let how = 'mute';
  const desk = await page(t, { answers: () => how });
  const { env, view } = desk;
  for (let n = 0; n < 30; n += 1) {
    const { body } = await post(env, 'comments/create', { ...onElement(['e1', 'e2', 'e3', 'e4', 'e5', 'e6', 'e7', 'e8', 'e9', 'e10'], `第 ${n} 句${'说明'.repeat(200)}`), label: `标签${'很'.repeat(80)}`, detail: '详'.repeat(300), session: 's1' });
    await send(env, body.thread);
  }
  const first = callIds(env);
  assert.equal(first.length, 30);
  how = 'ok';
  const rows = await unsentOf(env);
  assert.equal(rows.length, 30);
  await enqueue(env, rows.map((row) => row.thread));
  const together = await handout(env, { threads: rows.map((row) => row.thread) });
  assert.equal(together.status, 413, '这三十条合成一封放不下');
  const from = env.world.calls.length;
  assert.deepEqual(await view.resend(rows), []);
  assert.deepEqual(callIds(env, from), first);
  assert.equal(env.world.taken.length, 30);
  assert.deepEqual(await unsentOf(env), []);
});

test('左上「再试一次」：两封各两条的，还是那两封', async (t) => {
  let how = 'mute';
  const desk = await page(t, { answers: () => how });
  const { env, view } = desk;
  const threads = [];
  for (const label of ['e3', 'e4', 'e5', 'e8']) threads.push((await draft(env, label)).id);
  for (const pair of [threads.slice(0, 2), threads.slice(2)]) {
    await enqueue(env, pair);
    await handout(env, { threads: pair });
  }
  const first = callIds(env);
  assert.equal(first.length, 2);
  how = 'ok';
  const from = env.world.calls.length;
  assert.deepEqual(await view.resend(await unsentOf(env)), []);
  assert.deepEqual([callIds(env, from), env.world.calls.length - from, env.world.taken.length], [first, 2, 2]);
});

test('照存着的信补出来的那种行也带信的编号：叫的那一刻重启过，左上「再试一次」还是那一封', async (t) => {
  const env = await startable(t, { answers: () => 'die' });
  const pair = [(await draft(env, 'e3')).id, (await draft(env, 'e4')).id];
  await enqueue(env, pair);
  handout(env).catch(() => {});
  await waitFor(() => env.world.taken.length === 1, '叫出去了');
  env.world.answers = () => 'ok';
  const again = await env.restart();
  viaModule(t, again);
  const view = connectComments({ id: again.id, session: 's1' });
  t.after(() => view.close());
  view.take({ type: 'snapshot' });
  const rows = await unsentOf(again);
  assert.equal(new Set(rows.map((row) => row.letter)).size, 1);
  assert.match(rows[0].letter, /^l-/);
  assert.deepEqual(await view.resend(rows), []);
  assert.equal(env.world.taken.length, 1);
});

test('左上「再试一次」没成的说原因：放不下、归档、模块取不到各一句，一样的只说一次，一组没成不碍着别的；没听到回音的不说；关掉了的不带', async (t) => {
  let how = 'muted';
  const sessions = archivedSessions();
  const desk = await page(t, { answers: () => how, sessions });
  const { env, view } = desk;
  const threads = [];
  for (const label of ['e3', 'e4', 'e5', 'e8']) threads.push((await draft(env, label)).id);
  await enqueue(env, threads.slice(0, 2));
  await handout(env, { threads: threads.slice(0, 2) });
  for (const thread of threads.slice(2)) await send(env, thread);
  const rows = await unsentOf(env);
  assert.deepEqual(await view.resend(rows), [], '都没听到回音');
  const plain = globalThis.fetch;
  t.after(() => { globalThis.fetch = plain; });
  how = 'ok';
  const refuse = (status, error) => new Response(JSON.stringify({ error }), { status, headers: { 'content-type': 'application/json' } });
  globalThis.fetch = (url, init) => (/queue\/handout$/.test(String(url)) ? Promise.resolve(refuse(413, { code: 'too_large', message: '这封信放不下' })) : plain(url, init));
  assert.deepEqual(await view.resend(rows), ['一次放不下这么多批注。先点开其中几条，用各自的「发给助手」分批交。']);
  assert.equal(env.world.taken.length, 2, '另外两条照样送到了');
  globalThis.fetch = plain;
  sessions[0].status.archived = true;
  for (const thread of threads.slice(2)) await post(env, 'comments/reply', { thread, text: '再补一句', session: 's1' });
  assert.deepEqual(await view.resend(rows), ['这个会话归档了，换一个。']);
  sessions[0].status.archived = false;
  await post(env, 'comments/resolve', { thread: threads[2], resolved: true, session: 's1' });
  const from = env.world.calls.length;
  assert.deepEqual(await view.resend(rows.filter((row) => threads.slice(2).includes(row.thread))), []);
  assert.deepEqual(env.world.calls.slice(from).map(({ message }) => [message.includes(`${threads[2]}#`), message.includes('再补一句')]), [[false, true]]);
  globalThis.fetch = () => Promise.reject(new TypeError('fetch failed'));
  assert.deepEqual(await view.resend(rows), ['没送到会话，可以再点一次。']);
});

test('左上「再试一次」：原来一封里的，换了会话会分成两封；只成了一部分的，没成的那条也说原因', async (t) => {
  let how = 'mute';
  const { env, one } = await page(t, { answers: () => how, sessions: archivedSessions('s3') });
  const { body } = await post(env, 'comments/create', { ...onElement(['e4'], '回给 s1'), session: 's1', mark: { id: 'm1', session: 's1', say: '我在改这儿' } });
  await enqueue(env, [one.id, body.thread.id]);
  await handout(env);
  const rows = await unsentOf(env);
  assert.deepEqual([rows.length, new Set(rows.map((row) => row.letter)).size], [2, 1]);
  const other = connectComments({ id: env.id, session: 's1', target: () => 's3' });
  t.after(() => other.close());
  other.take({ type: 'snapshot' });
  how = 'ok';
  assert.deepEqual(await other.resend(rows), ['这个会话归档了，换一个。']);
  assert.deepEqual((await unsentOf(env)).map((row) => row.thread), [one.id]);
});

test('调整面板那一句也照这一次的结果', () => {
  const asked = (agent) => wishOf([{ id: 't', status: 'open', wants: 'panel', messages: [], agent }], null);
  assert.deepEqual(asked({ status: 'delivered', how: 'start' }), { thread: 't', state: 'sent', started: true });
  assert.deepEqual(asked({ status: 'delivered', how: 'tell' }), { thread: 't', state: 'sent' });
  // 没交成的照批注底下那一行说；别的页面、换走以前正在交的写正在发。
  const last = (delivery) => wishOf([{ id: 't', status: 'open', wants: 'panel', messages: [] }], null, delivery);
  assert.deepEqual(last({}), { thread: 't', state: 'unsent' });
  assert.deepEqual(last({ t: { ok: false, text: '没听到回音，先记下了' } }), { thread: 't', state: 'unsent', why: '没听到回音，先记下了' });
  assert.deepEqual(last({ t: { ok: true, handing: true, text: '正在交给它…' } }), { thread: 't', state: 'sending' });
});

test('等着的时候写「正在交给它…」，不带按钮，只有正在交的那一条这样；有了下场照实写', async (t) => {
  const hold = defer();
  const desk = await page(t, { answers: async (n) => { if (n === 1) await hold.promise; return n === 1 ? 'ok' : 'gone'; } });
  const { env, one, editor, view } = desk;
  const other = await draft(env, 'e4');
  desk.fresh();
  await waitFor(() => view.capability.handout.ready().includes(other.id), '另一条也来了');
  assert.deepEqual(desk.line(), { text: '先记下了，还没发给助手', action: 'send' });
  const sent = editor.sendToAgent(one.id);
  assert.deepEqual(desk.line(), { text: '正在交给它…' });
  assert.deepEqual(editor.store.getState().writing, [`send:${one.id}`]);
  await waitFor(() => env.world.calls.length === 1, '叫了');
  assert.deepEqual(desk.line(), { text: '正在交给它…' });
  hold.resolve();
  await sent;
  assert.deepEqual(editor.store.getState().writing, []);
  await shows(desk, '交给它了');
  // 没交成的再点一次也是；几条一起交，一条条都这样写。
  await editor.reply(one.id, '再浅一点');
  desk.fresh();
  await waitFor(() => view.capability.handout.ready().length === 1, '那一条能一起交');
  const all = editor.sendAllToAgent();
  assert.deepEqual(editor.store.getState().writing, [`send:${other.id}`]);
  await all;
  await editor.sendToAgent(one.id);
  await shows(desk, '没听到回音，先记下了');
  const again = editor.sendToAgent(one.id);
  assert.deepEqual(desk.line(), { text: '正在交给它…' });
  await again;
});

test('助手在做着，补的那句没交成：先说没交成、能再试；那句删了，回到「在做」', async (t) => {
  let how = 'ok';
  const desk = await page(t, { answers: () => how });
  const { env, one, editor } = desk;
  await editor.sendToAgent(one.id);
  await env.call('threads', { file: FILE, thread: `${one.id}#1` }, 's1');
  await shows(desk, '在做');
  how = 'gone';
  await editor.reply(one.id, '颜色也换成红的', { send: true });
  await shows(desk, '没听到回音，先记下了');
  assert.equal(desk.line().action, 'retry');
  const more = editor.store.getState().threads.find((each) => each.id === one.id).messages.at(-1);
  await editor.remove(one.id, more.id);
  // 只等批注那条事件，不靠送达清单自己来。
  desk.view.take({ type: 'comments' });
  await waitFor(() => desk.line()?.text === '在做', '回到在做');
  // 写过东西了的也一样。
  await writeText(env, '深一点', { item: `${one.id}#1` });
  await editor.reply(one.id, '字再大一点', { send: true });
  await shows(desk, '没听到回音，先记下了');
  how = 'ok';
  await editor.sendToAgent(one.id);
  await shows(desk, '交给它了');
});

test('还没读、没写过东西的，补的那句没交成又删了：照前一次的说', async (t) => {
  let how = 'ok';
  const desk = await page(t, { answers: () => how });
  const { one, editor } = desk;
  await editor.sendToAgent(one.id);
  how = 'gone';
  await editor.reply(one.id, '颜色也换成红的', { send: true });
  await shows(desk, '没听到回音，先记下了');
  await editor.remove(one.id, editor.store.getState().threads[0].messages.at(-1).id);
  await shows(desk, '交给它了');
});

test('前一封没回音、补的那句也没回音，助手拿编号来了：页面上还有「再试一次」', async (t) => {
  let how = 'lost';
  const desk = await page(t, { answers: () => how });
  const { env, one, editor } = desk;
  await editor.sendToAgent(one.id);
  how = 'gone';
  await editor.reply(one.id, '颜色也换成红的', { send: true });
  await env.call('threads', { file: FILE, thread: `${one.id}#1` }, 's1');
  await shows(desk, '没听到回音，先记下了');
  assert.equal(desk.line().action, 'retry');
});

test('关掉的：左上不再数它，重新打开又数；从这条的旧样子上点，说先重新打开', async (t) => {
  const desk = await page(t, { answers: () => 'lost' });
  const { env, one, editor, notices, view } = desk;
  let line;
  view.watchDeliveries((answer) => { line = answer && unsentLine(deliveryRows(answer)); });
  const top = () => line?.text ?? null;
  await editor.sendToAgent(one.id);
  desk.fresh();
  await waitFor(() => top() === '没听到回音，先记下了', '左上说没听到回音');
  await env.comments.setResolved(env.id, one.id, true);
  view.take({ type: 'comments' });
  await waitFor(() => top() === null, '左上不数关掉的');
  notices.length = 0;
  const calls = env.world.calls.length;
  await editor.sendToAgent(one.id);
  assert.deepEqual(notices, [{ title: '没有交给助手', description: '这条已经处理完了，要交给助手先重新打开' }]);
  assert.equal(env.world.calls.length, calls);
  await env.comments.setResolved(env.id, one.id, false);
  view.take({ type: 'comments' });
  await waitFor(() => top() === '没听到回音，先记下了', '重新打开又数');
});
