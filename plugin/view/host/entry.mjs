// 首页：选一个文件交给调用方的 open(path) 打开。白板、文档都从这里进；怎么列、怎么搜、怎么新建在 files-page.mjs，这里管怎么进来、怎么打开、后台不回应时怎么办。
// - 这个会话上次打开过文件（last）就直接打开它；打不开（文件不在了等）再显示首页，写明原因。
// - 列文件问了 SLOW_MS 还没回答，写明已经等了几秒，给「再试一次」。
// - 在不在工作目录内、是不是那种文件（解开链接后）由模块的 /open 核对，它的原因照样写出来。open 失败就写在首页上，可以换一个再试。
// - 在这一页里开哪一份，只有 take 一个口子，同时只有一趟：新的一趟把正在走的中止掉。人点的都顶得掉；请宿主开成了以后自己回来的，遇到正在走的就让位。
// 第一次列出、新建经调用方的 step（startup.mjs）跑：过了上限外壳会提示、留证据，这里照常等。打字时的搜索不算启动的步骤。
import { said, wordsOf } from './errors.mjs';
import { filesPage } from './files-page.mjs';
import { FORMATS, formatFor } from './formats/index.mjs';
import { call } from './service.mjs';
import { unlessStopped } from './startup.mjs';
import { OPENING_MS } from './turn-to.mjs';

// 列出文件问了这么久还没回答，就写明已经等了多久。
const SLOW_MS = 3000;
// 上次的文件打开失败时，这些错误不清掉「上次打开」，下次照样先试它：模块、会话工作目录一时不可用，文件一时读不出（没归到哪一种的错误也算）。
// 在会话原来的目录里的也留着：换回去就又打得开，不要了人自己去掉。
export const keepsListed = (code) => ['unavailable', 'no_workspace', 'elsewhere', 'internal'].includes(code);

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

/** 人认得的名字：去掉文件夹和扩展名；认不得的格式留着扩展名。 */
export const titleOf = (path) => formatFor(path)?.nameOf(path) ?? path.split('/').pop();

/**
 * 等用户选定并打开一个文件，回答 open(path, id, stop) 的结果；`stop` 是这一趟的中止：换走了，或被后一趟顶掉了，那以后它成没成都不算，也不许再动别的。`session`：当前会话，path 为 context 指定的文件；`last`：这个会话上次打开的文件（相对工作目录），没有为 null；
 * `id`、`lastId`：知道是哪一份的带上编号（会话换过工作目录的，同一个名字可能是另一份，模块去比）；`fallback`：{ path, id }，打不开时退回的那一份；
 * `switched`：path 是从另一个文件换过来的，打开途中页面上只写正在打开什么；`diagnose()`：打开诊断；
 * `opened`、`screen`：开着的几份（opened.mjs、screen.mjs），列在「全部文件」最上面，单份页没有；
 * `turn`：点了一份去哪开（turn-to.mjs）；`strays`：旧格子里留着的字（strays.mjs），没有就不给；`viewed`：「上次看过的」（viewed.mjs），iPhone 的首页才有；`base`：单份页从一份文件里来列表的，{ path, id?, name } 是那一份：顶上给一行回去，开成了别的也自己回去；
 * `forget()`：清掉「上次打开」（上次的文件打不开、而且不是暂时的问题时调用）；`step(id, run)`：startup.mjs 的步骤（不给就直接跑）。
 */
