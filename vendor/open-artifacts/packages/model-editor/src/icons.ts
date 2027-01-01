// 已修改（Coda Artifacts）：新增文件。见 vendor/open-artifacts/CHANGES.md。
/** 一次性的图标：24×24 描边，照 lucide（ISC）的画法；时间条上的三颗是 16×16。 */
import type { Icon } from '@openartifactsai/editor-kit/chrome';

export const VIEW: Icon = { svg: '<path d="M12 2.8l8 4.5v9.4l-8 4.5-8-4.5V7.3z"/><path d="M4.2 7.4L12 11.9l7.8-4.5M12 11.9v9"/>' };
export const CLIP: Icon = { svg: '<path d="M8 5v14l11-7z"/>' };
export const PLAY = '<svg viewBox="0 0 16 16"><path d="M4.8 3.1v9.8l8-4.9z" fill="currentColor"/></svg>';
export const PAUSE = '<svg viewBox="0 0 16 16"><path d="M4.5 3.2h2.3v9.6H4.5zM9.2 3.2h2.3v9.6H9.2z" fill="currentColor"/></svg>';
export const DOWN = '<svg viewBox="0 0 16 16"><path d="M5.2 6.8L8 9.6l2.8-2.8" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/></svg>';
export const PARTS: Icon = { svg: '<path d="M12 2.5l4.3 2.4v4.7L12 12 7.7 9.6V4.9z"/><path d="M7.3 12.2l4.3 2.4v4.7l-4.3 2.4L3 19.3v-4.7zM16.7 12.2l4.3 2.4v4.7l-4.3 2.4-4.3-2.4v-4.7z"/>' };
export const MANY: Icon = { svg: '<path d="M4 8V5.5A1.5 1.5 0 015.5 4H8M16 4h2.5A1.5 1.5 0 0120 5.5V8M20 16v2.5a1.5 1.5 0 01-1.5 1.5H16M8 20H5.5A1.5 1.5 0 014 18.5V16"/><path d="M8.3 12.2l2.6 2.6 4.9-5.4"/>' };
export const BEFORE: Icon = { svg: '<rect x="3.5" y="5" width="17" height="14" rx="2.5"/><path d="M12 2.8v18.4"/><path d="M6.2 15.5l3-3.5M6.2 12l2-2.3M15 9h2.5M15 12h2.5"/>' };
export const MOVE: Icon = { svg: '<path d="M12 3v18M3 12h18M9.5 5.5L12 3l2.5 2.5M9.5 18.5L12 21l2.5-2.5M5.5 9.5L3 12l2.5 2.5M18.5 9.5L21 12l-2.5 2.5"/>' };
export const TURN: Icon = { svg: '<path d="M19.5 12a7.5 7.5 0 11-2.6-5.7"/><path d="M20 3.5v4.2h-4.2"/>' };
export const SIZE: Icon = { svg: '<path d="M14 4h6v6M20 4l-7 7M10 20H4v-6M4 20l7-7"/>' };
