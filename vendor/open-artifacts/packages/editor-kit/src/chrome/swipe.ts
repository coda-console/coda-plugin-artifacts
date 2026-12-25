// 已修改（Coda Artifacts）：新增文件。见 vendor/open-artifacts/CHANGES.md。
/**
 * 手机上滑动隐藏（docs/design.md），不碰界面，时间从外面给。三种格式一条规矩：
 *
 * - 手指在内容上划过 8px 就藏（滚动、平移、缩放、拖东西都算，往哪个方向都算）。停下来不自己回来。
 * - 点一下空处一起出来；点空处只管出来，不管藏。
 * - 拖滑杆时也让开，松开 600ms 后回到拖之前的样子；这期间划过就留着藏，点过空处就当场出来。
 */

export const MOVE = 8;
export const BACK_MS = 600;

export interface SwipeState {
  /** 现在该不该藏。 */
  hidden: boolean;
  /** 人划过了、还没点空处叫回来。滑杆松手以后回到它。 */
  away: boolean;
  held: boolean;
  /** 滑杆松手以后等到这个时刻；`null` 是没在等。 */
  back: number | null;
  /** 按着的手指，各自落下的地方。 */
  fingers: Record<string, { x: number; y: number }>;
}

export const initialSwipe: SwipeState = { hidden: false, away: false, held: false, back: null, fingers: {} };

export type SwipeEvent =
  | { type: 'down' | 'move' | 'up'; id: string; x: number; y: number; t: number }
  /** 手指划过了（自己看手指的领域层直接这样报）；点了一下空处。 */
  | { type: 'swiped' | 'tapped'; t: number }
  | { type: 'hold'; held: boolean; t: number }
  | { type: 'tick'; t: number };

const moved = (from: { x: number; y: number }, x: number, y: number): boolean => Math.hypot(x - from.x, y - from.y) > MOVE;

function step(s: SwipeState, e: SwipeEvent): SwipeState {
  switch (e.type) {
    case 'down':
      return { ...s, fingers: { ...s.fingers, [e.id]: { x: e.x, y: e.y } } };
    case 'move': {
      const from = s.fingers[e.id];
      return from && moved(from, e.x, e.y) ? { ...s, away: true } : s;
    }
    case 'up': {
      const from = s.fingers[e.id];
      if (!from) return s;
      const fingers = { ...s.fingers };
      delete fingers[e.id];
      // 甩出去的那一下可能一次移动都没报过，只有抬手的位置。
      return { ...s, fingers, away: s.away || moved(from, e.x, e.y) };
    }
    case 'swiped':
      return { ...s, away: true };
    case 'tapped':
      return { ...s, away: false, back: null };
    case 'hold':
      if (s.held === e.held) return s;
      return e.held ? { ...s, held: true, back: null } : { ...s, held: false, back: e.t + BACK_MS };
    case 'tick':
      return s.back !== null && e.t >= s.back ? { ...s, back: null } : s;
  }
}

export function swipe(s: SwipeState, e: SwipeEvent): SwipeState {
  const next = step(s, e);
  const hidden = next.away || next.held || next.back !== null;
  return next.hidden === hidden ? next : { ...next, hidden };
}
