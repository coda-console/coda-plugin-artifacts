// 已修改（Coda Artifacts）：@ 名单第一次打开时只问宿主看板者是谁（followPeople 改名 learnViewer，多人协作已裁掉）。适配窄屏批注布局，批注卡片上放编辑器自己的项（适配器的 useThreadItems）；线程有面板时气泡里放一张指过去的小卡片（适配器的 openPanel）；看面板的效果时标记和选中框都先让开（aside）。统一中文提示。有面板的批注图钉换成滑杆形、按它开面板（适配器的 usePinPanel）。图钉先挑不压字的一边（obstacles）；图钉挪了告诉外框，贴身条让开它们。图钉可以站在元素旁边、和那一行齐。卡片头下面可以有「原来说的是」那一行（适配器的 useSaidNote）、各占一行的提示（useNotes）。正在写的那一框记在 composer-focus.ts。一句话说着几处的，卡片头上一处一行，写着时能再指；没写完的话的标记认草稿的编号。标记层里没人要的 Esc 可以交给格式（onEscapeLeft）。标记收到边上去了，别的几处的小点还在；标记排好以后，小点各自坐进最近的空位（`seatSpares`）；手指点标记的那一圈朝着那一点的一边不外扩（`pinReach`）。标记和小点收起来是同一条（`asideStyle`）。见 vendor/open-artifacts/CHANGES.md。














import { PlaceLines, PlacesHead } from './PlaceLines.tsx';
import { sparePoints } from './places.ts';
import { Fragment, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type MouseEvent as ReactMouseEvent, type PointerEvent as ReactPointerEvent, type ReactNode, type RefObject, type UIEvent, type WheelEvent } from 'react';
import { isComposingKey } from '@openartifactsai/ui';
import type { CommentMessage, CommentThread } from '@openartifactsai/runtime';
import { Avatar, Button, cn, Icon, Menu, MenuItems, MenuPopup, Tooltip, type MenuItemSpec } from './cds/cds.tsx';
import { CommentCard, DeleteConfirm, EditField, ReplyField, useLayerMenu } from './cds/comment-card.tsx';
import { CommentComposer as CdsComposer } from './cds/comment-composer.tsx';
import { holdComposer } from './composer-focus.ts';
import { type MentionsSpec } from './mentions/mention-list.tsx';
import { EdgePiles, edgePiles, stackPins } from './cds/edge-piles.tsx';
import { CommentsLayer, InLayer } from './cds/layer.tsx';
import { useNearChrome } from './list-host.ts';
import { NearCard, type NearSpot } from './NearCard.tsx';
import type { Rect } from '../chrome/index.ts';
import { commentMarkdown } from './cds/markdown.tsx';
import { commentTime } from './cds/time.ts';
import { openMessageCount, queuedNote, type CommentsController } from './comments.ts';
import { CARD_WIDTH, commentListRoom } from './comment-layout.ts';
import { draftedText } from '../agent.ts';
import { writeClipboardText } from '../clipboard.ts';
import { HANDING, LEFT, sendingTo, threadLine, unsentThreads } from './talk.ts';
import { AGENT_KEY, leadsWithAgent, mentionName, sentMentionNames } from './mentions.ts';
import { BESIDE_SIDES, choosePinSide, pinReach, screenBox, seatSpares, SPARE, SPARE_GAP, stickSpot, toScreenPoint, toWorldPoint, type AnchorState, type Box, type Camera, type PinPlace, type PinSide, type Point } from './pins.ts';

/** Pixels the pointer must travel before a press becomes a drag. */
const DRAG_THRESHOLD = 5;
/** A dragged area narrower or shorter than this is dropped. */
const AREA_MIN = 12;

export const COMMENT_TARGET = '#ae7303';





const BUBBLE_SVG = "<svg xmlns='http://www.w3.org/2000/svg' width='28' height='28' viewBox='0 0 28 28'><path d='M 2 26 L 2 14 A 12 12 0 1 1 14 26 Z' fill='#000' stroke='#fff' stroke-width='2'/></svg>";
export const COMMENT_CURSOR = `url("data:image/svg+xml,${BUBBLE_SVG.replace(/[ '<>#]/g, (c) => '%' + c.charCodeAt(0).toString(16).toUpperCase())}") 2 26, crosshair`;

/** The agent as comment UI shows it. */
export interface AgentBadge {
  available: boolean;
  name: string;
  /** false: an idle agent is not woken (Cursor); what is sent waits until the person next talks to it. */
  wakesIdle?: boolean;
}


/** Stops surface gestures from starting inside comment UI. */
const stop = (event: { stopPropagation(): void }): void => event.stopPropagation();

/** A short "5m ago" style time. */
export function timeAgo(iso: string, now = Date.now()): string {
  const seconds = Math.max(0, (now - Date.parse(iso)) / 1000);
  if (!Number.isFinite(seconds)) return '';
  if (seconds < 60) return '刚刚';
  if (seconds < 3600) return `${Math.floor(seconds / 60)} 分钟前`;
  if (seconds < 86400) return `${Math.floor(seconds / 3600)} 小时前`;
  return new Date(iso).toLocaleDateString('zh-CN');
}

/* -------------------------------------------------------------------------- */
/* Capture                                                                     */
/* -------------------------------------------------------------------------- */

export interface CommentCaptureProps<A> {
  comments: CommentsController<A>;
  /** Comment mode applies here now (the editor's surface is showing). */
  enabled: boolean;
  /** Space is held: the surface underneath pans. */
  panning?: boolean;
  /** The surface's camera at this moment (read on release, so a live camera mid-glide is fine). */
  camera(): Camera;
  /** What lies under a world point. */
  anchorAt(world: Point): A;
  /** The anchor of a dragged area (world corners). */
  areaAnchor(a: Point, b: Point): A;
  /** The world box of an anchor: outlined under the pointer, so it shows what a click comments on. */
  highlight?(anchor: A): Box | null;
  /** What lies under the resting pointer (`null` once it leaves, drags or the camera moves). */
  onHover?(anchor: A | null): void;
  /** Changes when what lies under the pointer may have changed without it moving (e.g. an artboard finished loading). */
  revision?: unknown;
}

