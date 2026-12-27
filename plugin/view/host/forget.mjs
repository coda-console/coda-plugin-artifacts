// 「清掉网页记住的东西」：左上名字那一层里的一行，记着东西时才有（docs/module-api.md 第 20 节）。
// 点了当场清、整页重来，顶上的提示说一声，带「撤销」：清掉的整份放回去、再重来一次，只管到这一页关掉或又清一次（在哪个画面清的都算）为止。没听到准话的自己再来，这一行忙着。

/**
 * `kept`：capabilities/kept.mjs 的 capability；`changed()`：那一行变了；`tell(text, act?)`：顶上的提示，act 是 { label, run }。
 * 回答 { row() }：给外框的那一行 { go, busy? }，没记东西为 undefined。
 */
export function createForget({ kept, signal, changed, tell }) {
  let busy = false;
  const set = (next) => {
    busy = next;
    if (!signal.aborted) changed();
  };
  const off = kept.onChange(() => !signal.aborted && changed());
  signal.addEventListener('abort', off, { once: true });
  /** 带「撤销」说一句。 */
  const offer = (text, undo) => tell(text, {
    label: '撤销',
    async run() {
      const back = await undo().catch(() => null);
      if (signal.aborted || back === true) return;
      if (back === false) tell('撤不回来了，清掉的那一份已经不在了');
      else offer('没撤回来，再点一次', undo);
    },
  });
  async function go() {
    if (busy) return;
    set(true);
    try {
      const undo = await kept.clear();
      if (!signal.aborted && undo) offer('网页记住的东西清掉了', undo);
      else if (!signal.aborted) tell('网页记住的东西清掉了，这次撤不回来');
    } catch {
      if (!signal.aborted) tell('没清掉，再点一次');
    }
    set(false);
  }
  return { row: () => (kept.any() ? { go, busy } : undefined) };
}
