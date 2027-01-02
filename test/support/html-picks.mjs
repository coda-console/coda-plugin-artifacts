// 网页「一句话说几处」的测试页：指的状态（pointing.ts）、批注那一路（remarks.ts）、换算和跟着走的算法都是真的；
// 框、外框、模块是假的。框里每样东西按编号从上往下排，一样高 50，看得见 600。
import { pageOf } from '../../plugin/lib/html/page.mjs';
import { pageTools } from '../../plugin/view/host/capabilities/page-comments.mjs';
import { ASK_LOGIC, editorSource } from './editor.mjs';

const memory = new Map();
globalThis.localStorage ??= { getItem: (key) => memory.get(key) ?? null, setItem: (key, value) => void memory.set(key, value), removeItem: (key) => void memory.delete(key) };
const load = editorSource({
  ...ASK_LOGIC, // 画界面的（.tsx）不在 Node 里跑，只留纯逻辑的几份
  'editor-kit/src/collab/restore-points': 'export const createRestorePoints = () => ({ reset() {}, useItems: () => [] }), useRestoreItems = () => [], forgetRestorePoints = () => {};',
});
const { createRemarks } = await load('html-editor/src/remarks');
const { createPointing } = await load('html-editor/src/pointing');
const { createPageAsk } = await load('html-editor/src/ask');
const { connectPoint } = await editorSource({
  'ui/src/index': 'export const isComposingKey = () => false;',
  'editor-kit/src/index': 'export const tellFirst = () => {};',
  'editor-kit/src/chrome/facts': 'export const touchLayout = () => false;',
})('html-editor/src/chrome/point');

export const ROW = 50;
const still = (value) => ({ get: () => value, subscribe: () => () => {} });

/** 模块那边：按编号认「同一句又交了一次」。`deaf`：记下了，回答丢了。 */
export function moduleSide() {
  const side = { threads: [], deaf: false, hold: null };
  side.capability = {
    list: async () => [...side.threads],
    onChange: () => () => {},
    async create({ operation, text, look, ...input }) {
      await side.hold;
      let made = side.threads.find((one) => one.operation === operation);
      if (!made) {
        made = { id: `t${side.threads.length + 1}`, ...input, location: {}, operation, status: 'open', messages: [{ id: 'm', author: { kind: 'person', name: '我' }, text, at: '' }] };
        side.threads.push(made);
      }
      if (side.deaf) throw new Error('没听到回音');
      return made;
    },
    async reply(id, text, { look }) {
      const one = side.threads.find((each) => each.id === id);
      one.messages.push({ id: `m${one.messages.length}`, author: { kind: 'person', name: '我' }, text, at: '', look });
      return one;
    },
    sendToAgent: async (id) => side.threads.find((one) => one.id === id),
  };
  return side;
}

