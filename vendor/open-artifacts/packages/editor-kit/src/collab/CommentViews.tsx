// 已修改（Coda Artifacts）：@ 名单第一次打开时只问宿主看板者是谁（followPeople 改名 learnViewer，多人协作已裁掉）。适配窄屏批注布局，批注卡片的「⋯」菜单里加编辑器自己的项（适配器的 useThreadItems）；某句话下面可以放编辑器自己的面板（适配器的 useThreadPanels），窄屏上这时回复框收成一个按钮；看面板的效果时标记和选中框都先让开（aside）。统一中文提示。有面板的批注图钉换成滑杆形、按它开面板（适配器的 usePinPanel）。见 vendor/open-artifacts/CHANGES.md。














import { Fragment, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type MouseEvent as ReactMouseEvent, type PointerEvent as ReactPointerEvent, type ReactNode, type RefObject, type UIEvent, type WheelEvent } from 'react';
import { isComposingKey } from '@openartifactsai/ui';
import type { CommentMessage, CommentThread } from '@openartifactsai/runtime';
import { Avatar, Button, cn, Icon, Menu, MenuItems, MenuPopup, Tooltip, type MenuItemSpec } from './cds/cds.tsx';
import { Actions, Comment, CommentCard, DeleteConfirm, EditField, MoreMenu, Replies, ReplyField, ResolveAction, headRoom, useLayerMenu, type WorkingState } from './cds/comment-card.tsx';
import { CommentComposer as CdsComposer } from './cds/comment-composer.tsx';
import { type MentionsSpec } from './mentions/mention-list.tsx';
import { EdgePiles, edgePiles, stackPins } from './cds/edge-piles.tsx';
import { CommentsLayer, InLayer } from './cds/layer.tsx';
import { commentMarkdown } from './cds/markdown.tsx';
import { commentTime } from './cds/time.ts';
import { openMessageCount, queuedNote, WAIT_FOR_STATUS_CHANGE, type CommentsController } from './comments.ts';
import { PanelAnswer } from './TunePanel.tsx';
import { flushSync } from 'react-dom';
import { CARD_WIDTH, commentListRoom, panelCardSize, panelDocked, placePanelCard, type Rect } from './comment-layout.ts';
import { draftedText } from '../agent.ts';
import { AGENT_KEY, leadsWithAgent, mentionName, sentMentionNames } from './mentions.ts';
import { screenBox, toScreenPoint, toWorldPoint, type AnchorState, type Box, type Camera, type PinPlace, type Point } from './pins.ts';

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
      if (event.key !== 'Escape') return;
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
  /** Above the point. */
  flip: boolean;
}


export function pinBox(point: Point, viewport: Size): PinBox {
  const below = viewport.height - (point.y + PIN_GAP);
  const above = point.y - PIN_GAP;
  const flip = below < 320 && above > below && (above >= 240 || (below < 240 && above >= 48));
  const left = Math.min(Math.max(point.x, 0), Math.max(0, viewport.width - (PIN + EDGE)));
  return { left, top: flip ? point.y - (PIN + PIN_GAP) : point.y + PIN_GAP, flip };
}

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
  /** The surface it is kept inside (px, from the layer's top-left corner). `docked`: see comment-layout.ts. */
  viewport: Size & { docked?: boolean };
  /** Its width (px; default 330). */
  width?: number;
  /**
   * Coda Artifacts: the card holds a panel that changes what is under it. The card then takes more room, keeps off `area`
   * (`null`: not known; `'pending'`: about to be, the card waits unseen) and stays where it opened while things move.
   */
  panel?: { area: Rect | null | 'pending'; /** Kept clear above it (px). */ top?: number; onPlaced?(card: Rect): void };
  onEscape(): void;
  /** A function gets the height the card may take, and the popover keeps to it. */
  children: ReactNode | ((maxHeight: number) => ReactNode);
}


