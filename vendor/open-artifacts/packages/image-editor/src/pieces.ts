// 已修改（Coda Artifacts）：新增文件。见 vendor/open-artifacts/CHANGES.md。
/**
 * 合成要用的像素：原图切成的块、画好的字、缩好的小图。都由后台算，这里管要哪些、先要哪些、留多少。
 *
 * - 分档：每边缩 1、2、4、8 倍；裁成的那一张很大时接着往粗里翻倍。最粗的一档整张都要，一直留着：细的没到之前先看它。
 * - 裁过、转过、拉正过的，要的是裁好的那一块（四边以内）切成的格子，后台取样；另留一份没裁的小图（{@link SMALL}）：
 *   换了裁法、裁好的还没到，就拿小图在这里先取一份最粗的顶着，到了再换。
 * - 框伸到照片外面、拉正以后有空角：整块落在照片外的不问后台，当它到了（画出来就是空的）。
 * - 一档一次只问一趟，每趟几块，回来了再照那时最想要的问：画面挪得快，早先想要的多半不用了。
 * - 字的光晕合成时现算（`scene`），这里要的字都不带；光晕的颜色照这张图的色彩空间换过，跟字一起要来，换了颜色、新的没到之前不带。
 * - 色彩配置既不是 sRGB 也不是 P3 的图，换给屏幕看要查的表也从这里要：没到之前什么都不画，免得先偏色再变回来；要不到就说一句、照 sRGB。
 * - 字和小图换了样，新的没到之前先用手上那份，大小不一样就照比例缩；换了档也先拿别档的缩一下。
 * - 小图画得很大的，细的那几档后台不给（`doc.sizeGiven`）：先问它，要粗一档的，不去碰那个「不给」。放大到要细看时拿粗的放大，存出来的不受影响。
 *   缩放着用的小图切成 {@link PATCH} 见方，只做看得见的几块：一整张要两百多 MB，手机吃不消。同一块一直是同一份像素，不然每一帧都当它变了、全部重画。
 * - 阴影、高光的底图（plugin/lib/image/base.mjs）另要一份料：没裁的、缩 8 倍的，照片整张，底下的字和小图各一份（{@link Pieces.low}）。
 *   这一份只给认准的，顶着的、别档缩的、旧样子的一概不拿来充数；和画面用的分开放，不掺进画面里。
 *   谁要的谁记、谁说：画面要的取不到，这里当场说；只有底图要的只记下为什么，眼前这张少没少东西舞台才知道（{@link Pieces.lowLost}）。
 */
import type { LayersCapability, MadeAsk, MadeOne, PictureCanvas, PictureFrame, PictureLayer, PicturePlane, PixelBlock, ScreenTables, SmallPicture } from '@openartifactsai/runtime';
import { type Color, colorOf, known, widest } from './color.ts';
import { decodePng, inflated } from './png.ts';
import type { Bounds, Size } from './sight.ts';

export type Layer = PictureLayer & { id: string };
export type Tile = [x: number, y: number];
export const TILE = 1024;
/** 图再大，缩 8 倍也看得清；裁成的那一张可以宽到几十万点，才接着往粗里翻。 */
export const LEVELS: readonly number[] = [1, 2, 4, 8, 16, 32, 64, 128, 256, 512];
/** 最粗的一档、留着顶一会儿的小图，整张最多这么多个点。 */
const SMALL = 3e6;
/** 整张缩到一两块就装得下的那一档；再大的看多少点。 */
const coarseOf = (w: number, h: number): number =>
  LEVELS.find((n) => n <= 8 && Math.ceil(w / n) <= TILE && Math.ceil(h / n) <= TILE) ?? LEVELS.find((n) => n >= 8 && Math.ceil(w / n) * Math.ceil(h / n) <= SMALL) ?? 512;
/** 没裁的那一份小图是哪一档。 */
export const smallOf = (w: number, h: number): number => LEVELS.find((n) => Math.ceil(w / n) * Math.ceil(h / n) <= SMALL) ?? 512;
const EACH = 4;
const RETRY_MS = [400, 1000, 2000, 5000];

/** 手上这一份：它的一点合画布上几点（`n`；大小正在变的，不一定是整档）；`ink`：里面看得见的那一块，左上右下，照这一份自己的点数。 */
export interface Held { n: number; key: string; block: PixelBlock; ink: [number, number, number, number]; /** 取它的时候多大、光晕什么颜色。 */ size: number; light: string | null; /** 不缩的时候多大。 */ full: Size }

