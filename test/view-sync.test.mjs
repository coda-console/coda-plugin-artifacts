// 批注的三份清单和各样操作接在「跟上」上（plugin/view/host/capabilities/comments.mjs，module-api.md 第 9、10 节）：
// 挂住一次不会不再更新；操作到时限就放开，没听到准话说不确定，做没做成看清单。件自己的规矩见 keep-up.test.mjs。
import assert from 'node:assert/strict';
import test from 'node:test';
import { connectComments } from '../plugin/view/host/capabilities/comments.mjs';
import { connectHistory } from '../plugin/view/host/capabilities/history.mjs';
import { createLink } from '../plugin/view/host/link.mjs';
import { sleep, waitFor } from './support/mock-coda.mjs';

const LIMIT = 30;
const said = (text) => ({ id: 't1', status: 'open', messages: [{ id: 'm1', author: { kind: 'person' }, text }] });

/** 一页批注，每条路由答什么由测试定：answers[路由最后一段] 是 (body, 第几次) => 回答、'hang'、'cut' 或 Response。 */
function page(t, answers = {}) {
  const calls = [];
  const all = {
    comments: () => ({ rev: 1, threads: [said('一')] }),
    queue: () => ({ rev: 1, queue: [], threads: { t1: { state: 'draft' } } }),
    deliveries: () => ({ threads: {}, ask: null }),
    ...answers,
  };
  t.mock.method(globalThis, 'fetch', async (url, { body, signal } = {}) => {
    const name = url.split('/').at(-1);
    calls.push(name);
    const answer = all[name]?.(body && JSON.parse(body), calls.filter((one) => one === name).length);
    if (answer === 'hang') return new Promise((_, reject) => signal?.addEventListener('abort', () => reject(signal.reason)));
    if (answer === 'cut') throw new TypeError('Failed to fetch');
    return answer instanceof Response ? answer : Response.json(answer);
  });
  const view = connectComments({ id: 'f', session: 's1', limit: LIMIT });
  t.after(view.close);
  view.take({ type: 'snapshot', epoch: 'a' });
  return { ...view, all, count: (name) => calls.filter((one) => one === name).length };
}

test('批注清单挂住一次：到时限自己再取；换了纪元，上一个纪元的回答不收；和上次一样的不再交给编辑器', async (t) => {
  let now = '一';
  const one = page(t, { comments: (_body, n) => (n === 1 ? 'hang' : { rev: 1, threads: [said(now)] }) });
  const shown = [];
  one.capability.onChange((threads) => shown.push(threads[0].messages[0].text));
  await waitFor(() => shown.length === 1);
  assert.equal((await one.capability.list())[0].messages[0].text, '一');
  one.take({ type: 'comments', rev: 2 });
  await waitFor(() => one.count('comments') === 3);
  await one.capability.list();
  assert.deepEqual(shown, ['一']);
  let late;
  one.all.comments = () => new Promise((resolve) => (late = () => resolve({ rev: 9, threads: [said('旧')] })));
  one.take({ type: 'comments', rev: 3 });
  one.all.comments = () => ({ rev: 1, threads: [said(now)] });
  now = '二';
  one.take({ type: 'snapshot', epoch: 'b' });
  late();
  await waitFor(() => shown.length === 2);
  await sleep(10);
  assert.deepEqual(shown, ['一', '二']);
  // 过期时 list 不交旧的。
  one.all.comments = (_body, n) => (n === 6 ? 'cut' : { rev: 1, threads: [said('三')] });
  one.take({ type: 'comments', rev: 4 });
  await sleep(5);
  assert.equal((await one.capability.list())[0].messages[0].text, '三');
});

test('在哪一站、送达结果挂住一次：到时限自己再取；取不到时外壳听得到，取到了又听得到', async (t) => {
  const row = { thread: 't1', to: 's1', kind: 'comment', result: 'not_told', at: '2026-01-01T00:00:00.000Z' };
  const one = page(t, {
    queue: (_body, n) => (n === 1 ? 'hang' : { threads: { t1: { state: 'draft' } } }),
    deliveries: (_body, n) => (n === 1 ? 'hang' : { threads: { t1: row }, ask: null }),
  });
  const heard = [];
  one.watchDeliveries((answer) => heard.push(answer && Object.keys(answer.threads)));
  await waitFor(() => one.capability.handout.ready().length === 1);
  await waitFor(() => heard.length === 2);
  assert.deepEqual(heard, [null, ['t1']]);
  assert.equal(one.capability.delivery.get().t1.ok, false);
  const later = [];
  one.watchDeliveries((answer) => later.push(answer && Object.keys(answer.threads)));
  assert.deepEqual(later, [['t1']], '后来才听的，当场告诉现在的');
  one.all.queue = () => ({ threads: { t1: { state: 'delivered' } } });
  one.take({ type: 'queue', rev: 2 });
  await waitFor(() => one.capability.handout.ready().length === 0);
  one.all.deliveries = () => ({ threads: {}, ask: null });
  one.take({ type: 'deliveries', rev: 2 });
  await waitFor(() => heard.length === 3);
  assert.deepEqual(heard.at(-1), []);
});

