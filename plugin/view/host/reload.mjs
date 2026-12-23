// 重新载入视图（「重新打开」「换一个文件」共用）：用脚本把地址设回入口地址，不整页重载（reload）。
// Coda 客户端只放行插件框架里 navigationType 为 .other、地址正好是入口地址的导航（docs/spike/platform-findings.md 第 3.7 节）；
// 整页重载的导航类型是 .reload，会被取消，页面什么都不变。入口地址在页面启动时记下（去掉 # 之后的部分）。
// 跳转发出后约 2 秒页面还在，就是被挡了：交给外壳写明「关掉视图再打开」，有 window.coda.close 时给「关掉视图」。
// 「换一个文件」清不掉上次打开时不跳，原因和退路用同一个提示区。每次新的「重新打开」「换一个文件」开始时取一个递增的序号，
// 先收起上一次的提示、停掉它的计时器；被后来的操作取代的「换一个文件」，forget 回来后什么都不做。
// 启动停下时外壳栏下的「重新载入」也走 reopen()（编辑器还没起来，没有改动可丢，不问）。
// 编辑器里还有没保存的改动时，「换一个文件」和「重新打开」（confirmSwitch、confirmReopen）先在外壳里页内确认，不用 confirm()：
// 视图的框没有 allow-modals，弹窗会被直接拦掉。三个选择：等保存完再切换（保存完自动跳）、放弃改动现在就切换、取消。
// 确认和「等保存完」的等待用同一个序号机制：再点一次（或点别的动作）以最后一次为准，旧的确认收起、旧的等待作废；
// 等的过程中保存状态每变一次（refresh）重新看一遍：改动真的存下了（unsaved() 为 null，只认保存状态这一个来源）才跳，
// 等的时候只要出现存不了的改动（含编辑器丢掉的、模块写不进文件的，哪怕同时还有别的在保存），这次等待就作废、退回确认（不再提供「等」），
// 之后别的改动写成功、把保存状态清干净也不会再自动跳，确认里写明等的时候有改动没存下（作废是等待自己的状态，同序号作废一类）。
// 模块已收下、只是没写进文件的改动（held）离开不会丢：确认里单独说明，不叫「放弃」。
// 「换一个文件」清「上次打开」是异步的：确认过后、真正跳走之前再核对一次，这时又有没保存的改动（用户又改了）就不跳，回到确认；选「放弃」的不再核对。

/** 跳转发出后等多久，页面还在就算没跳成。 */
export const STUCK_MS = 2000;

/** 入口地址：启动时的 location.href 去掉 # 之后的部分。 */
export const entryOf = (href) => href.split('#')[0];

/** 有 window.coda.close 时回答关掉视图的函数，否则为 null（不显示「关掉视图」）。 */
export const closeOf = (coda) => (typeof coda?.close === 'function' ? () => coda.close() : null);

/**
 * 跳转被挡时外壳显示的说明：`forgotten` 为真（「换一个文件」已经清掉上次打开）时先写这一句。
 * `close`：有 window.coda.close 时是关掉视图的函数，否则为 null（不显示按钮）。
 */
export function stuckNotice({ forgotten, coda }) {
  return {
    text: `${forgotten ? '「上次打开」已经清掉。' : ''}没能重新载入视图。关掉视图再打开就行。`,
    close: closeOf(coda),
  };
}

const VERBS = { reopen: '重新打开', switch: '切换' }; // 按钮上
const ACTIONS = { reopen: '重新打开', switch: '换一个文件' }; // 句子里

/**
 * 切换前的确认：`kind` 是 'reopen' 或 'switch'，`info` 是还没保存的改动（save-state.mjs 的 unsaved()，没有就是 null；带 again 的是文字刚写的没被收下，再改还会交，不说不会再重试），
 * `status` 是栏上现在的保存状态，`waiting` 为真是选了「等保存完」之后，`voided` 为真是等的时候出现过存不了的改动、这次等待已作废。`file`：打开的这种文件怎么叫（格式说明的 words.file）。回答 { text, choices: [{ id, label }] }（id 是 wait、discard、cancel）。
 */
