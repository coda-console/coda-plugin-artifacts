// 已修改（Coda Artifacts）：新增文件。见 vendor/open-artifacts/CHANGES.md。
/** 开头的元数据块（`---` 围起来的）不是正文。 */
export const FRONT_MATTER = /^---\n(?:.*\n)*?(?:---|\.\.\.)(?:\n|$)/;
