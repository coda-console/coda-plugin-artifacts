// 已修改（Coda Artifacts）：新增文件。见 vendor/open-artifacts/CHANGES.md。
/** 批注画出来的部分：标记、贴着出的线程和留话框、全部批注，都是 editor-kit 的；标记站在哪问版面。 */
import { AllComments, CommentPins } from '@openartifactsai/editor-kit/react';
import type { Chrome } from '@openartifactsai/editor-kit/chrome';
import type { CommentThread } from '@openartifactsai/runtime';
import { useLayoutEffect, useRef, useSyncExternalStore, type ReactNode } from 'react';
import type { Watched } from '@openartifactsai/editor-kit/watched';
import type { Box, Layout } from './layout.ts';
import type { Places } from './places.ts';
import type { Remarks } from './remarks.ts';

const useWatched = <S,>(from: Watched<S>): S => useSyncExternalStore(from.subscribe, from.get);

export interface RemarksViewProps {
  remarks: Remarks;
  places: Places;
  chrome: Chrome;
  touch: boolean;
  alone: boolean;
  layout(): Layout;
  size(): { w: number; h: number };
  /** 画面上有什么挪了、变了：每一帧最多一回。 */
  frames: Watched<{ n: number }>;
  /** 看着旧版本：标记先不画。 */
  away(): boolean;
  insets(): { top: number; bottom: number };
}

/** 留话框头上那一颗：循环着、只听着几条时说的话，自动带着，按一下去掉。 */
function Hearing({ words, touch, drop }: { words: string; touch: boolean; drop(): void }): ReactNode {
  return (
    <button
      type="button"
      data-hearing=""
      className="text-primary"
      title="去掉，就不提当时怎么听的"
      // WebKit 里点按钮不给它焦点、却把留话框的焦点拿走：接着打的字进不了框。
      onMouseDown={(event) => event.preventDefault()}
      onClick={drop}
      style={{ display: 'flex', width: 'fit-content', alignItems: 'center', gap: 6, minHeight: touch ? 44 : 24, margin: '0 0 8px -2px', padding: '0 10px', border: 0, borderRadius: 13, background: 'var(--cds-fill-control, rgba(127,127,127,.18))', font: 'inherit', fontSize: touch ? 15 : 12, textAlign: 'left', cursor: 'pointer' }}
    >
      {words}
      <span aria-hidden="true">×</span>
    </button>
  );
}

export function RemarksView({ remarks, places, chrome, touch, alone, layout, size, frames, away, insets }: RemarksViewProps): ReactNode {
  const { comments } = remarks;
  const { n } = useWatched(frames);
  const { hidden, agent } = useWatched(remarks.state);
  useLayoutEffect(() => chrome.moved());
  /** 没写完的各自最后站在哪。 */
  const stood = useRef(new Map<string, { x: number; y: number }>());
  const anchorsOf = (anchor: string, thread: CommentThread | null): readonly string[] => {
    if (thread) return comments.placesOf(thread).map((one) => one.anchor);
    const { open, drafts } = comments.store.getState();
    return [...(open ? [open] : []), ...drafts].find((one) => one.anchor === anchor)?.places.map((one) => one.anchor) ?? [anchor];
  };
  /** 这一处头一块：露着的那一截，都不露就是它真在的地方（标记收到那一边去）。 */
  const boxOf = (anchor: string): { box: Box; seen: boolean } | null => {
    const found = away() ? null : places.where(anchor);
    if (!found) return null;
    const now = layout();
    const boxes = now.boxes(found.targets);
    for (const box of boxes) {
      const part = now.clip(box);
      if (part) return { box: part, seen: true };
    }
    return boxes[0] ? { box: boxes[0], seen: false } : null;
  };
  return (
    <>
      <CommentPins
        comments={comments}
        camera={{ x: 0, y: 0, zoom: 1 }}
        viewport={{ width: size().w, height: size().h }}
        insets={insets()}
        place={(anchor, thread) => {
          const all = anchorsOf(anchor, thread).flatMap((one) => boxOf(one) ?? []);
          const spot = all.find((one) => one.seen) ?? all[0];
          if (spot) {
            const world = { x: spot.box.x + spot.box.w, y: spot.box.y };
            if (thread === null) stood.current.set(anchor, world);
            return { world, state: places.guessed(anchor) ? 'moved' : 'ok' };
          }
          // 没写完的那句话，说着的那一处没了：字还在，留在落笔的地方。
          const last = thread === null && !away() ? stood.current.get(anchor) : undefined;
          return last ? { world: last, state: 'orphaned' } : null;
        }}
        markedBox={(anchor) => {
          const spot = boxOf(anchor);
          return spot?.seen ? spot.box : null;
        }}
        aside={hidden}
        agent={agent}
        over={(anchor) => {
          const heard = places.hearing(anchor);
          const words = heard ? places.heard(heard) : '';
          return words === '' ? null : <Hearing words={words} touch={touch} drop={remarks.unheard} />;
        }}
        revision={n}
      />
      <AllComments comments={comments} agent={agent} words={alone ? { whole: '整条录音', say: '对整条录音说一句' } : { whole: '整首', say: '对整首说一句' }} note={(thread) => places.lost(thread.anchor)} lost={(anchor) => places.lost(anchor) !== null} />
    </>
  );
}