/** In comment mode: clicks place threads, drags draw areas. */
export function CommentCapture<A>({ comments, enabled, panning = false, camera, anchorAt, areaAnchor, highlight, onHover, revision }: CommentCaptureProps<A>): ReactNode {
  const on = comments.store((s) => s.on);
  const open = comments.store((s) => s.draft !== null || Boolean(s.active));
  const element = useRef<HTMLDivElement>(null);
  const press = useRef<{ x: number; y: number } | null>(null);
  const [area, setArea] = useState<Box | null>(null);
  // The box under the pointer, in this layer's pixels (one pick per frame).
  const [hover, setHover] = useState<Box | null>(null);
  const hoverFrame = useRef(0);
  /** Where the pointer rests (layer pixels), to pick again on `revision`. */
  const resting = useRef<Point | null>(null);
  const pickAgain = useRef<(() => void) | null>(null);
  useEffect(() => () => cancelAnimationFrame(hoverFrame.current), []);
  const live = on && enabled;
  useEffect(() => {
    if (live) pickAgain.current?.();
  }, [revision]);
  // Escape during a drag drops the area (before the editor's own Escape).
  useEffect(() => {
    if (!area) return;
    const onKey = (event: KeyboardEvent): void => {
      if (event.defaultPrevented || isComposingKey(event) || event.key !== 'Escape') return;
      event.preventDefault();
      event.stopPropagation();
      press.current = null;
      setArea(null);
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [area !== null]);
  // Leaving comment mode forgets the pointer.
  useEffect(() => {
    if (live) return;
    resting.current = null;
    setHover(null);
  }, [live]);
  if (!on || !enabled || !comments.canComment()) return null;

  const local = (event: { clientX: number; clientY: number }): Point => {
    const bounds = element.current!.getBoundingClientRect();
    return { x: event.clientX - bounds.left, y: event.clientY - bounds.top };
  };
  const onDown = (event: ReactPointerEvent<HTMLDivElement>): void => {
    if (event.button !== 0 || panning) return;
    event.stopPropagation();
    event.preventDefault();
    press.current = local(event);
    try {
      element.current!.setPointerCapture(event.pointerId);
    } catch {
      // Synthetic events carry no capturable pointer.
    }
  };
  const clearHover = (): void => {
    cancelAnimationFrame(hoverFrame.current);
    resting.current = null;
    setHover(null);
    onHover?.(null);
  };
  const trackHover = (point: Point): void => {
    resting.current = point;
    if (!highlight && !onHover) return;
    cancelAnimationFrame(hoverFrame.current);
    hoverFrame.current = requestAnimationFrame(() => {
      const cam = camera();
      const anchor = anchorAt(toWorldPoint(cam, point));
      onHover?.(anchor);
      if (!highlight) return;
      const box = highlight(anchor);
      const next = box ? { x: box.x * cam.zoom + cam.x, y: box.y * cam.zoom + cam.y, w: box.w * cam.zoom, h: box.h * cam.zoom } : null;
      setHover((last) => (last && next && last.x === next.x && last.y === next.y && last.w === next.w && last.h === next.h ? last : next));
    });
  };
  pickAgain.current = () => {
    if (resting.current && !press.current) trackHover(resting.current);
  };
  const cancelDrag = (): void => {
    press.current = null;
    setArea(null);
  };
  const onMove = (event: ReactPointerEvent<HTMLDivElement>): void => {
    const start = press.current;
    if (!start) {
      if (panning || event.buttons) clearHover();
      else trackHover(local(event));
      return;
    }
    // The button came up out of sight (another window took the release): the drag is over.
    if ((event.buttons & 1) === 0) {
      cancelDrag();
      return;
    }
    const point = local(event);
    // Hidden while pressed; what lies under the pointer stays as it was (the release picks it).
    if (hover) setHover(null);
    if (!area && Math.hypot(point.x - start.x, point.y - start.y) < DRAG_THRESHOLD) return;
    setArea({ x: Math.min(start.x, point.x), y: Math.min(start.y, point.y), w: Math.abs(point.x - start.x), h: Math.abs(point.y - start.y) });
  };
  const onUp = (event: ReactPointerEvent<HTMLDivElement>): void => {
    const start = press.current;
    press.current = null;
    if (!start) return;
    event.stopPropagation();
    const cam = camera();
    const point = local(event);
    const state = comments.store.getState();
    // Decided from the press and the release, not the drawn area: the last move may not have rendered yet.
    const w = Math.abs(point.x - start.x);
    const h = Math.abs(point.y - start.y);
    if (area || Math.hypot(w, h) >= DRAG_THRESHOLD) {
      setArea(null);
      // Too small to be an area: dropped.
      if (w < AREA_MIN || h < AREA_MIN) return;
      state.setDraft(areaAnchor(toWorldPoint(cam, start), toWorldPoint(cam, point)));
      return;
    }
    
    state.setDraft(anchorAt(toWorldPoint(cam, point)));
  };

  return (
    <div
      ref={element}
      data-comment-capture=""
      aria-label="点按添加批注，拖动可批注一个区域"
      className="absolute inset-0 z-[2]"
      style={{ cursor: panning ? 'grab' : COMMENT_CURSOR }}
      onPointerDown={onDown}
      onPointerMove={onMove}
      onPointerUp={onUp}
      onPointerCancel={cancelDrag}
      onPointerLeave={clearHover}
      // The camera moves under a still pointer: the next move picks again.
      onWheel={clearHover}
      onDoubleClick={stop}
      onContextMenu={(event) => event.preventDefault()}
    >
      {hover && !area && !open && !panning ? (
        <div data-comment-hover="" className="pointer-events-none absolute rounded" style={{ left: hover.x, top: hover.y, width: hover.w, height: hover.h, border: `1.5px solid ${COMMENT_TARGET}` }} />
      ) : null}
      {area && press.current ? <AreaOutline area={area} start={press.current} /> : null}
    </div>
  );
}


function AreaOutline({ area, start }: { area: Box; start: Point }): ReactNode {
  return (
    <>
      <div data-comment-area="" className="pointer-events-none absolute" style={{ left: area.x, top: area.y, width: area.w, height: area.h, border: `1px dashed ${COMMENT_TARGET}` }} />
      <div className="pointer-events-none absolute rounded-full" style={{ left: start.x - 5, top: start.y - 5, width: 10, height: 10, background: COMMENT_TARGET }} />
    </>
  );
}

/* -------------------------------------------------------------------------- */
/* Placing pins and cards                                                      */
/* -------------------------------------------------------------------------- */


const PIN = 36;
const PIN_GAP = 4;
const EDGE = 8;
/** A thread's card and the composer: 330px wide, 6px from the pin. */
const CARD_GAP = 6;
/** The least room a card keeps beside its pin, however near the edge the pin is. */
const CARD_MIN_ROOM = 48;

type Size = { width: number; height: number };

/** Where a pin goes for a point (surface px): below it, or above it when the room is there. */
export interface PinBox {
  left: number;
  top: number;
  /** Coda Artifacts: a round pin beside its point, pointing with no corner. */
  beside?: boolean;
  /** Above the point. */
  flip: boolean;
  /** Coda Artifacts: left of the point. */
  mirrored?: boolean;
}


export function pinBox(point: Point, viewport: Size): PinBox {
  const below = viewport.height - (point.y + PIN_GAP);
  const above = point.y - PIN_GAP;
  const flip = below < 320 && above > below && (above >= 240 || (below < 240 && above >= 48));
  const left = Math.min(Math.max(point.x, 0), Math.max(0, viewport.width - (PIN + EDGE)));
  return { left, top: flip ? point.y - (PIN + PIN_GAP) : point.y + PIN_GAP, flip };
}

/** Coda Artifacts: the pin of a point on a chosen side, kept inside the surface's left and right edges. */
function sidePinBox(point: Point, side: PinSide, viewport: Size): PinBox {
  const flip = side.startsWith('above');
  const mirrored = side.endsWith('-left');
  const left = Math.min(Math.max(mirrored ? point.x - PIN : point.x, 0), Math.max(0, viewport.width - (PIN + EDGE)));
  return { left, top: flip ? point.y - (PIN + PIN_GAP) : point.y + PIN_GAP, flip, mirrored };
}

/** Coda Artifacts: a pin level with a row, outside the right edge (`at`) or the left one (`other`). */
function besidePinBox(at: Point, other: Point, gap: number, side: PinSide, viewport: Size): PinBox {
  const left = side === 'left' ? other.x - gap - PIN : at.x + gap;
  const y = side === 'left' ? other.y : at.y;
  return { left: Math.min(Math.max(left, 0), Math.max(0, viewport.width - (PIN + EDGE))), top: y - PIN / 2, flip: false, beside: true, mirrored: side === 'left' };
}

/** Coda Artifacts: the corner on the point is square (`border-radius`, from the top left, clockwise). */
const pinCorners = ({ flip, mirrored, beside }: PinBox): CSSProperties =>
  beside ? { borderRadius: '9999px' } : flip ? { borderRadius: mirrored ? '9999px 9999px 0 9999px' : '9999px 9999px 9999px 0' } : mirrored ? { borderRadius: '9999px 0 9999px 9999px' } : {};

/** Coda Artifacts: how far past the pin a finger's press on it counts, as the `inset` that `[data-comment-pin]::before` reads (`cds/comments.css`). */
const pinReachStyle = (pin: PinBox): CSSProperties => {
  const { top, right, bottom, left } = pinReach(pin);
  return { '--cds-pin-reach': [top, right, bottom, left].map((by) => `${-by}px`).join(' ') } as CSSProperties;
};

/** Coda Artifacts: where a press on a pin counts, on the surface. `reaches`: a finger's, on a comment's pin (a draft kept has no more than is drawn). */
const pinPress = (pin: PinBox, reaches: boolean): Box => {
  const { top, right, bottom, left } = reaches ? pinReach(pin) : { top: 0, right: 0, bottom: 0, left: 0 };
  return { x: pin.left - left, y: pin.top - top, w: PIN + left + right, h: PIN + top + bottom };
};

const cardCap = (height: number): number => Math.max(320, Math.round(height * 0.6));

/** How tall the card beside `pin` may be: the cap, or the room on the pin's side, whichever is less. */
function cardMaxHeight(pin: PinBox, viewport: Size): number {
  const top = EDGE;
  const bottom = viewport.height - EDGE;
  const clamp = (value: number, min: number, max: number): number => Math.min(Math.max(value, min), max);
  const room = pin.flip
    ? clamp(pin.top + PIN + 2, Math.min(bottom, top + CARD_MIN_ROOM), bottom) - top
    : bottom - clamp(pin.top - 2, top, Math.max(top, bottom - CARD_MIN_ROOM));
  return Math.min(cardCap(viewport.height), Math.max(0, room));
}

export interface CommentPopoverProps {
  /** Beside this pin… */
  pin?: PinBox;
  /** …or with its top-left corner here (a page that marks its threads itself). */
  corner?: Point;
  /** The surface it is kept inside (px, from the layer's top-left corner). */
  viewport: Size;
  /** Its width (px; default 330). */
  width?: number;
  onEscape(): void;
  /** A function gets the height the card may take, and the popover keeps to it. */
  children: ReactNode | ((maxHeight: number) => ReactNode);
}


export function CommentPopover({ pin, corner, viewport, width: wanted = CARD_WIDTH, onEscape, children }: CommentPopoverProps): ReactNode {
  const ref = useRef<HTMLDivElement>(null);
  const [height, setHeight] = useState(0);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    setHeight(el.offsetHeight);
    const observer = new ResizeObserver(() => setHeight(el.offsetHeight));
    observer.observe(el);
    return () => observer.disconnect();
  }, []);
  const width = Math.max(0, Math.min(wanted, viewport.width - 2 * EDGE));
  let left: number;
  let top: number;
  let maxHeight: number | undefined;
  if (corner || !pin) {
    const at = corner ?? { x: EDGE, y: EDGE };
    left = Math.max(EDGE, Math.min(at.x, viewport.width - EDGE - width));
    top = Math.max(EDGE, Math.min(at.y, viewport.height - EDGE - height));
    if (typeof children === 'function') maxHeight = Math.min(cardCap(viewport.height), Math.max(CARD_MIN_ROOM, viewport.height - EDGE - Math.max(EDGE, at.y)));
  } else {
    left = pin.left + PIN + CARD_GAP;
    if (left + width > viewport.width - EDGE) {
      const before = Math.min(pin.left - CARD_GAP - width, viewport.width - EDGE - width);
      left = before >= EDGE ? before : Math.max(EDGE, viewport.width - EDGE - width);
    }
    top = pin.flip ? pin.top + PIN + 2 - height : pin.top - 2;
    top = Math.max(EDGE, Math.min(top, viewport.height - EDGE - height));
    if (typeof children === 'function') maxHeight = cardMaxHeight(pin, viewport);
  }
  // Unmeasured, it is see-through rather than hidden: a hidden textarea can't take focus.
  const style: CSSProperties & { '--comment-card-room'?: string } = {
    position: 'absolute',
    left,
    top,
    width,
    pointerEvents: 'auto',
    ...(maxHeight === undefined ? {} : { maxHeight, '--comment-card-room': `${maxHeight}px`, display: 'flex', flexDirection: 'column' }),
    ...(height ? {} : { opacity: 0, pointerEvents: 'none' }),
  };
  return (
    <div
      ref={ref}
      style={style}
      data-comment-card=""
      onKeyDown={(event) => {
        if (event.key !== 'Escape' || event.defaultPrevented || isComposingKey(event.nativeEvent)) return;
        event.preventDefault();
        onEscape();
      }}
    >
      {typeof children === 'function' ? children(maxHeight!) : children}
    </div>
  );
}

/**
 * Coda Artifacts: a mark standing aside, a pin or a small dot (or the layer they are all in). Hidden rather than taken away: it comes back where it was,
 * and nothing about it is lost meanwhile. Hidden, neither the pointer nor the keyboard reaches it, and it is not read out.
 */
