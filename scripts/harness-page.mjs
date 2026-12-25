// 整页打开一份网页，在真的浏览器里走一遍：起跑 → 指一处 → 标记贴着走 → 试调整当场换 → 采纳 → 助手改结构、整页重来、滚回原处 → 看旧版本 → 回来，
// 指着的时候整页重来、问大一圈、空处的一点存成锚再指回去；另有旁边的文件、存储替身、缺几样、窄屏、停和重来、跳走、没有隔离框的客户端。只有能力和框（page-rig.mjs），没有外壳。
// 用法：node scripts/harness-page.mjs [--webkit] [--phone] [--insecure]。--webkit 用系统的 WebKit（只在 macOS 上）；--phone 用手机的大小；
// --insecure 用一个映射到回环的假域名打开，不是安全上下文，和真客户端一样（没有 crypto.randomUUID、crypto.subtle；只有 Chrome 能换域名）。
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chrome, webkit } from './inside-browsers.mjs';
import { mayGo } from './harness-embeds.mjs';
import { startPageRig } from './page-rig.mjs';

const flags = new Set(process.argv.slice(2));
const size = flags.has('--phone') ? { width: 390, height: 844 } : { width: 760, height: 800 };
const { anchorFrom, targetOf } = await import('../plugin/lib/html/anchor.mjs');
const { labelOf } = await import('../plugin/lib/html/say.mjs');
const picture = (color, width) => `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="20"><rect width="${width}" height="20" fill="${color}"/></svg>`;
const TALK = "addEventListener('message', ({ data, source }) => { if (data && data.run) source.postMessage({ ran: data.run, value: (0, eval)(data.code) }, '*'); });";
const sample = ({ color = 'rgb(200, 0, 0)', src = 'img/a.svg', ground = 'img/a.svg', extra = '', words = '第一段的字' } = {}) => `<!doctype html>
<html><head><meta charset="utf-8"><title>样张</title>
<link rel="stylesheet" href="css/side.css">
<style>
:root { --main: ${color}; }
body { margin: 0 }
h1 { color: var(--main); font: 30px/40px sans-serif; margin: 0 }
#ground { height: 20px; background: url(${ground}) }
.tall { height: 1500px }
</style>
<script>${TALK}</script>
<script>
  localStorage.setItem('n', String(Number(localStorage.n || 0) + 1));
  sessionStorage.last = 'x';
  window.stored = [localStorage.length, localStorage.getItem('n'), Object.keys(sessionStorage).join()].join('|');
</script>
<script type="module" src="js/side.mjs"></script>
</head><body>
<h1 id="top">${words}</h1>
<img id="pic" src="${src}" alt=""><img src="img/none.png" alt="">
<div id="ground"></div>
<p class="side">旁边的样式</p>
<button id="b" onclick="this.textContent = '点过了'">点我</button>
<a id="out" href="https://example.com/a">外面</a>
${extra}
<div class="tall"></div><p id="low">下面的一段</p><div class="tall"></div>
</body></html>
`;

