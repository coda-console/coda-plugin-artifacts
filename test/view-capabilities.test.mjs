// 视图的 comments 能力（capabilities/comments.mjs）接真实的批注：创建存进模块、别处的改动经事件流交给 onChange、发给 agent。
// 视图的 history 能力（capabilities/history.mjs）接真实的版本：按会话列出、切到全部、读一版、diff、恢复。
// 视图和模块怎么接见 support/view-db.mjs。
import assert from 'node:assert/strict';
import test from 'node:test';
import { pageKey } from '../plugin/lib/oa/board-core.mjs';
import { connectComments } from '../plugin/view/host/capabilities/comments.mjs';
import { createCapabilities, resendAsk } from '../plugin/view/host/capabilities/index.mjs';
import { connectHistory } from '../plugin/view/host/capabilities/history.mjs';
import { deliveryRows } from '../plugin/view/host/delivery-state.mjs';
import { call } from '../plugin/view/host/service.mjs';
import { waitFor } from './support/mock-coda.mjs';
import { start, textOf } from './support/view-db.mjs';

test('批注和 Ask 发给外壳选定的会话（target），发的这一页也靠事件流的 deliveries 事件知道结果；label 是线程的标签', async (t) => {
  const { db, id, mock, takers, workspace } = await start(t);
  mock.threads.s2 = { path: workspace, state: 'ready', project: { id: 'project-1', name: '示例项目' } };
  let target = 's2';
  const view = connectComments({ id, session: 's1', target: () => target });
  t.after(view.close);
  takers.add(view.take);
  const notices = [];
  takers.add((event) => event.type === 'deliveries' && notices.push(event.rev));
  const sent = () => notices.length;
  const created = await view.capability.create({ anchor: '', label: '整块白板', text: '看看' });
  await view.capability.list();
  assert.equal(view.label(created.id), '整块白板');
  assert.equal(view.label('t-nothere'), null);
  assert.deepEqual(view.agents(), []);
  await view.capability.sendToAgent(created.id);
  await waitFor(() => sent() === 1, '批注的 deliveries 事件');
  await waitFor(() => view.agents().length === 1, '列出带 agent 状态的线程');
  assert.deepEqual(view.agents(), [{ thread: created.id, status: 'delivered' }]);
  assert.equal(mock.told.at(-1).session, 's2');
  const { agent } = createCapabilities({ db: db.capability, comments: view.capability, id, session: 's1', target: () => target });
  assert.deepEqual(await agent.send({ text: '排整齐' }), { status: 'delivered' });
  await waitFor(() => sent() === 2, 'Ask 的 deliveries 事件');
  assert.equal(mock.told.at(-1).session, 's2');
});

test('Ask 的重发按那一行的投递编号走模块：重开视图后发的是那一条；另一页后来失败的 Ask，本页列出后重发的是显示的那条，不是本页较早的', async (t) => {
  const { db, id, mock } = await start(t);
  const failing = (session) => { mock.threads[session] = new Error('查不到工作目录'); };
  const rows = async () => deliveryRows(await call(`files/files/${id}/deliveries`));
  // 本页：Ask「先排整齐」没送到。
  failing('gone');
  const pageA = createCapabilities({ db: db.capability, comments: null, id, session: 's1', target: () => 'gone' });
  assert.equal((await pageA.agent.send({ text: '先排整齐' })).status, 'failed');
  // 重开视图：新的一页只从模块取送达状态，那一行能重发，重发的就是「先排整齐」。
  const [first] = await rows();
  assert.deepEqual([first.label, first.ok, first.retry], ['向助手提问', false, true]);
  const told = mock.told.length;
  await resendAsk({ id, session: 's1', to: 's1', delivery: first.delivery });
  assert.equal(mock.told.length, told + 1);
  assert.match(mock.told.at(-1).text, /先排整齐/);
  // 另一页后来的 Ask「再改颜色」也没送到：本页列出的是它，重发发出的也是它。
  const pageB = createCapabilities({ db: db.capability, comments: null, id, session: 's9', target: () => 'gone' });
  assert.equal((await pageB.agent.send({ text: '再改颜色' })).status, 'failed');
  const [latest] = await rows();
  assert.deepEqual([latest.ok, latest.retry], [false, true]);
  assert.notEqual(latest.delivery, first.delivery);
  await resendAsk({ id, session: 's1', to: 's1', delivery: latest.delivery });
  assert.match(mock.told.at(-1).text, /再改颜色/);
  assert.doesNotMatch(mock.told.at(-1).text, /先排整齐/);
  // 按编号认：较早那一行的编号仍然发「先排整齐」。
  await resendAsk({ id, session: 's1', to: 's1', delivery: first.delivery });
  assert.match(mock.told.at(-1).text, /先排整齐/);
  // 没存请求原文的老记录、不存在的编号：模块重发不了。
  await assert.rejects(resendAsk({ id, session: 's1', to: 's1', delivery: 'd-000000000000' }), { code: 'not_found' });
});

