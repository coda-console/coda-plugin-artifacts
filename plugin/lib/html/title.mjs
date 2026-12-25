// 网页叫什么：先是 <title>，没有就是第一个大标题，再没有回答空串（由外面用文件名）。纯函数，不引 node: 模块，画面和模块用同一份。
import { oneLine } from '../text.mjs';
import { flat, pageOf } from './page.mjs';

const LONG = 80;
/** 不在网页上的：图里的 <title>、模板里的标题。 */
const hidden = (one) => {
  for (let up = one.parent; up; up = up.parent) if (up.tag === 'svg' || up.tag === 'template') return true;
  return false;
};

export function titleOfPage(text) {
  if (typeof text !== 'string') return '';
  const { byTag } = pageOf(text);
  const first = (tag) => byTag.get(tag)?.find((one) => flat(one.words) && !hidden(one));
  const one = first('title') ?? first('h1');
  return one ? oneLine(flat(one.words), LONG) : '';
}