export const asideStyle = (aside: boolean): CSSProperties => ({ ...(aside ? { opacity: 0, visibility: 'hidden' } : {}), transition: 'opacity 160ms, visibility 160ms' });

const PIN_CLASS =
  'cds-reset absolute flex items-center justify-center rounded-full rounded-tl-none border-0 p-0 cursor-[var(--cds-cursor-interactive)] outline-none focus-visible:outline-hidden focus-visible:shadow-focus';


function PinButton({
  pin,
  avatar,
  draft = false,
  parked = false,
  label,
  title,
  expanded,
  faded = false,
  aside = false,
  screenTransform = false,
  opens,
  ...handlers
}: {
  pin: PinBox;
  avatar: ReactNode;
  draft?: boolean;
  /** A comment set aside: drawn like the one being written, and pressed to take it up again. */
  parked?: boolean;
  label: string;
  title?: string;
  expanded?: boolean;
  faded?: boolean;
  /** Out of the way for now (see {@link CommentPinsProps.aside}). */
  aside?: boolean;
  screenTransform?: boolean;
  /** Coda Artifacts: what pressing it opens, when not the card (marked for scripts: `data-opens`). */
  opens?: string;
  onClick?(event: ReactMouseEvent<HTMLButtonElement>): void;
  onPointerDown?(event: ReactPointerEvent<HTMLButtonElement>): void;
  onPointerMove?(event: ReactPointerEvent<HTMLButtonElement>): void;
  onPointerUp?(event: ReactPointerEvent<HTMLButtonElement>): void;
  onPointerCancel?(event: ReactPointerEvent<HTMLButtonElement>): void;
  onLostPointerCapture?(event: ReactPointerEvent<HTMLButtonElement>): void;
  pinId?: string;
  parkedKey?: string;
}): ReactNode {
  const { pinId, parkedKey, ...events } = handlers;
  const style: CSSProperties = {
    ...(screenTransform
      ? { left: 0, top: 0, transform: `translate3d(${pin.left}px, ${pin.top}px, 0)` }
      : { left: pin.left, top: pin.top }),
    width: PIN,
    height: PIN,
    // Coda Artifacts：页边「更多批注」撑大的热区不抢图钉的点击。
    zIndex: 1,
    pointerEvents: draft ? 'none' : 'auto',
    touchAction: 'none',
    ...pinCorners(pin),
    ...pinReachStyle(pin),
    ...(faded ? { opacity: 0.7 } : {}),
    ...asideStyle(aside),
  };
  return (
    <button
      type="button"
      data-comment-pin={pinId}
      data-opens={opens}
      // 按图钉不算“点旁边”：开着的那张卡片由图钉自己收、换。
      data-ca-keep=""
      data-comment-parked={parked ? parkedKey ?? '' : undefined}
      aria-label={label}
      title={title}
      aria-expanded={expanded}
      tabIndex={draft ? -1 : undefined}
      className={cn(PIN_CLASS, draft || parked ? 'bg-fill-accent' : 'bg-surface-2 shadow-panel-sm')}
      style={style}
      {...events}
    >
      {/* A surface-colored backing makes the translucent avatar opaque, so it reads the same on the accent (draft) pin as on a plain one. */}
      <span className="flex rounded-full bg-surface-1">{avatar}</span>
    </button>
  );
}

/** Coda Artifacts: the mark on the pin of a thread whose panel is to be adopted; a dot while nobody has looked. */
export function TuneMark({ fresh }: { fresh: boolean }): ReactNode {
  return (
    <>
      <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" aria-hidden className="m-[3px]">
        <path d="M2.5 5h5.7M12.3 5h1.2M2.5 11h1.2M7.8 11h5.7" />
        <circle cx="10.2" cy="5" r="1.9" />
        <circle cx="5.7" cy="11" r="1.9" />
      </svg>
      {fresh ? <span aria-hidden data-tune-fresh="" className="absolute -top-px -right-px size-[7px] rounded-full bg-fill-accent" /> : null}
    </>
  );
}

/** Coda Artifacts: the mark on the pin of the agent's question while nobody has answered it. */
export function AskMark(): ReactNode {
  return (
    <span aria-hidden data-ask-mark="" className="flex size-[20px] items-center justify-center rounded-full bg-[#9333ea] text-[13px] font-semibold text-white">
      ?
    </span>
  );
}

/** A message's author as the cards name them. */
function authorName(message: CommentMessage, agent: AgentBadge): string {
  if (message.author.kind === 'agent') return message.author.name === 'Agent' ? agent.name : message.author.name || agent.name;
  return message.author.name || '其他人';
}

/**
 * Who a box's `@` can name: the agent (when the viewer may send to it), the people the editor lists, then whoever the
 * threads name (the viewer, asked for at the first `@`, is left out). `picked`: whom a message being edited already names.
 */
export function useMentionsSpec<A>(comments: CommentsController<A>, agent: AgentBadge, sendable: boolean, picked?: readonly string[]): MentionsSpec {
  const self = comments.store((s) => s.self);
  // The list draws from these: a change redraws it.
  comments.store((s) => s.threads);
  return {
    agentName: agent.name,
    agentListed: sendable,
    people: () => comments.mentionPeople(),
    self: self ?? { name: comments.viewerName() },
    onFirstUse: () => comments.learnViewer(),
    avatar: (option) =>
      option.kind === 'agent' ? <Avatar name={option.label} variant="agent" className="size-[16px]" /> : <Avatar name={option.label} className="size-[16px] text-[11px]" />,
    ...(picked ? { picked: picked.filter((key) => key !== AGENT_KEY).map((key) => ({ key, name: mentionName(key) })) } : {}),
  };
}

/**
 * A message's text, with the `@names` it was sent to drawn as mentions; one a person sent to the agent without naming it
 * leads with an `@agent` tag.
 */
function messageText(message: CommentMessage, agent: AgentBadge, link?: (href: string) => void, flat = false): ReactNode {
  const text = commentMarkdown(message.text, { flat, link, mentions: sentMentionNames(message.to, agent.name) });
  if (!leadsWithAgent(message, agent.name)) return text;
  return (
    <>
      <span data-sent-to-agent="" className="font-medium text-accent">{`@${agent.name}`}</span> {text}
    </>
  );
}

function threadAvatar(thread: CommentThread, agent: AgentBadge): ReactNode {
  const first = thread.messages[0];
  if (!first) return <Avatar name="?" size="sm" />;
  return <Avatar name={authorName(first, agent)} variant={first.author.kind === 'agent' ? 'agent' : 'default'} size="sm" />;
}

/* -------------------------------------------------------------------------- */
/* Pins                                                                        */
/* -------------------------------------------------------------------------- */

export interface CommentPinsProps<A> {
  comments: CommentsController<A>;
  /** The surface's camera (pins re-place when it changes). */
  camera: Camera;
  /** The surface's size: pins and cards are kept inside it; pins past its edges become "More comments" tabs. */
  viewport: Size;
  /** Where an anchor's pin sits on the surface shown now; `null`: not here (another page, no pin, orphaned). */
  /** Coda Artifacts: `thread`: the thread the anchor is from, `null` for words being written. */
  place(anchor: A, thread: CommentThread | null): PinPlace | null;
  /**
   * Coda Artifacts: the world box of the thing whose top-right corner an anchor's mark or small dot stands on (of several
   * things, the first still there); `null`: it stands on no thing. A comment about several places has a dot for each but
   * the one its pin is on, and a card goes to what shows of the thing once the mark is out of view.
   */
  markedBox?(anchor: A): Box | null;
  /** The world box an open thread highlights, optionally rotated about its center. */
  highlight?(anchor: A): (Box & { rotate?: number }) | null;
  /** The world box of an area drawn to comment about, when the host draws it itself: its card sticks to the whole of it. */
  drawnArea?(anchor: A): Box | null;
  /** What lies under a world point (where a dragged pin lands); without it (and {@link onMove}) pins are not dragged. */
  anchorAt?(world: Point): A;
  /** Pins can be dragged to move their thread (default: when {@link anchorAt} or {@link onMove} is given); a function
   * decides it thread by thread. */
  movable?: boolean | ((thread: CommentThread) => boolean);
  /** A pin dropped at a screen point: the host moves the thread itself (instead of `comments.move(anchorAt(…))`). */
  onMove?(id: string, screen: Point): void;
  agent: AgentBadge;
  /** Changes whenever pins may have moved without threads or camera changing (document edits, layout). */
  revision?: unknown;
  /** Position pins with transforms and keep their world anchors until `place` or `revision` changes. */
  screenTransform?: boolean;
  /** Pins past the surface's edges become "More comments" tabs at that edge (default: on). */
  piles?: boolean;
  /** Bars over the surface's edges (px): a toolbar at its top or its bottom, which the tabs keep clear of. */
  insets?: { top?: number; bottom?: number };
  /** Coda Artifacts: every pin, and the outline of what the open card is about, stands aside, so what is under them can be looked at. */
  aside?: boolean;
  /** Coda Artifacts: a card the chrome brought up from the foot covers what it is about by this much (px): move the content up. */
  lift?(by: number): void;
  /**
   * Coda Artifacts: says, of what is drawn now, whether a box (surface px) lies on something to be read. With it a pin
   * takes a side of its point where it covers none, and keeps that side while it stays clear. Asked after drawing.
   */
  obstacles?(): (box: Box) => boolean;
  /** False while the view is still being set up: the pins keep no side from it. */
  settled?: boolean;
  /**
   * Coda Artifacts: draws the box a new comment is written in, instead of the plain one (`null`: the plain one). Its card
   * stays while the person picks other things; `avoid`: what it keeps clear of. `more`: the line of `over`, the other places it is about, what to call when one of them is pressed.
   */
  composer?: { draw(anchor: A, more: { over?: ReactNode; others?: readonly A[]; onPlace?(id: string): void }): ReactNode; tall: number; avoid(): readonly Rect[] };
  /** Coda Artifacts: the plain box for a new comment on this anchor has one more line over what it says it is about (`null`: none). */
  over?(anchor: A): ReactNode;
  /** Coda Artifacts: something else on the canvas stands for this thread: no pin and no outline, its card opens all the same. */
  bare?(thread: CommentThread): boolean;
  /** Coda Artifacts: an Escape in the layer that nothing here used, or pressed while places are picked: the page's own keys cannot hear it. `true` when used. */
  onEscapeLeft?(): boolean;
}


