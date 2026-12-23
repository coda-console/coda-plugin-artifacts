// 掐进程用例的子进程（test/text-storage.test.mjs）：人在文首打字、外部程序在文末加行，交错进行，两边带各自的记号。
// 每个落定的记号报一行（人的：拿到回执；外部的：文件换好了），报过若干个之后在之后某一步进行到一半时杀掉自己。
// 参数：状态目录、工作目录、种子。
import { writeSync } from 'node:fs';
import { readFile, rename, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { createBuffer } from '../../plugin/lib/buffer.mjs';
import { registerFormat } from '../../plugin/lib/formats/index.mjs';
import { TEXT_PATH, markdownFormat } from '../../plugin/lib/formats/markdown.mjs';
import { mockCoda, workspaceOf } from './mock-coda.mjs';
import { random } from './random.mjs';

const [state, workspace, seed] = process.argv.slice(2);
registerFormat(markdownFormat);
const { host } = mockCoda({ state, threads: { s1: workspaceOf(workspace) } });
const buffer = createBuffer({ host, state, writeDelayMs: 60_000 });
const { id } = await buffer.open({ session: 's1', path: 'notes.md' });
const file = join(workspace, 'notes.md');
const rng = random(Number(seed));
const report = (mark) => writeSync(1, `${JSON.stringify(mark)}\n`);
const acks = 2 + rng.int(10);
const ticks = rng.int(60);
for (let n = 0; ; n += 1) {
  if (n === acks) {
    let left = ticks;
    const die = () => (left-- > 0 ? setImmediate(die) : process.kill(process.pid, 'SIGKILL'));
    die();
  }
  if (rng.int(3) === 0) {
    const mark = `外部 ${seed}-${n}`;
    await writeFile(`${file}.external`, `${await readFile(file, 'utf8')}${mark}\n`);
    await rename(`${file}.external`, file);
    report(mark);
    if (rng.int(3) > 0) await buffer.snapshot(id, { checkDisk: true }); // 有时没来得及并进来就被掐
  } else {
    const mark = `打字 ${seed}-${n}`;
    // 整份写和视图一样带 ifMatch（lib/text/sync.mjs）：取快照不进队列，拿到时监听触发的合并可能还在读文件，
    // 不带的话会照合并前的旧内容整份盖掉外部刚加的行——那是这次写本身要删它，不是丢。撞上了重取重写。
    for (;;) {
      const { data, sha256: ifMatch } = (await buffer.snapshot(id)).documents[0];
      try {
        await buffer.write(id, [{ op: 'set', path: TEXT_PATH, data: { text: `${mark}\n${data.text}` }, ifMatch }], { actor: 'person', session: 's1' });
        break;
      } catch (error) {
        if (error.code !== 'conflict') throw error;
      }
    }
    report(mark);
    if (rng.int(4) === 0) await buffer.flush(id);
  }
}
