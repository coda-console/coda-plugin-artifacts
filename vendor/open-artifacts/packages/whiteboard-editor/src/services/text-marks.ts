// 已修改（Coda Artifacts）：加给选中的整段文字开关项目符号、贴链接（toggleSelectionBullets、linkSelectionText），都不用先进去打字。将白板编辑器文案改为中文。见 vendor/open-artifacts/CHANGES.md。
/**
 * ⌘B / ⌘I on the selection (not while typing): bold or italic on the whole
 * text of the selected notes, shapes and texts, as one "Edit text" undo
 * step (see `elements/mark-across.ts` for which way it goes). Notes and
 * shapes grow to fit the marked text where there is room, as after typing.
 */

import { autoFitPatchWithRoom, isElementLocked, TEXT_CUT_NOTICE, textLimitNotice } from '@openartifactsai/whiteboard-core';
import { linkWholeText, markDisabledReason, profileOf, richTextTargets, toggleMarkAcross, type RichTextItem, type TextMark } from '../elements/mark-across.ts';
import { INVALID_LINK_MESSAGE, LINK_TOO_LONG_MESSAGE, normalizeTextLinkUrl, toggleBulletLines } from '../elements/rich-text.ts';
import { updateElements } from '../state/board.ts';
import { currentMeasures } from '../state/measures.ts';
import { useTool } from '../state/tool.ts';
import { boardElements, canEditBoard, selectedElements } from './actions.ts';
import { announce, notify } from './announce.ts';

/** Said once marked text is written. */
export const TEXT_UPDATED_MESSAGE = '文字已更新';

/** Writes whole texts as one step; notes and shapes grow to fit where there is room. */
function writeTexts(texts: ReadonlyMap<string, string>): void {
  const elements = boardElements();
  const measures = currentMeasures();
  const changed = updateElements(
    texts.keys(),
    (element) => {
      const text = texts.get(element.id);
      if (text === undefined) return element;
      if (element.type === 'note' || element.type === 'shape') {
        const next = { ...element, text };
        return { ...next, ...autoFitPatchWithRoom(next, elements, measures) };
      }
      return element.type === 'text' ? { ...element, text } : element;
    },
    { label: '编辑文字' },
  );
  if (changed) announce(TEXT_UPDATED_MESSAGE);
}

/**
 * Toggles a mark over the selection. Returns `true` when the selection is
 * one the shortcut belongs to (the key is then taken, even when nothing
 * changes); `false` leaves the key alone.
 */
export function toggleSelectionMark(mark: TextMark, repeat = false): boolean {
  if (!canEditBoard() || useTool.getState().commentMode) return false;
  const targets = richTextTargets(selectedElements()).filter((element) => !isElementLocked(element));
  if (targets.length === 0) return false;
  if (repeat) return true;
  const [only] = targets;
  if (targets.length === 1 && only !== undefined) {
    const reason = markDisabledReason(mark, only);
    if (reason !== '') {
      announce(reason);
      return true;
    }
  }
  const { texts, cut } = toggleMarkAcross(targets, mark);
  if (texts.size === 0) return true;
  writeTexts(texts);
  if (cut) notify(TEXT_CUT_NOTICE);
  return true;
}

/** The one selected item whose whole text can be changed now. */
function onlyTarget(): RichTextItem | undefined {
  if (!canEditBoard()) return undefined;
  const [only, ...rest] = richTextTargets(selectedElements());
  return only !== undefined && rest.length === 0 && !isElementLocked(only) ? only : undefined;
}

/** A bulleted list on every line of the selected item, or off when all of them have it. */
export function toggleSelectionBullets(): void {
  const item = onlyTarget();
  if (item === undefined || !profileOf(item).lists) return;
  const text = toggleBulletLines(item.text);
  if ([...text].length > profileOf(item).cap) notify(textLimitNotice(profileOf(item).cap));
  else if (text !== item.text) writeTexts(new Map([[item.id, text]]));
}

/** Links the whole text of the selected item (`null` takes its links away). Says what is wrong, `''` when done. */
export function linkSelectionText(url: string | null, labelFor: (href: string) => string): string {
  const item = onlyTarget();
  if (item === undefined) return '';
  const href = url === null ? null : normalizeTextLinkUrl(url);
  if (url !== null && href === null) return INVALID_LINK_MESSAGE;
  const text = linkWholeText(item.text, profileOf(item), href, href === null ? '' : labelFor(href));
  if (text === 'long') return LINK_TOO_LONG_MESSAGE;
  if (text !== undefined) writeTexts(new Map([[item.id, text]]));
  return '';
}
