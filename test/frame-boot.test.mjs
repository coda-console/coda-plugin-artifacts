// 往给出去的那份网页里加引导脚本（editor-kit 的 frame/boot.ts）、口子上说的话（talk.ts）、这个包的边界。
// 加完以后真的浏览器怎么解析在测试台查（harness-embed.mjs 的 embed-boot），这里只看文字：原来的一个字不少，加在哪。
import assert from 'node:assert/strict';
import { readdir, readFile } from 'node:fs/promises';
import test from 'node:test';
import vm from 'node:vm';
import { framesOf } from '../plugin/view/host/capabilities/frames.mjs';
import { bootScript, pageKey, withBoot } from '../plugin/lib/oa/board-core.mjs';
import { editorSource } from './support/editor.mjs';
import { random } from './support/random.mjs';

const load = editorSource();
const { isPortOffer, readPortMessage } = await load('editor-kit/src/frame/talk');
const { createOpenGate } = await load('editor-kit/src/frame/guards');
const source = await load('editor-kit/src/frame/boot');
const BOOT = `<script>${bootScript()}</script>`;
const TYPE = '<!doctype html>';

/** 加了什么在哪：[加的 doctype, 脚本前面的原文, 脚本后面的原文]。 */
function parts(text, options) {
  const out = withBoot(text, options);
  const at = out.indexOf('<script>(function(){');
  const end = out.indexOf('</script>', at) + '</script>'.length;
  return { before: out.slice(0, at), boot: out.slice(at, end), after: out.slice(end) };
}

test('放在 doctype、html、head 的后面，网页自己的东西前面；没写 doctype 的补一个', () => {
  const cases = [
    ['<!doctype html><html><head><script>1</script>', '<!doctype html><html><head>', false],
    ['<!DOCTYPE html>\n<title>省了</title>', '<!DOCTYPE html>\n', false],
    ['<!-- 开头 -->\n<!doctype html>\n<!-- 又一句 --><html lang="zh"><!-- 里面 -->\n<head data-x=">"><meta charset="utf-8">', '<!-- 开头 -->\n<!doctype html>\n<!-- 又一句 --><html lang="zh"><!-- 里面 -->\n<head data-x=">">', false],
    ['<?xml version="1.0"?><!DOCTYPE html PUBLIC "-//W3C//DTD XHTML 1.0 Strict//EN" "x.dtd"><html xmlns=\'a>b\'><head>', '<?xml version="1.0"?><!DOCTYPE html PUBLIC "-//W3C//DTD XHTML 1.0 Strict//EN" "x.dtd"><html xmlns=\'a>b\'><head>', false],
    ['<html data-coda-n="0"><head data-coda-n="1"><script data-coda-n="2">1</script>', '<html data-coda-n="0"><head data-coda-n="1">', true],
    ['<head><script>1</script></head>', '<head>', true],
    ['<header>不是 head</header>', '', true],
    ['<svg onload="1"></svg>', '', true],
    ['只有字', '', true],
    ['', '', true],
    ['<!-- 没收尾', '', true],
    ['<!--> <!---> <!-- 甲 --!><p>', '<!--> <!---> <!-- 甲 --!>', true],
    ['<html class="没收尾><head><script>1</script>', '', true],
    ['<body onload="1">', '', true],
    ['<html><body><head>', '<html>', true],
    [' \n\t<p>', ' \n\t', true],
  ];
  for (const [text, kept, added] of cases) {
    const { before, boot, after } = parts(text);
    assert.equal(before, (added ? TYPE : '') + kept, text);
    assert.equal(boot, BOOT);
    assert.equal(before.slice(added ? TYPE.length : 0) + after, text, '原来的一个字不少');
    const bom = parts(`\ufeff${text}`);
    assert.equal(bom.before, `\ufeff${before}`, 'BOM 还在最前面');
  }
  assert.equal(parts('<p>', { style: 'html{color:red}' }).before, `${TYPE}<style>html{color:red}</style>`);
});