test('批注能力接模块：创建存进模块；agent 回复经事件流交给 onChange；发给 agent 走 tell 到这一页的会话；错误码照契约', async (t) => {
  const { comments, id, takers, mock } = await start(t);
  const view = connectComments({ id, session: 's1' });
  t.after(view.close);
  takers.add(view.take);
  const heard = [];
  view.capability.onChange((threads) => heard.push(threads));
  assert.deepEqual(await view.capability.list(), []);
  const created = await view.capability.create({ anchor: '#wb-e3 > wx50005000:nth-of-type(1)', label: 'Shape "文件"', location: { ids: ['e3'] }, text: '改成红色' });
  assert.deepEqual((await comments.list(id)).threads.map((thread) => thread.messages[0].text), ['改成红色']);
  await comments.agentReply(id, created.id, '改好了');
  await waitFor(() => heard.at(-1)?.[0]?.agent?.status === 'replied', 'agent 的回复');
  assert.deepEqual(heard.at(-1)[0].messages.map((message) => [message.author.kind, message.text]), [['person', '改成红色'], ['agent', '改好了']]);
  const sent = await view.capability.sendToAgent(created.id);
  assert.deepEqual(sent.agent, { status: 'delivered' });
  assert.equal(mock.told.at(-1).session, 's1');
  const missing = await view.capability.reply('t-nothere', '有').then(() => null, (error) => error);
  assert.deepEqual([missing?.name, missing?.code], ['ArtifactError', 'not_found']);
  await view.capability.remove(created.id);
  await waitFor(() => heard.at(-1)?.length === 0, '删掉的线程');
});

test('批注刷新失败后补上：记住还没读到的版本，失败了过一会儿再取，视图最终显示新批注；过期时 list 也重新列出', async (t) => {
  const { comments, id, takers, net } = await start(t);
  const view = connectComments({ id, session: 's1' });
  t.after(view.close);
  takers.add(view.take);
  const heard = [];
  view.capability.onChange((threads) => heard.push(threads));
  assert.deepEqual(await view.capability.list(), []);
  // 有了新批注，视图第一次去取时失败；之后没有新的事件，全靠重试补上。
  net.failComments = 1;
  const created = await comments.create(id, { anchor: '#wb-e3', label: 'Shape', location: { ids: ['e3'] }, text: '新批注' });
  await waitFor(() => heard.at(-1)?.[0]?.id === created.id, '重试后显示新批注');
  assert.equal(net.failComments, 0);
  // 已知过期时（又来了新版本，正在补的取失败了），list 不交旧的，先重新列出。
  net.failComments = 1;
  const second = await comments.create(id, { anchor: '', label: 'Whole board', text: '第二条' });
  await waitFor(() => net.failComments === 0, '第一次去取失败');
  assert.deepEqual((await view.capability.list()).map((thread) => thread.id), [created.id, second.id]);
});

