// 已修改（Coda Artifacts）：新增文件。见 vendor/open-artifacts/CHANGES.md。
/**
 * The arithmetic behind tinting a few words of an element (no imports, no DOM).
 * Offsets count drawn words, as `partText` does: the U+200C that keeps a typed
 * arrow apart is drawn but not counted.
 */

/** Why a stretch is tinted: words a comment is on (`open`: its card is up), find hits (`found-now`: the current one), or words the agent points at. */
export type SaidKind = 'said' | 'open' | 'found' | 'found-now' | 'pointed';

export interface SaidRange {
  from: number;
  to: number;
  kind: SaidKind;
}

export interface SaidPiece {
  text: string;
  /** Kinds covering it, space separated; empty for plain words. */
  kinds: string;
}

/** Where in `raw` the `count`-th counted character starts (`words` is `raw` with some U+200C left out). */
export function rawOffset(raw: string, words: string, count: number): number {
  let at = 0;
  for (let seen = 0; seen < count && at < raw.length; at += 1) if (raw[at] === words[seen]) seen += 1;
  return at;
}

/** A token cut at the ranges' edges, or `null` when none of them touches it. `at`: where its words start in the part. */
export function saidPieces(raw: string, words: string, at: number, ranges: readonly SaidRange[]): SaidPiece[] | null {
  const end = at + words.length;
  const near = ranges.filter((range) => range.from < end && range.to > at && range.to > range.from);
  if (near.length === 0) return null;
  const edges = [...new Set([at, end, ...near.flatMap((range) => [range.from, range.to])])].filter((edge) => edge >= at && edge <= end).sort((a, b) => a - b);
  const spot = (edge: number): number => (edge === at ? 0 : edge === end ? raw.length : rawOffset(raw, words, edge - at));
  return edges.slice(1).map((to, index) => {
    const from = edges[index]!;
    const kinds = new Set(near.filter((range) => range.from < to && range.to > from).map((range) => range.kind));
    return { text: raw.slice(spot(from), spot(to)), kinds: [...kinds].sort().join(' ') };
  });
}

/** A stretch widened to whole graphemes: a cut through a family emoji would draw it as three people. */
export function wholeGraphemes(text: string, from: number, to: number): { from: number; to: number } {
  const segments = new Intl.Segmenter().segment(text);
  const head = from < text.length ? segments.containing(from) : undefined;
  const tail = to > from ? segments.containing(to - 1) : undefined;
  return { from: head ? head.index : from, to: tail ? tail.index + tail.segment.length : to };
}
