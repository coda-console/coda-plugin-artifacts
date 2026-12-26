// 焦点报的「照的是哪一版」（Sight 的 at）从哪来：编辑器手上那份内容。说得出是第几版时，手上的必须和版本记录里的那一版一样；
// 停下来以后必须说得出。人改、别处改、回执和读扣着晚到、模块重启，先后随机。同步引擎、数据层、模块都是真的。
import assert from 'node:assert/strict';
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';
import { TEXT_PATH } from '../plugin/lib/formats/markdown.mjs';
import { stateAt } from '../plugin/lib/history.mjs';
import { connectDb } from '../plugin/view/host/capabilities/db.mjs';
import { connectText } from '../plugin/view/host/capabilities/text.mjs';
import { adoptPage, boardVersion, core } from './support/adopt-page.mjs';
import { baselineEnv } from './support/baseline.mjs';
import { gates } from './support/gates.mjs';
import { sleep, waitFor } from './support/mock-coda.mjs';
import { random } from './support/random.mjs';
import { fakeEditor } from './support/sync-world.mjs';
import { start } from './support/view-db.mjs';

const same = (a, b) => core.canonicalValuesEqual(a, b);
const note = (x) => ({ type: 'note', x, y: 0, w: 160, h: 120, text: '便签', color: 'yellow' });