test('重连时路上还有一次早先的列出：它的回答不算最新，补问的那次没成也接着再问，不留着旧的；模块重启过、版本号退回去了也以它为准', async (t) => {
  const asked = [];
  const real = globalThis.fetch;
  globalThis.fetch = (input) => {
    if (!String(input).endsWith('/comments')) return Promise.resolve(Response.json({ threads: {} }));
    return new Promise((resolve, reject) => asked.push({ answer: (rev) => resolve(Response.json({ rev, threads: [{ id: `第 ${rev} 版`, messages: [] }] })), lose: () => reject(new TypeError('Failed to fetch')) }));
  };
  const view = connectComments({ id: 'f1', session: 's1' });
  t.after(() => {
    view.close();
    globalThis.fetch = real;
  });
  const shown = []; // 交给编辑器的每一份
  view.capability.onChange((threads) => shown.push(threads[0].id));
  const latest = (id, what) => waitFor(() => shown.at(-1) === id, what);
  view.take({ type: 'snapshot', epoch: '甲' }); // 打开时那一份
  // 问出去以后断过：这中间到了第 2 版，没有事件说起。
  view.take({ type: 'snapshot', epoch: '甲' });
  asked[0].answer(1);
  await waitFor(() => asked.length === 2, '补问一次');
  assert.deepEqual(shown, ['第 1 版']);
  asked[1].lose();
  await waitFor(() => asked.length === 3, '没成，接着再问');
  asked[2].answer(2);
  await latest('第 2 版', '列出最新的');
  // 又断过，模块没重启：答的还是第 2 版，不再交一遍（刚写下、还没列出来的一条不会被它盖掉）。
  view.take({ type: 'snapshot', epoch: '甲' });
  await waitFor(() => asked.length === 4, '重连后再问');
  asked[3].answer(2);
  view.take({ type: 'comments', rev: 3 });
  await waitFor(() => asked.length === 5, '有新的');
  asked[4].answer(3);
  await latest('第 3 版', '接着往前');
  // 模块重启过，推过却没写进盘的没了：号比手里的小，也以它现在回答的为准，之后接着往前。
  view.take({ type: 'snapshot', epoch: '乙' });
  await waitFor(() => asked.length === 6, '重启后再问');
  asked[5].answer(1);
  await latest('第 1 版', '照模块现在的');
  view.take({ type: 'comments', rev: 2 });
  await waitFor(() => asked.length === 7, '又变了');
  asked[6].answer(2);
  await latest('第 2 版', '接着往前');
  assert.deepEqual(shown, ['第 1 版', '第 2 版', '第 3 版', '第 1 版', '第 2 版']);
  // 重启前问出去的那次，重启以后才答：不算，也不抬高要比的号，新的（号更小）照样收。
  view.take({ type: 'comments', rev: 9 });
  await waitFor(() => asked.length === 8, '还没重启时问的');
  view.take({ type: 'snapshot', epoch: '丙' });
  asked[7].answer(9);
  await waitFor(() => asked.length === 9, '重启后再问');
  asked[8].answer(1);
  await latest('第 1 版', '照重启以后答的');
  assert.deepEqual(shown.slice(5), ['第 1 版']);
});

test('history 能力：默认只列这一页会话的版本（OA 的形状），切到全部；读一版、diff、恢复都经模块，改动后通知重新列出', async (t) => {
  const { db, id, buffer, takers } = await start(t);
  const view = connectHistory({ id, session: 's1' });
  t.after(() => view.close());
  takers.add(view.take);
  let notified = 0;
  view.capability.onChange(() => (notified += 1));
  await db.capability.write([{ op: 'update', path: 'elements/e3', patch: { text: '这一页改的' } }]);
  await buffer.write(id, [{ op: 'update', path: 'elements/e4', patch: { text: '别的会话' } }], { actor: 'person', session: 's2' });
  await buffer.write(id, [{ op: 'delete', path: 'elements/e8' }], { actor: 'agent', session: 's1' });
  await waitFor(() => notified > 0, '改动后通知面板');
  const mine = await view.capability.list();
  assert.deepEqual(mine.versions.map((v) => [v.n, v.author, v.files, v.current]), [
    // 删 e8 时连着它的箭头 e9 一并删掉、order 一并规整（格式适配器的 normalize），都在这一版里。
    [4, { kind: 'agent', id: 'agent:s1', name: '助手' }, [{ path: 'db/board/meta', op: 'edited' }, { path: 'db/elements/e8', op: 'deleted' }, { path: 'db/elements/e9', op: 'deleted' }], true],
    [2, { kind: 'person', id: 'owner', name: '我' }, [{ path: 'db/elements/e3', op: 'edited' }], undefined],
  ]);
  assert.deepEqual([mine.notices, mine.canRestore], [[], true]);
  assert.equal(view.scope(), 'session');
  view.setScope('all');
  const all = await view.capability.list();
  assert.deepEqual(all.versions.map((v) => [v.n, v.author.kind, v.author.name]), [[4, 'agent', '助手'], [3, 'person', '我（别的会话）'], [2, 'person', '我'], [1, 'agent', '外部改动']]);
  // 读一版：files 列出 db/ 路径，read 是文档的 JSON；同一版只取一次。
  const files = await view.capability.files(2);
  assert.ok(files['db/board/meta'] && files['db/elements/e8'].sha256.length === 64);
  assert.equal(JSON.parse(await view.capability.read(2, 'db/elements/e3')).text, '这一页改的');
  assert.equal(JSON.parse(await view.capability.read(1, 'db/elements/e3')).text, '文件');
  await assert.rejects(view.capability.read(4, 'db/elements/e8'), { code: 'not_found' });
  const diff = await view.capability.diff(4, 'db/elements/e8');
  assert.deepEqual([diff.path, diff.n, diff.op, JSON.parse(diff.before).text, diff.after], ['db/elements/e8', 4, 'deleted', '批注送进会话', null]);
  // 恢复：记为 person 和这一页的会话，是新的一个版本；可以只恢复部分路径。
  const restored = await view.capability.restore(1, ['db/elements/e8']);
  assert.deepEqual(restored, { version: 5, changed: ['db/elements/e8'] });
  assert.equal((await db.capability.get('elements/e8')).text, '批注送进会话');
  const latest = (await view.capability.list()).versions[0];
  assert.deepEqual([latest.n, latest.restoredFrom, latest.author.id, latest.current], [5, 1, 'owner', true]);
  await assert.rejects(view.capability.restore(99), { code: 'not_found' });
});

