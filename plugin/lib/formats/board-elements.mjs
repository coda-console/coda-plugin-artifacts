// 白板元素的帮助函数：元素上看得到的文字、规整后的元素、简短描述、批注锚点的位置描述、给 agent 的元素摘要和绘制顺序，
// 以及图片摘要（工具不把 data URL 原样交给 agent，换成 { mime, bytes, sha256 }，原图按需经流 look 取）。
// 白板的格式适配器（board.mjs）和读写看的工具（tools.mjs）从这里取；通用的代码路径不直接用它，经适配器。
import { createHash } from 'node:crypto';
import { cellName, commentAnchorMembers, drawingLayerName, normalizeElement, normalizeImageSource, onlyLayer, partCell, partLayer, partText } from '../oa/board-core.mjs';
import { isAnchor, saidBefore } from '../text/anchor.mjs';
import { placeOf } from '../text/drift.mjs';
import { oneLine } from '../text.mjs';

// ---- 文字 ----

/**
 * 元素上看得到的文字，按 OA 的元素类型取（同 whiteboard-core 的 elementPlainText）：便签、形状、分区、文字取 text，箭头取 label，
 * 贴纸取 glyph，链接卡片取 title；表格取表头一行的各格（按列序，用「, 」连），即 OA 搜索时传的 tableHeader；图片、笔画、网页嵌入、计时器没有文字。
 */
export function elementText(element) {
  switch (element.type) {
    case 'note':
    case 'shape':
    case 'container':
    case 'text':
      return element.text ?? '';
    case 'arrow':
      return element.label ?? '';
    case 'sticker':
      return element.glyph ?? '';
    case 'link':
      return element.title ?? '';
    case 'table': {
      const byAt = (entries) => entries.sort(([, a], [, b]) => (a.at ?? 0) - (b.at ?? 0));
      const head = byAt(Object.entries(element.rows ?? {}))[0]?.[1];
      return head ? byAt(Object.entries(element.cols ?? {})).map(([col]) => String(head[col] ?? '')).filter((cell) => cell !== '').join(', ') : '';
    }
    default:
      return '';
  }
}

/**
 * 缓冲层里的元素文档按 OA 规整后的样子（和写回文件、编辑器显示的一样）：不是字符串的文字等字段规整成空的，取文字不会出错。
 * 缓冲层只收 OA 规整得了的元素（buffer.mjs 的 apply），所以总有结果。
 */
export const normalizedElement = (id, data) => normalizeElement({ ...data, id });

/** 元素的简短描述：类型和文字的开头。`element` 不在（已删）时写明。 */
export function describeElement(id, element) {
  if (!element) return `${id}（已删除）`;
  const words = oneLine(elementText(element), 40);
  return `${id}（${element.type}${words ? `：“${words}”` : ''}）`;
}

/** 一次点名里带类型和文字的元素个数上限；几样一起说的，其余只列编号。 */
export const NAMED_ELEMENTS = 10;

/** 几样一起说的线程锚着哪几样（含已删掉的）；别的线程回答 null。location.ids 和锚点串里各记一份，认法见 commentAnchorMembers。 */
export const anchorMembers = (thread) => (typeof thread.anchor === 'string' ? commentAnchorMembers(thread.anchor, thread.location) : null);

/**
 * 指着元素里几个字、表格一格、插图一层的线程（location.part，只说字时另有 location.text）：回答 { id, part, anchor }；别的线程回答 null。
 */
export function partOf(location) {
  const { part, ids, text } = location ?? {};
  if (typeof part !== 'string' || !Array.isArray(ids) || ids.length !== 1 || typeof ids[0] !== 'string') return null;
  return { id: ids[0], part, anchor: isAnchor(text) ? text : null };
}

// 指着插图里一层的：说哪一层；藏着、找不到了照实说（按编号认，重名的不认）。
function layerWhere(name, part, element, thing) {
  const found = onlyLayer(element, name);
  const called = `「${oneLine(drawingLayerName(name) || name, 40)}」`;
  if (!found) return `${thing}；原来说的那一层（${called}，${oneLine(part, 80)}）找不到了`;
  return `${thing} 的${called}这一层（${oneLine(part, 80)}）${found.layer.hidden ? '，这一层现在藏着' : ''}`;
}

