// 已修改（Coda Artifacts）：新增文件。见 vendor/open-artifacts/CHANGES.md。
/**
 * 合成要用的像素：原图切成的块、画好的字、缩好的小图。都由后台算，这里管要哪些、先要哪些、留多少。
 *
 * - 分四档：每边缩 1、2、4、8 倍。最粗的一档整张都要，一直留着：细的没到之前先看它。
 * - 一档一次只问一趟，每趟几块，回来了再照那时最想要的问：画面挪得快，早先想要的多半不用了。
 * - 字的光晕合成时现算（`scene`），这里要的字都不带；光晕的颜色照这张图的色彩空间换过，跟字一起要来，换了颜色、新的没到之前不带。
 * - 色彩配置既不是 sRGB 也不是 P3 的图，换给屏幕看要查的表也从这里要：没到之前什么都不画，免得先偏色再变回来；要不到就说一句、照 sRGB。
 * - 字和小图换了样，新的没到之前先用手上那份，大小不一样就照比例缩；换了档也先拿别档的缩一下。
 */
import type { LayersCapability, MadeOne, PictureCanvas, PictureLayer, PixelBlock, ScreenTables } from '@openartifactsai/runtime';
import { type Color, colorOf, known, widest } from './color.ts';
import { decodePng, inflate } from './png.ts';
import type { Size } from './sight.ts';

export type Layer = PictureLayer & { id: string };
export type Tile = [x: number, y: number];
export const TILE = 1024;
export const LEVELS = [1, 2, 4, 8] as const;
const EACH = 4;
const RETRY_MS = [400, 1000, 2000, 5000];

/** 手上这一份：它的一点合画布上几点（`n`；大小正在变的，不一定是整档）；`ink`：里面看得见的那一块，左上右下，照这一份自己的点数。 */
export interface Held { n: number; key: string; block: PixelBlock; ink: [number, number, number, number]; /** 取它的时候多大、光晕什么颜色。 */ size: number; light: string | null; /** 不缩的时候多大。 */ full: Size }

export interface Pieces {
  /** 哪一档算最粗：整张缩到一两块就装得下。 */
  coarse(): number;
  /** 换了一张底图。 */
  picture(canvas: Pick<PictureCanvas, 'src' | 'w' | 'h' | 'space'>): void;
  /** 这张图的数怎么给屏幕看；`undefined`：还没到。 */
  color(): Color | undefined;
  /** 这一档想要这几块，最要紧的在前。 */
  want(n: number, tiles: Tile[]): void;
  has(n: number, tile: Tile): boolean;
  /** 那一块还没到，还会来。 */
  coming(n: number, tile: Tile): boolean;
  /** 合成时问：这一层在这一档的像素；`null` 还没到。 */
  of(n: number, layer: Layer): PixelBlock | PixelBlock[] | null;
  /** 字、小图手上最细的那一份，量大小、看点没点中都照它。 */
  held(layer: Layer): (Held & { /** 就是现在这个样子的，不是先垫着的旧字、旧图。 */ same: boolean }) | null;
  /** 照这个样子、这一档的已经在手上，或者怎么也取不到。 */
  fresh(n: number, layer: Layer): boolean;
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
  /** 取不到、也不用再试了。 */
  failed(message: string): void;
}

const tileKey = ([x, y]: Tile): string => `${x},${y}`;
const isText = (layer: Layer): boolean => layer.kind === 'text';
const sizeOf = (layer: Layer): number => (isText(layer) ? layer.text!.size : layer.size![0]);
const lightOf = (layer: Layer): string | null => layer.glow?.color ?? null;
/** 一份像素缩出来的留几种：拉着角的时候一帧一个大小。 */
const KEPT_SIZES = 4;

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

