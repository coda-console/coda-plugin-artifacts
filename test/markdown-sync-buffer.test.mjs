// 同步核心接在真的缓冲层上：409、writeId 回执、change 事件、服务重启后的纪元，都照缓冲层现在的行为走。
// 人经 POST /write 的同一条路写（actor: person），助手经 text-tools 的局部替换和整份重写，外部程序直接改文件。
import assert from 'node:assert/strict';
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import test, { after } from 'node:test';
import { createBuffer } from '../plugin/lib/buffer.mjs';
import { createComments } from '../plugin/lib/comments.mjs';
import { registerFormat } from '../plugin/lib/formats/index.mjs';
import { TEXT_PATH, markdownFormat } from '../plugin/lib/formats/markdown.mjs';
import { createTextTools } from '../plugin/lib/text-tools.mjs';
import { createSync, fromEvent, fromSnapshot, serviceTransport, toEditor } from '../plugin/lib/text/sync.mjs';
import { setup } from './support/mock-coda.mjs';
import { random } from './support/random.mjs';
import { fakeEditor, tick, virtualClock } from './support/sync-world.mjs';

const OPTIONS = { writeDelayMs: 60_000, idleMs: 60_000, heartbeatMs: 60_000, watchDelayMs: 20 };
const NAME = 'notes.md';
after(registerFormat(markdownFormat));

async function start(t, content, { rng = null, lost = 0 } = {}) {
  const env = await setup();
  const file = join(env.workspace, NAME);
  await writeFile(file, content);
  const open = () => createBuffer({ host: env.mock.host, state: env.state, ...OPTIONS });
  let buffer = open();
  const comments = () => createComments({ host: env.mock.host, state: env.state, buffer });
  let tools = createTextTools({ host: env.mock.host, buffer, comments: comments() });
  const { id } = await buffer.open({ session: 's1', path: NAME });

  const clock = virtualClock();
  const busy = new Set();
  const track = (promise) => {
    busy.add(promise);
    promise.catch(() => {}).finally(() => busy.delete(promise));
    return promise;
  };
  const stats = { writes: 0, lost: 0, conflicts: 0, rejected: 0 };
  const transport = serviceTransport({
    path: TEXT_PATH,
    session: 's1',
    origin: 'page',
    post: (body) => track((async () => {
      stats.writes += 1;
      let receipt;
      try {
        receipt = await buffer.write(id, body.writes, { actor: 'person', session: body.session, origin: body.origin, writeId: body.writeId });
      } catch (error) {
        if (error.code === 'conflict') stats.rejected += 1;
        throw error;
      }
      if (rng && rng.next() < lost) {
        stats.lost += 1;
        throw new Error('回执没回来');
      }
      return receipt;
    })()),
    get: () => track(buffer.snapshot(id)),
  });
  const editor = fakeEditor(content);
  const sync = createSync({ editor, transport, clock, origin: 'page', initial: fromSnapshot(await buffer.snapshot(id), TEXT_PATH) });
  const inbox = [];
  let position = {};
  let disconnect = () => {};
  const subscribe = async () => {
    disconnect = await buffer.connect(id, position, { send: (event) => inbox.push(event), end: () => {} });
  };
  await subscribe();
  // 事件像视图那样处理：change 直接交给同步核心，reset 重取快照。
  const deliver = async () => {
    while (inbox.length > 0) {
      const event = inbox.shift();
      if (event.type === 'reset') sync.remote(fromSnapshot(await buffer.snapshot(id), TEXT_PATH));
      const remote = fromEvent(event, TEXT_PATH);
      if (remote) {
        position = { since: event.seq, epoch: event.epoch };
        sync.remote(remote);
      }
    }
  };
  const drain = async () => {
    while (busy.size > 0) await Promise.allSettled([...busy]);
    await tick();
  };
  const run = async (ms) => {
    await drain();
    await clock.run(clock.now() + ms, drain);
  };
  t.after(async () => {
    sync.dispose();
    disconnect();
    await buffer.close().catch(() => {});
  });
  return {
    sync, editor, clock, stats, run, deliver, file,
    text: async () => (await buffer.snapshot(id)).documents[0].data.text,
    // 助手照规则来（docs/runtime.md 第 3 节）：读过之后别人改了，这次不写，重读一遍再写。
    agent: async (input) => {
      const answer = await tools.write({ file: NAME, ...input }, 's1');
      if (!answer.stale) return answer;
      await tools.read({ file: NAME }, 's1');
      return tools.write({ file: NAME, ...input }, 's1');
    },
    read: () => tools.read({ file: NAME }, 's1'),
    flush: () => buffer.close(),
    /** 服务重启：先写回文件，换一个缓冲层（新纪元，writeId 记录没了）。 */
    async restart() {
      disconnect();
      await buffer.close();
      buffer = open();
      tools = createTextTools({ host: env.mock.host, buffer, comments: comments() });
      await buffer.open({ session: 's1', path: NAME });
      await subscribe();
    },
  };
}

