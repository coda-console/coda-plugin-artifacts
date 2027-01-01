// 已修改（Coda Artifacts）：新增文件。见 vendor/open-artifacts/CHANGES.md。
/** 盖在画面上的描边：选中的框和它的四个角、正打着字的那一处、圈好的一块、正开着的那条批注说的那一块。 */
import type { Desk } from './desk.ts';
import type { PictureDocs } from '@openartifactsai/runtime';
import type { Layer } from './pieces.ts';
import type { Rims } from './rims.ts';
import { layerIn, tied, type Bounds, type Loop, type Point } from './sight.ts';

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

/** `mending`：正改着圈，那一圈 area-draw.ts 画。 */
export function createOutline(svg: SVGSVGElement, desk: Desk, rims: Pick<Rims, 'layer' | 'loop'>, mending: () => boolean, said: () => Loop | null, typed: () => Bounds | null, more: () => { ids: readonly string[]; look: string }[]): () => void {
  let drawn = '';
  const { sight, camera, hand } = desk;
  const pointsOf = (points: readonly Point[]): string => points.map((point) => camera.toScreen(point).map((one) => one.toFixed(1)).join()).join(' ');
  /** 几圈一起描；还在路上的（`null`）先不描，到了会再来。 */
  const loops = (rings: readonly Point[][] | null, look: string): string => {
    const [only, more] = rings ?? [];
    if (!only) return '';
    if (!more) return `<polygon class="im-back" points="${pointsOf(only)}"/><polygon class="${look}" points="${pointsOf(only)}"/>`;
    const line = rings!.map((ring) => `M${pointsOf(ring)}Z`).join('');
    return `<path class="im-back" d="${line}"/><path class="${look}" d="${line}"/>`;
  };
  /** 占着的就是圈着的那一块的，描那一圈；有自己框的描框，露着哪儿画面上看得见，不另描。 */
  const ofLayer = (from: PictureDocs, layer: Layer, look: string): string | null => (tied(layer) ? loops(rims.layer(from, layer), look) : null);
  const frame = (box: Bounds, out: number, look: string): string => {
    const [x, y, r, b] = camera.boxToScreen(box);
    const at = `x="${(x - out).toFixed(1)}" y="${(y - out).toFixed(1)}" width="${(r - x + 2 * out).toFixed(1)}" height="${(b - y + 2 * out).toFixed(1)}" rx="${out ? 5 : 0}"`;
    return `<rect class="im-back" ${at}/><rect class="${look}" ${at}/>`;
  };
  return () => {
    const { picked, area, tool } = hand.get();
    const docs = desk.docs();
    const layer = picked && desk.layer(picked.id);
    const typing = typed();
    let out = '';
    for (const { ids, look } of more()) {
      for (const id of ids) {
        // 旧版本里没有的那几层，照现在的地方描，画在眼前的那一张上。
        const from = desk.layer(id) ? docs : cropped(desk.layers.docs(), docs);
        const found = desk.layer(id) ?? layerIn(from, id);
        const ring = found && ofLayer(from, found, look);
        const box = found && sight.box(from, id);
        if (ring !== null) out += ring;
        else if (box) out += frame(box, found.kind === 'text' ? TEXT_ROOM : 0, look);
      }
    }
    if (typing) out += frame(typing, TEXT_ROOM, 'im-sel');
    else if (layer && !desk.trial()?.held && !mending()) {
      const ring = ofLayer(docs, layer, 'im-sel');
      const box = sight.box(docs, layer.id);
      if (ring !== null) out += ring;
      else if (box) out += frame(box, layer.kind === 'text' ? TEXT_ROOM : 0, 'im-sel');
      for (const [x, y] of cornersOf(desk, layer.id) ?? []) out += `<rect class="im-grab" x="${(x - GRAB / 2).toFixed(1)}" y="${(y - GRAB / 2).toFixed(1)}" width="${GRAB}" height="${GRAB}" rx="2"/>`;
    }
    // 拿着「圈一块」的时候，手上那一圈 area-draw.ts 画。
    if (area && tool !== 'area') out += loops(rims.loop(docs, area), 'im-area');
    const about = said();
    if (about) out += loops(rims.loop(docs, about), 'im-area');
    if (out === drawn) return;
    drawn = out;
    svg.innerHTML = out;
  };
}
