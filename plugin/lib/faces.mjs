// 白板里的文件卡面。请求只读，缓存、订阅和票都只在内存里。
import { randomBytes } from 'node:crypto';
import { realpath, stat } from 'node:fs/promises';
import { dirname } from 'node:path';
import { BufferError } from './errors.mjs';
import { linkedFile, readMeta, rootsOf, sha256 } from './files.mjs';
import { allFormats } from './formats/index.mjs';
import { openReal, readBeside } from './html/beside.mjs';
import { sharedMade } from './matter.mjs';
import { wholeKey } from './oa/board-core.mjs';

const VIEW = /^[\w-]{1,64}$/;
const BUCKETS = [256, 512, 1024, 2048];
const RETAIN_MS = 60_000;
const POLL_MS = 10_000;
const MAX_PIXELS = 64;
const MAX_FACES = 32;
const MAX_BYTES = 4 * 1024 ** 2;
/** 当回答给人看的：再读一次也还是这样，要等文件变了。别的是眼下取不到，页面自己隔一会儿再要。 */
const PROBLEMS = new Set(['not_found', 'outside_workspace', 'read_failed', 'bad_file', 'too_large', 'not_board']);
const utf8 = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });
const identity = (info) => `${info.dev} ${info.ino}`;
const stamp = (info) => `${identity(info)} ${info.mtimeNs} ${info.ctimeNs} ${info.size}`;
const unavailable = () => new BufferError('unavailable', '插件正在关闭');
const readFailed = (path) => new BufferError('read_failed', `读不了文件：${path}`);
/** 这会儿读不了：读到一半文件变了，或系统一时忙不过来。 */
const notNow = (path) => new BufferError('unavailable', `这会儿读不了文件，过一会儿再试：${path}`);
/** 这份文件自己读不了：没有权限、是个目录、链接绕圈、名字太长。 */
const ITS_OWN = new Set(['EACCES', 'EPERM', 'EISDIR', 'ELOOP', 'ENAMETOOLONG']);
const gone = () => new BufferError('not_found', '没有这张卡面');

function validate({ session, view, path, at, width, height, dark, have, from }) {
  if (typeof session !== 'string' || !session) throw new BufferError('invalid', '要给出会话');
  if (typeof view !== 'string' || !VIEW.test(view)) throw new BufferError('invalid', 'view 应为画面的编号');
  if (typeof path !== 'string' || !path || /[\\\p{Cc}\p{Cf}\u2028\u2029]/u.test(path) || path.split('/').some((part, i) => part === '..' || part === '.' || (i > 0 && part === ''))) {
    throw new BufferError('invalid', '这个路径写得不对');
  }
  if (from !== undefined || (at !== undefined && typeof at !== 'string') || (have !== undefined && typeof have !== 'string') ||
      ![width, height].every((n) => Number.isInteger(n) && n > 0) || !BUCKETS.includes(Math.max(width, height)) || typeof dark !== 'boolean') {
    throw new BufferError('invalid', '卡面请求的字段写得不对');
  }
}

function problem(error, path) {
  if (error instanceof BufferError) return error;
  if (error?.code === 'ENOENT' || error?.code === 'ENOTDIR') return new BufferError('not_found', `没有这个文件：${path}`);
  // 系统报的、不是这份文件自己的事（句柄用完、忙、内存不够、设备出错）是一时的；没有错误码的是画它的代码出错，再来一次也一样。
  return typeof error?.code === 'string' && !ITS_OWN.has(error.code) ? notNow(path) : readFailed(path);
}

