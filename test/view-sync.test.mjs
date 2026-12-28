// 批注的三份清单、版本列表和各样操作接在「跟上」上（plugin/view/host/capabilities/{comments,history}.mjs，module-api.md 第 9、10、12 节）：
// 挂住一次不会不再更新；操作到时限就放开，没听到准话说不确定，做没做成看清单。件自己的规矩见 keep-up.test.mjs。
import assert from 'node:assert/strict';
import test from 'node:test';
import { connectComments } from '../plugin/view/host/capabilities/comments.mjs';
import { connectFocus } from '../plugin/view/host/capabilities/focus.mjs';
import { connectHistory } from '../plugin/view/host/capabilities/history.mjs';
import { connectFile } from '../plugin/view/host/capabilities/index.mjs';
import { connectPage } from '../plugin/view/host/capabilities/page.mjs';
import { connectPageWrite } from '../plugin/view/host/capabilities/page-write.mjs';
import { connectText } from '../plugin/view/host/capabilities/text.mjs';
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
const DOUBT = { create: /不确定记下没有/, reply: /不确定记下没有/, send: /^它可能已经收到了/ };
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
  await assert.rejects(send(), { code: 'unavailable', message: /^它可能已经收到了/, noEcho: true });
  await waitFor(() => one.count('queue') === before + 2, '点的时候取一次，不确定了再取一次');
  one.all.handout = () => Response.json({ error: { code: 'unavailable', message: '没送到会话：会话已归档' } }, { status: 503 });
  await assert.rejects(send(), { message: '这个会话归档了，换一个。' });
  one.all.handout = () => Response.json({ error: { code: 'unavailable', message: '没送到会话：连不上' } }, { status: 503 });
  await assert.rejects(send(), { message: '没送到会话（连不上），可以再点一次。' });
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

/** 接上版本，每次请求由测试答：asked[i] = { path, body, answer(回答), signal }。 */
function versions(t, options) {
  const asked = [];
  t.mock.method(globalThis, 'fetch', (url, { body, signal } = {}) => new Promise((resolve, reject) => {
    signal?.addEventListener('abort', () => reject(signal.reason));
    asked.push({ path: url.replace(/^.*\/history/, ''), body: body && JSON.parse(body), signal, answer: (value) => resolve(Response.json(value)) });
  }));
  const view = connectHistory({ id: 'f', session: 's1', ...options });
  t.after(view.close);
  return { ...view, asked };
}
const listing = (current) => ({ current, versions: [{ version: current, actor: 'person', session: 's1', changes: [] }] });
const step = () => new Promise(setImmediate);

test('版本列表：两份各自同时只问一趟；恢复的依据只往上走，先问的后到、恢复以前问的都不往回拉；换了纪元不算数', async (t) => {
  const { capability, take, close, asked } = versions(t);
  const based = async (answer) => {
    const done = capability.restore(3);
    await step();
    const { body } = asked.at(-1);
    asked.at(-1).answer(answer);
    await done;
    return body.current;
  };
  take({ type: 'snapshot', epoch: 'a' });
  assert.equal(asked.length, 0, '没人要就不问');
  const [own, all] = [capability.list(), capability.list({ scope: 'all' })];
  asked[1].answer(listing(7));
  await all;
  asked[0].answer(listing(6));
  assert.equal((await own).current, 6);
  assert.equal(await based({ version: null, changed: [] }), 7);

  const before = capability.list();
  const again = capability.list();
  const first = asked.at(-1);
  assert.equal(asked.length, 4);
  assert.equal(await based({ version: 8, changed: [] }), 7);
  first.answer(listing(7));
  await step();
  assert.equal(await based({ version: null, changed: [] }), 8);
  asked.find((one) => one !== first && one.path === '' && one.body.scope === 'session' && asked.indexOf(one) > 3).answer(listing(9));
  assert.deepEqual([(await before).current, (await again).versions[0].current], [9, true], '路上又有人问：都等到后一趟');
  assert.equal(await based({ version: null, changed: [] }), 9);

  const crossing = capability.list();
  const old = asked.at(-1);
  take({ type: 'snapshot', epoch: 'b' });
  assert.deepEqual([old.signal.aborted, old === asked.at(-1)], [true, false]);
  await assert.rejects(capability.restore(3), { code: 'conflict', message: '请先刷新版本列表再恢复' });
  asked.at(-1).answer(listing(2));
  assert.equal((await crossing).current, 2);
  take({ type: 'snapshot', epoch: 'b' });
  assert.equal(await based({ version: null, changed: [] }), 2);

  const closing = capability.list();
  close();
  assert.equal(asked.at(-1).signal.aborted, true);
  await assert.rejects(closing, { code: 'unavailable' });
});

