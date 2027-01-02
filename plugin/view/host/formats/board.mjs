// 白板的格式说明（各成员见 index.mjs）。

import { BOARD_TYPED, boardLabel } from '../../../lib/formats/board-names.mjs';
import { drawBoard } from './board-thumb.mjs';

/** 标题从快照和后续变更取得，文件路径始终保留在详情里。和模块列文件时用同一份规则。 */
export const boardName = boardLabel;

function renderedIds() {
  const ids = new Set();
  for (const node of document.querySelectorAll('#root [data-wb-id]')) {
    const box = node.getBoundingClientRect();
    if (box.width > 0 && box.height > 0) ids.add(node.getAttribute('data-wb-id'));
  }
  return ids;
}

// 面板上白板自己的话。
const PANEL_WORDS = Object.freeze({
  gone: '要动的内容已经不在白板上了',
  unreadable: (list) => `白板认不出这些元素：${list.map(({ path, reason }) => (reason ? `${path}（${reason}）` : path)).join('、')}`,
  unfit: (list) => `${list[0].what}${list.length > 1 ? `等 ${list.length} 个` : ''}放不进白板，可以请助手改一改`,
  notReady: '现在还不能写进白板',
  lagging: '白板的同步没跟上，请稍后再点一次',
  stale: '白板刚变了',
  offline: '不确定写进去没有',
  locked: '要动的内容里有刚锁上的，或者连着锁着的箭头，这次什么都没写',
  refused: '白板没收下这次改动，什么都没写',
});

/** 面板要的、白板自己的东西（capabilities/proposals.mjs 的 `format`）。 */
async function proposal() {
  const [{ boardKit }, { isLocked, isPath, isPersisted, settled }, { boardTroubles }] = await Promise.all([import('../../../lib/proposal/kits/board.mjs'), import('../../../lib/formats/board-paths.mjs'), import('../../../lib/formats/board-troubles.mjs')]);
  return {
    kit: boardKit,
    // 提交只收写进文件的文档，试算时同样只认这些：看到的就是会写进去的。
    apply: { isPath: (path) => isPath(path) && isPersisted(path), isLocked, settled },
    isGone: (message) => message.startsWith('没有元素 '),
    troubles: (artifact, changes, drawn) => boardTroubles(boardKit, artifact, changes, drawn),
    words: PANEL_WORDS,
  };
}

export const board = Object.freeze({
  name: 'board',
  face: true,
  extensions: ['.board.json'],
  typed: BOARD_TYPED,
  editor: { page: './editor/index.html', workers: './editor/workers.json', global: 'codaBoard' },
  capabilities: ['db', 'comments', 'history', 'proposals', 'words', 'focus', 'faces', 'asking'],
  icon: 'M5 4h14a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2zM7 15c1.5-6 3.5-6 4-3s2 3.5 3 1 2-3 3-1',
  words: { file: '白板', one: '这块白板' },
  home: { look: 'cards', create: true, sample: '看一块示例', adopts: ['.json'], thumb: drawBoard },
  nameOf: boardName,
  titleOf(event) {
    if (event.type === 'snapshot') return event.documents.find((doc) => doc.path === 'board/meta')?.data?.title ?? null;
    if (event.type === 'change' && Object.hasOwn(event.changes, 'board/meta')) return event.changes['board/meta']?.title ?? null;
    return undefined;
  },
  conflictNotice: (event) => `别处的改动覆盖了你对${event.id ? `元素 ${event.id} ` : '白板信息（标题、顺序）'}的修改`,
  proposal,
  async connect({ id, session, link, view, comments }) {
    // 格式表在 index.mjs，它引着这一份，所以用到时再取。
    const [{ connectProposals }, { textTools }, { connectFaces }, { formatFor }, { kindOf, outer, useful }, format] = await Promise.all([
      import('../capabilities/proposals.mjs'), import('../capabilities/words.mjs'), import('../capabilities/faces.mjs'), import('./index.mjs'), import('../../../lib/board/useful.mjs'), proposal(),
    ]);
    return {
      proposals: connectProposals({ id, session, link, format, comments: comments.capability }),
      // 指着便签里几个字、表格一格时的那套算法，和文档的批注是同一份。
      words: { capability: textTools },
      faces: connectFaces({ id, session, view, link, formatOf: formatFor }),
      // 「请助手做」问的三句（说的是哪一类、外面一圈、用不用得上）：和模块同一份。编辑器那头的形状在 whiteboard-editor/src/collab/ask-words.ts。
      asking: { capability: { kindOf, outer, useful } },
    };
  },
  inspect: ({ path, documents }) => ({
    board: { name: path, ids: documents.filter((doc) => doc.path.startsWith('elements/')).map((doc) => doc.path.slice('elements/'.length)) },
  }),
  /** 打开时白板里有元素，就要至少画出一个（之后增删过，所以不逐个对）。 */
  rendered: {
    id: 'board-rendered', label: '白板渲染', empty: '还没有打开白板',
    look({ board: opened }) {
      if (!opened) return null;
      const expected = opened.ids.length;
      const seen = renderedIds();
      return { ok: expected === 0 || seen.size > 0, detail: `${opened.name}：打开时 ${expected} 个元素，现在画面上画出 ${seen.size} 个（${[...seen].slice(0, 20).join(' ')}）` };
    },
  },
});