interface Anchored<A> {
  key: string;
  thread: CommentThread | null;
  anchor: A;
  state: AnchorState;
  world: Point;
  beside?: PinPlace['beside'];
  /** Coda Artifacts: of kept words, which draft they are. */
  draft?: string;
}






export function CommentPins<A>({ comments, camera, viewport, place, markedBox, highlight, drawnArea, anchorAt, movable, onMove, agent, revision, screenTransform = false, piles = true, insets, aside = false, lift, obstacles, settled = true, composer, over, bare, onEscapeLeft }: CommentPinsProps<A>): ReactNode {
  const canMove = movable !== false && Boolean(anchorAt || onMove);
  const movableThread = (thread: CommentThread): boolean => canMove && (typeof movable !== 'function' || movable(thread));
  const available = comments.store((s) => s.available);
  const threads = comments.store((s) => s.threads);
  const active = comments.store((s) => s.active);
  const activeAt = comments.store((s) => s.activeAt);
  const draft = comments.store((s) => s.draft);
  const drafts = comments.store((s) => s.drafts);
  const writing = comments.store((s) => s.open);
  // Coda Artifacts: 写话的卡片里点了哪一行，卡片跟到那一处（开着的批注记在 `activeAt`，草稿记在这儿）。
  const [row, setRow] = useState<{ of: string; id: string } | null>(null);
  useEffect(() => setRow(null), [writing?.id]);
  // Coda Artifacts: while places are being picked for it, its card and pin are away; each place is marked by the type.
  const adding = comments.store((s) => s.adding);
  const gone = comments.store((s) => s.gone);
  const on = comments.store((s) => s.on);
  const showResolved = comments.store((s) => s.showResolved);
  const listOpen = comments.store((s) => s.listOpen);
  const chrome = useNearChrome();
  // A dragged pin's offset from its place.
  const [drag, setDrag] = useState<{ id: string; x: number; y: number } | null>(null);
  // Coda Artifacts: the side each pin is on, and the points the pins drawn last were at.
  const [sides, setSides] = useState<ReadonlyMap<string, PinSide>>(new Map());
  const toPlace = useRef<{ key: string; screen: Point; beside?: { other: Point; gap: number } | undefined }[]>([]);
  useLayoutEffect(() => {
    // Pins standing aside are not seen: nothing to read the page for, frame after frame.
    if (!obstacles || aside) return;
    // A thread's pin that is out of view keeps its side; a draft's is forgotten with the draft.
    const next = new Map([...sides].filter(([key]) => key !== 'draft' && !key.startsWith('kept:') || toPlace.current.some((one) => one.key === key)));
    const covered = toPlace.current.length > 0 ? obstacles() : () => false;
    for (const { key, screen, beside } of toPlace.current) {
      const clear = (side: PinSide): boolean => {
        const { left, top } = beside ? besidePinBox(screen, beside.other, beside.gap, side, viewport) : sidePinBox(screen, side, viewport);
        return top >= 0 && top + PIN <= viewport.height - (insets?.bottom ?? 0) && !covered({ x: left, y: top, w: PIN, h: PIN });
      };
      const had = settled ? sides.get(key) : undefined;
      next.set(key, beside ? choosePinSide(clear, had, 'right', BESIDE_SIDES) : choosePinSide(clear, had, pinBox(screen, viewport).flip ? 'above' : 'below'));
    }
    if (next.size !== sides.size || [...next].some(([key, side]) => sides.get(key) !== side)) setSides(next);
  });
  // Coda Artifacts: where the pins are drawn. The chrome keeps the selection bar off them, so it is told when they have moved (a dragged one is not chased).
  const drawnAt = useRef('');
  const toldAt = useRef('');
  useLayoutEffect(() => {
    if (drag || drawnAt.current === toldAt.current) return;
    toldAt.current = drawnAt.current;
    chrome?.moved();
  });
  const boxOf = (key: string, screen: Point, beside?: { other: Point; gap: number }): PinBox => {
    const side = obstacles && sides.get(key);
    if (beside) return besidePinBox(screen, beside.other, beside.gap, side || 'right', viewport);
    return side && !BESIDE_SIDES.includes(side) ? sidePinBox(screen, side, viewport) : pinBox(screen, viewport);
  };

  const placementCamera = screenTransform ? null : camera;
  const anchored = useMemo((): Anchored<A>[] => {
    if (!available) return [];
    const out: Anchored<A>[] = [];
    for (const thread of threads) {
      if (thread.messages.length === 0) continue;
      if (thread.status !== 'open' && !showResolved && thread.id !== active) continue;
      // On the whole artifact: no pin (its card opens by the list, or where the type puts it).
      if (comments.isWhole(thread)) continue;
      const anchor = comments.anchorOf(thread);
      const at = place(anchor, thread);
      if (at) out.push({ key: thread.id, thread, anchor, state: at.state, world: at.world, beside: at.beside });
    }
    if (draft !== null && !adding && !comments.isWholeAnchor(draft)) {
      const at = place(draft, null);
      if (at) out.push({ key: 'draft', thread: null, anchor: draft, state: at.state, world: at.world, beside: at.beside });
    }
    // Words begun elsewhere and not sent wait where they were written.
    drafts.forEach((one) => {
      if (comments.isWholeAnchor(one.anchor) || one.id === writing?.id) return;
      // One place, one box: others kept there wait unseen. Several places may meet, and each stays in reach.
      if (!comments.picks && draft !== null && comments.draftIndex([one], draft) === 0) return;
      const at = place(one.anchor, null);
      if (at) out.push({ key: `kept:${one.id}`, thread: null, anchor: one.anchor, state: at.state, world: at.world, beside: at.beside, draft: one.id });
    });
    return out;
  }, [available, threads, active, draft, writing?.id, adding, drafts, showResolved, place, revision, comments, placementCamera]);

  const focusKey = draft !== null ? 'draft' : active;
  const focusedAnchor = anchored.find((p) => p.key === focusKey)?.anchor;
  const cachedHighlight = useMemo(() => screenTransform && focusedAnchor !== undefined ? highlight?.(focusedAnchor) : null, [screenTransform, focusedAnchor, highlight, place, revision]);

  toPlace.current = [];
  drawnAt.current = '';
  if (!available) return null;
  if (!on && !active && draft === null && !gone && anchored.length === 0) return null;

  const placed = anchored.map((p) => ({
    ...p,
    screen: toScreenPoint(camera, p.world),
    beside: p.beside && { other: toScreenPoint(camera, p.beside.other), gap: p.beside.gap },
  }));
  const focus = placed.find((p) => p.key === focusKey);
  const kept = placed.filter((p) => p.key.startsWith('kept:'));
  /** Coda Artifacts: several kept drafts may be about one place: each a little further along, so every one can be pressed. */
  const keptBox = (n: number): PinBox => {
    const box = boxOf(kept[n]!.key, kept[n]!.screen, kept[n]!.beside);
    if (!comments.picks) return box;
    const here = (one: Anchored<A> & { screen: Point }): boolean => one.screen.x === kept[n]!.screen.x && one.screen.y === kept[n]!.screen.y;
    const before = kept.slice(0, n).filter(here).length + (focus && !focus.thread && here(focus) ? 1 : 0);
    return before > 0 ? { ...box, left: box.left + before * (PIN / 2) } : box;
  };
  const lost = gone && !comments.isWhole(gone) ? { thread: gone, at: place(comments.anchorOf(gone), gone) } : null;
  const lit = screenTransform ? cachedHighlight : focus && highlight ? highlight(focus.anchor) : null;
  const unmarked = (thread: CommentThread): boolean => bare?.(thread) ?? false;
  const pinned = placed.filter((p) => p.thread && !unmarked(p.thread));

  const reserveRight = commentListRoom(viewport.width, listOpen, !!active || (draft !== null && !comments.isWholeAnchor(draft)));
  // 详情和输入卡片不盖住右侧列表，也给底栏留出位置。
  const cardViewport = { width: viewport.width - reserveRight, height: viewport.height - (insets?.bottom ?? 0) };
  const pileSet = piles
    ? edgePiles({
        points: pinned.map((p) => ({ id: p.key, x: p.screen.x, y: p.screen.y })),
        openId: active,
        box: { left: 0, top: 0, width: viewport.width, height: viewport.height },
        top: 0,
        floor: insets?.top ?? 0,
        foot: insets?.bottom ? insets.bottom + 8 : 0,
        reserveRight,
      })
    : null;
  const shown = pinned.filter((p) => !pileSet?.piled.has(p.key)).map((p) => ({ ...p, box: boxOf(p.key, p.screen, p.beside) }));
  toPlace.current = [...shown, ...placed.filter((p) => !p.thread)];
  // Coda Artifacts: pins standing left of their element pile up leftwards, away from it.
  const outward = shown.filter((p) => p.box.beside && p.box.mirrored);
  const stacked = new Map([
    ...stackPins(shown.filter((p) => !outward.includes(p)).map((p) => ({ id: p.key, x: p.box.left, y: p.box.top, w: PIN })), viewport.width, PIN),
    ...[...stackPins(outward.map((p) => ({ id: p.key, x: -p.box.left, y: p.box.top, w: PIN })), Infinity, PIN)].map(([id, dx]) => [id, -dx] as const),
  ]);
  drawnAt.current = JSON.stringify([aside, shown.map((p) => [p.box.left + (stacked.get(p.key) ?? 0), p.box.top]), kept.map((_, n) => keptBox(n))]);
  const select = (id: string | null, at?: string): void => comments.store.getState().setActive(id, at);
  /**
   * Coda Artifacts: the small dots, a comment's places but the one its pin is on, whether or not the pin itself is in
   * view. The pins are placed first (one being dragged where it was, so that the dots do not run from it); each dot then
   * takes the nearest place clear of them and of the dots before it, the one being written last, so that it moves nobody's.
   */
  const corner = (anchor: A): Point | null => {
    const on = markedBox?.(anchor);
    return on ? { x: on.x + on.w, y: on.y } : null;
  };
  const spares = !markedBox
    ? []
    : [...pinned.map((p) => ({ key: p.key, places: comments.placesOf(p.thread!), pin: p.world, thread: p.thread })), ...(writing && focus && !focus.thread ? [{ key: 'draft', places: writing.places, pin: focus.world, thread: null }] : [])].flatMap(
        ({ key, places, pin, thread }) => sparePoints(places, pin, corner).map(({ id, at }) => ({ key, id, thread, anchor: places.find((one) => one.id === id)!.anchor, at: toScreenPoint(camera, at) })),
      );
  const touch = spares.length > 0 && window.matchMedia('(pointer: coarse)').matches;
  const pinAt = (p: (typeof shown)[number]): PinBox => ({ ...p.box, left: p.box.left + (stacked.get(p.key) ?? 0) });
  const spareAt = spares.length === 0 ? [] : seatSpares(
    spares.map((one) => one.at),
    touch ? SPARE_GAP.touch : SPARE_GAP.mouse,
    [...shown.map((p) => pinPress(pinAt(p), touch)), ...kept.map((_, n) => pinPress(keptBox(n), false))],
    { x: 0, y: 0, w: viewport.width, h: viewport.height },
  );
  /** Coda Artifacts: 开着的卡片是从哪颗小点开的（`spares` 里第几颗）。那一处的小点不画了，就当是从标记开的。 */
  const from = activeAt === null ? -1 : spares.findIndex((one) => one.thread !== null && one.key === active && one.id === activeAt);
  const rowAt = row && row.of === writing?.id ? row.id : null;
  /** Coda Artifacts: 那一行是 `spares` 里第几颗；标记站着的那一处没有小点，照旧贴标记。 */
  const written = rowAt === null ? -1 : spares.findIndex((one) => one.thread === null && one.id === rowAt);
  const open = focus?.thread ? focus : undefined;
  // Coda Artifacts: 线程指着的东西已经不在了，没有图钉可贴。从「全部批注」点进来照样开得出来。
  // （没写完的话记着落笔的地方，东西删了也摆得出来，不用另管。）
  const adrift = !focus && !lost && draft === null && active ? threads.find((t) => t.id === active && t.messages.length > 0 && !comments.isWhole(t)) : undefined;
  const adriftCard = (maxHeight?: number): ReactNode => <ThreadCard comments={comments} agent={agent} thread={adrift!} state="orphaned" maxHeight={maxHeight} />;
  /** Coda Artifacts: 贴标记或小点；它出了画面、站着的那样东西还露着，贴露着的那一块（{@link stickSpot}）。 */
  const byMark = (mark: NearSpot, anchor: A | undefined): NearSpot => {
    const on = anchor === undefined ? null : markedBox?.(anchor);
    return stickSpot(mark, on ? screenBox(camera, on) : null, viewport);
  };
  /** What a card sticks to: the thing it is about where that is outlined, else its pin. */
  const spotAt = (key: string, screen: Point, beside?: PinPlace['beside']): NearSpot => {
    // Coda Artifacts: 从小点开的贴着那一处：照那一处自己的锚走同一套，都没有就贴着那颗小点。
    const spare = from >= 0 && key === active ? from : key === 'draft' ? written : -1;
    if (spare >= 0) {
      const { anchor } = spares[spare]!;
      const own = highlight?.(anchor) ?? drawnArea?.(anchor);
      if (own) return screenBox(camera, own);
      const dot = spareAt[spare]!;
      return byMark({ left: dot.x - SPARE / 2, top: dot.y - SPARE / 2, width: SPARE, height: SPARE }, anchor);
    }
    if (lit) return screenBox(camera, lit);
    // 贴着整片，不贴标记：圈得小的时候也不盖住角上拉大小的那一颗。
    const area = focus?.key === key ? drawnArea?.(focus.anchor) : null;
    if (area) return screenBox(camera, area);
    const box = boxOf(key, screen, beside);
    return byMark({ left: box.left, top: box.top, width: PIN, height: PIN }, focus?.key === key ? focus.anchor : undefined);
  };

  const head = draft !== null && focus && !focus.thread ? over?.(draft) : undefined;
  const pressedRow = writing ? { onPlace: (id: string) => setRow({ of: writing.id, id }) } : {};
  const drawn = draft !== null && focus && !focus.thread ? composer?.draw(draft, { ...(head ? { over: head } : {}), ...(writing?.others ? { others: writing.others } : {}), ...pressedRow }) : undefined;

  return (
    <>
      {lit && !(focus?.thread && unmarked(focus.thread)) ? (
        // An area is drawn as it was dragged (dashed); an element, a board or a note gets the hover ring.
        <div
          data-comment-target=""
          className={cn('pointer-events-none absolute', !lit.area && 'rounded')}
          style={{ ...screenBox(camera, lit), ...(aside ? { opacity: 0 } : {}), transition: 'opacity 160ms', transform: lit.rotate ? `rotate(${lit.rotate}deg)` : undefined, border: lit.area ? `1px dashed ${COMMENT_TARGET}` : `1.5px solid ${COMMENT_TARGET}` }}
        />
      ) : null}
      <CommentsLayer
        className="pointer-events-none absolute inset-0 z-[3]"
        mark="data-comment-layer"
        onEscape={() => {
          const state = comments.store.getState();
          if (state.adding && onEscapeLeft?.()) return true;
          if (state.draft !== null || state.active || state.gone) {
            state.setDraft(null);
            state.setActive(null);
            return true;
          }
          return onEscapeLeft?.() ?? false;
        }}
      >
        {spares.map(({ key, id, thread }, n) => {
          const { x, y } = spareAt[n]!;
          // 画出来的那一颗整个在画面外：不画，看不见的点不到（接点按的那一圈比它大）。`spares` 里照样有它，从它开的卡片不跳回标记。
          if (x + SPARE / 2 <= 0 || x - SPARE / 2 >= viewport.width || y + SPARE / 2 <= 0 || y - SPARE / 2 >= viewport.height) return null;
          const style = { left: x, top: y, ...asideStyle(aside) };
          if (!thread) return <span key={`${key}#${id}`} className="cds-spare-pin" data-comment-spare={key} data-open="" aria-hidden="true" style={{ ...style, pointerEvents: 'none' }} />;
          return (
            <button
              key={`${key}#${id}`}
              type="button"
              className="cds-spare-pin"
              data-comment-spare={key}
              data-ca-keep=""
              data-by-agent={thread.messages[0]?.author.kind === 'agent' || undefined}
              data-open={active === key || undefined}
              aria-label="同一条批注说的另一处"
              style={style}
              onClick={() => select(from === n ? null : key, id)}
            />
          );
        })}
        {shown.map((p) => {
          const thread = p.thread!;
          const dragging = drag?.id === thread.id ? drag : null;
          const box = { ...p.box, left: p.box.left + (stacked.get(p.key) ?? 0) + (dragging?.x ?? 0), top: p.box.top + (dragging?.y ?? 0) };
          return (
            <ThreadPin
              key={p.key}
              comments={comments}
              thread={thread}
              box={box}
              avatar={threadAvatar(thread, agent)}
              expanded={active === thread.id}
              fromSpare={from >= 0 && active === thread.id}
              detached={p.state === 'detached'}
              aside={aside}
              onDrag={(delta) => setDrag(delta ? { id: thread.id, ...delta } : null)}
              movable={movableThread(thread)}
              screenTransform={screenTransform}
              onDrop={(delta) => {
                // A pin standing beside its row is dropped where its middle lands, not where the row's end would.
                const from = p.beside ? { x: p.box.left + PIN / 2, y: p.box.top + PIN / 2 } : p.screen;
                const screen = { x: from.x + delta.x, y: from.y + delta.y };
                if (onMove) onMove(thread.id, screen);
                else if (anchorAt) void comments.move(thread.id, anchorAt(toWorldPoint(camera, screen)));
              }}
            />
          );
        })}
        {pileSet && !aside ? (
          <div data-ca-keep="" style={{ display: 'contents', pointerEvents: 'auto' }}>
            <EdgePiles
              piles={pileSet}
              onOpen={(id) => {
                const thread = threads.find((t) => t.id === id);
                if (thread) comments.show(thread);
              }}
            />
          </div>
        ) : null}
        {open && chrome ? (
          <NearCard key={open.key} chrome={chrome} at={spotAt(open.key, open.screen, open.beside)} about={open.key} onClose={() => select(null)} reveal={lift}>
            {(maxHeight) => <ThreadCard comments={comments} agent={agent} thread={open.thread!} state={open.state} maxHeight={maxHeight} onPlace={(id) => select(open.key, id)} />}
          </NearCard>
        ) : null}
        {open && !chrome ? (
          <CommentPopover
            key={open.key}
            pin={boxOf(open.key, open.screen, open.beside)}
            viewport={cardViewport}
            onEscape={() => select(null)}
          >
            {(maxHeight) => <ThreadCard comments={comments} agent={agent} thread={open.thread!} state={open.state} maxHeight={maxHeight} />}
          </CommentPopover>
        ) : null}
        {kept.map((one, n) => (
          <PinButton
            key={one.key}
            pin={keptBox(n)}
            parked
            parkedKey={one.key}
            aside={aside}
            screenTransform={screenTransform}
            label="批注草稿"
            avatar={<Avatar name={comments.viewerName()} size="sm" />}
            onClick={() => comments.store.getState().openDraft(one.draft!)}
          />
        ))}
        {lost && chrome ? (
          <NearCard
            key={`gone:${lost.thread.id}`}
            chrome={chrome}
            at={lost.at ? spotAt(lost.thread.id, toScreenPoint(camera, lost.at.world)) : null}
            about={lost.thread.id}
            onClose={() => comments.store.getState().dismissGone()}
          >
            {(maxHeight) => <GoneCard comments={comments} thread={lost.thread} maxHeight={maxHeight} />}
          </NearCard>
        ) : null}
        {lost && !chrome ? (
          <CommentPopover
            key={`gone:${lost.thread.id}`}
            viewport={cardViewport}
            {...(lost.at ? { pin: pinBox(toScreenPoint(camera, lost.at.world), viewport) } : { corner: { x: cardViewport.width, y: 8 } })}
            onEscape={() => comments.store.getState().dismissGone()}
          >
            {(maxHeight) => <GoneCard comments={comments} thread={lost.thread} maxHeight={maxHeight} />}
          </CommentPopover>
        ) : null}
        {focus && !focus.thread && draft !== null ? (
          <>
            <PinButton pin={boxOf(focus.key, focus.screen, focus.beside)} draft screenTransform={screenTransform} label="新批注" avatar={<Avatar name={comments.viewerName()} size="sm" />} />
            {chrome ? (
              <NearCard chrome={chrome} at={spotAt(focus.key, focus.screen, focus.beside)} about={`${focus.world.x},${focus.world.y}`} {...(comments.picks && writing ? { keep: { of: `${writing.id} ${rowAt ?? ''}`, list: writing.places.map((one) => one.id).join() } } : {})} onClose={() => comments.store.getState().setDraft(null)} reveal={lift} {...(drawn ? { stays: true, tall: composer!.tall, avoid: composer!.avoid } : {})}>
                {() => drawn ?? <CommentComposer comments={comments} agent={agent} anchor={draft} {...(head ? { over: head } : {})} {...pressedRow} />}
              </NearCard>
            ) : (
              <CommentPopover pin={boxOf(focus.key, focus.screen, focus.beside)} viewport={cardViewport} onEscape={() => comments.store.getState().setDraft(null)}>
                {() => <CommentComposer comments={comments} agent={agent} anchor={draft} {...(head ? { over: head } : {})} />}
              </CommentPopover>
            )}
          </>
        ) : null}
        {adrift && chrome ? (
          <NearCard key={`adrift:${adrift.id}`} chrome={chrome} at={null} about={adrift.id} onClose={() => select(null)}>
            {adriftCard}
          </NearCard>
        ) : null}
        {adrift && !chrome ? (
          <CommentPopover key={`adrift:${adrift.id}`} corner={{ x: cardViewport.width, y: 8 }} viewport={cardViewport} onEscape={() => select(null)}>
            {adriftCard}
          </CommentPopover>
        ) : null}
      </CommentsLayer>
    </>
  );
}

