// 文档「一句话说几处」的测试页：批注那一路（remarks.ts、tracker.ts、posting.ts）和认位置的算法都是真的；
// 页面、外框、模块是假的。正文一行高 20，从上往下排，看得见 600。
import { textTools as tools } from '../../plugin/view/host/capabilities/text-comments.mjs';
import * as code from '../../plugin/lib/markdown/useful.mjs';
import { editorSource } from './editor.mjs';
import { moduleSide, tick } from './html-picks.mjs';

export { moduleSide, tick };
export const ROW = 20;
const VIEW = 600;

/** 页面里要的几样。`frames`：下一帧要办的，测试自己叫。 */
const frames = [];
const flush = () => { for (let n = 0; n < 5 && frames.length; n += 1) for (const run of frames.splice(0)) run(); };
let coarse = false;
Object.assign(globalThis, {
  window: globalThis,
  innerHeight: VIEW,
  innerWidth: 1000,
  matchMedia: () => ({ get matches() { return coarse; } }),
  requestAnimationFrame: (run) => frames.push(run),
  cancelAnimationFrame: () => {},
  getComputedStyle: () => ({ getPropertyValue: () => '' }),
  ResizeObserver: class { observe() {} disconnect() {} },
});

const TOAST = 'export const said = []; export const toast = { add: (one) => said.push(one.description ? `${one.title}｜${one.description}` : one.title) };';
const load = editorSource({
  'editor-kit/src/collab/restore-points': 'export const createRestorePoints = () => ({ reset() {}, useItems: () => [] }), useRestoreItems = () => [], forgetRestorePoints = () => {};',
  'ui/src/index': TOAST,
  // 画界面的（.tsx）不在 Node 里跑：只拿卡片背后的那几样。
  'editor-kit/src/ask/react': ['ask', 'strip', 'strips', 'shelf'].map((file) => `export * from '@openartifactsai/editor-kit/ask/${file}';`).join(''),
});
const { createRemarks } = await load('markdown-editor/src/remarks');
const { createDocAsk } = await load('markdown-editor/src/ask');
const { said } = await import(`data:text/javascript,${encodeURIComponent(TOAST)}`);

let scopes = 0;
export async function docPicks(t, { text, side = moduleSide(), scope = `doc-${(scopes += 1)}`, touch = false, width = 1000, asks, agent = null }) {
  coarse = touch;
  // `paper`：预览里画着的那份字，正文改了要等一会才重画。
  const w = { file: text, paper: text, top: 0, side, scope, said, moves: 0, lights: [[], null], lit: [], chosen: null, saved: true, answers: Promise.resolve(true) };
  said.length = 0;
  const rail = { getBoundingClientRect: () => ({ top: -w.top, left: 0 }) };
  const lineOf = (at) => w.paper.slice(0, at).split('\n').length - 1;
  const box = ({ from, to }) => ({ left: 40, right: 400, top: lineOf(from) * ROW - w.top, bottom: (lineOf(to) + 1) * ROW - w.top });
  /** 屏幕上第几行：那一行的字。 */
  const lineAt = (y) => {
    const rows = w.paper.split('\n');
    const n = Math.floor((y + w.top) / ROW);
    if (!rows[n]) return null;
    const from = rows.slice(0, n).reduce((all, one) => all + one.length + 1, 0);
    return { from, to: from + rows[n].length };
  };
  const sheet = {
    rail,
    scroller: { get scrollTop() { return w.top; }, set scrollTop(to) { const next = Math.max(0, to); if (next !== w.top) w.moves += 1; w.top = next; }, addEventListener() {}, removeEventListener() {} },
    box,
    selected: () => w.chosen,
    light: (ranges, main = null) => { w.lit = ranges === null ? [] : [ranges].flat(); w.lights = [(ranges === null ? [] : [ranges].flat()).map((one) => w.file.slice(one.from, one.to)), main && w.file.slice(main.from, main.to)]; },
    put(at, y) { this.scroller.scrollTop = lineOf(at) * ROW - y; },
    piece: (_x, y) => lineAt(y),
    onWords: (range, _x, y) => { const { top, bottom } = box(range); return y >= top && y < bottom; },
  };
  const page = { getBoundingClientRect: () => ({ left: 0, top: 0, right: width, bottom: VIEW, width, height: VIEW }), clientHeight: VIEW, style: { setProperty: (_, value) => { w.room = parseFloat(value); } }, toggleAttribute() {}, removeAttribute() {} };
  let borrowed = 0;
  w.loans = [];
  const borrow = { open() { w.loans.push('open'); }, close() { w.loans.push('close'); }, drop() {}, move: (_, run) => { borrowed += 1; w.loans.push('move'); run(); }, reflow: (change) => change() };
  const remarks = createRemarks({
    scope, page, tools, borrow, panels: () => ({}), openLink() {}, history: () => null, useHistoryAvailable: () => false, preview() {}, agent,
    text: () => w.file,
    slice: (from, to) => w.file.slice(from, to),
    behind: () => w.paper !== w.file,
    settled: () => w.answers,
    version: () => (w.saved ? 1 : null),
    comments: side.capability,
    letGo: () => { w.chosen = null; },
    ...(asks ? { asks } : {}),
  });
  remarks.show(sheet);
  await tick();
  flush();
  const { store } = remarks.comments;
  let stopped = false;
  const stop = () => { if (!stopped) { stopped = true; remarks.stop(); } };
  t.after(stop);
  /** 一处现在指着的字：编辑器自己说的。 */
  const words = (anchor) => remarks.comments.labelOf(anchor).replace(/^「([^]*)」$/, '$1');
  const range = (quote, nth = 0) => {
    let from = -1;
    for (let n = 0; n <= nth; n += 1) from = w.file.indexOf(quote, from + 1);
    if (from < 0) throw new Error(`没有「${quote}」`);
    return { from, to: from + quote.length };
  };
  return Object.assign(w, {
    remarks, store, picks: remarks.comments.picks, stop, range, words, tick,
    now: () => store.getState(),
    borrowed: () => borrowed,
    /** 选中几个字，点 `再指一处`、`说一句`。 */
    gather(quote, nth) { remarks.gather(range(quote, nth)); flush(); },
    more(quote, nth) { remarks.pickMore(range(quote, nth)); flush(); },
    /** 点第几行（从 0 起，照正文）。 */
    tap(line) { remarks.pointAt(60, line * ROW - w.top + ROW / 2, false); flush(); },
    say() { w.picks.say(); flush(); },
    /** 正文换成 `next`。`byPerson`：人打的。`hold`：还没存下。`late`：预览还没重画，等 `redraw`。 */
    write(next, { byPerson = false, hold = false, late = false } = {}) {
      const before = w.file;
      w.file = next;
      if (!late) w.paper = next;
      remarks.moved(tools.hunks(before, next), byPerson, () => before);
      if (!hold) remarks.saved();
      flush();
    },
    redraw() { w.paper = w.file; remarks.redrawn(); flush(); },
    flush,
    chosenWords: () => store.getState().chosen.map((one) => words(one.anchor)),
    openWords: () => store.getState().open?.places.map((one) => words(one.anchor)) ?? null,
    /** 手上的几处（写着的那句的，或正选着的）各在第几行：照标出来的那几段认，不自己再算一遍。 */
    rows() {
      const places = store.getState().open?.places ?? store.getState().chosen;
      return new Map(w.lit.length === places.length ? places.map((one, n) => [one.id, lineOf(w.lit[n].from)]) : []);
    },
    /** 一个锚说准了的话在第几行。 */
    row: (anchor) => { const at = tools.here(w.file, anchor); return at && lineOf(at.from); },
    /** 卡片贴着哪几个字。 */
    near() {
      flush();
      const { place } = remarks.layout.getState();
      const { open, active, threads } = store.getState();
      const all = [...(open?.places ?? []), ...(active ? remarks.comments.placesOf(threads.find((one) => one.id === active)) : [])];
      const one = all.find((each) => each.id === place);
      return one ? words(one.anchor) : null;
    },
    pins: () => (remarks.measure(), flush(), remarks.layout.getState().pins),
  });
}

