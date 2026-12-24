// 首页：选一个文件交给调用方的 open(path) 打开。白板、文档都从这里进，格式的事（图标、名字、扩展名）从格式说明问（formats/）。
// - 这个会话上次打开过文件（last）就直接打开它；打不开（文件不在了等）再显示首页，写明原因。
// - 列出当前会话工作目录里最近改过的一批（boards 服务的 /files），点一个就打开；一个都没有时给「新建示例白板」（/sample，在工作目录下写 sample.board.json，随即打开它）。
// - 搜索和按路径打开是同一个输入框：打字就搜（模块在整个工作目录里搜，不只是列出来的这批）；输入或粘贴的是一个能打开的路径时，
//   它排在列表最上面（没列出来的多一行「打开 <路径>」）。按回车打开第一行。在不在工作目录内、是不是那种文件（解开链接后）由模块的 /open 核对，它的原因照样写出来。
// - 有工作目录即可按名称新建空白白板（boards 服务的 /create），已有的文件不覆盖。
// open 失败就把原因写在首页上，可以换一个再试。
// 第一次列出、新建白板经调用方的 step（startup.mjs）跑：过了上限外壳会提示、留证据，这里照常等。打字时的搜索不算启动的步骤。
import { FORMATS, formatFor } from './formats/index.mjs';
import { call } from './service.mjs';

// 停手这么久才搜（毫秒）。
const SEARCH_DELAY_MS = 150;
// 列出文件问了这么久还没回答，就写明已经等了多久。
const SLOW_MS = 3000;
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
export const problemOfPath = (path) => (formatFor(path) ? null : `只能打开 ${FORMATS.flatMap((one) => one.extensions).join('、')} 文件`);

/** 列表里的一行：图标分类型，名字不带扩展名，后面是所在目录。`label` 给了就写它（「打开 <路径>」）。 */
function rowOf(path, label) {
  const format = formatFor(path);
  const item = document.createElement('li');
  const button = document.createElement('button');
  button.type = 'button';
  button.dataset.path = path;
  button.dataset.format = format.name;
  button.title = path;
  button.innerHTML = `<svg viewBox="0 0 24 24" role="img" aria-label="${format.words.file}"><path d="${format.icon}"/></svg><span class="ca-entry-name"></span><span class="ca-entry-dir"></span>`;
  button.querySelector('.ca-entry-name').textContent = label ?? format.nameOf(path);
  if (!label) button.querySelector('.ca-entry-dir').textContent = path.split('/').slice(0, -1).join('/');
  item.append(button);
  return item;
}

/**
 * 等用户选定并打开一个文件，回答 open(path) 的结果。`session`：当前会话，path 为 context 指定的文件；`last`：这个会话上次打开的文件（相对工作目录），没有为 null；
 * `switched`：path 是从另一个文件换过来的，打开途中页面上只写正在打开什么；
 * `forget()`：清掉「上次打开」（上次的文件打不开、而且不是暂时的问题时调用）；`step(id, run)`：startup.mjs 的步骤（不给就直接跑）。
 */
