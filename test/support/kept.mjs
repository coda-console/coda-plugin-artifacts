// 客户端给视图留东西的那一格（window.coda 的 getState、setState），照真客户端的样子：同一个插件视图的页共用一格，存是整份盖过去，
// 页面读到的是自己载入时的那份或自己最后存的，看不到别页后来存的；按 JSON 的字符数限 128 KiB，超了抛错。
import { createUnsent } from '../../plugin/view/host/unsent.mjs';

export function slot() {
  let kept = null;
  const waiting = new Set();
  const put = (value) => {
    kept = structuredClone(value);
    for (const look of [...waiting]) look();
  };
  return {
    get kept() { return structuredClone(kept); },
    set kept(value) { put(value); },
    entries: () => structuredClone(kept?.unsent ?? []),
    /**
     * 等到 `when()` 成立，存进去的那一下就醒，不隔一会儿看一眼：攒着的改动过两三百毫秒就自己交上、底跟着清掉，
     * 机器一忙，看的时候它已经过去了。醒来接着做的事也赶在它发出去之前。
     */
    until: (when) => new Promise((resolve) => {
      const look = () => {
        if (!when()) return;
        waiting.delete(look);
        resolve();
      };
      waiting.add(look);
      look();
    }),
    /**
     * 一页新载入的：它的留底，和补交的结果 told。`clock` 给了就用它。
     * 量「存一次花多久」的表（`tick`）不给就当一点没花，不读真时间：机器一忙，存一次超过一毫秒，留底就照长文档的节奏放慢，
     * 数存了几次的、不给信号就关页的用例会跟着错。要看慢的节奏，自己给 `tick`。
     */
    page(options = {}) {
      let state = structuredClone(kept);
      const coda = {
        getState: () => state,
        setState(value) {
          if (JSON.stringify({ value: value ?? null }).length > 128 * 1024) throw new Error('要保存的状态过大：至多 128 KiB');
          state = value;
          put(value ?? null);
        },
      };
      const unsent = createUnsent({ coda: () => coda, tick: () => 0, ...options });
      const told = [];
      unsent.listen((result) => told.push(result));
      return { unsent, told, coda };
    },
  };
}