/** 「请助手做」接在同一页上（markdown-editor/src/ask.ts）：三问也是真的，手上选着什么由测试给（`w.hand`）。 */
export async function docAsk(t, options) {
  const w = await docPicks(t, { ...options, agent: { status: async () => ({ available: true, name: '助手' }), onStatus: () => () => {} }, asks: (words, on, spot) => w.ask.asksIn(words, on, spot) });
  Object.assign(w, { hand: null, no: null, still: true, opened: 0, counted: 0, held: null });
  const { remarks } = w;
  w.ask = createDocAsk({
    comments: remarks.comments, text: () => w.file, rangeOf: remarks.rangeOf, anchorOf: (range) => tools.anchor(w.file, range),
    code: { ...code, useful: (...asked) => { w.counted += 1; return code.useful(...asked); } },
    hand: () => w.hand, refusal: () => w.no, calm: () => w.still, opening: () => { w.opened += 1; },
    held: (said, framed) => { w.held = said && { ...said, framed }; remarks.hold(said, framed); },
  });
  const full = () => w.ask.store.getState().full;
  return Object.assign(w, {
    full,
    /** 选着这几个字开卡片；不给就是什么也没选。 */
    openOn(quote) { w.hand = quote === undefined ? null : w.range(quote); w.ask.open(); w.flush(); },
    point(quote) { w.ask.point(quote === null ? null : w.range(quote)); w.flush(); },
    /** 点「外面一圈」那一颗。 */
    out() { const { anchor, others } = w.ask.host.outer(full()); w.ask.host.select(anchor, others); w.flush(); },
    /** 改正文，卡片跟着重认。 */
    edit(next, how) { w.write(next, how); w.ask.tick(); w.flush(); },
    type(words) { const { anchor, others } = full(); w.store.getState().writeDraft(anchor, words, others); },
    typed: () => { const at = remarks.comments.wordsIndex(w.now(), full().anchor, full().others); return at < 0 ? '' : w.now().drafts[at].text; },
    /** 说着的那一处现在是哪几个字。 */
    about: () => (full().anchor === '' ? '' : ((range) => range && w.file.slice(range.from, range.to))(remarks.rangeOf(full().anchor))),
    rowNames: () => w.ask.rowsOf(full()).map(({ name }) => name),
    word: (id) => w.ask.host.table.all.find((one) => one.id === id),
  });
}
