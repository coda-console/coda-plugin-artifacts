// 协作层的录像：一份文件上一串改动（人改、助手改、外面换文件、撤、重做、留言、指点、删掉说过的地方），每一步之后把看得见的都记下来：
// 账里批注的位置、助手读到的整行地址、指着的那几处、从当初那一版直接跟过来的样子（`far` 给得很小，逼它合步）、当初的地址现在认成什么、撤销的回答。
// 改公共层的协作代码时照它比：五种格式的这些一样都不该变（test/coop-unchanged.test.mjs）。
import assert from 'node:assert/strict';
import { focusFor } from '../../plugin/lib/focus.mjs';
import { formatFor } from '../../plugin/lib/formats/index.mjs';
import { readHistory } from '../../plugin/lib/history.mjs';
import { placeHistory } from '../../plugin/lib/place-history.mjs';
import { bring, linesOf, readAt, walk } from '../../plugin/lib/place.mjs';
import { TEXT_KIND } from '../../plugin/lib/protocols.mjs';

const VIEW = 'view-1';

/**
 * `env`：真的缓冲层、批注、工具和路由（three-d-env、image-env 那一套）。`file`：文件名；`id`：文件编号。
 * 回答的 `frames` 一步一格。
 */
export function recorder(env, { file, id }) {
  const format = formatFor(file);
  const focus = focusFor(env.buffer, env.state);
  const names = [file];
  const said = []; // 留过话的几条：{ asked（当初的整行地址）, from（那时第几版）, location（那时记的） }
  const frames = [];
  let points = 0;
  let writes = 0;
  focus.connect(id, VIEW);
  focus.report(id, { view: VIEW, n: 1, session: 's1', visible: true, idle: false });

  const documents = async () => new Map((await env.buffer.snapshot(id)).documents.map(({ path, data }) => [path, data]));
  const history = async () => placeHistory(env.state, id);
  const caught = async (work) => {
    try {
      return await work();
    } catch (error) {
      return { error: error.code ?? 'threw', message: error.message };
    }
  };

  /** 当场看一遍，记一格。 */
  async function frame(step, answer) {
    const listed = await env.comments.list(id);
    const read = await caught(() => env.call('threads', { file, status: 'all' }));
    const log = await history();
    const now = await documents();
    const ledger = listed.threads.map(({ status, location, places }) => ({ status, location, ...(places ? { places } : {}) }));
    const lines = read.threads?.map(({ places }) => places) ?? read;
    const point = focus.current(id, 's1', VIEW).point?.spots.map(({ label, location }) => ({ label, location })) ?? null;
    // 从留话那一版走到现在，照账上当时记的位置：far 给 1，头一版以后的几版一次比完，旧格式的「推的」也记在案上。
    const walked = await Promise.all(said.map(({ from, location }) => caught(async () => {
      const went = await walk(format, location, { from, to: log.head, history: log, far: 1 });
      return { location: went.location, touched: went.touched, ...(went.sure ? { sure: went.sure } : {}), ...(went.missing === undefined ? {} : { missing: went.missing }) };
    })));
    // 助手照着当初拿到的那一行地址回来问。
    const reread = await Promise.all(said.map(({ asked }) => caught(async () => {
      const went = await bring(format, readAt(asked, names), { file, history: log, v: log.head, documents: now });
      return linesOf(format, { location: went.location }, { file, v: log.head, documents: now, sures: [went.told.sure] });
    })));
    frames.push({ step, version: log.head, ...(answer === undefined ? {} : { answer }), ledger, lines, point, walked, reread });
  }

  return {
    format, frames,
    frame, documents,
    /** 人在这几处上留一句。`at`：手写的短写，或整行地址。 */
    async say(at, text) {
      const now = await documents();
      const spot = format.readPlace([].concat(at).map((one) => (Array.isArray(one) ? { short: one } : readAt(one, names))), now);
      const thread = await env.comments.create(id, { ...spot, text, session: 's1' });
      const log = await history();
      const [asked] = linesOf(format, thread, { file, v: log.head, documents: now });
      said.push({ asked: asked.at, from: log.head, location: thread.location });
      await frame(`留言 ${text}`);
    },
    /** 助手指几处。 */
    async point(at) {
      const answer = await caught(() => env.call('point', { file, at, say: `看这里 ${(points += 1)}` }));
      const { shown, places, error, message } = answer;
      await frame(`指点 ${points}`, { shown, places, ...(error ? { error, message } : {}) });
    },
    /** 一步做完记一格；回答是这一步自己答的（调用的人挑过的）。 */
    async step(name, work) {
      const answer = await work();
      await frame(name, answer);
    },
    /** 助手照工具改：先读一遍拿依据。`make(读到的)` → 要写的几条。回执里说批注现在在哪的几样记下来。 */
    async agent(name, make) {
      const read = await env.call('read', { file }, 's2');
      const answer = await env.call('write', { file, writes: make(read) }, 's2');
      const { anchor, touchedAnchors, anchorFailures } = answer;
      await frame(name, { anchor, touchedAnchors, anchorFailures });
    },
    /** 助手照文字改（文档、网页）。 */
    async typed(name, edits) {
      const answer = await env.mock.invoke(TEXT_KIND, 'write', { file, edits }, 's2');
      const { anchor, touchedAnchors, anchorFailures } = answer;
      await frame(name, { anchor, touchedAnchors, anchorFailures });
    },
    /** 人照页面改。 */
    async person(name, list) {
      await env.buffer.write(id, list, { actor: 'person', session: 's1' });
      await frame(name);
    },
    /** 回到第 `version` 版。 */
    async restore(version) {
      const answer = await caught(() => env.call('restore', { file, version }, 's2'));
      await frame(`回到第 ${version} 版`, answer.error ? answer : { version: answer.version });
    },
    /** 这种格式有没有撤销：两条路由各问一次，照实记状态和说法。 */
    async noUndo() {
      const act = await env.ask('POST', `/files/${id}/act`, { do: 'undo', session: 's1', stack: 'st', src: 'none', writeId: `coop-${(writes += 1)}` });
      const steps = await env.ask('GET', `/files/${id}/steps?stack=st`);
      await frame('问撤销', { act: { status: act.status, ...await act.json() }, steps: { status: steps.status, ...await steps.json() } });
    },
    /** 人的一个动作（图片、三维）。撤销、重做的回答连同栈一起记。 */
    async act(name, action, { stack = 'st', src } = {}) {
      const answer = await env.ask('POST', `/files/${id}/act`, { session: 's1', stack, src, writeId: `coop-${(writes += 1)}`, ...action });
      const body = await answer.json();
      assert.equal(answer.status, 200, `${name}：${JSON.stringify(body)}`);
      const { undone, steps } = body;
      await frame(name, { ...(undone ? { undone } : {}), steps });
    },
    /** 一份文件现在记到第几版。 */
    head: async () => (await readHistory(env.state, id, format)).head,
  };
}

