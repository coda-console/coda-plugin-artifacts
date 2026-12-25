// 已修改（Coda Artifacts）：新增文件。见 vendor/open-artifacts/CHANGES.md。
/**
 * 换到别的文件再回来，停在原来读到的地方：记住眼前头一个有字的行，和它在屏幕上多高。
 * 换文件等于收起：程序把正文带过去了的，记人自己停的那一处（`borrow.ts`）。
 * 只记在这一页里：整页重新载入以后从头看起。
 */
import type { Sheet, Spot } from './sheet.ts';

interface Place {
  /** 第几行（从 0 起），写着什么。 */
  row: number;
  words: string;
  y: number;
}

export interface Whereabouts {
  /** 离开 `scope`：正文是 `text`，读到第 `line` 行（从 1 起，同 `Sheet.reading()`，1 是最顶上）；`heightOf` 回答第几个字那里有多高。 */
  leave(scope: string, text: string, line: number, heightOf: (at: number) => number | undefined): void;
  /** 回到 `scope`：把现在的正文 `text` 里第 `at` 个字摆到 `y` 那么高。没来过、那时在最顶上回答 `null`。 */
  back(scope: string, text: string): { at: number; y: number } | null;
}

const startOf = (rows: readonly string[], row: number): number => rows.slice(0, row).reduce((sum, one) => sum + one.length + 1, 0);

export function createWhereabouts(): Whereabouts {
  const places = new Map<string, Place>();
  return {
    leave(scope, text, line, heightOf) {
      places.delete(scope);
      if (line <= 1) return;
      const rows = text.split('\n');
      const written = (one: string): boolean => one.trim() !== '';
      const below = rows.findIndex((one, row) => row >= Math.floor(line) - 1 && written(one));
      const row = below < 0 ? rows.findLastIndex(written) : below;
      const y = row < 0 ? undefined : heightOf(startOf(rows, row));
      if (y !== undefined) places.set(scope, { row, words: rows[row]!, y });
    },
    back(scope, text) {
      const place = places.get(scope);
      if (!place) return null;
      const { row, words, y } = place;
      const rows = text.split('\n');
      // 离开时上面可能多了、少了几行：找写着同样字的、离得最近的那一行。那一行自己被改了就按行号。
      const found = rows.reduce((best, one, n) => (one === words && (best < 0 || Math.abs(n - row) < Math.abs(best - row)) ? n : best), -1);
      return { at: startOf(rows, found < 0 ? Math.min(row, rows.length - 1) : found), y };
    },
  };
}

/** 离开 `scope`：记下全收起以后眼前的那一处。`home` 是程序带过正文时该回的地方；只问它在哪，不滚回去（离开这一下等不到滚完）。 */
export function depart(places: Whereabouts, scope: string, text: string, sheet: Pick<Sheet, 'scroller' | 'reading' | 'box'>, home: Spot | null): void {
  // 收着的（没有高）问不出读到哪，不记。
  if (sheet.scroller.clientHeight <= 0) return;
  const spot = home?.where();
  if (spot === 'top') return places.leave(scope, text, 1, () => undefined);
  // 同 `Sheet.reading()` 的写法：第几行再往下一点。
  if (spot) return places.leave(scope, text, text.slice(0, spot.at).split('\n').length + 0.5, spot.height);
  const { top } = sheet.scroller.getBoundingClientRect();
  places.leave(scope, text, sheet.reading(), (at) => {
    const box = sheet.box({ from: at, to: at + 1 });
    return box ? box.top - top : undefined;
  });
}

/** 回到 `scope`：把记下的那一处摆回原来那么高。 */
export function arrive(places: Whereabouts, scope: string, text: string, sheet: Pick<Sheet, 'scroller' | 'put'>): void {
  const was = places.back(scope, text);
  if (was) sheet.put(was.at, sheet.scroller.getBoundingClientRect().top + was.y);
}
