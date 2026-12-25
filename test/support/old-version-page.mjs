// 看旧版本时白板的一侧从头接到尾：真的模块、视图的 db 和 history 能力、编辑器的同步和撤销栈、公用控制器和白板交给它的那几样
// （whiteboard-editor/src/services/old-version.ts）。只有要页面才有的换成替身。字体算已经载入，所以文字多的形状会被撑高。
import { setMaxListeners } from 'node:events';
import { connectDb } from '../../plugin/view/host/capabilities/db.mjs';
import { connectHistory } from '../../plugin/view/host/capabilities/history.mjs';
import { baselineEnv } from './baseline.mjs';
import { editorSource } from './editor.mjs';
import { waitFor } from './mock-coda.mjs';

const page = (globalThis.__oldVersionPage = { session: null, fonts: null });
const EDITOR = 'whiteboard-editor/src/';
export const load = editorSource({
  'ui/src/index': 'export const toast = { add() {} };',
  'editor-kit/src/collab/restore-points': 'export const useRestoreItems = () => [], forgetRestorePoints = () => {};',
  [`${EDITOR}services/session`]: 'export const session = () => globalThis.__oldVersionPage.session, maybeSession = session, startSession = async () => {}, stopSession = () => {};',
  [`${EDITOR}services/viewport`]: 'export const cameraGliding = () => false, glideCamera = () => {}, stopCameraGlide = () => {};',
  [`${EDITOR}services/shell`]: 'export const setShellReport = () => {}, onShellCommand = () => () => {}, useShellDraws = { getState: () => ({ framed: false }) };',
  [`${EDITOR}services/agent`]: 'export const askedRecently = () => false, useAgent = { getState: () => ({ busy: false }), subscribe: () => () => {} };',
  [`${EDITOR}services/drawing-layers`]: 'export const setLayerHistory = () => {}, enterLayerAt = () => false, pressWhilePicked = () => false;',
  [`${EDITOR}services/table-edits`]: 'export const setTableEditor = () => {}, flushTableCell = () => {}, tableEditor = () => null;',
  [`${EDITOR}services/host-sync`]: 'export const reportHostSync = () => {};',
  [`${EDITOR}services/storage-scope`]: 'export const boardScope = () => String(Math.random());',
  [`${EDITOR}services/link-card`]: 'export const cancelPendingLinkOpen = () => {}, clickBoardLink = () => {}, openLink = () => {};',
  [`${EDITOR}elements/video-playback`]: 'export const videoClickedRecently = () => false;',
  [`${EDITOR}selection/next-offer`]: 'export const offerNextItem = () => {}, clearNextOffer = () => {};',
  [`${EDITOR}lib/fonts`]: 'export const onBoardFontsLoaded = (run) => ((globalThis.__oldVersionPage.fonts = run), () => {});',
});
globalThis.window ??= new EventTarget();
setMaxListeners(0, globalThis.window);
globalThis.requestAnimationFrame ??= (run) => setTimeout(run, 0);

export const board = await load(`${EDITOR}state/board`);
export const shown = await load(`${EDITOR}state/shown-board`);
export const looking = await load(`${EDITOR}state/looking-back`);
export const old = await load(`${EDITOR}services/old-version`);
export const commands = await load(`${EDITOR}services/commands`);
export const core = await load('whiteboard-core/src/index');
const { liveBoard, startSync, syncForProposals } = await load(`${EDITOR}services/sync`);

// 同步只问字体载入没有；别处按“没有 document”走（文字宽度用估的）。
const withDocument = (run) => {
  globalThis.document = { fonts: { status: 'loaded' }, visibilityState: 'visible', addEventListener() {}, removeEventListener() {} };
  try {
    return run();
  } finally {
    delete globalThis.document;
  }
};

/**
 * 页面在贴着的东西被别人挪开一两秒后，把跟着走的贴纸写进文件（whiteboard-core 的 scheduleStickerWrite）。
 * 这个计时扣在台子里，用例叫了才响：不然机器慢的时候它会插在两步中间。回答叫它响的那个函数，回答里是响了几次。
 */
function holdStickerWrites(t) {
  const held = new Map();
  const { setTimeout: set, clearTimeout: clear } = globalThis;
  globalThis.setTimeout = (run, ...rest) => {
    if (!String(run).includes('unmarkFollowedStickers')) return set(run, ...rest);
    const handle = {};
    held.set(handle, run);
    return handle;
  };
  globalThis.clearTimeout = (handle) => {
    if (!held.delete(handle)) clear(handle);
  };
  t.after(() => Object.assign(globalThis, { setTimeout: set, clearTimeout: clear }));
  return () => {
    let fired = 0;
    // 响得晚了它会再等一回，所以一直叫到没有排着的。
    while (held.size > 0 && fired < 5) {
      const [handle, run] = held.entries().next().value;
      held.delete(handle);
      fired += 1;
      run();
    }
    return fired;
  };
}

