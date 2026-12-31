// 裁剪那一屏按一颗、拖一下文档变成什么样（crop.ts）：桌面、几何都是真的，图层是假的一份。画出来的样子在浏览器台子里看（image-steps-crop.mjs）。
import assert from 'node:assert/strict';
import test from 'node:test';
import * as geometry from '../plugin/lib/image/frame.mjs';
import { createCrop, USES } from '../vendor/open-artifacts/packages/image-editor/src/crop.ts';
import { createCropBar, sizeNote } from '../vendor/open-artifacts/packages/image-editor/src/crop-bar.ts';
import { createCropHands } from '../vendor/open-artifacts/packages/image-editor/src/crop-hands.ts';
import { allHit, counter, POSES } from './support/frame-rounds.mjs';
import { open, TEXT } from './support/picture-desk.mjs';
import { random } from './support/random.mjs';

const CANVAS = { w: 1600, h: 1200 };
const box = (at, size, tilt = 0, quad) => ({ at, size, tilt, ...(quad ? { quad } : {}) });
/** 进了裁剪的一张。`small` 交回取空白用的那一份，`made` 是后台怎么答。 */
function enter(canvas = CANVAS, frame, { small = () => null, made = async () => ({ level: null }), layers = {} } = {}) {
  const it = open(canvas, frame, layers);
  it.capability.made = made;
  const crop = createCrop({ desk: it.desk, pieces: { cropping() {} }, small });
  it.desk.onChange(() => crop.follow());
  crop.enter();
  const docs = () => new Map([['canvas', it.docs().get('canvas')], ...(it.docs().has('frame') ? [['frame', it.docs().get('frame')]] : [])]);
  return { ...it, crop, now: () => it.docs().get('frame'), out: () => { const { w, h } = geometry.frameOf(docs()).out; return [w, h]; }, bare: () => geometry.bareOf(it.docs().get('canvas'), it.docs().get('frame')?.box ?? { at: [0, 0], size: [canvas.w, canvas.h], tilt: 0 }) };
}
const drag = (crop, hand, by, how = {}) => {
  const from = crop.rect();
  crop.pull(from, hand, by, { shift: false, middle: false, stick: 0, least: 16, ...how });
  crop.drop(true);
};

test('进去、什么都没动就出来：一步都没写；看的是整张，出来还是原来那一份', () => {
  const it = enter(CANVAS, { box: box([200, 100], [400, 300]) });
  const { w, h } = it.desk.plane();
  assert.deepEqual([w, h, it.crop.rect()], [1600, 1200, [200, 100, 600, 400]]);
  it.crop.leave();
  assert.deepEqual([it.acts, it.desk.plane().w, it.desk.plane().h, it.desk.docs()], [[], 400, 300, it.docs()]);
});

test('拖角是一步，对面的角钉住；锁着比例就照比例；接着拖框里，大小不变', () => {
  const { crop, acts, now } = enter();
  drag(crop, [1, 1], [-400, -400]);
  assert.deepEqual([acts.length, now().box], [1, box([0, 0], [1200, 800])]);
  crop.ratio('1:1');
  assert.deepEqual(now().box, box([200, 0], [800, 800]));
  drag(crop, [1, 1], [-100, -20]);
  assert.equal(now().box.size[0], now().box.size[1]);
  const { size } = now().box;
  crop.slide(crop.rect(), [-50, -70]);
  crop.drop(true);
  assert.deepEqual([now().box.size, now().box.at], [size, [250, 70]], '照片往左上走，框就往右下');
  assert.equal(acts.length, 4);
  assert.ok(acts.every(({ set }) => Object.keys(set).join() === 'box'), '只写动到的那一项');
});

test('来回换比例、来回拨尺子，都从人想要的那个框算：回到原样就和原来一样大', () => {
  const { crop, now } = enter(CANVAS, { box: box([100, 100], [1200, 800]) });
  crop.ratio('16:9');
  const wide = now().box;
  for (const id of ['1:1', '4:3', '5:4', '16:9']) crop.ratio(id);
  assert.deepEqual(now().box, wide);
  crop.ratio('free');
  for (const v of [3, 20, 45, -30, 0]) crop.tilt(v, true);
  crop.done();
  assert.deepEqual(now().box, wide);
  crop.tilt(35, true);
  crop.done();
  assert.ok(now().box.size[0] < wide.size[0]);
  crop.zero();
  assert.deepEqual(now().box, wide);
});

test('换横竖：放不下就收，再换一次还是原来那么大；换过以后归零不会换回去', () => {
  const { crop, now, bare } = enter(CANVAS, { box: box([0, 100], [1500, 600]) });
  crop.swap();
  assert.ok(now().box.size[1] > now().box.size[0] && bare() === 0);
  const up = now().box;
  crop.tilt(20, true);
  crop.done();
  crop.zero();
  assert.deepEqual(now().box, up);
  crop.swap();
  assert.deepEqual(now().box, box([0, 100], [1500, 600]));
});

test('没露空的摆平以后还不露空；原来就伸出照片的只换角度，不收', () => {
  const { crop, now, bare } = enter();
  crop.tilt(17.3, true);
  crop.done();
  assert.equal(bare(), 0);
  const out = enter(CANVAS, { box: box([-300, -200], [1000, 900]) });
  out.crop.tilt(10, true);
  out.crop.done();
  assert.deepEqual(out.now().box.size, [1000, 900]);
  assert.equal(now().box.tilt, -17.3, '画面往右转，记的是框往左歪');
});

test('照用途裁：成品正好那么大，八种朝向都是；横竖跟着照片的跟着眼前的', () => {
  for (const pose of POSES) for (const use of USES) {
    const { crop, out, bare, acts } = enter({ w: 5000, h: 3700 }, pose && { pose });
    crop.use(use.id);
    const eye = pose?.turn % 2 ? 'tall' : 'wide';
    const to = use.out && (use.lay && eye === 'tall' ? [...use.out].reverse() : use.out);
    if (to) assert.deepEqual(out(), [...to], `${use.id} ${JSON.stringify(pose)}`);
    else assert.equal(out()[0], out()[1]);
    assert.equal(bare(), 0);
    assert.equal(acts.length, 1, '一步');
    assert.equal(crop.state.get().use.id, use.id);
    drag(crop, [1, 0], [-300, 0]);
    if (to) assert.deepEqual(out(), [...to], '拖小了成品还是那么大');
  }
});

