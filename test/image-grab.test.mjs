// 手上的一下（desk.ts 的 grab）：从按下到松手只有一份，撤销、换图、离开、别的手都收得掉它；收掉以后余下的移动、松手都不算。
// 桌面、裁剪、几何、手都是真的，图层是假的一份（会撤销）。真的指针、真的面板在浏览器台子里看（image-steps-crop.mjs）。
import assert from 'node:assert/strict';
import test from 'node:test';
import { createCrop } from '../vendor/open-artifacts/packages/image-editor/src/crop.ts';
import { createCropHands } from '../vendor/open-artifacts/packages/image-editor/src/crop-hands.ts';
import { connectHands } from '../vendor/open-artifacts/packages/image-editor/src/hands.ts';
import { mountRuler } from '../vendor/open-artifacts/packages/image-editor/src/ruler.ts';
import { FRAME } from '../vendor/open-artifacts/packages/image-editor/src/sight.ts';
import { noRing } from './support/image-ring.mjs';
import { editorSource } from './support/editor.mjs';
import { open, PIC } from './support/picture-desk.mjs';

const CANVAS = { w: 1600, h: 1200 };
const BOX = { at: [400, 300], size: [800, 600], tilt: 0 };
const dragged = () => import('../vendor/open-artifacts/packages/image-editor/src/drag.ts');

/** 一个听得到事件的假元素。 */
class Node {
  listeners = {};
  dataset = {};
  style = {};
  hidden = false;
  addEventListener(type, run) { this.listeners[type] = run; }
  removeEventListener() {}
  setPointerCapture() {}
  setAttribute() {}
  append() {}
  remove() {}
  focus() {}
  getBoundingClientRect() { return { x: 0, y: 0 }; }
}

/** 一张图，外加模块那样的撤销：一步一步退回去。`cropping`：进了裁剪。 */
function page({ frame = { box: BOX }, layers = {}, cropping = true } = {}) {
  const it = open(CANVAS, frame, layers);
  const { desk, capability, put, docs, acts } = it;
  const past = [], act = capability.act;
  capability.steps = () => ({ undo: past.length > 0 ? {} : null, redo: null });
  capability.act = (action) => {
    if (action.do !== 'undo') {
      past.push(docs());
      return act(action);
    }
    acts.push(action);
    const was = past.pop();
    for (const path of new Set([...was.keys(), ...docs().keys()])) if (was.get(path) !== docs().get(path)) put(path, was.get(path));
    return Promise.resolve({ version: 3 });
  };
  const crop = createCrop({ desk, pieces: { cropping() {} }, small: () => null });
  desk.onChange(() => crop.follow());
  if (cropping) crop.enter();
  const cropHands = createCropHands(crop, desk);
  const [stage, content, win, tapped] = [new Node(), new Node(), new Node(), []];
  content.ownerDocument = { defaultView: win };
  const chrome = { motion: { tapped: () => tapped.push(1) }, state: { get: () => ({ away: false }) }, hint() {} };
  connectHands({ ring: noRing, desk, chrome, content, stage, typing: { on: () => false, add() {}, begin() {} }, turn: () => false, dismiss: () => false, leave: () => false, crop: { on: crop.on, hands: cropHands } });
  const send = (type, [clientX, clientY], pointerId = 1) => stage.listeners[type]({ type, button: 0, pointerId, pointerType: 'mouse', clientX, clientY, timeStamp: 0, shiftKey: false, altKey: false });
  const key = (name, more = {}) => {
    const event = { key: name, defaultPrevented: false, composedPath: () => [{}], preventDefault() { this.defaultPrevented = true; }, ...more };
    win.listeners.keydown(event);
    return event.defaultPrevented;
  };
  return { ...it, crop, cropHands, send, key, tapped, undo: () => key('z', { metaKey: true }), dos: () => acts.map(({ do: what }) => what), frame: () => docs().get('frame') };
}

