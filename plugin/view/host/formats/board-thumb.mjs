// 把模块算好的白板几何（lib/formats/board-thumb.mjs 的 boardThumb）画成小图。数据只有数和编号，认不出的编号按白色、按方块画。
import { LIGHT } from '../../../lib/formats/board-thumb.mjs';
import { svg } from './draw.mjs';

// 按颜色编号：便签的颜色、形状的颜色（深一档）。和 whiteboard-core 的 BLOCK_COLORS、SHAPE_FILL_COLORS 同值（测试核对）。
export const NOTES = ['#EFEFEF', '#F9E56F', '#F9BD85', '#F7ABC9', '#AEE2AB', '#9DC8F7', '#C6BDFA'];
export const FILLS = ['#D1D1D1', '#F5D515', '#ED953D', '#EE7FAC', '#72D071', '#6AABF1', '#A89AF0'];
const MARGIN = 8;
const dimmed = (color) => `light-dark(${color}, color-mix(in oklab, ${color} 48%, #1b1b1b))`;

/** `small`：列表里那么小的，省掉看不清的连线和正文。 */
export function drawBoard({ size: [width, height], shapes }, { small = false } = {}) {
  const box = (x, y, w, h, rx, style) => svg('rect', { x, y, width: w, height: h, rx, style });
  const parts = shapes.flatMap(([kind, color, x, y, w, h]) => {
    if (kind === 6) return small ? [] : [svg('path', { d: `M${x} ${y}L${w} ${h}`, style: { fill: 'none', stroke: 'light-dark(#b4b4ba, #66666b)', 'stroke-width': '.7' } })];
    if (kind === 0) return [box(x, y, w, h, 2, { fill: 'light-dark(rgba(0, 0, 0, .025), rgba(255, 255, 255, .03))', stroke: 'light-dark(#d6d6da, #48484c)', 'stroke-width': '.8' })];
    if (kind === 3) return small && !color ? [] : [box(x, y + h * 0.25, w, Math.max(1.2, Math.min(h * 0.5, color ? 6 : 2.4)), 1, { fill: color ? 'light-dark(#3a3a3c, #dcdcdf)' : 'light-dark(#a9a9ae, #77777c)' })];
    if (kind === 4) {
      return [
        box(x, y, w, h, 0, { fill: 'light-dark(#fff, #2a2a2c)', stroke: 'light-dark(#b9b9be, #5b5b60)', 'stroke-width': '.8' }),
        box(x, y, w, Math.min(h, 5), 0, { fill: 'light-dark(#dcdce0, #48484c)' }),
      ];
    }
    const palette = kind === 1 && color < LIGHT ? FILLS : NOTES;
    return [box(x, y, w, h, kind === 1 ? Math.min(2.5, h / 3) : 0.5, { fill: dimmed(palette[color % LIGHT] ?? palette[0]) })];
  });
  // 比画框高的从上面看起，矮的居中放全。
  const fit = height / width > 0.625 ? 'xMidYMin slice' : 'xMidYMid meet';
  return svg('svg', { viewBox: `${-MARGIN} ${-MARGIN} ${width + 2 * MARGIN} ${height + 2 * MARGIN}`, preserveAspectRatio: fit, 'aria-hidden': 'true' }, ...parts);
}
