// comments 能力：接插件模块里的批注（docs/module-api.md 第 10 节），形状照 OA 契约（CommentsCapability、CommentThread）。
// - 线程存在模块里（files 服务的 /files/<编号>/comments），这里只留最近一次列出的全部线程。
// - 每个操作 POST 给模块，回答改后的线程（编辑器拿它立即更新）；sendToAgent 由模块叫外壳选定的会话来做（默认是这一页的会话），
//   发完（送没送到都算）告诉外壳，外壳据此刷新送达状态。
// - 每次交给 agent（单条、全部、重发）时，向 focus 能力现取一次「正看着哪里」随请求带去，模块写进那一封信，不存。编辑器没登记、取不出就不带。
// - 批注、每条在哪一站、送达结果是三份清单，各是一条「跟上」（keep-up.mjs）：事件流里来了 comments、queue、deliveries 就重取，
//   又取了快照、重新连上也重取。list 等到跟上才回答，不交已知过期的；和上次一样的不再交给 onChange。
// - 每个操作最多等 ACT_LIMIT_MS，交给助手的等 HAND_LIMIT_MS（模块只叫一次，自己最多等 25 秒）。没听到准话的说「不确定」，同时把清单重取一遍，做没做成看清单。不自动再交：晚到的旧一次会盖掉人后点的。
// - handout（OA 契约之外，我们加的可选成员）：「全部发给助手」。每个线程在流程的哪一站取自 GET /queue（草稿、待交、已交出、处理中、已关闭）；可交的是开着、最后一句是人说的、还在草稿或待交的线程（已交出、助手正在处理的不重复交；
//   助手处理完一轮之后人又说了话的，是草稿，可以交）。send 先取最新的再放进待交、一次交出，交给外壳选定的会话；回答实际交出的条目，失败抛人能看懂的话。
// - itemOutcomes（同样是我们加的）：交出去的那几个条目结束了没有（GET /outcomes：只读账，版本记录读不了也能答；不看线程的状态），请求列表里那一行据此收尾。
// - onRestorePointsChange（同样是我们加的）：事件流里来了白板的改动（助手可能刚写过某个线程）就通知一次（停手 RESTORE_NOTIFY_MS 后，一阵改动只通知一次），
//   卡片开着时据此重读 restorePoints，不靠定时器。
// - delivery（同样是我们加的）：每条线程最近一次交出的结果，一句人话（交给它了、还没开始、在做、没听到回音、没送到和原因）。取自 GET /deliveries 和上面的站点。
//   批注卡片上那行小字用它。
// - placedAt（同样是我们加的）：手里这份清单里，指着几个字的位置照的是文件第几版。
// - rounds（同样是我们加的）：每条线程最近一轮的账（GET /items），有人要看才取；withdraw 收回一条它还没动手的。
// - restorePoints（同样是我们加的）：GET /items 里每个线程最近一轮的 before（助手第一次写入之前的版本号），没有、为 null、取不到（含 log_failed）都不算。
import { NO_WORD, archived, handedTo, leftFor, notStarted, sessionName } from '../delivery-state.mjs';
import { ArtifactError, rewrap } from '../errors.mjs';
import { keepUp } from '../keep-up.mjs';
import { createLink } from '../link.mjs';
import { createNumbers } from '../numbers.mjs';
import { titleOf } from '../recipients.mjs';
import { call, orUnsure, unheard } from '../service.mjs';

/** 一次操作最多等模块这么久。 */
export const ACT_LIMIT_MS = 10_000;
/** 交给助手最多等多久：比模块自己等的 25 秒长一点，先听它的准话。 */
export const HAND_LIMIT_MS = 30_000;
const UNSURE_WRITTEN = '没有回答，不确定记下没有。再点一次不会多出一条。';
const UNWRITTEN = '有句话没记上';
const UNSURE_DONE = '没有回答，不确定做成没有。以更新后的样子为准。';
const NOT_WITHDRAWN = { already_started: '它已经动手了，收不回来。', not_found: '这一条已经不在了。', log_failed: '看不出它动手没有，这次没有收回。可以再点一次。' };

