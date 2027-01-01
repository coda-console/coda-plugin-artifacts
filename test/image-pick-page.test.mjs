// 点一下圈上（image-editor/src/pick.ts、pick-ask.ts 和接着它们的草稿、手、底边）：先后各摆死一轮，后台是假的。
import assert from 'node:assert/strict';
import test from 'node:test';
import { sawOf } from '../plugin/lib/image/doc.mjs';
import { through } from '../plugin/lib/image/frame.mjs';
import { block, pickOn } from './support/image-pick-world.mjs';
import { ringOn } from './support/image-ring.mjs';
import { open, TEXT } from './support/picture-desk.mjs';
import { random } from './support/random.mjs';
import { randomFrame } from './support/frame-rounds.mjs';
import { createAreaBar } from '../vendor/open-artifacts/packages/image-editor/src/area-bar.ts';
import { disc } from '../vendor/open-artifacts/packages/image-editor/src/area-draft.ts';
import { boxOf, flip, holds, lay, sizeOf, trim, valueAt } from '../vendor/open-artifacts/packages/image-editor/src/area-mask.ts';
import { touched } from '../vendor/open-artifacts/packages/image-editor/src/area-touch.ts';
import { createSeer } from '../vendor/open-artifacts/packages/image-editor/src/pick-ask.ts';

const box = (draft) => { const now = draft.ring(); return now && [...boxOf(now.mask)]; };
const alike = (a, b, why) => { const [x, y] = [trim(a), trim(b)]; assert.deepEqual([[...x.at], x.w, x.h], [[...y.at], y.w, y.h], why); assert.equal(Buffer.compare(Buffer.from(x.data), Buffer.from(y.data)), 0, why); };
const DISC = '没认出来，先放个圆，拖边改', LOST = '这一下没做成，再点一下';

/* ---- 没下、先不下 ---- */

test('说过先不下：点一下当场放一个圆，和原来的一格不差，不去认；下好了的，圈的是认出来的那一样', async () => {
  const it = open({ w: 800, h: 600 }, null, {});
  it.desk.hold({ tool: 'area' });
  const old = ringOn(it, { pick: disc }), off = pickOn({ state: 'off' }), ready = pickOn();
  for (const page of [old, off.page]) {
    const at = it.camera.toScreen([400, 300]);
    page.down(at);
    page.up(at);
    assert.equal(page.draft.asking(), null, '当场就有');
    await page.rest();
  }
  const facts = ({ draft }) => (({ mask, area, box, size }) => ({ mask, area, box, size }))(draft.ring());
  assert.deepEqual(facts(off), facts(old));
  assert.deepEqual([off.asks.length, off.gate.waits.length], [0, 0]);
  await ready.tap([400, 300], [block(300, 200, 500, 400)]);
  assert.deepEqual([box(ready.draft), ready.draft.ring().area], [[300, 200, 500, 400], null]);
  assert.notDeepEqual(facts(ready), facts(old));
});

test('没下：先等小卡；叉掉了什么都不动、不说；下好了补那一点，连它是加还是减', async () => {
  const one = pickOn({ state: 'ask' });
  one.press([400, 300]);
  assert.deepEqual([one.gate.waits[0].p, one.asks.length, one.draft.asking().p], [[400, 300], 0, [400, 300]]);
  one.gate.waits[0].done(false);
  await one.settle();
  assert.deepEqual([one.draft.ring() === null, one.draft.asking(), one.said], [true, null, []]);

  one.press([400, 300]);
  one.gate.state = 'ready';
  one.gate.waits[1].done(true);
  await one.page.rest();
  await one.asks[0].answer(block(300, 200, 500, 400));
  await one.settle();
  one.gate.state = 'ask';
  one.draft.light('sub');
  one.press([320, 220]);
  one.gate.state = 'ready';
  one.gate.waits[2].done(true);
  await one.page.rest();
  assert.equal(one.asks[1].body.every, true);
  await one.asks[1].answer(block(300, 200, 360, 260));
  await one.settle();
  assert.deepEqual([one.page.has(320, 220), one.page.has(450, 350), one.draft.mode()], [false, true, null]);
});

