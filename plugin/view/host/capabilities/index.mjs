// 编辑器要的全部能力（OA 能力契约 1.8.0，runtime/src/capabilities.ts）。createCapabilities 回答「能力名 → 命名空间」，交给 runtime.mjs 的 installRuntime。
// - db：接插件模块的缓冲层（db.mjs）。整份文字的格式不给，用 text。
// - text（OA 契约之外，我们加的）：一份文字怎么在人打字、别人同时改时不丢字（text.mjs）。
// - words（OA 契约之外，我们加的）：指着几个字的算法（words.mjs 的 textTools）。白板用。
// 编辑器拿到哪几项由格式说明定（formats/ 的 capabilities）；只有一种格式要的（proposals、text、words）由它的 connect 接上，这里不引。
// - comments：接模块里的批注（comments.mjs）；发给 agent 由模块经 coda.tell 发到外壳选定的会话。
// - agent：外壳选定的会话（默认是这一页的会话）。可用（available），不唤醒（wakesIdle 为 false：coda.tell 是知会，会话下一轮才读到），不跟踪请求。
//   有了它，编辑器的批注卡片才显示「发给助手」，工具栏才有「向助手提问」；Ask 的请求经模块的 /ask 用 coda.tell 发到那个会话。
//   请求原文随投递记录存在模块里，外壳按投递编号重发（resendAsk）。
// - recipients（OA 契约之外，我们加的）：发给哪个会话，和外壳栏的下拉框是同一份（recipients.mjs，经 createCapabilities 的参数给进来）。
// - user：查看者是 owner。room 不给：编辑器里的多人协作已裁掉，不再要它。
// - history：接模块的版本（history.mjs）：默认只列这一页的会话的版本，编辑器的版本面板里切到全部；恢复经模块写进缓冲层。
// - proposals（OA 契约之外，我们加的）：助手留在批注上的可调方案（proposals.mjs）：列出、按取值算效果、采纳。
// - focus（OA 契约之外，我们加的）：人正看着哪、选着什么报给模块；助手在画面上指着的几处取来画（focus.mjs）。
// - assets：本阶段不支持上传，不给（use() 回答 null）。OA 编辑器见到 null 就不显示上传入口，粘贴、拖入的图片直接存进元素。
// - downloads 不给：编辑器的整板导出只经 OA 外壳发起，已裁掉，编辑器不再要它。
// - artifact：编辑器不要，不给。
// - links（OA 契约之外，我们加的）：正文、批注里点了不留在本页的链接去哪开（links.mjs）：网页和 coda:// 交给桥，邮箱复制，文件在本页换过去或交给打开方式。
// - cards（OA 契约之外，我们加的）：网页放进客户端的隔离框里跑。start 先在模块里核对内容、记一笔（模块的 pages.mjs、cards.mjs），
//   可以跑就换成框的地址；连不上、写不进就抛错，编辑器先不跑。frames 说这里放不放得了隔离框。
//   客户端的接口（window.coda.embed）有没有、叫什么，只写在这里。
// - localFiles（OA 契约之外，我们加的）：readImage(path) 经模块的 paste 服务按路径读工作目录里的图片，回答 File。
//   Finder 里复制的图片在剪贴板里只有路径，编辑器认出图片路径时用它（见 vendor/…/whiteboard-editor/src/services/clipboard.ts）。
import { rewrap } from '../errors.mjs';
import { call, SERVICE } from '../service.mjs';
import { connectComments } from './comments.mjs';
import { connectDb } from './db.mjs';
import { connectFocus } from './focus.mjs';
import { connectHistory } from './history.mjs';
import { createLinks } from './links.mjs';

const OWNER = Object.freeze({ id: 'owner', name: '我', role: 'owner', kind: 'user' });
const AGENT_STATUS = Object.freeze({ available: true, busy: false, name: '助手', wakesIdle: false });
const noop = () => () => {};

/**
 * 这里放不放得了隔离框。客户端有这个接口就是 yes。没有时分两种：老客户端的 window.coda 上连这个名字都没有，更新了就有（update）；
 * 访客打开的视图、好友分享的界面里名字在、值是 undefined，更新也没有（no）。
 */
export function framesOf(coda) {
  if (typeof coda?.embed === 'function') return 'yes';
  return coda && !('embed' in coda) ? 'update' : 'no';
}

/**
 * 接上一个文件：批注、版本、缓冲层（一条事件流），加上格式自己的那几项。`connect(ctx)`、`versionText` 是格式说明的同名成员，没有就只接公共的。
 * `ctx.comments` 是接好的批注，格式要换一种交法时回答自己的 `comments`（文档的锚在文字上）。
 * 一项能力报给外壳的（写有了结果等），别的几项也听得到：可调面板要等文字写完才有依据。
 * 一次打开只接一条流。启动失败或上下文失效时一起断开，旧写入的回执也不再通知外壳。回答各项 { capability, … }，按能力名放。
 */
