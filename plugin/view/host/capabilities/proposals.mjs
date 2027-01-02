// proposals 能力（OA 契约之外，我们加的）：助手留在批注上的可调方案。形状见 runtime/src/capabilities.ts 的 ProposalsCapability，
// 模块的路由见 docs/module-api.md 第 14、15 节，取值怎么变成画面、怎么采纳见编辑器的 collab/proposal-panel.ts。
// - 列出（GET /files/<编号>/proposals）：只留最近一次的，是一条「跟上」（keep-up.mjs），事件流里来了 { type: 'proposals' } 就重取。
//   没取到就当没有方案，不打扰人。
// - compute：在专用的 Worker 里跑（每个方案一个，用到才起，面板关掉就停）；交回的改动套到 artifact.docs 上，锁着的、不认识的剔掉，
//   再经编辑器给的 settle 换成会写进文件的样子（和模块的规整一致：看到的就是会写进去的），回答「变了的文档」。
//   没有一条套得上、又不是因为锁，或者编辑器认不出改出来的东西，就以人能看懂的话失败。算不出来时另报给模块（POST …/proposals/<方案编号>/trouble），
//   列表上这块面板已经记着同样的问题就不报。
// - measure：面板带 start 时，同一个 Worker 照给的内容答各控件停在哪。start 坏了报给模块、这块面板关掉前不再问，各控件照 value。
// - tries：换着试（lib/proposal/probe.mjs，哪个控件管着哪几处只在那里算一份）；only：拨过几个控件以后，据此只让跟着它们变的地方生效（lib/proposal/reach.mjs）。
// - asSeen：点「采纳」时看到的，和真要提交时要写的，还是不是一回事（同一个文件）；文字里怎么算一处由格式的 `units` 说，不给就按行，一份文档切成哪几项由 `items` 说，不给就按键、一串数算一处；编辑器给了 settle 的，规整顺带改的不算别处改的。
// - troubles：画着这份改动时比原来多出哪些毛病，由格式的 `troubles` 答，没给就没有。
// - reverted：这块面板的采纳是不是都撤掉了：那几步撤没撤照 adoptionsOf 说的；它说不准的，看改过的地方是不是全回到了采纳前，一份文档切成哪几项同上。是的话清单里按没采纳算，重做、又采纳了再算回来；版本记录不动。
// - 现成算法、哪些路径写得进、锁和归一、提示里怎么称呼，都是格式自己的，由格式说明给（formats/ 的 proposal），这里不认识任何一种格式。
// - 依据：版本号只从快照和事件流来。这一页自己的写有了回执、事件还没到时，basis 等它到；回执认纪元，换过进程之后旧进程迟到的回执不算。
//   重连时这里先知道新的版本号，编辑器还在重读文档：两边是不是同一版，由编辑器在交之前核对（collab/proposal-panel.ts 的 ground）。
//   事件、快照里没有版本号（模块还不支持）时 basis 以失败告终，什么都不写。
// - adoptionsOf：一块面板的全部采纳，各带那一步还在不在（stands，步骤账上说不准的没有）；statesOf：一次采纳前后的整份内容（凭操作编号找到它那一版）和取值。都取自版本记录，
//   重新载入之后再调，编辑器据此一路追到第一次采纳之前，知道改了哪几处、原来什么样。
//   「确实没有」（空的、null）和「暂时没读到」（以 unavailable 失败，过一会儿再问）分开：没读到就当没有，会在采纳后的样子上再算一遍。
// - commit（POST /files/<编号>/commit）：依据之后的全部差异一次写进去。结果不明时用同一个操作编号重交，模块认出编号就回答原来的回执，不会写两遍。
//   每次尝试有自己的时限，到点中止、照样重交：挂着不回答的请求不会一直占着。
//   回执到了还要等那一版的 change（连同模块规整时一并改的那条）从事件流到了编辑器才算完；模块推这条 change 时不带这一页的 origin，
//   否则 db.mjs 当成回声不交给编辑器。
//   依据变了：以 code 'stale' 失败，没有写。正好没有新的事件时（事件说的版本号没记成），向模块问一次现在是第几版（也在总时限里），下一次才对得上。
//   到总时限还不明，就以 code 'unsure' 失败，带着操作编号（operation）：可能写进去了。之后只查、不再交。别的失败都是确实没写。
//   模块回 internal（没料到的错，可能是写成之后的步骤抛的）也算不明，而且不必重交：马上以 unsure 失败，去查回执。
// - outcomeOf：不明的那次后来怎样了，弄清为止：写成了回答回执（和 commit 一样等那一版到了编辑器），没写进去回答 null。读不到就接着等，重连后马上再查。
//   查回执（GET /operations/<编号>）时模块自己等同一编号正在做的提交，所以一次「没有」就是那时没写进去。请求还在路上、更晚才到模块的，
//   只可能写成依据的下一版：由编辑器在文件越过那一版时（isPast）再查一次（editor-kit/src/proposals.ts 的 overtake）。
// - isPast：听说过的最新一版比给的新。事件、快照之外，这一页写入的回执、编辑器重读的快照也算：它们可能带着事件还没到的改动，编辑器里比 version() 先变。
// - 每个请求都有单次时限（limits.attempt）：挂住一次不会让列表不再刷新，也不会卡住别的。
// - shelf：这份文件的全部面板，按批注排好、带计数（lib/proposal/shelf.mjs）。要面板清单和批注清单两份，都到手了才有，之前是 null；
//   批注那一份从 comments 能力来（格式换过锚的给换过的那一个），关了、重开了批注清单变了，清单也跟着变、通知 onChange。
// - see：人看过一块面板了，记到模块里。没记上不打扰人，蓝点还在，下次打开再记。
// - askRedo：在面板那条批注里替人发一句请助手重做，再发给助手（现成的回复和「发给助手」）。回答送没送到，没听到回音的带着 noEcho 失败；进行中的再点是同一次，
//   按消息编号和收件人认送达；话记下了但没送给这次收件人的，再点只补送。
// - drawn、cleared：编辑器把一块面板的效果画上了（每次变了）、收起了，各叫一次。接了 `outward` 的格式据此往外发（参数文件推给运行中的画面，live.mjs）；
//   只有编辑器知道效果此刻在不在画面上（算出来又作废的、人放到一边的都不算），所以由它说。没接 `outward` 就什么也不做。
import { applyWrites, diffWrites } from '../../../lib/proposal/apply.mjs';
import { createRunner } from '../../../lib/proposal/sandbox.mjs';
import { isEnabled, troubleWords } from '../../../lib/proposal/schema.mjs';
import { equal } from '../../../lib/proposal/values.mjs';
import { REDO_WORDS, panelShelf } from '../../../lib/proposal/shelf.mjs';
import { ArtifactError } from '../errors.mjs';
import { keepUp } from '../keep-up.mjs';
import { createLink } from '../link.mjs';
import { call } from '../service.mjs';
import { NativeWorker } from '../shims.mjs';

