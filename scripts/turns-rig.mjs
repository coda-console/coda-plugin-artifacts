// 测试台里会话的轮次：模块用 coda.watch('threads') 知道哪个会话在跑哪一轮。`end()`：这一轮结束，接着下一轮。
export function mockTurns(session) {
  const watchers = new Set();
  let turn = 1;
  const event = (type) => ({ type, id: session, object: { id: session, turn: `turn-${turn}` } });
  return {
    get id() { return `turn-${turn}`; },
    async watch(collection, listener) {
      watchers.add(listener);
      listener(event('ADDED'));
      return { dispose: async () => void watchers.delete(listener) };
    },
    end() {
      turn += 1;
      for (const listener of watchers) listener(event('MODIFIED'));
    },
  };
}
