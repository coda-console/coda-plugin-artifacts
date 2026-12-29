// 助手指着的几处画不画得出来（editor-kit/src/focus/pointed.ts）：一处都认不出时画面上什么都没有，Esc、点别处轮不到它。样子由浏览器测试台看。
import assert from 'node:assert/strict';
import test from 'node:test';
import { createPointed } from '../vendor/open-artifacts/packages/editor-kit/src/focus/pointed.ts';

class Element {
  children = [];
  dataset = {};
  style = { getPropertyValue: () => '' };
  parentElement = null;
  hidden = false;
  textContent = '';
  setAttribute() {}
  addEventListener() {}
  append(...nodes) {
    for (const node of nodes) {
      node.remove();
      node.parentElement = this;
      this.children.push(node);
    }
  }
  replaceChildren(...nodes) {
    for (const node of [...this.children]) node.remove();
    this.append(...nodes);
  }
  remove() {
    if (this.parentElement) this.parentElement.children = this.parentElement.children.filter((one) => one !== this);
    this.parentElement = null;
  }
  contains() { return true; }
  closest() { return null; }
  getBoundingClientRect() { return { left: 0, top: 0, width: 800, height: 600 }; }
}

/** 一块 800×600 的内容，助手指着 `spots` 几处；`at[n]` 是第 n 处的位置，没有就是认不出。 */
function page(t, at, { paint, brought, ready, hidden = () => false } = {}) {
  const listeners = {};
  const frames = [];
  const was = {};
  const Watcher = class { observe() {} disconnect() {} };
  const fakes = {
    Element, MutationObserver: Watcher, ResizeObserver: Watcher,
    window: { innerHeight: 600 },
    document: { head: new Element(), createElement: () => new Element(), querySelector: (selector) => (away && selector === '.ca-chrome.cc-away' ? new Element() : null), querySelectorAll: () => [], addEventListener: (type, run) => (listeners[type] = run), removeEventListener() {} },
    getComputedStyle: () => ({ getPropertyValue: () => '', paddingTop: '0', paddingBottom: '0' }),
    requestAnimationFrame: (run) => frames.push(run),
    cancelAnimationFrame: () => frames.splice(0),
  };
  for (const [name, fake] of Object.entries(fakes)) [was[name], globalThis[name]] = [globalThis[name], fake];
  /** 手机上四角藏没藏着。 */
  let away = false;
  const send = (type, x, y, timeStamp) => listeners[type]({ target: surface, isPrimary: true, pointerId: 1, clientX: x, clientY: y, type, timeStamp });
  const surface = new Element();
  let point = { id: 'p1', say: '是这个吗', from: null, spots: at.map((_, n) => ({ anchor: `#${n}`, label: '', location: {} })) };
  let told = () => {};
  const cleared = [];
  const drew = [];
  const went = [];
  const focus = { point: () => point, onChange: (run) => ((told = run), () => {}), clear: (id) => (cleared.push(id), (point = null), told()), drew: (id) => drew.push(id), ...(brought ? { brought } : {}) };
  const pointed = createPointed(focus, { frame: () => surface, layer: () => ({ near: surface, edge: surface }), box: (_, n) => at[n], go: (_, n) => went.push(n), hidden, ...(ready ? { ready } : {}), ...(paint ? { paint } : {}) });
  t.after(() => {
    pointed.stop();
    for (const [name, one] of Object.entries(was)) globalThis[name] = one;
  });
  return {
    pointed, cleared, drew, surface, went,
    move: () => {
      pointed.moved();
      for (const run of frames.splice(0)) run();
    },
    down: (x = 400, y = 400) => send('pointerdown', x, y, 0),
    up: (x = 400, y = 400) => send('pointerup', x, y, 50),
    tap: (x, y) => {
      send('pointerdown', x, y, 0);
      send('pointerup', x, y, 50);
    },
    /** 助手换了一处指。 */
    replace: (id) => {
      point = { ...point, id };
      told();
    },
    away: (on) => (away = on),
  };
}
const BOX = { x: 100, y: 100, w: 50, h: 50 };

for (const paint of [undefined, () => {}]) {
  test(`指着的一处也认不出：Esc 和点别处都不归它；认出来了才归${paint ? '（自己标字的也一样）' : ''}`, (t) => {
    const at = [null, null];
    const one = page(t, at, { paint });
    assert.equal(one.pointed.dismiss(), false, '画面上什么都没有，Esc 该留给别的');
    one.tap(400, 400);
    assert.deepEqual(one.cleared, []);
    at[1] = BOX;
    one.move();
    one.tap(120, 120);
    assert.deepEqual(one.cleared, [], '点在指着的那一处上不收');
    assert.equal(one.pointed.dismiss(), true);
    assert.deepEqual(one.cleared, ['p1']);
    assert.equal(one.pointed.dismiss(), false);
  });
}