// 取不到、重交的等待（毫秒），连续失败时逐次加长。
const RETRY_MS = [250, 500, 1000, 2000, 5000];
// 提交一次最多等这么久没回答；结果不明时总共最多重交这么久；事件流迟迟不来时最多等这么久。
const ATTEMPT_LIMIT_MS = 10_000;
const COMMIT_LIMIT_MS = 30_000;
const EVENT_LIMIT_MS = 10_000;

// 规整连带改的那条事件在回执之后最多再等这么久。
const REST_LIMIT_MS = 500;

// 认字段和文字的那两个判断用到时才取：它们带着文字差异那一套，打开白板不该顺带载入。
const reach = () => import('../../../lib/proposal/reach.mjs');
const probing = () => import('../../../lib/proposal/probe.mjs');

// 版本记录里确实没有、再问也一样的：编号认不出（记录换过）、那一版引用的内容丢了。
const isMissing = ({ code }) => code === 'not_found' || code === 'bad_file' || code === 'invalid';

// 页面的内容安全策略只让 blob 地址的经典 Worker 起来；用平台原本的构造函数（编辑器的 Worker 清单、记录不算它）。
function spawnInPage(source) {
  const url = URL.createObjectURL(new Blob([source], { type: 'text/javascript' }));
  const worker = new NativeWorker(url);
  // 一起步就收走地址会让有的浏览器取不到脚本：等它停掉再收。
  const terminate = worker.terminate.bind(worker);
  worker.terminate = () => {
    terminate();
    URL.revokeObjectURL(url);
  };
  return worker;
}

