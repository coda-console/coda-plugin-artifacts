// 首页：选一个文件交给调用方的 open(path) 打开。白板、文档都从这里进；怎么列、怎么搜、怎么新建在 files-page.mjs，这里管怎么进来、怎么打开、后台不回应时怎么办。
// - 这个会话上次打开过文件（last）就直接打开它；打不开（文件不在了等）再显示首页，写明原因。
// - 列文件问了 SLOW_MS 还没回答，写明已经等了几秒，给「再试一次」。
// - 在不在工作目录内、是不是那种文件（解开链接后）由模块的 /open 核对，它的原因照样写出来。open 失败就写在首页上，可以换一个再试。
// 第一次列出、新建经调用方的 step（startup.mjs）跑：过了上限外壳会提示、留证据，这里照常等。打字时的搜索不算启动的步骤。
import { said } from './errors.mjs';
import { filesPage } from './files-page.mjs';
import { FORMATS, formatFor } from './formats/index.mjs';
import { call } from './service.mjs';

// 列出文件问了这么久还没回答，就写明已经等了多久。
const SLOW_MS = 3000;
// 点了一个文件过这么久还没开，才写「正在打开」：平时一下就开了，不闪一句话。
const OPENING_MS = 300;
// 上次的文件打开失败时，这些错误是暂时的（模块、会话工作目录一时不可用），不清掉「上次打开」，下次照样先试它。
const TRANSIENT = new Set(['unavailable', 'no_workspace']);

