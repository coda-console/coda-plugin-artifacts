// comments 能力：接插件模块里的批注（docs/module-api.md 第 10 节），形状照 OA 契约（CommentsCapability、CommentThread）。
// - 线程存在模块里（files 服务的 /files/<编号>/comments），这里只留最近一次列出的全部线程和它的版本号 rev。
// - 每个操作 POST 给模块，回答改后的线程（编辑器拿它立即更新）；sendToAgent 由模块经 coda.tell 发给外壳选定的会话（默认是这一页的会话），
//   发完（送没送到都算）告诉外壳，外壳据此刷新送达状态。
// - describeView（OA 契约之外，我们加的）：编辑器登记一个「现在正看着哪里」的函数；每次交给 agent（单条、全部、重发）时现取一次随请求带去，
//   模块写进那一封信，不存。没登记、取不出就不带。
// - 别处（agent 工具、另一页）改了：模块在事件流里推 { type: 'comments', rev }（db.mjs 交给 take），rev 比手里的新就重新列出，
//   把全部线程交给 onChange。db 交来快照时（启动、续不上后经请求重取）也重新列出（断线时可能漏了）。列出的结果按 rev 只往前走，模块重启过（快照的 epoch 变了）就重新算起。
// - 记住还没读到的版本（事件里的 rev），快照后、第一次列出前则是「不知道最新版本」：手里的已知过期。
//   过期时 list 也先重新列出；列出失败就过一会儿再试（0.25～5 秒逐次加长），直到取到这个版本或更新的为止。
// - handout（OA 契约之外，我们加的可选成员）：「全部发给助手」。每个线程在流程的哪一站取自 GET /queue（草稿、待交、已交出、处理中、已关闭），
//   事件流里来了 queue、comments、快照就重新取；可交的是开着、最后一句是人说的、还在草稿或待交的线程（已交出、助手正在处理的不重复交；
//   助手处理完一轮之后人又说了话的，是草稿，可以交）。send 先取最新的再放进待交、一次交出，交给外壳选定的会话；回答实际交出的条目，失败抛人能看懂的话。
// - itemOutcomes（同样是我们加的）：交出去的那几个条目结束了没有（GET /outcomes：只读账，版本记录读不了也能答；不看线程的状态），请求列表里那一行据此收尾。
// - onRestorePointsChange（同样是我们加的）：事件流里来了白板的改动（助手可能刚写过某个线程）就通知一次（停手 RESTORE_NOTIFY_MS 后，一阵改动只通知一次），
//   卡片开着时据此重读 restorePoints，不靠定时器。
// - delivery（同样是我们加的）：每条线程最近一次交出的结果，一句人话（送到了、没送到和原因、助手处理中）。取自 GET /deliveries 和上面的站点；
//   事件流里来了 deliveries、快照就重新取。批注卡片上那行小字用它。
// - restorePoints（同样是我们加的）：GET /items 里每个线程最近一轮的 before（助手第一次写入之前的版本号），没有、为 null、取不到（含 log_failed）都不算。
import { sessionName } from '../delivery-state.mjs';
import { ArtifactError, rewrap } from '../errors.mjs';
import { createNumbers } from '../numbers.mjs';
import { call, orUnsure } from '../service.mjs';

/** 一次操作最多等模块这么久。 */
export const ACT_LIMIT_MS = 10_000;
/** 送给助手没听到准话时说的。 */
export const UNSURE_SENT = '没有回答，不确定送到没有。可以再点一次。';

// 模块的错误码 → 编辑器认识的码；其余当 unavailable。
const CODES = { invalid: 'invalid', not_found: 'not_found', conflict: 'conflict' };
// 列出失败后重试的等待（毫秒），连续失败时逐次加长。
const RETRY_MS = [250, 500, 1000, 2000, 5000];
// 交给助手时，线程在流程的这几站才算还没交出去。
const NOT_HANDED = new Set(['draft', 'queued']);
// 白板改动之后过多久通知「回到这条之前」的数据可能变了（一阵连着的改动只通知一次）。
const RESTORE_NOTIFY_MS = 300;

/**
 * 一条线程的送达结果，给批注卡片上那行小字。`entry`：deliveries.jsonl 里它最近的一行（没有交出过是 undefined）；`station`：它在流程的哪一站；
 * `session`：这一页的会话；`label(id)`：别的会话叫什么。没什么可说的回答 null。
 */
export function deliveryNote(entry, station, { session, label }) {
  if (station === 'processing') return { ok: true, text: '处理中…' };
  if (!entry) return null;
  const elsewhere = entry.to === session ? '' : `「${label(entry.to)}」`;
  if (entry.result === 'told') return { ok: true, text: `已送到${elsewhere}，你在${elsewhere ? '那边' : '聊天里'}说一句话，助手就会读到` };
  const reason = entry.result === 'not_told' ? '会话已归档' : entry.message || '原因不明';
  return { ok: false, text: `没送到${elsewhere}：${reason}` };
}

