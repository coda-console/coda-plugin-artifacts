// 「当场开始」的测试共用的：起一套有假后端的环境、再起一套（同一个后端、同一份盘）、看账上和投递记录里怎么写。
import { cp, rm } from 'node:fs/promises';
import { baselineEnv } from './baseline.mjs';
import { loadLib, startEnv } from './env.mjs';
import { workspaceOf } from './mock-coda.mjs';
import { platform } from './platform.mjs';
import { ledgerOf, post } from './queue.mjs';

const lib = await loadLib();

/**
 * `waits`：再叫之前每次说要等多久（不真等；`pause` 给了用它的，null 是真等）。`sessions`：会话记录，默认 s1～s3 都没归档。
 * `limit()`：一次交出到点的信号，默认一直不到点；null 是产品自己的钟。
 */
export async function startable(t, { answers, listing, sessions, tell, renamed, answerMs = 40, pause, limit = () => new AbortController().signal } = {}) {
  const world = platform({ answers, listing });
  const waits = [];
  // 每个进程一份：停了的那个再也叫不出去、等不醒，免得它在重启以后还接着往下做。
  let current;
  const process = () => {
    const one = { stopped: false };
    current = one;
    return {
      tell: async (...args) => (one.stopped ? new Promise(() => {}) : tell ? tell(...args) : { told: true }),
      platform: { query: (...args) => (one.stopped ? new Promise(() => {}) : world.query(...args)), call: (...args) => (one.stopped ? new Promise(() => {}) : world.call(...args)) },
      limit,
      pause: pause !== undefined ? pause : (ms) => {
        waits.push(ms);
        return new Promise((resolve) => { setImmediate(() => one.stopped || resolve()); });
      },
    };
  };
  const env = await baselineEnv(t, { sessions, answerMs, renamed, ...process() });
  const all = [env];
  /** 模块重启：停的那一刻的盘、同一个后端，内存里的全没了。旧的那个从此什么都不算数。 */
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
    last.letters = last.mock.told.slice(); // 停了以后的不算
    const next = await startEnv({ lib, workspace: env.workspace, state, threads: Object.fromEntries(['s1', 's2', 's3'].map((id) => [id, workspaceOf(env.workspace)])), sessions, answerMs, renamed, ...process() });
    all.push(next);
    // 先关再删；停掉的那个手上没做完的可能还在写，删不动就再试。
    t.after(async () => {
      await next.buffer.close().catch(() => {});
      await rm(state, { recursive: true, force: true, maxRetries: 5 });
    });
    return next;
  };
  /** 留过的话，几个进程的按先后。 */
  const told = () => all.flatMap((one) => (one.letters ?? one.mock.told).map((each) => each.text));
  return Object.assign(env, { world, waits, restart, told });
}
export const archivedSessions = (...ids) => ['s1', 's2', 's3'].map((id) => ({ id, spec: { project: 'project-1' }, status: { title: `会话 ${id}`, archived: ids.includes(id) } }));
/** 「发给助手」（写下就发、单独点、再试一次都走这里）。 */
export const send = (env, thread, { session = 's1', ...more } = {}) => post(env, 'comments/send', { thread: thread.id ?? thread, session, ...more });
export const rowsOf = async (env) => (await env.svc('GET', `/files/${env.id}/deliveries`)).body.threads;
/** 账上这条的每一封信怎么交的。 */
export const howsOf = async (env, thread) => ((await ledgerOf(env).catch(() => ({}))).rounds?.[thread.id] ?? []).flatMap((round) => round.letters.map((letter) => letter.how));
