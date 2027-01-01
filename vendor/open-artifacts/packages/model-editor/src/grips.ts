// 已修改（Coda Artifacts）：新增文件。见 vendor/open-artifacts/CHANGES.md。
/**
 * 挪、转、改大小的手柄：画在模型上面的一层线，抓不抓得到照屏幕上的距离算。看着细，手指抓的地方有 44 点宽。
 * 这里只管画、抓没抓到、手拖了多少；拖了多少变成哪几件的什么数在 `moving.ts`。
 */
import type { Eye } from './eye.ts';
import type { At } from './stage.ts';
import type { Three, Vec3 } from './three.ts';

export type Mode = 'move' | 'turn' | 'size';
/** 现在该画哪一种、绕着哪、手指的设备上出哪一个圈。 */
export interface Gripping { mode: Mode; center: Vec3; ring: number }
/** 从抓住的那一刻起一共拖了多少：`by` 是米、弧度、倍数；大小没有轴。 */
export interface Pulled { mode: Mode; axis: number; by: number }
export interface Grips {
  /** 这一点抓得到哪一个；抓到了就拿着，直到 `release`。 */
  grab(at: At): boolean;
  pull(at: At): Pulled | null;
  release(): void;
  held(): boolean;
  /** 鼠标停在谁上面：亮起来。回答抓不抓得到。 */
  near(at: At | null): boolean;
  /** 跟着画面走。`words`：拖着时的读数。 */
  draw(now: Gripping | null, words: string, dark: boolean): void;
  /** 现在画着的几个各在屏幕上哪儿抓得住。测试台用。 */
  spots(): { axis: number; at: At }[];
  stop(): void;
}

/** 手柄画多长、圈多大、抓多宽，屏幕上的点。 */
const SIZES = { touch: { reach: 22, long: 96, ring: 92 }, mouse: { reach: 11, long: 84, ring: 78 } };
/** 箭头和视线快平行了就藏：轻轻一拖会飞很远。 */
const FACING = 0.95;
/** 圈快侧着对人时，照沿着圈拖了多远算。 */
const EDGE_ON = 0.18;
/** 转到 15 度整档附近吸一下。 */
const NOTCH = Math.PI / 12;
const CATCH = 0.055;
const INK = ['#e5484d', '#2f9e57', '#3b7ddd'];
const HELD = '#ff9f0a';
const TURNS = 72;

type Shape = { axis: number } & ({ kind: 'line'; from: At; to: At } | { kind: 'ring'; points: { at: At; front: boolean }[] });
interface Hold { shape: Shape; from: At; center: Vec3; mode: Mode; /** 抓住那一刻在轴上哪儿、在圈上多少度；圈侧着时是 `null`。 */ start: number | null; last: number; sum: number; /** 侧着的圈：往屏幕上哪边拖是正转。 */ way: At }

const apart = (p: At, a: At, b: At): number => {
  const [dx, dy] = [b[0] - a[0], b[1] - a[1]];
  const k = Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / (dx * dx + dy * dy || 1)));
  return Math.hypot(p[0] - a[0] - dx * k, p[1] - a[1] - dy * k);
};

