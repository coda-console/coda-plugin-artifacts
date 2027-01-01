// 三维写回写到一半的子进程（test/three-d-crash.test.mjs）：打开、交一笔，写回走到 `point` 那一步停住、喊一声，等着被杀。
// 参数：状态目录、工作目录、停在哪一步，可再给一段 JSON（{ set：交哪一笔，cut：写到几成时停 }）。只换这个进程里的 fs，产品代码一个字不改。
import fsPromises from 'node:fs/promises';
import { syncBuiltinESMExports } from 'node:module';
import { basename } from 'node:path';

const [state, workspace, point, more = '{}'] = process.argv.slice(2);
const { set, cut = 0.5 } = JSON.parse(more);
const park = () => new Promise(() => {
  process.stdout.write('parked\n');
  setInterval(() => {}, 1000);
});
const half = (data) => data.subarray(0, Math.floor(data.length * cut));
const { writeFile, copyFile, rename, readFile } = fsPromises;
const made = (path) => /\/made\/[0-9a-f]+\.part$/.test(String(path)); // 算出来的那一份
const beside = (path) => /^a\.glb\.[0-9a-f]{12}\.tmp$/.test(basename(String(path))); // 工作目录里的临时文件
if (point === '算到一半') fsPromises.writeFile = async (path, data, ...rest) => (made(path) ? (await writeFile(path, half(data), ...rest), park()) : writeFile(path, data, ...rest));
// 同一块盘上出好的那份是改名过来的，抄只在跨盘时有：让那一下改名说跨盘。
if (point === '抄到一半') {
  fsPromises.rename = async (from, to) => {
    if (made(from)) throw Object.assign(new Error('跨盘'), { code: 'EXDEV' });
    return rename(from, to);
  };
  fsPromises.copyFile = async (from, to, ...rest) => (beside(to) ? (await writeFile(to, half(await readFile(from))), park()) : copyFile(from, to, ...rest));
}
if (point === '改名之前') fsPromises.rename = async (from, to) => (basename(String(to)) === 'a.glb' ? park() : rename(from, to));
if (point === '改名之后') fsPromises.rename = async (from, to) => (await rename(from, to), basename(String(to)) === 'a.glb' ? park() : undefined);
syncBuiltinESMExports();

const { createBuffer } = await import('../../plugin/lib/buffer.mjs');
const { registerFormat } = await import('../../plugin/lib/formats/index.mjs');
const { threeDFormat } = await import('../../plugin/lib/formats/three-d.mjs');
const { matterFor } = await import('../../plugin/lib/matter.mjs');
const { mockCoda, workspaceOf } = await import('./mock-coda.mjs');

registerFormat(threeDFormat);
const { host } = mockCoda({ state, threads: { s1: workspaceOf(workspace) } });
const buffer = createBuffer({ host, state, matter: matterFor(state), writeDelayMs: 60_000, idleMs: 60_000, heartbeatMs: 60_000, watchDelayMs: 60_000 });
const { id } = await buffer.open({ session: 's1', path: 'a.glb' });
const { documents } = await buffer.snapshot(id);
const src = documents.find(({ path }) => path === 'model').data.src;
const part = set ? null : documents.find(({ data }) => data.name === 'left').path;
await buffer.act(id, { session: 's1', writeId: 'w1', stack: 'st', src, action: { do: 'put', set: set ?? { [part]: { 'move.1': 0.5 } } } });
await buffer.flush(id);
process.stdout.write('没停住\n');
process.exit(1);
