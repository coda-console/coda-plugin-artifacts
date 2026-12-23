// 生成文本状态目录样本：用「每版存一份全文」的实现（提交 8539204）真实跑一遍，存进 test/fixtures/state-text-full/。
// 用法：git archive 8539204 plugin | tar -x -C <空目录>，再 node test/support/make-text-sample.mjs --plugin <空目录>/plugin
// - 所有文件都是那份插件代码写出来的，不手写：人打字、助手写、外部改动、恢复旧版本、批里先后改两次，正文比 4 KiB 大（进 blob），也缩到过 4 KiB 以下。
// - 输出里不放本机路径：meta.json 的 checkout 换成占位 <WORKSPACE>。文件编号是生成时那个临时目录算出的；测试载入时换（test/text-storage.test.mjs）。
import { cp, mkdir, mkdtemp, readFile, readdir, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { mockCoda, request, workspaceOf } from './mock-coda.mjs';
import { SAMPLE_FILE, readText } from './text-sample.mjs';

const args = process.argv.slice(2);
if (args[0] !== '--plugin' || !args[1]) throw new Error('用法：node test/support/make-text-sample.mjs --plugin <提交 8539204 的 plugin 目录>');
const plugin = resolve(args[1]);
const load = (name) => import(pathToFileURL(join(plugin, 'lib', name)).href);
const [{ createBuffer }, { createComments }, { filesHandler }, { registerFormat }, { markdownFormat }] = await Promise.all(
  ['buffer.mjs', 'comments.mjs', 'service.mjs', 'formats/index.mjs', 'formats/markdown.mjs'].map(load),
);
if (markdownFormat.diffText) throw new Error(`${plugin} 已经会存差异了，样本要用之前的实现生成`);
registerFormat(markdownFormat);

const workspace = await realpath(await mkdtemp(join(tmpdir(), 'text-sample-ws-')));
const state = await realpath(await mkdtemp(join(tmpdir(), 'text-sample-state-')));
const file = join(workspace, SAMPLE_FILE);
const lines = Array.from({ length: 90 }, (_, n) => (n % 15 === 0 ? `## 第 ${n / 15 + 1} 节` : `第 ${n} 行：缓冲层把文件当整份文字处理。`));
await writeFile(file, `${lines.join('\r\n')}\r\n`);

const mock = mockCoda({ state, threads: { s1: workspaceOf(workspace) } });
const buffer = createBuffer({ host: mock.host, state, writeDelayMs: 60_000, watchDelayMs: 60_000 });
const handler = filesHandler(buffer, createComments({ host: mock.host, state, buffer }), state);
const svc = async (method, path, body) => {
  const response = await request(handler, method, path, body);
  if (response.status !== 200) throw new Error(`${path}：${JSON.stringify(await response.json())}`);
  return response.json();
};
const { id } = await buffer.open({ session: 's1', path: SAMPLE_FILE });
let text = (await svc('GET', `/files/${id}/snapshot`)).documents[0].data.text;
const set = (next) => {
  text = next;
  return { op: 'set', path: 'text/body', data: { text } };
};
const person = async (next) => {
  await svc('POST', `/files/${id}/write`, { session: 's1', writes: [set(next)] });
  await buffer.flush(id);
};
for (let n = 0; n < 5; n += 1) await person(text.replace('第 40 行：', `第 40 行：打字${n} `));
await buffer.write(id, [set(text.replace('## 第 3 节', '## 第三节 😀'))], { actor: 'agent', session: 's2' });
// 一批里对同一份正文写两次。
await svc('POST', `/files/${id}/write`, { session: 's1', writes: [set(`${text}批里第一次\r\n`), set(`${text}批里第二次\n`)] });
await buffer.flush(id);
await writeFile(file, text.replace('第 7 行', '外部程序改的第 7 行'));
await buffer.open({ session: 's1', path: SAMPLE_FILE });
text = (await svc('GET', `/files/${id}/snapshot`)).documents[0].data.text;
await person('删到只剩一行\n');
await buffer.restore(id, { version: 4, actor: 'person', session: 's1' });
text = (await svc('GET', `/files/${id}/snapshot`)).documents[0].data.text;
await person(`${text}恢复之后接着写\r\n`);
const expected = await readText(svc, id);
await buffer.close();

const target = fileURLToPath(new URL('../fixtures/state-text-full/', import.meta.url));
await rm(target, { recursive: true, force: true });
await mkdir(target, { recursive: true });
await cp(join(state, 'files', id), join(target, 'state'), { recursive: true });
await cp(file, join(target, SAMPLE_FILE));
const metaPath = join(target, 'state', 'meta.json');
await writeFile(metaPath, (await readFile(metaPath, 'utf8')).replaceAll(JSON.stringify(workspace).slice(1, -1), '<WORKSPACE>'));
await writeFile(join(target, 'expected.json'), JSON.stringify({ id, ...expected }, null, 2) + '\n');
await writeFile(join(target, 'README.md'), `# 文本状态目录样本（每版存全文）

由提交 8539204 的插件代码真实跑出来的一个 Markdown 文件的状态目录（\`state/\` 是 \`files/<编号>/\`），和跑完时的文件、读出来的预期（\`expected.json\`）。
那时版本记录里每个版本的正文是一份全文；\`test/text-storage.test.mjs\` 用现在的代码读它、接着往里写，核对一字不差。
重新生成见 \`test/support/make-text-sample.mjs\` 开头；编号和时间会变，整个目录一起提交。
`);
await Promise.all([workspace, state].map((dir) => rm(dir, { recursive: true, force: true })));
console.log(`写好了：版本到 ${expected.current}，${(await readdir(join(target, 'state', 'blobs'))).length} 个 blob`);
