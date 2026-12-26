// focus 能力（OA 契约之外，我们加的）：人正看着哪、选着什么报给模块，助手在画面上指着的几处取来给编辑器画。路由见 docs/module-api.md 第 16 节。
// 和格式无关，每个编辑器都用这一份；编辑器只交一个「现在看着哪」的函数（watch），动了叫一声，多久报一次、什么算没变都在这里定：
// - 停手 REST_MS 报；一直在动时最多 LIMIT_MS 一次；和上次报的一样就不报，没有心跳。
// - 看和报分开：动了当场就看一眼记下（一下里叫几次只看一次），报照上面的节奏。等到要报时才看，人取消了选中、转头去了聊天框，就和系统清掉的分不出了。
// - 页面没有焦点时选中的变少了不算（没选了，或只剩整张、说不出是哪几个字）：人去聊天框里打「把这个改大」，选区可能被系统清掉，选的还是刚才那一样。
//   没有焦点时人刚在这一页里点过（PRESS_MS 以内）的例外：手机上点画布，页面不一定拿到焦点，点空处取消选中就是没选了。按的时候有焦点的不算：没了焦点是人刚去了别处。
//   反过来，系统可能先清掉选区、紧接着才说失焦（iPhone 上点聊天框，网页交出输入时是这个次序）：少掉之前人没在这一页按过、敲过，REST_MS 以内又失了焦，也不算。
// - 一次报不了太长：编号（ids）太多时只报前一截，另带 total 说一共几个；选中的先保，看得见的先丢。
// - 页面藏起来、又露出来，当场报；重连以后重报一次（模块可能换过进程）。「多久没动」（idle）按这一页自己的钟量，这几种都不算动过。
// - 换文件、关掉文件：说一声就不再报。整个视图被收走分不清是收起还是关掉，不说，按断线算。
// 报的一次只有一个在路上，路上时又变了，等它回来只报最新的。报不上不打扰人，连上时再报。
//
// 指着的：事件只说变了（{ type: 'focus' }），内容去取。取的也一次一个，最后取到的就是最新的。
// 人收掉的当场不画；没告诉成模块的，下次取到它还在就再说一次。
// 模块是旧版、没有这几条路由时（not_found），两样都安静地停着，换了模块（纪元变了）再试。
import { sessionName } from '../delivery-state.mjs';
import { call } from '../service.mjs';

export const REST_MS = 300;
export const LIMIT_MS = 2000;
export const PRESS_MS = 500; // 没有焦点时按下、抬起，这么久之内选区变了，算这一下点出来的
const MAX_REPORT = 16_384; // 「看着哪、选着什么」的 JSON 上限，和模块的（lib/focus.mjs）一样
const RETRY_MS = [500, 1000, 2000, 5000];

/** 太长的截短：两样里的 `ids` 只留放得下的前一截，另带 `total`。选中的放完还有地方才放看得见的。不长的原样还。 */
export function fitted(report) {
  if (JSON.stringify(report).length <= MAX_REPORT) return report;
  const bare = (one) => (Array.isArray(one?.ids) ? { ...one, ids: [], total: one.ids.length } : one);
  const cut = { ...report, seeing: bare(report.seeing), selected: bare(report.selected) };
  let room = MAX_REPORT - JSON.stringify(cut).length;
  for (const key of ['selected', 'seeing']) {
    const all = report[key]?.ids;
    if (!Array.isArray(all)) continue;
    let n = 0;
    while (n < all.length && (room -= JSON.stringify(all[n]).length + 1) >= 0) n += 1;
    if (n === all.length) cut[key] = report[key];
    else cut[key].ids = all.slice(0, n);
  }
  return cut;
}

/**
 * `view`：这个画面的编号，和事件流带的是同一个；`recipients`：会话叫什么从它的清单里找；`page`、`coda`：测试注入。
 * 回答 { capability, take(event), close() }。
 */
