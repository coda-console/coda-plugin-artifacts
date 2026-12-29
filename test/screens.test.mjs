// 「上次打开」：一个会话里几个画面，各自开着哪几份、眼前是哪一份（plugin/lib/screens.mjs 和页面里的 view/host/screen.mjs）。
// 先是一条条的规矩，两种先后各摆死；再是随机的开、换、滚到别处、去掉、丢掉、关掉、重开 App，和模型对着走，路上还有丢的、晚到的、模块重启。
import assert from 'node:assert/strict';
import { link, readFile, rename, symlink, writeFile } from 'node:fs/promises';
import { basename, join } from 'node:path';
import test from 'node:test';
import { boardsHandler } from '../plugin/lib/boards.mjs';
import { fileDir, registerFile, sha256 } from '../plugin/lib/files.mjs';
import { KEEP_MS, LISTED as MOST } from '../plugin/lib/screens.mjs';
import { pageOrder } from '../plugin/view/host/reload.mjs';
import { createScreen } from '../plugin/view/host/screen.mjs';
import { createUnsent } from '../plugin/view/host/unsent.mjs';
import { mockCoda, readJson, request, SAMPLE, tempDir, workspaceOf } from './support/mock-coda.mjs';
import { random } from './support/random.mjs';
import { FILES, model, walk, walkTabs } from './support/screen-world.mjs';

const S = 's1';
const lastFile = (state) => join(state, 'last', `${sha256(S).slice(0, 24)}.json`);

/**
 * `file` 一时读不出：换成指着自己的链接，读它报的不是「没有」。回答怎么放回来。
 * 换上、放回都是一步改名，中间没有「文件不在」的一瞬：页面正隔 1 毫秒重报，撞上那一瞬会被当成真没有了。
 */
async function blinded(file) {
  await link(file, `${file}.aside`);
  await symlink(basename(file), `${file}.loop`);
  await rename(`${file}.loop`, file);
  return () => rename(`${file}.aside`, file);
}

/** 真的模块、一份工作目录；`restart()`：换一个进程，盘上的还在。`cells`：客户端替视图存的几格，App 重开就清掉。 */
async function rig(files = FILES) {
  const workspace = await tempDir('coda-artifacts-ws-');
  const state = await tempDir('coda-artifacts-state-');
  const { host, threads } = mockCoda({ state, threads: { [S]: workspaceOf(workspace) } });
  const ids = {};
  for (const path of files) {
    await writeFile(join(workspace, path), '字');
    ids[path] = (await registerFile(host, state, { session: S, path })).id;
  }
  const clock = { at: 1_800_000_000_000 };
  const now = () => (clock.at += 1);
  const make = () => boardsHandler(host, SAMPLE, state, { now });
  const one = { workspace, state, host, threads, ids, clock, now, cells: new Map(), handler: make() };
  one.restart = () => { one.handler = make(); };
  one.post = async (path, body) => {
    const response = await request(one.handler, 'POST', path, body);
    const answer = await response.json();
    if (!response.ok) throw Object.assign(new Error(answer.error.message), { code: answer.error.code });
    return answer;
  };
  one.saved = () => readJson(lastFile(state));
  /** `path` 的登记一时读不出（读它报的不是「没有」）；回答怎么放回来。 */
  one.blind = (path) => blinded(join(fileDir(state, ids[path]), 'meta.json'));
  return one;
}

/** 照 service.mjs 的 call：到了 `limit`、或 `signal` 中止了就不等。 */
const within = (answer, { signal, limit } = {}) => new Promise((done, fail) => {
  const timer = limit === undefined ? null : setTimeout(() => fail(Object.assign(new Error('没有回答'), { code: 'unavailable', timedOut: true })), limit);
  signal?.addEventListener('abort', () => fail(Object.assign(new Error('中止了'), { code: 'unavailable' })), { once: true });
  answer.then(done, fail).finally(() => clearTimeout(timer));
});

/** 接上真模块的一页。`net(send)`：路上怎么走，默认直接到；`patience`：带着文件来的，问自己是谁最多等多久。
 * `slot`：替视图存的那一格 { state }；不给就照宿主的分法，按设备和载入时带的文件分，这一页里不再变。
 */
function pageOn(env, { on = 'mac', slot, net = (send) => send(), alone = false, apart = false, unsent = null, patience } = {}) {
  let given = slot?.state; // 载入时看到的，之后读不到别页存的
  const own = unsent ?? createUnsent({ coda: () => ({ getState: () => given, setState: (value) => { slot.state = value; } }), tick: () => 0 });
  const screen = createScreen({
    on, alone, apart, now: env.now, cell: own.page, order: pageOrder(env.now), waits: [1], ...(patience === undefined ? {} : { patience }),
    ask: (path, body, how) => within(net(() => env.post(path.replace('boards', ''), structuredClone(body)), path, body), how),
  });
  const { enter } = screen;
  screen.enter = (who, signal) => {
    if (!slot) {
      const key = `${on}|${who.asked}`;
      slot = { get state() { return env.cells.get(key) ?? null; }, set state(value) { env.cells.set(key, value); } };
      given = slot.state;
    }
    return enter(who, signal);
  };
  const settled = async () => {
    for (let tries = 0; tries < 200; tries += 1) {
      try {
        return await screen.settled(S);
      } catch {
        // 没报成，自己会再来
      }
    }
    throw new Error('一直没报成');
  };
  return { screen, own, get slot() { return slot; }, settled };
}

const names = (screen) => screen.files(S).map((one) => one.name);
const click = (opening, asked = null) => ({ session: S, opening, asked });

