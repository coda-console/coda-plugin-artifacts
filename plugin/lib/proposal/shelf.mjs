// 一份文件的全部面板，排好了给界面：哪几块列出来、什么顺序、还没采纳的和没看过的各几块。模块和视图共用这一份，不读写任何东西。
// - 批注开着的才列；关了（已处理）的、这会儿还不在批注清单里的（面板先记下、批注还没写进去，或批注刚删掉）都不列、不计数，下次有变化时重新算。
// - 没采纳过的在前，采纳过的在后；各自新给的在前。新旧按清单里的先后认（先给的在前），不看时间：同一毫秒给的、时钟往回调过的都排得对。
// - 看过没有：面板上记着 `seen: false` 才算没看过。以前存下的没有这一项，按看过算。

/** 请助手照现在的重做时，替人发在那条批注里的话。 */
export const REDO_WORDS = '内容变过了，请照现在的样子重做这块面板';

/**
 * `proposals`：方案的清单（先给的在前；要 id、thread、title、at、adopted、seen?）；`threads`：批注线程（要 id、status、anchor、label、location）。
 * 回答 { panels, pending（还没采纳的块数）, unseen（没看过的块数） }；一块是 { id, thread, title, at, adopted（采纳过没有）, seen（看过没有）, anchor, label, location }，
 * 后三样是那条批注的：锚着什么。
 */
export function panelShelf(proposals, threads) {
  const open = new Map(threads.filter((thread) => thread.status === 'open').map((thread) => [thread.id, thread]));
  const listed = [...proposals].reverse().flatMap((one) => {
    const thread = open.get(one.thread);
    if (!thread) return [];
    const { anchor, label, location } = thread;
    return [{ id: one.id, thread: one.thread, title: one.title, at: one.at, adopted: one.adopted.length > 0, seen: one.seen !== false, anchor, label, location }];
  });
  const panels = [...listed.filter((one) => !one.adopted), ...listed.filter((one) => one.adopted)];
  return { panels, pending: panels.filter((one) => !one.adopted).length, unseen: panels.filter((one) => !one.seen).length };
}
