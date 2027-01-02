// 「请助手做」从卡片交出去、撤回来：没送到的收回来、说不准的留着、看见它到了自己收，账由页面取来。
// 一路都是真的：卡片背后（editor-kit 的 ask/ask.ts、collab/comments.ts）→ 视图的批注能力 → 模块的路由和账。只有网是假的，能在写之前或之后断。
import assert from 'node:assert/strict';
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';
import { connectComments } from '../plugin/view/host/capabilities/comments.mjs';
import { textComments } from '../plugin/view/host/capabilities/text-comments.mjs';
import { baselineEnv } from './support/baseline.mjs';
import { editorSource } from './support/editor.mjs';
import { FILE } from './support/env.mjs';
import { failRename } from './support/faults.mjs';
import { ledgerPath } from './support/queue.mjs';
import { archivedSessions, startable } from './support/start.mjs';
import { defer } from './support/items.mjs';
import { request, waitFor } from './support/mock-coda.mjs';

const load = editorSource({ 'runtime/src/index': 'export const useCapability = async () => null;' });
const { createComments } = await load('editor-kit/src/collab/comments');
const { createAsk } = await load('editor-kit/src/ask/ask');
const { createAsks } = await load('editor-kit/src/ask/table');
const { IMAGE_ASKS } = await load('editor-kit/src/ask/image');

const table = createAsks(IMAGE_ASKS);
const HERE = { kind: 'photo', name: '照片', anchor: 'a' };
const THERE = { kind: 'text', name: '标题', anchor: 'b' };
/** 一条批注说得着几处的文件（白板一条只说一处），里头的三处和说着前两处的。 */
const PAPER = '照片在这里。\n\n标题在这里。\n\n落款在这里。\n';
const [A, B, C] = ['照片', '标题', '落款'].map((quote) => JSON.stringify({ quote, prefix: '', suffix: '在这里。', start: PAPER.indexOf(quote) }));
const BOTH = { kind: 'photo', name: '照片等 2 处', anchor: A, others: [B] };
const ONE = { kind: 'photo', name: '照片', anchor: A };
const MANY = { most: 12, more: () => true, takes: () => true, other: true };

/** `lose[路径的最后一段]`：下一次，`before` 模块没收到，`after` 做了、回答丢了，`late` 做了、清单先到了，回答才丢。`start`：假平台怎么答（support/start.mjs 的入参），不给就都收。 */
async function setUp(t, start, { many, useful, same, outer } = {}) {
  const mail = { letters: [], deaf: false };
  const tell = (session, letter) => {
    if (mail.deaf) return { told: false };
    mail.letters.push(letter);
    mail.heard?.();
    return { told: true };
  };
  const env = start ? await startable(t, { tell, ...start }) : await baselineEnv(t, { tell, open: !many });
  if (many) {
    await writeFile(join(env.workspace, 'paper.md'), PAPER);
    env.id = (await env.buffer.open({ session: 's1', path: 'paper.md' })).id;
  }
  const world = { env, mail, lose: {}, asked: [], said: [], now: HERE, calm: true, gate: null, hold: {}, away: [], finished: 0 };
  const real = globalThis.fetch;
  t.after(() => { globalThis.fetch = real; });
  globalThis.fetch = async (url, init = {}) => {
    const path = String(url).replace('coda-view://service/files/', '');
    const act = path.split('/').at(-1);
    const body = init.body === undefined ? undefined : JSON.parse(init.body);
    if (init.method === 'POST') world.asked.push({ act, body });
    const { [act]: cut, ...rest } = world.lose;
    world.lose = rest;
    if (init.method === 'POST') await (world.hold[act] ?? world.gate);
    if (cut === 'before') throw new TypeError('Failed to fetch');
    const response = await request(env.handler, init.method ?? 'GET', `/${path}`, body);
    if (cut === 'late') {
      world.view.take({ type: 'comments' });
      await waitFor(() => world.state().threads.some((one) => one.agent !== undefined));
    }
    if (cut) throw new TypeError('Failed to fetch');
    return response;
  };
  let kept = null; // 写到一半的话的底，换走再回来是同一份
  const page = async () => {
  const view = connectComments({ id: env.id, session: 's1', away: (words) => world.away.push(words) });
  t.after(() => view.close());
  const comments = createComments({
    draftStore: () => ({ read: () => kept, write: (words) => { kept = words; } }),
    notify: ({ title, description }) => world.said.push(description ?? title),
    parse: (anchor) => anchor, serialize: (anchor) => anchor, label: () => '照片',
    canComment: () => true, canSendToAgent: () => true, asks: (text, on) => table.asksIn(text, on), ...(many && { many }), ...(same && { same }),
  });
  await comments.start(many ? textComments(view.capability) : view.capability);
  const state = () => comments.store.getState();
  const desk = createAsk({ comments, table, whole: '整张', now: () => world.now, of: (anchor) => (anchor === 'b' ? THERE : HERE), select: (anchor, others) => { world.now = others ? { ...BOTH, anchor, others } : anchor === 'b' ? THERE : HERE; }, calm: () => world.calm, finished: () => { world.finished += 1; }, ...(useful && { useful }), ...(outer && { outer }) });
  const text = (at = 'a') => state().drafts.find(({ anchor }) => anchor === at)?.text ?? '';
  return Object.assign(world, {
    view, comments, desk, state, text,
    /** 换到别的文件，再换回来：编辑器拆了重装。 */
    leave() {
      desk.stop();
      comments.stop();
      view.close();
    },
    back: page,
    open: (words) => { desk.open(); state().writeDraft('a', words); },
    send: (more) => desk.submit(HERE, text(), { send: true, ...more }),
    isOpen: () => desk.store.getState().full !== null,
    threads: async () => (await env.comments.list(env.id)).threads,
    acts: () => world.asked.map(({ act }) => act),
  });
  };
  return page();
}

test('交出去：送到了卡片才收，字清掉；带上认出来的词；没写话的不交', async (t) => {
  const world = await setUp(t);
  world.open('');
  await world.send();
  assert.deepEqual([world.asked.length, world.isOpen()], [0, true]);
  world.open('颜色偏暖，字别动。');
  await world.send();
  assert.deepEqual([world.isOpen(), world.text(), world.mail.letters.length, world.said], [false, '', 1, []]);
  assert.deepEqual(world.asked[0].body.asks, { on: 'photo', words: ['color.warm'] });
  assert.equal(world.asked[0].body.wants, undefined);
  world.open('给我几颗旋钮');
  await world.send();
  const { asks, wants } = world.asked.findLast(({ act }) => act === 'create').body;
  assert.deepEqual([asks.words, wants], [['dials'], 'panel']);
});

