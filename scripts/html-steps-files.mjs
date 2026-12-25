// 网页的版本、出事的几句、文件这一侧：看旧版本、和现在比、恢复这一样、卡住和要更新、素材没载入、看手机版、点到旁边的网页。由 harness-html.mjs 跑。
import assert from 'node:assert/strict';
import { readFile, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { wholeKey } from '../plugin/lib/oa/page-frame.mjs';

const FRAMES = (kind) => fileURLToPath(new URL(`../.cache/harness-html/${kind}/state/frames.json`, import.meta.url));

export function steps(h) {
  const { run, inside, each, click, until, DESK, IOS, WEBKIT } = h;
  const review = (id) => `.ca-chrome [data-id="${id}"]`;
  const viewing = () => run(`${DESK}.old.get().n`);
  const headline = () => inside("document.querySelector('h1').textContent");
  const said = () => each('.ca-chrome *, .hp-notice, .hp-note, [data-sonner-toast], [role="status"], [role="alert"], [data-slot^="toast"]', '(node) => node.textContent').then((all) => all.join('\n'));
  const says = (words) => until(`说「${words}」`, async () => (await run('document.body.innerText')).includes(words) || (await said()).includes(words));
  const notice = () => each('.hp-notice').then((all) => all[0] ?? null);
  const beside = () => run("window.__codaArtifacts.chrome && (document.querySelector('.cc-problem')?.textContent ?? null)");
  const enabled = (id) => until(`「${id}」能点`, () => run(`(() => { const node = document.querySelector(${JSON.stringify(review(id))}); return Boolean(node?.getClientRects().length) && !node.disabled; })()`));

  /** 从名字那一层挑一版来看：`back` 是从最新的往回数第几条。 */
  async function look(back = 1) {
    await click('.ca-chrome [data-opens="name"]');
    await until('版本列出来了', async () => (await each('.ca-chrome .cc-versions [data-id]')).length > back);
    const id = await run(`document.querySelectorAll('.ca-chrome .cc-versions [data-id]')[${back}].dataset.id`);
    await click(`.ca-chrome .cc-versions [data-id="${id}"]`);
    await until('在看那一版', async () => (await viewing()) === Number(id));
    await h.running();
    return Number(id);
  }
  /** 一份网页，助手改过几处：第二张卡片的说明、报名那几个字，加了一段，样式改一处。回答现在的和原来的文字。 */
  async function edited() {
    const before = h.samplePage();
    const name = await h.open(before);
    for (const [old, next] of [['午餐和一段步道', '午餐、步道和一杯咖啡'], ['名额二十个', '名额三十个'], ['<footer>', '<p id="new">雨天改期。</p>\n<footer>'], ['--gap: 24px', '--gap: 32px']]) await h.agent(name, old, next);
    const now = await h.disk(name);
    await h.showing(now);
    return { name, before, now };
  }
  /** 看着原来那一版，开着「和现在比」，停在第一处。 */
  async function comparing() {
    const one = await edited();
    await look(4);
    assert.equal(await inside("document.querySelectorAll('.card p')[1].textContent"), '午餐和一段步道');
    if (!(await run("Boolean(document.querySelector('[data-comparing]'))"))) {
      await enabled('compare');
      await click(review('compare'));
    }
    await until('走到第一处', async () => (await each(review('which')))[0] === '1/2');
    return one;
  }

  return [
    {
      id: 'files-old', title: '看旧版本：那一版真的在跑、点按归它；看现在的回到现在，没写过文件',
      async run() {
        const { name, now } = await edited();
        const n = await look(4);
        await h.touch('#cta');
        await until('旧的那一版也点得动', async () => (await inside("document.getElementById('cta').textContent")) === '已经报名');
        assert.equal(await inside("document.getElementById('new')"), null, '那时还没有后来加的');
        await click(review('next'));
        await until('下一版', async () => (await viewing()) > n);
        await h.running();
        assert.equal(await inside("document.querySelectorAll('.card p')[1].textContent"), '午餐、步道和一杯咖啡');
        await click(review('leave'));
        await until('回到现在', async () => (await viewing()) === null);
        await h.showing(now);
        assert.equal(await h.disk(name), now);
      },
    },
    {
      id: 'files-compare', title: '和现在比：一处处走，说得出描不出来的，点中一样出「恢复这一样」；Esc 先放下再不比',
      async run() {
        await comparing();
        await until('说得出描不出来的', async () => /改了样式 1 处.*现在多了 1 样/.test((await notice()) ?? ''));
        await h.shot('旧版本和现在比');
        await click(review('next-part'));
        await until('第二处', async () => (await each(review('which')))[0] === '2/2');
        await h.touch('.card p', 0, { fx: 0.1 });
        await until('点中没变的那一样：说和现在的一样，不让点', () => run(`document.querySelector(${JSON.stringify(review('restore-part'))})?.disabled === true`));
        await h.touch('#cta');
        await h.sleep(200);
        assert.equal(await inside("document.getElementById('cta').textContent"), '立即报名', '比着的时候点按是指它，不是用它');
        if (IOS) return void (await click(review('leave')));
        await h.key('Escape');
        await until('放下了', async () => (await each(review('restore-part'))).length === 0);
        assert.equal(await run("Boolean(document.querySelector('[data-comparing]'))"), true);
        await h.key('Escape');
        await until('不比了', async () => !(await run("Boolean(document.querySelector('[data-comparing]'))")));
        assert.notEqual(await viewing(), null, '还在看那一版');
        await h.touch('#cta');
        await until('点按还给网页', async () => (await inside("document.getElementById('cta').textContent")) === '已经报名');
      },
    },
    {
      id: 'files-restore', title: '恢复这一样：只换回这一样，别处一个字节不动，画面还在那一版',
      async run() {
        const { name, now } = await comparing();
        await h.shot('恢复这一样');
        await click(review('restore-part'));
        const want = now.replace('午餐、步道和一杯咖啡', '午餐和一段步道');
        await until('写进去了', async () => (await h.disk(name)) === want);
        await says('恢复了这一样');
        assert.notEqual(await viewing(), null);
        await until('不一样的少了一处', async () => ((await each(review('which')))[0] ?? '').endsWith('/1'));
        await click(review('leave'));
        await h.showing(want);
      },
    },
    {
      id: 'files-raced', title: '恢复这一样的当口那一样被别人改了：不写，说一声；再点一次照新的来',
      async run() {
        const { name, now } = await comparing();
        const release = h.hold('/write', { before: true });
        await click(review('restore-part'));
        await until('写在路上', () => h.net.paths.at(-1)?.endsWith('/write') || h.net.paths.slice(-6).some((path) => path.endsWith('/write')));
        const other = now.replace('午餐、步道和一杯咖啡', '午餐和两段步道');
        await h.write(name, other);
        await until('文件变了', () => run(`${DESK}.page.file().text === ${JSON.stringify(other)}`));
        release();
        await says('这一样刚刚又被改了');
        assert.equal(await h.disk(name), other, '别人刚写的还在');
        await enabled('restore-part');
        await click(review('restore-part'));
        await until('再点一次就写', async () => (await h.disk(name)) === now.replace('午餐、步道和一杯咖啡', '午餐和一段步道'));
        await click(review('leave'));
      },
    },
    {
      id: 'files-changed', title: '看着旧版本时助手改了文件：画面不动，不一样的跟着重算，回到现在就是新的',
      async run() {
        const { name, now } = await comparing();
        await inside('void (window.mine = 1)');
        await h.agent(name, '帐篷、手工和星星', '帐篷和星星');
        await until('多了一处', async () => ((await each(review('which')))[0] ?? '').endsWith('/3'));
        assert.deepEqual(await inside("[window.mine, document.querySelectorAll('.card p')[2].textContent]"), [1, '帐篷、手工和星星']);
        await click(review('leave'));
        await h.showing(now.replace('帐篷、手工和星星', '帐篷和星星'));
      },
    },
    {
      id: 'files-corners', title: '看着旧版本时：没有「指一处」，指着的先放下；点「调整」「批注」不会把旧版本弄丢，也不写文件',
      async run() {
        const { name, now } = await edited();
        await click(review('point'));
        await until('在指了', () => run(`${DESK}.pointing.get().on`));
        await look(4);
        assert.equal(await run(`${DESK}.pointing.get().on`), false);
        assert.deepEqual(await each(review('point')), []);
        for (const id of ['tune', 'comments']) {
          if ((await each(review(id))).length === 0) continue;
          await click(review(id));
          await h.sleep(150);
          const n = await viewing();
          assert.equal(await headline(), '周末去露营');
          assert.equal(n !== null || (await run(`${DESK}.page.old()`)) === null, true, '说的和画面上的是同一份');
          if (IOS) await h.press(h.width / 2, 120);
          else await h.key('Escape');
          await h.sleep(150);
          if ((await viewing()) === null) await look(4);
        }
        await enabled('leave');
        await click(review('leave'));
        await h.showing(now);
        assert.equal(await h.disk(name), now);
      },
    },
    {
      id: 'files-held', title: '上次运行时卡住了：先不跑，画静态的样子，点「仍要运行」才跑；改过内容就算新的',
      async run() {
        const text = h.samplePage({ title: '上次卡住的' });
        const name = await h.open(text);
        const { id } = await h.buffer.open({ session: 'harness-session', path: name });
        await h.go('first.html');
        const path = FRAMES(WEBKIT ? 'webkit' : IOS ? 'phone' : 'mac');
        await until('这一份的起跑记录划掉了', async () => Object.keys(JSON.parse(await readFile(path, 'utf8')).runs).length === 0, 20_000);
        const book = JSON.parse(await readFile(path, 'utf8'));
        await writeFile(path, JSON.stringify({ ...book, stuck: { ...book.stuck, [wholeKey(id, text)]: Date.now() } }));
        await h.go(name, { wait: false });
        await until('先没跑', async () => (await h.state())?.how === 'held');
        assert.match(await until('那一句', notice), /上次运行时卡住了，这次先没跑/);
        await until('静态的样子', () => run("[...document.querySelector('.hp-page').querySelectorAll('*')].some((node) => node.shadowRoot?.textContent.includes('上次卡住的'))"));
        await h.shot('上次卡住');
        await click('.hp-notice [data-id="force"]');
        await h.running();
        await until('跑起来就不说了', async () => (await notice()) === null);
      },
    },
    {
      id: 'files-update', title: '老客户端：说要更新 Coda，一直在底边上方，没有按钮',
      async run() {
        await h.open();
        h.net.frames = 'update';
        await h.visit('first.html', { wait: false });
        await until('那一句', async () => (await notice()) === '更新 Coda 后，就能在这里运行');
        assert.deepEqual(await each('.hp-notice button'), []);
        h.net.frames = 'yes';
        await h.visit('first.html');
        assert.equal(await notice(), null);
      },
    },
    {
      id: 'files-missing', title: '素材没载入：放在名字旁，不占底边；换掉以后自己没了',
      async run() {
        const text = h.samplePage({ more: '<img src="https://example.com/one.png" alt=""><img src="https://example.org/two.png" alt="">' });
        const name = await h.open(text);
        const words = await until('名字旁说了', beside);
        assert.equal(words.includes(IOS ? '素材没载全' : '2 样网上的素材没载入'), true, words);
        assert.equal(await notice(), null);
        const fine = h.samplePage();
        await h.write(name, fine);
        await h.showing(fine);
        await until('没了', async () => !(await beside()));
      },
    },
    {
      id: 'files-phone', title: '看手机版：收成 390 宽居中；整页重来、换文件照各自的；拖窄到 640 以下不收，拖宽接着',
      async run() {
        if (IOS) {
          await h.open();
          assert.deepEqual(await each(review('phone')), [], '手机上没有这一颗');
          return;
        }
        const name = await h.open();
        const wide = () => inside('innerWidth');
        await inside('void (window.mine = 1)');
        await click(review('phone'));
        await until('收成手机宽', async () => (await wide()) === 390);
        assert.equal(await inside('window.mine'), 1, '没重来');
        const [left, right] = await run("(() => { const r = document.querySelector('.hp-page').getBoundingClientRect(); return [r.left, innerWidth - r.right]; })()");
        assert.ok(Math.abs(left - right) <= 1, `居中：${left}、${right}`);
        await h.shot('看手机版');
        const more = h.samplePage({ more: '<p id="new">新的一段</p>' });
        await h.write(name, more);
        await h.showing(more);
        assert.equal(await wide(), 390, '整页重来还是手机版');
        await h.touch('#cta');
        await until('点得到', async () => (await inside("document.getElementById('cta').textContent")) === '已经报名');
        await h.open();
        assert.equal(await wide(), h.width, '别的文件不跟着');
        await h.go(name);
        await until('回来还是手机版', async () => (await wide()) === 390);
        await run("void (document.body.style.width = '600px')");
        await until('窄了就没有这一颗、不收窄', async () => (await each(review('phone'))).length === 0 && (await wide()) === 600);
        await run("void (document.body.style.width = '')");
        await until('拖宽接着是手机版', async () => (await wide()) === 390);
        await click(review('phone'));
        await until('回来', async () => (await wide()) === h.width);
      },
    },
    {
      id: 'files-beside', title: '点到旁边的网页：在本页换过去，带着 #… 滚到那一处；‹ 退回来',
      async run() {
        const there = await h.open(h.samplePage({ title: '另一份', more: '<div style="height:1200px"></div><h2 id="far">远处</h2><div style="height:900px"></div>' }), { name: 'beside-there.html' });
        const here = await h.open(h.samplePage({ title: '这一份', more: `<p><a id="go" href="./${there}#far">去另一份</a> <a id="lost" href="./no-such.html">没有的</a></p>` }), { name: 'beside-here.html' });
        const opened = h.net.opened.length;
        await h.touch('#go');
        await until('换过去了', () => run(`window.__codaArtifacts?.page?.name === ${JSON.stringify(there)}`));
        await h.running();
        await until('滚到那一处', () => inside("(() => { const r = document.getElementById('far').getBoundingClientRect(); return r.top >= 0 && r.bottom <= innerHeight; })()"));
        await until('有 ‹', async () => (await each('.ca-chrome [data-action="back"]')).length === 1);
        await h.shot('从旁边的网页退回');
        await click('.ca-chrome [data-action="back"]');
        await until('退回来了', () => run(`window.__codaArtifacts?.page?.name === ${JSON.stringify(here)}`));
        await h.running();
        assert.equal(await headline(), '这一份');
        await h.touch('#lost');
        await until('说打不开', async () => /打不开|没有|找不到/.test(await run('document.body.innerText')));
        assert.equal(await run('window.__codaArtifacts.page.name'), here);
        assert.equal(h.net.opened.length, opened, '没交给系统的浏览器');
      },
    },
    {
      id: 'files-hurry', title: '点到 B，B 没跑起来就退回 A：A 照常在跑，没发出去的话还在，B 迟到的不碰它',
      async run() {
        const there = 'hurry-there.html';
        await h.write(there, h.samplePage({ title: '慢的一份' }));
        const here = await h.open(h.samplePage({ title: '先来的', more: `<p><a id="go" href="${there}">去慢的</a></p>` }), { name: 'hurry-here.html' });
        const store = `${DESK}.comments.store.getState()`;
        const anchor = await run(`(() => { const page = ${DESK}.page; const text = page.file().text; return page.tools.anchor(text, { n: [...text.slice(0, text.indexOf('<h1')).matchAll(/<[a-z][^>]*>/g)].length }); })()`);
        await run(`void ${store}.writeDraft(${JSON.stringify(anchor)}, '写到一半的话')`);
        let release;
        const gate = new Promise((done) => { release = done; });
        h.net.before = async (path) => { if (path.includes(there)) await gate; return null; };
        const was = h.embeds.asked.length;
        await h.touch('#go');
        await until('换过去了', () => run(`window.__codaArtifacts?.page?.name === ${JSON.stringify(there)} && Boolean(${DESK})`));
        assert.equal((await h.state()).how, 'starting');
        assert.deepEqual(await run(`${store}.drafts.map((one) => one.text)`), [], '那句话不跟到 B 上');
        await click('.ca-chrome [data-action="back"]');
        await until('退回来了', () => run(`window.__codaArtifacts?.page?.name === ${JSON.stringify(here)} && Boolean(${DESK})`));
        await h.running();
        release();
        await h.sleep(400);
        assert.equal(await headline(), '先来的');
        assert.equal(await run("document.querySelectorAll('iframe').length"), 1);
        await until('没发出去的话还在', () => run(`${store}.drafts.some((one) => one.text === '写到一半的话')`));
        return `框一共取过 ${h.embeds.asked.length - was} 次`;
      },
    },
  ];
}
