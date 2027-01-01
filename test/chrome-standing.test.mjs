// 一块「什么时候开着」（editor-kit/src/chrome/standing.ts）：宽的时候打开文件自己停着、人关掉就不再自己回来、别的块占一下再还回来。
import assert from 'node:assert/strict';
import test from 'node:test';
import { standing } from '../vendor/open-artifacts/packages/editor-kit/src/chrome/standing.ts';

/** 一个只记着开着哪一块的外框。 */
function frame({ wide = true } = {}) {
  let state = { block: null, reviewing: false };
  const heard = new Set();
  const put = (next) => {
    state = { ...state, ...next };
    for (const run of [...heard]) run(state);
  };
  return {
    put,
    open: (block) => put({ block }),
    close: () => (state.block === null ? false : (put({ block: null }), true)),
    layout: { get: () => ({ wide }) },
    state: { get: () => state, subscribe: (run) => (heard.add(run), () => heard.delete(run)) },
    listening: () => heard.size,
    block: () => state.block,
  };
}
const settle = () => new Promise((done) => queueMicrotask(done));
const make = (chrome, { was = null, touch = false, wants = () => true, ready = () => true } = {}) => standing(chrome, { block: 'layers', touch, was, wants, ready });

test('宽的时候画好了自己停着；不想开的、还没画好的、手机上的不开', async () => {
  for (const [options, wide, open] of [[{}, true, 'layers'], [{ wants: () => false }, true, null], [{ ready: () => false }, true, null], [{ touch: true }, true, null], [{}, false, null]]) {
    const chrome = frame({ wide });
    make(chrome, options).draw();
    assert.equal(chrome.block(), open, JSON.stringify([options, wide]));
  }
});

test('人关掉以后，调整收起时不再自己回来', async () => {
  const chrome = frame();
  const it = make(chrome);
  it.draw();
  it.toggle();
  assert.equal(chrome.block(), null);
  chrome.open('tune');
  chrome.close();
  await settle();
  assert.equal(chrome.block(), null);
  assert.equal(it.turned(), false, '记下人关掉了');
});

test('没关过的：别的块占一下，收了自己回来；看旧版本换掉的不算人关的', async () => {
  const chrome = frame();
  const it = make(chrome);
  it.draw();
  chrome.open('tune');
  chrome.close();
  await settle();
  assert.equal(chrome.block(), 'layers');
  assert.equal(it.turned(), null);
  chrome.put({ block: null, reviewing: true });
  await settle();
  assert.equal(it.turned(), null);
});

test('上次停在这里时人关掉的、打开的，照上次；画过一次以后不再自己开', async () => {
  for (const [was, wants, open] of [[false, true, null], [true, false, 'layers']]) {
    const chrome = frame();
    const it = make(chrome, { was, wants: () => wants });
    it.draw();
    assert.equal(chrome.block(), open);
    assert.equal(it.turned(), was);
    chrome.close();
    it.draw();
    assert.equal(chrome.block(), null);
  }
});

test('让开的时候收着，回来照人原来的开关；停了不再听', async () => {
  const chrome = frame();
  const it = make(chrome);
  it.draw();
  it.aside(true);
  assert.equal(chrome.block(), null);
  chrome.open('tune');
  chrome.close();
  await settle();
  assert.equal(chrome.block(), null, '让开着不自己回来');
  it.aside(false);
  assert.equal(chrome.block(), 'layers');
  it.stop();
  assert.equal(chrome.listening(), 0);
});
