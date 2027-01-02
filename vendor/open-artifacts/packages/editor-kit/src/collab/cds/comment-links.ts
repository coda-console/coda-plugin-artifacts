// 已修改（Coda Artifacts）：新增文件。见 vendor/open-artifacts/CHANGES.md。
/**
 * Coda Artifacts: which links in a comment message can be clicked. Relative addresses are read from the workspace root;
 * one that cannot be opened stays as written.
 */
import { describeLink, followLink } from '@openartifactsai/protocol/link-target';

/** A bare URL without the punctuation that ends the sentence around it (and unmatched closing parentheses). */
export function trimUrl(url: string): string {
  let unbalanced = url.split(')').length - url.split('(').length;
  let end = url.length;
  for (;;) {
    const c = url[end - 1];
    if (end > 0 && /[?!.,:;*_~'"]/.test(c ?? '')) end--;
    else if (c === ')' && unbalanced > 0) {
      end--;
      unbalanced--;
    } else return url.slice(0, end);
  }
}

const WRITTEN_LINK = /^\[([^\]\n]*)\]\((?:<([^>\n]*)>|(\S+?))(?:[ \t]+"[^"\n]*")?\)$/;
const BARE_LINK = /^(?:https?|coda):\/\//i;
/** Chinese punctuation, full-width forms, curly quotes and dashes end a bare address. */
const BARE_END = /[\u2013\u2014\u2018\u2019\u201c\u201d\u2026\u3000-\u303f\uff00-\uff65]/u;

const URL_TEXT = /(?:[a-z][a-z0-9+.-]{0,31}:\/\/|www\.)[^\s<]+/giu;
const LINK =
  /!?\[[^\]\n]{0,300}\]\((?:<[^>\n]{0,1000}>|[^\s()]{1,1000}(?:\([^\s()]{0,200}\)[^\s()]{0,200}){0,8})(?:[ \t]+"[^"\n]{0,300}")?\)/g;

/** Start → end of every Markdown link and bare URL: no emphasis or code starts inside them. */
export function linkRanges(text: string): Map<number, number> {
  const ranges = new Map<number, number>();
  for (const m of text.matchAll(LINK)) ranges.set(m.index, m.index + m[0].length);
  for (const m of text.matchAll(URL_TEXT)) {
    if (m.index !== 0 && /[A-Za-z0-9]/.test(text[m.index - 1] ?? '')) continue;
    ranges.set(m.index, Math.max(m.index + trimUrl(m[0]).length, ranges.get(m.index) ?? 0));
  }
  return ranges;
}

/** 一句话里 `[字](地址)` 写的地址，照先后；写在代码里的不算。认不认、点不点得开由用的人判。 */
export function hrefsIn(text: string): string[] {
  const plain = text.replace(/(`+)[^`][\s\S]*?\1/g, (code) => ' '.repeat(code.length));
  return [...linkRanges(plain)].sort(([a], [b]) => a - b).flatMap(([from, to]) => {
    const written = WRITTEN_LINK.exec(plain.slice(from, to));
    return written ? [written[2] ?? written[3]!] : [];
  });
}

/** 一句话里点得开的链接只剩显示的字。 */
export function unlinked(text: string): string {
  let out = '';
  let at = 0;
  for (const [from, to] of [...linkRanges(text)].sort(([a], [b]) => a - b)) {
    const link = from < at ? undefined : commentLink(text.slice(from, to));
    if (!link) continue;
    out += text.slice(at, from) + link.words;
    at = from + link.raw.length;
  }
  return out + text.slice(at);
}

export interface CommentLink {
  /** 显示的字。 */
  words: string;
  /** 写的地址。 */
  href: string;
  /** 鼠标停上去看到的去向。 */
  title: string;
  /** 正文里这条链接占的原文（裸地址不含后面的标点）。 */
  raw: string;
}

/** The link written at the start of `found` (a whole `[words](address)`, or a bare address); undefined: it stays text. */
export function commentLink(found: string): CommentLink | undefined {
  let href = found;
  let words = found;
  let raw = found;
  const written = WRITTEN_LINK.exec(found);
  if (written) {
    words = written[1]!;
    href = written[2] ?? written[3]!;
  } else {
    if (!BARE_LINK.test(found)) return undefined;
    const end = found.search(BARE_END);
    href = words = raw = trimUrl(end < 0 ? found : found.slice(0, end));
  }
  const target = followLink(href, '');
  return target && { words: words || href, href, title: describeLink(target), raw };
}