test('重来的回到自己那几份、眼前那一份；人刚点的听这一次带的文件，原来那几份还在', async () => {
  const env = await rig();
  const file = (path) => ({ id: env.ids[path], name: path });
  const first = pageOn(env);
  assert.deepEqual(await first.screen.enter(click(1, 'a.md')), { again: false, id: null, name: null });
  first.screen.front(click(1, 'a.md'), file('a.md'));
  first.screen.front(click(1, 'a.md'), file('b.md'));
  await first.settled();
  // 重来：参数还是 a.md，停着的是 b.md。
  const second = pageOn(env);
  assert.deepEqual(await second.screen.enter(click(1, 'a.md')), { again: true, id: env.ids['b.md'], name: 'b.md' });
  assert.deepEqual(names(second.screen), ['a.md', 'b.md']);
  assert.equal(await second.screen.enter(click(1, 'a.md')), null, '一页只问一次');
  // 同一页切去别的会话又切回来：参数没变就回到眼前那份，这期间人又点开了别的就听它。
  const moved = (opening, asked) => second.screen.enter({ ...click(opening, asked), moved: true });
  assert.deepEqual(await moved(1, 'a.md'), { again: true, id: env.ids['b.md'], name: 'b.md' });
  assert.equal((await moved(2, 'c.md')).again, false);
  assert.equal((await moved(0)).again, false);
  // 收掉以后又从聊天里点了 c.md。
  const third = pageOn(env);
  assert.equal((await third.screen.enter(click(2, 'c.md'))).again, false);
  third.screen.front(click(2, 'c.md'), file('c.md'));
  await third.settled();
  assert.deepEqual(names(third.screen), ['a.md', 'b.md', 'c.md']);
  // 关掉，再从「打开…」进来：先到首页，几份都列着。
  const fourth = pageOn(env);
  assert.equal((await fourth.screen.enter(click(0))).again, false);
  assert.deepEqual(names(fourth.screen), ['a.md', 'b.md', 'c.md']);
  fourth.screen.front(click(0), file('a.md'));
  await fourth.settled();
  // 两次都从「打开…」进来，分不出是谁关的：回到原来那一份。App 重开过、那一格空了也一样。
  assert.deepEqual(await pageOn(env).screen.enter(click(0)), { again: true, id: env.ids['a.md'], name: 'a.md' });
});

test('停在首页也是停着：重来还在首页；去掉的不会再回来，另一种设备头一次开抄一份名单，之后各管各的', async () => {
  const env = await rig();
  const file = (path) => ({ id: env.ids[path], name: path });
  const mac = pageOn(env);
  await mac.screen.enter(click(1, 'a.md'));
  for (const path of ['a.md', 'b.md', 'c.md']) mac.screen.front(click(1, 'a.md'), file(path));
  assert.equal(mac.screen.beside(S, env.ids['b.md']).name, 'c.md');
  assert.equal(mac.screen.beside(S, env.ids['c.md']).name, 'b.md');
  mac.screen.remove(S, env.ids['b.md']);
  mac.screen.front(click(1, 'a.md'), null);
  await mac.settled();
  const phone = pageOn(env, { on: 'ios' });
  assert.deepEqual([(await phone.screen.enter(click(1, 'a.md'))).again, names(phone.screen).sort()], [false, ['a.md', 'c.md']], '编号正好一样也不是同一个标签');
  phone.screen.remove(S, env.ids['a.md']);
  phone.screen.front(click(1, 'd.md'), file('d.md'));
  await phone.settled();
  const again = pageOn(env);
  assert.deepEqual(await again.screen.enter(click(1, 'a.md')), { again: true, id: null, name: null });
  assert.deepEqual(names(again.screen), ['a.md', 'c.md']);
});

for (const order of ['先丢后开', '先开后丢']) {
  test(`${order}：原来那页最后一报晚到，不盖后来的，也不多出一个画面`, async () => {
    const env = await rig();
    const file = (path) => ({ id: env.ids[path], name: path });
    let held = null;
    const first = pageOn(env, { net: (send) => (held === null ? send() : new Promise(() => { held.push(send); })) });
    await first.screen.enter(click(1, 'a.md'));
    first.screen.front(click(1, 'a.md'), file('a.md'));
    await first.settled();
    held = [];
    first.screen.front(click(1, 'a.md'), file('b.md')); // 说了，还在路上，页面就没了
    await new Promise((done) => setImmediate(done));
    assert.equal(held.length, 1);
    if (order === '先丢后开') await held[0]();
    const second = pageOn(env);
    const back = await second.screen.enter(click(1, 'a.md'));
    assert.equal(back.name, order === '先丢后开' ? 'b.md' : 'a.md');
    second.screen.front(click(1, 'a.md'), file('c.md'));
    await second.settled();
    if (order === '先开后丢') assert.deepEqual(await held[0](), { taken: true });
    const { views, path } = await env.saved();
    assert.deepEqual([views.length, views[0].files.at(-1).path, path], [1, 'c.md', 'c.md']);
  });
}

for (const order of ['先换参数后丢', '先丢后换参数']) {
  test(`${order}：都是人刚点的那份在眼前，原来那几份一份不少`, async () => {
    const env = await rig();
    const file = (path) => ({ id: env.ids[path], name: path });
    const first = pageOn(env);
    await first.screen.enter(click(1, 'a.md'));
    first.screen.front(click(1, 'a.md'), file('a.md'));
    first.screen.front(click(1, 'a.md'), file('b.md'));
    if (order === '先换参数后丢') first.screen.front(click(2, 'c.md'), file('c.md'));
    await first.settled();
    const second = pageOn(env);
    const back = await second.screen.enter(click(2, 'c.md'));
    // 换了参数的那一页还存在旧参数那一格，重来读不到，认不出是重来：听带来的文件，正好也是眼前那份。
    assert.deepEqual([back.again, back.name], [false, order === '先换参数后丢' ? 'c.md' : 'b.md']);
    second.screen.front(click(2, 'c.md'), file('c.md'));
    await second.settled();
    assert.deepEqual(names(second.screen), ['a.md', 'b.md', 'c.md']);
  });
}

/** 上次停在 b.md，a.md 也开着；重来的一页，问自己是谁的都扣着，`open()` 放行。 */
async function heldEnter(asked, more) {
  const env = await rig();
  const file = (path) => ({ id: env.ids[path], name: path });
  const first = pageOn(env);
  await first.screen.enter(click(1, asked));
  for (const path of ['a.md', 'b.md']) first.screen.front(click(1, asked), file(path));
  await first.settled();
  let open;
  const gate = new Promise((done) => { open = done; });
  let asks = 0;
  let sent = 0;
  const page = pageOn(env, { net: async (send, path) => {
    sent += 1;
    if (path === 'boards/enter') {
      asks += 1;
      await gate;
    }
    return send();
  }, ...more });
  return { env, file, page, open, asks: () => asks, sent: () => sent };
}

test('问自己是谁一直没有回答：带着文件来的到点就算没问到，照带来的开；之后问到了只并名单，不把人带走', async () => {
  const { env, file, page, open } = await heldEnter('a.md', { patience: 30 });
  await assert.rejects(page.screen.enter(click(1, 'a.md')), { code: 'unavailable', timedOut: true });
  page.screen.front(click(1, 'a.md'), file('a.md'));
  assert.deepEqual(names(page.screen), ['a.md']);
  open();
  await page.settled();
  assert.deepEqual(names(page.screen).toSorted(), ['a.md', 'b.md']);
  assert.deepEqual(await pageOn(env).screen.enter(click(1, 'a.md')), { again: true, id: env.ids['a.md'], name: 'a.md' }, '眼前的还是人点的那一份');
});

