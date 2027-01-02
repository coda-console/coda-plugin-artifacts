// 助手交的面板在三维这里收不收：写明要动的件在不在，写回来的是不是只有改的那四样。
import { namedIn } from '../proposal/named.mjs';
import { equal } from '../proposal/values.mjs';
import { factsIn } from './edit.mjs';

/** kit 里头一个参数是件的。 */
const FIRST = ['ids', 'get', 'box', 'gap', 'set', 'paint', 'dress', 'move', 'turn', 'upright', 'scale', 'gather', 'align'];

/** 面板要动的件里现在没有的：回答给助手看的一句；都在是 undefined。`paths`：现在有哪些文档。 */
export function panelLacks({ compute, start }, paths) {
  const has = new Set(paths), named = [...new Set([...namedIn(compute ?? '', 2, FIRST, { numbers: true }), ...namedIn(start ?? '', 1, FIRST, { numbers: true })])];
  const lacking = named.filter((id) => !has.has(id) && !has.has(`parts/${id}`));
  return lacking.length > 0 ? `面板要动的零件不在：${lacking.join('、')}。编号照 artifact_read 现在答的写` : undefined;
}

/** 面板只改已有的件，只改那四样：不是的回那句话。模块收采纳、页面画出来之前问的是同一个。 */
export function panelRefused(path, before, after) {
  if (before === null) return `${path}：面板不能新加零件`;
  if (after === null) return `${path}：零件删不了`;
  return equal(factsIn(before), factsIn(after)) ? undefined : `${path}：面板只能挪、转、改大小、换颜色和质感`;
}
