// 锚写在线程 location 里的批注，和编辑器之间的换算。整份是一段文字的格式用（文档、网页），由格式说明的 connect 接上。
// - 模块里锚存在线程的 location.text（{ quote, prefix, suffix, start }，lib/text/anchor.mjs），anchor 是空串；整份的批注是 location.whole === true。
//   编辑器的批注组件只认 anchor 一个字符串、空串就是整份。这里换算：交给编辑器时 anchor 是锚的 JSON（整份、认不出的是空串），收回来时拆回去。
//   编辑器因此不知道 location 里有什么，模块的账也不变。
// - 文字上的算法（比两份文字、锚的建立、定位）在 words.mjs，这里一并交出去。
import { carryLine, isAnchor, locateLine, makeAnchor, saying } from '../../../lib/text/anchor.mjs';
import { found, read, textTools as wordTools } from './words.mjs';

/** 文档用的那一份：定位照一行一行的文字来（locateLine），和模块写信、回答助手时一样。 */
export const textTools = Object.freeze({ ...wordTools, locate: (text, anchor, hint = null) => found(text, anchor, hint, locateLine), anchor(text, { from, to }, prior) {
  const made = makeAnchor(text, from, to);
  return JSON.stringify(prior === undefined ? saying(made, text.slice(from, to)) : carryLine(read(prior), made, text));
} });

/** 锚是一段文字：`shown` 线程的 location → 编辑器手里的字符串，`stored` 换回去。 */
const TEXT = {
  shown: (location) => (isAnchor(location?.text) ? JSON.stringify(location.text) : ''),
  stored(anchor, location = {}) {
    const text = read(anchor);
    return text ? { ...location, text } : { ...location, whole: true };
  },
};

/** 包一层 comments 能力（comments.mjs 的 capability）。 */
export const textComments = (comments) => placedComments(comments, TEXT);

/** 同上，锚怎么换算由 `{ shown(location), stored(锚, 原来的 location) }` 定。 */
export function placedComments(comments, how) {
  const shown = (thread) => ({ ...thread, anchor: how.shown(thread.location) });
  const stored = (anchor, location) => ({ anchor: '', location: how.stored(anchor, location) });
  const one = (answer) => answer.then(shown);
  return {
    ...comments,
    list: async () => (await comments.list()).map(shown),
    create: ({ anchor, location, ...rest }) => one(comments.create({ ...rest, ...stored(anchor, location) })),
    reply: (...args) => one(comments.reply(...args)),
    edit: (...args) => one(comments.edit(...args)),
    react: (...args) => one(comments.react(...args)),
    setResolved: (...args) => one(comments.setResolved(...args)),
    sendToAgent: (...args) => one(comments.sendToAgent(...args)),
    ...(comments.prepareSend && { prepareSend() {
      const { to, send } = comments.prepareSend();
      return { to, send: (...args) => one(send(...args)) };
    } }),
    /** `from`：锚还是它时才挪（助手写入、别的窗口可能先挪过了），对不上以 conflict 失败。 */
    async move(thread, anchor, location, { from } = {}) {
      const next = stored(anchor, location);
      return one(comments.move(thread, next.anchor, next.location, from === undefined ? {} : { was: stored(from, location).location }));
    },
    onChange: (listener) => comments.onChange((threads) => listener(threads.map(shown))),
    handout: comments.handout && {
      ...comments.handout,
      async send() {
        const answer = await comments.handout.send();
        return { ...answer, threads: answer.threads.map(shown) };
      },
    },
  };
}
