// 网页卡片的起跑记录（plugin/lib/frames.mjs）：跑之前记一笔，稳定了划掉；没划掉的那张下次先不跑。
// 前面是一条条的规矩，中间经服务走一遍（挂着的连接断开时怎么认），最后把编辑器那一侧（editor-kit 的 frame/start.ts）接上来随机地开板、关板、卡死、强退。
import assert from 'node:assert/strict';
import { readFile, mkdir, writeFile, stat } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';
import { createBuffer } from '../plugin/lib/buffer.mjs';
import { AGAIN_MS, ALIVE_MS, FRAMES_FILE, GRACE_MS, createFrames } from '../plugin/lib/frames.mjs';
import { createComments } from '../plugin/lib/comments.mjs';
import { filesHandler } from '../plugin/lib/service.mjs';
import { editorSource } from './support/editor.mjs';
import { readJson, request, setup, sleep, tempDir, waitFor } from './support/mock-coda.mjs';
import { random } from './support/random.mjs';

const { ASK_MS, LOAD_MS, PULSE_MS, WATCH_MS, createStarter } = await editorSource()('editor-kit/src/frame/start');
const { pageKey } = await editorSource()('editor-kit/src/frame/key');
const [A, B] = ['pageaaaa', 'pagebbbb'];
const [X, Y, Z] = ['cardxxxx', 'cardyyyy', 'cardzzzz'];
const GO = { go: true };
const HELD = { go: false };

/** 一本记录和它的钟；`again()` 是模块重启：同一个目录，内存里的都没了。没写 `turn` 的话按先后编号，要摆先后的自己写。 */
async function book() {
  const state = await tempDir('coda-artifacts-cards-');
  const clock = { now: 1_000_000 };
  let turn = 0;
  const make = () => {
    const cards = createFrames({ state, now: () => clock.now });
    return { ...cards, start: (one) => cards.start({ turn: ++turn, ...one }), watch: (one) => cards.watch({ turn: ++turn, ...one }) };
  };
  const file = join(state, FRAMES_FILE);
  return { state, clock, file, cards: make(), again: make, saved: () => readJson(file) };
}

test('跑之前先写进盘才答可以跑；稳定以后划掉，下次照常跑', async () => {
  const { cards, saved, again } = await book();
  assert.deepEqual(await cards.start({ run: A, key: X }), GO);
  assert.equal((await saved()).runs[A].starting, X, '答可以跑的时候，那一笔已经在盘上');
  await cards.watch({ run: A, watching: [X] });
  assert.deepEqual((await saved()).runs[A].watching, [X]);
  await cards.watch({ run: A, watching: [] });
  assert.deepEqual(await saved(), { v: 1, runs: {}, stuck: {} });
  assert.deepEqual(await again().start({ run: B, key: X }), GO);
});

test('上次没划掉的先不跑，重启以后也认得；只怪正在起跑的那张；「仍要运行」清掉', async () => {
  const { clock, cards, again, saved } = await book();
  await cards.start({ run: A, key: X });
  await cards.watch({ run: A, watching: [X] });
  await cards.start({ run: A, key: Y, watching: [X] });
  clock.now += GRACE_MS;
  const next = again();
  assert.deepEqual(await next.start({ run: B, key: Y }), HELD);
  assert.deepEqual(await next.start({ run: B, key: X }), GO, '在观察的那张不受连累');
  await next.watch({ run: B, watching: [] });
  assert.deepEqual(await next.start({ run: B, key: Y, force: true }), GO);
  await next.watch({ run: B, watching: [] });
  assert.deepEqual((await saved()).stuck, {});
  assert.deepEqual(await next.start({ run: A, key: Y }), GO, '跑稳过一次就不再拦');
});

test('一页自己还在说话就没卡死：隔了很久才又来问、才说起来了、才说稳了，都不怪它；别的页来问时它没声，照样先不跑', async () => {
  const { clock, cards, saved } = await book();
  const after = (what) => { clock.now += 2 * GRACE_MS; return what(); };
  await cards.start({ run: A, key: X });
  assert.deepEqual(await after(() => cards.start({ run: A, key: X })), GO, '同一样再问一次');
  await after(() => cards.watch({ run: A, watching: [X] }));
  assert.deepEqual(await after(() => cards.start({ run: A, key: Y, watching: [X] })), GO);
  await after(() => cards.watch({ run: A, watching: [] }));
  assert.deepEqual(await saved(), { v: 1, runs: {}, stuck: {} });
  await cards.start({ run: A, key: X });
  assert.deepEqual(await after(() => cards.start({ run: B, key: X })), HELD);
});

