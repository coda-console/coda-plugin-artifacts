// 裁过、转过、加过边的图上「点在哪」：眼前点的、拖的、圈的、打的，和记进文件的对得上；记进文件的再画出来，还在眼前那一处。
// 桌面、镜头、手、打字、批注、焦点都是真的，裁法随机（support/frame-rounds.mjs）；像素、页面元素、模块是假的。
import assert from 'node:assert/strict';
import test from 'node:test';
import * as core from '../plugin/lib/image/core.mjs';
import * as doc from '../plugin/lib/image/doc.mjs';
import * as geometry from '../plugin/lib/image/frame.mjs';
import * as scene from '../plugin/lib/image/scene.mjs';
import { createCamera } from '../vendor/open-artifacts/packages/image-editor/src/camera.ts';
import { stuck, withValues, createDesk } from '../vendor/open-artifacts/packages/image-editor/src/desk.ts';
import { createSight } from '../vendor/open-artifacts/packages/image-editor/src/sight.ts';
import { editorSource } from './support/editor.mjs';
import { allHit, counter, randomFrame } from './support/frame-rounds.mjs';
import { random } from './support/random.mjs';

const FROM = 1_004_001, SEEDS = Number(process.env.FRAMED_SEEDS ?? 300);
const seeds = (count = SEEDS) => Array.from({ length: count }, (_, i) => FROM + i);
const load = editorSource({
  'editor-kit/src/collab/restore-points': 'export const createRestorePoints = () => ({ reset() {}, useItems: () => [] }), useRestoreItems = () => [], forgetRestorePoints = () => {};',
  'editor-kit/src/focus/index': 'export const createPointed = (_focus, parts) => ({ parts, stop() {}, moved() {}, dismiss() {} }); export const made = []; export const createWorking = (_focus, parts) => { made.push(parts); return { stop() {}, moved() {} }; };',
});
const { connectHands } = await load('image-editor/src/hands');

/** 字不缩时占多大：一个字 20 宽。后台量的和页面量的是同一个数。 */
const wordsOf = ({ text: { t, size, align } }) => {
  const w = Math.round((t.length * size) / 2);
  return { at: [align === 'left' ? 0 : align === 'right' ? -w : -Math.round(w / 2), -size], w, h: Math.round(size * 1.2) };
};
const solid = (w, h) => ({ w, h, at: [0, 0], data: new Uint8Array(w * h * 4).fill(255) });
const held = (layer) => {
  if (layer.kind === 'text') {
    const full = wordsOf(layer);
    return { n: 1, key: '', ink: [0, 0, full.w, full.h], block: { ...solid(full.w, full.h), at: full.at }, same: true, full };
  }
  const [w, h] = layer.size;
  return { n: 1, key: '', ink: [0, 0, w, h], block: solid(w, h), same: true, full: { at: [0, 0], w, h } };
};
const PIC = (at, size, more = {}) => ({ kind: 'picture', name: '小黑', by: 'person', place: { in: null, ord: '5' }, px: 'c'.repeat(64), of: [size[0] * 2, size[1] * 2], at, size, ...more });
const TEXT = (at, more = {}) => ({ kind: 'text', name: '标题', by: 'person', place: { in: null, ord: '6' }, at, text: { t: '周末领养', size: 20, weight: 700, color: '#ff2200', align: 'left', line: 1.3, ...more } });
const SPOT = (points, about) => ({ kind: 'adjust', name: '圈的一块', by: 'person', place: { in: null, ord: '7' }, adjust: { type: 'tone', light: 10 }, area: { type: 'polygon', points, feather: 10, about } });
const slackOf = ({ w, h }) => Math.max(2, w / 200, h / 200) + 1e-6;
const near = (a, b, slack, why) => assert.ok(a && b && Math.abs(a[0] - b[0]) <= slack && Math.abs(a[1] - b[1]) <= slack, `${why}：${a} 该是 ${b}`);

/** 一张图：`act` 照模块的规矩改（`offset` 加到 `at` 上），当场生效。 */
function open(canvas, frame, layers) {
  let docs = new Map([
    ['canvas', { v: 1, src: 'a'.repeat(64), kind: 'png', space: 'srgb', ...canvas }],
    ['layers/photo', { kind: 'photo', name: '照片', by: 'file', place: { in: null, ord: '1' }, px: 'a'.repeat(64) }],
    ...(frame ? [['frame', frame]] : []), ...Object.entries(layers).map(([id, layer]) => [`layers/${id}`, layer]),
  ]);
  const [acts, said, watchers] = [[], [], new Set()];
  let hand;
  const tell = () => { for (const watcher of [...watchers]) watcher({}); };
  const capability = {
    code: { doc, core, scene, frame: geometry }, page: 'p-one', ready: () => true, readOnly: () => null, docs: () => docs, version: () => 1, caughtUp: () => true,
    steps: () => ({ undo: null, redo: null }), inHand: (look) => { hand = look; return () => {}; }, onChange: (watcher) => { watchers.add(watcher); return () => watchers.delete(watcher); },
    async act(action) {
      acts.push(structuredClone(action));
      const path = `layers/${action.layer}`, was = docs.get(path);
      if (action.do === 'add') docs = new Map(docs).set(path, { by: 'person', place: { in: null, ord: '9' }, ...action.data });
      else {
        const next = withValues(was, action.do === 'move' ? { at: action.to } : action.set);
        docs = new Map(docs).set(path, action.offset ? { ...next, at: next.at.map((one, i) => one + action.offset[i]) } : next);
      }
      tell();
      return { version: 2 };
    },
  };
  const sight = createSight(capability.code, { held });
  let desk;
  const camera = createCamera({ paper: () => desk.plane(), room: () => ({ w: 1000, h: 700, top: 50, bottom: 60, side: 10 }) });
  desk = createDesk({ layers: capability, sight, camera, touch: false, say: (text) => said.push(text), changed() {} });
  camera.fit();
  return { desk, sight, camera, acts, said, capability, hand: () => hand(), docs: () => docs, put: (path, data) => { docs = new Map(docs).set(path, data); tell(); } };
}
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
      const within = p[0] >= x && p[1] >= y && p[0] < x + sw && p[1] < y + sh, real = on && on[0] >= 0 && on[1] >= 0 && on[0] < canvas.w && on[1] < canvas.h;
      assert.equal(got, Boolean(within && real), `${why}\n${p}`);
      hit('点中照片', got);
      hit('点在边上', !within);
      hit('框里没照片的地方', within && !real);
      if (got) near(geometry.toPlane(desk.plane(), on), p, 1e-6, why);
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
  const stop = connectHands({ desk: it.desk, chrome, content, stage, typing: { on: () => false }, turn: () => false, dismiss: () => false, leave: () => false });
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
    if (top !== undefined) near(sight.toPlane(docs(), desk.layer(picked.id), picked.p), at, 1e-6, why);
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

