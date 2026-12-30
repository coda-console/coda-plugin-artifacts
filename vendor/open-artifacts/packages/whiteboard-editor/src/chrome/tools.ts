// 已修改（Coda Artifacts）：新增文件。见 vendor/open-artifacts/CHANGES.md。
/**
 * 底边、＋、贴着选中的那一条、右键，接到界面外框上。有什么、摆在哪由 `bottom.ts`、`selection.ts`、`menus.ts` 照快照算，这里只管：
 * 什么时候重算、交出去；贴着的条在画面上的位置；浮着的东西压住多少；让位以后把正在弄的那样挪回眼前。
 */

import { onWheelZoomsChange } from '@openartifactsai/editor-kit';
import type { BarItem, Chrome, Groups, Layout, Opener, Rect, Rows, Selection } from '@openartifactsai/editor-kit/chrome';
import { touchLayout } from '@openartifactsai/editor-kit/chrome/facts';
import { selectedIn, watchWords } from '@openartifactsai/editor-kit/chrome/words';
import type { Box } from '@openartifactsai/whiteboard-core';
import { surfaceRef } from '../canvas/surface.ts';
import { anchorPlace, boardComments, useComments } from '../collab/comments.ts';
import { sayAbout } from '../collab/say.ts';
import { LINK_CHORD_EVENT } from '../elements/rich-dom.ts';
import { boardToScreen } from '../lib/camera.ts';
import { FOOT_ROOM } from '../lib/opening.ts';
import { useInteraction } from '../selection/store.ts';
import { onBlankTap } from '../services/blank-tap.ts';
import { onContextMenu } from '../services/context-menu.ts';
import { revealBox } from '../services/navigation.ts';
import { typingRoot } from '../services/text-format.ts';
import { boardVersions } from '../services/version-history.ts';
import { onLocalChange, useBoard } from '../state/board.ts';
import { useCamera } from '../state/camera.ts';
import { useHistory } from '../state/history.ts';
import { lookingBack, useLookingBack } from '../state/looking-back.ts';
import { shownMeasures, useMeasures } from '../state/measures.ts';
import { usePreferences } from '../state/preferences.ts';
import { useSelection } from '../state/selection.ts';
import { seenBoard, useShownBoard } from '../state/shown-board.ts';
import { useTheme } from '../state/theme.ts';
import { useTool } from '../state/tool.ts';
import { onAreaFramed } from '../tools/select.ts';
import { createSend, picturePicker } from './act.ts';
import { bottomTools, penTools } from './bottom.ts';
import { createDraws } from './draws.tsx';
import { chosenBounds, type Hands } from './facts.ts';
import { connectHints } from './hints.ts';
import { boardMenu, itemMenu } from './menus.ts';
import { onPanelsChanged } from './panel-of.ts';
import { readFacts } from './read.ts';
import { selectionTools } from './selection.ts';
import { oldVersionTools } from './versions.ts';

/** 顶上至少留多少（原来的默认值），外框更高时才加。 */
const TOP = 56;

/** 交出去的一条长什么样：函数不算，它们办的时候都现看。 */
const faceOf = (value: unknown): string => JSON.stringify(value, (key, one: unknown) => (typeof one === 'function' ? key : one));

/** 一层里有什么，打开、重画的时候照那一刻的白板算，不照交这一条时的。 */
function live(groups: Groups, again: () => Groups | undefined, close: () => void): Groups {
  const rows = (id: string) => () => {
    const now = again()?.flat().find((item): item is BarItem & Opener => item.kind === 'open' && item.id === id)?.rows() ?? [];
    return id === 'more' ? closing(now, close) : now;
  };
  return groups.map((group) => group.map((item) => (item.kind === 'open' ? { ...item, rows: rows(item.id) } : item)));
}

/** 右键那一层、「⋯」那一层：办一件事就收。开关、几个里挑一个的留着，好接着看效果。 */
const closing = (rows: Rows, close: () => void): Rows =>
  rows.map((row) => row.map((item) => (item.kind !== 'act' || item.goto ? item : {
    ...item,
    run() {
      close();
      item.run();
    },
  })));

/** 选中的（看旧版本时是点中的）在白板上占多大。 */
function chosenBox(): Box | undefined {
  const ids = lookingBack() ? useLookingBack.getState().picked : useSelection.getState().ids;
  return ids.length === 0 ? undefined : chosenBounds({ ids, elements: seenBoard().elements, measures: shownMeasures() }, useCamera.getState().camera.zoom);
}

function onPage(box: Box): Rect | null {
  const surface = surfaceRef.current?.getBoundingClientRect();
  if (surface === undefined) return null;
  const { camera } = useCamera.getState();
  const at = boardToScreen(camera, box);
  return { x: surface.left + at.x, y: surface.top + at.y, w: box.w * camera.zoom, h: box.h * camera.zoom };
}