const folder = await realpath(await mkdtemp(join(tmpdir(), 'page-site-')));
for (const [name, text] of Object.entries({
  'a.html': sample(), 'stay.html': sample(), 'css/side.css': '@import "deep/more.css"; .side { color: rgb(1, 2, 3) }', 'css/deep/more.css': '.side { letter-spacing: 3px }',
  'js/side.mjs': "import { word } from './deep/word.mjs'; window.module = word;", 'js/deep/word.mjs': "export const word = '载入了';",
  'img/a.svg': picture('red', 40), 'img/b.svg': picture('blue', 60),
})) {
  await mkdir(join(folder, name, '..'), { recursive: true });
  await writeFile(join(folder, name), text);
}
const HOST = flags.has('--insecure') ? 'coda-harness.test' : '127.0.0.1';
if (flags.has('--insecure') && flags.has('--webkit')) throw new Error('系统的 WebKit 换不了域名，--insecure 只能用 Chrome');
const rig = await startPageRig({ workspace: folder, host: HOST });
const browser = await (flags.has('--webkit') ? webkit(size) : chrome({ ...size, guard: mayGo, launch: { args: [`--host-resolver-rules=MAP ${HOST} 127.0.0.1`] } }));
let page;
let calls = 0;
/** 在视图里算一句（可以是异步的）。 */
async function run(code) {
  const n = ++calls;
  await page.evaluate(`void (async () => { try { window.r${n} = JSON.stringify({ value: await (async () => (${code}))() }); } catch (error) { window.r${n} = JSON.stringify({ error: String(error?.stack ?? error) }); } })()`);
  for (const end = Date.now() + 10_000; Date.now() < end; await new Promise((next) => setTimeout(next, 10))) {
    const said = await page.evaluate(`window.r${n} ?? ''`);
    if (!said) continue;
    const { value, error } = JSON.parse(said);
    if (error) throw new Error(error);
    return value;
  }
  throw new Error(`十秒没答：${code}`);
}
const inside = (code) => run(`rig.inside(${JSON.stringify(code)})`);
async function until(what, check, ms = 10_000) {
  let last;
  for (const end = Date.now() + ms; Date.now() < end; await new Promise((next) => setTimeout(next, 20))) {
    last = await check();
    if (last) return last;
  }
  throw new Error(`没等到：${what}；${JSON.stringify(await run('({ state: rig.view.state(), errors: rig.errors, log: rig.log.slice(-6) })'))}`);
}
const state = () => run('rig.view.state()');
const steady = () => until('在跑、是该有的那一份', async () => { const now = await state(); return now.how === 'running' && !now.behind && now; });
/** 画面换成了这一份（写进文件到这一页知道，中间隔着事件流）。 */
const showing = (text) => until('换成这一份', () => run(`rig.view.shown()?.text === ${JSON.stringify(text)}`)).then(steady);
const hear = (kind) => run(`rig.log.findLast((one) => one.heard?.kind === '${kind}')?.heard ?? null`);
const forget = () => run('void (rig.log.length = 0)');
async function open(id, frames) {
  await page?.close();
  page = await browser.open(rig.address(id, frames));
  await until('页面好了', () => page.evaluate('Boolean(window.rig?.ready)'));
}
let bad = 0;
async function step(name, what) {
  const from = Date.now();
  try {
    await what();
    console.log(`过  ${name}（${Date.now() - from} 毫秒）`);
  } catch (error) {
    bad += 1;
    console.log(`不过  ${name}\n    ${String(error.stack ?? error).replaceAll('\n', '\n    ')}`);
  }
}

