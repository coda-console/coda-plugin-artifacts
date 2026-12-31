// 一条批注说着几处（docs/module-api.md 第 10 节「一句话说几处」）：头一处照旧在线程的 location，第二处到最后一处在 places，每一项和 location 一个样子。
// 纯函数。认位置、写给助手看的话都逐处问格式的适配器，这里不认识哪种文件。只有一处的线程没有 places，走到这里和从前一样。
//
// 留下以后，几处的个数和先后永远不变：没了的留在原位，没了的记号写在它自己身上，原样回来了还认得回来。「第几处」靠的就是这一条。
//
// placedAt：后几处照的是文件第几版，写在账里每一条有 places 的线程上。头一处照的是账的 followed，平时两个数一样。旧版本不认识 places：
// 它挪头一处、把 followed 往前推，后几处停在原来那一版。换回来时两个数不一样，就知道后几处还欠着哪几版没跟（comments.mjs 的 repay）。
// 读进内存以后，线程上还有 placedAt 这个键就是「还欠着」（盘上没有它的，值是 undefined）；对得上的、补成了的都摘掉，写账时再照那时的 followed 写上。
import { BufferError } from './errors.mjs';
import { oneLine } from './text.mjs';

const isObject = (value) => typeof value === 'object' && value !== null && !Array.isArray(value);

/** 说着的全部位置，头一处在前。 */
export const allPlaces = (thread) => [thread.location, ...(thread.places ?? [])];
/** 只说第 n 处的那条线程：适配器收线程的几个成员逐处问时用。 */
const only = ({ places: _places, ...thread }, location) => ({ ...thread, location });
export const eachPlace = (thread) => (thread.places ? allPlaces(thread).map((location) => only(thread, location)) : [thread]);

/** 换掉全部位置，个数要一样；都没变回答原来那个对象。 */
export function withPlaces(thread, list) {
  const was = allPlaces(thread);
  if (list.length !== was.length) throw new RangeError(`这条批注说着 ${was.length} 处，给了 ${list.length} 处`);
  if (list.every((one, n) => one === was[n])) return thread;
  const [location, ...places] = list;
  return { ...thread, location, ...(thread.places ? { places } : {}) };
}

/**
 * 说着几处的，每一处都得说得出在哪，头一处也一样：指着内容的，或说得出是整份里头哪一处的（网页的空白处）。整份、认不出的锚只能单独说。
 * 只拦收进来的（comments.mjs 的 placesIn、move）；盘上已经有的照样读、照样跟着走、照样写回去。
 */
export function checkPlaced(format, location) {
  if (isObject(location)) {
    const { docs, whole } = format.tell(location);
    if (docs.length > 0 && !whole) return;
  }
  throw new BufferError('invalid', '一条批注说着几处时，每一处都得说得出在哪，整份的要单独说');
}
/** 交来的第二处到最后一处：{ places }，没给是 {}。`check`：查一处的那个函数（comments.mjs 的 location）。 */
export function checkPlaces(value, format, check) {
  if (value === undefined) return {};
  const invalid = (message) => new BufferError('invalid', message);
  const most = format.manyPlaces;
  if (!most) throw invalid(`${format.labels.file}的批注一条只说一处`);
  if (!Array.isArray(value) || value.length === 0) throw invalid('places 应为第二处到最后一处的位置，不空的数组；只说一处就不带');
  if (value.length >= most) throw invalid(`一条批注最多说 ${most} 处`);
  for (const one of value) checkPlaced(format, one);
  return { places: value.map(check) };
}

/** 说着的东西都在哪几个文档里。 */
export const pathsOf = (format, thread) => [...new Set(allPlaces(thread).flatMap((location) => format.tell(location).docs))];
/** 有没有哪一处会跟着内容挪。 */
export const movesAny = (format, thread) => allPlaces(thread).some((location) => format.tell(location).moves);
/**
 * 一处跟着一批改动走（`changes`：[{ path, before, after, s?, actor? }]，内容都解开了，按先后）：{ location, touched（它自己变过）, twins（见 formats/index.mjs 的 follow） }。
 * 从一版走到另一版、内容要去版本记录里取的，用 place.mjs 的 walk。
 */
export function along(format, location, changes) {
  const { docs } = format.tell(location);
  let went = { location, touched: false, twins: false };
  for (const change of changes) {
    if (!docs.includes(change.path)) continue;
    const { location: next, touched, twins = false } = format.follow(went.location, change);
    went = { location: next, touched: went.touched || touched, twins: went.twins || twins };
  }
  return went;
}

// ---- 当初说的 ----

/**
 * 留话那一刻说的是哪儿，记在线程的 `first` 上：{ base, location, places?, moved? }，前三样和一轮上记的一个样子；`base` 是那时文件的第几版，说不出是 null。
 * 只有新写一条、和人自己把标记拖到别处（`moved`：和线程的 movedAt 同一刻）时写，之后内容怎么变都不动它。只在账里，不交给页面。
 */
