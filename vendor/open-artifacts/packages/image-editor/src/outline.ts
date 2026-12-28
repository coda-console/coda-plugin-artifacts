// 已修改（Coda Artifacts）：新增文件。见 vendor/open-artifacts/CHANGES.md。
/** 盖在画面上的描边：选中的框、正圈着的和圈好的一块、正开着的那条批注说的那一块。 */
import type { Desk } from './desk.ts';
import { drawnArea, type Bounds, type Point } from './sight.ts';

/** 字的框往外让开一点，不压着笔画。 */
const TEXT_ROOM = 6;

export function createOutline(svg: SVGSVGElement, desk: Desk, said: () => Point[] | null): () => void {
  let drawn = '';
  const { sight, camera, hand } = desk;
  const spot = ([x, y]: Point): Point => {
    const { x: left, y: top, zoom } = camera.get();
    return [x * zoom + left, y * zoom + top];
  };
  const loop = (points: readonly Point[], look: string): string => {
    const line = points.map((point) => spot(point).map((one) => one.toFixed(1)).join()).join(' ');
    return `<polygon class="im-back" points="${line}"/><polygon class="${look}" points="${line}"/>`;
  };
  const frame = ([left, top, right, bottom]: Bounds, out: number, look: string): string => {
    const [[x, y], [r, b]] = [spot([left, top]), spot([right, bottom])];
    const at = `x="${(x - out).toFixed(1)}" y="${(y - out).toFixed(1)}" width="${(r - x + 2 * out).toFixed(1)}" height="${(b - y + 2 * out).toFixed(1)}" rx="${out ? 5 : 0}"`;
    return `<rect class="im-back" ${at}/><rect class="${look}" ${at}/>`;
  };
  return () => {
    const { picked, area, path } = hand.get();
    const docs = desk.docs();
    const paper = desk.paper();
    const layer = picked && desk.layer(picked.id);
    let out = '';
    if (layer) {
      const ring = sight.ring(docs, layer);
      const box = sight.box(docs, layer.id);
      if (ring) out += loop(ring, 'im-sel');
      else if (box) out += frame(box, layer.kind === 'text' ? TEXT_ROOM : 0, 'im-sel');
    }
    if (area) out += loop(area, 'im-area');
    if (path && path.length > 1 && paper) out += loop(drawnArea(path, paper.w, paper.h, 3 / camera.get().zoom), 'im-area');
    const talked = said();
    if (talked) out += loop(talked, 'im-area');
    if (out === drawn) return;
    drawn = out;
    svg.innerHTML = out;
  };
}
