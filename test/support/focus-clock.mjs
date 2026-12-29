// 焦点（plugin/lib/focus.mjs）按钟走的测试共用的：假的缓冲层、假的钟，一步一步走。
import { createFocus } from '../../plugin/lib/focus.mjs';

/** 假的缓冲层和钟。`step(ms)` 往前走，到点的计时器照先后跑。 */
export function clocked(more = {}) {
  let at = 1_000_000;
  let serial = 0;
  const waiting = new Map();
  let commit = null;
  const told = [];
  const focus = createFocus({
    buffer: { publish: (id, event) => told.push([id, event]), onCommit: (listener) => ((commit = listener), () => {}) },
    now: () => at,
    timers: { setTimeout: (run, ms) => (waiting.set((serial += 1), { at: at + ms, run }), serial), clearTimeout: (key) => waiting.delete(key) },
    limits: { away: 20_000, grace: 5000, lit: 30_000 },
    ...more,
  });
  const format = { anchorPaths: ({ location }) => location.ids.map((id) => `elements/${id}`) };
  return {
    focus, told, waiting,
    now: () => at,
    change: (id, ids) => commit({ id, format, changes: ids.map((one) => ({ path: `elements/${one}`, before: { v: 0 }, after: { v: 1 } })) }),
    step(ms) {
      const until = at + ms;
      for (;;) {
        const [next] = [...waiting].filter(([, one]) => one.at <= until).sort(([a, x], [b, y]) => x.at - y.at || a - b);
        if (!next) break;
        waiting.delete(next[0]);
        at = Math.max(at, next[1].at);
        next[1].run();
      }
      at = until;
    },
  };
}
export const spot = (id) => ({ anchor: `#${id}`, label: id, location: { ids: [id] } });
