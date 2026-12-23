// 页面里的假服务端：整份文字、哈希（直接拿文字当哈希）、序号、writeId 回执。样子和验证页都用它代替插件服务。
import { fromEditor, toEditor } from '../../../plugin/lib/text/sync.mjs';

export function memoryServer(initial, { delay = () => 120 } = {}) {
  let text = initial;
  let seq = 0;
  const receipts = new Map();
  const listeners = new Set();
  const now = () => ({ text, hash: text, seq, epoch: 'memory' });
  const later = (value) => new Promise((resolve) => setTimeout(() => resolve(value), delay()));
  function commit(next, actor, origin = null) {
    if (next === text) return;
    text = next;
    seq += 1;
    const event = { ...now(), actor, origin };
    for (const listener of listeners) setTimeout(() => listener(event), delay());
  }
  return {
    now,
    subscribe: (listener) => listeners.add(listener),
    transport: (origin) => ({
      write: ({ text: next, ifMatch, writeId }) => later().then(() => {
        if (receipts.has(writeId)) return receipts.get(writeId);
        if (ifMatch !== text) throw Object.assign(new Error('conflict'), { code: 'conflict' });
        commit(next, 'person', origin);
        receipts.set(writeId, now());
        return later(receipts.get(writeId));
      }),
      snapshot: () => later().then(now),
    }),
    /** 助手（或外部程序）改一下：`change` 拿到的是只有 \n 的文字。 */
    edit(change, actor = 'agent') {
      commit(fromEditor(text, change(toEditor(text))), actor);
    },
  };
}
