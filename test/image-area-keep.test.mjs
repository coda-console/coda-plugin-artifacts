// 圈好以后接着做的、和存进文件的（area-store.ts、area-keep.ts、rims.ts）：画面、线和存下的是同一份；撤了圈回到手上；交蒙版的先后各摆死一轮。
import assert from 'node:assert/strict';
import test from 'node:test';
import { BufferError } from '../plugin/lib/errors.mjs';
import { greyPng } from '../vendor/open-artifacts/packages/image-editor/src/area-png.ts';
import { at as cellsAt } from './support/image-area-look.mjs';
import { areaPage, areaWorld } from './support/image-area-desk.mjs';
import { frame, until } from './support/image-desk.mjs';
import { picture } from './support/image-fake.mjs';

const lines = (all) => all.map((line) => line.map(([x, y]) => [x, y]));
/** 手上的；圈只说有没有：拿整张蒙版去比，不相等时算差别要占上百 GB。 */
const byHand = ({ desk }) => { const { ring, ...rest } = desk.hand.get(); return { ...rest, ring: ring !== null }; };

test('只调这一块：没改过形状的框存一圈点，改过的存蒙版；画着的 ＝ 写进文件的', async (t) => {
  const { page, whole, layers } = await areaWorld(t);
  await page.boxed([200, 150], [420, 330]);
  page.keep.take('spot');
  await page.calm();
  const [one] = page.spots();
  assert.deepEqual(page.layerOf(one).area.points, [[200, 150], [420, 150], [420, 330], [200, 330]]);
  assert.equal(page.sending.count, 0, '一圈点不用交蒙版');
  assert.deepEqual(byHand(page), { picked: { id: one, p: null }, area: null, ring: false, tool: null });

  await page.odd([500, 100], [640, 220]);
  const ring = page.draft.ring();
  assert.equal(ring.area, null);
  page.keep.take('spot');
  await page.calm();
  const two = page.spots().at(-1), { area } = page.layerOf(two);
  assert.deepEqual([area.type, area.of, page.sending.count], ['pixels', [area.box[2] / ring.cell, area.box[3] / ring.cell], 1]);
  assert.deepEqual(await cellsAt(page.masks, area), cellsAt.ring(ring), '存下的和手上的差了格子');
  await page.settled();
  assert.ok(page.pixels().equals(await whole()), '画着的和写进文件的不一样');

  // 关掉再打开：线是同一条。
  const again = areaPage(layers);
  t.after(again.stop);
  await again.settled();
  let kept = null;
  await until(() => (kept = again.rims.layer(again.desk.docs(), again.desk.layer(two))), '存着的那一圈一直没描出线');
  const here = page.rims.layer(page.desk.docs(), page.desk.layer(two));
  assert.ok(kept.length > 0);
  assert.deepEqual(lines(kept), lines(here));
  assert.deepEqual(again.pixels(), page.pixels());
});

test('反过来的照外面算：画面、存下的都是，点存的、蒙版存的都行', async (t) => {
  const { page, whole } = await areaWorld(t);
  for (const make of [() => page.boxed([200, 150], [420, 330]), () => page.odd()]) {
    await make();
    page.draft.turn(page.draft.invert);
    page.keep.take('spot');
    await page.calm();
    await page.settled();
    const { area } = page.layerOf(page.spots().at(-1));
    assert.equal(area.invert, true);
    assert.ok(page.pixels().equals(await whole()));
  }
  assert.equal(page.spots().length, 2);
});