test('恢复的回执比路上那份列表先到：列表说的更新就照列表的；换了纪元才到的回执不算', async (t) => {
  const { capability, take, asked } = versions(t);
  const restore = async () => {
    const done = capability.restore(3);
    await step();
    return { done, sent: asked.at(-1).body.current, answer: asked.at(-1).answer };
  };
  take({ type: 'snapshot', epoch: 'a' });
  const listed = capability.list();
  asked.at(-1).answer(listing(10));
  await listed;
  const first = await restore();
  const crossing = capability.list();
  const list = asked.at(-1);
  first.answer({ version: 11, changed: [] });
  await first.done;
  list.answer(listing(12)); // 恢复以后别处又改了一版
  await crossing;
  const second = await restore();
  assert.deepEqual([first.sent, second.sent], [10, 12]);

  take({ type: 'snapshot', epoch: 'b' });
  second.answer({ version: 13, changed: [] });
  await second.done;
  await assert.rejects(capability.restore(3), { code: 'conflict', message: '请先刷新版本列表再恢复' });
});

test('版本列表、取一版、比较：没有回答都到时限放开，再要一次照样去取；没人等着不自己再问', async (t) => {
  const { capability, asked } = versions(t, { limit: LIMIT, readLimit: LIMIT });
  const each = [() => capability.list(), () => capability.versionsAfter(0), () => capability.read(3, 'db/d'), () => capability.diff(3, 'db/d')];
  await Promise.all(each.map((ask) => assert.rejects(ask(), { name: 'ArtifactError', code: 'unavailable' })));
  assert.equal(asked.length, 4);
  await sleep(300); // 头一次再试是 250 毫秒
  assert.equal(asked.length, 4);
  const later = capability.read(3, 'db/d');
  asked.at(-1).answer({ documents: { d: 1 }, hashes: {} });
  assert.equal(await later, '1');
});

test('取过的旧版本留着用；换了纪元就清掉，路上那一份也不算，重取', async (t) => {
  const { capability, take, asked } = versions(t);
  const answer = (text) => asked.at(-1).answer({ documents: { d: text }, hashes: {} });
  const read = () => capability.read(3, 'db/d').then(JSON.parse);
  take({ type: 'snapshot', epoch: 'a' });
  const first = read();
  answer('一');
  await first;
  take({ type: 'snapshot', epoch: 'a' }); // 又取了一份快照，没换纪元
  assert.deepEqual([await read(), asked.length], ['一', 1]);
  take({ type: 'snapshot', epoch: 'b' });
  const crossing = read();
  take({ type: 'snapshot', epoch: 'c' });
  answer('二');
  await step();
  assert.equal(asked.length, 3);
  answer('三');
  assert.deepEqual([await crossing, await read(), asked.length], ['三', '三', 3]);
});

test('整份文件接起来：外壳和格式自己的几项听到的都是筛过的——早到的回执等快照、只交一次，过期的只说有结果了', async (t) => {
  let epoch = 'a';
  const streams = [];
  const answers = [];
  t.mock.method(globalThis, 'fetch', async (url) => {
    if (url.endsWith('/snapshot')) return Response.json({ epoch, seq: 0, version: 1, documents: [], saved: true, problem: null });
    if (url.includes('/events')) return new Response(new ReadableStream({ start: (stream) => streams.push(stream) }));
    if (url.endsWith('/write') && answers.length > 0) return answers.shift();
    if (url.endsWith('/write')) return Response.json({ epoch, seq: 1, version: 2, documents: {}, hashes: {} });
    return Response.json({ rev: 0, threads: [], queue: [], items: [], proposals: [], point: null });
  });
  const halt = new AbortController();
  t.after(() => halt.abort());
  const heard = { shell: [], own: [] };
  const note = (list) => (event) => ['snapshot', 'write-end', 'write-failed', 'change'].includes(event.type) && list.push([event.type, (event.receipt ?? event).epoch, event.turned ?? event.old ?? false]);
  let text;
  const file = await connectFile({
    id: 'f', session: 's1', signal: halt.signal, report: note(heard.shell),
    connect({ link, reportAs }) {
      text = { link, report: reportAs('text') };
      return { other: { take: (event) => link.take(event).forEach(note(heard.own)) } };
    },
  });
  const both = (expected) => {
    assert.deepEqual(heard, { shell: expected, own: expected });
    heard.shell.length = heard.own.length = 0;
  };
  both([['snapshot', 'a', true]]);
  await waitFor(() => streams.length === 1);
  // 上一个纪元发出去的一批，换过去以后才被拒。
  const refused = Promise.withResolvers();
  answers.push(refused.promise);
  const failing = assert.rejects(file.db.capability.write([{ op: 'delete', path: 'y' }]));
  await waitFor(() => answers.length === 0);
  const send = (event) => streams.at(-1).enqueue(new TextEncoder().encode(`${JSON.stringify(event)}\n`));
  epoch = 'b'; // 模块重启了，页面还不知道
  text.report({ type: 'write-end', left: text.link.era, receipt: { epoch: 'b', seq: 1 } });
  send({ type: 'change', epoch: 'a', seq: 1, changes: {}, hashes: {} });
  await waitFor(() => heard.shell.length > 0);
  both([['change', 'a', false]]);
  send({ type: 'reset', epoch: 'b', seq: 0 });
  await waitFor(() => heard.shell.length > 1);
  both([['snapshot', 'b', true], ['write-end', 'b', false]]);
  refused.resolve(Response.json({ error: { code: 'conflict', message: '对不上' } }, { status: 409 }));
  await failing;
  both([['write-failed', undefined, true]]);
  text.report({ type: 'write-end', receipt: { epoch: 'a', seq: 9 } });
  both([['write-end', 'a', true]]);
});

