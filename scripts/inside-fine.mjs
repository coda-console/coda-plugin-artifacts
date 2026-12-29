// 框里那只手的测试页之二：空处的一点、一圈一圈、记住点在哪、看穿盖层、连着指。和 inside-page.mjs 一样，两种浏览器跑同一份。

let heard; // 在网页里才有，见 inside-page.mjs

export const FINE_STYLE = `body{margin:0;font:16px/24px sans-serif;background:#fff}h2,h3,p{margin:0 0 8px}
#bar{position:sticky;top:0;height:48px;background:#eef;display:flex;justify-content:space-between;align-items:center;padding:0 16px;z-index:9}
#hero{background:#f6f2ff;padding:40px 24px}#plans,#flow{padding:24px}#grid{display:flex;gap:40px}
.card{border:1px solid #bbb;border-radius:8px;padding:24px;width:200px}#sheet{width:600px;margin:0 auto}
.cover{position:absolute;inset:0;background:linear-gradient(rgba(255,255,255,.3),rgba(120,80,255,.1))}.veiled{position:relative;margin:16px 24px;padding:16px;height:80px}
#v2::before{content:'';position:absolute;inset:0;background:radial-gradient(rgba(255,0,0,.2),transparent)}#v4 .cover{pointer-events:none}#v5 .cover{background:#fff}#v6 .cover{cursor:pointer;background:none}#v7 .cover{background:none}
#v8{height:120px;padding:0}#v8 .cover{inset:0 auto 0 0;width:200px}#v9 .cover{background:linear-gradient(#111,#222)}
.full{position:fixed;inset:0;z-index:20}.glow{background:radial-gradient(rgba(255,0,0,.2),rgba(0,0,0,0))}.dim{background:rgba(0,0,0,.5)}.blur{backdrop-filter:blur(2px)}
#pop{position:fixed;left:200px;top:220px;width:400px;height:160px;background:#fff;z-index:21}
body.glowing::before{content:'';position:fixed;inset:0;z-index:20;background:linear-gradient(rgba(255,0,0,.1),transparent)}body.dimmed::before{content:'';position:fixed;inset:0;z-index:20;background:rgba(0,0,0,.5)}
#wrap{width:230px;padding:24px}#wrap b{font-size:20px}#scroller{height:200px;overflow:auto;border:1px solid #999;margin:0 24px}#tall{height:900px;padding:16px}`;

const veiled = (id, rest = '<div class="cover"></div>') => `<div class="veiled" id="${id}"><h3>盖着的 ${id}</h3><button id="${id}b">按钮 ${id}</button>${rest}</div>`;
export const FINE_BODY = `<nav id="bar"><b id="logo">标志</b><span id="links"><a id="login" href="https://example.invalid/">登录</a></span></nav>
<section id="hero"><h2 id="signup">报名</h2><p id="lead">三月开始，一共六周，每周一次。</p><button id="join">立即报名</button></section>
<section id="plans"><h2>价格</h2><div id="grid"><div class="card" id="c1"><h3 id="basic">基础版</h3><p>一个人用</p></div><div class="card" id="c2"><h3>团队版</h3><p>十个人用</p></div></div></section>
<div id="sheet"><p id="words">可以选的一段字，从这里拖到那里，中间有<a id="inlink" href="https://example.invalid/">一个链接</a>，后面还有。</p><input id="field" value="正在填"></div>
<section id="flow"></section>
<div id="scroller"><div id="tall"><p>里面的第一段</p></div></div>
<div id="wrap"><p id="phrase">一句要折好几行的话，<b>有一截是粗的</b>，还有<a href="https://example.invalid/">一个 链接</a>，
  后面接着写 a few words 一直写到第四行为止，好让挑中的几个字<i>跨过</i>行。</p></div>
<div id="langs"><a href="https://example.invalid/">中文</a> <a href="https://example.invalid/">EN</a></div>
${veiled('v1')}${veiled('v2', '')}${veiled('v3', '<div><div class="cover"></div></div><div class="cover"></div>')}${veiled('v4')}${veiled('v5')}${veiled('v6')}${veiled('v7')}<div class="veiled" id="v8"><div class="cover" id="v8c"></div></div>${veiled('v9')}
<p id="end">最后</p>`;