test('露着一处就算亮着，在屏外的（边上那一条）也算；点别处收掉', (t) => {
  const one = page(t, [null, { ...BOX, y: 5000 }]);
  one.tap(400, 400);
  assert.deepEqual(one.cleared, ['p1']);
});

for (const hidden of [false, true]) {
  test(`按下到抬手之间换了一处指：新的那处继续亮着，什么都不收（四角${hidden ? '藏着' : '露着'}）`, (t) => {
    t.mock.timers.enable({ apis: ['setTimeout'] });
    const one = page(t, [BOX]);
    one.away(hidden);
    one.down();
    one.replace('p2');
    one.up();
    t.mock.timers.tick(1000);
    assert.deepEqual(one.cleared, []);
    // 没有换的时候，点空处照样收掉按下时亮着的那一处。
    one.tap(400, 400);
    t.mock.timers.tick(1000);
    assert.deepEqual(one.cleared, ['p2']);
  });
}

test('四角藏着时点别处，过一会儿才收：这中间换了一处指的，不收新的', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const one = page(t, [BOX]);
  one.away(true);
  one.tap(400, 400);
  assert.deepEqual(one.cleared, [], '外框还没认出点的是不是空处');
  one.replace('p2');
  t.mock.timers.tick(1000);
  assert.deepEqual(one.cleared, []);
});

test('按下时什么都没亮着（一处也认不出），抬手前认出来了：这一下不收', (t) => {
  const at = [null];
  const one = page(t, at);
  one.down();
  at[0] = BOX;
  one.move();
  one.up();
  assert.deepEqual(one.cleared, []);
});

test('在内容自己的滚动框里滚出去的：框压在画面里也不当露着，写在边上，点在那个框上不算点着它', (t) => {
  const at = [{ ...BOX, out: 'up' }];
  const one = page(t, at, { paint: () => {} });
  const all = (node) => [node, ...node.children.flatMap(all)];
  const find = (name) => all(one.surface).filter((node) => node.className?.split(' ').includes(name));
  const say = () => find('ca-point-say').find((node) => !node.className.includes('edge'));
  assert.deepEqual(find('ca-point-edge').map((node) => node.textContent), ['↑ 是这个吗']);
  assert.equal(say().hidden, true, '那句话不贴在压着的别的东西上');
  at[0] = { ...BOX };
  one.move();
  assert.deepEqual([find('ca-point-edge').length, say().hidden], [0, false], '滚回来就圈上');
  at[0] = { ...BOX, out: 'down' };
  one.move();
  one.tap(120, 120);
  assert.deepEqual(one.cleared, ['p1']);
});

test('人看见点、为它换过来的：头一次认出来时看不见就带过去，只带一次；露着的、别的时候指的都不挪', (t) => {
  const due = (id) => {
    let one = id;
    return (now) => now === one && ((one = null), true);
  };
  const far = { ...BOX, y: 5000 };
  const at = [null, far];
  const one = page(t, at, { brought: due('p1') });
  assert.deepEqual(one.went, [1]);
  one.move();
  one.replace('p2');
  one.move();
  assert.deepEqual(one.went, [1]);
});

for (const [name, first, then, want] of [
  ['正文晚到的等认出来再带', [null], { ...BOX, y: 5000 }, [0]],
  ['本来就露着的不挪', [BOX], BOX, []],
]) test(`为它换过来的：${name}`, (t) => {
  const one = page(t, first, { brought: ((left) => () => left-- > 0)(1) });
  first[0] = then;
  one.move();
  one.move();
  assert.deepEqual(one.went, want);
});

test('不是为它换过来的：在屏外也不挪画面', (t) => {
  const one = page(t, [{ ...BOX, y: 5000 }], { brought: () => false });
  one.move();
  assert.deepEqual(one.went, []);
});

/** 一直画着满多久才说画上了。 */
const STOOD_MS = 250;
test('画上了说一次是哪一处，收了说没有；换一处再说；一处都认不出、露在边上的也算画上了', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const one = page(t, [null]);
  t.mock.timers.tick(STOOD_MS);
  assert.deepEqual(one.drew, ['p1'], '认不出的画不了更多了');
  one.move();
  t.mock.timers.tick(STOOD_MS);
  assert.deepEqual(one.drew, ['p1']);
  one.replace('p2');
  t.mock.timers.tick(STOOD_MS);
  assert.deepEqual(one.drew, ['p1', null, 'p2']);
  one.pointed.stop();
  assert.deepEqual(one.drew, ['p1', null, 'p2', null]);
});

