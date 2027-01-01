// 算图进程里收发的那一半（模块那一头是 lane.mjs）：标准输入一行一件活或一句喊停，标准输出一行一句回话。一件接一件做，自己盯内存，超了自退，闲久了就走。
// 载入它什么都不做，`serve` 才开始：测试在本进程里载入算图的脚本。
import { writeSync } from 'node:fs';
import { createInterface } from 'node:readline';
import { Worker } from 'node:worker_threads';

/** 几句一起写，读的那头一次收到。 */
export function say(...lines) {
  let left = Buffer.from(lines.map((line) => `${JSON.stringify(line)}\n`).join(''));
  while (left.length > 0) {
    try {
      left = left.subarray(writeSync(1, left));
    } catch (error) {
      if (error.code !== 'EAGAIN') process.exit(0); // 模块没了
    }
  }
}

/**
 * 开始接活。`limit`：内存上限（MB），过了由另一条线程当场杀掉；`idle`：闲多少毫秒就退；`sweep`：收一次垃圾。
 * `run(件)`：做一件，回答 { ok, … }（回话照它加上是第几件），自己不抛。
 * 有就给：
 * - `full`：做完一件、收过垃圾，还占着这么多 MB 就退，下一件从干净的开始；
 * - `cancel(第几件)`：喊停，手上那件自己记下；还在排的当场回「取消了」。不给的，喊停不接话；
 * - `leaving()`：要走了（模块没了、被停），手上写了一半的收掉。给了的，模块没了时走之前说一声。
 */
export async function serve({ limit, idle, sweep, run, full = Infinity, cancel, leaving }) {
  const queue = [];
  let busy = false, timer;
  function rest() {
    clearTimeout(timer);
    timer = setTimeout(() => {
      say({ bye: 'idle' });
      process.exit(0);
    }, Number(idle));
  }

  async function next() {
    if (busy) return;
    const job = queue.shift();
    if (!job) return rest();
    clearTimeout(timer);
    busy = true;
    const answer = { id: job.id, ...await run(job) };
    busy = false;
    sweep();
    if (process.memoryUsage.rss() / 1e6 > full) {
      say(answer, { bye: 'full' }); // 连在一起写：模块不会夹在中间再派一件
      process.exit(0);
    }
    say(answer);
    next();
  }

  function hear(line) {
    let it;
    try {
      it = JSON.parse(line);
    } catch {
      return; // 半行：模块正在关
    }
    if (it.cancel !== undefined) {
      if (!cancel) return;
      cancel(it.cancel);
      const at = queue.findIndex(({ id }) => id === it.cancel);
      if (at >= 0) say({ id: queue.splice(at, 1)[0].id, ok: false, code: 'stopped', why: '取消了' });
      return;
    }
    queue.push(it);
    next();
  }

  // 自己盯内存：另起一条线程，主线程正忙着解码也停得下。前面先换行，免得接在写了一半的那句后面。
  const dog = new Worker(`
    const { parentPort } = require('node:worker_threads'), { writeSync } = require('node:fs');
    setInterval(() => {
      const now = Math.round(process.memoryUsage.rss() / 1e6);
      if (now <= ${Number(limit)}) return;
      try { writeSync(1, '\\n' + JSON.stringify({ over: now }) + '\\n'); } catch {}
      process.kill(process.pid, 'SIGKILL');
    }, 100);
    parentPort.postMessage('up');`, { eval: true });
  await new Promise((resolve) => dog.once('message', resolve));

  if (leaving) process.on('SIGTERM', () => {
    leaving();
    process.exit(143);
  });
  say({ up: process.pid });
  createInterface({ input: process.stdin }).on('line', hear).on('close', () => { // 模块没了，跟着走
    if (leaving) {
      leaving();
      say({ bye: 'eof' });
    }
    process.exit(0);
  });
  next();
}