test('history 能力上的 scope、setScope（编辑器版本面板的「本会话 / 全部」）；编辑器的「恢复选中元素」是带 db/elements/<id> 的局部恢复，记上 restoredFrom', async (t) => {
  const { db, id, buffer, takers } = await start(t);
  const view = connectHistory({ id, session: 's1' });
  t.after(() => view.close());
  takers.add(view.take);
  let notified = 0;
  view.capability.onChange(() => (notified += 1));
  // 编辑器拿到的是 capability：scope、setScope 在它上面，切换后通知面板重新列出。
  assert.equal(view.capability.scope(), 'session');
  await buffer.write(id, [{ op: 'update', path: 'elements/e4', patch: { text: '别的会话' } }], { actor: 'person', session: 's2' });
  const before = notified;
  view.capability.setScope('all');
  assert.equal(view.capability.scope(), 'all');
  assert.equal(view.scope(), 'all');
  assert.ok(notified > before, '切换后通知');
  assert.ok((await view.capability.list()).versions.some((v) => v.author.name === '我（别的会话）'));
  view.capability.setScope('session');
  assert.ok(!(await view.capability.list()).versions.some((v) => v.author.name === '我（别的会话）'));
  assert.throws(() => view.capability.setScope('mine'), { code: 'invalid' });
  // 这一页删掉 e3、改了 e5，再「恢复选中元素」e3：只写 e3，e5 保持，版本记为这一页的会话、restoredFrom 是那一版。
  const { versions } = await view.capability.list();
  const from = versions.at(-1)?.n ?? 1;
  await db.capability.write([{ op: 'delete', path: 'elements/e3' }, { op: 'update', path: 'elements/e5', patch: { text: '这一页改的' } }]);
  // 列表打开后又有写入，整板和局部恢复都不能覆盖它，刷新后才能恢复。
  for (const paths of [undefined, ['db/elements/e3']]) {
    await assert.rejects(view.capability.restore(from, paths), { code: 'conflict', message: /版本 2 之后又变过，现在是版本 3，没有恢复/ });
    assert.equal(await db.capability.get('elements/e3'), null);
    assert.equal(await textOf(db, 'elements/e5'), '这一页改的');
  }
  await view.capability.list();
  const restored = await view.capability.restore(from, ['db/elements/e3']);
  assert.deepEqual(restored.changed, ['db/elements/e3']);
  assert.ok(await db.capability.get('elements/e3'), 'e3 回来了');
  assert.equal(await textOf(db, 'elements/e5'), '这一页改的');
  const latest = (await view.capability.list()).versions[0];
  // order 随 e3 回来一并规整，同在这一版里。
  assert.deepEqual([latest.restoredFrom, latest.author.id, latest.current, latest.files], [from, 'owner', true, [{ path: 'db/board/meta', op: 'edited' }, { path: 'db/elements/e3', op: 'added' }]]);
});

