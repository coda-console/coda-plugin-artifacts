// 网页的焦点：助手问人看着哪、选着什么（focus），在人的画面上指几处（point）。由 harness-html.mjs 跑。
// 圈画在网页里的封闭影子里，外面看不见：看交给框里的那一份，和截图。那句话、边上那几条在外面，直接看。
import assert from 'node:assert/strict';
import { talking } from './html-talking.mjs';

const SAY = '[data-ca-pointed] > .ca-point-say:not(.ca-point-edge)';
const EDGE = '[data-ca-pointed] .ca-point-edge';

export function steps(h) {
  const { run, inside, until, each, sleep, IOS, DESK } = h;
  const { pointAt, choose, POINT, WORDS } = talking(h);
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
  const say = async (words) => until(`亮着「${words}」`, async () => (await drawn()).say === words);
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
        await (IOS ? h.touch('#join', 0, { fx: 0.8, fy: 0.8 }) : h.click('.ca-chrome [data-id="show"]')); // 往下滚，整套让开了
        await pointAt();
        await choose('#join p', 0, WORDS);
        const row = lineOf(text, '名额二十个');
        const picked = await until('说得出选着的', async () => (await ask(name)).selected);
        assert.deepEqual([picked.from, picked.to], [row, row]);
        assert.match(picked.where, /^第 \d+ 行 `<p>`「名额二十个/);
        await h.click(POINT);
        await until('放下了就没有', async () => (await ask(name)).selected === undefined);
        if (!IOS && !h.WEBKIT) { // 没在指，平常选的几个字也算；手指长按选字测试台做不出来
          const at = await h.spotOf('#join p');
          await h.act({ type: 'drag', x: at.left + 1, y: at.y, toX: at.left + 79, toY: at.y });
          const few = await until('选着的几个字', async () => (await ask(name)).selected);
          assert.ok('名额二十个，满了就不再收。'.startsWith(few.quote) && few.quote.length > 1, few.quote);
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
        await h.touch('footer', 0, { fx: 0.3 });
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
  ];
}
