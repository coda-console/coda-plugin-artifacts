// 测试用的假 coda：形状照官方插件仓库的 mock（test/helpers/mock-coda.mjs），只实现插件模块用到的接口：
// plugin、views.register、serve（登记处理函数，经 request 当调用方去问）、query（coda/thread@1 的 workspace，回答由 threads 给）、
// list（coda/thread@1 的记录，由 records 给：数组，或 Error 表示列不出）、
// handle（登记操作，经 invoke 当会话去调）、stream（登记记录的流，经 openStream 当会话去读）、replace（记下登记的记录）、error、tell（记下发给会话的文字，回答由 tell 给）、
// spawn（本机真起进程，把手的形状同平台：pid、stdin、stdout、stderr、exited、kill；起过什么记在 spawned）。
// 另有 host：经「Coda 实现」（plugin/lib/host/coda.mjs）由这个假 coda 构造的适配对象，内核的测试把它传给缓冲层、批注、服务和工具；
// 以及临时目录、按时限等条件、读事件流的小工具。引入它，macOS 上的「盯目录」就换成轻的（见 folder-watch.mjs）。
import { spawn } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { copyFile, mkdtemp, readFile, realpath, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after } from 'node:test';
import { fileURLToPath } from 'node:url';
import { createCodaHost } from '../../plugin/lib/host/coda.mjs';
import './folder-watch.mjs';

export const PLUGIN = fileURLToPath(new URL('../../plugin/', import.meta.url));
export const SAMPLE = join(PLUGIN, 'fixtures', 'sample.board.json');

// 清单里每个操作在哪个协议：agent 工具分在读写看和批注版本（coda-artifacts/artifact@1）、按文字读写（coda-artifacts/text@1）上，测试按操作名去调。
// 两个协议有同名的操作（read、write）时认清单里排在前面的（artifact@1）；调别的协议的直接写协议名。
const OPERATION_KINDS = new Map(JSON.parse(readFileSync(join(PLUGIN, 'package.json'), 'utf8')).contributes.protocols
  .flatMap((protocol) => Object.keys(protocol.operations ?? {}).map((operation) => [operation, protocol.name])).reverse());
/** 操作 `operation` 所在的协议名。 */
export const kindOf = (operation) => {
  const kind = OPERATION_KINDS.get(operation);
  if (!kind) throw new Error(`清单里没有操作 ${operation}`);
  return kind;
};

/** 适配层的 toolName（发给 agent 的文字里的工具名），直接调批注文字函数的测试用。 */
export const { toolName } = createCodaHost({ plugin: { state: '' } });

export const workspaceOf = (path, state = 'ready') => ({ path, state, project: { id: 'project-1', name: '示例项目' } });

/**
 * `threads`：会话 → workspace 的回答（对象，或 Error）。`tell(session, text)`：tell 的回答（默认 { told: true }），可以抛错。
 * `sessions`：coda.list('coda/thread@1') 的回答（会话记录 { id, spec, status } 的数组，或 Error），默认按 threads 的键各给一条同项目、未归档的记录。
 * `wakes`：平台自己的 `wake` 那一半（support/wake-platform.mjs）；产品还没用它，只给适配层的测试。
 * `platform`：当场叫会话的那一半（support/platform.mjs），不给就是后端叫不了；`answerMs` 同 createCodaHost。
 * `turn(会话, 轮)`：coda.watch('threads') 那一头的变化，没在跑是 null，从名单里没了不给第二个参数；`watchError`：让 watch 失败。
 */
