// 已修改（Coda Artifacts）：新增文件。见 vendor/open-artifacts/CHANGES.md。
/**
 * 换到别的文件再回来，停在原来读到的地方：记住眼前头一个有字的行，和它在屏幕上多高。
 * 换文件等于收起：程序把正文带过去、人没再动过的，记带过去之前那一处（{@link depart}）。
 * 只记在这一页里：整页重新载入以后从头看起。
 */
import type { Sheet, Spot } from './sheet.ts';

/** 程序把正文带过去、收起时要送回去的一趟。 */
export interface Loan {
  /** 带过去之前在哪。 */
  before: Spot;
  /** 带到了哪；还没量好是 null。 */
  mine: Spot | null;
  /** 眼前是不是还停在带到的地方。收起时问的就是这一句。 */
  here(): boolean;
  /** 差 `off` 像素算不算没动过：各按自己收起时的宽严。 */
  near(off: number): boolean;
}

/** `loan` 带到的地方和记下的另一处 `b` 是不是同一处。 */
function landedAt(loan: Loan, b: Spot): boolean {
  const [one, other] = [loan.mine?.where(), b.where()];
  if (!one || !other) return false;
  if (one === 'top' || other === 'top') return one === other;
  const [left, right] = [one.height(other.at), other.height(other.at)];
  return left !== undefined && right !== undefined && loan.near(left - right);
}

/**
 * 开着的几样全收起会停在哪：从眼前往回退，退到没有哪一趟停在这儿为止。null 是就停在眼前。
 * 只问不滚：离开这一下等不到滚完。
 */
function beforeAll(loans: readonly (Loan | null | undefined)[]): Spot | null {
  const open = loans.filter((loan): loan is Loan => Boolean(loan));
  let back: Spot | null = null;
  for (;;) {
    const n = open.findIndex((loan) => (back ? landedAt(loan, back) : loan.here()));
    if (n < 0) return back;
    back = open.splice(n, 1)[0]!.before;
  }
}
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

/** 离开 `scope`：记下全收起以后眼前的那一处。 */
export function depart(places: Whereabouts, scope: string, text: string, sheet: Pick<Sheet, 'scroller' | 'reading' | 'box'>, loans: readonly (Loan | null | undefined)[]): void {
  // 收着的（没有高）问不出读到哪，不记。
  if (sheet.scroller.clientHeight <= 0) return;
  const spot = beforeAll(loans)?.where();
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
