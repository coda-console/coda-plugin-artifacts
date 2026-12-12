// 送达状态：按模块的投递记录（files 服务的 /files/<编号>/deliveries，每个线程最近一次和最近一次「向助手提问」），算出外壳上的几行字。
// coda.tell 是知会，不唤醒会话（2026-12-11 真机实测：闲着的会话收到了也不处理，要等它下一轮），所以送到了也要写明怎么让它读到：
// 到那个会话里发一句话。没送到写明原因，可以重发。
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
 * - 送到（told）：「已送进「会话」：会话闲着时不会自己处理，到那个会话里发一句话，它就会读到 · 时间」；
 * - 没送到（not_told：会话已归档；failed：带原因）：「没送到「会话」：原因 · 时间」，retry 为真。
 */
export function deliveryState(entry, { sessions = [], now = new Date() } = {}) {
  const to = sessionName(entry.to, sessions);
  const time = timeOf(entry.at, now);
  if (entry.result === 'told') return { ok: true, retry: false, text: `已送进「${to}」：${IDLE} · ${time}` };
  const reason = entry.result === 'not_told' ? '会话已归档' : entry.message || '原因不明';
  return { ok: false, retry: true, text: `没送到「${to}」：${reason} · ${time}` };
}

/** 送到之后怎么让会话读到。 */
export const IDLE = '会话闲着时不会自己处理，到那个会话里发一句话，它就会读到';

/** 没送到、又重发不了的 Ask（模块没存请求原文：老的记录，或请求太大没发）写在后面的一句。 */
export const NO_RESEND = '不能重发：这次没存请求原文，在白板上重新向助手提问';

/**
 * 模块的 { threads, ask } → 外壳的列表，新的在前：[{ thread（ask 为 null）, delivery（投递编号）, label, ok, retry, text }]。
 * 批注按线程重发；Ask 按投递编号重发，模块没存请求原文的（resendable 不为真）重发不了，retry 为假，text 后面写明不能重发和原因。
 * `labelOf(thread)`：线程的标签（编辑器给的，如 Shape "文件"），没有就写线程编号。
 * `agents`：线程自己的 agent 状态 [{ thread, status }]（delivered、replied）。线程在投递记录里找不到（早先的投递滑出了模块读的最近若干行，
 * 或是 助手主动回复了一个没投递过的线程）时，在列表最后加一条只说线程自身状态的提示（hint 为真）：不是一次投递，没有时间、不参与排序、
 * 不进 deliverySummary、不能重发，不盖过真实记录；真实的投递记录仍是排序、汇总和重发的唯一依据。
 */
export function deliveryRows({ threads = {}, ask = null }, { labelOf = () => null, agents = [], sessions = [], now = new Date() } = {}) {
  const entries = [...Object.values(threads), ...(ask ? [ask] : [])].sort((a, b) => Date.parse(b.at) - Date.parse(a.at));
  const rows = entries.map((entry) => {
    const ask = entry.kind === 'ask';
    const state = deliveryState(entry, { sessions, now });
    const stuck = state.retry && ask && entry.resendable !== true;
    return {
      thread: ask ? null : entry.thread,
      delivery: entry.id ?? null,
      label: ask ? '向助手提问' : `批注 ${labelOf(entry.thread) ?? entry.thread}`,
      ...state,
      retry: state.retry && !stuck,
      ...(stuck ? { text: `${state.text}。${NO_RESEND}` } : {}),
    };
  });
  const hints = agents.filter(({ thread, status }) => !Object.hasOwn(threads, thread) && Object.hasOwn(AGENT_HINTS, status)).map(({ thread, status }) => ({
    thread,
    delivery: null,
    label: `批注 ${labelOf(thread) ?? thread}`,
    ok: true,
    retry: false,
    hint: true,
    text: AGENT_HINTS[status],
  }));
  return [...rows, ...hints];
}

// 线程自己的 agent 状态的说法：不说「已送进会话」（那是一次投递的结果），replied 也可能是助手主动回复了一个没投递过的线程。
const AGENT_HINTS = {
  delivered: '这条批注已送达，近期记录中已无投递详情。',
  replied: '助手已回复这条批注。近期没有对应的投递记录。',
};

/** 外壳栏上的一行（看最新的一条，`rows` 是 deliveryRows 的结果）：{ state: ok | fail, text }；没有投递为 null。 */
export function deliverySummary(rows) {
  const latest = rows.find((row) => !row.hint);
  if (!latest) return null;
  if (latest.ok) return { state: 'ok', text: '已送进会话 · 闲着时发一句话它才读到' };
  return { state: 'fail', text: latest.retry ? '没送到 · 点开重发' : '没送到 · 不能重发：没存请求原文' };
}
