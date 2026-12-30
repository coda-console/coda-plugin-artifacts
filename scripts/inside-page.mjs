// 框里那只手的测试页和页里跑的检查：Chrome（harness-inside.mjs）和系统 WebKit（inside-webkit.swift）跑同一份。
// 真的鼠标、手指、键盘由外面发：页里把要做的放进 __want，外面做完叫 __did()。
import { stampPage } from '../plugin/lib/html/stamp.mjs';
import { FINE_BODY, FINE_STYLE, fine } from './inside-fine.mjs';

let heard, items, render, late, __test; // 下面的检查整段拿到网页里跑，用的是网页里的这几个；这里只是报个名字

/** 手之前跑的：留一份没被网页改过的方法；记下封闭的影子根（只为核对画在哪）和每一帧用了多久。 */
const BEFORE = `(() => {
  const attach = Element.prototype.attachShadow;
  Element.prototype.attachShadow = function (options) { const root = attach.call(this, options); if (this.localName === 'coda-hand') window.__root = root; return root; };
  const frame = window.requestAnimationFrame, clock = performance.now.bind(performance), costs = [];
  window.requestAnimationFrame = (run) => frame((at) => { const from = clock(); run(at); costs.push(clock() - from); });
  const says = [], took = [], every = []; // every：从头到尾说过的，一句不清，拿去核对形状
  const native = Object.fromEntries([[HTMLElement, 'focus'], [SVGElement, 'focus'], [HTMLInputElement, 'select'], [HTMLTextAreaElement, 'select']].map(([of, name]) => [of.name, Object.getOwnPropertyDescriptor(of.prototype, name)]));
  native.window = Object.getOwnPropertyDescriptor(window, 'focus');
  let up = 0;
  addEventListener('pointerup', () => { up = clock(); window.__test.up?.(); }, true); // 比手先听到：要卡在抬起那一刻的事放在 up 里
  /** 和引导脚本一样：交给手的话一层层去掉原型。 */
  const plain = (one) => { if (typeof one === 'object' && one) { if (!Array.isArray(one)) Object.setPrototypeOf(one, null); for (const key of Object.keys(one)) plain(one[key]); } return one; };
  const line = { hear: null, say: (message) => { if (message.kind === 'pointed') took.push(clock() - up); const said = JSON.parse(JSON.stringify(message)); says.push(said); every.push(said); }, listen: (hear) => { line.hear = (message) => hear(plain(JSON.parse(JSON.stringify(message)))); }, lost: (back) => { line.back = back; }, stay: () => {} };
  window.__test = { says, every, native, costs, took, line, frame, clock, attach, rect: Element.prototype.getBoundingClientRect, points: Document.prototype.elementFromPoint, listen: EventTarget.prototype.addEventListener, later: window.setTimeout.bind(window) };
})();`;
const AFTER = `(() => { window.requestAnimationFrame = __test.frame; Element.prototype.attachShadow = __test.attach; })();`;

const SKIN = '.ring{outline:2px solid #2563eb;outline-offset:4px;border-radius:4px}.ring.hover{outline-style:dashed}.dot{width:20px;height:20px;border-radius:10px;background:#2563eb;color:#fff;font:12px/20px sans-serif;text-align:center}';

/** 网页改写浏览器的方法。 */
const HOSTILE = `for (const [owner, names] of [[Element.prototype, ['getBoundingClientRect', 'getAttribute', 'setAttribute', 'matches', 'querySelector', 'querySelectorAll', 'checkVisibility', 'scrollIntoView', 'scrollBy', 'remove']], [Node.prototype, ['insertBefore', 'contains', 'appendChild', 'removeChild']],
  [Document.prototype, ['elementsFromPoint', 'createElement', 'createRange']], [EventTarget.prototype, ['addEventListener']], [Event.prototype, ['preventDefault', 'stopImmediatePropagation']], [window, ['requestAnimationFrame', 'getComputedStyle', 'setTimeout', 'MutationObserver']], [Reflect, ['apply']]])
  for (const name of names) owner[name] = function () { throw new Error('网页改过的 ' + name); };
Object.defineProperty(MessageEvent.prototype, 'data', { configurable: true, get() { throw new Error('网页改过的 data'); } });`;

const BODY = `<header id="stick"><b>粘住的一条</b> <button id="menu">菜单</button></header>
<main id="main"><h1 id="title">这一页的标题</h1>
<p id="lead">一段话里有<b id="bold">加粗的字</b>和<a id="link" href="https://example.invalid/x">一个链接</a>，后面还有一些字，长得会折行，折了行也还是同一段，一直写到这一行满了为止再多写几个。</p>
<button id="buy"><span id="buytext">立即开始</span></button> <span id="chip">小块</span>
<div id="tabs"><button id="tab1">一</button><button id="tab2">二</button><section id="pane1"><p id="one">第一页的内容</p></section><section id="pane2" hidden><p id="two">第二页的内容</p></section></div>
<details id="more" open><summary>展开</summary><p id="inmore">收起来就看不见的一段</p></details>
<div id="outer"><div style="height:80px">上</div><div id="nested"><div style="height:60px">里上</div><p id="deep">两层里面的一段</p><div style="height:200px">里下</div></div><p id="row">一层里面的一段</p><div style="height:300px">下</div></div>
<div id="turn"><p id="turned">放大又挪开的一段</p></div>
<div id="zoom"><p id="zoomed">缩放过的一段</p></div>
<div id="wide"><p id="cut">这一段比外面宽，外面裁掉多出来的，不能把网页撑宽</p></div>
<div id="slide"><p id="sliding">会滑过去的一段</p></div>
<ul id="list"></ul>
<div class="empty" id="empty"></div>
<svg id="pic" width="80" height="40" viewBox="0 0 80 40"><g><rect id="inpic" x="4" y="4" width="70" height="30" fill="#ddd"/><text x="10" y="22">图里</text></g></svg>
<img id="photo" alt="一张 照片" width="60" height="40" src="data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg'/%3E"><input id="field" placeholder="写点什么">
<div style="height:900px"></div><p id="last">最后一行</p><div id="corner">右下角</div></main><aside id="fixed"><p id="float">固定在角上</p></aside>`;

const STYLE = `body{margin:0;font:16px/24px sans-serif;background:#fff}main{padding:0 16px;position:relative}
#stick{position:sticky;top:0;height:40px;background:#eee;z-index:5}#chip{background:#fee;border-radius:9px;padding:2px 8px}
#outer{height:140px;width:320px;overflow:auto;border:3px solid #999}#nested{height:100px;overflow:auto;background:#eef}
#turn{transform:translate(40px,8px) scale(1.4);transform-origin:0 0;width:200px;margin-bottom:40px}#zoom{zoom:1.25;width:240px}
#wide{width:200px;overflow:hidden}#cut{width:1600px;background:#efe}#slide{width:200px;transition:transform .4s linear}
#fixed{position:fixed;right:12px;bottom:12px;width:140px;background:#ffd}#corner{position:absolute;right:0;bottom:0;background:#dff}
.empty{height:12px}.empty:empty{background:rgb(1,2,3)}body:last-child{outline-color:rgb(4,5,6)}body:only-of-type{caret-color:rgb(7,8,9)}main>:last-child{color:rgb(9,8,7)}`;

