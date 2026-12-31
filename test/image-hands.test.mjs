// 图片上的手（image-editor/src/hands.ts）：按在哪儿抓到的是哪个角、拖了以后变成什么样。画面和真手指由浏览器测试台看。
import assert from 'node:assert/strict';
import test from 'node:test';
import { editorSource } from './support/editor.mjs';
import { noRing } from './support/image-ring.mjs';
import { LIMITS } from '../plugin/lib/image/doc.mjs';

const { connectHands } = await editorSource()('image-editor/src/hands');

/** 一个听得到事件的假元素。 */
class Node {
  listeners = {};
  dataset = {};
  addEventListener(type, run) { this.listeners[type] = run; }
  removeEventListener() {}
  setPointerCapture() {}
  focus() {}
  getBoundingClientRect() { return { x: 0, y: 0 }; }
}

/** 手机上一张小图，占着屏幕上的 `box`（左上宽高）；倍数是 1，画布和屏幕一样。 */
function screen(box) {
  const [x, y, w, h] = box;
  const stage = new Node();
  const content = Object.assign(new Node(), { ownerDocument: { defaultView: new Node() } });
  let held = { picked: { id: 'pic', p: [x + 1, y + 1] }, tool: null, area: null, ring: null };
  let trial = null;
  const landed = [];
  const tapped = [];
  const layer = { id: 'pic', kind: 'picture', at: [x, y], size: [w, h] };
  const desk = {
    touch: true,
    camera: { get: () => ({ x: 0, y: 0, zoom: 1 }), fromScreen: (at) => at, boxToScreen: (box) => box, loose: () => false },
    hand: { get: () => held, subscribe: () => () => {} },
    sight: { box: () => [x, y, x + w, y + h], anchor: () => layer.at, atFor: (_docs, _layer, spot) => spot, toOwn: (_docs, _layer, p) => p },
    layers: { code: { doc: { LIMITS } } },
    docs: () => new Map(), layer: () => layer, still: () => layer, movable: () => true, mayEdit: () => true, viewing: () => false, under: () => ['pic'],
    touching() {}, settle() {}, hold: (next) => { held = { picked: null, tool: null, area: null, ring: null, ...next }; },
    trial: () => trial, attempt: (id, set) => { trial = { id, set, held: true }; return true; },
    letGo: () => false, grab: () => { const done = (keep) => () => { if (trial && keep) landed.push(trial.set); trial = null; }; return { live: true, keep: done(true), drop: done(false) }; },
  };
  const chrome = { motion: { tapped: () => tapped.push(1) }, state: { get: () => ({ away: false }) }, hint() {} };
  const { stop } = connectHands({ ring: noRing, crop: { on: () => false }, desk, chrome, content, stage, typing: { on: () => false }, turn: () => false, dismiss: () => false, leave: () => false });
  const send = (type, [clientX, clientY]) => stage.listeners[type]({ type, button: 0, pointerId: 1, pointerType: 'touch', clientX, clientY, timeStamp: 0 });
  return {
    stop, tapped,
    /** 从 `from` 按下、拖到 `to`、松手：交出去的是什么。 */
    drag(from, to) {
      held = { ...held, picked: { id: 'pic', p: [x + 1, y + 1] } };
      send('pointerdown', from);
      send('pointermove', to);
      send('pointerup', to);
      return landed.pop() ?? null;
    },
  };
}

const [X, Y, W, H] = [150, 300, 62, 21];
const CORNERS = { 左上: [X, Y], 右上: [X + W, Y], 右下: [X + W, Y + H], 左下: [X, Y + H] };
/** 拖完以后钉住没动的是哪个角：抓的就是它对面那个。 */
function gripped({ at, size }) {
  if (!size) return '挪';
  const [left, top, right, bottom] = [at[0] === X, at[1] === Y, at[0] + size[0] === X + W, at[1] + size[1] === Y + H];
  return left && top ? '右下' : right && top ? '左下' : right && bottom ? '左上' : left && bottom ? '右上' : '说不清';
}

test('小东西的四个角：手指偏一点，抓到的还是最近的那个；朝里斜着偏的留给挪', () => {
  const page = screen([X, Y, W, H]);
  const wrong = [];
  for (const [name, [x, y]] of Object.entries(CORNERS)) {
    const [outX, outY] = [x === X ? -1 : 1, y === Y ? -1 : 1];
    for (const [dx, dy] of [[0, 0], [1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1]]) {
      const far = dx && dy ? 6 / Math.SQRT2 : 6;
      const from = [x + dx * far, y + dy * far];
      const got = gripped(page.drag(from, [from[0] + outX * 40, from[1] + outY * 40]));
      const inward = dx === -outX && dy === -outY; // 东西小的时候里面多留给挪：短边的四分之一
      if (got !== (inward ? '挪' : name)) wrong.push(`${name}偏 ${dx},${dy} 抓成了${got}`);
    }
  }
  page.stop();
  assert.deepEqual(wrong, []);
});

test('小东西按着右下角往下拖：变大，上边不动', () => {
  const page = screen([X, Y, W, H]);
  const { at, size } = page.drag([X + W + 2, Y + H - 4], [X + W + 2, Y + H + 60]);
  page.stop();
  assert.deepEqual(at, [X, Y]);
  assert.ok(size[0] > W && size[1] > H, `变成了 ${size}`);
});

test('手机上挪一层、拉角，松手以后四角都叫回来；划动画面的不叫', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const page = screen([X, Y, 200, 160]);
  const back = (from, to) => {
    page.tapped.length = 0;
    const set = page.drag(from, to);
    t.mock.timers.tick(39);
    assert.equal(page.tapped.length, 0, '外框还没听完这一下松手');
    t.mock.timers.tick(1);
    return [set && Object.keys(set).sort().join(), page.tapped.length];
  };
  assert.deepEqual(back([X + 100, Y + 80], [X + 100, Y + 140]), ['at', 1], '挪一层');
  assert.deepEqual(back([X + 200, Y + 160], [X + 240, Y + 200]), ['at,size', 1], '拉角');
  assert.deepEqual(back([X + 100, Y + 260], [X + 100, Y + 340]), [null, 0], '划的是画面');
  page.stop();
});