/** 交出失败时人看的话（模块的原话里有「队列、信、条目」这类内部用词，不直接给人看）。 */
export function handoutFailure(error) {
  switch (error?.code) {
    case 'too_large':
      return '一次放不下这么多批注。先点开其中几条，用各自的「发给助手」分批交。';
    case 'conflict':
      return '有的批注刚标成已处理了，请再点一次。';
    case 'unavailable': {
      const why = /^没送到会话：(.+)$/.exec(error.message ?? '')?.[1];
      return `没送到会话${why ? `（${why}）` : ''}，可以再点一次。`;
    }
    default:
      return '没能交给助手，请稍后再点一次。';
  }
}

/**
 * `id`：/open 回答的文件编号；`session`：这一页的会话（记作发的一方）；`target()`：发给 agent 时发到的会话（外壳里选的，默认就是 session）；
 * 发完的送达结果由模块的 deliveries 事件推给所有页面（外壳据此刷新），这里不另外通知。
 * `limit`：一次操作最多等多久。
 * 回答 { capability, numbers, take(event), label(thread), agents(), close() }：numbers 是送给助手的编号，向助手提问也用它（index.mjs）；label 是最近一次列出的线程的标签（外壳的送达状态用），不知道为 null；
 * agents 是最近一次列出的线程里有 agent 状态的 [{ thread, status }]（送达状态在投递记录里找不到线程时的提示用）；
 * close 停掉排着的重试、之后不再重试。
 */