/** 网页自己的脚本：先在 window 上听一切，画一张单子。 */
const OWN = `window.heard = []; for (const type of ['pointerdown','pointerup','mousedown','mouseup','click','touchstart','touchend','keydown','contextmenu']) window.addEventListener(type, (event) => heard.push([type, event.isTrusted, event.target.id || event.target.localName]), true);
window.items = [1, 2, 3, 4, 5].map((id) => ({ id, name: '事项' + '甲乙丙丁戊'[id - 1] }));
window.render = () => { document.getElementById('list').innerHTML = items.map(({ id, name }) => '<li><span class="name">' + name + '</span> <button>删除</button></li>').join(''); [...document.querySelectorAll('#list li')].forEach((li, i) => { li.who = items[i].id; }); };
if (document.getElementById('list')) render();`;

/** `fineOne`：测空处、几层、盖层的那一页。`bare`：源文字里没写 <body> 的，'half' 是写了 <html>。 */
export const pageOf = (hand, { hostile = false, fineOne = false, bare = false, few = '', band = '' } = {}) => {
  const kept = (name, code) => (code ? `<script>window.${name} = ${JSON.stringify(code).replace(/<(?=\/script|!--)/gi, '\\x3c')}</script>` : '');
  if (bare) {
    const text = `<title>没写</title><p id="only" style="width:200px;background:#eee">只有一段</p><script>document.body.append(Object.assign(document.createElement('div'), { id: 'made', textContent: '脚本加的', style: 'width:200px;margin-top:900px' }))</script>`;
    return `<!doctype html>${scripts(hand)}${stampPage(bare === 'half' ? `<html>${text}</html>` : text)}`.replace(/(<!doctype html>)(<script>[^]*?<\/script>)(<html[^>]*>)/, '$1$3$2');
  }
  const text = stampPage(`<!doctype html>\n<html lang="zh"><head><title>测试页</title><style>${fineOne ? FINE_STYLE : STYLE}</style></head><body>${fineOne ? FINE_BODY : BODY}<script>${OWN}</script></body></html>`);
  return text.replace(/<head[^>]*>/, (head) => `${head}${scripts(hand)}${kept('__few', fineOne && few)}${kept('__band', band)}${hostile ? `<script>${HOSTILE}</script>` : ''}`);
};
/** 放在网页最前面的：手，和页里跑的检查。`nonce` 给不让网页自己的脚本跑的时候用。 */
export const scripts = (hand, nonce = '') => `<script${nonce && ` nonce="${nonce}"`}>${`${BEFORE}(function(){'use strict';return(${hand});})()(__test.line);${AFTER}(${checks})(${JSON.stringify(SKIN)});(${fine})(window.__kit);`.replace(/<(?=\/script|!--)/gi, '\\x3c')}</script>`;

