// 已修改（Coda Artifacts）：新增文件。见 vendor/open-artifacts/CHANGES.md。
/** 批注画出来的部分：朝着人的标记、贴着出的线程和留话框、全部批注，都是 editor-kit 的。转到背面的那几颗是这里自己画的，见 ghosts.ts。 */
import { AllComments, CommentPins } from '@openartifactsai/editor-kit/react';
import type { Chrome } from '@openartifactsai/editor-kit/chrome';
import type { CommentThread } from '@openartifactsai/runtime';
import { useLayoutEffect, useSyncExternalStore, type ReactNode } from 'react';
import { WHOLE, type Remarks } from './remarks.ts';
import type { Stage } from './stage.ts';
import type { Watched } from '@openartifactsai/editor-kit/watched';

const useWatched = <S,>(from: Watched<S>): S => useSyncExternalStore(from.subscribe, from.get);

export interface RemarksViewProps {
  remarks: Remarks;
  stage: Stage;
  chrome: Chrome;
  touch: boolean;
  /** 画面上有什么挪了、变了：每一帧最多一回。 */
  frames: Watched<{ n: number }>;
  /** 标记现在都不画：看着旧版本、眼前这份和批注说的不是同一版。 */
  away(): boolean;
  insets(): { top: number; bottom: number };
}

/** 留话框头上那一颗：停着动画时说的话，自动带着那一刻，按一下去掉。 */
function When({ words, touch, drop }: { words: string; touch: boolean; drop(): void }): ReactNode {
  return (
    <button
      type="button"
      data-when=""
      className="text-primary"
      title="去掉，就是说整段"
      // WebKit 里点按钮不给它焦点、却把留话框的焦点拿走，这一颗又一按就没了：接着打的字进不了框。
      onMouseDown={(event) => event.preventDefault()}
      onClick={drop}
      style={{ display: 'flex', width: 'fit-content', alignItems: 'center', gap: 6, minHeight: touch ? 44 : 24, margin: '0 0 8px -2px', padding: '0 10px', border: 0, borderRadius: 13, background: 'var(--cds-fill-control, rgba(127,127,127,.18))', font: 'inherit', fontSize: touch ? 15 : 12, fontVariantNumeric: 'tabular-nums', cursor: 'pointer' }}
    >
      {words}
      <span aria-hidden="true">×</span>
      <span style={{ position: 'absolute', width: 1, height: 1, overflow: 'hidden', clipPath: 'inset(50%)' }}>，去掉时刻</span>
    </button>
  );
}

export function RemarksView({ remarks, stage, chrome, touch, frames, away, insets }: RemarksViewProps): ReactNode {
  const { comments } = remarks;
  const { n } = useWatched(frames);
  const { hidden, agent } = useWatched(remarks.state);
  const { eye } = stage;
  useLayoutEffect(() => chrome.moved());
  /** 这条（或这份草稿）说着的每一处。 */
  const anchorsOf = (anchor: string, thread: CommentThread | null): readonly string[] => {
    if (thread) return comments.placesOf(thread).map((one) => one.anchor);
    const { open, drafts } = comments.store.getState();
    return [...(open ? [open] : []), ...drafts].find((one) => one.anchor === anchor)?.places.map((one) => one.anchor) ?? [anchor];
  };
  /** 这一处画得出标记的话，在画面哪一点、看不看得见。 */
  const at = (anchor: string): { x: number; y: number; front: boolean; likely: boolean } | null => {
    const place = remarks.placeOf(anchor);
    if (!place || away() || remarks.lost(anchor)) return null;
    const sight = stage.sight(place, `spot ${anchor}`);
    if (sight === 'none') return null;
    const [x, y] = stage.onScreen(stage.world()!.at(place)!);
    return { x, y, front: sight === 'front', likely: place.sure === 'likely' };
  };
  return (
    <>
      <CommentPins
        comments={comments}
        camera={{ x: 0, y: 0, zoom: 1 }}
        viewport={{ width: eye.w, height: eye.h }}
        insets={insets()}
        // 说着几处的，标记站在头一处朝着人的上；开着的那条一处朝着人的都没有，也画在头一处。
        place={(anchor, thread) => {
          const open = thread === null || thread.id === comments.store.getState().active;
          const spots = anchorsOf(anchor, thread).flatMap((one) => at(one) ?? []);
          const spot = spots.find((one) => one.front) ?? (open ? spots[0] : undefined);
          return spot ? { world: { x: spot.x, y: spot.y }, state: spot.likely ? 'moved' : 'ok' } : null;
        }}
        // 别的朝着人的各画一颗小点。
        markedBox={(anchor) => {
          const spot = at(anchor);
          return spot?.front ? { x: spot.x, y: spot.y, w: 0, h: 0 } : null;
        }}
        movable={(thread) => remarks.placeOf(thread.anchor)?.sure === 'likely'}
        onMove={(id, { x, y }) => remarks.drop(id, [x, y])}
        aside={hidden}
        agent={agent}
        lift={stage.lift}
        over={(anchor) => {
          const words = remarks.moment(remarks.placeOf(anchor));
          return words === '' ? null : <When words={words} touch={touch} drop={remarks.timeless} />;
        }}
        revision={n}
      />
      <AllComments comments={comments} agent={agent} words={WHOLE} note={(thread) => remarks.note(thread.anchor)} lost={remarks.lost} />
    </>
  );
}
