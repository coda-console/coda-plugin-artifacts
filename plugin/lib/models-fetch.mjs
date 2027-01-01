// 下载进程：一样东西的几份文件依次下到 <目录>/<sha256>。模块经平台起它（models.mjs），参数是一段 JSON：{ dir, files: [{ sha256, size, urls }], idle, tries, pause }。
// 标准输出一行一个 JSON：进度 { got }（这样东西一共到手多少字节），最后一行 { ok: true } 或 { ok: false, code, why }，code 是 net、http、bad、disk、died。
//
// 规矩只有一条：每个进程只写自己那一份 <sha256>.<进程号>-<时刻>.part；接着下是先把现成的半截复制一份过来，不碰别人正写着的。
// 别人的半截只在两种时候收：写它的进程已经不在了，最长的也复制过来了；或者成品有了，半截都没用了。所以几个进程各停在哪儿，报过的进度都还在。
// 成品 <目录>/<sha256> 只从核过内容的自己那一份改名得来，所以任何时候被杀、两个进程一起下，成品要么没有、要么是对的。
//
// 一份文件有几个地址时：连不上、答的不是 200／206，就换下一个，半截留着从断处接（换过去的地址不认接着下，只能从头写）。
// 所有还能用的地址轮过一遍、手上没有变多，算一回没进展；等 1、2、4、8 秒再来，连着 `tries` 回放弃。答 404 这类的地址不再试，全都不能用了就报错。
import { constants } from 'node:fs';
import { copyFile, mkdir, open, readdir, rename, rm, stat } from 'node:fs/promises';
import http from 'node:http';
import { join } from 'node:path';
import { judge } from './models-file.mjs';

const { dir, files, idle = 30_000, tries = 5, pause = 1000 } = JSON.parse(process.argv[2]);
const say = (line) => process.stdout.write(`${JSON.stringify(line)}\n`);
process.stdout.on('error', () => {});
process.stdin.on('error', () => {}).on('end', () => process.exit(0)).resume(); // 模块没了，跟着走

/**
 * 照环境变量走代理。不用 Node 的 --use-env-proxy：地址没写 http:// 时那个开关让进程一启动就退，什么都说不出来。
 * 这里只挑代理那几个变量、补齐协议头再交给 Node；写得认不得就当没有，直接连。
 */
function useProxy() {
  const set = {};
  for (const name of ['HTTP_PROXY', 'HTTPS_PROXY', 'NO_PROXY', 'http_proxy', 'https_proxy', 'no_proxy']) {
    const value = process.env[name];
    if (value) set[name] = /^no_/i.test(name) || value.includes('://') ? value : `http://${value}`;
  }
  if (Object.keys(set).length === 0) return;
  try { http.setGlobalProxyFromEnv?.(set); } catch { /* 认不得的写法：直接连 */ }
}

const WHY = { net: '连不上，或者半路断了', http: '服务器没给这个文件', bad: '下回来的内容不对', disk: '写不进磁盘（磁盘满了，或者没有权限）', died: '下载没做成' };
const DISK = ['ENOSPC', 'EDQUOT', 'EACCES', 'EPERM', 'EROFS', 'EIO', 'EFBIG', 'ENOTDIR', 'EEXIST', 'EISDIR', 'EMFILE', 'ENFILE'];
const fail = (kind, detail, more) => Object.assign(new Error(detail), { kind, ...more });
const sizeOf = async (path) => { try { return (await stat(path)).size; } catch (error) { if (error.code === 'ENOENT') return 0; throw error; } };
const leftovers = async (sha) => (await readdir(dir)).filter((name) => name.startsWith(`${sha}.`) && name.endsWith('.part'));
const sweep = async (names) => { for (const name of names) await rm(join(dir, name), { force: true }); };
/** 写这份半截的进程（名字里有它的进程号）还在不在。只有查明不在了才算不在。 */
const writing = (name) => {
  try { process.kill(Number(name.split('.')[1].split('-')[0]), 0); return true; }
  catch (error) { return error.code !== 'ESRCH'; }
};

/** 把最长又不超长的那份半截复制成自己的，再收掉没人写了的。复制没成就一个都不收。 */
async function claim({ sha256, size }, mine) {
  const parts = [];
  for (const name of await leftovers(sha256)) {
    const over = !writing(name); // 先看还有没有人写，再量长短：没人写了的，量到多长就是多长
    parts.push({ name, over, length: await sizeOf(join(dir, name)) });
  }
  const best = parts.filter(({ length }) => length <= size).sort((a, b) => b.length - a.length)[0];
  if (best) {
    try { await copyFile(join(dir, best.name), mine, constants.COPYFILE_FICLONE); }
    catch (error) { if (error.code !== 'ENOENT') throw error; } // 刚被别的进程收走（它手上有不短于这份的，或者成品有了）：自己从头
  }
  await sweep(parts.filter(({ over }) => over).map(({ name }) => name));
}