export async function connectFile({ id, session, target, recipients, signal, report, connect, versionText }) {
  const comments = connectComments({ id, session, target, recipients });
  const history = connectHistory({ id, session, show: versionText });
  // 这个画面的编号：事件流带着它，模块才知道画面还在不在。视图不是安全上下文，没有 crypto.randomUUID。
  const view = `v-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
  const focus = connectFocus({ id, view, session, recipients });
  signal.addEventListener('abort', focus.close, { once: true });
  const tell = (event) => {
    if (!signal.aborted) report(event);
  };
  let own = {};
  const share = (from, event) => {
    for (const [name, part] of Object.entries(own)) if (name !== from) part.take?.(event);
    focus.take(event);
    tell(event);
  };
  own = connect ? await connect({ id, session, signal, comments, reportAs: (name) => (event) => share(name, event) }) : {};
  const closeOwn = () => {
    for (const part of Object.values(own)) part.close?.();
  };
  signal.addEventListener('abort', closeOwn, { once: true }); // 连到一半作废时也要停：它们有自己的重试
  if (signal.aborted) closeOwn();
  const db = await connectDb({
    id, session, signal, view,
    report(event) {
      if (signal.aborted) return;
      comments.take(event);
      history.take(event);
      focus.take(event);
      for (const part of Object.values(own)) part.take?.(event);
      report(event);
    },
  }).catch((error) => {
    closeOwn();
    throw error;
  });
  signal.throwIfAborted();
  signal.addEventListener('abort', comments.close, { once: true });
  signal.addEventListener('abort', history.close, { once: true });
  return { comments, history, focus, db, ...own };
}

/** 重发一次 Ask：模块取投递编号 `delivery` 那一行存下的请求原文，发给 `to`。哪一页、什么时候点都发同一条。 */
export const resendAsk = ({ id, session, to, delivery, signal }) => call(`files/files/${id}/ask`, { session, to, delivery }, { signal });

/**
 * `granted`（其余的键）：给编辑器的能力，connectFile 回答的各项的 capability，按能力名放；`id`、`session`：文件编号和这一页的会话；
 * `target()`：发给 agent 时发到的会话。发完的送达结果由模块的 deliveries 事件推给所有页面（外壳据此刷新），这里不另外通知。
 * `page`：{ path（开着的文件）, follow(path, fragment), arrival }，给 links.mjs。
 */
export function createCapabilities({ id, session, signal, target = () => session, page = {}, ...granted }) {
  const ask = async (request) => {
    try {
      await call(`files/files/${id}/ask`, { session, to: target(), request: { text: request.text, title: request.title, context: request.context } }, { signal });
      return { status: 'delivered' };
    } catch (error) {
      return { status: 'failed', reason: error.message };
    }
  };
  return {
    user: { me: async () => ({ ...OWNER }) },
    ...granted,
    // 视图的框自己跳走就回不来了，链接都经这里开。
    links: createLinks({ session, signal, ...page }),
    cards: {
      frames: framesOf(globalThis.window?.coda),
      /**
       * `request`：{ card, version?, run, turn, key, watching, force? }。可以跑时回答 { go: true, url }，`url` 是框的地址，每次都是新的。
       * `over()`：编辑器等过了头，不用再要地址；答案照给，它好把模块记的那一笔划掉。
       */
      async start(request, over = () => false) {
        const { path, ...answer } = await call('files/cards/start', { ...request, file: id }, { signal });
        if (!answer.go) return answer;
        return { go: true, url: over() ? '' : (await window.coda.embed(`${SERVICE}files/${path}`)).url };
      },
      watch: (request) => call('files/cards/watch', request), // 不跟着页面中止：被收起来那一下正要靠它划掉
      pulse: (request) => call('files/cards/pulse', request, { signal }),
      /** 挂上连接，回答一个松开它的函数。挂不上也不要紧，只是好好关掉时认不出来。 */
      hold(run) {
        const held = new AbortController();
        void fetch(`${SERVICE}files/cards/hold/${run}`, { signal: held.signal }).then((answer) => answer.text()).catch(() => {});
        return () => held.abort();
      },
    },
    localFiles: {
      async readImage(path) {
        const { name, type, data } = await call('paste/image', { session, path }, { signal }).catch((error) => Promise.reject(rewrap(error.code === 'outside_workspace' ? 'not_found' : 'unavailable', error)));
        const binary = atob(data);
        const bytes = new Uint8Array(binary.length);
        for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
        return new File([bytes], name, { type });
      },
    },
    agent: {
      status: async () => ({ ...AGENT_STATUS }),
      send: ask,
      onStatus: noop,
    },
  };
}
