// 焦点：人现在正看着哪、选着什么（画面报上来，助手的 focus 工具读），和助手在画面上指着的几处、手上正弄着的几片（point 工具写，画面来取）。全在内存里，不写盘。
//
// 人的焦点，每个画面一份，只留最近一次报的：
// - 画面的身份跟着它的事件流来（/events 的 view 参数）。同一个画面可能同时有几条流（重连时新旧交叠），全断了才算断开。
//   不带 view 的是旧版插件留下的画面：照常收事件，这里不认识它。
// - 看着的位置和它照的那一版（version）是一对，画面一起报来；连着、断开都只照那一版说，不拿文件现在的样子配。没说是哪一版的，只交原样的位置。
// - 断开的留 AWAY_MS，标 away；人关掉、换文件时画面说一声（gone），当场没。
// - 「多久前动的」由画面报上来的「多久没动」换算成模块的时刻：重连后重报一次、切到后台又回来，都不算动过。
// - 一份文件一个标签的页（报的时候带 alone）不报名单：它那个会话开过哪几份，照存着的画面记录说（screens.mjs 的 rosterOf，关掉了的也在里面），
//   变了由 boards.mjs 告诉这里，模块重启后头一次自己读一遍。这种页藏到后台时事件流还连着：连着只说明页面还在，「在眼前」要看它露没露。
// - 手机上这种页说不准自己有没有被盖住：盖住了可能还说露着，照样画圈、报看过。手机上一个会话同时只露得出一页，两件事分开答，都照人碰过哪一页
//   （touched：载入、又点开、按下、敲键；助手改它不算。by：是哪一页，同一页里换了画面还是它）：
//   谁在眼前，只看还开着的：几页都说露着时，认人最后碰过的那一页，别的当没在眼前；
//   报来的「看过了」算不算，看人最后碰的是不是报的这一页，按会话记着：那一页后来藏了、关了、断了都还是它，人碰了别的页才换。
// - 别的画面另报它的名单里还有哪几份（beside）：开着、没在眼前的。停在首页的没有事件流，隔一会儿来问一次（home），GRACE_MS 没来就算走了。
//   换文件时旧画面先走，新画面要过一会儿才报得来：走的那一下带着名单，TURN_MS 以内助手来指的照样认它开着；断线的（多半在重连）认 GRACE_MS。
// - 报得太长（画面自己会先截短，这里兜底）：丢掉看着的，照收选中的；选中的也收不下就记成「不知道选着什么」。不能拒掉了事：上一次报的还在，助手会拿到更早选的另一个。
//
// 助手指着的，每份文件一份，后指的顶掉先指的。指的时候说了只给一个会话的（上传目录里的文件，大家共用），下面说的画面都只算这个会话的，
// 别的会话来取、来收都当没有。什么时候没：
// - 哪一处的内容被改了，哪一处就收掉（spotAfter：谁改的都算），一处不剩就整个没；没碰到的跟着挪；
// - 人在任一个画面收掉、助手自己收掉；
// - 最后一个画面断开满 GRACE_MS（平常的重连不到这么久；断着时又来指，从那一刻重新算）；
//   人还没看过的，名单里有它的画面（亮一个点）也算画面，到人看过为止；一份文件一个标签的，那个会话开过它就算，一页都没开着也留着，
//   人回来时看得到。看过了点就灭，换走也不再亮；不在眼前时原样再指一次，算新的一次，再亮；
//   看没看过只认画面自己说的（saw：它画出来过的那一处的编号）：画面露着不算，那一处可能还没取到，人就换走了；
// - 在人眼前亮满 LIT_MS：页面不在眼前、在看旧版本、正套着面板的效果时没画出来，不算。
//
//
// 助手手上正弄着的（point 带 work），每份文件每个会话一块，和指着的互不相干；再圈一次就是挪过去。不是锁。
// 上传目录里的和指着的一样，只画给圈它的那个会话的画面。什么时候没：
// - 助手自己收掉；
// - 它这一轮结束，或会话从名单里没了（归档）。按圈的时候记下的那一轮变过没有判，不看「现在在不在跑」：名单可能晚到一步、还停在上一轮、
//   把几步并成一步。记哪一轮认发起调用的那一轮，调用没带就认名单里说的，都没有就等第一次知道的；
// - 认不出那一轮，会话在名单里（开始和结束并成了一步，或者圈上时那一轮已经完了）：最后一次写入以后满 UNCONFIRMED_MS；
// - 认不出那一轮，会话不在名单里、监听装不上：最后一次写入以后满 UNTRACKED_MS；
// - 没圈空地、归它的东西一样都不在了（白板）。
// 归哪些东西、跟着改动走：白板见格式适配器的 working；文字类的照批注的 followAnchor 跟，认不回来的记成丢了，框和那句话留着。
//
// 变了只在事件流里推 { type: 'focus', rev }，画面再来取：事件会在重连后补发，带着内容推的话，收掉的会又亮起来。
import { isDeepStrictEqual } from 'node:util';
import { randomBytes } from 'node:crypto';
import { BufferError } from './errors.mjs';
import { nameOf } from './files.mjs';
import { readViews } from './last.mjs';
import { KEEP_MS, LISTED, rosterOf } from './screens.mjs';

