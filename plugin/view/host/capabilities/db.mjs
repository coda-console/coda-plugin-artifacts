// db 能力：接插件模块的缓冲层（docs/module-api.md），语义照 OA 契约（runtime/src/capabilities.ts 的 DbCapability）。
// - 读（get、list、listing）：每次取模块的快照（files 服务的 /files/<编号>/snapshot），带它的 epoch、seq；同时进行的读共用一次请求。
//   这次请求有时限（READ_MS）：模块不回答就中止、不再让之后的读共用它，以 unavailable 结束，编辑器照它的办法退避重试，下一次读另发请求。
//   读搭在别人发的在途请求（事件流续不上后的后台重取）上时，读自己的 READ_MS 照样算：到了这次读以 unavailable 结束，之后的读另发请求，
//   在途的那个请求不中止，仍按它自己的截止（STALL_MS）和退避走。
// - 模块的改动事件带着版本号（version）时原样交给编辑器，方案面板据此知道自己看的是哪一版。
// - 写：整批交给模块（/files/<编号>/write），回执带 epoch、seq 和写后的文档（模块合并、规整后的样子）。
//   update 不带 ifMatch：人的改动按字段合并，后写的赢（agent 刚改过同一个文档也不拒绝人的改动）；
//   board/meta 的 order 由模块和它现在的合并（别人刚加的元素留在原来的位置）。改的文档已经不在时模块以 missing_document 拒绝，
//   这里转成契约的 not_found，编辑器据此认作被删了、丢掉这处改动（只有一条写的批；多条的批它拆开各自重发）。
//   set、delete 照旧：每个路径第一条带 ifMatch（这一页知道的模块里这个文档的哈希，来自快照、事件、回执，按 seq 只往前走；没见过的路径不带）。
//   模块按 ifMatch 拒绝时按契约以 conflict 失败（带 paths），同时记下模块现在的哈希，编辑器重试时就对得上。
// - 写入编号：每批带一个 writeId。结果不明（service.mjs 的 unknown：没收到回答、回执正文读不出、5xx 而不是模块的回答，或模块回答 unavailable。可能已经写进去了，只是回执丢了）时，原样重发同一批（同一编号、同样的 ifMatch）；
//   模块认出编号就交回原来的回执，不再执行，不会把这批的旧值盖到之后别人的改动上。别的失败照常交给编辑器。
//   交给编辑器的 unavailable 分两种。确定没写进去的带 notWritten：平台以 4xx 挡下，模块说了别的错误（internal 除外：可能是写成以后才抛的），
//   或一次请求都没发出去（已停止同步、排队时就过了时限、放弃了、关了以后不再发）。编辑器把它退回待发，隔一阵再交，能抵消、能合并，不拦别的改动。
//   其余是结果不明：编辑器原样留着再交，后面的等它。同一批有过一次没得到回答，之后再被挡下也还是结果不明。
//   各批依次发：前一批写成了、或确定没写，才轮到后一批（它的 ifMatch 按那时知道的哈希算）；前一批结果不明，后一批一次也不发，交还编辑器（held）。
// - 重试只归编辑器管：这里只负责在时限内把结果不明的同一批送到。每次请求最多等 WRITE_ATTEMPT_MS，不回答就中止、重发同一批，不让一次卡住的请求一直占着；
//   一批从交到这里（排队的时间也算）起 WRITE_LIMIT_MS 还没送到，就中止在途的请求、不再重发，以 unavailable 失败，交给编辑器稍后重试。结果不明的那一批，编辑器原样再交（write 的 again），这里沿用原来的编号和内容。
//   这个总时限短于编辑器自己等一批的 60 秒（OA 的 STUCK_WRITE_TIMEOUT_MS）：编辑器放弃之前这里已经停手，不会有两套重发叠在一起。
//   模块在中止之前已经收到的请求照常执行（中止只是不再等它的回答）。
// - 对账：一批写有一次请求发出了而没得到模块对这个编号的答复，最后也没有（总时限到了、连接断了、之后重发被平台拒收；
//   模块明确确认或拒绝的不算），它可能已经进了模块。编辑器会原样再交，但那要等一阵：这期间页面得知道文件里现在是什么。
//   这时马上在后台跑下面「重取快照」的例程（和事件流续不上时同一套：哈希、交给外壳的 snapshot、告诉编辑器 resync；
//   事件流已有位置时不推进它，之后才到的事件照常交给外壳，序号不大于这份快照的 change 不再交给编辑器），
//   resync 的 changes 带上这些批写到的路径在快照里的值（不在的为 null）：编辑器听到的事件已经到了这个 seq 时它不整表重读，带上值才保证这些路径对上。
//   在途的重取不打断，等它完；被事件流的重取换掉的作废。取不到（READ_MS 没回答、出错）就按 RETRY_MS 退避再取，直到取到、关了或 gone；
//   模块回答 not_found 时和事件流收到它一样收尾（gone）；
//   取的时候又有一批结果不明，取完再取一轮。外壳收 write-failed（unknown 为真）开始核对，checked 结束（跟在那份快照后面，保存状态按快照算）。
//   模块收下请求后排在队里、晚于对账的快照才执行的，靠事件流：这些路径的 change 即使带着这一页的 origin，也交给 onChange（编辑器按 seq 处理，重复的是空操作）。
// - 快照只走请求，事件流不带快照。启动、「事件流续不上」和对账共用一个例程（resync）：取 /snapshot，记下位置和哈希，
//   照原来事件流里的快照那样交给外壳（report 一条 snapshot：批注、版本、保存状态都从它起），不是启动那一份时告诉编辑器重读（契约的 resync，changes 见上）；
//   再按 since=<seq>&epoch=<epoch> 连事件流。启动只等这份快照，不等事件流；事件流连不上照常退避重连。
// - 订阅：模块的事件流（/files/<编号>/events），按行 JSON，先来一个 ping，带着模块那时到了哪个 seq（at）：不大于它的改动是补发的，交给编辑器、外壳时标上 missed。别人的 change 交给 onChange（自己的按 origin 认出，不回声；碰到结果不明的路径的除外，见上），
//   status、conflict、saved 等交给外壳（report）。
// - 不带 seq 的事件（参数文件的 live：画面的状态）不参与续传：原样交给外壳，不碰位置。
// - 断线自动重连：带上最后的位置（seq、epoch），模块补发缺的事件；续不上时模块发一条 reset，这里断开这条流、跑上面的例程。
//   这时的重取有截止（STALL_MS），超时、关了就中止请求，当断线退避重试。断开（含第一次连就失败）都告诉外壳（connection: false）。
//   刚取完快照又马上收到 reset（例如纪元一直在变）时按 RETRY_MS 退避，不来回重取。每条事件按 seq 只处理一次，不重复也不丢。
// - 每条事件流连接记下时序（sync.connections：fetch 开始、回答头、前 20 块各自的到达时间和累计字节数），诊断报告带上。
// - 模块自己回答 not_found（文件被删了、模块重启后不认这个编号；重连或重取快照时）：再试也一样，就不再重连，交给外壳一条 gone（带原因），
//   由人选「重新打开」或「换一个文件」。不给编辑器发任何事件，它手里的元素照旧；之后的写不再发给模块，在这里就以 unavailable 失败，不会被当成删了。
// - 没交上的改动留一份底（../unsent.mjs）：编辑器每次攒了、发了、有了结果都经 unsent(changes) 说一遍还有哪几处没确认，确认了就清。
//   连上时把上次留下的补交（unsent-board.mjs），另用一个 origin，事件流照别人的改动交给编辑器；不经保存状态。
//   补交的请求自己发，不搭编辑器的读和写；每次也有时限（问编号、写 WRITE_ATTEMPT_MS，取快照 READ_MS）：不回答就中止、退避重来，几次不行留到下次打开。
import { parseJson } from '../../../lib/json.mjs';
import { createTrail, spanAt } from '../../../lib/text/spans.mjs';
import { ArtifactError, rewrap, said } from '../errors.mjs';
import { asError } from '../report-words.mjs';
import { SERVICE, ServiceError, call, failureOf } from '../service.mjs';
import { unsent as pageUnsent } from '../unsent.mjs';
import { recoverBoard, settled } from './unsent-board.mjs';