test('文件没了（409）：当没下，再出小卡，下好了那一点补上；一直是坏的问三回就停', async () => {
  const one = pickOn();
  one.press([400, 300]);
  one.asks[0].fail('need_model');
  await one.page.rest();
  assert.deepEqual([one.gate.lost, one.gate.waits.length, one.draft.asking() !== null], [1, 1, true]);
  one.gate.state = 'ready';
  one.gate.waits[0].done(true);
  await one.page.rest();
  await one.asks[1].answer(block(300, 200, 500, 400));
  await one.settle();
  assert.deepEqual(box(one.draft), [300, 200, 500, 400]);

  one.press([100, 100]);
  for (let i = 0; i < 3; i++) {
    one.asks.at(-1).fail('need_model');
    await one.page.rest();
    one.gate.state = 'ready';
    one.gate.waits.at(-1).done(true);
    await one.page.rest();
  }
  await one.settle();
  assert.deepEqual([one.asks.length, one.said.at(-1), box(one.draft)], [5, LOST, [300, 200, 500, 400]]);
});

/* ---- 怎么问 ---- */

test('一次只发这一点；减才要几种大小；蒙版伸到露着的照片外头的收掉', async () => {
  const one = pickOn({ frame: { box: { at: [100, 100], size: [400, 300], tilt: 0 } } });
  await one.tap([200, 150], [block(50, 60, 350, 300)]);
  assert.deepEqual(one.asks[0].body, { do: 'pick', src: 'a'.repeat(64), on: [[300, 250]] });
  assert.deepEqual(box(one.draft), [100, 100, 350, 300]);
  one.draft.light('add');
  await one.tap([350, 250], [block(350, 250, 560, 460)]);
  assert.deepEqual(one.asks[1].body, { do: 'pick', src: 'a'.repeat(64), on: [[450, 350]] });
  assert.deepEqual(box(one.draft), [100, 100, 500, 400]);
  one.draft.light('sub');
  await one.tap([20, 20], [block(100, 100, 180, 180)]);
  assert.deepEqual(one.asks[2].body, { do: 'pick', src: 'a'.repeat(64), on: [[120, 120]], every: true });
});

test('拿起「圈一块」、点选下好了，就先让模块看一遍照片：一次拿起只发一回，回错了不出声；没下好的不发，下好了补发', async () => {
  const it = open({ w: 800, h: 600 }, null, {}), sent = [], gate = { way: () => way };
  let way = 'ready';
  const see = createSeer({ paper: it.desk.paper, hand: it.desk.hand, layers: { made: async (body) => { sent.push(body); throw new Error('没成'); } } }, gate);
  see();
  assert.equal(sent.length, 0);
  it.desk.hold({ tool: 'area' });
  for (let i = 0; i < 3; i++) see();
  assert.deepEqual(sent, [{ do: 'pick', src: 'a'.repeat(64) }]);
  way = 'ask';
  it.desk.hold({});
  see();
  it.desk.hold({ tool: 'area' });
  see();
  assert.equal(sent.length, 1);
  way = 'ready';
  see();
  await new Promise(setImmediate);
  assert.deepEqual([sent.length, it.said], [2, []]);
});

/* ---- 先后 ---- */

test('连点三下，回话倒着到、中间一个被顶掉：最后只有第三下的，没闪过别的，也没弹话', async () => {
  const one = pickOn(), shown = [];
  one.desk.hand.subscribe(({ ring }) => ring && shown.push([...boxOf(ring.mask)]));
  for (const p of [[100, 100], [300, 300], [600, 400]]) {
    one.press(p);
    await one.page.rest();
  }
  assert.deepEqual(one.asks.map(({ signal }) => signal.aborted), [true, true, false]);
  await one.asks[2].answer(block(550, 350, 650, 450));
  await one.settle();
  one.asks[1].fail('unavailable');
  await one.asks[0].answer(block(50, 50, 150, 150));
  await one.settle();
  assert.deepEqual([shown, one.said.filter((text) => text && !text.startsWith('按住边线'))], [[[550, 350, 650, 450]], []]);
});

