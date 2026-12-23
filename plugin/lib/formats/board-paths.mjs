// 白板的几条判断，模块（formats/board.mjs）和视图用同一份：哪些路径是白板的文档、写入要不要写进文件、哪个文档锁着、两种写法是不是一个意思。
// 面板在视图里按取值试算（proposal/apply.mjs 的 applyWrites）和采纳时模块核对用的是同一套规矩。
// 这个文件什么都不引（不能引 node: 的模块，也不引打包的内核），浏览器直接载入。

const ELEMENTS = 'elements/';
/** 元素编号的写法，和 OA 的 ELEMENT_ID_PATTERN 一样（测试核对两边没走样）。 */
export const ELEMENT_ID = /^(?!\.{1,40}$)[A-Za-z0-9_.~:@+-]{1,40}$/;
// 除元素外的文档：board/meta 写进文件；inks（墨迹笔画）、timer、claim 只在内存里。
const MEMORY_PATH = /^board\/(?:meta|inks|timer|claim-[A-Za-z0-9_.~:@+-]+)$/;

/** 是不是白板认得的文档路径。 */
export const isPath = (path) => typeof path === 'string' && (MEMORY_PATH.test(path) || (path.startsWith(ELEMENTS) && ELEMENT_ID.test(path.slice(ELEMENTS.length))));
/** 这个路径的内容写不写进 .board.json：提交（采纳）只收写进文件的。 */
export const isPersisted = (path) => path === 'board/meta' || path.startsWith(ELEMENTS);
/** 软锁：只有元素能锁（locked: true）。 */
export const isLocked = (path, data) => path.startsWith(ELEMENTS) && typeof data === 'object' && data !== null && !Array.isArray(data) && data.locked === true;

// 空值、关值写不写是一回事（存进文件时补上或省掉）。只认这张表和空的 groups，别的差别都算改了。
export const OFF = { turn: 0, tilt: 0, locked: false, dash: false, flow: false, hollow: false, solid: false, text: '', label: '', author: '', placeholder: '', title: '' };
/** 只用来比两份元素是不是一样（applyWrites），归过的不拿去写入。 */
export function settled(path, data) {
  if (!path.startsWith(ELEMENTS) || typeof data !== 'object' || data === null) return data;
  return Object.fromEntries(Object.entries(data).filter(([key, value]) => (key === 'groups' ? value?.length !== 0 : value !== OFF[key])));
}
