// 放进客户端隔离框里跑的网页（白板里的网页卡片）：起跑之前核对内容，记一笔，给出地址；框来取的时候给出文件里的那一份。见 docs/module-api.md 第 9 节。
//
// 框的内容由客户端来取（只有地址，没有请求头和请求体），所以地址就是「哪个文件、哪一处、哪一份」：
//   /files/<编号>/cards/<元素>/<指纹>/index.html    现在的这一份，内容的指纹是它才给
//   /files/<编号>/cards/<元素>/<版本>/index.html    那一版里的（版本是纯数字，指纹固定 22 个字，两样不会混）
// 网页所在的文件夹和它下面的一切，客户端都放给框里的网页问，所以这个文件夹里除了这一份网页什么都没有，也不挨着别的路由。
//
// 给出去的那一份多一段引导脚本（vendor/open-artifacts 的 editor-kit/src/frame/boot.ts，页面用同一份源码），文件不动。
// 哪个文档里有网页、排在它前面的样式，由格式适配器的 page 说；不认识白板。
import { BufferError } from './errors.mjs';
import { readMeta } from './files.mjs';
import { formatOf } from './formats/index.mjs';
import { checkVersion, documentAt, readHistory } from './history.mjs';
import { pageKey, withBoot } from './oa/board-core.mjs';

const VERSION = /^\d{1,15}$/;
const gone = () => new BufferError('not_found', '没有这份网页');

/** `frames`：起跑记录（frames.mjs）。 */
export function createPages({ buffer, state, frames }) {
  /** 文件 `file` 里 `card` 这一处现在的（或 `version` 那一版的）网页 { text, style }，没有为 null。编号、版本不对抛 not_found。 */
  async function read(file, card, version) {
    const { page } = formatOf((await readMeta(state, file)).path);
    if (!page || typeof card !== 'string') return null;
    const path = page.path(card);
    let document;
    if (version === undefined) document = await buffer.document(file, path);
    else {
      const log = await readHistory(state, file);
      checkVersion(log, version);
      document = await documentAt(state, file, version, path, log);
    }
    const text = document ? page.text(document) : null;
    return text === null ? null : { text, style: page.style };
  }
  return {
    /**
     * 页面 `run` 要跑 `file` 里 `card` 这一处、指纹是 `key` 的网页（看旧版本时带 `version`）。
     * 和文件里的不一样（还没存上，刚好又改了，或这一处没了）答 { go: false, changed: true }，不记，也不算卡住；
     * 一样的才去记一笔（frames.mjs 的 start），记到了答 { go: true, path }，path 是网页的地址（服务里的路径）。
     */
    async start({ file, card, version, ...ask }) {
      if (version !== undefined && !(Number.isSafeInteger(version) && version > 0)) throw new BufferError('invalid', 'version 应为版本号');
      const page = await read(file, card, version);
      if (page === null || pageKey(page.text) !== ask.key) return { go: false, changed: true };
      const answer = await frames.start(ask);
      return answer.go ? { ...answer, path: `files/${file}/cards/${encodeURIComponent(card)}/${version ?? ask.key}/index.html` } : answer;
    },
    /** 框来取：`rest` 是地址里 cards 之后的几段（没解码）。不是这一份的一律 not_found。 */
    async answer(file, rest) {
      const [card, which, name] = rest;
      if (rest.length !== 3 || name !== 'index.html') throw gone();
      let id;
      try {
        id = decodeURIComponent(card);
      } catch {
        throw gone();
      }
      const version = VERSION.test(which) ? Number(which) : undefined;
      const page = await read(file, id, version);
      if (page === null || (version === undefined && pageKey(page.text) !== which)) throw gone();
      return new Response(withBoot(page.text, { style: page.style }), { headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' } });
    },
  };
}
