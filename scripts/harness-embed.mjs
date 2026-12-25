// 白板里的网页卡片（harness.mjs 的一部分，两种跑法都做）。单独跑：HARNESS_ONLY=embed node scripts/harness.mjs [--ios]。
//
// 真的客户端现在不让视图里再嵌网页，框起不来也不报错；这里的 Chrome 起得来。所以「起不来」要造：net.holdFrames 为真时，入口里先装一段
// （harness-host.mjs 的 HOLD_FRAMES），框照常建出来，但里面的网页一直不载入，口子也就一直不来；window.__releaseFrames() 之后才载入，
// 当作平台放行了。每样都在「起不来」和「起得来」两头各查一遍。卡死的那一种这里造不出来（Chrome 把框放在另一个进程里），
// 用记录里写着「上次没跑完」来代替；记账本身的随机测试在 test/cards.test.mjs。
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { boardPages } from './harness-look.mjs';
import { toolHands } from './board-hands.mjs';
import { editorSource } from '../test/support/editor.mjs';

export const EMBED_CHECKS = ['embed-still', 'embed-link', 'embed-late', 'embed-switch', 'embed-steady', 'embed-held', 'embed-unfinished', 'embed-close', 'embed-unwritten'];

const { embedKey } = await editorSource()('whiteboard-editor/src/elements/embed-start');
const BOARD = 'embed.board.json';
const PIXEL = 'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7';
// 每一处都想跑脚本、去外面取东西，或把样式漏到白板上。外面的文件一共 9 个（同一个只算一次）。
const NASTY = `<!doctype html><html><head><title>什么都想干</title>
<link rel="stylesheet" href="https://leak.example/a.css"><script src="https://leak.example/b.js"></script>
<style>@import "https://leak.example/c.css"; body{background:rgb(1, 2, 3) url(https://leak.example/d.png);color:rgb(250, 250, 250)} .wb-surface,.ca-chrome,html{outline:7px solid rgb(9, 8, 7)} #big{font-size:2rem;width:50vw}
@media (max-width:500px){#big{letter-spacing:3px}}</style></head>
<body onload="parent.postMessage('leak','*');window.__leak=1"><h1 id="big" onclick="window.__leak=1">标题还在</h1>
<img alt="坏图" src="https://leak.example/e.png" onerror="window.__leak=1"><img alt="相对的" src="leak-f.png"><img id="inline" src="${PIXEL}"><img alt="也是 e" src="https://leak.example/e.png">
<a id="js" href="javascript:window.__leak=1">脚本链接</a><svg width="9" height="9" onload="window.__leak=1"><script>window.__leak=1</script><image href="https://leak.example/g.svg" /><circle r="4" /></svg>
<iframe src="https://leak.example/h.html" srcdoc="<script>top.__leak=1</script>"></iframe><object data="https://leak.example/i.swf"></object><embed src="https://leak.example/i.swf">
<form action="https://leak.example/form"><input autofocus name="q"><button>交</button></form><div style="background:url('https://leak.example/d.png')">有底图的一段</div>
<script>window.__leak=1;document.getElementById('big').textContent='脚本改过'</script></body></html>`;
// 每载入一次就存一个新的随机数：数没变，就是没有重来过。
const nonce = (title, text) => `<!doctype html><title>${title}</title><body style="background:#eef6ee"><p id="t">${text}</p><script>t.textContent='脚本跑了';boardEmbed.save({n:Math.random()})</script>`;
const LINKED = `<!doctype html><title>有链接</title><body style="margin:0"><a id="out" href="https://example.com/q3?a=1" style="display:block;height:120px">看明细</a><a id="near" href="local.html" style="display:block;height:60px">相对的</a>`;
const [A, B] = [nonce('甲', '甲的静态样子'), nonce('乙', '乙的静态样子')];
const EMPTY = `<!doctype html><title>只有脚本</title><div id="app"></div><script>app.textContent='脚本画的'</script>`;
const PLAIN = `<!doctype html><title>没有脚本</title><p>这就是全部。</p>`;

const must = (ok, what, seen) => {
  if (!ok) throw new Error(`${what}${seen === undefined ? '' : `：${JSON.stringify(seen)}`}`);
};
const same = (seen, wanted, what) => must(JSON.stringify(seen) === JSON.stringify(wanted), `${what}：应是 ${JSON.stringify(wanted)}，看到`, seen);

