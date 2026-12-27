// 网页自己记住的东西：拨过的关掉、重开、换画面都在；看旧版本时写的不存；清掉、撤销；助手看得到。由 harness-html.mjs 跑。
import assert from 'node:assert/strict';
import { TALK } from './html-sample.mjs';

/** 记在 localStorage 里的计数页：点一下加一，另有一份 boardEmbed；别的画面改了照 `storage` 换上。 */
const counter = (more = '') => `<!doctype html>
<html><head><meta charset="utf-8"><title>计数</title><style>body { font: 20px/1.6 sans-serif; padding: 90px 24px } button { font: inherit; padding: 12px 24px }</style><script>${TALK}</script></head><body>
<h1>计数</h1>
<button id="add">加一</button> <b id="n"></b>
${more}<script>
const show = () => { document.getElementById('n').textContent = localStorage.getItem('count') ?? '还没点过'; };
document.getElementById('add').addEventListener('click', () => { localStorage.setItem('count', String(Number(localStorage.getItem('count') ?? 0) + 1)); boardEmbed.save({ count: Number(localStorage.getItem('count')) }); show(); });
window.told = [];
addEventListener('storage', (event) => { told.push([event.key, event.newValue]); show(); });
boardEmbed.onLoad((value) => { window.loaded = value; });
show();
</script></body></html>
`;