/** 尺子，DOM 是小替身。 */
function rulerOn({ desk, crop }) {
  const [dial, zero, held] = [new Node(), new Node(), []];
  const nodes = { output: new Node(), button: zero, '.im-rule-dial': dial, svg: new Node() };
  const host = { ownerDocument: { createElement: () => Object.assign(new Node(), { querySelector: (what) => nodes[what] }) }, append() {} };
  const stop = mountRuler({ touch: true, head: true, get: () => crop.look().tilt, to: crop.tilt, done: crop.done, grab: crop.grab, held: (on) => held.push(on), subscribe: () => () => {} })(host);
  const send = (type, x, pointerId = 1) => dial.listeners[type]({ type, button: 0, pointerId, clientX: x, preventDefault() {}, stopPropagation() {} });
  return { send, stop, held, key: (name) => dial.listeners.keydown({ key: name, preventDefault() {}, stopPropagation() {} }) };
}

/** 画面上的几只手：从哪儿按下、怎么走、文档里看哪儿。 */
const HANDS = {
  拖角: { set: () => page(), at: (it) => it.camera.boxToScreen(it.crop.rect()).slice(2), by: [-60, -50], seen: (it) => it.frame() },
  拖边: { set: () => page(), at: (it) => { const [l, , r, b] = it.camera.boxToScreen(it.crop.rect()); return [(l + r) / 2, b]; }, by: [0, -50], seen: (it) => it.frame() },
  拖框: { set: () => page(), at: (it) => it.camera.middle(), by: [-40, -30], seen: (it) => it.frame() },
  挪一层: { set: () => picked(), at: (it) => it.camera.toScreen([400, 350]), by: [50, 40], seen: (it) => it.docs().get('layers/pic') },
  拉一层的角: { set: () => picked(), at: (it) => it.camera.toScreen([500, 400]), by: [50, 40], seen: (it) => it.docs().get('layers/pic') },
};
function picked() {
  const it = page({ frame: null, layers: { pic: PIC([300, 300], [200, 100]) }, cropping: false });
  it.desk.hold({ picked: { id: 'pic', p: [10, 10] } });
  return it;
}
const plus = ([x, y], [dx, dy], k = 1) => [x + dx * k, y + dy * k];

for (const [name, { set, at, by, seen }] of Object.entries(HANDS)) {
  test(`${name}：拖到一半撤销，拖到这里的先算一步再退掉；手还按着也不再动，松手不多写`, () => {
    const it = set(), was = seen(it), from = at(it);
    it.send('pointerdown', from);
    it.send('pointermove', plus(from, by));
    assert.ok(it.desk.trial()?.held);
    it.undo();
    assert.equal(it.desk.trial(), null);
    it.send('pointermove', plus(from, by, 1.5));
    assert.equal(it.desk.trial(), null, '余下的移动不算');
    it.send('pointerup', plus(from, by, 1.5));
    assert.equal(it.dos().length, 2);
    assert.equal(it.dos()[1], 'undo');
    assert.deepEqual(seen(it), was);
    assert.equal(it.desk.busy(), false);
    // 下一下照常。
    const again = at(it);
    it.send('pointerdown', again);
    it.send('pointermove', plus(again, by));
    it.send('pointerup', plus(again, by));
    assert.equal(it.dos().length, 3);
    assert.notDeepEqual(seen(it), was);
  });
  test(`${name}：按下还没动就撤销，这一下也不再算`, () => {
    const it = set(), from = at(it);
    it.send('pointerdown', from);
    it.undo();
    it.send('pointermove', plus(from, by));
    it.send('pointerup', plus(from, by));
    assert.deepEqual([it.dos(), it.desk.trial()], [[], null]);
  });
  for (const [how, end] of Object.entries({
    系统取消: (it, to) => it.send('pointercancel', to),
    第二根手指: (it, to) => { it.send('pointerdown', [20, 60], 2); it.send('pointermove', plus(to, by)); it.send('pointerup', to); it.send('pointerup', [20, 60], 2); },
    Esc: (it, to) => { assert.ok(it.key('Escape')); it.send('pointermove', plus(to, by)); it.send('pointerup', to); },
  })) test(`${name}：${how}，不要这一下，什么都没变`, () => {
    const it = set(), was = seen(it), from = at(it), view = JSON.stringify(it.camera.get()), on = it.crop.on(), hand = JSON.stringify(it.desk.hand.get().picked);
    it.send('pointerdown', from);
    it.send('pointermove', plus(from, by));
    end(it, plus(from, by));
    assert.deepEqual([it.dos(), it.desk.trial(), it.desk.busy(), it.crop.state.get().holding], [[], null, false, null]);
    assert.equal(seen(it), was);
    assert.equal(it.crop.on(), on, 'Esc 不往下走到离开');
    assert.equal(JSON.stringify(it.desk.hand.get().picked), hand, '选中的还选着');
    if (how !== '第二根手指') assert.equal(JSON.stringify(it.camera.get()), view, '框和照片都回到原处');
  });
  test(`${name}：点一下、松手，一步都不多`, () => {
    const it = set(), from = at(it);
    it.send('pointerdown', from);
    it.send('pointerup', from);
    assert.deepEqual([it.dos(), it.desk.busy()], [[], false]);
  });
}

