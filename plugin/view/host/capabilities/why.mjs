// 问网页里的一样东西「现在的样子由谁决定」，对一个在跑的框：page.mjs 每个框起一个，框撤下就关。
// - 第一次问才载入算法（lib/html/why.mjs）和送进框的那一段（lib/oa/page-why.mjs），一个框只送一回。
// - 只管问和对上哪一句答话；答的是哪一份文字、作不作数由 page.mjs 核对。
const load = () => Promise.all([import('../../../lib/html/why.mjs'), import('../../../lib/oa/page-why.mjs')]).then(([{ askAbout, lookWords, LOOK_PROPS }, { WHY_SCRIPT }]) => ({ askAbout, lookWords, props: LOOK_PROPS, code: WHY_SCRIPT }));

let prepared = null; // 最近问过的那一份文字：{ text, about }，几个框共用
const about = (text, askAbout) => {
  if (prepared?.text !== text) prepared = { text, its: askAbout(text) };
  return prepared.its;
};

/** `say(句)`：对那个框说。`tools`：测试换的。 */
export function createAsker({ say, tools = load }) {
  const waiting = new Map(); // 问话的编号 → 收答话的
  let count = 0;
  let closed = false;
  let added = null; // Promise<送进去了没有>
  let entered = null;
  return {
    /** 照 `text` 这一份问 `at`。框撤了、送不进去、找不到那样东西是 null。 */
    async ask(text, at, props) {
      const { askAbout, lookWords, props: usual, code } = await tools();
      if (closed) return null;
      added ??= new Promise((done) => {
        entered = done;
        say({ kind: 'add', name: 'why', code });
      });
      if (!(await added) || closed) return null;
      const { raw, explain } = about(text, askAbout);
      const id = ++count;
      const answer = await new Promise((done) => {
        waiting.set(id, done);
        say({ kind: 'why', id, at, props: [...(props ?? usual)], raw });
      });
      const facts = answer && explain(answer);
      return facts && { facts, unread: answer.unread, words: lookWords(facts, answer.unread) };
    },
    /** 框里说的一句，是这里等着的就收下。 */
    hear(message) {
      if (message.kind === 'added') entered?.(message.ok);
      else {
        waiting.get(message.id)?.(message.found && message);
        waiting.delete(message.id);
      }
    },
    /** 没答的都当没有。 */
    close() {
      closed = true;
      entered?.(false);
      for (const done of waiting.values()) done(null);
      waiting.clear();
    },
  };
}
