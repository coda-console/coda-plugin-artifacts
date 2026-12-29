// 这一页露着没有：整页只有这一份，别处都来问，不各判各的。
// 客户端说的（visibility 事件）、网页自己知道的（visibilityState），有一样说藏着就算藏着，都说露着才算露着。
// 编辑器那边：变了发 window 事件 `openartifacts:away`，现在藏着没有看 `<html data-ca-away>`（后挂上的也看得到）。

const AWAY = 'openartifacts:away';

/** 回答 { now()：露着没有, onChange(run, signal)：变了才叫，回答取消它的函数 }。 */
export function createShown(coda, page = window) {
  const { document } = page;
  const listeners = new Set();
  let told = true; // 客户端说的
  let now = true;
  const look = () => {
    if (now === (told && document.visibilityState !== 'hidden')) return;
    now = !now;
    document.documentElement.toggleAttribute('data-ca-away', !now);
    page.dispatchEvent(new Event(AWAY));
    for (const run of [...listeners]) run(now);
  };
  coda?.on?.('visibility', (value) => {
    told = value !== false && value?.visible !== false;
    look();
  });
  document.addEventListener('visibilitychange', look);
  look();
  return {
    now: () => now,
    onChange(run, signal) {
      if (signal?.aborted) return () => {};
      listeners.add(run);
      const off = () => listeners.delete(run);
      signal?.addEventListener('abort', off, { once: true });
      return off;
    },
  };
}

/** 没有人告诉它露没露着的（测试、不在视图里）：一直露着。 */
export const ALWAYS = { now: () => true, onChange: () => () => {} };
