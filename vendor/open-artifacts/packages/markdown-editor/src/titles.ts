// 已修改（Coda Artifacts）：新增文件。见 vendor/open-artifacts/CHANGES.md。
/** A document comment's title: the words it is on, as they stand now; the stored one when they are gone. And what is said of its place. */

import { MAYBE } from '@openartifactsai/editor-kit';
import type { CommentThread } from '@openartifactsai/runtime';
import { WORDS } from './choices.ts';
import type { Tracker } from './tracker.ts';

export const oneLine = (text: string, size: number): string => {
  const flat = text.replace(/\s+/g, ' ').trim();
  return flat.length > size ? `${flat.slice(0, size)}…` : flat;
};

export const remarkQuoted = (words: string): string => `「${oneLine(words, 60)}」`;

/** `now`: the words the comment points at as they stand, `null` when they are gone. */
export function remarkTitle(thread: CommentThread, now: string | null): string {
  return thread.anchor === '' || now === null ? thread.label : remarkQuoted(now);
}

/** What a list row adds after the title: its words are gone, or where it points is only a guess. */
export function remarkNote(places: Pick<Tracker, 'at' | 'guessed'>, thread: Pick<CommentThread, 'id' | 'anchor'>): string | null {
  if (thread.anchor === '') return null;
  return places.at(thread.id) === null ? WORDS.detached : places.guessed(thread.id) ? MAYBE : null;
}
