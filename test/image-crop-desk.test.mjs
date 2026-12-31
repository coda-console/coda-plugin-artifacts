// 裁剪这一步在桌面上：先试着、松手算一步、模块不收的不换；裁的时候眼前看的是整张，框怎么动台面都不重来。
import assert from 'node:assert/strict';
import test from 'node:test';
import * as doc from '../plugin/lib/image/doc.mjs';
import * as geometry from '../plugin/lib/image/frame.mjs';
import { tableOf } from '../vendor/open-artifacts/packages/image-editor/src/crop-math.ts';
import { same } from '../vendor/open-artifacts/packages/image-editor/src/desk.ts';
import { FRAME } from '../vendor/open-artifacts/packages/image-editor/src/sight.ts';
import { allHit, counter, randomFrame } from './support/frame-rounds.mjs';
import { open, PIC, TEXT } from './support/picture-desk.mjs';
import { random } from './support/random.mjs';

const seeds = Array.from({ length: Number(process.env.CROP_SEEDS ?? 300) }, (_, i) => Number(process.env.CROP_FROM ?? 1_005_001) + i);
const CANVAS = { w: 400, h: 300 };
const box = (at, size, tilt = 0) => ({ at, size, tilt });
const whole = (docs) => tableOf(geometry, docs.get('canvas'), docs.get('frame')).frame;

test('拖着时只是试：眼前的换了，文件没动；松手算一步，只交动了的那几项；一样的不交', () => {
  const { desk, acts, docs, hand } = open(CANVAS, { pose: { turn: 1 }, round: 5 }, {});
  assert.ok(desk.attempt(FRAME, { box: box([10, 20], [200, 100]) }, true));
  assert.ok(desk.attempt(FRAME, { box: box([30, 20], [200, 100]), round: 5 }, true));
  assert.deepEqual(desk.docs().get('frame'), { box: box([30, 20], [200, 100]), pose: { turn: 1 }, round: 5 });
  assert.deepEqual([docs().get('frame'), acts.length], [{ pose: { turn: 1 }, round: 5 }, 0]);
  assert.deepEqual([desk.plane().w, desk.plane().h], [100, 200], '眼前那张跟着转');
  const step = { do: 'frame', set: { box: box([30, 20], [200, 100]) } };
  assert.deepEqual(hand().steps, [step], '这时页面没了，也说得出是哪一步');
  desk.land();
  assert.deepEqual([acts, desk.trial()], [[step], null]);
  assert.deepEqual(docs().get('frame').box, box([30, 20], [200, 100]));
  desk.attempt(FRAME, { box: box([30, 20], [200, 100]) }, true);
  desk.land();
  assert.equal(acts.length, 1, '和现在一样，不算一步');
});

test('手停不下来就不要了；最后一项也去掉的，等于没裁过', () => {
  const { desk, acts, docs } = open(CANVAS, { round: 5 }, {});
  desk.attempt(FRAME, { round: 80 }, true);
  desk.land(false);
  assert.deepEqual([acts.length, desk.docs().get('frame')], [0, { round: 5 }]);
  desk.attempt(FRAME, { round: null }, true);
  assert.equal(desk.docs().has('frame'), false);
  desk.land();
  assert.deepEqual([acts, docs().has('frame')], [[{ do: 'frame', set: { round: null } }], false]);
});

test('模块不收的不换，停在上一处：框里的照片太少、数写错了、只读', () => {
  const { desk, capability } = open(CANVAS, undefined, {});
  assert.ok(desk.attempt(FRAME, { box: box([384, 100], [64, 64]) }, true), '露着 16 × 64 点');
  assert.equal(desk.attempt(FRAME, { box: box([397, 297], [64, 64]) }, true), false, '只露着 3 × 3 点');
  assert.equal(desk.attempt(FRAME, { round: 101 }, true), false);
  assert.deepEqual(desk.trial().set, { box: box([384, 100], [64, 64]) });
  desk.land(false);
  capability.readOnly = () => '在别处开着';
  assert.equal(desk.attempt(FRAME, { round: 10 }, true), false);
});

test('别处改了裁剪：手上动着的那一项还是手上的，别的跟着换；换了一张图就不试了', () => {
  const { desk, put, acts, docs } = open(CANVAS, { round: 5 }, {});
  desk.attempt(FRAME, { box: box([10, 10], [100, 100]) }, true);
  put('frame', { round: 40, box: box([0, 0], [50, 50]) });
  assert.deepEqual(desk.docs().get('frame'), { box: box([10, 10], [100, 100]), round: 40 });
  put('frame', null);
  assert.deepEqual(desk.docs().get('frame'), { box: box([10, 10], [100, 100]) }, '别处恢复成没裁过，手上的还在');
  put('canvas', { ...docs().get('canvas'), src: 'b'.repeat(64) });
  assert.deepEqual([desk.trial(), desk.docs().has('frame')], [null, false]);
  desk.land();
  assert.equal(acts.length, 0);
});

