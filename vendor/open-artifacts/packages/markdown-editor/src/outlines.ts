// 已修改（Coda Artifacts）：新增文件。见 vendor/open-artifacts/CHANGES.md。
/**
 * 调整面板停上去时，正文上描哪几段：换过去新加的、改了的、去掉的，或者一个控件管着的。按段算，表格按格算；只挪了先后的不算。
 * 上一半是算（纯函数），下一半是画：框浮在字上面，不占地方，滚动、改宽时跟着重摆。
 */
import type { TextRange } from '@openartifactsai/runtime';
import { MOST_OUTLINED, type OutlineKind } from '@openartifactsai/editor-kit/tune/outline';
import { cellsOf, match, type Piece } from './paragraphs.ts';
import type { Box } from './sheet.ts';

/** 眼前那份文字里的一处。`removed`：在 `from` 前面去掉了 `text`。 */
export interface TextSpot extends TextRange {
  kind: OutlineKind;
  cell?: true;
  text?: string;
}

/** 两段都是表格、行数格数一样：`a` 里不一样的那几格。别的是 null（整段算一处）。 */
function cellsApart(a: Piece, b: Piece): TextRange[] | null {
  const [mine, theirs] = [cellsOf(a.text), cellsOf(b.text)];
  if (!mine || !theirs || mine.length !== theirs.length || mine.some((row, n) => row.length !== theirs[n]!.length)) return null;
  const apart = mine.flatMap((row, n) => row.filter((cell, k) => a.text.slice(cell.from, cell.to) !== b.text.slice(theirs[n]![k]!.from, theirs[n]![k]!.to)));
  return apart.length > 0 ? apart.map(({ from, to }) => ({ from: a.from + from, to: a.from + to })) : null;
}
const spots = (kind: OutlineKind, piece: Piece, other: Piece): TextSpot[] =>
  cellsApart(piece, other)?.map((cell) => ({ kind, ...cell, cell: true as const })) ?? [{ kind, from: piece.from, to: piece.to }];

/** 从 `from` 换到 `to`，`to` 里的哪几处不一样。 */
export function apart(from: string, to: string): TextSpot[] {
  if (from === to) return [];
  const { old, now, to: there, from: back, same } = match(from, to);
  const found: TextSpot[] = [];
  let at = to.length;
  for (let i = old.length - 1; i >= 0; i -= 1) {
    const j = there[i]!;
    if (j >= 0) {
      at = now[j]!.from;
      if (same[i] !== 1) found.push(...spots('changed', now[j]!, old[i]!));
    } else if (same[i] !== 1) found.push({ kind: 'removed', from: at, to: at, text: old[i]!.text });
  }
  const moved = new Set(old.filter((_, i) => same[i] === 1 && there[i] === -1).map((one) => one.text));
  now.forEach((one, j) => {
    if (back[j] === -1 && !moved.has(one.text)) found.push({ kind: 'added', from: one.from, to: one.to });
  });
  return found.sort((a, b) => a.from - b.from || a.to - b.to);
}

/** `from` 里哪几处会跟着变：`tos` 是换成别的取值各成了什么。换过去才有的，这里还没有，描不出来。 */
export function governed(from: string, tos: readonly string[]): TextSpot[] {
  const found = new Map<string, TextSpot>();
  for (const to of tos) {
    const { old, now, to: there, same } = match(from, to);
    old.forEach((one, i) => {
      if (same[i] === 1) return;
      const mine: TextSpot[] = there[i]! >= 0 ? spots('governed', one, now[there[i]!]!) : [{ kind: 'governed', from: one.from, to: one.to }];
      for (const spot of mine) found.set(`${spot.from}-${spot.to}`, spot);
    });
  }
  const all = [...found.values()];
  // 有一档整张表都换了：它里面的几格不再单说。
  return all.filter((one) => !one.cell || !all.some((other) => !other.cell && other.from <= one.from && one.to <= other.to)).sort((a, b) => a.from - b.from);
}

/** `spots` 在 `from` 里的位置，换成画着的 `shown` 里的；那一段画着的没有就不描。 */
export function onto(found: readonly TextSpot[], from: string, shown: string): TextSpot[] {
  if (from === shown) return [...found];
  const { old, now, to } = match(from, shown);
  return found.flatMap((spot) => {
    const i = old.findIndex((one) => one.from <= spot.from && spot.to <= one.to);
    const piece = i < 0 || to[i] === -1 ? undefined : now[to[i]!];
    if (!piece) return [];
    return piece.text === old[i]!.text ? [{ ...spot, from: spot.from + piece.from - old[i]!.from, to: spot.to + piece.from - old[i]!.from }] : [{ kind: spot.kind, from: piece.from, to: piece.to }];
  });
}

/** 正文现在这种画法里，一处画在哪（视口坐标）；没画出来是 null。`removed` 的回答它原来那个位置上空着的一条。 */
export type PlaceOf = (spot: TextSpot) => Box | null;

export interface Outlines {
  /** 描这几处（空的：收起）；`ms`：亮一下就收的那种。 */
  draw(spots: readonly TextSpot[], placeOf: PlaceOf, ms?: number): void;
  destroy(): void;
}

/** 去掉的那一条最少这么高，好写得下一行字。 */
const ROW = 24;

export function createOutlines(page: HTMLElement): Outlines {
  const layer = document.createElement('div');
  layer.className = 'md-outlines';
  layer.hidden = true;
  page.append(layer);
  let drawn: { spots: readonly TextSpot[]; placeOf: PlaceOf } | null = null;
  let due = 0;
  const place = (): void => {
    due = 0;
    if (!drawn) return;
    const around = page.getBoundingClientRect();
    drawn.spots.forEach((spot, n) => {
      const ring = layer.children[n] as HTMLElement;
      const box = drawn!.placeOf(spot);
      ring.hidden = box === null;
      if (!box) return;
      const lack = spot.kind === 'removed' ? Math.max(0, ROW - (box.bottom - box.top)) / 2 : 0;
      ring.style.left = `${box.left - around.left}px`;
      ring.style.top = `${box.top - lack - around.top}px`;
      ring.style.width = `${box.right - box.left}px`;
      ring.style.height = `${box.bottom - box.top + 2 * lack}px`;
    });
  };
  const moved = (): void => {
    if (drawn && due === 0) due = requestAnimationFrame(place);
  };
  page.addEventListener('scroll', moved, { capture: true, passive: true });
  const size = new ResizeObserver(moved);
  size.observe(page);
  return {
    draw(next, placeOf, ms) {
      cancelAnimationFrame(due);
      due = 0;
      drawn = next.length > 0 && next.length <= MOST_OUTLINED ? { spots: next, placeOf } : null;
      layer.hidden = drawn === null;
      layer.replaceChildren(...(drawn?.spots ?? []).map(({ kind, text }) => {
        const ring = document.createElement('div');
        ring.dataset.tuneOutline = kind;
        if (ms) {
          ring.dataset.flash = '';
          ring.style.animationDuration = `${ms}ms`;
        }
        if (text !== undefined) ring.textContent = text;
        return ring;
      }));
      place();
    },
    destroy() {
      cancelAnimationFrame(due);
      page.removeEventListener('scroll', moved, { capture: true });
      size.disconnect();
      layer.remove();
    },
  };
}
