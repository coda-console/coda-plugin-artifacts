// 网页的「调整」把说的那样东西带到眼前（html-editor/src/arrive.ts）：里头的内容画得晚、换停的地方、人动过。
// 真的 page.ts 和 desk.ts，配一个假的框：框里按说的滚，外框让位和真的一样晚两帧。浏览器里的在 scripts/html-steps-tune.mjs 的 tune-late。
import assert from 'node:assert/strict';
import test from 'node:test';
import { editorSource } from './support/editor.mjs';

const load = editorSource();
const { panelArrival } = await load('html-editor/src/arrive');
const { openPage } = await load('html-editor/src/page');
const { watched } = await load('html-editor/src/desk');

/**
 * 网页那块地方高 720，停在底下的块先只有标题（剩 600），内容画出来占到只剩 480。说的那样东西高 20，在网页里 540 处：
 * 只有标题时露着，画出来就盖住了。
 */
function world({ at = 540, height = 600 } = {}) {
  let queue = [];
  const place = { dataset: {}, style: { transform: '' }, height, getBoundingClientRect: () => ({ left: 0, top: 0, right: 760, bottom: place.height }) };
  const frame = (n = 1) => {
    for (; n > 0; n -= 1) for (const run of queue.splice(0)) run();
  };
  const after = (n, run) => void queue.push(n > 1 ? () => after(n - 1, run) : run);
  const it = { scroll: 0, looks: [], on: { text: '甲', trial: false }, numbered: [] };
  let bound = null;
  const view = {
    state: () => ({ how: 'running', running: true, behind: false }), shown: () => it.on, detach() {},
    hand: {
      set() {},
      say(message) {
        it.looks.push(message.at.n);
        it.bottom = message.bottom;
        const [top, room] = [at - it.scroll, place.height - message.bottom];
        if (top < 0 || top + 20 > room) it.scroll = at - (room - 20) / 2;
        queueMicrotask(() => bound.heard({ kind: 'revealed', id: message.id, ok: true }, view.shown()));
        return true;
      },
    },
  };
  const page = openPage({ tools: {}, file: () => ({ text: '甲' }), onFile: () => () => {}, attach: (_place, on) => ((bound = on), view) }, place, '题');
  const layout = watched({ dock: 'bottom', covered: { top: 0, bottom: 0 } });
  const pointing = watched({ on: false, able: true, picked: null });
  const old = watched({ n: null });
  const heard = new Set();
  let talk = { active: null, activeByItself: false };
  const comments = { store: { subscribe: (listener) => (heard.add(listener), () => heard.delete(listener)) } };
  let id = null;
  const arrival = panelArrival({ layout, page, pointing, old, comments, current: () => id, targetOf: (shown, one) => (it.numbered.push(shown.text), one === '没处' ? null : { n: one }), frame: (run) => void queue.push(run) });
  layout.subscribe(arrival.look);
  return Object.assign(it, {
    frame, arrival, place, layout, pointing, old,
    /** 画面换成了 `next`。 */
    turn(next) {
      it.on = next;
      bound.shown(next);
    },
    says: (message) => bound.heard(message, view.shown()),
    talk(next) {
      const before = talk;
      talk = { ...talk, ...next };
      for (const listener of heard) listener(talk, before);
    },
    open(next = '甲') {
      id = next;
      arrival.look();
    },
    draw(which = '甲') {
      arrival.drawn(which);
      after(2, () => (place.height = 480));
    },
    seen: () => at >= it.scroll && at + 20 <= it.scroll + place.height - layout.get().covered.bottom,
  });
}

test('内容晚画多少帧都带到：画出来以前不看，画出来、让好地方以后只办一回', () => {
  for (let wait = 0; wait <= 40; wait += 1) {
    const it = world();
    it.open();
    it.frame(wait);
    assert.deepEqual([it.scroll, it.looks], [0, []], `晚 ${wait} 帧：只有标题时就看过了`);
    it.draw();
    it.frame(12);
    assert.ok(it.seen(), `晚 ${wait} 帧：还盖着`);
    assert.deepEqual(it.looks, ['甲']);
  }
});

test('画出来先说、开着哪一块后说：也一样', () => {
  const it = world();
  it.draw();
  it.frame(9);
  it.open();
  it.frame(9);
  assert.deepEqual([it.looks, it.seen()], [['甲'], true]);
});

test('画出来以后还露着的不动；说不出在哪的不问', () => {
  const it = world({ at: 300 });
  it.open();
  it.draw();
  it.frame(12);
  assert.deepEqual([it.looks, it.scroll], [['甲'], 0]);
  const lost = world();
  lost.open('没处');
  lost.draw('没处');
  lost.frame(12);
  assert.deepEqual(lost.looks, []);
});

const PERSON = {
  手指按下: (it) => it.says({ kind: 'down' }),
  '划了、往下滚了、点进输入框': (it) => it.says({ kind: 'swiped' }),
  按了一下: (it) => it.says({ kind: 'pressed' }),
  指了一处: (it) => it.says({ kind: 'pointed', at: { n: 3 } }),
  选了另一样: (it) => it.pointing.set({ picked: { id: 7, anchor: 'x', up: 0, more: true } }),
  去看旧版本: (it) => it.old.set({ n: 2 }),
  点开一条批注: (it) => it.talk({ active: 't1' }),
  从面板去了那条批注: (it) => it.arrival.left(),
};
test('等的时候人动过：头一回也不带', () => {
  for (const [name, act] of Object.entries(PERSON)) {
    for (const when of ['画出来之前', '画出来以后、再办之前']) {
      const it = world();
      it.open();
      it.frame(8);
      if (when === '画出来之前') act(it), it.draw();
      else it.draw(), act(it);
      it.frame(12);
      assert.deepEqual([it.looks, it.scroll], [[], 0], `${name}，${when}`);
    }
  }
});

