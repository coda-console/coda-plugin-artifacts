// 浮窗的窗口放哪（view/host/float-place.mjs）：只算数，随机的屏幕、随机拖到哪。
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { MARGIN, firstPlace, insetsOf, placeAgain, sizeOn, visibleOf } from '../plugin/view/host/float-place.mjs';

const screen = (x, y, width, height, main = true) => ({ frame: { x, y, width, height }, visible: { x, y, width, height }, main });
const inside = (a, b) => a.x >= b.x && a.y >= b.y && a.x + a.width <= b.x + b.width && a.y + a.height <= b.y + b.height;
/** 卡片在窗口里：贴着 edge 那一边，四周留 margin。 */
const cardIn = (size, height, edge, kind) => {
  const margin = MARGIN[kind];
  const tall = Math.min(height, size.height - 2 * margin);
  return { x: margin, y: edge === 'top' ? margin : size.height - margin - tall, width: size.width - 2 * margin, height: tall };
};

test('刚弹出来：手机在下半屏正中，不超过半屏；Mac 在右下角；躺着的手机也放得下', () => {
  const phone = { x: 0, y: 47, width: 390, height: 763 };
  assert.deepEqual(firstPlace(phone, 'phone'), { window: { x: 0, y: 429, width: 390, height: 381 }, edge: 'bottom' });
  assert.deepEqual(firstPlace({ x: 0, y: 25, width: 1440, height: 800 }, 'mac'), { window: { x: 1120, y: 325, width: 320, height: 500 }, edge: 'bottom' });
  const lying = firstPlace({ x: 59, y: 0, width: 726, height: 369 }, 'phone');
  assert.deepEqual(lying.window, { x: 212, y: 109, width: 420, height: 260 });
});

test('随机：拖到哪、屏幕怎么变，窗口都整个在看得见的地方；卡片贴对了边，半屏放得下时一点不挪；再长高也不出屏幕', () => {
  let state = 7;
  const random = (low, high) => { state = (state * 1103515245 + 12345) % 2147483648; return Math.floor(low + (state / 2147483648) * (high - low + 1)); };
  for (let round = 0; round < 3000; round += 1) {
    const kind = random(0, 1) ? 'phone' : 'mac';
    const [width, height] = kind === 'phone' ? [random(320, 900), random(340, 950)] : [random(700, 2600), random(500, 1500)];
    const screens = [screen(0, random(0, 60), width, height)];
    if (kind === 'mac' && random(0, 1)) screens.push(screen(random(0, 1) ? width : -random(800, 1900), random(-300, 300), random(800, 1900), random(600, 1200), false));
    const { visible } = screens[random(0, screens.length - 1)];
    const size = sizeOn(visible, kind);
    const edge = random(0, 1) ? 'top' : 'bottom';
    const card = cardIn(size, random(40, 600), edge, kind);
    // 卡片整个在屏幕里的任意一处（跟手拖时客户端照 insets 管着的就是这样）。
    const window = { x: random(visible.x, visible.x + visible.width - card.width) - card.x, y: random(visible.y, visible.y + visible.height - card.height) - card.y, ...size };
    const i = insetsOf(window, card);
    assert.ok(i.left >= 0 && i.right >= 0 && i.top >= 0 && i.bottom >= 0);
    const after = placeAgain(screens, window, card, kind);
    const at = visibleOf(screens, { x: window.x + card.x, y: window.y + card.y, width: card.width, height: card.height });
    assert.ok(inside(after.window, at), JSON.stringify({ visible: at, after }));
    const now = cardIn(after.window, card.height, after.edge, kind);
    const [was, is] = [window.y + card.y, after.window.y + now.y];
    const middle = was + card.height / 2;
    assert.equal(after.edge, middle < at.y + at.height / 2 ? 'top' : 'bottom');
    // 离屏幕边够远、窗口不高过半屏时，卡片一点不动。
    const margin = MARGIN[kind];
    const clear = was - at.y >= margin && at.y + at.height - was - card.height >= margin;
    if (clear && size.height <= at.height / 2) assert.ok(Math.abs(is - was) <= 1, JSON.stringify({ was, is, at, card, after }));
    // 再长到最高也不出屏幕：窗口就是它最多能占的地方，窗口在屏幕里。
    const tallest = cardIn(after.window, 9999, after.edge, kind);
    assert.ok(inside({ x: after.window.x + tallest.x, y: after.window.y + tallest.y, width: tallest.width, height: tallest.height }, at));
    // 摆好以后再算一次还是这里：屏幕没变时不会自己跑。
    assert.deepEqual(placeAgain(screens, after.window, now, kind), after);
  }
});