// 面板上给人看的话。算法里写给人看的中文说明照说；带编号、英文的（现成算法和浏览器的报错）是给助手看的，上报时才带。
const readable = (message) => /[\u4e00-\u9fff]/.test(message) && !/[A-Za-z]/.test(message);
const wordsOf = ({ reason, message }, { isGone, words }) => {
  if (reason === 'timeout') return '算得太久，已经停下了';
  if (reason === 'error' && isGone(message)) return words.gone;
  if (reason === 'error' && readable(message)) return message;
  return '这块面板的算法出了错，可以请助手改一改';
};
/** 提交被拒的话：锁着的照实说，别的是这一侧或模块的错误。 */
const refusalOf = (error, words) => {
  if (error.code === 'locked') return words.locked;
  if (error.code === 'not_found') return '这块面板已经不在了';
  if (error.code === 'replaced') return error.message; // 格式自己的那一句（panelReplaced）
  return words.refused;
};

// 采纳的取值读不出来了（模块回 inputs: null）：照样是采纳过，当作一个取值也不知道，控件就停在默认。
const known = (proposal) => ({ ...proposal, adopted: proposal.adopted.map((one) => (one.inputs ? one : { ...one, inputs: {} })) });

// 重交时收到这样的失败，说明不了前一次尝试写没写成：平台拒收，或模块这时读不了版本记录、认不出编号。
const tellsNothing = ({ code }) => code === 'unavailable' || code === 'log_failed';

const unsure = (operation, words) => Object.assign(new ArtifactError('unsure', words.offline), { operation });

/**
 * `id`：/open 回答的文件编号；`session`：这一页的会话；`spawn(source)`：起一个跑这段脚本的 Worker，`limits`：单次请求和整个提交的时限（都是测试里换掉）。
 * `link`：认纪元的那一处（link.mjs）。`more`：采纳另带的几项。
 * `comments`：这一页编辑器用的 comments 能力（list、onChange、reply、sendToAgent）；不给就没有 shelf，askRedo 回答没送到。
 * `format`：这种格式自己的东西——
 *   kit（Worker 里的现成算法）、apply（applyWrites 的 { isPath, isLocked?, settled? }：试算只认写得进文件的，看到的就是会写进去的）、
 *   isGone(message)（算法报的是不是「要动的东西没了」）、words（给人看的话：gone、unfit(认不出的)、unreadable(认不出的)、
 *   notReady、lagging、stale、offline、locked、refused）、
 *   items?（{ itemsOf(路径, 文档), putItem(路径, 文档, 项, 值) }，一份文档切成哪几项，见 reach.mjs 的 splitUp）。
 * `outward`：{ drawn({ proposal, docs, changes, version }), cleared() }，效果往外发的去处；同样的效果、没画着时的收起不重复叫。
 * 回答 { capability, take(event), close() }：take 收 db.mjs 的 report（快照、事件、写入的回执）。
 */
