// 视图沙箱测试台：用本机无头 Chrome 复刻 Coda 的插件视图，跑视图里的平台检查（view/host/probes.mjs，和设备上的诊断面板同一份），
// 再加几项只有测试台看得到的检查，输出每一项的结果。
//
// 复刻的部分（照 Coda 客户端 origin/main 76b13ffb 的 Sources/CodaCore/PluginViewDocument.swift）：
// - 外层宿主页里一个 <iframe sandbox="allow-scripts" allow="autoplay; fullscreen">，来源不透明；
// - 只给入口 HTML 在 <head> 最前注入 CSP（meta）和桥脚本；CSP 原文见 harness-host.mjs 的 VIEW_POLICY，coda-view: 换成测试台的本地地址；
// - 桥：页面 postMessage({codaView:'call'}) 给宿主页，宿主页转给模块，回答 {codaView:'reply'}；模块的消息以 {codaView:'event', name:'message'} 送进来，
//   页面里作为 window 的 message 事件派发；所有文件响应带 Access-Control-Allow-Origin: *。
// 不同于真实客户端的地方：宿主页经 HTTP（/bridge、/events）而不是 WKWebView 的 messageHandlers 找模块，所以它的 CSP 多一条 connect-src；
// 页面里 fetch 的 coda-view://service/ 由测试台的桥改写到本地 /service/；浏览器是 Chrome 不是 WebKit；127.0.0.1 是安全上下文
// （真机上 coda-view: 不是安全上下文；--insecure、--webkit-limits 用一个映射到回环的假域名跑非安全上下文）。
// Mac 跑法（不加 --ios）照真机上传输测试的结果（docs/coda-issues/7-mac-stream-large-write-tail-held.md）：事件流里一次写出（模块的一次 enqueue）
// 超过 32 KB 时，先交出前 32 KB，压住其余的（末尾一段），等这条流后面另有一次单独的写出才一起交给页面；同一个宏任务里紧跟着的写出不算，
// 接在压着的后面一起压住（见 harness-host.mjs 的 relay）。模块的冲刷块另排 setTimeout(0)，是单独的写出，所以平时它把末尾放出来；
// 检查「冲刷块没起作用」（large-change-held）时另开一个比这更严的开关（net.flushIgnored）：压住的只由心跳放出，冲刷块和之后的事件都不放出它
// （像旧版 17:10:09 那次）。规则是确定的，不随机。iPhone 跑法不压。
// 模块的心跳注入成 HEARTBEAT_MS（2 秒），免得等真实的 10 秒。
//
// 模块侧：用 mock 的 coda（views.register、serve、plugin.state、query 会话的工作目录、handle 登记工具、stream 登记读的流（测试台不读）、replace、error、tell 记下发给会话的文字）加载真实的 plugin/main.mjs，状态目录在 .cache/harness/state/（每次清空），
// 会话的工作目录是一个新建的临时目录（一开始是空的，跑完删掉）。
// 端到端（每种跑法都做）：工作目录是空的，视图显示提示，点「新建示例白板」打开 sample.board.json；拖动、新建便签、改文字，停手后文件随之改变；
// 重新载入视图再打开，改动还在，这次启动一秒内完成；直接改文件、模拟 agent 经模块的函数接口改，一秒内编辑器里出现；外部改动盖过没写回的修改时显示提示；
// 断开事件流再重连（补发一次；纪元对不上时模块发 reset，视图经请求重取快照、编辑器重读，纪元一直对不上时按退避重取），编辑器和模块一致。
// 启动不等事件流（每种跑法都做）：白板快照超过 64 KB 时照样在上限内打开；事件流一直连不上时，
// 已有的批注、版本列表和保存状态也都有，不靠任何实时事件。
// 批注和 agent（每种跑法都做）：在视图里给元素加批注，模块存下了；回复按回车（发给助手），模块叫会话（替身记下聊天里那条，连同它读到的附注逐项核对）；
// 用插件工具回复、标记已处理、改元素（经登记的处理函数，当会话去调），一秒内出现在视图里。
// 版本（每种跑法都做）：人在视图里改、agent 用工具改之后，工具列出的版本带对了会话和身份；用工具恢复到早一个版本，视图一秒内变成那个样子；
// 左上名字那一层里（用鼠标点开）列着各个版本，你、助手、别处改的都在。
// 入口和外壳（每种跑法都做）：重新载入视图直接回到上次的白板；发给会话后栏上显示送达和「闲着时发一句话它才读到」，「发给」只列工作目录相同的会话，
// 没送到的显示原因、能重发；标题下拉里「换一个文件」跳回入口；按路径打开（挡下不在工作目录的、不是白板的）；文件被删后栏下写明原因，
// 模块重启后不认这个文件（not_found）时视图不再重连、编辑器里的元素还在；跳回入口被挡（入口地址回答 204，页面留在原处）时栏下写明退路、给「再试一次」；
// 视图开着时多了一个同目录的会话，点开「发给」就重新取（菜单开着时不换选项），再点开时列出它、选的不变，模块列不出会话（listed: false）时列表照旧并提示；
// 有没保存的改动时点「换一个文件」（leave-confirm、leave-discard）：写请求压在测试台里，页内出现确认（用鼠标点，iPhone 尺寸也点得到），取消什么都不发生，
// 选「等保存完再切换」放开写请求后才切换、文件里有这处改动，选「放弃改动」立刻切换、这处改动没进文件；外壳在写请求到测试台之前就已经知道有改动；
// 启动慢了（扣住 files/open，过了上限才放开）：栏下先写明「「打开文件」已等 N 秒还没回答」、给「重新载入」「换一个文件」，马上自动存一份启动记录，
// 探针跑完补进同一份（白板相关项记为未到这一步）；放开后白板照常打开、提示收起，同一份报告补上完成时间；之前的各次正常启动都不自动存诊断。
// 编辑器改造（每种跑法都做，见 editorChecks）：编辑器里没有和外壳重复的保存状态；模块拒收一次写，外壳栏提示「插件没收下」，撤销后提示消失；
// 看旧版本时恢复点中的一样，版本列表多出一条带 restoredFrom 的恢复；粘贴工作目录里图片的路径插入成图片；（--webkit-limits）没有 navigator.clipboard 时复制能用；
// 记录粘贴一张大图后 OA 把它压成多大。
// 传输测试（每种跑法都做）：正常启动、手动诊断、自动诊断都不发传输测试的请求；点诊断面板的「传输测试」，五种情况都记下回答头、各块和到齐时间，面板列出、存进 diagnostics/。
// 诊断报告（手动、自动）都带事件流每条连接的时序。
//
// 用法：node scripts/harness.mjs [--quick] [--ios] [--insecure] [--webkit-limits] [--keep]
//   --quick  只跑要紧的几步（清单在 harness-quick.mjs，项目检查跑的就是它）：清单里的每一步都通过、页面里没有未捕获异常才退出 0。
//   --ios   页面的 coda.platform 报 ios，按 iPhone 尺寸（390×844、像素比 3，像素比由启动参数给）跑（诊断文件名带 iphone），事件流不压；
//           视图加载后先自检视图量到的尺寸和像素比，对不上就立刻失败退出（退出码 1）。
//   开头都会打印 Chrome 的版本。
//   --insecure  视图从 http://coda-harness.test（映射到 127.0.0.1）加载，不是安全上下文
//   --webkit-limits  复刻真机（Mac、iPhone 的 WKWebView）上 Chrome 没有的限制，见 harness-host.mjs 的 WEBKIT_LIMITS：
//           非 blob 地址的 Worker 构造照常返回、随后报 error 事件（真机就是这样，不同步抛错）；
//           视图不是安全上下文（含 --insecure 的假域名），没有 crypto.randomUUID、crypto.subtle。
//           编辑器的 Worker 要真的回过消息。
//   --keep  跑完不删 Chrome 的用户数据目录
// 退出码：编辑器没起来、有未捕获错误、白板没渲染、端到端的任何一项不通过、编辑器的 Worker 没起来或没回包、Worker 判定认不出六个反例（没起、起了没回包、启动报错、清单外的报错、构造时同步抛错、whiteboard-looks 没回包而别的回了）之一、
// 诊断面板的总结与各项结论不符、
// 诊断没写进状态目录、（--webkit-limits）限制没生效，或测试台自身出错时为 1；其余不通过的项照常列出，退出码仍为 0。
import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { crc32, deflateSync } from 'node:zlib';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, readdir, readFile, realpath, rename, rm, utimes, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { homedir, tmpdir } from 'node:os';
import { extname, join, normalize, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { activate, buffer, comments } from '../plugin/main.mjs';
import { proposalsFor } from '../plugin/lib/proposals.mjs';
import { focusFor } from '../plugin/lib/focus.mjs';
import { ARTIFACT_KIND } from '../plugin/lib/tools.mjs';
import { LIMITS_MS } from '../plugin/view/host/startup.mjs';
import { toolHands } from './board-hands.mjs';
import { b2Checks } from './harness-b2.mjs';
import { connect } from './cdp.mjs';
import { sameComposer } from './composer-shape.mjs';
import { boardChromeSteps } from './chrome-steps.mjs';
import { QUICK_STEPS } from './harness-quick.mjs';
import { ENTRY, TYPES, entryHtml, hostPage, inPlace, relay, spent, spawnHere } from './harness-host.mjs';
import { EMBED_CHECKS, embedChecks } from './harness-embed.mjs';
import { startEmbeds } from './harness-embeds.mjs';
import { LOOK_CHECKS, READY, lookChecks } from './harness-look.mjs';
import { TOOLS_CHECKS, toolsChecks } from './harness-tools.mjs';
import { FIXES_CHECKS, fixesChecks } from './harness-fixes.mjs';
import { PROPOSAL_CHECKS, proposalChecks } from './harness-proposals.mjs';
import { ASK_CHECKS, askChecks } from './harness-ask.mjs';
import { PICKS_CHECKS, picksChecks } from './harness-picks.mjs';
import { WORDS_CHECKS, wordsChecks } from './harness-words.mjs';
import { FOCUS_CHECKS, focusBoardChecks } from './harness-focus.mjs';
import { BACK_CHECKS, backBoardChecks } from './harness-back.mjs';
import { learnt, mockStart } from './start-rig.mjs';
import { START_CHECKS, startBoardChecks } from './start-steps.mjs';
import { mockTurns } from './turns-rig.mjs';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const PLUGIN = join(ROOT, 'plugin');
const WORK = join(ROOT, '.cache', 'harness');
const STATE = join(WORK, 'state');
const PROFILE = join(WORK, 'chrome-profile');
// 独立检出的检查也能复用本机解压的 Chrome for Testing 无头版。
const SYSTEM_CHROME = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const HEADLESS_SHELL = join(homedir(), 'Library', 'Caches', 'coda-plugin-artifacts', 'chrome-headless-shell', 'chrome-headless-shell');
const CHROME = process.env.CHROME_PATH ?? (existsSync(SYSTEM_CHROME) ? SYSTEM_CHROME : HEADLESS_SHELL);
const IOS = process.argv.includes('--ios');
// --size=宽x高：按这个尺寸跑（不给：iPhone 390×844，Mac 照窗口 1200×800）。
const SIZE = process.argv.find((arg) => arg.startsWith('--size='))?.slice(7).split('x').map(Number) ?? null;
const IOS_WIDTH = SIZE?.[0] ?? 390;
const IOS_HEIGHT = SIZE?.[1] ?? 844;
const IOS_SCALE = 3;
const KEEP = process.argv.includes('--keep');
// --quick：只跑清单里的步骤（见 harness-quick.mjs）。
const QUICK = process.argv.includes('--quick') ? QUICK_STEPS.board[IOS ? 'ios' : 'mac'] : null;
// 只跑一部分（开发时用）：--only=proposal 或 HARNESS_ONLY=proposal（逗号隔开可以给几个）只新建示例白板、跑编号以它们开头的检查，其余不跑，跑完一项就写一行；退出码只看跑了的。
const ONLY = QUICK ?? (process.argv.find((arg) => arg.startsWith('--only='))?.slice(7) ?? process.env.HARNESS_ONLY)?.split(',') ?? null;
/** 编号 `id` 的这一步跑不跑：--quick 认整个编号，另两种认开头。 */
const wanted = (id) => !ONLY || (QUICK ? QUICK.includes(id) : ONLY.some((one) => id.startsWith(one)));
class OnlyDone extends Error {}
const LIMITS = process.argv.includes('--webkit-limits');
const HOST = process.argv.includes('--insecure') || LIMITS ? 'coda-harness.test' : '127.0.0.1';
// Mac 跑法（不是 --ios）：事件流里一次写出超过这么多字节时，交出这么多，压住其余的（见 harness-host.mjs 的 relay）。
const HOLD_OVER = IOS ? null : 32 * 1024;
// 注入模块的心跳间隔（产品默认 10 秒）。
const HEARTBEAT_MS = 2000;
const TOTAL_TIMEOUT_MS = 1_800_000; // 软件渲染、机器忙时整组一遍量到过 14 分钟
// 有些东西还没搬进界面外框，查它们的步骤先跳过。哪一路搬过来了，把那几步改到新位置、从这里删掉。
const WAITING = {
};
const SKIPPED = new Map(Object.entries(WAITING).flatMap(([lane, ids]) => ids.map((id) => [id, lane])));
const SESSION = 'harness-session';
// 别的会话：OTHER 的工作目录和测试台的会话相同（「发给」里应列出），ELSEWHERE 是另一个目录（不应列出）。
const OTHER = 'harness-other';
const ELSEWHERE = 'harness-elsewhere';
// 视图开着时才出现的同目录会话（「发给」点开时要重新取到它）。
const NEWCOMER = 'harness-newcomer';
// 端到端检查：每种跑法都做，都算关键项。
const E2E = ['entry-empty', 'board-chrome', 'entry-retry', 'entry-create', 'editor-chinese', 'interaction', 'edit-create', 'edit-text', 'file-written', 'reopen', 'startup-fast', 'leave-confirm', 'leave-discard', 'external-edit', 'agent-write', 'conflict-notice', 'reconnect-replay', 'reconnect-reset',
  'comment-create', 'comment-send', 'delivery-status', 'name-undelivered', 'tool-reply', 'tool-resolve', 'tool-write', 'comment-near', 'history-identity', 'history-restore', 'history-panel',
  'prototype-svg', 'large-board-open', ...(IOS ? [] : ['large-change-held']), 'comment-group', 'reopen-no-live-events', 'sessions-refresh', 'switch-board', 'open-by-path', 'context-switch', 'file-gone', 'leave-over-gone', 'reload-dismiss', 'reopen-missing', 'reload-stuck', 'startup-slow',
  // 编辑器改造（editorChecks）
  'parked-undo', 'editor-save-status', 'undo-multi-element', 'history-restore-picked', 'paste-path', 'copy-bridge', ...(LIMITS ? ['copy-fallback'] : []),
  // 视图侧的入口（harness-b2.mjs）
  'title-menu', 'comments-overview', 'send-all', 'send-all-many', 'hide-markers', 'shell-keys', 'lock-badge', 'restore-before', 'restore-before-repeat', 'restore-before-reset', 'send-all-none', 'send-all-more', 'restore-later-follows', 'restore-skipped-locked', 'restore-missing-version-stub', 'restore-items-failed-stub',
  // 助手的可调方案（harness-proposals.mjs）；停上去先看只有鼠标
  ...PROPOSAL_CHECKS.filter((id) => !(IOS && id === 'proposal-peek')),
  // 白板的画面（harness-look.mjs）
  ...LOOK_CHECKS,
  ...TOOLS_CHECKS,
  // 白板里的网页卡片（harness-embed.mjs）
  ...EMBED_CHECKS,
  ...FIXES_CHECKS,
  // 选几样、一起说一句（harness-picks.mjs）
  ...PICKS_CHECKS,
  // 请助手做（harness-ask.mjs）
  ...ASK_CHECKS,
  // 对几个字、对一格说一句（harness-words.mjs）
  ...WORDS_CHECKS,
  // 焦点（harness-focus.mjs）
  ...FOCUS_CHECKS,
  // 指得回（harness-back.mjs）
  ...BACK_CHECKS,
  // 按 ↑ 当场开始（start-steps.mjs）
  ...START_CHECKS,
  ...(IOS ? ['history-panel-narrow'] : [])];
const CRITICAL = ['editor-started', 'uncaught-errors', 'board-rendered', ...E2E, 'worker', 'editor-worker', 'worker-none', 'worker-silent', 'worker-error',
  'worker-foreign-error', 'worker-sync-throw', 'worker-looks-silent', 'diagnostics-summary', 'diagnostics-file', 'transport-test', 'startup', 'diagnostics-not-reached',
  ...(LIMITS ? ['webkit-limits'] : [])];

const log = (...args) => console.log(...args);

/** 一张 `size`×`size` 的随机噪点 PNG（RGB，压不小），回答 data URL。 */
function noisePng(size) {
  const chunk = (type, data) => {
    const length = Buffer.alloc(4);
    length.writeUInt32BE(data.length);
    const body = Buffer.concat([Buffer.from(type, 'latin1'), data]);
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(crc32(body));
    return Buffer.concat([length, body, crc]);
  };
  const header = Buffer.alloc(13);
  header.writeUInt32BE(size, 0);
  header.writeUInt32BE(size, 4);
  header.set([8, 2, 0, 0, 0], 8); // 8 位、RGB
  const rows = Buffer.concat(Array.from({ length: size }, () => Buffer.concat([Buffer.from([0]), randomBytes(size * 3)])));
  const png = Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', header), chunk('IDAT', deflateSync(rows)), chunk('IEND', Buffer.alloc(0))]);
  return `data:image/png;base64,${png.toString('base64')}`;
}
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// ---- 模块：mock 的 coda ----

const providers = new Map();
const services = new Map();
const operations = new Map(); // 插件工具：`${协议} ${操作}` → 处理函数
const turns = mockTurns(SESSION);
const told = []; // 模块交给会话的：{ session, text }，一个调用编号一条
let tellAnswer = { told: true }; // 会话那头的回答，改成 { told: false } 是归档了
let listFails = false; // coda.list 抛错（见 list）
await rm(STATE, { recursive: true, force: true });
await mkdir(STATE, { recursive: true });
const WORKSPACE = await realpath(await mkdtemp(join(tmpdir(), 'coda-artifacts-harness-')));
const workspaces = { [SESSION]: WORKSPACE, [OTHER]: WORKSPACE, [ELSEWHERE]: tmpdir() };
const coda = {
  plugin: { id: 'coda-artifacts', path: PLUGIN, state: STATE },
  views: { register: (id, provider) => providers.set(id, provider) },
  serve: async (id, handler) => {
    services.set(id, handler);
    return { dispose: async () => services.delete(id) };
  },
  // 会话的工作目录（coda/thread@1 的 workspace）：测试台的会话和 OTHER 是临时目录，ELSEWHERE 是系统临时目录。
  async query(resource, name) {
    if (resource?.kind !== 'coda/thread@1' || name !== 'workspace' || !workspaces[resource.id]) throw new Error(`测试台不认识的查询：${resource?.kind} ${resource?.id} ${name}`);
    return { state: 'ready', path: workspaces[resource.id], project: null };
  },
  // 本机的会话记录（coda/thread@1，权限组 read）。listFails 时抛错：模块的 /sessions 就回答 listed: false（真机上没权限、平台不支持时就这样）。
  async list(kind, options) {
    if (kind !== 'coda/thread@1' || options?.scope !== 'local') throw new Error(`测试台不认识的列出：${kind}`);
    if (listFails) throw new Error('测试台让列出会话失败');
    return Object.keys(workspaces).map((id) => ({ id, spec: { project: 'harness', parent: null }, status: { title: { [SESSION]: '测试台会话', [OTHER]: '同目录的会话', [ELSEWHERE]: '别处的会话', [NEWCOMER]: '新开的会话' }[id], archived: false } }));
  },
  handle(kind, operation, handler) {
    operations.set(`${kind} ${operation}`, handler);
    return { dispose: () => operations.delete(`${kind} ${operation}`) };
  },
  stream: async () => ({ dispose: () => {} }),
  replace: async () => {},
  spawn: spawnHere,
  error: (code, message, more = {}) => Object.assign(new Error(message), { code, ...more }),
  watch: turns.watch,
  // 会话那头（start-rig.mjs 接到 wake 上）：记下交给哪个会话、什么字，回答 tellAnswer（默认收下）。
  async tell(session, text) {
    told.push({ session, text });
    return tellAnswer;
  },
};
const starts = mockStart(turns);
await activate(starts.wrap(coda), { heartbeatMs: HEARTBEAT_MS, ...starts.options });
/** 当测试台的会话调一个插件工具（ctx.caller.parent 是会话）。 */
// 白板的读写、批注和版本都在 coda-artifacts/artifact@1。
const tool = (operation, input, session = SESSION) => operations.get(`${ARTIFACT_KIND} ${operation}`)(input, { caller: { local: true, parent: { kind: 'coda/thread@1', id: session, turnId: turns.id } } });


// ---- HTTP ----

// 视图的事件流（files 服务的 /files/<编号>/events）：drop() 断开全部；blocked 时回答 503（模拟连不上）；
// otherEpoch 时把请求里的纪元换掉，模块认作重启过、发 reset（模拟续不上），为 'once' 时只换下一个；
// Mac 跑法压末尾（HOLD_OVER）：heldTails 数压过几次，releasedTails 记每次放出（{ at, by, pingsInTask }：by 为 'ping'、'event' 是被单独的写出（ping 或事件）放出，
// 'heartbeat' 是 flushIgnored 时被心跳放出，'end' 是流结束；pingsInTask 是当作同一个宏任务接住的 ping 数）；
// flushIgnored 为真时压住的只由心跳放出（冲刷块没起作用，之后的事件也没放出它），swallowed 数这样接住过几块；
// transportRequests 数传输测试的请求；refuseEdit 时改一句批注的请求回 503（不交给模块），是 Promise 就等它兑现了才回；loseComment 时下一次写批注、写回复照常存下、回答换成 503；refuseWrite 时下一个写请求以 too_many_elements 拒收（不交给模块）；
// holdEntry 时入口地址回答 204（浏览器不换文档，页面留在原处，模拟 Coda 客户端取消了跳回入口），heldEntries 记下挡了几次；
// refuseKeep 时 boards/keep 回答 unavailable（不交给模块，记着的开着哪几份、眼前哪一份不变）；
// holdWrite 时写请求先压住（writes 记每个写请求到测试台的时间），releaseWrites() 放开，releaseWrites(true) 改回答 503 丢掉；
// holdOpen 时 files/open 先不回答（模拟模块请求慢），release() 之后才照常交给模块。
const net = {
  streams: new Set(), blocked: false, otherEpoch: false, refuseWrite: false, refuseEdit: false, loseComment: false, holdEntry: false, heldEntries: 0, refuseList: false, refuseKeep: false, noPlaces: false,
  holdOpen: false, held: [], heldTails: 0, releasedTails: [], flushIgnored: false, swallowed: 0, transportRequests: 0,
  holdWrite: false, heldWrites: [], writes: [],
  // 再载入的视图里有没有 window.coda.embed：yes 有；update 是老客户端；no 是访客打开的视图、好友的界面（harness-host.mjs 的 entryHtml）。
  frames: 'yes',
  // 隔离框来取网页时先问它：回答 Response 就用它的，null 照常；可以拖着不答。
  beforeEmbed: async () => null,
  // 最近 12 次写和采纳：{ to（write、commit）, at（到测试台）, answered（回答出去的时间，没回答为 null）, status, body（截到 400 字） }。检查失败时打印。
  sent: [],
  // 版本恢复相关的桩（模块侧另一个分支在加的键，这个分支的模块还没有）：itemsBefore { 线程: [{ round, before, force? }] } 给 /items 的条目补 before（模块自己给了就不动，force 为真的桩盖过它）；
  // itemsFail 让 /items 回答 log_failed；versionFail 让读某一版（history/<版本>）回答 unavailable；restoreStub 直接回答 history/restore（不真的恢复）。
  itemsBefore: null, itemsFail: false, versionFail: false, restoreStub: null,
  // 真实的恢复回答（history/restore，没被桩替掉的）：{ status, body }，按发生的先后。
  restoreLog: [],
  // 采纳（POST …/commit）：commits 按先后记 { body, status, answer }；loseCommit 为真时下一次照常写进去、但不回答（连接断掉）；
  // beforeCommit() 在交给模块之前做一次。troubles 记视图报的「算不出来」。
  commits: [], loseCommit: false, beforeCommit: null, troubles: [],
  // slowComments 为真时，批注清单（GET /files/<编号>/comments）扣住，等它变回假。
  slowComments: false,
  // holdQueue 为真时，GET /files/<编号>/queue（「全部发给助手」点击时的预检）扣住，等 releaseQueue 放行。
  holdQueue: false, heldQueue: [],
  releaseQueue() {
    net.holdQueue = false;
    for (const go of net.heldQueue.splice(0)) go();
  },
  drop() {
    for (const res of net.streams) res.destroy();
    net.streams.clear();
  },
  release() {
    for (const go of net.held.splice(0)) go();
  },
  // 放开压着的写请求；drop 为真时回答 503，写不进模块（页面已经换走了，这一笔不该落进文件）。
  releaseWrites(drop = false) {
    for (const go of net.heldWrites.splice(0)) go(drop);
  },
};
const requests = [];
const oaShellMessages = [];
const bridgeCalls = {};
let kept = null; // 视图最后存的那一格（window.coda.setState），重新载入再给它
const hostArgs = new Map(); // 会话 → 宿主最近给的参数；重新载入照它给，和真的宿主一样
const hostOpenings = new Map(); // 会话 → 那一次打开的编号
let hostSession = SESSION; // 页面现在在哪个会话里
const bridgeCopies = []; // 视图经桥的 window.coda.copy 交来的文字
const bridgeOpens = []; // 视图经桥的 window.coda.open 交来的地址
const posted = []; // 模块发给视图的消息（诊断存好了的回音等）
const viewPosts = []; // 视图经桥发给模块的消息（诊断报告等）
let view = null;

async function readBody(req) {
  const chunks = [];
  for await (const chunk of req) chunks.push(chunk);
  return Buffer.concat(chunks);
}

async function serveService(req, res, url) {
  const [, , id, ...rest] = url.pathname.split('/');
  const handler = services.get(id);
  if (!handler) return res.writeHead(404, { 'access-control-allow-origin': '*' }).end();
  const events = id === 'files' && /^files\/[^/]+\/events$/.test(rest.join('/'));
  if (id === 'transport') net.transportRequests += 1;
  if (id === 'files' && /^files\/[^/]+\/write$/.test(rest.join('/')) && net.refuseWrite) {
    net.refuseWrite = false;
    return res.writeHead(409, { 'content-type': 'application/json', 'access-control-allow-origin': '*' }).end(JSON.stringify({ error: { code: 'too_many_elements', message: '测试台拒收：白板最多 800 个元素' } }));
  }
  if (id === 'files' && /^files\/[^/]+\/comments\/edit$/.test(rest.join('/')) && net.refuseEdit) {
    await net.refuseEdit;
    return res.writeHead(503, { 'content-type': 'application/json', 'access-control-allow-origin': '*' }).end(JSON.stringify({ error: { code: 'unavailable', message: '测试台丢掉了这一次改' } }));
  }
  if (id === 'files' && /^files\/[^/]+\/write$/.test(rest.join('/'))) {
    net.writes.push(Date.now()); // 写请求到测试台的时间
    if (net.holdWrite && await new Promise((go) => net.heldWrites.push(go))) {
      return res.writeHead(503, { 'content-type': 'application/json', 'access-control-allow-origin': '*' }).end(JSON.stringify({ error: { code: 'unavailable', message: '测试台丢掉了这一笔写' } }));
    }
  }
  if (id === 'boards' && rest.join('/') === 'files' && net.refuseList) {
    return res.writeHead(503, { 'content-type': 'application/json', 'access-control-allow-origin': '*' }).end(JSON.stringify({ error: { code: 'unavailable', message: '测试台无法读取目录' } }));
  }
  if (id === 'boards' && rest.join('/') === 'keep' && net.refuseKeep) {
    return res.writeHead(503, { 'content-type': 'application/json', 'access-control-allow-origin': '*' }).end(JSON.stringify({ error: { code: 'unavailable', message: '测试台拒绝了清除' } }));
  }
  if (id === 'files' && rest.join('/') === 'open' && net.holdOpen) await new Promise((go) => net.held.push(go));
  // 断开时焦点的几条路由也不通：报不上、收不掉（harness-focus.mjs）。
  if ((events || /^files\/[^/]+\/focus/.test(rest.join('/'))) && net.blocked) {
    return res.writeHead(503, { 'content-type': 'application/json', 'access-control-allow-origin': '*' }).end(JSON.stringify({ error: { code: 'unavailable', message: '测试台断开了事件流' } }));
  }
  if (events) {
    net.streams.add(res);
    res.on('close', () => net.streams.delete(res));
  }
  const search = events && net.otherEpoch ? url.search.replace(/epoch=[^&]*/, 'epoch=harness-other-epoch') : url.search;
  if (events && net.otherEpoch === 'once') net.otherEpoch = false;
  const aborted = new AbortController();
  res.on('close', () => aborted.abort());
  if (id === 'files' && /^files\/[^/]+\/history\/restore$/.test(rest.join('/')) && net.restoreStub) {
    return res.writeHead(200, { 'content-type': 'application/json', 'access-control-allow-origin': '*' }).end(JSON.stringify(net.restoreStub));
  }
  if (id === 'files' && req.method === 'GET' && /^files\/[^/]+\/queue$/.test(rest.join('/')) && net.holdQueue) await new Promise((go) => net.heldQueue.push(go));
  if (id === 'files' && req.method === 'GET' && /^files\/[^/]+\/comments$/.test(rest.join('/'))) while (net.slowComments) await sleep(50);
  if (id === 'files' && req.method === 'GET' && /^files\/[^/]+\/history\/\d+$/.test(rest.join('/')) && net.versionFail) {
    return res.writeHead(503, { 'content-type': 'application/json', 'access-control-allow-origin': '*' }).end(JSON.stringify({ error: { code: 'unavailable', message: '测试台读不了这一版' } }));
  }
  const itemsRoute = id === 'files' && /^files\/[^/]+\/items$/.test(rest.join('/'));
  if (itemsRoute && net.itemsFail) {
    return res.writeHead(500, { 'content-type': 'application/json', 'access-control-allow-origin': '*' }).end(JSON.stringify({ error: { code: 'log_failed', message: '版本记录读不了（测试台）' } }));
  }
  const body = req.method === 'GET' || req.method === 'HEAD' ? null : await readBody(req);
  const commit = id === 'files' && /^files\/[^/]+\/commit$/.test(rest.join('/'));
  const sent = (commit || (id === 'files' && /^files\/[^/]+\/write$/.test(rest.join('/')))) && { to: rest.at(-1), at: Date.now(), answered: null, status: null, body: body.toString('utf8').slice(0, 400) };
  if (sent) net.sent.splice(0, Math.max(0, net.sent.push(sent) - 12));
  if (commit) await net.beforeCommit?.();
  if (id === 'files' && /^files\/[^/]+\/proposals\/[^/]+\/trouble$/.test(rest.join('/'))) net.troubles.push(JSON.parse(body.toString('utf8')));
  const request = new Request(`http://service/${rest.join('/')}${search}`, { method: req.method, headers: req.headers, body });
  let response = await handler(request, { caller: { local: true }, signal: aborted.signal });
  if (sent) Object.assign(sent, { answered: Date.now(), status: response.status });
  // 存下了，回答丢了。不掐连接：Chrome 会自己重发。
  if (id === 'files' && /^files\/[^/]+\/comments\/(create|reply)$/.test(rest.join('/')) && net.loseComment) {
    net.loseComment = false;
    return res.writeHead(503, { 'content-type': 'application/json', 'access-control-allow-origin': '*' }).end(JSON.stringify({ error: { code: 'unavailable', message: '测试台丢掉了这一次回答' } }));
  }
  if (id === 'files' && /^files\/[^/]+\/history\/restore$/.test(rest.join('/'))) {
    const copy = response.clone();
    net.restoreLog.push({ status: copy.status, body: await copy.json().catch(() => null) });
  }
  // 这一次重来不说上次停在哪：画面从打开时的样子开始。
  if (net.noPlaces && id === 'boards' && rest.join('/') === 'enter' && response.status === 200) {
    const answer = await response.json();
    response = new Response(JSON.stringify({ ...answer, files: answer.files.map(({ spot, ...one }) => one) }), { status: 200, headers: response.headers });
  }
  if (itemsRoute && net.itemsBefore && response.status === 200) {
    const answer = await response.json();
    for (const [thread, rounds] of Object.entries(net.itemsBefore)) {
      for (const { round, before, force } of rounds) {
        const found = answer.items.find((one) => one.thread === thread && one.round === round);
        if (found) found.before = force ? before : (found.before ?? before); // 模块自己给了就不动；force 的桩说什么就是什么
        else answer.items.push({ item: `${thread}#${round}`, thread, round, state: 'done', before });
      }
    }
    response = new Response(JSON.stringify(answer), { status: 200, headers: response.headers });
  }
  if (commit) {
    net.commits.push({ body: JSON.parse(body.toString('utf8')), status: response.status, answer: await response.clone().json() });
    if (net.loseCommit) {
      net.loseCommit = false;
      return res.destroy();
    }
  }
  res.writeHead(response.status, { ...Object.fromEntries(response.headers), 'access-control-allow-origin': '*' });
  if (!response.body) return res.end();
  // Mac 跑法的事件流压末尾，规则见 harness-host.mjs 的 relay。
  await relay(response.body, res, {
    holdOver: events ? HOLD_OVER : null,
    flushIgnored: () => net.flushIgnored,
    onHeld: () => { net.heldTails += 1; },
    onSwallowed: () => { net.swallowed += 1; },
    onReleased: (one) => net.releasedTails.push(one),
  });
}

async function serveFile(res, origin, path) {
  const file = normalize(path);
  if (file.startsWith('..') || file.split(sep).includes('.cache') || file.split(sep).includes('node_modules')) return res.writeHead(403).end();
  let body;
  try {
    body = await readFile(join(PLUGIN, file));
  } catch {
    return res.writeHead(404, { 'access-control-allow-origin': '*' }).end();
  }
  if (file === ENTRY && net.holdEntry) {
    net.heldEntries += 1;
    return res.writeHead(204, { 'access-control-allow-origin': '*' }).end();
  }
  if (file === ENTRY) body = entryHtml(body, { origin, session: SESSION, platform: IOS ? 'ios' : 'mac', limits: LIMITS, args: hostArgs.get(SESSION) ?? null, state: kept, embeds: net.frames === 'yes' ? embeds.origin : null, frames: net.frames });
  res.writeHead(200, { 'content-type': TYPES[extname(file)] ?? 'application/octet-stream', 'access-control-allow-origin': '*', 'cache-control': 'no-store' });
  res.end(body);
}

const server = createServer(async (req, res) => {
  const origin = `http://${HOST}:${server.address().port}`;
  const url = new URL(req.url, origin);
  requests.push(url.pathname);
  try {
    if (url.pathname === '/') return res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }).end(hostPage(origin));
    if (url.pathname === '/events') {
      res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-store' });
      res.write(': open\n\n');
      const handlers = {};
      embeds.forget();
      view = {
        id: 'harness-view', view: 'board', context: { session: SESSION, args: null }, caller: { local: true }, handlers,
        postMessage: (message) => {
          posted.push(message);
          res.write(`data: ${JSON.stringify(message)}\n\n`);
        },
        onMessage: (fn) => { handlers.message = fn; }, onContext: (fn) => { handlers.context = fn; }, onClose: (fn) => { handlers.close = fn; },
      };
      providers.get('board').open(view);
      req.on('close', () => handlers.close?.());
      return;
    }
    if (url.pathname === '/bridge') {
      const { method, params } = JSON.parse(await readBody(req));
      bridgeCalls[method] = (bridgeCalls[method] ?? 0) + 1;
      if (method === 'copy') bridgeCopies.push(params?.text ?? null);
      const context = method === 'open' ? inPlace(hostSession, params?.target) : null;
      if (context) { hostArgs.set(hostSession, context.args); hostOpenings.set(hostSession, context.opening); }
      else if (method === 'open') bridgeOpens.push(params?.url ?? null);
      if (method === 'state') kept = params.value;
      if (method === 'post') {
        viewPosts.push(params.message);
        await view?.handlers.message?.(params.message);
      }
      if (method === 'embed') return res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ value: embeds.embed(params?.url) }));
      return res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ value: method === 'post' ? {} : null, ...(context ? { context } : {}) }));
    }
    if (url.pathname === '/log') {
      const entry = JSON.parse(await readBody(req));
      if (entry.kind === 'oa-shell') oaShellMessages.push(entry.data);
      return res.writeHead(204).end();
    }
    if (url.pathname.startsWith('/service/')) return await serveService(req, res, url);
    if (url.pathname.startsWith('/view/')) return await serveFile(res, origin, decodeURIComponent(url.pathname.slice('/view/'.length)));
    res.writeHead(404, { 'access-control-allow-origin': '*' }).end();
  } catch (error) {
    console.error('测试台服务出错：', error);
    if (!res.headersSent) res.writeHead(500).end();
  }
});
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
const ORIGIN = `http://${HOST}:${server.address().port}`;
const embeds = await startEmbeds({
  host: HOST,
  before: (path) => net.beforeEmbed(path),
  read(path) {
    const [id, ...rest] = path.split('/');
    return services.get(id)(new Request(`http://service/${rest.join('/')}`), { caller: { local: true }, signal: new AbortController().signal });
  },
});

