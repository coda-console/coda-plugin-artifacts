// 合并出来的内容超过上限：不盖原文件，改动留在内存里，删短后自己写回。
import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';
import { createBuffer } from '../plugin/lib/buffer.mjs';
import { createComments } from '../plugin/lib/comments.mjs';
import { TEXT_PATH } from '../plugin/lib/formats/markdown.mjs';
import { createTextTools } from '../plugin/lib/text-tools.mjs';
import { createSync, fromSnapshot, serviceTransport } from '../plugin/lib/text/sync.mjs';
import { setup } from './support/mock-coda.mjs';
import { fakeEditor, tick, virtualClock } from './support/sync-world.mjs';

const NAME = 'notes.md';
const LONG = 1_100_000; // 两行各这么长：各自没超 2 MiB，合起来超了
const mine = `${'X'.repeat(LONG)}\nB\n`;
const theirs = `A\n${'Y'.repeat(LONG)}\n`;
const merged = `${'X'.repeat(LONG)}\n${'Y'.repeat(LONG)}\n`;

async function start(t) {
  const env = await setup();
  const file = join(env.workspace, NAME);
  await writeFile(file, 'A\nB\n');
  const running = () => {
    const buffer = createBuffer({ host: env.mock.host, state: env.state, writeDelayMs: 20, idleMs: 60_000, heartbeatMs: 60_000, watchDelayMs: 20 });
    t.after(() => buffer.close().catch(() => {}));
    return buffer;
  };
  const one = { ...env, file, buffer: running() };
  one.id = (await one.buffer.open({ session: 's1', path: NAME })).id;
  one.disk = () => readFile(file, 'utf8');
  one.snapshot = () => one.buffer.snapshot(one.id);
  one.text = async () => (await one.snapshot()).documents[0].data.text;
  one.person = (text) => one.buffer.write(one.id, [{ op: 'set', path: TEXT_PATH, data: { text } }], { actor: 'person', session: 's1' });
  one.reopen = async () => {
    one.buffer = running();
    assert.equal((await one.buffer.open({ session: 's1', path: NAME })).id, one.id);
  };
  /** 等到快照满足 `ready`：按模块发的事件看，不按时间。时限只为了改坏了的时候报错而不是一直挂着。 */
  one.until = async (ready) => {
    let wake = () => {};
    let count = 0;
    const stop = await one.buffer.connect(one.id, {}, { send: () => { count += 1; wake(); }, end: () => {} });
    let late = false;
    const limit = setTimeout(() => { late = true; wake(); }, 15_000);
    try {
      for (;;) {
        const seen = count;
        const now = await one.snapshot();
        if (ready(now)) return now;
        assert.ok(!late, `一直没等到；现在 saved=${now.saved}，problem=${JSON.stringify(now.problem)}`);
        if (count === seen) await new Promise((resolve) => { wake = resolve; });
      }
    } finally {
      clearTimeout(limit);
      stop();
    }
  };
  /**
   * 人改一处、外部改另一处，让两边合起来。顺序要紧：先等人的进了内存，紧接着写文件，中间不让出事件循环。
   * 反过来不行：队里可能正排着一次磁盘核对，它先读到外部那一份直接认下，人那份不带 ifMatch 的整份写随后把它盖掉，两边就没合。
   */
  one.collide = async (typed, external) => {
    await one.person(typed);
    writeFileSync(file, external);
  };
  /** 人改第一行、外部改第二行，等到模块停在超限上。 */
  one.overflow = async () => {
    await one.collide(mine, theirs);
    return one.until((now) => now.problem?.code === 'unwritable');
  };
  return one;
}

