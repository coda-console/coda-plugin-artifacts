// 成品格式的测试共用的一套：一个工作目录、一张图、登记好的假格式，和开关模块、看磁盘、看记录的小函数。
import fsp, { mkdir, readFile, realpath, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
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
/** 收尾等它真的写完。产品关的时候只等一小会儿（宿主给的时间短），机器一挤，一张大图写不完就误红；专考那个时限的测试自己给短的。 */
export const PATIENT = { closeMs: 60_000 };

/**
 * 当磁盘能（`clones`）或不能写时复制的那一格大块内容：测试不看跑在什么磁盘上。能的，留底照样真抄一份，看起来一样。
 */
export function shelfOf(state, clones) {
  const matter = matterFor(state);
  return { ...matter, putFile: (id, path, { cheap = false } = {}) => (cheap && !clones ? Promise.resolve(null) : matter.putFile(id, path)) };
}

/**
 * `clones`：当磁盘能不能写时复制。不能的，原图先欠着，第一次改之前才留。
 * `threads(工作目录)`：再多几个会话。`path`、`desk`、`formatOf(台子, 哪一版)`：换成别的成品格式（真的图片适配器），不给就是假的那种。
 */
export async function pictures({ first = photo('原图'), clones = true, threads = () => ({}), path = PATH, desk = createDesk(), flags, edition, roomFor, lighter, busy, untouched, formatOf = (on, which) => derivedFormat(on, { flags, edition: which, roomFor, lighter, busy, untouched }) } = {}) {
  const root = await tempDir();
  const state = join(root, 'state');
  const checkout = join(root, 'work');
  const file = join(checkout, path);
  await Promise.all([mkdir(state), mkdir(dirname(file), { recursive: true })]);
  await writeFile(file, first);
  const { host } = mockCoda({ state, threads: { s1: workspaceOf(checkout), ...threads(checkout) } });
  let format = formatOf(desk, edition);
  let unregister = registerFormat(format);
  let serial = 0;
  /** 一份登记的那几样：会话 `session` 照工作目录 `root` 里的 `at` 打开。 */
  const viewOf = (session, root, at) => {
    const id = fileIdOf(root, at);
    const documents = async () => (await env.buffer.snapshot(id)).documents;
    const history = () => readHistory(state, id, format);
    return {
      session, id, log: join(state, 'files', id, 'ops.jsonl'),
      open: () => env.buffer.open({ session, path: at }),
      documents: async () => Object.fromEntries((await documents()).map(({ path: one, data }) => [one, data])),
      problem: async () => (await env.buffer.snapshot(id)).problem?.code ?? null,
      write: (writes, options) => env.buffer.write(id, writes, { actor: 'person', session, ...options }),
      /** 人的一个动作。`tab`：{ stack, origin }。 */
      async act(tab, action, more = {}) {
        const src = format.baseOf(new Map((await documents()).map(({ path: one, data }) => [one, data])));
        return env.buffer.act(id, { session, writeId: `w-${serial += 1}`, src, ...tab, action, ...more });
      },
      steps: (stack) => env.buffer.steps(id, stack),
      /** 核对一次磁盘（和监听到变化一样）。 */
      check: () => env.buffer.snapshot(id, { checkDisk: true }),
      history,
      async at(v) {
        const found = await history();
        return Object.fromEntries(await stateAt(state, id, v ?? found.head, found));
      },
    };
  };
  const env = {
    ...viewOf('s1', await realpath(checkout), path),
    state, checkout, file, host, clones, desk, first,
    buffer: null,
    get format() { return format; },
    unregister: () => unregister(),
    useEdition(next) {
      unregister();
      format = formatOf(desk, next);
      unregister = registerFormat(format);
    },
    start(options = {}) {
      env.buffer = createBuffer({ host, state, matter: shelfOf(state, clones), ...OPTIONS, ...options });
      return env.buffer;
    },
    /** 同一个文件的另一份登记：别的跟着这一份走。`root` 是另一个工作目录。 */
    beside: async (session, root, at) => Object.assign(Object.create(env), viewOf(session, await realpath(root), at)),
    disk: () => readFile(file),
    /** 外面整份换上一张。 */
    async put(bytes) {
      const temp = join(root, `outside-${serial += 1}`);
      await writeRaw(temp, bytes);
      await rename(temp, file);
    },
    matter: matterFor(state),
  };
  return env;
}

export const layer = (id, color, at = 'n', more = {}) => ({ op: 'set', path: `layers/${id}`, data: { kind: 'stroke', color, at, ...more } });