test('没送到：那条批注收回来，话留在卡片里、写明为什么；字一改那句原因就过去；再点一次送到了只有一条', async (t) => {
  const world = await setUp(t);
  world.mail.deaf = true;
  world.open('颜色偏暖。');
  await world.send();
  assert.deepEqual([await world.threads(), world.state().threads], [[], []]);
  assert.deepEqual([world.isOpen(), world.text()], [true, '颜色偏暖。']);
  assert.match(world.desk.wrongAt('a'), /^没交成。/);
  world.state().writeDraft('a', '颜色偏暖，字别动。');
  assert.equal(world.desk.wrongAt('a'), null);
  world.mail.deaf = false;
  await world.send();
  assert.deepEqual([(await world.threads()).length, world.mail.letters.length, world.isOpen()], [1, 1, false]);
});

test('记下了、回答丢了：再点一次是同一条，不多写', async (t) => {
  const world = await setUp(t);
  world.lose = { create: 'after' };
  world.open('颜色偏暖。');
  await world.send();
  assert.match(world.desk.wrongAt('a'), /不确定/);
  assert.equal(world.isOpen(), true);
  await world.send();
  assert.deepEqual([(await world.threads()).length, world.mail.letters.length, world.isOpen()], [1, 1, false]);
});

test('送到了、可是没记上：那条留着，卡片照写模块那句话，不说没交成；再点一次只补记，还是一条一封', async (t) => {
  const world = await setUp(t);
  let mend = null;
  world.mail.heard = () => { mend ??= failRename(ledgerPath(world.env)); };
  world.open('颜色偏暖。');
  await world.send();
  mend();
  assert.match(world.desk.wrongAt('a'), /^批注已送达，但送达状态没能保存/);
  assert.deepEqual([(await world.threads()).length, world.mail.letters.length, world.text(), world.acts().includes('remove')], [1, 1, '颜色偏暖。', false]);
  await world.send();
  assert.deepEqual([(await world.threads()).length, world.mail.letters.length, world.text(), world.isOpen()], [1, 1, '', false]);
});

const wordsIn = async (world) => (await world.threads()).map(({ messages }) => messages.map(({ text }) => text));
test('没送到、正要把那条收回来，别处已经在下面说了话：那条留着，卡片里的话也还在', async (t) => {
  const world = await setUp(t);
  world.mail.deaf = true;
  world.open('颜色偏暖。');
  const gate = defer();
  world.hold.remove = gate.promise;
  const sent = world.send();
  await waitFor(() => world.acts().includes('remove'));
  await world.env.comments.reply(world.env.id, (await world.threads())[0].id, '标题别改');
  gate.resolve();
  await sent;
  assert.deepEqual([await wordsIn(world), world.text()], [[['颜色偏暖。', '标题别改']], '颜色偏暖。']);
  assert.match(world.desk.wrongAt('a'), /^没交成。/);
});

for (const added of [false, true]) test(`撤回小条：${added ? '等回答的时候别处又补了一句，整条留着、打开它' : '只有这一句的，整条收回，话回到卡片里'}`, async (t) => {
  const { createStrips } = await load('editor-kit/src/ask/strips');
  const world = await setUp(t);
  world.open('颜色偏暖。');
  await world.send();
  const { rounds } = world.view.capability;
  rounds.onChange(() => {});
  const [thread] = world.state().threads;
  world.view.take({ type: 'comments' });
  await waitFor(() => rounds.get()?.[thread.id]);
  const gate = defer();
  world.hold.remove = gate.promise;
  const said = { ...thread.messages[0], asks: { on: 'photo', words: ['color.warm'] } }; // 这里开的是白板，模块不存它
  createStrips(world.desk, { panel: () => null, taken: () => false, openPanel() {}, back() {} }).act({ thread: { ...thread, messages: [said] }, round: rounds.get()[thread.id] }, 'withdraw');
  await waitFor(() => world.acts().includes('remove'));
  if (added) await world.env.comments.reply(world.env.id, thread.id, '标题别改');
  gate.resolve();
  await waitFor(() => (added ? world.state().active === thread.id : world.isOpen()));
  assert.deepEqual([await wordsIn(world), world.text(), world.said], added ? [[['颜色偏暖。', '标题别改']], '', []] : [[], '颜色偏暖。', []]);
});

test('卡片里的字头尾有空行，输入框交来的去掉了：交成了照样清掉，不留在那儿等着再交一次', async (t) => {
  const world = await setUp(t);
  world.open('颜色偏暖。\n');
  await world.desk.submit(HERE, world.text().trim(), { send: true });
  assert.deepEqual([world.text(), world.isOpen(), world.mail.letters.length], ['', false, 1]);
});

for (const [cut, when] of [['after', '清单后到'], ['late', '清单先到']]) {
  test(`送到了、回答丢了，${when}：不收回那条，看见它到了自己收`, async (t) => {
    const world = await setUp(t);
    world.lose = { send: cut };
    world.open('颜色偏暖。');
    await world.send();
    await waitFor(() => !world.isOpen());
    assert.deepEqual([world.text(), (await world.threads()).length, world.mail.letters.length], ['', 1, 1]);
    assert.ok(!world.acts().includes('remove'));
  });
}

test('送的时候断在路上、其实没到：那条留着、卡片不收；再点一次就送到，还是一条一封', async (t) => {
  const world = await setUp(t);
  world.lose = { send: 'before' };
  world.open('颜色偏暖。');
  await world.send();
  assert.match(world.desk.wrongAt('a'), /^没听到回音。它可能已经收到了/);
  await world.send();
  assert.deepEqual([(await world.threads()).length, world.mail.letters.length, world.isOpen()], [1, 1, false]);
});