test('大的、故意写坏的也一下就好', () => {
  const nasty = [
    `<!doctype html><html><head>${'<p class="x">字</p>'.repeat(120_000)}`, `<!--${'-'.repeat(2_000_000)}`, `<html ${'a="b" '.repeat(300_000)}`, `<html ${"a='".repeat(500_000)}`,
    '<!-- x -->'.repeat(200_000), `<html${' ='.repeat(1_000_000)}`, ' '.repeat(2_000_000), '<'.repeat(2_000_000),
  ];
  for (const text of nasty) {
    const started = performance.now();
    const { before, after } = parts(text);
    const took = performance.now() - started;
    assert.equal((before + after).replace(TYPE, ''), text.replace(TYPE, ''));
    assert.ok(took < 1500, `${text.slice(0, 20)}… 用了 ${Math.round(took)} 毫秒`);
  }
});

/** 把引导脚本放在假的页面里跑一遍，看它说了什么、给了网页什么。 */
function run(script, name) {
  const said = [];
  const offered = [];
  class Port { postMessage(message) { said.push(message); } }
  class MessageEvent { #data; constructor(data) { this.#data = data; } get data() { return this.#data; } }
  const [port1, port2] = [new Port(), new Port()];
  class Plain { preventDefault() { this.held = true; } stopImmediatePropagation() {} composedPath() { return this.path; } matches(selector) { return this.fits?.(selector); } getAttribute(name) { return this.has?.[name]; } constructor(type) { this.type = type; } dispatchEvent(event) { for (const [type, hear] of [...listeners]) if (type === event.type) hear(event); } }
  class Node { get isConnected() { return true; } }
  class Storage { get length() { throw new Error('真的那个'); } getItem() { throw new Error('真的那个'); } }
  const parent = { postMessage: (message, _, ports) => offered.push({ message, ports }) };
  const window = { name };
  // 载入完以后 open 清掉全部监听；没 open 过就 write，先自己 open 一次。
  class Document { readyState = 'loading'; opened = false; open() { if (this.readyState === 'complete') { listeners.length = 0; this.opened = true; this.readyState = 'loading'; } } write(run) { this.open(); run?.(); } writeln(run) { this.write(run); } }
  const document = new Document();
  const listeners = []; // 挂在 window 上的
  const later = [];
  const context = vm.createContext({ window, parent, MessagePort: Port, MessageEvent, MessageChannel: class { port1 = port1; port2 = port2; }, Event: Plain, Document, Element: Plain, EventTarget: Plain, Node, UIEvent: Plain, HTMLFormElement: Plain, Storage, DOMException, performance, document, matchMedia() {}, addEventListener: (...one) => listeners.push(one), setTimeout: (run, ms) => (ms === 0 ? later.push(run) : setTimeout(run, ms)) });
  vm.runInContext(script, context);
  const happen = (type, event) => { for (const [name, hear] of [...listeners]) if (name === type) hear(event); };
  /** 口子上来一句；`settle` 做完回调外面的那一步。 */
  const arrive = (data) => port1.onmessage(new MessageEvent(data));
  const settle = () => { while (later.length > 0) later.shift()(); };
  // `page`：网页自己的脚本，和引导脚本在同一个全局里。
  return { window, parent, document, offered, said, listeners, happen, Storage, Element: Plain, page: (code) => vm.runInContext(code, context), arrive, settle, hear: (data) => { arrive(data); settle(); } };
}

test('启动时给的东西从 name 上读，读完清掉；没给的、写坏的也起得来', () => {
  const gift = { n: 7, state: '{"a":[1]}', max: 100, keys: true };
  for (const seen of [run(bootScript(), JSON.stringify(gift)), run(bootScript({ gift }), 'x')]) {
    assert.deepEqual({ ...seen.offered[0].message }, { boardEmbed: 'port', n: 7 });
    assert.deepEqual(seen.window.boardEmbed.load().a[0], 1);
    assert.equal(seen.window.boardEmbed.save('x'.repeat(99)), false);
    assert.equal(seen.window.boardEmbed.save('好'), true);
    assert.deepEqual(seen.offered.slice(1).map(({ message }) => ({ ...message })), [{ boardEmbed: 'save', state: '"好"' }]);
  }
  assert.equal(run(bootScript(), JSON.stringify(gift)).window.name, '');
  for (const name of ['', 'null', '3', '{', '{"max":-1}']) {
    const { window } = run(bootScript(), name);
    assert.deepEqual([window.name, window.boardEmbed.load(), window.boardEmbed.save(1)], ['', null, false], name);
  }
});

test('另带的那一段：最后叫一次，和外面用同一个口子说话，心跳照旧；写了收尾标签也不会断', () => {
  const hand = `(function(line){line.say({hi:'</script><!--'});line.listen(function(message){line.say({got:message});});})`;
  const { before, boot, after } = parts('<p>1</p>', { hand });
  assert.deepEqual([before, after], [TYPE, '<p>1</p>'], '中间没有断开');
  assert.equal(boot.slice(8, -9).includes('<!--'), false);
  const seen = run(boot.slice(8, -9), '{"n":1}');
  seen.hear({ inside: { select: 3 } });
  seen.hear({ ping: 5 });
  seen.hear({ inside: null });
  const plain = JSON.parse(JSON.stringify(seen.said));
  assert.deepEqual(plain, [{ inside: { hi: '</script><!--' } }, { inside: { got: { select: 3 } } }, { kind: 'echo', n: 5 }, { inside: { got: null } }]);
  assert.deepEqual(plain.map(readPortMessage).map(({ kind }) => kind), ['inside', 'inside', 'echo', 'inside']);
  const none = run(bootScript(), '{"n":1}');
  none.hear({ inside: 1 });
  assert.deepEqual(none.said, [], '没带的不理');
});

test('问还是不是原来那一页：引导脚本的监听都在才答；都没了不答，心跳照旧', () => {
  const seen = run(bootScript(), '{"n":1}');
  seen.hear({ ping: -1 });
  assert.deepEqual(JSON.parse(JSON.stringify(seen.said)), [{ kind: 'echo', n: -1 }]);
  seen.listeners.length = 0;
  seen.hear({ ping: -2 });
  seen.hear({ ping: 3 });
  assert.deepEqual(seen.said.slice(1).map(({ n }) => n), [3]);
});

test('载入完又重写自己：监听当场挂回来，一样不少、不重，赶在新写进来的脚本之前；还在载入时写的不受影响', () => {
  const again = [
    (document, script) => { document.open(); script(); },
    (document, script) => document.write(script),
    (document, script) => document.writeln(script),
  ];
  for (const rewrite of again) {
    const seen = run(bootScript(), '{"n":1,"keys":true}');
    const first = [...seen.listeners];
    seen.document.write();
    assert.deepEqual(seen.listeners, first, '还在载入');
    seen.document.readyState = 'complete';
    rewrite(seen.document, () => seen.listeners.push(['新脚本的']));
    assert.deepEqual(seen.listeners.map(([type]) => type), [...first.map(([type]) => type), '新脚本的']);
    seen.hear({ ping: -1 });
    assert.deepEqual(seen.said.map(({ n }) => n), [-1]);
    assert.equal(seen.offered.length, 1, '口子只交一次');
  }
});

test('重写过才告诉另带的那一段，而且当场就说，赶在新写进来的脚本之前；监听都还在的不说', () => {
  const hand = "(function(line){line.lost(function(){line.say('没了');});})";
  const seen = run(bootScript({ hand }), '{"n":1}');
  const said = () => JSON.parse(JSON.stringify(seen.said.splice(0)));
  seen.document.write(); // 还在载入
  seen.document.readyState = 'complete';
  seen.document.close?.();
  assert.deepEqual(said(), []);
  let order;
  seen.document.write(() => { order = said(); });
  assert.deepEqual([order, said()], [[{ inside: '没了' }], []], '写之前说过一次，写完不再说');
  seen.document.readyState = 'complete';
  seen.document.open();
  assert.deepEqual(said(), [{ inside: '没了' }]);
  const plain = run(bootScript(), '{"n":1}');
  plain.document.readyState = 'complete';
  plain.document.open(); // 没带的照旧
  assert.deepEqual(plain.said, []);
});

test('网页的存储：真的那两个用不了时换成内存里的，用法和浏览器的一样，两个互不相干，各次打开互不相干', () => {
  const { window: { localStorage: box, sessionStorage: other }, Storage } = run(bootScript(), '');
  assert.ok(box instanceof Storage);
  box.setItem('甲', 1);
  box.乙 = { toString: () => '二' };
  box['3'] = null;
  assert.deepEqual([box.length, box.getItem('甲'), box.乙, box['3'], box.getItem('没有'), box.没有, '甲' in box, '没有' in box, 'getItem' in box], [3, '1', '二', 'null', null, undefined, true, false, true]);
  assert.deepEqual([Object.keys(box), JSON.stringify(box), Object.entries(box).length, { ...box }], [['甲', '乙', '3'], '{"甲":"1","乙":"二","3":"null"}', 3, { 甲: '1', 乙: '二', 3: 'null' }]);
  assert.deepEqual([box.key(0), box.key(2), box.key(3), box.key(-1)], ['甲', '3', null, null]);
  assert.equal(delete box.甲, true);
  assert.deepEqual([box.getItem('甲'), Object.hasOwn(box, '甲'), Object.hasOwn(box, '乙'), other.length], [null, false, true, 0]);
  Storage.prototype.setItem.call(other, 'x', 'y'); // 绕过对象直接调的
  assert.deepEqual([Storage.prototype.getItem.call(other, 'x'), box.x], ['y', undefined]);
  assert.throws(() => Storage.prototype.getItem.call({}, 'x'), { name: 'TypeError' });
  box.setItem('getItem', '名字撞上方法');
  assert.deepEqual([typeof box.getItem, box.getItem('getItem')], ['function', '名字撞上方法']);
  assert.throws(() => box.setItem('大', 'x'.repeat(5 * 1024 * 1024)), { name: 'QuotaExceededError' });
  assert.equal(box.getItem('大'), null, '存不下的一点没存');
  box.clear();
  assert.deepEqual([box.length, Object.keys(box)], [0, []]);
  assert.equal(run(bootScript(), '').window.localStorage.length, 0);
});

test('网页的存储：随机地用，和一张普通的表比；满不满算得准', () => {
  for (let seed = 1; seed <= 40; seed += 1) {
    const { int, pick } = random(seed);
    const { window: { localStorage: box } } = run(bootScript(), '');
    const table = new Map();
    const names = ['a', 'b', '1', '长名字', 'length2', ''];
    const chunk = 1024 * 1024;
    for (let n = 0; n < 200; n += 1) {
      const name = pick(names);
      const value = pick(['', 'x', String(int(1000)), 'y'.repeat(int(3) * chunk)]);
      const does = int(5);
      if (does <= 1) {
        const size = [...table].reduce((sum, [key, one]) => sum + (key === name ? 0 : key.length + one.length), name.length + value.length);
        const put = () => (does ? box.setItem(name, value) : (box[name] = value));
        if (size > 5 * chunk) assert.throws(put, { name: 'QuotaExceededError' });
        else { put(); table.set(name, value); }
      } else if (does === 2) { box.removeItem(name); table.delete(name); } else if (does === 3) { delete box[name]; table.delete(name); } else if (int(20) === 0) { box.clear(); table.clear(); }
      assert.deepEqual([box.length, box.getItem(name), name in box], [table.size, table.get(name) ?? null, table.has(name)]);
      assert.deepEqual([...Object.keys(box)].sort(), [...table.keys()].sort());
    }
  }
});

test('点链接：网上的、别的写法的各说各的，页内的 `#` 归浏览器；脚本自己点的、右键不算；哪一种都不让网页走掉', () => {
  const { said, happen, Element } = run(bootScript(), '');
  const click = (href, more = {}) => {
    said.length = 0;
    const link = Object.assign(new Element(), { fits: (selector) => /href/.test(selector), has: { href } });
    const event = Object.assign(new Element(), { isTrusted: true, button: 0, path: [link], ...more });
    happen('click', event);
    return [event.held === true, ...said.map(({ kind, url, href: written }) => [kind, url ?? written])];
  };
  assert.deepEqual(click(' //a.example/x '), [true, ['open', 'https://a.example/x']]);
  assert.deepEqual(click('b.html#第二节'), [true, ['link', 'b.html#第二节']]);
  assert.deepEqual(click('mailto:a@b.example'), [true, ['link', 'mailto:a@b.example']]);
  assert.deepEqual(click('#x'), [false]);
  assert.deepEqual(click(''), [true]);
  assert.deepEqual(click('b.html', { isTrusted: false }), [true]);
  assert.deepEqual(click('b.html', { button: 2 }), [true]);
});

test('没加载到的文件：一个算一次，报到现在一共几个；只有来源的那一条不另算；内嵌的不算', () => {
  const { said, happen, Element } = run(bootScript(), '');
  const fail = (url) => happen('error', { target: Object.assign(new Element(), { src: url }) });
  const refuse = (blockedURI) => happen('securitypolicyviolation', { blockedURI });
  fail('https://a.example/x.png');
  refuse('https://a.example/x.png');
  refuse('https://a.example');
  fail('data:image/png;base64,坏的');
  refuse('inline');
  fail('coda-html://embed/t/b.css#x');
  fail('coda-html://embed/t/b.css');
  assert.deepEqual(said.map(({ kind, n }) => [kind, n]), [['missing', 1], ['missing', 2]]);
  for (let n = 0; n < 300; n += 1) fail(`https://a.example/${n}.png`);
  assert.equal(said.at(-1).n, 99);
  assert.equal(said.length, 99, '数到头就不说了');
});


test('整页重来滚回原处：内容晚到也滚到位；这中间手要滚到别处去（带人过去），就不再往回拉', async () => {
  const settled = async (stays) => {
    const seen = run(bootScript({ hand: 'function(line){line.listen(function(){line.stay();});}' }), JSON.stringify({ n: 1, spots: [[[], 0, 600]] }));
    if (stays) seen.hear({ inside: { kind: 'reveal' } });
    const page = { scrollLeft: 0, scrollTop: 40, scrollTo({ top }) { this.scrollTop = top; } };
    await new Promise((done) => setTimeout(done, 80));
    seen.document.scrollingElement = page; // 内容这时才到齐
    await new Promise((done) => setTimeout(done, 200));
    seen.happen('keydown', { isTrusted: true });
    return page.scrollTop;
  };
  assert.deepEqual(await Promise.all([settled(false), settled(true)]), [600, 40]);
});

test('网页换掉的东西：口子的事件、挂着的函数都到不了它手里，心跳照旧', () => {
  const seen = run(bootScript(), '{"n":1,"keys":true}');
  seen.document.readyState = 'complete';
  // 真的浏览器里 `window.event` 就是口子的那个事件，所以网页写的取值函数只要被叫到就算漏。
  seen.page(`var stolen=[];Object.defineProperty(MessageEvent.prototype,'data',{get:function(){stolen[stolen.length]='data';return {ping:9};}});
['ping','enter','inside'].forEach(function(name){Object.defineProperty(Object.prototype,name,{configurable:true,get:function(){stolen[stolen.length]=name;}});});
for(const name of ['forEach','slice','map','push','splice','indexOf','concat','filter'])Array.prototype[name]=function(){stolen[stolen.length]='数组 '+name;};`);
  seen.hear({ enter: false });
  seen.hear({ ping: 4 });
  seen.document.open();
  assert.equal(seen.listeners.length > 3, true, '挂回来了');
  assert.deepEqual([...seen.page('stolen')], []);
  assert.deepEqual(seen.said.map(({ n }) => n), [4]);
});

test('口子的回调里只回心跳、记进出；会碰到网页代码、会改页面的都等回调完了再做，先后不乱', () => {
  const seen = run(bootScript({ hand: 'function(line){window.got=[];line.listen(function(message){window.got.push(message);});}' }), '{"n":1,"keys":true}');
  let asked = 0;
  seen.listeners.push(['boardembed-here', () => { asked += 1; }]);
  seen.arrive({ ping: 7 });
  assert.deepEqual(seen.said.splice(0).map(({ n }) => n), [7]);
  for (const data of [{ inside: { kind: 'skin' } }, { ping: -3 }, { spots: 2 }, { inside: { kind: 'settle' } }]) seen.arrive(data);
  assert.deepEqual([asked, seen.window.got.length, seen.said.length], [0, 0, 0], '回调里');
  seen.settle();
  assert.deepEqual([asked, ...seen.window.got.map(({ kind }) => kind)], [1, 'skin', 'settle']);
  assert.deepEqual(seen.said.map(({ kind, n }) => [kind, n]), [['echo', -3], ['spots', 2]]);
});

test('交给手的话里里外外都没有原型：缺了哪一样，问不到网页写在 Object.prototype 上的', () => {
  const seen = run(bootScript({ hand: 'function(line){line.listen(function(message){window.got=message;});}' }), '{"n":1}');
  seen.page("Object.defineProperty(Object.prototype,'empty',{configurable:true,get:function(){return '网页写的';},set:function(){throw 1;}});Array.prototype.extra={bad:1};");
  seen.hear({ inside: { kind: 'marks', marks: [{ id: 'a', at: { n: 1, near: [0, '字'] } }], none: null } });
  const { got } = seen.window;
  assert.equal(got.empty ?? got.marks[0].empty ?? got.marks[0].at.empty, undefined);
  assert.deepEqual(JSON.parse(JSON.stringify(got)), { kind: 'marks', marks: [{ id: 'a', at: { n: 1, near: [0, '字'] } }], none: null });
  assert.ok(Array.isArray(got.marks) && got.marks.map, '数组还是数组');
});

test('onLoad：叫的先后、去掉、叫着的时候加减，和原来一样', () => {
  const seen = run(bootScript(), '{"n":1}');
  const tell = (state) => { for (const [type, hear] of [...seen.listeners]) if (type === 'message') hear({ source: seen.parent, data: { boardEmbed: 'state', state: JSON.stringify(state) } }); };
  const heard = [];
  const drop = {};
  const add = (name, more) => { drop[name] = seen.window.boardEmbed.onLoad((value) => { heard.push(`${name}${value}`); more?.(); }); };
  add('甲', () => { drop['甲'](); add('丁'); });
  add('乙', () => drop['丙']());
  add('丙');
  tell(1);
  assert.deepEqual(heard.splice(0), ['甲1', '乙1', '丙1'], '这一轮照开始时的那几个');
  tell(2);
  assert.deepEqual(heard.splice(0), ['乙2', '丁2']);
  drop['甲']();
  tell(3);
  assert.deepEqual(heard.splice(0), ['乙3', '丁3'], '去掉两次不会去掉别人');
});

test('外面认不认框里说的「人点了链接」：浏览器说人动过手、离上一次打开够一秒才认；没认的不算一次', () => {
  let acted = false;
  const gate = createOpenGate(() => acted);
  assert.equal(gate.pass(0), false, '没人动手');
  acted = true;
  assert.deepEqual([0, 1, 999, 1000, 1500, 1999, 2000].map((at) => gate.pass(at)), [true, false, false, true, false, false, true]);
  acted = false;
  assert.equal(gate.pass(9000), false, '过期了');
  acted = true;
  assert.equal(gate.pass(9001), true, '没认的不往后推');
  // 不给就问浏览器；没有这一样的当作没动过手。
  const own = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  try {
    for (const [navigator, wanted] of [[{ userActivation: { isActive: true, hasBeenActive: true } }, true], [{ userActivation: { isActive: false, hasBeenActive: true } }, false], [{}, false]]) {
      Object.defineProperty(globalThis, 'navigator', { configurable: true, value: navigator });
      assert.equal(createOpenGate().pass(), wanted);
    }
  } finally {
    if (own) Object.defineProperty(globalThis, 'navigator', own);
    else delete globalThis.navigator;
  }
});

test('口子上来的话：不认得的、编号不对的不收', () => {
  assert.equal(isPortOffer({ boardEmbed: 'port', n: 2 }, 2), true);
  for (const bad of [{ boardEmbed: 'port', n: 1 }, { boardEmbed: 'port' }, { boardEmbed: 'save', n: 2 }, null, 'port']) assert.equal(isPortOffer(bad, 2), false);
  assert.deepEqual(readPortMessage({ kind: 'open', url: 'https://a.example/' }), { kind: 'open', url: 'https://a.example/' });
  for (const bad of [{ kind: 'open', url: 'javascript:1' }, { kind: 'open', url: 'coda://x' }, { kind: 'open' }, { kind: 'key', key: 'a' }, { kind: 'echo' }, { kind: '新的' }, null, 1]) assert.equal(readPortMessage(bad), undefined, JSON.stringify(bad));
  assert.deepEqual(readPortMessage({ kind: 'link', href: '../b.html#x' }), { kind: 'link', href: '../b.html#x' });
  for (const bad of ['', 1, undefined, 'x'.repeat(4097)]) assert.equal(readPortMessage({ kind: 'link', href: bad }), undefined);
  assert.equal(readPortMessage({ kind: 'press', age: 'x' }).age, Infinity);
  const good = [['main', 2], 0, 480];
  assert.deepEqual(readPortMessage({ kind: 'spots', n: 3, spots: [good, [['main'], '0', 1], [[{}], 0, 1], [[], 0], null, [[], NaN, 1]] }), { kind: 'spots', n: 3, spots: [good] });
  assert.deepEqual(readPortMessage({ kind: 'spots', n: 3, spots: '坏的' }).spots, []);
});

test('放不放得了隔离框：看函数在不在；名字在、没有函数的是访客和好友那里，连名字都没有的是老客户端', () => {
  assert.deepEqual([framesOf({ embed() {} }), framesOf({ embed: undefined }), framesOf({}), framesOf(undefined)], ['yes', 'no', 'update', 'no']);
});

test('页面和模块用的是同一份源码；包里不认识白板，给模块的两个文件不引别的', async () => {
  const text = '<html><p>一样</p>';
  assert.equal(source.withBoot(text, { hand: '(function(){})' }), withBoot(text, { hand: '(function(){})' }));
  assert.equal((await load('editor-kit/src/frame/key')).pageKey(text), pageKey(text));
  const folder = new URL('../vendor/open-artifacts/packages/editor-kit/src/frame/', import.meta.url);
  for (const file of await readdir(folder)) {
    const code = await readFile(new URL(file, folder), 'utf8');
    const imports = [...code.matchAll(/(?:from|import)\s+'([^']+)'/g)].map(([, name]) => name);
    assert.deepEqual(imports.filter((name) => /whiteboard|markdown/.test(name) || name.startsWith('../')), [], file);
    if (['boot.ts', 'key.ts'].includes(file)) assert.deepEqual(imports, [], file);
    const plain = code.replace(/boardEmbed|keyboard|build-board-core/gi, '').replace(/^\/[/*] 已修改.*$/m, '');
    assert.doesNotMatch(plain, /board|白板|便签/i, file);
  }
});
