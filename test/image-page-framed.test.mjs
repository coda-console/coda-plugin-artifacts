// 裁过、转过、加过边的图上「点在哪」：眼前点的、拖的、圈的、打的，和记进文件的对得上；记进文件的再画出来，还在眼前那一处。
// 桌面、镜头、手、打字、批注、焦点都是真的，裁法随机（support/frame-rounds.mjs）；像素、页面元素、模块是假的。
import assert from 'node:assert/strict';
import test from 'node:test';
import { act } from '../plugin/lib/image/acts.mjs';
import * as doc from '../plugin/lib/image/doc.mjs';
import * as geometry from '../plugin/lib/image/frame.mjs';
import { stuck } from '../vendor/open-artifacts/packages/image-editor/src/desk.ts';
import { connectSelection } from '../vendor/open-artifacts/packages/image-editor/src/selection.ts';
import { editorSource } from './support/editor.mjs';
import { noRing, ringOn } from './support/image-ring.mjs';
import { allHit, counter, randomFrame, visibleBox } from './support/frame-rounds.mjs';
import { another, reddens } from './support/image-world.mjs';
import { open, PIC, SPOT, TEXT, wordsOf } from './support/picture-desk.mjs';
import { random } from './support/random.mjs';

const FROM = 1_004_001, SEEDS = Number(process.env.FRAMED_SEEDS ?? 300);
const seeds = (count = SEEDS) => Array.from({ length: count }, (_, i) => FROM + i);
const load = editorSource({
  'editor-kit/src/ask/react': "export * from '@openartifactsai/editor-kit/ask/shelf';", // 画界面的（.tsx）不在 Node 里跑
  'editor-kit/src/collab/restore-points': 'export const createRestorePoints = () => ({ reset() {}, useItems: () => [] }), useRestoreItems = () => [], forgetRestorePoints = () => {};',
  'editor-kit/src/focus/index': 'export const createPointed = (_focus, parts) => ({ parts, stop() {}, moved() {}, dismiss() {} }); export const made = []; export const createWorking = (_focus, parts) => { made.push(parts); return { stop() {}, moved() {} }; };',
});
const { connectHands } = await load('image-editor/src/hands');

const slackOf = ({ w, h }) => Math.max(2, w / 200, h / 200) + 1e-6;
const near = (a, b, slack, why) => assert.ok(a && b && Math.abs(a[0] - b[0]) <= slack && Math.abs(a[1] - b[1]) <= slack, `${why}：${a} 该是 ${b}`);

/** 随机的一张：大小、裁法、几层。画布不大，裁法不走两头。 */
function some(r, more = {}) {
  const canvas = { w: 60 + r.int(600), h: 60 + r.int(600) };
  const frame = r.int(8) ? randomFrame(r, { ...canvas, kind: 'png' }, { calm: true }) : undefined;
  const spot = () => [r.int(canvas.w), r.int(canvas.h)];
  const size = [12 + r.int(60), 12 + r.int(60)];
  return { canvas, frame, spot, ...open(canvas, frame, { pic: PIC(spot(), size), title: TEXT(spot(), { align: r.pick(['left', 'center', 'right']) }), ...more }) };
}
const say = (seed, { canvas, frame }) => `种子 ${seed} ${JSON.stringify([canvas.w, canvas.h, frame ?? null])}`;

/* ---- 哪一层在哪 ---- */

const { createRemarks } = await load('image-editor/src/remarks');

