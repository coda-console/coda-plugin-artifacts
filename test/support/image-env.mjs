// 图片适配器的测试共用的：真的缓冲层、批注、工具、路由、算图进程，图片格式在这里登记（产品里还没登记）。
import { mkdir, readFile, realpath, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { createBuffer } from '../../plugin/lib/buffer.mjs';
import { createComments } from '../../plugin/lib/comments.mjs';
import { fileIdOf } from '../../plugin/lib/files.mjs';
import { imageFormatOn } from '../../plugin/lib/formats/image.mjs';
import { registerFormat } from '../../plugin/lib/formats/index.mjs';
import { deskFor } from '../../plugin/lib/image/desk.mjs';
import { sharedMade } from '../../plugin/lib/matter.mjs';
import { filesHandler } from '../../plugin/lib/service.mjs';
import { registerTools } from '../../plugin/lib/tools.mjs';
import { PATIENT, shelfOf } from './derived-env.mjs';
import { kindOf, mockCoda, request, tempDir, workspaceOf } from './mock-coda.mjs';

/** `files`：{ 工作目录里的名字: 字节 }；头一个是图。`desk`：不给就是真的（会起进程）。`clones`：当磁盘能不能写时复制，不看跑在什么磁盘上；`platform`：当场叫会话的那一半（platform.mjs），不给就叫不动；`pause`：再叫之前怎么等，不给就真等；`adapt`：登记之前在格式外面再包一层（回答里的 `format` 还是没包的）。 */
export async function imageEnv(t, files, { desk: given, other, clones = true, platform, pause, derived, born, adapt = (format) => format } = {}) {
  const root = await tempDir(), state = join(root, 'state'), checkout = join(root, 'work');
  await Promise.all([mkdir(state), mkdir(checkout)]);
  for (const [name, bytes] of Object.entries(files)) {
    await mkdir(dirname(join(checkout, name)), { recursive: true });
    await writeFile(join(checkout, name), bytes);
  }
  const mock = mockCoda({ state, threads: { s1: workspaceOf(checkout), s2: workspaceOf(checkout) }, platform }), { host } = mock;
  const spawned = [], spawn = host.spawn;
  const desk = given ?? deskFor({ spawn: (...args) => (spawned.push(args), spawn(...args)) });
  const format = imageFormatOn(desk, { made: sharedMade(state) }), matter = shelfOf(state, clones);
  let unregister = registerFormat(adapt(format));
  const buffer = createBuffer({ host, state, matter, writeDelayMs: 60_000, idleMs: 60_000, heartbeatMs: 60_000, watchDelayMs: 60_000, derived: { ...PATIENT, ...derived } });
  const comments = createComments({ host, state, buffer, pause, ...(born ? { born } : {}) }), handler = filesHandler(buffer, comments, state);
  await registerTools(host, { buffer, comments });
  let swapped = false;
  t.after(async () => {
    await buffer.close().catch((error) => { if (!swapped) throw error; });
    await desk.close();
    unregister();
    other?.();
  });
  const path = Object.keys(files)[0], file = join(checkout, path), id = fileIdOf(await realpath(checkout), path);
  return {
    mock, host, state, checkout, buffer, comments, handler, matter, format, desk, spawned, id, file, path,
    /** 换一版插件：登记另一个适配器。先关掉开着的。 */
    edition(other) {
      swapped = true; // 开头那份早就关了，关的时候有没有没写进去的，由换的人看
      unregister();
      unregister = registerFormat(other);
    },
    open: () => buffer.open({ session: 's1', path }),
    call: (operation, input = {}, session = 's1') => mock.invoke(kindOf(operation), operation, { file: path, ...input }, session),
    ask: (method, route, body) => request(handler, method, route, body),
    disk: () => readFile(file),
    documents: async () => new Map((await buffer.snapshot(id)).documents.map(({ path: at, data }) => [at, data])),
  };
}