export interface Pieces {
  /** 哪一档算最粗：整张缩到一两块就装得下。 */
  coarse(): number;
  /** 画的是哪张底图、怎么裁的（{@link Sight.plane} 给的那一张）。 */
  picture(canvas: Pick<PictureCanvas, 'src' | 'w' | 'h' | 'space'>, frame?: PictureFrame, plane?: PicturePlane): void;
  /** 正在裁：没裁的小图一直备着，拨尺子时每一帧都照它取。 */
  cropping(on: boolean): void;
  /** 这张图的数怎么给屏幕看；`undefined`：还没到。 */
  color(): Color | undefined;
  /** `#rrggbb` 照这张图的色彩空间是哪三个数；`undefined`：还没到。 */
  ground(hex: string): readonly number[] | undefined;
  /** 这一档想要这几块，最要紧的在前。 */
  want(n: number, tiles: Tile[]): void;
  has(n: number, tile: Tile): boolean;
  /** 这一块现在是谁的：换了裁法、顶着的换成取好的，就不是同一句。没裁过的都是空的。 */
  mark(n: number): string;
  /** 那一块还没到，还会来。 */
  coming(n: number, tile: Tile): boolean;
  /**
   * 合成时问：这一层在这一档的像素；`null` 还没到。没有正好那么大的小图，回的是缩放好的几块，只有 `see` 碰得到的；不给就是整张。
   * `see` 照这一档的点数，从小图自己的左上角量。`held`：手正拖着，大的先不去取，松手再问一回。
   */
  of(n: number, layer: Layer, how?: { see?: Bounds; held?: boolean }): PixelBlock | PixelBlock[] | null;
  /** 字、小图手上最细的那一份，量大小、看点没点中都照它。 */
  held(layer: Layer): (Held & { /** 就是现在这个样子的，不是先垫着的旧字、旧图。 */ same: boolean }) | null;
  /** 照这个样子、这一档的（单不给的照粗一档的）已经在手上，或者怎么也取不到。 */
  fresh(n: number, layer: Layer): boolean;
  /** 要做底图了、快要做了：没裁的、缩 8 倍的照片也要整张。换了照片再叫一次。 */
  basing(on: boolean): void;
  /** 做底图的料，只给认准的；没到是 `null`，字和小图顺手去要，照片要先说 {@link basing}。没变就一直是同一份像素。 */
  low(layer: Layer): PixelBlock | PixelBlock[] | null;
  /** 做底图的那一份还没到，还等得到：照片的几块里没有一块是怎么也取不到的。 */
  lowComing(layer: Layer): boolean;
  /** 做底图的那一份做不成了（照片的几块里有一块取不到就是，不管别的块还来不来）：为什么。到了、还等得到的是 `null`。 */
  lowLost(layer: Layer): string | null;
  /** 正在取、想要还没到的都到齐了。 */
  settled(): boolean;
  /** 页面藏起来了：原图只留最粗的一档，细的到了也不要。 */
  rest(on: boolean): void;
  stop(): void;
}

export interface PiecesHost {
  layers: LayersCapability;
  /** 同时留在内存里的原图块最多多少点。 */
  budget: number;
  /** 到了一样：哪一档的原图、字或小图，或者颜色。 */
  arrived(): void;
  /** 画面要的取不到、也不用再试了。 */
  failed(message: string): void;
}

const tileKey = ([x, y]: Tile): string => `${x},${y}`;
const isText = (layer: Layer): boolean => layer.kind === 'text';
const sizeOf = (layer: Layer): number => (isText(layer) ? layer.text!.size : layer.size![0]);
const lightOf = (layer: Layer): string | null => layer.glow?.color ?? null;
/** 一份像素缩出来的留几种：拉着角的时候一帧一个大小。 */
const KEPT_SIZES = 4;
/** 缩放着用的小图一块多大；一份留两种大小（眼前的一档、最粗的一档），一种大小的，眼前用不着的再留几块，挪回去不用重做。 */
const PATCH = 512;
const SPARE = 8;
/** 一份超过这么多个点算大：只留眼前的一档，手拖着时也不取：一趟十几 MB，一帧一个大小，到了也早不是那么大了。 */
const HEAVY = 1e6;

/** 透明到多少还算这一层的：点没点中、字的框画多大都照它。 */
export const SOLID = 26;
/** 看得见的那一块。 */
function inkOf({ w, h, data }: PixelBlock): Held['ink'] {
  let [left, top, right, bottom] = [w, h, 0, 0];
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    if (data[(y * w + x) * 4 + 3]! < SOLID) continue;
    if (x < left) left = x;
    if (x >= right) right = x + 1;
    if (y < top) top = y;
    bottom = y + 1;
  }
  return right > left ? [left, top, right, bottom] : [0, 0, w, h];
}

