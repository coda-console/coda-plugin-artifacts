// 写批注、写回复带编号：回答丢了再点一次不会多出一条。
// 一路都是真的：编辑器的批注控制器（editor-kit 的 comments.ts）→ 视图的批注能力（capabilities/comments.mjs）→ 模块的路由和账。只有网是假的，能在写之前或之后断。
import assert from 'node:assert/strict';
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';
import { connectComments } from '../plugin/view/host/capabilities/comments.mjs';
import { pageComments } from '../plugin/view/host/capabilities/page-comments.mjs';
import { textComments } from '../plugin/view/host/capabilities/text-comments.mjs';
import { baselineEnv } from './support/baseline.mjs';
import { editorSource } from './support/editor.mjs';
import { FILE, loadLib, startEnv } from './support/env.mjs';
import { itemsIn } from './support/items.mjs';
import { request, workspaceOf } from './support/mock-coda.mjs';
import { random } from './support/random.mjs';

const load = editorSource({ 'runtime/src/index': 'export const useCapability = async () => null;' });
const { createComments } = await load('editor-kit/src/collab/comments');
const { post } = await load('markdown-editor/src/posting');
const lib = await loadLib();

const spot = (place, turn = 0) => ({ place, turn });
/** 浏览器里存着的那一份：重新打开页面还在。`copy()`：另一页打开时读到的。 */
const memory = (kept = null) => ({ read: () => kept, write: (text) => { kept = text; }, copy: () => memory(kept) });

async function setUp(t) {
  const mail = { letters: [], fail: false };
  const tell = (session, letter) => {
    if (mail.fail) return { told: false };
    mail.letters.push(letter);
    return { told: true };
  };
  const made = await baselineEnv(t, { tell });
  const world = { env: made, mail, cut: null, asked: [], said: [], pushed: 0 };
  /** 模块往页面推了几次「批注变了」。 */
  const count = (env) => {
    const publish = env.buffer.publish;
    env.buffer.publish = (id, event) => {
      if (event.type === 'comments') world.pushed += 1;
      return publish.call(env.buffer, id, event);
    };
  };
  count(made);
  const real = globalThis.fetch;
  t.after(() => { globalThis.fetch = real; });
  globalThis.fetch = async (url, init = {}) => {
    const path = String(url).replace('coda-view://service/files/', '');
    const writes = /\/comments\/(create|reply)$/.test(path);
    const body = init.body === undefined ? undefined : JSON.parse(init.body);
    if (writes) world.asked.push(body);
    const cut = writes ? world.cut : null;
    if (cut) world.cut = null;
    if (cut === 'before') throw new TypeError('Failed to fetch');
    const response = await request(world.env.handler, init.method ?? 'GET', `/${path}`, body);
    if (cut === 'after') throw new TypeError('Failed to fetch');
    return response;
  };
  world.restart = async () => {
    await world.env.buffer.close();
    const { workspace, state } = world.env;
    world.env = await startEnv({ lib, workspace, state, threads: { s1: workspaceOf(workspace), s2: workspaceOf(workspace) }, tell });
    const { buffer } = world.env;
    t.after(() => buffer.close().catch(() => {}));
    count(world.env);
  };
  world.page = async (drafts = memory()) => {
    const view = connectComments({ id: world.env.id, session: 's1' });
    t.after(() => view.close());
    const comments = createComments({
      notify: (message) => world.said.push(message.description ?? message.title),
      parse: (anchor) => spot(...anchor.split('/')),
      serialize: (anchor) => `${anchor.place}/${anchor.turn}`,
      label: (anchor) => anchor.place,
      canComment: () => true,
      canSendToAgent: () => true,
      same: (a, b) => a.place === b.place,
      draftStore: () => drafts,
    });
    await comments.start(view.capability);
    const state = () => comments.store.getState();
    return {
      comments, state, drafts, view,
      write: (anchor, text) => { state().setDraft(anchor); state().writeDraft(anchor, text); },
      /** 照框里现在的字点一下。 */
      post: (anchor, options) => {
        const draft = state().drafts[comments.draftIndex(state().drafts, anchor)];
        return comments.create(anchor, draft.text, options);
      },
      answer: (thread, options) => comments.reply(thread, state().replies[thread], options),
    };
  };
  world.threads = async () => (await world.env.comments.list(world.env.id)).threads;
  world.texts = async () => (await world.threads()).map((one) => one.messages.map((said) => said.text));
  world.ledger = () => readFile(join(world.env.state, 'files', world.env.id, 'comments.json'), 'utf8');
  return world;
}

