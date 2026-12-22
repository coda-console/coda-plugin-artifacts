// 助手读、写文件时附的两种告知（说明见 docs/module-api.md 第 13 节）：
// - 改动告知（changeNotice）：自这个会话上次被告知的版本（读取位置，seen.mjs）以来，别人改了哪些，同时列出自己改了哪些；告知之后位置前移；
// - 锚点提示（anchorNotice）：带条目编号写入、或读一个线程时，这一条批注锚着的内容自该轮的基准版本以来被别人改过。
// 没有要说的就什么都不附：调用方只在有告知时才往结果里加这个键，所以没有别人的改动时结果和没有这个功能时逐字节一样。
// 告知是附带的：算不出来（版本记录读不了、状态目录写不了、缓冲层已关闭……）一律当没有，只留一条警告，绝不让读、写本身失败，也不前移位置。
// 格式无关：改了哪些的描述来自文件的格式适配器（summarize）；锚点指向哪些文档由适配器的 anchorPaths 给（没有这个成员的适配器没有锚点提示）；
// 指路用的工具名取适配层的 toolName，不自己写死。
import { anchorChanges, changesSince, noticeBody } from './changes.mjs';
import { readHistory } from './history.mjs';
import { ARTIFACT_KIND } from './protocols.mjs';
import { seenFor } from './seen.mjs';

/** 改动告知的说明文字：说清读者上次看到哪、现在到哪，哪些是别人的、哪些是自己的，列不全时怎么看全。 */
export function changeMessage(body, toolName) {
  const lines = [`自版本 ${body.since}（你上次被告知到的）到版本 ${body.version}，文件有别人的改动，见 others；你自己这段时间的改动在 mine，方便对照。读、写之前先看 others 里改了哪些。`];
  if (body.others.length === 0) lines[0] = `自版本 ${body.since} 起的改动记录不全（见 earlierGone），可能有别人的改动。`;
  if (body.truncated) lines.push(`改动多，只列了一部分（totals 是总数，more 是一组里没列出的文档个数）；要看全，用 ${toolName(ARTIFACT_KIND, 'versions')} 列版本、${toolName(ARTIFACT_KIND, 'compare')} 比较两版。`);
  if (body.earlierGone) lines.push(`版本记录里最早保留的是版本 ${body.earlierGone.oldest}，你上次被告知之后更早的改动记录已不在，上面不全：请重新读取文件，别再按以前读到的内容改。`);
  return lines.join('');
}

/** 锚点提示的说明文字。 */
export function anchorMessage({ item, base, total }, toolName) {
  return `条目 ${item} 的批注锚着的内容，自这一条交出时的版本 ${base} 以来被别人改过（${total} 处，最近一次的版本和是谁见 changed）。改之前先读最新的内容；要看改了什么，用 ${toolName(ARTIFACT_KIND, 'compare')} 比较版本 ${base} 和现在。`;
}

/**
 * `state`：状态目录；`buffer`：缓冲层；`comments`：批注（anchorOf 给条目的基准版本和锚点文档）；`toolName`：适配层的 host.toolName。
 */
export function createNotices({ state, buffer, comments, toolName }) {
  const seen = seenFor(buffer, state);
  const warn = (what, error) => console.warn(`${what}，这次不附告知：${error?.message ?? error}`);

  /**
   * 助手（会话 `session`）读或写了文件 `id` 之后：算改动告知、前移位置，再算锚点提示（`item`：这次带的或推断出的条目编号，没有为 null）。
   * `upTo`：读的结果对应的版本（读的时候先取快照，告知只到这一版，位置也只前移到这一版）；写之后不给，取版本记录的最新版本。
   * 回答 { changeNotice?, anchorNotice? }，没有要说的是 {}；不抛错。
   */
  async function afterCall(id, { session, item = null, upTo = null }) {
    const found = {};
    const who = { actor: 'agent', session };
    let history = null;
    const log = async () => (history ??= await readHistory(state, id));
    try {
      const body = await seen.step(id, 'agents', session, async (position) => {
        const current = await buffer.version(id);
        if (current === null) return {}; // 版本记录读不了：不算，也不前移
        const head = upTo ?? current;
        if (position === null) return { to: head, persist: true }; // 这个会话第一次碰这个文件：不告知，位置定在现在
        if (position === head) return {};
        const history = await log();
        if (position > history.head) return { to: head, force: true, persist: true }; // 记录比位置还短（换过状态目录等）：当没有位置
        if (position > head) return {}; // 别的调用刚把位置前移到了更新的版本
        const report = changesSince(history, { since: position, upTo: upTo ?? history.head, who });
        if (report.others.length === 0 && !report.earlierGone) return { to: report.upTo }; // 只有自己的改动：位置前移，不告知，不写盘
        // 告知了别人的改动：位置先只在内存里前移（told），落盘要等这个会话的下一次调用确认结果收到了（seen.mjs 文件头），免得中途退出漏告知。
        return { to: report.upTo, told: true, value: noticeBody(report, history.format) };
      });
      if (body) found.changeNotice = { message: changeMessage(body, toolName), ...body };
    } catch (error) {
      warn('读取位置算不出来', error);
    }
    if (item !== null) Object.assign(found, await anchorNotice(id, { session, item, log }));
    return found;
  }

  /** 条目 `item`（条目编号，或只给线程编号：线程当前的一轮）的锚点提示：{ anchorNotice? }；不抛错。`log`：读版本记录的函数（可以共用）。 */
  async function anchorNotice(id, { session, item, log = () => readHistory(state, id) }) {
    try {
      const anchor = await comments.anchorOf(id, item);
      if (!anchor || anchor.base === null || anchor.paths.length === 0) return {};
      const history = await log();
      const { changed, total } = anchorChanges(history, { base: anchor.base, paths: anchor.paths, who: { actor: 'agent', session } });
      if (total === 0) return {};
      const oldest = history.versions[0]?.v ?? null;
      return {
        anchorNotice: {
          message: anchorMessage({ item: anchor.item, base: anchor.base, total }, toolName),
          item: anchor.item,
          base: anchor.base,
          changed,
          total,
          ...(oldest !== null && oldest > anchor.base + 1 ? { earlierGone: { oldest } } : {}),
        },
      };
    } catch (error) {
      warn('锚点提示算不出来', error);
      return {};
    }
  }

  return { afterCall, anchorNotice, seen };
}
