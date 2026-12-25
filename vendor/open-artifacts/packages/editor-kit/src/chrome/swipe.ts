// 已修改（Coda Artifacts）：新增文件。见 vendor/open-artifacts/CHANGES.md。
/**
 * 手机上滑动隐藏（docs/design.md），不碰界面，时间从外面给。
 *
 * - 画布：有一根手指动了超过 8px 就藏；还有手指按着就一直藏；全抬起 600ms 后回来。原地点一下不动它。
 * - 滚动的文档：往下累计 12px 藏，往回累计 24px 出；到顶、到底出；点空白处切换。
 *   只算人滚的：手指按着，或拖过的手指抬起以后（浏览器接管了滚动的也算）还在接着滚（两次滚动不超过 150ms）。
 *   原地点一下不算，所以点一下以后程序滚的不藏。回弹（超出两头）不算方向。
 *   藏着的时候内容变短、可滚的距离不够再滚出来，就自己回来；还能滚的不动。
 * - 拖滑杆：按着就藏，松开 600ms 后回来；这 600ms 里又碰了一下的，抬手再等 600ms。
 */

export const MOVE = 8;
export const BACK_MS = 600;
export const DOWN = 12;
export const UP = 24;
export const COAST_MS = 150;

export interface SwipeState {
  hidden: boolean;
  /** 到这个时刻回来；`null` 是没在等。 */
  back: number | null;
  /** 欠着一次回来：正等着时又按下了手指，或松开滑杆时还有手指按着，抬手再等。没有它，文档上碰一下就再也不回来（文档抬手不排）。 */
  owed: boolean;
  /** 按着的手指，各自落下的地方；`far` 是离开过落点超过 `MOVE`。 */
  fingers: Record<string, { x: number; y: number; far?: boolean }>;
  held: boolean;
  /** 上一次的滚动位置（已夹在两头之内）；`null` 是还没见过。 */
  top: number | null;
  /** 上一次看到时一共能滚多远；`null` 是还没见过。 */
  max: number | null;
  /** 往一个方向累计走了多远（往下为正）。 */
  run: number;
  /** 人滚的这一下还能接到什么时候。 */
  coast: number;
}

export const initialSwipe: SwipeState = { hidden: false, back: null, owed: false, fingers: {}, held: false, top: null, max: null, run: 0, coast: -1 };

export type SwipeEvent =
  | { type: 'down' | 'move'; id: string; x: number; y: number; t: number }
  /** 抬起：`x`、`y` 是抬手的地方；`taken` 是浏览器接管了这根手指（那一刻走了多远说明不了什么）。 */
  | { type: 'up'; id: string; x: number; y: number; taken?: boolean; t: number }
  | { type: 'scroll'; top: number; max: number; t: number }
  | { type: 'room'; max: number; t: number }
  | { type: 'tap'; t: number }
  | { type: 'hold'; held: boolean; t: number }
  | { type: 'tick'; t: number };

/** 记下能滚多远；变短、短到不够往回滚出来的那一下，藏着的回来。没变短的不动：本来就短的，是人自己点着藏的。 */
function roomNow(s: SwipeState, max: number): SwipeState {
  const stuck = s.hidden && s.max !== null && max < s.max && max < UP;
  if (!stuck) return s.max === max ? s : { ...s, max };
  return { ...s, max, hidden: false, back: null, owed: false, run: 0 };
}

const pressed = (s: SwipeState): boolean => s.held || Object.keys(s.fingers).length > 0;
const moved = (from: { x: number; y: number }, x: number, y: number): boolean => Math.hypot(x - from.x, y - from.y) > MOVE;

export function swipe(surface: 'canvas' | 'scroll' | 'manual', s: SwipeState, e: SwipeEvent): SwipeState {
  switch (e.type) {
    case 'down':
      return { ...s, fingers: { ...s.fingers, [e.id]: { x: e.x, y: e.y } }, back: null, owed: s.owed || s.back !== null };
    case 'move': {
      const from = s.fingers[e.id];
      if (!from || !moved(from, e.x, e.y)) return s;
      const next = from.far ? s : { ...s, fingers: { ...s.fingers, [e.id]: { ...from, far: true } } };
      // 文档藏不藏靠滚动决定，手指走多远只用来认「拖过」。
      return surface === 'scroll' || s.hidden ? next : { ...next, hidden: true };
    }
    case 'up': {
      const from = s.fingers[e.id];
      if (!from) return s;
      const fingers = { ...s.fingers };
      delete fingers[e.id];
      // 拖过的抬手以后才有惯性。没拖过、又是最后一根：接下来滚的不是这只手。
      const flung = e.taken || from.far || moved(from, e.x, e.y);
      const next = { ...s, fingers };
      if (flung) next.coast = e.t + COAST_MS;
      else if (!pressed(next)) next.coast = -1;
      if (pressed(next) || !next.hidden || (surface === 'scroll' && !next.owed)) return next;
      return { ...next, back: e.t + BACK_MS };
    }
    case 'scroll': {
      const max = Math.max(0, e.max);
      const top = Math.min(max, Math.max(0, e.top));
      // 自己调 `motion` 的（跨框的网页）交来的都当是人滚的。
      const byHand = surface === 'manual' || pressed(s) || e.t <= s.coast;
      const delta = s.top === null ? 0 : top - s.top;
      const next: SwipeState = { ...(surface === 'canvas' ? s : roomNow(s, max)), top, coast: byHand ? e.t + COAST_MS : s.coast };
      if (!byHand) return { ...next, run: 0 };
      if (top <= 0 || top >= max) return { ...next, hidden: false, back: null, owed: false, run: 0 };
      if (e.top !== top || delta === 0) return next;
      const run = Math.sign(delta) === Math.sign(s.run) ? s.run + delta : delta;
      if (run >= DOWN) return { ...next, hidden: true, back: null, owed: false, run };
      if (run <= -UP) return { ...next, hidden: false, back: null, owed: false, run };
      return { ...next, run };
    }
    case 'room':
      return surface === 'canvas' ? s : roomNow(s, Math.max(0, e.max));
    case 'tap':
      return surface === 'canvas' ? s : { ...s, hidden: !s.hidden, back: null, owed: false, run: 0 };
    case 'hold': {
      if (s.held === e.held) return s;
      if (e.held) return { ...s, held: true, hidden: true, back: null, owed: false };
      const next = { ...s, held: false };
      return pressed(next) ? { ...next, owed: true } : { ...next, back: e.t + BACK_MS };
    }
    case 'tick':
      return s.back !== null && e.t >= s.back && !pressed(s) ? { ...s, hidden: false, back: null, owed: false, run: 0 } : s;
  }
}
