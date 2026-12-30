// 单独点的「发给助手」和「向助手提问」带编号：回答丢了再点一次，助手不会收到两封（module-api.md 第 10 节「发给 agent」）。
// 视图的能力接真的模块和账，只有网是假的。写下那一句就发的那一路见 comment-once.test.mjs。
import assert from 'node:assert/strict';
import { join } from 'node:path';
import test from 'node:test';
import { connectComments } from '../plugin/view/host/capabilities/comments.mjs';
import { createCapabilities, resendAsk } from '../plugin/view/host/capabilities/index.mjs';
import { createNumbers } from '../plugin/view/host/numbers.mjs';
import { baselineEnv } from './support/baseline.mjs';
import { loadLib, startEnv } from './support/env.mjs';
import { failAppend, failRename } from './support/faults.mjs';
import { readLines, request, waitFor, workspaceOf } from './support/mock-coda.mjs';
import { random } from './support/random.mjs';

const lib = await loadLib();
const UNSURE = /不确定送到没有|它可能已经收到了/; // 提问的，批注的

async function setUp(t, { limit = 60 } = {}) {
  const mail = { letters: [], result: true, hold: null };
  const tell = async (_session, letter) => {
    await mail.hold;
    if (!mail.result) return { told: false };
    mail.letters.push(letter);
    return { told: true };
  };
  const world = { env: await baselineEnv(t, { tell }), mail, cut: null };
  const { id } = world.env;
  world.log = join(world.env.state, 'files', id, 'deliveries.jsonl');
  world.restart = async () => {
    await world.env.buffer.close();
    const { workspace, state } = world.env;
    world.env = await startEnv({ lib, workspace, state, threads: { s1: workspaceOf(workspace), s2: workspaceOf(workspace) }, tell });
    const { buffer } = world.env;
    t.after(() => buffer.close().catch(() => {}));
  };
  // `cut`：下一次送的下场。before 没到模块，after 做了、回答丢了，hang 做了、一直不回答，gateway 做了、桥接层回 502，{ late } 做了、等 late 完了才断。
  const real = globalThis.fetch;
  t.after(() => { globalThis.fetch = real; });
  globalThis.fetch = async (url, init = {}) => {
    const path = String(url).replace('coda-view://service/files/', '');
    const cut = /\/(send|ask)$/.test(path) ? world.cut : null;
    if (cut) world.cut = null;
    if (cut === 'before') throw new TypeError('Failed to fetch');
    const response = await request(world.env.handler, init.method ?? 'GET', `/${path}`, init.body && JSON.parse(init.body));
    await cut?.late;
    if (cut === 'after' || cut?.late) throw new TypeError('Failed to fetch');
    if (cut === 'gateway') return new Response('坏了', { status: 502 });
    if (cut === 'hang') {
      init.signal?.throwIfAborted(); // 模块答得慢，时限已经先到了
      return new Promise((_, reject) => init.signal?.addEventListener('abort', () => reject(init.signal.reason)));
    }
    return response;
  };
  world.page = () => {
    const view = connectComments({ id, session: 's1', limit });
    t.after(() => view.close());
    const lists = []; // 这一页收下的送达清单，没取到的是 null
    view.watchDeliveries((answer) => lists.push(answer));
    const { agent } = createCapabilities({ id, session: 's1', limit, numbers: view.numbers, comments: view.capability });
    return {
      view,
      send: (thread) => view.capability.sendToAgent(thread),
      ask: (text, context) => agent.send({ text, context }),
      resend: (delivery) => resendAsk({ id, session: 's1', to: 's1', delivery, limit, numbers: view.numbers }),
      /** 重看一遍送达清单，等这一页收下；给了 `row`（投递记录的一行）就等到清单里有它。 */
      async heard(row) {
        const before = lists.length;
        const has = (list) => list && [...Object.values(list.threads), list.ask].some((one) => one?.id === row.id && one.operation.id === row.operation.id && one.result === 'told');
        view.take({ type: 'deliveries' });
        await waitFor(() => (row ? lists.slice(before).some(has) : lists.length > before), '这一页收下送达清单');
      },
    };
  };
  world.thread = async (text = '看看') => (await world.env.comments.create(id, { anchor: '', label: '整块', text })).id;
  /** 人在这条下面又说了一句。 */
  world.more = (thread, text = '再大一点') => world.env.comments.reply(id, thread, text);
  world.rows = async () => (await readLines(world.log)).filter((row) => row.id);
  return world;
}

