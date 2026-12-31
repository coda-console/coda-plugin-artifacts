// 页面这头的「要点一下才下的大件」（view/host/capabilities/model.mjs）：状态只照事件流的，分片交文件、没听到回答怎么办。模块那边是真的，下载全在本机。
import assert from 'node:assert/strict';
import test from 'node:test';
import { connectLayers } from '../plugin/view/host/capabilities/layers.mjs';
import { createLink } from '../plugin/view/host/link.mjs';
import { createUnsent } from '../plugin/view/host/unsent.mjs';
import { waitFor } from './support/mock-coda.mjs';
import { pickWorld } from './support/pick-world.mjs';

const MB = 1024 * 1024;
const state = (page) => page.pick.now()?.state ?? null;

test('没听到以前是 null，不是「没下」；POST 的回答不拿来用；事件来一次说一次', async (t) => {
  const w = await pickWorld(t);
  w.server.rule('/0/0', () => ({ send: 0, hold: true }));
  const page = w.page({ join: false });
  let said = 0;
  const off = page.pick.onChange(() => (said += 1));
  assert.equal(page.pick.now(), null);
  await page.pick.start();
  assert.equal(page.pick.now(), null, '回答里带着「在下」，不用它');
  page.join();
  await waitFor(() => state(page) === 'loading', '在下');
  assert.ok(said >= 1);
  await page.pick.stop();
  await waitFor(() => state(page) === 'absent', '停了');
  off();
  const before = said;
  page.take({ type: 'model', model: { name: 'thing', state: 'ready' } });
  page.take({ type: 'model', model: { name: 'other', state: 'absent' } });
  page.take({ type: 'model' });
  page.take({ type: 'commit' });
  assert.deepEqual([state(page), said], ['ready', before], '别的东西的、不成样子的不认；不听了的不叫');
});

test('没问成：把原因抛出来，状态不动', async (t) => {
  const w = await pickWorld(t);
  const page = w.page({ fault: () => 'before' });
  await waitFor(() => state(page) === 'absent', '头一条');
  await assert.rejects(page.pick.start(), { code: 'unavailable' });
  await assert.rejects(page.pick.stop(), { code: 'unavailable' });
  assert.equal(state(page), 'absent');
});

test('挑来的文件分片交：每片不过 1 MiB，按顺序；三份齐了就是下好了', async (t) => {
  const w = await pickWorld(t, { sizes: [2 * MB + 7, 300, MB] });
  const page = w.page();
  assert.deepEqual(await page.pick.file(new Blob([w.bodies[0]])), { accepted: 'file-0.bin' });
  const ats = page.asked.map((path) => /at=(\d+)(&done=1)?$/.exec(path)).map(([, at, done]) => [Number(at), Boolean(done)]);
  assert.deepEqual(ats, [[0, false], [MB, false], [2 * MB, true]]);
  assert.equal(new Set(page.asked.map((path) => /upload=([^&]+)/.exec(path)[1])).size, 1);
  await waitFor(() => page.pick.now()?.files[0].done, '第一份');
  await page.pick.file(new Blob([w.bodies[2]]));
  await page.pick.file(new Blob([w.bodies[1]]));
  await waitFor(() => state(page) === 'ready', '齐了');
  assert.deepEqual([await w.right(0), await w.right(1), await w.right(2)], [true, true, true]);
});

test('不是要的、比哪份都大的：带着错误码抛，不重试；空文件也是「不是要的」', async (t) => {
  const w = await pickWorld(t, { sizes: [2000] });
  const page = w.page();
  await assert.rejects(page.pick.file(new Blob([Buffer.alloc(2000)])), { code: 'invalid' });
  await assert.rejects(page.pick.file(new Blob([Buffer.alloc(2001)])), { code: 'too_large' });
  await assert.rejects(page.pick.file(new Blob([])), { code: 'invalid' });
  assert.equal(page.asked.length, 3);
});

for (const [name, sizes] of [['一片就完的', [900]], ['好几片的', [2 * MB + 5]]]) {
  for (const how of ['before', 'after']) {
    test(`${name}，每一片都头一回${how === 'before' ? '没送到' : '回答丢了'}：照样交成`, async (t) => {
      const w = await pickWorld(t, { sizes });
      const tried = new Set();
      const page = w.page({
        fault(path) {
          const piece = path.replace(/upload=[^&]+/, '');
          if (tried.has(piece)) return null;
          tried.add(piece);
          return how;
        },
      });
      assert.deepEqual(await page.pick.file(new Blob([w.bodies[0]])), { accepted: 'file-0.bin' });
      await waitFor(() => state(page) === 'ready', '下好了');
      assert.equal(await w.right(), true);
    });
  }
}

test('不是要的那份，最后一片的回答又丢了：从头再交一遍，还是说「不是要的」', async (t) => {
  const w = await pickWorld(t, { sizes: [2 * MB] });
  let lost = false;
  const page = w.page({ fault: (path) => (path.endsWith('done=1') && !lost ? ((lost = true), 'after') : null) });
  await assert.rejects(page.pick.file(new Blob([Buffer.alloc(2 * MB)])), { code: 'invalid' });
  assert.equal(new Set(page.asked.map((path) => /upload=([^&]+)/.exec(path)[1])).size, 2);
});

test('一直没有回答：试六次就算了', async (t) => {
  const w = await pickWorld(t, { sizes: [500] });
  const page = w.page({ fault: () => 'before' });
  await assert.rejects(page.pick.file(new Blob([w.bodies[0]])), { code: 'unavailable' });
  assert.equal(page.asked.length, 6);
});

test('图片的图层能力带着它：名字是 pick，事件从同一条流里来；页面关了就不再叫', () => {
  const unsent = createUnsent({ coda: () => ({ getState: () => null, setState() {} }) });
  unsent.opened('f1', 's1');
  const part = connectLayers({ id: 'f1', session: 's1', link: createLink(), code: {}, ask: () => new Promise(() => {}), raw: () => new Promise(() => {}), unsent });
  const said = [];
  part.capability.pick.onChange(() => said.push(part.capability.pick.now().state));
  part.take({ type: 'model', model: { name: 'pick', state: 'absent' } });
  part.close();
  part.take({ type: 'model', model: { name: 'pick', state: 'ready' } });
  assert.deepEqual(said, ['absent']);
});
