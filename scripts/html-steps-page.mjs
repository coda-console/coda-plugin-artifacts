// 网页编辑器的骨架：打开、在跑、改了文件跟着变、关掉收干净。由 harness-html.mjs 跑。
import assert from 'node:assert/strict';
import { talking } from './html-talking.mjs';

export function steps(h) {
  const { run, inside, until, DESK, IOS } = h;
  return [
    {
      id: 'open', title: '打开一份网页：真的在跑、占满整页，外框挂上，名字是网页的 <title>',
      async run() {
        await h.open();
        assert.equal(await inside('document.querySelectorAll("#list li").length'), 3, '网页的脚本跑过');
        assert.deepEqual(await inside('[innerWidth, innerHeight]'), [h.width, h.height], '占满');
        const name = await until('外框上的名字', () => run("document.querySelector('.ca-chrome .cc-tl')?.textContent"));
        assert.match(name, /周末露营/);
        assert.equal(await run("Boolean(document.querySelector('.ca-chrome [data-id=\"point\"]')?.getClientRects().length)"), true, '指一处那一颗在');
        await h.touch('#cta');
        await until('平时点网页就是在用它', async () => (await inside("document.getElementById('cta').textContent")) === '已经报名');
        await h.shot('打开');
      },
    },
    {
      id: 'follow', title: '文件变了画面跟着变：改几个字当场换，点过的、滚到哪都在；换了结构就整页重来',
      async run() {
        const text = h.samplePage();
        const name = await h.open(text);
        await inside("void (window.mine = 1, document.getElementById('join').scrollIntoView({ behavior: 'instant' }))");
        await h.agent(name, '周末去露营', '这个周末去露营');
        await h.showing(text.replace('周末去露营', '这个周末去露营'));
        assert.deepEqual(await inside("[document.querySelector('h1').textContent, window.mine, scrollY > 0]"), ['这个周末去露营', 1, true]);
        const more = h.samplePage({ title: '这个周末去露营', more: '<p id="new">新的一段</p>' });
        await h.write(name, more);
        await h.showing(more);
        assert.deepEqual(await inside("[document.getElementById('new').textContent, window.mine ?? null]"), ['新的一段', null]);
      },
    },
    {
      id: 'close', title: '换一份再换回来：上一份的框、连接都收掉，不留东西',
      async run() {
        const text = h.samplePage({ title: '甲' });
        const [one, two] = [await h.open(text), await h.open(h.samplePage({ title: '乙' }))];
        const left = () => run("[document.querySelectorAll('iframe').length, document.querySelectorAll('.hp-page').length, document.querySelectorAll('.ca-chrome').length]");
        assert.deepEqual(await left(), [1, 1, 1]);
        assert.equal(await inside("document.querySelector('h1').textContent"), '乙');
        for (const name of [one, two, one]) await h.go(name);
        assert.deepEqual(await left(), [1, 1, 1]);
        assert.equal(await inside("document.querySelector('h1').textContent"), '甲');
        await h.write(two, h.samplePage({ title: '丙' }));
        await h.sleep(300);
        assert.equal(await run(`${DESK}.page.file().text === ${JSON.stringify(text)}`), true, '换走的那一份变了，不碰现在这一份');
      },
    },
    {
      id: 'outside', title: '网上的链接交给系统的浏览器；老客户端画静态的样子',
      async run() {
        await h.open();
        const before = h.net.opened.length;
        await h.touch('#map');
        await until('交出去了', () => h.net.opened.length > before);
        assert.equal(h.net.opened.at(-1), 'https://example.com/map');
        h.net.frames = 'update';
        await h.visit('first.html', { wait: false });
        await until('说得出要更新', async () => (await h.state())?.how === 'update');
        await until('静态的样子', () => run("[...document.querySelector('.hp-page').querySelectorAll('*')].some((node) => node.shadowRoot?.textContent.includes('周末去露营'))"));
        assert.equal(await run("document.querySelectorAll('iframe').length"), 0);
        h.net.frames = 'yes';
        await h.visit('first.html');
      },
    },
    {
      id: 'tuck', title: 'Mac：整套一起收、从细条一起回来，网页一动不动；人收的记着，换一份、重新打开还收着；往下滚、点进输入框自己让开，不记；在指的时候左上、右上让开，这时收起就是放下；⌘\\ 焦点在网页里也管用',
      async run() {
        const talk = talking(h);
        const shows = async () => (await run("['.cc-tl', '.cc-tr', '.cc-bar', '[data-id=\"show\"]'].map((one) => { const node = document.querySelector('.ca-chrome ' + one); return node && node.getClientRects().length > 0 && getComputedStyle(node).visibility !== 'hidden' ? 1 : 0; })")).join('');
        const [ALL, AWAY, ASIDE] = ['1110', '0001', '0010'];
        const sees = (what, want) => until(`${what}（${want}）`, async () => (await shows()) === want, 2500);
        const stays = async (what, want) => { await h.sleep(500); assert.equal(await shows(), want, what); };
        const pointing = () => run(`${DESK}.pointing.get().on`);
        const wheel = async (by) => { await h.act({ type: 'wheel', x: 200, y: 420, by }); await h.sleep(350); };
        const slash = () => h.act({ type: 'key', key: '\\', meta: true });
        const more = '<p><input id="who" placeholder="名字"></p><div style="height:1200px">长长的一段</div>';
        const name = await h.open(h.samplePage({ more }));
        if (IOS) return void assert.equal((await shows())[3], '0', 'iPhone 上没有细条');
        await sees('刚打开', ALL);
        await talk.pointAt();
        await talk.choose('h1', 0, talk.WORDS);
        await talk.say('看看标题');
        const [one] = await talk.saved(1);
        await h.click(talk.POINT);
        await sees('不指了', ALL);
        const size = async () => JSON.stringify([await inside('[innerWidth, innerHeight, scrollY]'), await run("(({ x, y, width, height }) => [x, y, width, height])(document.querySelector('.hp-page').getBoundingClientRect())")]);
        const before = await size();
        await h.click('.ca-chrome [data-id="tuck"]');
        await sees('一起收', AWAY);
        await h.sleep(300);
        assert.equal(await size(), before, '网页没动');
        await h.shot('整套收着');
        await h.sleep(500); // 记到模块里是发出去就不等的
        await h.open(h.samplePage({ title: '另一份' }));
        await sees('换了一份还收着', AWAY);
        await h.visit(name);
        await sees('重新打开还收着', AWAY);
        // 收着时助手回了一句：细条那里说
        await h.sleep(1800); // 打开后头一阵的数不算新的
        await h.artifact('reply', { file: name, thread: one.id, text: '看过了' });
        const news = () => run("(() => { const node = document.querySelector('.ca-chrome [data-id=\"news\"]'); return node && !node.hidden ? node.textContent : null; })()");
        await until('说助手回了一句', async () => (await news())?.includes('助手回了一句') === true);
        await h.click('.ca-chrome [data-id="news"]');
        await sees('点它整套回来', ALL);
        await until('打开的就是回了话的那一条', async () => (await talk.openId()) === one.id && /看过了/.test((await talk.card()).join()));
        await h.key('Escape');
        await until('放下那一条', async () => (await talk.openId()) === null);
        await h.sleep(300);
        await h.click('.ca-chrome [data-id="tuck"]');
        await sees('再收起', AWAY);
        await h.click('.ca-chrome [data-id="show"]');
        await sees('一起回来', ALL);
        await h.sleep(500);
        // 开始用网页：自己让开，不记
        await h.act({ type: 'move', x: 200, y: 420 });
        await wheel(30);
        await stays('才滚 30', ALL);
        await wheel(200);
        await sees('往下滚', AWAY);
        await inside('scrollTo(0, 0)');
        await stays('滚回顶上不自己回来', AWAY);
        await h.visit(name);
        await sees('自己让开的不记', ALL);
        await h.touch('#who');
        await sees('点进输入框', AWAY);
        // 焦点在网页里
        await slash();
        await sees('⌘\\ 放出来', ALL);
        await slash();
        await sees('⌘\\ 收', AWAY);
        await slash();
        await sees('再放出来', ALL);
        // 在指的时候
        await h.click('[data-id="point"]');
        await sees('在指', ASIDE);
        await wheel(200);
        await stays('在指的时候滚', ASIDE);
        await h.click('[data-id="point"]');
        await sees('放下，回到指之前', ALL);
        await h.click('[data-id="point"]');
        await sees('在指', ASIDE);
        await h.touch('.card p');
        await until('指中了', () => run(`Boolean(${DESK}.pointing.get().picked)`));
        await h.shot('在指，左上右上让开');
        await h.click('.ca-chrome [data-id="tuck"]');
        await sees('这时收起', AWAY);
        await until('指的放下了', async () => !(await pointing()));
        await h.click('.ca-chrome [data-id="show"]');
        await sees('回来，不在指', ALL);
        assert.equal(await pointing(), false);
        await h.sleep(500);
      },
    },
    {
      id: 'use', title: '开始用网页就告诉外框：往下滚过 48、点进输入框；改了文件、整页重来、滚过去看一处都不算；在指的时候说在指，不说开始用；⌘\\ 转出去；静态的样子也一样',
      async run() {
        const CHROME = 'window.__codaArtifacts.chrome';
        // 记下外框听到的几句，照样交给它
        const spy = () => run(`(() => { const chrome = ${CHROME}; window.__told = []; for (const name of ['swiped', 'aside']) { const own = chrome.motion[name]; chrome.motion[name] = (...all) => { window.__told.push([name, ...all].join(' ')); own?.(...all); }; } const own = chrome.toggleTucked; chrome.toggleTucked = () => { window.__told.push('tuck'); own?.(); }; })()`);
        const told = async () => (await run('window.__told.splice(0)')).join();
        const wheel = async (by) => { await h.act({ type: 'wheel', x: 200, y: 420, by }); await h.sleep(350); };
        const more = '<p><input id="who" placeholder="名字"></p><div style="height:1200px">长长的一段</div>';
        const name = await h.open(h.samplePage({ more }));
        await spy();
        await h.sleep(300);
        assert.equal(await told(), '', '打开时不说');
        if (IOS) { // 手指的归「away」那一步；在指照样说，外框自己不理
          await h.click('[data-id="point"]');
          await until('说在指', async () => (await told()) === 'aside true');
          await h.click('[data-id="point"]');
          return void await until('说放下了', async () => (await told()) === 'aside false');
        }
        await wheel(30);
        assert.equal(await told(), '', '才滚 30');
        await wheel(40);
        assert.match(await told(), /^swiped(?:,swiped)*$/, '一共过了 48');
        const at = () => inside('scrollY');
        const was = await at();
        await h.write(name, h.samplePage({ more: `${more}<section><h2>又一节</h2></section>` }));
        await until('整页重来了，滚到哪还在哪', async () => (await inside("document.body.textContent.includes('又一节')").catch(() => false)) && Math.abs((await at()) - was) < 2);
        await h.sleep(500);
        assert.equal(await told(), '', '整页重来不算');
        await inside('scrollTo(0, 0)');
        await h.touch('#who');
        await until('点进输入框', async () => (await told()) === 'swiped');
        await h.touch('#join', 0, { fx: 0.8, fy: 0.8 });
        await h.sleep(300);
        assert.equal(await told(), '', '点别处不算');
        await h.act({ type: 'key', key: '\\', meta: true });
        await until('⌘\\ 转出来', async () => (await told()) === 'tuck');
        await h.click('[data-id="point"]');
        await until('在指', async () => (await told()) === 'aside true');
        await wheel(200);
        assert.equal(await told(), '', '在指的时候滚，是在找要指的');
        await h.touch('h1');
        await until('指中了', () => run(`Boolean(${DESK}.pointing.get().picked)`));
        assert.equal(await told(), '', '指中了还在指');
        await h.click('[data-id="point"]');
        await until('放下', async () => (await told()) === 'aside false');
        h.net.frames = 'update';
        await h.visit(name, { wait: false });
        await until('静态的样子', () => run("[...document.querySelector('.hp-page').querySelectorAll('*')].some((node) => node.shadowRoot?.textContent.includes('周末去露营'))"));
        await spy();
        await wheel(30);
        assert.equal(await told(), '', '静态的，才滚 30');
        await wheel(60);
        assert.match(await told(), /^swiped(?:,swiped)*$/, '静态的样子上滚也算');
        h.net.frames = 'yes';
        await h.visit('first.html');
      },
    },
    {
      id: 'away', title: 'iPhone：划了四角就藏，停下来不回来；点空处才出来，点按钮、链接不出来；画布上停一秒才出来；在指的时候点按不拿来叫它们',
      async run() {
        if (!IOS) return '只有 iPhone 这样';
        const look = async () => (await run("['.cc-tl', '.cc-tr', '.cc-plus'].map((one) => { const node = document.querySelector('.ca-chrome ' + one); return !node || node.hidden ? null : getComputedStyle(node).opacity; })")).join();
        const gone = (what) => until(what, async () => (await look()) === '0,0,0', 1500);
        const back = (what) => until(what, async () => (await look()) === '1,1,1', 1500);
        const stay = async (what, ms = 1300) => { // 每一刻都还藏着
          for (const end = Date.now() + ms; Date.now() < end; await h.sleep(60)) assert.equal(await look(), '0,0,0', what);
        };
        const swipe = async (by = 160) => h.act({ type: 'pan', x: 200, y: 520, by });
        // 照网页自己的钟，一会儿没再滚：机器忙时，手抬起来的那一下和后面的滚动会晚到
        const still = () => inside('new Promise((done) => { let [y, at] = [scrollY, performance.now()]; const look = () => { const now = performance.now(); if (scrollY !== y) [y, at] = [scrollY, now]; if (now - at > 300) done(true); else requestAnimationFrame(look); }; look(); })');
        const away = async () => {
          await still(); // 上一下的惯性过去
          await swipe(60);
          await gone('划了就藏');
          await still();
        };
        const canvas = '<canvas id="game" width="300" height="200" style="display:block;background:#dde"></canvas><p id="stop">网页自己接管的一块</p><script>document.getElementById("stop").addEventListener("touchend", (event) => event.preventDefault())</script>';
        const name = await h.open(h.samplePage({ more: canvas }));
        await back('刚打开都看得见');
        await swipe();
        await gone('划了就藏');
        await stay('停下来不自己回来', 2000);
        await swipe(-400);
        await stay('滚回最顶上也不回来', 700);
        await h.shot('划了藏起来');
        await still();
        await h.touch('#join', 0, { fx: 0.8, fy: 0.8 });
        await back('点空处出来');
        await h.touch('#join', 0, { fx: 0.8, fy: 0.8 });
        await h.sleep(300);
        assert.equal(await look(), '1,1,1', '点空处只管出来，不管藏');
        await away();
        await h.touch('header p', 0, { fx: 0.1 });
        await back('一段字也是空处');
        for (const [what, selector] of [['按钮', '#cta'], ['链接', '#map']]) {
          await away();
          await h.touch(selector);
          await stay(`点${what}不出来`);
          await h.touch('#join', 0, { fx: 0.8, fy: 0.8 });
          await back('再点空处');
        }
        for (const [what, selector] of [['画布', '#game'], ['网页拦下来的一块', '#stop']]) {
          await away();
          for (let i = 0; i < 5; i += 1) {
            await h.touch(selector, 0, { fx: 0.2 + i * 0.15 });
            await stay(`${what}上连着点不闪`, 400);
          }
          await back(`${what}上停下来，过一秒出来`);
        }
        await away();
        await h.touch('#game');
        await h.sleep(500);
        await swipe(40);
        await stay('这一秒里又划了，不算');
        await still();
        await h.touch('footer', 0, { fx: 0.9 });
        await back('出来');
        // 在指：点按归指的那一处；划了照样让开，亮着的那一颗不藏
        await h.click('[data-id="point"]');
        await until('在指', () => run(`${DESK}.pointing.get().on`));
        await swipe(60);
        await until('左上、右上让开，指一处还在', async () => (await look()) === '0,0,1', 1500);
        await still();
        await h.touch('#join', 0, { fx: 0.8, fy: 0.8 });
        await until('指中了', () => run(`Boolean(${DESK}.pointing.get().picked)`));
        await h.sleep(1200);
        assert.equal(await look(), '0,0,1', '在指的时候点空处不出来');
        await h.click('[data-id="point"]');
        await back('不指了，一起回来');
        await away();
        const short = '<!doctype html><title>短的一页</title><body style="margin:0;height:300px;overflow:hidden">只有几个字</body>';
        await h.open(short);
        await back('换了文件都看得见');
        await swipe();
        await gone('不能滚的网页，划一下也藏');
        await h.go(name);
        await back('换回来');
      },
    },
    {
      id: 'still-away', title: 'iPhone：老客户端画静态样子的时候，也是划了藏、点空处出来、点链接不出来',
      async run() {
        if (!IOS) return '只有 iPhone 这样';
        const look = async () => run("getComputedStyle(document.querySelector('.ca-chrome .cc-tr')).opacity");
        await h.open();
        h.net.frames = 'update';
        await h.visit('first.html', { wait: false });
        const still = "[...document.querySelector('.hp-page').querySelectorAll('*')].find((node) => node.shadowRoot?.textContent.includes('周末去露营'))?.shadowRoot";
        await until('静态的样子', () => run(`Boolean(${still})`));
        const spot = (selector, fx = 0.5) => run(`(() => { const r = ${still}.querySelector(${JSON.stringify(selector)}).getBoundingClientRect(); return { x: r.x + r.width * ${fx}, y: r.y + r.height / 2 }; })()`);
        const box = `${still}.querySelector('ca-scroll')`;
        /** 惯性停了：照页面自己的钟，一阵没再滚。 */
        const calm = () => run(`new Promise((done) => { let [top, at] = [${box}.scrollTop, performance.now()]; const look = () => { const now = performance.now(); if (${box}.scrollTop !== top) [top, at] = [${box}.scrollTop, now]; if (now - at > 300) done(true); else requestAnimationFrame(look); }; look(); })`);
        const tap = async (selector) => { // 惯性有时滚得远，先带回眼前
          await run(`void ${still}.querySelector(${JSON.stringify(selector)}).scrollIntoView({ block: 'center' })`);
          await calm();
          await h.act({ type: 'click', ...(await spot(selector)) });
        };
        const swipe = async () => {
          await h.act({ type: 'pan', x: 200, y: 520, by: 60 });
          await until('划了就藏', async () => (await look()) === '0', 1500);
          await calm();
        };
        await swipe();
        await h.sleep(1200);
        assert.equal(await look(), '0', '停下来不回来');
        await tap('h1');
        await until('点空处出来', async () => (await look()) === '1', 1500);
        await swipe();
        await tap('#cta');
        await until('按钮在这里点不动，也是空处', async () => (await look()) === '1', 1500);
        await swipe();
        const before = h.net.opened.length;
        await tap('#map');
        await until('链接交出去了', () => h.net.opened.length > before);
        await h.sleep(500);
        assert.equal(await look(), '0', '点链接不出来');
        // 还在滚的时候按一下是刹车，不算点空处
        await run(`${box}.scrollTo(0, 0)`);
        const beside = await spot('h1');
        await run(`(() => { const box = ${box}; let left = 90; const go = () => { box.scrollTop += 1; if ((left -= 1) > 0) requestAnimationFrame(go); }; go(); })()`);
        await h.sleep(200);
        await h.act({ type: 'click', ...beside });
        await h.sleep(500);
        assert.equal(await look(), '0', '惯性没停时按一下不出来');
        await calm();
        await tap('h1');
        await until('停了再点就出来', async () => (await look()) === '1', 1500);
        h.net.frames = 'yes';
        await h.visit('first.html');
      },
    },
    {
      id: 'second', title: '两个窗口开着同一份：一边改了，两边都跟着变，各点各的',
      async run() {
        if (!h.second) return '系统的 WebKit 那个小程序一次只开一页，跳过';
        const text = h.samplePage();
        const name = await h.open(text);
        const other = await h.second(name);
        try {
          await other.touch('#cta');
          await until('那一边点到了', async () => (await other.inside("document.getElementById('cta').textContent")) === '已经报名');
          assert.equal(await inside("document.getElementById('cta').textContent"), '立即报名');
          await h.agent(name, '周末去露营', '这个周末去露营');
          for (const one of [h, other]) {
            await one.showing(text.replace('周末去露营', '这个周末去露营'));
            assert.equal(await one.inside("document.querySelector('h1').textContent"), '这个周末去露营');
          }
        } finally {
          await other.close();
        }
      },
    },
    {
      id: 'places', title: '那块地方变了大小、挪了：选中的那一处按新的位置再告诉一次',
      async run() {
        await h.open();
        const placeOf = (rect) => run(`(() => { const r = document.querySelector('.hp-page').getBoundingClientRect(); return [r.x, r.y]; })()`).then(([x, y]) => [rect.x - x, rect.y - y].map(Math.round));
        await run(`void (window.__seen = [], window.__off = ${DESK}.page.on('selected', (rect) => window.__seen.push(rect)), ${DESK}.page.select((shown) => ({ n: [...shown.text.slice(0, shown.text.indexOf('<h1')).matchAll(/<[a-z][^>]*>/g)].length })))`);
        const first = await until('说了在哪', () => run('window.__seen.at(-1) ?? null'));
        const [x, y] = await placeOf(first);
        await run("void (document.querySelector('.hp-page').style.width = '360px')");
        // 会说两次：地方一变就按原来的内容说一次，网页跟着重排了（标题的字号跟着宽度变）再说一次。排好了再比，两样在同一刻取。
        const next = await until('按新的位置再说', async () => {
          const tall = await inside("document.querySelector('h1').getBoundingClientRect().height");
          return run(`(() => { const one = window.__seen.at(-1); return one && Math.abs(one.x - ${first.x}) > 1 && Math.abs(one.height - ${tall}) < 1 ? [one, ${DESK}.page.selected()] : null; })()`);
        });
        assert.deepEqual(await placeOf(next[0]), [x, y], '在网页里没动');
        assert.deepEqual(next[1], next[0]);
        await run("void (window.__off(), document.querySelector('.hp-page').style.width = '')");
      },
    },
  ];
}