test('照片比要的小，也凑得出正好那么大的；拖过还是', () => {
  for (const canvas of [{ w: 300, h: 200 }, { w: 211, h: 307 }]) for (const use of USES.filter(({ out }) => out)) {
    const { crop, out } = enter(canvas);
    crop.use(use.id);
    const { out: to } = crop.state.get().use;
    // 差得太多的收在四倍，只看比例。
    if (crop.look().out.held) continue;
    assert.deepEqual(out(), to, use.id);
    drag(crop, [1, 1], [-23, -9]);
    if (!crop.look().out.held) assert.deepEqual(out(), to, `${use.id} 拖过`);
  }
  const { crop, out } = enter({ w: 481, h: 640 });
  crop.use('video');
  assert.deepEqual([out(), crop.look().out.held], [[1920, 1080], null]);
});

test('按着框里拖：框在屏幕上不动；歪着的怎么来回拖都不变小', () => {
  const { crop, now, camera } = enter();
  crop.tilt(20, true);
  crop.done();
  drag(crop, [1, 1], [-300, -200]);
  const { size } = now().box;
  for (const by of [[-400, 0], [900, 300], [-90, -800], [30, 500]]) {
    const was = camera.boxToScreen(crop.rect());
    crop.slide(crop.rect(), by);
    camera.boxToScreen(crop.rect()).forEach((v, i) => assert.ok(Math.abs(v - was[i]) < 1e-6, `${was}`));
    crop.drop(true);
    assert.deepEqual(now().box.size, size);
  }
  // 顶到斜边，取整后露出来不到一个点：也不拿缩小去补。
  const tight = enter({ w: 2655, h: 1359 }, { box: box([167, 86], [1910, 1220], -4.3) });
  tight.crop.slide(tight.crop.rect(), [150, 250]);
  tight.crop.drop(true);
  assert.deepEqual(tight.now().box.size, [1910, 1220]);
  assert.notDeepEqual(tight.now().box.at, [167, 86]);
});

test('转、翻只写朝向；锁着的比例跟着竖过来，拖出来还是眼前的比例', () => {
  const { crop, acts, now } = enter();
  crop.ratio('16:9');
  crop.turn('right');
  crop.turn('mirror');
  assert.deepEqual(acts.slice(1).map(({ set }) => Object.keys(set)), [['pose'], ['pose']]);
  const seen = () => { const [l, t, r, b] = crop.rect(); return (r - l) / (b - t); };
  assert.ok(Math.abs(seen() - 9 / 16) < 0.01 && crop.look().ratios.at(-1).label === '9:16' && crop.look().ratio === '16:9');
  drag(crop, [1, 1], [-100, -100]);
  assert.ok(Math.abs(seen() - 9 / 16) < 0.02);
  crop.turn('mirror');
  crop.turn('left');
  assert.equal(now().pose, undefined, '转回原样就不写了');
});

test('四边：照眼前的写，转过的换到没转时的那一边；补成正方形；框伸出去的一截收回来算成边', () => {
  const { crop, now, out } = enter(CANVAS, { pose: { turn: 1 } });
  crop.set({ sides: false });
  crop.pad(0, 90, true);
  crop.done();
  assert.deepEqual(crop.look().pad, [90, 0, 0, 0]);
  assert.deepEqual(now().pad, [0, 0, 0, 90], '记的是没转时的左边');
  assert.deepEqual(out(), [1200, 1690]);
  crop.set({ sides: true });
  crop.even();
  assert.deepEqual([out(), crop.look().square, crop.state.get().sides], [[1690, 1690], true, false], '补上去的只有一对边，四边就不再一起变');
  crop.pad(1, 700, true);
  crop.done();
  assert.deepEqual(crop.look().pad.map((v) => v === 700), [false, true, false, false], '补完是各边各的');
  const wide = enter(CANVAS, { box: box([-100, 0], [1700, 1200]) });
  assert.deepEqual(wide.crop.look().pad, [0, 0, 0, 100]);
  wide.crop.pad(0, 50, true);
  wide.crop.done();
  assert.deepEqual([wide.crop.look().pad, wide.now().box ?? null, wide.out()], [[50, 50, 50, 50], null, [1700, 1300]]);
});

/** 底边「更多」里的几行：桌面、裁剪、这一条都是真的，外框是假的。 */
function moreOf({ crop, desk }) {
  const bar = createCropBar({ crop, desk, chrome: { layout: { get: () => ({ wide: false }) } }, tone: () => '#808080', panelled: () => false, ruler: () => () => {}, glance() {}, helper: { label: '', run() {} } });
  const rows = () => bar(false).groups.flat().find(({ id }) => id === 'crop-more').rows();
  const field = (id) => rows().flat().find((one) => one.id === id);
  return {
    /** 填进那一格再回车。 */
    fill: (id, value) => field(id).commit(String(value)),
    press: (id) => field(id).run(),
    shown: () => ['pad', 'pad-0', 'pad-1', 'pad-2', 'pad-3'].map((id) => [field(id).value, field(id).placeholder]),
    ids: () => rows().map((row) => row.map(({ id }) => id)),
  };
}

test('iPhone 那一条：补成正方形以后填「四边扩」，还是四边一起', () => {
  const it = enter();
  const more = moreOf(it);
  more.press('square');
  assert.deepEqual(it.crop.look().pad, [200, 0, 200, 0]);
  more.fill('pad', 50);
  assert.deepEqual([it.crop.look().pad, it.now().pad, it.out()], [[50, 50, 50, 50], [50, 50, 50, 50], [1700, 1300]]);
});

