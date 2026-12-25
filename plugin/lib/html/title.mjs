// 网页叫什么：先是 <title>，没有就是第一个大标题，再没有回答空串（由外面用文件名）。纯函数，不引 node: 模块，画面和模块用同一份。
import { oneLine } from '../text.mjs';
import { flat, offPage, pageOf } from './page.mjs';

const LONG = 80;
export function titleOfPage(text) {
  if (typeof text !== 'string') return '';
  const page = pageOf(text);
  const hidden = offPage(page); // 图里的 <title>、模板里的标题不算
  const first = (tag) => page.byTag.get(tag)?.find((one) => flat(one.words) && !hidden(one));
  const one = first('title') ?? first('h1');
  return one ? oneLine(flat(one.words), LONG) : '';
}
