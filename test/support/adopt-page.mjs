// 可调方案在白板上的一侧从头接到尾，连同步和撤销栈都是真的（whiteboard-editor/src/services/sync.ts）：真的模块、视图的 db 和 proposals 能力。
// 只有要页面才有的（字体、快捷键、外壳、视角）换成替身。字体算已经载入，所以文字多的形状会被撑高，下一次本地编辑时存进文件。
import { setMaxListeners } from 'node:events';
import { nodeSpawn } from '../../plugin/skills/board/scripts/node-spawn.mjs';
import { connectDb } from '../../plugin/view/host/capabilities/db.mjs';
import { connectProposals } from '../../plugin/view/host/capabilities/proposals.mjs';
import { board } from '../../plugin/view/host/formats/board.mjs';
import { proposalsFor } from '../../plugin/lib/proposals.mjs';
import { baselineEnv } from './baseline.mjs';
import { editorSource } from './editor.mjs';
import { FILE, loadLib, startEnv } from './env.mjs';
import { gates } from './gates.mjs';
import { sleep, waitFor, workspaceOf } from './mock-coda.mjs';

const page = (globalThis.__adoptPage = { session: null, keys: null });
const EDITOR = 'whiteboard-editor/src/';
const STUBS = {
  'ui/src/index': 'export const toast = { add() {} };',
  [`${EDITOR}services/session`]: 'export const session = () => globalThis.__adoptPage.session, maybeSession = session;',
  // 视角默认不动；测“让开再放回去”的用例给一个自己的替身（`globalThis.__adoptPage.viewport`）。
  [`${EDITOR}services/viewport`]: 'const own = () => globalThis.__adoptPage.viewport; export const cameraGliding = () => own()?.cameraGliding() ?? false, glideCamera = (to) => own()?.glideCamera(to), stopCameraGlide = () => own()?.stopCameraGlide();',
  [`${EDITOR}services/shell`]: 'export const setShellReport = () => {}, onShellCommand = () => () => {}, useShellDraws = { getState: () => ({ framed: false }) };',
  [`${EDITOR}services/commands`]: 'export const installUndoHandler = (keys) => ((globalThis.__adoptPage.keys = keys), () => {}), undo = () => {}, redo = undo;',
  [`${EDITOR}services/agent`]: 'export const askedRecently = () => false, useAgent = { getState: () => ({ busy: false }), subscribe: () => () => {} };',
  [`${EDITOR}services/drawing-layers`]: 'export const setLayerHistory = () => {}; export const layeredDrawing = () => undefined, pickedDrawingLayer = layeredDrawing, topLayerAt = layeredDrawing;',
  [`${EDITOR}services/table-edits`]: 'export const setTableEditor = () => {}, flushTableCell = () => {};',
  [`${EDITOR}services/host-sync`]: 'export const reportHostSync = () => {};',
  [`${EDITOR}services/storage-scope`]: 'export const boardScope = () => String(Math.random());',
  [`${EDITOR}tools/gesture`]: 'export const isGestureKey = () => false;',
  [`${EDITOR}lib/fonts`]: 'export const onBoardFontsLoaded = () => () => {};',
};
const load = editorSource(STUBS);
/** 按编号查一次采纳的请求。 */
export const LOOKUP = /\/operations\/[^/]+$/;
globalThis.window ??= new EventTarget();
setMaxListeners(0, globalThis.window);
globalThis.requestAnimationFrame ??= (run) => setTimeout(run, 0);
export const panel = await load(`${EDITOR}collab/proposal-panel`);
const format = await board.proposal();
const { changeElements, useBoard } = await load(`${EDITOR}state/board`);
const { useHistory } = await load(`${EDITOR}state/history`);
const { boardVersion, liveBoard, startSync, syncForProposals } = await load(`${EDITOR}services/sync`);
export const core = await load('whiteboard-core/src/index');
export const { surfaceRef } = await load(`${EDITOR}canvas/surface`);
export const { useCamera } = await load(`${EDITOR}state/camera`);
export const { useSelection } = await load(`${EDITOR}state/selection`);
const { useShownBoard } = await load(`${EDITOR}state/shown-board`);
/** 报「正看着哪」的那一个；它带进来的批注层、画圈要页面，这里用不到。 */
export const { sightNow } = await editorSource({
  ...STUBS,
  'editor-kit/src/focus/index': 'export const createPointed = () => null; export const createWorking = () => ({ moved() {}, stop() {} }); export const around = () => null; export const RING_GAP = 6;',
  [`${EDITOR}collab/comments`]: 'export const useComments = {};',
  [`${EDITOR}collab/say-words`]: 'export const typedPick = () => null;',
  [`${EDITOR}services/navigation`]: 'export const contentBounds = () => null, glideToReveal = () => {};',
  [`${EDITOR}services/stay`]: 'export const stayNow = () => null;',
})(`${EDITOR}collab/focus`);
export { boardVersion, changeElements, useBoard };