test('到点没问成、带来的那一份又打不开，停在首页：首页自己接着问，名单补得回来；不算人回了首页，切走再切回来、重来都回上次那一份', async () => {
  const { env, page, open, asks } = await heldEnter('a.md', { patience: 30 });
  await assert.rejects(page.screen.enter(click(1, 'a.md')), { code: 'unavailable', timedOut: true });
  assert.deepEqual(names(page.screen), []);
  page.screen.catchUp('s1');
  open();
  await page.settled();
  assert.deepEqual([names(page.screen).toSorted(), asks()], [['a.md', 'b.md'], 2]);
  page.screen.catchUp('s1'); // 问到了的不再问
  await page.settled();
  assert.equal(asks(), 2);
  assert.deepEqual(await page.screen.enter({ ...click(1, 'a.md'), moved: true }), { again: true, id: env.ids['b.md'], name: 'b.md' });
  page.screen.remove('s1', env.ids['a.md']); // 首页上去掉一份：眼前那份还是原来的
  await page.settled();
  assert.deepEqual(await pageOn(env).screen.enter(click(1, 'a.md')), { again: true, id: env.ids['b.md'], name: 'b.md' });
});

test('首页接着问：人已经动过的、没挂过的会话，不多问；问到了的一句都不再说', async () => {
  const { env, file, page, open, asks, sent } = await heldEnter('a.md', { patience: 30 });
  page.screen.catchUp('别的');
  await page.screen.enter(click(1, 'a.md')).catch(() => {});
  page.screen.front(click(1, 'a.md'), file('a.md'));
  page.screen.catchUp('s1');
  open();
  await page.settled();
  assert.equal(asks(), 2, '报的时候自己会问');
  const before = sent();
  page.screen.catchUp('s1');
  await page.settled();
  assert.equal(sent(), before);
  assert.deepEqual(await pageOn(env).screen.enter(click(1, 'a.md')), { again: true, id: env.ids['a.md'], name: 'a.md' });
});

test('没带文件的不受这个时限管：等到有回答，回上次那一份', async () => {
  const { env, page, open } = await heldEnter(null, { patience: 5 });
  const asked = page.screen.enter(click(1)).then((back) => back, (error) => error);
  assert.equal(await Promise.race([asked, new Promise((done) => setTimeout(done, 60, '还在等'))]), '还在等');
  open();
  assert.deepEqual(await asked, { again: true, id: env.ids['b.md'], name: 'b.md' });
});

test('还没问完人又点了带来的那一份：先前那一问作废，这一次不用再等；放行以后也不回上次那份，名单里两份都在', async () => {
  const { env, file, page, open, asks } = await heldEnter('a.md');
  const stop = new AbortController();
  const old = page.screen.enter(click(1, 'a.md'), stop.signal).then((back) => back, (error) => error);
  stop.abort();
  assert.equal(await page.screen.enter(click(2, 'a.md')), null);
  assert.equal((await old).code, 'unavailable');
  page.screen.front(click(2, 'a.md'), file('a.md'));
  open();
  await page.settled();
  assert.deepEqual([names(page.screen).toSorted(), asks()], [['a.md', 'b.md'], 2]);
  assert.deepEqual(await pageOn(env).screen.enter(click(2, 'a.md')), { again: true, id: env.ids['a.md'], name: 'a.md' });
});

test('旧版模块不认自己是谁：带着文件来的不再问上次打开的是哪一份，没带的照旧问', async () => {
  for (const [asked, name] of [['a.md', null], [null, 'b.md']]) {
    const paths = [];
    const screen = createScreen({ order: pageOrder(), ask: async (path) => {
      paths.push(path);
      if (path === 'boards/last') return { path: 'b.md' };
      throw Object.assign(new Error('没有'), { code: 'not_found' });
    } });
    assert.deepEqual(await screen.enter(click(1, asked)), { again: !asked, id: null, name });
    assert.deepEqual(paths, asked ? ['boards/enter'] : ['boards/enter', 'boards/last']);
  }
});

test('又点了眼前这一份，画面没动：重来照样认得；点的是页面里换过来的那份，重来听带来的，还是它', async () => {
  const env = await rig();
  const first = pageOn(env);
  await first.screen.enter(click(1, 'a.md'));
  first.screen.front(click(1, 'a.md'), { id: env.ids['b.md'], name: 'b.md' });
  first.screen.asked(click(2, 'b.md'));
  await first.settled();
  const second = pageOn(env); // 上一页存在 a.md 那一格，b.md 这一格是空的
  assert.deepEqual(await second.screen.enter(click(2, 'b.md')), { again: false, id: env.ids['b.md'], name: 'b.md' });
  second.screen.front(click(2, 'b.md'), { id: env.ids['b.md'], name: 'b.md' });
  second.screen.asked(click(3, 'b.md'));
  second.screen.front(click(3, 'b.md'), { id: env.ids['c.md'], name: 'c.md' });
  await second.settled();
  assert.deepEqual(await pageOn(env).screen.enter(click(3, 'b.md')), { again: true, id: env.ids['c.md'], name: 'c.md' });
});

test('两台 Mac 的编号不一样：重来各认各的那几份，不管哪台后动', async () => {
  const env = await rig();
  const file = (path) => ({ id: env.ids[path], name: path });
  const [one, two] = [pageOn(env), pageOn(env)];
  await one.screen.enter(click(3, 'a.md'));
  one.screen.front(click(3, 'a.md'), file('a.md'));
  await one.settled();
  await two.screen.enter(click(9, 'b.md'));
  two.screen.front(click(9, 'b.md'), file('b.md'));
  await two.settled();
  one.screen.front(click(3, 'a.md'), file('a.md')); // 发现被接手，另领一个
  await one.settled();
  two.screen.front(click(9, 'b.md'), file('c.md'));
  await two.settled();
  assert.deepEqual((await pageOn(env).screen.enter(click(3, 'a.md'))).name, 'a.md');
});

test('按标签分了格的：问了没听到回答、又问一遍，还是同一个画面；关掉的那个不来认别人的', async () => {
  const env = await rig();
  const slot = { state: null };
  let deaf = true;
  const one = pageOn(env, { slot, alone: true, net: async (send) => {
    const answer = await send();
    if (deaf) throw Object.assign(new Error('没听到'), { code: 'unavailable' });
    return answer;
  } });
  await assert.rejects(one.screen.enter(click(1, 'a.md')));
  await assert.rejects(one.screen.enter({ ...click(1, 'a.md'), moved: true }), undefined, '没问成就切走了，切回来再问');
  deaf = false;
  one.screen.front(click(1, 'a.md'), { id: env.ids['a.md'], name: 'a.md' });
  await one.settled();
  const { views } = await env.saved();
  assert.deepEqual([views.length, slot.state.page], [1, { session: S, id: views[0].page }]);
  const other = pageOn(env, { alone: true });
  assert.deepEqual([(await other.screen.enter(click(1, 'a.md'))).again, names(other.screen)], [false, []]);
});

