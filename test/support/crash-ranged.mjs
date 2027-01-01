// 按段读的假格式写到一半、认到一半的子进程（test/derived-ranged.test.mjs）：打开、交一笔，走到 `point` 那一步停住、喊一声，等着被杀。
// 参数：状态目录、工作目录、停在哪一步。只换这个进程里的 fs。
// 「认到一半」是先交一笔，再让外面换上 `big('b')`，认它的时候停住。
import fsPromises, { writeFile } from 'node:fs/promises';
import { syncBuiltinESMExports } from 'node:module';
import { basename, join } from 'node:path';

const [state, workspace, point] = process.argv.slice(2);
const park = () => new Promise(() => {
  process.stdout.write('parked\n');
  setInterval(() => {}, 1000);
});
const { rename } = fsPromises;
const target = (path) => basename(String(path)) === 'a.fake.pic';
const made = (path) => /\/made\/[0-9a-f]+\.part$/.test(String(path)); // 画出来的那一份
if (point === '挪到工作目录之前') fsPromises.rename = async (from, to) => (made(from) ? park() : rename(from, to));
if (point === '改名之前') fsPromises.rename = async (from, to) => (target(to) ? park() : rename(from, to));
if (point === '改名之后') fsPromises.rename = async (from, to) => (await rename(from, to), target(to) ? park() : undefined);
syncBuiltinESMExports();

const { createBuffer } = await import('../../plugin/lib/buffer.mjs');
const { registerFormat } = await import('../../plugin/lib/formats/index.mjs');
const { big, rangedDesk, rangedFormat, world } = await import('./ranged-format.mjs');
const { mockCoda, workspaceOf } = await import('./mock-coda.mjs');

const seen = world();
registerFormat(rangedFormat(rangedDesk(), seen));
const { host } = mockCoda({ state, threads: { s1: workspaceOf(workspace) } });
const buffer = createBuffer({ host, state, writeDelayMs: 60_000, idleMs: 60_000, heartbeatMs: 60_000, watchDelayMs: 60_000 });
const { id } = await buffer.open({ session: 's1', path: 'a.fake.pic' });
await buffer.write(id, [{ op: 'set', path: 'layers/a', data: { kind: 'stroke', color: 'red', at: 'n' } }], { actor: 'person', session: 's1' });
if (point === '认到一半') {
  seen.gate = park;
  await writeFile(join(workspace, 'a.fake.pic'), big('b'));
  await buffer.snapshot(id, { checkDisk: true });
}
await buffer.flush(id);
process.stdout.write('没停住\n');
process.exit(1);
