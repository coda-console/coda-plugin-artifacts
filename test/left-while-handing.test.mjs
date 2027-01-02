// 交给助手的时候人换到了另一份：没交成的，在眼前这一页上说，带上是哪一份的；还在交的时候换回来，照实写正在交。
import assert from 'node:assert/strict';
import test from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import { connectComments } from '../plugin/view/host/capabilities/comments.mjs';
import { deliveryRows, unsentLine } from '../plugin/view/host/delivery-state.mjs';
import { lateNotice } from '../plugin/view/host/late-notice.mjs';
import { editorSource } from './support/editor.mjs';
import { defer } from './support/items.mjs';
import { waitFor } from './support/mock-coda.mjs';
import { draft, enqueue, handout, post } from './support/queue.mjs';
import { archivedSessions, rowsOf, send, startable } from './support/start.mjs';
import { viaModule } from './support/view-host.mjs';

const load = editorSource({ 'runtime/src/index': 'export const useCapability = async () => null;' });
const { createComments } = await load('editor-kit/src/collab/comments');
const { threadLine } = await load('editor-kit/src/collab/talk');

/** 一份文件里写了一条批注。`open()` 开一页：编辑器的批注控制器接着宿主的能力；几页共用一处提示，和真的一样。 */
async function world(t, options) {
  const env = await startable(t, options);
  const net = { lost: null, says: () => undefined, slow: null };
  viaModule(t, env, { override(path) { if (net.lost?.test(path)) throw new TypeError('Failed to fetch'); return net.says(path); } });
  const fetched = globalThis.fetch;
  globalThis.fetch = async (url, init) => { if (net.slow?.test(String(url))) await sleep(60); return fetched(url, init); };
  const one = await draft(env, 'e3');
  const said = []; // 编辑器弹的
  const away = []; // 换走以后宿主说的
  const editor = createComments({ parse: (each) => each, serialize: (each) => each, label: (each) => each, canComment: () => true, canSendToAgent: () => true, notify: (each) => said.push(`${each.title} ${each.description ?? ''}`) });
  let view;
  const open = async () => {
    view = connectComments({ id: env.id, session: 's1', away: (text) => away.push(text) });
    view.take({ type: 'snapshot' });
    await editor.start(view.capability);
    await waitFor(() => Object.keys(view.capability.delivery.get()).length > 0 || view.capability.handout.ready().includes(one.id), '取到在哪一站');
  };
  const leave = () => {
    editor.stop();
    view.close();
  };
  await open();
  t.after(leave);
  const line = () => threadLine(editor.store.getState().threads.find((each) => each.id === one.id), {
    handing: editor.store.getState().writing.includes(`send:${one.id}`), unsent: view.capability.handout.ready().includes(one.id), delivery: view.capability.delivery.get()[one.id], sendable: true, queued: '不该看到', drafted: '',
  });
  return { env, net, one, editor, said, away, open, leave, line, view: () => view };
}
const WAYS = { 单条: (it) => it.editor.sendToAgent(it.one.id), 全部发: (it) => it.editor.sendAllToAgent() };

for (const [way, send] of Object.entries(WAYS)) {
  test(`${way}：没换走的照旧由编辑器说，不带是哪一份`, async (t) => {
    const it = await world(t, { answers: () => 'gone' });
    await send(it);
    assert.equal(it.said.length, 1);
    assert.match(it.said[0], /^没听到回音 它可能已经收到了/);
    assert.deepEqual(it.away, []);
  });
  test(`${way}：换走以后没听到回音、没送到，都说一句；编辑器不再说`, async (t) => {
    for (const [options, words] of [
      [{ answers: () => 'gone' }, /^有话没听到回音：它可能已经收到了。再试一次不会多出一条/],
      [{ answers: () => 'archived' }, /^有话没交出去：.*归档/],
    ]) {
      const hold = defer();
      const it = await world(t, { answers: async () => (await hold.promise, options.answers()) });
      const going = send(it);
      await waitFor(async () => (await it.env.svc('GET', `/files/${it.env.id}/queue`)).body.threads[it.one.id].handing, '正在交');
      it.leave();
      hold.resolve();
      await going;
      assert.deepEqual(it.said, []);
      assert.equal(it.away.length, 1, JSON.stringify(it.away));
      assert.match(it.away[0], words);
    }
  });
  test(`${way}：换走以后交成了，什么都不说`, async (t) => {
    const hold = defer();
    const it = await world(t, { answers: async () => { await hold.promise; return 'ok'; } });
    const going = send(it);
    await waitFor(() => it.env.world.calls.length === 1, '叫了');
    it.leave();
    hold.resolve();
    await going;
    assert.deepEqual([it.said, it.away], [[], []]);
  });
}