/** 未载入的从核过的句柄读；不把开头被截在半个字上的文档判成坏文件。 */
async function readText(handle, info, format, at, memory, path, signal, ask = format.faceBytes(at)) {
  const { limit, head, all, unsure } = ask;
  const size = memory === null ? info.size : BigInt(Buffer.byteLength(memory));
  const cut = size > BigInt(limit);
  if (cut && !head) throw new BufferError('too_large', `${format.labels.file}超过 ${limit / 1024 ** 2} MB：${path}`);
  if (memory !== null && !cut) return { text: memory, rev: sha256(memory), cut };
  const length = cut ? limit : Number(size);
  let bytes;
  if (memory !== null) bytes = Buffer.from(memory).subarray(0, length);
  else {
    bytes = Buffer.alloc(length);
    for (let offset = 0; offset < length;) {
      signal.throwIfAborted();
      const { bytesRead } = await handle.read(bytes, offset, length - offset, offset);
      if (!bytesRead) throw notNow(path); // 读着读着变短了
      offset += bytesRead;
    }
  }
  let text;
  try {
    text = utf8.decode(bytes, { stream: cut });
  } catch {
    throw new BufferError('bad_file', `这个文件不是 UTF-8 编码：${path}`);
  } finally {
    // stream 留下的半个字不能带进下一次解码。
    if (cut) {
      try { utf8.decode(); } catch { /* 末尾是截断的 */ }
    }
  }
  if (cut && unsure?.(text)) return readText(handle, info, format, at, memory, path, signal, { limit: all });
  return { text, rev: sha256(bytes), cut };
}

