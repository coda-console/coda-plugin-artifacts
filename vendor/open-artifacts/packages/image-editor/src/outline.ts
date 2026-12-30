// 已修改（Coda Artifacts）：新增文件。见 vendor/open-artifacts/CHANGES.md。
/** 盖在画面上的描边：选中的框和它的四个角、正打着字的那一处、正圈着的和圈好的一块、正开着的那条批注说的那一块。 */
import type { Desk } from './desk.ts';
import type { PictureDocs } from '@openartifactsai/runtime';
import { drawnArea, layerIn, type Bounds, type Point } from './sight.ts';

/** 字的框往外让开一点，不压着笔画。 */
const TEXT_ROOM = 6;

const GRAB = 9;

/** 能拉大小的那一层的四个角，屏幕上的，从左上顺时针。 */
export function cornersOf(desk: Desk, id: string): [Point, Point, Point, Point] | null {
  const box = desk.movable(id) ? desk.sight.box(desk.docs(), id) : null;
  if (!box) return null;
  const at = desk.camera.boxToScreen(box);
  const out = desk.layer(id)!.kind === 'text' ? TEXT_ROOM : 0;
  const [l, t, r, b] = [at[0] - out, at[1] - out, at[2] + out, at[3] + out];
  return [[l, t], [r, t], [r, b], [l, b]];
}

/** 这几层，照那一份的裁法看。 */
function cropped(layers: PictureDocs, like: PictureDocs): PictureDocs {
  const out = new Map(layers);
  const frame = like.get('frame');
  if (frame) out.set('frame', frame);
  else out.delete('frame');
  return out.set('canvas', like.get('canvas')!);
}

export function createOutline(svg: SVGSVGElement, desk: Desk, said: () => Point[] | null, typed: () => Bounds | null, more: () => { ids: readonly string[]; look: string }[]): () => void {
  let drawn = '';
  const { sight, camera, hand } = desk;
  const loop = (points: readonly Point[], look: string): string => {
    const line = points.map((point) => camera.toScreen(point).map((one) => one.toFixed(1)).join()).join(' ');
    return `<polygon class="im-back" points="${line}"/><polygon class="${look}" points="${line}"/>`;
  };
  const frame = (box: Bounds, out: number, look: string): string => {
    const [x, y, r, b] = camera.boxToScreen(box);
    const at = `x="${(x - out).toFixed(1)}" y="${(y - out).toFixed(1)}" width="${(r - x + 2 * out).toFixed(1)}" height="${(b - y + 2 * out).toFixed(1)}" rx="${out ? 5 : 0}"`;
    return `<rect class="im-back" ${at}/><rect class="${look}" ${at}/>`;
  };
  return () => {
    const { picked, area, path } = hand.get();
    const docs = desk.docs();
    const plane = desk.plane();
    const layer = picked && desk.layer(picked.id);
    const typing = typed();
    let out = '';
    for (const { ids, look } of more()) {
      for (const id of ids) {
        // 旧版本里没有的那几层，照现在的地方描，画在眼前的那一张上。
        const from = desk.layer(id) ? docs : cropped(desk.layers.docs(), docs);
        const found = desk.layer(id) ?? layerIn(from, id);
        const ring = found && sight.ring(from, found);
        const box = found && sight.box(from, id);
        if (ring) out += loop(ring, look);
        else if (box) out += frame(box, found.kind === 'text' ? TEXT_ROOM : 0, look);
      }
    }
    if (typing) out += frame(typing, TEXT_ROOM, 'im-sel');
    else if (layer && !desk.trial()?.held) {
      const ring = sight.ring(docs, layer);
      const box = sight.box(docs, layer.id);
      if (ring) out += loop(ring, 'im-sel');
      else if (box) out += frame(box, layer.kind === 'text' ? TEXT_ROOM : 0, 'im-sel');
      for (const [x, y] of cornersOf(desk, layer.id) ?? []) out += `<rect class="im-grab" x="${(x - GRAB / 2).toFixed(1)}" y="${(y - GRAB / 2).toFixed(1)}" width="${GRAB}" height="${GRAB}" rx="2"/>`;
    }
    const ring = area && sight.loop(docs, area);
    if (ring) out += loop(ring, 'im-area');
    if (path && path.length > 1 && plane) out += loop(drawnArea(path, plane.w, plane.h, 3 / camera.get().zoom), 'im-area');
    const about = said();
    const talked = about && sight.loop(docs, about);
    if (talked) out += loop(talked, 'im-area');
    if (out === drawn) return;
    drawn = out;
    svg.innerHTML = out;
  };
}
