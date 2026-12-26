// 页面和模块同步的两种共用件：认纪元（plugin/view/host/link.mjs）和跟上（keep-up.mjs）。
// 焦点、批注、方案都走它们，那几处只测自己的那点逻辑；接上真的模块见 sync-wire.test.mjs。
import assert from 'node:assert/strict';
import test from 'node:test';
import { keepUp } from '../plugin/view/host/keep-up.mjs';
import { createLink, inOrder } from '../plugin/view/host/link.mjs';
import { random } from './support/random.mjs';

const settle = () => new Promise((done) => setImmediate(done));

/** 一条「跟上」，每一趟由测试答：trips[i] = { answer, fail, signal }。`left()`：还挂着几个定时器。 */
function line(t, options = {}) {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const [set, clear] = [globalThis.setTimeout, globalThis.clearTimeout];
  const live = new Set();
  globalThis.setTimeout = (run, ms) => {
    const timer = set(() => (live.delete(timer), run()), ms);
    live.add(timer);
    return timer;
  };
  globalThis.clearTimeout = (timer) => (live.delete(timer), clear(timer));
  t.after(() => Object.assign(globalThis, { setTimeout: set, clearTimeout: clear }));
  const link = createLink();
  const [trips, landed, missed] = [[], [], []];
  const made = keepUp({
    link, limit: 1000, waits: [10, 20, 40],
    run: (signal) => new Promise((answer, fail) => trips.push({ answer, fail, signal })),
    landed: (value) => landed.push(value),
    missed: (error) => missed.push(error),
    ...options,
  });
  t.after(() => made.close());
  const tick = async (ms) => (t.mock.timers.tick(ms), settle());
  return { ...made, link, trips, landed, missed, tick, left: () => live.size };
}
const snapshot = (epoch) => ({ type: 'snapshot', epoch });
const connection = (connected) => ({ type: 'connection', connected });

test('认纪元：头一份快照和换了纪元说 turn，同一纪元又取了快照、断了又连上说 again；晚到的旧快照、喂了两遍的事件不算', () => {
  const link = createLink();
  const heard = [];
  const off = link.on((what) => heard.push(what));
  const say = (event) => (heard.splice(0), link.take(event), heard.join());
  const first = snapshot('a');
  assert.equal(say(first), 'turn');
  assert.equal(say(first), '');
  assert.equal(say(connection(true)), '', '头一次连上：快照以后的会补发');
  assert.equal(say(connection(false)), '');
  assert.equal(say(connection(true)), 'again');
  assert.equal(say(snapshot('a')), 'again');
  assert.equal(say(snapshot('b')), 'turn');
  assert.equal(say(snapshot('a')), '');
  assert.equal(say(snapshot('b')), 'again');
  off();
  assert.equal(say(snapshot('c')), '');
});

const end = (epoch, more) => ({ type: 'write-end', receipt: { epoch, seq: 1 }, ...more });

test('link 只交现在这个纪元的：离开过的不交，没见过的快照来以前也不交；换了的那份快照带 turned；谁来问、问几遍都一样', () => {
  const link = createLink();
  const kinds = (event) => link.take(event).map(({ type, turned }) => (turned ? `${type}!` : type)).join();
  const change = (epoch) => ({ type: 'change', epoch, seq: 9 });
  assert.equal(kinds(change('a')), '');
  const first = snapshot('a');
  assert.deepEqual([kinds(first), kinds(first), first.turned], ['snapshot!', 'snapshot!', undefined]);
  assert.deepEqual([snapshot('a'), change('a'), change('b'), { type: 'read', epoch: 'b' }, { type: 'write-start' }, connection(true)].map(kinds), ['snapshot', 'change', '', '', 'write-start', 'connection']);
  assert.equal(kinds(snapshot('b')), 'snapshot!');
  assert.deepEqual([snapshot('a'), change('a'), change('b')].map(kinds), ['', '', 'change']);
});

