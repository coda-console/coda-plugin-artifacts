// 已修改（Coda Artifacts）：新增文件。见 vendor/open-artifacts/CHANGES.md。
/**
 * 裁剪那一屏画在照片上下的：底下垫的（底色、模糊、透明的格子），上面的变暗、框、抓手、参考线、圆角、四个角、画的线，和手底下的放大镜。
 * 照片本身是舞台画的，这里一个点都不碰，只把画布露在照片和框以外的藏起来；加的边盖在照片上面，成品里那一圈就是底色。
 * 多大、在哪都问 crop.ts，换到屏幕问 camera.ts。
 */
import type { LayersCode } from '@openartifactsai/runtime';
import type { Crop } from './crop.ts';
import type { Desk } from './desk.ts';
import type { Pieces } from './pieces.ts';
import { degrees } from './ruler.ts';
import type { Bounds, Point } from './sight.ts';
import type { Sample, Stage } from './stage.ts';

/** 模糊的底比整张放大一点，边上不露。和 `lib/image/core.mjs` 一样。 */
const ZOOM = 1.12;
/** 做底、取边上颜色的料，长边这么多个点。 */
const BED = 192;
const GLASS = { radius: 52, corner: 2, point: 2.5 };
/** 放大镜离手多远。 */
const OFF = 78;

export interface CropFrame {
  /** 跟上眼前的；没在裁就全收掉。 */
  draw(): void;
  /** 照片四条边上的平均颜色，`#rrggbb`。 */
  tone(): string;
  stop(): void;
}
export interface CropFrameHost {
  crop: Crop;
  desk: Desk;
  /** 接手指的那一层；底垫在 `canvas` 下面。 */
  stage: HTMLElement;
  over: HTMLElement;
  /** 舞台此刻的画布：换颜色时会换一张。 */
  canvas(): HTMLCanvasElement;
  small: Stage['small'];
  pieces: Pick<Pieces, 'color'>;
  core: LayersCode['core'];
}

const one = (v: number): string => v.toFixed(1);
const path = (points: readonly Point[]): string => `M${points.map((p) => p.map(one).join(' ')).join('L')}`;

