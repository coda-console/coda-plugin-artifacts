// 现宿主（Coda）的适配实现：由宿主对象 `coda`（activate 的参数）构造适配对象，接口见 host/interface.mjs。
// 整个插件里直接调宿主对象的方法只在这个文件里；宿主对象的方法在调用时才取（宿主对象上的成员后来被换掉，这里也用换后的）。
import { CAPABILITIES } from './interface.mjs';

const THREAD = 'coda/thread@1';
const WORKFLOW = 'coda/workflow@1';
/** 插件自带的一步空转流程（plugin/.coda/workflows/ 里那一个）：起它的时候带一句话，会话就当场开始。只会起这一条。 */
export const START_WORKFLOW = 'coda-artifacts-hand-over';
// 出了这几种错，那边一定没做：没有这组权限、后端不认识这个操作。
const NEVER_TAKEN = new Set(['forbidden', 'unsupported', 'unsupported_request', 'unsupported_protocol']);
// 会话工具的名字：协议名 <命名空间>/<协议短名>@<版本>，工具叫 <命名空间>_<协议短名>_<操作或流>，名字里不是字母数字、下划线、连字符的换成下划线
// （Coda 按清单生成会话工具时的规则，test/skill.test.mjs 按同一规则核对）。
const toolNameOf = (protocol, operation) => `${protocol.slice(0, protocol.indexOf('@')).replace('/', '_')}_${operation}`.replace(/[^A-Za-z0-9_-]/g, '_');

// 调用者的会话：Coda 填的直接调用方（ctx.caller.parent，kind 为 coda/thread@1）；没有就是 null。
function callerSession(ctx) {
  const parent = ctx?.caller?.parent;
  return parent?.kind !== THREAD || typeof parent.id !== 'string' || !parent.id ? null : parent.id;
}

// 发起调用的那一轮（ctx.caller.parent.turnId）：宿主只在做事的操作上带，没有就是 null。
function callerTurn(ctx) {
  const turn = ctx?.caller?.parent?.turnId;
  return typeof turn === 'string' && turn ? turn : null;
}

/** 最多等 `ms` 毫秒；`signal` 到点了也不等了。 */
const within = (promise, ms, signal) => {
  let timer;
  let stop;
  const late = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error(`${ms / 1000} 秒没有回音`)), ms);
    stop = () => reject(new Error('等到点了，没有回音'));
    if (signal?.aborted) stop();
    else signal?.addEventListener('abort', stop, { once: true });
  });
  return Promise.race([promise, late]).finally(() => {
    clearTimeout(timer);
    signal?.removeEventListener('abort', stop);
  });
};

/** `answerMs`：叫会话的每一问最多等多久。 */
/** 叫会话那一问的回答 → 适配层的四种下场。平台答过话、可是说不准的带 `again: false`：它对一个编号只存一个结果，再问也是这一句。 */
const woken = (answer) => {
  if (answer?.told === true) return { result: 'taken' };
  if (answer?.told === false) return { result: 'archived' };
  return { result: 'unknown', message: '平台的回答看不懂', again: false };
};
// `idempotency_conflict` 也带着 effects: none，说的却是这个编号以前收过、字对不上：不能当没收。
const notWoken = ({ code, effects, message } = {}) => (effects === 'none' && code !== 'idempotency_conflict' ? { result: 'refused', message } : { result: 'unknown', message, again: false });

