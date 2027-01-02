// 「请助手做」接到网页上的那一侧（html-editor/src/ask.ts）：卡片开着，点就是选；收起来回到打开之前。
// 指的状态、批注、卡片背后都是真的，框是假的（support/html-picks.mjs）。
import assert from 'node:assert/strict';
import test from 'node:test';
import { htmlPicks, tick } from './support/html-picks.mjs';

const PAGE = '<!doctype html><html><body><h1>松果营地</h1><p>离城一个小时</p><p>周六上午搭帐篷</p><p>晚饭吃炖菜</p></body></html>';
const [TITLE, FIRST, SECOND, THIRD] = ['松果营地', '离城一个小时', '周六上午搭帐篷', '晚饭吃炖菜'];

async function setUp(t) {
  const w = await htmlPicks(t, { text: PAGE });
  const ask = w.ask();
  const nth = (words) => w.elements().find((one) => one.words === words).n;
  const full = () => ask.store.getState().full;
  const hand = () => { const { on, picked } = w.pointing.get(); return [on, picked && w.at(picked.anchor)]; };
  const tap = async (words) => { w.tap(nth(words)); await tick(); };
  /** 说着的是第几个元素；整页是空的。 */
  const said = () => full() && [full().anchor, ...(full().others ?? [])].filter(Boolean).map(w.at);
  return Object.assign(w, { card: ask, nth, full, hand, tapOn: tap, said, text: (anchor) => w.now().drafts.find((one) => one.anchor === anchor)?.text });
}

test('没在指就开了卡片：当场就在指，点一下换成那一样；收起来不指了，手上也放下', async (t) => {
  const w = await setUp(t);
  w.card.toggle();
  await tick();
  assert.deepEqual([w.hand(), w.said()], [[true, null], []]);
  await w.tapOn(FIRST);
  assert.deepEqual([w.said()], [[w.nth(FIRST)]]);
  await w.tapOn(SECOND);
  assert.deepEqual(w.said(), [w.nth(SECOND)]);
  w.card.toggle();
  await tick();
  assert.deepEqual([w.full(), w.hand()], [null, [false, null]]);
});

test('本来就在指：开、收都不动手上选着的', async (t) => {
  const w = await setUp(t);
  w.pointing.point(true);
  await w.tapOn(FIRST);
  const { picked } = w.pointing.get();
  w.card.open();
  await tick();
  assert.deepEqual([w.pointing.get().picked === picked, w.said()], [true, [w.nth(FIRST)]]);
  await w.tapOn(SECOND);
  w.card.close();
  await tick();
  assert.deepEqual(w.hand(), [true, w.nth(SECOND)]);
});

test('写着的那一处、几处换成大的：说的还是它们，话也在，再点就换', async (t) => {
  for (const names of [[FIRST], [FIRST, THIRD]]) {
    const w = await setUp(t);
    const anchors = names.map((name) => { w.pointing.point(true); w.tap(w.nth(name)); const { anchor } = w.pointing.get().picked; w.pointing.point(false); return anchor; });
    w.now().setDraft(anchors[0], null, anchors.slice(1));
    w.now().writeDraft(anchors[0], '靠左一点', anchors.slice(1));
    w.card.open();
    await tick();
    assert.deepEqual([w.said(), w.hand()[0], w.now().open], [names.map(w.nth), true, null]);
    assert.equal(w.text(anchors[0]), '靠左一点');
    await w.tapOn(SECOND);
    assert.deepEqual([w.said(), w.text(w.full().anchor)], [[w.nth(SECOND)], '靠左一点']);
    w.card.close();
    await tick();
    assert.deepEqual([w.hand(), w.now().chosen], [[false, null], []]);
  }
});

test('撤回来的：卡片回到那一处，也在指', async (t) => {
  const w = await setUp(t);
  w.pointing.point(true);
  w.tap(w.nth(TITLE));
  const { anchor } = w.pointing.get().picked;
  w.pointing.point(false);
  w.card.restore(anchor, '说短一点。', []);
  await tick();
  assert.deepEqual([w.said(), w.hand(), w.text(anchor)], [[w.nth(TITLE)], [true, w.nth(TITLE)], '说短一点。']);
});

test('开着的时候人自己不指了：不替他再指上，收起来也不动', async (t) => {
  const w = await setUp(t);
  w.card.open();
  await w.tapOn(FIRST);
  w.pointing.point(false);
  await tick();
  assert.deepEqual([w.hand(), w.said()], [[false, null], []]);
  w.pointing.point(true);
  w.card.close();
  await tick();
  assert.equal(w.pointing.get().on, true, '后来是他自己指上的');
});

test('去看旧版本：卡片收起来，也不指了；网页停着：卡片照样开，只是指不了', async (t) => {
  const w = await setUp(t);
  w.card.open();
  await tick();
  w.see(1);
  await tick();
  assert.deepEqual([w.full(), w.hand()], [null, [false, null]]);
  w.see(null);
  w.runs(false);
  w.card.open();
  await tick();
  assert.deepEqual([w.said(), w.hand()], [[], [false, null]]);
});