// 同步只问字体载入没有；别处按“没有 document”走（文字宽度用估的）。
const withDocument = (run) => {
  globalThis.document = { fonts: { status: 'loaded' }, visibilityState: 'visible', addEventListener() {}, removeEventListener() {} };
  try {
    return run();
  } finally {
    delete globalThis.document;
  }
};

/** 一份白板（`elements`：路径 → 文档；不给就用示例）、一块面板（`second`：再来一块，这是它的算法）。回答的 open() 打开一页（再开就是重新载入）。 */
export async function adoptPage(t, { compute, start, second, elements, controls = [{ id: 'times', kind: 'slider', label: '几倍', min: 1, max: 9, step: 1, value: 1 }], unsent, writing }) {
  const env = await baselineEnv(t);
  const { id } = env;
  const snapshot = () => env.buffer.snapshot(id);
  const docs = async () => Object.fromEntries((await snapshot()).documents.map(({ path, data }) => [path, data]));
  const others = (...writes) => env.buffer.write(id, writes, { actor: 'agent' });
  if (elements) {
    const old = Object.keys(await docs()).filter((path) => path.startsWith('elements/'));
    await env.buffer.write(id, [
      ...old.map((path) => ({ op: 'delete', path })),
      ...Object.entries(elements).map(([path, data]) => ({ op: 'set', path, data })),
      { op: 'update', path: 'board/meta', patch: { order: Object.keys(elements).map((path) => path.slice('elements/'.length)) } },
    ], { actor: 'person', session: 's2' });
  }
  const at = Object.keys(elements ?? { 'elements/e3': null })[0].slice('elements/'.length);
  const { proposal, thread } = await env.call('propose', { file: FILE, at, title: '调一调', controls, compute, ...(start ? { start } : {}) });
  // 带 start 的用例看面板清单（shelf），清单要批注清单：只有放面板的那一条。
  const comments = start ? { list: async () => [{ id: thread, status: 'open', anchor: '', label: '', location: {} }], onChange: () => () => {} } : null;
  const other = second && (await env.call('propose', { file: FILE, at, title: '另一块', controls, compute: second })).proposal;
  const held = gates((path, end) => (typeof end === 'string' ? path.endsWith(end) : end.test(path)));
  const COMMIT = 30_000;
  const limits = { attempt: 10_000, commit: COMMIT }; // 视图提交的时限（proposals.mjs），outage 时缩短
  let stuck = null; // 模块取面板时等它：提交到了，还没进队列
  let lingering = null; // 写成了、改动也推给了页面，回答出模块之前等它（只管接下来的一笔）
  const slowed = () => {
    const proposals = proposalsFor(env.buffer, env.state);
    const { get, adopted } = proposals;
    proposals.get = async (...given) => (await stuck, get(...given));
    proposals.adopted = async (...given) => {
      const wait = lingering;
      lingering = null;
      await wait;
      return adopted(...given);
    };
  };
  slowed();
  // 回答没了：请求出错，或者桥接层拿自己的 502 换掉了它（没有模块的错误码）。
  const lose = ({ bridge }) => {
    if (bridge) return new Response('网关出错', { status: 502 });
    throw new TypeError('断开');
  };
  let out = null; // 正断着：{ commits, late }
  const realFetch = globalThis.fetch;
  globalThis.fetch = async (input, init = {}) => {
    const path = String(input).slice('coda-view://service/files/'.length);
    const controller = new AbortController();
    init.signal?.addEventListener('abort', () => controller.abort());
    if (out && out.commits !== 'through' && path.endsWith('/commit')) {
      sent += 1;
      // 写成了，回答丢在路上；或者压根没送到（late：先压着，deliver 时才到模块）。
      if (out.commits === 'written') await env.handler(new Request(`http://service/${path}`, init), { caller: { local: true }, signal: controller.signal });
      if (out.commits === 'slow') env.handler(new Request(`http://service/${path}`, init), { caller: { local: true }, signal: controller.signal });
      if (out.commits === 'late') out.late ??= () => env.handler(new Request(`http://service/${path}`, { method: init.method, body: init.body }), { caller: { local: true }, signal: new AbortController().signal });
      return lose(out);
    }
    if (path.endsWith('/commit')) sent += 1;
    if (LOOKUP.test(path)) asked += 1;
    if (lostFor?.test(path)) throw new TypeError('断开');
    const gate = held.arrive(path, init.signal);
    await gate.before();
    if (out && /\/operations\/[^/]+$/.test(path)) {
      if (out.lookups === true) return lose(out);
      if (out.lookups === 'first') ((out.lookups = false), await out.gate.promise);
    }
    const answer = await env.handler(new Request(`http://service/${path}`, init), { caller: { local: true }, signal: controller.signal });
    await gate.after();
    if (forgotten && /\/(proposals|operations\/[^/]+)$/.test(path) && answer.ok) {
      const lost = (one) => ({ ...one, inputs: null, inputsUnreadable: true });
      const body = await answer.json();
      return Response.json(body.proposals ? { ...body, proposals: body.proposals.map((one) => ({ ...one, adopted: one.adopted.map(lost) })) } : lost(body));
    }
    return answer;
  };
  let sent = 0;
  let asked = 0;
  let forgotten = false;
  let lostFor = null;
  let close = async () => {};
  t.after(async () => {
    held.open();
    await close();
    globalThis.fetch = realFetch;
  });

  // `unloaded`：内容还没读进来就开面板（人点得快、网慢），回答的 load() 放它进来。
  const open = async ({ unloaded = false } = {}) => {
    await close();
    let deaf = false;
    let tell;
    let relist = null;
    const link = connectProposals({ id, session: 's1', format, comments, spawn: nodeSpawn, limits });
    // deaf 是 'stream' 时只有事件流没到，请求（重读、这一页自己的写）照常有回答。
    const db = await connectDb({ id, session: 's1', ...writing, unsent: unsent?.(id), report: (event) => (deaf === 'stream' ? !['read', 'write-start', 'write-end', 'write-failed'].includes(event.type) : deaf) || link.take(event) });
    page.session = {
      canEdit: true,
      viewer: { id: 'v', role: 'editor' },
      proposals: link.capability,
      db: {
        ...db.capability,
        listing: async (collection) => (await relist, db.capability.listing(collection)),
        onChange: (listener) => ((tell = listener), db.capability.onChange((event) => deaf || listener(event))),
      },
    };
    const content = Promise.withResolvers();
    if (unloaded) relist = content.promise;
    const stopSync = withDocument(() => startSync());
    const doc = liveBoard();
    const live = () => waitFor(() => doc.getSnapshot().loadState === 'live', '编辑器载入');
    if (!unloaded) await live();
    await waitFor(() => link.capability.list().length > (second ? 1 : 0), '面板列出来');
    const stop = panel.startProposals();
    const found = (id) => panel.useProposals.getState().proposals.find((one) => one.id === id);
    const mine = () => found(proposal);
    panel.setOpen(mine());
    close = async () => {
      close = async () => {};
      stop();
      await doc.flush();
      withDocument(stopSync);
      link.close();
      db.close();
    };
    const state = () => panel.panelOf(mine());
    const sync = syncForProposals();
    const places = new Set();
    const taken = []; // 占过的，先占的在前
    const landed = new Set(); // 放进了那一步的
    const { reserve } = sync;
    sync.reserve = (there) => {
      const fill = reserve(there);
      places.add(fill);
      taken.push(fill);
      return (step) => (places.delete(fill), step && landed.add(fill), fill(step));
    };
    return {
      async load() {
        relist = null;
        content.resolve();
        await live();
      },
      /** 撤销栈里占着、还没有着落的位置有几个。 */
      places: () => places.size,
      /** 最后占的那个位置还空着没有：回答一个问它的函数。 */
      lastPlace() {
        const last = [...places].at(-1);
        return () => places.has(last);
      },
      /** 现在占着的几个里还有没有空着的：回答一个问它们的函数。 */
      anyPlace() {
        const now = [...places];
        return () => now.some((one) => places.has(one));
      },
      /** 接下来占的第一个位置还空着没有（还没占也算）：回答一个问它的函数，`gone()` 问它是不是没放进东西就还掉了。 */
      nextPlace() {
        const index = taken.length;
        const open = () => index >= taken.length || places.has(taken[index]);
        return Object.assign(open, { gone: () => !open() && !landed.has(taken[index]) });
      },
      /** 换成开着另一块（`false`：换回来，`null`：都关掉）。 */
      swap: (on = true) => panel.setOpen(on === null ? null : found(on ? other : proposal)),
      state,
      /** 开着的那一块。 */
      panel: () => panel.open,
      doc,
      history: () => useHistory.getState(),
      /** 这一页的白板，路径 → 文档。 */
      docs: () => Object.fromEntries(sync.documents()),
      /** 给哪几块面板留着状态。 */
      kept: () => Object.keys(panel.useProposals.getState().panels),
      /** 列表上有哪几块面板。 */
      listed: () => panel.useProposals.getState().proposals.map((one) => one.id),
      /** 从现在起，面板上的话和「还不确定」每变一次记一条；回答记下的。 */
      watch() {
        const seen = [];
        const words = () => Object.values(panel.useProposals.getState().panels).map(({ news, problem, unsure }) => [news, problem, unsure]);
        let last = JSON.stringify(words());
        t.after(panel.useProposals.subscribe(() => {
          const now = JSON.stringify(words());
          if (now !== last) seen.push(JSON.parse((last = now)));
        }));
        return seen;
      },
      shown: () => useBoard.getState().board.content,
      /** 屏幕上画着的（盖上效果的）白板。 */
      drawn: () => useShownBoard.getState().board.content,
      /** 画着的效果会写的。 */
      effect: () => panel.open.shown?.changes ?? null,
      /** 断开：之后的改动听不到。`what` 为 'stream'：只有事件流没到，请求照常有回答。 */
      cut: (what = true) => (deaf = what),
      /** 事件流没到时，编辑器自己从头重读一遍（重连之后、事件补来之前）。 */
      async reread() {
        const now = await snapshot();
        tell({ changes: {}, resync: true, epoch: now.epoch, seq: now.seq });
      },
      /** 重连后续不上，从头重读；重读到 release() 才有回答。 */
      async resync() {
        const gate = Promise.withResolvers();
        relist = gate.promise;
        const now = await snapshot();
        deaf = false;
        tell({ changes: {}, resync: true, epoch: now.epoch, seq: now.seq });
        link.take({ type: 'snapshot', ...now });
        return () => ((relist = null), gate.resolve());
      },
      /** 这一页和模块一样了，面板也歇下来了。 */
      async quiet() {
        await waitFor(async () => {
          await doc.flush();
          const now = await snapshot();
          const stored = Object.fromEntries(now.documents.map(({ path, data }) => [path, data]));
          const same = sync.caughtUp() && link.capability.version() === now.version && core.canonicalValuesEqual(Object.fromEntries(sync.documents()), stored);
          // 垫着的便签被别人挪了：贴纸画着的先跟过去，过一两秒才存（live-board.ts）。没存完不算停下来，这一笔晚到会盖掉后面写的。
          const place = (one) => [one?.x, one?.y, one?.on].map((value) => value ?? null);
          const followed = doc.content().elements.every((one) => one.type !== 'sticker' || core.canonicalValuesEqual(place(one), place(stored[`elements/${one.id}`])));
          const { running, timer, learning, adopting, state } = panel.open ?? {};
          return same && followed && !running && !timer && !learning && !adopting && (state?.problem ?? null) === null;
        }, '停下来', 8000);
      },
      /**
       * 拨到 `times`，等算完。和界面一样先记下拨过它：拨到的正是现在停的地方，也算拨过。
       * 机器忙时「采纳之前的样子」一时读不到，面板先不画、读到了自己再算（late）：那还不算完，这时点「采纳」没有东西可交。
       * `patient` 给假：读不到就不等了（网络正扣着，等不来），画没画出来调用的人自己看。
       */
      async turn(times, { patient = true } = {}) {
        panel.open.touch(['times']);
        panel.open.set({ times });
        await waitFor(() => !panel.open.running && !(patient && panel.open.late), '算完');
      },
      adopt: () => panel.open.adopt(),
      /** 和界面拨控件一样：记下拨过哪几个，再改取值。 */
      move(inputs) {
        panel.open.touch(Object.keys(inputs));
        panel.open.set({ ...state().inputs, ...inputs });
      },
      reset: () => panel.open.reset(),
      /** 清单里这块算不算采纳过（带 start 的才有清单）。 */
      adopted: () => link.capability.shelf()?.panels.find((one) => one.id === proposal)?.adopted ?? null,
      /** 这一页的沙盒里还有没有在算的（面板歇着）。 */
      idle: () => !panel.open.running && !panel.open.timer && !panel.open.measuring,
      /** 自己改一步。 */
      edit: (recipe) => changeElements(recipe, { label: '自己改的' }),
      undo: () => page.keys.undo(),
      redo: () => page.keys.redo(),
    };
  };
  return {
    env, id, proposal, thread, docs, others, open, sleep,
    /** 扣住地址以这个结尾（或者配得上这个式子）的请求的回答，回答放行的函数。`before`：扣在到模块之前，放行时才去问。放行函数的 `reached` 在头一个被扣的请求发出时兑现。 */
    hold: held.hold,
    /** 地址配得上这个式子的请求都连不上（`null`：恢复）。 */
    block: (end) => (lostFor = end),
    /** 删掉面板挂着的那条批注。 */
    async discard(one = thread) {
      const { status, body } = await env.svc('POST', `/files/${id}/comments/remove`, { thread: one });
      if (status !== 200) throw new Error(`批注没删掉：${JSON.stringify(body)}`);
    },
    /** 同一条批注上换一块面板（不给 `thread` 就另开一条批注）；回答 { proposal, thread }。 */
    renew: (one = thread, algorithm = compute) => env.call('propose', { file: FILE, ...(one ? { thread: one } : { at }), title: '新的一块', controls, compute: algorithm }),
    /** 按编号查过几次。 */
    asked: () => asked,
    /** 模块重启：写回、关掉，在同一个状态目录上重新起一份；这一页自己重连。 */
    async restart() {
      await env.buffer.close();
      const { workspace, state } = env;
      Object.assign(env, await startEnv({ lib: await loadLib(), workspace, state, threads: Object.fromEntries(['s1', 's2', 's3'].map((one) => [one, workspaceOf(workspace)])) }));
      slowed();
      t.after(() => env.buffer.close().catch(() => {}));
    },
    /** 提交到了模块，取面板（进队列之前）要等 `promise`。 */
    stick: (promise) => (stuck = promise),
    /** 接下来的一笔提交写成了、改动也推给了页面，回答还没出模块：等 `promise`。 */
    linger: (promise) => (lingering = promise),
    /** 采纳的取值从此读不出来（存大段文字的文件丢了）。 */
    forget: () => (forgotten = true),
    /** 交过几次提交（重交的也算）。 */
    sent: () => sent,
    /**
     * 提交的回答都丢了，直到总时限。`commits`：'written' 写成了，'slow' 到了模块、没等它做完，'never' 没送到，'late' 压着、deliver() 时才到模块，'through' 照常；
     * `lookups`：查回执也读不到（'first'：只有头一次查，也就是查这次提交的，挂到 over() 才回答）；`bridge`：丢了的回答以桥接层的 502 回来。回答 { over(), deliver() }。
     */
    outage(commits, { lookups = true, bridge = false } = {}) {
      const mine = (out = { commits, lookups, bridge, late: null, gate: Promise.withResolvers() });
      // 前一次断线还没完就换一种断法（'through'）时，现在的是缩短过的，不能记下它拿来还原。
      limits.commit = commits === 'through' ? COMMIT : 40;
      return {
        over: () => ((out = null), mine.gate.resolve(), (limits.commit = COMMIT)),
        /** 压着的提交这时才到模块；回答它写成了没有。 */
        deliver: async () => (await mine.late()).ok,
      };
    },
    /** 别的窗口采纳：不经过这一页。 */
    async window(times, writes) {
      const { version } = await snapshot();
      const answer = await env.svc('POST', `/files/${id}/commit`, { session: 's2', basis: { kind: 'artifact', version }, proposal, operation: `w-${version}`, inputs: { times }, writes });
      if (answer.status !== 200) throw new Error(`别的窗口没采纳成：${JSON.stringify(answer.body)}`);
      return answer.body;
    },
  };
}