test('圈一块：记的是照片上的，都在画布里、不超过 200 点，画出来就在圈过的地方；全圈在加的边上的说「圈大一点」', () => {
  const { seen, hit } = counter();
  for (const seed of seeds()) {
    const r = random(seed), it = some(r), { desk, sight, camera, docs, canvas } = it, why = say(seed, it), { w, h, shot: [x, y, sw, sh] } = desk.plane(), page = hands(it);
    desk.hold({ tool: 'area' });
    const middle = [r.next() * w, r.next() * h], far = [5 + (r.next() * w) / 3, 5 + (r.next() * h) / 3];
    const wild = r.int(2) ? 1 : 0.6 + r.next() * 0.3;
    const points = Array.from({ length: 160 }, (_, i) => { const k = i % 2 ? wild : 1; return [middle[0] + Math.cos(i / 25.5) * far[0] * k, middle[1] + Math.sin(i / 25.5) * far[1] * k]; });
    page.drag(points.map(camera.toScreen));
    const { area, tool } = desk.hand.get();
    hit('圈成了', area !== null);
    hit('没圈成', area === null);
    if (area) {
      assert.ok(area.length >= 3 && area.length <= 200 && area.flat().every(Number.isInteger) && area.every(([X, Y]) => X >= 0 && Y >= 0 && X <= canvas.w && Y <= canvas.h), `${why}\n${JSON.stringify(area)}`);
      const back = sight.loop(docs(), area);
      for (const [X, Y] of back) {
        // 记的是整数：差一个原图的点，在眼前放大了多少就许差多少。
        const on = sight.onPaper(docs(), [X, Y]) ?? [X, Y], off = [[1, 0], [-1, 0], [0, 1], [0, -1]].map(([i, j]) => geometry.toPlane(desk.plane(), [on[0] + i, on[1] + j])), slack = 2 + Math.max(...off.map((q) => (q ? Math.hypot(q[0] - X, q[1] - Y) : Infinity)));
        assert.ok(X >= x - slack && Y >= y - slack && X <= x + sw + slack && Y <= y + sh + slack && Math.abs(X - middle[0]) <= far[0] + slack && Math.abs(Y - middle[1]) <= far[1] + slack, `${why}\n画在 ${[X, Y]}`);
      }
    } else assert.deepEqual([tool, page.hints.at(-1)], ['area', '圈大一点'], why);
    page.stop();
  }
  allHit(seen, 20);
});

test('来回划过一条窄照片：切出来的点比给的多，记下来还是不超过 200 个', () => {
  const it = open({ w: 100, h: 600 }, { pad: [0, 200, 0, 200] }, {}), page = hands(it), { w } = it.desk.plane();
  it.desk.hold({ tool: 'area' });
  page.drag(Array.from({ length: 118 }, (_, i) => it.camera.toScreen([i % 2 ? w - 50 : 50, 10 + i * 5])));
  const { area } = it.desk.hand.get();
  assert.ok(area.length > 60 && area.length <= 200, String(area.length));
  page.stop();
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

const { createRemarks } = await load('image-editor/src/remarks');
const remarksOf = (it) => createRemarks({ scope: 'x', desk: it.desk, caps: { comments: null, agent: null, links: null, history: null, proposals: null }, openPanel() {}, preview() {}, notify() {} });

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
    // 没点在哪的：挑的那一点露着。
    const whole = remarks.placeOf({ layer: 'photo', p: null });
    if (whole.p) near(sight.onPlane(docs(), whole.p), [desk.plane().shot[0] + desk.plane().shot[2] * 0.85, desk.plane().shot[1] + desk.plane().shot[3] * 0.12], slackOf(desk.plane()) + 1, `${why}\n整张的`);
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
    const area = [[x, y], [x + 12, y], [x + 12, y + 12], [x, y + 12]], place = remarks.placeOf({ area });
    if (!place) { hit('整圈都换不过去'); remarks.stop(); desk.stop(); continue; }
    assert.deepEqual([place.layer, place.area.points, place.p], ['photo', area, place.at], why);
    const eye = area.map((p) => sight.onPlane(docs(), p)).filter(Boolean), far = sight.onPlane(docs(), place.p);
    assert.ok(eye.every(([u, v]) => u - v <= far[0] - far[1] + 1e-6), `${why}\n记的不是眼前最靠右上的那一点`);
    const anchor = JSON.stringify(place), ring = remarks.ring(anchor);
    assert.deepEqual([ring, remarks.areaOf(anchor)], [sight.loop(docs(), area), area], why);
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