test('全部发：换走以后才知道几条各是各的下场，没送到的、没听到回音的分开说；都没成、成了一部分都一样', async (t) => {
  for (const [sessions, words] of [
    [archivedSessions('s1'), '有 1 条没交出去：会话已归档。有 1 条没听到回音，它可能已经收到了，可以再点一次，不会多出一条'],
    [undefined, '有 1 条没听到回音，它可能已经收到了，可以再点一次，不会多出一条'],
  ]) {
    const hold = defer();
    const it = await world(t, { sessions, answers: async (n, { session }) => (await hold.promise, session === 's2' ? 'gone' : 'ok') });
    await post(it.env, 'comments/create', { anchor: '', label: 'Whole board', location: {}, text: '回给 s2', session: 's1', mark: { id: 'm1', session: 's2', say: '我在改这儿' } });
    it.view().take({ type: 'snapshot' });
    await waitFor(() => it.view().capability.handout.ready().length === 2, '两条都可交');
    const going = it.editor.sendAllToAgent();
    await waitFor(() => it.env.world.calls.length > 0, '叫了');
    it.leave();
    hold.resolve();
    await going;
    assert.deepEqual([it.said, it.away], [[], [words]]);
  }
});

/** 送到了、账没写成。错误码看账是怎么没写成的，不一定是 internal；认的是 unrecorded。 */
const UNBOOKED = '批注已送达，但送达状态没能保存：磁盘满了';
const unbooked = (it, code) => ({ status: 500, body: { error: { code, message: UNBOOKED, unrecorded: [{ thread: it.one.id, item: `${it.one.id}#1`, message: '' }] } } });
for (const code of ['internal', 'bad_file']) {
  for (const way of Object.keys(WAYS)) test(`${way}：换走以后才知道送到了、账没写成（${code}），不说没交出去`, async (t) => {
    const it = await world(t);
    it.net.says = (path) => {
      if (!/comments\/send$|queue\/handout$/.test(path)) return undefined;
      it.leave(); // 请求在路上的时候换走
      return unbooked(it, code);
    };
    await WAYS[way](it);
    assert.deepEqual([it.said, it.away], [[], [{ 单条: UNBOOKED, 全部发: '有 1 条送到了但没记上，再点一次只补记，不会重发' }[way]]]);
  });
  test(`单条：没换走，送到了、账没写成（${code}）：标题就是那句话，不说没有交给助手`, async (t) => {
    const it = await world(t);
    it.net.says = (path) => (/comments\/send$/.test(path) ? unbooked(it, code) : undefined);
    await WAYS.单条(it);
    assert.deepEqual([it.said.map((one) => one.trim()), it.away], [[UNBOOKED], []]);
  });
}

/** 三条没听到回音的：头两条一封，第三条单独一封。回答左上「再试一次」带的那几行。 */
async function unheardRows(it) {
  const ids = [it.one.id, (await draft(it.env, 'e4')).id, (await draft(it.env, 'e5')).id];
  await enqueue(it.env, ids.slice(0, 2));
  await handout(it.env, { threads: ids.slice(0, 2) });
  await send(it.env, ids[2]);
  const { rows } = unsentLine(deliveryRows({ threads: await rowsOf(it.env) }, {}));
  assert.deepEqual([rows.length, new Set(rows.map((row) => row.letter)).size], [3, 2]);
  return rows;
}

test('左上「再试一次」：按了就换走，几封的下场合成一句、只说一遍；外壳那边没有原因可说', async (t) => {
  for (const [answer, to, words] of [
    ['gone', 's1', ['有 3 条没听到回音，它可能已经收到了。几条一起再交一次不会多出一条，单挑一条再试可能会']],
    ['ok', 's1', []],
    ['ok', 's2', ['有 3 条没交出去：这个会话归档了，换一个']],
  ]) {
    let how = 'gone';
    const it = await world(t, { sessions: archivedSessions('s2'), answers: () => how });
    const rows = await unheardRows(it);
    how = answer;
    const away = [];
    const view = connectComments({ id: it.env.id, session: 's1', target: () => to, away: (text) => away.push(text) });
    t.after(() => view.close());
    view.take({ type: 'snapshot' });
    const sent = [];
    // 请求在路上的时候换走
    it.net.says = (path) => { if (/comments\/send$|queue\/handout$/.test(path)) { sent.push(path); view.close(); } };
    const reasons = await view.resend(rows);
    assert.deepEqual([reasons, away, sent.length], [[], words, 2]);
  }
});

test('左上「再试一次」：几封各是各的下场的，换走以后分开数；没换走的照旧由外壳说，不经宿主', async (t) => {
  for (const left of [true, false]) {
    const it = await world(t, { answers: () => 'gone' });
    const rows = await unheardRows(it);
    it.net.says = (path) => {
      if (!/comments\/send$|queue\/handout$/.test(path)) return undefined;
      if (left) it.view().close();
      return /send$/.test(path)
        ? { status: 500, body: { error: { code: 'internal', message: '批注已送达，但送达状态没能保存：磁盘满了', unrecorded: [{ thread: rows[2].thread, item: '', message: '' }] } } }
        : { status: 413, body: { error: { code: 'too_large', message: '这封信放不下' } } };
    };
    const [full, note] = ['一次放不下这么多批注。先点开其中几条，用各自的「发给助手」分批交', '有 1 条送到了但没记上，再点一次只补记，不会重发'];
    assert.deepEqual([await it.view().resend(rows), it.away], left ? [[], [`有 2 条没交出去：${full}。${note}`]] : [[`${full}。`, `${note}。`], []]);
  }
});

