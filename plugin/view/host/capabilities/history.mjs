// history 能力：接插件模块的版本（docs/module-api.md 第 12 节），形状照 OA 契约（HistoryCapability），编辑器的版本面板和预览直接用。
// - 列出（POST /files/<编号>/history）：默认只列这一页的会话的版本，可以切到这个文件的全部版本（setScope），切换后通知面板重新列出。
//   scope、setScope 也在 capability 上（OA 契约之外，我们加的可选成员），编辑器的版本面板据此显示「本会话 / 全部」切换。
//   每条的 n 是模块列表上的 version（这一条最后一批的版本号），读它就是这一条之后的白板；最新的一条带 current。
// - 作者：OA 只有 person、agent、system（system 显示成「初始版本」）。这一页的会话里的人是 owner（面板显示「你」），
//   别的会话的人、agent 名字里注明；外部改动（直接改文件）照 OA 的说法算 agent（「磁盘上的改动」），名字是「别处」。
// - 改了什么：模块按格式给每一条算了摘要（白板 elements、meta；文档 changed、lines、headings、moreHeadings），原样放在 summary 里（OA 契约之外），
//   编辑器拿它说成一句话。
// - 列表用「跟上」（../keep-up.mjs，没人等着就不拉），本会话和全部各一条：每次列出都现问，同时只有一趟。恢复用的依据跟着后问的那一趟走，先问的后到不往回拉。
// - 换了纪元（../link.mjs），依据和缓存着的旧版本都不算数了：版本记录可能换过。
// - 路径照 OA 的版本历史写成 db/<集合>/<文档>（db/elements/<id>、db/board/meta）。
// - 读某一版（files、read）：一次取整版（GET /files/<编号>/history/<版本>），按版本缓存最近几版，预览逐个文档 read 时不再请求。
// - diff：列表上包含这一版的那一条之前、这一版之后的同一文档（POST …/history/diff），JSON 缩进两格，面板按行比较。
// - 恢复（POST …/history/restore）：经模块写进缓冲层，记为 person 和这一页的会话，打开这个文件的页面都会收到改动；可以只恢复部分路径
//   （编辑器的「恢复选中元素」就是带 paths 的恢复，版本里记上 restoredFrom）。
// - restore 的回答里有 skippedLocked（模块恢复时跳过了当前锁着的元素，数组是它们的编号）就原样交给编辑器，没有这个键时和以前一样。
// - versionsAfter（OA 契约之外，我们加的可选成员）：版本 n 之后所有人做的版本（不管面板切在本会话还是全部），预览旧版本时说「之后还有谁的改动」。
// - onChange：事件流里来了改动（谁改的都算），或 db 经请求取到快照（启动、续不上时），停手 NOTIFY_MS 后通知一次（{ n: null }），面板重新列出；连续改动时每来一条就重新计时。
// - notices、note：不支持（列表里没有提醒，note 以 unavailable 失败）。
import { ArtifactError, rewrap } from '../errors.mjs';
import { keepUp } from '../keep-up.mjs';
import { createLink } from '../link.mjs';
import { call, orUnsure, unheard } from '../service.mjs';

const PREFIX = 'db/';
const CODES = { invalid: 'invalid', not_found: 'not_found', conflict: 'conflict' };
const KEEP_VERSIONS = 4; // 缓存最近几版的内容
const NOTIFY_MS = 250; // 停手多久后通知面板重新列出（模块每次列出都要读一遍 ops.jsonl）
const LIMIT_MS = 10_000; // 列出、恢复、比较最多等模块这么久
const READ_LIMIT_MS = 30_000; // 取一整版的内容，同 db.mjs 取快照
const SUMMARY = ['elements', 'meta', 'changed', 'lines', 'headings', 'moreHeadings']; // 列表条目里格式适配器给的那几项

const failed = (error) => Promise.reject(rewrap(CODES[error.code] ?? 'unavailable', error));
const docOf = (path) => (path.startsWith(PREFIX) ? path.slice(PREFIX.length) : path);

/** 模块列表上一条的作者 → OA 的 HistoryAuthor。`session`：这一页的会话。 */
export function authorOf({ actor, session: by }, session) {
  if (actor === 'external') return { kind: 'agent', id: 'external', name: '别处' };
  const other = by !== session;
  if (actor === 'agent') return { kind: 'agent', id: `agent:${by}`, name: other ? '助手（别的会话）' : '助手' };
  return other ? { kind: 'person', id: `person:${by}`, name: '你（别的会话）' } : { kind: 'person', id: 'owner', name: '我' };
}

/**
 * `id`：/open 回答的文件编号；`session`：这一页的会话；`show(data)`：一个文档给人看、给编辑器读的样子（格式说明的 `versionText`，默认缩进的 JSON）。
 * `link`：认纪元的那一处。`limit`、`readLimit`：最多等多久，后一个是取一整版的内容。
 * 回答 { capability, take(event), scope(), setScope(scope), close() }：take 收 db.mjs 交来的事件流事件；
 * scope 为 'session'（默认，只列这个会话的版本）或 'all'；close 停掉排着的通知。
 */
