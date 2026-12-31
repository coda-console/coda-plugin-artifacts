// 已修改（Coda Artifacts）：新增文件。见 vendor/open-artifacts/CHANGES.md。
/**
 * 舞台：一张铺满内容那一块的画布，照镜头取哪一档，一格一格合成、一格一格补。画的是眼前的那一张（裁过、转过、加过边的），多大问 sight.ts。
 *
 * - 档：每边缩 1、2、4、8 倍（裁成很大的一张，接着往粗里翻）。挑合成的一点在屏幕上约占 0.77 到 1.54 点的那一档；最粗的一档整张都合成，一直垫着。
 *   整份文档照档缩了再合成（`scene`）；不缩的那一档和写进文件的一模一样。
 * - 格：256 见方。一格要的原图没到齐就先不画，用粗一档（或已经有的细一档）的那一片垫着，每格只从一处取，半透明的不会叠出两层。
 * - 内容、像素变了：比前后两份合成单子（{@link changedAt}），只重算动了的格；旧的照画，这一批都算好了一起换，不会一半新一半旧。手按着时隔点算，松手补成整的。
 * - 小图没有正好那么大的，像素是缩放出来的，只备眼前那几格碰得到的几块（pieces.ts）。挪到没备过的地方，这一档的单子重做一份；
 *   新来的几块底下本来就是没算过的格，算好的不用重来。
 * - 阴影、高光要看周围有多亮：底下几层照没裁的、缩 8 倍合一份底图（`basesOf`），各档共用。料没到先照这两样是 0 画，不算画全，到了再补；怎么也取不到的一直不算画全。
 *   一张底图要底下好几样，少一样都做不成：没画上的每一层，要的里头有一样确定拿不到就当场说，没有、又还有没到的才接着等。一层归一层，不混着看。
 *   手按着时用按下那一刻的，松手再照新的算；按下时还没有的，到了就用上。
 * - 裁过的：合成完、换颜色之前垫底、切圆角（`finish`）。换了裁法：先用顶着的小图把最粗那一档整个画出来，再补细的，中间不空一下。
 * - 颜色：合成照文件自己的数，贴上去那一下才换成屏幕认得的（color.ts）；一格算好就换好，所以只换动了的那几格。怎么换还没问到就先不画。合成的结果不从画布读回来。
 */
import type { LayersCode, PictureBase, PictureCanvas, PictureDocs, PictureFrame, PicturePlane, PictureScene, SmallPicture } from '@openartifactsai/runtime';
import type { Camera } from './camera.ts';
import { LEVELS, smallOf, TILE, type Layer, type Pieces, type Tile } from './pieces.ts';
import type { Masks } from './masks.ts';
import type { Point, Sight, Size } from './sight.ts';

const CELL = 256;
/** 一帧里算格子最多用这么久，毫秒。 */
const BUDGET_MS = 10;
/** 模糊垫底的料照合成好的取，长边取这么多个点就够糊。 */
const BED = 192;

type Box = [left: number, top: number, right: number, bottom: number];
/** {@link Stage.small} 回的一份：像素、它的一点合眼前的几点，`of` 是哪一份合成单子做的。 */
export interface Sample { k: number; block: SmallPicture; of: number }
/** 叠上去的一层：什么样（`look`）、画得到哪儿。 */
interface Part { look: string; box: Box }
const coverOf = ({ at: [x, y], w, h }: { at: [number, number]; w: number; h: number }): Box => [x, y, x + w, y + h];
/** 原图切成的几块并成一层：哪几块在手上不算变，一格要的那块没到之前本来就不算。 */
function partsOf({ w, h, layers, end }: PictureScene): Part[] {
  const out: Part[] = end ? [{ look: JSON.stringify(end), box: [0, 0, w, h] }] : [];
  for (const layer of layers) {
    const all: Box = [0, 0, w, h];
    if (layer.id === 'photo' && layer.kind === 'pixel') {
      // 只露一块的，露着哪儿变了要重算；切成几块并排放的是同一张蒙版，算一样。
      const look = JSON.stringify(['photo', layer.opacity, layer.blend, layer.mask?.px]);
      if (out.at(-1)?.look !== look) out.push({ look, box: layer.mask ? coverOf(layer.mask) : all });
      continue;
    }
    const part = { look: JSON.stringify(layer), box: all };
    out.push(part);
    const at = layer.kind === 'pixel' ? layer : layer.kind === 'adjust' ? layer.mask : undefined;
    if (at) part.box = coverOf(at);
    if (layer.kind === 'pixel' && layer.shadow) {
      const { blur, dx, dy } = layer.shadow;
      const more = blur * 2 + 2;
      const [left, top, right, bottom] = part.box;
      part.box = [left - more + Math.min(0, dx), top - more + Math.min(0, dy), right + more + Math.max(0, dx), bottom + more + Math.max(0, dy)];
    }
  }
  return out;
}
/** 前后两叠哪儿不一样：多了的、少了的、换了先后的，各占的地方。 */
function changedAt(before: Part[], after: Part[]): Box[] {
  const [was, now] = [new Set(before.map(({ look }) => look)), new Set(after.map(({ look }) => look))];
  const [left, right] = [before.filter(({ look }) => now.has(look)), after.filter(({ look }) => was.has(look))];
  return [
    ...before.filter(({ look }) => !now.has(look)), ...after.filter(({ look }) => !was.has(look)),
    ...left.filter(({ look }, i) => look !== right[i]?.look),
  ].map(({ box }) => box);
}