test('当场叫到了：不留话，小条不等账就说交给它了', async (t) => {
  const world = await setUp(t, {});
  world.open('颜色偏暖。');
  await world.send();
  assert.deepEqual([world.isOpen(), world.env.world.taken.length, world.mail.letters], [false, 1, []]);
  const { stripOf } = await load('editor-kit/src/ask/strip');
  const [thread] = world.state().threads;
  thread.messages[0].asks = { on: 'photo', words: ['color.warm'] }; // 这里开的是白板，模块不存它
  assert.equal(stripOf({ thread, round: null, missed: false, panel: null, left: 0 }).lead, '交给它了：');
});

test('叫了没听到回音：那条留着，卡片不收、写明再试一次不会多出一条；再点一次还是那一条、那个编号，听到了就收', async (t) => {
  const world = await setUp(t, { answers: () => 'mute' });
  world.open('颜色偏暖。');
  await world.send();
  assert.equal(world.desk.wrongAt('a'), '没听到回音。它可能已经收到了。再试一次不会多出一条；换一个会话再交，两边可能都会做。');
  assert.deepEqual([world.isOpen(), world.text(), world.acts().includes('remove'), (await world.threads()).length, world.mail.letters], [true, '颜色偏暖。', false, 1, []]);
  world.env.world.answers = () => 'ok';
  await world.send();
  assert.deepEqual([world.isOpen(), world.text(), (await world.threads()).length, world.env.world.taken.length], [false, '', 1, 1]);
  assert.equal(new Set(world.env.world.calls.map(({ id }) => id)).size, 1);
});

test('叫了没听到回音，助手其实收到了、拿着编号来读：卡片自己收', async (t) => {
  const world = await setUp(t, { answers: () => 'lost' });
  world.open('颜色偏暖。');
  await world.send();
  const [{ id }] = await world.threads();
  await world.env.call('threads', { file: FILE, thread: `${id}#1` });
  world.view.take({ type: 'comments' });
  await waitFor(() => !world.isOpen());
  assert.deepEqual([world.text(), (await world.threads()).length], ['', 1]);
});

test('会话归档了：那条收回来，写明换一个；一定没收的收回来，写明原因', async (t) => {
  const world = await setUp(t, { sessions: archivedSessions('s1') });
  world.open('颜色偏暖。');
  await world.send();
  assert.deepEqual([world.desk.wrongAt('a'), await world.threads(), world.env.world.taken.length], ['没交成。这个会话归档了，换一个。', [], 0]);
  const other = await setUp(t, { answers: () => 'refuse' });
  other.open('颜色偏暖。');
  await other.send();
  assert.deepEqual([other.isOpen(), other.text(), (await other.threads()).length], [true, '颜色偏暖。', 0]);
  assert.match(other.desk.wrongAt('a'), /^没交成。/);
});

test('正在交的时候卡片认得出是在交：从写下那一刻到有结果；那条不算新写的，也不另画气泡', async (t) => {
  let answer;
  const world = await setUp(t, { answers: () => new Promise((resolve) => { answer = resolve; }) });
  world.open('颜色偏暖。');
  const sent = world.send();
  await waitFor(() => answer);
  const { going } = world.desk.store.getState();
  assert.equal(going, (await world.threads())[0].id);
  assert.deepEqual([...world.state().writing].sort(), ['new', `send:${going}`]);
  answer('ok');
  await sent;
  assert.deepEqual([world.desk.store.getState().going, world.state().writing, world.isOpen()], [null, [], false]);
});

/** 交到一半停住；回答的那个函数放行。 */
function halt(world) {
  let open;
  world.gate = new Promise((resolve) => { open = resolve; });
  return () => { world.gate = null; open(); };
}
for (const when of ['回音以前换', '回音以后换']) {
  test(`交的时候换了选中，${when}，交成了：话不跟过去，卡片照样收`, async (t) => {
    const world = await setUp(t);
    world.open('颜色偏暖。');
    const open = halt(world);
    const sent = world.send();
    const turn = () => { world.now = THERE; world.desk.follow(); };
    if (when === '回音以前换') {
      turn();
      assert.deepEqual([world.text('a'), world.text('b'), world.desk.store.getState().full.anchor], ['颜色偏暖。', '', 'a'], '有结果以前不搬');
    }
    open();
    await sent;
    if (when === '回音以后换') turn();
    assert.deepEqual([world.text('a'), world.text('b'), world.isOpen(), (await world.threads()).length], ['', '', false, 1]);
  });

  test(`交的时候换了选中，${when}，没交成：话和为什么都跟到新的那样上，再交只有一条`, async (t) => {
    const world = await setUp(t);
    world.mail.deaf = true;
    world.open('颜色偏暖。');
    const open = halt(world);
    const sent = world.send();
    const turn = () => { world.now = THERE; world.desk.follow(); };
    if (when === '回音以前换') turn();
    open();
    await sent;
    if (when === '回音以后换') turn();
    assert.deepEqual([world.text('a'), world.text('b'), world.desk.store.getState().full.anchor], ['', '颜色偏暖。', 'b']);
    assert.match(world.desk.wrongAt('b'), /^没交成。/);
    assert.equal(world.desk.wrongAt('a'), null);
    world.mail.deaf = false;
    await world.desk.submit(THERE, world.text('b'), { send: true });
    const [only, ...more] = await world.threads();
    assert.deepEqual([more.length, world.isOpen(), world.text('b'), world.mail.letters.length], [0, false, '', 1]);
    assert.ok(only);
  });
}

test('说不准的那条换了选中以后才知道其实到了：话在哪就从哪清掉，卡片自己收', async (t) => {
  const world = await setUp(t);
  world.lose = { send: 'after' };
  world.open('颜色偏暖。');
  await world.send();
  world.now = THERE;
  world.desk.follow();
  await waitFor(() => !world.isOpen());
  assert.deepEqual([world.text('a'), world.text('b'), (await world.threads()).length], ['', '', 1]);
});

test('小号那张也一样：正在交时点了另一样，先记着；没交成才跟过去', async (t) => {
  for (const deaf of [false, true]) {
    const world = await setUp(t);
    world.mail.deaf = deaf;
    world.state().setDraft('a');
    world.state().writeDraft('a', '颜色偏暖。');
    const open = halt(world);
    const sent = world.send();
    assert.equal(world.desk.turn('b'), true);
    assert.deepEqual([world.text('a'), world.text('b')], ['颜色偏暖。', '']);
    open();
    await sent;
    assert.deepEqual([world.text('a'), world.text('b'), world.state().draft], ['', deaf ? '颜色偏暖。' : '', deaf ? 'b' : null]);
    if (deaf) assert.match(world.desk.wrongAt('b'), /^没交成。/);
  }
});