test('抠出来是照片带上这一圈，羽化 1；撤、重做、回到整张都对，JPG 说得出外面是白的', async (t) => {
  for (const [kind, flat] of [[undefined, false], ['jpeg', true]]) {
    const { page, whole, layers } = await areaWorld(t, picture(600, 400, { seed: 5, kind }));
    const plain = page.pixels();
    await page.odd([100, 80], [260, 200]);
    page.keep.take('keep');
    await page.calm();
    await page.settled();
    const { area } = page.layerOf('photo'), cut = page.pixels();
    assert.deepEqual([area.type, area.feather, page.keep.flat(), byHand(page).picked?.id], ['pixels', 1, flat, 'photo']);
    assert.ok(cut.equals(await whole()) && !cut.equals(plain));
    page.desk.undo();
    await page.calm();
    await page.settled();
    assert.deepEqual([page.layerOf('photo').area, page.keep.flat(), byHand(page).tool], [undefined, false, 'area']);
    assert.ok(page.pixels().equals(plain));
    page.desk.redo();
    await page.calm();
    await page.settled();
    assert.deepEqual([page.layerOf('photo').area, byHand(page).tool], [area, null]);
    assert.ok(page.pixels().equals(cut));
    page.keep.whole();
    await page.calm();
    await page.settled();
    assert.ok(page.pixels().equals(plain));
    assert.equal(page.layerOf('photo').area, undefined);
    assert.equal(layers.steps().undo !== null, true);
  }
});

test('「JPG 的外面是白的」照图现在的样子给：重开还在，撤了没了、重做又有，回到整张没了', async (t) => {
  for (const [kind, flat] of [[undefined, false], ['jpeg', true]]) {
    const { page, layers, again: fetched } = await areaWorld(t, picture(600, 400, { seed: 5, kind }));
    assert.equal(page.keep.flat(), false);
    await page.odd([100, 80], [260, 200]);
    page.keep.take('keep');
    await page.calm();
    assert.equal(page.keep.flat(), flat);

    const reopened = areaPage(layers);
    t.after(reopened.stop);
    const settle = async () => { await reopened.calm(fetched); await reopened.settled(); };
    await settle();
    assert.equal(reopened.keep.flat(), flat, '重开');
    reopened.desk.see(new Map(layers.docs()));
    assert.equal(reopened.keep.flat(), false, '看旧版本');
    reopened.desk.see(null);
    reopened.mend.open('photo');
    await until(() => reopened.mend.now() !== null, '改圈没开始');
    assert.equal(reopened.keep.flat(), false, '改着圈');
    reopened.mend.cancel();
    assert.equal(reopened.keep.flat(), flat, '取消改圈');

    for (const [way, want] of [['undo', false], ['redo', flat], ['undo', false], ['redo', flat]]) {
      reopened.desk[way]();
      await settle();
      assert.equal(reopened.keep.flat(), want, way);
    }
    reopened.keep.whole();
    await settle();
    assert.equal(reopened.keep.flat(), false, '回到整张');
  }
});

test('做了又撤：圈回到手上，一步步还退得了；重做收走，动过的就不收', async (t) => {
  const { page, layers } = await areaWorld(t);
  const { desk, draft } = page;
  await page.odd();
  const ring = draft.ring();
  page.keep.take('spot');
  await page.calm();
  desk.undo();
  await page.calm();
  assert.ok(draft.ring() === ring);
  assert.deepEqual([page.spots(), desk.steps()], [[], { undo: true, redo: true }]);
  desk.redo();
  await page.calm();
  assert.deepEqual([page.spots().length, byHand(page).picked?.id, byHand(page).ring], [1, page.spots()[0], false]);
  desk.undo();
  await page.calm();
  desk.undo(); // 这一下退的是圈的
  await page.calm();
  assert.ok(draft.ring().area, '该退回到那个框');
  assert.deepEqual([page.spots(), desk.steps()], [[], { undo: true, redo: true }]);
  desk.redo();
  await page.calm();
  assert.deepEqual([draft.ring().area, page.spots()], [null, []], '重做的是圈的那一步');
  // 圈动过：重做不收走手上的。
  draft.turn(() => draft.resize(1));
  await page.calm();
  const moved = draft.ring();
  assert.equal(desk.steps().redo, false);
  desk.redo();
  await page.calm();
  assert.ok(draft.ring() === moved);
  assert.equal(layers.steps().redo !== null, true);
});

