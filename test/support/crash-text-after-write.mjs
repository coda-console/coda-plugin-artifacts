// 文本适配器崩溃恢复用例的子进程（test/text-format.test.mjs）：登记假的文本适配器，打开 notes.fake.txt、写一批，
// 不等写回、不调 close 就退出，和插件更新时宿主重启、模块没有关停机会一样。参数：状态目录、工作目录。
import { createBuffer } from '../../plugin/lib/buffer.mjs';
import { registerFormat } from '../../plugin/lib/formats/index.mjs';
import { mockCoda, workspaceOf } from './mock-coda.mjs';
import { TEXT_PATH, textFormat } from './text-format.mjs';

const [state, workspace] = process.argv.slice(2);
registerFormat(textFormat);
const { host } = mockCoda({ state, threads: { s1: workspaceOf(workspace) } });
const buffer = createBuffer({ host, state, writeDelayMs: 60_000 });
const { id } = await buffer.open({ session: 's1', path: 'notes.fake.txt' });
await buffer.write(id, [{ op: 'set', path: TEXT_PATH, data: { text: '崩溃前写的' } }], { actor: 'person', session: 's1' });
process.exit(0);
