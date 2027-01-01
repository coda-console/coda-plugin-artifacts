// 三维写回写到一半进程被杀（真的杀一个子进程，不是假装抛错）：磁盘上是一份完整的；重开以后接着写成改过的那份。
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdir, readdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { createBuffer } from '../plugin/lib/buffer.mjs';
import { registerFormat } from '../plugin/lib/formats/index.mjs';
import { threeDFormat } from '../plugin/lib/formats/three-d.mjs';
import { matterFor } from '../plugin/lib/matter.mjs';
import { build } from '../plugin/lib/three-d/build.mjs';
import { builder, glb } from './fixtures/three-d/make.mjs';
import { mockCoda, tempDir, workspaceOf } from './support/mock-coda.mjs';

const CHILD = fileURLToPath(new URL('./support/crash-three-d.mjs', import.meta.url));

function room() {
  const b = builder();
  const seat = b.mesh([b.shape([0.6, 1, 0.6], 12)], 'seat');
  const left = b.node({ name: 'left', mesh: seat, translation: [-2.5, 0, 0] });
  const right = b.node({ name: 'right', mesh: seat, translation: [2.5, 0, 0] });
  b.roots(b.node({ name: 'room' }, [left, right]));
  const made = b.finish();
  return glb(made.json, made.bin);
}

for (const [point, landed] of [['算到一半', false], ['抄到一半', false], ['改名之前', false], ['改名之后', true]]) {
  test(`写回${point}进程被杀：磁盘上是一份完整的，重开接着写好`, async (t) => {
    const root = await tempDir(), state = join(root, 'state'), checkout = join(root, 'work'), path = join(checkout, 'a.glb');
    await Promise.all([mkdir(state), mkdir(checkout)]);
    const original = room();
    await writeFile(path, original);
    const { documents } = threeDFormat.parse(original);
    const left = [...documents].find(([, data]) => data.name === 'left')[0];
    const wanted = Buffer.from(build(original, new Map(documents).set(left, { ...documents.get(left), move: [0, 0.5, 0] })));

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

    assert.ok((await readFile(path)).equals(landed ? wanted : original), '磁盘上是完整的一份');
    const leftovers = async () => ({
      beside: (await readdir(checkout)).filter((name) => name !== 'a.glb').length,
      made: (await readdir(join(state, 'files')).then((ids) => readdir(join(state, 'files', ids[0], 'made'))).catch(() => [])).filter((name) => name.endsWith('.part')).length,
    });
    const killed = await leftovers();

    const off = registerFormat(threeDFormat);
    const buffer = createBuffer({ host: mockCoda({ state, threads: { s1: workspaceOf(checkout) } }).host, state, matter: matterFor(state), writeDelayMs: 60_000, idleMs: 60_000, heartbeatMs: 60_000, watchDelayMs: 60_000 });
    t.after(async () => { await buffer.close(); off(); });
    const { id } = await buffer.open({ session: 's1', path: 'a.glb' });
    await buffer.flush(id);
    const snapshot = await buffer.snapshot(id);
    assert.deepEqual([snapshot.saved, snapshot.version, snapshot.problem], [true, 2, null]);
    assert.ok((await readFile(path)).equals(wanted), '重开以后写好了');
    t.diagnostic(`杀掉时剩下 ${JSON.stringify(killed)}；重开写好以后 ${JSON.stringify(await leftovers())}`);
  });
}
