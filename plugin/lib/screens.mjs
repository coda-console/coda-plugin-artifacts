// 一个会话在这里开着几个画面，每个画面开着哪几份、眼前是哪一份（「上次打开」）。只管怎么认、怎么记；读写和路由在 boards.mjs（/enter、/keep，旧页面的 /last、/remember、/forget）。
//
// 一个画面：{ page, by, n, on, opening, asked, alone?, files: [{ id, path, checkout, place?, at, spot? }], current, at }
// - page：画面编号。页面被宿主丢掉、重来以后还是它。by：现在哪一页拿着它（每一页载入时随机取的），n：那一页报到第几次。
// - on：在哪种设备上（宿主说的 mac、ios）。opening、asked：那一页听的是哪一次打开：宿主给的编号，和它带的文件。两样都是这一页说的，没有为 null。
// - files：照打开的先后；at 是最后一次到眼前。spot：停在哪、怎么看（编辑器说的，这里不认识）。current：眼前那一份的编号，在首页为 null。
//
// 一页重来时怎么认出自己（宿主不给标签编号）：一种设备上的那个标签就是一个画面。依次找：
//   1. 这一页自己刚领过的（回答没听到，又来问）；
//   2. 它那一格里记着的编号，而且打开的编号和文件都没变；
//   3. 打开的编号和文件都一样的；
//   4. 这种设备上最近用过的那个。
// 找到的当场归它，不查原来那一页还在不在：停在首页的页面不连模块，查不准。原来那一页要是还在，下次来报时听到 taken，带着自己的名单另领一个。
// 早就不在了的那一页，路上晚到的一报也只是听到 taken（没有人听），所以不会凭空多出一个画面。
// 找到以后，是重来（again）就听记着的，是人刚点的就听这一次带的文件：
//   带着文件来的，要打开的编号和文件都和记着的一样，它那一格里记着的又正是这个画面。编号每次启动 App 从头数，两次启动里点同一份常常正好一样；
//   那一格 App 一重启就空，带着编号来的一定是这一次启动里被收掉的那一页。没有编号、分不清的，当人刚点的：人点了哪一份就开哪一份。
//   没带文件的（从「打开…」进来）编号总是 0：分不出是人关掉再开，还是被系统收掉，都当重来，回到原来那一份。
// 都没有：头一次在这种设备上开，抄一份各个画面合起来的名单当自己的，之后各管各的。
//
// 上面是一页里换着看几份、又没说自己是哪种页的（旧页面，没有隔离框的旧客户端）。另外两种只认第 1 步，和那一格里记着的编号，不找别的，也不抄名单：
// - alone：一份文件一个标签，这一页只管它带来的那一份。眼前永远是那一份，不带文件的停在首页；报的时候只报自己这一份，画面里别的几份留着。
//   那一格会空（App 重启、关了再开），所以停在哪靠合起来的名单（先同一种设备的）：回答里带上，页面只取自己那份，不算它的名单。
// - apart：访客。访客不能看到主人开过哪几份。
//
// 旧版插件的页面当一个画面（编号 old，不知道在哪种设备上），一份文件里没有 views 的也是它：旧版写的。
import { randomBytes } from 'node:crypto';
import { BufferError } from './errors.mjs';
import { fileIdOf } from './files.mjs';

/** 一份文件一个标签，画面就多：最多记这么多个。 */
const VIEWS = 40;
/** 一个画面的名单最多几份。 */
export const LISTED = 12;
/** 这么久没动静的画面清掉。 */
export const KEEP_MS = 30 * 24 * 3600_000;
const OLD = 'old';
const SPOT = 4096; // 停在哪，JSON 最多这么长；更长的不记
const AHEAD = 5000;
const HOLDER = /^[a-z0-9]{1,32}$/;

const isObject = (value) => typeof value === 'object' && value !== null && !Array.isArray(value);
const isOpening = (value) => Number.isSafeInteger(value) && value >= 0;
const placed = ({ id, path, checkout, place }) => ({ id, path, checkout, ...(place ? { place } : {}) });
const fileOk = (one) => isObject(one) && [one.id, one.path, one.checkout].every((value) => typeof value === 'string') && Number.isFinite(one.at);
const viewOk = (one) => isObject(one) && typeof one.page === 'string' && Array.isArray(one.files) && one.files.every(fileOk) && Number.isFinite(one.at);

