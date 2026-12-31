// 已修改（Coda Artifacts）：新增文件。见 vendor/open-artifacts/CHANGES.md。
/**
 * 「这一层」里一组拨杆的手：控件报来的「按着」「拨到多少」怎么变成手上的一下、怎么算一步。不碰页面，画在 props.tsx。
 * 按下那一刻就认准是哪一层（{@link Desk.grab}）。撤销、换层、按了别的钮，拨到这里的由桌面算完；按 Esc、系统收走、那一层没了，不要了。以后手还按着，报来的都不算。
 */
import type { Desk } from './desk.ts';
import { createHold } from './drag.ts';
import type { Knob } from './knobs.ts';

export interface Dials {
  /** 控件说：按着了、松了。得一直是同一个函数：换了，按着的那根就当是松手。 */
  hold(on: boolean): void;
  /** 拨到、点到 `value`。 */
  input(knob: Knob, value: unknown): void;
}
/** `id` 是哪一层。`pressing`：手按着一根，外框让开。 */
export function createDials({ desk, id, pressing }: { desk: Desk; id: string; pressing(on: boolean): void }): Dials {
  const hold = createHold({ grab: (ended) => desk.grab(id, ended), held: pressing });
  return {
    hold: hold.set,
    input({ control, set }, value) {
      if (control.kind !== 'slider') {
        if (value !== control.value) void desk.act({ do: 'set', layer: id, set: set(value) });
      } else if (hold.counts() && !desk.attempt(id, set(value), hold.down())) desk.say('再大就排不下了');
    },
  };
}

/** 焦点在这一块里按了 Esc：正拨着的不要了；没在拨就放下选中的。做了什么没有。 */
export function escaped(desk: Desk): boolean {
  if (desk.letGo()) return true;
  if (!desk.hand.get().picked) return false;
  desk.hold({});
  return true;
}

/** 按着拨杆的是哪一根手指：系统收走的要是它，不要这一下。控件不分取消和松手，它自己的那一声在这之后，那时已经不算了。 */
export interface Fingers {
  /** 交给 {@link createDials} 的 `pressing`。 */
  pressing(on: boolean): void;
  /** 这一块里的指针有动静，赶在控件听见之前。 */
  seen(event: Pick<PointerEvent, 'pointerId'>): void;
  /** 系统收走了一根，也赶在控件听见之前。 */
  lost(event: Pick<PointerEvent, 'pointerId'>): void;
}
export function createFingers(desk: Desk, pressing: (on: boolean) => void): Fingers {
  let last: number | null = null;
  let by: number | null = null;
  return {
    pressing(on) {
      by = on ? last : null;
      pressing(on);
    },
    seen({ pointerId }) { last = pointerId; },
    lost({ pointerId }) {
      if (by === pointerId) desk.letGo();
    },
  };
}
