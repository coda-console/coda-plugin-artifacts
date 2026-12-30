// 已修改（Coda Artifacts）：新增文件。见 vendor/open-artifacts/CHANGES.md。
/** 外框认得的名字以外、白板自己要用的图标。都是写死的 24×24 描边标记；形状的轮廓和画面上画形状用同一份路径。 */

import { shapePathData, type ArrowHeadKind, type ArrowLineStyle, type ShapeKind, type TextAlign } from '@openartifactsai/whiteboard-core';
import type { Icon } from '@openartifactsai/editor-kit/chrome';
import type { AlignEdge } from '../lib/tools.ts';

const svg = (marks: string): Icon => ({ svg: marks });
const path = (...lines: string[]): Icon => svg(lines.map((d) => `<path d="${d}"/>`).join(''));

/** 各形状的宽高（其余 180×120），和旧托盘里的一样。 */
const SHAPE_SIZE: Partial<Record<ShapeKind, readonly [number, number]>> = {
  rounded: [150, 150], ellipse: [150, 150], diamond: [160, 160], database: [140, 150], queue: [180, 140], document: [125, 150], person: [140, 150],
};
const SHAPE_VIEW = 200;

export function shapeIcon(kind: ShapeKind): Icon {
  const [w, h] = SHAPE_SIZE[kind] ?? [180, 120];
  const scale = 24 / SHAPE_VIEW;
  return svg(`<path transform="scale(${scale}) translate(${(SHAPE_VIEW - w) / 2} ${(SHAPE_VIEW - h) / 2})" vector-effect="non-scaling-stroke" d="${shapePathData(kind, w, h)}"/>`);
}

export const CROP = path('M6 2v14a2 2 0 0 0 2 2h14', 'M18 22V8a2 2 0 0 0-2-2H2');
export const LOOK = svg('<circle cx="13.5" cy="6.5" r=".8"/><circle cx="17.5" cy="10.5" r=".8"/><circle cx="8.5" cy="7.5" r=".8"/><circle cx="6.5" cy="12.5" r=".8"/><path d="M12 2C6.5 2 2 6.5 2 12s4.5 10 10 10c.926 0 1.648-.746 1.648-1.688 0-.437-.18-.835-.437-1.125-.29-.289-.438-.652-.438-1.125a1.64 1.64 0 0 1 1.668-1.668h1.996c3.051 0 5.555-2.503 5.555-5.554C21.965 6.012 17.461 2 12 2z"/>');
export const LAYERS = path('M12.83 2.18a2 2 0 0 0-1.66 0L2.6 6.08a1 1 0 0 0 0 1.83l8.58 3.91a2 2 0 0 0 1.66 0l8.58-3.9a1 1 0 0 0 0-1.83z', 'M2 12a1 1 0 0 0 .58.91l8.6 3.91a2 2 0 0 0 1.65 0l8.58-3.9A1 1 0 0 0 22 12', 'M2 17a1 1 0 0 0 .58.91l8.6 3.91a2 2 0 0 0 1.65 0l8.58-3.9A1 1 0 0 0 22 17');
export const HIDE = path('M10.733 5.076a10.744 10.744 0 0 1 11.205 6.575 1 1 0 0 1 0 .696 10.747 10.747 0 0 1-1.444 2.49', 'M14.084 14.158a3 3 0 0 1-4.242-4.242', 'M17.479 17.499a10.75 10.75 0 0 1-15.417-5.151 1 1 0 0 1 0-.696 10.75 10.75 0 0 1 4.446-5.143', 'm2 2 20 20');
export const FORWARD = svg('<rect x="8" y="8" width="8" height="8" rx="2"/><path d="M4 10a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2"/><path d="M14 20a2 2 0 0 0 2 2h4a2 2 0 0 0 2-2v-4a2 2 0 0 0-2-2"/>');
export const BACKWARD = svg('<rect x="14" y="14" width="8" height="8" rx="2"/><rect x="2" y="2" width="8" height="8" rx="2"/><path d="M7 14v1a2 2 0 0 0 2 2h1"/><path d="M14 7h1a2 2 0 0 1 2 2v1"/>');
export const ERASER = path('m7 21-4.3-4.3c-1-1-1-2.5 0-3.4l9.6-9.6c1-1 2.5-1 3.4 0l5.6 5.6c1 1 1 2.5 0 3.4L13 21', 'M22 21H7', 'm5 11 9 9');
export const OPEN = path('M7 7h10v10', 'M7 17 17 7');
export const LOOK_INSIDE = path('M15 3h6v6', 'M9 21H3v-6', 'M21 3l-7 7', 'M3 21l7-7');
export const SHRINK = path('M4 14h6v6', 'M20 10h-6V4', 'M14 10l7-7', 'M3 21l7-7');
export const TIDY = svg('<rect width="7" height="7" x="3" y="3" rx="1"/><rect width="7" height="7" x="14" y="3" rx="1"/><rect width="7" height="7" x="14" y="14" rx="1"/><rect width="7" height="7" x="3" y="14" rx="1"/>');
export const UNGROUP = svg('<rect x="11" y="14" width="10" height="7" rx="2"/><rect x="3" y="3" width="10" height="7" rx="2"/>');
/** 颜色不一样的几样：虚线圆。 */
export const MIXED = svg('<circle cx="12" cy="12" r="8" stroke-dasharray="3 3.3"/>');

