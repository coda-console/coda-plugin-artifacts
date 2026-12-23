// 掐进程用例的子进程（test/markdown-sync-buffer.test.mjs）：照收到的请求体做一次带写入编号的写，在指定的时刻杀掉自己。
// 参数：状态目录、工作目录、掐法、请求体（JSON）。掐法：
// - before：这一批追加进版本记录之前；
// - half：追加到一半（行写了一半，进程就没了）；
// - after：追加完、回执发出之前；
// - <数字>：调了 write 之后过这么多轮事件循环。
import fs from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { createBuffer } from '../../plugin/lib/buffer.mjs';
import { mockCoda, workspaceOf } from './mock-coda.mjs';

const [state, workspace, mode, body] = process.argv.slice(2);
const { writes, session, origin, writeId } = JSON.parse(body);
const die = () => process.kill(process.pid, 'SIGKILL');

const { appendFile } = fs.promises;
fs.promises.appendFile = async (path, text, ...rest) => {
  if (!String(path).endsWith('ops.jsonl') || !text.includes(writeId)) return appendFile(path, text, ...rest);
  if (mode === 'before') die();
  if (mode === 'half') await appendFile(path, text.slice(0, text.length >> 1)).then(die);
  await appendFile(path, text, ...rest);
  if (mode === 'after') die();
};
syncBuiltinESMExports();

const { host } = mockCoda({ state, threads: { s1: workspaceOf(workspace) } });
const buffer = createBuffer({ host, state, writeDelayMs: 60_000 });
const { id } = await buffer.open({ session: 's1', path: 'notes.md' });
const done = buffer.write(id, writes, { actor: 'person', session, origin, writeId });
if (/^\d+$/.test(mode)) {
  let left = Number(mode);
  const count = () => (left-- > 0 ? setImmediate(count) : die());
  count();
}
await done;
die(); // 随机时刻没掐着的（写比预想的快）：回执也不发