/** 等着的时候做的一件事，手上没圈的时候做得成的带 `bare`。 */
const MOVES = {
  拖边: ({ page, it }) => { const [a, b] = [[500, 300], [540, 300]].map(it.camera.toScreen); page.down(a); page.move([a[0] + 12, a[1]]); page.move(b); page.up(b); },
  撤销: ({ desk }) => desk.undo(),
  大一圈: ({ draft }) => draft.turn(() => draft.resize(1)),
  反过来: ({ draft }) => draft.turn(draft.invert),
  点亮加一块: ({ draft }) => draft.light('add'),
  拖一个框: Object.assign(({ page }) => { page.down([100, 100]); page.move([130, 130]); page.move([200, 180]); page.up([200, 180]); }, { bare: true }),
  放下: Object.assign(({ desk }) => desk.hold({}), { bare: true }),
  换照片: Object.assign(({ it }) => it.put('canvas', { ...it.docs().get('canvas'), src: 'e'.repeat(64) }), { bare: true }),
  开裁剪: Object.assign(({ desk }) => desk.hold({ tool: 'crop' }), { bare: true }),
  换了裁法: Object.assign(({ it }) => it.put('frame', { box: { at: [0, 0], size: [700, 500], tilt: 0 } }), { bare: true }),
  看旧版本: Object.assign(({ it, desk }) => desk.see(new Map([...it.docs()].map(([path, data]) => [path, path === 'canvas' ? { ...data, src: 'f'.repeat(64) } : data]))), { bare: true }),
};
for (const [name, move] of Object.entries(MOVES)) for (const held of move.bare ? [true, false] : [true]) {
  test(`等着的时候${name}（${held ? '手上有圈' : '手上没圈'}）：那一下作废，晚到的不动手上的圈`, async () => {
    for (const late of ['问的回话', '蒙版']) {
      const one = pickOn();
      if (held) await one.tap([400, 300], [block(300, 200, 500, 400)]);
      let open;
      if (late === '蒙版') one.net.bytes = () => new Promise((done) => { open = async () => done(await one.files.values().next().value); });
      one.press([650, 500]);
      const ask = one.asks.at(-1);
      if (late === '蒙版') {
        await ask.answer(block(600, 450, 700, 550));
        await one.page.rest();
        assert.ok(open, '正在取那一张');
      }
      const told = one.said.length;
      move(one);
      await one.page.rest();
      assert.deepEqual([one.draft.asking(), ask.signal.aborted], [null, true]);
      const now = one.draft.ring();
      await (open ?? (() => ask.answer(block(600, 450, 700, 550))))();
      await one.settle();
      assert.ok(one.draft.ring() === now, late);
      assert.ok(!one.said.slice(told).some((text) => text.includes('认出来') || text === LOST), `${late}：${one.said.slice(told)}`);
    }
  });
}

test('等着的时候别处改了不相干的：照样作数', async () => {
  const one = pickOn();
  one.press([400, 300]);
  one.it.put('layers/t1', TEXT([50, 50]));
  assert.ok(one.draft.asking());
  await one.asks[0].answer(block(300, 200, 500, 400));
  await one.settle();
  assert.deepEqual(box(one.draft), [300, 200, 500, 400]);
});