const PATH = 'text/body';
const wrote = (epoch, text) => ({ type: 'change', epoch, seq: 1, actor: 'agent', changes: { [PATH]: { text } }, hashes: { [PATH]: text } });
const whole = (epoch, text) => ({ type: 'snapshot', epoch, seq: 0, version: 1, saved: true, problem: null, documents: [{ path: PATH, sha256: text, data: { text } }] });

test('离开过的纪元晚到的事件，哪一项都不听', async (t) => {
  const asked = [];
  t.mock.method(globalThis, 'fetch', async (url) => {
    asked.push(url.split('/').at(-1).split('?')[0]);
    return Response.json({ rev: 0, threads: [], queue: [], point: null, documents: [] });
  });
  const signal = new AbortController();
  t.after(() => signal.abort());
  const link = createLink();
  const common = { id: 'f', session: 's1', link, path: PATH, report() {}, signal: signal.signal };
  const written = [];
  const parts = {
    comments: connectComments(common),
    history: connectHistory(common),
    focus: connectFocus({ ...common, view: 'v-1', page: undefined, coda: undefined }),
    text: connectText(common),
    page: connectPage({ ...common, frames: {} }),
    writer: connectPageWrite({ ...common, request: async (_route, body) => (written.push(body.writes[0].ifMatch), { epoch: 'b', seq: 2, documents: {} }) }),
  };
  t.after(() => Object.values(parts).forEach((part) => part.close?.()));
  const give = (event) => Object.values(parts).forEach((part) => part.take(event));
  give(whole('a', '一'));
  give(whole('b', '二'));
  await sleep(300); // 版本面板停手 250 毫秒后通知
  asked.length = 0;
  let told = 0;
  parts.history.capability.onChange(() => (told += 1));
  give(wrote('a', '旧'));
  for (const type of ['comments', 'queue', 'deliveries', 'focus']) give({ type, epoch: 'a', seq: 9 });
  await sleep(300);
  assert.deepEqual([asked, told, parts.text.capability.current(), parts.page.capability.file().text], [[], 0, '二', '二']);
  await parts.writer.rewrite((now) => `${now}！`);
  assert.deepEqual(written, ['二']);
  give(wrote('b', '新'));
  give({ type: 'comments', epoch: 'b', seq: 9 });
  assert.deepEqual([asked.length > 0, parts.text.capability.current(), parts.page.capability.file().text], [true, '新', '新'], '现在的照听');
});

test('文字、网页的写报结果时带着出发时的纪元', async (t) => {
  const answers = [];
  const answer = () => new Promise((resolve, reject) => answers.push({ resolve, reject }));
  t.mock.method(globalThis, 'fetch', () => answer());
  const link = createLink();
  const reports = [];
  const common = { id: 'f', session: 's1', link, path: PATH, report: (event) => event.type.startsWith('write-') && reports.push([event.type, event.left?.aborted]) };
  const text = connectText(common);
  const writer = connectPageWrite({ ...common, request: answer });
  for (const part of [text, writer]) part.take(whole('a', '一'));
  const editor = { value: '一', text: () => editor.value, composing: () => false, apply() {}, step() {}, replace() {} };
  const binding = text.capability.attach(editor);
  editor.value = '一二';
  binding.edited();
  binding.flush();
  const rewriting = writer.rewrite((now) => `${now}三`);
  await waitFor(() => answers.length === 2);
  link.take(whole('b', '一'));
  const refusal = { error: { code: 'invalid', message: '不行' } };
  answers[0].resolve(Response.json(refusal, { status: 400 }));
  answers[1].reject(Object.assign(new Error('不行'), refusal.error));
  await assert.rejects(rewriting);
  await waitFor(() => reports.length === 4);
  assert.deepEqual(reports, [['write-start', undefined], ['write-start', undefined], ['write-failed', true], ['write-failed', true]]);
  binding.detach();
  text.close();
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
