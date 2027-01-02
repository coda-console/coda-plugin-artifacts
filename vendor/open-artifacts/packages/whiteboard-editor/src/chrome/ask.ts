// 已修改（Coda Artifacts）：新增文件。见 vendor/open-artifacts/CHANGES.md。
/**
 * 「请助手做」：卡片、小条都是 editor-kit 的（`ask/`），这里交白板这一侧：说的是谁、换到外面一圈选中什么、什么时候不能开、手机上画面怎么让开它。
 *
 * 说的就是手上选中的。几个字、一块地方、一处空地选不住（开卡片时字就放下了），记在 `held` 里，手上没换就还说它。
 */
import { createAsk, createShelf, createStrips, watchCover, type AskDesk, type AskSubject, type Shelf, type Strips } from '@openartifactsai/editor-kit/ask/react';
import type { BottomAsk, Chrome, Rect } from '@openartifactsai/editor-kit/chrome';
import { touchLayout } from '@openartifactsai/editor-kit/chrome/facts';
import type { CommentThread } from '@openartifactsai/runtime';
import { ANCHOR_KIND_LABELS, elementPlainText, itemsTarget, partText, TEXT_PART, type BoardElement, type Box, type ElementId } from '@openartifactsai/whiteboard-core';
import { create } from 'zustand';
import { surfaceRef } from '../canvas/surface.ts';
import { ASKS, kindOf, outerOf, spotOf, usefulAt } from '../collab/ask-words.ts';
import { anchorOn, TOO_MANY } from '../collab/board-places.ts';
import { anchorPlace, threadAnchor, type BoardAnchor } from '../collab/comment-places.ts';
import { boardComments, useComments } from '../collab/comments.ts';
import { openPanel } from '../collab/proposal-panel.ts';
import { goBefore } from '../collab/restore-points.ts';
import { draftFor } from '../collab/say.ts';
import { boardToScreen } from '../lib/camera.ts';
import { revealBox } from '../services/navigation.ts';
import { maybeSession } from '../services/session.ts';
import { onLocalChange, useBoard } from '../state/board.ts';
import { useCamera } from '../state/camera.ts';
import { lookingBack, useLookingBack } from '../state/looking-back.ts';
import { shownMeasures } from '../state/measures.ts';
import { useSelection } from '../state/selection.ts';
import { useShownBoard } from '../state/shown-board.ts';
import { useTool } from '../state/tool.ts';
import { sayTarget } from './act.ts';
import { busyNow } from './read.ts';

const WHOLE = '整块白板';
const OLD = '正在看旧版本，回到现在再改';
/** 一样东西在卡片上怎么叫；几个字的外面一圈是它时怎么叫。 */
const CALLED: Partial<Record<BoardElement['type'], readonly [one: string, all: string]>> = {
  note: ['便签', '整张便签'], text: ['一行字', '整行字'], shape: ['一格', '整格'], image: ['图片', '整张图片'], container: ['一个分区', '整个分区'], table: ['表格', '整张表格'], arrow: ['箭头', '整支箭头'],
};
const NAME = 8;
/** 盖住的变了这么多才重新让一次：写字时卡片一行一行地长，画面别跟着抖。 */
const SHIFT = 20;

export interface Asked {
  ask: AskDesk<BoardAnchor>;
  strips: Strips;
  chrome: Chrome;
  touch: boolean;
  /** 现在能请助手改：改得了、批注连着、没在看旧版本。 */
  may(): boolean;
  /** 现在为什么不能开；能开是 `null`。 */
  refusal(): string | null;
  /** 一条批注说的那几样在页面的哪儿；整块的、眼前看不见的是 `null`。 */
  rectOf(thread: CommentThread): Rect | null;
  /** 大号卡片要让开的：说的那几样和看得见的标记。 */
  avoid(): readonly Rect[];
  pins(): readonly Rect[];
}

/** 现在接着的那一份；底下那张卡片盖住内容多高、说的是谁；小条变过几回。 */
export const useAsking = create<{ now: Asked | null; covers: number; full: AskSubject<BoardAnchor> | null; strips: number }>()(() => ({ now: null, covers: 0, full: null, strips: 0 }));

/** 白板上的一块在页面的哪儿。 */
export function onPage(box: Box): Rect | null {
  const surface = surfaceRef.current?.getBoundingClientRect();
  if (surface === undefined) return null;
  const { camera } = useCamera.getState();
  const at = boardToScreen(camera, box);
  return { x: surface.left + at.x, y: surface.top + at.y, w: box.w * camera.zoom, h: box.h * camera.zoom };
}
/** 只要看得见的那一截。 */
function inView(box: Box | undefined): Rect | null {
  const [rect, surface] = [box && onPage(box), surfaceRef.current?.getBoundingClientRect()];
  if (!rect || !surface) return null;
  const [x, y] = [Math.max(rect.x, surface.left), Math.max(rect.y, surface.top)];
  const [w, h] = [Math.min(rect.x + rect.w, surface.right) - x, Math.min(rect.y + rect.h, surface.bottom) - y];
  return w > 0 && h > 0 ? { x, y, w, h } : null;
}

