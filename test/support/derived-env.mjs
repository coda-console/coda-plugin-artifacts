// 成品格式的测试共用的一套：一个工作目录、一张图、登记好的假格式，和开关模块、看磁盘、看记录的小函数。
import fsp, { mkdir, readFile, realpath, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { createBuffer } from '../../plugin/lib/buffer.mjs';
import { fileIdOf } from '../../plugin/lib/files.mjs';
import { registerFormat } from '../../plugin/lib/formats/index.mjs';
import { readHistory, stateAt } from '../../plugin/lib/history.mjs';
import { matterFor } from '../../plugin/lib/matter.mjs';
import { EXTENSION, createDesk, derivedFormat, photo } from './derived-format.mjs';
import { mockCoda, tempDir, workspaceOf } from './mock-coda.mjs';

// 外面的程序写文件：不走测试给模块安的那些故障。
const { rename, writeFile: writeRaw } = { ...fsp };

export const PATH = `a${EXTENSION}`;
/** 写回、重试都推到很久以后：测试里只在 flush、明说的时候发生。 */
export const OPTIONS = { writeDelayMs: 60_000, idleMs: 60_000, heartbeatMs: 60_000, watchDelayMs: 60_000 };

/**
 * 当磁盘能（`clones`）或不能写时复制的那一格大块内容：测试不看跑在什么磁盘上。能的，留底照样真抄一份，看起来一样。
 */
export function shelfOf(state, clones) {
  const matter = matterFor(state);
  return { ...matter, putFile: (id, path, { cheap = false } = {}) => (cheap && !clones ? Promise.resolve(null) : matter.putFile(id, path)) };
}

/** `clones`：当磁盘能不能写时复制。不能的，原图先欠着，第一次改之前才留。 */
export async function pictures({ first = photo('原图'), clones = true, flags, edition, roomFor, lighter, busy } = {}) {
  const root = await tempDir();
  const state = join(root, 'state');
  const checkout = join(root, 'work');
  await Promise.all([mkdir(state), mkdir(checkout)]);
  const file = join(checkout, PATH);
  await writeFile(file, first);
  const { host } = mockCoda({ state, threads: { s1: workspaceOf(checkout) } });
  const desk = createDesk();
  let format = derivedFormat(desk, { flags, edition, roomFor, lighter, busy });
  let unregister = registerFormat(format);
  const id = fileIdOf(await realpath(checkout), PATH);
  let serial = 0;
  const env = {
    state, checkout, file, host, clones, desk, id, log: join(state, 'files', id, 'ops.jsonl'), first,
    buffer: null,
    get format() { return format; },
    unregister: () => unregister(),
    useEdition(next) {
      unregister();
      format = derivedFormat(desk, { flags, edition: next, roomFor, lighter, busy });
      unregister = registerFormat(format);
    },
    start(options = {}) {
      env.buffer = createBuffer({ host, state, matter: shelfOf(state, clones), ...OPTIONS, ...options });
      return env.buffer;
    },
    open: () => env.buffer.open({ session: 's1', path: PATH }),
    async documents() {
      return Object.fromEntries((await env.buffer.snapshot(id)).documents.map(({ path, data }) => [path, data]));
    },
    problem: async () => (await env.buffer.snapshot(id)).problem?.code ?? null,
    write: (writes, options) => env.buffer.write(id, writes, { actor: 'person', session: 's1', ...options }),
    /** 人的一个动作。`tab`：{ stack, origin }。 */
    async act(tab, action, more = {}) {
      const { documents } = await env.buffer.snapshot(id);
      const src = documents.find(({ path }) => path === 'layers/base')?.data.key;
      return env.buffer.act(id, { session: 's1', writeId: `w-${serial += 1}`, src, ...tab, action, ...more });
    },
    steps: (stack) => env.buffer.steps(id, stack),
    disk: () => readFile(file),
    /** 外面整份换上一张。 */
    async put(bytes) {
      const temp = join(root, `outside-${serial += 1}`);
      await writeRaw(temp, bytes);
      await rename(temp, file);
    },
    /** 核对一次磁盘（和监听到变化一样）。 */
    check: () => env.buffer.snapshot(id, { checkDisk: true }),
    history: () => readHistory(state, id, format),
    async at(v) {
      const history = await env.history();
      return Object.fromEntries(await stateAt(state, id, v ?? history.head, history));
    },
    matter: matterFor(state),
  };
  return env;
}

export const layer = (id, color, at = 'n', more = {}) => ({ op: 'set', path: `layers/${id}`, data: { kind: 'stroke', color, at, ...more } });
