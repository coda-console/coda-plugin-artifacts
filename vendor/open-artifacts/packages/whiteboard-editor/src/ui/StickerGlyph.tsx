// 已修改（Coda Artifacts）：去掉贴纸的一次性播放（play，只给白板计时器结束时用）。表情直接用系统字体画，不再去外网取图。见 vendor/open-artifacts/CHANGES.md。
/**
 * How a sticker's art is drawn, in the picker and on the board:
 *
 * - the face sticker: the placer's avatar (initials on their color);
 * - an icon sticker: its lucide icon in a thick marker stroke;
 * - an emoji (named or bare): the system emoji font (nothing is fetched).
 *
 * Each sits on a white die-cut rim (`.wb-sticker-art`) so it reads as a
 * sticker on any background. Sizes follow the font size (`1em` = the art).
 */

import { FACE_STICKER_ART, iconStickerOf, isEmojiStickerArt, STICKER_EMOJI } from '@openartifactsai/whiteboard-core';
import { avatarColor, avatarInk, hashString, initialsOf } from '../lib/avatar.ts';
import { stickerIconComponent } from '../lib/sticker-icons.ts';

/** Marker colors icon stickers are drawn in (picked per icon). */
const MARKER_COLORS = ['#e5484d', '#f76b15', '#e2a336', '#30a46c', '#0090ff', '#8e4ec6'] as const;

/** The marker color of an icon sticker. */
export function iconStickerColor(icon: string): string {
  return MARKER_COLORS[hashString(icon) % MARKER_COLORS.length]!;
}

/** Props of {@link StickerGlyph}. */
export interface StickerGlyphProps {
  /** A catalog key or the face art; absent for a bare emoji. */
  art?: string;
  /** The emoji glyph (bare emoji stickers, and the fallback of catalog keys). */
  glyph?: string;
  /** For the face sticker: whose face. */
  who?: { id: string; name: string };
  /** Size in CSS pixels (sets the font size). */
  size: number;
  className?: string;
}

/** Draws one sticker's art. */
export function StickerGlyph({ art, glyph, who, size, className }: StickerGlyphProps) {
  const style = { fontSize: size, width: size, height: size };
  if (art === FACE_STICKER_ART) {
    const name = who?.name ?? '?';
    const color = avatarColor(who?.id ?? name);
    return (
      <span className={`wb-sticker-art wb-sticker-face ${className ?? ''}`} style={style} aria-hidden="true">
        <span style={{ background: color, color: avatarInk(color) }}>{initialsOf(name)}</span>
      </span>
    );
  }
  const icon = iconStickerOf(art);
  const Icon = icon ? stickerIconComponent(icon.icon) : undefined;
  if (icon && Icon) {
    return (
      <span className={`wb-sticker-art wb-sticker-icon ${className ?? ''}`} style={style} aria-hidden="true">
        <Icon strokeWidth={2.5} absoluteStrokeWidth={false} color={iconStickerColor(icon.icon)} />
      </span>
    );
  }
  const emoji = art !== undefined && isEmojiStickerArt(art) ? STICKER_EMOJI[art] : (glyph ?? icon?.glyph ?? '⭐');
  return (
    <span className={`wb-sticker-art wb-sticker-emoji ${className ?? ''}`} style={style} aria-hidden="true">
      {emoji}
    </span>
  );
}
