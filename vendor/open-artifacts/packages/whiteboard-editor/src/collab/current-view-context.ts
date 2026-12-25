// 已修改（Coda Artifacts）：新增文件，取代 publish-context.ts。多人协作裁掉后视图上下文不再经 room.presence 发布。现在只留发给助手时带上的那一点：正看着哪里、选中了什么（currentSight）。见 vendor/open-artifacts/CHANGES.md。
/**
 * What this person has in sight, taken as a comment is handed to the agent:
 * the board in view, the zoom and what is selected.
 */

import type { JsonRecord } from '@openartifactsai/runtime';
import { followViewArea } from '@openartifactsai/whiteboard-core';
import { maybeSession } from '../services/session.ts';
import { useBoard } from '../state/board.ts';
import { useCamera } from '../state/camera.ts';
import { useSelection } from '../state/selection.ts';

export function currentSight(): JsonRecord | undefined {
  if (!maybeSession()) return undefined;
  const { byId } = useBoard.getState();
  const { camera, width, height, insets } = useCamera.getState();
  // The part of the board not covered by bars, in board units.
  const area = followViewArea(camera, { w: width, h: height, top: insets.top, bottom: insets.bottom });
  return {
    viewport: {
      x: Math.round(area.x),
      y: Math.round(area.y),
      w: Math.round(area.w),
      h: Math.round(area.h),
      zoom: Math.round(camera.zoom * 100) / 100,
    },
    selected: [...useSelection.getState().ids].filter((id) => byId.has(id)),
  };
}