/** 打开一份白板（`elements`：编号 → 文档，照这个先后）。`leaveEditing`：看旧版本之前编辑器收尾时做什么。 */
export async function oldVersionPage(t, elements, { leaveEditing = () => {} } = {}) {
  const storeStickers = holdStickerWrites(t);
  const env = await baselineEnv(t);
  const { id } = env;
  const snapshot = () => env.buffer.snapshot(id);
  /** 文件里的元素，编号 → 文档。 */
  const file = async () => Object.fromEntries((await snapshot()).documents.filter(({ path }) => path.startsWith('elements/')).map(({ path, data }) => [path.slice('elements/'.length), data]));
  const at = (one) => (typeof one.path === 'string' ? one : { op: one.op, path: `elements/${one.id}`, ...(one.data ? { data: one.data } : {}), ...(one.patch ? { patch: one.patch } : {}) });
  const agent = (...writes) => env.buffer.write(id, writes.map(at), { actor: 'agent', session: 's1' });
  const other = (...writes) => env.buffer.write(id, writes.map(at), { actor: 'person', session: 's2' });
  await other(
    ...Object.keys(await file()).map((one) => ({ op: 'delete', id: one })),
    ...Object.entries(elements).map(([one, data]) => ({ op: 'set', id: one, data })),
    { op: 'update', path: 'board/meta', patch: { order: Object.keys(elements) } },
  );

  let refuse = null; // 配得上的请求读不到
  const realFetch = globalThis.fetch;
  globalThis.fetch = async (input, init = {}) => {
    const path = String(input).slice('coda-view://service/files/'.length);
    if (refuse?.test(path)) return Response.json({ error: { code: 'invalid', message: '测试里不收' } }, { status: 400 });
    return env.handler(new Request(`http://service/${path}`, init), { caller: { local: true }, signal: init.signal ?? new AbortController().signal });
  };
  const history = connectHistory({ id, session: 's1' });
  const db = await connectDb({ id, session: 's1', report: (event) => history.take(event) });
  page.session = { canEdit: true, canRestore: true, viewer: { id: 'v', role: 'editor' }, db: db.capability };
  const stopSync = withDocument(() => startSync());
  const doc = liveBoard();
  const said = [];
  const versions = old.createBoardVersions({
    documents: () => syncForProposals()?.documents() ?? null,
    onChange: (listener) => board.useBoard.subscribe((state, previous) => { if (state.board !== previous.board) listener(); }),
    leaveEditing: () => leaveEditing(),
    settle: () => syncForProposals().settle(),
    notify: (one) => said.push(one),
  });
  t.after(() => {
    versions.stop();
    withDocument(stopSync);
    history.close();
    db.close();
    globalThis.fetch = realFetch;
  });
  await waitFor(() => doc.getSnapshot().loadState === 'live', '编辑器载入');
  versions.start(history.capability);
  await versions.refresh();
  return {
    env, versions, said, file, agent, other, doc, history, storeStickers,
    state: () => versions.store.getState(),
    head: async () => (await snapshot()).version,
    /** 某一版的元素，从模块直接读。 */
    async at(n) {
      const files = await history.capability.files(n);
      const paths = Object.keys(files).filter((path) => path.startsWith('db/elements/'));
      return Object.fromEntries(await Promise.all(paths.map(async (path) => [path.slice('db/elements/'.length), JSON.parse(await history.capability.read(n, path))])));
    },
    /** 画面上的元素，编号 → 元素。 */
    screen: () => Object.fromEntries(shown.useShownBoard.getState().board.content.elements.map((one) => [one.id, one])),
    /** 这一页的白板上的。 */
    here: () => Object.fromEntries([...syncForProposals().documents()].filter(([path]) => path.startsWith('elements/')).map(([path, data]) => [path.slice('elements/'.length), data])),
    /** 自己改一步。 */
    edit: (one, patch, options) => board.changeElements((elements) => elements.map((each) => (each.id === one ? { ...each, ...patch } : each)), { label: '自己改的', ...options }),
    undo: () => commands.undo(),
    redo: () => commands.redo(),
    /** 字体这时才到。 */
    fontsLoaded: () => withDocument(() => page.fonts()),
    refuse: (pattern) => (refuse = pattern),
    /** 这一页和模块一样了，列表也是最新的。 */
    async quiet() {
      await waitFor(async () => {
        await doc.flush();
        const now = await snapshot();
        return syncForProposals().caughtUp() && core.canonicalValuesEqual(Object.fromEntries(syncForProposals().documents()), Object.fromEntries(now.documents.map(({ path, data }) => [path, data])));
      }, '停下来', 8000);
      await versions.refresh();
    },
  };
}