test('写批注：存下了、回答丢了，再点一次还是那一条——不多写、不通知、不改时间；写成以后同样的话另说一句是新的', async (t) => {
  const world = await setUp(t);
  const page = await world.page();
  const a = spot('a');
  page.write(a, '这里不对');
  world.cut = 'after';
  assert.equal(await page.post(a), false);
  assert.deepEqual(page.state().drafts.map((one) => one.text), ['这里不对'], '字留着');
  const before = await world.ledger();
  const { pushed } = world;
  assert.equal(await page.post(a), true);
  assert.deepEqual(await world.texts(), [['这里不对']]);
  assert.equal(await world.ledger(), before, '盘上一个字没动');
  assert.equal(world.pushed, pushed);
  assert.deepEqual([page.state().drafts, page.state().threads.length], [[], 1]);
  page.write(a, '这里不对');
  assert.equal(await page.post(a), true);
  assert.deepEqual(await world.texts(), [['这里不对'], ['这里不对']]);
});

test('写批注：没到模块就断了，再点一次写下一条', async (t) => {
  const world = await setUp(t);
  const page = await world.page();
  page.write(spot('a'), '这里不对');
  world.cut = 'before';
  assert.equal(await page.post(spot('a')), false);
  assert.deepEqual(await world.texts(), []);
  assert.equal(await page.post(spot('a')), true);
  assert.deepEqual(await world.texts(), [['这里不对']]);
});

test('回答丢了以后关掉页面、后端也重启过，重新打开再点还认得；同一处换个地方点开的也认得', async (t) => {
  const world = await setUp(t);
  let page = await world.page();
  page.write(spot('a', 1), '这里不对');
  world.cut = 'after';
  await page.post(spot('a', 1));
  page.comments.stop();
  await world.restart();
  page = await world.page(page.drafts.copy());
  page.state().setDraft(spot('a', 7));
  assert.equal(await page.post(spot('a', 7)), true);
  assert.deepEqual(await world.texts(), [['这里不对']]);

  const [{ id }] = await world.threads();
  page.state().setReply(id, '还有这里');
  world.cut = 'after';
  assert.equal(await page.answer(id), false);
  page.comments.stop();
  await world.restart();
  page = await world.page(page.drafts.copy());
  assert.equal(page.state().replies[id], '还有这里');
  assert.equal(await page.answer(id), true);
  assert.deepEqual(await world.texts(), [['这里不对', '还有这里']]);
  assert.deepEqual([page.state().replies, page.state().replyOperations, page.drafts.read()], [{}, {}, null], '成了就丢掉');
});

test('两个页面拿着同一份草稿同时点：只写一条', async (t) => {
  const world = await setUp(t);
  const first = await world.page();
  first.write(spot('a'), '这里不对');
  world.cut = 'before';
  await first.post(spot('a'));
  const second = await world.page(first.drafts.copy());
  assert.deepEqual(await Promise.all([first.post(spot('a')), second.post(spot('a'))]), [true, true]);
  assert.deepEqual(await world.texts(), [['这里不对']]);
  const [{ id }] = await world.threads();
  for (const page of [first, second]) page.state().setActive(id);
  first.state().setReply(id, '还有这里');
  world.cut = 'before';
  await first.answer(id);
  const third = await world.page(first.drafts.copy());
  assert.deepEqual(await Promise.all([first.answer(id), third.answer(id)]), [true, true]);
  assert.deepEqual(await world.texts(), [['这里不对', '还有这里']]);
});