export function chooseFile({ session, open, path, id, signal, last = null, lastId, switched = false, fallback, fallbackNotice = () => {}, diagnose = () => {}, forget = async () => {}, opened, screen, turn = { one: false, to: (target, here) => here(target) }, base = null, strays = null, viewed = null, step = (_, run) => run() }) {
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
    let going = null; // 正在走的那一趟的中止；交出去了、没开成就没有了，谁也中止不了它
    /** 在这一页开一份。开成了交出去（`first` 在那之前叫）；没开成抛出原因；被顶掉、换走了，什么都不做。这一版不认识的那种（从新版退回来，记着的上次那份就可能是）从哪条路来都先在这里拦下。 */
    async function take(path, id, first = () => {}) {
      const problem = problemOfPath(path);
      if (problem) throw said(problem);
      going?.abort(said('改开另一份了')); // 诊断里那几步照这句写，不当成出错
      const mine = (going = new AbortController());
      const stop = signal ? AbortSignal.any([signal, mine.signal]) : mine.signal;
      try {
        const opened = await unlessStopped(open(path, id, stop), stop);
        if (stop.aborted) return;
        first();
        done(opened);
      } catch (failure) {
        if (!stop.aborted) throw failure;
      } finally {
        if (going === mine) going = null;
      }
    }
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
        thumbs: (paths, until) => ask('thumbs', { paths }, { signal: until }),
        plan: (body) => ask('new', { ...body, dry: true }),
        create: (body) => step('create', () => ask('new', body)),
        adopt: (body) => (body.dry ? ask('adopt', body) : step('create', () => ask('adopt', body))),
        sample: () => step('sample', () => ask('sample', {})),
        lost: () => ask('lost', {}),
        putBack: (body) => ask('back', body),
        ...(strays ? { strays: { ...strays, open: (path, id) => openFile(path, id) } } : {}),
        ...(base ? { back: { ...base, run: () => openFile(base.path, base.id) } } : {}),
        ...(opened && !turn.one ? { opened: {
          rows: () => opened.rows(session),
          taken: () => opened.taken(session),
          off: (id) => screen.remove(session, id),
          onChange: (run) => opened.onChange((of) => of === session && run()),
          watch: (until) => opened.watch(session, until),
        } } : {}),
        ...(opened && turn.one ? { pointed: {
          rows: () => opened.pointed(session),
          onChange: (run) => opened.onChange((of) => of === session && run()),
          watch: (until) => opened.watch(session, until),
        } } : {}),
        ...(viewed ? { viewed } : {}),
        open(path, id, made) {
          const went = turn.to({ session, path, id, made }, () => openFile(path, id), telling(path));
          if (!turn.one) return went;
          // 另有标签，这一页接着用：不等它，途中再点别的也照样开。
          void went.then((opened) => (opened ? goBack() : made && page?.refresh()));
          return undefined;
        },
        failed: (failure, retry) => page?.say(`列不出文件：${wordsOf(failure)}`, { label: '再试一次', run: retry }),
      });
      if (fault) page.complain(fault);
      page.refresh();
    }

    /** 开 `path` 这一次的话写在首页哪里：正在打开的写在它那一行上，没开成的写在搜索框下面。 */
    const telling = (path) => {
      let off;
      return {
        waiting() { off = page?.opening(path, titleOf(path)); },
        over: () => off?.(),
        failed(text) {
          page?.complain(text);
          return Boolean(page);
        },
      };
    };
    /** 请宿主开成了别的，自己回到打开参数里那一份；不是从它那里来的，留在列表上；正在开另一份的，听那一趟的。 */
    function goBack() {
      if (base && page && !going && !signal?.aborted) void openFile(base.path, base.id);
    }

    async function openFile(path, id) {
      const { waiting, over } = telling(path);
      const slow = setTimeout(waiting, OPENING_MS);
      try {
        await take(path, id);
      } catch (failure) {
        show(`「${titleOf(path)}」打不开：${wordsOf(failure)}`);
      } finally {
        clearTimeout(slow);
        over();
      }
    }

    if (path) {
      if (switched) {
        hint.textContent = `正在打开 ${path}…`;
        entry.hidden = false;
      }
      if (!fallback) {
        openFile(path, id);
        return;
      }
      void (async () => {
        try {
          await take(path, id);
        } catch (failure) {
          const fault = `没能换到 ${path}：${wordsOf(failure)}`;
          hint.textContent = fault;
          try {
            await take(fallback.path, fallback.id, () => fallbackNotice(fault));
          } catch (error) {
            show(`${fault}。原文件也打不开：${wordsOf(error)}`);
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
        await take(last, lastId);
      } catch (failure) {
        if (!keepsListed(failure?.code)) forget().catch(() => {}); // 在后台清，首页不等它
        show(`上次打开的 ${last} 打不开：${wordsOf(failure)}`);
      }
    })();
  });
}

