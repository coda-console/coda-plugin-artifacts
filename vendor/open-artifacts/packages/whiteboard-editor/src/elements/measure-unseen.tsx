// 已修改（Coda Artifacts）：新增文件。量一段没画出来的文字有多大：照画的样子在看不见的地方排一次。见 vendor/open-artifacts/CHANGES.md。
/**
 * How large an element would be drawn that is not on the board (as it was
 * in an earlier version): free text and notes, whose size comes of their
 * words. Laid out once out of sight, among the elements so the same styles
 * apply, and gone before anything is painted.
 */

import { flushSync } from 'react-dom';
import { createRoot } from 'react-dom/client';
import { TEXT_PROFILES, namedTextSize, noteAuthorBottomPadding, showsTextPlaceholder, type BoardElement, type ElementMeasure } from '@openartifactsai/whiteboard-core';
import { surfaceRef } from '../canvas/surface.ts';
import { quarter } from './hooks.ts';
import { RichText } from './markup.tsx';
import { fontStyle, paperFont, type ViewStyle } from './style.ts';

/** `undefined`: nothing to measure it by (another kind of element, or no board on screen). */
export function measureUnseen(element: BoardElement): ElementMeasure | undefined {
  const layer = surfaceRef.current?.querySelector('.wb-elements');
  if (!layer || (element.type !== 'text' && element.type !== 'note')) return undefined;
  const font = paperFont(element.size);
  const host = layer.ownerDocument.createElement('div');
  host.style.visibility = 'hidden';
  host.setAttribute('aria-hidden', 'true');
  layer.append(host);
  const root = createRoot(host);
  try {
    if (element.type === 'note') {
      const paper: ViewStyle = { minHeight: element.h, ...fontStyle(font), ...(element.author ? { paddingBottom: noteAuthorBottomPadding } : {}) };
      flushSync(() => root.render(
        <div className="wb-el wb-note" style={{ width: element.w }}>
          <div className="wb-note-paper" style={paper}>
            <RichText text={element.text} profile={TEXT_PROFILES.note} font={font} />
          </div>
        </div>,
      ));
      return { h: quarter(host.querySelector<HTMLElement>('.wb-note-paper')!.offsetHeight) };
    }
    const hinted = showsTextPlaceholder(element);
    flushSync(() => root.render(
      <div
        className={`wb-el wb-text wb-text-${namedTextSize(element.size)}${element.wrap !== undefined ? ' wb-text-wrap' : ''}${hinted ? ' wb-text-hinted' : ''}`}
        style={{ left: element.x, top: element.y, ...(element.wrap !== undefined ? { width: element.wrap } : {}), ...fontStyle(font) }}
      >
        {hinted ? <div className="wb-text-hint">{element.placeholder}</div> : <RichText text={element.text} profile={TEXT_PROFILES.text} font={font} />}
      </div>,
    ));
    const node = host.firstElementChild as HTMLElement;
    return { w: quarter(node.offsetWidth), h: quarter(node.offsetHeight) };
  } finally {
    root.unmount();
    host.remove();
  }
}
