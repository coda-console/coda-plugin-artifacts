// 底边、选中条、右键接在一个假外框上：白板的状态、动作、撤销都是真的（whiteboard-editor/src/chrome/tools.ts），交出去的条由测试拿着点。
// 只有要页面才有的换成替身：每个 .tsx 导出的都是空壳，动画帧由测试一帧一帧放。
import { globSync, readFileSync } from 'node:fs';
import { setMaxListeners } from 'node:events';
import { connectDb } from '../../plugin/view/host/capabilities/db.mjs';
import { formatFor } from '../../plugin/view/host/formats/index.mjs';
import { baselineEnv } from './baseline.mjs';
import { editorSource } from './editor.mjs';
import { waitFor } from './mock-coda.mjs';

const PACKAGES = new URL('../../vendor/open-artifacts/packages/', import.meta.url).pathname;
const EDITOR = 'whiteboard-editor/src/';
const shells = Object.fromEntries(globSync('*/src/**/*.tsx', { cwd: PACKAGES }).map((file) => {
  const source = readFileSync(PACKAGES + file, 'utf8');
  const own = [...source.matchAll(/^export (?:async )?(?:function|const|class|let) (\w+)/gm)].map(([, name]) => name);
  const passed = [...source.matchAll(/^export \{([^}]*)\}/gm)].flatMap(([, list]) => list.split(',')).map((one) => one.trim().split(' as ').pop()).filter((name) => /^\w+$/.test(name));
  return [file.replace(/\.tsx$/, ''), [...own, ...passed].map((name) => `export const ${name} = () => null;`).join('\n')];
}));
const page = (globalThis.__toolsPage = { session: null, toasts: [] });
// `看里面` 出不出现照真的答；卡片里面没画出来，`enterCard` 问了谁、接不接由测试定。
const CARD = `${EDITOR}services/file-card`;
const load = editorSource({
  [CARD]: `export { canLookInside } from '${new URL(`${PACKAGES}${CARD}.ts`, 'file:')}'; export const enterCard = (id) => globalThis.__toolsPage.enterCard?.(id) ?? false;`,
  ...shells,
  'ui/src/index': 'export const toast = { add: ({ title, description }) => globalThis.__toolsPage.toasts.push(description ? `${title}｜${description}` : title) }, cn = () => "";',
  'export-kit/src/index': 'const none = async () => null; export const blobToDataUrl = none, drawScaled = none, edgeScale = () => 1, encodePreferringWebp = none;',
  [`${EDITOR}services/session`]: 'export const session = () => globalThis.__toolsPage.session, maybeSession = session, startSession = async () => {}, stopSession = () => {};',
  [`${EDITOR}services/storage-scope`]: 'export const boardScope = () => String(Math.random());',
  [`${EDITOR}chrome/draws`]: 'export const createDraws = () => Object.fromEntries(["link", "stickers", "mix", "scrub", "layers", "files"].map((name) => [name, () => () => () => {}]));',
});
globalThis.window ??= new EventTarget();
setMaxListeners(0, globalThis.window);
globalThis.window.coda = { platform: 'mac' };
let frames = [];
globalThis.requestAnimationFrame = (run) => frames.push(run);
globalThis.cancelAnimationFrame = (n) => { frames[n - 1] = undefined; };
/** 放一帧。 */
export const frame = () => {
  const now = frames;
  frames = [];
  for (const run of now) run?.();
};

