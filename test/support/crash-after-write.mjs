// 端到端恢复用例的子进程（test/recover.test.mjs）：打开白板、写一批，不等写回、不调 close 就退出，
// 和插件更新时宿主重启、模块没有关停机会一样。参数：状态目录、工作目录。
import { createBuffer } from '../../plugin/lib/buffer.mjs';
import { mockCoda, workspaceOf } from './mock-coda.mjs';

const [state, workspace] = process.argv.slice(2);
const { host } = mockCoda({ state, threads: { s1: workspaceOf(workspace) } });
const buffer = createBuffer({ host, state, writeDelayMs: 60_000 });
const { id } = await buffer.open({ session: 's1', path: 'board.board.json' });
await buffer.write(id, [{ op: 'update', path: 'elements/e3', patch: { text: '崩溃前写的' } }], { actor: 'person', session: 's1' });
process.exit(0);