test('按了重做、还没回音就动了圈：那一步照做，手上的圈不收走', async (t) => {
  const { page } = await areaWorld(t), { desk, draft } = page;
  await page.boxed([200, 150], [420, 330]);
  page.keep.take('spot');
  await page.calm();
  desk.undo();
  await page.calm();
  assert.ok(draft.untouched());
  desk.redo();
  draft.turn(() => draft.resize(1));
  await page.calm();
  assert.deepEqual([page.spots().length, byHand(page).tool, draft.ring()?.area[0]], [1, 'area', [193, 143]]);
});

test('开着裁剪那一屏往回撤：那一步撤掉，圈不放回来；关了裁剪再撤别的圈照样回来', async (t) => {
  const { page } = await areaWorld(t), { desk, draft } = page;
  await page.odd();
  const ring = draft.ring();
  page.keep.take('spot');
  await page.calm();
  await page.odd([500, 100], [640, 220]);
  page.keep.take('spot');
  await page.calm();
  page.crop(true);
  desk.undo();
  await page.calm();
  assert.deepEqual([page.spots().length, byHand(page).tool, draft.ring() === null], [1, null, true]);
  page.crop(false);
  desk.undo();
  await page.calm();
  assert.deepEqual([page.spots().length, byHand(page).tool, draft.ring() === ring], [0, 'area', true]);
});

test('照的是编号不是第几步：中间又做过别的，撤到那一步才回来', async (t) => {
  const { page } = await areaWorld(t);
  const { desk, draft } = page;
  await page.odd();
  const ring = draft.ring();
  page.keep.take('spot');
  await page.calm();
  await desk.act({ do: 'set', layer: page.spots()[0], set: { 'adjust.light': 5 } });
  desk.hold({});
  await page.calm();
  desk.undo();
  await page.calm();
  assert.equal(byHand(page).tool, null, '退的是颜色，圈不该回来');
  // 又做两件，都退掉。
  await desk.act({ do: 'set', layer: page.spots()[0], set: { opacity: 0.5 } });
  await desk.act({ do: 'set', layer: page.spots()[0], set: { opacity: 0.7 } });
  for (let i = 0; i < 2; i += 1) desk.undo();
  await page.calm();
  assert.equal(byHand(page).tool, null);
  desk.undo();
  await page.calm();
  assert.ok(draft.ring() === ring);
});

test('人在做别的：撤掉那一步，圈不抢手上的；连按两下 ⌘Z，第二下退的是圈里的', async (t) => {
  const { page } = await areaWorld(t);
  const { desk, draft } = page;
  await page.odd();
  page.keep.take('spot');
  await page.calm();
  desk.hold({ tool: 'text' });
  desk.undo();
  await page.calm();
  assert.deepEqual([page.spots(), byHand(page).tool], [[], 'text']);
  desk.hold({});
  desk.redo();
  await page.calm();
  desk.undo();
  desk.undo();
  await page.calm();
  assert.ok(draft.ring()?.area, '第二下该退圈里的一步');
});

test('拿手上这一圈说一句：说的是真的那一圈，圈还在', async (t) => {
  const { page } = await areaWorld(t);
  await page.odd();
  page.draft.turn(page.draft.invert);
  await page.rest();
  const ring = page.draft.ring();
  page.keep.take('say');
  await page.calm();
  const [area] = page.log;
  assert.deepEqual([area.type, area.invert, byHand(page).area], ['pixels', true, area]);
  assert.deepEqual(await cellsAt(page.masks, area), cellsAt.ring(ring));
  assert.equal(page.spots().length, 0);
});

/* ---- 先后：蒙版还在路上 ---- */

/** 按下去，蒙版扣在路上。 */
async function held(t, what = 'spot', more) {
  const world = await areaWorld(t, undefined, more), { page } = world;
  await page.odd();
  page.sending.hold();
  const sent = page.sending.count;
  page.keep.take(what);
  await page.rest();
  await until(() => page.sending.count > sent, '蒙版一直没编好交上来');
  assert.equal(page.keep.putting(), true);
  return { ...world, ring: page.draft.ring() };
}