/** 输入框里的文字 → 交给 /open 的路径：去掉两端空白和成对的引号；file:// 地址取出路径。 */
export function pathOfInput(text) {
  let path = String(text ?? '').trim();
  const quoted = /^(["'`])(.*)\1$/s.exec(path);
  if (quoted) path = quoted[2].trim();
  if (path.startsWith('file://')) {
    try {
      path = decodeURIComponent(new URL(path).pathname);
    } catch {
      // 不是合法的地址：照原样交给模块，由它报错
    }
  }
  return path;
}

/** 明显打不开的路径：回答原因；看不出问题回答 null（其余由模块核对）。 */
export const problemOfPath = (path) => (formatFor(path) ? null : `只能打开 ${FORMATS.filter((one) => one.home).flatMap((one) => one.extensions).join('、')} 文件`);

const wordsOf = (error) => error?.message ?? String(error);

/**
 * 等用户选定并打开一个文件，回答 open(path) 的结果。`session`：当前会话，path 为 context 指定的文件；`last`：这个会话上次打开的文件（相对工作目录），没有为 null；
 * `switched`：path 是从另一个文件换过来的，打开途中页面上只写正在打开什么；`diagnose()`：打开诊断；
 * `forget()`：清掉「上次打开」（上次的文件打不开、而且不是暂时的问题时调用）；`step(id, run)`：startup.mjs 的步骤（不给就直接跑）。
 */
export function chooseFile({ session, open, path, signal, last = null, switched = false, fallback, fallbackNotice = () => {}, diagnose = () => {}, forget = async () => {}, step = (_, run) => run() }) {
  const entry = document.getElementById('ca-entry');
  const hint = entry.querySelector('.ca-entry-hint');
  if (!session) {
    entry.hidden = false;
    hint.textContent = '这个视图要在会话里打开：没有会话，就不知道去哪个工作目录找文件。';
    const button = entry.querySelector('.ca-entry-diagnose');
    button.hidden = false;
    button.addEventListener('click', diagnose);
    return new Promise(() => {});
  }

  return new Promise((resolve) => {
    let page = null; // 「全部文件」这一页，显示过首页才有
    const done = (opened) => {
      page?.close();
      page = null;
      entry.hidden = true;
      resolve(opened);
    };
    const ask = (route, body, options = { signal }) => call(`boards/${route}`, { session, ...body }, options);

    // 问了 SLOW_MS 还没回答：写明等了几秒，给「再试一次」（放掉这一次重新问）。
    async function patiently(request) {
      for (;;) {
        const since = Date.now();
        const mine = new AbortController();
        let dropped = false;
        const retry = { label: '再试一次', run: () => { dropped = true; mine.abort(); } };
        let slow = false;
        const ticker = setInterval(() => {
          const seconds = Math.floor((Date.now() - since) / 1000);
          if (seconds * 1000 < SLOW_MS || !page) return;
          slow = true;
          page.say(`插件还没回应，已经等了 ${seconds} 秒。`, retry);
        }, 1000);
        const stop = () => clearInterval(ticker);
        signal?.addEventListener('abort', stop, { once: true });
        try {
          return await request(signal ? AbortSignal.any([mine.signal, signal]) : mine.signal);
        } catch (failure) {
          if (!dropped || signal?.aborted) throw failure;
        } finally {
          stop();
          signal?.removeEventListener('abort', stop);
          if (slow) page?.say('');
        }
      }
    }

    let listed = false; // 列出来过一次了
    async function load(body) {
      const run = () => patiently((stop) => ask('files', body, { signal: stop }));
      const answer = await (listed ? run() : step('list', run));
      // 插件刚更新、有活在跑时宿主会晚些才重启：新页面配着旧模块，回答还是旧的样子。
      if (!body.query && !Array.isArray(answer.groups)) throw said('插件刚更新，跑着的还是旧版，等一会儿再试');
      listed = true;
      return answer;
    }

    /** 显示首页。`fault`：刚才为什么没打开。 */
    function show(fault) {
      hint.textContent = '';
      entry.hidden = false;
      page ??= filesPage({
        container: entry, signal, pathOf: pathOfInput, diagnose, load,
        thumbs: (paths) => ask('thumbs', { paths }),
        plan: (body) => ask('new', { ...body, dry: true }),
        create: (body) => step('create', () => ask('new', body)),
        adopt: (body) => (body.dry ? ask('adopt', body) : step('create', () => ask('adopt', body))),
        sample: () => step('sample', () => ask('sample', {})),
        lost: () => ask('lost', {}),
        putBack: (body) => ask('back', body),
        open: openFile,
        failed: (failure, retry) => page?.say(`列不出文件：${wordsOf(failure)}`, { label: '再试一次', run: retry }),
      });
      if (fault) page.complain(fault);
      page.refresh();
    }

    async function openFile(path) {
      const slow = setTimeout(() => page?.say(`正在打开 ${path}…`), OPENING_MS);
      try {
        const problem = problemOfPath(path);
        if (problem) throw said(problem);
        const opened = await open(path);
        if (!signal?.aborted) done(opened);
      } catch (failure) {
        if (signal?.aborted) return;
        page?.say('');
        show(`打不开：${wordsOf(failure)}`);
      } finally {
        clearTimeout(slow);
      }
    }

    if (path) {
      if (switched) {
        hint.textContent = `正在打开 ${path}…`;
        entry.hidden = false;
      }
      if (!fallback) {
        openFile(path);
        return;
      }
      void (async () => {
        try {
          const opened = await open(path);
          if (!signal?.aborted) done(opened);
        } catch (failure) {
          if (signal?.aborted) return;
          const fault = `没能换到 ${path}：${wordsOf(failure)}`;
          hint.textContent = fault;
          try {
            const opened = await open(fallback);
            if (signal?.aborted) return;
            fallbackNotice(fault);
            done(opened);
          } catch (error) {
            if (!signal?.aborted) show(`${fault}。原文件也打不开：${wordsOf(error)}`);
          }
        }
      })();
      return;
    }
    if (!last) {
      show();
      return;
    }
    // 直接打开上次的文件，打不开再显示首页并写明原因。
    (async () => {
      try {
        done(await open(last));
      } catch (failure) {
        if (signal?.aborted) return;
        if (!TRANSIENT.has(failure?.code)) forget().catch(() => {}); // 在后台清，首页不等它
        show(`上次打开的 ${last} 打不开：${wordsOf(failure)}`);
      }
    })();
  });
}

/**
 * 一页里一次只挂一个。桥只在创建时给初值，之后以 context 事件为准；页面自己换（回首页、换到另一个文件）经 start 拿到的 `go(target)`：
 * target 是 { home: true } 或 { path }。每次挂载独占一个 signal，换之前先中止上一个。
 * setLeave 之后收到 context 也先交给离开检查；只有最后一个目标能经 go 生效。
 * 页内 go 不改宿主发来的会话和路径，同样的 context 再来一次不把人拉回原来的文件；人又点了一次的除外：`opening` 是宿主给的编号，每点开一次换一个，
 * 别的原因重发时不变（正等着人答要不要离开的那一次也是，接着等）。画面上正是这一份（开着、正在开）就不动，不然当成新的一次。没有这个编号的旧宿主分不出是不是人点的，只在上次没打开成时再试。
 * start 拿到的 `at(real)`：开成了哪一份（模块认的路径），没开成给 null。
 */
export function bindContexts(coda, start) {
  let active;
  let controller;
  let leave;
  let pending;
  let generation = 0;
  let showing; // 画面上的那一份；在首页、没打开成是 null
  let failed = false; // 宿主要开的那一份没打开成
  const mount = (target = null) => {
    const { session, path } = active;
    const mine = ++generation;
    controller?.abort();
    controller = new AbortController();
    leave = null;
    pending = null;
    showing = target?.home ? null : (target?.path ?? path);
    failed = false;
    const go = (next) => {
      if (generation !== mine) return;
      if (next.context) {
        if (pending !== next) return;
        active = next.context;
        mount();
      } else {
        mount(next);
      }
    };
    const at = (real) => {
      if (generation !== mine) return;
      const asked = showing === path;
      if (asked) active.real = real ?? undefined; // 宿主给的写法和模块认的不一定一样
      failed = real === null && (asked || failed); // 人自己在首页开成了别的，就不再替宿主重试
      showing = real;
    };
    start({ session, path: target ? target.path : path, home: Boolean(target?.home), switched: Boolean(target?.path),
      fallback: target?.fallback, via: target?.via, go, at, generation: mine, signal: controller.signal, current: () => generation === mine,
      setLeave: (run) => { if (generation === mine) leave = run; } });
  };
  const bind = ({ session, args, opening }) => {
    const file = args?.file;
    const path = pathOfInput(args?.path ?? (typeof file === 'string' ? file : file?.path));
    const waiting = pending?.context;
    if (waiting && opening !== undefined && waiting.opening === opening && waiting.session === session && waiting.path === path) return;
    if (active && active.session === session && active.path === path) {
      if (pending) {
        pending = null;
        leave?.(null);
      }
      const clicked = opening !== undefined && opening !== active.opening;
      active.opening = opening;
      const here = showing !== null && (showing === path || showing === active.real);
      if (!path || here || !(clicked || (opening === undefined && failed))) return;
    }
    const next = { session, path, opening };
    if (leave) {
      pending = { context: next };
      leave(pending);
      return;
    }
    active = next;
    mount();
  };
  bind(coda?.context ?? coda ?? {}); // 编号只在 context 里；没有它的旧宿主从顶上取
  coda?.on?.('context', bind);
}
