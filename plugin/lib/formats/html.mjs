// 网页（.html、.htm）的格式适配器（接口见 formats/index.mjs）。整份文字的那些做法在 text-file.mjs，里面一处的读、跟、说在 html-places.mjs。
// 不能在「全部文件」里新建（没有 home.blank）。可调面板的现成算法是 proposal/kits/html.mjs，页面里（view/host/formats/html.mjs）跑的是同一份。
import { headings } from '../html/page.mjs';
import { heavy } from '../html/folds.mjs';
import { htmlKit } from '../proposal/kits/html.mjs';
import { createAsks, PAGE_ASKS, PAGE_WHOLE } from '../oa/asks.mjs';
import { BufferError } from '../errors.mjs';
import { HEAD_BYTES, titleOfHead } from '../html/title-head.mjs';
import { ARTIFACT_KIND, TEXT_KIND } from '../protocols.mjs';
import { FOLDED, folded, foldsOf } from '../folds.mjs';
import { htmlPlaces } from './html-places.mjs';
import { TEXT_PATH, body, textMembers, textOf } from './text-file.mjs';

const FILE = '网页';
/** 网页常把图片、字体、脚本库整个写在里面，比文档大得多。 */
export const MAX_PAGE_BYTES = 8 * 1024 * 1024;
const mb = (bytes) => (Math.ceil((bytes / 1024 ** 2) * 10) / 10).toFixed(1).replace(/\.0$/, '');
/** 太大没打开：码还是 bad_file（文件读不了），另带 tooLarge：现在多大、最多多大（字节），外壳凭它和「文件坏了」分开。 */
const tooLarge = (bytes) => new BufferError('bad_file', `这个网页有 ${mb(bytes)} MB，最大 ${mb(MAX_PAGE_BYTES)} MB，没有打开。只想看它的话，用 Coda 自带的预览`, { tooLarge: { bytes, max: MAX_PAGE_BYTES } });
const plain = textMembers({ headings, file: FILE, maxBytes: MAX_PAGE_BYTES, tooLarge });

export const htmlFormat = Object.freeze({
  name: 'html',
  extensions: ['.html', '.htm'],
  typed: ['.html', '.htm'],
  home: {
    headBytes: HEAD_BYTES,
    titleOf: titleOfHead,
  },
  labels: { file: FILE, whole: '整个网页', entity: '元素', persistedPaths: TEXT_PATH, at: '原文片段' },
  asks: createAsks(PAGE_ASKS, { ...PAGE_WHOLE, most: { rows: 4, words: 4 } }),
  skill: 'html',
  dialsFirst: '说着的是一处就先照做法给它分出单独的样式（画面不变）',
  ...plain,
  faceBytes: () => ({ limit: MAX_PAGE_BYTES }),
  async face({ text }) {
    const cut = Buffer.byteLength(text) > 256 * 1024;
    return { data: { html: cut ? null : text.replace(/^\uFEFF+/, '') }, cut };
  },
  kit: htmlKit,
  pointNote: '没打开的页签、折着的、被脚本拿掉的圈不出来，画面不会报回来；在回复里用话说清是哪一处。',
  panelGuide: '写法见技能 html 的 references/tweak-panel.md',
  proposalHint: (toolName) => `人说不准要改成什么样、想自己挑时，可以用 ${toolName(ARTIFACT_KIND, 'propose')} 给一块能调的面板：at 填要改处的一小段原文（恰好出现一次），compute 里用 kit 改样式（写法见技能 html 的 references/tweak-panel.md）。`,
  splitText: true,
  folds: heavy,
  keeps: true,
  versionForAgent(documents, how) {
    const text = body(documents);
    if (!how.full || text === null) return plain.versionForAgent(documents, how);
    const folds = foldsOf(text, heavy);
    return { text: folded(text, folds), ...(folds.length > 0 ? { folded: FOLDED } : {}) };
  },
  /** 整个文件就是一份网页（pages.mjs）。 */
  page: { path: (card) => (card === undefined ? TEXT_PATH : null), text: textOf },

  ...htmlPlaces,
  editHint: (toolName) => `要改网页：先用 ${toolName(TEXT_KIND, 'read')} 读，再用 ${toolName(TEXT_KIND, 'write')} 改要改的那几处，不要把整份重新排版；不要直接改文件，那样归不到条目上（见技能 html）。`,
});
