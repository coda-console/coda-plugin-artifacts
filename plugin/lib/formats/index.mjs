// 格式适配器的登记：按扩展名找文件的格式。缓冲层只经适配器处理格式。
//
// 一个适配器（见 formats/board.mjs）：
// - name、extensions（登记的扩展名）、labels（报错用的叫法：file、entity、persistedPaths）；
// - limits：{ entities（实体个数上限，超了不写回）, documentBytes（一个文档的 JSON 字节上限） }；
// - isPath(path)：合法的文档路径；isPersisted(path)：进文件的文档（别的只在内存里，不算版本）；
// - entityId(path)：计入限额的实体编号，别的路径为 null；countEntities(documents)；
// - parse(text) → { documents: Map, context }（读不了抛 bad_file），serialize(documents, context) → text；
// - validate(path, data) → 不能收时的原因（字符串），能收为 undefined；
// - merge(path, base, mine, theirs) → { value, conflict }，合不了为 null（外部改动与内存两边都改了时）；
// - mergeIncoming(path, current, incoming, exists) → 人（视图）写进来的文档和模块现在的合并后的值；
// - summarize(changes) → 版本列表上一条的摘要：changes 是这一条的 [{ path, op: added | edited | deleted }]（只含进文件的文档），
//   回答的对象并进列表条目（白板：{ elements: { count, ids }, meta }）；
// - isLocked(path, data)、withoutLock(data)、unlockHint（可选）：软锁。isLocked 回答这个文档现在锁着吗，withoutLock 去掉锁的标记（两个值只差锁就是纯粹的加锁、解锁），
//   unlockHint 写进 locked 错误里教 agent 怎么解锁。缓冲层据此让 agent 的写入和恢复不改锁着的文档（buffer.mjs 的 checkLocks、restore）；没有 isLocked 的适配器没有锁；
// - normalize(documents, touched) → Map(路径 → 新值或 null)：让内存和写出再读回的文件一致要一并改的文档（touched：这一批写到的路径）；
// - versionForAgent(documents, { full }) → artifact@1 读某一版的内容（并进 { file, version, … }）：documents 是那一版的（路径 → 文档），
//   full 为真给整块的原文，否则给摘要（白板：full 是 { meta, elements: [{ id, data }] }，否则 { title, elements: [摘要] }）；
// - compareForAgent(before, after) → 两版比较的唯一入口（artifact@1 的 compare，并进 { file, from, to, … }）：before、after 是两版（路径 → 文档，只含进文件的文档），
//   形状由格式定（白板：{ added, removed, changed, meta }，在交给 agent 的样子上比；差异计算是白板适配器内部的函数）；
// - anchorPaths(thread)（可选）→ 批注锚着的文档路径的数组（改动告知的锚点提示用，见 notice.mjs）：锚点没有指到具体的文档（整份、一处位置）为 []；没有这个成员的适配器没有锚点提示；
// - describeAnchor(thread, documents) → 发给会话的批注知会里，锚点指向哪里（「锚点：」后的第一段，标签和详情由通用代码接上）：
//   documents 是现在的全部文档（路径 → 文档，含只在内存里的）；
// - editHint → 知会（批注、提问）的最后一行，教 agent 用哪些工具改这类文件，一行字符串（白板：读写白板的工具名和 ifMatch 的用法）；
//   提到工具名的适配器给函数 (toolName) => 字符串，工具名问适配层（host.toolName）要，不自己写死；不提工具名的给字符串。取用走 editHintOf。
//   工具名要是清单生成的会话工具，test/skill.test.mjs 核对。
// labels.file 也用在发给会话的知会、版本恢复和批注线程上限的报错里（「有人在<file>上…」「<file>已经和版本 N 一样」「一块<file>最多…」）。
import { BufferError } from '../errors.mjs';
import { boardFormat } from './board.mjs';

const FORMATS = [boardFormat];

/** 测试用的登记入口：多登记一个适配器，回答取消登记的函数。生产里只登记白板，不调它。 */
export function registerFormat(format) {
  FORMATS.push(format);
  return () => {
    const at = FORMATS.indexOf(format);
    if (at >= 0) FORMATS.splice(at, 1);
  };
}

/** 适配器给知会的 editHint 这一行：函数就用适配层的 `toolName`（host.toolName）取，字符串照原样。 */
export const editHintOf = (format, toolName) => (typeof format.editHint === 'function' ? format.editHint(toolName) : format.editHint);

/** 路径对应的格式；不是字符串或没有登记的扩展名抛 not_board。 */
export function formatOf(path) {
  const format = typeof path === 'string' ? FORMATS.find((one) => one.extensions.some((extension) => path.endsWith(extension))) : undefined;
  if (!format) throw new BufferError('not_board', `只能打开 ${FORMATS.flatMap((one) => one.extensions).join('、')} 文件`);
  return format;
}
