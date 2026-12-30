// 已修改（Coda Artifacts）：新增文件。见 vendor/open-artifacts/CHANGES.md。
/**
 * 调整：右上的数和点、面板那一块（`docs/design.md`「调整」）。开哪一块、什么时候开关在 editor-kit 的 `tune/dock.ts`；
 * 面板对白板做什么在 `collab/proposal-panel.ts`；这里把两边接上。
 */
import { localDrafts, WHOLE_ARTIFACT } from '@openartifactsai/editor-kit';
import type { Chrome, Rect } from '@openartifactsai/editor-kit/chrome';
import { connectTuneDock, type TuneDockSource } from '@openartifactsai/editor-kit/react';
import type { DockPanel } from '@openartifactsai/editor-kit/tune';
import type { CommentThread, Proposal } from '@openartifactsai/runtime';
import { blockColorHex, elementBounds, inkColorHex, NOTE_COLORS, unionBounds, type ElementId } from '@openartifactsai/whiteboard-core';
import { surfaceRef } from '../canvas/surface.ts';
import { anchorPlace, threadAnchor } from '../collab/comment-places.ts';
import { boardComments, useComments } from '../collab/comments.ts';
import * as panels from '../collab/proposal-panel.ts';
import { panelsChanged, setPanels } from './panel-of.ts';
import { measureUnseen } from '../elements/measure-unseen.tsx';
import { boardToScreen } from '../lib/camera.ts';
import { canChangeBoard } from '../services/may-change.ts';
import { redo, undo } from '../services/commands.ts';
import { undoKeyCommand } from '../services/keyboard.ts';
import { maybeSession } from '../services/session.ts';
import { boardScope } from '../services/storage-scope.ts';
import { useBoard } from '../state/board.ts';
import { useCamera } from '../state/camera.ts';
import { backToNow, lookingBack } from '../state/looking-back.ts';
import { shownMeasures } from '../state/measures.ts';
import { useSelection } from '../state/selection.ts';
import { useShownBoard } from '../state/shown-board.ts';
import { useTool } from '../state/tool.ts';
import { useMany } from '../tools/many.ts';

const { useProposals } = panels;

panels.setMeasureUnseen(measureUnseen);

const isColor = (value: string): boolean => /^#[0-9a-f]{3,8}$/i.test(value);

/** 色板上的值：白板自己的颜色名，或十六进制色。 */
function paint(value: string): string {
  if (isColor(value)) return value;
  return (NOTE_COLORS as readonly string[]).includes(value) ? blockColorHex(value) : inkColorHex(value);
}

/** 控件动了以后视角等多久才跟：拖的松手时自己说，一次一下的马上，打字、按键的等停下来。 */
const pauseOf = (proposal: Proposal, control: string): number =>
  ['choice', 'toggle', 'color', 'seed'].includes(proposal.controls.find((one) => one.id === control)?.kind ?? '') ? 0 : panels.TYPING_MS;

const proposalOf = (id: string): Proposal | undefined => useProposals.getState().proposals.find((one) => one.id === id);

function openPanel(id: string): DockPanel | null {
  const proposal = proposalOf(id);
  if (!proposal) return null;
  // 看着旧版本时效果画不出来：先回到现在。拿着的工具也放下。
  if (lookingBack()) backToNow();
  if (useTool.getState().tool !== 'select') useTool.getState().pick({ tool: 'select' });
  panels.setOpen(proposal);
  /** 开着的还是这一块时才办（清单里换了、别处收掉了都不算）。 */
  const mine = (): panels.OpenPanel | null => (panels.open?.proposal.id === id ? panels.open : null);
  return {
    // 多选里先不能采纳：取值照样能拨、看效果，那颗钮灰着，退出来就亮。
    state() {
      const now = panels.panelOf(proposal);
      return canChangeBoard() ? now : { ...now, ready: false };
    },
    enabled: (control, inputs) => panels.enabled(proposal, control, inputs),
    stands() {
      const { last, standsOn } = panels.panelOf(proposal);
      if (!last) return false;
      return standsOn === undefined ? useProposals.getState().version === last.version : standsOn === useBoard.getState().board.content;
    },
    restChanges: async () => mine()?.restChanges() ?? null,
    set(control, value) {
      mine()?.touch([control]);
      mine()?.set({ ...panels.panelOf(proposal).inputs, [control]: value }, pauseOf(proposal, control));
    },
    preset(inputs) {
      mine()?.touch(Object.keys(inputs));
      mine()?.set({ ...panels.panelOf(proposal).inputs, ...inputs });
    },
    hold: (on) => mine()?.hold(on),
    peek: (inputs) => mine()?.peek(inputs),
    name: (control, tap) => mine()?.name(control, tap),
    tapped: () => mine()?.tapped(),
    seek: () => mine()?.seek(),
    asides: () => mine()?.asides,
    adopt: () => void mine()?.adopt(),
    reset: () => mine()?.reset(),
    close() {
      if (mine()) panels.setOpen(null);
    },
  };
}

/** 一条批注说的是哪几样。 */
function thingsOf(thread: CommentThread): readonly string[] {
  const place = anchorPlace(threadAnchor(thread), useBoard.getState().board.content.elements, shownMeasures(), useCamera.getState().camera.zoom);
  return place?.ids ?? (place?.id !== undefined ? [place.id] : []);
}

