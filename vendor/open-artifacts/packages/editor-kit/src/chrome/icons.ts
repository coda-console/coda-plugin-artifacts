// 已修改（Coda Artifacts）：新增文件。见 vendor/open-artifacts/CHANGES.md。
/** 外框认得的图标：16×16 描边。一次性的 `{ svg }` 按接口是 24×24 描边标记。内容全部写死在代码里。 */
import type { Icon } from './index.ts';

const PATHS = {
  note: '<path d="M2.5 3.5a1 1 0 011-1h9a1 1 0 011 1v6l-4 4h-6a1 1 0 01-1-1zM13.5 9.5h-3a1 1 0 00-1 1v3"/>',
  text: '<path d="M3 4.5V3h10v1.5M8 3v10M6.2 13h3.6"/>',
  shape: '<rect x="2" y="2" width="8" height="8" rx="1.2"/><path d="M12 6.3a4 4 0 11-5.7 5.7"/>',
  rect: '<rect x="2.5" y="3.5" width="11" height="9"/>',
  round: '<rect x="2.5" y="3.5" width="11" height="9" rx="3"/>',
  ellipse: '<ellipse cx="8" cy="8" rx="5.7" ry="4.7"/>',
  diamond: '<path d="M8 2.3L13.7 8 8 13.7 2.3 8z"/>',
  arrow: '<path d="M3 13L13 3M7 3h6v6"/>',
  table: '<rect x="2.3" y="3" width="11.4" height="10" rx="1.3"/><path d="M2.3 6.4h11.4M2.3 9.7h11.4M7 3v10"/>',
  frame: '<path d="M4.5 2v12M11.5 2v12M2 4.5h12M2 11.5h12"/>',
  pen: '<path d="M2.5 13.5l.8-3.3L11 2.5a1.4 1.4 0 012 0l.5.5a1.4 1.4 0 010 2l-7.7 7.7zM9.7 3.8l2.5 2.5"/>',
  image: '<rect x="2" y="2.5" width="12" height="11" rx="1.5"/><circle cx="5.7" cy="6" r="1.1"/><path d="M2.5 12l3.5-3 2 1.7L11 7.5l3 3"/>',
  undo: '<path d="M5.5 3l-3 3 3 3M2.5 6h7a3.5 3.5 0 010 7H7"/>',
  redo: '<path d="M10.5 3l3 3-3 3M13.5 6h-7a3.5 3.5 0 000 7H9"/>',
  fit: '<path d="M2.5 6V3.5a1 1 0 011-1H6M10 2.5h2.5a1 1 0 011 1V6M13.5 10v2.5a1 1 0 01-1 1H10M6 13.5H3.5a1 1 0 01-1-1V10"/>',
  'zoom-in': '<circle cx="7" cy="7" r="4.5"/><path d="M10.4 10.4l3.1 3.1M5 7h4M7 5v4"/>',
  'zoom-out': '<circle cx="7" cy="7" r="4.5"/><path d="M10.4 10.4l3.1 3.1M5 7h4"/>',
  heading: '<path d="M4 3v10M12 3v10M4 8h8"/>',
  bold: '<path d="M4.5 2.8h4a2.5 2.5 0 010 5h-4zM4.5 7.8h4.7a2.7 2.7 0 010 5.4H4.5z"/>',
  italic: '<path d="M6.5 2.8H12M4 13.2h5.5M9.7 2.8L6.3 13.2"/>',
  list: '<path d="M6 4h7.5M6 8h7.5M6 12h7.5M2.8 4h.01M2.8 8h.01M2.8 12h.01"/>',
  link: '<path d="M6.7 9.3a2.7 2.7 0 003.9 0l2.1-2.1a2.7 2.7 0 00-3.9-3.9l-.8.8M9.3 6.7a2.7 2.7 0 00-3.9 0L3.3 8.8a2.7 2.7 0 003.9 3.9l.8-.8"/>',
  copy: '<rect x="5.5" y="5.5" width="8" height="8" rx="1.3"/><path d="M10.5 5.5v-2a1 1 0 00-1-1h-6a1 1 0 00-1 1v6a1 1 0 001 1h2"/>',
  trash: '<path d="M2.5 4.2h11M6 4V2.5h4V4M4 4.2l.6 8.3a1 1 0 001 1h4.8a1 1 0 001-1l.6-8.3"/>',
  more: '<path d="M3.2 8h.01M8 8h.01M12.8 8h.01" stroke-width="2"/>',
  align: '<path d="M2.5 3v10M5 5.2h8M5 10.2h5"/>',
  tune: '<path d="M2.5 5h5.7M12.3 5h1.2M2.5 11h1.2M7.8 11h5.7"/><circle cx="10.2" cy="5" r="1.9"/><circle cx="5.7" cy="11" r="1.9"/>',
  aa: '<text x="8" y="12" text-anchor="middle" font-size="11" font-weight="600" fill="currentColor" stroke="none">Aa</text>',
  group: '<rect x="4.5" y="4.5" width="4.5" height="4.5"/><rect x="7" y="7" width="4.5" height="4.5"/><path d="M2 4V2h2M12 2h2v2M14 12v2h-2M4 14H2v-2"/>',
  lock: '<rect x="3.5" y="7" width="9" height="6.5" rx="1.3"/><path d="M5.5 7V5a2.5 2.5 0 015 0v2"/>',
  unlock: '<rect x="3.5" y="7" width="9" height="6.5" rx="1.3"/><path d="M5.5 7V5a2.5 2.5 0 014.8-1"/>',
  // 外框自己用的。
  chev: '<path d="M5.6 7l2.4 2.4L10.4 7"/>',
  check: '<path d="M3 8.4l3.2 3.2L13 4.8"/>',
  close: '<path d="M3.8 3.8l8.4 8.4M12.2 3.8l-8.4 8.4"/>',
  plus: '<path d="M8 2.8v10.4M2.8 8h10.4"/>',
  eye: '<path d="M1.7 8s2.3-4.3 6.3-4.3S14.3 8 14.3 8s-2.3 4.3-6.3 4.3S1.7 8 1.7 8z"/><circle cx="8" cy="8" r="1.9"/>',
  'eye-off': '<path d="M1.7 8s2.3-4.3 6.3-4.3S14.3 8 14.3 8s-2.3 4.3-6.3 4.3S1.7 8 1.7 8z"/><circle cx="8" cy="8" r="1.9"/><path d="M3 13L13 3"/>',
  comment: '<path d="M8 2.2c3.5 0 6.1 2.3 6.1 5.3s-2.6 5.3-6.1 5.3c-.8 0-1.6-.1-2.3-.4L2.6 13.6l.9-2.8C2.5 9.9 1.9 8.8 1.9 7.5c0-3 2.6-5.3 6.1-5.3z"/>',
  float: '<path d="M9 13H3.5a1 1 0 01-1-1V5a1 1 0 011-1H7"/><rect x="8" y="2.5" width="6" height="5" rx="1"/>',
  dock: '<rect x="2.3" y="3" width="11.4" height="10" rx="1.3"/><path d="M9.7 3v10"/>',
  prev: '<path d="M9.7 4L5.7 8l4 4"/>',
  // 收起和放出：双箭头指着要去的那条边。
  next: '<path d="M6.3 4l4 4-4 4"/>',
  file: '<path d="M4 2h5.2L12.5 5.3V13a1 1 0 01-1 1h-7a1 1 0 01-1-1V3a1 1 0 011-1zM9 2.2v3.3h3.3M5.7 8.8h4.6M5.7 11.2h4.6"/>',
  folder: '<path d="M2 12V4.2A1.2 1.2 0 013.2 3h2.9l1.5 1.7h5.2A1.2 1.2 0 0114 5.9V12a1.2 1.2 0 01-1.2 1.2H3.2A1.2 1.2 0 012 12z"/>',
};