test('写的结果：新纪元的回执压到快照后面；过期的带 old；没写成的按出发时的认；换了纪元才有回答的，照答的那个纪元算', () => {
  const link = createLink();
  const said = (event) => link.take(event).map((one) => [one.type, one.receipt?.epoch ?? one.epoch, one.old ?? false]);
  const failure = (left) => ({ type: 'write-failed', left, error: { code: 'conflict' } });
  link.take(snapshot('a'));
  const { era: left } = link;
  assert.deepEqual([said(end('a', { left })), said(failure(left)), link.ahead()], [[['write-end', 'a', false]], [['write-failed', undefined, false]], false]);
  const early = end('c', { left });
  assert.deepEqual([said(early), said(end('b', { left })), link.ahead()], [[], [], true]);
  assert.deepEqual(said(snapshot('c')), [['snapshot', 'c', false], ['write-end', 'c', false], ['write-end', 'b', true]], '中间那个纪元的也交，不然那一次写永远没有结果');
  assert.deepEqual([said(early), link.ahead(), left.aborted, link.era.aborted], [[], false, true, false], '压过的不交第二遍');
  assert.deepEqual([said(end('a', { left })), said(end('a')), link.ahead()], [[['write-end', 'a', true]], [['write-end', 'a', true]], false]);
  assert.deepEqual(said(end('b', { left })), [['write-end', 'b', true]]);
  assert.deepEqual(said(end('c', { left })), [['write-end', 'c', false]]);
  assert.deepEqual([said(failure(left)), said(failure(link.era))], [[['write-failed', undefined, true]], [['write-failed', undefined, false]]]);
});

test('按序号认先后：旧的不收，一样新的收；换了纪元从头认', () => {
  const fresh = inOrder();
  assert.deepEqual([{ seq: 5 }, { seq: 4 }, { seq: 5 }, { seq: 1, turned: true }, { seq: 0 }, { seq: 2 }].map(fresh), [true, false, true, true, false, true]);
});

test('同时只有一趟；路上变了几次，回来只再走一趟；都答了才算跟上', async (t) => {
  const { nudge, settled, trips, landed, left } = line(t);
  nudge();
  nudge();
  nudge();
  assert.equal(trips.length, 1);
  let done = false;
  settled().then(() => (done = true));
  trips[0].answer('一');
  await settle();
  assert.deepEqual([trips.length, landed, done], [2, ['一'], false]);
  trips[1].answer('二');
  await settle();
  assert.deepEqual([trips.length, landed, done, left()], [2, ['一', '二'], true, 0]);
  await settled();
  assert.equal(trips.length, 2, '已经跟上了，不再走');
});

test('没走过一趟也算没跟上：settled 自己去走', async (t) => {
  const { settled, trips, landed } = line(t);
  const waiting = settled();
  trips[0].answer('一');
  await waiting;
  assert.deepEqual(landed, ['一']);
});

test('到时限没有回答就当没成，不管 run 认不认 signal；隔得越来越久自己再来，又变了马上来', async (t) => {
  const { nudge, settled, trips, landed, missed, tick } = line(t);
  nudge();
  const waiting = assert.rejects(settled(), { message: '1 秒没有回答', unknown: true });
  await tick(999);
  assert.equal(missed.length, 0);
  await tick(1);
  await waiting;
  assert.equal(trips[0].signal.aborted, true);
  for (const [n, wait] of [10, 20, 40, 40].entries()) {
    await tick(wait - 1);
    assert.equal(trips.length, n + 1, `第 ${n + 1} 次没成，隔 ${wait}`);
    await tick(1);
    assert.equal(trips.length, n + 2);
    trips[n + 1].fail(new Error('断了'));
    await settle();
  }
  nudge();
  assert.equal(trips.length, 6);
  trips[0].answer('晚到的');
  trips[5].answer('新的');
  await settle();
  assert.deepEqual(landed, ['新的']);
  nudge();
  trips[6].fail(new Error('又断了'));
  await settle();
  await tick(10);
  assert.equal(trips.length, 8, '成过一次，从头隔起');
});