/* 下面这个函数整个写进网页里跑。 */
export function fine({ all, $, tell, wait, frames, box, act, heardOf, until, nOf, says, pointAt, SKIN }) {
  const near = (a, b, by = 1) => Math.abs(a - b) <= by;
  /** 在画面上的一点按一下。 */
  const pointXY = (x, y) => pointAt(document.documentElement, (x - box(document.documentElement).x) / box(document.documentElement).width, (y - box(document.documentElement).y) / box(document.documentElement).height);
  const show = async (el) => { el.scrollIntoView({ block: 'center' }); await wait(60); await frames(2); };
  const mid = (el) => { const { x, y, width, height } = box(el); return [x + width / 2, y + height / 2]; };

  all['空处'] = async (fail) => {
    tell({ kind: 'skin', css: SKIN });
    const cases = [
      ['一节右边', 'hero', true, () => [box($('hero')).x + 600, box($('hero')).y + 60], true],
      ['标题右边', 'hero', true, () => [600, mid($('signup'))[1]], true],
      ['标题的字上', 'signup', false, () => [box($('signup')).x + 10, mid($('signup'))[1]]],
      ['两张卡片中间', 'grid', true, () => [(box($('c1')).x + box($('c1')).width + box($('c2')).x) / 2 - 8, mid($('c1'))[1]], true],
      ['卡片的留白', 'c1', false, () => [box($('c1')).x + 8, box($('c1')).y + 8]],
      ['贴顶导航的空档', 'bar', true, () => [400, mid($('bar'))[1]], true],
      ['一行链接的右边', 'langs', true, () => [box($('langs')).x + 500, mid($('langs'))[1]], true], // 描的是整行，不是到字为止：那一点得在框里
      ['页边', 'body', true, () => [30, mid($('words'))[1]], true],
    ];
    /** 笨办法：这一块里的几样挨个量，字量到字为止。 */
    const nearest = (from, x, y) => [...from.querySelectorAll('h2,h3,p,button,a,b,input,.card')].filter((one) => !one.parentElement.closest('.card,p') && !one.closest('.veiled') || one.matches('.veiled *')).map((one) => {
      const range = document.createRange(); range.selectNodeContents(one);
      const { left, top, right, bottom } = one.matches('.card,button,input') ? one.getBoundingClientRect() : range.getBoundingClientRect();
      return [Math.hypot(Math.max(left - x, 0, x - right), Math.max(top - y, 0, y - bottom)), one];
    }).sort((a, b) => a[0] - b[0])[0][1];
    for (const [name, want, empty, where, beside] of cases) {
      const el = want === 'body' ? document.body : $(want);
      await show(want === 'body' ? $('sheet') : want === 'bar' ? $('hero') : el);
      const [x, y] = where();
      const said = await pointXY(x, y);
      if (!said) { fail(`${name}：没回答`); continue; }
      if (said.n !== nOf(el) || Boolean(said.empty) !== empty) fail(`${name}：该是 ${want}${empty ? ' 里的一点' : ''}`, said);
      const page = document.documentElement;
      const base = want === 'body' ? { x: -scrollX, y: -scrollY, width: page.scrollWidth, height: page.scrollHeight } : box(el);
      if (want !== 'signup' && (!near(said.spot[0], (x - base.x) / base.width, 0.0011) || !near(said.spot[1], (y - base.y) / base.height, 0.0011))) fail(`${name}：点在哪`, said.spot, [(x - base.x) / base.width, (y - base.y) / base.height]);
      if (!near(said.size[0], base.width, want === 'signup' ? 1e4 : 1) || !near(said.size[1], base.height) || said.wide !== innerWidth) fail(`${name}：多大`, said.size, base, said.wide);
      if (empty !== ('beside' in said) || (beside && said.beside.tag !== nearest(el, x, y).localName)) fail(`${name}：旁边最近的`, said.beside, nearest(el, x, y).outerHTML);
      if (beside && said.beside.words !== (nearest(el, x, y).innerText ?? '').replace(/\s+/g, ' ').trim()) fail(`${name}：旁边最近的字`, said.beside);
    }
    // 自己会滚的一块：按里面全部的内容算，滚了点跟着走
    await show($('scroller')); $('scroller').scrollTop = 300; await frames(2);
    const [x, y] = [box($('scroller')).x + 300, box($('scroller')).y + 120];
    const said = await pointXY(x, y);
    if (said?.n !== nOf($('scroller')) || said.empty || !near(said.size[1], $('scroller').scrollHeight)) fail('会滚的一块里', said);
    tell({ kind: 'select', at: said }); await frames(3);
    const spot = () => heardOf('where').at(-1)?.select?.spot;
    if (!spot() || !near(spot().x, x) || !near(spot().y, y)) fail('原处', spot(), [x, y]);
    $('scroller').scrollTop = 340; await wait(80); await frames(2);
    if (!spot() || !near(spot().y, y - 40, 1.1)) fail('里面滚了，点跟着走', spot(), y - 40);
    $('scroller').scrollTop = 0; await wait(80); await frames(2);
    if (spot() !== null) fail('滚出去了看不见', spot());
    says.length = 0; tell({ kind: 'reveal', id: 1, at: said, top: 0, bottom: 0 }); await wait(80); await frames(2);
    if (!says.find((one) => one.kind === 'revealed')?.ok || !spot() || spot().y < 0 || spot().y > innerHeight) fail('滚过去，看得见那一点', says);
    tell({ kind: 'select', at: null });
    return `${cases.length} 处`;
  };

  all['一圈一圈'] = async (fail) => {
    const ring = (at, up) => { says.length = 0; tell({ kind: 'ring', at, up }); return heardOf('ring')[0]; };
    const holds = (a, b) => b.x >= a.x - 1.1 && b.y >= a.y - 1.1 && b.x + b.width <= a.x + a.width + 1.1 && b.y + b.height <= a.y + a.height + 1.1;
    const grown = (a, b) => Math.max(b.x - a.x, b.y - a.y, a.x + a.width - b.x - b.width, a.y + a.height - b.y - b.height) >= 3.9;
    let steps = 0;
    for (const [id, dx, dy] of [['join', 0.5, 0.5], ['basic', 0.05, 0.5], ['c1', 0.03, 0.03], ['grid', 0.31, 0.5], ['hero', 0.8, 0.5], ['scroller', 0.5, 0.8], ['login', 0.5, 0.5], ['v8c', 0.5, 0.5]]) {
      await show($(id));
      const from = await pointAt($(id), dx, dy);
      if (!from) { fail(`${id} 没指中`); continue; }
      const path = [];
      for (let up = 0; up < 20; up += 1) {
        const one = ring(from, up);
        if (one.up !== up) { fail(`${id} 第 ${up} 圈`, one); break; }
        path.push(one);
        if (!one.more) break;
      }
      const same = (a, b) => a.n === b.n && JSON.stringify([a.trail, a.spot, a.empty, a.rect, a.words]) === JSON.stringify([b.trail, b.spot, b.empty, b.rect, b.words]);
      if (!same(path[0].at, from)) fail(`${id} 第 0 圈该是原处`, path[0].at, from);
      if (from.empty && path[1].at.n !== from.n) fail(`${id} 空处外面一圈该是装着它的那一块`, path[1].at);
      if (path.at(-1).at.tag !== 'body' || path.at(-1).at.size[1] !== document.documentElement.scrollHeight) fail(`${id} 最外面该是整页`, path.at(-1).at);
      for (let i = 1; i < path.length; i += 1) {
        const before = i === 1 && from.empty ? { x: from.rect.x + from.rect.width * from.spot[0], y: from.rect.y + 1, width: 0, height: 0 } : path[i - 1].at.rect;
        if (!holds(path[i].at.rect, before) || !grown(path[i].at.rect, before)) fail(`${id} 第 ${i} 圈该比里面的大`, path[i].at.rect, before);
        if (path[i].at.empty || path[i].at.spot) fail(`${id} 外面几圈说的是它本身`, path[i].at);
      }
      for (let up = path.length - 1; up >= 0; up -= 1) if (!same(ring(from, up).at, path[up].at)) fail(`${id} 走回第 ${up} 圈不一样`);
      if (ring(from, 99).up !== path.length - 1 || ring(from, 99).more) fail(`${id} 走过头了停在整页`, ring(from, 99));
      steps += path.length - 1;
    }
    await show($('join')); const gone = await pointAt($('join')); $('join').remove(); await wait(120);
    if (ring(gone, 1).at !== null) fail('没了的那一处', ring(gone, 1));
    return `8 处一共 ${steps} 圈`;
  };

  /** 随机改网页，和笨办法比：那一点该在哪、是不是压着别的东西、还在不在。 */
  all['跟着那一点'] = async (fail, part) => {
    let seed = 11 + part * 6151;
    const int = (n) => { seed = (seed * 48271) % 2147483647; return seed % n; };
    const flow = $('flow');
    let [checks, taken, gone, hidden, lost] = [0, 0, 0, 0, 0];
    let serial = 0;
    /** 一块：排版用的，里面几样东西，右边、下面空着。 */
    const block = () => {
      serial += 1;
      const el = document.createElement('div');
      el.className = 'block';
      el.style.cssText = `position:relative;height:${120 + int(3) * 40}px;margin:12px 0;${int(2) ? 'background:#fafafa;margin-left:-24px;margin-right:-24px' : ''}`;
      if (part < 2) el.setAttribute('data-coda-n', 5000 + serial); // 源文字里写着的；第三遍是脚本画的，里面的字变了可以认不回来，不能挂错
      el.innerHTML = `<h3>第 ${serial} 块</h3><button class="thing">按 ${serial}</button>`;
      return el;
    };
    for (let round = 0; round < 8; round += 1) {
      flow.innerHTML = ''; flow.style.width = '';
      for (let i = 0; i < 3 + int(3); i += 1) flow.append(block());
      const el = flow.children[int(flow.children.length)];
      await show(el);
      const from = box(el);
      const [x, y] = [Math.round(from.x + from.width * (0.35 + int(50) / 100)), Math.round(from.y + from.height * (0.45 + int(45) / 100))];
      const said = await pointXY(x, y);
      if (!said?.empty || said.words !== el.querySelector('h3').textContent + ' ' + el.querySelector('button').textContent) { fail(`第 ${round} 轮：该是空处`, said); continue; }
      tell({ kind: 'select', at: said });
      tell({ kind: 'marks', marks: [{ id: 'm', at: said, look: 'mark', text: '1' }] });
      tell({ kind: 'follow', places: [{ id: 'f', at: said }] });
      for (let step = 0; step < 6; step += 1) {
        const what = int(8);
        const others = [...flow.children].filter((one) => one !== el);
        if (what === 0) flow.style.width = `${420 + int(330)}px`;
        else if (what === 1) flow.insertBefore(block(), flow.children[int(flow.children.length)] ?? null);
        else if (what === 2 && others.length > 0) others[int(others.length)].remove();
        else if (what === 3 && step > 1) el.remove();
        else if (what === 4) scrollBy(0, int(120) - 60);
        else if (what === 5) { // 块里来了一样新的，多半正好压在那一点上
          const at = box(el);
          el.insertAdjacentHTML('beforeend', `<button class="thing" style="position:absolute;width:90px;height:40px;left:${Math.max(0, said.spot[0] * at.width - int(140))}px;top:${Math.max(0, said.spot[1] * at.height - int(50))}px">新</button>`);
        } else if (what === 6) el.querySelector('.thing:nth-of-type(2)')?.remove();
        else el.style.height = `${100 + int(120)}px`;
        await wait(130); await frames(3);
        const now = heardOf('where').at(-1);
        const mark = [...window.__root.querySelectorAll('.mark')][0];
        const shown = mark && !mark.hidden ? mid(mark) : null;
        checks += 1;
        if (!el.isConnected) {
          gone += 1;
          if (now.select || now.places[0].rect || shown) fail(`第 ${round} 轮：没了还画着`, now, shown);
          break;
        }
        const its = box(el);
        const want = [its.x + its.width * said.spot[0], its.y + its.height * said.spot[1]];
        const got = now.select?.spot;
        if (part === 2 && !now.select) { lost += 1; if (shown) fail(`第 ${round} 轮第 ${step} 步：认不回来还画着`); continue; }
        if (!got || !near(got.x, want[0], 0.6) || !near(got.y, want[1], 0.6) || JSON.stringify(now.places[0].rect) !== JSON.stringify(now.select)) { fail(`第 ${round} 轮第 ${step} 步：那一点在哪`, now, want); continue; }
        if (want[0] < 14 || want[1] < 14 || want[0] > innerWidth - 14 || want[1] > innerHeight - 14) { hidden += 1; continue; }
        const top = document.elementsFromPoint(...want).find((one) => one.localName !== 'coda-hand');
        const under = top.closest('#bar');
        const on = top.closest('.thing,h3') !== null && !under;
        if (under ? shown !== null : !shown || !near(shown[0], want[0]) || !near(shown[1], want[1])) fail(`第 ${round} 轮第 ${step} 步：标记画在哪`, shown, want);
        if (!under && (got.taken !== on || mark.classList.contains('taken') !== on)) fail(`第 ${round} 轮第 ${step} 步：压没压着别的`, got, top.outerHTML.slice(0, 80));
        if (on) taken += 1;
        const dot = window.__root.querySelector('.ring.selected.empty > .spot');
        if (!dot || dot.hidden || !near(box(dot).x, want[0]) || !near(box(dot).y, want[1])) fail(`第 ${round} 轮第 ${step} 步：空处的点`, dot && box(dot), want);
      }
      tell({ kind: 'select', at: null }); tell({ kind: 'marks', marks: [] }); tell({ kind: 'follow', places: [] });
    }
    flow.innerHTML = '';
    return `核了 ${checks} 次，压着别的 ${taken}，没了 ${gone}，滚出画面 ${hidden}${lost ? `，认不回来 ${lost}` : ''}`;
  };

  all['看穿盖层'] = async (fail) => {
    const hits = async (name, id, want, dx = 0.5, dy = 0.5) => {
      await show($(id));
      const said = await pointAt($(id), dx, dy);
      const ok = typeof want === 'string' ? said?.n === nOf($(want)) : said?.n === nOf(want);
      if (!ok) fail(name, said);
      return said;
    };
    for (const id of ['v1', 'v2', 'v3', 'v4', 'v7']) await hits(`${id}：底下的按钮`, `${id}b`, `${id}b`);
    const blank = await hits('盖层底下空着的地方，答装着它的那一块', 'v1', 'v1', 0.8, 0.8);
    if (!blank?.empty) fail('盖层底下空着的地方是空处', blank);
    const cover = (id) => $(id).querySelector('.cover');
    await hits('不透明的：看不见底下', 'v5b', cover('v5'));
    const zone = await hits('鼠标移上去变手的：收点按的，它自己又没样子', 'v6b', 'v6');
    if (!zone?.empty) fail('答装着它的那一块里的一点', zone);
    await hits('不透明的渐变', 'v9b', cover('v9'));
    const picture = await hits('底下什么都没有：它自己就是一样', 'v8c', 'v8c');
    if (picture?.empty) fail('一块占位图不是空处', picture);
    // 盖住整个画面的
    const layer = (kind) => { const el = document.createElement('div'); el.className = `full ${kind}`; document.body.append(el); return el; };
    const over = async (name, el, through, extra = null) => {
      if (extra) document.body.append(extra);
      await show($('join'));
      const said = await pointAt($('join'));
      const hit = said?.n === nOf($('join'));
      if (hit !== through) fail(`${name}：${through ? '该看穿' : '不该看穿'}`, said);
      el?.remove(); extra?.remove();
    };
    const pop = (role) => { const el = document.createElement('div'); el.id = 'pop'; if (role) el.setAttribute('role', 'dialog'); el.textContent = '确定吗'; return el; };
    await over('整屏的微光', layer('glow'), true);
    await over('两层微光', layer('glow'), true, layer('glow'));
    await over('弹窗后面变暗的底', layer('dim'), false, pop(true));
    await over('没写是弹窗的，底也不穿', layer('dim'), false, pop(false));
    await over('只有变暗的底', layer('dim'), false);
    await over('虚化的底', layer('blur glow'), false);
    await over('什么都没画的一层，是收点按的', layer(''), false);
    await over('渐变的底，前面开着弹窗', layer('glow'), false, pop(true));
    await over('渐变的底，前面有一块东西', layer('glow'), false, pop(false));
    document.body.className = 'glowing'; await over('body 的 ::before 微光', null, true);
    document.body.className = 'dimmed'; await over('body 的 ::before 变暗', null, false);
    document.body.className = '';
    // 盖层压着的标记照画
    await show($('v1b'));
    tell({ kind: 'marks', marks: [{ id: 'z', at: { n: nOf($('v1b')) }, look: 'mark', text: '1' }] }); await frames(4);
    if (window.__root.querySelector('.mark').hidden) fail('装饰盖着的标记该画着');
    tell({ kind: 'marks', marks: [] });
    return '';
  };

  /** 源文字里没写 <body>：点空白答得出来，照存下来的样子（plugin/lib/html/anchor.mjs 的 targetOf）交回去，还是那一点。 */
  all['没写body'] = async (fail, part) => {
    tell({ kind: 'skin', css: SKIN });
    const half = part === 1;
    const said = await pointXY(500, 300);
    const n = half ? Number(document.documentElement.dataset.codaN) : -1;
    if (said?.n !== n || !said.empty || JSON.stringify(said.trail) !== '[["body",0,1]]' || said.tag !== 'html') { fail('页边的空白', said); return ''; }
    const kept = { n, ...(half ? {} : { trail: [['body', 0, 1]] }), spot: said.spot, empty: true };
    await show($('made'));
    const made = await pointAt($('made'), 0.05);
    if (made?.words !== '脚本加的' || made.n !== n || made.trail.length !== 2) fail('脚本直接加在 <body> 下的', made);
    $('only').textContent = '改过的字'; scrollTo(0, 0); await wait(80);
    tell({ kind: 'select', at: kept }); await frames(3);
    const spot = () => heardOf('where').at(-1)?.select?.spot;
    const drawnAt = () => box(window.__root.querySelector('.ring.selected.empty .spot'));
    if (!spot() || !near(spot().x, 500) || !near(spot().y, 300) || !near(drawnAt().x, 500) || !near(drawnAt().y, 300)) fail('交回去，还是那一点', spot());
    scrollTo(0, 120); await wait(60); await frames(2);
    if (!near(spot().y, 180) || !near(drawnAt().y, 180)) fail('滚了跟着走', spot());
    says.length = 0; tell({ kind: 'ring', at: kept, up: 1 });
    const out = heardOf('ring')[0];
    if (!out?.at || out.more || out.up !== 1 || out.at.size[1] !== document.documentElement.scrollHeight) fail('外面一圈是整页', out);
    return '';
  };

  all['划和空处'] = async (fail) => {
    const kinds = [
      ['空白', '<div style="height:60px"></div>', 'empty'], ['一段字', '<p>一段字，点了什么也不会发生</p>', 'empty'], ['卡片', '<div class="card">卡片</div>', 'empty'], ['图', '<svg width="60" height="40"><rect width="60" height="40" fill="#ddd"/></svg>', 'empty'],
      ['画布', '<canvas width="80" height="60"></canvas>', 'unsure'], ['会变手形的里面一层', '<div style="cursor:pointer"><b>字</b></div>', 'b'], ['点开看大图的图', '<div class="big" style="cursor:zoom-in;width:80px;height:60px"></div>', '.big'], ['画布，会变手形', '<canvas width="80" height="60" style="cursor:pointer"></canvas>'],
      ['按钮里的字', '<button><b>按钮</b></button>', 'b'], ['链接里的字', '<a href="#x"><i>链接</i></a>', 'i'], ['没地址的链接', '<a>不是链接</a>', 'empty'], ['输入框', '<input>'], ['标签', '<label>标签</label>'], ['展开', '<details><summary>展开</summary></details>', 'summary'],
      ['充当按钮的', '<div role="button">按钮</div>'], ['滑块', '<div role="slider">滑块</div>'], ['视频', '<video width="80" height="60"></video>'], ['能编辑的字', '<div contenteditable><p>能编辑</p></div>', 'p'],
      ['拦下来的', '<div data-stop="touchend">拦</div>', 'unsure'], ['按下就拦的', '<div data-stop="touchstart">拦</div>', 'unsure'], ['晚了才拦的不算', '<div data-stop="click">拦</div>', 'empty'], ['拦了的按钮还是按钮', '<button data-stop="touchend">按钮</button>'],
    ];
    const stage = document.createElement('section');
    stage.style.cssText = 'padding:24px;height:200px';
    $('hero').before(stage); scrollTo(0, 0);
    tell({ kind: 'listen', words: false, press: true });
    const words = () => says.map(({ kind, on }) => [kind, on].filter(Boolean).join(' ')).filter((one) => !/^(?:where|words)/.test(one)).join();
    const tapAt = async (x, y) => { says.length = 0; await act({ type: 'click', x, y }); await until(() => heardOf('pressed')[0], 400); await wait(30); return words(); };
    for (const [name, html, ...rest] of kinds) {
      const want = rest.find((one) => one === 'empty' || one === 'unsure');
      const inner = rest.find((one) => one !== want);
      stage.innerHTML = html;
      const el = stage.firstElementChild;
      if (el.dataset.stop) el.addEventListener(el.dataset.stop, (event) => event.preventDefault(), { passive: false });
      const said = await tapAt(...mid(inner ? stage.querySelector(inner) : el));
      if (said !== `down,pressed${want ? ` ${want}` : ''}`) fail(name, said);
    }
    stage.innerHTML = '<div style="height:120px">空白</div>';
    const [x, y] = [300, 120];
    // 按久了、选着字的不算空处
    says.length = 0; await act({ type: 'hold', x: x + 200, y }); await wait(100);
    if (heardOf('pressed').some(({ on }) => on)) fail('按住超过半秒', words());
    getSelection().selectAllChildren($('lead'));
    if (await tapAt(x + 200, y) !== 'down,pressed') fail('选着字', words());
    getSelection().removeAllRanges(); await wait(50);
    // 划：一次手势一回，滚得动滚不动都说，不算按了一下；没到 8px 的还是点
    const fingers = async (...moves) => {
      says.length = 0;
      for (const [i, points] of moves.entries()) await act({ type: 'touch', how: i === 0 ? 'touchStart' : 'touchMove', points });
      await act({ type: 'touch', how: 'touchEnd', points: [] }); await wait(60);
      const said = words(); await wait(250); // 刹车那一会儿过去
      return said;
    };
    const line = (dx, dy) => [0, 1, 2, 3, 4, 5, 6].map((i) => [[x + (dx * i) / 6, y + (dy * i) / 6]]);
    if (await fingers(...line(0, -90)) !== 'down,swiped') fail('往上划', words());
    if (!(await until(() => scrollY >= 20))) fail('没真的滚起来，这一步没试到', scrollY);
    scrollTo(0, 0); await wait(50);
    if (await fingers(...line(80, 0)) !== 'down,swiped') fail('横着划，滚不动', words());
    if (await fingers(...line(0, -60), ...line(0, -60).reverse()) !== 'down,swiped') fail('划出去又回来', words());
    scrollTo(0, 0); await wait(50);
    if (await fingers([[x, y]], [[x + 5, y + 3]]) !== 'down,pressed empty') fail('手抖了一点', words());
    document.documentElement.style.overflow = 'hidden';
    if (await fingers(...line(0, -60)) !== 'down,swiped') fail('不能滚的网页', words());
    document.documentElement.style.overflow = '';
    if (await fingers([[x, y], [x + 60, y]], [[x - 1, y], [x + 62, y]], [[x - 2, y], [x + 64, y]]) !== 'down,swiped' && !/swiped/.test(words())) fail('两指', words());
    // 刹车：手抬起以后还在滚，这时按一下不算点；停了再点才算。网页自己在滚的不挡
    let rolling = true, last = 0, gap = 0;
    const roll = () => { if (rolling) { scrollBy(0, scrollY > 300 ? -200 : 2); requestAnimationFrame(roll); } };
    addEventListener('scroll', () => { const now = performance.now(); gap = Math.max(gap, now - last); last = now; });
    let brake;
    for (let i = 0; i < 6; i += 1) {
      await act({ type: 'touch', how: 'touchStart', points: [[x, y]] });
      for (const [point] of line(0, -90).slice(1)) await act({ type: 'touch', how: 'touchMove', points: [point] });
      last = performance.now(); gap = 0; rolling = true; roll();
      await act({ type: 'touch', how: 'touchEnd', points: [] });
      await wait(400);
      brake = await tapAt(x, y); rolling = false;
      if (gap < 100) break; // 机器忙得隔这么久才滚一下，看着就是停了，这一回不作数
      await wait(300); scrollTo(0, 0); await wait(50);
    }
    const busy = gap >= 100 ? '；机器太忙，惯性没停时按一下没验到' : '';
    if (!busy && brake !== 'down,pressed') fail('惯性还没停', brake, gap);
    await wait(300); scrollTo(0, 0); await wait(50);
    rolling = true; roll(); await wait(200);
    const own = await tapAt(x + 200, 60); rolling = false;
    if (!/^down,pressed(?: empty)?$/.test(own) || (own === 'down,pressed' && !document.elementFromPoint(x + 200, 60).closest('a,button,input'))) fail('网页自己在滚', own);
    scrollTo(0, 0); await wait(200);
    // 在指的时候：点按归指的那一处，划照样说
    tell({ kind: 'point', on: true }); await wait(50);
    if (await fingers(...line(0, -60)) !== 'down,swiped') fail('在指的时候划', words());
    scrollTo(0, 0); await wait(50); says.length = 0;
    await act({ type: 'click', x, y }); await until(() => heardOf('pointed')[0], 800);
    if (heardOf('pressed').length > 0 || heardOf('pointed').length !== 1) fail('在指的时候点', words());
    tell({ kind: 'point', on: false }); await wait(700);
    tell({ kind: 'listen', words: false });
    if (await fingers(...line(0, -60)) !== '') fail('没说要听就不报', words());
    return `${kinds.length} 种${busy}`;
  };

  all['开始用网页'] = async (fail) => {
    const long = document.createElement('div');
    long.style.height = '3000px';
    document.body.append(long);
    const box2 = document.createElement('section');
    box2.innerHTML = '<input id="i1" value="字"><textarea id="i2">字</textarea><select id="i3"><option>一</option></select><div id="i4" contenteditable>能写的<b>一段</b></div><button id="i5">按钮</button><p id="i6">一段字</p><div id="i7" contenteditable="false">不能写</div>';
    scrollTo(0, 200); await wait(300); // 说要听以前滚过的不算，头一下就算
    tell({ kind: 'listen', words: false, press: true });
    const said = () => says.map(({ kind }) => kind).filter((one) => /^(?:pressed|swiped|tuck|down)$/.test(one)).join();
    const [x, y] = [400, 300];
    /** 停下来才算：滚轮的滚动是一帧一帧来的，过一阵才没有。 */
    const calm = async () => { for (let [at, since] = [scrollY, performance.now()]; performance.now() - since < 260; await wait(20)) if (scrollY !== at) [at, since] = [scrollY, performance.now()]; };
    const roll = async (...all) => { for (const by of all) { const from = scrollY; await act({ type: 'wheel', x, y, by }); await until(() => scrollY !== from, 300); await calm(); } };
    /** 从头数：往回滚一段，攒着的就减没了。 */
    const fresh = async () => { scrollTo(0, 1500); await calm(); await roll(-120); says.length = 0; };
    await roll(60); if (said() !== 'swiped') fail('头一下', said(), scrollY);
    await fresh();
    await roll(30); if (said() !== '') fail('才滚 30', said(), scrollY);
    await roll(30); if (said() !== 'swiped') fail('一共过了 48', said(), scrollY);
    await fresh(); await roll(-300); if (said() !== '') fail('往回滚', said());
    await fresh(); await roll(40, -40, 40); if (said() !== '') fail('来回滚不攒', said());
    // 不是人滚的：网页自己跳、慢慢滚，外面叫它滚过去
    await fresh(); scrollBy(0, 400); await calm(); if (said() !== '') fail('网页自己跳', said());
    scrollBy({ top: 300, behavior: 'smooth' }); await calm(); if (said() !== '') fail('网页自己慢慢滚', said());
    scrollTo(0, 2600); await calm(); tell({ kind: 'reveal', id: 1, at: { n: nOf($('signup')) } }); await until(() => heardOf('revealed')[0]); await calm();
    tell({ kind: 'reveal', id: 1, at: { n: nOf($('end')) } }); await calm(); if (said() !== '') fail('外面叫它滚过去', said());
    await roll(20); if (said() !== '') fail('自己跳过的不算进来', said());
    // 只看主要滚的那一层
    long.innerHTML = '<div id="small" style="height:150px;overflow:auto"><div style="height:2000px"></div></div><div id="big" style="height:560px;overflow:auto"><div style="height:2000px"></div></div>';
    for (const [name, want] of [['small', ''], ['big', 'swiped']]) {
      const el = $(name); el.scrollIntoView({ block: 'center' }); await calm(); says.length = 0;
      const { x: ex, y: ey, height } = box(el);
      for (let i = 0; i < 3; i += 1) { await act({ type: 'wheel', x: ex + 100, y: ey + height / 2, by: 60 }); await wait(250); }
      if (el.scrollTop < 100) fail('没滚起来', name, el.scrollTop);
      if ((said() === '') !== (want === '')) fail('哪一层', name, said());
    }
    long.innerHTML = '';
    // 手只认滚轮、按键以后 150 毫秒里的滚动。机器忙的时候滚得晚，它有意不算，那一轮重来。
    let [spun, late] = [Infinity, false];
    const lag = new AbortController();
    for (const type of ['wheel', 'keydown']) addEventListener(type, () => { spun = performance.now(); }, { capture: true, passive: true, signal: lag.signal });
    addEventListener('scroll', () => { late ||= performance.now() - spun > 120; spun = Infinity; }, { capture: true, signal: lag.signal });
    // 键盘翻页
    let paged = 0; // WebKit 的台子发不出翻页时是 0
    for (let tries = 1; ; tries += 1) {
      document.activeElement.blur(); await fresh(); await act({ type: 'click', x: 700, y: 300 }); says.length = 0; late = false;
      const from = scrollY; await act({ type: 'key', key: 'PageDown' }); await calm();
      paged = scrollY - from;
      if (late && tries < 6) continue;
      if (late) fail('键盘翻页：六回都滚得晚，没核对成');
      else if (paged > 48 && !/^swiped(?:,swiped)*$/.test(said())) fail('键盘翻页', said(), paged);
      break;
    }
    // 随便来回滚：和停下来以后一段一段加的笨办法一样
    let seed = 7; const next = () => (seed = (seed * 48271) % 2147483647) / 2147483647;
    for (let round = 0; round < 5; round += 1) {
      const from = seed;
      for (let tries = 1; ; tries += 1) {
        [seed, late] = [from, false];
        await fresh();
        let [sum, wrong] = [0, null];
        for (let i = 0; i < 7 && sum <= 48; i += 1) {
          const [at, by] = [scrollY, Math.round(next() * 34 + 6) * (next() < 0.35 ? -1 : 1)];
          await roll(by); sum = Math.max(0, sum + scrollY - at);
          if ((said() !== '') !== (sum > 48)) wrong ??= [i, sum, said()];
        }
        if (late && tries < 6) continue;
        if (late) fail('随便滚：六回都滚得晚，没核对成', round);
        else if (wrong) fail('随便滚', round, ...wrong);
        break;
      }
    }
    lag.abort();
    // 点进能打字的地方；别的只算按了一下
    $('hero').before(box2); scrollTo(0, 0); await calm();
    for (const [id, want] of [['i1', true], ['i2', true], ['i4', true], ['i5', false], ['i6', false], ['i7', false], ['i3', true]]) {
      says.length = 0; const [px, py] = [box($(id)).x + 8, box($(id)).y + box($(id)).height / 2];
      await act({ type: 'click', x: px, y: py }); await until(() => heardOf('pressed')[0], 500); await wait(30);
      if (said() !== `pressed${want ? ',swiped' : ''}`) fail('点', id, said());
      if (id === 'i3') { await act({ type: 'key', key: 'Escape' }); await wait(60); }
    }
    // ⌘\：网页用掉了的不说；在指的时候也说
    const slash = async (meta = true) => { says.length = 0; await act({ type: 'key', key: '\\', meta }); await wait(60); return said(); };
    document.activeElement.blur(); await act({ type: 'click', x: box($('i6')).x + 8, y: box($('i6')).y + 8 });
    if (await slash() !== 'tuck') fail('⌘\\', said());
    if (await slash(false) !== '') fail('没按 ⌘', said());
    const eat = (event) => event.preventDefault();
    addEventListener('keydown', eat); if (await slash() !== '') fail('网页自己用掉了', said()); removeEventListener('keydown', eat);
    dispatchEvent(new KeyboardEvent('keydown', { key: '\\', metaKey: true })); await wait(60); if (said() !== '') fail('网页自己发的', said());
    tell({ kind: 'point', on: true }); if (await slash() !== 'tuck') fail('在指的时候', said());
    tell({ kind: 'point', on: false });
    // 没说要听就不数
    tell({ kind: 'listen', words: false }); await fresh(); await roll(80); if (said() !== '') fail('没说要听', said());
    long.remove(); box2.remove();
    return `键盘翻了 ${Math.round(paged)}`;
  };

  all['几个字'] = async (fail) => {
    tell({ kind: 'skin', css: `${SKIN}.ring.few{outline:none}.ring.few>i{outline:2px solid #2563eb}` });
    const p = $('phrase');
    /** 不是空白的字挨个：在哪个节点的第几个。 */
    const chars = (el) => {
      const got = [];
      for (const walk = document.createTreeWalker(el, NodeFilter.SHOW_TEXT); walk.nextNode();) [...walk.currentNode.data].forEach((char, i) => { if (char.trim()) got.push([char, walk.currentNode, i]); });
      return got;
    };
    /** 笨办法：一个字一个字量，中线落在同一行里的并起来。 */
    const rows = (el, from, count, clip = box(el)) => { // 裁到它自己的盒子里：大一号的字会高出去一点
      const got = [];
      for (const [, node, i] of chars(el).slice(from, from + count)) {
        const range = document.createRange(); range.setStart(node, i); range.setEnd(node, i + 1);
        const one = range.getClientRects()[0];
        let [l, t, r, b] = [one.left, one.top, one.right, one.bottom];
        [l, t, r, b] = [Math.max(l, clip.x), Math.max(t, clip.y), Math.min(r, clip.x + clip.width), Math.min(b, clip.y + clip.height)];
        if (r <= l || b <= t) continue;
        const row = got.at(-1);
        if (row && (t + b) / 2 > row[1] && (t + b) / 2 < row[3]) got[got.length - 1] = [Math.min(l, row[0]), Math.min(t, row[1]), Math.max(r, row[2]), Math.max(b, row[3])];
        else got.push([l, t, r, b]);
      }
      return got;
    };
    const ring = () => window.__root.querySelector('.ring:not([data-id])');
    const lines = () => [...ring().querySelectorAll('i')].map((one) => { const { left, top, right, bottom } = one.getBoundingClientRect(); return [left, top, right, bottom]; });
    const same = (what, want) => {
      const got = ring().hidden ? [] : lines();
      if (got.length !== want.length || got.some((row, i) => row.some((value, j) => !near(value, want[i][j], 1)))) fail(what, got, want);
    };
    const whole = (what, el = p) => { if (ring().hidden || lines().length > 0 || ring().classList.contains('few') || !near(box(ring()).height, box(el).height)) fail(`${what}：该描整样`, box(ring()), lines()); };
    const words = (el, from, count) => chars(el).slice(from, from + count).map(([char]) => char).join('');
    const pick = async (el, from, count) => { tell({ kind: 'select', at: { n: nOf(el), few: [from, words(el, from, count)] } }); await frames(3); };
    const all = chars(p).length;
    await show(p);
    await pick(p, 12, 14); whole('那一段还没送到');
    tell({ kind: 'select', at: null });
    tell({ kind: 'add', name: 'few', code: window.__few });
    if (heardOf('added').at(-1)?.ok !== true) fail('没收下', says.at(-1));
    await pick(p, 12, 14); same('送到了', rows(p, 12, 14));
    if (rows(p, 12, 14).length < 2) fail('这一处该跨行');
    const { x, y, width, height } = heardOf('where').at(-1).select;
    const want = rows(p, 12, 14);
    if (![[x, Math.min(...want.map((one) => one[0]))], [y, want[0][1]], [x + width, Math.max(...want.map((one) => one[2]))], [y + height, want.at(-1)[3]]].every(([a, b]) => near(a, b))) fail('报给外面的是这几个字一共占的', { x, y, width, height }, want);
    let many = 0;
    for (let i = 0; i < 60; i += 1) {
      const from = (i * 7) % (all - 1), count = 1 + ((i * 11) % (all - from));
      $('wrap').style.width = `${150 + ((i * 37) % 300)}px`;
      await pick(p, from, count); same(`第 ${from} 个起 ${count} 个，宽 ${$('wrap').style.width}`, rows(p, from, count));
      many = Math.max(many, lines().length);
    }
    if (many < 4) fail('没试到跨很多行的', many);
    $('wrap').style.width = ''; await pick(p, 12, 14);
    scrollBy(0, 60); await frames(3); same('网页滚了', rows(p, 12, 14));
    p.style.fontSize = '19px'; await frames(3); same('字变大了', rows(p, 12, 14));
    // 脚本在前面加了字：只有一处的照样找得到；字没了描整样，回来了又描上
    p.prepend('先说：'); await wait(150); await frames(3); same('前面多了三个字', rows(p, 15, 14));
    const kept = p.innerHTML;
    p.textContent = '都换掉了'; await wait(150); await frames(3); whole('字没了');
    p.innerHTML = kept; await wait(150); await frames(3); same('又回来了', rows(p, 15, 14));
    await pick($('phrase'), 0, 1); tell({ kind: 'select', at: { n: nOf(p) } }); await frames(3); whole('改成说整段');
    // 会裁的一块里：滚出去的不画
    const inner = $('tall').querySelector('p'); inner.style.cssText = 'width:100px;margin-top:150px'; inner.textContent = '里面的第一段写长一点，也好折成几行来看看';
    await show($('scroller')); await pick(inner, 2, 14);
    for (const top of [0, 60, 175, 190, 0]) { $('scroller').scrollTop = top; await wait(60); await frames(3); same(`里面滚到 ${top}`, rows(inner, 2, 14, box($('scroller')))); }
    // 滚过去：到那几个字，不是到它的头；会滚的一块里也是
    const far = $('phrase').cloneNode(true); far.id = 'far'; far.style.width = '180px';
    far.prepend(...Array.from({ length: 60 }, () => [document.createTextNode('先占一行'), document.createElement('br')]).flat()); $('end').after(far);
    const room = document.createElement('div'); room.style.height = '400px'; far.after(room);
    for (const [el, count] of [[far, chars(far).length], [inner, chars(inner).length]]) {
      if (el === inner) { inner.style.cssText = 'width:60px;margin:0;font-size:40px;line-height:80px'; }
      const target = el === far ? { n: nOf(far), few: [count - 6, words(far, count - 6, 5)] } : { n: nOf(inner), few: [count - 5, words(inner, count - 5, 4)] };
      if (el === far) p.remove(); // 编号抄了一份，两个就认不出是哪个
      scrollTo(0, 0); $('scroller').scrollTop = 0; await wait(60);
      tell({ kind: 'select', at: target }); await frames(3); says.length = 0; tell({ kind: 'reveal', id: 1, at: target, top: 50, bottom: 200 }); await wait(80); await frames(2);
      const [first] = rows(el, target.few[0], target.few[1].length);
      const order = says.map((one) => one.kind).filter((kind) => /^(?:where|revealed)$/.test(kind)); if (order[0] !== 'where') fail('说滚好了以前，先说现在在哪', order);
      if (heardOf('revealed')[0]?.ok !== true || !first || first[1] < 50 || first[3] > innerHeight - 200) fail(`滚过去：${el.id || '会滚的一块'}`, says, first, innerHeight);
      if (el === far) { far.remove(); $('wrap').append(p); room.remove(); }
    }
    // 标记在这几个字的右上角
    tell({ kind: 'select', at: null });
    await show(p); tell({ kind: 'marks', marks: [{ id: 'w', at: { n: nOf(p), few: [15, words(p, 15, 3)] }, look: 'mark', text: '1' }] }); await frames(4);
    const mark = window.__root.querySelector('.mark'), at = rows(p, 15, 3), right = Math.max(...at.map((one) => one[2]));
    if (mark.hidden || mark.querySelector('i') || box(mark).x > right + 24 || box(mark).x + box(mark).width < right || Math.abs(mid(mark)[1] - at[0][1]) > 24) fail('标记贴着这几个字', box(mark), at);
    tell({ kind: 'marks', marks: [] });
    // 网页改写了量字的办法：描整样，手照样干活
    const range = Range.prototype.getClientRects; Range.prototype.getClientRects = () => { throw new Error('网页改过的'); };
    await pick(p, 15, 14); whole('量不了');
    Range.prototype.getClientRects = range;
    await pick(p, 15, 13); same('量得了', rows(p, 15, 13));
    return `最多 ${many} 行`;
  };

  all['点在圈里'] = async (fail) => {
    // 指着的几处刚换了样子（刚加上的那处变成平常的）、又多了一处，一帧都还没画，手就抬起来了：照样认得出点的是最里头那一处
    tell({ kind: 'skin', css: `${SKIN}.ring.few{outline:none}` });
    tell({ kind: 'add', name: 'few', code: window.__few });
    tell({ kind: 'point', on: true, many: true });
    const p = $('phrase');
    const few = { n: nOf(p), few: [15, [...p.textContent].filter((one) => one.trim()).slice(15, 35).join('')] };
    const mark = (id, at, tone) => ({ id, at, look: 'ring', tone });
    await show(p);
    tell({ kind: 'marks', marks: [mark('few', few, 'multi fresh')] });
    await frames(6);
    const row = window.__root.querySelectorAll('.ring[data-id=few]>i')[1];
    if (!row) return fail('几个字没有折行', window.__root.innerHTML.slice(-400));
    const { x, y, width, height } = box(row);
    for (const [want, next] of [['few', [mark('few', few, 'multi'), mark('whole', { n: nOf(p) }, 'multi fresh')]], ['whole', [mark('whole', { n: nOf(p) }, 'multi')]]]) {
      says.length = 0;
      window.__test.up = () => { window.__test.up = null; tell({ kind: 'marks', marks: next }); };
      if (want === 'whole') { window.__test.up(); await frames(6); } // 几个字去掉以后，再点才是整段
      await act({ type: 'click', x: x + width / 2, y: y + height / 2 });
      await until(() => heardOf('mark')[0] ?? heardOf('pointed')[0], 1000);
      if (heardOf('pointed').map(({ on, at }) => `${on[0]} ${at.n}`).join() !== `${want} ${nOf(p)}` || heardOf('mark').length > 0) fail(`点在字上，该去掉的是 ${want}`, says);
      await frames(4);
    }
    tell({ kind: 'marks', marks: [] }); tell({ kind: 'point', on: false });
  };

  all['连着指'] = async (fail) => {
    tell({ kind: 'skin', css: SKIN });
    scrollTo(0, 0); await frames(2);
    says.length = 0; heard.length = 0;
    tell({ kind: 'point', on: true });
    for (const id of ['join', 'signup', 'login']) { const { x, y, height } = box($(id)); await act({ type: 'click', x: x + 6, y: y + height / 2 }); await until(() => heardOf('pointed').at(-1)?.at.n === nOf($(id)), 600); }
    if (heardOf('pointed').map(({ at }) => at.n).join() !== ['join', 'signup', 'login'].map((id) => nOf($(id))).join() || heard.length > 0) fail('连着指三处', says, heard);
    await act({ type: 'key', key: 'Escape' }); await until(() => heardOf('point-end')[0]);
    await act({ type: 'click', x: box($('join')).x + 6, y: box($('join')).y + 6 }); await until(() => heardOf('pointed').length === 4, 600);
    if (heardOf('point-end').length !== 1 || heardOf('pointed').length !== 4) fail('Escape 只报一声，停不停外面定', says);
    // 外面说手上只选着哪一处，才从它的字上拖着选字；别的都是框一片
    const only = (el) => tell({ kind: 'marks', marks: el ? [{ id: 'one', at: { n: nOf(el) }, look: 'ring', tone: 'held near only' }] : [] });
    tell({ kind: 'point', on: false }); await wait(60);
    await show($('sheet')); $('field').focus(); heard.length = 0; says.length = 0;
    tell({ kind: 'point', on: true });
    const span = (el, a, b) => { const range = document.createRange(); range.setStart(el.firstChild, a); range.setEnd(el.firstChild, b); return range.getBoundingClientRect(); };
    const sweep = (box) => act({ type: 'drag', x: box.left + 1, y: box.top + box.height / 2, toX: box.right - 1, toY: box.top + box.height / 2 });
    const first = async (el) => { const { left, top, height } = span(el, 0, 1); await act({ type: 'click', x: left + 2, y: top + height / 2 }); await until(() => heardOf('pointed').at(-1)?.at?.n === nOf(el), 600); await wait(80); only(el); says.length = 0; };
    await sweep(span($('words'), 3, 8)); await until(() => heardOf('area')[0], 600); await wait(80);
    if (heardOf('area').length !== 1 || heardOf('words').length > 0 || !getSelection().isCollapsed) fail('没点中过就拖：框一片', says);
    // 大网页上描圈慢：框照样跟手，手停下以后圈补到最后的框，松手就都收走
    const rows = document.body.appendChild(document.createElement('table'));
    rows.innerHTML = '<tr><td>甲</td><td>乙</td><td>丙</td></tr>'.repeat(1500); await frames(2);
    const drawn = (kind) => [...window.__root.querySelectorAll(`.${kind}`)].map(box);
    const at = box($('words')); const [left, top] = [Math.max(1, at.x - 8), at.y - 6];
    says.length = 0; await act({ type: 'down', x: left, y: top });
    for (const [toX, toY] of [[at.x + at.width - 4, at.y + at.height + 6], [left + 30, top + 10], [at.x + at.width + 6, at.y + at.height + 6]]) {
      await act({ type: 'move', x: toX, y: toY }); await frames(1);
      const [one, ...more] = drawn('band');
      if (!one || more.length > 0 || !near(one.x + one.width, toX, 1) || !near(one.y + one.height, toY, 1)) fail('框没跟到手上', one, [toX, toY]);
    }
    await until(() => drawn('framed').length > 0, 3000);
    if (!drawn('framed').some((one) => near(one.y, at.y - 4, 1.5) && near(one.height, at.height + 8, 2))) fail('停下以后没把圈补上', drawn('framed'), at);
    await act({ type: 'move', x: left + 6, y: top + 5 }); await until(() => drawn('framed').length === 0, 3000);
    if (drawn('framed').length > 0) fail('框缩回来，圈没去掉', drawn('framed'));
    await act({ type: 'up', x: left + 6, y: top + 5 }); await until(() => heardOf('area')[0], 3000);
    if (heardOf('area').length !== 1 || heardOf('area')[0].at.length > 0 || drawn('band').length > 0) fail('松手', says, drawn('band'));
    rows.remove(); await frames(2);
    await first($('words'));
    await sweep(span($('words'), 3, 8)); await until(() => heardOf('words')[0], 600); await wait(300);
    const got = heardOf('words');
    if (got.length !== 1 || got[0].text !== $('words').firstChild.data.slice(3, 8) || got[0].at.n !== nOf($('words')) || heardOf('pointed').length > 0) fail('拖过字', says);
    if (heard.length > 0 || document.activeElement !== $('field')) fail('选字时网页收到了、焦点丢了', heard, document.activeElement.localName);
    await first($('inlink')); await sweep(span($('inlink'), 0, 3)); await until(() => heardOf('words').at(-1)?.at, 600); await wait(80);
    if (heardOf('words').at(-1)?.text !== '一个链' || heardOf('pointed').length > 0 || heard.length > 0) fail('拖过链接里的字', says, heard);
    // 放下了：同一段字上又是框一片
    only(null); getSelection().removeAllRanges(); await wait(300); says.length = 0;
    await sweep(span($('words'), 3, 8)); await until(() => heardOf('area')[0], 600); await wait(80);
    if (heardOf('area').length !== 1 || heardOf('words').length > 0) fail('放下以后再拖：框一片', says);
    // 拖着框的时候开始、退出多选：这一下作废，框收掉，松手什么都不报
    for (const many of [true, false]) {
      const { left: x1, top: y1 } = span($('words'), 3, 4);
      says.length = 0; await act({ type: 'down', x: x1, y: y1 }); await act({ type: 'move', x: x1 + 200, y: y1 + 60 }); await frames(2);
      if (drawn('band').length !== 1) fail('先拖出一个框', drawn('band'));
      tell({ kind: 'point', on: true, many });
      if (drawn('band').length > 0) fail('框没收掉', many);
      await act({ type: 'move', x: x1 + 210, y: y1 + 66 }); await act({ type: 'up', x: x1 + 210, y: y1 + 66 }); await wait(80);
      if (heardOf('area').length + heardOf('pointed').length + heardOf('words').length > 0) fail('多选换了，松手还报', many, says);
    }
    await first($('words')); await sweep(span($('words'), 3, 8)); await until(() => heardOf('words')[0]?.at, 600);
    // 再点一样东西：选着的字先放下
    says.length = 0; const [x, y] = mid($('field')); await act({ type: 'click', x, y }); await until(() => heardOf('pointed')[0], 600); await wait(250);
    if (says.map(({ kind, at }) => `${kind}${at ? '' : '-'}`).filter((one) => one !== 'where-').join() !== 'words-,pointed' || !getSelection().isCollapsed) fail('选着字再点', says);
    // 从空处拖起来：不是选字，也不是点了一下
    says.length = 0; await act({ type: 'drag', x: 40, y: y + 40, toX: 300, toY: y - 20 }); await wait(250);
    if (heardOf('pointed').length > 0 || heardOf('words').length > 0) fail('从空处拖', says);
    // 点在自己画的标记上：报标记，不是指它底下的
    tell({ kind: 'marks', marks: [{ id: 'k', at: { n: nOf($('words')), spot: [0.5, 0.5] }, look: 'mark', text: '1' }] }); await frames(3);
    says.length = 0; const [mx, my] = mid(window.__root.querySelector('.mark')); await act({ type: 'click', x: mx, y: my }); await until(() => heardOf('mark')[0], 600);
    if (heardOf('mark')[0]?.id !== 'k' || heardOf('pointed').length > 0) fail('指的时候点标记', says);
    if (!near(mx, box($('words')).x + (heardOf('mark')[0].rect.width) / 2, 3)) fail('标记画在那一点上', mx);
    tell({ kind: 'point', on: false }); await wait(60);
    // 用网页的时候，人按了一下
    const press = async (px, py) => { says.length = 0; heard.length = 0; await act({ type: 'click', x: px, y: py }); await wait(80); return heardOf('pressed').length; };
    if (await press(x, y) !== 0) fail('没说要听就不报');
    tell({ kind: 'listen', words: false, press: true });
    if (await press(x, y) !== 1 || heard.filter(([type]) => type === 'click').length !== 1 || JSON.stringify(heardOf('pressed')[0]) !== JSON.stringify({ kind: 'pressed', at: [x, y] })) fail('按了网页一下', says, heard);
    says.length = 0; $('join').click(); $('join').dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, isPrimary: true, pointerType: 'mouse' })); await wait(50);
    if (heardOf('pressed').length > 0) fail('网页自己发的不算');
    if (await press(mx, my) !== 0 || heardOf('mark').length !== 1) fail('点标记不算按网页', says);
    tell({ kind: 'marks', marks: [] });
    return '';
  };
}
