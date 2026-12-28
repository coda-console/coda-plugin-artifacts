// Markdown（.md）的格式适配器（接口见 formats/index.mjs）。整份文字的那些做法在 text-file.mjs，这里只有 Markdown 自己的：标题怎么认、面板、说法。
import { markdownKit } from '../proposal/kits/markdown.mjs';
import { ARTIFACT_KIND, TEXT_KIND } from '../protocols.mjs';
import { makeAnchor, saying } from '../text/anchor.mjs';
import { bare, lines, unix } from '../text/diff.mjs';
import { HEAD_BYTES, headingFor, headings, plainOf, titleOfText } from '../text/title.mjs';
import { TEXT_PATH, body, placesLabel, placesOf, textMembers } from './text-file.mjs';

import { cut } from '../text.mjs';

export { headings };
export { MAX_FILE_BYTES, TEXT_PATH } from './text-file.mjs';

// 标题编号和行号的写法见 protocol/src/link-target.ts；模块安装包里没有那份 TS。
const lineFragment = /^L?([1-9][0-9]*)(?:[C:,][0-9]+)?(?:-L?[0-9]+(?:[C:,][0-9]+)?)?$/;
const slug = (text) => text.trim().toLowerCase().replace(/[^\p{L}\p{N}\s-]/gu, '').replace(/\s+/g, '-').replace(/-+/g, '-').replace(/^-|-$/g, '');

function headingIndex(titles, at) {
  let fragment;
  try {
    fragment = decodeURIComponent(at);
  } catch {
    fragment = at;
  }
  const wanted = slug(fragment);
  if (!wanted) return -1;
  const taken = new Set();
  return titles.findIndex(({ text }) => {
    const base = slug(plainOf(text));
    if (!base) return false;
    let id = base;
    for (let n = 1; taken.has(id); n++) id = `${base}-${n}`;
    taken.add(id);
    return id === wanted;
  });
}

function faceText({ text, at }) {
  text = text.replace(/^\uFEFF+/, '');
  const rows = lines(text);
  let start = 0;
  let end = rows.length;
  if (bare(rows[0] ?? '') === '---') {
    const close = rows.findIndex((row, i) => i > 0 && ['---', '...'].includes(bare(row)));
    start = close < 0 ? end : close + 1;
  }
  if (at) {
    const line = Number(lineFragment.exec(at)?.[1]);
    if (line <= rows.length) start = Math.max(start, line - 1);
    else {
      const { titles } = headings(text);
      const index = headingIndex(titles, at);
      if (index >= 0) {
        const { line, level } = titles[index];
        start = line - 1;
        end = (titles.slice(index + 1).find((title) => title.level <= level)?.line ?? end + 1) - 1;
      }
    }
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
  labels: { file: '文档', entity: '段落', persistedPaths: TEXT_PATH, at: '原文片段', atMany: '片段' },
  ...textMembers({ headings, file: '文档' }),
  faceBytes: (at) => at ? { limit: 2 * 1024 ** 2 } : { limit: 64 * 1024, head: true },
  face: async (ask) => faceText(ask),
  kit: markdownKit,
  panelGuide: '写法见技能 markdown 的 references/tweak-panel.md',
  /** 给面板、要在一处原文上新开批注时的锚点。文本没有元素编号，`snippets` 是原文片段，每个都要恰好出现一次；批注锚在第一个上。 */
  anchorFor(snippets, documents) {
    const text = unix(body(documents) ?? '');
    const places = placesOf(text, snippets);
    return { anchor: '', label: placesLabel(text, places), location: { text: saying(makeAnchor(text, places[0].start, places[0].end), text.slice(places[0].start, places[0].end)) } };
  },
  proposalHint: (toolName) => `人说不准要改成什么样、想自己挑时，可以用 ${toolName(ARTIFACT_KIND, 'propose')} 给一块能调的面板：at 填要改处的一小段原文（恰好出现一次），compute 里用 kit 按原文改（写法见技能 markdown 的 references/tweak-panel.md）。`,
  editHint: (toolName) => `要改文档：先用 ${toolName(TEXT_KIND, 'read')} 读，再用 ${toolName(TEXT_KIND, 'write')} 改；不要直接改文件，那样归不到条目上。`,
});
