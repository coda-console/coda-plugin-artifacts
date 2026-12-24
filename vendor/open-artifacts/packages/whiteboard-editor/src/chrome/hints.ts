// 已修改（Coda Artifacts）：新增文件。见 vendor/open-artifacts/CHANGES.md。
/**
 * 底中一闪的那句话什么时候说：助手加了看不见的东西、正跟着助手看、跳过去了可以回来、缩放到多少。
 * 手势做了什么（撤销、重做、怎么框选）由各自的地方叫 `services/hint.ts`。
 */

import type { Chrome } from '@openartifactsai/editor-kit/chrome';
import { zoomPercent } from '../lib/camera.ts';
import { FOLLOW_AGENT_LABELS } from '../lib/follow-agent.ts';
import { followState, onFollowChange, showAgentWork, stopFollowingAgent } from '../services/follow-agent.ts';
import { hint, hintQuietly, onHint } from '../services/hint.ts';
import { fitBoard, jumpBack } from '../services/navigation.ts';
import { onUserZoom } from '../services/viewport.ts';
import { useCamera } from '../state/camera.ts';
import { useJump } from '../state/jump.ts';

/** 缩放停下多久才说现在多大。 */
const ZOOM_REST_MS = 200;

export function connectHints(chrome: Pick<Chrome, 'hint'>): () => void {
  let before = followState();
  let zoomTimer: ReturnType<typeof setTimeout> | undefined;
  const stops = [
    onHint((text, run) => chrome.hint(text, run)),
    onFollowChange(() => {
      const now = followState();
      const [more, began] = [now.unseen > before.unseen, now.following && !before.following];
      before = now;
      if (more) hint(FOLLOW_AGENT_LABELS.count(now.unseen), showAgentWork);
      else if (began) hint(FOLLOW_AGENT_LABELS.following, () => stopFollowingAgent());
    }),
    useJump.subscribe((state, previous) => {
      if (state.back.length > previous.back.length) hint('回到刚才的地方', () => jumpBack());
    }),
    onUserZoom(() => {
      clearTimeout(zoomTimer);
      zoomTimer = setTimeout(() => hintQuietly(`${zoomPercent(useCamera.getState().camera.zoom)} · 看全部`, fitBoard), ZOOM_REST_MS);
    }),
  ];
  return () => {
    clearTimeout(zoomTimer);
    for (const stop of stops) stop();
  };
}
