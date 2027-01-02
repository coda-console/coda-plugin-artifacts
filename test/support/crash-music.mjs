// 音乐写回写到一半的子进程（test/music-crash.test.mjs）：打开、剪一刀写好，再做一步，写到 `point` 那一步停住、喊一声，等着被杀。
// 参数：状态目录、工作目录、停在哪一步。只换这个进程里的 fs，产品代码一个字不改。
import fs from 'node:fs';
import fsPromises from 'node:fs/promises';
import { syncBuiltinESMExports } from 'node:module';
import { basename } from 'node:path';
import { Writable } from 'node:stream';
import { createBuffer } from '../../plugin/lib/buffer.mjs';
import { registerFormat } from '../../plugin/lib/formats/index.mjs';
import { musicFormat } from '../../plugin/lib/formats/music.mjs';
import { matterFor } from '../../plugin/lib/matter.mjs';
import { mockCoda, workspaceOf } from './mock-coda.mjs';

const [state, workspace, point] = process.argv.slice(2), SONG = '曲.dawproject';
const made = (path) => /\/made\/[0-9a-f]+\.part$/.test(String(path)); // 写出来、还没换上去的那一份
const park = () => new Promise(() => {
  process.stdout.write('parked\n');
  setInterval(() => {}, 1000);
});
const { createWriteStream, createReadStream } = fs, { rename } = fsPromises;
const STOPS = {
  写到一半() {
    fs.createWriteStream = (path, ...rest) => {
      if (!made(path)) return createWriteStream(path, ...rest);
      const out = createWriteStream(path, ...rest);
      // 头一截真的落了盘才停。
      return new Writable({ write: (chunk) => void out.write(chunk.subarray(0, Math.ceil(chunk.length / 2)), park) });
    };
  },
  读回来核对之前: () => (fs.createReadStream = (path, ...rest) => (made(path) ? { async* [Symbol.asyncIterator]() { await park(); } } : createReadStream(path, ...rest))),
  换上去之前: () => (fsPromises.rename = async (from, to) => (basename(String(to)) === SONG ? park() : rename(from, to))),
  换上去以后: () => (fsPromises.rename = async (from, to) => (await rename(from, to), basename(String(to)) === SONG ? park() : undefined)),
};

registerFormat(musicFormat);
const { host } = mockCoda({ state, threads: { s1: workspaceOf(workspace) } });
const buffer = createBuffer({ host, state, matter: matterFor(state), writeDelayMs: 60_000, idleMs: 60_000, heartbeatMs: 60_000, watchDelayMs: 60_000 });
const { id } = await buffer.open({ session: 's1', path: SONG });
const { src } = (await buffer.snapshot(id)).documents.find(({ path }) => path === 'timeline').data;
const step = (n, op) => buffer.act(id, { session: 's1', writeId: `w${n}`, stack: 'st', src, action: { do: 'edit', edit: { src, id: `e${n}`, op } } });
await step(1, { cut: [[4, 8]] });
await buffer.flush(id);
STOPS[point]();
syncBuiltinESMExports();
await step(2, { cut: [[20, 22]] });
await buffer.flush(id);
process.stdout.write('没停住\n');
process.exit(1);
