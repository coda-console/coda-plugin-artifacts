// 「样子由谁决定」在真的浏览器里对答案：手写的样张，每一条写明该是哪一条声明赢、从哪来、换个条件是谁。另有几件先后强行摆出来的事：
// 问着的时候整页重来、当场换了一版、动画没停；外面的样式表一次运行只取一次、不带凭据。
// 用法：node scripts/harness-why.mjs [--webkit]。拿真的网页量准不准用 why-rulers.mjs。
import assert from 'node:assert/strict';
import { mkdtemp, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { startWhy } from './why-rig.mjs';

const system = process.argv.includes('--webkit');
const folder = await realpath(await mkdtemp(join(tmpdir(), 'why-')));

/* ---- 样张 ---- */

const sheet = `
@layer base, theme;
:root { --brand: #c2410c; --btn: var(--brand); --gap: 12px; --line: #ddd }
@layer theme { .lay { color: teal; font-size: 15px !important } }
@layer base { .lay { color: navy; font-size: 17px !important } }
.card { padding: var(--gap); border: 1px solid var(--line); border-top-color: red; container-type: inline-size;
  & .in { color: purple; &:hover { color: black } @media (min-width: 100px) { letter-spacing: 1px } }
  background-color: #fafafa;
}
@container (min-width: 200px) { .in { font-weight: 700 } }
@container (min-width: 99999px) { .in { font-weight: 300 } }
@scope (.card) to (.stop) { .sc { text-transform: uppercase } }
:where(#a, #b) p { color: gray } p { color: #333 } :is(#none, p).x { color: #444 } p.x { color: #555 }
.btn { background: var(--btn); color: white; height: 100vh; height: 30px; width: zz(1); border: 0 }
.btn:not(:hover) { opacity: .9 }
.btn:hover, .btn:focus-visible { background: #000 }
.unset { color: unset } .top { color: inherit } .topbg { background-color: inherit }
.log { margin-inline: 5px 9px; margin-left: 1px } .log2 { margin-left: 1px; margin-inline: 5px 9px }
.miss { color: var(--nope, rgb(4, 5, 6)) } .bad { color: var(--gap) } .none { background-color: var(--nope) } .badbg { background: var(--gap) solid }
.anim { animation: go 100s linear infinite } .anim2 { color: green; animation: tint 100s linear infinite paused }
@keyframes go { from { opacity: .2 } to { opacity: .8 } } @keyframes tint { from { color: red } to { color: blue } }
@media print { :root { --brand: #fdba74 } .btn { color: #111 } }
@supports (display: grid) { .sup { display: grid } } @supports (display: zzz) { .sup { display: none } }
nav { color: #222 } nav:hover { color: #999 }
.used { color: olive } .used { font-size: 20px }
.edge { border: 1px solid var(--line); border-color: red }`;
const odd = ({ title = '怪样张', css = sheet } = {}) => `<!doctype html>
<html lang="zh"><head><meta charset="utf-8"><title>${title}</title>
<link rel="stylesheet" href="beside.css"><link rel="stylesheet" href="http://127.0.0.1:9/far.css">
<style>${css}</style>
<style>@import "late.css"; .imp { color: rgb(1, 1, 1) } 
.two { color: rgb(2, 2, 2) }</style>
<style>.sup { color: #123456 }</style>
</head><body>
<div class="card" id="a"><p class="x">一</p><p class="y">二</p><span class="in">里<b class="sc">x</b></span><div class="stop"><span class="sc no">停</span></div></div>
<button class="btn">报名</button><button class="btn own" style="background:#123;color:var(--brand)">行内</button><button class="btn wide" style="width:88px;">宽</button>
<div class="lay">层</div><div style="color:blue"><div class="unset">u</div></div><div class="top">外面没人定</div><div class="topbg">底</div>
<div class="log">l</div><div class="log2">l</div><div class="miss">m</div><div style="color:rgb(8, 8, 8)"><div class="bad">b</div></div><div class="none">n</div><div class="badbg">n</div>
<div class="anim">a</div><div class="anim2">a</div><div class="sup">s</div><div class="beside">旁边</div><div class="deep">再引的</div><div class="imp">引</div><div class="two">二</div>
<nav><a>一</a></nav><input value="x"><h2>标题</h2><table><tr><td bgcolor="#ffeeaa">格</td></tr></table><font color="#aa0000">字</font>
<svg width="20" height="20" fill="red"><rect class="r1" width="9" height="9"/><rect class="r2" width="9" height="9" fill="blue"/></svg><x-box><i>槽</i></x-box>
<div class="far">远</div><ul id="list"></ul><div class="used">一</div><div class="used">二</div><div class="used" hidden>三</div><div class="edge">边</div>
<script>
const box = document.querySelector('x-box').attachShadow({ mode: 'open' });
box.innerHTML = '<style>:host{color:orange;display:block}.s{color:lime}::slotted(i){color:cyan}</style><b class="s">影</b><slot></slot><em>e</em>';
const more = document.createElement('style'); more.textContent = '.lay{letter-spacing:4px}'; document.head.append(more);
document.querySelector('.sup').style.color = 'rgb(7, 7, 7)';
document.getElementById('list').innerHTML = '<li class="used">画的</li>';
document.querySelectorAll('style')[2].sheet.insertRule('.sup { opacity: .5 }', 0);
</script></body></html>`;

// 每条：[指谁, 属性, 该答什么]。答的每一项都要对上（by 是 null 就是浏览器自己的）。
const CASES = [
  ['p.x', 'color', { by: { css: 'color: #444', selector: ':is(#none, p).x' }, up: 0, sure: 'exact' }], // 特异性：:is(#none, p).x 更重
  ['p.y', 'color', { by: { css: 'color: #333' } }],
  ['.lay', 'color', { by: { css: 'color: teal' } }], ['.lay', 'font-size', { by: { css: 'font-size: 17px !important' } }],
  ['.lay', 'letter-spacing', { by: { at: 'script', css: 'letter-spacing: 4px' }, sure: 'guess' }],
  ['.card', 'border-top-color', { by: { css: 'border-top-color: red' } }], ['.card', 'border-left-color', { by: { css: 'border: 1px solid var(--line)' }, vars: [{ name: '--line', by: { reach: { blocks: 1 } } }] }], // .edge 的粗细也写在带 --line 的那条里，颜色另有人管：不算
  ['.edge', 'border-left-width', { by: { css: 'border: 1px solid var(--line)' } }],
  ['.card', 'background-color', { by: { css: 'background-color: #fafafa', selector: '.card' } }], ['.card', 'padding-left', { by: { css: 'padding: var(--gap)' }, now: '12px' }],
  ['.in', 'color', { by: { css: 'color: purple', selector: '.card ▸ & .in' }, later: [{ when: [':hover'], by: { css: 'color: black' } }] }], ['.in', 'letter-spacing', { by: { css: 'letter-spacing: 1px' } }],
  ['.in', 'font-weight', { by: { css: 'font-weight: 700' }, sure: 'likely' }],
  ['.sc', 'text-transform', { by: { css: 'text-transform: uppercase' } }], ['.no', 'text-transform', { by: null }],
  ['.btn', 'background-color', { by: { css: 'background: var(--btn)' }, vars: [{ name: '--btn', vars: [{ name: '--brand', by: { css: '--brand: #c2410c' }, later: [{ when: ['@media print'] }] }] }], later: [{ when: [':hover'], by: { css: 'background: #000' } }] }],
  ['.btn', 'height', { by: { css: 'height: 30px' } }], ['.btn', 'width', { by: null }], ['.btn', 'opacity', { by: { css: 'opacity: .9' } }],
  ['.own', 'background-color', { by: { at: 'tag', css: 'background: #123' } }], ['.own', 'color', { by: { at: 'tag', css: 'color: var(--brand)' }, vars: [{ name: '--brand' }] }], ['.wide', 'width', { by: { at: 'tag', css: 'width: 88px' } }],
  ['.unset', 'color', { by: { at: 'tag', css: 'color: blue' }, up: 1 }],
  ['.top', 'color', { by: { css: 'color: inherit' }, up: 0, loose: true }], ['.topbg', 'background-color', { by: { css: 'background-color: inherit' }, loose: true }],
  ['.log', 'margin-left', { by: { css: 'margin-left: 1px' } }], ['.log2', 'margin-left', { by: { css: 'margin-inline: 5px 9px' } }],
  ['.miss', 'color', { by: { css: 'color: var(--nope, rgb(4, 5, 6))' }, vars: [{ name: '--nope', by: null }] }],
  ['.bad', 'color', { by: { at: 'tag', css: 'color: rgb(8, 8, 8)' }, up: 1, failed: { css: 'color: var(--gap)' }, now: 'rgb(8, 8, 8)' }],
  ['.none', 'background-color', { by: null, failed: { css: 'background-color: var(--nope)' } }], ['.badbg', 'background-color', { by: null, failed: { css: 'background: var(--gap) solid' } }],
  ['.anim', 'opacity', { by: null, moving: true, sure: 'guess' }], ['.anim2', 'color', { by: { css: 'color: green' }, moving: true, sure: 'guess' }], ['.anim2', 'font-size', { sure: 'exact' }],
  ['.sup', 'display', { by: { css: 'display: grid' } }], ['.sup', 'color', { by: { at: 'script', css: 'color: rgb(7, 7, 7)' } }], ['.sup', 'opacity', { by: { at: 'script', css: 'opacity: 0.5' }, sure: 'guess' }],
  ['.beside', 'color', { by: { at: 'file', file: 'beside.css', css: 'color: rgb(10, 20, 30)', selector: '.beside' }, sure: 'guess' }], ['.deep', 'color', { by: { at: 'file', file: 'more.css', css: 'color: rgb(40, 50, 60)' } }],
  ['.imp', 'letter-spacing', { by: { at: 'file', file: 'late.css', css: 'letter-spacing: 6px' } }], ['.imp', 'color', { by: { css: 'color: rgb(1, 1, 1)' } }], ['.two', 'color', { by: { css: 'color: rgb(2, 2, 2)' } }],
  ['nav a', 'color', { by: { css: 'color: #222' }, up: 1, later: [{ when: [':hover'], by: { css: 'color: #999', selector: 'nav:hover' } }] }],
  ['input', 'font-size', { by: null, up: 0 }], ['h2', 'font-size', { by: null, up: 0 }],
  ['td', 'background-color', { by: { at: 'attr', css: 'bgcolor="#ffeeaa"' } }], ['font', 'color', { by: { at: 'attr', css: 'color="#aa0000"' } }],
  ['.r1', 'fill', { by: { at: 'attr', css: 'fill="red"' }, up: 1 }], ['.r2', 'fill', { by: { at: 'attr', css: 'fill="blue"' }, up: 0 }],
  ['x-box', 'color', { by: { at: 'script', css: 'color: orange' } }], ['x-box i', 'color', { by: { at: 'script', css: 'color: cyan' } }],
  ["document.querySelector('x-box').shadowRoot.querySelector('.s')", 'color', { by: { css: 'color: lime' } }], ["document.querySelector('x-box').shadowRoot.querySelector('em')", 'color', { by: { css: 'color: orange' } }],
  ['.used', 'color', { by: { css: 'color: olive', reach: { blocks: 4, seen: 3, names: ['画的', '一', '二'] } } }], ['li', 'font-size', { by: { css: 'font-size: 20px' } }],
  ['.far', 'color', { by: null, sure: 'exact' }], // 那台服务器不在放行的来源里，网页自己也没载入
];

/** `want` 里写了的都要对上；数组只比写了的那几个，在不在里面。 */
function holds(got, want) {
  if (Array.isArray(want)) return Array.isArray(got) && want.every((one) => got.some((its) => holds(its, one)));
  if (typeof want === 'object' && want !== null) return typeof got === 'object' && got !== null && Object.entries(want).every(([key, one]) => holds(got[key], one));
  return got === want;
}

await writeFile(join(folder, 'beside.css'), '@import "more.css";\n.beside { color: rgb(10, 20, 30) }\n');
await writeFile(join(folder, 'more.css'), '.deep { color: rgb(40, 50, 60) }\n');
await writeFile(join(folder, 'late.css'), '.imp { letter-spacing: 6px }\n');
await writeFile(join(folder, 'odd.html'), odd());

let failed = 0;
const step = async (name, go) => {
  try {
    const said = await go();
    console.log(`✓ ${name}${said ? `：${said}` : ''}`);
  } catch (error) {
    failed += 1;
    console.log(`✗ ${name}\n    ${String(error.stack ?? error).split('\n').slice(0, 14).join('\n    ')}`);
  }
};
const h = await startWhy({ folder, webkit: system });
try {
  const id = await h.open('odd.html');
  const lines = odd().split('\n');
  await step(`逐条对答案（${CASES.length} 条）`, async () => {
    const off = [];
    for (const [who, prop, want] of CASES) {
      const got = await h.why(who, [prop]);
      const fact = got?.facts[0];
      // 源码里写着的，行号要指着写着它的那一行，地址要认得
      const line = fact?.by?.at === 'style' && !lines[fact.by.line - 1]?.includes(fact.by.css.replace(/: /, ':').split(':')[1].trim().replace(' !important', '')) ? { line: fact.by.line } : null;
      if (!fact || line || !holds(fact, want)) off.push(`${who} ${prop}：要 ${JSON.stringify(want)}，答 ${JSON.stringify(fact ?? got).slice(0, 700)}${line ? '（行号不对）' : ''}`);
    }
    assert.deepEqual(off, []);
  });
  await step('外面的样式表：问了很多次，一次运行里各只另取一次（外面的表自己引的，浏览器会顺带多取一次），不带凭据', () => {
    for (const [name, times] of [['beside.css', 2], ['late.css', 2], ['more.css', 3]]) {
      const all = h.rig.embeds.asked.filter(({ path }) => path.endsWith(`/${name}`));
      assert.deepEqual(all.map(({ cookie }) => cookie), all.map(() => null));
      assert.equal(all.length, times, `${name}：连网页自己的一次，来了 ${all.length} 次`);
      assert.ok(all.some(({ cors }) => cors), `${name}：另取的那次照跨源的规矩`);
    }
  });
  await step('过渡没停时标明是猜的，停了再问就是准的', async () => {
    await h.inside("void (() => { const one = document.querySelector('.two'); one.style.transition = 'color 1000s linear'; getComputedStyle(one).color; one.style.color = 'rgb(200, 0, 0)'; })()");
    const [during] = (await h.why('.two', ['color'])).facts;
    assert.deepEqual([during.moving, during.sure], [true, 'guess']);
    await h.inside("void document.querySelector('.two').getAnimations().forEach((one) => one.finish())");
    const [after] = (await h.why('.two', ['color'])).facts;
    assert.deepEqual([after.moving, after.now], [undefined, 'rgb(200, 0, 0)']);
    const { words } = await h.why('.anim2');
    assert.match(words, /动画还没停，这个数是猜的/);
    return words;
  });
  // 问话的那一刻把答话扣住，等网页换过了再放：旧的答案一定到得比新的一份晚
  const late = async (next, change) => {
    await h.run('void (rig.hold = true, rig.answers.length = 0)');
    await h.run("void (rig.late = null, rig.view.why((text) => ({ n: 0, text }) && { n: Number(text.slice(0, text.indexOf('<div class=\"two')).match(/<[a-z]/g).length) }, ['font-size']).then((got) => { rig.late = got ?? 'null'; }))");
    await h.until('框里答了', () => h.run("rig.answers.some((one) => one.kind === 'why')"));
    const version = await h.rig.write(id, next);
    await h.until(change, () => h.run(`rig.view.shown()?.text === ${JSON.stringify(next)} && rig.late === null`));
    await h.run('rig.release()');
    return { version, got: await h.until('重问的答来了', () => h.run('rig.late')) };
  };
  const two = (size) => odd().replace('.two { color: rgb(2, 2, 2) }', `.two { color: rgb(2, 2, 2); font-size: ${size}px }`);
  await step('问着的时候文件当场换了一版：答的是新的一版', async () => {
    await h.rig.write(id, two(21));
    await h.until('换上了', () => h.run(`rig.view.shown()?.text.includes('font-size: 21px')`));
    await h.steady();
    const frames = await h.run("document.querySelectorAll('iframe')[0].name");
    const { version, got } = await late(two(33), '当场换上');
    assert.equal(await h.run("document.querySelectorAll('iframe')[0].name"), frames, '没有整页重来');
    assert.deepEqual([got.version, got.facts[0].now, got.facts[0].by.css], [version, '33px', 'font-size: 33px']);
  });
  await step('刚换上、它引的那份样式表还没载完就问：等新的一张用上了才答', async () => {
    Object.assign(h.slow, { name: '/late.css', ms: 400 }); // WebKit 这时算出来的还是旧的那张
    const next = two(35);
    const version = await h.rig.write(id, next);
    await h.until('当场换上', () => h.run(`rig.view.shown()?.text === ${JSON.stringify(next)}`));
    const got = await h.why('.two', ['font-size']);
    h.slow.name = null;
    assert.deepEqual([got.version, got.facts[0].now, got.facts[0].by.css, got.facts[0].sure], [version, '35px', 'font-size: 35px', 'exact']);
  });
  await step('网页刚跑起来、正文末尾的样式表还在路上就问：等它；实在等不来就说读不到、是猜的', async () => {
    for (const [name, ms, want] of [['tail.css', 900, ['rgb(9, 9, 9)', 'color: rgb(9, 9, 9)', false]], ['never.css', 4000, ['rgb(2, 2, 2)', 'color: rgb(2, 2, 2)', true]]]) {
      await writeFile(join(folder, name), '.two { color: rgb(9, 9, 9) !important }');
      Object.assign(h.slow, { name: `/${name}`, ms });
      const next = two(36).replace('</body>', `<link rel="stylesheet" href="${name}"></body>`);
      await h.rig.write(id, next);
      await h.until('整页重来', () => h.run(`rig.view.shown()?.text === ${JSON.stringify(next)}`));
      const [{ now, by, sure }, unread] = await h.run(`rig.view.why((text) => ({ n: [...text.slice(0, text.indexOf('<div class="two')).matchAll(/<[a-z]/g)].length }), ['color']).then((got) => [got.facts[0], got.unread])`);
      h.slow.name = null;
      assert.deepEqual([now, by.css.replace(' !important', ''), unread.includes(name), sure], [...want, 'guess'], name);
    }
  });
  await step('问着的时候网页整页重来：答的是新的一份', async () => {
    const { version, got } = await late(two(44).replace('<body>', '<body><p>多出来的一段</p>'), '整页重来');
    assert.deepEqual([got.version, got.facts[0].now, got.facts[0].by.css], [version, '44px', 'font-size: 44px']);
  });
} finally {
  await h.close();
  await rm(folder, { recursive: true, force: true });
}
console.log(failed === 0 ? '都过了' : `${failed} 项不过`);
process.exit(failed === 0 ? 0 : 1);
