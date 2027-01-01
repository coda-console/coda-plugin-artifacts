// 改圈（area-mend.ts）：拿起来、改、完成、取消；什么都没改不多一步；撤销照先后退到改之前；别处也改了的先说一声；先后各摆死一轮。
import assert from 'node:assert/strict';
import test from 'node:test';
import { greyPng } from '../vendor/open-artifacts/packages/image-editor/src/area-png.ts';
import { BufferError } from '../plugin/lib/errors.mjs';
import { at as cellsAt } from './support/image-area-look.mjs';
import { areaPage, areaWorld } from './support/image-area-desk.mjs';
import { frame, until } from './support/image-desk.mjs';
import { picture } from './support/image-fake.mjs';

const hand = ({ desk }) => desk.hand.get();
/** 一张图、一层带圈的调色。`make`：怎么圈的。 */
async function spotted(t, { make = (page) => page.odd() } = {}) {
  const world = await areaWorld(t), { page } = world;
  await make(page);
  page.keep.take('spot');
  await page.calm();
  await page.settled();
  const [id] = page.spots();
  return { ...world, file: world.id, id, was: page.layerOf(id), step: world.layers.steps().undo.id };
}
/** 拿到手上，等它描好。 */
async function opened(page, id) {
  page.mend.open(id);
  await until(() => page.draft.ring(), '圈一直没拿到手上');
  await page.rest();
}
const steps = ({ layers }) => layers.steps().undo?.id ?? null;
const bigger = async (page) => { page.draft.turn(() => page.draft.resize(1)); await page.rest(); };
/** 助手把这一层换成 `how(原来的)`；`null` 是删掉。 */
async function agent({ it, file, again, page }, id, how) {
  const path = `layers/${id}`, data = how(structuredClone(page.layerOf(id)));
  await it.buffer.write(file, [data ? { op: 'set', path, data } : { op: 'delete', path }], { actor: 'agent', session: 's1' });
  await again();
}

test('改大一圈再按完成：一步；画着的、写进文件的、手上的是同一份；羽化、圈着谁原样留着', async (t) => {
  for (const make of [(page) => page.odd(), (page) => page.boxed([200, 150], [420, 330])]) {
    const world = await spotted(t, { make }), { page, whole, id, was, layers } = world;
    await opened(page, id);
    assert.deepEqual([page.mend.now(), hand(page).tool, page.pixels().equals(await whole())], [{ layer: id, photo: false, over: false }, 'area', true]);
    await bigger(page);
    const ring = page.draft.ring();
    await page.settled();
    const seen = page.pixels();
    assert.ok(!seen.equals(await whole()), '画面该照手上的出了');
    assert.equal(steps(world), world.step, '没按完成就写了');
    page.mend.done();
    await page.calm();
    await page.settled();
    const { area } = page.layerOf(id);
    assert.deepEqual([area.type, area.feather, area.about], ['pixels', was.area.feather, was.area.about]);
    assert.deepEqual(await cellsAt(page.masks, area), cellsAt.ring(ring));
    assert.ok(page.pixels().equals(seen) && seen.equals(await whole()), '改的时候看到的、写进文件的不一样');
    assert.deepEqual([page.mend.now(), hand(page)], [null, { picked: { id, p: null }, area: null, ring: null, tool: null }]);
    page.desk.undo();
    await page.calm();
    assert.deepEqual(page.layerOf(id), was, '一下就该撤回原来的圈');
    assert.equal(layers.steps().undo.id, world.step);
  }
});