test('history 同一预览连续恢复两批元素，中间不重新列版本', async (t) => {
  const { db, id } = await start(t);
  const { capability: history } = connectHistory({ id, session: 's1' });
  await db.capability.write([
    { op: 'update', path: 'elements/e3', patch: { text: '第一批' } },
    { op: 'update', path: 'elements/e8', patch: { text: '第二批' } },
  ]);
  await history.list();
  assert.deepEqual(await history.restore(1, ['db/elements/e3']), { version: 3, changed: ['db/elements/e3'] });
  assert.deepEqual(await history.restore(1, ['db/elements/e8']), { version: 4, changed: ['db/elements/e8'] });
  assert.equal(await textOf(db, 'elements/e3'), '文件');
  assert.equal(await textOf(db, 'elements/e8'), '批注送进会话');
});

test('history 无变化的恢复保留 current，别的会话推进版本后恢复报冲突并通知面板刷新', async (t) => {
  const { db, id, buffer } = await start(t);
  const { capability: history } = connectHistory({ id, session: 's1' });
  const notices = [];
  history.onChange((event) => notices.push(event));
  await history.list();
  assert.deepEqual(await history.restore(1, ['db/elements/e3']), { version: null, changed: [] });
  await buffer.write(id, [{ op: 'update', path: 'elements/e3', patch: { text: '别的会话' } }], { actor: 'agent', session: 's2' });
  await assert.rejects(history.restore(1, ['db/elements/e3']), { code: 'conflict', message: /版本 1 之后又变过，现在是版本 2/ });
  assert.deepEqual(notices, [{ n: null }]);
  assert.equal(await textOf(db, 'elements/e3'), '别的会话');
});

test('agent 能力：可用、不唤醒；Ask Agent 的请求经模块 tell 到这一页的会话', async (t) => {
  const { db, id, mock } = await start(t);
  const { agent } = createCapabilities({ db: db.capability, comments: null, id, session: 's1' });
  assert.deepEqual(await agent.status(), { available: true, busy: false, name: '助手', wakesIdle: false });
  assert.deepEqual(await agent.send({ text: '把三个框排整齐', title: 'Ask agent', context: { ids: ['e3'] }, selectionSnapshot: { big: 'x'.repeat(10) } }, { deliver: 'send' }), { status: 'delivered' });
  assert.equal(mock.told.at(-1).session, 's1');
  assert.match(mock.told.at(-1).text, /^\[Coda Artifacts 请求\][\s\S]*把三个框排整齐/);
  const failed = await agent.send({ text: '' });
  assert.equal(failed.status, 'failed');
  assert.match(failed.reason, /请求要有文字/);
});

test('网页卡片起跑：说清是哪个文件，记到了把服务的地址交给客户端换成框的地址；对不上时不去换', async (t) => {
  const { db, id, buffer } = await start(t);
  const html = '<!doctype html><p>卡片</p>';
  await buffer.write(id, [{ op: 'set', path: 'elements/a:1', data: { type: 'html', x: 0, y: 0, w: 300, h: 200, html } }], { actor: 'person', session: 's1' });
  const before = globalThis.window;
  t.after(() => { globalThis.window = before; });
  const asked = [];
  globalThis.window = { coda: { embed: async (address) => (asked.push(address), { url: `框 ${asked.length}` }) } };
  const { frames } = createCapabilities({ db: db.capability, comments: null, id, session: 's1' });
  assert.equal(frames.here, 'yes');
  const run = { card: 'a:1', run: 'pageaaaa', turn: 1, key: pageKey(html), watching: [] };
  assert.deepEqual(await frames.start(run), { go: true, url: '框 1' });
  assert.deepEqual(asked, [`coda-view://service/files/files/${id}/cards/a%3A1/${pageKey(html)}/index.html`]);
  assert.deepEqual(await frames.start({ ...run, turn: 2, key: pageKey('别的') }), { go: false, changed: true });
  assert.equal(asked.length, 1);
  assert.deepEqual(await frames.start({ ...run, turn: 3 }, () => true), { go: true, url: '' }, '等过了头：照说可以跑，不再去要地址');
  assert.equal(asked.length, 1);
});