test('换了纪元：路上那趟作废，马上另走，等着的等这一趟；又连上的不作废，回来再走', async (t) => {
  const { nudge, link, settled, trips, landed, missed, tick } = line(t);
  link.take(snapshot('a'));
  assert.equal(trips.length, 1, '头一份快照自己就走');
  let done = false;
  settled().then(() => (done = true));
  trips[0].answer('上一个纪元的'); // 答是答了，还没收下就换了
  link.take(snapshot('b'));
  assert.deepEqual([trips.length, trips[0].signal.aborted], [2, true]);
  await tick(1000 - 1);
  assert.deepEqual([landed, missed, done], [[], [], false]);
  link.take(connection(false));
  link.take(connection(true));
  assert.equal(trips.length, 2);
  trips[1].answer('一');
  await settle();
  assert.deepEqual([landed, trips.length, done], [['一'], 3, false]);
  trips[2].answer('二');
  await settle();
  assert.equal(done, true);
  // 隔得正久的时候连上了：马上走，从头隔起。
  nudge();
  for (const n of [3, 4, 5]) {
    await tick(40);
    trips[n].fail(new Error('断了'));
    await settle();
  }
  link.take(connection(false));
  link.take(connection(true));
  assert.equal(trips.length, 7);
  trips[6].fail(new Error('断了'));
  await settle();
  await tick(10);
  assert.equal(trips.length, 8);
});

test('答了、正要收下的那一刻换了纪元：哪一步上换都不再收，新的那趟不受影响', async (t) => {
  for (let steps = 0; steps < 10; steps += 1) {
    await t.test(`隔 ${steps} 步`, async (t) => {
      const { link, trips, landed } = line(t);
      link.take(snapshot('a'));
      trips[0].answer('上一个纪元的');
      for (let step = 0; step < steps; step += 1) await null;
      const before = landed.length;
      link.take(snapshot('b'));
      await settle();
      assert.deepEqual([landed.length, trips.length, trips[1].signal.aborted], [before, 2, false]);
    });
  }
});

test('说歇着的那种错不再试，变了也不试；有人等着的试一次；link 说话就再来', async (t) => {
  const none = Object.assign(new Error('没有'), { code: 'not_found' });
  const { nudge, settled, link, trips, landed, tick, left } = line(t, { rests: (error) => error === none });
  nudge();
  trips[0].fail(none);
  await settle();
  nudge();
  await tick(5000);
  assert.deepEqual([trips.length, left()], [1, 0]);
  const waiting = assert.rejects(settled(), none);
  trips[1].fail(none);
  await waiting;
  link.take(snapshot('a'));
  trips[2].answer('有了');
  await settle();
  assert.deepEqual(landed, ['有了']);
  nudge();
  assert.equal(trips.length, 4);
});

test('lazy：没人等着就不走，换了纪元、没成的也一样，一个定时器都不留；有人等着时和别的一样', async (t) => {
  const { nudge, settled, link, trips, landed, tick, left } = line(t, { lazy: true });
  nudge();
  link.take(snapshot('a'));
  assert.deepEqual([trips.length, left()], [0, 0]);
  const waiting = settled();
  nudge();
  trips[0].answer('一');
  await settle();
  assert.equal(trips.length, 2, '路上又变了');
  link.take(snapshot('b'));
  assert.deepEqual([trips.length, trips[1].signal.aborted], [3, true]);
  trips[2].answer('二');
  await waiting;
  await settled();
  assert.deepEqual([landed, trips.length], [['一', '二'], 3]);
  nudge();
  const failing = assert.rejects(settled(), /断了/);
  trips[3].fail(new Error('断了'));
  await failing;
  await tick(5000);
  assert.deepEqual([trips.length, left()], [4, 0]);
  let done = false;
  settled({ through: true }).then(() => (done = true));
  trips[4].fail(new Error('断了'));
  await settle();
  await tick(20);
  trips[5].answer('三');
  await settle();
  assert.deepEqual([done, left()], [true, 0]);
});