test('收回来的时候人正忙着：不换选中、不开卡片，话放回原处，说一句', async (t) => {
  const world = await setUp(t);
  Object.assign(world, { calm: false, now: THERE });
  world.desk.restore('a', '颜色偏暖。', ['color.warm']);
  assert.deepEqual([world.now, world.isOpen(), world.text('a'), world.said], [THERE, false, '颜色偏暖。', ['撤回来了，话还留在「照片」那儿']]);
  world.calm = true;
  world.desk.restore('a', '字别动。', []);
  assert.deepEqual([world.now, world.isOpen(), world.text('a')], [HERE, true, '颜色偏暖。\n字别动。']);
});

test('先记下：记一条、不送、说一句', async (t) => {
  const world = await setUp(t);
  world.open('颜色偏暖。');
  await world.send({ send: false });
  assert.deepEqual([(await world.threads()).length, world.mail.letters.length, world.isOpen(), world.said], [1, 0, false, ['攒好了在「批注」里一起发。']]);
});

test('「说一句」那张记下、交出去收了：说一声，手上选着的好放下；自己关掉、没交成的不说', async (t) => {
  const world = await setUp(t);
  const small = (text) => { world.state().setDraft('a'); world.state().writeDraft('a', text); return world.desk.host.of('a'); };
  small('先放着');
  world.state().setDraft(null);
  assert.equal(world.finished, 0, '自己关掉');
  world.lose = { create: 'before' };
  await world.desk.submit(small('先放着'), '先放着', { send: false });
  assert.equal(world.finished, 0, '没记下');
  await world.desk.submit(small('先放着'), '先放着', { send: false });
  assert.deepEqual([world.finished, world.state().open], [1, null], '记下了');
  await world.desk.submit(small('换一张'), '换一张', { send: true });
  assert.deepEqual([world.finished, world.state().open], [2, null], '交出去了');
});

test('每一轮的账：没人看不取；撤回以后那一轮记着已撤回；它动过手的收不回来，说人话', async (t) => {
  const world = await setUp(t);
  const { rounds } = world.view.capability;
  assert.equal(rounds.get(), null);
  let heard = 0;
  rounds.onChange(() => { heard += 1; });
  world.open('颜色偏暖。');
  await world.send();
  const [{ id }] = world.state().threads;
  world.view.take({ type: 'comments' });
  await waitFor(() => rounds.get()?.[id]);
  const round = rounds.get()[id];
  assert.deepEqual([round.item, round.state, round.endedAt], [`${id}#1`, 'delivered', null]);
  assert.ok(heard > 0);
  await rounds.withdraw(round.item);
  await waitFor(() => rounds.get()[id].state === 'withdrawn');
  world.open('画面更通透。');
  await world.send();
  const next = world.state().threads.find((one) => one.id !== id);
  const [element] = (await world.env.call('read', { file: FILE })).elements.filter((one) => one.id === 'e4');
  await world.env.call('write', { file: FILE, item: `${next.id}#1`, writes: [{ op: 'update', path: 'elements/e4', patch: { text: '改了' }, ifMatch: element.hash }] });
  await assert.rejects(rounds.withdraw(`${next.id}#1`), { message: '它已经动手了，收不回来。' });
  await assert.rejects(rounds.withdraw(`${next.id}#9`), { message: '这一条已经不在了。' });
});

/** 每一份没写完的：说着哪几处、写着什么。 */
const kept = (world) => world.state().drafts.map(({ anchor, others = [], text }) => [[anchor, ...others].map((one) => JSON.parse(one).quote).join(), text]);
const quotes = (thread) => [thread.location, ...thread.places ?? []].map((one) => one.text.quote);

test('说着几处：写的话、点的词跟着这几处，和只说头一处的分开；交出去每一处都存下', async (t) => {
  const world = await setUp(t, null, { many: MANY });
  world.state().writeDraft(A, '只说这一处。');
  world.now = BOTH;
  world.desk.open();
  world.desk.press(table.all.find(({ id }) => id === 'color.warm'), BOTH);
  assert.deepEqual(kept(world).sort(), [['照片', '只说这一处。'], ['照片,标题', '颜色偏暖。']].sort());
  await world.desk.submit(BOTH, '颜色偏暖。', { send: true });
  assert.deepEqual([world.desk.store.getState().wrong, world.isOpen(), kept(world)], [null, false, [['照片', '只说这一处。']]]);
  const [thread] = await world.threads();
  assert.deepEqual([quotes(thread), thread.label, world.mail.letters.length], [['照片', '标题'], '照片 等 2 处', 1]);
});

test('说着几处：没送到的话留在这几处上，原因也在；再交还是这几处；先记下的也一样', async (t) => {
  const world = await setUp(t, null, { many: MANY });
  world.now = BOTH;
  world.desk.open();
  world.state().writeDraft(A, '颜色偏暖。', BOTH.others);
  world.mail.deaf = true;
  await world.desk.submit(BOTH, '颜色偏暖。', { send: true });
  assert.match(world.desk.wrongAt(A, BOTH.others), /^没交成。/);
  assert.equal(world.desk.wrongAt(A), null, '只说头一处的那张没有这回事');
  await world.desk.submit(BOTH, '颜色偏暖。', { send: false });
  assert.deepEqual([(await world.threads()).map(quotes), kept(world)], [[['照片', '标题']], []]);
});

