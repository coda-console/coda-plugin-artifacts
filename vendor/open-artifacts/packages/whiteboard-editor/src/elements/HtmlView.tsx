// 已修改（Coda Artifacts）：将白板编辑器文案改为中文。选中了才归它用、键盘还给白板、按钮不归白板这几样给文件大卡共用。框、替身、起跑、心跳、键盘那一套搬进 editor-kit 的 frame/，这里只留白板的事。见 vendor/open-artifacts/CHANGES.md。
/**
 * The view of an HTML embed: a small tab with the page's title above a
 * card that runs the HTML in the client's isolated frame (`PageFrame` of
 * editor-kit's `frame/`: starting, the still stand-in, heartbeat, stops).
 *
 * What is the board's here:
 * - the frame takes pointer events only while the embed is "live": selected
 *   alone with the select tool. Otherwise presses fall through to the board,
 *   so an embed moves and selects like any element. While its source is
 *   being edited, a monospace editor replaces the frame;
 * - the keyboard goes back to the board's surface, and Escape inside the
 *   frame leaves the embed selected when Enter had entered it
 *   (`embed-control.ts`, which also remembers stopped embeds);
 * - saved states are written onto the board (`embed-state.ts`);
 * - which copy runs: this element in the file, or in the old version being
 *   looked at.
 */

import { memo, useMemo } from 'react';
import { FLUSH_STYLE, PageFrame, type KeyboardHost, type StopReason } from '@openartifactsai/editor-kit/frame';
import { MAX_HTML_CHARS, htmlDocumentTitle, type HtmlElement } from '@openartifactsai/whiteboard-core';
import { announce } from '../services/announce.ts';
import { openInBrowser } from '../services/link-card.ts';
import { useSelection } from '../state/selection.ts';
import { shownVersion } from '../state/shown-board.ts';
import { useColorScheme } from '../state/theme.ts';
import { effectiveTool, useTool } from '../state/tool.ts';
import { editTextActionLabel } from './describe.ts';
import { embedKeyboardStopMessage, embedStopFor, focusBoardHome, registerEmbedFrame, runEmbedAgain, stopEmbed, useEmbedStops } from './embed-control.ts';
import { embedState } from './embed-state.ts';
import { useItemProps } from './item.tsx';
import { rotationStyle, type ViewStyle } from './style.ts';
import { TextEditor, useEditing, writeElementText } from './TextEditor.tsx';

/** Whether an embed takes pointer events: selected alone, with the select tool. */
export function useIsLive(id: HtmlElement['id']): boolean {
  const alone = useSelection((state) => state.ids.length === 1 && state.ids[0] === id);
  const selecting = useTool((state) => effectiveTool(state) === 'select' && !state.commentMode);
  return alone && selecting;
}

const selectedAlone = (id: HtmlElement['id']): boolean => {
  const { ids } = useSelection.getState();
  return ids.length === 1 && ids[0] === id;
};

/** What an embed is to the board's keyboard. */
export const keyboardOf = (id: HtmlElement['id']): KeyboardHost => ({
  live() {
    const tool = useTool.getState();
    return selectedAlone(id) && effectiveTool(tool) === 'select' && !tool.commentMode;
  },
  home: focusBoardHome,
  left(byKey) {
    if (!byKey && selectedAlone(id)) useSelection.getState().clear();
  },
  register: (use) => registerEmbedFrame(id, use),
});

/** Presses on a card's own buttons are not the board's. */
export const BUTTON = {
  'data-no-pan': '',
  onPointerDown: (event: { stopPropagation(): void }) => event.stopPropagation(),
  onDoubleClick: (event: { stopPropagation(): void }) => event.stopPropagation(),
};

/** An HTML embed (see the module comment). */
export const HtmlView = memo(function HtmlView({ element }: { element: HtmlElement }) {
  const item = useItemProps(element);
  const editing = useEditing(element.id, 'element');
  const live = useIsLive(element.id);
  const title = htmlDocumentTitle(element.html) ?? '网页卡片';
  const style: ViewStyle = { left: element.x, top: element.y, width: element.w, height: element.h, ...rotationStyle(element) };
  return (
    <div {...item} className="wb-el wb-html" style={style} {...(live ? { 'data-wb-live': '' } : {})}>
      <div className="wb-html-tab" title={title}>
        {title}
      </div>
      <div className="wb-html-card">
        {editing ? (
          <TextEditor
            target={editing}
            value={element.html}
            onChange={(text) => writeElementText(element.id, text)}
            cap={MAX_HTML_CHARS}
            label={editTextActionLabel(element)}
            hint="<!doctype html>…"
            className="wb-edit-mono"
          />
        ) : (
          <EmbedCard element={element} title={title} />
        )}
      </div>
    </div>
  );
});

/** 一张网页卡片里面（见 `PageFrame`）。 */
function EmbedCard({ element, title }: { element: HtmlElement; title: string }) {
  const { id, html, w: width, h: height } = element;
  const scheme = useColorScheme();
  const stopped = useEmbedStops((state) => embedStopFor(state.stops, id, html));
  const keyboard = useMemo(() => keyboardOf(id), [id]);
  const stop = (reason: StopReason): void => {
    stopEmbed(id, html, reason);
    if (reason === 'keyboard') announce(embedKeyboardStopMessage(htmlDocumentTitle(html)));
  };
  return (
    <PageFrame
      text={html}
      title={title}
      size={{ width, height }}
      at={() => ({ card: id, version: shownVersion() })}
      style={FLUSH_STYLE}
      scheme={scheme}
      state={embedState(element)}
      keyboard={keyboard}
      onOpen={openInBrowser}
      stopped={stopped}
      onStop={stop}
      onAgain={() => runEmbedAgain(id)}
      button={BUTTON}
    />
  );
}
