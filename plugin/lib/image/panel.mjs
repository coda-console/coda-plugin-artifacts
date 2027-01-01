// 助手交面板时，先看它写明要动的几层在不在。
import { namedIn } from '../proposal/named.mjs';

/** kit 里头一个参数是层的。 */
const FIRST = ['get', 'set', 'spots', 'box', 'bounds', 'adjust', 'recolor', 'fade', 'show', 'moveBy', 'align', 'spread'];

/** 面板要动的层里现在没有的：回答给助手看的一句；都在是 undefined。`paths`：现在有哪些文档。 */
export function panelLacks({ compute, start }, paths) {
  const ids = [...paths].filter((path) => path.startsWith('layers/')).map((path) => path.slice(7));
  const lacking = [...new Set([...namedIn(compute ?? '', 2, FIRST), ...namedIn(start ?? '', 1, FIRST)])].filter((id) => !ids.includes(id));
  return lacking.length > 0 ? `面板要动的图层不在：${lacking.join('、')}。现在有：${ids.join('、')}。面板只能调已有的层，没有就先用 write 加好再交` : undefined;
}
