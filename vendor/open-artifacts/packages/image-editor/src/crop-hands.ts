// 已修改（Coda Artifacts）：新增文件。见 vendor/open-artifacts/CHANGES.md。
/**
 * 裁剪那一屏的手和键盘。谁先认：两指（在 hands.ts，看哪儿）→ 角和边 → 框里（照片跟着手走，框不动）→ 框外（拖画面）。
 * 拉四个角、画线的时候，手只管那一样，按在别处还是拖画面。裁的时候点不中层，`Delete` 也不删东西。
 */
import type { Crop } from './crop.ts';
import { FIELDS, type Desk } from './desk.ts';
import type { Bounds, Point } from './sight.ts';

/** 手指、鼠标差在哪：抓得住的往外多远、往里多远；走多远才算拖；离照片边多近停在边上。 */
const FEEL = { touch: { out: 48, near: 30, in: 22, start: 5, stick: 14, quad: 40 }, mouse: { out: 14, near: 14, in: 10, start: 2, stick: 8, quad: 22 } };
/** 框里连点两下是完成。 */
const TWICE = { ms: 400, px: 8 };
/** 框拖到最小，屏幕上也还有这么宽。 */
const SMALL = 32;
/** 挪了这么远还纹丝不动，说一句为什么。 */
const STUCK = 30;

export interface CropHands {
  /** 鼠标停在这儿会抓到什么：光标照它。 */
  can(at: Point): string;
  down(event: PointerEvent, at: Point): void;
  move(event: PointerEvent, at: Point): void;
  up(event: PointerEvent, done: boolean): void;
  /** 第二根手指下来：正弄着的不算。 */
  cancel(): void;
  /** 用掉了回答真。 */
  key(event: KeyboardEvent): boolean;
}

