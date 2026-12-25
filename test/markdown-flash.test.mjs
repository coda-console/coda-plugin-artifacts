// 文档里「刚改过的行」谁该亮：助手的、正在发生的才亮。真的模块推、真的 db 和 text 能力收；编辑器是替身，记下每一笔套进来时说的是谁改的、是不是错过后补来的。
// 画面在 scripts/harness-focus.mjs 的 focus-fresh；白板的在 board-flash.test.mjs。
import assert from 'node:assert/strict';
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';
import { createBuffer } from '../plugin/lib/buffer.mjs';
import { createComments } from '../plugin/lib/comments.mjs';
import { TEXT_PATH } from '../plugin/lib/formats/markdown.mjs';
import { filesHandler } from '../plugin/lib/service.mjs';
import { connectDb } from '../plugin/view/host/capabilities/db.mjs';
import { connectText } from '../plugin/view/host/capabilities/text.mjs';
import { setup, waitFor } from './support/mock-coda.mjs';
import { SERVICE } from './support/view-db.mjs';

const DOC = '# 安排\n\n周五发布。\n\n先备份。\n';

async function world(t) {
  const env = await setup();
  const buffer = createBuffer({ host: env.mock.host, state: env.state, writeDelayMs: 60_000, idleMs: 60_000, heartbeatMs: 60_000, watchDelayMs: 20 });
  const handler = filesHandler(buffer, createComments({ host: env.mock.host, state: env.state, buffer }), env.state);
  const net = { blocked: false, epoch: null, streams: new Set(), opening: null };
  const real = globalThis.fetch;
  const pages = [];
  globalThis.fetch = async (input, init = {}) => {
    let path = String(input).slice(`${SERVICE}files/`.length);
    if (net.blocked) throw new TypeError('Failed to fetch');
    const cut = new AbortController();
    init.signal?.addEventListener('abort', () => cut.abort(), { once: true });
    if (path.includes('/events')) {
      await net.opening?.();
      if (net.epoch) path = path.replace(/epoch=[^&]+/, `epoch=${net.epoch}`);
      net.streams.add(cut);
    }
    return handler(new Request(`http://service/${path}`, { method: init.method, headers: init.headers, body: init.body }), { caller: { local: true }, signal: cut.signal });
  };
  t.after(async () => {
    for (const page of pages) page.close();
    globalThis.fetch = real;
    await buffer.close();
  });
  const file = async (name, content = DOC) => {
    await writeFile(join(env.workspace, name), content);
    return (await buffer.open({ session: 's1', path: name })).id;
  };
  const text = async (id) => (await buffer.snapshot(id)).documents.find((doc) => doc.path === TEXT_PATH).data.text;
  const change = async (id, was, is, actor = 'agent') => buffer.write(id, [{ op: 'set', path: TEXT_PATH, data: { text: (await text(id)).replace(was, is) } }], { actor, session: 's1' });
  /** 文件在外面被改了。 */
  const outside = async (id, name, was, is) => {
    await buffer.flush(id);
    await writeFile(join(env.workspace, name), (await text(id)).replace(was, is));
    await buffer.snapshot(id, { checkDisk: true });
  };
  /** 打开一份。`lit()`：套进来时该亮的那几段字；`composing`：正组着字。 */
  const open = async (id) => {
    const halt = new AbortController();
    const own = connectText({ id, session: 's1', path: TEXT_PATH, report() {} });
    const db = await connectDb({ id, session: 's1', signal: halt.signal, report: own.take });
    const page = { db, composing: false, lit: [], doc: own.capability.current(), close: () => (halt.abort(), own.close()) };
    const splice = (from, to, insert) => (page.doc = page.doc.slice(0, from) + insert + page.doc.slice(to));
    page.binding = own.capability.attach({
      text: () => page.doc, composing: () => page.composing, replace: splice,
      apply(changes, { actor, missed }) {
        if (actor === 'agent' && !missed) page.lit.push(...changes.map(({ insert }) => insert));
        for (const { from, to, insert } of changes.toReversed()) splice(from, to, insert);
      },
    });
    pages.push(page);
    return page;
  };
  const cut = () => {
    for (const one of net.streams) one.abort();
    net.streams.clear();
  };
  return { net, file, change, outside, open, cut };
}
const arrived = (page, words) => waitFor(() => page.doc.includes(words), `收到「${words}」`);