test('还没交完就点第二下：只有一层；换成另一颗，算后按的那一颗', async (t) => {
  const { page } = await held(t);
  page.keep.take('spot');
  page.keep.take('spot');
  await page.rest();
  page.sending.open();
  await page.calm();
  assert.deepEqual([page.spots().length, page.sending.count], [1, 1]);

  await page.odd([500, 100], [600, 200]);
  page.sending.hold();
  page.keep.take('spot');
  page.keep.take('keep');
  await page.rest();
  page.sending.open();
  await page.calm();
  assert.deepEqual([page.spots().length, page.layerOf('photo').area?.type], [1, 'pixels']);
});

for (const [name, change, check] of [
  ['撤销', ({ page }) => page.desk.undo(), ({ page, ring }) => assert.ok(page.draft.ring() === ring, '第一下收回的是这一按，圈不动')],
  ['圈又动了', ({ page }) => page.draft.turn(() => page.draft.resize(1)), ({ page, ring }) => assert.notEqual(page.draft.ring(), ring)],
  ['放下了', ({ page }) => page.desk.hold({}), ({ page }) => assert.equal(byHand(page).tool, null)],
  ['换了照片', async ({ it, again, page }) => { await it.put('a.png', picture(500, 300, { seed: 9 })); await it.fake.reload?.(); await until(() => page.desk.paper().w === 500, '照片一直没换', async () => { await it.ask('files/open', { session: 's1', path: 'a.png', format: 'image' }); await again(); }); }, ({ page }) => assert.equal(byHand(page).tool, null)],
  ['去看旧版本', ({ page, layers }) => page.desk.see(layers.docs()), ({ page }) => assert.equal(byHand(page).tool, null)],
]) {
  test(`还没交完就${name}：那一按不算，来了也不做`, async (t) => {
    const world = await held(t), { page } = world;
    await change(world);
    await page.rest();
    assert.equal(page.keep.putting(), false);
    page.sending.open();
    await page.landed();
    await frame();
    page.desk.see(null);
    await page.calm();
    assert.deepEqual([page.spots(), page.layerOf('photo').area], [[], undefined]);
    check(world);
  });
}

test('换了照片，记着的圈都不要了：撤回去也不放回手上', async (t) => {
  const { page, it, again } = await areaWorld(t);
  await page.odd();
  page.keep.take('spot');
  await page.calm();
  page.desk.hold({});
  await it.put('a.png', picture(500, 300, { seed: 9 }));
  await until(() => page.desk.paper().w === 500, '照片一直没换', async () => { await it.ask('files/open', { session: 's1', path: 'a.png', format: 'image' }); await again(); });
  page.desk.undo();
  await page.calm();
  assert.equal(byHand(page).tool, null);
});

test('还没交完就关页：下次说得出是哪样没赶上，回来了也不做', async (t) => {
  const { page } = await held(t);
  page.desk.finish();
  assert.deepEqual(page.unsent().coming, ['圈的一块']);
  page.stop();
  page.sending.open();
  await page.landed();
  await frame();
  assert.deepEqual(page.spots(), []);
});

test('没交上去：说得出，圈还在手上，再按一次就成', async (t) => {
  for (const [error, said] of [[Object.assign(new Error('x'), { code: 'unavailable' }), /^没连上，圈没存上，再按一次试试$/], [new Error('满了'), /^圈没存上，再按一次试试：满了$/]]) {
    const { page, ring } = await held(t);
    page.sending.open(error);
    await page.calm();
    assert.match(page.last(), said);
    assert.deepEqual([page.draft.ring() === ring, page.spots(), page.keep.putting()], [true, [], false]);
    page.keep.take('spot');
    await page.calm();
    assert.deepEqual([page.spots().length, page.sending.count], [1, 2]);
  }
});

