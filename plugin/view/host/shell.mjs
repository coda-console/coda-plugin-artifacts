// 外壳：这个文件叫什么、在哪、出没出事、最近改过哪几个，换文件、回首页，加上盖在画布上的几条提示和诊断面板。
// 页面上没有顶栏：左上那一块由编辑器里的外框画（editor-kit 的 chrome/），这里经 file 能力交给它。放在哪、长什么样都归外框。
// 首页最下面的「连接和诊断」打开诊断面板（默认收起）：
// 跑 probes.mjs 的检查（打开诊断时才载入它，平时不载入），把结果列在屏幕上，同时经桥发给模块，由模块写进插件状态目录的 diagnostics/。
// 面板上的「传输测试」：点了才载入、跑 transport.mjs（自动诊断不跑），结果列在面板里，同样交给模块存进 diagnostics/（文件名带 -transport）。
// 保存状态按 db.mjs 交来的事件算（saveState），是一行字：保存中 / 已保存 / 没写进文件，有问题时接着写原因。
// 「改动没被收下」跟着编辑器：编辑器发 openartifacts:sync（同步状态，含没写完的文档数、搁置的改动），转成 editor-sync 交给 saveState。
// 换文件、回首页在页内做（reload.mjs 的 switcher）：换到另一个文件先让模块打开一次，打不开就留在原处；有没保存的改动先存，存不下在栏下（#ca-leave）说清楚。
// 「重新打开」跳回入口地址（reload.mjs 的 reloader），有没保存的改动时先在同一处确认；启动停住时的「重新载入」不问。
// 最近改过的几个文件问 boards 服务的 /recent：打开文件时、点开名字时、视图重新可见时各问一次。别的会话里有没有能接过来的（carry.mjs）头两个时候问。
// 点过什么记进 trace.actions（诊断报告带上），换文件慢了、失败了也存一份诊断，下次「点了没反应」有据可查。
// 启动有一步过了上限（startup.mjs）：同一栏写明「某一步已等 N 秒还没回答」，给「重新载入」；那一步照常等，回答到了就收起。首页列出文件慢由首页自己写明（entry.mjs），这一栏不重复。
// 启动出错停下：同一栏写明停在哪一步、什么错，同样给「重新载入」，收起画布。两种情况都自动存一份诊断（evidence.mjs，报告里 meta.auto 写明）。
// 这一栏总有「关闭」：关掉后，下面「连不上…了」的按钮照常能点。
// 发给哪个会话：只列检出目录和这个文件一样的会话（boards 服务的 /sessions），默认是这一页的会话。清单和选中的在 recipients.mjs，
// 由编辑器里的批注界面来画；视图重新可见时重新取一次。没刷新（请求失败、模块回答 listed: false、过了上限）时留着上一次的，提示条写明原因。
// 送达状态：没送到的在左上名字旁写「没送到 N 条」，没听到回音的另数（全是它们时写「没听到回音，先记下了」），能重试；逐条的情况在批注里。
// 文件不在了（status 的 missing）、或模块不认这个文件了、事件流不再重连（db.mjs 的 gone）：栏下写明原因，给「重新打开」和「换一个文件」。
import { createCarry } from './carry.mjs';
import { createForget } from './forget.mjs';
import { said } from './errors.mjs';
import { deliveryRows, unsentLine } from './delivery-state.mjs';
import { formatFor, listedName } from './formats/index.mjs';
import { entryOf, reloader, switcher } from './reload.mjs';
import { call } from './service.mjs';
import { createRecipients } from './recipients.mjs';
import { roomUnder } from './room.mjs';
import { inOrder } from './link.mjs';
import { STAYS, saveState } from './save-state.mjs';
import { autoEvidence, reportMeta } from './evidence.mjs';
import { LIMITS_MS, slowText, stopText, waiting } from './startup.mjs';

