// 已修改（Coda Artifacts）：新增文件。见 vendor/open-artifacts/CHANGES.md。
/**
 * 换到别的文件再回来，停在原来读到的地方：记住眼前头一个有字的行，和它在屏幕上多高。
 * 换文件等于收起：程序把正文带过去了的，记人自己停的那一处（`borrow.ts`）。
 * 同一处也写成 {@link Stay} 交给宿主：整页重来以后还停在那里。那时屏幕可能换了大小，多高按几成屏高记，不写像素。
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

/** 停在哪：第几行（从 0 起）、写着什么（开头一截）、离顶上几成屏高。在最顶上的都没有。 */
export interface Stay {
  row?: number;
  words?: string;
  y?: number;
}

/** 行首最多抄这么多字。 */
const WORDS = 80;

const startOf = (rows: readonly string[], row: number): number => rows.slice(0, row).reduce((sum, one) => sum + one.length + 1, 0);

/** 正文读到第 `line` 行时眼前头一个有字的行；在最顶上、整份没有字是 `null`。 */
function placeAt(text: string, line: number, heightOf: (at: number) => number | undefined): Place | null {
  if (line <= 1) return null;
  const rows = text.split('\n');
  const written = (one: string): boolean => one.trim() !== '';
  const below = rows.findIndex((one, row) => row >= Math.floor(line) - 1 && written(one));
  const row = below < 0 ? rows.findLastIndex(written) : below;
  const y = row < 0 ? undefined : heightOf(startOf(rows, row));
  return y === undefined ? null : { row, words: rows[row]!, y };
}

/** 那一行现在从第几个字起。离开时上面可能多了、少了几行：找写着同样字的、离得最近的那一行。那一行自己被改了就按行号。 */
function rowNow(text: string, row: number, same: (one: string) => boolean): number {
  const rows = text.split('\n');
  const found = rows.reduce((best, one, n) => (same(one) && (best < 0 || Math.abs(n - row) < Math.abs(best - row)) ? n : best), -1);
  return startOf(rows, found < 0 ? Math.min(row, rows.length - 1) : found);
}

export function createWhereabouts(): Whereabouts {
  const places = new Map<string, Place>();
  return {
    leave(scope, text, line, heightOf) {
      const place = placeAt(text, line, heightOf);
      if (place) places.set(scope, place);
      else places.delete(scope);
    },
    back(scope, text) {
      const place = places.get(scope);
      return place ? { at: rowNow(text, place.row, (one) => one === place.words), y: place.y } : null;
    },
  };
}

type Read = Pick<Sheet, 'scroller' | 'reading' | 'box'>;

/** 全收起以后眼前的是第几行、第几个字那里有多高。`home` 是程序带过正文时该回的地方；只问它在哪，不滚回去。收着的（没有高）问不出，是 `null`。 */
function readingNow(text: string, sheet: Read, home: Spot | null): { line: number; heightOf(at: number): number | undefined } | null {
  if (sheet.scroller.clientHeight <= 0) return null;
  const spot = home?.where();
  if (spot === 'top') return { line: 1, heightOf: () => undefined };
  // 同 `Sheet.reading()` 的写法：第几行再往下一点。
  if (spot) return { line: text.slice(0, spot.at).split('\n').length + 0.5, heightOf: spot.height };
  const { top } = sheet.scroller.getBoundingClientRect();
  return {
    line: sheet.reading(),
    heightOf(at) {
      const box = sheet.box({ from: at, to: at + 1 });
      return box ? box.top - top : undefined;
    },
  };
}

/** 现在停在哪，写给宿主；问不出是 `null`。 */
export function stayOf(text: string, sheet: Read, home: Spot | null): Stay | null {
  const now = readingNow(text, sheet, home);
  if (!now) return null;
  const place = placeAt(text, now.line, now.heightOf);
  return place ? { row: place.row, words: place.words.slice(0, WORDS), y: Math.round((place.y / sheet.scroller.clientHeight) * 1e4) / 1e4 } : {};
}

/** 摆回宿主记着的那一处。写坏了的、在最顶上的不动。 */
export function comeBack({ row, words, y }: Stay, text: string, sheet: Pick<Sheet, 'scroller' | 'put'>): void {
  if (!Number.isSafeInteger(row) || row! < 0 || !Number.isFinite(y)) return;
  sheet.put(rowNow(text, row!, (one) => one.slice(0, WORDS) === words), sheet.scroller.getBoundingClientRect().top + y! * sheet.scroller.clientHeight);
}

/** 离开 `scope`：记下全收起以后眼前的那一处。 */
export function depart(places: Whereabouts, scope: string, text: string, sheet: Read, home: Spot | null): void {
  const now = readingNow(text, sheet, home);
  if (now) places.leave(scope, text, now.line, now.heightOf);
}

/** 回到 `scope`：把记下的那一处摆回原来那么高。没记着回答 false。 */
export function arrive(places: Whereabouts, scope: string, text: string, sheet: Pick<Sheet, 'scroller' | 'put'>): boolean {
  const was = places.back(scope, text);
  if (was) sheet.put(was.at, sheet.scroller.getBoundingClientRect().top + was.y);
  return was !== null;
}
