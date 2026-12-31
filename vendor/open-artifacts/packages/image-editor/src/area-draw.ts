// 已修改（Coda Artifacts）：新增文件。见 vendor/open-artifacts/CHANGES.md。
/**
 * 圈着的一块画在画面上的：外面压暗、边上一圈虚线、线上的短条（能拖的地方）、框的把手、正跟着手走的那一段、手底下的放大镜。
 * 一样一个 `<path>`，哪样没变就不碰它；照片一个点都不重画。线是格子上抽稀过的点，画面动了只把它们换到屏幕上。
 */
import type { AreaHands, What } from './area-hands.ts';
import type { Draft } from './area-draft.ts';
import type { Bar } from './area-edge.ts';
import { cornersOf } from './area-place.ts';
import type { Desk } from './desk.ts';
import type { Bounds, Point } from './sight.ts';

const GLASS = { radius: 52, times: 2, /** 离手多远。 */ off: 78, aside: 110 };
const SUB = '#ff3b30';
/** 屏幕上的数写到小数点后一位。一圈几万个点每帧都要写，屏幕里的写过就记着。 */
const tenths: string[] = [];
function one(v: number): string {
  const n = Math.round(v * 10);
  return n >= 0 && n < 40_000 ? (tenths[n] ??= String(n / 10)) : String(n / 10);
}
function open(points: readonly Point[]): string {
  let path = '';
  for (const [x, y] of points) path += `${path ? 'L' : 'M'}${one(x)} ${one(y)}`;
  return path;
}
const shut = (points: readonly Point[]): string => (points.length === 0 ? '' : `${open(points)}Z`);

/** 四个角的直角、四条边中间的短条，压在线上往外一点。 */
function gripsOf([a, b, c, d]: Bounds, touch: boolean): string {
  if (c - a <= 24 || d - b <= 24) return '';
  const long = Math.min(touch ? 22 : 18, Math.min(c - a, d - b) / 4);
  const half = touch ? 13 : 11;
  const out = 1.5;
  let path = '';
  for (const [x, y, u, v] of [[a, b, 1, 1], [c, b, -1, 1], [c, d, -1, -1], [a, d, 1, -1]] as const) path += `M${one(x + u * long)} ${one(y - v * out)}H${one(x - u * out)}V${one(y + v * long)}`;
  if (c - a > 100) for (const y of [b - out, d + out]) path += `M${one((a + c) / 2 - half)} ${one(y)}h${2 * half}`;
  if (d - b > 100) for (const x of [a - out, c + out]) path += `M${one(x)} ${one((b + d) / 2 - half)}v${2 * half}`;
  return path;
}

export interface AreaDrawHost {
  draft: Draft;
  hands: Pick<AreaHands, 'tugging' | 'close'>;
  /** 外面不压暗：改着一层调色的圈，要看真颜色。 */
  bare(): boolean;
  desk: Desk;
  content: HTMLElement;
  over: HTMLElement;
  /** 舞台此刻的画布：换颜色时会换一张。 */
  canvas(): HTMLCanvasElement;
}