test('说着几处：换成别的几处，话跟着走；撤回来的话回到那几处', async (t) => {
  const world = await setUp(t, null, { many: MANY });
  world.now = ONE;
  world.desk.open();
  world.state().writeDraft(A, '颜色偏暖。');
  world.now = BOTH;
  world.desk.follow();
  assert.deepEqual(kept(world), [['照片,标题', '颜色偏暖。']]);
  world.now = { ...BOTH, name: '照片等 3 处', others: [B, C] };
  world.desk.follow();
  assert.deepEqual(kept(world), [['照片,标题,落款', '颜色偏暖。']]);
  await world.desk.submit(world.now, '颜色偏暖。', { send: true });
  const [thread] = world.state().threads;
  world.now = ONE;
  const { anchor, others } = world.comments.spotOf(thread);
  world.desk.restore(anchor, '颜色偏暖。', ['color.warm'], others);
  assert.deepEqual([world.now.others, world.isOpen(), kept(world)], [[B, C], true, [['照片,标题,落款', '颜色偏暖。']]]);
  // 小号那张：正写着的是几处，换到一处也跟着走。
  world.desk.close();
  world.state().setDraft(A, null, [B, C]);
  assert.equal(world.state().open.text, '颜色偏暖。');
  assert.equal(world.desk.turn(B), true);
  assert.deepEqual(kept(world), [['标题', '颜色偏暖。']]);
});

test('交出去的是这几处此刻的写法，话没写在底里的也一样', async (t) => {
  const now = (anchor) => JSON.stringify({ ...JSON.parse(anchor), prefix: '此刻' });
  const world = await setUp(t, null, { many: { ...MANY, now } });
  world.now = BOTH;
  world.desk.open();
  await world.desk.submit(BOTH, '帮我看看哪里能更好', { send: true });
  const { places, location } = world.asked.find(({ act }) => act === 'create').body;
  assert.deepEqual([location, ...places].map(({ text }) => [text.quote, text.prefix]), [['照片', '此刻'], ['标题', '此刻']]);
});

test('同一样东西换了个写法（同一件上点了别处）：话还是一份，点过的词跟着；没交成的原因也在，再交还是那一条', async (t) => {
  const world = await setUp(t, null, { same: (a, b) => a[0] === b[0] });
  const { desk, comments } = world;
  const words = () => world.state().drafts.map(({ anchor, text }) => [anchor, text]);
  desk.open();
  desk.press(table.all.find(({ id }) => id === 'color.warm'), HERE);
  world.now = { ...HERE, anchor: 'a2' };
  desk.follow();
  assert.deepEqual(words(), [['a2', '颜色偏暖。']]);
  assert.equal(desk.store.getState().full.anchor, 'a2');
  // 换到一样用不上它的东西上：还认得这个词是点出来的。
  world.now = THERE;
  desk.follow();
  assert.deepEqual(desk.read('颜色偏暖。', THERE).off.map(({ id }) => id), ['color.warm']);
  world.now = { ...HERE, anchor: 'a3' };
  desk.follow();
  world.mail.deaf = true;
  await desk.submit(desk.store.getState().full, '颜色偏暖。', { send: true });
  assert.match(desk.wrongAt('a4'), /^没交成。/);
  world.now = { ...HERE, anchor: 'a4' };
  desk.follow();
  assert.match(desk.wrongAt('a4'), /^没交成。/);
  world.mail.deaf = false;
  await desk.submit(desk.store.getState().full, '颜色偏暖。', { send: true });
  assert.deepEqual([(await world.threads()).length, words(), world.isOpen()], [1, [], false]);
  // 小号那张：同一件上再点一处，也还是那一份。
  comments.store.getState().setDraft('a');
  comments.store.getState().writeDraft('a', '这里。');
  assert.equal(desk.turn('a5'), true);
  assert.deepEqual(words(), [['a5', '这里。']]);
});

test('这个词现在用不上：不出；差一步的摆着说差什么；一行里都用不上就不出这一行；点过的留着、不交；自己打的当普通的话，不算点着', async (t) => {
  const asked = [];
  const off = new Set(['color.warm']);
  const world = await setUp(t, null, { useful: (id, { kind, anchor }) => { asked.push([kind, anchor]); return off.has(id) ? false : id === 'color.cool' ? '先选一块' : true; } });
  const { desk } = world;
  const shown = () => desk.rowsOf(HERE).flatMap(({ words }) => words.map(({ id }) => id));
  assert.deepEqual(['color.warm', 'color.cool', 'color.mono'].map((id) => shown().includes(id)), [false, true, true]);
  const cool = table.all.find(({ id }) => id === 'color.cool');
  assert.deepEqual([desk.answer('color.cool', HERE), desk.fits(cool, HERE), desk.read(cool.say, HERE).lit], ['先选一块', false, []], '差一步的不算能要');
  for (const { id, row } of table.all) if (row === 'color') off.add(id);
  assert.ok(!shown().some((id) => id.startsWith('color.')));
  off.clear();
  off.add('color.warm');
  assert.ok(asked.length > 0 && asked.every((one) => one.join() === 'photo,a'));
  // 自己打的：照样是一句话，交出去不带这个词。
  world.open('颜色偏暖，画面更通透。');
  assert.deepEqual([desk.read(world.text(), HERE).off, desk.read(world.text(), HERE).lit.map(({ id }) => id)], [[], ['light.clear']]);
  await world.send();
  const body = () => world.asked.findLast(({ act }) => act === 'create').body;
  assert.deepEqual([body().text, body().asks.words], ['颜色偏暖，画面更通透。', ['light.clear']]);
  // 点的时候有用，后来没用了：那一截不交。
  off.clear();
  world.open('');
  desk.press(table.all.find(({ id }) => id === 'color.warm'), HERE);
  world.state().writeDraft('a', `${world.text()}字别动。`);
  assert.deepEqual(desk.read(world.text(), HERE).off, []);
  off.add('color.warm');
  assert.deepEqual(desk.read(world.text(), HERE).off.map(({ id }) => id), ['color.warm']);
  assert.ok(shown().includes('color.warm'), '已经在话里的留着，等人拿掉');
  await world.send();
  assert.deepEqual([body().text, body().asks.words], ['字别动。', []]);
});

test('改一句说着几处的话：重新认词时说得出是哪几处', async () => {
  const thread = { id: 't', anchor: 'a', places: [{ anchor: 'b' }], label: '照片', status: 'open', messages: [{ id: 'm1', text: '颜色偏暖。', author: { kind: 'person', name: '我' }, at: '1', asks: { on: 'photo', words: ['color.warm'] } }] };
  const edits = [];
  const asks = (text, on, { anchor, others }) => table.asksIn(text, on, (id) => !(anchor === 'a' && others.join() === 'b' && id === 'color.cool'));
  const comments = createComments({ parse: (one) => one, serialize: (one) => one, label: () => '', canComment: () => true, canSendToAgent: () => true, asks });
  await comments.start({ list: async () => [thread], onChange: () => () => {}, edit: async (...all) => { edits.push(all); return thread; } });
  await comments.edit('t', 'm1', '颜色偏冷，画面更通透。');
  assert.deepEqual(edits[0][3].asks, { on: 'photo', words: ['light.clear'] });
});