const type = (env, at, text) => {
  env.editor.replace(at, at, text);
  env.sync.edited();
};

test('真缓冲层：人打字时助手改别处，409 后合并重交，文件里两边都在、换行符原样', async (t) => {
  const env = await start(t, '第一段。\r\n\r\n第二段。\r\n');
  type(env, 3, '（人）');
  // 事件还没到视图，助手先改了：交上去撞 409，取快照合并再交。
  assert.equal((await env.agent({ edits: [{ old: '第二段。', new: '第二段（助手）。' }] })).written, true);
  await env.run(10_000);
  await env.deliver();
  await env.run(10_000);
  assert.equal(env.stats.rejected, 1);
  assert.equal(env.sync.state().status, 'saved');
  assert.equal(await env.text(), '第一段（人）。\r\n\r\n第二段（助手）。\r\n');
  assert.equal(env.editor.text(), toEditor(await env.text()));
  await env.flush();
  assert.equal(await readFile(env.file, 'utf8'), '第一段（人）。\r\n\r\n第二段（助手）。\r\n');
});

test('真缓冲层：回执丢了用同一个 writeId 重发，拿回原回执，只写一次', async (t) => {
  const env = await start(t, '甲\n', { rng: random(7), lost: 1 });
  type(env, 1, '乙');
  await env.run(3000);
  assert.ok(env.stats.writes >= 2, JSON.stringify(env.stats));
  assert.equal(env.stats.rejected, 0);
  assert.equal(await env.text(), '甲乙\n');
});

test('真缓冲层：写进去了、回执丢了、服务重启、人又接着打，字不重复', async (t) => {
  const env = await start(t, '开头。\n', { rng: random(8), lost: 1 });
  type(env, 2, '甲');
  await env.run(850);
  assert.equal(await env.text(), '开头甲。\n');
  await env.restart();
  type(env, 3, '乙');
  // 重启后仍然丢回执，重发的那次撞 409（新纪元不认得 writeId）。
  await env.run(20_000);
  await env.deliver();
  await env.run(20_000);
  assert.equal(env.stats.rejected, 1, '重启后重发要撞上 409');
  assert.equal(env.editor.text(), '开头甲乙。\n');
  assert.equal(await env.text(), '开头甲乙。\n');
  assert.deepEqual(env.sync.state().conflicts, []);
});

test('真缓冲层：随机交错，人改双数段，助手改单数段，回执有时丢、服务有时重启', async (t) => {
  for (let seed = 1; seed <= 6; seed += 1) {
    const rng = random(seed);
    const model = [0, 1, 2, 3].map((i) => `§${i} 起。`);
    const env = await start(t, model.join('\n\n') + '\n', { rng: random(seed + 100), lost: 0.2 });
    for (let step = 0; step < 30; step += 1) {
      const roll = rng.next();
      if (roll < 0.5) {
        const i = rng.pick([0, 2]);
        const at = env.editor.text().indexOf('。', env.editor.text().indexOf(`§${i} `));
        type(env, at, `p${step}p`);
        model[i] = model[i].replace('。', `p${step}p。`);
      } else if (roll < 0.7) {
        const i = rng.pick([1, 3]);
        const answer = await env.agent({ edits: [{ old: model[i], new: model[i].replace('。', `a${step}a。`) }] });
        assert.equal(answer.written, true, `种子 ${seed}：${JSON.stringify(answer)}`);
        model[i] = model[i].replace('。', `a${step}a。`);
      } else if (roll < 0.8) {
        const read = await env.read();
        const i = rng.pick([1, 3]);
        const next = model[i].replace('。', `r${step}r。`);
        const answer = await env.agent({ content: (await env.text()).replace(model[i], next), hash: read.hash });
        if (answer.written) model[i] = next;
      } else if (roll < 0.83) await env.restart();
      else await env.deliver();
      await env.run(rng.int(1500));
    }
    for (let i = 0; i < 5; i += 1) {
      await env.deliver();
      await env.run(30_000);
    }
    const expected = model.join('\n\n') + '\n';
    assert.equal(env.clock.size(), 0, `种子 ${seed}`);
    assert.equal(env.sync.state().status, 'saved', `种子 ${seed}`);
    assert.equal(await env.text(), expected, `种子 ${seed}`);
    assert.equal(env.editor.text(), expected, `种子 ${seed}`);
    assert.deepEqual(env.sync.state().conflicts, [], `种子 ${seed}`);
  }
});
