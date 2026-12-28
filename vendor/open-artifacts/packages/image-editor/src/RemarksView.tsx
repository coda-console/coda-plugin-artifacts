// 已修改（Coda Artifacts）：新增文件。见 vendor/open-artifacts/CHANGES.md。
/** 批注画出来的部分：画面上的图钉、贴着出的线程和留话框、全部批注。都是 editor-kit 的，和白板同一套。 */
import { AllComments, CommentPins } from '@openartifactsai/editor-kit/react';
import { useSyncExternalStore, type ReactNode } from 'react';
import type { Desk } from './desk.ts';
import { WHOLE, type Remarks } from './remarks.ts';
import { boundsOf, type Bounds } from './sight.ts';
import type { Watched } from './watch.ts';

const useWatched = <S,>(from: Watched<S>): S => useSyncExternalStore(from.subscribe, from.get);
const boxOf = ([left, top, right, bottom]: Bounds, out: number): { x: number; y: number; w: number; h: number } => ({ x: left - out, y: top - out, w: right - left + 2 * out, h: bottom - top + 2 * out });

export interface RemarksViewProps {
  remarks: Remarks;
  desk: Desk;
  /** 画面上有什么挪了、变了：每一帧最多一回。 */
  frames: Watched<{ n: number }>;
  /** 面板的效果正画着。 */
  trying(): boolean;
  room(): { w: number; h: number; top: number; bottom: number };
}

export function RemarksView({ remarks, desk, frames, trying, room }: RemarksViewProps): ReactNode {
  const { n } = useWatched(frames);
  const { hidden, agent } = useWatched(remarks.state);
  const { x, y, zoom } = desk.camera.get();
  const { w, h, top, bottom } = room();
  return (
    <>
      <CommentPins
        comments={remarks.comments}
        camera={{ x, y, zoom }}
        viewport={{ width: w, height: h }}
        insets={{ top, bottom }}
        place={remarks.spot}
        highlight={(anchor) => {
          const box = remarks.about(anchor);
          return box && boxOf(box, 8 / zoom);
        }}
        drawnArea={(anchor) => {
          const ring = remarks.ring(anchor);
          return ring && boxOf(boundsOf(ring), 0);
        }}
        movable={false}
        aside={hidden || (desk.trial()?.held ?? false) || desk.viewing() || trying()}
        agent={agent}
        lift={desk.camera.lift}
        revision={n}
      />
      <AllComments comments={remarks.comments} agent={agent} words={WHOLE} note={(thread) => remarks.note(thread.anchor)} lost={remarks.lost} />
    </>
  );
}
