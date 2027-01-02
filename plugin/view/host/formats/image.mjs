// 图片的格式说明（各成员见 index.mjs）。
import { stemOf } from '../../../lib/names.mjs';

const TYPED = ['.jpg', '.jpeg', '.png', '.webp', '.heic', '.heif'];

// 面板上图片自己的话（各项的用处见 markdown.mjs）。
const PANEL_WORDS = Object.freeze({
  gone: '要动的那一层已经不在了',
  unreadable: (list) => `图片收不下这些改动：${list.map(({ path, reason }) => `${path}（${reason}）`).join('、')}`,
  unfit: () => '图片收不下这次改动，可以请助手改一改',
  notReady: '现在还不能写进图片',
  lagging: '图片的同步没跟上，请稍后再点一次',
  stale: '图刚变了，效果已经重算，再看一眼',
  offline: '不确定写进去没有',
  locked: '要动的那一层锁着，这次什么都没写',
  refused: '图片没收下这次改动，什么都没写',
  recomputed: '图变了，效果已按现在的重算',
  unsaved: '还有没存好的改动',
  unread: '采纳之前的样子还没读到，正在重试',
  unsure: '还不确定写进去没有，连上就查',
  landed: '刚才那次已经写进去了',
  lost: '刚才那次没写进去，可以再点「采纳」',
  lostAtRest: '刚才那次没写进去',
});

/** 首页的小图：模块画好的一张（data: 的 WebP），铺满、居中裁（样式在 files-page.css）。三维的在它上面改成整张放下。 */
export function thumb({ picture }) {
  const node = document.createElement('img');
  node.alt = '';
  node.draggable = false;
  node.src = picture;
  return node;
}

export const image = Object.freeze({
  name: 'image',
  extensions: TYPED,
  typed: TYPED,
  editor: { page: './editor-image/index.html', workers: null, global: 'codaImage' },
  capabilities: ['layers', 'comments', 'history', 'proposals', 'focus'],
  face: true,
  pixels: true,
  icon: 'M6 4h12a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2M4 16l4.500-4.500a2 2 0 0 1 2.800 0L19 19.200M14 9.500a1.500 1.500 0 1 0 3 0a1.500 1.500 0 1 0-3 0',
  words: { file: '图片', one: '这张图' },
  home: { look: 'cards', untitled: true, thumb },
  nameOf: (path) => stemOf({ typed: TYPED }, path.split('/').pop()) || '图片',
  titleOf: () => undefined,
  conflictNotice: () => '图在外面换过，已经换成新的那张。换之前的样子在版本历史里',
  async connect({ id, session, link, comments, history, reportAs, spawn }) {
    // 合成用的代码和模块写回文件时是同一份，从这里交给编辑器：编辑器的源码在 vendor/，引不到 lib/。
    const [{ connectLayers }, { connectProposals }, doc, core, scene, frame, warp, base, items, area, { imageKit }] = await Promise.all([
      import('../capabilities/layers.mjs'), import('../capabilities/proposals.mjs'), import('../../../lib/image/doc.mjs'), import('../../../lib/image/core.mjs'), import('../../../lib/image/scene.mjs'), import('../../../lib/image/frame.mjs'), import('../../../lib/image/warp.mjs'), import('../../../lib/image/base.mjs'), import('../../../lib/image/items.mjs'), import('../../../lib/image/area.mjs'), import('../../../lib/proposal/kits/image.mjs'),
    ]);
    const layers = connectLayers({ id, session, link, code: { doc, core, scene, frame, warp, base, items, area }, report: reportAs('layers') });
    const { stack } = layers;
    const onLayers = layers.comments(comments.capability);
    const format = { kit: imageKit, apply: { isPath: doc.isPath, isLocked: (path, data) => data?.locked === true, blankOf: doc.blankOf }, isGone: (message) => message.startsWith('没有图层 '), words: PANEL_WORDS };
    const proposals = connectProposals({ id, session, link, format, comments: onLayers, more: { stack }, spawn });
    /** 做成了：下一步撤什么跟着变。 */
    const counted = (run) => async (...args) => {
      const answer = await run(...args);
      layers.again();
      return answer;
    };
    history.more = { stack };
    // 图层在前：改动先进画面，面板才听说有了新的一版。
    return {
      layers: { ...layers, capability: { ...layers.capability, words: PANEL_WORDS } },
      proposals: { ...proposals, capability: { ...proposals.capability, commit: counted(proposals.capability.commit) } },
      history: { ...history, capability: { ...history.capability, restore: counted(history.capability.restore) }, take: undefined, close: undefined }, // 这两样的事件和关闭
      comments: { ...comments, capability: onLayers, take: undefined, close: undefined }, // 仍由原来那一份管
    };
  },
  inspect: ({ path, documents }) => ({ image: { name: path, layers: documents.filter((doc) => doc.path.startsWith('layers/')).length } }),
  rendered: {
    id: 'image-rendered', label: '画面', empty: '还没有打开图片',
    look({ image: opened }) {
      if (!opened) return null;
      const drawn = Number(document.querySelector('#root [data-image-drawn]')?.dataset.imageDrawn ?? 0);
      return { ok: drawn > 0, detail: `${opened.name}：打开时 ${opened.layers} 层，画了 ${drawn} 格` };
    },
  },
});