/** 一块面板说的那几样在页面上占的地方。 */
function avoid(id: string): Rect | null {
  const panel = useProposals.getState().shelf?.panels.find((one) => one.id === id);
  const surface = surfaceRef.current?.getBoundingClientRect();
  if (!panel || !surface) return null;
  const { byId } = useShownBoard.getState();
  const measures = shownMeasures();
  const box = unionBounds(thingsOf(panel as unknown as CommentThread).flatMap((thing) => {
    const element = byId.get(thing as ElementId);
    return (element && elementBounds(element, measures)) ?? [];
  }));
  if (!box) return null;
  const { camera } = useCamera.getState();
  const at = boardToScreen(camera, box);
  return { x: surface.x + at.x, y: surface.y + at.y, w: box.w * camera.zoom, h: box.h * camera.zoom };
}

export function connectTune(chrome: Chrome): () => void {
  const page = surfaceRef.current?.ownerDocument ?? document;
  /** 弹成小窗时它盖在白板的哪一块上。 */
  panels.setCover(() => {
    const block = chrome.layout.get().dock === 'float' ? page.querySelector('.ca-chrome [data-block="tune"]')?.getBoundingClientRect() : undefined;
    const surface = surfaceRef.current?.getBoundingClientRect();
    return block && surface ? { left: block.left - surface.left, top: block.top - surface.top, right: block.right - surface.left, bottom: block.bottom - surface.top } : null;
  });

  const source: TuneDockSource = {
    subscribe(changed) {
      const stops = [
        useProposals.subscribe(changed),
        useComments.subscribe((state, before) => {
          if (state.threads !== before.threads || state.delivery !== before.delivery || state.available !== before.available || state.recipients?.chosen !== before.recipients?.chosen) changed();
        }),
        useSelection.subscribe((state, before) => {
          if (state.ids !== before.ids) changed();
        }),
        useMany.subscribe((state, before) => {
          if (state.on !== before.on) changed();
        }),
        useBoard.subscribe((state, before) => {
          if (state.board.content !== before.board.content) changed();
        }),
      ];
      return () => stops.forEach((stop) => stop());
    },
    shelf: () => useProposals.getState().shelf,
    selected() {
      const ids = new Set<string>(useSelection.getState().ids);
      if (ids.size === 0) return new Set();
      return new Set(useComments.getState().threads.filter((thread) => thingsOf(thread).some((thing) => ids.has(thing))).map((thread) => thread.id));
    },
    proposal: proposalOf,
    threads: () => useComments.getState().threads,
    delivery: () => useComments.getState().delivery,
    canEdit: () => maybeSession()?.canEdit ?? false,
    canComment: () => boardComments.canComment(),
    version: () => useProposals.getState().version,
    content: () => useBoard.getState().board.content,
    open: openPanel,
    see: panels.seePanel,
    redo: panels.redoPanel,
    recipient: () => useComments.getState().recipients?.chosen,
    forget: panels.forgetPanels,
    wishDraft: localDrafts(`tune:${boardScope()}`),
    wishNumber: localDrafts(`tune-number:${boardScope()}`),
    async wish(text, operation) {
      const comments = maybeSession()?.comments;
      if (!comments) return false;
      const send = boardComments.prepareSend();
      let thread: CommentThread;
      try {
        thread = await comments.create({ anchor: WHOLE_ARTIFACT, label: boardComments.labelOf(boardComments.wholeArtifact()!), location: {}, text, wants: 'panel', operation });
      } catch {
        return false;
      }
      // 没送到的批注上看得出来，那一行给「再发一次」。
      await send?.(thread.id, operation);
      return true;
    },
    resend: (thread) => void boardComments.sendToAgent(thread),
    goThread(id) {
      const thread = useComments.getState().threads.find((one) => one.id === id);
      if (thread) boardComments.show(thread);
    },
    avoid,
    drawn: panels.setDrawn,
    unsure: panels.NOTES.unsure,
    paint,
    onKeyDown(event) {
      // 焦点在控件上时撤销键也退白板的：采纳是其中一步。
      const command = undoKeyCommand(event);
      if (!command) return;
      event.preventDefault();
      (command === 'undo' ? undo : redo)();
    },
  };
  const dock = connectTuneDock(chrome, source);
  const openAt = (id: string): void => {
    useComments.getState().setActive(null);
    dock.open(id);
  };
  panels.setOpener(openAt);
  panels.setStay(() => chrome.state.get().reviewing);
  // 选中的那样东西归哪块面板管：贴着它的那一条最前面出滑杆。没采纳的排在前面，先认它。
  const unset = setPanels((thing) => {
    const threads = useComments.getState().threads;
    const found = useProposals.getState().shelf?.panels.find((panel) => {
      const thread = threads.find((one) => one.id === panel.thread);
      return thingsOf(thread ?? (panel as unknown as CommentThread)).includes(thing);
    });
    return found ? () => openAt(found.id) : null;
  });
  const relist = [
    useProposals.subscribe((state, before) => {
      if (state.shelf !== before.shelf) panelsChanged();
    }),
    useComments.subscribe((state, before) => {
      if (state.threads !== before.threads) panelsChanged();
      // 去了一条批注：视角归那边，不再为面板挪。
      if (state.active !== before.active && state.active !== null && !state.activeByItself) panels.open?.act();
    }),
  ];
  // 停右边、停下面、小窗之间换了，正开着的那一块重新摆进看得见的地方。
  let docked = chrome.layout.get().dock;
  const stop = chrome.layout.subscribe((layout) => {
    if (layout.dock === docked) return;
    docked = layout.dock;
    if (layout.dock !== 'none') panels.open?.fit();
  });
  return () => {
    stop();
    for (const unlist of relist) unlist();
    unset();
    dock.destroy();
    panels.setOpener(() => {});
    panels.setCover(() => null);
    panels.setStay(() => false);
  };
}
