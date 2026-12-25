// 已修改（Coda Artifacts）：新增文件。见 vendor/open-artifacts/CHANGES.md。
/** 网页里的标记现在占着哪几块：和框里的手画的一样，贴着选中的条照它让开。 */
import { ABOVE, OUT, STACK } from '@openartifactsai/editor-kit/frame/pins';
import type { Placed, Rect } from '@openartifactsai/editor-kit/frame/inside';

/** 看得见的标记多大（skin.ts 的 .dot）。 */
const DOT = 24;

export function pinRects(placed: { few: boolean; rect: Placed }[]): Rect[] {
  const used = new Map<string, number>();
  return placed.flatMap(({ few, rect }) => {
    if (rect.spot === null) return [];
    const out = few ? ABOVE : OUT;
    const [x, y] = rect.spot ? [rect.spot.x, rect.spot.y] : [rect.x + rect.width + out.x, rect.y + out.y];
    const where = `${Math.round(x)} ${Math.round(y)}`;
    const nth = used.get(where) ?? 0;
    used.set(where, nth + 1);
    return [{ x: x - DOT / 2, y: y + nth * STACK - DOT / 2, width: DOT, height: DOT }];
  });
}