test('改大一圈又撤回来：格子和原来一样，手上的画面就和按完成以后一个字节不差', async (t) => {
  // 原来是多边形的圈：撤回来的那一份内容一样、不是同一个对象；完成照内容认、不写，画面也得照原来那一圈出。
  // 歪着裁的：照那一圈点画和照格子画差得出来。
  const askew = (ring) => async (page) => {
    await page.desk.act({ do: 'frame', set: { box: { at: [80, 60], size: [700, 450], tilt: 7 } } });
    await page.calm();
    await page.settled();
    await ring(page);
  };
  for (const make of [askew((page) => page.boxed([200, 150], [420, 330])), askew(async (page) => { page.desk.hold({ tool: 'area' }); await page.tap([300, 240]); })]) {
    const world = await spotted(t, { make }), { page, whole, id, was } = world;
    assert.notEqual(was.area.type, 'pixels', '考的是存成一圈点的');
    await opened(page, id);
    await bigger(page);
    page.desk.undo();
    await page.rest();
    await page.settled();
    const seen = page.pixels();
    page.mend.done();
    await page.calm();
    await page.settled();
    assert.deepEqual([page.layerOf(id), steps(world), page.mend.now()], [was, world.step, null]);
    assert.ok(page.pixels().equals(seen), '手上看着的和按完成以后的不一样');
    assert.ok(seen.equals(await whole()), '手上看着的和写进文件的不一样');
  }
});

test('什么都没改就按完成、反了又反回来：一步都不多，蒙版也不交', async (t) => {
  const world = await spotted(t), { page, id, was } = world, sent = page.sending.count;
  await opened(page, id);
  page.mend.done();
  await page.calm();
  await opened(page, id);
  for (let i = 0; i < 2; i += 1) page.draft.turn(page.draft.invert);
  await page.rest();
  page.mend.done();
  await page.calm();
  await opened(page, id);
  await bigger(page);
  page.desk.undo();
  await page.rest();
  page.mend.done();
  await page.calm();
  assert.deepEqual([page.layerOf(id), steps(world), page.sending.count, page.mend.now()], [was, world.step, sent, null]);
});

test('只反了一下：只记反没反，圈的格子一个不动、不用再交', async (t) => {
  const world = await spotted(t), { page, id, was, whole } = world, sent = page.sending.count;
  await opened(page, id);
  page.draft.turn(page.draft.invert);
  await page.rest();
  await page.settled();
  const seen = page.pixels();
  page.mend.done();
  await page.calm();
  await page.settled();
  assert.deepEqual([page.layerOf(id).area, page.sending.count], [{ ...was.area, invert: true }, sent]);
  assert.ok(page.pixels().equals(seen) && seen.equals(await whole()));
});

test('取消：画面、账、手上都回到改之前；中间拨过的颜色各是一步，留着', async (t) => {
  const world = await spotted(t), { page, id, was } = world, before = page.pixels();
  await opened(page, id);
  await bigger(page);
  await page.settled();
  assert.ok(!page.pixels().equals(before));
  page.mend.cancel();
  await page.calm();
  await page.settled();
  assert.ok(page.pixels().equals(before));
  assert.deepEqual([page.layerOf(id), steps(world), hand(page).picked.id, page.mend.now()], [was, world.step, id, null]);
  await opened(page, id);
  await bigger(page);
  await page.desk.act({ do: 'set', layer: id, set: { 'adjust.light': 7 } });
  await page.calm();
  page.mend.cancel();
  await page.calm();
  assert.deepEqual(page.layerOf(id), { ...was, adjust: { ...was.adjust, light: 7 } });
});

