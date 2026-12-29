// 已修改（Coda Artifacts）：新增文件。见 vendor/open-artifacts/CHANGES.md。
/**
 * 从各处的状态拼出底边、选中条、右键要的那份快照（`facts.ts`）。只读，不留东西；贵的几项（链接、分区）用到才算。
 */

import { isApplePlatform, wheelZooms } from '@openartifactsai/editor-kit';
import type { Watched } from '@openartifactsai/editor-kit/chrome';
import { isBigLink, isElementLocked, type ElementId } from '@openartifactsai/whiteboard-core';
import { restylable } from '../export/drawn-svg.ts';
import { boardComments } from '../collab/comments.ts';
import { linksInText, isRichTextItem, profileOf } from '../elements/mark-across.ts';
import { useInteraction } from '../selection/store.ts';
import { canEditBoard } from '../services/actions.ts';
import { canLookInside } from '../services/file-card.ts';
import { menuPasteRefusal } from '../services/clipboard.ts';
import { layerActionRefusals, layeredDrawing, pickedDrawingLayer } from '../services/drawing-layers.ts';
import { titledSections } from '../services/navigation.ts';
import { maybeSession } from '../services/session.ts';
import { typedFormat } from '../services/text-format.ts';
import { useBoard } from '../state/board.ts';
import { useHistory } from '../state/history.ts';
import { lookingBack } from '../state/looking-back.ts';
import { useMeasures } from '../state/measures.ts';
import { usePreferences } from '../state/preferences.ts';
import { useSelection } from '../state/selection.ts';
import { useTheme } from '../state/theme.ts';
import { useTool } from '../state/tool.ts';
import { linkAction, selectionLinks } from '../ui/selection-links.ts';
import type { Facts, LinkFact } from './facts.ts';
import { panelOf } from './panel-of.ts';

/** 拖着、转着、拉着、框着、裁着、按住空格挪画面：条先收着。 */
export function busyNow(): boolean {
  const { transform, lasso, arrowDraft } = useInteraction.getState();
  const { marquee, cropping } = useSelection.getState();
  return transform !== null || lasso !== null || arrowDraft !== null || marquee !== null || cropping !== null || useTool.getState().handOverride;
}

export function readFacts(touch: boolean): Facts {
  const { board, byId } = useBoard.getState();
  const { elements, inks } = board.content;
  const { ids: picked, editing } = useSelection.getState();
  const { tool, shapeKind, ink, penWidth, erasing } = useTool.getState();
  const { canUndo, canRedo } = useHistory.getState();
  const { letterKeys, animateLines } = usePreferences.getState();
  const ids = picked.filter((id) => byId.has(id));
  const one = ids.length === 1 ? byId.get(ids[0]!) : undefined;
  const layer = pickedDrawingLayer();
  let links: LinkFact[] | undefined;
  let sections: { id: ElementId; title: string }[] | undefined;
  return {
    elements, inks: inks ?? [], measures: useMeasures.getState().real, ids, editing,
    typed: editing === null ? null : typedFormat(),
    busy: busyNow(),
    layered: one !== undefined && !isElementLocked(one) && layeredDrawing(one) !== undefined,
    layer: layer === undefined ? null : layerActionRefusals(layer),
    styled: one !== undefined && !isElementLocked(one) && restylable(one),
    tool: { tool, ...(tool === 'shape' ? { kind: shapeKind } : {}), ink, width: penWidth, erasing },
    get links() {
      links ??= one === undefined ? [] : [...new Set(selectionLinks([one]))].map((href) => {
        const { label, description, inBoard } = linkAction(href);
        return { href, label: description === '' ? label : description, inBoard };
      });
      return links;
    },
    get sections() {
      sections ??= titledSections(elements).map((section) => ({ id: section.id, title: section.text.trim() }));
      return sections;
    },
    get noPaste() {
      return menuPasteRefusal();
    },
    many: !lookingBack(),
    undo: canUndo, redo: canRedo, editable: canEditBoard() && !lookingBack(),
    touch, apple: isApplePlatform(), scheme: useTheme.getState().scheme,
    letterKeys, wheelZooms: wheelZooms(), animateLines,
    panel: one !== undefined && panelOf(one.id) !== null,
    say: boardComments.canComment() && !lookingBack(),
    card: one?.type !== 'link' ? null : isBigLink(one) ? 'shrink-card' : canLookInside(one) ? 'look-inside' : null,
  };
}

/**
 * 这个人能不能改这块白板：只能看的，左上名字旁边写「只能看」（名字那一路画）。还没连上时先当能改，免得一打开就闪一下。
 * 看旧版本时不算只能看，所以不问 `canEditBoard()`。
 */
export const mayEdit: Watched<boolean> = {
  get: () => maybeSession()?.canEdit ?? true,
  subscribe: (watcher) => {
    let last = mayEdit.get();
    return useBoard.subscribe((state, before) => {
      if (state.status === before.status) return;
      const now = mayEdit.get();
      if (now !== last) watcher((last = now));
    });
  },
};

/** 选中的那一样整段文字现在连到哪；没有、有好几个不一样的是空的。 */
export function wholeTextLink(id: ElementId | undefined): string {
  const element = id === undefined ? undefined : useBoard.getState().byId.get(id);
  if (element === undefined || !isRichTextItem(element)) return '';
  const links = linksInText(element.text, profileOf(element));
  return links.length === 1 ? links[0]! : '';
}