/** One thread's pin: a click opens its card, a drag moves the thread. */
function ThreadPin<A>({
  comments,
  thread,
  box,
  avatar,
  expanded,
  fromSpare,
  detached,
  aside,
  movable,
  screenTransform,
  onDrag,
  onDrop,
}: {
  comments: CommentsController<A>;
  thread: CommentThread;
  box: PinBox;
  avatar: ReactNode;
  expanded: boolean;
  /** Coda Artifacts: its card is open at one of the other places: a press brings it back here. */
  fromSpare: boolean;
  detached: boolean;
  aside: boolean;
  movable: boolean;
  screenTransform: boolean;
  onDrag(delta: Point | null): void;
  onDrop(delta: Point): void;
}): ReactNode {
  const press = useRef<{ x: number; y: number; moved: boolean } | null>(null);
  /** The last press was a drag: the click that follows it does nothing. */
  const dragged = useRef(false);
  const resolved = thread.status === 'resolved';
  const panel = comments.adapter.usePinPanel?.(thread.id) ?? null;
  const asking = !resolved && thread.mark?.choices !== undefined && !thread.messages.some((m) => m.author.kind === 'person');
  const titles = comments.adapter.useTitles?.();
  const places = comments.placesOf(thread);
  const heading = places.length > 1 ? `${places.length} 处：${places.map((one) => comments.labelOf(one.anchor)).join('、')}` : titles?.(thread) ?? thread.label;
  const dropUnmoved = (): void => {
    const p = press.current;
    press.current = null;
    if (!p?.moved) return;
    // A click that still arrives belongs to the drag, as after a drop.
    dragged.current = true;
    onDrag(null);
  };
  return (
    <PinButton
      pinId={thread.id}
      pin={box}
      screenTransform={screenTransform}
      avatar={panel ? <TuneMark fresh={panel.fresh} /> : asking ? <AskMark /> : avatar}
      opens={panel ? 'tune' : undefined}
      expanded={panel ? false : expanded}
      faded={detached}
      aside={aside}
      label={panel ? `调整 · ${panel.title}` : asking ? `助手想问你 · ${thread.messages[0]!.text}` : `批注 · ${heading}${resolved ? '（已处理）' : ''}`}
      title={panel ? panel.title : detached ? '批注指向的内容已移除' : heading}
      onPointerDown={(event) => {
        if (event.button !== 0) return;
        press.current = { x: event.clientX, y: event.clientY, moved: false };
        dragged.current = false;
        try {
          event.currentTarget.setPointerCapture(event.pointerId);
        } catch {
          // no capturable pointer
        }
      }}
      onPointerMove={(event) => {
        const p = press.current;
        if (!p || !movable || !comments.canComment()) return;
        const dx = event.clientX - p.x;
        const dy = event.clientY - p.y;
        if (!p.moved && Math.hypot(dx, dy) < DRAG_THRESHOLD) return;
        p.moved = true;
        onDrag({ x: dx, y: dy });
      }}
      onPointerUp={(event) => {
        const p = press.current;
        press.current = null;
        if (!p?.moved) return;
        dragged.current = true;
        onDrag(null);
        onDrop({ x: event.clientX - p.x, y: event.clientY - p.y });
      }}
      // A drag the browser takes away (a cancelled touch, capture lost to another element) puts the pin back unmoved.
      onPointerCancel={() => dropUnmoved()}
      onLostPointerCapture={() => dropUnmoved()}
      onClick={(event) => {
        const wasDrag = dragged.current;
        dragged.current = false;
        // Only the click that ends a drag is the drag's: Enter or Space on the pin (no pointer, `detail` 0) opens it.
        if (wasDrag && event.detail !== 0) return;
        const state = comments.store.getState();
        // 开着的气泡先收（图钉带 `data-ca-keep`，外框不替它收）：和气泡里那张小卡片一样。
        if (panel) return state.setActive(null), panel.open();
        state.setActive(state.active === thread.id && !fromSpare ? null : thread.id);
      }}
    />
  );
}