test('through 等到成了为止；收下时出错算没成，收下时又变了再走一趟；run 当场抛错也算没成', async (t) => {
  let bad = 1;
  const landed = [];
  const one = line(t, {
    landed(value) {
      if (bad-- > 0) throw new Error('收不下');
      landed.push(value);
      if (value === '一') one.nudge();
    },
  });
  let done = false;
  one.settled({ through: true }).then(() => (done = true));
  const plain = assert.rejects(one.settled(), /收不下/);
  one.trips[0].answer('零');
  await plain;
  await one.tick(10);
  one.trips[1].answer('一');
  await settle();
  assert.deepEqual([one.trips.length, done], [3, false]);
  one.trips[2].answer('二');
  await settle();
  assert.deepEqual([landed, done], [['一', '二'], true]);
  const thrown = keepUp({ run: () => { throw new Error('当场'); } });
  await assert.rejects(thrown.settled(), /当场/);
  thrown.close();
});

test('关掉：等着的都抛，晚到的不收，之后不再走，一个定时器都不留', async (t) => {
  for (const when of ['路上', '等着再来']) {
    await t.test(when, async (t) => {
      const { nudge, settled, close, link, trips, landed, missed, left } = line(t);
      nudge();
      if (when === '等着再来') {
        trips[0].fail(new Error('断了'));
        await settle();
        assert.equal(left(), 1);
      }
      const waiting = [settled(), settled({ through: true })].map((one) => assert.rejects(one, /已停止同步/));
      const before = missed.length;
      close();
      assert.deepEqual([left(), trips.at(-1).signal.aborted], [0, true]);
      await Promise.all(waiting);
      for (const trip of trips) trip.answer('晚到');
      const asked = trips.length;
      nudge();
      link.take(snapshot('b'));
      await assert.rejects(settled(), /已停止同步/);
      await settle();
      assert.deepEqual([trips.length, landed, missed.length, left()], [asked, [], before, 0]);
    });
  }
  await t.test('没成的那一刻关', async (t) => {
    const one = line(t, { missed: () => one.close() });
    one.nudge();
    one.trips[0].fail(new Error('断了'));
    await settle();
    assert.equal(one.left(), 0);
  });
});

/**
 * 一份清单（拉）、一样最新的（报）、一份有人要才拉的（lazy），走在会丢请求、丢回答、挂住、晚到、同一个请求到两遍、模块拒绝、写盘失败、断开重连、
 * 模块重启（没写成的号退回去）、页面重载的路上。停下来以后两头要一样。
 */
