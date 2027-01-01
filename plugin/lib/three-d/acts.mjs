// 人在模型上的一个动作（/act，docs/module-api.md 第 24 节）→ 哪几份文档变成什么样。模块收这一笔、页面先画出来，用的是同一个。
// 动作只有一种：{ do: 'put', set: { 'parts/12': { 'move.1': 0.03 } } }，按项交：没动的项不带，不会盖掉别人刚改的另一项。
// 值 null 是退回原件的样子。这里只看动作本身站不站得住；放不放得回文件由模块收之前对账（build.mjs）。
import { BufferError } from '../errors.mjs';
import { checkEdits, refusedPaint, setItem, sizeOf, tidy } from './edit.mjs';

const ITEM = /^(move\.[012]|rotate|scale|paint\.(0|[1-9]\d*)\.(color|rough|metal|plain))$/;
const isObject = (value) => typeof value === 'object' && value !== null && !Array.isArray(value);
const invalid = (message) => new BufferError('invalid', message);

/** 这几份照着哪一份原件：换过就不是一回事了。 */
export const baseOf = (documents) => documents.get('model')?.src ?? null;
/** 换过原件以后，照从前那份出的面板不再起作用：零件编号可能指着别的件。页面停下来、模块不收采纳，说的都是这一句。 */
export const REPLACED = '模型换过文件了，请助手重新给一块';

function changed(path, items, data, size) {
  if (!data) throw new BufferError('missing_document', '那一件已经不在了，这一步没做', { paths: [{ path }] });
  const list = isObject(items) ? Object.entries(items) : [];
  if (list.length < 1) throw invalid('一件要写成 { 哪一项: 新值 }');
  const next = list.reduce((sum, [item, value]) => {
    const found = ITEM.exec(item);
    if (!found) throw invalid(`认不得的一项：${item.slice(0, 20)}`);
    const refused = found[2] !== undefined && value !== null && refusedPaint(sum.looks?.[found[2]], found[3], value);
    if (refused) throw invalid(refused);
    return setItem(sum, item, value ?? undefined);
  }, data);
  const wrong = checkEdits(path, next);
  if (wrong) throw invalid(wrong);
  return tidy(next, size);
}

/** 一个动作 → Map(路径 → 新的样子)。 */
export function act({ do: what, set }, documents) {
  if (what !== 'put') throw invalid(`不会做：${String(what).slice(0, 20)}`);
  const entries = isObject(set) ? Object.entries(set) : [];
  if (entries.length < 1) throw invalid('set 应为 { 哪一件: { 哪一项: 新值 } }');
  const size = sizeOf(documents.get('model'));
  return new Map(entries.map(([path, items]) => [path, changed(path, items, documents.get(path), size)]));
}
