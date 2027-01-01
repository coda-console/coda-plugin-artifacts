// 三维（.glb）的格式说明（各成员见 index.mjs）。
import { stemOf } from '../../../lib/names.mjs';
import { BACKGROUND } from '../../../lib/three-d/background.mjs';
import { thumb as picture } from './image.mjs';

const TYPED = ['.glb'];

/** 面板上三维自己的话（capabilities/proposals.mjs 的 words 和编辑器的面板要的）。 */
const PANEL_WORDS = Object.freeze({
  gone: '要动的那一件已经不在了',
  unreadable: (list) => `放不回文件：${list.map(({ what, reason }) => `${what}（${reason}）`).join('、')}`,
  unfit: () => '模型收不下这次改动，可以请助手改一改',
  notReady: '现在还不能写进模型',
  lagging: '模型的同步没跟上，请稍后再点一次',
  stale: '模型刚变了，效果已经重算，再看一眼',
  offline: '不确定写进去没有',
  locked: '要动的那一件改不了，这次什么都没写',
  refused: '模型没收下这次改动，什么都没写',
  recomputed: '模型变了，效果已按现在的重算',
  unsaved: '还有没存好的改动',
  unread: '采纳之前的样子还没读到，正在重试',
  unsure: '还不确定写进去没有，连上就查',
  landed: '刚才那次已经写进去了',
  lost: '刚才那次没写进去，可以再点「采纳」',
  lostAtRest: '刚才那次没写进去',
});

/**
 * 批注的位置和编辑器手里那一串的换算：整个模型是空串，别的就是位置那一段 JSON 本身（样子见 lib/three-d/README.md「批注里的位置」）。
 * 照哪一份原件说的（`src`）由编辑器写进去：只有它知道画面上是哪一份。
 */
export const modelPlaces = Object.freeze({
  shown: (location) => (typeof location?.part === 'string' && (location.part !== 'model' || location.point) ? JSON.stringify(location) : ''),
  stored: (anchor) => (anchor === '' ? { part: 'model' } : JSON.parse(anchor)),
});

/** 首页的小图：一件东西要看得见整个，卡面不是正方的也整张放下，露出来的两边和图底一个颜色。 */
function thumb(data) {
  const node = picture(data);
  Object.assign(node.style, { objectFit: 'contain', background: `rgb(${BACKGROUND.join(' ')})` });
  return node;
}

export const threeD = Object.freeze({
  name: 'three-d',
  extensions: TYPED,
  typed: TYPED,
  editor: { page: './editor-model/index.html', workers: null, global: 'codaModel' },
  capabilities: ['parts', 'comments', 'history', 'proposals', 'focus'],
  face: true,
  pixels: true,
  icon: 'M12 3l8 4.500v9L12 21l-8-4.500v-9zM4 7.500l8 4.500 8-4.500M12 12v9',
  words: { file: '模型', one: '这个模型' },
  home: { label: '三维', look: 'cards', untitled: true, thumb },
  nameOf: (path) => stemOf({ typed: TYPED }, path.split('/').pop()) || '模型',
  titleOf: () => undefined,
  conflictNotice: () => '模型在外面换过，已经换成新的。换之前的样子在版本历史里',
  async connect({ id, session, link, comments, history, reportAs, spawn }) {
    // 认件、叫法、角度时刻、藏的规则、两版怎么比和模块用的是同一份，从这里交给编辑器：编辑器的源码在 vendor/，引不到 lib/。
    const [{ connectParts }, { placedComments }, glb, parts, view, size, { threeDPlaces: places }, shown, { compare }, edit, extent, ask, { connectProposals }, { threeDKit }] = await Promise.all([
      import('../capabilities/parts.mjs'), import('../capabilities/text-comments.mjs'),
      import('../../../lib/three-d/glb.mjs'), import('../../../lib/three-d/parts.mjs'), import('../../../lib/three-d/view.mjs'), import('../../../lib/three-d/size.mjs'),
      import('../../../lib/formats/three-d-places.mjs'),
      import('../../../lib/three-d/shown.mjs'), import('../../../lib/three-d/compare.mjs'), import('../../../lib/three-d/edit.mjs'),
      import('../../../lib/three-d/extent.mjs'), import('../../../lib/three-d/useful.mjs'), import('../capabilities/proposals.mjs'), import('../../../lib/proposal/kits/three-d.mjs'),
    ]);
    const table = connectParts({ id, session, link, code: { glb, parts, view, size, places, shown, compare, edit, extent, ask }, panel: PANEL_WORDS, report: reportAs('parts'), words: threeD.words });
    // 回到旧版本也算一步里的事：带着这一页那一栈的名字，做成了重问下一步撤什么。
    history.more = { stack: table.stack };
    const onModel = placedComments(comments.capability, modelPlaces);
    const format = {
      kit: threeDKit, apply: { isPath: (path) => path === 'model' || path.startsWith('parts/') }, isGone: (message) => message.startsWith('没有这一件'), words: PANEL_WORDS,
      // 归、比都一项一项来（左右、高低各算一项），和按步撤销的是同一份分法。
      items: { itemsOf: (_, data) => edit.itemsOf(data), putItem: (_, data, item, value) => edit.putItem(data, item, value) },
    };
    const proposals = connectProposals({ id, session, link, format, comments: onModel, more: { stack: table.stack }, spawn });
    /** 做成了：下一步撤什么跟着变。 */
    const counted = (run) => async (...args) => {
      const answer = await run(...args);
      table.again();
      return answer;
    };
    // 零件表在前：改动先进画面，面板才听说有了新的一版。
    return {
      parts: table,
      proposals: { ...proposals, capability: { ...proposals.capability, commit: counted(proposals.capability.commit) } },
      history: { ...history, capability: { ...history.capability, restore: counted(history.capability.restore) }, take: undefined, close: undefined }, // 仍由原来那一份管
      comments: { ...comments, capability: onModel, take: undefined, close: undefined }, // 仍由原来那一份管
    };
  },
  inspect: ({ path, documents }) => ({ model: { name: path, parts: documents.filter((doc) => doc.path.startsWith('parts/')).length } }),
  rendered: {
    id: 'model-rendered', label: '画面', empty: '还没有打开模型',
    look({ model: opened }) {
      if (!opened) return null;
      const box = document.querySelector('#root canvas')?.getBoundingClientRect();
      const ok = Boolean(box && box.width > 0 && box.height > 0);
      return { ok, detail: `${opened.name}：打开时 ${opened.parts} 件，${ok ? `画在 ${Math.round(box.width)}×${Math.round(box.height)} 里` : '画布没有出来'}` };
    },
  },
});
