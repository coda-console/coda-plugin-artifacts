// 图片的格式说明（各成员见 index.mjs）。没有 home：首页不列图片，从文件菜单打开。
import { stemOf } from '../../../lib/names.mjs';

const TYPED = ['.jpg', '.jpeg', '.png', '.webp', '.heic', '.heif'];

export const image = Object.freeze({
  name: 'image',
  extensions: TYPED,
  typed: TYPED,
  editor: { page: './editor-image/index.html', workers: null, global: 'codaImage' },
  capabilities: ['layers', 'comments', 'history', 'proposals', 'links', 'agent', 'focus'],
  icon: 'M6 4h12a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2M4 16l4.500-4.500a2 2 0 0 1 2.800 0L19 19.200M14 9.500a1.500 1.500 0 1 0 3 0a1.500 1.500 0 1 0-3 0',
  words: { file: '图片', one: '这张图' },
  nameOf: (path) => stemOf({ typed: TYPED }, path.split('/').pop()) || '图片',
  titleOf: () => undefined,
  conflictNotice: () => '图在外面换过，已经换成新的那张。换之前的样子在版本历史里',
  async connect({ id, session, link, comments, reportAs }) {
    // 合成用的代码和模块写回文件时是同一份，从这里交给编辑器：编辑器的源码在 vendor/，引不到 lib/。
    const [{ connectLayers }, doc, core] = await Promise.all([import('../capabilities/layers.mjs'), import('../../../lib/image/doc.mjs'), import('../../../lib/image/core.mjs')]);
    const layers = connectLayers({ id, session, link, code: { doc, core }, report: reportAs('layers') });
    return {
      layers,
      comments: { ...comments, capability: layers.comments(comments.capability), take: undefined, close: undefined }, // 事件和关闭仍由原来那一份管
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
