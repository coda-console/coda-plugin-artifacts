// 假钟：`pass(ms)` 往前走，到点的依次叫，每叫一个之前等已经排上的异步都做完。`left()`：还挂着几个。
export function ticking(start = 1_000_000) {
  let now = start;
  const timers = new Set();
  const settle = async () => {
    for (let n = 0; n < 4; n += 1) await new Promise((done) => setImmediate(done));
  };
  const clock = {
    now: () => now,
    setTimeout(callback, ms) {
      const timer = { at: now + ms, callback };
      timers.add(timer);
      return timer;
    },
    clearTimeout: (timer) => void timers.delete(timer),
  };
  return {
    clock,
    settle,
    left: () => timers.size,
    async pass(ms) {
      const end = now + ms;
      for (;;) {
        await settle();
        const due = [...timers].filter(({ at }) => at <= end).sort((a, b) => a.at - b.at)[0];
        if (!due) break;
        timers.delete(due);
        now = Math.max(now, due.at);
        due.callback();
      }
      now = end;
    },
  };
}