/** 一个锚说的那几样在白板上占的一块。 */
function boxOf(anchor: string): Box | undefined {
  const { elements } = useShownBoard.getState().board.content;
  const measures = shownMeasures();
  const place = anchorPlace(anchor, elements, measures, useCamera.getState().camera.zoom);
  return place?.rect ?? (place?.id === undefined ? undefined : itemsTarget([place.id], elements, measures)?.rect);
}

const pins = (): Rect[] => [...document.querySelectorAll('[data-comment-layer]')]
  .flatMap((host) => [...(host.shadowRoot?.querySelectorAll<HTMLElement>('[data-comment-pin]') ?? [])])
  .filter((pin) => pin.style.visibility !== 'hidden')
  .map((pin) => {
    const { x, y, width: w, height: h } = pin.getBoundingClientRect();
    return { x, y, w, h };
  });

function nameOf(anchor: BoardAnchor, kind: string, ids: readonly string[]): string {
  if (kind === 'whole') return WHOLE;
  if (kind === 'several') return `选中的 ${ids.length} 样`;
  const element = kind === 'words' ? undefined : useBoard.getState().byId.get(ids[0] as ElementId);
  if (!element || ids.length !== 1) return boardComments.labelOf(anchor);
  const words = [...(partText(element, TEXT_PART) ?? elementPlainText(element)).replace(/\s+/g, ' ').trim()];
  const called = CALLED[element.type]?.[0] ?? ANCHOR_KIND_LABELS[element.type];
  return words.length === 0 ? called : `${called}「${words.slice(0, NAME).join('')}${words.length > NAME ? '…' : ''}」`;
}

const idsIn = ({ ids }: { ids?: unknown }): readonly string[] => (Array.isArray(ids) ? ids.map(String) : []);

function subjectOf(anchor: BoardAnchor): AskSubject<BoardAnchor> {
  const spot = spotOf(anchor);
  const kind = kindOf(spot);
  return { anchor, kind, name: nameOf(anchor, kind, idsIn(spot)) };
}

/** 手上选着什么，认得出换没换。 */
const handNow = (): string => {
  const { ids, editing, layer } = useSelection.getState();
  return JSON.stringify([ids, editing, layer]);
};