test('挪着一层又去裁：挪的先算一步；停在选项上看着的，动手就收', () => {
  const { desk, acts } = open(CANVAS, undefined, { pic: PIC([10, 10], [40, 40]) });
  desk.attempt('pic', { at: [20, 20] }, true);
  desk.attempt(FRAME, { round: 10 }, true);
  assert.deepEqual(acts, [{ do: 'move', layer: 'pic', to: [20, 20] }]);
  desk.land();
  desk.peek(FRAME, { round: 90 });
  assert.equal(desk.docs().get('frame').round, 90);
  desk.attempt(FRAME, { pose: { turn: 2 } }, true);
  assert.deepEqual(desk.docs().get('frame'), { round: 10, pose: { turn: 2 } });
});

test('裁的时候看整张：眼前换成整张的，真要裁成的另问；框怎么拖都还是同一份，图层、角度变了才换；出来以后照真的画', () => {
  const { seen, hit } = counter();
  for (const seed of seeds) {
    const r = random(seed), canvas = { w: 60 + r.int(600), h: 60 + r.int(600) }, frame = r.int(6) ? randomFrame(r, { ...canvas, kind: 'png' }, { calm: true }) : undefined;
    const it = open(canvas, frame, { pic: PIC([r.int(canvas.w), r.int(canvas.h)], [30, 30]), title: TEXT([r.int(canvas.w), r.int(canvas.h)]) }), { desk, docs, acts } = it, why = `种子 ${seed} ${JSON.stringify([canvas, frame ?? null])}`;
    assert.equal(desk.docs(), docs(), `${why}\n平时就是文件里那一份`);
    desk.through(whole);
    const seenNow = desk.docs(), plane = desk.plane();
    assert.deepEqual(seenNow.get('frame') ?? null, tableOf(geometry, canvas, frame).frame, why);
    assert.equal(desk.kept(), docs(), why);
    for (const [path, one] of docs()) if (path !== 'frame') assert.equal(seenNow.get(path), one, `${why}\n${path} 还是真的`);
    for (let i = 0; i < 4; i += 1) {
      const { quad, tilt = 0 } = desk.kept().get('frame')?.box ?? {}, [w, h] = [40 + r.int(canvas.w), 40 + r.int(canvas.h)];
      const next = { at: [r.int(canvas.w) - w / 2 | 0, r.int(canvas.h) - h / 2 | 0], size: [w, h], tilt, ...(quad ? { quad } : {}) };
      const took = desk.attempt(FRAME, { box: next }, true);
      hit('收下的框', took);
      hit('不收的框', !took);
      if (took) assert.deepEqual(desk.kept().get('frame').box, next, why);
      assert.equal(desk.docs(), seenNow, `${why}\n拖着框，台面还是同一份`);
      if (r.int(2)) desk.land();
      assert.equal(desk.docs(), seenNow, `${why}\n落账以后也是`);
    }
    assert.equal(desk.plane(), plane, why);
    desk.land();
    it.put('layers/pic', { ...docs().get('layers/pic'), at: [1, 1] });
    assert.notEqual(desk.docs(), seenNow, `${why}\n图层变了要重画`);
    assert.deepEqual(desk.docs().get('layers/pic').at, [1, 1]);
    const before = desk.docs(), was = desk.kept().get('frame')?.pose ?? null, pose = was?.turn ? null : { turn: 1 };
    desk.attempt(FRAME, { pose }, true);
    assert.notEqual(desk.docs(), before, `${why}\n转了要重画`);
    assert.deepEqual(desk.docs().get('frame') ?? null, tableOf(geometry, canvas, doc.framed(docs().get('frame'), { pose })).frame, why);
    desk.land(false);
    desk.through(null);
    assert.equal(desk.docs(), docs(), `${why}\n出来以后照真的`);
    hit('拖出过一步', acts.length > 0);
  }
  allHit(seen, 10);
});

test('看旧版本时交来的是旧版本自己的裁法', () => {
  const { desk, docs } = open(CANVAS, { round: 5 }, {});
  desk.through(whole);
  const old = new Map(docs()).set('frame', { pose: { turn: 1 } });
  desk.see(old);
  assert.equal(desk.kept(), old);
  assert.deepEqual(desk.docs().get('frame'), { pose: { turn: 1 } });
  assert.equal(desk.attempt(FRAME, { round: 10 }, true), false);
});

test('一样不一样按内容比，模块和页面两份说的一样：键写的先后不算，空的一列和空的一份不是一回事', () => {
  for (const [a, b, alike] of [
    [{ at: [0, 0], size: [8, 6], tilt: 0 }, { tilt: 0, size: [8, 6], at: [0, 0] }, true],
    [{ box: { at: [0, 0], quad: [[1, 2]] } }, { box: { quad: [[1, 2]], at: [0, 0] } }, true],
    [{ at: [0, 1] }, { at: [1, 0] }, false], [{ at: [0, 1] }, { at: [0, 1, 2] }, false], [{ a: 1 }, { b: 1 }, false], [{ a: 1 }, { a: 1, b: 1 }, false],
    [[], {}, false], [{ a: [] }, { a: {} }, false], [null, {}, false], [{}, null, false], [null, null, true], [undefined, null, false], [undefined, {}, false], [0, '0', false], ['a', 'a', true],
  ]) for (const [who, one] of [['模块', doc.equal], ['页面', same]]) assert.equal(one(a, b), alike, `${who} ${JSON.stringify([a, b])}`);
});
