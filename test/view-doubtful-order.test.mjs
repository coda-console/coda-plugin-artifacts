// 结果不明的那一批原样再交时，又碰上「忙」、又断：不丢，后面排着的几批照先后走——从不放弃时它们排在这一批后面。
import assert from 'node:assert/strict';
import test from 'node:test';
import { keeping } from './support/adopt-wire-rounds.mjs';
import { adoptPage, core } from './support/adopt-page.mjs';
import { waitFor } from './support/mock-coda.mjs';
import { hurry, quicken } from './support/rounds.mjs';
import { wireGate } from './support/wire-gate.mjs';

const compute = `() => []`;
const elements = Object.fromEntries([0, 1, 2, 3].map((n) => [`elements/c${n + 1}`, { type: 'shape', kind: 'rect', text: '', color: 'yellow', x: 40 + n * 248, y: 100, w: 200, h: 120 }]));
const change = (one, id, part) => one.edit((list) => list.map((element) => (element.id === id ? { ...element, ...part } : element)));
/** 到了模块的写里，头一回出现这几处改动的是第几个。 */
const MARKS = { 先: (w) => w.path === 'elements/c1' && w.patch?.color === 'blue', 中: (w) => w.path === 'elements/c3' && w.patch?.y === 300, 后: (w) => w.path === 'elements/c1' && w.patch?.color === 'pink' };
const orderOf = (reached) => Object.fromEntries(Object.entries(MARKS).map(([name, is]) => [name, reached.findIndex((body) => body.writes.some(is))]));

async function begin(t) {
  quicken(10);
  t.after(hurry(3000));
  const page = await adoptPage(t, { compute, elements, unsent: keeping(), writing: { attemptMs: 2000, limitMs: 500 } });
  const wire = wireGate();
  t.after(() => (wire.open(), wire.restore()));
  const one = await page.open();
  await one.quiet();
  wire.start();
  return { page, wire, one };
}
/** 头一批发出去，结果不明地放弃。 */
async function inDoubt({ page, wire, one }, arrived) {
  if (arrived) wire.loseNextReceipt();
  change(one, 'c1', { color: 'blue' });
  await waitFor(() => wire.waiting().includes('发 write'), '头一批要发');
  if (arrived) {
    wire.releaseAll(/^发 write$/);
    await waitFor(async () => (await page.docs())['elements/c1'].color === 'blue', '头一批到了模块');
  }
  await waitFor(() => wire.waiting().includes('发 snapshot'), '页面放弃了这一批', 8000);
}
/** 人接着改一处并让它马上交（该等的话它自己等着）。 */
const next = (one, id, part) => (change(one, id, part), void one.doc.flush());

async function ends({ page, wire, one }, arrived) {
  // 忙和断都发生在网络彻底恢复之前。
  await waitFor(() => (wire.releaseAll(/./), wire.refusals() === 0), '忙和断都碰上了', 40_000);
  wire.open();
  // 不催它。两次再交之间隔 2、4、8 秒（引擎照真实时钟算，测试的加速压不到），所以等得久。
  await waitFor(async () => one.doc.getSnapshot().pending === 0 && core.canonicalValuesEqual(one.docs(), await page.docs()), '页面自己发完、和模块一样', 40_000);
  await one.quiet();
  const docs = await page.docs();
  assert.deepEqual([docs['elements/c1'].color, docs['elements/c3'].y], ['pink', 300], '一处都没丢');
  const { 先, 中, 后 } = orderOf(wire.reached());
  if (!arrived) assert.ok(先 >= 0, '头一批补上了');
  assert.ok(先 <= 中 && 中 <= 后, `到模块的先后：先 ${先}、中 ${中}、后 ${后}`);
}

const HOWS = {
  平台回忙: ['平台忙'],
  模块回忙几次: ['模块忙', '模块忙', '模块忙'],
  忙完又断又忙: ['平台忙', '断', '平台忙', '模块忙', '断'],
  一直断到又放弃: Array(8).fill('断'),
};
for (const [name, hows] of Object.entries(HOWS)) {
  for (const arrived of [true, false]) {
    test(`再交时${name}，头一批${arrived ? '到了' : '没到'}：不丢、照先后`, { timeout: 90_000 }, async (t) => {
      const at = await begin(t);
      const { wire, one } = at;
      await inDoubt(at, arrived);
      // 原样再交的那一次扣在门口，这时人接着改别的元素：它排在后面。
      await waitFor(() => (wire.releaseAll(/snapshot|事件/), wire.waiting().includes('发 write')), '原样再交');
      wire.refuse(...hows);
      next(one, 'c3', { y: 300 });
      next(one, 'c1', { color: 'pink' });
      await ends(at, arrived);
    });
  }
}

// 放弃之前就排在后面的那一批（人在头一批在路上时接着改的），头一批被平台挡下：它也不能先走。
test('头一批还在路上时接着改的，头一批被平台回忙：仍排在后面', { timeout: 90_000 }, async (t) => {
  const at = await begin(t);
  const { wire, one } = at;
  change(one, 'c1', { color: 'blue' });
  await waitFor(() => wire.waiting().includes('发 write'), '头一批要发');
  next(one, 'c3', { y: 300 });
  wire.refuse('平台忙');
  wire.releaseAll(/^发 write$/);
  next(one, 'c1', { color: 'pink' });
  await ends(at, false);
});

// 别的宿主的存储会以 resource_exhausted 说忙（本插件的宿主不出这个码）。
for (const arrived of [true, false]) {
  test(`再交时存储说太忙（resource_exhausted），头一批${arrived ? '到了' : '没到'}：不丢、照先后`, { timeout: 90_000 }, async (t) => {
    const at = await begin(t);
    const { wire, one } = at;
    const db = globalThis.__adoptPage.session.db;
    const real = db.write;
    let busy = 2;
    db.write = (writes, again) => (again && busy > 0 ? (busy--, Promise.reject(Object.assign(new Error('太忙'), { code: 'resource_exhausted' }))) : real(writes, again));
    await inDoubt(at, arrived);
    await waitFor(() => (wire.releaseAll(/snapshot|事件/), busy < 2), '再交时被说太忙');
    next(one, 'c3', { y: 300 });
    next(one, 'c1', { color: 'pink' });
    await ends(at, arrived);
    assert.equal(busy, 0, '两次都走到了');
  });
}

// 断着的时候催（手势收尾、切到后台、保存按钮）：两批之间的催一下就再交一次，催的人不等它；
// 路上已经有一次时，催多少下都不添。
test('结果不明时反复催：同一时间只有一次再交在路上', { timeout: 90_000 }, async (t) => {
  const at = await begin(t);
  const { wire, one } = at;
  const db = globalThis.__adoptPage.session.db;
  const real = db.write;
  const sent = [];
  db.write = (writes, again) => (sent.push(again), real(writes, again));
  await inDoubt(at, false);
  await waitFor(() => (wire.releaseAll(/snapshot|事件/), one.doc.getSnapshot().status === 'offline'), '页面知道没存上');
  assert.deepEqual(sent, [false], '这时在两批之间');
  change(one, 'c3', { y: 300 });
  const started = performance.now();
  await one.doc.flush();
  assert.ok(performance.now() - started < 50, '催的这一下不等网络');
  assert.deepEqual(sent, [false, true], '催出一次再交');
  for (let n = 0; n < 50; n += 1) void one.doc.flush();
  assert.deepEqual(sent, [false, true], '路上有一次时不再添');
});