test('等过一秒说一句；来了就收掉，作废了也收掉；一秒以内来的不说', async () => {
  const one = pickOn();
  one.press([400, 300]);
  assert.equal(one.late[0].ms, 1000);
  one.late[0].run();
  assert.deepEqual(one.said, ['头一下要先看一遍照片，稍等']);
  await one.asks[0].answer(block(300, 200, 500, 400));
  await one.settle();
  assert.equal(one.said[1], '');
  one.press([100, 100]);
  one.late[1].run();
  one.desk.hold({});
  assert.equal(one.said.at(-1), '');
  await one.asks[1].answer();
  await one.settle();
  assert.equal(one.said.at(-1), '');

  const quick = pickOn();
  quick.press([400, 300]);
  await quick.asks[0].answer(block(300, 200, 500, 400));
  await quick.settle();
  assert.ok(quick.late[0].off);
});

/* ---- 没认出来、没做成 ---- */

test('没认出来：手上没圈放一个圆，和没下的时候同一个；有圈的不动；加、减没成的灯不灭', async () => {
  const one = pickOn(), off = pickOn({ state: 'off' });
  await one.tap([400, 300], []);
  off.press([400, 300]);
  await off.page.rest();
  assert.deepEqual([one.said.at(-1), one.draft.ring().area], [DISC, off.draft.ring().area]);
  alike(one.draft.ring().mask, off.draft.ring().mask, '同一个圆');
  const was = one.draft.ring();
  for (const [mode, p, say] of [[null, [50, 50], '没认出来，还是原来这一块'], ['add', [50, 50], '没认出来，拖个框加进来'], ['sub', [400, 300], '这儿分不出来，拖个框减掉']]) {
    if (mode) one.draft.light(mode);
    await one.tap(p, []);
    assert.deepEqual([one.said.at(-1), one.draft.ring() === was, one.draft.mode()], [say, true, mode]);
  }
});

test('没做成的和没认出来分开说，手上的不动、灯不灭：内存不够、断网、忙不过来、不认的回答、蒙版取不到', async () => {
  for (const [code, say] of [['too_large', '这台电脑内存不够认这一张，拖个框圈上'], ['unavailable', LOST], ['invalid', LOST], [undefined, LOST], ['bytes', LOST]]) {
    for (const mode of [null, 'add']) {
      const one = pickOn();
      if (mode) {
        await one.tap([400, 300], [block(300, 200, 500, 400)]);
        one.draft.light(mode);
      }
      const was = one.draft.ring();
      one.press([650, 500]);
      if (code === 'bytes') await one.asks.at(-1).answer({ area: { px: '没有', of: [1, 1], box: [0, 0, 1, 1] } });
      else one.asks.at(-1).fail(code);
      await one.settle();
      assert.deepEqual([one.said.at(-1), one.draft.ring() === was, one.draft.mode()], [say, true, mode], `${code} ${mode}`);
    }
  }
});

test('点在哪边不用问就知道的：减点在圈外、加点在圈里，当场说；没下好的先出小卡', async () => {
  const one = pickOn();
  await one.tap([400, 300], [block(300, 200, 500, 400)]);
  const was = one.draft.ring();
  for (const [mode, p, say] of [['sub', [50, 50], '这儿本来就不在里面'], ['add', [400, 300], '这儿已经在里面了']]) {
    one.draft.light(mode);
    one.press(p);
    await one.settle();
    assert.deepEqual([one.said.at(-1), one.asks.length, one.draft.ring() === was, one.draft.mode()], [say, 1, true, mode]);
  }
  one.draft.turn(one.draft.invert);
  one.draft.light('sub');
  one.press([400, 300]); // 反着的：里外换过来
  await one.settle();
  assert.deepEqual([one.said.at(-1), one.asks.length], ['这儿本来就不在里面', 1]);
  one.gate.state = 'ask';
  one.press([400, 300]);
  await one.page.rest();
  assert.equal(one.gate.waits.length, 1);
});

/* ---- 加减 ---- */