test('iPhone 那一条：「四边扩」下面四格各改一边；填哪个照哪个的意思，一次一步', () => {
  const it = enter(CANVAS, { pose: { turn: 1 } });
  const more = moreOf(it);
  assert.deepEqual(more.ids().slice(1, 3), [['pad', 'square'], ['pad-0', 'pad-1', 'pad-2', 'pad-3']]);
  more.fill('pad', 40);
  assert.deepEqual(it.crop.look().pad, [40, 40, 40, 40]);
  assert.deepEqual(more.shown().map(([v]) => v), ['40', '40', '40', '40', '40']);
  more.fill('pad-1', 90);
  assert.deepEqual(it.crop.look().pad, [40, 90, 40, 40], '只改眼前的右边');
  assert.deepEqual(it.now().pad, [90, 40, 40, 40], '记的是没转时的上边');
  assert.deepEqual(more.shown(), [['', '各不同'], ['40', undefined], ['90', undefined], ['40', undefined], ['40', undefined]]);
  const steps = it.acts.length;
  for (const [i, v] of [[0, 1], [2, 2], [3, 0]]) more.fill(`pad-${i}`, v);
  assert.deepEqual([it.crop.look().pad, it.acts.length - steps], [[1, 90, 2, 0], 3]);
  // 填空、填的不是数，都不动。
  for (const words of ['', '  ', '宽一点', 'abc']) for (const id of ['pad-0', 'pad']) more.fill(id, words);
  assert.deepEqual([it.crop.look().pad, it.acts.length - steps], [[1, 90, 2, 0], 3]);
  // 负号照「四边扩」的规矩丢掉。
  more.fill('pad-3', -7);
  assert.deepEqual(it.crop.look().pad, [1, 90, 2, 7]);
  more.fill('pad', 0);
  assert.deepEqual([it.crop.look().pad, it.now().pad], [[0, 0, 0, 0], undefined]);
});

test('面板上那颗「四边一样宽」不因底边那一条填过就变', () => {
  const it = enter();
  const more = moreOf(it);
  more.fill('pad-2', 30);
  assert.equal(it.crop.state.get().sides, true);
  it.crop.set({ sides: false });
  more.fill('pad', 10);
  assert.deepEqual([it.crop.state.get().sides, it.crop.look().pad], [false, [10, 10, 10, 10]]);
});

test('成品多大：一起变的只记一头；各改各的换的是框，照片不压扁；和框里一样大就不记', () => {
  const { crop, now, out } = enter(CANVAS, { pose: { turn: 1 } });
  crop.size(0, 600, true);
  crop.done();
  assert.deepEqual([now().size, out()], [{ h: 600 }, [600, 800]]);
  crop.size(0, 1200, true);
  crop.done();
  assert.equal(now().size, undefined);
  crop.set({ sizes: false });
  crop.size(1, 1200, true);
  crop.done();
  assert.deepEqual(out(), [1200, 1200]);
  const [l, t, r, b] = crop.rect();
  assert.equal(r - l, b - t);
});

test('撤过、别人改过：锁着的比例和框对不上就松开，想要的框也换新的', () => {
  const { crop, put, now } = enter();
  crop.ratio('1:1');
  put('frame', undefined);
  assert.equal(crop.state.get().lock, null);
  put('frame', { box: box([100, 100], [1000, 200]) });
  crop.ratio('1:1');
  assert.deepEqual(now().box, box([500, 100], [200, 200]));
});

test('四角拉正：先看没拉正的，点了才写；拉不正的点了没用；拉不拉正只写框，成品大小不动', () => {
  const { crop, acts, now, desk } = enter(CANVAS, { box: box([200, 100], [400, 300]), size: { w: 200 } });
  crop.quad();
  assert.deepEqual([desk.plane().w, desk.plane().h, acts.length], [1600, 1200, 0]);
  for (const [i, spot] of [[200, 100], [1400, 200], [1300, 1100], [300, 1000]].entries()) crop.corner(i, spot);
  assert.ok(crop.look().ready);
  crop.corner(2, [210, 110]);
  assert.equal(crop.look().ready, false);
  crop.square();
  assert.equal(acts.length, 0);
  crop.corner(2, [1300, 1100]);
  crop.square();
  assert.deepEqual([acts.length, now().box.quad, now().size], [1, [[200, 100], [1400, 200], [1300, 1100], [300, 1000]], { w: 200 }], '成品大小还是原来设的');
  assert.equal(crop.state.get().tool, null);
  crop.unsquare();
  assert.deepEqual([acts.map(({ set }) => Object.keys(set)), now()], [[['box'], ['box']], { size: { w: 200 } }]);
});

test('照着画的线摆平：近横的摆成横的，近竖的摆成竖的；太短的不算', () => {
  for (const pose of [undefined, { turn: 1 }, { turn: 0, mirror: true }]) for (const [a, b, off] of [[[100, 100], [900, 170], 5], [[300, 100], [230, 900], 5], [[900, 100], [100, 170], -5]]) {
    const { crop, now } = enter(CANVAS, pose && { pose });
    crop.line();
    crop.draw([a, b]);
    crop.along();
    assert.ok(Math.abs(crop.look().tilt + off) < 0.05, `${JSON.stringify(pose)} ${a} ${b} → ${crop.look().tilt}`);
    assert.equal(crop.state.get().tool, null);
    assert.ok(now().box.tilt !== 0);
  }
  const { crop, acts, said } = enter();
  crop.line();
  crop.draw([[100, 100], [104, 100]]);
  crop.along();
  assert.deepEqual([acts.length, crop.state.get().tool, said.at(-1)], [0, 'line', '画长一点']);
});

test('自动摆平：框照答的度数换过去，照着的线亮着、动了别的就收；等的时候换了别的，来的就不用；量不准叫人画线', async () => {
  const asked = [];
  let answer;
  const slow = (body) => { asked.push(body); return new Promise((done) => { answer = done; }); };
  const { crop, now, acts, said, put } = enter(CANVAS, { pose: { turn: 2 } }, { made: slow });
  const level = async (value, meanwhile = () => {}) => {
    const going = crop.level();
    meanwhile();
    answer({ level: value });
    await going;
  };
  const found = { tilt: 3, along: [[100, 500], [1500, 560]] };
  await level(found);
  assert.deepEqual(asked[0], { do: 'level', src: 'a'.repeat(64), pose: { turn: 2 } });
  assert.deepEqual([now().box, crop.state.get().along, said.at(-1)], [geometry.tilted(CANVAS, undefined, 3), found.along, '照着这条线摆平了']);
  crop.turn('left');
  assert.equal(crop.state.get().along, null);
  const count = acts.length;
  const other = { ...found, tilt: 9 };
  for (const [what, meanwhile] of [
    ['框', () => put('frame', { ...now(), box: box([0, 0], [500, 500]) })],
    ['朝向', () => put('frame', { ...now(), pose: { turn: 1, mirror: true } })],
    ['底图', () => put('canvas', { ...CANVAS, src: 'b'.repeat(64) })],
  ]) {
    await level(other, meanwhile);
    assert.deepEqual([acts.length, now().box?.tilt ?? 0, crop.state.get().along, crop.state.get().leveling], [count, 0, null, false], `等的时候${what}变了，答案不用`);
  }
  await level(null);
  assert.deepEqual([acts.length, crop.state.get().tool, said.at(-1), crop.state.get().leveling], [count, 'line', '量不准，照着地平线画一条线', false]);
});