for (const cut of ['after', 'hang', 'gateway']) {
  test(`送到了、回答没到（${cut}）：说不确定；原样再点沿用编号，只有一封；听到准话以后又说了话再点、再问一次，才是另一封`, async (t) => {
    const world = await setUp(t);
    const page = world.page();
    const thread = await world.thread();
    world.cut = cut;
    await assert.rejects(page.send(thread), { code: 'unavailable', message: UNSURE });
    assert.equal(world.mail.letters.length, 1);
    assert.deepEqual((await page.send(thread)).agent, { status: 'delivered', how: 'start' });
    assert.equal(world.mail.letters.length, 1);
    await page.send(thread);
    assert.equal(world.mail.letters.length, 1, '收过了、谁也没再说话：不多一封');
    await world.more(thread);
    await page.send(thread);
    assert.equal(world.mail.letters.length, 2);

    world.cut = cut;
    const lost = await page.ask('排整齐');
    assert.equal(lost.status, 'failed');
    assert.match(lost.reason, UNSURE);
    assert.deepEqual(await page.ask('排整齐'), { status: 'queued' });
    assert.equal(world.mail.letters.length, 3);
    await page.ask('排整齐');
    assert.equal(world.mail.letters.length, 4);
    const rows = await world.rows();
    assert.deepEqual(rows.map((row) => typeof row.operation.id), ['string', 'string', 'string', 'string']);
    assert.equal(new Set(rows.map((row) => row.operation.id)).size, 4);
  });
}

test('没到模块就断了：再点照送', async (t) => {
  const world = await setUp(t);
  const page = world.page();
  const thread = await world.thread();
  world.cut = 'before';
  await assert.rejects(page.send(thread), { message: UNSURE });
  await page.send(thread);
  assert.equal(world.mail.letters.length, 1);
});

test('送达清单先说送到了，那次的回答才断：说不确定，再点还是那一封；听到准话以后再点才是有意再发', async (t) => {
  const world = await setUp(t, { limit: 5000 });
  const page = world.page();
  const thread = await world.thread();
  const ways = [
    [() => page.send(thread).then(() => '送到了', (error) => error.message), () => world.more(thread)],
    [() => page.ask('排整齐').then(({ reason }) => reason ?? '送到了'), () => {}],
  ];
  for (const [go, more] of ways) {
    const [before, { length }] = [world.mail.letters.length, await world.rows().catch(() => [])];
    const late = Promise.withResolvers();
    world.cut = { late: late.promise };
    const first = go();
    await waitFor(async () => (await world.rows().catch(() => [])).length > length);
    const row = (await world.rows()).at(-1);
    await page.heard(row);
    late.resolve();
    assert.match(await first, UNSURE);
    await page.heard(row);
    assert.equal(await go(), '送到了');
    assert.equal(world.mail.letters.length, before + 1);
    await more();
    assert.equal(await go(), '送到了');
    assert.equal(world.mail.letters.length, before + 2);
  }
});

test('没送到的不算送过：同一个编号再来照送；模块说了没送到是准话，照实说，换新编号', async (t) => {
  const world = await setUp(t);
  const page = world.page();
  const thread = await world.thread();
  world.mail.result = false;
  world.cut = 'after';
  await assert.rejects(page.send(thread), { message: UNSURE });
  await assert.rejects(page.send(thread), { message: '这个会话归档了，换一个。' });
  const [first, second] = await world.rows();
  assert.equal(first.operation.id, second.operation.id);
  world.mail.result = true;
  await page.send(thread);
  assert.equal(world.mail.letters.length, 1);
  assert.notEqual((await world.rows()).at(-1).operation.id, first.operation.id);
});

test('送到了、没能记进批注账：照模块的原话说；再点只补记，不再送', async (t) => {
  const world = await setUp(t);
  const page = world.page();
  const thread = await world.thread();
  const undo = failRename(join(world.env.state, 'files', world.env.id, 'comments.json'));
  t.after(undo);
  await assert.rejects(page.send(thread), { message: /已送达/ });
  undo();
  assert.deepEqual((await page.send(thread)).agent, { status: 'delivered', how: 'start' });
  assert.equal(world.mail.letters.length, 1);
});

