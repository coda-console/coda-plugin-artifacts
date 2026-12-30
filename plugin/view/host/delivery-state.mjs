// 送达状态：按模块的投递记录（files 服务的 /files/<编号>/deliveries，每个线程最近一次和最近一次「向助手提问」），算出外壳上的几行字。
// 写什么照这一次的结果：当场叫到了的（how 是 'start'）说「交给它了」，叫到了、可那个会话还没开始的（asleep）说清要去里面说一句话；
// 叫了没听到准话的说「没听到回音，先记下了」；没送到写明原因。后两种可以再试一次。以前的版本只留了话的（how 不是 'start'）说「它下一轮会读到」。
// 不碰页面，单元测试直接用（test/delivery-state.test.mjs）。

const pad = (n) => String(n).padStart(2, '0');

/** 投递时间：今天的只写时分，别的天带上月日（本地时间）。 */
export function timeOf(at, now = new Date()) {
  const date = new Date(at);
  const clock = `${pad(date.getHours())}:${pad(date.getMinutes())}`;
  return date.toDateString() === now.toDateString() ? clock : `${date.getMonth() + 1}月${date.getDate()}日 ${clock}`;
}

/** 会话的名字：外壳列出的会话里有就用标题，没有就用编号开头。 */
export const sessionName = (id, sessions = []) => sessions.find((one) => one.id === id)?.title ?? `会话 ${String(id).slice(0, 8)}`;

/**
 * 一次投递（deliveries.jsonl 的一行）→ { ok, retry, text }：
 * - 送到（told）：「交给「会话」了 · 时间」，还没开始的是 notStarted 那一句，以前留的话是「「会话」下一轮会读到 · 时间」；
 * - 没送到（unknown：叫了没有准话；not_told：会话归档了；failed：带原因）：写明是哪一种 · 时间，retry 为真。
 */
export function deliveryState(entry, { sessions = [], now = new Date() } = {}) {
  const to = sessionName(entry.to, sessions);
  const time = timeOf(entry.at, now);
  const whom = `「${to}」`;
  if (entry.result === 'told') return { ok: true, retry: false, text: `${entry.asleep ? notStarted(whom) : entry.how === 'start' ? handedTo(whom) : leftFor(whom)} · ${time}` };
  const text = entry.result === 'unknown' ? NO_WORD : entry.result === 'not_told' ? archived(whom) : `没送到${whom}：${entry.message || '原因不明'}`;
  return { ok: false, retry: true, text: `${text} · ${time}` };
}

/** 以前留的话什么时候读到：`whom` 同 handedTo。 */
export const leftFor = (whom = '') => `${whom || '它'}下一轮会读到`;
/** 叫了没听到准话。模块失败时说的也是这一句（comments.mjs 的 NOT_HANDED）。 */
export const NO_WORD = '没听到回音，先记下了';
/** 当场叫到了：`whom` 是会话的名字（带引号），这一页的会话不用说名字。 */
export const handedTo = (whom = '') => `交给${whom || '它'}了`;
/** 收下了，可是那个会话没开始：升级 Coda 以前就开着、人还没再说过话的会话会这样。 */
export const notStarted = (whom) => `${whom}还没开始。在会话里发一句话，它就会接着做`;
/** 归档了的会话不叫。 */
export const archived = (whom = '') => `${whom || '这个会话'}归档了，换一个`;

/** 没送到、又重发不了的 Ask（模块没存请求原文：老的记录，或请求太大没发）写在后面的一句。 */
export const NO_RESEND = '不能重发：这次没存请求原文，在白板上重新向助手提问';

/**
 * 模块的 { threads, ask } → 外壳的列表，新的在前：[{ thread（ask 为 null）, letter（批注那封信的编号，旧的行没有）, delivery（投递编号）, label, ok, retry, text }]。
 * 批注按线程重发，已经没有要交的（那条关了、那句删了，`owed` 是 false）不用重发，retry 为假；Ask 按投递编号重发，模块没存请求原文的（resendable 不为真）重发不了，retry 为假，text 后面写明不能重发和原因。
 */
export function deliveryRows({ threads = {}, ask = null }, { sessions = [], now = new Date() } = {}) {
  const entries = [...Object.values(threads), ...(ask ? [ask] : [])].sort((a, b) => Date.parse(b.at) - Date.parse(a.at));
  return entries.map((entry) => {
    const ask = entry.kind === 'ask';
    const state = deliveryState(entry, { sessions, now });
    const stuck = state.retry && ask && entry.resendable !== true;
    return {
      thread: ask ? null : entry.thread,
      ...(entry.letter ? { letter: entry.letter } : {}),
      delivery: entry.id ?? null,
      label: ask ? '向助手提问' : `批注 ${entry.thread}`,
      ...state,
      ...(entry.how === 'start' ? { started: true } : {}),
      ...(entry.asleep ? { asleep: notStarted(`「${sessionName(entry.to, sessions)}」`) } : {}),
      ...(entry.result === 'unknown' ? { unheard: true } : {}),
      retry: state.retry && !stuck && entry.owed !== false,
      ...(stuck ? { text: `${state.text}。${NO_RESEND}` } : {}),
    };
  });
}

/**
 * 左上名字旁的一句：还要人再点一次的（`rows` 是 deliveryRows 的结果）。没有是 null；没听到回音的可能已经收到了，和没送到的分开数（说法同「全部发给助手」的提示），全是它们时照气泡里的说；`rows` 是要重发的，两样都在里面。
 * 没有要再点的，说最近一条还没开始的：要人去那个会话里说句话，再点一次没有用，`rows` 是空的。
 */
export function unsentLine(rows) {
  const unsent = rows.filter((row) => row.retry);
  if (unsent.length === 0) {
    const asleep = rows.find((row) => row.asleep)?.asleep;
    return asleep ? { text: asleep, rows: [] } : null;
  }
  const missed = unsent.filter((row) => !row.unheard).length;
  const quiet = unsent.length - missed;
  return { text: missed === 0 ? NO_WORD : `没送到 ${missed} 条${quiet > 0 ? `，${quiet} 条没听到回音` : ''}`, rows: unsent };
}

/** 外壳栏上的一行（看最新的一条，`rows` 是 deliveryRows 的结果）：{ state: ok | fail, text }；没有投递为 null。 */
export function deliverySummary(rows) {
  const latest = rows[0];
  if (!latest) return null;
  if (latest.ok) return { state: 'ok', text: latest.started ? handedTo() : leftFor() };
  return { state: 'fail', text: latest.retry ? '没送到 · 点开重发' : '没送到 · 不能重发：没存请求原文' };
}
