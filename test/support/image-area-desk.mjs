// 圈一块从手上一直接到文件：image-desk 的那一页（真缓冲层、真舞台），加上手上的圈、存、改圈、线，接法和 main.ts 一样。
import { createAreaKeep } from '../../vendor/open-artifacts/packages/image-editor/src/area-keep.ts';
import { createAreaMend } from '../../vendor/open-artifacts/packages/image-editor/src/area-mend.ts';
import { createAreaStore } from '../../vendor/open-artifacts/packages/image-editor/src/area-store.ts';
import { createBackstage } from '../../vendor/open-artifacts/packages/image-editor/src/area-back.ts';
import { createRims } from '../../vendor/open-artifacts/packages/image-editor/src/rims.ts';
import { frame, imageWorld, openPage, until } from './image-desk.mjs';
import { picture } from './image-fake.mjs';
import { ringOn } from './image-ring.mjs';

/** 能扣住的一道门：`hold()` 以后来的都等着，`open(error)` 放行（或者都不成）。 */
export function gate() {
  let shut = null, free = () => {}, wrong = null, count = 0;
  return {
    get count() { return count; },
    hold() { shut = new Promise((done) => { free = done; }); },
    open(error = null) { wrong = error; shut = null; free(); },
    async pass() {
      count += 1;
      if (shut) await shut;
      const error = wrong;
      wrong = null;
      if (error) throw error;
    },
  };
}

/** `offline`：一开始取不到蒙版。`waits`：蒙版隔多久再取、人等多久。`made`：换几份写坏的：`keep` `mend` `store` `rims`。`pick`：点一下怎么认，不给是只放圆。`feather`：只调这一块的羽化。 */
export function areaPage(layers, { zoom = 1, made = {}, budget = 32e6, touch = false, offline = false, waits, pick } = {}) {
  const sending = gate(), packing = gate(), log = [];
  let unsent, flying = 0;
  let refused = null, off = offline, missed = 0, cropping = false, locked = null;
  /** 扣着回执：那一步照常交出去、收不收照常，只是页面晚点听到。 */
  let held = null, hear = () => {};
  const act = (action) => {
    if (action.do === refused) return Promise.resolve(null);
    const answer = layers.act(action), wait = held;
    return wait ? wait.then(() => answer) : answer;
  };
  const base = { ...layers, code: layers.code, act, readOnly: () => locked ?? layers.readOnly(), bytes(...args) { if (!off) return layers.bytes(...args); missed += 1; return Promise.reject(Object.assign(new Error('当前离线'), { code: 'unavailable' })); }, inHand(tell) { unsent = tell; return layers.inHand(tell); }, async upload(...args) {
    flying += 1;
    try { await sending.pass(); return await layers.upload(...args); } finally { flying -= 1; }
  } };
  const page = openPage(base, { zoom, waits });
  const { desk, masks, sight } = page, plain = createBackstage(null);
  const backstage = { ...plain, async pack(...args) { await packing.pass(); return plain.pack(...args); } };
  const rims = (made.rims ?? createRims)({ sight, camera: desk.camera, masks, backstage, changed() {} });
  let keep, mend;
  const ring = ringOn(page, {
    ...(pick ? { pick } : {}), backstage, outer: (way) => desk.arrive({ do: way }).then((receipt) => receipt !== null),
    escape() { if (!mend.now()) return false; mend.cancel(); return true; },
  });
  const { draft } = ring, store = (made.store ?? createAreaStore)({ desk, backstage, masks, rims });
  mend = (made.mend ?? createAreaMend)({ desk, draft, store, masks, taking() {}, declined: (...what) => keep.declined(...what), changed() {} });
  keep = (made.keep ?? createAreaKeep)({
    desk, draft, store, budget, say: ({ area }) => log.push(area), mending: () => mend.now() !== null, cropping: () => cropping, taken() {}, changed() {},
    spot(area) {
      desk.hold({});
      const id = desk.newId('spot');
      const done = desk.act({ do: 'add', layer: id, data: { kind: 'adjust', name: desk.named('圈的一块'), adjust: { type: 'tone', light: 40, contrast: 0, warm: 0, saturation: 0 }, area: { ...area, feather: 10 } } });
      desk.hold({ picked: { id, p: null } });
      return { id, done };
    },
  });
  desk.onRing({
    back: (way) => keep.back(way) || draft.back(way),
    steps() { const { undo, redo } = draft.steps(); return { undo: undo || keep.putting(), redo, only: mend.now() !== null, again: draft.untouched() }; },
    waits: keep.waits, leave: mend.leave,
  });
  const inbox = page.stop;
  const self = {
    ...page, ...ring, draft, rims, store, mend, keep, sending, packing, /** 说一句交出去的。 */ log, /** 从这会儿起这份改不了了。 */ lock() { locked = { message: '这份现在改不了', saveAs: false }; }, /** 往后这一种动作模块都不收。 */ refuse(what) { refused = what; }, /** 往后交出去的，回执先扣着；`answered` 放出来。 */ unanswered() { held = new Promise((done) => { hear = done; }); }, answered() { held = null; hear(); }, /** 断网、连上。 */ offline(on) { off = on; }, /** 断着网取过几回。 */ missed: () => missed, /** 开着、关掉裁剪那一屏。 */ crop(on) { desk.hold({}); cropping = on; }, /** 交出去的蒙版都有回音了，作废的也算。 */ landed: () => until(() => flying === 0, '蒙版一直没回音'), /** 这时关页，会留下什么、说少了哪样。 */ unsent: () => unsent(),
    last: () => page.said.at(-1) ?? '',
    layerOf: (id) => layers.docs().get(`layers/${id}`),
    spots: () => [...layers.docs().keys()].filter((path) => path.startsWith('layers/spot-')).map((path) => path.slice(7)),
    /** 拖出一个框，屏幕上的两个角。 */
    async boxed([l, t], [r, b]) {
      desk.hold({ tool: 'area' });
      await ring.drag([[l, t], [(l + r) / 2, (t + b) / 2], [r, b]]);
    },
    /** 一个框再加一个框：拐角的一块，只能存成蒙版。 */
    async odd([l, t] = [200, 150], [r, b] = [420, 330]) {
      await self.boxed([l, t], [r, b]);
      await ring.drag([[l + 40, t + 60], [r, b], [r + 60, b + 50]], () => {}, { shiftKey: true });
    },
    /** 排着的办完、蒙版交完、写成也收到。`again`：取一份快照当事件流到了。 */
    async calm(again) {
      await ring.rest();
      await until(() => !keep.putting() && !mend.putting() && !draft.busy(), '圈一直没交完');
      await until(() => layers.caughtUp(), '那几步一直没写成', again);
      await frame();
    },
    stop() { ring.hands.stop(); mend.stop(); keep.stop(); draft.stop(); rims.stop(); backstage.stop(); inbox(); },
  };
  return self;
}
/** 开一张图，`file` 不给是 900×600 的 PNG。 */
export async function areaWorld(t, file = picture(900, 600, { seed: 3 }), more = {}) {
  const it = await imageWorld(t, { 'a.png': file }), one = await it.open('a.png');
  const page = areaPage(one.layers, more);
  t.after(page.stop);
  await page.settled();
return { it, ...one, page: Object.assign(page, { calm: page.calm.bind(null, one.again) }), whole: async () => Buffer.from((await it.fake.flat(one.layers.docs(), one.matter)).data) };
}
