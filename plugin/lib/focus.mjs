// 焦点：人现在正看着哪、选着什么（画面报上来，助手的 focus 工具读），和助手在画面上指着的几处（point 工具写，画面来取）。全在内存里，不写盘。
//
// 人的焦点，每个画面一份，只留最近一次报的：
// - 画面的身份跟着它的事件流来（/events 的 view 参数）。同一个画面可能同时有几条流（重连时新旧交叠），全断了才算断开。
//   不带 view 的是旧版插件留下的画面：照常收事件，这里不认识它。
// - 断开的画面，屏幕停在断开那一刻：记下文件当时是第几版（cut），之后文件又变了，就按那一版说它看着的是什么。
//   画面报来的 version 只在人动过时才跟上，比屏幕旧，不能拿来当断开时的那一版。重新连上、又报来一次才不算停着。
// - 断开的留 AWAY_MS，标 away；人关掉、换文件时画面说一声（gone），当场没。
// - 「多久前动的」由画面报上来的「多久没动」换算成模块的时刻：重连后重报一次、切到后台又回来，都不算动过。
// - 报得太长（画面自己会先截短，这里兜底）：丢掉看着的，照收选中的；选中的也收不下就记成「不知道选着什么」。不能拒掉了事：上一次报的还在，助手会拿到更早选的另一个。
//
// 助手指着的，每份文件一份，后指的顶掉先指的。什么时候没：
// - 哪一处的内容被改了，哪一处就收掉（spotAfter：谁改的都算），一处不剩就整个没；没碰到的跟着挪；
// - 人在任一个画面收掉、助手自己收掉；
// - 最后一个画面断开满 GRACE_MS（平常的重连不到这么久；断着时又来指，从那一刻重新算）；
// - 在人眼前亮满 LIT_MS：页面不在眼前、在看旧版本、正套着面板的效果时没画出来，不算。
//
// 变了只在事件流里推 { type: 'focus', rev }，画面再来取：事件会在重连后补发，带着内容推的话，收掉的会又亮起来。
import { isDeepStrictEqual } from 'node:util';
import { randomBytes } from 'node:crypto';
import { BufferError } from './errors.mjs';

export const AWAY_MS = 5 * 60_000;
export const GRACE_MS = 10_000;
export const LIT_MS = 30 * 60_000;
export const MAX_SPOTS = 10;
export const MAX_SAY = 40;
const MAX_VIEWS = 50; // 一份文件最多记这么多个画面，超了先丢断开最久的
const MAX_REPORT = 16_384; // 画面一次报的「看着哪、选着什么」的 JSON 上限
const VIEW_ID = /^[\w-]{1,64}$/;

const isObject = (value) => typeof value === 'object' && value !== null && !Array.isArray(value);

/**
 * 这一批改动之后，助手指着的一处还在不在：回答它现在的位置（批注线程的 location 的样子），被改了、删了回答 null。
 * 锚比整个文档细的（文档里的一段话）由适配器的 anchorTouched 判断、跟着挪；别的只要那个文档变了就算改了。
 */
export function spotAfter(format, spot, changes) {
  let { location } = spot;
  const paths = format.anchorPaths?.(spot) ?? [];
  for (const { path, before, after } of changes) {
    if (!paths.includes(path) || isDeepStrictEqual(before ?? null, after ?? null)) continue;
    const answer = format.anchorTouched?.(location, before ?? null, after ?? null);
    if (answer === undefined || answer.touched) return null;
    location = answer.location;
  }
  return location;
}

/** 助手配的那一小句：只当文字，换行和连着的空白压成一个空格；太长的拒绝，不截断。 */
export function sayOf(value) {
  if (value === undefined || value === null) return null;
  if (typeof value !== 'string') throw new BufferError('invalid', 'say 应为一小句文字');
  const text = value.replace(/[\s\p{Cc}]+/gu, ' ').trim();
  const { length } = [...text];
  if (length > MAX_SAY) throw new BufferError('invalid', `say 最多 ${MAX_SAY} 字，现在 ${length} 字。写短一点，细说的放在回复里；这次没亮`);
  return text || null;
}

