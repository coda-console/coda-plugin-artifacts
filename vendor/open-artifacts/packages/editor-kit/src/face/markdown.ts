// 已修改（Coda Artifacts）：新增文件。文档在卡片里的样子。用到才载入。见 vendor/open-artifacts/CHANGES.md。
/// <reference path="./css.d.ts" />
import { DRAWERS, drawPaper, type Block } from '../paper/index.ts';
// 影子树里用的样式要成一段字：按需载入的这一块不能带自己的样式文件，外壳开关不了它。
import css from '../paper/paper.css?inline';
import type { CardFigures } from './figures.ts';
import type { Draw } from './life.ts';

let sheet: CSSStyleSheet | undefined;

/** 会画成图的几段。只有一截的文档，截在一段图中间的那一段照旧是源码。 */
function drawable(blocks: readonly Block[], text: string, cut: boolean): Block[] {
  const all = blocks.filter(({ fence }) => fence && Object.hasOwn(DRAWERS, fence.lang));
  const open = cut && !/(?:`{3}|~{3})\s*$/.test(text) && (all.at(-1)?.to ?? 0) >= text.trimEnd().length;
  return open ? all.slice(0, -1) : all;
}

/** `data`：{ text }，模块截好的一段正文：元数据已经去掉了，不再认一遍。`figures`：画图的那一份，见到图才取。 */
export const drawWith = (figures: () => Promise<CardFigures>): Draw => (root, data, { dark, cut }) => {
  if (!sheet) {
    sheet = new CSSStyleSheet();
    sheet.replaceSync(css);
  }
  root.adoptedStyleSheets = [sheet];
  const paper = document.createElement('div');
  paper.className = 'md-preview';
  if (dark) paper.dataset.dark = '';
  paper.style.minHeight = '100%';
  const body = document.createElement('div');
  body.className = 'md-body';
  const { text } = data as { text: string };
  const { fragment, blocks } = drawPaper(text, undefined, 0);
  body.append(fragment);
  if (cut) {
    const more = document.createElement('p');
    more.textContent = '……';
    body.append(more);
  }
  paper.append(body);
  root.append(paper);
  const some = drawable(blocks, text, cut);
  let closed = false;
  let leave: (() => void) | undefined;
  if (some.length > 0) {
    figures().then((all) => {
      if (!closed) leave = all.draw(root.host as HTMLElement, some, dark);
    }, console.error);
  }
  return {
    close() {
      closed = true;
      leave?.();
      root.replaceChildren();
    },
  };
};
