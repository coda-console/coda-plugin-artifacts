// 在无头 Chrome 里验证：真按键、CDP 的组字接口，一边套远端改动。
//   node docs/spike/markdown-editor/build.mjs <目录> && node docs/spike/markdown-editor/verify.mjs <目录>
// 每项检查打印 ✓ 或 ✗ 和实际看到的东西；「对照」项故意关掉一个保护，应当看到坏结果，证明检查不是空过。
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { launch } from '../../../scripts/cdp.mjs';

const dir = process.argv[2];
const url = pathToFileURL(join(dir, 'harness.html')).href;
const browser = await launch();
console.log((await browser.version()).product);
const results = [];
let page;

async function check(name, run) {
  try {
    const seen = await run();
    results.push(true);
    console.log(`✓ ${name}${seen ? `  ${seen}` : ''}`);
  } catch (error) {
    results.push(false);
    console.log(`✗ ${name}\n    ${String(error.message ?? error).split('\n').slice(0, 8).join('\n    ')}`);
  }
}
const ev = (code) => page.evaluate(code);
const call = (name, ...args) => ev(`h.${name}(${args.map((arg) => JSON.stringify(arg)).join(',')})`);
const start = (raw, options = {}) => call('start', raw, options);
const wait = (ms) => call('sleep', ms);
const undoKey = () => page.key('z', { modifiers: process.platform === 'darwin' ? 4 : 2 });
const redoKey = () => page.key('z', { modifiers: (process.platform === 'darwin' ? 4 : 2) | 8 });

page = await browser.page({ width: 800, height: 700 });
await page.goto(url);

const DOC = '# 题\n\n第一段。\n\n第二段。\n';
const at = (text) => DOC.indexOf(text) + text.length;

await check('光标：远端在光标前插字，光标跟着走；正好在光标处插，光标留在前面；在后面插，不动', async () => {
  const got = [];
  for (const [find, replace] of [['# 题', '# 标题'], ['第一段', '第一段（远）'], ['第二段', '第二段（远）']]) {
    await start(DOC);
    await call('select', at('第一段'));
    await call('agent', find, replace);
    assert.equal(await call('saved'), true);
    const [head] = await call('selection');
    const text = await call('text');
    got.push(text.slice(head - 3, head) + '|' + text.slice(head, head + 3));
    assert.equal(text.slice(0, head).endsWith('第一段'), true, got.at(-1));
  }
  return got.join('  ');
});

await check('选区：远端插在选区里，选区扩大且两端没动；远端改掉选中的字，选区不越界', async () => {
  await start(DOC);
  const from = DOC.indexOf('第一段');
  await call('select', from, from + 4);
  await call('agent', '第一段。', '第一（远）段。');
  assert.equal(await call('saved'), true);
  let [anchor, head] = await call('selection');
  const inside = (await call('text')).slice(anchor, head);
  assert.equal(inside, '第一（远）段。');
  await call('agent', '第一（远）段。', '换掉了。');
  assert.equal(await call('saved'), true);
  [anchor, head] = await call('selection');
  const after = (await call('text')).slice(anchor, head);
  return `插在里面后选中「${inside}」；整句换掉后选中「${after}」`;
});

await check('撤销只退自己打的，远端的留着；重做回来（真按键 Cmd/Ctrl+Z）', async () => {
  await start(DOC);
  await call('select', at('第一段'));
  await page.type('mine');
  await call('agent', '第二段', '第二段（远）');
  assert.equal(await call('saved'), true);
  await undoKey();
  assert.equal(await call('text'), '# 题\n\n第一段。\n\n第二段（远）。\n');
  await redoKey();
  assert.equal(await call('text'), '# 题\n\n第一段mine。\n\n第二段（远）。\n');
  assert.equal(await call('saved'), true);
  assert.equal(await call('server'), '# 题\n\n第一段mine。\n\n第二段（远）。\n');
  await undoKey();
  await undoKey();
  assert.equal(await call('text'), '# 题\n\n第一段。\n\n第二段（远）。\n', '撤到底也不能把远端的撤掉');
});

await check('撤销：远端紧挨着自己打的字插进来，撤掉的仍只是自己的', async () => {
  await start(DOC);
  await call('select', at('第一段'));
  await page.type('ab');
  assert.equal(await call('saved'), true);
  await call('agent', '第一段ab', '第一段ab（远）');
  assert.equal(await call('saved'), true);
  await undoKey();
  assert.equal(await call('text'), '# 题\n\n第一段（远）。\n\n第二段。\n');
});

await check('对照：远端改动记进撤销时，撤销会退掉别人的字', async () => {
  await start(DOC, { undoRemote: true });
  await call('select', at('第一段'));
  await page.type('mine');
  await call('agent', '第二段', '第二段（远）');
  assert.equal(await call('saved'), true);
  await undoKey();
  const text = await call('text');
  assert.equal(text.includes('（远）'), false, text);
  return '撤一次，助手的字没了';
});

