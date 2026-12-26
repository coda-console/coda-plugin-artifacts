// 接上一份的记录接到第几步时进程没了（test/carry.test.mjs）。参数：状态目录、工作目录、文件、第几步退出。
import { createBuffer } from '../../plugin/lib/buffer.mjs';
import { mockCoda, workspaceOf } from './mock-coda.mjs';

const [state, workspace, name, stop] = process.argv.slice(2);
const { host } = mockCoda({ state, threads: { s2: workspaceOf(workspace) } });
let step = 0;
const buffer = createBuffer({ host, state, writeDelayMs: 60_000, carrying: () => { if (step++ === Number(stop)) process.exit(7); } });
await buffer.open({ session: 's2', path: name });
process.exit(0);
