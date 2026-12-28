// 已修改（Coda Artifacts）：新增文件。白板卡里画的那一层：把画法（paint.ts）接到页面上。见 vendor/open-artifacts/CHANGES.md。
/**
 * The inside of a board card: a canvas with that board painted on it, at the
 * pixels the card really takes on screen. When the zoom or the card's size
 * comes to rest it is painted again; all the cards together keep to a budget
 * of pixels (`pixel-budget.ts`). Pictures and icon art are loaded here and
 * painted in as they arrive.
 *
 * Loaded only when a board card has something to show.
 */

import { createElement } from 'react';
import { flushSync } from 'react-dom';
import { createRoot } from 'react-dom/client';
import { type BoardElement, type ImageElement } from '@openartifactsai/whiteboard-core';
import type { Draw } from '@openartifactsai/editor-kit/face';
import { resolveAssetUrl } from '../elements/links.ts';
import { stickerIconComponent } from '../lib/sticker-icons.ts';
import { iconStickerColor } from '../lib/sticker-colors.ts';
import { drawnImagePen, drawnImageSrc } from './drawn-svg.ts';
import { paintBoard, type Picture } from './paint.ts';
import { pixelBudget, type Pixels } from './pixel-budget.ts';

/** How long the zoom and the card's size have to hold still before a new painting. */
export const SETTLE_MS = 200;
/** A size or zoom this close to the one painted is left as it is. */
const SAME = 0.04;
const ICON_PX = 128;

export interface BoardFaceHost {
  /** The camera's zoom now, and a word each time it changes. */
  zoom(): number;
  onZoom(heard: () => void): () => void;
  /** Painting work, spread over frames. */
  pace(job: () => void): void;
  faceName(personId: string): string | undefined;
  iconOf(href: string): string | undefined;
}

interface Painter {
  wanted(): Pixels;
  paint(size: Pixels): void;
  /** Whether what is on the canvas was painted for another size or zoom than these. */
  off(size: Pixels): boolean;
}

/** A picture some card has on it: kept while one does, so that a new painting of the same board has it at once. */
interface Kept {
  image: HTMLImageElement;
  cards: number;
  /** Who to tell when it arrives; `null` once it has (or never will). */
  waiting: Set<() => void> | null;
}
const pictures = new Map<string, Kept>();

/** The picture at `src` once it is there, held in `mine` until the card goes. */
function pictureOf(src: string, mine: Set<string>, arrived: () => void): HTMLImageElement | undefined {
  let kept = pictures.get(src);
  if (!kept) {
    const image = new Image();
    const made: Kept = { image, cards: 0, waiting: new Set() };
    const done = (ok: boolean) => () => {
      const all = made.waiting;
      made.waiting = null;
      if (ok) for (const one of all ?? []) one();
    };
    image.onload = done(true);
    image.onerror = done(false);
    image.src = src;
    pictures.set(src, (kept = made));
  }
  if (!mine.has(src)) {
    mine.add(src);
    kept.cards += 1;
  }
  kept.waiting?.add(arrived);
  return kept.image.complete && kept.image.naturalWidth > 0 ? kept.image : undefined;
}

function letGo(mine: ReadonlySet<string>): void {
  for (const src of mine) {
    const kept = pictures.get(src);
    if (kept && --kept.cards === 0) pictures.delete(src);
  }
}