test('加：只并进连着点的那一片，灯灭，一步撤得回；减：照先后挑，合格就不再取', async () => {
  const one = pickOn();
  await one.tap([400, 300], [block(300, 200, 500, 400)]);
  const was = one.draft.ring().mask;
  one.draft.light('add');
  const two = { at: [500, 200], w: 200, h: 200, data: Uint8Array.from({ length: 40_000 }, (_, i) => (i % 200 < 80 || i % 200 >= 120 ? 255 : 0)) };
  await one.tap([540, 300], [two]);
  assert.deepEqual([box(one.draft), one.draft.mode()], [[300, 200, 580, 400], null]);
  one.desk.undo();
  await one.page.rest();
  alike(one.draft.ring().mask, was, '撤回去');

  /** 减一下：几张 → 用了第几张，取过几张。 */
  const SMALL = block(300, 200, 360, 260), MISS = block(420, 320, 480, 380), BIG = block(290, 190, 510, 380), WHOLE = block(300, 200, 500, 400);
  for (const [name, sheets, left, took] of [
    ['头一张不盖住点', [MISS, SMALL], true, 2], ['头一张太大第二张正好', [BIG, SMALL, WHOLE], true, 2], ['头一张就行', [SMALL, BIG], true, 1],
    ['只有一张，行', [SMALL], true, 1], ['三张都不行', [BIG, MISS, WHOLE], false, 3], ['一张没有', [], false, 0],
  ]) {
    if (one.draft.mode() !== 'sub') one.draft.light('sub');
    const [now, from] = [one.draft.ring(), one.fetched.length];
    await one.tap([320, 220], sheets);
    assert.equal(one.fetched.length - from, took, `${name}：取了几张`);
    if (!left) {
      assert.deepEqual([one.draft.ring() === now, one.draft.mode(), one.said.at(-1)], [true, 'sub', '这儿分不出来，拖个框减掉'], name);
      continue;
    }
    assert.deepEqual([one.page.has(320, 220), one.page.has(400, 300), one.draft.mode()], [false, true, null], name);
    one.desk.undo();
    await one.page.rest();
    alike(one.draft.ring().mask, was, name);
  }
});

test('减的第二张取不到：是没做成，不是分不出来', async () => {
  const one = pickOn();
  await one.tap([400, 300], [block(300, 200, 500, 400)]);
  const was = one.draft.ring();
  one.draft.light('sub');
  await one.tap([320, 220], [block(290, 190, 510, 380), { area: { px: '没有', of: [60, 60], box: [300, 200, 60, 60] } }]);
  assert.deepEqual([one.said.at(-1), one.draft.ring() === was, one.draft.mode()], [LOST, true, 'sub']);
});

test('反过来以后再加、再减：照看着的样子办，做完是实在的一圈', async () => {
  const room = [0, 0, 800, 600], base = block(300, 200, 500, 400);
  for (const [mode, p, sheet] of [['add', [320, 220], block(300, 200, 360, 260)], ['sub', [100, 100], block(50, 50, 200, 200)]]) {
    const one = pickOn();
    await one.tap([400, 300], [base]);
    one.draft.turn(one.draft.invert);
    one.draft.light(mode);
    await one.tap(p, [sheet]);
    const { mask, invert } = one.draft.ring();
    assert.equal(invert, false);
    alike(mask, touched(flip(base, room), sheet, mode === 'add', p, 2, room), mode);
    assert.equal(one.page.has(...p), mode === 'add');
  }
});

/* ---- 裁过、转过；跟着字走的 ---- */