// 模块的错误码 → 编辑器认识的码；其余当 unavailable。
const CODES = { invalid: 'invalid', not_found: 'not_found', conflict: 'conflict' };
// 交给助手时，线程在流程的这几站才算还没交出去。
const NOT_HANDED = new Set(['draft', 'queued']);
// 白板改动之后过多久通知「回到这条之前」的数据可能变了（一阵连着的改动只通知一次）。
const RESTORE_NOTIFY_MS = 300;

/**
 * 一条线程的送达结果，给批注卡片上那行小字。`entry`：deliveries.jsonl 里它最近的一行（没有交出过是 undefined）；`station`：它在流程的哪一站，助手读过了是 'read'；
 * `session`：这一页的会话；`label(id)`：别的会话叫什么；`mark`：线程带的（回给说那句话的会话的那种，见 CommentThread.mark）。没什么可说的回答 null。
 * 正在交（'handing'）的先说正在交。交到了、那个会话还没开始的带 `asleep`，说哪个会话、要怎么办。没交成、又真有没交出去的话（`owed`）时先说这个：前面交过的在做着，补的那句可没到。那句删了的，照前面交过的那次说。
 */
export function deliveryNote(entry, station, { session, label, mark }) {
  if (station === 'handing') return { ok: true, handing: true, text: '正在交给它…' };
  const missed = Boolean(entry) && entry.result !== 'told';
  if (!(missed && entry.owed)) {
    if (station === 'processing' || station === 'read') return { ok: true, text: '在做' };
    if (!entry || (missed && entry.owed === false && station === 'delivered')) return null;
  }
  if (entry.asleep) return { ok: true, asleep: true, text: notStarted(`「${titleOf(label(entry.to))}」`) };
  const elsewhere = entry.to === session ? '' : `「${label(entry.to)}」`;
  const started = entry.how === 'start';
  // 回给某个会话的那种：说清是给了谁。
  if (mark && entry.result === 'told') {
    const whom = mark.choices ? '提问的会话' : '说这句话的会话';
    const to = entry.instead ? `${whom}收不到了，交给了${elsewhere || '这里的会话'}` : entry.to === mark.session ? `已交给${whom}${elsewhere}` : `交给了${elsewhere || '这里的会话'}`;
    return { ok: true, text: started ? to : `${to}，${leftFor()}` };
  }
  if (entry.result === 'told') return { ok: true, text: started ? handedTo(elsewhere) : leftFor(elsewhere) };
  if (entry.result === 'unknown') return { ok: false, text: NO_WORD };
  if (entry.result === 'not_told') return { ok: false, text: archived(elsewhere) };
  return { ok: false, text: `没送到${elsewhere}：${entry.message || '原因不明'}` };
}

/** 模块说的「没送到会话：…」里给人看的那个原因。 */
const notSentReason = (message) => /^没送到会话：(.+)$/.exec(message ?? '')?.[1];
const ARCHIVED = '会话已归档';
/** 没送到的那一句：归档的换一个会话才交得成，别的写出原因。 */
const notSent = (why) => (why === ARCHIVED ? `${archived()}。` : `没送到会话${why ? `（${why}）` : ''}，可以再点一次。`);

/** 交给助手没听到准话：模块叫了没有回音（它带的记号），或模块自己一直没回答。照记号认，不比那句话。 */
const noWord = (error) => error.noEcho === true || (unheard(error) && !error.said);
/** 上面那种给人看的话（标题是「没听到回音」）：同样几条再点还是那一封，单挑一条、换会话就是另一封。`count`：这一次交了几条。 */
const maybe = (count) => `它可能已经收到了。${count > 1 ? '几条一起再交一次不会多出一条，单挑一条再试可能会' : '再试一次不会多出一条'}；换一个会话再交，两边可能都会做。`;
/** 说不准的错误：带 `noEcho: true`，编辑器据此换标题，不说没交。 */
const maybeHanded = (count = 1) => Object.assign(new ArtifactError('unavailable', maybe(count)), { noEcho: true });

