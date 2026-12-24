// 已修改（Coda Artifacts）：新增文件。见 vendor/open-artifacts/CHANGES.md。
/**
 * 批注气泡里放可调面板的插槽（docs/plan-markdown.md 第 6 节「面板的接缝」）。
 *
 * 气泡、标记、锚归批注这一半；面板那一半实现 {@link CreatePanels}：给它一条批注，它自己取方案、画控件、看效果、采纳。
 * 没接上时用 {@link noPanels}，编辑器照样能跑。
 */
import type { EditorView } from '@codemirror/view';
import type { CommentsController } from '@openartifactsai/editor-kit';
import type { CommentsCapability, CommentThread, TextBinding, TextRange, TextTools } from '@openartifactsai/runtime';
import type { ReactNode } from 'react';
import type { Sheet } from './sheet.ts';

/** 一块地方，像素，从编辑器（{@link PanelDesk.page}）的左上角算。 */
export interface Area {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

/** 面板那一半拿得到的东西。 */
export interface PanelDesk {
  /** 编辑器的整块地方（相对定位）。效果画在哪、怎么盖，由面板那一半定。 */
  readonly page: HTMLElement;
  /** 正文。 */
  readonly view: EditorView;
  /** 预览那一块；没在预览时带 `hidden`。 */
  readonly preview: HTMLElement;
  /** 正文和文件之间：模块收下正文（`settled`）、手里的字是不是最新一版（`caughtUp`）、还没处理的冲突。 */
  readonly text: TextBinding;
  readonly tools: TextTools | null;
  /** 批注的状态：哪条开着（`store` 的 `active`）、关掉它（`setActive(null)`）。 */
  readonly comments: CommentsController<string>;
  /**
   * 看效果时让批注的标记和引文上的底色让开，收起效果时放回来；气泡停在原处。**由面板那一半调**：画上效果的同一刻 `true`，收起的同一刻 `false`。
   * 批注这一半只照做，不猜现在是不是在看效果。
   */
  setAside(on: boolean): void;
  /** 批注这份能力：还没有面板时说的那句话经它记成一条要面板的批注。 */
  readonly capability: CommentsCapability;
  /** 现在这一种看法的画法（量一段字在哪、滚到哪）。 */
  sheet(): Sheet;
  /** 正看着旧版本就回到现在的。 */
  leaveVersion(): void;
  /** 面板清单换了：选中条要重画。 */
  listed(): void;
}

/** 插槽。前两个在气泡的 React 里当 hook 调，形状就是 editor-kit 的 `useThreadPanels`、`usePanelArea`。 */
export interface Panels {
  /** 这条批注的气泡里放哪几块。`after`：跟在哪条消息下面（消息编号；`null` 或那条已经没了：放在最后）。 */
  useThreadPanels(thread: CommentThread): readonly { key: string; after: string | null; node: ReactNode }[];
  /**
   * 开着的那条批注，它的面板要动的那块地方，气泡避开它。`undefined`：没有面板；`null`：有，说不上改哪；`'pending'`：马上就知道，气泡先不露面。
   * 只要不是 `undefined`，窄屏上气泡就贴底、最多六成高，回复框先收成一个按钮。
   */
  usePanelArea(thread: string | null): Area | null | 'pending' | undefined;
  /** 这条批注有还没采纳的面板时：图钉换成滑杆形的标记，按它直接开面板（`fresh`：还没人看过）。当 hook 调。 */
  usePinPanel?(thread: string): { title: string; fresh: boolean; open(): void } | null;
  /** 气泡里那张小卡片：开这一块面板。 */
  openPanel?(id: string): void;
  /** 这段字有面板可调就回答怎么打开它（选中条最前面那一颗）。 */
  panelAt?(range: TextRange): (() => void) | null;
  /** 气泡带着面板落了位：盖在哪一块上。 */
  onPlaced?(thread: string, card: Area): void;
  /** 收起效果，取值留着：打开旧版本之前会调。没在看时什么都不做。 */
  collapse(): void;
  /** 编辑器要卸下了。 */
  stop(): void;
}

export type CreatePanels = (desk: PanelDesk) => Panels;

const NONE: readonly never[] = [];
export const noPanels: Panels = { useThreadPanels: () => NONE, usePanelArea: () => undefined, collapse: () => {}, stop: () => {} };