test('改一句交过的话：带着词的重新认一遍；没带过的不带', async () => {
  const edits = [];
  const message = (id, more) => ({ id, text: '颜色偏暖。', author: { kind: 'person', name: '我' }, at: '1', ...more });
  const thread = { id: 't', anchor: 'a', label: '照片', status: 'open', messages: [message('m1', { asks: { on: 'photo', words: ['color.warm'] } }), message('m2')] };
  const comments = createComments({ parse: (one) => one, serialize: (one) => one, label: () => '', canComment: () => true, canSendToAgent: () => true, asks: (text, on) => table.asksIn(text, on) });
  await comments.start({ list: async () => [thread], onChange: () => () => {}, edit: async (...all) => { edits.push(all); return thread; } });
  await comments.edit('t', 'm1', '颜色偏冷。');
  await comments.edit('t', 'm2', '颜色偏冷。');
  assert.deepEqual(edits.map(([, , , options]) => options.asks), [{ on: 'photo', words: ['color.cool'] }, undefined]);
});

test('小条：留的面板采纳了就收；清单一时没到手不算采纳；上一轮采纳过的面板，不把这一轮的收掉', async () => {
  const { createStrips } = await load('editor-kit/src/ask/strips');
  const person = { author: { kind: 'person' }, text: '颜色偏暖。', asks: { on: 'whole', words: ['color.warm'] } };
  const thread = { id: 't', status: 'open', messages: [person, { author: { kind: 'agent' }, text: '好了。' }], agent: { status: 'replied' } };
  const heard = [];
  const [state, now] = [{ threads: [thread], active: null, panels: [], delivery: {} }, { round: null, panel: null, taken: false }];
  const round = (n, more) => ({ item: `t#${n}`, state: 'done', endedAt: `2026-01-0${n}T00:00:00.000Z`, before: 1, readAt: null, ...more });
  const strips = createStrips(
    { host: { comments: { store: { getState: () => state, subscribe: () => () => {} }, adapter: {}, capability: () => ({ rounds: { get: () => ({ t: now.round }), onChange: (again) => { heard.push(again); return () => {}; } } }) } } },
    { panel: () => now.panel, taken: () => now.taken, openPanel() {}, back() {} },
  );
  const see = (change) => { Object.assign(now, change); for (const again of heard) again(); return strips.shown().map(({ says }) => says.acts.join()); };
  now.round = round(1, { state: 'processing', endedAt: null });
  strips.start();
  assert.deepEqual(see({ round: round(1), panel: { id: 'p', kind: 'dials' } }), ['dials,back']);
  assert.deepEqual(see({ panel: null }), ['back'], '清单一时没到手');
  assert.deepEqual(see({ panel: { id: 'p', kind: 'dials' } }), ['dials,back'], '到手了还在');
  assert.deepEqual(see({ panel: null, taken: true }), [], '采纳了');
  see({ round: round(2, { state: 'processing', endedAt: null }) });
  assert.deepEqual(see({ round: round(2) }), ['back'], '又做了一轮，没留面板');
});

test('做完的那条：小条还在，由小条说；人动了别的、小条收了，标记照画，和别的批注一样；重开也一样', async () => {
  const { createStrips } = await load('editor-kit/src/ask/strips');
  const thread = { id: 't', status: 'open', messages: [{ author: { kind: 'person' }, text: '颜色偏暖。', asks: { on: 'photo', words: ['color.warm'] } }], agent: { status: 'replied' } };
  const heard = [], now = { state: 'processing', endedAt: null };
  const open = () => {
    const strips = createStrips(
      { store: { getState: () => ({ going: null }) }, host: { comments: { store: { getState: () => ({ threads: [thread], active: null, panels: [], delivery: {} }), subscribe: () => () => {} }, adapter: {}, capability: () => ({ rounds: { get: () => ({ t: { item: 't#1', before: 1, readAt: '1', ...now } }), onChange: (again) => { heard.push(again); return () => {}; } } }) } } },
      { panel: () => null, taken: () => false, openPanel() {}, back() {} },
    );
    strips.start();
    return strips;
  };
  const strips = open();
  assert.deepEqual([strips.shown().length, strips.bare(thread)], [1, true], '在做');
  Object.assign(now, { state: 'done', endedAt: '2026-01-01T00:00:00.000Z' });
  for (const again of heard) again();
  assert.deepEqual([strips.shown().length, strips.bare(thread)], [1, true], '刚做完');
  strips.touched();
  assert.deepEqual([strips.shown().length, strips.bare(thread)], [0, false], '小条收了');
  const again = open();
  assert.deepEqual([again.shown().length, again.bare(thread)], [0, false], '重开');
});

test('小条：补的那句没交成就让开，那条的气泡出来说；又交到了再回来', async () => {
  const { createStrips } = await load('editor-kit/src/ask/strips');
  const thread = { id: 't', status: 'open', messages: [{ author: { kind: 'person' }, text: '颜色偏暖。', asks: { on: 'whole', words: ['color.warm'] } }], agent: { status: 'replied' } };
  const heard = [];
  let state = { threads: [thread], active: null, panels: [], delivery: {} };
  const store = { getState: () => state, subscribe: (listener) => { heard.push(listener); return () => {}; } };
  const strips = createStrips(
    { store: { getState: () => ({ going: null }) }, host: { comments: { store, adapter: {}, capability: () => ({ rounds: { get: () => ({ t: { item: 't#1', state: 'processing', endedAt: null, before: null, readAt: '1' } }), onChange: () => () => {} } }) } } },
    { panel: () => null, taken: () => false, openPanel() {}, back() {} },
  );
  strips.start();
  const see = (delivery) => { const before = state; state = { ...state, delivery }; for (const one of heard) one(state, before); return [strips.shown().map(({ says }) => says.state).join(), strips.bare(thread)]; };
  assert.deepEqual(see({}), ['doing', true]);
  assert.deepEqual(see({ t: { ok: false, text: '没听到回音，先记下了' } }), ['', false]);
  assert.deepEqual(see({ t: { ok: true, text: '在做' } }), ['doing', true]);
});

