// 离开现在这个文件的两条路：
// 一、页内换（switcher）：换到另一个文件、回首页。不跳转、不重新载入页面，也不等后台清「上次打开」——清和记由 boot.mjs 按先后在后台发。
// 二、重新载入视图（reloader）：只留给「重新打开」和启动停住时的「重新载入」。
// 两条路在编辑器里还有没保存的改动（save-state.mjs 的 unsaved()）时都先在页内确认，不用 confirm()：视图的框没有 allow-modals，弹窗会被直接拦掉。
// 两条路用同一处确认，开始一条前先把另一条 cancel()。
//
// reloader：用脚本把地址设回入口地址，不整页重载（reload）。Coda 客户端只放行插件框架里 navigationType 为 .other、地址正好是入口地址的导航
// （docs/spike/platform-findings.md 第 3.7 节）；整页重载的导航类型是 .reload，会被取消，页面什么都不变。入口地址在页面启动时记下（去掉 # 之后的部分）。
// 跳转发出后约 2 秒页面还在，就是被挡了：写明没能重新载入，给「再试一次」。客户端收起侧栏、切会话都留着原来的页面，关掉视图再打开还是同一页，所以不这么劝。
// 「重新打开」有没保存的改动时三个选择：等保存完（保存完自动跳）、放弃改动现在就重新打开、取消。等的过程中保存状态每变一次（refresh）重新看一遍：
// 改动真的存下了（unsaved() 为 null，只认保存状态这一个来源）才跳；等的时候只要出现存不了的改动（含编辑器丢掉的、模块写不进文件的，哪怕同时还有别的在保存），
// 这次等待就作废、退回确认（不再提供「等」），之后别的改动写成功、把保存状态清干净也不会再自动跳，确认里写明等的时候有改动没存下。
// 模块已收下、只是没写进文件的改动（held）离开不会丢：确认里单独说明，不叫「放弃」。
//
// switcher：点了就有反应。换到另一个文件时先让模块打开一次、取一次快照，打不开就留在原来的文件；回首页、换会话不问。
// 然后看有没有没保存的改动：有就先存（不用人选，写明在存，可以「留在这里」或「放弃改动，照样换」）；存不下就停在原地说清楚。
// 先问后存，是因为放弃只管点的那一刻的那些字：问后台要好几秒，编辑器不锁，点完还要等的话，接着写的字会跟着丢。
// 等了 SLOW_MS 写「插件还没回应，已经等了 N 秒」，给「再试一次」；过了 STUCK_REPORT_MS 或失败了，经 note 存一份诊断，写明停在哪一步。

import { asError } from './report-words.mjs';

/** 跳转发出后等多久，页面还在就算没跳成。 */
export const STUCK_MS = 2000;
/** 页内换文件：等多久开始写已经等了几秒；等多久存一份诊断。 */
export const SLOW_MS = 3000;
export const STUCK_REPORT_MS = 10_000;

/** 入口地址：启动时的 location.href 去掉 # 之后的部分。 */
export const entryOf = (href) => href.split('#')[0];

/** 跳转被挡时的说明。 */
export const STUCK_TEXT = '没能重新载入视图。再试一次；还不行就退出 Coda 重开。';

/** 会丢的：还在保存的、存不了的。不会丢的（held）另说。 */
const losingOf = (info) => [info.settling && '还有改动没保存完', info.lost > 0 && (info.again ? '刚写的还没存上' : `有 ${info.lost} 处改动存不了、不会再重试`)].filter(Boolean);

/**
 * 重新打开前的确认。`info` 是还没保存的改动（save-state.mjs 的 unsaved()，没有就是 null；带 again 的是文字刚写的没被收下，再改还会交，不说不会再重试），
 * `status` 是现在的保存状态，`waiting` 为真是选了「等保存完」之后，`voided` 为真是等的时候出现过存不了的改动、这次等待已作废。
 * `file`：打开的这种文件怎么叫（格式说明的 words.file）。回答 { text, choices: [{ id, label }] }（id 是 wait、discard、cancel）。
 */
