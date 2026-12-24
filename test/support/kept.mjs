// 客户端给视图留东西的那一格（window.coda 的 getState、setState），照真客户端的样子：同一个插件视图的页共用一格，存是整份盖过去，
// 页面读到的是自己载入时的那份或自己最后存的，看不到别页后来存的；按 JSON 的字符数限 128 KiB，超了抛错。
import { createUnsent } from '../../plugin/view/host/unsent.mjs';

export function slot() {
  let kept = null;
  return {
    get kept() { return structuredClone(kept); },
    set kept(value) { kept = structuredClone(value); },
    entries: () => structuredClone(kept?.unsent ?? []),
    /** 一页新载入的：它的留底，和补交的结果 told。`clock` 给了就用它。 */
    page(options = {}) {
      let state = structuredClone(kept);
      const coda = {
        getState: () => state,
        setState(value) {
          if (JSON.stringify({ value: value ?? null }).length > 128 * 1024) throw new Error('要保存的状态过大：至多 128 KiB');
          state = value;
          kept = structuredClone(value ?? null);
        },
      };
      // 钟不走：存底的间隔随存一次花多久放宽，用例不跟着机器快慢变。
      const unsent = createUnsent({ coda: () => coda, tick: () => 0, ...options });
      const told = [];
      unsent.listen((result) => told.push(result));
      return { unsent, told, coda };
    },
  };
}