/** 自动摆平的请求一份份扣在手里：`asked[i]` 是问的什么、取消了没有，`answer` 是答它。 */
function leveling(frame, canvas = CANVAS) {
  const asked = [];
  const it = enter(canvas, frame, { made: (body, { signal } = {}) => new Promise((done, fail) => asked.push({ body, signal, answer: (level) => done({ level }), fail: (message) => fail(new Error(message)) })) });
  return { ...it, asked, busy: () => it.crop.state.get().leveling, soon: () => new Promise((done) => setImmediate(done)) };
}
const FLAT = { tilt: 3, along: [[100, 500], [1500, 560]] };

test('自动摆平问着时：离开再进来、翻一下、停掉，旧的当场取消；马上能再点，旧的回来不写框，也不熄新的等待', async () => {
  for (const [how, change] of [['离开再进来', ({ crop }) => { crop.leave(); crop.enter(); }], ['翻一下', ({ crop }) => crop.turn('mirror')], ['换了底图', ({ put, docs }) => put('canvas', { ...docs().get('canvas'), src: 'b'.repeat(64) })]]) {
    const it = leveling(), { crop, asked, busy, acts, soon } = it;
    const old = crop.level();
    assert.equal(busy(), true);
    change(it);
    assert.deepEqual([busy(), asked[0].signal?.aborted], [false, true], `${how}：当场作废，取消传到了请求上`);
    const count = acts.length, next = crop.level();
    assert.equal(asked.length, 2, `${how}：马上能再点`);
    asked[0].answer({ tilt: 9, along: 'vertical' });
    await old;
    await soon();
    assert.deepEqual([acts.length, busy(), asked[1].signal.aborted], [count, true, false], how);
    asked[1].answer(FLAT);
    await next;
    assert.deepEqual([acts.length, busy(), Math.abs(crop.look().tilt)], [count + 1, false, 3], how);
  }
  const it = leveling();
  void it.crop.level();
  void it.crop.level();
  assert.equal(it.asked.length, 1, '等着时再点一次不重发');
  it.crop.stop();
  assert.deepEqual([it.asked[0].signal.aborted, it.busy()], [true, false]);
  it.asked[0].answer(FLAT);
  await it.soon();
  assert.equal(it.acts.length, 0);
});

test('自动摆平问着时开了画线、拉四个角、拖着框：作废；量不准、出错的旧答复也不说话', async () => {
  for (const [how, change] of [['画线', ({ crop }) => crop.line()], ['拉四个角', ({ crop }) => crop.quad()], ['拖着框', ({ crop }) => crop.pull(crop.rect(), [1, 1], [-300, -200], { shift: false, middle: false, stick: 0, least: 16 })]]) {
    for (const reply of [(one) => one.answer(FLAT), (one) => one.answer(null), (one) => one.fail('没连上')]) {
      const it = leveling(), { crop, asked, busy, acts, said, soon } = it;
      const going = crop.level();
      change(it);
      const [words, tool] = [said.length, crop.state.get().tool];
      assert.deepEqual([busy(), asked[0].signal.aborted], [false, true], how);
      reply(asked[0]);
      await going;
      await soon();
      crop.drop(false);
      await soon();
      assert.deepEqual([acts.length, said.length, crop.state.get().tool], [0, words, tool], how);
    }
  }
});

test('答复到时手正按着、正看着原来的：先留着；松开没改过的照用，改过的不用', async () => {
  for (const [how, down, up, used] of [
    ['点了一下照片', ({ desk }) => desk.touching(true), ({ desk }) => desk.touching(false), true],
    ['抓着又松开', (it) => { it.grab = it.crop.grab(() => {}); }, (it) => it.grab.keep(), true],
    ['看原来的', ({ crop }) => crop.peek(true), ({ crop }) => crop.peek(false), true],
    ['拨着圆角', ({ crop }) => crop.round(20, true), ({ crop }) => crop.done(), true],
    ['拨着尺子', ({ crop }) => crop.tilt(8, true), ({ crop }) => crop.done(), false],
  ]) {
    const it = leveling(), { crop, asked, busy, acts, soon } = it;
    const going = crop.level();
    down(it);
    asked[0].answer(FLAT);
    await going;
    await soon();
    assert.deepEqual([acts.length, busy()], [0, used], `${how}：还按着`);
    up(it);
    await soon();
    assert.deepEqual([busy(), Math.abs(crop.look().tilt)], [false, used ? 3 : 8], how);
    assert.deepEqual(crop.state.get().along, used ? FLAT.along : null, how);
  }
});