test('⌘Z 照先后退：圈的退圈的，颜色的退账上的，退到改之前就停；重做照原路回来', async (t) => {
  const world = await spotted(t), { page, id, was } = world, { desk, draft } = page;
  await opened(page, id);
  await bigger(page);
  const one = draft.ring();
  await desk.act({ do: 'set', layer: id, set: { 'adjust.light': 7 } });
  await bigger(page);
  const two = draft.ring(), light = () => page.layerOf(id).adjust.light;
  const now = () => [draft.ring().size, light(), desk.steps().undo, desk.steps().redo];
  const way = [];
  for (let i = 0; i < 3; i += 1) { desk.undo(); await page.calm(); way.push(now()); }
  const first = way[2][0];
  assert.deepEqual(way, [[one.size, 7, true, true], [one.size, was.adjust.light, true, true], [first, was.adjust.light, false, true]]);
  assert.ok(first < one.size);
  desk.undo();
  await page.calm();
  assert.equal(page.last(), '已经是改之前的样子了');
  assert.deepEqual([now(), page.spots()], [way[2], [id]], '退过头了：那一层是改之前加的');
  for (let i = 0; i < 3; i += 1) desk.redo(); // 不等，连着按
  await page.calm();
  assert.deepEqual(now(), [two.size, 7, true, false]);
  page.mend.done();
  await page.calm();
  assert.deepEqual([page.layerOf(id).adjust.light, page.layerOf(id).area.type], [7, 'pixels']);
});

test('别处也改了同一个圈：先说一句，再按一次才换；又变了再说一句', async (t) => {
  const world = await spotted(t), { page, id } = world;
  await opened(page, id);
  await bigger(page);
  const ring = page.draft.ring();
  const theirs = (n) => agent(world, id, ({ area: { feather, about }, ...one }) => ({ ...one, area: { type: 'polygon', points: [[10, 10], [n, 10], [n, 90]], feather, about } }));
  await theirs(90);
  const there = page.layerOf(id).area;
  page.mend.done();
  await page.calm();
  assert.match(page.last(), /别处也改过这一圈/);
  assert.deepEqual([page.layerOf(id).area, page.draft.ring() === ring], [there, true]);
  await theirs(120);
  page.mend.done();
  await page.calm();
  assert.deepEqual([page.layerOf(id).area.points[1][0], page.mend.now()?.layer], [120, id], '换过一次的，说的是上一份');
  page.mend.done();
  await page.calm();
  assert.deepEqual(await cellsAt(page.masks, page.layerOf(id).area), cellsAt.ring(ring));
  assert.equal(page.mend.now(), null);
});

test('只反了一下、不用交蒙版的：别处也换过圈，一样先说', async (t) => {
  const world = await spotted(t, { make: (page) => page.boxed([200, 150], [420, 330]) }), { page, id } = world;
  await opened(page, id);
  page.draft.turn(page.draft.invert);
  await page.rest();
  await agent(world, id, ({ area, ...one }) => ({ ...one, area: { ...area, points: [[10, 10], [90, 10], [90, 90]] } }));
  const there = page.layerOf(id).area;
  page.mend.done();
  await page.calm();
  assert.match(page.last(), /别处也改过这一圈/);
  assert.deepEqual([page.layerOf(id).area, page.mend.now()?.layer], [there, id], '没说就盖过去了');
});

test('别处只改了颜色、羽化：不算撞上，也不盖回去', async (t) => {
  const world = await spotted(t), { page, id } = world;
  await opened(page, id);
  await bigger(page);
  await agent(world, id, (one) => ({ ...one, adjust: { ...one.adjust, light: -9 }, area: { ...one.area, feather: 33 } }));
  page.mend.done();
  await page.calm();
  const now = page.layerOf(id);
  assert.deepEqual([now.adjust.light, now.area.feather, now.area.type, page.mend.now()], [-9, 33, 'pixels', null]);
});

test('点了别的层算完成；撞上了就不写，说一句', async (t) => {
  const world = await spotted(t), { page, id } = world;
  await opened(page, id);
  await bigger(page);
  const ring = page.draft.ring();
  page.desk.hold({ picked: { id: 'photo', p: null } });
  await page.calm();
  assert.deepEqual(await cellsAt(page.masks, page.layerOf(id).area), cellsAt.ring(ring));
  assert.deepEqual([hand(page).picked.id, page.mend.now()], ['photo', null]);
  await opened(page, id);
  await bigger(page);
  await agent(world, id, (one) => ({ ...one, area: { ...one.area, invert: true } }));
  const there = page.layerOf(id).area;
  page.desk.hold({});
  await page.calm();
  assert.equal(page.last(), '别处也改过这一圈，你改的没存');
  assert.deepEqual([page.layerOf(id).area, page.mend.now()], [there, null]);
});

