// 错误码一张表：模块（缓冲层、批注、服务、agent 工具）和视图（view/host/errors.mjs 经相对路径引这个文件）都从这里取。
// 纯 JS，不引 node: 模块，视图的沙箱里也能载入。说明见 docs/module-api.md 第 4 节。
// 已有错误码的字面值不改：视图、编辑器和测试都按它们判断。

/**
 * 错误码 → { http, problem, meaning }。
 * - `http`：服务（lib/service.mjs 的 failure）回答的 HTTP 状态；null 表示不经服务回答（只是 agent 工具的错误，或只出现在文件状态的 problem 里）。
 *   service.mjs 的 failure 直接从这里取；表里没有、或 http 为 null 的码答 500。
 * - `problem`：会不会出现在文件状态的 `problem.code`（快照、status 事件、read 的 problem）里。
 * - `meaning`：什么时候出现。
 */
export const ERRORS = Object.freeze({
  invalid: { http: 400, problem: false, meaning: '请求体不是 JSON 对象、写法或路径不合法、文档太大、缺会话或路径；元素不是 OA 认得的形状；把图片摘要当 src 写回' },
  not_board: { http: 400, problem: false, meaning: '扩展名没有登记，或不是这个工具、这次打开要的格式' },
  outside_workspace: { http: 403, problem: true, meaning: '文件（解开链接后）不在会话的工作目录之内' },
  elsewhere: { http: 409, problem: false, meaning: '带着编号打开，会话现在照这个名字开到的不是那一份（会话换了工作目录）；没有登记任何东西' },
  not_found: { http: 404, problem: false, meaning: '文件不存在、文件编号没登记过、地址不对、没有这个批注线程或版本、没有这个元素' },
  conflict: { http: 409, problem: false, meaning: 'ifMatch 不符，整批没写；paths 列出每个不符的文档（path、expected、actual）' },
  missing_document: { http: 404, problem: false, meaning: '不带 ifMatch 的 update 改的文档已经不在了（别人删了），整批没写；paths 列出这些文档（path）；视图转成契约的 not_found' },
  no_workspace: { http: 409, problem: false, meaning: '会话没有可用的工作目录（还在准备、已回收）' },
  too_many_elements: { http: 409, problem: true, meaning: '这批写完白板会超过 800 个元素，整批没写；作为 problem 时是文件里已经超过，暂停写回' },
  forbidden: { http: 403, problem: false, meaning: '这个会话不能做这件事（放进队列、移出队列、交出、撤回的权限判断，items.mjs 的 mayDo）' },
  locked: { http: 409, problem: false, meaning: '助手的写入要改、替换、删除当前锁着的元素（locked: true），整批没写；错误信息列出锁着的元素、说明要先单独解锁。只加锁、解锁的写入不在此列。人这一侧的写入不受限制（服务不会回这个码）' },
  withdrawn: { http: 409, problem: false, meaning: '带着已撤回的条目编号写入，整批没写；错误信息告诉助手这一条不要处理，继续下一条' },
  stale: { http: 409, problem: false, meaning: '依据的版本之后文件又变过，整批没写：提交（视图）的依据和现在的版本不相等，或助手写入时别人改过；带 current（现在的版本号）' },
  replaced: { http: 409, problem: false, meaning: '这块面板照着出的那份原件换过了，里面的编号可能指着别的东西，整批没写：要助手照现在的重新给一块' },
  operation_reused: { http: 409, problem: false, meaning: '这个操作编号已经用在另一批内容上，整批没写' },
  already_started: { http: 409, problem: false, meaning: '撤回被拒：助手已经开始处理这一条（有版本归属到它），或这一轮已经结束' },
  too_large: { http: 413, problem: false, meaning: '要读的文件超过上限（粘贴图片的服务）；Ask 请求超过上限；一封多条的信放不下（错误里写明最多能放几条）' },
  bad_file: { http: 422, problem: true, meaning: '文件读不了（不是合法的白板单文件），原文件不动。网页是因为太大没打开的，另带 tooLarge: { bytes, max }（字节）' },
  log_failed: { http: 500, problem: true, meaning: '操作记录写不进 ops.jsonl，整批没写；作为 problem 时是有改动还没记进去' },
  read_only: { http: 409, problem: true, meaning: '成品的文件（图片）认得出是我们写的，那一版的图层却读不出来：只看不改，什么都没写' },
  missing_pieces: { http: 409, problem: false, meaning: '文档里写了还没交上来的大块内容，整批没写：先交内容，再交文档' },
  need_model: { http: 409, problem: false, meaning: '要用的大件（点选的模型）还没下载，什么都没写：要由人在页面上点「下载」' },
  unavailable: { http: 503, problem: false, meaning: '查不到会话的工作目录；缓冲层已关闭；文件的登记信息、要打开的路径一时读不出；取卡面时文件一时读不了；批注没送到会话；视图连不上模块' },
  internal: { http: 500, problem: false, meaning: '其他' },
  no_session: { http: null, problem: false, meaning: '只有 agent 工具用：调用方不是会话' },
  missing: { http: null, problem: true, meaning: '文件不在了，暂停写回' },
  read_failed: { http: null, problem: true, meaning: '读文件出错（不是文件不在）' },
  write_failed: { http: 500, problem: true, meaning: '写回文件出错；参数页点「允许」「不再接」，当场照办了但没记下来' },
  unwritable: { http: null, problem: true, meaning: '要写回的内容超过了这个格式能读回的上限（外部改动和没写回的改动合起来超了）：暂停写回，原文件不动，删短后自己写回' },
});

// 缓冲层对外的错误：code 是上表的错误码，服务按它定 HTTP 状态；conflict 另带 paths。
// `say`：给人看的那一句，页面原样显示；`message` 是给代码和助手的，可能带文档路径。没有 `say` 的，页面说自己通用的话。
export class BufferError extends Error {
  constructor(code, message, extra = {}) {
    super(message);
    this.code = code;
    Object.assign(this, extra);
  }
}

/** 原因本来就是说给人听的。 */
export const toPerson = (code, message, extra) => new BufferError(code, message, { ...extra, say: message });
/** `run` 里抛的都是说给人听的（人自己动手时也照原样显示）：记上再抛。 */
export function spoken(run) {
  try {
    return run();
  } catch (error) {
    if (error instanceof BufferError) error.say ??= error.message;
    throw error;
  }
}

const SYSTEM = { EACCES: '没有权限', EPERM: '没有权限', ENOSPC: '磁盘满了', EROFS: '这个位置只能读', ENOENT: '文件不在了' };
/**
 * 给人、给助手看的原因：系统的报错（带着英文和本机路径）换成一句中文，原话写进日志，`what` 说明是在做什么；我们自己写的句子照原样。
 */
export function reasonOf(error, what) {
  const code = String(error?.code ?? '');
  if (error instanceof BufferError || !/^E[A-Z0-9_]+$/.test(code)) return String(error?.message ?? error);
  console.warn(`${what}：${error.message}`);
  return Object.hasOwn(SYSTEM, code) ? SYSTEM[code] : `系统报错（${code}）`;
}

/** 同一操作编号、不同内容：`prior` 是记下的回执。 */
export const reusedOperation = (prior) => new BufferError('operation_reused', `操作编号 ${prior.operation} 已经用过（版本 ${prior.version}），这次的内容和那次不一样，什么都没写。新的改动换一个编号`);
