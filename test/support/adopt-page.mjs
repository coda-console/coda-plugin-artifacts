// 可调方案在白板上的一侧从头接到尾，连同步和撤销栈都是真的（whiteboard-editor/src/services/sync.ts）：真的模块、视图的 db 和 proposals 能力。
// 只有要页面才有的（字体、快捷键、外壳、视角）换成替身。字体算已经载入，所以文字多的形状会被撑高，下一次本地编辑时存进文件。
import { setMaxListeners } from 'node:events';
import { nodeSpawn } from '../../plugin/skills/board/scripts/node-spawn.mjs';
import { connectDb } from '../../plugin/view/host/capabilities/db.mjs';
import { connectProposals } from '../../plugin/view/host/capabilities/proposals.mjs';
import { proposalsFor } from '../../plugin/lib/proposals.mjs';
import { baselineEnv } from './baseline.mjs';
import { editorSource } from './editor.mjs';
import { FILE, loadLib, startEnv } from './env.mjs';
import { sleep, waitFor, workspaceOf } from './mock-coda.mjs';

const page = (globalThis.__adoptPage = { session: null, keys: null });
const EDITOR = 'whiteboard-editor/src/';
const load = editorSource({
  'ui/src/index': 'export const toast = { add() {} };',
  [`${EDITOR}services/session`]: 'export const session = () => globalThis.__adoptPage.session, maybeSession = session;',
  [`${EDITOR}services/viewport`]: 'export const cameraGliding = () => false, glideCamera = () => {}, stopCameraGlide = () => {};',
  [`${EDITOR}services/shell`]: 'export const setShellReport = () => {}, onShellCommand = () => () => {}, useShellDraws = { getState: () => ({ framed: false }) };',
  [`${EDITOR}services/commands`]: 'export const installUndoHandler = (keys) => ((globalThis.__adoptPage.keys = keys), () => {}), undo = () => {}, redo = undo;',
  [`${EDITOR}services/agent`]: 'export const askedRecently = () => false, useAgent = { getState: () => ({ busy: false }), subscribe: () => () => {} };',
  [`${EDITOR}services/drawing-layers`]: 'export const setLayerHistory = () => {};',
  [`${EDITOR}services/table-edits`]: 'export const setTableEditor = () => {}, flushTableCell = () => {};',
  [`${EDITOR}services/host-sync`]: 'export const reportHostSync = () => {};',
  [`${EDITOR}services/storage-scope`]: 'export const boardScope = () => String(Math.random());',
  [`${EDITOR}tools/gesture`]: 'export const isGestureKey = () => false;',
  [`${EDITOR}lib/fonts`]: 'export const onBoardFontsLoaded = () => () => {};',
});
globalThis.window ??= new EventTarget();
setMaxListeners(0, globalThis.window);
globalThis.requestAnimationFrame ??= (run) => setTimeout(run, 0);
export const panel = await load(`${EDITOR}collab/proposal-panel`);
const { changeElements, useBoard } = await load(`${EDITOR}state/board`);
const { useHistory } = await load(`${EDITOR}state/history`);
const { liveBoard, startSync, syncForProposals } = await load(`${EDITOR}services/sync`);
export const core = await load('whiteboard-core/src/index');

// 同步只问字体载入没有；别处按“没有 document”走（文字宽度用估的）。
const withDocument = (run) => {
  globalThis.document = { fonts: { status: 'loaded' }, visibilityState: 'visible', addEventListener() {}, removeEventListener() {} };
  try {
    return run();
  } finally {
    delete globalThis.document;
  }
};

// 「最多等 10 秒」的那几处：平常等不到头，别让它们拖着进程不退；hurry 让它们只等这么久（毫秒），回答恢复的函数。
const realTimeout = globalThis.setTimeout;
let longest = 10_000;
let pace = 1;
globalThis.setTimeout = (run, wait, ...rest) => (wait === 10_000 ? realTimeout(run, longest, ...rest).unref() : realTimeout(run, (wait ?? 0) / pace, ...rest));
/** 等的都按这个倍数缩短（攒一批、等停顿、过会儿再试），好多跑几轮。 */
export const quicken = (times) => (pace = times);
export function hurry(ms) {
  longest = ms;
  return () => (longest = 10_000);
}

