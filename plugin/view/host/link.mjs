// 模块现在是哪个纪元（docs/module-api.md 第 3 节），页面这头只在这里认；一份文件一个。只有快照能换纪元。
// 只听、不拦：事件照旧直接交给各项能力。跟着它走的是 keep-up.mjs。

/**
 * 回答 { take(event), on(listener) }：
 * - take：db.mjs 报的事件喂进来。接在上面的每一项都可以喂，同一个事件只算一次。
 * - on：listener('turn') 换了纪元，路上的回答都不算数了；listener('again') 又取了一份快照，或断了又连上，中间可能漏了。回答注销函数。
 */
export function createLink() {
  let epoch;
  let lost = false;
  const past = new Set(); // 离开过的纪元：晚到的旧快照不算
  const seen = new WeakSet();
  const listeners = new Set();
  const tell = (what) => {
    for (const listener of [...listeners]) listener(what);
  };
  return {
    take(event) {
      if (seen.has(event)) return;
      seen.add(event);
      if (event.type === 'connection') {
        // 头一次连上不用说：快照到连上之间的事件会补发。
        if (event.connected && lost) tell('again');
        lost = !event.connected;
      } else if (event.type === 'snapshot' && !past.has(event.epoch)) {
        const turned = event.epoch !== epoch;
        if (turned) past.add(epoch);
        epoch = event.epoch;
        tell(turned ? 'turn' : 'again');
      }
    },
    on(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
}