test('按着时换了一张图、那一层被别处删了：这一下没了，试着的不要', () => {
  for (const name of ['拖角', '挪一层']) {
    const { set, at, by } = HANDS[name];
    const it = set(), from = at(it);
    it.send('pointerdown', from);
    it.send('pointermove', plus(from, by));
    if (name === '拖角') it.put('canvas', { ...it.docs().get('canvas'), src: 'b'.repeat(64) });
    else it.put('layers/pic', undefined);
    assert.equal(it.desk.trial(), null, name);
    it.send('pointermove', plus(from, by, 1.5));
    it.send('pointerup', plus(from, by, 1.5));
    assert.deepEqual([it.dos(), it.desk.trial(), it.desk.busy()], [[], null, false], name);
  }
});

test('按下还没动，那一层被别处删了又放回来（同一个编号）：手上的一下早就没了，不去挪新来的那一层', () => {
  for (const name of ['挪一层', '拉一层的角']) {
    const { set, at, by, seen } = HANDS[name];
    const it = set(), from = at(it), layer = seen(it);
    it.send('pointerdown', from);
    it.put('layers/pic', undefined);
    it.put('layers/pic', layer);
    it.send('pointermove', plus(from, by));
    assert.equal(it.desk.trial(), null, name);
    it.send('pointerup', plus(from, by));
    assert.deepEqual([it.dos(), it.desk.busy(), seen(it)], [[], false, layer], name);
  }
});

test('一根手指在框外拖着画面，另一根拖着尺子：画面那根怎么松开都不动尺子那一下', () => {
  const [spot, by] = [[20, 60], [30, 20]];
  for (const [how, end] of Object.entries({
    松开: (it) => it.send('pointerup', plus(spot, by), 7),
    系统取消: (it) => it.send('pointercancel', plus(spot, by), 7),
    又来一根: (it) => { it.send('pointerdown', [40, 80], 8); it.send('pointerup', [40, 80], 8); it.send('pointerup', plus(spot, by), 7); },
  })) {
    const it = page(), ruler = rulerOn(it), view = JSON.stringify(it.camera.get());
    it.send('pointerdown', spot, 7);
    ruler.send('pointerdown', 0);
    ruler.send('pointermove', -120);
    it.send('pointermove', plus(spot, by), 7);
    assert.notEqual(JSON.stringify(it.camera.get()), view, '拖着画面');
    end(it);
    assert.deepEqual([it.dos(), it.crop.look().tilt, it.desk.trial()?.held, ruler.held], [[], 12, true, [true]], how);
    ruler.send('pointercancel', -120);
    assert.deepEqual([it.dos(), it.desk.trial(), it.desk.busy(), it.frame().box], [[], null, false, BOX], `${how}：尺子那一下不要了，什么都没写`);
  }
});