export function leaveNotice({ kind, info, status, waiting, voided = false, file = '白板' }) {
  const verb = VERBS[kind];
  const action = ACTIONS[kind];
  const choices = [];
  let text;
  let loses = false; // 离开会丢改动
  if (waiting) {
    loses = true;
    text = `正在等改动保存完，保存好就${action}（栏上：${status}）。`;
  } else if (!info) {
    text = voided ? `等保存的时候有改动没存下，不自动${action}了。其余的已经保存好，可以${action}。` : `改动都保存好了，可以${action}。`;
  } else {
    // 会丢的：还在保存的、存不了的；不会丢的：模块已收下、只是没写进文件的（重新打开会从模块读回来，换文件只清「上次打开」）。
    const losing = [info.settling && '还有改动没保存完', info.lost > 0 && (info.again ? '刚写的还没存下' : `有 ${info.lost} 处改动存不了、不会再重试`)].filter(Boolean);
    const held = `改动已由插件收下，还没写进${file}文件`;
    const rest = losing.length
      ? `${losing.join('，')}。现在${action}，${info.held ? '这些' : ''}没保存的改动会丢掉${info.held ? `；另有${held}，不会丢` : ''}（栏上：${status}）。`
      : `${held}。现在${action}不会丢它们（栏上：${status}）。`;
    // 等的时候丢过改动、现在保存状态里已经看不出（被后来的写清掉了）：补一句，别让人以为都存下了。
    text = (voided && !info.lost && !info.held ? '等保存的时候有改动没存下。' : '') + rest;
    if (info.settling && !info.lost && !info.held) choices.push({ id: 'wait', label: `等保存完再${verb}` });
    loses = losing.length > 0;
  }
  choices.push({ id: 'discard', label: loses ? `放弃改动，现在${verb}` : verb }, { id: 'cancel', label: '取消' });
  return { text, choices };
}

/**
 * 重新载入的控制：`show({ text, close })` 显示提示（close 为 null 时不给按钮），`show(null)` 收起。回答：
 * - reopen()：跳回入口；
 * - switchFile(forget)：先等 forget() 清掉这个会话的「上次打开」，清掉了才跳回入口；清不掉就不跳，提示写明原因；
 * - confirmReopen()、confirmSwitch(forget)：同上，但 `unsaved()` 不为 null（没有没保存的改动时是 null，否则是 { settling, lost, held }）时先页内确认：真的存下了才算没有，见 save-state.mjs）时先页内确认：
 *   `ask({ text, choices: [{ id, label, run }] })` 交给外壳画，选定之前不跳、不清「上次打开」；`ask(null)` 收起；
 * - refresh()：保存状态变了，确认还开着（或在等保存）就重新看一遍。
 * `status()` 是栏上现在的保存状态文字，写进确认里；`file()` 是打开的这种文件怎么叫。
 */
export function reloader({ location, entry, coda, show, ask = () => {}, unsaved = () => null, status = () => '', file = () => '白板', setTimer = setTimeout, clearTimer = clearTimeout }) {
  let timer = null;
  let latest = 0; // 最新一次操作的序号
  let leaving = null; // 确认还开着（或在等保存）时：{ kind, go, recheck, waiting, voided }；新的一次开始、跳了、取消都清掉
  const start = () => {
    clearTimer(timer);
    timer = null;
    show(null);
    ask(null);
    leaving = null;
    return ++latest;
  };
  const jump = (forgotten) => {
    location.replace(entry);
    timer = setTimer(() => {
      timer = null;
      show(stuckNotice({ forgotten, coda }));
    }, STUCK_MS);
  };
  const reopen = () => {
    start();
    jump(false);
  };
  // `proceed()` 在清完「上次打开」、跳走之前最后核对一次：回答 false 就不跳（它自己负责回到确认）。
  const switchFile = async (forget, proceed = () => true) => {
    const mine = start();
    try {
      await forget();
    } catch (error) {
      if (mine !== latest) return;
      show({ text: `没能清掉「上次打开」，没有换：${error?.message ?? error}`, close: null });
      return;
    }
    if (mine !== latest || !proceed()) return;
    jump(true);
  };
  // 按保存状态现在的样子画确认；等保存的保存好了就跳（run 开始新的一次，顺手把确认收起）。
  const render = () => {
    const info = unsaved();
    const mine = leaving;
    if (mine.waiting && !info) return mine.go(mine.recheck);
    // 等的时候出现了存不了的改动（哪怕还有别的在保存）：这次等待作废，退回确认，之后别的改动写成功也不再自动跳。
    if (mine.waiting && (!info.settling || info.lost > 0 || info.held)) {
      mine.waiting = false;
      mine.voided = true;
    }
    const { text, choices } = leaveNotice({ kind: mine.kind, info, status: status(), waiting: mine.waiting, voided: mine.voided, file: file() });
    const runs = {
      wait: () => { mine.waiting = true; mine.voided = false; render(); },
      discard: () => mine.go(() => true),
      cancel: () => { ask(null); leaving = null; },
    };
    // 被新的一次取代、已经收起的确认，按钮即使还被点到也什么都不做。
    ask({ text, choices: choices.map((choice) => ({ ...choice, run: () => (leaving === mine ? runs[choice.id]() : undefined) })) });
  };
  // go(proceed)：开始跳；proceed 是跳走前最后的核对（见 switchFile）。
  const confirm = (kind, go) => {
    const open = () => {
      leaving = { kind, go, recheck, waiting: false, voided: false };
      return render();
    };
    const recheck = () => !unsaved() || (open(), false);
    start();
    return unsaved() ? open() : go(recheck);
  };
  return {
    reopen,
    switchFile,
    confirmReopen: () => confirm('reopen', reopen),
    confirmSwitch: (forget) => confirm('switch', (proceed) => switchFile(forget, proceed)),
    refresh() {
      if (leaving) render();
    },
  };
}
