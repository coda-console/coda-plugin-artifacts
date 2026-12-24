// 参数能力（capabilities/params.mjs）单独跑：模块是一个假的（按说好的规矩收写、按顺序发事件），时机、丢回答、重启都由测试定。
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { connectParams } from '../plugin/view/host/capabilities/params.mjs';
import { tuneFormat } from '../plugin/lib/formats/tune.mjs';
import { sleep, waitFor } from './support/mock-coda.mjs';

const fail = (code) => Object.assign(new Error(code), { code });
const docsOf = (values) => Object.fromEntries(Object.entries(values).map(([name, value]) => [`keys/${name}`, { value }]));

/** 假模块。plan() 决定下一次写怎样：'ok'、'before'（没到）、'after'（写了，回答丢了）；事件攒在 queue 里，deliver() 交一条。 */
function fake(values, { plan = () => 'ok', auto = true } = {}) {
  const store = new Map(Object.entries(values));
  const events = [];
  const at = { epoch: 'e1', seq: 0, version: 1 };
  const batches = [];
  const reports = [];
  let queue = [];
  const page = connectParams({
    isPath: tuneFormat.isPath, validate: tuneFormat.validate, timing: { retryMs: [1, 2], settleMs: 200 }, report: (event) => reports.push(event),
    async write(writes) {
      batches.push(writes);
      await sleep(0);
      const how = plan();
      if (how === 'before') throw fail('unavailable');
      for (const { op, path } of writes) if (op === 'update' && !store.has(path.slice(5))) throw fail('not_found');
      commit(Object.fromEntries(writes.map(({ op, path, patch, data }) => [path.slice(5), op === 'delete' ? undefined : (patch ?? data).value])));
      if (how === 'after') throw fail('unavailable');
      return { epoch: at.epoch, seq: at.seq };
    },
  });
  function commit(changes) {
    for (const [name, value] of Object.entries(changes)) value === undefined ? store.delete(name) : store.set(name, value);
    at.seq += 1;
    at.version += 1;
    queue.push({ type: 'change', epoch: at.epoch, seq: at.seq, version: at.version, changes: Object.fromEntries(Object.entries(changes).map(([name, value]) => [`keys/${name}`, value === undefined ? null : { value }])) });
    if (auto) mod.deliver(Infinity);
  }
  const snapshot = () => ({ type: 'snapshot', epoch: at.epoch, seq: at.seq, version: at.version, documents: [...store].map(([name, value]) => ({ path: `keys/${name}`, data: { value } })) });
  const mod = {
    page, batches, reports, events, commit,
    values: () => Object.fromEntries(store),
    seen: () => Object.fromEntries(page.capability.entries()),
    deliver(count = 1) {
      for (const event of queue.splice(0, count)) page.take(event);
    },
    late: (event) => page.take(event),
    snapshot,
    /** 断开再连：没到的事件不要了，重取快照。restart 为真换一个进程。 */
    reconnect(restart = false) {
      queue = [];
      if (restart) Object.assign(at, { epoch: `e${Number(at.epoch.slice(1)) + 1}`, seq: 0 });
      page.take(snapshot());
      page.take({ type: 'connection', connected: true });
    },
  };
  page.take(snapshot());
  return mod;
}

test('一份文档没变就是同一个对象；变了的才换', () => {
  const mod = fake({ a: 1, b: 2 });
  const { capability: params } = mod.page;
  const docs = params.docs();
  mod.late(mod.snapshot());
  assert.equal(params.docs(), docs);
  mod.commit({ a: 5 });
  assert.notEqual(params.docs(), docs);
  assert.deepEqual(params.docs(), docsOf({ a: 5, b: 2 }));
  assert.equal(params.version(), 2);
});

test('先后照文件里的；事件晚到、旧快照晚到都不往回走', async () => {
  const mod = fake({ b: 1, a: 2, 'x/y': 3 }, { auto: false });
  const old = mod.snapshot();
  assert.deepEqual(Object.keys(mod.seen()), ['b', 'a', 'x/y']);
  mod.page.capability.set({ a: 9 });
  await waitFor(() => mod.values().a === 9);
  assert.equal(mod.page.capability.caughtUp(), false, '写成了，事件还没到');
  mod.late(old);
  assert.equal(mod.seen().a, 9);
  mod.deliver();
  assert.equal(mod.page.capability.caughtUp(), true);
  mod.late(old);
  assert.equal(mod.seen().a, 9);
});