const MARKS = { pass: '✓', fail: '✗', info: 'ℹ', unverified: '?', skipped: '–' };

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
 * 装上外壳。`session`：这一页的会话；`go(target)`：当场换过去（boot.mjs 给的，见 entry.mjs 的 bindContexts）；
 * `opened`、`screen`：开着的几份（opened.mjs、screen.mjs），列在左上那一层最上面；`turn`：点了另一份去哪开（turn-to.mjs）；
 * `trail`：点链接换过来的那一串（trail.mjs）；`nativeBack`：返回由客户端画。回答：
 * - follow(path, fragment, made)、back(steps)：点链接、刚另存了一份，换到另一个文件、退回去（back 没得退回答 false）；
 * - setFormat(format)：定了打开哪个文件、开始打开时给它的格式说明（formats/），名字、叫法、标题、冲突提示都从它问；没打开成、退回首页时给 null；
 * - setFile(path, id)：打开文件后记下路径和编号，经 file 能力交给外框，顺便问一次最近改过的几个；
 * - setSessions(load)：load() 取 /sessions 的回答 { sessions, listed, reason }，现在取一次，之后视图重新可见时再取；
 *   target() 是选定的会话；recipients 是同一份清单和选择，给编辑器的能力（recipients.mjs）；
 * - file：给编辑器的 file 能力（{ get, subscribe }），回答 chrome/index.ts 的 FileFacts；
 * - slow(step)、late(step)、stop(stopped)、done()：startup.mjs 的 onSlow、onLate、onStop、onDone：写明在等哪一步或停在哪、给按钮，自动留证据；
 * - note({ step, label, waitedMs?, error? })：启动之外的一件要留据的事（换文件慢了、失败了），存进同一份诊断；
 * - setDeliveries({ watch, refresh, resend, resendAsk })：送达状态。watch(listener) 每次给模块说的 { threads, ask }，取不到是 null（comments.mjs 的那一份，不另取）；
 *   refresh() 马上再取；resend(几行) 把这几条批注照原来那几封各再交一次，回答没交成的原因；resendAsk(投递编号) 重发那一次「向助手提问」；
 * - report(event)：收 db.mjs 的事件，更新保存状态、提示条、送达状态和「连不上…了」的提示。
 * 编辑器的 openartifacts:sync 事件自己监听（没写完的文档数、搁置的改动交给 saveState）。
 */
