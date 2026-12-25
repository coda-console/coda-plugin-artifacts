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