test('框摆正、大小不变，中心照照片走；点得中自己；那一层自己的坐标换过去再换回来还是那一点；要它看着在哪就记得成哪', () => {
  const { seen, hit } = counter();
  for (const seed of seeds()) {
    const r = random(seed), it = some(r), { desk, sight, docs } = it, why = say(seed, it), plane = desk.plane(), slack = slackOf(plane);
    assert.equal(sight.plane(new Map(docs())), plane, `${why}\n裁法没变还是同一个对象`);
    for (const id of ['pic', 'title']) {
      const layer = desk.layer(id), box = sight.box(docs(), id), size = id === 'pic' ? layer.size : [wordsOf(layer).w, wordsOf(layer).h];
      const inOwn = id === 'pic' ? [0, 0] : wordsOf(layer).at, middle = [0, 1].map((i) => layer.at[i] + inOwn[i] + size[i] / 2), on = geometry.toPlane(plane, middle);
      hit('换不过去的', on === null);
      if (!on) {
        assert.deepEqual([box, sight.anchor(docs(), layer), sight.cropped(docs(), layer)], [null, null, true], why);
        continue;
      }
      assert.deepEqual([box[2] - box[0], box[3] - box[1]], size, why);
      near([(box[0] + box[2]) / 2, (box[1] + box[3]) / 2], on, 0.5 + 1e-6, `${why}\n${id} 的中心`);
      const anchor = sight.anchor(docs(), layer);
      assert.deepEqual(sight.atFor(docs(), layer, anchor), layer.at, `${why}\n已经在那儿的不挪`);
      const p = [r.int(20), r.int(20)], there = sight.toPlane(docs(), layer, p);
      near(sight.toOwn(docs(), layer, there), p, 1e-6, `${why}\n来回`);
      if (id === 'title') assert.deepEqual(there, [anchor[0] + p[0], anchor[1] + p[1]], why); // 字不跟着歪
      const at = [box[0] + 1, box[1] + 1], inside = at[0] >= 0 && at[1] >= 0 && at[0] < plane.w && at[1] < plane.h;
      hit('点得着的', inside);
      if (inside) assert.ok(sight.under(docs(), at, 0).includes(id), `${why}\n点在 ${id} 上`);
      hit('在裁掉的地方', sight.cropped(docs(), layer));
      assert.equal(sight.cropped(docs(), layer), box[2] <= 0 || box[3] <= 0 || box[0] >= plane.w || box[1] >= plane.h, why);
      const to = [r.int(plane.w), r.int(plane.h)], next = sight.atFor(docs(), layer, to);
      hit('记不下来的', next === null);
      if (next) {
        assert.ok(next.every(Number.isInteger), why);
        near(sight.anchor(docs(), { ...layer, at: next }), to, slack, `${why}\n${id} 要摆在`);
      }
    }
  }
  allHit(seen, 3);
});

test('照片只在露着的那一块点得中，加的边上点不中；点中的那一点是原图坐标', () => {
  const { seen, hit } = counter();
  for (const seed of seeds()) {
    const r = random(seed), it = some(r), { desk, sight, docs, canvas } = it, why = say(seed, it), { w, h, shot: [x, y, sw, sh] } = desk.plane();
    for (let i = 0; i < 8; i += 1) {
      const p = [r.next() * w, r.next() * h], got = sight.under(docs(), p, 0).includes('photo'), on = sight.toOwn(docs(), desk.layer('photo'), p);
      // 在不在照片里另算一遍：点没点中不问那一点记不记得下。
      const [a, b, c, d, e, f, g, k, i9] = desk.plane().back, far = g * p[0] + k * p[1] + i9, from = [(a * p[0] + b * p[1] + c) / far, (d * p[0] + e * p[1] + f) / far];
      const within = p[0] >= x && p[1] >= y && p[0] < x + sw && p[1] < y + sh, real = far > 0 && from[0] >= 0 && from[1] >= 0 && from[0] < canvas.w && from[1] < canvas.h;
      assert.equal(got, Boolean(within && real), `${why}\n${p}`);
      hit('点中照片', got);
      hit('点在边上', !within);
      hit('框里没照片的地方', within && !real);
      if (got && on) near(geometry.toPlane(desk.plane(), on), p, 1e-6, why);
    }
  }
  allHit(seen, 20);
});

test('圈着的：圈照片的跟着照片走，圈着一张小图的跟着小图平移；圈着的没了的停用，照原处描', () => {
  const { seen, hit } = counter();
  for (const seed of seeds()) {
    const r = random(seed), canvas = { w: 60 + r.int(600), h: 60 + r.int(600) }, frame = randomFrame(r, { ...canvas, kind: 'png' }, { calm: true });
    const pic = PIC([r.int(canvas.w), r.int(canvas.h)], [40, 30]), [x, y] = pic.at, ring = [[x, y], [x + 40, y], [x + 40, y + 30]];
    const it = open(canvas, frame, { pic, on: SPOT(ring, [{ layer: 'pic', saw: doc.sawOf(pic), was: doc.matrixOf(pic) }]), free: SPOT(ring, [{ layer: 'photo', saw: { px: 'a'.repeat(64) }, was: [1, 0, 0, 1, 0, 0] }]) });
    const { desk, sight, docs } = it, why = say(seed, { canvas, frame }), plane = desk.plane();
    const by = geometry.offsetOnPlane(plane, [x, y, 40, 30]);
    assert.deepEqual(sight.ring(docs(), desk.layer('on')), by && ring.map((p) => [p[0] + by[0], p[1] + by[1]]), `${why}\n圈着小图`);
    const free = sight.ring(docs(), desk.layer('free')), all = ring.map((p) => geometry.toPlane(plane, p));
    for (const p of all) {
      if (!p || p[0] < 0 || p[1] < 0 || p[0] > plane.w || p[1] > plane.h) continue; // 离得太远的那一头会先切掉
      assert.ok(free.some((q) => Math.hypot(q[0] - p[0], q[1] - p[1]) < 1e-6), `${why}\n圈着照片：少了 ${p}`);
      hit('圈着照片');
    }

    it.put('layers/pic', { ...pic, at: [x + 9, y - 4] }); // 小图挪了，圈跟着
    const moved = geometry.offsetOnPlane(plane, [x + 9, y - 4, 40, 30]);
    assert.deepEqual(sight.ring(docs(), desk.layer('on')), moved && ring.map((p) => [p[0] + 9 + moved[0], p[1] - 4 + moved[1]]), `${why}\n小图挪了以后`);
    it.put('layers/pic', { ...pic, hidden: true });
    assert.deepEqual([sight.ring(docs(), desk.layer('on')), sight.idle(docs(), desk.layer('on'))], [free, '圈的「小黑」藏起来了'], `${why}\n停用了的照原处描`);
  }
  allHit(seen, 0);
});