/** `made`：matter.mjs 的 sharedMade，图片卡面画好的那张放在哪。 */
export function createFaces({ host, state, buffer, formats = allFormats(), made: shelf = sharedMade(state) }) {
  const views = new Map(), tickets = new Map();
  const kept = new Map(), disk = new Map(), pending = new Map();
  let bytes = 0, connected = 0, timer = null, polling = false, closed = false;
  const lifetime = new AbortController();
  const named = new Map(formats.map((format) => [format.name, format]));
  const formatFor = (path) => formats.find((format) => format.extensions.some((extension) => path.toLowerCase().endsWith(extension)));
  const locate = (file, { session, path }, shared) => linkedFile(host, state, { session, path, from: file }, { formatFor, ...shared }).catch((error) => { throw problem(error, path); });
  const targetOf = (file, ask) => JSON.stringify([ask.session, ask.path.startsWith('/') ? file : null, ask.path]);
  const markOf = (found) => JSON.stringify([found.id, found.root, found.format, stamp(found.stat)]);
  const samePlace = (before, after) => before.absolute === after.absolute && before.id === after.id && before.root === after.root && before.format === after.format;

  function notify(view, paths) {
    if (paths.length) for (const send of view.streams.values()) send({ type: 'face', paths });
  }

  function discard(entry) {
    tickets.delete(entry.ticket);
    entry.view.issued.delete(entry.slot);
  }

  function expiry(view) {
    view.expiry = setTimeout(() => {
      views.delete(view.key);
      for (const entry of view.issued.values()) discard(entry);
    }, RETAIN_MS);
    view.expiry.unref?.();
  }

  function viewOf(file, id) {
    const key = `${file}/${id}`;
    let view = views.get(key);
    if (!view) {
      view = { key, file, streams: new Map(), paths: new Map(), issued: new Map(), expiry: null };
      views.set(key, view);
      expiry(view);
    }
    return view;
  }

  function issue(view, ask, found, rev, { key, made }) {
    const slot = JSON.stringify([found.id, key === undefined ? rev : null]);
    let entry = view.issued.get(slot);
    if (entry && entry.key !== key) {
      discard(entry);
      entry = null;
    }
    if (!entry) {
      entry = { view, slot, ticket: randomBytes(24).toString('base64url'), key, made };
      tickets.set(entry.ticket, entry);
    }
    Object.assign(entry, { ask: { session: ask.session, path: ask.path }, found });
    view.issued.delete(slot);
    view.issued.set(slot, entry);
    if (made !== undefined) {
      const pixels = [...view.issued.values()].filter((one) => one.made !== undefined);
      if (pixels.length > MAX_PIXELS) discard(pixels[0]);
    }
    return entry.ticket;
  }

  function schedule() {
    if (closed || connected === 0 || timer !== null || polling) return;
    timer = setTimeout(async () => {
      timer = null;
      polling = true;
      try {
        const checked = new Map(), stats = new Map(), roots = new Map();
        const checks = [];
        for (const view of views.values()) {
          if (!view.streams.size) continue;
          const changed = [];
          for (const [path, entry] of view.paths) {
            if (entry.mark === undefined) continue;
            const { ask, mark } = entry;
            const key = targetOf(view.file, ask);
            if (!checked.has(key)) {
              if (!roots.has(ask.session)) roots.set(ask.session, rootsOf(host, ask.session));
              checked.set(key, locate(view.file, ask, { roots: roots.get(ask.session), stats }).then(
                (found) => ({ mark: markOf(found), id: found.id }),
                (error) => ({ mark: error.code, id: null }),
              ));
            }
            changed.push(checked.get(key).then((next) => {
              if (view.paths.get(path) !== entry || entry.mark !== mark || mark === next.mark) return null;
              Object.assign(entry, next);
              return path;
            }));
          }
          checks.push(Promise.all(changed).then((paths) => notify(view, paths.filter((path) => path !== null))));
        }
        await Promise.all(checks);
      } finally {
        polling = false;
        schedule();
      }
    }, POLL_MS);
    timer.unref?.();
  }

  const stopCommits = buffer.onCommit(({ id }) => {
    for (const view of views.values()) {
      if (!view.streams.size) continue;
      const paths = [...view.paths].filter(([, entry]) => entry.id === id).map(([path]) => path);
      notify(view, paths);
    }
  });

  function recall(key) {
    const entry = kept.get(key);
    if (!entry) return undefined;
    kept.delete(key);
    kept.set(key, entry);
    return entry.value;
  }

  function remember(key, value) {
    const size = Buffer.byteLength(JSON.stringify(value));
    if (size > MAX_BYTES) return;
    bytes -= kept.get(key)?.size ?? 0;
    kept.delete(key);
    kept.set(key, { size, value });
    bytes += size;
    while (kept.size > MAX_FACES || bytes > MAX_BYTES) {
      const [old, entry] = kept.entries().next().value;
      kept.delete(old);
      bytes -= entry.size;
    }
  }

  async function together(key, signal, run) {
    signal.throwIfAborted();
    let work = pending.get(key);
    if (!work) {
      const controller = new AbortController();
      work = { controller, count: 0, result: null };
      pending.set(key, work);
      const workSignal = AbortSignal.any([controller.signal, lifetime.signal]);
      work.result = Promise.resolve().then(() => run(workSignal)).finally(() => {
        if (pending.get(key) === work) pending.delete(key);
      });
    }
    work.count++;
    const aborted = Promise.withResolvers();
    const stop = () => aborted.reject(signal.reason);
    signal.addEventListener('abort', stop, { once: true });
    try {
      return await Promise.race([work.result, aborted.promise]);
    } finally {
      signal.removeEventListener('abort', stop);
      if (--work.count === 0 && pending.get(key) === work) {
        pending.delete(key);
        work.controller.abort();
      }
    }
  }

  async function withFile(found, path, run, { content = true } = {}) {
    // 路上哪一段刚换成了链接：macOS 打开就失败（ELOOP），Linux 打开以后核对不上（null）；别的系统没办法核，一直读不了。
    const handle = await openReal(found.absolute).catch((error) => { throw error.code === 'ELOOP' ? notNow(path) : error; });
    if (!handle) throw process.platform === 'linux' ? notNow(path) : readFailed(path);
    try {
      const info = await handle.stat({ bigint: true });
      const mark = content ? stamp : identity;
      if (!info.isFile() || mark(info) !== mark(found.stat)) throw notNow(path);
      const value = await run(handle, info);
      if (content && stamp(await handle.stat({ bigint: true })) !== stamp(info)) throw notNow(path);
      return value;
    } finally {
      await handle.close();
    }
  }

  async function verify(file, ask, found, { content = true } = {}) {
    const current = await locate(file, ask);
    if (!samePlace(found, current) || (content && stamp(found.stat) !== stamp(current.stat))) throw notNow(ask.path);
    return current;
  }

  const keyOfPage = (id, text) => wholeKey(id, text.replace(/^\uFEFF+/, ''));

  /** 记着的像素答案，那一份清掉了就是没记。 */
  const usable = async (value) => value !== undefined && (value.made === undefined || await shelf.has(value.made));

  async function draw(found, format, ask, signal) {
    const { id, absolute: real } = found;
    const { at, width, height, dark, path } = ask;
    const pixels = !format.faceBytes;
    const variant = pixels ? [width, height, dark] : [at];
    const memory = pixels ? null : await buffer.peek(id);
    signal.throwIfAborted();
    const signature = JSON.stringify([id, format.name, markOf(found), ...variant]);
    const fromDisk = memory === null;
    return together(JSON.stringify([signature, memory === null ? null : sha256(memory)]), signal,
      (sharedSignal) => withFile(found, path, async (handle, info) => {
        if (fromDisk) {
          const known = disk.get(signature);
          const hit = known && recall(known.cacheKey);
          if (await usable(hit)) return { ...hit, key: known.key };
        }
        const source = pixels ? { text: null } : await readText(handle, info, format, at, memory, path, sharedSignal);
        const cacheKey = pixels ? signature : JSON.stringify([format.name, source.rev, source.cut, at]);
        let value = recall(cacheKey);
        if (!(await usable(value))) {
          const rendered = await format.face({ id, real, text: source.text, at, width, height, dark, signal: sharedSignal });
          sharedSignal.throwIfAborted();
          value = pixels
            ? { ...rendered, rev: `${rendered.content}-${Math.max(width, height)}${rendered.dark ? '-dark' : ''}` }
            : { ...rendered, rev: source.rev, cut: source.cut || rendered.cut };
          remember(cacheKey, value);
        }
        const key = format.name === 'html' ? keyOfPage(id, source.text) : undefined;
        if (fromDisk) {
          disk.delete(signature);
          disk.set(signature, { cacheKey, key });
          if (disk.size > MAX_FACES) disk.delete(disk.keys().next().value);
        }
        return { ...value, key };
      }));
  }

  function old(entry, ask, found) {
    discard(entry);
    const paths = [...entry.view.paths].filter(([path, one]) => path === ask.path || one.id === found.id).map(([path]) => path);
    notify(entry.view, paths);
  }

  async function checked(file, ticket, signal, beside) {
    const entry = tickets.get(ticket);
    if (!entry || entry.view.file !== file || entry.key === undefined) return null;
    const { ask, found } = entry;
    try {
      const current = await verify(file, ask, found, { content: false });
      if (beside) {
        await withFile(current, ask.path, () => {}, { content: false });
        return tickets.get(ticket) === entry ? { entry, ask, found: current } : null;
      }
      const format = named.get('html');
      const memory = await buffer.peek(current.id);
      const { text } = await withFile(current, ask.path, (handle, info) => readText(handle, info, format, undefined, memory, ask.path, signal));
      await verify(file, ask, current);
      const latest = await buffer.peek(current.id);
      if (latest !== null && latest !== text) throw notNow(ask.path);
      signal.throwIfAborted();
      if (keyOfPage(current.id, text) === entry.key && tickets.get(ticket) === entry) return { entry, text: text.replace(/^\uFEFF+/, '') };
    } catch {
      if (signal.aborted) return null;
    }
    if (tickets.get(ticket) === entry) old(entry, ask, found);
    return null;
  }

  return {
    connect(file, id, send) {
      if (closed || typeof id !== 'string' || !VIEW.test(id)) return () => {};
      const view = viewOf(file, id);
      const stream = Symbol();
      view.streams.set(stream, send);
      clearTimeout(view.expiry);
      connected++;
      schedule();
      return () => {
        if (!view.streams.delete(stream) || closed) return;
        if (--connected === 0) {
          clearTimeout(timer);
          timer = null;
        }
        if (!view.streams.size) expiry(view);
      };
    },
    async ask(file, ask, signal) {
      if (closed) throw unavailable();
      validate(ask);
      const meta = await readMeta(state, file);
      if (formatFor(meta.path)?.name !== 'board') throw new BufferError('not_found', '没有这块白板');
      if (meta.place === 'uploads' && !ask.path.startsWith('/')) throw new BufferError('invalid', '上传目录里的白板应给出绝对路径');
      if (closed) throw unavailable();
      const view = viewOf(file, ask.view);
      const entry = { ask, id: view.paths.get(ask.path)?.id };
      view.paths.set(ask.path, entry);
      try {
        const found = await locate(file, ask);
        Object.assign(entry, { id: found.id, mark: markOf(found) });
        const format = named.get(found.format);
        if (!format?.face) throw new BufferError('not_board', `看不到这种文件的里面：${ask.path}`);
        const face = await draw(found, format, ask, signal);
        await verify(file, ask, found);
        signal.throwIfAborted();
        if (closed) throw unavailable();
        if (views.get(view.key) !== view) throw new BufferError('unavailable', '画面已断开，请重新取卡面');
        const { rev, data, cut, key, made, width, height } = face;
        const known = { rev, format: format.name, name: found.path, cut: cut ?? false };
        if (made !== undefined) {
          const ticket = issue(view, ask, found, rev, { made });
          return ask.have === rev ? { kind: 'same', rev, ticket } : { kind: 'pixels', ...known, ticket, width, height };
        }
        const run = key === undefined ? {} : { run: { key, ticket: issue(view, ask, found, rev, { key }) } };
        return ask.have === rev ? { kind: 'same', rev, ...run } : { kind: 'drawn', ...known, data, ...run };
      } catch (error) {
        if (closed) throw unavailable();
        if (signal.aborted) throw signal.reason;
        const trouble = problem(error, ask.path);
        const { code, message } = trouble;
        entry.mark ??= code;
        if (!PROBLEMS.has(code)) throw trouble;
        return { kind: 'none', problem: { code, message } };
      }
    },
    /** 这张票上的那张图 { path, size }；票不对、那一份没了、文件够不着了为 null。 */
    async pixels(file, ticket, signal) {
      const entry = tickets.get(ticket);
      if (!entry || entry.view.file !== file || entry.made === undefined) return null;
      const { ask, found } = entry;
      try {
        const current = await verify(file, ask, found, { content: false });
        await withFile(current, ask.path, () => {}, { content: false });
      } catch {
        if (!signal.aborted && tickets.get(ticket) === entry) old(entry, ask, found);
        return null;
      }
      if (!(await shelf.has(entry.made))) return null;
      const path = shelf.path(entry.made);
      const info = await stat(path).catch(() => null);
      return info && tickets.get(ticket) === entry && !signal.aborted ? { path, size: info.size } : null;
    },
    async text(file, ticket, signal, key) {
      if (key !== undefined && tickets.get(ticket)?.key !== key) return null;
      return (await checked(file, ticket, signal, false))?.text ?? null;
    },
    async beside(file, ticket, path, signal) {
      const result = await checked(file, ticket, signal, true);
      if (!result) throw gone();
      const { entry, ask, found } = result;
      const folder = dirname(found.absolute);
      if (found.place === 'uploads' && folder === found.root) throw gone();
      let asset;
      try {
        const before = await stat(folder, { bigint: true });
        asset = await readBeside({ file: found.absolute, path, signal });
        await verify(file, ask, found, { content: false });
        const after = await stat(folder, { bigint: true });
        if (tickets.get(ticket) !== entry || signal.aborted) throw gone();
        if (identity(before) !== identity(after) || await realpath(folder) !== folder) throw notNow(ask.path);
        if (asset) return asset;
      } catch {
        await asset?.body.cancel().catch(() => {});
        if (tickets.get(ticket) === entry && !signal.aborted) old(entry, ask, found);
      }
      throw gone();
    },
    close() {
      closed = true;
      lifetime.abort();
      stopCommits();
      clearTimeout(timer);
      for (const view of views.values()) {
        clearTimeout(view.expiry);
        view.streams.clear();
      }
      views.clear();
      tickets.clear();
      kept.clear();
      disk.clear();
    },
  };
}
