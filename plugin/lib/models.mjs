// 插件自带不了、要点一下才下的大件（模型和跑它的运行库）：各种格式共用的一个服务。一样东西写死在 CATALOG 里：叫什么、几份文件、
// 各自的地址、字节数、sha256、许可。文件放在 <状态目录>/models/<sha256>，各份文件、几个工作目录共用一份。
//
// 一样东西的状态四种：absent（没有）、loading（在下）、ready（下好了）、failed（没成，why 说为什么：net、http、bad、disk、died）。
// 以磁盘为准：几份都在、长短对就是 ready，不管是谁下的。磁盘一时读不出时抛 unavailable，不当成没有。
// 下载在单独的进程里（models-fetch.mjs，经平台起），同一样东西同时只起一个；视图叫开始、叫停，页面关了照样下。
// 模块停了、插件换版时进程跟着退，半截留着，下回叫开始时接着下（不自己接着下）。
import { mkdir, open, readdir, rename, rm, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { BufferError, reasonOf } from './errors.mjs';
import { judge } from './models-file.mjs';

const CHILD = fileURLToPath(new URL('./models-fetch.mjs', import.meta.url));

// 头一个地址是我们自己的 GitHub 发布页，第二个是原来的仓库、钉死那一次提交。
const RELEASE = 'https://github.com/coda-console/coda-plugin-artifacts/releases/download/models-pick-1';
const MOBILE_SAM = 'https://huggingface.co/Acly/MobileSAM/resolve/0d3b403339b4674a82493d5e97964dd78089ddc8';
// 运行库不放我们的发布页：官方 npm 包在公开镜像上的文件。版本和 lib/ort/ 里那两个脚本是同一版。
// 次序有讲究：头一个认接着下（断了从断处接），后两个缓存过以后常回整份。
const RUNTIME = 'onnxruntime-web@1.31.1/dist/ort-wasm-simd-threaded.wasm';

export const CATALOG = Object.freeze({
  pick: {
    title: '点选',
    files: [
      {
        key: 'encoder', name: 'mobile_sam_image_encoder.onnx', size: 28_157_093, license: 'MIT（Acly/MobileSAM 转的 ONNX）；原模型 Apache-2.0',
        sha256: '580f5fb648ea1062c0aabc26217aed56921985f03f0cbbd852bba81d760cc749',
        urls: [`${RELEASE}/mobile_sam_image_encoder.onnx`, `${MOBILE_SAM}/mobile_sam_image_encoder.onnx`],
      },
      {
        key: 'decoder', name: 'sam_mask_decoder_multi.onnx', size: 16_496_559, license: 'MIT（Acly/MobileSAM 转的 ONNX）；原模型 Apache-2.0',
        sha256: '8976b90a87ba50a6a72217a5ff994f7d25ce16f2229fcc1ed259e1294c622ffe',
        urls: [`${RELEASE}/sam_mask_decoder_multi.onnx`, `${MOBILE_SAM}/sam_mask_decoder_multi.onnx`],
      },
      {
        key: 'runtime', name: 'ort-wasm-simd-threaded.wasm', size: 14_848_852, license: 'MIT（onnxruntime）',
        sha256: '4b884c203b0fa48d057be3332c65513ff85aa3c5bddd6946acc0fab7ecda001d',
        urls: [`https://fastly.jsdelivr.net/npm/${RUNTIME}`, `https://cdn.jsdelivr.net/npm/${RUNTIME}`, `https://unpkg.com/${RUNTIME}`],
      },
    ],
  },
});

/** 起进程最多等多久（和诊断、算图进程一样长）。 */
const START_MS = 12_000;
/** 要发给听着的、状态偏偏一时读不出：隔多久再来。 */
const RETRY_MS = 1000;
/** 人分片交上来、没交完就丢下的临时文件，过这么久清掉。 */
const STALE_MS = 24 * 60 * 60 * 1000;
const WHY_DIED = { code: 'died', message: '下载的进程没了' };
const NONCE = /^[A-Za-z0-9_-]{1,64}$/;

const unreadable = (error) => new BufferError('unavailable', `一时读不出下载的文件：${reasonOf(error, '读下载目录')}`);

/**
 * `host`：要有 spawn。`dir`：放文件的目录。`catalog`、`script`、`env`（加给下载进程的环境变量）、`tune`（{ idle, tries, pause }）、`startMs`、`retryMs` 只给测试换。
 */
export function createModels({ host, dir, catalog = CATALOG, script = CHILD, env, tune = {}, startMs = START_MS, retryMs = RETRY_MS }) {
  const jobs = new Map(); // 名字 → 正在下的那一件
  const failed = new Map(); // 名字 → 上一回为什么没成
  const watchers = new Map(); // 名字 → 听着的几处
  const chains = new Map(); // 名字 → 发消息排的队：先后定死，最后到的总是最新的
  const retries = new Map(); // 名字 → 读不出、等着再发的计时器
  const unread = new Set(); // 名字 → 正读不出：这一阵只记头一行日志
  const stops = new Map(); // 名字 → 叫过几回停：叫开始的等磁盘时来了停，后来的算数
  let closed = false;

  const itemOf = (name) => {
    if (typeof name !== 'string' || !Object.hasOwn(catalog, name)) throw new BufferError('not_found', '没有这样东西');
    return catalog[name];
  };
  const total = (item) => item.files.reduce((sum, { size }) => sum + size, 0);
  const pathOf = (file) => join(dir, file.sha256);

  /** 磁盘上的样子：每份下没下好、手上一共多少字节（没下好的看最长的半截）。读不出抛 unavailable。 */
  async function onDisk(item, quiet = false) {
    try {
      const done = await Promise.all(item.files.map(async (file) => (await judge(pathOf(file), file)) === 'good'));
      let got = 0, names = null;
      for (const [index, file] of item.files.entries()) {
        if (done[index]) { got += file.size; continue; }
        names ??= await readdir(dir).catch((error) => { if (error.code === 'ENOENT') return []; throw error; });
        let longest = 0;
        for (const name of names) {
          if (!name.startsWith(`${file.sha256}.`) || !name.endsWith('.part')) continue;
          const found = await stat(join(dir, name)).catch((error) => { if (error.code === 'ENOENT') return null; throw error; });
          if (found && found.size <= file.size && found.size > longest) longest = found.size;
        }
        got += longest;
      }
      return { done, got };
    } catch (error) {
      throw quiet ? new BufferError('unavailable', '一时读不出下载的文件') : unreadable(error);
    }
  }

  async function status(name, quiet) {
    const item = itemOf(name), { done, got } = await onDisk(item, quiet);
    const job = jobs.get(name), why = failed.get(name);
    const ready = done.every(Boolean);
    const state = ready ? 'ready' : job ? 'loading' : why ? 'failed' : 'absent';
    return {
      name, title: item.title, state,
      got: state === 'loading' ? job.got ?? got : got,
      size: total(item),
      files: item.files.map((file, index) => ({ name: file.name, size: file.size, done: done[index], url: file.urls[0] })),
      ...(state === 'failed' ? { why } : {}),
    };
  }

  /** 排在这一样东西已经在发的消息后面做 `work`。 */
  function queue(name, work) {
    const next = (chains.get(name) ?? Promise.resolve()).then(work).catch((error) => console.warn(`下载状态没发出去：${error.message}`));
    chains.set(name, next);
    return next;
  }
  /** 读出现在的样子交给 `send`。一时读不出：这一次不发（不当成没有），隔一会儿给听着的都补发，读到为止。 */
  async function tell(name, send) {
    let now;
    try {
      now = await status(name, unread.has(name));
    } catch { // 原话头一回已经由 unreadable 记进日志
      unread.add(name);
      if (!closed && !retries.has(name)) retries.set(name, setTimeout(() => { retries.delete(name); notify(name); }, retryMs).unref());
      return;
    }
    unread.delete(name);
    send(now);
  }
  const notify = (name) => queue(name, async () => {
    const listening = watchers.get(name);
    if (!listening?.size) return;
    await tell(name, (now) => { for (const send of listening) send(now); });
  });
  /** 听这一样东西：先发一次现在的，之后一变就发。回答不听了的函数。 */
  function watch(name, send) {
    itemOf(name);
    let gone = false;
    queue(name, async () => {
      if (gone) return;
      if (!watchers.has(name)) watchers.set(name, new Set());
      watchers.get(name).add(send);
      await tell(name, send);
    });
    return () => {
      gone = true;
      watchers.get(name)?.delete(send);
    };
  }

  /** 起一件下载。进程起来之前就记上，两处同时叫开始只起一个。 */
  function run(name, item) {
    const job = { got: null, child: null, stopped: false };
    let finish, late, said = null;
    job.done = new Promise((resolve) => (finish = resolve));
    const settle = (why) => {
      clearTimeout(late);
      if (jobs.get(name) === job) {
        jobs.delete(name);
        if (why && !job.stopped) failed.set(name, why);
        notify(name);
      }
      finish();
    };
    jobs.set(name, job);
    job.stop = () => {
      job.stopped = true;
      if (job.child) job.child.kill('SIGKILL'); // 半截只有它自己写，什么时候杀都不会坏东西
      else settle(null); // 还没起来：到了再收
    };
    const config = JSON.stringify({ dir, files: item.files.map(({ sha256, size, urls }) => ({ sha256, size, urls })), ...tune });
    late = setTimeout(() => {
      settle(WHY_DIED); // 先记没成，再标记停了：之后才起来的进程照停了的收掉
      job.stopped = true;
    }, startMs);
    Promise.resolve()
      .then(() => host.spawn(process.execPath, [script, config], env ? { env } : undefined))
      .then(async (child) => {
        clearTimeout(late);
        child.exited.catch(() => {});
        child.stdin.on('error', () => {});
        if (job.stopped) { // 起来之前就叫停了，或者时限过了才起来（那时已经报过没成）：收掉
          child.stdout.resume();
          child.stderr.resume();
          child.kill('SIGKILL');
          return settle(null);
        }
        job.child = child;
        let rest = '', errors = '';
        child.stderr.on('data', (chunk) => (errors = (errors + chunk).slice(-2000)));
        const drained = new Promise((resolve) => child.stdout.on('end', resolve).on('close', resolve).on('error', resolve));
        child.stdout.setEncoding('utf8');
        child.stdout.on('data', (chunk) => {
          const lines = (rest += chunk).split('\n');
          rest = lines.pop();
          for (const line of lines) {
            let message;
            try { message = JSON.parse(line); } catch { continue; }
            if (message.ok !== undefined) said = message;
            else if (Number.isFinite(message.got)) {
              job.got = message.got;
              if (jobs.get(name) === job) notify(name);
            }
          }
        });
        const [ending] = await Promise.all([child.exited.catch(() => null), drained]);
        if (!said?.ok && !job.stopped) console.warn(`下载 ${name} 没做成（${JSON.stringify(said ?? ending)}）：${errors.trim()}`);
        settle(said?.ok ? null : said ? { code: said.code, message: said.why } : WHY_DIED);
      })
      .catch((error) => {
        clearTimeout(late);
        console.warn(`下载 ${name} 起不了进程：${error.message}`);
        settle(WHY_DIED);
      });
    return job;
  }

  async function start(name) {
    const item = itemOf(name);
    if (closed) throw new BufferError('unavailable', '模块正在停，没开始下');
    const asked = stops.get(name);
    const { done } = await onDisk(item);
    // 上面等过了：别处可能已经起了一件、叫了停，或者模块开始停了。
    if (closed) throw new BufferError('unavailable', '模块正在停，没开始下');
    if (!done.every(Boolean) && !jobs.has(name) && stops.get(name) === asked) {
      failed.delete(name);
      run(name, item);
      notify(name);
    }
    return status(name);
  }

  /** 停下正在下的那一件；回来时进程已经退了。 */
  async function halt(name) {
    const job = jobs.get(name);
    if (!job) return;
    jobs.delete(name);
    job.stop();
    await job.done;
  }

  async function stop(name) {
    itemOf(name);
    stops.set(name, (stops.get(name) ?? 0) + 1);
    await halt(name);
    failed.delete(name);
    notify(name);
    return status(name);
  }

  const uploads = new Map(); // 临时文件 → 排的队：同一次交的几片一片一片写

  /** 清掉很久以前交到一半丢下的。清不动不要紧。 */
  async function sweepUploads(keep) {
    try {
      for (const entry of await readdir(dir)) {
        if (!entry.startsWith('upload-') || join(dir, entry) === keep) continue;
        const path = join(dir, entry);
        const { mtimeMs } = await stat(path);
        if (Date.now() - mtimeMs > STALE_MS) await rm(path, { force: true });
      }
    } catch (error) {
      console.warn(`清交到一半的文件：${error.message}`);
    }
  }

  async function takePiece(name, item, staging, at, done, bytes) {
    const largest = Math.max(...item.files.map(({ size }) => size));
    const refuse = async (message, code = 'invalid') => {
      await rm(staging, { force: true });
      throw new BufferError(code, message);
    };
    await mkdir(dir, { recursive: true });
    if (at === 0) await sweepUploads(staging);
    else {
      const size = await stat(staging).then((found) => found.size, (error) => { if (error.code === 'ENOENT') return -1; throw error; });
      if (size < at) throw new BufferError('invalid', '这一片接不上前面的，从头交');
    }
    if (at + bytes.length > largest) return refuse('这个文件比要的那几份都大，没有收', 'too_large');
    const file = await open(staging, at === 0 ? 'w' : 'r+');
    try {
      await file.write(bytes, 0, bytes.length, at);
      await file.truncate(at + bytes.length);
      if (done) await file.sync();
    } finally {
      await file.close();
    }
    if (!done) return { at: at + bytes.length };
    let found = null;
    for (const one of item.files) {
      if ((await judge(staging, one, { deep: true })) === 'good') { found = one; break; }
    }
    if (!found) return refuse('这个文件不是要的那几份里的任何一份，没有收');
    await rename(staging, pathOf(found));
    for (const entry of await readdir(dir)) {
      if (entry.startsWith(`${found.sha256}.`) && entry.endsWith('.part')) await rm(join(dir, entry), { force: true });
    }
    failed.delete(name);
    // 正在下：停掉重起，让它跳过刚交上来的这一份。
    if (jobs.has(name)) {
      const asked = stops.get(name);
      await halt(name);
      if (stops.get(name) === asked) await start(name);
    }
    notify(name);
    return { accepted: found.name, ...(await status(name)) };
  }

  /** 人自己挑一个文件交上来的一片。`upload`：这次交的编号；`at`：从第几个字节起；`done`：这是最后一片。 */
  async function piece(name, { upload, at, done = false }, bytes) {
    const item = itemOf(name);
    if (closed) throw new BufferError('unavailable', '模块正在停，没有收');
    if (!NONCE.test(upload ?? '') || !Number.isSafeInteger(at) || at < 0) throw new BufferError('invalid', '交文件的参数不对');
    const staging = join(dir, `upload-${name}-${upload}`);
    const turn = (uploads.get(staging) ?? Promise.resolve()).catch(() => {}).then(() => takePiece(name, item, staging, at, done, bytes));
    uploads.set(staging, turn);
    try {
      return await turn;
    } catch (error) {
      if (error instanceof BufferError) throw error;
      throw new BufferError('write_failed', `没收下：${reasonOf(error, '收下载文件')}`);
    } finally {
      if (uploads.get(staging) === turn) uploads.delete(staging);
    }
  }

  /** 把几份成品的内容核一遍，坏的删掉（用的那一方载入出错时叫）。回答现在的状态。 */
  async function verify(name) {
    const item = itemOf(name);
    try {
      for (const file of item.files) {
        const verdict = await judge(pathOf(file), file, { deep: true });
        if (verdict !== 'good' && verdict !== 'absent') await rm(pathOf(file), { force: true });
      }
    } catch (error) {
      throw unreadable(error);
    }
    notify(name);
    return status(name);
  }

  /** 下好了回答 { 键: 路径 }，没下好回答 null。 */
  async function paths(name) {
    const item = itemOf(name), { done } = await onDisk(item);
    return done.every(Boolean) ? Object.fromEntries(item.files.map((file) => [file.key, pathOf(file)])) : null;
  }

  /** 模块停了：进程全杀掉（宿主只给两秒），半截留着。 */
  async function close() {
    closed = true;
    watchers.clear();
    for (const timer of retries.values()) clearTimeout(timer);
    retries.clear();
    await Promise.all([...jobs.keys()].map(halt));
  }

  return { names: () => Object.keys(catalog), status, start, stop, piece, verify, paths, watch, close };
}