test('新开的一页停在哪：先取同一种设备最近停的，没有才取别的设备的；自己那一格记着的最先', async () => {
  const env = await rig();
  const at = async (on, name, place, slot) => {
    const one = pageOn(env, { on, alone: true, slot: slot ?? { state: null } });
    await one.screen.enter(click(1, name));
    one.screen.front(click(1, name), { id: env.ids[name], name });
    const found = one.screen.stayed(S, env.ids[name]);
    if (place) one.screen.stay(S, env.ids[name], { place });
    await one.settled();
    return found?.place;
  };
  const cell = { state: null };
  await at('mac', 'a.md', 'Mac 早先', cell);
  await at('mac', 'a.md', 'Mac 后来');
  await at('ios', 'a.md', '手机刚看的');
  await at('ios', 'b.md', '只有手机看过');
  assert.deepEqual([await at('mac', 'a.md'), await at('mac', 'b.md')], ['Mac 后来', '只有手机看过']);
  assert.equal(await at('mac', 'a.md', null, cell), 'Mac 早先');
});

test('接手的那一下，原来那页正有没交上的字、没发的批注：一样都不动，只换编号，名单还是它自己的', async () => {
  const env = await rig();
  const slot = { state: null };
  const first = pageOn(env, { slot });
  await first.screen.enter(click(1, 'a.md'));
  first.screen.front(click(1, 'a.md'), { id: env.ids['a.md'], name: 'a.md' });
  await first.settled();
  assert.deepEqual(slot.state, { unsent: [], page: { session: S, id: (await env.saved()).views[0].page } }, '编号当场存');
  first.own.opened(env.ids['a.md'], S);
  const steps = [{ key: 'text', after: 1, to: '断着网写的' }];
  const keep = first.own.keep(env.ids['a.md'], 'text', () => ({ prefix: 'w', last: 1, steps }));
  keep.changed();
  first.own.words.write('草稿', '写到一半的批注');
  await new Promise((done) => setTimeout(done, 80)); // 隔 50 毫秒存一次
  const mine = (state) => [state.unsent.map((one) => one.steps), state.words.map((one) => one.text)];
  const before = structuredClone(slot.state);
  assert.deepEqual(mine(before), [[steps], ['写到一半的批注']]);
  const was = before.page.id;
  // 后来的一页接手，又改了名单；它存编号时，原来那页存下的原样带着。
  const second = pageOn(env, { slot });
  assert.equal((await second.screen.enter(click(1, 'a.md'))).again, true);
  second.screen.front(click(1, 'a.md'), { id: env.ids['c.md'], name: 'c.md' });
  await second.settled();
  assert.deepEqual(slot.state, before);
  // 原来那页接着用：发现被接手，另领一个。
  first.screen.front(click(1, 'a.md'), { id: env.ids['b.md'], name: 'b.md' });
  await first.settled();
  steps.push({ key: 'text', after: 2, to: '又写了一句' });
  keep.changed();
  await new Promise((done) => setTimeout(done, 80));
  assert.deepEqual(mine(slot.state), [[steps], ['写到一半的批注']]);
  assert.notEqual(slot.state.page.id, was);
  assert.deepEqual([names(first.screen), names(second.screen)], [['a.md', 'b.md'], ['a.md', 'c.md']]);
  const { views } = await env.saved();
  assert.deepEqual(views.map((one) => one.files.map((file) => file.path)).sort(), [['a.md', 'b.md'], ['a.md', 'c.md']]);
  // 都交上、发出去了：只剩编号，重来还认得。
  steps.length = 0;
  first.own.words.write('草稿', null);
  keep.changed();
  await new Promise((done) => setTimeout(done, 80));
  assert.deepEqual(slot.state, { unsent: [], page: { session: S, id: views.find((one) => one.files.some((file) => file.path === 'b.md')).page } });
  assert.deepEqual(await pageOn(env, { slot }).screen.enter(click(1, 'a.md')), { again: true, id: env.ids['b.md'], name: 'b.md' });
});

for (const on of ['mac', 'ios']) {
  test(`App 重开以后又点了同一份，编号正好一样（${on}）：开的是点的那一份，不是上次停着的；名单还在，之后被收掉照样回到换看的那份`, async () => {
    const env = await rig();
    const file = (path) => ({ id: env.ids[path], name: path });
    const first = pageOn(env, { on });
    await first.screen.enter(click(1, 'a.md'));
    for (const path of ['a.md', 'b.md']) first.screen.front(click(1, 'a.md'), file(path));
    await first.settled();
    env.cells.clear();
    const second = pageOn(env, { on });
    assert.equal((await second.screen.enter(click(1, 'a.md'))).again, false);
    assert.deepEqual(names(second.screen), ['a.md', 'b.md']);
    // 还没开出来、或一时打不开，页面就被收掉了：那一格里已经有编号，也不算重来。
    const third = pageOn(env, { on });
    assert.equal((await third.screen.enter(click(1, 'a.md'))).again, false);
    for (const path of ['a.md', 'c.md']) third.screen.front(click(1, 'a.md'), file(path));
    await third.settled();
    assert.deepEqual(await pageOn(env, { on }).screen.enter(click(1, 'a.md')), { again: true, id: env.ids['c.md'], name: 'c.md' });
    assert.equal((await env.saved()).views.length, 1);
  });
}

test('App 重开以后头一问没听到回答，再问一遍：还不算重来', async () => {
  const env = await rig();
  const file = (path) => ({ id: env.ids[path], name: path });
  const first = pageOn(env);
  await first.screen.enter(click(1, 'a.md'));
  for (const path of ['a.md', 'b.md']) first.screen.front(click(1, 'a.md'), file(path));
  await first.settled();
  env.cells.clear();
  let deaf = true;
  const second = pageOn(env, { net: async (send) => {
    const answer = await send();
    if (deaf) throw Object.assign(new Error('没听到'), { code: 'unavailable' });
    return answer;
  } });
  await assert.rejects(second.screen.enter(click(1, 'a.md')));
  deaf = false;
  assert.equal((await second.screen.enter({ ...click(1, 'a.md'), moved: true })).again, false);
});

