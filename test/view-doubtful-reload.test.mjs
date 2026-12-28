// 一批写结果不明的时候页面刷新或关掉，再打开：写进去过的不再写一遍，没写进去的补上。页面没听说过的别人的改动不拿旧值盖；
// 听说过的，人还没交上的那一笔照旧算后写的。
// 真的缓冲层、真的同步引擎、真的补交；写请求可以送不到、写进去了回答丢了、或者一直没有回答。
import assert from 'node:assert/strict';
import test from 'node:test';
import { createBuffer } from '../plugin/lib/buffer.mjs';
import { createComments } from '../plugin/lib/comments.mjs';
import { filesHandler } from '../plugin/lib/service.mjs';
import { connectDb } from '../plugin/view/host/capabilities/db.mjs';
import { createLiveStore } from '../vendor/open-artifacts/packages/live-store/src/engine.ts';
import { SYSTEM_TIMERS } from '../vendor/open-artifacts/packages/live-store/src/transport.ts';
import { slot } from './support/kept.mjs';
import { setup, waitFor } from './support/mock-coda.mjs';
import { docOf } from './support/view-db.mjs';

const codec = {
  collections: ['elements'],
  metaPath: 'board/meta',
  decompose: (value) => new Map(Object.entries(value)),
  compose: (documents) => ({ value: Object.fromEntries(documents) }),
  replaceOnly: () => false,
  refuse: () => undefined,
};

/**
 * net.how：写请求的下场。'up' 照常；'fail' 当场失败；'hang' 一直没有回答。net.arrives：'fail'、'hang' 时是不是先到了模块。
 * open() 开一页；page.close() 是刷新或关掉：先交、再存底，之后这一页什么都做不了。
 */
async function desk(t) {
  const env = await setup();
  env.buffer = createBuffer({ host: env.mock.host, state: env.state, writeDelayMs: 5, idleMs: 60_000, heartbeatMs: 60_000, watchDelayMs: 20 });
  env.handler = filesHandler(env.buffer, createComments({ host: env.mock.host, state: env.state, buffer: env.buffer }), env.state);
  const net = { how: 'up', arrives: false, next: [], sent: [], gone: new Set() }; // next：接下来几个写请求各自的下场，用完回到 how // gone：走了的页面的写入来源，它再发什么都到不了
  const real = globalThis.fetch;
  globalThis.fetch = async (url, init = {}) => {
    const path = String(url).slice('coda-view://service/files/'.length);
    const writing = path.endsWith('/write');
    const serve = () => env.handler(new Request(`http://service/${path}`, init), { caller: { local: true }, signal: init.signal ?? new AbortController().signal });
    const origin = writing ? JSON.parse(init.body).origin : null;
    if (net.gone.has(origin)) throw new TypeError('页面走了');
    if (writing) net.sent.push(JSON.parse(init.body));
    const how = writing ? (net.next.shift() ?? net.how) : 'up';
    if (how === 'up') {
      const answer = await serve();
      init.signal?.throwIfAborted();
      return answer;
    }
    if (net.arrives) await serve();
    if (how === 'fail') throw new TypeError('Failed to fetch');
    return new Promise((_, reject) => {
      if (init.signal?.aborted) reject(init.signal.reason);
      init.signal?.addEventListener('abort', () => reject(init.signal.reason), { once: true });
    });
  };
  const { id } = await env.buffer.open({ session: 's1', path: 'board.board.json' });
  const client = slot();
  const pages = [];
  const asked = []; // 各页交过的写
  t.after(async () => {
    for (const page of pages) page.die();
    // 走了的页面排着的写还会轮到：等它们都有了下场，免得漏进下一条用例的网络。
    for (let n = 0; n < asked.length; n += 1) await asked[n];
    await new Promise((resolve) => setTimeout(resolve, 20));
    globalThis.fetch = real;
    await env.buffer.close();
  });
  return {
    net, client, id, env,
    /** `luck`：编辑器每次抽的随机数（头一次再交等多久：0 是 300 毫秒，1 是 800 毫秒），不给就真的随机。 */
    async open({ limitMs = 400, luck } = {}) {
      const { unsent, told, coda } = client.page();
      unsent.opened(id, 's1');
      const reported = [];
      const db = await connectDb({ id, session: 's1', report: (event) => reported.push(event), unsent, attemptMs: limitMs, limitMs });
      const batches = []; // 交下来过的批：各自改了哪几个
      const write = (writes, again) => {
        batches.push(writes.map(({ path }) => path.slice('elements/'.length)).join());
        const turn = db.capability.write(writes, again);
        asked.push(turn.catch(() => {}));
        return turn;
      };
      const timers = luck === undefined ? SYSTEM_TIMERS : { ...SYSTEM_TIMERS, random: () => luck };
      const live = createLiveStore({ transport: { ...db.capability, write }, codec, initial: {}, timers });
      await waitFor(() => live.getSnapshot().loadState === 'live', '编辑器载入');
      let dead = false;
      const page = {
        live, told, batches,
        /** 放弃过几批。 */
        gaveUp: () => reported.filter((event) => event.type === 'write-failed').length,
        type: (name, patch) => live.commit({ ...live.value(), [`elements/${name}`]: { ...live.value()[`elements/${name}`], ...patch } }),
        shows: (name) => live.value()[`elements/${name}`],
        close() {
          void live.flush();
          unsent.leave();
          for (const body of net.sent) if (!body.origin.startsWith('unsent-')) net.gone.add(body.origin);
          page.die();
        },
        die() {
          if (dead) return;
          dead = true;
          coda.setState = () => {};
          live.dispose();
          db.close();
        },
      };
      pages.push(page);
      return page;
    },
    now: async (name) => (await docOf(env.buffer, id, `elements/${name}`)),
    agent: (name, patch) => env.buffer.write(id, [{ op: 'update', path: `elements/${name}`, patch }], { actor: 'agent' }),
  };
}