export function steps(h) {
  const { run, inside, until, click, DESK, IOS } = h;
  const count = (one = h) => one.inside("document.getElementById('n').textContent");
  const reads = (what, one = h) => until(`写着 ${what}`, async () => (await count(one).catch(() => null)) === what);
  const forget = '.ca-chrome [data-id="forget"]';
  const kept = async (name) => (await h.artifact('focus', { file: name })).open.find((one) => one.kept)?.kept;
  /** 模块存下了：助手问得到。 */
  const stored = (name, value) => until(`存下了 ${value}`, async () => (await kept(name))?.localStorage?.count === value);
  const openName = () => click('.ca-chrome [data-opens="name"]');
  const tap = async (times, one = h) => { for (let n = 0; n < times; n += 1) await one.touch('#add'); };

  return [
    {
      id: 'remember', title: '拨过的都在：换走再换回来、整个重新打开、助手改了结构整页重来以后；没记东西时没有「清掉」那一行；助手问得到、改网页时告诉它',
      async run() {
        const name = await h.open(counter());
        await reads('还没点过');
        await openName();
        await until('名字那一层开了', () => run("Boolean(document.querySelector('.ca-chrome [data-layer=\"name\"] .cc-head'))"));
        assert.equal(await run(`Boolean(document.querySelector(${JSON.stringify(forget)}))`), false);
        await openName();
        await until('名字那一层收了', () => run("!document.querySelector('.ca-chrome [data-layer=\"name\"]')?.getClientRects().length"));
        await tap(1);
        await reads('1');
        await tap(2);
        await reads('3');
        await until('框里说出来了（攒 100 毫秒说一次，换走再快就来不及）', () => run("__rig.kept?.set?.some(([name, value]) => name === 'count' && value === '3')"));
        await h.open(h.samplePage()); // 换走：不等停手，当场补上
        await h.go(name);
        await reads('3');
        await stored(name, '3');
        assert.equal((await kept(name)).boardEmbed, '{"count":3}');
        await tap(1);
        await stored(name, '4');
        await h.visit(name);
        await reads('4');
        assert.equal(await inside('boardEmbed.load().count'), 4);
        const next = counter('<p id="new">新的一段</p>\n');
        const { hash } = await h.tool('read', { file: name });
        const written = await h.tool('write', { file: name, content: next, hash });
        assert.deepEqual([written.written, written.kept], [true, ['boardEmbed', 'count']]);
        await h.showing(next);
        await reads('4');
        assert.equal(await inside("document.getElementById('new').textContent"), '新的一段');
      },
    },
    {
      id: 'remember-two', title: '两个窗口开着同一份：一边点了，另一边当场跟着变',
      async run() {
        if (!h.second) return '系统的 WebKit 那个小程序一次只开一页，跳过';
        const name = await h.open(counter());
        const other = await h.second(name);
        try {
          await tap(2, other);
          await reads('2');
          assert.deepEqual([await inside('told.at(-1)'), await other.inside('told.length')], [['count', '2'], 0], '自己写的不发给自己');
          await until('boardEmbed 也到了', async () => (await inside('window.loaded?.count')) === 2);
          assert.equal(await other.inside("'loaded' in window"), false, '自己存的不又送回来');
        } finally {
          await other.close();
        }
      },
    },
    {
      id: 'remember-old', title: '看旧版本时点的不算：回到现在是原来的数；没点过的当场换回来',
      async run() {
        const name = await h.open(counter());
        await tap(1);
        await stored(name, '1');
        await h.agent(name, '<h1>计数</h1>', '<h1>计数器</h1>');
        await until('换上了', async () => (await inside("document.querySelector('h1').textContent")) === '计数器');
        const versions = () => run(`${DESK}.old.get().n`);
        const back = async () => {
          await click('.ca-chrome [data-id="leave"]');
          await until('回到现在', async () => (await versions()) === null && (await inside("document.querySelector('h1').textContent").catch(() => null)) === '计数器');
          await h.running();
        };
        const look = async () => {
          await openName();
          const rows = await until('版本列出来了', async () => { const all = await h.each('.ca-chrome .cc-versions [data-id]', '(node) => node.dataset.id'); return all.length > 1 && all; });
          await click(`.ca-chrome .cc-versions [data-id="${rows.at(-1)}"]`);
          await until('是旧的那一版', async () => (await inside("document.querySelector('h1').textContent").catch(() => null)) === '计数');
          await h.running();
        };
        await inside('void (window.mine = 1)');
        await look();
        await reads('1');
        await back();
        assert.equal(await inside('window.mine ?? null'), 1, '没点过：没有重来');
        await look();
        await tap(2);
        await reads('3');
        await back();
        await reads('1');
        assert.equal(await inside('window.mine ?? null'), null, '点过：整页重来');
        assert.equal((await kept(name)).localStorage.count, '1');
      },
    },
    {
      id: 'remember-forget', title: '清掉：左上那一层里一行，点了是第一次打开的样子，顶上说一声；「撤销」整份回来',
      async run() {
        const name = await h.open(counter());
        await tap(2);
        await stored(name, '2');
        await openName();
        await until('有这一行', () => run(`document.querySelector(${JSON.stringify(forget)})?.textContent === '清掉网页记住的东西'`));
        const box = await h.settled(`() => { const box = document.querySelector(${JSON.stringify(forget)})?.getBoundingClientRect(); return box && { width: box.width, height: box.height, right: box.right }; }`);
        assert.ok(box.right <= h.width && box.height >= (IOS ? 44 : 24), JSON.stringify(box));
        await h.shot('记住-那一行');
        await click(forget);
        await reads('还没点过');
        const undo = '#ca-notice [data-action="notice"]';
        await until('说一声', () => run("!document.getElementById('ca-notice').hidden && document.querySelector('#ca-notice .ca-notice-text').textContent === '网页记住的东西清掉了'"));
        await h.shot('记住-清掉了');
        assert.equal(await kept(name), undefined);
        await click(undo);
        await reads('2');
        assert.equal(await run("document.getElementById('ca-notice').hidden"), true);
        await stored(name, '2');
        assert.equal(await inside('boardEmbed.load().count'), 2);
        // 换到一份文档：那一行、那句提示都是上一份网页的，跟着走。
        await openName();
        await click(forget);
        await until('又说了一声', () => run("!document.getElementById('ca-notice').hidden"));
        await reads('还没点过'); // 等清掉以后那一页换上来再点：点进正要换掉的那一页，照规矩不算
        await h.running(); // 刚换上来、浏览器还没画过它时，手指点下去会落空
        await h.write('记.md', '# 一篇文档\n');
        await tap(1);
        await stored(name, '1');
        await run(`void __rig.go(${JSON.stringify({ session: 'harness-session', args: { path: '记.md' } })})`);
        await until('换到文档', () => run("/一篇文档/.test(document.querySelector('.ca-chrome .cc-tl')?.textContent ?? '')"), 20_000);
        assert.equal(await run("document.getElementById('ca-notice').hidden"), true, '上一份网页的「撤销」不留着');
        await openName();
        await until('名字那一层开了', () => run("Boolean(document.querySelector('.ca-chrome [data-layer=\"name\"] .cc-head'))"));
        assert.equal(await run(`Boolean(document.querySelector(${JSON.stringify(forget)}))`), false, '文档没有这一行');
      },
    },
  ];
}
