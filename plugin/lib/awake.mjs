// 交到了的话，那个会话开始做了没有（docs/module-api.md 第 10 节「它还没开始」）。收下不等于开始：升级以前就开着、人还没再说过话的会话会收下、不动，也不报错，
// 事先问不出来，只能事后看。纯逻辑：不碰盘，时钟和定时器传进来；会话在不在跑由 turn() 喂（tools.mjs 听的那份名单），一次都没喂过就从不说「没开始」。
//
// 只看这一次模块活着期间头一次叫的：从叫的那一刻数起，不从听到回答算——开始可能比回答先到。以前就叫过、说不准的，那时开没开始已经不知道了，不看。

/** 收下以后、上一轮结束以后，都过了这么久还没动静，才算没开始。 */
export const START_WITHIN_MS = 8000;
const MOST = 200; // 最多看着这么多封，再多丢最早的：丢了的不说

const afterMs = (ms, run) => {
  const timer = setTimeout(run, ms);
  timer.unref?.();
  return () => clearTimeout(timer);
};

/**
 * `changed(文件编号)`：那份文件里有一封「没开始」变了（成了，或者不是了）。
 * 一封信由编号和收信的会话认：`{ id（文件编号）, letter, to }`；`threads` 是里头的几条批注。
 */
export function createAwake({ now = Date.now, after = afterMs, changed = () => {} } = {}) {
  const sessions = new Map(); // 会话 → { turn（正在跑的，没在跑是 null）, opened（开过几轮）, ended（上一轮什么时候结束，没见过是 -Infinity） }；不在名单里的没有
  const letters = new Map(); // 编号＋会话 → { id, to, threads, opened（叫的那一刻它开过几轮）, taken（什么时候收下的，还没收下是 null）, asleep, stop }
  const keyOf = ({ letter, to }) => `${letter} ${to}`;
  const openedBy = (to) => sessions.get(to)?.opened ?? 0;

  const drop = (key) => {
    const one = letters.get(key);
    if (!one) return;
    letters.delete(key);
    one.stop?.();
    if (one.asleep) changed(one.id);
  };
  /** 照现在知道的重算一封：开始了的不再看它；还没到时候的定个钟再来。 */
  const look = (key) => {
    const one = letters.get(key);
    if (!one) return;
    one.stop?.();
    one.stop = undefined;
    if (openedBy(one.to) !== one.opened) return drop(key);
    const session = sessions.get(one.to);
    const waits = one.taken !== null && session !== undefined && session.turn === null;
    const left = waits ? Math.max(one.taken, session.ended) + START_WITHIN_MS - now() : 0;
    if (waits && left > 0) one.stop = after(left, () => look(key));
    const asleep = waits && left <= 0;
    if (asleep === one.asleep) return;
    one.asleep = asleep;
    changed(one.id);
  };
  return {
    /** 会话 `to` 的轮次变了：`turn` 是正在跑的那一轮，没在跑是 null，从名单里没了是 undefined。 */
    turn(to, turn) {
      const was = sessions.get(to);
      if (turn === undefined) sessions.delete(to);
      else {
        sessions.set(to, {
          turn,
          opened: (was?.opened ?? 0) + (turn !== null && turn !== was?.turn ? 1 : 0),
          ended: turn === null && was?.turn !== null ? now() : was?.ended ?? -Infinity,
        });
      }
      for (const [key, one] of [...letters]) if (one.to === to) look(key);
    },
    /** 头一次叫：在叫之前说。 */
    called({ id, letter, to, threads = [] }) {
      const key = keyOf({ letter, to });
      if (letters.has(key)) return;
      if (letters.size >= MOST) drop(letters.keys().next().value);
      letters.set(key, { id, to, threads, opened: openedBy(to), taken: null, asleep: false });
    },
    /** 听到收下了。没说过「头一次叫」的不看。 */
    taken({ letter, to }) {
      const key = keyOf({ letter, to });
      const one = letters.get(key);
      if (!one || one.taken !== null) return;
      one.taken = now();
      look(key);
    },
    /** 一定没收，不用看了。 */
    over: ({ letter, to }) => drop(keyOf({ letter, to })),
    /** 会话 `to` 拿着这一条批注来了：装着它的几封都开始了。 */
    came(id, thread, to) {
      for (const [key, one] of [...letters]) if (one.id === id && one.to === to && one.threads.includes(thread)) drop(key);
    },
    /** 这一封还没开始。 */
    asleep: ({ letter, to }) => letters.get(keyOf({ letter, to }))?.asleep === true,
    close() {
      for (const one of letters.values()) one.stop?.();
      letters.clear();
    },
  };
}
