// 参数文件（.tune）的格式说明（各成员见 index.mjs）。列在「全部文件」里，不能在那里新建：画面读着哪一份由助手写在代码里。
import { stemOf } from '../../../lib/names.mjs';

const TYPED = ['.tune']; // 和适配器的一致（测试核对）

// 面板上参数文件自己的话（各项的用处见 markdown.mjs）。
const PANEL_WORDS = Object.freeze({
  gone: '要动的参数已经不在了',
  unreadable: (list) => `参数文件收不下这些改动：${list.map(({ path, reason }) => `${path}（${reason}）`).join('、')}`,
  unfit: () => '参数文件收不下这次改动，可以请助手改一改',
  notReady: '现在还不能写进参数文件',
  lagging: '参数文件的同步没跟上，请稍后再点一次',
  stale: '参数刚变了，效果已经重算，再看一眼',
  offline: '不确定写进去没有',
  locked: '要动的内容锁着，这次什么都没写',
  refused: '参数文件没收下这次改动，什么都没写',
  recomputed: '参数变了，效果已按现在的重算',
  unsaved: '还有没保存的改动',
  unread: '采纳之前的样子还没读到，正在重试',
  unsure: '还不确定写进去没有，连上就查',
  landed: '刚才那次已经写进去了',
  lost: '刚才那次没写进去，可以再点「采纳」',
  lostAtRest: '刚才那次没写进去',
});

/** 没存上、又和现在对不上的那几处：每个参数最后要改成什么。 */
const unsaidOf = (steps) => [...new Map(steps.map(({ key, write }) => {
  const { value } = write.data ?? write.patch ?? {};
  return [key, `${key.slice('keys/'.length)}：${value === undefined ? '去掉' : value === true ? '开' : value === false ? '关' : value === '' ? '空着' : value}`];
})).values()];

export const tune = Object.freeze({
  name: 'tune',
  extensions: ['.tune'],
  editor: { page: './editor-tune/index.html', workers: null, global: 'codaTune' },
  capabilities: ['params', 'live', 'comments', 'history', 'proposals', 'focus'],
  icon: 'M4 8h8M18 8h2M4 16h2M12 16h8M12 8a3 3 0 1 0 6 0a3 3 0 1 0-6 0M6 16a3 3 0 1 0 6 0a3 3 0 1 0-6 0',
  words: { file: '参数文件', one: '这份参数文件' },
  home: { typed: TYPED, look: 'rows', create: false, label: '参数' },
  nameOf: (path) => stemOf({ typed: TYPED }, path.split('/').pop()) || '参数文件',
  titleOf: () => undefined,
  conflictNotice: (event) => `文件在别处被改了，${event.id ? `参数 ${event.id} ` : ''}留的是文件里的那份。你写的那份在版本历史里`,
  async connect({ id, path, session, target, link, view, comments, write, unsent, reportAs }) {
    const [{ connectParams }, { connectLive }, { connectProposals }, { paramComments }, { tuneFormat }, { tuneKit }, { readInputs }] = await Promise.all([
      import('../capabilities/params.mjs'), import('../capabilities/live.mjs'), import('../capabilities/proposals.mjs'), import('../capabilities/param-comments.mjs'),
      import('../../../lib/formats/tune.mjs'), import('../../../lib/proposal/kits/tune.mjs'), import('../../../lib/proposal/schema.mjs'),
    ]);
    const onParams = paramComments(comments.capability); // 编辑器和面板清单看到同一个样子的锚
    const { isPath, validate } = tuneFormat;
    const live = connectLive({ id, view, link, floating: { session, path, to: () => target?.() ?? session } });
    const format = { kit: tuneKit, apply: { isPath }, isGone: () => false, words: PANEL_WORDS };
    const params = connectParams({ link, write, unsent, report: reportAs('params'), isPath, validate });
    /** 编号和参数同名的控件停在参数现在的值上：超范围的夹进来，对不上类型的不管。 */
    const stops = (proposal, docs) => readInputs(proposal, Object.fromEntries(proposal.controls.flatMap(({ id: name }) => (Object.hasOwn(docs, `keys/${name}`) ? [[name, docs[`keys/${name}`].value]] : []))));
    const proposals = connectProposals({ id, session, link, format, comments: onParams, outward: live.outward });
    // 参数在前：改动先进清单，面板才听说有了新的一版。
    return {
      params: { ...params, capability: { ...params.capability, stops, words: PANEL_WORDS }, recovery: { probe: 'keys/unsent-probe', words: unsaidOf, dropUndone: true } }, proposals, live,
      comments: { ...comments, capability: onParams, take: undefined, close: undefined }, // 事件和关闭仍由原来那一份管
    };
  },
  inspect: ({ path, documents }) => ({ params: { name: path, count: documents.filter((doc) => doc.path.startsWith('keys/')).length } }),
  rendered: {
    id: 'params-rendered', label: '参数清单', empty: '还没有打开参数文件',
    look({ params: opened }) {
      if (!opened) return null;
      const rows = [...document.querySelectorAll('#root [data-key]')].filter((row) => row.getBoundingClientRect().height > 0).length;
      return { ok: rows > 0 || opened.count === 0, detail: `${opened.name}：打开时 ${opened.count} 个参数，画出来 ${rows} 行` };
    },
  },
});
