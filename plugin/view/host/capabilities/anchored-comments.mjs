// 批注的锚在存储里和在编辑器里不是一个样子的格式用：包一层 comments 能力，进出各换一次。
// 编辑器的批注组件只认 `anchor` 一个字符串、空串就是整份；模块里锚可能存在线程的 `location` 里（文字的、参数的）。
//
// `shown(thread)`：交给编辑器的 anchor 字符串。`stored(anchor, location)`：收回来时拆成 { anchor, location }。
export function anchoredComments(comments, { shown, stored }) {
  const show = (thread) => ({ ...thread, anchor: shown(thread) });
  const one = (answer) => answer.then(show);
  return {
    ...comments,
    list: async () => (await comments.list()).map(show),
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
    onChange: (listener) => comments.onChange((threads) => listener(threads.map(show))),
    handout: comments.handout && {
      ...comments.handout,
      async send() {
        const answer = await comments.handout.send();
        return { ...answer, threads: answer.threads.map(show) };
      },
    },
  };
}