export function mockCoda({ state, threads = {}, tell = () => ({ told: true }), sessions = null, watchError = null, platform = null, wakes = null, answerMs }) {
  const waits = new Map(); // 编号 → 人这边还在等的那一次
  const services = new Map();
  const views = new Map();
  const queries = [];
  const operations = new Map(); // `${kind} ${operation}` → 处理函数
  const records = new Map(); // kind → 登记的记录
  const streams = new Map(); // `${kind} ${name}` → 流的处理函数
  const told = []; // { session, text }
  const spawned = []; // { command, args, options }
  const running = new Map(); // 会话 → 正在跑的轮
  const watchers = new Set();
  const row = (id, turn) => ({ id, object: { id, turn, needsAction: false, title: `会话 ${id}` } });
  const turn = (session, value) => {
    const type = value === undefined ? 'DELETED' : running.has(session) ? 'MODIFIED' : 'ADDED';
    const was = running.get(session) ?? null;
    if (value === undefined) running.delete(session);
    else running.set(session, value);
    for (const fn of watchers) fn({ type, ...row(session, value === undefined ? was : value) });
  };
  const coda = {
    async watch(collection, fn) {
      if (collection !== 'threads') throw new Error(`不认识的监听：${collection}`);
      if (watchError) throw watchError;
      watchers.add(fn);
      for (const [id, value] of running) fn({ type: 'ADDED', ...row(id, value) });
      return { dispose: () => watchers.delete(fn) };
    },
    handle(kind, operation, handler) {
      operations.set(`${kind} ${operation}`, handler);
      return { dispose: () => operations.delete(`${kind} ${operation}`) };
    },
    async stream(kind, name, handler) {
      streams.set(`${kind} ${name}`, handler);
      return { dispose: () => streams.delete(`${kind} ${name}`) };
    },
    // 平台的把手：起不来就抛；退出（不论怎样）由 exited 给出退出码和信号。环境变量是在平台给的之上再加。
    async spawn(command, args = [], options = {}) {
      spawned.push({ command, args, options });
      const child = spawn(command, args, { cwd: options.cwd ?? PLUGIN, env: { ...process.env, ...options.env }, stdio: 'pipe' });
      const exited = new Promise((resolve) => child.once('close', (code, signal) => resolve({ code, signal })));
      await new Promise((resolve, reject) => child.once('spawn', resolve).once('error', reject));
      child.stdin.on('error', () => {}); // 进程先走了的话写不进，不当测试的错
      return { pid: child.pid, stdin: child.stdin, stdout: child.stdout, stderr: child.stderr, exited, kill: (signal = 'SIGTERM') => void child.kill(signal) };
    },
    async replace(kind, entries) {
      records.set(kind, structuredClone(entries));
    },
    error: (code, message, more = {}) => Object.assign(new Error(message), { code, ...more }),
    async tell(session, text) {
      told.push({ session, text });
      return tell(session, text);
    },
    plugin: { id: 'coda-artifacts', path: PLUGIN, state },
    views: { register: (id, provider) => views.set(id, provider) },
    serve: async (id, handler) => {
      services.set(id, handler);
      return { dispose: async () => services.delete(id) };
    },
    async list(kind, options) {
      if (kind !== 'coda/thread@1' || options?.scope !== 'local') throw new Error(`不认识的列出：${kind} ${JSON.stringify(options)}`);
      const answer = sessions ?? Object.keys(threads).map((id) => ({ id, spec: { project: 'project-1', parent: null }, status: { title: `会话 ${id}`, archived: false } }));
      if (answer instanceof Error) throw answer;
      return structuredClone(answer);
    },
    ...(platform || wakes ? {
      call: (resource, operation, input, options) => {
        if (resource?.kind !== 'coda/thread@1') return platform.call(resource, operation, input, options);
        if (!told.some((one) => one.call === options.id)) told.push({ session: resource.id, text: input?.text, call: options.id });
        return wakes.call(resource, operation, input, options, () => waits.get(options.id)?.abort());
      },
    } : {}),
    async query(resource, name, input) {
      if (platform && resource?.kind === 'coda/thread@1' && name === 'workflows') return platform.query(resource.id);
      if (resource?.kind !== 'coda/thread@1' || name !== 'workspace') throw new Error(`不认识的查询：${resource?.kind} ${name}`);
      queries.push({ resource, name, input });
      const answer = threads[resource.id];
      if (answer instanceof Error) throw answer;
      if (answer === undefined) throw Object.assign(new Error(`没有会话 ${resource.id}`), { code: 'not_found' });
      return structuredClone(answer);
    },
  };
  /** 当会话 `session` 调一个操作（ctx.caller.parent 是这个会话；session 为 null 时没有 parent）。`turnId`：发起调用的那一轮。 */
  const invoke = (kind, operation, input, session, turnId) => {
    const handler = operations.get(`${kind} ${operation}`);
    if (!handler) throw new Error(`没登记的操作：${kind} ${operation}`);
    return handler(input, { caller: { local: true, ...(session ? { parent: { kind: 'coda/thread@1', id: session, ...(turnId ? { turnId } : {}) } } : {}) } });
  };
  /** 当会话 `session` 读一条流（ctx.caller 有 plugin 和 parent，参数是查询串的字符串，同时给成 ctx.input）。回答处理函数的 Response。 */
  const openStream = (kind, name, input, session) => {
    const handler = streams.get(`${kind} ${name}`);
    if (!handler) throw new Error(`没登记的流：${kind} ${name}`);
    const caller = { plugin: 'coda-artifacts', ...(session ? { parent: { kind: 'coda/thread@1', id: session } } : {}) };
    return handler(new Request(`http://stream/?${new URLSearchParams(input)}`), { input, caller, signal: new AbortController().signal });
  };
  // 平台说了不会再答的（wake-platform.mjs 的 mute、muted），人这边当场到点，不真等。
  const host = createCodaHost(coda, answerMs === undefined ? undefined : { answerMs });
  const { wake } = host;
  host.wake = (session, text, { id, signal }) => {
    const own = new AbortController();
    waits.set(id, own);
    return wake(session, text, { id, signal: signal ? AbortSignal.any([signal, own.signal]) : own.signal });
  };
  return { coda, host, services, views, queries, threads, operations, records, streams, told, spawned, invoke, openStream, turn };
}

