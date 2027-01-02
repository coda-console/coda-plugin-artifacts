// 「请助手做」的一个词，对选着的这几件眼下有没有用：页面问它摆哪些词、点亮哪些、交哪些。纯函数，只看零件表。
// 词的编号在 editor-kit 的 ask/model.ts；每个词怎么做在技能 three-d 的 references/asks.md，那里改到多少和这里的线是一起定的。
import { hsl, isGray } from '../proposal/kits/color.mjs';
import { MODEL, nowOf, upOf } from './edit.mjs';

/** 词表里的哪一类：没选是整个模型。 */
export const kindOf = (paths) => (paths.length === 0 || paths.includes(MODEL) ? 'whole' : paths.length === 1 ? 'part' : 'parts');

/** 料的词：这一种料改了看得出来吗。带花纹的颜色是乘上去的，只压得暗，染不出鲜素。糙不糙、像不像金属也是乘在图上的：往亮拨看得出，自带质感图的 `metal` 多半本来就是 1，照数值就藏了。 */
const LOOKS = {
  'color.darker': ({ color }) => hsl(color).l >= 0.15,
  'color.lighter': ({ color }) => hsl(color).l <= 0.9,
  'color.vivid': ({ color, pic }) => !pic && !isGray(color) && hsl(color).s <= 0.9,
  'color.muted': ({ color, pic }) => !pic && !isGray(color),
  'color.pick': ({ pic }) => !pic,
  'finish.gloss': ({ rough }) => rough >= 0.35,
  'finish.matte': ({ rough }) => rough <= 0.6,
  'finish.metal': ({ metal }) => metal < 0.6,
};
const turned = ({ rotate }) => rotate?.some((v) => v !== 0) ?? false;
/** 挪、缩的词：`list` 是选着的几件（存着的那份，带着改动：nowOf 合上以后看不出转过），`apart` 是谁也不在谁底下。 */
const PLACES = {
  'size.bigger': () => true,
  'size.smaller': () => true,
  'place.upright': (list) => list.some(turned),
  'place.settle': () => true,
  'place.row': (list, apart) => list.length >= 3 && apart,
  'place.closer': (list, apart) => list.length >= 2 && apart,
  'place.apart': (list, apart) => list.length >= 2 && apart,
};

/**
 * `id`：词的编号（`color.darker`），两颗整的是 `see`、`dials`，一直用得上。`paths`：选着哪几件；空的、`['model']` 是整个模型。`documents`：现在的零件表，路径 → 一件（带着人改过的，模块存的就是它）。
 * 回答 `true` 出、`false` 不出；差一步就用得上的说一小句（editor-kit 的 ask/table.ts 的 `Useful`），三维没有这样的。
 * 料的词，选着的（连底下的）一半以上的料改了看得出才算有用：不然点「更亮」只亮了一根电线。玻璃、清漆、反光的看图看不准，换不了色的改不了，都算看不出。
 */
export function useful(id, paths, documents) {
  if (id === 'see' || id === 'dials') return true;
  const table = nowOf(documents), picked = paths.length > 0 ? paths : [MODEL], list = picked.map((path) => documents.get(path));
  if (table.get(MODEL)?.over || list.some((one) => !one)) return false;
  const within = (path, roots) => { for (let at = path; at !== null; at = upOf(table, at)) if (roots.includes(at)) return true; return false; };
  if (Object.hasOwn(PLACES, id)) return list.every(({ carrier }) => carrier === undefined) && PLACES[id](list, picked.every((path) => path === MODEL || !within(upOf(table, path), picked)));
  const looksIn = (roots) => [...table].filter(([path]) => within(path, roots)).flatMap(([, { looks = [], lacks = [] }]) => looks.map((look) => ({ ...look, off: Boolean(look.fixed) || lacks.length > 0 })));
  if (id === 'color.match') {
    const plain = picked.map((path) => looksIn([path]).filter(({ off, pic }) => !off && !pic)), said = plain.map((some) => some.map(({ color, rough, metal }) => `${color} ${rough} ${metal}`).join());
    return plain.length >= 2 && !said.includes('') && said.some((one) => one !== said[0]);
  }
  if (!Object.hasOwn(LOOKS, id)) return true;
  const all = looksIn(picked);
  return all.length > 0 && all.filter((look) => !look.off && LOOKS[id](look)).length * 2 >= all.length;
}