test('外部改动合进来超过上限：原文件不动、内存里的字留着、状态说清原因；删短后自己写回', async (t) => {
  const env = await start(t);
  const stuck = await env.overflow();
  assert.equal(stuck.saved, false);
  assert.match(stuck.problem.message, /^文档超过 2 MB，暂时没写进文件；删短就会自己写回去$/);
  assert.equal(await env.disk(), theirs);
  assert.equal(await env.text(), merged);
  // 再要它写也还是不写，问题不来回清。
  await env.buffer.flush(env.id);
  assert.equal(await env.disk(), theirs);
  assert.equal((await env.snapshot()).problem.code, 'unwritable');
  // 变大的不收；删短一点（还超着）收下，仍不写。
  await assert.rejects(env.person(`${merged}多一行\n`), { code: 'invalid' });
  const shorter = `${'X'.repeat(LONG - 10)}\n${'Y'.repeat(LONG)}\n`;
  await env.person(shorter);
  await env.buffer.flush(env.id);
  assert.equal(await env.disk(), theirs);
  assert.equal((await env.snapshot()).saved, false);
  // 删到上限以内：不用再做什么，自己写回去。
  const fits = `X\n${'Y'.repeat(LONG)}\n`;
  await env.person(fits);
  const done = await env.until((now) => now.saved && now.problem === null);
  assert.equal(done.problem, null);
  assert.equal(await env.disk(), fits);
});

test('超限时退出再打开：内存里的字还在，文件仍没动；删短后写回', async (t) => {
  const env = await start(t);
  await env.overflow();
  await assert.rejects(env.buffer.close(), (error) => error.unsaved.length === 1);
  assert.equal(await env.disk(), theirs);
  await env.reopen();
  const again = await env.until((now) => now.problem?.code === 'unwritable');
  assert.equal(again.saved, false);
  assert.equal(await env.text(), merged);
  assert.equal(await env.disk(), theirs);
  const fits = `${'X'.repeat(LONG)}\nB\n`;
  await env.person(fits);
  await env.until((now) => now.saved);
  assert.equal(await env.disk(), fits);
});

test('超限停写时外部又改了文件：照样认出来合进内存', async (t) => {
  const env = await start(t);
  await env.overflow();
  const next = `开头\n${theirs}`;
  await writeFile(env.file, next);
  const merged2 = await env.until((now) => now.documents[0].data.text.startsWith('开头') && now.problem?.code === 'unwritable');
  assert.equal(merged2.saved, false);
  assert.equal(await env.disk(), next);
  assert.equal(await env.text(), `开头\n${merged}`);
});

test('没超时，人和助手要写超限的内容当场拒绝，文件不动', async (t) => {
  const env = await start(t);
  const big = 'Z'.repeat(2 * 1024 * 1024 + 1);
  await assert.rejects(env.person(big), { code: 'invalid' });
  const comments = createComments({ host: env.mock.host, state: env.state, buffer: env.buffer });
  const tools = createTextTools({ host: env.mock.host, buffer: env.buffer, comments });
  await tools.read({ file: NAME }, 's1');
  await assert.rejects(tools.write({ file: NAME, edits: [{ old: 'A', new: big }] }, 's1'), { code: 'invalid' });
  assert.equal(await env.disk(), 'A\nB\n');
  assert.equal((await env.snapshot()).saved, true);
});

test('超限停写时助手读得到原因；不变大的助手写入照样收下，删到上限以内就写回', async (t) => {
  const env = await start(t);
  const comments = createComments({ host: env.mock.host, state: env.state, buffer: env.buffer });
  const tools = createTextTools({ host: env.mock.host, buffer: env.buffer, comments });
  await env.overflow();
  assert.equal((await tools.read({ file: NAME }, 's1')).problem.code, 'unwritable');
  const agent = (text) => env.buffer.write(env.id, [{ op: 'set', path: TEXT_PATH, data: { text } }], { actor: 'agent', session: 's1' });
  await assert.rejects(agent(`${merged}多一行\n`), { code: 'invalid' });
  const fits = `X\n${'Y'.repeat(LONG)}\n`;
  await agent(fits);
  await env.until((now) => now.saved && now.problem === null);
  assert.equal(await env.disk(), fits);
});