/* ---- 手 ---- */

class Node {
  listeners = {};
  dataset = {};
  addEventListener(type, run) { this.listeners[type] = run; }
  removeEventListener() {}
  setPointerCapture() {}
  focus() {}
  getBoundingClientRect() { return { x: 0, y: 0 }; }
}
function hands(it) {
  const stage = new Node(), hints = [];
  const content = Object.assign(new Node(), { ownerDocument: { defaultView: new Node() } });
  const chrome = { motion: { tapped() {} }, state: { get: () => ({ away: false }) }, hint: (text) => hints.push(text) };
  const { stop } = connectHands({ ring: noRing, crop: { on: () => false }, desk: it.desk, chrome, content, stage, typing: { on: () => false }, turn: () => false, dismiss: () => false, leave: () => false });
  let clock = 0;
  const send = (type, [clientX, clientY]) => stage.listeners[type]({ type, button: 0, pointerId: 1, pointerType: 'mouse', clientX, clientY, timeStamp: clock });
  return {
    stop, hints,
    /** 一路经过的点，屏幕上的。`each` 每动一下叫一次。 */
    drag(points, each = () => {}) {
      clock += 5000;
      send('pointerdown', points[0]);
      for (const point of points.slice(1)) { send('pointermove', point); each(); }
      send('pointerup', points.at(-1));
    },
  };
}

test('拖一层：眼前跟着手走，松手不跳；记不下来的地方停在上一处；拖完选中的还是那一点', async () => {
  const { seen, hit } = counter();
  for (const seed of seeds()) {
    const r = random(seed), it = some(r), { desk, sight, camera, docs, acts } = it, why = say(seed, it), slack = slackOf(desk.plane()), id = r.pick(['pic', 'title']);
    const from = sight.anchor(docs(), desk.layer(id)), box = sight.box(docs(), id);
    if (!from) continue;
    const page = hands(it), { zoom } = camera.get(), start = camera.toScreen([(box[0] + box[2]) / 2, (box[1] + box[3]) / 2]), own = [3, 3];
    desk.hold({ picked: { id, p: own } });
    const corners = camera.boxToScreen(box);
    if (Math.min(corners[2] - corners[0], corners[3] - corners[1]) < 8) { page.stop(); continue; } // 太小，按着的是角
    const by = [r.int(400) - 200, r.int(400) - 200], [half, end] = [2, 1].map((k) => [start[0] + by[0] / k, start[1] + by[1] / k]);
    if (Math.hypot(...by) < 10) { page.stop(); continue; }
    let last = from;
    page.drag([start, half, end], () => {
      const now = sight.anchor(desk.docs(), desk.layer(id));
      if (desk.trial()) last = now;
    });
    await null;
    const want = [from[0] + by[0] / zoom, from[1] + by[1] / zoom], to = sight.atFor(docs(), desk.layer(id), want.map(Math.round));
    const now = sight.anchor(docs(), desk.layer(id));
    assert.deepEqual(now, last, `${why}\n松手跳了一下`);
    if (to) near(now, want, slack + 0.5, `${why}\n拖到`);
    hit('记不下来', to === null);
    hit('挪了', acts.some((one) => one.do === 'move'));
    assert.deepEqual(desk.hand.get().picked, { id, p: own }, why);
    page.stop();
  }
  allHit(seen, 2);
});

test('点一下选中：记的是那一层自己的那一点，画出来就在点的地方；一点都没点着的放下', () => {
  const { seen, hit } = counter();
  for (const seed of seeds()) {
    const r = random(seed), it = some(r), { desk, sight, camera, docs } = it, why = say(seed, it), { w, h } = desk.plane(), page = hands(it), at = [r.next() * w, r.next() * h];
    const [top] = sight.under(docs(), at, 0);
    page.drag([camera.toScreen(at)]);
    const { picked } = desk.hand.get();
    if (top !== undefined && picked.p) near(sight.toPlane(docs(), desk.layer(picked.id), picked.p), at, 1e-6, why);
    else if (top !== undefined) assert.deepEqual([picked.id, sight.toOwn(docs(), desk.layer(picked.id), at)], ['photo', null], `${why}\n选中了没记下那一点的，只能是照片上记不下的地方`);
    hit('选中照片', picked?.id === 'photo');
    hit('选中别的', picked !== null && picked.id !== 'photo');
    hit('放下', picked === null);
    page.stop();
  }
  allHit(seen, 3);
});

