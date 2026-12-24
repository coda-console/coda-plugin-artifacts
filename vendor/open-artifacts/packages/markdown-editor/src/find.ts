// 已修改（Coda Artifacts）：新增文件。见 vendor/open-artifacts/CHANGES.md。
/** 找字：现在用哪种看法就在哪种里找（预览里找画出来的字，编辑里找源码）。边打边找，从眼前往下数第一处；正文变了、换了看法都重新找一遍。 */
import type { Sheet } from './sheet.ts';

/** `at`：现在是第几处，从 1 起；没有是 0。 */
export interface Found { at: number; total: number }

export interface Finder {
  look(words: string): Found;
  /** 往后（1）、往前（-1）一处；到头了接着从另一头来。 */
  step(by: 1 | -1): Found;
  now(): Found;
  /** 字变了、重画过了、换了看法：再找一遍，停在原来那一处附近，不滚。 */
  again(): void;
  /** 收起；回答停在哪一处（那种看法里的位置），没有是 `null`。 */
  close(): number | null;
}

/** 不分大小写，一串空白当一个；空的什么也不找。回答每一处的头尾。 */
export function placesOf(text: string, words: string): [number, number][] {
  const wanted = words.trim();
  if (wanted === '') return [];
  const pattern = new RegExp(wanted.replace(/[\\^$.*+?()[\]{}|/]/g, '\\$&').replace(/\s+/g, '\\s+'), 'giu');
  return Array.from(text.matchAll(pattern), ({ index, 0: { length } }) => [index, index + length]);
}

/** `sheet()`：现在用的看法；`sight()`：正文露着的那一截；`onChange`：不是人在找字框里动的，数也变了。 */
export function createFinder(sheet: () => Sheet, sight: () => { top: number; bottom: number }, onChange: () => void): Finder {
  let words = '';
  let used: Sheet | null = null;
  let places: readonly number[] = [];
  let n = -1;
  /** 从哪往下找：打开时眼前那一处，之后是停着的那一处。 */
  let from: number | null = null;
  const now = (): Found => ({ at: n + 1, total: places.length });
  const seek = (): void => {
    const next = sheet();
    if (used && used !== next) {
      used.seek('');
      from = null;
    }
    used = next;
    from ??= used.sight(sight().top);
    places = used.seek(words);
    n = places.findIndex((at) => at >= from!);
    if (n < 0 && places.length > 0) n = 0;
  };
  return {
    now,
    look(next) {
      words = next;
      seek();
      used!.go(n, sight());
      return now();
    },
    step(by) {
      if (places.length === 0) return now();
      n = (n + by + places.length) % places.length;
      from = places[n]!;
      used!.go(n, sight());
      return now();
    },
    again() {
      if (words.trim() === '') return;
      seek();
      used!.go(n, null);
      onChange();
    },
    close() {
      const at = places[n] ?? null;
      used?.seek('');
      [words, used, places, n, from] = ['', null, [], -1, null];
      return at;
    },
  };
}