type Ring = readonly (readonly [number, number])[];
/** 两块凸的隔开了没有：哪一块有一条边，另一块整个在它外头。 */
const apart = (one: Ring, other: Ring): boolean => [[one, other] as const, [other, one] as const].some(([ring, rest]) => ring.some(([x, y], i) => {
  const [p, q] = ring[(i + 1) % ring.length]!;
  const side = ([u, v]: Ring[number]): number => (p - x) * (v - y) - (q - y) * (u - x);
  const inner = ring.reduce((sum, at) => sum + side(at), 0); // 翻过的一圈反着走，哪边是里头照它自己认
  return rest.every((at) => side(at) * inner < 0);
}));

/** 别档的缩放成这一档的：只垫一会儿，挑最近的点。 */
function rescale({ w, h, at, data, glow }: PixelBlock, k: number): PixelBlock {
  const [W, H] = [Math.max(1, Math.round(w * k)), Math.max(1, Math.round(h * k))];
  const from = new Uint32Array(data.buffer, data.byteOffset, w * h);
  const out = new Uint32Array(W * H);
  for (let y = 0; y < H; y++) {
    const row = Math.min(h - 1, Math.floor((y + 0.5) / k)) * w;
    for (let x = 0; x < W; x++) out[y * W + x] = from[row + Math.min(w - 1, Math.floor((x + 0.5) / k))]!;
  }
  return { w: W, h: H, at: [Math.round(at[0] * k), Math.round(at[1] * k)], data: new Uint8Array(out.buffer), ...(glow ? { glow } : {}) };
}

/** 缩放成 `size` 那么大的里头的第 `x`、`y` 块：照整张的算，一块一块拼起来和整张缩放的一样。 */
function patchOf({ w, h, data }: PixelBlock, [W, H]: readonly [number, number], x: number, y: number): PixelBlock {
  const [left, top] = [x * PATCH, y * PATCH];
  const [across, down] = [Math.min(PATCH, W - left), Math.min(PATCH, H - top)];
  const from = new Uint32Array(data.buffer, data.byteOffset, w * h);
  const out = new Uint32Array(across * down);
  const columns = Uint32Array.from({ length: across }, (_, i) => Math.min(w - 1, Math.floor(((left + i + 0.5) * w) / W)));
  for (let j = 0; j < down; j++) {
    const row = Math.min(h - 1, Math.floor(((top + j + 0.5) * h) / H)) * w;
    const line = j * across;
    for (let i = 0; i < across; i++) out[line + i] = from[row + columns[i]!]!;
  }
  return { w: across, h: down, at: [left, top], data: new Uint8Array(out.buffer) };
}