test('拉一个角：对面那个角钉在眼前不动，松手不跳', async () => {
  const { seen, hit } = counter();
  for (const seed of seeds()) {
    const r = random(seed), it = some(r), { desk, sight, camera, docs, acts } = it, why = say(seed, it), slack = slackOf(desk.plane());
    const box = sight.box(docs(), 'pic');
    if (!box) continue;
    const page = hands(it), at = r.int(4), corners = ([l, t, r, b]) => [[l, t], [r, t], [r, b], [l, b]];
    desk.hold({ picked: { id: 'pic', p: null } });
    const start = camera.toScreen(corners(box)[at]), fixed = corners(box)[(at + 2) % 4], out = [[-1, -1], [1, -1], [1, 1], [-1, 1]][at];
    let last = box;
    page.drag([start, [start[0] + out[0] * 30, start[1] + out[1] * 30], [start[0] + out[0] * 60, start[1] + out[1] * 60]], () => { if (desk.trial()) last = sight.box(desk.docs(), 'pic'); });
    await null;
    const now = sight.box(docs(), 'pic');
    assert.deepEqual(now, last, `${why}\n松手跳了一下`);
    if (acts.length === 0) { page.stop(); continue; }
    hit('拉大了', now[2] - now[0] > box[2] - box[0]);
    near(corners(now)[(at + 2) % 4], fixed, slack, `${why}\n对面的角`);
    page.stop();
  }
  allHit(seen, 100);
});

test('圈一块拖出一个框：记的是照片上的，都在画布里、不超过 200 点，画出来就在拖过的地方；拖在照片外面的说「圈大一点」', async () => {
  const { seen, hit } = counter();
  for (const seed of seeds()) {
    const r = random(seed), it = some(r), { desk, sight, camera, docs, canvas, said } = it, why = say(seed, it), { w, h, shot: [x, y, sw, sh] } = desk.plane(), page = ringOn(it);
    desk.hold({ tool: 'area' });
    const middle = [r.next() * w, r.next() * h], far = [5 + (r.next() * w) / 3, 5 + (r.next() * h) / 3];
    const [a, b] = [-1, 1].map((k) => camera.toScreen([middle[0] + far[0] * k, middle[1] + far[1] * k]));
    await page.drag([a, [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2], b]);
    const ring = page.draft.ring();
    hit('圈成了', ring !== null);
    hit('没圈成', ring === null);
    if (ring) {
      const { area } = ring;
      hit('存得成多边形', area !== null);
      assert.ok(area.length >= 3 && area.length <= 200 && area.flat().every(Number.isInteger) && area.every(([X, Y]) => X >= 0 && Y >= 0 && X <= canvas.w && Y <= canvas.h), `${why}
${JSON.stringify(area)}`);
      for (const [X, Y] of sight.loop(docs(), { type: 'polygon', points: area })) {
        // 记的是整数：差一个原图的点，在眼前放大了多少就许差多少。
        const on = sight.onPaper(docs(), [X, Y]) ?? [X, Y], off = [[1, 0], [-1, 0], [0, 1], [0, -1]].map(([i, j]) => geometry.toPlane(desk.plane(), [on[0] + i, on[1] + j])), slack = 2 + Math.max(...off.map((q) => (q ? Math.hypot(q[0] - X, q[1] - Y) : Infinity)));
        assert.ok(X >= x - slack && Y >= y - slack && X <= x + sw + slack && Y <= y + sh + slack && Math.abs(X - middle[0]) <= far[0] + slack && Math.abs(Y - middle[1]) <= far[1] + slack, `${why}
画在 ${[X, Y]}`);
      }
    } else assert.deepEqual([desk.hand.get().tool, said.at(-1)], ['area', '圈大一点'], why);
    page.stop();
  }
  allHit(seen, 20);
});

/* ---- 打字 ---- */