export function connectFocus({ id, view, session, recipients, page = globalThis.document, coda = globalThis.window?.coda }) {
  const base = `files/files/${id}/focus`;
  const controller = new AbortController();
  const { signal } = controller;
  let epoch = null; // 模块的纪元；absent 是在哪一个纪元里发现没有这几条路由的
  let absent = null;
  let version = null;
  const missing = (error) => error.code === 'not_found' && ((absent = epoch ?? ''), true);
  const gone = () => absent !== null && absent === (epoch ?? '');

  // ---- 报 ----
  let look = null;
  let timer = null;
  let since = null; // 这一阵从什么时候开始动的
  let last = null; // 上次看到的 { seeing, selected, old, trying }，和它是什么时候变成这样的
  let blank = null; // 这会儿圈不出来的缘故，没有为 null；网页停下、又跑起来不算人动过
  let changedAt = 0;
  let sent = null; // 模块已经收到的那一份（JSON）
  let sending = false;
  let count = 0;
  let shown = true; // 客户端说这个视图露着没有（页面自己的 visibilityState 不一定知道）
  let pressed = -Infinity; // 上一次在这一页里按下或抬起，那一刻页面没有焦点；有焦点的不记
  let acted = -Infinity; // 上一次在这一页里按下、抬起、敲键，不管有没有焦点
  let dropped = null; // 有焦点时没人按、没人敲，选中的自己变少了：{ selected（少掉之前的）, at }
  const visible = () => shown && page?.visibilityState !== 'hidden';

  /** `now` 说的全在 `was` 里：没有比它多出什么。 */
  const within = (now, was) => Boolean(was) && Object.entries(now ?? {}).every(([key, value]) => JSON.stringify(value) === JSON.stringify(was[key]));
  const sample = () => {
    const now = look?.() ?? null;
    if (!now) return;
    const { seeing = null, selected = null, old = null, trying = null } = now;
    blank = now.blank ?? null;
    const at = performance.now();
    const away = page?.hasFocus?.() === false && at - pressed > PRESS_MS;
    if (dropped && at - dropped.at > REST_MS) dropped = null;
    const before = dropped?.selected ?? last?.selected;
    const kept = within(selected, before);
    if (away || !kept) dropped = null;
    else if (!dropped && at - acted > PRESS_MS && JSON.stringify(selected) !== JSON.stringify(before)) dropped = { selected: before, at };
    const next = { seeing, selected: away && kept ? before : selected, old, trying };
    if (JSON.stringify(next) === JSON.stringify(last)) return;
    last = next;
    changedAt = performance.now();
  };
  let glancing = false;
  /** 当场记下。等手上这一下做完再看：叫 moved() 的那一刻，编辑器可能正改到一半。 */
  const glance = () => {
    if (glancing) return;
    glancing = true;
    queueMicrotask(() => {
      glancing = false;
      if (signal.aborted) return;
      try {
        sample();
      } catch {
        // 正文换了、画面还没重画，选着的那段一时对不上：报之前还会再看。
      }
    });
  };
  const report = () => {
    const { seeing, selected, old, trying } = last;
    const at = typeof old === 'number' ? old : version;
    return { visible: visible(), seeing, selected, ...(old === null ? {} : { old: true }), ...(trying === null ? {} : { trying }), ...(blank === null ? {} : { blank }), ...(at === null ? {} : { version: at }) };
  };
  async function flush() {
    clearTimeout(timer);
    timer = null;
    since = null;
    if (signal.aborted) return;
    sample();
    if (!last || sending || gone()) return;
    // 文件的版本变了本身不值得报一次：人没动，看着的还是那里。
    const { version: _, ...matter } = report();
    const key = JSON.stringify(matter);
    if (key === sent) return;
    sending = true;
    count += 1;
    try {
      await call(base, { view, n: count, session, idle: Math.round(performance.now() - changedAt), ...report(), ...fitted({ seeing: last.seeing, selected: last.selected }) }, { signal });
      sent = key;
    } catch (error) {
      missing(error);
      return; // 连上时再报
    } finally {
      sending = false;
    }
    if (!signal.aborted) moved(); // 路上又变了就再报；没变的话那一次什么也不做
  }
  const moved = () => {
    if (!look || signal.aborted) return;
    const now = performance.now();
    glance();
    since ??= now;
    clearTimeout(timer);
    timer = setTimeout(flush, Math.max(0, Math.min(REST_MS, since + LIMIT_MS - now)));
  };
  const seen = () => void (look && flush());
  page?.addEventListener?.('visibilitychange', seen, { signal });
  /** 人在这一页里按下、抬起、敲键。按在隔离框里的宿主听不见，编辑器转告（watch 回答的 pressed）。 */
  const act = (type) => {
    acted = performance.now();
    dropped = null;
    if (type !== 'keydown') pressed = page?.hasFocus?.() === false ? acted : -Infinity;
  };
  for (const type of ['pointerdown', 'pointerup', 'keydown']) page?.addEventListener?.(type, () => act(type), { signal, capture: true });
  for (const type of ['focus', 'blur']) page?.defaultView?.addEventListener(type, moved, { signal });
  const offShown = coda?.on?.('visibility', (value) => {
    shown = value !== false && value?.visible !== false;
    seen();
  });

  // ---- 指着的 ----
  const listeners = new Set();
  let point = null;
  let loading = null;
  let again = false;
  let failures = 0;
  let retry = null;
  const cleared = new Set(); // 人收掉过的
  const tellClear = (one) => call(`${base}/clear`, { point: one }, { signal }).catch(missing);
  const show = (next) => {
    if (JSON.stringify(next) === JSON.stringify(point)) return;
    point = next;
    for (const listener of [...listeners]) listener();
  };
  const refresh = () => {
    if (signal.aborted || gone()) return;
    if (loading) {
      again = true;
      return;
    }
    clearTimeout(retry);
    loading = (async () => {
      try {
        do {
          again = false;
          const answer = await call(base, undefined, { signal });
          if (signal.aborted) return;
          if (answer.point && cleared.has(answer.point.id)) void tellClear(answer.point.id);
          show(answer.point && !cleared.has(answer.point.id) ? answer.point : null);
        } while (again);
        failures = 0;
      } catch (error) {
        if (signal.aborted) return;
        if (missing(error)) return show(null);
        retry = setTimeout(refresh, RETRY_MS[Math.min(failures, RETRY_MS.length - 1)]);
        failures += 1;
      } finally {
        loading = null;
      }
    })();
  };
  const nameOf = (from) => recipients?.get().options.find((one) => one.id === from)?.label ?? sessionName(from);

  return {
    capability: {
      watch(provide) {
        look = provide;
        moved();
        return {
          moved,
          pressed: () => act('pointerdown'),
          stop() {
            if (look === provide) look = null;
          },
        };
      },
      /** `from`：不是这个会话指的、或顶掉过别的会话指的，才说是谁。 */
      point() {
        if (!point) return null;
        const mine = point.session === session;
        return { id: point.id, say: point.say, from: mine && !point.over ? null : mine ? '本会话' : nameOf(point.session), spots: point.spots };
      },
      onChange(listener) {
        listeners.add(listener);
        return () => listeners.delete(listener);
      },
      clear(one) {
        cleared.add(one);
        if (point?.id === one) show(null);
        void tellClear(one);
      },
    },
    take(event) {
      if (event.type === 'snapshot') {
        epoch = event.epoch;
        version = event.version ?? null;
        refresh();
        sent = null;
        if (look) moved();
      } else if (event.type === 'change') version = event.version ?? version;
      else if (event.type === 'focus') refresh();
      else if (event.type === 'connection' && event.connected) {
        refresh();
        sent = null;
        if (look) moved();
      }
    },
    close() {
      if (signal.aborted) return;
      clearTimeout(timer);
      clearTimeout(retry);
      controller.abort();
      offShown?.dispose?.();
      if (typeof offShown === 'function') offShown();
      listeners.clear();
      // 还没接上就作废的，模块没见过这个画面，不用说。
      if (epoch !== null && !gone()) void call(base, { view, n: (count += 1), gone: true }).catch(() => {}); // 不跟着页面中止：正要靠它说一声
    },
  };
}