/** 补交发出去的真写（不算问编号的那些）里，碰到 `name` 的补丁。 */
const rewritten = (net, from, name) => net.sent.slice(from).filter((body) => body.origin.startsWith('unsent-')).flatMap((body) => body.writes).filter((write) => write.path === `elements/${name}`).map((write) => write.patch);

/**
 * 头一批改 e3 的字，结果不明。`moment`：关页面的时刻——'头一次'（请求还没回答）、'两批之间'（放弃了，等着再交）、'再交中'（再交的请求没回答）。
 * 后面还排着：e3 自己接着的一步（`then`：'人二' 再改，'原' 改回去，null 没有）和 e4 的一步。
 */
async function doubt(d, page, { moment, arrived, then }) {
  d.net.how = moment === '头一次' ? 'hang' : 'fail';
  d.net.arrives = arrived;
  const before = (await d.now('e3')).text;
  page.type('e3', { text: '人一' });
  await waitFor(() => d.net.sent.length >= 1, '头一批发出去');
  // 发出去了不等于进了模块：说好写进去的，进去了才算数，不然别人接着改的那一下反倒落在它前头。
  if (arrived) await waitFor(async () => (await d.now('e3')).text === '人一', '头一批进了模块');
  if (moment !== '头一次') await waitFor(() => page.gaveUp() >= 1, '放弃了');
  if (moment === '再交中') d.net.how = 'hang';
  if (then !== null) page.type('e3', { text: then === '原' ? before : then });
  page.type('e4', { text: '人四' });
  if (moment === '再交中') await waitFor(() => d.net.sent.length >= 2 && page.gaveUp() === 1, '再交发出去', 8000);
  // 留底存的是最后这几步。
  await waitFor(() => d.client.entries()[0]?.steps.some((step) => step.key === 'elements/e4'), '留了底');
  return before;
}

