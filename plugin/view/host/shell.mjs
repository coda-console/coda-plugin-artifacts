// 外壳栏：文件名和路径、保存状态、批注发给哪个会话、送达状态、「⋯」菜单；栏下的提示条。菜单里的「平台诊断」打开诊断面板（默认收起）：
// 跑 probes.mjs 的检查（打开诊断时才载入它，平时不载入），把结果列在屏幕上，同时经桥发给模块，由模块写进插件状态目录的 diagnostics/。
// 面板上的「传输测试」：点了才载入、跑 transport.mjs（自动诊断不跑），结果列在面板里，同样交给模块存进 diagnostics/（文件名带 -transport）。
// 保存状态按 db.mjs 交来的事件算（saveState），显示成一行字：保存中 / 已保存 / 写回失败，有问题时接着写原因。
// 「改动没被收下」跟着编辑器：编辑器发 openartifacts:sync（同步状态，含没写完的文档数、搁置的改动），转成 editor-sync 交给 saveState。
// 版本面板列哪些版本（本会话 / 全部）在面板里切换，不在这里。
// 文件名是个按钮（.ca-title-btn）：点开文件菜单，里面是「版本历史」，开关编辑器的版本面板（window.codaBoard.history，经 setHistory 接上）；编辑器还没起来、
// 或这块白板没有版本记录时按钮不可点、也不画箭头。Esc、点菜单外面、选了一项都会收起；用键盘打开时焦点落在第一项上。
// 「换一个白板」：先清掉这个会话的「上次打开」，清掉了再跳回入口地址（reload.mjs）；清不掉就不跳。
// 「换一个白板」和「重新打开」时编辑器里还有没保存的改动（save-state.mjs 的 unsaved()），先在栏下（#ca-leave）页内确认，选「等保存完再切换」就等到保存好自动跳；
// 栏下「重新载入」（启动停住时）不问。
// 跳回入口被挡（约 2 秒后页面还在）：栏下写明「关掉白板视图再打开」，有 window.coda.close 时给「关掉视图」。清不掉的原因也写在这一栏。
// 启动有一步过了上限（startup.mjs）：同一栏写明「某一步已等 N 秒还没回答」，给「重新载入」和「关掉视图」；那一步照常等，回答到了就收起。
// 启动出错停下：同一栏写明停在哪一步、什么错，同样给两个按钮，收起画布。两种情况都自动存一份诊断（evidence.mjs，报告里 meta.auto 写明）。
// 这一栏总有「收起」：收起后，下面「连不上这块白板」的按钮照常能点。
// 发给哪个会话：只列检出目录和这个文件一样的会话（boards 服务的 /sessions），默认是这一页的会话；批注卡片的「Send to Agent」和工具栏的「Ask」都发给它。
// 视图开着时会话会增减：点开「发给」、视图重新可见时重新取一次。选中的会话还在就保持；没变就不动选项；正在点选时取到的新列表等选完、离开或下次点开时再换上。
// 没刷新（请求失败、模块回答 listed: false、过了上限）：留着上一次取到的列表和选中的会话，提示条写明原因，不把发给谁悄悄改回本会话；
// 过了上限的那次放掉，下一次点开或回到可见时重新取。每次取完（不论成败）把 .ca-target 的 data-refreshes 加一（测试台等它）。
// 送达状态：每个线程最近一次投递的结果和时间（delivery-state.mjs），没送到的可以重发。
// 文件不在了（status 的 missing）、或模块不认这个文件了、事件流不再重连（db.mjs 的 gone）：栏下写明原因，给「重新打开」和「换一个白板」。
import { deliveryRows, deliverySummary } from './delivery-state.mjs';
import { closeOf, entryOf, reloader } from './reload.mjs';
import { call } from './service.mjs';
import { saveState } from './save-state.mjs';
import { autoEvidence, reportMeta } from './evidence.mjs';
import { LIMITS_MS, deadline, slowText, stopText, waiting } from './startup.mjs';