// ---- 换掉每次跑不一样的几样 ----

const RANDOM_ID = /\b([tmdlo])-[0-9a-f]{12}\b/g;
const ISO = /\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z/g;

/** 随机编号按头一次出现的先后换成占位；时间、临时目录、撤销回执里指哪一批的编号同样换掉。 */
export function steady(value, { root }) {
  const seen = new Map();
  const named = (kind, raw) => {
    if (!seen.has(raw)) seen.set(raw, `<${kind}#${seen.size + 1}>`);
    return seen.get(raw);
  };
  const walked = (one, key) => {
    if (typeof one === 'string') {
      if ((key === 'of' || key === 'id') && /^[0-9a-f]{12}$/.test(one)) return named('b', one);
      return one.replaceAll(root, '<工作目录>').replace(ISO, '<时间>').replace(RANDOM_ID, (raw, kind) => named(kind, raw));
    }
    if (Array.isArray(one)) return one.map((item) => walked(item));
    if (typeof one !== 'object' || one === null) return one;
    return Object.fromEntries(Object.entries(one).filter(([, item]) => item !== undefined).map(([name, item]) => [walked(name), walked(item, name)]));
  };
  return walked(value);
}

/** 一段录像里比的有几条：每一格里账上的一处、一行地址、指着的一处、跟过来的一处、认回来的一处、一份回答各算一条。 */
export const countOf = (frames) => frames.reduce((sum, { ledger, lines, point, walked, reread, answer }) => sum
  + ledger.reduce((n, { places }) => n + 1 + (places?.length ?? 0), 0) + (Array.isArray(lines) ? lines.reduce((n, one) => n + one.length, 0) : 1)
  + (point?.length ?? 1) + walked.length + reread.length + (answer === undefined ? 0 : 1), 0);
