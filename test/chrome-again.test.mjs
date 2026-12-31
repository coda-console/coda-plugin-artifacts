// 连着点撤销就一直是撤销（editor-kit/src/chrome/again.ts）：换了条、没换条、撤到头、过了半秒、挪开了、键盘按的。
import assert from 'node:assert/strict';
import test from 'node:test';
import { sameAgain } from '../vendor/open-artifacts/packages/editor-kit/src/chrome/again.ts';

/** 一个外框，眼前有哪几颗随便换；`tap` 点在一颗上（`null` 是条的空处），没拦下的那颗自己办。`log` 是真办了的。 */
function frame() {
  const log = [], blocked = [];
  let shown = [];
  const root = { querySelectorAll: (which) => shown.filter(({ id }) => which === `button[data-id="${id}"]`) };
  const heard = sameAgain(root);
  const put = (...ids) => {
    shown = ids.map((one) => ({ id: one.replace(/[-?]$/, ''), disabled: one.endsWith('-'), getClientRects: () => (one.endsWith('?') ? [] : [{}]), click() { log.push(this.id); } }));
  };
  function tap(id, t, [clientX, clientY] = [50, 800], detail = 1) {
    let stopped = false;
    const node = (value) => ({ getAttribute: () => value });
    heard({ detail, clientX, clientY, timeStamp: t, composedPath: () => [node(null), ...(id === null ? [] : [node(id)]), node(null), root, {}], preventDefault() {}, stopImmediatePropagation() { stopped = true; } });
    if (stopped) blocked.push(id);
    else if (id !== null) log.push(id);
  }
  return { put, tap, log, blocked };
}

test('没换条：每一下都是它自己办，不多办一次', () => {
  const it = frame();
  it.put('undo', 'redo');
  for (const t of [0, 120, 240]) it.tap('undo', t);
  assert.deepEqual([it.log, it.blocked], [['undo', 'undo', 'undo'], []]);
});

test('换了条：落在别的钮、条的空处，都去按现在那颗撤销；重做一样。照最近一下算，连着点多久都算', () => {
  for (const id of ['undo', 'redo']) {
    const it = frame();
    it.put('undo', 'redo');
    it.tap(id, 0);
    it.put('undo?', 'bigger', 'redo', 'undo');
    for (const [n, on] of ['bigger', null, 'bigger', id === 'undo' ? 'redo' : 'undo'].entries()) it.tap(on, 400 * (n + 1));
    assert.deepEqual(it.log, Array(5).fill(id));
    assert.equal(it.blocked.length, 4);
  }
});

test('撤到头：那一颗没有了、灰着、藏着，就当没点，不落到挪过来的那颗上', () => {
  for (const left of [['redo'], ['undo-', 'redo'], ['undo?', 'redo']]) {
    const it = frame();
    it.put('undo', 'redo');
    it.tap('undo', 0);
    it.put(...left);
    it.tap('redo', 120);
    it.tap('redo', 240);
    assert.deepEqual([it.log, it.blocked.length], [['undo'], 2]);
    it.tap('redo', 760);
    assert.deepEqual(it.log, ['undo', 'redo'], '停了半秒再点，就是点它');
  }
});

test('过了半秒、挪开了 24 点，点的是什么就是什么；中间点过别的也不再算', () => {
  for (const [t, at] of [[500, [50, 800]], [120, [74, 800]], [120, [33, 783]]]) {
    const it = frame();
    it.put('undo', 'bigger');
    it.tap('undo', 0);
    it.tap('bigger', t, at);
    it.tap('bigger', t + 100, [50, 800]);
    assert.deepEqual([it.log, it.blocked], [['undo', 'bigger', 'bigger'], []]);
  }
  const it = frame();
  it.put('undo', 'bigger');
  it.tap('undo', 0);
  it.tap('bigger', 499, [66, 816]);
  assert.deepEqual(it.log, ['undo', 'undo'], '差一点点的还算');
});

test('键盘按的、程序点的不管，也不算上一下；别的钮连着点，换了条也不管', () => {
  const it = frame();
  it.put('undo', 'bigger');
  it.tap('undo', 0, [0, 0], 0);
  it.tap('bigger', 50, [0, 0]);
  it.tap('undo', 1000);
  it.tap('bigger', 1050, [50, 800], 0);
  it.tap('smaller', 3000);
  it.tap('bigger', 3050);
  assert.deepEqual([it.log, it.blocked], [['undo', 'bigger', 'undo', 'bigger', 'smaller', 'bigger'], []]);
});
