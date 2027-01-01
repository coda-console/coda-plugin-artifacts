// 让写盘的某一步失败：往某个文件追加（可以只挑某类行）、改名到某个文件。回答撤掉的函数；叠着用的话按相反的顺序撤。
import fs from 'node:fs/promises';
import { syncBuiltinESMExports } from 'node:module';

function patch(name, hits, code) {
  const original = fs[name];
  const state = { count: 0, rejected: [] }; // rejected：没写成的内容（追加的文本）
  fs[name] = function (...args) {
    if (!hits(...args)) return original.apply(this, args);
    state.count += 1;
    state.rejected.push(String(args[1]));
    return Promise.reject(Object.assign(new Error(`模拟 ${name} 失败`), { code }));
  };
  syncBuiltinESMExports();
  return Object.assign(() => {
    fs[name] = original;
    syncBuiltinESMExports();
  }, { state });
}

/** 追加的文本里写完整的行。 */
export const linesOf = (text) => String(text).split('\n').filter((line) => line.startsWith('{')).map((line) => JSON.parse(line));

// 这次追加带不带 `type` 这类行：'batch' 是版本行，不给就算带。
const matches = (text, type) => type === undefined || linesOf(text).some((line) => (type === 'batch' ? line.type === undefined : line.type === type));

/** 回答的函数带 state：{ count, rejected }。`type`：'writing'、'written' 只让带这类行的追加失败，'batch' 只让带版本行的失败，不给就全失败。 */
export function failAppend(path, type) {
  return patch('appendFile', (file, text) => file === path && matches(text, type), 'EIO');
}

/** 写进 `path` 的真落盘失败（追加本身照常成）。 */
export const failSync = (path) => patch('open', (file, flags) => file === path && flags === 'r+', 'EIO');

/** 读 `path` 失败（默认是打开的文件太多）；`nth`：只有第几次读失败（从 1 数），不给就次次失败。 */
export const failRead = (path, code = 'EMFILE', nth) => {
  let seen = 0;
  return patch('readFile', (file) => file === path && ((seen += 1) === nth || nth === undefined), code);
};

/** 看 `path` 有多大、什么时候改的失败。 */
export const failStat = (path, code = 'EMFILE') => patch('stat', (file) => file === path, code);

/** 列 `path` 这个目录失败。 */
export const failReaddir = (path, code = 'EMFILE') => patch('readdir', (dir) => dir === path, code);

/** 打开 `path` 失败。 */
export const failOpen = (path, code) => patch('open', (file) => file === path, code);

/** 打开了 `path`、大小也看过了，读头一段之前先等 `run()` 做完（夹一次外面的改动）。只管下一次打开；回答的函数带 state：{ count }。 */
export function beforeRead(path, run) {
  const { open } = fs;
  const state = { count: 0 };
  fs.open = async (file, ...rest) => {
    const handle = await open(file, ...rest);
    if (file !== path || state.count > 0) return handle;
    const { read } = handle;
    handle.read = async (...args) => {
      if (state.count++ === 0) await run();
      return read.apply(handle, args);
    };
    return handle;
  };
  syncBuiltinESMExports();
  return Object.assign(() => {
    fs.open = open;
    syncBuiltinESMExports();
  }, { state });
}

/** 改名到 `target` 失败；`skip`：头几次照常成。 */
export const failRename = (target, skip = 0) => {
  let seen = 0;
  return patch('rename', (from, to) => to === target && seen++ >= skip, 'EACCES');
};

/** 硬链接到 `hits(目标)` 说中的地方失败。 */
export const failLink = (hits, code) => patch('link', (_from, to) => hits(to), code);

/** 写盘有哪几种，给 `state.at.only` 挑。 */
export const WRITES = ['appendFile', 'utimes', 'open', 'rename', 'rm', 'writeFile']; // utimes：出好的图改名过来以后对日子，一次写回一回

