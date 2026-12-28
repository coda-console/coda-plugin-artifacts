// 页面这一侧的「当场开始」：叫不叫得动问一次；交了以后写什么照这一次的结果；读到了变成在做；没交成的几种各说各的，点一下再试。
import assert from 'node:assert/strict';
import test from 'node:test';
import { HAND_LIMIT_MS, connectComments } from '../plugin/view/host/capabilities/comments.mjs';
import { createCapabilities } from '../plugin/view/host/capabilities/index.mjs';
import { AGAIN_MS } from '../plugin/lib/comments.mjs';
import { editorSource } from './support/editor.mjs';
import { FILE } from './support/env.mjs';
import { writeText } from './support/items.mjs';
import { waitFor } from './support/mock-coda.mjs';
import { draft } from './support/queue.mjs';
import { archivedSessions, startable } from './support/start.mjs';
import { viaModule } from './support/view-host.mjs';

const load = editorSource({ 'runtime/src/index': 'export const useCapability = async () => null;' });
const { createComments } = await load('editor-kit/src/collab/comments');
const { threadLine } = await load('editor-kit/src/collab/talk');
const { agentResultMessage } = await load('editor-kit/src/agent');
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
    return threadLine(thread, { unsent: view.capability.handout.ready().includes(one.id), delivery: view.capability.delivery.get()[one.id], sendable: true, queued: '不该看到', drafted: '' });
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

test('气泡开着、只留了话的照旧弹', async (t) => {
  const desk = await page(t, { listing: { workflows: [] } });
  desk.editor.store.getState().setActive(desk.one.id);
  await desk.editor.sendToAgent(desk.one.id);
  assert.deepEqual(desk.notices, [{ title: '已发给助手', description: '它下一轮会读到。' }]);
});

test('叫不动：它下一轮会读到', async (t) => {
  const desk = await page(t, { listing: { workflows: [] } });
  await desk.editor.sendToAgent(desk.one.id);
  assert.deepEqual(desk.notices, [{ title: '已发给助手', description: '它下一轮会读到。' }]);
  await shows(desk, '它下一轮会读到');
  assert.equal(desk.line().action, undefined);
});

test('没听到准话：没交出去，先记下了，点「再试一次」还是那一封', async (t) => {
  const desk = await page(t, { answers: (n) => (n <= 3 ? 'gone' : 'ok') });
  const { env, one, editor, notices } = desk;
  await editor.sendToAgent(one.id);
  assert.deepEqual(notices, [{ title: '没有交给助手', description: '没有回音，先记下了，可以再试一次。' }]);
  await shows(desk, '没交出去，先记下了');
  assert.equal(desk.line().action, 'retry');
  await editor.sendToAgent(one.id);
  await shows(desk, '交给它了');
  assert.equal(new Set(env.world.calls.map((each) => each.id)).size, 1);
});

test('归档了：说换一个，不叫；全部发给助手也是', async (t) => {
  const desk = await page(t, { sessions: archivedSessions('s1') });
  await desk.editor.sendToAgent(desk.one.id);
  await shows(desk, '这个会话归档了，换一个');
  assert.equal(desk.line().action, 'retry');
  await desk.editor.sendAllToAgent();
  assert.deepEqual(desk.notices, Array(2).fill({ title: '没有交给助手', description: '这个会话归档了，换一个。' }));
  assert.equal(desk.env.world.calls.length, 0);
});

test('全部发给助手：当场叫到了，说交给它了；页面等得比模块自己再叫两次久', async (t) => {
  const desk = await page(t);
  const other = await draft(desk.env, 'e4');
  desk.fresh();
  await waitFor(() => desk.view.capability.handout.ready().includes(other.id), '两条都可交');
  await desk.editor.sendAllToAgent();
  assert.deepEqual(desk.notices, [{ title: '交给它了' }]);
  assert.equal(desk.env.world.calls.length, 1);
  assert.ok(HAND_LIMIT_MS > AGAIN_MS.reduce((sum, ms) => sum + ms, 0) + 3 * 5500);
});

test('wakesIdle 照实：打开时问一次；问到之前、叫不动、问不出来都是 false；没有线程的请求照旧留话', async (t) => {
  for (const [listing, wakes] of [[undefined, true], [{ workflows: [] }, false], [new Error('查不了'), false]]) {
    const env = await startable(t, { listing });
    viaModule(t, env);
    const { agent } = createCapabilities({ id: env.id, session: 's1' });
    const heard = [];
    agent.onStatus((status) => heard.push(status));
    assert.equal((await agent.status()).wakesIdle, false);
    await waitFor(() => env.world.asked === 1, '问了');
    if (wakes) await waitFor(() => heard.length === 1, '告诉编辑器');
    assert.equal((await agent.status()).wakesIdle, wakes);
    assert.deepEqual(heard.map((one) => one.wakesIdle), wakes ? [true] : []);
    const result = await agent.send({ text: '排整齐' });
    assert.deepEqual(agentResultMessage(result, { name: '助手' }), { title: '已发给助手', description: '它下一轮会读到。' });
    assert.deepEqual([env.world.calls.length, env.mock.told.length], [0, 1]);
  }
});

test('调整面板那一句也照这一次的结果', () => {
  const asked = (agent) => wishOf([{ id: 't', status: 'open', wants: 'panel', messages: [], agent }], null);
  assert.deepEqual(asked({ status: 'delivered', how: 'start' }), { thread: 't', state: 'sent', started: true });
  assert.deepEqual(asked({ status: 'delivered', how: 'tell' }), { thread: 't', state: 'sent' });
});