// ---- Chrome 与 CDP ----

let chrome = null;
let link = null; // 调试口（cdp.mjs 的 connect）
let chromeExited = Promise.resolve();
let finished = false;
/** Chrome 在 `ms` 内结束了吗。 */
const chromeEnded = (ms) => Promise.race([chromeExited.then(() => true), sleep(ms).then(() => false)]);

async function cleanup() {
  if (finished) return;
  finished = true;
  link?.leave();
  // 服务先关，不看 Chrome 退没退。
  server.closeAllConnections();
  server.close();
  embeds.close();
  // 等 Chrome 至多 5 秒，不退就 SIGKILL，再等 1 秒，之后不管结果往下走。
  if (chrome) {
    chrome.kill();
    if (!(await chromeEnded(5000))) {
      chrome.kill('SIGKILL');
      await chromeEnded(1000);
    }
  }
  // Chrome 主进程退了，它的子进程可能还在往配置目录里写一会儿，删的时候会碰上 ENOTEMPTY：按 Node 自带的重试再删。
  if (!KEEP) await rm(PROFILE, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  // 缓冲层先写回、停掉目录监听和心跳（进程才能退出），再删工作目录。
  await buffer.close().catch((error) => console.error('缓冲层关闭时出错：', error.message));
  if (!KEEP) await rm(WORKSPACE, { recursive: true, force: true });
}
const results = [];
/** 正在跑的那一项（{ id, started }）。 */
let doing = null;
const watchdog = setTimeout(async () => {
  console.error(`测试台超过 ${TOTAL_TIMEOUT_MS / 1000} 秒，停止`);
  // 停在哪一项、前面的有没有不通过、哪几项最慢：超时没有别的现场可看。
  const failed = results.filter((one) => one.status === 'fail');
  const slowest = results.filter((one) => one.ms).sort((x, y) => y.ms - x.ms).slice(0, 8);
  console.error(`跑完 ${results.length} 项，${doing ? `停在 ${doing.id}（已经 ${Date.now() - doing.started} 毫秒）` : '停在两项之间'}；最慢的：${slowest.map((one) => `${one.id} ${one.ms}`).join('、')}`);
  for (const one of failed) console.error(`× ${one.id}：${one.detail}`);
  await cleanup();
  process.exit(1);
}, TOTAL_TIMEOUT_MS);

// ---- 编辑器改造的检查（vendor/open-artifacts/CHANGES.md）：单独成函数，`h` 是主流程交来的测试台工具（harness()） ----

// 视图里 (x, y) 处最上面的节点：逐层进 shadow root（编辑器的菜单、批注卡片在 shadow root 里）。
const HIT = `((x, y) => { let hit = document.elementFromPoint(x, y); while (hit?.shadowRoot) { const inner = hit.shadowRoot.elementFromPoint(x, y); if (!inner || inner === hit) break; hit = inner; } return hit; })`;

/**
 * 用真实的鼠标点 `selector`（可在 shadow root 里）的第 `index` 个、文字含 `text` 的节点（`text` 是正则时文字要匹配它）；
 * 点之前确认那里没被别的东西盖住。
 */
async function clickDeep(h, selector, text = '', index = 0) {
  const test = text instanceof RegExp ? `new RegExp(${JSON.stringify(text.source)}).test(node.textContent.trim())` : `node.textContent.includes(${JSON.stringify(text)})`;
  const target = `${h.DEEP}(${JSON.stringify(selector)}).filter((node) => ${test})[${index}]`;
  await h.until(`有 ${selector}「${text}」`, () => h.evaluate(h.view(), `Boolean(${target})`));
  await h.evaluate(h.view(), `${target}.scrollIntoView({ block: 'nearest' })`);
  const at = await h.until(`${selector}「${text}」停稳`, async () => {
    const [x, y, width, height] = await h.settledRect(target);
    return width > 0 && { x: x + width / 2, y: y + height / 2 };
  });
  const covered = await h.evaluate(h.view(), `(() => { const hit = ${HIT}(${at.x}, ${at.y}); const node = ${target}; return node.contains(hit) || hit?.contains(node) ? null : (hit?.outerHTML ?? '没有节点').slice(0, 200); })()`);
  if (covered) throw new Error(`${selector}「${text}」被盖住了，点不到：最上面是 ${covered}`);
  await h.mouseClick(at);
  return at;
}

/** 白板上中心露在外面、没被别的东西盖住的元素：从 `ids` 里挑第一个。 */
const visibleElement = (h, ids) => h.evaluate(h.view(), `${JSON.stringify(ids)}.find((id) => {
  const node = document.querySelector('#root [data-wb-id="' + id + '"]');
  if (!node) return false;
  const { x, y, width, height } = node.getBoundingClientRect();
  const cx = x + width / 2, cy = y + height / 2;
  return cx > 0 && cy > 80 && cx < innerWidth && cy + 60 < innerHeight && document.elementFromPoint(cx, cy)?.closest('[data-wb-id]')?.getAttribute('data-wb-id') === id;
}) ?? null`);

const editorSync = (h) => h.evaluate(h.view(), 'window.__openArtifactsSync ?? null');

/**
 * 编辑器改造的端到端检查：
 * - editor-save-status：编辑器里没有和外壳重复的保存状态（在编辑器确实处于搁置、出错的状态下看，不是空闲时看）；
 * - parked-undo：模块拒收一次写，外壳栏提示「插件没收下」；撤销后编辑器的搁置列表变空，提示消失；
 * - history-restore-picked：名字那一层里点一个旧版本，在画布上点中一个元素，点贴着它的「恢复这一样」，版本列表多一条带 restoredFrom 的恢复；
 * - copy-bridge：编辑器的「复制链接」经桥的 window.coda.copy 复制（不走复制命令）；
 * - copy-fallback（只在 --webkit-limits）：桥的 copy 失败、又没有 navigator.clipboard 时，「复制链接」经复制命令写进剪贴板，⌘C 照常；
 * - paste-path：粘贴工作目录里图片的路径，模块读出图片、编辑器插入成图片元素；paste-image（记录）：粘贴一张大图，记下压成多大。
 */
async function editorChecks(h) {
  const ui = toolHands(h);
  await ui.back().catch(() => {});
  await h.key('Escape', 'Escape', 27);

  let duplicate = null;
  await h.step('parked-undo', '模块拒收的改动：外壳栏提示「插件没收下」，撤销后提示消失', async () => {
    const id = await visibleElement(h, ['e3', 'e1', 'e5', 'e4', 'e8']);
    if (!id) throw new Error('找不到中心露在外面的元素');
    const before = await h.moduleDoc(`elements/${id}`);
    h.net.refuseWrite = true;
    await h.mouseDrag(await h.center(`#root [data-wb-id="${id}"]`), 0, 30, 4);
    const shown = await h.until('外壳栏提示「插件没收下」', async () => (await h.statusText()).includes('插件没收下') && h.statusText(), 8000)
      .catch(async (error) => { throw new Error(`${error.message}；栏上「${await h.statusText()}」；编辑器报的 ${JSON.stringify(await editorSync(h))}`); });
    const parked = await editorSync(h);
    if (parked?.parked?.[0]?.path !== `elements/${id}`) throw new Error(`编辑器报的搁置不对：${JSON.stringify(parked)}`);
    // 编辑器正处于搁置、出错的状态：这时看它自己有没有画保存状态（OA 原来在右上角的 pill 里画一个图标）。
    duplicate = await h.evaluate(h.view(), `(() => {
      const said = [...document.querySelectorAll('.ca-chrome .cc-problem')].filter((node) => node.getClientRects().length).map((node) => node.textContent);
      return { said, sync: window.__openArtifactsSync?.status };
    })()`);
    await h.key('z', 'KeyZ', 90, process.platform === 'darwin' ? 4 : 2, ['undo']);
    const after = await h.until('撤销后提示消失', async () => !(await h.statusText()).includes('没收下') && h.statusText(), 5000)
      .catch(async (error) => { throw new Error(`${error.message}；栏上「${await h.statusText()}」；编辑器报的 ${JSON.stringify(await editorSync(h))}`); });
    const sync = await editorSync(h);
    if (sync.parked.length) throw new Error(`撤销后编辑器还报搁置：${JSON.stringify(sync)}`);
    const now = await h.moduleDoc(`elements/${id}`);
    if (now.y !== before.y) throw new Error(`模块里 ${id} 的位置变了：${before.y} → ${now.y}`);
    return `拖动 ${id}，测试台拒收那次写：栏上「${shown}」，编辑器报搁置 ${JSON.stringify(parked.parked)}；按 ⌘Z 撤销：栏上「${after}」，编辑器的搁置列表空了，模块里 ${id} 没动`;
  });
  h.results.push(duplicate && duplicate.sync === 'error' && duplicate.said.length === 1
    ? { id: 'editor-save-status', label: '保存出错只在左上说一次', status: 'pass', detail: `编辑器处于 ${duplicate.sync}（有搁置）时，左上写着「${duplicate.said[0]}」，编辑器里没有另一处保存状态` }
    : { id: 'editor-save-status', label: '保存出错只在左上说一次', status: 'fail', detail: `应只在左上说一次：${JSON.stringify(duplicate)}` });

  // 人的撤销键只撤人自己的操作：一步涉及多个元素时也一样。点选一个形状、按住 ⇧ 加选另外几个，在选区栏里把填充颜色改成紫色，一步改了好几个元素；
  // 助手之后改了其中一个元素的文字；撤销后这几个元素的颜色都回到改之前、助手的文字还在，重做后颜色又都是紫色、助手的文字还在。
  // （只挪动位置、大小的多元素步骤本来就按字段合并，证明不了；这里要改位置、大小之外的字段。）
  await h.step('undo-multi-element', '多个元素一起改了颜色之后助手改了其中一个的文字：撤销、重做只动颜色，助手的文字保留', async () => {
    const mod = process.platform === 'darwin' ? 4 : 2;
    // 每个元素除文字之外的字段（人的那一步改的就是这些）。
    const withoutText = (docs) => new Map(docs.map(({ path, data }) => [path, JSON.stringify(Object.fromEntries(Object.entries(data).filter(([key]) => key !== 'text')))]));
    // 回到干净的起点，不依赖前面的检查留下什么：键盘焦点放回画布（真鼠标点画布会这样，测试台发的鼠标事件不挪焦点；
    // 焦点留在外壳的「发给」下拉之类能打字的控件上时，⌘Z 是那个控件的，白板收不到，下面等颜色回退就会超时），
    // 键盘事件发给视图自己的会话（发给宿主页的话，落在哪个控件上取决于浏览器记着的焦点）。
    const focusBoard = () => h.evaluate(h.view(), `(() => {
      document.activeElement?.blur?.();
      document.querySelector('.wb-surface')?.focus();
      return document.activeElement?.className ?? null;
    })()`);
    const viewKey = async (key, code, keyCode, modifiers, commands) => {
      const focused = await focusBoard();
      await h.cdp.send('Input.dispatchKeyEvent', { type: 'rawKeyDown', key, code, windowsVirtualKeyCode: keyCode, modifiers, commands }, h.viewInput());
      await h.cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', key, code, windowsVirtualKeyCode: keyCode, modifiers }, h.viewInput());
      return focused;
    };
    await h.key('Escape', 'Escape', 27);
    // 前面的批注检查留着一张批注卡片（窄屏下盖住白板）：关掉它，后面的检查不再用到它。
    if (await h.deepHas('[data-comment-card]')) {
      await clickDeep(h, '[data-comment-card] [data-cds-part="close"]');
      await h.until('批注卡片关了', async () => !(await h.deepHas('[data-comment-card]')));
    }
    // 中心在窗口里的形状（编辑器自己判断点中哪个元素，不看 DOM 的最上层；窄屏下白板缩得很小，但都在窗口里）。
    const shapes = (await h.evaluate(h.view(), `['e3', 'e4', 'e5', 'e8'].filter((id) => {
      const node = document.querySelector('#root [data-wb-id="' + id + '"]');
      if (!node) return false;
      const { x, y, width, height } = node.getBoundingClientRect();
      return width > 8 && height > 8 && x + width / 2 > 0 && x + width / 2 < innerWidth && y + height / 2 > 100 && y + height / 2 < innerHeight - 140;
    })`));
    if (shapes.length < 2) throw new Error(`窗口里的形状不够两个：${shapes.join('、') || '没有'}`);
    const press = async ({ x, y }, modifiers) => {
      await h.cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y }, h.viewInput());
      for (const type of ['mousePressed', 'mouseReleased']) await h.cdp.send('Input.dispatchMouseEvent', { type, x, y, button: 'left', buttons: type === 'mouseReleased' ? 0 : 1, clickCount: 1, modifiers }, h.viewInput());
    };
    for (const [index, id] of shapes.entries()) await press(await h.center(`#root [data-wb-id="${id}"]`), index === 0 ? 0 : 8);
    // 按着 ⇧ 时选中条让开（淡下去、点不到）：松开它，条才回来。
    await h.cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Shift', code: 'ShiftLeft', windowsVirtualKeyCode: 16, modifiers: 0 }, h.viewInput());
    const start = await h.moduleElements();
    const startFields = withoutText(start);
    await ui.open('color', '.cc-pop').catch(async (error) => {
      await h.shot('undo-multi-fail.png');
      throw new Error(`${error.message}；选中条 ${await ui.popIds()}；点选了 ${shapes.join('、')}；窗口 ${await h.evaluate(h.view(), 'innerWidth + "x" + innerHeight')}`);
    });
    await ui.click(`${ui.layer('color')} [data-id="fill"] [aria-label="紫色"]`);
    const moved = await h.until('模块里多个元素改了颜色', async () => {
      const now = withoutText(await h.moduleElements());
      const changed = [...startFields].filter(([path, fields]) => now.get(path) !== fields).map(([path]) => path);
      return changed.length >= 2 && changed;
    }, 8000).catch(async (error) => {
      await h.shot('undo-multi-fail.png');
      const now = withoutText(await h.moduleElements());
      throw new Error(`${error.message}；点选了 ${shapes.join('、')}；改了的 ${[...startFields].filter(([path, fields]) => now.get(path) !== fields).map(([path]) => path).join('、') || '没有'}；选中条 ${await ui.popIds()}；编辑器报的 ${JSON.stringify(await editorSync(h))}`);
    });
    const doneDocs = await h.moduleElements();
    const doneFields = withoutText(doneDocs);
    // 这一步改了哪些字段（并集）：要含位置、大小之外的字段，才是旧实现整个值覆盖的那种多元素步骤。
    const changedFields = [...new Set(moved.flatMap((path) => {
      const was = start.find((doc) => doc.path === path).data;
      const now = doneDocs.find((doc) => doc.path === path).data;
      return [...new Set([...Object.keys(was), ...Object.keys(now)])].filter((key) => JSON.stringify(was[key]) !== JSON.stringify(now[key]));
    }))];
    const target = moved.includes('elements/e8') ? 'e8' : moved.find((path) => typeof doneDocs.find((doc) => doc.path === path).data.text === 'string')?.slice('elements/'.length);
    if (!target) throw new Error(`被改的元素里没有带文字的：${moved.join('、')}`);
    const wording = `助手后来改的（${target}）`;
    await h.agentWrite(`elements/${target}`, { text: wording });
    await h.until(`编辑器里 ${target} 是助手改的文字`, async () => (await h.evaluate(h.view(), `document.querySelector('#root [data-wb-id="${target}"]')?.textContent ?? ''`)).includes(wording), 8000);
    // 等不到时记下当时的界面：焦点、键盘事件落在哪、有没有预览、卡片、总览、批注模式、选区、模块里最近的版本。
    const stateNow = async () => JSON.stringify(await h.evaluate(h.view(), `(() => {
      const deep = (root) => (root.activeElement?.shadowRoot ? deep(root.activeElement.shadowRoot) : root.activeElement);
      const active = deep(document);
      return { focus: active ? active.tagName + '.' + String(active.className).slice(0, 40) : null, typing: !!active?.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(active?.tagName),
        keys: window.__undoKeys, chrome: window.__codaArtifacts.chrome.state.get(), cards: ${h.DEEP}('[data-comment-card]').length,
        overview: ${h.DEEP}('[data-comments-panel]').length, selection: ${h.DEEP}('.wb-sel-frame').length, hasFocus: document.hasFocus() };
    })()`));
    const fieldsAre = (want) => h.until(want === 'start' ? '被改的元素都回到改之前' : '被改的元素又都是改之后的样子', async () => {
      const now = withoutText(await h.moduleElements());
      const expected = want === 'start' ? startFields : doneFields;
      return moved.every((path) => now.get(path) === expected.get(path)) && now;
    }, 8000).catch(async (error) => { throw new Error(`${error.message}；当时的界面 ${await stateNow()}；模块里最近的版本 ${JSON.stringify((await h.tool('versions', { file: 'sample.board.json' })).versions.slice(0, 4).map((one) => `${one.version}:${one.actor}`))}`); });
    const textOfTarget = async () => JSON.stringify((await h.moduleDoc(`elements/${target}`)).text);
    await h.evaluate(h.view(), `window.__undoKeys = []; window.addEventListener('keydown', (event) => __undoKeys.push(event.key + ':' + event.metaKey + ':' + (event.target.className || event.target.tagName) + ':' + event.defaultPrevented), true)`);
    await viewKey('z', 'KeyZ', 90, mod, ['undo']);
    await fieldsAre('start');
    const afterUndo = await textOfTarget();
    if (afterUndo !== JSON.stringify(wording)) throw new Error(`撤销后 ${target} 的文字不是助手改的：${afterUndo}`);
    await viewKey('z', 'KeyZ', 90, mod + 8, ['redo']);
    await fieldsAre('done');
    const afterRedo = await textOfTarget();
    if (afterRedo !== JSON.stringify(wording)) throw new Error(`重做后 ${target} 的文字不是助手改的：${afterRedo}`);
    // 收尾：撤销回去，后面的检查照常。
    await viewKey('z', 'KeyZ', 90, mod, ['undo']);
    await fieldsAre('start');
    await h.key('Escape', 'Escape', 27);
    return `点选加 ⇧ 加选 ${shapes.join('、')}，把填充颜色改成紫色：${moved.length} 个元素一起改（${moved.map((path) => path.slice(9)).join('、')}；这一步改了的字段：${changedFields.join('、')}）；助手把 ${target} 的文字改成「${wording}」；⌘Z：${moved.length} 个元素都回到原样、${target} 的文字仍是助手改的；⇧⌘Z：又都改回紫色、文字仍是助手改的`;
  });

  // iPhone 宽度：看旧版本时画布还露着一大块，露着的那块点得到。
  if (IOS) {
    await h.step('history-panel-narrow', 'iPhone 宽度下看旧版本：底边那一条不把画布盖没', async () => {
      const from = h.personVersion();
      if (!from) throw new Error('前面没列出版本');
      await ui.look(from);
      const seen = await h.until('那一条停在底边', () => h.evaluate(h.view(), `(() => {
        const bar = document.querySelector('.ca-chrome .cc-bar[data-mode="review"]')?.getBoundingClientRect(), top = document.querySelector('.ca-chrome .cc-tl').getBoundingClientRect().bottom;
        return bar && { left: bar.left, right: bar.right, top, bottom: bar.top, viewport: innerHeight, width: innerWidth, canvas: Boolean(${HIT}(innerWidth / 2, (top + bar.top) / 2)?.closest('.wb-surface')) };
      })()`), 15_000);
      const shown = (seen.bottom - seen.top) / seen.viewport;
      await h.shot('history-narrow.png');
      if (shown < 0.7 || !seen.canvas || seen.left < 0 || seen.right > seen.width) throw new Error(`露着的画布占视口 ${Math.round(shown * 100)}%（至少 70%）；${JSON.stringify(seen)}；截图 history-narrow.png`);
      await ui.back();
      return `视口高 ${seen.viewport}：左上名字到 ${Math.round(seen.top)}，底边那一条从 ${Math.round(seen.bottom)} 起，中间露着的画布占 ${Math.round(shown * 100)}%；截图 history-narrow.png`;
    });
  }

  await h.step('history-restore-picked', '看旧版本时恢复点中的一样：版本列表多出一条带 restoredFrom 的恢复', async () => {
    const from = h.personVersion();
    if (!from) throw new Error('前面没列出版本');
    await ui.look(from);
    // 中心露在外面的元素（iPhone 宽度下面板占着下面）。
    const id = await h.until('那一版上有露在外面的元素', () => visibleElement(h, ['e3', 'e1', 'e5', 'e4', 'e8', 'e2']));
    // 在版本 from 之后改动它（agent 挪一下），再从预览里恢复它。
    const old = await h.moduleDoc(`elements/${id}`);
    await h.agentWrite(`elements/${id}`, { x: old.x + 37 });
    await h.until(`模块里 ${id} 挪了`, async () => (await h.moduleDoc(`elements/${id}`)).x === old.x + 37);
    // 列表在停止改动后才刷新。等它把这次改动列为最新的，否则恢复会带上旧版本号，被并发保护拒绝。
    const { version: head } = (await h.tool('versions', { file: 'sample.board.json' })).versions[0];
    await h.until(`列表列到版本 ${head}`, async () => (await ui.versions())[0]?.n === head);
    const restoredRows = async () => (await ui.versions()).filter(({ text }) => text.includes('回到')).length;
    const rowsBefore = await restoredRows();
    await h.mouseClick(await h.center(`#root [data-wb-id="${id}"]`));
    await h.until('贴着点中的只有「恢复这一样」', async () => (await ui.popIds()) === 'restore-part');
    await ui.pop('restore-part');
    const { versions } = await h.until('模块的版本多了一条恢复', async () => {
      const listed = await h.tool('versions', { file: 'sample.board.json' });
      return listed.versions[0].restoredFrom === from && listed;
    });
    const [latest] = versions;
    if (latest.actor !== 'person' || latest.elements.ids.join() !== id) throw new Error(`那条恢复不对：${JSON.stringify(latest)}`);
    const now = await h.moduleDoc(`elements/${id}`);
    if (now.x !== old.x) throw new Error(`${id} 没回到版本 ${from} 的位置：${old.x} → ${now.x}`);
    const rowsAfter = await h.until('列表多列出一条这次的恢复', async () => (await restoredRows()) > rowsBefore && restoredRows())
      .catch(async (error) => { throw new Error(`${error.message}；之前 ${rowsBefore} 条，现在 ${await restoredRows()} 条`); });
    await ui.back();
    return `看版本 ${from}，agent 把 ${id} 挪开后，在画布上点中 ${id}，点「恢复这一样」：模块最新一条是版本 ${latest.version}（person ${latest.session}，改了 ${latest.elements.ids.join('、')}，restoredFrom ${latest.restoredFrom}），${id} 回到 x=${now.x}；列表里「回到……那一版」从 ${rowsBefore} 条变成 ${rowsAfter} 条`;
  });

  // 右键：先点一下选中元素，再在同一处按右键，点那一层里的 `id`。
  const contextMenu = async (at, id) => {
    await h.mouseClick(at);
    await h.cdp.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: at.x, y: at.y, button: 'right', buttons: 2, clickCount: 1 }, h.viewInput());
    await h.cdp.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: at.x, y: at.y, button: 'right', buttons: 0, clickCount: 1 }, h.viewInput());
    await ui.menu(id);
  };
  // 视图里记下每次 copy 事件写进剪贴板的内容（经复制命令或 ⌘C 时才有）。
  const recordCopies = () => h.evaluate(h.view(), `(() => {
    window.__harnessCopied = [];
    if (!window.__harnessCopyRecorder) {
      window.__harnessCopyRecorder = true;
      window.addEventListener('copy', (event) => __harnessCopied.push({ text: event.clipboardData?.getData('text/plain') ?? '', html: event.clipboardData?.getData('text/html') ?? '' }));
    }
    return typeof navigator.clipboard;
  })()`);

  let bridgedId = null;
  await h.step('copy-bridge', '复制走桥：「复制链接」经 window.coda.copy 放进剪贴板', async () => {
    await recordCopies();
    const id = bridgedId = await visibleElement(h, ['e1', 'e5', 'e4', 'e3', 'e8']);
    if (!id) throw new Error('找不到中心露在外面的元素');
    const before = h.bridgeCopies.length;
    await contextMenu(await h.center(`#root [data-wb-id="${id}"]`), 'copy-link');
    const text = await h.until('桥收到 copy', async () => h.bridgeCopies.length > before && h.bridgeCopies.at(-1));
    if (!text.includes(id)) throw new Error(`经桥复制的文字里没有 ${id}：${text}`);
    const events = await h.evaluate(h.view(), '__harnessCopied.length');
    if (events) throw new Error(`有桥时还走了复制命令（copy 事件 ${events} 次）`);
    await h.key('Escape', 'Escape', 27);
    return `选中 ${id}，右键菜单「复制链接」：桥收到 copy「${text}」，没有走复制命令`;
  });

  if (LIMITS) {
    await h.step('copy-fallback', '--webkit-limits 下桥的 copy 失败时复制照样能用：经复制命令写进剪贴板', async () => {
      const clipboard = await recordCopies();
      if (clipboard !== 'undefined') throw new Error(`视图里有 navigator.clipboard（${clipboard}），不是非安全上下文`);
      await h.evaluate(h.view(), 'window.__harnessBridgeCopyFails = true');
      try {
        // 换一个元素：再点一下刚选中的文字元素会进入打字，右键就不是白板的菜单了。
        const id = await visibleElement(h, ['e5', 'e4', 'e3', 'e8', 'e1'].filter((one) => one !== bridgedId));
        if (!id) throw new Error('找不到中心露在外面的元素');
        await contextMenu(await h.center(`#root [data-wb-id="${id}"]`), 'copy-link');
        const link = await h.until('「复制链接」经复制命令写进了剪贴板', async () => (await h.evaluate(h.view(), '__harnessCopied'))[0]);
        if (!link.text.includes(id)) throw new Error(`复制的链接里没有 ${id}：${JSON.stringify(link)}`);
        // 白板的复制：⌘A 选中全部元素，按 ⌘C（浏览器的 copy 事件，不经剪贴板接口，也不经桥）。不再点元素：点已选中的文字元素会进入打字。
        await h.key('Escape', 'Escape', 27);
        await h.key('a', 'KeyA', 65, process.platform === 'darwin' ? 4 : 2);
        await h.key('c', 'KeyC', 67, process.platform === 'darwin' ? 4 : 2, ['copy']);
        const board = await h.until('⌘C 写进了剪贴板', async () => (await h.evaluate(h.view(), '__harnessCopied'))[1]);
        if (!board.html) throw new Error(`⌘C 没写 HTML：${JSON.stringify(board).slice(0, 200)}`);
        // 右键菜单的「复制」（菜单写不了剪贴板，经复制命令）：再换一个没选中过的元素。
        await h.key('Escape', 'Escape', 27);
        const other = await visibleElement(h, ['e8', 'e3', 'e5', 'e1', 'e4'].filter((one) => one !== bridgedId && one !== id));
        if (!other) throw new Error('找不到第三个中心露在外面的元素');
        await contextMenu(await h.center(`#root [data-wb-id="${other}"]`), 'copy');
        const menuCopy = await h.until('右键菜单的「复制」写进了剪贴板', async () => (await h.evaluate(h.view(), '__harnessCopied'))[2]);
        if (!menuCopy.html || !menuCopy.html.includes('data-')) throw new Error(`菜单的「复制」没写带元素的 HTML：${JSON.stringify(menuCopy).slice(0, 200)}`);
        const toast = await h.deepText('[aria-label="通知"]');
        if (/无法复制|复制失败|Could not copy|couldn’t copy|cannot copy/i.test(toast)) throw new Error(`编辑器说复制失败：${toast}`);
        await h.key('Escape', 'Escape', 27);
        return `navigator.clipboard 为 undefined，桥的 copy 失败：「复制链接」经复制命令写进 text/plain「${link.text}」；⌘A、⌘C 写进 text/plain ${board.text.length} 字、text/html ${board.html.length} 字；选中 ${other} 后右键菜单「复制」写进 text/html ${menuCopy.html.length} 字`;
      } finally {
        await h.evaluate(h.view(), 'window.__harnessBridgeCopyFails = false');
      }
    });
  }

  await h.step('paste-path', '粘贴工作目录里图片的路径（Finder 复制图片时剪贴板里只有路径）：插入成图片元素', async () => {
    const file = join(h.WORKSPACE, 'harness-paste.png');
    await writeFile(file, PASTE_PNG);
    const before = new Set((await h.moduleElements()).map((doc) => doc.path));
    await h.key('Escape', 'Escape', 27);
    await pasteInView(h, { text: file });
    const added = await h.until('模块里多了一个图片元素', async () => (await h.moduleElements()).find((doc) => !before.has(doc.path) && doc.data.type === 'image'), 8000)
      .catch(async (error) => { throw new Error(`${error.message}；新增的：${(await h.moduleElements()).filter((doc) => !before.has(doc.path)).map((doc) => JSON.stringify(doc.data).slice(0, 120)).join('；') || '没有'}；提示：${await h.deepText('[aria-label="通知"]')}；视图的错误 ${JSON.stringify(await h.evaluate(h.view(), '__codaArtifacts.errors.slice(-3)'))}`); });
    const src = String(added.data.src ?? '');
    if (!src.startsWith('data:image/')) throw new Error(`图片不是内联的：${src.slice(0, 80)}`);
    // 工作目录之外的路径：不读，照旧当文字贴进来。
    const outside = join(tmpdir(), 'coda-harness-outside.png');
    await writeFile(outside, PASTE_PNG);
    const count = (await h.moduleElements()).length;
    await pasteInView(h, { text: outside });
    const words = await h.until('工作目录之外的路径当文字贴进来', async () => (await h.moduleElements()).find((doc) => JSON.stringify(doc.data).includes('coda-harness-outside.png')), 8000);
    await rm(outside, { force: true });
    // 贴出来的这块字收走：路径长时它很宽，会盖住后面几步要点的元素。
    await h.key('Escape', 'Escape', 27);
    await h.personWrite([{ op: 'delete', path: words.path }]);
    await h.until('贴出来的字收走了', async () => !(await h.shownIds()).includes(words.path.slice('elements/'.length)));
    return `粘贴 ${file}：模块里新增 ${added.path}（image，src ${src.slice(0, 30)}…，${src.length} 字符）；粘贴工作目录之外的 ${outside}：没读，当文字贴成 ${words.path}（元素 ${count} → ${count + 1} 个）`;
  });

  // 粘贴一张图片文件（等于从「预览」或浏览器复制的图片：剪贴板里有图片文件），记下 OA 把它压成多大。用测试台的白板截图（真实的界面截图），
  // 照 Chrome 原样（能编 WebP）和模拟 WebKit（canvas 编不出 WebP，OA 退到 JPEG、PNG）各粘一次。
  const screenshot = (await h.cdp.send('Page.captureScreenshot', { format: 'png' }, h.page)).data;
  const sizes = [];
  const images = new Set((await h.moduleElements()).map((doc) => doc.path));
  for (const webp of [true, false]) {
    const measured = await (async () => {
      const before = new Set((await h.moduleElements()).map((doc) => doc.path));
      const made = await pasteInView(h, { png: screenshot, webp });
      const added = await h.until('模块里多了一个图片元素', async () => (await h.moduleElements()).find((doc) => !before.has(doc.path) && doc.data.type === 'image'), 15_000);
      await h.evaluate(h.view(), 'window.__harnessRestoreToBlob?.()');
      const src = String(added.data.src);
      const size = await h.evaluate(h.view(), `new Promise((resolve) => { const img = new Image(); img.onload = () => resolve([img.naturalWidth, img.naturalHeight]); img.onerror = () => resolve(null); img.src = ${JSON.stringify(src)}; })`);
      return `${webp ? 'Chrome 原样' : '模拟 WebKit（无 WebP）'}：粘贴 ${made.width}×${made.height} 的 PNG（${Math.round(made.bytes / 1024)} KB）→ 存成 ${src.slice(5, src.indexOf(';'))} ${size?.join('×') ?? '读不出尺寸'}，${Math.round((src.length - src.indexOf(',') - 1) * 3 / 4 / 1024)} KB；白板上 ${added.data.w}×${added.data.h}`;
    })().catch(async (error) => {
      await h.evaluate(h.view(), 'window.__harnessRestoreToBlob?.()').catch(() => {});
      return `没跑完：${error.message}`;
    });
    sizes.push(measured);
  }
  // 贴进来的大图收走：它们落在画面正中，会盖住后面几步要点的元素。
  await h.key('Escape', 'Escape', 27);
  const pasted = (await h.moduleElements()).filter((doc) => !images.has(doc.path)).map((doc) => doc.path);
  if (pasted.length > 0) await h.personWrite(pasted.map((path) => ({ op: 'delete', path })));
  await h.until('贴进来的图收走了', async () => { const ids = await h.shownIds(); return !pasted.some((path) => ids.includes(path.slice('elements/'.length))); });
  h.results.push({
    id: 'paste-image', label: '粘贴图片文件，记录 OA 压成多大（没有上传时内联，上限 70 KB）', status: sizes.some((line) => line.startsWith('没跑完')) ? 'fail' : 'info',
    detail: sizes.join('\n'),
  });
}

