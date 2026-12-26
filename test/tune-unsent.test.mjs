// 参数页没交上的改动：在客户端留一份底，下次打开补交（plugin/view/host/unsent.mjs、capabilities/params.mjs 的 stash、unsent-board.mjs）。
// 真的模块、视图的整条接线。规矩：文件里还是改之前的值才写；外面改成别的就不碰，留一条给人看；人选了放弃就谁也不再写。
import assert from 'node:assert/strict';
import test from 'node:test';
import { sleep, waitFor } from './support/mock-coda.mjs';
import { random } from './support/random.mjs';
import { FEEL, tuneView } from './support/tune-view.mjs';

const recovered = (page, count = 1) => waitFor(() => page.told.length >= count, '补交完', 15_000); // 机器忙时慢
const writes = (view) => view.net.calls.filter(({ method, route }) => method === 'POST' && route.endsWith('/write')).length;

test('改了没送到，页面就没了：下次打开补上，算这个人的一版；补上后不再留着', async (t) => {
  const view = await tuneView(t);
  const page = await view.open();
  view.net.refuse('/write');
  page.params.set({ shake: 4 });
  page.params.set({ shake: 5 });
  page.params.set({ trail: false, title: '再跳' });
  await waitFor(() => view.client.entries()[0]?.steps.length === 4, '留了底：在途的那一处和后来改的三处');
  const kept = JSON.stringify(view.client.kept);
  assert.ok(!kept.includes('跳一跳') && !kept.includes('gravity'), '只留改动：改之前的值、没动的参数都不在');
  await page.die();
  assert.deepEqual(await view.onDisk(), FEEL);
  view.net.allow();
  await view.restart();
  const next = await view.open();
  await recovered(next);
  assert.deepEqual(next.told, [{ id: view.id, restored: 3, lost: 0, stuck: null }]);
  await waitFor(async () => (await view.onDisk()).shake === 5, '写进文件');
  assert.deepEqual(await view.onDisk(), { ...FEEL, shake: 5, trail: false, title: '再跳' });
  await waitFor(() => next.values().shake === 5, '清单上也是');
  assert.equal((await view.versions(next))[0].author.kind, 'person');
  assert.equal(view.client.kept, null);
});

test('外面已经改成别的：不盖，留一条写着「名字：值」；别的参数照补；没点「不要了」下次还在', async (t) => {
  const view = await tuneView(t);
  const page = await view.open();
  view.net.refuse('/write');
  page.params.set({ gravity: 3000 });
  page.params.set({ jumpSpeed: 700, trail: false });
  await waitFor(() => view.client.entries()[0]?.steps.length === 3, '留了底');
  await page.die();
  view.net.allow();
  await view.external({ ...FEEL, gravity: 1500, trail: false });
  const next = await view.open();
  await recovered(next);
  const [{ restored, stuck }] = next.told;
  assert.deepEqual([restored, stuck.stuck], [1, { count: 1, words: ['gravity：3000'] }]);
  await waitFor(async () => (await view.onDisk()).jumpSpeed === 700, '没冲突的补上了');
  assert.equal((await view.onDisk()).gravity, 1500);
  await next.die();
  const again = await view.open();
  await recovered(again);
  assert.deepEqual(again.told[0].stuck.stuck.words, ['gravity：3000']);
  again.unsent.settle(again.told[0].stuck);
  assert.equal(view.client.kept, null);
});

