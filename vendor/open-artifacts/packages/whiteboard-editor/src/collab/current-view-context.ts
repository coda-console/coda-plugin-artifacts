// 已修改（Coda Artifacts）：新增文件，取代 publish-context.ts。多人协作裁掉后视图上下文不再经 room.presence 发布，只在请求发出时现取，随请求交给宿主。加发出那一刻的视野和选中（currentSight）。见 vendor/open-artifacts/CHANGES.md。
/**
 * This viewer's view context as it is right now: what they look at, have
 * selected, are editing or dragging, the comment card they have open and
 * the claim key of their latest request. A request to the agent takes it
 * when it is sent (see `asks.ts`), so the agent never reads a context older
 * than the request.
 */

import type { JsonRecord } from '@openartifactsai/runtime';
import { maybeSession } from '../services/session.ts';
import { useBoard } from '../state/board.ts';
import { useCamera } from '../state/camera.ts';
import { currentMeasures } from '../state/measures.ts';
import { useSelection } from '../state/selection.ts';
import { effectiveTool, useTool } from '../state/tool.ts';
import { currentClaimKey } from './asks.ts';
import { activeCommentPin } from './comments.ts';
import { useMoving } from './moving.ts';
import { buildViewContext, viewContextViewport, type BoardViewContext } from './view-context.ts';

/**
 * The part of it that goes with a comment handed to the agent: the board in
 * sight, the zoom and what is selected.
 */
export function currentSight(): JsonRecord | undefined {
  if (!maybeSession()) return undefined;
  const { byId } = useBoard.getState();
  const { camera, width, height, insets } = useCamera.getState();
  return {
    viewport: viewContextViewport(camera, { w: width, h: height, top: insets.top, bottom: insets.bottom }),
    selected: [...useSelection.getState().ids].filter((id) => byId.has(id)),
  };
}

/** The view context now; `undefined` before the session starts. */
export function currentViewContext(): BoardViewContext | undefined {
  const session = maybeSession();
  if (!session) return undefined;
  const { board, byId, pending, status } = useBoard.getState();
  const { camera, width, height, insets } = useCamera.getState();
  const selection = useSelection.getState();
  const pin = activeCommentPin();
  return buildViewContext({
    viewer: { id: session.viewer.id, name: session.viewer.name },
    elements: board.content.elements,
    byId,
    measures: currentMeasures(),
    selected: selection.ids,
    editing: selection.editing,
    camera,
    viewport: { w: width, h: height, top: insets.top, bottom: insets.bottom },
    tool: effectiveTool(),
    commentMode: useTool.getState().commentMode,
    ...(pin ? { pin } : {}),
    moving: useMoving.getState().ids,
    claim: currentClaimKey(),
    dirty: pending > 0 || status === 'offline' || status === 'cached',
  });
}
