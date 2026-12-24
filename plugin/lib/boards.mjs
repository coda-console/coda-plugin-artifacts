// 视图入口和外壳用的服务（host.serve 的 boards 服务，视图里是 coda-view://service/boards/…），见 docs/module-api.md 第 9 节：
//   POST /recent    { session, id? } → { files: [{ path }] }  这个工作目录里在这里打开过、改过的几个文件，最后动过的在前；不含 id 那个和已经不在的
//   POST /files     { session, query? } → { files: [{ path, modifiedAt }], truncated?, skipped? }   会话工作目录里能打开的文件（各种格式），最近改过的在前；query 按名字和路径搜（find-files.mjs）
//   POST /create    { session, title } → { path }          工作目录根下独占新建空白白板
//   POST /sample    { session } → { path }                在工作目录下写一份示例白板 sample.board.json（已有就不覆盖）
//   POST /last      { session } → { path }                这个会话上次打开的文件（哪种格式都行；相对工作目录），没有为 null；会话现在的工作目录和记下时不一样、记录里没有工作目录（0.1.2 之前的）也是 null
//   POST /remember  { session, id } → {}                  记下这个会话上次打开的文件（只记一个）：id 是 /open 回答的文件编号，目录和路径取这个编号登记的，不再查会话现在的工作目录；没给或没登记过报错
//   POST /forget    { session } → {}                      清掉这个会话的「上次打开」
//   这三个按同一个会话分别排队，一个接一个按到达的先后执行（不同会话互不等）。
//   POST /sessions  { session, id } → { sessions, listed, reason? }   检出目录和文件 id 一样的会话（批注发给谁）
// 打开、读写仍走 files 服务的 /open，由它按缓冲层的规则校验和登记。
import { copyFile, constants, mkdir, readdir, readFile, realpath, rm, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { boardText } from './board-format.mjs';
import { BufferError } from './errors.mjs';
import { BOARD_EXTENSION, confine, fileDir, readMeta, sha256, workspaceOf, writeAtomic } from './files.mjs';
import { findFiles } from './find-files.mjs';
import { formatOf } from './formats/index.mjs';
import { failure, json, readBody } from './service.mjs';

const SAMPLE_NAME = 'sample.board.json';
const MAX_SESSIONS = 50;
const RECENT = 3;

/**
 * 这个工作目录里在这里打开过、改过的文件，最后动过的在前，最多 `limit` 个。依据是登记（files/<编号>/meta.json）和它的写入时间：
 * 每次打开、每次写回都重写它。不含 `except`（现在开着的那个）、已经不在的、格式认不得的。
 */
export async function recentFiles(state, checkout, { except, limit = RECENT } = {}) {
  const ids = await readdir(join(state, 'files')).catch(() => []);
  const seen = await Promise.all(ids.filter((id) => id !== except).map(async (id) => {
    try {
      const meta = await readMeta(state, id);
      if (meta.checkout !== checkout) return null;
      return { meta, at: (await stat(join(fileDir(state, id), 'meta.json'))).mtimeMs };
    } catch {
      return null; // 不是登记目录、或记录读不出来
    }
  }));
  const files = [];
  for (const { meta } of seen.filter(Boolean).sort((a, b) => b.at - a.at)) {
    try {
      formatOf(meta.path);
      await confine(meta);
      if (!(await stat(join(checkout, meta.path))).isFile()) continue;
    } catch {
      continue;
    }
    files.push({ path: meta.path });
    if (files.length === limit) break;
  }
  return { files };
}

/**
 * 能把这份文件的批注发过去的会话：检出目录（realpath）和文件登记时的一样。文件身份是「检出目录 + 路径」，别的工作树里的会话按自己的目录找文件，读不到这条批注。
 * 本机的会话记录（host.sessions）不带路径，所以逐个查 workspace 再比较；同项目的才查，跳过已归档的，查不到的不列。
 * 视图所在的会话 `session` 总在第一个。列不出（权限、平台不支持）时只给它，listed 为 false，reason 写原因。
 */
export async function sessionsOf(host, { session, meta }) {
  const current = { id: session, title: '当前会话', current: true };
  let listing;
  try {
    listing = await host.sessions();
  } catch (error) {
    return { sessions: [current], listed: false, reason: `列不出会话：${error?.message ?? error}` };
  }
  // 只有列举本身抛错才算列不出；回答不是数组或有 null 元素（read 抛错）是内部错误，照常往外抛。
  const entries = listing.read();
  const titleOf = (entry) => entry?.title || '未命名会话';
  const own = entries.find((entry) => entry.id === session);
  if (own) current.title = titleOf(own);
  // 会话记录的 project.id 和 workspace 回答里的 project.id 是同一个项目编号（运行时里都取自会话的 projectId）。
  const candidates = entries.filter((entry) => entry.id !== session && !entry.archived
    && (!meta.project || entry.project.id === meta.project.id));
  const same = await Promise.all(candidates.map(async (entry) => {
    try {
      const detail = await host.workspace(entry.id);
      return detail !== null && (await realpath(detail.path)) === meta.checkout;
    } catch {
      return false;
    }
  }));
  const others = candidates.filter((_, n) => same[n]).slice(0, MAX_SESSIONS - 1);
  return { sessions: [current, ...others.map((entry) => ({ id: entry.id, title: titleOf(entry), current: false }))], listed: true };
}

/** `sample`：示例白板文件（插件的 fixtures/sample.board.json）；`state`：插件状态目录（上次打开的文件存在 last/ 下）。 */
export function boardsHandler(host, sample, state) {
  // 会话编号来自请求体，散列后作文件名。
  const lastPath = (session) => join(state, 'last', `${sha256(session).slice(0, 24)}.json`);
  // 同一个会话的 last、remember、forget 排队：慢的 remember 不会在后到的 forget 清掉记录之后又把它写回去。
  const tails = new Map();
  const inOrder = (session, run) => {
    const result = (tails.get(session) ?? Promise.resolve()).then(run);
    const tail = result.catch(() => {});
    tails.set(session, tail);
    tail.then(() => tails.get(session) === tail && tails.delete(session));
    return result;
  };
  const routes = {
    async '/recent'({ id }, checkout) {
      return recentFiles(state, checkout, { except: id });
    },
    async '/files'({ query = '' }, checkout) {
      if (typeof query !== 'string') throw new BufferError('invalid', 'query 应为字符串');
      return findFiles(checkout, { query });
    },
    async '/create'({ title }, checkout) {
      const name = typeof title === 'string' ? title.trim().replace(/\.board\.json$/, '').trim() : '';
      if (!name || name.startsWith('.') || /[\\/:\u0000-\u001f]/.test(name) || Buffer.byteLength(name + BOARD_EXTENSION) > 255) {
        throw new BufferError('invalid', '请输入简短的白板名称，不能以点开头或包含路径分隔符、冒号和控制字符');
      }
      const path = name + BOARD_EXTENSION;
      const text = boardText(new Map([['board/meta', { v: 1, title: name, order: [] }]]));
      try {
        await writeFile(join(checkout, path), text, { flag: 'wx' });
      } catch (error) {
        if (error.code === 'EEXIST') throw new BufferError('conflict', '已有同名白板，请换个名称');
        throw new BufferError('unavailable', `无法新建白板（${error.code ?? error.message}）`);
      }
      return { path };
    },
    async '/sample'(_, checkout) {
      try {
        await copyFile(sample, join(checkout, SAMPLE_NAME), constants.COPYFILE_EXCL);
      } catch (error) {
        if (error.code !== 'EEXIST') throw error; // 已经有了（刚被别处建出来）：不覆盖，照样打开它
      }
      return { path: SAMPLE_NAME };
    },
    // 记录里的 checkout 是记下时的工作目录：和会话现在的不一样（会话换了目录）就当没有；没有这个字段的（0.1.2 之前的）也当没有。
    '/last': ({ session }) => inOrder(session, async () => {
      const saved = await readFile(lastPath(session), 'utf8').then(JSON.parse, () => null);
      if (saved?.session !== session || typeof saved.path !== 'string' || typeof saved.checkout !== 'string') return { path: null };
      if (saved.checkout !== (await workspaceOf(host, session)).checkout) return { path: null };
      return { path: saved.path };
    }),
    // 目录和路径取 id 登记的（打开成功的那个文件），和 /remember 到达时会话的工作目录无关；到达就入队（登记信息在队里读），按先后落盘。
    '/remember': async ({ session, id }) => {
      if (typeof id !== 'string' || !id) throw new BufferError('invalid', '要给出文件编号');
      return inOrder(session, async () => {
        const { checkout, path } = await readMeta(state, id);
        await mkdir(join(state, 'last'), { recursive: true });
        await writeAtomic(lastPath(session), JSON.stringify({ session, path, checkout, at: new Date().toISOString() }) + '\n');
        return {};
      });
    },
    '/forget': ({ session }) => inOrder(session, async () => {
      await rm(lastPath(session), { force: true });
      return {};
    }),
    async '/sessions'({ session, id }) {
      return sessionsOf(host, { session, meta: await readMeta(state, id) });
    },
  };
  // 这些要先查会话的工作目录。
  const inWorkspace = new Set(['/recent', '/files', '/create', '/sample']);
  return async (request) => {
    const url = new URL(request.url);
    try {
      if (request.method !== 'POST' || !Object.hasOwn(routes, url.pathname)) throw new BufferError('not_found', '没有这个地址');
      const body = await readBody(request);
      if (typeof body.session !== 'string' || !body.session) throw new BufferError('invalid', '要给出会话');
      const checkout = inWorkspace.has(url.pathname) ? (await workspaceOf(host, body.session)).checkout : null;
      return json(await routes[url.pathname](body, checkout));
    } catch (error) {
      return failure(error);
    }
  };
}
