// 白板的名字：模块列文件、视图写左上角用同一份。不引 node: 模块。
import { stemOf, tidyTitle } from '../names.mjs';

/** 人建白板时会打的扩展名：都算 .board.json。 */
export const BOARD_TYPED = ['.board.json', '.json', '.board'];

/** 白板内容里的标题：去掉末尾多带的 .json（从别处导进来的常叫「x.json」）；没有回答 null。 */
export const boardTitle = (title) => tidyTitle(tidyTitle(title)?.replace(/(?:\.board)?\.json$/i, ''));

/** 白板叫什么：内容里的标题，没有就用文件名。 */
export const boardLabel = (path, title) => boardTitle(title) ?? (stemOf({ typed: BOARD_TYPED }, path.split('/').pop()) || '白板');