test('随机裁过、歪着、转过、翻过、拉正过：点到的那一处换回原图和 frame 的一样，蒙版落在点的那一处', async () => {
  const met = { 歪: 0, 转: 0, 翻: 0, 拉正: 0, 问了: 0 };
  for (let seed = 1_081_001; seed < 1_081_061; seed++) {
    const r = random(seed), canvas = { w: 300 + r.int(500), h: 300 + r.int(400) }, frame = randomFrame(r, { v: 1, kind: 'png', ...canvas }, { calm: true });
    const one = pickOn({ canvas, frame }), plane = one.desk.plane(), ground = one.draft.ground();
    if (frame.box?.tilt) met.歪++;
    if (frame.pose?.turn) met.转++;
    if (frame.pose?.mirror) met.翻++;
    if (frame.box?.quad) met.拉正++;
    const [l, t, R, b] = ground.bounds, p = [l + (R - l) * (0.3 + r.next() * 0.4), t + (b - t) * (0.3 + r.next() * 0.4)];
    if (!ground.on(p)) continue;
    one.press(p);
    if (!one.asks[0]) continue; // 点在手够不着的地方
    met.问了++;
    const [x, y] = one.asks[0].body.on[0], back = one.it.camera.fromScreen(one.it.camera.toScreen(p)), want = through(plane.back, back);
    assert.ok(Math.hypot(x - want[0], y - want[1]) < 1e-6, `种子 ${seed}`);
    const at = [Math.floor(x), Math.floor(y)], spot = block(Math.max(0, at[0] - 6), Math.max(0, at[1] - 6), Math.min(canvas.w, at[0] + 7), Math.min(canvas.h, at[1] + 7));
    await one.asks[0].answer(spot);
    await one.settle();
    assert.ok(holds(one.draft.ring().mask, ground.toCells(back)), `种子 ${seed}：圈没落在点的那一处`);
    alike(one.draft.ring().mask, lay(spot, one.draft.ground().room()), `种子 ${seed}`);
  }
  assert.ok(Object.values(met).every((n) => n >= 8), JSON.stringify(met));
});

test('改着的圈跟着字走、一格不是一个点：点换到照片上问，拿回来的和直接在平面上取样逐格一样', async () => {
  const about = [WITH_WORDS];
  for (const [name, layers, cell, frame] of [
    ['字挪过', { t1: TEXT([110, 95]), s1: SPOTTED(about) }, 1, null],
    ['字挪过、一格两个点', { t1: TEXT([110, 95]), s1: SPOTTED(about) }, 2, null],
    ['字挪过、照片裁过', { t1: TEXT([110, 95]), s1: SPOTTED(about) }, 1, { box: { at: [40, 30], size: [600, 500], tilt: 4 } }],
    ['圈着照片、一格两个点', { s1: SPOTTED([{ layer: 'photo', was: [1, 0, 0, 1, 0, 0], saw: { px: 'a'.repeat(64) } }]) }, 2, null],
  ]) {
    const one = pickOn({ layers, frame });
    one.desk.hold({ picked: { id: 's1', p: null }, tool: 'area' });
    one.draft.open({ layer: 's1', cell, invert: false, shape: block(Math.round(100 / cell), Math.round(100 / cell), Math.round(200 / cell), Math.round(200 / cell)) });
    await one.page.rest();
    const here = one.draft.ground(), room = here.room(one.draft.ring().mask);
    assert.equal(here.map !== one.desk.plane().map, name.startsWith('字'), `${name}：真的跟着字`);
    const sheet = { at: [280, 210], w: 90, h: 70, data: Uint8Array.from({ length: 6300 }, (_, i) => ((i % 90) + Math.floor(i / 90) < 120 ? 255 : (i * 7) % 256)) };
    const p = one.it.camera.fromScreen(one.it.camera.toScreen(through(one.desk.plane().map, [310, 240])));
    await one.tap(p, [sheet]);
    const got = one.draft.ring().mask, plain = { at: [room[0], room[1]], w: room[2] - room[0], h: room[3] - room[1], data: new Uint8Array((room[2] - room[0]) * (room[3] - room[1])) };
    for (let y = room[1], i = 0; y < room[3]; y++) for (let x = room[0]; x < room[2]; x++, i++) {
      const plane = here.toPlane([x + 0.5, y + 0.5]), photo = plane && through(one.desk.plane().back, plane);
      if (photo) plain.data[i] = valueAt(sheet, Math.floor(photo[0] + 1e-7), Math.floor(photo[1] + 1e-7));
    }
    let off = 0;
    for (let i = 0; i < plain.data.length; i++) off += plain.data[i] !== valueAt(got, room[0] + (i % plain.w), room[1] + Math.floor(i / plain.w));
    assert.ok(off <= 90, `${name}：${off} 格不一样`); // 正好压在两格中间的，算到哪边都行
    assert.ok(sizeOf(got) > 1000 / cell ** 2, name);
  }
});