/** 几条连着交出去的小条，账和清单是替身。`rounds[id]` 换了叫 `again`。 */
async function row(touch) {
  const { createStrips } = await load('editor-kit/src/ask/strips');
  const heard = [], rounds = {}, threads = [];
  const strips = createStrips(
    { store: { getState: () => ({ going: null }) }, host: { comments: { store: { getState: () => ({ threads, active: null, panels: [], delivery: {} }), subscribe: () => () => {} }, adapter: {}, capability: () => ({ rounds: { get: () => ({ ...rounds }), onChange: (run) => { heard.push(run); return () => {}; } } }) } } },
    { panel: () => null, taken: () => false, openPanel() {}, touch, back() {} },
  );
  const again = () => heard.forEach((run) => run());
  /** 说了第 `n` 句，交出去了；账另到。 */
  const say = (id, n) => {
    const said = { id: `${id}-${n}`, author: { kind: 'person' }, text: id, asks: { on: 'whole', words: ['color.warm'] } }, had = threads.findIndex((one) => one.id === id);
    if (had < 0) threads.push({ id, status: 'open', messages: [said], agent: { status: 'delivered', how: 'start' } });
    else if (!threads[had].messages.some((one) => one.id === said.id)) threads[had] = { ...threads[had], messages: [...threads[had].messages, said] };
  };
  const send = (id, n, sentAt) => {
    say(id, n);
    rounds[id] = { item: `${id}#${n}`, state: 'delivered', how: 'start', sentAt, readAt: null, endedAt: null, before: null };
    again();
  };
  strips.start();
  return { strips, threads, rounds, again, say, send, shown: () => strips.shown().map(({ thread }) => thread.id), bare: (id) => strips.bare(threads.find((one) => one.id === id)) };
}

test('手机上几句连着交出去：只留最近一排，旧的收成标记；新的收了旧的也不回来；旧的那条又交了一句，就轮到它', async () => {
  const phone = await row(true);
  phone.send('甲', 1, '2026-01-01T00:00:01Z');
  assert.deepEqual([phone.shown(), phone.bare('甲')], [['甲'], true]);
  phone.send('乙', 1, '2026-01-01T00:00:02Z');
  assert.deepEqual([phone.shown(), phone.bare('甲'), phone.bare('乙')], [['乙'], false, true], '甲画回标记');
  // 甲做完了，乙撤回了：手指底下不能忽然换成甲那一排。
  Object.assign(phone.rounds['甲'], { state: 'done', endedAt: '2026-01-01T00:00:03Z' });
  phone.again();
  assert.deepEqual(phone.shown(), ['乙']);
  phone.threads.splice(1, 1);
  phone.again();
  assert.deepEqual([phone.shown(), phone.bare('甲')], [[], false]);
  phone.send('丙', 1, '2026-01-01T00:00:04Z');
  phone.send('甲', 2, '2026-01-01T00:00:05Z');
  assert.deepEqual([phone.shown(), phone.bare('丙')], [['甲'], false], '照什么时候交的，不照清单的先后');
});

test('手机上刚交的那条账还没到手：算最近的', async () => {
  const phone = await row(true);
  phone.send('甲', 1, '2026-01-01T00:00:01Z');
  phone.say('乙', 1);
  phone.threads.reverse();
  phone.again();
  assert.deepEqual([phone.shown(), phone.bare('甲')], [['乙'], false]);
});

test('手机上账还没到手就让了位的那条：新的收了、它的账才到，也不冒回来', async () => {
  const phone = await row(true);
  phone.say('甲', 1);
  phone.again();
  phone.say('乙', 1);
  phone.again();
  assert.deepEqual(phone.shown(), ['乙']);
  phone.threads.splice(1, 1);
  phone.again();
  phone.send('甲', 1, '2026-01-01T00:00:01Z');
  assert.deepEqual([phone.shown(), phone.bare('甲')], [[], false]);
  phone.send('甲', 2, '2026-01-01T00:00:05Z');
  assert.deepEqual(phone.shown(), ['甲'], '又说了一句的才再出来');
});

test('Mac 上照旧：几条都在，最多三条', async () => {
  const mac = await row(false);
  ['甲', '乙', '丙', '丁'].forEach((id, n) => mac.send(id, 1, `2026-01-01T00:00:0${n}Z`));
  assert.deepEqual(mac.shown(), ['乙', '丙', '丁']);
});

/* ---- 交的时候人换到了别的文件 ---- */

for (const [how, heard] of [['交成了', true], ['没交成', false]]) test(`信还在路上人就换走了，后来${how}：那句话只在那条批注里，卡片里不再留一份；${heard ? '不提' : '在眼前那一页上说一次，换回来再交还是那一条'}`, async (t) => {
  const world = await setUp(t);
  world.open('颜色偏暖。');
  const letter = defer();
  world.hold.send = letter.promise;
  world.mail.deaf = !heard;
  const sent = world.send();
  await waitFor(() => world.acts().includes('send'));
  world.leave();
  letter.resolve();
  world.hold = {};
  await sent;
  await world.back();
  assert.deepEqual([world.text(), world.state().threads.map(({ messages }) => messages[0].text), world.mail.letters.length], ['', ['颜色偏暖。'], heard ? 1 : 0]);
  assert.equal(world.away.length, heard ? 0 : 1, world.away.join('；'));
  assert.deepEqual(world.said, [], '编辑器自己不再说');
  if (heard) return;
  assert.match(world.away[0], /^有话没交出去：/);
  world.mail.deaf = false;
  await world.comments.sendToAgent(world.state().threads[0].id);
  assert.deepEqual([(await world.threads()).length, world.mail.letters.length], [1, 1]);
});

test('还没听说记下没有人就换走了：话留在卡片里；其实记下了也交到了，原样再交还是那一条、那一封', async (t) => {
  const world = await setUp(t);
  world.open('颜色偏暖。');
  const written = defer();
  world.hold.create = written.promise;
  const sent = world.send();
  await waitFor(() => world.acts().includes('create'));
  world.leave();
  written.resolve();
  world.hold = {};
  await sent;
  await world.back();
  assert.deepEqual([world.text(), world.mail.letters.length, world.away], ['颜色偏暖。', 1, []]);
  world.desk.open();
  await world.send();
  assert.deepEqual([(await world.threads()).length, world.mail.letters.length, world.text(), world.isOpen()], [1, 1, '', false]);
});