export function createPieces({ layers, budget, arrived, failed }: PiecesHost): Pieces {
  const halt = new AbortController();
  const { signal } = halt;
  let picture: { src: string; space: PictureCanvas['space'] } = { src: '', space: 'srgb' };
  let coarse = 1;
  let resting = false;
  /** 档 → 块。先取用的在前，丢的时候从头丢。 */
  let tiles = new Map<number, Map<string, PixelBlock>>();
  let wanted = new Map<number, Tile[]>();
  const colors = new Map<string, Color>(); // 原图 → 问来的
  const lanes = new Set<string>();
  const waits = new Map<string, number>();
  const refused = new Set<string>();
  const later = new Set<ReturnType<typeof setTimeout>>();
  /** 层 → 档 → 最近到的一份。 */
  const own = new Map<string, Map<number, Held>>();
  const scaled = new WeakMap<PixelBlock, Map<number, PixelBlock>>();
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
  async function fetchColor(): Promise<void> {
    const { src } = picture;
    const lane = `color-${src}`;
    if (colorNow() || lanes.has(lane) || signal.aborted) return;
    lanes.add(lane);
    const to = widest();
    let tables: ScreenTables | null = null;
    try {
      ({ tables } = await layers.made({ do: 'screen', src, to }, { signal }) as { tables: ScreenTables | null });
    } catch (error) {
      if (signal.aborted) return;
      if (passing(error)) { // 这会儿已经在看别的图就算了，换回来会再问
        lanes.delete(lane);
        if (src === picture.src) again(lane, () => void fetchColor());
        return;
      }
      if (src === picture.src) failed((error as Error).message);
    }
    lanes.delete(lane);
    waits.delete(lane);
    colors.set(src, colorOf(tables, to));
    if (src === picture.src) arrived();
  }

  /* ---- 原图 ---- */

  const missing = (n: number): Tile[] => (wanted.get(n) ?? []).filter((tile) => !tiles.get(n)?.has(tileKey(tile)) && !refused.has(`${n} ${tileKey(tile)}`));
  async function fetchTiles(n: number): Promise<void> {
    const lane = `tiles-${n}`;
    const next = missing(n).slice(0, EACH);
    if (lanes.has(lane) || signal.aborted) return;
    if (next.length === 0) return void waits.delete(lane); // 等着再试的那一趟到点了，已经没有要的：下回要就当场取
    lanes.add(lane);
    const { src } = picture;
    try {
      const answer = await layers.made({ do: 'tiles', n, slot: `${layers.page}-tiles-${n}`, src, tiles: next }, { signal });
      await Promise.all(('tiles' in answer ? answer.tiles : []).map(async ({ tile, key }) => {
        const { w, h, data } = await decodePng(await layers.bytes(key, { signal }));
        if (src !== picture.src || signal.aborted || (resting && n !== coarse)) return;
        if (!tiles.has(n)) tiles.set(n, new Map());
        tiles.get(n)!.set(tileKey(tile), { w, h, at: [tile[0] * TILE, tile[1] * TILE], data });
        trim();
        arrived();
      }));
      waits.delete(lane);
    } catch (error) {
      if (signal.aborted) return;
      if (src === picture.src) {
        if (passing(error)) again(lane, () => void fetchTiles(n));
        else {
          waits.delete(lane);
          for (const tile of next) refused.add(`${n} ${tileKey(tile)}`);
          failed((error as Error).message);
        }
      }
      lanes.delete(lane);
      if (src !== picture.src || !passing(error)) void fetchTiles(n);
      return;
    }
    lanes.delete(lane);
    void fetchTiles(n);
  }
  /** 太多了就从最久没用的丢起：最粗的一档、眼前正要的不丢。 */
  function trim(): void {
    let sum = 0;
    for (const level of tiles.values()) for (const { w, h } of level.values()) sum += w * h;
    for (const [n, level] of tiles) {
      if (n === coarse) continue;
      const kept = new Set((wanted.get(n) ?? []).map(tileKey));
      for (const [key, { w, h }] of level) {
        if (sum <= budget) return;
        if (kept.has(key)) continue;
        level.delete(key);
        sum -= w * h;
      }
    }
  }

  /* ---- 字、小图 ---- */

  // 照底下那张图的色彩算出来的：sRGB 的都一样，别的换了图就得重来。
  const keyOf = (layer: Layer): string => JSON.stringify([picture.space === 'srgb' ? null : picture.src, ...(isText(layer) ? [layer.text, lightOf(layer)] : [layer.px, layer.size])]);
  async function fetchLayer(n: number, id: string): Promise<void> {
    const lane = `${id}-${n}`;
    const layer = asking.get(lane);
    if (!layer || lanes.has(lane) || signal.aborted) return;
    const key = keyOf(layer);
    if (own.get(id)?.get(n)?.key === key || refused.has(`${n} ${key}`)) {
      asking.delete(lane);
      return;
    }
    lanes.add(lane);
    const { src } = picture;
    const slot = `${layers.page}-${lane}`;
    let retry = false;
    try {
      const made = await layers.made(isText(layer) ? { do: 'text', n, slot, src, text: layer.text!, glow: layer.glow ?? null } : { do: 'scale', n, slot, src, px: layer.px!, size: layer.size! }, { signal }) as MadeOne;
      const block: PixelBlock = { w: made.w, h: made.h, at: made.at ?? [0, 0], data: await inflate(await layers.bytes(made.key, { signal })), ...(made.glow ? { glow: made.glow } : {}) };
      if (signal.aborted) return;
      if (!own.has(id)) own.set(id, new Map());
      const mine = own.get(id)!;
      // 换了样以后头一份到了：别档的旧样子不留了。
      const now = asking.get(lane);
      if (now && keyOf(now) === key) for (const one of [...mine.values()]) if (one.key !== key) mine.delete(one.n);
      const full = (made as { size?: Size }).size ?? { at: [block.at[0] * n, block.at[1] * n], w: block.w * n, h: block.h * n };
      mine.set(n, { n, key, block, ink: inkOf(block), size: sizeOf(layer), light: lightOf(layer), full });
      waits.delete(lane);
      arrived();
    } catch (error) {
      if (signal.aborted) return;
      retry = passing(error);
      if (!retry) {
        waits.delete(lane);
        refused.add(`${n} ${key}`);
        failed((error as Error).message);
      }
    }
    lanes.delete(lane);
    if (retry) again(lane, () => void fetchLayer(n, id));
    else void fetchLayer(n, id); // 取的时候又变了
  }
  /** 手上哪一份最像：一样的里挑离这一档最近的，没有一样的就用旧的。 */
  function nearest(layer: Layer, n: number): Held | null {
    const key = keyOf(layer);
    const all = [...(own.get(layer.id)?.values() ?? [])];
    const same = all.filter((one) => one.key === key);
    return (same.length > 0 ? same : all).sort((a, b) => Math.abs(Math.log2(a.n / n)) - Math.abs(Math.log2(b.n / n)))[0] ?? null;
  }
  function layerPiece(n: number, layer: Layer): PixelBlock | null {
    const found = nearest(layer, n);
    if (found?.n !== n || found.key !== keyOf(layer)) {
      asking.set(`${layer.id}-${n}`, layer);
      void fetchLayer(n, layer.id);
    }
    if (!found) return null;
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

  return {
    coarse: () => coarse,
    picture(canvas) {
      if (canvas.src === picture.src) return;
      picture = { src: canvas.src, space: canvas.space };
      void fetchColor();
      coarse = LEVELS.find((n) => Math.ceil(canvas.w / n) <= TILE && Math.ceil(canvas.h / n) <= TILE) ?? 8;
      tiles = new Map();
      wanted = new Map();
      refused.clear();
    },
    color: colorNow,
    want(n, list) {
      wanted.set(n, list);
      const level = tiles.get(n);
      for (const tile of list) { // 用着的挪到后面
        const block = level?.get(tileKey(tile));
        if (!block) continue;
        level!.delete(tileKey(tile));
        level!.set(tileKey(tile), block);
      }
      if (!waits.has(`tiles-${n}`)) void fetchTiles(n);
    },
    has: (n, tile) => tiles.get(n)?.has(tileKey(tile)) ?? false,
    coming: (n, tile) => !tiles.get(n)?.has(tileKey(tile)) && !refused.has(`${n} ${tileKey(tile)}`),
    of: (n, layer) => (layer.kind === 'photo' ? [...(tiles.get(n)?.values() ?? [])] : layerPiece(n, layer)),
    held: (layer) => {
      const key = keyOf(layer);
      const all = [...(own.get(layer.id)?.values() ?? [])].sort((a, b) => a.n - b.n);
      const found = all.find((one) => one.key === key) ?? all[0];
      if (!found) return null;
      const k = sizeOf(layer) / found.size;
      const { at, w, h } = found.full;
      return { ...found, n: found.n * k, same: found.key === key, full: k === 1 ? found.full : { at: [Math.round(at[0] * k), Math.round(at[1] * k)], w: Math.round(w * k), h: Math.round(h * k) } };
    },
    fresh: (n, layer) => own.get(layer.id)?.get(n)?.key === keyOf(layer) || refused.has(`${n} ${keyOf(layer)}`),
    settled: () => lanes.size === 0 && later.size === 0 && LEVELS.every((n) => missing(n).length === 0),
    rest(on) {
      resting = on;
      if (on) for (const kept of [tiles, wanted]) for (const n of [...kept.keys()]) if (n !== coarse) kept.delete(n);
    },
    stop() {
      halt.abort();
      for (const timer of later) clearTimeout(timer);
      // 解好的像素当场放手，不等谁把这一份也放了。
      for (const kept of [tiles, own, asking, wanted, colors]) kept.clear();
    },
  };
}