export function connectHistory({ id, session, link = createLink(), limit = LIMIT_MS, readLimit = READ_LIMIT_MS, show = (data) => JSON.stringify(data, null, 2) }) {
  const text = (data) => (data === null ? null : show(data));
  const base = `files/files/${id}/history`;
  const listeners = new Set();
  const versions = new Map(); // 版本号 → Promise<{ documents, hashes }>
  const controller = new AbortController();
  const request = async (path, body, options) => {
    const answer = await call(path, body, { signal: controller.signal, ...options });
    controller.signal.throwIfAborted();
    return answer;
  };
  let scope = 'session';
  let timer = null;
  let current; // 恢复用的依据
  let asked = 0; // 问过几趟列表
  let heeded = 0; // 依据来自第几趟
  let turns = 0; // 换过几次纪元

  const lineOf = (which) => {
    let answer;
    const line = keepUp({
      link, lazy: true, limit,
      run: async (signal) => {
        const turn = (asked += 1);
        return { turn, listed: await call(base, { session, scope: which }, { signal }) };
      },
      landed({ turn, listed }) {
        answer = listed;
        if (turn < heeded) return;
        heeded = turn;
        current = listed.current;
      },
    });
    return {
      close: line.close,
      async ask() {
        line.nudge();
        await line.settled().catch(failed);
        return answer;
      },
    };
  };
  const lines = { session: lineOf('session'), all: lineOf('all') };
  const off = link.on((what) => {
    if (what !== 'turn') return;
    turns += 1;
    current = undefined;
    versions.clear();
  });

  const notify = () => {
    clearTimeout(timer);
    timer = null;
    for (const listener of listeners) listener({ n: null });
  };
  const version = (n) => {
    if (!versions.has(n)) {
      const turn = turns;
      // 路上换了纪元：回答是上一个纪元的，重取。
      const loading = request(`${base}/${n}`, undefined, { limit: readLimit }).then((answer) => (turn === turns ? answer : version(n)));
      versions.set(n, loading);
      loading.catch(() => versions.get(n) === loading && versions.delete(n));
      if (versions.size > KEEP_VERSIONS) versions.delete(versions.keys().next().value);
    }
    return versions.get(n).catch(failed);
  };

  const summaryOf = (one) => Object.fromEntries(SUMMARY.filter((key) => one[key] !== undefined).map((key) => [key, one[key]]));

  const versionOf = (head) => (one) => ({
    n: one.version,
    summary: summaryOf(one),
    first: one.first,
    at: one.at,
    author: authorOf(one, session),
    files: one.changes.map(({ path, op }) => ({ path: PREFIX + path, op })),
    ...(one.restoredFrom ? { restoredFrom: one.restoredFrom } : {}),
    ...(one.version === head ? { current: true } : {}),
  });

  const capability = {
    async list({ scope: requested = scope } = {}) {
      const { current: head, versions: listed } = await lines[requested].ask();
      return {
        current: head,
        versions: listed.map(versionOf(head)),
        notices: [],
        canRestore: true,
      };
    },
    async files(n) {
      const { documents, hashes } = await version(n);
      return Object.fromEntries(Object.keys(documents).map((path) => [PREFIX + path, { sha256: hashes[path], size: new TextEncoder().encode(text(documents[path])).length }]));
    },
    async read(n, path) {
      const { documents } = await version(n);
      const data = documents[docOf(path)];
      if (data === undefined) throw new ArtifactError('not_found', `版本 ${n} 里没有 ${path}`);
      return text(data);
    },
    async readBytes(n, path) {
      return new TextEncoder().encode(await capability.read(n, path));
    },
    async diff(n, path) {
      const { op, before, after } = await request(`${base}/diff`, { version: n, path: docOf(path) }, { limit }).catch(failed);
      return { path, n, op, before: text(before), after: text(after) };
    },
    async restore(n, paths, basis = current) {
      if (basis === undefined) {
        notify();
        throw new ArtifactError('conflict', '请先刷新版本列表再恢复');
      }
      const answer = await request(`${base}/restore`, { session, current: basis, version: n, ...(paths ? { paths: paths.map(docOf) } : {}) }, { limit }).catch((error) => {
        if (error.code === 'conflict' || unheard(error)) notify();
        return failed(orUnsure(error, '没有回答，不确定恢复了没有。看更新后的版本列表。'));
      });
      if (answer.version != null) {
        current = answer.version;
        heeded = asked + 1; // 恢复写成以前问的那几趟，说的是恢复以前
      }
      const skipped = Array.isArray(answer.skippedLocked) && answer.skippedLocked.length > 0 ? { skippedLocked: [...answer.skippedLocked] } : {};
      return { version: answer.version, changed: answer.changed.map((path) => PREFIX + path), ...skipped };
    },
    async versionsAfter(n) {
      const { current: head, versions: listed } = await lines.all.ask();
      return listed.filter((one) => one.version > n).map(versionOf(head));
    },
    dismissNotice: async () => {},
    note: () => Promise.reject(new ArtifactError('unavailable', '不支持版本备注')),
    onChange(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    scope: () => scope,
    setScope(next) {
      if (next !== 'session' && next !== 'all') throw new ArtifactError('invalid', `不认识的版本范围：${next}`);
      scope = next;
      notify();
    },
  };

  return {
    capability,
    take(event) {
      link.take(event);
      if (event.type !== 'change' && event.type !== 'snapshot') return;
      clearTimeout(timer);
      timer = setTimeout(notify, NOTIFY_MS);
    },
    scope: () => scope,
    setScope: (next) => capability.setScope(next),
    close() {
      controller.abort();
      off();
      for (const line of Object.values(lines)) line.close();
      listeners.clear();
      versions.clear();
      clearTimeout(timer);
    },
  };
}