export function mountShell({ trace, opened, screen, shown, turn, session, signal, generation, go = () => {}, discard = () => () => {}, trail = null, nativeBack = false }) {
  const shell = document.getElementById('ca-shell');
  const panel = document.getElementById('ca-diagnostics');
  const state = panel.querySelector('.ca-diag-state');
  const list = panel.querySelector('.ca-diag-body > .ca-diag-list');
  const transportBox = panel.querySelector('.ca-transport');
  const saved = panel.querySelector('.ca-diag-saved');
  const status = shell.querySelector('.ca-status');
  const notice = document.getElementById('ca-notice');
  const gone = document.getElementById('ca-gone');
  const stuckBar = document.getElementById('ca-reload');
  const leaveBar = document.getElementById('ca-leave');
  const entry = entryOf(location.href); // 编辑器加载前记下：重新载入就跳回这里
  const name = shell.querySelector('.ca-name');
  let format = null; // setFormat 给的，停在首页时没有
  let filename = '', title, titleInOrder = inOrder();
  const HOME = 'Artifacts'; // 停在首页时的名字
  name.textContent = HOME;
  function updateTitle(event) {
    const next = format.titleOf(event);
    if ((next === undefined && !event.turned) || !titleInOrder(event) || next === undefined) return;
    title = next;
    opened.titled(fileId, title);
    name.textContent = format.nameOf(filename, title);
    publish();
  }
  notice.querySelector('[data-action="dismiss"]').addEventListener('click', () => { notice.hidden = true; });
  const save = saveState(() => format?.viewOnly === true);
  let stopped = null; // 事件流不再重连的原因（db.mjs 的 gone）
  let deliveries = null; // setDeliveries 给的 { watch, refresh, resend, resendAsk }
  let fileId = null; // setFile 给的
  let recent = []; // 最近改过的几个：{ id, path, name }
  let handy = []; // 能放上白板的几个
  let forget = null; // 网页记住的东西清掉的那一行（forget.mjs），setKept 之后才有
  let carry = null; // 别的会话里留下的批注和版本（carry.mjs），setFile 之后才有

  const showStatus = () => {
    status.textContent = stopped ? `已停止同步：${stopped}` : save.text();
    reload.refresh();
    switching.refresh();
    publish();
  };

  // 给外框的：文件和要紧的话。平时没有 problem；没存上、没送到时才有一句，能重试的带 retry。
  let failed = null; // 没送到、还能重发的：{ text, retry }；交到了、会话还没开始的没有 retry
  const watchers = new Set();
  const problemNow = () => {
    if (!filename) return undefined;
    if (stopped) return { text: '已停止同步' };
    const text = save.text();
    if (save.problem() || !['已保存', '保存中'].includes(text)) return { text };
    return failed ?? undefined;
  };
  // 换文件、回首页：第一件事是记一笔，之后出什么岔子都看得出点到了没有。
  const act = (what) => {
    (trace.actions ??= []).push({ at: Math.round(performance.now()), what });
    if (trace.actions.length > 40) trace.actions.shift();
  };
  let switchOrder = 0;
  const switchTo = (target) => {
    switchOrder++;
    if (!target) return switching.cancel();
    act(target.context ? '换会话或文件' : target.home ? '回首页' : `换到 ${target.path}`);
    if (!target.context && !target.home && (target.id ? target.id === fileId : target.path === filename)) return switching.cancel(); // 会话换过目录的，同一个名字可能是另一份
    reload.cancel();
    switching.to(target);
  };
  const turnTo = (target) => {
    if (turn.one) act(`开 ${target.path}`);
    return turn.to({ session, ...target }, switchTo);
  };
  const open = (path, id) => turnTo({ path, id });
  /** 从名单里去掉一份。眼前这份的先换到它后面那份（没有就前面那份，都没有回首页），真换走了才去掉：`closes` 一路带到 screen.mjs 的 front，只在那里判。 */
  const off = (id) => {
    if (id !== fileId) return screen.remove(session, id);
    const next = screen.beside(session, id);
    if (next) switchTo({ path: next.name, id: next.id, closes: id });
    else switchTo({ home: true, closes: id });
  };
  const browse = () => switchTo({ home: true });
  // 点链接换过去：记下从哪来的（真换成了才算数，见 trail.mjs）；另开标签的只带上要到的那一处。
  const from = () => ({ path: filename, id: fileId, name: format?.nameOf(filename, title) ?? filename });
  const follow = (path, fragment, made = false) => turnTo({ path, fragment, made, via: { kind: 'follow', from: from(), fragment } });
  /** 就在这一页里看另一份：只给旧格子里留着字的那几份用（strays.mjs），单份页别处都走 turnTo。 */
  const visit = (path, id) => switchTo({ path, id, via: { kind: 'follow', from: from() } });
  const back = (steps) => {
    const to = trail?.back(steps);
    if (to) switchTo(to);
    return Boolean(to);
  };
  /** 「最近改过的」和「文件」那一层的一行：图标和首页用的是同一套；`big`：放上白板直接是大卡。认不得的不列。 */
  const rowsOf = (files) => files.flatMap(({ id, path, title }) => {
    const kind = formatFor(path);
    return kind ? [{ ...(id && { id }), path, name: listedName(kind, path, title), icon: kind.icon, ...(kind.pixels && { big: true }) }] : [];
  });
  // 白板的「文件」那一层搜名字：只列，不打开也不登记。现在开着的这一份不列。
  async function search(query) {
    const { files } = await call('boards/files', { session, query }, { signal });
    return rowsOf(files.filter(({ path }) => path !== filename)).slice(0, 20);
  }
  let facts = { name: '', path: '', recent: [], open, browse, search };
  let published = '';
  function publish() {
    const problem = problemNow();
    const next = { name: filename ? format?.nameOf(filename, title) ?? filename : '', path: filename };
    // 有原生返回的（iPhone）由客户端画，别处在名字前面放 ‹。
    const from = filename && !nativeBack ? trail?.top() : undefined;
    const waiting = carry?.row();
    const kept = forget?.row();
    const rows = filename ? opened.rows(session, fileId) : [];
    const pointed = filename ? opened.pointed(session) : [];
    const news = pointed.length > 0 || rows.some((one) => one.dot);
    const key = JSON.stringify([rows, pointed, next, problem?.text ?? null, Boolean(problem?.retry), recent, handy, from?.name ?? null, waiting ?? null, kept ?? null]);
    if (key === published) return;
    published = key;
    facts = { ...next, ...(problem ? { problem } : {}), ...(from ? { back: { name: from.name, go: () => back(1) } } : {}), ...(waiting ? { carry: waiting } : {}), ...(kept ? { kept } : {}), ...(rows.length > 1 ? { opened: rows, off } : {}), ...(pointed.length > 0 ? { pointed } : {}), ...(news ? { news } : {}), recent, handy, open, browse, search };
    for (const watcher of [...watchers]) watcher(facts);
  }
  // 最近改过的：问不到就留着上一次的。
  let asking = 0;
  let listed = ''; // 问的时候名单里是哪几份
  async function loadRecent() {
    if (!fileId) return;
    const ids = opened.ids(session);
    listed = String(ids);
    const mine = ++asking;
    try {
      const { files, opened: known } = await call('boards/recent', { session, id: fileId, opened: ids }, { signal });
      if (mine !== asking || signal.aborted) return;
      opened.named(session, known, ids);
      recent = rowsOf(files);
      // 开着的别的几份「最近改过的」里不列，放上白板时照样要挑得到；开得再多也不挤掉最近改过的。
      handy = rowsOf([...(known ?? []).filter((one) => one.id !== fileId), ...files]);
      publish();
    } catch {
      // 列不出只是少几行，「全部文件」还在
    }
  }
  // 名单变了：两段里不重复列同一份，最近改过的跟着重问。
  signal.addEventListener('abort', opened.onChange((of) => {
    if (of !== session || !fileId) return;
    const now = String(opened.ids(session));
    if (now !== listed) loadRecent();
    publish();
  }), { once: true });
  // 点在外框、提示条上的哪颗按钮：捕获阶段记，不管后面的处理走到哪。
  document.addEventListener('click', (event) => {
    const button = event.composedPath().find((node) => node?.matches?.('[data-opens], [data-id], [data-goto], [data-action]'));
    if (!button) return;
    const what = button.getAttribute('data-opens') ?? button.getAttribute('data-id') ?? button.getAttribute('data-action') ?? button.getAttribute('data-goto');
    if (button.closest('.ca-chrome, #ca-bars')) act(`点 ${what}`);
    if (button.getAttribute('data-opens') === 'files') loadRecent();
    if (button.getAttribute('data-opens') === 'name') {
      loadRecent();
      carry?.ask();
    }
  }, { capture: true, signal });
  // 栏下的「连不上…了」：原因和两个按钮。`text` 为 null 时收起（问题解除了，且没有停止同步）。
  // 要一直挂到问题解除：内容让到它下面，开头几行才看得到、点得到。
  const goneRoom = roomUnder(document, '--ca-gone-bottom', () => [gone]);
  goneRoom.watch(gone);
  signal.addEventListener('abort', goneRoom.stop, { once: true });
  const showGone = (text) => {
    gone.querySelector('.ca-gone-text').textContent = text ?? '';
    gone.hidden = text === null;
    goneRoom.make();
  };
  // 栏下的一条：`state` 为 { text, again }，again 为 null 时不给「重新载入」；null 收起。
  // `other`：启动停住了，外框还不在，这一条给「换一个文件」；知道是哪个文件的一并写明。
  const showBar = (state) => {
    stuckBar.hidden = !state;
    if (!state) return;
    stuckBar.querySelector('.ca-reload-text').textContent = state.other && filename ? `${filename}：${state.text}` : state.text;
    stuckBar.querySelector('[data-action="switch"]').hidden = !state.other;
    const button = stuckBar.querySelector('[data-action="reload"]');
    button.hidden = !state.again;
    button.textContent = state.other ? '重新载入' : '再试一次';
    button.onclick = state.again ?? null;
  };
  // 栏下的确认（换文件时在存、在打开、存不下；重新打开前还有没保存的改动）：`state` 为 { text, choices: [{ id, label, run }] }，null 收起。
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
  /** 编辑器把手上的算完：图片正打着的字、正拨着的（vendor/…/image-editor/src/main.ts 听它）。 */
  const finish = () => void window.dispatchEvent(new Event('openartifacts:finish'));
  const reload = reloader({ location: { replace: (url) => !signal.aborted && location.replace(url) }, entry, show: showBar, ask: showLeave, unsaved: () => save.unsaved(), status: () => status.textContent, file: () => format.words.file, discard: () => discard(fileId), finish });
  const switching = switcher({
    ask: showLeave,
    unsaved: () => save.unsaved(),
    // 打得开、读得出才换。
    async check(path, stop, id) {
      const kind = formatFor(path);
      if (!kind) throw said('这种文件打不开');
      const either = AbortSignal.any([stop, signal]);
      const meta = await call('files/open', { session, path, format: kind.name, ...(id ? { id } : {}) }, { signal: either });
      await call(`files/files/${meta.id}/snapshot`, undefined, { signal: either });
    },
    go(target, loses) {
      // 等点按处理完才卸下它所在的外框。期间来的新选择可以取代这次。
      const order = switchOrder;
      queueMicrotask(() => {
        if (order !== switchOrder || signal.aborted) return;
        const back = target.path && filename && { path: filename, id: fileId }; // 打不开退回现在这个文件
        // 真要卸下了才放弃：这一下被新的选择取代、还留在原来的文件时，底要在。可能退回来的，底先放一边。
        if (loses) discard(fileId, { aside: Boolean(back) });
        go(back ? { ...target, fallback: back } : target);
      });
    },
    finish,
    note: (what) => note(what),
    nameOf: (path) => formatFor(path)?.nameOf(path) ?? path,
    status: () => status.textContent,
    file: () => format?.words.file ?? '白板',
  });
  signal.addEventListener('abort', () => {
    switching.cancel();
    reload.cancel();
  }, { once: true });
  stuckBar.querySelector('[data-action="dismiss"]').addEventListener('click', () => { stuckBar.hidden = true; });
  gone.querySelector('[data-action="reopen"]').addEventListener('click', () => {
    switchOrder++;
    switching.cancel();
    reload.confirmReopen();
  });
  gone.querySelector('[data-action="switch"]').addEventListener('click', browse);
  stuckBar.querySelector('[data-action="switch"]').addEventListener('click', browse);

  // 还没回来的不再发一遍：那一句话在回来之前一直在，「重试」点得到。
  const resending = new Set();
  function resend(rows) {
    const keyOf = (row) => row.thread ?? row.delivery;
    const left = rows.filter((row) => !resending.has(keyOf(row)));
    const once = (some, sent) => {
      for (const row of some) resending.add(keyOf(row));
      sent.catch(() => {}).finally(() => { for (const row of some) resending.delete(keyOf(row)); });
    };
    const notes = left.filter((row) => row.thread);
    // 左上那一行只写几条没送到：为什么没成，在提示条里说。
    if (notes.length > 0) once(notes, deliveries.resend(notes).then((reasons) => { if (reasons.length > 0) showNotice(`再试一次没成：${reasons.join('')}`); }));
    for (const row of left) if (!row.thread) once([row], deliveries.resendAsk(row.delivery));
  }
  function takeDeliveries(answer) {
    const rows = answer ? deliveryRows(answer, { sessions: recipients.sessions() }) : [];
    const unsent = unsentLine(rows);
    if (!answer) failed = { text: '送达状态取不到', retry: deliveries.refresh };
    else failed = unsent && { text: unsent.text, ...(unsent.rows.length > 0 ? { retry: () => resend(unsent.rows) } : {}) };
    publish();
  }
  window.addEventListener('openartifacts:sync', (event) => {
    save.take({ type: 'editor-sync', pending: event.detail?.pending ?? 0, parked: event.detail?.parked ?? [] });
    showStatus();
  }, { signal });

  /** 顶上的提示。`act`：带一颗按钮 { label, run }，点了就收起。 */
  const showNotice = (text, act) => {
    notice.querySelector('.ca-notice-text').textContent = text;
    const button = notice.querySelector('[data-action="notice"]');
    button.hidden = !act;
    button.textContent = act?.label ?? '';
    button.onclick = act ? () => {
      notice.hidden = true;
      act.run();
    } : null;
    notice.hidden = false;
  };
  /** 还写着这一句就收起来。 */
  const hideNotice = (text) => {
    if (notice.querySelector('.ca-notice-text').textContent === text) notice.hidden = true;
  };
  // 超过上限、没写进文件：人要知道删短就好。左上那一句放不全，所以另在提示条写全，能关掉；写回去了就收起。
  let told = null;
  const tellOverLimit = () => {
    const problem = save.problem();
    const over = problem?.code === 'unwritable' ? problem.message : null;
    if (over === told) return;
    if (told !== null) hideNotice(told);
    told = over;
    if (over !== null && notice.hidden) showNotice(over);
  };

  // 发给哪个会话：清单和选中的归 recipients.mjs，编辑器里的批注界面来画。
  const recipients = createRecipients({
    session,
    signal,
    limit: LIMITS_MS.sessions,
    failed: (reason, kept) => {
      if (kept) showNotice(`会话列表没刷新：${reason}。先用之前列出的会话。`);
    },
  });
  shown.onChange((on) => {
    if (!on) return;
    recipients.capability.refresh();
    loadRecent();
  }, signal);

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
    const [first] = waiting(trace).filter((step) => step.id !== 'list');
    if (first) {
      slowShown = true;
      showBar({ text: slowText(first, performance.now()), again: reloadAgain, other: true });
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
      const { panelChecks } = await import('./probes.mjs');
      const report = await panelChecks({ trace, viewBase: new URL('../../', import.meta.url).href });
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

  const note = (what) => {
    if (!signal.aborted) evidence.note(what);
  };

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

  const openDiagnostics = () => {
    panel.hidden = false;
    diagnose();
  };
  trace.diagnose = openDiagnostics; // 测试台用：打开着文件时页面上没有诊断的按钮
  panel.querySelector('[data-action="rerun"]').addEventListener('click', diagnose);
  panel.querySelector('[data-action="transport"]').addEventListener('click', measureTransport);
  panel.querySelector('[data-action="close"]').addEventListener('click', () => { panel.hidden = true; });

  return {
    switchTo,
    follow,
    back,
    showNotice,
    hideNotice,
    setFormat(next) {
      format = next;
      title = undefined; // 上一次没打开成的留下的
      titleInOrder = inOrder();
      name.textContent = format ? format.nameOf('') : HOME;
    },
    setFile(path, id) {
      filename = path;
      fileId = id;
      carry = createCarry({ id, signal, changed: publish });
      name.textContent = format.nameOf(filename, title);
      name.title = path;
      shell.querySelector('.ca-path').textContent = path;
      publish();
      loadRecent();
      carry.ask();
    },
    /** 网页记住的东西（capabilities/kept.mjs）；别的格式没有，不用叫。 */
    setKept(kept) {
      forget = createForget({ kept, signal, changed: publish, tell: showNotice });
      publish();
    },
    /** file 能力：给编辑器里的外框画左上那一块。 */
    file: {
      get: () => facts,
      subscribe(watcher) {
        watchers.add(watcher);
        return () => watchers.delete(watcher);
      },
    },
    setSessions(load) {
      recipients.source(load);
    },
    recipients: recipients.capability,
    slow(step) {
      showWaiting();
      evidence.slow(step);
    },
    late(step) {
      showWaiting();
      evidence.late(step);
    },
    note,
    /** 重新载入：跳回入口。 */
    reopen: reloadAgain,
    visit,
    browse,
    stop(stopped) {
      // 编辑器可能已经载入一半（出错在编辑器那两步时），事件流也断了：画布收起来，免得在上面改了却同步不出去。
      document.getElementById('root').hidden = true;
      slowShown = false;
      showBar({ text: stopText(stopped), again: reloadAgain, other: true });
      evidence.stop(stopped);
    },
    done() {
      evidence.done();
    },
    target: () => recipients.capability.get().chosen,
    setDeliveries(value) {
      deliveries = value;
      value.watch((answer) => signal.aborted || takeDeliveries(answer));
    },
    report(event) {
      if (!format) return; // 没打开成的那个文件迟到的事件
      updateTitle(event);
      save.take(event);
      if (event.type === 'gone') {
        stopped = event.error?.message ?? String(event.error);
        showGone(`连不上${format.words.one}了，已停止同步：${stopped}`);
      } else if (!stopped && (event.type === 'snapshot' || event.type === 'status')) {
        const then = format.viewOnly ? `${STAYS}。` : '文件回来之前，改动只留在插件里，不会写进文件。';
        showGone(save.problem()?.code === 'missing' ? `${format.words.one}的文件不在了。${then}` : null);
      }
      showStatus();
      tellOverLimit();
      if (event.type === 'conflict') showNotice(format.conflictNotice(event));
    },
  };
}