test('模块不收那一步：圈回到手上；这时人在做别的就不抢', async (t) => {
  for (const busy of [false, true]) {
    const { page } = await areaWorld(t);
    await page.odd();
    const ring = page.draft.ring();
    page.refuse('add');
    page.keep.take('spot');
    await until(() => !page.keep.putting(), '圈一直没交完');
    if (busy) page.desk.hold({ tool: 'straighten' });
    await page.calm();
    assert.deepEqual([page.spots(), byHand(page).tool, page.draft.ring() === (busy ? null : ring)], [[], busy ? 'straighten' : 'area', true]);
  }
});

test('后台线程编得晚：中间又圈了一块，两块各是各的', async (t) => {
  const { page } = await areaWorld(t);
  await page.odd();
  page.packing.hold();
  page.keep.take('spot');
  await page.rest();
  const first = page.draft.ring();
  await page.odd([500, 100], [640, 220]); // 放下又圈
  assert.notEqual(page.draft.ring(), first);
  page.packing.open();
  await until(() => page.unsent().coming.length === 0, '头一块一直没交完');
  assert.deepEqual(page.spots(), []);
  const ring = page.draft.ring();
  page.keep.take('spot');
  await page.calm();
  assert.equal(page.spots().length, 1);
  assert.deepEqual(await cellsAt(page.masks, page.layerOf(page.spots()[0]).area), cellsAt.ring(ring));
});

test('记得多了丢最老的，最后一圈总留着', async (t) => {
  const { page } = await areaWorld(t, undefined, { budget: 1 });
  for (const [from, to] of [[[100, 100], [200, 200]], [[400, 300], [500, 400]]]) {
    await page.odd(from, to);
    page.keep.take('spot');
    await page.calm();
  }
  page.desk.undo();
  await page.calm();
  assert.equal(byHand(page).tool, 'area');
  page.desk.hold({});
  page.desk.undo();
  await page.calm();
  assert.equal(byHand(page).tool, null, '第一圈早丢了');
  assert.deepEqual(page.spots(), []);
});

/** 模块真的不收：图快占满上限。回执扣着，人先做点别的。 */
async function declined(t, what, go = () => {}) {
  const { it, page, again } = await areaWorld(t);
  await page.odd();
  const ring = page.draft.ring();
  page.unanswered();
  it.fake.once('act', new BufferError('too_large', '这张图太大了'));
  if (what === 'area') {
    // 从「请助手做」圈的那种：手上只有描着的一圈，没拿着「圈一块」。
    const area = await page.store.save(ring);
    page.desk.hold({ area });
    page.keep.use('spot', area);
  } else page.keep.take(what);
  await until(() => !page.keep.putting(), '蒙版一直没交完');
  await until(() => it.fake.asked.some(({ action }) => action === 'act'), '写入一直没交出去');
  await go(page, { it, again });
  const left = byHand(page);
  page.answered();
  await page.calm();
  assert.equal(page.spots().length, 0);
  assert.ok(page.said.includes('这张图太大了'));
  return { page, ring, left };
}

test('蒙版传上去了、那一步不收：只调这一块、抠出来，圈都回到手上', async (t) => {
  for (const what of ['spot', 'keep']) {
    const { page, ring } = await declined(t, what);
    assert.deepEqual([byHand(page).tool, page.draft.ring() === ring], ['area', true], what);
    page.draft.turn(() => page.draft.resize(-1));
    await page.calm();
    page.keep.take(what);
    await page.calm();
    assert.equal(what === 'spot' ? page.spots().length : Number(Boolean(page.layerOf('photo').area)), 1, what);
  }
  const { page, left } = await declined(t, 'area');
  assert.deepEqual([left.area, byHand(page).area?.type], [null, 'pixels'], '描着的那一圈也留着');
});

