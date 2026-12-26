// 模块现在是哪个纪元（docs/module-api.md 第 3 节），页面这头只在这里认；一份文件一个。只有快照能换纪元。
// 过期的事件在这里拦下，各项能力、外壳拿到的都是现在这个纪元的，自己不用再比。跟着它走的是 keep-up.mjs。

/**
 * 回答：
 * - take(event)：db.mjs、这一页的写报来的事件喂进来，回答该往下交的几条。同一个事件谁来问、问几遍都是同样几条，所以每一项都可以自己问。
 *   - 离开过的纪元的不交；还没见过的纪元，快照来以前的也不交。
 *   - 换了纪元的那份快照带 `turned`：以前的序号、版本都不算数了。
 *   - 写成了的回执过期了也交，带 `old`：序号、版本不算，只说那一次写有结果了。
 *   - 新纪元的回执比快照先到就压着，跟在快照后面交。
 *   - 没写成的不带纪元，按出发时的认：`left` 是出发时的 `era`，之后换过纪元的带 `old`。
 * - era：AbortSignal，换纪元时中止。
 * - ahead()：有没有压着的回执（这一页写的已经进了新纪元，快照还没到）。
 * - on(listener)：listener('turn') 换了纪元，路上的回答都不算数了；listener('again') 又取了一份快照，或断了又连上，中间可能漏了。回答注销函数。
 */
export function createLink() {
  let epoch;
  let lost = false;
  let era = new AbortController();
  let early = [];
  const past = new Set(); // 离开过的纪元
  const answers = new WeakMap();
  const listeners = new Set();
  const tell = (what) => {
    for (const listener of [...listeners]) listener(what);
  };
  const old = (event) => ({ ...event, old: true });
  const sift = (event) => {
    if (event.type === 'connection') {
      // 头一次连上不用说：快照到连上之间的事件会补发。
      if (event.connected && lost) tell('again');
      lost = !event.connected;
      return [event];
    }
    const { epoch: from } = event.receipt ?? event;
    if (event.type === 'snapshot' && !past.has(from)) {
      if (from === epoch) {
        tell('again');
        return [event];
      }
      past.add(epoch);
      epoch = from;
      era.abort();
      era = new AbortController();
      const held = early.map((one) => (one.receipt.epoch === epoch ? one : old(one)));
      early = [];
      tell('turn');
      return [{ ...event, turned: true }, ...held];
    }
    if (from === undefined) return [event.left?.aborted ? old(event) : event];
    if (from === epoch) return [event];
    if (event.type !== 'write-end') return [];
    if (past.has(from) || event.left?.aborted) return [old(event)];
    early.push(event);
    return [];
  };
  return {
    take(event) {
      if (!answers.has(event)) answers.set(event, sift(event));
      return answers.get(event);
    },
    get era() {
      return era.signal;
    },
    ahead: () => early.length > 0,
    on(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
}

/** 按序号认先后（问题、标题）：比上次收下的旧就不收；换了纪元从头认。 */
export function inOrder() {
  let at = -1;
  return ({ seq, turned }) => {
    if (!turned && seq < at) return false;
    at = seq;
    return true;
  };
}
