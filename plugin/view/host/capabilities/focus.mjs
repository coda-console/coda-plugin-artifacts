// focus 能力（OA 契约之外，我们加的）：人正看着哪、选着什么报给模块，助手在画面上指着的几处、手上正弄着的几片取来给编辑器画。路由见 docs/module-api.md 第 16 节。
// 和格式无关，每个编辑器都用这一份；编辑器只交一个「现在看着哪」的函数（watch），动了叫一声，多久报一次、什么算没变都在这里定：
// - 停手 REST_MS 报；一直在动时最多 LIMIT_MS 一次；和上次报的一样就不报，没有心跳。
// - 看着的位置和它照的那一版（编辑器说的 at）是一对，一起看、一起报。人没动、只是版本换了，也攒一攒补报一次，不算人动过。
// - 看和报分开：动了当场就看一眼记下（一下里叫几次只看一次），报照上面的节奏。等到要报时才看，人取消了选中、转头去了聊天框，就和系统清掉的分不出了。
// - 页面没有焦点时选中的变少了不算（没选了，或只剩整张、说不出是哪几个字）：人去聊天框里打「把这个改大」，选区可能被系统清掉，选的还是刚才那一样。
//   没有焦点时人刚在这一页里点过（PRESS_MS 以内）的例外：手机上点画布，页面不一定拿到焦点，点空处取消选中就是没选了。按的时候有焦点的不算：没了焦点是人刚去了别处。
//   反过来，系统可能先清掉选区、紧接着才说失焦（iPhone 上点聊天框，网页交出输入时是这个次序）：少掉之前人没在这一页按过、敲过，REST_MS 以内又失了焦，也不算。
// - 一次报不了太长：编号（ids）、选着的几处（places）太多时只报前一截，另带 total 说一共几个；选中的先保，看得见的先丢。
// - 页面藏起来、又露出来，当场报；重连以后重报一次（模块可能换过进程）。「多久没动」（idle）按这一页自己的钟量，这几种都不算动过。
// - 换文件、关掉文件：说一声就不再报。整个视图被收走分不清是收起还是关掉，不说，按断线算。
// - 「停在哪、怎么看」（watch 的第二个函数）不报给模块的焦点：照同样的节奏、藏起来和换走的那一下（leave）各问一次，变了交给 `keepStay`，画面自己记着（screen.mjs）。这里不认识它写的是什么。
// - 名单里别的几份（beside）跟着一起报：助手指着其中一份时，模块说得出「开着、没在眼前」。哪几份该亮点随指着的一起取，报成了再取才作数。
// - 一份文件一个标签的页没有名单：只说自己是这种（alone）、在哪种设备上（on），模块照这个会话开过哪几份说（lib/focus.mjs）。藏到后台时事件流还连着，全靠 visible。
//   手机上这种页还说人最后碰它的那一刻（touched，见 ../touched.mjs）：它说不准自己有没有被盖住，由模块照这个认哪一页在眼前、人看没看见。
//   每一报都带，重报不变。关掉的那一报（gone）也带：人刚碰的那一下可能还没报，列表那个画面已经带着它问过了，不带就会被当成别的页碰得晚。
//   人碰了、别的都没变时也报，TOUCH_MS 里合成一次。它画出来了也不等于人看过：带他去过、或圈正画着时他碰了这一页才算。
// - 指着的那一处画出来过，也跟着一起报（saw）：模块只凭它认人看过了，别的页名单里的点才灭。画没画出来只听编辑器说（capability.drew），
//   这里不照取到没有、在不在看旧版本去猜；页面那时露着才算。头一次算上了照平常的节奏报一次。
// 报出去、取回来、把人收掉的告诉模块，各是一条「跟上」（keep-up.mjs）：没成自己再来，报的总是最新的，换了纪元路上的作废。
// 晚到的旧的一次报告，模块按第几次（n）认出来，不算。
//
// 指着的、正弄着的：事件只说变了（{ type: 'focus' }），内容去取；画面一开也取一次（开之前圈的要看得到）。正弄着的人收不掉，跟着取到的走。人收掉的当场不画，告诉成了、或取到的已经不是它了为止。
// 模块是旧版、没有这几条路由时（not_found；没有这个文件编号也是这个码），安静地停着，又取了快照、重新连上再试。
import { sessionName } from '../delivery-state.mjs';
import { keepUp, LIMIT_MS as ATTEMPT_MS } from '../keep-up.mjs';
import { createLink } from '../link.mjs';
import { ALWAYS } from '../shown.mjs';
import { call } from '../service.mjs';

