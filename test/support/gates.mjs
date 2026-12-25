// 替身扣住请求的闸，几个替身共用（adopt-page.mjs、tune-page.mjs、view-adopt.test.mjs）。
// - 请求一到就认好自己的闸，回答回来时等的还是它：这中间又挂了一个（同一个地址只留最新的），不归它管。
//   不然先到的那笔会去等后挂的闸，而后一个闸要等先到的那笔完了才放，两边互相等，永远不完。
// - 到的时候没有闸，回答回来时再看一眼：请求在路上才挂的闸也扣得住它的回答。
// - 扣着的时候听中止，和真的 fetch 一样：页面自己的时限照常管用。
/** `matches(地址, 挂闸时给的)`：这个闸管不管这个请求。 */
export function gates(matches) {
  const held = new Map();
  const at = (path) => [...held].find(([what]) => matches(path, what))?.[1];
  const pass = (gate, signal) => {
    if (!gate || !signal) return gate?.promise;
    return new Promise((resolve, reject) => {
      const stop = () => reject(signal.reason);
      if (signal.aborted) return stop();
      signal.addEventListener('abort', stop, { once: true });
      gate.promise.then(() => (signal.removeEventListener('abort', stop), resolve()));
    });
  };
  return {
    /**
     * 挂一个闸，回答放行的函数。`before`：扣在到模块之前，放行时才去问；`skip`：头几个照常放过去。
     * 放行函数的 `reached` 在头一个被扣的请求到了时兑现。
     */
    hold(what, { before = false, skip = 0 } = {}) {
      const reached = Promise.withResolvers();
      const gate = { ...Promise.withResolvers(), before, skip, arrived: reached.resolve };
      held.set(what, gate);
      return Object.assign(() => {
        if (held.get(what) === gate) held.delete(what);
        gate.resolve();
      }, { reached: reached.promise });
    },
    /** 请求到了。回答 { before()：交给模块之前等，after()：回答交出去之前等 }。 */
    arrive(path, signal) {
      let own = at(path);
      if (own && own.skip > 0) own = ((own.skip -= 1), undefined);
      own?.arrived();
      return {
        before: () => (own?.before ? pass(own, signal) : undefined),
        after: () => pass(own ?? at(path), signal),
      };
    },
    /** 全放开。 */
    open() {
      for (const gate of held.values()) gate.resolve();
      held.clear();
    },
  };
}
