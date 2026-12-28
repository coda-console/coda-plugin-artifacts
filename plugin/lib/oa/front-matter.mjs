// 由 scripts/build-board-core.mjs 从 vendor/open-artifacts/ 打包，不要手改。源码起点是 Open Artifacts 0.26.3（提交 d1bcf6a9bbd1498fe7dfeeb567f11e59b1acb954），
// 之后由 Coda Artifacts 直接修改，改动见同目录的 CHANGES.md。Open Artifacts 以 Apache-2.0 许可发布（Copyright 2026 Jim Liu 宝玉），见同目录的 LICENSE、NOTICE。
function frontMatterEnd(text) {
  if (!/^---\r?\n/.test(text)) return 0;
  const close = /\n(?:---|\.\.\.)(?:\r?\n|$)/.exec(text);
  return close ? close.index + close[0].length : 0;
}
function frontMatterUnsure(text) {
  return /^---\r?\n/.test(text) && !/\n(?:---|\.\.\.)\r?\n/.test(text);
}
export {
  frontMatterEnd,
  frontMatterUnsure
};
