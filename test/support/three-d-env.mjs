// 一份 .glb 从头走到尾的台子：真的缓冲层、批注、工具和路由。
import { mkdir, readFile, realpath, rename, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { createBuffer } from '../../plugin/lib/buffer.mjs';
import { createComments } from '../../plugin/lib/comments.mjs';
import { fileIdOf } from '../../plugin/lib/files.mjs';
import { registerFormat } from '../../plugin/lib/formats/index.mjs';
import { threeDFormat } from '../../plugin/lib/formats/three-d.mjs';
import { readHistory, stateAt } from '../../plugin/lib/history.mjs';
import { filesHandler } from '../../plugin/lib/service.mjs';
import { registerTools } from '../../plugin/lib/tools.mjs';
import { PATIENT, shelfOf } from './derived-env.mjs';
import { kindOf, mockCoda, request, tempDir, workspaceOf } from './mock-coda.mjs';

const QUIET = { writeDelayMs: 60_000, idleMs: 60_000, heartbeatMs: 60_000, watchDelayMs: 60_000 };

/** `clones` 默认当磁盘不能写时复制：原件照样得真的留下。 */
export async function env(t, files, { clones = false, format = threeDFormat, uploads = false } = {}) {
  const root = await tempDir(), state = join(root, 'state'), checkout = join(root, 'work'), uploaded = join(root, 'uploads');
  await Promise.all([mkdir(state), mkdir(checkout), ...(uploads ? [mkdir(uploaded)] : [])]);
  for (const [name, bytes] of Object.entries(files)) await writeFile(join(checkout, name), bytes);
  const where = { ...workspaceOf(checkout), ...(uploads ? { uploadsPath: uploaded } : {}) };
  const mock = mockCoda({ state, threads: { s1: where, s2: where, s3: where } }), { host } = mock;
  const matter = shelfOf(state, clones);
  let buffer, comments, handler;
  async function start() {
    buffer = createBuffer({ host, state, matter, ...QUIET, derived: PATIENT });
    comments = createComments({ host, state, buffer });
    handler = filesHandler(buffer, comments, state);
    await registerTools(host, { buffer, comments });
  }
  const off = registerFormat(format);
  await start();
  let closed = false;
  const close = async () => {
    if (closed) return;
    closed = true;
    await buffer.close();
    off();
  };
  t.after(close);
  const real = await realpath(checkout);
  const api = {
    state, checkout, mock, matter,
    ...(uploads ? { uploads: await realpath(uploaded) } : {}),
    get buffer() { return buffer; },
    get comments() { return comments; },
    close,
    async restart() {
      await buffer.close();
      await start();
    },
    /** 批注账没跟着的时候外面换文件（模块停在记完版本、没记账的当口；下次起来照记录补）：`files` 一份一版。 */
    async behind(path, files) {
      await buffer.close();
      const alone = createBuffer({ host, state, matter, ...QUIET, derived: PATIENT });
      await alone.open({ session: 's1', path });
      for (const bytes of files) {
        await writeFile(join(checkout, path), bytes);
        await alone.snapshot(fileIdOf(real, path), { checkDisk: true });
      }
      await alone.close();
      await start();
      await buffer.open({ session: 's1', path });
    },
    id: (path) => fileIdOf(real, path),
    open: (path) => buffer.open({ session: 's1', path }),
    call: (operation, input, session = 's1') => mock.invoke(kindOf(operation), operation, input, session),
    ask: (method, route, body) => request(handler, method, route, body),
    disk: (path) => readFile(join(checkout, path)),
    /** 外面的程序换了文件：整份写好再改名换上。 */
    async replace(path, bytes) {
      await writeFile(join(checkout, `${path}.new`), bytes);
      await rename(join(checkout, `${path}.new`), join(checkout, path));
      return buffer.snapshot(fileIdOf(real, path), { checkDisk: true });
    },
    documents: async (path) => new Map((await buffer.snapshot(fileIdOf(real, path))).documents.map((doc) => [doc.path, doc.data])),
    async at(path, v) {
      const id = fileIdOf(real, path), history = await readHistory(state, id, format);
      return stateAt(state, id, v, history);
    },
  };
  return api;
}