test('拖角被撤销收掉，账一样记：换了大小的，「自己填」的两个数不再算数，往后从眼前这个框算', () => {
  for (const end of [(it) => it.undo(), (it) => it.desk.settle()]) {
    const it = page({ frame: null });
    it.crop.tilt(10, true);
    it.crop.done();
    it.crop.own(0, 3);
    assert.deepEqual(it.crop.state.get().own, [3, null]);
    const from = HANDS.拖角.at(it);
    it.send('pointerdown', from);
    it.send('pointermove', plus(from, [-80, -20]));
    end(it);
    assert.deepEqual([it.crop.state.get().own, it.crop.state.get().holding], [[null, null], null]);
  }
});

test('四角拉正、照着画线：撤销、取消、第二指、Esc 都收得掉手上的一下，工具还开着', () => {
  const quadAt = (it) => it.camera.toScreen(it.desk.sight.onPlane(it.desk.docs(), it.crop.state.get().quad[0]));
  const ends = {
    撤销: (it) => it.undo(), 取消: (it, to) => it.send('pointercancel', to), 第二指: (it) => it.send('pointerdown', [20, 60], 2), Esc: (it) => it.key('Escape'),
  };
  for (const [how, end] of Object.entries(ends)) {
    const quad = page();
    quad.crop.quad();
    const first = JSON.stringify(quad.crop.state.get().quad), from = quadAt(quad);
    quad.send('pointerdown', from);
    quad.send('pointermove', plus(from, [60, 50]));
    assert.notEqual(JSON.stringify(quad.crop.state.get().quad), first);
    end(quad, plus(from, [60, 50]));
    const now = JSON.stringify(quad.crop.state.get().quad);
    assert.equal(now === first, how !== '撤销', `${how}：撤销是拖到这里为止，别的是退回去`);
    quad.send('pointermove', plus(from, [90, 90]));
    quad.send('pointerup', plus(from, [90, 90]));
    assert.deepEqual([JSON.stringify(quad.crop.state.get().quad), quad.crop.state.get().tool, quad.crop.state.get().holding, quad.acts, quad.desk.busy() && how !== '第二指'], [now, 'quad', null, [], false], how);
    const line = page();
    line.crop.line();
    const at = line.camera.middle();
    line.send('pointerdown', at);
    line.send('pointermove', plus(at, [90, 10]));
    assert.ok(line.crop.state.get().line);
    end(line, plus(at, [90, 10]));
    line.send('pointermove', plus(at, [120, 20]));
    line.send('pointerup', plus(at, [120, 20]));
    assert.deepEqual([line.crop.state.get().line, line.crop.state.get().tool, line.crop.state.get().holding, line.acts], [null, 'line', null, []], how);
  }
  // 好好画完的照旧摆平。
  const it = page();
  it.crop.line();
  const at = it.camera.middle();
  it.send('pointerdown', at);
  it.send('pointermove', plus(at, [100, 10]));
  it.send('pointerup', plus(at, [100, 10]));
  assert.deepEqual([it.dos(), it.crop.state.get().tool], [['frame'], null]);
});

test('尺子：拖到一半撤销、系统取消、Esc、又来一根手指、卸载', () => {
  const start = () => {
    const it = page(), ruler = rulerOn(it);
    ruler.send('pointerdown', 0);
    ruler.send('pointermove', -50);
    assert.deepEqual([it.crop.look().tilt, ruler.held], [5, [true]]);
    return { it, ruler };
  };
  {
    const { it, ruler } = start();
    it.undo();
    assert.deepEqual([it.dos(), ruler.held], [['frame', 'undo'], [true, false]], '外框不再让开');
    ruler.send('pointermove', -90);
    ruler.send('pointerup', -90);
    assert.deepEqual([it.dos(), it.desk.trial(), it.frame()], [['frame', 'undo'], null, { box: BOX }]);
  }
  for (const how of ['取消', '尺子上按 Esc', '画面上按 Esc']) {
    const { it, ruler } = start();
    if (how === '取消') ruler.send('pointercancel', -50);
    else if (how === '画面上按 Esc') it.key('Escape');
    else ruler.key('Escape');
    ruler.send('pointermove', -90);
    ruler.send('pointerup', -90);
    assert.deepEqual([it.dos(), it.desk.trial(), it.crop.on(), ruler.held, it.frame().box], [[], null, true, [true, false], BOX], how);
  }
  {
    const { it, ruler } = start();
    ruler.send('pointerdown', 25, 2);
    ruler.send('pointermove', 90, 2);
    assert.equal(it.crop.look().tilt, 5, '后来的手指不算');
    ruler.send('pointerup', 90, 2);
    assert.ok(it.desk.trial()?.held, '头一根还按着');
    ruler.send('pointermove', -60);
    ruler.send('pointerup', -60);
    assert.deepEqual([it.dos(), it.crop.look().tilt, ruler.held, it.desk.busy()], [['frame'], 6, [true, false], false]);
  }
  {
    const { it, ruler } = start();
    ruler.stop();
    assert.deepEqual([it.dos(), it.crop.look().tilt, it.desk.busy(), ruler.held], [['frame'], 5, false, [true, false]], '卸载算完');
  }
});