test('那一层没了、那一圈没了：收掉手上的，说一句', async (t) => {
  for (const [how, said] of [[() => null, /「圈的一块」没有了/], [({ area: _, ...one }) => one, /在别处去掉了/]]) {
    const world = await spotted(t), { page, id } = world;
    await opened(page, id);
    await bigger(page);
    await agent(world, id, how);
    await page.calm();
    assert.match(page.last(), said);
    assert.deepEqual([page.mend.now(), hand(page).tool], [null, null]);
  }
});

test('停用的不给改，说得出为什么', async (t) => {
  const world = await areaWorld(t), { page, layers } = world, { desk } = page;
  const [id] = ['spot-x'];
  await desk.act({ do: 'add', layer: 'text-x', data: { kind: 'text', name: '标题', at: [300, 200], text: { t: '周末', size: 60, weight: 700, color: '#ff2200', align: 'left', line: 1.2 } } });
  await page.calm();
  const { it, id: file, again } = world;
  await it.buffer.write(file, [{ op: 'set', path: `layers/${id}`, data: { kind: 'adjust', name: '两样', by: 'agent', place: { in: null, ord: '8' }, adjust: { type: 'tone', light: 20, contrast: 0, warm: 0, saturation: 0 },
    area: { type: 'polygon', points: [[250, 100], [500, 100], [500, 260]], feather: 5, about: [{ layer: 'photo', was: [1, 0, 0, 1, 0, 0], saw: layers.code.doc.sawOf(layers.docs().get('layers/photo')) }, { layer: 'text-x', was: layers.code.doc.matrixOf(layers.docs().get('layers/text-x')), saw: layers.code.doc.sawOf(layers.docs().get('layers/text-x')) }] } } }], { actor: 'agent', session: 's1' });
  await again();
  await desk.act({ do: 'move', layer: 'text-x', to: [500, 400] });
  await page.calm();
  const why = page.sight.idle(desk.docs(), desk.layer(id));
  assert.ok(why, '该是停用的');
  page.mend.open(id);
  await page.rest();
  assert.deepEqual([page.last(), page.mend.now(), hand(page).tool], [why, null, null]);
});

test('改抠过的照片：先整张显出来，按完成才又抠掉', async (t) => {
  const { page, whole } = await areaWorld(t), plain = page.pixels();
  await page.odd();
  page.keep.take('keep');
  await page.calm();
  await page.settled();
  const cut = page.pixels();
  assert.ok(!cut.equals(plain));
  await opened(page, 'photo');
  await page.settled();
  assert.deepEqual([page.pixels().equals(plain), page.mend.now()], [true, { layer: 'photo', photo: true, over: false }]);
  page.mend.done();
  await page.calm();
  await page.settled();
  assert.ok(page.pixels().equals(cut));
  await opened(page, 'photo');
  await bigger(page);
  page.mend.done();
  await page.calm();
  await page.settled();
  assert.ok(page.pixels().equals(await whole()) && !page.pixels().equals(cut));
});

/* ---- 先后：蒙版还在路上 ---- */

async function held(t) {
  const world = await spotted(t), { page, id } = world;
  await opened(page, id);
  await bigger(page);
  const ring = page.draft.ring();
  page.sending.hold();
  const sent = page.sending.count;
  page.mend.done();
  await page.rest();
  await until(() => page.sending.count > sent, '蒙版一直没编好交上来');
  assert.equal(page.mend.putting(), true);
  return { ...world, ring };
}
const waited = async (page) => { page.sending.open(); await page.landed(); await frame(); await page.calm(); };