function element() {
  return Object.assign(new EventTarget(), {
    style: {}, dataset: {}, scrollTop: 0, scrollLeft: 0, clientWidth: 1000, clientHeight: 700, selectionEnd: 0,
    append() {}, remove() {}, before() {}, focus() {}, blur() {}, setAttribute() {}, setSelectionRange() {}, scrollTo() {}, getBoundingClientRect: () => ({ x: 0, y: 0, width: 1000, height: 700 }),
    getContext() {
      const ruler = { font: '', measureText: (t) => { const size = Number(/ ([\d.]+)px/.exec(ruler.font)[1]); return { width: (t.length * size) / 2, fontBoundingBoxAscent: size, fontBoundingBoxDescent: size / 5, actualBoundingBoxLeft: 0, actualBoundingBoxRight: (t.length * size) / 2, actualBoundingBoxAscent: size, actualBoundingBoxDescent: size / 5 }; } };
      return ruler;
    },
  });
}
async function typingOn(t, it) {
  const { createTyping } = await import('../vendor/open-artifacts/packages/image-editor/src/typing.ts');
  const boxes = [];
  for (const [name, value] of Object.entries({ window: new EventTarget(), document: { createElement: () => boxes[boxes.push(element()) - 1], hasFocus: () => true, activeElement: null } })) {
    const was = Object.getOwnPropertyDescriptor(globalThis, name);
    Object.defineProperty(globalThis, name, { configurable: true, writable: true, value });
    t.after(() => (was ? Object.defineProperty(globalThis, name, was) : delete globalThis[name]));
  }
  const typing = createTyping({ desk: it.desk, content: element(), before: element(), fonts: { need() {} }, pieces: { coarse: () => 1, fresh: () => false }, stage: { look: () => null, facts: () => ({ n: 1 }) }, changed() {}, again() {}, top: () => 0 });
  return { ...typing, write(text) { const box = boxes.findLast(({ className }) => className === 'im-edit'); box.value = text; box.dispatchEvent(new Event('input')); typing.tick(); } };
}

test('改字：打长了、打短了，看着还从原处起；只有位置要补的才带 offset，没裁过的一律不带', async (t) => {
  const { seen, hit } = counter();
  for (const seed of seeds()) {
    const r = random(seed), it = some(r), { desk, sight, docs, acts } = it, why = say(seed, it), slack = slackOf(desk.plane());
    const was = desk.layer('title'), from = sight.anchor(docs(), was);
    if (!from) continue;
    const typing = await typingOn(t, it);
    typing.begin('title', [3, 3]);
    typing.write(r.pick(['改成很长很长很长的一行', '短', '周末\n领养大集']));
    const box = typing.box();
    typing.end();
    const { do: did, set, offset } = acts.at(-1);
    assert.deepEqual([did, Object.keys(set)], ['set', ['text.t']], why);
    const now = sight.anchor(docs(), desk.layer('title')), to = sight.atFor(docs(), { ...was, text: { ...was.text, ...set, t: set['text.t'] } }, from);
    if (to) near(now, from, slack, `${why}\n从哪儿起`);
    hit('补了位置', offset !== undefined);
    if (!it.frame || desk.plane().key === null) assert.equal(offset, undefined, why);
    assert.ok(!offset || (offset.every(Number.isInteger) && offset.some((one) => one !== 0)), why);
    const align = was.text.align;
    if (align === 'left') assert.equal(box[0], from[0], why);
    typing.stop();
  }
  allHit(seen, 10);
});

/** 宽 1000、左右翻着的图，字在 100～200，改长到 200 宽；动作交出去了、还没落账，别人取消了翻转。`module`：落账的是哪一份 acts。 */
async function unflippedBeforeLanding(t, module) {
  const before = TEXT([100, 200], { t: '一二三四五六七八九十' }), it = open({ w: 1000, h: 600 }, { pose: { turn: 0, mirror: true } }, { title: before }), typing = await typingOn(t, it);
  typing.begin('title', [3, 3]);
  assert.deepEqual([typing.box()[0], typing.box()[2]], [800, 900], '翻着看，原图的 100～200 在右边');
  typing.write('一二三四五六七八九十'.repeat(2));
  assert.deepEqual([typing.box()[0], typing.box()[2]], [800, 1000], '眼前从原处往右长');
  typing.end();
  typing.stop();
  const sent = it.acts.at(-1), others = new Map(it.docs()).set('layers/title', before);
  others.delete('frame');
  const at = module(sent, others).get('layers/title').at;
  assert.deepEqual([sent.offset, at, at[0] + wordsOf({ text: { ...before.text, ...{ t: sent.set['text.t'] } } }).w], [[-100, 0], [0, 200], 200], '字在原图的 0～200：盖着的还是打字的人看到的那块');
}
test('打着字别人取消了翻转，落账前才到：挪的量是照原图说的，照样加上，字还盖着打字的人看到的那块', (t) => unflippedBeforeLanding(t, act));
test('模块照落账时的朝向把挪的量改号，上面这条得红', async (t) => {
  const bad = await another('acts.mjs', [['moved(renamed(now, setItems(action, now)), action.offset)', "moved(renamed(now, setItems(action, now, documents)), documents.get('frame')?.pose?.mirror ? action.offset : action.offset?.map((v) => -v))"]]);
  await reddens(() => unflippedBeforeLanding(t, bad.act), '改号');
});

