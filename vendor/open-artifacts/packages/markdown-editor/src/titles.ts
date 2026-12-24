// 已修改（Coda Artifacts）：新增文件。见 vendor/open-artifacts/CHANGES.md。
/** A document comment's title: the words it is on, as they stand now; the stored one when they are gone. */

import type { CommentThread } from '@openartifactsai/runtime';

export const oneLine = (text: string, size: number): string => {
  const flat = text.replace(/\s+/g, ' ').trim();
  return flat.length > size ? `${flat.slice(0, size)}…` : flat;
};

export const remarkQuoted = (words: string): string => `「${oneLine(words, 60)}」`;

/** `now`: the words the comment points at as they stand, `null` when they are gone. */
export function remarkTitle(thread: CommentThread, now: string | null): string {
  return thread.anchor === '' || now === null ? thread.label : remarkQuoted(now);
}