test('交着的时候又按完成：只写一步', async (t) => {
  const world = await held(t), { page, id } = world, sent = page.sending.count;
  page.mend.done();
  await waited(page);
  page.desk.undo();
  await page.calm();
  assert.deepEqual([page.layerOf(id), page.sending.count], [world.was, sent]);
});
test('交着的时候按取消：回来了也不写', async (t) => {
  const world = await held(t), { page, id } = world;
  page.mend.cancel();
  await waited(page);
  assert.deepEqual([page.layerOf(id), steps(world)], [world.was, world.step]);
});
test('交着的时候放下、点了别的：照样写，手上的不动', async (t) => {
  const { page, id, ring } = await held(t);
  page.desk.hold({ picked: { id: 'photo', p: null } });
  await waited(page);
  assert.deepEqual(await cellsAt(page.masks, page.layerOf(id).area), cellsAt.ring(ring));
  assert.equal(hand(page).picked.id, 'photo');
});
test('交着的时候圈又动了：先前那一按不算，圈还在手上', async (t) => {
  const world = await held(t), { page, id, ring } = world;
  await bigger(page);
  await waited(page);
  assert.deepEqual([page.layerOf(id), page.mend.now()?.layer, page.draft.ring() !== ring], [world.was, id, true]);
});
test('交着的时候换了照片、那层被删了：不写、收干净', async (t) => {
  const one = await held(t);
  await one.it.put('a.png', picture(500, 300, { seed: 9 }));
  await until(() => one.page.desk.paper().w === 500, '照片一直没换', async () => { await one.it.ask('files/open', { session: 's1', path: 'a.png', format: 'image' }); await one.again(); });
  await waited(one.page);
  assert.deepEqual([one.page.mend.now(), one.page.spots(), one.layers.steps().undo], [null, [], null]);
  const two = await held(t);
  await agent(two, two.id, () => null);
  await waited(two.page);
  assert.deepEqual([two.page.mend.now(), two.page.spots()], [null, []]);
});
test('没交上去：说得出，还在手上，再按一次就成；这时已经放下的，说没存上', async (t) => {
  const one = await held(t);
  one.page.sending.open(Object.assign(new Error('x'), { code: 'unavailable' }));
  await one.page.calm();
  assert.equal(one.page.last(), '没连上，改的圈没存上，再按一次试试');
  assert.equal(one.page.mend.now()?.layer, one.id);
  one.page.mend.done();
  await one.page.calm();
  assert.deepEqual(await cellsAt(one.page.masks, one.page.layerOf(one.id).area), cellsAt.ring(one.ring));
  const two = await held(t);
  two.page.desk.hold({});
  two.page.sending.open(Object.assign(new Error('x'), { code: 'unavailable' }));
  await two.page.calm();
  assert.deepEqual([two.page.last(), two.page.mend.now(), two.page.layerOf(two.id)], ['没连上，改的圈没存上', null, two.was]);
});
test('蒙版还没取到就又点了别的：取到了也不抢', async (t) => {
  const { page, id } = await spotted(t);
  page.mend.open(id);
  page.desk.hold({ picked: { id: 'photo', p: null } });
  await page.calm();
  assert.deepEqual([page.mend.now(), hand(page).tool], [null, null]);
});

test('改到一半关页：没改过形状的当场写完，要交蒙版的说得出少了哪样', async (t) => {
  const one = await spotted(t);
  await opened(one.page, one.id);
  one.page.draft.turn(one.page.draft.invert);
  await one.page.rest();
  one.page.desk.finish();
  await one.page.calm();
  assert.equal(one.page.layerOf(one.id).area.invert, true);
  const two = await spotted(t);
  await opened(two.page, two.id);
  await bigger(two.page);
  two.page.sending.hold();
  two.page.desk.finish();
  assert.deepEqual(two.page.unsent().coming, ['圈的一块']);
  two.page.sending.open();
});
test('拨着羽化就按完成：拨的那一下和圈各是一步，存的是拨到的数', async (t) => {
  const { page, id, was } = await spotted(t);
  await opened(page, id);
  await bigger(page);
  page.desk.attempt(id, { 'area.feather': 27 }, false);
  page.mend.done();
  await page.calm();
  assert.deepEqual([page.layerOf(id).area.feather, page.layerOf(id).area.type], [27, 'pixels']);
  page.desk.undo();
  await page.calm();
  assert.deepEqual(page.layerOf(id).area, { ...was.area, feather: 27 });
  page.desk.undo();
  await page.calm();
  assert.deepEqual(page.layerOf(id), was);
});