/** `多选`（圈一块）：24×24，当一次性的图标交。 */
/** 「请助手做」。 */
export const HELPER: Icon = { svg: '<rect x="4.2" y="8" width="15.6" height="11.8" rx="3.6"/><path d="M12 8V4.9M1.9 12.6v2.6M22.1 12.6v2.6M9.2 12.8v1.9M14.8 12.8v1.9"/><circle cx="12" cy="3.7" r="1.2"/>' };
export const MANY: Icon = { svg: '<path d="M4 8V5.5A1.5 1.5 0 015.5 4H8M16 4h2.5A1.5 1.5 0 0120 5.5V8M20 16v2.5a1.5 1.5 0 01-1.5 1.5H16M8 20H5.5A1.5 1.5 0 014 18.5V16"/><path d="M8.3 12.2l2.6 2.6 4.9-5.4"/>' };

export type OwnIcon = keyof typeof PATHS;

export function iconElement(doc: Document, icon: Icon | OwnIcon): SVGSVGElement {
  const svg = doc.createElementNS('http://www.w3.org/2000/svg', 'svg');
  const custom = typeof icon === 'object';
  svg.setAttribute('viewBox', custom ? '0 0 24 24' : '0 0 16 16');
  svg.setAttribute('class', custom ? 'cc-icon cc-icon-24' : 'cc-icon');
  svg.setAttribute('aria-hidden', 'true');
  // 名字写错时画个空的，不把整条弄没。
  svg.innerHTML = custom ? icon.svg : (PATHS[icon] ?? '');
  return svg;
}
