// 测试台里会话的轮次：模块用 coda.watch('threads') 知道哪个会话在跑哪一轮。`end()`：这一轮结束，接着下一轮；`rest()`：这一轮结束就停着，再 `end()` 才开下一轮。
export function mockTurns(session) {
  const watchers = new Set();
  let turn = 1;
  let resting = false;
  const event = (type) => ({ type, id: session, object: { id: session, turn: resting ? null : `turn-${turn}` } });
  const say = () => { for (const listener of watchers) listener(event('MODIFIED')); };
  return {
    get id() { return `turn-${turn}`; },
    async watch(collection, listener) {
      watchers.add(listener);
      listener(event('ADDED'));
      return { dispose: async () => void watchers.delete(listener) };
    },
    end() {
      turn += 1;
      resting = false;
      say();
    },
    rest() {
      resting = true;
      say();
    },
    get resting() { return resting; },
  };
}