test('改了字是新的一份，换编号；只差头尾空白的还是那一份', async (t) => {
  const world = await setUp(t);
  const page = await world.page();
  const a = spot('a');
  page.write(a, '这里不对');
  world.cut = 'after';
  await page.post(a);
  page.state().writeDraft(a, '这里不对\n');
  world.cut = 'after';
  await page.post(a);
  assert.deepEqual(await world.texts(), [['这里不对']]);
  page.state().writeDraft(a, '这里不对，那里也不对');
  assert.equal(await page.post(a), true);
  assert.deepEqual(await world.texts(), [['这里不对'], ['这里不对，那里也不对']]);
  const numbers = world.asked.map((one) => one.operation);
  assert.ok(numbers.every((one) => typeof one === 'string'));
  assert.deepEqual([numbers[0] === numbers[1], numbers[1] === numbers[2]], [true, false]);

  const [{ id }] = await world.threads();
  page.state().setReply(id, '第一句');
  world.cut = 'after';
  await page.answer(id);
  page.state().setReply(id, '第二句');
  assert.equal(await page.answer(id), true);
  assert.deepEqual((await world.texts())[0], ['这里不对', '第一句', '第二句']);
});

test('编号相同、内容不同：报 conflict，账不动；页面说清楚，字还在，再点一次另记一条', async (t) => {
  const world = await setUp(t);
  const { comments, id } = world.env;
  const on = (text, more) => ({ anchor: '#wb-e3', label: 'e3', text, ...more });
  const made = await comments.create(id, on('第一句', { operation: 'c-1' }));
  const other = await comments.create(id, on('别处'));
  await comments.reply(id, made.id, '回一句', { operation: 'c-2' });
  const before = await world.ledger();
  for (const again of [
    () => comments.create(id, on('另一句', { operation: 'c-1' })),
    () => comments.create(id, on('第一句', { operation: 'c-1', wants: 'panel' })),
    () => comments.reply(id, made.id, '第一句', { operation: 'c-1' }),
    () => comments.reply(id, made.id, '回另一句', { operation: 'c-2' }),
    () => comments.reply(id, other.id, '回一句', { operation: 'c-2' }),
  ]) await assert.rejects(again(), { code: 'conflict' });
  for (const operation of ['', null, 7, '有 空格', 'x'.repeat(129)]) await assert.rejects(comments.create(id, on('句', { operation })), { code: 'invalid' });
  assert.equal(await world.ledger(), before);

  // 页面自己不会这样；真碰上了（存着的那份坏了）也不能卡死在这一句上。
  const page = await world.page(memory(JSON.stringify({ drafts: [{ anchor: spot('a'), text: '新的话', operation: 'c-1' }], replies: { [made.id]: '新回的' }, replyOperations: { [made.id]: 'c-2' }, edits: {} })));
  assert.equal(await page.post(spot('a')), false);
  assert.match(world.said.at(-1), /字还在，再发一次会另记一条/);
  assert.equal(await page.answer(made.id), false);
  assert.equal(await world.ledger(), before);
  assert.deepEqual([await page.post(spot('a')), await page.answer(made.id)], [true, true]);
  assert.deepEqual(await world.texts(), [['第一句', '回一句', '新回的'], ['别处'], ['新的话']]);
});

test('写下以后在别处改过字、挪过地方、添过话：拿原来的那份再点还认得，回答现在的样子，改过的不退回去', async (t) => {
  const world = await setUp(t);
  const page = await world.page();
  page.write(spot('a'), '这里不对');
  world.cut = 'after';
  await page.post(spot('a'));
  const [thread] = await world.threads();
  await world.env.comments.edit(world.env.id, thread.id, thread.messages[0].id, '这里不对（手机上改的）');
  await world.env.comments.move(world.env.id, thread.id, 'z/0');
  await world.env.comments.agentReply(world.env.id, thread.id, '好的');
  page.view.take({ type: 'comments' }); // 这里没接事件流，替它说一声
  await page.view.capability.list();
  assert.equal(await page.post(spot('a')), true);
  const [now, ...more] = page.state().threads;
  assert.deepEqual([more.length, now.anchor, now.messages.map((one) => one.text)], [0, 'z/0', ['这里不对（手机上改的）', '好的']]);
});