export function CommentPopover({ pin, corner, viewport, width: wanted = CARD_WIDTH, panel, onEscape, children }: CommentPopoverProps): ReactNode {
  const ref = useRef<HTMLDivElement>(null);
  const [height, setHeight] = useState(0);
  /** Where a card with a panel was put, for this size of the surface. */
  const [held, setHeld] = useState<{ left: number; top: number; size: string } | null>(null);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    setHeight(el.offsetHeight);
    const observer = new ResizeObserver(() => setHeight(el.offsetHeight));
    observer.observe(el);
    return () => observer.disconnect();
  }, []);
  const surface = { ...viewport, ...(panel?.top !== undefined ? { top: panel.top } : {}) };
  const roomy = panel ? panelCardSize(surface) : null;
  const width = roomy?.width ?? Math.max(0, Math.min(wanted, viewport.width - 2 * EDGE));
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
  const size = `${viewport.width}x${viewport.height}${panelDocked(surface) ? 'd' : ''}`;
  const spot = panel && roomy && height > 0 ? (held?.size === size ? held : panel.area === 'pending' ? null : placePanelCard({ width, height }, surface, { left, top }, panel.area)) : null;
  if (roomy) {
    maxHeight = roomy.maxHeight;
    // Growing (a line of words), a card at the bottom grows upward; it never leaves the surface.
    if (spot) ({ left, top } = placePanelCard({ width, height }, surface, spot, null));
  }
  useLayoutEffect(() => {
    if (!spot || held?.size === size) return;
    setHeld({ left: spot.left, top: spot.top, size });
    if (!held) panel?.onPlaced?.({ left, top, right: left + width, bottom: top + height });
  });
  // Unmeasured, it is see-through rather than hidden: a hidden textarea can't take focus.
  const style: CSSProperties & { '--comment-card-room'?: string } = {
    position: 'absolute',
    left,
    top,
    width,
    pointerEvents: 'auto',
    ...(maxHeight === undefined ? {} : { maxHeight, '--comment-card-room': `${maxHeight}px`, display: 'flex', flexDirection: 'column' }),
    ...(height && (!panel || spot) ? {} : { opacity: 0, pointerEvents: 'none' }),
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
}): ReactNode {
  const { pinId, ...events } = handlers;
  const style: CSSProperties = {
    ...(screenTransform
      ? { left: 0, top: 0, transform: `translate3d(${pin.left}px, ${pin.top}px, 0)` }
      : { left: pin.left, top: pin.top }),
    width: PIN,
    height: PIN,
    pointerEvents: draft ? 'none' : 'auto',
    touchAction: 'none',
    ...(pin.flip ? { borderRadius: '9999px 9999px 9999px 0' } : {}),
    ...(faded ? { opacity: 0.7 } : {}),
    // Hidden rather than taken away: it comes back where it was, and nothing about it is lost meanwhile.
    ...(aside ? { opacity: 0, visibility: 'hidden' } : {}),
    transition: 'opacity 160ms, visibility 160ms',
  };
  return (
    <button
      type="button"
      data-comment-pin={pinId}
      data-opens={opens}
      data-comment-parked={parked ? '' : undefined}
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
      option.kind === 'agent' ? <Avatar name={option.label} variant="agent" className="size-[14px]" /> : <Avatar name={option.label} className="size-[14px] text-[7px]" />,
    ...(picked ? { picked: picked.filter((key) => key !== AGENT_KEY).map((key) => ({ key, name: mentionName(key) })) } : {}),
  };
}

/**
 * A message's text, with the `@names` it was sent to drawn as mentions; one a person sent to the agent without naming it
 * leads with an `@agent` tag.
 */
function messageText(message: CommentMessage, agent: AgentBadge, flat = false): ReactNode {
  const text = commentMarkdown(message.text, { flat, mentions: sentMentionNames(message.to, agent.name) });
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
  place(anchor: A): PinPlace | null;
  /** The world box an open thread highlights, optionally rotated about its center. */
  highlight?(anchor: A): (Box & { rotate?: number }) | null;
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
}

const screenRect = (camera: Camera, box: Box): Rect => {
  const { left, top, width, height } = screenBox(camera, box);
  return { left, top, right: left + width, bottom: top + height };
};

interface Anchored<A> {
  key: string;
  thread: CommentThread | null;
  anchor: A;
  state: AnchorState;
  world: Point;
}






