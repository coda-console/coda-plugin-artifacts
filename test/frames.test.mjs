// 网页卡片的起跑记录（plugin/lib/frames.mjs）：跑之前记一笔，稳定了划掉；没划掉的那张下次先不跑。
// 前面是一条条的规矩，中间经服务走一遍（挂着的连接断开时怎么认），最后把编辑器那一侧（editor-kit 的 frame/start.ts）接上来随机地开板、关板、卡死、强退。
import assert from 'node:assert/strict';
import { readFile, mkdir, writeFile, stat } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';
import { createBuffer } from '../plugin/lib/buffer.mjs';
import { ALIVE_MS, FRAMES_FILE, GRACE_MS, createFrames } from '../plugin/lib/frames.mjs';
import { createComments } from '../plugin/lib/comments.mjs';
import { filesHandler } from '../plugin/lib/service.mjs';
import { editorSource } from './support/editor.mjs';
import { readJson, request, setup, sleep, tempDir, waitFor } from './support/mock-coda.mjs';
import { random } from './support/random.mjs';

const { PULSE_MS, WATCH_MS, createStarter } = await editorSource()('editor-kit/src/frame/start');
const { pageKey } = await editorSource()('editor-kit/src/frame/key');
const [A, B] = ['pageaaaa', 'pagebbbb'];
const [X, Y, Z] = ['cardxxxx', 'cardyyyy', 'cardzzzz'];
const GO = { go: true };
const HELD = { go: false };

