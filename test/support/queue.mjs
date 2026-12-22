// 待交队列测试共用的小函数：经服务路由（人这一侧）放进队列、交出、撤回，读队列，重开环境。
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { checkLedger } from '../../plugin/lib/ledger.mjs';
import { loadLib, startEnv } from './env.mjs';
import { onElement } from './items.mjs';
import { workspaceOf } from './mock-coda.mjs';

const lib = await loadLib();

export const post = (env, path, body) => env.svc('POST', `/files/${env.id}/${path}`, body);
/** 放进队列。回答服务的回答（{ status, body }）。 */
export const enqueue = (env, threads, session = 's1') => post(env, 'queue/add', { session, threads });
export const dequeue = (env, threads, session = 's1') => post(env, 'queue/remove', { session, threads });
/** 交出：`to` 默认是 session；`threads` 不给是整个队列。 */
export const handout = (env, { session = 's1', ...rest } = {}) => post(env, 'queue/handout', { session, ...rest });
export const withdraw = (env, item, session = 's1') => post(env, 'queue/withdraw', { session, item });
export const queueState = async (env) => (await env.svc('GET', `/files/${env.id}/queue`)).body;
export const queued = async (env) => (await queueState(env)).queue.map((entry) => entry.thread);
/** 新建一条线程（经服务路由，带会话，同视图），回答线程。 */
export const draft = async (env, label = 'e3', { session = 's1', text = `改一下 ${label}` } = {}) => (await post(env, 'comments/create', { ...onElement([label], text), session })).body.thread;
export const itemsOf = async (env) => (await env.comments.items(env.id)).items;
export const itemOf = async (env, item) => (await itemsOf(env)).find((one) => one.item === item);
export const ledgerPath = (env) => join(env.state, 'files', env.id, 'comments.json');
export const ledgerOf = async (env) => JSON.parse(await readFile(ledgerPath(env), 'utf8'));
/** 磁盘上的账过校验，而且一个全新的批注存储（重开）读得回来、列得出线程和条目。 */
export async function assertReadable(env, why) {
  const stored = await ledgerOf(env);
  checkLedger(stored);
  const fresh = await reopen(env);
  const { threads } = await fresh.comments.list(fresh.id);
  const { items } = await fresh.comments.items(fresh.id);
  const queue = (await fresh.svc('GET', `/files/${fresh.id}/queue`)).body;
  await fresh.buffer.close();
  return { stored, threads, items, queue, why };
}
/** 再起一套：同一个工作目录和状态目录，批注存储是全新的（从盘上读），用完调用方自己关 buffer。 */
export async function reopen(env, { tell } = {}) {
  const threads = { s1: workspaceOf(env.workspace), s2: workspaceOf(env.workspace), s3: workspaceOf(env.workspace) };
  return startEnv({ lib, workspace: env.workspace, state: env.state, threads, tell });
}