// 重连、重发的等待（毫秒），连续失败时逐次加长。
const RETRY_MS = [250, 500, 1000, 2000, 5000];
// 模块每 10 秒发一次心跳；这么久一个字节都没收到，就当连接断了，主动重连。后台重取快照这么久没回答也当断了。
const STALL_MS = 75_000;
// 编辑器的读和对账取快照：这么久没回答就中止，以 unavailable 结束（编辑器照它的办法退避重试，下一次读另发请求）。
// 要长于大白板在 iPhone 上正常取完的时间（写入每次请求的 10 秒已知对慢网偏短）；短于编辑器载入时自己放弃重来的 35 秒
// （OA 的 LIVE_EXTENDED_LOAD_TIMEOUT_MS），它重来时就另发请求，不搭在卡住的那次上。
const READ_MS = 30_000;
// 写入：每次请求最多等这么久；一批从交来起这么久还没送到就放弃，交给编辑器重试（要短于编辑器的 60 秒，见文件头）。
const WRITE_ATTEMPT_MS = 10_000;
const WRITE_LIMIT_MS = 45_000;
// 每条连接记下前几块的到达时间；最多留最近几条连接。
const TRACE_CHUNKS = 20;
const TRACE_CONNECTIONS = 50;
// 模块的错误码 → 编辑器认识的码。conflict、invalid 同名；too_many_elements 是这批本身写不进，当 invalid（编辑器把它搁置，不反复重试）；
// 其余是暂时读写不了，当 unavailable（编辑器稍后重试）。模块的 not_found 说的是文件或编号（如模块重启、文件被删），不是文档：
// 照原样交给编辑器的话，它会把这次 update 的元素当成被别人删了、从画面上去掉，所以也当 unavailable。
// missing_document 是 update 的文档已经不在了：照契约当 not_found（编辑器认作被删）。
const CODES = { conflict: 'conflict', invalid: 'invalid', too_many_elements: 'invalid', missing_document: 'not_found' };

const collectionOf = (path) => path.slice(0, path.lastIndexOf('/'));