export const REST_MS = 300;
export const LIMIT_MS = 2000;
const TOUCH_MS = 2000;
export const PRESS_MS = 500; // 没有焦点时按下、抬起，这么久之内选区变了，算这一下点出来的
const MAX_REPORT = 16_384; // 「看着哪、选着什么」的 JSON 上限，和模块的（lib/focus.mjs）一样
const SETTLES = new Set(['change', 'read', 'write-end', 'checked', 'editor-sync']); // 这几样之后，画面上的可能是另一版了
const missing = (error) => error.code === 'not_found';

/** 太长的截短：两样里的 `ids`、`places`（第二处起，所以 `total` 要多数一处）只留放得下的前一截，另带 `total`。选中的放完还有地方才放看得见的。不长的原样还。 */
export function fitted(report) {
  if (JSON.stringify(report).length <= MAX_REPORT) return report;
  const listOf = (one) => ['ids', 'places'].find((name) => Array.isArray(one?.[name]));
  const bare = (one) => {
    const name = listOf(one);
    return name ? { ...one, [name]: [], total: one[name].length + (name === 'places' ? 1 : 0) } : one;
  };
  const cut = { ...report, seeing: bare(report.seeing), selected: bare(report.selected) };
  let room = MAX_REPORT - JSON.stringify(cut).length;
  for (const key of ['selected', 'seeing']) {
    const name = listOf(report[key]);
    if (!name) continue;
    const all = report[key][name];
    let n = 0;
    while (n < all.length && (room -= JSON.stringify(all[n]).length + 1) >= 0) n += 1;
    if (n === all.length) cut[key] = report[key];
    else cut[key][name] = all.slice(0, n);
  }
  return cut;
}

/** 编辑器说的「正看着哪、选着什么」照给模块的样子写；`version`：是照哪一版说的，不是整数就不带。 */
const told = ({ seeing = null, selected = null, old = false, trying = null }, version) => ({ ...(Number.isInteger(version) ? { version } : {}), ...(old ? { old: true } : {}), ...(trying === null ? {} : { trying }), ...fitted({ seeing, selected }) });

/**
 * `view`：这个画面的编号，和事件流带的是同一个；`link`：认纪元的那一处；`recipients`：会话叫什么从它的清单里找；`shown`：这一页露着没有（../shown.mjs）；`page`、`limit`：测试注入。
 * `stayed()`：上次停在哪（只给编辑器一次）；`keepStay(stay)`：现在停在哪。
 * `opened`：名单 { others()（别的几份的编号）, all()（连这一份）, lit(ids, pointed)（该亮点的几份、助手指着的别的几份）, saw()（这一份的看过了）, onChange(run) }；
 * `alone`：一份文件一个标签的页，是 { on（哪种设备）, touched（手机上才有：touched.mjs 的那一份） }。
 * `brought`：头一次取到的那一处要不要带人过去。'dot'：看见这一份的点才换过来的，带；'click'：人点着打开的、没说去哪一处，那一处人还没看过才带。
 * 回答 { capability, take(event), bring(), pulled(), leave(), close() }；`bring()`：开着时人又点了这一份、没说去哪一处，还没看过的那一处带他过去；
 * `pulled()`：指着的取到过一次为止（没取成抛错）；`leave()` 要在编辑器卸下以前叫。
 */
