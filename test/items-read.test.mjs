// 「它读到了」：收信的会话头一次读这一条的时刻，记在这一轮的账上（docs/module-api.md 第 10 节「条目」的 `read`）。
import assert from 'node:assert/strict';
import test from 'node:test';
import { baselineEnv } from './support/baseline.mjs';
import { FILE } from './support/env.mjs';
import { failRename } from './support/faults.mjs';
import { defer, report, writeText } from './support/items.mjs';
import { draft, enqueue, handout, itemOf, ledgerOf, ledgerPath, reopen, withdraw } from './support/queue.mjs';

const read = (env, thread, session = 's1') => env.call('threads', { file: FILE, thread }, session);
const readAt = async (env, item) => (await itemOf(env, item)).readAt;
async function deliver(env, ids, to = 's1') {
  await enqueue(env, ids);
  return (await handout(env, { to })).body;
}
/** 推给页面的「批注变了」，从叫它的这一刻数起。 */
function pushes(env) {
  const seen = [];
  const { publish } = env.buffer;
  env.buffer.publish = (id, event) => {
    seen.push(event.type);
    return publish.call(env.buffer, id, event);
  };
  return seen;
}

test('读到了：收信的会话头一次读记下时刻、告诉页面；再读不改、不写盘；状态不动，重开还在', async (t) => {
  const env = await baselineEnv(t);
  const a = await draft(env, 'e3');
  await deliver(env, [a.id]);
  const item = `${a.id}#1`;
  assert.equal(await readAt(env, item), null, '交到了、没读过');
  assert.ok(!('read' in (await ledgerOf(env)).rounds[a.id][0]));
  const events = pushes(env);
  const answer = await read(env, item);
  const first = await readAt(env, item);
  assert.ok(Date.parse(first) >= Date.parse((await itemOf(env, item)).sentAt));
  assert.deepEqual(events, ['comments'], '推一次「批注变了」');
  assert.equal((await itemOf(env, item)).state, 'delivered', '读不算开始处理');
  assert.ok(!JSON.stringify(answer).includes(first), '助手的回答不带它');
  const { rev } = await ledgerOf(env);
  assert.deepEqual(await read(env, item), answer);
  assert.deepEqual([await readAt(env, item), (await ledgerOf(env)).rev, events.length], [first, rev, 1]);
  const again = await reopen(env);
  t.after(() => again.buffer.close().catch(() => {}));
  assert.equal(await readAt(again, item), first);
});

test('读到了：别的会话读、列全部、撤回了的一轮不记；只给线程编号算现在这一轮，给旧编号记在旧的一轮', async (t) => {
  const env = await baselineEnv(t);
  const a = await draft(env, 'e3');
  await deliver(env, [a.id]);
  await read(env, `${a.id}#1`, 's2');
  await read(env, a.id, 's2');
  await env.call('threads', { file: FILE });
  assert.equal(await readAt(env, `${a.id}#1`), null);
  await withdraw(env, `${a.id}#1`);
  await read(env, `${a.id}#1`);
  await read(env, a.id);
  assert.equal(await readAt(env, `${a.id}#1`), null, '撤回了的不记');
  await deliver(env, [a.id]);
  await writeText(env, '改过', { item: `${a.id}#2` });
  await report(env, `${a.id}#2`, 'done');
  await env.comments.reply(env.id, a.id, '再大一点');
  await deliver(env, [a.id]);
  await read(env, a.id);
  const third = await readAt(env, `${a.id}#3`);
  assert.ok(third, '线程编号：现在这一轮');
  assert.equal(await readAt(env, `${a.id}#2`), null, '新一轮从没读过算起，旧的也不跟着记');
  await read(env, `${a.id}#2`);
  assert.ok(await readAt(env, `${a.id}#2`));
  assert.equal(await readAt(env, `${a.id}#3`), third);
  await assert.doesNotReject(read(env, `${a.id}#9`), '没有这一轮：照样回答');
});

test('读到了：同一轮又发一封，记的还是头一次；后来那封的收件人也算收过信', async (t) => {
  const env = await baselineEnv(t);
  const a = await draft(env, 'e3');
  await deliver(env, [a.id], 's1');
  await deliver(env, [a.id], 's2');
  await read(env, a.id, 's2');
  const first = await readAt(env, `${a.id}#1`);
  assert.ok(first);
  await deliver(env, [a.id], 's3');
  await read(env, a.id, 's3');
  assert.equal(await readAt(env, `${a.id}#1`), first);
});

for (const by of ['条目编号', '线程编号']) {
  test(`读到了：信到了、账还没落就来读（给${by}），落账时一起记；别的会话这时读的不算`, async (t) => {
    const release = defer();
    const entered = defer();
    const env = await baselineEnv(t, { tell: async () => {
      entered.resolve();
      await release.promise;
      return { told: true };
    } });
    const [a, b] = [await draft(env, 'e3'), await draft(env, 'e4')];
    const handing = deliver(env, [a.id, b.id]);
    await entered.promise;
    await read(env, `${a.id}#1`, 's2');
    await read(env, by === '条目编号' ? `${a.id}#1` : a.id);
    await read(env, by === '条目编号' ? `${b.id}#1` : b.id, 's2');
    release.resolve();
    await handing;
    const one = await itemOf(env, `${a.id}#1`);
    assert.ok(one.readAt >= one.sentAt);
    assert.equal(await readAt(env, `${b.id}#1`), null);
  });
}

test('读到了：账写不进，照样回答；写得进了再读，补上', async (t) => {
  const env = await baselineEnv(t);
  const a = await draft(env, 'e3');
  await deliver(env, [a.id]);
  const { warn } = console;
  const warned = [];
  console.warn = (line) => warned.push(line);
  const fixed = failRename(ledgerPath(env));
  try {
    assert.equal((await read(env, `${a.id}#1`)).thread.id, a.id);
  } finally {
    fixed();
    console.warn = warn;
  }
  assert.ok(warned.some((line) => /没记进账/.test(line)));
  assert.equal(await readAt(env, `${a.id}#1`), null);
  await read(env, `${a.id}#1`);
  assert.ok(await readAt(env, `${a.id}#1`));
});
