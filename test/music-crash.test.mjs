// 工程写到一半进程被杀（真的杀一个子进程，不是假装抛错）：磁盘上是上一份完整的；重开以后接着写好，别的一点不剩。
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdir, readdir, readFile, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { createBuffer } from '../plugin/lib/buffer.mjs';
import { registerFormat } from '../plugin/lib/formats/index.mjs';
import { musicFormat } from '../plugin/lib/formats/music.mjs';
import { matterFor } from '../plugin/lib/matter.mjs';
import { mockCoda, tempDir, workspaceOf } from './support/mock-coda.mjs';
import { band, desk, SONG } from './support/music-env.mjs';

const CHILD = fileURLToPath(new URL('./support/crash-music.mjs', import.meta.url));

/** 没人打断时，一步、两步各写成什么样。 */
async function whole(t) {
  const e = await desk(t), me = e.person(), out = [];
  for (const time of [[4, 8], [16, 18]]) { // 剪掉四拍以后的第 16 拍是原来的第 20 拍
    await me.edit({ do: 'cut', time });
    out.push(await e.written());
  }
  return out;
}

for (const [point, landed, parts] of [['写到一半', false, 1], ['读回来核对之前', false, 1], ['换上去之前', false, 0], ['换上去以后', true, 0]]) {
  test(`${point}进程被杀：磁盘上是上一份完整的，重开接着写好`, async (t) => {
    const root = await tempDir(), state = join(root, 'state'), checkout = join(root, 'work'), path = join(checkout, SONG);
    await Promise.all([mkdir(state), mkdir(checkout)]);
    await writeFile(path, band());

    const child = spawn(process.execPath, [CHILD, state, checkout, point], { stdio: ['ignore', 'pipe', 'pipe'] });
    t.after(() => child.exitCode === null && child.signalCode === null && child.kill('SIGKILL'));
    let out = '', err = '';
    child.stderr.on('data', (data) => (err += data));
    await new Promise((resolve, reject) => {
      child.stdout.on('data', (data) => (out += data).includes('parked') && resolve());
      child.on('exit', (code) => reject(new Error(`没停住就退了（${code}）：${out}${err}`)));
    });
    const gone = once(child, 'exit');
    child.kill('SIGKILL');
    await gone;

    const killed = await readFile(path);
    const [id0] = await readdir(join(state, 'files')), made = join(state, 'files', id0, 'made');
    const halves = async () => (await readdir(made).catch(() => [])).filter((name) => name.endsWith('.part'));
    const left = await halves();
    assert.equal(left.length, parts, '真的停在那一步');
    const half = point === '写到一半' ? (await stat(join(made, left[0]))).size : 0;

    const off = registerFormat(musicFormat);
    const buffer = createBuffer({ host: mockCoda({ state, threads: { s1: workspaceOf(checkout) } }).host, state, matter: matterFor(state), writeDelayMs: 60_000, idleMs: 60_000, heartbeatMs: 60_000, watchDelayMs: 60_000 });
    t.after(async () => { await buffer.close(); off(); });
    const { id } = await buffer.open({ session: 's1', path: SONG });
    await buffer.flush(id);
    const { saved, version, problem } = await buffer.snapshot(id);
    assert.deepEqual([saved, version, problem], [true, 3, null]);
    const again = await readFile(path);

    // 比的那两份最后才造：重开补写得是这个进程头一回写工程。
    const [first, second] = await whole(t);
    assert.ok(killed.equals(landed ? second : first), '磁盘上是完整的一份');
    assert.ok(half < second.length, '只写了一半');
    assert.ok(again.equals(second), '重开以后写好了');
    t.diagnostic(`重开写好以后还剩 ${JSON.stringify([await halves(), (await readdir(checkout)).filter((name) => name !== SONG)])}`);
  });
}
