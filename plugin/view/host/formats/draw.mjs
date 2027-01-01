// 小图用的 SVG：全用 DOM 接口建，不拼 HTML。颜色经 CSSOM 写，light-dark() 跟着页面的深浅。

/** `attributes` 里的 style 是一张 { CSS 属性: 值 }。 */
export function svg(tag, { style = {}, ...attributes } = {}, ...children) {
  const node = document.createElementNS('http://www.w3.org/2000/svg', tag);
  for (const [name, value] of Object.entries(attributes)) node.setAttribute(name, String(value));
  for (const [name, value] of Object.entries(style)) node.style.setProperty(name, value);
  node.append(...children);
  return node;
}

const EDGE = 'light-dark(#b4b4b9, #66666b)';

/** 一张有字的纸：以文字为主的格式用。 */
export const sheet = () => svg('svg', { viewBox: '0 0 22 28', 'aria-hidden': 'true' },
  svg('path', { d: 'M1.5 1h13L20.5 7v20h-19z', style: { fill: 'light-dark(#fff, #2b2b2d)', stroke: EDGE, 'stroke-width': '1' } }),
  svg('path', { d: 'M14.5 1v6h6', style: { fill: 'none', stroke: EDGE, 'stroke-width': '1' } }),
  svg('path', { d: 'M5 11.5h7', style: { stroke: 'light-dark(#55555a, #c9c9ce)', 'stroke-width': '1.8' } }),
  svg('path', { d: 'M5 16h11M5 19.5h11M5 23h7', style: { stroke: 'light-dark(#b9b9be, #77777c)', 'stroke-width': '1.2' } }));

/** 一扇浏览器窗口：网页用。 */
export const browserPane = () => svg('svg', { viewBox: '0 0 22 28', 'aria-hidden': 'true' },
  svg('path', { d: 'M1.5 4h19v20h-19z', style: { fill: 'light-dark(#fff, #2b2b2d)', stroke: EDGE, 'stroke-width': '1' } }),
  svg('path', { d: 'M1.5 9h19', style: { stroke: EDGE, 'stroke-width': '1' } }),
  svg('path', { d: 'M4.2 6.5h.01M6.7 6.5h.01', style: { stroke: 'light-dark(#55555a, #c9c9ce)', 'stroke-width': '1.6', 'stroke-linecap': 'round' } }),
  svg('path', { d: 'M5 13h12M5 16.5h12M5 20h7', style: { stroke: 'light-dark(#b9b9be, #77777c)', 'stroke-width': '1.2' } }));

/** 几条轨上几段：音乐用。 */
export const lanes = () => svg('svg', { viewBox: '0 0 22 28', 'aria-hidden': 'true' },
  svg('path', { d: 'M1.5 4h19v20h-19z', style: { fill: 'light-dark(#fff, #2b2b2d)', stroke: EDGE, 'stroke-width': '1' } }),
  svg('path', { d: 'M1.5 10.6h19M1.5 17.3h19', style: { stroke: EDGE, 'stroke-width': '.8' } }),
  svg('path', { d: 'M4.5 7.3h6M6 20.7h11', style: { stroke: 'light-dark(#55555a, #c9c9ce)', 'stroke-width': '2.8' } }),
  svg('path', { d: 'M13 7.3h4.5M8 14h8.5', style: { stroke: 'light-dark(#b9b9be, #77777c)', 'stroke-width': '2.8' } }));