test('刚好写满上限的那一句，回答丢了再点照样认得', async (t) => {
  const world = await setUp(t);
  const { id, comments } = world.env;
  const made = await comments.create(id, { anchor: '', label: 'x', text: '头' });
  await world.restart();
  const path = join(world.env.state, 'files', id, 'comments.json');
  const ledger = JSON.parse(await readFile(path, 'utf8'));
  const [thread] = ledger.threads;
  thread.messages = Array.from({ length: 499 }, (_, n) => ({ ...thread.messages[0], id: `m-${n}` }));
  ledger.threads = [thread, ...Array.from({ length: 498 }, (_, n) => ({ ...thread, id: `t-${n}`, messages: thread.messages.slice(0, 1) }))];
  await writeFile(path, JSON.stringify(ledger));
  const page = await world.page();
  page.write(spot('a'), '第五百条');
  page.state().setReply(made.id, '第五百句');
  world.cut = 'after';
  await page.post(spot('a'));
  world.cut = 'after';
  await page.answer(made.id);
  const second = await world.page(page.drafts.copy());
  assert.equal(second.state().threads.length, 500);
  assert.deepEqual([await second.post(spot('a')), await second.answer(made.id)], [true, true]);
  second.write(spot('b'), '再多一条');
  assert.equal(await second.post(spot('b')), false);
  assert.match(world.said.at(-1), /批注已达上限/);
});

test('那一条被删掉以后再点：字不丢，算新的一条；整条线程没了的回复报错，字留着', async (t) => {
  const world = await setUp(t);
  const page = await world.page();
  page.write(spot('a'), '这里不对');
  world.cut = 'after';
  await page.post(spot('a'));
  const { id, comments } = world.env;
  await comments.remove(id, (await world.threads())[0].id);
  assert.equal(await page.post(spot('a')), true);
  const [again] = await world.threads();
  assert.deepEqual(await world.texts(), [['这里不对']]);

  page.state().setReply(again.id, '还有这里');
  world.cut = 'after';
  await page.answer(again.id);
  await comments.remove(id, again.id, (await world.threads())[0].messages[1].id);
  assert.equal(await page.answer(again.id), true);
  assert.deepEqual(await world.texts(), [['这里不对', '还有这里']]);

  page.state().setReply(again.id, '第三句');
  world.cut = 'after';
  await page.answer(again.id);
  await comments.remove(id, again.id);
  assert.equal(await page.answer(again.id), false);
  assert.deepEqual([await world.texts(), page.state().replies[again.id]], [[], '第三句']);
});

test('写下并交给助手：怎么重试都只有一封信——写下的回答丢了、已经从别处交过、两页同时点；没送到的重试照样送', async (t) => {
  const world = await setUp(t);
  const page = await world.page();
  const send = { send: true };
  page.write(spot('a'), '甲');
  world.cut = 'after';
  assert.equal(await page.post(spot('a'), send), false);
  assert.equal(world.mail.letters.length, 0);
  assert.equal(await page.post(spot('a'), send), true);
  assert.equal(world.mail.letters.length, 1);

  // 回答丢了，批注却在列表里：人从那条批注上交了出去，再回来点那份草稿。
  page.write(spot('b'), '乙');
  world.cut = 'after';
  await page.post(spot('b'), send);
  const second = (await world.threads())[1];
  await page.view.capability.sendToAgent(second.id);
  assert.equal(world.mail.letters.length, 2);
  assert.equal(await page.post(spot('b'), send), true);
  assert.deepEqual([world.mail.letters.length, page.state().drafts, page.state().threads.find((one) => one.id === second.id).agent.status], [2, [], 'delivered']);
  // 收到了、谁也没再说话，再点「发给助手」：聊天里不多一条。
  await page.comments.sendToAgent(second.id);
  assert.equal(world.mail.letters.length, 2);

  // 回复也一样。
  page.state().setReply(second.id, '丙');
  world.cut = 'after';
  await page.answer(second.id, send);
  await page.view.capability.sendToAgent(second.id);
  assert.equal(await page.answer(second.id, send), true);
  assert.equal(world.mail.letters.length, 3);

  // 两页同时点。
  page.write(spot('c'), '丁');
  world.cut = 'before';
  await page.post(spot('c'), send);
  const twin = await world.page(page.drafts.copy());
  await Promise.all([page.post(spot('c'), send), twin.post(spot('c'), send)]);
  assert.equal(world.mail.letters.length, 4);
  assert.deepEqual((await world.texts()).map((one) => one[0]), ['甲', '乙', '丁']);

  // 写下了没送到：那条批注上再发一次；回答丢了又没送到过的，重试要真的送。
  page.write(spot('d'), '戊');
  world.cut = 'after';
  await page.post(spot('d'), send);
  world.mail.fail = true;
  assert.equal(await page.post(spot('d'), send), true);
  assert.equal(world.mail.letters.length, 4);
  world.mail.fail = false;
  await page.comments.sendToAgent((await world.threads())[3].id);
  assert.equal(world.mail.letters.length, 5);
  assert.deepEqual((await world.texts()).length, 4);
});