export const { connectTools } = await load(`${EDITOR}chrome/tools`);
export const { putFile } = await load(`${EDITOR}chrome/act`);
export const { relativeHref } = await load(`${EDITOR}lib/file-href`);
export const { followLink } = await load('protocol/src/link-target');
export const { bottomTools } = await load(`${EDITOR}chrome/bottom`);
export const { selectionTools } = await load(`${EDITOR}chrome/selection`);
const { mayEdit, readFacts } = await load(`${EDITOR}chrome/read`);
export const { useSelection } = await load(`${EDITOR}state/selection`);
export const { useBoard, setBoardSnapshot, EMPTY_BOARD } = await load(`${EDITOR}state/board`);
export { mayEdit };
export const { useTool } = await load(`${EDITOR}state/tool`);
export const { useCamera } = await load(`${EDITOR}state/camera`);
export const { useHistory } = await load(`${EDITOR}state/history`);
export const { undo, redo } = await load(`${EDITOR}services/commands`);
export const { listenForMenu, openContextMenu, openContextMenuAt } = await load(`${EDITOR}services/context-menu`);
export const { useComments, boardComments, startComments } = await load(`${EDITOR}collab/comments`);
export const { connectMany } = await load(`${EDITOR}collab/many`);
export const { boardPlaces, wholeIds, anchorOn, placeOn, TOO_MANY } = await load(`${EDITOR}collab/board-places`);
export const { useMany, manyIds, startMany } = await load(`${EDITOR}tools/many`);
export const { useLookingBack, pickOld } = await load(`${EDITOR}state/looking-back`);
export const { useInteraction } = await load(`${EDITOR}selection/store`);
export const { pickingBar } = await load('editor-kit/src/collab/picks');
export const { selectPress } = await load(`${EDITOR}tools/select`);
export const { eraserPress } = await load(`${EDITOR}tools/eraser`);
export const { hitContext, manyTargetAt } = await load(`${EDITOR}tools/hit`);
export const { installKeyboard } = await load(`${EDITOR}services/keyboard`);
export const { installClipboard } = await load(`${EDITOR}services/clipboard`);
export const { installDrop } = await load(`${EDITOR}services/drop`);
export const { surfaceRef, boardGestureCanceller } = await load(`${EDITOR}canvas/surface`);
export const { startSayKeys } = await load(`${EDITOR}collab/say`);
export const { hintPan, hintMany } = await load(`${EDITOR}services/select-hints`);
export const { hint, hintQuietly } = await load(`${EDITOR}services/hint`);
export const { useLinkCard } = await load(`${EDITOR}state/link-card`);
export const { isApplePlatform } = await load(`${EDITOR}lib/tools`);
const { liveBoard, startSync, syncForProposals } = await load(`${EDITOR}services/sync`);

const node = () => Object.assign(new EventTarget(), { style: {}, setAttribute() {}, append() {}, remove() {}, click() {} });
const root = { style: { setProperty: (name, value) => { root.style[name] = value; }, removeProperty: (name) => { delete root.style[name]; } } };
/** 页面根上的样式。 */
export const pageStyle = root.style;
const withDocument = (run) => {
  globalThis.document = Object.assign(new EventTarget(), { fonts: { status: 'loaded' }, visibilityState: 'visible', getSelection: () => null, createElement: node });
  document.body = Object.assign(node(), { ownerDocument: document });
  document.documentElement = root;
  try {
    return run();
  } finally {
    delete globalThis.document;
  }
};

/** 只记下收到了什么的外框。 */
function fakeChrome() {
  const layouts = new Set();
  let layout = { covered: { top: 48, right: 0, bottom: 64, left: 0 }, dock: null };
  const chrome = {
    now: { bottom: undefined, phone: undefined, selection: undefined, menu: null }, handed: { bottom: 0, phone: 0, selection: 0 }, hints: [], moves: 0, went: 0, closes: 0, layer: null,
    // iPhone 上四角藏着没有，和点到空处叫了几回。
    away: false,
    tapped: 0,
    motion: { tapped: () => { chrome.tapped += 1; } },
    state: { get: () => ({ layer: chrome.layer, away: chrome.away }), subscribe: () => () => {} },
    layout: { get: () => layout, subscribe: (watcher) => (layouts.add(watcher), () => layouts.delete(watcher)) },
    bottom: (value) => { chrome.now.bottom = value; chrome.handed.bottom += 1; },
    phoneMode: (value) => { chrome.now.phone = value; chrome.handed.phone += 1; },
    selection: (value) => { chrome.now.selection = value; chrome.handed.selection += 1; },
    menu: (at, rows) => { chrome.now.menu = rows; },
    hint: (text, run) => chrome.hints.push({ text, run }),
    close: () => { chrome.closes += 1; chrome.now.menu = null; return true; },
    moved: () => { chrome.moves += 1; },
    /** 外框让位了。 */
    relayout: (next) => { layout = { ...layout, ...next }; for (const watcher of [...layouts]) watcher(layout); },
  };
  chrome.went = () => {};
  chrome.changed = () => {};
  return chrome;
}

const flat = (groups) => (groups ?? []).flat();
/** 一颗按钮；`layer` 给了就在那一层里找。没有就抛错。 */
const find = (groups, id, layer) => {
  const items = layer === undefined ? flat(groups) : flat(find(groups, layer).rows());
  const item = items.find((one) => one.id === id);
  if (item === undefined) throw new Error(`${layer ?? '条上'}没有 ${id}：${items.map((one) => one.id).join(' ')}`);
  return item;
};

