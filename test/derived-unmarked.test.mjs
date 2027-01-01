// 写成了、写回标记没记上就退出，记录又缺了一版（只能看）：外面再换文件以后，还认得磁盘上那份是照哪一版写的。
import assert from 'node:assert/strict';
import { readFile, writeFile } from 'node:fs/promises';
import test from 'node:test';
import { layer, pictures } from './support/derived-env.mjs';
import { photo } from './support/derived-format.mjs';

const read = async (env) => { const { saved, problem, version } = await env.buffer.snapshot(env.id); return { saved, code: problem?.code ?? null, version }; };
async function begin(t) {
  const env = await pictures({});
  t.after(async () => { env.desk.go(); await env.buffer?.close().catch(() => {}); env.unregister(); });
  env.start();
  await env.open();
  return env;
}
for (const mark of ['标记没来得及记', '标记记上了']) for (const next of ['换回第 2 版那张', '换上一张新的']) {
  test(`写成了、${mark}，记录又缺了一版：${next}以后还说得对`, async (t) => {
    const env = await begin(t);
    await env.write([layer('a', 'red')]); await env.buffer.flush(env.id);
    const second = await env.disk();
    await env.write([layer('b', 'blue')]); await env.buffer.flush(env.id);
    await env.write([layer('c', 'green')]); await env.buffer.flush(env.id);
    assert.deepEqual(await read(env), { saved: true, code: null, version: 4 });
    await env.buffer.close();
    const text = (await readFile(env.log, 'utf8')).split('\n');
    const torn = (line) => line.endsWith('}') && !line.includes('"type":') && JSON.parse(line).v === 2;
    const last = text.findLastIndex((line) => line.includes('"type":"written"'));
    await writeFile(env.log, text.filter((_, i) => mark === '标记记上了' || i !== last).map((line) => (torn(line) ? line.slice(0, 40) : line)).join('\n'));
    env.start(); await env.open();
    const opened = await read(env);
    await env.put(next === '换上一张新的' ? photo('新的') : second);
    await env.check();
    t.diagnostic(JSON.stringify({ opened, after: await read(env) }));
    assert.equal(opened.saved, true, '打开时');
    assert.equal((await read(env)).saved, true, '换了以后');
  });
}
