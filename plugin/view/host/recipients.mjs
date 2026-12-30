// recipients 能力（OA 契约之外，我们加的）：批注和提问发给哪个会话。外壳栏的「发给」下拉框和编辑器里的选择用的是同一份。
// - 清单是检出目录和这份文件一样的会话（boards 服务的 /sessions）；默认是这一页的会话。选中的一直生效，只记在这一页（两台设备各记各的）。
// - 重新取了清单：选中的还在就保持，不在了回到本会话（会话真的不在了）。
// - 没取到（请求失败、模块回答 listed: false、过了上限）：取到过就留着上一次的清单和选中的；一次都没取到过只列本会话。
// - 清单和选中的变了才通知（onChange），拿到通知再读 get()。
import { deadline } from './startup.mjs';

const UNNAMED = '当前会话';
const only = (session) => [{ id: session, title: UNNAMED, current: true }];
const labelOf = (one) => {
  if (!one.current) return one.title;
  return one.title === UNNAMED ? '本会话' : `本会话 · ${one.title}`;
};
/** 选项上写的字 → 会话本来的名字：左上那一行照 sessions() 的 title 写，别处要和它写得一样。 */
export const titleOf = (label) => (label === '本会话' ? UNNAMED : label.replace(/^本会话 · /, ''));

/**
 * `session`：这一页的会话；`limit`：取一次清单最多等多久（毫秒）；`failed(reason, kept)`：这次没刷新（kept：还留着之前的清单）；
 * `settled()`：每取完一次（不论成败）调一次。`signal` 作废之后到的回答丢掉。回答 { capability, source(load), sessions() }：
 * source 换上取清单的函数（`load()` 回答 { sessions, listed, reason }）并立刻取一次；sessions() 是现在的清单（原样）。
 */
export function createRecipients({ session, signal, limit, failed = () => {}, settled = () => {} }) {
  let sessions = only(session);
  let chosen = session;
  let listed = null; // 现在的清单是不是真列出来的；还没取过是 null
  let reason;
  let everListed = false;
  let load = null;
  let loading = null;
  const listeners = new Set();
  const get = () => ({
    options: sessions.map((one) => ({ id: one.id, label: labelOf(one), current: Boolean(one.current) })),
    chosen,
    listed,
    ...(reason === undefined ? {} : { reason }),
  });
  let told = JSON.stringify(get());
  const tell = () => {
    const now = JSON.stringify(get());
    if (now === told) return;
    told = now;
    for (const listener of [...listeners]) listener();
  };
  const apply = (answer) => {
    sessions = answer.sessions;
    listed = answer.listed;
    reason = answer.listed ? undefined : answer.reason;
    if (!sessions.some((one) => one.id === chosen)) chosen = session;
  };
  function refresh() {
    if (!load) return Promise.resolve();
    // 正在取时再要取，就等这一次。过了上限就放掉这一次。
    loading ??= (async () => {
      try {
        const answer = await deadline(load(), limit);
        if (signal?.aborted) return;
        if (!answer.listed) throw new Error(answer.reason);
        apply(answer);
        everListed = true;
        tell();
      } catch (error) {
        if (signal?.aborted) return;
        const why = error?.message ?? String(error);
        if (!everListed) {
          apply({ sessions: only(session), listed: false, reason: why });
          tell();
        }
        failed(why, everListed);
      } finally {
        loading = null;
        if (!signal?.aborted) settled();
      }
    })();
    return loading;
  }
  const capability = Object.freeze({
    /** { options: [{ id, label, current }], chosen, listed, reason? }。 */
    get,
    /** 换成发给 `id`；清单里没有的不换，回答 false。 */
    choose(id) {
      if (!sessions.some((one) => one.id === id)) return false;
      chosen = id;
      tell();
      return true;
    },
    /** 重新取清单（点开选择前调）。 */
    refresh,
    onChange(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  });
  return {
    capability,
    source(next) {
      load = next;
      return refresh();
    },
    sessions: () => sessions,
  };
}