// 指着字、指着格子的：说哪几个字、哪一格（行列名和读得到的路径），现在是什么；改过、删掉了照实说。回答 null：元素不在了，按元素说。
function partWhere({ id, part, anchor }, element) {
  if (!element) return null;
  const layer = partLayer(part);
  if (layer !== null) return layerWhere(layer, part, element, `元素 ${describeElement(id, element)}`);
  const cell = partCell(part);
  const words = partText(element, part);
  const said = anchor && oneLine(anchor.said ?? anchor.quote, 60);
  const thing = `元素 ${describeElement(id, element)}`;
  if (words === null) return cell ? `${thing}；原来说的那一格（${part}）已经删掉了${said ? `，原来说的是「${said}」` : ''}` : null;
  const here = cell ? `${thing} 的「${cellName(element, cell.row, cell.column)}」这一格（${part}）` : thing;
  const now = `${cell ? '这一格' : '它'}现在是“${oneLine(words, 80)}”`;
  if (!anchor) return cell ? `${here}，${now}` : null;
  const found = placeOf(words, anchor);
  if (!found) return `${here}里原来说的是「${said}」，这几个字已经改掉了，${now}`;
  const quote = words.slice(found.start, found.end);
  const before = saidBefore(anchor, quote);
  return `${here}里的「${oneLine(quote, 60)}」${before === null ? '' : `（原来说的是「${oneLine(before, 60)}」）`}${found.soft ? '；位置是照改动推的，不一定是它' : ''}`;
}

/** 锚点指向哪里：线程指着的元素（location.ids，加简短描述），没有元素时是白板上的位置或整块白板。`elements`：元素 id → 元素。 */
export function anchorWhere(thread, elements) {
  const pointed = partOf(thread.location);
  const words = pointed && partWhere(pointed, elements.get(pointed.id));
  if (words) return words;
  // 几样一起说：就是这几样，还在的排前面；超过 NAMED_ELEMENTS 的也把编号写全。
  const members = anchorMembers(thread);
  if (members) {
    const ordered = [...members.filter((id) => elements.has(id)), ...members.filter((id) => !elements.has(id))];
    const named = ordered.slice(0, NAMED_ELEMENTS).map((id) => describeElement(id, elements.get(id))).join('、');
    const rest = ordered.slice(NAMED_ELEMENTS).map((id) => (elements.has(id) ? id : `${id}（已删除）`));
    return `元素 ${named}${rest.length ? ` 等 ${ordered.length} 个，其余编号 ${rest.join('、')}` : ''}`;
  }
  const { x, y, w, h, ids: stored, total } = thread.location ?? {}; // `total`：编号只带来前一截时，一共几个（焦点）
  const area = [x, y, w, h].every(Number.isFinite) && w > 0 && h > 0;
  let ids = Array.isArray(stored) ? stored.filter((id) => typeof id === 'string') : [];
  if (area) {
    // 有尺寸的元素按外接矩形相交，无尺寸的按定位点。
    ids = [...elements.values()].filter((el) =>
      el.x < x + w && el.x + (el.w ?? 0) >= x && el.y < y + h && el.y + (el.h ?? 0) >= y
    ).map((el) => el.id);
  }
  const position = area ? `区域（x=${x}, y=${y}, w=${w}, h=${h}）` : '';
  if (area && !ids.length) return `${position}内没有元素`;
  return ids.length
    ? `${position}元素 ${ids.slice(0, 10).map((id) => describeElement(oneLine(id, 40), elements.get(id))).join('、')}${ids.length > 10 ? ` 等 ${Number.isInteger(total) && total > ids.length ? total : ids.length} 个` : ''}`
    : thread.anchor === '' ? '整块白板' : '白板上的一处位置（不在元素上）';
}

// ---- 给 agent 的元素摘要 ----

const pick = (data, keys) => Object.fromEntries(keys.filter((key) => data[key] !== undefined).map((key) => [key, data[key]]));

