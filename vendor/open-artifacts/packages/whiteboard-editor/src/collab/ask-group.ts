// 已修改（Coda Artifacts）：新增文件。一次交出多条批注在请求列表里合成的那一行，收尾时说什么。见 vendor/open-artifacts/CHANGES.md。
/**
 * What the one row for several comment threads handed over together ("3 条批注 · 已发送") says when it ends. A person only
 * sees two states, so it ends as "已处理", and says how many of the answers were "could not do it" (a thread itself only
 * says it was answered). Pure: no stores, no DOM (and no imports), so it is unit-tested.
 */
export function outcomeLabel(failed: number): string {
  return failed > 0 ? `已处理，其中 ${failed} 条没处理成` : '已处理';
}