for (const seed of [1, 2, 3]) {
  test(`白板：说得出是第几版时，手上的就是那一版；停下来说得出（第 ${seed} 组）`, async (t) => {
    const elements = { 'elements/a': note(0), 'elements/b': note(400), 'elements/c': note(800) };
    const one = await adoptPage(t, { compute: '() => []', elements });
    const page = await one.open();
    const { int, pick } = random(seed);
    let told = 0;
    let unsaid = 0;
    /** 当场看一眼（版本和内容是同一刻的），再拿版本记录来比。 */
    const look = async () => {
      const version = boardVersion();
      const mine = page.docs();
      if (version === null) return void (unsaid += 1);
      told += 1;
      const then = Object.fromEntries(await stateAt(one.env.state, one.id, version));
      // 只比元素：没有颜色表时编辑器自己补一份空的，不在文件里。
      for (const path of new Set([...Object.keys(mine), ...Object.keys(then)].filter((one) => one.startsWith('elements/')))) assert.ok(same(mine[path] ?? null, then[path] ?? null), `第 ${version} 版的 ${path}：手上 ${JSON.stringify(mine[path])}，记录 ${JSON.stringify(then[path])}`);
    };
    const held = [];
    for (let step = 0; step < 40; step += 1) {
      const id = pick(['a', 'b', 'c']);
      const what = int(8);
      if (what < 2) page.edit((all) => all.map((each) => (each.id === id ? { ...each, x: int(900) } : each)));
      else if (what < 5) await one.others({ op: 'update', path: `elements/${id}`, patch: { y: int(900) } });
      else if (what === 5 && held.length < 2) held.push(one.hold(pick(['/write', '/snapshot'])));
      else if (what === 6) held.splice(int(held.length + 1), 1)[0]?.();
      else if (what === 7 && step % 3 === 0) await one.restart();
      if (int(2) === 0) void page.doc.flush(); // 编辑器攒一阵才交；这就交上去，回执和事件谁先到都碰得着
      await look();
      await sleep(int(4) * 40);
      await look();
      if (step % 8 < 7) continue;
      for (const release of held.splice(0)) release();
      await waitFor(async () => (await page.doc.flush(), boardVersion() !== null), '歇下来说得出是第几版');
      await look();
    }
    for (const release of held) release();
    await page.quiet();
    await waitFor(async () => boardVersion() === (await one.env.buffer.snapshot(one.id)).version, '停下来说得出是第几版');
    await look();
    assert.ok(told > 5 && unsaid > 0, `说得出 ${told} 次，说不准 ${unsaid} 次`);
  });

  test(`文档：说得出是第几版时，手上的就是那一版；停下来说得出（第 ${seed} 组）`, async (t) => {
    const env = await baselineEnv(t, { open: false });
    await writeFile(join(env.workspace, 'a.md'), '一\n二\n三\n');
    const { id } = await env.buffer.open({ session: 's1', path: 'a.md' });
    const real = globalThis.fetch;
    const held = gates((path, end) => path.endsWith(end));
    globalThis.fetch = async (input, init = {}) => {
      const path = String(input).slice('coda-view://service/files/'.length);
      const gate = held.arrive(path, init.signal);
      const answer = await env.handler(new Request(`http://service/${path}`, init), { caller: { local: true }, signal: init.signal ?? new AbortController().signal });
      await gate.after();
      return answer;
    };
    const stop = new AbortController();
    const text = connectText({ id, session: 's1', path: TEXT_PATH, report: () => {}, timing: { idleMs: 20, maxMs: 60, retryMs: 10 } });
    await connectDb({ id, session: 's1', signal: stop.signal, report: (event) => text.take(event) });
    const editor = fakeEditor(text.capability.current());
    const binding = text.capability.attach(editor);
    t.after(() => {
      held.open();
      binding.detach();
      stop.abort();
      globalThis.fetch = real;
    });
    const version = () => (binding.caughtUp() ? binding.version() ?? null : null); // 和 markdown-editor 的 document.tsx 一样
    let told = 0;
    let unsaid = 0;
    const look = async () => {
      const [now, mine] = [version(), editor.text()];
      if (now === null) return void (unsaid += 1);
      told += 1;
      assert.equal(mine, (await stateAt(env.state, id, now)).get(TEXT_PATH).text, `第 ${now} 版`);
    };
    const { int, pick } = random(seed);
    const locks = [];
    for (let step = 0; step < 60; step += 1) {
      const what = int(7);
      if (what < 2) {
        editor.replace(0, 0, pick(['甲', '乙', '丙']));
        binding.edited();
      } else if (what < 4) {
        const now = (await env.buffer.document(id, TEXT_PATH)).text;
        await env.buffer.write(id, [{ op: 'set', path: TEXT_PATH, data: { text: `${now}${pick(['子', '丑', '寅'])}\n` } }], { actor: 'agent', session: 's1' });
      } else if (what === 4) {
        editor.setComposing(!editor.composing());
        if (!editor.composing()) binding.composed();
      } else if (what === 5 && locks.length < 2) locks.push(held.hold('/write'));
      else locks.pop()?.();
      await look();
      await sleep(int(4) * 15);
      await look();
    }
    editor.setComposing(false);
    binding.composed();
    for (const release of locks) release();
    await waitFor(async () => version() === (await env.buffer.snapshot(id)).version, '停下来说得出是第几版');
    await look();
    assert.ok(told > 10 && unsaid > 0, `说得出 ${told} 次，说不准 ${unsaid} 次`);
  });
}

test('数据层：回执、重读先到，事件流还没赶上时说不准；赶上了就说得出', async (t) => {
  const { buffer, id, db, net, agent } = await start(t);
  const { capability } = db;
  assert.equal(capability.version(), 1);
  await agent('elements/e3', '助手改的');
  await waitFor(() => capability.version() === 2);
  // 事件流断着：助手改了一处（听不到），这一页自己写了一处，手上既不是第 2 版也不是第 4 版。
  net.blocked = true;
  net.drop();
  await waitFor(() => !db.sync.connected);
  await agent('elements/e3', '助手又改的');
  assert.equal(capability.version(), 2);
  await capability.write([{ op: 'update', path: 'elements/e4', patch: { text: '自己改的' } }], false);
  assert.equal(capability.version(), null);
  net.blocked = false;
  await waitFor(() => capability.version() === 4, '接上了');
  // 只是重读先到，也一样。
  net.blocked = true;
  net.drop();
  await waitFor(() => !db.sync.connected);
  await agent('elements/e3', '助手第三次改的');
  await capability.listing('elements');
  assert.equal(capability.version(), null);
  net.blocked = false;
  await waitFor(async () => capability.version() === (await buffer.snapshot(id)).version, '接上了');
});
