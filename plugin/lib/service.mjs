// 缓冲层的流式服务（coda.serve 的 files 服务，视图里是 coda-view://service/files/…），路由、事件和错误码见 docs/module-api.md：
//   POST /open                    { session, path } → 登记信息
//   GET  /files/<编号>/snapshot    当前快照
//   POST /files/<编号>/write       { writes, session?, origin?, writeId? } → 回执（操作者记为 person；writeId 重复时不再执行，交回原来的回执，见 docs/module-api.md 第 3 节）
//   POST /files/<编号>/commit      { session, basis, operation, proposal?, inputs?, writes } → 提交的回执（记为 person；依据对不上 409 stale，带 current）
//   GET  /files/<编号>/operations/<操作编号>   那次提交的回执，没有为 404
//   GET  /files/<编号>/events?since=<序号>&epoch=<纪元>&view=<画面>   事件流，按行输出 JSON：不带快照，先发 ping，续不上发 reset；view 说是哪个画面（focus.mjs），可以不带
//   GET  /files/<编号>/focus?session=&view=   { rev, point, work, beside, pointed? }：助手正指着的几处，没有为 null；beside：这个画面的名单里、助手指着而人还没看过的几份（亮点）；pointed：一份文件一个标签的页，这个会话开过的别的几份里的；变了时事件流里推 { type: 'focus', rev }
//   POST /home      { view, session, files, alone?, on?, touched?, gone? } → { beside, pointed? }：停在首页的画面隔几秒问一次，名单里哪几份该亮点；alone 的没有名单，回答 pointed
//   POST /files/<编号>/focus       { view, n, session, visible, idle, version?, old?, trying?, seeing?, selected?, beside?, alone?, on?, touched?, saw? } 或 { view, n, gone: true, beside?, touched?, saw? } → { rev }：这个画面正看着哪、选着什么
//   POST /files/<编号>/focus/clear { point } → { rev }：人收掉助手指着的
//   GET  /files/<编号>/kept        { rev, cleared, items, state }：网页自己记住的东西（kept.mjs，只有网页有）；存了、清了时事件流里推 { type: 'kept', by: 画面 }，不带内容
//   POST /files/<编号>/kept        { view, n, cleared, set?, drop?, state?, over? } → { rev, cleared, stale?, over? }：按项存
//   POST /files/<编号>/kept/clear  { view, cleared } → { rev, cleared, stale? }：清掉第 cleared 本
//   POST /files/<编号>/kept/undo   { view, cleared } → { rev, cleared, stale? }：撤销清出第 cleared 本的那一次
//   GET  /files/<编号>/comments    { rev, threads, followed? }：批注线程
//   GET  /files/<编号>/proposals   { rev, proposals }：助手给的可调面板；有增减、被采纳、报了问题时事件流里推 { type: 'proposals', rev }
//   GET  /files/<编号>/proposals/<方案编号>/adoptions  { adoptions: [{ operation, version, stands? }] }：这块面板的全部采纳，取自版本记录
//   POST /files/<编号>/proposals/<方案编号>/trouble  { reason, message?, inputs? } → { rev }：这块面板在人这边算不出来，记下来告诉助手
//   POST /files/<编号>/proposals/<方案编号>/seen  → { rev }：人看过这块面板了
//   POST /files/<编号>/comments/<动作>   人的批注操作（create、reply、edit、react、resolve、move、remove、send），见 COMMENT_ACTIONS
//   GET  /files/<编号>/queue       { rev, queue, threads }：待交队列（按顺序）和每个线程在流程的哪一站（草稿、空闲、待交、已交出、处理中、已关闭，以及最近一轮的状态）
//   POST /files/<编号>/queue/<动作>  人的队列操作（add 放进队列、remove 移出、handout 交出、withdraw 撤回），见 QUEUE_ACTIONS；队列变了另推事件 { type: 'queue', rev }
//   POST /files/<编号>/ask         { session, to?, request, operation? } → {}：把白板上的「问 agent」发给会话 to（不给就是 session）
//   GET  /files/<编号>/items       { rev, items }：这个文件的全部条目（线程的一轮交办）及状态，只读
//   GET  /files/<编号>/outcomes    { rev, items: [{ item, thread, end }] }：每一轮结束了没有，只读账，版本记录读不了时照样能答
//   GET  /files/<编号>/deliveries  { threads, ask }：每个线程最近一次投递和最近一次「问 agent」（外壳的送达状态）
//   POST /files/<编号>/history     { session, scope } → { current, versions }：版本列表（新的在前），scope 为 session 时只列这个会话的；current 是记录里最新的版本号
//   GET  /files/<编号>/history/<版本>     { version, documents, hashes }：那一版的整块白板和每个文档的哈希
//   POST /files/<编号>/history/diff       { version, path } → { path, op, before, after }：列表上包含这一版的那一条之前、这一版之后
//   POST /files/<编号>/history/restore    { session, version, current, paths?, stack? } → { version, changed }：恢复，记为 person
//   GET  /files/<编号>/carry       { found: { from, threads, versions } | null }：别的检出里有没有等人点的上一份记录，各有几条（第 17 节）
//   POST /files/<编号>/carry       { from } → {}：接过来，页面随后自己重新连上；接不上 409 conflict，话是给人看的
//   GET  /files/<编号>/changes?session=<会话>  { since, current, others, earlierGone? }：这个视图上次看到的版本之后，别人改了哪些（按谁分组）；只读，不动位置
//   POST /frames/start  { file, card?, version?, run, turn, key, each?, watching?, force? } → { go, path?, wait?, changed?, late? }：网页（卡片，不给 card 是整页）要跑之前核对内容、记一笔，写进盘了才答 go 和地址（pages.mjs、frames.mjs）；不给 file 只记账，没有地址
//   POST /frames/watch  { run, turn, watching } → {}：这一页还在观察哪几张，空的就是都稳定了、划掉
//   POST /frames/pulse  { run } → {}：观察期间报一声到
//   GET  /frames/hold/<run>  一直挂着、什么都不写的流：断开时据最近一次报到，认这一页是好好关掉的还是卡死了
//   GET  /files/<编号>/cards/<元素>/<指纹或版本>/index.html  那张卡片的网页，给客户端的隔离框取；这个文件夹里别的一律 404（pages.mjs）
//   GET  /files/<编号>/page/<指纹或版本>/index.html  整个文件就是一份网页的，同上；同一个文件夹下别的路径是它旁边的样式、脚本、图片、字体，不给的 404
//   POST /files/<编号>/seen        { session, version? } → { since, current }：把这个视图「看到哪了」前移到 version（不给就是现在的最新版本），只往前
//   GET  /files/<编号>/live、POST /files/<编号>/live/<动作>   参数文件（.tune）接运行中的画面，见 docs/module-api.md 第 18 节和 LIVE_ACTIONS；
//   这种文件的事件流另带 { type: 'live', live: 状态 }（认的是 events 带的画面编号 view）
//   POST /files/<编号>/matter?upload=<名字>&at=<从哪>[&done=1]  交一片大块内容（请求体是字节）→ { at } 或 { key, size }；GET /files/<编号>/matter/<块的编号>[?at=<从哪>&size=<多少字节>] 取，第 21 节
//   POST /files/<编号>/act         { session, origin?, writeId, stack, src, do, … } → 回执加 steps（撤销、重做另有 undone）：人的一个动作（图片，第 24 节）
//   GET  /files/<编号>/steps?stack=<栈>  { undo: { say } | null, redo: { say } | null }：这条栈现在能退什么、能重做什么
//   POST /files/<编号>/made        { do: text | scale | tiles, n, slot?, …, version? } → 编号和大小：请后台算一块（图片，第 23 节），字节从上面那条取；version 是照哪一版算，不给是现在这份
//   POST /files/<编号>/save-as     { session } → { path, w, h }：现在的样子另存一份 PNG，放在原来那份旁边
//   GET  /fonts/index.css、/fonts/files/<名字>.woff2   改图上的字用的字体，就是后台画字的那一套
//   GET  /models/<名字>、POST …/start、…/stop、…/file?upload=&at=&done=1   要点一下才下的大件（models.mjs，第 25 节）：看到哪一步、开始下、停、人自己挑一个文件分片交上来；
//   用得着它的格式的事件流另带 { type: 'model', model: 状态 }
import { createReadStream } from 'node:fs';
import { open } from 'node:fs/promises';
import { Readable } from 'node:stream';
import { documentHash } from './buffer.mjs';
import { BufferError, ERRORS, reasonOf } from './errors.mjs';
import { nameOf, readMeta } from './files.mjs';
import { focusFor } from './focus.mjs';
import { boardFormat } from './formats/board.mjs';
import { formatNamed, formatOf } from './formats/index.mjs';
import { createFrames } from './frames.mjs';
import { changesSince, notesOf, withSummary } from './changes.mjs';
import { checkVersion, groupOf, groupVersions, newerProblem, readHistory, withInputs } from './history.mjs';
import { keptFor } from './kept.mjs';
import { handFor, placeBeside, stepHands } from './hands.mjs';
import { MAX_PIECE, matterFor } from './matter.mjs';
import { createPages } from './pages.mjs';
import { pastAt, pastDocumentAt } from './past.mjs';
import { createTucked } from './tucked.mjs';
import { proposalsFor } from './proposals.mjs';
import { runtimeFor } from './runtime.mjs';
import { seenFor } from './seen.mjs';