export function createAreaDraw({ draft, hands, bare, desk, content, over, canvas }: AreaDrawHost): { draw(): void; stop(): void } {
  const { camera, hand, touch } = desk;
  const page = over.ownerDocument;
  const NS = 'http://www.w3.org/2000/svg';
  const svg = page.createElementNS(NS, 'svg');
  svg.setAttribute('aria-hidden', 'true');
  svg.classList.add('im-ring');
  const put = (look: string, into: Element = svg): SVGPathElement => {
    const node = page.createElementNS(NS, 'path');
    node.setAttribute('class', look);
    into.append(node);
    return node;
  };
  const clip = page.createElementNS(NS, 'clipPath');
  clip.id = 'im-shown';
  const defs = page.createElementNS(NS, 'defs');
  defs.append(clip);
  svg.append(defs);
  const cut = put('', clip);
  const dark = put('im-shade');
  dark.setAttribute('clip-path', 'url(#im-shown)');
  dark.setAttribute('fill-rule', 'evenodd');
  const parts = { back: put('im-loop-back'), line: put('im-loop'), more: put('im-more'), gripBack: put('im-f-grip im-f-grip-back'), grip: put('im-f-grip'), liveBack: put('im-live-back'), live: put('im-live') };
  const ping = page.createElementNS(NS, 'g');
  ping.innerHTML = '<circle class="im-ping-far" r="15"/><circle class="im-ping-dot" r="4.5"/>';
  svg.append(ping);
  const glass = page.createElement('canvas');
  glass.className = 'im-glass';
  glass.hidden = true;
  over.append(svg, glass);
  const given = new Map<Element, string>();
  const set = (node: Element, name: string, value: string): void => {
    if (given.get(node) === value) return;
    given.set(node, value);
    if (value) node.setAttribute(name, value);
    else node.removeAttribute(name);
  };

  /** 格子上的一圈 → 屏幕上的；落在消失线那一头的点不画。点多，格子、平面、镜头三步并成一步算。离上一个不到 `least` 的跳过。 */
  const screen = (points: readonly Point[], least = 0): Point[] => {
    const { cell, map } = draft.ground()!;
    const { x: left, y: top, zoom } = camera.get();
    const [a, b, c, d, e, f, g, h, i] = map as [number, number, number, number, number, number, number, number, number];
    const out: Point[] = [];
    let [lx, ly] = [1e9, 1e9];
    for (const [x, y] of points) {
      const [u, v] = [x * cell, y * cell];
      const k = g * u + h * v + i;
      if (!(k > 0)) continue;
      const at: Point = [((a * u + b * v + c) / k) * zoom + left, ((d * u + e * v + f) / k) * zoom + top];
      if (least > 0 && Math.abs(at[0] - lx) + Math.abs(at[1] - ly) < least) continue;
      [lx, ly] = at;
      out.push(at);
    }
    return out;
  };
  /** 自由圈的线上那种短条：顺着线转，压在线上往外一点（选中的一侧在 `dir` 的左手边）。 */
  function barOf({ at: [x, y], dir: [u, v], half }: Bar): string {
    const [at, along, out] = screen([[x, y], [x + u, y + v], [x + v, y - u]]);
    if (!at || !along || !out) return '';
    const far = Math.hypot(along[0] - at[0], along[1] - at[1]) || 1;
    const [a, b] = [(along[0] - at[0]) / far, (along[1] - at[1]) / far];
    // 画面左右翻了，外面就换到另一边。
    const side = (out[0] - at[0]) * b - (out[1] - at[1]) * a > 0 ? 1 : -1;
    const [cx, cy] = [at[0] + side * b * 1.5, at[1] - side * a * 1.5];
    const h = Math.min(13, half * far);
    return `M${one(cx - a * h)} ${one(cy - b * h)}L${one(cx + a * h)} ${one(cy + b * h)}`;
  }

  interface Look { /** 虚线、它里头（压暗时挖掉的）。 */ line: string; hole: string; shade: boolean; more: string; grips: string; live: string; wait: boolean }
  const NONE: Look = { line: '', hole: '', shade: false, more: '', grips: '', live: '', wait: false };
  function look(rim: string): Look {
    const ring = draft.ring();
    const tug = hands.tugging();
    const rings = (by: Point = [0, 0]): string => (ring ? draft.drawn(ring).rings.map((line) => shut(screen(by[0] || by[1] ? line.map(([x, y]): Point => [x + by[0], y + by[1]]) : line))).join('') : '');
    const edge = (invert: boolean, hole: string): Pick<Look, 'line' | 'hole' | 'shade'> => ({ line: hole + (invert ? rim : ''), hole: invert ? hole : rim + hole, shade: true });
    if (tug) {
      const { what, mode } = tug;
      const invert = ring?.invert ?? false;
      if (what.do === 'edge' && what.art) {
        const { still, live, dark: under } = what.art; // 压暗的边压在线底下，差半个点看不出来：挨着的不写，一帧省几毫秒
        return { ...NONE, line: still.map((line) => open(screen(line))).join('') + (invert ? rim : ''), hole: (invert ? '' : rim) + under.map((line) => shut(screen(line, 1))).join(''), shade: true, live: live.map((line) => open(screen(line))).join('') };
      }
      if (what.do === 'shift') return { ...NONE, ...edge(invert, rings(what.by)) };
      if (what.do === 'edge') return { ...NONE, ...edge(invert, rings()) };
      const box = camera.boxToScreen(what.box);
      const at = shut(cornersOf(box));
      if (mode !== null) return { ...NONE, ...edge(invert, rings()), more: at };
      return { ...NONE, ...edge(what.do !== 'new' && invert, at), grips: gripsOf(box, touch) };
    }
    if (!ring) return NONE;
    const asked = draft.asking();
    const wait = asked !== null && asked.mode === null;
    if (wait) return { ...NONE, line: rings(), wait };
    const live = draft.mode() === null ? draft.live() : null;
    const near = hands.close();
    return {
      ...NONE, ...edge(ring.invert, rings()),
      grips: live ? gripsOf(camera.boxToScreen(live), touch) : touch && draft.mode() === null && !asked ? draft.drawn(ring).bars.map(barOf).join('') : '',
      live: !touch && near ? open(screen(near)) : '',
    };
  }

  /** 手指上：手底下那一处放大了摆到旁边。照着已经画好的那张画布取，线照外面的再画一遍。 */
  function magnify(now: Look, rim: string): void {
    const tug = touch ? hands.tugging() : null;
    const on = tug !== null && tug.what.do !== 'slide' && tug.what.do !== 'shift';
    glass.hidden = !on;
    if (!tug || !on) return;
    const { radius, times } = GLASS;
    const dots = Math.min(3, page.defaultView!.devicePixelRatio || 1);
    const size = Math.round(radius * 2 * dots);
    if (glass.width !== size) glass.width = glass.height = size;
    const [hx, hy] = tug.now;
    const [x, y] = spotOf(tug.what, tug.now);
    const brush = glass.getContext('2d')!;
    const from = canvas();
    const reach = radius / times;
    const k = from.width / Math.max(1, from.clientWidth);
    brush.setTransform(1, 0, 0, 1, 0, 0);
    brush.fillStyle = getComputedStyle(page.body).backgroundColor;
    brush.fillRect(0, 0, size, size);
    brush.setTransform(dots * times, 0, 0, dots * times, dots * (radius - x * times), dots * (radius - y * times));
    // 超出画布的一截自己裁掉：照出去的数取，有的浏览器什么都不画。
    const [l, t, r, b] = [Math.max(0, x - reach), Math.max(0, y - reach), Math.min(from.clientWidth, x + reach), Math.min(from.clientHeight, y + reach)];
    if (r > l && b > t) brush.drawImage(from, l * k, t * k, (r - l) * k, (b - t) * k, l, t, r - l, b - t);
    brush.lineJoin = brush.lineCap = 'round';
    const line = (path: string, color: string, wide = 1): void => {
      if (!path) return;
      const shape = new Path2D(path);
      for (const [width, css] of [[wide * 2, 'rgb(255 255 255 / .9)'], [wide, color]] as const) {
        brush.lineWidth = width;
        brush.strokeStyle = css;
        brush.stroke(shape);
      }
    };
    if (now.shade) {
      brush.save();
      brush.clip(new Path2D(rim));
      brush.fillStyle = 'rgb(0 0 0 / .38)';
      brush.fill(new Path2D(now.hole), 'evenodd');
      brush.restore();
    }
    line(now.line, '#007aff');
    line(now.more, tug.mode === 'sub' ? SUB : '#007aff');
    line(now.live, '#007aff', 1.4);
    const { clientWidth } = content;
    const above = hy - GLASS.off - radius > 4;
    const left = Math.max(radius + 6, Math.min(clientWidth - radius - 6, above ? hx : hx + (hx > clientWidth / 2 ? -GLASS.aside : GLASS.aside)));
    const top = above ? hy - GLASS.off : Math.max(radius + 6, hy);
    glass.style.transform = `translate(${one(left - radius)}px, ${one(top - radius)}px)`;
  }
  /** 放大镜照着哪：拖边的是线去的那一点，框的是手拉着的那个角、那条边。 */
  function spotOf(what: What, now: Point): Point {
    if (what.do === 'edge') return screen([what.got?.tip ?? what.hit.at])[0] ?? now;
    if (what.do === 'shift') return now;
    const [a, b, c, d] = camera.boxToScreen(what.box);
    const [across, down] = what.grip;
    return [across < 0 ? a : across > 0 ? c : Math.max(a, Math.min(c, now[0])), down < 0 ? b : down > 0 ? d : Math.max(b, Math.min(d, now[1]))];
  }

  return {
    draw() {
      const here = hand.get().tool === 'area' ? draft.ground() : null;
      svg.style.display = here ? '' : 'none';
      if (!here) {
        glass.hidden = true;
        return;
      }
      const rim = shut(here.shown.map(camera.toScreen));
      const now = look(rim);
      if (bare()) now.shade = false;
      set(cut, 'd', rim);
      set(dark, 'd', now.shade ? now.hole : '');
      set(parts.back, 'd', now.wait ? '' : now.line);
      set(parts.line, 'd', now.line);
      parts.line.classList.toggle('im-wait', now.wait);
      set(parts.more, 'd', now.more);
      parts.more.classList.toggle('im-less', hands.tugging()?.mode === 'sub');
      set(parts.gripBack, 'd', now.grips);
      set(parts.grip, 'd', now.grips);
      set(parts.liveBack, 'd', now.live);
      set(parts.live, 'd', now.live);
      const asked = draft.asking();
      ping.style.display = asked ? '' : 'none';
      if (asked) {
        const [x, y] = camera.toScreen(asked.p);
        set(ping, 'transform', `translate(${one(x)} ${one(y)})`);
      }
      magnify(now, rim);
    },
    stop() {
      svg.remove();
      glass.remove();
    },
  };
}
