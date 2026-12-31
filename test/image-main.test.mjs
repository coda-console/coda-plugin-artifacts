// 图片随整个模块起来登记：从 main.mjs 走，和真的后台一样装配。
import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';
import { formatFor } from '../plugin/lib/formats/index.mjs';
import * as main from '../plugin/main.mjs';
import { kindOf, mockCoda, request, tempDir, workspaceOf } from './support/mock-coda.mjs';
import { pngOf } from './support/image-files.mjs';
import { random } from './support/random.mjs';

const PNG = pngOf({ w: 60, h: 40, bits: 8, type: 6, samples: Array.from({ length: 60 * 40 * 4 }, (_, i) => (i % 4 === 3 ? 255 : i % 251)) }, random(1));
const TITLE = { kind: 'text', name: '标题', at: [4, 24], text: { t: '好', size: 20, weight: 700, color: '#ff0000', align: 'left', line: 1.2 } };

test('模块起来就认图片；没关又起来，旧的那份不留着；关了就不认，算图的进程也停了', async () => {
  const root = await tempDir(), work = join(root, 'work');
  await mkdir(work);
  const kids = [];
  await writeFile(join(work, '猫.png'), PNG);
  const start = async (name) => {
    const state = join(root, name), mock = mockCoda({ state, threads: { s1: workspaceOf(work) } });
    await mkdir(state);
    const { spawn } = mock.coda;
    mock.coda.spawn = async (...args) => {
      const one = await spawn(...args);
      kids.push(one);
      return one;
    };
    await main.activate(mock.coda, { livePort: 0, heartbeatMs: 60_000 });
    return mock;
  };
  assert.equal(formatFor('猫.png'), undefined);
  await start('one');
  const first = formatFor('猫.png');
  await main.buffer.close();
  const mock = await start('two');
  assert.notEqual(formatFor('猫.png'), first);
  const call = (operation, input) => mock.invoke(kindOf(operation), operation, { file: '猫.png', ...input }, 's1');
  assert.deepEqual((await call('read')).canvas.w, 60);
  assert.equal(kids.length, 0);
  const wrote = await call('write', { writes: [{ op: 'set', path: 'layers/title', data: TITLE }] });
  assert.deepEqual([wrote.landed, Object.keys(wrote.boxes)], [true, ['title']]);
  assert.ok(kids.length > 0);
  // 打开过、改过的图片进「最近改过的」（左上名字那一层和白板的「文件」列得出），首页「全部文件」也列；两处都是带扩展名的文件名。
  await writeFile(join(work, '说明.md'), '# 好\n');
  await mock.invoke('coda-artifacts/text@1', 'read', { file: '说明.md' }, 's1');
  const list = async (route) => (await request(mock.services.get('boards'), 'POST', route, { session: 's1' })).json();
  assert.deepEqual((await list('/recent')).files.map(({ path }) => path).sort(), ['猫.png', '说明.md'].sort());
  const home = (await list('/files')).groups.find((group) => group.format === 'image').files;
  assert.deepEqual(home.map(({ path, title }) => [path, title]), [['猫.png', '猫.png']]);
  assert.equal((await list('/recent')).files.find(({ path }) => path === '猫.png').title, '猫.png');
  await main.buffer.close();
  await main.deactivate();
  assert.equal(formatFor('猫.png'), undefined);
  await Promise.all(kids.map(({ exited }) => exited)); // 停不下来就卡到超时
});