interface Cell {
  /** 正画着的。 */
  image: HTMLCanvasElement | null;
  /** 算好了、等同一批的。 */
  next: HTMLCanvasElement | null;
  /** 内容变了、像素到了：要重算。 */
  stale: boolean;
  /** 隔点算的，松手要补。 */
  rough: boolean;
  used: number;
  /** 照片是谁的（{@link Pieces.mark}）、底下垫的是哪一份：换了要重算。 */
  mark: string;
}

export interface Showing {
  /** 手还按着。 */
  held?: boolean;
  /** 这一层先不画，像素照取（它的字正画在输入框里）。 */
  hidden?: string | null;
  /** 裁剪那一屏：只画照片和层，不垫底、不切角，也不取最细的那一档（底和框由那一屏自己画）。 */
  bare?: boolean;
  /** 人就要在这一层上拨了：底下几层做底图的料先要来，头一下就看得见。 */
  near?: string | null;
}
export interface Stage {
  /** 换成这一份来画。 */
  show(docs: PictureDocs, how?: Showing): void;
  /** 有像素到了。 */
  arrived(): void;
  /** 那块地方变了大小。 */
  resize(): void;
  /** 眼前的都是最细的、整的了。 */
  settled(): boolean;
  /** 这张图画出来过：眼前每一格都有东西可画，粗一点的也算。换了一张重新算。 */
  painted(): boolean;
  /** 眼前没有等着重算、等着原图的格子，阴影、高光、圈着的几层都画上了：交来的样子已经在屏幕上了（换了裁法先用小图顶着的也算）。 */
  shown(): boolean;
  /**
   * 照这一档合成出来的一块（左上、宽高都照那一档数），和成品一样的才给：测试拿去和别处算的逐点比，打字拿去看那一处多亮。
   * 像素没到齐、蒙版还在路上是 `null`；阴影、高光、圈着的哪一层没画上，碰得到这一块才是 `null`。
   */
  look(n: number, x: number, y: number, w: number, h: number): Uint8ClampedArray | null;
  /**
   * 眼前这一张合成好的隔点取成一小张，长边不超过 `most`；它的一点合眼前的 `k` 点。像素还在路上是 `null`。
   * 阴影、高光、圈着的一层怎么也画不上的（{@link StageHost.failed} 说过了）照没有它们的给：裁剪垫边、找空白照的是人眼前看到的那一张，不是成品。
   * `was`：上回回的那一份。像素和台面都没换就原样还它，不重取；舞台自己不留取过的。
   */
  small(most: number, was?: Sample): Sample | null;
  /** 现在用的哪一档，画过几格。 */
  facts(): { n: number; drawn: number; cells: number };
  /** 页面藏起来了：画布、画好的格子都放掉，只把最粗的一档备着。露回来（`false`）当场用它画，再取细的。 */
  rest(on: boolean): void;
  stop(): void;
}

export interface StageHost {
  canvas: HTMLCanvasElement;
  paper: HTMLElement;
  code: LayersCode;
  pieces: Pieces;
  masks: Pick<Masks, 'of' | 'coming' | 'lost'>;
  sight: Pick<Sight, 'plane' | 'sizeOf' | 'anchor' | 'reach'>;
  camera: Camera;
  /** 最多留几格。 */
  most: number;
  /** 头一回画出来了（{@link Stage.painted}）。 */
  first(): void;
  /** 有人问过 {@link Stage.shown}、答的是还没有：画完了说一声。 */
  drew(): void;
  /** 眼前这一张少了一样，再也补不上：少了什么、为什么。一直少着只说一回。 */
  failed(message: string): void;
}

