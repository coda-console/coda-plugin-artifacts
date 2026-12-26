// 浮窗的窗口放哪、卡片贴着窗口的哪一边。只算数，不碰页面和桥（float-window.mjs 照着办）。坐标是客户端 place 的那一套：主屏左上角起，x 往右、y 往下。
//
// 窗口一次开到最大、透明，只有卡片那一块画东西、接点按：卡片长高、缩成一条都不用改窗口大小，不闪。
// 卡片贴着窗口的下边或上边（edge），看它在屏幕的哪一半：在下半屏就往上长，在上半屏就往下长，都不会长出屏幕。

/** 卡片四周留的透明边：手机是离屏幕边的距离，Mac 是影子要的。 */
export const MARGIN = { phone: 16, mac: 20 };
const WIDTH = { phone: 420, mac: 320 }; // 窗口（含两边）最宽
const TALL = { phone: 440, mac: 500 }; // 窗口最高
const PHONE_LEAST = 260; // 手机上至多半屏；躺着时半屏太矮，至少这么高

const clamp = (value, low, high) => Math.max(low, Math.min(value, Math.max(low, high)));

/** 这块屏幕上窗口多大。 */
export function sizeOn(visible, kind) {
  const height = kind === 'phone' ? clamp(Math.floor(visible.height / 2), PHONE_LEAST, TALL.phone) : Math.min(TALL.mac, Math.floor(visible.height * 0.7));
  return { width: Math.min(WIDTH[kind], Math.floor(visible.width)), height: Math.min(height, Math.floor(visible.height)) };
}

/** 窗口整个留在看得见的地方里（取整，不让像素对齐把边挤出去）。 */
const within = (visible, { x, y, width, height }) => ({
  x: Math.round(clamp(x, visible.x, visible.x + visible.width - width)), y: Math.round(clamp(y, visible.y, visible.y + visible.height - height)), width, height,
});

/** 刚弹出来：手机在底下正中，Mac 在右下角。 */
export function firstPlace(visible, kind) {
  const size = sizeOn(visible, kind);
  const x = visible.x + (visible.width - size.width) / (kind === 'phone' ? 2 : 1);
  return { window: within(visible, { x, y: visible.y + visible.height - size.height, ...size }), edge: 'bottom' };
}

/** 离这个窗口最近的那块屏幕看得见的部分（同样近的取前面的，第一块是主屏）。 */
export function visibleOf(screens, window) {
  const [x, y] = [window.x + window.width / 2, window.y + window.height / 2];
  const far = ({ visible: v }) => Math.hypot(Math.max(v.x - x, 0, x - v.x - v.width), Math.max(v.y - y, 0, y - v.y - v.height));
  return screens.reduce((best, one) => (far(one) < far(best) ? one : best)).visible;
}

/**
 * 拖完、屏幕变了（转过来、拔了显示器）以后：卡片尽量待在原地，窗口按新的大小重摆。`window`：窗口现在在哪；`card`：卡片在窗口里的位置。
 * 窗口比半屏高时，卡片贴的那一边可能要挪一点才放得下整个窗口。
 */
export function placeAgain(screens, window, card, kind) {
  const visible = visibleOf(screens, { x: window.x + card.x, y: window.y + card.y, width: card.width, height: card.height });
  const size = sizeOn(visible, kind);
  const [top, bottom] = [window.y + card.y, window.y + card.y + card.height];
  const edge = (top + bottom) / 2 < visible.y + visible.height / 2 ? 'top' : 'bottom';
  const y = edge === 'top' ? top - MARGIN[kind] : bottom + MARGIN[kind] - size.height;
  return { window: within(visible, { x: window.x + card.x + (card.width - size.width) / 2, y, ...size }), edge };
}

/** 跟手拖的时候窗口能出去多少：卡片四周的透明边，加上卡片没占的那一截；再各留 8，卡片不贴死屏幕边。 */
export const insetsOf = (window, card) => ({
  left: card.x - 8, right: window.width - card.x - card.width - 8, top: card.y - 8, bottom: window.height - card.y - card.height - 8,
});