test('离开时选了放弃：两边都不再写，底当场清掉，下次打开不补；没走成的话改动还在，自己接着写', async (t) => {
  const view = await tuneView(t);
  const page = await view.open();
  view.net.refuse('/write');
  page.params.set({ gravity: 3000 });
  await waitFor(() => view.client.entries().length === 1, '留了底');
  const undo = page.unsent.discard(view.id);
  assert.equal(view.client.kept, null);
  view.net.allow();
  undo();
  await waitFor(async () => (await view.onDisk()).gravity === 3000, '没走成：接着写进去了', 15_000);
  await waitFor(() => view.client.kept === null, '交上了就清');

  view.net.refuse('/write');
  page.params.set({ gravity: 2000 });
  await waitFor(() => view.client.entries().length === 1, '又留了底');
  await sleep(20);
  page.unsent.discard(view.id);
  view.net.allow();
  const before = writes(view);
  page.params.set({ shake: 9 }); // 卸下时改到一半的那一格会写最后一次
  page.close();
  await sleep(1200); // 比头几次重送隔得久
  assert.equal(writes(view), before, '放弃了还在写');
  assert.equal(view.client.kept, null);
  const next = await view.open();
  await sleep(100);
  assert.deepEqual(next.told, []);
  assert.deepEqual(await view.onDisk(), { ...FEEL, gravity: 3000 });
});

test('写进去了、回答没到，页面就没了：按编号认出来，不再写一遍；之后别人改回原来的也不动', async (t) => {
  const view = await tuneView(t);
  const page = await view.open();
  view.net.lose('/write');
  view.net.refuse('/events'); // 事件也没到：这一页不知道写进去了
  view.net.drop();
  page.params.set({ gravity: 3000 });
  await waitFor(async () => (await view.onDisk()).gravity === 3000, '写进去了');
  await page.die();
  view.net.allow();
  await view.external(FEEL);
  const next = await view.open();
  await recovered(next);
  assert.deepEqual(next.told, [{ id: view.id, restored: 0, lost: 0, stuck: null }]);
  assert.deepEqual(await view.onDisk(), FEEL);
  assert.equal(view.client.kept, null);
});

test('写成了、事件还没到，又改了一次没送到：补交照写成了的那份比，不说对不上', async (t) => {
  const view = await tuneView(t);
  const page = await view.open();
  view.net.refuse('/events');
  view.net.drop();
  page.params.set({ gravity: 3000 });
  await waitFor(async () => (await view.now()).gravity === 3000, '写进去了');
  await waitFor(() => view.client.kept === null, '回执到了');
  view.net.refuse('/write');
  page.params.set({ gravity: 3500 });
  await waitFor(() => view.client.entries().length === 1, '留了底');
  await page.die();
  view.net.allow();
  const next = await view.open();
  await recovered(next);
  assert.deepEqual([next.told[0].restored, next.told[0].stuck, (await view.now()).gravity], [1, null, 3500]);
});

test('改了没送到，别处又改了、这一页也看见了，页面才没：补交也不盖', async (t) => {
  const view = await tuneView(t);
  const page = await view.open();
  view.net.refuse('/write');
  page.params.set({ gravity: 3000 });
  await view.agent({ gravity: 1500, shake: 7 });
  await waitFor(() => page.values().shake === 7, '看见了');
  page.params.set({ gravity: 3100 });
  assert.equal(page.values().gravity, 3100);
  page.unsent.leave();
  await page.die();
  view.net.allow();
  const next = await view.open();
  await recovered(next);
  assert.deepEqual([next.told[0].restored, next.told[0].stuck.stuck.words, (await view.now()).gravity], [0, ['gravity：3100'], 1500]);
});

test('在路上的那一下写成了，跟着改的那一下没送到：补的是后一下', async (t) => {
  const view = await tuneView(t);
  const page = await view.open();
  const release = view.net.hold('/write');
  page.params.set({ gravity: 3000 });
  page.params.set({ gravity: 3500 });
  await waitFor(() => writes(view) === 1, '头一下发出去了');
  view.net.refuse('/write'); // 只拦后一下
  release();
  await waitFor(async () => (await view.now()).gravity === 3000, '头一下写进去了');
  await sleep(20);
  page.unsent.leave();
  await page.die();
  view.net.allow();
  const next = await view.open();
  await recovered(next);
  assert.deepEqual([next.told[0].stuck, (await view.now()).gravity], [null, 3500]);
});

