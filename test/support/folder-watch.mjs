// 单测里的「盯目录」：macOS 上换成隔一会儿看一眼。引入 mock-coda.mjs 就换上，别的平台不换。
//
// 缓冲层每打开一份文件，除了盯文件本身，还盯它所在的目录（兜底）。macOS 上盯目录要经系统的 fseventsd：每开、每关一个都要重新登记一遍，
// 关的时候还要停下来等它答复。随机测试一份就开关两千多次。它忙不过来时关一次能等半秒，平常五秒的一份要跑六分钟以上，时限放多宽都不够；
// 同一台电脑上别的程序也跟着听不到文件变了（2026-12-28 量的）。
//
// 盯文件本身的那一路（主要的，走 kqueue）照旧是真的。专查盯目录的测试在开头调 realFolderWatch()；测试台里跑的是真的模块，那边也是真的。
import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';

const LOOK_EVERY_MS = 40;
const systemWatch = fs.watch;

const use = (watch) => {
  fs.watch = watch;
  syncBuiltinESMExports(); // 具名引入的 watch 也跟着换
};

const isFolder = (path) => fs.statSync(path, { throwIfNoEntry: false })?.isDirectory() === true;

// 目录里多了、少了、换了一项，目录自己的修改时间就变。
class FolderLook extends EventEmitter {
  constructor(path, listener) {
    super();
    if (listener) this.on('change', listener);
    let last = null;
    const look = () => {
      try {
        const stats = fs.statSync(path, { bigint: true, throwIfNoEntry: false });
        return stats ? `${stats.ino}:${stats.mtimeNs}` : null;
      } catch {
        return last; // 上级目录一时进不去：真的盯也只是没有动静
      }
    };
    last = look();
    this.timer = setInterval(() => {
      const now = look();
      if (now === last) return;
      last = now;
      this.emit('change', 'rename', null);
    }, LOOK_EVERY_MS);
  }

  close() {
    clearInterval(this.timer);
  }
}

if (process.platform === 'darwin') {
  use((path, ...rest) => (isFolder(path) ? new FolderLook(path, rest.find((one) => typeof one === 'function')) : systemWatch(path, ...rest)));
}

/** 这份测试要用系统真的「盯目录」。 */
export const realFolderWatch = () => use(systemWatch);