export function leaveNotice({ info, status, waiting, voided = false, file = '白板' }) {
  const choices = [];
  let text;
  let loses = false; // 离开会丢改动
  if (waiting) {
    loses = true;
    text = `正在等改动保存完，保存好就重新打开（${status}）。`;
  } else if (!info) {
    text = voided ? '等保存的时候有改动没存上，不自动重新打开了。其余的已经保存好，可以重新打开。' : '改动都保存好了，可以重新打开。';
  } else {
    const losing = losingOf(info);
    const held = `改动已由插件收下，还没写进${file}文件`;
    const rest = losing.length
      ? `${losing.join('，')}。现在重新打开，${info.held ? '这些' : ''}没存上的改动会丢掉${info.held ? `；另有${held}，不会丢` : ''}（${status}）。`
      : `${held}。现在重新打开不会丢它们（${status}）。`;
    // 等的时候丢过改动、现在保存状态里已经看不出（被后来的写清掉了）：补一句，别让人以为都存下了。
    text = (voided && !info.lost && !info.held ? '等保存的时候有改动没存上。' : '') + rest;
    if (info.settling && !info.lost && !info.held) choices.push({ id: 'wait', label: '等保存完再重新打开' });
    loses = losing.length > 0;
  }
  choices.push({ id: 'discard', label: loses ? '放弃改动，现在重新打开' : '重新打开' }, { id: 'cancel', label: '取消' });
  return { text, choices };
}

/**
 * 重新载入的控制：`show({ text, again })` 显示提示（again 是「再试一次」），`show(null)` 收起。回答：
 * - reopen()：跳回入口；
 * - confirmReopen()：同上，但 `unsaved()` 不为 null（没有没保存的改动时是 null，否则是 { settling, lost, held }）时先页内确认：
 *   `ask({ text, choices: [{ id, label, run }] })` 交给外壳画，选定之前不跳；`ask(null)` 收起；
 * - refresh()：保存状态变了，确认还开着（或在等保存）就重新看一遍；
 * - cancel()：收起确认和提示，作废在等的。
 * 人选了「放弃改动，现在重新打开」，跳之前调 `discard()`（把给这些改动留的底清掉，不然新的一页又补回来）；它回答的函数在没走成时调，改动还在，接着留底。
 * `finish()`：开始等保存以前叫一次，让编辑器把手上的（正打着的字）算完；不然等的那一样不会自己存下。
 * `status()` 是现在的保存状态文字，写进确认里；`file()` 是打开的这种文件怎么叫。
 */
export function reloader({ location, entry, show, ask = () => {}, unsaved = () => null, status = () => '', file = () => '白板', discard = () => () => {}, finish = () => {}, setTimer = setTimeout, clearTimer = clearTimeout }) {
  let timer = null;
  let undiscard = null; // 放弃了改动、还没走成
  let leaving = null; // 确认还开着（或在等保存）时：{ waiting, voided }；新的一次开始、跳了、取消都清掉
  const cancel = () => {
    clearTimer(timer);
    timer = null;
    if (leaving) ask(null);
    leaving = null;
    undiscard?.();
    undiscard = null;
    show(null);
  };
  const go = (loses) => {
    cancel();
    if (loses) undiscard = discard();
    location.replace(entry);
    timer = setTimer(() => {
      cancel();
      show({ text: STUCK_TEXT, again: confirmReopen });
    }, STUCK_MS);
  };
  const reopen = () => go(false);
  // 按保存状态现在的样子画确认；等保存的保存好了就跳。
  const render = () => {
    const info = unsaved();
    const mine = leaving;
    if (mine.waiting && !info) return reopen();
    if (mine.waiting && (!info.settling || info.lost > 0 || info.held)) {
      mine.waiting = false;
      mine.voided = true;
    }
    const { text, choices } = leaveNotice({ info, status: status(), waiting: mine.waiting, voided: mine.voided, file: file() });
    const loses = mine.waiting || (info !== null && losingOf(info).length > 0); // 和 leaveNotice 的「放弃改动」是同一个条件
    const runs = {
      wait: () => { finish(); mine.waiting = true; mine.voided = false; render(); },
      discard: () => go(loses),
      cancel,
    };
    // 被新的一次取代、已经收起的确认，按钮即使还被点到也什么都不做。
    ask({ text, choices: choices.map((choice) => ({ ...choice, run: () => (leaving === mine ? runs[choice.id]() : undefined) })) });
  };
  function confirmReopen() {
    cancel();
    if (!unsaved()) return reopen();
    leaving = { waiting: false, voided: false };
    return render();
  }
  return {
    reopen,
    cancel,
    confirmReopen,
    refresh() {
      if (leaving) render();
    },
  };
}