export function createPieces({ layers, budget, arrived, failed }: PiecesHost): Pieces {
  const { code } = layers;
  const halt = new AbortController();
  const { signal } = halt;
  /** 一种切法切出来的：没裁的整张，或裁好的那一块。`key` 是照片怎么取的（`PicturePlane.key`），`null` 是照原样。 */
  interface Cut { key: string | null; how: Pick<PictureFrame, 'box' | 'pose'>; w: number; h: number; /** 档 → 块。先取用的在前，丢的时候从头丢。 */ got: Map<number, Map<string, PixelBlock>>; wanted: Map<number, Tile[]>; refused: Set<string>; /** 做底图的那几块里怎么也取不到的 → 为什么。 */ lost: Map<string, string>; /** 照片画在平面的哪一圈，问到了才算。 */ photo?: Ring }
  const cutOf = (key: string | null, w: number, h: number, how: Cut['how'] = {}): Cut => ({ key, how, w, h, got: new Map(), wanted: new Map(), refused: new Set(), lost: new Map() });
  let picture: { src: string; space: PictureCanvas['space'] } = { src: '', space: 'srgb' };
  let whole = cutOf(null, 0, 0);
  let kept: Cut | null = null;
  let plane: PicturePlane | undefined;
  let coarse = 1;
  let resting = false;
  let cropping = false;
  let basing = false;
  /** 没裁的小图，拼成一整份；`halves` 是它一半一半缩下去的。 */
  let small: { n: number; halves: SmallPicture[] } | null = null;
  /** 照小图取的、最粗那一档的一整份。 */
  let stand: { from: unknown; key: string | null; n: number; block: PixelBlock } | null = null;
  const colors = new Map<string, Color>(); // 原图 → 问来的
  const grounds = new Map<string, readonly number[]>(); // 原图和色号 → 换好的
  const lanes = new Set<string>();
  const waits = new Map<string, number>();
  /** 画面要的字、小图里怎么也取不到的。 */
  const refused = new Set<string>();
  /** 做底图的那一份怎么也取不到的字、小图 → 为什么。 */
  const lost = new Map<string, string>();
  const later = new Set<ReturnType<typeof setTimeout>>();
  /** 层 → 档 → 最近到的一份。 */
  const own = new Map<string, Map<number, Held>>();
  const scaled = new WeakMap<PixelBlock, Map<number, PixelBlock>>();
  const patches = new WeakMap<PixelBlock, Map<string, Map<string, PixelBlock>>>(); // 一份小图 → 缩放成多大 → 第几块，先用过的在前
  const asking = new Map<string, Layer>(); // 一层一档一条道：现在最想要的那一份

  const again = (lane: string, run: () => void): void => {
    const tries = waits.get(lane) ?? 0;
    waits.set(lane, tries + 1);
    const timer = setTimeout(() => {
      later.delete(timer);
      run();
    }, RETRY_MS[Math.min(tries, RETRY_MS.length - 1)]);
    later.add(timer);
  };
  /** 等一等再要的；别的说一声就不要了。 */
  const passing = (error: unknown): boolean => ['unavailable', 'conflict'].includes((error as { code?: string }).code ?? '');

  /* ---- 颜色 ---- */

  const colorNow = (): Color | undefined => known(picture) ?? colors.get(picture.src);
  /** 照着 `src` 那张图问一样只要问一回的。问不到的（`null`）说一句，也交给 `take`。 */
  async function once<A>(lane: string, body: MadeAsk & { src: string }, retry: () => void, take: (answer: A | null) => void): Promise<void> {
    if (lanes.has(lane) || signal.aborted) return;
    lanes.add(lane);
    let answer: A | null = null;
    try {
      answer = await layers.made(body, { signal }) as A;
    } catch (error) {
      if (signal.aborted) return;
      if (passing(error)) { // 这会儿已经在看别的图就算了，换回来会再问
        lanes.delete(lane);
        if (body.src === picture.src) again(lane, retry);
        return;
      }
      if (body.src === picture.src) failed((error as Error).message);
    }
    lanes.delete(lane);
    waits.delete(lane);
    take(answer);
    if (body.src === picture.src) arrived();
  }
  function fetchColor(): void {
    const [{ src }, to] = [picture, widest()];
    if (!colorNow()) void once<{ tables: ScreenTables | null }>(`color-${src}`, { do: 'screen', src, to }, fetchColor, (answer) => colors.set(src, colorOf(answer?.tables ?? null, to)));
  }
  function ground(hex: string): readonly number[] | undefined {
    const plain = [1, 3, 5].map((i) => Number.parseInt(hex.slice(i, i + 2), 16));
    if (picture.space === 'srgb') return plain;
    const { src } = picture;
    const lane = `ground-${src} ${hex}`;
    if (!grounds.has(lane)) void once<{ color: number[] }>(lane, { do: 'color', src, color: hex }, () => void ground(hex), (answer) => grounds.set(lane, answer?.color ?? plain));
    return grounds.get(lane);
  }

  /* ---- 原图 ---- */

  const now = (): Cut => kept ?? whole;
  const all = ({ w, h }: Pick<Cut, 'w' | 'h'>, n: number): Tile[] => {
    const [across, down] = [Math.ceil(Math.ceil(w / n) / TILE), Math.ceil(Math.ceil(h / n) / TILE)];
    return Array.from({ length: across * down }, (_, i) => [i % across, Math.floor(i / across)]);
  };
  /** 这一块整个在照片外面，取回来也一个点都没有。没裁的整张里没有这样的。 */
  function blank(from: Cut, n: number, [x, y]: Tile): boolean {
    if (from.key === null) return false;
    const { frame } = code;
    const photo = (from.photo ??= frame.outlineOf(whole, frame.planeOf(whole, from.how)));
    // 这一档的一点合平面上多少：后台照两边各自除尽以后的比取样，不是正好 `n`。
    const [across, down] = [from.w / Math.ceil(from.w / n), from.h / Math.ceil(from.h / n)];
    // 往外放这一档的一个点再比：宁可多取一块空的。
    const [l, r, t, b] = [(x * TILE - 1) * across, ((x + 1) * TILE + 1) * across, (y * TILE - 1) * down, ((y + 1) * TILE + 1) * down];
    return photo.length < 3 || apart(photo, [[l, t], [r, t], [r, b], [l, b]]);
  }
  /** 这一块在手上了；整个在照片外的不用取，也算。 */
  const there = (from: Cut, n: number, tile: Tile): boolean => (from.got.get(n)?.has(tileKey(tile)) ?? false) || blank(from, n, tile);
  const full = (from: Cut, n: number): boolean => all(from, n).every((tile) => there(from, n, tile));
  /** 小图还要不要取：裁过的、正在裁的才要。 */
  const smallWanted = (): number | null => {
    const n = smallOf(whole.w, whole.h);
    return (kept || cropping) && !resting && whole.w > 0 && small?.n !== n ? n : null;
  };
  /** 做底图的照片是不是这一档。藏着的时候也要、也留着：不大，露回来第一眼就是对的。 */
  const isLow = (from: Cut, n: number): boolean => basing && from === whole && whole.w > 0 && n === code.base.BASE_N;
  /** 画面这一档要哪几块：眼前的排在前头，没裁的小图要的整张接在后面。 */
  const shown = (from: Cut, n: number): Tile[] => [...(from.wanted.get(n) ?? []), ...(from === whole && smallWanted() === n ? all(whole, n) : [])];
  /** 几边都要的只算一次：同一格在一趟里写两次，后台整趟不收。 */
  const each = (tiles: Tile[]): Tile[] => [...new Map(tiles.map((tile) => [tileKey(tile), tile])).values()];
  /** 这一档要哪几块：画面要的在前，做底图的要的整张接在后面。 */
  const asked = (from: Cut, n: number): Tile[] => each([...shown(from, n), ...(isLow(from, n) ? all(whole, n) : [])]);
  const missing = (from: Cut, n: number): Tile[] => each([
    ...shown(from, n).filter((tile) => !from.refused.has(`${n} ${tileKey(tile)}`)),
    ...(isLow(from, n) ? all(whole, n).filter((tile) => !from.lost.has(tileKey(tile))) : []),
  ]).filter((tile) => !there(from, n, tile));
  async function fetchTiles(way: 'tiles' | 'cut', n: number): Promise<void> {
    const which = (): Cut | null => (way === 'cut' ? kept : whole);
    const from = which();
    const lane = `${way}-${n}`;
    const next = from ? missing(from, n).slice(0, EACH) : [];
    if (lanes.has(lane) || signal.aborted) return;
    if (!from || next.length === 0) return void waits.delete(lane); // 等着再试的那一趟到点了，已经没有要的：下回要就当场取
    lanes.add(lane);
    const { src } = picture;
    let wait = false;
    try {
      const answer = await layers.made({ do: 'tiles', n, slot: `${layers.page}-${lane}`, src, tiles: next, ...from.how }, { signal });
      await Promise.all(('tiles' in answer ? answer.tiles : []).map(async ({ tile, key }) => {
        const { w, h, data } = await decodePng(await layers.bytes(key, { signal }));
        if (from !== which() || signal.aborted || (resting && n !== coarse && !isLow(from, n))) return;
        if (!from.got.has(n)) from.got.set(n, new Map());
        from.got.get(n)!.set(tileKey(tile), { w, h, at: [tile[0] * TILE, tile[1] * TILE], data });
        gather();
        trim();
        arrived();
      }));
      waits.delete(lane);
    } catch (error) {
      if (signal.aborted) return;
      if (from === which()) {
        wait = passing(error);
        if (wait) again(lane, () => void fetchTiles(way, n));
        else {
          waits.delete(lane);
          const { message } = error as Error;
          const seen = new Set(shown(from, n).map(tileKey));
          const mine = next.map(tileKey).filter((key) => seen.has(key));
          for (const key of mine) from.refused.add(`${n} ${key}`);
          if (isLow(from, n)) for (const tile of next) from.lost.set(tileKey(tile), message);
          mine.length > 0 ? failed(message) : arrived();
        }
      }
    }
    lanes.delete(lane);
    if (!wait) void fetchTiles(way, n);
  }
  /** 太多了就从最久没用的丢起：最粗的一档、眼前正要的不丢。 */
  function trim(): void {
    let sum = 0;
    for (const { got } of kept ? [whole, kept] : [whole]) for (const level of got.values()) for (const { w, h } of level.values()) sum += w * h;
    for (const from of kept ? [whole, kept] : [whole]) for (const [n, level] of from.got) {
      if (from === now() && n === coarse) continue;
      const needed = new Set(asked(from, n).map(tileKey));
      for (const [key, { w, h }] of level) {
        if (sum <= budget) return;
        if (needed.has(key)) continue;
        level.delete(key);
        sum -= w * h;
      }
    }
  }
  /** 那一档的块都到了，拼成一整份小图；还没到齐，先拿整张最粗的那一档。 */
  function gather(): void {
    const wanted = smallWanted();
    if (wanted === null) return;
    for (const n of [wanted, coarseOf(whole.w, whole.h)]) {
      if (small?.n === n) return;
      if (!full(whole, n)) continue;
      const [w, h] = [Math.ceil(whole.w / n), Math.ceil(whole.h / n)];
      const data = new Uint8ClampedArray(w * h * 4);
      for (const { w: across, h: down, at, data: from } of whole.got.get(n)!.values()) {
        for (let y = 0; y < down; y++) data.set(from.subarray(y * across * 4, (y + 1) * across * 4), ((at[1] + y) * w + at[0]) * 4);
      }
      small = { n, halves: [{ w, h, data }] };
      return;
    }
  }
  /** 缩到一半，透明的按多少算。 */
  function halved({ w, h, data }: SmallPicture): SmallPicture {
    const [W, H] = [Math.ceil(w / 2), Math.ceil(h / 2)];
    const out = new Uint8ClampedArray(W * H * 4);
    for (let y = 0, o = 0; y < H; y++) {
      const [up, low] = [y * 2 * w, Math.min(h - 1, y * 2 + 1) * w];
      for (let x = 0; x < W; x++, o += 4) {
        const [left, right] = [x * 2, Math.min(w - 1, x * 2 + 1)];
        const four = [(up + left) * 4, (up + right) * 4, (low + left) * 4, (low + right) * 4] as const;
        const solid = data[four[0] + 3]! + data[four[1] + 3]! + data[four[2] + 3]! + data[four[3] + 3]!;
        if (solid === 0) continue;
        for (let c = 0; c < 3; c++) out[o + c] = (data[four[0] + c]! * data[four[0] + 3]! + data[four[1] + c]! * data[four[1] + 3]! + data[four[2] + c]! * data[four[2] + 3]! + data[four[3] + c]! * data[four[3] + 3]!) / solid;
        out[o + 3] = solid / 4;
      }
    }
    return { w: W, h: H, data: out };
  }
  /** 顶着的那一份；不用顶（取好的到齐了）、没得顶是 `null`。 */
  function standing(): PixelBlock | null {
    const from = now();
    if (!plane || full(from, coarse)) return null;
    gather();
    if (!small) return null;
    if (stand?.from === small && stand.key === from.key && stand.n === coarse) return stand.block;
    let level = 0;
    while (small.n * 2 ** (level + 1) <= coarse) level += 1; // 一次缩太多会起毛
    while (small.halves.length <= level) small.halves.push(halved(small.halves.at(-1)!));
    const [, , W, H] = code.scene.shotAt(plane, coarse);
    const { w, h, data } = code.warp.photoOn(whole, from.how, small.halves[level]!, [W, H]);
    stand = { from: small, key: from.key, n: coarse, block: { w, h, at: [0, 0], data } };
    return stand.block;
  }

  /* ---- 字、小图 ---- */

  // 照底下那张图的色彩算出来的：sRGB 的都一样，别的换了图就得重来。
  const keyOf = (layer: Layer): string => JSON.stringify([picture.space === 'srgb' ? null : picture.src, ...(isText(layer) ? [layer.text, lightOf(layer)] : [layer.px, layer.size])]);
  /** 这一档单不给的，粗到给的那一档：排进一条道之前先问，道上排着的都是给得了的。 */
  const given = (n: number, layer: Layer): number => {
    let to = n;
    while (!isText(layer) && !code.doc.sizeGiven(layer.size!, to)) to *= 2;
    return to;
  };
  function askLayer(n: number, id: string, layer: Layer): void {
    const to = given(n, layer);
    asking.set(`${id}-${to}`, layer);
    void fetchLayer(to, id);
  }
  async function fetchLayer(n: number, id: string): Promise<void> {
    const lane = `${id}-${n}`;
    const layer = asking.get(lane);
    if (!layer || lanes.has(lane) || signal.aborted) return;
    const key = keyOf(layer);
    const drawn = id === layer.id; // 不是的话，只有底图要
    if (own.get(id)?.get(n)?.key === key || (drawn ? refused.has(`${n} ${key}`) : lost.has(key))) {
      asking.delete(lane);
      return;
    }
    lanes.add(lane);
    const { src } = picture;
    const slot = `${layers.page}-${lane}`;
    let retry = false;
    try {
      const made = await layers.made(isText(layer) ? { do: 'text', n, slot, src, text: layer.text!, glow: layer.glow ?? null } : { do: 'scale', n, slot, src, px: layer.px!, size: layer.size! }, { signal }) as MadeOne;
      const block: PixelBlock = { w: made.w, h: made.h, at: made.at ?? [0, 0], data: await inflated(await layers.bytes(made.key, { signal }), made.w * made.h * 4), ...(made.glow ? { glow: made.glow } : {}) };
      if (signal.aborted) return;
      if (!own.has(id)) own.set(id, new Map());
      const mine = own.get(id)!;
      // 换了样以后头一份到了：别档的旧样子不留了。
      const now = asking.get(lane);
      if (now && keyOf(now) === key) for (const one of [...mine.values()]) if (one.key !== key) mine.delete(one.n);
      const full = made.size ?? { at: [block.at[0] * n, block.at[1] * n], w: block.w * n, h: block.h * n };
      mine.set(n, { n, key, block, ink: isText(layer) ? inkOf(block) : [0, 0, block.w, block.h], size: sizeOf(layer), light: lightOf(layer), full });
      if (heavy(block.w, block.h)) lighten(id, n);
      waits.delete(lane);
      arrived();
    } catch (error) {
      if (signal.aborted) return;
      retry = passing(error);
      if (!retry) {
        waits.delete(lane);
        const { message } = error as Error;
        if (drawn) {
          refused.add(`${n} ${key}`);
          failed(message);
        } else {
          lost.set(key, message);
          arrived();
        }
      }
    }
    lanes.delete(lane);
    if (retry) again(lane, () => void fetchLayer(n, id));
    else void fetchLayer(n, id); // 取的时候又变了
  }
  const heavy = (w: number, h: number): boolean => w * h > HEAVY;
  /** 很大的几档里只留 `n`（`null` 一档也不留），别的要时再取：一档就有几十 MB。最粗的那一档一直垫着；它还没到就都不丢。 */
  function lighten(id: string, n: number | null): void {
    const mine = own.get(id)!;
    if (mine.has(coarse)) for (const { n: other, block: { w, h } } of [...mine.values()]) if (other !== n && other !== coarse && heavy(w, h)) mine.delete(other);
  }
  /** 手上哪一份最像：一样的里挑离这一档最近的，没有一样的就用旧的。 */
  function nearest(layer: Layer, n: number): Held | null {
    const key = keyOf(layer);
    const all = [...(own.get(layer.id)?.values() ?? [])];
    const same = all.filter((one) => one.key === key);
    return (same.length > 0 ? same : all).sort((a, b) => Math.abs(Math.log2(a.n / n)) - Math.abs(Math.log2(b.n / n)))[0] ?? null;
  }
  function layerPiece(n: number, layer: Layer, { see, held = false }: { see?: Bounds; held?: boolean } = {}): PixelBlock | PixelBlock[] | null {
    const to = given(n, layer);
    const found = nearest(layer, to);
    const mine = found?.n === to && found.key === keyOf(layer);
    if (!mine && !(held && found && !isText(layer) && heavy(...code.doc.sizeAt(layer.size!, to)))) askLayer(to, layer.id, layer);
    if (!found) return null;
    if (!isText(layer)) return mine && to === n ? found.block : patchwork(found.block, code.doc.sizeAt(layer.size!, n), see);
    const k = (found.n / n) * (sizeOf(layer) / found.size);
    let block = found.block;
    if (k !== 1) {
      if (!scaled.has(found.block)) scaled.set(found.block, new Map());
      const sizes = scaled.get(found.block)!;
      if (!sizes.has(k)) sizes.set(k, rescale(found.block, k));
      block = sizes.get(k)!;
      if (sizes.size > KEPT_SIZES) sizes.delete(sizes.keys().next().value!);
    }
    if (!block.glow || found.light === lightOf(layer)) return block;
    const { glow: _, ...plain } = block;
    return plain;
  }

  /** 小图缩放成 `size` 那么大，`see` 碰得到的那几块，照先行后列。 */
  function patchwork(from: PixelBlock, size: readonly [number, number], see: Bounds = [0, 0, ...size]): PixelBlock[] {
    const sizes = patches.get(from) ?? new Map<string, Map<string, PixelBlock>>();
    patches.set(from, sizes);
    const key = size.join();
    const had = sizes.get(key) ?? new Map<string, PixelBlock>();
    sizes.delete(key);
    sizes.set(key, had);
    if (sizes.size > 2) sizes.delete(sizes.keys().next().value!);
    const [[l, r], [t, b]] = ([0, 1] as const).map((i) => [Math.max(0, Math.floor(see[i] / PATCH)), Math.ceil(Math.min(see[i + 2]!, size[i]) / PATCH)]) as [[number, number], [number, number]];
    const out: PixelBlock[] = [];
    for (let y = t; y < b; y++) for (let x = l; x < r; x++) {
      const at = `${x},${y}`;
      const block = had.get(at) ?? patchOf(from, size, x, y);
      had.delete(at);
      had.set(at, block);
      out.push(block);
    }
    for (const at of [...had.keys()].slice(0, Math.max(0, had.size - out.length - SPARE))) had.delete(at);
    return out;
  }

  /** 字、小图做底图的那一份放在哪：和画面用的分开，不然换了样时缩 8 倍的先到，画面会拿它放大来垫。层的编号里没有下划线。 */
  const lowOf = (layer: Layer): string => `${layer.id}_low`;
  /** 照现在这个样子缩 8 倍的一份。画面正好也用这一档的，就是它。 */
  const lowHeld = (layer: Layer): Held | undefined => [lowOf(layer), layer.id].map((id) => own.get(id)?.get(code.base.BASE_N)).find((one) => one?.key === keyOf(layer));

  return {
    coarse: () => coarse,
    picture(canvas, frame, shown) {
      const key = shown?.key ?? null;
      const [w, h] = [shown?.w ?? canvas.w, shown?.h ?? canvas.h];
      coarse = coarseOf(w, h);
      plane = shown;
      if (canvas.src !== picture.src) {
        picture = { src: canvas.src, space: canvas.space };
        fetchColor();
        whole = cutOf(null, canvas.w, canvas.h);
        kept = small = stand = null;
        refused.clear();
        lost.clear();
      }
      if (key === (kept?.key ?? null)) return;
      const { box, pose } = frame ?? {};
      kept = key === null ? null : cutOf(key, shown!.shot[2], shown!.shot[3], { ...(box ? { box } : {}), ...(pose ? { pose } : {}) });
    },
    cropping(on) {
      cropping = on;
      if (on) void fetchTiles('tiles', smallOf(whole.w, whole.h));
    },
    color: colorNow,
    ground,
    want(n, list) {
      const from = now();
      from.wanted.set(n, list);
      const level = from.got.get(n);
      for (const tile of list) { // 用着的挪到后面
        const block = level?.get(tileKey(tile));
        if (!block) continue;
        level!.delete(tileKey(tile));
        level!.set(tileKey(tile), block);
      }
      const way = kept ? 'cut' : 'tiles';
      if (!waits.has(`${way}-${n}`)) void fetchTiles(way, n);
      const first = smallWanted();
      if (first !== null && !waits.has(`tiles-${first}`)) void fetchTiles('tiles', first);
    },
    mark: (n) => `${kept?.key ?? ''}${n === coarse && standing() ? ` 顶着 ${small!.n}` : ''}`,
    has: (n, tile) => there(now(), n, tile) || (n === coarse && standing() !== null),
    coming: (n, tile) => !there(now(), n, tile) && !now().refused.has(`${n} ${tileKey(tile)}`),
    of(n, layer, how) {
      if (layer.kind !== 'photo') return layerPiece(n, layer, how);
      return (n === coarse && standing()) || [...(now().got.get(n)?.values() ?? [])];
    },
    held: (layer) => {
      const key = keyOf(layer);
      const all = [...(own.get(layer.id)?.values() ?? [])].sort((a, b) => a.n - b.n);
      const found = all.find((one) => one.key === key) ?? all[0];
      if (!found) return null;
      const k = sizeOf(layer) / found.size;
      const { at, w, h } = found.full;
      return { ...found, n: found.n * k, same: found.key === key, full: k === 1 ? found.full : { at: [Math.round(at[0] * k), Math.round(at[1] * k)], w: Math.round(w * k), h: Math.round(h * k) } };
    },
    fresh(n, layer) {
      const to = given(n, layer);
      return own.get(layer.id)?.get(to)?.key === keyOf(layer) || refused.has(`${to} ${keyOf(layer)}`);
    },
    basing(on) {
      basing = on;
      if (!on) return;
      const n = code.base.BASE_N;
      if (!waits.has(`tiles-${n}`)) void fetchTiles('tiles', n);
    },
    low(layer) {
      const n = code.base.BASE_N;
      // 照格子的先后给：手上的次序会随用没用过换，先后一换就当是另一份了。
      if (layer.kind === 'photo') return full(whole, n) ? all(whole, n).map((tile) => whole.got.get(n)!.get(tileKey(tile))!) : null;
      const found = lowHeld(layer);
      if (found) return found.block;
      askLayer(n, lowOf(layer), layer);
      return null;
    },
    lowComing(layer) {
      const n = code.base.BASE_N;
      if (layer.kind !== 'photo') return !lowHeld(layer) && !lost.has(keyOf(layer));
      const left = all(whole, n).filter((tile) => !there(whole, n, tile));
      return left.length > 0 && !left.some((tile) => whole.lost.has(tileKey(tile)));
    },
    lowLost(layer) {
      if (layer.kind !== 'photo') return lowHeld(layer) ? null : lost.get(keyOf(layer)) ?? null;
      const n = code.base.BASE_N;
      return all(whole, n).filter((tile) => !there(whole, n, tile)).map((tile) => whole.lost.get(tileKey(tile))).find((why) => why !== undefined) ?? null;
    },
    settled: () => lanes.size === 0 && later.size === 0 && LEVELS.every((n) => missing(whole, n).length === 0 && (!kept || missing(kept, n).length === 0)),
    rest(on) {
      resting = on;
      if (!on) return;
      small = stand = null;
      for (const id of own.keys()) lighten(id, null);
      const low = basing ? whole.got.get(code.base.BASE_N) : undefined;
      if (kept) whole = cutOf(null, whole.w, whole.h);
      for (const levels of [now().got, now().wanted]) for (const n of [...levels.keys()]) if (n !== coarse) levels.delete(n);
      if (low) whole.got.set(code.base.BASE_N, low);
    },
    stop() {
      halt.abort();
      for (const timer of later) clearTimeout(timer);
      // 解好的像素当场放手，不等谁把这一份也放了。
      kept = small = stand = null;
      whole = cutOf(null, 0, 0);
      for (const one of [own, asking, colors, grounds]) one.clear();
    },
  };
}