test('升级：只有卡片时记下的（cards.json），卡死过的、没划掉的都还认得', async () => {
  const { state, clock, cards } = await book();
  const old = { v: 1, runs: { [A]: { at: clock.now - GRACE_MS, turn: 3, starting: X, watching: [] } }, stuck: { [Y]: clock.now - 86_400_000 } };
  await writeFile(join(state, 'cards.json'), JSON.stringify(old));
  assert.deepEqual([await cards.start({ run: B, key: X }), await cards.start({ run: B, key: Y }), await cards.start({ run: B, key: Z })], [HELD, HELD, GO]);
});

test('起来以后才卡的：分不清是谁，在观察的几张都先不跑（已知限制）', async () => {
  const { clock, cards } = await book();
  await cards.start({ run: A, key: X });
  await cards.watch({ run: A, watching: [X, Y] });
  clock.now += GRACE_MS;
  assert.deepEqual([await cards.start({ run: B, key: X }), await cards.start({ run: B, key: Y }), await cards.start({ run: B, key: Z })], [HELD, HELD, GO]);
});

test('一页说的话按先后认：晚到的早话盖不掉正在起跑的，也划不掉它，模块重启过也一样', async () => {
  const { clock, cards, again, saved } = await book();
  assert.deepEqual(await cards.start({ run: A, turn: 3, key: Y }), GO);
  for (const one of [cards, again()]) {
    assert.deepEqual(await one.start({ run: A, turn: 1, key: X }), { go: false, late: true });
    assert.deepEqual(await one.start({ run: A, turn: 1, key: X, force: true }), { go: false, late: true }, '人点过「仍要运行」的那句也一样');
    await one.watch({ run: A, turn: 2, watching: [Z] });
    await one.watch({ run: A, turn: 2, watching: [] });
    assert.equal((await saved()).runs[A].starting, Y);
  }
  assert.deepEqual(await cards.start({ run: B, turn: 1, key: X }), GO, '各页编各页的号');
  await cards.watch({ run: B, turn: 2, watching: [] });
  clock.now += GRACE_MS;
  const next = again();
  assert.deepEqual([await next.start({ run: B, key: Y }), await next.start({ run: B, key: X })], [HELD, GO], '拦下的是真卡死的那张，没跑过的照跑');
});

test('那一行划掉以后，更早的话才到也不算：说稳了划掉的、连接断开划掉的都一样；后说的照常', async () => {
  const { cards, saved } = await book();
  await cards.start({ run: A, turn: 1, key: X });
  await cards.watch({ run: A, turn: 4, watching: [] });
  assert.deepEqual(await cards.start({ run: A, turn: 2, key: Y }), { go: false, late: true });
  await cards.watch({ run: A, turn: 3, watching: [X] });
  assert.deepEqual((await saved()).runs, {});
  assert.deepEqual(await cards.start({ run: A, turn: 7, key: Y }), GO);
  await cards.gone(A);
  await cards.watch({ run: A, turn: 6, watching: [X] });
  assert.deepEqual((await saved()).runs, {});
  assert.deepEqual(await cards.start({ run: A, turn: 8, key: Y }), GO);
});

test('几块板同时开着互不相盖；别的页正在起跑同一张时先等，隔半秒问一次，它稳了就能跑', async () => {
  const { clock, cards, saved } = await book();
  await Promise.all([cards.start({ run: A, key: X }), cards.start({ run: B, key: Y })]);
  assert.deepEqual(Object.entries((await saved()).runs).map(([run, one]) => [run, one.starting]).sort(), [[A, X], [B, Y]]);
  await cards.watch({ run: A, watching: [] });
  assert.deepEqual(Object.keys((await saved()).runs), [B], '一页划掉自己的，不动别页的');
  clock.now += 4000;
  assert.deepEqual(await cards.start({ run: A, key: Y }), { go: false, wait: AGAIN_MS });
  clock.now += GRACE_MS - 4000 - 100;
  assert.deepEqual(await cards.start({ run: A, key: Y }), { go: false, wait: 100 }, '快到算它卡死的那一刻，不多等');
  await cards.watch({ run: B, watching: [] });
  assert.deepEqual(await cards.start({ run: A, key: Y }), GO);
});