export const AWAY_MS = 5 * 60_000;
export const GRACE_MS = 10_000;
/** 停在首页的画面隔这么久问一次（页面的 opened.mjs 照着它定）。 */
export const HOME_ASKS_MS = 5000;
/** 换走的画面，它的名单还认这么久：下一个画面这时早报来了。 */
export const TURN_MS = 3000;
const MAX_BESIDE = 24; // 一个画面的名单最多认这么多份
export const LIT_MS = 30 * 60_000;
/** 认不出是哪一轮的框，最后一次写入以后留这么久。 */
export const UNTRACKED_MS = 30 * 60_000;
/** 名单里有这个会话、却一直没说过框是哪一轮的：最后一次写入以后留这么久。 */
export const UNCONFIRMED_MS = 15_000;
export const MAX_SPOTS = 10;
export const MAX_SAY = 40;
/** 助手指着的别的几份，眼前的页上最多列这么多行。 */
const MAX_POINTED = 3;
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
  for (const { path, before, after, ...by } of changes) {
    if (!paths.includes(path) || isDeepStrictEqual(before ?? null, after ?? null)) continue;
    const answer = format.anchorTouched?.(location, before ?? null, after ?? null, by);
    if (answer === undefined || answer.touched) return null;
    location = answer.location;
  }
  return location;
}

/** 画面说的「照的是哪一版、是不是在看旧版本、正试着哪块面板」，不像样的当没说。 */
const stageOf = ({ version, old, trying }) => ({
  version: Number.isInteger(version) ? version : null,
  old: old === true,
  trying: typeof trying === 'string' ? trying.slice(0, 80) : null,
});

/**
 * 交给助手时随请求带来的「正看着哪里」：{ version, old, trying, seeing, selected }，和 /focus 报的是同一份；不像样的回答 null。
 * 旧窗口送来的 { viewport, selected: [编号] } 只在这里换成现在的样子。
 */
export function sightOf(view) {
  if (!isObject(view)) return null;
  const { seeing, selected } = isObject(view.viewport) ? { seeing: view.viewport, selected: { ids: view.selected } } : view;
  return { ...stageOf(view), seeing, selected };
}

/** 助手配的那一小句：只当文字，换行和连着的空白压成一个空格；太长的拒绝，不截断。 */
export function sayOf(value, most = MAX_SAY) {
  if (value === undefined || value === null) return null;
  if (typeof value !== 'string') throw new BufferError('invalid', 'say 应为一小句文字');
  const text = value.replace(/[\s\p{Cc}]+/gu, ' ').trim();
  const { length } = [...text];
  if (length > most) throw new BufferError('invalid', `say 最多 ${most} 字，现在 ${length} 字。写短一点，细说的放在回复里；这次没亮`);
  return text || null;
}

