// 基线测试和状态目录样本的共用环境：把缓冲层、批注、agent 工具、两个服务接到假 coda 上，给出按会话调工具、按路径问服务的小函数。
// 模块经 loadLib 动态载入：测试载入本仓库的 plugin/，样本生成脚本可以指向别的检出（比如生成样本时的那个提交）。
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { PLUGIN, SAMPLE, kindOf, mockCoda, request, workspaceOf } from './mock-coda.mjs';

export const FILE = 'board.board.json';
/** 写回和空闲释放都推到一分钟以后：测试里写回只在显式 flush 或关闭时发生，没有靠时间的步骤。 */
export const OPTIONS = { writeDelayMs: 60_000, idleMs: 60_000, heartbeatMs: 60_000, watchDelayMs: 20 };

/**
 * 目标插件的内核认哪种宿主：认适配对象（host）为真，认宿主对象（coda）为假。
 * 按它的 main.mjs 实际装配了适配层（用了 createCodaHost）来判断，不看 lib/host/ 的文件在不在：
 * 只加了适配层文件、内核还没迁的中间版本，内核仍然读宿主对象。
 */
export function acceptsHost(plugin) {
  try {
    return readFileSync(join(plugin, 'main.mjs'), 'utf8').includes('createCodaHost');
  } catch {
    return false;
  }
}

export async function loadLib(plugin = PLUGIN) {
  const load = (name) => import(pathToFileURL(join(plugin, 'lib', name)).href);
  const [buffer, comments, tools, service, boards] = await Promise.all(['buffer', 'comments', 'tools', 'service', 'boards'].map((name) => load(`${name}.mjs`)));
  const focus = await load('focus.mjs').catch(() => ({})); // 很早的版本没有
  return {
    // 内核已经迁到宿主适配层的版本认适配对象 host；更早的版本（生成状态目录样本时的那个提交，或只加了适配层文件的中间版本）认宿主对象 coda。
    hosted: acceptsHost(plugin),
    createBuffer: buffer.createBuffer,
    createComments: comments.createComments,
    registerTools: tools.registerTools,
    filesHandler: service.filesHandler,
    boardsHandler: boards.boardsHandler,
    focusFor: focus.focusFor,
  };
}

/** 一次服务回答：状态码、全部响应头（按名字排序，多一个少一个都算变了）和 JSON 体。 */
export const answer = async (response) => ({
  status: response.status,
  headers: Object.fromEntries(response.headers),
  body: await response.json(),
});

/**
 * 起一套环境。`threads`：会话 → workspace 的回答（默认 s1 一个）；`tell`：假 coda 的 tell。
 * 回答 { mock, buffer, comments, handler, boards, id, call(操作, 入参, 会话), svc(方法, 路径, 体) → 回答, boardsSvc(路径, 体) → 回答 }。
 * `options`：盖过 OPTIONS 里的几项。`lib`：loadLib 的结果；`open` 为假时不打开文件（id 为 null）。
 * `platform`、`sessions`、`answerMs` 同 mockCoda；`pause`：再叫之前的等待，`limit()`：一次交出到点的信号，`renamed`：改名提示（都是 createComments 的）。
 * `focus(buffer)`：换一份焦点（假时钟用）；`watchError` 同 mockCoda。call 的第四个参数是发起调用的那一轮。
 */
export async function startEnv({ lib, workspace, state, threads, tell, open = true, options = {}, focus, watchError, platform, sessions, answerMs, pause, limit, renamed }) {
  const mock = mockCoda({ state, threads: threads ?? { s1: workspaceOf(workspace) }, ...(tell ? { tell } : {}), watchError, platform, sessions, answerMs });
  const target = lib.hosted ? mock.host : mock.coda;
  const named = lib.hosted ? { host: target } : { coda: target };
  const buffer = lib.createBuffer({ ...named, state, ...OPTIONS, ...options });
  const comments = lib.createComments({ ...named, state, buffer, ...(pause ? { pause } : {}), ...(limit ? { limit } : {}), ...(renamed ? { renamed } : {}) });
  const store = focus?.(buffer);
  await lib.registerTools(target, { buffer, comments, ...(store ? { focus: store } : {}) });
  const handler = lib.filesHandler(buffer, comments, state, store ? { focus: store } : undefined);
  const boards = lib.boardsHandler(target, SAMPLE, state, { focus: store ?? lib.focusFor?.(buffer, state) });
  const id = open ? (await buffer.open({ session: 's1', path: FILE })).id : null;
  return {
    mock, buffer, comments, handler, boards, id, state, workspace,
    call: (operation, input, session = 's1', turn) => mock.invoke(kindOf(operation), operation, input, session, turn),
    svc: async (method, path, body) => answer(await request(handler, method, path, body)),
    boardsSvc: async (path, body) => answer(await request(boards, 'POST', path, body)),
  };
}
