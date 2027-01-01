// 载入编辑器：按它的入口页（构建出来的 HTML）取样式表、<script type="module"> 和几个编辑器共用的那几块（view/shared/），等它们都载入完。
//
// 没取到怎么办：入口页、样式、脚本，哪个没取到都算这一次没成：插进页面的撤掉，记着的忘掉，人再点开这种文件就从头取。
// 只有脚本不行：WebKit（客户端用的）会一直记着没取到的脚本，同一页里再插、换个地址插都不再去取，几个编辑器又共用几块，坏一块哪种都打不开；
// 把页面设回入口地址才好。所以脚本没取到过一次（scriptsFailed），这一页再点开任何文件都由 boot.mjs 走 reload.mjs 的 reopen()。
// 只在人点的时候重新载入，不自动来，免得一直转。
import { said } from './errors.mjs';
import { showStyle, styled } from './stylesheet.mjs';

let failedScript = false;
/** 这一页有没有脚本没取到过。 */
export const scriptsFailed = () => failedScript;
/** 编辑器之外的脚本（三维的库）没取到：同一页里也不会再取。 */
export const scriptFailed = () => {
  failedScript = true;
};

/** 编辑器的入口页，`entry` 是它的地址。 */
export async function entryPage(entry) {
  const answer = await fetch(entry).catch((cause) => { throw Object.assign(said('编辑器的入口页没取到'), { cause }); }); // 浏览器自己的话（Load failed）不给人看
  if (!answer.ok) throw said(`编辑器的入口页没取到：HTTP ${answer.status}`);
  return answer.text();
}

// WebKit 把预先取的那几块没取到的回答留在内存里，页面设回入口地址以后还拿它用，照样打不开（scripts/harness-html.mjs --webkit 走出来的）。
// 用 fetch 再要一次，留着的就扔了；这次要到什么不管，正文不收。
const renew = (address) => fetch(address, { cache: 'reload' }).then((answer) => answer.body?.cancel()).catch(() => {});

/** 照入口页载入。`html`：它的内容；`onStyle(link)`：样式表插进来之前交给调用方（要不要生效由它定）。 */
export async function loadEditor(entry, html, onStyle = () => {}) {
  const parsed = new DOMParser().parseFromString(html, 'text/html');
  const added = [];
  const loaded = [];
  const add = (tag, from, name, fields) => {
    const node = document.createElement(tag);
    Object.assign(node, fields, { crossOrigin: '', [name]: new URL(from.getAttribute(name), entry).href });
    added.push(node);
    return node;
  };
  for (const link of parsed.querySelectorAll('link[rel="stylesheet"][href]')) {
    const style = add('link', link, 'href', { rel: 'stylesheet' });
    onStyle(style);
    loaded.push(styled(style));
    document.head.append(style);
  }
  // 共用的那几块和入口一起开始取，不等入口取回来才知道要它们。没取到由引它们的入口报。
  for (const link of parsed.querySelectorAll('link[rel="modulepreload"][href]')) document.head.append(add('link', link, 'href', { rel: 'modulepreload' }));
  for (const script of parsed.querySelectorAll('script[type="module"][src]')) {
    const module = add('script', script, 'src', { type: 'module' });
    loaded.push(new Promise((done, failed) => {
      module.onload = done;
      module.onerror = () => {
        failedScript = true;
        for (const { src, rel, href } of added) if (src || rel === 'modulepreload') void renew(src || href);
        failed(said(`编辑器脚本载入失败：${module.src}`));
      };
    }));
    document.head.append(module);
  }
  try {
    await Promise.all(loaded);
  } catch (error) {
    for (const node of added) node.remove();
    throw error;
  }
}

/** 这一页用过的编辑器。`resolve(path)`：相对 view/ 的路径 → 地址。 */
export function editorStore(resolve) {
  const editors = new Map(); // 格式名 → { page, workers, styles, loaded }，取过的留着，没取成的忘掉
  let using = null; // 正用着的那一个；首页上、换文件的途中没有
  return {
    /** 这种格式的编辑器；第一次用到（或上次没取成）时开始取它的入口页。 */
    of({ name, editor }) {
      let own = editors.get(name);
      if (!own) {
        const forget = () => { if (editors.get(name) === own) editors.delete(name); };
        const keep = (step) => {
          step.catch(forget);
          return step;
        };
        const page = keep(entryPage(resolve(editor.page)));
        let loaded = null;
        let workers = null;
        own = {
          styles: [],
          /** 取 Worker 脚本，只取一次；`run` 去取。 */
          workers: (run) => (workers ??= keep(run())),
          /** 载入，只载入一次。回答编辑器装在页面上的那个对象。 */
          load: () => (loaded ??= keep((async () => {
            await loadEditor(resolve(editor.page), await page, (style) => {
              showStyle(style, own === using); // 等入口页的时候可能已经换走了
              style.addEventListener('load', () => showStyle(style, own === using)); // 载入途中换走、换回来的，这时对齐
              own.styles.push(style);
            });
            return window[editor.global];
          })())),
        };
        editors.set(name, own);
      }
      return own;
    },
    /** 只让 `own` 的样式表生效（null：都关掉），之后才插进来的也照这个。用 media 开关，不重新取。 */
    use(own) {
      using = own;
      for (const one of editors.values()) for (const style of one.styles) showStyle(style, one === using);
    },
  };
}
