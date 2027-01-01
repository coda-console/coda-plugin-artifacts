// 已修改（Coda Artifacts）：新增文件。见 vendor/open-artifacts/CHANGES.md。
/**
 * The one line a comment's card adds when the words it was made on are not
 * what stands there now: what was said first. The same for every editor.
 */

import type { TextTools } from '@openartifactsai/runtime';

/** What is said of words that are no longer there, on the card and wherever else it is asked. */
export const GONE_WORDS = '这几个字已经改掉了';

/** A line in three parts: the middle one (the words) is what is cut short when it does not fit. */
export interface SaidNote {
  before: string;
  said: string;
  after: string;
}

/**
 * `now`: the words the anchor points at as it stands, `null` when they are gone. No line for an anchor that kept none.
 * `head`: the card's title and how a title quotes words. Gone words that the title already ends with are not quoted
 * a second time.
 */
export function saidNote(words: Pick<TextTools, 'said'>, anchor: string, now: string | null, head?: { title: string; quoted(said: string): string }): SaidNote | null {
  const said = words.said(anchor, now);
  if (said === null) return null;
  if (now === null && head?.title.endsWith(head.quoted(said))) return { before: GONE_WORDS, said: '', after: '' };
  return { before: '原来说的是「', said: said.replace(/\s+/g, ' ').trim(), after: now === null ? `」，${GONE_WORDS}` : '」' };
}