const ACTS = {
  create: (one) => one.create({ anchor: '', label: 'x', text: '话' }),
  reply: (one) => one.reply('t1', '话'),
  edit: (one) => one.edit('t1', 'm1', '话'),
  react: (one) => one.react('t1', 'm1', '👍', true),
  resolve: (one) => one.setResolved('t1', true),
  move: (one) => one.move('t1', 'a', {}),
  remove: (one) => one.remove('t1'),
  send: (one) => one.sendToAgent('t1'),
};
const DOUBT = { create: /不确定记下没有/, reply: /不确定记下没有/, send: /不确定送到没有/ };
for (const [name, go] of Object.entries(ACTS)) {
  test(`${name}：没有回答就到时限放开，说不确定，清单重取一遍；模块说了不行的照原话`, async (t) => {
    const one = page(t, { [name]: () => 'hang' });
    await one.capability.list();
    await waitFor(() => one.capability.handout.ready().length === 1);
    const [comments, queue] = [one.count('comments'), one.count('queue')];
    await assert.rejects(go(one.capability), { code: 'unavailable', message: DOUBT[name] ?? /不确定做成没有/ });
    await waitFor(() => one.count('comments') === comments + 1 && one.count('queue') === queue + 1);
    one.all[name] = () => Response.json({ error: { code: 'conflict', message: '有人先改了' } }, { status: 409 });
    await assert.rejects(go(one.capability), { code: 'conflict', message: '有人先改了' });
    await sleep(10);
    assert.equal(one.count('comments'), comments + 1, '听到了准话，不必再看');
    assert.equal(one.count(name), 2, '不自动再交');
  });
}

test('全部发给助手：放进去时没有回答是没送，交出时没有回答是不确定；都到时限放开、清单重取；取不到最新的就不交', async (t) => {
  const one = page(t, { add: () => 'hang', handout: () => 'hang' });
  const send = () => one.capability.handout.send();
  await assert.rejects(send(), { message: /^没送到会话/ });
  assert.equal(one.count('handout'), 0);
  one.all.add = () => ({ rev: 2, queue: [] });
  const before = one.count('queue');
  await assert.rejects(send(), { code: 'unavailable', message: /不确定送到没有/ });
  await waitFor(() => one.count('queue') === before + 2, '点的时候取一次，不确定了再取一次');
  one.all.handout = () => Response.json({ error: { code: 'unavailable', message: '没送到会话：会话已归档' } }, { status: 503 });
  await assert.rejects(send(), { message: '没送到会话（会话已归档），可以再点一次。' });
  one.all.queue = () => 'hang';
  const handed = one.count('handout');
  await assert.rejects(send(), { message: /^没送到会话/ });
  assert.equal(one.count('handout'), handed);
  // 点的那一刻取的是最新的：别处刚交出去的不再交。
  one.all.queue = () => ({ threads: { t1: { state: 'delivered' } } });
  assert.equal((await send()).sent, 0);
});

test('交出去的结束了没有：挂住、断了接着问，问到为止；关掉了回答 null', async (t) => {
  const one = page(t, { outcomes: (_body, n) => ['hang', 'cut'][n - 1] ?? { items: [{ item: 't1#1', thread: 't1', end: 'failed' }, { item: 't1#2', thread: 't1', end: null }] } });
  await one.capability.list();
  assert.deepEqual(await one.capability.itemOutcomes(['t1#1', 't1#2']), { open: 1, failed: 1 });
  assert.equal(one.count('outcomes'), 3);
  one.all.outcomes = () => 'hang';
  const asked = one.capability.itemOutcomes(['t1#1']);
  one.close();
  assert.equal(await asked, null);
  assert.equal(await one.capability.itemOutcomes(['t1#1']), null);
  assert.equal(one.count('outcomes'), 4);
});

test('恢复版本：没有回答就到时限放开，说不确定，叫面板重新列出', async (t) => {
  t.mock.method(globalThis, 'fetch', (_url, { signal }) => new Promise((_, reject) => signal.addEventListener('abort', () => reject(signal.reason))));
  const { capability, close } = connectHistory({ id: 'f', session: 's1', limit: LIMIT });
  t.after(close);
  let told = 0;
  capability.onChange(() => (told += 1));
  await assert.rejects(capability.restore(2, undefined, 3), { code: 'unavailable', message: /不确定恢复了没有/ });
  assert.equal(told, 1);
});

test('关掉以后什么都不再取，也不再说', async (t) => {
  const link = createLink();
  t.mock.method(globalThis, 'fetch', async () => { throw new TypeError('Failed to fetch'); });
  const view = connectComments({ id: 'f', session: 's1', link, limit: LIMIT });
  const heard = [];
  view.watchDeliveries((answer) => heard.push(answer));
  link.take({ type: 'snapshot', epoch: 'a' });
  await waitFor(() => heard.length === 1);
  const asked = globalThis.fetch.mock.callCount();
  view.close();
  view.take({ type: 'snapshot', epoch: 'b' });
  view.refreshDeliveries();
  await sleep(400); // 头一次再试是 250 毫秒
  assert.deepEqual([globalThis.fetch.mock.callCount(), heard], [asked, [null]]);
});
