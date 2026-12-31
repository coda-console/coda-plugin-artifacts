// 已修改（Coda Artifacts）：新增文件。见 vendor/open-artifacts/CHANGES.md。
/** 批注画出来的部分：朝着人的标记、贴着出的线程和留话框、全部批注，都是 editor-kit 的。转到背面的那几颗是这里自己画的，见 ghosts.ts。 */
import { AllComments, CommentComposer, CommentPins } from '@openartifactsai/editor-kit/react';
import type { Chrome } from '@openartifactsai/editor-kit/chrome';
import { useLayoutEffect, useSyncExternalStore, type ReactNode } from 'react';
import { WHOLE, type Remarks } from './remarks.ts';
import type { Stage } from './stage.ts';
import type { Watched } from './watch.ts';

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
      title="去掉，就是说整段"
      onClick={drop}
      style={{ alignSelf: 'flex-start', display: 'inline-flex', alignItems: 'center', gap: 6, minHeight: touch ? 44 : 24, margin: touch ? '4px 0 -4px 12px' : '10px 0 -6px 11px', padding: '0 10px', border: 0, borderRadius: 13, background: 'var(--cds-fill-control, rgba(127,127,127,.18))', color: 'inherit', font: 'inherit', fontSize: touch ? 15 : 12, fontVariantNumeric: 'tabular-nums', cursor: 'pointer' }}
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
  return (
    <>
      <CommentPins
        comments={comments}
        camera={{ x: 0, y: 0, zoom: 1 }}
        viewport={{ width: eye.w, height: eye.h }}
        insets={insets()}
        place={(anchor, thread) => {
          const place = remarks.placeOf(anchor);
          if (!place || away() || remarks.lost(anchor)) return null;
          const open = thread === null || thread.id === comments.store.getState().active;
          const sight = stage.sight(place, thread?.id ?? 'draft');
          if (sight === 'none' || (!open && sight === 'back')) return null;
          const p = stage.world()!.at(place)!;
          const [x, y] = stage.onScreen(p);
          return { world: { x, y }, state: place.sure === 'likely' ? 'moved' : 'ok' };
        }}
        movable={(thread) => remarks.placeOf(thread.anchor)?.sure === 'likely'}
        onMove={(id, { x, y }) => remarks.drop(id, [x, y])}
        aside={hidden}
        agent={agent}
        lift={stage.lift}
        composer={{
          tall: 420, avoid: () => [],
          // 总由这里画：带着时刻的头上多一颗，去掉以后还是同一张，宽窄不跳。
          draw: (anchor) => {
            const words = remarks.moment(remarks.placeOf(anchor));
            return (
              <div style={{ display: 'flex', flexDirection: 'column', width: touch ? '100%' : 288, maxWidth: '100%' }}>
                {words === '' ? null : <><style>{'[data-draft-ring] { display: none; } [data-cds="CommentComposer"] { box-shadow: none !important; border-color: transparent !important; background: none !important; }'}</style><When words={words} touch={touch} drop={remarks.timeless} /></>}
                <CommentComposer comments={comments} agent={agent} anchor={anchor} />
              </div>
            );
          },
        }}
        revision={n}
      />
      <AllComments comments={comments} agent={agent} words={WHOLE} note={(thread) => remarks.note(thread.anchor)} lost={remarks.lost} />
    </>
  );
}
