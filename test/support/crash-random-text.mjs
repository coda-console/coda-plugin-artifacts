// 随机掐进程用例的子进程（test/text-storage.test.mjs）：接着上一个子进程留下的状态往下写，每拿到一个回执报一行，
// 写到第 `acks` 个之后，在下一次写进行到一半时（过 `ticks` 轮事件循环）杀掉自己。参数：状态目录、工作目录、种子。
import { writeSync } from 'node:fs';
import { createBuffer } from '../../plugin/lib/buffer.mjs';
import { registerFormat } from '../../plugin/lib/formats/index.mjs';
import { TEXT_PATH, markdownFormat } from '../../plugin/lib/formats/markdown.mjs';
import { mockCoda, workspaceOf } from './mock-coda.mjs';
import { random } from './random.mjs';
import { mutate } from './text-edits.mjs';

const [state, workspace, seed] = process.argv.slice(2);
registerFormat(markdownFormat);
const { host } = mockCoda({ state, threads: { s1: workspaceOf(workspace) } });
const buffer = createBuffer({ host, state, writeDelayMs: 60_000 });
const { id } = await buffer.open({ session: 's1', path: 'notes.md' });
const rng = random(Number(seed));
const report = (line) => writeSync(1, `${JSON.stringify(line)}\n`);
let { text } = (await buffer.snapshot(id)).documents[0].data;
const history = [text];
report({ opened: true });
const acks = 1 + rng.int(12);
const ticks = rng.int(40);
for (let n = 0; ; n += 1) {
  if (n === acks) {
    let left = ticks;
    const die = () => (left-- > 0 ? setImmediate(die) : process.kill(process.pid, 'SIGKILL'));
    die();
  }
  text = mutate(rng, text, history);
  history.push(text);
  const receipt = await buffer.write(id, [{ op: 'set', path: TEXT_PATH, data: { text } }], { actor: 'person', session: 's1' });
  report({ version: receipt.version, hash: receipt.hashes[TEXT_PATH] });
  if (rng.int(3) === 0) await buffer.flush(id);
}