/** 送到了没记上的几条。 */
const unwritten = (count) => `有 ${count} 条送到了但没记上，再点一次只补记，不会重发`;
/** 换走以后才知道几条没成：没送到的、没听到回音的、送到了没记上的，各说各的（说法同编辑器的 splitNotice）。 */
const partly = (undelivered, unrecorded) => {
  const missed = undelivered.filter((one) => !one.noEcho);
  const quiet = undelivered.length - missed.length;
  return [
    missed.length && `有 ${missed.length} 条没交出去：${[...new Set(missed.map((one) => one.reason))].join('；')}`,
    quiet && `有 ${quiet} 条没听到回音，它可能已经收到了${quiet > 1 ? '。几条一起再交一次不会多出一条，单挑一条再试可能会' : '，可以再点一次，不会多出一条'}`,
    unrecorded && unwritten(unrecorded),
  ].filter(Boolean).join('。');
};

/** 交出失败时人看的话（模块的原话里有「队列、信、条目」这类内部用词，不直接给人看）。 */
export function handoutFailure(error) {
  switch (error?.code) {
    case 'too_large':
      return '一次放不下这么多批注。先点开其中几条，用各自的「发给助手」分批交。';
    case 'conflict':
      return '有的批注刚标成已处理了，请再点一次。';
    case 'unavailable':
      return notSent(notSentReason(error.message));
    default:
      return '没能交给助手，请稍后再点一次。';
  }
}

/**
 * `id`：/open 回答的文件编号；`session`：这一页的会话（记作发的一方）；`target()`：发给 agent 时发到的会话（外壳里选的，默认就是 session）；
 * 发完的送达结果由模块的 deliveries 事件推给所有页面（外壳据此刷新），这里不另外通知。
 * `limit`：一次操作最多等多久；`handLimit`：交给助手最多等多久。
 * `away(text)`：人已经换到另一份了（close 以后），才知道没交成、没记上的：编辑器这时在说别的文件，由宿主在眼前那一页上说，带上是哪一份的。
 * `link`：认纪元的那一处（link.mjs）；`sight()`：这一刻正看着哪里（focus 能力的 now），没有为 null。
 * 回答 { capability, numbers, resend(threads), take(event), watchDeliveries(listener), refreshDeliveries(), close() }：resend 把没交成的这几行（deliveryRows 的）照原来那几封各再交一次（外壳左上的「再试一次」）；numbers 是送给助手的编号，向助手提问也用它（index.mjs）；
 * watchDeliveries 把模块最近一次说的送达清单（{ threads, ask }，这一阵取不到是 null）当场和以后每次都告诉 listener，外壳的送达状态用；close 以后不再取。
 */