/**
 * 页内换文件。`to(target)`：target 是 { path }（另一个文件，相对工作目录）或 { home: true }。后一次 to 作废前一次。
 * - ask(state|null)：{ text, choices: [{ id, label, run }] }，选项没变时只换文字（外壳的确认条）；
 * - unsaved()、status()：同 reloader，存不下时把现在的保存状态（含原因）写进话里；
 * - check(path, signal)：让模块打开一次、取一次快照，打不开就抛错；
 * - go(target, loses)：当场换过去（卸掉现在的、在同一页挂新的）；loses 为真是人选了「放弃改动，照样换」；
 * - finish()：同 reloader，开始等以前叫一次；
 * - note({ step, label, waitedMs?, error? })：存进诊断。一次换文件每种只记一次；
 * - nameOf(path)、file()：怎么称呼。
 * 回答 { to, refresh, cancel, busy }。
 */
export function switcher({ ask, unsaved, check, go, finish = () => {}, note = () => {}, nameOf = (path) => path, status = () => '', file = () => '白板', now = () => performance.now(), setTimer = setTimeout, clearTimer = clearTimeout }) {
  let job = null; // { target, since, phase, blocked, checked, noted, controller, timer }
  const stopTick = () => {
    clearTimer(job.timer);
    job.timer = null;
  };
  const clear = () => {
    if (!job) return;
    stopTick();
    job.controller?.abort();
    job = null;
    ask(null);
  };
  const waited = () => (now() - job.since >= SLOW_MS ? Math.floor((now() - job.since) / 1000) : 0);
  const verbOf = () => (job.target.home ? '去全部文件' : '换过去');
  /** 画现在这一步；选项的 run 只在这次换文件还作数时有效。 */
  const say = (text, choices) => {
    const mine = job;
    ask({ text, choices: choices.map((choice) => ({ ...choice, run: () => (job === mine ? choice.run() : undefined) })) });
  };
  const stay = { id: 'stay', label: '留在这里', run: () => clear() };
  const leave = (loses) => {
    const { target } = job;
    clear();
    go(target, loses);
  };
  // 点了当场换：从点到 go() 之间不能有等待。
  const force = (label, loses = false) => ({ id: 'discard', label, run: () => leave(loses) });
  // 等着的时候每秒重画一次（保存状态不停在变时计时器照样走）；过了上限记一份诊断。
  const tick = (step, label) => {
    const waiting = now() - job.since;
    if (waiting >= STUCK_REPORT_MS && !job.noted.has(step)) {
      job.noted.add(step);
      note({ step, label, waitedMs: Math.round(waiting) });
    }
    if (job.timer !== null) return;
    const mine = job;
    job.timer = setTimer(() => {
      if (job !== mine) return;
      job.timer = null;
      if (job.phase === 'saving') advance();
      else if (job.phase === 'opening') opening();
    }, 1000);
  };
  const enter = (phase) => {
    if (job.phase === phase) return;
    stopTick();
    job.phase = phase;
    job.since = now();
  };
  const opening = () => {
    const seconds = waited();
    say(
      `正在打开 ${nameOf(job.target.path)}…${seconds ? `插件还没回应，已经等了 ${seconds} 秒。` : ''}`,
      [...(seconds ? [{ id: 'again', label: '再试一次', run: () => { job.since = now(); probe(); } }] : []), stay],
    );
    tick('switch-open', `换文件：打开 ${job.target.path}`);
  };
  const probe = () => {
    job.controller?.abort();
    const controller = (job.controller = new AbortController());
    const mine = job;
    opening();
    Promise.resolve().then(() => check(mine.target.path, controller.signal)).then(() => {
      if (job !== mine || controller.signal.aborted) return;
      job.checked = true;
      advance();
    }, (error) => {
      if (job !== mine || controller.signal.aborted) return;
      enter('failed');
      const reason = error?.message ?? String(error);
      note({ step: 'switch-open', label: `换文件：打开 ${mine.target.path}`, error: asError(error) });
      say(`没能换到 ${nameOf(mine.target.path)}：${reason}。还在原来的文件。`, [
        { id: 'stay', label: '知道了', run: () => clear() },
        { id: 'again', label: '再试一次', run: () => { job.phase = null; advance(); } },
      ]);
    });
  };
  // 往前走一步：问打不打得开 → 存 → 换。
  const advance = () => {
    if (!job.target.home && !job.target.context && !job.checked) {
      if (job.phase === 'opening') return;
      enter('opening');
      probe();
      return;
    }
    const info = unsaved();
    if (info) {
      const held = `改动已由插件收下，还没写进${file()}文件`;
      if (!job.blocked && info.settling && !info.lost && !info.held) {
        if (job.phase !== 'saving') {
          enter('saving');
          finish();
          return advance(); // 手上的算完，也许就都存好了
        }
        const seconds = waited();
        say(`正在存下刚写的，存好就${verbOf()}。${seconds ? `插件还没回应，已经等了 ${seconds} 秒。` : ''}`, [stay, force('放弃改动，照样换', true)]);
        tick('switch-save', '换文件：等改动存下');
        return;
      }
      job.blocked = true;
      enter('blocked');
      const losing = losingOf(info);
      const why = status() ? `（${status()}）` : '';
      if (losing.length) say(`没能先存上：${losing.join('，')}。现在${verbOf()}，没存上的改动会丢掉${info.held ? `；另有${held}，不会丢` : ''}${why}。`, [stay, force('放弃改动，照样换', true)]);
      else say(`${held}。现在${verbOf()}不会丢它们${why}。`, [stay, force('照样换')]);
      return;
    }
    if (job.blocked) {
      say(`改动都保存好了，可以${verbOf()}。`, [stay, force(verbOf())]);
      return;
    }
    leave(false);
  };
  return {
    to(target) {
      clear();
      job = { target, since: now(), phase: null, blocked: false, checked: false, noted: new Set(), controller: null, timer: null };
      advance();
    },
    /** 保存状态变了。正在问打不打得开的不用管：回来以后才看。 */
    refresh() {
      if (job && (job.phase === 'saving' || job.phase === 'blocked')) advance();
    },
    cancel: clear,
    busy: () => job !== null,
  };
}

