// 已修改（Coda Artifacts）：新增文件。见 vendor/open-artifacts/CHANGES.md。
import MarkdownIt, { type MarkdownIt as Reader } from 'markdown-it';

/** 文档照什么写法读：排版（`index.ts`）和找标题（`headings.ts`）用同一套，两边认出来的才一样。每次给新的一个，各加各的规则。 */
export function paperReader(): Reader {
  const reader = new MarkdownIt({ html: true, linkify: false });
  // markdown-it 自己也挡一道地址；这里放宽到内嵌图片，留不留由排版那边统一定。
  reader.validateLink = (url) => !/^\s*(?:javascript|vbscript|file):/i.test(url);
  return reader;
}

/** 图片只留内嵌的，别的画成说明文字。 */
export const INLINE_IMAGE = /^data:image\/(?:png|jpeg|gif|webp|avif|svg\+xml)[;,]/i;
/** 图片没写说明时画的字。 */
export const IMAGE_WORDS = '图片';
