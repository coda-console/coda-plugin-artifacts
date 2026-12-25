// 已修改（Coda Artifacts）：新增文件。一段网页的指纹。见 vendor/open-artifacts/CHANGES.md。
// 页面和插件模块用同一份（scripts/build-board-core.mjs 打包给模块），所以这里不引别的文件。

/** 一段网页的指纹：两个 53 位的哈希接起来，22 个小写字母或数字，只用来认是不是同一份。 */
export function pageKey(html: string): string {
  const hash = (seed: number): string => {
    let a = 0xdeadbeef ^ seed;
    let b = 0x41c6ce57 ^ seed;
    for (let i = 0; i < html.length; i += 1) {
      const code = html.charCodeAt(i);
      a = Math.imul(a ^ code, 2654435761);
      b = Math.imul(b ^ code, 1597334677);
    }
    a = Math.imul(a ^ (a >>> 16), 2246822507) ^ Math.imul(b ^ (b >>> 13), 3266489909);
    b = Math.imul(b ^ (b >>> 16), 2246822507) ^ Math.imul(a ^ (a >>> 13), 3266489909);
    return (4294967296 * (2097151 & b) + (a >>> 0)).toString(36).padStart(11, '0');
  };
  return hash(1) + hash(2);
}

/** 整个文件就是一份网页的：连文件编号一起算。卡没卡住过也按它记，别的文件里一样的内容，旁边的文件不同，各算各的。 */
export const wholeKey = (file: string, html: string): string => pageKey(`${file}\n${html}`);