export function createCodaHost(coda, { answerMs = 5000 } = {}) {
  /** 会话能起的流程里我们自己那一条的记录编号；没有是 null。同名的别的流程不认。 */
  async function flowOf(session, signal) {
    if (typeof coda.query !== 'function' || typeof coda.call !== 'function') return null;
    const listing = await within(coda.query({ kind: THREAD, id: session }, 'workflows', {}), answerMs, signal);
    const ours = (Array.isArray(listing?.workflows) ? listing.workflows : []).find((one) => one?.spec?.plugin === coda.plugin.id && one.spec.workflow === START_WORKFLOW);
    return typeof ours?.id === 'string' && ours.id ? ours.id : null;
  }
  return {
    stateDir: coda.plugin.state,
    can: (name) => CAPABILITIES.includes(name),
    async workspace(session) {
      const detail = await coda.query({ kind: THREAD, id: session }, 'workspace', {});
      if (detail?.state !== 'ready' || typeof detail.path !== 'string' || !detail.path) return null;
      const { uploadsPath } = detail; // 旧宿主没有这一项
      return { path: detail.path, project: detail.project ?? null, ...(typeof uploadsPath === 'string' && uploadsPath ? { uploadsPath } : {}) };
    },
    async sessions() {
      // 本机的会话记录（权限组 read）：spec.project 是项目编号，status.archived、status.familyArchived 是会话自己、它所在一族是否归档。
      // 列举本身失败在这里抛；回答不是数组、或有读不了字段的元素（null、undefined）要到 read() 才抛错，是内部错误，不当作列不出；别的元素不校验。
      const entries = await coda.list(THREAD, { scope: 'local' });
      return {
        read: () => entries.map((entry) => ({
          id: entry.id,
          title: entry.status?.title,
          project: { id: entry.spec?.project },
          archived: Boolean(entry.status?.archived || entry.status?.familyArchived),
        })),
      };
    },
    tell: (session, text) => coda.tell(session, text),
    wakes: (session) => flowOf(session).then((flow) => flow !== null, () => false),
    async start(session, text, { id, signal }) {
      let flow;
      try {
        flow = await flowOf(session, signal);
      } catch (error) {
        return { result: 'refused', message: error?.message };
      }
      if (flow === null) return { result: 'refused', message: '没有能叫它的流程' };
      if (signal?.aborted) return { result: 'refused', message: '还没叫就到点了' };
      try {
        const answer = await within(coda.call({ kind: WORKFLOW, id: flow }, 'run', { session, message: text }, { id, timeout: answerMs }), answerMs + 500, signal);
        return typeof answer?.run === 'string' ? { result: 'started' } : { result: 'unknown', message: '回答里没有运行编号' };
      } catch (error) {
        const { code, effects, message } = error ?? {};
        // 这个编号以前收过，只是字对不上：不能当没收，再送就成了两份。
        if (code === 'idempotency_conflict') return { result: 'unknown', message, again: false };
        return { result: effects === 'none' || (effects === undefined && NEVER_TAKEN.has(code)) ? 'refused' : 'unknown', message };
      }
    },
    // 到点了只是我们不再等，不告诉平台：把时限或信号交给它，它会把这个编号记成「放弃了」，以后怎么问都是这一句。
    wake(session, text, { id, signal }) {
      const asked = Promise.resolve().then(() => coda.call({ kind: THREAD, id: session }, 'wake', { text }, { id })).then(woken, notWoken);
      if (!signal) return asked;
      let stop;
      const late = new Promise((resolve) => {
        stop = () => resolve({ result: 'unknown', message: '没有回音' });
        if (signal.aborted) stop();
        else signal.addEventListener('abort', stop, { once: true });
      });
      return Promise.race([asked, late]).finally(() => signal.removeEventListener('abort', stop));
    },
    // 会话名单（权限组 read）：每条 { id, turn, needsAction, title }，turn 是正在跑的那一轮，没在跑是 null；开始、结束各通知一次。
    async turns(listener) {
      await coda.watch('threads', ({ type, id, object }) => listener(id, type === 'DELETED' ? undefined : object?.turn ?? null));
    },
    spawn: (command, args, options) => coda.spawn(command, args, options),
    toolName: toolNameOf,
    toolError: (code, message) => coda.error(code, message, { effects: 'none' }),
    tools: {
      handle: (protocol, operation, handler) => coda.handle(protocol, operation, (input, ctx) => handler(input, { session: callerSession(ctx), turn: callerTurn(ctx) })),
      stream: (protocol, name, handler) => coda.stream(protocol, name, (request, ctx) => handler(request, { session: callerSession(ctx), input: ctx?.input })),
      records: (protocol, entries) => coda.replace(protocol, entries),
    },
    views: { register: (id, provider) => coda.views.register(id, provider) },
    serve: (name, handler) => coda.serve(name, handler),
  };
}