test('四边加过边的：自动摆平、拨尺子都只换角度，框一点不收；锁着比例的照比例；没加过、框里放不下照片的说一声，不动', async () => {
  const pad = [0, 60, 0, 0], made = async () => ({ level: { tilt: 5, along: 'vertical' } });
  const edged = enter(CANVAS, { pad }, { made });
  await edged.crop.level();
  assert.deepEqual(edged.now(), { pad, box: box([0, 0], [1600, 1200], 5) });
  edged.crop.tilt(-8, true);
  edged.crop.done();
  assert.deepEqual(edged.now(), { pad, box: box([0, 0], [1600, 1200], 8) });
  // 先摆歪、收过，再加边、再拨：从眼前这个框拨，不跳回收之前那么大。边加了又去掉的，照旧从原来那个框收。
  const late = enter(CANVAS, undefined, { made });
  late.crop.tilt(10, true);
  late.crop.done();
  const tight = late.now().box;
  late.crop.pad(1, 60, true, false);
  late.crop.done();
  late.crop.pad(1, 0, true, false);
  late.crop.done();
  late.crop.tilt(0, true);
  late.crop.done();
  assert.equal(late.now()?.box, undefined, '拨回来是整张');
  late.crop.tilt(10, true);
  late.crop.done();
  late.crop.pad(1, 60, true, false);
  late.crop.done();
  late.crop.tilt(12, true);
  late.crop.done();
  assert.deepEqual([tight.size[0] < CANVAS.w, late.now()], [true, { pad: [0, 60, 0, 0], box: { ...tight, tilt: -12 } }]);
  const locked = enter(CANVAS, undefined, { made });
  locked.crop.ratio('1:1');
  await locked.crop.level();
  assert.deepEqual([locked.now().box.tilt, locked.now().box.size[0] === locked.now().box.size[1], locked.bare()], [5, true, 0]);
  // 锁着比例的又换了用途，撤一步：锁松开了，往后从眼前这个框拨，不跳回锁比例以前的。
  const back = enter(CANVAS, undefined, { made });
  back.crop.ratio('1:1');
  const square = back.now().box;
  back.crop.use('a4');
  back.put('frame', { box: square });
  assert.equal(back.crop.state.get().lock, null);
  back.crop.tilt(3, true);
  back.crop.done();
  assert.ok(back.now().box.size.every((v, i) => v <= square.size[i]), JSON.stringify([square, back.now().box]));
  // 换两次横竖、撤一步：眼前是竖的，再拨还是竖的。再换一次就回到横的那个。
  const upright = enter(CANVAS, { box: box([200, 300], [900, 600]) }, { made });
  upright.crop.swap();
  const stood = upright.now().box;
  upright.crop.swap();
  assert.deepEqual(upright.now().box, box([200, 300], [900, 600]));
  upright.put('frame', { box: stood });
  upright.crop.tilt(1, true);
  upright.crop.done();
  assert.ok(upright.now().box.size[1] > upright.now().box.size[0], JSON.stringify(upright.now()));
  upright.crop.zero();
  upright.crop.swap();
  assert.deepEqual([stood.size, upright.now().box], [[600, 900], box([200, 300], [900, 600])]);
  // 摆歪收过的，加了边再换比例：照旧从收之前那个框换，不越换越小，也不露空。
  const again = enter(CANVAS, undefined, { made });
  again.crop.tilt(10, true);
  again.crop.done();
  again.crop.ratio('16:9');
  const wide = again.now().box;
  again.crop.pad(1, 60, true, false);
  again.crop.done();
  again.crop.ratio('1:1');
  again.crop.ratio('16:9');
  assert.deepEqual([again.now().box, again.bare()], [wide, 0]);
  const thin = enter(CANVAS, { box: box([0, 0], [1600, 20]) }, { made });
  await thin.crop.level();
  assert.deepEqual([thin.acts, thin.said.at(-1), thin.crop.state.get().along], [[], '这么歪收不下，先把框放大一点', null]);
});

test('去掉四周的空白：一整片一样的边去掉，剩下的正好；没有就说没有', () => {
  const [k, w, h] = [2, 800, 600];
  const data = new Uint8ClampedArray(w * h * 4).fill(255);
  for (let y = 50; y < 500; y++) for (let x = 100; x < 700; x++) data.set([20, 60, 90, 255], (y * w + x) * 4);
  const { crop, now, said, acts } = enter(CANVAS, undefined, { small: () => ({ k, block: { w, h, data } }) });
  crop.blank();
  assert.deepEqual(now().box, box([200, 100], [1200, 900]));
  crop.blank();
  assert.deepEqual([acts.length, said.at(-1)], [1, '四周没有空白']);
  crop.pad(0, 30, true);
  crop.done();
  crop.blank();
  assert.equal(now().pad, undefined, '自己加的边也是空白');
});

test('按住看原来的、拉四个角的时候，面板上的数还是裁着的那一份', () => {
  const { crop, acts, desk } = enter(CANVAS, { box: box([200, 100], [400, 300], 10), pad: [10, 10, 10, 10], size: { w: 210 } });
  const was = crop.look();
  crop.peek(true);
  assert.deepEqual([crop.look(), desk.plane().w, desk.docs().has('frame')], [was, 1600, false]);
  crop.peek(false);
  crop.quad();
  assert.deepEqual(crop.look(), { ...was, ready: true });
  crop.leave();
  assert.equal(acts.length, 0);
});

test('边上的歪框取整以后收不成：拖角、改数都停在上一处，不当成整张', () => {
  const canvas = { w: 100, h: 100 }, edge = box([-2, 83], [32, 16], 5);
  const it = enter(canvas, { box: edge }), { crop, desk, camera, acts, now } = it;
  camera.take([(crop.rect()[0] + crop.rect()[2]) / 2, (crop.rect()[1] + crop.rect()[3]) / 2], [500, 350], 2);
  const hands = createCropHands(crop, desk);
  const corner = camera.boxToScreen(crop.rect()).slice(2), event = { pointerId: 1, timeStamp: 0, shiftKey: false, altKey: false };
  hands.down(event, corner);
  hands.move(event, [corner[0] + 24, corner[1]]);
  hands.up(event, true);
  assert.deepEqual([acts, now()], [[], { box: edge }]);
});

test('框只剩一条边挨着照片，再改就没有照片了：一样都不动，锁着的、填了一半的也留着，说一声', () => {
  const at = { box: box([-5, 95], [60, 60]) }, half = { lock: null, own: [3, null], use: null };
  for (const [what, run, words] of [
    ['成品宽', (crop) => crop.size(0, 80, true), '这样裁不了'], ['成品高', (crop) => crop.size(1, 30, true), '这样裁不了'],
    ['离上边', (crop) => crop.number('top', 101, true), '这样裁不了'], ['离左边', (crop) => crop.number('left', -60, true), '这样裁不了'],
    ['方向键', (crop) => crop.nudge(0, 10), '到边上了'],
  ]) {
    const { crop, acts, said, now, desk } = enter({ w: 100, h: 100 }, at);
    crop.set({ sizes: false });
    crop.own(0, 3);
    run(crop);
    const { lock, own, use } = crop.state.get();
    assert.deepEqual([said, { lock, own, use }, desk.trial()], [[words], half, null], what);
    crop.done();
    assert.deepEqual([acts, now()], [[], at], what);
  }
  // 收得下的照旧：框换了，填了一半的比例不算数了。
  const { crop, now } = enter({ w: 100, h: 100 }, at);
  crop.set({ sizes: false });
  crop.own(0, 3);
  crop.size(1, 90, true);
  crop.done();
  assert.deepEqual([now().box.size, crop.state.get().own], [[40, 60], [null, null]]);
});