export const json = (value, status = 200) => new Response(JSON.stringify(value), { status, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' } });

export function failure(error) {
  // unexpected：不是我们拼的句子，页面不把它写进诊断报告（屏幕上照旧显示）。
  if (!(error instanceof BufferError)) return json({ error: { code: 'internal', message: reasonOf(error, '没办成'), unexpected: true } }, 500);
  const { code, message, paths, current, tooLarge, noEcho, undelivered, unrecorded, say } = error;
  // HTTP 状态取错误码表（errors.mjs 的 ERRORS）；表里没有、或不经服务回答的码（http 为 null）答 500。
  return json({ error: { code, message, ...(paths ? { paths } : {}), ...(code === 'stale' ? { current } : {}), ...(tooLarge ? { tooLarge } : {}), ...(noEcho ? { noEcho } : {}), ...(undelivered ? { undelivered } : {}), ...(unrecorded ? { unrecorded } : {}), ...(say ? { say } : {}) } }, ERRORS[code]?.http ?? 500);
}

export async function readBody(request) {
  try {
    const value = await request.json();
    if (typeof value === 'object' && value !== null && !Array.isArray(value)) return value;
  } catch {
    // 落到下面
  }
  throw new BufferError('invalid', '请求体应为 JSON 对象');
}

// 请求体的字节，最多 `max`：多出来的不往下读。
async function readBytes(request, max) {
  const chunks = [];
  let size = 0;
  for await (const chunk of request.body ?? []) {
    size += chunk.length;
    if (size > max) throw new BufferError('too_large', `一次最多交 ${max} 字节`);
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

/** 取哪一段（`?at=&size=`）：{ start, length }，到末尾了给剩下的，从末尾以外起的为 null；两个都不带是整块。 */
function spanOf(query, size) {
  const given = ['at', 'size'].map((name) => query.get(name));
  if (given.every((one) => one === null)) return { start: 0, length: size };
  const [at, want] = given.map((one) => (/^\d+$/.test(one ?? '') ? Number(one) : NaN));
  if (!Number.isSafeInteger(at) || !Number.isSafeInteger(want) || want === 0) throw new BufferError('invalid', 'at 应为不小于 0 的整数，size 应为大于 0 的整数，两个一起带');
  return at < size ? { start: at, length: Math.min(want, size - at) } : null;
}

/**
 * 文件流 → 回答的正文。`signal` 不要了就把流关掉，句柄跟着关（拖动放音时，回答还没人读就不要了的很多），正文就此收尾、不报错：
 * 那头已经没人接，报出来的错会变成没人管的。
 */
function quietly(bytes, signal) {
  const leave = () => bytes.destroy(), chunks = bytes.iterator({ destroyOnReturn: false });
  signal?.addEventListener('abort', leave, { once: true });
  bytes.once('close', () => signal?.removeEventListener('abort', leave));
  if (signal?.aborted) leave();
  return new ReadableStream({
    async pull(controller) {
      try {
        const { value, done } = await chunks.next();
        done ? controller.close() : controller.enqueue(new Uint8Array(value.buffer, value.byteOffset, value.length));
      } catch (error) {
        signal?.aborted ? controller.close() : controller.error(error);
      }
    },
    cancel: leave,
  }, { highWaterMark: 0 });
}

/** 大块内容的两条路由（matter.mjs）：`POST …/matter?upload=&at=&done=1&as=` 交一片，`GET …/matter/<编号>[?at=&size=]` 取一块、或其中一段。只有成品的格式才有。
 * 页面要用原件的格式（originals）：地址里就是内容的哈希，取过的不用再取；旧版的原件清掉了回 originals.gone 那一句。 */
async function matterRoute(state, matter, id, request, url, rest, signal) {
  const format = formatOf((await readMeta(state, id)).path);
  if (!format.derived) throw new BufferError('not_found', '没有这个地址');
  if (request.method === 'POST' && rest.length === 0) {
    if (format.newer) {
      const unknown = newerProblem(await readHistory(state, id, format));
      if (unknown) throw new BufferError(unknown.code, unknown.message);
    }
    const { searchParams: query } = url;
    const at = /^\d+$/.test(query.get('at') ?? '') ? Number(query.get('at')) : NaN, as = query.get('as');
    if (as !== null && !Object.hasOwn(format.pieceChecks ?? {}, as)) throw new BufferError('invalid', 'as 不认识');
    return json(await matter.piece(id, { upload: query.get('upload'), at, done: query.get('done') === '1', check: format.pieceChecks?.[as] }, await readBytes(request, MAX_PIECE)));
  }
  const found = request.method === 'GET' && rest.length === 1 ? await matter.find(id, rest[0]) : null;
  const span = found && spanOf(url.searchParams, found.size);
  // 先打开再回：拿到句柄以后，这一块被清掉也读得完。
  const handle = span && await open(found.path).catch((error) => (error.code === 'ENOENT' ? null : Promise.reject(error)));
  if (!handle) throw new BufferError('not_found', format.originals?.gone ?? '没有这一块内容');
  const bytes = handle.createReadStream({ start: span.start, end: Math.max(0, span.start + span.length - 1) });
  // 交上来的是什么字节都有可能：不让浏览器当网页、脚本认。
  return new Response(quietly(bytes, signal), { headers: { 'content-type': 'application/octet-stream', 'x-content-type-options': 'nosniff', 'content-security-policy': 'sandbox', 'content-length': String(span.length), 'cache-control': format.originals ? 'private, max-age=31536000, immutable' : 'no-store' } });
}

/**
 * 请后台算的两条（格式有 made、copy 成员的才有）：`made` 算一块，回答编号；`save-as` 把现在的样子另存一份 PNG，放在原来那份旁边。
 * `made` 的 `version`：照那一版的文档算，和页面看旧版（GET …/history/<版本>）拿到的是同一份；不给就是现在这份。
 */
async function madeRoute(state, buffer, matter, id, request, signal, action) {
  const meta = await readMeta(state, id), format = formatOf(meta.path);
  if (!format.made) throw new BufferError('not_found', '没有这个地址');
  const { version, ...body } = await readBody(request), past = version !== undefined, hand = handFor({ buffer, matter, id, meta, signal, past });
  if (past && action !== 'made') throw new BufferError('invalid', '另存的是现在的样子，不收 version');
  try {
    if (past) {
      const log = await readHistory(state, id, format);
      checkVersion(log, version);
      return json(await format.made(body, await pastAt(state, id, version, log), hand));
    }
    const { documents: list, problem } = await buffer.snapshot(id), documents = new Map(list.map(({ path, data }) => [path, data]));
    if (action === 'made') return json(await format.made(body, documents, hand));
    if (problem?.code === 'read_only' && !problem.saveAs) throw new BufferError('read_only', problem.message);
    const { path, w, h } = await format.copy(documents, hand);
    return json({ path: await placeBeside(meta, '.png', () => createReadStream(path)), w, h });
  } catch (error) {
    if (error.name === 'AbortError') throw new BufferError('unavailable', '不要了，没做');
    throw error;
  }
}

/** 人的动作和栈的样子（第 24 节）：`POST …/act`、`GET …/steps?stack=`。只有收动作的格式才有。 */
async function stepRoute(state, buffer, matter, id, request, url, signal, action) {
  const format = formatOf((await readMeta(state, id)).path);
  if (!format.act) throw new BufferError('not_found', '没有这个地址');
  if (action === 'steps') return buffer.steps(id, url.searchParams.get('stack'));
  const { session, origin, writeId, stack, src, ...given } = await readBody(request);
  const hands = stepHands({ matter, id, format, signal });
  try {
    return await buffer.act(id, { session, origin, writeId, stack, src, action: given, ready: format.ready && ((one) => format.ready(one, hands)) });
  } catch (error) {
    if (error.name === 'AbortError') throw new BufferError('unavailable', '不要了，没做');
    throw error;
  } finally {
    await hands.done();
  }
}

/**
 * 冲刷块的调度：一轮写出之后另排一个 setTimeout(0) 写 `ping()`，同一轮里多次 schedule 只排一个。
 * 事件流（events）和传输测试的 b 项（transport.mjs）用同一个。stop() 撤掉排着的。
 */
export function flushScheduler(ping) {
  let timer = null;
  return {
    schedule() {
      if (timer !== null) return;
      timer = setTimeout(() => {
        timer = null;
        ping();
      });
    },
    stop() {
      clearTimeout(timer);
      timer = null;
    },
  };
}

/** 大件下载（models.mjs）的几条路由。页面关了、请求取消了，正在下的照样下。 */
async function modelRoute(models, request, url, name, action) {
  if (request.method === 'GET' && action === undefined) return models.status(name);
  if (request.method !== 'POST') throw new BufferError('not_found', '没有这个地址');
  if (action === 'start') return models.start(name);
  if (action === 'stop') return models.stop(name);
  if (action !== 'file') throw new BufferError('not_found', '没有这个地址');
  const { searchParams: query } = url;
  const at = /^\d+$/.test(query.get('at') ?? '') ? Number(query.get('at')) : NaN;
  return models.piece(name, { upload: query.get('upload'), at, done: query.get('done') === '1' }, await readBytes(request, MAX_PIECE));
}

/** `leave`：这条流断了时叫一声（焦点据此知道画面还在不在）。`tuning`：参数文件的才给（tuning.mjs）。`downloads(send)`：这份文件用得着的大件，状态一变叫 `send`，回答不听了的函数。 */
function events(buffer, id, url, signal, leave, tuning, faces, downloads) {
  const since = url.searchParams.has('since') ? Number(url.searchParams.get('since')) : undefined;
  const epoch = url.searchParams.get('epoch') ?? undefined;
  const encoder = new TextEncoder();
  let disconnect = () => {};
  let abort;
  let flush = null; // 冲刷块的调度（flushScheduler）
  let stopped = false;
  let unwatch = () => {};
  let unface = () => {};
  let unload = () => {};
  const stop = () => {
    stopped = true;
    flush?.stop();
    unwatch();
    unface();
    unload();
    disconnect();
    leave();
    signal.removeEventListener('abort', abort);
  };
  const stream = new ReadableStream({
    async start(controller) {
      const write = (event) => controller.enqueue(encoder.encode(JSON.stringify(event) + '\n'));
      flush = flushScheduler(() => write({ type: 'ping' }));
      // 冲刷块：每一轮写出的非 ping 事件后补一个 ping；ping（心跳、冲刷块）之后不补。断开、取消、结束后（stop）不再写。
      // Mac 上流里一次大的写出，末尾一段要等这条流后面另有一次写出才交给页面（docs/coda-issues/7-mac-stream-large-write-tail-held.md）：
      // 冲刷块就是这「另一次写出」，让大的实时改动不必等心跳。真机上它时灵时不灵，没起作用时靠心跳（buffer.mjs 的 heartbeatMs，10 秒）放出。
      const client = {
        send: (event) => {
          if (stopped) return;
          write(event);
          if (event.type !== 'ping') flush.schedule();
        },
        end: () => {
          if (!stopped) controller.close();
          stop();
        },
      };
      // 调用方断开：取消订阅，以出错终止响应体。
      abort = () => {
        stop();
        controller.error(signal.reason);
      };
      if (signal.aborted) return abort();
      signal.addEventListener('abort', abort, { once: true });
      // 画面的状态不占序号、不补发：每次连上先发一次现在的。回答之前就登记：页面一听说连上，就能接着看效果。
      if (tuning) unwatch = tuning.watch(id, { view: url.searchParams.get('view'), send: (live) => client.send({ type: 'live', live }), picked: (parts) => client.send({ type: 'picked', parts }), home: (message) => client.send({ type: 'home', ...message }) });
      unface = faces?.connect(id, url.searchParams.get('view'), client.send) ?? unface;
      // 同上：不占序号、不补发，连上先发一次现在的。
      unload = downloads?.((model) => client.send({ type: 'model', model })) ?? unload;
      try {
        disconnect = await buffer.connect(id, { since, epoch }, client);
      } catch (error) {
        stop();
        throw error;
      }
      if (stopped) disconnect(); // 连接期间已取消、断开或结束：订阅没人再解除，这里解除
    },
    cancel: stop,
  });
  return new Response(stream, { headers: { 'content-type': 'application/x-ndjson; charset=utf-8', 'cache-control': 'no-store' } });
}

// 参数文件接画面的动作（tuning.mjs）：请求体 → 调用。allow、deny、pick、unpick 回答 { live: 状态 }。
const LIVE_ACTIONS = {
  allow: async (tuning, id, { port }) => ({ live: await tuning.allow(id, port) }),
  deny: async (tuning, id, { port }) => ({ live: await tuning.deny(id, port) }),
  reload: (tuning, id) => tuning.reload(id),
  values: (tuning, id, body) => tuning.values(id, body),
  release: (tuning, id, body) => tuning.release(id, body),
  pick: async (tuning, id, body) => ({ live: await tuning.pick(id, body) }),
  unpick: async (tuning, id, body) => ({ live: await tuning.unpick(id, body) }),
  claim: (tuning, id, body) => tuning.claim(id, body),
  home: (tuning, id, body) => tuning.home(id, body),
};

/** 隔离框里的网页起跑期间挂着的那条连接（frames.mjs）。先写一行，好让回答马上到页面。 */
function hold(frames, run, signal) {
  let told = false;
  const gone = () => {
    if (told) return;
    told = true;
    signal.removeEventListener('abort', gone);
    frames.gone(run).catch(() => {});
  };
  const stream = new ReadableStream({
    start(controller) {
      controller.enqueue(new TextEncoder().encode('\n'));
      if (signal.aborted) gone();
      else signal.addEventListener('abort', gone, { once: true });
    },
    cancel: gone,
  });
  return new Response(stream, { headers: { 'content-type': 'application/x-ndjson; charset=utf-8', 'cache-control': 'no-store' } });
}

// 人（视图）的批注操作：请求体 → 批注接口（comments.mjs）的调用。回答 { thread }（remove 为 { thread: null }）。
const COMMENT_ACTIONS = {
  create: (comments, id, body) => comments.create(id, body),
  reply: (comments, id, { thread, text, to, look, asks, operation, choice }) => comments.reply(id, thread, text, { to, look, asks, operation, choice }),
  edit: (comments, id, { thread, message, text, to, asks }) => comments.edit(id, thread, message, text, { to, asks }),
  react: (comments, id, { thread, message, emoji, on }) => comments.react(id, thread, message, emoji, on === true),
  resolve: (comments, id, { thread, resolved }) => comments.setResolved(id, thread, resolved === true),
  move: (comments, id, { thread, anchor, location, from, was, nth }) => comments.move(id, thread, anchor, location, from, was, nth),
  remove: (comments, id, { thread, message, only }) => comments.remove(id, thread, message, { only }),
  send: (comments, id, { thread, session, to, view, messageId, operation }) => comments.send(id, thread, { session, to, view, messageId, operation }),
};

// 人（视图）的队列操作：请求体 → 批注接口（comments.mjs）的调用。回答见 docs/module-api.md 第 10 节「待交队列」。
const QUEUE_ACTIONS = {
  add: (comments, id, body) => comments.enqueue(id, body),
  remove: (comments, id, body) => comments.dequeue(id, body),
  handout: (comments, id, body) => comments.handout(id, body),
  withdraw: (comments, id, body) => comments.withdraw(id, body),
};

// 视图的版本路由（rest 是 history 之后的部分）。`state`：插件状态目录。
async function history(buffer, state, id, request, rest) {
  if (request.method === 'POST' && rest.length === 1 && rest[0] === 'restore') {
    const { session = null, stack = null, version, current, paths } = await readBody(request);
    return buffer.restore(id, { version, current, paths, actor: 'person', session, stack });
  }
  await readMeta(state, id); // 核对编号
  const log = await readHistory(state, id);
  if (request.method === 'POST' && rest.length === 0) {
    const { session = null, scope = 'all' } = await readBody(request);
    // 条目（item、inferred）是给 agent 工具看的，视图的版本列表不带。
    const groups = groupVersions(log).filter((group) => scope !== 'session' || group.session === session).map(({ item, inferred, ...group }) => group);
    return { current: log.head, versions: await withInputs(state, id, groups) };
  }
  if (request.method === 'GET' && rest.length === 1 && /^\d+$/.test(rest[0])) {
    const version = Number(rest[0]);
    checkVersion(log, version);
    const documents = await pastAt(state, id, version, log);
    return { version, documents: Object.fromEntries(documents), hashes: Object.fromEntries([...documents].map(([path, data]) => [path, documentHash(data)])) };
  }
  if (request.method === 'POST' && rest.length === 1 && rest[0] === 'diff') {
    const { version, path } = await readBody(request);
    checkVersion(log, version);
    const from = groupOf(log, version)?.from ?? version;
    const before = await pastDocumentAt(state, id, from - 1, path, log);
    const after = await pastDocumentAt(state, id, version, path, log);
    return { path, op: before === null ? 'added' : after === null ? 'deleted' : 'edited', before, after };
  }
  throw new BufferError('not_found', '没有这个地址');
}

// 视图的读取位置路由（docs/module-api.md 第 13 节）。视图的会话编号是它自报的（核对不了），按它存位置、认哪些改动是它自己的（身份 person 加这个会话）。
// 只读版本记录（和版本路由一样，不载入文件）：文件已经不在了也能答。
const viewSession = (value) => {
  if (typeof value !== 'string' || value === '') throw new BufferError('invalid', 'session 应为视图所在的会话编号（非空字符串）');
  return value;
};

// 这个视图上次看到的版本之后别人改了哪些。从没看过（没有位置，或位置比版本记录还新）：since 为 null，others 为空，视图不用高亮。
// 先读位置、再读版本记录：版本记录只会更新，位置不会比它新。
async function viewChanges(seen, state, id, session) {
  await readMeta(state, id); // 核对编号
  viewSession(session);
  const since = await seen.get(id, 'views', session);
  const log = await readHistory(state, id);
  if (since === null || since > log.head) return { since: null, current: log.head, others: [] };
  const report = changesSince(log, { since, who: { actor: 'person', session }, splitPersons: true });
  return {
    since,
    current: log.head,
    others: report.others.map(({ changes, notes, ...group }) => withSummary({ ...group, paths: changes.length, changes }, log.format.summarize(changes, notesOf(notes, changes)))),
    ...(report.earlierGone ? { earlierGone: { oldest: report.oldest } } : {}),
  };
}

// 视图报「看到哪了」：只往前（比现在的位置小的不动），不能比版本记录里最新的版本还新。写盘失败直接报错（视图靠它记住看到哪了），位置回到失败之前。
// 版本头在位置队列里的这一步里读：并发的两个请求按先后各自看到当时最新的版本头，晚到的旧请求不会把位置退回去；
// 位置比版本头还新（状态目录被换过）才退回来。
async function viewSeen(seen, state, id, { session, version }) {
  await readMeta(state, id);
  viewSession(session);
  return seen.step(id, 'views', session, async (current) => {
    const log = await readHistory(state, id);
    const to = version === undefined ? log.head : version;
    if (!Number.isInteger(to) || to < 0 || to > log.head) throw new BufferError('invalid', `version 应为 0～${log.head} 的整数（现在最新的版本是 ${log.head}）`);
    const stale = current !== null && current > log.head;
    return { to, force: stale, persist: current === null || to > current || stale, value: { since: stale ? to : Math.max(current ?? 0, to), current: log.head } };
  }, { strict: true });
}

/**
 * `proposals`：方案的存储（proposals.mjs），不给就用这个缓冲层的那一份（工具用的同一份）。`tuning`：参数文件接画面（tuning.mjs），不给就没有那几条路由。
 * `models`：大件下载（models.mjs），不给就没有那几条路由；`modelsOf`：格式名 → 这种文件的页面用得着哪几样，它们的状态随事件流推。
 */
export function filesHandler(buffer, comments, state, { proposals = proposalsFor(buffer, state), focus = focusFor(buffer, state), kept = keptFor(buffer, state), tuning, faces, models, modelsOf = {} } = {}) {
  const runtime = runtimeFor(buffer, state);
  const frames = createFrames({ state });
  const pages = createPages({ buffer, state, frames, faces });
  const tucked = createTucked(state);
  const matter = matterFor(state);
  const downloadsOf = async (id) => {
    const names = models ? modelsOf[formatOf((await readMeta(state, id)).path).name] : null;
    return names && ((send) => {
      const offs = names.map((name) => models.watch(name, send));
      return () => offs.forEach((off) => off());
    });
  };
  return async (request, { signal }) => {
    const url = new URL(request.url);
    const [, files, id, action, ...rest] = url.pathname.split('/');
    try {
      if (request.method === 'POST' && url.pathname === '/open') {
        // 不给 format 只收白板：白板视图不带它，拿到别的格式的路径照旧被拒绝，不会把一份文字装进画布。
        const body = await readBody(request);
        const format = formatNamed(body.format ?? boardFormat.name);
        const meta = await buffer.open({ session: body.session, path: body.path, only: format, expected: body.id });
        // 顺便告诉它哪几块收着：编辑器画第一帧就照它摆。读不出当没收着。
        return json({ ...meta, path: nameOf(meta), tucked: await tucked.get(format.name), tuckHint: !(await tucked.hinted()) });
      }
      if (request.method === 'POST' && url.pathname === '/tucked') {
        const body = await readBody(request);
        const { name } = formatNamed(body.format);
        if (body.hinted === true) await tucked.said();
        else await tucked.set(name, body.tucked, body);
        return json({});
      }
      if (request.method === 'POST' && url.pathname === '/home') {
        const body = await readBody(request);
        if (body.alone === true) await focus.recall(body.session, true);
        return json(focus.home(body));
      }
      if (files === 'frames' && request.method === 'POST' && action === undefined && ['start', 'watch', 'pulse'].includes(id)) return json(await (id === 'start' ? pages : frames)[id](await readBody(request), signal));
      if (files === 'frames' && request.method === 'GET' && id === 'hold' && rest.length === 0) return hold(frames, action, signal);
      if (models && files === 'models' && id !== undefined && rest.length === 0) return json(await modelRoute(models, request, url, id, action));
      // 这两支到此为止：框里的网页够得着它自己那个文件夹，不许往下落到别的路由。
      if (files === 'files' && action === 'faces' && faces) {
        if (request.method !== 'GET') throw new BufferError('not_found', '没有这张卡面');
        return await pages.face(id, rest, signal);
      }
      if (files === 'files' && (action === 'cards' || action === 'page')) {
        if (request.method !== 'GET') throw new BufferError('not_found', '没有这个地址');
        return await (action === 'cards' ? pages.card(id, rest) : pages.whole(id, rest, signal));
      }
      if (files === 'files' && action === 'comments' && rest.length === 1 && request.method === 'POST' && Object.hasOwn(COMMENT_ACTIONS, rest[0])) {
        return json({ thread: await comments.forView(id, await COMMENT_ACTIONS[rest[0]](comments, id, await readBody(request))) });
      }
      if (files === 'files' && action === 'queue' && rest.length === 1 && request.method === 'POST' && Object.hasOwn(QUEUE_ACTIONS, rest[0])) {
        return json(await QUEUE_ACTIONS[rest[0]](comments, id, await readBody(request)));
      }
      if (tuning && files === 'files' && action === 'live') {
        if (request.method === 'GET' && rest.length === 0) return json({ live: await tuning.state(id) });
        if (request.method === 'POST' && rest.length === 1 && Object.hasOwn(LIVE_ACTIONS, rest[0])) return json(await LIVE_ACTIONS[rest[0]](tuning, id, await readBody(request)));
      }
      if (files === 'files' && action === 'focus' && rest.length === 1 && rest[0] === 'clear' && request.method === 'POST') return json(focus.clear(id, (await readBody(request)).point));
      if (files === 'files' && action === 'kept' && rest.length === 1 && ['clear', 'undo'].includes(rest[0]) && request.method === 'POST') return json(await kept[rest[0]](id, await readBody(request)));
      if (files === 'fonts' && request.method === 'GET') {
        const { fontFile } = await import('./image/fonts.mjs'); // 改图上的字才用得到
        const { bytes, type } = await fontFile(url.pathname.slice('/fonts/'.length));
        return new Response(bytes, { headers: { 'content-type': type, 'x-content-type-options': 'nosniff', 'content-length': String(bytes.length), 'cache-control': 'public, max-age=86400' } });
      }
      if (files === 'libs' && request.method === 'GET') {
        const { libFile } = await import('./libs.mjs'); // 打开三维文件才用得到
        const { bytes, type } = await libFile(url.pathname.slice('/libs/'.length));
        return new Response(bytes, { headers: { 'content-type': type, 'content-encoding': 'gzip', 'x-content-type-options': 'nosniff', 'content-length': String(bytes.length), 'cache-control': 'public, max-age=31536000, immutable' } });
      }
      if (files === 'files' && rest.length === 0 && request.method === 'POST' && ['made', 'save-as'].includes(action)) return await madeRoute(state, buffer, matter, id, request, signal, action);
      if (files === 'files' && rest.length === 0 && ((action === 'act' && request.method === 'POST') || (action === 'steps' && request.method === 'GET'))) return json(await stepRoute(state, buffer, matter, id, request, url, signal, action));
      if (files === 'files' && action === 'matter') return await matterRoute(state, matter, id, request, url, rest, signal);
      if (files === 'files' && action === 'history') return json(await history(buffer, state, id, request, rest));
      if (files === 'files' && action === 'proposals' && rest.length === 2 && rest[1] === 'trouble' && request.method === 'POST') return json(await proposals.trouble(id, decodeURIComponent(rest[0]), await readBody(request)));
      if (files === 'files' && action === 'proposals' && rest.length === 2 && rest[1] === 'seen' && request.method === 'POST') return json(await proposals.see(id, decodeURIComponent(rest[0])));
      if (files === 'files' && action === 'proposals' && rest.length === 2 && rest[1] === 'adoptions' && request.method === 'GET') return json({ adoptions: await runtime.adoptionsOf(id, decodeURIComponent(rest[0])) });
      if (files === 'files' && action === 'operations' && rest.length === 1 && request.method === 'GET') return json(await runtime.receipt(id, decodeURIComponent(rest[0])));
      if (files === 'files' && rest.length === 0 && request.method === 'GET' && action === 'changes') return json(await viewChanges(seenFor(buffer, state), state, id, url.searchParams.get('session')));
      if (files === 'files' && rest.length === 0 && request.method === 'POST' && action === 'seen') return json(await viewSeen(seenFor(buffer, state), state, id, await readBody(request)));
      if (files === 'files' && rest.length === 0) {
        if (faces && request.method === 'POST' && action === 'face') return json(await faces.ask(id, await readBody(request), signal));
        if (request.method === 'GET' && action === 'snapshot') {
          const snapshot = await buffer.snapshot(id);
          return json(tuning ? await tuning.arranged(id, snapshot) : snapshot);
        }
        if (request.method === 'POST' && action === 'write') {
          const { writes, session = null, origin = null, writeId = null } = await readBody(request);
          return json(await buffer.write(id, writes, { actor: 'person', session, origin, writeId, fromPage: true }));
        }
        if (action === 'focus' && ['GET', 'POST'].includes(request.method)) {
          await readMeta(state, id); // 核对编号：别给没有的文件记一份
          if (request.method === 'GET') return json(focus.current(id, url.searchParams.get('session'), url.searchParams.get('view')));
          const body = await readBody(request);
          if (body.alone === true) await focus.recall(body.session, true);
          return json(focus.report(id, body));
        }
        if (action === 'kept' && ['GET', 'POST'].includes(request.method)) return json(await (request.method === 'GET' ? kept.read(id) : kept.save(id, await readBody(request))));
        if (request.method === 'GET' && action === 'comments') {
          const { threads, ...rest } = await comments.list(id);
          return json({ ...rest, threads: await Promise.all(threads.map((one) => comments.forView(id, one))) });
        }
        if (action === 'carry') {
          if (request.method === 'GET') return json({ found: await buffer.predecessor(id) });
          // 排在这份批注已有的改动后面：改到一半的先写完，再判接不接得上。
          if (request.method === 'POST') {
            const { from } = await readBody(request);
            return json(await comments.exclusive(id, () => buffer.carry(id, from)) ?? {});
          }
        }
        if (request.method === 'GET' && action === 'proposals') return json(await proposals.list(id));
        if (request.method === 'POST' && action === 'commit') return json(await runtime.commit(id, await readBody(request), { comments, proposals }));
        if (request.method === 'GET' && action === 'items') return json(await comments.items(id));
        if (request.method === 'GET' && action === 'outcomes') return json(await comments.outcomes(id));
        if (request.method === 'GET' && action === 'queue') return json(await comments.queue(id));
        if (request.method === 'GET' && action === 'deliveries') return json(await comments.deliveries(id, url.searchParams.has('messageId') ? Object.fromEntries(url.searchParams) : undefined));
        if (request.method === 'POST' && action === 'ask') {
          await comments.ask(id, await readBody(request));
          return json({});
        }
        if (request.method === 'GET' && action === 'events') {
          await buffer.snapshot(id); // 先载入：文件读不了时回答错误，而不是开一条空的流
          const live = tuning && (await tuning.handles(id)) ? tuning : null;
          const view = url.searchParams.get('view');
          const downloads = await downloadsOf(id);
          return events(buffer, id, url, signal, view === null ? () => {} : focus.connect(id, view), live, faces, downloads);
        }
      }
      throw new BufferError('not_found', '没有这个地址');
    } catch (error) {
      return failure(error);
    }
  };
}