test('同时只有一下：拿新的先把上一下算完；尺子上接着的移动不算', () => {
  const it = page(), ruler = rulerOn(it);
  ruler.send('pointerdown', 0);
  ruler.send('pointermove', -50);
  const from = it.camera.middle();
  it.send('pointerdown', from, 7);
  assert.deepEqual([it.dos(), ruler.held], [['frame'], [true, false]]);
  ruler.send('pointermove', -80);
  assert.equal(it.desk.trial(), null, '尺子那一下已经完了');
  it.send('pointermove', plus(from, [-40, -40]), 7);
  it.send('pointerup', plus(from, [-40, -40]), 7);
  ruler.send('pointerup', -80);
  assert.deepEqual(it.dos(), ['frame', 'frame']);
});

test('桌面的一下：算完、不要、被收掉各只算一次；完了告诉一声，忙不忙跟着它', () => {
  const { desk, acts } = page({ cropping: false, frame: null });
  const heard = [];
  desk.onChange(() => heard.push(desk.busy()));
  let ended = 0;
  const one = desk.grab(FRAME, () => { ended += 1; });
  assert.deepEqual([one.live, desk.busy()], [true, true]);
  one.keep();
  assert.deepEqual([one.live, desk.busy(), ended, heard.at(-1)], [false, false, 0, false], '自己完的不叫；没试着什么也告诉一声');
  const two = desk.grab(FRAME, () => { ended += 1; });
  desk.attempt('frame/', { round: 5 }, true);
  one.keep();
  one.drop();
  assert.equal(two.live, true, '完了的那一下管不着后来的');
  const three = desk.grab(FRAME);
  assert.deepEqual([two.live, three.live, ended], [false, true, 1]);
  three.drop();
  assert.deepEqual([acts.length, desk.busy()], [0, false]);
});

test('左右拖着改一个数：走出三个点才算拖，拖完是一步；取消、收掉、卸载和尺子一样', async () => {
  const { createDrag } = await dragged();
  const start = () => {
    const it = page(), held = [];
    const drag = createDrag({ grab: it.crop.grab, from: () => it.crop.look().rect[2], to: (from, dx) => it.crop.number('width', from + dx, true), held: (on) => held.push(on) });
    const node = { setPointerCapture() { throw new Error('造的事件'); } };
    const event = (clientX, pointerId = 1) => ({ button: 0, pointerId, clientX, currentTarget: node });
    return { it, drag, event, held };
  };
  const wide = (it) => it.frame().box.size[0];
  {
    const { it, drag, event } = start();
    drag.down(event(0));
    drag.move(event(2));
    drag.up(event(2));
    assert.deepEqual([it.dos(), it.desk.busy()], [[], false]);
    drag.down(event(0));
    for (const x of [-10, -20, -30]) drag.move(event(x));
    drag.up(event(-30));
    assert.deepEqual([it.dos(), wide(it)], [['frame'], 770]);
  }
  for (const [how, end, step] of [['取消', (one) => one.drag.cancel(one.event(-30)), []], ['Esc', (one) => assert.equal(one.drag.drop(), true), []], ['卸载', (one) => one.drag.stop(), ['frame']], ['撤销', (one) => one.it.undo(), ['frame', 'undo']]]) {
    const one = start(), { it, drag, event, held } = one;
    drag.down(event(0));
    drag.move(event(-30));
    end(one);
    drag.move(event(-90));
    drag.up(event(-90));
    assert.deepEqual([it.dos(), it.desk.trial(), it.desk.busy(), held, drag.drop()], [step, null, false, [true, false], false], how);
  }
});

