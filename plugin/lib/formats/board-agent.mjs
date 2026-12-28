// 助手读、写、看白板（tools.mjs 的 read、write、look 问格式的 agent 成员，见 index.mjs）。
// 交给 agent 的元素内容里，data URL 形式的 src 换成摘要 { mime, bytes, sha256 }（board-elements.mjs），一张图不会撑爆工具结果；原图用 look 取。
import { BufferError } from '../errors.mjs';
import { mergePatch } from '../merge-patch.mjs';
import { oneLine } from '../text.mjs';
import { decodeDataUrl, elementForAgent, elementSummary, isImageSource, isUploadSource, orderedIds, uploadSource } from './board-elements.mjs';

const isObject = (value) => typeof value === 'object' && value !== null && !Array.isArray(value);
const IMAGE_HINT = '图片的 src 要是图片的 data URL，不能写 read 给的摘要。改位置、大小、裁剪用 update，只给要改的字段，不带 src；换图才在 src 写新图片的 data URL';
/** 上游上传库的地址（/_blob/…）：这里没有上传库，画出来是裂图。 */
const UPLOAD_HINT = '这是上传库的地址（/_blob/…），这里没有上传库，画出来是裂图。src 要写内嵌的图片数据：data:image/png;base64,…（也收 JPEG、WebP、SVG）';

/**
 * 写之前拦下把图片摘要当 src 写回的：把这批按顺序套到现在的文档上（set 整个换，update 按 RFC 7396 合并，同缓冲层），
 * 合并后是图片元素的，src 要是 OA 收的图片（isImageSource）。别的类型的元素不查（{"src": null} 清掉多余的 src 照常）。
 * 上传库地址（isUploadSource）OA 也收，但这里画不出来：这一批新带上、或换成这种地址的拒收；文件里本来就是的，挪动、缩放、原样写回照常。
 */
function checkImageWrites(writes, documents, most) {
  const next = new Map();
  for (const write of writes) {
    const before = next.has(write.path) ? next.get(write.path) : (documents.get(write.path) ?? null);
    const after = write.op === 'set' ? write.data : write.op === 'update' ? mergePatch(before, write.patch) : null;
    next.set(write.path, after);
    // 现在锁着的元素：这里不判，交给缓冲层按软锁报 locked（锁先于内容校验）。
    if (documents.get(write.path)?.locked === true) continue;
    const picture = String(write.path).startsWith('elements/') && isObject(after) && after.type === 'image';
    if (picture && isUploadSource(after.src) && uploadSource(after.src) !== uploadSource(documents.get(write.path)?.src)) {
      throw new BufferError('invalid', `${write.path}：${UPLOAD_HINT}`);
    }
    if (picture && !isImageSource(after.src)) {
      if (typeof after.src === 'string' && after.src.startsWith('data:image/')) {
        throw new BufferError('invalid', `${write.path}：图片 data URL 无效或过大。请使用 PNG、JPEG、WebP 或 SVG，含 Base64 的单元素 JSON 不得超过 ${most} 字节`);
      }
      throw new BufferError('invalid', `${write.path}：${IMAGE_HINT}`);
    }
  }
}

/** `documentBytes`：一个元素的 JSON 最多多少字节（board.mjs 的 limits）。 */
export const boardAgentOn = ({ documentBytes }) => Object.freeze({
  /** 能写哪些，报错里的叫法。 */
  writable: 'elements/<id> 和 board/meta',
  allows: (path) => path === 'board/meta' || path.startsWith('elements/'),
  /** 写之前核对，回答真正要写的几条。 */
  check(writes, documents) {
    checkImageWrites(writes, documents, documentBytes);
    return writes;
  },
  read(docs, { ids: asked }) {
    const meta = docs.get('board/meta');
    const ids = orderedIds([...docs.keys()], (path) => docs.get(path)?.data);
    const element = (id) => docs.get(`elements/${id}`);
    // asked 的一项是元素 id，或 board/meta（完整的 meta，hash 可直接作写它的 ifMatch）。
    const full = (id) => {
      const path = id === 'board/meta' ? id : `elements/${id}`;
      const doc = docs.get(path);
      return { id, path, data: elementForAgent(doc?.data ?? null), hash: doc?.sha256 ?? null };
    };
    return {
      title: meta?.data.title ?? '',
      meta: { path: 'board/meta', hash: meta?.sha256 ?? null },
      elements: ids.map((id) => elementSummary(id, element(id).data, element(id).sha256, { showLock: true })),
      ...(asked ? { full: asked.map(full) } : {}),
    };
  },
  /** 一份文档交给 agent 的样子。 */
  shows: elementForAgent,
  /** 白板现在只取得到一个图片元素的原图。 */
  look(documents, { only, area }) {
    if (area !== undefined) throw new BufferError('invalid', '白板还画不出来：只能给 only 取一个图片元素的原图，area 用不了');
    if (only === undefined) throw new BufferError('invalid', '白板还画不出来：只能给 only 取一个图片元素的原图');
    const data = documents.get(`elements/${only}`);
    if (!data) throw new BufferError('not_found', `没有这个元素：${only}`);
    if (data.type !== 'image') throw new BufferError('invalid', `白板还画不出来：元素 ${only} 不是图片，只能取图片元素的原图`);
    const image = decodeDataUrl(data.src);
    if (!image) throw new BufferError('invalid', `元素 ${only} 的 src 不是内嵌的图片（${oneLine(data.src, 200)}），插件里没有它的原图`);
    return image;
  },
});