async function round(seed) {
  const { next, int } = random(seed);
  const wait = (ms) => new Promise((done) => setTimeout(done, ms));
  let calm = false;
  const disk = { list: [] };
  let mod = { epoch: 0, list: [], heard: {} };
  const wrong = [];
  const lost = () => Object.assign(new Error('没有回答'), { code: 'unavailable', unknown: true });
  const wire = async (act) => {
    const luck = calm ? 1 : next();
    await wait(next() * 4);
    if (luck < 0.12) throw lost();
    if (luck < 0.2) await wait(25); // 晚到：那边早不等了，照样执行
    if (luck < 0.25) return new Promise(() => {});
    if (luck < 0.32) throw Object.assign(new Error('模块说不行'), { code: 'invalid' });
    const answer = structuredClone(act());
    if (luck < 0.4) setTimeout(act, next() * 20); // 同一个请求又到了一遍
    await wait(next() * 4);
    if (luck < 0.5) throw lost();
    return answer;
  };
  let views = 0;
  let now = 0; // 页面已经知道的纪元
  const open = () => {
    const view = `v${(views += 1)}`;
    const link = createLink();
    const page = { link, shown: null, mine: 0, closed: false, asking: 0 };
    let n = 0;
    const each = (run) => {
      let flying = 0;
      return (signal) => {
        if (page.closed) wrong.push('关了还在走');
        if ((flying += 1) > 1) wrong.push('同时不止一趟');
        signal.addEventListener('abort', () => (flying -= 1), { once: true });
        return run();
      };
    };
    const common = { link, limit: 20, waits: [2, 4] };
    const pull = keepUp({ ...common, run: each(() => wire(() => ({ epoch: mod.epoch, list: mod.list }))), landed(answer) {
      if (page.closed) wrong.push('关了还收');
      if (answer.epoch < now) wrong.push(`知道了 ${now}，还收下 ${answer.epoch} 的`);
      page.shown = answer.list;
    } });
    const push = keepUp({ ...common, run: each(() => {
      const body = { n: (n += 1), value: page.mine };
      return wire(() => {
        if (body.n > (mod.heard[view]?.n ?? 0)) mod.heard[view] = body;
        return {};
      });
    }) });
    let got;
    const lazy = keepUp({ ...common, lazy: true, run: each(() => {
      if (page.asking === 0) wrong.push('没人等着还在走');
      return wire(() => ({ epoch: mod.epoch, list: mod.list }));
    }), landed(answer) {
      if (answer.epoch < now) wrong.push(`知道了 ${now}，还收下 ${answer.epoch} 的`);
      got = answer.list;
    } });
    const ask = async (through) => {
      page.asking += 1;
      const before = mod;
      const held = mod.list.length;
      lazy.nudge();
      await lazy.settled({ through }).then(() => {
        if (mod === before && got.length < held) wrong.push('答的比问的时候还旧');
      }, () => {});
      page.asking -= 1;
    };
    return Object.assign(page, { view, pull, push, ask, got: () => got, close() {
      page.closed = true;
      pull.close();
      push.close();
      lazy.close();
    } });
  };
  let page = open();
  const snap = () => {
    now = mod.epoch;
    page.link.take({ type: 'snapshot', epoch: mod.epoch });
  };
  const tellAll = () => {
    const { epoch } = mod;
    setTimeout(() => epoch === mod.epoch && page.pull.nudge(), next() * 3);
  };
  snap();
  for (let step = 0; step < 16; step += 1) {
    if (next() < 0.4) void page.ask(next() < 0.3);
    const what = next();
    if (what < 0.35) {
      mod.list = [...mod.list, step];
      if (next() < 0.7) disk.list = mod.list; // 不然就是没写进盘，重启以后没有它
      tellAll();
    } else if (what < 0.65) {
      page.mine = step + 1;
      page.push.nudge();
    } else if (what < 0.8) {
      mod = { epoch: mod.epoch + 1, list: disk.list, heard: {} };
      setTimeout(snap, int(8));
    } else if (what < 0.9) {
      page.link.take({ type: 'connection', connected: false });
      page.link.take({ type: 'connection', connected: true });
    } else {
      const { mine } = page;
      page.close();
      page = open();
      page.mine = mine;
      snap();
    }
    await wait(next() * 5);
  }
  calm = true;
  const same = () => JSON.stringify(page.shown) === JSON.stringify(mod.list) && mod.heard[page.view]?.value === page.mine;
  for (let tries = 0; tries < 200 && !same(); tries += 1) await wait(5);
  if (!same()) wrong.push(`页面 ${page.shown}｜${page.mine}，模块 ${mod.list}｜${mod.heard[page.view]?.value}`);
  await Promise.all([...[page.pull, page.push].map((one) => one.settled({ through: true })), page.ask(true)]);
  if (JSON.stringify(page.got()) !== JSON.stringify(mod.list)) wrong.push(`问到的是 ${page.got()}`);
  page.close();
  return wrong;
}

test('随机：丢、挂、晚到、到两遍、拒绝、写不进盘、断线、重启、重载，停下来两头一样，不收上一个纪元的', async () => {
  const from = Number(process.env.SYNC_FROM ?? 1);
  const seeds = Array.from({ length: Number(process.env.SYNC_SEEDS ?? 200) }, (_, at) => from + at);
  await Promise.all(Array.from({ length: 40 }, async () => {
    for (let seed; (seed = seeds.pop()) !== undefined;) assert.deepEqual(await round(seed), [], `种子 ${seed}`);
  }));
});
