// 人有没有把外框整套收起：打开文件时模块一起交来，人收起、展开时记回去。记不上不提示，这一页里照用。
// 没记上的隔一会自己再来（keep-up.mjs），同时只有一趟，只记最后一次；断网时收起的，连上以后就补记了。
// 旧的不许盖掉新的：
// - 每收、放一次带上这一页的编号和往上加的序号（page、turn），模块按它丢掉晚到的、说重了的（lib/tucked.mjs）：等到时限不等了的那次可能还在路上，也可能早就记上了。
// - 打开的回答是问出去那一刻的样子，那时还有没记上的、问出去以后人又动过的，都以这一页的为准。
import { LIMIT_MS, keepUp } from './keep-up.mjs';
import { call } from './service.mjs';

const nameOf = () => `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 12)}`;

/**
 * `save(body, signal)` 记到模块：`{ format, tucked, page, turn }` 或 `{ format, hinted: true }`（不给就走 /tucked）；`limit` 是一趟的时限，`page` 是这一页的编号。
 * 回答 `of(format, stored, hint, asked)`：给编辑器的能力 `{ get, set, hint }`，`stored`、`hint` 是这次打开时模块交来的，
 * `asked` 是问出去时 `of.asking(format)` 的回答（不给就当刚问的）。
 */
export function tuckedStore({ limit = LIMIT_MS, save = (body, signal) => call('files/tucked', body, { signal }), page = nameOf() } = {}) {
  const kept = new Map(); // 格式 → { value, turn（最后收放的是第几次） }
  const unsaved = new Map(); // 格式（或 'hinted'）→ 还没记上的那一次
  let turn = 0;
  let told = false; // 这一页里说过「点空白处就回来」了。
  const line = keepUp({
    limit,
    async run(signal) {
      for (const [what, body] of unsaved) {
        await save(body, signal);
        if (signal.aborted) return;
        if (unsaved.get(what) === body) unsaved.delete(what);
      }
    },
  });
  const note = (what, body) => {
    unsaved.set(what, body);
    line.nudge();
  };
  const entry = (format) => {
    if (!kept.has(format)) kept.set(format, { value: false, turn: 0 });
    return kept.get(format);
  };
  const asking = (format) => (unsaved.has(format) ? -1 : entry(format).turn);
  const of = (format, stored, hint, asked = asking(format)) => {
    const one = entry(format);
    if (one.turn === asked) one.value = stored === true;
    return {
      get: () => one.value,
      set(next) {
        one.turn = turn += 1;
        one.value = next;
        note(format, { format, tucked: next, page, turn });
      },
      hint() {
        if (told || hint !== true) return false;
        told = true;
        note('hinted', { format, hinted: true });
        return true;
      },
    };
  };
  /** 要问模块了（打开文件的请求发出之前）：记下这时收放到第几次（还有没记上的是 -1），回答到了交给 `of`。 */
  return Object.assign(of, { asking });
}
