// 现宿主（Coda）的适配实现：由宿主对象 `coda`（activate 的参数）构造适配对象，接口见 host/interface.mjs。
// 整个插件里直接调宿主对象的方法只在这个文件里；宿主对象的方法在调用时才取（宿主对象上的成员后来被换掉，这里也用换后的）。
import { CAPABILITIES } from './interface.mjs';

const THREAD = 'coda/thread@1';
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

export function createCodaHost(coda) {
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