test('别的页已经载入、只是还在观察：不用等，当场就能跑；它早没声了才等', async () => {
  const { clock, cards, saved, again } = await book();
  await cards.start({ run: A, key: X });
  await cards.watch({ run: A, watching: [X] });
  assert.deepEqual(await cards.start({ run: B, key: X }), GO, '头一页刚载入完');
  assert.deepEqual(Object.keys((await saved()).runs).sort(), [A, B], '两页各记各的');
  await cards.watch({ run: B, watching: [] });
  // 头一页没声了，多半是起来以后才卡的：先等，到时候就拦。
  clock.now += ALIVE_MS;
  assert.deepEqual(await cards.start({ run: B, key: X }), { go: false, wait: AGAIN_MS });
  await cards.pulse({ run: A });
  assert.deepEqual(await cards.start({ run: B, key: X }), GO, '又报了到');
  // 两页一起卡死：重启以后哪一页都先不跑。
  clock.now += GRACE_MS;
  const next = again();
  assert.deepEqual([await next.start({ run: 'pagecccc', key: X }), await next.start({ run: 'pagedddd', key: X })], [HELD, HELD]);
});

test('一笔里起跑几样：卡死了几样都拦，碰到其中一样就先别跑；人点着跑了哪样就放哪样，稳了一起划掉', async () => {
  const { clock, cards, saved, again } = await book();
  const both = 'bothxxxx';
  assert.deepEqual(await cards.start({ run: A, key: both, each: [X, Y] }), GO);
  assert.deepEqual((await saved()).runs[A].each, [X, Y]);
  assert.deepEqual(await cards.start({ run: B, key: 'bothyyyy', each: [Y, Z] }), { go: false, wait: AGAIN_MS }, '别的页正在起跑其中一样：等');
  assert.deepEqual(await cards.start({ run: B, key: Z }), GO, '一样都不沾的不用等');
  await cards.watch({ run: B, watching: [] });
  clock.now += GRACE_MS;
  const next = again();
  assert.deepEqual(await next.start({ run: B, key: 'bothyyyy', each: [Y, Z] }), HELD);
  assert.deepEqual(await next.start({ run: B, key: X }), HELD, '单独来也认得');
  assert.deepEqual(await next.start({ run: B, key: both }), GO, 'key 只是那一笔的名字，不怪它');
  assert.deepEqual(await next.start({ run: B, key: both, each: [Y], force: true }), GO);
  await next.watch({ run: B, watching: [] });
  assert.deepEqual(Object.keys((await saved()).stuck), [X]);
  assert.deepEqual(await next.start({ run: B, key: both, each: [Y, Z] }), GO);
  await next.watch({ run: B, watching: [] });
  assert.deepEqual((await saved()).runs, {});
  for (const each of [[], 'cardxxxx', ['短'], Array(201).fill(X)]) await assert.rejects(next.start({ run: B, key: both, each }), { code: 'invalid' });
});

test('页面没了：刚报过到的是好好关掉的，早没声的是卡死的', async () => {
  const { clock, cards, saved } = await book();
  await cards.start({ run: A, key: X });
  clock.now += 3000;
  await cards.pulse({ run: A });
  clock.now += ALIVE_MS - 1;
  await cards.gone(A);
  assert.deepEqual(await saved(), { v: 1, runs: {}, stuck: {} });
  await cards.start({ run: A, key: X });
  clock.now += ALIVE_MS;
  await cards.gone(A);
  assert.deepEqual(Object.keys((await saved()).stuck), [X]);
  await cards.gone(B); // 没有这一页：什么也不做
});

test('认的是内容的指纹：一样的认得，改一个字就是新的一张；盘上只有指纹、编号和时间', async () => {
  const html = '<title>机密标题</title><p>机密正文</p><script>while(true){}</script>';
  assert.equal(pageKey(html), pageKey(`${html}`));
  assert.notEqual(pageKey(html), pageKey(`${html} `));
  const keys = new Set(Array.from({ length: 5000 }, (_, n) => pageKey(`<p>${n}</p>`)));
  assert.equal(keys.size, 5000);
  const { clock, cards, file } = await book();
  for (const one of ['', html, '🙂'.repeat(8192)]) assert.deepEqual(await cards.start({ run: A, key: pageKey(one) }), GO, '指纹是模块收的样子');
  await cards.start({ run: A, key: pageKey(html) });
  clock.now += GRACE_MS;
  assert.deepEqual(await cards.start({ run: B, key: pageKey(html) }), HELD);
  assert.deepEqual(await cards.start({ run: B, key: pageKey(html.replace('true', 'false')) }), GO);
  assert.match(await readFile(file, 'utf8'), /^[\x20-\x7e]*\n$/);
});

