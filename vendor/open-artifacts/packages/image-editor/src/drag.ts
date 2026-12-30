// 已修改（Coda Artifacts）：新增文件。见 vendor/open-artifacts/CHANGES.md。
/** 左右拖着改一个数，和按着一根拨杆：手上的一下（{@link Grab}）从拿到完都在这里，尺子、数字框、圆角都用它。不碰页面。 */
import type { Grab } from './desk.ts';

/** 走出这么多个点才算拖。 */
const START = 3;

/** 怎么抓（桌面的 `grab`），抓的是哪一样由给的人定。被别的事收掉时叫 `ended`。 */
export type Take = (ended: () => void) => Grab;
export interface DragHost {
  grab: Take;
  /** 从哪个数起：拖起来那一刻的。 */
  from(): number;
  /** 手横着走了 `dx` 个点。 */
  to(from: number, dx: number, event: { shiftKey: boolean }): void;
  /** 真拖起来了、完了：外框让开。 */
  held?(on: boolean): void;
}
type Pointer = Pick<PointerEvent, 'button' | 'pointerId' | 'clientX' | 'shiftKey'>;
export interface Drag {
  /** 头一根手指还按着，后来的不算。 */
  down(event: Pointer & { currentTarget: EventTarget | null }): void;
  move(event: Pointer): void;
  /** 松手，算一步。 */
  up(event: Pointer): void;
  /** 系统收走了：不要这一下。 */
  cancel(event: Pointer): void;
  /** 按了 Esc：不要这一下。没在拖是 `false`。 */
  drop(): boolean;
  /** 卸载：拖到这里的算完。 */
  stop(): void;
}

export function createDrag({ grab, from, to, held = () => {} }: DragHost): Drag {
  let now: { id: number; x: number; from: number | null; grab: Grab } | null = null;
  /** 清掉自己记的。 */
  function over(): Grab | null {
    const was = now;
    now = null;
    if (was && was.from !== null) held(false);
    return was && was.grab;
  }
  return {
    down({ button, pointerId, clientX, currentTarget }) {
      if (button !== 0 || (now && now.id !== pointerId)) return; // 同一根又按下：上回松手没听到
      try {
        (currentTarget as Element).setPointerCapture(pointerId);
      } catch {
        // 测试台造的事件没有可抓的指针。
      }
      now = { id: pointerId, x: clientX, from: null, grab: grab(over) };
    },
    move(event) {
      if (now?.id !== event.pointerId) return;
      const dx = event.clientX - now.x;
      if (now.from === null) {
        if (Math.abs(dx) < START) return;
        now.from = from();
        held(true);
      }
      to(now.from, dx, event);
    },
    up: (event) => {
      if (now?.id === event.pointerId) over()?.keep();
    },
    cancel: (event) => {
      if (now?.id === event.pointerId) over()?.drop();
    },
    drop() {
      const was = over();
      was?.drop();
      return was !== null;
    },
    stop: () => over()?.keep(),
  };
}

/** 公用的拨杆只说「按着」「松了」，不分取消。被收掉以后手还按着，它照旧报数：{@link Hold.counts} 说还算不算。 */
export interface Hold {
  set(down: boolean): void;
  /** 这一下还按着。键盘拨的不是。 */
  down(): boolean;
  counts(): boolean;
}
export function createHold({ grab, held }: { grab: Take; held(on: boolean): void }): Hold {
  let now: Grab | null = null;
  return {
    set(down) {
      if (down === (now !== null)) return;
      if (down) {
        now = grab(() => held(false));
        return held(true);
      }
      const was = now!;
      now = null;
      if (!was.live) return;
      held(false);
      was.keep();
    },
    down: () => now !== null,
    counts: () => now === null || now.live,
  };
}