/* 下面这个函数整个写进网页里跑。 */
function checks(SKIN) {
  const { says, costs, line, frame, clock, rect: rectNative, points } = window.__test;
  const later = window.__test.later;
  const $ = (id) => document.getElementById(id);
  // 和页面一样（page.mjs 的 speak）：头一回开始指以前，先送拖着圈一片的那一段。
  let banded = false;
  const tell = (message) => {
    if (message.kind === 'point' && message.on && window.__band && !banded) {
      banded = true;
      line.hear({ kind: 'add', name: 'band', code: window.__band });
      if (says.pop()?.ok !== true) throw new Error('拖着圈一片的那一段没送进去');
    }
    line.hear(message);
  };
  const wait = (ms) => new Promise((done) => later(done, ms));
  const frames = (n = 1) => new Promise((done) => { const step = () => (n-- > 0 ? frame(step) : done()); step(); });
  const box = (el) => { const { x, y, width, height } = rectNative.call(el); return { x, y, width, height }; };
  let does = null;
  window.__want = null;
  window.__did = () => { window.__want = null; does?.(); };
  const act = (what) => new Promise((done) => { does = done; window.__want = what; });
  const heardOf = (kind) => says.filter((one) => one.kind === kind);
  const until = async (test, ms = 2000) => { for (const end = clock() + ms; clock() < end;) { const got = test(); if (got) return got; await wait(10); } return test(); };
  const STAMP = 'data-coda-n';
  const nOf = (el) => Number(el.getAttribute(STAMP));
  const at = (el) => ({ n: nOf(el) });

  /** 画出来的一处现在在哪；没画是 null。 */
  const drawn = (id) => {
    const node = [...window.__root.querySelectorAll('.ring,.mark')].find((one) => one.getAttribute('data-id') === id);
    return !node || node.hidden || !node.isConnected ? null : box(node);
  };
  /** 该画在哪：它的盒子和会裁它的几层相交；占满一行的字横着只到字。 */
  function wanted(el, { clips = [], words = false } = {}) {
    if (!el?.isConnected || !el.checkVisibility({ opacityProperty: true, visibilityProperty: true })) return null;
    const own = box(el);
    let [left, top, right, bottom] = [own.x, own.y, own.x + own.width, own.y + own.height];
    if (words) {
      const range = document.createRange();
      range.selectNodeContents(el);
      const text = range.getBoundingClientRect();
      [left, right] = [Math.max(left, text.left - 2), Math.min(right, text.right + 2)];
    }
    for (const clip of clips) {
      const edge = box(clip);
      [left, top, right, bottom] = [Math.max(left, edge.x), Math.max(top, edge.y), Math.min(right, edge.x + edge.width), Math.min(bottom, edge.y + edge.height)];
    }
    return right > left && bottom > top ? { x: left, y: top, width: right - left, height: bottom - top } : null;
  }
  const off = (a, b) => (a === null || b === null ? (a === b ? 0 : Infinity) : Math.max(...['x', 'y', 'width', 'height'].map((key) => Math.abs(a[key] - b[key]))));

  const all = {};

  all['贴着走'] = async (fail) => {
    const plan = {
      title: { words: true }, lead: { words: true }, buy: {}, one: { words: true }, two: { words: true }, inmore: { words: true }, menu: {},
      deep: { words: true, clips: ['nested', 'outer'] }, row: { words: true, clips: ['outer'] }, turned: { words: true }, zoomed: { words: true }, cut: { clips: ['wide'] },
      sliding: { words: true }, float: { words: true }, corner: { words: false }, last: { words: true },
    };
    tell({ kind: 'skin', css: SKIN });
    tell({ kind: 'marks', marks: Object.keys(plan).map((id) => ({ id, at: at($(id)), look: 'ring' })) });
    tell({ kind: 'follow', places: Object.keys(plan).map((id) => ({ id, at: at($(id)) })) });
    let worst = 0;
    const same = (what) => {
      for (const [id, { words, clips = [] }] of Object.entries(plan)) {
        const want = wanted($(id), { words, clips: clips.map($) });
        const far = off(drawn(id), want);
        if (far > 1) fail(`${what}：${id} 差 ${far}`, drawn(id), want);
        else worst = Math.max(worst, far);
        const told = heardOf('where').at(-1)?.places.find((one) => one.id === id)?.rect ?? null;
        const said = told?.out ? null : told; // 在里面的滚动框里滚出去了：说的是往哪边滚，不是看得见的位置
        if (off(said, want) > 1) fail(`${what}：${id} 报的位置差 ${off(said, want)}`, said, want);
      }
    };
    /** 等够时间，再等到真的画过两帧、滑动都停了：机器忙时半秒也未必有一帧，只按钟点等会核到还没轮到手量的时候。 */
    const rest = async (ms) => { await wait(ms); await frames(2); while (document.getAnimations().length > 0) await frames(1); await frames(2); };
    await frames(3); same('一开始');
    for (const y of [120, 700, 60, 0]) { scrollTo(0, y); await frames(2); same(`网页滚到 ${y}`); }
    scrollTo(0, 260); await frames(2);
    for (const [outer, nested] of [[60, 0], [60, 40], [120, 90], [400, 500], [0, 0]]) { $('outer').scrollTop = outer; $('nested').scrollTop = nested; await frames(2); same(`里面滚到 ${outer}、${nested}`); }
    $('pane1').hidden = true; $('pane2').hidden = false; await frames(2); same('换了页签');
    $('pane1').hidden = false; $('pane2').hidden = true; await frames(2); same('换回来');
    $('more').open = false; await frames(2); same('收起来'); $('more').open = true; await frames(2); same('又打开');
    $('title').style.opacity = 0; await frames(2); same('全透明'); $('title').style.opacity = ''; await frames(2);
    $('slide').style.transform = 'translateX(200px)';
    await wait(0); // 出了这一帧再排：手已经排上下一帧，以后每帧都它先量、我们后核。要在同一帧里核，出了帧 Chrome 会自己把滑动往前推
    for (let i = 0; i < 20; i += 1) { await frames(1); same(`滑着的第 ${i} 帧`); }
    await rest(500); same('滑完了');
    document.documentElement.style.zoom = 1.2; await rest(600); same('整页放大'); document.documentElement.style.zoom = ''; await rest(600); same('缩回来'); // WebKit 里滑过去的那个会跟着再滑一次，0.4 秒
    $('fixed').style.bottom = '200px'; await frames(2); same('固定的换了地方');
    await rest(500); // 等手歇下：下面这处改动没有动静，要靠它歇着时自己回头看
    document.adoptedStyleSheets = [Object.assign(new CSSStyleSheet(), {})]; document.adoptedStyleSheets[0].replaceSync('#title{transform:translateY(30px)}'); await rest(450); same('没有动静的改动'); document.adoptedStyleSheets = [];
    const [parent, next, el] = [$('lead').parentNode, $('lead').nextSibling, $('lead')];
    el.remove(); await frames(8); same('拿掉了'); parent.insertBefore(el, next); await rest(200); same('放回来');
    const main = $('main').innerHTML; $('main').innerHTML = ''; await rest(200); same('清空了'); $('main').innerHTML = main; await rest(200); same('重画了');
    return `最多差 ${worst.toFixed(2)}`;
  };

  /** 认得回来：每一条有自己的来历（网页看不见），画着的那一处只许在原来那条上，或者不画。 */
  all['不挂到别的上'] = async (fail, part) => {
    let seed = 5 + part * 7919;
    const int = (n) => { seed = (seed * 48271) % 2147483647; return seed % n; };
    const names = ['事项甲', '事项乙', '事项丙', '事项丁', '第 1 步', '第 2 步', '第 3 步', '完成'];
    let [kept, lost, gone] = [0, 0, 0];
    for (let round = 0; round < 20; round += 1) {
      let next = 10;
      const make = () => ({ id: (next += 1), name: names[int(names.length)] });
      items = Array.from({ length: 2 + int(5) }, make);
      const reuse = int(2) === 1; // 照第几个重用原来的元素，像有的框架那样
      const draw = () => {
        if (!reuse) return render();
        const list = $('list');
        while (list.children.length > items.length) list.lastElementChild.remove();
        while (list.children.length < items.length) list.insertAdjacentHTML('beforeend', '<li><span class="name"></span> <button>删除</button></li>');
        items.forEach(({ id, name }, i) => { const li = list.children[i]; li.who = id; if (li.firstElementChild.textContent !== name) li.firstElementChild.textContent = name; });
      };
      $('list').innerHTML = '';
      draw();
      const mine = int(items.length);
      const who = items[mine].id;
      const press = ['li', '.name', 'button'][int(3)];
      const part = press === 'button' ? 'button' : 'li'; // 点在字上，选的是整条
      const pick = () => [...$('list').children].map((li) => [li.who, part === 'li' ? li : li.querySelector(part)]);
      const el = press === '.name' ? $('list').children[mine].firstElementChild : pick()[mine][1];
      $('list').scrollIntoView({ block: 'center' });
      await frames(1);
      const said = await pointAt(el, press === 'li' ? 0.02 : 0.5); // 点在字上：右边空着的不是这一条
      if (!said) { fail(`第 ${round} 轮没指中`); continue; }
      tell({ kind: 'select', at: said });
      for (let step = 0; step < 3; step += 1) {
        const twins = items.filter(({ name }) => name === items.find(({ id }) => id === who)?.name).length > 1;
        const what = int(5);
        if (what === 0) items.splice(int(items.length + 1), 0, make());
        else if (what === 1 && items.length > 1) items.splice(int(items.length), 1);
        else if (what === 2) items.reverse();
        else if (what === 3) items.push(items.shift());
        draw();
        await wait(130); await frames(2);
        const ring = window.__root.querySelector('.ring.selected');
        const there = ring && !ring.hidden ? box(ring) : null;
        const now = pick();
        const on = there && now.map(([id, one]) => [id, off(there, wanted(one)) <= 1]).filter(([, hit]) => hit).map(([id]) => id);
        const still = items.some(({ id }) => id === who);
        if (there && !on.includes(who) && !twins) fail(`第 ${round} 轮：${part} 挂到了别的上（${JSON.stringify(said)}）`, items, on, who);
        if (!still) gone += 1; else if (there) kept += 1; else lost += 1;
        if (!still || twins) break;
      }
      tell({ kind: 'select', at: null });
    }
    items = [1, 2, 3, 4, 5].map((id) => ({ id, name: `事项${'甲乙丙丁戊'[id - 1]}` })); render();
    return `还在的 ${kept + lost} 次里认出 ${kept}，没了的 ${gone} 次`;
  };

  /** 真的点一下，回答指中了什么。 */
  async function pointAt(el, dx = 0.5, dy = 0.5) {
    const { x, y, width, height } = box(el);
    says.length = 0;
    tell({ kind: 'point', on: true });
    await act({ type: 'click', x: x + width * dx, y: y + height * dy });
    const got = await until(() => heardOf('pointed')[0], 1000);
    tell({ kind: 'point', on: false });
    await wait(60); // 这一下的后半截也放完
    return got?.at;
  }

  all['指一处'] = async (fail) => {
    tell({ kind: 'skin', css: SKIN });
    const cases = [['buytext', 'buy', '立即开始'], ['bold', 'lead', null], ['link', 'link', '一个链接'], ['chip', 'chip', '小块'], ['inpic', 'pic', null], ['photo', 'photo', '一张 照片'], ['field', 'field', '写点什么'], ['title', 'title', '这一页的标题']];
    for (const [press, want, words] of cases) {
      $(press).scrollIntoView({ block: 'center' });
      await frames(2);
      heard.length = 0;
      const href = location.href;
      const said = await pointAt($(press), press === 'title' ? 0.05 : 0.5);
      await wait(30);
      if (!said) { fail(`点 ${press} 没回答`); continue; }
      if (said.n !== nOf($(want)) || said.tag !== $(want).localName || said.drawn) fail(`点 ${press} 该选 ${want}`, said);
      if (words !== null && said.words !== words) fail(`${want} 的字`, said.words);
      if (off(said.rect, wanted($(want), { words: want === 'title' || want === 'lead' })) > 1) fail(`${want} 的位置`, said.rect);
      if (heard.length > 0) fail(`点 ${press} 时网页收到了`, heard);
      if (document.activeElement !== document.body) fail(`点 ${press} 抢了焦点`);
      if (location.href !== href) fail('网页走掉了');
    }
    // 按着的时候网页把它重画了
    $('list').scrollIntoView({ block: 'center' }); await frames(2);
    const row = box($('list').children[2]);
    says.length = 0; heard.length = 0; tell({ kind: 'point', on: true });
    await act({ type: 'down', x: row.x + 20, y: row.y + 12 });
    render();
    await act({ type: 'up', x: row.x + 20, y: row.y + 12 });
    await until(() => heardOf('pointed')[0], 600);
    if (heardOf('pointed')[0]?.at.words !== '事项丙 删除' || heard.length > 0) fail('按着的时候重画了', says, heard);
    tell({ kind: 'point', on: false });
    $('buy').scrollIntoView({ block: 'center' }); await wait(50);
    // 放手以后网页照常
    heard.length = 0;
    const buy = box($('buy'));
    await act({ type: 'click', x: buy.x + 5, y: buy.y + 5 });
    await until(() => heard.some(([type]) => type === 'click'));
    if (heard.filter(([type, , target]) => type === 'click' && target === 'buy').length !== 1) fail('放手以后网页该收到点击', heard);
    // 网页自己发的点击照走，不算指中
    says.length = 0; heard.length = 0;
    tell({ kind: 'point', on: true });
    $('buy').click();
    await wait(50);
    if (heardOf('pointed').length > 0 || heard.length !== 1) fail('网页自己发的点击', says, heard);
    // 悬停描边
    await act({ type: 'move', x: buy.x + 6, y: buy.y + 6 });
    const ring = await until(() => { const one = window.__root.querySelector('.ring.hover'); return one && !one.hidden && one; });
    if (!ring || off(box(ring), box($('buy'))) > 1) fail('悬停没描边');
    // Escape 停
    heard.length = 0;
    await act({ type: 'key', key: 'Escape' });
    await until(() => heardOf('point-end')[0]);
    if (heardOf('point-end').length !== 1 || heard.length > 0) fail('Escape 停', says, heard);
    if (!window.__root.querySelector('.ring.hover')) fail('按 Escape 不自己停');
    tell({ kind: 'point', on: false });
    if (window.__root.querySelector('.ring.hover') || document.adoptedStyleSheets.length > 0) fail('停了以后还留着东西');
    // 没在指：网页照常收到，报一声；它自己用掉的不报
    says.length = 0;
    const keys = [];
    const hear = (event) => { keys.push(event.key); if (keys.length === 2) event.preventDefault(); };
    addEventListener('keydown', hear);
    await act({ type: 'key', key: 'Escape' }); await until(() => heardOf('escape')[0]);
    await act({ type: 'key', key: 'Escape' }); await wait(60);
    removeEventListener('keydown', hear);
    if (keys.join() !== 'Escape,Escape' || heardOf('escape').length !== 1 || heardOf('point-end').length > 0) fail('没在指时的 Escape', keys, says);
    await wait(50);
    if (document.querySelector('coda-hand')) fail('没有要画的还挂着');
    // 影子树、模板抄出来的
    const shell = document.createElement('div');
    shell.attachShadow({ mode: 'open' }).innerHTML = '<p>影子里的一段</p>';
    $('main').prepend(shell);
    scrollTo(0, 0); await frames(2);
    const said = await pointAt(shell, 0.02);
    if (said?.words !== '影子里的一段' || !said.drawn || !said.trail.some(([tag]) => tag === '#')) fail('影子树里的', said);
    tell({ kind: 'select', at: said }); await frames(3);
    if (!heardOf('where').at(-1)?.select) fail('影子树里的找不回来');
    shell.shadowRoot.firstChild.textContent = '换了别的字'; await wait(150); await frames(2);
    if (heardOf('where').at(-1)?.select) fail('影子树里换了字还认');
    tell({ kind: 'select', at: null }); shell.remove();
    const slow = [...__test.took].sort((a, b) => a - b)[__test.took.length >> 1];
    if (slow > 2) fail(`认一次用了 ${slow.toFixed(2)} 毫秒`);
    return `${cases.length} 种，认一次 ${slow.toFixed(2)} 毫秒`;
  };

  all['嵌着的网页'] = async (fail) => {
    tell({ kind: 'skin', css: SKIN });
    const frame = Object.assign(document.createElement('iframe'), { id: 'nest', srcdoc: '<body style="margin:0;height:900px;background:#def">里层<script>for (const kind of ["scroll", "touchstart", "mousedown"]) addEventListener(kind, () => parent.postMessage({ inner: kind }, "*"))</script></body>' });
    const within = new Set(); // 里层收到过什么
    const listen = ({ data }) => data?.inner && within.add(data.inner);
    addEventListener('message', listen);
    const lid = Object.assign(document.createElement('p'), { id: 'lid', textContent: '压在上面的字' });
    const wrap = document.createElement('div');
    wrap.style.cssText = 'position:relative;height:160px';
    frame.style.cssText = 'display:block;width:300px;height:160px;border:0';
    lid.style.cssText = 'position:absolute;left:150px;top:20px;width:120px;margin:0;background:#fff';
    wrap.append(frame, lid);
    $('main').prepend(wrap);
    await new Promise((done) => frame.addEventListener('load', done, { once: true }));
    scrollTo(0, 0); await frames(3);
    heard.length = 0;
    const said = await pointAt(frame, 0.2, 0.7);
    if (said?.tag !== 'iframe' && said?.trail?.at(-1)[0] !== 'iframe') fail('点嵌着的网页', said); // 脚本放上去的，说的是源码里的那一层和往里的路
    const above = await pointAt(lid, 0.2);
    if (above?.words !== '压在上面的字') fail('压在它上面的，点中的是上面那一样', above);
    if (heard.length > 0) fail('指的时候网页收不到', heard);
    const at = box(frame);
    tell({ kind: 'point', on: true });
    await wait(200);
    if (navigator.maxTouchPoints > 0) {
      await act({ type: 'pan', x: at.x + 60, y: at.y + 150, by: 120 });
      if (!(await until(() => scrollY >= 60 || within.has('scroll'), 3000))) fail('从它上面滑，照样滚（里层滚得动就滚里层）', scrollY);
    } else {
      await act({ type: 'move', x: at.x + 40, y: at.y + 100 }); await act({ type: 'move', x: at.x + 60, y: at.y + 110 });
      const ring = await until(() => { const one = window.__root.querySelector('.ring.hover'); return one && !one.hidden && one; });
      if (!ring || off(box(ring), at) > 1) fail('悬停描它的边', ring && box(ring), at);
    }
    if (within.has('touchstart') || within.has('mousedown')) fail('指的时候里层也收不到', [...within]);
    tell({ kind: 'point', on: false });
    await wait(650);
    if (getComputedStyle(frame).pointerEvents !== 'auto' || document.adoptedStyleSheets.length > 0) fail('不指了还留着东西');
    scrollTo(0, 0); await frames(3);
    says.length = 0;
    await act({ type: 'click', x: at.x + 60, y: at.y + 110 }); await wait(80);
    if (says.length > 0 || heard.length > 0 || !(await until(() => within.has('mousedown') || within.has('touchstart')))) fail('不指的时候那一下归里层', says, heard, [...within]);
    removeEventListener('message', listen);
    wrap.remove();
    return '';
  };

  all['手指'] = async (fail) => {
    tell({ kind: 'skin', css: SKIN });
    heard.length = 0; says.length = 0;
    tell({ kind: 'point', on: true });
    await act({ type: 'pan', x: 700, y: 400, by: 200 });
    const from = clock();
    await until(() => scrollY >= 100, 3000);
    const took = Math.round(clock() - from);
    if (scrollY < 100) fail('指着的时候滑不动', scrollY);
    for (let last = -1; last !== scrollY; await wait(150)) last = scrollY; // 惯性停下来
    if (heardOf('pointed').length > 0 || heard.length > 0) fail('滑一下不算指中，网页也收不到', says, heard);
    tell({ kind: 'point', on: false });
    for (const [press, want] of [['buytext', 'buy'], ['link', 'link'], ['zoomed', 'zoomed']]) {
      $(press).scrollIntoView({ block: 'center' }); await frames(2); heard.length = 0;
      const said = await pointAt($(press), 0.2);
      await wait(400);
      if (said?.n !== nOf($(want)) || heard.length > 0) fail(`点 ${press}`, said, heard);
    }
    heard.length = 0;
    const buy = $('buy'); buy.scrollIntoView({ block: 'center' }); await frames(2);
    const at2 = box(buy);
    await act({ type: 'click', x: at2.x + 5, y: at2.y + 5 }); await until(() => heard.some(([type]) => type === 'click'));
    if (!heard.some(([type, , id]) => type === 'click' && id === 'buy')) fail('放手以后照常', heard);
    // 长按选字归系统，不算指中；网页也收不到
    getSelection().removeAllRanges(); $('last').scrollIntoView({ block: 'center' }); await frames(2);
    heard.length = 0; says.length = 0; tell({ kind: 'point', on: true });
    const text = document.createRange(); text.selectNodeContents($('last')); const word = text.getBoundingClientRect();
    await act({ type: 'hold', x: word.x + 12, y: word.y + word.height / 2 }); await wait(400);
    if (heardOf('pointed').length > 0 || heard.length > 0) fail('长按', says, heard);
    const long = getSelection().isCollapsed ? '这里长按不选字' : heardOf('words')[0]?.text ? '长按选的字报了' : (fail('长按选的字没报', says), '');
    tell({ kind: 'point', on: false }); await wait(650);
    // 用网页的时候：点一下报，滑一下不报
    getSelection().removeAllRanges(); await wait(300); says.length = 0;
    tell({ kind: 'listen', words: false, press: true });
    await act({ type: 'pan', x: 700, y: 200, by: -100 }); await wait(500);
    if (heardOf('pressed').length > 0) fail('滑一下不算按');
    buy.scrollIntoView({ block: 'center' }); await wait(300); says.length = 0; heard.length = 0;
    const at3 = box(buy); await act({ type: 'click', x: at3.x + 5, y: at3.y + 5 }); await until(() => heardOf('pressed')[0]); await wait(30);
    if (heardOf('pressed').length !== 1 || !heard.some(([type]) => type === 'click')) fail('点一下要报，网页照常收到', says, heard);
    return `滑动过了 ${took} 毫秒看见，${long}`;
  };

  all['标记点得到'] = async (fail) => {
    scrollTo(0, 0);
    tell({ kind: 'skin', css: SKIN });
    tell({ kind: 'marks', marks: [{ id: 'a', at: at($('buy')), look: 'mark', text: '1' }, { id: 'b', at: at($('menu')), look: 'mark', text: '2' }, { id: 'c', at: at($('corner')), look: 'mark' }] });
    await frames(3);
    says.length = 0; heard.length = 0;
    const one = drawn('a');
    const coarse = matchMedia('(pointer: coarse)').matches;
    if (!one || Math.abs(one.width - (coarse ? 44 : 24)) > 0.5) fail('点按区的大小', one);
    const buy = box($('buy'));
    if (Math.hypot(one.x + one.width / 2 - buy.x - buy.width, one.y + one.height / 2 - buy.y) > 30) fail('标记离右上角太远', one, buy);
    await act({ type: 'click', x: one.x + one.width / 2, y: one.y + one.height / 2 });
    await until(() => heardOf('mark')[0]);
    await wait(30);
    if (heardOf('mark').length !== 1 || heardOf('mark')[0].id !== 'a' || heard.length > 0) fail('点标记', says, heard);
    // 被粘住的一条盖住的不画
    const main = $('buy').getBoundingClientRect().top + scrollY;
    scrollTo(0, main - 10); await wait(150);
    if (drawn('a')) fail('钻到粘住的一条下面还画着', drawn('a'));
    if (!drawn('b')) fail('粘住的那条上的该画着');
    scrollTo(0, 0); await wait(150);
    if (!drawn('a')) fail('露出来以后该画着');
    tell({ kind: 'marks', marks: [] });
    return '';
  };

  /** 网页自己的样子：树、每样东西在哪、能滚多远、几种挑位置的选择器。 */
  const looks = () => {
    const tree = document.documentElement.cloneNode(true);
    tree.querySelector('coda-hand')?.remove();
    const own = [...document.querySelectorAll('*')].filter((el) => el.localName !== 'coda-hand');
    const picks = ['body:last-child', 'head:first-of-type', ':empty', ':only-child', ':first-child', ':last-child', 'head+body'];
    return { tree: tree.outerHTML, size: [document.documentElement.scrollWidth, document.documentElement.scrollHeight, document.body?.scrollWidth, document.body?.scrollHeight], boxes: own.map((el) => { const { x, y, width, height } = box(el); return [x + scrollX, y + scrollY, width, height].map((v) => Math.round(v * 100) / 100).join(); }),
      picked: picks.map((each) => own.filter((el) => el.parentElement !== document.documentElement && el.matches(each)).length + (document.body?.matches(each) ? 'b' : '')), colors: own.map((el) => { const css = getComputedStyle(el); return css.color + css.backgroundColor + css.outlineColor + css.caretColor; }).join() };
  };
  const differ = (a, b) => Object.keys(a).filter((key) => JSON.stringify(a[key]) !== JSON.stringify(b[key]));
  /** 给每样东西都描一圈、挂个标记，看网页变没变。会自己动的网页先看它自己变不变。 */
  window.__untouched = async (most = 400, extra = []) => {
    const first = looks(); await wait(120); const second = looks();
    const moving = differ(first, second);
    const list = [...document.querySelectorAll(`[${STAMP}]`)].filter((el) => el.closest('body')).slice(-most);
    tell({ kind: 'skin', css: SKIN });
    tell({ kind: 'marks', marks: list.flatMap((el, i) => [{ id: `r${i}`, at: at(el), look: 'ring' }, { id: `m${i}`, at: at(el), look: 'mark', text: '1' }]).concat(extra) });
    await wait(250);
    const third = looks();
    const shown = window.__root.querySelectorAll('.ring:not([hidden]),.mark:not([hidden])').length;
    tell({ kind: 'marks', marks: [] }); await wait(60);
    const fourth = looks();
    const [wide, low] = [0, 1].map((i) => third.size[i] - second.size[i]);
    return { moving, marked: differ(second, third).filter((key) => !moving.includes(key)), after: differ(second, fourth).filter((key) => !moving.includes(key)), shown, wide, low, left: document.querySelector('coda-hand') !== null };
  };
  all['不碰网页'] = async (fail) => {
    let shown = 0;
    for (const y of [0, 5000]) {
      scrollTo(0, y); await frames(2);
      const got = await window.__untouched();
      shown += got.shown;
      if (got.moving.length + got.marked.length + got.after.length > 0 || got.left || got.shown < 20) fail('网页变了', got);
    }
    return `一次画了 ${shown / 2} 处`;
  };

  all['选中的字'] = async (fail) => {
    scrollTo(0, 0);
    says.length = 0;
    tell({ kind: 'listen', words: true });
    getSelection().selectAllChildren($('title')); await wait(350);
    if (heardOf('words').length > 0) fail('网页自己选的不该报', says);
    getSelection().removeAllRanges(); await wait(300); says.length = 0;
    const range = document.createRange(); range.setStart($('lead').firstChild, 2); range.setEnd($('lead').firstChild, 4);
    const from = range.getBoundingClientRect();
    await act({ type: 'drag', x: from.left + 0.5, y: from.top + from.height / 2, toX: from.right + 0.5, toY: from.top + from.height / 2 });
    const got = await until(() => heardOf('words')[0]);
    if (!got || got.text !== '话里' || got.before !== '一段' || !got.after.startsWith('有加粗的字和') || got.after.length > 40 || got.at.n !== nOf($('lead'))) fail('选中的字', got);
    getSelection().removeAllRanges(); await until(() => heardOf('words').at(-1)?.at === null);
    if (heardOf('words').at(-1)?.at !== null) fail('取消了要说一声');
    tell({ kind: 'listen', words: false }); await wait(300); says.length = 0;
    await act({ type: 'drag', x: from.left + 0.5, y: from.top + from.height / 2, toX: from.right + 0.5, toY: from.top + from.height / 2 }); await wait(350);
    if (says.length > 0) fail('不听了还报', says);
    getSelection().removeAllRanges();
    return '';
  };

  all['滚过去'] = async (fail) => {
    scrollTo(0, 0);
    for (const id of ['last', 'deep', 'title', 'float']) {
      says.length = 0;
      tell({ kind: 'reveal', id: 1, at: at($(id)), top: 60, bottom: 80 });
      const { y, height } = box($(id));
      if (!says[0]?.ok || y < 59 || y + height > innerHeight - (id === 'float' ? 0 : 79)) if (!(id === 'title' && scrollY === 0) && !(id === 'last' && scrollY > document.documentElement.scrollHeight - innerHeight - 1)) fail(`滚到 ${id}`, says, y);
    }
    says.length = 0; tell({ kind: 'reveal', id: 1, at: at($('two')) });
    if (says[0]?.ok !== false) fail('没打开的页签里的', says);
    return '';
  };

  all['外面在写'] = async (fail) => {
    const { native } = window.__test;
    const owners = { HTMLElement: [HTMLElement.prototype, 'focus'], SVGElement: [SVGElement.prototype, 'focus'], HTMLInputElement: [HTMLInputElement.prototype, 'select'], HTMLTextAreaElement: [HTMLTextAreaElement.prototype, 'select'], window: [window, 'focus'] };
    const one = Object.assign(document.createElement('input'), { value: '一二三' }), two = Object.assign(document.createElement('textarea'), { value: '四五' }), pic = $('pic');
    pic.setAttribute('tabindex', '0');
    one.style.cssText = 'position:absolute;top:2600px'; $('main').append(two, one);
    // 没在写：看得见的样子、回答、抛的错、事件和先后，都和没包一样。
    for (const [name, [owner, key]] of Object.entries(owners)) {
      const [now, was] = [Object.getOwnPropertyDescriptor(owner, key), native[name]];
      const face = ({ value, ...rest }) => JSON.stringify([rest, typeof value, value.name, value.length, Reflect.ownKeys(value).map(String), 'prototype' in value, /\{\s*\[native code\]\s*\}$/.test(Function.prototype.toString.call(value))]);
      if (face(now) !== face(was)) fail(`${name}.${key} 看得出包过`, face(now), face(was));
      const thrown = (run) => { try { run.call({}); return '没抛'; } catch (error) { return `${error.name}：${error.message}`; } };
      if (name !== 'window' && thrown(now.value) !== thrown(was.value)) fail(`${name}.${key} 用错对象`, thrown(now.value), thrown(was.value));
    }
    const log = [], types = ['focus', 'blur', 'focusin', 'focusout', 'select']; // 滚动看滚到了哪：它的事件浏览器攒着发，来不来、哪一步来没个准
    const note = (event) => log.push(`${event.type} ${event.target.localName ?? 'document'} ${event.relatedTarget?.localName ?? ''} ${event.isTrusted}`);
    for (const type of types) document.addEventListener(type, note, true);
    const walk = async (focus, select) => {
      for (const el of [one, two]) el.setSelectionRange(0, 0); document.activeElement?.blur(); getSelection().removeAllRanges(); scrollTo(0, 0); await wait(100); log.length = 0;
      const back = [];
      for (const go of [() => focus.HTMLElement.call(two), () => focus.HTMLElement.call(one, { preventScroll: true }), () => select.HTMLInputElement.call(one), () => focus.SVGElement.call(pic), () => select.HTMLTextAreaElement.call(two), () => focus.HTMLElement.call(one, { get preventScroll() { log.push('读了选项'); return false; } }), () => focus.HTMLElement.call($('main'))]) {
        log.push('叫'); back.push(go()); const there = document.activeElement.localName;
        // 叫的当场来的，先后一个不差；晚一步来的（有的浏览器里的 select）只比来过哪几样。
        const now = log.length; await wait(80); log.splice(now, Infinity, ...[...new Set(log.slice(now))].sort(), `在 ${there}，滚到 ${Math.round(scrollY / 10)}`);
      }
      return JSON.stringify([log, back.map(String), [one.selectionStart, one.selectionEnd, two.selectionStart, two.selectionEnd]]);
    };
    const pick = (from) => [Object.fromEntries(['HTMLElement', 'SVGElement'].map((name) => [name, from(name)])), Object.fromEntries(['HTMLInputElement', 'HTMLTextAreaElement'].map((name) => [name, from(name)]))];
    const plain = pick((name) => native[name].value), ours = pick((name) => owners[name][0][owners[name][1]]);
    const [was, now] = [await walk(...plain), await walk(...ours)];
    if (was !== now) { const [a, b] = [JSON.parse(was), JSON.parse(now)], i = a[0].findIndex((one, k) => one !== b[0][k]); fail('没在写时不一样', a[0].slice(Math.max(0, i - 3), i + 3), b[0].slice(Math.max(0, i - 3), i + 3), a.slice(1), b.slice(1)); }
    if (!was.includes('focusin textarea') || !was.includes('select')) fail('这一段什么也没比到', was);
    // 在写：叫了也没用，不抛错，网页事先留的一份、绑好的也没用。
    const kept = one.focus.bind(one);
    two.focus(); await wait(30); log.length = 0;
    tell({ kind: 'writing', on: true });
    if ([one.focus(), kept(), pic.focus(), one.select(), window.focus()].some((said) => said !== undefined) || document.activeElement !== two) fail('在写时还拿得走', document.activeElement.outerHTML);
    await wait(40); if (log.some((line) => /^(?:focus|blur)/.test(line))) fail('在写时不该有动静', log);
    two.blur(); await wait(30); if (!log.includes('blur textarea  true')) fail('失焦照样听得见', log);
    tell({ kind: 'writing', on: 'true' }); one.focus(); if (document.activeElement !== one) fail('只认真假，别的当写完了');
    one.blur(); tell({ kind: 'writing', on: true }); tell({ kind: 'writing', on: false }); kept();
    if (document.activeElement !== one) fail('写完了该还给它');
    // 人自己来点网页：不等外面说就放开。
    one.blur(); tell({ kind: 'writing', on: true });
    const { x, y } = box($('title')); await act({ type: 'click', x: x + 5, y: y + 5 }); await wait(30);
    one.focus(); if (document.activeElement !== one) fail('人点过网页就该放开');
    for (const type of types) document.removeEventListener(type, note, true);
    one.remove(); two.remove(); pic.removeAttribute('tabindex');
    return '';
  };

  all['带人过去只滚人滚得动的'] = async (fail) => {
    const shell = document.createElement('div');
    shell.style.cssText = 'position:fixed;inset:0;overflow:hidden;background:#fff;z-index:9';
    shell.innerHTML = `<div id="s-top" style="height:50px">顶栏</div><div id="s-list" style="height:300px;overflow:auto;transform:scale(.5);transform-origin:0 0"><div style="position:sticky;top:0;height:60px;background:#eee">钉着</div>${Array.from({ length: 40 }, (_, i) => `<p data-r="${i}" style="height:60px;margin:0">第 ${i} 行</p>`).join('')}</div><div style="height:900px">藏着的</div>
      <div id="s-show" style="width:200px;height:80px;overflow:hidden;position:absolute;top:360px;left:0"><div style="display:flex;width:400px"><b style="width:200px;flex:none">一</b><b data-r="two" style="width:200px;flex:none">二</b></div></div>`;
    document.body.append(shell); await wait(50);
    const list = $('s-list'), rows = (id) => shell.querySelector(`[data-r="${id}"]`);
    const go = (el) => { tell({ kind: 'point', on: true }); tell({ kind: 'point', on: false }); says.length = 0; tell({ kind: 'reveal', id: 5, at: { n: Number(shell.dataset.n ?? -1), ...where(el) } }); return heardOf('revealed')[0]; };
    // 脚本画的没有编号：先指一下，照它说的去。
    const spots = new Map();
    const where = (el) => spots.get(el);
    const learn = async (el) => { const { x, y, width, height } = box(el); tell({ kind: 'point', on: true }); says.length = 0; await act({ type: 'click', x: x + Math.min(20, width / 2), y: y + height / 2 }); const got = await until(() => heardOf('pointed')[0]); tell({ kind: 'point', on: false }); await wait(80); if (!got) return fail('没指中'); const { n, words, trail, copy, near } = got.at; spots.set(el, { n, words, ...(trail ? { trail } : {}), ...(copy ? { copy } : {}), ...(near ? { near } : {}) }); };
    for (const id of [39, 12, 3]) { const el = rows(id); list.scrollTop = el.offsetTop - 120; await wait(60); await learn(el); }
    $('s-show').scrollLeft = 200; await wait(60); await learn(rows('two')); $('s-show').scrollLeft = 0;
    for (const id of [39, 12, 3]) for (const from of [0, 9999]) {
      list.scrollTop = from; shell.scrollTop = 0; await wait(40);
      const said = go(rows(id)), at = box(rows(id)), edge = box(list);
      if (said?.id !== 5 || said.ok !== true) fail(`第 ${id} 行，从 ${from}`, said);
      if (shell.scrollTop !== 0) fail(`外壳被顶歪了 ${shell.scrollTop}`);
      const middle = at.y + at.height / 2 - edge.y;
      const end = list.scrollTop === 0 || list.scrollTop + list.clientHeight >= list.scrollHeight - 1;
      if (!end && Math.abs(middle - edge.height / 2) > 2) fail(`第 ${id} 行没到正中`, middle, edge.height / 2);
      if (document.elementFromPoint(at.x + 10, at.y + at.height / 2) !== rows(id)) fail(`第 ${id} 行被盖着`, at, edge);
    }
    if (go(rows('two'))?.ok !== false || $('s-show').scrollLeft !== 0) fail('没翻到的一张', heardOf('revealed'), $('s-show').scrollLeft);
    shell.remove();
    // 整页滚不动的（写在 <html> 上、写在 <body> 上），不替它滚；横着够得着就横着滚一点。
    for (const el of [document.documentElement, document.body]) {
      scrollTo(0, 0); el.style.overflow = 'hidden'; await wait(30); says.length = 0;
      tell({ kind: 'reveal', id: 6, at: at($('last')) });
      if (scrollY !== 0 || heardOf('revealed')[0]?.ok !== false) fail(`${el.localName} 上写了不滚`, scrollY, heardOf('revealed'));
      el.style.overflow = '';
    }
    const far = document.createElement('p'); far.textContent = '远处'; far.setAttribute(STAMP, '9999'); far.style.cssText = 'position:absolute;left:2000px;top:300px;width:100px';
    $('main').append(far); await wait(150); says.length = 0;
    tell({ kind: 'reveal', id: 7, at: { n: 9999 } });
    if (heardOf('revealed')[0]?.ok !== true || box(far).x < 0 || box(far).x + 100 > innerWidth + 1) fail('横着', heardOf('revealed'), box(far));
    far.remove(); scrollTo(0, 0);
    return '';
  };

  all['当场换'] = async (fail) => {
    const before = document.documentElement.outerHTML;
    const [lead, chip, style] = [$('lead'), $('chip'), document.querySelector('style')];
    const css = style.textContent;
    const change = (el, rest) => ({ n: nOf(el), tag: el.localName, ...rest });
    const patch = (...changes) => { says.length = 0; tell({ kind: 'patch', id: 7, changes }); return says.find((one) => one.kind === 'patched')?.ok; };
    const restyle = change(style, { gap: 0, from: css, to: css.replace('#fee', 'rgb(0,255,0)') });
    if (!patch(restyle, change(lead, { gap: 1, from: '和', to: '跟' }), change(chip, { name: 'title', from: null, to: '新' }), change(chip, { gap: 0, from: '小块', to: '大块' }))) fail('该换得上');
    if (getComputedStyle(chip).backgroundColor !== 'rgb(0, 255, 0)' || chip.title !== '新' || chip.textContent !== '大块' || !lead.textContent.includes('字跟一个')) fail('换得不对');
    if (!patch() || document.documentElement.outerHTML !== before) fail('还原了该一样');
    if (patch(restyle, change(chip, { gap: 0, from: '不是这个', to: '大块' })) !== false || document.documentElement.outerHTML !== before) fail('有一处对不上就都不换');
    if (patch(change(chip, { gap: 5, from: '', to: 'x' })) !== false || patch({ n: 99999, tag: 'p', gap: 0, from: '', to: 'x' }) !== false) fail('没有的地方');
    // 网页自己加的留着
    chip.className = 'on'; chip.setAttribute('style', 'color: red');
    if (!patch(change(chip, { name: 'class', from: null, to: 'big' }), change(chip, { name: 'style', from: null, to: 'margin: 3px' }))) fail('该换得上');
    if (chip.className !== 'on big' || chip.style.color !== 'red' || chip.style.marginTop !== '3px') fail('网页自己加的没留着', chip.className, chip.getAttribute('style'));
    chip.classList.add('late'); chip.classList.remove('on');
    patch();
    if (chip.className !== 'late' || chip.style.color !== 'red' || chip.style.marginTop) fail('还原时没留着网页后来加的', chip.className, chip.getAttribute('style'));
    chip.removeAttribute('class'); chip.removeAttribute('style');
    // 算数了，接着换
    patch(change(chip, { gap: 0, from: '小块', to: '二' })); tell({ kind: 'settle' });
    if (!patch(change(chip, { gap: 0, from: '二', to: '三' }))) fail('算数以后接着换');
    patch(); if (chip.textContent !== '二') fail('还原到算数的那一份');
    patch(change(chip, { gap: 0, from: '二', to: '小块' })); tell({ kind: 'settle' });
    if (document.documentElement.outerHTML !== before) fail('最后该和开头一样');
    // 换了样式，圈跟着走
    tell({ kind: 'select', at: at($('title')) }); await frames(2);
    patch(change(style, { gap: 0, from: css, to: `${css}#title{margin-top:80px}` })); await frames(2);
    const ring = window.__root.querySelector('.ring.selected');
    if (off(box(ring), wanted($('title'), { words: true })) > 1) fail('换了样式圈没跟着');
    patch(); tell({ kind: 'select', at: null });
    return '';
  };

  all['快不快'] = async (fail) => {
    const list = [...document.querySelectorAll(`main [${STAMP}]`)].slice(0, 25);
    const marks = list.flatMap((el, i) => [{ id: `q${i}`, at: at(el), look: 'ring' }, { id: `w${i}`, at: at(el), look: 'mark' }]);
    tell({ kind: 'marks', marks });
    await wait(400);
    const middle = (values) => values.sort((a, b) => a - b)[values.length >> 1];
    costs.length = 0;
    for (let i = 0; i < 60; i += 1) { $('outer').scrollTop = i; scrollTo(0, i * 2); await frames(1); }
    const each = middle([...costs]);
    if (!(each <= 2)) fail(`跟 ${marks.length} 处一帧用了 ${each.toFixed(2)} 毫秒`);
    await wait(500); costs.length = 0; await wait(1000);
    if (costs.length > 8) fail(`静下来一秒还跑了 ${costs.length} 帧`);
    const rest = costs.length;
    tell({ kind: 'marks', marks: [] }); costs.length = 0; scrollTo(0, 0); await wait(500);
    // 撤掉的那一刻，歇着时偶尔看一眼的那一帧可能已经排上了，再加上看鼠标指着什么的一帧：最多两帧。
    if (costs.length > 2) fail(`没有要跟的还跑了 ${costs.length} 帧`);
    return `跟 ${marks.length} 处一帧 ${each.toFixed(2)} 毫秒；静下来一秒 ${rest} 次`;
  };

  all['网页整个重写'] = async (fail) => {
    tell({ kind: 'skin', css: SKIN });
    tell({ kind: 'select', at: at($('title')) }); await frames(2);
    document.body.innerHTML = ''; await wait(150); await frames(2);
    if (heardOf('where').at(-1)?.select !== null) fail('清空了还报着');
    document.body.innerHTML = `<h1 ${STAMP}="${heardOf('where').length > 0 ? window.__titleN : 0}">换过的标题</h1>`; await wait(150); await frames(2);
    if (!heardOf('where').at(-1)?.select) fail('重画以后没认回来');
    document.open(); line.back(); document.write(`<!doctype html><title>x</title><body><h1 ${STAMP}="${window.__titleN}">又一份</h1><button id="b">按钮</button><script>window.late=[];for(const type of ['pointerdown','mousedown','pointerup','mouseup','click'])addEventListener(type,(event)=>late.push(type+' '+event.target.id),true)<\/script>`); document.close();
    await wait(300); await frames(2);
    if (!heardOf('where').at(-1)?.select) fail('document.write 以后没认回来');
    const ring = window.__root.querySelector('.ring.selected');
    if (!ring.isConnected || off(box(ring), wanted(document.querySelector('h1'), { words: true })) > 1) fail('document.write 以后圈不对');
    const said = await pointAt($('b')); await wait(30);
    if (said?.words !== '按钮') fail('document.write 以后指不了', said);
    if (late.some((one) => / ./.test(one))) fail('document.write 以后按钮收到了', late); // 网页的监听比我们先挂回来，听得见有一下，但落不到它的东西上
    return '';
  };

  all['改写了浏览器的方法'] = async (fail) => {
    const target = Number(window.__titleN);
    tell({ kind: 'select', at: { n: target } }); tell({ kind: 'marks', marks: [{ id: 'k', at: { n: target }, look: 'mark', text: '1' }] });
    await frames(4);
    if (!heardOf('where').at(-1)?.select) return fail('报不出位置', says);
    const { x, y, width, height } = heardOf('where').at(-1).select;
    says.length = 0; tell({ kind: 'point', on: true });
    await act({ type: 'click', x: x + width / 2, y: y + height / 2 });
    await until(() => heardOf('pointed')[0]);
    if (heardOf('pointed')[0]?.at.n !== target) fail('指不了', says);
    tell({ kind: 'marks', marks: [] }); tell({ kind: 'select', at: null });
    return '';
  };

  window.__kit = { all, $, tell, wait, frames, box, act, heardOf, until, at, nOf, says, pointAt, off, drawn, SKIN };
  document.addEventListener('DOMContentLoaded', () => { const title = document.getElementsByTagName('h1')[0]; if (title) window.__titleN = title.attributes[STAMP]?.value; });
  window.__names = Object.keys(all);
  window.__run = async (name, part = 0) => {
    const bad = [];
    const show = (one) => { try { return JSON.stringify(one)?.slice(0, 500); } catch { return String(one); } };
    let note = '';
    try { note = await all[name]((what, ...more) => { if (bad.length < 6) bad.push([what, ...more.map(show)].join(' ')); }, part); } catch (error) { bad.push(`出错：${error.stack ?? error}`); }
    window.__result = { name, bad, note };
  };
}
