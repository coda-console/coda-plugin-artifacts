// 已修改（Coda Artifacts）：新增文件。见 vendor/open-artifacts/CHANGES.md。
/** A document comment's title: the words it is on, as they stand now; the stored one when they are gone. And what is said of its place. */

import { MAYBE } from '@openartifactsai/editor-kit';
import type { CommentThread } from '@openartifactsai/runtime';
import { WORDS } from './choices.ts';
import { threadSlots, type Tracker } from './tracker.ts';

export const oneLine = (text: string, size: number): string => {
  const flat = text.replace(/\s+/g, ' ').trim();
  return flat.length > size ? `${flat.slice(0, size)}…` : flat;
};

/** A whole picture, a whole drawn figure is named, not spelled out in its source. */
export function remarkQuoted(words: string): string {
  const image = /^!\[((?:[^\]\\]|\\.)*)\]\([^]*\)$/.exec(words);
  if (image) return image[1] ? `图片「${oneLine(image[1], 60)}」` : '图片';
  const drawn = /^(`{3,}|~{3,})\s*mermaid\s*\n\s*(\w+)[^]*\n\s*\1\s*$/i.exec(words);
  if (drawn) return /^(?:flowchart|graph)$/i.test(drawn[2]!) ? '流程图' : '画出来的图';
  return `「${oneLine(words, 60)}」`;
}

/** `now`: the words the comment points at as they stand, `null` when they are gone. One about several places says how many. */
export function remarkTitle(thread: CommentThread, now: string | null): string {
  if (thread.anchor === '' || now === null) return thread.label;
  return `${remarkQuoted(now)}${thread.places?.length ? ` 等 ${thread.places.length + 1} 处` : ''}`;
}

/** What a list row adds after the title: its words (all of its places) are gone, or where it points (one of them) is only a guess. */
export function remarkNote(places: Pick<Tracker, 'at' | 'guessed'>, thread: Pick<CommentThread, 'id' | 'anchor' | 'places'>): string | null {
  if (thread.anchor === '') return null;
  const slots = threadSlots(thread);
  return slots.every((one) => places.at(one) === null) ? WORDS.detached : slots.some((one) => places.guessed(one)) ? MAYBE : null;
}
