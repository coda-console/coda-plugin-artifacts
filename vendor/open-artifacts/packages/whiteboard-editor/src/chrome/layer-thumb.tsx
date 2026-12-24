// 已修改（Coda Artifacts）：从原来的图层条搬过来，给图层列表用。见 vendor/open-artifacts/CHANGES.md。
/** 一层单独画成的小图。 */

import type { ReactNode } from 'react';
import { drawingLayerAlone, svgToBase64DataUrl, type DrawingLayer, type LayerBox } from '@openartifactsai/whiteboard-core';
import { drawnImageSrcForPen, type DrawnPen } from '../export/drawn-svg.ts';
import type { LayeredDrawing } from '../services/drawing-layers.ts';

const THUMB_PX = 16;

/** One layer drawn alone, its drawn part fitted into a 16px square. */
function LayerThumb({ src, size, box }: { src: string; size: readonly [number, number]; box: LayerBox }) {
  const [left, top, right, bottom] = box;
  const scale = THUMB_PX / Math.max(right - left, bottom - top, 1e-6);
  const width = (right - left) * scale;
  const height = (bottom - top) * scale;
  return (
    <span aria-hidden="true" className="relative block size-4">
      <span className="absolute overflow-hidden" style={{ left: (THUMB_PX - width) / 2, top: (THUMB_PX - height) / 2, width, height }}>
        <img src={src} alt="" draggable={false} className="absolute max-w-none" style={{ left: -left * scale, top: -top * scale, width: size[0] * scale, height: size[1] * scale }} />
      </span>
    </span>
  );
}

export function thumbFor(drawing: LayeredDrawing, layer: DrawingLayer, pen: DrawnPen): ReactNode {
  const shape = drawing.shapes.layers.find((item) => item.n === layer.n);
  const alone = shape === undefined ? undefined : drawingLayerAlone(drawing.svg, layer);
  if (shape === undefined || alone === undefined) return undefined;
  const [left, top, right, bottom] = shape.box;
  const [wl, wt, wr, wb] = drawing.window;
  const box: LayerBox = [Math.max(left, wl), Math.max(top, wt), Math.min(right, wr), Math.min(bottom, wb)];
  if (box[2] <= box[0] || box[3] <= box[1]) return undefined;
  return <LayerThumb src={drawnImageSrcForPen(svgToBase64DataUrl(alone), pen)} size={drawing.shapes.size} box={box} />;
}