test('位置还没问回来不说画上了，问回来了才说；别画的时候说没有', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  let [ready, hidden, asks] = [false, false, 0];
  const one = page(t, [BOX], { ready: () => ((asks += 1), ready), hidden: () => hidden });
  one.move();
  t.mock.timers.tick(STOOD_MS * 2);
  assert.deepEqual(one.drew, []);
  hidden = true;
  one.move();
  assert.deepEqual(one.drew, [], '没说过，不用收');
  [hidden, ready] = [false, true];
  one.move();
  t.mock.timers.tick(STOOD_MS);
  assert.deepEqual(one.drew, ['p1']);
  const before = asks;
  one.move();
  assert.equal(asks, before, '说过了不再问');
  hidden = true;
  one.move();
  assert.deepEqual(one.drew, ['p1', null], '收了当场说');
});

test('画了没停满就收了、别画了的不说画上了；再画出来从头算', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  let hidden = false;
  const one = page(t, [BOX], { hidden: () => hidden });
  t.mock.timers.tick(STOOD_MS - 1);
  hidden = true;
  one.move();
  t.mock.timers.tick(STOOD_MS * 2);
  assert.deepEqual(one.drew, []);
  hidden = false;
  one.move();
  t.mock.timers.tick(STOOD_MS - 1);
  assert.deepEqual(one.drew, []);
  t.mock.timers.tick(1);
  assert.deepEqual(one.drew, ['p1']);
});

test('画了没停满人就换走了（编辑器卸下）：不说画上了', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const one = page(t, [BOX]);
  t.mock.timers.tick(STOOD_MS - 1);
  one.pointed.stop();
  t.mock.timers.tick(STOOD_MS * 2);
  assert.deepEqual(one.drew, []);
});

test('画面一直在动，画着满了时候照样说画上了，只说一次；中途位置又没了的从头算', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  let ready = true;
  const one = page(t, [BOX], { ready: () => ready });
  const roll = (ms) => {
    for (let n = 0; n < ms; n += 10) {
      one.move();
      t.mock.timers.tick(10);
    }
  };
  roll(STOOD_MS - 20);
  ready = false;
  roll(20);
  ready = true;
  roll(STOOD_MS - 20);
  assert.deepEqual(one.drew, []);
  roll(40);
  assert.deepEqual(one.drew, ['p1']);
  roll(STOOD_MS * 3);
  assert.deepEqual(one.drew, ['p1']);
});

/** 三处：看得见的、滚出画面的、认不出的。 */
const spread = () => [BOX, { ...BOX, y: 5000 }, null];

for (const leave of ['关掉', '换走']) {
  test(`一次指几处，没停满就${leave}：一处都不算看过`, (t) => {
    t.mock.timers.enable({ apis: ['setTimeout'] });
    let hidden = false;
    const one = page(t, spread(), { hidden: () => hidden });
    t.mock.timers.tick(STOOD_MS - 1);
    if (leave === '关掉') one.pointed.dismiss();
    else {
      hidden = true;
      one.move();
    }
    t.mock.timers.tick(STOOD_MS * 2);
    assert.deepEqual(one.drew, []);
  });
}

test('一次指几处，中途滚走、滚来：还是同一次指，接着数，满了只说一次；看不见、认不出的几处不耽误', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const at = spread();
  const one = page(t, at);
  t.mock.timers.tick(STOOD_MS / 2);
  [at[0], at[1]] = [{ ...BOX, y: -5000 }, BOX];
  one.move();
  t.mock.timers.tick(STOOD_MS / 2 - 1);
  assert.deepEqual(one.drew, []);
  t.mock.timers.tick(1);
  assert.deepEqual(one.drew, ['p1']);
  one.move();
  t.mock.timers.tick(STOOD_MS * 2);
  assert.deepEqual(one.drew, ['p1']);
});

test('还没停满就换了一处指：新的那处重新算，原来那处不说', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const one = page(t, [BOX]);
  t.mock.timers.tick(STOOD_MS - 1);
  one.replace('p2');
  t.mock.timers.tick(STOOD_MS - 1);
  assert.deepEqual(one.drew, []);
  t.mock.timers.tick(1);
  assert.deepEqual(one.drew, ['p2']);
});
