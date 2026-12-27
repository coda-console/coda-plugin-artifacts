// 调整面板要问网页的，对一个在跑的框：page.mjs 每个框起一个，框撤下就关。
// 第一次问才载入算法（lib/html/touched.mjs）和送进框的那一段（lib/oa/page-tune.mjs），一个框只送一回。
const load = () => Promise.all([import('../../../lib/html/touched.mjs'), import('../../../lib/oa/page-tune.mjs')]).then(([{ touched }, { TUNE_SCRIPT }]) => ({ touched, code: TUNE_SCRIPT }));

/** `say(句)`：对那个框说。`tools`：测试换的。 */
export function createTuneAsker({ say, tools = load }) {
  const waiting = new Map(); // 问话的编号 → 收答话的
  let count = 0;
  let closed = false;
  let added = null; // Promise<送进去了没有>
  let entered = null;
  async function ask(what) {
    const { code } = await tools();
    if (closed) return null;
    added ??= new Promise((done) => {
      entered = done;
      say({ kind: 'add', name: 'tune', code });
    });
    if (!(await added) || closed) return null;
    const id = ++count;
    return new Promise((done) => {
      waiting.set(id, done);
      say({ kind: 'tune', id, ask: what });
    });
  }
  return {
    /** 从 `from` 换到 `to` 里的随便哪一份，动到的是现在看得见的哪几样（编号）。框撤了、送不进去是 null。 */
    async touched(from, to) {
      const { touched } = await tools();
      const picks = touched(from, to);
      return picks.length === 0 ? [] : (await ask({ picks }))?.[0] ?? null;
    },
    /** 这会儿页面有什么毛病（runtime 的 PageFlaws）。框撤了、送不进去是 null。 */
    async flaws() {
      const said = await ask({ flaws: true });
      return said && { view: said[0][0], over: said[0][1], wide: said[1], cut: said[2] };
    },
    /** 框里说的一句，是这里等着的就收下。 */
    hear(message) {
      if (message.kind === 'added') return entered?.(message.ok);
      waiting.get(message.id)?.(message.said);
      waiting.delete(message.id);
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
