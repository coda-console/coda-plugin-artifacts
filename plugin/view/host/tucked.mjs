// 人有没有把外框整套收起：打开文件时模块一起交来，人收起、展开时记回去。记不上不提示，这一页里照用。
import { call } from './service.mjs';

const SAVE_MS = 10_000; // 记一次最多等这么久；没有回答的不拦着后面的

/**
 * `save({ format, tucked })`、`save({ format, hinted: true })` 记到模块（不给就走 /tucked，`limit` 是单次时限）。回答 `of(format, stored, hint)`：给编辑器的能力 `{ get, set, hint }`，
 * `stored`、`hint` 是这次打开时模块交来的。还有没记上的改动时用这一页里记着的，不用交来的旧值。
 */
export function tuckedStore({ limit = SAVE_MS, save = (body) => call('files/tucked', body, { limit }) } = {}) {
  const kept = new Map(); // 格式 → { value, unsaved }
  let chain = Promise.resolve();
  let told = false; // 这一页里说过「点空白处就回来」了。
  // 一个接一个记：后记的不会被先发的盖掉。
  const send = (body, done) => { chain = chain.then(async () => { await save(body); done?.(); }).catch(() => {}); };
  return (format, stored, hint) => {
    let one = kept.get(format);
    if (!one) kept.set(format, (one = { value: false, unsaved: false }));
    if (!one.unsaved) one.value = stored === true;
    return {
      get: () => one.value,
      set(next) {
        one.value = next;
        one.unsaved = true;
        send({ format, tucked: next }, () => { if (one.value === next) one.unsaved = false; });
      },
      hint() {
        if (told || hint !== true) return false;
        told = true;
        send({ format, hinted: true });
        return true;
      },
    };
  };
}