/**
 * 连上模块里的一个文件（`id` 是 /open 回答的文件编号）：经请求取到快照就回答（取不到就以失败结束），事件流随后在后台连。
 * `report(event)`：取到的快照（{ type: 'snapshot', …/snapshot 的回答 }）、事件流里模块的事件（change、status、conflict、saved 等），
 * 编辑器读到的快照（{ type: 'read', epoch, version }：方案面板据此知道手里最新可能是第几版，事件可能还没到），以及这一页自己的 write-start、write-end（带 receipt）、write-failed（带 error、这批写的 paths，parked 为真表示编辑器把它们搁置、不再重试，
 * dropped 为真表示编辑器认作文档被删了、丢掉这处改动、不再重试，unknown 为真表示结果不明、开始对账）、checked（对账完成）、
 * connection、gone（不再重连，带 error），外壳据此显示保存状态和提示。
 * 回答 { capability, initial, sync, close }：capability 交给运行时；initial 是启动时取到的快照；sync 是同步的状态（诊断和测试台读它）：
 * snapshots 是经请求取到的快照份数，events 是事件流里收到的事件条数（不含 ping、reset），resets 是收到 reset 的次数，connections 是各条连接的时序；
 * `link`：认纪元的那一处（../link.mjs），写的结果带上出发时的 `left`；事件不在这里筛。
 * `view`：这个画面的编号，连事件流时带上（focus.mjs）；旧版模块不认识，照常连。
 * `stallMs`：事件流这么久没有字节、后台重取快照这么久没回答就当断了（默认 STALL_MS，单元测试用短值）。
 * `readMs`：编辑器的读、对账和补交取快照的时限（默认 READ_MS，单元测试用短值）。
 * `unsent`：留底的那一格（默认这一页的，../unsent.mjs）；`recovery`：格式补交时自己的 { probe, words, dropUndone }（unsent-board.mjs 的 recoverBoard）。
 * `attemptMs`、`limitMs`：写入（补交的问编号、写也是）每次请求的时限、一批的总时限（默认 WRITE_ATTEMPT_MS、WRITE_LIMIT_MS，单元测试用短值）。
 * `recoverRetryMs`：补交没成时隔多久再来，一次一个（默认见 ../unsent.mjs 的 untilAnswered，单元测试用短值）。
 * close() 停掉事件流、后台重取和对账，不再重连，关闭前排好队的写仍可依次各送出一次，前一批没交到、人选了放弃的就不再送。`signal` 中止时也一样（启动停下时，startup.mjs）：
 * 还没取到快照就以失败结束，迟到的快照和事件都不再交出去；关了之后的写不再发给模块，以 unavailable 失败。
 */
