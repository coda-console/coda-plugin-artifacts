// 白板元素的帮助函数：元素上看得到的文字、规整后的元素、指着部件的位置、给 agent 的元素摘要和绘制顺序，
// 以及图片摘要（工具不把 data URL 原样交给 agent，换成 { mime, bytes, sha256 }，原图按需经流 look 取）。
// 白板的格式适配器（board.mjs）和读写看的工具（tools.mjs）从这里取；通用的代码路径不直接用它，经适配器。
import { createHash } from 'node:crypto';
import { normalizeElement, normalizeImageSource } from '../oa/board-core.mjs';
import { isAnchor } from '../text/anchor.mjs';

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

/**
 * 指着元素里几个字、表格一格、插图一层的线程（location.part，只说字时另有 location.text）：回答 { id, part, anchor }；别的线程回答 null。
 */
export function partOf(location) {
  const { part, ids, text } = location ?? {};
  if (typeof part !== 'string' || !Array.isArray(ids) || ids.length !== 1 || typeof ids[0] !== 'string') return null;
  return { id: ids[0], part, anchor: isAnchor(text) ? text : null };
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