test('去掉空白以后只剩照片外面的字：说裁不了，不动，填了一半的比例也留着', () => {
  // 歪着的台面四个角上没有照片。整个台面都框着，只有左上角那一小块有东西。
  const { box: whole } = enter(CANVAS, { box: box([0, 0], [1600, 1200], 30) }).desk.docs().get('frame'), frame = { box: whole };
  const small = () => {
    const [w, h] = whole.size.map((v) => Math.ceil(v / 4)), data = new Uint8ClampedArray(w * h * 4);
    for (let y = 2; y < 8; y += 1) for (let x = 2; x < 12; x += 1) data.set([20, 60, 90, 255], (y * w + x) * 4);
    return { k: 4, block: { w, h, data } };
  };
  const { crop, acts, said, now } = enter(CANVAS, frame, { small });
  crop.own(1, 5);
  crop.blank();
  assert.deepEqual([acts, now(), said, crop.state.get().own], [[], frame, ['这样裁不了'], [null, 5]]);
});

test('拉正的框只有一种写法：人拉的和助手写的一样；已经是整张的再点「用回整张」，不多一步', () => {
  const quad = [[200, 100], [1400, 200], [1300, 1100], [300, 1000]], whole = geometry.spelled(CANVAS, { quad });
  const { crop, acts, now } = enter();
  crop.quad();
  for (const [i, spot] of quad.entries()) crop.corner(i, spot);
  crop.square();
  assert.equal(JSON.stringify(now().box), JSON.stringify(whole));
  crop.all();
  assert.equal(acts.length, 1);
  const by = enter(CANVAS, { box: whole });
  by.crop.all();
  assert.equal(by.acts.length, 0, '助手拉正过的');
  drag(by.crop, [1, 1], [-300, -200]);
  by.crop.all();
  assert.deepEqual([by.acts.length, by.now().box], [2, whole]);
});

test('去掉四周的空白以后收不成的，说裁不了、不动，不说没有空白', () => {
  // 框的左边七列、下边一行是白的：去掉以后又窄又挨着照片的边，再收就不足 16 了。
  let crop;
  const small = () => {
    const [w, h] = [160, 160], data = new Uint8ClampedArray(w * h * 4).fill(255), [l, t, r, b] = crop.rect().map((v) => Math.floor(v + 0.5));
    for (let y = Math.max(0, t); y < b - 1; y += 1) for (let x = Math.max(0, l + 7); x < r; x += 1) data.set([20, 60, 90, 255], (y * w + x) * 4);
    return { k: 1, block: { w, h, data } };
  };
  const it = enter({ w: 100, h: 100 }, { box: box([-7, 82], [24, 20], -5), fill: '#ffffff' }, { small });
  crop = it.crop;
  crop.blank();
  assert.deepEqual([it.acts, it.said.at(-1)], [[], '这样裁不了']);
});

test('看原来的那一会儿改数：照真的裁法改，歪的角度还在；一改就不看原来的了，台面跟着换回来', () => {
  const first = box([200, 100], [800, 600], 12);
  const changes = {
    宽: (crop) => crop.number('width', 500, true), 左: (crop) => crop.number('left', 300, true), 尺子: (crop) => crop.tilt(-14, true), 扩边: (crop) => crop.pad(0, 40, true),
    比例: (crop) => crop.ratio('1:1'), 横竖: (crop) => crop.swap(), 成品宽: (crop) => { crop.set({ sizes: false }); crop.size(0, 500, true); }, 方向键: (crop) => crop.nudge(3, 0), 换用途: (crop) => crop.use('face'),
  };
  for (const [name, change] of Object.entries(changes)) {
    const [plain, peeked] = [enter(CANVAS, { box: first }), enter(CANVAS, { box: first })];
    change(plain.crop);
    plain.crop.done();
    peeked.crop.peek(true);
    change(peeked.crop);
    assert.deepEqual([peeked.crop.state.get().peek, peeked.desk.plane().w === CANVAS.w], [false, false], `${name}：不看原来的了`);
    peeked.crop.done();
    assert.deepEqual(peeked.now(), plain.now(), `${name}：和没看原来的时改的一样`);
    assert.ok(peeked.acts.length === 1 && peeked.now().box.tilt !== 0, name);
  }
  for (const tool of ['line', 'quad']) {
    const { crop, desk } = enter(CANVAS, { box: first });
    crop.peek(true);
    crop[tool]();
    assert.deepEqual([crop.state.get().tool, crop.state.get().peek, desk.docs().has('frame')], [tool, false, tool === 'line']);
  }
  // 对外的口子：台面、看得全的那一块是眼前的；框是真的那一份。
  const { crop } = enter(CANVAS, { box: first });
  const [rect, whole, table] = [crop.rect(), crop.whole(), crop.table()];
  crop.peek(true);
  assert.deepEqual([crop.rect(), crop.whole(), crop.table().frame, crop.extent()], [rect, whole, null, [0, 0, 1600, 1200]]);
  crop.peek(false);
  assert.equal(crop.table(), table);
});

test('看原来的时点「去掉四周的空白」：照裁着的那一张找', () => {
  let looking = null;
  const { crop, desk, now } = enter(CANVAS, { box: box([200, 100], [800, 600]) }, { small: () => { looking = desk.docs().has('frame') || crop.state.get().peek; return null; } });
  crop.peek(true);
  crop.blank();
  assert.deepEqual([looking, crop.state.get().peek, now().box.size], [false, false, [800, 600]]);
});