/** 一本记录和它的钟；`again()` 是模块重启：同一个目录，内存里的都没了。 */
async function book() {
  const state = await tempDir('coda-artifacts-cards-');
  const clock = { now: 1_000_000 };
  const make = () => createFrames({ state, now: () => clock.now });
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

test('起来以后才卡的：分不清是谁，在观察的几张都先不跑（已知限制）', async () => {
  const { clock, cards } = await book();
  await cards.start({ run: A, key: X });
  await cards.watch({ run: A, watching: [X, Y] });
  clock.now += GRACE_MS;
  assert.deepEqual([await cards.start({ run: B, key: X }), await cards.start({ run: B, key: Y }), await cards.start({ run: B, key: Z })], [HELD, HELD, GO]);
});

test('几块板同时开着互不相盖；别的页正在起跑同一张时先等，它稳了就能跑', async () => {
  const { clock, cards, saved } = await book();
  await Promise.all([cards.start({ run: A, key: X }), cards.start({ run: B, key: Y })]);
  assert.deepEqual(Object.entries((await saved()).runs).map(([run, one]) => [run, one.starting]).sort(), [[A, X], [B, Y]]);
  await cards.watch({ run: A, watching: [] });
  assert.deepEqual(Object.keys((await saved()).runs), [B], '一页划掉自己的，不动别页的');
  clock.now += 4000;
  assert.deepEqual(await cards.start({ run: A, key: Y }), { go: false, wait: GRACE_MS - 4000 });
  await cards.watch({ run: B, watching: [] });
  assert.deepEqual(await cards.start({ run: A, key: Y }), GO);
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
  for (const bad of ['{坏', '[]', 'null', '{"runs":[1],"stuck":{"cardxxxx":"x"}}', '{"runs":{"pageaaaa":{"at":1,"starting":3,"watching":[]}},"stuck":7}']) {
    const { cards, file } = await book();
    await writeFile(file, bad);
    assert.deepEqual(await cards.start({ run: A, key: X }), GO, bad);
  }
  const { cards, file } = await book();
  await mkdir(file); // 那个名字上是个目录：读不成，也写不进
  await assert.rejects(cards.start({ run: A, key: X }), { code: 'unavailable' });
  for (const wrong of [{ run: 'x', key: X }, { run: A, key: '../../x' }, { run: A }, { run: A, key: X, watching: 'cardxxxx' }, { run: A, key: X, watching: [1] }]) await assert.rejects((await book()).cards.start(wrong), { code: 'invalid' });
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
  went(await ask('POST', '/frames/start', { ...one, run: A }));
  went(await ask('POST', '/frames/start', { ...two, run: B }));
  const [good, stuck] = [await hold(A), await hold(B)];
  await sleep(ALIVE_MS + 50);
  assert.deepEqual(await ask('POST', '/frames/pulse', { run: A }), [200, {}]);
  good.abort();
  stuck.abort();
  await waitFor(async () => Object.keys((await saved()).runs).length === 0, '两页的都了结');
  assert.deepEqual(Object.keys((await saved()).stuck), [two.key]);
  assert.deepEqual(await ask('POST', '/frames/start', { ...two, run: A }), [200, HELD]);
});

test('服务：起跑记录写不进时卡片答错误，白板照样打得开、存得下', async (t) => {
  const { state, ask, card } = await service(t);
  const one = await card('one', '<p>一</p>');
  await mkdir(join(state, FRAMES_FILE));
  const [status, { error }] = await ask('POST', '/frames/start', { ...one, run: A });
  assert.deepEqual([status >= 500, error.code], [true, 'unavailable']);
  const [opened, { id }] = await ask('POST', '/open', { session: 's1', path: 'board.board.json' });
  assert.equal(opened, 200);
  assert.equal((await ask('GET', `/files/${id}/snapshot`))[0], 200);
  assert.equal((await ask('POST', `/files/${id}/write`, { writes: [{ op: 'delete', path: 'elements/e8' }] }))[0], 200);
  assert.equal((await ask('POST', '/frames/start', { ...one, run: '../x' }))[0], 400);
  assert.equal((await stat(join(state, FRAMES_FILE))).isDirectory(), true);
});

/* ---- 两侧接在一起，随机地用 ---- */

/**
 * 几张卡片（一起跑就卡死的、好的），几块板随机地开、好好关、卡死以后强退、模块重启。拿真相核对，不问记录：
 * - 一张坏卡片，除了人点「仍要运行」，一辈子只卡死过一次；
 * - 没卡死过的卡片，从来不会被拦下（模块重启断了连接、这一页又没说一声就关掉的除外：那几张分不清，多拦一次）；
 * - 活着的板上，没被拦的卡片最后都跑起来了。
 * `slow`：问能不能跑的那一句，有时在路上丢了或耽搁（模块没收到、晚收到），有时模块记下了，要地址那一步不回或晚回。多两条：
 * - 不管前面多乱，好起来以后每张都有结果，不停在「没回应」；
 * - 活着、都稳定了的板，记录里没有它的一行：过了头才答的那几笔都划掉了。
 */
async function life(seed, slow = false) {
  const { int, next, pick } = random(seed);
  const state = await tempDir('coda-artifacts-life-');
  let now = 1_000_000;
  let store = createFrames({ state, now: () => now });
  let going = 0; // 还没回答的请求
  let calm = !slow;
  const seen = { lost: 0, late: 0 };
  const settle = async () => {
    for (let quiet = 0; quiet < 3;) {
      await new Promise((done) => setImmediate(done));
      quiet = going === 0 ? quiet + 1 : 0;
    }
  };
  const ask = (name, ...args) => {
    going += 1;
    return store[name](...args).finally(() => { going -= 1; });
  };
  const timers = new Set();
  const pages = [];
  const hung = new Map();
  const forced = new Map();
  const unclear = new Set();
  const bad = new Set(['badxxxx1', 'badxxxx2']);
  const all = [...bad, 'goodxxx1', 'goodxxx2', 'goodxxx3', 'goodxxx4'];

  const open = () => {
    const page = { run: `page${String(pages.length).padStart(5, '0')}`, up: true, hungAt: null, told: new Map(), want: all.filter(() => next() < 0.6), held: false };
    const live = () => page.up && page.hungAt === null;
    const later = (callback, ms) => {
      const timer = { at: now + ms, callback: () => live() && callback() };
      timers.add(timer);
      return timer;
    };
    const host = {
      here: 'yes',
      async start(body, over = () => false) {
        /** 耽搁一阵；十秒以内的不算什么，超过的就是过了头，也可能一直没有。 */
        const lag = () => (calm || next() < 0.7 ? null : next() < 0.3 ? new Promise(() => { seen.lost += 1; }) : new Promise((done) => later(done, int(25_000))));
        const stop = [lag(), lag()];
        if (stop[0]) await stop[0];
        const answer = await ask('start', body);
        if (!answer.go) return answer;
        if (stop[1] && !over()) await stop[1];
        if (over()) seen.late += 1;
        return { go: true, url: body.key };
      }, watch: (body) => ask('watch', body), pulse: (body) => ask('pulse', body),
      hold: () => { page.held = true; return () => { if (page.held && live()) { page.held = false; void ask('gone', page.run); } }; },
    };
    page.starter = createStarter({
      host: async () => host, run: page.run,
      clock: { now: () => now, setTimeout: later, clearTimeout: (timer) => timers.delete(timer) },
      tell(key, said) {
        if (!live() || !said) return;
        page.told.set(key, said.how);
        if (said.how !== 'go') return;
        if (bad.has(key)) {
          page.hungAt = now;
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
    else if (page.hungAt === null && page.cut) for (const key of page.told.keys()) unclear.add(key);
    page.up = false;
    if (page.held && page.hungAt === null) void ask('gone', page.run);
    else if (page.held && next() < 0.5) void ask('gone', page.run); // 另一半是连模块一起没的：连接断开没人听见
    page.held = false;
  };
  const pass = async (ms) => {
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
  };

  for (let turn = 0; turn < 14; turn += 1) {
    const up = pages.filter((page) => page.up);
    const what = next();
    if (up.length === 0 || (what < 0.35 && up.length < 3)) open();
    else if (what < 0.6) {
      const page = pick(up);
      if (page.hungAt === null || now - page.hungAt >= ALIVE_MS + PULSE_MS) close(page);
    } else if (what < 0.7) { // 模块重启：挂着的连接都断了，没有人听见
      store = createFrames({ state, now: () => now });
      for (const page of up) if (page.held) [page.held, page.cut] = [false, true];
    } else if (what < 0.8) {
      const page = pick(up);
      const held = [...page.told].filter(([, said]) => said === 'held').map(([key]) => key);
      if (page.hungAt === null && held.length > 0) {
        const key = pick(held);
        forced.set(key, (forced.get(key) ?? 0) + 1);
        page.starter.force(key);
      }
    }
    await pass(int(4000));
    for (const [key, times] of hung) assert.ok(times <= 1 + (forced.get(key) ?? 0), `第 ${seed} 轮：${key} 卡死了 ${times} 次，人只点过 ${forced.get(key) ?? 0} 次`);
    for (const page of pages) for (const [key, said] of page.told) assert.ok(said === 'go' || (slow && said === 'offline') || (said === 'held' && (hung.has(key) || unclear.has(key))), `第 ${seed} 轮：没卡死过的 ${key} 被说成 ${said}`);
  }
  calm = true;
  for (let n = 0; n < (slow ? 8 : 4); n += 1) await pass(GRACE_MS + WATCH_MS);
  for (const page of pages.filter((one) => one.up && one.hungAt === null)) for (const key of page.want) assert.ok(page.told.has(key) && page.told.get(key) !== 'offline', `第 ${seed} 轮：${key} 一直没有结果`);
  const { runs } = await readJson(join(state, FRAMES_FILE)).catch(() => ({ runs: {} }));
  for (const page of pages.filter((one) => one.up && one.hungAt === null)) assert.equal(runs[page.run], undefined, `第 ${seed} 轮：稳定了还留着一行`);
  for (const page of pages.filter((one) => one.up)) close(page);
  await pass(GRACE_MS);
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
  const seen = { hung: 0, lost: 0, late: 0 };
  for (let seed = 1; seed <= 120; seed += 1) {
    const { hung, lost, late } = await life(seed, true);
    seen.hung += hung > 0;
    seen.lost += lost;
    seen.late += late;
  }
  assert.ok(seen.hung >= 40 && seen.lost >= 40 && seen.late >= 40, `随机的用例没走到该走的地方：${JSON.stringify(seen)}`);
});