/* ---- 跟着字走的 ---- */

test('蒙版一格是两个点的（助手圈的可以）：照它自己的格子改，存回去还是两个点', async (t) => {
  const world = await spotted(t), { page, id, layers } = world, w = 40, h = 30, data = new Uint8Array(w * h);
  for (let y = 5; y < 25; y += 1) data.fill(255, y * w + 5, y * w + 35);
  const { key } = await layers.upload(new Blob([await greyPng({ at: [0, 0], w, h, data }, [0, 0, w, h])]), { as: 'mask' });
  await agent(world, id, ({ area, ...one }) => ({ ...one, area: { ...area, px: key, box: [200, 100, w * 2, h * 2], of: [w, h] } }));
  await opened(page, id);
  assert.equal(page.draft.ring().cell, 2);
  assert.deepEqual(cellsAt.ring(page.draft.ring()), await cellsAt(page.masks, page.layerOf(id).area));
  await bigger(page);
  const ring = page.draft.ring();
  page.mend.done();
  await page.calm();
  const { area } = page.layerOf(id);
  assert.notEqual(area.px, key);
  assert.deepEqual([area.box[2] / area.of[0], await cellsAt(page.masks, area)], [2, cellsAt.ring(ring)]);
});

test('断了好一阵才连上：蒙版一直接着取，画面最后是对的；断着时改圈说得出，连上再按一次就拿到', async (t) => {
  for (const what of ['spot', 'keep']) {
    const world = await areaWorld(t), before = world.page;
    await before.odd();
    before.keep.take(what);
    await before.calm();
    const id = what === 'keep' ? 'photo' : before.spots()[0];
    const page = areaPage(world.layers, { offline: true, waits: { retry: [1], person: 20 } });
    t.after(page.stop);
    await until(() => page.missed() >= 8, '没再取了');
    assert.equal(page.masks.coming(page.desk.docs()), true, '一时取不到的，算还在路上');
    for (let i = 0; i < 2; i += 1) {
      page.desk.say('');
      page.mend.open(id);
      await until(() => page.last() === '这一圈没取到，再试一次', '按了没有回音');
      assert.deepEqual([page.mend.now(), page.draft.ring() === null], [null, true]);
    }
    page.offline(false);
    await page.settled();
    assert.ok(page.pixels().equals(await world.whole()), '连上以后画面不对');
    page.mend.open(id);
    await until(() => page.draft.ring(), '连上了还是拿不到');
    assert.deepEqual(cellsAt.ring(page.draft.ring()), await cellsAt(page.masks, page.layerOf(id).area));
  }
});

