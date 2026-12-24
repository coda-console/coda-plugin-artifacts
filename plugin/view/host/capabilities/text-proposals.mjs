// 文字上的可调面板要宿主给的几样（runtime/src/capabilities.ts 的 TextProposals）。面板本身在编辑器里（markdown-editor 的 panel.ts，
// 和格式无关的部分与白板共用 editor-kit/src/proposals.ts）；按差异认「改到了哪几处」的纯函数在 lib/text/，编辑器包不进它们。
import { effectMarks } from '../../../lib/text/marks.mjs';
import { adoptionOf, stands, startOf } from '../../../lib/text/origin.mjs';
import { toEditor } from '../../../lib/text/sync.mjs';

/** `words`：格式说明里面板的话。文字一律带文件自己的换行写法。 */
export const textProposals = (words) => ({
  adoptionOf: (own, before, after, earlier) => ({ ...own, ...adoptionOf(own, before, after, earlier) }),
  stands,
  startOf,
  // 画的那一份按编辑器的换行写法。
  effect(before, after) {
    const [was, is] = [toEditor(before), toEditor(after)];
    return { text: is, marks: (deleted) => effectMarks(was, is, deleted) };
  },
  words,
});
