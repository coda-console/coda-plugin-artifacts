// 各测试台「请助手做」那几步共用的读法：卡片开没开、说的是谁、写着什么、小条到哪一步了。动手的各台自己来，点按的造法不一样。
//   each(选择器, 看什么)   页面里看得见的那些（封闭的影子里的也算）各看一眼；「看什么」是页面里的函数，不给就看上面的字
//   until(等什么, 看一眼, 最多几毫秒)
export const CARD = '.ask[data-size=full]';
export const SMALL = '.ask[data-size=small]';

export function askReads(each, until) {
  const first = async (selector, look) => (await each(selector, look))[0] ?? null;
  return {
    has: async (selector) => (await each(selector, '() => true')).length > 0,
    /** 卡片头上写的那个名字；没开着是 null，下同。 */
    about: (card = CARD) => first(`${card} .ask-head b`),
    written: (card = CARD) => first(`${card} textarea`, '(node) => node.value'),
    rows: () => each(`${CARD} .ask-row`, '(node) => node.dataset.row'),
    /** 卡片里的词；`more`：再挑一道，比如灰着的。 */
    words: (more = '') => each(`${CARD} .ask-word${more}`, '(node) => node.dataset.word'),
    lit: (card = CARD) => each(`${card} .ask-word[aria-pressed=true]`, '(node) => node.dataset.word'),
    /** 等小条到这一步、写着这几个字，回答上面的字。 */
    async strip(state, said = '') {
      let all = [];
      return until(`小条：${state}${said && `「${said}」`}`, async () => {
        all = await each('.ask-strip', '(node) => [node.dataset.state, node.textContent]');
        return all.find(([at, words]) => at === state && words.includes(said))?.[1];
      }, 15_000).catch((error) => { throw new Error(`${error.message}；小条现在是 ${JSON.stringify(all)}`); });
    },
  };
}
