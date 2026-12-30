// 已修改（Coda Artifacts）：新增文件。见 vendor/open-artifacts/CHANGES.md。
/** 接线要读、要调的那几项（入口 main.ts 挂外框时交来）。文档还没打开时外框已经挂着，所以都是「现问」。 */
import type { Chrome, Rect } from '@openartifactsai/editor-kit/chrome';
import type { DocViewer } from '../old-version.ts';
import type { RestoreChoice } from '../paragraphs.ts';
import type { Finder } from '../find.ts';
import type { Facts, Wish } from './bar.ts';

export interface Watched<S> { state(): S; subscribe(watcher: (state: S) => void): () => void }

/** `facts`：工具该是什么样变了；`moved`：选中的在屏幕上挪了地方；`changed`：没在打字时，这一页上的人刚改了正文；`found`：找到几处变了。 */
export type DeskEvent = 'facts' | 'moved' | 'changed' | 'found';

/** 正文动手的地方：底边、贴着选中的那一条。 */
export interface Desk {
  /** 还没打开是 `null`。 */
  facts(): Omit<Facts, 'touch' | 'apple'> | null;
  /** 选中的（看旧版本时是选中的那几段）在屏幕上哪里。 */
  rect(): Rect | null;
  /** 照着做；回答要说给人看的一句，或 `null`。要等做完才知道说什么的，回答的是等到的那一句。 */
  send(wish: Wish): string | null | Promise<string>;
  /** 看旧版本时选中的那几段；`same`：和现在的一样，没有可恢复的；`missing`：文件不在了，恢复了也进不了文件。 */
  picked(): { same: boolean; missing: boolean; confirm?: string; words?: boolean } | null;
  /** 选中的那几段写回现在的文档。 */
  restore(choice?: RestoreChoice): void;
  /** 找字。`close`：收起，光标放到停着的那一处。 */
  find: Pick<Finder, 'look' | 'step' | 'now'> & { close(): void };
  /** 让位变了：正在写的地方挪进看得见的地方。 */
  settle(): void;
  subscribe(watcher: (event: DeskEvent) => void): () => void;
}

export interface DocEditor {
  comments: Watched<{ available: boolean; ready: boolean; open: boolean; count: number; replies: number; hidden: boolean; marked: boolean }> & { toggle(open?: boolean): void; latest(): boolean; hide(hidden: boolean): void };
  versions: DocViewer;
  desk: Desk;
  /** 一处一处加减时底下换成的那一条：文档打开了就接上。回答拆掉它的函数。 */
  picking(chrome: Chrome): () => void;
}