test('交的时候换走，那时卡片里已经又写了别的：别的留着', async (t) => {
  const world = await setUp(t);
  world.open('颜色偏暖。');
  const letter = defer();
  world.hold.send = letter.promise;
  const sent = world.send();
  await waitFor(() => world.acts().includes('send'));
  world.state().writeDraft('a', '颜色偏暖。字再大一点。');
  world.leave();
  letter.resolve();
  world.hold = {};
  await sent;
  await world.back();
  assert.equal(world.text(), '颜色偏暖。字再大一点。');
});

test('点词：不能一起要的换掉亮着的那个；人自己打的两个都认', async (t) => {
  const { desk, state, text, open } = await setUp(t);
  const [warm, cool] = ['color.warm', 'color.cool'].map((id) => table.all.find((one) => one.id === id));
  open('字别动。');
  desk.press(warm, HERE);
  desk.press(cool, HERE);
  assert.deepEqual([text().includes(warm.say), text().includes(cool.say), text().includes('字别动')], [false, true, true]);
  state().writeDraft('a', `${warm.say}，${cool.say}。`);
  assert.deepEqual(desk.read(text(), HERE).lit.map(({ id }) => id), [warm.id, cool.id]);
});

test('小的那张换成大的：同一处，字和点过的词都在，小的收掉', async (t) => {
  const world = await setUp(t);
  const { desk, state } = world;
  const warm = table.all.find(({ id }) => id === 'color.warm');
  state().setDraft('b');
  state().writeDraft('b', '字别动。');
  desk.press(warm, THERE);
  desk.open();
  assert.deepEqual([desk.store.getState().full, state().open, world.text('b'), world.text('a')], [THERE, null, `字别动，${warm.say}。`, '']);
  assert.deepEqual(desk.read(world.text('b'), THERE).lit, [warm]);
});

test('外面一圈：点了换过去，写着的话、点过的词跟着走；那边本来有话的接在后面', async (t) => {
  const world = await setUp(t, null, { outer: ({ anchor }) => (anchor === 'a' ? { ...THERE, short: '这一段' } : null) });
  const { desk } = world;
  const warm = table.all.find(({ id }) => id === 'color.warm');
  world.open('字别动。');
  desk.press(warm, HERE);
  const out = desk.host.outer(HERE);
  assert.equal(out.short, '这一段');
  assert.equal(desk.store.getState().full.anchor, 'a', '不自己换大');
  desk.host.select(out.anchor, out.others);
  desk.follow();
  assert.deepEqual([desk.store.getState().full.anchor, world.text('a'), world.text('b')], ['b', '', `字别动，${warm.say}。`]);
  assert.deepEqual(desk.read(world.text('b'), THERE).lit, [warm]);
  assert.equal(desk.host.outer(THERE), null);
});

test('小条的「打开」：走气泡里点链接的同一条路，名字里的空格和百分号编好', async () => {
  const { createStrips } = await load('editor-kit/src/ask/strips');
  const went = [];
  const store = { getState: () => ({ threads: [], active: null, panels: [], delivery: {} }), subscribe: () => () => {} };
  const strips = createStrips({ host: { comments: { store, adapter: { openLink: (href) => went.push(href) }, capability: () => null } } }, { panel: () => null, taken: () => false, openPanel() {}, back() {} });
  const messages = [{ author: { kind: 'person' }, text: '另存一份', asks: { on: 'whole', words: [] } }, { author: { kind: 'agent' }, text: '好了', files: [{ path: '稿/新 一份 100%.md' }, { path: '二.md' }] }];
  strips.act({ thread: { id: 't', messages }, round: null, says: { state: 'done', lead: '', text: '', acts: ['open'] } }, 'open');
  assert.deepEqual(went, ['稿/新 一份 100%.md'.split('/').map(encodeURIComponent).join('/')]);
  const of = (n, path) => ({ author: { kind: 'agent' }, text: '好了', item: `t#${n}`, files: [{ path }] });
  const thread = { id: 't', messages: [messages[0], messages[0], of(2, 'b.md'), of(1, 'a.md')] };
  for (const n of [2, 1]) strips.act({ thread, round: { item: `t#${n}` }, says: { state: 'done', lead: '', text: '', acts: ['open'] } }, 'open');
  assert.deepEqual(went.slice(1), ['b.md', 'a.md'], '照小条说着的那一轮，不照最后一句');
});

test('小条上的面板：只认这一轮的，别的轮留下的不算；没记是哪一轮的照算', async () => {
  const { createShelf } = await load('editor-kit/src/ask/shelf');
  const of = (item) => createShelf({ onChange: () => () => {}, list: () => [{ id: 'p', item, controls: [{ kind: 'choice' }] }], shelf: () => ({ panels: [{ id: 'p', thread: 't', adopted: false }] }) }, () => {});
  const pick = { id: 'p', kind: 'pick' };
  assert.deepEqual([of('t#1').panelOf('t', 't#2'), of('t#2').panelOf('t', 't#2'), of(null).panelOf('t', 't#2'), of(undefined).panelOf('t', 't#2'), of('t#1').panelOf('t')], [null, pick, pick, pick, pick]);
  const { createStrips } = await load('editor-kit/src/ask/strips');
  const asked = [], opened = [];
  const person = { author: { kind: 'person' }, text: '颜色偏暖。', asks: { on: 'whole', words: [] } };
  const strips = createStrips({ host: { comments: { store: { getState: () => ({ threads: [{ id: 't', status: 'open', messages: [person] }], active: null, delivery: {} }), subscribe: () => () => {} }, adapter: {}, capability: () => ({ rounds: { get: () => ({ t: { item: 't#2', state: 'processing', endedAt: null } }), onChange: () => () => {} } }) } } },
    { panel: (...given) => { asked.push(given); return pick; }, taken: () => false, openPanel: (id) => opened.push(id), back() {} });
  strips.start();
  strips.act(strips.shown()[0], 'pick');
  assert.deepEqual([asked, opened], [[['t', 't#2'], ['t', 't#2']], ['p']]);
});