test('公用的拨杆只说「按着」「松了」：收掉以后余下的不算，松了再按、键盘拨照常', async () => {
  const { createHold } = await dragged();
  const it = page(), held = [];
  const hold = createHold({ grab: it.crop.grab, held: (on) => held.push(on) });
  const to = (v) => { if (hold.counts()) it.crop.round(v, hold.down()); };
  hold.set(true);
  to(20);
  to(30);
  it.undo();
  to(40);
  to(50);
  hold.set(false);
  assert.deepEqual([it.dos(), it.desk.trial(), it.frame().round, held], [['frame', 'undo'], null, undefined, [true, false]]);
  hold.set(true);
  to(60);
  hold.set(true);
  hold.set(false);
  hold.set(false);
  assert.deepEqual([it.dos().length, it.frame().round], [3, 60]);
  to(61);
  assert.equal(it.desk.trial().held, false, '键盘拨的停半秒才算');
  it.desk.land();
  assert.equal(it.frame().round, 61);
});

test('手上抓着时键盘又拨了别的：各是一步，手上那一下到此为止', () => {
  const it = page(), ruler = rulerOn(it);
  ruler.send('pointerdown', 0);
  ruler.send('pointermove', -50);
  it.crop.round(30, false);
  assert.deepEqual([it.dos(), it.desk.trial(), ruler.held], [['frame'], { id: FRAME, set: { round: 30 }, held: false }, [true, false]]);
  ruler.send('pointermove', -90);
  ruler.send('pointerup', -90);
  it.desk.land();
  assert.deepEqual([it.dos(), it.crop.look().tilt, it.frame().round], [['frame', 'frame'], 5, 30]);
});

test('按住看原来的：只认按下去的那根指针，别的手指松开不结束它', async () => {
  const { connectCrop } = await editorSource({
    'image-editor/src/CropPanel': 'export const cropPanel = () => () => () => {};',
    'image-editor/src/crop-frame': 'export const createCropFrame = () => ({ draw() {}, tone: () => "#808080", stop() {} });',
    'image-editor/src/remarks': 'export const ASKS = { all: [{ id: "crop.pick", say: "" }] };',
  })('image-editor/src/crop-screen');
  const { desk } = open(CANVAS, { box: BOX }, {});
  const [content, stage, win] = [new Node(), new Node(), new Node()];
  content.ownerDocument = { defaultView: win };
  const chrome = { motion: { hold() {} }, state: { get: () => ({ block: null }), subscribe: () => () => {} }, layout: { get: () => ({ wide: true }) }, side() {}, close() {} };
  const { crop } = connectCrop({ chrome, desk, content, stage, over: new Node(), canvas: () => null, small: () => null, pieces: { cropping() {} }, core: {}, frames: { subscribe: () => () => {} }, block: { aside() {} }, asking: { close() {} }, putAway() {}, key() {} });
  crop.enter();
  const send = (type, pointerId, id = 'before') => win.listeners[type]({ type, button: 0, pointerId, composedPath: () => [{ dataset: { id } }] });
  const seen = () => crop.state.get().peek;
  send('pointerdown', 1);
  assert.equal(seen(), true);
  send('pointerdown', 2, 'else');
  send('pointerup', 2, 'else');
  assert.equal(seen(), true, '别的手指松开');
  send('pointerdown', 3);
  send('pointercancel', 3);
  assert.equal(seen(), true, '又来一根按在同一颗上');
  send('pointerup', 1);
  assert.equal(seen(), false);
});