/** 向一个地址要一次。回答 'done'（收够了）、'again'（手上这份接不上，扔掉重要）；别的情形抛带 kind 的错。 */
async function once(url, size, mine, tell) {
  let have = await sizeOf(mine);
  if (have === size) return 'done';
  const stop = new AbortController();
  let timer;
  const alive = () => { clearTimeout(timer); timer = setTimeout(() => stop.abort(), idle); };
  alive();
  let file, response;
  try {
    response = await fetch(url, { signal: stop.signal, headers: { 'accept-encoding': 'identity', 'user-agent': 'model-fetch', ...(have ? { range: `bytes=${have}-` } : {}) } });
    if (response.status === 416) return 'again';
    if (response.status === 206) {
      const range = /^bytes (\d+)-\d+\/(\d+)$/.exec(response.headers.get('content-range') ?? '');
      if (!range || Number(range[1]) !== have || Number(range[2]) !== size) return 'again';
    } else if (response.status === 200) {
      // 报的长度就不对（登录页之类）：这个地址给的不是它，手上的半截和它无关，留着。
      const length = response.headers.get('content-length');
      if (length !== null && Number(length) !== size) throw fail('bad', `长度是 ${length}`, { keep: true });
      have = 0; // 不认接着下：从头写
    } else throw fail(response.status >= 500 || response.status === 429 ? 'net' : 'http', `服务器答 ${response.status}`);
    file = await open(mine, have ? 'a' : 'w');
    for await (const chunk of response.body) {
      alive();
      if (have + chunk.length > size) throw fail('bad', '比应有的长');
      await file.writeFile(chunk);
      tell((have += chunk.length));
    }
    if (have < size) throw fail('net', '没下完就断了');
    await file.sync();
    return 'done';
  } catch (error) {
    if (error.kind) throw error;
    if (DISK.includes(error.code)) throw fail('disk', error.code);
    throw fail('net', stop.signal.aborted ? '太久没动静' : String(error.cause?.code ?? error.cause?.message ?? error.message));
  } finally {
    clearTimeout(timer);
    stop.abort(); // 没读完的回答掐掉，不占着连接
    await file?.close().catch(() => {});
  }
}

const sleep = (ms) => new Promise((done) => setTimeout(done, ms));

/** 下一份文件。`tell(字节数)` 报这一份到手多少。 */
async function fetchOne(spec, tell) {
  const { sha256, size, urls } = spec;
  const final = join(dir, sha256), mine = join(dir, `${sha256}.${process.pid}-${Date.now().toString(36)}.part`);
  const there = async () => (await judge(final, spec, { deep: true })) === 'good';
  if (await there()) return sweep(await leftovers(sha256));
  await claim(spec, mine);
  let best = await sizeOf(mine), stuck = 0, at = 0, rejected = 0, wrong = 0;
  let mixed = best > 0; // 手上这份里有别处来的字节（上回的半截、换过来之前那个地址给的）：整份对不上时怪不到现在这个地址头上
  const dead = new Map(); // 地址的序号 → 不再试它的原因（http 或 bad）
  let offline = null; // 有地址是「连不上、断了」：放弃时报它
  if (best) tell(best);
  /** 这一次手上没有变多（或者这个地址不能用了）：换到下一个还能用的。 */
  async function turn(error) {
    const alive = urls.map((_, index) => index).filter((index) => !dead.has(index));
    if (alive.length === 0) {
      if (offline) throw offline;
      throw [...dead.values()].find((one) => one.kind === 'bad') ?? error;
    }
    const next = alive.find((index) => index > at) ?? alive[0];
    if (next <= at) { // 轮过一遍了
      if (++stuck >= tries) throw offline ?? error;
      await sleep(pause * 2 ** (stuck - 1));
    }
    if (next !== at && (await sizeOf(mine)) > 0) mixed = true;
    at = next;
  }
  for (;;) {
    let error = null;
    try {
      if ((await once(urls[at], size, mine, tell)) === 'again') {
        await rm(mine, { force: true });
        mixed = false; best = 0;
        if (++rejected <= 2 * urls.length) continue; // 同一个地址从头再要
        throw fail('http', '接着下总是不对');
      }
    } catch (caught) {
      error = caught;
      if (!error.kind || error.kind === 'disk') throw error;
      if (error.kind === 'bad' && !error.keep) { await rm(mine, { force: true }); mixed = false; best = 0; }
      if (error.kind === 'net') offline = error;
      else dead.set(at, error);
      const now = await sizeOf(mine);
      if (now > best) { // 有进展：重新数，还问它
        best = now;
        stuck = 1;
        if (error.kind === 'net') { await sleep(pause); continue; }
      }
      await turn(error);
      continue;
    }
    const verdict = await judge(mine, spec, { deep: true });
    if (verdict === 'good') break;
    if (verdict === 'absent') { // 成品有了，半截都被收了：不是内容不对
      if (await there()) return;
      throw fail('died', '半截没了，成品也没有');
    }
    await rm(mine, { force: true });
    best = 0;
    error = fail('bad', '内容和应有的对不上');
    if (mixed && ++wrong <= urls.length) { mixed = false; continue; } // 坏的可能不是它给的：同一个地址从头再要一次
    dead.set(at, error);
    await turn(error);
  }
  try {
    await rename(mine, final);
  } catch (error) {
    if (!(error.code === 'ENOENT' && (await there()))) throw error; // 核完正要改名时，别处先做成了，把它收了
  }
  await sweep(await leftovers(sha256));
}

async function main() {
  useProxy();
  await mkdir(dir, { recursive: true });
  const total = files.reduce((sum, { size }) => sum + size, 0);
  const have = new Map(); // sha256 → 这一份到手的字节
  for (const file of files) have.set(file.sha256, (await judge(join(dir, file.sha256), file)) === 'good' ? file.size : 0);
  let told = -1;
  const report = () => {
    const got = [...have.values()].reduce((sum, one) => sum + one, 0), percent = Math.floor((got / total) * 100);
    if (percent !== told) { told = percent; say({ got }); }
  };
  report();
  for (const file of files) {
    await fetchOne(file, (bytes) => { have.set(file.sha256, bytes); report(); });
    have.set(file.sha256, file.size);
    report();
  }
}

main().then(
  () => { say({ ok: true }); process.exit(0); },
  (error) => {
    const code = error.kind ?? (DISK.includes(error.code) ? 'disk' : 'died');
    process.stderr.write(`${error.kind ? error.message : error.stack}\n`);
    say({ ok: false, code, why: WHY[code] });
    process.exit(0);
  },
);