/** 存着的那一份里有哪几个画面。旧版写的只有一份文件。 */
export function viewsOf(saved) {
  if (Array.isArray(saved?.views)) return saved.views.filter(viewOk);
  if (typeof saved?.path !== 'string' || typeof saved.checkout !== 'string') return [];
  const at = Date.parse(saved.at) || 0;
  const id = fileIdOf(saved.checkout, saved.path, saved.place);
  return [{ page: OLD, by: null, n: 0, on: null, opening: null, asked: null, files: [{ ...placed({ ...saved, id }), at }], current: id, at }];
}

/** 几个画面合起来的名单：同一份只列一次，近的在前。 */
export function together(views) {
  const last = new Map();
  for (const one of views.flatMap((view) => view.files)) if (!last.has(one.id) || last.get(one.id).at < one.at) last.set(one.id, one);
  return [...last.values()].sort((a, b) => b.at - a.at);
}

/** 这个会话开过哪几份（KEEP_MS 以内，近的在前），和它用没用过单份页：助手指着其中一份、又不在眼前时，眼前的页亮点（focus.mjs）。 */
export const rosterOf = (views, now) => ({ alone: views.some((view) => view.alone === true), files: together(views).filter((one) => now - one.at < KEEP_MS) });

/**
 * 在设备 `on` 上看过的几份，和各自最后什么时候看的，近的在前。`at` 尽量用模块自己的钟（画面最后来报的时刻）：
 * 名单里的那个是页面的钟，手机慢几秒，刚开的会算成早先开的。
 */
export function lastSeen(views, on) {
  const seen = views.filter((view) => view.on === on).map((view) => ({ files: view.files.map((one) => ({ ...one, at: one.id === view.current ? view.at : one.at })) }));
  return together(seen);
}

/** 多了的先去掉最久没到眼前的，眼前那一份总留着。 */
const fewer = (files, current) => {
  const out = new Set(files.filter((one) => one.id !== current).sort((a, b) => a.at - b.at).slice(0, Math.max(0, files.length - LISTED)));
  return files.filter((one) => !out.has(one));
};
/** 放进 `view`（同编号的换掉），清掉太久、太多的。 */
const put = (views, view, now) => [view, ...views.filter((one) => one.page !== view.page && now - one.at < KEEP_MS).sort((a, b) => b.at - a.at)].slice(0, VIEWS);

const newPage = () => randomBytes(8).toString('hex');

/** 请求里说的「我是谁」。 */
export function whoOf({ page, by, on, opening, asked, alone, apart }) {
  if (typeof by !== 'string' || !HOLDER.test(by)) throw new BufferError('invalid', 'by 应为小写字母或数字');
  return {
    page: typeof page === 'string' ? page : null,
    by,
    on: typeof on === 'string' && /^[a-z]{1,16}$/.test(on) ? on : 'other',
    opening: isOpening(opening) ? opening : null,
    asked: typeof asked === 'string' && asked !== '' ? asked : null,
    alone: alone === true,
    apart: apart === true,
  };
}

/** 一页来问自己是哪个画面。回答 { views, view, again }：`again` 是重来，该听记着的。 */
export function enter(views, who, now) {
  const { by, on, opening, asked, alone } = who;
  const own = alone || who.apart;
  const match = (one) => (one.on === null ? asked === null : one.opening === opening && one.asked === asked);
  const slot = views.find((one) => who.page !== null && one.page === who.page);
  const here = views.filter((one) => one.on === on || one.on === null).sort((a, b) => b.at - a.at);
  const found = views.find((one) => one.by === by)
    ?? (slot && (own || match(slot)) ? slot : undefined)
    ?? (own ? undefined : (opening ? here.find((one) => one.on !== null && match(one)) : undefined) ?? here[0]);
  if (!found) {
    const view = { page: newPage(), by, n: 0, on, opening: null, asked: null, ...(alone ? { alone } : {}), files: own ? [] : together(views).slice(0, LISTED), current: null, at: now };
    return { views: put(views, view, now), view, again: false };
  }
  // 带着文件的，它那一格里记着的要正是这个画面；没有打开编号的旧客户端分不出来，也听它带的。
  const again = match(found) && (asked === null ? !alone : opening !== null && who.page === found.page);
  // 人刚点的：记着的那一次打开就此作废。这一份还没到眼前、页面又被收掉的话，再来不会因为编号正好一样，回到更早停着的那份。
  const { alone: _, ...was } = found;
  const view = { ...was, page: found.page === OLD ? newPage() : found.page, by, on, n: found.by === by ? found.n : 0, at: now, ...(again ? {} : { opening: null }), ...(alone ? { alone } : {}) };
  return { views: put(views.filter((one) => one !== found), view, now), view, again };
}

