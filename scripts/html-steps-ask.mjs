// 「请助手做」在网页上（vendor 的 html-editor：ask.ts；卡片、小条是 editor-kit 的）：真的模块，助手那一头照工具接口自己调。由 harness-html.mjs 跑。
import assert from 'node:assert/strict';
import { askReads, CARD, SMALL } from './ask-rig.mjs';
import { talking } from './html-talking.mjs';
import { itemsIn } from './start-rig.mjs';

const ART = '<svg class="art" width="160" height="90" viewBox="0 0 160 90"><rect width="160" height="90" fill="#cfe3d4"/><circle cx="80" cy="45" r="24" fill="#2f6f4f"/></svg>';

export function steps(h) {
  const { run, inside, until, click, sleep, IOS, DESK } = h;
  const { store, POINT, WORDS, picked, pointAt, choose, field } = talking(h);
  const shot = (name) => h.shot(`请助手做-${IOS ? 'iPhone' : 'Mac'}-${name}`);
  const { has, about, written, rows, words, lit, strip } = askReads(h.each, until);
  const button = '.ca-chrome [data-id="ask"]';
  /** 说的是这一样了。 */
  const says = (name, card = CARD) => until(`说的是「${name}」`, async () => { const got = await about(card); if (got !== name) throw new Error(String(got)); return true; });
  const open = async () => {
    await click(button);
    await until('卡片开了', () => has(CARD));
    await sleep(450); // 刚出来的那 0.4 秒不认点按
  };
  const word = (id) => click(`${CARD} [data-word="${id}"]`);
  const outer = async () => { await sleep(100); await click(`${CARD} [data-do="outer"]`); };
  /** 交出去：回答这一条的编号。 */
  async function send(card = CARD) {
    const before = h.told.length;
    await click(`${card} button`, '发给助手');
    await until('会话收到了', () => h.told.length > before);
    const [item] = itemsIn(h.told.at(-1)[1]);
    assert.ok(item, h.told.at(-1)[1]);
    return item;
  }
  const act = (which) => click(`.ask-strip [data-act=${which}]`);
  /** 露着没被卡片盖住：选中的那一处的下沿在卡片上面。点的是空处时，说的是那一点（画着一个圆点），量它。 */
  const uncovered = () => until('说着的那一处露在卡片上面', async () => {
    const [top, at] = await Promise.all([
      run(`Math.min(...[...document.querySelectorAll('.ca-chrome .cc-near:not([hidden])')].map((n) => n.getBoundingClientRect().top))`),
      run(`(() => { const p = ${DESK}.page.selected(); return p && { y: p.y, bottom: p.spot ? p.spot.y + 6 : p.y + p.height }; })()`),
    ]);
    if (!at || !(top > 0)) throw new Error(JSON.stringify({ top, at }));
    if (at.bottom > top + 1) throw new Error(`下沿 ${at.bottom}，卡片从 ${top} 起`);
    return true;
  });
  const pictured = () => h.samplePage({ cards: [['两天一夜', `营地、晚餐和篝火</p>${ART}<p>营地`], ['只待一天', '午餐和一段步道'], ['带上孩子', '帐篷、手工和星星']] });

  return [
    {
      id: 'ask-card', title: '请助手做：整页开；指一处卡片跟着换；大一圈一路到整页，写的话跟着走；交出去，小条做完能回到这条之前',
      async run() {
        const name = await h.open(pictured());
        await open();
        await says('整页');
        assert.deepEqual(await rows(), ['layout', 'color', 'check']);
        assert.deepEqual(await h.each(`${CARD} .ask-big button`, '(n) => n.dataset.do'), ['see', 'dials']);
        await shot('整页');
        // 卡片开着就是在指：不用先去点「指一处」，那颗跟着亮（手机上它在卡片底下）。
        await until('开着就在指', async () => (await picked()).on);
        if (!IOS) await until('「指一处」亮着', async () => (await h.each(POINT, '(n) => n.getAttribute("aria-pressed")'))[0] === 'true');
        await choose('.card h3', 0, WORDS);
        await says('字「两天一夜」');
        assert.deepEqual(await rows(), ['line']);
        assert.equal(await has('.ca-chrome [data-id="bigger"]'), false, '卡片开着，贴着那一处的条收着');
        await shot('字');
        await outer();
        await says('一块「两天一夜」');
        assert.deepEqual(await rows(), ['layout', 'text']);
        await word('layout.more');
        await until('写进去了', async () => (await written()) === '照样子再来一个。');
        assert.deepEqual(await lit(), ['layout.more']);
        if (IOS) await uncovered();
        await shot('一块');
        await outer();
        await until('换成了外面那一块', async () => (await written()) === '照样子再来一个。' && (await words()).includes('layout.fit'));
        await outer();
        await says('整页');
        assert.equal(await written(), '照样子再来一个。', '话跟着走');
        assert.equal(await has(`${CARD} [data-do="outer"]`), false);
        // 手上点另一样：换过去，话带着。
        await sleep(600); // 手机上卡片高矮变了，页面跟着挪：停稳了再点
        await choose('#cta', 0);
        await says('按钮「立即报名」');
        assert.deepEqual(await rows(), ['line']);
        await shot('按钮');
        await choose('.card .art', 0);
        await says('图片');
        assert.deepEqual(await words(), []);
        await shot('图片');
        await choose('.card', 0, { fx: 0.5, fy: 0.93 });
        await says('一块「两天一夜」');
        assert.equal(await written(), '照样子再来一个。');
        const item = await send();
        await until('卡片收了', async () => !(await has(CARD)));
        assert.deepEqual(await picked(), { on: false, picked: null }, '收起来回到打开之前：不指了，手上也放下');
        const { thread } = await h.artifact('threads', { file: name, thread: item });
        assert.match(thread.messages.at(-1).pluginNote ?? '', /版面·照样再来一个：做法见技能 html 的 references\/asks\.md「版面」/, JSON.stringify(thread).slice(0, 600));
        await strip('waits').catch(() => strip('doing'));
        await shot('交出去');
        for (let from = 1; from;) from = (await h.tool('read', { file: name, from })).next;
        const done = await h.tool('write', { file: name, item, edits: [{ old: '<h3>两天一夜</h3>', new: '<h3>两天一夜（热门）</h3>' }] });
        assert.equal(done.written, true, JSON.stringify(done).slice(0, 400));
        await h.artifact('reply', { file: name, thread: item, result: 'done', text: '在后面加了一张。' });
        h.turns.end();
        assert.match(await strip('done'), /在后面加了一张。.*回到这条之前/);
        await shot('做完了');
        await act('back');
        await until('在看之前那一版，小条收着', async () => (await run(`${DESK}.old.get().n`)) !== null && !(await has('.ask-strip')), 15_000);
        await run(`(${DESK}.old.now(), true)`);
        await until('回来还在', () => has('.ask-strip[data-state=done]'));
      },
    },
    {
      id: 'ask-small', title: '说一句的框上有「请助手做」：点了换成底边那张，话带着；关了以后话还在框里',
      async run() {
        await h.open();
        await pointAt();
        await choose('.card', 0, { fx: 0.5, fy: 0.9 });
        await click('button', '说一句');
        await until('小的那张开了', () => has(SMALL));
        await says('一块「两天一夜」', SMALL).catch(async () => assert.ok(await has(`${SMALL} .ask-head`)));
        await until('框里有光标', async () => (await field()) === '');
        await h.type('靠左一点');
        await until('字写进去了', async () => (await written(SMALL)) === '靠左一点');
        await shot('说一句');
        await sleep(400);
        await click(`${SMALL} [data-do="more"]`);
        await until('换成大的', () => has(CARD));
        await says('一块「两天一夜」');
        assert.equal(await written(), '靠左一点');
        assert.equal(await has(SMALL), false);
        await sleep(450);
        await click(`${CARD} [data-do="shut"]`);
        await until('收了', async () => !(await has(CARD)));
        assert.equal((await picked()).on, true);
        await until('选着的还在，条回来了', () => has('.ca-chrome [data-id="again"]'));
        await click('button', '说一句');
        await until('话还在', async () => (await written(SMALL)) === '靠左一点');
      },
    },
    {
      id: 'ask-hands', title: '卡片开着时关掉「指一处」、整套收起：只是不再挑，说的还是那一处，话不动，网页里的按钮点得动；再指上接着换',
      async run() {
        await h.open();
        await open();
        // 手机上卡片开着，底下那一排收着：这两颗都按不到。
        const seen = (one) => run(`(document.querySelector(${JSON.stringify(one)})?.getClientRects().length ?? 0) > 0`);
        if (IOS) return void assert.deepEqual([await seen(POINT), await seen('.ca-chrome [data-id="tuck"]')], [false, false]);
        await choose('.card', 0, { fx: 0.5, fy: 0.9 });
        await says('一块「两天一夜」');
        await word('layout.more');
        await until('写进去了', async () => (await written()) === '照样子再来一个。');
        await inside("(document.querySelector('#cta').addEventListener('click', (event) => { event.preventDefault(); window.__hit = (window.__hit ?? 0) + 1; }), true)");
        const kept = async (what, hits) => {
          await until(`${what}：不指了`, async () => !(await picked()).on);
          await sleep(400);
          await h.touch('#cta');
          await until(`${what}：点的归网页`, async () => (await inside('window.__hit')) === hits);
          await sleep(300);
          assert.deepEqual([await about(), await written()], ['一块「两天一夜」', '照样子再来一个。'], what);
        };
        await click(POINT);
        await kept('关掉「指一处」', 1);
        await shot('不再挑');
        await pointAt();
        await says('一块「两天一夜」');
        await click('.ca-chrome [data-id="tuck"]');
        await kept('整套收起', 2);
        await shot('整套收起');
        await click('.ca-chrome [data-id="show"]');
        await until('「指一处」回来了', () => seen(POINT));
        await sleep(400);
        await pointAt();
        await choose('#cta', 0);
        await says('按钮「立即报名」');
        assert.equal(await written(), '照样子再来一个。', '话跟着走');
      },
    },
    {
      id: 'ask-withdraw', title: '交出去又撤回：话和词回到卡片里，说的还是那一处',
      async run() {
        await h.open();
        await pointAt();
        await choose('#cta', 0);
        await open();
        await says('按钮「立即报名」');
        await word('line.short');
        await until('写进去了', async () => (await written()) === '说短一点。');
        await send();
        await until('卡片收了', async () => !(await has(CARD)));
        await until('小条上能撤回', () => has('.ask-strip [data-act=withdraw]'));
        await sleep(500);
        await act('withdraw');
        await until('卡片又开了', () => has(CARD));
        await says('按钮「立即报名」');
        assert.deepEqual([await written(), await lit()], ['说短一点。', ['line.short']]);
        await until('那一条收回了', async () => (await run(`${store}.threads.length`)) === 0);
      },
    },
    {
      id: 'ask-point', title: '只指出来的：小条上「看第一处」，画面上紫框；点开能点答法',
      async run() {
        const name = await h.open();
        await open();
        await word('check.faint');
        const item = await send();
        await h.artifact('point', { file: name, at: '名额二十个', say: '字色偏浅', choices: ['加深', '就这样'], item });
        await h.artifact('reply', { file: name, thread: item, result: 'done', text: '看不清的有一处。' });
        h.turns.end();
        assert.match(await strip('done'), /看不清的有一处。.*看第一处/);
        await until('画面上有紫框', () => has('.ask-see'));
        await h.spotOf('#join p');
        await sleep(400);
        await shot('指出来的');
        await sleep(500);
        await act('see');
        await until('气泡开了，带着答法', () => has('[data-comment-card] button'));
        await sleep(450);
        await shot('去看');
        const before = h.told.length;
        await click('[data-comment-card] button', '加深');
        await until('答法交给了会话', () => h.told.length > before);
      },
    },
    {
      id: 'ask-open', title: '助手另给了一份新文件：小条上「打开」',
      async run() {
        const name = await h.open();
        await open();
        await word('color.dark');
        await send();
        const [item] = itemsIn(h.told.at(-1)[1]);
        const next = `深色-${name}`;
        const made = h.samplePage({ title: '深色的那一份' });
        await h.write(next, made);
        await h.artifact('reply', { file: name, thread: item, result: 'done', text: `另给了一份 [深色版](${encodeURIComponent(next)})。` });
        h.turns.end();
        await strip('done');
        await until('有「打开」', () => has('.ask-strip [data-act=open]'));
        await sleep(500);
        await act('open');
        await until('换到了那一份', () => run(`${DESK}?.page.file().text === ${JSON.stringify(made)}`), 20_000);
      },
    },
    {
      id: 'ask-shots', title: '每一类开着卡片各拍一张；在下面的那一处不被卡片盖住',
      async run() {
        await h.open(pictured());
        await pointAt();
        await choose('#map', 0);
        await open();
        await says('链接「怎么去」');
        if (IOS) await uncovered();
        await shot('链接在下面');
        // 手机上这一节的空白处在卡片底下：人是先滚上来再点，台子滚到正中，让它的正中高一点。
        if (IOS) await inside(`document.querySelector('#join').style.scrollMarginBottom = '420px'`);
        await choose('#join', 0, { fx: 0.9, fy: 0.9 });
        await says('「报名」这一节的空白处');
        if (IOS) await uncovered();
        await shot('最挤的一块');
        await inside('scrollTo(0, 0)');
        await run(`(${DESK}.pointing.drop(), true)`);
        await says('整页');
        await shot('整页-指着时');
      },
    },
  ];
}
