// Markdown（.md）的格式适配器（接口见 formats/index.mjs）。整份文字的那些做法在 text-file.mjs，这里只有 Markdown 自己的：标题怎么认、面板、说法。
import { fragmentLine } from '../oa/board-core.mjs';
import { frontMatterEnd, frontMatterUnsure } from '../oa/front-matter.mjs';
import { markdownKit } from '../proposal/kits/markdown.mjs';
import { ARTIFACT_KIND, TEXT_KIND } from '../protocols.mjs';
import { cut } from '../text.mjs';
import { makeAnchor, saying } from '../text/anchor.mjs';
import { lines, unix } from '../text/diff.mjs';
import { HEAD_BYTES, headingFor, headings, titleOfText } from '../text/title.mjs';
import { MANY_PLACES, MAX_FILE_BYTES, TEXT_PATH, body, placesLabel, placesOf, textMembers } from './text-file.mjs';
import { textPlaces } from './text-places.mjs';

export { headings };
export { MAX_FILE_BYTES, TEXT_PATH } from './text-file.mjs';

/** `#…` 指的那一处，照整篇打开时的同一个函数认（要带上 Markdown 的解析器，指着标题时才载入）。 */
async function placeIn(text, at, rows) {
  const line = fragmentLine(at);
  return line !== undefined && line <= rows ? { line } : (await import('../oa/md-headings.mjs')).placeOf(text, at);
}

async function faceText({ text, at }) {
  text = text.replace(/^\uFEFF+/, '');
  const rows = lines(text);
  let start = lines(text.slice(0, frontMatterEnd(text))).length;
  let end = rows.length;
  const place = at ? await placeIn(text, at, rows.length) : undefined;
  if (place && place.line <= rows.length) {
    start = Math.max(start, place.line - 1);
    end = (place.end ?? end + 1) - 1;
  }
  const section = rows.slice(start, end).join('');
  const head = cut(section, 8000);
  if (head === section) return { data: { text: head }, cut: false };
  const breaks = [...head.matchAll(/\r?\n[ \t]*\r?\n/g)];
  return { data: { text: breaks.length ? head.slice(0, breaks.at(-1).index) : head }, cut: true };
}

export const markdownFormat = Object.freeze({
  name: 'markdown',
  extensions: ['.md'],
  typed: ['.md', '.markdown'],
  home: {
    headBytes: HEAD_BYTES,
    titleOf: titleOfText,
    blank: headingFor,
  },
  labels: { file: '文档', whole: '整份文档', entity: '段落', persistedPaths: TEXT_PATH, at: '原文片段', atMany: '片段' },
  ...textMembers({ headings, file: '文档' }),
  ...textPlaces('整份文档'),
  faceBytes: (at) => at ? { limit: MAX_FILE_BYTES } : { limit: 64 * 1024, head: true, all: MAX_FILE_BYTES, unsure: (text) => frontMatterUnsure(text.replace(/^\uFEFF+/, '')) },
  face: faceText,
  kit: markdownKit,
  panelGuide: '写法见技能 markdown 的 references/tweak-panel.md',
  /** 给面板、要在一处原文上新开批注时的锚点。文本没有元素编号，`snippets` 是原文片段，每个都要恰好出现一次；一段一处，最多标前 MANY_PLACES 处。 */
  anchorFor(snippets, documents) {
    const text = unix(body(documents) ?? '');
    const places = placesOf(text, snippets);
    const [location, ...more] = places.slice(0, MANY_PLACES).map(({ start, end }) => ({ text: saying(makeAnchor(text, start, end), text.slice(start, end)) }));
    return { anchor: '', label: placesLabel(text, places), location, ...(more.length > 0 ? { places: more } : {}) };
  },
  proposalHint: (toolName) => `人说不准要改成什么样、想自己挑时，可以用 ${toolName(ARTIFACT_KIND, 'propose')} 给一块能调的面板：at 填要改处的一小段原文（恰好出现一次），compute 里用 kit 按原文改（写法见技能 markdown 的 references/tweak-panel.md）。`,
  editHint: (toolName) => `要改文档：先用 ${toolName(TEXT_KIND, 'read')} 读，再用 ${toolName(TEXT_KIND, 'write')} 改；不要直接改文件，那样归不到条目上。`,
});
