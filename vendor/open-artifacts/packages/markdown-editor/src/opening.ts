// 已修改（Coda Artifacts）：新增文件。见 vendor/open-artifacts/CHANGES.md。
/**
 * 打开一份文档停在「预览」还是「编辑」：人在这份上切过的照人的来（和别的看法一样只记在这一页里）；没切过的看排好的，
 * 除了标题什么都没写的直接可以写。
 */
import type { Mode } from './document.tsx';

/** 开头的元数据块（`---` 围起来的）不是正文。 */
export const FRONT_MATTER = /^---\n(?:.*\n)*?(?:---|\.\.\.)(?:\n|$)/;

/** 整份空白，或只有一个标题（`# 标题`，或字下面画一行 `=`、`-`）。 */
export function unwritten(text: string): boolean {
  const body = text.replaceAll('\r\n', '\n').replace(FRONT_MATTER, '').trim();
  return body === '' || /^#{1,6}(?:[ \t][^\n]*)?$/.test(body) || /^(?!\s*(?:[-*+>|]|\d+[.)][ \t]))[^\n]+\n(?:=+|-+)[ \t]*$/.test(body);
}

const keyOf = (scope: string): string => `coda-artifacts-markdown-mode:${scope}`;

export function openingMode(scope: string, text: string): Mode {
  try {
    const picked = localStorage.getItem(keyOf(scope));
    if (picked === 'edit' || picked === 'preview') return picked;
  } catch {
    // 记不下的页面里照内容定。
  }
  return unwritten(text) ? 'edit' : 'preview';
}

/** 人切过了。 */
export function rememberMode(scope: string, mode: Mode): void {
  try {
    localStorage.setItem(keyOf(scope), mode);
  } catch {
    // 记不下就只管这一次。
  }
}