/**
 * 「上次打开」的记和清：页面里按先后一个个发（模块按到达的先后处理），不随某一次挂载中止，界面从不等它。
 * 前一个发出后过了 `limit` 还没回答就不再等它。回答 send(run)，run() 的结果照样交回。
 */
export function inTurn({ limit = 3000, setTimer = setTimeout, clearTimer = clearTimeout } = {}) {
  let before = Promise.resolve();
  return (run) => {
    let advance;
    const sent = before.then(() => {
      const timer = setTimer(advance, limit);
      return Promise.resolve().then(run).finally(() => {
        clearTimer(timer);
        advance();
      });
    });
    before = new Promise((done) => { advance = done; });
    return sent;
  };
}

/**
 * 「上次打开」的先后：回答 next()，每次给 { at, page }，发起动作的那一刻取；模块按它挡住晚到的旧请求（lib/boards.mjs）。
 * 用墙上的钟：performance.now() 在电脑睡着时不走，开久了的页面会落在后面，它的新动作反被当成旧的。同一页严格递增，钟往回拨也不倒退。
 */
export function pageOrder(now = () => Date.now()) {
  const page = Math.random().toString(36).slice(2);
  let at = 0;
  return () => ({ at: (at = Math.max(now(), at + 0.001)), page });
}
