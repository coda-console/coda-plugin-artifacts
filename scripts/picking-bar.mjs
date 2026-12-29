// 一处一处加减时底下那一条放不放得下（白板、文档、网页的测试台共用）：蓝的那颗、`取消` 都看得全，不用横着滑。
import assert from 'node:assert/strict';

/** 手机的四种宽。 */
export const WIDTHS = [320, 375, 390, 430];
/** 在页面里量：写着什么、条多宽、里面排开多宽、哪几颗露不全、最右一颗的右边沿离条边多少。 */
export const LOOK = `(() => {
  const bar = document.querySelector('.ca-chrome .cc-bar[data-mode="pick"]');
  if (!bar) return null;
  const edge = bar.getBoundingClientRect(), all = [...bar.querySelectorAll('[data-id]')].filter((one) => one.getClientRects().length > 0);
  const box = (one) => one.getBoundingClientRect();
  return { words: all.map((one) => one.textContent), room: innerWidth, inner: bar.clientWidth, wide: bar.scrollWidth, left: edge.left, right: edge.right,
    cut: all.filter((one) => box(one).left < edge.left - 0.5 || box(one).right > edge.right + 0.5).map((one) => one.textContent), blue: all.at(-1).classList.contains('cc-solid'), hidden: [...bar.querySelectorAll('[data-id][hidden]')].length };
})()`;
/** `last`：右边该有的那两颗，蓝的在最后。 */
export function fits(seen, last, what) {
  assert.ok(seen && seen.blue && seen.hidden === 0 && last.every((one) => seen.words.includes(one)) && seen.words.at(-1) === last.at(-1), `${what}：几颗都在，蓝的在最右：${JSON.stringify(seen)}`);
  assert.ok(seen.cut.length === 0 && seen.wide <= seen.inner && seen.left >= 0 && seen.right <= seen.room, `${what}：放不下：${JSON.stringify(seen)}`);
}
