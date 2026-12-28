// Markdown 文档的标题。纯函数，不引 node: 模块：模块列文件、视图写左上角的名字用同一份，两边看到的名字才一样。
import { cut } from '../text.mjs';
import { tidyTitle } from '../names.mjs';
import { frontMatterEnd, frontMatterUnsure } from '../oa/front-matter.mjs';
import { bare, lines } from './diff.mjs';

/** 只在开头这么长里找标题（UTF-16 单元）：列文件时每份只读开头，两边都在这里截，答案才一样。 */
const HEAD_CHARS = 4096;
/** 读多少字节够 HEAD_CHARS 用（一个单元最多 3 字节，加上 BOM）。 */
export const HEAD_BYTES = 3 * HEAD_CHARS + 3;
const LINE_CHARS = 1000;

const rows = (text) => lines(text).map(bare);

/** 每一行属于哪个标题下：回答 { at: [标题下标或 -1], titles: [{ line, level, text }] }。代码块和开头的元数据块里的 # 不算。 */
export function headings(text) {
  const all = rows(text);
  const titles = [];
  const at = [];
  let fence = null;
  const front = lines(text.slice(0, frontMatterEnd(text))).length; // 元数据块占几行
  all.forEach((row, n) => {
    if (n < front) {
      // 元数据，不看
    } else if (fence) {
      if (row.trimStart().startsWith(fence) && row.trim().replace(/^(`+|~+)/, '') === '') fence = null;
    } else {
      const open = /^ {0,3}(`{3,}|~{3,})/.exec(row);
      const atx = /^ {0,3}(#{1,6})(?:[ \t]+(.*?))?(?:[ \t]+#+)?[ \t]*$/.exec(row);
      const under = /^ {0,3}(=+|-+)[ \t]*$/.exec(all[n + 1] ?? '');
      if (open) fence = open[1];
      else if (atx) titles.push({ line: n + 1, level: atx[1].length, text: (atx[2] ?? '').trim() });
      else if (under && /^ {0,3}[^\s#>\-*+|`~\d]/.test(row)) titles.push({ line: n + 1, level: under[1][0] === '=' ? 1 : 2, text: row.trim() });
    }
    at.push(titles.length - 1);
  });
  return { at, titles };
}

const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };
const TARGET = String.raw`\((?:[^()]|\([^()]*\))*\)`;

/** 一行 Markdown 去掉记号后的字：强调、行内代码、链接和图片只留文字，标签去掉，转义的字符还原。 */
export function plainOf(line) {
  const kept = [];
  const keep = (text) => `\ue000${kept.push(text) - 1}\ue001`;
  let text = line.slice(0, LINE_CHARS).replace(/[\ue000\ue001]/g, '')
    // 转义和行内代码一趟找：转义过的反引号不开头，代码里的反斜线照原样。
    .replace(/\\([!-/:-@[-`{-~])|(?<!`)(`+)(?!`)(.+?)(?<!`)\2(?!`)/g, (_, char, ticks, code) => keep(char ?? code.trim()))
    .replace(/<((?:https?:\/\/|mailto:)[^<>\s]+)>/gi, (_, url) => keep(url))
    .replace(/<!--.*?-->|<\/?[a-z][^<>]*>/gi, '')
    .replace(new RegExp(String.raw`!\[([^\]]*)\]${TARGET}`, 'g'), '$1')
    .replace(new RegExp(String.raw`\[([^\]]*)\](?:${TARGET}|\[[^\]]*\])`, 'g'), '$1')
    .replace(/\[\^[^\]\s]+\]/g, '');
  for (let before; before !== text; ) {
    before = text;
    text = text.replace(/(\*\*|~~|\*)(?=[^\s*~])(.+?)(?<=\S)\1/g, '$2').replace(/(?<![\p{L}\p{N}_])(__|_)(?=[^\s_])(.+?)(?<=\S)\1(?![\p{L}\p{N}_])/gu, '$2');
  }
  return text.replace(/&(amp|lt|gt|quot|apos|nbsp);/g, (_, name) => ENTITIES[name]).replace(/&#39;/g, "'").replace(/\ue000(\d+)\ue001/g, (_, n) => kept[n]);
}

/** 文档的标题：第一个一级标题；一个一级的都没有，取第一个标题。都没有（或去掉记号就空了）回答 null。 */
export function titleOfText(text) {
  if (typeof text !== 'string') return null;
  const whole = text.replace(/^\uFEFF+/, '');
  const head = cut(whole, HEAD_CHARS);
  if (head !== whole && frontMatterUnsure(head)) return null; // 元数据太长，看不到正文：不猜
  const found = headings(head).titles.map(({ level, text: raw }) => ({ level, title: tidyTitle(plainOf(raw)) })).filter(({ title }) => title);
  return (found.find(({ level }) => level === 1) ?? found[0])?.title ?? null;
}

/** 新文档的第一行：`# 名字`。名字里有会被当成记号的字符时转义，读回来还是这个名字。 */
export function headingFor(name) {
  const plain = `# ${name}\n`;
  return titleOfText(plain) === tidyTitle(name) ? plain : `# ${name.replace(/[\\`*_[\]<>~&#]/g, '\\$&')}\n`;
}
