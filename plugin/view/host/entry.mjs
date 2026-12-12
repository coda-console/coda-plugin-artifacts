// 入口：选一个白板交给调用方的 open(path) 打开。
// - 这个会话上次打开过白板（last）就直接打开它；打不开（文件不在了等）再显示入口，写明原因。
// - 列出当前会话工作目录里的 .board.json（boards 服务的 /list），点一个就打开；
//   一个都没有时显示一句提示和「新建示例白板」（boards 服务的 /sample，在工作目录下写 sample.board.json，随即打开它）。
// - 有工作目录即可按名称新建空白白板（boards 服务的 /create），已有的文件不覆盖；
// - 按路径打开：输入或粘贴相对工作目录的路径，或绝对路径。这里只去掉引号、file:// 前缀，挡掉明显不是白板的输入；
//   在不在工作目录内、是不是 .board.json（解开链接后）由模块的 /open 核对，它的原因照样写出来。
// open 失败就把原因写在入口下面，可以换一个再试。
// 列出白板、新建白板经调用方的 step（startup.mjs）跑：过了上限外壳会提示、留证据，这里照常等。
import { call } from './service.mjs';

const BOARD_EXTENSION = '.board.json';
// 上次的白板打开失败时，这些错误是暂时的（模块、会话工作目录一时不可用），不清掉「上次打开」，下次照样先试它。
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

/** 明显打不开的输入：回答原因；看不出问题回答 null（其余由模块核对）。 */
export function problemOfInput(path) {
  if (!path) return '先输入白板的路径';
  if (!path.endsWith(BOARD_EXTENSION)) return `只能打开 ${BOARD_EXTENSION} 文件`;
  return null;
}

/**
 * 等用户选定并打开一个白板，回答 open(path) 的结果。`session`：当前会话，path 为 context 指定的文件；`last`：这个会话上次打开的白板（相对工作目录），没有为 null；
 * `forget()`：清掉「上次打开」（上次的白板打不开、而且不是暂时的问题时调用）；`step(id, run)`：startup.mjs 的步骤（不给就直接跑）。
 */
export function chooseBoard({ session, open, path, signal, last = null, forget = async () => {}, step = (_, run) => run() }) {
  const entry = document.getElementById('ca-entry');
  const hint = entry.querySelector('.ca-entry-hint');
  const reason = entry.querySelector('.ca-entry-reason');
  const list = entry.querySelector('.ca-entry-list');
  const sample = entry.querySelector('.ca-entry-sample');
  const retry = entry.querySelector('.ca-entry-retry');
  const title = entry.querySelector('.ca-entry-title');
  const create = entry.querySelector('.ca-entry-new');
  const input = entry.querySelector('.ca-entry-path');
  const go = entry.querySelector('.ca-entry-go');
  const error = entry.querySelector('.ca-entry-error');
  if (!session) {
    entry.hidden = false;
    hint.textContent = '这个视图要在会话里打开：没有会话，就不知道去哪个工作目录找白板。';
    return new Promise(() => {});
  }

  return new Promise((resolve) => {
    let busy = false;
    const attempt = async (getPath, action = '打不开') => {
      if (busy || signal?.aborted) return;
      busy = true;
      error.textContent = '';
      try {
        const path = await getPath();
        action = '打不开';
        if (signal?.aborted) return;
        hint.textContent = `正在打开 ${path}…`;
        const opened = await open(path);
        entry.hidden = true;
        resolve(opened);
      } catch (failure) {
        if (signal?.aborted) return;
        error.textContent = `${action}：${failure?.message ?? failure}`;
        await refresh();
      } finally {
        busy = false;
      }
    };

    async function refresh() {
      entry.hidden = false;
      entry.querySelector('.ca-entry-create').hidden = false;
      retry.hidden = true;
      hint.textContent = '正在找工作目录里的白板…';
      list.replaceChildren();
      sample.hidden = true;
      let boards, truncated, skipped;
      try {
        ({ boards, truncated, skipped } = await step('list', () => call('boards/list', { session }, { signal })));
      } catch (failure) {
        if (signal?.aborted) return;
        retry.hidden = false;
        hint.textContent = `列不出白板：${failure?.message ?? failure}`;
        return;
      }
      if (signal?.aborted) return;
      sample.hidden = boards.length > 0 || !!skipped;
      retry.hidden = !skipped;
      const summary = truncated ? `仅显示前 ${boards.length} 块白板，其余可按路径打开。`
        : boards.length ? '工作目录里的白板' : skipped ? '暂未找到白板。' : '工作目录里还没有 .board.json 白板。';
      hint.textContent = skipped ? `${summary} 有 ${skipped} 个子目录无法读取，列表可能不完整。` : summary;
      list.replaceChildren(...boards.map(({ path }) => {
        const item = document.createElement('li');
        const button = document.createElement('button');
        button.type = 'button';
        button.dataset.path = path;
        button.textContent = path;
        button.addEventListener('click', () => attempt(async () => path));
        item.append(button);
        return item;
      }));
    }

    // 按路径打开。沙箱不许提交表单（没有 allow-forms），所以不用 <form>：点「打开」或在输入框里按回车。
    const byPath = () => {
      const path = pathOfInput(input.value);
      const problem = problemOfInput(path);
      if (problem) {
        error.textContent = problem;
        return;
      }
      attempt(async () => path);
    };
    retry.addEventListener('click', () => {
      if (!busy) refresh();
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
    go.addEventListener('click', byPath);
    input.addEventListener('keydown', (event) => {
      if (event.key === 'Enter' && !event.isComposing) byPath();
    });
    sample.addEventListener('click', () => attempt(async () => (await step('sample', () => call('boards/sample', { session }, { signal }))).path));

    if (path) {
      attempt(() => path);
      return;
    }
    if (!last) {
      refresh();
      return;
    }
    // 直接打开上次的白板，打不开再显示入口并写明原因。
    (async () => {
      busy = true;
      try {
        const opened = await open(last);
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

/** 桥只在创建时给初值，之后以 context 事件为准。每次挂载独占一个 signal。 */
export function bindContexts(coda, start) {
  let active;
  let generation = 0;
  const bind = ({ session, args }) => {
    const file = args?.file;
    const path = pathOfInput(args?.path ?? (typeof file === 'string' ? file : file?.path));
    if (active && active.session === session && active.path === path) return;
    const mine = ++generation;
    active?.controller.abort();
    const controller = new AbortController();
    active = { session, path, controller };
    start({ session, path, generation: mine, signal: controller.signal, current: () => generation === mine });
  };
  bind(coda ?? {});
  coda?.on?.('context', bind);
}
