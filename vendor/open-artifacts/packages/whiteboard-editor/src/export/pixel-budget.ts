// 已修改（Coda Artifacts）：新增文件。白板卡的画布各给多少像素。见 vendor/open-artifacts/CHANGES.md。
/**
 * How many pixels each board card's canvas gets: what it takes on screen,
 * no more than {@link CARD_PIXELS} for one and about {@link ALL_PIXELS} for
 * all of them together. Over that, they all get less sharp by the same share.
 */

export const CARD_PIXELS = 4_000_000;
export const ALL_PIXELS = 24_000_000;

export interface Pixels {
  width: number;
  height: number;
}

const scaled = ({ width, height }: Pixels, by: number): Pixels => ({ width: Math.max(1, Math.floor(width * by)), height: Math.max(1, Math.floor(height * by)) });

/** The sizes to paint at, in the order asked. */
export function pixelBudget(wanted: readonly Pixels[]): Pixels[] {
  const each = wanted.map((one) => scaled(one, Math.min(1, Math.sqrt(CARD_PIXELS / Math.max(1, one.width * one.height)))));
  const total = each.reduce((sum, { width, height }) => sum + width * height, 0);
  return total <= ALL_PIXELS ? each : each.map((one) => scaled(one, Math.sqrt(ALL_PIXELS / total)));
}