export function connectComments({ id, session, target = () => session, recipients, limit = ACT_LIMIT_MS }) {
  const base = `files/files/${id}/comments`;
  const numbers = createNumbers();
  const listeners = new Set();
  let rev = -1;
  let threads = [];
  let loading = null;
  let again = false;
  let wanted = -1; // 事件里见过的最新版本
  let epoch; // 上一份快照的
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
    stationsChanged();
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
          const from = epoch;
          const answer = await call(base, undefined, { signal });
          signal.throwIfAborted();
          if (from !== epoch) continue; // 问出去以后模块重启过，这份是重启前的：不算（那份快照已经叫它再问一次）
          // 问出去以后又来过快照、新版本的：这份可能是早先的，补问的那次答了才算知道。
          if (!again) unsure = false;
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
  const failed = (error) => Promise.reject(rewrap(CODES[error.code] ?? 'unavailable', error));

  // 每个线程在流程的哪一站（GET /queue 的 threads[].state）；还没取到、上次没取成都是 null（这时没有可交的）。
  const queueBase = `files/files/${id}/queue`;
  const handoutListeners = new Set();
  const restoreListeners = new Set();
  let restoreTimer = null;
  const restoreMaybeChanged = () => {
    clearTimeout(restoreTimer);
    restoreTimer = setTimeout(() => {
      restoreTimer = null;
      for (const listener of restoreListeners) listener();
    }, RESTORE_NOTIFY_MS);
  };
  let stations = null;
  let stationsLoading = null;
  let stationsAgain = false;
  let stationsFailures = 0;
  let stationsRetry = null;
  const stationsChanged = () => {
    for (const listener of handoutListeners) listener();
  };
  const refreshStations = () => {
    if (stationsLoading) {
      stationsAgain = true;
      return stationsLoading;
    }
    clearTimeout(stationsRetry);
    stationsLoading = (async () => {
      try {
        do {
          stationsAgain = false;
          const answer = await call(queueBase, undefined, { signal });
          signal.throwIfAborted();
          stations = new Map(Object.entries(answer.threads ?? {}).map(([thread, one]) => [thread, one.state]));
          stationsChanged();
          noteDeliveries();
        } while (stationsAgain);
        stationsFailures = 0;
      } catch (error) {
        // 这次没取成：留着上次取到的（点击时会重新取，取不到就不交），并过一会儿自己再取，直到取到为止，不靠别的事件来唤醒。
        if (!signal.aborted) {
          clearTimeout(stationsRetry);
          stationsRetry = setTimeout(() => refreshStations().catch(() => {}), RETRY_MS[Math.min(stationsFailures, RETRY_MS.length - 1)]);
        }
        stationsFailures += 1;
        throw error;
      } finally {
        stationsLoading = null;
      }
    })();
    return stationsLoading;
  };
  // 每条线程的送达结果（delivery 能力）：最近一次投递的那一行，加上它在哪一站。
  let entries = {};
  let notes = {};
  let told = '{}';
  const deliveryListeners = new Set();
  const nameOf = (to) => recipients?.get().options.find((one) => one.id === to)?.label ?? sessionName(to);
  const noteDeliveries = () => {
    const next = {};
    for (const thread of new Set([...Object.keys(entries), ...(stations?.keys() ?? [])])) {
      const note = deliveryNote(entries[thread], stations?.get(thread), { session, label: nameOf });
      if (note) next[thread] = note;
    }
    const now = JSON.stringify(next);
    if (now === told) return;
    told = now;
    notes = next;
    for (const listener of deliveryListeners) listener();
  };
  let deliveriesLoading = null;
  let deliveriesAgain = false;
  let deliveriesFailures = 0;
  let deliveriesRetry = null;
  const refreshDeliveries = () => {
    if (deliveriesLoading) {
      deliveriesAgain = true;
      return deliveriesLoading;
    }
    clearTimeout(deliveriesRetry);
    deliveriesLoading = (async () => {
      try {
        do {
          deliveriesAgain = false;
          const answer = await call(`files/files/${id}/deliveries`, undefined, { signal });
          signal.throwIfAborted();
          entries = answer.threads ?? {};
          numbers.heard(answer);
          noteDeliveries();
        } while (deliveriesAgain);
        deliveriesFailures = 0;
      } catch {
        if (!signal.aborted) deliveriesRetry = setTimeout(refreshDeliveries, RETRY_MS[Math.min(deliveriesFailures, RETRY_MS.length - 1)]);
        deliveriesFailures += 1;
      } finally {
        deliveriesLoading = null;
      }
    })();
    return deliveriesLoading;
  };
  const ready = () => (stations === null ? [] : threads
    .filter((thread) => thread.status === 'open' && thread.messages.at(-1)?.author?.kind === 'person' && NOT_HANDED.has(stations.get(thread.id)))
    .map((thread) => thread.id));
  let look = null;
  // 取不出来不能挡住发送。
  const sight = () => {
    try {
      return look?.() ?? undefined;
    } catch (error) {
      console.warn(`取不到正在看哪里，这次不带：${error.message}`);
      return undefined;
    }
  };
  const act = (action, body, options = { signal }) => call(`${base}/${action}`, { ...body, session }, options).then(({ thread }) => thread, failed);
  // 等一会儿再试；页面关掉就不等了。
  const pause = (ms) => new Promise((done) => {
    const stop = () => {
      clearTimeout(timer);
      signal.removeEventListener('abort', stop);
      done();
    };
    const timer = setTimeout(stop, ms);
    signal.addEventListener('abort', stop);
  });

  // 编号：写下那一句就发的用那一句的，单独点的由 numbers 给。
  const sendTo = (to, view) => (thread, options) => numbers.send(
    JSON.stringify([thread, to]),
    (operation) => call(`${base}/send`, { thread, to, view, messageId: options?.messageId, operation, session }, { limit }),
    options?.operation,
  ).then((answer) => answer.thread, (error) => failed(orUnsure(error, UNSURE_SENT)));
  const capability = {
    async list() {
      if (stale()) await refresh().catch(failed);
      return structuredClone(threads);
    },
    // 写批注、回复带的 operation 是编辑器给这份草稿的编号：回答丢了再点一次，模块认得出是同一句，不多写一条。
    // 人已经交出去了：换了文件也做完（文档的要等正文收尾，这时才发得出来）。回复、改完就发的，后面还跟着一次发送，中途断掉就没送到。
    create: (input) => act('create', input, {}),
    reply: (thread, text, options = {}) => act('reply', { thread, text, to: options.to, look: options.look, operation: options.operation }, {}),
    edit: (thread, message, text, options = {}) => act('edit', { thread, message, text, to: options.to }, {}),
    react: (thread, message, emoji, on) => act('react', { thread, message, emoji, on }),
    setResolved: (thread, resolved) => act('resolve', { thread, resolved }, {}),
    move: (thread, anchor, location, options = {}) => act('move', { thread, anchor, location, from: options.from, was: options.was }),
    remove: async (thread, message) => {
      await act('remove', { thread, message });
    },
    // 按了发送才走到这里：同样换了文件也做完（批注常常是刚建好、紧接着发）。
    sendToAgent: (thread, options) => sendTo(options?.to ?? target(), sight())(thread, options),
    prepareSend() {
      const to = target();
      return { to, send: sendTo(to, sight()) };
    },
    describeView(provide) {
      look = provide;
      return () => {
        if (look === provide) look = null;
      };
    },
    onChange(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    handout: {
      ready,
      onChange(listener) {
        handoutListeners.add(listener);
        return () => handoutListeners.delete(listener);
      },
      async send() {
        const to = target();
        const view = sight();
        try {
          await Promise.all([refresh(), refreshStations()]);
        } catch (error) {
          return Promise.reject(new ArtifactError('unavailable', handoutFailure(error)));
        }
        const picked = ready();
        if (picked.length === 0) return { threads: structuredClone(threads), sent: 0, handed: [] };
        let answer;
        try {
          // 放进去和交出是两步：换了文件也做完，不停在一半。
          await call(`${queueBase}/add`, { threads: picked, session });
          answer = await call(`${queueBase}/handout`, { threads: picked, session, to, view });
        } catch (error) {
          refreshStations().catch(() => {});
          return Promise.reject(new ArtifactError(CODES[error.code] ?? 'unavailable', handoutFailure(error)));
        }
        // 交出后线程的状态由模块推来的 comments、queue 事件带来；这里先取一遍，让返回的就是交出之后的样子。
        await Promise.all([refresh(), refreshStations()]).catch(() => {});
        // 实际交出的是模块记上的条目（<线程编号>#<轮次>）：点击到交出之间线程可能变了；信已送出但没能记上的（被删、被撤回）不在里面。
        const handed = answer.items.map((item) => ({ thread: item.slice(0, item.lastIndexOf('#')), item }));
        return { threads: structuredClone(threads), sent: handed.length, handed };
      },
    },
    delivery: {
      get: () => notes,
      onChange(listener) {
        deliveryListeners.add(listener);
        return () => deliveryListeners.delete(listener);
      },
    },
    onRestorePointsChange(listener) {
      restoreListeners.add(listener);
      return () => restoreListeners.delete(listener);
    },
    // 这几个条目（handout.send 的 handed）里，助手还欠着几个（open）、报了「没做成」的几个（failed）。只看条目自己的状态：线程上只有最近一次的 replied，
    // 早先一轮迟到的回报、之后再交出的一轮都会改它。线程被删（条目跟着没了）、被人关闭、被撤回的不再等。
    // 读不了就过一会儿再读，直到读到为止：不知道的时候不说处理完了。页面关掉后回答 null。
    async itemOutcomes(ids) {
      for (let tries = 0; !signal.aborted; tries += 1) {
        // 先看线程、后读条目：助手关闭线程时，它的条目在同一步里已经结束，不会当成人关闭的。
        const closed = new Set(threads.filter((one) => one.status !== 'open').map((one) => one.id));
        try {
          const { items } = await call(`files/files/${id}/outcomes`, undefined, { signal });
          const mine = items.filter((one) => ids.includes(one.item));
          return {
            open: mine.filter((one) => one.end === null && !closed.has(one.thread)).length,
            failed: mine.filter((one) => one.end === 'failed').length,
          };
        } catch {
          if (!signal.aborted) await pause(RETRY_MS[Math.min(tries, RETRY_MS.length - 1)]);
        }
      }
      return null;
    },
    async restorePoints() {
      try {
        const { items } = await call(`files/files/${id}/items`, undefined, { signal });
        const latest = new Map();
        for (const item of items ?? []) if (!latest.has(item.thread) || item.round > latest.get(item.thread).round) latest.set(item.thread, item);
        return Object.fromEntries([...latest].filter(([, item]) => Number.isInteger(item.before)).map(([thread, item]) => [thread, item.before]));
      } catch {
        return {};
      }
    },
  };
  /** db.mjs 交来的事件流事件。 */
  const take = (event) => {
    if (signal.aborted) return;
    // 白板有改动，或重连后经快照补回了（断线期间助手写的改动不会再当 change 推来）：「回到这条之前」的数据可能变了。
    if (event.type === 'change' || event.type === 'snapshot') restoreMaybeChanged();
    if (event.type === 'deliveries' || event.type === 'snapshot') refreshDeliveries();
    if (event.type === 'comments') wanted = Math.max(wanted, event.rev);
    else if (event.type === 'snapshot') {
      unsure = true;
      // 模块重启过，推过却没写进盘的没了，rev 会比手里的小：以它现在回答的为准。没重启过的只往前走，路上那份旧的不盖掉刚写下的。
      if (event.epoch !== epoch) rev = wanted = -1;
      epoch = event.epoch;
    } else if (event.type !== 'queue') return;
    refreshStations().catch(() => {});
    if (stale()) refresh().catch(() => {});
  };
  const close = () => {
    controller.abort();
    listeners.clear();
    restoreListeners.clear();
    deliveryListeners.clear();
    clearTimeout(retry);
    clearTimeout(deliveriesRetry);
    clearTimeout(stationsRetry);
    clearTimeout(restoreTimer);
  };
  const label = (thread) => threads.find((one) => one.id === thread)?.label || null;
  const agents = () => threads.filter((one) => one.agent?.status).map((one) => ({ thread: one.id, status: one.agent.status }));
  return { capability, numbers, take, label, agents, close };
}