export async function connectDb({ id, session, report, signal, link = null, view = null, stallMs = STALL_MS, readMs = READ_MS, attemptMs = WRITE_ATTEMPT_MS, limitMs = WRITE_LIMIT_MS, recoverRetryMs, unsent = pageUnsent, recovery = {} }) {
  // 这一页的写的标记，重连后不变。视图不是安全上下文，没有 crypto.randomUUID。
  const origin = `view-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
  const base = `files/files/${id}`; // files 服务里的 /files/<编号>
  const listeners = new Set();
  const sync = { connected: false, position: null, events: 0, reconnects: 0, snapshots: 0, resets: 0, error: null, gone: null, connections: [] };
  let closed = false;
  let current = null; // 这一次连接的 AbortController
  const halt = new AbortController(); // 关了就中止后台重取（事件流续不上、对账）
  const sleep = (ms) => new Promise((resolve) => {
    const finish = () => {
      clearTimeout(timer);
      halt.signal.removeEventListener('abort', finish);
      resolve();
    };
    const timer = setTimeout(finish, ms);
    halt.signal.addEventListener('abort', finish);
  });
  // 已经交给编辑器的是第几版（version()）：事件流走到哪，编辑器就听到了哪，它自己写的靠回执；读和回执可能比事件流先到，
  // 到了比它新的位置（ahead）就说不准，等事件流赶上。
  let held = null; // 事件流走到的位置上是第几版；不知道是 null
  let ahead = null; // 读、回执给过编辑器的最新位置 { epoch, seq }
  const gave = ({ epoch, seq }) => {
    if (ahead?.epoch !== epoch || seq > ahead.seq) ahead = { epoch, seq };
  };
  const versionOf = (value) => (Number.isInteger(value.version) ? value.version : null);
  let hashEpoch = null;
  const hashes = new Map(); // 路径 → { hash, seq }：模块里这个文档的哈希（null：不存在）
  let batches = 0; // 这一页交来过的批数，写入编号是 `${origin}-${第几批}`
  // 没确认的改动，留底用（见文件头）：编辑器交来的几处，配上改之前的摘要。sent 是在途的那一批的号，攒着没发的没有。
  let steps = [];
  const forms = new WeakMap(); // 一处改动 → 照写进文件的样子（unsent-board.mjs 的 settled）：存底时才算，算过的记着
  const formOf = (step) => {
    if (!forms.has(step)) forms.set(step, settled(step));
    return forms.get(step);
  };
  const typing = new Map(); // 路径 → { part, before, after, trail }：上次交出去以后人在里面打的字
  const sentAs = new Map(); // 路径 → 最近一批写到它的号
  const given = new WeakMap(); // 交来的那个数组 → { number, body, inDoubt }：原样再交时还是这个编号、这份内容；inDoubt：有过一次请求没得到回答
  let stalls = 0; // 有几批结果不明（编辑器会原样再交）：那之前交来、还排着的批不能越过它
  /** 存底的几步；规整完什么都没变的不用留。 */
  const kept = () => steps.flatMap((step) => {
    const { write, was } = formOf(step);
    return was.length === 0 ? [] : [{ key: step.key, after: step.after, write, was }];
  });
  const draft = unsent.keep(id, 'board', () => (steps.length > 0 ? { prefix: `${origin}-`, last: batches, steps: kept() } : null));
  let sending = Promise.resolve(); // 排在最后的一批写
  let stranded = false; // 关了以后有一批没交到：排在它后面的不再发
  // 对账（见文件头）：doubts 数结果不明的批，checked 是已经对过账的批数；doubted 是这些批写到的路径
  // （不清掉：那批可能晚些才在模块里执行，它的 change 要交给编辑器）。
  let doubts = 0;
  let checked = 0;
  const doubted = new Set();
  let reconciling = false;
  // 对账的快照已经包含到的位置（事件流连着时它不推进事件流的位置）：之后才到的、序号不大于它的 change 不再交给编辑器，别的事件照常交给外壳。
  let covered = null;

  const remember = (epoch, seq, entries) => {
    if (epoch !== hashEpoch) {
      hashEpoch = epoch;
      hashes.clear();
    }
    for (const [path, hash] of entries) if (!(hashes.get(path)?.seq > seq)) hashes.set(path, { hash, seq });
  };
  const rememberSnapshot = (snapshot) => remember(snapshot.epoch, snapshot.seq, snapshot.documents.map((doc) => [doc.path, doc.sha256]));

  // 只有一个「当前」快照请求（reading），同时进行的读共用它。给了 `signal`（事件流续不上后的后台重取，带截止，关了也中止）
  // 就换掉在途的：中止旧请求，另发一次，之后的读共用新的这次、跟着它成败。被换掉、中止了的请求（dead）哪怕回答已经到了，也不记哈希、不交出去，
  // 以 unavailable 结束（编辑器按契约重试）。给了 `limit`（编辑器的读）时这次请求过了时限就中止；启动那一次不设时限。
  // 编辑器的读共用别人发的请求时（如后台重取），读自己的时限（read）照样算：到时只是这次读不再等，请求本身（后台重取按它自己的截止）不动，
  // 它也不再算「当前」，之后的读另发请求，不搭在它上面。
  let reading = null; // { promise, abort, dead }
  const request = (signal, limit) => {
    if (reading && !signal) return reading;
    if (reading) {
      reading.dead = true;
      reading.abort.abort(new Error('换成了新的取快照'));
    }
    const abort = new AbortController();
    const mine = { abort, dead: false };
    const stop = (reason) => {
      mine.dead = true;
      if (reading === mine) reading = null; // 之后的读另发请求
      abort.abort(reason);
    };
    const onAbort = () => stop(signal.reason);
    signal?.addEventListener('abort', onAbort, { once: true });
    const timer = limit && setTimeout(() => stop(new Error(`取快照 ${limit / 1000} 秒没有回答`)), limit);
    mine.promise = call(`${base}/snapshot`, undefined, { signal: abort.signal }).then((value) => {
      if (mine.dead) throw new ServiceError('unavailable', '这次取快照已被新的换掉或中止了');
      rememberSnapshot(value);
      return value;
    }).finally(() => {
      clearTimeout(timer);
      signal?.removeEventListener('abort', onAbort); // 对账、事件流的重取共用关闭时的 signal，不留下监听
      if (reading === mine) reading = null;
    });
    reading = mine;
    return mine;
  };
  const snapshot = (signal, limit) => request(signal, limit).promise;
  // 这一批确定没写进去（见文件头）：不算结果不明。
  const notWritten = (error) => Object.assign(error, { notWritten: true });
  const artifactError = (error) => rewrap(CODES[error.code] ?? 'unavailable', error);
  // 编辑器的读：共用在途的请求，但自己的时限（readMs）从读开始算起，不管共用的是谁发的请求。
  const read = () => {
    if (closed) return Promise.reject(new ArtifactError('unavailable', '已停止同步：事件流关了'));
    const shared = request(undefined, readMs);
    let timer;
    const late = new Promise((_, reject) => {
      timer = setTimeout(() => {
        if (reading === shared) reading = null;
        reject(new ServiceError('unavailable', `读快照 ${readMs / 1000} 秒没有回答`));
      }, readMs);
    });
    return Promise.race([shared.promise, late]).then((value) => {
      report({ type: 'read', epoch: value.epoch, version: value.version });
      return value;
    }).catch((error) => Promise.reject(artifactError(error))).finally(() => clearTimeout(timer));
  };
  const listing = async (collection) => {
    const { epoch, seq, documents } = await read();
    gave({ epoch, seq });
    return { epoch, seq, documents: documents.filter((doc) => collectionOf(doc.path) === collection).map(({ path, data }) => ({ path, data })) };
  };

  // ---- 取快照、事件流 ----

  let initialSnapshot = null;
  let told = true; // 外壳现在以为连着：它一开始就当连着（save-state），所以第一次连事件流就失败也要报断开

  // 例程的前半：经请求取快照，记下位置和哈希，照原来事件流里的快照那样交出去。不是启动那一份时告诉编辑器从这里重读，
  // changes 带上结果不明的批写到的路径在快照里的值（编辑器听到的事件已经到了这个 seq 时它不整表重读，带上值这些路径才对得上）。
  // 这次请求发出时已经结果不明的批，这份快照都覆盖了：记作对过账，都对完了报 checked（排在 snapshot 后面，保存状态按快照算）。
  // 事件流续不上和对账共用这一个例程；在途的被新的换掉时（事件流续不上时总是另发一次），旧的哪怕回答到了也作废，以失败结束。
  // 启动那一次不设截止（慢了由 startup.mjs 提示）；后台重取（给了 `limit`：事件流的 STALL_MS、对账的 READ_MS）到时限或关了，
  // 就中止这次请求、以失败结束，由调的一方退避重试。
  let resyncing = null; // 在途的后台重取：{ promise }
  function resync(limit, check = false) {
    const from = doubts;
    const mine = {};
    mine.promise = (async () => {
      try {
        const value = await (limit ? snapshot(halt.signal, limit) : snapshot());
        if (closed) throw new ServiceError('unavailable', '已停止同步：事件流关了');
        const event = { type: 'snapshot', ...value };
        // 事件流连着时（对账）回答可能晚于之后的事件：比已经处理到的位置旧的，不把位置往回拉，照样告诉编辑器（它按 seq 处理）；外壳的保存状态怎么算由 save-state.mjs 按序号判断，旧快照照样交给它。
        // 对账（`check`）在事件流有位置时不推进它：快照之前还没到的事件（如 conflict）照常经事件流交给外壳，只记下快照包含到哪里。
        const behind = sync.position?.epoch === value.epoch && value.seq < sync.position.seq;
        if (!behind) {
          if (check && sync.position) covered = { epoch: value.epoch, seq: value.seq };
          else {
            sync.position = { epoch: value.epoch, seq: value.seq };
            held = versionOf(value);
            if (ahead?.epoch !== value.epoch) ahead = null; // 换了纪元，以前给的都不算数了：编辑器会整份重读
          }
        }
        sync.snapshots += 1;
        if (initialSnapshot === null) initialSnapshot = event;
        else {
          gave(value);
          const changes = Object.fromEntries([...doubted].map((path) => [path, value.documents.find((doc) => doc.path === path)?.data ?? null]));
          for (const listener of listeners) listener({ changes, resync: true, epoch: value.epoch, seq: value.seq });
        }
        report(event); // 快照比已知的旧时怎么算，由保存状态按序号判断（save-state.mjs）
        if (from > checked) {
          checked = from;
          if (checked === doubts) report({ type: 'checked' });
        }
      } finally {
        if (resyncing === mine) resyncing = null;
      }
    })();
    resyncing = mine;
    return mine.promise;
  }

  let stood = -1; // 这条流连上时模块到了哪个 seq（第一个 ping 带的；旧模块不带）

  // 一条事件：交给编辑器、外壳。回答 'reset'（模块说续不上）或 null。
  function handle(event) {
    if (event.type === 'ping') {
      if (Number.isInteger(event.at)) stood = event.at;
      return null;
    }
    if (event.type === 'reset') {
      sync.resets += 1;
      return 'reset';
    }
    if (event.seq === undefined) {
      report(event);
      return null;
    }
    const position = sync.position;
    // 补发和已收到的重叠（不该发生）：同一条不处理第二次。
    if (position && event.epoch === position.epoch && event.seq <= position.seq) return null;
    sync.position = { epoch: event.epoch, seq: event.seq };
    sync.events += 1;
    const missed = event.type === 'change' && event.seq <= stood ? { missed: true } : {};
    if (event.type === 'change') {
      held = versionOf(event);
      remember(event.epoch, event.seq, Object.entries(event.hashes));
      const included = covered?.epoch === event.epoch && event.seq <= covered.seq; // 对账的快照已经含了：不再套一遍
      if (!included && (event.origin !== origin || Object.keys(event.changes).some((path) => doubted.has(path)))) {
        const change = { changes: event.changes, epoch: event.epoch, seq: event.seq, ...(event.actor === 'agent' ? { author: 'agent' } : {}), ...missed, ...(event.version === undefined ? {} : { version: event.version }) };
        for (const listener of listeners) listener(change);
      }
    }
    report({ ...event, ...missed });
    return null;
  }

  // 连一次事件流，读到它结束、出错或收到 reset。回答 'reset' 或 null（流结束），出错时抛出。时序记进 sync.connections。
  async function listen() {
    const at = sync.position;
    const parts = [...(at ? [`since=${at.seq}`, `epoch=${encodeURIComponent(at.epoch)}`] : []), ...(view === null ? [] : [`view=${view}`])];
    const query = parts.length > 0 ? `?${parts.join('&')}` : '';
    const abort = (current = new AbortController());
    stood = -1;
    const trace = { start: Math.round(performance.now()), query, headers: null, status: null, chunks: [], count: 0, bytes: 0, end: null, reset: false, error: null };
    sync.connections.push(trace);
    if (sync.connections.length > TRACE_CONNECTIONS) sync.connections.shift();
    let stall;
    const arm = () => {
      clearTimeout(stall);
      stall = setTimeout(() => abort.abort(), stallMs);
    };
    try {
      arm();
      const response = await fetch(`${SERVICE}${base}/events${query}`, { signal: abort.signal });
      trace.headers = Math.round(performance.now());
      trace.status = response.status;
      if (closed) throw new ServiceError('unavailable', '已停止同步：事件流关了'); // 回答到之前就关了：什么都不再交出去
      if (!response.ok) throw await failureOf(response);
      sync.connected = true;
      sync.error = null;
      told = true;
      report({ type: 'connection', connected: true });
      // 读原始字节（要记字节数），自己解码。
      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      let rest = '';
      for (;;) {
        const { value, done } = await reader.read();
        if (closed) throw new ServiceError('unavailable', '已停止同步：事件流关了');
        if (done) return null;
        arm();
        trace.count += 1;
        trace.bytes += value.byteLength;
        if (trace.chunks.length < TRACE_CHUNKS) trace.chunks.push({ at: Math.round(performance.now()), bytes: trace.bytes });
        const lines = (rest + decoder.decode(value, { stream: true })).split('\n');
        rest = lines.pop();
        for (const line of lines) {
          if (line && handle(parseJson(line)) === 'reset') {
            trace.reset = true;
            abort.abort(); // 这条流之后的事件不要了：从重取的快照接着连
            return 'reset';
          }
        }
      }
    } catch (error) {
      trace.error = asError(error);
      throw error;
    } finally {
      trace.end = Math.round(performance.now());
      clearTimeout(stall);
    }
  }

  // 断开了要告诉外壳（第一次连就失败也报；reset 后马上重取不算断开，重取失败了才报）。
  const disconnected = () => {
    if (!told) return;
    told = false;
    report({ type: 'connection', connected: false });
  };
  // 模块回答的 not_found（不是没带正文的 404，那种 failureOf 当 unavailable）：文件或编号没了，不再重连。事件流、对账收到都这样收尾。
  const goneWith = (failure) => {
    disconnected();
    sync.gone = failure;
    report({ type: 'gone', error: failure });
  };

  async function stream() {
    // fresh：这次连接紧跟在取快照之后（启动那一份也算）。这样的连接收到 reset 就是「刚取完又续不上」，按 resets 退避。
    for (let failures = 0, resets = 0, fresh = true; !closed && !sync.gone; ) {
      let failure = null;
      let outcome = null;
      try {
        if (!sync.position) {
          await resync(stallMs);
          fresh = true;
        }
        if (closed) return;
        outcome = await listen();
        if (outcome === null) sync.error = said('事件流结束了');
      } catch (error) {
        failure = error;
        sync.error = asError(error);
      }
      const was = sync.connected;
      sync.connected = false;
      if (closed || sync.gone) return; // 关了（含启动停下）、对账时已经 gone：什么都不再交出去
      if (failure instanceof ServiceError && failure.code === 'not_found') {
        goneWith(failure);
        return;
      }
      if (outcome === 'reset') {
        // 续不上：丢掉位置，下一轮重取快照再连（不算断线，不报 connection）。刚取完快照就又续不上的，等一等再取。
        sync.position = null;
        if (fresh) await sleep(RETRY_MS[Math.min(resets++, RETRY_MS.length - 1)]);
        else resets = 0;
        fresh = false;
        continue;
      }
      disconnected();
      if (was) failures = 0; // 这次连上过：从头退避
      await sleep(RETRY_MS[Math.min(failures, RETRY_MS.length - 1)]);
      if (closed) return;
      failures += 1;
      sync.reconnects += 1;
      fresh = false;
    }
  }

  const close = () => {
    closed = true;
    listeners.clear();
    if (reading) {
      reading.dead = true;
      reading.abort.abort();
    }
    current?.abort();
    halt.abort();
    // 卸下编辑器时最后那几处还会送一次；送完还剩的留给下次打开。
    draft.releaseAfter(new Promise((done) => setTimeout(() => sending.then(done), 0)));
  };
  signal?.addEventListener('abort', close, { once: true });
  if (signal?.aborted) close();
  await resync();
  stream();
  recover();

  // 上次留下没交上的：在后台补交，不耽误打开。写进去的由事件流交给编辑器，和别人的改动一样；不经保存状态，补没补上都不报错。
  async function recover() {
    // 一次请求：过了 `ms` 或关了就中止。
    const ask = async (ms, path, body) => {
      const late = new AbortController();
      const timer = setTimeout(() => late.abort(new Error(`${ms / 1000} 秒没有回答`)), ms);
      try {
        return await call(`${base}/${path}`, body, { signal: AbortSignal.any([halt.signal, late.signal]) });
      } finally {
        clearTimeout(timer);
      }
    };
    // 换文件时放弃、没换成又马上接上的：等上一次接着的在途那批有了结果再补，不然旧的写晚到会盖掉补上的字（update 不带 ifMatch）。
    await unsent.handed(id);
    if (closed) return;
    for (const entry of unsent.leftovers(id, 'board')) {
      const result = await recoverBoard(entry, { ...recovery, session, signal: halt.signal, retryMs: recoverRetryMs, post: (body) => ask(attemptMs, 'write', body), read: () => ask(readMs, 'snapshot') });
      if (!result || closed) return;
      unsent.settle(entry, result.stuck);
      unsent.tell({ id, ...result });
    }
  }

  // 发一批写；结果不明就原样重发，直到模块回答，或过了 `deadline`（页面时钟）：那时中止在途的请求、不再重发，以 unavailable 失败。
  // 每次请求最多等 attemptMs。不再同步（gone）就不发，关了就不重试。
  // 结果不明（unsure）：有一次请求发出了而没得到模块对这个编号的答复。之后直到模块确认或明确拒绝，一直算结果不明：
  // 放弃（giveUp）时以结果不明失败；之后重发被平台拒收（4xx、没有模块的错误码：code 为 unavailable 而 unknown 为假）只说明这一次没到模块，
  // 抹不掉前面那次，照样算不明、接着重发。
  // 这一批记着有没有过（inDoubt）：编辑器隔几轮原样再交，那时才被挡下的，也还是结果不明。
  async function deliver(body, deadline, batch) {
    let unsure = false;
    const giveUp = () => Object.assign(new ServiceError('unavailable', `${limitMs / 1000} 秒内没送到`), { unknown: unsure });
    for (let failures = 0; ; failures += 1) {
      if (sync.gone) throw new ServiceError('unavailable', `已停止同步：${sync.gone.message}`);
      // unmount 的 flush 同步入队，轮到它时可能已经关闭。只送一次，仍用旧文件和旧会话。
      if (closed && failures) throw giveUp();
      // 排队时人选了放弃的不发；关了以后前一批没交到的，后面的也不发（不然先落了地），留在底子里等下次打开按先后补交。
      if (draft.dropped() || stranded) throw Object.assign(new ServiceError('unavailable', stranded ? '前一批没交到' : '改动已放弃'), { unknown: unsure });
      const left = deadline - performance.now();
      if (left <= 0) throw giveUp();
      const abort = new AbortController();
      const timer = setTimeout(() => abort.abort(new Error(`${Math.round(Math.min(attemptMs, left)) / 1000} 秒没有回答`)), Math.min(attemptMs, left));
      try {
        return await call(`${base}/write`, body, { signal: abort.signal });
      } catch (error) {
        // 请求体太大（平台挡下的）：同样的内容再发多少次都一样，之前没回答的那几次也进不去。当作没收下，
        // 编辑器把一批拆开、单独还太大的搁置；当成结果不明的话会一直原样再交，后面的改动全等着它。
        if (error.status === 413) throw Object.assign(new ServiceError('invalid', '这处改动太大，平台没收下（HTTP 413）'), { unknown: false });
        if (!error.unknown && unsure && error.code === 'unavailable') error.unknown = true;
        // 模块没料到的错（internal）可能是写成以后的步骤抛的：不接着重发，但也不能当没写，由编辑器原样再交，写进去过的模块认得出。
        if (error.unknown || error.code === 'internal') batch.inDoubt = true;
        if (!error.unknown || closed) throw error;
        unsure = true;
        const wait = RETRY_MS[Math.min(failures, RETRY_MS.length - 1)];
        if (performance.now() + wait >= deadline) throw giveUp();
        await sleep(wait);
      } finally {
        clearTimeout(timer);
      }
    }
  }

  async function send(writes, deadline, batch) {
    const { number } = batch;
    const seen = new Set();
    batch.body ??= writes.map((write) => {
      const known = hashes.get(write.path);
      const firstOfPath = !seen.has(write.path);
      seen.add(write.path);
      const s = batch.spans.get(write.path);
      const own = s ? { ...write, s } : write;
      return firstOfPath && write.op !== 'update' && known !== undefined && !('ifMatch' in write) ? { ...own, ifMatch: known.hash } : own;
    });
    for (const { path } of writes) seen.add(path);
    const { body } = batch;
    const left = link?.era;
    report({ type: 'write-start' });
    let receipt;
    try {
      receipt = await deliver({ writes: body, session, origin, writeId: `${origin}-${number}` }, deadline, batch);
    } catch (error) {
      // ifMatch 不符：记下模块现在的哈希（事件随后也会到），编辑器重试时就对得上。
      if (error.code === 'conflict') for (const { path, actual } of error.paths ?? []) hashes.set(path, { hash: actual, seq: hashes.get(path)?.seq ?? -1 });
      const refusal = artifactError(error);
      if (refusal.code === 'unavailable') {
        if (batch.inDoubt) stalls += 1;
        else notWritten(refusal);
      }
      // invalid 的改动编辑器搁置、不再重试：外壳按路径一直提示，直到同一路径写成功。
      // not_found（改的文档已被删了）只有一条写时编辑器丢掉这处改动、不再重试；多条的批它拆开各自重发。
      const unknown = Boolean(error.unknown);
      if (closed && refusal.code === 'unavailable') stranded = true;
      report({ type: 'write-failed', left, error, paths: [...seen], parked: refusal.code === 'invalid', dropped: refusal.code === 'not_found' && writes.length === 1, unknown });
      if (unknown) {
        doubts += 1;
        for (const path of seen) doubted.add(path);
        if (!reconciling) reconcile();
      }
      throw refusal;
    }
    remember(receipt.epoch, receipt.seq, Object.entries(receipt.hashes));
    steps = steps.filter((step) => step.sent !== number); // 编辑器已经卸下时没有人再来说，这里自己清
    draft.changed();
    gave(receipt);
    report({ type: 'write-end', left, receipt });
    return { epoch: receipt.epoch, seq: receipt.seq, documents: receipt.documents };
  }

  // 对账：用上面的例程取一份晚于所有已经结果不明的批的快照。在途的重取（事件流续不上时的）不打断，等它完，
  // 它发出时已经结果不明的批就算对过账；还有没对的再自己取。取不到就退避再取；关了、gone 就停；模块回答 not_found（文件或编号没了）照事件流的收尾（gone）。
  async function reconcile() {
    reconciling = true;
    try {
      for (let failures = 0; checked < doubts && !closed && !sync.gone; ) {
        if (resyncing) {
          await resyncing.promise.catch(() => {});
          continue;
        }
        try {
          await resync(readMs, true);
          failures = 0;
        } catch (error) {
          if (error.code === 'not_found') {
            goneWith(error);
            current?.abort(); // 停掉事件流，不再重连
            return;
          }
          // 被事件流的重取换掉了：等那一次，不退避。
          if (!resyncing && !closed && checked < doubts) await sleep(RETRY_MS[Math.min(failures++, RETRY_MS.length - 1)]);
        }
      }
    } finally {
      reconciling = false;
    }
  }

  const capability = {
    async get(path) {
      const { documents } = await read();
      return documents.find((doc) => doc.path === path)?.data ?? null;
    },
    list: async (collection) => (await listing(collection)).documents,
    listing,
    /** 交给编辑器的这些文档合起来是第几版；说不准是 null。编辑器手上还有没交上的，自己另算。 */
    version: () => (sync.position && (ahead === null || (ahead.epoch === sync.position.epoch && ahead.seq <= sync.position.seq)) ? held : null),
    // `again`：同一个数组交过、没有确定的答复（可能已经写进去了）。沿用那一次的编号和内容，模块认得出，不会再写一遍。
    // 编辑器的同步引擎总给 `again`（真或假），收到 held 会排回去再交；别的调用（删掉看过的想法文档）不给，不扣。
    /** 人在一样东西的一处打了字（那一处画出来的字从 `before` 变成 `after`，光标在 `caret`）：换了哪几处随下一次写入带给模块。 */
    typed({ path, part, before, after, caret }) {
      let one = typing.get(path);
      if (one?.part !== part) typing.set(path, (one = { part, before, trail: createTrail() })); // 又打了另一处的：这一版不止一处变了，模块反正不记
      one.trail.typed([spanAt(before, after, caret)], () => before);
      one.after = after;
    },
    write(writes, again) {
      if (closed) return Promise.reject(notWritten(new ArtifactError('unavailable', '已停止同步：事件流关了')));
      // 人选了放弃：卸下时攒着的最后几处不再送出去。没走成的话编辑器会自己再试。
      if (draft.dropped()) return Promise.reject(notWritten(new ArtifactError('unavailable', '改动已放弃')));
      const deadline = performance.now() + limitMs; // 编辑器从这时起等这一批，排队的时间也算
      let batch = again && given.get(writes);
      if (!batch) {
        batch = { number: (batches += 1), body: undefined, spans: new Map() };
        for (const { path } of writes) {
          const one = typing.get(path);
          if (one) batch.spans.set(path, one.trail.take(batch.number, one.before, one.after));
          typing.delete(path);
        }
      }
      given.set(writes, batch);
      for (const { path } of writes) sentAs.set(path, batch.number);
      const stalled = again === undefined ? undefined : stalls;
      const turn = sending.then(() => {
        // 前一批结果不明：页面开着的，这一批一次也不发，交还编辑器（held），它等前一批有了答复再交。
        // 关了的页面没人收回，往下走到 deliver：关了以后才知道前一批没交到的（stranded），同样不发。
        if (stalled !== undefined && stalled !== stalls && !closed) throw Object.assign(new ArtifactError('unavailable', '前一批还没送到，这一批先不发'), { held: true });
        return send(writes, deadline, batch);
      });
      sending = turn.catch(() => {});
      return turn;
    },
    /**
     * 编辑器每次攒了、发了、有了结果都来说：现在没确认的改动 [{ write, base（改之前的文档）, sent（在途的） }]，从旧到新。
     * `settle(write, base)`：编辑器给的，把一处改动和它改之前的文档都换成写进文件的样子。
     */
    unsent(changes, settle) {
      steps = changes.map(({ write, base, sent }) => {
        const number = sent ? sentAs.get(write.path) : undefined;
        return { key: write.path, after: number === undefined ? batches : number - 1, write, base, settle, sent: number };
      });
      draft.changed();
    },
    onChange(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
  return { capability, initial: initialSnapshot, sync, close };
}