/** `now`、`timers`、`limits`：测试注入。 */
export function createFocus({ buffer, now = Date.now, timers = globalThis, limits = { away: AWAY_MS, grace: GRACE_MS, lit: LIT_MS } }) {
  const files = new Map(); // 文件编号 → { views: Map(画面 → …), version, turn, point, emptyAt, litSince, timer }
  let rev = 0; // 全部文件共用一个，只往前走：一份文件忘掉又想起来时也不倒退

  const fileOf = (id) => {
    if (!files.has(id)) files.set(id, { views: new Map(), version: null, turn: 0, point: null, emptyAt: null, litSince: null, timer: null });
    return files.get(id);
  };
  const connected = (view) => view.streams > 0;
  const shows = (view) => connected(view) && view.visible && !view.old && !view.trying;
  const tell = (id) => {
    rev += 1;
    buffer.publish(id, { type: 'focus', rev });
  };

  /** 每次有变化、到了点都走这一遍：累计亮了多久，到时限的收掉，再排下一次。 */
  function settle(id) {
    const file = files.get(id);
    if (!file) return;
    timers.clearTimeout(file.timer);
    file.timer = null;
    const at = now();
    const views = [...file.views.values()];
    if (views.some(connected)) file.emptyAt = null;
    else file.emptyAt ??= at;
    if (file.point && file.litSince !== null) file.point.lit += at - file.litSince;
    file.litSince = file.point && views.some(shows) ? at : null;
    if (file.point && (file.point.lit >= limits.lit || (file.emptyAt !== null && at - file.emptyAt >= limits.grace))) {
      file.point = null;
      file.litSince = null;
      tell(id);
    }
    for (const [key, view] of file.views) if (!connected(view) && at - view.goneAt >= limits.away) file.views.delete(key);
    if (file.views.size > MAX_VIEWS) {
      const old = [...file.views].filter(([, view]) => !connected(view)).sort(([, a], [, b]) => a.goneAt - b.goneAt);
      for (const [key] of old.slice(0, file.views.size - MAX_VIEWS)) file.views.delete(key);
    }
    if (file.views.size === 0 && !file.point) {
      files.delete(id);
      return;
    }
    const waits = [...file.views.values()].filter((view) => !connected(view)).map((view) => view.goneAt + limits.away - at);
    if (file.point && file.emptyAt !== null) waits.push(file.emptyAt + limits.grace - at);
    if (file.litSince !== null) waits.push(limits.lit - file.point.lit);
    if (waits.length === 0) return;
    file.timer = timers.setTimeout(() => settle(id), Math.max(1, Math.min(...waits)));
    file.timer?.unref?.();
  }

  const viewOf = (file, key) => {
    if (!file.views.has(key)) file.views.set(key, { streams: 0, goneAt: now(), gone: false, n: -1, session: null, visible: false, old: false, trying: null, version: null, at: null, report: null, cut: null });
    return file.views.get(key);
  };
  // 人关掉的那个画面：已经不算数了，编号再留一小会儿，好认出晚到的旧的一次。
  const forgotten = () => now() - limits.away + limits.grace;
  const checkView = (view) => {
    if (typeof view !== 'string' || !VIEW_ID.test(view)) throw new BufferError('invalid', 'view 应为画面的编号（字母、数字、下划线、连字符，最长 64）');
  };

  const stopListening = buffer.onCommit?.(({ id, format, version, changes }) => {
    const file = files.get(id);
    if (!file) return;
    if (changes.some(({ path, before, after }) => format.isPersisted?.(path) && !isDeepStrictEqual(before ?? null, after ?? null))) {
      file.turn += 1;
      file.version = version ?? null; // 版本记录读不了时没有版本号，就不知道是第几版
    }
    if (!file.point) return;
    const spots = file.point.spots.flatMap((spot) => {
      const location = spotAfter(format, spot, changes);
      return location === null ? [] : [location === spot.location ? spot : { ...spot, location }];
    });
    const fewer = spots.length < file.point.spots.length;
    file.point = spots.length === 0 ? null : { ...file.point, spots };
    if (!fewer) return; // 只是挪了位置：画面自己跟着走
    tell(id);
    settle(id);
  });

  function viewsOf(id) {
    const file = files.get(id);
    return [...file?.views.values() ?? []].filter((view) => view.report !== null).map((view) => ({
      session: view.session, away: !connected(view) || !view.visible, old: view.old, trying: view.trying,
      cut: view.cut !== null && view.cut.turn !== file.turn ? { version: view.cut.version } : null, version: view.version, at: view.at, ...view.report,
    }));
  }

  /** 人收掉。编号对不上（已经换了一份、已经没了）就不动。 */
  const clear = (id, point) => {
    const file = files.get(id);
    if (file?.point && file.point.id === point) {
      file.point = null;
      tell(id);
      settle(id);
    }
    return { rev };
  };

  return {
    clear,
    /** 画面的事件流连上了（在回答那条流之前就登记）；`version`：文件现在第几版。回答断开时调的函数，多调几次也只算一次。 */
    connect(id, key, version = null) {
      checkView(key);
      const file = fileOf(id);
      if (version !== null && version > (file.version ?? -1)) file.version = version;
      const view = viewOf(file, key);
      view.streams += 1;
      view.gone = false;
      settle(id);
      let left = false;
      return () => {
        if (left) return;
        left = true;
        view.streams -= 1;
        view.goneAt = view.gone ? forgotten() : now();
        if (!connected(view)) view.cut ??= { version: file.version, turn: file.turn };
        settle(id);
      };
    },
    /**
     * 画面报：{ view, n, session, visible, idle, version?, old?, trying?, seeing?, selected? }，或 { view, n, gone: true }（人关掉、换文件）。
     * `n` 是这个画面的第几次报，晚到的旧的一次不算；`idle`：看的、选的有多少毫秒没变了。seeing、selected 的样子由格式的编辑器和适配器说好，这里只看长短。
     */
    report(id, body) {
      checkView(body.view);
      if (!Number.isInteger(body.n)) throw new BufferError('invalid', 'n 应为整数');
      const { seeing = null, selected = null } = body;
      const report = [{ seeing, selected }, { seeing: null, selected }, { seeing, selected: null, lost: true }, { seeing: null, selected: null, lost: true }]
        .find((one) => JSON.stringify(one).length <= MAX_REPORT);
      const file = fileOf(id);
      const view = viewOf(file, body.view);
      if (body.n > view.n) {
        view.n = body.n;
        view.gone = body.gone === true;
        if (view.gone) {
          view.report = null;
          view.visible = false;
          view.goneAt = forgotten();
        } else {
          // 流没连着也报得来，说明画面还在（正在重连、从后台整个恢复）：断开的时间从这时重新算。
          if (connected(view)) view.cut = null;
          else view.goneAt = now();
          file.emptyAt = null;
          view.session = typeof body.session === 'string' ? body.session : null;
          view.visible = body.visible === true;
          view.old = body.old === true;
          view.trying = typeof body.trying === 'string' ? body.trying.slice(0, 80) : null;
          view.version = Number.isInteger(body.version) ? body.version : null;
          view.report = report;
          view.at = now() - (Number.isFinite(body.idle) && body.idle > 0 ? body.idle : 0);
        }
      }
      settle(id);
      return { rev };
    },
    /** 现在指着的：{ rev, point }，没有为 null。 */
    current(id) {
      const point = files.get(id)?.point;
      return { rev, point: point ? { id: point.id, session: point.session, over: point.over, say: point.say, spots: structuredClone(point.spots) } : null };
    },
    /** 有画面报过的文件：[{ id, views }]，不在这里排序、不核对谁能看。 */
    list: () => [...files.keys()].map((id) => ({ id, views: viewsOf(id) })).filter(({ views }) => views.length > 0),
    /**
     * 一份文件的画面里报过的：[{ session, away, old, trying, cut, version, at, seeing, selected, lost? }]。
     * `cut`：断开以后文件又变了，{ version }：屏幕停在哪一版，不知道为 null；没停着是 null。`lost`：选着东西，但收不下，不知道是什么。
     */
    views: viewsOf,
    /**
     * 助手指。`spots`：[{ anchor, label, location }]（适配器的 anchorFor）。回答画面 [{ session, away, old, trying }]；没有画面开着就不记，回答空的。
     * 断开不到 GRACE_MS 的算开着：多半在重连，连上就来取。
     */
    point(id, { session, say, spots }) {
      const file = files.get(id);
      const open = [...file?.views.values() ?? []].filter((view) => !view.gone && (connected(view) || now() - view.goneAt < limits.grace));
      if (open.length === 0) return [];
      if (file.emptyAt !== null) file.emptyAt = now(); // 说了亮着，就等满一整段：不然断线快满时来指的，人连回来时已经没了
      const before = file.point;
      const same = before && before.session === session && before.say === say && isDeepStrictEqual(before.spots, spots);
      if (!same) {
        file.point = { id: `p-${randomBytes(6).toString('hex')}`, session, say, spots, over: before !== null && (before.session !== session || before.over), lit: 0 };
        file.litSince = null;
        tell(id);
      } else {
        // 说了亮着，就从这时起亮满一整段。
        before.lit = 0;
        file.litSince = null;
      }
      settle(id);
      return open.map((view) => ({ session: view.session, away: !connected(view) || !view.visible, old: view.old, trying: view.trying }));
    },
    /** 助手自己收掉：回答 'cleared'，本来就没有回答 'none'，亮着的是别的会话指的不动、回答 'other'。 */
    unpoint(id, session) {
      const point = files.get(id)?.point;
      if (!point) return 'none';
      if (point.session !== session) return 'other';
      clear(id, point.id);
      return 'cleared';
    },
    close() {
      stopListening?.();
      for (const file of files.values()) timers.clearTimeout(file.timer);
      files.clear();
    },
  };
}

const stores = new WeakMap();
/** 同一个缓冲层的路由和工具用同一份。 */
export function focusFor(buffer) {
  if (!stores.has(buffer)) stores.set(buffer, createFocus({ buffer }));
  return stores.get(buffer);
}