test('加一行字：钉在点下去的那一处，打多长都不动；记不下是照片哪一点的地方说一句，不开打字框', async (t) => {
  const { seen, hit } = counter();
  for (const seed of seeds()) {
    const r = random(seed), it = some(r), { desk, sight, docs, acts, said } = it, why = say(seed, it), { w, h } = desk.plane(), slack = slackOf({ w, h });
    const typing = await typingOn(t, it), p = [r.next() * w, r.next() * h];
    typing.add(p);
    if (!typing.on()) {
      hit('太远');
      assert.deepEqual([said, acts], [['这一块离照片太远，放不了'], []], why);
      typing.stop();
      continue;
    }
    const at = typing.box();
    for (const words of ['加', '加的一行', '加的一行字打得很长很长']) typing.write(words);
    const [step] = it.hand().steps;
    assert.equal(step.do, 'add', why);
    const reach = sight.atFor(docs(), { ...step.data, at: [0, 0] }, [at[0], Math.round(at[1] + step.data.text.size * 1.05)]) !== null; // 长得中心出了记得下的地方，往照片那边让
    const shown = typing.box();
    if (reach) near([shown[0], 0], [at[0], 0], slack, `${why}\n打长了`);
    else assert.ok(shown[0] >= Math.min(at[0], -(shown[2] - shown[0]) / 2) - slack && shown[0] <= Math.max(at[0], w) + slack, `${why}\n飞到 ${shown}`);
    hit('打到记不下', !reach);
    typing.end();
    const { layer, data } = acts.at(-1);
    assert.deepEqual([layer, data.at], [step.layer, step.data.at], `${why}\n留的底和交的是同一步`);
    assert.ok(data.at.every(Number.isInteger), why);
    const landed = sight.anchor(docs(), desk.layer(layer));
    assert.equal(landed[0], shown[0], `${why}\n交了以后跳了`);
    hit('加上了');
    typing.stop();
  }
  allHit(seen);
});

/* ---- 批注 ---- */

const boundsOf = (ring) => [0, 1].flatMap((i) => Math.min(...ring.map((p) => p[i]))).concat([0, 1].map((i) => Math.max(...ring.map((p) => p[i]))));
/** 描线的那一头只给一圈点的：蒙版的在 image-area-keep.test.mjs。 */
const rimsOf = ({ sight }) => ({ loop: (docs, area) => { const ring = sight.loop(docs, area); return ring && [ring]; } });
const remarksOf = (it) => createRemarks({ scope: 'x', desk: it.desk, rims: rimsOf(it), caps: { comments: null, agent: null, links: null, history: null, proposals: null }, openPanel() {}, preview() {}, notify() {} });

test('批注记的是原图和那一层自己的坐标；换个裁法，标记还贴着照片上的同一处；落在裁掉的地方的停在右上角，说清楚', () => {
  const { seen, hit } = counter();
  for (const seed of seeds()) {
    const r = random(seed), it = some(r), { desk, sight, docs, canvas } = it, why = say(seed, it), remarks = remarksOf(it), p = it.spot();
    const place = remarks.placeOf({ layer: 'photo', p });
    assert.deepEqual([place.layer, place.p, place.at], ['photo', p, p], why);
    const anchor = JSON.stringify(place), check = (what) => {
      const plane = desk.plane(), on = geometry.toPlane(plane, p), [x, y, w, h] = plane.shot, { world, state } = remarks.spot(anchor);
      const shown = on && on[0] >= x && on[1] >= y && on[0] <= x + w && on[1] <= y + h;
      assert.equal(state, shown ? 'ok' : 'detached', `${why}\n${what}`);
      if (shown) near([world.x, world.y], on, 1e-6, `${why}\n${what}`);
      else assert.deepEqual([remarks.note(anchor), remarks.boxOf(anchor)], ['在裁掉的地方', null], `${why}\n${what}`);
      hit('露着', shown);
      hit('裁掉了', !shown);
    };
    check('记下时');
    for (const id of ['pic', 'title']) {
      const layer = desk.layer(id), said = remarks.placeOf({ layer: id, p: null });
      if (said.p === undefined) { hit('说不出是哪一点'); continue; }
      const own = sight.toPaper(docs(), layer, said.p);
      near(said.at, own, 1, `${why}\n${id} 记的 at`);
    }
    // 照片占的框照露着的算，伸到照片外面的空处不算。没点在哪的，挑的那一点在它里头靠右上。
    const box = sight.box(docs(), 'photo'), { box: want, slack } = visibleBox(canvas, it.frame), [sx, sy, sw, sh] = desk.plane().shot;
    assert.ok(box.every((v, i) => Math.abs(v - want[i]) <= slack), `${why}\n照片占 ${box}，该是 ${want}`);
    hit('框里有空处', [box[0] - sx, box[1] - sy, sx + sw - box[2], sy + sh - box[3]].some((v) => v > slack));
    const whole = remarks.placeOf({ layer: 'photo', p: null });
    if (whole.p) near(sight.onPlane(docs(), whole.p), [box[0] + (box[2] - box[0]) * 0.85, box[1] + (box[3] - box[1]) * 0.12], slackOf(desk.plane()) + 1, `${why}\n整张的`);
    it.put('frame', randomFrame(r, { ...canvas, kind: 'png' }, { calm: true }));
    check('又裁了一次');
    remarks.stop();
    desk.stop();
  }
  allHit(seen, 3);
});

