// 跟上：一头变了，另一头总会追到最新。拉一份清单、把现在的值报出去都是它，不认识内容。
// - 同时只有一趟；路上又变了，回来再走一趟。后一趟总比前一趟新，用的人不用再比新旧。
// - 到时限没回答、没成的，隔 0.25～5 秒自己再来，逐次加长。
// - 换了纪元，路上那趟作废，马上另走一趟；又取了快照、断了又连上也再走（link.mjs）。

const RETRY_MS = [250, 500, 1000, 2000, 5000];
export const LIMIT_MS = 10_000;

const gone = () => Object.assign(new Error('已停止同步'), { code: 'unavailable' });

/**
 * - run(signal)：走一趟，回答交给 landed；没有要做的直接返回。作废、到时限时 signal 中止。
 * - landed(answer)：在这里又 nudge 也行；抛错算这一趟没成。
 * - lazy：没人在等（settled）就只记下落后了，不去走，也不自己再试。
 * - rests(error)：这种错不再试，等 link 说话。
 * - missed(error)：没成时说一声。
 * 回答：
 * - nudge()：变了。
 * - settled({ through })：等到跟上为止，没走过一趟也算没跟上。这一趟没成就抛（自己仍会再来）；through 为真时不抛，等到成了为止。
 * - close()：不再走，等着的都抛，一个定时器都不留。
 */
export function keepUp({ link = null, run, landed = () => {}, lazy = false, limit = LIMIT_MS, waits = RETRY_MS, rests = () => false, missed = () => {} }) {
  let behind = true;
  let going = null;
  let deadline = null;
  let retry = null;
  let misses = 0;
  let resting = false;
  let closed = false;
  let waiting = [];
  const idle = () => closed || resting || (lazy && waiting.length === 0);

  const settle = (how, value, which = () => true) => {
    const now = waiting.filter(which);
    waiting = waiting.filter((one) => !now.includes(one));
    for (const one of now) one[how](value);
  };
  const drop = () => {
    const one = going;
    going = null;
    clearTimeout(deadline);
    clearTimeout(retry);
    one?.abort();
  };
  const go = () => {
    clearTimeout(retry);
    behind = false;
    const mine = new AbortController();
    going = mine;
    deadline = setTimeout(() => mine.abort(Object.assign(new Error(`${limit / 1000} 秒没有回答`), { code: 'unavailable', unknown: true })), limit);
    // 不等 run 自己认 signal：不认的也到点就算。
    const cut = new Promise((_, reject) => mine.signal.addEventListener('abort', () => reject(mine.signal.reason), { once: true }));
    Promise.race([new Promise((done) => done(run(mine.signal))), cut])
      .then((answer) => mine === going && landed(answer))
      .then(() => {
        if (mine !== going) return;
        drop();
        misses = 0;
        if (behind) go();
        else settle('resolve');
      }, (error) => {
        if (mine !== going) return;
        drop();
        behind = true;
        resting = rests(error);
        missed(error);
        settle('reject', error, (one) => !one.through);
        if (!idle()) retry = setTimeout(go, waits[Math.min(misses, waits.length - 1)]);
        misses += 1;
      });
  };
  const nudge = () => {
    behind = true;
    if (!going && !idle()) go();
  };
  const off = link?.on((what) => {
    if (what === 'turn') drop();
    misses = 0;
    resting = false;
    nudge();
  });
  return {
    nudge,
    settled({ through = false } = {}) {
      if (closed) return Promise.reject(gone());
      if (!behind && !going) return Promise.resolve();
      return new Promise((resolve, reject) => {
        waiting.push({ resolve, reject, through });
        if (!going) go();
      });
    },
    close() {
      closed = true;
      off?.();
      drop();
      settle('reject', gone());
    },
  };
}