/** 当视图去问一个服务处理函数。 */
export function request(handler, method, path, body, { signal = new AbortController().signal } = {}) {
  const init = { method, ...(body === undefined ? {} : { body: JSON.stringify(body), headers: { 'content-type': 'application/json' } }) };
  return handler(new Request(`http://service${path}`, init), { caller: { local: true }, signal });
}

/** 读一条按行 JSON 的事件流：events 是收到的事件（不含 ping，pings 另计），types 是按顺序的全部事件类型（含 ping），raw 是按顺序的全部事件对象（含 ping），close 断开。 */
export function readEvents(response, controller) {
  const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
  const stream = { events: [], pings: 0, types: [], raw: [], ended: false };
  (async () => {
    let rest = '';
    try {
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        rest += value;
        const lines = rest.split('\n');
        rest = lines.pop();
        for (const line of lines) {
          const event = JSON.parse(line);
          stream.types.push(event.type);
          stream.raw.push(event);
          if (event.type === 'ping') stream.pings += 1;
          else stream.events.push(event);
        }
      }
    } catch {
      // 断开
    }
    stream.ended = true;
  })();
  stream.close = () => controller.abort();
  return stream;
}

// 临时目录在整个测试文件跑完后才删：各个测试自己的 t.after（关缓冲层）一定先跑完，不会和还在写回的缓冲层抢着删目录。
const dirs = [];
/** 删掉到现在为止建过的。命令行上批量跑不走上面那个收尾（`process.exit`），每轮结束自己调。 */
export const removeTempDirs = () => Promise.all(dirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true, maxRetries: 5 })));
after(removeTempDirs);

export async function tempDir(prefix = 'coda-artifacts-') {
  const dir = await realpath(await mkdtemp(join(tmpdir(), prefix)));
  dirs.push(dir);
  return dir;
}

/** 一个工作目录（里面放一份示例白板 board.board.json）和一个状态目录。 */
export async function setup() {
  const workspace = await tempDir('coda-artifacts-ws-');
  const state = await tempDir('coda-artifacts-state-');
  const file = join(workspace, 'board.board.json');
  await copyFile(SAMPLE, file);
  return { workspace, state, file, mock: mockCoda({ state, threads: { s1: workspaceOf(workspace) } }) };
}

export const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** 按时间等条件成立（条件可以是 async）。时限只管「真的等不来」：一成立就走；机器忙时平常零点几秒的事要好几秒，给得宽。 */
export async function waitFor(predicate, what = '条件', timeout = 20_000) {
  const deadline = Date.now() + timeout;
  while (!(await predicate())) {
    if (Date.now() > deadline) throw new Error(`等待超时：${what}`);
    await sleep(10);
  }
}

/** 文件 `id` 的 ops.jsonl，去掉载入版本的行（第一次打开时文件的样子，load 为真）和写回标记（type 为 written）。 */
export const readOps = async (state, id) => (await readLines(join(state, 'files', id, 'ops.jsonl'))).filter((line) => !line.load && line.type !== 'written' && line.type !== 'writing');

export const readJson = async (path) => JSON.parse(await readFile(path, 'utf8'));
// 跳过读不成 JSON 的行（残行、缓冲层为隔开残行写的「#」），和读 ops.jsonl 的一方一样。
export const readLines = async (path) => (await readFile(path, 'utf8').catch(() => '')).split('\n').flatMap((line) => {
  try {
    return [JSON.parse(line)];
  } catch {
    return [];
  }
});
