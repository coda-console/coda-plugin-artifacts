// 已修改（Coda Artifacts）：新增文件。见 vendor/open-artifacts/CHANGES.md。
/**
 * 舞台：一张铺满内容那一块的画布，照镜头取哪一档，一格一格合成、一格一格补。画的是眼前的那一张（裁过、转过、加过边的），多大问 sight.ts。
 *
 * - 档：每边缩 1、2、4、8 倍。挑合成的一点在屏幕上约占 0.77 到 1.54 点的那一档；最粗的一档整张都合成，一直垫着。
 *   整份文档照档缩了再合成（`scene`）；不缩的那一档和写进文件的一模一样。
 * - 格：256 见方。一格要的原图没到齐就先不画，用粗一档（或已经有的细一档）的那一片垫着，每格只从一处取，半透明的不会叠出两层。
 * - 内容、像素变了：比前后两份合成单子（{@link changedAt}），只重算动了的格；旧的照画，这一批都算好了一起换，不会一半新一半旧。手按着时隔点算，松手补成整的。
 * - 颜色：合成照文件自己的数，贴上去那一下才换成屏幕认得的（color.ts）；一格算好就换好，所以只换动了的那几格。怎么换还没问到就先不画。合成的结果不从画布读回来。
 */
import type { LayersCode, PictureCanvas, PictureDocs, PicturePlane, PictureScene } from '@openartifactsai/runtime';
import type { Camera } from './camera.ts';
import { LEVELS, TILE, type Layer, type Pieces, type Tile } from './pieces.ts';
import type { Sight } from './sight.ts';

const CELL = 256;
/** 一帧里算格子最多用这么久，毫秒。 */
const BUDGET_MS = 10;

