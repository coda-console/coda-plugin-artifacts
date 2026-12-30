// 条目测试共用的小函数：交出一条线程、按会话写白板、读条目、控制交错用的闸门。
import assert from 'node:assert/strict';
import { FILE } from './env.mjs';
import { kindOf } from './mock-coda.mjs';
import { callId } from '../../plugin/lib/letters.mjs';

export const defer = () => {
  let resolve;
  const promise = new Promise((done) => {
    resolve = done;
  });
  return { promise, resolve };
};
export const sleep = (ms) => new Promise((done) => setTimeout(done, ms));
/** 等一小会儿：已经放行的操作做完，被锁挡住的不会做完。 */
export const settle = () => sleep(60);

export const onElement = (ids, text) => ({ anchor: `#wb-${ids[0]}`, label: `Shape "${ids[0]}"`, location: { ids }, text });
/** 新建一条线程并发给 `to`（默认 s1）：回答线程。 */
export async function handOut(env, label = 'e3', to = 's1') {
  const thread = await env.comments.create(env.id, onElement([label], `改一下 ${label}`));
  await env.comments.send(env.id, thread.id, { session: 's1', to });
  return thread;
}
/** 以会话 `session` 把元素 `elem` 的文字改成 `text`（先读 hash 作 ifMatch），可带 item。 */
export async function writeText(env, text, { item, session = 's1', elem = 'e3' } = {}) {
  const { full: [doc] } = await env.call('read', { file: FILE, ids: [elem] }, session);
  return env.call('write', { file: FILE, ...(item ? { item } : {}), writes: [{ op: 'update', path: `elements/${elem}`, patch: { text }, ifMatch: doc.hash }] }, session);
}
export const report = (env, thread, result, { text = `结果 ${result}`, session = 's1' } = {}) => env.call('reply', { file: FILE, thread: typeof thread === 'string' ? thread : thread.id, text, result }, session);
export const roundsOf = async (env, thread) => (await env.comments.items(env.id)).items.filter((one) => one.thread === thread.id);
export const versionOf = async (env) => (await env.buffer.snapshot(env.id)).version;
export const versionsOf = async (env) => (await env.call('versions', { file: FILE })).versions;
/** 一笔写入（元素 elem）落成的那一条版本记录。 */
export const versionOfElement = async (env, elem) => (await versionsOf(env)).find((line) => line.elements?.ids?.includes(elem));
/** 聊天里那条字点了哪几条的名，按先后。 */
export const itemsIn = (text) => [...text.matchAll(/^\[Coda Artifacts 批注 (t-[0-9a-f]{12}#\d+)\]$/gm)].map(([, item]) => item);
/** 交到会话的每封信：{ to, call（调用编号）, items }。 */
export const lettersTold = (env) => env.mock.told.map(({ session, text, call }) => ({ to: session, call, items: itemsIn(text) }));
/** 账上（`rounds`）记着的每封信的调用编号，不重复。 */
export const callsBooked = (rounds = {}) => [...new Set(Object.values(rounds).flat().flatMap((round) => round.letters.map(({ letter, to }) => callId(letter, to))))];
/** 会话照聊天里那条做：拿编号把点到名的几条都读了（不给就是最近交出的那封）。回答它看到的全部字：聊天里的，加每一条的 pluginNote。 */
export async function learned({ mock }, { session, text } = mock.told.at(-1)) {
  const notes = [];
  const files = [...text.matchAll(/^有人在〔(.+?) · /gm)].map(([, path]) => path);
  for (const [n, item] of itemsIn(text).entries()) {
    const { thread } = await mock.invoke(kindOf('threads'), 'threads', { file: files[n], thread: item }, session);
    notes.push(...thread.messages.map((one) => one.pluginNote).filter(Boolean));
  }
  return [text, ...notes].join('\n');
}

export function assertShape(one, expected) {
  for (const [key, value] of Object.entries(expected)) assert.deepEqual(one[key], value, `${one.item ?? ''} 的 ${key}`);
}

/**
 * 按版本顺序重放：每笔「无编号」写入（版本列表里没有 item，或带 inferred）落成时，这个会话处理中的条目（此前已有归属版本的）有几条，归属就必须对得上：
 * 恰好 1 条必须推断到它，2 条以上不能归属到任何一条（要有提醒），0 条不归属。回答违反的描述（空数组为一致）。`looseElems`：无编号写入改的元素；`ended`：已经结束的条目。
 */
export function replayViolations(versions, looseElems, { ended = [] } = {}) {
  const started = [];
  const bad = [];
  for (const line of [...versions].sort((a, b) => a.version - b.version)) {
    const loose = line.elements?.ids?.some((id) => looseElems.includes(id)) && (!line.item || line.inferred);
    if (loose) {
      const processing = started.filter((item) => !ended.includes(item));
      if (processing.length === 1 && (line.item !== processing[0] || !line.inferred)) bad.push(`版本 ${line.version}：处理中只有 ${processing[0]}，应推断到它，实际 ${line.item ?? '不归属'}`);
      if (processing.length >= 2 && line.item) bad.push(`版本 ${line.version}：处理中有 ${processing.length} 条（${processing}），不能归属到 ${line.item}`);
      if (processing.length === 0 && line.item) bad.push(`版本 ${line.version}：没有处理中的条目，却归到 ${line.item}`);
    }
    if (line.item && !line.inferred && !started.includes(line.item)) started.push(line.item);
  }
  return bad;
}