test('当场存编号：格子里没交上的字、没发的话原样带着；都清掉了编号还在。没带文件的一次都不多存', async () => {
  const env = await rig();
  const file = { id: env.ids['b.md'], name: 'b.md' };
  const left = { id: 'x', session: S, file: env.ids['a.md'], kind: 'text', prefix: 'w', last: 1, at: 1, steps: [{ key: 'text', after: 1, to: '断着网写的' }] };
  const said = { key: '草稿', text: '写到一半的批注', at: 1 };
  for (const [asked, page] of [['a.md', true], [null, false]]) {
    const slot = { state: { unsent: [left], words: [said] }, stored: 0 };
    const cell = { get state() { return slot.state; }, set state(value) { slot.state = value; slot.stored += 1; } };
    const one = pageOn(env, { slot: cell });
    await one.screen.enter(click(1, asked));
    one.screen.front(click(1, asked), file);
    await one.settled();
    assert.deepEqual([slot.state.unsent, slot.state.words, Boolean(slot.state.page), slot.stored], [[left], [said], page, page ? 1 : 0]);
    one.own.settle(left);
    one.own.words.write('草稿', null);
    await new Promise((done) => setTimeout(done, 80));
    assert.deepEqual(page ? [slot.state.unsent, Boolean(slot.state.page)] : slot.state, page ? [[], true] : null);
    // 下一页一直没问到自己是谁，也有字存了又清：上一页留下的编号还在。
    const two = pageOn(env, { slot: cell, net: () => Promise.reject(Object.assign(new Error('连不上'), { code: 'unavailable' })) });
    await assert.rejects(two.screen.enter(click(1, asked)));
    two.own.words.write('草稿', '又写');
    two.own.words.write('草稿', null);
    await new Promise((done) => setTimeout(done, 80));
    assert.equal(Boolean(slot.state?.page), page);
  }
});

test('切去别的会话以后，原来那个会话才问到编号：那一格里留的是现在这个会话的', async () => {
  const env = await rig();
  env.threads.s2 = env.threads[S];
  let open;
  const gate = new Promise((done) => { open = done; });
  const one = pageOn(env, { net: async (send, path, body) => {
    if (body.session === S) await gate;
    return send();
  } });
  const late = one.screen.enter(click(1, 'a.md'));
  await one.screen.enter({ ...click(2, 'b.md'), session: 's2', moved: true });
  const { page } = one.slot.state;
  open();
  await late;
  await new Promise((done) => setTimeout(done, 80));
  assert.deepEqual([page.session, one.slot.state.page], ['s2', page]);
});

for (const asked of ['a.md', null]) {
  test(`同一页里切去别的会话又切回来，再被收掉（${asked ? '带着文件' : '没带文件'}）：回到这个会话眼前那份`, async () => {
    const env = await rig();
    env.threads.s2 = env.threads[S];
    const file = (path) => ({ id: env.ids[path], name: path });
    const one = pageOn(env);
    await one.screen.enter(click(1, asked));
    for (const path of ['a.md', 'b.md']) one.screen.front(click(1, asked), file(path));
    await one.settled();
    const there = { ...click(1, asked), session: 's2' };
    await one.screen.enter({ ...there, moved: true });
    one.screen.front(there, file('c.md'));
    await one.screen.settled('s2');
    assert.deepEqual(await one.screen.enter({ ...click(1, asked), moved: true }), { again: true, id: env.ids['b.md'], name: 'b.md' });
    assert.equal(await one.screen.enter(click(1, asked)), null);
    await new Promise((done) => setTimeout(done, 80));
    assert.deepEqual(await pageOn(env).screen.enter(click(1, asked)), { again: true, id: env.ids['b.md'], name: 'b.md' });
  });
}

test('问不到自己是谁：照常用，后来问到了并进来；这一页自己去掉过的不再冒出来', async () => {
  const env = await rig();
  const file = (path) => ({ id: env.ids[path], name: path });
  const first = pageOn(env);
  await first.screen.enter(click(1, 'a.md'));
  for (const path of ['a.md', 'b.md', 'c.md']) first.screen.front(click(1, 'a.md'), file(path));
  await first.settled();
  let up = false;
  const second = pageOn(env, { net: (send) => (up ? send() : Promise.reject(Object.assign(new Error('连不上'), { code: 'unavailable' }))) });
  await assert.rejects(second.screen.enter(click(2, 'd.md')), { code: 'unavailable' });
  second.screen.front(click(2, 'd.md'), file('d.md'));
  second.screen.remove(S, env.ids['b.md']);
  assert.deepEqual(names(second.screen), ['d.md']);
  up = true;
  await second.settled();
  assert.deepEqual(names(second.screen), ['a.md', 'c.md', 'd.md']);
  assert.deepEqual((await env.saved()).views.map((one) => one.files.map((each) => each.path)), [['a.md', 'c.md', 'd.md']]);
});

test('数目和日子：每个画面最多 12 份，先去掉最久没到眼前的；最多 40 个画面；30 天没动静的清掉', async () => {
  const many = Array.from({ length: MOST + 2 }, (_, n) => `f${n}.md`);
  const env = await rig(many);
  const file = (path) => ({ id: env.ids[path], name: path });
  const one = pageOn(env);
  await one.screen.enter(click(1, 'f0.md'));
  for (const path of many.slice(0, MOST)) one.screen.front(click(1, 'f0.md'), file(path));
  one.screen.front(click(1, 'f0.md'), file('f0.md')); // f0 又看过，最久的是 f1
  for (const path of many.slice(MOST)) one.screen.front(click(1, 'f0.md'), file(path));
  await one.settled();
  const left = many.filter((path) => !['f1.md', 'f2.md'].includes(path));
  assert.deepEqual([names(one.screen), (await env.saved()).views[0].files.map((each) => each.path)], [left, left]);
  for (let n = 0; n < 41; n += 1) {
    const other = pageOn(env, { on: `other${String.fromCharCode(97 + Math.floor(n / 26), 97 + (n % 26))}` });
    await other.screen.enter(click(1, 'f3.md'));
  }
  assert.equal((await env.saved()).views.length, 40);
  assert.equal((await env.saved()).views.some((view) => view.on === 'mac'), false, '最久没动静的先走');
  env.clock.at += KEEP_MS;
  await pageOn(env, { on: 'ios' }).screen.enter(click(1, 'f3.md'));
  assert.deepEqual((await env.saved()).views.map((view) => [view.on, view.files]), [['ios', (await env.saved()).views[0].files]]);
});