await check('组字中来了远端改动：先不套，组字不断；上屏后两边都在，拼音没进文件', async () => {
  await start(DOC);
  await call('select', at('第一段'));
  await page.compose('n');
  await page.compose('ni');
  assert.equal(await call('composing'), true, '组字没开始，这项检查就是空的');
  await call('agent', '第二段', '第二段（远）');
  await call('agent', '# 题', '# 标题');
  await wait(1500);
  assert.equal(await call('composing'), true);
  assert.equal(await call('applied'), 0);
  assert.equal(await call('server'), '# 标题\n\n第一段。\n\n第二段（远）。\n', '拼音不能交上去');
  await page.compose('nih');
  await page.compose('nihao');
  assert.equal(await call('composing'), true);
  await page.insert('你好');
  assert.equal(await call('saved'), true);
  assert.equal(await call('server'), '# 标题\n\n第一段你好。\n\n第二段（远）。\n');
  assert.deepEqual(await call('composition'), ['compositionstart', 'compositionend']);
  const [head] = await call('selection');
  assert.equal((await call('text')).slice(0, head).endsWith('第一段你好'), true);
  await undoKey();
  assert.equal(await call('text'), '# 标题\n\n第一段。\n\n第二段（远）。\n', '撤销退掉整个词，远端的留着');
});

await check('对照：关掉「组字中先不套」，远端改动在组字中间就进了编辑器', async () => {
  await start(DOC, { ignoreComposing: true });
  await call('select', at('第一段'));
  await page.compose('ni');
  assert.equal(await call('composing'), true);
  await call('agent', '第一段', '远端：第一段');
  await wait(600);
  const applied = await call('applied');
  const still = await call('composing');
  await page.compose('nihao');
  await page.insert('你好');
  await wait(600);
  assert.ok(applied > 0);
  return `套了 ${applied} 次，套完时还在组字=${still}，事件 ${JSON.stringify(await call('composition'))}，结果 ${JSON.stringify(await call('text'))}`;
});

await check('组字中来的远端改动正好改了同一行', async () => {
  await start(DOC);
  await call('select', at('第一段'));
  await page.compose('zhong');
  await call('agent', '第一段。', '第一段，远端接着写。');
  await wait(600);
  await page.compose('zhongwen');
  await page.insert('中文');
  assert.equal(await call('saved'), true);
  const text = await call('text');
  assert.ok(text.includes('中文') && text.includes('远端接着写') && !text.includes('zhong'), text);
  return JSON.stringify(text.split('\n').filter((line) => line.includes('第一段')));
});

await check('一边打 200 个字、助手一边连着改二十次：两边一致，一个字不少', async () => {
  const paragraphs = ['甲段：', '乙段：', '丙段：'];
  await start(paragraphs.join('\n\n') + '\n', { delay: 40, idleMs: 60, maxMs: 250 });
  await call('select', paragraphs[0].length);
  let typed = '';
  let agent = '';
  for (let i = 0; i < 200; i += 1) {
    const char = 'abcdefghij'[i % 10];
    await page.type(char);
    typed += char;
    if (i % 10 === 5) {
      const next = `${agent}助${i}；`;
      await call('agent', `丙段：${agent}`, `丙段：${next}`);
      agent = next;
    }
  }
  assert.equal(await call('saved', 15_000), true);
  const expected = `甲段：${typed}\n\n乙段：\n\n丙段：${agent}\n`;
  assert.equal(await call('server'), expected);
  assert.equal(await call('text'), expected);
  assert.deepEqual((await call('state')).conflicts, []);
  return `套远端 ${await call('applied')} 次，光标仍在自己那段末尾=${(await call('selection'))[0] === paragraphs[0].length + typed.length}`;
});

await check('同一句两边都改：两份都在，标出一处冲突', async () => {
  await start('周五发布。\n');
  await call('select', 1);
  await page.type('mo');
  await call('agent', '周五', '下周二');
  assert.equal(await call('saved'), true);
  const state = await call('state');
  assert.equal(state.conflicts.length, 1);
  return JSON.stringify(await call('text'));
});

await check('滚到中间时，远端在上面插 30 行：看着的那一行不跳', async () => {
  const long = Array.from({ length: 300 }, (_, i) => `第 ${i} 行 ${'内容'.repeat(i % 7)}`).join('\n') + '\n';
  await start(long);
  await call('scrollTo', long.indexOf('第 150 行'));
  await wait(300);
  await call('select', long.indexOf('第 155 行'));
  await wait(300);
  const before = await call('top');
  await call('agent', '第 10 行', `第 10 行\n${'新插的一行\n'.repeat(30)}`);
  assert.equal(await call('saved'), true);
  await wait(300);
  const after = await call('top');
  assert.equal(after.line, before.line);
  assert.ok(Math.abs(after.offset - before.offset) <= 2, `${before.offset} → ${after.offset}`);
  return `顶上一直是「${after.line.slice(0, 8)}…」，scrollTop ${before.scrollTop} → ${after.scrollTop}`;
});

