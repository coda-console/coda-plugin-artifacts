// 圈一块在单测里：手上的圈、手势都是真的，后台线程没有（在页面里算），页面元素是小替身。
import { stat } from 'node:fs/promises';
import { createBackstage } from '../../vendor/open-artifacts/packages/image-editor/src/area-back.ts';
import { createDraft } from '../../vendor/open-artifacts/packages/image-editor/src/area-draft.ts';
import { connectAreaHands } from '../../vendor/open-artifacts/packages/image-editor/src/area-hands.ts';
import { holds } from '../../vendor/open-artifacts/packages/image-editor/src/area-mask.ts';
import { createPicker } from '../../vendor/open-artifacts/packages/image-editor/src/pick.ts';

/** 人说过先不下点选：点一下只放圆，不去认。 */
export const later = createPicker({ gate: { way: () => 'off' }, ask() { throw new Error('先不下的时候去认了'); }, say() {} });

/** 没拿着「圈一块」时的手：什么都不接。 */
export const noRing = { down() {}, owns: () => false, move() {}, up() {}, cancel: () => false, hover() {}, key: () => false, tick() {}, tugging: () => null, close: () => null, stop() {} };

class Node {
  listeners = {};
  dataset = {};
  addEventListener(type, run) { this.listeners[type] = run; }
  removeEventListener() {}
}

/** 点一下平时给哪一圈。image-pick-declined 两份把它换成「人说过先不下」的真门。 */
export const usual = { pick: (it) => ({ pick: later, card: () => false }) };

/** `it` 是 picture-desk 的一张图。屏幕 1000×700，顶上 50、底下 60 是条。 */
export function ringOn(it, { backstage = createBackstage(null), passed = () => false, outer = async () => true, escape = () => false, ...more } = {}) {
  const { pick, card } = { ...usual.pick(it), ...more };
  const { desk } = it, [stage, win] = [new Node(), new Node()], tapped = [], grabs = [];
  const content = Object.assign(new Node(), { clientWidth: 1000, clientHeight: 700, ownerDocument: { defaultView: win, body: new Node() } });
  const chrome = { motion: { tapped: () => tapped.push(1), grab: (on) => grabs.push(on) }, layout: { get: () => ({ covered: { top: 50, bottom: 60 } }) } };
  let asked = false; // 要没要下一帧
  const draft = createDraft({ desk, backstage, pick, passed, outer, changed() {} });
  desk.onRing({ back: draft.back, steps: () => ({ ...draft.steps(), only: draft.opened() !== null, again: draft.untouched() }), waits: () => false, leave() {} });
  const hands = connectAreaHands({ draft, desk, chrome, content, stage, began() {}, later() { asked = true; }, card, escape });
  let clock = 0;
  /** 排着的都办完。 */
  async function rest() {
    for (let i = 0; i < 50_000; i += 1) {
      await stat(import.meta.filename); // 每一圈真读一次盘：机器忙的时候跟着慢，不会先数完
      await new Promise((resolve) => setImmediate(resolve));
      if (!draft.busy()) return;
    }
    throw new Error('排着的一直没办完');
  }
  const event = (id, more) => ({ pointerId: id, shiftKey: false, altKey: false, ...more });
  const page = {
    draft, hands, stage, win, content, tapped, grabs, rest,
    down: (at, id = 1, more = {}) => hands.down(event(id, more), at),
    move: (at, id = 1) => { hands.move(event(id), at); hands.tick(clock += 16); },
    /** 手停着不动，照产品的样子往下走：要了下一帧才有下一帧。答走了几帧。 */
    frames(most) { let n = 0; for (; n < most && asked; n += 1) { asked = false; hands.tick(clock += 16); } return n; },
    up: (at, id = 1, done = true) => hands.up(event(id), at, done),
    async tap(at, more) { page.down(at, 1, more); page.up(at); await rest(); },
    /** 一路经过的点，屏幕上的；`each` 每动一下叫一次。 */
    async drag(points, each = () => {}, more = {}) {
      page.down(points[0], 1, more);
      for (const point of points.slice(1)) { page.move(point); each(); }
      page.up(points.at(-1));
      await rest();
    },
    /** 那一格在不在圈里。没有圈都不在。 */
    has: (x, y) => { const now = draft.ring(); return now !== null && holds(now.mask, [x + 0.5, y + 0.5]) !== now.invert; },
    stop() { hands.stop(); draft.stop(); backstage.stop(); },
  };
  return page;
}
