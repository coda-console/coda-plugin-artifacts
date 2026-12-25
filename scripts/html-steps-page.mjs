// 网页编辑器的骨架：打开、在跑、改了文件跟着变、关掉收干净。由 harness-html.mjs 跑。
import assert from 'node:assert/strict';

export function steps(h) {
  const { run, inside, until, DESK } = h;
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
  ];
}