test('四个角拖成打结的：画的、能不能按、存的是同一圈；小圆点还是手上那四个', () => {
  const { crop, now } = enter();
  crop.quad();
  const points = crop.state.get().quad.map((p) => [...p]);
  assert.deepEqual(crop.ring().points, points);
  crop.corner(1, points[2]);
  crop.corner(2, points[1]);
  assert.deepEqual(crop.state.get().quad, [points[0], points[2], points[1], points[3]], '编号还是手上的');
  assert.deepEqual([crop.ring().points, crop.look().ready], [points, true], '画的已经理顺了');
  const drawn = crop.ring().points;
  crop.square();
  assert.deepEqual(now().box.quad, drawn);
  // 随便拖：画的那一圈总是存的那一圈，标红的就按不下去。
  let [good, bad] = [0, 0];
  for (let seed = 1; seed <= 200; seed += 1) {
    const { int } = random(seed), it = enter();
    it.crop.quad();
    for (let i = 0; i < 4; i += 1) it.crop.corner(i, [int(1601), int(1201)]);
    const { points: ring, box: flat } = it.crop.ring();
    assert.deepEqual([...ring].sort(), [...it.crop.state.get().quad].sort());
    assert.equal(it.crop.look().ready, flat !== null);
    it.crop.square();
    if (flat) { good += 1; assert.deepEqual(it.now().box.quad, ring); }
    else { bad += 1; assert.equal(it.acts.length, 0); }
  }
  assert.ok(good > 30 && bad > 30, `${good} ${bad}`);
});

test('人填的成品大小照眼前收住再存；助手写的照旧留着；没填过、只是加边加出上限的也说', () => {
  const { crop, now, out, said } = enter();
  crop.size(0, 50000, true);
  crop.done();
  assert.deepEqual([now().size, out()], [{ w: 6400 }, [6400, 4800]]);
  assert.equal(said.at(-1), '最多放大到 4 倍');
  crop.pad(0, 100, true);
  crop.done();
  assert.deepEqual([now().size, out()[0]], [{ w: 6400 }, 6400], '加了边也不再去追那个超限的数');
  // 各改各的一样收；转过的存到对的那一头。
  const apart = enter(CANVAS, { pose: { turn: 1 } });
  apart.crop.set({ sizes: false });
  apart.crop.size(1, 9000, true);
  apart.crop.done();
  assert.equal(apart.said.at(-1), '最多放大到 4 倍');
  assert.equal(Object.values(apart.now().size)[0], apart.out()[Object.keys(apart.now().size)[0] === 'h' ? 0 : 1]);
  assert.equal(geometry.frameOf(new Map([['canvas', apart.docs().get('canvas')], ['frame', apart.now()]])).out.held, null);
  // 太细长、收不成的：说一声，框不动。
  const thin = enter();
  thin.crop.set({ sizes: false });
  thin.crop.size(0, 20, true);
  thin.crop.done();
  assert.deepEqual([thin.said.at(-1), thin.now()], ['这样裁不了', undefined]);
  // 用在哪儿：存的还是要的大小，框放大以后追得上。
  const small = enter({ w: 300, h: 200 });
  small.crop.use('video');
  assert.deepEqual(small.now().size, { w: 1920 });
  // 被一边最多那一条收住：写实际的数，不都是 WebP 的。
  for (const [kind, h, more, words] of [['jpeg', 60_000, 40_000, '这种格式一边最多 65,535'], ['webp', 10_000, 10_000, '这种格式一边最多 16,383']]) {
    const long = enter({ w: 100, h, kind }, { pad: [0, 0, more, 0] });
    assert.deepEqual([long.crop.look().out.held, sizeNote(long.crop.look()), long.crop.look().sized], [words, words, false]);
  }
  const plain = enter();
  assert.equal(sizeNote(plain.crop.look()), null);
  const theirs = enter(CANVAS, { size: { w: 50000 } });
  assert.deepEqual([theirs.now().size, sizeNote(theirs.crop.look())], [{ w: 50000 }, '最多放大到 4 倍']);
});

test('手：角比边先认，框里挪、框外拖画面；第二指下来不算；方向键一次一点，Delete 不删东西', () => {
  const { crop, desk, now, acts, camera } = enter(CANVAS, { box: box([400, 300], [800, 600]) });
  const hands = createCropHands(crop, desk);
  const [l, t, r, b] = camera.boxToScreen(crop.rect());
  const event = (more = {}) => ({ pointerId: 1, timeStamp: 0, shiftKey: false, altKey: false, ...more });
  assert.deepEqual([[l, t], [r, t], [r, (t + b) / 2], [(l + r) / 2, b], [(l + r) / 2, (t + b) / 2], [l - 60, t - 60]].map(hands.can), ['nwse', 'nesw', 'ew', 'ns', 'move', 'pan']);
  const stroke = (from, to, end = (one) => hands.up(one, true)) => {
    hands.down(event(), from);
    hands.move(event(), to);
    end(event());
  };
  stroke([r, b], [r - 50, b - 50]);
  const { box: first } = now();
  assert.ok(first.size[0] < 800 && first.at.join() === '400,300');
  stroke([l + 40, t + 40], [l + 20, t + 30]);
  assert.deepEqual(now().box.size, first.size);
  assert.ok(now().box.at[0] > 400);
  const count = acts.length;
  stroke([l + 40, t + 40], [l + 90, t + 90], () => hands.cancel());
  const before = { ...camera.get() };
  camera.zoomTo(before.zoom * 2, [500, 300]);
  const zoomed = { ...camera.get() };
  stroke([20, 60], [40, 75]);
  assert.deepEqual([acts.length, camera.get().x !== zoomed.x], [count, true], '框外拖的是画面');
  const key = (name, more = {}) => hands.key({ key: name, composedPath: () => [{}], preventDefault() {}, ...more });
  const { box: { at: [x, y] } } = now();
  key('ArrowLeft');
  key('ArrowUp', { shiftKey: true });
  crop.done();
  assert.deepEqual([now().box.at, acts.length], [[x - 1, y - 10], count + 1], '连着按是一步');
  assert.equal(key('Delete'), true);
  key('Escape');
  assert.equal(crop.on(), false);
});

