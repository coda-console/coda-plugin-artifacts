// 编辑器同步引擎（live-store）：人的改动先显示、最多 16 毫秒后才记成一份份文档。这一瞬间里写入的回答、重新载入的结果到了，那处改动不能丢。
import assert from 'node:assert/strict';
import test from 'node:test';
import { createLiveStore } from '../vendor/open-artifacts/packages/live-store/src/engine.ts';
import { waitFor } from './support/mock-coda.mjs';
import { docOf, start } from './support/view-db.mjs';

// 值就是「路径 → 文档」，只管 elements。
const codec = {
  collections: ['elements'],
  metaPath: 'board/meta',
  decompose: (value) => new Map(Object.entries(value)),
  compose: (documents) => ({ value: Object.fromEntries(documents) }),
  replaceOnly: () => false,
  refuse: () => undefined,
};
const text = (live, path, words) => live.commit({ ...live.value(), [path]: { ...live.value()[path], text: words } });

/** 引擎，和它要的存储（`transport`）；写入的回答交给引擎之前先做 `net.answered`。 */
async function engine(t, transport, options = {}) {
  const net = { answered: null };
  const before = () => {
    const act = net.answered;
    net.answered = null;
    act?.();
  };
  const live = createLiveStore({
    transport: { ...transport, write: (writes) => transport.write(writes).finally(before) },
    codec, initial: {}, ...options,
  });
  t.after(() => live.dispose());
  return { live, net };
}

test('一批在途时助手改了同一字段；回执套上前一瞬间人改了别处：那处改动留着，也写进去', { timeout: 10_000 }, async (t) => {
  const { db, buffer, id, agent } = await start(t, {});
  const { live, net } = await engine(t, {
    ...db.capability,
    async write(writes) {
      const receipt = await db.capability.write(writes);
      if (writes[0].path === 'elements/e3') {
        await agent('elements/e3', '助手');
        await waitFor(() => heard, '事件到了视图');
      }
      return receipt;
    },
  });
  let heard = false;
  t.after(db.capability.onChange(({ changes }) => (heard ||= changes['elements/e3']?.text === '助手')));
  await waitFor(() => live.getSnapshot().loadState === 'live', '编辑器载入');
  net.answered = () => text(live, 'elements/e8', '人二');
  text(live, 'elements/e3', '人一');
  await live.flush();
  assert.equal(live.value()['elements/e8'].text, '人二');
  await live.flush();
  assert.deepEqual([(await docOf(buffer, id, 'elements/e3')).text, (await docOf(buffer, id, 'elements/e8')).text], ['助手', '人二']);
  assert.equal(live.getSnapshot().pending, 0);
});

const stored = (documents) => {
  const docs = structuredClone(documents);
  return {
    docs,
    get: async (path) => docs[path] ?? null,
    list: async () => Object.entries(docs).map(([path, data]) => ({ path, data })),
    write: async (writes) => { for (const write of writes) docs[write.path] = { ...docs[write.path], ...write.patch }; },
    onChange: () => () => {},
  };
};
const TWO = { 'elements/a': { text: '甲' }, 'elements/b': { text: '乙' } };

test('一批被拒（那个文档没了），回答套上前一瞬间人改了别处：那处改动留着，也写进去', { timeout: 10_000 }, async (t) => {
  const store = stored(TWO);
  const { live, net } = await engine(t, {
    ...store,
    async write(writes) {
      if (writes[0].path === 'elements/a') throw Object.assign(new Error('没有这个文档'), { code: 'not_found' });
      return store.write(writes);
    },
  });
  await waitFor(() => live.getSnapshot().loadState === 'live', '编辑器载入');
  net.answered = () => text(live, 'elements/b', '人二');
  text(live, 'elements/a', '人一');
  await live.flush();
  assert.equal(live.value()['elements/b'].text, '人二');
  await live.flush();
  assert.equal(store.docs['elements/b'].text, '人二');
});

test('先用存着的副本，期间改过；重新载入的结果套上前一瞬间的改动留着，也写进去', { timeout: 10_000 }, async (t) => {
  const store = stored({ ...TWO, 'elements/a': { text: '别人改的' } });
  let list = () => Promise.reject(Object.assign(new Error('连不上'), { code: 'unavailable' }));
  const { live } = await engine(t, { ...store, list: () => list() }, {
    cache: { read: () => Object.entries(TWO).map(([path, data]) => ({ path, data })), write() {} },
  });
  await waitFor(() => live.getSnapshot().loadState === 'cached', '显示存着的副本');
  const gate = Promise.withResolvers();
  list = () => gate.promise.then(store.list);
  live.retry();
  text(live, 'elements/b', '人二');
  gate.resolve();
  await waitFor(() => live.getSnapshot().loadState === 'live', '重新载入', 1000);
  assert.deepEqual(live.value(), { 'elements/a': { text: '别人改的' }, 'elements/b': { text: '人二' } });
  await live.flush();
  assert.equal(store.docs['elements/b'].text, '人二');
});

