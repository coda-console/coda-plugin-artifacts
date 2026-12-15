// 服务回答的 HTTP 状态取错误码表（plugin/lib/errors.mjs 的 ERRORS），不另留一张。
import assert from 'node:assert/strict';
import test from 'node:test';
import { createBuffer } from '../plugin/lib/buffer.mjs';
import { MAX_ASK_BYTES, createComments } from '../plugin/lib/comments.mjs';
import { BufferError, ERRORS } from '../plugin/lib/errors.mjs';
import { failure, filesHandler } from '../plugin/lib/service.mjs';
import { request, setup } from './support/mock-coda.mjs';

test('每个经服务回答的错误码都答表里的状态；不经服务的码和不认识的错误答 500', async () => {
  for (const [code, { http }] of Object.entries(ERRORS)) {
    const response = failure(new BufferError(code, code));
    assert.equal(response.status, http ?? 500, code);
    assert.equal((await response.json()).error.code, code);
  }
  assert.equal(failure(new Error('意外')).status, 500);
});

test('服务路由：too_large 答 413，missing_document 答 404', async (t) => {
  const env = await setup();
  const buffer = createBuffer({ host: env.mock.host, state: env.state, writeDelayMs: 60_000, idleMs: 60_000, heartbeatMs: 60_000, watchDelayMs: 20 });
  t.after(() => buffer.close());
  const comments = createComments({ host: env.mock.host, state: env.state, buffer });
  const handler = filesHandler(buffer, comments, env.state);
  const { id } = await buffer.open({ session: 's1', path: 'board.board.json' });
  const big = await request(handler, 'POST', `/files/${id}/ask`, { session: 's1', request: { text: '看看', context: 'x'.repeat(MAX_ASK_BYTES) } });
  assert.deepEqual([big.status, (await big.json()).error.code], [413, 'too_large']);
  await buffer.write(id, [{ op: 'delete', path: 'elements/e8' }], { actor: 'agent' });
  const gone = await request(handler, 'POST', `/files/${id}/write`, { writes: [{ op: 'update', path: 'elements/e8', patch: { text: '还在改' } }] });
  assert.deepEqual([gone.status, (await gone.json()).error.code], [404, 'missing_document']);
});