test('左上「再试一次」：清单还没取到就换走，也说一句', async (t) => {
  const it = await world(t, { answers: () => 'gone' });
  const rows = await unheardRows(it);
  it.view().take({ type: 'snapshot' });
  const reasons = it.view().resend(rows);
  it.view().close();
  assert.deepEqual([await reasons, it.away], [[], ['有 3 条没交出去：没送到会话，可以再点一次']]);
});

test('全部发：几条一封，换走以后没听到回音的，说法照几条的', async (t) => {
  const hold = defer();
  const it = await world(t, { answers: async () => (await hold.promise, 'gone') });
  await draft(it.env, 'e4');
  it.view().take({ type: 'snapshot' });
  await waitFor(() => it.view().capability.handout.ready().length === 2, '两条都可交');
  const going = it.editor.sendAllToAgent();
  await waitFor(() => it.env.world.calls.length > 0, '叫了');
  it.leave();
  hold.resolve();
  await going;
  assert.deepEqual([it.said, it.away], [[], ['有话没听到回音：它可能已经收到了。几条一起再交一次不会多出一条，单挑一条再试可能会；换一个会话再交，两边可能都会做。']]);
});

test('写下一句，回答没回来就换走：没记上的也带着是哪一份说；关不上的也是', async (t) => {
  const it = await world(t);
  it.net.lost = /comments\/(create|reply|edit|resolve)$/;
  const { editor, one } = it;
  const doing = [editor.create('p', '另一句'), editor.reply(one.id, '再说一句'), editor.resolve(one.id, true)];
  it.leave();
  await Promise.all(doing);
  assert.deepEqual(it.said, []);
  assert.deepEqual(it.away.map((text) => text.split('，')[0]).sort(), ['有句话没听到回音：没有回答', '有句话没听到回音：没有回答', '有条批注没改成：没有回答']);
});

for (const way of Object.keys(WAYS)) test(`${way}：还在交的时候换走又换回来，写的是正在交，不当成还没发；有了下场照下场写`, async (t) => {
  // 站点和下场是两份清单，各取各的：下场晚到的那一种也摆一轮，机器忙时碰得上。
  for (const [answer, after, late] of [['ok', '交给它了'], ['gone', '没听到回音，可能已经收到'], ['ok', '交给它了', true], ['gone', '没听到回音，可能已经收到', true]]) {
    const hold = defer();
    const it = await world(t, { answerMs: 60_000, answers: async () => { await hold.promise; return answer; } });
    const going = WAYS[way](it);
    await waitFor(() => it.env.world.calls.length === 1, '叫了');
    it.leave();
    await it.open();
    await waitFor(() => it.line()?.text === '正在交给它…', '换回来写着正在交');
    assert.deepEqual([it.line().action, it.view().capability.handout.ready()], [undefined, []], '不能再发一遍');
    if (late) it.net.slow = /\/deliveries$/;
    hold.resolve();
    await going;
    // 下场由模块推来
    it.view().take({ type: 'queue' });
    it.view().take({ type: 'deliveries' });
    it.view().take({ type: 'comments' });
    await waitFor(() => it.line()?.text.startsWith(after.slice(0, 4)), `下场写着「${after}」`).catch((error) => assert.fail(`${error.message}，写着的是「${it.line()?.text}」`));
  }
});

test('正在交的时候人又补了一句：那一句照写还没发', async (t) => {
  const hold = defer();
  const it = await world(t, { answerMs: 60_000, answers: async () => { await hold.promise; return 'ok'; } });
  const going = it.editor.sendToAgent(it.one.id);
  await waitFor(() => it.env.world.calls.length === 1, '叫了');
  await it.env.svc('POST', `/files/${it.env.id}/comments/reply`, { thread: it.one.id, text: '补一句', session: 's1' });
  const { threads } = (await it.env.svc('GET', `/files/${it.env.id}/queue`)).body;
  assert.equal(threads[it.one.id].handing, undefined);
  hold.resolve();
  await going;
});

test('没交成时另推一次 queue：别的页面据此不再写正在交', async (t) => {
  const it = await world(t, { answers: () => 'gone' });
  const heard = [];
  const real = it.env.buffer.publish;
  it.env.buffer.publish = (id, event) => (heard.push(event.type), real.call(it.env.buffer, id, event));
  await it.editor.sendToAgent(it.one.id);
  it.env.buffer.publish = real;
  assert.equal(heard.at(-1), 'queue');
});

test('晚到的话说在现在这一页上：换页那一会儿先攒着，新的一页挂好再说；一样的只说一遍', () => {
  const late = lateNotice();
  const [first, second] = [[], []];
  const gone = new AbortController();
  late.on((text) => first.push(text), gone.signal);
  late.say('甲');
  gone.abort();
  late.say('乙');
  late.say('乙');
  late.say('丙');
  late.on((text) => second.push(text), new AbortController().signal);
  late.say('丁');
  assert.deepEqual([first, second], [['甲'], ['乙 丙', '丁']]);
});