export function createStage({ canvas, paper, code: { core, base, doc: { layersOf }, scene: { scene: sceneOf, shotAt, keepMasks } }, pieces, masks, sight, camera, most, first, drew, failed }: StageHost): Stage {
  let docs: PictureDocs | null = null;
  let picture: PictureCanvas | null = null;
  let plane: PicturePlane | null = null;
  let held = false;
  let hidden: string | null = null;
  let bare = false;
  /** 刚换了裁法，格子都清了：下一帧先把最粗的一档画满。 */
  let rush = false;
  /** 模糊垫底的料，是照哪一份合成单子做的。 */
  let bed: { from: PictureScene; block: SmallPicture | null; id: number } | null = null;
  let brush: CanvasRenderingContext2D | null = null;
  let space: PredefinedColorSpace = 'srgb';
  /** 阴影、高光的底图，层 → 底图；底下几层没变的，回的还是同一份。 */
  let bases: ReadonlyMap<string, PictureBase> = new Map();
  /** 内容、料变过，底图还没重问。 */
  let unasked = false;
  let near: string | null = null;
  const levels = new Map<number, Map<string, Cell>>();
  const scenes = new Map<number, [PictureScene, unknown]>(); // 档 → 交给合成的那一份；内容或像素变了就作废
  let far: PictureScene | null = null; // 最粗那一档最近排的一份：手按着时不排它，松手还要用
  const views = new Map<number, Box>(); // 档 → 那份单子里缩放着的小图只备了画布上哪一块；没有这样的层就没有这一项
  const parts = new Map<number, Part[]>(); // 档 → 格子是照哪一叠算的：和新的比，看哪几格要重算
  /** 合成单子的号：内容、像素、台面一变就另做一份单子，号也就换了。只记号，不留单子。 */
  const serials = new WeakMap<PictureScene, number>();
  let serial = 0;
  const serialOf = (scene: PictureScene): number => serials.get(scene) ?? (serials.set(scene, serial += 1), serial);
  let frame = 0;
  let clock = 0;
  let drawn = 0;
  let stopped = false;
  let painted = false;
  let resting = false;
  let owed = false; // 答过「还没画完」，画完了要说一声
  let told: string[] = []; // 说过的「少了什么」；补上了、用不着了就忘掉
  /**
   * 最近几帧一共算了多少毫秒、多少个点，每一帧先减半再加：相除就是一个点要多久，手按着时照它定隔几点。
   * 不一格一格记：有的浏览器钟一毫秒才走一格，隔着点算的一格读出来不是 0 就是 1。合起来，一帧最多差一毫秒左右。
   */
  let took = 4;
  let count = CELL ** 2;
  let least = 1;

  const sizeAt = (n: number): [number, number] => [Math.ceil(plane!.w / n), Math.ceil(plane!.h / n)];
  const ratio = (): number => canvas.ownerDocument.defaultView!.devicePixelRatio || 1;
  const levelNow = (): number => {
    const dots = camera.get().zoom * ratio();
    return Math.min(pieces.coarse(), Math.max(least, [...LEVELS].reverse().find((n) => dots * n < 1.54) ?? 1));
  };
  const cellAt = (n: number, x: number, y: number): Cell => {
    if (!levels.has(n)) levels.set(n, new Map());
    const level = levels.get(n)!;
    const key = `${x},${y}`;
    if (!level.has(key)) level.set(key, { image: null, next: null, stale: true, rough: false, used: 0, mark: '' });
    return level.get(key)!;
  };
  /** 画布上的一块要哪几块照片。照片的格子从四边以内那一块的左上角数起；整块在加的边上的，一块也不要。 */
  function tilesOf(n: number, x: number, y: number, w: number, h: number): Tile[] {
    const [left, top, across, down] = shotAt(plane!, n);
    const range = (from: number, long: number, most: number): [number, number] => [Math.max(0, Math.floor(from / TILE)), Math.ceil(Math.min(from + long, most) / TILE)];
    const [[l, r], [t, b]] = [range(x - left, w, across), range(y - top, h, down)];
    const out: Tile[] = [];
    for (let v = t; v < b; v++) for (let u = l; u < r; u++) out.push([u, v]);
    return out;
  }
  const cellTiles = (n: number, x: number, y: number): Tile[] => {
    const [W, H] = sizeAt(n);
    return tilesOf(n, x * CELL, y * CELL, Math.min(CELL, W - x * CELL), Math.min(CELL, H - y * CELL));
  };
  /** 一格要的到了没有：怎么换颜色，和原图。原图藏着的不用等。 */
  const fed = (n: number, x: number, y: number): boolean => {
    // 圈的蒙版还在路上：旧的照画，不闪一下没圈着的样子。
    if (!pieces.color() || masks.coming(docs!) || under(n) === undefined) return false;
    if ((docs!.get('layers/photo') as { hidden?: true } | undefined)?.hidden && !frameNow()?.box) return true; // 有框的还要取：JPG 底下那张白纸照照片的形状铺
    return cellTiles(n, x, y).every((tile) => pieces.has(n, tile));
  };
  const frameNow = (): PictureFrame | undefined => docs!.get('frame') as PictureFrame | undefined;
  /** 空着的地方垫什么。`null` 不垫（JPG 垫白），`undefined` 还没到。 */
  function under(n: number): readonly number[] | SmallPicture | null | undefined {
    const fill = bare ? undefined : sceneAt(n)[0].end?.fill;
    if (!fill) return null;
    if (fill !== 'blur') return pieces.ground(fill);
    if (bed && held) return bed.block;
    const coarse = pieces.coarse();
    const [scene, get] = sceneAt(coarse);
    if (bed?.from === scene) return bed.block;
    const [x, y, w, h] = shotAt(plane!, coarse);
    if (!tilesOf(coarse, x, y, w, h).every((tile) => pieces.has(coarse, tile))) return bed ? bed.block : undefined;
    const step = Math.max(1, Math.floor(Math.max(w, h) / BED));
    const [cols, rows] = [Math.ceil(w / step), Math.ceil(h / step)];
    core.ready(scene, get, x, y, cols, rows, step);
    const block = core.soft(core.render(scene, get, x, y, cols, rows, step), cols, rows);
    bed = { from: scene, block, id: bed && same(bed.block, block) ? bed.id : (bed?.id ?? 0) + 1 };
    return block;
  }
  const same = (a: SmallPicture | null, b: SmallPicture | null): boolean => a === b || (a !== null && b !== null && a.w === b.w && a.h === b.h && a.data.every((v, i) => v === b.data[i]));
  const markAt = (n: number): string => {
    const soft = !bare && under(n) !== null && sceneAt(n)[0].end?.fill === 'blur';
    return `${pieces.mark(n)}${soft ? ` 垫 ${bed?.id ?? 0}` : ''}`;
  };
  function basesNow(): ReadonlyMap<string, PictureBase> {
    if (!unasked) return bases;
    unasked = false;
    if (!held) bases = base.basesOf(docs!, { pieceOf: pieces.low, maskOf: masks.of, was: bases });
    else if (base.needing(docs!).some(({ id }) => !bases.has(id))) bases = new Map([...base.basesOf(docs!, { pieceOf: pieces.low, maskOf: masks.of, was: bases }), ...bases]);
    return bases;
  }
  /** 底图里有它：看得见的照片、字、小图。 */
  const solid = ({ kind, hidden: off }: Layer): boolean => kind !== 'adjust' && !off;
  /** 做底图的料先要来：真要用的，和人就要拨的那一层底下的。 */
  function feed(): void {
    const all = layersOf(docs!) as Layer[];
    const last = base.needing(docs!).at(-1)?.id;
    const top = Math.max(...[near, last].map((id) => all.findIndex((layer) => layer.id === id)));
    const under = all.slice(0, Math.max(0, top)).filter(solid);
    pieces.basing(under.some(({ kind }) => kind === 'photo'));
    for (const layer of under) if (layer.kind !== 'photo') pieces.low(layer);
  }
  /** 有一层的阴影、高光没画上：眼前的还不是交来的样子，料再也不会来了的也一样。 */
  const lacking = (n: number): boolean => sceneAt(n)[0].lacks !== undefined;
  /** 没画上的那几层，各自底下是哪几层（它的底图照这些做，看得见的圈也在里面）。从下往上；都画上了是空的。 */
  function beneath(n: number): Layer[][] {
    const { lacks } = sceneAt(n)[0];
    if (!lacks) return [];
    const all = layersOf(docs!) as Layer[];
    return lacks.map((id) => all.slice(0, all.findIndex((layer) => layer.id === id)));
  }
  /** 底下是这几层的那张底图做不成了：为什么。要什么照 base.mjs 的：照片整张、字和小图认准的那一份、按像素存的圈的蒙版。还等得到、都到了是 `null`。 */
  const doomed = (under: Layer[]): string | null => under.filter(solid).map(pieces.lowLost).find((one) => one !== null) ?? masks.lost(docs!, under);
  /** 有一层没画上、还等得到。蒙版还在路上的问 `masks.coming`。 */
  const awaiting = (n: number): boolean => beneath(n).some((under) => doomed(under) === null && under.filter(solid).some(pieces.lowComing));
  /** 有一层没画上的再也做不成了：说一声，别的层还在等也不耽误。料取不到、眼前这张又用不着的，不说。 */
  function tell(n: number): void {
    const dark = beneath(n).map(doomed).find((one) => one !== null) ?? null;
    const ring = masks.lost(docs!);
    const now = [...(dark === null ? [] : [`阴影、高光画不出来：${dark}`]), ...(ring === null ? [] : [`圈着的一块画不出来：${ring}`])];
    for (const one of now) if (!told.includes(one)) failed(one);
    told = now;
  }
  /**
   * 照 `n` 这一档的这一块，碰不碰得到没画上的东西。
   * 不用往外多放：底图没有半张的。底下少一样，上面要底图的层整张都不做（它自己也在 `lacks` 里，照它占的地方算）；做出来的底图就是整的，
   * 不会因为别处少了东西而差。糊开的只有模糊垫底，在 {@link Stage.look} 里另看。
   */
  function holey(n: number, [l, t, r, b]: Box): boolean {
    const meets = (box: Box | null): boolean => box === null || (l < box[2] && t < box[3] && r > box[0] && b > box[1]);
    const { layers, lacks = [] } = sceneAt(n)[0];
    // 少了底图的层还在单子里，蒙版带着占哪一块（羽化算在里面）；没圈的占整张。
    if (layers.some((one) => one.kind === 'adjust' && lacks.includes(one.id) && meets(one.mask ? coverOf(one.mask) : null))) return true;
    // 蒙版拿不到的层不在单子里，照它最多画到哪算。
    return (layersOf(docs!) as Layer[]).some((layer) => masks.lost(docs!, [layer]) !== null && meets(sight.reach(docs!, layer, n)));
  }
  /** 眼前那几格合起来是画布上哪一块；最粗的一档整张都要。 */
  function viewAt(n: number): Box {
    const [W, H] = sizeAt(n);
    if (n === pieces.coarse()) return [0, 0, W, H];
    const [[l, r], [t, b]] = rangeAt(n);
    return [l * CELL, t * CELL, Math.min(W, r * CELL), Math.min(H, b * CELL)];
  }
  const holds = (one: Box | undefined, [l, t, r, b]: Box): boolean => one === undefined || (l >= one[0] && t >= one[1] && r <= one[2] && b <= one[3]);
  /** `see`：眼前以外还要画布上的哪一块。 */
  function sceneAt(n: number, see: Box = viewAt(n)): [PictureScene, unknown] {
    if (!holds(views.get(n), see)) scenes.delete(n);
    if (!scenes.has(n)) {
      views.delete(n);
      // 照裁过的样子画；字、小图挪到哪，照不缩时的大小定。
      // 问一层多大时，交来的是文档里的那一份，不带编号：认回去。
      const named = (one: unknown): Layer => ({ ...one as Layer, id: [...docs!].find(([, layer]) => layer === one)![0].slice('layers/'.length) });
      const sizeOf = (one: unknown): Size | null => {
        const layer = named(one);
        if (!pieces.held(layer)?.same) pieces.of(n, layer); // 不知道多大就画不了，也就没人去要它：这里先要
        return sight.sizeOf(layer);
      };
      const how = { n, framed: true, sizeOf, bases: basesNow(), maskOf: masks.of, pieceOf(layer: Layer) {
        const from = layer.kind === 'picture' ? sight.anchor(docs!, layer)! : null; // 画不出来的问不到这里
        const [x, y] = from ? from.map((one) => Math.round(one / n)) as [number, number] : [0, 0];
        const piece = pieces.of(n, layer, from ? { see: [see[0] - x, see[1] - y, see[2] - x, see[3] - y], held } : {});
        if (from && Array.isArray(piece)) views.set(n, see);
        return layer.id === hidden ? null : piece;
      } };
      const made = sceneOf(docs!, how);
      if (bare) delete made[0].end;
      scenes.set(n, made);
      if (n === pieces.coarse()) far = made[0];
      const now = partsOf(made[0]);
      for (const [left, top, right, bottom] of changedAt(parts.get(n) ?? [], now)) {
        for (const [key, cell] of levels.get(n) ?? []) {
          const [x, y] = key.split(',').map((one) => Number(one) * CELL) as [number, number];
          if (x < right && y < bottom && x + CELL > left && y + CELL > top) cell.stale = true;
        }
      }
      parts.set(n, now);
    }
    return scenes.get(n)!;
  }

  /* ---- 算一格 ---- */

  /** 一格隔 `step` 点算，横竖各几个点。 */
  function gridOf(n: number, x: number, y: number, step: number): [number, number] {
    const [W, H] = sizeAt(n);
    return [Math.ceil(Math.min(CELL, W - x * CELL) / step), Math.ceil(Math.min(CELL, H - y * CELL) / step)];
  }
  function compose(n: number, x: number, y: number, cell: Cell, step: number): void {
    const [cols, rows] = gridOf(n, x, y, step);
    const [scene, get] = sceneAt(n);
    core.ready(scene, get, x * CELL, y * CELL, cols, rows, step); // 圈的蒙版只算头一回，不算在用时里
    const began = performance.now();
    const color = pieces.color()!;
    const view = { x: x * CELL, y: y * CELL, w: cols, h: rows, step };
    const pixels = color.paint(core.finish(core.render(scene, get, view.x, view.y, cols, rows, step), view, scene, under(n) ?? null));
    took += performance.now() - began;
    count += cols * rows;
    const image = canvas.ownerDocument.createElement('canvas');
    image.width = cols;
    image.height = rows;
    image.getContext('2d', { colorSpace: color.space })!.putImageData(new ImageData(pixels, cols, rows, { colorSpace: color.space }), 0, 0);
    cell.stale = false;
    cell.mark = markAt(n);
    cell.rough = step > 1;
    if (cell.image) cell.next = image;
    else cell.image = image;
    drawn += 1;
  }
  const cornersNow = (): [Point, Point] => [camera.fromScreen([0, 0]), camera.fromScreen([canvas.clientWidth, canvas.clientHeight])];
  /** 眼前的是横着哪几格、竖着哪几格。 */
  function rangeAt(n: number): [across: [number, number], down: [number, number]] {
    const side = CELL * n;
    const [near, end] = cornersNow();
    const [W, H] = sizeAt(n);
    const range = (i: 0 | 1, count: number): [number, number] => [Math.max(0, Math.floor(near[i] / side)), Math.min(Math.ceil(count / CELL), Math.ceil(end[i] / side))];
    return [range(0, W), range(1, H)];
  }
  /** 眼前的几格，中间的在前。 */
  function around(n: number): [number, number][] {
    const side = CELL * n;
    const [near, end] = cornersNow();
    const [[left, right], [top, bottom]] = rangeAt(n);
    const out: [number, number][] = [];
    for (let v = top; v < bottom; v++) for (let u = left; u < right; u++) out.push([u, v]);
    const middle = [(near[0] + end[0]) / 2, (near[1] + end[1]) / 2] as const;
    const far = ([u, v]: [number, number]): number => Math.hypot((u + 0.5) * side - middle[0], (v + 0.5) * side - middle[1]);
    return out.sort((a, b) => far(a) - far(b));
  }
  function everywhere(n: number): [number, number][] {
    const [W, H] = sizeAt(n);
    return Array.from({ length: Math.ceil(W / CELL) * Math.ceil(H / CELL) }, (_, i) => [i % Math.ceil(W / CELL), Math.floor(i / Math.ceil(W / CELL))]);
  }
  /** 要算的，先后就是次序：眼前的那一档，再是垫底的。手按着时只管眼前。 */
  function todo(n: number): { n: number; x: number; y: number; cell: Cell }[] {
    const coarse = pieces.coarse();
    sceneAt(n);
    if (!held) sceneAt(coarse);
    const all = [...around(n).map(([x, y]) => ({ n, x, y })), ...(coarse === n || held ? [] : everywhere(coarse).map(([x, y]) => ({ n: coarse, x, y })))];
    const marks = new Map([n, coarse].map((level) => [level, held && level !== n ? '' : markAt(level)]));
    return all.map((one) => ({ ...one, cell: cellAt(one.n, one.x, one.y) })).filter(({ n: level, x, y, cell }) => (cell.stale || cell.mark !== marks.get(level) || (cell.rough && !held)) && fed(level, x, y));
  }

  /* ---- 画到屏幕上 ---- */

  /** 这一格从哪张图上取：自己的；细一档四格都有的；粗的那一片。 */
  function put(n: number, x: number, y: number, edge: (u: number, v: number) => [number, number]): void {
    const cell = levels.get(n)?.get(`${x},${y}`);
    const [W, H] = sizeAt(n);
    const [w, h] = [Math.min(CELL, W - x * CELL), Math.min(CELL, H - y * CELL)];
    const [[l, t], [r, b]] = [edge(x * CELL * n, y * CELL * n), edge((x * CELL + w) * n, (y * CELL + h) * n)];
    if (r <= l || b <= t) return;
    if (cell?.image) {
      cell.used = clock;
      brush!.drawImage(cell.image, l, t, r - l, b - t);
      return;
    }
    const finer = n > 1 ? levels.get(n / 2) : undefined;
    const four = finer && ([[0, 0], [1, 0], [0, 1], [1, 1]] as const).map(([i, j]) => [x * 2 + i, y * 2 + j] as const).filter(([u, v]) => u * CELL < sizeAt(n / 2)[0] && v * CELL < sizeAt(n / 2)[1]);
    if (four && four.every(([u, v]) => finer.get(`${u},${v}`)?.image)) {
      for (const [u, v] of four) put(n / 2, u, v, edge);
      return;
    }
    for (let up = n * 2; up <= pieces.coarse(); up *= 2) {
      const k = up / n;
      const under = levels.get(up)?.get(`${Math.floor(x / k)},${Math.floor(y / k)}`);
      if (!under?.image) continue;
      under.used = clock;
      const scale = under.image.width / Math.min(CELL, sizeAt(up)[0] - Math.floor(x / k) * CELL); // 隔点算的那张小一些
      const [sx, sy] = [((x % k) * CELL) / k, ((y % k) * CELL) / k];
      const [sw, sh] = [Math.min(w / k, under.image.width / scale - sx), Math.min(h / k, under.image.height / scale - sy)];
      if (sw > 0 && sh > 0) brush!.drawImage(under.image, sx * scale, sy * scale, sw * scale, sh * scale, l, t, r - l, b - t);
      return;
    }
  }
  function present(n: number): void {
    const dots = ratio();
    const [W, H] = [plane!.w, plane!.h];
    // 每条边先落到整点上再画：相邻两格共用同一条边，不露缝。
    const edge = (u: number, v: number): [number, number] => {
      const [x, y] = camera.toScreen([Math.min(u, W), Math.min(v, H)]);
      return [Math.round(x * dots), Math.round(y * dots)];
    };
    const [[l, t], [r, b]] = [edge(0, 0), edge(W, H)];
    Object.assign(paper.style, { left: `${l / dots}px`, top: `${t / dots}px`, width: `${(r - l) / dots}px`, height: `${(b - t) / dots}px` });
    brush!.clearRect(0, 0, canvas.width, canvas.height);
    brush!.imageSmoothingEnabled = true;
    brush!.imageSmoothingQuality = 'medium';
    for (const [u, v] of around(n)) put(n, u, v, edge);
    canvas.dataset.imageDrawn = String(drawn);
  }

  /** 眼前每一格都有自己的，或粗一档的。 */
  const full = (n: number): boolean => around(n).every(([x, y]) => LEVELS.some((up) => up >= n && levels.get(up)?.get(`${Math.floor((x * n) / up)},${Math.floor((y * n) / up)}`)?.image));

  /* ---- 一帧 ---- */

  function ask(n: number): void {
    const tilesFor = (level: number, cells: [number, number][]): Tile[] => {
      const out = new Map<string, Tile>();
      for (const [x, y] of cells) {
        for (const tile of cellTiles(level, x, y)) out.set(tile.join(), tile);
      }
      return [...out.values()];
    };
    const coarse = pieces.coarse();
    pieces.want(coarse, tilesFor(coarse, everywhere(coarse)));
    for (const level of LEVELS) {
      if (level === coarse) continue;
      if (level !== n) scenes.delete(level); // 它拿着那一档的像素，不用了就放手；再用到时照那时的重做，和 `parts` 比
      pieces.want(level, level === n ? tilesFor(n, around(n)) : []);
    }
  }
  function trim(n: number): void {
    const coarse = pieces.coarse();
    const all = [...levels].filter(([level]) => level !== coarse).flatMap(([level, cells]) => [...cells].map(([key, cell]) => ({ level, key, cell })));
    if (all.length <= most) return;
    const near = new Set(around(n).map((at) => at.join()));
    all.filter(({ level, key }) => level !== n || !near.has(key)).sort((a, b) => a.cell.used - b.cell.used).slice(0, all.length - most).forEach(({ level, key }) => levels.get(level)!.delete(key));
  }
  function tick(): void {
    frame = 0;
    if (stopped || !docs || !picture || canvas.width === 0) return;
    clock += 1;
    // 刚换了裁法：这一帧只画最粗的，一次画满。拨着尺子每一帧都是新裁法，别为每一格度数去要一回照片。
    const filling = rush && pieces.color() !== undefined;
    const n = filling ? pieces.coarse() : levelNow();
    if (!rush || !held) ask(levelNow());
    if (!brush) return; // 还不知道开哪一种画布，原图先取着
    const woke = performance.now();
    const list = todo(n);
    const began = performance.now();
    // 手按着：这一帧就得全跟上，隔点算到 24 毫秒里算得完；备料（缩放着的小图一帧一份）用掉的也算在里面。
    const points = (step: number): number => list.reduce((sum, { n: level, x, y }) => { const [cols, rows] = gridOf(level, x, y, step); return sum + cols * rows; }, 0);
    const step = held || filling ? [1, 2, 4].find((one) => (took / count) * points(one) <= 24 - (began - woke)) ?? 4 : 1;
    if (list.length > 0) [took, count] = [took / 2, count / 2];
    let done = 0;
    for (const { n: level, x, y, cell } of list) {
      if (!held && !filling && done > 0 && performance.now() - began > BUDGET_MS) break;
      compose(level, x, y, cell, step);
      done += 1;
    }
    // 圈一改就是另一份蒙版，旧的没人再要。没有要算的那一帧不收：只挪画面时单子可能一份都没排。
    if (done > 0 && done === list.length) keepMasks([...scenes.values()].map(([doc]) => doc).concat(far ?? []));
    // 眼前这一档还有旧的没算完，就先都不换。
    if (!list.slice(done).some((one) => one.n === n && one.cell.image)) {
      for (const cells of levels.values()) for (const cell of cells.values()) if (cell.next) [cell.image, cell.next] = [cell.next, null];
    }
    present(n);
    trim(n);
    if (filling && (list.length > 0 || full(n))) rush = false;
    if (done < list.length || filling) soon();
    if (!painted && full(n)) {
      painted = true;
      first();
    }
    if (owed && whole()) {
      owed = false;
      drew();
    }
    tell(n);
  }
  function whole(): boolean {
    if (resting || frame !== 0 || docs === null || picture === null) return false;
    const n = levelNow();
    if (todo(n).some((one) => one.n === n) || lacking(n) || masks.coming(docs) || masks.lost(docs) !== null) return false;
    // 这一档的原图还在路上：屏幕上是别的档、从前的样子。
    return !around(n).some(([x, y]) => (cellAt(n, x, y).stale || cellAt(n, x, y).mark !== markAt(n)) && cellTiles(n, x, y).some((tile) => pieces.coming(n, tile)));
  }
  /** 藏着时跟上最新的：最粗一档的原图、换了样的字和小图先取来，露回来第一眼就是新的。 */
  function ready(): void {
    if (!docs || !picture) return;
    ask(pieces.coarse());
    sceneAt(pieces.coarse());
    scenes.clear();
  }
  const soon = (): void => {
    if (resting) ready();
    else if (frame === 0 && !stopped) frame = requestAnimationFrame(tick);
  };
  /** 画布占的内存浏览器不一定当场收：来回换几张大图会越攒越多，自己缩成零。 */
  function free(): void {
    cancelAnimationFrame(frame);
    frame = 0;
    for (const level of levels.values()) for (const { image, next } of level.values()) for (const one of [image, next]) if (one) one.width = one.height = 0;
    canvas.width = canvas.height = 0;
    for (const kept of [levels, scenes, parts]) kept.clear();
    bed = null;
  }
  function resize(): void {
    if (resting) return;
    const dots = ratio();
    const [w, h] = [Math.round(canvas.clientWidth * dots), Math.round(canvas.clientHeight * dots)];
    if (canvas.width !== w || canvas.height !== h) {
      canvas.width = w;
      canvas.height = h;
      if (brush) tick(); // 改大小会清空：当场补上，不闪一下
    }
    soon();
  }
  /** 照这张图的颜色开画布。开的时候定了就改不了：换颜色就换一张。还不知道的先不开、不换，知道了再叫一次。 */
  function open(): void {
    const wanted = pieces.color()?.space;
    if (!wanted || (brush && wanted === space)) return;
    space = wanted;
    if (brush) {
      const fresh = canvas.cloneNode(false) as HTMLCanvasElement;
      canvas.replaceWith(fresh);
      canvas = fresh;
    }
    brush = canvas.getContext('2d', { colorSpace: space });
    resize();
  }
  const offCamera = camera.subscribe(soon);

  return {
    show(next, { held: now = false, hidden: without = null, bare: alone = false, near: upon = null } = {}) {
      const was = without === hidden && alone === bare ? docs : null;
      hidden = without;
      if (alone !== bare) parts.clear();
      bare = alone;
      const released = held && !now;
      if (now && !held && docs) basesNow(); // 按下那一刻的：换上手里试着的之前先做好
      held = now;
      if (released) unasked = true;
      if (next === was) {
        if (upon !== near) {
          near = upon;
          feed();
        }
        if (!released) return;
        scenes.clear(); // 手按着时没去要的（画得很大的小图），照着重排这一份才有人要
        return soon();
      }
      docs = next;
      near = upon;
      unasked = true;
      const size = next.get('canvas') as PictureCanvas;
      const had = plane;
      const has = (plane = sight.plane(next));
      const fresh = picture?.src !== size.src;
      pieces.picture(size, next.get('frame') as PictureFrame | undefined, has);
      least = bare ? Math.min(pieces.coarse(), smallOf(size.w, size.h)) : 1;
      if (fresh) {
        picture = size;
        painted = false;
        bed = null;
        bases = new Map();
        levels.clear();
        scenes.clear();
        parts.clear();
        open();
        resize();
      } else {
        picture = size;
        scenes.clear();
        // 眼前的那一张换了大小、照片换了取法：格子是照原来那么大切的，对不上。
        if (had && had !== has && (had.w !== has.w || had.h !== has.h || had.key !== has.key || String(had.shot) !== String(has.shot))) {
          for (const kept of [levels, parts]) kept.clear();
          rush = true;
        }
      }
      feed();
      soon();
    },
    arrived() {
      if (!docs) return;
      open();
      scenes.clear();
      unasked = true;
      soon();
    },
    resize,
    shown() {
      const yes = whole();
      owed = !yes;
      return yes;
    },
    painted: () => painted,
    settled: () => !resting && frame === 0 && docs !== null && picture !== null && todo(levelNow()).length === 0 && pieces.settled() && !masks.coming(docs),
    look(n, x, y, w, h) {
      if (!docs || !picture) return null;
      const [W, H] = sizeAt(n);
      if (!tilesOf(n, x, y, Math.min(w, W - x), Math.min(h, H - y)).every((tile) => pieces.has(n, tile)) || under(n) === undefined || masks.coming(docs) || holey(n, [x, y, x + w, y + h])) return null;
      const now = viewAt(n);
      const [scene, get] = sceneAt(n, [Math.min(now[0], x), Math.min(now[1], y), Math.max(now[2], x + w), Math.max(now[3], y + h)]);
      const pixels = core.render(scene, get, x, y, w, h, 1);
      // 模糊垫底照整张合成的糊出来：哪儿少了东西，透得出垫底的点都跟着差。
      if (scene.end?.fill === 'blur' && (lacking(n) || masks.lost(docs) !== null) && pixels.some((value, i) => i % 4 === 3 && value < 255)) return null;
      return core.finish(pixels, { x, y, w, h }, scene, under(n) ?? null);
    },
    small(most, was) {
      if (!docs || !picture || !pieces.color()) return null;
      const n = pieces.coarse();
      const [w, h] = sizeAt(n);
      if (!tilesOf(n, 0, 0, w, h).every((tile) => pieces.has(n, tile)) || awaiting(n) || masks.coming(docs)) return null;
      const step = Math.max(1, Math.ceil(Math.max(w, h) / most));
      const [cols, rows] = [Math.ceil(w / step), Math.ceil(h / step)];
      const [scene, get] = sceneAt(n);
      const of = serialOf(scene);
      if (was?.of === of) return was;
      core.ready(scene, get, 0, 0, cols, rows, step);
      return { k: n * step, of, block: { w: cols, h: rows, data: core.render(scene, get, 0, 0, cols, rows, step) } };
    },
    facts: () => ({ n: docs ? levelNow() : 0, drawn, cells: [...levels.values()].reduce((sum, one) => sum + one.size, 0) }),
    rest(on) {
      if (on === resting) return;
      resting = on;
      pieces.rest(on);
      if (!on) return resize();
      free();
      painted = false;
      soon();
    },
    stop() {
      stopped = true;
      offCamera();
      free();
      bases = new Map();
      docs = picture = null;
    },
  };
}
