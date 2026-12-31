// 点选的小卡一页：真的 pick-gate，小卡换成一张记账的纸（哪一种、摆在哪），桌面、外框只有它用得着的那几样。
import { createPickGate } from '../../vendor/open-artifacts/packages/image-editor/src/pick-gate.ts';
import { watched } from '../../vendor/open-artifacts/packages/image-editor/src/watch.ts';

/** 底边那条没圈时那句话。 */
export const HOW = '点一样东西，或拖出一个框';

export function pickDesk(t, pick, { hand = watched({ tool: 'area' }), touch = false, patience = 60_000, links = { open: async () => ({}) }, cropping } = {}) {
  const said = [];
  let look = null, spot, calls, changes = 0;
  const gate = createPickGate({
    desk: { layers: { pick }, hand, touch, camera: { toScreen: ([x, y]) => [x * 2, y * 2] } },
    chrome: { hint: (text) => void (text && said.push(text)), layout: { get: () => ({ covered: { top: 0, right: 0, bottom: 0, left: 0 } }) } },
    content: {}, links, cropping, patience, changed: () => (changes += 1),
    card: (host) => {
      calls = host;
      return { show: (next) => (look = next), place: (p) => (spot = p), stop: () => (look = null) };
    },
  });
  t.after(() => gate.stop());
  const self = {
    gate, hand, said,
    get changes() { return changes; },
    look: () => look,
    /** 人看到的：小卡是哪一张、底边写什么、点一下是什么。 */
    get sees() { return { card: look && (look.kind === 'side' ? '角上' : `${look.kind}${spot === null ? '·底边' : ''}`), bar: gate.offer() ? '下载点选' : HOW, tap: gate.way() }; },
    get spot() { return spot; },
    /** 小卡上的几颗。 */
    press: { start: () => calls.start(), close: () => calls.close(), byHand: () => calls.byHand(), choose: (files) => calls.choose(files), outside: () => calls.outside(), visit: (url) => calls.visit(url) },
    /** 点一下，等小卡的回话：`end` 是 true、false，还等着是 null。`drop()` 是拖了、点了别处。 */
    tap(p = [10, 20]) {
      const stop = new AbortController();
      const one = { end: null, drop: () => stop.abort() };
      one.done = gate.wait(p, stop.signal).then((ready) => (one.end = ready));
      return one;
    },
    async let() {
      for (let i = 0; i < 8; i += 1) await new Promise(setImmediate);
    },
  };
  return self;
}

const FILES = [{ name: 'a.onnx', size: 40e6, done: false, url: 'https://example.com/a.onnx' }, { name: 'b.onnx', size: 20e6, done: false, url: 'https://example.com/b.onnx' }];
/** 手摇的下载：`say(状态)` 就是来了一条事件，叫开始、叫停、交文件都记下，回答由测试给。 */
export function fakePick() {
  let now = null;
  const listeners = new Set(), asked = [];
  const answers = { start: async () => {}, stop: async () => {}, file: async (blob) => ({ accepted: blob.name }) };
  const call = (what) => (...args) => {
    asked.push(what);
    return answers[what](...args);
  };
  return {
    asked, answers,
    say(state, more = {}) {
      now = { name: 'pick', title: '点选', state, got: 0, size: 60e6, files: FILES, ...(state === 'failed' ? { why: { code: 'net', message: '连不上，或者半路断了' } } : {}), ...more };
      for (const listener of [...listeners]) listener();
    },
    pick: { now: () => now, start: call('start'), stop: call('stop'), file: call('file'), onChange: (listener) => (listeners.add(listener), () => listeners.delete(listener)) },
  };
}