test('一批里有一个被拒：拆开送，别的照样写进去；被拒的收回并说一句', async () => {
  const mod = fake({ a: 1, b: 2, c: 3 }, { auto: false });
  const said = [];
  const { capability: params } = mod.page;
  params.onChange((event) => event.said && said.push(event.said));
  mod.commit({ b: undefined }); // 别处删了，这一页还不知道
  params.set({ a: 10, b: 20, c: 30 });
  await waitFor(() => mod.values().c === 30 && said.length === 1);
  mod.deliver(Infinity);
  assert.deepEqual(mod.seen(), { a: 10, c: 30 });
  assert.match(said[0], /参数 b 已经不在文件里了/);
  assert.equal(await params.settled(), true);
  assert.equal(params.undo(), true);
  assert.deepEqual(mod.seen(), { a: 1, c: 3 });
  assert.deepEqual(mod.reports.at(-1).type, 'editor-sync');
});

test('settled 等到事件也到了才算；等不到就说没有', async () => {
  const mod = fake({ a: 1 }, { auto: false });
  mod.page.capability.set({ a: 2 });
  assert.equal(await mod.page.capability.settled(), false);
  const waiting = mod.page.capability.settled();
  mod.deliver();
  assert.equal(await waiting, true);
});

test('占位：没弄清之前撤销等着，不越过它；填上是一步，不要了就当没有过', () => {
  const mod = fake({ a: 1, b: 2 });
  const { capability: params } = mod.page;
  params.set({ a: 5 });
  const place = params.place();
  assert.equal(params.canUndo(), 'waiting');
  assert.equal(params.undo(), 'waiting');
  assert.equal(mod.seen().a, 5);
  mod.commit({ b: 7 });
  place.fill(docsOf({ a: 5, b: 2 }), docsOf({ a: 5, b: 7 }));
  place.drop(); // 只算一次
  assert.equal(params.undo(), true);
  assert.deepEqual(mod.seen(), { a: 5, b: 2 });
  params.place().drop();
  assert.equal(params.canUndo(), true);
  assert.equal(params.canRedo(), true, '没写成的不清掉能重做的');
  assert.equal(params.undo(), true);
  assert.deepEqual(mod.seen(), { a: 1, b: 2 });
});

test('文件没了：不再送，等着的都有回答', async () => {
  const mod = fake({ a: 1 }, { plan: () => 'before' });
  mod.page.capability.set({ a: 2 });
  const waiting = mod.page.capability.settled();
  mod.late({ type: 'gone' });
  assert.equal(await waiting, false);
  await sleep(10);
  const count = mod.batches.length;
  await sleep(20);
  assert.equal(mod.batches.length, count);
});

/** 定得住的随机数。 */
const dice = (seed) => {
  let s = seed;
  return (n) => {
    s = (s * 1103515245 + 12345) % 2147483648;
    return Math.floor((s / 2147483648) * n);
  };
};
const NAMES = ['a', 'b', 'c', 'x/y'];

test('随机：没有别人时，撤销重做和「把每一步的整份都留着」一样', async () => {
  for (let seed = 1; seed <= 60; seed += 1) {
    const roll = dice(seed);
    const mod = fake({ a: 0, b: 0, c: 0, 'x/y': 0 }, { plan: () => ['ok', 'ok', 'before', 'after'][roll(4)] });
    const { capability: params } = mod.page;
    const kept = [mod.seen()];
    let at = 0;
    for (let step = 0; step < 40; step += 1) {
      const what = roll(6);
      if (what < 3) {
        const next = Object.fromEntries(NAMES.filter(() => roll(2)).map((name) => [name, roll(4)]));
        const before = kept[at];
        const changed = Object.entries(next).some(([name, value]) => before[name] !== value);
        assert.equal(params.set(next), changed);
        if (changed) kept.splice(at += 1, Infinity, { ...before, ...next });
      } else if (what === 3) {
        const can = at < kept.length - 1;
        assert.equal(params.redo(), can, `种子 ${seed}`);
        if (can) at += 1;
      } else {
        const can = at > 0;
        assert.equal(params.undo(), can, `种子 ${seed}`);
        if (can) at -= 1;
      }
      assert.deepEqual(mod.seen(), kept[at], `种子 ${seed} 第 ${step} 步`);
      if (roll(3) === 0) await sleep(0);
      if (roll(12) === 0) mod.reconnect(roll(2) === 0);
    }
    await waitFor(() => params.caughtUp(), `种子 ${seed} 送完`);
    assert.deepEqual(mod.values(), kept[at], `种子 ${seed} 文件里`);
    mod.page.close();
  }
});