for (const moment of ['头一次', '两批之间', '再交中']) {
  for (const arrived of [true, false]) {
    for (const then of [null, '人二', '原']) {
      for (const others of ['没有', '关之前', '关之后']) {
        const name = `${moment}关页面，头一批${arrived ? '写进去了' : '没写进去'}，接着${then === null ? '没再改' : then === '原' ? '改回原样' : '又改了'}，别人${others === '没有' ? '没改' : `${others}改了同一处`}`;
        test(name, { timeout: 20_000 }, async (t) => {
          const d = await desk(t);
          const page = await d.open();
          const before = await doubt(d, page, { moment, arrived, then });
          if (others === '关之前') {
            await d.agent('e3', { text: '别人改的' });
            // 页面听到了（事件流还通着）。
            await new Promise((resolve) => setTimeout(resolve, 100));
          }
          page.close();
          if (others === '关之后') await d.agent('e3', { text: '别人改的' });
          d.net.how = 'up';
          const from = d.net.sent.length;
          const next = await d.open();
          await waitFor(() => next.told.length >= 1 || d.client.kept === null, '补交完');
          const mine = then === null ? '人一' : then === '原' ? before : then;
          // 关之前改的页面听说过：人还没交上的那一笔算后写的，和一直开着一样。头一批写进去过的话，后一笔「改之前」记的是头一批写的样子，
          // 现在不是了，说对不上（一直开着是照写的，见下面那一条和 docs/module-api.md 第 9 节的已知局限）。
          const written = others === '没有' || (others === '关之前' && !arrived);
          assert.equal((await d.now('e3')).text, written ? mine : '别人改的');
          assert.equal((await d.now('e4')).text, '人四', '排在后面的那一步补上了');
          assert.ok(rewritten(d.net, from, 'e4').length > 0, '是这次补交写的');
          // 写进去过的不再写一遍。
          if (arrived) assert.deepEqual(rewritten(d.net, from, 'e3').filter((patch) => patch.text === '人一' || then === null), []);
          // 自己有一步没补上就告诉人；都写进去过就不提。
          const stuck = !written && (!arrived || then !== null);
          assert.equal(next.told[0]?.stuck != null, stuck, '告诉人的');
        });
      }
    }
  }
}

test('页面一直开着：头一批写进去了、没等到回答，别人改了同一处，后一笔网通以后照写', { timeout: 20_000 }, async (t) => {
  const d = await desk(t);
  const page = await d.open();
  await doubt(d, page, { moment: '两批之间', arrived: true, then: '人二' });
  await d.agent('e3', { text: '别人改的' });
  d.net.how = 'up';
  await waitFor(() => page.live.getSnapshot().pending === 0 && page.live.getSnapshot().flights === 0, '开着交完', 15_000);
  assert.deepEqual([(await d.now('e3')).text, (await d.now('e4')).text], ['人二', '人四']);
});

// 头一批没送到的时候，后面已经排了三批（扣住没发，编号白占了）：之后真发出去的编号落得靠后，重开后照样问得到。
test('后面扣住过三批：之后写进去、回答丢了的那一批，重开后认得出，别人的改动不被盖', { timeout: 30_000 }, async (t) => {
  const d = await desk(t);
  // 后面三批退回来以后各自再停 350 毫秒才到点：头一批等得比这短的话，轮到它们时可能只有头一样到了点、自己先走。这里要三样一起走，头一批等最久的那一档。
  const page = await d.open({ limitMs: 6000, luck: 1 });
  d.net.how = 'hang';
  page.type('e3', { text: '人一' });
  await waitFor(() => d.net.sent.length >= 1, '头一批发出去');
  for (const [name, count] of [['e4', 2], ['e5', 3], ['e8', 4]]) {
    page.type(name, { text: `人改 ${name}` });
    await waitFor(() => page.batches.length === count, `${name} 自成一批排上了`);
  }
  // 放弃头一批；再交时送到，后面那一批写进去了、回答丢了。
  d.net.next = ['up'];
  d.net.how = 'fail';
  d.net.arrives = true;
  await waitFor(() => page.gaveUp() >= 2, '后面那一批也结果不明', 20_000);
  await new Promise((resolve) => setTimeout(resolve, 1500)); // 留底隔一会儿才存
  const merged = d.net.sent.at(-1);
  assert.deepEqual([merged.writeId.endsWith('-5'), merged.writes.map((write) => write.path).sort()], [true, ['elements/e4', 'elements/e5', 'elements/e8']]);
  page.close();
  await d.agent('e4', { text: '别人改的' });
  d.net.how = 'up';
  const from = d.net.sent.length;
  const next = await d.open();
  await waitFor(() => d.client.kept === null || next.told.length >= 1, '补交完');
  assert.ok(d.net.sent.slice(from).some((body) => body.origin.startsWith('unsent-')), '这次真的补交过（问过编号）');
  assert.deepEqual([(await d.now('e3')).text, (await d.now('e4')).text, (await d.now('e5')).text, (await d.now('e8')).text], ['人一', '别人改的', '人改 e5', '人改 e8']);
  assert.deepEqual(d.net.sent.slice(from).filter((body) => body.writes[0].path !== 'elements/unsent-probe'), [], '一处也不用再写');
  assert.equal(next.told[0]?.stuck ?? null, null);
});
