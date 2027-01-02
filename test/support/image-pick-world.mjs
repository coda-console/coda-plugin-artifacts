// 点一下圈上在单测里：点选下好没有、模块怎么答都交给测试，先后自己摆；手、草稿、换算都是真的。
import { ringOn } from './image-ring.mjs';
import { open } from './picture-desk.mjs';
import { greyPng } from '../../vendor/open-artifacts/packages/image-editor/src/area-png.ts';
import { lay } from '../../vendor/open-artifacts/packages/image-editor/src/area-mask.ts';
import { createPickAsk } from '../../vendor/open-artifacts/packages/image-editor/src/pick-ask.ts';
import { createPicker } from '../../vendor/open-artifacts/packages/image-editor/src/pick.ts';

/** 点一下答了以后，最多等它这么久落定。 */
const LAND_MS = 8000;

/** 点选下好没有：`state` 随时可以改；`wait` 记在 `waits` 里，由测试答。 */
export function gateOf(state = 'ready') {
  const gate = { state, waits: [], lost: 0, way: () => gate.state, wait: (p, signal) => new Promise((done) => gate.waits.push({ p, signal, done })), gone() { gate.lost += 1; gate.state = 'ask'; } };
  return gate;
}
export const failed = (code) => Object.assign(new Error('没成'), { code });

/** 一张图，拿着「圈一块」，点选下好了。`asks` 是一下下问过的，`answer(...)`、`fail(code)` 由测试答。 */
export function pickOn({ canvas = { w: 800, h: 600 }, frame = null, layers = {}, state, ...host } = {}) {
  const it = open(canvas, frame, layers), gate = gateOf(state), asks = [], files = new Map(), late = [], fetched = [];
  let named = 0; // 几张一起编的时候各有各的名字：照存了几份起名，会都叫同一个
  /** 一张蒙版 → 模块回的一份：格子照原图定，`cell` 可以另给。 */
  const found = async (mask, box = [mask.at[0], mask.at[1], mask.at[0] + mask.w, mask.at[1] + mask.h], cell = it.capability.code.area.cellOf(canvas.w, canvas.h)) => {
    const px = `px-${named += 1}`, [l, t, r, b] = box;
    files.set(px, await greyPng(lay(mask, box), box));
    return { area: { type: 'pixels', px, of: [r - l, b - t], box: [l * cell, t * cell, (r - l) * cell, (b - t) * cell] }, picked: { box: [0, 0, 1, 1], percent: 1 } };
  };
  const net = {
    made: (body, { signal } = {}) => new Promise((done, lost) => {
      const ask = { body, signal, fail: (code) => lost(failed(code)), async answer(...masks) {
        const all = await Promise.all(masks.map((one) => (one.area ? one : found(one))));
        done(body.every ? { areas: all } : all[0] ?? { area: null });
      } };
      asks.push(ask);
    }),
    bytes: async (px) => { fetched.push(px); if (!files.has(px)) throw failed('unavailable'); return files.get(px); },
  };
  it.desk.hold({ tool: 'area' });
  const pick = createPicker({ gate, ask: createPickAsk({ paper: it.desk.paper, layers: net }), say: it.desk.say, late: (run, ms) => { const one = { run, ms, off: false }; late.push(one); return () => { one.off = true; }; } });
  const page = ringOn(it, { pick, ...host });
  const [down, up] = [page.down, page.up];
  /** 平面上的一点按一下，不等它回来。 */
  const press = (p, more) => { const at = it.camera.toScreen(p); down(at, 1, more); up(at); };
  /** 答了以后等它落定：蒙版在后台解，机器忙的时候慢，不数圈。 */
  const settle = async () => {
    for (const until = Date.now() + LAND_MS; page.draft.asking(); await page.rest()) {
      const { p, mode } = page.draft.asking();
      if (Date.now() > until) throw new Error(`点在 ${p} 的这一下（${mode}）过了 ${LAND_MS / 1000} 秒还没落定：问过 ${asks.length} 回，取过 ${fetched.length} 张蒙版`);
    }
    await page.rest();
  };
  return { it, desk: it.desk, gate, asks, late, fetched, files, found, net, page, draft: page.draft, press, settle, said: it.said, async tap(p, masks, more) { press(p, more); await asks.at(-1).answer(...masks); await settle(); } };
}
/** 一块实心的方的，格子上。 */
export const block = (l, t, r, b, value = 255) => ({ at: [l, t], w: r - l, h: b - t, data: new Uint8Array((r - l) * (b - t)).fill(value) });