/** `read(session)`：存着的画面记录（last.mjs 的 readViews），重启后补一次用；`now`、`timers`、`limits`：测试注入。 */
export function createFocus({ buffer, read, now = Date.now, timers = globalThis, limits: given }) {
  const limits = { away: AWAY_MS, grace: GRACE_MS, turn: TURN_MS, lit: LIT_MS, untracked: UNTRACKED_MS, unconfirmed: UNCONFIRMED_MS, ...given };
  const files = new Map(); // 文件编号 → { views: Map(画面 → …), point, work: Map(会话 → 框), emptyAt, litSince, timer }
  const homes = new Map(); // 停在首页的画面 → { session, alone, on, by, touched, visible, beside, gone, timer }
  const lastTouched = new Map(); // 会话 → 手机上人最后碰的是哪一页 { by, at }；那一页关了也记着
  const rosters = new Map(); // 会话 → { alone（用没用过一份文件一个标签的页）, files: Map(文件编号 → 登记的名字和目录) }，近的在前
  const turns = new Map(); // 会话 → 名单里说的正在跑的那一轮，没在跑是 null；不在名单里的没有
  let rev = 0; // 全部文件共用一个，只往前走：一份文件忘掉又想起来时也不倒退

  const fileOf = (id) => {
    if (!files.has(id)) files.set(id, { views: new Map(), point: null, work: new Map(), emptyAt: null, litSince: null, timer: null });
    return files.get(id);
  };
  const connected = (view) => view.streams > 0;
  /** 指着的一处、弄着的一片给不给会话 `session` 看：指、圈的时候给了 `only` 的，只给那一个。 */
  const meant = (mark, session) => mark?.only === undefined || mark.only === session;
  const onPhone = (view) => view.alone && view.on === 'ios';
  /** 手机上一份文件一个标签的页，同一个会话里还开着的别的页也说自己露着、人又后碰的它：这一页其实被盖着。同一页的另一个画面不算。别处判「在不在眼前」都经 facing。 */
  const covered = (view) => onPhone(view) && [...[...files.values()].flatMap(openViews), ...homes.values()]
    .some((one) => onPhone(one) && !one.gone && one.visible && one.session === view.session && one.by !== view.by && one.touched > view.touched);
  const facing = (view) => view.visible && !covered(view);
  /**
   * 这个画面说看过了，算不算。页面只在自己露着时才记画出来过，藏起来、关掉的那一下带来的也是露着时记下的，所以不看它这会儿露没露着。
   * 它不知道的只有一样：手机上自己有没有被盖着，由这里补：人最后碰的是它这一页才算（谁都没碰过的也算）。
   */
  const looking = (view) => !onPhone(view) || !lastTouched.has(view.session) || lastTouched.get(view.session).by === view.by;
  /** 人碰过这一页：不比记着的早，手机上最后碰的就换成它。 */
  const touch = (view) => {
    if (onPhone(view) && view.touched !== null && !(view.touched < lastTouched.get(view.session)?.at)) lastTouched.set(view.session, { by: view.by, at: view.touched });
  };
  const shows = (view) => connected(view) && facing(view) && !view.old && view.trying === null && !view.blank;
  const tell = (id) => {
    rev += 1;
    buffer.publish(id, { type: 'focus', rev });
  };
  const NONE = new Map();
  /** 会话 `session` 开过的几份，满 KEEP_MS 的不算（只在这里判）；没用过一份文件一个标签的不算。 */
  const rosterFor = (session) => (rosters.get(session)?.alone ? new Map([...rosters.get(session).files].filter(([, one]) => now() - one.at < KEEP_MS)) : NONE);
  /** 这个画面旁边还有哪几份。 */
  const besideOf = (view) => (view.alone ? rosterFor(view.session) : view.beside);
  const idsOf = (view) => new Set(besideOf(view).keys());
  const listOf = (ids) => new Set((Array.isArray(ids) ? ids : []).filter((one) => typeof one === 'string' && one !== '').slice(0, MAX_BESIDE));
  /** 这个画面的名单算不算数：连着的算；`lately`：刚换走的、刚断开的也算。 */
  const lists = (view, lately) => (connected(view) && !view.gone) || (lately && now() < view.listed);
  /** 名单里有 `id`、眼前不是它的画面（停在首页的，刚来问过就算；开过它的会话，一页都没开着也算）：[{ session, front（眼前那一份，在首页、没有页的没有） }]。 */
  const holders = (id, only, lately = false) => [
    ...[...files].flatMap(([front, file]) => [...file.views.values()].filter((view) => lists(view, lately)
      && (front === id && view.alone ? !facing(view) : besideOf(view).has(id) && (front !== id || view.gone))).map(({ session }) => ({ session, front }))),
    ...[...homes.values()].filter((home) => (lately || !home.gone) && besideOf(home).has(id)).map(({ session }) => ({ session })),
    ...[...rosters.keys()].filter((session) => rosterFor(session).has(id)).map((session) => ({ session })),
  ].filter(({ session }) => meant({ only }, session));
  const unseen = (id, session) => {
    const point = files.get(id)?.point;
    return point && !point.seen && meant(point, session) ? point : null;
  };
  /** `ids` 里哪几份该亮点：助手指着、人还没看过的。 */
  const dotted = (ids, session) => [...ids].filter((id) => unseen(id, session));
  /** 会话 `session` 开过的里头，助手指着、人还没看过的几份，后指的在前；`front`：眼前这份，不说它。没写话的用位置的叫法。名字照记着的说，现在打不打得开由页面去问。 */
  const pointedFor = (session, front) => [...rosterFor(session)].filter(([id]) => id !== front && unseen(id, session))
    .sort(([a], [b]) => files.get(b).point.at - files.get(a).point.at).slice(0, MAX_POINTED)
    .map(([id, one]) => ({ id, path: nameOf(one), say: files.get(id).point.say ?? files.get(id).point.spots[0].label }));
  /** `id` 的点亮了、灭了：名单里有它、眼前是别的画面来取。停在首页的自己会来问。 */
  const ripple = (id) => {
    for (const front of new Set(holders(id).flatMap((one) => one.front ?? []))) if (front !== id) tell(front);
  };

  /** 每次有变化、到了点都走这一遍：累计亮了多久，到时限的收掉，再排下一次。 */
  function settle(id) {
    const file = files.get(id);
    if (!file) return;
    timers.clearTimeout(file.timer);
    file.timer = null;
    const at = now();
    const views = [...file.views.values()].filter((view) => meant(file.point, view.session));
    if (views.some(connected) || (file.point && !file.point.seen && holders(id, file.point.only).length > 0)) file.emptyAt = null;
    else file.emptyAt ??= at;
    if (file.point && file.litSince !== null) file.point.lit += at - file.litSince;
    file.litSince = file.point && views.some(shows) ? at : null;
    if (file.point && (file.point.lit >= limits.lit || (file.emptyAt !== null && at - file.emptyAt >= limits.grace))) {
      const { seen } = file.point;
      file.point = null;
      file.litSince = null;
      tell(id);
      if (!seen) ripple(id); // 没人连着才收的，名单里有它的画面一个都不剩了，没有谁要告诉；露着却一直没画出来的，别的页还亮着点
    }
    // 认不出那一轮的框，最后一次写入以后还留多久：名单里有这个会话的，它要说早该说了。
    const patience = (session) => (turns.has(session) ? limits.unconfirmed : limits.untracked);
    for (const [session, frame] of file.work) {
      if (frame.confirmed || at - frame.at < patience(session)) continue;
      file.work.delete(session);
      tell(id);
    }
    for (const [key, view] of file.views) if (!connected(view) && at - view.goneAt >= limits.away) file.views.delete(key);
    if (file.views.size > MAX_VIEWS) {
      const old = [...file.views].filter(([, view]) => !connected(view)).sort(([, a], [, b]) => a.goneAt - b.goneAt);
      for (const [key] of old.slice(0, file.views.size - MAX_VIEWS)) file.views.delete(key);
    }
    if (file.views.size === 0 && !file.point && file.work.size === 0) {
      files.delete(id);
      return;
    }
    const waits = [...file.views.values()].filter((view) => !connected(view)).map((view) => view.goneAt + limits.away - at);
    if (file.point && file.emptyAt !== null) waits.push(file.emptyAt + limits.grace - at);
    if (file.litSince !== null) waits.push(limits.lit - file.point.lit);
    for (const [session, frame] of file.work) if (!frame.confirmed) waits.push(frame.at + patience(session) - at);
    if (waits.length === 0) return;
    file.timer = timers.setTimeout(() => settle(id), Math.max(1, Math.min(...waits)));
    file.timer?.unref?.();
  }

  /** 是哪一页，和人最后碰它是什么时候（报来的是多少毫秒以前）。两样是一对，少一样就当从没碰过。 */
  const touchOf = ({ by, touched }) => (typeof by === 'string' && VIEW_ID.test(by) && Number.isFinite(touched) ? { by, touched: now() - Math.max(0, touched) } : { by: null, touched: null });
  const viewOf = (file, key) => {
    if (!file.views.has(key)) file.views.set(key, { streams: 0, goneAt: now(), listed: -Infinity, gone: false, n: -1, session: null, alone: false, on: null, by: null, touched: null, visible: false, old: false, trying: null, blank: null, version: null, at: null, report: null, beside: new Set() });
    return file.views.get(key);
  };
  // 人关掉的那个画面：已经不算数了，编号再留一小会儿，好认出晚到的旧的一次。
  const forgotten = () => now() - limits.away + limits.grace;
  const checkView = (view) => {
    if (typeof view !== 'string' || !VIEW_ID.test(view)) throw new BufferError('invalid', 'view 应为画面的编号（字母、数字、下划线、连字符，最长 64）');
  };

  /** 画面这会儿开着的几个（断开不到 GRACE_MS 的算开着：多半在重连，连上就来取）。 */
  const openViews = (file) => [...file?.views.values() ?? []].filter((view) => !view.gone && (connected(view) || now() - view.goneAt < limits.grace));
  /** 里头在人眼前的。一份文件一个标签的页藏在后台时照样连着，不算；连上了还没报的，正在开，算。一页里换着看的，开着的就是眼前那份，露没露另说（shownAs 的 away）。 */
  const inFront = (file) => openViews(file).filter((view) => !view.alone || facing(view));
  const shownAs = (views) => views.map((view) => ({ session: view.session, away: !connected(view) || !facing(view), old: view.old, trying: view.trying, blank: view.blank }));

  /** 一个画面来了、走了、名单变了：助手指着的那几份重新算一遍还留不留。 */
  const rethink = (ids) => {
    for (const id of ids) if (files.get(id)?.point) settle(id);
  };
  const leaveHome = (key) => {
    const home = homes.get(key);
    if (!home) return;
    timers.clearTimeout(home.timer);
    homes.delete(key);
    rethink(idsOf(home));
  };

  /** 框跟着这一批改动走：指着的挪位置、这个会话新加的归进来、空了的收掉。 */
  function follow(id, file, { format, changes, actor, session, read }) {
    let moved = false;
    for (const [name, frame] of file.work) {
      const mine = actor === 'agent' && session === name;
      if (mine) frame.at = now();
      try {
        if (format.followAnchor) frame.spots = frame.spots.map((spot) => {
          const location = format.followAnchor(spot.location, changes);
          if (!location) return spot;
          moved = true;
          return { ...spot, location };
        });
        if (mine && format.working?.join(frame, changes, read)) moved = true;
        if (format.working?.empty(frame, read)) {
          file.work.delete(name);
          moved = true;
        }
      } catch (error) {
        console.warn(`「我在改这儿」的框没跟上改动（${id}）：${error.stack ?? error.message}`); // 一块算不出来不耽误别的
      }
    }
    if (moved) tell(id);
    settle(id);
  }

  const stopListening = buffer.onCommit?.((commit) => {
    const { id, format, changes } = commit;
    const file = files.get(id);
    if (file?.work.size) follow(id, file, commit);
    if (!file?.point) return;
    const spots = file.point.spots.flatMap((spot) => {
      const location = spotAfter(format, spot, changes);
      return location === null ? [] : [location === spot.location ? spot : { ...spot, location }];
    });
    const fewer = spots.length < file.point.spots.length;
    file.point = spots.length === 0 ? null : { ...file.point, spots };
    if (!fewer) return; // 只是挪了位置：画面自己跟着走
    tell(id);
    if (!file.point) ripple(id);
    settle(id);
  });

  /** 人收掉。编号对不上（已经换了一份、已经没了）就不动。 */
  const clear = (id, point) => {
    const file = files.get(id);
    if (file?.point && file.point.id === point) {
      file.point = null;
      tell(id);
      ripple(id);
      settle(id);
    }
    return { rev };
  };

  /** 会话 `session` 开过的几份换成 `files` 这些：该亮点的多了、少了，这个会话连着的页来取一次；少掉的那几份，助手指着的重新算还留不留。 */
  const enroll = (session, { alone, files: list }) => {
    const was = rosters.get(session)?.files ?? NONE; // 满了 KEEP_MS、一直没重新算过的也在里头
    const lit = new Set(dotted(rosterFor(session).keys(), session));
    rosters.set(session, { alone: alone || rosters.get(session)?.alone === true, files: new Map(list.map((one) => [one.id, one])) });
    const is = rosterFor(session);
    const differ = lit.symmetricDifference(new Set(dotted(is.keys(), session)));
    for (const [front, file] of files) {
      if ([...file.views.values()].some((view) => view.alone && view.session === session && lists(view)) && [...differ].some((id) => id !== front)) tell(front);
    }
    rethink([...was.keys()].filter((id) => !is.has(id)));
  };
  const reading = new Map(); // 会话 → 正在读的那一次

  return {
    clear,
    /** 会话 `session` 的画面记录变了（boards.mjs 存好以后叫）。 */
    viewed: (session, views) => enroll(session, rosterOf(views)),
    /**
     * 模块刚起来，还不知道会话 `session` 开过哪几份：从盘上补一次，读过、听说过就不读。没读成的什么都不记，下回再读：记一份空的，以后就当读过了。
     * `alone`：来问的就是一份文件一个标签的页；不给照记录里说的。
     */
    async recall(session, alone = false) {
      if (typeof session !== 'string' || session === '') return;
      if (read && !rosters.has(session)) {
        if (!reading.has(session)) reading.set(session, read(session).then(({ views }) => rosters.has(session) || enroll(session, rosterOf(views)), () => {}).finally(() => reading.delete(session)));
        await reading.get(session);
      }
      const roster = rosters.get(session);
      if (alone && roster && !roster.alone) enroll(session, { alone: true, files: [...roster.files.values()] });
    },
    /** 会话 `session` 在设备 `on` 上这会儿有页开着的几份（一份文件一个标签的）。`linked`：只认还连着的，刚断开的不算。 */
    openOn: (session, on, { linked = false } = {}) => new Set([...files].filter(([, file]) => openViews(file).some((view) => view.alone && view.session === session && view.on === on && (!linked || connected(view)))).map(([id]) => id)),
    /** 画面的事件流连上了（在回答那条流之前就登记）。回答断开时调的函数，多调几次也只算一次。 */
    connect(id, key) {
      checkView(key);
      const file = fileOf(id);
      const view = viewOf(file, key);
      view.streams += 1;
      view.gone = false;
      settle(id);
      rethink(idsOf(view));
      let left = false;
      return () => {
        if (left) return;
        left = true;
        view.streams -= 1;
        view.goneAt = view.gone ? forgotten() : now();
        if (!view.gone) view.listed = now() + limits.grace;
        settle(id);
        rethink(idsOf(view));
      };
    },
    /**
     * 画面报：{ view, n, session, visible, idle, version?, old?, trying?, blank?, seeing?, selected?, beside?, alone?, on?, touched?, by?, saw? }，或 { view, n, gone: true, beside?, saw? }（人关掉、换文件；`beside` 是走的时候的名单，刚离开的这份还在里面也算）。
     * `saw`：这个画面画出来过的那一处的编号，和现在指着的是同一处才算人看过了。
     * `n` 是这个画面的第几次报，晚到的旧的一次不算；`version`：位置照的是第几版，说不准不带；`idle`：看的、选的有多少毫秒没变了；`beside`：名单里别的几份；`alone`：一份文件一个标签的页，没有名单，`on` 是哪种设备；`touched`、`by`：手机上的才报，人多少毫秒以前碰过这一页、是哪一页（gone 那一报不带，照这个画面之前报过的认）。seeing、selected 的样子由格式的编辑器和适配器说好，这里只看长短。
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
          view.listed = now() + limits.turn;
        } else {
          // 流没连着也报得来，说明画面还在（正在重连、从后台整个恢复）：断开的时间从这时重新算。
          if (!connected(view)) view.goneAt = now();
          view.session = typeof body.session === 'string' ? body.session : null;
          view.alone = body.alone === true;
          view.on = typeof body.on === 'string' ? body.on : null;
          Object.assign(view, touchOf(body));
          touch(view);
          if (meant(file.point, view.session)) file.emptyAt = null;
          view.visible = body.visible === true;
          Object.assign(view, stageOf(body));
          view.blank = typeof body.blank === 'string' && body.blank !== '' ? body.blank.slice(0, 40) : null;
          view.report = report;
          view.at = now() - (Number.isFinite(body.idle) && body.idle > 0 ? body.idle : 0);
        }
        if (file.point && !file.point.seen && body.saw === file.point.id && looking(view)) {
          file.point.seen = true;
          ripple(id);
        }
        const was = idsOf(view);
        view.beside = listOf(body.beside);
        if (!view.gone) view.beside.delete(id);
        rethink(was.union(idsOf(view)));
      }
      settle(id);
      return { rev };
    },
    /** 停在首页的画面来问（`gone`：不在首页了，名单照走的时候的再认 TURN_MS）：名单是 `ids`，回答其中该亮点的 { beside }；一份文件一个标签的（`alone`）没有名单，回答 { beside: [], pointed }，同 current。 */
    home({ view: key, session = null, files: ids, gone, alone, on = null, touched, by }) {
      checkView(key);
      const was = homes.get(key);
      if (gone === true && !was) return { beside: [] };
      const beside = listOf(ids);
      timers.clearTimeout(was?.timer);
      const timer = timers.setTimeout(() => leaveHome(key), gone === true ? limits.turn : limits.grace);
      timer?.unref?.();
      const home = { session: typeof session === 'string' ? session : was?.session ?? null, alone: alone === true, on, ...touchOf({ by, touched }), visible: true, beside, gone: gone === true, timer };
      homes.set(key, home);
      touch(home);
      rethink(was ? idsOf(was).union(idsOf(home)) : idsOf(home));
      return { beside: gone === true ? [] : dotted(beside, session), ...(home.alone && !home.gone ? { pointed: pointedFor(session, null) } : {}) };
    },
    /**
     * 会话 `session` 的画面该亮着的：{ rev, point, work, beside, pointed? }。`point` 没有为 null，`seen` 说人看过它没有；`work` 是手上正弄着的几片；`beside` 是画面 `key` 的名单里该亮点的几份；
     * `pointed`：`key` 是一份文件一个标签的页才有，这个会话开过的别的几份里助手指着、人还没看过的 [{ id, path, say }]，后指的在前，最多 MAX_POINTED 份。
     */
    current(id, session, key) {
      const file = files.get(id);
      const point = file?.point;
      return {
        rev,
        beside: dotted(file?.views.get(key)?.beside ?? [], session),
        ...(file?.views.get(key)?.alone ? { pointed: pointedFor(session, id) } : {}),
        point: point && meant(point, session) ? { id: point.id, seen: point.seen, session: point.session, over: point.over, say: point.say, spots: structuredClone(point.spots) } : null,
        work: [...file?.work.values() ?? []].filter((frame) => meant(frame, session)).map((frame) => ({
          id: frame.id, session: frame.session, say: frame.say, spots: structuredClone(frame.spots),
          ...(frame.anchor ? { anchor: structuredClone(frame.anchor) } : {}),
          ...(frame.area ? { area: { ...frame.area } } : {}), ...(frame.ids ? { ids: [...frame.ids] } : {}),
        })),
      };
    },
    /**
     * 有画面报过的文件：[{ id, views: [{ session, away, old, trying, version, at, seeing, selected, lost? }] }]，不在这里排序、不核对谁能看。
     * `version`：seeing、selected 照的是第几版，不知道为 null；`at`：什么时候动的；`lost`：选着东西，但收不下，不知道是什么。
     */
    list() {
      return [...files].map(([id, { views }]) => ({
        id,
        views: [...views.values()].filter((view) => view.report !== null).map((view) => ({
          session: view.session, away: !connected(view) || !facing(view), old: view.old, trying: view.trying, version: view.version, at: view.at, ...view.report,
        })),
      })).filter(({ views }) => views.length > 0);
    },
    /**
     * 助手指。`spots`：[{ anchor, label, location }]（适配器的 anchorFor）。回答画面 [{ session, away, old, trying, blank }]；没有画面开着就不记，回答空的。
     * 后三样有一样的，这会儿圈不出来（`blank`：为什么，画面自己说的）；还记着，画得出来了就亮。
     * 没在谁眼前、但在哪个画面的名单里的（会话开过它的）也记下（held 说得出）：那些画面亮一个点，换过去就看得到；回答照旧是空的。
     * 断开不到 GRACE_MS 的算开着：多半在重连，连上就来取。给了 `only` 就只认、只回答自报是这个会话的画面，一个都没有就不记；记下了也只给它看。
     */
    point(id, { session, say, spots, only }) {
      const open = inFront(files.get(id)).filter((view) => meant({ only }, view.session));
      if (open.length === 0 && holders(id, only, true).length === 0) return [];
      const file = fileOf(id);
      if (file.emptyAt !== null) file.emptyAt = now(); // 说了亮着，就等满一整段：不然断线快满时来指的，人连回来时已经没了
      const before = file.point;
      const same = before && before.session === session && before.say === say && isDeepStrictEqual(before.spots, spots);
      if (!same) {
        file.point = { id: `p-${randomBytes(6).toString('hex')}`, session, only, say, spots, over: only === undefined && before !== null && (before.session !== session || before.over), lit: 0, seen: false, at: now() };
        file.litSince = null;
        tell(id);
        ripple(id);
      } else {
        // 说了亮着，就从这时起亮满一整段。
        before.lit = 0;
        file.litSince = null;
        before.at = now();
        // 看过、已经换走的：点早灭了，再亮起来。换个编号：藏在后台的那一页还记着「这一处画出来过」，照旧编号报一声就又算看过了。
        if (open.length === 0 && before.seen) {
          Object.assign(before, { id: `p-${randomBytes(6).toString('hex')}`, seen: false });
          tell(id);
          ripple(id);
        }
      }
      settle(id);
      return shownAs(open);
    },
    /** `id` 没在眼前、但在哪个画面的名单里，或者哪个会话开过。`only` 同 point。 */
    held: (id, only) => holders(id, only, true).length > 0,
    /** 会话 `session` 开过哪几份：[{ id, front? }]，在眼前的在前；没在眼前的最多 LISTED 份，近的先留。 */
    opened(session) {
      const front = [...files].filter(([, file]) => inFront(file).some((view) => view.session === session)).map(([id]) => id);
      const known = [...[...files.values()].flatMap((file) => [...file.views.values()].filter((view) => lists(view, true))), ...homes.values()].filter((one) => one.session === session);
      const rest = new Set([...rosterFor(session).keys(), ...known.flatMap((one) => [...one.beside])]);
      return [...front.map((id) => ({ id, front: true })), ...[...rest].filter((id) => !front.includes(id)).slice(0, LISTED).map((id) => ({ id }))];
    },
    /**
     * 助手圈一片在改的。`turn`：发起调用的那一轮（没有为 null）；`at`：调用时给的那一处（认是不是又圈了同一处）；`spots` 同 point；
     * `area`：{ x, y, w, h } 或 null；`ids`：归框的元素编号，没有这回事的格式给 null。回答开着的画面；没在人眼前、没有画面开着也记着，回答空的。
     * 给了 `only` 就只回答自报是这个会话的画面，框也只画给它（和 point 一样；没有画面开着照记）；没给的画给开着这份文件的每一块画面。
     */
    work(id, { session, turn = null, at, say, spots, anchor, area = null, ids = null, only }) {
      const file = fileOf(id);
      const known = turns.get(session);
      const noted = turn ?? known ?? null;
      const state = { turn: noted, confirmed: noted !== null && known === noted, stale: known ?? null, at: now() };
      const before = file.work.get(session);
      // 同一轮里又圈同一处（工具是可以重发的）：还是那一块，归它的东西留着，话和位置照新的。
      if (before && isDeepStrictEqual(before.asked, at) && (before.turn === null || noted === null || before.turn === noted)) {
        const changed = before.say !== say || !isDeepStrictEqual(before.spots, spots);
        Object.assign(before, { say, spots, anchor, at: state.at }, before.turn === null ? state : {});
        if (changed) tell(id);
      } else {
        file.work.set(session, { id: `w-${randomBytes(6).toString('hex')}`, session, only, asked: at, say, spots, anchor, area, ids: ids && new Set(ids), ...state });
        tell(id);
      }
      const open = inFront(file).filter((view) => meant({ only }, view.session));
      settle(id);
      return shownAs(open);
    },
    /** 助手收掉自己的框：回答 'cleared'，本来就没有回答 'none'。 */
    unwork(id, session) {
      if (!files.get(id)?.work.delete(session)) return 'none';
      tell(id);
      settle(id);
      return 'cleared';
    },
    /** 名单里这个会话正在跑的那一轮变了：没在跑是 null；从名单里没了不给。 */
    turn(session, value) {
      if (value === undefined) turns.delete(session);
      else turns.set(session, value);
      for (const [id, file] of files) {
        const frame = file.work.get(session);
        if (!frame) continue;
        const over = value === undefined // 归档了、从名单里没了
          || (frame.turn !== null && value !== frame.turn && (frame.confirmed || (value !== null && value !== frame.stale)));
        if (over) {
          file.work.delete(session);
          tell(id);
        } else if (value !== null && (frame.turn === null || frame.turn === value)) {
          Object.assign(frame, { turn: value, confirmed: true });
        }
        settle(id);
      }
    },
    /** 助手自己收掉：回答 'cleared'，本来就没有回答 'none'，亮着的是别的会话指的不动、回答 'other'。 */
    unpoint(id, session) {
      const point = files.get(id)?.point;
      if (!point || !meant(point, session)) return 'none';
      if (point.session !== session) return 'other';
      clear(id, point.id);
      return 'cleared';
    },
    close() {
      stopListening?.();
      for (const one of [...files.values(), ...homes.values()]) timers.clearTimeout(one.timer);
      files.clear();
      homes.clear();
      rosters.clear();
      lastTouched.clear();
    },
  };
}

const stores = new WeakMap();
/** 同一个缓冲层的路由和工具用同一份；`state`：插件状态目录，画面记录从那里补。 */
export function focusFor(buffer, state) {
  if (!stores.has(buffer)) stores.set(buffer, createFocus({ buffer, ...(state ? { read: (session) => readViews(state, session) } : {}) }));
  return stores.get(buffer);
}