for (const more of [false, true]) {
  test(`关掉时${more ? '还有一批攒着' : '那一批还在路上'}：卸下以后写成了，底清得掉，不留给下次`, async (t) => {
    const view = await tuneView(t);
    const page = await view.open();
    const release = view.net.hold('/write');
    page.params.set({ shake: 4 });
    if (more) page.params.set({ jumpSpeed: 640 });
    page.unsent.leave();
    assert.equal(view.client.entries()[0].steps.length, more ? 2 : 1);
    page.close();
    release();
    await waitFor(async () => (await view.now())[more ? 'jumpSpeed' : 'shake'] === (more ? 640 : 4), '写进去了');
    await sleep(80);
    assert.equal(view.client.kept, null);
  });
}

/** 一处写进去了、回答一直没到，这一页放弃了等，人又撤回去。 */
async function undoneInDoubt(view) {
  const page = await view.open({ limits: { attemptMs: 50, limitMs: 200, readMs: 200 } });
  view.net.refuse('/snapshot'); // 核对不了
  view.net.refuse('/events');
  view.net.drop();
  view.net.lose('/write');
  page.params.set({ gravity: 3000 });
  await waitFor(() => page.events.some((event) => event.type === 'write-failed' && event.unknown), '放弃了等');
  assert.equal((await view.now()).gravity, 3000, '其实写进去了');
  page.params.undo();
  assert.equal(page.values().gravity, FEEL.gravity);
  return page;
}
/** 下次打开：人撤回去的算数。 */
async function comesBack(view, page, release = () => {}) {
  page.unsent.leave();
  assert.equal(view.client.entries()[0]?.steps.length, 2, '底还在：不明的那一下，和之后撤回去的');
  await page.die();
  view.net.offline = true;
  release();
  await sleep(5);
  view.net.offline = false;
  view.net.allow();
  const next = await view.open();
  await recovered(next);
  assert.deepEqual([(await view.now()).gravity, next.told[0].stuck], [FEEL.gravity, null]);
}

test('写进去了、没收到回执，人又撤回去，这时页面没了：下次打开退回去', async (t) => {
  const view = await tuneView(t);
  await comesBack(view, await undoneInDoubt(view));
});

test('不明的那一批原样再交、还在路上时人改回原来的，页面没了：也退得回去', async (t) => {
  const view = await tuneView(t);
  const page = await undoneInDoubt(view);
  const release = view.net.hold('/write'); // 之后送的一直没有回答
  const sent = writes(view);
  const bodies = () => view.net.calls.filter(({ method, route }) => method === 'POST' && route.endsWith('/write')).map(({ body }) => body);
  page.params.set({ gravity: 1801 });
  page.params.set({ gravity: FEEL.gravity }); // 人自己填回去的，也排在它后面
  await waitFor(() => writes(view) > sent, '又送了');
  assert.deepEqual(bodies().at(-1), bodies()[0], '还是原来那一批，编号也没变');
  await comesBack(view, page, release);
});

test('核对完了、撤回去的那一下还没送到，页面没了：也退得回去', async (t) => {
  const view = await tuneView(t);
  const page = await undoneInDoubt(view);
  view.net.allow();
  view.net.refuse('/write');
  await waitFor(() => page.events.some((event) => event.type === 'checked'), '核对完了', 10_000);
  await comesBack(view, page);
});

test('那一处其实没写进去，人撤回去以后别处又改了：下次打开不动它，也不说对不上', async (t) => {
  const view = await tuneView(t);
  const page = await view.open({ limits: { attemptMs: 50, limitMs: 200, readMs: 200 } });
  view.net.refuse('/snapshot');
  view.net.refuse('/write');
  page.params.set({ gravity: 3000 });
  await waitFor(() => page.events.some((event) => event.type === 'write-failed' && event.unknown), '放弃了等');
  page.params.undo();
  page.unsent.leave();
  await page.die();
  view.net.allow();
  await view.agent({ gravity: 1500 });
  const next = await view.open();
  await recovered(next);
  assert.deepEqual([(await view.now()).gravity, next.told[0].stuck, next.told[0].restored], [1500, null, 0]);
});