/** 真落盘在随机测试里只是慢，试不出掉电：装作落了。失败和停掉（journal）照样拦得到，所以要装在它外面。 */
export function lightSync() {
  const { open } = fs;
  fs.open = async (path, flags, ...rest) => {
    const handle = await open(path, flags, ...rest);
    return flags === 'r+' ? { sync: async () => {}, close: () => handle.close() } : handle;
  };
  syncBuiltinESMExports();
  return () => {
    fs.open = open;
    syncBuiltinESMExports();
  };
}

/**
 * 从头到尾看着一个进程写盘（随机测试用）。记下往 `log` 追加成了什么（accepted）、没成什么（rejected）、把临时文件改名到
 * `target` 做成了几次（renamed）。可以让某类行追加失败（state.fail = { type }，规则同 failAppend），或把往后第几次追加按任意字节
 * 截断（state.tear = { skip, cut: (字节) => 写进几个字节 }）：之后这个进程什么都写不进，等于停在那里，直到调用方把 dead 清掉。
 * 这一刀从开始到 dead 置上隔着几次读写：不是等着那次写做完的，看 dead、清 dead 之前都要先等 state.tearing。state.tearMs 把这段拉长。
 * 叠在它上面的 failAppend、failRename 要先撤。
 * `state.at = { skip, run, only }`：再写 `skip` 次盘（给了 `only` 就只数这一种）之后、下一次写之前先等 `run(哪一种, 参数)` 做完（在任何一步夹别的事：停掉进程、外面换文件）。
 */
export function journal(log, target) {
  const state = { at: null, fail: null, tear: null, dead: false, torn: null, tearing: null, tearMs: 0, accepted: [], rejected: [], renamed: 0 };
  const original = Object.fromEntries(['appendFile', 'truncate', 'rename', 'writeFile', 'rm', 'open', 'copyFile', 'utimes'].map((name) => [name, fs[name]]));
  const refuse = (name) => Promise.reject(Object.assign(new Error(`模拟：进程停了，${name} 没做成`), { code: 'EIO' }));
  for (const name of ['truncate', 'writeFile', 'rm', 'copyFile', 'utimes']) {
    fs[name] = (...args) => (state.dead ? refuse(name) : original[name](...args));
  }
  // 真落盘（jsonl.mjs 的 settle）要的那一下；只读地打开照旧。
  fs.open = (file, flags, ...rest) => (state.dead && flags === 'r+' ? refuse('open') : original.open(file, flags, ...rest));
  fs.rename = async (from, to) => {
    if (state.dead) return refuse('rename');
    await original.rename(from, to);
    if (to === target && String(from).endsWith('.tmp')) state.renamed += 1;
  };
  fs.appendFile = async (file, data, ...rest) => {
    if (state.dead) return refuse('appendFile');
    if (file !== log) return original.appendFile(file, data, ...rest);
    const text = String(data);
    if (state.tear && state.tear.skip-- === 0) {
      state.tearing = (async () => {
        const bytes = Buffer.from(text);
        const kept = state.tear.cut(bytes);
        const at = await fs.stat(file).then((info) => info.size, () => 0);
        if (state.tearMs > 0) await new Promise((resolve) => { setTimeout(resolve, state.tearMs); });
        await original.appendFile(file, bytes.subarray(0, kept));
        state.dead = true;
        // 整段都写进去了才停的，算记上了（只是调用方不知道）。
        state.torn = { at, kept, full: kept === bytes.length, text };
        (state.torn.full ? state.accepted : state.rejected).push(text);
      })();
      await state.tearing;
      return refuse('appendFile');
    }
    if (state.fail && matches(text, state.fail.type)) {
      state.rejected.push(text);
      return refuse('appendFile');
    }
    await original.appendFile(file, data, ...rest);
    state.accepted.push(text);
    return undefined;
  };
  for (const name of Object.keys(original)) {
    const inner = fs[name];
    fs[name] = async (...args) => {
      const writes = name !== 'open' || args[1] === 'r+';
      if (writes && state.at && (state.at.only ?? name) === name && state.at.skip-- === 0) {
        const { run } = state.at;
        state.at = null;
        await run(name, args);
      }
      return inner(...args);
    };
  }
  syncBuiltinESMExports();
  return {
    state,
    restore() {
      Object.assign(fs, original);
      syncBuiltinESMExports();
    },
  };
}
