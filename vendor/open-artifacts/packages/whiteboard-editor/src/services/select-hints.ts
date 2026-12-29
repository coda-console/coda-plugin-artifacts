// 已修改（Coda Artifacts）：新增文件。见 vendor/open-artifacts/CHANGES.md。
/** 选东西时底中一闪的几句：怎么挪画面、怎么一起选几样。头两次才说（`tellFirst`）。 */
import { tellFirst } from '@openartifactsai/editor-kit';
import { hint } from './hint.ts';

/** 用鼠标拖过空白：以前那是挪画面。 */
export const hintPan = (): void => void tellFirst('board-pan', () => hint('挪画面：两指滑，或按住右键拖'));
/** iPhone 上选中了一样。 */
export const hintMany = (): void => void tellFirst('board-many', () => hint('想一起选几样，点「＋」里的「多选」'));
/** 选着一块区域、从里面拖、什么也没框到：多半是想挪它。 */
export const hintSection = (): void => hint('挪这块区域，拖它的标题');