const seeds = Array.from({ length: Number(process.env.CROP_SEEDS ?? 60) }, (_, i) => Number(process.env.CROP_FROM ?? 1_005_301) + i);
test(`随便按、随便拖 ${seeds.length} 趟：只写动到的；没露空的转、换比例、拖都不露；数和真裁出来的一样`, (t) => {
  const { hit, seen } = counter();
  for (const seed of seeds) {
    const { int: below, pick, next } = random(seed);
    const chance = (part) => next() < part;
    const canvas = { w: 300 + below(3000), h: 300 + below(3000) };
    const it = enter(canvas, undefined, { layers: { title: TEXT([100, 100]) } });
    const { crop, desk, acts, docs, put } = it;
    const past = [docs().get('frame')];
    const did = [];
    const where = () => `种子 ${seed}：${did.join('、')}`;
    const long = () => 16 + below(Math.max(canvas.w, canvas.h) * 1.2);
    const moves = {
      拖角: () => drag(crop, pick([[1, 1], [-1, 1], [1, -1], [-1, -1], [1, 0], [0, -1]]), [below(800) - 400, below(800) - 400], { middle: chance(0.2), stick: chance(0.7) ? 1e6 : 0 }),
      拖框: () => { crop.slide(crop.rect(), [below(800) - 400, below(800) - 400]); crop.drop(true); },
      比例: () => crop.ratio(pick(['free', 'orig', '1:1', '5:4', '4:3', '3:2', '16:9'])),
      横竖: () => crop.swap(),
      用途: () => crop.use(pick(USES).id),
      转角度: () => { for (let i = 0; i < 3; i += 1) crop.tilt((below(900) - 450) / 10, true); crop.done(); },
      归零: () => crop.zero(),
      转翻: () => crop.turn(pick(['left', 'right', 'mirror', 'flip'])),
      扩边: () => { crop.set({ sides: chance(0.5) }); crop.pad(below(4), below(300), true); crop.done(); },
      补方: () => crop.even(),
      底色: () => crop.fill(pick(['none', 'blur', '#ffffff', '#204060'])),
      圆角: () => { crop.round(below(101), true); crop.done(); },
      大小: () => { crop.set({ sizes: chance(0.5) }); crop.size(below(2), long(), true); crop.done(); },
      框里原来的: () => crop.real(),
      打数: () => { crop.number(pick(['left', 'top', 'width', 'height']), long(), true); crop.done(); },
      方向键: () => { crop.nudge(below(21) - 10, below(21) - 10); crop.done(); },
      拉正: () => { crop.quad(); for (let i = 0; i < 4; i += 1) crop.corner(i, [[0.2, 0.2], [0.8, 0.2], [0.8, 0.8], [0.2, 0.8]][i].map((v, k) => (v + (below(20) - 10) / 100) * [canvas.w, canvas.h][k])); if (crop.look().ready && chance(0.8)) crop.square(); else crop.put(); },
      不拉正: () => crop.unsquare(),
      自己填: () => { crop.own(0, 1 + below(20)); crop.own(1, 1 + below(20)); },
      用回整张: () => crop.all(),
      恢复: () => crop.reset(),
      出去再进来: () => { crop.leave(); crop.enter(); },
      撤一步: () => { if (past.length > 1) { past.pop(); put('frame', past.at(-1)); } },
    };
    const items = { 拖角: 'box', 拖框: 'box', 比例: 'box', 横竖: 'box', 转角度: 'box', 归零: 'box', 转翻: 'pose', 底色: 'fill', 圆角: 'round', 框里原来的: 'size', 打数: 'box', 方向键: 'box', 用回整张: 'box', 拉正: 'box', 不拉正: 'box' };
    const covered = ['比例', '横竖', '用途', '转角度', '归零', '转翻', '拖框', '方向键'];
    const leaning = ['转角度', '归零'];
    let clean = true; // 这一路框从没伸到照片外面：伸出去过的，转、换比例照人那个伸出去的框算，会再露出来
    for (let i = 0; i < 25; i += 1) {
      const name = pick(Object.keys(moves));
      const [count, was] = [acts.length, docs().get('frame')];
      did.push(name);
      moves[name]();
      const steps = acts.slice(count);
      assert.equal(desk.trial(), null, where());
      assert.ok(steps.length <= (name === '自己填' ? 2 : 1), `${where()} 写了 ${steps.length} 步`);
      if (steps.length > 0) { past.push(docs().get('frame')); hit(name); }
      for (const { set } of steps) {
        if (items[name]) assert.deepEqual(Object.keys(set), [items[name]], where());
        if (name !== '自己填') for (const [item, value] of Object.entries(set)) assert.notDeepEqual(value ?? undefined, was?.[item], `${where()} ${item} 没变也写了`);
      }
      const now = docs().get('frame'), edged = leaning.includes(name) && (now?.pad?.some((v) => v > 0) ?? false);
      if (edged && steps.length > 0) {
        hit('四边加过边的只换角度');
        const [from, to] = [was, now].map((frame) => frame.box ?? { at: [0, 0], size: [canvas.w, canvas.h] });
        assert.deepEqual([to.at, to.size], [from.at, from.size], `${where()} 四边加过边的，框也动了：${JSON.stringify([was, now])}`);
      }
      if (clean && !edged && covered.includes(name) && steps.length > 0) hit('没露空的');
      if (clean && !edged && covered.includes(name)) assert.equal(it.bare(), 0, `${where()} 露空了：${JSON.stringify([was, docs().get('frame')])}`);
      clean = name === '恢复' || (clean && it.bare() === 0);
      const look = crop.look();
      assert.ok([...look.rect, look.tilt, look.out.w, look.out.h, ...look.pad].every(Number.isFinite), where());
      assert.deepEqual([look.out.w, look.out.h], it.out(), where());
      assert.ok(desk.plane().w > 0 && desk.plane().h > 0);
      const [l, t0, r, b] = crop.rect();
      const { size } = docs().get('frame')?.box ?? { size: [canvas.w, canvas.h] };
      assert.deepEqual([Math.round(r - l), Math.round(b - t0)].sort(), [...size].sort(), `${where()} 画着的框和记的不一样大`);
    }
    crop.leave();
  }
  t.diagnostic(JSON.stringify(seen));
  if (seeds.length >= 40) allHit(Object.fromEntries(['拖角', '拖框', '比例', '横竖', '用途', '转角度', '归零', '转翻', '扩边', '补方', '底色', '圆角', '大小', '框里原来的', '打数', '方向键', '拉正', '不拉正', '自己填', '用回整张', '恢复', '没露空的'].map((name) => [name, seen[name] ?? 0])), 5);
});
