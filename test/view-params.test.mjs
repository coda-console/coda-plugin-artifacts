// 参数能力（capabilities/params.mjs）单独跑：模块是一个假的（按说好的规矩收写、按顺序发事件），时机、丢回答、重启都由测试定。
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { connectParams } from '../plugin/view/host/capabilities/params.mjs';
import { tuneFormat } from '../plugin/lib/formats/tune.mjs';
import { documentHash } from '../plugin/lib/buffer.mjs';
import { createLink } from '../plugin/view/host/link.mjs';
import { sleep, waitFor } from './support/mock-coda.mjs';

const fail = (code) => Object.assign(new Error(code), { code });
const docsOf = (values) => Object.fromEntries(Object.entries(values).map(([name, value]) => [`keys/${name}`, { value }]));

/**
 * 假模块。plan() 决定下一次写怎样：'ok'、'refused'（没发出去）、'before'（没到）、'after'（写了，回答丢了）；事件攒在 queue 里，deliver() 交一条。
 * 回答丢了的（连同没到的）和真的 db 能力一样结果不明：要原样再交（同一个数组、again），写进去过的认得出，交回原来的回执，不再写一遍。
 * batches 是各不相同的几批，tries 是一共交了几次；broke 记下不合约定的：不明的还没答复就发了别的，或再交时没说 again。
 * `landing({ batch, name, from, to })`：第几批里的一处写落下去之前叫。
 */