/**
 * 元素摘要：编号、类型、文字（按类型取看得到的，见 elementText）、位置、大小，箭头的两端，和文档 hash。都从 OA 规整后的元素取。
 * `showLock`：锁着的元素多一个 locked: true（没锁的不带这个键）；只有读工具（read）的摘要要它，版本、比较的摘要不带。
 */
export function elementSummary(id, data, hash, { showLock = false } = {}) {
  const element = normalizedElement(id, data);
  const text = elementText(element).replace(/\s+/g, ' ').trim().slice(0, 200);
  return { id, type: element.type, ...(text ? { text } : {}), ...pick(element, ['x', 'y', 'w', 'h', 'from', 'to']), ...(showLock && element.locked === true ? { locked: true } : {}), ...(hash ? { hash } : {}) };
}

/** 元素编号按绘制顺序（board/meta 的 order），不在 order 里的排在后面。`data(path)` 取文档。 */
export function orderedIds(paths, data) {
  const order = Array.isArray(data('board/meta')?.order) ? data('board/meta').order : [];
  const ids = paths.filter((path) => path.startsWith('elements/')).map((path) => path.slice('elements/'.length));
  return [...new Set([...order, ...ids])].filter((id) => data(`elements/${id}`) !== undefined);
}

// ---- 图片摘要 ----

/** MIME → 扩展名（流 look 的文件名用）。 */
export const IMAGE_EXTENSIONS = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp', 'image/gif': 'gif', 'image/svg+xml': 'svg', 'image/avif': 'avif', 'image/bmp': 'bmp' };

const DATA_URL = /^data:([^,;]*)((?:;[^,;]*)*),/;

/**
 * 解开 data URL：{ mime, bytes（Buffer） }；不是 data URL、OA 不收的文字形式回答 null。base64 的直接按 base64 解；
 * 别的（OA 存 SVG 用的文字形式 data:image/svg+xml,<svg…>）先经 OA 的 normalizeImageSource 换成它存储用的 base64 形式再解，
 * 解码规则（只解 %XX、字面的 % 原样）和 OA、编辑器一致。摘要和流 look 都用它，所以摘要里的 bytes、sha256 就是流给出的那份文件的。
 */
export function decodeDataUrl(src) {
  const head = typeof src === 'string' ? DATA_URL.exec(src) : null;
  if (!head) return null;
  const base64 = head[2].split(';').some((param) => param.trim().toLowerCase() === 'base64');
  const stored = base64 ? src : normalizeImageSource(src);
  if (stored === undefined) return null;
  const storedHead = DATA_URL.exec(stored);
  return { mime: storedHead[1].trim().toLowerCase() || 'text/plain', bytes: Buffer.from(stored.slice(storedHead[0].length), 'base64') };
}

/** data URL 的摘要 { mime, bytes, sha256 }（bytes 是解开后的字节数）；别的值（http(s) 地址、_blob 路径、缺省）原样回答。 */
export function imageDigest(src) {
  const decoded = decodeDataUrl(src);
  if (!decoded) return src;
  return { mime: decoded.mime, bytes: decoded.bytes.length, sha256: createHash('sha256').update(decoded.bytes).digest('hex') };
}

/** OA 收不收这个值作图片的 src（data URL 或上传的 _blob 路径；摘要、摘要的 JSON 文字、http(s) 地址都不收）。按 OA 的规整判断。 */
export const isImageSource = (src) => normalizedElement('src', { type: 'image', x: 0, y: 0, src }) !== undefined;

/** 上传库地址规整后的样子（/_blob/<32 位十六进制>，写成 _blob/… 的一样）；别的值是 undefined。 */
export function uploadSource(src) {
  const stored = typeof src === 'string' ? normalizeImageSource(src) : undefined;
  return stored?.startsWith('/_blob/') ? stored : undefined;
}
export const isUploadSource = (src) => uploadSource(src) !== undefined;

/** 元素文档交给 agent 的样子：图片元素的 src 是 data URL 的换成摘要，别的字段不动。不是图片元素（别的类型多带的 src 也不动）、不是对象（null、缺省）原样回答。 */
export function elementForAgent(data) {
  if (typeof data !== 'object' || data === null || data.type !== 'image' || typeof data.src !== 'string' || !DATA_URL.test(data.src)) return data;
  return { ...data, src: imageDigest(data.src) };
}