/* -------------------------------------------------------------------------- */
/* A thread's card                                                             */
/* -------------------------------------------------------------------------- */


function useFollowReplies(region: RefObject<HTMLDivElement | null>, thread: CommentThread) {
  const follow = useRef<{ after: string | undefined; at: number } | null>(null);
  useLayoutEffect(() => {
    const f = follow.current;
    const el = region.current;
    if (!f || !el) return;
    el.scrollTop = el.scrollHeight;
    const newest = thread.messages.at(-1);
    if (newest && newest.id !== f.after && newest.author.kind === 'agent') {
      const item = [...el.querySelectorAll('[data-cds-part="comment"]')].at(-1);
      const over = item ? el.getBoundingClientRect().top - item.getBoundingClientRect().top : 0;
      if (over > 0) {
        el.scrollTop -= over;
        follow.current = null;
        return;
      }
    }
    f.at = el.scrollTop;
  });
  const stop = (): void => {
    follow.current = null;
  };
  return {
    start: () => {
      follow.current = { after: thread.messages.at(-1)?.id, at: 0 };
    },
    regionProps: {
      onPointerDownCapture: stop,
      onWheelCapture: (event: WheelEvent<HTMLElement>) => {
        if (event.deltaY < 0) stop();
      },
      onScroll: (event: UIEvent<HTMLElement>) => {
        const el = event.currentTarget;
        const f = follow.current;
        if (f && Math.abs(el.scrollTop - f.at) > 2 && el.scrollHeight - el.scrollTop - el.clientHeight > 2) stop();
      },
    },
  };
}

export interface ThreadCardProps<A> {
  comments: CommentsController<A>;
  agent: AgentBadge;
  thread: CommentThread;
  /** How its anchor resolves (default: asked of the controller); a note under the first comment says what changed. */
  state?: AnchorState;
  /** The comments scroll past this height; the reply box stays under them. */
  maxHeight?: number;
  /** The close button (default: closes the card). */
  onClose?(): void;
  /** Coda Artifacts: a line of the places it is about was pressed: the card goes along to that one. */
  onPlace?(id: string): void;
}

export function ThreadCard<A>(props: ThreadCardProps<A>): ReactNode {
  return (
    <InLayer>
      <ThreadCardBody {...props} />
    </InLayer>
  );
}

/** What a card's first line says: what it is about, and what can be done with the whole thread. */
function ThreadHead({ id, where, wrap, children }: { id: string; where: string; wrap?: boolean; children: ReactNode }): ReactNode {
  return (
    <div className="cds-talk-head" data-cds-part="thread-head">
      <span id={id} className="cds-talk-where" data-wrap={wrap || undefined}>
        {where}
      </span>
      {children}
    </div>
  );
}

const CloseButton = ({ onClick }: { onClick(): void }): ReactNode => <Button variant="ghost" iconOnly aria-label="关闭" data-cds-part="close" icon={<Icon name="X" size="sm" />} onClick={onClick} />;

/**
 * Coda Artifacts: where the thread stands, read out when it changes (a hand-over from the open card has no toast). A
 * status that arrives with its words in it is not read: it comes in empty and gets them a frame later.
 */
function StatusWords({ text }: { text: string }): ReactNode {
  const [there, setThere] = useState(false);
  useEffect(() => {
    const frame = requestAnimationFrame(() => setThere(true));
    return () => cancelAnimationFrame(frame);
  }, []);
  return <span role="status">{there ? text : '\u00a0'}</span>;
}

