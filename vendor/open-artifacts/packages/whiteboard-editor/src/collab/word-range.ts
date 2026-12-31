// 已修改（Coda Artifacts）：新增文件。见 vendor/open-artifacts/CHANGES.md。
/** Where an anchored stretch of words is in the page: what comment pins stand beside, and what the agent's pointing is about. */

import { drawnText, TEXT_PROFILES, type BoardElement } from '@openartifactsai/whiteboard-core';
import type { TextTools } from '@openartifactsai/runtime';
import { drawnSpan } from '../elements/drawn-words.ts';
import { serializeEditorText } from '../elements/rich-text.ts';
import { surfaceWords } from '../elements/surface-words.ts';
import { saidRange } from './said.ts';

/** The DOM range of an anchored stretch as drawn now, also while it is being typed in; `null` when it is gone. */
export function wordRange(holder: HTMLElement, element: BoardElement, part: string, anchor: string, words: TextTools): Range | null {
  const range = saidRange(element, part, anchor, words);
  if (!range) return null;
  const surface = holder.querySelector<HTMLElement>('[contenteditable]');
  if (!surface) return drawnSpan(holder, range.from, range.to);
  // Being typed in: the surface's own DOM, whose words may differ (typed arrows).
  const typed = surfaceWords(surface);
  const profile = element.type === 'table' ? TEXT_PROFILES.cell : element.type === 'note' ? TEXT_PROFILES.note : element.type === 'text' ? TEXT_PROFILES.text : TEXT_PROFILES.block;
  const spot = words.follow(range, words.hunks(drawnText(serializeEditorText(surface, profile), profile), typed.text));
  return spot && typed.range(spot.from, spot.to);
}