test('圈着说的：圈跟着照片走，标记在眼前最靠右上的那个角；裁掉一部分的标记还在露着的里头，全裁掉的停右上角', () => {
  const { seen, hit } = counter();
  for (const seed of seeds()) {
    const r = random(seed), it = some(r), { desk, sight, docs, canvas } = it, why = say(seed, it), remarks = remarksOf(it), [x, y] = it.spot().map((v, i) => Math.min(v, [canvas.w, canvas.h][i] - 12));
    const area = [[x, y], [x + 12, y], [x + 12, y + 12], [x, y + 12]], loop = { type: 'polygon', points: area }, place = remarks.placeOf({ area: loop });
    if (!place) { hit('整圈都换不过去'); remarks.stop(); desk.stop(); continue; }
    assert.deepEqual([place.layer, place.area.points, place.p], ['photo', area, place.at], why);
    const eye = area.map((p) => sight.onPlane(docs(), p)).filter(Boolean), far = sight.onPlane(docs(), place.p);
    assert.ok(eye.every(([u, v]) => u - v <= far[0] - far[1] + 1e-6), `${why}\n记的不是眼前最靠右上的那一点`);
    const anchor = JSON.stringify(place), ring = sight.loop(docs(), loop);
    assert.deepEqual([remarks.ring(anchor), remarks.areaOf(anchor)], [ring && boundsOf(ring), loop], why);
    const { world, state } = remarks.spot(anchor), [X, Y, w, h] = desk.plane().shot;
    const [l, t, R, b] = ring ? [Math.min(...ring.map((p) => p[0])), Math.min(...ring.map((p) => p[1])), Math.max(...ring.map((p) => p[0])), Math.max(...ring.map((p) => p[1]))] : [];
    const gone = !ring || R <= X || b <= Y || l >= X + w || t >= Y + h;
    assert.equal(state, gone ? 'detached' : 'ok', why);
    hit('全裁掉了', gone);
    hit('露着', !gone);
    if (!gone) {
      assert.ok(world.x >= X && world.y >= Y && world.x <= X + w && world.y <= Y + h, `${why}\n标记 ${JSON.stringify(world)}`);
      if (l >= X && t >= Y && R <= X + w && b <= Y + h) assert.ok(ring.every(([u, v]) => u - v <= world.x - world.y + 1e-6), `${why}\n不是最靠右上的`);
    }
    remarks.stop();
    desk.stop();
  }
  delete seen['整圈都换不过去']; // 罕见，碰到了不出错就行
  allHit(seen, 3);
});

/* ---- 焦点 ---- */

test('看着哪儿报的是原图的数；只看着加的边的报零大小；没裁过的和从前一样', async () => {
  const { connectFocus } = await load('image-editor/src/focus');
  const { seen, hit } = counter();
  for (const seed of seeds()) {
    const r = random(seed), it = some(r), { desk, camera, sight, docs, canvas } = it, why = say(seed, it), plane = desk.plane();
    camera.zoomTo(camera.get().zoom * (1 + r.next() * 6), [r.next() * 1000, r.next() * 700]);
    let look;
    const focus = connectFocus({
      desk, focus: { watch: (sample) => { look = sample; return { stop() {}, moved() {} }; } }, content: { clientWidth: 1000, clientHeight: 700, addEventListener() {}, removeEventListener() {} },
      layer: null, placeOf: () => null, old: () => null, blank: () => null, painted: () => true, away: () => false, shown: () => true, fresh: () => true, trying: () => null, typing: () => null, stay: () => null, onPage: (box) => box,
    });
    const { x, y, w, h, ids } = look().seeing;
    assert.ok([x, y, w, h].every(Number.isInteger) && x >= 0 && y >= 0 && w >= 0 && h >= 0 && x + w <= canvas.w && y + h <= canvas.h, `${why}\n${[x, y, w, h]}`);
    const [a, b] = [camera.fromScreen([0, 0]), camera.fromScreen([1000, 700])];
    const [L, T, R, B] = [Math.max(0, Math.round(a[0])), Math.max(0, Math.round(a[1])), Math.min(plane.w, Math.round(b[0])), Math.min(plane.h, Math.round(b[1]))];
    if (!it.frame) assert.deepEqual([x, y, w, h], [L, T, R - L, B - T], why);
    // 露着的照片上随便一点，都在报的那一块里。
    const [sx, sy, sw, sh] = plane.shot, near0 = [Math.max(L, sx) + r.next() * Math.max(0, Math.min(R, sx + sw) - Math.max(L, sx)), Math.max(T, sy) + r.next() * Math.max(0, Math.min(B, sy + sh) - Math.max(T, sy))];
    const on = sight.toOwn(docs(), desk.layer('photo'), near0), real = on && on[0] >= 0 && on[1] >= 0 && on[0] <= canvas.w && on[1] <= canvas.h && near0[0] > L && near0[0] < R && near0[1] > T && near0[1] < B && near0[0] > sx && near0[0] < sx + sw && near0[1] > sy && near0[1] < sy + sh;
    hit('看得见照片', Boolean(real) && w > 0);
    hit('只看着边', w === 0);
    if (real && w > 0) assert.ok(on[0] >= x - 1 && on[0] <= x + w + 1 && on[1] >= y - 1 && on[1] <= y + h + 1, `${why}\n看得见 ${on}，报的是 ${[x, y, w, h]}`);
    for (const id of ['pic', 'title']) {
      const box = sight.box(docs(), id);
      assert.equal(ids.includes(id), box !== null && box[0] < R && box[2] > L && box[1] < B && box[3] > T, `${why}\n${id}`);
    }
    focus.stop();
    desk.stop();
  }
  allHit(seen, 3);
});