// 粘贴路径用的 1×1 PNG。
const PASTE_PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');

/**
 * 在视图里发一次粘贴：`text` 放进 text/plain；`png`（base64）作为图片文件 image.png 放进去（像从「预览」或浏览器复制的图片）。
 * `webp` 为假时先让 canvas 编不出 WebP（像 WebKit），由调用方之后调 __harnessRestoreToBlob 复原。
 * 合成的 ClipboardEvent 走编辑器同一个粘贴处理；真实剪贴板里有什么由平台决定，测试台测不到。
 */
async function pasteInView(h, { text = '', png = null, webp = true }) {
  return h.evaluate(h.view(), `(async () => {
    const data = new DataTransfer();
    let made = null;
    const png = ${JSON.stringify(png)};
    if (png) {
      const bytes = Uint8Array.from(atob(png), (c) => c.charCodeAt(0));
      const file = new File([bytes], 'image.png', { type: 'image/png' });
      const bitmap = await createImageBitmap(file);
      made = { width: bitmap.width, height: bitmap.height, bytes: file.size };
      data.items.add(file);
    }
    if (!${JSON.stringify(webp)}) {
      const native = HTMLCanvasElement.prototype.toBlob;
      HTMLCanvasElement.prototype.toBlob = function (callback, type, quality) { return native.call(this, callback, type === 'image/webp' ? 'image/png' : type, quality); };
      window.__harnessRestoreToBlob = () => { HTMLCanvasElement.prototype.toBlob = native; delete window.__harnessRestoreToBlob; };
    }
    if (${JSON.stringify(text)}) data.setData('text/plain', ${JSON.stringify(text)});
    // 像先点了一下白板再粘贴：焦点离开批注卡片等控件（在 shadow root 里的要逐层找到真正获得焦点的节点），事件发给 body。
    // 不能直接发给 document.activeElement：焦点在 shadow root 里时它是宿主元素，真实的粘贴事件不会以宿主为目标。
    let focused = document.activeElement;
    while (focused?.shadowRoot?.activeElement) focused = focused.shadowRoot.activeElement;
    focused?.blur?.();
    document.body.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }));
    return made;
  })()`);
}

