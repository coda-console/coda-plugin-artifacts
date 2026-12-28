// 图片适配器的测试共用的：真的缓冲层、批注、工具、路由、算图进程，图片格式在这里登记（产品里还没登记）。
// 底子那一支还没给的两样在这里垫：出图时把取字节的 piece 换成取路径的 source，和 buffer.original。
import { mkdir, readFile, realpath, writeFile } from 'node:fs/promises';
import { basename, dirname, join } from 'node:path';
import { createBuffer } from '../../plugin/lib/buffer.mjs';
import { createComments } from '../../plugin/lib/comments.mjs';
import { fileIdOf } from '../../plugin/lib/files.mjs';
import { imageFormatOn } from '../../plugin/lib/formats/image.mjs';
import { registerFormat } from '../../plugin/lib/formats/index.mjs';
import { deskFor } from '../../plugin/lib/image/desk.mjs';
import { matterFor } from '../../plugin/lib/matter.mjs';
import { filesHandler } from '../../plugin/lib/service.mjs';
import { registerTools } from '../../plugin/lib/tools.mjs';
import { kindOf, mockCoda, request, tempDir, workspaceOf } from './mock-coda.mjs';

/** `files`：{ 工作目录里的名字: 字节 }；头一个是图。`desk`：不给就是真的（会起进程）。 */
export async function imageEnv(t, files, { desk: given, other } = {}) {
  const root = await tempDir(), state = join(root, 'state'), checkout = join(root, 'work');
  await Promise.all([mkdir(state), mkdir(checkout)]);
  for (const [name, bytes] of Object.entries(files)) {
    await mkdir(dirname(join(checkout, name)), { recursive: true });
    await writeFile(join(checkout, name), bytes);
  }
  const mock = mockCoda({ state, threads: { s1: workspaceOf(checkout), s2: workspaceOf(checkout) } }), { host } = mock;
  const spawned = [], spawn = host.spawn;
  const desk = given ?? deskFor({ spawn: (...args) => (spawned.push(args), spawn(...args)) });
  const real = imageFormatOn(desk), matter = matterFor(state);
  const source = (id) => async (key) => (await matter.find(id, key)).path;
  const format = { ...real, render: (documents, { to, ...rest }) => real.render(documents, { to, source: source(basename(dirname(dirname(to)))), ...rest }) };
  const unregister = registerFormat(format);
  const buffer = createBuffer({ host, state, writeDelayMs: 60_000, idleMs: 60_000, heartbeatMs: 60_000, watchDelayMs: 60_000 });
  buffer.original ??= async (id, src, run) => run((await matter.find(id, src)).path);
  const comments = createComments({ host, state, buffer }), handler = filesHandler(buffer, comments, state);
  await registerTools(host, { buffer, comments });
  t.after(async () => {
    await buffer.close();
    await desk.close();
    unregister();
    other?.();
  });
  const path = Object.keys(files)[0], file = join(checkout, path), id = fileIdOf(await realpath(checkout), path);
  return {
    mock, host, state, checkout, buffer, comments, handler, matter, format, desk, spawned, id, file, path,
    open: () => buffer.open({ session: 's1', path }),
    call: (operation, input = {}, session = 's1') => mock.invoke(kindOf(operation), operation, { file: path, ...input }, session),
    ask: (method, route, body) => request(handler, method, route, body),
    disk: () => readFile(file),
    documents: async () => new Map((await buffer.snapshot(id)).documents.map(({ path: at, data }) => [at, data])),
  };
}