test('圈着字的那一层，字挪过再改圈：手上的线压在看得见的那一块上，改完还跟着字', async (t) => {
  const { page, whole, layers, it, id: file, again } = await areaWorld(t), { desk } = page, { doc } = layers.code;
  await desk.act({ do: 'add', layer: 'text-x', data: { kind: 'text', name: '标题', at: [300, 200], text: { t: '周末领养', size: 60, weight: 700, color: '#ff2200', align: 'left', line: 1.2 } } });
  await page.calm();
  const words = () => layers.docs().get('layers/text-x');
  await it.buffer.write(file, [{ op: 'set', path: 'layers/spot-x', data: { kind: 'adjust', name: '跟着字', by: 'agent', place: { in: null, ord: '8' }, adjust: { type: 'tone', light: 60, contrast: 0, warm: 0, saturation: 0 },
    area: { type: 'polygon', points: [[300, 150], [420, 150], [420, 210], [300, 210]], feather: 2, about: [{ layer: 'text-x', was: doc.matrixOf(words()), saw: doc.sawOf(words()) }] } } }], { actor: 'agent', session: 's1' });
  await again();
  await desk.act({ do: 'move', layer: 'text-x', to: [500, 420] }); // 挪了 200、220
  await page.calm();
  await page.settled();
  const before = page.pixels(), was = page.layerOf('spot-x');
  await opened(page, 'spot-x');
  await page.settled();
  assert.ok(page.pixels().equals(before), '刚拿起来，画面不该变');
  const { at: [x, y], w, h } = page.draft.ring().mask, here = page.draft.ground();
  assert.deepEqual([here.toPlane([x, y]), here.toPlane([x + w, y + h])], [[500, 370], [620, 430]], '手上的线没跟着字');
  await page.drag([[620, 400], [640, 400], [700, 400]]); // 往右拉出去一块
  const ring = page.draft.ring();
  assert.ok(ring.size > 120 * 60);
  await page.settled();
  const seen = page.pixels();
  page.mend.done();
  await page.calm();
  await page.settled();
  const { area } = page.layerOf('spot-x');
  assert.deepEqual([area.type, area.about, area.feather], ['pixels', was.area.about, 2]);
  assert.ok(page.pixels().equals(seen) && seen.equals(await whole()));
  assert.ok(!seen.equals(before));
  // 再挪字，圈照样跟着。
  await desk.act({ do: 'move', layer: 'text-x', to: [400, 300] });
  await page.calm();
  await page.settled();
  assert.ok(page.pixels().equals(await whole()));
  const line = page.rims.layer(desk.docs(), desk.layer('spot-x')).flat();
  assert.ok(Math.abs(Math.min(...line.map(([u]) => u)) - 400) < 2 && Math.abs(Math.min(...line.map(([, v]) => v)) - 250) < 2);
});

/** 下一步写入模块不收：图快占满上限、圈又拖大了的那种。蒙版照常传得上去。 */
const full = ({ it }) => it.fake.once('act', new BufferError('too_large', '这张图太大了'), (body) => body.set?.area || 'area.invert' in (body.set ?? {}));
const smaller = async (page) => { page.draft.turn(() => page.draft.resize(-1)); await page.rest(); };

test('蒙版传上去了、写入不收：圈还在手上，一格不差；拖小了再按完成就存上', async (t) => {
  const reshaped = async (page) => { await bigger(page); await bigger(page); };
  const flipped = async (page) => { page.draft.turn(page.draft.invert); await page.rest(); };
  for (const [change, sent] of [[reshaped, 1], [flipped, 0]]) {
    const world = await spotted(t), { page, id, was, whole } = world, before = page.sending.count;
    await opened(page, id);
    await change(page);
    const ring = page.draft.ring();
    await page.settled();
    const seen = page.pixels();
    full(world);
    page.mend.done();
    if (!sent) assert.equal(page.mend.now(), null, '不用交蒙版的，完成当场放下');
    await page.calm();
    await page.settled();
    assert.equal(page.sending.count - before, sent);
    assert.equal(page.last(), '这张图太大了');
    assert.deepEqual([page.layerOf(id), steps(world)], [was, world.step], '账上该还是原来的圈');
    assert.deepEqual([page.mend.now()?.layer, hand(page).tool, hand(page).picked?.id], [id, 'area', id], '圈该回到手上');
    assert.ok(page.draft.ring() === ring, '手上该是原来那一份');
    assert.ok(page.pixels().equals(seen), '画面该照手上这一圈出');
    if (!sent) await flipped(page);
    else await smaller(page);
    const now = page.draft.ring();
    page.mend.done();
    await page.calm();
    await page.settled();
    if (!sent) assert.deepEqual([page.layerOf(id), steps(world)], [was, world.step]);
    else {
      assert.deepEqual(await cellsAt(page.masks, page.layerOf(id).area), cellsAt.ring(now));
      assert.ok(page.pixels().equals(await whole()));
    }
    assert.deepEqual([page.mend.now(), hand(page).tool], [null, null]);
  }
});

