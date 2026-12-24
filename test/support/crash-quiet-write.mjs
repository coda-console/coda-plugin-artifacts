// 等文件静下来那一段被掐的子进程（test/quiet-write.test.mjs）：人打了字还没落盘；第三个参数是 waiting 时，外部程序就地写到一半，
// 模块正等它静下来（计时给得很长），这时人又打了一次。到了地方报一行，之后等着被杀。参数：状态目录、工作目录、模式。
import { writeSync } from 'node:fs';
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { createBuffer } from '../../plugin/lib/buffer.mjs';
import { TEXT_PATH } from '../../plugin/lib/formats/markdown.mjs';
import { mockCoda, workspaceOf } from './mock-coda.mjs';

const [state, workspace, mode] = process.argv.slice(2);
const LIMIT = 600_000;
const { host } = mockCoda({ state, threads: { s1: workspaceOf(workspace) } });
const report = () => writeSync(1, 'ready\n');
let deferred;
const putOff = new Promise((resolve) => { deferred = resolve; });
const clock = {
  setTimeout: (run, ms) => {
    if (ms === LIMIT) deferred(); // 开始推迟
    return setTimeout(run, ms);
  },
  clearTimeout,
};
const buffer = createBuffer({ host, state, writeDelayMs: LIMIT * 2, watchDelayMs: LIMIT * 2, quietMs: LIMIT - 1, quietLimitMs: LIMIT, clock });
const { id } = await buffer.open({ session: 's1', path: 'notes.md' });
const type = async (words) => {
  const [{ data }] = (await buffer.snapshot(id)).documents;
  await buffer.write(id, [{ op: 'set', path: TEXT_PATH, data: { text: `${words}\n\n${data.text}` } }], { actor: 'person', session: 's1' });
};
await type('人打的。');
if (mode === 'waiting') {
  await writeFile(join(workspace, 'notes.md'), '# 标');
  buffer.snapshot(id, { checkDisk: true }); // 一直等着
  await putOff;
  await type('等着的时候打的。');
}
report();
