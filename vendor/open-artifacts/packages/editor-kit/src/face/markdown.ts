// 已修改（Coda Artifacts）：新增文件。文档在卡片里的样子。用到才载入。见 vendor/open-artifacts/CHANGES.md。
/// <reference path="./css.d.ts" />
import { drawPaper } from '../paper/index.ts';
// 影子树里用的样式要成一段字：按需载入的这一块不能带自己的样式文件，外壳开关不了它。
import css from '../paper/paper.css?inline';
import type { Draw } from './life.ts';

let sheet: CSSStyleSheet | undefined;

/** `data`：{ text }，模块截好的一段正文：元数据已经去掉了，不再认一遍。 */
export const draw: Draw = (root, data, { dark, cut }) => {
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
  body.append(drawPaper((data as { text: string }).text, undefined, 0).fragment);
  if (cut) {
    const more = document.createElement('p');
    more.textContent = '……';
    body.append(more);
  }
  paper.append(body);
  root.append(paper);
  return { close: () => root.replaceChildren() };
};
