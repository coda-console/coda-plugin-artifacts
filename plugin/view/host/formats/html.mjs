// 网页（.html、.htm）的格式说明（各成员见 index.mjs）。列在「全部文件」和「最近改过的」里，不能在那里新建。
import { stemOf } from '../../../lib/names.mjs';
import { browserPane } from './draw.mjs';

const TYPED = ['.html', '.htm']; // 和适配器的一致（测试核对）
const TEXT_PATH = 'text/body'; // 模块的适配器里整份文字所在的文档路径（lib/formats/text-file.mjs，测试核对）

// 认标题要解析整份网页，那套代码只有打开网页时才载入。
let titleOfPage = null;
export async function loadTitle() {
  ({ titleOfPage } = await import('../../../lib/html/title.mjs'));
}

// 面板上网页自己的话，各条说的是什么见 markdown.mjs 的 PANEL_WORDS。
const PANEL_WORDS = Object.freeze({
  gone: '要动的那一处已经不在了',
  unreadable: (list) => `网页收不下这些改动：${list.map(({ path }) => path).join('、')}`,
  unfit: () => '网页收不下这次改动，可以请助手改一改',
  notReady: '现在还不能写进网页',
  lagging: '网页的同步没跟上，请稍后再点一次',
  stale: '网页刚变了，效果已经重画，再看一眼',
  offline: '不确定写进去没有',
  locked: '要动的内容锁着，这次什么都没写',
  refused: '网页没收下这次改动，什么都没写',
});

/** 面板要的、网页自己的东西（capabilities/proposals.mjs 的 `format`）。 */
async function proposal() {
  const [{ htmlKit }, { pieces }, { unitsOf }] = await Promise.all([import('../../../lib/proposal/kits/html.mjs'), import('../../../lib/html/pieces.mjs'), import('../../../lib/html/units.mjs')]);
  return { kit: htmlKit, pieces, apply: { isPath: (path) => path === TEXT_PATH }, units: unitsOf, isGone: () => false, words: PANEL_WORDS };
}

export const html = Object.freeze({
  name: 'html',
  face: true,
  extensions: ['.html', '.htm'],
  typed: TYPED,
  editor: { page: './editor-html/index.html', workers: null, global: 'codaHtml' },
  capabilities: ['page', 'text', 'comments', 'history', 'proposals', 'focus'],
  icon: 'M4 6a2 2 0 0 1 2-2h12a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2zM4 9h16M7 6.5h.01M9.5 6.5h.01',
  words: { file: '网页', one: '这份网页' },
  home: { look: 'rows', create: false, art: browserPane },
  path: TEXT_PATH,
  // <title>，没有就第一个大标题（规则见 lib/html/title.mjs），再没有用文件名。
  nameOf: (path, title) => title || stemOf({ typed: TYPED }, path.split('/').pop()) || '网页',
  titleOf(event) {
    if (event.type === 'snapshot') return titleOfPage(event.documents.find((doc) => doc.path === TEXT_PATH)?.data?.text);
    if (event.type === 'change' && Object.hasOwn(event.changes, TEXT_PATH)) return titleOfPage(event.changes[TEXT_PATH]?.text);
    return undefined;
  },
  conflictNotice: () => '文件在别处被改了，和你刚采纳的撞在同一处，留的是文件里的那份。你采纳的那份在「版本」里',
  versionText: (data) => data.text,
  proposal,
  async connect({ id, session, link, signal, view, comments, reportAs }) {
    const [{ connectPage }, { connectPageWrite }, { pageComments, pageTools }, { connectText }, { textTools }, { connectProposals }, { textProposals }, { connectKept }, format] = await Promise.all([
      import('../capabilities/page.mjs'), import('../capabilities/page-write.mjs'), import('../capabilities/page-comments.mjs'), import('../capabilities/text.mjs'), import('../capabilities/words.mjs'),
      import('../capabilities/proposals.mjs'), import('../capabilities/text-proposals.mjs'), import('../capabilities/kept.mjs'), proposal(), loadTitle(),
    ]);
    const onPage = pageComments(comments.capability); // 编辑器和面板清单看到同一个样子的锚
    const kept = connectKept({ id, view, link });
    const page = connectPage({ id, signal, link, path: TEXT_PATH, kept: kept.page });
    const writer = connectPageWrite({ id, session, signal, link, path: TEXT_PATH, report: reportAs('page') });
    const proposals = connectProposals({ id, session, link, format, comments: onPage });
    return {
      page: {
        ...page,
        take(event) {
          writer.take(event);
          page.take(event);
        },
        capability: { ...page.capability, tools: pageTools, rewrite: writer.rewrite },
      },
      text: connectText({ id, session, link, report: reportAs('text'), path: TEXT_PATH, tools: textTools }),
      comments: { ...comments, capability: onPage, take: undefined, close: undefined }, // 事件和关闭仍由原来那一份管
      proposals: { ...proposals, capability: { ...proposals.capability, text: textProposals(format.words) } },
      kept, // 给外壳的（左上那一层的「清掉」），编辑器不要；排在 page 后面，关的时候最后几项才交得上
    };
  },
  inspect: ({ path, documents }) => ({ page: { name: path, length: documents.find((doc) => doc.path === TEXT_PATH)?.data?.text?.length ?? 0 } }),
  rendered: {
    id: 'page-rendered', label: '网页显示', empty: '还没有打开网页',
    look({ page: opened }) {
      if (!opened) return null;
      const place = document.querySelector('#root .hp-page');
      const box = place?.getBoundingClientRect();
      const ok = Boolean(box && box.width > 0 && box.height > 0);
      return { ok, detail: `${opened.name}：打开时 ${opened.length} 个字符，${ok ? `网页${place.dataset.how ?? '还没开始跑'}，画在 ${Math.round(box.width)}×${Math.round(box.height)} 里` : '网页没有画出来'}` };
    },
  },
});
