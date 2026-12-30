// 手指的设备上系统选着的字（vendor 的 editor-kit/src/chrome/words.ts）：只看页面此刻的选区，按下去就定住，没有选区就没有定时器。
import assert from 'node:assert/strict';
import test from 'node:test';
import { watchWords } from '../vendor/open-artifacts/packages/editor-kit/src/chrome/words.ts';

/** 假页面：一串字，选区是它里面的一截；外框的按钮、层各是一个节点。 */
function world(t) {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const hears = new Map();
  const node = 'text';
  const w = { at: null, layer: false, unsure: false, told: 0, puts: 0, seen: null };
  const rangeOf = ([from, to]) => ({ from, to, collapsed: from === to, cloneRange: () => rangeOf([from, to]) });
  const selection = {
    get rangeCount() { return w.at ? 1 : 0; },
    get isCollapsed() { return !w.at; },
    get anchorNode() { return node; }, get focusNode() { return node; },
    get anchorOffset() { return w.at?.[0]; }, get focusOffset() { return w.at?.[1]; },
    getRangeAt: () => rangeOf(w.at),
    removeAllRanges() { w.at = null; },
    addRange(range) { w.at = [range.from, range.to]; w.puts += 1; },
    toString: () => (w.at ? `字${w.at.join('-')}` : ''),
  };
  const doc = {
    addEventListener: (type, run) => hears.set(type, [...(hears.get(type) ?? []), run]),
    removeEventListener: (type, run) => hears.set(type, hears.get(type).filter((one) => one !== run)),
    getSelection: () => selection,
    querySelector: () => (w.layer ? {} : null),
  };
  const button = { closest: () => button };
  const text = { closest: () => null };
  const fire = (type, target) => { for (const run of [...(hears.get(type) ?? [])]) run({ type, target }); };
  const words = watchWords({ doc, read: () => (w.unsure ? undefined : w.at && [...w.at]), changed: () => { w.told += 1; w.seen = words.now(); } });
  return Object.assign(w, {
    words, fire, button, text,
    /** 选区变了；`quiet`：浏览器没说。 */
    select(at, { quiet = false } = {}) { w.at = at; if (!quiet) fire('selectionchange', doc); },
    wait: (ms) => t.mock.timers.tick(ms),
    listening: () => [...hears.values()].flat().length,
  });
}

test('选着的时候跟着变，漏了一声也自己看得到；没了就停，不再有定时器', (t) => {
  const w = world(t);
  w.select([1, 5]);
  assert.deepEqual(w.seen, [1, 5]);
  const told = w.told;
  w.wait(5000);
  assert.equal(w.told, told, '没变就不说');
  w.select([1, 90], { quiet: true });
  w.wait(300);
  assert.deepEqual(w.seen, [1, 90], '那一声没来，自己看到');
  w.select(null, { quiet: true });
  w.wait(300);
  assert.equal(w.seen, null);
  const after = w.told;
  w.select([2, 3], { quiet: true });
  w.wait(60_000);
  assert.equal(w.told, after, '没有选区就没有定时器：不说一声就看不到');
  w.select([2, 3]);
  w.words.stop();
  w.select([2, 9], { quiet: true });
  w.wait(5000);
  assert.deepEqual([w.seen, w.listening()], [[2, 3], 0], '停了以后不看也不听');
});

test('按下以后系统先放掉选区：定住的还是那一段，点的时候选区放回去；点完再看', (t) => {
  const w = world(t);
  w.select([1, 5]);
  w.select([1, 7], { quiet: true });
  w.fire('pointerdown', w.button);
  assert.deepEqual(w.words.now(), [1, 7], '按下那一刻再看一眼');
  assert.equal(w.words.pressing(), true);
  w.select(null);
  w.wait(3000);
  assert.deepEqual(w.words.now(), [1, 7], '按着多久都定着');
  w.fire('pointerup', w.button);
  w.fire('click', w.button);
  assert.deepEqual([w.words.now(), w.at, w.words.text()], [[1, 7], [1, 7], '字1-7']);
  w.wait(0);
  assert.equal(w.words.pressing(), false);
  assert.deepEqual(w.seen, [1, 7]);
});

test('按下时读到空的，照上一眼的；取消、没点成、按到别处都放得开', (t) => {
  const w = world(t);
  const gone = () => { w.select([1, 5]); w.at = null; w.fire('pointerdown', w.button); assert.deepEqual(w.words.now(), [1, 5]); };
  gone();
  w.fire('pointercancel', w.button);
  w.wait(0);
  assert.equal(w.seen, null, '取消了');
  gone();
  w.fire('pointerup', w.button);
  w.wait(400);
  assert.equal(w.seen, null, '抬起了，点按没来');
  gone();
  w.fire('pointerdown', w.text); // 松手那一声丢了
  assert.equal(w.seen, null, '下一次按下重新算');
  w.wait(60_000);
  assert.equal(w.puts, 0);
});

test('放下了就不再记着，按着的这一下也不留', (t) => {
  const w = world(t);
  w.select([1, 5]);
  w.fire('pointerdown', w.button);
  w.words.drop();
  w.at = null;
  w.fire('click', w.button);
  assert.deepEqual([w.words.now(), w.puts], [null, 0]);
});

test('点开的一层还开着：输入框拿走了焦点，选着的照样算；收了再看', (t) => {
  const w = world(t);
  w.select([1, 5]);
  w.layer = true;
  w.select(null);
  w.wait(2000);
  assert.deepEqual(w.seen, [1, 5]);
  w.layer = false;
  w.wait(300);
  assert.equal(w.seen, null);
});

test('画面还没跟上正文：照记着的，跟着正文挪', (t) => {
  const w = world(t);
  w.select([1, 5]);
  w.unsure = true;
  w.words.follow(([from, to]) => [from + 10, to + 10]);
  w.select([1, 5]);
  assert.deepEqual(w.seen, [11, 15]);
  w.unsure = false;
  w.select(null);
  assert.equal(w.seen, null);
});
