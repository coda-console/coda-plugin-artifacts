// 已修改（Coda Artifacts）：新增文件。见 vendor/open-artifacts/CHANGES.md。
import type { ComparedLine } from '@openartifactsai/runtime';

type Part = { rows: readonly ComparedLine[] } | { folded: readonly ComparedLine[] };

/** 一长段没变的收起来，两头各留几行看得出在哪。 */
export function folded(rows: readonly ComparedLine[], around: number): Part[] {
  const parts: Part[] = [];
  let at = 0;
  while (at < rows.length) {
    const same = rows[at]!.kind === 'same';
    let end = at;
    while (end < rows.length && (rows[end]!.kind === 'same') === same) end += 1;
    const [head, tail] = [at === 0 ? 0 : around, end === rows.length ? 0 : around];
    if (same && end - at > head + tail + 3) {
      if (head > 0) parts.push({ rows: rows.slice(at, at + head) });
      parts.push({ folded: rows.slice(at + head, end - tail) });
      if (tail > 0) parts.push({ rows: rows.slice(end - tail, end) });
    } else parts.push({ rows: rows.slice(at, end) });
    at = end;
  }
  return parts;
}