try {
  const id = await rig.open('a.html');
  await open(id);
  await step('起跑：旁边的样式、模块脚本、图片都在，存储能用，缺的一样报出来', async () => {
    await steady();
    await until('旁边的都来了', async () => (await inside('window.module')) === '载入了');
    assert.equal(await inside('window.stored'), '1|1|last');
    assert.equal(await inside("getComputedStyle(document.querySelector('.side')).color + getComputedStyle(document.querySelector('.side')).letterSpacing"), 'rgb(1, 2, 3)3px');
    assert.equal(await inside("document.getElementById('pic').naturalWidth"), 40);
    await until('缺一样', async () => (await state()).missing === 1);
    assert.deepEqual(await inside('[innerWidth, innerHeight]'), [size.width, size.height], '占满');
  });

  let at;
  await step('指一处，标记贴着走', async () => {
    await run("rig.view.hand.set('listen', { kind: 'listen', scroll: true, words: true })");
    await run("rig.view.hand.set('point', { kind: 'point', on: true })");
    await inside('1'); // 那句话排在前面，这句有回音就是到了
    await until('指中', async () => {
      await page.act({ type: 'move', x: 60, y: 18 });
      await page.act({ type: 'click', x: 60, y: 20 });
      return hear('pointed');
    });
    ({ at } = await hear('pointed'));
    assert.deepEqual([at.tag, at.words, at.wide, at.size.every((one) => one > 0)], ['h1', '第一段的字', size.width, true]);
    await run(`rig.view.hand.set('marks', { kind: 'marks', marks: [{ id: 'm', look: 'mark', text: '1', at: ${JSON.stringify(at)} }] })`);
    await run(`rig.view.hand.set('follow', { kind: 'follow', places: [{ id: 'm', at: ${JSON.stringify(at)} }] })`);
    const where = () => run("rig.log.findLast((one) => one.heard?.kind === 'where')?.heard.places[0]?.rect?.y ?? null");
    await until('报位置', async () => (await where()) === 0);
    await inside('void scrollTo(0, 30)');
    await until('跟着滚', async () => (await where()) === -30);
    await inside('void scrollTo(0, 0)'); // 不在顶上时，浏览器自己会补着滚，看不出挤
    await until('滚回来', async () => (await where()) === 0);
    await inside("void document.body.prepend(Object.assign(document.createElement('div'), { id: 'pushed', style: 'height:100px' }))");
    await until('跟着挤', async () => (await where()) === 100);
    await inside("void document.getElementById('pushed').remove()");
  });

  await step('标记开着连续滚：跟得上，不被当成说得太多', async () => {
    for (let i = 0; i < 40; i += 1) {
      await page.act({ type: 'wheel', x: 200, y: 300, by: i < 30 ? 60 : -200 });
      await new Promise((next) => setTimeout(next, 25));
    }
    await until('回到顶上', async () => (await inside('scrollY')) === 0);
    await until('标记也回来了', async () => (await run("rig.log.findLast((one) => one.heard?.kind === 'where')?.heard.places[0]?.rect?.y ?? null")) === 0);
    assert.ok(await run("rig.log.filter((one) => one.heard?.kind === 'where').length") > 20);
    assert.equal((await state()).how, 'running');
  });

  const text = await rig.text(id);
  await step('试调整：当场换，点开的、滚到哪都在，换的图也取得到；不试了就还原', async () => {
    await inside("void (window.kept = 7, document.getElementById('b').click(), scrollTo(0, 400))");
    const tried = text.replace('--main: rgb(200, 0, 0)', '--main: rgb(0, 0, 200)').replaceAll('img/a.svg', 'img/b.svg');
    await run(`rig.view.trial(${JSON.stringify(tried)})`);
    await steady();
    assert.equal((await state()).trial, 'on');
    assert.equal(await inside("getComputedStyle(document.getElementById('top')).color"), 'rgb(0, 0, 200)');
    await until('新图', async () => (await inside("document.getElementById('pic').naturalWidth")) === 60);
    assert.ok(rig.embeds.asked.filter(({ path, status }) => path.endsWith('/img/b.svg') && status === 200).length >= 1);
    assert.deepEqual(await inside("[window.kept, document.getElementById('b').textContent, scrollY]"), [7, '点过了', 400]);
    await run('rig.view.trial(null)');
    await steady();
    assert.equal(await inside("getComputedStyle(document.getElementById('top')).color"), 'rgb(200, 0, 0)');
  });

  const adopted = text.replace('--main: rgb(200, 0, 0)', '--main: rgb(0, 120, 0)');
  await step('采纳：画面不动；撤销当场换回去', async () => {
    await run(`rig.view.trial(${JSON.stringify(adopted)})`);
    await steady();
    await rig.write(id, adopted);
    await until('算数了', async () => (await state()).trial === 'none');
    assert.deepEqual(await inside("[window.kept, scrollY, getComputedStyle(document.getElementById('top')).color]"), [7, 400, 'rgb(0, 120, 0)']);
    await rig.write(id, text);
    await until('换回去', async () => (await inside("getComputedStyle(document.getElementById('top')).color")) === 'rgb(200, 0, 0)');
    assert.equal(await inside('window.kept'), 7);
  });

  await step('试的那一份换了结构：说试不了，画面不动', async () => {
    await run(`rig.view.trial(${JSON.stringify(text.replace('<button', '<i>x</i><button'))})`);
    await until('试不了', async () => (await state()).trial === 'cannot');
    assert.deepEqual([(await state()).behind, await inside('window.kept')], [false, 7]);
    await run('rig.view.trial(null)');
  });

  const wide = sample({ extra: '<p id="new">助手加的一段</p>' });
  let first; // 改结构以前的那一版
  await step('助手改结构：整页重来，滚回原处，标记再说一遍', async () => {
    await forget();
    const version = await rig.write(id, wide, 'agent');
    first = version - 1;
    await showing(wide);
    assert.equal(await inside("Boolean(document.getElementById('new'))"), true);
    assert.equal(await inside('window.kept ?? null'), null, '是新的一页');
    await until('滚回去', async () => (await inside('scrollY')) === 400);
    await until('标记还在', async () => (await run("rig.log.findLast((one) => one.heard?.kind === 'where')?.heard.places[0]?.rect?.y ?? null")) === -400);
    assert.equal(await run("document.querySelectorAll('iframe').length"), 1);
  });

  const point = async (x, y) => {
    await forget();
    await inside('1');
    return until('指中', async () => {
      await page.act({ type: 'move', x: x - 2, y });
      await page.act({ type: 'click', x, y });
      return hear('pointed');
    });
  };
  const ring = async (target, up) => {
    await forget();
    assert.equal(await run(`rig.view.hand.say({ kind: 'ring', at: ${JSON.stringify(target)}, up: ${up} })`), true);
    return until('答大一圈', () => hear('ring'));
  };
  await step('整页重来以后还在指；问大一圈有答；换掉时还没答的补一句没有', async () => {
    await until('人滚回顶上', async () => { // 刚重来的头几秒，网页自己滚的会被还原回去，人滚的不会
      await page.act({ type: 'wheel', x: 200, y: 300, by: -600 });
      return (await inside('scrollY')) === 0;
    });
    await new Promise((next) => setTimeout(next, 700)); // 滚到顶会回弹，没停下时落点会偏几个像素
    const { at: heading } = await point(130, 20); // 点过的那一点上摆着标记了，换个地方
    assert.equal(heading.tag, 'h1', '没有再说一遍 point，还指得中');
    const out = await ring(heading, 1);
    assert.deepEqual([out.up, out.at.tag, out.more], [1, 'body', false]);
    assert.deepEqual((await ring({ ...heading, n: 9999 }, 1)).at, null);
    await forget();
    await run(`(rig.view.hand.say({ kind: 'ring', at: ${JSON.stringify(heading)}, up: 1 }), rig.view.stop())`); // 同一拍里停：框来不及答
    assert.deepEqual(await hear('ring'), { kind: 'ring', at: null, up: 1, more: false });
    await run('rig.view.again()');
    await steady();
  });

  await step('空处的一点：存成锚，整页重来、上面多了几行以后还指着那一点', async () => {
    // 刚重来的框可能还没排版，量出来全是 0，点就落在别处
    const tall = await until('排好了', () => inside("(({ x, y, width }) => document.readyState === 'complete' && width > 0 && { x, y })(document.querySelector('.tall').getBoundingClientRect())"));
    const { at: blank } = await point(tall.x + 100, tall.y + 60);
    assert.deepEqual([blank.empty, blank.spot.length], [true, 2]);
    const saved = JSON.parse(JSON.stringify(anchorFrom(wide, blank)));
    assert.match(labelOf(wide, saved), /空白处$/);
    const target = targetOf(wide, saved).at;
    assert.deepEqual([target.n, target.spot, target.empty], [blank.n, blank.spot, true]);
    await run(`rig.view.hand.set('follow', { kind: 'follow', places: [{ id: 'b', at: ${JSON.stringify(target)} }] })`);
    const where = () => run("rig.log.findLast((one) => one.heard?.kind === 'where')?.heard.places.find((one) => one.id === 'b')?.rect ?? null");
    /** 那一点在它那一块里的几成。 */
    const share = ({ y, height, spot }) => (spot.y - y) / height;
    const was = await until('报那一点', where);
    assert.ok(Math.abs(was.spot.x - tall.x - 100) < 2 && Math.abs(was.spot.y - tall.y - 60) < 3, JSON.stringify([was, tall]));
    const more = wide.replace('<img id="pic"', '<p id="more" style="height:70px;margin:0">多一行</p><img id="pic"');
    await rig.write(id, more, 'agent');
    await showing(more);
    assert.deepEqual(targetOf(more, saved).at, target, '编号没变，说的还是那一句');
    const now = await until('长高了再报', async () => { const one = await where(); return one && one.height > was.height + 50 && one; });
    assert.ok(Math.abs(share(now) - blank.spot[1]) < 0.002, JSON.stringify([was, now, blank.spot]));
    await rig.write(id, wide, 'agent');
    await showing(wide);
    await run("rig.view.hand.set('follow', null)");
  });

  await step('不指了：人按一下网页，外壳听得到，网页自己也收到', async () => {
    await run("rig.view.hand.set('point', { kind: 'point', on: false })");
    await run("rig.view.hand.set('listen', { kind: 'listen', scroll: true, words: true, press: true })");
    await inside('1');
    const button = await inside("(({ x, y, width, height }) => ({ x: x + width / 2, y: y + height / 2 }))(document.getElementById('b').getBoundingClientRect())");
    await forget();
    await until('按了一下', async () => {
      await page.act({ type: 'click', ...button });
      return hear('pressed');
    });
    assert.equal(await inside("document.getElementById('b').textContent"), '点过了');
  });

  await step('看旧版本，再回来', async () => {
    assert.equal(await run(`rig.view.look(${first})`), true);
    await showing(text);
    assert.deepEqual([await inside("Boolean(document.getElementById('new'))"), await run('rig.view.shown().version')], [false, first]);
    await run('rig.view.look(null)');
    await showing(wide);
    assert.deepEqual([await inside("Boolean(document.getElementById('new'))"), await run('rig.view.shown().version ?? null')], [true, null]);
  });

  await step('外壳给窄了：网页跟着变窄，不重来', async () => {
    await inside('void (window.kept = 8)');
    await run("void (document.getElementById('place').style.width = '320px')");
    await until('变窄', async () => (await inside('innerWidth')) === 320);
    assert.equal(await inside('window.kept'), 8);
    await run("void (document.getElementById('place').style.width = '')");
  });

  if (flags.has('--insecure')) await step('不是安全上下文', async () => {
    assert.deepEqual(await run('[isSecureContext, typeof crypto.randomUUID, typeof crypto.subtle]'), [false, 'undefined', 'undefined']);
    assert.equal(await inside('isSecureContext'), false);
  });

  await step('停、重来；网页自己跳走被拦在原处，照样在跑；没拦住的停下来，给静态样子；链接交给外面', async () => {
    await run('rig.view.stop()');
    await until('静态样子', () => run("Boolean(!document.querySelector('iframe') && [...document.querySelectorAll('#place *')].some((one) => one.shadowRoot))"));
    assert.deepEqual([(await state()).how, (await state()).reason], ['stopped', 'asked']);
    await run('rig.view.again()');
    await steady();
    await inside('void scrollTo(0, 0)');
    const link = await inside("(({ x, y, width, height }) => ({ x: x + width / 2, y: y + height / 2 }))(document.getElementById('out').getBoundingClientRect())");
    await until('打开外面的', async () => {
      await page.act({ type: 'click', ...link });
      return (await run('rig.opened.at(-1) ?? null')) === 'https://example.com/a';
    });
    await inside('void (window.stayed = 1)');
    // 去网上的只在 WebKit 上看：Chrome 先被视图的 frame-src 挡住，换成它自己的错误页，轮不到台子来拦。
    for (const code of [...(flags.has('--webkit') ? ["location.href = 'https://example.com/away'"] : []), "location.href = 'stay.html'", 'location.reload()']) {
      await inside(`void (${code})`);
      await new Promise((next) => setTimeout(next, 300));
      assert.deepEqual([await inside('window.stayed'), (await state()).how], [1, 'running'], code);
    }
    if (!flags.has('--webkit')) { // Chrome 里 about:blank 拦不住，拿它当没拦住的那一种
      await inside("void (location.href = 'about:blank')");
      await until('停了', async () => (await state()).how === 'stopped');
      assert.equal((await state()).reason, 'navigated');
      await run('rig.view.again()');
      await steady();
    }
  });

  await step('稳定以后划掉记着的，没有报错', async () => {
    await until('划掉', async () => (await run('rig.view.state().how')) === 'running');
    assert.deepEqual(await run('rig.errors'), []);
  });

  for (const frames of ['update', 'no']) {
    await step(`没有隔离框（${frames}）：静态样子，网页的脚本不跑`, async () => {
      const asked = rig.embeds.asked.length;
      await open(await rig.open('stay.html'), frames);
      await until('说清楚', async () => (await state()).how === frames);
      await until('画出来', () => run("[...document.querySelectorAll('#place *')].some((one) => one.shadowRoot?.textContent.includes('第一段的字'))"));
      assert.deepEqual([rig.embeds.asked.length, await run('rig.errors')], [asked, []]);
    });
  }
} finally {
  await browser.close();
  await rig.close();
  await rm(folder, { recursive: true, force: true });
}
console.log(bad === 0 ? '全过' : `${bad} 步不过`);
process.exit(bad === 0 ? 0 : 1);
