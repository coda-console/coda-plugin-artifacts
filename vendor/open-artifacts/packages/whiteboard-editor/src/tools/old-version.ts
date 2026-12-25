// 已修改（Coda Artifacts）：新增文件。看旧版本时在画布上按下：拖是平移，点是点中。见 vendor/open-artifacts/CHANGES.md。
/**
 * Presses on an old version of the board: a drag moves the view, a click
 * picks what is under it (its whole group first, then the item in it), with
 * ⇧ or ⌘ adding or taking away. The tool in hand has no part in it.
 */

import { expandSelectionToGroups, groupSelectionFor } from '@openartifactsai/whiteboard-core';
import { blankTapped, cornersAway } from '../services/blank-tap.ts';
import { pickOld, useLookingBack } from '../state/looking-back.ts';
import { effectiveTool } from '../state/tool.ts';
import { pastThreshold, type Gesture, type PointerSample } from './gesture.ts';
import { panGesture } from './hand.ts';
import { hitContext, onSectionBlank, pressTargetAt } from './hit.ts';

function pickAt({ board, event }: PointerSample): void {
  const context = hitContext();
  const hit = pressTargetAt(context, board, event.pointerType, true);
  const { picked } = useLookingBack.getState();
  const more = event.shiftKey || event.metaKey || event.ctrlKey;
  if (!hit || (event.pointerType === 'touch' && cornersAway() && onSectionBlank(context, hit, board, event.pointerType))) {
    if (!more) pickOld([]);
    blankTapped();
    return;
  }
  const group = expandSelectionToGroups(context.elements, new Set([hit.id]), picked);
  if (!more) {
    pickOld(picked.includes(hit.id) ? groupSelectionFor(context.elements, hit.id, picked) : group);
    return;
  }
  pickOld(picked.includes(hit.id) ? picked.filter((id) => !group.has(id)) : [...picked, ...group]);
}

/** The gesture of a press on an old version. */
export function oldVersionPress(start: PointerSample): Gesture {
  const pan = panGesture(start);
  // With Space held a press only moves the view.
  let moved = effectiveTool() === 'hand';
  return {
    ...pan,
    move(sample) {
      moved ||= pastThreshold(start.screen, sample.screen, start.event);
      if (moved) pan.move?.(sample);
    },
    up(sample) {
      pan.up?.(sample);
      if (!moved) pickAt(sample);
    },
  };
}
