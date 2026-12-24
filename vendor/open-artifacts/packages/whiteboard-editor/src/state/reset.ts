// 已修改（Coda Artifacts）：新增文件。卸载时还原白板级状态。见 vendor/open-artifacts/CHANGES.md。
import type { StoreApi } from 'zustand';
import { resetHostSync } from '../services/host-sync.ts';
import { stopCameraGlide } from '../services/viewport.ts';
import { useAgentActivity } from '../collab/activity.ts';
import { useClaims } from '../collab/claims.ts';
import { useCommentDrag } from '../collab/comments.ts';
import { useIdea } from '../collab/ideas.ts';
import { useUploads } from '../collab/uploads.ts';
import { useEmbedStops } from '../elements/embed-control.ts';
import { useVideoPlayback, useVideoClock } from '../elements/video-playback.ts';
import { useElementView } from '../elements/view-state.ts';
import { useContextMenu } from '../selection/menu-store.ts';
import { useNextOffer } from '../selection/next-offer.ts';
import { drawInkPreview, useInteraction } from '../selection/store.ts';
import { useSideDotHover } from '../selection/transform.ts';
import { useAgent } from '../services/agent.ts';
import { useBoard } from './board.ts';
import { useCamera } from './camera.ts';
import { useDrawingLooks } from './drawing-looks.ts';
import { useHistory } from './history.ts';
import { useJump } from './jump.ts';
import { useLinkCard } from './link-card.ts';
import { useLookingBack } from './looking-back.ts';
import { useMeasures } from './measures.ts';
import { useSelection } from './selection.ts';
import { useTableHeat } from './table-heat.ts';
import { useTool } from './tool.ts';
import { useZoomTool } from './zoom-tool.ts';
import { forgetTap } from '../tools/select.ts';
import { useSectionHover } from '../tools/hover.ts';
import { useLastInput } from '../tools/pen-input.ts';
import { useGestureNotice } from '../ui/GestureNotice.tsx';

function reset<T>(store: StoreApi<T>): void {
  store.setState(store.getInitialState(), true);
}

// 组件和服务都已停止。只保留主题、用户偏好和最近用过的贴纸。
export function resetBoardState(): void {
  stopCameraGlide();
  forgetTap();
  drawInkPreview('');
  resetHostSync();
  reset(useAgentActivity);
  reset(useClaims);
  reset(useCommentDrag);
  reset(useIdea);
  reset(useUploads);
  reset(useEmbedStops);
  reset(useVideoPlayback);
  reset(useVideoClock);
  reset(useElementView);
  reset(useContextMenu);
  reset(useNextOffer);
  reset(useInteraction);
  reset(useSideDotHover);
  reset(useAgent);
  reset(useBoard);
  reset(useCamera);
  reset(useDrawingLooks);
  reset(useHistory);
  reset(useJump);
  reset(useLinkCard);
  reset(useLookingBack);
  reset(useMeasures);
  reset(useSelection);
  reset(useTableHeat);
  reset(useTool);
  reset(useZoomTool);
  reset(useSectionHover);
  reset(useLastInput);
  reset(useGestureNotice);
}