test('回答丢了，信交出去又被撤回：算没交过，再点草稿就照交一次新的；交到了的不再交', async (t) => {
  const world = await setUp(t);
  const page = await world.page();
  const send = { send: true };
  const withdraw = (item) => world.env.comments.withdraw(world.env.id, { item, session: 's1' });
  const rounds = async (id) => (await world.env.comments.items(world.env.id)).items.filter((one) => one.thread === id).map((one) => `${one.round} ${one.state}`);
  page.write(spot('a'), '甲');
  world.cut = 'after';
  await page.post(spot('a'), send);
  const [{ id }] = await world.threads();
  await page.view.capability.sendToAgent(id);
  await withdraw(`${id}#1`);
  assert.equal(await page.post(spot('a'), send), true);
  assert.deepEqual([world.mail.letters.length, await rounds(id), (await world.threads())[0].agent], [2, ['1 withdrawn', '2 delivered'], { status: 'delivered' }]);
  assert.ok(world.mail.letters[1].includes(`[Coda Artifacts 批注 ${id}#2]`));
  assert.deepEqual((await world.env.comments.queue(world.env.id)).queue, [], '撤回时放回待交队列的那一项跟着这封信走了');

  // 回复也一样；撤回以后助手又说过话，也不算交过。
  page.state().setReply(id, '乙');
  world.cut = 'after';
  await page.answer(id, send);
  await page.view.capability.sendToAgent(id);
  assert.equal(world.mail.letters.length, 3);
  await withdraw(`${id}#2`);
  await world.env.comments.agentReply(world.env.id, id, '好，这条先不动');
  assert.equal(await page.answer(id, send), true);
  assert.deepEqual([world.mail.letters.length, await rounds(id)], [4, ['1 withdrawn', '2 withdrawn', '3 delivered']]);

  // 交到过一次没撤回的，之后另交的一轮撤回了：还是交过。
  const twin = async (operation) => (await world.env.comments.send(world.env.id, id, { session: 's1', operation })).id;
  await world.env.comments.agentReport(world.env.id, id, 3, '做完了', 'done', { session: 's1' });
  await page.view.capability.sendToAgent(id);
  await withdraw(`${id}#4`);
  const { operation } = world.asked.at(-1);
  assert.equal(world.mail.letters.length, 5);
  await twin(operation);
  assert.equal(world.mail.letters.length, 5);
});

test('这一句还没进过信，助手接着上一封说了话：不算交过，再点要真的交', async (t) => {
  const world = await setUp(t);
  const page = await world.page();
  const made = await world.env.comments.create(world.env.id, { anchor: 'a/0', label: 'a', text: '头一句' });
  await world.env.comments.send(world.env.id, made.id, { session: 's1' });
  page.state().setReply(made.id, '补一句');
  world.cut = 'after';
  await page.answer(made.id, { send: true });
  await world.env.comments.agentReply(world.env.id, made.id, '头一句做好了');
  assert.equal(await page.answer(made.id, { send: true }), true);
  assert.equal(world.mail.letters.length, 2);
  assert.ok(world.mail.letters[1].includes('补一句'));
});