export function pointed({ base, list: [location, ...places] }, moved) {
  return structuredClone({ base, location, ...(places.length > 0 ? { places } : {}), ...(moved === undefined ? {} : { moved }) });
}
/** 线程当初说的几处，同上的形状；没有 undefined：旧版本写的没记，旧版本里又拖走过的（只改 movedAt）记的已经不是这一处。 */
export const firstOf = ({ first, movedAt }) => (isObject(first) && first.moved === movedAt ? first : undefined);

// ---- 一轮上记着的 ----

/**
 * 交出时记在这一轮上的（items.mjs 的 newRound）：{ location, places? }，这一刻的全部位置。之后锚会挪，从基准版本往后跟要用当时的。
 * 有一处会挪就全记，「第几处」才对得上；一处都不会挪的不记，线程现在的就是当时的。
 * 后几处还欠着的（{@link owes}）：它们现在记的不是这一刻的位置，只记头一处。问的是落账这一刻，和 `base` 一样：信在路上时补上了的，附注里写着「上次记录的」，这里照样记全。
 */
export function placesThen(format, thread) {
  const { location, places } = thread;
  if (!movesAny(format, thread)) return {};
  return structuredClone({ location, ...(places && !owes(thread) ? { places } : {}) });
}
/** 这一轮交出时说着的几处，同上的形状。旧版本记的轮次没有 `places`：只知道头一处当时在哪，照只有一处的办，不拿现在的位置充当时的。 */
export function placesAt(format, thread, round) {
  if (round.location !== undefined) return { location: round.location, ...(round.places ? { places: round.places } : {}) };
  return { location: thread.location, ...(thread.places && !movesAny(format, thread) ? { places: thread.places } : {}) };
}

// ---- 照的是第几版 ----

/** 后几处还欠着没跟。 */
export const owes = (thread) => thread.places !== undefined && 'placedAt' in thread;
export function paid(thread) {
  const { placedAt: _placedAt, ...rest } = thread;
  return rest;
}
/** 刚从盘上读来的线程：后几处照的正是账照着的那一版，就不欠；不是的、没写的都算欠着。 */
export const opened = (threads, followed) => threads.map((one) => {
  if (!one.places) return one;
  return followed !== undefined && one.placedAt === followed ? paid(one) : { ...one, placedAt: one.placedAt };
});
/** 写盘的线程：不欠的，后几处和头一处照的是同一版；还欠着的原样写回去，不往前推。 */
export const dated = (threads, followed) => (followed === undefined ? threads : threads.map((one) => (one.places && !owes(one) ? { ...one, placedAt: followed } : one)));

// ---- 写给助手看的 ----

/** 账上记着这一处已经没了。 */
export const isGone = ({ element, text } = {}) => Boolean(element ? element.gone : text?.lost);

const FEW = 6; // 附注里前这么多处带原话，别的只写在哪
/** 每处一行，次序和存的一样，头一处在前。`documents`：现在的全部文档，不知道为 null；后几处还欠着的，第二处起也当不知道现在在哪。`few`：前几处带原话，不给是每处都带。 */
export function placeLines(format, thread, documents, few = Infinity) {
  return eachPlace(thread).map((one, n) => {
    const full = n < few;
    if (!documents || (n > 0 && owes(thread))) {
      const quote = oneLine(format.anchorSummary?.(one).quote ?? '', full ? 80 : 20);
      return `${isGone(one.location) ? '已经没了，' : ''}上次记录的是「${quote}」`;
    }
    const { where, gone } = format.briefAnchor(one, documents);
    if (!full) return where;
    return gone ? `${where}：${format.describeAnchor(one, documents)}` : format.describeAnchor(one, documents);
  });
}
/** 几处的位置，「锚点：」后面的那一段；`tail` 接在头一行末尾。 */
export function aboutPlaces(format, thread, documents, { tail = '' }) {
  return [`这句话说的是 ${allPlaces(thread).length} 处${tail}`, ...placeLines(format, thread, documents, FEW).map((line, n) => `  ${n + 1}. ${line}`)].join('\n');
}

/** 人的焦点给助手看的样子：`selected` 照旧说头一处，选着几处的另带 `places`（每处一项，头一处也在里面）；画面截短过的带 `total`。 */
export function focusOf(format, { seeing, selected }, documents) {
  const answer = format.focusForAgent?.({ seeing, selected }, documents);
  if (!answer?.selected || !format.manyPlaces || !Array.isArray(selected?.places) || selected.places.length === 0) return answer;
  const { places, total, ...head } = selected;
  const each = [head, ...places.slice(0, format.manyPlaces - 1)].map((one) => format.focusForAgent({ selected: one }, documents)?.selected).filter(Boolean);
  return { ...answer, selected: { ...answer.selected, places: each, ...(Number.isInteger(total) && total > each.length ? { total } : {}) } };
}
