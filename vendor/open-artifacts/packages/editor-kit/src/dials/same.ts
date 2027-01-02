// 已修改（Coda Artifacts）：新增文件。见 vendor/open-artifacts/CHANGES.md。
/** 两样东西一样不一样，按内容比：键写的先后不算，写成 `undefined` 的当没有。 */
export function same(a: unknown, b: unknown): boolean {
  if (typeof a !== 'object' || typeof b !== 'object' || a === null || b === null || a === b) return a === b;
  const [one, two] = [a, b] as [Record<string, unknown>, Record<string, unknown>];
  return Array.isArray(a) === Array.isArray(b) && [...new Set([...Object.keys(one), ...Object.keys(two)])].every((key) => same(one[key], two[key]));
}
