// comments 能力：接插件模块里的批注（docs/module-api.md 第 10 节），形状照 OA 契约（CommentsCapability、CommentThread）。
// - 线程存在模块里（files 服务的 /files/<编号>/comments），这里只留最近一次列出的全部线程和它的版本号 rev。
// - 每个操作 POST 给模块，回答改后的线程（编辑器拿它立即更新）；sendToAgent 由模块经 coda.tell 发给外壳选定的会话（默认是这一页的会话），
//   发完（送没送到都算）告诉外壳，外壳据此刷新送达状态。
// - 别处（agent 工具、另一页）改了：模块在事件流里推 { type: 'comments', rev }（db.mjs 交给 take），rev 比手里的新就重新列出，
//   把全部线程交给 onChange。db 交来快照时（启动、续不上后经请求重取）也重新列出（断线时可能漏了）。列出的结果按 rev 只往前走。
// - 记住还没读到的版本（事件里的 rev），快照后、第一次列出前则是「不知道最新版本」：手里的已知过期。
//   过期时 list 也先重新列出；列出失败就过一会儿再试（0.25～5 秒逐次加长），直到取到这个版本或更新的为止。
import { ArtifactError } from '../errors.mjs';
import { call } from '../service.mjs';

// 模块的错误码 → 编辑器认识的码；其余当 unavailable。
const CODES = { invalid: 'invalid', not_found: 'not_found', conflict: 'conflict' };
// 列出失败后重试的等待（毫秒），连续失败时逐次加长。
const RETRY_MS = [250, 500, 1000, 2000, 5000];

/**
 * `id`：/open 回答的文件编号；`session`：这一页的会话（记作发的一方）；`target()`：发给 agent 时发到的会话（外壳里选的，默认就是 session）；
 * 发完的送达结果由模块的 deliveries 事件推给所有页面（外壳据此刷新），这里不另外通知。
 * 回答 { capability, take(event), label(thread), agents(), close() }：label 是最近一次列出的线程的标签（外壳的送达状态用），不知道为 null；
 * agents 是最近一次列出的线程里有 agent 状态的 [{ thread, status }]（送达状态在投递记录里找不到线程时的提示用）；
 * close 停掉排着的重试、之后不再重试。
 */
export function connectComments({ id, session, target = () => session }) {
  const base = `files/files/${id}/comments`;
  const listeners = new Set();
  let rev = -1;
  let threads = [];
  let loading = null;
  let again = false;
  let wanted = -1; // 事件里见过的最新版本
  let unsure = true; // 不知道最新版本（还没列出过，或 db 又取了一份快照），列出成功才清
  let failures = 0;
  let retry = null;
  const controller = new AbortController();
  const { signal } = controller;
  const stale = () => unsure || rev < wanted;

  const apply = (answer) => {
    if (answer.rev <= rev) return;
    rev = answer.rev;
    threads = answer.threads;
    for (const listener of listeners) listener(structuredClone(threads));
  };
  // 重新列出；正在列时又有改动，列完再列一次（在途的那次可能早于改动）。失败了、手里的仍过期，就排一次重试。
  const refresh = () => {
    if (loading) {
      again = true;
      return loading;
    }
    clearTimeout(retry);
    loading = (async () => {
      try {
        do {
          again = false;
          const answer = await call(base, undefined, { signal });
          signal.throwIfAborted();
          unsure = false;
          apply(answer);
        } while (again);
        failures = 0;
      } catch (error) {
        if (!signal.aborted) retry = setTimeout(() => stale() && refresh().catch(() => {}), RETRY_MS[Math.min(failures, RETRY_MS.length - 1)]);
        failures += 1;
        throw error;
      } finally {
        loading = null;
      }
    })();
    return loading;
  };
  const failed = (error) => Promise.reject(new ArtifactError(CODES[error.code] ?? 'unavailable', error.message, error.paths));
  const act = (action, body) => call(`${base}/${action}`, { ...body, session }, { signal }).then(({ thread }) => thread, failed);

  const capability = {
    async list() {
      if (stale()) await refresh().catch(failed);
      return structuredClone(threads);
    },
    create: (input) => act('create', input),
    reply: (thread, text, options = {}) => act('reply', { thread, text, to: options.to }),
    edit: (thread, message, text, options = {}) => act('edit', { thread, message, text, to: options.to }),
    react: (thread, message, emoji, on) => act('react', { thread, message, emoji, on }),
    setResolved: (thread, resolved) => act('resolve', { thread, resolved }),
    move: (thread, anchor, location, options = {}) => act('move', { thread, anchor, location, from: options.from }),
    remove: async (thread, message) => {
      await act('remove', { thread, message });
    },
    sendToAgent: (thread) => act('send', { thread, to: target() }),
    onChange(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
  /** db.mjs 交来的事件流事件。 */
  const take = (event) => {
    if (signal.aborted) return;
    if (event.type === 'comments') wanted = Math.max(wanted, event.rev);
    else if (event.type === 'snapshot') unsure = true;
    else return;
    if (stale()) refresh().catch(() => {});
  };
  const close = () => {
    controller.abort();
    listeners.clear();
    clearTimeout(retry);
  };
  const label = (thread) => threads.find((one) => one.id === thread)?.label || null;
  const agents = () => threads.filter((one) => one.agent?.status).map((one) => ({ thread: one.id, status: one.agent.status }));
  return { capability, take, label, agents, close };
}
