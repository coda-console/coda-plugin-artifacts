// 清掉到期的记录，清到第几步时进程没了（test/lost.test.mjs）。参数：状态目录、工作目录、现在（毫秒）、第几步退出。
import { createBuffer } from '../../plugin/lib/buffer.mjs';
import { createLost } from '../../plugin/lib/lost.mjs';
import { mockCoda, workspaceOf } from './mock-coda.mjs';

const [state, workspace, now, stop] = process.argv.slice(2);
const { host } = mockCoda({ state, threads: { now: workspaceOf(workspace) } });
let count = 0;
const lost = createLost({ host, state, buffer: createBuffer({ host, state }), now: () => Number(now), step: (name) => {
  if (count++ !== Number(stop)) return;
  process.stdout.write(name);
  process.exitCode = 7;
  process.exit(7);
} });
await lost.list('now');
await lost.settled();
process.exit(0);