export async function embedChecks(h) {
  const { until, sleep, net, IOS } = h;
  const { shot, go } = boardPages(h);
  const { ev, escape } = toolHands(h);
  const book = join(h.STATE, 'cards.json');
  const saved = async () => JSON.parse(await readFile(book, 'utf8').catch(() => '{"runs":{},"stuck":{}}'));
  const layout = (cards) => Object.entries(cards).map(([id, html], n) => ({ id, type: 'html', x: IOS ? 0 : (n % 2) * 360, y: IOS ? n * 280 : Math.floor(n / 2) * 290, w: 340, h: 220, html }));
  /** 整页重新载入，再从示例白板换到一块放着 `cards` 的板。`frames`：框起不起得来；`record`：先写好的起跑记录。 */
  const open = async (cards, { frames = true, record = null } = {}) => {
    await go('sample.board.json');
    await rm(book, { recursive: true, force: true });
    if (record) await writeFile(book, JSON.stringify({ v: 1, runs: {}, stuck: {}, ...record }));
    await writeFile(join(h.WORKSPACE, BOARD), JSON.stringify({ format: 'open-artifacts-whiteboard', version: 1, title: '网页卡片', items: [...layout(cards), { type: 'note', id: 'note', x: 0, y: IOS ? 900 : 640, w: 160, h: 120, color: 'yellow', text: '旁边的便签', tilt: 0 }] }, null, 2));
    net.holdFrames = !frames;
    await h.reload();
    await go(BOARD);
  };
  /** 每张卡片现在什么样：框在不在、看不看得见，替身在不在、画了什么字，下面那行说什么。 */
  const cards = () => ev(`Object.fromEntries([...document.querySelectorAll('#root .wb-html')].map((node) => {
    const frame = node.querySelector('iframe'), still = node.querySelector('.wb-html-still'), note = node.querySelector('.wb-html-note');
    return [node.dataset.wbId, { live: Boolean(frame) && !frame.hasAttribute('data-wb-starting') && !still, frame: Boolean(frame), still: still ? still.shadowRoot.querySelector('ca-body').innerText.trim() : null,
      says: note ? note.querySelector('span').innerText : null, only: note?.hasAttribute('data-wb-only') ?? false, again: Boolean(note?.querySelector('button')) }];
  }))`);
  const become = (what, test) => until(what, async () => { const now = await cards(); return test(now) && now; }, 15_000).catch(async (error) => { throw new Error(`${error.message}：${JSON.stringify(await cards())}`); });
  const live = (...ids) => become(`${ids} 都活了`, (now) => ids.every((id) => now[id]?.live));
  const state = async (id) => (await h.buffer.snapshot((await h.buffer.open({ session: h.SESSION, path: BOARD })).id)).documents.find((one) => one.path === `elements/${id}`)?.data;
  const ran = (id) => until(`${id} 的脚本跑过`, async () => (await state(id))?.state);
  const step = (id, label, run) => h.step(id, label, async () => {
    try {
      return await run();
    } catch (error) {
      await shot(`没过-${id}`);
      throw error;
    } finally {
      net.holdFrames = false;
    }
  });

  await step('embed-still', '框起不来：显示净化后的静态样子，脚本、外面的东西都不剩，写明有几个外部文件没加载', async () => {
    const asked = h.requests.length;
    await open({ nasty: NASTY, empty: EMPTY, plain: PLAIN }, { frames: false });
    const now = await become('三张都说完了', (seen) => seen.nasty?.says?.includes('脚本') && seen.empty?.says);
    must(now.nasty.still.includes('标题还在') && !now.nasty.still.includes('脚本改过'), '替身里的字不对', now.nasty);
    same(now.nasty.says, '这里还跑不了脚本，有 9 个外部文件没加载', '下面那行');
    same([now.empty.still, now.empty.says, now.empty.only], ['', '这里还跑不了脚本', true], '没有脚本就空的那张');
    same([now.plain.still, now.plain.says], ['这就是全部。', null], '没有脚本的那张不出这句话');
    must(Object.values(now).every((one) => !one.live), '框起不来却说是活的', now);
    const left = await ev(`(() => {
      const root = document.querySelector('[data-wb-id="nasty"] .wb-html-still').shadowRoot, all = [...root.querySelectorAll('*')], sheets = root.adoptedStyleSheets.map((sheet) => [...sheet.cssRules].map((rule) => rule.cssText).join(' ')).join(' ');
      const big = root.getElementById('big'), html = root.querySelector('ca-html');
      return {
        bad: all.filter((node) => /^(script|iframe|object|embed|link|style|meta|base)$/.test(node.localName)).map((node) => node.localName),
        on: all.flatMap((node) => [...node.attributes].filter(({ name, value }) => /^on/i.test(name) || /javascript:|leak/i.test(value) || name === 'autofocus' || name === 'action').map(({ name }) => node.localName + ' ' + name)),
        css: /leak|@import/.test(sheets), pictures: [...root.querySelectorAll('img[src]')].map((node) => node.id),
        ran: window.__leak ?? null, top: html.getBoundingClientRect().top - root.host.getBoundingClientRect().top, back: getComputedStyle(html).backgroundColor, big: [getComputedStyle(big).fontSize, getComputedStyle(big).letterSpacing, big.offsetWidth],
        spilled: [document.documentElement, document.querySelector('.wb-surface'), document.querySelector('.ca-chrome')].map((node) => getComputedStyle(node).outlineWidth).includes('7px'),
        focus: document.activeElement?.closest('.wb-html') !== null,
        fetched: performance.getEntriesByType('resource').filter(({ name }) => /leak/.test(name)).map(({ name }) => name),
      };
    })()`);
    same(left, { bad: [], on: [], css: false, pictures: ['inline'], ran: null, top: 0, back: 'rgb(1, 2, 3)', big: ['32px', '3px', 169], spilled: false, focus: false, fetched: [] }, '替身里剩下的');
    same(h.requests.slice(asked).filter((path) => /leak/.test(path)), [], '向插件自己的地址要过');
    same(await saved(), { runs: {}, stuck: {} }, '起不来的地方不碰记录');
    await shot('网页卡片-起不来');
    return `${now.nasty.says}；净化以后没有脚本、事件属性、框和外面的地址，样式没漏到白板上，没有一次请求`;
  });

  await step('embed-link', '替身里的链接交给系统的浏览器，视图留在原处', async () => {
    await open({ linked: LINKED }, { frames: false });
    await become('替身画好了', (now) => now.linked?.still);
    const where = await ev('location.href');
    const opened = h.bridgeOpens.length;
    const at = (id) => ev(`(() => { const r = document.querySelector('[data-wb-id="linked"] .wb-html-still').shadowRoot.getElementById('${id}').getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()`);
    await h.mouseClick(await at('near'));
    await h.mouseClick(await at('out'));
    await until('桥收到 open', async () => h.bridgeOpens.length > opened);
    await sleep(300);
    same(h.bridgeOpens.slice(opened), ['https://example.com/q3?a=1'], '交出去的');
    same(await ev('location.href'), where, '视图的地址');
    await escape();
    return '网页链接经桥交出去一次，相对的点了不动';
  });

  await step('embed-late', '框晚了才起得来：先是静态样子，口子一到自己换成活的，不用重新打开', async () => {
    await open({ a: A, empty: EMPTY }, { frames: false });
    const before = await become('先说跑不了', (now) => now.a?.says && now.empty?.says);
    same([before.a.still, before.a.says, before.a.live], ['甲的静态样子', '这里还跑不了脚本', false], '放行以前');
    must((await state('a')).state === undefined, '还没放行脚本就跑了');
    await ev('window.__marked = 1; window.__releaseFrames()');
    const after = await live('a', 'empty');
    same([after.a.says, after.empty.says], [null, null], '活了以后不再有那句话');
    await ran('a');
    same(await ev('window.__marked'), 1, '页面没有重新载入');
    await go('sample.board.json');
    await go(BOARD);
    await live('a', 'empty');
    return '放行以后两张自己活了，那句话收掉，脚本跑了；换走再换回来也是活的';
  });

  await step('embed-switch', '还没探出来就换到别的白板再换回来：重新探，放行了照样活', async () => {
    await open({ a: A }, { frames: false });
    await go('sample.board.json');
    await go(BOARD);
    await become('说跑不了', (now) => now.a?.says);
    await ev('window.__releaseFrames()');
    await live('a');
    await ran('a');
    return '换回来以后探路的框是新的，放行以后活了';
  });

  await step('embed-steady', '活的卡片：拖动、撤销、重做、旁边的改动都不让里面重来', async () => {
    await open({ a: A, b: B });
    await live('a', 'b');
    const first = [await ran('a'), await ran('b')];
    const from = await state('a');
    await ev(`window.__frames = ['a', 'b'].map((id) => document.querySelector('[data-wb-id="' + id + '"] iframe')); 0`);
    const check = async (what) => {
      await sleep(600); // 存状态要攒 0.4 秒才写
      same([(await state('a')).state, (await state('b')).state], first, `${what}以后里面重来过，存的数`);
      must(await ev(`window.__frames.every((frame, n) => frame === document.querySelector('[data-wb-id="' + ['a', 'b'][n] + '"] iframe'))`), `${what}以后框换过`);
    };
    await h.mouseDrag(await h.center('[data-wb-id="a"] .wb-html-tab'), 40, 60);
    const moved = await until('拖动写进模块', async () => { const now = await state('a'); return (now.x !== from.x || now.y !== from.y) && now; });
    await check('拖动');
    const mod = process.platform === 'darwin' ? 4 : 2;
    await h.key('z', 'KeyZ', 90, mod);
    await until('撤销写进模块', async () => { const now = await state('a'); return now.x === from.x && now.y === from.y; });
    await check('撤销');
    await h.key('z', 'KeyZ', 90, mod | 8);
    await until('重做写进模块', async () => { const now = await state('a'); return now.x === moved.x && now.y === moved.y; });
    await check('重做');
    const id = (await h.buffer.open({ session: h.SESSION, path: BOARD })).id;
    await h.buffer.write(id, [{ op: 'update', path: 'elements/note', patch: { text: '助手改了便签' } }, { op: 'update', path: 'elements/b', patch: { h: 260 } }], { actor: 'agent', session: h.SESSION });
    await until('助手的改动到了画面', async () => (await h.shownText('note'))?.includes('助手改了便签'));
    await check('助手改了大小');
    await escape();
    return '两个框从头到尾是同一个，里面只跑过一次';
  });

  await step('embed-held', '上次卡住过的先不跑，旁边的照常；点「仍要运行」就跑，记录清掉', async () => {
    await open({ a: A, b: B }, { record: { stuck: { [embedKey(A)]: Date.now() - 60_000 } } });
    const now = await become('甲被拦下、乙活了', (seen) => seen.a?.again && seen.b?.live);
    same([now.a.still, now.a.says, now.a.frame], ['甲的静态样子', '上次打开时卡住过，这次先没跑', false], '被拦下的那张');
    must((await state('a')).state === undefined, '拦下的那张脚本还是跑了');
    await shot('网页卡片-上次卡住');
    await h.mouseClick(await h.center('[data-wb-id="a"] .wb-html-again'));
    await live('a');
    await ran('a');
    await until('稳定以后记录是空的', async () => JSON.stringify(await saved()) === JSON.stringify({ v: 1, runs: {}, stuck: {} }), 15_000);
    return '只拦了甲；点了以后跑起来，几秒后记录里两边都空了';
  });

  await step('embed-unfinished', '记录里有没划掉的一笔：正在起跑的那张先不跑，同一页在观察的不受连累', async () => {
    await open({ a: A, b: B }, { record: { runs: { pagedead: { at: Date.now() - 60_000, starting: embedKey(A), watching: [embedKey(B)] } } } });
    const now = await become('甲被拦下、乙活了', (seen) => seen.a?.again && seen.b?.live);
    same(Object.keys((await saved()).stuck), [embedKey(A)], '记成卡住过的');
    return now.a.says;
  });

  await step('embed-close', '刚活就关掉重开：好好关的不算卡住', async () => {
    await open({ a: A, b: B });
    for (let n = 0; n < 3; n += 1) {
      await live('a', 'b');
      await h.reload();
    }
    await live('a', 'b');
    same((await saved()).stuck, {}, '记成卡住过的');
    return '连着重开三次，两张每次都直接活';
  });

  await step('embed-unwritten', '起跑记录读不了、写不进：白板照样打得开，卡片先显示静态样子、写明原因，好了自己跑', async () => {
    await open({ a: A });
    await live('a');
    await until('记录划掉了', async () => Object.keys((await saved()).runs).length === 0, 15_000);
    await rm(book, { force: true });
    await mkdir(book); // 那个名字上放一个目录：读不成，也写不进
    await h.reload();
    await go(BOARD);
    const now = await become('写明没跑', (seen) => seen.a?.says);
    same([now.a.still, now.a.says, now.a.live], ['甲的静态样子', '后台没回应，先没跑', false], '记不上的时候');
    same((await h.shownIds()).sort(), ['a', 'note'], '白板上的东西');
    await rm(book, { recursive: true, force: true });
    await live('a');
    return '记不上时不跑；能写了以后自己跑起来';
  });

  await go('sample.board.json');
  await rm(book, { recursive: true, force: true });
}
