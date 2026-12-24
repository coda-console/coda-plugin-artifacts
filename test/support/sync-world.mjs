// 同步核心的测试场地：虚拟的钟、假编辑器、假服务端和会丢包、迟到、断线、重启的网络。全按种子走，没有真实等待。
import assert from 'node:assert/strict';
import { createSync, fromEditor, toEditor } from '../../plugin/lib/text/sync.mjs';

export const tick = () => new Promise((resolve) => setImmediate(resolve));

export function virtualClock() {
  let now = 0;
  let ids = 0;
  const queue = new Map();
  const first = () => [...queue.values()].sort((a, b) => a.at - b.at || a.id - b.id)[0];
  return {
    now: () => now,
    setTimeout(fn, ms) {
      ids += 1;
      queue.set(ids, { id: ids, at: now + Math.max(0, Math.round(ms)), fn });
      return ids;
    },
    clearTimeout: (id) => void queue.delete(id),
    size: () => queue.size,
    /** 按时间顺序跑到 `until`（含）。`busy` 在每个事件之后等网络那头的异步收完。 */
    async run(until = Infinity, busy = async () => {}) {
      for (let next = first(), steps = 0; next && next.at <= until; next = first(), steps += 1) {
        assert.ok(steps < 20_000, '定时器停不下来');
        queue.delete(next.id);
        now = next.at;
        next.fn();
        await busy();
        await tick();
      }
      if (until !== Infinity) now = until;
    },
  };
}

/** 只认 \n 的编辑器。组字时被套远端改动算失败。 */
export function fakeEditor(raw) {
  let text = toEditor(raw);
  let composing = false;
  const log = [];
  return {
    text: () => text,
    composing: () => composing,
    setComposing: (value) => void (composing = value),
    apply(changes, meta) {
      assert.equal(composing, false, '组字中不能套远端改动');
      for (let i = 1; i < changes.length; i += 1) assert.ok(changes[i - 1].to <= changes[i].from, '改动要从前到后、不重叠');
      for (const change of [...changes].reverse()) text = text.slice(0, change.from) + change.insert + text.slice(change.to);
      log.push({ changes, meta });
    },
    replace(from, to, insert) {
      text = text.slice(0, from) + insert + text.slice(to);
    },
    log,
  };
}

/** 服务端：整份文字、哈希（直接拿文字当哈希）、序号、纪元、writeId 回执。`publish` 把变化推给事件流。
 * 和缓冲层一样：改了文字的写把编号记进版本记录，重启后同一编号回现在的样子并带 recorded；`forget` 为真时记录也丢了。 */
export function fakeServer(initial) {
  let text = initial;
  let seq = 0;
  let epochs = 1;
  const receipts = new Map();
  const logged = new Set(); // 版本记录里的写入编号
  const server = {
    publish: () => {},
    now: () => ({ text, hash: text, seq, epoch: `e${epochs}` }),
    commit(next, actor, origin = null) {
      if (next === text) return;
      text = next;
      seq += 1;
      server.publish({ ...server.now(), actor, origin });
    },
    write({ text: next, ifMatch, writeId, origin }) {
      if (receipts.has(writeId)) return receipts.get(writeId);
      if (logged.has(writeId)) return { ...server.now(), recorded: true };
      if (ifMatch !== text) throw Object.assign(new Error('conflict'), { code: 'conflict' });
      if (next !== text) logged.add(writeId);
      server.commit(next, 'person', origin);
      const receipt = server.now();
      receipts.set(writeId, receipt);
      return receipt;
    },
    restart({ forget = false } = {}) {
      epochs += 1;
      seq = 0;
      receipts.clear();
      if (forget) logged.clear();
    },
  };
  return server;
}

/**
 * 一页视图和一个服务端之间的网络。`makeEditor(raw, clock)`：换掉假编辑器。`chance`：{ lostRequest, lostResponse }。事件按发出顺序到，断线期间的丢掉，重连后交一份快照。
 * 回答 { sync, editor, clock, server, stats, disconnect(ms), restart() }。
 */
export function world({ raw, rng, chance = {}, delay = 300, options = {}, makeEditor = fakeEditor }) {
  const clock = virtualClock();
  const server = fakeServer(raw);
  const editor = makeEditor(raw, clock);
  const stats = { writes: 0, snapshots: 0, published: 0, conflicts: new Map() };
  const origin = 'page';
  let online = true;
  let lastEvent = 0;
  const wait = () => (rng ? rng.int(delay) : 0);
  const later = (ms, fn) => clock.setTimeout(fn, ms);
  const network = () => new Error('网络断了');
  const transport = {
    write: ({ text, ifMatch, writeId }) => new Promise((resolve, reject) => {
      stats.writes += 1;
      later(wait(), () => {
        if (rng && rng.next() < (chance.lostRequest ?? 0)) return void later(wait(), () => reject(network()));
        let receipt;
        try {
          receipt = server.write({ text, ifMatch, writeId, origin });
        } catch (error) {
          return void later(wait(), () => reject(error));
        }
        const lost = rng && rng.next() < (chance.lostResponse ?? 0);
        later(wait(), () => (lost ? reject(network()) : resolve(receipt)));
      });
    }),
    snapshot: () => new Promise((resolve, reject) => {
      stats.snapshots += 1;
      later(wait(), () => {
        if (rng && rng.next() < (chance.lostRequest ?? 0)) return void reject(network());
        const now = server.now();
        later(wait(), () => resolve(now));
      });
    }),
  };
  const sync = createSync({
    editor, transport, clock, origin, initial: server.now(), ...options,
    onChange: (state) => {
      for (const one of state.conflicts) stats.conflicts.set(one.id, one);
    },
  });
  const deliver = (message) => {
    lastEvent = Math.max(lastEvent + 1, clock.now() + wait());
    later(lastEvent - clock.now(), () => sync.remote(message));
  };
  server.publish = (event) => {
    stats.published += 1;
    if (online) deliver(event);
  };
  const reconnect = () => {
    online = true;
    deliver(server.now());
  };
  return {
    sync, editor, clock, server, stats,
    disconnect(ms) {
      if (!online) return;
      online = false;
      later(ms, reconnect);
    },
    restart() {
      server.restart();
      if (online) reconnect();
    },
  };
}

/** 服务端那边的改动（助手、外部程序）：在现在的文字上改，没改到的行连换行符照旧。 */
export const serverEdit = (server, actor, change) => {
  const { text } = server.now();
  server.commit(fromEditor(text, change(toEditor(text))), actor);
};