function ThreadCardBody<A>({ comments, agent, thread, state, maxHeight, onClose, onPlace }: ThreadCardProps<A>): ReactNode {
  const [confirming, setConfirming] = useState(false);
  const field = useRef<HTMLTextAreaElement>(null);
  // Words and what is on its way live in the store: they outlast the card.
  const opened = comments.store((s) => (s.editing?.thread === thread.id ? s.editing.message : null));
  const edits = comments.store((s) => s.edits);
  const writing = comments.store((s) => s.writing);
  const deleting = writing.includes(`delete:${thread.id}`);
  const replying = writing.includes(`reply:${thread.id}`);
  const change = comments.store((s) => s.statusChange);
  const delivery = comments.store((s) => s.delivery[thread.id]);
  const handoutReady = comments.store((s) => s.handoutReady);
  const recipients = comments.store((s) => s.recipients);
  const panelCards = comments.store((s) => s.panels);
  const places = comments.placesOf(thread);
  const nameId = useId();
  const region = useRef<HTMLDivElement>(null);
  const follow = useFollowReplies(region, thread);
  const reply = comments.store((s) => s.replies[thread.id]) ?? '';
  const sendable = comments.canSendToAgent() && agent.available;
  const commenting = comments.canComment();
  const mentions = useMentionsSpec(comments, agent, sendable);
  const editMentions = useMentionsSpec(comments, agent, sendable, thread.messages.find((m) => m.id === opened)?.to);
  const close = onClose ?? (() => comments.store.getState().setActive(null));
  const resolved = thread.status === 'resolved';
  const note = comments.stateNote(state ?? comments.stateOf(comments.anchorOf(thread)));
  const saidLine = comments.adapter.useSaidNote?.(thread) ?? null;
  const notes = comments.adapter.useNotes?.(thread) ?? [];
  const titles = comments.adapter.useTitles?.();
  const line = threadLine(thread, {
    handing: writing.includes(`send:${thread.id}`),
    unsent: unsentThreads([thread], handoutReady, comments.canSendThread).length > 0,
    delivery,
    sendable,
    queued: queuedNote(agent),
    drafted: draftedText(agent.name).label,
  });
  /** The line goes under the last thing a person said. */
  const lined = line ? thread.messages.findLast((m) => m.author.kind === 'person')?.id : undefined;
  const extraItems = comments.adapter.useThreadItems?.(thread) ?? [];
  /** 「想问你」的现成答法：人接过话就不能再点，点的那一个看得出来。 */
  const choices = thread.mark?.choices;
  const answer = choices ? thread.messages.find((m) => m.author.kind === 'person') : undefined;
  /** 处理掉的不收现成答法，要答先重新打开。 */
  const handled = thread.status !== 'open';
  const openPanel = comments.adapter.openPanel;
  const cards = openPanel ? panelCards.filter((panel) => panel.thread === thread.id) : [];

  /** The edit box in place of a message's words, while it is open or holds changed ones. */
  const editor = (message: CommentMessage): ReactNode => {
    const changed = edits[message.id];
    if (opened !== message.id && changed === undefined) return undefined;
    const done = (): void => {
      comments.store.getState().writeEdit(thread.id, message.id, null);
      comments.store.getState().setEditing(null);
    };
    return (
      <EditField
        key={message.id}
        value={changed?.text ?? message.text}
        savedValue={message.text}
        onChange={(text) => comments.store.getState().writeEdit(thread.id, message.id, text === message.text ? null : text)}
        // Only the box that was asked for takes the focus: one that came back with the card does not.
        focus={opened === message.id}
        busy={writing.includes(`edit:${message.id}`)}
        mentions={editMentions}
        onCancel={done}
        onSave={(text, { send, to }) => {
          // A message that went to the agent keeps saying so.
          const named = message.to?.includes(AGENT_KEY) && !to.includes(AGENT_KEY) ? [AGENT_KEY, ...to] : to;
          void comments.edit(thread.id, message.id, text, { send: sendable && send, to: named });
        }}
      />
    );
  };

  const offered = choices ? (
    <div className="cds-talk-choices" role="group" aria-label="现成的答法">
      {choices.map((choice) => (
        <button
          key={choice}
          type="button"
          className="cds-talk-choice"
          data-comment-choice=""
          aria-pressed={answer?.text === choice}
          disabled={!commenting || handled || answer !== undefined || replying}
          onClick={() => {
            follow.start();
            void comments.reply(thread.id, choice, { send: sendable, choice: true });
          }}
        >
          {choice}
        </button>
      ))}
      {answer === undefined && !handled && commenting && sendable ? <span className="cds-talk-choices-note">{`点一个或打字就交给提问的会话${agent.wakesIdle === false ? `，${LEFT}` : ''}。`}</span> : null}
    </div>
  ) : null;

  const row = (message: CommentMessage, first: boolean): ReactNode => {
    const editing = editor(message);
    const byAgent = message.author.kind === 'agent';
    return (
      <Fragment key={message.id}>
        <div data-cds-part="comment" data-by-agent={byAgent || undefined} className="cds-talk-message">
          <span className="cds-talk-who">{authorName(message, agent)}</span>
          <div className="min-w-0">
            {editing ?? <div className="cds-talk-text">{messageText(message, agent, comments.adapter.openLink)}</div>}
            <div className="cds-talk-meta">
              <span data-cds-part="timestamp">{commentTime(message.at)}</span>
              {first && note ? <span data-cds-part="footnote">{note}</span> : null}
              {!editing && comments.canEdit(message) ? (
                <button type="button" className="cds-talk-link" data-comment-edit="" onClick={() => comments.store.getState().setEditing({ thread: thread.id, message: message.id })}>
                  编辑
                </button>
              ) : null}
            </div>
            {line && lined === message.id ? (
              <div className="cds-talk-meta" data-comment-status="">
                <StatusWords text={line.text} />
                {line.action ? (
                  <button type="button" className="cds-talk-link" data-comment-send="" onClick={() => void comments.sendToAgent(thread.id)}>
                    {line.action === 'retry' ? '再试一次' : `发给${agent.name}`}
                  </button>
                ) : null}
              </div>
            ) : null}
          </div>
        </div>
      </Fragment>
    );
  };

  if (thread.messages.length === 0) return null;
  return (
    <CommentCard
      active
      labelledBy={nameId}
      maxHeight={maxHeight}
      scrollRef={region}
      scrollProps={follow.regionProps}
      className="min-h-0 flex-1"
      head={
        <>
        <ThreadHead id={nameId} where={places.length > 1 ? `说的是 ${places.length} 处` : titles?.(thread) ?? thread.label} wrap={comments.adapter.wrapsTitle?.(thread)}>
          {commenting ? (
            <Button variant="ghost" data-size="sm" data-comment-resolve="" disabled={change !== null} onClick={() => void comments.resolve(thread.id, !resolved)}>
              {resolved ? '重新打开' : '已处理'}
            </Button>
          ) : null}
          {comments.canRemove() ? <Button variant="ghost" iconOnly aria-label="删除整条批注" icon={<Icon name="Trash" size="sm" />} onClick={() => setConfirming(true)} /> : null}
          <CloseButton onClick={close} />
        </ThreadHead>
        {places.length > 1 ? <div className="cds-places-card"><PlaceLines comments={comments} places={places} {...(onPlace ? { go: onPlace } : {})} /></div> : null}
        {saidLine ? (
          <div className="cds-talk-said" data-comment-said="" title={saidLine.before + saidLine.said + saidLine.after}>
            <span>{saidLine.before}</span>
            <span className="cds-talk-said-words">{saidLine.said}</span>
            <span>{saidLine.after}</span>
          </div>
        ) : null}
        {notes.map((one) => <div key={one} className="cds-talk-said" data-comment-note="">{one}</div>)}
        </>
      }
      reply={
        commenting && (
          <ReplyField>
            <CdsComposer
              textareaRef={field}
              label="回复"
              placeholder={resolved ? '回复并重新打开…' : '说一句'}
              value={reply}
              onChange={(text) => comments.store.getState().setReply(thread.id, text)}
              agent={sendable ? { name: agent.name, line: thread.mark ? (choices ? '回给提问的会话' : '回给说这句话的会话') : sendingTo(recipients) } : undefined}
              only={thread.mark !== undefined}
              mentions={mentions}
              busy={replying}
              onSubmit={(text, { send, to }) => {
                follow.start();
                void comments.reply(thread.id, text, { send: sendable && (send || thread.mark !== undefined), to });
              }}
              onCancel={close}
            />
          </ReplyField>
        )
      }
    >
      <div className="cds-talk-messages">
        {thread.messages.map((message, n) => (n === 0 && offered ? <Fragment key={message.id}>{row(message, true)}{offered}</Fragment> : row(message, n === 0)))}
        {resolved ? (
          <span className="cds-talk-meta" data-cds-part="resolved-mark">
            这条批注已处理。
          </span>
        ) : null}
        {cards.map((panel) => (
          <button
            key={panel.id}
            type="button"
            className="cds-talk-panel"
            data-comment-panel={panel.id}
            data-opens="block:tune"
            onClick={() => {
              comments.store.getState().setActive(null);
              openPanel!(panel.id);
            }}
          >
            <Icon name="Sliders" size="sm" />
            <span className="min-w-0 flex-1 truncate">{panel.title}</span>
            {panel.adopted ? <span className="shrink-0 text-muted">已采纳</span> : null}
          </button>
        ))}
        {extraItems.map((item) => (
          <button key={item.label} type="button" className="cds-talk-link cds-talk-item" data-comment-item="" onClick={item.onSelect}>
            {item.label}
          </button>
        ))}
        {confirming ? <DeleteConfirm busy={deleting} onCancel={() => setConfirming(false)} onDelete={() => void comments.remove(thread.id)} /> : null}
      </div>
    </CommentCard>
  );
}

/** In place of the card of a thread deleted somewhere else: says so, and keeps what was half written there. */
export function GoneCard<A>({ comments, thread, maxHeight }: { comments: CommentsController<A>; thread: CommentThread; maxHeight?: number }): ReactNode {
  return (
    <InLayer>
      <GoneCardBody comments={comments} thread={thread} maxHeight={maxHeight} />
    </InLayer>
  );
}

