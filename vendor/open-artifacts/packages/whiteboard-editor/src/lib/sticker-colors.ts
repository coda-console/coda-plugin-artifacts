// 已修改（Coda Artifacts）：新增文件。图标贴纸的颜色从 StickerGlyph.tsx 挪出来：白板卡的画法也要它，不能带上界面部件。见 vendor/open-artifacts/CHANGES.md。
import { hashString } from './avatar.ts';

/** Marker colors icon stickers are drawn in (picked per icon). */
const MARKER_COLORS = ['#e5484d', '#f76b15', '#e2a336', '#30a46c', '#0090ff', '#8e4ec6'] as const;

/** The marker color of an icon sticker. */
export function iconStickerColor(icon: string): string {
  return MARKER_COLORS[hashString(icon) % MARKER_COLORS.length]!;
}
