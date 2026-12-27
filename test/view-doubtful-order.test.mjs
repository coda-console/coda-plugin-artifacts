// 结果不明的那一批原样再交时，又碰上「忙」、又断：不丢，后面排着的几批照先后走——从不放弃时它们排在这一批后面。
// 确定没写进去的（平台明确挡下，之前也没有丢过回答）不拦别的。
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

/**
 * 确定没写进去、交回给编辑器的是哪几处：照规矩它不拦后面的，会落到后面去。
 * 中间那批在头一批后面排着，等的时间也算在时限里；机器忙得停了半秒，轮到它时已经过了时限，一次没发就交回了。
 */
function watchUnsent() {
  const { db } = globalThis.__adoptPage.session;
  const real = db.write;
  const unsent = new Set();
  db.write = (writes, again) => {
    const turn = real(writes, again);
    turn.catch((error) => { if (error.notWritten) for (const { path } of writes) unsent.add(path); });
    return turn;
  };
  return unsent;
}

async function begin(t) {
  quicken(10);
  t.after(hurry(3000));
  const page = await adoptPage(t, { compute, elements, unsent: keeping(), writing: { attemptMs: 2000, limitMs: 500 } });
  const wire = wireGate();
  t.after(() => (wire.open(), wire.restore()));
  const one = await page.open();
  await one.quiet();
  wire.start();
  return { page, wire, one, unsent: watchUnsent() };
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

async function ends({ page, wire, one, unsent }, arrived) {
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
  assert.ok(先 <= 中 && 先 <= 后 && (中 <= 后 || unsent.has('elements/c3')), `到模块的先后：先 ${先}、中 ${中}、后 ${后}`);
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

// 平台明确挡下、之前也没有丢过回答的（4xx，没有模块的错误码）：确定没写进去，只耽误它自己，不照上面的规矩拦别的。
test('头一批还在路上时接着改了别处，头一批被平台挡下：别处当场就存，头一批和同一处后来改的合着补上', { timeout: 90_000 }, async (t) => {
  const at = await begin(t);
  const { page, wire, one } = at;
  change(one, 'c1', { color: 'blue' });
  await waitFor(() => wire.waiting().includes('发 write'), '头一批要发');
  next(one, 'c3', { y: 300 });
  wire.refuse('平台忙');
  wire.releaseAll(/^发 write$/);
  next(one, 'c1', { color: 'pink' });
  wire.open();
  await waitFor(async () => one.doc.getSnapshot().pending === 0 && core.canonicalValuesEqual(one.docs(), await page.docs()), '页面自己发完、和模块一样', 20_000);
  await one.quiet();
  const docs = await page.docs();
  assert.deepEqual([docs['elements/c1'].color, docs['elements/c3'].y], ['pink', 300], '一处都没丢');
  const { 先, 中, 后 } = orderOf(wire.reached());
  assert.equal(先, -1, '挡下的那一批没有再单独交');
  assert.ok(中 >= 0 && 中 < 后, `到模块的先后：中 ${中}、后 ${后}`);
});

/** 平台只挡写到 `path` 的请求（不给就全挡），别的照常；`off()` 以后放行。 */
function platformRefuses(t, path) {
  const inner = globalThis.fetch;
  const refused = [];
  let on = true;
  globalThis.fetch = async (url, init = {}) => {
    if (!on || !String(url).endsWith('/write') || (path && !JSON.parse(init.body).writes.some((write) => write.path === path))) return inner(url, init);
    refused.push(init.body);
    return new Response('忙', { status: 429 });
  };
  t.after(() => (globalThis.fetch = inner));
  return { refused, off: () => (on = false) };
}

test('平台一直只挡一处：别处照常存下，放行以后它也存下', { timeout: 90_000 }, async (t) => {
  const at = await begin(t);
  const { page, wire, one } = at;
  wire.open();
  const platform = platformRefuses(t, 'elements/c1');
  change(one, 'c1', { color: 'blue' });
  await one.doc.flush();
  assert.ok(platform.refused.length > 0);
  // 手势收尾催一下，挡下的那处会和新改的并成一批、又被挡：隔开以后新改的自己走。
  for (const [id, y] of [['c3', 300], ['c4', 400]]) {
    next(one, id, { y });
    await waitFor(async () => (await page.docs())[`elements/${id}`].y === y, `${id} 照常存下`, 20_000);
  }
  assert.equal((await page.docs())['elements/c1'].color, 'yellow', '挡着的还没进去');
  assert.equal(one.doc.getSnapshot().pending, 1, '也没丢');
  platform.off();
  await waitFor(async () => (await page.docs())['elements/c1'].color === 'blue', '放行以后它也存下', 40_000);
});

test('被平台挡下的那处又改了回去：没有要写的了，不再发', { timeout: 90_000 }, async (t) => {
  const at = await begin(t);
  const { wire, one } = at;
  wire.open();
  const platform = platformRefuses(t, 'elements/c1');
  change(one, 'c1', { color: 'blue' });
  await one.doc.flush();
  const before = platform.refused.length;
  change(one, 'c1', { color: 'yellow' });
  await one.doc.flush();
  assert.deepEqual([one.doc.getSnapshot().pending, platform.refused.length], [0, before]);
});

// 模块没料到的错（internal）可能是写成以后的步骤抛的：不当没写，原样再交，写进去过的模块认得出。
test('写成以后模块才报了没料到的错：不写第二遍，别人这期间改的还在', { timeout: 90_000 }, async (t) => {
  const at = await begin(t);
  const { page, wire, one } = at;
  wire.open();
  const inner = globalThis.fetch;
  const bodies = [];
  globalThis.fetch = async (url, init = {}) => {
    const response = await inner(url, init);
    if (!String(url).endsWith('/write')) return response;
    bodies.push(init.body);
    return bodies.length > 1 ? response : Response.json({ error: { code: 'internal', message: '没料到', unexpected: true } }, { status: 500 });
  };
  t.after(() => (globalThis.fetch = inner));
  change(one, 'c1', { color: 'blue' });
  await waitFor(async () => (await page.docs())['elements/c1'].color === 'blue', '其实写进去了');
  await page.others({ op: 'update', path: 'elements/c1', patch: { color: 'green' } });
  await waitFor(() => one.doc.getSnapshot().pending === 0, '再交一次就有了答复', 20_000);
  assert.deepEqual([bodies.length, bodies[1]], [2, bodies[0]], '同一个编号、同样的内容');
  assert.equal((await page.docs())['elements/c1'].color, 'green');
});

// 别的宿主的存储会以 resource_exhausted 说忙（本插件的宿主不出这个码）。
for (const arrived of [true, false]) {
  test(`再交时存储说太忙（resource_exhausted），头一批${arrived ? '到了' : '没到'}：不丢、照先后`, { timeout: 90_000 }, async (t) => {
    const at = await begin(t);
    const { wire, one } = at;
    const db = globalThis.__adoptPage.session.db;
    const real = db.write;
    let busy = 2;
    let tripped = false; // 被说忙的那一批后面紧跟着交来的，照宿主的约定交回（held）
    db.write = (writes, again) => {
      if (again && busy > 0) {
        busy--;
        tripped = true;
        queueMicrotask(() => (tripped = false));
        return Promise.reject(Object.assign(new Error('太忙'), { code: 'resource_exhausted' }));
      }
      return tripped ? Promise.reject(Object.assign(new Error('前一批还没送到'), { code: 'unavailable', held: true })) : real(writes, again);
    };
    await inDoubt(at, arrived);
    await waitFor(() => (wire.releaseAll(/snapshot|事件/), busy < 2), '再交时被说太忙');
    next(one, 'c3', { y: 300 });
    next(one, 'c1', { color: 'pink' });
    await ends(at, arrived);
    assert.equal(busy, 0, '两次都走到了');
  });
}

/** 记下交给视图的每一批：[again, 改了哪几个]。 */
function watchWrites() {
  const db = globalThis.__adoptPage.session.db;
  const real = db.write;
  const sent = [];
  db.write = (writes, again) => (sent.push([again, writes.map(({ path }) => path.slice('elements/'.length)).join()]), real(writes, again));
  return sent;
}

// 断着的时候催（手势收尾、切到后台、页面要走）：两批之间的催一下就再交一次，新改的当场排在它后面（页面马上没了也出得去）；
// 路上已经有一次时，催多少下都不添。
test('结果不明时催：当场再交一次、后面的跟着排上，路上有一次时不再添', { timeout: 90_000 }, async (t) => {
  const at = await begin(t);
  const { wire, one } = at;
  const sent = watchWrites();
  await inDoubt(at, false);
  await waitFor(() => (wire.releaseAll(/snapshot|事件/), one.doc.getSnapshot().status === 'offline'), '页面知道没存上');
  assert.deepEqual(sent, [[false, 'c1']], '这时在两批之间');
  change(one, 'c3', { y: 300 });
  for (let n = 0; n < 50; n += 1) void one.doc.flush();
  assert.deepEqual(sent, [[false, 'c1'], [true, 'c1'], [false, 'c3']]);
});

// 平台一直回「忙」（429，当场回）时人接着画：每次手势收尾最多多一个请求（攒着的几处并成一批，挡过的各自隔一阵再交）；放行以后都存下。
test('平台什么都挡着时接着改：每催一次最多多一个请求，放行以后都存下', { timeout: 90_000 }, async (t) => {
  const at = await begin(t);
  const { page, wire, one } = at;
  wire.open();
  const platform = platformRefuses(t);
  change(one, 'c1', { color: 'blue' });
  await one.doc.flush();
  const first = platform.refused.length;
  for (let n = 1; n <= 5; n += 1) {
    change(one, 'c3', { y: 300 + n });
    await one.doc.flush();
    assert.ok(platform.refused.length <= first + n, `第 ${n} 次催完，共 ${platform.refused.length} 个请求`);
  }
  platform.off();
  await waitFor(() => one.doc.getSnapshot().pending === 0, '放行以后都交上', 40_000);
  const docs = await page.docs();
  assert.deepEqual([docs['elements/c1'].color, docs['elements/c3'].y], ['blue', 305]);
});

// 平台嫌请求体太大（413，没有模块的错误码）：重发多少次都一样，不能让它堵住后面的改动。
for (const lost of [false, true]) {
  test(`一处改动太大被平台拒收${lost ? '（头一次回答还丢了）' : ''}：搁置它，别的改动照常存下`, { timeout: 90_000 }, async (t) => {
    const at = await begin(t);
    const { page, wire, one } = at;
    wire.open();
    const inner = globalThis.fetch;
    let drop = lost;
    globalThis.fetch = async (url, init = {}) => {
      if (!String(url).endsWith('/write') || !String(init.body).includes('太大的字')) return inner(url, init);
      if (drop) {
        drop = false;
        throw new TypeError('断开');
      }
      return new Response('Payload Too Large', { status: 413 });
    };
    t.after(() => (globalThis.fetch = inner));
    change(one, 'c1', { text: '太大的字' });
    change(one, 'c2', { y: 222 });
    await waitFor(async () => (await page.docs())['elements/c2'].y === 222, '同一批里别的那处单独存下', 20_000);
    change(one, 'c3', { y: 300 });
    void one.doc.flush();
    await waitFor(async () => (await page.docs())['elements/c3'].y === 300, '后面的改动照常存下', 20_000);
    assert.deepEqual([(await page.docs())['elements/c1'].text, one.doc.getSnapshot().parked.length], ['', 1]);
  });
}
