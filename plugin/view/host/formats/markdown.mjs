// 文档（Markdown）的格式说明（各成员见 index.mjs）。
import { stemOf } from '../../../lib/names.mjs';
import { sheet } from './draw.mjs';

const TYPED = ['.md', '.markdown']; // 人会打的扩展名，和适配器的一致（测试核对）
const TEXT_PATH = 'text/body'; // 模块的适配器里整份文字所在的文档路径（lib/formats/markdown.mjs，测试核对）

// 标题的规则（和列表里的同一份）只有文档要：connect 里载入，早于第一份快照；打开白板时不载入。
let titleOfText = null;
export async function loadTitle() {
  ({ titleOfText } = await import('../../../lib/text/title.mjs'));
}

// 面板上文档自己的话。gone…refused 是 capabilities/proposals.mjs 要的，其余是面板（编辑器的 panel.ts）要的。
const PANEL_WORDS = Object.freeze({
  gone: '要动的那段文字已经不在了',
  unreadable: (list) => `文档收不下这些改动：${list.map(({ path }) => path).join('、')}`,
  unfit: () => '文档收不下这次改动，可以请助手改一改',
  notReady: '现在还不能写进文档',
  lagging: '文档的同步没跟上，请稍后再点一次',
  stale: '文档刚变了，效果已经重画，再看一眼',
  offline: '不确定写进去没有',
  locked: '要动的内容锁着，这次什么都没写',
  refused: '文档没收下这次改动，什么都没写',
  recomputed: '文档变了，效果已按现在的样子重算',
  typed: '正文改过了，效果先撤掉了；动一下控件再看',
  unsaved: '还有没存上的改动',
  unread: '采纳之前的样子还没读到，正在重试',
  unsure: '还不确定写进去没有，连上就查',
  landed: '刚才那次已经写进去了',
  lost: '刚才那次没写进去，可以再点「采纳」',
  lostAtRest: '刚才那次没写进去',
});

/** 面板要的、文档自己的东西（capabilities/proposals.mjs 的 `format`）。 */
async function proposal() {
  const { markdownKit } = await import('../../../lib/proposal/kits/markdown.mjs');
  return {
    kit: markdownKit,
    apply: { isPath: (path) => path === TEXT_PATH },
    // 现成算法找不到原话、标题时的两种说法。
    isGone: (message) => message.startsWith('文里找不到') || message.startsWith('没有「'),
    words: PANEL_WORDS,
  };
}

export const markdown = Object.freeze({
  name: 'markdown',
  face: true,
  extensions: ['.md'],
  typed: TYPED,
  editor: { page: './editor-markdown/index.html', workers: null, global: 'codaMarkdown' },
  capabilities: ['text', 'comments', 'history', 'proposals', 'focus'],
  icon: 'M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8zM14 3v5h5M9 13h6M9 17h4',
  words: { file: '文档', one: '这份文档' },
  home: { look: 'rows', create: true, art: sheet },
  path: TEXT_PATH,
  // 第一个标题（规则见 text/title.mjs，和列表里的一样），没有用文件名。
  nameOf: (path, title) => title || stemOf({ typed: TYPED }, path.split('/').pop()) || '文档',
  titleOf(event) {
    if (event.type === 'snapshot') return titleOfText(event.documents.find((doc) => doc.path === TEXT_PATH)?.data?.text);
    if (event.type === 'change' && Object.hasOwn(event.changes, TEXT_PATH)) return titleOfText(event.changes[TEXT_PATH]?.text);
    return undefined;
  },
  spotOfLine: (line) => `L${line}`,
  conflictNotice: () => '文件在别处被改了，和你刚写的撞在同一处，留的是文件里的那份。你写的那份在「版本」里',
  versionText: (data) => data.text.replace(/\r\n?/g, '\n'), // 和编辑器里一样只有 \n，比起来才不会整份都不同
  proposal,
  async connect({ id, session, link, comments, reportAs }) {
    const [{ connectText }, { textComments, textTools }, { connectProposals }, { textProposals }, ask, format] = await Promise.all([
      import('../capabilities/text.mjs'), import('../capabilities/text-comments.mjs'),
      import('../capabilities/proposals.mjs'), import('../capabilities/text-proposals.mjs'), import('../../../lib/markdown/useful.mjs'), proposal(), loadTitle(),
    ]);
    const text = connectText({ id, session, link, report: reportAs('text'), path: TEXT_PATH, tools: { ...textTools, ask } }); // `ask`：「请助手做」问的三句，和模块读同一份
    const onText = textComments(comments.capability); // 编辑器和面板清单看到同一个样子的锚
    const proposals = connectProposals({ id, session, link, format, comments: onText });
    return {
      text,
      comments: { ...comments, capability: onText, take: undefined, close: undefined }, // 事件和关闭仍由原来那一份管
      proposals: { ...proposals, capability: { ...proposals.capability, text: textProposals(format.words) } },
    };
  },
  inspect: ({ path, documents }) => ({ document: { name: path, length: documents.find((doc) => doc.path === TEXT_PATH)?.data?.text?.length ?? 0 } }),
  rendered: {
    id: 'document-rendered', label: '文档显示', empty: '还没有打开文档',
    look({ document: opened }) {
      if (!opened) return null;
      const box = document.querySelector('#root .cm-content, #root .md-preview:not([hidden])')?.getBoundingClientRect();
      const ok = Boolean(box && box.width > 0 && box.height > 0);
      return { ok, detail: `${opened.name}：打开时 ${opened.length} 个字符，正文${ok ? `画在 ${Math.round(box.width)}×${Math.round(box.height)} 里` : '没有画出来'}` };
    },
  },
});