const NOBODY = {
  '按了标记（面板就是这么开的）': (it) => it.says({ kind: 'mark', id: 'tune\n甲', rect: { x: 0, y: 0, width: 1, height: 1 } }),
  眼前露着的变了: (it) => it.says({ kind: 'seen', at: [1, 2] }),
  准备好了: (it) => it.says({ kind: 'ready' }),
  放下了选中的: (it) => it.pointing.set({ picked: null }),
  选中的跟着文件挪了: (it) => it.pointing.set({ picked: { id: 1, anchor: '挪过', up: 0, more: true } }),
  回到现在的: (it) => it.old.set({ n: null }),
  批注自己开了: (it) => it.talk({ active: 't2', activeByItself: true }),
  批注收起: (it) => it.talk({ active: null }),
};
test('不是人动的照样带；打开之前动过的不算', () => {
  for (const [name, act] of Object.entries(NOBODY)) {
    const it = world();
    it.pointing.set({ picked: { id: 1, anchor: 'x', up: 0, more: true } });
    it.old.set({ n: 2 });
    it.talk({ active: 't1' });
    it.says({ kind: 'down' });
    it.open();
    act(it);
    it.draw();
    it.frame(12);
    assert.deepEqual([it.looks, it.seen()], [['甲'], true], name);
  }
});

test('换停的地方：人没动过再带一回，动过就不带；窗口拉宽拉窄不带', () => {
  for (const moved of [false, true]) {
    const it = world();
    it.open();
    it.draw();
    it.frame(12);
    it.place.height = 470;
    it.frame(12);
    it.arrival.look(); // 拨控件时面板一直说「变了」
    it.frame(12);
    assert.equal(it.looks.length, 1);
    if (moved) it.says({ kind: 'swiped' });
    it.scroll = 0;
    it.layout.set({ dock: 'float', covered: { top: 0, bottom: 100 } });
    it.frame(12);
    assert.equal(it.looks.length, moved ? 1 : 2);
    if (!moved) assert.equal(it.bottom, 100, '盖住多少要说给框里');
    assert.equal(it.seen(), !moved);
  }
});

test('换一块、收起再开：从头算；收起了、拆掉了不再带', () => {
  const it = world();
  it.open('甲');
  it.says({ kind: 'down' });
  it.open('乙');
  it.draw('甲');
  it.frame(12);
  assert.deepEqual(it.looks, [], '画着的还是上一块');
  it.arrival.drawn('乙');
  it.frame(12);
  assert.deepEqual(it.looks, ['乙']);
  it.says({ kind: 'down' });
  it.open(null);
  it.arrival.drawn(null);
  it.open('乙');
  it.frame(12);
  it.arrival.drawn('乙');
  it.frame(2);
  it.open(null);
  it.frame(12);
  assert.deepEqual(it.looks, ['乙'], '等着的时候收起了');
  it.open('乙');
  it.frame(12);
  assert.deepEqual(it.looks, ['乙', '乙']);
  it.open('甲');
  it.arrival.drawn('甲');
  it.arrival.stop();
  it.frame(12);
  assert.deepEqual(it.looks, ['乙', '乙']);
});

const NOW = { text: '甲', trial: false };
const PENDING = { '还是旧版本': { text: '旧的', version: 1, trial: false }, '还没有在跑的': null, 试着的没换上: { text: null, trial: true } };
test('画面还不是该看的那一份：等它换上来再带一回；试着看的也算到了，照画面上的那一份找', () => {
  for (const [name, pending] of Object.entries(PENDING)) {
    for (const next of [NOW, { text: '试着的', trial: true }]) {
      const it = world();
      it.on = pending;
      it.open();
      it.draw();
      it.frame(60);
      if (pending) it.turn(pending); // 又换过一次，还不是
      it.frame(60);
      assert.deepEqual([it.looks, it.numbered], [[], []], name);
      it.turn(next);
      it.frame(12);
      it.turn(next);
      it.frame(12);
      assert.deepEqual([it.looks, it.numbered, it.seen()], [['甲'], [next.text], true], name);
    }
  }
});

test('拨着控件时画面一直在换：不耽误带，也不多带', () => {
  const it = world();
  it.open();
  it.draw();
  for (let n = 0; n < 12; n += 1) {
    it.turn({ text: `拨到 ${n}`, trial: true });
    it.frame();
  }
  assert.deepEqual(it.looks, ['甲']);
});

test('等画面的时候人动过、换了一块、收起了、拆掉了：换上来也不带', () => {
  const others = {
    换了一块: (it) => it.open('乙'),
    收起了: (it) => it.open(null),
    拆掉了: (it) => it.arrival.stop(),
  };
  for (const [name, act] of Object.entries({ ...PERSON, ...others })) {
    const it = world();
    it.on = PENDING['还是旧版本'];
    it.open();
    it.draw();
    it.frame(40);
    act(it);
    it.turn(NOW);
    it.frame(40);
    assert.deepEqual([it.looks, it.scroll], [[], 0], name);
  }
});