export function createCropHands(crop: Crop, desk: Desk): CropHands {
  const { camera, touch } = desk;
  const feel = FEEL[touch ? 'touch' : 'mouse'];
  let press: { id: number; at: Point; from: Bounds; view: { x: number; y: number }; on: 'pan' | 'line' | 'box' | { grip: readonly [number, number] } | { corner: number; from: Point }; moved: boolean; told: boolean } | null = null;
  let tapped: { t: number; at: Point } | null = null;

  const frame = (): Bounds => camera.boxToScreen(crop.rect());
  function grip([x, y]: Point): readonly [number, number] | null {
    const [l, t, r, b] = frame();
    const inner = Math.min(feel.in, Math.max(8, Math.min(r - l, b - t) / 4));
    const outer = Math.max(feel.near, feel.out - inner);
    const side = (v: number, from: number, to: number): number | null => (v >= from - outer && v <= from + inner ? -1 : v >= to - inner && v <= to + outer ? 1 : v > from && v < to ? 0 : null);
    const [across, down] = [side(x, l, r), side(y, t, b)];
    return across === null || down === null || (across === 0 && down === 0) ? null : [across, down];
  }
  const within = ([x, y]: Point): boolean => {
    const [l, t, r, b] = frame();
    return x >= l && x <= r && y >= t && y <= b;
  };
  /** 四个角此刻在屏幕的哪儿。 */
  const corners = (): Point[] => (crop.state.get().quad ?? []).map((p) => camera.toScreen((desk.sight.onPlane(desk.docs(), p) ?? p) as Point));
  function corner(at: Point): number {
    const far = corners().map(([x, y]) => Math.hypot(x - at[0], y - at[1]));
    const least = Math.min(...far);
    return least < feel.quad ? far.indexOf(least) : -1;
  }

  const hands: CropHands = {
    can(at) {
      const { peek, tool } = crop.state.get();
      if (peek || tool === 'line') return '';
      if (tool === 'quad') return corner(at) >= 0 ? 'point' : 'pan';
      const hold = grip(at);
      if (!hold) return within(at) ? 'move' : 'pan';
      return hold[0] && hold[1] ? (hold[0] * hold[1] > 0 ? 'nwse' : 'nesw') : hold[0] ? 'ew' : 'ns';
    },
    down(event, at) {
      const { peek, tool } = crop.state.get();
      if (peek) return;
      camera.shift(0, 0); // 正滑着的当已经到了，不然一按就从手底下跑开
      const { x, y } = camera.get();
      const hold = tool ? null : grip(at);
      const picked = tool === 'quad' ? corner(at) : -1;
      const on = tool === 'line' ? 'line' : picked >= 0 ? { corner: picked, from: corners()[picked]! } : hold ? { grip: hold } : tool === null && within(at) ? 'box' : 'pan';
      press = { id: event.pointerId, at, from: crop.rect(), view: { x, y }, on, moved: false, told: false };
    },
    move(event, at) {
      if (press?.id !== event.pointerId) return;
      const [dx, dy] = [at[0] - press.at[0], at[1] - press.at[1]];
      if (!press.moved && Math.hypot(dx, dy) < feel.start) return;
      press.moved = true;
      const { on, from } = press;
      const { zoom } = camera.get();
      const by: Point = [dx / zoom, dy / zoom];
      if (on === 'pan') return camera.pan(press.view, dx, dy);
      if (on === 'line') {
        crop.hold({ what: 'line', spot: at, hand: null });
        return crop.draw([camera.fromScreen(press.at), camera.fromScreen(at)]);
      }
      if (on === 'box') {
        crop.hold({ what: 'box', spot: at, hand: null });
        if (!crop.slide(from, by) && !press.told && Math.hypot(dx, dy) > STUCK) {
          press.told = true;
          desk.say(crop.look().full ? '框和照片一样大，先把框拖小' : '到边上了');
        }
        return;
      }
      if ('corner' in on) {
        crop.corner(on.corner, camera.fromScreen([on.from[0] + dx, on.from[1] + dy]));
        return crop.hold({ what: 'corner', spot: at, hand: null });
      }
      crop.pull(from, on.grip, by, { shift: event.shiftKey, middle: event.altKey, stick: feel.stick / zoom, least: Math.max(16, SMALL / zoom) });
      crop.hold({ what: 'corner', spot: at, hand: on.grip });
    },
    up(event, done) {
      if (press?.id !== event.pointerId) return;
      const { on, moved, at } = press;
      if (!done) return hands.cancel();
      press = null;
      if (moved) {
        tapped = null;
        if (on === 'line') {
          crop.hold(null);
          crop.along();
        } else if (on === 'box' || (typeof on === 'object' && 'grip' in on)) crop.drop(true);
        else crop.hold(null);
        return;
      }
      crop.hold(null);
      const twice = tapped !== null && event.timeStamp - tapped.t < TWICE.ms && Math.hypot(at[0] - tapped.at[0], at[1] - tapped.at[1]) < TWICE.px;
      tapped = { t: event.timeStamp, at };
      if (!twice || touch || crop.state.get().tool || !within(at)) return;
      tapped = null;
      crop.leave();
    },
    cancel() {
      const was = press;
      press = null;
      if (!was?.moved) return;
      if (typeof was.on === 'object' && 'corner' in was.on) crop.corner(was.on.corner, camera.fromScreen(was.on.from));
      crop.draw(null);
      if (was.on === 'box') {
        const { zoom } = camera.get();
        const now = crop.rect();
        camera.shift((now[0] - was.from[0]) * zoom, (now[1] - was.from[1]) * zoom);
      }
      crop.drop(false);
    },
    key(event) {
      const target = event.composedPath()[0] as Element | undefined;
      const { tool, peek } = crop.state.get();
      const use = (): true => {
        event.preventDefault();
        return true;
      };
      if (target?.matches?.(FIELDS) || event.isComposing) return false;
      const bare = !event.metaKey && !event.ctrlKey && !event.altKey;
      if (event.key === 'Escape') {
        if (press) hands.cancel();
        else if (tool) crop.put();
        else crop.leave();
        return use();
      }
      if (event.key === 'Enter' && bare && !target?.closest?.('button, [role=button], input')) {
        if (tool === 'quad') crop.square();
        else if (tool === null) crop.leave();
        return use();
      }
      const way = ({ ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] } as Record<string, [number, number]>)[event.key];
      if (way && bare && !tool && !peek && !press && !target?.closest?.('input, [role=slider], [role=menu], [role=radiogroup]')) {
        const far = event.shiftKey ? 10 : 1;
        crop.nudge(way[0] * far, way[1] * far);
        return use();
      }
      return ['Delete', 'Backspace'].includes(event.key);
    },
  };
  return hands;
}
