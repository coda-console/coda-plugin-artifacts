// 已修改（Coda Artifacts）：新增文件。见 vendor/open-artifacts/CHANGES.md。
/** 头几次才说的提示：说过几次记在这台设备上，说够了就不再说。回答这回说了没有。存不下的地方，这一页里记着。 */
const here = new Map<string, number>();

export function tellFirst(key: string, say: () => void, times = 2): boolean {
  const name = `ca-told:${key}`;
  let count = here.get(name) ?? 0;
  try {
    count = Math.max(count, Number(localStorage.getItem(name)) || 0);
  } catch {
    // 读不到：照这一页里记着的。
  }
  if (count >= times) return false;
  here.set(name, count + 1);
  try {
    localStorage.setItem(name, String(count + 1));
  } catch {
    // 存不下：只在这一页里算。
  }
  say();
  return true;
}