/** 打开一份白板（编号 → 文档，照这个先后），底边和选中条接上假外框。`platform`：mac、ios；`canEdit`：能不能改。 */
export async function toolsPage(t, elements, { platform = 'mac', canEdit = true, canComment = false, board = 'a.board.json' } = {}) {
  globalThis.window.coda.platform = platform;
  const env = await baselineEnv(t);
  const { id } = env;
  const at = ({ id: one, ...write }) => ({ ...write, path: `elements/${one}` });
  const file = async () => Object.fromEntries((await env.buffer.snapshot(id)).documents.filter(({ path }) => path.startsWith('elements/')).map(({ path, data }) => [path.slice('elements/'.length), data]));
  const agent = (...writes) => env.buffer.write(id, writes.map(at), { actor: 'agent', session: 's1' });
  await agent(...Object.keys(await file()).map((one) => ({ op: 'delete', id: one })), ...Object.entries(elements).map(([one, data]) => ({ op: 'set', id: one, data })));
  await env.buffer.write(id, [{ op: 'update', path: 'board/meta', patch: { order: Object.keys(elements) } }], { actor: 'agent', session: 's1' });
  const realFetch = globalThis.fetch;
  globalThis.fetch = (input, init = {}) => env.handler(new Request(`http://service/${String(input).slice('coda-view://service/files/'.length)}`, init), { caller: { local: true }, signal: init.signal ?? new AbortController().signal });
  const db = await connectDb({ id, session: 's1', report: () => {} });
  page.session = { canEdit, canComment, canAsk: canComment, viewer: { id: 'v', role: 'editor' }, db: db.capability, faces: { sees: (path) => formatFor(path)?.face === true, formatOf: (path) => formatFor(path)?.name }, links: { path: board } };
  setBoardSnapshot(EMPTY_BOARD); // 上一份的不留着
  const stopSync = withDocument(() => startSync());
  page.toasts = [];
  const chrome = fakeChrome();
  useSelection.getState().select([]);
  useTool.getState().pick({ tool: 'select' });
  useCamera.getState().setViewport(1200, 800);
  const stop = withDocument(() => connectTools(chrome));
  t.after(() => {
    withDocument(stop);
    withDocument(stopSync);
    db.close();
    globalThis.fetch = realFetch;
  });
  await waitFor(() => liveBoard().getSnapshot().loadState === 'live' && useBoard.getState().board.content.elements.length === Object.keys(elements).length, '编辑器载入');
  const here = () => Object.fromEntries(useBoard.getState().board.content.elements.map((one) => [one.id, one]));
  return {
    chrome, file, agent, here, toasts: () => page.toasts,
    /** 人从「文件」那一层点了一份（外壳给的那一行）。 */
    put: (row) => withDocument(() => putFile(row)),
    select: (...ids) => useSelection.getState().select(ids),
    /** 选中条、底边上的一颗（`layer`：点开的那一层里的）。 */
    pop: (one, layer) => find(chrome.now.selection?.tools, one, layer),
    bar: (one, layer) => find(chrome.now.bottom.groups, one, layer),
    popIds: () => (chrome.now.selection ? flat(chrome.now.selection.tools).map((one) => one.id) : null),
    /** 能不能改变了：宿主重新报一次状态。 */
    allow(can) {
      page.session = { ...page.session, canEdit: can };
      const { board, status } = useBoard.getState();
      setBoardSnapshot(board, { status: 'offline' });
      setBoardSnapshot(board, { status });
    },
    /** 照现在的白板当场算一遍，和交出去的比。 */
    fresh: () => {
      const facts = readFacts(platform === 'ios');
      const hands = { send() {}, draw: new Proxy({}, { get: () => () => () => () => {} }) };
      return { selection: selectionTools(facts, hands), bottom: bottomTools(facts, hands) };
    },
    /** 这一轮里该重算的都算完。 */
    settle: () => new Promise((resolve) => { setImmediate(() => { frame(); setImmediate(resolve); }); }),
    /** 别处写的到了这一页。 */
    arrived: () => waitFor(async () => {
      await liveBoard().flush();
      const [disk, mine] = [await file(), Object.fromEntries([...syncForProposals().documents()].filter(([path]) => path.startsWith('elements/')).map(([path, data]) => [path.slice('elements/'.length), data]))];
      return syncForProposals().caughtUp() && JSON.stringify(Object.keys(disk).sort()) === JSON.stringify(Object.keys(mine).sort()) && Object.keys(disk).every((one) => sameData(disk[one], mine[one]));
    }, '和文件一样', 8000),
  };
}
const sorted = (value) => (value && typeof value === 'object' && !Array.isArray(value) ? Object.fromEntries(Object.keys(value).sort().map((key) => [key, sorted(value[key])])) : value);
const sameData = (one, other) => JSON.stringify(sorted(one)) === JSON.stringify(sorted(other));