function fake(values, { plan = () => 'ok', auto = true, clock, retryMs = [1, 2], settleMs = 10_000, landing = () => {}, unsent, link } = {}) {
  const store = new Map(Object.entries(values));
  const events = [];
  const at = { epoch: 'e1', seq: 0, version: 1 };
  const batches = [];
  const mod = { tries: 0, broke: [] };
  const reports = [];
  let queue = [];
  const connect = () => {
    const given = new Map(); // 交过的数组 → { batch（第几批）, receipt }
    let unclear = null; // 不明的那一批
    const self = connectParams({
      unsent, ...(link && { link }), isPath: tuneFormat.isPath, validate: tuneFormat.validate, timing: { retryMs, settleMs, stepsMs: 60, ...(clock && { clock }) }, report: (event) => reports.push(event),
    async write(writes, again) {
      mod.tries += 1;
      if (again !== given.has(writes) || (unclear && unclear !== writes)) mod.broke.push(`第 ${mod.tries} 次：${JSON.stringify(writes)}`);
      if (!given.has(writes)) given.set(writes, { batch: batches.push(writes), receipt: null });
      const mine = given.get(writes);
      const { batch } = mine;
      await sleep(0);
      const how = plan();
      if (how === 'refused') throw Object.assign(fail('unavailable'), { notWritten: true });
      unclear = how === 'before' ? writes : null;
      if (unclear) throw fail('unavailable');
      const lost = () => ((unclear = writes), fail('unavailable'));
      if (mine.receipt) {
        if (how === 'after') throw lost();
        return mine.receipt;
      }
      const held = (path) => (store.has(path.slice(5)) ? { value: store.get(path.slice(5)) } : null);
      if (writes.some(({ path, ifMatch }) => ifMatch !== undefined && ifMatch !== documentHash(held(path)))) throw fail('conflict');
      for (const { op, path } of writes) if (op === 'update' && !store.has(path.slice(5))) throw fail('not_found');
      for (const { op, path, patch, data } of writes) landing({ batch, name: path.slice(5), from: store.get(path.slice(5)), to: op === 'delete' ? undefined : (patch ?? data).value });
      commit(Object.fromEntries(writes.map(({ op, path, patch, data }) => [path.slice(5), op === 'delete' ? undefined : (patch ?? data).value])));
      mine.receipt = { epoch: at.epoch, seq: at.seq };
      if (how === 'after') throw lost();
      return mine.receipt;
    },
    });
    return self;
  };
  const page = connect();
  const pages = [page];
  function commit(changes) {
    for (const [name, value] of Object.entries(changes)) value === undefined ? store.delete(name) : store.set(name, value);
    at.seq += 1;
    at.version += 1;
    queue.push({ type: 'change', epoch: at.epoch, seq: at.seq, version: at.version, changes: Object.fromEntries(Object.entries(changes).map(([name, value]) => [`keys/${name}`, value === undefined ? null : { value }])) });
    if (auto) mod.deliver(Infinity);
  }
  const snapshot = () => ({ type: 'snapshot', epoch: at.epoch, seq: at.seq, version: at.version, documents: [...store].map(([name, value]) => ({ path: `keys/${name}`, data: { value } })) });
  Object.assign(mod, {
    page, batches, reports, events, commit,
    values: () => Object.fromEntries(store),
    seen: () => Object.fromEntries(page.capability.entries()),
    deliver(count = 1) {
      for (const event of queue.splice(0, count)) for (const one of pages) one.take(event);
    },
    late: (event) => page.take(event),
    /** 同一份文件的另一页（弹出去的浮窗）。 */
    join() {
      const other = connect();
      other.take(snapshot());
      pages.push(other);
      return other;
    },
    snapshot,
    /** 模块换了一个进程，这边还不知道。 */
    restart: () => void Object.assign(at, { epoch: `e${Number(at.epoch.slice(1)) + 1}`, seq: 0 }),
    /** 断开再连：没到的事件不要了，重取快照。restart 为真换一个进程。 */
    reconnect(restart = false) {
      queue = [];
      if (restart) Object.assign(at, { epoch: `e${Number(at.epoch.slice(1)) + 1}`, seq: 0 });
      page.take(snapshot());
      page.take({ type: 'connection', connected: true });
    },
  });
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

test('模块换过进程：写进新的那个、快照还没到时，清单上还是自己写的；快照到了照它的', async () => {
  const link = createLink();
  const mod = fake({ a: 1, b: 2 }, { auto: false, link, landing: () => link.take({ type: 'write-end', ok: true, receipt: { epoch: 'e2', seq: 1 } }) });
  mod.restart();
  mod.page.capability.set({ a: 9 });
  await waitFor(() => mod.values().a === 9);
  await sleep(5);
  assert.equal(mod.seen().a, 9);
  assert.equal(mod.page.capability.caughtUp(), false);
  mod.commit({ b: 7 });
  mod.late(mod.snapshot());
  assert.deepEqual(mod.seen(), { a: 9, b: 7 });
  assert.equal(mod.page.capability.caughtUp(), true);
});

test('别处改过几次：自己写的不算，事件到了也不算；别处改的、重连补上的才算', async () => {
  const mod = fake({ a: 1, b: 2 }, { auto: false });
  const { capability: params } = mod.page;
  const start = params.theirs();
  params.set({ a: 9 });
  await waitFor(() => mod.values().a === 9);
  mod.deliver();
  await params.settled();
  assert.equal(params.theirs(), start);
  mod.commit({ b: 5 });
  mod.deliver();
  assert.equal(params.theirs(), start + 1);
  mod.commit({ b: 6 });
  mod.reconnect();
  assert.equal(params.theirs(), start + 2);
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
  const mod = fake({ a: 1 }, { auto: false, settleMs: 200 });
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
  const count = mod.tries;
  await sleep(20);
  assert.equal(mod.tries, count);
});

/** 说过的话。 */
const talk = (params) => {
  const said = [];
  params.onChange((event) => event.said && said.push(event.said));
  return said;
};

test('撤销、重做不盖别人刚改的：事件还没到，文件里已经是别的，就不写那一个，说一句；一起退的别的照退', async () => {
  const mod = fake({ a: 1, b: 1 }, { auto: false });
  const { capability: params } = mod.page;
  const said = talk(params);
  params.set({ a: 2, b: 2 });
  await waitFor(() => mod.values().a === 2);
  mod.deliver(Infinity);
  mod.commit({ a: 3 }); // 这一页还不知道
  assert.equal(params.undo(), true);
  await waitFor(() => mod.values().b === 1 && said.length === 1);
  assert.deepEqual(mod.values(), { a: 3, b: 1 });
  assert.match(said[0], /刚才别处也改了/);
  mod.deliver(Infinity);
  assert.deepEqual(mod.seen(), { a: 3, b: 1 });
  mod.commit({ b: 7 });
  params.redo();
  await waitFor(() => said.length === 2);
  assert.deepEqual(mod.values(), { a: 3, b: 7 });
});

test('自己的改动还在路上就撤：等它落定再退回去，不当成别处改了；没送出去就撤的，文件里什么都不动', async () => {
  const mod = fake({ a: 1, b: 1 }, { auto: false });
  const { capability: params } = mod.page;
  const said = talk(params);
  params.set({ a: 2 });
  params.undo();
  await waitFor(() => (mod.deliver(Infinity), params.caughtUp()));
  assert.deepEqual([mod.values().a, mod.batches.length], [1, 2]);
  params.set({ a: 5 });
  params.set({ b: 6 }); // 排着
  params.undo();
  mod.commit({ b: 9 });
  await waitFor(() => (mod.deliver(Infinity), params.caughtUp()));
  assert.deepEqual(mod.values(), { a: 5, b: 9 }, '没写过的那一处不盖');
  assert.ok(said.length <= 1);
});

for (const how of ['after', 'before']) {
  test(`结果不明（${how === 'after' ? '写进去了' : '没到'}）的时候撤：先问清那一批，再退回去，也不说别处改了`, async () => {
    let plan = how;
    const mod = fake({ a: 1 }, { auto: false, plan: () => plan });
    const { capability: params } = mod.page;
    const said = talk(params);
    params.set({ a: 2 });
    params.undo();
    await waitFor(() => mod.tries > 2); // 一直原样再交：等它真的再交过几回，不按毫秒数
    assert.equal(mod.batches.length, 1, '没问清之前不发别的');
    assert.equal(mod.seen().a, 1);
    plan = 'ok';
    await waitFor(() => (mod.deliver(Infinity), params.caughtUp()));
    assert.deepEqual([mod.values().a, mod.seen().a, said, mod.batches.length, mod.broke], [1, 1, [], 2, []]);
  });
}

test('不明的那一批其实写进去了，之后别人又改了：撤销不盖，说一句；原样再交也不把旧值写回去', async () => {
  let plan = 'after';
  const mod = fake({ a: 1 }, { auto: false, plan: () => plan });
  const { capability: params } = mod.page;
  const said = talk(params);
  params.set({ a: 2 });
  params.undo();
  await waitFor(() => mod.values().a === 2);
  mod.commit({ a: 3 });
  mod.deliver(Infinity);
  plan = 'ok';
  await waitFor(() => said.length === 1);
  await sleep(5);
  assert.deepEqual([mod.values().a, mod.seen().a, mod.batches.length], [3, 3, 1]);
});

test('要退回去的那个数，别处正好也改成了它：不写，也不说', async () => {
  const plans = [];
  const mod = fake({ a: 1 }, { auto: false, plan: () => plans.shift() ?? 'ok' });
  const { capability: params } = mod.page;
  const said = talk(params);
  params.set({ a: 2 });
  await waitFor(() => (mod.deliver(Infinity), params.caughtUp()));
  mod.commit({ a: 1 });
  plans.push('refused');
  params.undo();
  mod.deliver(Infinity);
  await waitFor(() => (mod.deliver(Infinity), params.caughtUp()));
  assert.deepEqual([mod.values().a, mod.seen().a, said], [1, 1, []]);
});

test('人直接改数照旧后写的赢：撤销之后接着改的也是', async () => {
  const mod = fake({ a: 1 }, { auto: false });
  const { capability: params } = mod.page;
  mod.commit({ a: 3 });
  params.set({ a: 4 });
  await waitFor(() => mod.values().a === 4);
  params.undo();
  params.set({ a: 6 });
  mod.commit({ a: 5 });
  await waitFor(() => mod.values().a === 6);
});

test('改现有的参数，还没送到它就被删了：不又建出来，说一句；人撤掉「新加」「删掉」照样建、照样删', async () => {
  const plans = ['before'];
  const mod = fake({ a: 1, b: 2 }, { plan: () => plans.shift() ?? 'ok' });
  const { capability: params } = mod.page;
  const said = talk(params);
  params.set({ a: 5 });
  mod.commit({ a: undefined });
  await waitFor(() => said.length === 1);
  assert.match(said[0], /参数 a 已经不在文件里了/);
  assert.deepEqual([mod.values(), mod.seen()], [{ b: 2 }, { b: 2 }]);
  params.place('板').fill(docsOf({ b: 2 }), docsOf({ z: 1 }));
  mod.commit({ b: undefined, z: 1 });
  params.undo();
  await params.settled();
  assert.deepEqual(mod.values(), { b: 2 });
  params.redo();
  await params.settled();
  assert.deepEqual(mod.values(), { z: 1 });
});

test('留底：结果不明的那一处一直带着，撤回去的接在它后面；问清了就放下', async () => {
  for (const how of ['after', 'before']) {
    let kept = [];
    let plan = how;
    const mod = fake({ a: 1 }, { auto: false, plan: () => plan, unsent: (changes) => { kept = changes.map(({ write, base, sent }) => [base.value, write.patch.value, sent]); } });
    const { capability: params } = mod.page;
    params.set({ a: 2 });
    params.undo();
    await waitFor(() => mod.tries >= 2, `${how}：原样又交了一次`);
    assert.deepEqual(kept, [[1, 2, true], [2, 1, false]], how);
    plan = 'ok';
    await waitFor(() => kept.length === 0);
    assert.deepEqual([mod.values().a, mod.broke], [1, []], how);
    mod.page.close();
  }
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

test('关掉时不明的那一批正歇着：先原样再交一次，再送后来改的', async () => {
  let how = 'before';
  let settled = 0; // 有了下场的几次
  const mod = fake({ a: 1, b: 1 }, { plan: () => ((settled += 1), how), retryMs: [60_000] });
  const { capability: params } = mod.page;
  params.set({ a: 2 });
  await waitFor(() => settled === 1, '头一次没有回音');
  params.set({ b: 2 });
  assert.deepEqual([mod.tries, mod.values()], [1, { a: 1, b: 1 }], '不明的还歇着，后来的等它');
  how = 'ok';
  mod.page.close();
  await waitFor(() => settled === 3, '都交了');
  assert.deepEqual([mod.batches.length, mod.values()], [2, { a: 2, b: 2 }]);
});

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

test('随机：别人同时改、事件晚到、断线、重启，最后两边一样；撤销不碰别人改过的，落下去那一刻也不盖没看见过的', async () => {
  const met = { back: 0, set: 0, said: 0 };
  for (let seed = 1; seed <= 120; seed += 1) {
    const roll = dice(seed * 7);
    const shown = new Map(NAMES.map((name) => [name, new Set([0])])); // 这一页给人看过的
    const wrong = [];
    const last = new Map(); // 名字 → 最后那一下：{ back（撤销、重做）, value, had（动手时有没有它）, at（那时送过几批）, down（落下去过） }
    const mod = fake({ a: 0, b: 0, c: 0, 'x/y': 0 }, {
      auto: false, plan: () => ['ok', 'ok', 'ok', 'before', 'after'][roll(5)],
      landing({ batch, name, from, to }) {
        const act = last.get(name);
        if (act.value !== to || batch <= act.at) return; // 那一下之前就送出去的不算它
        if (act.back && !shown.get(name).has(from)) wrong.push(`撤销盖掉了没看见过的 ${name}=${from}`);
        if (!act.back && from === undefined && act.had) wrong.push(`${name} 被删了又建出来`);
        act.down = true;
        met[act.back ? 'back' : 'set'] += 1;
      },
    });
    const { capability: params } = mod.page;
    params.onChange((event) => {
      const now = mod.seen();
      for (const name of NAMES) shown.get(name).add(now[name]);
      if (event.said) met.said += 1;
    });
    // 动手时有没有它。上一下还没落下去的跟它一样：新建到一半又改，还是新建。
    const had = (name, now) => now[name] !== undefined && (!last.has(name) || last.get(name).down === true || last.get(name).had);
    let value = 1; // 每次写的值都不同：一个值是谁写的一看就知道
    const mine = new Set([0]);
    for (let step = 0; step < 50; step += 1) {
      const what = roll(8);
      const name = NAMES[roll(NAMES.length)];
      if (what < 2) {
        mine.add(value);
        last.set(name, { back: false, value, had: had(name, mod.seen()), at: mod.batches.length });
        params.set({ [name]: value++ });
      } else if (what === 2) mod.commit({ [name]: roll(6) === 0 ? undefined : value++ });
      else if (what < 5) {
        const [before, sent] = [mod.seen(), mod.batches.length];
        const did = what === 3 ? params.undo() : params.redo();
        const after = mod.seen();
        for (const key of new Set([...Object.keys(before), ...Object.keys(after)])) {
          if (before[key] === after[key]) continue;
          assert.equal(did, true);
          last.set(key, { back: true, value: after[key], had: had(key, before), at: sent });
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
    assert.deepEqual(wrong, [], `种子 ${seed}`);
    assert.ok(mod.batches.every((batch) => batch.length > 0));
    assert.deepEqual(mod.broke, [], `种子 ${seed}`);
    mod.page.close();
  }
  for (const [what, times] of Object.entries(met)) assert.ok(times > 50, `${what} 只碰到 ${times} 次`);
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

/** 带过去：和真的一样经过一次 JSON。 */
const carry = async (from, to) => to.merge(JSON.parse(JSON.stringify(await from.steps())));
const counter = () => {
  let now = 0;
  return () => (now += 1);
};

test('步子带来带去：同一步以后动过的那份为准，带两遍也只算一步；又做了新的，更早撤的就不能重做', async () => {
  const mod = fake({ a: 1, b: 1 }, { clock: counter() });
  const { capability: page } = mod.page;
  const { capability: float } = mod.join();
  page.place('板').fill(docsOf({ a: 1 }), docsOf({ a: 2 }));
  mod.commit({ a: 2 });
  await carry(page, float);
  assert.equal(float.undoes(), '板', '页内采纳的，弹出去也认得是谁的');
  float.undo();
  await float.settled();
  assert.deepEqual(mod.values(), { a: 1, b: 1 });
  await carry(float, page);
  assert.deepEqual([page.canUndo(), page.canRedo()], [false, true], '那边退掉了，这边不再有得退');
  page.redo();
  await page.settled();
  await carry(float, page); // 晚到的旧样子
  await carry(float, page);
  assert.deepEqual([page.canUndo(), page.canRedo(), page.undoes()], [true, false, '板']);
  assert.equal((await page.steps()).length, 1);
  page.undo();
  await page.settled();
  float.set({ b: 9 });
  await float.settled();
  await carry(float, page);
  assert.equal(page.canRedo(), false);
  assert.equal(page.undo(), true);
  await page.settled();
  assert.deepEqual([mod.values(), page.canUndo()], [{ a: 1, b: 1 }, false]);
});

test('带走的时候：没弄清的采纳等一下，等不到就不带；新加的参数退得掉；装不下的从最早的不带起', async () => {
  const mod = fake({ a: 1 });
  const { capability: page } = mod.page;
  page.set({ a: 2 });
  const place = page.place('板');
  const waiting = page.steps();
  await new Promise((resolve) => setTimeout(resolve, 10)); // 真的隔一会儿才知道写进去了
  mod.commit({ a: 2, z: 5 });
  place.fill(docsOf({ a: 2 }), docsOf({ a: 2, z: 5 }));
  assert.deepEqual((await waiting).map((one) => [one.by, one.undone, one.pairs]), [['板', false, [['z', null, 5]]], [undefined, false, [['a', 1, 2]]]]);
  const { capability: float } = mod.join();
  await carry(page, float);
  float.undo();
  await float.settled();
  assert.deepEqual(mod.values(), { a: 2 });
  const open = page.place('板');
  assert.equal((await page.steps()).length, 2, '一直没弄清的不带，别的照带');
  // 占着位的时候那边的步子合进来：位子还在，先后不乱。
  float.set({ a: 3 });
  await float.settled();
  await carry(float, page);
  assert.equal(page.undo(), true);
  await page.settled();
  assert.equal(mod.values().a, 2, '那边后做的先退');
  assert.equal(page.undo(), 'waiting');
  assert.equal(page.canRedo(), true);
  // 填上了：它排在撤掉的那一步之前，那一步照样能重做；之后再采纳一次，就不能了。
  mod.commit({ a: 2, y: 1 });
  open.fill(docsOf({ a: 2 }), docsOf({ a: 2, y: 1 }));
  assert.deepEqual([page.canRedo(), page.undoes()], [true, '板']);
  const again = page.place('板');
  mod.commit({ a: 2, y: 2 });
  again.fill(docsOf({ a: 2, y: 1 }), docsOf({ a: 2, y: 2 }));
  assert.equal(page.canRedo(), false);

  const long = fake({ a: '', b: '' });
  for (let n = 0; n < 9; n += 1) long.page.capability.set({ a: `${n}`.repeat(4000) });
  const steps = await long.page.capability.steps();
  assert.ok(JSON.stringify(steps).length <= 16 * 1024);
  assert.deepEqual(steps.map((one) => one.pairs[0][2][0]), ['8', '7']);
});

/** 照这些步子一路退到底，每退一步哪一步、剩下什么。 */
function trail(steps, values) {
  const out = [];
  let now = { ...values };
  for (const { id, pairs } of steps.filter((one) => !one.undone).sort((a, b) => b.at - a.at)) {
    const back = pairs.filter(([name, , after]) => (now[name] ?? null) === after);
    if (back.length === 0) continue;
    now = { ...now, ...Object.fromEntries(back.map(([name, before]) => [name, before])) };
    out.push([id, now]);
  }
  return out;
}

test('随机：两页同时做、采纳、撤、重做，随便带来带去：撤的总是还撤得了的里面最后做的；带齐了两页一样，全退掉再全重做回到原样', async () => {
  const drive = async (seed) => {
    const roll = dice(seed * 53);
    const mod = fake({ a: 0, b: 0, c: 0, 'x/y': 0 }, { clock: counter() });
    const pages = [mod.page.capability, mod.join().capability];
    let late = 0; // 重做回来的上面还有别处做的
    const back = async (page, what) => {
      if (!page[what]()) return false;
      assert.equal(await page.settled(), true, `种子 ${seed}：没写完`);
      const [moved, ...rest] = await page.steps();
      const over = rest.filter((one) => !one.undone && one.at > moved.at);
      if (what === 'undo') assert.deepEqual([moved.undone, over], [true, []], `种子 ${seed}：退的不是最后做的`);
      else late += over.length > 0 ? 1 : 0;
      return true;
    };
    for (let step = 0; step < 30; step += 1) {
      const at = roll(2);
      const page = pages[at];
      const what = roll(8);
      const next = Object.fromEntries(NAMES.filter(() => roll(2)).map((name) => [name, roll(4)]));
      if (what < 2) page.set(next);
      else if (what === 2) {
        const place = page.place('板');
        const before = page.docs();
        mod.commit(next);
        place.fill(before, page.docs());
      } else if (what < 5) await back(page, 'undo');
      else if (what < 7) await back(page, 'redo');
      else await carry(page, pages[1 - at]);
      assert.equal(await page.settled(), true, `种子 ${seed}：没写完`);
    }
    await carry(pages[0], pages[1]);
    await carry(pages[1], pages[0]);
    const all = await pages[0].steps();
    assert.deepEqual(trail(all, mod.values()), trail(await pages[1].steps(), mod.values()), `种子 ${seed}：带齐了两页不一样`);
    await carry(pages[1], pages[0]);
    assert.deepEqual(await pages[0].steps(), all, `种子 ${seed}：再带一遍变了`);
    const start = mod.values();
    let count = 0;
    while (await back(pages[0], 'undo')) count += 1;
    for (let n = 0; n < count; n += 1) assert.equal(await back(pages[0], 'redo'), true, `种子 ${seed}：重做不回来`);
    assert.deepEqual(mod.values(), start, `种子 ${seed}：没回到原样`);
    return late;
  };
  const late = (await Promise.all(Array.from({ length: 400 }, (_, seed) => drive(seed + 1)))).reduce((sum, one) => sum + one, 0);
  assert.ok(late > 10, `碰上「重做的上面还有别处做的」${late} 次`);
});

test('随机：在两页之间来回带着做、撤、重做，和一直在一页里一样', async () => {
  let moved = 0;
  for (let seed = 1; seed <= 60; seed += 1) {
    const roll = dice(seed * 31);
    const mod = fake({ a: 0, b: 0, c: 0, 'x/y': 0 });
    const pages = [mod.page.capability, mod.join().capability];
    let here = 0;
    const kept = [mod.seen()];
    let at = 0;
    for (let step = 0; step < 40; step += 1) {
      const params = pages[here];
      const what = roll(7);
      if (what < 3) {
        const next = Object.fromEntries(NAMES.filter(() => roll(2)).map((name) => [name, roll(4)]));
        if (params.set(next)) kept.splice(at += 1, Infinity, { ...kept[at - 1], ...next });
      } else if (what === 3) {
        const can = at < kept.length - 1;
        assert.equal(params.redo(), can, `种子 ${seed} 第 ${step} 步：重做`);
        if (can) at += 1;
      } else if (what < 6) {
        const can = at > 0;
        assert.equal(params.undo(), can, `种子 ${seed} 第 ${step} 步：撤销`);
        if (can) at -= 1;
      } else {
        await params.settled();
        await carry(params, pages[1 - here]);
        here = 1 - here;
        moved += 1;
      }
      assert.deepEqual(Object.fromEntries(pages[here].entries()), kept[at], `种子 ${seed} 第 ${step} 步`);
    }
    await pages[here].settled();
    assert.deepEqual(mod.values(), kept[at], `种子 ${seed} 文件里`);
  }
  assert.ok(moved > 200);
});

test('随机：两页同时各做各的，合到一起按做的先后一步步退回最初，再一步步重做回来', async () => {
  for (let seed = 1; seed <= 100; seed += 1) {
    const roll = dice(seed * 17);
    const mod = fake({ a: 0, b: 0, c: 0, 'x/y': 0 }, { clock: counter() });
    const pages = [mod.page.capability, mod.join().capability];
    const kept = [mod.seen()];
    let value = 1;
    for (let step = 0; step < 12; step += 1) {
      const from = roll(2);
      const next = Object.fromEntries(NAMES.filter(() => roll(2)).map((name) => [name, value++]));
      if (roll(2)) pages[from].set(next);
      else if (Object.keys(next).length > 0) {
        const place = pages[from].place('板');
        const before = pages[from].docs();
        mod.commit(next);
        place.fill(before, pages[from].docs());
      }
      await pages[from].settled();
      if (Object.keys(next).length > 0) kept.push(mod.seen());
      if (roll(4) === 0) await carry(pages[from], pages[1 - from]);
    }
    const last = roll(2);
    await carry(pages[1 - last], pages[last]);
    const params = pages[last];
    for (let at = kept.length - 2; at >= 0; at -= 1) {
      assert.equal(params.undo(), true, `种子 ${seed}`);
      assert.deepEqual(Object.fromEntries(params.entries()), kept[at], `种子 ${seed}：退到第 ${at} 步`);
    }
    assert.equal(params.undo(), false);
    for (const one of kept.slice(1)) {
      assert.equal(params.redo(), true);
      assert.deepEqual(Object.fromEntries(params.entries()), one, `种子 ${seed}：重做`);
    }
    await params.settled();
  }
});