// ---- 1 MB ----
const BLOCK = '## 小节标题 heading\n\n这是一段中文正文，夹着 **粗体**、*斜体*、`代码` 和 [链接](https://example.com)。The quick brown fox jumps over the lazy dog.\n\n- 列表项一\n- 列表项二\n\n```js\nconst x = 1;\n```\n\n';
const BIG = BLOCK.repeat(Math.ceil(1_048_576 / Buffer.byteLength(BLOCK)));
for (const [label, throttle, raw] of [['1 MB', 1, BIG], ['1 MB、CPU 限到四分之一', 4, BIG], ['1 MB、CRLF', 1, BIG.replace(/\n/g, '\r\n')]]) {
  await check(`${label}：打开和打字`, async () => {
    await page.call('Emulation.setCPUThrottlingRate', { rate: throttle });
    const opened = await ev(`(() => { const t = performance.now(); h.start(${JSON.stringify(raw)}, { idleMs: 800, maxMs: 5000 }); void document.body.offsetHeight; return performance.now() - t; })()`);
    await call('select', BIG.indexOf('这是一段', BIG.length >> 1) + 4);
    await ev('h.scrollTo(h.selection()[0])');
    await wait(1500);
    await ev('h.watchKeys()');
    for (let i = 0; i < 60; i += 1) {
      await page.type('x');
      await wait(25);
    }
    await wait(300);
    const keys = await call('keyTimes');
    const times = await ev(`h.syncTimes(${JSON.stringify(raw)})`);
    assert.equal(await call('saved', 20_000), true);
    await page.call('Emulation.setCPUThrottlingRate', { rate: 1 });
    return `${(Buffer.byteLength(raw) / 1048576).toFixed(2)} MB；打开 ${opened.toFixed(0)} ms；按键到排版完 中位 ${keys.handled.median} / p95 ${keys.handled.p95} ms（${keys.handled.count} 次）；到下一帧 中位 ${keys.frame.median} / p95 ${keys.frame.p95} ms；一次同步的主线程耗时 ${JSON.stringify(times)}`;
  });
}

// ---- 沙盒框 ----
await check('在 sandbox="allow-scripts"、来源不透明的框里能跑，不发任何网络请求', async () => {
  const html = readFileSync(join(dir, 'harness.html'), 'utf8').replace('</body>', `<script>(async()=>{h.start('框里。\\n');h.select(2);h.agent('框里','沙盒框里');const ok=await h.saved();parent.postMessage({ok,origin:location.origin,text:h.text()},'*')})().catch(e=>parent.postMessage({error:String(e)},'*'))</script></body>`);
  const outer = await browser.page();
  await outer.goto('data:text/html;charset=utf-8,' + encodeURIComponent('<!doctype html><meta charset=utf-8><body><script>window.got=new Promise(r=>addEventListener("message",e=>r(e.data)))</script><iframe sandbox="allow-scripts" style="width:600px;height:500px"></iframe>'));
  await outer.evaluate(`document.querySelector('iframe').srcdoc = ${JSON.stringify(html)}`);
  const got = await outer.evaluate('got');
  assert.deepEqual(got, { ok: true, origin: 'null', text: '沙盒框里。\n' });
  assert.deepEqual(outer.requests.filter((one) => /^https?:/.test(one)), []);
  // 验证页一打开就聚焦编辑器，浏览器对框里的自动聚焦会提示一句，和本项无关。
  assert.deepEqual(outer.problems.filter((one) => !one.includes('focus-without-user-activation')), []);
});

// ---- 普通输入框对照 ----
await check('对照（普通 textarea）：程序改了它的值以后，原生撤销', async () => {
  const plain = await browser.page();
  await plain.goto('data:text/html;charset=utf-8,' + encodeURIComponent('<!doctype html><meta charset=utf-8><textarea id=t></textarea>'));
  const got = [];
  for (const how of ['t.value = t.value + " [远端]"', 't.setRangeText(" [远端]", t.value.length, t.value.length)']) {
    await plain.evaluate('t.value = ""; t.focus()');
    await plain.type('abc');
    await plain.evaluate(how);
    await plain.evaluate('t.setSelectionRange(3, 3)');
    await plain.evaluate('document.execCommand("undo")');
    got.push(`${how.startsWith('t.value') ? '赋值' : 'setRangeText'} 后撤销一次 → ${JSON.stringify(await plain.evaluate('t.value'))}`);
  }
  return got.join('；');
});

const errors = page.problems.filter((one) => !/Violation/.test(one));
await check('控制台没有报错、没有网络请求', async () => {
  assert.deepEqual(errors, []);
  assert.deepEqual(page.requests.filter((one) => /^https?:/.test(one)), []);
});

await browser.close();
console.log(`\n${results.filter(Boolean).length} 项通过，${results.filter((ok) => !ok).length} 项失败`);
process.exitCode = results.every(Boolean) ? 0 : 1;