/**
 * 一页里一次只挂一个。桥只在创建时给初值，之后以 context 事件为准；页面自己换（回首页、换到另一个文件）经 start 拿到的 `go(target)`：
 * target 是 { home: true } 或 { path, id? }（知道是哪一份的带编号），可以带 `closes`：换过去是为了从名单里去掉哪一份（screen.mjs 的 front）。每次挂载独占一个 signal，换之前先中止上一个。
 * setLeave 之后收到 context 也先交给离开检查；只有最后一个目标能经 go 生效。
 * 页内 go 不改宿主发来的会话和路径，同样的 context 再来一次不把人拉回原来的文件；人又点了一次的除外：`opening` 是宿主给的编号，每点开一次换一个，
 * 别的原因重发时不变（正等着人答要不要离开的那一次也是，接着等）。画面上正是这一份（开着、正在开）就不动，不然当成新的一次。没有这个编号的旧宿主分不出是不是人点的，只在上次没打开成时再试。
 * start 拿到的 `at(real, absolute)`：开成了哪一份（模块认的名字和它的绝对路径），没开成给 null。
 * `opening`、`asked`：现在听的是宿主的哪一次打开、它带的是哪个文件（没带是空的）；没有重新挂、只是又点了一次的，经 `onAsked(run)` 交来的 run({ opening, asked, going }) 说，`going`：这一次说了去哪一处。
 * `instead()`：这一次不开宿主带来的那一份（页面是重来的，开的是上次停着的那一份），要在 at 之前叫。不说的话，会把开成的那一份当成宿主要的，人再点宿主那一份就不动了。
 * 文件从 `args.file` 来：{ name, path, line?, writable }（清单的 fileActions 声明要了 path、write），`line` 是人点的那个链接带的行号；
 * 页面里点链接请宿主开的，要到的那一处（`#` 之后那段）在 `args.at`，这里叫 `place`。
 * 换着打开时它们跟着这一次开的这一份；人点的正是画面上这一份、又说了去哪一处的，不重新挂，经 `onJump(run)` 交来的 run({ line, place }) 跳过去（还没交来就先记着）。
 */
export function bindContexts(coda, start) {
  let active;
  let controller;
  let leave;
  let pending;
  let generation = 0;
  let showing; // 画面上的那一份；在首页、没打开成是 null
  let shownAt; // 它的绝对路径，开成了才知道
  let failed = false; // 宿主要开的那一份没打开成
  let jump; // 画面上这一页跳到哪一处
  let due; // 它还没挂好时又点的那一处
  let heard; // 又点了一次、画面没动时说一声；还没人登记是 null：正问着自己是谁，这一次开哪一份没定
  const mount = (target = null) => {
    const { session, path, line, place, opening } = active;
    const mine = ++generation;
    controller?.abort();
    controller = new AbortController();
    leave = null;
    pending = null;
    showing = target?.home ? null : (target?.path ?? path);
    shownAt = undefined;
    failed = false;
    jump = null;
    due = undefined;
    heard = null;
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
    const at = (real, absolute) => {
      if (generation !== mine) return;
      const asked = showing === path;
      if (asked) active.real = real ?? undefined; // 宿主给的写法和模块认的不一定一样
      failed = real === null && (asked || failed); // 人自己在首页开成了别的，就不再替宿主重试
      showing = real;
      shownAt = absolute;
      if (real === null) due = undefined;
    };
    const instead = () => {
      if (generation === mine) showing = null;
    };
    const onAsked = (run) => {
      if (generation === mine) heard = run;
    };
    const onJump = (run) => {
      if (generation !== mine) return;
      jump = run;
      if (due !== undefined) run(due);
      due = undefined;
    };
    start({ session, path: target ? target.path : path, id: target?.id, line: target ? undefined : line, place: target ? undefined : place, home: Boolean(target?.home), switched: Boolean(target?.path),
      fallback: target?.fallback, via: target?.via, closes: target?.closes, go, at, instead, onJump, onAsked, opening, asked: path, generation: mine, signal: controller.signal, current: () => generation === mine,
      setLeave: (run) => { if (generation === mine) leave = run; } });
  };
  const bind = ({ session, args, opening }) => {
    const file = args?.file;
    const path = pathOfInput(args?.path ?? (typeof file === 'string' ? file : file?.path));
    const waiting = pending?.context;
    if (waiting && opening !== undefined && waiting.opening === opening && waiting.session === session && waiting.path === path) return;
    const line = Number.isSafeInteger(file?.line) && file.line > 0 ? file.line : undefined;
    const place = typeof args?.at === 'string' && args.at !== '' ? args.at : undefined;
    const clicked = opening !== undefined && opening !== active?.opening;
    const onScreen = () => showing !== null && (showing === path || shownAt === path);
    // 要的还是上一回那一份；或者人点的正是画面上这一份（页面里自己换过来的，宿主上一回给的是别的）。
    if (active && active.session === session && (active.path === path || (clicked && path && onScreen()))) {
      if (pending) {
        pending = null;
        leave?.(null);
      }
      active.opening = opening;
      if (active.path !== path) Object.assign(active, { path, real: showing });
      // 还没定就又点了：画面上什么都没有，问回来的多半是上次停着的那一份。当成新的一次，重新挂。
      const here = heard !== null && showing !== null && (onScreen() || showing === active.real);
      if (here && clicked) heard({ opening, asked: path, going: Boolean(line || place) });
      if (here && clicked && (line || place)) {
        if (jump) jump({ line, place });
        else due = { line, place };
      }
      if (!path || here || !(clicked || (opening === undefined && failed))) return;
    }
    const next = { session, path, opening, line, place };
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
