// 「当场开始」的测试共用的：起一套有假平台的环境、再起一套（同一个平台、同一份盘）、看账上和投递记录里怎么写。
import { cp, rm } from 'node:fs/promises';
import { baselineEnv } from './baseline.mjs';
import { loadLib, startEnv } from './env.mjs';
import { workspaceOf } from './mock-coda.mjs';
import { platform } from './platform.mjs';
import { ledgerOf, post } from './queue.mjs';

const lib = await loadLib();

/**
 * `answers`、`archived`：假平台怎么答（platform.mjs）。`sessions`：会话记录，默认 s1～s3 都没归档；归档没有，不给 `archived` 就照这份（随时可以改）。
 * `limit()`：一次交出到点的信号，默认一直不到点（平台说了不会再答的那一次照样停，见 mock-coda.mjs）；null 是产品自己的钟。`clock`：看它开始没有的钟（handClock）。
 */
export async function startable(t, { answers, sessions, archived = (id) => Boolean(sessions?.find?.((one) => one.id === id)?.status.archived), limit = () => new AbortController().signal, clock } = {}) {
  const world = platform({ answers, archived });
  // 每个进程一份：停了的那个再也叫不出去，免得它在重启以后还接着往下做。
  let current;
  const process = () => {
    const one = { stopped: false };
    current = one;
    return { platform: { call: (...args) => (one.stopped ? new Promise(() => {}) : world.call(...args)) }, limit, clock };
  };
  /** 会话的轮次变了，说给现在这个进程；新起的先听一遍现在的。 */
  const listen = (mock) => {
    world.onTurn = (session, turn) => mock.turn(session, turn);
    for (const [session, turn] of world.running) mock.turn(session, turn);
  };
  const env = await baselineEnv(t, { sessions, ...process() });
  listen(env.mock);
  const all = [env];
  /** 模块重启：停的那一刻的盘、同一个平台，内存里的全没了。旧的那个从此什么都不算数。 */
  const restart = async () => {
    current.stopped = true;
    // 从停的那一刻的盘接着走：停掉的那个手上还有没做完的，只会写到旧的那份里。
    const last = all.at(-1);
    const state = `${env.state}-${all.length}`;
    // 拷着的时候它正好删掉一个文件（交到了的信），重拷一遍。
    for (let left = 20; ; left -= 1) {
      try {
        await cp(last.state, state, { recursive: true, filter: (name) => !name.endsWith('.tmp') });
        break;
      } catch (error) {
        if (error.code !== 'ENOENT' || left === 0) throw error;
        await rm(state, { recursive: true, force: true });
      }
    }
    const next = await startEnv({ lib, workspace: env.workspace, state, threads: Object.fromEntries(['s1', 's2', 's3'].map((id) => [id, workspaceOf(env.workspace)])), sessions, ...process() });
    listen(next.mock);
    all.push(next);
    // 先关再删；停掉的那个手上没做完的可能还在写，删不动就再试。
    t.after(async () => {
      await next.buffer.close().catch(() => {});
      await rm(state, { recursive: true, force: true, maxRetries: 5 });
    });
    return next;
  };
  return Object.assign(env, { world, restart });
}
/** 拨一下才走的钟：`tick(ms)` 往前走，到了的定时器照先后响。 */
export function handClock() {
  let time = 1_000_000;
  const timers = new Set();
  return {
    now: () => time,
    after(ms, run) {
      const one = { at: time + ms, run };
      timers.add(one);
      return () => timers.delete(one);
    },
    tick(ms) {
      const until = time + ms;
      for (;;) {
        const next = [...timers].filter((one) => one.at <= until).sort((a, b) => a.at - b.at)[0];
        if (!next) break;
        timers.delete(next);
        time = next.at;
        next.run();
      }
      time = until;
    },
    get waiting() { return timers.size; },
  };
}
export const archivedSessions = (...ids) => ['s1', 's2', 's3'].map((id) => ({ id, spec: { project: 'project-1' }, status: { title: `会话 ${id}`, archived: ids.includes(id) } }));
/** 「发给助手」（写下就发、单独点、再试一次都走这里）。 */
export const send = (env, thread, { session = 's1', ...more } = {}) => post(env, 'comments/send', { thread: thread.id ?? thread, session, ...more });
export const rowsOf = async (env) => (await env.svc('GET', `/files/${env.id}/deliveries`)).body.threads;
/** 账上这条的每一封信怎么交的。 */
export const howsOf = async (env, thread) => ((await ledgerOf(env).catch(() => ({}))).rounds?.[thread.id] ?? []).flatMap((round) => round.letters.map((letter) => letter.how));