/** 照片在外面换了一张，页面也听到了。 */
async function swapped(page, { it, again }) {
  await it.put('a.png', picture(500, 300, { seed: 9 }));
  await until(() => page.desk.paper().w === 500, '照片一直没换', async () => { await it.ask('files/open', { session: 's1', path: 'a.png', format: 'image' }); await again(); });
}
test('不收的话回来以前又拿起了「圈一块」、还空着：刚按的那一圈回到手上；描着的那种不顶掉手上的工具', async (t) => {
  const take = (page) => page.desk.hold({ tool: 'area' });
  for (const what of ['spot', 'keep']) {
    const { page, ring } = await declined(t, what, take);
    assert.ok(page.draft.ring() === ring, what);
  }
  const { page } = await declined(t, 'area', take);
  assert.deepEqual([byHand(page).tool, Boolean(byHand(page).area), Boolean(page.draft.ring())], ['area', false, false]);
});

test('不收的话回来以前，又从「请助手做」圈了一块：手上还是后来这一块，不换回头一块', async (t) => {
  const later = { type: 'polygon', points: [[20, 20], [90, 20], [90, 80]] };
  for (const what of ['spot', 'keep', 'area']) {
    const { page } = await declined(t, what, (page) => page.desk.hold({ area: later }));
    const { tool, area } = byHand(page);
    assert.deepEqual([tool, area === later, Boolean(page.draft.ring())], [null, true, false], what);
  }
});

test('不收的话回来以前，人已经去做别的：圈不抢手上的', async (t) => {
  for (const what of ['spot', 'keep', 'area']) {
    for (const [name, go] of [
      ['选了别的层', (page) => page.desk.hold({ picked: { id: 'other', p: null } })],
      ['拿起别的工具', (page) => page.desk.hold({ tool: 'text' })],
      ['看旧版本去了', (page) => page.desk.see(page.desk.docs())],
      ['开了裁剪', (page) => page.crop(true)],
      ['不能改了', (page) => page.lock()],
      ['换了照片', swapped],
    ]) {
      // 抠出来选中的就是照片，「别的层」得是另一层。
      const { page, left } = await declined(t, what, go);
      const now = byHand(page);
      assert.deepEqual([now.tool, Boolean(now.area), Boolean(page.draft.ring())], [left.tool, false, false], `${what}：${name}`);
    }
  }
});

/** 认出来的一张：照片上一块斜的椭圆，边是软的，只能存成蒙版。 */
const oval = { at: [0, 0], w: 220, h: 180, data: Uint8Array.from({ length: 220 * 180 }, (_, i) => Math.round(255 * Math.min(1, Math.max(0, 40 * (1 - Math.hypot(((i % 220) - 110 + (Math.floor(i / 220) - 90) / 3) / 80, (Math.floor(i / 220) - 90) / 70)))))) };
const pick = async () => ({ sheets: [{ box: [200, 150, 220, 180], of: [220, 180], png: () => greyPng(oval, [0, 0, 220, 180]) }] });

test('点选圈出来的一圈，写入被拒：回到手上，和刚才的一格不差；再按一次存上的就是它', async (t) => {
  for (const what of ['spot', 'keep']) {
    const { it, page } = await areaWorld(t, undefined, { pick });
    page.desk.hold({ tool: 'area' });
    await page.tap([310, 240]);
    await until(() => page.draft.ring(), '点选一直没圈上');
    await page.rest();
    const ring = page.draft.ring(), cells = cellsAt.ring(ring);
    assert.equal(ring.area, null, '认出来的一圈不是一圈点');
    it.fake.once('act', new BufferError('too_large', '这张图太大了'));
    page.keep.take(what);
    await page.calm();
    assert.ok(page.said.includes('这张图太大了'), what);
    assert.deepEqual([page.spots().length, Boolean(page.layerOf('photo').area), byHand(page).tool, Boolean(page.draft.ring())], [0, false, 'area', true], what);
    assert.equal(cellsAt.ring(page.draft.ring()), cells, what);
    page.keep.take(what);
    await page.calm();
    const { area } = page.layerOf(what === 'spot' ? page.spots()[0] : 'photo');
    assert.equal(await cellsAt(page.masks, area), cells, what);
  }
});
