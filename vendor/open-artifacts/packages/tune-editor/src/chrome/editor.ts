// 已修改（Coda Artifacts）：新增文件。见 vendor/open-artifacts/CHANGES.md。
/** 接线要读、要调的那几项（入口 main.ts 挂外框时交来）。文件还没打开时外框已经挂着，所以都是「现问」。 */
import type { Rect } from '@openartifactsai/editor-kit/chrome';
import type { TalkDesk } from '@openartifactsai/editor-kit/react';
import type { TuneViewer } from '../old-version.ts';

export type Wish = { do: 'undo' } | { do: 'redo' } | { do: 'reload' } | { do: 'done' } | { do: 'pick' };

/** 底边该是什么样。 */
export interface Facts {
  undo: boolean;
  redo: boolean;
  /** 有画面接着，能重新载入。 */
  reload: boolean;
  /** 正在就地改一个值。 */
  editing: boolean;
  /** 在画面里选：接着的画面什么都没登记就没有这一颗；`asking`：正等着人点。 */
  pick: 'none' | 'ready' | 'asking';
}

/** 选中的那几个：看旧版本时能恢复（`same`：和现在的一样，没有可恢复的）；平时能说一句，有面板的能打开。 */
export type Picked = { old: true; same: boolean } | { old: false; panel: string | null };

/** `facts`：工具该是什么样变了；`moved`：选中的在屏幕上挪了地方；`changed`：这一页上的人刚改了一个值。 */
export type DeskEvent = 'facts' | 'moved' | 'changed' | { say: string };

export interface Desk {
  /** 还没打开是 `null`。 */
  facts(): Facts | null;
  send(wish: Wish): void;
  picked(): Picked | null;
  rect(): Rect | null;
  restore(): void;
  say(): void;
  panel(): void;
  /** 把「调整」弹成浮窗；回答弹出去没有。 */
  popOut(): Promise<boolean>;
  /** 让位变了：正在弄的那一行挪进看得见的地方。 */
  settle(): void;
  /** 清单长得要滚。 */
  scrolls(): boolean;
  subscribe(watcher: (event: DeskEvent) => void): () => void;
}

export interface TuneEditor {
  talk: TalkDesk;
  versions: TuneViewer;
  desk: Desk;
}