export function connectFocus({ id, view, session, link = createLink(), recipients, stayed = () => undefined, keepStay = () => {}, opened = { others: () => [], all: () => [], lit() {}, saw() {}, onChange: () => () => {} }, alone = null, brought = null, shown = ALWAYS, page = globalThis.document, limit = ATTEMPT_MS }) {
  const base = `files/files/${id}/focus`;
  const controller = new AbortController();
  const { signal } = controller;
  let met = false; // 接上过没有

  // ---- 报 ----
  let look = null;
  let stay = null; // 停在哪、怎么看
  let kept = null; // 上次交出去的
  let timer = null;
  let since = null; // 这一阵从什么时候开始动的
  let last = null; // 上次看到的 { seeing, selected, old, trying }，和它是什么时候变成这样的
  let blank = null; // 这会儿圈不出来的缘故，没有为 null；网页停下、又跑起来不算人动过
  let changedAt = 0;
  let at = null; // 上面看到的是照哪一版说的；说不准是 null
  let sent = null; // 模块已经收到的那一份（JSON）；说不准是 null
  let count = 0;
  let pressed = -Infinity; // 上一次在这一页里按下或抬起，那一刻页面没有焦点；有焦点的不记
  let acted = -Infinity; // 上一次在这一页里按下、抬起、敲键，不管有没有焦点
  let dropped = null; // 有焦点时没人按、没人敲，选中的自己变少了：{ selected（少掉之前的）, at }
  const touched = alone?.touched;
  const stamp = () => (touched ? { touched: touched.at() } : {});

  /** `now` 说的全在 `was` 里：没有比它多出什么。 */
  const within = (now, was) => Boolean(was) && Object.entries(now ?? {}).every(([key, value]) => JSON.stringify(value) === JSON.stringify(was[key]));
  const sample = () => {
    const now = look?.() ?? null;
    if (!now) return;
    const { seeing = null, selected = null, old = false, trying = null } = now;
    at = Number.isInteger(now.at) ? now.at : null;
    blank = now.blank ?? null;
    const when = performance.now();
    const away = page?.hasFocus?.() === false && when - pressed > PRESS_MS;
    if (dropped && when - dropped.at > REST_MS) dropped = null;
    const before = dropped?.selected ?? last?.selected;
    // 效果盖上、收起时选着的跟着变，是编辑器说的，不是系统清的。
    const kept = trying === (last?.trying ?? null) && within(selected, before);
    if (away || !kept) dropped = null;
    else if (!dropped && when - acted > PRESS_MS && JSON.stringify(selected) !== JSON.stringify(before)) dropped = { selected: before, at: when };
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
  let listed = null; // 模块知道的名单
  let painted = null; // 编辑器说画面上现在画着的那一处
  let drawn = null; // 露着的时候画出来过的那一处
  let looked = null; // 人看着画出来的（手机上：画着时他碰了这一页的）、或带他去过的那一处。藏着时画好、切过来才算上 drawn 的不在里头：点着切过来，还得带他去
  /** 现在指着的这一处，人看着画出来过没有：是就带上它的编号。 */
  const saw = () => {
    if (point && painted === point.id && shown.now()) drawn = point.id;
    return point && drawn === point.id ? { saw: drawn } : {};
  };
  const report = () => {
    const beside = alone ? [] : opened.others();
    return { visible: shown.now(), ...told(last, at), ...(blank === null ? {} : { blank }), ...(alone ? { alone: true, on: alone.on } : beside.length > 0 ? { beside } : {}), ...saw() };
  };
  // 重连、换了纪元重报一次：模块可能换过进程。要在 push 听见之前排上，由它等停手。
  link.on(() => {
    met = true;
    sent = listed = null;
    moved();
  });
  const push = keepUp({
    link, limit,
    run(to) {
      if (!look || timer !== null) return sent; // 还在动：停手了再报
      sample();
      const key = last && JSON.stringify([report(), touched?.at()]);
      if (key === null || key === sent) return sent;
      sent = null; // 没听到准话，也可能收下了：人又变回上次报成的那样时照样要报
      count += 1;
      return call(base, { view, n: count, session, idle: Math.round(performance.now() - changedAt), ...stamp(), ...report() }, { signal: to }).then(() => key);
    },
    landed: (key) => {
      sent = key;
      const now = key && JSON.stringify(alone ? 'alone' : JSON.parse(key)[0].beside ?? []);
      if (!now || now === listed) return;
      const need = alone || listed !== null || now !== '[]'; // 只开着一份的，没有点可亮
      listed = now;
      if (need) pull.nudge();
    },
    rests: missing,
  });
  /** 停在哪变了就交出去。说不出（正文还没画出来、盖着效果）的不算，留着上次的。 */
  const rest = () => {
    let now = null;
    try {
      now = stay?.() ?? null;
    } catch {
      // 正文换了、画面还没重画：下一次停手再看。
    }
    const said = now && JSON.stringify(now);
    if (!said || said === kept) return;
    kept = said;
    keepStay(now);
  };
  const offOpened = opened.onChange(() => look && !alone && JSON.stringify(opened.others()) !== listed && moved());
  const flush = () => {
    clearTimeout(timer);
    timer = null;
    since = null;
    rest();
    push.nudge();
  };
  const moved = () => {
    if (!look || signal.aborted) return;
    const now = performance.now();
    glance();
    since ??= now;
    clearTimeout(timer);
    timer = setTimeout(flush, Math.max(0, Math.min(REST_MS, since + LIMIT_MS - now)));
  };
  const seen = () => {
    if (!shown.now()) looked = drawn;
    if (look) flush();
  };
  shown.onChange(seen, signal);
  /** 人在这一页里按下、抬起、敲键。按在隔离框里的宿主听不见，编辑器转告（watch 回答的 pressed）。 */
  const act = (type) => {
    acted = performance.now();
    dropped = null;
    if (type !== 'keydown') pressed = page?.hasFocus?.() === false ? acted : -Infinity;
  };
  for (const type of ['pointerdown', 'pointerup', 'keydown']) page?.addEventListener?.(type, () => act(type), { signal, capture: true });
  for (const type of ['focus', 'blur']) page?.defaultView?.addEventListener(type, moved, { signal });

  let late = null;
  let toldAt = -Infinity;
  const offTouched = touched?.onMark((pressed) => {
    if (pressed && point && painted === point.id) looked = point.id;
    late ??= setTimeout(() => {
      late = null;
      toldAt = performance.now();
      push.nudge();
    }, Math.max(0, toldAt + TOUCH_MS - performance.now()));
  });

  // ---- 指着的 ----
  const listeners = new Set();
  let point = null;
  const cleared = new Set(); // 人收掉过的
  let due = null; // 要带人过去的那一处
  let untold = null; // 收掉了、还没告诉成模块的；模块那边同时只有一处
  let work = []; // 助手手上正弄着的几片
  const changed = () => {
    for (const listener of [...listeners]) listener();
  };
  const show = (next, going = work) => {
    if (JSON.stringify([next, going]) === JSON.stringify([point, work])) return;
    point = next;
    work = going;
    changed();
  };
  const pull = keepUp({
    link, limit,
    run: (to) => call(`${base}?session=${encodeURIComponent(session)}&view=${view}`, undefined, { signal: to }),
    landed({ point: got, work: going = [], beside, pointed }) {
      if (listed !== null) opened.lit(beside, pointed);
      const { seen = false, ...now } = got ?? {};
      const off = got && cleared.has(now.id);
      const go = got && !off && (brought === 'dot' || (brought === 'click' && !seen && looked !== now.id));
      if (go) due = looked = now.id;
      else if (brought && due !== now.id) due = null; // 又点的那一下已经定了带去这儿，编辑器还没来得及画的，留着
      brought = null;
      untold = off ? now.id : null; // 已经不在了的，不用再说
      const was = point;
      show(got && !off ? now : null, going);
      if (go && point === was) changed();
      if (off) tell.nudge();
    },
    rests: missing,
    missed: (error) => missing(error) && show(null, []),
  });
  const tell = keepUp({
    link, limit,
    async run(to) {
      const one = untold;
      if (one) await call(`${base}/clear`, { point: one }, { signal: to });
      return one;
    },
    landed(one) {
      if (untold === one) untold = null;
    },
    rests: missing,
  });
  const nameOf = (from) => recipients?.get().options.find((one) => one.id === from)?.label ?? sessionName(from);

  return {
    /** 这一刻正看着哪里，样子同报给模块的；编辑器没登记、还没画出来为 null。只看一眼，不算报。 */
    now() {
      const seen = look?.() ?? null;
      if (!seen) return null;
      return told(seen, seen.at);
    },
    capability: {
      watch(provide, where) {
        look = provide;
        stay = where ?? null;
        moved();
        pull.nudge();
        return {
          moved,
          pressed() {
            act('pointerdown');
            touched?.mark(true);
          },
          stop() {
            if (look !== provide) return;
            look = stay = null;
            clearTimeout(timer);
            timer = null;
          },
        };
      },
      stayed() {
        const was = due === null ? stayed() : undefined; // 要带人去助手指的那一处：不先回上次停的地方
        stayed = () => undefined;
        return was;
      },
      /** `from`：不是这个会话指的、或顶掉过别的会话指的，才说是谁。 */
      point() {
        if (!point) return null;
        const mine = point.session === session;
        return { id: point.id, session: point.session, say: point.say, from: mine && !point.over ? null : mine ? '本会话' : nameOf(point.session), spots: point.spots };
      },
      /** 人是为这一处换过来的：该带他过去。只说一次。 */
      brought(one) {
        const yes = due === one;
        if (yes) due = null;
        return yes;
      },
      /** `from`：同一份文件里不止一个会话在弄时才说是谁。 */
      work() {
        const several = new Set(work.map((one) => one.session)).size > 1;
        return work.map((one) => ({ ...one, from: !several ? null : one.session === session ? '本会话' : nameOf(one.session) }));
      },
      onChange(listener) {
        listeners.add(listener);
        return () => listeners.delete(listener);
      },
      clear(one) {
        cleared.add(one);
        if (point?.id === one) show(null);
        untold = one;
        tell.nudge();
      },
      /** 画面上现在画着的是 `one`，收了是 null。当场就算，不等停手：换走时编辑器先收圈，这里后关。 */
      drew(one) {
        const was = drawn;
        painted = one;
        if (!saw().saw || drawn === was) return;
        if (!touched) looked = drawn;
        moved();
      },
    },
    take(event) {
      for (const { type } of link.take(event)) {
        if (type === 'focus') pull.nudge();
        else if (SETTLES.has(type) && look) moved();
      }
    },
    bring() {
      if (point && looked !== point.id) {
        due = looked = point.id;
        changed();
      }
      brought = 'click'; // 手上的可能是旧的：藏着时又指了别处，还没取到
      pull.nudge();
    },
    pulled: () => pull.settled(),
    leave: rest,
    close() {
      if (signal.aborted) return;
      clearTimeout(timer);
      clearTimeout(late);
      offTouched?.();
      for (const line of [push, pull, tell]) line.close();
      controller.abort();
      offOpened();
      listeners.clear();
      const seen = saw();
      if (seen.saw) opened.saw(); // 不等下一个画面取回来
      // 还没接上就作废的，模块没见过这个画面，不用说。
      if (met) void call(base, { view, n: (count += 1), gone: true, beside: opened.all(), ...stamp(), ...seen }, { limit }).catch(() => {}); // 不跟着页面中止：正要靠它说一声
    },
  };
}