const MARKS = { pass: '✓', fail: '✗', info: 'ℹ', unverified: '?', skipped: '–' };

// 标题从快照和后续变更取得，文件路径始终保留在详情里。
export function boardName(path, title) {
  const label = typeof title === 'string' ? title.trim() : '';
  return label || path.split('/').pop().replace(/\.board\.json$/, '') || '白板';
}

/** 冲突事件 → 提示：外部改动覆盖了你对某元素的修改。 */
const conflictNotice = (event) => `外部改动覆盖了你对${event.id ? `元素 ${event.id} ` : '白板信息（标题、顺序）'}的修改`;

/** 面板顶部的总结，只按各项的结论写：有不通过、未验证、启动还没走到的就照实写出项数，都没有才是「全部可用」。 */
export function summarize(checks) {
  const count = (status) => checks.filter((c) => c.status === status).length;
  const [failed, unverified, skipped] = [count('fail'), count('unverified'), count('skipped')];
  const parts = [failed && `${failed} 项不通过`, unverified && `${unverified} 项未验证`, skipped && `${skipped} 项未到这一步`].filter(Boolean);
  return parts.length ? parts.join('，') : '全部可用';
}

function renderChecks(list, checks) {
  list.replaceChildren(...checks.map((item) => {
    const row = document.createElement('li');
    row.dataset.status = item.status;
    row.dataset.check = item.id;
    const head = document.createElement('div');
    head.className = 'ca-diag-head';
    const mark = document.createElement('span');
    mark.className = 'ca-diag-mark';
    mark.textContent = MARKS[item.status];
    const label = document.createElement('span');
    label.textContent = item.label;
    head.append(mark, label);
    const detail = document.createElement('div');
    detail.className = 'ca-diag-detail';
    detail.textContent = item.detail;
    row.append(head, detail);
    return row;
  }));
}

/**
 * 装上外壳。`session`：这一页的会话。回答：
 * - setFile(path, remembered)：打开文件后写上路径，菜单里出现「换一个白板」；remembered 是「记下上次打开」落定的 Promise，换白板时等它落定再清，
 *   免得迟到的记下把刚清掉的又写回去；
 * - setSessions(load)：load() 取 /sessions 的回答 { sessions, listed, reason }，现在取一次，之后点开「发给」、视图重新可见时再取；
 *   栏上出现「发给」；target() 是选定的会话；
 * - slow(step)、late(step)、stop(stopped)、done()：startup.mjs 的 onSlow、onLate、onStop、onDone：写明在等哪一步或停在哪、给两个按钮，自动留证据；
 * - setDeliveries({ load, resend, labelOf, agents })：送达状态。load() 取模块的 { threads, ask }；resend(row) 重发那一行（delivery-state.mjs 的 deliveryRows）；
 *   labelOf(thread) 是线程的标签。送达状态在事件流来了 deliveries 事件或取到快照时重新取（report），不靠发的一方另外通知；
 * - report(event)：收 db.mjs 的事件，更新保存状态、提示条、送达状态和「连不上这块白板」的提示。
 * 编辑器的 openartifacts:sync 事件自己监听（没写完的文档数、搁置的改动交给 saveState）。
 */
