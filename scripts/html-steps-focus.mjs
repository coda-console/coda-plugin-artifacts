// 网页的焦点：助手问人看着哪、选着什么（focus），在人的画面上指几处（point）。由 harness-html.mjs 跑。
// 圈画在网页里的封闭影子里，外面看不见：看交给框里的那一份，和截图。那句话、边上那几条在外面，直接看。
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { said, wordsIn } from '../test/support/place-said.mjs';
import { TALK } from './html-sample.mjs';
import { talking } from './html-talking.mjs';

const SAY = '[data-ca-pointed] > .ca-point-say:not(.ca-point-edge)';
const EDGE = '[data-ca-pointed] .ca-point-edge';

export function steps(h) {
  const { run, inside, until, each, sleep, IOS, DESK } = h;
  const { pointAt, choose, card, eye, markSpot, pressMark, POINT, WORDS } = talking(h);
  const ask = async (name) => (await h.artifact('focus', { file: name })).open[0] ?? {};
  const point = (name, at, say) => h.artifact('point', { file: name, at, ...(say ? { say } : {}) });
  const lineOf = (text, words) => text.slice(0, text.indexOf(words)).split('\n').length;
  /** 框里圈着哪几样（源文字里的编号对应的标签），和那句话、边上那几条。 */
  const drawn = async () => ({
    rings: await run(`(__rig.sent.marks?.marks ?? []).filter((one) => one.tone === 'pointed').length`),
    say: (await each(SAY)).join(), edges: await each(EDGE),
  });
  const none = async () => { const now = await drawn(); return now.rings === 0 && now.say === '' && now.edges.length === 0; };
  const top = () => inside('scrollY');
  const edge = (words) => until(`边上写着「${words}」`, async () => (await drawn()).edges.join() === words);
  const hiding = (body, css = '') => `<!doctype html>\n<html lang="zh"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>藏着的</title><script>${TALK}</script>\n<style>\nbody { margin: 0; font: 16px/1.6 -apple-system, sans-serif }\nmain { padding: 90px 24px }\n${css}\n</style></head>\n<body><main>\n${body}\n</main></body></html>\n`;
  /** 圈上了，露出来的那一下也没把它收掉（手指的那一下比圈晚到）。 */
  async function stays(what) {
    await until(what, async () => (await drawn()).say === '看这里');
    await sleep(600);
    const { rings, say } = await drawn();
    assert.deepEqual([rings, say], [1, '看这里'], '没被点开的那一下收掉');
  }
  /** 指着一处看不见的：算亮了，画面上什么也没有，回答里有那句提醒。 */
  async function unseen(name, at, shot) {
    const answer = await point(name, at, '看这里');
    assert.equal(answer.shown, true);
    assert.match(answer.message, /^没打开的页签、折着的、被脚本拿掉的圈不出来/);
    await until('交给框里了', async () => (await drawn()).rings === 1);
    await sleep(600);
    const { say, edges } = await drawn();
    assert.deepEqual([say, edges], ['', []]);
    if (shot) await h.shot(shot);
  }
  const say = async (words) => until(`亮着「${words}」`, async () => (await drawn()).say === words);
  /** (x, y) 周围那一小块画面里，问号那种紫（#9333ea）占多少平方像素。标记在封闭的影子里，长什么样只能从画面上看。 */
  const purple = async ({ x, y }) => {
    const png = (await readFile(await h.shot('focus-question-html'))).toString('base64');
    return run(`(async () => {
      const bytes = Uint8Array.from(atob(${JSON.stringify(png)}), (one) => one.charCodeAt(0));
      const image = await createImageBitmap(new Blob([bytes], { type: 'image/png' }));
      const scale = image.width / innerWidth, side = Math.round(32 * scale);
      const paint = new OffscreenCanvas(side, side).getContext('2d');
      paint.drawImage(image, Math.round((${x} - 16) * scale), Math.round((${y} - 16) * scale), side, side, 0, 0, side, side);
      const { data } = paint.getImageData(0, 0, side, side);
      let found = 0;
      for (let i = 0; i < data.length; i += 4) if (Math.abs(data[i] - 0x93) < 28 && Math.abs(data[i + 1] - 0x33) < 28 && Math.abs(data[i + 2] - 0xea) < 28) found += 1;
      return found / scale / scale;
    })()`);
  };
  return [
    {
      id: 'focus-ask', title: '问：看着第几行到第几行、哪一节，滚了跟着变；选着哪一样、哪几个字；看旧版本按那一版说',
      async run() {
        const text = h.samplePage();
        const name = await h.open(text);
        const [nav, h1] = [lineOf(text, '<nav>'), lineOf(text, '<h1>')];
        const first = await until('说得出看着哪', async () => { const one = await ask(name); return one.seeing && one; });
        assert.ok(first.here && first.seeing.from > nav && first.seeing.from <= h1 && first.seeing.to > h1, JSON.stringify(first)); // 贴顶的导航不算
        assert.equal(first.selected, undefined);
        // 人滚的才跟着报：滚轮、手指。
        await (IOS ? h.act({ type: 'pan', x: 200, y: 600, by: 500 }) : h.act({ type: 'wheel', x: 300, y: 400, by: 900 }));
        await until('滚过了', async () => (await top()) > 100);
        const later = await until('说新的那一节', async () => { const { seeing } = await ask(name); return seeing?.from > h1 && seeing; });
        assert.notEqual(later.heading, first.seeing.heading);
        if (IOS) await h.touch('#join', 0, { fx: 0.8, fy: 0.8 }); // 划过，四角藏着：点空处叫回来
        await pointAt();
        await choose('#join p', 0, WORDS);
        const row = lineOf(text, '名额二十个');
        const picked = await until('说得出选着的', async () => (await ask(name)).selected);
        assert.equal(said(picked.places[0]).line, row);
        assert.match(picked.places[0].note, /^第 \d+ 行 <p>/);
        assert.ok(wordsIn(picked).startsWith('名额二十个'), JSON.stringify(picked));
        await h.click(POINT);
        await until('放下了就没有', async () => (await ask(name)).selected === undefined);
        if (!IOS && !h.WEBKIT) { // 没在指，平常选的几个字也算；手指长按选字测试台做不出来
          const at = await h.spotOf('#join p');
          await h.act({ type: 'drag', x: at.left + 1, y: at.y, toX: at.left + 79, toY: at.y });
          const few = wordsIn(await until('选着的几个字', async () => (await ask(name)).selected));
          assert.ok('名额二十个，满了就不再收。'.startsWith(few) && few.length > 1, few);
        }
        await h.agent(name, '名额二十个', '名额三十个');
        await run(`void ${DESK}.old.show(1)`);
        await h.running();
        const old = await until('在看旧版本', async () => { const one = await ask(name); return one.old && one.seeing && one; });
        assert.equal(old.version, 1);
        await run(`void ${DESK}.old.now()`);
      },
    },
    {
      id: 'focus-point', title: '指：看得见的圈上、配一句，外面的写在边上、点了带过去；点那一样本身不收，点别处、Esc 收掉',
      async run() {
        const name = await h.open();
        await until('连上了', async () => (await ask(name)).seeing);
        await pointAt();
        await choose('#cta');
        await until('问得到选着的', async () => wordsIn((await ask(name)).selected)?.includes('立即报名'));
        await h.click(POINT);
        await until('放下了就没有', async () => (await ask(name)).selected === undefined);
        const answer = await point(name, ['立即报名', '名额二十个'], '这两处改过');
        assert.equal(answer.shown, true);
        await say('这两处改过');
        const seen = await until('两处都圈着，一处在外面', async () => { const now = await drawn(); return now.rings === 2 && now.edges.length === 1 && now; });
        assert.equal(seen.edges[0], '↓ 还有 1 处');
        assert.equal(await top(), 0, '不挪画面');
        const [box] = await each(SAY, '(node) => { const r = node.getBoundingClientRect(); return [r.x, r.y, r.right, r.bottom]; }');
        const [upper, lower] = await inside("(() => { const range = document.createRange(); range.selectNodeContents(document.getElementById('cta')); const { y, bottom } = range.getBoundingClientRect(); return [y, bottom]; })()");
        assert.ok(box[3] <= upper || box[1] >= lower, `那句话压着字：${box}，${upper}–${lower}`);
        await h.shot('助手指着的两处');
        await h.touch('#cta');
        await until('网页照常收到', async () => (await inside("document.getElementById('cta').textContent")) === '已经报名');
        await sleep(300);
        assert.equal((await drawn()).rings, 2, '点的就是指着的那一样，不收');
        await h.click(EDGE);
        await until('带过去了', async () => (await top()) > 100 && (await drawn()).edges[0]?.startsWith('↑'));
        await say('这两处改过');
        await sleep(300);
        await h.touch('footer', 0, { fx: IOS ? 0.5 : 0.1 }); // 网页到底了，这一行和底边那几颗一样高：点它露着的地方
        await until('点别处收掉', none);
        if (IOS) return;
        await point(name, '名额二十个', '再看这里');
        await until('又圈上', async () => (await drawn()).rings === 1);
        await say('再看这里'); // 圈在框里先画，外面晚一条消息才知道在哪：那句话贴出来了，Esc 才轮得到它
        await h.key('Escape');
        await until('Esc 收掉', none);
        await until('模块也记下了', async () => (await h.artifact('point', { file: name, at: [] })).cleared === false);
      },
    },
    {
      id: 'focus-work', title: '在改这儿：看不见时边上一条，点了带过去；虚框套住那一段，上面插了一段框跟着走；这一轮结束框收掉',
      async run() {
        const name = await h.open(h.samplePage());
        const framed = () => until('虚框画出来', async () => (await each('.ca-work-ring')).length === 1 && (await each('.ca-work-say:not(.ca-work-edge)')).join() === '在改这一段');
        const answer = await h.artifact('point', { file: name, at: '名额二十个', work: true, say: '在改这一段' });
        assert.deepEqual([answer.framed, answer.shown], [true, true]);
        await until('在画面外的写在底边', async () => (await each('.ca-work-edge')).join() === '↓ 在改这一段');
        await h.click('.ca-work-edge');
        await framed();
        await sleep(600);
        await h.shot('focus-work-html');
        await h.agent(name, '<header>', '<p>先看这一句。</p>\n<header>');
        await sleep(1200);
        await framed();
        h.turns.end();
        await until('这一轮结束框收掉', async () => (await each('.ca-work-ring')).length === 0 && (await each('.ca-work-say')).length === 0);
      },
    },
    {
      id: 'focus-question', title: '想问你：图钉里是问号；点开一个答法就交给提问的会话，卡片照实说什么时候读到，答过问号就换掉',
      async run() {
        const name = await h.open();
        await until('连上了', async () => (await ask(name)).seeing);
        const asked = await h.artifact('point', { file: name, at: '立即报名', say: '这个按钮还要留着吗？', choices: ['留着', '删掉'] });
        assert.ok(asked.thread, JSON.stringify(asked));
        // 网页上批注标记默认藏着，「想问你」也归眼睛管；前面的步骤可能已经打开过（开关记得住）。
        const hidden = await run("localStorage.getItem('coda-artifacts-html-show-marks') !== '1'");
        if (hidden) await eye('显示');
        const pin = await markSpot('#cta');
        await until('图钉里是问号', async () => (await purple(pin)) > 150);
        await pressMark('#cta');
        await until('点开是问的那句和两个答法', async () => (await card()).join().includes('这个按钮还要留着吗？') && (await h.each('[data-comment-choice]')).join() === '留着,删掉');
        const tall = await h.each('[data-comment-choice]', '(node) => node.getBoundingClientRect().height');
        assert.ok(tall.every((one) => one >= (IOS ? 44 : 24)), `答法太小：${tall}`);
        assert.deepEqual(await h.each('[data-cds-part=keep]'), [], '问句不给「先记下」');
        const before = h.told.length;
        await h.click('[data-comment-choice]', '删掉');
        await until('交出去了', () => h.told.length === before + 1);
        const [session, words] = h.told.at(-1);
        const letter = await h.learnt(name, words, session);
        assert.ok(words.includes('选了它给的：「删掉」') && letter.includes('给过的答法：「留着」「删掉」'), letter);
        await until('卡片说了交给谁', async () => (await h.each('[data-comment-status]')).join().includes('已交给提问的会话'));
        assert.deepEqual(await h.each('[data-comment-choice]', '(node) => node.disabled'), [true, true], '答过以后答法还能点');
        await h.key('Escape');
        await until('收起气泡', async () => (await card()).length === 0);
        await until('答过了换回平常的标记', async () => (await purple(pin)) < 10);
        if (hidden) await eye('隐藏'); // 原来藏着的，藏回去
      },
    },
    {
      id: 'focus-reply', title: '回一句：点那句话就地写，上面是那句话；发出去的落在指的那一处',
      async run() {
        const name = await h.open();
        await until('连上了', async () => (await ask(name)).seeing);
        await point(name, '立即报名', '这个按钮看一眼');
        await until('话画出来', async () => (await drawn()).say === '这个按钮看一眼');
        const DEEP = `((selector) => { const found = []; const walk = (root) => { found.push(...root.querySelectorAll(selector)); for (const node of root.querySelectorAll('*')) if (node.shadowRoot) walk(node.shadowRoot); }; walk(document); return found.filter((node) => node.getClientRects().length > 0); })`;
        const words = () => run(`${DEEP}('textarea')[0]?.getRootNode().textContent ?? ''`);
        await h.click(SAY);
        await until('输入框出来，上面是那句话', async () => { const now = await words(); return now.includes('「这个按钮看一眼」') && now.includes('回给说这句话的会话'); });
        await h.shot('focus-reply-html');
        const threads = async () => (await h.artifact('threads', { file: name })).threads;
        const before = (await threads()).length;
        await h.type('挪到上面');
        await h.key('Enter');
        await until('发出去了', async () => (await threads()).length === before + 1);
      },
    },
    {
      id: 'focus-changed', title: '指着的哪一处被改了收哪一处，挪了的跟着；套着面板的效果、看旧版本时不画，回来又亮',
      async run() {
        const name = await h.open();
        await until('连上了', async () => (await ask(name)).seeing);
        await point(name, ['立即报名', '带上孩子'], '看这里');
        await until('圈着两处', async () => (await drawn()).rings === 2);
        await h.agent(name, '<header>', '<p id="top">先看这一句。</p>\n<header>'); // 整页重来，两处都往下挪
        await until('还圈着两处', async () => (await inside("Boolean(document.getElementById('top'))")) && (await drawn()).rings === 2);
        await h.agent(name, '立即报名', '马上报名');
        await until('改了的那一处收掉', async () => (await drawn()).rings === 1);
        await run(`void ${DESK}.old.show(1)`);
        await until('看旧版本时不画', none);
        await until('问的时候说是旧版本', async () => (await ask(name)).old);
        const dark = await point(name, '带上孩子', '看这里');
        assert.deepEqual([dark.shown, dark.views[0].old], [false, true]);
        assert.match(dark.message, /^没亮：人在看旧版本/);
        await run(`void ${DESK}.old.now()`);
        await until('回来又亮', async () => (await drawn()).rings === 1);
        const other = await h.disk(name);
        await run(`void ${DESK}.page.trial(${JSON.stringify(other.replace('border-radius: 16px', 'border-radius: 2px'))})`);
        await until('套着效果时不画', none);
        await run(`void ${DESK}.page.trial(null)`);
        await until('收起效果又亮', async () => (await drawn()).rings === 1);
        assert.equal((await point(name, [])).cleared, true);
        await until('助手自己收掉', none);
      },
    },
    {
      id: 'focus-tab', title: '指着没打开的页签里的：画面上什么都没有，回答里提醒一句；人打开以后自己亮出来',
      async run() {
        const name = await h.open(hiding("<div><button id=\"two\" onclick=\"document.getElementById('b').hidden = false; document.getElementById('a').hidden = true\">企业版</button></div>\n<section id=\"a\"><p>个人版每月十元。</p></section>\n<section id=\"b\" hidden><p>企业版每月三百元。</p></section>"));
        await until('连上了', async () => (await ask(name)).here);
        await unseen(name, '企业版每月三百元', '指着没打开的页签');
        await h.touch('#two');
        await stays('打开以后圈上了');
      },
    },
    {
      id: 'focus-fold', title: '指着折着的：画面上什么都没有，回答里提醒一句；人展开以后自己亮出来',
      async run() {
        const name = await h.open(hiding('<details><summary id="more">常见问题</summary><p>随时可以退款。</p></details>'));
        await until('连上了', async () => (await ask(name)).here);
        await unseen(name, '随时可以退款', '指着折着的');
        await h.touch('#more');
        await stays('展开以后圈上了');
      },
    },
    {
      id: 'focus-inner', title: '指着在网页自己的滚动框里滚出去的：边上说往哪边，点了带过去；框里滚过头换一边说',
      async run() {
        const rows = (from, to) => Array.from({ length: to - from + 1 }, (_, i) => `<li>第 ${from + i} 件</li>`).join('\n');
        // 整屏装在固定的一层里。
        let name = await h.open(hiding(`<div id="app"><h1>待办</h1>\n<ul>\n${rows(1, 60)}\n</ul></div>`, '#app { position: fixed; inset: 0; overflow: auto; padding: 90px 24px } li { margin: 14px 0 }'));
        await until('连上了', async () => (await ask(name)).here);
        await point(name, '第 49 件', '看这里');
        await edge('↓ 看这里');
        assert.equal((await drawn()).say, '', '那句话只在边上');
        await h.shot('指着滚动框里滚出去的');
        await h.click(EDGE);
        await say('看这里');
        assert.ok((await inside("document.getElementById('app').scrollTop")) > 100);
        assert.deepEqual((await drawn()).edges, []);
        // 一个小框：滚出去的那一处，位置还落在画面里，正压着下面那段字。
        name = await h.open(hiding(`<ul id="box">\n${rows(1, 24)}\n</ul>\n<p>框下面的一段字。</p>`, '#box { height: 120px; margin: 0; overflow: auto } li { height: 24px }'));
        await until('连上了', async () => (await ask(name)).here);
        await point(name, '第 8 件', '看这里');
        await edge('↓ 看这里');
        const [item, box] = await inside("['#box li:nth-child(8)', '#box'].map((one) => { const { top, bottom } = document.querySelector(one).getBoundingClientRect(); return [top, bottom]; })");
        assert.ok(item[0] >= box[1] && item[1] < (await inside('innerHeight')), `该在小框外面、画面里面：${item}，${box}`);
        await h.shot('指着小滚动框里滚出去的');
        await inside("void (document.getElementById('box').scrollTop = 220)");
        await edge('↑ 看这里');
        await h.click(EDGE);
        await say('看这里');
        // 裁掉了、人滚不动的：什么都不画。
        name = await h.open(hiding(`<ul id="box">\n${rows(1, 12)}\n</ul>`, '#box { height: 120px; margin: 0; overflow: hidden } li { height: 24px }'));
        await until('连上了', async () => (await ask(name)).here);
        await unseen(name, '第 8 件');
      },
    },
    {
      id: 'focus-end', title: '指着最后一行：点了带过去，网页滚到头了它还压在底栏后面，也算到了、边上那条收掉；滚开了再写出来',
      async run() {
        const rows = Array.from({ length: 60 }, (_, i) => `<p>第 ${i + 1} 件</p>`).join('\n');
        const name = await h.open(hiding(rows, 'main { padding-bottom: 0 } p { margin: 0 }'));
        await until('连上了', async () => (await ask(name)).here);
        await point(name, '第 60 件', '看这里');
        await edge('↓ 看这里');
        await h.click(EDGE);
        await until('收掉了', async () => (await drawn()).edges.length === 0);
        assert.equal(await inside('scrollY + innerHeight >= document.documentElement.scrollHeight - 1'), true, '滚到头了');
        await h.shot('指着最后一行');
        await inside('void scrollTo(0, 0)');
        await edge('↓ 看这里');
        await h.click(EDGE);
        await until('又到了', async () => (await drawn()).edges.length === 0);
      },
    },
  ];
}