const rect = (): Rect | null => {
  const box = chosenBox();
  return box === undefined ? null : onPage(box);
};

/** 挂在选中那几样上的批注，画出来的图钉（页面坐标）：贴身条不盖住它们。 */
function marks(): Rect[] {
  const chosen = new Set(useSelection.getState().ids);
  if (chosen.size === 0 || lookingBack()) return [];
  const { threads, drafts } = boardComments.store.getState();
  const elements = seenBoard().elements;
  const measures = shownMeasures();
  const { zoom } = useCamera.getState().camera;
  const on = (anchor: string): boolean => {
    const at = anchorPlace(anchor, elements, measures, zoom);
    return at !== undefined && (at.ids ?? (at.id === undefined ? [] : [at.id])).some((id) => chosen.has(id));
  };
  // 图钉的名字：线程是它自己的编号，没发出去的话是 `kept:` 加它的编号。
  const own = new Set([
    ...threads.filter((thread) => on(boardComments.anchorOf(thread).anchor)).map((thread) => thread.id),
    ...drafts.flatMap((draft) => (on(draft.anchor.anchor) ? [`kept:${draft.id}`] : [])),
  ]);
  if (own.size === 0) return [];
  return [...document.querySelectorAll('[data-comment-layer]')]
    .flatMap((host) => [...(host.shadowRoot?.querySelectorAll<HTMLElement>('[data-comment-pin], [data-comment-parked]') ?? [])])
    .filter((pin) => own.has(pin.dataset['commentPin'] ?? pin.dataset['commentParked'] ?? '') && pin.style.visibility !== 'hidden')
    .map((pin) => {
      const box = pin.getBoundingClientRect();
      return { x: box.left, y: box.top, w: box.width, h: box.height };
    });
}

/** 正在弄的那样现在（部分）看得见吗。 */
function inSight(box: Box): boolean {
  const { camera, width, height, insets } = useCamera.getState();
  const at = boardToScreen(camera, box);
  return at.x < width - insets.right && at.x + box.w * camera.zoom > insets.left && at.y < height - insets.bottom && at.y + box.h * camera.zoom > insets.top;
}

/** 一帧里叫很多次，只办两次：头一次当场，剩下的合成一次、赶在这一帧画出来之前。 */
function perFrame(run: () => void): { (): void; stop(): void } {
  let frame: number | undefined;
  let again = false;
  const tick = (): void => {
    frame = undefined;
    if (!again) return;
    again = false;
    run();
  };
  const call = (): void => {
    if (frame !== undefined) {
      again = true;
      return;
    }
    frame = requestAnimationFrame(tick);
    run();
  };
  return Object.assign(call, {
    stop() {
      if (frame !== undefined) cancelAnimationFrame(frame);
    },
  });
}