/* ---------- 重读期间先后压着不发，等着的 flush() 总会结束 ---------- */

// 先后是 board/meta 的 order；重排只要对得上这里的几步就行。
const ordered = {
  ...codec,
  collections: ['board'],
  order: { field: 'order', rebase: (_base, mine) => mine, implied: (stored, mine) => stored.join() === mine.join() },
};
const META = 'board/meta';
/** 引擎载入好了、正在重读（listing 扣着）；回答 { live, store, answer }，answer(错误) 放行这一次重读。 */
async function rereading(t, { timers } = {}) {
  const store = stored({ [META]: { order: ['a', 'b', 'c'] } });
  let gate = null;
  let heard;
  const live = createLiveStore({
    codec: ordered, initial: {}, ...(timers ? { timers } : {}),
    transport: { ...store, list: async () => (await gate?.promise, store.list()), onChange: (listener) => ((heard = listener), () => {}) },
  });
  t.after(() => live.dispose());
  await waitFor(() => live.getSnapshot().loadState === 'live', '编辑器载入');
  gate = Promise.withResolvers();
  const first = gate;
  // 流重新开始了（换了 epoch）：从头重读。
  const resync = () => heard({ changes: {}, resync: true });
  resync();
  assert.equal(live.caughtUp(), false);
  return {
    live, store, resync,
    order: (...ids) => live.commit({ ...live.value(), [META]: { order: ids } }),
    again: () => (gate = Promise.withResolvers()),
    answer: (error) => (error ? first.reject(error) : first.resolve()),
  };
}
const ends = async (flushing) => assert.equal(await Promise.race([flushing.then(() => '结束'), new Promise((done) => setTimeout(done, 1000, '还没结束'))]), '结束');

test('重读期间调了先后、别人也调成了一样的：读完没有要写的，等着的 flush() 结束', { timeout: 10_000 }, async (t) => {
  const { live, store, order, answer } = await rereading(t);
  order('b', 'c', 'a');
  const flushing = live.flush();
  assert.equal(live.getSnapshot().pending, 1);
  store.docs[META] = { order: ['b', 'c', 'a'] };
  answer();
  await ends(flushing);
  assert.equal(live.getSnapshot().pending, 0);
  assert.equal(live.getSnapshot().status, 'ready');
});

test('重读期间调了先后又调回来：没有要写的了，不等读完 flush() 就结束', { timeout: 10_000 }, async (t) => {
  const { live, order } = await rereading(t);
  order('b', 'c', 'a');
  const flushing = live.flush();
  order('a', 'b', 'c');
  await ends(flushing);
  assert.equal(live.getSnapshot().pending, 0);
});

test('重读期间调了先后，这次没读成：flush() 不干等下一次，改动留着，读到了再写', { timeout: 10_000 }, async (t) => {
  const { live, store, order, answer, again } = await rereading(t);
  order('b', 'c', 'a');
  const flushing = live.flush();
  const next = again();
  answer(Object.assign(new Error('连不上'), { code: 'unavailable' }));
  await ends(flushing);
  assert.equal(live.getSnapshot().pending, 1);
  assert.deepEqual(store.docs[META].order, ['a', 'b', 'c']);
  next.resolve();
  await waitFor(() => store.docs[META].order.join() === 'b,c,a', '读到之后写进去');
});

test('一次重读没读完又要再读一次：先后还压着，flush() 等到真写进去', { timeout: 10_000 }, async (t) => {
  const { live, store, order, resync, answer, again } = await rereading(t);
  order('b', 'c', 'a');
  let done = false;
  const flushing = live.flush().then(() => (done = true));
  resync();
  const next = again();
  answer();
  await new Promise((later) => setTimeout(later, 100));
  assert.deepEqual([done, live.caughtUp(), store.docs[META].order], [false, false, ['a', 'b', 'c']]);
  next.resolve();
  await ends(flushing);
  assert.deepEqual(store.docs[META].order, ['b', 'c', 'a']);
});