export const TEXT_ALIGN: Readonly<Record<TextAlign, Icon>> = {
  left: path('M21 5H3', 'M15 12H3', 'M17 19H3'),
  center: path('M21 5H3', 'M17 12H7', 'M19 19H5'),
  right: path('M21 5H3', 'M21 12H9', 'M21 19H7'),
};

export const EDGE: Readonly<Record<AlignEdge, Icon>> = {
  left: svg('<rect width="9" height="6" x="6" y="14" rx="2"/><rect width="16" height="6" x="6" y="4" rx="2"/><path d="M2 2v20"/>'),
  hcenter: path('M12 2v20', 'M8 10H4a2 2 0 0 1-2-2V6c0-1.1.9-2 2-2h4', 'M16 10h4a2 2 0 0 0 2-2V6a2 2 0 0 0-2-2h-4', 'M8 20H7a2 2 0 0 1-2-2v-2c0-1.1.9-2 2-2h1', 'M16 14h1a2 2 0 0 1 2 2v2a2 2 0 0 1-2 2h-1'),
  right: svg('<rect width="16" height="6" x="2" y="4" rx="2"/><rect width="9" height="6" x="9" y="14" rx="2"/><path d="M22 22V2"/>'),
  top: svg('<rect width="6" height="16" x="4" y="6" rx="2"/><rect width="6" height="9" x="14" y="6" rx="2"/><path d="M22 2H2"/>'),
  vcenter: path('M2 12h20', 'M10 16v4a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2v-4', 'M10 8V4a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v4', 'M20 16v1a2 2 0 0 1-2 2h-2a2 2 0 0 1-2-2v-1', 'M14 8V7c0-1.1.9-2 2-2h2a2 2 0 0 1 2 2v1'),
  bottom: svg('<rect width="6" height="16" x="4" y="2" rx="2"/><rect width="6" height="9" x="14" y="9" rx="2"/><path d="M22 22H2"/>'),
};

const LINE_NONE = path('M5 12h14');
export const LINE: Readonly<Record<ArrowLineStyle, Icon>> = {
  solid: path('M4 12h16'),
  dashed: svg('<path d="M4 12h16" stroke-dasharray="3 4"/>'),
  flowing: svg('<path d="M3 12h13" stroke-dasharray="3 4"/><path d="m16 8 4 4-4 4"/>'),
};
const DOT = svg('<path d="M3 12h9"/><circle cx="16" cy="12" r="4"/>');
export const HEAD: Readonly<Record<'start' | 'end', Readonly<Record<ArrowHeadKind, Icon>>>> = {
  start: { none: LINE_NONE, arrow: path('M6 8L2 12L6 16', 'M2 12H22'), circle: svg('<path d="M12 12h9"/><circle cx="8" cy="12" r="4"/>') },
  end: { none: LINE_NONE, arrow: path('M18 8L22 12L18 16', 'M2 12H22'), circle: DOT },
};

/** 行列六条的图标：一张表，外加一道带加号或叉的边。 */
const TABLE = '<rect x="3" y="3" width="18" height="18" rx="2"/>';
export const CELLS = svg(`${TABLE}<path d="M3 9h18"/><path d="M9 3v18"/>`);
/** 表格里的一格上了色：棋盘格是没有颜色。 */
export const NO_PAINT = 'conic-gradient(#d4d4d8 25%, #fff 0 50%, #d4d4d8 0 75%, #fff 0) 0 0 / 8px 8px';
/** 多选：两个叠着的方块，前一个里面打了勾。 */
export const MANY: Icon = svg('<path d="M8 4.5h10A1.5 1.5 0 0 1 19.5 6v10"/><rect x="4" y="8" width="12" height="12" rx="1.8"/><path d="m7.2 14.2 2.1 2.1 3.8-4.4"/>');
/** 一排颜色里的「无」：斜杠。 */
export const NONE_SWATCH = 'linear-gradient(135deg, transparent 45%, #e5484d 45%, #e5484d 55%, transparent 55%)';