test('随机：人改、撤、助手改、丢请求、丢回答、重启、随时换页：人最后要的在文件里，或者别人之后改过，或者说得出对不上', { timeout: 60_000 }, async (t) => {
  const seen = { restored: 0, stuck: 0, landed: 0, unsure: 0 };
  {
    const view = await tuneView(t);
    const names = ['gravity', 'jumpSpeed', 'shake'];
    let next = 5000;
    for (let seed = 1; seed <= 60; seed += 1) {
      const { int, pick } = random(seed);
      // 一半的页很快就放弃等回答：结果不明、去核对的都碰得到。
      const page = await view.open(seed % 2 ? { limits: { attemptMs: 15, limitMs: 30, readMs: 100 } } : {});
      const mine = new Map(); // 人最后要的
      const theirs = new Map(); // 助手在那以后写的
      for (let act = 0; act < 6; act += 1) {
        const name = pick(names);
        const what = int(8);
        if (what < 4) {
          page.params.set({ [name]: (next += 1) });
          mine.set(name, next);
          theirs.delete(name);
        } else if (what === 4) {
          const was = page.values();
          if (page.params.undo() === true) for (const [one, value] of Object.entries(page.values())) if (was[one] !== value) mine.set(one, value); // 撤销不盖助手写的，所以那还算数
        } else if (what === 5) {
          await view.agent({ [name]: (next += 1) });
          theirs.set(name, next);
        } else {
          view.net.allow();
          if (what === 6 && int(2) === 0) view.net.refuse('/write');
          else if (what === 6) {
            view.net.lose('/write');
            if (int(2) === 0) view.net.refuse('/events'), view.net.drop();
          }
        }
        await sleep(int(12));
      }
      if (seed % 4 === 0) { // 最后一下写进去了、谁也没告诉这一页
        view.net.allow();
        view.net.lose('/write');
        view.net.refuse('/events');
        view.net.drop();
        page.params.set({ shake: (next += 1) });
        mine.set('shake', next);
        theirs.delete('shake');
      }
      if (int(2) === 0) page.unsent.leave();
      else await sleep(60);
      seen.unsure += page.events.some((event) => event.type === 'write-failed' && event.unknown) ? 1 : 0;
      const waiting = view.client.entries().length;
      const { kept } = view.client;
      await page.die();
      view.net.allow();
      if (int(6) === 0) await view.restart();
      const later = new Map(); // 页面没了以后助手写的
      for (let more = int(3); more > 0; more -= 1) {
        const name = pick(names);
        await view.agent({ [name]: (next += 1) });
        theirs.set(name, next);
        later.set(name, next);
      }
      const after = await view.open();
      if (waiting > 0) await recovered(after);
      const now = await view.now();
      const stuck = new Map(after.told.flatMap((one) => one.stuck?.stuck.words ?? []).map((line) => line.split('：')));
      for (const [name, want] of mine) {
        assert.ok(now[name] === want || now[name] === theirs.get(name) || Number(stuck.get(name)) === want, `种子 ${seed} ${name}：人要 ${want}，助手写的 ${theirs.get(name)}，现在 ${now[name]}，对不上的 ${JSON.stringify([...stuck])}`);
      }
      for (const [name, value] of later) assert.equal(now[name], value, `种子 ${seed} ${name}：补交盖掉了别人后来改的`);
      for (const one of after.told) (seen.restored += one.restored, seen.stuck += one.stuck ? 1 : 0, seen.landed += one.restored === 0 && !one.stuck ? 1 : 0);
      await after.die();
      if (kept) {
        const was = JSON.stringify(await view.now());
        view.client.kept = kept;
        const replay = await view.open();
        await recovered(replay);
        assert.equal(JSON.stringify(await view.now()), was, `种子 ${seed}：同一条底又写了一遍`);
        await replay.die();
      }
      view.client.kept = null;
    }
  }
  assert.ok(seen.restored > 10 && seen.stuck > 2 && seen.landed > 2 && seen.unsure > 5, JSON.stringify(seen));
});
