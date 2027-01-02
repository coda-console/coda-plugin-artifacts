// 三维的一页，不开浏览器：真的工具交出面板、真的宿主那一头试算和采纳、真的 three 画着。
import { threeD } from '../../plugin/view/host/formats/three-d.mjs';
import * as edit from '../../plugin/lib/three-d/edit.mjs';
import * as extent from '../../plugin/lib/three-d/extent.mjs';
import * as panelRules from '../../plugin/lib/three-d/panel.mjs';
import { nodeSpawn } from '../../plugin/skills/board/scripts/node-spawn.mjs';
import { connectComments } from '../../plugin/view/host/capabilities/comments.mjs';
import { createLink } from '../../plugin/view/host/link.mjs';
import { editorSource } from './editor.mjs';
import { waitFor as wait } from './mock-coda.mjs';
import { env } from './three-d-env.mjs';
import { drawn, fixture, room, world } from './three-d-world.mjs';

const load = editorSource({
  'editor-kit/src/collab/TuneDock': 'export const connectTuneDock = () => null;', // 界面那一头不在 Node 里跑
  'editor-kit/src/collab/comments': 'export const localDrafts = () => ({});',
});
const [{ createDesk }, { createPanels }, tune] = [await load('model-editor/src/desk'), await load('editor-kit/src/dials/index'), await load('model-editor/src/tune')];

export const { handed, modelFormat, modelSource } = tune;
export const { WITHHELD } = tune;

export const FILE = 'a.glb', SIZE = 10;
const CONTROLS = [{ id: 'up', kind: 'slider', label: '抬高', min: 0, max: 1, step: 0.01, value: 0 }, { id: 'red', kind: 'toggle', label: '染红', value: false }];
export const waitFor = (check, what) => wait(check, what, 8000);
export const near = (a, b, slack = 1e-4) => Math.abs(a - b) <= slack;

/** 内容变了，面板隔一会儿（150 毫秒）才重新看一遍：歇满这么多拍，那一遍已经起步了。 */
const HEARD = 20;