test('断线期间助手改了一行，重连补发：不亮；连上以后再改的照样亮', async (t) => {
  const { net, file, change, open, cut } = await world(t);
  const id = await file('a.md');
  const page = await open(id);
  await waitFor(() => page.db.sync.connected, '连上');
  await change(id, '周五', '周四');
  await arrived(page, '周四');
  assert.equal(page.lit.length, 1);
  net.blocked = true;
  cut();
  await waitFor(() => !page.db.sync.connected, '断开');
  await change(id, '周四发布', '下周二发布');
  await change(id, '先备份', '先备份两份');
  net.blocked = false;
  await arrived(page, '先备份两份');
  assert.ok(page.doc.includes('下周二发布'));
  assert.equal(page.db.sync.snapshots, 1, '是补发来的，不是重取');
  assert.equal(page.lit.length, 1, `补来的也亮了：${page.lit}`);
  await change(id, '先备份两份', '先备份三份');
  await arrived(page, '三份');
  assert.equal(page.lit.length, 2);
});

test('续不上、重取回来的不亮；人改的、文件在外面改的不亮', async (t) => {
  const { net, file, change, outside, open, cut } = await world(t);
  const id = await file('a.md');
  const page = await open(id);
  await waitFor(() => page.db.sync.connected, '连上');
  await change(id, '周五', '周四', 'person');
  await arrived(page, '周四');
  await outside(id, 'a.md', '周四', '周三');
  await arrived(page, '周三');
  net.epoch = '0'.repeat(16);
  cut();
  await change(id, '周三', '周二');
  await arrived(page, '周二');
  net.epoch = null;
  assert.equal(page.db.sync.snapshots >= 2, true);
  assert.deepEqual(page.lit, []);
});

test('刚打开：快照和事件流之间助手改的不亮；换到另一份再换回来，离开期间改的也不亮', async (t) => {
  const { net, file, change, open } = await world(t);
  const [a, b] = [await file('a.md'), await file('b.md')];
  const between = (id, was, is) => (net.opening = async () => {
    net.opening = null;
    await change(id, was, is);
  });
  between(a, '周五', '周四');
  const first = await open(a);
  await arrived(first, '周四');
  first.close();
  between(b, '周五', '周四');
  const second = await open(b);
  await arrived(second, '周四');
  await change(a, '先备份', '先备份两份');
  second.close();
  between(a, '周四', '周三');
  const back = await open(a);
  await arrived(back, '周三');
  assert.ok(back.doc.includes('两份'));
  assert.deepEqual([first.lit, second.lit, back.lit], [[], [], []]);
  await change(a, '周三', '周二');
  await arrived(back, '周二');
  assert.equal(back.lit.length, 1);
});

test('组着字时补来的和正在改的攒成一笔：分不开，不亮', async (t) => {
  const { net, file, change, open, cut } = await world(t);
  const id = await file('a.md');
  const page = await open(id);
  await waitFor(() => page.db.sync.connected, '连上');
  page.composing = true;
  net.blocked = true;
  cut();
  await waitFor(() => !page.db.sync.connected, '断开');
  await change(id, '周五', '周四');
  net.blocked = false;
  await waitFor(() => page.db.sync.connected, '又连上');
  await change(id, '先备份', '先备份两份');
  await waitFor(() => page.db.sync.position.seq >= 2, '两条都到了');
  page.composing = false;
  page.binding.composed();
  await arrived(page, '两份');
  assert.deepEqual(page.lit, []);
});