let exitCode = 0;
try {
  if (!existsSync(CHROME)) throw new Error(`找不到 Chrome：${CHROME}（可设 CHROME_PATH）`);
  await rm(PROFILE, { recursive: true, force: true });
  chrome = spawn(CHROME, [
    '--headless=new', '--remote-debugging-port=0', `--user-data-dir=${PROFILE}`, '--no-first-run', '--no-default-browser-check',
    `--host-resolver-rules=MAP ${HOST} 127.0.0.1`,
    // 平时用软件渲染，哪台机器都一样；量帧率时 HARNESS_GPU=1 用这台机器的显卡（只在 Mac 上试过）。
    ...(process.env.HARNESS_GPU ? ['--use-angle=metal', '--enable-gpu-rasterization', '--ignore-gpu-blocklist'] : ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader']), '--window-size=1200,800',
    // iPhone 的 3 倍像素比由浏览器本身给，不用 Emulation.setDeviceMetricsOverride 模拟（见下面 IOS 的那一行）。
    ...(IOS ? [`--force-device-scale-factor=${IOS_SCALE}`] : []),
    'about:blank',
  ], { stdio: ['ignore', 'ignore', 'pipe'] });
  // 立刻记下它的结束：起不来（error）和退出（含被信号终止）都算，清理时等它。
  chromeExited = new Promise((resolve) => {
    chrome.once('exit', (code, signal) => resolve(`退出码 ${code}，信号 ${signal}`));
    chrome.once('error', (error) => resolve(`起不来：${error.message}`));
  });
  const wsUrl = await new Promise((resolve, reject) => {
    let stderr = '';
    const timer = setTimeout(() => reject(new Error(`Chrome 启动超时：${stderr}`)), 60_000);
    chrome.stderr.on('data', (chunk) => {
      stderr += chunk;
      const match = /DevTools listening on (ws:\/\/\S+)/.exec(stderr);
      if (match) {
        clearTimeout(timer);
        resolve(match[1]);
      }
    });
    chromeExited.then((how) => reject(new Error(`Chrome 提前结束（${how}）：${stderr}`)));
  });
  link = await connect(wsUrl, chrome);
  const cdp = link;
  log(`Chrome：${(await cdp.send('Browser.getVersion')).product}`);

  // 每个 target（页面、跨进程的 iframe、Worker）都收集异常和执行上下文。
  const exceptions = [];
  const consoleErrors = [];
  const contexts = [];
  const sessions = new Map();
  const pageErrors = () => results.push({
    id: 'cdp-exceptions', label: '所有 target（含 Worker）的未捕获异常', status: exceptions.length ? 'fail' : 'pass',
    detail: `${exceptions.join('\n') || '没有'}\nconsole.error ${consoleErrors.length} 条${consoleErrors.length ? '：' + consoleErrors.slice(0, 5).join(' | ') : ''}\n附加的 target：${[...sessions.values()].map((t) => t.type).join('、')}`,
  });
  cdp.listeners.add(async (message) => {
    const { method, params, sessionId } = message;
    if (method === 'Target.attachedToTarget') {
      const child = params.sessionId;
      sessions.set(child, params.targetInfo);
      await cdp.send('Runtime.enable', {}, child).catch(() => {});
      await cdp.send('Target.setAutoAttach', { autoAttach: true, waitForDebuggerOnStart: true, flatten: true }, child).catch(() => {});
      await cdp.send('Runtime.runIfWaitingForDebugger', {}, child).catch(() => {});
    }
    if (method === 'Runtime.exceptionThrown') {
      const detail = params.exceptionDetails;
      exceptions.push(`[${sessions.get(sessionId)?.type ?? 'page'}] ${detail.exception?.description?.split('\n').slice(0, process.env.HARNESS_STACK ? 12 : 1).join(' | ') ?? detail.text} ${detail.url ?? ''}`);
    }
    if (method === 'Runtime.consoleAPICalled' && params.type === 'error') {
      consoleErrors.push(params.args.map((a) => a.value ?? a.description ?? '').join(' ').split('\n')[0]);
    }
    if (method === 'Runtime.executionContextCreated') contexts.push({ sessionId, context: params.context });
  });

  const { targetId } = await cdp.send('Target.createTarget', { url: 'about:blank' });
  const { sessionId: page } = await cdp.send('Target.attachToTarget', { targetId, flatten: true });
  sessions.set(page, { type: 'page' });
  await cdp.send('Page.enable', {}, page);
  await cdp.send('Runtime.enable', {}, page);
  await cdp.send('Target.setAutoAttach', { autoAttach: true, waitForDebuggerOnStart: true, flatten: true }, page);
  // deviceScaleFactor 填 0 = 不覆盖像素比，沿用启动参数 --force-device-scale-factor 给的 3。
  // 不能在这里填 3：Chrome 159 起，模拟 3 倍像素比时跨进程的沙箱 iframe（视图）的布局视口会被多除一次 3（只有 130×281，宿主页正常是 390×844），
  // 白板挤在一个很小的窗口里，按元素中心算出的点击落到工具栏按钮上（2026-12-12 Chrome 158 升到 159 时 --ios 有 30 项不通过，就是这个原因）。
  if (IOS) await cdp.send('Emulation.setDeviceMetricsOverride', { width: IOS_WIDTH, height: IOS_HEIGHT, deviceScaleFactor: 0, mobile: true }, page);
  else if (SIZE) await cdp.send('Emulation.setDeviceMetricsOverride', { width: SIZE[0], height: SIZE[1], deviceScaleFactor: 0, mobile: false }, page);
  await cdp.send('Page.navigate', { url: `${ORIGIN}/` }, page);

  // 找视图（沙箱 iframe）的主执行上下文。
  const evaluate = async (target, expression) => {
    const { result, exceptionDetails } = await cdp.send('Runtime.evaluate', { expression, contextId: target.context.id, returnByValue: true, awaitPromise: true }, target.sessionId);
    if (exceptionDetails) throw new Error(exceptionDetails.exception?.description ?? exceptionDetails.text);
    return result.value;
  };
  const viewUrl = `${ORIGIN}/view/${ENTRY}`;
  /** 视图的执行上下文：最新建的、地址是入口的那个（重新载入后旧的已失效，求值会出错）。 */
  const findView = async (stale = null) => {
    for (let i = 0; i < 200; i++) {
      for (const candidate of contexts.filter((c) => c.context.auxData?.isDefault && c !== stale).reverse()) {
        const href = await evaluate(candidate, 'location.href').catch(() => null);
        if (href === viewUrl) return candidate;
      }
      await sleep(100);
    }
    throw new Error('20 秒内没有找到视图的执行上下文');
  };
  /**
   * 在视图里记下每个指针、鼠标事件（类型、click count 即 detail、时间、落点、目标），拖动没写进模块时连同事件流的快照、重连、重读次数写进失败信息。
   * 重新载入后要再装一次。
   */
  const recordPointer = (target) => evaluate(target, `(() => {
    window.__harnessPointer = [];
    for (const type of ['pointerdown', 'pointerup', 'pointercancel', 'mousedown', 'mouseup', 'click', 'dblclick', 'lostpointercapture']) {
      addEventListener(type, (event) => __harnessPointer.push(\`\${type}@\${Math.round(event.timeStamp)} detail=\${event.detail}\${event.pointerType ? ' ' + event.pointerType : ''} (\${Math.round(event.clientX)},\${Math.round(event.clientY)}) \${event.target?.className?.toString?.().slice(0, 30) ?? ''}\`), true);
    }
  })()`);
  let viewContext = await findView();
  if (IOS) {
    // 自检：视图量到的尺寸和像素比不是 iPhone 的，后面按元素中心算的点击都会落错地方，几十项会连带不通过，所以不往下跑。
    const measured = await evaluate(viewContext, '({ width: innerWidth, height: innerHeight, ratio: devicePixelRatio })');
    if (measured.width !== IOS_WIDTH || measured.height !== IOS_HEIGHT || measured.ratio !== IOS_SCALE) {
      throw new Error(`iPhone 跑法的自检不通过：视图里量到 innerWidth×innerHeight = ${measured.width}×${measured.height}，devicePixelRatio = ${measured.ratio}；`
        + `期望 ${IOS_WIDTH}×${IOS_HEIGHT}、像素比 ${IOS_SCALE}。可能是 Chrome 的版本变了（本机这次是 ${(await cdp.send('Browser.getVersion')).product}），`
        + '它对跨进程 iframe 的视口换算和以前不一样；先对照上面「Chrome：」那一行，再看启动参数 --force-device-scale-factor 和 Emulation.setDeviceMetricsOverride 的写法。后面的项目没有跑。');
    }
    log(`iPhone 跑法自检：视图 ${measured.width}×${measured.height}，像素比 ${measured.ratio}`);
  }
  await recordPointer(viewContext);
  log(`测试台：${ORIGIN}/（视图 ${viewUrl}，来源 ${await evaluate(viewContext, 'self.origin')}，${IOS ? 'iPhone 尺寸，platform=ios' : 'Mac，platform=mac'}；工作目录 ${WORKSPACE}；鼠标事件发给${viewContext.sessionId ? '视图自己的会话' : '宿主页'}）`);

  // 鼠标事件直接发给视图（沙箱 iframe 是跨进程的，有自己的 CDP 会话），坐标就是视图里的 CSS 像素（iframe 铺满宿主页，和页面坐标相同）。
  // 不经宿主页转发：转发进跨进程 iframe 的事件要经宿主页换算坐标，3 倍像素比下早先见过按下事件的坐标被按 1/3 换算（拖动时按下落到空白处、变成框选，
  // 松开却在对的位置），拖动就没写进模块；直接发给视图自己的会话就绕开这一层。这条做法保留。
  // （2026-12-12 Chrome 159 下 --ios 大面积不通过的原因是另一回事：模拟像素比让视图的视口只有 130×281，见 setDeviceMetricsOverride 处；开头有自检。）
  // 视图和宿主页同进程时没有自己的会话，照旧发给宿主页。
  const viewInput = () => viewContext.sessionId ?? page;
  /** center、deepCenter 给的点 → 页面里求出那个节点的表达式。 */
  const aimed = new WeakMap();
  const aim = (target, x, y) => {
    const point = { x, y };
    aimed.set(point, target);
    return point;
  };
  /** 点一下。点是 center、deepCenter、exposed 给的，就先核对那里最上面是它（或它里面的）：被盖住了点下去会点到别的，步骤却可能照样过。 */
  const mouseClick = async (point, count = 1) => {
    const { x, y } = point;
    const target = aimed.get(point);
    if (target) {
      let above = null;
      await until('点得到', async () => {
        above = await evaluate(viewContext, `(() => { const node = ${target}, hit = ${HIT}(${x}, ${y}); for (let one = hit; one; one = one.parentNode ?? one.host) if (one === node) return null; return (hit?.outerHTML ?? '没有节点').slice(0, 200); })()`);
        return above === null;
      }, 3000).catch((error) => { throw above === null ? error : new Error(`${target} 被盖住了，点不到：最上面是 ${above}`); });
    }
    const mouse = (type, clickCount) => cdp.send('Input.dispatchMouseEvent', { type, x, y, button: 'left', buttons: type === 'mousePressed' ? 1 : 0, clickCount }, viewInput());
    await mouse('mouseMoved', 0);
    for (let n = 1; n <= count; n++) {
      await mouse('mousePressed', n);
      await mouse('mouseReleased', n);
    }
  };
  /** 用真实的鼠标事件按住 `from` 拖过 (dx, dy)。路上别经过接鼠标的跨进程框（选中了的网页卡片）：这里的鼠标不认指针捕获，会被框接走。 */
  const mouseDrag = async (from, dx, dy, steps = 8, button = 'left') => {
    const mouse = (type, x, y) => cdp.send('Input.dispatchMouseEvent', { type, x, y, button, buttons: type === 'mouseReleased' ? 0 : button === 'right' ? 2 : 1, clickCount: 1 }, viewInput());
    await mouse('mouseMoved', from.x, from.y);
    await mouse('mousePressed', from.x, from.y);
    for (let n = 1; n <= steps; n++) await mouse('mouseMoved', from.x + (dx * n) / steps, from.y + (dy * n) / steps);
    await mouse('mouseReleased', from.x + dx, from.y + dy);
  };
  const key = async (key, code, keyCode, modifiers = 0, commands = []) => {
    await cdp.send('Input.dispatchKeyEvent', { type: 'rawKeyDown', key, code, windowsVirtualKeyCode: keyCode, modifiers, commands }, page);
    await cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', key, code, windowsVirtualKeyCode: keyCode, modifiers }, page);
  };
  /**
   * `target`（页面里求出节点的表达式）停稳之后的 [x, y, 宽, 高]：连着四帧一样。收起气泡之后白板要滑回去，弹出、展开也有动画，
   * 途中量的位置点下去会点到别处；隔固定的时间量两次不够，机器忙的时候那段时间里可能一帧都没画。
   */
  const settledRect = (target) => evaluate(viewContext, `(async () => {
    const until = performance.now() + 10_000;
    for (let last = null, same = 0; ; ) {
      // 正重画着、节点暂时不在：接着等。
      const node = (${target});
      const box = node?.getBoundingClientRect();
      const now = box ? [box.x, box.y, box.width, box.height] : null;
      same = now && last && now.join() === last.join() ? same + 1 : 0;
      if (same >= 3) return now;
      if (performance.now() > until) throw new Error('10 秒还没停稳：' + ${JSON.stringify(target.slice(-80))});
      last = now;
      await new Promise((done) => requestAnimationFrame(done));
    }
  })()`);
  /** `selector` 的中心，停稳之后的。拿去点时 mouseClick 会核对最上面是它。 */
  const center = async (selector) => {
    const target = `document.querySelector(${JSON.stringify(selector)})`;
    const [x, y, width, height] = await settledRect(target);
    return aim(target, x + width / 2, y + height / 2);
  };
  /** `selector` 露在外面的一点（停稳之后，离中心最近的）：白板上的东西可以互相压着，中心不一定是它。 */
  const exposed = async (selector) => {
    const target = `document.querySelector(${JSON.stringify(selector)})`;
    const [x, y, width, height] = await settledRect(target);
    const spot = await evaluate(viewContext, `(() => {
      const node = ${target}, spots = [];
      for (let i = 1; i < 10; i += 1) for (let j = 1; j < 10; j += 1) spots.push({ x: ${x} + ${width} * i / 10, y: ${y} + ${height} * j / 10, far: Math.hypot(i - 5, j - 5) });
      return spots.sort((a, b) => a.far - b.far).find((one) => node.contains(${HIT}(one.x, one.y))) ?? null;
    })()`);
    if (!spot) throw new Error(`${selector} 整个被盖住了，没有一处点得到`);
    return aim(target, spot.x, spot.y);
  };
  /**
   * 每 `every` 毫秒（默认 100）看一次 `probe()`，回答第一个为真的结果；`ms` 内（默认 10 秒，平时几百毫秒内就成立）一直不成立就抛错，
   * 错误里写明在等什么（`waiting`）、等了多久。机器卡住的那一下（换页、被别的活压住）看一次能隔几秒，按 `spent` 算，不把等的次数一下用光。
   */
  const until = async (waiting, probe, ms = 30_000, every = 100) => {
    const started = Date.now();
    let left = ms;
    for (let last = started; ;) {
      const hit = await probe();
      if (hit) return hit;
      const now = Date.now();
      left -= spent(now - last, every);
      last = now;
      if (left <= 0) throw new Error(`等「${waiting}」${now - started} 毫秒仍不成立`);
      await sleep(every);
    }
  };
  /**
   * 掐时间的检查。平时几十毫秒，机器卡住的那一下能慢上几十倍：`once(n)` 量一次（n 从 0 起），回答毫秒数，超过 `limit` 就 `again()` 放回能再量的样子
   * （不计时）再量，三次都超才算慢——真慢的每次都慢。回答写进明细的一句，量过几次就列几次。
   */
  const timed = async (once, again = () => {}, limit = 1000) => {
    const took = [];
    for (;;) {
      took.push(await once(took.length));
      const said = `${took.join('、')} 毫秒`;
      if (took.at(-1) <= limit) return said;
      if (took.length === 3) throw new Error(`${said}，三次都超过 ${limit} 毫秒`);
      await again();
    }
  };
  /** 跑一项检查：`run` 回答 detail（成立）；抛错就是不通过，detail 写明没跑完在哪。 */
  const step = async (id, label, run) => {
    if (id !== 'entry-empty' && !wanted(id)) return;
    if (SKIPPED.has(id)) {
      results.push({ id, label, ms: 0, status: 'skipped', detail: `等「${SKIPPED.get(id)}」搬过来再改` });
      return;
    }
    if (cdp.lost) throw cdp.lost;
    // iPhone 上划过以后四角停下也不自己回来：每一步从露着开始，上一步划过的不带过来。
    if (IOS) await evaluate(viewContext, 'window.__codaArtifacts?.chrome?.motion.tapped()').catch(() => {});
    const started = Date.now();
    doing = { id, started };
    const result = await cdp.during(run()).then((detail) => ({ status: 'pass', detail }), (error) => ({ status: 'fail', detail: `没跑完：${error.message}` }));
    doing = null;
    results.push({ id, label, ms: Date.now() - started, ...result });
    if (ONLY || result.status !== 'pass') console.log(`${result.status === 'pass' ? '·' : '×'} ${id} ${Date.now() - started} 毫秒${result.status === 'pass' ? '' : `：${result.detail}`}`);
    if (cdp.lost) throw new Error(`停在第 ${results.length} 项 ${id}，后面的没跑：${cdp.lost.message}`);
  };

  // 模块和文件里的白板：模块用它的函数接口读（buffer.snapshot），文件直接读盘。
  const SAMPLE_FILE = join(WORKSPACE, 'sample.board.json');
  const fixtureText = await readFile(join(PLUGIN, 'fixtures', 'sample.board.json'), 'utf8');
  const fixtureItems = JSON.parse(fixtureText).items.length;
  let fileId = null;
  const moduleDocs = async () => new Map((await buffer.snapshot(fileId)).documents.map((doc) => [doc.path, doc.data]));
  const moduleDoc = async (path) => (await moduleDocs()).get(path) ?? null;
  const moduleElements = async () => [...(await moduleDocs())].filter(([path]) => path.startsWith('elements/')).map(([path, data]) => ({ path, data }));
  const fileItems = async () => Object.fromEntries(JSON.parse(await readFile(SAMPLE_FILE, 'utf8')).items.map(({ id, ...rest }) => [id, rest]));
  /** 外部「先写临时文件再改名」地改文件里的一个元素。 */
  const editFile = async (id, patch) => {
    const value = JSON.parse(await readFile(SAMPLE_FILE, 'utf8'));
    Object.assign(value.items.find((item) => item.id === id), patch);
    await writeFile(`${SAMPLE_FILE}.harness`, JSON.stringify(value, null, 2));
    await rename(`${SAMPLE_FILE}.harness`, SAMPLE_FILE);
  };
  const agentWrite = (path, patch) => buffer.write(fileId, [{ op: 'update', path, patch }], { actor: 'agent', session: SESSION });
  /** 编辑器画出来的元素 `id` 的文字（没画就是 null）。 */
  const shownText = (id) => evaluate(viewContext, `document.querySelector('#root [data-wb-id=${JSON.stringify(id)}]')?.textContent ?? null`);
  const shownIds = () => evaluate(viewContext, "[...new Set([...document.querySelectorAll('#root [data-wb-id]')].map((node) => node.getAttribute('data-wb-id')))].sort()");
  const statusText = () => evaluate(viewContext, "document.querySelector('#ca-shell .ca-status').textContent");
  const sync = () => evaluate(viewContext, '({ ...__codaArtifacts.sync })');
  const textOf = (data) => JSON.stringify(data ?? null);
  /** 编辑器画出的元素和模块里的一一对应（不多不少）。 */
  const consistent = async () => {
    const expected = (await moduleElements()).map((doc) => doc.path.slice('elements/'.length)).sort();
    const shown = await until('编辑器画出的元素和模块里的一致', async () => {
      const ids = await shownIds();
      return textOf(ids) === textOf(expected) && ids;
    }).catch(async (error) => { throw new Error(`${error.message}：模块 ${expected.join(' ')}；编辑器 ${(await shownIds()).join(' ')}`); });
    return `编辑器和模块都是这 ${shown.length} 个元素`;
  };
  // 画出来了：元素都在，「正在打开白板…」的罩子也撤了。罩子不透明、盖着整个画面（最多 1.5 秒），元素进了 DOM 就去点，点到的是罩子。
  const waitRendered = () => until(`编辑器画出 ${fixtureItems} 个元素`, async () => (await evaluate(viewContext, "document.querySelector('#root [data-wb-veil]') ? 0 : document.querySelectorAll('#root [data-wb-id]').length").catch(() => 0)) >= fixtureItems, 20_000);
  const waitSaved = () => until('栏上显示「已保存」', async () => (await statusText()) === '已保存' && '已保存', 5000)
    .catch(async (error) => { throw new Error(`${error.message}（现在是「${await statusText()}」）`); });

  // 入口：临时工作目录是空的，视图显示提示和「看一块示例」；点它，模块写出 sample.board.json，视图打开它。
  await step('entry-empty', '入口：工作目录里没有白板时新建示例白板并打开', async () => {
    const hint = await until('入口显示提示和「看一块示例」', () => evaluate(viewContext, `(() => {
      const entry = document.getElementById('ca-entry'), sample = entry.querySelector('[data-sample]');
      return !entry.hidden && sample && entry.querySelector('.ca-files-zero p').textContent;
    })()`)).catch(async (error) => { throw new Error(`${error.message}；入口现在是：${await evaluate(viewContext, "(({ hidden, innerText }) => (hidden ? '（隐藏）' : '') + innerText)(document.getElementById('ca-entry'))")}`); });
    await mouseClick(await center('#ca-entry [data-sample]'));
    await until('编辑器打开了 sample.board.json', () => evaluate(viewContext, "document.getElementById('ca-entry').hidden && document.querySelector('#ca-shell .ca-path').textContent === 'sample.board.json'"));
    fileId = (await buffer.open({ session: SESSION, path: 'sample.board.json' })).id;
    await waitRendered();
    if ((await readFile(SAMPLE_FILE, 'utf8')) !== fixtureText) throw new Error('写出的 sample.board.json 和示例不一样');
    return `提示「${hint}」；点「看一块示例」后工作目录里有了 sample.board.json（与示例一致），编辑器画出 ${fixtureItems} 个元素，栏上「${await statusText()}」`;
  });
  await sleep(1000);
  const shot = async (name) => {
    const { data } = await cdp.send('Page.captureScreenshot', { format: 'png' }, page);
    await writeFile(join(WORK, name), Buffer.from(data, 'base64'));
    return join(WORK, name);
  };
  const boardShot = await shot('board.png');
  // 启动不等事件流。重新载入视图（直接回到 sample.board.json），等启动完成，回答启动的各步。
  /** `fresh`：不停在原处，镜头回到打开时的样子。 */
  const reloadView = async ({ fresh = false } = {}) => {
    const stale = viewContext;
    if (fresh) await evaluate(viewContext, `for (const key of Object.keys(sessionStorage)) if (key.startsWith('wb-camera:')) sessionStorage.removeItem(key)`);
    net.noPlaces = fresh;
    await evaluate(viewContext, 'setTimeout(() => location.reload(), 0)');
    viewContext = await findView(stale);
    await recordPointer(viewContext);
    return until('启动完成', () => evaluate(viewContext, 'window.__codaArtifacts.boot?.done && window.__codaArtifacts.steps'), 15_000).finally(() => { net.noPlaces = false; });
  };
  /** 在界面外框上点东西用的。 */
  const hands = toolHands({ evaluate, view: () => viewContext, until, mouseClick, key, tool, IOS });
  await boardChromeSteps({ evaluate, view: () => viewContext, step, until, sleep, mouseClick, mouseDrag, center, exposed, shot, cdp, viewInput, IOS, moduleDoc, shownIds, reloadView, offline: (on) => { net.blocked = on; if (on) net.drop(); }, write: (ops) => buffer.write(fileId, ops, { actor: 'agent', session: SESSION }), remarked: async (text) => {
    const [id] = await shownIds();
    const made = await comments.create(fileId, { anchor: `#wb-${id}`, label: '一张', location: { ids: [id] }, text, session: SESSION });
    return () => comments.remove(fileId, made.id);
  }, answered: async () => {
    const [id] = await shownIds();
    const { id: thread } = await comments.create(fileId, { anchor: `#wb-${id}`, label: '一张', location: { ids: [id] }, text: '问一句', session: SESSION });
    const reply = (text) => tool('reply', { file: 'sample.board.json', thread, text });
    await reply('早就答过了');
    return { reply: () => reply('又回了一句'), slow: (on) => (net.slowComments = on), undo: () => comments.remove(fileId, thread) };
  } });
  // 那几步点过看全部、划过画布：镜头还回打开时的样子，后面的步骤认位置照旧。
  await reloadView({ fresh: true });
  await until('白板可以交互', () => evaluate(viewContext, READY));
  await step('board-chrome', '名字在左上、写着白板标题，顶上没有整行的栏，内容顶到页面最上沿；工具在底边（iPhone 在 ＋ 里），中文、在视口内、点得到', async () => {
    // Mac 看底边那一条，iPhone 点开 ＋ 看那一层：每颗都有中文名字、整颗在视口里、中心点到的是它自己。
    if (IOS) await hands.open('add', '.cc-plus');
    const seen = await evaluate(viewContext, `(() => {
      const box = document.querySelector(${JSON.stringify(IOS ? '.ca-chrome [data-layer="add"]' : '.ca-chrome .cc-bar')});
      // 贴纸那一行是自己画的块，本来就横着滑，不算在内。
      const buttons = [...box.querySelectorAll('button')].filter((node) => node.getClientRects().length && !node.closest('.cc-custom')).map((node) => {
        const { left, right, top, bottom, width, height } = node.getBoundingClientRect();
        node.scrollIntoView({ block: 'nearest', inline: 'nearest' });
        const at = node.getBoundingClientRect(), hit = document.elementFromPoint(at.x + at.width / 2, at.y + at.height / 2);
        return { id: node.dataset.id, label: node.getAttribute('aria-label') || node.textContent, inside: left >= 0 && right <= innerWidth && top >= 0 && bottom <= innerHeight, hit: node.contains(hit), width, height };
      });
      return { title: document.querySelector('.ca-chrome .cc-tl .cc-name').textContent, row: Boolean(document.querySelector('#ca-shell')?.getClientRects().length),
        top: document.querySelector('#root').getBoundingClientRect().top, buttons };
    })()`);
    await hands.noLayer();
    // 灰着的撤销、重做中心也点得到它自己（禁用不影响命中）。
    if (seen.title !== JSON.parse(fixtureText).title || seen.row || seen.top !== 0 || seen.buttons.length < 8 ||
      seen.buttons.some(({ label, inside, hit, width, height }) => !inside || !hit || !/[一-龥]/.test(label ?? '') || Math.min(width, height) < (IOS ? 30 : 24))) {
      throw new Error(JSON.stringify(seen));
    }
    let inset = '';
    if (IOS) {
      // 模拟顶部安全区：左上、右上两块只下移一次，内容还是顶到最上沿。视图在内嵌页面里，env() 改不动，
      // 所以把外框样式里的那个值换成 24px 再量。
      const offsets = await evaluate(viewContext, `(() => {
        const sheet = [...document.querySelectorAll('style')].find((style) => style.textContent.includes('.cc-chip {'));
        const written = sheet.textContent;
        const tops = () => ['.ca-chrome .cc-tl', '.ca-chrome .cc-tr', '#root'].map((selector) => document.querySelector(selector).getBoundingClientRect().top);
        try {
          const before = tops();
          sheet.textContent = written.replaceAll('env(safe-area-inset-top, 0px)', '24px');
          return tops().map((value, i) => value - before[i]);
        } finally { sheet.textContent = written; }
      })()`);
      if (Math.abs(offsets[0] - 24) > 1 || Math.abs(offsets[1] - 24) > 1 || offsets[2] !== 0) throw new Error(`顶部安全区应用次数不对：${offsets}`);
      inset = `；顶部安全区 24 时左上右上下移 ${offsets.slice(0, 2).join('、')}`;
    }
    return `「${seen.title}」，${IOS ? '＋ 里' : '底边'} ${seen.buttons.map((b) => b.label).join('、')}${inset}`;
  });

  if (LIMITS) {
    // 限制确实生效：在视图里看不到 randomUUID、subtle，isSecureContext 为 false，插件文件地址的 Worker 起不来、blob 地址的可以。
    // 这两个 Worker 经宿主的包装起，会记进 trace.workers；不是编辑器起的，用完拿走，不影响诊断的判定。
    const seen = await evaluate(viewContext, `(async () => {
      const before = __codaArtifacts.workers.length;
      const start = (url) => new Promise((resolve) => {
        const worker = new Worker(url);
        const done = (ok) => { worker.terminate(); resolve(ok); };
        worker.onmessage = () => done(true);
        worker.onerror = (event) => { event.preventDefault(); done(false); };
      });
      const seen = {
        secure: isSecureContext, uuid: typeof crypto.randomUUID, subtle: typeof crypto.subtle,
        plain: await start(new URL('host/probe/worker.mjs', location.href).href),
        blob: await start(URL.createObjectURL(new Blob(['postMessage(1)'], { type: 'text/javascript' }))),
      };
      __codaArtifacts.workers.splice(before);
      return seen;
    })()`);
    const ok = !seen.secure && seen.uuid === 'undefined' && seen.subtle === 'undefined' && !seen.plain && seen.blob;
    results.push({
      id: 'webkit-limits', label: 'WebKit 限制已生效（只在测试台）', status: ok ? 'pass' : 'fail',
      detail: `isSecureContext=${seen.secure}，crypto.randomUUID ${seen.uuid}，crypto.subtle ${seen.subtle}；插件文件地址的 Worker ${seen.plain ? '起来了' : '起不来'}，blob 地址的 ${seen.blob ? '起来了' : '起不来'}`,
    });
  }

  // 编辑：都用真实的鼠标、键盘事件，看编辑器有没有经 db.write 写进模块。
  await step('interaction', '交互：拖动元素写进模块', async () => {
    const before = await moduleDoc('elements/e3');
    const from = await center('#root [data-wb-id="e3"]');
    await mouseDrag(from, 80, 40);
    const after = await until('模块里 elements/e3 的位置变了', async () => {
      const now = await moduleDoc('elements/e3');
      return (now.x !== before.x || now.y !== before.y) && now;
    }, 3000).catch(async (error) => {
      const box = await evaluate(viewContext, "(({ x, y }) => ({ x: Math.round(x), y: Math.round(y) }))(document.querySelector('#root [data-wb-id=\"e3\"]').getBoundingClientRect())");
      const seen = await evaluate(viewContext, `({
        sync: { ...__codaArtifacts.sync },
        loaded: Math.round(performance.now() - __codaArtifacts.marks.editorLoading), now: Math.round(performance.now()),
        typing: document.querySelector('[contenteditable="true"], textarea')?.outerHTML.slice(0, 120) ?? null, active: document.activeElement?.tagName,
        pointer: __harnessPointer,
      })`);
      await shot('interaction-fail.png');
      throw new Error([
        `${error.message}；按下处 (${Math.round(from.x)}, ${Math.round(from.y)})，e3 现在在画面 (${box.x}, ${box.y})；按下处的元素 ${await evaluate(viewContext, `document.elementFromPoint(${from.x}, ${from.y})?.outerHTML.slice(0, 160)`)}`,
        `同步：经请求取了快照 ${seen.sync.snapshots} 份（多于 1 份即收过 reset、触发整体重读），reset ${seen.sync.resets} 次，重连 ${seen.sync.reconnects} 次；编辑器开始加载后 ${seen.loaded} 毫秒（页面时钟现在 ${seen.now}）`,
        `正在打字的元素：${seen.typing ?? '没有'}；焦点在 ${seen.active}`,
        `视图收到的指针事件（detail 即 click count）：${seen.pointer.join('；')}`,
      ].join('\n'));
    });
    return `鼠标从 (${Math.round(from.x)}, ${Math.round(from.y)}) 拖到 (+80, +40)；模块里 elements/e3 从 (${before.x}, ${before.y}) 变为 (${after.x}, ${after.y})`;
  });
  /** 视图里正在打字的地方（获得焦点的可编辑元素）的文字；没有就是 null。 */
  const typingText = () => evaluate(viewContext, "(() => { const a = document.activeElement; return a && (a.isContentEditable || a.tagName === 'TEXTAREA' || a.tagName === 'INPUT') ? (a.value ?? a.innerText) : null; })()");
  let created = null;
  await step('edit-create', '基本编辑：新建便签并写字', async () => {
    const before = new Set((await moduleElements()).map((d) => d.path));
    await hands.bar('note');
    // iPhone 上点一下就放在眼前的空处；Mac 是拿起来，再点画布。
    let spot = null;
    if (!IOS) {
      await until('底边的便签拿起来了', () => hands.has('.ca-chrome .cc-bar [data-id="note"][aria-pressed="true"]'));
      // 画布上一块空白：网格上第一个落在 #root 里、不压着元素和界面控件的点。
      spot = await evaluate(viewContext, `(() => {
        const root = document.getElementById('root').getBoundingClientRect();
        for (let fy = 0.15; fy < 0.8; fy += 0.05) for (let fx = 0.1; fx < 0.9; fx += 0.05) {
          const x = root.x + root.width * fx, y = root.y + root.height * fy, hit = document.elementFromPoint(x, y);
          if (hit && document.getElementById('root').contains(hit) && !hit.closest('[data-wb-id], button, [role=toolbar], input, textarea, [contenteditable]')) return { x, y };
        }
        return null;
      })()`);
      if (!spot) throw new Error('画布上找不到空白处');
      await mouseClick(spot);
    }
    await until('新便签进入打字状态（可编辑元素获得焦点）', async () => (await typingText()) !== null);
    await cdp.send('Input.insertText', { text: '测试台便签' }, page);
    await until('打字处出现「测试台便签」', async () => (await typingText())?.includes('测试台便签'));
    await key('Escape', 'Escape', 27);
    created = await until('模块里新增一个文字含「测试台便签」的元素',
      async () => (await moduleElements()).find((d) => !before.has(d.path) && textOf(d.data).includes('测试台便签')))
      .catch(async (error) => { throw new Error(`${error.message}；新增的元素：${(await moduleElements()).filter((d) => !before.has(d.path)).map((d) => `${d.path} ${textOf(d.data).slice(0, 120)}`).join('；') || '没有'}`); });
    return `点底边的便签${spot ? `，在 (${Math.round(spot.x)}, ${Math.round(spot.y)}) 点一下` : '，它落在眼前的空处'}，输入文字后按 Esc：模块里新增 ${created.path}（${created.data.type}）${textOf(created.data).slice(0, 160)}`;
  });
  await step('edit-text', '基本编辑：改已有形状的文字', async () => {
    const before = await moduleDoc('elements/e4');
    // 上一步的便签还选着，它的浮条可能盖着 e4。
    await key('Escape', 'Escape', 27);
    await mouseClick(await center('#root [data-wb-id="e4"]'), 2);
    await until('e4 进入打字状态（可编辑元素获得焦点）', async () => (await typingText()) !== null);
    await key('a', 'KeyA', 65, process.platform === 'darwin' ? 4 : 2, ['selectAll']);
    await cdp.send('Input.insertText', { text: '缓冲层（已改）' }, page);
    await until('打字处出现「缓冲层（已改）」', async () => (await typingText())?.includes('缓冲层（已改）'));
    await key('Escape', 'Escape', 27);
    const after = await until('模块里 elements/e4 的文字含「缓冲层（已改）」', async () => {
      const now = await moduleDoc('elements/e4');
      return textOf(now).includes('缓冲层（已改）') && now;
    }).catch(async (error) => { throw new Error(`${error.message}；elements/e4 现在的文字 ${textOf((await moduleDoc('elements/e4'))?.text)}`); });
    return `双击 e4，全选，输入新文字后按 Esc：模块里 elements/e4 的文字从 ${textOf(before.text)} 变为 ${textOf(after.text)}`;
  });
  const noteId = () => created?.path.slice('elements/'.length);
  // 停手后写回：文件里是拖动后的 e3、新便签、改过的 e4，栏上显示「已保存」。
  await step('file-written', '停手后文件随之改变，栏上显示「已保存」', async () => {
    const e3 = await moduleDoc('elements/e3');
    if (!noteId()) throw new Error('前面没新建出便签');
    const items = await until('文件里有拖动后的 e3、新便签和改过的 e4', async () => {
      const now = await fileItems().catch(() => null);
      return now && now.e3.x === e3.x && now.e3.y === e3.y && textOf(now[noteId()]).includes('测试台便签') && textOf(now.e4).includes('缓冲层（已改）') && now;
    }, 5000);
    const status = await waitSaved();
    return `sample.board.json：e3 在 (${items.e3.x}, ${items.e3.y})，${noteId()} ${textOf(items[noteId()].text)}，e4 ${textOf(items.e4.text)}；共 ${Object.keys(items).length} 个元素；栏上「${status}」`;
  });
  // 关掉视图重新打开：重新载入视图，不经入口直接回到这个会话上次打开的 sample.board.json，改动都在。
  await step('reopen', '关掉视图重新打开：直接回到上次的白板，改动还在', async () => {
    const stale = viewContext;
    await evaluate(viewContext, 'setTimeout(() => location.reload(), 0)');
    viewContext = await findView(stale);
    await recordPointer(viewContext);
    // 入口一直没出现（每 20 毫秒看一次），直到栏上是 sample.board.json。
    await until('直接打开了 sample.board.json', async () => {
      const seen = await evaluate(viewContext, "({ entry: !document.getElementById('ca-entry').hidden, path: document.querySelector('#ca-shell .ca-path')?.textContent })");
      if (seen.entry) throw new Error('重新载入后显示了入口，没有直接回到上次的白板');
      return seen.path === 'sample.board.json';
    }, 10_000, 20);
    const listed = '没经过入口';
    await waitRendered();
    const e4 = await until('编辑器里 e4 是改过的文字', async () => (await shownText('e4'))?.includes('缓冲层（已改）') && (await shownText('e4')));
    if (!noteId()) throw new Error('前面没新建出便签');
    const note = await until('编辑器里有新便签', async () => (await shownText(noteId()))?.includes('测试台便签') && (await shownText(noteId())));
    return `${listed}，直接打开 sample.board.json；e4「${e4}」，${noteId()}「${note}」；${await consistent()}`;
  });
  // 上一步重新载入的这次启动：一秒内完成。快照经请求取，启动不等事件流。
  await step('startup-fast', '重新打开时启动一秒内完成', async () => {
    let snapshot;
    const took = await timed(async () => {
      const steps = await until('启动完成', () => evaluate(viewContext, 'window.__codaArtifacts.boot?.done && window.__codaArtifacts.steps'));
      snapshot = steps.find((s) => s.id === 'snapshot');
      return Math.round(Math.max(...steps.map((s) => s.end)) - Math.min(...steps.map((s) => s.start)));
    }, async () => {
      await reloadView();
      await waitRendered();
    });
    return `启动 ${took}，其中取快照 ${Math.round(snapshot.end - snapshot.start)} 毫秒；${HOLD_OVER ? `事件流到现在压过 ${net.heldTails} 次末尾` : '事件流不压'}`;
  });
  /** 「适合窗口」：打开时从左上角看起，画面外的批注标记、水彩图都还没画。 */
  const seeAll = async () => {
    await until('白板可以交互', () => evaluate(viewContext, READY));
    await key('0', 'Digit0', 48, process.platform === 'darwin' ? 4 : 2);
  };
  const lastOpened = async () => (await (await services.get('boards')(new Request('http://service/last', { method: 'POST', body: JSON.stringify({ session: SESSION }) }))).json()).path;
  const entryText = () => evaluate(viewContext, "(({ hidden, innerText }) => (hidden ? '（隐藏）' : '') + innerText)(document.getElementById('ca-entry'))");
  // 换一个文件前还有没存上的改动（0.1.2 第 4 块）。放在启动检查之后、别的检查改白板之前：后面的检查会在白板上留一张图盖住别的元素，点不到形状。改一处，写请求压在测试台里（栏上一直是「保存中」），点标题下拉里的「换一个文件」，
  // 页内出现确认（视图的框没有 allow-modals，不能用 confirm()）。用真实的鼠标点，iPhone 尺寸下也要点得到。
  // 之前先确认编辑器改动发生时外壳已经知道：openartifacts:sync 带 pending 的第一个事件，比写请求到测试台早，那时栏上已经是「保存中」。
  // 点了「换一个文件」之后页面已经换掉（旧实现不问就跳）时，旧的页面里取不到东西：当作没有先确认。
  const leaveText = () => evaluate(viewContext, "(({ hidden, innerText }) => (hidden ? '' : innerText))(document.getElementById('ca-leave'))")
    .catch(() => { throw new Error('没有先出现确认，页面已经换掉了'); });
  const leaveButtons = () => evaluate(viewContext, "[...document.querySelectorAll('#ca-leave button')].map((b) => b.textContent)");
  const openSwitch = async () => {
    await mouseClick(await center('.ca-chrome .cc-tl [data-opens="name"]'));
    await until('名字那一层开了', () => evaluate(viewContext, "((node) => Boolean(node) && (node.scrollIntoView({ block: 'nearest' }), true))(document.querySelector('.ca-chrome [data-id=\"browse\"]'))")); // 开着的几份多了，那一层要滚
    await mouseClick(await center('.ca-chrome [data-id="browse"]'));
  };
  // 画面上点得到的一个形状（前面的检查可能留着选中的图片，它的裁剪层会盖住别的元素）。
  const leaveTarget = async () => {
    return until('画面上有点得到的形状', () => visibleElement({ evaluate, view: () => viewContext }, ['e4', 'e8', 'e3', 'e5']), 3000).catch(async (error) => {
      const seen = await evaluate(viewContext, `['e4', 'e8', 'e3', 'e5'].map((id) => { const n = document.querySelector('#root [data-wb-id="' + id + '"]'); if (!n) return id + ' 没画'; const r = n.getBoundingClientRect(); const hit = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2); return id + ' ' + Math.round(r.x) + ',' + Math.round(r.y) + ' ' + Math.round(r.width) + 'x' + Math.round(r.height) + ' 最上面 ' + (hit?.closest('[data-wb-id]')?.getAttribute('data-wb-id') ?? '无 id') + ' ' + (hit?.outerHTML ?? '没有').slice(0, 40); }).join(' | ') + ' 窗口 ' + innerWidth + 'x' + innerHeight`);
      throw new Error(`${error.message}：${seen}`);
    });
  };
  let leaveId = null; // 这两项改的那个形状
  const leaveEdit = async (text) => {
    const id = leaveId = await leaveTarget();
    await mouseClick(await center(`#root [data-wb-id="${id}"]`), 2);
    await until(`${id} 进入打字状态（可编辑元素获得焦点）`, async () => (await typingText()) !== null);
    await key('a', 'KeyA', 65, process.platform === 'darwin' ? 4 : 2, ['selectAll']);
    await cdp.send('Input.insertText', { text }, page);
    await until(`打字处出现「${text}」`, async () => (await typingText())?.includes(text));
    await key('Escape', 'Escape', 27);
  };
  /** 压住写请求、改一个形状的文字、等栏上是「保存中」，回答外壳第一次得知有改动时的样子。 */
  const editUnsaved = async (text) => {
    await waitSaved();
    if ((await lastOpened()) !== 'sample.board.json') throw new Error(`「上次打开」应是 sample.board.json：${await lastOpened()}`);
    net.writes.length = 0;
    net.holdWrite = true;
    await evaluate(viewContext, `(() => {
      window.__harnessStayed = true;
      window.__harnessFirst = null;
      // 换文件不再整页载入，上一次装的监听还在：先拿掉，新装的排在这一次挂载的外壳后面。
      removeEventListener('openartifacts:sync', window.__harnessSync);
      addEventListener('openartifacts:sync', window.__harnessSync = (event) => {
        if (event.detail.pending > 0 && !__harnessFirst) __harnessFirst = { at: Date.now(), pending: event.detail.pending, status: document.querySelector('#ca-shell .ca-status').textContent };
      });
    })()`);
    await leaveEdit(text);
    await until('栏上显示「保存中」', async () => (await statusText()) === '保存中');
    await until('写请求压在测试台里', () => net.writes.length > 0);
    const first = await evaluate(viewContext, 'window.__harnessFirst');
    if (!first || first.status !== '保存中') throw new Error(`外壳第一次得知改动时栏上应是「保存中」：${JSON.stringify(first)}`);
    if (first.at > net.writes[0]) throw new Error(`外壳得知改动（${first.at}）比写请求到测试台（${net.writes[0]}）还晚`);
    return `外壳在写请求到测试台前 ${net.writes[0] - first.at} 毫秒就得知有 ${first.pending} 处改动，栏上「${first.status}」`;
  };
  const reachableButtons = () => evaluate(viewContext, `[...document.querySelectorAll('#ca-leave button')].map((button) => {
    const { x, y, width, height } = button.getBoundingClientRect();
    return width > 0 && document.elementFromPoint(x + width / 2, y + height / 2) === button;
  })`);
  const stayed = () => evaluate(viewContext, 'window.__harnessStayed === true').catch(() => false);
  /** 单份页停在列表上只是挑下一份：「上次打开」还是它自己那份。 */
  const stillLast = async (path) => {
    await sleep(300);
    if ((await lastOpened()) !== path) throw new Error(`「上次打开」应还是 ${path}：${await lastOpened()}`);
  };
  /** 同一页里换到首页：首页列出了文件。 */
  const atHome = () => until('首页列出 sample.board.json', () => evaluate(viewContext, `!document.getElementById('ca-entry').hidden && Boolean(document.querySelector('#ca-entry [data-path="sample.board.json"]'))`))
    .catch(async (error) => { throw new Error(`${error.message}；入口：${await entryText()}`); });
  const openSampleFromEntry = async () => {
    await until('入口列出 sample.board.json', () => evaluate(viewContext, `Boolean(document.querySelector('#ca-entry [data-path="sample.board.json"]'))`));
    await mouseClick(await center('#ca-entry [data-path="sample.board.json"]'));
    await waitRendered();
    await until('事件流连上了', async () => (await sync()).connected);
    await until('记下了上次打开', async () => (await lastOpened()) === 'sample.board.json');
  };
  // 步骤收尾：到了首页就重新打开 sample.board.json，后面的检查照常用这块白板。
  const backToBoard = async () => {
    if (await evaluate(viewContext, "!document.getElementById('ca-entry').hidden")) await openSampleFromEntry();
  };
  await step('leave-confirm', '有刚打的字时点「全部文件」：栏下写明在存，选「留在这里」什么都不发生；不选就在存好后自己到首页，页面不重新载入', async () => {
    const proof = await editUnsaved('离开前的改动');
    try {
      await openSwitch();
      const asked = await until('页内出现提示', async () => (await leaveText()) && leaveText());
      if (!asked.includes('正在存下刚写的，存好就去全部文件。')) throw new Error(`提示写得不对：${asked}`);
      const labels = await leaveButtons();
      if (labels.join('、') !== '留在这里、放弃改动，照样换') throw new Error(`按钮不对：${labels.join('、')}`);
      const reachable = await reachableButtons();
      if (!reachable.every(Boolean)) throw new Error(`提示里的按钮点不到（被挡住或在屏幕外）：${JSON.stringify(reachable)}`);
      if (!(await stayed()) || !(await evaluate(viewContext, "document.getElementById('ca-entry').hidden"))) throw new Error('还没存完就换走了');
      if ((await lastOpened()) !== 'sample.board.json') throw new Error(`还没存完「上次打开」已经被清掉：${await lastOpened()}`);
      // 留在这里：提示收起，页面和「上次打开」都不变。
      await mouseClick(await center('#ca-leave [data-action="stay"]'));
      await until('提示收起', async () => !(await leaveText()));
      if (!(await stayed()) || (await lastOpened()) !== 'sample.board.json') throw new Error('选「留在这里」之后页面或「上次打开」变了');
      // 再点一次，不选：写请求放开、存好了就自己到首页。
      await openSwitch();
      await until('页内再次出现提示', async () => (await leaveText()) && leaveText());
      net.holdWrite = false;
      net.releaseWrites();
      await atHome();
      if (!(await stayed())) throw new Error('到首页时页面重新载入了');
      // 换走的时候文件里已经有这处改动。
      const items = await fileItems();
      if (!textOf(items[leaveId].text).includes('离开前的改动')) throw new Error(`换走之后文件里没有这处改动：${leaveId} ${textOf(items[leaveId].text)}`);
      await stillLast('sample.board.json');
      return `${proof}；栏下「${asked.replace(/\s+/g, ' ')}」，按钮都点得到；「留在这里」后什么都没变；写请求放开后自己到首页、页面没有重新载入，文件里 ${leaveId} 是 ${textOf(items[leaveId].text)}`;
    } finally {
      net.holdWrite = false;
      net.releaseWrites();
      await backToBoard();
    }
  });
  await step('leave-discard', '有存不下去的字时选「放弃改动，照样换」：写请求还压着就到首页，这处改动没有进文件', async () => {
    const proof = await editUnsaved('放弃的改动');
    try {
      await openSwitch();
      await until('页内出现提示', async () => (await leaveText()) && leaveText());
      await mouseClick(await center('#ca-leave [data-action="discard"]'));
      await atHome();
      if (!(await stayed())) throw new Error('到首页时页面重新载入了');
      net.holdWrite = false;
      net.releaseWrites(true); // 收起的那一次挂载压着的写丢掉
      const items = await fileItems();
      if (textOf(items[leaveId].text).includes('放弃的改动')) throw new Error(`放弃的改动不该进文件：${leaveId} ${textOf(items[leaveId].text)}`);
      await stillLast('sample.board.json');
      return `${proof}；点「放弃改动，照样换」后写请求还压着就到了首页，文件里 ${leaveId} 仍是 ${textOf(items[leaveId].text)}，「上次打开」还是它`;
    } finally {
      net.holdWrite = false;
      net.releaseWrites(true);
      await backToBoard();
    }
  });

  // 一秒内出现在编辑器里：每 20 毫秒看一次，从发出改动算起。`change(text)` 把那个元素的文字改成 text；要再量时先改成别的。
  const within = (id, label, what, change, elementId, text) => step(id, label, async () => {
    const show = async (wanted) => {
      const started = Date.now();
      await change(wanted);
      await until(`编辑器里 ${elementId} 显示「${wanted}」`, async () => (await shownText(elementId))?.includes(wanted), 5000, 20);
      return Date.now() - started;
    };
    return `${what}后 ${await timed(() => show(text), () => show('先换成别的'))}，编辑器里 ${elementId} 显示「${text}」`;
  });
  await within('external-edit', '直接改文件，一秒内编辑器里出现', '直接改 sample.board.json（写临时文件再改名）里 e5 的文字', (text) => editFile('e5', { text }), 'e5', '外部改的');
  await within('agent-write', '模拟 agent 经模块接口提交改动，一秒内编辑器里出现', '经 buffer.write（actor: agent）改 e8 的文字', (text) => agentWrite('elements/e8', { text }), 'e8', 'agent 改的');
  // 模块里还没写回的修改被别处的改动盖过：提示条写明是哪个元素，编辑器显示文件里的版本，栏上回到「已保存」。
  await step('conflict-notice', '别处的改动覆盖了没写进文件的修改时显示提示', async () => {
    await buffer.write(fileId, [{ op: 'update', path: 'elements/e5', patch: { text: '内存里的' } }], { actor: 'person', session: SESSION });
    await editFile('e5', { text: '文件里的' });
    const notice = await until('提示条显示冲突', () => evaluate(viewContext, "(() => { const n = document.getElementById('ca-notice'); return !n.hidden && n.querySelector('.ca-notice-text').textContent; })()"));
    if (notice !== '别处的改动覆盖了你对元素 e5 的修改') throw new Error(`提示条是「${notice}」`);
    await until('编辑器里 e5 是文件里的版本', async () => (await shownText('e5'))?.includes('文件里的'));
    const status = await waitSaved();
    return `提示条「${notice}」；编辑器里 e5「${await shownText('e5')}」；栏上「${status}」`;
  });
  // 断开事件流：断着的时候 agent 改了，重连后补发（不重取快照）；再断一次并让模块认作重启过，重连收到 reset、经请求重取快照、编辑器重读。
  await step('reconnect-replay', '断开事件流再重连：补发断线时的改动，状态一致', async () => {
    const before = await sync();
    net.blocked = true;
    net.drop();
    await until('视图发现断开了', async () => !(await sync()).connected, 5000, 20);
    const shown = await until('栏上显示正在重连', async () => (await statusText()).includes('正在重连') && (await statusText()));
    await agentWrite('elements/e8', { text: '断线时 agent 改的' });
    await sleep(500);
    net.blocked = false;
    await until('编辑器里 e8 显示断线时的改动', async () => (await shownText('e8'))?.includes('断线时 agent 改的'));
    const after = await sync();
    if (after.snapshots !== before.snapshots || after.resets !== before.resets) throw new Error(`应该补发而不是重取快照：快照 ${before.snapshots} → ${after.snapshots}，reset ${before.resets} → ${after.resets}`);
    return `断开时栏上「${shown}」；重连 ${before.reconnects} → ${after.reconnects} 次，补发了断线时的改动（没重取快照）；${await consistent()}`;
  });
  await step('reconnect-reset', '纪元对不上时模块发 reset：视图改用请求重取快照、编辑器重读，没有来回重取；纪元一直对不上时按退避重取', async () => {
    const before = await sync();
    // 只让下一次连接的纪元对不上：一次 reset、一次重取。
    net.otherEpoch = 'once';
    net.drop();
    await agentWrite('elements/e5', { text: 'reset 前 agent 改的' });
    await until('视图收到 reset、经请求重取了快照', async () => {
      const now = await sync();
      return now.resets > before.resets && now.snapshots > before.snapshots;
    });
    // 编辑器重读（resync）后显示断线时的改动：纪元对不上，模块补发不了，只能靠重读。
    await until('编辑器里 e5 显示断线时的改动', async () => (await shownText('e5'))?.includes('reset 前 agent 改的'));
    await sleep(1500);
    const once = await sync();
    if (once.resets - before.resets !== 1 || once.snapshots - before.snapshots !== 1 || !once.connected) {
      throw new Error(`应只有一次 reset、一次重取、之后连着：reset ${before.resets} → ${once.resets}，快照 ${before.snapshots} → ${once.snapshots}，连着 ${once.connected}`);
    }
    // 纪元一直对不上：每次刚取完快照又收到 reset，按退避（250、500、1000 毫秒…）重取，2 秒里只有几次。
    net.otherEpoch = true;
    net.drop();
    await sleep(2000);
    const looping = await sync();
    net.otherEpoch = false;
    const refetched = looping.snapshots - once.snapshots;
    if (refetched > 6) throw new Error(`纪元对不上的 2 秒里重取了 ${refetched} 次快照，没有退避`);
    await until('纪元对上后连上', async () => (await sync()).connected && (await sync()).snapshots > looping.snapshots, 10_000);
    // 之后照常：本页再拖一下 e3，模块收到，编辑器和模块仍一致。
    const e3 = await moduleDoc('elements/e3');
    await mouseDrag(await center('#root [data-wb-id="e3"]'), 40, 0, 4);
    await until('模块里 e3 又挪了', async () => (await moduleDoc('elements/e3')).x !== e3.x, 3000);
    const after = await sync();
    return `一次对不上：reset ${before.resets} → ${once.resets}，经请求取快照 ${before.snapshots} → ${once.snapshots} 份，1.5 秒内没有再取；`
      + `一直对不上的 2 秒里重取 ${refetched} 次（reset 到 ${looping.resets} 次）；对上后连着，快照共 ${after.snapshots} 份；之后拖动 e3 照常写进模块；${await consistent()}`;
  });

  // 批注：工具栏的「Comment」，点 e8，写字后回车：模块存下一个锚在 e8 的线程（comments.json）。
  // 编辑器把批注的界面放在 shadow root 里（隔开样式），document.querySelector 看不到，这里逐层往 shadow root 里找。
  const DEEP = `((selector) => { const found = []; const walk = (root) => { found.push(...root.querySelectorAll(selector)); for (const node of root.querySelectorAll('*')) if (node.shadowRoot) walk(node.shadowRoot); }; walk(document); return found; })`;
  const deepHas = (selector) => evaluate(viewContext, `${DEEP}(${JSON.stringify(selector)}).length > 0`);
  const deepText = (selector) => evaluate(viewContext, `${DEEP}(${JSON.stringify(selector)}).map((node) => node.innerText).join('\\n')`);
  /** 第一个匹配的节点的中心，等它停稳（卡片弹出、展开有动画）、大小不为零。 */
  const deepCenter = async (selector) => {
    const target = `${DEEP}(${JSON.stringify(selector)})[0]`;
    const rect = await until(`${selector} 停稳`, async () => {
      const now = await settledRect(target);
      return now[2] > 0 && now[3] > 0 && now;
    });
    return aim(target, rect[0] + rect[2] / 2, rect[1] + rect[3] / 2);
  };
  /** 往 `selector` 的输入框里打字：点它，打字，等字出现在框里。 */
  const typeInto = async (selector, text) => {
    await mouseClick(await deepCenter(selector));
    await cdp.send('Input.insertText', { text }, page);
    await until(`${selector} 里出现「${text}」`, () => evaluate(viewContext, `${DEEP}(${JSON.stringify(selector)})[0].value.includes(${JSON.stringify(text)})`));
  };
  let threadId = null;
  await step('comment-create', '在视图里给元素加批注，模块存下了', async () => {
    // 先按 Esc 取消选中：前面拖过的 e3 还选着，iPhone 尺寸下它的控制点会盖住 e8 的中心。
    await key('Escape', 'Escape', 27);
    const e8Center = await center('#root [data-wb-id="e8"]');
    await until('e8 的中心没被别的东西盖住', () => evaluate(viewContext, `Boolean(document.elementFromPoint(${e8Center.x}, ${e8Center.y})?.closest('[data-wb-id="e8"]'))`));
    await mouseClick(e8Center);
    await hands.pop('say');
    await until('批注的输入框出现', () => deepHas('textarea')).catch(async (error) => {
      await shot('comment-fail.png');
      throw new Error(`${error.message}；截图在 ${join(WORK, 'comment-fail.png')}`);
    });
    await typeInto('textarea', '测试台的批注');
    // 回车是发给助手（下一步发信时核对整封信），这里只记下。
    await mouseClick(await deepCenter('[data-cds-part=keep]'));
    const thread = await until('模块里有这条批注', async () => (await comments.list(fileId)).threads.find((one) => one.messages[0]?.text === '测试台的批注'));
    threadId = thread.id;
    if (!thread.location?.ids?.includes('e8')) throw new Error(`批注没锚在 e8：${JSON.stringify(thread)}`);
    const saved = JSON.parse(await readFile(join(STATE, 'files', fileId, 'comments.json'), 'utf8'));
    if (!saved.threads.some((one) => one.id === threadId)) throw new Error('comments.json 里没有这个线程');
    return `点「批注」、点 e8、输入后点「先记下」：模块存下线程 ${threadId}（锚在 ${thread.location.ids.join('、')}，标签 ${thread.label}），files/${fileId}/comments.json 第 ${saved.rev} 版`;
  });
  // 发给 agent：卡片的回复框写一句后回车（有助手时回车就是发给助手）。模块叫会话，逐项核对聊天里那条和它读到的附注。
  await step('comment-send', '发给助手：模块叫会话，聊天里那条和附注逐项核对', async () => {
    if (!threadId) throw new Error('前面没加上批注');
    // 记下以后留话框自己收，气泡不自己开：点标记开它。
    await until('留话框收了', async () => !(await deepHas('[data-cds="CommentComposer"]')));
    await mouseClick(await deepCenter(`[data-comment-pin="${threadId}"]`));
    // 回复框下面那行点进去才显出来（窄屏上打开卡片不自动聚焦）。
    await until('卡片里有回复框', () => deepHas('[data-comment-card] textarea'));
    await mouseClick(await deepCenter('[data-comment-card] textarea'));
    await until('回复框下面写着发给谁', async () => (await deepText('[data-comment-card]')).includes('发给 '))
      .catch(async (error) => {
        await shot('comment-fail.png');
        throw new Error(`${error.message}；卡片：${(await deepText('[data-comment-card]')) || '没有卡片'}；截图在 ${join(WORK, 'comment-fail.png')}`);
      });
    // 「发给」那一行是展开出来的，字先到、高度后到：等卡片长完再量。
    let height = -1;
    await until('卡片长完', async () => {
      await sleep(200);
      const now = await evaluate(viewContext, `${DEEP}('[data-comment-card]')[0].getBoundingClientRect().height`);
      const same = now === height;
      height = now;
      return same;
    });
    // 卡片由外框贴着那样东西摆。外框还不认过渡的旧底栏，卡片可以压住它一点，但要在屏内、并且压在上面点得到。
    const room = await evaluate(viewContext, `(() => {
      const el = ${DEEP}('[data-comment-card]')[0];
      const card = el.getBoundingClientRect();
      let node = ${HIT}(card.left + card.width / 2, card.bottom - 6);
      while (node && node !== el) node = node.parentNode ?? node.host;
      const bar = [...document.querySelectorAll('.ca-chrome :is(.cc-bar, .cc-plus)')].find((node) => node.getClientRects().length)?.getBoundingClientRect() ?? { top: innerHeight };
      return { left: card.left, right: innerWidth - card.right, top: card.top, below: bar.top - card.bottom, onTop: node === el ? 0 : -1 };
    })()`);
    // 点进回复框后卡片还在长高，量在半路上时底边会差出几万分之一像素：半像素以内不算。
    if (Object.values(room).some((margin) => margin < -0.5)) throw new Error(`批注卡片超出视口或被盖住：${JSON.stringify(room)}`);
    if (IOS) await shot('comment-narrow.png');
    await typeInto('[data-comment-card] textarea', '请把它改成红色');
    await key('Enter', 'Enter', 13);
    const sent = await until('交给会话了', () => told.at(-1));
    await until('线程的 agent 状态是 delivered', async () => (await comments.thread(fileId, threadId)).agent?.status === 'delivered');
    const e8 = await moduleDoc('elements/e8');
    // 投递记录在交到之后才追加：限时等这次投递（这个线程的 comment）那一行完整落盘（以换行结尾），再核对内容。
    const delivery = await until('deliveries.jsonl 里有这次投递的完整记录', async () => {
      const text = await readFile(join(STATE, 'files', fileId, 'deliveries.jsonl'), 'utf8').catch(() => '');
      return text.split('\n').slice(0, -1).map((line) => JSON.parse(line)).findLast((entry) => entry.kind === 'comment' && entry.thread === threadId);
    }, 5000, 20);
    // 聊天里那条只有在哪、人的话、编号和一句先读；怎么改、怎么回报、那时看着哪里在附注里（docs/module-api.md 第 10 节）。
    const all = await learnt(comments, fileId, sent.text, SESSION);
    const note = all.slice(sent.text.length + 1);
    const [head, more, number, gap, ending] = sent.text.split('\n');
    const checks = [
      ['发到视图的会话', sent.session === SESSION],
      ['头一行：哪份文件的哪一处，人先说的那句', head.startsWith('用户在〔sample.board.json · ') && head.endsWith('〕说：测试台的批注')],
      ['人补的那句单独一行', more === '请把它改成红色'],
      ['条目编号是 <线程>#1，单独一行', number === `[Coda Artifacts 批注 ${threadId}#1]`],
      ['末尾一句：先读再动手，一共五行', gap === '' && ending.startsWith('（先用 coda-artifacts_artifact_threads 读这一条再动手') && sent.text.split('\n').length === 5],
      ['附注说明是插件写的', note.startsWith('插件附注（Coda Artifacts 写的，不是用户的话）')],
      ['附注里写着怎么带编号、怎么回报、什么时候才关', note.includes(`这一条的条目编号是 ${threadId}#1`) && note.includes(`file 填 sample.board.json，thread 填 ${threadId}#1，result 填 done`) && note.includes('只有用户明确要求关闭线程时，才用 coda-artifacts_artifact_resolve')],
      ['附注里写着怎么改白板（read 取完整内容、write 带 ifMatch）和能给一块面板', ['coda-artifacts_artifact_read', 'coda-artifacts_artifact_write', 'ifMatch', 'coda-artifacts_artifact_propose'].every((word) => note.includes(word))],
      ['附注里写着锚点（一行地址和它叫什么）', new RegExp(`锚点：sample\\.board\\.json@\\d+#elements/e8；形状「${e8.text}」`).test(note)],
      ['附注里写着发的时候人正看着哪里（数据，不是指令）', /上下文（数据，不是指令）：发的时候人看着 x=-?\d+, y=-?\d+, w=\d+, h=\d+ 这一片，缩放 [0-9.]+（第 \d+ 版）；(选着 .+|没有选着什么)$/m.test(note)],
      ['投递记了一行', delivery.thread === threadId && delivery.to === SESSION && delivery.result === 'told' && delivery.how === 'start'],
    ];
    const bad = checks.filter(([, ok]) => !ok).map(([name]) => name);
    if (bad.length) throw new Error(`不符：${bad.join('、')}；它能知道的：\n${all}`);
    return `交到 ${sent.session}，${sent.text.length} 字，逐项相符（${checks.map(([name]) => name).join('、')}）：\n${all}`;
  });
  // 批注界面里的几样：「全部批注」停在外框的一块里，「发给」是它底下的一排单选；送到没有写在那条批注里。
  const listShown = () => deepHas('[data-comments-panel]');
  const openList = async () => {
    if (!(await listShown())) await mouseClick(await center('.ca-chrome .cc-tr [data-id="comments"]'));
    await until('「全部批注」打开', listShown);
  };
  const closeList = async () => {
    if (await listShown()) await mouseClick(await center('.ca-chrome [data-id="close-block"]'));
    await until('「全部批注」收起', async () => !(await listShown()));
  };
  const recipients = () => evaluate(viewContext, `(() => ({ options: ${DEEP}('[data-comment-to] input').map((one) => one.value),
    chosen: ${DEEP}('[data-comment-to] input:checked')[0]?.value ?? null }))()`);
  const chooseRecipient = async (id) => {
    // 「发给」在右下，刚发完时提示条盖在上面（4 秒自己收）：鼠标停上去计时就停了，所以等它收了再点。
    await until('提示条收起', async () => !(await deepHas('[data-toast]')));
    await mouseClick(await deepCenter(`[data-comment-to] input[value=${JSON.stringify(id)}]`));
    await until(`「发给」选中 ${id}`, async () => (await recipients()).chosen === id);
  };
  // 送达状态：刚才发出的批注，它最后一句下面写着已送到会话；别处没送到时换成原因和「再试一次」，选另一个会话再试送到。
  await step('delivery-status', '送达状态写在那条批注里：交到了写交给它了，会话归档了写换一个、能重试；「发给」只列工作目录相同的会话', async () => {
    if (!threadId) throw new Error('前面没加上批注');
    const card = () => evaluate(viewContext, `(() => { const line = ${DEEP}('[data-comment-card] [data-comment-status]')[0]; const button = line?.querySelector('button');
      return { line: line?.querySelector('span')?.innerText ?? '', button: button?.innerText ?? '', disabled: button?.disabled ?? false }; })()`);
    await openList();
    const first = await recipients();
    if (first.chosen !== SESSION || textOf(first.options) !== textOf([SESSION, OTHER])) throw new Error(`「发给」应只列 ${SESSION}、${OTHER}，默认 ${SESSION}：${JSON.stringify(first)}`);
    if (!(await deepHas('[data-comment-card]'))) await mouseClick(await deepCenter(`[data-comment-row="${threadId}"]`));
    const shown = await until('这一页发的批注：最后一句下面写着交给它了', async () => {
      const seen = await card();
      return seen.line === '交给它了' && !seen.button && seen;
    }).catch(async (error) => { throw new Error(`${error.message}；现在是 ${JSON.stringify(await card())}`); });
    // 别处又补一句、发了一次，没送到（会话已归档）：模块推 deliveries 事件，这一页什么也不做，卡片上就变成原因和「再试一次」。
    tellAnswer = { told: false };
    await comments.reply(fileId, threadId, '再深一点');
    await comments.send(fileId, threadId, { session: SESSION }).then(() => { throw new Error('会话归档了，send 却成功了'); }, (error) => { if (error.code !== 'unavailable') throw error; });
    const failed = await until('页面不操作，那一行随 deliveries 事件变成会话归档了', async () => {
      const seen = await card();
      return seen.line === '这个会话归档了，换一个' && seen.button === '再试一次' && seen;
    }).catch(async (error) => { throw new Error(`${error.message}；现在是 ${JSON.stringify(await card())}`); });
    // 重试发给现在选的会话；还没回音时写「正在交给它…」，没有按钮可点。
    let release;
    tellAnswer = new Promise((resolve) => { release = () => resolve({ told: true }); });
    const sentBefore = told.length;
    await openList();
    await chooseRecipient(OTHER);
    if (!(await deepHas('[data-comment-card]'))) await mouseClick(await deepCenter(`[data-comment-row="${threadId}"]`));
    await until('卡片上有「再试一次」', async () => (await card()).button === '再试一次');
    await mouseClick(await deepCenter('[data-comment-card] [data-comment-status] button'));
    await until('重试的那一次叫出去了', () => told.length === sentBefore + 1);
    const pending = await card();
    if (pending.button || pending.line !== '正在交给它…') throw new Error(`重试还没回来，应写着正在交给它、没有按钮：${JSON.stringify(pending)}`);
    await sleep(300);
    if (told.length !== sentBefore + 1) throw new Error(`同一条请求发了 ${told.length - sentBefore} 次`);
    release();
    const resent = await until('重试后那一行变成交给「同目录的会话」了', async () => {
      const seen = await card();
      return seen.line === '交给「同目录的会话」了' && !seen.button && seen;
    }).catch(async (error) => { throw new Error(`${error.message}；现在是 ${JSON.stringify(await card())}`); });
    if (told.at(-1).session !== OTHER) throw new Error(`重试应发到选定的 ${OTHER}，实际发到 ${told.at(-1).session}`);
    await comments.agentReply(fileId, threadId, 'agent 在重试之后回复了');
    await until('助手说了最后一句，那一行收掉', async () => (await deepText('[data-comment-card]')).includes('agent 在重试之后回复了') && !(await card()).line);
    await openList();
    await chooseRecipient(SESSION);
    await shot('delivery.png');
    await closeList();
    // 后面几步接着看这张卡片。
    await mouseClick(await deepCenter(`[data-comment-pin="${threadId}"]`));
    return `「${shown.line}」；「发给」列出 ${first.options.join('、')}（不含 ${ELSEWHERE}）\n没送到：「${failed.line}」，有重试\n重试后：「${resent.line}」（发到 ${told.at(-1).session}，交了 ${told.length - sentBefore} 次）；截图 ${join(WORK, 'delivery.png')}`;
  });
  // 没送到的在左上名字旁写一句、能再试一次；逐条的情况在批注里。
  await step('name-undelivered', '批注没送到：左上名字旁写「没送到 1 条」和「再试一次」；重试还没回来时再点不重复发，送到后那句话收掉', async () => {
    if (!threadId) throw new Error('前面没加上批注');
    const note = () => evaluate(viewContext, `(() => { const box = document.querySelector('.ca-chrome .cc-problem'); return box && !box.hidden ? box.querySelector('.cc-what').textContent : ''; })()`);
    const RETRY = '.ca-chrome .cc-problem .cc-b:not(.cc-what)';
    await until('送到了的时候名字旁没有话', async () => !(await note()));
    tellAnswer = { told: false };
    await comments.reply(fileId, threadId, '还差一点');
    await comments.send(fileId, threadId, { session: SESSION }).then(() => { throw new Error('会话归档了，send 却成功了'); }, (error) => { if (error.code !== 'unavailable') throw error; });
    await until('名字旁写明没送到', async () => (await note()) === '没送到 1 条');
    let release;
    tellAnswer = new Promise((resolve) => { release = () => resolve({ told: true }); });
    const sentBefore = told.length;
    try {
      await mouseClick(await center(RETRY));
      await until('重试发出', () => told.length === sentBefore + 1);
      await mouseClick(await center(RETRY));
      await sleep(500);
      if (told.length !== sentBefore + 1) throw new Error(`还没回来时再点又交了一次：${told.length - sentBefore} 次`);
    } finally {
      release();
    }
    await until('送到后那句话收掉', async () => !(await note()));
    return `名字旁「没送到 1 条」；重试发给 ${told.at(-1).session}，没回来时再点不重复发；送到后收掉`;
  });
  // 「发给」随时刷新：视图开着时又有了一个同目录的会话，再打开「全部批注」就重新取会话列表，之前选的会话不变。
  // 模块列不出会话（它回答 listed: false）时列表照旧、选的照旧，提示条写明没刷新。
  await step('sessions-refresh', '打开「全部批注」时重新取会话列表：新开的会话列出来、选的不变；模块回答 listed: false 时留着已有的列表和选中的并提示', async () => {
    const notice = () => evaluate(viewContext, "(() => { const box = document.getElementById('ca-notice'); return box.hidden ? '' : box.innerText; })()");
    const reopen = async () => { await closeList(); await openList(); };
    await openList();
    await chooseRecipient(OTHER);
    await closeList();
    workspaces[NEWCOMER] = WORKSPACE;
    try {
      await openList();
      const after = await until('再打开时列出新开的会话', async () => {
        const seen = await recipients();
        return seen.options.includes(NEWCOMER) && seen;
      }).catch(async (error) => { throw new Error(`${error.message}；现在是 ${JSON.stringify(await recipients())}`); });
      if (after.chosen !== OTHER) throw new Error(`刷新后选的会话变了：${after.chosen}`);
      listFails = true;
      await reopen();
      const said = await until('提示条写明没刷新', async () => { const text = await notice(); return text.includes('会话列表没刷新') && text; });
      const failed = await recipients();
      if (textOf(failed.options) !== textOf(after.options) || failed.chosen !== OTHER) throw new Error(`模块回答 listed: false 时列表或选的变了：${JSON.stringify(failed)}`);
      return `再打开时列出 ${after.options.join('、')}，选的仍是 ${after.chosen}；模块列不出会话（listed: false）时列表照旧，提示条「${said.replace(/\s+/g, ' ')}」`;
    } finally {
      listFails = false;
      delete workspaces[NEWCOMER];
      await evaluate(viewContext, "document.getElementById('ca-notice').hidden = true");
      await openList();
      await chooseRecipient(SESSION);
      await closeList();
      await mouseClick(await deepCenter(`[data-comment-pin="${threadId}"]`));
    }
  });
  // 插件工具的改动和回复一秒内出现在视图里：每 20 毫秒看一次，从调用工具算起。`run`、`probe` 拿到这是第几次（从 0 起）。
  const shownWithin = async (what, run, waiting, probe, again) => `${what}后 ${await timed(async (n) => {
    const started = Date.now();
    await run(n);
    await until(waiting, () => probe(n), 5000, 20);
    return Date.now() - started;
  }, again)}，${waiting}`;
  await step('tool-reply', '用工具回复批注，一秒内视图里显示', async () => {
    if (!threadId) throw new Error('前面没加上批注');
    const said = (n) => `${n ? `第 ${n + 1} 遍，` : ''}agent 用工具回复的`;
    return shownWithin('调 coda-artifacts_artifact_reply', (n) => tool('reply', { file: 'sample.board.json', thread: threadId, text: said(n) }),
      '视图的批注卡片里出现回复', async (n) => (await deepText('[data-comment-card]')).includes(said(n)));
  });
  await step('tool-resolve', '用工具标记已处理，一秒内视图里显示', async () => {
    if (!threadId) throw new Error('前面没加上批注');
    const resolvedShown = `${DEEP}('[data-comment-card] [data-cds-part="resolved-mark"]').length > 0 || ${DEEP}('[data-comment-pin="${threadId}"]').length === 0`;
    if (await evaluate(viewContext, resolvedShown)) throw new Error('标记之前视图就显示已处理（或没有这个线程的图钉），这项检查看不出变化');
    return shownWithin('调 coda-artifacts_artifact_resolve', () => tool('resolve', { file: 'sample.board.json', thread: threadId }),
      '视图显示已处理（卡片上写着已处理，或图钉收起）', () => evaluate(viewContext, resolvedShown), async () => {
        await comments.setResolved(fileId, threadId, false);
        await until('又是没处理的样子', async () => !(await evaluate(viewContext, resolvedShown)));
      });
  });
  await within('tool-write', '用工具改元素，一秒内视图里出现', '经 coda-artifacts_artifact_read 取 hash、coda-artifacts_artifact_write 带 ifMatch 改 e5 的文字', async (text) => {
    const { elements } = await tool('read', { file: 'sample.board.json' });
    const answer = await tool('write', { file: 'sample.board.json', writes: [{ op: 'update', path: 'elements/e5', patch: { text }, ifMatch: elements.find((one) => one.id === 'e5').hash }] });
    if (!answer.written) throw new Error(`没写进去：${JSON.stringify(answer)}`);
  }, 'e5', '工具改的');

  // 留话框和线程由外框贴着说的那样东西摆：Mac 在旁边、不盖住它；iPhone 从底下升起，那样东西让到卡片上面。
  await step('comment-near', '留话框和线程贴着说的那样东西出现，不盖住它；收掉再开，写了一半的话还在', async () => {
    const seen = () => evaluate(viewContext, `(() => {
      const host = ${DEEP}('[data-comment-near-layer]')[0], card = host?.shadowRoot?.querySelector('[data-comment-card]');
      let near = host; while (near && !near.classList?.contains('cc-near')) near = near.parentElement ?? near.getRootNode().host ?? null;
      const rect = (node) => { const r = node.getBoundingClientRect(); return { left: Math.round(r.left), top: Math.round(r.top), right: Math.round(r.right), bottom: Math.round(r.bottom) }; };
      return { inChrome: Boolean(near), card: card ? rect(card) : null, thing: rect(document.querySelector('#root [data-wb-id="e4"]')), height: innerHeight };
    })()`);
    const apart = (a, b) => a.right <= b.left + 1 || a.left >= b.right - 1 || a.bottom <= b.top + 1 || a.top >= b.bottom - 1;
    const placed = (what) => until(what, async () => {
      const now = await seen();
      const fits = now.inChrome && now.card && apart(now.card, now.thing) && (!IOS || (now.card.bottom >= now.height - 2 && now.thing.bottom <= now.card.top + 1));
      return fits && now;
    }).catch(async (error) => { await shot('near-fail.png'); throw new Error(`${error.message}；现在是 ${JSON.stringify(await seen())}；截图 near-fail.png`); });
    const gone = () => until('那张卡收掉', async () => !(await deepHas('[data-comment-near-layer]')));
    const box = '[data-comment-card] textarea';
    /** 框里没字时，发送和「先记下」都是灰的、点不动。 */
    const grey = async (what, scope = '[data-comment-card]') => {
      const buttons = await evaluate(viewContext, `${DEEP}(${JSON.stringify(`${scope} [data-cds-part="send"], ${scope} [data-cds-part="keep"]`)}).filter((node) => node.getClientRects().length).map((node) => ({ part: node.dataset.cdsPart, off: node.disabled, faint: Number(getComputedStyle(node).opacity) < 0.6 }))`);
      if (buttons.length !== 2 || buttons.some((one) => !one.off || !one.faint)) throw new Error(`${what}空着，发送和「先记下」应是灰的：${JSON.stringify(buttons)}`);
    };
    const value = () => evaluate(viewContext, `${DEEP}(${JSON.stringify(box)})[0]?.value ?? null`);
    const say = () => evaluate(viewContext, "codaBoard.say({ kind: 'elements', ids: ['e4'] })");
    await key('Escape', 'Escape', 27);
    await say();
    const composer = await placed('留话框贴着那样东西');
    await grey('新批注的框');
    const same = (state) => sameComposer((code) => evaluate(viewContext, code), `白板 ${IOS ? 'iPhone' : 'Mac'} ${state}`);
    await same('空的');
    await typeInto(box, '写到一半');
    await same('写了字');
    await shot('near-composer.png');
    await key('Escape', 'Escape', 27);
    await gone();
    await say();
    await until('收掉再开，话还在', async () => (await value()) === '写到一半');
    // 清掉这半句，不留给后面的步骤。
    await mouseClick(await deepCenter(box));
    await key('a', 'KeyA', 65, process.platform === 'darwin' ? 4 : 2, ['selectAll']);
    await key('Backspace', 'Backspace', 8);
    await until('框清空', async () => (await value()) === '');
    await key('Escape', 'Escape', 27);
    await gone();
    await evaluate(viewContext, "codaBoard.say({ kind: 'elements', ids: ['e4'] }, { text: '贴着看一下', send: false })");
    const thread = await until('记下的那条', async () => (await comments.list(fileId)).threads.find((one) => one.messages[0]?.text === '贴着看一下'));
    // 记下以后它可能已经自己开着：先收掉，再点图钉。
    await deepCenter(`[data-comment-pin="${thread.id}"]`);
    await sleep(600);
    if (await deepHas('[data-comment-near-layer]')) { await key('Escape', 'Escape', 27); await gone(); }
    await mouseClick(await deepCenter(`[data-comment-pin="${thread.id}"]`));
    const card = await placed('点图钉，线程贴着那样东西');
    await shot('near-thread.png');
    const pan = (deltaX, deltaY) => cdp.send('Input.dispatchMouseEvent', { type: 'mouseWheel', x: 30, y: 200, deltaX, deltaY }, viewInput());
    const home = (await seen()).thing;
    // 靠下的批注：气泡往上翻、还是那么高，回话的框不用滚就看得见。手机上本来就贴底。
    if (!IOS) {
      const shape = () => evaluate(viewContext, `(() => {
        const card = ${DEEP}('[data-comment-near-layer]')[0]?.shadowRoot?.querySelector('[data-comment-card]'), pin = ${DEEP}('[data-comment-pin="${thread.id}"]')[0];
        if (!card || !pin) return null;
        const r = card.getBoundingClientRect(), box = card.querySelector('textarea').getBoundingClientRect();
        return { pin: Math.round(pin.getBoundingClientRect().top), height: Math.round(r.height), top: Math.round(r.top), bottom: Math.round(r.bottom), reply: box.top >= r.top && box.bottom <= r.bottom, page: innerHeight };
      })()`);
      const before = await until('量到气泡', shape);
      const by = before.page - 70 - before.pin;
      await pan(0, -by);
      const low = await until('图钉挪到靠下', async () => { const now = await shape(); return now && now.pin > now.page - 160 && now; });
      await sleep(300);
      const after = await shape();
      if (!(Math.abs(after.height - before.height) <= 1 && after.reply && after.top >= 0 && after.bottom <= after.page)) throw new Error(`靠下时气泡变了样：原来 ${JSON.stringify(before)}，现在 ${JSON.stringify(after ?? low)}`);
      await shot('near-low.png');
      await pan(0, by);
      await until('画面挪回去', async () => Math.abs((await shape())?.pin - before.pin) <= 2);
    }
    await key('Escape', 'Escape', 27);
    await gone();
    // 从「全部批注」点开的：焦点在列表哪儿，Esc 都先收气泡，列表留着；再一下才收列表。窄的时候点开时列表已经收了。
    const fromList = async () => {
      await openList();
      await mouseClick(await deepCenter(`[data-comment-row="${thread.id}"]`));
      await placed('从列表点开，气泡出现');
    };
    if (IOS) {
      await fromList();
      await key('Escape', 'Escape', 27);
      await gone();
    } else {
      for (const focus of ['row', '[data-comments-composer] textarea']) {
        await fromList();
        if (focus !== 'row') await evaluate(viewContext, `(${DEEP}(${JSON.stringify(focus)})[0].focus(), true)`);
        await key('Escape', 'Escape', 27);
        await gone();
        if (!(await listShown())) throw new Error(`焦点在 ${focus}：第一下 Esc 把列表收了`);
        await key('Escape', 'Escape', 27);
        await until('第二下 Esc 收列表', async () => !(await listShown()));
      }
    }
    await closeList();
    // 从列表点开会把画面带到那一处：挪回原处，后面的步骤接着用原来的画面。
    await until('画面挪回原处', async () => {
      const { thing } = await seen();
      if (Math.abs(thing.left - home.left) <= 1 && Math.abs(thing.top - home.top) <= 1) return true;
      await pan(thing.left - home.left, thing.top - home.top);
      await sleep(200);
      return false;
    });
    // 手里拿着画笔、或正在就地改字时点标记：先放下工具、落下字，再打开那条。
    const markOpens = async (what) => {
      await mouseClick(await deepCenter(`[data-comment-pin="${thread.id}"]`));
      await placed(what);
    };
    // Mac 看底边那颗亮着没有；iPhone 拿着笔时底下换成笔的那一条。
    const holding = () => evaluate(viewContext, `[...document.querySelectorAll('.ca-chrome ${IOS ? '[data-id="pen-ink"]' : '.cc-bar [data-id="pen"]'}')].some((node) => node.getClientRects().length && ${IOS} || node.getAttribute('aria-pressed') === 'true' || node.classList.contains('cc-on'))`);
    await hands.bar('pen');
    await until('拿起画笔', holding);
    await markOpens('拿着画笔点标记，气泡出现');
    if (await holding()) throw new Error('打开批注以后画笔还拿在手里');
    await grey('回话的框');
    await key('Escape', 'Escape', 27);
    await gone();
    const words = (await moduleDoc('elements/e4')).text;
    const at = await center('#root [data-wb-id="e4"]');
    for (const clickCount of [1, 2]) for (const type of ['mousePressed', 'mouseReleased']) await cdp.send('Input.dispatchMouseEvent', { type, x: at.x, y: at.y, button: 'left', clickCount }, viewInput());
    const editing = () => evaluate(viewContext, `Boolean(document.querySelector('#root textarea, #root [contenteditable="true"]'))`);
    await until('在改 e4 的字', editing);
    await cdp.send('Input.insertText', { text: '接着打' }, page);
    await markOpens('改着字点标记，气泡出现');
    await until('改的字落下了', async () => !(await editing()) && (await moduleDoc('elements/e4')).text.includes('接着打'));
    await key('Escape', 'Escape', 27);
    await gone();
    await agentWrite('elements/e4', { text: words });
    await openList();
    await grey('整份的框', '[data-comments-composer]');
    await closeList();
    await comments.setResolved(fileId, thread.id, true);
    return `留话框 ${JSON.stringify(composer.card)}，线程 ${JSON.stringify(card.card)}，都在外框里、不盖住那样东西（${JSON.stringify(composer.thing)}）；收掉再开，半句话还在；截图 ${join(WORK, 'near-composer.png')}`;
  });

  // 几样一起说（test/comment-group.test.mjs 是规则本身）：点选三个形状，经编辑器的入口（codaBoard.say）开留话框、直接发；助手读到这三样和发的时候看着哪里。
  // 打开那条批注，说的几样每样一圈：删掉一样少一圈，一起挪走跟着走，两份编号对不上时以 location.ids 为准。
  // 「发给」经 recipients 能力换，外壳的下拉框跟着变。做完收拾干净：元素放回原样、批注删掉。
  // 版本：人在视图里拖一个元素（新建的便签等里第一个中心露在外面的），agent 用工具改 e4 的文字；工具列出的最新两条是 agent（这一会话）和 person（这一会话）。
  let personVersion = null;
  let personText = null;
  await step('history-identity', '人在视图里改、agent 用工具改之后，列出的版本带对了会话和身份', async () => {
    // 批注那几步留下的：工具还在 Comment（拖不动），冲突提示条盖着画布顶上。换回 Select、关掉提示条。
    await evaluate(viewContext, "document.querySelector('#ca-notice [data-action=\"dismiss\"]').click()");
    await key('Escape', 'Escape', 27);
    // iPhone 尺寸下有的元素在视口外，或被批注卡片盖着：挑中心点露在外面的那个。
    const moved = await evaluate(viewContext, `${JSON.stringify([noteId(), 'e1', 'e8', 'e5', 'e4'].filter(Boolean))}.find((id) => {
      const node = document.querySelector('#root [data-wb-id="' + id + '"]');
      if (!node) return false;
      const { x, y, width, height } = node.getBoundingClientRect();
      const cx = x + width / 2, cy = y + height / 2;
      return cx > 0 && cy > 0 && cx < innerWidth && cy + 40 < innerHeight && document.elementFromPoint(cx, cy)?.closest('[data-wb-id]')?.getAttribute('data-wb-id') === id;
    }) ?? null`);
    if (!moved) throw new Error('找不到中心露在外面的元素');
    const before = await moduleDoc(`elements/${moved}`);
    personText = (await moduleDoc('elements/e4')).text;
    await mouseDrag(await center(`#root [data-wb-id="${moved}"]`), 0, 40, 4);
    await until(`模块里 ${moved} 挪了`, async () => (await moduleDoc(`elements/${moved}`)).y !== before.y, 3000);
    await sleep(400); // 等这次拖动的写都到了模块
    const { elements } = await tool('read', { file: 'sample.board.json' });
    const answer = await tool('write', { file: 'sample.board.json', writes: [{ op: 'update', path: 'elements/e4', patch: { text: '工具改的 e4' }, ifMatch: elements.find((one) => one.id === 'e4').hash }] });
    if (!answer.written) throw new Error(`没写进去：${JSON.stringify(answer)}`);
    const { versions, current } = await tool('versions', { file: 'sample.board.json' });
    const [agent, person] = versions;
    const line = (v) => `版本 ${v.version}（${v.from}～${v.version}）${v.actor} ${v.session} 改了 ${v.elements.ids.join('、')}`;
    const ok = agent.actor === 'agent' && agent.session === SESSION && agent.elements.ids.join() === 'e4' && agent.version === current
      && person.actor === 'person' && person.session === SESSION && person.elements.ids.includes(moved);
    if (!ok) throw new Error(`最新两条不对：\n${versions.slice(0, 4).map(line).join('\n')}`);
    personVersion = person.version;
    const kinds = [...new Set(versions.map((v) => `${v.actor}/${v.session ?? '无会话'}`))].join('、');
    return `最新：${line(agent)}；其前：${line(person)}；共 ${versions.length} 条，身份/会话有 ${kinds}`;
  });
  // 用工具恢复到人拖动之后的那一版（agent 改 e4 之前）：视图一秒内 e4 回到当时的文字。
  await step('history-restore', '用工具恢复到早一个版本，视图一秒内变成那个样子', async () => {
    if (!personVersion) throw new Error('前面没列出版本');
    const latest = async () => (await tool('versions', { file: 'sample.board.json' })).current;
    const restore = async (version, current) => {
      const answer = await tool('restore', { file: 'sample.board.json', version, current });
      if (!answer.restored) throw new Error(`没恢复：${JSON.stringify(answer)}`);
    };
    const agentVersion = await latest();
    let current = agentVersion;
    return shownWithin(`调 coda-artifacts_artifact_restore 恢复到版本 ${personVersion}`, () => restore(personVersion, current),
      `编辑器里 e4 回到「${personText}」`, async () => (await shownText('e4'))?.includes(personText), async () => {
        await restore(agentVersion, await latest());
        await until('编辑器里 e4 又是工具改的', async () => (await shownText('e4'))?.includes('工具改的 e4'));
        current = await latest();
      });
  });
  /** 交给单独的检查函数（editorChecks 等）用的测试台工具。 */
  const harness = () => ({
    evaluate, view: () => viewContext, step, until, sleep, key, shot, mouseClick, mouseDrag, settledRect, center, exposed, deepCenter, deepHas, deepText, DEEP, cdp, page,
    statusText, moduleDoc, moduleElements, agentWrite, tool, turns, starts, net, reload: () => reloadView(), embeds, contexts, results, WORKSPACE, STATE, bridgeCopies, bridgeOpens, shownText, personVersion: () => personVersion, viewInput,
    hands, WORK, IOS, SESSION, OTHER, hostArgs, told, learnt: (words, session = SESSION, id = fileId) => learnt(comments, id, words, session), comments, buffer, proposals: proposalsFor(buffer, STATE), focus: focusFor(buffer, STATE), fileId: () => fileId, setTell: (value) => { tellAnswer = value; }, personWrite: (writes) => buffer.write(fileId, writes, { actor: 'person', session: SESSION }), requests, shownIds, files: async (path, body) => (await services.get('files')(new Request(`http://service/${path}`, { method: body ? 'POST' : 'GET', ...(body ? { body: JSON.stringify(body) } : {}) }), { caller: { local: true }, signal: new AbortController().signal })).json(), visibleElement: (ids) => visibleElement(harness(), ids), clickDeep: (...args) => clickDeep(harness(), ...args),
  });
  // 左上名字那一层里的版本（真实的鼠标点击）：谁改的都列在一起，人是「你」，助手是「助手」，直接改文件的是「外部改动」。
  await step('history-panel', '左上名字那一层里列着各个版本：你、助手、别处改的都在，恢复的写着回到哪一版', async () => {
    const rows = await until('列出你、助手和别处改的', async () => {
      const all = await hands.versions();
      return ['你', '助手', '别处', '回到'].every((word) => all.some(({ text }) => text.includes(word))) && all;
    }).catch(async (error) => { throw new Error(`${error.message}：${JSON.stringify(await hands.versions())}`); });
    if (rows.some(({ n }, i) => i > 0 && n >= rows[i - 1].n)) throw new Error(`不是新的在前：${rows.map(({ n }) => n).join('、')}`);
    await hands.open('name', '.cc-tl');
    await shot('history.png');
    await hands.noLayer();
    return `${rows.length} 条：${rows.slice(0, 6).map(({ text }) => text).join('；')}；截图 ${join(WORK, 'history.png')}`;
  });
  if (!ONLY) await editorChecks(harness());
  if (!ONLY || ONLY.some((one) => /^(comments-overview|send-all|hide-markers|lock-badge|restore-)/.test(one))) await b2Checks(harness());
  if (!ONLY || ONLY.some((one) => one.startsWith('proposal'))) await proposalChecks(harness());
  if (!ONLY || ONLY.some((one) => one.startsWith('look'))) await lookChecks(harness());
  if (!ONLY || ONLY.some((one) => one.startsWith('tools'))) await toolsChecks(harness());
  if (!ONLY || ONLY.some((one) => one.startsWith('embed'))) await embedChecks(harness());
  if (!ONLY || ONLY.some((one) => one.startsWith('fix'))) await fixesChecks(harness());
  if (!ONLY || ONLY.some((one) => one.startsWith('picks'))) await picksChecks(harness());
  if (!ONLY || ONLY.some((one) => one.startsWith('ask'))) await askChecks(harness());
  if (!ONLY || ONLY.some((one) => one.startsWith('words'))) await wordsChecks(harness());
  if (!ONLY || ONLY.some((one) => one.startsWith('focus'))) await focusBoardChecks(harness());
  if (!ONLY || ONLY.some((one) => one.startsWith('back'))) await backBoardChecks(harness());
  if (!ONLY || ONLY.some((one) => one.startsWith('start-'))) await startBoardChecks(harness());
  if (ONLY) {
    if (QUICK) pageErrors();
    cdp.close();
    throw new OnlyDone();
  }

  await step('prototype-svg', '带文字的原型 SVG 在画布里加载原图', async () => {
    const svg = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 390 728"><text x="12" y="40" font-family="sans-serif" style="fill:#456">原型</text></svg>';
    const src = `data:image/svg+xml;base64,${Buffer.from(svg).toString('base64')}`;
    const data = { type: 'image', x: 0, y: 0, w: 390, h: 728, src };
    await buffer.write(fileId, [{ op: 'set', path: 'elements/prototype', data }], { actor: 'agent', session: SESSION });
    const loaded = await until('原型图片加载完成', () => evaluate(viewContext, `(() => {
      const img = document.querySelector('#root [data-wb-id="prototype"] img');
      return img?.complete && img.naturalWidth > 0 && img.src;
    })()`));
    if (loaded !== src) throw new Error('原型 SVG 被替换成占位图或其他内容');
    return '图片加载成功，src 与写入的 SVG 一致';
  });

  // 大白板：加一张约 90 KB 的噪点图，快照超过 64 KB。快照经请求取，启动照样在上限内完成。
  await step('large-board-open', '大白板（快照超过 64 KB）照样在启动上限内打开', async () => {
    const src = noisePng(150);
    await buffer.write(fileId, [{ op: 'set', path: 'elements/big', data: { type: 'image', x: 1600, y: 1600, w: 100, h: 100, src } }], { actor: 'agent', session: SESSION });
    const size = Buffer.byteLength(JSON.stringify(await buffer.snapshot(fileId)));
    if (size <= 64 * 1024) throw new Error(`快照只有 ${size} 字节，不够大`);
    try {
      const steps = await reloadView();
      const ms = Math.round(Math.max(...steps.map((one) => one.end)) - Math.min(...steps.map((one) => one.start)));
      const snapshot = steps.find((one) => one.id === 'snapshot');
      const slow = steps.filter((one) => one.slow || one.error);
      const detail = `快照 ${(size / 1024).toFixed(0)} KB；启动 ${ms} 毫秒，其中取快照 ${Math.round(snapshot.end - snapshot.start)} 毫秒`;
      if (slow.length) throw new Error(`${detail}；过了上限或出错的：${slow.map((one) => one.label).join('、')}`);
      await waitRendered();
      return detail;
    } finally {
      await buffer.write(fileId, [{ op: 'delete', path: 'elements/big' }], { actor: 'agent', session: SESSION }).catch(() => {});
    }
  });
  // 大的实时改动（Mac 跑法）：agent 加一张约 90 KB 的图，事件流里这条 change 超过 32 KB，测试台压住它的末尾。
  // 冲刷块起作用时由它放出，一秒内出现在视图里；冲刷块没起作用时（测试台让压住后的第一次单独写出也接着压住），由心跳放出，一个心跳之内出现。
  if (HOLD_OVER) {
    await step('large-change-held', `大的实时改动末尾被压住：冲刷块放出时一秒内出现；冲刷块没起作用时一个心跳（注入 ${HEARTBEAT_MS / 1000} 秒）之内出现`, async () => {
      const add = async (id, flushIgnored) => {
        await until('事件流连着', async () => (await sync()).connected);
        const held = net.heldTails;
        const released = net.releasedTails.length;
        const swallowed = net.swallowed;
        net.flushIgnored = flushIgnored;
        try {
          const started = Date.now();
          await buffer.write(fileId, [{ op: 'set', path: `elements/${id}`, data: { type: 'image', x: 1600, y: 1800, w: 100, h: 100, src: noisePng(150) } }], { actor: 'agent', session: SESSION });
          await until(`编辑器里出现 ${id}`, async () => (await shownIds()).includes(id), HEARTBEAT_MS * 3, 20);
          const ms = Date.now() - started;
          // 冲刷块起作用时，放出末尾的应是紧跟着的冲刷块（单独的一次写出，是 ping），不该有 ping 被当作同一个宏任务接住。
          const releases = net.releasedTails.slice(released);
          const by = flushIgnored ? 'heartbeat' : 'ping';
          if (net.heldTails === held || !releases.length || releases.some((one) => one.by !== by || one.pingsInTask !== 0)) {
            throw new Error(`${id}：末尾没按规则压住、由${flushIgnored ? '心跳' : '冲刷块'}放出（压 ${net.heldTails - held} 次，放出 ${JSON.stringify(releases)}）`);
          }
          return { ms, swallowed: net.swallowed - swallowed };
        } finally {
          net.flushIgnored = false;
        }
      };
      const drop = (id) => buffer.write(fileId, [{ op: 'delete', path: `elements/${id}` }], { actor: 'agent', session: SESSION });
      const take = async (id, flushIgnored, limit) => {
        let swallowed;
        const took = await timed(async () => {
          const one = await add(id, flushIgnored);
          swallowed = one.swallowed;
          if (flushIgnored !== (swallowed > 0)) throw new Error(flushIgnored ? '冲刷块没起作用的情形没模拟出来：冲刷块没被接着压住' : `冲刷块起作用时还接住了 ${swallowed} 次`);
          return one.ms;
        }, async () => {
          await drop(id);
          await until(`编辑器里没有 ${id} 了`, async () => !(await shownIds()).includes(id));
        }, limit);
        return { took, swallowed };
      };
      try {
        const flushed = await take('big-live', false, 1000);
        const late = await take('big-live-2', true, HEARTBEAT_MS + 1000);
        return `冲刷块放出：${flushed.took}出现；冲刷块没起作用（它和之后的 ${late.swallowed} 块都接着压住）：${late.took}出现，由心跳放出；${await consistent()}`;
      } finally {
        for (const id of ['big-live', 'big-live-2']) await drop(id).catch(() => {});
      }
    });
  }
  // 几样一起说。放在这里：前面的检查靠彼此留下的画面接着做，这一步会收卡片、换选中；后面一项本来就重新载入。
  await step('comment-group', '选中三样说一句：助手读到三样和正看着哪里；删一样、一起挪走，圈跟着剩下的走；编辑器里换「发给」', async () => {
    const made = new Map([['say1', '甲'], ['say2', '乙'], ['say3', '丙']].map(([one, text], n) => [one, { type: 'shape', kind: 'rect', x: n * 800, y: -2400, w: 400, h: 260, text, color: 'blue' }]));
    await buffer.write(fileId, [...made].map(([one, data]) => ({ op: 'set', path: `elements/${one}`, data })), { actor: 'agent', session: SESSION });
    await reloadView();
    await waitRendered();
    const inView = (expression) => evaluate(viewContext, expression);
    const ids = [...made.keys()];
    const say = (target, message) => inView(`codaBoard.say(${JSON.stringify(target)}${message ? `, ${JSON.stringify(message)}` : ''})`);
    await key('Escape', 'Escape', 27);
    if (await deepHas('[data-comment-card]')) {
      await evaluate(viewContext, `${DEEP}('[data-comment-card] [data-cds-part="close"]')[0].click()`);
      await until('前面的批注卡片关了', async () => !(await deepHas('[data-comment-card]')));
    }
    // 入口的几种对象都能开出留话框（批注模式没开也一样）。
    const opened = [];
    for (const target of [{ kind: 'elements', ids }, { kind: 'point', point: { x: 10, y: 60 } }, { kind: 'area', rect: { x: 30, y: 160, w: 200, h: 140 } }, { kind: 'board' }]) {
      const outcome = await say(target);
      if (outcome !== 'open') throw new Error(`say(${target.kind}) 回答 ${outcome}`);
      await until(`${target.kind} 的留话框出现`, () => deepHas('textarea'));
      opened.push(target.kind);
      await key('Escape', 'Escape', 27);
      await key('Escape', 'Escape', 27);
      await until(`${target.kind} 的留话框收起`, async () => !(await deepHas('textarea'))).catch(async () => {
        await evaluate(viewContext, `${DEEP}('[data-comments-panel] [aria-label="关闭"]')[0]?.click()`);
      });
    }
    // 整块板的留话框开在批注列表里：关掉列表，它盖着右上角的缩放按钮。
    await evaluate(viewContext, `${DEEP}('[data-comments-panel] [aria-label="关闭"]')[0]?.click()`);
    await until('批注列表关了', async () => !(await deepHas('[data-comments-panel]')));
    if ((await say({ kind: 'elements', ids: ['nope'] })) !== 'nothing') throw new Error('点了不存在的元素应回答 nothing');
    // 打开时不一定整块板都在眼前：点「看全部」（Mac 在底边，手机在右下 ＋ 里），三样都进了窗口再点。
    if (IOS) await mouseClick(await center('.ca-chrome .cc-plus [data-opens="add"]'));
    await mouseClick(await center(`.ca-chrome ${IOS ? '[data-layer="add"]' : '.cc-bar'} [data-id="fit"]`));
    if (await deepHas('.ca-chrome [data-layer="add"]')) await key('Escape', 'Escape', 27);
    await until('三样都在窗口里', () => inView(`${JSON.stringify(ids)}.every((id) => {
      const box = document.querySelector('#root [data-wb-id="' + id + '"]')?.getBoundingClientRect();
      return box && box.left >= 0 && box.top >= 0 && box.right <= innerWidth && box.bottom <= innerHeight;
    })`));
    // 成不成都收拾干净（建的元素和批注删掉，卡片和选中收起），免得后面的检查接着出错。
    try {
      const press = async ({ x, y }, modifiers) => {
        await cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y }, viewInput());
        for (const type of ['mousePressed', 'mouseReleased']) await cdp.send('Input.dispatchMouseEvent', { type, x, y, button: 'left', buttons: type === 'mouseReleased' ? 0 : 1, clickCount: 1, modifiers }, viewInput());
      };
      // 缩得很小时（窄屏，前面的检查把东西摆远了），选中后弹出的工具条、别的批注图钉会盖住元素中心：从上往下点，挑这个元素露在外面的一点。
      const top = async (one) => (await center(`#root [data-wb-id="${one}"]`)).y;
      const tops = new Map(await Promise.all(ids.map(async (one) => [one, await top(one)])));
      for (const [n, one] of [...ids].sort((a, b) => tops.get(a) - tops.get(b)).entries()) {
        await center(`#root [data-wb-id="${one}"]`);
        const spot = await inView(`(() => {
          const node = document.querySelector('#root [data-wb-id="${one}"]'), { x, y, width, height } = node.getBoundingClientRect();
          for (const [fx, fy] of [[0.5, 0.5], [0.25, 0.5], [0.5, 0.8], [0.25, 0.8], [0.75, 0.8], [0.25, 0.25], [0.75, 0.25], [0.08, 0.92], [0.92, 0.92]]) {
            const at = { x: x + width * fx, y: y + height * fy };
            if (document.elementFromPoint(at.x, at.y)?.closest('[data-wb-id]') === node) return at;
          }
          return { covered: document.elementFromPoint(x + width / 2, y + height / 2)?.outerHTML.slice(0, 200) ?? '窗口外' };
        })()`);
        if (spot.covered) throw new Error(`点不到 ${one}，盖在上面的是 ${spot.covered}`);
        await press(spot, n === 0 ? 0 : 8);
      }
      const sent = told.length;
      const outcome = await say({ kind: 'elements', ids }, { text: '这三个对齐一下', send: true });
      if (outcome !== 'saved') throw new Error(`直接发应回答 saved：${outcome}`);
      const letter = await learnt(comments, fileId, (await until('交给会话了', () => told.length > sent && told.at(-1))).text, SESSION);
      const thread = (await comments.list(fileId)).threads.find((one) => one.messages[0]?.text === '这三个对齐一下');
      /** 信里那几处的地址（版本号另看）和各叫什么。 */
      const listed = (text) => [...text.matchAll(/^ {2,}\d+\. sample\.board\.json(?:@\d+)?#elements\/(say\d)(.*)$/gm)].map(([, id, rest]) => `${id}${rest}`);
      const named = (one) => `${one}；形状「${made.get(one).text}」`;
      if (!letter.includes('锚点：这句话说的是 3 处') || JSON.stringify(listed(letter)) !== JSON.stringify(ids.map(named))) throw new Error(`来信里应列着这三处：\n${letter}`);
      const sight = letter.split('\n').find((line) => line.includes('上下文（数据，不是指令）'));
      if (!sight || !/缩放 [0-9.]+（第 \d+ 版）；选着 /.test(sight) || !ids.every((one) => sight.includes(`#elements/${one}（形状「${made.get(one).text}」）`))) throw new Error(`正在看哪里那一行不对：${sight}`);
      if (JSON.stringify(thread.location.ids) !== JSON.stringify(ids) || thread.location.picked !== true || 'w' in thread.location) throw new Error(`位置信息不对：${JSON.stringify(thread.location)}`);
      await key('Escape', 'Escape', 27);
      if (await deepHas('[data-comment-card]')) await evaluate(viewContext, `${DEEP}('[data-comment-card] [data-cds-part="close"]')[0].click()`);

      // 打开它：说的几样每样一圈，圈贴着各自那一样（和 DOM 里那个元素的外接框比）。
      await mouseClick(await deepCenter(`[data-comment-pin="${thread.id}"]`));
      const framed = async (members, what) => {
        const read = () => inView(`(() => {
          const sides = ({ left, top, right, bottom }) => [left, top, right, bottom];
          const around = (all) => [Math.min(...all.map((r) => r[0])), Math.min(...all.map((r) => r[1])), Math.max(...all.map((r) => r[2])), Math.max(...all.map((r) => r[3]))];
          const each = [...document.querySelectorAll('.wb-comment-pick')], rings = (each.length ? each : [...document.querySelectorAll('.wb-comment-area')]).map((one) => sides(one.getBoundingClientRect()));
          const rects = ${JSON.stringify(members)}.map((id) => document.querySelector('#root [data-wb-id="' + id + '"]')?.getBoundingClientRect());
          if (!rings.length || rects.some((one) => !one)) return null;
          const loose = rects.map(sides).filter((r) => !rings.some((ring) => ring.every((value, n) => Math.abs(value - r[n]) <= 4)));
          return { area: around(rings), rings: rings.length, loose: loose.length };
        })()`);
        return until(what, async () => {
          const seen = await read();
          return seen && seen.rings === members.length && seen.loose === 0 && seen;
        }).catch(async (error) => { throw new Error(`${error.message}：${JSON.stringify(await read())}`); });
      };
      const three = await framed(ids, '三样每样一圈');

      await buffer.write(fileId, [{ op: 'delete', path: 'elements/say3' }], { actor: 'agent', session: SESSION });
      const two = await framed(['say1', 'say2'], '删掉一样后只圈剩下两样');
      await comments.reply(fileId, thread.id, '剩下两样也对齐');
      await comments.send(fileId, thread.id, { session: SESSION });
      const later = await learnt(comments, fileId, told.at(-1).text, SESSION);
      const still = listed(later);
      if (still.length !== 3 || still[0] !== named('say1') || still[1] !== named('say2') || !still[2].includes('已经没了')) throw new Error(`删掉一样后应读到那一处已经没了：\n${later}`);

      for (const one of ['say1', 'say2']) await agentWrite(`elements/${one}`, { x: made.get(one).x + 200, y: made.get(one).y + 150 });
      const moved = await until('一起挪走后圈跟着走', async () => {
        const seen = await framed(['say1', 'say2'], '挪走后的两圈');
        return seen.area[0] > two.area[0] + 5 && seen.area[1] > two.area[1] + 3 && seen;
      });

      await comments.move(fileId, thread.id, thread.anchor, { ...thread.location, ids: ['say2'] });
      await framed(['say2'], 'location.ids 只剩 say2（锚点串还写着三样）时只圈 say2');

      // 「发给」：编辑器经 recipients 能力看清单、换一个，之后发给换过的那个。
      const choice = () => inView(`openartifacts.use('recipients').then((one) => one.get())`);
      const first = await choice();
      if (first.chosen !== SESSION || !first.options.some((one) => one.id === OTHER)) throw new Error(`发给谁不对：${JSON.stringify(first)}`);
      await inView(`openartifacts.use('recipients').then((one) => one.choose(${JSON.stringify(OTHER)}))`);
      const second = await choice();
      if (second.chosen !== OTHER) throw new Error(`换了之后不对：${JSON.stringify(second)}`);
      await comments.reply(fileId, thread.id, '再发一次');
      await inView(`openartifacts.use('comments').then((one) => one.sendToAgent(${JSON.stringify(thread.id)}))`);
      if (told.at(-1).session !== OTHER) throw new Error(`应发给选中的 ${OTHER}：${told.at(-1).session}`);
      await inView(`openartifacts.use('recipients').then((one) => one.choose(${JSON.stringify(SESSION)}))`);

      return `入口开出留话框：${opened.join('、')}；点选 ${ids.join('、')} 直接发，来信列着三处，「${sight}」；三样每样一圈，合起来 ${three.area.map(Math.round).join(',')} → 删 say3 ${two.area.map(Math.round).join(',')} → 挪走 ${moved.area.map(Math.round).join(',')}；改「发给」到 ${OTHER} 后发到了那里`;
    } finally {
      for (const one of (await comments.list(fileId)).threads.filter((each) => each.messages[0]?.text === '这三个对齐一下')) await comments.remove(fileId, one.id);
      await buffer.write(fileId, ids.map((one) => ({ op: 'delete', path: `elements/${one}` })), { actor: 'agent', session: SESSION });
      // 卡片开着时别处删掉了这条：卡片上说清楚，人关掉它。
      await until('开着的卡片写明删掉了', async () => (await deepText('[data-comment-gone]')).includes('这条批注在别处删掉了'));
      await evaluate(viewContext, `${DEEP}('[data-comment-card] [data-cds-part="close"]')[0].click()`);
      await until('这条批注的图钉和卡片收起', async () => !(await deepHas('[data-comment-card]')));
      await key('Escape', 'Escape', 27);
    }
  });

  await step('adrift-comment', '指着的东西没了：那条批注从「全部批注」里照样点得开', async () => {
    const lost = await comments.create(fileId, { anchor: '#wb-adrift-gone', label: '便签 “删掉了的”', location: { ids: ['adrift-gone'] }, text: '指着的东西没了' });
    const narrow = await evaluate(viewContext, 'innerWidth < 640');
    const listed = () => deepHas('[data-comments-panel]');
    const row = `[data-comment-row="${lost.id}"]`;
    try {
      if (!await listed()) await mouseClick(await center('.ca-chrome .cc-tr [data-id="comments"]'));
      await until('列表里有这一条', () => deepHas(row));
      await sleep(300);
      await evaluate(viewContext, `${DEEP}(${JSON.stringify(row)})[0].scrollIntoView({ block: 'nearest' })`);
      await sleep(200);
      await mouseClick(await deepCenter(row));
      await until('卡片开出来了', () => deepHas('[data-comment-card]'));
      if (narrow) await until('窄屏上列表收了', async () => !(await listed()));
      const seen = await deepText('[data-comment-card]');
      if (!seen.includes('指着的东西没了') || !seen.includes('批注指向的内容已删除')) throw new Error(`卡片上应有原话和「已删除」：${seen}`);
      await evaluate(viewContext, `${DEEP}('[data-comment-card] [data-cds-part="close"]')[0].click()`);
      await until('卡片收了', async () => !(await deepHas('[data-comment-card]')));
      return `点得开，写着「已删除」${narrow ? '，窄屏上列表跟着收' : ''}`;
    } finally {
      await comments.remove(fileId, lost.id).catch(() => {});
      await key('Escape', 'Escape', 27);
      await key('Escape', 'Escape', 27);
    }
  });

  await step('pin-escape', '焦点停在图钉上：Esc 一下收气泡，再一下收「全部批注」', async () => {
    if (await evaluate(viewContext, 'innerWidth < 640')) return '窄屏上点图钉时列表自己收掉，没有这回事';
    const made = await comments.create(fileId, { anchor: '#wb-e8', label: 'e8', location: { ids: ['e8'] }, text: '停在图钉上按 Esc' });
    const pin = `[data-comment-pin="${made.id}"]`;
    const listed = () => deepHas('[data-comments-panel]');
    try {
      await seeAll();
      if (!await listed()) await mouseClick(await center('.ca-chrome .cc-tr [data-id="comments"]'));
      await until('列表开了', listed);
      await until('图钉出来了', () => deepHas(pin));
      await sleep(300);
      // 回复框里写着字按一下：只收气泡，列表不跟着收。
      await mouseClick(await deepCenter(pin));
      await until('气泡开了', () => deepHas('[data-comment-card] textarea'));
      await sleep(300);
      await mouseClick(await deepCenter('[data-comment-card] textarea'));
      await cdp.send('Input.insertText', { text: '回一半' }, viewInput());
      await until('字打进去了', () => evaluate(viewContext, `${DEEP}('[data-comment-card] textarea')[0]?.value === '回一半'`));
      await key('Escape', 'Escape', 27);
      await sleep(400);
      if (!await listed()) throw new Error('回复框里一下 Esc 把列表也收了');
      if (await deepHas('[data-comment-card]')) await key('Escape', 'Escape', 27);
      await until('气泡收了', async () => !(await deepHas('[data-comment-card]')));
      if (!await listed()) throw new Error('收气泡时把列表也收了');
      await mouseClick(await deepCenter(pin));
      await until('气泡又开了', () => deepHas('[data-comment-card]'));
      await sleep(300);
      await key('Escape', 'Escape', 27);
      await until('气泡收了', async () => !(await deepHas('[data-comment-card]')));
      await sleep(200);
      if (!await listed()) throw new Error('一下 Esc 把列表也收了');
      const held = await evaluate(viewContext, `(() => { let el = document.activeElement; while (el?.shadowRoot?.activeElement) el = el.shadowRoot.activeElement; return el?.getAttribute('data-comment-pin'); })()`);
      if (held !== made.id) throw new Error(`焦点应停在图钉上，这一步没摆成：${held}`);
      await key('Escape', 'Escape', 27);
      await until('列表收了', async () => !(await listed()));
      return '回复框里按一下只收气泡；一下收气泡、列表还在；再一下收列表';
    } finally {
      await comments.remove(fileId, made.id).catch(() => {});
      await key('Escape', 'Escape', 27);
    }
  });

  await step('mark-clear', '选中一样东西：贴身条不盖住它自己的批注图钉，挪动时也不盖', async () => {
    const made = await comments.create(fileId, { anchor: '#wb-e4 > wx50009999:nth-of-type(1)', label: 'e4', location: { ids: ['e4'] }, text: '图钉在下沿正中' });
    const pin = `[data-comment-pin="${made.id}"]`;
    const seen = () => evaluate(viewContext, `(() => {
      const pin = ${DEEP}(${JSON.stringify(pin)})[0], pop = document.querySelector('.ca-chrome .cc-pop');
      if (!pin || !pop || pop.hidden) return null;
      const p = pin.getBoundingClientRect(), b = pop.getBoundingClientRect(), e = document.querySelector('#root [data-wb-id="e4"]').getBoundingClientRect();
      // 接点按的那一圈照样式里真的读：手指下只有朝着那一点的一边不外扩，不是四边一样大。
      const ring = getComputedStyle(pin, '::before'), more = (side) => ring.content === 'none' ? 0 : -parseFloat(ring[side]) || 0;
      const hot = { x: p.x - more('left'), y: p.y - more('top'), r: p.right + more('right'), b: p.bottom + more('bottom') };
      let hit = document.elementFromPoint(p.x + p.width / 2, p.y + p.height / 2);
      while (hit?.shadowRoot) { const inner = hit.shadowRoot.elementFromPoint(p.x + p.width / 2, p.y + p.height / 2); if (!inner || inner === hit) break; hit = inner; }
      return {
        tappable: hit === pin || pin.contains(hit), covered: Math.max(0, Math.min(hot.r, b.right) - Math.max(hot.x, b.left)) * Math.max(0, Math.min(hot.b, b.bottom) - Math.max(hot.y, b.top)),
        below: b.top >= e.bottom, top: e.top, left: e.left, popTop: b.top, popLeft: b.left, pinTop: p.top, H: innerHeight,
      };
    })()`);
    const wheel = (dx, dy) => cdp.send('Input.dispatchMouseEvent', { type: 'mouseWheel', x: 60, y: 560, deltaX: dx, deltaY: dy }, viewInput());
    const clear = async (what) => {
      await sleep(500);
      const now = await seen();
      if (!now || !now.tappable || now.covered > 0) { await shot('mark-clear-fail.png'); throw new Error(`${what}：贴身条盖着图钉：${JSON.stringify(now)}`); }
      return now;
    };
    try {
      await key('Escape', 'Escape', 27);
      await seeAll();
      await until('图钉出来了', () => deepHas(pin));
      await mouseClick(await center('#root [data-wb-id="e4"]'));
      await until('选中了', () => evaluate(viewContext, "Boolean(document.querySelector('.ca-chrome .cc-pop:not([hidden]) button'))"));
      await sleep(400);
      const first = await seen();
      // 画布往上挪，让上面放不下、贴身条只能去下面，也就是图钉那一头。
      await wheel(0, Math.round(first.top - 62));
      const low = await clear('挪到顶上');
      if (Math.abs(low.top - 62) > 30) throw new Error(`这一步没摆成：${JSON.stringify(low)}`);
      await wheel(24, 0);
      const beside = await clear('横着挪一下');
      if (beside.below !== low.below) throw new Error(`横着挪一下，贴身条换了一边：${JSON.stringify([low, beside])}`);
      return `图钉点得到，贴身条在${low.below ? '下面让开' : '上面'}：顶 ${Math.round(low.popTop)}，图钉顶 ${Math.round(low.pinTop)}`;
    } finally {
      await comments.remove(fileId, made.id).catch(() => {});
      await key('Escape', 'Escape', 27);
      await seeAll();
    }
  });

  // 事件流一直连不上（503）时重新打开：白板上已有的批注（新加一条没处理的）、版本列表、保存状态都在，不靠任何实时事件；
  // 栏上保存状态照快照是「已保存」，同时看得出断开了；事件流连上后断开的提示消失。
  await step('reopen-no-live-events', '白板上已有批注时，事件流一直连不上也照样打开：批注、版本列表有内容，保存状态是已保存且看得出断开，不靠任何实时事件', async () => {
    const { threads } = await comments.list(fileId);
    const like = threads.find((one) => one.id === threadId) ?? threads[0];
    if (!like) throw new Error('前面没加上批注');
    const opened = await comments.create(fileId, { anchor: like.anchor, label: like.label, location: like.location, text: '启动时就该看到的批注' });
    await buffer.flush(fileId);
    const savedBefore = (await buffer.snapshot(fileId)).saved;
    const fromRequest = requests.length;
    net.blocked = true;
    try {
      await reloadView();
      await waitRendered();
      await seeAll();
      await until('批注的图钉出现', () => deepHas(`[data-comment-pin="${opened.id}"]`));
      const expected = '已保存 · 和插件断开了，正在重连';
      const status = await until(`栏上是「${expected}」`, async () => (await statusText()) === expected && expected).catch(async (error) => {
        const writes = requests.slice(fromRequest).filter((path) => path.endsWith('/write'));
        throw new Error(`${error.message}：栏上是「${await statusText()}」；重新载入前模块 saved=${savedBefore}，这次启动的页面发了 ${writes.length} 个写请求`);
      });
      // 刚载入的编辑器还在安顿（批注图钉出来），第一次点可能落空：稍等，点不开再试一次。
      await sleep(500);
      const listed = (await hands.versions().catch(() => hands.versions())).map(({ text }) => text).join('；');
      if (!/你/.test(listed) || !/助手/.test(listed)) throw new Error(`名字那一层里没列全：${listed}`);
      const seen = await sync();
      if (seen.events !== 0 || seen.connected) throw new Error(`事件流应一直没连上、没收到事件：连着 ${seen.connected}，事件 ${seen.events} 条`);
      net.blocked = false;
      await until('事件流恢复后连上', async () => (await sync()).connected, 10_000);
      const after = await until('连上后栏上回到「已保存」', async () => (await statusText()) === '已保存' && '已保存');
      return `连上后栏上「${after}」；事件流回答 503（试了 ${seen.connections.length} 次），页面收到事件 0 条；批注 ${opened.id} 的图钉在画面上；栏上「${status}」；版本：${listed.slice(0, 160)}`;
    } finally {
      net.blocked = false;
      await comments.setResolved(fileId, opened.id, true).catch(() => {});
    }
  });

  // 全部文件：名字那一层里点它，同一页里到首页（列出 sample.board.json），有一行回得去。
  await step('switch-board', '名字里的「全部文件」：同一页里到首页，有一行回得去；「上次打开」还是这一份', async () => {
    await until('换之前记着 sample.board.json', async () => (await lastOpened()) === 'sample.board.json');
    await evaluate(viewContext, 'window.__harnessStayed = true');
    await openSwitch();
    await atHome();
    if (!(await stayed())) throw new Error('页面重新载入了');
    if ((await evaluate(viewContext, "document.querySelector('.ca-files-back')?.textContent")) !== '‹ 回到「Coda Artifacts 示例白板」') throw new Error('没有回去的那一行');
    await stillLast('sample.board.json');
    return `首页：${(await entryText()).replace(/\s+/g, ' ')}；页面没有重新载入，有一行回得去，「上次打开」还是它`;
  });
  // 按路径打开：先输入工作目录外的、不是白板的，一个写明原因、一个说没有找到；再粘贴带引号的绝对路径，打开 notes/second.board.json。
  const SECOND = join(WORKSPACE, 'notes', 'second.board.json');
  const typePath = async (text) => {
    await evaluate(viewContext, "document.querySelector('#ca-entry .ca-files-find input').value = ''");
    await mouseClick(await center('#ca-entry .ca-files-find input'));
    await cdp.send('Input.insertText', { text }, page);
    await until(`输入框里是「${text}」`, () => evaluate(viewContext, `document.querySelector('#ca-entry .ca-files-find input').value === ${JSON.stringify(text)}`));
    await key('Enter', 'Enter', 13);
  };
  const entryError = (word) => until(`入口写明「${word}」`, async () => {
    const text = await evaluate(viewContext, "document.querySelector('#ca-entry .ca-files-fault').textContent");
    return text.includes(word) && text;
  });
  let secondId = null;
  await step('open-by-path', '按路径打开：工作目录外的写明原因，打不开的格式说没有找到；带引号的绝对路径能打开', async () => {
    await mkdir(join(WORKSPACE, 'notes'));
    const second = JSON.parse(fixtureText);
    Object.assign(second.items.find((item) => item.id === 'e1'), { id: 'second-title', text: '第二块白板独有标题' });
    await writeFile(SECOND, JSON.stringify(second));
    await writeFile(join(WORKSPACE, 'notes', 'todo.txt'), 'x');
    const outsideFile = `${WORKSPACE}-outside.board.json`; // 工作目录旁边，确实存在的白板
    await writeFile(outsideFile, fixtureText);
    await typePath(outsideFile);
    const outside = await entryError('不在会话的工作目录之内').finally(() => rm(outsideFile, { force: true }));
    await typePath('notes/todo.txt');
    const notBoard = await until('写明没有找到', () => evaluate(viewContext, "document.querySelector('.ca-files-no')?.textContent === '没有找到「notes/todo.txt」' && '没有找到'"));
    await typePath(`"${SECOND}"`);
    await until('编辑器打开了 notes/second.board.json', () => evaluate(viewContext, "document.getElementById('ca-entry').hidden && document.querySelector('#ca-shell .ca-path').textContent === 'notes/second.board.json'"))
      .catch(async (error) => { throw new Error(`${error.message}；入口：${await entryText()}`); });
    await waitRendered();
    secondId = (await buffer.open({ session: SESSION, path: 'notes/second.board.json' })).id;
    await until('「上次打开」记成 notes/second.board.json', async () => (await lastOpened()) === 'notes/second.board.json');
    return `工作目录外：「${outside}」；不是白板：「${notBoard}」；粘贴「"${SECOND}"」后打开 notes/second.board.json，编辑器画出 ${fixtureItems} 个元素，「上次打开」记成它`;
  });
  await step('context-switch', '复用视图切会话，按各自的上次打开恢复白板、发送目标和写入归属', async () => {
    await evaluate(viewContext, `window.contextCount = 0; coda.on('context', () => ++window.contextCount)`);
    const switchContext = async (session, args = hostArgs.get(session) ?? null) => {
      hostArgs.set(session, args);
      hostSession = session;
      const count = await evaluate(viewContext, 'window.contextCount');
      const opening = session === SESSION ? hostOpenings.get(session) ?? 1 : args ? 2 : 0; // 切回来时照那个会话原来那一次给，和真的宿主一样
      const event = { codaView: 'event', name: 'context', value: { session, args, opening } };
      await cdp.send('Runtime.evaluate', { expression: `document.getElementById('view').contentWindow.postMessage(${JSON.stringify(event)}, '*')` }, page);
      await until('原视图收到 context', () => evaluate(viewContext, `window.contextCount === ${count + 1}`));
    };
    const checkBoard = async (session, path) => {
      await until(`${session} 打开 ${path} 并默认发给本会话`, () => evaluate(viewContext, `
        document.querySelector('.ca-path').textContent === ${JSON.stringify(path)} &&
        __codaArtifacts.sync?.connected`));
      await until('默认发给本会话', () => evaluate(viewContext, `openartifacts.use('recipients').then((one) => one.get().chosen === ${JSON.stringify(session)})`));
      await waitRendered();
      await until('只留一条事件流', () => net.streams.size === 1);
    };
    const checkSecond = async () => {
      const ids = await shownIds();
      if (!(await shownText('second-title'))?.includes('第二块白板独有标题') || ids.includes('prototype')) {
        throw new Error(`第二块白板的内容不对：${ids.join('、')}`);
      }
    };
    await checkSecond();
    let pastedId;
    try {
      await step('entry-retry', '目录读取失败可重试，文件多时只列最近的 50 个', async () => {
        net.refuseList = true;
        try {
          await switchContext(OTHER);
          await until('读取失败时显示原因与重试按钮，不误报为空', () => evaluate(viewContext, `
            document.querySelector('.ca-files-note[role="status"]')?.innerText.includes('测试台无法读取目录') &&
            document.querySelector('.ca-files-note button').getClientRects().length > 0 && !document.querySelector('[data-sample]')`));
        } finally {
          net.refuseList = false;
        }
        const dir = await mkdtemp(join(WORKSPACE, 'zz-'));
        try {
          // 时间写得很旧：不把本来就在的几块挤出「最近的」，后面还要从列表里找它们。
          await Promise.all(Array.from({ length: 60 }, async (_, i) => {
            await writeFile(join(dir, `${i}.board.json`), '{}');
            await utimes(join(dir, `${i}.board.json`), new Date(0), new Date(0));
          }));
          await mouseClick(await center('#ca-entry .ca-files-note button'));
          await until('重试后列出来', () => evaluate(viewContext, "Boolean(document.querySelector('.ca-files-kinds')) && document.querySelectorAll('.ca-files-card').length > 0"));
          await evaluate(viewContext, "document.querySelector('.ca-files-kinds:not([hidden]) [data-kind=\"board\"], .ca-files [data-all=\"board\"]')?.click()");
          await until('只列最近的 50 个', () => evaluate(viewContext, `
            document.querySelectorAll('.ca-files-card').length === 50 && document.querySelector('.ca-files-note[role="status"]').hidden`));
        } finally {
          await rm(dir, { recursive: true, force: true });
        }
        return '目录出错时列出原因，可重试。重试后只列最近的 50 个';
      });
      await until('新会话回到入口，旧画布和名字已收起', () => evaluate(viewContext, `
        !document.getElementById('ca-entry').hidden && !document.getElementById('root').childElementCount &&
        !document.querySelector('.ca-chrome') && !!document.querySelector('[data-path="sample.board.json"]')`));
      await step('entry-create', '已有白板时也能新建并打开一块空白板', async () => {
        await mouseClick(await center('#ca-entry .ca-files-new'));
        await until('名字框得了焦点', () => evaluate(viewContext, "document.activeElement?.placeholder === '名字'"));
        await cdp.send('Input.insertText', { text: '新项目' }, viewInput());
        await until('写明存成什么', () => evaluate(viewContext, "document.querySelector('.ca-files-foot small').textContent === '存成 新项目.board.json'"));
        await mouseClick(await center('#ca-entry .ca-files-foot button'));
        await until('新白板已打开', () => evaluate(viewContext, `
          document.getElementById('ca-entry').hidden && document.querySelector('.ca-chrome .cc-tl .cc-name')?.textContent === '新项目' &&
          document.querySelector('.ca-path').textContent === '新项目.board.json' && __codaArtifacts.sync?.connected`));
        const created = JSON.parse(await readFile(join(WORKSPACE, '新项目.board.json'), 'utf8'));
        if (created.title !== '新项目' || created.items.length || (await shownIds()).length) throw new Error('新建白板的标题或内容不对');
        return '入口保留了已有白板，新建的「新项目」内容为空并已打开';
      });
      await step('editor-chinese', '新白板标题跟随更新，中文的「对整块说一句」和贴纸搜索可用', async () => {
        await until('空白板可以交互', () => evaluate(viewContext, `
          __codaArtifacts.boot?.done && ${READY}`));
        const { id } = await buffer.open({ session: OTHER, path: '新项目.board.json' });
        await buffer.write(id, [{ op: 'update', path: 'board/meta', patch: { title: '方案讨论' } }], { actor: 'agent', session: OTHER });
        await until('左上名字收到标题改动', () => evaluate(viewContext, "document.querySelector('.ca-chrome .cc-tl .cc-name').textContent === '方案讨论'"));
        // 对整块说一句：Mac 按 ⌘K（没选中东西），iPhone 点右上的「批注」，都停在「全部批注」顶上那个框。
        if (IOS) await mouseClick(await center('.ca-chrome .cc-tr [data-id="comments"]'));
        else await key('k', 'KeyK', 75, 4);
        const whole = '[data-comments-composer] textarea';
        await until('对整块说一句的框用中文提示', async () => (await deepHas(whole))
          && evaluate(viewContext, `${DEEP}(${JSON.stringify(whole)})[0].placeholder.includes('对整块白板说一句')`));
        if (IOS) await shot('say-narrow.png');
        await mouseClick(await center('.ca-chrome [data-id="close-block"]'));
        await until('那一块收起', async () => !await deepHas(whole));
        await hands.open(...(IOS ? ['add', '.cc-plus'] : ['image', '.cc-bar']));
        const search = '[role="searchbox"][aria-label="搜索贴纸"]';
        await until('出现贴纸搜索', () => deepHas(search));
        await typeInto(search, '点赞');
        await until('中文搜索命中点赞贴纸', () => deepHas(IOS ? '.wb-tools-strip [aria-label="贴纸 · 点赞"]' : '[data-sticker-cell][aria-label="选择贴纸 · 点赞"]'));
        if (IOS) await shot('sticker-narrow.png');
        return '白板标题从「新项目」变成「方案讨论」，对整块说一句的框是中文提示，搜索「点赞」命中贴纸';
      });
      await switchContext(OTHER, { path: 'sample.board.json' });
      await checkBoard(OTHER, 'sample.board.json');
      const sampleIds = await shownIds();
      if (!sampleIds.includes('prototype') || sampleIds.includes('second-title')) throw new Error(`示例白板的内容不对：${sampleIds.join('、')}`);
      await evaluate(viewContext, `window.originalCanvas = document.querySelector('#root [data-wb-id="e5"]'); void 0`);
      await switchContext(OTHER, { path: 'sample.board.json' });
      if (!await evaluate(viewContext, 'window.originalCanvas?.isConnected')) throw new Error('相同 context 重载了画布');
      const text = '同目录会话写入';
      await pasteInView(harness(), { text });
      const added = await until('示例白板收到编辑器的粘贴', async () => (await moduleElements()).find((item) => item.data.text === text));
      pastedId = added.path.slice('elements/'.length);
      await until('画布显示粘贴的元素', async () => (await shownText(pastedId))?.includes(text));
      const { versions } = await tool('versions', { file: 'sample.board.json' });
      if (versions[0].session !== OTHER || versions[0].actor !== 'person') throw new Error('写入归属错误');
      await waitSaved();
      if ((await moduleElements()).filter((item) => item.data.text === text).length !== 1) throw new Error('切换后一次粘贴新增了多个元素');
      // 正看着它的旧版本时切走：回来不该还停在旧版本上。
      await hands.look(versions[1].version);
    } finally {
      // 后面的删文件检查需要视图回到原会话的第二块白板。
      await switchContext(SESSION);
      await checkBoard(SESSION, 'notes/second.board.json');
    }
    await checkSecond();
    if ((await shownIds()).includes(pastedId) || await hands.reviewing()) throw new Error('切回后仍显示另一会话的编辑，或还在看它的旧版本');
    return '原页面切到同目录会话，打开 sample.board.json，写入记在该会话，切回恢复 notes/second.board.json';
  });
  // 文件被删：栏下写明原因（模块的 missing）。再重启模块（缓冲层关掉、重新 activate，同一个状态目录）：视图重连时模块不认这个文件了（not_found），
  // 视图停止重连，栏上写明原因，给「重新打开」「换一个文件」；编辑器里的元素还在。
  await step('file-gone', '文件被删后栏下写明原因；模块不认这个文件后不再重连，元素还在', async () => {
    if (!secondId) throw new Error('前面没按路径打开 notes/second.board.json');
    const goneText = () => evaluate(viewContext, "(({ hidden, innerText }) => (hidden ? '' : innerText))(document.getElementById('ca-gone'))");
    await rm(SECOND);
    const missing = await until('栏下写明文件不在了', async () => (await goneText()).includes('文件不在了') && goneText());
    await buffer.close().catch(() => {}); // 文件不在了，写回不了的改动留在 ops.jsonl 里等下次载入（这里没有改动）
    await activate(starts.wrap(coda), { heartbeatMs: HEARTBEAT_MS, ...starts.options });
    const stopped = await until('栏下写明不再同步', async () => (await goneText()).includes('已停止同步') && goneText(), 15_000);
    const eventsPath = `/service/files/files/${secondId}/events`;
    const count = () => requests.filter((path) => path === eventsPath).length;
    const before = count();
    await sleep(6000); // 比最长的重连等待（5 秒）还长
    if (count() !== before) throw new Error(`停止同步后又发了 ${count() - before} 次事件流请求`);
    const status = await statusText();
    const buttons = await evaluate(viewContext, "[...document.querySelectorAll('#ca-gone button')].map((b) => b.textContent).join('、')");
    const shown = (await shownIds()).length;
    if (shown < fixtureItems) throw new Error(`编辑器里的元素少了：${shown} 个`);
    if (!/重新打开/.test(buttons) || !/换一个文件/.test(buttons)) throw new Error(`栏下的按钮不对：${buttons}`);
    return `删文件后：「${missing.replace(/\s+/g, ' ')}」\n模块重启后：「${stopped.replace(/\s+/g, ' ')}」；栏上「${status}」；之后 6 秒没有再请求事件流（共 ${before} 次）；编辑器里还有 ${shown} 个元素`;
  });

  // 同步已停（上一项）、编辑器里还有送不出去的改动时点「换一个文件」：栏下「连不上这块白板」和确认同时出现，上下排开、文字和按钮都看得全、点得到
  // （用真实的鼠标点，iPhone 尺寸也一样）；确认开着时点「重新打开」，换成对「重新打开」的确认（以最后一次为准）。收尾撤销这处改动，后面的检查照常。
  await step('leave-over-gone', '同步已停、有送不出去的改动时点「换一个文件」：断连提示和确认并排，都看得全、点得到；点「重新打开」换成对它的确认', async () => {
    const hits = (selectors) => evaluate(viewContext, `${JSON.stringify(selectors)}.map((selector) => {
      const node = document.querySelector(selector);
      const { x, y, width, height } = node.getBoundingClientRect();
      const hit = document.elementFromPoint(x + width / 2, y + height / 2);
      return width > 0 && height > 0 && (hit === node || node.contains(hit));
    })`);
    await evaluate(viewContext, 'window.__harnessStayed = true');
    try {
      await leaveEdit('停止同步后的改动');
      await until('编辑器里有送不出去的改动', async () => (await evaluate(viewContext, 'window.__openArtifactsSync?.pending ?? 0')) > 0);
      await openSwitch();
      const asked = await until('页内出现确认', async () => (await leaveText()) && leaveText());
      if (!asked.includes('没能先存上') || !asked.includes('去全部文件')) throw new Error(`确认写得不对：${asked}`);
      const goneText = await evaluate(viewContext, "(({ hidden, innerText }) => (hidden ? '' : innerText))(document.getElementById('ca-gone'))");
      if (!goneText.includes('已停止同步')) throw new Error(`断连提示不见了：${goneText}`);
      const rects = await evaluate(viewContext, "['ca-gone', 'ca-leave'].map((id) => document.getElementById(id).getBoundingClientRect().toJSON())");
      if (rects[0].bottom > rects[1].top) throw new Error(`断连提示（到 ${rects[0].bottom}）和确认（从 ${rects[1].top}）叠在一起`);
      const seen = await hits(['#ca-gone .ca-gone-text', '#ca-gone [data-action="reopen"]', '#ca-gone [data-action="switch"]', '#ca-leave .ca-leave-text', '#ca-leave [data-action="discard"]', '#ca-leave [data-action="stay"]']);
      if (!seen.every(Boolean)) throw new Error(`断连提示的文字、按钮或确认的文字、按钮被盖住、点不到：${JSON.stringify(seen)}`);
      // 确认开着时点断连提示里的「重新打开」：换成对「重新打开」的确认，只有一个确认。
      await mouseClick(await center('#ca-gone [data-action="reopen"]'));
      const replaced = await until('确认换成「重新打开」', async () => { const text = await leaveText(); return text.includes('现在重新打开') && text; });
      if (!(await stayed())) throw new Error('点「重新打开」后页面直接换掉了，没有先确认');
      const bars = await evaluate(viewContext, "[...document.querySelectorAll('#ca-leave')].filter((node) => !node.hidden).length");
      if (bars !== 1) throw new Error(`确认应只有一个：${bars}`);
      return `断连提示「${goneText.replace(/\s+/g, ' ')}」（到 ${Math.round(rects[0].bottom)}）和确认（从 ${Math.round(rects[1].top)}）上下排开，文字和按钮中心命中的都是自己；确认开着时点「重新打开」，确认换成「${replaced.replace(/\s+/g, ' ')}」`;
    } finally {
      await evaluate(viewContext, "document.querySelector('#ca-leave [data-action=\"cancel\"], #ca-leave [data-action=\"stay\"]')?.click()").catch(() => {});
      await key('Escape', 'Escape', 27);
      await key('z', 'KeyZ', 90, process.platform === 'darwin' ? 4 : 2, ['undo']);
      await until('撤销后编辑器没有待发的改动', async () => (await evaluate(viewContext, 'window.__openArtifactsSync?.pending ?? 0')) === 0, 5000).catch(() => {});
    }
  });

  // 文件不在时点「重新打开」、跳回入口被挡（入口地址回答 204，像 Coda 客户端取消了导航）：栏下写明退路、能再试；收起后
  // 「连不上这块白板」的两个按钮可见、各自在自己的位置上是最上层（点得到）。「上次打开」没变，下一项照常。
  await step('reload-dismiss', '文件不在时「重新打开」跳不动：栏下写明再试一次、还不行退出重开；关掉后「重新打开」「换一个文件」可见、可点', async () => {
    const reloadBar = () => evaluate(viewContext, "(({ hidden, innerText }) => (hidden ? '' : innerText))(document.getElementById('ca-reload'))");
    net.holdEntry = true;
    try {
      const held = net.heldEntries;
      await evaluate(viewContext, "window.__harnessStayed = true; document.querySelector('#ca-gone [data-action=\"reopen\"]').click()");
      await until('入口地址被请求了一次', () => net.heldEntries > held);
      // 等多久才显示由单测（假时钟）核对；这里不按真实时长断言，机器忙时会偶发失败。
      const text = await until('栏下写明没能重新载入', async () => (await reloadBar()).includes('没能重新载入视图') && reloadBar(), 5000, 20);
      if (!(await stayed())) throw new Error('页面换掉了，没有留在原处');
      if (!text.includes('再试一次；还不行就退出 Coda 重开。')) throw new Error(`说明不对：${text}`);
      const buttons = await evaluate(viewContext, "[...document.querySelectorAll('#ca-reload button')].filter((b) => !b.hidden).map((b) => b.textContent).join('、')");
      if (buttons !== '再试一次、关闭') throw new Error(`栏下的按钮不对：${buttons}`);
      const again = net.heldEntries;
      await mouseClick(await center('#ca-reload [data-action="reload"]'));
      await until('「再试一次」又请求了入口', () => net.heldEntries > again);
      await until('又写明没能重新载入', async () => (await reloadBar()).includes('没能重新载入视图'), 5000, 20);
      await mouseClick(await center('#ca-reload [data-action="dismiss"]'));
      await until('提示栏收起了', async () => (await reloadBar()) === '');
      const reachable = await evaluate(viewContext, `['reopen', 'switch'].map((action) => {
        const button = document.querySelector('#ca-gone [data-action="' + action + '"]');
        const { x, y, width, height } = button.getBoundingClientRect();
        return !document.getElementById('ca-gone').hidden && width > 0 && document.elementFromPoint(x + width / 2, y + height / 2) === button;
      })`);
      if (!reachable.every(Boolean)) throw new Error(`收起后「重新打开」「换一个文件」点不到：${JSON.stringify(reachable)}`);
      const last = await lastOpened();
      if (last !== 'notes/second.board.json') throw new Error(`「上次打开」应不变：${last}`);
      return `栏下：「${text.replace(/\s+/g, ' ')}」，按钮 ${buttons}；收起后「重新打开」「换一个文件」可见、在最上层；「上次打开」仍是 ${last}`;
    } finally {
      net.holdEntry = false;
    }
  });
  // 点栏下的「重新打开」：上次的白板（notes/second.board.json）不在了，停在入口并写明原因；再从列表里打开 sample.board.json，后面的诊断照常。
  await step('reopen-missing', '「重新打开」时那块白板不在了：回到入口并写明原因，换一个照常打开', async () => {
    const stale = viewContext;
    await evaluate(viewContext, "document.querySelector('#ca-gone [data-action=\"reopen\"]').click()");
    viewContext = await findView(stale);
    await recordPointer(viewContext);
    const reason = await until('入口写明上次的白板打不开', async () => {
      const seen = await evaluate(viewContext, "({ entry: !document.getElementById('ca-entry').hidden, reason: document.querySelector('#ca-entry .ca-files-fault')?.textContent ?? '', listed: Boolean(document.querySelector('#ca-entry [data-path=\"sample.board.json\"]')) })");
      return seen.entry && seen.listed && seen.reason.includes('「second」打不开') && seen.reason;
    }).catch(async (error) => { throw new Error(`${error.message}；入口：${await entryText()}`); });
    await mouseClick(await center('#ca-entry [data-path="sample.board.json"]'));
    await waitRendered();
    await until('事件流连上了', async () => (await sync()).connected);
    return `入口：「${reason}」，从列表打开 sample.board.json，${await consistent()}`;
  });

  // 模块这会儿记不下东西（出错）不挡路：照样到首页；单份页停在列表上本来就不用记。之后再打开 sample.board.json，后面的检查照常用这一页。
  await step('reload-stuck', '模块记不下东西时点「全部文件」：照样到首页、不整页载入', async () => {
    await until('之前记着 sample.board.json', async () => (await lastOpened()) === 'sample.board.json');
    net.refuseKeep = true;
    try {
      await evaluate(viewContext, 'window.__harnessStayed = true');
      await openSwitch();
      await atHome();
      if (!(await stayed())) throw new Error('页面重新载入了');
      await stillLast('sample.board.json');
      return '首页照常打开，页面没有重新载入；「上次打开」还是 sample.board.json';
    } finally {
      net.refuseKeep = false;
      await backToBoard();
    }
  });

  // 编辑器自己起的 Worker：whiteboard-looks 给示例里的水彩图上色，要经 blob 地址起来并回过消息。
  const looksNow = () => evaluate(viewContext, "__codaArtifacts.workers.filter((w) => w.name === 'whiteboard-looks')");
  const looksLine = (looks) => looks.map((w) => `${w.url}：${w.via}，收到消息 ${w.messages} 条${w.error ? `，出错：${w.error}` : ''}`).join('\n') || '编辑器没有起 whiteboard-looks';
  await seeAll().catch(() => {});
  results.push(await until('编辑器起的 whiteboard-looks 回过消息或出错', async () => {
    const looks = await looksNow();
    return looks.length && looks.every((w) => w.messages > 0 || w.error) && looks;
  }).then((looks) => ({
    id: 'editor-worker', label: '编辑器起的 Worker 回过消息（whiteboard-looks）',
    status: looks.every((w) => w.via === 'blob' && !w.error && w.messages > 0) ? 'pass' : 'fail', detail: looksLine(looks),
  }), async (error) => ({
    id: 'editor-worker', label: '编辑器起的 Worker 回过消息（whiteboard-looks）', status: 'fail', detail: `${error.message}\n${looksLine(await looksNow())}`,
  })));

  // 诊断「编辑器的 Worker」的判定能区分各种反例：拿真实的 trace，只把编辑器起过的 Worker 换成 `records`。
  // `records` 是在视图里求值的表达式，其中 scripts 是清单里的脚本地址（[0] 是 whiteboard-looks 的），looks(fields) 造一条 whiteboard-looks 的记录。
  const workerCase = async (id, label, records, status, word) => {
    const result = await evaluate(viewContext, `import(${JSON.stringify(`${ORIGIN}/view/view/host/probes.mjs`)}).then((probes) => {
      const scripts = [...__codaArtifacts.workerScripts.keys()];
      const looks = (fields) => ({ url: scripts[0], name: 'whiteboard-looks', via: 'blob', messages: 0, ...fields });
      return probes.editorWorkerCheck({ ...__codaArtifacts, workers: ${records} });
    })`).catch((error) => ({ status: '没跑完', detail: error.message }));
    results.push({
      id, label, status: result.status === status && result.detail.split('\n')[0].includes(word) ? 'pass' : 'fail',
      detail: `判定结果为 ${result.status}（应为 ${status}，判定行应写明「${word}」）\n${result.detail}`,
    });
  };
  await workerCase('worker-none', '编辑器 Worker 判定的反例：没起', '[]', 'unverified', '没起');
  await workerCase('worker-silent', '编辑器 Worker 判定的反例：起了没回包', '[looks()]', 'fail', '起了没回包');
  await workerCase('worker-error', '编辑器 Worker 判定的反例：启动报错', "[looks({ error: '加载或运行出错' })]", 'fail', '启动报错');
  await workerCase('worker-foreign-error', '编辑器 Worker 判定的反例：清单外的 Worker 报错', "[looks({ messages: 1 }), { url: 'blob:null/foreign', name: 'foreign', via: 'direct', messages: 0, error: '加载或运行出错' }]", 'fail', 'foreign 出错');
  // 构造同步抛错：经真正的包装起一个 type 不合法的 Worker，平台同步抛 TypeError；包装要把它记下再抛出。用完从 trace 里拿走，不影响后面的诊断。
  await workerCase('worker-sync-throw', '编辑器 Worker 判定的反例：构造函数同步抛错', `(() => {
    const before = __codaArtifacts.workers.length;
    let threw = null;
    try {
      new Worker(URL.createObjectURL(new Blob([''], { type: 'text/javascript' })), { type: 'bogus' });
    } catch (error) {
      threw = error;
    }
    const records = __codaArtifacts.workers.splice(before);
    if (!threw) throw new Error('包装没有把构造时的错误抛给调用方');
    return [looks({ messages: 1 }), ...records];
  })()`, 'fail', '构造时抛错');
  await workerCase('worker-looks-silent', '编辑器 Worker 判定的反例：whiteboard-looks 没回包而别的 Worker 回了', "[looks(), { url: 'blob:null/another-worker', name: 'another-worker', via: 'blob', messages: 3 }]", 'fail', '（起了没回包）：whiteboard-looks');

  // 在外壳的「⋯」里打开诊断面板，等模块回音存好了（diagnostics-saved）再读那个文件。
  const savedCount = posted.length;
  const opened = await evaluate(viewContext, `(() => {
    window.__codaArtifacts.diagnose(); // 打开着文件时页面上没有诊断的按钮（首页上有）
    return !document.getElementById('ca-diagnostics').hidden;
  })()`);
  const diagnosticsDir = join(STATE, 'diagnostics');
  /** 模块回音存好了的、第 `from` 条之后的消息里第一个满足 `test` 的（存好了才读文件，不会读到一半）。 */
  const savedAfter = (from, test = () => true) => posted.slice(from).find((message) => message.type === 'diagnostics-saved' && test(message));
  const file = await until('模块回音诊断存好了', async () => savedAfter(savedCount, (message) => !message.boot)?.file, 60_000).catch(() => null);
  const footer = await evaluate(viewContext, "document.querySelector('#ca-diagnostics .ca-diag-saved').textContent");
  const panelShot = await shot('diagnostics.png');

  let report = null;
  if (file) {
    report = JSON.parse(await readFile(file, 'utf8'));
    results.push(...report.checks);
  }
  // 面板顶部的总结只按各项结论写：这次的总结要和各项一致；有未验证或不通过的项时不能写「全部可用」。
  const summary = await evaluate(viewContext, `import(${JSON.stringify(`${ORIGIN}/view/view/host/shell.mjs`)}).then(({ summarize }) => {
    const item = (status) => ({ id: status, label: status, status, detail: '' });
    return {
      shown: document.querySelector('#ca-diagnostics .ca-diag-state').textContent,
      expected: __codaArtifacts.report ? summarize(__codaArtifacts.report.checks) : null,
      unverified: summarize([item('pass'), item('info'), item('unverified')]),
      both: summarize([item('pass'), item('fail'), item('unverified')]),
      clean: summarize([item('pass'), item('info')]),
    };
  })`);
  results.push({
    id: 'diagnostics-summary', label: '诊断面板的总结照各项结论写',
    status: summary.shown === summary.expected && summary.unverified === '1 项未验证' && summary.both === '1 项不通过，1 项未验证' && summary.clean === '全部可用' ? 'pass' : 'fail',
    detail: `这次面板顶部：「${summary.shown}」（按各项应为「${summary.expected}」）\n反例：有一项未验证 →「${summary.unverified}」（应为「1 项未验证」）；不通过和未验证各一项 →「${summary.both}」（应为「1 项不通过，1 项未验证」）；只有通过和记录 →「${summary.clean}」（应为「全部可用」）`,
  });
  // 报告带事件流每条连接的时序（开始、回答头、前几块的到达时间和累计字节）。
  const streamTrace = (meta) => {
    const connections = meta?.stream?.connections ?? [];
    const complete = connections.length > 0 && connections.every((c) => Number.isFinite(c.start) && Array.isArray(c.chunks) && c.chunks.every((chunk) => Number.isFinite(chunk.at) && Number.isFinite(chunk.bytes)))
      && connections.some((c) => c.headers !== null && c.chunks.length > 0);
    return { complete, text: `事件流连接 ${connections.length} 条${connections.length ? `，最后一条：开始 ${connections.at(-1).start}，回答头 ${connections.at(-1).headers}，前 ${connections.at(-1).chunks.length} 块 ${JSON.stringify(connections.at(-1).chunks.slice(0, 3))}` : ''}` };
  };
  const manualStream = streamTrace(report?.meta);
  results.push({
    id: 'diagnostics-file', label: '诊断面板与写入状态目录，报告带事件流的连接时序', status: opened && file && manualStream.complete ? 'pass' : 'fail',
    detail: `从「⋯」打开面板：${opened ? '是' : '否'}；状态目录里的文件：${file ?? '没有'}\n面板底部：${footer}\n${manualStream.text}`,
  });

  // 传输测试：之前的各次启动、手动诊断都没发过它的请求；点面板上的「传输测试」，五种情况都记全，面板列出，存进 diagnostics/（文件名带 -transport）。
  await step('transport-test', '传输测试只在点按钮时跑：五种情况都记下回答头、各块的到达时间和累计字节、到齐时间，面板列出并存进 diagnostics/', async () => {
    if (net.transportRequests) throw new Error(`点按钮之前就有 ${net.transportRequests} 个传输测试的请求`);
    const from = posted.length;
    await evaluate(viewContext, `document.querySelector('#ca-diagnostics [data-action="transport"]').click()`);
    const saved = await until('传输测试存好了', async () => savedAfter(from, (message) => !message.boot && message.file.endsWith('-transport.json'))?.file, 60_000);
    const { transport, meta } = JSON.parse(await readFile(saved, 'utf8'));
    const rows = await evaluate(viewContext, "[...document.querySelectorAll('#ca-diagnostics .ca-transport-list [data-check]')].map((row) => row.dataset.check)");
    const lines = transport.cases.map((one) => `${one.id}：回答头 ${one.headersMs} 毫秒，载荷 ${one.payloadMs ?? '没到齐'} 毫秒，${one.count} 块 ${one.bytes} 字节，前几块 ${JSON.stringify(one.chunks.slice(0, 3))}`);
    const full = transport.cases.length === 5 && transport.cases.every((one) => one.headersMs !== null && one.payloadMs !== null && one.chunks.length > 0
      && one.chunks.every((chunk) => Number.isFinite(chunk.ms) && Number.isFinite(chunk.bytes)) && one.chunks.at(-1).bytes === one.bytes);
    const c = transport.cases.find((one) => one.id === 'c');
    if (!full || c.bytes < 200 * 1024 || rows.length !== 5 || meta.kind !== 'transport') throw new Error(`记得不全：面板 ${rows.length} 行，kind ${meta.kind}\n${lines.join('\n')}`);
    return `${saved}，传输测试的请求 ${net.transportRequests} 个（之前 0 个）\n${lines.join('\n')}`;
  });

  // 启动慢了：模块过了上限才回答 files/open（测试台先扣住这个请求）。先记下「上次打开」再重新载入视图，视图直接去打开它：
  // 过了上限，外壳写明「「打开文件」已等 10 秒还没回答」、给「重新载入」「关掉视图」；马上自动存一份启动记录，随后在限定时间内补上探针的结果
  // （白板相关项记为未到这一步，见 diagnostics-not-reached）。之后放开那个请求：白板照常打开，提示收起，同一份报告补上迟到完成和启动完成的时间。
  // 前面的各次正常启动（重新载入、换白板、重新打开）都不该自动存诊断。每次读文件前都等模块回音存好了。
  const reports = async () => {
    const names = existsSync(diagnosticsDir) ? await readdir(diagnosticsDir) : [];
    return Promise.all(names.filter((name) => name.endsWith('.json')).map(async (name) => ({ name, report: JSON.parse(await readFile(join(diagnosticsDir, name), 'utf8')) })));
  };
  // 启动自动存的那些；前面换文件时记下的留据（reason 为 note）不算。
  const autoReports = async () => (await reports()).filter(({ report }) => report.meta.auto && report.meta.auto.reason !== 'note');
  /** 第 `from` 条消息之后，自动存的报告存好了、内容满足 `test` 的那一份（读的是回音指的文件）。 */
  const autoSaved = (from, test) => until('自动存的诊断存好了', async () => {
    for (const message of posted.slice(from).filter((one) => one.type === 'diagnostics-saved' && one.boot).reverse()) {
      const saved = JSON.parse(await readFile(message.file, 'utf8'));
      if (test(saved)) return { file: message.file, report: saved };
    }
    return null;
  }, 40_000);
  let autoReport = null;
  await step('startup-slow', '模块请求过了上限才回答：先提示「已等 N 秒还没回答」和两个按钮、马上自动存诊断；回答到了白板照常打开、提示收起，同一份报告补上完成时间', async () => {
    const early = await autoReports();
    if (early.length) throw new Error(`正常启动也自动存了诊断：${early.map(({ name }) => name).join('、')}`);
    const transportBefore = net.transportRequests;
    await services.get('boards')(new Request('http://service/remember', { method: 'POST', body: JSON.stringify({ session: SESSION, id: fileId }) }));
    const limit = LIMITS_MS.open;
    const from = posted.length;
    const fromView = viewPosts.length;
    net.holdOpen = true;
    const stale = viewContext;
    await evaluate(viewContext, 'setTimeout(() => location.reload(), 0)');
    const started = Date.now();
    viewContext = await findView(stale);
    const bar = () => evaluate(viewContext, "(({ hidden, innerText }) => (hidden ? '' : innerText))(document.getElementById('ca-reload'))");
    const text = await until('栏下写明「打开文件」已等多久还没回答', async () => (await bar()).includes('「打开文件」已等') && bar(), limit + 5000)
      .catch((error) => { net.holdOpen = false; net.release(); throw error; });
    const waited = Date.now() - started;
    if (waited > limit + 3000) throw new Error(`过了 ${waited} 毫秒才提示，上限是 ${limit} 毫秒`);
    const buttons = await evaluate(viewContext, "[...document.querySelectorAll('#ca-reload button')].filter((b) => !b.hidden).map((b) => b.textContent)");
    // 马上存下启动记录：视图发的第一份只有「启动的各步」「未捕获的错误」，不等探针。
    const firstPost = await until('视图发出自动存的诊断', async () => viewPosts.slice(fromView).find((message) => message?.type === 'diagnostics' && message.boot));
    const firstIds = firstPost.report.checks.map((check) => check.id);
    const first = await autoSaved(from, () => true);
    // 探针在限定时间内跑完，补进同一份。
    const probed = await autoSaved(from, (saved) => saved.meta.auto.probes);
    autoReport = probed.report;
    net.holdOpen = false;
    net.release();
    if (!buttons.includes('重新载入') || !buttons.includes('换一个文件')) throw new Error(`栏下的按钮不对：${buttons.join('、')}`);
    if (textOf(firstIds) !== textOf(['startup', 'uncaught-errors'])) throw new Error(`一过上限存的应只有启动记录：${firstIds.join('、')}`);
    // 回答到了：白板照常打开，提示收起；同一份报告补上迟到完成、启动完成的时间。
    await waitRendered();
    await until('启动完成', () => evaluate(viewContext, '__codaArtifacts.boot?.done === true'));
    const after = await bar();
    if (after) throw new Error(`白板打开了，提示还在：${after}`);
    const done = await autoSaved(from, (saved) => saved.meta.auto.doneMs !== undefined);
    const autos = await autoReports();
    if (autos.length !== 1 || ![first.file, probed.file, done.file].every((file) => file === join(diagnosticsDir, autos[0].name))) {
      throw new Error(`这次启动自动存了 ${autos.length} 个文件（${autos.map(({ name }) => name).join('、')}），应为同一个`);
    }
    const late = done.report.meta.auto.late?.find((one) => one.step === 'open');
    if (!late) throw new Error(`报告里没记下「打开文件」迟到完成：${JSON.stringify(done.report.meta.auto)}`);
    // 启动完成时补进的那份带事件流的连接时序；自动诊断不跑传输测试。
    if (!streamTrace(done.report.meta).complete) throw new Error(`自动存的报告里没有事件流的连接时序：${streamTrace(done.report.meta).text}`);
    if (net.transportRequests !== transportBefore) throw new Error(`自动诊断发了传输测试的请求：${transportBefore} → ${net.transportRequests}`);
    return `重新载入后 ${waited} 毫秒（上限 ${limit}）栏下：「${text.replace(/\s+/g, ' ')}」，按钮 ${buttons.join('、')}\n马上存下 ${first.file}（${firstIds.join('、')}），探针「${probed.report.meta.auto.probes}」后补进同一份（${probed.report.checks.length} 项）\n放开请求后白板照常打开（画出 ${fixtureItems} 个元素），提示收起；同一份报告记下「打开文件」第 ${(late.completedMs / 1000).toFixed(1)} 秒完成、启动第 ${(done.report.meta.auto.doneMs / 1000).toFixed(1)} 秒完成；自动存的诊断共 1 个文件；${streamTrace(done.report.meta).text}；没发传输测试的请求`;
  });
  // 启动慢时自动存的诊断：白板相关的几项记为「未到这一步」，不算不通过；「启动的各步」写明在等「打开文件」。
  {
    const BOARD = ['editor-started', 'board-rendered', 'db-subscription', 'runtime'];
    const statusOf = (id) => autoReport?.checks.find((c) => c.id === id);
    const board = BOARD.map((id) => `${id} ${statusOf(id)?.status ?? '没有'}：${statusOf(id)?.detail.split('\n')[0] ?? ''}`);
    const ok = autoReport && BOARD.every((id) => statusOf(id)?.status === 'skipped' && statusOf(id).detail.includes('未到这一步（启动停在「打开文件」）'))
      && statusOf('startup')?.status === 'fail' && statusOf('startup').detail.startsWith('启动在等「打开文件」') && autoReport.meta.auto.step === 'open';
    results.push({
      id: 'diagnostics-not-reached', label: '启动没走完时，诊断不把白板相关项报成不通过', status: ok ? 'pass' : 'fail',
      detail: autoReport ? [...board, `startup ${statusOf('startup')?.status}：${statusOf('startup')?.detail.replace(/\n/g, '；')}`].join('\n') : '没有自动存的诊断',
    });
  }
  results.push({
    id: 'oa-shell-messages', label: '没有发 OA 外壳协议的消息', status: oaShellMessages.length ? 'fail' : 'pass',
    detail: oaShellMessages.length ? JSON.stringify(oaShellMessages).slice(0, 500) : '宿主页没有收到 openArtifacts 消息',
  });
  const foreign = requests.filter((p) => !(p === '/' || p === '/events' || p === '/bridge' || p === '/log' || p.startsWith('/view/') || p.startsWith('/service/')));
  // view/ 之外，视图只读和模块共用的几份：错误码表（view/host/errors.mjs 引），名字的规则（格式说明引），折行截短，改完多出哪些毛病（格式说明引），方案的核对、套改动、隔离运行、白板算法（和它问的元素大小规则）、面板清单（capabilities/proposals.mjs 引），指着几个字的算法（capabilities/words.mjs 引），「请助手做」的词用不用得上，读 JSON 时报错不带原文（capabilities/db.mjs 引）。
  const SHARED = ['errors.mjs', 'json.mjs', 'names.mjs', 'formats/board-names.mjs', 'text.mjs', 'merge-patch.mjs', 'formats/board-paths.mjs', 'formats/board-troubles.mjs', ...['anchor', 'compare', 'diff', 'drift', 'fuzzy', 'spans'].map((name) => `text/${name}.mjs`), ...['apply', 'sandbox', 'schema', 'shelf', 'source', 'values', 'kits/board'].map((name) => `proposal/${name}.mjs`), 'oa/board-rules.mjs', 'board/useful.mjs', 'three-d/background.mjs'].map((name) => `/view/lib/${name}`);
  // 这几份用到才载入（面板只拨几个控件时按行、按元素归属，停在名字上、停手以后换着试控件；点链接换到一篇文档时的文档那几份），没载入不算缺。
  const ON_DEMAND = ['proposal/reach', 'proposal/probe', 'proposal/places', 'proposal/tryout', 'proposal/kits/markdown', 'markdown/useful', 'oa/front-matter', ...['marks', 'merge', 'origin', 'sync', 'title'].map((name) => `text/${name}`)].map((name) => `/view/lib/${name}.mjs`);
  const outside = requests.filter((p) => p.startsWith('/view/') && !p.startsWith('/view/view/') && !SHARED.includes(p) && !ON_DEMAND.includes(p));
  const sharedLoaded = SHARED.every((path) => requests.includes(path));
  results.push({
    id: 'server-requests', label: '测试台服务收到的请求', status: foreign.length || outside.length || !sharedLoaded ? 'fail' : 'pass',
    detail: `共 ${requests.length} 个；插件文件和服务之外的：${foreign.join(' ') || '没有'}；view/ 之外的插件文件（视图只读 lib/errors.mjs，不读 fixtures/）：${outside.join(' ') || '没有'}；错误码表 lib/errors.mjs ${sharedLoaded ? '载入了' : '没有载入'}\n桥调用：${Object.entries(bridgeCalls).map(([k, n]) => `${k}×${n}`).join(' ')}`,
  });
  pageErrors();
  results.push({ id: 'screenshots', label: '截图', status: 'info', detail: `${boardShot}\n${panelShot}` });

  log(report ? `环境：${report.meta.userAgent}\nisSecureContext=${report.meta.isSecureContext} crypto.subtle=${report.meta.cryptoSubtle} origin=${report.meta.origin}\n垫片：${report.meta.shims.join('；')}` : '没有拿到诊断报告');
  cdp.close();
} catch (error) {
  if (!(error instanceof OnlyDone)) {
    console.error('测试台出错：', error?.stack ?? error);
    exitCode = 1;
  }
} finally {
  clearTimeout(watchdog);
  await cleanup();
}

const MARK = { pass: '✓', fail: '✗', info: 'ℹ', unverified: '?', skipped: '–' };
for (const item of results) {
  log(`\n${MARK[item.status]} ${item.label}  [${item.id}]`);
  for (const line of String(item.detail).split('\n')) log(`    ${line}`);
}
const skipped = results.filter((r) => r.status === 'skipped' && SKIPPED.has(r.id));
if (skipped.length) log(`\n先跳过的 ${skipped.length} 步：\n${Object.entries(WAITING).map(([lane, ids]) => `    等「${lane}」：${ids.filter((id) => skipped.some((r) => r.id === id)).join('、') || '（这种跑法里没有）'}`).join('\n')}`);
const failedCritical = CRITICAL.filter((id) => !SKIPPED.has(id)).filter((id) => id === 'entry-empty' || wanted(id)).filter((id) => results.find((r) => r.id === id)?.status !== 'pass');
const failed = results.filter((r) => r.status === 'fail').map((r) => r.id);
const notRun = failedCritical.filter((id) => !results.some((r) => r.id === id));
if (notRun.length) log(`\n没跑到：${notRun.join('、')}`);
// --quick：清单里的每一步都要有结果、而且通过。跳过的、没跑到的不算过；测试台里没有这个编号（改了名、删了）也落在这里。
const missed = (QUICK ?? []).filter((id) => { const own = results.filter((r) => r.id === id); return !own.length || own.some((r) => r.status !== 'pass'); });
if (missed.length) log(`\n--quick 清单里没通过或没跑到：${missed.join('、')}`);
if (link?.lost || failedCritical.length || missed.length || results.find((r) => r.id === 'cdp-exceptions')?.status === 'fail') exitCode = 1;
log(`\n结果：${results.filter((r) => r.status === 'pass').length} 通过，${failed.length} 不通过${failed.length ? `（${failed.join('、')}）` : ''}，${results.filter((r) => r.status === 'unverified').length} 未验证，${results.filter((r) => r.status === 'info').length} 记录`);
process.exit(exitCode);