export function mountShell({ trace, session, signal, generation }) {
  const shell = document.getElementById('ca-shell');
  const panel = document.getElementById('ca-diagnostics');
  const menu = shell.querySelector('.ca-menu');
  const more = shell.querySelector('.ca-more');
  const state = panel.querySelector('.ca-diag-state');
  const list = panel.querySelector('.ca-diag-body > .ca-diag-list');
  const transportBox = panel.querySelector('.ca-transport');
  const saved = panel.querySelector('.ca-diag-saved');
  const status = shell.querySelector('.ca-status');
  const notice = document.getElementById('ca-notice');
  const targetBox = shell.querySelector('.ca-target');
  const targetSelect = targetBox.querySelector('select');
  const delivery = shell.querySelector('.ca-delivery');
  const deliveriesPanel = document.getElementById('ca-deliveries');
  const deliveryList = deliveriesPanel.querySelector('.ca-deliveries-list');
  const gone = document.getElementById('ca-gone');
  const stuckBar = document.getElementById('ca-reload');
  const leaveBar = document.getElementById('ca-leave');
  const entry = entryOf(location.href); // 编辑器加载前记下：重新载入就跳回这里
  const name = shell.querySelector('.ca-name');
  const fileButton = shell.querySelector('.ca-title-btn');
  const fileMenu = shell.querySelector('.ca-file-menu');
  const historyItem = fileMenu.querySelector('[data-action="history"]');
  let filename = '', boardTitle, titleEpoch, titleSeq = -1;
  name.textContent = boardName(filename);
  function updateTitle(event) {
    if (event.type !== 'snapshot' && !(event.type === 'change' && Object.hasOwn(event.changes, 'board/meta'))) return;
    if (event.epoch === titleEpoch && event.seq < titleSeq) return;
    titleEpoch = event.epoch;
    titleSeq = event.seq;
    const meta = event.type === 'snapshot' ? event.documents.find((doc) => doc.path === 'board/meta')?.data : event.changes['board/meta'];
    boardTitle = meta?.title;
    name.textContent = boardName(filename, boardTitle);
  }
  notice.querySelector('[data-action="dismiss"]').addEventListener('click', () => { notice.hidden = true; });
  const save = saveState();
  let stopped = null; // 事件流不再重连的原因（db.mjs 的 gone）
  let sessions = [{ id: session, title: '当前会话', current: true }];
  let deliveries = null; // setDeliveries 给的 { load, resend, labelOf, agents }
  let loadSessions = null; // setSessions 给的 load
  let sessionsListed = false; // 取到过会话列表
  let remembered = Promise.resolve(); // setFile 给的「记下上次打开」

  const showStatus = () => {
    status.textContent = stopped ? `已停止同步：${stopped}` : save.text();
    reload.refresh();
  };
  // 栏下的「连不上这块白板」：原因和两个按钮。`text` 为 null 时收起（问题解除了，且没有停止同步）。
  const showGone = (text) => {
    gone.querySelector('.ca-gone-text').textContent = text ?? '';
    gone.hidden = text === null;
  };
  // 栏下的一条：`state` 为 { text, close, again }，close、again 为 null 时不给那个按钮（again 是「重新载入」）；null 收起。
  const showBar = (state) => {
    stuckBar.hidden = !state;
    if (!state) return;
    stuckBar.querySelector('.ca-reload-text').textContent = state.text;
    for (const [action, run] of [['close-view', state.close], ['reload', state.again ?? null]]) {
      const button = stuckBar.querySelector(`[data-action="${action}"]`);
      button.hidden = !run;
      button.onclick = run;
    }
  };
  // 栏下的确认（换一个白板、重新打开前还有没保存的改动）：`state` 为 { text, choices: [{ id, label, run }] }，null 收起。
  // 选项没变时只换文字和点击的函数，不重画按钮（正点着时重画会丢掉这一下点击）。
  const showLeave = (state) => {
    leaveBar.hidden = !state;
    const box = leaveBar.querySelector('.ca-leave-choices');
    if (!state) {
      box.replaceChildren();
      return;
    }
    leaveBar.querySelector('.ca-leave-text').textContent = state.text;
    if (box.children.length !== state.choices.length || state.choices.some((choice, n) => box.children[n].dataset.action !== choice.id || box.children[n].textContent !== choice.label)) {
      box.replaceChildren(...state.choices.map((choice) => {
        const button = document.createElement('button');
        button.type = 'button';
        button.dataset.action = choice.id;
        button.textContent = choice.label;
        return button;
      }));
    }
    state.choices.forEach((choice, n) => { box.children[n].onclick = choice.run; });
  };
  // 跳回入口；被挡了、或「换一个白板」清不掉，就在栏下写明，有 close 时给「关掉视图」。
  const reload = reloader({ location: { replace: (url) => !signal.aborted && location.replace(url) }, entry, coda: window.coda, show: showBar, ask: showLeave, unsaved: () => save.unsaved(), status: () => status.textContent });
  stuckBar.querySelector('[data-action="dismiss"]').addEventListener('click', () => { stuckBar.hidden = true; });
  const switchTo = () => reload.confirmSwitch(() => remembered.then(() => !signal.aborted && call('boards/forget', { session }, { signal })));
  gone.querySelector('[data-action="reopen"]').addEventListener('click', () => reload.confirmReopen());
  gone.querySelector('[data-action="switch"]').addEventListener('click', switchTo);

  let loading = null;
  let again = false;
  // 重新取送达状态；正在取时又要取，取完再取一次。
  async function refreshDeliveries() {
    if (!deliveries) return;
    if (loading) {
      again = true;
      return loading;
    }
    loading = (async () => {
      do {
        again = false;
        try {
          const answer = await deliveries.load();
          if (signal.aborted) return;
          renderDeliveries(answer);
        } catch (error) {
          if (signal.aborted) return;
          delivery.hidden = false;
          delivery.textContent = '送达状态取不到';
          delivery.removeAttribute('aria-label');
          delivery.dataset.state = 'fail';
          delivery.title = error?.message ?? String(error);
          if (!deliveriesPanel.hidden) deliveryList.textContent = `无法刷新送达状态：${delivery.title}`;
        }
      } while (again);
      loading = null;
    })();
    return loading;
  }
  function renderDeliveries(answer) {
    const rows = deliveryRows(answer, { labelOf: deliveries.labelOf, agents: deliveries.agents?.() ?? [], sessions });
    const summary = deliverySummary(rows);
    delivery.hidden = summary === null;
    if (summary) {
      delivery.dataset.state = summary.state;
      const full = document.createElement('span');
      full.className = 'ca-delivery-full';
      full.textContent = summary.text;
      const brief = document.createElement('span');
      brief.className = 'ca-delivery-brief';
      brief.textContent = summary.state === 'ok' ? '已送达 · 查看' : rows[0].retry ? '没送到 · 可重发' : '没送到 · 查看';
      delivery.replaceChildren(full, brief);
      delivery.setAttribute('aria-label', summary.text);
      delivery.title = `${rows[0].label}：${rows[0].text}`;
    }
    if (!rows.length) deliveryList.textContent = '暂无送达记录';
    else deliveryList.replaceChildren(...rows.map((row) => {
      const item = document.createElement('li');
      item.dataset.state = row.ok ? 'ok' : 'fail';
      if (row.thread) item.dataset.thread = row.thread;
      const label = document.createElement('div');
      label.className = 'ca-deliveries-label';
      label.textContent = row.label;
      const text = document.createElement('div');
      text.className = 'ca-deliveries-text';
      text.textContent = row.text;
      item.append(label, text);
      if (row.retry) {
        const retry = document.createElement('button');
        retry.type = 'button';
        retry.dataset.action = 'resend';
        retry.textContent = '重发';
        retry.addEventListener('click', async () => {
          retry.disabled = true;
          retry.textContent = '正在重发…';
          // 送没送到都记进投递记录，模块推 deliveries 事件，列表随之重画。没记下就失败的（如那一行已经不能重发）按钮恢复原样。
          await deliveries.resend(row).catch(() => {
            retry.disabled = false;
            retry.textContent = '重发';
          });
        });
        item.append(retry);
      }
      return item;
    }));
  }
  // 事件流有延迟时，打开面板也能读到最新的投递记录。
  delivery.addEventListener('click', () => {
    deliveriesPanel.hidden = !deliveriesPanel.hidden;
    if (!deliveriesPanel.hidden) refreshDeliveries();
  });
  deliveriesPanel.querySelector('[data-action="close"]').addEventListener('click', () => { deliveriesPanel.hidden = true; });
  window.addEventListener('openartifacts:sync', (event) => {
    save.take({ type: 'editor-sync', pending: event.detail?.pending ?? 0, parked: event.detail?.parked ?? [] });
    showStatus();
  }, { signal });

  const showNotice = (text) => {
    notice.querySelector('.ca-notice-text').textContent = text;
    notice.hidden = false;
  };

  // 发给哪个会话：按 load() 的回答重画选项，选中的还在就保持，不在了回到本会话（会话真的不在了）。列表没变就不动。
  // 列表变了而人正在点选（「发给」有焦点，菜单可能开着）：先不换，选完（change）、离开（blur）或下次点开（菜单打开之前）再换上。WebKit 的菜单是打开时的快照，
  // 按序号回报选了哪一项，选项中途换掉会选错。
  const optionLabel = (one) => {
    if (!one.current) return one.title;
    return one.title === '当前会话' ? '本会话' : `本会话 · ${one.title}`;
  };
  let pending = null; // 点选时取到、还没换上的回答
  function renderSessions(answer, { now = false } = {}) {
    const options = [...targetSelect.options];
    const same = options.length === answer.sessions.length && answer.sessions.every((one, n) => options[n].value === one.id && options[n].textContent === optionLabel(one));
    if (!same && !now && document.activeElement === targetSelect) {
      pending = answer;
      return;
    }
    pending = null;
    const chosen = targetSelect.value || session;
    sessions = answer.sessions;
    if (!same) {
      targetSelect.replaceChildren(...sessions.map((one) => {
        const option = document.createElement('option');
        option.value = one.id;
        option.textContent = optionLabel(one);
        return option;
      }));
    }
    targetSelect.value = sessions.some((one) => one.id === chosen) ? chosen : session;
    targetBox.title = answer.listed ? '批注和提问发给这个会话。只列工作目录和这份白板相同的会话' : `只能发给本会话：${answer.reason}`;
    targetBox.hidden = false;
    if (deliveries && !same) refreshDeliveries(); // 送达状态里写会话的名字
  }
  const applyWaiting = () => {
    if (pending) renderSessions(pending, { now: true });
  };
  targetSelect.addEventListener('change', applyWaiting);
  targetSelect.addEventListener('blur', applyWaiting);
  // 重新取会话列表；正在取时再要取，就等这一次（点开时 pointerdown、focus 都会来），过了上限就放掉这一次。
  // 没刷新：取到过就留着已有的列表和选中的、提示条写明；一次都没取到过就只列本会话（本来也没得选）。
  let sessionsLoading = null;
  let refreshes = 0;
  function refreshSessions() {
    if (!loadSessions) return null;
    sessionsLoading ??= (async () => {
      try {
        const answer = await deadline(loadSessions(), LIMITS_MS.sessions);
        if (signal.aborted) return;
        if (!answer.listed) throw new Error(answer.reason);
        renderSessions(answer);
        sessionsListed = true;
      } catch (error) {
        if (signal.aborted) return;
        const reason = error?.message ?? String(error);
        if (sessionsListed) showNotice(`会话列表没刷新：${reason}。先用之前列出的会话。`);
        else renderSessions({ sessions: [{ id: session, title: '当前会话', current: true }], listed: false, reason });
      } finally {
        sessionsLoading = null;
        if (!signal.aborted) targetBox.dataset.refreshes = String(++refreshes);
      }
    })();
    return sessionsLoading;
  }
  // 点开之前先换上上次点选时取到的列表（菜单还没打开），再去取新的。
  const opening = () => {
    applyWaiting();
    refreshSessions();
  };
  targetSelect.addEventListener('pointerdown', opening);
  targetSelect.addEventListener('keydown', opening);
  targetSelect.addEventListener('focus', refreshSessions);
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') refreshSessions();
  }, { signal });

  // 启动慢了、出错了自动留证据（同一次启动一个文件）；没有 Coda 桥就存不了。不打开面板。
  const evidence = autoEvidence({
    trace,
    post: (message) => !signal.aborted && window.coda?.postMessage?.({ ...message, generation }),
    probe: async () => (await import('./probes.mjs')).runChecks({ trace, viewBase: new URL('../../', import.meta.url).href }),
  });
  // 栏下写明先开始的那个过了上限还在等的步骤；都等到了就收起（只收自己写的这条）。
  let slowShown = false;
  // 「重新载入」：跳回入口（被挡时 reloader 在这一栏写退路，之后不再当成自己写的这条收起）。
  const reloadAgain = () => {
    slowShown = false;
    reload.reopen();
  };
  const showWaiting = () => {
    const [first] = waiting(trace);
    if (first) {
      slowShown = true;
      showBar({ text: slowText(first, performance.now()), close: closeOf(window.coda), again: reloadAgain });
    } else if (slowShown) {
      slowShown = false;
      showBar(null);
    }
  };

  let running = false;
  async function diagnose() {
    if (running) return;
    running = true;
    state.textContent = '检查中…';
    saved.textContent = '';
    list.replaceChildren();
    try {
      const { runChecks } = await import('./probes.mjs');
      const report = await runChecks({ trace, viewBase: new URL('../../', import.meta.url).href });
      if (signal.aborted) return;
      trace.report = report;
      renderChecks(list, report.checks);
      state.textContent = summarize(report.checks);
      if (window.coda?.postMessage) {
        saved.textContent = '正在交给模块保存…';
        await window.coda.postMessage({ type: 'diagnostics', report, generation });
      } else {
        saved.textContent = '没有 Coda 桥，结果没有保存';
      }
    } catch (error) {
      state.textContent = '检查没有跑完';
      saved.textContent = String(error?.stack ?? error);
    } finally {
      running = false;
    }
  }

  // 传输测试：只在点按钮时跑。报告的 meta 照诊断（含事件流的时序），kind 为 transport。
  let measuring = false;
  async function measureTransport() {
    if (measuring) return;
    measuring = true;
    transportBox.hidden = false;
    const transportState = transportBox.querySelector('.ca-transport-state');
    const transportList = transportBox.querySelector('.ca-transport-list');
    transportState.textContent = '测试中（每项最多 40 秒）…';
    transportList.replaceChildren();
    try {
      const { runTransport, transportChecks } = await import('./transport.mjs');
      const transport = await runTransport();
      if (signal.aborted) return;
      const checks = transportChecks(transport);
      const report = { meta: { ...reportMeta(trace), kind: 'transport' }, checks, transport };
      trace.transport = report;
      renderChecks(transportList, checks);
      transportState.textContent = `${transport.cases.filter((one) => one.payloadMs !== null).length}/${transport.cases.length} 项到齐`;
      if (window.coda?.postMessage) {
        saved.textContent = '正在交给模块保存传输测试…';
        await window.coda.postMessage({ type: 'diagnostics', report, generation });
      } else {
        saved.textContent = '没有 Coda 桥，传输测试的结果没有保存';
      }
    } catch (error) {
      transportState.textContent = '没有跑完';
      saved.textContent = String(error?.stack ?? error);
    } finally {
      measuring = false;
    }
  }

  // 模块的回音：保存到哪了，或为什么没存上。
  window.addEventListener('message', (event) => {
    const data = event.data;
    if (data?.generation !== generation) return;
    if (data?.type === 'diagnostics-saved' && !data.boot) saved.textContent = `已保存：${data.file}`; // 带 boot 的是自动存的
    if (data?.type === 'diagnostics-failed') saved.textContent = `没有保存：${data.message}`;
  }, { signal });

  // 文件菜单：和「⋯」菜单不同时开着。
  const closeFileMenu = ({ focus = false } = {}) => {
    if (fileMenu.hidden) return;
    fileMenu.hidden = true;
    fileButton.setAttribute('aria-expanded', 'false');
    if (focus) fileButton.focus();
  };
  fileButton.addEventListener('click', (event) => {
    const open = fileMenu.hidden;
    if (!open) return closeFileMenu();
    menu.hidden = true;
    fileMenu.hidden = false;
    fileButton.setAttribute('aria-expanded', 'true');
    if (event.detail === 0) historyItem.focus(); // 键盘（Enter、空格）打开：焦点进菜单
  });
  historyItem.addEventListener('click', () => {
    closeFileMenu({ focus: true });
    historyApi?.toggle();
  });
  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && !fileMenu.hidden) {
      event.preventDefault();
      event.stopPropagation();
      closeFileMenu({ focus: true });
    }
  }, { signal, capture: true });
  document.addEventListener('pointerdown', (event) => {
    if (!fileMenu.hidden && !fileMenu.contains(event.target) && !fileButton.contains(event.target)) closeFileMenu();
  }, { signal, capture: true });
  let historyApi = null; // 编辑器的版本面板开关（window.codaBoard.history）
  let stopHistory = () => {};
  signal.addEventListener('abort', () => stopHistory(), { once: true });
  const showHistory = ({ available, open }) => {
    fileButton.disabled = !available;
    historyItem.setAttribute('aria-checked', String(open));
    if (!available) closeFileMenu();
  };

  more.addEventListener('click', () => {
    closeFileMenu();
    menu.hidden = !menu.hidden;
  });
  menu.querySelector('[data-action="diagnostics"]').addEventListener('click', () => {
    menu.hidden = true;
    panel.hidden = false;
    diagnose();
  });
  panel.querySelector('[data-action="rerun"]').addEventListener('click', diagnose);
  panel.querySelector('[data-action="transport"]').addEventListener('click', measureTransport);
  panel.querySelector('[data-action="close"]').addEventListener('click', () => { panel.hidden = true; });

  menu.querySelector('[data-action="switch"]').addEventListener('click', () => {
    menu.hidden = true;
    switchTo();
  });

  return {
    setFile(path, settled = Promise.resolve()) {
      remembered = settled;
      filename = path;
      name.textContent = boardName(filename, boardTitle);
      name.title = path;
      shell.querySelector('.ca-path').textContent = path;
      menu.querySelector('[data-action="switch"]').hidden = false;
    },
    /** 编辑器挂上后接上它的版本面板开关：有版本记录时文件名可点，菜单里的勾跟着面板开合。 */
    setHistory(api) {
      stopHistory();
      historyApi = api;
      stopHistory = api.subscribe(showHistory);
      showHistory(api.state());
    },
    setSessions(load) {
      loadSessions = load;
      refreshSessions();
    },
    slow(step) {
      showWaiting();
      evidence.slow(step);
    },
    late(step) {
      showWaiting();
      evidence.late(step);
    },
    stop(stopped) {
      // 编辑器可能已经载入一半（出错在编辑器那两步时），事件流也断了：画布收起来，免得在上面改了却同步不出去。
      document.getElementById('root').hidden = true;
      slowShown = false;
      showBar({ text: stopText(stopped), close: closeOf(window.coda), again: reloadAgain });
      evidence.stop(stopped);
    },
    done() {
      evidence.done();
    },
    target: () => targetSelect.value || session,
    setDeliveries(value) {
      deliveries = value;
      refreshDeliveries();
    },
    report(event) {
      updateTitle(event);
      save.take(event);
      if (event.type === 'gone') {
        stopped = event.error?.message ?? String(event.error);
        showGone(`连不上这块白板了，已停止同步：${stopped}`);
      } else if (!stopped && (event.type === 'snapshot' || event.type === 'status')) {
        showGone(save.problem()?.code === 'missing' ? '这块白板的文件不在了。文件回来之前，改动只留在插件里，不会写进文件。' : null);
      }
      showStatus();
      if (event.type === 'conflict') showNotice(conflictNotice(event));
      // 投递记录变了（任何一页发的、送没送到都推）就重新取送达状态；取到快照时（启动、续不上后经请求重取）也取一次。
      if (event.type === 'deliveries' || event.type === 'snapshot') refreshDeliveries();
    },
  };
}