test('先按「记下」回答丢了，再按「发给助手」：还是那一条，这回交出去', async (t) => {
  const world = await setUp(t);
  const page = await world.page();
  page.write(spot('a'), '甲');
  world.cut = 'after';
  await page.post(spot('a'), { to: [] });
  assert.equal(await page.post(spot('a'), { send: true, to: ['agent'] }), true);
  assert.deepEqual([await world.texts(), world.mail.letters.length], [[['甲']], 1]);
});

test('不带编号的照旧，一次一条；编号只在账里，界面和工具拿到的线程上没有', async (t) => {
  const world = await setUp(t);
  const { env } = world;
  const base = `/files/${env.id}/comments`;
  const input = { anchor: '#wb-e3', label: 'e3', text: '旧页面', session: 's1' };
  for (let n = 0; n < 2; n += 1) assert.equal((await env.svc('POST', `${base}/create`, input)).status, 200);
  assert.doesNotMatch(await world.ledger(), /"operation"/);
  const { thread } = (await env.svc('POST', `${base}/create`, { ...input, operation: 'c-1' })).body;
  const replied = (await env.svc('POST', `${base}/reply`, { thread: thread.id, text: '再说', operation: 'c-2' })).body;
  const replayed = (await env.svc('POST', `${base}/create`, { ...input, operation: 'c-1' })).body;
  const sent = (await env.svc('POST', `${base}/send`, { thread: thread.id, session: 's1', operation: 'c-2' })).body;
  const again = (await env.svc('POST', `${base}/send`, { thread: thread.id, session: 's1', operation: 'c-2' })).body;
  assert.deepEqual([replayed.thread, again.thread, world.mail.letters.length], [replied.thread, sent.thread, 1]);
  assert.match(await world.ledger(), /"operation"/);
  const shown = [thread, replied, sent, (await env.svc('GET', base)).body, await env.call('threads', { file: FILE }), await env.call('threads', { file: FILE, thread: thread.id })];
  assert.doesNotMatch(JSON.stringify(shown), /operation|c-1|c-2/);
});

test('旧页面存下的草稿照样读；新存的那份，旧页面读得到回复的字', async (t) => {
  const world = await setUp(t);
  const made = await world.env.comments.create(world.env.id, { anchor: 'a/0', label: 'a', text: '头' });
  const old = JSON.stringify({ drafts: [{ anchor: spot('b'), text: '写了一半' }], replies: { [made.id]: '回到一半' }, edits: {} });
  const page = await world.page(memory(old));
  assert.deepEqual([page.state().drafts[0].text, page.state().replies], ['写了一半', { [made.id]: '回到一半' }]);
  world.cut = 'before';
  await page.answer(made.id);
  assert.equal(JSON.parse(page.drafts.read()).replies[made.id], '回到一半', '回复还是只有字：旧页面不认别的');
});

test('文档那一层把编号带过去', async () => {
  const asked = [];
  const answer = { location: {}, messages: [] };
  const text = textComments({
    create: async (input) => (asked.push(input.operation), answer),
    reply: async (_thread, _text, options) => (asked.push(options.operation), answer),
    prepareSend: () => ({ to: 's1', send: async (_thread, options) => (asked.push(options.operation), answer) }),
  });
  // 编辑器里还隔着「等正文存上再建」的一层。
  await post({ anchor: '{}', text: '句', operation: 'c-1' }, { settled: async () => true, draft: () => 'open', subscribe: () => () => {}, anchorOf: () => '{}', create: text.create });
  await text.reply('t', '句', { operation: 'c-2' });
  await text.prepareSend().send('t', { operation: 'c-3' });
  assert.deepEqual(asked, ['c-1', 'c-2', 'c-3']);
});