test('记录坏了当没有；写不进盘照实报错，不答可以跑；参数不对不收', async () => {
  for (const bad of ['{坏', '[]', 'null', '{"runs":[1],"stuck":{"cardxxxx":"x"}}', '{"runs":{"pageaaaa":{"at":1,"turn":1,"starting":3,"watching":[]}},"stuck":7}']) {
    const { cards, file } = await book();
    await writeFile(file, bad);
    assert.deepEqual(await cards.start({ run: A, key: X }), GO, bad);
  }
  const { cards, file } = await book();
  await mkdir(file); // 那个名字上是个目录：读不成，也写不进
  await assert.rejects(cards.start({ run: A, key: X }), { code: 'unavailable' });
  for (const wrong of [{ run: 'x', key: X }, { run: A, key: '../../x' }, { run: A }, { run: A, key: X, watching: 'cardxxxx' }, { run: A, key: X, watching: [1] }, ...[undefined, 0, 1.5, '1'].map((turn) => ({ run: A, key: X, turn }))]) await assert.rejects((await book()).cards.start(wrong), { code: 'invalid' });
  await assert.rejects(cards.watch({ run: A, turn: undefined }), { code: 'invalid' });
});

test('卡住过的最多记 200 张，留新的', async () => {
  const { cards, file, saved } = await book();
  const stuck = Object.fromEntries(Array.from({ length: 205 }, (_, n) => [`card${String(n).padStart(4, '0')}`, n]));
  await writeFile(file, JSON.stringify({ v: 1, runs: {}, stuck }));
  await cards.start({ run: A, key: X });
  const kept = (await saved()).stuck;
  assert.deepEqual([Object.keys(kept).length, 'card0004' in kept, 'card0005' in kept], [200, false, true]);
});

/* ---- 经服务 ---- */

async function service(t) {
  const env = await setup();
  const buffer = createBuffer({ host: env.mock.host, state: env.state, writeDelayMs: 60_000, idleMs: 60_000, heartbeatMs: 60_000, watchDelayMs: 20 });
  t.after(() => buffer.close());
  const handler = filesHandler(buffer, createComments({ host: env.mock.host, state: env.state, buffer }), env.state);
  const ask = async (method, path, body, options) => {
    const response = await request(handler, method, path, body, options);
    return [response.status, await response.json()];
  };
  const [, { id }] = await ask('POST', '/open', { session: 's1', path: 'board.board.json' });
  /** 往板上放一张网页卡片，回答起跑要带的 { file, card, key }。 */
  const card = async (name, html) => {
    const [status] = await ask('POST', `/files/${id}/write`, { writes: [{ op: 'set', path: `elements/${name}`, data: { type: 'html', x: 0, y: 0, w: 300, h: 200, html } }] });
    assert.equal(status, 200);
    return { file: id, card: name, key: pageKey(html) };
  };
  return { ...env, handler, ask, id, card, saved: () => readJson(join(env.state, FRAMES_FILE)) };
}
/** 可以跑：带着地址。 */
const went = ([status, { go, path }]) => assert.deepEqual([status, go, typeof path], [200, true, 'string']);

test('服务：挂着的连接一断，刚报过到的划掉，早没声的记成卡住过', async (t) => {
  const { handler, ask, card, saved } = await service(t);
  const [one, two] = [await card('one', '<p>一</p>'), await card('two', '<p>二</p>')];
  const hold = async (run) => {
    const line = new AbortController();
    const response = await request(handler, 'GET', `/frames/hold/${run}`, undefined, { signal: line.signal });
    assert.equal((await response.body.getReader().read()).done, false, '一连上就有第一行');
    return line;
  };
  went(await ask('POST', '/frames/start', { ...one, run: A, turn: 1 }));
  went(await ask('POST', '/frames/start', { ...two, run: B, turn: 1 }));
  const [good, stuck] = [await hold(A), await hold(B)];
  await sleep(ALIVE_MS + 50);
  assert.deepEqual(await ask('POST', '/frames/pulse', { run: A }), [200, {}]);
  good.abort();
  stuck.abort();
  await waitFor(async () => Object.keys((await saved()).runs).length === 0, '两页的都了结');
  assert.deepEqual(Object.keys((await saved()).stuck), [two.key]);
  assert.deepEqual(await ask('POST', '/frames/start', { ...two, run: A, turn: 2 }), [200, HELD]);
});

test('服务：起跑记录写不进时卡片答错误，白板照样打得开、存得下', async (t) => {
  const { state, ask, card } = await service(t);
  const one = await card('one', '<p>一</p>');
  await mkdir(join(state, FRAMES_FILE));
  const [status, { error }] = await ask('POST', '/frames/start', { ...one, run: A, turn: 1 });
  assert.deepEqual([status >= 500, error.code], [true, 'unavailable']);
  const [opened, { id }] = await ask('POST', '/open', { session: 's1', path: 'board.board.json' });
  assert.equal(opened, 200);
  assert.equal((await ask('GET', `/files/${id}/snapshot`))[0], 200);
  assert.equal((await ask('POST', `/files/${id}/write`, { writes: [{ op: 'delete', path: 'elements/e8' }] }))[0], 200);
  assert.equal((await ask('POST', '/frames/start', { ...one, run: '../x', turn: 1 }))[0], 400);
  assert.equal((await stat(join(state, FRAMES_FILE))).isDirectory(), true);
});

