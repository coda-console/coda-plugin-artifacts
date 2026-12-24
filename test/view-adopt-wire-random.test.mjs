// 采纳、撤销、重做和网络上的先后混着来：页面和模块之间的请求、回执、事件流任意扣住、晚放、丢回执、断流。
// 随机的一组见 support/adopt-wire-rounds.mjs；下面先是照浏览器测试台 proposal-readopt 的走法（采纳、重新载入、再采纳……撤销后立刻重做）把几种先后逐个排一遍。
import assert from 'node:assert/strict';
import test from 'node:test';
import { setTimeout as real } from 'node:timers/promises';
import { adoptPage, core } from './support/adopt-page.mjs';
import { waitFor } from './support/mock-coda.mjs';
import { hurry, quicken } from './support/rounds.mjs';
import { keeping, still, wireRounds } from './support/adopt-wire-rounds.mjs';
import { wireGate } from './support/wire-gate.mjs';

const compute = `(inputs, artifact, kit) => {
  const gap = kit.box('c2').x - kit.box('c1').x - kit.box('c1').w;
  return kit.row(['c1', 'c2', 'c3', 'c4'], { gap: gap * inputs.times, align: 'keep' });
}`;
const elements = Object.fromEntries([0, 1, 2, 3].map((n) => [`elements/c${n + 1}`, { type: 'shape', kind: 'rect', text: '', x: 40 + n * 248, y: 100, w: 200, h: 120 }]));
const gapOf = (docs) => docs['elements/c2'].x - docs['elements/c1'].x - 200;

/** 模块那边的间距成了 `wanted`；一路放掉配得上 `pass` 的。 */
const lands = async (page, wire, wanted, pass) => {
  await waitFor(async () => (wire.releaseAll(pass), gapOf(await page.docs()) === wanted), `模块间距 ${wanted}`);
};
/** 按重做之前得按得下去（灰着的话下面的「按过重做」就是假的）。 */
const redo = (one) => (assert.ok(one.history().canRedo, '重做键亮着'), one.redo());
/** 撤销之后、重做之前怎么个先后。 */
const ORDERINGS = {
  '请求还没到模块就重做': async ({ one, wire }) => (one.undo(), await waitFor(() => wire.waiting().includes('发 write'), '撤销的请求发出'), redo(one)),
  '还没攒够一批就重做': async ({ one }) => (one.undo(), redo(one)),
  '模块写进去了、回执扣着就重做': async ({ one, page, wire }) => (one.undo(), await lands(page, wire, 96, /^发/), redo(one)),
  '回执扣着、事件也扣着，重做后先放事件': async ({ one, page, wire }) => {
    one.undo();
    await lands(page, wire, 96, /^发/);
    redo(one);
    await waitFor(() => wire.waiting().includes('事件'), '事件扣住了');
    wire.releaseAll(/事件/);
  },
  // （睡这一下是让攒批的时限过去，没有可等的动静；时限按真实时钟算，用不被缩短的睡。）
  '回执扣着重做，新的一批攒好了回执才到': async ({ one, page, wire }) => (one.undo(), await lands(page, wire, 96, /^发/), redo(one), await real(400)),
  '撤销的回执丢了（同一编号重发），马上重做': async ({ one, page, wire }) => {
    wire.loseNextReceipt();
    one.undo();
    await lands(page, wire, 96, /^发/);
    redo(one);
  },
  '撤销的回执丢了，事件流也断了': async ({ one, page, wire }) => {
    wire.loseNextReceipt();
    one.undo();
    await lands(page, wire, 96, /^发/);
    assert.ok(wire.cut() > 0, '事件流掐到了');
    redo(one);
  },
  '全都放行，模块一变就重做': async ({ one, page, wire }) => (one.undo(), await lands(page, wire, 96, /./), redo(one)),
};

for (const [name, run] of Object.entries(ORDERINGS)) {
  test(`采纳 → 重新载入 → 采纳 → 重新载入 → 采纳 → 撤销、重做：${name}`, { timeout: 30_000 }, async (t) => {
    quicken(10);
    t.after(hurry(3000));
    const page = await adoptPage(t, { compute, elements, unsent: keeping() });
    const wire = wireGate();
    t.after(() => (wire.open(), wire.restore()));
    let one;
    for (const [times, gap] of [[3, 144], [2, 96], [5, 240]]) {
      one = await page.open();
      await one.turn(times);
      await one.adopt();
      await one.quiet();
      assert.equal(gapOf(await page.docs()), gap);
    }
    wire.start();
    await run({ one, page, wire });
    wire.open();
    await still(page, one);
    await one.quiet();
    assert.equal(gapOf(one.docs()), 240, '页面');
    assert.equal(gapOf(await page.docs()), 240, '模块');
    assert.ok(core.canonicalValuesEqual(one.docs(), await page.docs()));
  });
}

// 回执过了一次请求的时限还没到（这里是 3 秒，产品里 10 秒）：撤销那一批用同一编号重发，重做排在它后面，晚到但不丢。
test('撤销的回执卡过一次请求的时限，重做晚到、不丢', { timeout: 30_000 }, async (t) => {
  quicken(10);
  t.after(hurry(3000));
  const page = await adoptPage(t, { compute, elements, unsent: keeping() });
  const wire = wireGate();
  t.after(() => (wire.open(), wire.restore()));
  const one = await page.open();
  await one.turn(5);
  await one.adopt();
  await one.quiet();
  wire.start();
  one.undo();
  await lands(page, wire, 48, /^发/);
  redo(one);
  // 那个回执一直扣着，直到这一次请求到时限（页面放弃等它）。
  await waitFor(() => (wire.releaseAll(/事件/), !wire.waiting().includes('回 write')), '这一次请求到时限', 8000);
  assert.equal(gapOf(await page.docs()), 48, '在那之前重做排在它后面，还没发');
  await lands(page, wire, 240, /./);
  wire.open();
  await one.quiet();
  assert.equal(gapOf(one.docs()), 240);
});

test('随机 10 轮：网络上任意扣住，停手放完之后页面、模块、文件一样', { timeout: 90_000 }, async () => {
  quicken(10);
  const { failed, tags } = await wireRounds(1, (count) => count < 10);
  assert.deepEqual(failed.map(({ seed, log, problems }) => ({ seed, log, problems })), []);
  for (const tag of ['丢回执', '采纳没完就撤销', '按撤销栈核对过', '扣住过事件', '断过事件流', '重读']) assert.ok(tags.get(tag) > 0, `没走到：${tag}`);
});