test('会话换了工作目录：够不着的不列也不丢，换回来还在', async () => {
  const env = await rig();
  const file = (path) => ({ id: env.ids[path], name: path });
  const one = pageOn(env);
  await one.screen.enter(click(1, 'a.md'));
  one.screen.front(click(1, 'a.md'), file('a.md'));
  one.screen.front(click(1, 'a.md'), file('b.md'));
  await one.settled();
  const home = env.threads[S];
  const elsewhere = await tempDir('coda-artifacts-ws-');
  await writeFile(join(elsewhere, 'c.md'), '字');
  env.threads[S] = workspaceOf(elsewhere);
  const there = (await registerFile(env.host, env.state, { session: S, path: 'c.md' })).id;
  const two = pageOn(env);
  assert.deepEqual(await two.screen.enter(click(1, 'a.md')), { again: true, id: env.ids['b.md'], name: null });
  assert.deepEqual(names(two.screen), []);
  two.screen.front(click(1, 'a.md'), { id: there, name: 'c.md' });
  await two.settled();
  env.threads[S] = home;
  const three = pageOn(env);
  await three.screen.enter(click(1, 'a.md'));
  assert.deepEqual(names(three.screen), ['a.md', 'b.md']);
});

test('旧版的页面照旧能问能记，算一个画面；旧版写的文件读得进来，退回旧版也读得懂', async () => {
  const env = await rig();
  const file = (path) => ({ id: env.ids[path], name: path });
  // 旧版写的：一份。头一次用新版打开（从「打开…」进来），照今天的回到那一份。
  await env.post('/remember', { session: S, id: env.ids['a.md'], order: { at: env.now(), page: 'old1' } });
  const { views: _, ...before } = await env.saved();
  await writeFile(lastFile(env.state), JSON.stringify(before));
  const one = pageOn(env);
  assert.deepEqual(await one.screen.enter(click(0)), { again: true, id: env.ids['a.md'], name: 'a.md' });
  one.screen.front(click(0), file('b.md'));
  await one.settled();
  // 最外面还是旧版的样子。
  const saved = await env.saved();
  assert.deepEqual([saved.session, saved.path, saved.checkout, saved.views.length], [S, 'b.md', before.checkout, 1]);
  assert.ok(Number.isFinite(saved.order.at) && /^[a-z0-9]{1,32}$/.test(saved.order.page));
  assert.deepEqual(await env.post('/last', { session: S }), { path: 'b.md' });
  // 旧页面还开着，又开了 c.md、回了首页：不动新页面那个画面。
  await env.post('/remember', { session: S, id: env.ids['c.md'], order: { at: env.now(), page: 'old1' } });
  assert.deepEqual(await env.post('/last', { session: S }), { path: 'c.md' });
  await env.post('/forget', { session: S, order: { at: env.now(), page: 'old1' } });
  assert.deepEqual(await env.post('/last', { session: S }), { path: null });
  assert.deepEqual((await env.saved()).views.map((view) => [view.on, view.files.map((each) => each.path)]), [[null, ['c.md']], ['mac', ['a.md', 'b.md']]]);
  // 在旧版里又开过：多份名单没了，剩那一份，不出错。
  await writeFile(lastFile(env.state), JSON.stringify({ ...before, path: 'd.md' }));
  const two = pageOn(env);
  assert.deepEqual([await two.screen.enter(click(0)), names(two.screen)], [{ again: true, id: env.ids['d.md'], name: 'd.md' }, ['d.md']]);
});

test('模块还是旧版、没有这两条路由：照旧版的问和记', async () => {
  const env = await rig();
  const old = (send, path) => (/enter|keep/.test(path) ? Promise.reject(Object.assign(new Error('没有这个地址'), { code: 'not_found' })) : send());
  const one = pageOn(env, { net: old });
  assert.deepEqual(await one.screen.enter(click(1, 'a.md')), { again: false, id: null, name: null });
  one.screen.front(click(1, 'a.md'), { id: env.ids['a.md'], name: 'a.md' });
  one.screen.front(click(1, 'a.md'), { id: env.ids['b.md'], name: 'b.md' });
  await one.settled();
  const two = pageOn(env, { net: old });
  assert.deepEqual(await two.screen.enter(click(0)), { again: true, id: null, name: 'b.md' });
  two.screen.front(click(0), null);
  await two.settled();
  assert.deepEqual(await env.post('/last', { session: S }), { path: null });
});

test('请求不对的不收；坏掉的记录当没有', async () => {
  const env = await rig();
  const by = 'page1';
  for (const body of [{}, { by: '' }, { by: '../x' }]) await assert.rejects(env.post('/enter', { session: S, ...body }), { code: 'invalid' });
  for (const body of [{ by }, { by, n: 0, files: [] }, { by, n: 1, files: 'x' }, { by, n: 1, files: [{}] }]) await assert.rejects(env.post('/keep', { session: S, ...body }), { code: 'invalid' });
  const { page } = await env.post('/keep', { session: S, by, n: 1, files: [{ id: 'nope' }, { id: env.ids['a.md'], spot: { way: 'x'.repeat(5000) } }], current: 'nope' });
  const [view] = (await env.saved()).views;
  assert.deepEqual([view.page, view.current, view.files.map((one) => [one.path, one.spot])], [page, null, [['a.md', undefined]]]);
  for (const text of ['{', '{"session":"s1","views":[1,{"page":"x"}]}', '{"session":"别的"}']) {
    await writeFile(lastFile(env.state), text);
    assert.deepEqual((await env.post('/enter', { session: S, by, on: 'mac' })).files, []);
  }
  assert.ok((await readFile(lastFile(env.state), 'utf8')).endsWith('\n'));
});

test('刚打开的一份，登记一时读不出：这一报不算，什么都不写；读得出了再报，它和停在哪都在。早就在名单里的读不出不碍事', async () => {
  const it = await rig();
  const { 'a.md': a, 'b.md': b, 'c.md': c } = it.ids;
  const who = { session: S, by: 'p1', on: 'mac', opening: 1, asked: null };
  const put = (n, ids, current) => it.post('/keep', { ...who, n, files: ids.map((id, at) => ({ id, at: at + 1, spot: { y: at } })), current });
  await it.post('/enter', who);
  await put(1, [a], a);
  const was = await readFile(lastFile(it.state), 'utf8');
  const back = await it.blind('b.md');
  await assert.rejects(put(2, [a, b], b), { code: 'unavailable' });
  assert.equal(await readFile(lastFile(it.state), 'utf8'), was, '一个字节没变');
  await back();
  await put(3, [a, b], b);
  const come = async (by) => (({ current, files }) => [current, files.map(({ id, spot }) => [id, spot?.y])])(await it.post('/enter', { ...who, by }));
  assert.deepEqual(await come('p2'), [b, [[a, 0], [b, 1]]]);
  // 名单里已经有的：不去读它们的登记
  const backs = [await it.blind('a.md'), await it.blind('b.md')];
  await it.post('/keep', { ...who, by: 'p2', n: 1, files: [{ id: b, at: 1 }, { id: a, at: 2 }], current: a });
  assert.deepEqual(await come('p3'), [a, [[b, undefined], [a, undefined]]]);
  for (const one of backs) await one();
  // 没有了、坏了的照旧跳过
  await writeFile(join(fileDir(it.state, c), 'meta.json'), '{ 坏的');
  await it.post('/keep', { ...who, by: 'p3', n: 1, files: [a, c, '0'.repeat(24)].map((id) => ({ id, at: 1 })), current: c });
  assert.deepEqual(await come('p4'), [null, [[a, undefined]]]);
});

