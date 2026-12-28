// 改动告知和锚点提示不认白板：用假文本适配器（test/support/text-format.mjs）的文件跑同一套机制。
// 文本没有读写白板的工具（board@1 对它报 not_board），所以告知的计算（createNotices）、视图的两个路由、artifact@1 的 thread（锚点提示）直接对文本文件用。
import assert from 'node:assert/strict';
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import test, { after } from 'node:test';
import { createBuffer } from '../plugin/lib/buffer.mjs';
import { createComments } from '../plugin/lib/comments.mjs';
import { registerFormat } from '../plugin/lib/formats/index.mjs';
import { createNotices } from '../plugin/lib/notice.mjs';
import { filesHandler } from '../plugin/lib/service.mjs';
import { registerTools } from '../plugin/lib/tools.mjs';
import { kindOf, request, setup } from './support/mock-coda.mjs';
import { TEXT_PATH, textFormat } from './support/text-format.mjs';

const OPTIONS = { writeDelayMs: 60_000, idleMs: 60_000, heartbeatMs: 60_000, watchDelayMs: 20 };
const NAME = 'notes.fake.txt';
after(registerFormat(textFormat));

async function start(t) {
  const env = await setup();
  await writeFile(join(env.workspace, NAME), '第一行\n第二行\n');
  const buffer = createBuffer({ host: env.mock.host, state: env.state, ...OPTIONS });
  t.after(() => buffer.close().catch(() => {}));
  const comments = createComments({ host: env.mock.host, state: env.state, buffer });
  await registerTools(env.mock.host, { buffer, comments });
  const id = (await buffer.open({ session: 's1', path: NAME })).id;
  const notices = createNotices({ state: env.state, buffer, comments, toolName: env.mock.host.toolName });
  const handler = filesHandler(buffer, comments, env.state);
  return {
    ...env, buffer, comments, id, notices,
    call: (operation, input, session = 's1') => env.mock.invoke(kindOf(operation), operation, input, session),
    svc: async (method, path, body) => {
      const response = await request(handler, method, path, body);
      return { status: response.status, body: await response.json() };
    },
  };
}
const set = (text) => [{ op: 'set', path: TEXT_PATH, data: { text } }];
const person = (env, session, text) => env.buffer.write(env.id, set(text), { actor: 'person', session });

test('改动告知：别人改了文本，摘要由文本适配器给（{ changed }），不出现元素和 board/meta；自己的单独列；告知之后不再说', async (t) => {
  const env = await start(t);
  assert.deepEqual(await env.notices.afterCall(env.id, { session: 's1' }), {}, '第一次碰：不告知');
  await person(env, 's2', '人改的');
  await env.buffer.write(env.id, set('助手改的'), { actor: 'agent', session: 's1' });
  const { changeNotice } = await env.notices.afterCall(env.id, { session: 's1' });
  assert.deepEqual(changeNotice.others, [{ actor: 'person', from: 2, to: 2, versions: 1, paths: 1, changed: true }], '摘要是文本适配器给的 { changed }，和通用的 paths 不撞');
  assert.deepEqual(changeNotice.mine.map(({ actor, session, from }) => [actor, session, from]), [['agent', 's1', 3]]);
  assert.equal(JSON.stringify(changeNotice).includes('elements'), false);
  assert.equal(JSON.stringify(changeNotice).includes('board/meta'), false);
  assert.deepEqual(await env.notices.afterCall(env.id, { session: 's1' }), {});
});

test('改动告知：外部程序直接改了文件、另一个助手会话改了：分组和白板一样', async (t) => {
  const env = await start(t);
  await env.notices.afterCall(env.id, { session: 's1' });
  await writeFile(join(env.workspace, NAME), '外部改的\n');
  await env.buffer.snapshot(env.id, { checkDisk: true });
  await env.buffer.write(env.id, set('另一个助手改的'), { actor: 'agent', session: 's2' });
  const { changeNotice } = await env.notices.afterCall(env.id, { session: 's1' });
  assert.deepEqual(changeNotice.others.map(({ actor, session, from }) => [actor, session, from]), [['external', undefined, 2], ['agent', 's2', 3]]);
});

test('视图的两个路由：对文本文件同样工作，改了哪些由适配器摘要', async (t) => {
  const env = await start(t);
  assert.deepEqual((await env.svc('POST', `/files/${env.id}/seen`, { session: 'v1' })).body, { since: 1, current: 1 });
  await person(env, 'v2', '别人改的');
  const { body } = await env.svc('GET', `/files/${env.id}/changes?session=v1`);
  assert.deepEqual(body, { since: 1, current: 2, others: [{ actor: 'person', session: 'v2', from: 2, to: 2, versions: 1, paths: 1, changes: [{ path: TEXT_PATH, op: 'edited' }], changed: true }] });
});

test('锚点提示：适配器的 anchorPaths 说整份文本，别人改过之后 artifact@1 的 thread 提示；一处位置没有具体文档，不提示', async (t) => {
  const env = await start(t);
  const whole = await env.comments.create(env.id, { anchor: '', label: 'Whole text', location: { whole: true }, text: '整篇再顺一顺' });
  const spot = await env.comments.create(env.id, { anchor: '#line-2', label: 'Line 2', location: { line: 2 }, text: '这一行' });
  await env.comments.send(env.id, whole.id, { session: 's1' });
  await env.comments.send(env.id, spot.id, { session: 's1' });
  await person(env, 's2', '人改了');
  const seen = await env.call('threads', { file: NAME, thread: whole.id });
  assert.deepEqual(seen.anchorNotice.changed, [{ path: TEXT_PATH, version: 2, actor: 'person', op: 'edited' }]);
  assert.deepEqual(Object.keys(await env.call('threads', { file: NAME, thread: spot.id })), ['file', 'thread']);
  // 助手自己改的文本（直接改文件那一类：这里用缓冲层写，记为 agent 和它的会话）：不提示。
  const mine = await env.comments.create(env.id, { anchor: '', label: 'Whole text', location: { whole: true }, text: '再来一条' });
  await env.comments.send(env.id, mine.id, { session: 's1' });
  await env.buffer.write(env.id, set('助手改'), { actor: 'agent', session: 's1' });
  assert.equal('anchorNotice' in await env.call('threads', { file: NAME, thread: mine.id }), false);
});

test('没有 anchorPaths 成员的适配器：没有锚点提示（可选成员）', async (t) => {
  const env = await start(t);
  const { anchorPaths, ...bare } = textFormat;
  assert.equal(typeof anchorPaths, 'function');
  const off = registerFormat({ ...bare, name: 'bare', extensions: ['.bare.txt'] });
  t.after(off);
  await writeFile(join(env.workspace, 'x.bare.txt'), 'x');
  const id = (await env.buffer.open({ session: 's1', path: 'x.bare.txt' })).id;
  const thread = await env.comments.create(id, { anchor: '', label: 'Whole', location: { whole: true }, text: 'x' });
  await env.comments.send(id, thread.id, { session: 's1' });
  await env.buffer.write(id, set('人改'), { actor: 'person', session: 's2' });
  assert.deepEqual(Object.keys(await env.call('threads', { file: 'x.bare.txt', thread: thread.id })), ['file', 'thread']);
});