export function createCropFrame({ crop, desk, stage, over, canvas, small, pieces, core }: CropFrameHost): CropFrame {
  const { camera, touch } = desk;
  const { ownerDocument: page } = stage;
  /** 垫的那一块：底色、模糊的照片，都没有就是格子。 */
  const ground = (look: string): { box: HTMLElement; soft: HTMLCanvasElement } => {
    const box = page.createElement('div');
    box.className = `im-bed ${look}`;
    box.hidden = true;
    const soft = page.createElement('canvas');
    soft.style.transform = `scale(${ZOOM})`;
    box.append(soft);
    return { box, soft };
  };
  // 一块垫在照片底下，一块是加的边、盖在照片上面。
  const [bed, rim] = [ground('im-under'), ground('im-rim')];
  stage.prepend(bed.box);
  stage.append(rim.box);
  const svg = page.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('aria-hidden', 'true');
  const glass = page.createElement('canvas');
  glass.className = 'im-glass';
  glass.hidden = true;
  over.append(svg, glass);
  let drawn = '';

  /* ---- 底 ---- */

  /** 手上的取样：像素、取它时是哪一张台面、那张台面上框在哪。 */
  let seen: { from: Sample; table: string; at: Bounds; tone: string } | null = null;
  /** 眼前这一张的一小份：像素换没换问舞台。新的取不到，先用上一份，连它那时的框一起。 */
  function sample(): typeof seen {
    const { key, w, h, shot } = crop.table().plane;
    const table = JSON.stringify([key, w, h, shot]);
    const steady = seen?.table === table;
    if (steady) seen!.at = crop.rect();
    // 看原来的那一会儿台面上摆的不是算的那一张。手按着、台面也在换（拨尺子）：不重取，为了每一帧赶得上。
    if (crop.state.get().peek || (!steady && desk.trial()?.held)) return seen;
    const from = small(BED, seen?.from);
    if (from && from !== seen?.from) seen = { from, table, at: crop.rect(), tone: toneOf(from.block) };
    return seen;
  }
  const paint = ({ w, h, data }: { w: number; h: number; data: Uint8ClampedArray }, into: HTMLCanvasElement): CanvasRenderingContext2D => {
    const color = pieces.color()!;
    into.width = w;
    into.height = h;
    const brush = into.getContext('2d', { colorSpace: color.space })!;
    brush.putImageData(new ImageData(color.paint(new Uint8ClampedArray(data)), w, h, { colorSpace: color.space }), 0, 0);
    return brush;
  };
  /** 露着的照片最外面那一圈的平均。照屏幕的颜色取，再当 sRGB 的数记。 */
  function toneOf(block: { w: number; h: number; data: Uint8ClampedArray }): string {
    const { w, h } = block;
    const { data } = paint(block, page.createElement('canvas')).getImageData(0, 0, w, h, { colorSpace: 'srgb' });
    const sum = [0, 0, 0];
    let count = 0;
    const add = (x: number, y: number): void => {
      const i = (y * w + x) * 4;
      if (data[i + 3]! < 200) return;
      count += 1;
      for (const k of [0, 1, 2]) sum[k]! += data[i + k]!;
    };
    const solid = (x: number, y: number): boolean => data[(y * w + x) * 4 + 3]! >= 200;
    for (let x = 0; x < w; x++) {
      const [top, bottom] = [first(h, (y) => solid(x, y)), first(h, (y) => solid(x, h - 1 - y))];
      if (top >= 0) add(x, top), add(x, h - 1 - bottom);
    }
    for (let y = 0; y < h; y++) {
      const [left, right] = [first(w, (x) => solid(x, y)), first(w, (x) => solid(w - 1 - x, y))];
      if (left >= 0) add(left, y), add(w - 1 - right, y);
    }
    return count === 0 ? '#ffffff' : `#${sum.map((v) => Math.round(v / count).toString(16).padStart(2, '0')).join('')}`;
  }
  function first(most: number, ok: (i: number) => boolean): number {
    for (let i = 0; i < most; i++) if (ok(i)) return i;
    return -1;
  }
  /** 糊好的那一块是照哪一份取样的哪一块。 */
  let softened: { from: Sample; cut: string } | null = null;
  /** 模糊的底：框里（不连边）合成好的那一块糊出来，盖满框连着四边。 */
  function soften(): boolean {
    const taken = sample();
    if (!taken) return false;
    const { k, block } = taken.from;
    const [l, t, r, b] = taken.at.map((v) => Math.round(v / k)) as Bounds;
    const [w, h] = [Math.max(1, r - l), Math.max(1, b - t)];
    const cut = `${l},${t},${w},${h}`;
    if (softened?.from === taken.from && softened.cut === cut) return true;
    // 框比照片大得多时，空的地方不用照着开。
    const [left, top, right, bottom] = [Math.max(l, 0), Math.max(t, 0), Math.min(r, block.w), Math.min(b, block.h)];
    if (right <= left || bottom <= top) return false;
    const data = new Uint8ClampedArray((right - left) * (bottom - top) * 4);
    for (let y = top; y < bottom; y++) data.set(block.data.subarray((y * block.w + left) * 4, (y * block.w + right) * 4), (y - top) * (right - left) * 4);
    const made = core.soft(data, right - left, bottom - top);
    if (!made) return false;
    for (const { soft } of [bed, rim]) paint(made, soft);
    softened = { from: taken.from, cut };
    return true;
  }
  function lay(): void {
    const { peek, tool } = crop.state.get();
    const { fill, pad } = crop.look();
    const alone = peek || tool === 'quad';
    const { w, h } = crop.table().plane;
    const [l, t, r, b] = camera.boxToScreen(alone ? [0, 0, w, h] : crop.whole());
    const blur = !alone && fill === 'blur' && soften();
    for (const { box, soft } of [bed, rim]) {
      soft.hidden = !blur;
      Object.assign(box.style, { left: `${one(l)}px`, top: `${one(t)}px`, width: `${one(r - l)}px`, height: `${one(b - t)}px`, background: !alone && fill.startsWith('#') ? fill : '' });
    }
    const [L, T, R, B] = camera.boxToScreen(crop.rect());
    const inner: Point[] = [[L, T], [R, T], [R, B], [L, B]];
    rim.box.hidden = alone || !pad.some((v) => v > 0);
    if (!rim.box.hidden) rim.box.style.clipPath = `path(evenodd, "${path([[0, 0], [r - l, 0], [r - l, b - t], [0, b - t]])}Z${path(inner.map(([x, y]) => [x - l, y - t]))}Z")`;
    // 照片外面、框外面的字和小图成品里没有，也压不暗：不露。
    clip(alone ? '' : `path("${path(round(screen(crop.table().photo)))}Z${path(inner)}Z")`);
  }
  /** 理成顺时针：和框叠着的地方，两圈同一个方向才都算里面。 */
  function round(points: Point[]): Point[] {
    const area = points.reduce((sum, [x, y], i) => {
      const [u, v] = points[(i + 1) % points.length]!;
      return sum + x * v - u * y;
    }, 0);
    return area < 0 ? [...points].reverse() : points;
  }
  let clipped: HTMLCanvasElement | null = null;
  function clip(to: string): void {
    const now = canvas();
    if (clipped && clipped !== now) clipped.style.clipPath = '';
    clipped = to ? now : null;
    if (now.style.clipPath !== to) now.style.clipPath = to;
  }

  /* ---- 框 ---- */

  const screen = (points: readonly Point[]): Point[] => points.map(camera.toScreen);
  function guides([a, b, c, d]: Bounds): string {
    const { guide } = crop.state.get();
    const cuts = (list: readonly number[]): string => list.map((k) => `M${one(a + (c - a) * k)} ${one(b)}V${one(d)}M${one(a)} ${one(b + (d - b) * k)}H${one(c)}`).join('');
    if (guide === 'none') return '';
    if (guide === 'third') return cuts([1 / 3, 2 / 3]);
    if (guide === 'gold') return cuts([0.382, 0.618]);
    if (guide === 'diag') return `M${one(a)} ${one(b)}L${one(c)} ${one(d)}M${one(c)} ${one(b)}L${one(a)} ${one(d)}`;
    const step = Math.max(c - a, d - b) / 10;
    let out = '';
    for (let x = a + step; x < c - 1; x += step) out += `M${one(x)} ${one(b)}V${one(d)}`;
    for (let y = b + step; y < d - 1; y += step) out += `M${one(a)} ${one(y)}H${one(c)}`;
    return out;
  }
  function grips([a, b, c, d]: Bounds): string {
    const side = Math.min(c - a, d - b);
    const long = Math.min(touch ? 22 : 18, side / 4);
    const [out, bar] = [1.5, touch ? 13 : 11];
    let line = '';
    for (const [x, y, u, v] of [[a, b, 1, 1], [c, b, -1, 1], [c, d, -1, -1], [a, d, 1, -1]] as const) line += `M${one(x + u * long)} ${one(y - v * out)}H${one(x - u * out)}V${one(y + v * long)}`;
    if (c - a > 100) for (const y of [b - out, d + out]) line += `M${one((a + c) / 2 - bar)} ${one(y)}h${2 * bar}`;
    if (d - b > 100) for (const x of [a - out, c + out]) line += `M${one(x)} ${one((b + d) / 2 - bar)}v${2 * bar}`;
    return `<path class="im-f-grip im-f-grip-back" d="${line}"/><path class="im-f-grip" d="${line}"/>`;
  }
  /** 成品切掉的四个角：盖上底下那种白或格子。 */
  function rounded([a, b, c, d]: Bounds, round: number, flat: boolean): string {
    if (round <= 0) return '';
    const r = (Math.min(c - a, d - b) / 200) * round;
    const arc = (x: number, y: number): string => `A${one(r)} ${one(r)} 0 0 0 ${one(x)} ${one(y)}`;
    return `<defs><pattern id="im-check" width="20" height="20" patternUnits="userSpaceOnUse"><rect class="im-ck-a" width="20" height="20"/><path class="im-ck-b" d="M10 0h10v10H10zM0 10h10v10H0z"/></pattern></defs>`
      + `<path data-round="" fill="${flat ? '#fff' : 'url(#im-check)'}" fill-rule="evenodd" d="M${one(a)} ${one(b)}H${one(c)}V${one(d)}H${one(a)}ZM${one(a + r)} ${one(b)}${arc(a, b + r)}V${one(d - r)}${arc(a + r, d)}H${one(c - r)}${arc(c, d - r)}V${one(b + r)}${arc(c - r, b)}Z"/>`;
  }
  /** 框底下跟着写的：成品多大；转着的写几度。 */
  function tag([a, , c, d]: Bounds): string {
    const { out, tilt } = crop.look();
    const text = desk.trial()?.id === undefined ? '' : turning() ? degrees(tilt) : `${out.w} × ${out.h}`;
    if (!text) return '';
    const w = text.length * 7.2 + 18;
    const { clientWidth, clientHeight } = stage;
    const low = clientHeight - 60;
    const y = d + 34 > low ? Math.min(d, low) - 34 : d + 10;
    const x = Math.max(w / 2 + 6, Math.min(clientWidth - w / 2 - 6, (a + c) / 2));
    return `<g class="im-tag" transform="translate(${one(x)} ${one(y)})"><rect x="${one(-w / 2)}" width="${one(w)}" height="24" rx="12"/><text y="16.5" text-anchor="middle">${text}</text></g>`;
  }
  /** 正拨着的是角度。 */
  const turning = (): boolean => {
    const box = desk.trial()?.set['box'] as { tilt: number } | null | undefined;
    const was = (desk.layers.docs().get('frame') as { box?: { tilt: number } } | undefined)?.box?.tilt ?? 0;
    return box !== undefined && (box?.tilt ?? 0) !== was;
  };
  /** 拉四个角：四点围着的亮着，别处压暗；里面的线照透视走，和纸边平行就是对上了。 */
  function corners(quad: readonly Point[]): string {
    const { w, h } = crop.table().plane;
    const [p, all] = [screen(quad.map((q) => (desk.sight.onPlane(desk.docs(), q) ?? q) as Point)), screen([[0, 0], [w, 0], [w, h], [0, h]])];
    const { ready } = crop.look();
    let inner = '';
    if (ready) {
      const [[x0, y0], [x1, y1], [x2, y2], [x3, y3]] = p as [Point, Point, Point, Point];
      const [dx1, dx2, sx, dy1, dy2, sy] = [x1 - x2, x3 - x2, x0 - x1 + x2 - x3, y1 - y2, y3 - y2, y0 - y1 + y2 - y3];
      const under = dx1 * dy2 - dx2 * dy1;
      const [g, k] = [(sx * dy2 - dx2 * sy) / under, (dx1 * sy - sx * dy1) / under];
      const at = (u: number, v: number): Point => {
        const far = g * u + k * v + 1;
        return [((x1 - x0 + g * x1) * u + (x3 - x0 + k * x3) * v + x0) / far, ((y1 - y0 + g * y1) * u + (y3 - y0 + k * y3) * v + y0) / far];
      };
      for (const part of [1 / 3, 2 / 3]) inner += path([at(part, 0), at(part, 1)]) + path([at(0, part), at(1, part)]);
    }
    return `<path class="im-dim" fill-rule="evenodd" d="${path(all)}Z${path(p)}Z"/><path class="im-f-back im-third" d="${inner}"/><path class="im-third" d="${inner}"/><path class="im-f-back" d="${path(p)}Z"/><path class="im-f${ready ? '' : ' im-bad'}" d="${path(p)}Z"/>`
      + p.map(([x, y], i) => `<circle class="im-dot" data-corner="${i}" cx="${one(x)}" cy="${one(y)}" r="7"/>`).join('');
  }
  const stroke = (points: readonly Point[], look: string): string => `<path class="im-f-back" d="${path(points)}"/><path class="${look}" d="${path(points)}"/>`;
  function lines(): string {
    const { peek, tool, quad, line, along, lit } = crop.state.get();
    if (peek) return '';
    if (tool === 'quad') return corners(quad!);
    const table = crop.table();
    const [frame, all] = [camera.boxToScreen(crop.rect()), camera.boxToScreen(crop.whole())];
    const { round, pad } = crop.look();
    const [a, b, c, d] = frame;
    const [A, B, C, D] = all;
    const at = `x="${one(a)}" y="${one(b)}" width="${one(c - a)}" height="${one(d - b)}"`;
    const flat = ['jpeg', 'cmyk'].includes(desk.paper()!.kind);
    let out = `<defs><clipPath id="im-out"><path clip-rule="evenodd" d="M-9999-9999H19999V19999H-9999ZM${one(A)} ${one(B)}H${one(C)}V${one(D)}H${one(A)}Z"/></clipPath></defs><path class="im-dim" clip-path="url(#im-out)" d="${path(screen(table.photo))}Z"/>`;
    if (pad.some((v) => v > 0)) out += `<path class="im-f-whole" d="${path([[A, B], [C, B], [C, D], [A, D]])}Z"/>`;
    out += `${rounded(all, round, flat)}<rect class="im-f-back" ${at}/><rect class="im-f" data-frame="" ${at}/>`;
    if (crop.live() || lit) {
      const inner = guides(frame);
      if (inner) out += `<path class="im-f-back im-third" d="${inner}"/><path class="im-third" data-guide="" d="${inner}"/>`;
    }
    if (line) out += stroke(screen(line), 'im-drawn');
    const flatOn = along?.map((p) => desk.sight.onPlane(desk.docs(), p));
    if (flatOn && flatOn.every((p) => p !== null)) out += stroke(screen(flatOn as Point[]), 'im-along');
    return `${out}${tool === 'line' ? '' : grips(frame)}${crop.live() && !touch ? tag(all) : ''}`;
  }

  /* ---- 放大镜 ---- */

  /** 拉四个角、画线，和 iPhone 上拖角拖边时：手底下那一处放大了摆到旁边。照着已经画好的那张画布取。 */
  function magnify(): void {
    const { holding, quad, line, tool } = crop.state.get();
    const point = holding?.what === 'corner' && tool === 'quad' ? nearest(quad!, holding.spot) : holding?.what === 'line' && line ? camera.toScreen(line[1]) : null;
    const edge = touch && holding?.hand ? holding.hand : null;
    glass.hidden = !holding || (!point && !edge);
    if (glass.hidden) return;
    const { radius } = GLASS;
    const dots = Math.min(3, page.defaultView!.devicePixelRatio || 1);
    const size = Math.round(radius * 2 * dots);
    if (glass.width !== size) glass.width = glass.height = size;
    const [hx, hy] = holding!.spot;
    const [a, b, c, d] = camera.boxToScreen(crop.rect());
    const [x, y] = point ?? [edge![0] < 0 ? a : edge![0] > 0 ? c : Math.min(c, Math.max(a, hx)), edge![1] < 0 ? b : edge![1] > 0 ? d : Math.min(d, Math.max(b, hy))];
    const times = point ? GLASS.point : GLASS.corner;
    const brush = glass.getContext('2d')!;
    const from = canvas();
    const reach = radius / times;
    const k = from.width / Math.max(1, from.clientWidth);
    brush.setTransform(1, 0, 0, 1, 0, 0);
    brush.fillStyle = getComputedStyle(page.body).backgroundColor;
    brush.fillRect(0, 0, size, size);
    brush.setTransform(dots * times, 0, 0, dots * times, dots * (radius - x * times), dots * (radius - y * times));
    if (!point) {
      brush.fillStyle = bed.box.style.background || (page.defaultView!.matchMedia('(prefers-color-scheme: dark)').matches ? '#333336' : '#eeeef0');
      brush.fillRect(a, b, c - a, d - b);
    }
    // 超出画布的一截自己裁掉：照出去的数取，有的浏览器什么都不画。
    const [l, t, r, u] = [Math.max(0, x - reach), Math.max(0, y - reach), Math.min(from.clientWidth, x + reach), Math.min(from.clientHeight, y + reach)];
    if (r > l && u > t) brush.drawImage(from, l * k, t * k, (r - l) * k, (u - t) * k, l, t, r - l, u - t);
    const outline = (color: string, width: number): void => {
      brush.strokeStyle = color;
      brush.lineWidth = width;
      brush.stroke();
    };
    brush.beginPath();
    if (point && tool === 'quad') {
      for (const p of quad!) brush.lineTo(...camera.toScreen((desk.sight.onPlane(desk.docs(), p) ?? p) as Point));
      brush.closePath();
    } else if (point) for (const p of line!) brush.lineTo(...camera.toScreen(p));
    else brush.rect(a, b, c - a, d - b);
    outline('rgb(0 0 0 / .45)', 1.6);
    outline(holding!.what === 'line' ? '#ffd60a' : '#fff', 0.7);
    const { clientWidth } = stage;
    const above = hy - OFF - radius > 4;
    const left = Math.max(radius + 6, Math.min(clientWidth - radius - 6, above ? hx : hx + (hx > clientWidth / 2 ? -110 : 110)));
    const top = above ? hy - OFF : Math.max(radius + 6, hy);
    glass.style.transform = `translate(${one(left - radius)}px, ${one(top - radius)}px)`;
  }
  function nearest(quad: readonly Point[], spot: Point): Point {
    const all = quad.map((p) => camera.toScreen((desk.sight.onPlane(desk.docs(), p) ?? p) as Point));
    const far = all.map(([x, y]) => Math.hypot(x - spot[0], y - spot[1]));
    return all[far.indexOf(Math.min(...far))]!;
  }

  return {
    draw() {
      const on = crop.on() && desk.paper() !== null;
      stage.toggleAttribute('data-crop', on);
      bed.box.hidden = !on;
      if (on) lay();
      const next = on ? lines() : '';
      if (next !== drawn) svg.innerHTML = drawn = next;
      if (on) magnify();
      else {
        rim.box.hidden = glass.hidden = true;
        clip('');
        seen = null;
        softened = null;
      }
    },
    tone: () => sample()?.tone ?? '#e8e4da',
    stop() {
      for (const node of [bed.box, rim.box, svg, glass]) node.remove();
    },
  };
}
