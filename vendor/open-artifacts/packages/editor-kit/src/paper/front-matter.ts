// 已修改（Coda Artifacts）：新增文件。见 vendor/open-artifacts/CHANGES.md。
/**
 * 开头的元数据块不是正文。规则只有这一条，编辑器和模块（打包成 plugin/lib/oa/front-matter.mjs）都问它：第一行是 `---`，
 * 到后面头一个整行的 `---` 或 `...` 为止；没有收尾的不是元数据，那只是一条水平线。`\n`、`\r\n` 都认。
 *
 * 两个函数各自自成一体：源码会原样送进方案的 Worker（plugin/lib/proposal/sandbox.mjs 的 `uses`）。
 */

/** 正文从第几个字开始；没有元数据是 0。开头的 BOM 由叫的人先去掉。 */
export function frontMatterEnd(text: string): number {
  if (!/^---\r?\n/.test(text)) return 0;
  const close = /\n(?:---|\.\.\.)(?:\r?\n|$)/.exec(text);
  return close ? close.index + close[0].length : 0;
}

/** `text` 只是开头一截，元数据起了头、到这里还没收尾：是不是元数据，要再往后读才知道。 */
export function frontMatterUnsure(text: string): boolean {
  return /^---\r?\n/.test(text) && !/\n(?:---|\.\.\.)\r?\n/.test(text);
}