let scopes = 0;
export async function htmlPicks(t, { text, side = moduleSide(), scope = `picks-${(scopes += 1)}` }) {
  const w = { file: text, top: 0, side, scope, said: [], reveals: [], asked: [], hidden: new Set(), old: null };
  const listeners = new Map();
  const tell = (kind, event) => { for (const one of [...(listeners.get(kind) ?? [])]) one(event); };
  const placed = new Map();
  const drawn = new Map();
  const state = { how: 'running', running: true };
  const rectOf = (at) => (w.hidden.has(at.n) ? null : { x: 0, y: at.n * ROW - w.top, width: 300, height: 40 });
  const shown = () => ({ text: w.file, trial: false });
  const page = {
    tools: pageTools, file: () => ({ text: w.file, version: 1 }), state: () => state, shown,
    point() {}, onPage: (rect) => rect, select() {}, skin() {}, lift: () => 0, box: () => ({ left: 0, top: 0, right: 800, bottom: 600 }), why: async (anchor) => (w.asked.push(anchor), null),
    async ring(at, up) {
      let one = pageOf(w.file).elements[at.n];
      let went = 0;
      while (went < up && one.tag !== 'body') [one, went] = [one.parent, went + 1];
      return { at: describe(one), up: went, more: one.tag !== 'body', shown: shown() };
    },
    async reveal(at) {
      w.reveals.push(at.n);
      w.top = at.n * ROW - 100;
      w.measure();
      return true;
    },
    marks: (owner, source) => (drawn.set(owner, source), { again() {}, stop: () => drawn.delete(owner) }),
    places: (owner, source) => (placed.set(owner, source), { again() {}, stop: () => placed.delete(owner) }),
    on(kind, listener) {
      (listeners.get(kind) ?? listeners.set(kind, new Set()).get(kind)).add(listener);
      return () => listeners.get(kind).delete(listener);
    },
  };
  const describe = (one, own) => ({ n: one.n, tag: one.tag, words: one.words, drawn: false, rect: { x: 0, y: one.n * ROW - w.top, width: 300, height: 40 }, size: [300, 40], wide: 700, ...own });
  const heard = (message) => tell('heard', { message, shown: shown() });
  const notify = ({ title, description }) => w.said.push(description ? `${title}｜${description}` : title);
  const watchers = new Set();
  const old = { get: () => ({ n: w.old }), subscribe: (one) => (watchers.add(one), () => watchers.delete(one)), now() {}, show() {} };
  const panels = still({ source: null });
  const pointing = createPointing({ page, old, notify });
  const remarks = createRemarks({ scope, page, old, pointing, panels, caps: { comments: side.capability, history: null, links: null, agent: null }, notify, covered: () => ({ top: 0, bottom: 0 }) });
  remarks.start();
  await tick();
  const store = remarks.comments.store;
  let stopped = false;
  const stop = () => { if (!stopped) { stopped = true; remarks.stop(); pointing.stop(); } };
  t.after(stop);
  return Object.assign(w, {
    page, pointing, remarks, store, picks: remarks.comments.picks, stop,
    now: () => store.getState(),
    /** 「请助手做」那张卡片背后，接着同一份批注和指的状态。 */
    ask() {
      const ask = createPageAsk({ remarks, page, pointing, old, panels });
      t.after(ask.stop);
      return ask;
    },
    /** 外框上「指一处」那一路（chrome/point.ts）是真的，外框是假的：`tuck` 是整套收起、回来，`key` 是在外面按一个键。 */
    chrome(ask) {
      const view = Object.assign(new EventTarget(), { document: { activeElement: null }, HTMLIFrameElement: class {}, focus() {} });
      page.place = { ownerDocument: { defaultView: view }, toggleAttribute() {} };
      page.pins = () => ({ placed: () => [], stop() {} });
      let state = { layer: 'near', tucked: false };
      const watchers = new Set();
      const chrome = { state: { get: () => state, subscribe: (one) => (watchers.add(one), () => watchers.delete(one)) }, motion: { aside() {} }, selection() {}, hint() {}, moved() {}, close: () => (ask.close(), true) };
      t.after(connectPoint(chrome, { point() {} }, { page, pointing, old, panels, pointed: { dismiss: () => false } }, remarks, ask, () => false));
      return {
        tuck(tucked) { state = { ...state, tucked }; for (const one of [...watchers]) one(state); },
        key(key) { view.dispatchEvent(Object.assign(new Event('keydown', { cancelable: true }), { key })); },
      };
    },
    /** 去看第几版；`null` 是回到现在。 */
    see(n) { w.old = n; for (const one of [...watchers]) one(); },
    /** 网页停了、又跑起来了。 */
    runs(on) { Object.assign(state, on ? { how: 'running', running: true } : { how: 'stopped', running: false }); tell('state', state); },
    elements: () => pageOf(w.file).elements,
    /** 框里量一遍，报给各路；定了贴着谁以后要跟的又多一处，再量一遍。 */
    measure() {
      for (let n = 0; n < 2; n += 1) for (const source of [...placed.values()]) source.moved(new Map(source.places(shown()).map(({ id, at }) => [id, rectOf(at)])));
    },
    tap(n, own = {}) { heard({ kind: 'pointed', at: describe(w.elements()[n]), ...own }); },
    area(ns, near = 0, own = {}) { heard({ kind: 'area', at: ns.map((n) => describe(w.elements()[n])), near, ...own }); },
    write(next) {
      const before = w.file;
      w.file = next;
      tell('file', { text: next, before });
    },
    marks: (owner) => drawn.get(owner)?.draw(shown()) ?? [],
    press: (owner, id) => drawn.get(owner).press(id),
    /** 框里点的这一颗，卡片自己接：外框不当成点旁边（chrome/mount.ts）。 */
    keeps: (owner, id) => drawn.get(owner).keeps?.(id) ?? false,
    /** 一个锚现在指着第几个元素。 */
    at: (anchor) => pageTools.target(w.file, anchor).at?.n ?? null,
  });
}
export const tick = () => new Promise((done) => setImmediate(done));
