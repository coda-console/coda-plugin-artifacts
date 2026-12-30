// 视图入口和外壳用的服务（host.serve 的 boards 服务，视图里是 coda-view://service/boards/…），见 docs/module-api.md 第 9 节：
//   POST /files、/thumbs、/new、/adopt                     「全部文件」这一页的四条：分段列、搜索、缩略图、新建、另存（home.mjs）
//   POST /lost      { session } → { files, total }；POST /back { session, id, rename? } → { path } 或 { taken } 或 { expired }  没提交就归档的，放回来（lost.mjs）
//   POST /recent    { session, id?, opened? } → { files: [{ id, path, title }], opened: [{ id, path, title }], unsure: [id] }  这个工作目录里在这里打开过、改过的几个文件，最后动过的在前；不含 id 那个、名单里的几份（opened，编号）和已经不在的；标题和 /files 里的一样，名单里的也一并说，一时说不清开不开得到的在 unsure 里
//   POST /link      { session, path, from? } → { path, absolute, format }  页面上点了指向文件的链接：在不在、在不在能打开的目录里、有没有打得开它的格式（files.mjs 的 linkedFile）
//   POST /where     { session, path?, id? } → { id, path, absolute }   请宿主开一份文件之前先问在哪、打不打得开，只查不登记（files.mjs 的 whereIs）；只给 id 的照它登记的名字找
//   POST /sample    { session } → { path }                在工作目录下写一份示例白板 sample.board.json（已有就不覆盖）
//   POST /enter     { session, by, page?, on, opening?, asked?, alone?, apart? } → { page, again, files: [{ id, name, at, spot? }], current }   一页问自己是哪个画面，怎么认见 screens.mjs；name 是对外的名字，会话现在照它打开的不是这一份为 null
//   POST /viewed    { session, on, since?, ids? } → { at, ids, files: [{ id, path, title }] }   「上次看过的」：这种设备上看过的几份，近的在前；带着头一回的 at（since）和上回的 ids 再来问，之后又看过的不再列；ids 是还有可能列出来的
//   POST /keep      { session, by, page?, n, on, opening?, asked?, alone?, apart?, files: [{ id, at, spot? }], current } → { page } 或 { taken: true }   这个画面开着哪几份、眼前是哪一份，整份报（alone 的只报自己这一份，别的留着）；taken：画面归了别的页，不带 page 再报一次就另领一个
//   下面三条给旧版插件的页面，只管最后那一份；它们合起来当一个画面。
//   POST /last      { session } → { path }                这个会话上次打开的文件（哪种格式都行；对外的名字，files.mjs 的 nameOf），没有为 null；会话现在照这个名字打开的不是记下的那一份、记录里没有根（0.1.2 之前的）也是 null
//   POST /remember  { session, id } → {}                  记下这个会话上次打开的文件（只记一个）：id 是 /open 回答的文件编号，目录和路径取这个编号登记的，不再查会话现在的工作目录；没给或没登记过报错
//   POST /forget    { session } → {}                      清掉这个会话的「上次打开」
//   这几条按同一个会话分别排队，一个接一个按到达的先后执行（不同会话互不等）。
//   POST /sessions  { session, id } → { sessions, listed, reason? }   工作目录和文件 id 的根一样的会话（批注发给谁）；上传目录里的只给自己
// 打开、读写仍走 files 服务的 /open，由它按缓冲层的规则校验和登记。
import { copyFile, constants, mkdir, readdir, realpath, rm, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { BufferError } from './errors.mjs';
import { fileAt, fileDir, isGone, linkedFile, locateFile, nameOf, reaches, readMeta, rootsOf, whereIs, workspaceOf, writeAtomic } from './files.mjs';
import { formatOf } from './formats/index.mjs';
import { createHome } from './home.mjs';
import { lastPath, readLast, readViews } from './last.mjs';
import { enter, keep, KEEP_MS, lastSeen, LISTED, namesFor, old, whoOf } from './screens.mjs';
import { failure, json, readBody } from './service.mjs';

const SAMPLE_NAME = 'sample.board.json';
const MAX_SESSIONS = 50;
const RECENT = 6; // 白板的「文件」那一层摆六个，左上只取前三个
const VIEWED = 6; // 「上次看过的」最多列几份

/**
 * 这个工作目录里在这里打开过、改过的文件，最后动过的在前，最多 `limit` 个。依据是登记（files/<编号>/meta.json）和它的写入时间：
 * 每次打开、每次写回都重写它。不含 `except`（现在开着的几个）、已经不在的、名字现在指着另一份的、格式认不得的、界面里还打不开的（没有 home）。回答 [{ id, path, mtime, size }]。
 */
export async function recentFiles(state, checkout, { except = [], limit = RECENT } = {}) {
  const ids = await readdir(join(state, 'files')).catch(() => []);
  const seen = await Promise.all(ids.filter((id) => !except.includes(id)).map(async (id) => {
    try {
      const meta = await readMeta(state, id);
      if (meta.checkout !== checkout || meta.place === 'uploads') return null; // 别的会话拿这个目录当上传目录时登记的，这里另有一份
      return { meta, at: (await stat(join(fileDir(state, id), 'meta.json'))).mtimeMs };
    } catch {
      return null; // 不是登记目录、或记录读不出来
    }
  }));
  const files = [];
  for (const { meta } of seen.filter(Boolean).sort((a, b) => b.at - a.at)) {
    try {
      if (!formatOf(meta.path).home && !formatOf(meta.path).pickable) continue; // 界面里还打不开的
      if (await fileAt(checkout, meta.path) !== meta.path) continue; // 名字现在指着另一份
      const { mtimeMs: mtime, size } = await stat(join(checkout, meta.path));
      files.push({ id: meta.id, path: meta.path, mtime, size });
    } catch {
      continue;
    }
    if (files.length === limit) break;
  }
  return files;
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
  // 上传目录谁都够得着：只发给打开它的这个会话，不把别人列出来。
  if (meta.place === 'uploads') return { sessions: [current], listed: true };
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

// 「上次打开」的先后：视图的钟比模块快出这么多毫秒以内，照它写的算。
const AHEAD = 5000;

/** `sample`：示例白板文件（插件的 fixtures/sample.board.json）；`state`：插件状态目录（上次打开的文件存在 last/ 下）；`lost`：找回（lost.mjs），不给就没有可找回的；`focus`：焦点（focus.mjs），开过哪几份变了告诉它，哪几份这会儿开着问它。 */
export function boardsHandler(host, sample, state, { now = Date.now, lost = null, focus = null } = {}) {
  // 同一个会话的 enter、keep、last、remember、forget 排队；顺序标记处理桥把旧请求送晚了的情形。
  const tails = new Map();
  const inOrder = (session, run) => {
    const result = (tails.get(session) ?? Promise.resolve()).then(run);
    const tail = result.catch(() => {});
    tails.set(session, tail);
    tail.then(() => tails.get(session) === tail && tails.delete(session));
    return result;
  };
  const checkedOrder = (order) => {
    if (order === undefined) return null;
    if (!Number.isFinite(order?.at) || order.at < 0 || typeof order.page !== 'string' || !/^[a-z0-9]{1,32}$/.test(order.page)) {
      throw new BufferError('invalid', '上次打开的顺序不合法');
    }
    return order;
  };
  // 同一页的动作按它自己的钟排（严格递增）。两页可能在两台设备上：钟差几秒以内照各自写的比（同一台上换了页，晚到的旧请求才认得出）；
  // 快得更多的，比模块收到时刻晚出 AHEAD 的部分不算（heard），不会把别人后来的动作一直挡住。
  const heardAt = (order) => Math.min(order.at, now() + AHEAD);
  const behind = (order, saved) => {
    if (!order || !saved?.order) return false;
    if (order.page === saved.order.page) return order.at <= saved.order.at;
    const [mine, theirs] = [heardAt(order), saved.order.heard ?? saved.order.at];
    return mine < theirs || (mine === theirs && order.page < saved.order.page);
  };
  const stamped = (order) => ({ at: order.at, page: order.page, heard: heardAt(order) });
  const saveLast = async (session, value) => {
    await mkdir(join(state, 'last'), { recursive: true });
    await writeAtomic(lastPath(state, session), JSON.stringify({ session, ...value }) + '\n');
  };
  /** 眼前那一份另写在最外面，照旧版的样子：退回旧版还读得懂。 */
  const saveScreens = (session, { views, view }) => {
    const front = view.files.find((one) => one.id === view.current);
    const at = now();
    return saveLast(session, {
      ...(front ? { path: front.path, checkout: front.checkout, ...(front.place ? { place: front.place } : {}), at: new Date(at).toISOString() } : { path: null }),
      order: { at, page: view.by, heard: at }, views,
    });
  };
  const home = createHome({ state });
  /** 确实开不到，不是这一次没读成。 */
  const isOut = (error) => isGone(error) || ['not_found', 'outside_workspace', 'elsewhere', 'not_board'].includes(error.code);
  /**
   * 编号 `id` 那一份，会话现在照它的名字打不打得开，和 /where 同一条路判（files.mjs 的 locateFile），列出来的点下去就开得到。
   * { id, path, title } 开得到；null 确认开不到（没登记过、名字现在指的是另一份、是认不得的格式、文件不在了、出了那几个根）；
   * undefined 说不清（登记信息、文件一时读不出），下回再问。`known`：它登记的名字和目录，画面记录里的也行；不给就去读。
   */
  const named = async (session, roots, id, known) => {
    try {
      const found = await locateFile(host, state, { session, path: nameOf(known ?? await readMeta(state, id)), expected: id, known: roots });
      const { mtimeMs: mtime, size } = await stat(join(found.checkout, found.path));
      const [{ title }] = await home.named(found.checkout, [{ path: found.path, mtime, size }]);
      return { id, path: nameOf(found), title };
    } catch (error) {
      return isOut(error) ? null : undefined;
    }
  };
  const routes = {
    '/enter': ({ session, ...ask }) => {
      const who = whoOf(ask);
      return inOrder(session, async () => {
        const roots = await rootsOf(host, session);
        const { saved, views } = await readViews(state, session);
        const found = enter(views, who, now());
        const { path = null, checkout, place, at, order } = saved ?? {};
        await saveLast(session, { path, checkout, place, at, order, views: found.views });
        focus?.viewed(session, found.views);
        const { page, current } = found.view;
        return { page, again: found.again, current, files: namesFor(found, who).map((one) => ({ id: one.id, name: reaches(roots, one) ? nameOf(one) : null, at: one.at, ...(one.spot ? { spot: one.spot } : {}) })) };
      });
    },
    '/keep': ({ session, ...ask }) => {
      const who = whoOf(ask);
      return inOrder(session, async () => {
        const { views } = await readViews(state, session);
        // 没登记过、登记坏了的跳过；一时读不出的让这一报不成：当成没有就悄悄漏了刚打开的那一份，页面还以为记下了。
        const kept = await keep(views, who, ask, now(), (id) => readMeta(state, id).catch((error) => {
          if (error.code !== 'not_found') throw error;
          return null;
        }));
        if (kept.taken) return { taken: true };
        if (kept.view) {
          await saveScreens(session, kept);
          focus?.viewed(session, kept.views);
        }
        return { page: kept.view?.page ?? views.find((one) => one.by === who.by).page };
      });
    },
    // 「全部文件」这一页的四条，见 home.mjs。
    '/files': (body, checkout) => home.files(checkout, body),
    '/thumbs': (body, checkout) => home.thumbs(checkout, body),
    '/new': (body, checkout) => home.create(checkout, body),
    '/adopt': (body, checkout) => home.adopt(checkout, body),
    '/lost': ({ session }) => lost?.list(session) ?? { files: [], total: 0 },
    '/back'({ session, id, rename }) {
      if (!lost) throw new BufferError('not_found', '没有这个地址');
      return lost.putBack({ session, id, rename: rename === true });
    },
    async '/recent'({ id, opened, session }, checkout) {
      const ids = (Array.isArray(opened) ? opened : []).filter((one) => typeof one === 'string').slice(0, LISTED);
      const roots = await rootsOf(host, session);
      // opened 里说了的，页面就当会话现在照这个名字打得开它，搜索、「最近」里不再列这个名字。说不清的另在 unsure 里：
      // 同一份多列一遍没关系，不能把当前目录里真打得开的同名那份藏掉。它自己照样列在开着的几份里。
      const listed = await Promise.all(ids.map((one) => named(session, roots, one)));
      const recent = await recentFiles(state, checkout, { except: [id, ...ids] });
      return { files: (await home.named(checkout, recent)).map((one, n) => ({ id: recent[n].id, ...one })), opened: listed.filter(Boolean), unsure: ids.filter((_, n) => listed[n] === undefined) };
    },
    // 「上次看过的」：第一次来问（没带 since）回答最近看过的几份，连同模块这会儿的时刻 at；以后带着那一刻和那几份来问，之后又看过的不再列。
    // ids 是还有可能列出来的：这会儿说不清的、有页开着的也在里头，下回再问；files 是这会儿能列的。
    async '/viewed'({ session, on, since, ids }) {
      const [{ views }, roots] = await Promise.all([inOrder(session, () => readViews(state, session)), rootsOf(host, session)]);
      const at = now();
      const again = Number.isFinite(since) && Array.isArray(ids);
      const seen = lastSeen(views, on).filter((one) => (again ? ids.includes(one.id) && one.at <= since : at - one.at < KEEP_MS));
      const left = (await Promise.all(seen.slice(0, 2 * VIEWED).map(async (one) => ({ id: one.id, now: await named(session, roots, one.id, one) })))).filter((one) => one.now !== null).slice(0, VIEWED);
      // 头一次问，多半是退出 App 又进来：原来那几页刚断开，不能当还开着，不然这一段过十几秒才冒出来，把底下的列表顶下去。
      const open = focus?.openOn(session, on, { linked: !again }) ?? new Set();
      return { at, ids: left.map((one) => one.id), files: left.flatMap((one) => (one.now && !open.has(one.id) ? [one.now] : [])) };
    },
    async '/sample'(_, checkout) {
      try {
        await copyFile(sample, join(checkout, SAMPLE_NAME), constants.COPYFILE_EXCL);
      } catch (error) {
        if (error.code !== 'EEXIST') throw error; // 已经有了（刚被别处建出来）：不覆盖，照样打开它
      }
      return { path: SAMPLE_NAME };
    },
    // 记录里的是记下时的那一份（根、路径、当哪种目录用）：会话现在照它的名字打开的不是这一份（换了目录、上传目录没了）就当没有；没有 checkout 的（0.1.2 之前的）也当没有。
    '/last': ({ session }) => inOrder(session, async () => {
      const saved = await readLast(state, session);
      if (saved?.session !== session || typeof saved.path !== 'string' || typeof saved.checkout !== 'string') return { path: null };
      return { path: reaches(await rootsOf(host, session), saved) ? nameOf(saved) : null };
    }),
    // 目录和路径取 id 登记的（打开成功的那个文件），和 /remember 到达时会话的工作目录无关；到达就入队（登记信息在队里读），按先后落盘。
    '/remember': async ({ session, id, order: given }) => {
      if (typeof id !== 'string' || !id) throw new BufferError('invalid', '要给出文件编号');
      const order = checkedOrder(given);
      return inOrder(session, async () => {
        const { saved, views } = await readViews(state, session);
        if (behind(order, saved)) return {};
        const { checkout, path, place } = await readMeta(state, id);
        await saveLast(session, { path, checkout, ...(place ? { place } : {}), at: new Date(now()).toISOString(), ...(order ? { order: stamped(order) } : {}), views: old(views, { id, path, checkout, place }, now()) });
        return {};
      });
    },
    '/forget': ({ session, order: given }) => {
      const order = checkedOrder(given);
      return inOrder(session, async () => {
        const { saved, views } = await readViews(state, session);
        if (behind(order, saved)) return {};
        const left = old(views, null, now());
        if (order || left.length > 0) await saveLast(session, { path: null, ...(order ? { order: stamped(order) } : {}), views: left });
        else await rm(lastPath(state, session), { force: true });
        return {};
      });
    },
    '/where': (body) => whereIs(host, state, body),
    '/link': (body) => linkedFile(host, state, body),
    async '/sessions'({ session, id }) {
      return sessionsOf(host, { session, meta: await readMeta(state, id) });
    },
  };
  // 这些要先查会话的工作目录。
  const inWorkspace = new Set(['/files', '/thumbs', '/new', '/adopt', '/recent', '/sample']);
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