test('改着跟着字走的圈，点在照片外头：说这里没有照片，不去问', async () => {
  const one = pickOn({ canvas: { w: 400, h: 300 }, frame: { pad: [60, 60, 60, 60] }, layers: { t1: TEXT([110, 95]), s1: SPOTTED([WITH_WORDS]) } });
  one.desk.hold({ picked: { id: 's1', p: null }, tool: 'area' });
  one.draft.open({ layer: 's1', cell: 1, invert: false, shape: block(100, 100, 200, 200) });
  await one.page.rest();
  assert.ok(one.draft.ground().on([20, 20]), '圈得到那儿');
  one.press([20, 20]);
  await one.settle();
  assert.deepEqual([one.said.at(-1), one.asks.length], ['这里没有照片', 0]);
});

/* ---- 别的 ---- */

test('Esc 先收点选的小卡，再灭「加一块」的灯', async () => {
  let open = true;
  const one = pickOn({ card: () => open && !(open = false) });
  await one.tap([400, 300], [block(300, 200, 500, 400)]);
  one.draft.light('add');
  const esc = () => one.page.hands.key({ key: 'Escape', preventDefault() {} });
  assert.ok(esc());
  assert.deepEqual([open, one.draft.mode()], [false, 'add']);
  assert.ok(esc());
  assert.equal(one.draft.mode(), null);
});

test('底边：没圈时是「点一样东西」；说过先不下的是「拖出一个框」「下载点选」；改换的背景没有「反过来」', async () => {
  const one = pickOn();
  let [offer, mended, got] = [null, null, 0];
  const bar = createAreaBar({ draft: one.draft, hands: { tugging: () => null }, desk: one.desk, content: one.page.content, pins: () => [], keep: { putting: () => false }, mend: { now: () => mended }, gate: { offer: () => offer } });
  const labels = () => bar.bar(true).groups.map((group) => group.map(({ label }) => label)).slice(1);
  assert.deepEqual(labels(), [['点一样东西，或拖出一个框']]);
  offer = () => { got += 1; };
  assert.deepEqual(labels(), [['拖出一个框'], ['下载点选']]);
  bar.bar(true).groups.at(-1)[0].run();
  assert.equal(got, 1);
  await one.tap([400, 300], [block(300, 200, 500, 400)]);
  assert.deepEqual(labels().at(-1), ['反过来']);
  mended = { layer: 'back', photo: true, over: true };
  assert.ok(!labels().flat().includes('反过来'));
  mended = { ...mended, over: false };
  assert.deepEqual(labels().at(-1), ['反过来']);
});

test('从「请助手做」来圈的：认出来的一圈也交接', async () => {
  const passed = [], one = pickOn({ passed: (ring) => { passed.push(ring); return false; } });
  await one.tap([400, 300], [block(300, 200, 500, 400)]);
  assert.ok(passed.length === 1 && passed[0] === one.draft.ring());
});

/** 圈的是一行字，那时它在 (60, 80)。 */
const WITH_WORDS = { layer: 't1', was: [1, 0, 0, 1, 60, 80], saw: sawOf(TEXT([60, 80])) };
function SPOTTED(about) {
  return { kind: 'adjust', name: '圈的一块', by: 'person', place: { in: null, ord: '7' }, adjust: { type: 'tone', light: 10 }, area: { type: 'polygon', points: [[100, 100], [200, 100], [200, 200], [100, 200]], feather: 10, about } };
}