test('重发没送到的提问：回答丢了再点一次，也只有一封', async (t) => {
  const world = await setUp(t);
  const page = world.page();
  world.mail.result = false;
  await page.ask('排整齐');
  world.mail.result = true;
  const [{ id }] = await world.rows();
  world.cut = 'after';
  await assert.rejects(page.resend(id));
  await page.resend(id);
  assert.equal(world.mail.letters.length, 1);
});

test('提问的字一样、选着的东西换了：是另一次，照送', async (t) => {
  const world = await setUp(t);
  const page = world.page();
  world.cut = 'after';
  await page.ask('改大', { selected: ['e3'] });
  await page.ask('改大', { selected: ['e4'] });
  assert.equal(world.mail.letters.length, 2);
});

test('同一个编号：正在送的等它；重启以后照记录认；人又说了话、换了收件人的照送；不带编号照旧，行上没有这个键', async (t) => {
  const world = await setUp(t);
  const { id } = world.env;
  const thread = await world.thread();
  const send = (options) => world.env.comments.send(id, thread, { session: 's1', ...options });
  const ask = (options) => world.env.comments.ask(id, { session: 's1', request: { text: '排整齐' }, ...options });
  let go;
  world.mail.hold = new Promise((resolve) => (go = resolve));
  const flying = [send({ operation: 'a' }), send({ operation: 'a' }), ask({ operation: 'b' }), ask({ operation: 'b' })];
  setTimeout(go, 30);
  await Promise.all(flying);
  assert.equal(world.mail.letters.length, 2);
  await world.restart();
  await send({ operation: 'a' });
  await ask({ operation: 'b' });
  assert.equal(world.mail.letters.length, 2);
  await send({ operation: 'a', to: 's2' });
  await ask({ operation: 'b', to: 's2' });
  assert.equal(world.mail.letters.length, 4);
  await world.env.comments.reply(id, thread, '再大一点');
  await send({ operation: 'a' });
  assert.equal(world.mail.letters.length, 5);
  assert.match(world.mail.letters.at(-1), /再大一点/);
  for (const text of ['再亮一点', '再暖一点']) {
    await world.more(thread, text);
    await send();
  }
  await ask();
  assert.equal(world.mail.letters.length, 8);
  assert.ok((await world.rows()).slice(-3).every((row) => !('operation' in row)));
  for (const go of [send, ask]) await assert.rejects(go({ operation: '不合法 的' }), { code: 'invalid' });
});

test('送到了又被撤回：同一个编号再来照送一封新的', async (t) => {
  const world = await setUp(t);
  const { id } = world.env;
  const thread = await world.thread();
  const send = () => world.env.comments.send(id, thread, { session: 's1', operation: 'a' });
  await send();
  await world.env.comments.withdraw(id, { session: 's1', item: `${thread}#1` });
  await send();
  assert.equal(world.mail.letters.length, 2);
  assert.match(world.mail.letters[1], new RegExp(`${thread}#2`));
  await send();
  assert.equal(world.mail.letters.length, 2);
});

test('那一行写不进、两个画面的两个编号并成了一封：这个进程里照样认得', async (t) => {
  const world = await setUp(t);
  const { id } = world.env;
  const thread = await world.thread();
  const undo = failAppend(world.log);
  t.after(undo);
  const send = (operation) => world.env.comments.send(id, thread, { session: 's1', operation });
  const ask = () => world.env.comments.ask(id, { session: 's1', operation: 'c', request: { text: '排整齐' } });
  await Promise.all([send('a'), send('b')]);
  await ask();
  assert.equal(world.mail.letters.length, 2);
  await send('a');
  await send('b');
  await ask();
  assert.equal(world.mail.letters.length, 2);
});

