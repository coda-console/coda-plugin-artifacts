// 锚在一段文字上的批注，和编辑器之间的换算。整份是一段文字的格式用（文档；以后的 HTML 也用），白板只用其中的算法（textTools）；由格式说明的 connect 接上。
// - 模块里锚存在线程的 location.text（{ quote, prefix, suffix, start }，lib/text/anchor.mjs），anchor 是空串；整份的批注是 location.whole === true。
//   编辑器的批注组件只认 anchor 一个字符串、空串就是整份。这里换算：交给编辑器时 anchor 是锚的 JSON（整份、认不出的是空串），收回来时拆回去。
//   编辑器因此不知道 location 里有什么，模块的账也不变。
// - 文字上的算法（比两份文字、锚的建立、定位）也从这里交给编辑器：编辑器的源码在 vendor/，引不到 lib/。
import { carry, isAnchor, locate, makeAnchor, realign, saidBefore, saying, step } from '../../../lib/text/anchor.mjs';
import { compareLines } from '../../../lib/text/compare.mjs';
import { mapEnd, mapStart, textHunks } from '../../../lib/text/diff.mjs';

const read = (anchor) => {
  try {
    const value = JSON.parse(anchor);
    return isAnchor(value) ? value : null;
  } catch {
    return null;
  }
};

/** 编辑器用的算法（runtime/src/capabilities.ts 的 TextTools）。锚在这里都是上面说的那个字符串。 */
export const textTools = Object.freeze({
  hunks: textHunks,
  compare: compareLines,
  /** 旧文字里的一段到了新文字的哪里；整段没了回答 null。 */
  follow({ from, to }, hunks) {
    const [start, end] = [mapStart(hunks, from), mapEnd(hunks, to)];
    return end > start ? { from: start, to: end } : null;
  },
  /** 给一段字建锚。`prior`：同一条换锚时原来的那个，当初说的原话带过去（从前没记的不补）；不给就是新说的，记下这几个字。 */
  anchor(text, { from, to }, prior) {
    const made = makeAnchor(text, from, to);
    return JSON.stringify(prior === undefined ? saying(made, text.slice(from, to)) : carry(read(prior), made));
  },
  /** 锚在这份文字的哪里：{ from, to, sure }；`sure` 为 false 是凭相近的字猜的。定不了回答 null。`hint` 是照改动换算过来的位置。 */
  locate(text, anchor, hint = null) {
    const value = read(anchor);
    const found = value && locate(text, value, hint && { start: hint.from, end: hint.to });
    return found ? { from: found.start, to: found.end, sure: found.how !== 'fuzzy' } : null;
  },
  /** 比两份文字换算出来的位置有没有对错行：回答对的位置，说不准回答 null。 */
  realign(before, after, was, now) {
    const found = realign(before, after, { start: was.from, end: was.to }, { start: now.from, end: now.to });
    return found && { from: found.start, to: found.end };
  },
  /** 指着的那段文字从 `before` 改成了 `after`：这个锚往后该记成什么样（挪了、记下改掉了）；照原样就回答 null。和模块落版时同一步。 */
  step(anchor, before, after) {
    const next = step(read(anchor), before, after);
    return next && JSON.stringify(next);
  },
  /** 锚记着的原话；太长的只有开头一截。 */
  quote: (anchor) => read(anchor)?.quote ?? '',
  /** 现在指着的字是 `words`（认不出给 null）：卡片上要写「原来说的是」时回答原话，不用写回答 null。 */
  said(anchor, words) {
    const value = read(anchor);
    if (words === null) return value?.said ?? null;
    return saidBefore(value, words);
  },
});

const shown = (thread) => ({ ...thread, anchor: isAnchor(thread.location?.text) ? JSON.stringify(thread.location.text) : '' });
const stored = (anchor, location = {}) => {
  const text = read(anchor);
  return { anchor: '', location: text ? { ...location, text } : { ...location, whole: true } };
};

/** 包一层 comments 能力（comments.mjs 的 capability）。 */
export function textComments(comments) {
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