export function connectComments({ id, session, link = createLink(), target = () => session, recipients, sight, away = () => {}, limit = ACT_LIMIT_MS, handLimit = limit === ACT_LIMIT_MS ? HAND_LIMIT_MS : limit }) {
  const base = `files/files/${id}/comments`;
  const numbers = createNumbers();
  const listeners = new Set();
  let threads = [];
  let followed; // 这份清单里的位置照的是文件第几版
  let shown = null; // 上一次交给编辑器的那份（JSON）
  const controller = new AbortController();
  const { signal } = controller;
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
      // 内容改了只影响还没结束的几轮：它可能刚动手。
      if (Object.values(rounds ?? {}).some((one) => one.endedAt === null)) roundLine.nudge();
    }, RESTORE_NOTIFY_MS);
  };
  const roundListeners = new Set();
  let rounds = null; // 线程 → 最近一轮；没人要看就不取
  let roundLine = null;
  const watchRounds = () => {
    if (roundLine || signal.aborted) return;
    roundLine = pull(`files/files/${id}/items`, ({ items }) => {
      const next = {};
      for (const { thread, round, item, state, sentAt, readAt, how, endedAt, reason, before } of items) if (!(next[thread]?.round > round)) next[thread] = { round, item, state, sentAt, readAt, how, endedAt, reason, before };
      if (JSON.stringify(next) === JSON.stringify(rounds)) return;
      rounds = next;
      for (const listener of roundListeners) listener();
    });
    lines.push(roundLine);
    roundLine.nudge();
  };
  let stations = null;
  const stationsChanged = () => {
    for (const listener of handoutListeners) listener();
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
      const note = deliveryNote(entries[thread], stations?.get(thread), { session, label: nameOf, mark: threads.find((one) => one.id === thread)?.mark });
      if (note) next[thread] = note;
    }
    const now = JSON.stringify(next);
    if (now === told) return;
    told = now;
    notes = next;
    for (const listener of deliveryListeners) listener();
  };
  // 拉的三份清单，各是一条「跟上」。
  const pull = (path, landed, more) => keepUp({ link, limit, run: (to) => call(path, undefined, { signal: to }), landed, ...more });
  const list = pull(base, (answer) => {
    // 一样的不再交：编辑器手里可能已经画上了刚写下、这一份里还没有的。位置照的版本变了的算不一样：编辑器要照它再认一次。
    const now = JSON.stringify([answer.followed, answer.threads]);
    if (now === shown) return;
    shown = now;
    ({ threads, followed } = answer);
    for (const listener of listeners) listener(structuredClone(threads));
    stationsChanged();
    noteDeliveries();
  });
  const queue = pull(queueBase, (answer) => {
    stations = new Map(Object.entries(answer.threads ?? {}).map(([thread, one]) => [thread, one.handing ? 'handing' : one.state === 'delivered' && one.round?.readAt ? 'read' : one.state]));
    stationsChanged();
    noteDeliveries();
  });
  const letterListeners = new Set();
  let letters; // 上一次的回答；这一阵取不到是 null，还没取过没有
  const lettersAre = (answer) => {
    letters = answer;
    for (const listener of letterListeners) listener(letters);
  };
  const deliveries = pull(`files/files/${id}/deliveries`, (answer) => {
    entries = answer.threads ?? {};
    noteDeliveries();
    lettersAre(answer);
  }, { missed: () => lettersAre(null) });
  const lines = [list, queue, deliveries];
  const ready = () => (stations === null ? [] : threads
    .filter((thread) => thread.status === 'open' && thread.messages.at(-1)?.author?.kind === 'person' && NOT_HANDED.has(stations.get(thread.id)))
    .map((thread) => thread.id));
  // 取不出来不能挡住发送。
  const sightNow = () => {
    try {
      return sight?.() ?? undefined;
    } catch (error) {
      console.warn(`取不到正在看哪里，这次不带：${error.message}`);
      return undefined;
    }
  };
  /** 批注和站点都取一份现在的。 */
  const fresh = () => {
    list.nudge();
    queue.nudge();
    return Promise.all([list.settled(), queue.settled()]);
  };
  /** 写了、改了没听到准话：做没做成看清单。 */
  const lookAgain = (error, words) => {
    const unsure = unheard(error);
    if (unsure) fresh().catch(() => {});
    return failed(orUnsure(error, words)).catch((told) => Promise.reject(unsure ? Object.assign(told, { unsure }) : told));
  };
  /** `lost`：换走以后没做成时怎么开头；不给的（跟着页面一起停的）不说。 */
  const act = (action, body, { words = UNSURE_DONE, lost, ...options } = {}) => call(`${base}/${action}`, { ...body, session }, { limit, ...options }).then(({ thread }) => thread, (error) => {
    const unsure = unheard(error);
    return lookAgain(error, words).catch((failure) => {
      if (signal.aborted && lost) away(`${unsure && lost === UNWRITTEN ? '有句话没听到回音' : lost}：${failure.message}`);
      throw failure;
    });
  });
  /** `code`：模块回的错误码。它自己说 internal 的，多半是送到了、账没写成：照那句话说，不说没交出去。 */
  const notHanded = (failure, code) => {
    const how = failure.noEcho ? '有话没听到回音：' : failure.unsure || code === 'internal' ? '' : '有话没交出去：';
    if (signal.aborted) away(`${how}${notSentReason(failure.message) ?? failure.message}`);
    return Promise.reject(failure);
  };
  // 编号：写下那一句就发的用那一句的，单独点的由 numbers 给。
  const post = (thread, to, view, options) => numbers.send(
    JSON.stringify([thread, to]),
    (operation) => call(`${base}/send`, { thread, to, view, messageId: options?.messageId, operation, session }, { limit: handLimit }),
    options?.operation,
  );
  const sendTo = (to, view) => (thread, options) => post(thread, to, view, options).then((answer) => answer.thread, (error) => {
    if (unheard(error)) fresh().catch(() => {});
    if (noWord(error)) return notHanded(maybeHanded());
    const why = notSentReason(error.message);
    if (why === ARCHIVED) return notHanded(new ArtifactError('unavailable', notSent(why)));
    // 送到了、没记上（unrecorded），或模块自己也不知道做到了哪一步：不能当没送到，那条批注得留着。
    const unsure = Boolean(error.unrecorded) || error.code === 'internal';
    return notHanded(Object.assign(rewrap(CODES[error.code] ?? 'unavailable', error), unsure ? { unsure } : {}));
  });
  /** 把 `picked` 这几条放进待交、一次交出。「全部发给助手」和左上的「再试一次」都走这里。`late`：换走以后才知道没成的，由这里说；「再试一次」有好几组，等齐了自己合成一句。 */
  async function handOver(picked, to, view, { late = true } = {}) {
    let answer;
    let sending = false; // 只有交出那一步没听到准话才说不准：放进去的时候信一定没送
    try {
      // 放进去和交出是两步：换了文件也做完，不停在一半。
      await call(`${queueBase}/add`, { threads: picked, session }, { limit });
      sending = true;
      answer = await call(`${queueBase}/handout`, { threads: picked, session, to, view }, { limit: handLimit });
    } catch (error) {
      // 几组都没成、原因不一样，或送到了没记上：和成了一部分的一样，一样样说。
      if (error.undelivered || error.unrecorded) answer = { items: [], undelivered: error.undelivered, unrecorded: error.unrecorded };
      else {
        fresh().catch(() => {});
        const failure = sending && noWord(error) ? maybeHanded(picked.length) : new ArtifactError(CODES[error.code] ?? 'unavailable', handoutFailure(error));
        return late ? notHanded(failure, error.code) : Promise.reject(failure);
      }
    }
    // 交出后线程的状态由模块推来的 comments、queue 事件带来；这里先取一遍，让返回的就是交出之后的样子。
    await fresh().catch(() => {});
    // 实际交出的是模块记上的条目（<线程编号>#<轮次>）：点击到交出之间线程可能变了；信已送出但没能记上的（被删、被撤回）不在里面。
    const handed = answer.items.map((item) => ({ thread: item.slice(0, item.lastIndexOf('#')), item }));
    // 带记号的批注各回各的会话，模块按会话分信：有没送到的、没听到回音的（带 `noEcho`）、有送到了没记上的、分给了几个会话，都告诉画面。
    const missed = answer.undelivered?.map(({ thread, message, noEcho }) => (noEcho ? { thread, noEcho } : { thread, reason: notSentReason(message) ?? '原因不明' }));
    const unrecorded = answer.unrecorded?.length;
    if (late && signal.aborted && (missed?.length || unrecorded)) away(partly(missed ?? [], unrecorded));
    const sessions = new Set(answer.letters?.map((one) => one.to)).size;
    return { threads: structuredClone(threads), sent: handed.length, handed, ...(missed && { undelivered: missed }), ...(unrecorded && { unrecorded }), ...(sessions > 1 && { sessions }) };
  }
  const capability = {
    async list() {
      await list.settled().catch(failed);
      return structuredClone(threads);
    },
    // 写批注、回复带的 operation 是编辑器给这份草稿的编号：回答丢了再点一次，模块认得出是同一句，不多写一条。
    // 人已经交出去了：换了文件也做完（文档的要等正文收尾，这时才发得出来）。回复、改完就发的，后面还跟着一次发送，中途断掉就没送到。
    create: (input) => act('create', input, { words: UNSURE_WRITTEN, lost: UNWRITTEN }),
    reply: (thread, text, options = {}) => act('reply', { thread, text, to: options.to, look: options.look, asks: options.asks, operation: options.operation, choice: options.choice }, { words: UNSURE_WRITTEN, lost: UNWRITTEN }),
    edit: (thread, message, text, options = {}) => act('edit', { thread, message, text, to: options.to, asks: options.asks }, { lost: '有句话没改成' }),
    react: (thread, message, emoji, on) => act('react', { thread, message, emoji, on }, { signal }),
    setResolved: (thread, resolved) => act('resolve', { thread, resolved }, { lost: '有条批注没改成' }),
    move: (thread, anchor, location, options = {}) => act('move', { thread, anchor, location, from: options.from, was: options.was, nth: options.nth }, { signal }),
    remove: async (thread, message, { only } = {}) => {
      await act('remove', { thread, message, only }, { signal });
    },
    // 按了发送才走到这里：同样换了文件也做完（批注常常是刚建好、紧接着发）。
    sendToAgent: (thread, options) => sendTo(options?.to ?? target(), sightNow())(thread, options),
    prepareSend() {
      const to = target();
      return { to, send: sendTo(to, sightNow()) };
    },
    onChange(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    placedAt: () => followed ?? null,
    handout: {
      ready,
      onChange(listener) {
        handoutListeners.add(listener);
        return () => handoutListeners.delete(listener);
      },
      async send() {
        const to = target();
        const view = sightNow();
        try {
          await fresh();
        } catch (error) {
          return notHanded(new ArtifactError('unavailable', handoutFailure(error)));
        }
        const picked = ready();
        return picked.length === 0 ? { threads: structuredClone(threads), sent: 0, handed: [] } : handOver(picked, to, view);
      },
    },
    delivery: {
      get: () => notes,
      onChange(listener) {
        deliveryListeners.add(listener);
        return () => deliveryListeners.delete(listener);
      },
    },
    rounds: {
      get: () => rounds,
      onChange(listener) {
        roundListeners.add(listener);
        watchRounds();
        return () => roundListeners.delete(listener);
      },
      async withdraw(item) {
        try {
          await call(`${queueBase}/withdraw`, { item, session }, { limit });
        } catch (error) {
          throw new ArtifactError(CODES[error.code] ?? 'unavailable', NOT_WITHDRAWN[error.code] ?? orUnsure(error, UNSURE_DONE).message);
        } finally {
          roundLine?.nudge();
          fresh().catch(() => {});
        }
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
      if (signal.aborted) return null;
      let known = null;
      const line = keepUp({
        limit,
        async run(to) {
          // 先看线程、后读条目：助手关闭线程时，它的条目在同一步里已经结束，不会当成人关闭的。
          const closed = new Set(threads.filter((one) => one.status !== 'open').map((one) => one.id));
          const { items } = await call(`files/files/${id}/outcomes`, undefined, { signal: to });
          const mine = items.filter((one) => ids.includes(one.item));
          return {
            open: mine.filter((one) => one.end === null && !closed.has(one.thread)).length,
            failed: mine.filter((one) => one.end === 'failed').length,
          };
        },
        landed(answer) {
          known = answer;
        },
      });
      lines.push(line); // 关掉时一起停
      await line.settled({ through: true }).catch(() => {});
      lines.splice(lines.indexOf(line), 1);
      return known;
    },
    async restorePoints() {
      try {
        const { items } = await call(`files/files/${id}/items`, undefined, { signal, limit });
        const latest = new Map();
        for (const item of items ?? []) if (!latest.has(item.thread) || item.round > latest.get(item.thread).round) latest.set(item.thread, item);
        return Object.fromEntries([...latest].filter(([, item]) => Number.isInteger(item.before)).map(([thread, item]) => [thread, item.before]));
      } catch {
        return {};
      }
    },
  };
  /** db.mjs 交来的事件流事件。 */
  const hear = (event) => {
    // 白板有改动，或重连后经快照补回了（断线期间助手写的改动不会再当 change 推来）：「回到这条之前」的数据可能变了。
    if (event.type === 'change' || event.type === 'snapshot') restoreMaybeChanged();
    if (event.type === 'comments') list.nudge();
    if (event.type === 'comments' || event.type === 'queue') {
      queue.nudge();
      roundLine?.nudge();
    }
    // 有没有没交出去的话跟着批注变：删了一句、关了、重新打开。
    if (event.type === 'deliveries' || event.type === 'comments') deliveries.nudge();
  };
  const take = (event) => {
    if (!signal.aborted) link.take(event).forEach(hear);
  };
  const close = () => {
    controller.abort();
    for (const line of [...lines]) line.close();
    listeners.clear();
    restoreListeners.clear();
    roundListeners.clear();
    deliveryListeners.clear();
    letterListeners.clear();
    clearTimeout(restoreTimer);
  };
  const watchDeliveries = (listener) => {
    letterListeners.add(listener);
    if (letters !== undefined) listener(letters);
  };
  /**
   * 照原来那几封各再交一次（行上的 `letter`，没有的各算一条）：合成一封可能放不下，拆开又会把没听到回音的那封拆成几封。各走各的，一组没成不碍着别的。
   * 不看 ready()：补了话、还在「已交出」那一站的也要交。回答没交成的原因，一样的只说一次；没听到回音的不算，那一行已经写着。
   * 一组里也会只成一部分：换了会话再交，带记号的还回给说那句话的会话，就分成了两封。
   * 结果回来时人已经换到另一份的，那一行看不见了：几组合成一句经 `away` 说，没听到回音的也算，不再回答原因。
   */
  async function resend(rows) {
    const to = target();
    const view = sightNow();
    const all = (some, one) => ({ undelivered: some.map(() => one) });
    /** 几组的下场：[{ undelivered: [{ reason（一整句） } 或 { noEcho }], unrecorded（几条） }]。 */
    const told = (parts) => {
      const undelivered = parts.flatMap((one) => one.undelivered ?? []);
      const unrecorded = parts.reduce((sum, one) => sum + (one.unrecorded ?? 0), 0);
      if (undelivered.length === 0 && unrecorded === 0) return [];
      if (signal.aborted) {
        away(partly(undelivered.map((one) => (one.noEcho ? one : { reason: one.reason.replace(/。$/, '') })), unrecorded));
        return [];
      }
      return [...new Set([...undelivered.flatMap((one) => one.reason ?? []), ...(unrecorded ? [`${unwritten(unrecorded)}。`] : [])])];
    };
    try {
      await fresh();
    } catch (error) {
      return told([all(rows, { reason: handoutFailure(error) })]);
    }
    const groups = new Map();
    for (const { thread, letter = thread } of rows) {
      if (threads.some((one) => one.id === thread && one.status === 'open')) groups.set(letter, [...(groups.get(letter) ?? []), thread]);
    }
    return told(await Promise.all([...groups.values()].map((some) => (some.length === 1
      ? post(some[0], to, view).then(() => ({}), (error) => (error.unrecorded ? { unrecorded: 1 } : all(some, noWord(error) ? { noEcho: true } : { reason: handoutFailure(error) })))
      : handOver(some, to, view, { late: false }).then(
        ({ undelivered = [], unrecorded }) => ({ undelivered: undelivered.map((one) => (one.noEcho ? one : { reason: notSent(one.reason) })), unrecorded }),
        (error) => all(some, error.noEcho ? { noEcho: true } : { reason: error.message }),
      )))));
  }
  return { capability, numbers, resend, take, watchDeliveries, refreshDeliveries: deliveries.nudge, close };
}
