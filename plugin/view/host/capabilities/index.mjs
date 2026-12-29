// 编辑器要的全部能力（OA 能力契约 1.8.0，runtime/src/capabilities.ts）。createCapabilities 回答「能力名 → 命名空间」，交给 runtime.mjs 的 installRuntime。
// - db：接插件模块的缓冲层（db.mjs）。整份文字的格式不给，用 text。
// - text（OA 契约之外，我们加的）：一份文字怎么在人打字、别人同时改时不丢字（text.mjs）。
// - words（OA 契约之外，我们加的）：指着几个字的算法（words.mjs 的 textTools）。白板用。
// 编辑器拿到哪几项由格式说明定（formats/ 的 capabilities）；只有一种格式要的（proposals、text、words）由它的 connect 接上，这里不引。
// - comments：接模块里的批注（comments.mjs）；发给 agent 由模块经 coda.tell 发到外壳选定的会话。
// - agent：外壳选定的会话（默认是这一页的会话）。可用（available），不跟踪请求；wakesIdle 照实给：打开时问模块一次叫不叫得动会话，问到之前、问不出来都是 false。
//   有了它，编辑器的批注卡片才显示「发给助手」，工具栏才有「向助手提问」；Ask 的请求经模块的 /ask 留话给那个会话，它下一轮读到。
//   请求原文随投递记录存在模块里，外壳按投递编号重发（resendAsk）。
// - recipients（OA 契约之外，我们加的）：发给哪个会话，和外壳栏的下拉框是同一份（recipients.mjs，经 createCapabilities 的参数给进来）。
// - user：查看者是 owner。room 不给：编辑器里的多人协作已裁掉，不再要它。
// - history：接模块的版本（history.mjs）：默认只列这一页的会话的版本，编辑器的版本面板里切到全部；恢复经模块写进缓冲层。
// - proposals（OA 契约之外，我们加的）：助手留在批注上的可调方案（proposals.mjs）：列出、按取值算效果、采纳。
// - focus（OA 契约之外，我们加的）：人正看着哪、选着什么报给模块；助手在画面上指着的几处取来画（focus.mjs）。
// - faces（OA 契约之外，我们加的）：白板上的大链接卡看别的文件里面（faces.mjs）。只有白板有。
// - assets：本阶段不支持上传，不给（use() 回答 null）。OA 编辑器见到 null 就不显示上传入口，粘贴、拖入的图片直接存进元素。
// - downloads 不给：编辑器的整板导出只经 OA 外壳发起，已裁掉，编辑器不再要它。
// - artifact：编辑器不要，不给。
// - links（OA 契约之外，我们加的）：正文、批注里点了不留在本页的链接去哪开（links.mjs）：网页和 coda:// 交给桥，邮箱复制，文件在本页换过去或交给打开方式。
// - frames（OA 契约之外，我们加的）：网页放进客户端的隔离框里跑（frames.mjs）。白板的网页卡片用它；整页打开的网页另有 page.mjs，底下是同一份。
// - starts（OA 契约之外，我们加的）：起跑记录里只记账的那一半（frames.mjs 的 connectStarts），没有开框。文档画图之前用它记一笔。
// - localFiles（OA 契约之外，我们加的）：readImage(path) 经模块的 paste 服务按路径读工作目录里的图片，回答 File。
//   Finder 里复制的图片在剪贴板里只有路径，编辑器认出图片路径时用它（见 vendor/…/whiteboard-editor/src/services/clipboard.ts）。
import { rewrap } from '../errors.mjs';
import { createLink } from '../link.mjs';
import { createNumbers } from '../numbers.mjs';
import { call, orUnsure } from '../service.mjs';
import { ACT_LIMIT_MS, connectComments } from './comments.mjs';
import { connectDb } from './db.mjs';
import { connectFocus } from './focus.mjs';
import { connectFrames, connectStarts } from './frames.mjs';
import { connectHistory } from './history.mjs';
import { createLinks } from './links.mjs';

const OWNER = Object.freeze({ id: 'owner', name: '我', role: 'owner', kind: 'user' });
const AGENT_STATUS = Object.freeze({ available: true, busy: false, name: '助手', wakesIdle: false });

/**
 * 接上一个文件：批注、版本、缓冲层（一条事件流），加上格式自己的那几项。`connect(ctx)`、`versionText` 是格式说明的同名成员，没有就只接公共的。
 * `ctx.comments` 是接好的批注，格式要换一种交法时回答自己的 `comments`（文档的锚在文字上）。
 * `ctx.path`、`ctx.target()`：这份文件的路径、发给助手时发到哪个会话（参数页弹浮窗时带过去）。
 * `ctx.write(writes, again)`：经缓冲层写（db 能力的 write，保存状态、重发、对账都在它那里）；接好之后才能用。
 * `ctx.unsent(changes)`：没确认的改动交去留底（db 能力的 unsent）；`unsent` 参数是留底的那一格，不给就是这一页的。`limits`：写、读的时限（connectDb 的同名参数，测试给短的）。
 * `stayed`、`keepStay`：这份在这个画面里上次停在哪、现在停在哪，给 focus.mjs。
 * `opened`、`brought`、`alone`：开着的几份、是不是看见点（人点着）过来的、是不是一份文件一个标签的页，也给 focus.mjs。`shown`：这一页露着没有（shown.mjs）。`away(text)`：换走以后才知道没交成的，给 comments.mjs。
 * `ctx.view`：这个画面的编号，事件流带的也是它。格式的一项可以带 `recovery`（补交上次留下的改动时自己的 { probe, words }）。
 * 一项能力报给外壳的（写有了结果等），别的几项也听得到：可调面板要等文字写完才有依据。
 * 一次打开只接一条流。启动失败或上下文失效时一起断开，旧写入的回执也不再通知外壳。回答各项 { capability, … }，按能力名放。
 */
