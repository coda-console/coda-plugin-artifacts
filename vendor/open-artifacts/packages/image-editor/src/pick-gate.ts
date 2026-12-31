// 已修改（Coda Artifacts）：新增文件。见 vendor/open-artifacts/CHANGES.md。
/**
 * 点选下好没有，没下好时出哪张小卡。底边、Esc、点一下（pick.ts）都只问这里，别处不记下没下好。
 * 现在一律当「人说过先不下」：点一下当场放一个圆，底边不多东西。
 */
import type { Chrome } from '@openartifactsai/editor-kit/chrome';
import type { Desk } from './desk.ts';
import type { Point } from './sight.ts';

export interface PickGate {
  /** `ready`：点一下去认。`off`：人说过先不下，当场放圆。`ask`：点一下先问 {@link PickGate.wait}（还没听到下没下好的也是）。 */
  way(): 'ready' | 'off' | 'ask';
  /** 小卡贴着 `p`（平面上的）出，等到下好回 `true`；叉掉、取消、`signal` 作废（拖了、点了别处、按了别的、放下了「圈一块」）回 `false`。 */
  wait(p: Point, signal: AbortSignal): Promise<boolean>;
  /** 模块刚说没有这一样（409）：不管手上记着什么，先当没下，等下一条事件。以前说过的「先不下」也不算了：回来以后 `way` 一定是 `ask`，刚才那一下接着出小卡。 */
  gone(): void;
  /** 底边的 `下载点选`：说过先不下、又没下好才有；按了小卡出在底边上面。没有是 `null`，底边那句话也照旧。 */
  offer(): (() => void) | null;
  /** Esc：小卡开着先收它，用掉了回 `true`。排在亮着的「加一块」「减一块」前面，手上正拖着的后面。 */
  escape(): boolean;
  /** 每一帧：小卡跟着那一点走。 */
  tick(): void;
  stop(): void;
}
export interface PickGateHost {
  desk: Desk;
  chrome: Chrome;
  content: HTMLElement;
  /** `way`、`offer` 变了：底边要跟着换。 */
  changed(): void;
}

export function createPickGate(_: PickGateHost): PickGate {
  return { way: () => 'off', wait: async () => false, gone() {}, offer: () => null, escape: () => false, tick() {}, stop() {} };
}
