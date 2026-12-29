// 锚写在线程 location 里的批注，和编辑器之间的换算。整份是一段文字的格式用（文档、网页），由格式说明的 connect 接上。
// - 模块里锚存在线程的 location.text（{ quote, prefix, suffix, start }，lib/text/anchor.mjs），anchor 是空串；整份的批注是 location.whole === true。
//   编辑器的批注组件只认 anchor 一个字符串、空串就是整份。这里换算：交给编辑器时 anchor 是锚的 JSON（整份、认不出的是空串），收回来时拆回去。
//   编辑器因此不知道 location 里有什么，模块的账也不变。
// - 说着几处的，线程上另有 places：第二处到最后一处，每项 { anchor, location }，换算同头一处；只有一处的没有这个键。新写一条时给 [{ anchor, location? }]，挪一处时用 nth 说第几处（头一处是 0）。
// - 文字上的算法（比两份文字、锚的建立、定位）在 words.mjs，这里一并交出去。
import { isAnchor } from '../../../lib/text/anchor.mjs';
import { read } from './words.mjs';

export { textTools } from './words.mjs';

const stored = (anchor, location = {}) => {
  const text = read(anchor);
  return text ? { ...location, text } : { ...location, whole: true };
};

/** 包一层 comments 能力（comments.mjs 的 capability）：锚是一段文字。 */
export const textComments = (comments) => placedComments(comments, { shown: (location) => (isAnchor(location?.text) ? JSON.stringify(location.text) : ''), stored });

/**
 * 同上，锚怎么换算由 `how` 定：`shown(location)` 是编辑器手里的字符串，`stored(锚, 原来的 location)` 换回去。
 */
export function placedComments(comments, how) {
  const shown = (thread) => ({ ...thread, anchor: how.shown(thread.location), ...(thread.places ? { places: thread.places.map((location) => ({ anchor: how.shown(location), location })) } : {}) });
  const stored = (anchor, location) => ({ anchor: '', location: how.stored(anchor, location) });
  const one = (answer) => answer.then(shown);
  return {
    ...comments,
    list: async () => (await comments.list()).map(shown),
    create: ({ anchor, location, places, ...rest }) => one(comments.create({ ...rest, ...stored(anchor, location), ...(places?.length > 0 ? { places: places.map((place) => how.stored(place.anchor, place.location)) } : {}) })),
    reply: (...args) => one(comments.reply(...args)),
    edit: (...args) => one(comments.edit(...args)),
    react: (...args) => one(comments.react(...args)),
    setResolved: (...args) => one(comments.setResolved(...args)),
    sendToAgent: (...args) => one(comments.sendToAgent(...args)),
    ...(comments.prepareSend && { prepareSend() {
      const { to, send } = comments.prepareSend();
      return { to, send: (...args) => one(send(...args)) };
    } }),
    /** `from`：锚还是它时才挪（助手写入、别的窗口可能先挪过了），对不上以 conflict 失败。`location` 是那一处原来的；`nth`：第几处，不给是头一处。 */
    async move(thread, anchor, location, { from, nth } = {}) {
      const next = stored(anchor, location);
      return one(comments.move(thread, next.anchor, next.location, { ...(from === undefined ? {} : { was: how.stored(from, location) }), ...(nth ? { nth } : {}) }));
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