test('页面那边：头一次报时登记读不出，自己会再报；丢掉重来，刚打开的那份和停在哪都在', async () => {
  const env = await rig();
  const back = await env.blind('b.md');
  const one = pageOn(env);
  await one.screen.enter(click(1, 'b.md'));
  one.screen.front(click(1, 'b.md'), { id: env.ids['b.md'], name: 'b.md' });
  one.screen.stay(S, env.ids['b.md'], { y: 3 });
  await assert.rejects(one.screen.settled(S), { code: 'unavailable' });
  await back();
  await one.settled();
  const two = pageOn(env, { slot: one.slot });
  assert.deepEqual(await two.screen.enter(click(1, 'b.md')), { again: true, id: env.ids['b.md'], name: 'b.md' });
  assert.deepEqual(two.screen.stayed(S, env.ids['b.md']), { y: 3 });
});

test('去掉眼前这一份：真换成了别的、到了首页才去掉，和换过去是同一次；退回来的就是它自己，名单里还在、停在哪也在', async () => {
  const env = await rig();
  const file = (name) => ({ id: env.ids[name], name });
  const { 'a.md': a, 'b.md': b, 'c.md': c } = env.ids;
  const one = pageOn(env);
  await one.screen.enter(click(1, 'a.md'));
  for (const name of ['a.md', 'b.md', 'c.md']) one.screen.front(click(1, 'a.md'), file(name));
  one.screen.stay(S, c, { y: 9 });
  await one.settled();
  const kept = async () => { await one.settled(); const { views: [view] } = await env.saved(); return [view.current, view.files.map((each) => each.id)]; };
  const closing = { ...click(1, 'a.md'), closes: c };
  // 换过去没成，退回来的是它自己
  one.screen.front(closing, file('c.md'));
  assert.deepEqual([names(one.screen), one.screen.stayed(S, c)], [['a.md', 'b.md', 'c.md'], { y: 9 }]);
  assert.deepEqual(await kept(), [c, [a, b, c]]);
  // 途中又点了别的：那一次没带要去掉谁
  one.screen.front(click(1, 'a.md'), file('b.md'));
  assert.deepEqual(await kept(), [b, [a, b, c]]);
  one.screen.front(click(1, 'a.md'), file('c.md'));
  await one.settled();
  let changes = 0;
  const off = one.screen.onChange(() => { changes += 1; });
  one.screen.front(closing, file('b.md'));
  off();
  assert.equal(changes, 1, '一次改完');
  assert.deepEqual([names(one.screen), one.screen.stayed(S, c)], [['a.md', 'b.md'], undefined]);
  assert.deepEqual(await kept(), [b, [a, b]]);
  one.screen.front({ ...click(1, 'a.md'), closes: b }, null);
  assert.deepEqual(await kept(), [null, [a]]);
  // 去掉过的，后来才问到自己是谁也不再冒出来
  const two = pageOn(env, { slot: one.slot });
  let bad = true;
  const late = pageOn(env, { slot: two.slot, net: (send, path) => { if (bad && /enter/.test(path)) throw Object.assign(new Error('没听到'), { code: 'unavailable' }); return send(); } });
  await assert.rejects(late.screen.enter(click(1, 'a.md')));
  late.screen.front(click(1, 'a.md'), file('d.md'));
  late.screen.front({ ...click(1, 'a.md'), closes: a }, file('d.md'));
  bad = false;
  await late.settled();
  assert.deepEqual(names(late.screen), ['d.md']);
});

/* ---- 随机 ---- */

/** 产品：真的页面侧接真的模块。`rough`：路上丢的（没到、到了没听见回答）、晚到的旧请求、模块重启。 */
async function product(seed, { hasOpening = true, alone = false, rough = false, met = { blind: 0, stuck: 0 } } = {}) {
  const env = await rig();
  let heal = null; // 有一份的登记正读不出：报到模块一次就好了
  const arrive = async (send, path) => {
    try {
      return await send();
    } catch (error) {
      if (heal && /keep/.test(path) && error.code === 'unavailable') met.blind += 1;
      throw error;
    } finally {
      if (/keep/.test(path)) await heal?.();
    }
  };
  const { next, pick } = random(seed ^ 0x5eed);
  const past = [];
  const net = async (send, path) => {
    if (!rough) return arrive(send, path);
    if (next() < 0.1) env.restart();
    if (past.length > 0 && next() < 0.15) await pick(past)().catch(() => {}); // 早先的一句这会儿才到（或又到一次）
    const gone = Object.assign(new Error('没听到'), { code: 'unavailable' });
    const luck = next();
    if (luck < 0.1) throw gone;
    if (/keep/.test(path)) past.push(send);
    const answer = await arrive(send, path);
    if (luck < 0.2) throw gone;
    return answer;
  };
  return {
    async load(d) {
      const { tab } = d;
      const key = String(tab.args);
      let gone = false; // 页面没了，攒着没存的就不会再存进来
      const slot = { get state() { return d.slots.get(key) ?? null; }, set state(value) { if (!gone) d.slots.set(key, value); } };
      const { screen, settled } = pageOn(env, { on: d.on, slot, net, alone });
      let where = { session: S, opening: hasOpening ? tab.opening : undefined, asked: tab.args };
      let current = null;
      const front = async (file, { blind = false, closes } = {}) => {
        current = file;
        if (blind) {
          const back = await env.blind(file);
          heal = async () => { heal = null; await back(); };
        }
        screen.front({ ...where, ...(closes ? { closes: env.ids[closes] } : {}) }, file === null ? null : { id: env.ids[file], name: file });
        await settled();
        await heal?.();
      };
      const blank = alone && tab.args === null; // 没带文件的单份页：停在首页，不问也不记
      let back = null;
      try {
        back = await screen.enter(where);
      } catch {
        await settled().catch(() => {});
      }
      if (rough && !back && !blank) { // 这一次没问到：产品里人会看到首页，模型没有这回事，重新载入一次
        return this.load(d);
      }
      if (blank) assert.equal(back, null);
      else if (back.again && !alone) current = back.name;
      else await front(tab.args);
      return {
        front,
        async click(asked, opening) {
          where = { session: S, opening: hasOpening ? opening : undefined, asked };
          await front(asked);
        },
        async off(file) {
          if (current === file) return front(screen.beside(S, env.ids[file])?.name ?? null, { closes: file });
          screen.remove(S, env.ids[file]);
          return settled();
        },
        stuck() {
          met.stuck += 1;
          return front(current, { closes: current });
        },
        async look(place) {
          if (current === null) return;
          screen.stay(S, env.ids[current], { place });
          await settled();
        },
        places: () => screen.files(S).map((one) => `${one.name}${one.spot?.place ?? ''}`).sort(),
        list: () => names(screen).sort(),
        get current() { return current; },
        die() { gone = true; },
      };
    },
  };
}

