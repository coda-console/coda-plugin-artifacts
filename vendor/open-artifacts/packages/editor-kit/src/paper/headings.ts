// 已修改（Coda Artifacts）：新增文件。见 vendor/open-artifacts/CHANGES.md。
/**
 * 一篇 Markdown 里的标题在第几行、几级、叫什么，`#…` 指的是哪一处。规则只有这一份：整篇文档（markdown-editor 的 `preview.ts`）
 * 和白板上的文档卡（模块，打包成 plugin/lib/oa/md-headings.mjs）都问它。纯函数，不碰页面。
 *
 * 照排版的同一套读法认块（`reader.ts`），只有标题那几行再读里面的字，不把全文的行内记号走一遍。
 * HTML 写的 `<h1>`～`<h6>` 也算，注释、脚本里的不算。它们只在行里出现时，行号是那一段的第一行。
 */
import type { Env, Token } from 'markdown-it';
import { fragmentLine, fragmentSlug, headingIds } from '@openartifactsai/protocol/link-target';
import { frontMatterEnd } from './front-matter.ts';
import { IMAGE_WORDS, INLINE_IMAGE, paperReader } from './reader.ts';

export interface Heading {
  /** 在整份文字的第几行，从 1 起，按 `\n` 数。 */
  line: number;
  level: number;
  /** 画出来的字，连着的空白并成一个。 */
  text: string;
  /** 不在引用、清单、表格里。 */
  top: boolean;
}

const reader = paperReader();
const plain = (written: string): string => (written.includes('&') ? reader.utils.unescapeAll(written.replace(/\\/g, '\\\\')) : written);

const HAS_HEADING = /<\/?h[1-6][\s/>]/i;
/** 注释或标签的开头。 */
const TAG = /<!--|<(\/?)([a-z][^\s/>]*)/gi;
/** 里面写的不是正文，画的时候整段去掉。 */
const APART = /^(?:script|style|template|title|textarea)$/i;

/** 从 `at` 起一直到不是这几样的字为止；总对得上，不回头。 */
const skip = (pass: RegExp, written: string, at: number): number => {
  pass.lastIndex = at;
  pass.exec(written);
  return pass.lastIndex;
};
const BLANK = /[\t\n\f\r ]*/gy;
const BETWEEN = /[\t\n\f\r /]*/gy;
const NAME = /=?[^\t\n\f\r />=]*/gy;
const BARE = /[^\t\n\f\r >]*/gy;

/** 标签名后面从 `at` 起，照浏览器分属性的规矩读一遍：到哪收尾（`>` 后面那个字），写了哪些属性（名字小写，同名的先写的算数）。没写完是 undefined。 */
function readTag(written: string, at: number): { end: number; attributes: Map<string, string> } | undefined {
  const attributes = new Map<string, string>();
  for (at = skip(BETWEEN, written, at); at < written.length; at = skip(BETWEEN, written, at)) {
    if (written[at] === '>') return { end: at + 1, attributes };
    const named = skip(NAME, written, at);
    const name = written.slice(at, named).toLowerCase();
    let value = '';
    at = skip(BLANK, written, named);
    if (written[at] === '=') {
      at = skip(BLANK, written, at + 1);
      const quote = written[at];
      const from = quote === '"' || quote === "'" ? at + 1 : at;
      const to = from > at ? written.indexOf(quote!, from) : skip(BARE, written, from);
      if (to < 0) return undefined;
      value = written.slice(from, to);
      at = from > at ? to + 1 : to;
    }
    if (!attributes.has(name)) attributes.set(name, value);
  }
  return undefined;
}

/** 图片画成的字：内嵌的是一张图，没有字；别的是它的说明。 */
const imageWords = (src: string, alt: string): string => (INLINE_IMAGE.test(src) ? '' : alt || IMAGE_WORDS);

/** 画成图片说明的字。 */
const wordsOf = (tokens: readonly Token[]): string => tokens.map((token) => (token.type === 'image' ? wordsOf(token.children ?? []) : /break$/.test(token.type) ? '\n' : token.content)).join('');

/** 正文的第 n 行（从 0 起）是整份文字的第几行。Markdown 里单独的 `\r` 也另起一行，`\n` 数不到它。 */
function sourceLines(text: string, from: number): (row: number) => number {
  const first = text.slice(0, from).split('\n').length;
  if (!/\r(?!\n)/.test(text)) return (row) => first + row;
  const at = [first];
  for (const [ending] of text.slice(from).matchAll(/\r\n?|\n/g)) at.push(at.at(-1)! + (ending === '\r' ? 0 : 1));
  return (row) => at[row]!;
}