export function connectProposals({ id, session, link = createLink(), format, comments = null, outward = null, target = () => session, more, spawn = spawnInPage, limits = { attempt: ATTEMPT_LIMIT_MS, commit: COMMIT_LIMIT_MS } }) {
  const base = `files/files/${id}`;
  const { words } = format;
  const controller = new AbortController();
  const { signal } = controller;
  const listeners = new Set();
  const runners = new Map(); // 方案编号 → { runner, artifact }
  const telling = new Set(); // 正在报的问题：到有了结果、列表带上它为止
  const waiting = new Set(); // 等版本的：每来一条事件就看一遍
  const naps = new Set(); // 查不明的提交时歇着的：重连了（或关了）就叫醒
  let proposals = [];
  let listed = false; // 面板清单至少取到过一次
  let threads = null; // 批注清单，还没取到是 null
  let shelved = 'null'; // 上次通知时的面板清单（shelf）
  const redoing = new Map(); // 方案编号 → 正在发的那次「请重做」
  const revoked = new Map(); // 方案编号 → 按内容看撤掉了的那次采纳的操作编号（以它为清单里最后一次为准，又采纳了就不算）
  const judged = new Map(); // 方案编号 → { turn（问到第几回）, latest, head、docs（问的时候是第几版、哪一份内容）, made（那时版本记录里的全部采纳）, spans（各改到的几份）, paths }
  const spans = new Map(); // 操作编号 → 那次采纳改到的几份文档 { before, after }
  let head; // 这一页手里的文档是第几版；模块不给版本号时一直是 undefined
  let log; // 快照里的版本记录编号：随依据交上去，版本记录换过、版本号又对上时模块认得出来
  let at = -1; // 手里的文档在事件流里的位置（seq）
  let paths = new Set(); // 成为这一版的 change 里已经到了的路径；快照给的是全部，记为 null
  let written = -1; // 这一页自己写成的（回执带来的内容）最新一版
  let newest = -1; // 听说过的最新一版，不管从哪听说的
  let commits = 0;
  let out = null; // 正往外发着的效果

  const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

  /** 歇 `ms` 毫秒；重连了就不歇了。 */
  const nap = (ms) => new Promise((resolve) => {
    const wake = () => {
      clearTimeout(timer);
      naps.delete(wake);
      resolve();
    };
    const timer = setTimeout(wake, ms);
    naps.add(wake);
  });
  const wakeAll = () => [...naps].forEach((wake) => wake());

  /** 读一样东西（带单次时限）。 */
  const read = (path) => call(`${base}/${path}`, undefined, { signal, limit: limits.attempt });

  const list = keepUp({
    link, limit: limits.attempt,
    run: (to) => call(`${base}/proposals`, undefined, { signal: to }),
    landed(answer) {
      const next = answer.proposals.map(known);
      if (listed && JSON.stringify(next) === JSON.stringify(proposals)) return;
      proposals = next;
      listed = true;
      tell();
    },
    rests: ({ code }) => code === 'not_found', // 文件没了，再试也一样
  });

  const until = (holds, ms) => (holds() ? Promise.resolve(true) : new Promise((resolve) => {
    const done = (ok) => {
      clearTimeout(timer);
      waiting.delete(check);
      resolve(ok);
    };
    const check = () => holds() && done(true);
    const timer = setTimeout(done, ms, false);
    waiting.add(check);
  }));
  const reached = (version) => until(() => head >= version, EVENT_LIMIT_MS);
  // 这一页自己写成的都到了；等的时候模块换了进程，旧进程的就不用等了，新进程的等快照。
  const settledIn = () => until(() => !link.ahead() && (written < 0 || head >= written), EVENT_LIMIT_MS);

  // 依据被拒，而手里已经是最新的：版本号按模块现在说的算。有新的事件在路上时不动，等它来。
  async function reread(ms) {
    try {
      const { epoch, seq, version } = await call(`${base}/snapshot`, undefined, { signal, limit: ms });
      const current = link.take({ type: 'read', epoch }).length > 0;
      if (current && seq === at && Number.isInteger(version)) head = version;
    } catch {
      // 读不到、到时限没回答就维持原样：下一次提交再被拒时再问。
    }
  }

  // 撤掉了的采纳当没采纳过：清单里这一块不带「采纳过」，数也算回来。
  const standing = (one) => (revoked.has(one.id) && revoked.get(one.id) === one.adopted.at(-1)?.operation ? { ...one, adopted: [] } : one);
  const shelf = () => (listed && threads !== null ? panelShelf(proposals.map(standing), threads) : null);
  const tell = () => {
    shelved = JSON.stringify(shelf());
    for (const listener of listeners) listener();
  };
  // 批注清单变了：面板清单跟着变了才通知（回一句话、挪个位置不惊动编辑器）。
  const heed = (list) => {
    threads = list;
    if (JSON.stringify(shelf()) !== shelved) tell();
  };
  const unheed = comments?.onChange(heed);
  // 头一次可能等不到 onChange（手里的已经是最新的）；取不到的由 comments 能力自己重试，取到时经 onChange 来。
  comments?.list().then((list) => {
    if (threads === null && !signal.aborted) heed(list);
  }, () => {});

  function hear(event) {
    if (event.old) return; // 旧进程的回执：说的不是现在的版本
    if (event.type === 'snapshot') log = event.log;
    // 模块换过进程：版本号从它的版本记录重新来，之前没记成的不算数。
    if (event.turned) [head, at, written, newest] = [undefined, -1, -1, -1];
    // 按版本记录认出的重发（recorded），内容是现在的，比那一批写成的 version 可能还新：依据要等的、文件到了的，都是 current 那一版。
    const { version: made, current: version = made } = event.receipt ?? event;
    const known = version ?? -1;
    const news = known > newest;
    newest = Math.max(newest, known);
    if (event.seq > at) at = event.seq;
    if (event.type === 'snapshot') wakeAll();
    else if (event.type === 'proposals') return list.nudge();
    if (event.type === 'write-end') written = Math.max(written, known);
    let moved = false;
    if ((event.type === 'snapshot' || event.type === 'change') && Number.isInteger(event.version) && !(head > event.version)) {
      if (event.type === 'snapshot') paths = null;
      else if (event.version !== head) paths = new Set();
      if (event.type === 'change') for (const path of Object.keys(event.changes)) paths?.add(path);
      moved = event.version !== head;
      head = event.version;
    }
    if (moved || news) tell();
  }
  function take(event) {
    link.take(event).forEach(hear);
    for (const check of [...waiting]) check();
  }

  const find = (proposal) => {
    const found = proposals.find((one) => one.id === proposal);
    if (!found) throw new ArtifactError('not_found', '这块面板已经不在了');
    return found;
  };

  // 算不出来时告诉模块，助手好知道自己给的面板坏了。列表上这块面板记着的就是这个问题时不再说（采纳成功过、换了面板，它就从列表上没了）；
  // 正在说的也不重复：拖动时一帧算一次。没说上就算了，不打扰人，下次再算不出来时再说。
  function trouble(proposal, { reason, message }, inputs) {
    if (!['error', 'invalid', 'timeout'].includes(reason)) return;
    const words = troubleWords(message);
    const before = proposals.find((one) => one.id === proposal)?.trouble;
    const key = JSON.stringify([proposal, reason, words]);
    if (telling.has(key) || (before?.reason === reason && before.message === words)) return;
    telling.add(key);
    call(`${base}/proposals/${encodeURIComponent(proposal)}/trouble`, { reason, message, inputs }, { signal, limit: limits.attempt })
      .then(() => {
        list.nudge();
        return list.settled({ through: true });
      })
      .catch(() => {})
      .finally(() => telling.delete(key));
  }

  async function redo(proposalId, to, send) {
    const thread = proposals.find((one) => one.id === proposalId)?.thread;
    if (!thread || !comments) return false;
    try {
      // 现问模块，不用手里那份：上一次记下的那句话可能还没经事件流回来。
      const found = (await read('comments')).threads.find((one) => one.id === thread);
      if (found?.status !== 'open') return false;
      let last = found.messages.at(-1);
      if (last?.author?.kind !== 'person' || last.text !== REDO_WORDS) {
        const posted = await comments.reply(thread, REDO_WORDS);
        last = posted.messages.at(-1);
      } else if (last.id) {
        const filter = new URLSearchParams({ thread, to, messageId: last.id });
        const sent = (await read(`deliveries?${filter}`)).threads[thread];
        if (sent?.result === 'told' && sent.to === to && sent.messageId === last.id) return true;
      }
      await send(thread, { to, messageId: last?.id });
      return true;
    } catch (error) {
      if (error?.noEcho) throw error; // 说不准，不当没送到
      return false;
    }
  }

  /** 问版本记录里的一样东西：没有（再问也一样）为 null，暂时没读到（连不上、到时限没回答）以 unavailable 失败。 */
  const recorded = (path) => read(path).catch((error) => {
    if (isMissing(error)) return null;
    throw new ArtifactError('unavailable', '版本记录暂时读不到');
  });

  /** 写成的那一版（连同规整连带改的）到了编辑器。等不到也算写成了：事件流续上之后照样会到。 */
  async function come({ version, changed }) {
    if (await reached(version)) await until(() => head > version || paths === null || changed.every((path) => paths.has(path)), REST_LIMIT_MS);
  }

  /** 一次采纳改到的几份文档（`tidy`：换成页面手里的样子）；没有记录为 null，暂时读不到抛出。 */
  async function spanOf(operation, tidy) {
    if (spans.has(operation)) return spans.get(operation);
    const states = await capability.statesOf(operation);
    let span = null;
    if (states) {
      const [before, after] = [tidy(states.before), tidy(states.after)];
      const paths = [...new Set([...Object.keys(before), ...Object.keys(after)])].filter((path) => !equal(before[path], after[path]));
      const only = (docs) => Object.fromEntries(paths.flatMap((path) => (Object.hasOwn(docs, path) ? [[path, docs[path]]] : [])));
      span = { before: only(before), after: only(after) };
    }
    spans.set(operation, span);
    return span;
  }

  /** 这块面板用的 Worker。它一次只装一份内容：量取值和算改动先后排着来。 */
  function runnerOf(proposalId) {
    let own = runners.get(proposalId);
    if (!own) runners.set(proposalId, (own = { runner: createRunner({ spawn, kit: format.kit }), artifact: null, chain: Promise.resolve(), deaf: false }));
    return own;
  }
  function withArtifact(own, proposal, artifact, job) {
    const done = own.chain.then(() => {
      if (own.artifact !== artifact) {
        own.artifact = artifact;
        own.runner.load({ proposal, artifact });
      }
      return job(own.runner);
    });
    own.chain = done.catch(() => {});
    return done;
  }

  const capability = {
    list: () => proposals,
    shelf: () => structuredClone(shelf()),
    async see(proposalId) {
      if (proposals.find((one) => one.id === proposalId)?.seen !== false) return;
      await call(`${base}/proposals/${encodeURIComponent(proposalId)}/seen`, {}, { signal, limit: limits.attempt }).catch(() => {});
    },
    askRedo(proposalId) {
      const prepared = comments?.prepareSend?.();
      const to = prepared?.to ?? target();
      const key = JSON.stringify([proposalId, to]);
      let going = redoing.get(key);
      if (!going) {
        const send = prepared?.send ?? ((thread, options) => comments.sendToAgent(thread, options));
        redoing.set(key, (going = redo(proposalId, to, send).finally(() => redoing.delete(key))));
      }
      return going;
    },
    version: () => head,
    isPast: (version) => newest > version,
    onChange(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    async compute(proposalId, inputs, artifact, { settle, quiet = false } = {}) {
      const proposal = find(proposalId);
      const report = quiet ? () => {} : trouble;
      const result = await withArtifact(runnerOf(proposalId), proposal, artifact, (runner) => runner.run(inputs));
      if (!result.ok) {
        report(proposalId, result, inputs);
        throw new ArtifactError(result.reason, wordsOf(result, format));
      }
      const { changed, skippedLocked, problems } = applyWrites(artifact.docs, result.writes, format.apply);
      if (changed.size === 0 && skippedLocked.length === 0 && problems.length > 0) {
        report(proposalId, { reason: 'invalid', message: problems[0].message }, inputs);
        throw new ArtifactError('invalid', words.gone);
      }
      const { changes, unreadable } = settle ? settle(new Map(Object.entries(artifact.docs)), changed) : { changes: changed, unreadable: [] };
      if (unreadable.length > 0) {
        report(proposalId, { reason: 'invalid', message: words.unreadable(unreadable) }, inputs);
        throw new ArtifactError('invalid', words.unfit(unreadable));
      }
      return { changes: Object.fromEntries(changes), skippedLocked: skippedLocked.length };
    },
    async measure(proposalId, artifact) {
      const proposal = find(proposalId);
      if (!proposal.start) return {};
      const own = runnerOf(proposalId);
      if (own.deaf) return {};
      const result = await withArtifact(own, proposal, artifact, (runner) => runner.measure());
      if (result.ok) return result.values;
      // 给更新的内容顶掉了、面板关了：这一回不算数。
      if (result.reason === 'superseded' || result.reason === 'closed') return null;
      // 坏的、超时的不随内容每变一次再跑一遍：面板关掉前都照 value。
      own.deaf = true;
      trouble(proposalId, { reason: result.reason, message: `start：${result.message}` });
      return {};
    },
    async tries(proposalId) {
      const { governs, overruled, reaching } = await probing();
      const proposal = find(proposalId);
      return {
        reaching: (at, ask) => reaching(proposal, at, ask),
        governs: (control, at, ask) => governs(proposal, control, at, ask),
        overruled: (at, ask) => overruled(proposal, at, ask),
      };
    },
    async only(now, own, probes, pulled) {
      const { onlyReached, leavesOut, pulledIn } = await reach();
      const kept = onlyReached(now, own, probes, { pieces: format.pieces, items: format.items });
      const { changes, missed } = pulled ? pulledIn(now, kept, own, pulled.still, pulled.by, { pieces: format.pieces }) : { changes: kept, missed: [] };
      return { changes, left: leavesOut(now, own, changes), missed };
    },
    async asSeen(seen, next, others, settle) {
      const { asSeen } = await reach();
      return asSeen(seen, next, { others, units: format.units, items: format.items, settle });
    },
    troubles: async (artifact, changes, drawn) => format.troubles?.(artifact, changes, drawn) ?? [],
    async reverted(proposalId, docs, tidy = (stored) => stored) {
      const latest = proposals.find((one) => one.id === proposalId)?.adopted.at(-1)?.operation;
      let known = judged.get(proposalId);
      if (!known) judged.set(proposalId, (known = { turn: 0 }));
      const turn = (known.turn += 1);
      let is = false;
      if (latest !== undefined) {
        // 又有了新的一版，碰过采纳改的那几份：撤没撤要再问。不按步撤销的格式没有步骤账，问也一样。
        const moved = () => more?.stack && known.head !== head && [...known.paths].some((path) => known.docs[path] !== docs[path]);
        if (known.latest !== latest || moved()) {
          const [asked, made] = [head, await capability.adoptionsOf(proposalId)];
          const spans = await Promise.all(made.map(({ operation }) => spanOf(operation, tidy)));
          Object.assign(known, { latest, head: asked, docs, made, spans, paths: new Set(spans.flatMap((span) => (span ? Object.keys({ ...span.before, ...span.after }) : []))) });
        }
        const newest = known.made.at(-1);
        // 内容还没到那一版：没什么可比的。
        if (newest && newest.version <= head && !known.made.some(({ stands }) => stands)) {
          const unsaid = known.spans.filter((_, k) => known.made[k].stands === undefined);
          is = unsaid.length === 0 || (unsaid.every(Boolean) && (await reach()).reverted(unsaid, docs, { items: format.items }));
        }
      }
      // 问着的时候内容又变了：以后问的那次为准。
      if (known.turn !== turn) return null;
      if (is) revoked.set(proposalId, latest);
      else revoked.delete(proposalId);
      if (JSON.stringify(shelf()) !== shelved) tell();
      return is;
    },
    // 面板刚被换掉、还没重画的那一下：照常画。
    isEnabled(proposalId, control, inputs) {
      const proposal = proposals.find((one) => one.id === proposalId);
      return !proposal || isEnabled(proposal, control, inputs);
    },
    // `effect`：{ docs（算它用的整份文档）, changes, version（那份文档是第几版，不知道为 null） }。
    drawn(proposal, { docs, changes, version }) {
      if (!outward || signal.aborted) return;
      const same = out && out.proposal === proposal && out.docs === docs && out.version === version && JSON.stringify(out.changes) === JSON.stringify(changes);
      if (same) return;
      out = { proposal, docs, changes, version };
      outward.drawn(out);
    },
    cleared() {
      if (!out) return;
      out = null;
      outward.cleared();
    },
    release(proposalId) {
      runners.get(proposalId)?.runner.close();
      runners.delete(proposalId);
    },
    async basis() {
      if (head === undefined) throw new ArtifactError('unavailable', words.notReady);
      if (!(await settledIn())) throw new ArtifactError('unavailable', words.lagging);
      return { kind: 'artifact', version: head, ...(log ? { log } : {}) };
    },
    // 按先后；一次都没有就是空的。
    adoptionsOf: async (proposalId) => (await recorded(`proposals/${encodeURIComponent(proposalId)}/adoptions`))?.adoptions ?? [],
    // 整份内容是路径 → 文档：回执说它是哪一版，版本记录里有那一版和前一版。
    async statesOf(operation) {
      const receipt = await recorded(`operations/${encodeURIComponent(operation)}`);
      if (!receipt || receipt.changed.length === 0) return null;
      const [before, after] = await Promise.all([receipt.version - 1, receipt.version].map((one) => recorded(`history/${one}`)));
      return before && after && { before: before.documents, after: after.documents, ...(receipt.inputs ? { inputs: receipt.inputs } : {}) };
    },
    async commit(proposalId, { basis, inputs, docs, changes }) {
      const to = { ...docs };
      for (const [path, data] of Object.entries(changes)) {
        if (data === null) delete to[path];
        else to[path] = data;
      }
      // 不是安全上下文，没有 crypto.randomUUID。
      const operation = `view-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}-${++commits}`;
      const body = { session, ...more, basis, operation, proposal: proposalId, inputs, writes: diffWrites(docs, to) };
      const deadline = performance.now() + limits.commit;
      let receipt;
      let unclear = false; // 有一次尝试不知道写没写成
      for (let tries = 0; !receipt; tries += 1) {
        try {
          receipt = await call(`${base}/commit`, body, { signal, limit: Math.min(limits.attempt, deadline - performance.now()) });
        } catch (error) {
          if (error.code === 'stale') {
            await reread(Math.min(limits.attempt, deadline - performance.now()));
            throw new ArtifactError('stale', words.stale);
          }
          if (error.code === 'operation_reused') console.error(`采纳用了重复的操作编号 ${operation}：${error.message}`); // 编号每次新的，不该发生
          if (error.code === 'internal') throw unsure(operation, words);
          const wait = RETRY_MS[Math.min(tries, RETRY_MS.length - 1)];
          unclear ||= error.unknown;
          if (!error.unknown && !(unclear && tellsNothing(error))) throw new ArtifactError(error.code === 'locked' ? 'locked' : 'unavailable', refusalOf(error, words));
          if (signal.aborted || performance.now() + wait >= deadline) throw unsure(operation, words);
          await sleep(wait);
        }
      }
      await come(receipt);
      return receipt;
    },
    async outcomeOf(operation) {
      for (let tries = 0; !signal.aborted; tries += 1) {
        try {
          const receipt = await read(`operations/${encodeURIComponent(operation)}`);
          await come(receipt);
          return receipt;
        } catch (error) {
          if (error.code === 'not_found') return null;
          // 别的都是没读到：什么也说明不了。
        }
        if (!signal.aborted) await nap(RETRY_MS[Math.min(tries, RETRY_MS.length - 1)]);
      }
      throw new ArtifactError('closed', '页面关了');
    },
  };

  const close = () => {
    controller.abort();
    unheed?.();
    list.close();
    wakeAll();
    listeners.clear();
    for (const { runner } of runners.values()) runner.close();
    runners.clear();
  };
  return { capability, take, close };
}
