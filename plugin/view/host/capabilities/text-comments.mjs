// 锚在一段文字上的批注，和编辑器之间的换算。整份是一段文字的格式用（文档；以后的 HTML 也用），由格式说明的 connect 接上。
// - 模块里锚存在线程的 location.text（{ quote, prefix, suffix, start }，lib/text/anchor.mjs），anchor 是空串；整份的批注是 location.whole === true。
//   编辑器的批注组件只认 anchor 一个字符串、空串就是整份。这里换算：交给编辑器时 anchor 是锚的 JSON（整份、认不出的是空串），收回来时拆回去。
//   编辑器因此不知道 location 里有什么，模块的账也不变。
// - 文字上的算法（比两份文字、锚的建立、定位）在 words.mjs，这里一并交出去。
import { isAnchor } from '../../../lib/text/anchor.mjs';
import { anchoredComments } from './anchored-comments.mjs';
import { read, textTools } from './words.mjs';

export { textTools };

const stored = (anchor, location = {}) => {
  const text = read(anchor);
  return { anchor: '', location: text ? { ...location, text } : { ...location, whole: true } };
};

/** 包一层 comments 能力（comments.mjs 的 capability）。 */
export const textComments = (comments) => anchoredComments(comments, {
  shown: (thread) => (isAnchor(thread.location?.text) ? JSON.stringify(thread.location.text) : ''),
  stored,
});