/** 一页：打开一间小屋，助手交来一块面板（不另给的，抬高坐面、把它染红），面板开着。`rest`：等它歇下来再回。 */
export async function open(t, { table, compute, controls = CONTROLS, spawn = nodeSpawn, rest = true } = {}) {
  const made = fixture(room(table && { table })), e = await env(t, { [FILE]: made.bytes });
  await e.open(FILE);
  const id = e.id(FILE), seat = made.find('椅子 1', '坐面'), bowl = made.find('碗'), asked = [], troubles = [];
  const real = globalThis.fetch;
  globalThis.fetch = async (url, init = {}) => {
    const route = `/${String(url).replace('coda-view://service/', '').replace(/^files\//, '')}`;
    asked.push(route.split('/').at(-1));
    const asks = /\/steps\?stack=([^&]+)/.exec(route);
    if (asks) it.stack = decodeURIComponent(asks[1]); // 这一页的撤销栈叫什么
    if (route.endsWith('/trouble')) troubles.push(JSON.parse(init.body).message);
    it.going += 1;
    return Promise.resolve(e.ask(init.method ?? 'GET', route, init.body === undefined ? undefined : JSON.parse(init.body))).finally(() => (it.going -= 1));
  };
  t.after(() => { globalThis.fetch = real; });
  const { parts: shown } = await e.call('read', { file: FILE });
  const offered = await e.call('propose', {
    file: FILE, at: shown[0].at, title: '摆一摆', controls,
    compute: compute?.({ seat, bowl }) ?? `(inputs, artifact, kit) => kit.merge(inputs.up ? kit.move('${seat}', [0, inputs.up, 0]) : [], inputs.red ? kit.paint('${seat}', 0, { color: '#CC2222' }) : [])`,
  });
  const link = createLink(), comments = connectComments({ id, session: 's1', link });
  const caps = await threeD.connect({ id, session: 's1', link, comments, history: { capability: { restore: async () => {} } }, reportAs: () => () => {}, spawn });
  const parts = caps.parts.capability, heard = [];
  const it = { again: () => caps.parts.again(), covers: [], made, e, id, seat, bowl, parts, asked, troubles, heard, going: 0, commits: () => asked.filter((one) => one === 'commit').length, acts: () => asked.filter((one) => one === 'act').length };
  it.page = await world(made.bytes, made);
  it.desk = createDesk({
    parts, edit, facts: () => (parts.table().get('model')?.src === it.src ? it.page.facts : null), refusal: () => null,
    wear: (...given) => it.page.wear(...given), nameOf: (part) => parts.table().get(part)?.name ?? part, say: (text) => heard.push(text), sent() {}, changed: () => it.shaded?.(),
  });
  const take = (event) => {
    comments.take(event);
    for (const one of [caps.parts, caps.proposals]) one.take(event);
  };
  take({ type: 'connection', connected: true });
  take({ type: 'snapshot', ...(await e.buffer.snapshot(id)) });
  const off = await e.buffer.connect(id, {}, { send: take, end() {} });
  await waitFor(() => parts.ready() && caps.proposals.capability.list().length > 0, '面板到了');
  it.src = parts.table().get('model').src;
  parts.onChange((event) => {
    if (event.said) heard.push(event.said);
    it.desk.refresh();
  });
  const source = modelSource(parts, it.desk), code = { edit, extent, panel: panelRules };
  const outlines = () => it.page.outlines();
  // 正在算、正在问的有几样：没完的不算歇下来。
  const host = { ...caps.proposals.capability, compute: (...given) => ((it.going += 1), caps.proposals.capability.compute(...given).finally(() => (it.going -= 1))) };
  const { panels, shaded } = handed(createPanels(host, source, modelFormat({ code, desk: { cover: (docs) => (it.covers.push(docs), it.desk.cover(docs)) }, json: () => it.page.json, outlines, nameOf: (part) => parts.table().get(part).name }), () => {}, () => {}), it.desk);
  it.shaded = shaded;
  Object.assign(it, { panels, proposal: offered.proposal, panel: panels.open(offered.proposal, () => {}), host: caps.proposals.capability });
  t.after(() => {
    it.panel.close();
    panels.stop();
    off?.();
    for (const one of [caps.proposals, caps.parts, comments]) one.close();
  });
  it.reopen = () => {
    it.panel.close();
    it.panel = panels.open(offered.proposal, () => {});
  };
  Object.assign(it, {
    /** 拨到这样，等效果盖上。 */
    async dial(inputs) {
      for (const [control, value] of Object.entries(inputs)) it.panel.set(control, value);
      await it.calm();
    },
    calm: (beats = 4) => waitFor(() => !it.panel.state().busy && it.going === 0 && settled(it, beats), '歇下来'),
    high: (part = seat) => Math.max(...it.page.points(it.page.part(part), true).map((p) => p.y)),
    color: (part = seat) => drawn(it.page.part(part).own[0])[0].look.color,
    picture: () => drawn(it.page.root),
    docs: () => e.documents(FILE),
    edited: async () => Object.fromEntries([...(await e.documents(FILE))].flatMap(([path, { move, rotate, scale, paint }]) => (move || rotate || scale !== undefined || paint ? [[path, JSON.parse(JSON.stringify({ move, rotate, scale, paint }))]] : []))),
    version: async () => (await e.buffer.snapshot(id)).version,
    /** 人拖：照按下那一刻的样子变。 */
    drag: (part, by) => it.desk.attempt(edit.dragged(it.desk.raw(), [part], { move: by }), it.desk.raw()),
    /** 人在这一件上改几项（`edits`：{ move?, rotate?, scale?, paint? }，改到多少），交掉。 */
    async hand(edits, part = seat) {
      const why = it.desk.attempt({ [part]: edits });
      if (why !== null) throw new Error(why);
      it.desk.settle();
      await it.calm(HEARD);
    },
    async adopt() {
      const had = it.commits();
      if (!it.panel.state().ready) throw new Error(it.panel.state().problem ?? '没有可采纳的');
      it.panel.adopt();
      await waitFor(() => it.commits() > had && !it.panel.state().busy, '采纳了');
      await it.calm(HEARD);
    },
    async undo() {
      it.desk.undo();
      await it.calm(HEARD);
    },
    async redo() {
      it.desk.redo();
      await it.calm(HEARD);
    },
  });
  if (rest) await it.calm();
  return it;
}
/** 眼前拨着的数已经算过、画面也盖好了：连着几拍什么都不再变。 */
const last = new WeakMap();
function settled(it, beats) {
  const now = JSON.stringify([it.panel.state().inputs, [...it.desk.shown().values()].map(({ move, paint }) => [move, paint]), it.asked.length]);
  const was = last.get(it);
  const same = was?.now === now ? was.same + 1 : 0;
  last.set(it, { now, same });
  return same >= beats;
}