export function CommentPins<A>({ comments, camera, viewport, place, highlight, anchorAt, movable, onMove, agent, revision, screenTransform = false, piles = true, insets, aside = false }: CommentPinsProps<A>): ReactNode {
  const canMove = movable !== false && Boolean(anchorAt || onMove);
  const movableThread = (thread: CommentThread): boolean => canMove && (typeof movable !== 'function' || movable(thread));
  const available = comments.store((s) => s.available);
  const threads = comments.store((s) => s.threads);
  const active = comments.store((s) => s.active);
  const draft = comments.store((s) => s.draft);
  const parked = comments.store((s) => s.parked);
  const on = comments.store((s) => s.on);
  const showResolved = comments.store((s) => s.showResolved);
  const listOpen = comments.store((s) => s.listOpen);
  const panelArea = comments.adapter.usePanelArea?.(active);
  // A dragged pin's offset from its place.
  const [drag, setDrag] = useState<{ id: string; x: number; y: number } | null>(null);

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
      const at = place(anchor);
      if (at) out.push({ key: thread.id, thread, anchor, state: at.state, world: at.world });
    }
    if (draft !== null && !comments.isWholeAnchor(draft)) {
      const at = place(draft);
      if (at) out.push({ key: 'draft', thread: null, anchor: draft, state: at.state, world: at.world });
    }
    if (parked !== null) {
      const at = place(parked.anchor);
      if (at) out.push({ key: 'parked', thread: null, anchor: parked.anchor, state: at.state, world: at.world });
    }
    return out;
  }, [available, threads, active, draft, parked, showResolved, place, revision, comments, placementCamera]);

  const focusKey = draft !== null ? 'draft' : active;
  const focusedAnchor = anchored.find((p) => p.key === focusKey)?.anchor;
  const cachedHighlight = useMemo(() => screenTransform && focusedAnchor !== undefined ? highlight?.(focusedAnchor) : null, [screenTransform, focusedAnchor, highlight, place, revision]);

  if (!available) return null;
  if (!on && !active && draft === null && anchored.length === 0) return null;

  const placed = anchored.map((p) => ({ ...p, screen: toScreenPoint(camera, p.world) }));
  const focus = placed.find((p) => p.key === focusKey);
  const waiting = placed.find((p) => p.key === 'parked');
  const lit = screenTransform ? cachedHighlight : focus && highlight ? highlight(focus.anchor) : null;
  const pinned = placed.filter((p) => p.thread);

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
  const shown = pinned.filter((p) => !pileSet?.piled.has(p.key)).map((p) => ({ ...p, box: pinBox(p.screen, viewport) }));
  const stacked = stackPins(
    shown.map((p) => ({ id: p.key, x: p.box.left, y: p.box.top, w: PIN })),
    viewport.width,
    PIN,
  );
  const select = (id: string | null): void => comments.store.getState().setActive(id);
  const open = focus?.thread ? focus : undefined;

  return (
    <>
      {lit ? (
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
          if (state.draft !== null || state.active) {
            state.setDraft(null);
            state.setActive(null);
            return true;
          }
          return false;
        }}
      >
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
              detached={p.state === 'detached'}
              aside={aside}
              onDrag={(delta) => setDrag(delta ? { id: thread.id, ...delta } : null)}
              movable={movableThread(thread)}
              screenTransform={screenTransform}
              onDrop={(delta) => {
                const screen = { x: p.screen.x + delta.x, y: p.screen.y + delta.y };
                if (onMove) onMove(thread.id, screen);
                else if (anchorAt) void comments.move(thread.id, anchorAt(toWorldPoint(camera, screen)));
              }}
            />
          );
        })}
        {pileSet && !aside ? (
          <div style={{ display: 'contents', pointerEvents: 'auto' }}>
            <EdgePiles
              piles={pileSet}
              onOpen={(id) => {
                const thread = threads.find((t) => t.id === id);
                if (thread) comments.show(thread);
              }}
            />
          </div>
        ) : null}
        {open ? (
          <CommentPopover
            key={open.key}
            pin={pinBox(open.screen, viewport)}
            viewport={cardViewport}
            panel={panelArea === undefined ? undefined : { area: panelArea === null || panelArea === 'pending' ? panelArea : screenRect(camera, panelArea), top: insets?.top, onPlaced: (card) => comments.adapter.onPanelPlaced?.(open.key, card) }}
            onEscape={() => select(null)}
          >
            {(maxHeight) => <ThreadCard comments={comments} agent={agent} thread={open.thread!} state={open.state} maxHeight={maxHeight} foldReply={panelArea !== undefined && panelDocked(cardViewport)} />}
          </CommentPopover>
        ) : null}
        {waiting && parked ? (
          <PinButton
            pin={pinBox(waiting.screen, viewport)}
            parked
            aside={aside}
            screenTransform={screenTransform}
            label="批注草稿"
            avatar={<Avatar name={comments.viewerName()} size="sm" />}
            onClick={() => comments.store.getState().setDraft(parked.anchor)}
          />
        ) : null}
        {focus && !focus.thread && draft !== null ? (
          <>
            <PinButton pin={pinBox(focus.screen, viewport)} draft screenTransform={screenTransform} label="新批注" avatar={<Avatar name={comments.viewerName()} size="sm" />} />
            <CommentPopover pin={pinBox(focus.screen, viewport)} viewport={cardViewport} onEscape={() => comments.store.getState().setDraft(null)}>
              {() => <CommentComposer comments={comments} agent={agent} anchor={draft} />}
            </CommentPopover>
          </>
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
      avatar={panel ? <TuneMark fresh={panel.fresh} /> : avatar}
      opens={panel ? 'tune' : undefined}
      expanded={panel ? false : expanded}
      faded={detached}
      aside={aside}
      label={panel ? `调整 · ${panel.title}` : `批注 · ${thread.label}${resolved ? '（已处理）' : ''}`}
      title={panel ? panel.title : detached ? '批注指向的内容已移除' : thread.label}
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
        if (panel) return panel.open();
        const state = comments.store.getState();
        state.setActive(state.active === thread.id ? null : thread.id);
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
      const over = item ? el.getBoundingClientRect().top + headRoom(el) - item.getBoundingClientRect().top : 0;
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
  /** Coda Artifacts: the reply box starts as a button in the panel's own row (a small screen has better use for its height). */
  foldReply?: boolean;
  /** The close button (default: closes the card). */
  onClose?(): void;
}

export function ThreadCard<A>(props: ThreadCardProps<A>): ReactNode {
  return (
    <InLayer>
      <ThreadCardBody {...props} />
    </InLayer>
  );
}

function ThreadCardBody<A>({ comments, agent, thread, state, maxHeight, foldReply = false, onClose }: ThreadCardProps<A>): ReactNode {
  const [confirming, setConfirming] = useState(false);
  /** The folded reply box was opened. */
  const [answering, setAnswering] = useState(false);
  const field = useRef<HTMLTextAreaElement>(null);
  // What is being edited and what is on its way live in the store: the panel's composer waits for them.
  const editing = comments.store((s) => (s.editing?.thread === thread.id ? s.editing : null));
  const deleting = comments.store((s) => s.writing.includes(`delete:${thread.id}`));
  const replying = comments.store((s) => s.writing.includes(`reply:${thread.id}`));
  const saving = comments.store((s) => editing !== null && s.writing.includes(`edit:${editing.message}`));
  const setEditing = (next: { id: string; send: boolean; changed?: boolean } | null): void =>
    comments.store.getState().setEditing(next && { thread: thread.id, message: next.id, send: next.send, changed: next.changed ?? false });
  // An edit ends with its card.
  useEffect(
    () => () => {
      const state = comments.store.getState();
      if (state.editing?.thread === thread.id) state.setEditing(null);
    },
    [comments, thread.id],
  );
  const change = comments.store((s) => s.statusChange);
  const nameId = useId();
  const region = useRef<HTMLDivElement>(null);
  const follow = useFollowReplies(region, thread);
  const draft = comments.store((s) => s.replies[thread.id]) ?? { text: '', send: false };
  const sendable = comments.canSendToAgent() && agent.available;
  const commenting = comments.canComment();
  const [top, ...replies] = thread.messages;
  const mentions = useMentionsSpec(comments, agent, sendable);
  const editMentions = useMentionsSpec(comments, agent, sendable, thread.messages.find((m) => m.id === editing?.message)?.to);
  if (!top) return null;
  const close = onClose ?? (() => comments.store.getState().setActive(null));
  const note = comments.stateNote(state ?? comments.stateOf(comments.anchorOf(thread)));
  const sendLabel = `发给${agent.name}`;
  const status = thread.status === 'open' ? thread.agent?.status : undefined;
  const working: WorkingState | undefined = status === 'pending' ? 'queued' : status === 'delivered' ? 'working' : undefined;
  const setDraft = (next: { text: string; send: boolean }): void => comments.store.getState().setReply(thread.id, next);
  const editItem = (message: CommentMessage): MenuItemSpec[] =>
    comments.canEdit(message.author) ? [{ label: '编辑', icon: 'Edit', onSelect: () => setEditing({ id: message.id, send: false }) }] : [];
  const extraItems = comments.adapter.useThreadItems?.(thread) ?? [];
  const panels = comments.adapter.useThreadPanels?.(thread) ?? [];
  const folded = foldReply && commenting && panels.length > 0 && !answering && draft.text === '' && !replying;
  const answer = useMemo(() => (folded ? () => {
    // In the same press: a phone raises its keyboard only for a focus the finger asked for.
    flushSync(() => setAnswering(true));
    field.current?.focus({ preventScroll: true });
  } : null), [folded]);
  const under = (id: string | null): ReactNode =>
    panels.filter((panel) => (id === null ? !thread.messages.some((message) => message.id === panel.after) : panel.after === id)).map((panel) => <PanelAnswer.Provider key={panel.key} value={answer}>{panel.node}</PanelAnswer.Provider>);
  const topItems: MenuItemSpec[] = [
    ...editItem(top),
    ...extraItems.map((item): MenuItemSpec => ({ label: item.label, icon: 'Undo', onSelect: item.onSelect })),
    ...(comments.canRemove() ? [{ label: '删除整条批注', icon: 'Trash' as const, variant: 'danger' as const, onSelect: () => setConfirming(true) }] : []),
  ];
  /** The edit box in place of a message's text, while it is the one being edited. */
  const editor = (message: CommentMessage): ReactNode =>
    editing?.message === message.id ? (
      <EditField
        key={message.id}
        savedValue={message.text}
        busy={saving}
        mentions={editMentions}
        sendBox={sendable ? { label: sendLabel, checked: editing.send, onCheckedChange: (send) => setEditing({ id: editing.message, send, changed: editing.changed }) } : undefined}
        onChanged={(changed) => {
          const now = comments.store.getState().editing;
          if (now?.message === message.id && now.changed !== changed) comments.store.getState().setEditing({ ...now, changed });
        }}
        onCancel={() => setEditing(null)}
        onSave={(text, { send, to }) => {
          // A message that went to the agent keeps saying so.
          const named = message.to?.includes(AGENT_KEY) && !to.includes(AGENT_KEY) ? [AGENT_KEY, ...to] : to;
          void comments.edit(thread.id, message.id, text, { send: sendable && send, to: named }).then((saved) => {
            if (saved && comments.store.getState().editing?.message === message.id) setEditing(null);
          });
        }}
      />
    ) : undefined;

  return (
    <CommentCard
      expanded
      active
      onClose={close}
      labelledBy={nameId}
      maxHeight={maxHeight}
      scrollRef={region}
      scrollProps={follow.regionProps}
      className="min-h-0 flex-1"
      reply={
        commenting && !folded && (
          <ReplyField>
            <CdsComposer
              textareaRef={field}
              label="回复"
              placeholder={thread.status === 'resolved' ? '回复并重新打开…' : sendable && draft.send ? '想要修改什么？' : undefined}
              value={draft.text}
              onChange={(text) => setDraft({ ...draft, text })}
              sendBox={sendable ? { label: sendLabel, checked: draft.send, onCheckedChange: (send) => setDraft({ ...draft, send }) } : undefined}
              mentions={mentions}
              busy={replying}
              onSubmit={(text, { send, to }) => {
                follow.start();
                void comments.reply(thread.id, text, { send: sendable && send, to });
              }}
              onCancel={close}
            />
          </ReplyField>
        )
      }
    >
      <Comment
        nameId={nameId}
        authorName={authorName(top, agent)}
        agent={top.author.kind === 'agent'}
        timestamp={commentTime(top.at)}
        footnote={note ?? undefined}
        editor={editor(top)}
        confirm={
          confirming ? (
            <DeleteConfirm
              busy={deleting}
              onCancel={() => setConfirming(false)}
              onDelete={() => void comments.remove(thread.id)}
            />
          ) : undefined
        }
        actions={
          commenting || topItems.length > 0 ? (
            <Actions>
              {commenting ? (
                <ResolveAction
                  resolved={thread.status === 'resolved'}
                  disabled={change !== null}
                  onResolve={() => void comments.resolve(thread.id, true)}
                />
              ) : null}
              <MoreMenu
                items={topItems}
                disabled={change !== null && change.id !== thread.id}
                waitReason={change?.id === thread.id ? WAIT_FOR_STATUS_CHANGE : undefined}
              />
            </Actions>
          ) : undefined
        }
      >
        {messageText(top, agent)}
      </Comment>
      {under(top.id)}
      {replies.length > 0 || working ? (
        <Replies>
          {replies.map((message) => (
            <Fragment key={message.id}>
            <Comment
              authorName={authorName(message, agent)}
              agent={message.author.kind === 'agent'}
              timestamp={commentTime(message.at)}
              editor={editor(message)}
              actions={
                comments.canEdit(message.author) ? (
                  <Actions>
                    <MoreMenu items={editItem(message)} />
                  </Actions>
                ) : undefined
              }
            >
              {messageText(message, agent)}
            </Comment>
            {under(message.id)}
            </Fragment>
          ))}
          {working ? <Comment authorName={agent.name} agent working={working} footnote={working === 'queued' ? queuedNote(agent) : thread.agent?.drafted ? draftedText(agent.name).label : '处理中…'} /> : null}
        </Replies>
      ) : null}
      {under(null)}
    </CommentCard>
  );
}

/* -------------------------------------------------------------------------- */
/* The new comment's composer                                                  */
/* -------------------------------------------------------------------------- */

/** The panel composer's prompt and name. */
const WHOLE_PLACEHOLDER = '添加批注';

export interface CommentComposerProps<A> {
  comments: CommentsController<A>;
  agent: AgentBadge;
  /** What the new thread is on. */
  anchor: A;
  /** Escape and Cancel (default: drops the draft). */
  onCancel?(): void;
}


export function CommentComposer<A>(props: CommentComposerProps<A>): ReactNode {
  return (
    <InLayer>
      <ComposerBody {...props} />
    </InLayer>
  );
}

function ComposerBody<A>({ comments, agent, anchor, onCancel }: CommentComposerProps<A>): ReactNode {
  const text = comments.store((s) => s.draftText);
  const send = comments.store((s) => s.sendNew);
  const busy = comments.store((s) => s.writing.includes('new'));
  const field = useRef<HTMLTextAreaElement>(null);
  const sendable = comments.canSendToAgent() && agent.available;
  const mentions = useMentionsSpec(comments, agent, sendable);
  useEffect(() => {
    field.current?.focus({ preventScroll: true });
  }, [anchor]);
  const cancel = (): void => (onCancel ? onCancel() : comments.store.getState().setDraft(null));
  // On the whole artifact (the panel's composer): no line saying what it is on.
  const whole = comments.isWholeAnchor(anchor);
  return (
    <CdsComposer
      textareaRef={field}
      context={whole ? undefined : comments.labelOf(anchor)}
      {...(whole ? { placeholder: WHOLE_PLACEHOLDER, label: WHOLE_PLACEHOLDER } : {})}
      value={text}
      onChange={(next) => comments.store.getState().setDraftText(next)}
      sendBox={sendable ? { label: `发给${agent.name}`, checked: send, onCheckedChange: (on) => comments.store.getState().setSendNew(on) } : undefined}
      mentions={mentions}
      busy={busy}
      onSubmit={(body, how) => {
        if (busy) return;
        void comments.create(anchor, body, { send: sendable && how.send, to: how.to });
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
