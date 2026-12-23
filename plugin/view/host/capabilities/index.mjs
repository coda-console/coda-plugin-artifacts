// 编辑器要的全部能力（OA 能力契约 1.8.0，runtime/src/capabilities.ts）。createCapabilities 回答「能力名 → 命名空间」，交给 runtime.mjs 的 installRuntime。
// - db：接插件模块的缓冲层（db.mjs）。
// - comments：接模块里的批注（comments.mjs）；发给 agent 由模块经 coda.tell 发到外壳选定的会话。
// - agent：外壳选定的会话（默认是这一页的会话）。可用（available），不唤醒（wakesIdle 为 false：coda.tell 是知会，会话下一轮才读到），不跟踪请求。
//   有了它，编辑器的批注卡片才显示「发给助手」，工具栏才有「向助手提问」；Ask 的请求经模块的 /ask 用 coda.tell 发到那个会话。
//   请求原文随投递记录存在模块里，外壳按投递编号重发（resendAsk）。
// - user：查看者是 owner。room 不给：编辑器里的多人协作已裁掉，不再要它。
// - history：接模块的版本（history.mjs）：默认只列这一页的会话的版本，编辑器的版本面板里切到全部；恢复经模块写进缓冲层。
// - proposals（OA 契约之外，我们加的）：助手留在批注上的可调方案（proposals.mjs）：列出、按取值算效果、采纳。
// - assets：本阶段不支持上传，不给（use() 回答 null）。OA 编辑器见到 null 就不显示上传入口，粘贴、拖入的图片直接存进元素。
// - downloads 不给：编辑器的整板导出只经 OA 外壳发起，已裁掉，编辑器不再要它。
// - artifact：编辑器不要，不给。
// - localFiles（OA 契约之外，我们加的）：readImage(path) 经模块的 paste 服务按路径读工作目录里的图片，回答 File。
//   Finder 里复制的图片在剪贴板里只有路径，编辑器认出图片路径时用它（见 vendor/…/whiteboard-editor/src/services/clipboard.ts）。
import { ArtifactError } from '../errors.mjs';
import { call } from '../service.mjs';
import { connectComments } from './comments.mjs';
import { connectDb } from './db.mjs';
import { connectHistory } from './history.mjs';
import { connectProposals } from './proposals.mjs';

const OWNER = Object.freeze({ id: 'owner', name: '我', role: 'owner', kind: 'user' });
const AGENT_STATUS = Object.freeze({ available: true, busy: false, name: '助手', wakesIdle: false });
const noop = () => () => {};

// 一次打开只接一条流。启动失败或上下文失效时一起断开，旧写入的回执也不再通知外壳。
export async function connectBoard({ id, session, target, signal, report }) {
  const comments = connectComments({ id, session, target });
  const history = connectHistory({ id, session });
  const proposals = connectProposals({ id, session });
  signal.addEventListener('abort', proposals.close, { once: true }); // 连到一半作废时也要停：它有自己的重试
  const db = await connectDb({
    id, session, signal,
    report(event) {
      if (signal.aborted) return;
      comments.take(event);
      history.take(event);
      proposals.take(event);
      report(event);
    },
  }).catch((error) => {
    proposals.close();
    throw error;
  });
  signal.throwIfAborted();
  signal.addEventListener('abort', comments.close, { once: true });
  signal.addEventListener('abort', history.close, { once: true });
  return { comments, history, proposals, db };
}

/** 重发一次 Ask：模块取投递编号 `delivery` 那一行存下的请求原文，发给 `to`。哪一页、什么时候点都发同一条。 */
export const resendAsk = ({ id, session, to, delivery, signal }) => call(`files/files/${id}/ask`, { session, to, delivery }, { signal });

/**
 * `db`、`comments`、`history`、`proposals`：db.mjs、comments.mjs、history.mjs、proposals.mjs 回答的 capability；`id`、`session`：文件编号和这一页的会话；
 * `target()`：发给 agent 时发到的会话。发完的送达结果由模块的 deliveries 事件推给所有页面（外壳据此刷新），这里不另外通知。
 */
export function createCapabilities({ db, comments, history, proposals, id, session, signal, target = () => session }) {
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
    db,
    comments,
    history,
    proposals,
    localFiles: {
      async readImage(path) {
        const { name, type, data } = await call('paste/image', { session, path }, { signal }).catch((error) => Promise.reject(new ArtifactError(error.code === 'outside_workspace' ? 'not_found' : 'unavailable', error.message)));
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