/* ---- 别的 ---- */

test('裁剪撤不回去的说得出是哪几样；编号正好叫 frame 的图层照图层说', () => {
  const undone = (item, by = 'agent') => ({ done: false, say: null, skipped: [{ layer: 'frame', item, by, why: '后来又改过' }] });
  const named = () => ({ name: '相框', kind: 'picture' });
  assert.equal(stuck(undone('box'), '撤', () => null), '撤不了：助手后来又改过「裁剪」的裁剪的框');
  assert.equal(stuck(undone('size', 'person'), '重做', () => null), '重做不了：后来又改过「裁剪」的成品大小');
  assert.equal(stuck(undone('pad'), '撤', named), '撤不了：助手后来又改过「裁剪」的加的边');
  assert.equal(stuck(undone('size'), '撤', named), '撤不了：助手后来又改过「相框」的大小');
  assert.equal(stuck(undone('at'), '撤', named), '撤不了：助手后来又改过「相框」的位置');
});

test('「下面是谁」那颗按钮：画出来以后裁法换了（按钮没重做），点下去记的还是画面上同一处', () => {
  const { seen, hit } = counter();
  for (const seed of seeds()) {
    const r = random(seed), it = some(r), { desk, docs, canvas, put } = it, why = say(seed, it);
    const id = r.pick(['pic', 'title']), p = [1 + r.int(10), 1 + r.int(10)];
    desk.hold({ picked: { id, p } });
    let selection = null, painted = 0;
    const draw = connectSelection({ ring: () => null,
      chrome: { layout: { get: () => ({ wide: true }) }, selection(next) { selection = next; painted += 1; }, moved() {} },
      desk, content: {}, pins: () => [], say() {}, typing: () => false, panel: () => null, tune() {}, props() {}, propsShown: () => false, crop() {}, tone() {}, spot() {},
    });
    draw();
    const button = () => selection?.tools.flat().find((one) => one.id === 'other');
    if (!button()) continue;
    put('frame', randomFrame(r, { ...canvas, kind: 'png' }, { calm: true }));
    const before = painted;
    draw();
    const other = button();
    if (!other) continue;
    hit('按钮没重做', painted === before);
    const at = desk.sight.toPlane(docs(), desk.layer(id), p);
    other.run();
    const { picked } = desk.hand.get();
    assert.notEqual(picked.id, id, why);
    assert.deepEqual(picked.p, at && desk.sight.toOwn(docs(), desk.layer(picked.id), at), `${why}\n选着 ${id} 的 ${p}，换到下面的 ${picked.id}`);
    hit('下面是照片', picked.id === 'photo');
  }
  allHit(seen, 10);
});

test('特别长的图，记不下坐标的远处也点得中照片：点没点中只看在不在照片里', () => {
  // 一条 100 × 300,000 的长图，25 万往下的点超出了能记的 ±200,000；横过来放也一样。
  for (const [frame, inside, outside] of [
    [undefined, [30, 250_000], [30, 300_001]],
    [{ pose: { turn: 1 } }, [50_000, 30], [-1, 30]],
  ]) {
    const { desk, sight, docs } = open({ w: 100, h: 300_000 }, frame, {});
    assert.deepEqual([desk.under(inside), sight.under(docs(), outside, 0)], [['photo'], []], JSON.stringify(frame ?? null));
    assert.equal(sight.toOwn(docs(), desk.layer('photo'), inside), null, '那一点记不下来');
  }
});
