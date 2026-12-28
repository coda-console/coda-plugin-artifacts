// 放进客户端隔离框里跑的网页（白板里的网页卡片、整页打开的网页）：起跑之前核对内容，记一笔，给出地址；框来取的时候给出文件里的那一份。见 docs/module-api.md 第 9 节。
//
// 框的内容由客户端来取（只有地址，没有请求头和请求体），所以地址就是「哪个文件、哪一处、哪一份」：
//   /files/<编号>/cards/<元素>/<指纹>/index.html    卡片现在的这一份，内容的指纹是它才给
//   /files/<编号>/cards/<元素>/<版本>/index.html    那一版里的（版本是纯数字，指纹固定 22 个字，两样不会混）
//   /files/<编号>/page/<指纹或版本>/index.html      整个文件就是一份网页的，规矩一样
//   /files/<编号>/page/<指纹或版本>/<相对路径>      它旁边的样式、脚本、图片、字体（html/beside.mjs），给的总是现在的
// 网页所在的文件夹和它下面的一切，客户端都放给框里的网页问，所以这个文件夹里除了这一份网页（整页的还有旁边的文件）什么都没有，也不挨着别的路由。
//
// 给出去的那一份多一段引导脚本（vendor/open-artifacts 的 editor-kit/src/frame/boot.ts，页面用同一份源码），文件不动；
// 整页的另给每个开始标签加上编号（html/stamp.mjs），引导脚本多带一段「框里的手」。
// 哪个文档里有网页、排在它前面的样式，由格式适配器的 page 说；不认识白板。
import { createReadStream } from 'node:fs';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { BufferError } from './errors.mjs';
import { readMeta } from './files.mjs';
import { formatOf } from './formats/index.mjs';
import { checkVersion, documentAt, readHistory } from './history.mjs';
import { readBeside } from './html/beside.mjs';
import { stampPage } from './html/stamp.mjs';
import { HAND_SCRIPT, pageKey, wholeKey, withBoot } from './oa/board-core.mjs';

const VERSION = /^\d{1,15}$/;
const WHICH = /^(?:\d{1,15}|[0-9a-z]{22})$/;
const gone = () => new BufferError('not_found', '没有这份网页');
/** 只记账的，别的页正在画同一份时隔这么久再问，毫秒：图画完马上划掉，不用等到算它卡死的那一刻。 */
const RETRY_MS = 1000;
/** 加好编号的整页最多留这么多字节（一份网页最大 8 MB，加上编号还要长一些）。 */
const STAMPED_BYTES = 32 * 1024 * 1024;

/** 最近用过的几份，按字节封顶：`(指纹, 怎么做)` 留着的直接给，没有的做一次留下。刚要的这一份超了顶也留着。 */
export function recent(limit) {
  const kept = new Map();
  let bytes = 0;
  return (key, make) => {
    let body = kept.get(key);
    if (body === undefined) {
      body = Buffer.from(make());
      bytes += body.length;
    } else kept.delete(key);
    kept.set(key, body);
    for (const [old, value] of kept) {
      if (bytes <= limit || old === key) break;
      kept.delete(old);
      bytes -= value.length;
    }
    return body;
  };
}

