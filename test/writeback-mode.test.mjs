// 写回是另写一份、改名换上去：换上去的那份带着用户文件原来的权限；用户那份不可写的不换，说得出为什么，改动留着。
// 文字、白板走 buffer.mjs 的写回，图片走 derived.mjs 的收尾（真的算图进程）。
import assert from 'node:assert/strict';
import { chmod, copyFile, mkdir, readFile, readdir, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';
import { createBuffer } from '../plugin/lib/buffer.mjs';
import { TEXT_PATH } from '../plugin/lib/formats/markdown.mjs';
import { keepMode } from '../plugin/lib/files.mjs';
import { headOf } from '../plugin/lib/image/head.mjs';
import { imageEnv } from './support/image-env.mjs';
import { pngOf } from './support/image-files.mjs';
import { SAMPLE, mockCoda, tempDir, workspaceOf } from './support/mock-coda.mjs';
import { random } from './support/random.mjs';

const OPTIONS = { writeDelayMs: 60_000, idleMs: 60_000, heartbeatMs: 60_000, watchDelayMs: 60_000 };

/** 一个工作目录里一份文件，开着。`change(字)`：人改一处。 */
async function opened(t, name, make, write) {
  const workspace = await tempDir('coda-artifacts-ws-');
  const state = await tempDir('coda-artifacts-state-');
  const file = join(workspace, name);
  await make(file);
  const { host } = mockCoda({ state, threads: { s1: workspaceOf(workspace) } });
  const buffer = createBuffer({ host, state, ...OPTIONS });
  t.after(() => buffer.close().catch(() => {}));
  const { id } = await buffer.open({ session: 's1', path: name });
  return {
    workspace, file, buffer, id,
    change: (words) => buffer.write(id, [write(words)], { actor: 'person', session: 's1' }),
    holds: async (words) => (await readFile(file, 'utf8')).includes(words),
  };
}

const KINDS = {
  白板: (t) => opened(t, 'a.board.json', (file) => copyFile(SAMPLE, file), (words) => ({ op: 'set', path: `elements/${words}`, data: { type: 'text', x: 0, y: 0, text: words } })),
  文档: (t) => opened(t, 'a.md', (file) => writeFile(file, '原文\n'), (words) => ({ op: 'set', path: TEXT_PATH, data: { text: `${words}\n` } })),
  图片: async (t) => {
    const wave = Array.from({ length: 8 * 8 * 4 }, (_, i) => (i % 4 === 3 ? 255 : (i * 37) & 255));
    const env = await imageEnv(t, { 'a.png': pngOf({ w: 8, h: 8, bits: 8, type: 6, samples: wave }, random(1)) });
    await env.open();
    let layers = 0;
    return {
      workspace: env.checkout, file: env.file, buffer: env.buffer, id: env.id,
      change: () => env.buffer.write(env.id, [{ op: 'set', path: `layers/n${layers += 1}`, data: { kind: 'adjust', name: '反相', adjust: { type: 'invert' } } }], { actor: 'agent', session: 's1', waitForLanding: false }),
      holds: async () => { headOf(await readFile(env.file)); return true; },
    };
  },
};

const modeOf = async (file) => (await stat(file)).mode & 0o777;

for (const [kind, begin] of Object.entries(KINDS)) {
  test(`${kind}：写回不换掉文件的权限`, async (t) => {
    const it = await begin(t);
    for (const [n, mode] of [0o600, 0o640, 0o664].entries()) {
      await chmod(it.file, mode);
      const before = await readFile(it.file);
      await it.change(`w${n}`);
      await it.buffer.flush(it.id);
      const { problem, saved } = await it.buffer.snapshot(it.id);
      assert.deepEqual([problem?.message ?? null, saved], [null, true]);
      assert.equal(before.equals(await readFile(it.file)), false, '写进去了');
      assert.equal((await modeOf(it.file)).toString(8), mode.toString(8));
    }
  });

  test(`${kind}：只读的文件不写，改动留着，改回可写以后写得进去`, async (t) => {
    const it = await begin(t);
    await chmod(it.file, 0o444);
    const before = await readFile(it.file), { ino } = await stat(it.file);
    await it.change('kept');
    await it.buffer.flush(it.id);
    const held = await it.buffer.snapshot(it.id);
    assert.equal(held.problem?.code, 'write_failed');
    assert.match(held.problem.message, /这个文件是只读的/);
    assert.equal(held.saved, false);
    assert.equal(before.equals(await readFile(it.file)), true, '一个字节没动');
    assert.equal((await stat(it.file)).ino, ino, '没换成别的文件');
    assert.equal(await modeOf(it.file), 0o444);
    assert.deepEqual((await readdir(it.workspace)).filter((name) => name.endsWith('.tmp')), []);
    const documents = JSON.stringify(held.documents);

    await chmod(it.file, 0o644);
    await it.buffer.flush(it.id);
    const after = await it.buffer.snapshot(it.id, { checkDisk: true });
    assert.deepEqual([after.problem?.message ?? null, after.saved], [null, true]);
    assert.equal(before.equals(await readFile(it.file)), false, '写进去了');
    assert.equal(await modeOf(it.file), 0o644);
    assert.equal(await it.holds('kept'), true);
    // 自己写的那一份认得出是自己写的：文档还是那一套，没当成外部改动合一遍。
    assert.equal(JSON.stringify(after.documents), documents);
    assert.equal(after.version, held.version);
  });
}

test('那里还没有文件：临时文件照旧，不改它的权限', async () => {
  const dir = await tempDir();
  await mkdir(join(dir, 'd'));
  const temp = join(dir, 'd', 'new.tmp');
  await writeFile(temp, 'x', { mode: 0o640 });
  const before = await modeOf(temp);
  await keepMode(join(dir, 'd', 'absent'), temp);
  assert.equal(await modeOf(temp), before);
});
