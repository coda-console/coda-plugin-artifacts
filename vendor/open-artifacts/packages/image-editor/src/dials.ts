// 已修改（Coda Artifacts）：新增文件。见 vendor/open-artifacts/CHANGES.md。
/** 「这一层」里一组拨杆的手：控件报来的「按着」「拨到多少」怎么变成手上的一下、怎么算一步。不碰页面，画在 props.tsx。 */
import type { Desk } from './desk.ts';
import type { Knob } from './knobs.ts';

export interface Dials {
  /** 控件说：按着了、松了。得一直是同一个函数：换了，按着的那根就当是松手。 */
  hold(on: boolean): void;
  /** 拨到、点到 `value`。 */
  input(knob: Knob, value: unknown): void;
}
/** `id` 是哪一层。`pressing`：手按着一根，外框让开。 */
export function createDials({ desk, id, pressing }: { desk: Desk; id: string; pressing(on: boolean): void }): Dials {
  return {
    hold(on) {
      if (on === holding) return;
      if (on) desk.settle();
      holding = on;
      pressing(on);
      if (!on) desk.land();
    },
    input({ control, set }, value) {
      const held = desk.trial()?.held ?? holding;
      if (control.kind === 'slider') {
        if (!desk.attempt(id, set(value), held)) desk.say('再大就排不下了');
      } else if (value !== control.value) void desk.act({ do: 'set', layer: id, set: set(value) });
    },
  };
}
/** 手按着一根拨杆。只有一只手在拨，不用跟着组件走。 */
let holding = false;

/** 焦点在这一块里按了 Esc。做了什么没有。 */
export function escaped(desk: Desk): boolean {
  if (!desk.hand.get().picked) return false;
  desk.hold({});
  return true;
}
/** 系统收走了按着的这一根手指。控件不分取消和松手，它自己的那一声在这之后。 */
export function taken(_desk: Desk): void {}
