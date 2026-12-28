// 网页的版本、出事的几句、文件这一侧：看旧版本、和现在比、恢复这一样、卡住和要更新、素材没载入、看手机版、点到旁边的网页。由 harness-html.mjs 跑。
import assert from 'node:assert/strict';
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { wholeKey } from '../plugin/lib/oa/page-frame.mjs';
import { talking } from './html-talking.mjs';

export function steps(h) {
  const { run, inside, each, click, until, DESK, IOS } = h;
  const { store, WORDS, POINT, pointAt, choose, say, saved, field, openId, pressMark, list } = talking(h);
  const review = (id) => `.ca-chrome [data-id="${id}"]`;
  const viewing = () => run(`${DESK}.old.get().n`);
  const headline = () => inside("document.querySelector('h1').textContent");
  const said = () => each('.ca-chrome *, .hp-note, [data-sonner-toast], [role="status"], [role="alert"], [data-slot^="toast"]', '(node) => node.textContent').then((all) => all.join('\n'));
  const says = (words) => until(`说「${words}」`, async () => (await run('document.body.innerText')).includes(words) || (await said()).includes(words));
  const notice = () => each('.ca-chrome .cc-notice').then((all) => all[0] ?? null);
  const beside = () => each('.ca-chrome .cc-problem', '(node) => node.innerText').then((all) => all[0] ?? null);
  const enabled = (id) => until(`「${id}」能点`, () => run(`(() => { const node = document.querySelector(${JSON.stringify(review(id))}); return Boolean(node?.getClientRects().length) && !node.disabled; })()`));

  const second = () => inside("document.querySelectorAll('.card p')[1].textContent");
  /** 能退几层；退一层：Mac 点名字前的 ‹，iPhone 是客户端自己的返回。 */
  const above = async () => (IOS ? (h.net.backs.at(-1) ?? []).length : (await each('.ca-chrome [data-action="back"]')).length);
  const goBack = () => (IOS ? run('void __rig.back()') : click('.ca-chrome [data-action="back"]'));
  /** 从名字那一层看最早的那一版。 */
  async function look() {
    await click('.ca-chrome [data-opens="name"]');
    const rows = await until('版本列出来了', async () => { const all = await each('.ca-chrome .cc-versions [data-id]', '(node) => node.dataset.id'); return all.length > 1 && all; });
    const id = rows.at(-1);
    await click(`.ca-chrome .cc-versions [data-id="${id}"]`);
    await until('换成了那一版', async () => (await viewing()) === Number(id) && (await run(`${DESK}.page.shown()?.version`)) === Number(id));
    await h.running();
    return Number(id);
  }
  /** 一份网页，助手改过几处：第二张卡片的说明、报名那几个字，加了一段，样式改一处。回答现在的和原来的文字。 */
  async function edited() {
    const before = h.samplePage();
    const name = await h.open(before);
    let now = before;
    for (const [old, next] of [['午餐和一段步道', '午餐、步道和一杯咖啡'], ['名额二十个', '名额三十个'], ['<footer>', '<p id="new">雨天改期。</p>\n<footer>'], ['--gap: 24px', '--gap: 32px']]) {
      await h.agent(name, old, next);
      now = now.replace(old, next);
    }
    await h.showing(now);
    return { name, before, now };
  }
  /** 看着原来那一版，开着「和现在比」，停在第一处。 */
  async function compare() {
    if (await run("Boolean(document.querySelector('[data-comparing]'))")) return;
    await enabled('compare');
    await click(review('compare'));
  }
  async function comparing() {
    const one = await edited();
    await look();
    assert.equal(await inside("document.querySelectorAll('.card p')[1].textContent"), '午餐和一段步道');
    await compare();
    await until('走到第一处', async () => (await each(review('which')))[0] === '1/2');
    return one;
  }

  return [
    {
      id: 'files-old', title: '看旧版本：那一版真的在跑、点按归它；看现在的回到现在，没写过文件',
      async run() {
        const { name, now } = await edited();
        const n = await look();
        await h.touch('#cta');
        await until('旧的那一版也点得动', async () => (await inside("document.getElementById('cta').textContent")) === '已经报名');
        assert.equal(await inside("document.getElementById('new')"), null, '那时还没有后来加的');
        await click(review('next'));
        await until('下一版', async () => { const now = await viewing(); return now > n && (await run(`${DESK}.page.shown()?.version`)) === now; });
        await h.running();
        assert.equal(await inside("document.querySelectorAll('.card p')[1].textContent"), '午餐、步道和一杯咖啡');
        await click(review('leave'));
        await until('回到现在', async () => (await viewing()) === null);
        await h.showing(now);
        await until('文件没动过', async () => (await h.disk(name)) === now);
      },
    },
    {
      id: 'files-escape', title: '看旧版本时按 Esc 回到现在；开着的层、比着的先放，一下一样；点过那一版的网页再按也一样',
      async run() {
        if (IOS) return '手机上没有键盘';
        const { now } = await comparing();
        const at = () => run(`[document.querySelector('.ca-chrome [data-layer="name"]')?.getClientRects().length > 0, ${DESK}.old.get().n !== null && Boolean(document.querySelector('.ca-chrome [data-id="restore-part"]')?.getClientRects().length), Boolean(document.querySelector('[data-comparing]')), ${DESK}.old.get().n !== null]`);
        await click('.ca-chrome [data-opens="name"]');
        await until('四样都在', async () => (await at()).every(Boolean));
        for (const left of [[false, true, true, true], [false, false, true, true], [false, false, false, true], [false, false, false, false]]) {
          await h.key('Escape');
          await until(`剩下 ${left}`, async () => (await at()).join() === left.join());
        }
        await h.showing(now);
        // 点过旧的那一版，键盘在网页里：一样管用；网页自己拿 Esc 收东西的那一下归网页。
        await look();
        await h.touch('#cta');
        await until('点过了', async () => (await inside("document.getElementById('cta').textContent")) === '已经报名');
        await inside("void addEventListener('keydown', (event) => { if (event.key === 'Escape') event.preventDefault(); }, { once: true })");
        await h.key('Escape');
        await h.sleep(200);
        assert.notEqual(await viewing(), null, '网页自己用掉的那一下');
        await h.key('Escape');
        await until('在网页里按也回到现在', async () => (await viewing()) === null);
        await h.showing(now);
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
        await click(review('restore-part'));
        const want = now.replace('午餐、步道和一杯咖啡', '午餐和一段步道');
        await until('写进去了', async () => (await h.disk(name)) === want);
        await says('恢复了这一样');
        await h.shot('恢复这一样');
        assert.notEqual(await viewing(), null);
        await until('不一样的少了一处', async () => ((await each(review('which')))[0] ?? '').endsWith('/1'));
        await click(review('leave'));
        await h.showing(want);
      },
    },
    {
      id: 'files-gone', title: '那一样已经删了，旁边有一样很像的：那一颗灰着，底边说得出为什么；点别的换得了的，那一句就没了',
      async run() {
        const cards = [['个人版', '一个人用，随时能退'], ['团队版', '十个人用，随时能退'], ['企业版', '人数不限，随时能退']];
        const text = h.samplePage({ cards });
        const name = await h.open(text);
        const gone = '<div class="card"><h3>团队版</h3><p>十个人用，随时能退</p></div>\n';
        const now = text.replace(gone, '').replace('名额二十个', '名额三十个');
        await h.agent(name, gone, '');
        await h.agent(name, '名额二十个', '名额三十个');
        await h.showing(now);
        await look();
        await compare();
        await until('走到了一处', async () => (await each(review('which'))).length > 0);
        await h.touch('.card p', 1, { fx: 0.1 });
        await until('底边说没有了', async () => ((await notice()) ?? '').includes('现在已经没有这一样了'));
        assert.equal(await run(`document.querySelector(${JSON.stringify(review('restore-part'))}).disabled`), true);
        await h.shot('那一样已经删了');
        await h.touch('#join p', 0, { fx: 0.1 });
        await enabled('restore-part');
        await until('那一句没了', async () => !((await notice()) ?? '').includes('没有这一样'));
        await click(review('restore-part'));
        await until('写进去了', async () => (await h.disk(name)) === now.replace('名额三十个', '名额二十个'));
        await click(review('leave'));
      },
    },
    {
      id: 'files-raced', title: '恢复这一样的当口那一样被别人改了：不写，说一声；再点一次照新的来',
      async run() {
        const { name, now } = await comparing();
        const other = now.replace('午餐、步道和一杯咖啡', '午餐和两段步道');
        const release = h.hold('/write', { before: true });
        try {
          const was = h.net.paths.length;
          await click(review('restore-part'));
          await until('写在路上', () => h.net.paths.slice(was).some((path) => path.endsWith('/write')));
          await h.write(name, other);
          await until('文件变了', () => run(`${DESK}.page.file().text === ${JSON.stringify(other)}`));
        } finally {
          release();
        }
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
      id: 'files-corners', title: '看着旧版本时：正指着的先放下，也没有「指一处」；点「批注」先回到现在再打开',
      async run() {
        const { name, now } = await edited();
        await pointAt();
        await choose('.card h3', 2, WORDS);
        await say('这里写几岁能来');
        const [one] = await saved(1);
        if (IOS) await look();
        else { // 在指的时候左上让开了，点不到名字：直接去看
          await run(`void ${DESK}.old.show(1)`);
          await until('换成了那一版', async () => (await viewing()) === 1);
          await h.running();
        }
        assert.equal(await run(`${DESK}.pointing.get().on`), false);
        assert.deepEqual(await each(review('point')), []);
        // 右上的两颗：先回到现在，再打开。
        await list();
        await until('回到现在', async () => (await viewing()) === null);
        await h.showing(now);
        await look();
        assert.equal(await run(`${store}.listOpen`), false, '进去那一下，开着的那一块收起');
        await list();
        await click('[data-comment-row]');
        await until('带到那一处', async () => (await openId()) === one.id);
        await until('在眼前', () => inside("(() => { const r = document.querySelectorAll('.card h3')[2].getBoundingClientRect(); return r.top >= 0 && r.bottom <= innerHeight; })()"));
        await run(`void ${store}.setListOpen(false)`);
        const tune = (await each(review('tune'))).length > 0;
        if (tune) {
          await look();
          await click(review('tune'));
          await until('点「调整」也先回到现在', async () => (await viewing()) === null);
        }
        await until('文件没动过', async () => (await h.disk(name)) === now);
        return tune ? null : '这一份没有「调整」那一颗，没点它';
      },
    },
    {
      id: 'files-held', title: '上次运行时卡住了：先不跑，画静态的样子，点「仍要运行」才跑；改过内容就算新的',
      async run() {
        const text = h.samplePage({ title: '上次卡住的' });
        const name = await h.open(text);
        const { id } = await h.buffer.open({ session: 'harness-session', path: name });
        await h.go('first.html');
        const path = join(h.work, 'state', 'cards.json');
        await until('这一份的起跑记录划掉了', async () => Object.keys(JSON.parse(await readFile(path, 'utf8')).runs).length === 0, 20_000);
        const book = JSON.parse(await readFile(path, 'utf8'));
        await writeFile(path, JSON.stringify({ ...book, stuck: { ...book.stuck, [wholeKey(id, text)]: Date.now() } }));
        await h.go(name, { wait: false });
        await until('先没跑', async () => (await h.state())?.how === 'held');
        assert.match(await until('那一句', notice), /上次运行时卡住了，这次先没跑/);
        await until('静态的样子', () => run("[...document.querySelector('.hp-page').querySelectorAll('*')].some((node) => node.shadowRoot?.textContent.includes('上次卡住的'))"));
        await h.shot('上次卡住');
        await click('.ca-chrome .cc-notice [data-id="force"]');
        await h.running();
        await until('跑起来就不说了', async () => (await notice()) === null);
        await h.go('first.html');
        await until('又划掉了', async () => Object.keys(JSON.parse(await readFile(path, 'utf8')).runs).length === 0, 20_000);
        const again = JSON.parse(await readFile(path, 'utf8'));
        await writeFile(path, JSON.stringify({ ...again, stuck: { ...again.stuck, [wholeKey(id, text)]: Date.now() } }));
        await h.go(name, { wait: false });
        await until('又先没跑', async () => (await h.state())?.how === 'held');
        const next = text.replace('上次卡住的', '改过的');
        await h.write(name, next);
        await h.showing(next);
        assert.equal(await notice(), null);
      },
    },
    {
      id: 'files-update', title: '老客户端：说要更新 Coda，一直在底边上方，没有按钮',
      async run() {
        await h.open();
        h.net.frames = 'update';
        await h.visit('first.html', { wait: false });
        await until('那一句', async () => (await notice()) === '更新 Coda 后，就能在这里运行');
        assert.deepEqual(await each('.ca-chrome .cc-notice button'), []);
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
        assert.equal(words.includes(IOS ? '素材没载入' : '2 样网上的素材没载入'), true, words);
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
        await pointAt();
        await choose('.card h3', 1, WORDS);
        // 那一条要过几帧才出来，机器慢时固定等一小会儿量到的是空的。
        await until('贴着的那一条出来了', () => run("document.querySelector('.ca-chrome .cc-pop')?.getBoundingClientRect().width > 0"));
        const [spot, bar] = await run(`[${DESK}.page.place.getBoundingClientRect(), document.querySelector('.ca-chrome .cc-pop').getBoundingClientRect()].map(({ left, right, top, bottom }) => ({ left, right, top, bottom }))`);
        const words = await inside("(({ left, right, top, bottom }) => ({ left, right, top, bottom }))(document.querySelectorAll('.card h3')[1].getBoundingClientRect())");
        assert.ok(bar.right > spot.left + words.left && bar.left < spot.left + words.right, '条贴着收窄以后的那一处');
        assert.ok(Math.min(Math.abs(bar.top - spot.top - words.bottom), Math.abs(spot.top + words.top - bar.bottom)) < 40, JSON.stringify([spot, bar, words]));
        await say('窄的时候换行');
        const [one] = await saved(1);
        await pressMark('.card h3', 1);
        await until('标记也在收窄以后的位置', async () => (await openId()) === one.id);
        await run(`void ${store}.setActive(null)`);
        await click(POINT);
        const [left, right] = await run("(() => { const r = document.querySelector('.hp-page').getBoundingClientRect(); return [r.left, innerWidth - r.right]; })()");
        assert.ok(Math.abs(left - right) <= 1, `居中：${left}、${right}`);
        await h.shot('看手机版');
        const more = h.samplePage({ more: '<p id="new">新的一段</p>' });
        await h.write(name, more);
        await h.showing(more);
        assert.deepEqual([await wide(), await inside('window.mine ?? null')], [390, null], '整页重来还是手机版');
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
        const clicked = Date.now();
        await until('换过去了', () => run(`window.__codaArtifacts?.page?.name === ${JSON.stringify(there)}`));
        await h.running();
        await until('滚到那一处', () => inside("(() => { const r = document.getElementById('far').getBoundingClientRect(); return r.top >= 0 && r.bottom <= innerHeight; })()"));
        assert.equal((await run('document.body.innerText')).includes('没找到那一处'), false);
        await until('退得回去', async () => (await above()) === 1);
        await h.shot('从旁边的网页退回');
        await goBack();
        await until('退回来了', () => run(`window.__codaArtifacts?.page?.name === ${JSON.stringify(here)}`));
        await h.running();
        assert.equal(await headline(), '这一份');
        await h.sleep(Math.max(0, 1100 - (Date.now() - clicked))); // 两次打开链接至少隔一秒（frame/guards.ts），这里走得比人快
        await h.touch('#lost');
        await until('说打不开', async () => (await run('document.body.innerText')).includes('打不开这个链接'));
        assert.equal(await run('window.__codaArtifacts.page.name'), here);
        assert.equal(h.net.opened.length, opened, '没交给系统的浏览器');
      },
    },
    {
      id: 'files-recent', title: '名字那一层「最近改过的」里有网页，点了换过去',
      async run() {
        const there = await h.open(h.samplePage({ title: '改过的一份' }), { name: 'recent-there.html' });
        await h.agent(there, '营地、晚餐和篝火', '营地和篝火');
        await h.open();
        await click('.ca-chrome [data-opens="name"]');
        await click(`.ca-chrome [data-layer="name"] .cc-off[data-path="${there}"]`); // 开着的列在名单里，去掉了才到「最近改过的」
        await click(`.ca-chrome [data-layer="name"] .cc-recent:not([data-id="opened"])[data-path="${there}"]`);
        await until('换过去了', () => run(`window.__codaArtifacts?.page?.name === ${JSON.stringify(there)}`));
        await h.running();
        assert.equal(await headline(), '改过的一份');
        assert.equal(await above(), 0, '不是点链接来的，没得退');
      },
    },
    {
      id: 'files-hurry', title: '点到 B，B 没跑起来就退回 A：A 照常在跑，没发出去的话还在，B 迟到的不碰它',
      async run() {
        const there = 'hurry-there.html';
        await h.write(there, h.samplePage({ title: '慢的一份' }));
        const { id: slow } = await h.buffer.open({ session: 'harness-session', path: there });
        const text = h.samplePage({ title: '先来的', more: `<p><a id="go" href="${there}">去慢的</a></p>` });
        const here = await h.open(text, { name: 'hurry-here.html' });
        await pointAt();
        await choose('h1', 0, WORDS);
        await say('写到一半的话', null);
        await run(`void ${store}.setDraft(null)`); // 收起来，字留着
        await run(`void ${DESK}.pointing.point(false)`);
        let release;
        let held = 0;
        const gate = new Promise((done) => { release = done; });
        h.net.before = async (path) => { if (path.includes(slow)) { held += 1; await gate; } return null; };
        try {
          await h.touch('#go');
          await until('B 的框在路上', async () => held === 1 && (await run(`window.__codaArtifacts?.page?.name === ${JSON.stringify(there)} && Boolean(${DESK})`)));
          assert.equal((await h.state()).how, 'starting');
          assert.deepEqual(await run(`${store}.drafts.map((one) => one.text)`), [], '那句话不跟到 B 上');
          await goBack();
          await until('退回来了', () => run(`window.__codaArtifacts?.page?.name === ${JSON.stringify(here)} && Boolean(${DESK})`));
          await h.running();
        } finally {
          release();
        }
        await h.sleep(400);
        assert.equal(await headline(), '先来的');
        assert.equal(await run("document.querySelectorAll('iframe').length"), 1);
        await until('没发出去的话还在', () => run(`${store}.drafts.some((one) => one.text === '写到一半的话')`));
        await pointAt();
        await pressMark('h1');
        await until('接着写', async () => (await field()) === '写到一半的话');
        await run(`void ${store}.setDraft(null)`);
        await h.go(there); // 起跑到一半走开的，不算卡住
        assert.equal(await headline(), '慢的一份');
      },
    },
  ];
}
