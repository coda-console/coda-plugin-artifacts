// 看另一份文件的口子，和这一页是哪一种：
// - 单份页：宿主一份文件给一个标签，这一页只管打开参数里的那一份（没带文件的停在「全部文件」）。看另一份就请宿主开：没开过的多一个标签，开着的切过去，自己不动；
// - 多份页：一页里换着看几份。访客、好友的页面开不了别的标签；很老的客户端没有隔离框，也分不出标签。
// 单份页只有一处例外会在自己这里看另一份，要人点了才有：旧格子里留着的字（strays.mjs）。
import { framesOf } from './capabilities/frames.mjs';
import { said, wordsOf } from './errors.mjs';
import { formatFor } from './formats/index.mjs';
import { call } from './service.mjs';

/** 先问一声在哪、打不打得开，最多等这么久。 */
export const WHERE_MS = 8000;
/** 点了这么久还没开，才写「正在打开」：平时一下就开了，不闪一句话。 */
export const OPENING_MS = 300;
export const STALE = '插件刚更新，跑着的还是旧版，等一会儿再试';

/** 这一页是哪一种，只在载入时判一次：`one` 是单份页；`apart` 是访客、好友的多份页，不认别处记着的名单（screen.mjs）。 */
export function pageKind(coda) {
  const frames = framesOf(coda);
  return { one: frames === 'yes', apart: frames === 'no' };
}

const nameOf = (path) => formatFor(path)?.nameOf(path) ?? path.split('/').pop();

/** 一份文件在哪：{ id, path（对外的名字）, absolute（交给宿主的绝对路径，一份文件只有这一种写法） }。打不开就抛，话能直接给人看。 */
export async function whereIs(which, { ask = call, limit = WHERE_MS, signal } = {}) {
  try {
    return await ask('boards/where', which, { limit, ...(signal ? { signal } : {}) });
  } catch (error) {
    if (error.code === 'not_found' && error.message === '没有这个地址') throw said(STALE);
    if (error.unknown && !error.said) throw said('连不上');
    throw error;
  }
}

/**
 * `one`：见 pageKind；`tell(text)`：在眼前这一页上说一句（换页那一会儿先攒着），`untell(text)`：还写着这一句就收起来。
 * 回答 { one, to(target, here, show?) }，页面里要看另一份文件都走 to：左上那一层点一份、「全部文件」里点一份（找回来的、刚新建的也是）、点到自家格式的链接。
 * `target`：{ session, path（对外的名字）, id?, name?（怎么称呼）, fragment?（链接里 # 之后那段）, made?（刚建好的） }。
 * `show`：话另有地方写的（「全部文件」有自己的提示行）给 { waiting(text), over(text), failed(text) }，failed 写下了回答真，写不下的还照 tell 说。
 * 多份页照 `here(target)` 在自己这里换，回答它的回答。单份页回答开成了没有，没成的已经说了；几份一起在开的，各开各的。
 */
export function createTurn({ one, coda, ask = call, tell = () => {}, untell = () => {}, limit = WHERE_MS, wait = OPENING_MS }) {
  async function open({ session, path, id, name = nameOf(path), fragment, made = false }, { waiting = tell, over = untell, failed = () => false } = {}) {
    const opening = `正在打开 ${name}…`;
    const slow = setTimeout(() => waiting(opening), wait);
    let fault = null;
    try {
      const { absolute } = await whereIs({ session, path, ...(id ? { id } : {}) }, { ask, limit });
      await coda.open({ view: 'board', args: { file: { path: absolute, name: absolute.split('/').pop() }, ...(fragment === undefined ? {} : { at: fragment }) } });
    } catch (error) {
      fault = wordsOf(error);
    }
    clearTimeout(slow);
    over(opening);
    if (fault === null) return true;
    const words = `${made ? `「${name}」已经建好，没能打开` : `没能打开「${name}」`}：${fault}`;
    if (!failed(words)) tell(words);
    return false;
  }
  return { one, to: (target, here, show) => (one ? open(target, show) : here(target)) };
}
