// 已修改（Coda Artifacts）：去掉多人协作：别人的选中框、别人正在画的笔画和箭头、别人共享的请求标记；「向助手提问」去掉后，它的范围框和请求标记一并去掉；看方案的效果时，开着的那条批注的范围框先收起；加上面板停上去时描的那几圈。几样一起说的批注，范围框按还在的几样画。一句话说着几样，每样描一圈。见 vendor/open-artifacts/CHANGES.md。
/**
 * Collaboration drawings in board units, inside the camera layer: the
 * agent's claim frames, outlines previewing an idea's option and the areas
 * of comments.
 *
 * One SVG that never takes pointer events; strokes keep their screen width
 * at any zoom (`vector-effect: non-scaling-stroke`).
 */

import { useMemo } from 'react';
import { CLAIM_FADE_MS, elementBounds, itemsTarget, type BoardElement, type Box } from '@openartifactsai/whiteboard-core';
import { useBoard } from '../state/board.ts';
import { useMeasures } from '../state/measures.ts';
import { useShownBoard } from '../state/shown-board.ts';
import { wholeIds } from './board-places.ts';
import { anchorPlace, isCommentDraft, threadAnchor, useCommentDrag, useComments } from './comments.ts';
import { useClaimViews, useFading } from './hooks.ts';
import { useTuning } from './proposal-panel.ts';
import { useTuneOutlines } from './tune-outlines.ts';
import { previewIdeaVersion } from './idea-edits.ts';
import { useIdea } from './ideas.ts';

function Rect({ box, className, color, pad = 0, radius = 8, turn = 0 }: { box: Box; className: string; color?: string; pad?: number; radius?: number; turn?: number }) {
  return (
    <rect
      className={className}
      transform={turn === 0 ? undefined : `rotate(${turn} ${box.x + box.w / 2} ${box.y + box.h / 2})`}
      x={box.x - pad}
      y={box.y - pad}
      width={Math.max(0, box.w + 2 * pad)}
      height={Math.max(0, box.h + 2 * pad)}
      rx={radius}
      vectorEffect="non-scaling-stroke"
      style={color ? { stroke: color, fill: color } : undefined}
    />
  );
}

/** Claim frames, fading out when the agent lets go. */
function ClaimFrames() {
  const claims = useFading(useClaimViews(), CLAIM_FADE_MS);
  return (
    <>
      {claims.map((claim) => (
        <g key={claim.key} className="wb-claim" data-leaving={claim.leaving ? '' : undefined}>
          <Rect box={claim.frame} className="wb-claim-fill" color={claim.color} radius={12} />
          <Rect box={claim.frame} className="wb-claim-edge" color={claim.color} radius={12} />
        </g>
      ))}
    </>
  );
}

/** Outlines of what the hovered idea option would add, change or remove. */
function IdeaPreview() {
  const idea = useIdea((state) => state.idea);
  const hover = useIdea((state) => state.hover);
  const applied = useIdea((state) => state.applied);
  const elements = useBoard((state) => state.board.content.elements);
  const measures = useMeasures((state) => state.measures);
  const preview = useMemo(() => {
    const version = hover === null ? undefined : idea?.options[hover]?.version;
    if (!idea || !version || (hover !== null && applied.has(hover))) return undefined;
    return previewIdeaVersion(elements, version, idea.read ?? []);
  }, [idea, hover, applied, elements, measures]);
  if (!preview) return null;
  const draw = (list: readonly BoardElement[], kind: string) =>
    list.flatMap((element) => {
      const box = elementBounds(element, measures);
      return box ? [<Rect key={`${kind}:${element.id}`} box={box} className={`wb-idea-outline wb-idea-${kind}`} pad={4} radius={6} />] : [];
    });
  return (
    <>
      {draw(preview.removed, 'removed')}
      {draw(preview.changed, 'changed')}
      {draw(preview.added, 'added')}
    </>
  );
}

/** The comment area being dragged, the area of the open comment, and in comment mode the element a click comments on. */
function CommentAreas() {
  const dragging = useCommentDrag((state) => state.dragging);
  const hover = useCommentDrag((state) => state.hover);
  const active = useComments((state) => state.active);
  const draft = useComments((state) => state.draft);
  const threads = useComments((state) => state.threads);
  const elements = useBoard((state) => state.board.content.elements);
  const measures = useMeasures((state) => state.measures);
  const thread = active ? threads.find((other) => other.id === active) : undefined;
  const activeRect = thread ? anchorPlace(threadAnchor(thread), elements, measures)?.rect : undefined;
  const draftRect = draft && isCommentDraft(draft) && 'w' in draft.at ? draft.at : undefined;
  // While an effect is looked at the open comment's own area stands aside, as its pin does.
  const tuning = useTuning();
  const rect = dragging ?? draftRect ?? (tuning ? undefined : activeRect);
  // Nothing outlined under the pointer while a card or the composer is open (a click there only closes it).
  const outline = !dragging && draft === null && !active ? hover : null;
  const adding = useComments((state) => state.adding);
  // 正在 `再指一处`：每样那一圈和勾由选中那一层画。
  if (adding) return null;
  // 说的是几样：一样描一圈，不画包住全部的大框。
  const ids = dragging ? null : draft ? wholeIds(draft) : thread && !tuning ? wholeIds({ anchor: threadAnchor(thread) }) : null;
  const each = ids && ids.length > 1 ? ids.flatMap((id) => itemsTarget([id], elements, measures)?.rect ?? []) : null;
  return (
    <>
      {outline ? <Rect box={outline} className="wb-comment-hover" radius={2} /> : null}
      {each ? each.map((box, n) => <Rect key={n} box={box} className="wb-comment-pick" pad={3} radius={6} />) : rect ? <Rect box={rect} className="wb-comment-area" radius={4} /> : null}
    </>
  );
}

/** 面板停上去时描的那几圈：底下垫一道纸色，深色、花哨的地方也看得清。去掉的已经不在板上，描它原来的地方，连同上面的字。 */
function TuneOutlines() {
  const { outlines, flash } = useTuneOutlines();
  const byId = useShownBoard((state) => state.byId);
  const measures = useMeasures((state) => state.measures);
  return (
    <>
      {outlines.map(({ kind, element, measure }) => {
        const gone = kind === 'removed';
        const box = elementBounds(gone ? element : byId.get(element.id) ?? element, gone ? new Map(measure ? [[element.id, measure]] : []) : measures);
        if (!box) return null;
        const words = gone && 'text' in element ? String(element.text ?? '') : '';
        return (
          <g key={`${kind}:${element.id}:${flash}`} className="wb-tune" data-tune-outline={kind} data-wb-for={element.id} data-flash={flash > 0 || undefined}>
            <Rect box={box} className="wb-tune-under" pad={5} />
            <Rect box={box} className="wb-tune-edge" pad={5} />
            {words ? <foreignObject x={box.x} y={box.y} width={box.w} height={box.h}><div className="wb-tune-ghost">{words}</div></foreignObject> : null}
          </g>
        );
      })}
    </>
  );
}

/** Collaboration drawings in board units (place inside the camera layer). */
export function CollabBoardLayer() {
  return (
    <svg className="wb-collab-board" aria-hidden="true" width="1" height="1" overflow="visible">
      <ClaimFrames />
      <IdeaPreview />
      <CommentAreas />
      <TuneOutlines />
    </svg>
  );
}
