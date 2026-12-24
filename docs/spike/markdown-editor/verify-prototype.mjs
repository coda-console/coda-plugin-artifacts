// 把能点的样子用真的鼠标点一遍（手机宽度），再放进沙盒框里乱点一阵。
//   node docs/spike/markdown-editor/verify-prototype.mjs <目录>
import assert from 'node:assert/strict';
import { readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { launch } from '../../../scripts/cdp.mjs';

const file = join(process.argv[2], 'prototype.html');
const browser = await launch();
let failed = 0;
async function check(name, run) {
  try {
    const seen = await run();
    console.log(`✓ ${name}${seen ? `  ${seen}` : ''}`);
  } catch (error) {
    failed += 1;
    console.log(`✗ ${name}\n    ${String(error.message).split('\n').slice(0, 6).join('\n    ')}`);
  }
}
const page = await browser.page({ width: 360, height: 700, mobile: true, scale: 2 });
const ev = (code) => page.evaluate(code);
const wait = (ms) => ev(`new Promise(r=>setTimeout(r,${ms}))`);
/** 点第 `index` 个匹配 `selector`（可带文字）的元素：先确认点到的就是它。 */
async function tap(selector, text = '', index = 0) {
  const at = await ev(`(() => {
    const node = [...document.querySelectorAll(${JSON.stringify(selector)})].filter((one) => one.textContent.includes(${JSON.stringify(text)}))[${index}];
    if (!node) return null;
    node.scrollIntoView({ block: 'nearest' });
    const box = node.getClientRects()[0];
    const x = box.left + Math.min(box.width / 2, 40), y = box.top + box.height / 2;
    const hit = document.elementFromPoint(x, y);
    return { x, y, ok: node === hit || node.contains(hit) };
  })()`);
  assert.ok(at, `没有 ${selector} ${text}`);
  assert.ok(at.ok, `${selector} ${text} 被别的东西挡住了`);
  await page.click(at.x, at.y);
  await wait(250);
}
const doc = () => ev('demo.view.state.doc.toString()');
const same = async () => {
  for (let i = 0; i < 100; i += 1) {
    if (await ev('demo.sync.state().status === "saved" && demo.server.now().text === demo.view.state.doc.toString()')) return;
    await wait(100);
  }
  assert.fail('一直没存好');
};

await check('文件不超过 3 MB', async () => {
  const size = statSync(file).size;
  assert.ok(size <= 3 * 1024 * 1024);
  return `${(size / 1024).toFixed(0)} KB`;
});
await page.goto(pathToFileURL(file).href);
await wait(1500);

// ---- 批注里的面板 ----
const inPanel = (code) => ev(`(() => { const root = document.querySelector('.tune-host').shadowRoot; ${code} })()`);
/** 用真鼠标点面板里的元素（在 shadow root 里），`at` 是横向点在几成处。 */
async function press(selector, text = '', at = 0.5) {
  const spot = await inPanel(`
    const node = [...root.querySelectorAll(${JSON.stringify(selector)})].find((one) => one.textContent.includes(${JSON.stringify(text)}));
    if (!node) return null;
    node.scrollIntoView({ block: 'center' });
    const box = node.getBoundingClientRect();
    const x = box.left + 0.5 + (box.width - 1) * ${at}, y = box.top + box.height / 2;
    const hit = root.elementFromPoint(x, y);
    return { x, y, ok: !!hit && (node === hit || node.contains(hit) || hit.contains(node)) };`);
  assert.ok(spot, `面板里没有 ${selector} ${text}`);
  assert.ok(spot.ok, `面板里的 ${selector} ${text} 被别的东西挡住了`);
  await page.click(spot.x, spot.y);
  await settled();
}
const state = () => ev('demo.tune.state()');
/** 等面板没有在算的。 */
async function settled() {
  await wait(60);
  for (let i = 0; i < 200; i += 1) {
    if (await ev('!demo.tune.state() || demo.tune.state().pending === 0')) return wait(60);
    await wait(50);
  }
  assert.fail('面板一直在算');
}
const overlayText = () => ev('demo.tune.shownText()');
const button = (label) => inPanel(`return [...root.querySelectorAll('.cds-tune-actions button')].find((one) => one.textContent === ${JSON.stringify(label)}).disabled`);
const mod = process.platform === 'darwin' ? 4 : 2;
let original;
/** 真的那份有没有被碰过：文字、撤销步数、光标、滚动、服务端。 */
const real = () => ev('JSON.stringify([demo.view.state.doc.toString(), demo.undoDepth(), demo.view.state.selection.main.head, demo.view.scrollDOM.scrollTop, demo.server.now().text])');

await check('开场：面板在助手那句话下面，什么都没变，「采纳」按不动', async () => {
  await same();
  original = await doc();
  assert.equal(await ev('document.querySelectorAll(".card:not(.overview) .tune-host").length'), 1);
  assert.equal(await ev('document.querySelector(".tune-host").previousElementSibling.textContent.includes("做了一块面板")'), true);
  assert.equal((await state()).showing, false);
  assert.deepEqual([await button('采纳'), await button('还原')], [true, true]);
  assert.equal(await ev('document.documentElement.scrollWidth'), 360);
});
await check('点预设、切换、拖滑块、选卡片：盖着的那份变样，真的那份一点没动', async () => {
  const before = await real();
  await press('button', '发到群里');
  assert.ok((await overlayText()).includes('离线模式下周四照常发。'));
  assert.ok((await ev('document.querySelectorAll(".tune-view .tune-new").length')) > 0);
  // 没处理的冲突在盖着的那份上照样标着两份。
  assert.ok((await ev('document.querySelectorAll(".tune-view .cm-line.conflict.mine").length')) > 0);
  assert.ok((await ev('document.querySelectorAll(".tune-view .cm-line.conflict.theirs").length')) > 0);
  await press('label', '官方');
  assert.ok((await overlayText()).includes('离线模式可以按原计划'));
  await press('.cds-tune-slider', '', 1);
  assert.equal((await state()).inputs.brief, 1);
  assert.ok(!(await overlayText()).includes('## 附录'));
  await press('label', '先说背景');
  const text = await overlayText();
  assert.ok(text.indexOf('## 背景') < text.indexOf('## 本周结论'));
  assert.equal(await real(), before);
  assert.deepEqual([await button('采纳'), await button('还原')], [false, false]);
});
await check('「还原」和关气泡都恢复原样；再打开接着上次的取值看', async () => {
  const before = await real();
  await press('.cds-tune-actions button', '还原');
  assert.deepEqual([await overlayText(), (await state()).dirty], [null, false]);
  assert.equal(await ev('document.querySelector(".tune-view").hidden'), true);
  await press('button', '发到群里');
  await tap('.card:not(.overview) [aria-label="关闭"]');
  assert.equal(await ev('document.querySelector(".tune-view").hidden'), true);
  assert.equal(await real(), before);
  await ev('demo.showThread("p1")');
  await settled();
  assert.ok((await overlayText()).includes('离线模式下周四照常发。'));
});
await check('「采纳」写进正文、存好，撤销一步退回原样、控件跟着回去，重做又回来', async () => {
  const wanted = await overlayText();
  const depth = await ev('demo.undoDepth()');
  await press('.cds-tune-actions button', '采纳');
  await same();
  assert.equal(await doc(), wanted);
  assert.equal(await ev('demo.undoDepth()'), depth + 1);
  assert.equal(await overlayText(), null);
  assert.ok((await inPanel('return root.querySelector(".cds-tune-note").textContent')).startsWith('已采纳 · 口语'));
  await ev('demo.view.focus()');
  await page.key('z', { modifiers: mod });
  await same();
  assert.equal(await doc(), original);
  await wait(300);
  assert.equal((await state()).inputs.tone, 'official');
  await page.key('z', { modifiers: mod | 8 });
  await same();
  assert.equal(await doc(), wanted);
  await wait(300);
  assert.equal((await state()).inputs.tone, 'casual');
});
await check('采纳之后接着调：从采纳前的样子算，不越叠越多；调回原样再采纳就是原文', async () => {
  await press('label', '官方');
  await press('.cds-tune-slider', '', 0);
  await press('.cds-tune-actions button', '采纳');
  await same();
  assert.equal(await doc(), original);
});
await check('看效果时一打字就回到真的文档，打的字落在原来的光标处', async () => {
  await ev('demo.view.dispatch({ selection: { anchor: 0 } })');
  await press('button', '发到群里');
  assert.notEqual(await overlayText(), null);
  await ev('demo.view.focus()');
  await page.insert('新');
  await wait(400);
  assert.equal(await overlayText(), null);
  assert.equal(await doc(), `新${original}`);
  await page.key('z', { modifiers: mod });
  await same();
});
await check('点盖着的正文：回到真的文档，气泡关掉，光标落在点的地方', async () => {
  await ev('demo.showThread("p1")');
  await press('button', '发到群里');
  const spot = await ev(`(() => { const line = [...document.querySelectorAll('.tune-view .cm-line')].find((one) => one.textContent.startsWith('## 本周结论')); const box = line.getBoundingClientRect(); return { x: box.left + 60, y: box.top + box.height / 2 }; })()`);
  await page.click(spot.x, spot.y);
  await wait(400);
  assert.equal(await ev('document.querySelector(".card:not(.overview)").hidden'), true);
  assert.equal(await ev('document.querySelector(".tune-view").hidden'), true);
  assert.equal(await ev('demo.view.state.doc.lineAt(demo.view.state.selection.main.head).text'), '## 本周结论');
  assert.equal(await doc(), original);
});
await check('看效果时助手改了别处：效果按新的正文重算，采纳后两边的改动都在', async () => {
  await ev('demo.showThread("p1")');
  await press('button', '发到群里');
  await ev(`demo.server.edit((text) => text.replace('周四凌晨有例行升级', '周四凌晨一点有例行升级'))`);
  for (let i = 0; i < 100 && !(await doc()).includes('凌晨一点'); i += 1) await wait(50);
  await settled();
  assert.ok((await overlayText()).includes('凌晨一点') && (await overlayText()).includes('离线模式下周四照常发。'));
  assert.ok((await inPanel('return root.querySelector(".cds-tune-note").textContent')).includes('重算'));
  await press('.cds-tune-actions button', '采纳');
  await same();
  assert.ok((await doc()).includes('凌晨一点') && (await doc()).includes('离线模式下周四照常发。'));
  await ev('demo.view.focus()');
  await page.key('z', { modifiers: mod });
  await same();
  assert.equal(await doc(), original.replace('周四凌晨有例行升级', '周四凌晨一点有例行升级'));
  original = await doc();
});
await check('滚到中间看效果再还原：真的那份滚动位置不动', async () => {
  await ev('demo.closeCards(); demo.view.scrollDOM.scrollTop = 260');
  await wait(300);
  const top = await ev('demo.view.scrollDOM.scrollTop');
  await ev('demo.showThread("p1")');
  await wait(500);
  await press('.cds-tune-actions button', '还原');
  await press('button', '发到群里');
  await press('.cds-tune-actions button', '还原');
  assert.equal(await ev('demo.view.scrollDOM.scrollTop'), top);
  await ev('demo.view.scrollDOM.scrollTop = 0');
});
await check('渲染预览里也看得到效果', async () => {
  await ev('demo.showThread("p1")');
  await press('button', '发到群里');
  await ev('demo.setPreview(true)');
  await wait(300);
  assert.ok(await ev('document.querySelector(".preview").textContent.includes("离线模式下周四照常发。")'));
  await press('.cds-tune-actions button', '还原');
  assert.ok(await ev('document.querySelector(".preview").textContent.includes("离线模式可以按原计划")'));
  await ev('demo.closeCards(); demo.setPreview(false)');
});

const struck = () => ev('[...document.querySelectorAll(".tune-view .tune-struck, .tune-view .tune-struck-in")].map((one) => one.textContent)');
/** 盖着的那份里某一行离它顶上多远。 */
const lineTop = (text, root = '.tune-view') => ev(`(() => { const line = [...document.querySelectorAll('${root} .cm-line')].find((one) => one.textContent === ${JSON.stringify(text)}); return line ? Math.round(line.getBoundingClientRect().top - line.closest('.cm-scroller').getBoundingClientRect().top) + 0 : null; })()`); // 加 0：-0 传不回来
await check('删掉的内容两种画法能当场换：划线保留原文；看到的和采纳的文字不变', async () => {
  await ev('demo.closeCards(); demo.showThread("p1")');
  await press('button', '给老板看');
  const text = await overlayText();
  assert.ok((await ev('document.querySelectorAll(".tune-view .tune-gap, .tune-view .tune-gap-end").length')) > 0);
  assert.deepEqual(await struck(), []);
  await tap('.demo button', '划线');
  assert.equal(await overlayText(), text);
  const gone = (await struck()).join('\n');
  assert.ok(gone.includes('## 附录') && gone.includes('订单查询补了联合索引。'), gone);
  assert.equal(await ev('document.querySelectorAll(".tune-view .tune-gap, .tune-view .tune-gap-end").length'), 0);
  // 换掉的旧说法也划着。
  await press('label', '口语');
  assert.ok((await struck()).some((one) => one.includes('可以按原计划')));
  await tap('.demo button', '短线');
  assert.deepEqual(await struck(), []);
  await press('.cds-tune-actions button', '还原');
});
await check('划线画法下：进出看效果、拖滑块，看着的那一行不跳', async () => {
  await ev('demo.closeCards(); demo.view.scrollDOM.scrollTop = 0');
  await tap('.demo button', '划线');
  await ev('demo.showThread("p1")');
  await wait(400);
  await ev(`demo.view.dispatch({ effects: [] }); demo.view.scrollDOM.scrollTop = demo.view.lineBlockAt(demo.view.state.doc.toString().indexOf('## 风险')).top + demo.view.documentPadding.top`);
  await wait(300);
  const was = await lineTop('## 风险', '.editor > .cm-editor');
  await press('.cds-tune-slider', '', 0.5);
  const first = await lineTop('## 风险');
  assert.ok(Math.abs(first - was) <= 2, `进看效果：${was} → ${first}`);
  await press('.cds-tune-slider', '', 1);
  const second = await lineTop('## 风险');
  assert.ok(Math.abs(second - was) <= 2, `拖到底：${was} → ${second}`);
  await tap('.demo button', '短线');
  const third = await lineTop('## 风险');
  assert.ok(Math.abs(third - was) <= 2, `换画法：${was} → ${third}`);
  await press('.cds-tune-actions button', '还原');
  await ev('demo.closeCards(); demo.view.scrollDOM.scrollTop = 0');
});
await check('段落里只删一句：短线画在那一行上，划线把那句划在原处', async () => {
  await ev(`demo.server.edit((text) => text.replace('超时率到了百分之三。\\n排查下来', '超时率到了百分之三。排查下来'))`);
  for (let i = 0; i < 100 && !(await doc()).includes('百分之三。排查'); i += 1) await wait(50);
  await ev('demo.showThread("p1")');
  await press('.cds-tune-slider', '', 1);
  const marked = await ev('[...document.querySelectorAll(".tune-view .tune-gap")].map((one) => one.textContent)');
  assert.ok(marked.some((one) => one.startsWith('上周压测时')), JSON.stringify(marked));
  await tap('.demo button', '划线');
  const inline = await ev('[...document.querySelectorAll(".tune-view .tune-struck-in")].map((one) => [one.textContent, one.closest(".cm-line").textContent])');
  assert.ok(inline.some(([gone, line]) => gone.includes('连接池太小') && line.startsWith('上周压测时')), JSON.stringify(inline));
  await tap('.demo button', '短线');
  await press('.cds-tune-actions button', '还原');
});

await check('开场的那处冲突还在，三处底色、三枚图钉', async () => {
  await ev('demo.closeCards()');
  await wait(300);
  assert.equal(await ev('demo.sync.conflicts().length'), 1);
  assert.equal(await ev('document.querySelectorAll(".mark-comment").length'), 3);
  assert.equal(await ev('document.querySelectorAll(".pin").length'), 3);
});
await check('点带底色的字：出气泡；回复进得去；打勾后底色和图钉消失', async () => {
  await tap('.mark-comment', '超时率');
  assert.ok(await ev('!document.querySelector(".card:not(.overview)").hidden'));
  await tap('.card input');
  await page.insert('补在附录');
  await tap('.card [aria-label="发送"]');
  assert.equal(await ev('document.querySelectorAll(".card:not(.overview) .message").length'), 3);
  await tap('.card [aria-label="标记为已解决"]');
  await wait(200);
  assert.equal(await ev('document.querySelectorAll(".mark-comment").length'), 2);
  assert.equal(await ev('document.querySelectorAll(".pin").length'), 2);
});
await check('总览里看得到脱锚的那条，点开是气泡并引着原话', async () => {
  await tap('header [aria-label="全部批注"]');
  assert.ok((await ev('document.querySelector(".overview").textContent')).includes('原文已改动'));
  await tap('.overview .row', '预计能省两天人力');
  assert.equal(await ev('document.querySelector(".card:not(.overview) blockquote").textContent'), '预计能省两天人力');
  await tap('.card:not(.overview) [aria-label="关闭"]');
});
await check('留那份：只剩助手的那句，标记消失，撤销能退回来', async () => {
  await tap('.version button', '留那份');
  await same();
  const text = await doc();
  assert.ok(text.includes('周五上午发布') && !text.includes('周三上午发布'), text);
  assert.equal(await ev('document.querySelectorAll(".version").length'), 0);
  await ev('demo.view.focus()');
  await page.key('z', { modifiers: process.platform === 'darwin' ? 4 : 2 });
  assert.ok((await doc()).includes('周三上午发布'));
});
await check('让助手改一段：改到的行上底色，光标和滚动不动', async () => {
  await ev('demo.view.dispatch({ selection: { anchor: 8 } }); demo.view.scrollDOM.scrollTop = 0');
  const before = await ev('JSON.stringify([demo.view.state.selection.main.head, demo.view.scrollDOM.scrollTop])');
  await tap('.demo button', '让助手改一段');
  await wait(600);
  assert.ok((await ev('document.querySelectorAll(".cm-line.fresh").length')) >= 1);
  assert.equal(await ev('JSON.stringify([demo.view.state.selection.main.head, demo.view.scrollDOM.scrollTop])'), before);
  await wait(3200);
  assert.equal(await ev('document.querySelectorAll(".cm-line.fresh").length'), 0);
});
await check('让助手和我改同一句：出现冲突，留这份只剩我的', async () => {
  await same();
  const had = await ev('demo.sync.conflicts().length');
  await tap('.demo button', '让助手和我改同一句');
  await wait(1800);
  assert.equal(await ev('demo.sync.conflicts().length'), had + 1);
  const mine = await ev('demo.sync.conflicts().at(-1).mine');
  const theirs = await ev('demo.sync.conflicts().at(-1).theirs');
  await ev(`demo.sync.resolve(demo.sync.conflicts().at(-1).id, 'mine')`);
  await same();
  const text = await doc();
  assert.ok(text.includes(mine.trim()) && !text.includes(theirs.trim()), text);
});
await check('「改同一句」连点十次，每次都多出一处冲突', async () => {
  await same();
  for (let i = 0; i < 10; i += 1) {
    const had = await ev('demo.sync.conflicts().length');
    await ev('demo.sameSentence()');
    await wait(1500);
    assert.equal(await ev('demo.sync.conflicts().length'), had + 1, `第 ${i + 1} 次`);
    await ev(`demo.sync.resolve(demo.sync.conflicts().at(-1).id, 'mine')`);
    await same();
  }
});
await check('预览：渲染出标题和链接，链接点了不跳；切回编辑原文没变', async () => {
  await ev(`demo.view.dispatch({ changes: { from: demo.view.state.doc.length, insert: '\\n[手册](https://example.com/runbook)\\n' }, userEvent: 'input' })`);
  await same();
  const before = await doc();
  await tap('.seg button', '预览');
  assert.ok(await ev('!!document.querySelector(".preview h1") && !!document.querySelector(".preview a")'));
  await tap('.preview a');
  assert.ok((await ev('location.href')).endsWith('prototype.html'));
  await tap('.seg button', '编辑');
  assert.equal(await doc(), before);
});
await check('没有报错和网络请求', async () => {
  assert.deepEqual(page.problems, []);
  assert.deepEqual(page.requests.filter((one) => !/^(file|data|blob):/.test(one)), []);
});

await check('放进 sandbox="allow-scripts" 的框里乱点乱打 60 下：最后两边一致，没有报错', async () => {
  const chaos = `<script>(async()=>{const errors=[];addEventListener('error',e=>errors.push(e.message));addEventListener('unhandledrejection',e=>errors.push(String(e.reason)));
  const sleep=ms=>new Promise(r=>setTimeout(r,ms));let seed=7,panel=0;const rand=n=>(seed=(seed*48271)%2147483647)%n;
  for(let i=0;i<60;i++){const roll=rand(10);const buttons=()=>[...document.querySelectorAll('.demo button')];
    if(roll<2)buttons()[0].click();else if(roll<4)buttons()[1].click();
    else if(roll<6){const at=rand(demo.view.state.doc.length+1);demo.view.dispatch({changes:{from:at,insert:'字'+i},userEvent:'input'});}
    else if(roll===6){const list=demo.sync.conflicts();if(list.length)demo.sync.resolve(list[rand(list.length)].id,rand(2)?'mine':'theirs');}
    else if(roll===7)demo.setPreview(rand(2)===1);else if(roll===8&&rand(2))demo.toggleOverview();
    else{demo.showThread(rand(4)?'p1':'t'+(1+rand(3)));await sleep(300);const host=document.querySelector('.card:not([hidden]) .tune-host');
      if(host)for(let j=0;j<3;j++){const all=[...host.shadowRoot.querySelectorAll('button,input[type=radio]')].filter(x=>!x.disabled);if(all.length){all[rand(all.length)].click();panel++;await sleep(rand(300));}}}
    await sleep(rand(400));}
  await sleep(4000);
  parent.postMessage({errors,panel,status:demo.sync.state().status,same:demo.server.now().text===demo.view.state.doc.toString(),conflicts:demo.sync.conflicts().length,origin:location.origin},'*')})()</script></body>`;
  const html = readFileSync(file, 'utf8').replace(/<\/body>/, () => chaos);
  const outer = await browser.page({ width: 380, height: 700 });
  await outer.goto('data:text/html;charset=utf-8,' + encodeURIComponent('<!doctype html><meta charset=utf-8><body style="margin:0"><script>window.got=new Promise(r=>addEventListener("message",e=>r(e.data)))</script><iframe sandbox="allow-scripts" style="width:360px;height:690px;border:0"></iframe>'));
  await outer.evaluate(`document.querySelector('iframe').srcdoc = ${JSON.stringify(html)}`);
  const got = await outer.evaluate('got');
  assert.deepEqual(got.errors, []);
  assert.equal(got.origin, 'null');
  assert.equal(got.status, 'saved', JSON.stringify(got));
  assert.equal(got.same, true);
  assert.deepEqual(outer.problems.filter((one) => !one.includes('focus-without-user-activation')), []);
  assert.deepEqual(outer.requests.filter((one) => /^https?:/.test(one)), []);
  assert.ok(got.panel > 8, `面板只点到了 ${got.panel} 次`);
  return `剩 ${got.conflicts} 处冲突标记，点了面板 ${got.panel} 次`;
});

await browser.close();
console.log(failed === 0 ? '全部通过' : `${failed} 项失败`);
process.exitCode = failed === 0 ? 0 : 1;