test('编号跟着人这一次点：听到准话前同一样沿用，不同样的各是各的', async () => {
  const numbers = createNumbers();
  const lost = Object.assign(new Error('断了'), { unknown: true });
  const used = [];
  const go = (what, error, given) => numbers.send(what, async (operation) => {
    used.push(operation);
    if (error) throw error;
  }, given).catch(() => {});
  await go('甲', lost);
  await go('乙', lost);
  await go('甲', Object.assign(new Error('写成以后才出错'), { code: 'internal', said: true }));
  await go('甲');
  await go('甲');
  await go('乙', lost, '给的');
  await go('乙');
  assert.equal(used[0], used[2]);
  assert.equal(used[0], used[3]);
  assert.notEqual(used[0], used[1]);
  assert.notEqual(used[0], used[4]);
  assert.deepEqual(used.slice(5), ['给的', '给的'], '上一次用的是哪个就沿用哪个');
});

test('随机：断网、挂住、没送到、写不进记录、重启、撤回，乱点：提问每有意送一次、批注每说一句，最多一封；说送到了的一定有', async (t) => {
  const seeds = Number(process.env.SEND_SEEDS ?? 10);
  const from = Number(process.env.SEND_FROM ?? 1);
  for (let seed = from; seed < from + seeds; seed += 1) {
    const { next, int, pick } = random(seed);
    const world = await setUp(t, { limit: 15 });
    const { id } = world.env;
    const pages = [world.page(), world.page()];
    const threads = [await world.thread('甲句'), await world.thread('乙句')];
    const story = [];
    const since = new Map(); // 提问：第几页、问什么 → 上一次听到准话以后它送到了几封
    const got = [0, 0]; // 批注：最后那句话（或撤回）以后送到了几封，不分是哪一页点的
    let undo = null;
    for (let step = 0; step < 25; step += 1) {
      const what = next();
      if (what < 0.7) {
        const [at, thing] = [int(2), int(4)];
        const key = `${at} ${thing}`;
        world.mail.result = next() < 0.85;
        world.cut = pick([null, null, 'before', 'after', 'after', 'hang', 'gateway']);
        story.push(`第 ${at} 页点 ${thing}，${world.cut}${world.mail.result ? '' : '，归档'}`);
        if (thing < 2 && next() < 0.4) {
          story.push('先又说了一句');
          await world.more(threads[thing], `第 ${step} 步说的`);
          got[thing] = 0;
        }
        const before = world.mail.letters.length;
        const twice = next() < 0.2; // 连点两下
        const go = () => (thing < 2 ? pages[at].send(threads[thing]).then(() => true, (error) => (UNSURE.test(error.message) ? null : false))
          : pages[at].ask(`问 ${thing}`).then(({ status, reason }) => (status === 'queued' ? true : UNSURE.test(reason) ? null : false)));
        const look = !undo && next() < 0.3 ? pages[at].heard() : null; // 路上清单先到了
        const ends = await Promise.all(twice ? [go(), go()] : [go()]);
        await look;
        const sent = (thing < 2 ? got[thing] : since.get(key)?.sent ?? 0) + world.mail.letters.length - before;
        assert.ok(sent <= 1, `种子 ${seed}：${story.join('；')}\n送了 ${sent} 封`);
        if (ends.includes(true)) assert.equal(sent, 1, `种子 ${seed}：${story.join('；')}\n说送到了，却没有`);
        if (thing < 2) got[thing] = sent;
        // 有一下听到了准话，这一次就了结了。
        else if (ends.some((end) => end !== null)) since.delete(key);
        else since.set(key, { sent });
      } else if (what < 0.8) {
        const at = int(2);
        story.push(`第 ${at} 页看清单`);
        if (undo) continue;
        await pages[at].heard();
      } else if (what < 0.88) {
        const thread = pick(threads);
        const { items } = await world.env.comments.items(id);
        const last = items.filter((one) => one.thread === thread).at(-1);
        if (last?.state !== 'delivered') continue;
        story.push(`撤回 ${threads.indexOf(thread)}`);
        await world.env.comments.withdraw(id, { session: 's1', item: last.item });
        got[threads.indexOf(thread)] = 0; // 撤回了就是没交，再点要送
      } else if (undo) {
        undo();
        undo = null;
        story.push('记录写得进了');
      } else if (what < 0.94) {
        story.push('记录写不进');
        undo = failAppend(world.log);
      } else if ((await world.rows().catch(() => [])).filter((row) => row.result === 'told').length === world.mail.letters.length) {
        // 写不进又重启是补不上的那一处：只在记录齐全时重启。
        story.push('重启');
        await world.restart();
      }
    }
    undo?.();
  }
});