const SHAPES = {
  'Mac 和 iPhone': { devices: [{ on: 'mac' }, { on: 'ios' }] },
  '没有打开编号的旧客户端': { devices: [{ on: 'mac' }, { on: 'ios' }], hasOpening: false },
};
const FROM = Number(process.env.SCREENS_FROM ?? 0), TIMES = Number(process.env.SCREENS_TIMES ?? 1); // 换一批种子、多跑几倍
/** 几十颗一起跑，回答出错的几颗。 */
async function sweep(count, run) {
  const bad = [];
  const seeds = Array.from({ length: count }, (_, n) => FROM + n);
  await Promise.all(Array.from({ length: 16 }, async () => {
    for (let seed = seeds.pop(); seed !== undefined; seed = seeds.pop()) {
      const found = await run(seed);
      if (found.length > 0) bad.push({ seed, ...found[0] });
    }
  }));
  return bad;
}

test('这套断言认得出旧写法：一个会话只记最后一份的、照字面的第一版，都红；定下的写法一颗不红', async () => {
  for (const [name, shape] of Object.entries(SHAPES)) {
    assert.deepEqual(await sweep(300, (seed) => walk([model('mine', shape)], seed, shape)), [], name);
    for (const how of ['last', 'spec']) assert.ok((await sweep(50, (seed) => walk([model(how, shape)], seed, shape))).length > 40, `${name} ${how}`);
  }
});

for (const [name, shape] of Object.entries(SHAPES)) {
  for (const rough of [false, true]) {
    test(`随机地开、换、滚到别处、去掉、丢掉、关掉、重开 App（${name}${rough ? '；路上有丢的、晚到的，模块会重启' : ''}）：每一步都和模型一样`, async () => {
      const met = { blind: 0, stuck: 0 };
      assert.deepEqual(await sweep(200 * TIMES, async (seed) => walk([model('mine', shape), await product(seed, { ...shape, rough, met })], seed, { ...shape, steps: 40, met })), []);
      // 两种难得的都真碰到过：平均每颗种子半次以上
      assert.ok(met.blind > 100 * TIMES && met.stuck > 100 * TIMES, JSON.stringify(met));
      if (shape.hasOpening !== false) assert.ok(met.same > 10 * TIMES, JSON.stringify(met));
      if (process.env.SCREENS_MET) console.log(name, rough, met);
    });
  }
}

for (const rough of [false, true]) {
  test(`一份文件一个标签以后，随机地开、从页面里换、丢掉、关掉、重开 App${rough ? '；路上有丢的、晚到的，模块会重启' : ''}：每个标签就那一份、停在原处，空的一页停在首页`, async () => {
    assert.deepEqual(await sweep(200 * TIMES, async (seed) => walkTabs(await product(seed, { alone: true, rough }), seed, SHAPES['Mac 和 iPhone'])), []);
  });
}

test('一份文件一个标签以后还照现在的找法（找最近的、抄名单）：那一趟认得出来', async () => {
  const bad = await sweep(30, async (seed) => walkTabs(await product(seed), seed, SHAPES['Mac 和 iPhone']));
  assert.ok(bad.length > 25, `${bad.length} 颗`);
});

test('记着的那份文件一时读不出：不当成没有，不盖掉；读得出了原样还在。坏了、不在了才当没有', async () => {
  const it = await rig();
  const [one, two] = Object.values(it.ids);
  await it.post('/enter', { session: S, by: 'p1', on: 'mac', opening: 1, asked: null });
  await it.post('/keep', { session: S, by: 'p1', on: 'mac', opening: 1, asked: null, n: 1, files: [{ id: one, at: 1 }, { id: two, at: 2 }], current: two });
  const file = lastFile(it.state);
  const back = await blinded(file);
  const come = (by) => it.post('/enter', { session: S, by, on: 'mac', opening: 1, asked: null });
  await assert.rejects(come('p2'), { code: 'unavailable' });
  await assert.rejects(it.post('/keep', { session: S, by: 'p1', on: 'mac', opening: 1, asked: null, n: 2, files: [], current: null }), { code: 'unavailable' });
  await assert.rejects(it.post('/last', { session: S }), { code: 'unavailable' });
  await back();
  assert.deepEqual((await come('p2')).files.map((each) => each.id), [one, two]);
  await writeFile(file, '{ 坏的');
  assert.deepEqual((await come('p3')).files, []);
});

test('重来时头一问没成，后来问到了：这一页已经开着的那一份，记着的停在哪也带回来；自己说过停在哪的照自己的', async () => {
  for (const own of [false, true]) {
    const it = await rig();
    const [name] = Object.keys(it.ids);
    const id = it.ids[name];
    const where = { session: S, opening: 1, asked: name };
    const ask = (path, body) => it.post(path.replace('boards', ''), body);
    const first = createScreen({ on: 'mac', order: pageOrder(), ask });
    await first.enter(where);
    first.front(where, { id, name });
    first.stay(S, id, { y: 7 });
    await first.settled(S);
    let bad = true;
    const again = createScreen({ on: 'mac', order: pageOrder(), waits: [1], ask: async (path, body) => {
      if (bad && path.endsWith('enter')) {
        bad = false;
        throw Object.assign(new Error('一时'), { code: 'unavailable' });
      }
      return ask(path, body);
    } });
    await assert.rejects(again.enter(where), { code: 'unavailable' });
    again.front(where, { id, name });
    if (own) again.stay(S, id, { y: 1 });
    await again.settled(S);
    assert.deepEqual([again.stayed(S, id), again.files(S).length], [{ y: own ? 1 : 7 }, 1]);
  }
});