/**
 * 来问的那一页该听到哪几份：自己的画面记着的；alone 的后面再接上别的画面的，给它取停在哪，不裁。
 * 同一份好几个画面都有的，先取同一种设备上最近的：缩放、停的地方跟屏幕大小有关，手机上看过一眼不把 Mac 的带歪。
 */
export function namesFor({ views, view }, { alone, on }) {
  if (!alone) return view.files;
  const found = new Map();
  for (const one of [...view.files, ...together(views.filter((each) => each.on === on)), ...together(views)]) if (!found.has(one.id)) found.set(one.id, one);
  return [...found.values()];
}

/**
 * 一页报自己现在的样子，整份（alone 的只有自己手上那份，画面里原来的别的几份不动）：`body` 是 { n, files: [{ id, at, spot? }], current }；`metaOf(id)`：没见过的编号是哪一份（{ path, checkout, place? }，可以是 Promise），不认得回答 null；它抛错这一报就不成，什么都不动。
 * 回答 { views, view }；这个画面归了别的页是 { taken: true }，它晚到的旧的一报是 { late: true }。没给编号的，是听到 taken 以后来另领的。
 */
export async function keep(views, who, body, now, metaOf) {
  if (!Number.isSafeInteger(body.n) || body.n < 1 || !Array.isArray(body.files)) throw new BufferError('invalid', '要给出 n 和 files');
  const mine = views.find((one) => one.by === who.by);
  if (!mine && who.page !== null && views.some((one) => one.page === who.page)) return { taken: true };
  if (mine && body.n <= mine.n) return { late: true };
  const known = new Map(views.flatMap((one) => one.files).map((one) => [one.id, one]));
  const files = new Map();
  if (who.alone) for (const one of mine?.files ?? []) if (!body.files.some((each) => each?.id === one.id)) files.set(one.id, one);
  for (const one of body.files) {
    if (!isObject(one) || typeof one.id !== 'string') throw new BufferError('invalid', 'files 里的每一份要有编号');
    const meta = known.get(one.id) ?? await metaOf(one.id);
    if (!meta) continue;
    const spot = isObject(one.spot) && JSON.stringify(one.spot).length <= SPOT ? { spot: one.spot } : {};
    files.set(one.id, { ...placed({ ...meta, id: one.id }), at: Number.isFinite(one.at) ? Math.min(one.at, now + AHEAD) : now, ...spot });
  }
  const current = files.has(body.current) ? body.current : null;
  const { by, on, opening, asked, alone } = who;
  const view = { page: mine?.page ?? newPage(), by, n: body.n, on, opening, asked, ...(alone ? { alone } : {}), files: fewer([...files.values()], current), current, at: now };
  return { views: put(views, view, now), view };
}

/** 旧版插件的页面开了 `meta` 那一份；回了首页是 null。 */
export function old(views, meta, now) {
  const was = views.find((one) => one.page === OLD);
  if (!meta && !was) return views;
  const files = (was?.files ?? []).filter((one) => one.id !== meta?.id);
  const next = meta ? [...files, { ...placed(meta), at: now }] : files;
  return put(views, { page: OLD, by: null, n: 0, on: null, opening: null, asked: null, files: fewer(next, meta?.id ?? null), current: meta?.id ?? null, at: now }, now);
}