export function connectAsk(chrome: Chrome, content: HTMLElement): () => void {
  const touch = touchLayout();
  const whole = (): BoardAnchor => boardComments.wholeArtifact()!;
  let held: { anchor: BoardAnchor; hand: string } | null = null;
  /** 正在换选中：换好了再跟，半路上的不算。 */
  let choosing = false;
  const hold = (anchor: BoardAnchor): void => {
    held = { anchor, hand: handNow() };
  };
  /** 手上的：太多点不了名的是 `full`。 */
  function inHand(): BoardAnchor | 'full' {
    if (held?.hand === handNow()) return held.anchor;
    const target = sayTarget({ at: null });
    return (target.kind === 'board' ? undefined : draftFor(target)) ?? whole();
  }
  const may = (): boolean => (maybeSession()?.canEdit ?? false) && Boolean(maybeSession()?.asking) && useComments.getState().available && boardComments.canComment() && !lookingBack();
  const refusal = (): string | null => (lookingBack() ? OLD : inHand() === 'full' ? TOO_MANY : null);

  const desk = createAsk<BoardAnchor>({
    comments: boardComments, table: ASKS, whole: WHOLE, of: subjectOf,
    calm: () => may() && !busyNow() && useSelection.getState().editing === null && !useComments.getState().adding,
    now() {
      const anchor = inHand();
      return subjectOf(anchor === 'full' ? whole() : anchor);
    },
    select(anchor) {
      const { select, edit, pickLayer } = useSelection.getState();
      const spot = spotOf(anchor);
      const { byId } = useBoard.getState();
      const ids = idsIn(spot).filter((id) => byId.has(id as ElementId)) as ElementId[];
      const area = spot['w'] !== undefined;
      choosing = true;
      edit(null);
      pickLayer(null);
      select(area ? [] : ids);
      held = null;
      // 选不住的：几个字、一块地方、一处空地，和已经不在的。
      if (anchor.anchor !== '' && (area || spot['part'] !== undefined || ids.length === 0)) hold(anchor);
      choosing = false;
      follow(false);
    },
    useful: (word, { anchor }) => usefulAt(word, spotOf(anchor)),
    outer({ anchor }) {
      const spot = outerOf(spotOf(anchor));
      if (!spot) return null;
      const ids = idsIn(spot);
      const on = ids.length === 0 ? whole() : anchorOn(ids as ElementId[]);
      if (on === undefined || on === 'full') return null;
      const type = useBoard.getState().byId.get(ids[0] as ElementId)?.type;
      return { ...subjectOf(on), short: type === undefined ? WHOLE : type === 'container' && spotOf(anchor)['part'] === undefined ? '这个分区' : CALLED[type]?.[1] ?? '整个这一样' };
    },
  });
  const open = (): void => {
    if (!may() || refusal() !== null) return;
    // 正打着字、选着几个字：先记下说的是它们，再把字落下。
    if (useComments.getState().open === null) {
      const anchor = inHand();
      useSelection.getState().edit(null);
      if (anchor !== 'full' && spotOf(anchor)['part'] !== undefined) hold(anchor);
    }
    desk.open();
    const { tool, commentMode, pick, setCommentMode } = useTool.getState();
    if (tool !== 'select') pick({ tool: 'select' });
    if (commentMode) setCommentMode(false);
  };
  const ask: AskDesk<BoardAnchor> = { ...desk, open, toggle: () => (desk.store.getState().full ? desk.close() : open()) };

  let shelf: Shelf | null = null;
  const strips = createStrips(ask, { panel: (thread) => shelf?.panelOf(thread) ?? null, taken: (thread) => shelf?.taken(thread) ?? false, openPanel, touch, back: goBefore });

  /** 手上的、白板变了：大号说的跟着换，不能开了就收；小号开着时选了另一样，说的换成它。 */
  function follow(picked: boolean): void {
    if (choosing || useSelection.getState().marquee !== null) return;
    const { full } = desk.store.getState();
    const { adding, open: writing } = useComments.getState();
    if (full) {
      const why = refusal();
      if (why === null && may() && !adding) return desk.follow();
      desk.close();
      if (why === TOO_MANY) chrome.hint(why);
    } else if (picked && writing && !adding && may() && useSelection.getState().ids.length > 0 && useSelection.getState().editing === null) {
      const anchor = inHand();
      if (anchor !== 'full') desk.turn(anchor);
    }
  }

  // ---- 手机上画面让开卡片 ----
  let about = '';
  /** 上回让的时候画面多高：键盘上来，卡片盖住的没变，画面矮了，照样要再让一次。 */
  let tall = 0;
  const look = (): void => {
    const { full } = desk.store.getState();
    const { covers } = useAsking.getState();
    const now = full && (touch || !chrome.layout.get().wide) ? cover.height() : 0;
    const who = full?.anchor.anchor ?? '';
    const same = now === covers || (now !== 0 && covers !== 0 && Math.abs(now - covers) < SHIFT);
    const high = content.getBoundingClientRect().height;
    if (same && who === about && Math.abs(high - tall) < SHIFT) return;
    about = who;
    tall = high;
    if (!same) useAsking.setState({ covers: now }); // tools.ts 照它算四边留多少
    if (now === 0) return;
    const box = boxOf(who);
    if (box) revealBox(box);
  };
  const cover = watchCover(content, look);
  const settle = (): void => {
    cover.look();
    look();
  };

  const begin = (): void => {
    if (shelf || !useComments.getState().available) return;
    shelf = createShelf(maybeSession()?.proposals ?? null, openPanel);
    strips.start();
  };
  useAsking.setState({
    covers: 0,
    now: {
      ask, strips, chrome, touch, may, refusal, pins,
      rectOf: (thread) => (boardComments.isWhole(thread) ? null : inView(boxOf(threadAnchor(thread)))),
      avoid() {
        const box = inView(boxOf(desk.store.getState().full?.anchor.anchor ?? ''));
        return [...(box ? [box] : []), ...pins()];
      },
    },
  });
  begin();
  const stops = [
    useComments.subscribe((state, before) => {
      begin();
      if (state.adding !== before.adding) follow(false);
    }),
    useSelection.subscribe((state, before) => follow(state.ids !== before.ids || (state.marquee === null && before.marquee !== null))),
    useBoard.subscribe((state, before) => {
      if (state.board !== before.board) follow(false);
    }),
    useLookingBack.subscribe(() => follow(false)),
    strips.store.subscribe(({ n }) => useAsking.setState({ strips: n })),
    desk.store.subscribe((state, before) => {
      useAsking.setState({ full: state.full });
      // 卡片收了，没选住的那几个字、那一块也放下。
      if (before.full && !state.full && !state.away) held = null;
      // 卡片由 React 摆，下一帧才在。
      if (state.full !== before.full) requestAnimationFrame(settle);
    }),
    chrome.layout.subscribe(settle),
    onLocalChange(strips.touched),
    cover.stop, strips.stop, desk.stop, () => shelf?.stop(),
  ];
  return () => {
    for (const stop of stops) stop();
    useAsking.setState({ now: null, covers: 0, full: null });
  };
}

/** 底边那一颗；这个人改不了的板、批注还没连上时没有。 */
export function askButton(): BottomAsk | undefined {
  const now = useAsking.getState().now;
  if (!now || !(now.may() || (lookingBack() && (maybeSession()?.canEdit ?? false)))) return undefined;
  return { on: now.ask.store.getState().full !== null, toggle: now.ask.toggle, why: now.refusal() };
}