export function chooseFile({ session, open, path, signal, last = null, switched = false, forget = async () => {}, step = (_, run) => run() }) {
  const entry = document.getElementById('ca-entry');
  const hint = entry.querySelector('.ca-entry-hint');
  const reason = entry.querySelector('.ca-entry-reason');
  const list = entry.querySelector('.ca-entry-list');
  const sample = entry.querySelector('.ca-entry-sample');
  const retry = entry.querySelector('.ca-entry-retry');
  const title = entry.querySelector('.ca-entry-title');
  const create = entry.querySelector('.ca-entry-new');
  const input = entry.querySelector('.ca-entry-path');
  const error = entry.querySelector('.ca-entry-error');
  const say = (text) => {
    hint.textContent = text;
    hint.hidden = !text;
  };
  if (!session) {
    entry.hidden = false;
    entry.querySelector('.ca-entry-home').hidden = true;
    say('这个视图要在会话里打开：没有会话，就不知道去哪个工作目录找文件。');
    return new Promise(() => {});
  }

  return new Promise((resolve) => {
    let busy = false;
    let chosen = false;
    const attempt = async (getPath, action = '打不开') => {
      if (busy || signal?.aborted) return;
      busy = true;
      error.textContent = '';
      try {
        const path = await getPath();
        action = '打不开';
        if (signal?.aborted) return;
        const problem = problemOfPath(path);
        if (problem) throw new Error(problem);
        say(`正在打开 ${path}…`);
        const opened = await open(path);
        chosen = true;
        entry.hidden = true;
        resolve(opened);
      } catch (failure) {
        if (signal?.aborted) return;
        delete entry.dataset.opening;
        error.textContent = `${action}：${failure?.message ?? failure}`;
        await refresh();
      } finally {
        busy = false;
      }
    };

    /** 输入的是一个能打开的路径：排在第一的是它的那一行。列出来的里头有它就是那一行，没有就给「打开 …」。 */
    const direct = (query, known = []) => {
      const typed = pathOfInput(query);
      if (problemOfPath(typed)) return [];
      const listed = known.find((path) => path === typed.replace(/^(?:\.\/)+/, ''));
      return [listed === undefined ? rowOf(typed, `打开 ${typed}`) : rowOf(listed)];
    };

    /** 按输入框里的字画列表：`answer` 是 /files 的回答，`query` 是问它时的字。 */
    function show({ files, truncated, skipped }, query) {
      const known = files.map((one) => one.path).filter(formatFor); // 这一页还不认得的格式不列
      const first = direct(query, known);
      list.replaceChildren(...first, ...known.filter((path) => path !== first[0]?.firstChild.dataset.path).map((path) => rowOf(path)));
      const empty = list.childElementCount === 0;
      sample.hidden = !empty || Boolean(query) || Boolean(skipped) || Boolean(truncated);
      retry.hidden = !skipped;
      const nothing = !empty ? '' : query ? `没有找到「${query}」${truncated ? '。工作目录太大，没有搜全，可以粘贴路径。' : ''}` : skipped || truncated ? '没有找到能打开的文件。' : '工作目录里还没有白板和文档。';
      say([nothing, skipped && `有 ${skipped} 个子目录无法读取，列表可能不完整。`].filter(Boolean).join(' '));
    }

    // 问了 SLOW_MS 还没回答：写明等了几秒，给「再试一次」（放掉这一次重新问）。
    let asking = null; // 在路上的这一次的 AbortController
    let slow = false;
    const retryWords = retry.textContent;
    const again = () => {
      asking = new AbortController();
      return AbortSignal.any([asking.signal, ...(signal ? [signal] : [])]);
    };
    async function patiently(request) {
      for (;;) {
        const since = Date.now();
        const ticker = setInterval(() => {
          const seconds = Math.floor((Date.now() - since) / 1000);
          if (seconds * 1000 < SLOW_MS || signal?.aborted || chosen) return;
          slow = true;
          say(`后台还没回应，已经等了 ${seconds} 秒。`);
          retry.textContent = '再试一次';
          retry.hidden = false;
        }, 1000);
        const stop = () => clearInterval(ticker);
        signal?.addEventListener('abort', stop, { once: true });
        try {
          const answer = await request();
          return answer;
        } catch (failure) {
          if (!asking.dropped || signal?.aborted) throw failure;
        } finally {
          stop();
          if (slow) {
            slow = false;
            retry.textContent = retryWords;
            retry.hidden = true;
            say('');
          }
        }
      }
    }

    // 同时只有一次在问；问的时候字又变了，回来后按最新的字再问一次，中间的不问。
    let looking = null;
    let asked = null; // 列表现在对应的字
    const look = () => {
      looking ??= (async () => {
        let query;
        do {
          query = input.value.trim();
          const run = () => patiently(() => call('boards/files', { session, query }, { signal: again() }));
          let answer;
          try {
            answer = await (asked === null ? step('list', run) : run());
          } catch (failure) {
            if (signal?.aborted || chosen) return;
            list.replaceChildren(...direct(query));
            sample.hidden = true;
            retry.hidden = false;
            say(`列不出文件：${failure?.message ?? failure}`);
            continue;
          }
          if (signal?.aborted || chosen) return;
          asked = query;
          show(answer, query);
        } while (input.value.trim() !== query);
      })().finally(() => { looking = null; });
      return looking;
    };
    async function refresh() {
      entry.hidden = false;
      if (asked === null) say('正在找工作目录里的文件…');
      await look();
    }

    let timer = null;
    input.addEventListener('input', (event) => {
      error.textContent = '';
      clearTimeout(timer);
      if (!event.isComposing) timer = setTimeout(look, SEARCH_DELAY_MS);
    });
    input.addEventListener('compositionend', () => {
      clearTimeout(timer);
      timer = setTimeout(look, SEARCH_DELAY_MS);
    });
    // 回车打开第一行；字还没搜完就先等它，写明了目录的路径不用等。沙箱不许提交表单（没有 allow-forms），所以不用 <form>。
    input.addEventListener('keydown', async (event) => {
      if (event.key !== 'Enter' || event.isComposing || !input.value.trim()) return;
      clearTimeout(timer);
      const [exact] = /[\\/]/.test(input.value) ? direct(input.value) : [];
      if (exact) return attempt(async () => exact.firstChild.dataset.path);
      if (asked !== input.value.trim()) await look();
      const first = list.querySelector('button');
      if (first) first.click();
      else if (/[\\/]/.test(input.value)) error.textContent = problemOfPath(pathOfInput(input.value)) ?? '';
    });
    list.addEventListener('click', (event) => {
      const row = event.target.closest('button');
      if (row) attempt(async () => row.dataset.path);
    });
    // 手机上键盘挡着下半截列表：手指一拖就收起键盘。
    entry.addEventListener('touchmove', () => document.activeElement === input && input.blur(), { passive: true, signal });
    retry.addEventListener('click', () => {
      if (slow && asking) {
        asking.dropped = true;
        asking.abort();
      } else if (!busy) refresh();
    });
    const newBoard = () => {
      if (!title.value.trim()) {
        error.textContent = '请输入新白板名称';
        title.focus();
        return;
      }
      attempt(async () => (await step('create', () => call('boards/create', { session, title: title.value }, { signal }))).path, '无法新建白板');
    };
    create.addEventListener('click', newBoard);
    title.addEventListener('keydown', (event) => {
      if (event.key === 'Enter' && !event.isComposing) newBoard();
    });
    sample.addEventListener('click', () => attempt(async () => (await step('sample', () => call('boards/sample', { session }, { signal }))).path));

    if (path) {
      if (switched) {
        entry.dataset.opening = '';
        entry.hidden = false;
      }
      attempt(() => path);
      return;
    }
    if (!last) {
      refresh();
      return;
    }
    // 直接打开上次的文件，打不开再显示首页并写明原因。
    (async () => {
      busy = true;
      try {
        const opened = await open(last);
        chosen = true;
        resolve(opened);
        return;
      } catch (failure) {
        if (signal?.aborted) return;
        reason.textContent = `上次打开的 ${last} 打不开：${failure?.message ?? failure}`;
        reason.hidden = false;
        if (!TRANSIENT.has(failure?.code)) await forget().catch(() => {});
      } finally {
        busy = false;
      }
      if (!signal?.aborted) await refresh();
    })();
  });
}

/**
 * 一页里一次只挂一个。桥只在创建时给初值，之后以 context 事件为准；页面自己换（回首页、换到另一个文件）经 start 拿到的 `go(target)`：
 * target 是 { home: true } 或 { path }。每次挂载独占一个 signal，换之前先中止上一个。
 * 记着的是客户端给的会话和路径，不随 go 改：同样的 context 再来一次不把人拉回原来的文件。
 */
export function bindContexts(coda, start) {
  let active;
  let generation = 0;
  const mount = (target = null) => {
    const { session, path } = active;
    const mine = ++generation;
    active.controller?.abort();
    const controller = new AbortController();
    active.controller = controller;
    const go = (next) => {
      if (generation === mine) mount(next);
    };
    start({ session, path: target ? target.path : path, home: Boolean(target?.home), switched: Boolean(target?.path), go, generation: mine, signal: controller.signal, current: () => generation === mine });
  };
  const bind = ({ session, args }) => {
    const file = args?.file;
    const path = pathOfInput(args?.path ?? (typeof file === 'string' ? file : file?.path));
    if (active && active.session === session && active.path === path) return;
    active?.controller.abort();
    active = { session, path };
    mount();
  };
  bind(coda ?? {});
  coda?.on?.('context', bind);
}
