// 视图侧的「全部发给助手」（plugin/view/host/capabilities/comments.mjs 的 handout），跑在真模块上：
// 视图里 fetch 的 coda-view://service/files/… 换成直接调模块的服务处理函数，和视图经桥走的是同一批路由。
import assert from 'node:assert/strict';
import { chmodSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';
import { fileDir } from '../plugin/lib/files.mjs';
import { connectComments, handoutFailure } from '../plugin/view/host/capabilities/comments.mjs';
import { baselineEnv } from './support/baseline.mjs';
import { editorSource } from './support/editor.mjs';
import { onElement, report, sleep, writeText } from './support/items.mjs';
import { draft, enqueue, handout, post, queueState } from './support/queue.mjs';
import { waitFor } from './support/mock-coda.mjs';
import { viaModule } from './support/view-host.mjs';

/** 视图这一页：连上批注，等它列出线程、取到每个线程在流程的哪一站。 */
async function page(env, { target = () => 's2' } = {}) {
  const view = connectComments({ id: env.id, session: 's1', target });
  view.take({ type: 'snapshot' });
  await view.capability.list();
  await waitFor(() => view.capability.handout.ready().length > 0, '取到每个线程在流程的哪一站');
  return view;
}

const personThread = (env, label) => draft(env, label);

test('全部发给助手：可交的是开着、最后一句是人说的、还在草稿或待交的线程；一次交出，一封知会发到选定的会话，交出的不再可交', async (t) => {
  const env = await baselineEnv(t);
  const calls = viaModule(t, env);
  const [a, b, sent] = [await personThread(env, 'e3'), await personThread(env, 'e4'), await personThread(env, 'e5')];
  await env.comments.send(env.id, sent.id, { session: 's1' }); // 已交出过，助手还没回
  const closed = await personThread(env, 'e8');
  await env.comments.setResolved(env.id, closed.id, true);
  const view = await page(env);
  assert.deepEqual([...view.capability.handout.ready()].sort(), [a.id, b.id].sort(), '已交出的、已关闭的不算');
  const tellsBefore = env.mock.told.length;
  const answer = await view.capability.handout.send();
  assert.equal(env.mock.told.length, tellsBefore + 1, '一次点击只知会一次');
  assert.equal(env.mock.told.at(-1).session, 's2', '发到选定的会话');
  assert.match(env.mock.told.at(-1).text, /共 2 条/);
  assert.ok(!env.mock.told.at(-1).text.includes(sent.messages[0].text), '已交出的没有再交');
  assert.equal(answer.sent, 2);
  assert.deepEqual(answer.threads.filter((one) => [a.id, b.id].includes(one.id)).map((one) => one.agent?.status), ['delivered', 'delivered'], '和单条「发给助手」之后一样，线程是已交出');
  assert.deepEqual(view.capability.handout.ready(), []);
  const again = await view.capability.handout.send();
  assert.equal(again.sent, 0);
  assert.equal(env.mock.told.length, tellsBefore + 1, '没有可交的就什么也不发');
  assert.ok(calls.some((call) => call.path.endsWith('/queue/add')) && calls.some((call) => call.path.endsWith('/queue/handout')), '走的是待交队列的两个路由');
  view.close();
});

test('全部发给助手：助手正在处理的不交；助手处理完一轮之后人又说了话的可以交；助手回过话而人没再说的不交', async (t) => {
  const env = await baselineEnv(t);
  viaModule(t, env);
  const [working, followUp, answered] = [await personThread(env, 'e3'), await personThread(env, 'e4'), await personThread(env, 'e5')];
  for (const one of [working, followUp, answered]) await env.comments.send(env.id, one.id, { session: 's1' });
  // working：助手带编号写了东西，还没报结果；followUp：报了做完、人又追问；answered：报了做完，人没再说。
  await writeText(env, '助手写的', { item: `${working.id}#1`, elem: 'e3' });
  await report(env, `${followUp.id}#1`, 'done');
  await report(env, `${answered.id}#1`, 'done');
  await env.comments.reply(env.id, followUp.id, '再改一下');
  const view = connectComments({ id: env.id, session: 's1', target: () => 's1' });
  view.take({ type: 'snapshot' });
  await view.capability.list();
  await waitFor(() => view.capability.handout.ready().length > 0, '取到每个线程在流程的哪一站');
  assert.deepEqual(view.capability.handout.ready(), [followUp.id]);
  const stations = Object.fromEntries(Object.entries((await queueState(env)).threads).map(([id, one]) => [id, one.state]));
  assert.deepEqual([stations[working.id], stations[followUp.id], stations[answered.id]], ['processing', 'draft', 'idle']);
  view.close();
});

test('全部发给助手：没送到时批注不丢（仍待交），报一句人看得懂的话，再点一次能送到', async (t) => {
  let down = true;
  const env = await baselineEnv(t, { tell: () => (down ? { told: false } : { told: true }) });
  viaModule(t, env);
  const [a, b] = [await personThread(env, 'e3'), await personThread(env, 'e4')];
  const view = await page(env);
  await assert.rejects(view.capability.handout.send(), (error) => {
    assert.equal(error.message, '这个会话归档了，换一个。');
    assert.doesNotMatch(error.message, /队列|信的|条目|轮次|ifMatch/);
    return true;
  });
  assert.deepEqual([...view.capability.handout.ready()].sort(), [a.id, b.id].sort(), '失败后还是可交的');
  const stations = (await queueState(env)).threads;
  assert.deepEqual([stations[a.id].state, stations[b.id].state], ['queued', 'queued'], '放进了待交，没有开轮次');
  down = false;
  const done = await view.capability.handout.send();
  assert.equal(done.sent, 2);
  assert.deepEqual(view.capability.handout.ready(), []);
  view.close();
});

test('全部发给助手：只交点击那一刻可交的；别处放进待交的、助手正在处理的线程（追问排进了队列）不跟着交出，仍留在队列里', async (t) => {
  const env = await baselineEnv(t);
  viaModule(t, env);
  const [mine, queuedElsewhere, working] = [await personThread(env, 'e3'), await personThread(env, 'e4'), await personThread(env, 'e5')];
  await env.comments.send(env.id, working.id, { session: 's1' });
  await writeText(env, '助手开始写了', { item: `${working.id}#1`, elem: 'e5' });
  await enqueue(env, [queuedElsewhere.id, working.id]); // 别处放进待交；助手处理中的线程追问，也排进了队列
  const view = await page(env);
  assert.deepEqual([...view.capability.handout.ready()].sort(), [mine.id, queuedElsewhere.id].sort(), '处理中的不算可交');
  const answer = await view.capability.handout.send();
  assert.equal(answer.sent, 2);
  assert.match(env.mock.told.at(-1).text, /共 2 条/);
  assert.ok(!env.mock.told.at(-1).text.includes(`${working.id}#`), '处理中的那条不在这封里');
  assert.deepEqual((await queueState(env)).queue.map((entry) => entry.thread), [working.id], '那条仍在队列里');
  view.close();
});

test('交出失败的话：不同的错误各有一句人看得懂的话，不带队列、信、条目、轮次这类内部用词', () => {
  const said = [
    handoutFailure({ code: 'too_large', message: '这封信放不下 9 条：……' }),
    handoutFailure({ code: 'conflict', message: '批注线程 t-1 已经关闭，不能放进待交队列' }),
    handoutFailure({ code: 'unavailable', message: '没送到会话：会话已归档' }),
    handoutFailure({ code: 'unavailable', message: '连不上插件：fetch failed' }),
    handoutFailure({ code: 'invalid', message: '线程 x 不在待交队列里' }),
    handoutFailure(undefined),
  ];
  for (const text of said) assert.doesNotMatch(text, /队列|信的|条目|轮次|ifMatch|线程/, text);
  assert.match(said[0], /分批/);
  assert.match(said[2], /归档了，换一个/);
  assert.equal(new Set(said).size >= 4, true);
});

test('全部发给助手：预检读队列失败一次、随后恢复：可交的不丢，再点能直接发出；后台的读取失败也会自己重试', async (t) => {
  const env = await baselineEnv(t);
  let queueFailures = 1;
  viaModule(t, env, { override: (path, method) => (method === 'GET' && path.endsWith('/queue') && queueFailures > 0 && queueFailures-- ? { status: 503, body: { error: { code: 'unavailable', message: '读不了' } } } : undefined) });
  const [a, b] = [await personThread(env, 'e3'), await personThread(env, 'e4')];
  queueFailures = 0;
  const view = await page(env);
  const ids = [...view.capability.handout.ready()].sort();
  assert.deepEqual(ids, [a.id, b.id].sort());
  queueFailures = 1;
  await assert.rejects(view.capability.handout.send(), /可以再点一次|没能交给助手|没送到/);
  assert.deepEqual([...view.capability.handout.ready()].sort(), ids, '取不到的时候留着上次的，按钮不会变灰');
  const answer = await view.capability.handout.send();
  assert.equal(answer.sent, 2, '服务恢复后原来可交的直接再发');
  assert.deepEqual(answer.handed.map((one) => one.thread).sort(), ids);
  // 没有预检、而是事件触发的读取失败：自己过一会儿重取，不用等下一个事件。
  const c = await personThread(env, 'e5');
  queueFailures = 1;
  view.take({ type: 'comments', rev: 9999 });
  await waitFor(() => view.capability.handout.ready().includes(c.id), '失败的读取自己重试后看到新线程');
  view.close();
});

test('全部发给助手：回答里的 handed 是实际交出的条目（线程和它这一轮的编号）：投递期间被删的不算，没有可交的为空', async (t) => {
  let release;
  let told = 0;
  const hold = new Promise((resolve) => { release = resolve; });
  const env = await baselineEnv(t, { tell: async () => { told += 1; await hold; return { told: true }; } });
  viaModule(t, env);
  const [a, b] = [await personThread(env, 'e3'), await personThread(env, 'e4')];
  const view = await page(env);
  const sending = view.capability.handout.send();
  await waitFor(() => told === 1, '知会发出去了，回执还没回来');
  await env.comments.remove(env.id, b.id); // 投递期间被删
  release();
  const answer = await sending;
  assert.deepEqual(answer.handed, [{ thread: a.id, item: `${a.id}#1` }], '被删的不算交出');
  assert.equal(answer.sent, 1);
  assert.equal(answer.threads.some((one) => one.id === b.id), false);
  assert.deepEqual((await view.capability.handout.send()).handed, [], '没有可交的：handed 为空');
  view.close();
});

const load = editorSource({ 'runtime/src/index': 'export const useCapability = async () => null;' });
const { createComments, splitNotice } = await load('editor-kit/src/collab/comments');

/** 一条回指示写下的批注（记号是会话 s3 画的）加一条普通的；页面选着 s2，接上编辑器的批注控制器，收下它弹的提示。 */
async function twoWays(t, { tell, agentWakesIdle } = {}) {
  const env = await baselineEnv(t, { tell });
  viaModule(t, env);
  const marked = (await post(env, 'comments/create', { ...onElement(['e3'], '这里再收一点'), session: 's2', mark: { id: 'm1', session: 's3' } })).body.thread;
  const other = await personThread(env, 'e4');
  const view = await page(env);
  const notices = [];
  const editor = createComments({ parse: (anchor) => anchor, serialize: (anchor) => anchor, label: (anchor) => anchor, canComment: () => true, canSendToAgent: () => true, notify: (one) => notices.push(one), ...(agentWakesIdle === undefined ? {} : { agentWakesIdle: () => agentWakesIdle }) });
  t.after(() => { editor.stop(); view.close(); });
  await editor.start(view.capability);
  await waitFor(() => view.capability.handout.ready().length === 2, '两条都可交');
  return { env, view, editor, notices, marked, other };
}

test('全部发给助手：有一个会话送不到：提示写明几条没送到和原因，不只说交给了；那一条还可交，再点只发它', async (t) => {
  let down = true;
  const { env, view, editor, notices, marked } = await twoWays(t, { tell: (session) => { if (session === 's3' && down) throw new Error('暂时不通'); return { told: true }; } });
  await editor.sendAllToAgent();
  assert.deepEqual(notices, [{ title: '有 1 条没送到', description: '原因：暂时不通。其余 1 条已发给助手，它下一轮会读到。没送到的可以再点一次。' }]);
  await waitFor(() => view.capability.handout.ready().join() === marked.id, '只剩没送到的那条');
  down = false;
  const before = env.mock.told.length;
  await editor.sendAllToAgent();
  assert.deepEqual(env.mock.told.slice(before).map((one) => one.session), ['s3']);
  assert.deepEqual(notices[1], { title: '已发给助手', description: '它下一轮会读到。' });
});

test('全部发给助手：几条去了不同会话：提示说分给了几个，不只让人去其中一个', async (t) => {
  const { env, editor, notices } = await twoWays(t, { agentWakesIdle: true });
  await editor.sendAllToAgent();
  assert.deepEqual(env.mock.told.map((one) => one.session).sort(), ['s2', 's3']);
  assert.deepEqual(notices, [{ title: '已发给助手', description: '分给了 2 个会话，各自下一轮会读到。' }]);
});

test('全部发给助手的提示：有没送到的，送到的那些去了几个会话、几条要等下一轮照样说', () => {
  const missed = [{ reason: '暂时不通' }];
  const said = (left, result) => splitNotice('助手', left, result);
  assert.deepEqual(said(2, { sent: 2, undelivered: missed, sessions: 2 }), { title: '有 1 条没送到', description: '原因：暂时不通。其余 2 条已发给助手，分给了 2 个会话，各自下一轮会读到。没送到的可以再点一次。' });
  assert.deepEqual(said(0, { sent: 2, undelivered: missed, sessions: 2 }), { title: '有 1 条没送到', description: '原因：暂时不通。其余 2 条已发给助手，分给了 2 个会话。没送到的可以再点一次。' });
  assert.deepEqual(said(1, { sent: 2, undelivered: missed }), { title: '有 1 条没送到', description: '原因：暂时不通。其余 2 条已发给助手，其中 1 条它下一轮会读到。没送到的可以再点一次。' });
  assert.deepEqual(said(0, { sent: 0, undelivered: missed }), { title: '有 1 条没送到', description: '原因：暂时不通。没送到的可以再点一次。' });
  assert.equal(said(2, { sent: 2 }), null, '一个会话、都送到了：用平常那句');
});


test('全部发给助手：有送到了没记上的：提示说再点只补记、不会重发；点了确实没重发', async (t) => {
  let release;
  const hold = new Promise((resolve) => { release = resolve; });
  t.after(() => release());
  const { env, view, editor, notices, marked, other } = await twoWays(t, { tell: async (session) => { if (session === 's3') await hold; return { told: true }; } });
  const dir = fileDir(env.state, env.id);
  const booked = async () => JSON.parse(await readFile(join(dir, 'comments.json'), 'utf8')).rounds?.[other.id];
  const sending = editor.sendAllToAgent();
  await waitFor(() => env.mock.told.length === 2, '两组都在送');
  for (let n = 0; n < 1000 && !(await booked()); n += 1) await sleep(10);
  t.after(() => chmodSync(dir, 0o700));
  chmodSync(dir, 0o500);
  release();
  await sending;
  chmodSync(dir, 0o700);
  assert.deepEqual(notices, [{ title: '有 1 条没记上', description: '其余 1 条已发给助手，它下一轮会读到。有 1 条送到了但没记上，再点一次只补记，不会重发。' }]);
  await waitFor(() => view.capability.handout.ready().join() === marked.id, '只剩没记上的那条');
  await editor.sendAllToAgent();
  assert.equal(env.mock.told.length, 2);
  assert.deepEqual(notices[1], { title: '已发给助手', description: '它下一轮会读到。' });
});

test('全部发给助手的提示：没送到的、没记上的、发出去的各说各的', () => {
  const missed = [{ reason: '暂时不通' }];
  assert.deepEqual(splitNotice('助手', 0, { sent: 1, undelivered: missed, unrecorded: 2 }), { title: '有 1 条没送到', description: '原因：暂时不通。其余 1 条已发给助手。没送到的可以再点一次。有 2 条送到了但没记上，再点一次只补记，不会重发。' });
  assert.deepEqual(splitNotice('助手', 2, { sent: 2, unrecorded: 1, sessions: 2 }), { title: '有 1 条没记上', description: '其余 2 条已发给助手，分给了 2 个会话，各自下一轮会读到。有 1 条送到了但没记上，再点一次只补记，不会重发。' });
  // 没听到回音的和没送到的分开数；没送到的那句一字不变。
  const quiet = { noEcho: true };
  assert.deepEqual(splitNotice('助手', 0, { sent: 1, undelivered: [quiet, quiet] }), { title: '有 2 条没听到回音', description: '它可能已经收到了。几条一起再交一次不会多出一条，单挑一条再试可能会。其余 1 条已发给助手。' });
  assert.deepEqual(splitNotice('助手', 0, { sent: 1, undelivered: [quiet, ...missed], unrecorded: 1 }), { title: '有 1 条没送到，1 条没听到回音', description: '没送到的原因：暂时不通。没听到回音的，它可能已经收到了。其余 1 条已发给助手。都可以再点一次，不会多出一条。有 1 条送到了但没记上，再点一次只补记，不会重发。' });
  assert.deepEqual(splitNotice('助手', 0, { sent: 0, undelivered: [quiet, quiet, ...missed] }), { title: '有 1 条没送到，2 条没听到回音', description: '没送到的原因：暂时不通。没听到回音的，它可能已经收到了。几条一起再交一次不会多出一条，单挑一条再试可能会。都可以再点一次。' });
  assert.deepEqual(splitNotice('助手', 0, { sent: 0, undelivered: [quiet], unrecorded: 1 }), { title: '有 1 条没听到回音', description: '它可能已经收到了，可以再点一次，不会多出一条。有 1 条送到了但没记上，再点一次只补记，不会重发。' });
  assert.deepEqual(splitNotice('助手', 0, { sent: 0, unrecorded: 1 }), { title: '有 1 条没记上', description: '有 1 条送到了但没记上，再点一次只补记，不会重发。' });
});