/** The lucide art of an icon sticker, as markup a picture can load. */
function iconSource(name: string): string | undefined {
  const Icon = stickerIconComponent(name);
  if (!Icon) return undefined;
  const holder = document.createElement('div');
  const root = createRoot(holder);
  flushSync(() => root.render(createElement(Icon, { size: ICON_PX, strokeWidth: 2.5, color: iconStickerColor(name), xmlns: 'http://www.w3.org/2000/svg' })));
  const markup = holder.innerHTML;
  queueMicrotask(() => root.unmount());
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(markup)}`;
}

export function boardFace(host: BoardFaceHost): Draw {
  const painters = new Set<Painter>();
  const icons = new Map<string, string | undefined>();
  /** Each painter's way of hearing the zoom. */
  const heard = new Set<() => void>();
  let timer: ReturnType<typeof setTimeout> | undefined;
  let unhear: (() => void) | undefined;

  const sizes = (): Map<Painter, Pixels> => {
    const all = [...painters];
    const given = pixelBudget(all.map((painter) => painter.wanted()));
    return new Map(all.map((painter, at) => [painter, given[at]!]));
  };
  const settle = (): void => {
    clearTimeout(timer);
    timer = setTimeout(() => {
      for (const [painter, size] of sizes()) {
        if (!painter.off(size)) continue;
        host.pace(() => {
          // Others may have come and gone while this waited its turn.
          if (painters.has(painter)) painter.paint(sizes().get(painter)!);
        });
      }
    }, SETTLE_MS);
  };

  return (root, data, { dark, width, height }) => {
    const paper = dark ? '#191919' : '#ffffff';
    if ((data as { blank?: true }).blank) {
      const blank = document.createElement('div');
      blank.style.cssText = `box-sizing:border-box;height:100%;display:grid;place-items:center;background:${paper};color:${dark ? 'rgba(255,255,255,.4)' : 'rgba(0,0,0,.465)'};font:400 13px system-ui,sans-serif`;
      blank.textContent = '空白板';
      root.append(blank);
      return { close: () => root.replaceChildren() };
    }
    const elements = (data as { elements: readonly BoardElement[] }).elements;
    const canvas = document.createElement('canvas');
    canvas.style.cssText = `display:block;width:100%;height:100%;background:${paper}`;
    const context = canvas.getContext('2d');
    if (!context) throw new Error('这里建不出画布');
    // The card's inside, board units (the layer says, see `stageIn`); the camera's scale is not in it.
    const [boxWidth, boxHeight] = ((root.host as HTMLElement).dataset.box ?? `${width} ${height}`).split(' ').map(Number) as [number, number];
    const box = { width: Math.max(1, boxWidth), height: Math.max(1, boxHeight) };
    let open = true;
    let scale = host.zoom();
    let paintedAt = scale;
    /** The pictures this card has on it. */
    const mine = new Set<string>();
    const painter: Painter = {
      wanted() {
        const by = scale * (globalThis.devicePixelRatio || 1);
        return { width: Math.round(box.width * by), height: Math.round(box.height * by) };
      },
      off: ({ width: w, height: h }) => [w / canvas.width, h / canvas.height, scale / paintedAt].some((ratio) => Math.abs(ratio - 1) > SAME),
      paint(size) {
        paintedAt = scale;
        canvas.width = size.width;
        canvas.height = size.height;
        const per = size.width / box.width;
        const drawn = paintBoard(context, {
          elements,
          scheme: dark ? 'dark' : 'light',
          width: size.width,
          height: size.height,
          ratio: per / scale,
          most: per,
          image: (element: ImageElement): Picture | undefined => {
            if (element.src === '') return undefined;
            const src = element.src.startsWith('data:image/svg+xml') ? drawnImageSrc(element, drawnImagePen(dark ? 'dark' : 'light')) : resolveAssetUrl(element.src);
            const image = pictureOf(src, mine, again);
            return image && { source: image, width: image.naturalWidth, height: image.naturalHeight };
          },
          icon: (name: string): Picture | undefined => {
            if (!icons.has(name)) icons.set(name, iconSource(name));
            const src = icons.get(name);
            const image = src ? pictureOf(src, mine, again) : undefined;
            return image && { source: image, width: ICON_PX, height: ICON_PX };
          },
          faceName: host.faceName,
          iconOf: host.iconOf,
        });
        // What the test rigs go by: the canvas's size, and how large a board unit came out on screen.
        canvas.dataset.painted = `${size.width}x${size.height}`;
        canvas.dataset.zoom = String(drawn / (per / scale));
      },
    };
    // A picture arrived: paint once more, however many arrived meanwhile.
    let asked = false;
    function again(): void {
      if (asked || !open) return;
      asked = true;
      host.pace(() => {
        asked = false;
        if (open) painter.paint({ width: canvas.width, height: canvas.height });
      });
    }
    const rest = (): void => {
      if (scale === host.zoom()) return;
      scale = host.zoom();
      settle();
    };
    painters.add(painter);
    try {
      painter.paint(sizes().get(painter)!);
    } catch (error) {
      painters.delete(painter);
      letGo(mine);
      throw error;
    }
    unhear ??= host.onZoom(() => {
      for (const one of heard) one();
    });
    heard.add(rest);
    // The card made wider or taller: the same board, painted for the new shape.
    const sized = typeof ResizeObserver === 'undefined' ? undefined : new ResizeObserver(([entry]) => {
      const { width: w, height: h } = entry!.contentRect;
      if (w < 1 || h < 1 || (Math.abs(w - box.width) < 1 && Math.abs(h - box.height) < 1)) return;
      box.width = w;
      box.height = h;
      settle();
    });
    root.append(canvas);
    sized?.observe(canvas);
    settle();
    return {
      close() {
        open = false;
        sized?.disconnect();
        letGo(mine);
        painters.delete(painter);
        heard.delete(rest);
        if (painters.size === 0) {
          clearTimeout(timer);
          unhear?.();
          unhear = undefined;
        } else settle();
        // Let go of the pixels now rather than when the node is collected.
        canvas.width = 0;
        canvas.height = 0;
        root.replaceChildren();
      },
    };
  };
}