/** `frames`：起跑记录（frames.mjs）。 */
export function createPages({ buffer, state, frames, faces }) {
  // 加编号要把整份解析一遍：内容没变（指纹一样）的，框再来取、重新载入都用上回的。
  const stamped = recent(STAMPED_BYTES);
  /** 文件 `file` 里 `card` 这一处（不给是整页）现在的（或 `version` 那一版的）网页 { text, key, style }，没有为 null。编号、版本不对抛 not_found。 */
  async function read(file, card, version) {
    const { page } = formatOf((await readMeta(state, file)).path);
    const path = page && (card === undefined || typeof card === 'string') ? page.path(card) : null;
    if (path === null) return null;
    let document;
    if (version === undefined) document = await buffer.document(file, path);
    else {
      const log = await readHistory(state, file);
      checkVersion(log, version);
      document = await documentAt(state, file, version, path, log);
    }
    const text = document ? page.text(document) : null;
    return text === null ? null : { text, key: card === undefined ? wholeKey(file, text) : pageKey(text), style: page.style };
  }
  /** 地址里说的那一份；不是它就 not_found。 */
  async function asked(file, card, which) {
    const version = VERSION.test(which) ? Number(which) : undefined;
    const page = await read(file, card, version);
    if (page === null || (version === undefined && page.key !== which)) throw gone();
    return page;
  }
  const answerWith = (body) => new Response(body, { headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' } });
  const assetWith = (found) => new Response(found.body, { headers: { 'content-type': found.type, 'content-length': String(found.size), 'cache-control': 'no-store' } });
  const noFace = () => new BufferError('not_found', '没有这张卡面');
  return {
    async face(file, [ticket, ...path], signal) {
      if (path.length === 1 && path[0] === 'index.html') {
        const text = await faces.text(file, ticket, signal);
        if (text !== null) return answerWith(withBoot(text));
        throw noFace();
      }
      if (!path.length) throw noFace();
      // 图片卡面的那张图。网页旁边也可能有个叫 look.webp 的文件：这张票不是图片的就往下走。
      if (path.length === 1 && path[0] === 'look.webp') {
        const picture = await faces.pixels(file, ticket, signal);
        if (picture) return assetWith({ body: Readable.toWeb(createReadStream(picture.path)), type: 'image/webp', size: picture.size });
      }
      return assetWith(await faces.beside(file, ticket, path.join('/'), signal));
    },
    /**
     * 页面 `run` 要跑 `file` 里 `card` 这一处（不给是整页）、指纹是 `key` 的网页（看旧版本时带 `version`）。
     * 和文件里的不一样（还没存上，刚好又改了，或这一处没了）答 { go: false, changed: true }，不记，也不算卡住；
     * 一样的才去记一笔（frames.mjs 的 start），记到了答 { go: true, path }，path 是网页的地址（服务里的路径）。
     * 不带 `file` 的只记账：要跑的在页面自己手里（文档里的图，`each` 是一起画的几张各自的指纹），没有内容可核对，也不给地址，记到了答 { go: true }。
     */
    async start({ file, card, version, face, ...ask }, signal) {
      if (file === undefined) {
        const said = await frames.start(ask);
        return said.wait > RETRY_MS ? { ...said, wait: RETRY_MS } : said;
      }
      if (face !== undefined && faces) {
        if (card !== undefined || version !== undefined || typeof face !== 'string') {
          throw new BufferError('invalid', 'face 应为卡面票，和 card、version 不能同给');
        }
        if (await faces.text(file, face, signal, ask.key ?? null) === null) return { go: false, changed: true };
        const answer = await frames.start(ask);
        return answer.go ? { ...answer, path: `files/${file}/faces/${face}/index.html` } : answer;
      }
      if (version !== undefined && !(Number.isSafeInteger(version) && version > 0)) throw new BufferError('invalid', 'version 应为版本号');
      const page = await read(file, card, version);
      if (page === null || page.key !== ask.key) return { go: false, changed: true };
      const answer = await frames.start(ask);
      const place = card === undefined ? 'page' : `cards/${encodeURIComponent(card)}`;
      return answer.go ? { ...answer, path: `files/${file}/${place}/${version ?? ask.key}/index.html` } : answer;
    },
    /** 框来取卡片：`rest` 是地址里 cards 之后的几段（没解码）。不是这一份的一律 not_found。 */
    async card(file, rest) {
      const [card, which, name] = rest;
      if (rest.length !== 3 || name !== 'index.html') throw gone();
      let id;
      try {
        id = decodeURIComponent(card);
      } catch {
        throw gone();
      }
      const { text, style } = await asked(file, id, which);
      return answerWith(withBoot(text, { style }));
    },
    /**
     * 框来取整页，或它旁边的文件：`rest` 是地址里 page 之后的几段（没解码），`signal`：客户端不要了就停。
     * 旁边的文件不看指纹是不是现在这一份：网页改过、画面当场换上的，框还是原来那个地址，后来才要的图片照样得给。
     */
    async whole(file, rest, signal) {
      const [which, ...path] = rest;
      if (path.length === 1 && path[0] === 'index.html') {
        const { text, key } = await asked(file, undefined, which);
        return answerWith(stamped(key, () => withBoot(stampPage(text), { hand: HAND_SCRIPT })));
      }
      if (path.length === 0 || !WHICH.test(which)) throw gone();
      const meta = await readMeta(state, file);
      const { page } = formatOf(meta.path);
      if (!page || page.path(undefined) === null) throw gone();
      // 上传目录最上一层堆着别的会话的附件，网页里的脚本不该读得到：直接放在那里的网页，旁边一个都不给。在子文件夹里的照旧只给它那个文件夹里的。
      if (meta.place === 'uploads' && !meta.path.includes('/')) throw gone();
      const found = await readBeside({ file: join(meta.checkout, meta.path), path: path.join('/'), signal });
      if (!found) throw gone();
      return assetWith(found);
    },
  };
}
