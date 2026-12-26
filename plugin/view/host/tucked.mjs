// 人有没有把外框整套收起：打开文件时模块一起交来，人收起、展开时记回去。记不上不提示，这一页里照用。
// 旧的不许盖掉新的：
// - 每收、放一次带上这一页的编号和往上加的序号（page、turn），模块按它丢掉晚到的旧的一次（lib/tucked.mjs）：等到时限不等了的那次，可能还在路上。
// - 记上了几次只看最新那次的回执；打开的回答是问出去那一刻的样子，那时还有没记上的、问出去以后人又动过的，都以这一页的为准。
import { call } from './service.mjs';

const SAVE_MS = 10_000; // 记一次最多等这么久；没有回答的不拦着后面的
const nameOf = () => `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 12)}`;

/**
 * `save({ format, tucked, page, turn })`、`save({ format, hinted: true })` 记到模块（不给就走 /tucked，`limit` 是单次时限）；`page` 是这一页的编号。
 * 回答 `of(format, stored, hint, asked)`：给编辑器的能力 `{ get, set, hint }`，`stored`、`hint` 是这次打开时模块交来的，
 * `asked` 是问出去时 `of.asking(format)` 的回答（不给就当刚问的）。
 */
export function tuckedStore({ limit = SAVE_MS, save = (body) => call('files/tucked', body, { limit }), page = nameOf() } = {}) {
  const kept = new Map(); // 格式 → { value, turn（最后收放的是第几次）, saved（模块记到第几次） }
  let turn = 0;
  let chain = Promise.resolve();
  let told = false; // 这一页里说过「点空白处就回来」了。
  // 一个接一个记：后记的不会被先发的盖掉。
  const send = (body, done) => { chain = chain.then(async () => { await save(body); done?.(); }).catch(() => {}); };
  const entry = (format) => {
    if (!kept.has(format)) kept.set(format, { value: false, turn: 0, saved: 0 });
    return kept.get(format);
  };
  const asking = (format) => entry(format).saved;
  const of = (format, stored, hint, asked = asking(format)) => {
    const one = entry(format);
    if (one.turn <= asked) one.value = stored === true;
    return {
      get: () => one.value,
      set(next) {
        const mine = (one.turn = turn += 1);
        one.value = next;
        send({ format, tucked: next, page, turn: mine }, () => { one.saved = mine; });
      },
      hint() {
        if (told || hint !== true) return false;
        told = true;
        send({ format, hinted: true });
        return true;
      },
    };
  };
  /** 要问模块了（打开文件的请求发出之前）：记下这时已经记上的是第几次，回答到了交给 `of`。 */
  return Object.assign(of, { asking });
}