/** 一份白板（`elements`：路径 → 文档；不给就用示例）、一块面板（`second`：再来一块，这是它的算法）。回答的 open() 打开一页（再开就是重新载入）。 */
export async function adoptPage(t, { compute, second, elements, controls = [{ id: 'times', kind: 'slider', label: '几倍', min: 1, max: 9, step: 1, value: 1 }] }) {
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
  const { proposal } = await env.call('propose', { file: FILE, at, title: '调一调', controls, compute });
  const other = second && (await env.call('propose', { file: FILE, at, title: '另一块', controls, compute: second })).proposal;
  const held = new Map();
  const limits = { attempt: 10_000, commit: 30_000 }; // 视图提交的时限（proposals.mjs），outage 时缩短
  let stuck = null; // 模块取面板时等它：提交到了，还没进队列
  const slowed = () => {
    const proposals = proposalsFor(env.buffer, env.state);
    const { get } = proposals;
    proposals.get = async (...given) => (await stuck, get(...given));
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
    if (out && /\/operations\/[^/]+$/.test(path)) {
      if (out.lookups === true) return lose(out);
      if (out.lookups === 'first') ((out.lookups = false), await out.gate.promise);
    }
    const answer = await env.handler(new Request(`http://service/${path}`, init), { caller: { local: true }, signal: controller.signal });
    await [...held].find(([end]) => path.endsWith(end))?.[1];
    if (forgotten && /\/(proposals|operations\/[^/]+)$/.test(path) && answer.ok) {
      const lost = (one) => ({ ...one, inputs: null, inputsUnreadable: true });
      const body = await answer.json();
      return Response.json(body.proposals ? { ...body, proposals: body.proposals.map((one) => ({ ...one, adopted: one.adopted.map(lost) })) } : lost(body));
    }
    return answer;
  };
  let sent = 0;
  let forgotten = false;
  let close = async () => {};
  t.after(async () => {
    held.clear();
    await close();
    globalThis.fetch = realFetch;
  });

  const open = async () => {
    await close();
    let deaf = false;
    let tell;
    let relist = null;
    const link = connectProposals({ id, session: 's1', spawn: nodeSpawn, limits });
    const db = await connectDb({ id, session: 's1', report: (event) => deaf || link.take(event) });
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
    const stopSync = withDocument(() => startSync());
    const doc = liveBoard();
    await waitFor(() => doc.getSnapshot().loadState === 'live', '编辑器载入');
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
    let places = 0;
    const { reserve } = sync;
    sync.reserve = () => {
      const fill = reserve();
      places += 1;
      return (step) => ((places -= 1), fill(step));
    };
    return {
      /** 撤销栈里占着、还没有着落的位置有几个。 */
      places: () => places,
      /** 换成开着另一块（`false`：换回来，`null`：都关掉）。 */
      swap: (on = true) => panel.setOpen(on === null ? null : found(on ? other : proposal)),
      state,
      doc,
      history: () => useHistory.getState(),
      shown: () => useBoard.getState().board.content,
      /** 画着的效果会写的。 */
      effect: () => panel.open.shown?.changes ?? null,
      /** 断开：之后的改动听不到。 */
      cut: () => (deaf = true),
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
          const same = sync.caughtUp() && link.capability.version() === now.version && core.canonicalValuesEqual(Object.fromEntries(sync.documents()), Object.fromEntries(now.documents.map(({ path, data }) => [path, data])));
          const { running, timer, learning, adopting, state } = panel.open;
          return same && !running && !timer && !learning && !adopting && state.problem === null;
        }, '停下来', 8000);
      },
      async turn(times) {
        panel.open.set({ times });
        await waitFor(() => !panel.open.running, '算完');
      },
      adopt: () => panel.open.adopt(),
      /** 自己改一步。 */
      edit: (recipe) => changeElements(recipe, { label: '自己改的' }),
      undo: () => page.keys.undo(),
      redo: () => page.keys.redo(),
    };
  };
  return {
    env, id, proposal, docs, others, open, sleep,
    /** 扣住地址以这个结尾的请求的回答，回答放行的函数。 */
    hold(end) {
      const gate = Promise.withResolvers();
      held.set(end, gate.promise);
      return () => {
        if (held.get(end) === gate.promise) held.delete(end);
        gate.resolve();
      };
    },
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
      const { commit } = limits;
      if (commits !== 'through') limits.commit = 40;
      return {
        over: () => ((out = null), mine.gate.resolve(), (limits.commit = commit)),
        deliver: () => mine.late(),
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