test('放回来的圈一步步照样退得了，改着的时候拨过的颜色、按完成时还没落的羽化也在里面', async (t) => {
  const world = await spotted(t), { page, id, was } = world;
  await opened(page, id);
  await bigger(page);
  const once = page.draft.ring();
  await page.desk.act({ do: 'set', layer: id, set: { 'adjust.light': 7 } });
  await page.calm();
  await bigger(page);
  const twice = page.draft.ring();
  page.desk.attempt(id, { 'area.feather': 30 }, false); // 拨着羽化就按完成
  // 只拒圈那一步：羽化那一步照收。
  world.it.fake.once('act', new BufferError('too_large', '这张图太大了'), (body) => Boolean(body.set?.area));
  page.mend.done();
  await page.calm();
  assert.equal(page.mend.now()?.layer, id);
  assert.ok(page.draft.ring() === twice);
  assert.equal(page.layerOf(id).area.feather, 30);
  page.desk.undo();
  await page.calm();
  assert.deepEqual([page.layerOf(id).area.feather, page.draft.ring() === twice], [was.area.feather, true], '最后做的是羽化，先退它');
  page.desk.undo();
  await page.calm();
  assert.deepEqual([page.layerOf(id).adjust.light, page.draft.ring() !== twice], [7, true], '再退的是圈的一步');
  page.desk.undo();
  await page.calm();
  assert.deepEqual(page.layerOf(id), was, '再退的是颜色');
  page.desk.undo();
  await page.calm();
  assert.equal(steps(world), world.step);
});

test('不收的话回来以前，人已经去做别的了：不抢回来', async (t) => {
  for (const [what, go] of [
    ['选了别的层', (page) => page.desk.hold({ picked: { id: 'photo', p: null } })],
    ['什么都不选了', (page) => page.desk.hold({})],
    ['拿起别的工具', (page) => page.desk.hold({ tool: 'text' })],
    ['看旧版本去了', (page) => page.desk.see(page.desk.docs())],
    ['不能改了', (page) => page.lock()],
    ['又做了别的一步', (page, id) => void page.desk.act({ do: 'set', layer: id, set: { 'adjust.light': 3 } })],
    ['又拿起来改、取消了', async (page, id) => { await opened(page, id); page.mend.cancel(); }],
    ['换了照片', async (page, _, world) => {
      await world.it.put('a.png', picture(500, 300, { seed: 9 }));
      await until(() => page.desk.paper().w === 500, '照片一直没换', async () => { await world.it.ask('files/open', { session: 's1', path: 'a.png', format: 'image' }); await world.again(); });
    }],
  ]) {
    const world = await spotted(t), { page, id } = world;
    await opened(page, id);
    await bigger(page);
    page.unanswered();
    full(world);
    page.mend.done();
    await page.rest();
    await until(() => !page.mend.putting(), '蒙版一直没交完');
    await until(() => world.it.fake.asked.filter(({ action }) => action === 'act').length >= 2, '写入一直没交出去');
    await go(page, id, world);
    const held = hand(page);
    assert.equal(page.mend.now(), null, '完成不等回执');
    page.answered();
    await page.calm();
    assert.deepEqual([page.mend.now(), hand(page).tool, hand(page).picked?.id, Boolean(page.draft.ring())], [null, held.tool, held.picked?.id, false], what);
    assert.ok(page.said.includes('这张图太大了'), what);
  }
});