/* ---- 两侧接在一起 ---- */

/** 假钟、真的盘：`pass(ms)` 往前走，到点的依次叫；叫之前等问模块的（`during`）都有了回答。 */
function ticking() {
  let now = 1_000_000;
  let going = 0;
  const timers = new Set();
  const settle = async () => {
    for (let quiet = 0; quiet < 3;) {
      await new Promise((done) => setImmediate(done));
      quiet = going === 0 ? quiet + 1 : 0;
    }
  };
  return {
    now: () => now,
    setTimeout(callback, ms) {
      const timer = { at: now + ms, callback };
      timers.add(timer);
      return timer;
    },
    clearTimeout: (timer) => timers.delete(timer),
    during(asked) {
      going += 1;
      return asked.finally(() => { going -= 1; });
    },
    async pass(ms) {
      const end = now + ms;
      for (;;) {
        await settle();
        const due = [...timers].filter(({ at }) => at <= end).sort((a, b) => a.at - b.at)[0];
        if (!due) break;
        timers.delete(due);
        now = Math.max(now, due.at);
        due.callback();
      }
      now = end;
    },
  };
}

/** 真的一页接真的记录：第一句 `name` 扣在路上，`arrive()` 才到模块那里；`hang()` 以后这一页什么也不再做。 */
async function heldUp(name) {
  const state = await tempDir('coda-artifacts-cards-');
  const clock = ticking();
  const cards = createFrames({ state, now: clock.now });
  const told = [];
  let arrive = null;
  let hung = false;
  const send = async (what, body) => {
    if (what === name && !arrive) await new Promise((done) => { arrive = done; });
    return clock.during(cards[what](body));
  };
  const host = { here: 'yes', start: async (body) => ({ ...(await send('start', body)), url: '框' }), watch: (body) => send('watch', body), pulse: (body) => cards.pulse(body), hold: () => () => {} };
  const starter = createStarter({ host: async () => host, run: A, clock: { ...clock, setTimeout: (callback, ms) => clock.setTimeout(() => hung || callback(), ms) }, tell: (key, said) => told.push(`${key} ${said?.how}`) });
  return { cards, clock, starter, told, want: (key) => starter.want(key, key, () => ({})), hang: () => { hung = true; }, arrive: () => arrive(), rows: async () => (await readJson(join(state, FRAMES_FILE))).runs };
}

test('起跑那一句等过了头、后面的已经起跑它才到：记着的还是后面那张，卡死了拦的也是它', async () => {
  const { cards, clock, told, want, hang, arrive, rows } = await heldUp('start');
  want(X);
  want(Y);
  await clock.pass(ASK_MS);
  assert.deepEqual(told, [`${X} offline`, `${Y} go`]);
  hang();
  arrive();
  await clock.pass(0);
  assert.equal((await rows())[A].starting, Y);
  await clock.pass(GRACE_MS);
  assert.deepEqual([await cards.start({ run: B, turn: 1, key: Y }), await cards.start({ run: B, turn: 2, key: X })], [HELD, GO]);
});

test('说在观察谁的那一句晚到：盖不掉正在起跑的', async () => {
  const { cards, clock, starter, told, want, hang, arrive, rows } = await heldUp('watch');
  want(X);
  await clock.pass(0);
  starter.loaded(X);
  await clock.pass(ASK_MS);
  want(Y);
  await clock.pass(0);
  assert.deepEqual(told, [`${X} go`, `${Y} go`]);
  hang();
  arrive();
  await clock.pass(0);
  assert.equal((await rows())[A].starting, Y);
  await clock.pass(GRACE_MS);
  assert.deepEqual([await cards.start({ run: B, turn: 1, key: Y }), await cards.start({ run: B, turn: 2, key: X })], [HELD, GO]);
});

