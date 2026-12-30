// 已修改（Coda Artifacts）：新增文件。见 vendor/open-artifacts/CHANGES.md。
/** 批注画出来的部分：画面上的图钉、贴着出的线程和留话框、全部批注。都是 editor-kit 的，和白板同一套。 */
import { ASK_TALL, AskCard, AskCorner, StripsView, type Strips } from '@openartifactsai/editor-kit/ask/react';
import type { Chrome, Rect } from '@openartifactsai/editor-kit/chrome';
import { AllComments, CommentPins } from '@openartifactsai/editor-kit/react';
import { useSyncExternalStore, type ReactNode } from 'react';
import type { PictureAsk } from './ask.ts';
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
  /** 正改着字的那一层。 */
  typing(): string | null;
  chrome: Chrome;
  ask: PictureAsk;
  strips: Strips;
  /** 一条批注说的那样东西在页面的哪儿。 */
  rectOf(anchor: string): Rect | null;
  /** 卡片要让开的：手上选中的、看得见的标记，页面上的。 */
  avoid(): readonly Rect[];
  pins(): readonly Rect[];
  room(): { w: number; h: number; top: number; bottom: number };
}

export function RemarksView({ remarks, desk, frames, trying, typing, chrome, ask, strips, rectOf, avoid, pins, room }: RemarksViewProps): ReactNode {
  const { comments } = remarks;
  const { n } = useWatched(frames);
  const { hidden, agent } = useWatched(remarks.state);
  const { x, y, zoom } = desk.camera.get();
  const { w, h, top, bottom } = room();
  const { full, away } = ask.store();
  const { touch } = desk;
  /** 底边那张正说着它：写了一半的话在卡片里，不另画一颗。 */
  const writing = full?.anchor ?? away?.anchor;
  /** 正改着的那几个字上的标记先藏起来。 */
  const typed = typing();
  const covered = (anchor: string): boolean => typed !== null && remarks.layerOf(anchor) === typed;
  const words = (): ((box: { x: number; y: number; w: number; h: number }) => boolean) => {
    const all = remarks.words().map(([l, t, r, b]) => [l * zoom + x, t * zoom + y, r * zoom + x, b * zoom + y] as const);
    return (box) => all.some(([l, t, r, b]) => box.x < r && box.x + box.w > l && box.y < b && box.y + box.h > t);
  };
  return (
    <>
      <CommentPins
        comments={comments}
        camera={{ x, y, zoom }}
        viewport={{ width: w, height: h }}
        insets={{ top, bottom }}
        place={(anchor, thread) => (thread === null && (anchor === writing || covered(anchor)) ? null : remarks.spot(anchor))}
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
        composer={{
          tall: ASK_TALL, avoid: pins,
          draw: (anchor) => (desk.mayEdit() && comments.store.getState().draftMark === null ? <AskCard ask={ask} size="small" subject={ask.host.of(anchor)} agent={agent} touch={touch} onClose={() => comments.store.getState().setDraft(null)} /> : null),
        }}
        revision={n}
        bare={(thread) => covered(thread.anchor) || strips.bare(thread)}
        obstacles={words}
      />
      <StripsView ask={ask} strips={strips} chrome={chrome} touch={touch} rectOf={(thread) => rectOf(thread.anchor)} away={desk.viewing() || trying()} hidden={hidden} />
      <AskCorner ask={ask} chrome={chrome} agent={agent} touch={touch} avoid={avoid} />
      <AllComments comments={comments} agent={agent} words={WHOLE} note={(thread) => remarks.note(thread.anchor)} lost={remarks.lost} />
    </>
  );
}