/** `text` 里的标题，按先后。`from`：正文从第几个字起。 */
export function headingsOf(text: string, from = frontMatterEnd(text)): Heading[] {
  const body = text.slice(from).replace(/\r\n?/g, '\n').replace(/\0/g, '\uFFFD');
  const lineAt = sourceLines(text, from);
  const tokens: Token[] = [];
  const env: Env = {};
  reader.block.parse(body, reader, env, tokens);
  // 和 markdown-it 走全文时一样：引用式链接的地址总共能展开多长。
  if (env.references) env.referenceBudget = Math.max(1e5, body.length);

  const found: Heading[] = [];
  let open: Heading | null = null;
  /** 正在哪一样里面，要等到它收尾：注释，或 {@link APART}。 */
  let until: RegExp | null = null;
  const close = (): void => {
    if (open) open.text = open.text.replace(/\s+/g, ' ').trim();
    open = null;
  };
  const start = (line: number, level: number, top: boolean): void => {
    close();
    open = { line, level, text: '', top };
    found.push(open);
  };
  const say = (words: string): void => {
    if (open && !until) open.text += words;
  };
  /** 一段 HTML，从正文第 `row` 行起；`rows`：里面的换行算不算行（行里的那种不算）。 */
  const html = (written: string, row: number, rows: boolean, top: boolean): void => {
    let at = 0;
    let counted = 0;
    const lineOf = (to: number): number => {
      if (rows) for (let n = written.indexOf('\n', counted); n >= 0 && n < to; n = written.indexOf('\n', n + 1)) [row, counted] = [row + 1, n + 1];
      return lineAt(row);
    };
    while (at < written.length) {
      if (until) {
        until.lastIndex = at;
        const last = until.exec(written);
        const past = last ? written.indexOf('>', last.index) : -1;
        if (past < 0) return;
        at = past + 1;
        until = null;
      }
      TAG.lastIndex = at;
      const tag = TAG.exec(written);
      say(plain(written.slice(at, tag?.index)));
      if (!tag) return;
      const [whole, slash, name = ''] = tag;
      if (whole === '<!--') {
        [until, at] = [/-->/g, tag.index + 2]; // `<!-->` 也算写完了
        continue;
      }
      const read = readTag(written, TAG.lastIndex);
      if (!read) return;
      at = read.end;
      if (/^h[1-6]$/i.test(name)) {
        if (slash) close();
        else start(lineOf(tag.index), Number(name[1]), top);
      } else if (!slash && APART.test(name)) until = new RegExp(`</${name}[\\s/>]`, 'gi');
      else if (!slash && /^img$/i.test(name)) say(imageWords(plain(read.attributes.get('src') ?? ''), plain(read.attributes.get('alt') ?? '')));
    }
  };
  const inline = (token: Token, row: number, top: boolean): void => {
    const children: Token[] = [];
    reader.inline.parse(token.content, reader, env, children);
    for (const child of children) {
      if (child.type === 'html_inline') html(child.content, row, false, top);
      else if (child.type === 'image') say(imageWords(String(child.attrGet('src') ?? ''), wordsOf(child.children ?? [])));
      else if (child.type === 'softbreak' || child.type === 'hardbreak') say('\n');
      else say(child.content);
    }
  };

  for (const [n, token] of tokens.entries()) {
    if (token.type === 'heading_open') {
      if (!until) start(lineAt(token.map![0]), Number(token.tag[1]), token.level === 0);
    } else if (token.type === 'heading_close') {
      if (!until) close();
    } else if (token.type === 'html_block') {
      html(token.content, token.map![0], true, token.level === 0);
    } else if (token.type === 'inline') {
      if (open || until || HAS_HEADING.test(token.content)) inline(token, token.map![0], tokens[n - 1]!.level === 0);
    } else say(token.content);
  }
  close();
  return found;
}

/** `#…` 指的那一处，都从 1 起按 `\n` 数。`end`：指的是标题时，这一节到哪一行为止（不含）：后面第一个不在引用、清单里、级别不低于它的标题，至少到标题自己那一行之后（同一行可以写两个）；到文末是 undefined。 */
export interface Place {
  line: number;
  end?: number;
}

/** `#L12` 是第 12 行；没有那一行、或写的不是行号，按标题找。都没有回答 undefined。 */
export function placeOf(text: string, fragment: string, from?: number): Place | undefined {
  const line = fragmentLine(fragment);
  if (line !== undefined && line <= text.split('\n').length) return { line };
  const slug = fragmentSlug(fragment);
  if (slug === '') return undefined;
  const headings = headingsOf(text, from);
  const at = headingIds(headings.map((heading) => heading.text)).indexOf(slug);
  const found = headings[at];
  if (!found) return undefined;
  const next = headings.slice(at + 1).find((heading) => heading.top && heading.level <= found.level);
  return next ? { line: found.line, end: Math.max(next.line, found.line + 1) } : { line: found.line };
}
