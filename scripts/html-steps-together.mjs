// 几样状态撞在一起：正写着、正指着、有标记的时候，网页整页重来、文件被改、换文件、看旧版本、断线、另一个窗口。由 harness-html.mjs 跑。
import assert from 'node:assert/strict';
import { pageOf } from '../plugin/lib/html/page.mjs';
import { TALK } from './html-sample.mjs';
import { talking } from './html-talking.mjs';

/** 可重复的随机数。 */
const random = (seed) => () => {
  seed = (seed + 0x6d2b79f5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};
const DRAWN = '这是脚本画出来的，助手会照这几个字去找';
const UNSURE = '内容改过，可能是这一处';
const GONE = '原来那一处没了';

export function steps(h) {
  const { run, inside, until, click, sleep, DESK, IOS } = h;
  const { store, WORDS, POINT, picked, pointAt, choose, field, say, threads, saved, card, notes, pressMark, openId, marks, eye, list } = talking(h);
  const CARDS = [['两天一夜', '营地、晚餐和篝火'], ['只待一天', '午餐和一段步道'], ['带上孩子', '帐篷、手工和星星']];
  /** 光标在留话框的第几个字后面。 */
  const caret = () => run("(() => { let at = document.activeElement; while (at?.shadowRoot?.activeElement) at = at.shadowRoot.activeElement; return at?.tagName === 'TEXTAREA' ? at.selectionStart : null; })()");
  const whereDraft = () => run(`(({ draft }) => draft === null ? null : ${DESK}.comments.adapter.label(draft))(${store})`);
  const cardBox = () => h.each('[data-comment-card]', '(n) => { const r = n.getBoundingClientRect(); return { x: r.x, y: r.y, w: r.width, h: r.height }; }').then((all) => all[0] ?? null);
  const pointButton = () => h.each(POINT);

  return [
    {
      id: 'reload', title: '正写着话，网页整页重来：字、光标、气泡都在，还贴着那一处；接着写完，留在对的地方',
      async run() {
        const name = await h.open();
        await pointAt();
        await choose('.card h3', 1, WORDS);
        await say('这张写一句', null);
        await run("(() => { let at = document.activeElement; while (at.shadowRoot?.activeElement) at = at.shadowRoot.activeElement; at.setSelectionRange(4, 4); })()");
        const at = await caret();
        // 前面多一段、那张卡片前面多一张：结构变了，要整页重来。
        const text = h.samplePage({ title: '这个周末', cards: [['新的一张', '刚加的'], ...CARDS] });
        await inside('void (window.mine = 1)');
        await h.write(name, text);
        await h.showing(text);
        assert.equal(await inside('window.mine ?? null'), null, '真的重来了');
        assert.deepEqual([await field(), await caret(), await whereDraft()], ['这张写一句', at, '标题「只待一天」']);
        await until('气泡在', cardBox);
        const spot = await h.spotOf('.card h3', 2);
        // iPhone 上留话框停在底边，不跟着走。
        if (!IOS) await until('贴着那一处', async () => { const now = await cardBox(); return now && Math.min(Math.abs(now.y - spot.top - spot.height), Math.abs(spot.top - now.y - now.h), Math.abs(now.x - spot.left - spot.width)) < 60; });
        await h.type('话');
        await click('button', '先记下');
        const [one] = await saved(1);
        assert.deepEqual([one.text, one.where, one.sure], ['这张写一话句', '标题「只待一天」', 'exact']);
        assert.equal((await picked()).on, true, '还在指');
      },
    },
    {
      id: 'gone', title: '正写着，那一处被删了：话还在、交得出去，说「原来那一处没了」，不挂到长得一样的另一处；全部批注里看得到，页面上没有标记',
      async run() {
        const same = [['两天一夜', '一样的话'], ['只待一天', '一样的话'], ['带上孩子', '一样的话']];
        const name = await h.open(h.samplePage({ cards: same }));
        await pointAt();
        await choose('.card h3', 1, WORDS);
        await say('别删这张', null);
        const beside = await cardBox();
        const text = h.samplePage({ cards: [same[0], same[2]] });
        await h.write(name, text);
        await h.showing(text);
        await until('说没了', async () => (await notes()).join() === GONE);
        assert.equal(await field(), '别删这张');
        // 没了以后过一会儿才挪到边上（spot.ts 的 GONE_MS），停下了再点。
        if (!IOS) await until('留话框挪到右上', async () => (await h.each('[data-comment-note]', '(node) => node.getBoundingClientRect().top'))[0] < 200);
        await click('button', '发给助手');
        const [one] = await saved(1);
        assert.deepEqual([one.text, one.sure], ['别删这张', 'gone']);
        await sleep(200);
        assert.deepEqual(await marks(), []);
        await list();
        await until('那一行说没了', async () => /原来那一处没了/.test((await h.each('[data-comment-row]')).join()));
        await click('[data-comment-row]');
        await until('点得开', async () => (await openId()) === one.id && (await notes()).includes(GONE));
        await run(`void ${store}.setListOpen(false)`);
        // 选着的时候那一处没了：放下，不挪到别的上面。
        await run(`void ${store}.setActive(null)`);
        if (!(await picked()).on) await pointAt();
        await choose('.card h3', 1, WORDS);
        const left = h.samplePage({ cards: [same[0]] });
        await h.write(name, left);
        await until('放下了', async () => (await picked()).picked === null);
        assert.equal((await picked()).on, true);
      },
    },
    {
      id: 'anchors', title: '直接改文件，连着改：存下的锚换了，页面手里那份跟着换；新的锚还没到时，也不闪一下「原来那一处没了」',
      async run() {
        const cards = [['两天一夜', '营地、晚餐和篝火'], ['只待一天', '午餐和一段步道'], ['带上孩子', '帐篷、手工和星星']];
        const name = await h.open(h.samplePage({ cards }));
        await pointAt();
        await choose('.card h3', 1, WORDS);
        await say('短一点');
        const [one] = await saved(1);
        await run(`void ${store}.setActive(${JSON.stringify(one.id)})`);
        const anchor = async () => (await threads())[0].anchor;
        const sure = (text, at) => run(`${DESK}.page.tools.target(${text}, ${JSON.stringify(at)}).sure`);
        const FILE = `${DESK}.page.file().text`;
        let was = await anchor();
        // 每一步：上一步的锚在这一份里认不出，存下的换成了认得出的。
        for (const [n, card] of [['玩一整晚', '午餐和一段步道'], ['玩一整晚', '晚饭和一段山路'], ['河边露营', '晚饭和一段山路']].entries()) {
          const text = h.samplePage({ cards: cards.with(1, card) });
          const release = h.hold('/comments');
          await h.write(name, text);
          await h.showing(text);
          await sleep(300);
          if (n === 0) assert.equal(await sure(FILE, was), 'gone', '旧锚自己认不出了');
          assert.equal(await anchor(), was, '新的还没到');
          assert.ok(!(await notes()).includes(GONE), '不说没了');
          assert.equal((await marks()).length, 1, '标记还画着');
          release();
          await until('存下的换了，页面跟着换', async () => (await sure(FILE, was)) !== 'gone' || (await anchor()) !== was);
          was = await anchor();
          assert.notEqual(await sure(FILE, was), 'gone');
          assert.ok(!(await notes()).includes(GONE));
        }
        await until('描着换过名字的那一张', async () => {
          const [got, want] = [await run(`${DESK}.page.selected()`), await h.spotOf('.card h3', 1)];
          return got && Math.abs(got.y - want.top) < 3;
        });
      },
    },
    {
      id: 'beside', title: '旁边很像、编号还顺延的：删掉有批注的那一张，新的锚还没到时也不先画到隔壁；放回来标记跟着回来',
      async run() {
        const plan = (name, n) => `<section class="plan" id="plan-${n}"><h3>${name}</h3><p>${name}随时能退，按月付。</p><button id="buy-${n}">立即购买</button></section>`;
        const page = (...names) => `<!doctype html>\n<title>定价</title>\n<script>${TALK}</script>\n<body style="margin:0;padding:80px 24px">\n<h1>选一个方案</h1>\n${names.map((name, n) => plan(name, n + 1)).join('\n')}\n<footer>最后一行。</footer>\n</body>\n`;
        const all = page('一个人用的套餐', '三个人用的套餐', '五个人用的套餐');
        const name = await h.open(all);
        await pointAt();
        await choose('.plan h3', 1, WORDS);
        await say('改一下');
        const [one] = await saved(1);
        await until('标记画着', async () => (await marks()).length === 1);
        /** 标记画在源码里的哪几个标题上。 */
        const drawn = async (text) => (await run("(__rig.sent.marks?.marks ?? []).filter((one) => one.look === 'mark').map((one) => one.at.n)")).map((n) => pageOf(text).elements[n].words);
        // 前面插一张：标记跟着自己那一张走，不留在编号一样的上。删掉：标记收走。两样都先扣住新的锚。
        for (const [names, want] of [[['七个人用的套餐', '一个人用的套餐', '三个人用的套餐', '五个人用的套餐'], ['三个人用的套餐']], [['一个人用的套餐', '五个人用的套餐'], []]]) {
          const text = page(...names);
          const release = h.hold('/comments');
          await h.write(name, text);
          await h.showing(text);
          await sleep(300);
          assert.deepEqual(await drawn(text), want, '新的锚还没到');
          release();
          await sleep(300);
          assert.deepEqual(await drawn(text), want, '新的锚到了');
        }
        await h.write(name, all);
        await h.showing(all);
        await until('放回来，标记跟着回来', async () => (await drawn(all)).join() === '三个人用的套餐');
        assert.equal((await threads())[0].id, one.id);
      },
    },
    {
      id: 'unsure', title: '那一处改得认不太准：说「内容改过，可能是这一处」，标记画成空心的',
      async run() {
        const name = await h.open();
        await pointAt();
        await choose('.card p', 1, WORDS);
        await say('写清楚几公里');
        const [one] = await saved(1);
        await until('标记是实心的', async () => (await marks()).some(({ id, tone }) => id === one.id && !/unsure/.test(tone)));
        await h.write(name, h.samplePage({ cards: [CARDS[0], ['只待一天', '午餐和一段三公里的步道'], CARDS[2]] }));
        const [now] = await until('认不太准', async () => { const all = await threads(); return /^(?:likely|guess)$/.test(all[0].sure) && all; });
        assert.equal(now.where, '段落「午餐和一段三公里的步道」');
        await until('空心的', async () => (await marks()).some(({ id, tone }) => id === one.id && /unsure/.test(tone)));
        await h.running();
        await h.shot('可能是这一处');
        await pressMark('.card p', 1);
        await until('气泡里说一句', async () => (await notes()).join() === UNSURE);
      },
    },
    {
      id: 'switch', title: '正写着换了文件再换回来：字还在那一处，标记点开接着写；那边改过名字也认得',
      async run() {
        const name = await h.open();
        await pointAt();
        await choose('.card h3', 0, WORDS);
        await say('写到一半', null);
        // 起笔以后那张卡片的名字一点一点改掉了，手上一步一步跟着；换走再换回来，靠存着的那一份：照起笔时的认，已经认不出了。
        await h.agent(name, '两天一夜', '两天一夜，住帐篷');
        await until('第一步', async () => (await whereDraft()) === '标题「两天一夜，住帐篷」');
        await h.agent(name, '两天一夜，住帐篷', '一夜，住帐篷里');
        await until('跟着', async () => (await whereDraft()) === '标题「一夜，住帐篷里」');
        await h.open(h.samplePage({ title: '另一份' }));
        assert.deepEqual([(await picked()).on, await card(), await marks()], [false, [], []], '新的一份不带着上一份的');
        await h.go(name);
        assert.deepEqual([(await picked()).on, await field()], [false, null], '换回来是在用网页，不自己打开');
        await pointAt();
        await until('搁着的有标记', async () => (await marks()).map((one) => one.tone).join() === 'draft unsure');
        await pressMark('.card h3', 0);
        await until('接着写', async () => (await field()) === '写到一半');
        assert.equal(await whereDraft(), '标题「一夜，住帐篷里」');
        await click('button', '先记下');
        const [one] = await saved(1);
        assert.deepEqual([one.text, one.where, one.sure], ['写到一半', '标题「一夜，住帐篷里」', 'likely']);
        assert.deepEqual((await marks()).map(({ id }) => id), [one.id], '草稿那颗没了');
      },
    },
    {
      id: 'renamed', title: '正写着，那一处的字一步一步改掉了：交出去的锚是跟到现在的那一个，不是起笔时的',
      async run() {
        const name = await h.open();
        await pointAt();
        await choose('.card h3', 0, WORDS);
        await say('改名以后再交', null);
        for (const [was, now] of [['两天一夜', '两天一夜，住帐篷'], ['两天一夜，住帐篷', '一夜，住帐篷里']]) {
          await h.agent(name, was, now);
          await until('标题跟着', async () => (await whereDraft()) === `标题「${now}」`);
        }
        assert.equal(await field(), '改名以后再交');
        await click('button', '先记下');
        const [one] = await saved(1);
        assert.deepEqual([one.where, one.sure], ['标题「一夜，住帐篷里」', 'likely']);
      },
    },
    {
      id: 'past', title: '看旧版本：没有「指一处」，写着的收起来、标记不画；回到现在都还在',
      async run() {
        const name = await h.open();
        await h.agent(name, '周末去露营', '这个周末去露营');
        const versions = () => run(`${DESK}.caps.history.list({ scope: 'all' }).then((all) => all.versions.map((one) => one.n).sort((a, b) => a - b))`);
        const [oldest] = await until('有两版', async () => { const all = await versions(); return all.length > 1 && all; }, 15_000);
        await pointAt();
        await choose('.card h3', 0, WORDS);
        await say('留一句');
        const [one] = await saved(1);
        await eye('显示'); // 眼睛睁着，旧版本上也不画
        if (!(await picked()).on) await pointAt();
        await choose('.card h3', 2, WORDS);
        await say('写了一半', null);
        await run(`${DESK}.old.show(${oldest})`);
        assert.equal(await run(`${DESK}.old.get().n`), oldest);
        await until('没有那一颗', async () => (await pointButton()).length === 0);
        assert.deepEqual([(await picked()).on, await field(), await marks()], [false, null, []]);
        assert.deepEqual(await run(`(({ draft, active }) => [draft, active])(${store})`), [null, null], '收起来了，不是藏着');
        await run(`void ${DESK}.old.now()`);
        await until('回来了', async () => (await pointButton()).length === 1);
        await h.running();
        await pointAt();
        await until('两颗都在', async () => (await marks()).map(({ id, tone }) => (id === one.id ? 'thread' : tone)).sort().join() === 'draft,thread');
        await pressMark('.card h3', 2);
        await until('接着写', async () => (await field()) === '写了一半');
        await run(`void ${store}.setDraft(null)`);
        await eye('隐藏');
      },
    },
    {
      id: 'kept', title: '写了一半没交：按 Esc、再点那颗、在用网页时点别处，字都在；眼睛那颗和「指一处」都能找回来',
      async run() {
        await h.open();
        await pointAt();
        await choose('.card h3', 1, WORDS);
        await say('别弄丢', null);
        const ways = [
          ...(IOS ? [] : [['Esc', () => h.key('Escape')]]),
          ...(IOS ? [] : [['再点那颗', () => click(POINT)]]), // iPhone 上留话框占着底边，那颗让开了
          ['点网页的别处', async () => {
            await run(`void ${DESK}.pointing.point(false)`);
            await run(`void ${store}.setDraft(${store}.drafts[0].anchor)`);
            await until('不在指，框开着', async () => (await field()) !== null || (await card()).length > 0);
            await h.touch('#plan h2');
          }],
        ];
        for (const [how, leave] of ways) {
          await leave();
          await until(`${how}：框收起来`, async () => (await card()).length === 0);
          assert.deepEqual(await run(`${store}.drafts.map((one) => one.text)`), ['别弄丢'], how);
          await until(`${how}：右上有眼睛那颗`, async () => (await h.each('.ca-chrome [data-id="marks"]')).length === 1);
          if (!(await picked()).on) await pointAt();
          await pressMark('.card h3', 1);
          await until(`${how}：点标记接着写`, async () => (await field()) === '别弄丢');
        }
      },
    },
    {
      id: 'web', title: '批注里写的网址点得开，交给系统的浏览器',
      async run() {
        await h.open();
        await pointAt();
        await choose('.card h3', 1, WORDS);
        await say('照 https://example.com/camp 写');
        const [one] = await saved(1);
        await run(`void ${store}.setActive(${JSON.stringify(one.id)})`);
        const before = h.net.opened.length;
        await click('[data-comment-card] a', 'example.com');
        await until('交出去了', () => h.net.opened.length > before);
        assert.equal(h.net.opened.at(-1), 'https://example.com/camp');
      },
    },
    {
      id: 'three', title: '连着指三处每处一句，最后一句断了线：字不丢，连上再交，三句各在各的地方',
      async run() {
        await h.open();
        await pointAt();
        /** 「记下了」的提示出在右下，鼠标停在它上面就一直不收：挪开，等它收了再点它底下的。 */
        const cleared = async () => {
          if (!IOS) await h.act({ type: 'move', x: 4, y: 90 });
          await until('提示收了', async () => (await h.each('[data-toast]')).length === 0, 15_000);
        };
        for (const n of [0, 1]) {
          await choose('.card h3', n, WORDS);
          await say(`第 ${n + 1} 句`);
          await saved(n + 1);
        }
        await cleared();
        await choose('.card h3', 2, WORDS);
        await say('第 3 句', null);
        h.offline(true);
        await click('button', '先记下');
        await sleep(400);
        assert.equal(await field(), '第 3 句', '没交出去，字和框都还在');
        h.offline(false);
        await until('连上了，交得出去', async () => {
          if ((await field()) !== null) { await cleared(); await click('button', '先记下'); }
          await sleep(300);
          return (await threads()).length === 3;
        }, 30_000);
        const all = Object.fromEntries((await threads()).map((one) => [one.text, `${one.where} ${one.sure}`]));
        assert.deepEqual(all, { '第 1 句': '标题「两天一夜」 exact', '第 2 句': '标题「只待一天」 exact', '第 3 句': '标题「带上孩子」 exact' });
        assert.equal(await run(`${store}.drafts.length`), 0);
      },
    },
    {
      id: 'lost', title: '模块做了、回答没到：那一句在，指着别的照样接着写',
      async run() {
        await h.open();
        await pointAt();
        await choose('.card h3', 0, WORDS);
        await say('回答丢了', null);
        h.net.lose = /threads|comments/;
        await click('button', '先记下');
        const [one] = await saved(1);
        assert.deepEqual([one.text, one.where], ['回答丢了', '标题「两天一夜」']);
        assert.ok((await field()) === '回答丢了' || (await run(`${store}.drafts.length`)) === 0, '字不会没了又没存下');
      },
    },
    {
      id: 'windows', title: '两个窗口：一边留了一句，另一边正指着、正写着都不受影响，标记跟着出来；那边删了开着的那条，这边说一声',
      async run() {
        if (!h.second) return '系统的 WebKit 那个小程序一次只开一页，跳过';
        const name = await h.open();
        await pointAt();
        await choose('.card h3', 2, WORDS);
        await say('这边写着', null);
        const other = await h.second(name);
        try {
          await pointAt(other);
          await choose('.card h3', 0, WORDS, other);
          await say('那边留的', false, other);
          const [one] = await saved(1);
          assert.equal(await field(), '这边写着');
          assert.deepEqual([(await picked()).on, await whereDraft()], [true, '标题「带上孩子」']);
          await until('标记出来了', async () => (await marks()).some(({ id }) => id === one.id));
          await click('button', '先记下');
          await until('那边也看到', async () => (await threads(other)).length === 2);
          await choose('.card h3', 1, WORDS);
          assert.equal((await picked(other)).on, true);
          await pressMark('.card h3', 0);
          await until('开着', async () => (await openId()) === one.id);
          await other.run(`${DESK}.comments.remove(${JSON.stringify(one.id)})`);
          await until('说它不在了', async () => (await run(`${store}.gone?.id ?? null`)) === one.id && (await card()).length === 1);
        } finally {
          await other.close();
        }
      },
    },
    {
      id: 'finger', title: 'iPhone：指着的时候手指一滑还是滚网页，轻点才选；留话框不挡那一处',
      async run() {
        if (!IOS) return '只在 iPhone 的尺寸上走';
        await h.open();
        await pointAt();
        await h.act({ type: 'pan', x: 195, y: 600, by: 300 });
        await until('滚了', async () => (await inside('scrollY')) > 100);
        assert.equal((await picked()).picked, null, '滑一下不算选');
        await until('惯性停了', async () => { const was = await inside('scrollY'); await sleep(200); return (await inside('scrollY')) === was; });
        // 挑一处靠下的：留话框出来正好压在它上面，要自己往上让。
        const low = await inside("(() => { const at = document.querySelector('#join h2'); scrollTo({ top: scrollY + at.getBoundingClientRect().bottom - innerHeight + 90, behavior: 'instant' }); const r = at.getBoundingClientRect(); return { x: r.x + 12, y: r.y + r.height / 2 }; })()");
        await sleep(300);
        await h.press(low.x, low.y);
        await until('轻点选中', async () => (await picked()).picked?.label === '标题「报名」');
        await click('.ca-chrome button', '说一句');
        await until('留话框', async () => (await field()) === '');
        await h.type('写一句');
        await until('那一处露着', async () => {
          const [box, spot] = [await cardBox(), await run(`${DESK}.page.selected()`)];
          if (spot && spot.y >= 0 && spot.y + spot.height <= box.y + 1) return true;
          throw new Error(JSON.stringify([box, spot]));
        });
        await h.shot('手机上写着');
      },
    },
    {
      id: 'resolved', title: '已处理的：标记收走，全部批注里还在，点开那一条又看得见它在哪',
      async run() {
        await h.open();
        await pointAt();
        await choose('.card h3', 0, WORDS);
        await say('改好了');
        const [one] = await saved(1);
        await run(`${DESK}.comments.resolve(${JSON.stringify(one.id)}, true)`);
        await until('收走了', async () => (await marks()).length === 0);
        await run(`void ${store}.setActive(${JSON.stringify(one.id)})`);
        await until('开着就画', async () => (await marks()).some(({ id, tone }) => id === one.id && /resolved/.test(tone)));
      },
    },
    {
      id: 'still', title: '老客户端里是静态的样子：没有「指一处」，批注照样能看、能回',
      async run() {
        const name = await h.open();
        await pointAt();
        await choose('.card h3', 0, WORDS);
        await say('先留一句');
        const [one] = await saved(1);
        h.net.frames = 'update';
        await h.visit(name, { wait: false });
        await until('静态的样子', async () => (await h.state())?.how === 'update');
        assert.deepEqual(await pointButton(), []);
        await list();
        await until('看得到', async () => (await h.each('[data-comment-row]')).length === 1);
        await click('[data-comment-row]');
        await until('点得开', async () => (await openId()) === one.id && /先留一句/.test((await card()).join()));
        await h.shot('老客户端');
        assert.equal(await run(`${DESK}.comments.reply(${JSON.stringify(one.id)}, '回一句')`), true);
        h.net.frames = 'yes';
        await h.visit('first.html');
      },
    },
    {
      id: 'shuffle', title: '随便指、写、搁着、交，中间文件直接改、换走换回：每一句最后都还在自己那张上，名字改成什么都一样；没了的说没了',
      async run() {
        const seed = Number(process.env.SEED ?? 11);
        const next = random(seed);
        const pick = (all) => all[Math.floor(next() * all.length)];
        // 笨办法：卡片各有各的名字，话里就写着它是哪一张；最后按名字对。`names`：起的名字 → 现在叫什么。
        const NAMES = ['两天一夜', '只待一天', '带上孩子', '看星星', '溪边钓鱼', '帐篷出租', '徒步路线', '雨天怎么办', '停车和班车', '能不能带狗', '夜里多冷', '厨房与水', '退款办法', '团队预订', '附近的小镇', '冬季开放'];
        // 名字各不相像：只差一个字的，那张删掉以后会说「可能是」另一张，是定好的宽松。
        const make = () => { const name = NAMES[made++ % NAMES.length]; return { id: name, name, words: `${name}的说明` }; };
        let made = 0;
        let cards = [make(), make(), make(), make()];
        let title = 0;
        let fresh = 0;
        const text = () => h.samplePage({ title: `第 ${title} 稿`, cards: cards.map(({ name, words }) => [name, words]) });
        const name = await h.open(text());
        const away = await h.open(h.samplePage({ title: '另一份' }));
        await h.go(name);
        const gone = new Set();
        const drafts = new Map(); // 卡片 → 写了的字
        const kept = []; // [卡片, 字]
        const trail = [];
        const write = async () => {
          await h.write(name, text());
          await until('读到了', () => run(`${DESK}.page.file().text === ${JSON.stringify(text())}`));
        };
        const acts = {
          async begin() {
            const card = pick(cards);
            await h.running();
            await run(`void ${DESK}.pointing.point(true)`);
            await choose('.card h3', cards.indexOf(card), WORDS);
            await click('.ca-chrome button', '说一句');
            await until('框里是写过的字', async () => { const now = await field(); if (now !== (drafts.get(card.id) ?? '')) throw new Error(JSON.stringify([card, now, [...drafts], await run(`${store}.drafts.map(({ anchor, text }) => [text, ${DESK}.comments.adapter.label(anchor)])`)])); return true; });
            const words = `说${card.id}${(fresh += 1)}`;
            await h.type(words);
            drafts.set(card.id, `${drafts.get(card.id) ?? ''}${words}`);
            await until('写上了', async () => (await field()) === drafts.get(card.id));
            now = card.id;
          },
          async park() {
            await run(`void ${store}.setDraft(null)`);
            now = null;
          },
          async send() {
            if (!now) return;
            await click('button', '先记下');
            kept.push([now, drafts.get(now)]);
            await saved(kept.length);
            drafts.delete(now);
            now = null;
          },
          async rename() {
            const card = pick(cards);
            card.name = `${card.name}${(fresh += 1)}`;
            await write();
          },
          async retell() {
            pick(cards).words = `换了说法 ${(fresh += 1)}`;
            await write();
          },
          async swap() {
            cards = cards.toSorted(() => next() - 0.5);
            await write();
          },
          async add() {
            if (made >= NAMES.length) return;
            cards.splice(Math.floor(next() * (cards.length + 1)), 0, make());
            await write();
          },
          async remove() {
            if (cards.length < 3) return;
            const card = pick(cards);
            cards = cards.filter((one) => one !== card);
            gone.add(card.id);
            await write();
          },
          async restart() {
            title += 1;
            await write();
          },
          async leave() {
            await h.go(away);
            await h.go(name);
            now = null;
          },
        };
        let now = null;
        try {
          for (let n = 0; n < 30; n += 1) {
            const act = pick(['begin', 'begin', 'park', 'send', 'send', 'rename', 'retell', 'swap', 'add', 'remove', 'restart', 'leave']);
            trail.push(act);
            await acts[act]();
          }
          const said = (id, sure, where) => (sure === 'gone' ? gone.has(id) : !gone.has(id) && where === `标题「${cards.find((one) => one.id === id).name}」`);
          await until('存下的都在自己的卡片上', async () => {
            const all = await threads();
            const wrong = kept.filter(([id, words]) => { const one = all.find((each) => each.text === words); return !one || !said(id, one.sure, one.where); });
            if (wrong.length > 0) throw new Error(JSON.stringify([wrong, all.map(({ text: words, where, sure }) => [words, where, sure]), cards]));
            return true;
          });
          const parked = await run(`${store}.drafts.map(({ anchor, text }) => ({ text, where: ${DESK}.comments.adapter.label(anchor) }))`);
          assert.deepEqual(parked.map((one) => one.text).sort(), [...drafts.values()].sort(), '搁着的一句不少');
          for (const [id, words] of drafts) {
            const { where } = parked.find((one) => one.text === words);
            if (!gone.has(id)) assert.equal(where, `标题「${cards.find((one) => one.id === id).name}」`);
          }
        } catch (error) {
          throw new Error(`SEED=${seed} ${trail.join(' ')}\n${error.message}`);
        }
      },
    },
  ];
}
