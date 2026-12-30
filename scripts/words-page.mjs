// 手机上选着字时底下那一条：在页面里跑的几段。Chrome 的测试台和系统 WebKit 的台子用同一份。
// `root` 是装着正文的那一个选择器；一处写成 [几个字, 从它数第几个字]，或 'above'、'below'（正文外面的上边、下边）。

/** 选区的两头挪到这两处，像系统那样：不滚，页面只听得到 `selectionchange`。`quiet`：连这一声也不让页面听见。 */
export const choose = (root, from, to, { quiet = false } = {}) => `(() => {
  const root = [...document.querySelectorAll(${JSON.stringify(root)})].find((one) => one.getClientRects().length > 0);
  const spot = (one) => {
    if (typeof one === 'string') { const page = document.querySelector('.md-page'); return [page, one === 'above' ? 0 : page.childNodes.length]; }
    const walk = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    while (walk.nextNode()) { const n = walk.currentNode.data.indexOf(one[0]); if (n >= 0) return [walk.currentNode, n + one[1]]; }
    throw new Error('没有「' + one[0] + '」');
  };
  if (${quiet}) {
    const stop = (event) => event.stopImmediatePropagation();
    addEventListener('selectionchange', stop, true);
    setTimeout(() => removeEventListener('selectionchange', stop, true), 60);
  }
  getSelection().setBaseAndExtent(...spot(${JSON.stringify(from)}), ...spot(${JSON.stringify(to)}));
  return String(getSelection());
})()`;

/** 系统把选着的字放掉。`fold`：收成一个光标（正在打字的地方）。 */
export const clear = (fold = false) => `(() => { const now = getSelection(); ${fold ? 'now.collapseToEnd()' : 'now.removeAllRanges()'}; return now.isCollapsed; })()`;

/** 带着 `id` 的那一颗现在在哪一条上（贴着字的、底下的都找，不认位置）；没有是 null。 */
export const strip = (id = 'say') => `(() => {
  for (const bar of document.querySelectorAll('.ca-chrome .cc-pop, .ca-chrome .cc-bar')) {
    const node = bar.querySelector('[data-id="${id}"]');
    if (bar.hidden || !node || !node.getClientRects().length) continue;
    const { left, top, right, bottom } = bar.getBoundingClientRect(), at = node.getBoundingClientRect();
    return { low: bar.classList.contains('cc-bar'), mode: bar.dataset.mode ?? '', box: [left, top, right, bottom].map(Math.round), x: at.x + at.width / 2, y: at.y + at.height / 2,
      ids: [...bar.querySelectorAll('[data-id]')].filter((one) => one.getClientRects().length).map((one) => one.dataset.id) };
  }
  return null;
})()`;

/** 底下现在是什么样：哪一条、上面有什么、摆在哪。 */
export const foot = `(() => [...document.querySelectorAll('.ca-chrome .cc-bar, .ca-chrome .cc-plus')].filter((one) => !one.hidden).map((one) => {
  const { left, top, right, bottom } = one.getBoundingClientRect();
  return [one.className.split(' ')[1], one.dataset.mode ?? '', [left, top, right, bottom].map(Math.round).join(), [...one.querySelectorAll('[data-id]')].filter((each) => each.getClientRects().length).map((each) => each.dataset.id).join()].join('|');
}).join('；'))()`;

/** 每一帧记一下那一条在不在、在哪；`stop` 交回换过几种样子。 */
export const watch = (id = 'say') => `(() => { const seen = []; let on = true; const look = () => { if (!on) return; const now = JSON.stringify(${strip(id)}?.box ?? null); if (seen.at(-1) !== now) seen.push(now); requestAnimationFrame(look); }; look(); window.wordsSeen = () => { on = false; return seen; }; return true; })()`;
export const watched = 'window.wordsSeen()';

/** 改两头的十几步：变长到超过一屏、变短、换一头拖、一头拖出正文、反着选。 */
const ends = (far, most) => [
  ['几个字', ['周六早上出发', 0], ['周六早上出发', 6]],
  ['长一点', ['周六早上出发', 0], ['满了为止', 4]],
  ['过一段', ['周六早上出发', 0], ['炉子大家公用', 6]],
  ['超过一屏', ['周六早上出发', 0], [far, 6]],
  ['两头都在屏幕外', ['两天一夜', 0], most],
  ['缩回来', ['周六早上出发', 0], ['周六早上出发', 4]],
  ['换前面那一头', ['两天一夜', 0], ['周六早上出发', 4]],
  ['反着选', ['满了为止', 4], ['两天一夜', 2]],
];
export const ENDS = ends('补充第 14 条', ['下雨就改', 4]);
/** 编辑器只画眼前上下的几行：远的那一头近一点，也过了一屏。 */
export const ENDS_SOURCE = ends('补充第 4 条', ['补充第 5 条', 6]);
/** 编辑框自己圈着选区，系统拖不出去：这几步只在预览里走。 */
export const OUTSIDE = [
  ['下面那一头拖出正文', ['自己带水', 0], 'below'],
  ['上面那一头拖出正文', 'above', ['自己带水', 4]],
  ['又回到正文里', ['自己带水', 0], ['自己带水', 4]],
];