export async function connectFile({ id, path, session, target, recipients, signal, report, connect, versionText, unsent, stayed, keepStay, opened, brought, alone, shown, away, limits = {} }) {
  const link = createLink(); // 事件原样交给各项，各自问它要哪几条
  const comments = connectComments({ id, session, link, target, recipients, away, sight: () => focus.now() });
  const history = connectHistory({ id, session, link, show: versionText });
  // 这个画面的编号：事件流带着它，模块才知道画面还在不在。视图不是安全上下文，没有 crypto.randomUUID。
  const view = `v-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
  const focus = connectFocus({ id, view, session, link, recipients, stayed, keepStay, opened, brought, alone, shown });
  signal.addEventListener('abort', focus.close, { once: true });
  const tell = (event) => {
    if (!signal.aborted) link.take(event).forEach(report);
  };
  let own = {};
  const share = (from, event) => {
    for (const [name, part] of Object.entries(own)) if (name !== from) part.take?.(event);
    focus.take(event);
    tell(event);
  };
  let db;
  own = connect ? await connect({ id, path, session, target, signal, link, view, comments, history, write: (writes, again) => db.capability.write(writes, again), unsent: (changes) => db?.capability.unsent(changes), reportAs: (name) => (event) => share(name, event) }) : {};
  const closeOwn = () => {
    for (const part of Object.values(own)) part.close?.();
  };
  signal.addEventListener('abort', closeOwn, { once: true }); // 连到一半作废时也要停：它们有自己的重试
  if (signal.aborted) closeOwn();
  db = await connectDb({
    ...limits, id, session, signal, link, view, unsent,
    recovery: Object.assign({}, ...Object.values(own).map((part) => part.recovery)),
    report(event) {
      if (signal.aborted) return;
      comments.take(event);
      history.take(event);
      focus.take(event);
      for (const part of Object.values(own)) part.take?.(event);
      tell(event);
    },
  }).then((value) => (signal.throwIfAborted(), value)).catch((error) => {
    closeOwn();
    comments.close();
    history.close();
    throw error;
  });
  signal.addEventListener('abort', comments.close, { once: true });
  signal.addEventListener('abort', history.close, { once: true });
  return { comments, history, focus, db, ...own };
}

/** 提问没听到准话时说的。 */
const UNSURE_SENT = '没有回答，不确定送到没有。可以再点一次。';

// 向助手提问：`what` 是 { request } 或 { delivery }，和收件人一起认是不是同一次。
const askTo = ({ id, session, to, signal, limit = ACT_LIMIT_MS, numbers = createNumbers() }, what) =>
  numbers.send(JSON.stringify([to, what]), (operation) => call(`files/files/${id}/ask`, { session, to, ...what, operation }, { signal, limit }));

/** 重发一次 Ask：模块取投递编号 `delivery` 那一行存下的请求原文，发给 `to`。哪一页、什么时候点都发同一条。 */
export const resendAsk = ({ delivery, ...where }) => askTo(where, { delivery });

/**
 * `granted`（其余的键）：给编辑器的能力，connectFile 回答的各项的 capability，按能力名放；`id`、`session`：文件编号和这一页的会话；
 * `target()`：发给 agent 时发到的会话。发完的送达结果由模块的 deliveries 事件推给所有页面（外壳据此刷新），这里不另外通知。
 * `numbers`：送给助手的编号（connectComments 回答的那一份）；`limit`：一次提问最多等多久。
 * `opened`：{ path（开着的文件）, follow(path, fragment), arrival }，给 links.mjs。
 */
export function createCapabilities({ id, session, signal, target = () => session, opened = {}, numbers = createNumbers(), limit, ...granted }) {
  const ask = async (request) => {
    try {
      await askTo({ id, session, to: target(), signal, limit, numbers }, { request: { text: request.text, title: request.title, context: request.context } });
      return { status: 'queued' }; // 留的话，它下一轮才读到
    } catch (error) {
      return { status: 'failed', reason: orUnsure(error, UNSURE_SENT).message };
    }
  };
  let status = AGENT_STATUS;
  const listeners = new Set();
  call(`files/files/${id}/wakes?${new URLSearchParams({ session })}`, undefined, { signal, limit: ACT_LIMIT_MS }).then(({ wakes }) => {
    if (wakes !== true) return;
    status = Object.freeze({ ...AGENT_STATUS, wakesIdle: true });
    for (const listener of listeners) listener({ ...status });
  }, () => {});
  return {
    user: { me: async () => ({ ...OWNER }) },
    ...granted,
    // 视图的框自己跳走就回不来了，链接都经这里开。
    links: createLinks({ session, id, signal, ...opened }),
    frames: connectFrames({ id, signal }),
    starts: connectStarts({ signal }),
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
      status: async () => ({ ...status }),
      send: ask,
      onStatus(listener) {
        listeners.add(listener);
        return () => listeners.delete(listener);
      },
    },
  };
}