test('超限停写后回到没超的版本：恢复照常写回', async (t) => {
  const env = await start(t);
  await env.person('A1\nB\n');
  await env.until((now) => now.saved);
  const good = (await env.snapshot()).version;
  await env.collide(`${'X'.repeat(LONG)}\nB\n`, `A1\n${'Y'.repeat(LONG)}\n`);
  await env.until((now) => now.problem?.code === 'unwritable');
  const over = (await env.snapshot()).version; // 合出来超限的那一版也记在版本里
  const restore = async (version) => env.buffer.restore(env.id, { version, current: (await env.snapshot()).version, actor: 'person', session: 's1' });
  await restore(good);
  await env.until((now) => now.saved && now.problem === null);
  assert.equal(await env.disk(), 'A1\nB\n');
  // 删短写回之后再恢复到超限的那一版：和别的写入一样当场拒绝，文件不动。
  await assert.rejects(restore(over), { code: 'invalid' });
  assert.equal(await env.disk(), 'A1\nB\n');
  assert.equal((await env.snapshot()).saved, true);
});

/** 接上视图那一侧的同步核心：它不听事件，`type` 打完字就交，等回答处理完。 */
async function view(t, env, text) {
  const editor = fakeEditor(text);
  const posted = [];
  const sync = createSync({
    editor,
    origin: 'page',
    clock: virtualClock(),
    initial: fromSnapshot(await env.snapshot(), TEXT_PATH),
    transport: serviceTransport({
      path: TEXT_PATH,
      session: 's1',
      origin: 'page',
      post: (body) => {
        const one = env.buffer.write(env.id, body.writes, { actor: 'person', session: body.session, origin: body.origin, writeId: body.writeId });
        posted.push(one);
        return one;
      },
      get: () => env.snapshot(),
    }),
  });
  t.after(() => sync.dispose());
  const send = async () => {
    sync.flush();
    await Promise.allSettled(posted);
    await tick();
  };
  const type = async (next) => {
    editor.replace(0, editor.text().length, next);
    sync.edited();
    await send();
  };
  return { editor, sync, posted, type, send };
}

test('磁盘核对正在进行时外部改了文件：测试照样摆得出超限', async (t) => {
  const env = await start(t);
  const checking = env.buffer.snapshot(env.id, { checkDisk: true });
  await env.overflow();
  await checking;
  assert.equal(await env.disk(), theirs);
  assert.equal(await env.text(), merged);
});

test('模块先读到外部改动、人的字随后才交：合起来超限当场拒收，文件不动，视图留着字并说原因', async (t) => {
  const env = await start(t);
  const page = await view(t, env, 'A\nB\n');
  writeFileSync(env.file, theirs);
  await env.buffer.snapshot(env.id, { checkDisk: true });
  await page.type(mine); // 底稿还是旧的：409，取现在的那份合起来
  await page.send();
  await assert.rejects(page.posted[0], { code: 'conflict' });
  await assert.rejects(page.posted[1], { code: 'invalid' });
  assert.equal(page.sync.state().status, 'error');
  assert.equal(page.sync.state().error.message, '文档超过 2 MB');
  assert.equal(page.editor.text(), merged);
  assert.equal(await env.disk(), theirs);
  // 模块里没有欠着的东西：人的字只在页面上，助手读到的就是文件。
  const now = await env.snapshot();
  assert.equal(now.saved, true);
  assert.equal(now.problem, null);
});

test('超限停写时视图里一步步删短：被拒的加字不会卡住后面的删除', async (t) => {
  const env = await start(t);
  await env.overflow();
  const { posted, type } = await view(t, env, merged);
  await type(`${merged}多打的字`);
  await assert.rejects(posted[0], { code: 'invalid' });
  assert.equal(await env.text(), merged);
  const fits = `X\n${'Y'.repeat(LONG)}\n`;
  await type(fits);
  assert.equal(posted.length, 2);
  await env.until((now) => now.saved && now.problem === null);
  assert.equal(await env.disk(), fits);
});