type Box = [left: number, top: number, right: number, bottom: number];
/** 叠上去的一层：什么样（`look`）、画得到哪儿。 */
interface Part { look: string; box: Box }
/** 原图切成的几块并成一层：哪几块在手上不算变，一格要的那块没到之前本来就不算。 */
function partsOf({ w, h, layers }: PictureScene): Part[] {
  const out: Part[] = [];
  for (const layer of layers) {
    const all: Box = [0, 0, w, h];
    if (layer.id === 'photo' && layer.kind === 'pixel') {
      const look = JSON.stringify(['photo', layer.opacity, layer.blend]);
      if (out.at(-1)?.look !== look) out.push({ look, box: all });
      continue;
    }
    const part = { look: JSON.stringify(layer), box: all };
    out.push(part);
    const at = layer.kind === 'pixel' ? layer : layer.kind === 'adjust' ? layer.mask : undefined;
    if (at) part.box = [at.at[0], at.at[1], at.at[0] + at.w, at.at[1] + at.h];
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
}

export interface Stage {
  /** 换成这一份来画。`held`：手还按着；`hidden`：这一层先不画，像素照取（它的字正画在输入框里）。 */
  show(docs: PictureDocs, held?: boolean, hidden?: string | null): void;
  /** 有像素到了。 */
  arrived(): void;
  /** 那块地方变了大小。 */
  resize(): void;
  /** 眼前的都是最细的、整的了。 */
  settled(): boolean;
  /** 这张图画出来过：眼前每一格都有东西可画，粗一点的也算。换了一张重新算。 */
  painted(): boolean;
  /** 眼前没有等着重算、等着原图的格子：交来的样子已经在屏幕上了。 */
  shown(): boolean;
  /** 照这一档合成出来的一块（左上、宽高都照那一档数）：测试拿去和别处算的逐点比。像素没到齐是 `null`。 */
  look(n: number, x: number, y: number, w: number, h: number): Uint8ClampedArray | null;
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
  sight: Pick<Sight, 'plane' | 'sizeOf'>;
  camera: Camera;
  /** 最多留几格。 */
  most: number;
  /** 头一回画出来了（{@link Stage.painted}）。 */
  first(): void;
  /** 有人问过 {@link Stage.shown}、答的是还没有：画完了说一声。 */
  drew(): void;
}

export function createStage({ canvas, paper, code: { core, scene: { scene: sceneOf } }, pieces, sight, camera, most, first, drew }: StageHost): Stage {
  let docs: PictureDocs | null = null;
  let picture: PictureCanvas | null = null;
  let plane: PicturePlane | null = null;
  let held = false;
  let hidden: string | null = null;
  let brush: CanvasRenderingContext2D | null = null;
  let space: PredefinedColorSpace = 'srgb';
  const levels = new Map<number, Map<string, Cell>>();
  const scenes = new Map<number, [PictureScene, unknown]>(); // 档 → 交给合成的那一份；内容或像素变了就作废
  const parts = new Map<number, Part[]>(); // 档 → 格子是照哪一叠算的：和新的比，看哪几格要重算
  let frame = 0;
  let clock = 0;
  let drawn = 0;
  let stopped = false;
  let painted = false;
  let resting = false;
  let owed = false; // 答过「还没画完」，画完了要说一声
  /** 隔点算一格要多久，边算边量：手按着时照它定隔几点。 */
  let cost = 4;

  const sizeAt = (n: number): [number, number] => [Math.ceil(plane!.w / n), Math.ceil(plane!.h / n)];
  const ratio = (): number => canvas.ownerDocument.defaultView!.devicePixelRatio || 1;
  const levelNow = (): number => {
    const dots = camera.get().zoom * ratio();
    return Math.min(pieces.coarse(), [...LEVELS].reverse().find((n) => dots * n < 1.54) ?? 1);
  };
  const cellAt = (n: number, x: number, y: number): Cell => {
    if (!levels.has(n)) levels.set(n, new Map());
    const level = levels.get(n)!;
    const key = `${x},${y}`;
    if (!level.has(key)) level.set(key, { image: null, next: null, stale: true, rough: false, used: 0 });
    return level.get(key)!;
  };
  const tileOf = (x: number, y: number): Tile => [Math.floor((x * CELL) / TILE), Math.floor((y * CELL) / TILE)];
  /** 一格要的到了没有：怎么换颜色，和原图。原图藏着的不用等。 */
  const fed = (n: number, x: number, y: number): boolean => {
    if (!pieces.color()) return false;
    return pieces.has(n, tileOf(x, y)) || Boolean((docs!.get('layers/photo') as { hidden?: true } | undefined)?.hidden);
  };
  function sceneAt(n: number): [PictureScene, unknown] {
    if (!scenes.has(n)) {
      // 照裁过的样子画；字、小图挪到哪，照不缩时的大小定。
      const how = { n, framed: true, sizeOf: sight.sizeOf, pieceOf(layer: Layer) {
        const piece = pieces.of(n, layer);
        return layer.id === hidden ? null : piece;
      } };
      const made = sceneOf(docs!, how);
      scenes.set(n, made);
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

  function compose(n: number, x: number, y: number, cell: Cell, step: number): void {
    const [W, H] = sizeAt(n);
    const [w, h] = [Math.min(CELL, W - x * CELL), Math.min(CELL, H - y * CELL)];
    const [cols, rows] = [Math.ceil(w / step), Math.ceil(h / step)];
    const [scene, get] = sceneAt(n);
    core.ready(scene, get, x * CELL, y * CELL, cols, rows, step); // 圈的蒙版只算头一回，不算在一格多久里
    const began = performance.now();
    const color = pieces.color()!;
    const pixels = color.paint(core.render(scene, get, x * CELL, y * CELL, cols, rows, step));
    cost = cost * 0.7 + (performance.now() - began) * step * step * 0.3;
    const image = canvas.ownerDocument.createElement('canvas');
    image.width = cols;
    image.height = rows;
    image.getContext('2d', { colorSpace: color.space })!.putImageData(new ImageData(pixels, cols, rows, { colorSpace: color.space }), 0, 0);
    cell.stale = false;
    cell.rough = step > 1;
    if (cell.image) cell.next = image;
    else cell.image = image;
    drawn += 1;
  }
  /** 眼前的几格，中间的在前。 */
  function around(n: number): [number, number][] {
    const { clientWidth, clientHeight } = canvas;
    const [W, H] = sizeAt(n);
    const side = CELL * n;
    const [near, end] = [camera.fromScreen([0, 0]), camera.fromScreen([clientWidth, clientHeight])];
    const range = (i: 0 | 1, count: number): [number, number] => [Math.max(0, Math.floor(near[i] / side)), Math.min(Math.ceil(count / CELL), Math.ceil(end[i] / side))];
    const [[left, right], [top, bottom]] = [range(0, W), range(1, H)];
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
    return all.map((one) => ({ ...one, cell: cellAt(one.n, one.x, one.y) })).filter(({ n: level, x, y, cell }) => (cell.stale || (cell.rough && !held)) && fed(level, x, y));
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
    for (let up = n * 2; up <= 8; up *= 2) {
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
    const tilesOf = (level: number, cells: [number, number][]): Tile[] => {
      const out = new Map<string, Tile>();
      for (const [x, y] of cells) {
        const tile = tileOf(x, y);
        out.set(tile.join(), tile);
      }
      return [...out.values()];
    };
    const coarse = pieces.coarse();
    pieces.want(coarse, tilesOf(coarse, everywhere(coarse)));
    for (const level of LEVELS) {
      if (level === coarse) continue;
      if (level !== n) scenes.delete(level); // 它拿着那一档的像素，不用了就放手；再用到时照那时的重做，和 `parts` 比
      pieces.want(level, level === n ? tilesOf(n, around(n)) : []);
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
    const n = levelNow();
    ask(n);
    if (!brush) return; // 还不知道开哪一种画布，原图先取着
    const list = todo(n);
    const began = performance.now();
    // 手按着：这一帧就得全跟上，隔点算到 24 毫秒里算得完。
    const step = held ? [1, 2, 4].find((one) => (cost / one ** 2) * list.length <= 24) ?? 4 : 1;
    let done = 0;
    for (const { n: level, x, y, cell } of list) {
      if (!held && done > 0 && performance.now() - began > BUDGET_MS) break;
      compose(level, x, y, cell, step);
      done += 1;
    }
    // 眼前这一档还有旧的没算完，就先都不换。
    if (!list.slice(done).some((one) => one.n === n && one.cell.image)) {
      for (const cells of levels.values()) for (const cell of cells.values()) if (cell.next) [cell.image, cell.next] = [cell.next, null];
    }
    present(n);
    trim(n);
    if (done < list.length) soon();
    if (!painted && full(n)) {
      painted = true;
      first();
    }
    if (owed && whole()) {
      owed = false;
      drew();
    }
  }
  function whole(): boolean {
    if (resting || frame !== 0 || docs === null || picture === null) return false;
    const n = levelNow();
    if (todo(n).some((one) => one.n === n)) return false;
    // 这一档的原图还在路上：屏幕上是别的档、从前的样子。
    return !around(n).some(([x, y]) => cellAt(n, x, y).stale && pieces.coming(n, tileOf(x, y)));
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
    show(next, now = false, without = null) {
      const was = without === hidden ? docs : null;
      hidden = without;
      const released = held && !now;
      held = now;
      if (next === was) {
        if (released) soon();
        return;
      }
      docs = next;
      const size = next.get('canvas') as PictureCanvas;
      const had = plane;
      const has = (plane = sight.plane(next));
      if (picture?.src !== size.src) {
        picture = size;
        painted = false;
        levels.clear();
        scenes.clear();
        parts.clear();
        pieces.picture(size);
        open();
        resize();
      } else {
        picture = size;
        scenes.clear();
        // 眼前的那一张换了大小：格子是照原来那么大切的，边上的几格对不上。
        if (had && (had.w !== has.w || had.h !== has.h)) for (const kept of [levels, parts]) kept.clear();
      }
      soon();
    },
    arrived() {
      if (!docs) return;
      open();
      scenes.clear();
      soon();
    },
    resize,
    shown() {
      const yes = whole();
      owed = !yes;
      return yes;
    },
    painted: () => painted,
    settled: () => !resting && frame === 0 && docs !== null && picture !== null && todo(levelNow()).length === 0 && pieces.settled(),
    look(n, x, y, w, h) {
      if (!docs || !picture) return null;
      const [W, H] = sizeAt(n);
      for (let v = Math.floor(y / TILE); v * TILE < Math.min(H, y + h); v++) for (let u = Math.floor(x / TILE); u * TILE < Math.min(W, x + w); u++) if (!pieces.has(n, [u, v])) return null;
      const [scene, get] = sceneAt(n);
      return core.render(scene, get, x, y, w, h, 1);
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
      docs = picture = null;
    },
  };
}