function GoneCardBody<A>({ comments, thread, maxHeight }: { comments: CommentsController<A>; thread: CommentThread; maxHeight?: number }): ReactNode {
  const reply = comments.store((s) => s.replies[thread.id]);
  const edits = comments.store((s) => s.edits);
  const [copied, setCopied] = useState(false);
  const nameId = useId();
  const words = [reply, ...Object.values(edits).flatMap((edit) => (edit.thread === thread.id ? edit.text : []))].filter(Boolean).join('\n');
  return (
    <CommentCard
      active
      labelledBy={nameId}
      maxHeight={maxHeight}
      className="min-h-0 flex-1"
      head={
        <ThreadHead id={nameId} where={thread.label} wrap={comments.adapter.wrapsTitle?.(thread)}>
          <CloseButton onClick={() => comments.store.getState().dismissGone()} />
        </ThreadHead>
      }
    >
      <div className="cds-talk-messages" data-comment-gone="">
        <span>这条批注在别处删掉了。</span>
        {words ? (
          <>
            <span className="cds-talk-meta">你写到一半的话：</span>
            <div className="cds-talk-text select-text">{words}</div>
            <button type="button" className="cds-talk-link cds-talk-item" onClick={() => void writeClipboardText(words).then(() => setCopied(true), () => {})}>
              {copied ? '已复制' : '复制'}
            </button>
          </>
        ) : null}
      </div>
    </CommentCard>
  );
}

/* -------------------------------------------------------------------------- */
/* The new comment's composer                                                  */
/* -------------------------------------------------------------------------- */

export interface CommentComposerProps<A> {
  comments: CommentsController<A>;
  agent: AgentBadge;
  /** What the new thread is on. */
  anchor: A;
  /** Coda Artifacts: the other places it is on, for a box whose comment is not open (an open one has its own). */
  others?: readonly A[];
  /** Escape (default: closes the composer; the words stay). */
  onCancel?(): void;
  placeholder?: string;
  /** Coda Artifacts: 点了说着的哪一行。 */
  onPlace?(id: string): void;
  /** Coda Artifacts: 卡片头上再多的一行，在「说的是什么」上面（三维：停着动画时说的话带着的那一刻）。 */
  over?: ReactNode;
  /**
   * The box that is always there on top of the list: no line saying what it is on, its buttons show once it is in
   * use, it takes the focus only when asked for, and a saved comment does not open its card.
   */
  standing?: boolean;
  /**
   * Coda Artifacts: the box is part of a larger card, which says itself what the words are on and sends them. `rests`: it
   * takes no focus of its own; `blocked`: nothing to send; `handing`: on their way to the agent, said where whom they go to
   * stood; `overlay`: drawn over the words.
   */
  card?: { field: RefObject<HTMLTextAreaElement | null>; rests: boolean; blocked: boolean; handing: boolean; overlay: ReactNode; submit(text: string, how: { send: boolean; to: string[] }): void };
}

export function CommentComposer<A>(props: CommentComposerProps<A>): ReactNode {
  return (
    <InLayer>
      <ComposerBody {...props} />
    </InLayer>
  );
}

/** Coda Artifacts: where the caret was in a box that is away while places are picked for it, by draft. */
const carets = new Map<string, [number, number]>();

function ComposerBody<A>({ comments, agent, anchor, others, onCancel, placeholder = '说一句', standing = false, card, onPlace, over }: CommentComposerProps<A>): ReactNode {
  // Coda Artifacts: what is open is this box's, whatever places it is about by now; other boxes go by their place.
  const open = comments.store((s) => (s.draft === anchor ? s.open : null));
  const text = comments.store((s) => (s.draft === anchor && s.open ? s.open.text : s.drafts[comments.wordsIndex(s, anchor, others)]?.text ?? ''));
  const busy = comments.store((s) => s.writing.includes('new'));
  const recipients = comments.store((s) => s.recipients);
  const asked = comments.store((s) => s.draft !== null && comments.isWholeAnchor(s.draft));
  const own = useRef<HTMLTextAreaElement>(null);
  const field = card?.field ?? own;
  const rests = standing || card?.rests;
  const sendable = comments.canSendToAgent() && agent.available;
  const mentions = useMentionsSpec(comments, agent, sendable);
  // Where it may be about several places, taking one away is still the same box: the caret stays.
  const spot = comments.picks && open ? open.id : comments.adapter.serialize(anchor);
  // Coda Artifacts: 这一句回的是画面上助手的话：那句话写在上面，只能交给说它的会话。
  const mark = comments.store((s) => comments.markOf(s, anchor));
  useLayoutEffect(() => {
    if (!rests) return holdComposer(field.current);
  }, [rests]);
  useEffect(() => {
    const box = field.current;
    if (!box || card?.rests || (standing && !asked)) return;
    box.focus({ preventScroll: true });
    // 上次写到一半的接着写：光标在最后，不在最前面。去再指一处回来的，光标还在原处。
    const [from, to] = carets.get(spot) ?? [box.value.length, box.value.length];
    carets.delete(spot);
    box.setSelectionRange(from, to);
  }, [spot, mark?.say, standing, asked]);
  useLayoutEffect(() => {
    const box = field.current;
    return () => {
      if (box && comments.picks?.fromCard()) carets.set(spot, [box.selectionStart, box.selectionEnd]);
    };
  }, [spot]);
  const cancel = (): void => (onCancel ? onCancel() : comments.store.getState().setDraft(null));
  const about = mark?.say ? `「${mark.say}」` : standing || card || comments.isWholeAnchor(anchor) ? undefined : comments.picks && open ? <PlacesHead comments={comments} draft={open} {...(onPlace ? { go: onPlace } : {})} /> : comments.labelOf(anchor);
  return (
    <CdsComposer
      textareaRef={field}
      context={over ? <>{over}{about ? <div className={typeof about === 'string' ? 'truncate' : undefined}>{about}</div> : null}</> : about}
      only={mark !== null || card?.handing === true}
      placeholder={placeholder}
      label={placeholder === '说一句' ? '批注' : placeholder}
      quiet={standing}
      value={text}
      onChange={(next) => (open ? comments.store.getState().writeWords(open.id, next) : comments.store.getState().writeDraft(anchor, next, others))}
      // The standing box says whom it goes to in the list's own radio row.
      agent={sendable ? { name: agent.name, ...(mark ? { line: '回给说这句话的会话' } : standing ? {} : { line: card?.handing ? HANDING : sendingTo(recipients), live: card !== undefined }) } : undefined}
      mentions={mentions}
      busy={busy}
      blocked={card?.blocked}
      still={card?.rests}
      overlay={card?.overlay}
      onSubmit={(body, how) => {
        if (busy) return;
        if (card) return card.submit(body, { ...how, send: sendable && how.send });
        void comments.create(anchor, body, { send: sendable && (how.send || mark !== null), to: how.to, ...(open ? { draft: open.id } : {}), ...(standing ? { open: false } : {}) });
      }}
      onCancel={cancel}
    />
  );
}

/* -------------------------------------------------------------------------- */
/* The comments button                                                         */
/* -------------------------------------------------------------------------- */

export interface CommentsButtonProps<A> {
  comments: CommentsController<A>;
  /** The comment-mode key its tooltip names (default C). */
  shortcut?: string;
  /** The tooltips' side (default: below, for a bar at the top). */
  side?: 'top' | 'bottom';
}

export function CommentsButton<A>({ comments, shortcut = 'C', side = 'bottom' }: CommentsButtonProps<A>): ReactNode {
  const available = comments.store((s) => s.available);
  if (!available) return null;
  return (
    <CommentsLayer inline mark="data-comments-button">
      <ButtonBody comments={comments} shortcut={shortcut} side={side} />
    </CommentsLayer>
  );
}

function ButtonBody<A>({ comments, shortcut, side }: Required<CommentsButtonProps<A>>): ReactNode {
  const [menuOpen, setMenuOpen] = useLayerMenu();
  const count = comments.store((s) => openMessageCount(s.threads));
  const on = comments.store((s) => s.on);
  const panelOpen = comments.store((s) => s.listOpen);
  const waiting = !on && count > 0;
  const tip = on ? '结束批注' : count > 0 ? `${count} 条待处理批注` : '批注';
  const setPanel = (open: boolean): void => {
    setMenuOpen(false);
    comments.store.getState().setListOpen(open);
  };
  const item: MenuItemSpec = panelOpen ? { label: '隐藏批注', onSelect: () => setPanel(false) } : { label: '显示全部批注', trailing: count, onSelect: () => setPanel(true) };
  return (
    <span className="flex shrink-0 items-center">
      {comments.canComment() ? (
        <Tooltip content={tip} shortcut={shortcut} side={side}>
          <Button
            variant="ghost"
            iconOnly
            tooltip={false}
            aria-label="批注"
            aria-pressed={on}
            icon={
              <span className="relative inline-flex">
                <Icon name={on ? 'CommentFilled' : 'Comment'} size="sm" />
                {waiting ? (
                  <span aria-hidden className="absolute rounded-full bg-fill-accent" style={{ top: -1, right: -2, width: 6, height: 6, boxShadow: '0 0 0 1.5px var(--cds-page-bg)' }} />
                ) : null}
              </span>
            }
            onClick={() => comments.store.getState().setOn(!on)}
          />
        </Tooltip>
      ) : null}
      <Menu.Root open={menuOpen} onOpenChange={setMenuOpen} modal={false}>
        <Tooltip content="批注选项" disabled={menuOpen} side={side}>
          <Menu.Trigger
            render={
              <Button variant="ghost" aria-label="批注选项" style={{ paddingInline: 2 }}>
                <Icon name="CaretDown" size="xs" />
              </Button>
            }
          />
        </Tooltip>
        <MenuPopup align="end">
          <MenuItems items={[item]} />
        </MenuPopup>
      </Menu.Root>
    </span>
  );
}