/** 真的一页接真的记录，`embed(次数)` 是模块记下以后向客户端要地址那一步，抛错就是要不到。另一页问 `asks(key)`：过了多久才答可以跑。 */
async function realPage(embed = () => '框') {
  const state = await tempDir('coda-artifacts-cards-');
  const clock = ticking();
  const cards = createFrames({ state, now: clock.now });
  const told = [];
  let n = 0;
  const host = {
    here: 'yes', watch: (body) => clock.during(cards.watch(body)), pulse: (body) => cards.pulse(body), hold: () => () => {},
    start: async (body) => {
      const answer = await clock.during(cards.start(body));
      return answer.go ? { ...answer, url: await embed((n += 1)) } : answer;
    },
  };
  const starter = createStarter({ host: async () => host, run: A, clock, tell: (key, said) => told.push(`${key} ${said?.how}`) });
  return { cards, clock, starter, told, want: (key) => starter.want(key, key, () => ({})), book: () => readJson(join(state, FRAMES_FILE)) };
}
const NOTHING = { v: 1, runs: {}, stuck: {} };

test('模块记下了、向客户端要地址那一步抛了错：马上划掉，账上没有它在起跑；别的卡死了怪不到它', async () => {
  const { cards, clock, told, want, book } = await realPage((n) => { if (n === 1) throw new Error('要不到地址'); return '框'; });
  want(X);
  await clock.pass(0);
  assert.deepEqual([told, await book()], [[`${X} offline`], NOTHING], '一毫秒都没过就划掉了');
  // 过一会儿自己再试，这回要到了；好好的那张照样算在起跑。
  await clock.pass(1000);
  assert.deepEqual([told.at(-1), (await book()).runs[A].starting], [`${X} go`, X]);
  assert.deepEqual(await cards.start({ run: B, turn: 1, key: Y }), GO);
});

test('框一直没动静、地址取不到内容：放弃以后账上都没有它', async () => {
  const quiet = await realPage();
  quiet.want(X);
  await quiet.clock.pass(LOAD_MS * 2 + 300);
  assert.deepEqual((await quiet.book()).runs[A].watching, [X], '最后一次当它起来了，照样看五秒');
  await quiet.clock.pass(WATCH_MS);
  assert.deepEqual([quiet.told.filter((one) => one.endsWith('go')).length, await quiet.book()], [2, NOTHING], '重新要过一个地址，还是没有');
  const empty = await realPage();
  empty.want(X);
  for (let n = 0; n < 3; n += 1) {
    await empty.clock.pass(0);
    empty.starter.empty(X);
    await empty.clock.pass(2000);
  }
  assert.deepEqual([empty.told.at(-1), await empty.book()], [`${X} empty`, NOTHING]);
});

test('等过了头才答可以跑：没人跑的那一笔划掉', async () => {
  let late;
  const { cards, clock, told, want, book } = await realPage(() => new Promise((done) => { late = done; }));
  want(X);
  want(Y);
  await clock.pass(ASK_MS - 1);
  assert.equal((await book()).runs[A].starting, X, '模块记下了');
  const first = late;
  await clock.pass(1);
  assert.deepEqual(told, [`${X} offline`]);
  first('框');
  await clock.pass(0);
  assert.equal((await book()).runs[A].starting, Y, '轮到下一张，记着的换成它');
  late('框');
  await clock.pass(0);
  assert.deepEqual([told.at(-1), await cards.start({ run: B, turn: 1, key: X })], [`${Y} go`, GO], '答晚了的那一笔没留着');
});

test('两页同时开同一份：后一页在前一页载入完以后半秒内就跑，不等它观察完', async () => {
  const { cards, clock, starter, want } = await realPage();
  const other = [];
  const host = { here: 'yes', watch: (body) => clock.during(cards.watch(body)), pulse: (body) => cards.pulse(body), hold: () => () => {}, start: async (body) => ({ ...(await clock.during(cards.start(body))), url: '框' }) };
  const second = createStarter({ host: async () => host, run: B, clock, tell: (key, said) => said && other.push([said.how, clock.now()]) });
  want(X);
  await clock.pass(0);
  second.want(X, X, () => ({}));
  await clock.pass(700);
  assert.deepEqual(other, [], '前一页还没载入完：等着');
  starter.loaded(X);
  const loaded = clock.now();
  await clock.pass(AGAIN_MS + 100);
  assert.equal(other[0]?.[0], 'go');
  assert.ok(other[0][1] - loaded <= AGAIN_MS + 100, `等了 ${other[0][1] - loaded} 毫秒`);
});

test('起跑以后五秒内就被收掉的不算跑死过；别的页马上能跑同一份，不用等满十秒', async () => {
  for (const after of ['还没载入完', '在观察']) {
    const { cards, clock, starter, want, book } = await realPage();
    want(X);
    await clock.pass(100);
    if (after === '在观察') starter.loaded(X);
    await clock.pass(1000);
    assert.equal((await cards.start({ run: B, turn: 1, key: X })).go, after === '在观察', `${after}：两页同时起跑同一份才要等`);
    await cards.watch({ run: B, turn: 2, watching: [] });
    starter.drop(X);
    await clock.pass(0);
    assert.deepEqual([await book(), await cards.start({ run: B, turn: 3, key: X })], [NOTHING, GO], after);
  }
});