export function connectTools(chrome: Chrome): () => void {
  const touch = touchLayout();
  const picker = picturePicker(document.body);
  const hands: Hands = { send: createSend(chrome, picker.open), draw: createDraws(chrome, touch) };
  let stopped = false;
  const close = (): void => void chrome.close();

  // ---- 三条 ----
  /** 和上次交的一样、又没有层开着（层里的要重画），就不再交。 */
  const handing = <T>(hand: (value: T | null) => void): ((value: T | null, more?: unknown) => void) => {
    let last: string | undefined;
    return (value, more) => {
      const face = faceOf([value, value === null ? null : more]);
      if (face === last && (value === null || chrome.state.get().layer === null)) return;
      last = face;
      hand(value);
    };
  };
  const bottom = handing(chrome.bottom);
  const phone = handing(chrome.phoneMode);
  const selection = handing<Selection>(chrome.selection);

  /** 手指的设备上，正在打字的那一格里系统选着字。 */
  const words = !touch ? null : watchWords<true>({
    doc: document,
    read() {
      const root = useSelection.getState().editing === null ? null : typingRoot();
      return root !== null && selectedIn(root) ? true : null;
    },
    changed: () => refresh(),
  });

  const draw = (): void => {
    // 按着的时候不重画：选区可能已经被系统放掉了，条不能照那一刻的样子换。
    if (stopped || words?.pressing()) return;
    const facts = readFacts(touch);
    const bar = bottomTools(facts, hands);
    bottom({ ...bar, groups: live(bar.groups, () => bottomTools(readFacts(touch), hands).groups, close) });
    const pen = penTools(facts, hands);
    phone(pen && { ...pen, groups: live(pen.groups, () => penTools(readFacts(touch), hands)?.groups, close) });
    if (lookingBack()) {
      const tools = useSelection.getState().marquee !== null ? null : oldVersionTools();
      selection(tools && { rect, tools }, useLookingBack.getState().picked);
      return;
    }
    // 正在框的时候条收着：不然每框到一样它就跳一下。多选里由外框收。
    const now = useSelection.getState().marquee !== null ? null : selectionTools(facts, hands);
    // 选中的换了、链接换了，条上的字可能没变，点了办的事变了。
    selection(now && { ...now, ...(words?.now() ? { words: true } : {}), rect, marks, tools: live(now.tools, () => selectionTools(readFacts(touch), hands)?.tools, close) }, [facts.ids, facts.editing, facts.links]);
  };
  let queued = false;
  const refresh = (): void => {
    if (queued) return;
    queued = true;
    queueMicrotask(() => {
      queued = false;
      draw();
    });
  };

  // ---- 贴着的条、让位 ----
  const moved = perFrame(() => chrome.moved());
  const insets = ({ covered }: Layout): void => {
    const { top, right, bottom: under, left } = covered;
    useCamera.getState().setInsets({ top: Math.max(TOP, top + 8), right: right + 16, bottom: under + FOOT_ROOM, left: left + 16 });
  };
  let { dock } = chrome.layout.get();
  const yielded = (layout: Layout): void => {
    const box = layout.dock === dock ? undefined : chosenBox();
    const keep = box !== undefined && inSight(box);
    dock = layout.dock;
    insets(layout);
    // 相机晚一帧才知道自己变小了。
    if (keep) requestAnimationFrame(() => requestAnimationFrame(() => {
      const now = stopped ? undefined : chosenBox();
      if (now !== undefined) revealBox(now);
    }));
    moved();
  };

  // ---- 右键、从键盘和链接卡开的贴链接 ----
  const openMenu = onContextMenu(({ at, kind, board, cell, keyboard }) => {
    chrome.menu(at, () => closing(kind === 'items' ? itemMenu(readFacts(touch), hands, board, cell) : boardMenu(readFacts(touch), hands, board), close));
    if (keyboard) document.querySelector<HTMLElement>('.ca-chrome [data-layer="menu"] button:not(:disabled)')?.focus();
  });
  const linkChord = (): void => {
    const range = document.getSelection();
    if (range === null || range.rangeCount === 0) return;
    const around = range.getRangeAt(0).getBoundingClientRect();
    const at = around.width > 0 || around.height > 0 ? around : (range.anchorNode instanceof Element ? range.anchorNode : range.anchorNode?.parentElement)?.getBoundingClientRect();
    if (at === undefined) return;
    chrome.menu({ x: at.left, y: at.bottom + 8 }, () => [[{ kind: 'custom', id: 'link-box', mount: hands.draw.link('typed') }]]);
  };
  /** 光标动了、打了字：粗不粗、在不在列表里跟着变。 */
  const typed = (): void => {
    if (useSelection.getState().editing !== null) refresh();
  };
  const listen = (type: string, listener: () => void): (() => void) => {
    document.addEventListener(type, listener);
    return () => document.removeEventListener(type, listener);
  };

  draw();
  insets(chrome.layout.get());
  const stops = [
    connectHints(chrome),
    useBoard.subscribe((state, before) => {
      if (state.board !== before.board || state.status !== before.status) refresh();
    }),
    useShownBoard.subscribe(() => moved()),
    useMeasures.subscribe(() => {
      refresh();
      moved();
    }),
    useCamera.subscribe((state, before) => {
      if (state.camera !== before.camera || state.width !== before.width || state.height !== before.height) moved();
    }),
    useHistory.subscribe((state, before) => {
      refresh();
      // iPhone：撤销、重做过，左下那两颗再留一会儿。
      if (state.redoDepth !== before.redoDepth) chrome.changed();
    }),
    onLocalChange(() => {
      if (touch) chrome.changed();
    }),
    useSelection.subscribe(refresh), useTool.subscribe(refresh), useInteraction.subscribe(refresh), useTheme.subscribe(refresh), usePreferences.subscribe(refresh),
    useLookingBack.subscribe(refresh), boardVersions.store.subscribe(refresh), onWheelZoomsChange(refresh), onPanelsChanged(refresh),
    useComments.subscribe((state, before) => {
      if (state.available !== before.available) refresh();
    }),
    chrome.layout.subscribe(yielded),
    openMenu,
    onAreaFramed((area) => void sayAbout({ kind: 'area', rect: area })),
    listen(LINK_CHORD_EVENT, linkChord), listen('selectionchange', typed), listen('input', typed),
    moved.stop, picker.destroy, () => words?.stop(),
    onBlankTap(() => chrome.motion.tapped(), () => chrome.state.get().away),
  ];
  return () => {
    stopped = true;
    for (const stop of stops) stop();
  };
}