export function newGrips(T: Three, { into, touch, eye }: { into: HTMLElement; touch: boolean; eye: Eye }): Grips {
  const AXES = [new T.Vector3(1, 0, 0), new T.Vector3(0, 1, 0), new T.Vector3(0, 0, 1)];
  const { reach, long, ring } = SIZES[touch ? 'touch' : 'mouse'];
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('class', 'td-grips');
  into.append(svg);
  let shapes: Shape[] = [];
  let now: Gripping | null = null;
  let held: Hold | null = null;
  let lit: number | null = null;
  let shown = '';

  const screen = (p: Vec3): At => {
    const [x, y] = eye.toScreen(p);
    return [x, y];
  };
  /** 那么远的地方，屏幕上一个点是多长。 */
  const unit = (center: Vec3): number => {
    const side = new T.Vector3().setFromMatrixColumn(eye.camera.matrixWorld, 0);
    const [a, b] = [screen(center), screen(center.clone().add(side))];
    return 1 / Math.max(1e-9, Math.hypot(b[0] - a[0], b[1] - a[1]));
  };
  function build({ mode, center, ring: only }: Gripping): Shape[] {
    const per = unit(center);
    const towards = eye.camera.position.clone().sub(center).normalize();
    const along = (axis: Vec3, far: number): At => screen(center.clone().addScaledVector(axis, per * far));
    if (mode === 'size') {
      const [x, y] = screen(center);
      return [{ kind: 'line', axis: 0, from: [x, y], to: [x + long * 0.72, y - long * 0.72] }];
    }
    return AXES.flatMap((axis, n): Shape[] => {
      if (mode === 'move') return Math.abs(axis.dot(towards)) > FACING && held?.shape.axis !== n ? [] : [{ kind: 'line', axis: n, from: along(axis, long * 0.2), to: along(axis, long) }];
      if (touch && n !== only) return [];
      const [u, v] = [AXES[(n + 1) % 3]!, AXES[(n + 2) % 3]!];
      const points = Array.from({ length: TURNS + 1 }, (_, k) => {
        const a = (k / TURNS) * Math.PI * 2;
        const way = u.clone().multiplyScalar(Math.cos(a)).addScaledVector(v, Math.sin(a));
        return { at: along(way, ring), front: way.dot(towards) > -0.05 };
      });
      return [{ kind: 'ring', axis: n, points }];
    });
  }
  const far = (shape: Shape, p: At): number => (shape.kind === 'line' ? apart(p, shape.from, shape.to)
    : Math.min(...shape.points.slice(1).map((one, k) => (one.front && shape.points[k]!.front ? apart(p, shape.points[k]!.at, one.at) : Infinity))));
  const under = (p: At): Shape | null => {
    const [best] = shapes.map((shape) => ({ shape, away: far(shape, p) })).filter(({ away }) => away < reach).sort((a, b) => a.away - b.away);
    return best?.shape ?? null;
  };
  /** 视线和这根轴最近的地方，在轴上离中心多远。 */
  function onAxis(p: At, center: Vec3, axis: Vec3): number | null {
    const { origin, direction } = eye.ray(...p).ray;
    const o = center.clone().sub(origin);
    const b = axis.dot(direction);
    return 1 - b * b < 1e-4 ? null : (b * o.dot(direction) - o.dot(axis)) / (1 - b * b);
  }
  /** 视线落在圈那个面上的哪个角度；圈侧着时说不出。 */
  function onRing(p: At, center: Vec3, n: number): number | null {
    const axis = AXES[n]!;
    const { origin, direction } = eye.ray(...p).ray;
    const lean = axis.dot(direction);
    if (Math.abs(lean) < EDGE_ON) return null;
    const on = origin.clone().addScaledVector(direction, center.clone().sub(origin).dot(axis) / lean).sub(center);
    return Math.atan2(on.dot(AXES[(n + 2) % 3]!), on.dot(AXES[(n + 1) % 3]!));
  }

  const svgOf = (words: string, dark: boolean): string => {
    const rim = dark ? 'rgba(0,0,0,.55)' : 'rgba(255,255,255,.95)';
    const stroke = (d: string, ink: string, wide: number, more = ''): string => `<path d="${d}" stroke="${rim}" stroke-width="${wide + 3}" ${more}/><path d="${d}" stroke="${ink}" stroke-width="${wide}" ${more}/>`;
    const at = ([x, y]: At): string => `${x.toFixed(1)},${y.toFixed(1)}`;
    let out = '';
    for (const shape of shapes) {
      const on = (held?.shape.axis ?? lit) === shape.axis;
      if (held && !on) continue;
      const [ink, wide] = [on ? HELD : INK[now!.mode === 'size' ? 2 : shape.axis]!, on ? 4 : 2.5];
      if (shape.kind === 'ring') {
        const path = (front: boolean): string => shape.points.map((one, k) => (one.front === front ? `${k > 0 && shape.points[k - 1]!.front === front ? 'L' : 'M'}${at(one.at)}` : '')).join('');
        out += `<path d="${path(false)}" stroke="${ink}" stroke-width="1.5" opacity=".28"/>${stroke(path(true), ink, wide)}`;
      } else if (now!.mode === 'size') {
        out += `${stroke(`M${at(shape.from)}L${at(shape.to)}`, ink, wide, 'stroke-dasharray="1 6"')}<rect x="${shape.to[0] - 8}" y="${shape.to[1] - 8}" width="16" height="16" rx="3.5" fill="${ink}" stroke="${rim}" stroke-width="2"/>`;
      } else {
        const a = Math.atan2(shape.to[1] - shape.from[1], shape.to[0] - shape.from[0]);
        const tip = (r: number, turn: number): string => at([shape.to[0] + Math.cos(a + turn) * r, shape.to[1] + Math.sin(a + turn) * r]);
        out += `${stroke(`M${at(shape.from)}L${at(shape.to)}`, ink, wide)}<polygon points="${tip(13, 0)} ${tip(7.5, 2.1)} ${tip(7.5, -2.1)}" fill="${ink}" stroke="${rim}" stroke-width="1.5" paint-order="stroke"/>`;
      }
    }
    if (held && words !== '') {
      const wide = [...words].reduce((n, one) => n + (one > '\u2e80' ? 14 : 8), 20);
      const [cx, cy] = screen(now!.center);
      const x = Math.max(wide / 2 + 6, Math.min(eye.w - wide / 2 - 6, cx));
      const y = Math.max(70, cy - long - 40);
      out += `<g class="td-read"><rect x="${x - wide / 2}" y="${y - 14}" width="${wide}" height="28" rx="8"/><text x="${x}" y="${y + 5}" text-anchor="middle">${words}</text></g>`;
    }
    return out;
  };

  return {
    grab(p) {
      const shape = now && under(p);
      if (!now || !shape) return false;
      const [center, { mode }] = [now.center.clone(), now];
      const start = mode === 'move' ? onAxis(p, center, AXES[shape.axis]!) : mode === 'turn' ? onRing(p, center, shape.axis) : null;
      let way: At = [0, 0];
      if (shape.kind === 'ring') {
        const [, k] = shape.points.reduce(([best, was], one, n) => {
          const away = Math.hypot(one.at[0] - p[0], one.at[1] - p[1]);
          return one.front && away < best ? [away, n] : [best, was];
        }, [Infinity, 0] as [number, number]);
        const [a, b] = [shape.points[Math.max(0, k - 1)]!.at, shape.points[Math.min(TURNS, k + 1)]!.at];
        const n = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
        way = [(b[0] - a[0]) / n, (b[1] - a[1]) / n];
      }
      held = { shape, from: p, center, mode, start, last: start ?? 0, sum: 0, way };
      return true;
    },
    pull(p) {
      if (!held) return null;
      const { mode, center, from, start, shape: { axis } } = held;
      if (mode === 'move') {
        const at = onAxis(p, center, AXES[axis]!);
        return at === null || start === null ? null : { mode, axis, by: at - start };
      }
      if (mode === 'size') {
        const c = screen(center);
        return { mode, axis, by: Math.max(0.1, Math.hypot(p[0] - c[0], p[1] - c[1]) / (Math.hypot(from[0] - c[0], from[1] - c[1]) || 1)) };
      }
      if (start === null) held.sum = ((p[0] - from[0]) * held.way[0] + (p[1] - from[1]) * held.way[1]) / ring;
      else {
        const a = onRing(p, center, axis);
        if (a === null) return null;
        held.sum += Math.atan2(Math.sin(a - held.last), Math.cos(a - held.last));
        held.last = a;
      }
      const notch = Math.round(held.sum / NOTCH) * NOTCH;
      return { mode, axis, by: Math.abs(notch - held.sum) < CATCH ? notch : held.sum };
    },
    release() {
      held = null;
    },
    held: () => held !== null,
    near(p) {
      lit = p ? under(p)?.axis ?? null : null;
      return lit !== null;
    },
    draw(next, words, dark) {
      now = next;
      shapes = now ? build(now) : [];
      const out = now ? svgOf(words, dark) : '';
      if (out !== shown) svg.innerHTML = shown = out;
    },
    spots: () => shapes.map((shape) => ({ axis: shape.axis, at: shape.kind === 'line' ? shape.to : shape.points.filter((one) => one.front)[Math.floor(shape.points.filter((one) => one.front).length / 3)]!.at })),
    stop() {
      svg.remove();
    },
  };
}