test('随机：别人同时改、事件晚到、断线、重启，最后两边一样；撤销不碰别人改过的', async () => {
  for (let seed = 1; seed <= 120; seed += 1) {
    const roll = dice(seed * 7);
    const mod = fake({ a: 0, b: 0, c: 0, 'x/y': 0 }, { auto: false, plan: () => ['ok', 'ok', 'ok', 'before', 'after'][roll(5)] });
    const { capability: params } = mod.page;
    let value = 1; // 每次写的值都不同：一个值是谁写的一看就知道
    const mine = new Set([0]);
    for (let step = 0; step < 50; step += 1) {
      const what = roll(8);
      const name = NAMES[roll(NAMES.length)];
      if (what < 2) {
        mine.add(value);
        params.set({ [name]: value++ });
      } else if (what === 2) mod.commit({ [name]: roll(6) === 0 ? undefined : value++ });
      else if (what < 5) {
        const before = mod.seen();
        const did = what === 3 ? params.undo() : params.redo();
        const after = mod.seen();
        for (const key of new Set([...Object.keys(before), ...Object.keys(after)])) {
          if (before[key] === after[key]) continue;
          assert.equal(did, true);
          assert.ok(before[key] === undefined || mine.has(before[key]) || did !== true, `种子 ${seed}：撤销动了别人写的 ${key}=${before[key]}`);
        }
        // 放回去的可能是别人写的值：从这里起它是这一页写的
        for (const one of Object.values(after)) if (!Object.values(before).includes(one)) mine.add(one);
      } else if (what === 5) mod.deliver(1 + roll(3));
      else await sleep(0);
      if (roll(20) === 0) mod.reconnect(roll(2) === 0);
    }
    await waitFor(() => (mod.deliver(Infinity), params.caughtUp()), `种子 ${seed} 送完`);
    assert.deepEqual(mod.seen(), mod.values(), `种子 ${seed}`);
    assert.ok(mod.batches.every((batch) => batch.length > 0));
    mod.page.close();
  }
});

test('随机：下一次撤销退的是谁的，说的和真退的一样；重做回来的也认得，等着的、人自己改的不认', () => {
  const met = { panel: 0, hand: 0, redone: 0, waiting: 0 };
  for (let seed = 1; seed <= 200; seed += 1) {
    const roll = dice(seed * 13);
    const mod = fake({ a: 0, b: 0, c: 0, 'x/y': 0 });
    const { capability: params } = mod.page;
    const wrote = new Map(); // 值 → 谁写的：每次写的值都不同，退掉的是谁的一看便知
    let value = 1;
    let held = null;
    const some = (by) => Object.fromEntries(NAMES.filter(() => roll(2)).map((name) => (wrote.set(value, by), [name, value++])));
    for (let step = 0; step < 40; step += 1) {
      const what = roll(8);
      if (what < 2) params.set(some(null));
      else if (what === 2 && !held) {
        const by = `板 ${roll(3)}`;
        held = { by, place: params.place(by) };
      } else if (what === 3 && held) {
        const before = params.docs();
        const changes = some(held.by);
        mod.commit(changes);
        held.place.fill(before, params.docs());
        held = null;
      } else if (what === 4) mod.commit(some('别处'));
      else if (what === 5) params.redo();
      else {
        const [by, can, before, redos] = [params.undoes(), params.canUndo(), mod.seen(), params.canRedo()];
        const did = params.undo();
        assert.equal(did, can);
        if (did !== true) {
          assert.equal(by, null, `种子 ${seed}`);
          met.waiting += did === 'waiting';
          continue;
        }
        const after = mod.seen();
        const taken = NAMES.filter((name) => before[name] !== after[name]);
        assert.ok(taken.length > 0);
        for (const name of taken) {
          assert.equal(by, wrote.get(before[name]), `种子 ${seed} 第 ${step} 步：退的是 ${name}=${before[name]}`);
          wrote.set(after[name], wrote.get(after[name]) ?? null);
        }
        met[by === null ? 'hand' : 'panel'] += 1;
        if (redos === false && roll(2)) {
          params.redo();
          assert.equal(params.undoes(), by, `种子 ${seed}：重做回来的`);
          met.redone += 1;
        }
      }
    }
    mod.page.close();
  }
  for (const [what, times] of Object.entries(met)) assert.ok(times > 20, `${what} 只碰到 ${times} 次`);
});