/* ---- 随机地用 ---- */

/**
 * 几张卡片（一起跑就卡死的、好的），几块板随机地开、好好关、卡死以后强退、模块重启。拿真相核对，不问记录：
 * - 一张坏卡片，除了人点「仍要运行」，一辈子只卡死过一次；
 * - 没卡死过的卡片，从来不会被拦下（模块重启断了连接、这一页又没说一声就关掉的除外：那几张分不清，多拦一次）；
 * - 活着的板上，没被拦的卡片最后都跑起来了。
 * `slow`：问能不能跑的那一句，有时在路上丢了或耽搁（模块没收到、晚收到），有时模块记下了，要地址那一步不回或晚回；一半的轮次里，说在观察谁的也会耽搁。
 * 已经在路上的照样到：页面不等它了、卡死了、关掉了都一样，所以先说的会比后说的晚到。多两条：
 * - 不管前面多乱，好起来以后每张都有结果，不停在「没回应」；
 * - 活着、都稳定了的板，记录里没有它的一行：过了头才答的那几笔都划掉了。
 */
async function life(seed, slow = false) {
  const { int, next, pick } = random(seed);
  const state = await tempDir('coda-artifacts-life-');
  const clock = ticking();
  let store = createFrames({ state, now: clock.now });
  let calm = !slow;
  const seen = { lost: 0, late: 0, passed: 0 };
  const ask = (name, ...args) => clock.during(store[name](...args));
  const rows = async () => (await readJson(join(state, FRAMES_FILE)).catch(() => ({ runs: {} }))).runs;
  const pages = [];
  const hung = new Map();
  const forced = new Map();
  const unclear = new Set();
  const wordy = slow && seed % 2 === 0;
  const bad = new Set(['badxxxx1', 'badxxxx2']);
  const all = [...bad, 'goodxxx1', 'goodxxx2', 'goodxxx3', 'goodxxx4'];

  const open = () => {
    const page = { run: `page${String(pages.length).padStart(5, '0')}`, up: true, hungAt: null, told: new Map(), want: all.filter(() => next() < 0.6), held: false, sent: 0, heard: 0, road: 0 };
    const live = () => page.up && page.hungAt === null;
    const later = (callback, ms) => clock.setTimeout(() => live() && callback(), ms);
    /** 耽搁一阵；十秒以内的不算什么，超过的就是过了头，也可能一直没有。 */
    const lag = () => (calm || next() < 0.7 ? null : next() < 0.3 ? new Promise(() => { seen.lost += 1; }) : new Promise((done) => clock.setTimeout(done, int(25_000))));
    /** 一句话，路上耽搁了 `road` 才到模块那里。到的时候页面已经不在了的，没有人听回答。 */
    const send = async (name, body, road) => {
      const nth = (page.sent += 1);
      page.road += 1;
      if (road) await road;
      page.road -= 1;
      if (nth < page.heard) seen.passed += 1;
      page.heard = Math.max(page.heard, nth);
      const answer = await ask(name, body);
      if (live()) return answer;
      if (answer.go) unclear.add(body.key); // 页面不在了才记下的，没有人来划
      return new Promise(() => {});
    };
    const host = {
      here: 'yes',
      async start(body, over = () => false) {
        const [there, back] = [lag(), lag()];
        const answer = await send('start', body, there);
        if (!answer.go) return answer;
        if (back && !over()) await back;
        if (over()) seen.late += 1;
        return { go: true, url: body.key };
      },
      watch(body) {
        const ms = wordy && !calm && next() < 0.3 ? int(25_000) : 0;
        if (ms > ALIVE_MS - PULSE_MS) for (const key of page.want) unclear.add(key); // 说稳了的那句晚到，这当口关掉的分不清
        return send('watch', body, ms ? new Promise((done) => clock.setTimeout(done, ms)) : null);
      },
      pulse: (body) => ask('pulse', body),
      hold: () => { page.held = true; return () => { if (page.held && live()) { page.held = false; void ask('gone', page.run); } }; },
    };
    page.starter = createStarter({
      host: async () => host, run: page.run,
      clock: { ...clock, setTimeout: later },
      tell(key, said) {
        if (!live() || !said) return;
        page.told.set(key, said.how);
        if (said.how !== 'go') return;
        if (bad.has(key)) {
          page.hungAt = clock.now();
          hung.set(key, (hung.get(key) ?? 0) + 1);
        } else later(() => page.starter.loaded(key), int(1500));
      },
    });
    for (const key of page.want) page.starter.want(key, key, () => ({}));
    pages.push(page);
  };
  /** 页面没了。卡死的要等它没声了一阵才有人去关；好好关的，最后那句话有时到得了、有时到不了。 */
  const close = (page) => {
    if (page.hungAt === null && next() < 0.5) page.starter.leave();
    else if (page.hungAt === null && page.cut) for (const key of page.want) unclear.add(key);
    page.up = false;
    if (page.held && page.hungAt === null) void ask('gone', page.run);
    else if (page.held && next() < 0.5) void ask('gone', page.run); // 另一半是连模块一起没的：连接断开没人听见
    page.held = false;
  };

  for (let turn = 0; turn < 14; turn += 1) {
    const up = pages.filter((page) => page.up);
    const what = next();
    if (up.length === 0 || (what < 0.35 && up.length < 3)) open();
    else if (what < 0.6) {
      const page = pick(up);
      if (page.hungAt === null || clock.now() - page.hungAt >= ALIVE_MS + PULSE_MS) close(page);
    } else if (what < 0.7) { // 模块重启：挂着的连接都断了，没有人听见；报过的到、划掉的行说到第几句也忘了，还有话在路上的、记了快十秒的那几行分不清
      store = createFrames({ state, now: clock.now });
      for (const page of up) if (page.held) [page.held, page.cut] = [false, true];
      for (const page of pages) if (page.road > 0) {
        page.blurred = true;
        for (const key of page.want) unclear.add(key);
      }
      for (const { at, starting, watching } of Object.values(await rows())) if (clock.now() - at > GRACE_MS - 2 * PULSE_MS) for (const key of [starting, ...watching]) unclear.add(key);
    } else if (what < 0.8) {
      const page = pick(up);
      const held = [...page.told].filter(([, said]) => said === 'held').map(([key]) => key);
      if (page.hungAt === null && held.length > 0) {
        const key = pick(held);
        forced.set(key, (forced.get(key) ?? 0) + 1);
        page.starter.force(key);
      }
    }
    await clock.pass(int(4000));
    for (const [key, times] of hung) assert.ok(times <= 1 + (forced.get(key) ?? 0), `第 ${seed} 轮：${key} 卡死了 ${times} 次，人只点过 ${forced.get(key) ?? 0} 次`);
    for (const page of pages) for (const [key, said] of page.told) assert.ok(said === 'go' || (slow && said === 'offline') || (said === 'held' && (hung.has(key) || unclear.has(key))), `第 ${seed} 轮：没卡死过的 ${key} 被说成 ${said}`);
  }
  calm = true;
  for (let n = 0; n < (slow ? 8 : 4); n += 1) await clock.pass(GRACE_MS + WATCH_MS);
  for (const page of pages.filter((one) => one.up && one.hungAt === null)) for (const key of page.want) assert.ok(page.told.has(key) && page.told.get(key) !== 'offline', `第 ${seed} 轮：${key} 一直没有结果`);
  const runs = await rows();
  for (const page of pages.filter((one) => one.up && one.hungAt === null && !one.blurred)) assert.equal(runs[page.run], undefined, `第 ${seed} 轮：稳定了还留着一行`);
  for (const page of pages.filter((one) => one.up)) close(page);
  await clock.pass(GRACE_MS);
  return { ...seen, hung: hung.size, held: pages.some((page) => [...page.told.values()].includes('held')), pages: pages.length };
}

test('随机地开板、关板、卡死、强退、重启：坏的只卡一次，好的从不受连累，都有结果', async () => {
  const seen = { hung: 0, held: 0 };
  for (let seed = 1; seed <= 60; seed += 1) {
    const { hung, held } = await life(seed);
    seen.hung += hung > 0;
    seen.held += held;
  }
  assert.ok(seen.hung >= 20 && seen.held >= 15, `随机的用例没走到该走的地方：${JSON.stringify(seen)}`);
});

test('随机地用，问能不能跑的有时不回、有时晚回：没有卡死的，也没有漏划的', async () => {
  const seen = { hung: 0, lost: 0, late: 0, passed: 0 };
  for (let seed = 1; seed <= 160; seed += 1) {
    const { hung, lost, late, passed } = await life(seed, true);
    seen.hung += hung > 0;
    seen.lost += lost;
    seen.late += late;
    seen.passed += passed;
  }
  assert.ok(seen.hung >= 40 && seen.lost >= 40 && seen.late >= 40 && seen.passed >= 40, `随机的用例没走到该走的地方：${JSON.stringify(seen)}`);
});
