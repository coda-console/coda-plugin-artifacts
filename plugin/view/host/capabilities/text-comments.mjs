// 锚写在线程 location 里的批注，和编辑器之间的换算。整份是一段文字的格式用（文档、网页），由格式说明的 connect 接上。
// - 模块里锚存在线程的 location.text（{ quote, prefix, suffix, start }，lib/text/anchor.mjs），anchor 是空串；整份的批注是 location.whole === true。
//   编辑器的批注组件只认 anchor 一个字符串、空串就是整份。这里换算：交给编辑器时 anchor 是锚的 JSON（整份、认不出的是空串），收回来时拆回去。
//   编辑器因此不知道 location 里有什么，模块的账也不变。
// - 文字上的算法（比两份文字、锚的建立、定位）在 words.mjs，这里一并交出去。
import { carryLine, isAnchor, locateLine, makeAnchor, modern, plain, saying } from '../../../lib/text/anchor.mjs';
import { found, read, textTools as wordTools } from './words.mjs';

/** 文档用的那一份：定位照一行一行的文字来（locateLine），和模块写信、回答助手时一样。 */
export const textTools = Object.freeze({ ...wordTools, locate: (text, anchor, hint = null) => found(text, anchor, hint, locateLine), anchor(text, { from, to }, prior) {
  const made = makeAnchor(text, from, to);
  return JSON.stringify(prior === undefined ? saying(made, text.slice(from, to)) : carryLine(read(prior), made, text));
} });

const stored = (anchor, location = {}) => {
  const text = read(anchor);
  return text ? { ...location, text } : { ...location, whole: true };
};

/**
 * 包一层 comments 能力（comments.mjs 的 capability）：锚是一段文字。
 * `raw()`：文件的原文（还没取到是 null）。编辑器里只有 \n，从前照 \r\n 记的长锚在这里对着原文换好再交出去；账上还是原来那个，挪的时候照它说。
 */
export function textComments(comments, raw = () => null) {
  const renewed = new Map(); // 对着原文换好的：账上的 → 交给编辑器的。原文往后会改，换好一次就一直用它
  const booked = new Map(); // 线程 → 最近一次交出去的 { handed, anchor: 账上的 }，只记换过的
  const handed = (id, anchor) => {
    const key = JSON.stringify(anchor);
    const source = raw();
    booked.delete(id);
    if (source === null) return key;
    const next = renewed.get(key) ?? JSON.stringify(modern(source, anchor));
    if (next === key) return key;
    if (next !== JSON.stringify(plain(anchor))) renewed.set(key, next);
    booked.set(id, { handed: next, anchor });
    return next;
  };
  return placedComments(comments, {
    shown: (location, id) => (isAnchor(location?.text) ? handed(id, location.text) : ''),
    stored,
    was: (id, from, location) => (booked.get(id)?.handed === from ? { ...location, text: booked.get(id).anchor } : stored(from, location)),
  });
}

/**
 * 同上，锚怎么换算由 `how` 定：`shown(location, 线程编号)` 是编辑器手里的字符串，`stored(锚, 原来的 location)` 换回去；
 * `was(线程编号, 编辑器说的锚, 原来的 location)` 可选：它在账上是什么样子，没给就照 stored 换。
 */
export function placedComments(comments, how) {
  const shown = (thread) => ({ ...thread, anchor: how.shown(thread.location, thread.id) });
  const stored = (anchor, location) => ({ anchor: '', location: how.stored(anchor, location) });
  const was = how.was ?? ((_id, from, location) => how.stored(from, location));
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
      return one(comments.move(thread, next.anchor, next.location, from === undefined ? {} : { was: was(thread, from, location) }));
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