test('网页那一层把编号带过去', async () => {
  const asked = [];
  const answer = { location: {}, messages: [] };
  const page = pageComments({
    create: async (input) => (asked.push(input.operation), answer),
    reply: async (_thread, _text, options) => (asked.push(options.operation), answer),
    prepareSend: () => ({ to: 's1', send: async (_thread, options) => (asked.push(options.operation), answer) }),
  });
  await page.create({ anchor: '', label: '整个网页', location: {}, text: '句', wants: 'panel', operation: 'c-1' });
  await page.reply('t', '句', { operation: 'c-2' });
  await page.prepareSend().send('t', { operation: 'c-3' });
  assert.deepEqual(asked, ['c-1', 'c-2', 'c-3']);
});

test('随机：乱断网、重开、重启、两页轮着点、改字，每句话最多写下一次，说成了的一定在；一句最多一封信', async (t) => {
  const seeds = Number(process.env.ONCE_SEEDS ?? 12);
  let sent = 0;
  const from = Number(process.env.ONCE_FROM ?? 1);
  for (let seed = from; seed < from + seeds; seed += 1) {
    const { next, int, pick } = random(seed);
    const chance = (part) => next() < part;
    const world = await setUp(t);
    const root = await world.env.comments.create(world.env.id, { anchor: 'r/0', label: 'r', text: '根' });
    let pages = [await world.page()];
    let words = 0;
    const done = new Set();
    const log = [];
    const press = (page) => {
      const { drafts, replies } = page.state();
      const send = chance(0.4);
      const [text, go] = replies[root.id] && chance(0.5)
        ? [replies[root.id], () => page.answer(root.id, { send })]
        : drafts.length > 0 ? ((one) => [one.text, () => page.post(one.anchor, { send })])(pick(drafts)) : [null, null];
      if (!go) return null;
      world.cut = pick([null, 'before', 'after', 'after']);
      log.push(`点 ${text} ${world.cut} ${send ? '发' : ''}`);
      return go().then((ok) => ok && done.add(text.trim()));
    };
    for (let step = 0; step < 30; step += 1) {
      const page = pick(pages);
      const what = int(10);
      if (what <= 2) {
        words += 1;
        if (chance(0.5)) page.write(spot(pick(['a', 'b'])), `第${words}句。`);
        else page.state().setReply(root.id, `第${words}句。`);
        log.push(`写 第${words}句。`);
      } else if (what <= 6) await press(page);
      else if (what === 7) await Promise.all(pages.map(press));
      else if (what === 8) {
        log.push('重开成两页');
        // 编号是头一次点的时候定的：还没点过的草稿两页各写各的，不算重。这里只带点过的过去。
        const kept = page.drafts.copy();
        const { drafts = [], replies = {}, replyOperations = {} } = JSON.parse(kept.read() ?? '{}');
        const other = memory(JSON.stringify({ drafts: drafts.filter((one) => one.operation), replies: Object.fromEntries(Object.entries(replies).filter(([id]) => replyOperations[id])), replyOperations, edits: {} }));
        for (const one of pages) one.comments.stop();
        pages = [await world.page(kept), await world.page(other)];
      } else if (chance(0.3)) {
        log.push('重启');
        await world.restart();
      }
      const texts = (await world.texts()).flat().slice(1);
      const story = `种子 ${seed} 第 ${step} 步：${log.join('；')}`;
      assert.equal(new Set(texts).size, texts.length, `${story}\n重了：${texts}`);
      for (const text of done) assert.ok(texts.includes(text), `${story}\n说成了却没有：${text}`);
    }
    for (const thread of (await world.threads()).filter((one) => one.id !== root.id)) {
      const letters = world.mail.letters.filter((letter) => itemsIn(letter).some((item) => item.startsWith(`${thread.id}#`)));
      sent += letters.length;
      assert.ok(letters.length <= 1, `种子 ${seed}：${thread.id} 交了 ${letters.length} 封；${log.join('；')}`);
    }
    for (const one of pages) one.comments.stop();
  }
  if (seeds >= 12) assert.ok(sent > 0, '一封都没交出去，没考到「最多一封」');
});
