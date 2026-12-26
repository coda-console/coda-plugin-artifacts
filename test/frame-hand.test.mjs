// 送进每份网页的那只手，跑的是提交了的产物（plugin/lib/oa/board-core.mjs 的 HAND_SCRIPT），不是源码：在一个「什么都有」的假页面里真的跑一遍。
// 只看起得来、听得见话：漏了引入、留着删掉的名字，打包和各部分自己的单测都看不出来，网页里一跑就停，指、标记、焦点全没了。画得对不对在测试台里看。
import assert from 'node:assert/strict';
import test from 'node:test';
import vm from 'node:vm';
import { HAND_SCRIPT } from '../plugin/lib/oa/board-core.mjs';

const KINDS = ['Node', 'CharacterData', 'Element', 'HTMLElement', 'SVGElement', 'HTMLInputElement', 'HTMLTextAreaElement', 'Document', 'DocumentFragment', 'ShadowRoot', 'EventTarget', 'Event', 'Range', 'MutationObserver', 'CSSStyleSheet'];

/** 叫什么都有、怎么用都行的一样东西。 */
const any = new Proxy(function () {}, {
  get: (_, key) => (key === Symbol.toPrimitive ? () => 0 : key === Symbol.iterator ? function* () {} : key === 'prototype' ? {} : any),
  set: () => true, apply: () => any, construct: () => any,
});
/** 浏览器的一个类：手起来时把原型上的方法、取值函数先取走，要什么给什么。 */
function kind() {
  const methods = new Map();
  const made = function () { return any; };
  made.prototype = new Proxy({}, {
    get(_, key) {
      if (!methods.has(key)) methods.set(key, () => (/^(?:attachShadow|create)/.test(String(key)) ? any : null));
      return methods.get(key);
    },
    getOwnPropertyDescriptor: (_, key) => (/^(?:focus|select)$/.test(String(key)) ? { configurable: true, writable: true, value() {} } : { configurable: true, get: () => null, set() {} }),
    defineProperty: () => true,
  });
  return made;
}

/** 跑起来。页面里没有的名字照旧是 ReferenceError。 */
function start() {
  const said = [];
  let hear = null;
  const page = {
    ...Object.fromEntries(KINDS.map((name) => [name, kind()])),
    window: { getComputedStyle: () => any, requestAnimationFrame: () => 0, setTimeout: () => 0, clearTimeout() {}, matchMedia: () => ({ matches: false }), innerWidth: 700, innerHeight: 500, scrollX: 0, scrollY: 0, focus() {} },
    document: { body: null, scrollingElement: any, readyState: 'complete', getSelection: () => null, adoptedStyleSheets: [], createElement: () => any },
    performance: { now: () => 0 }, scrollY: 0, console,
  };
  vm.runInContext(HAND_SCRIPT, vm.createContext(page))({ say: (message) => said.push(message.kind), listen: (to) => { hear = to; }, lost() {} });
  return { said, hear };
}

test('起得来：说一声准备好了，接上外面的话', () => {
  const { said, hear } = start();
  assert.deepEqual(said, ['ready']);
  assert.equal(typeof hear, 'function');
});

test('外面说要听什么：不停下', () => {
  start().hear({ kind: 'listen', words: true, press: true, seen: true });
});
