// 文档面板的采纳回答丢到了总时限，不知道写没写成：打的字照常存，撤销历史里占着一步，连上查清了再收尾。
// 整套接到底（support/tune-page.mjs），正文和撤销历史是编辑器自己的。
import assert from 'node:assert/strict';
import test from 'node:test';
import { waitFor } from './support/mock-coda.mjs';
import { format, tunePage } from './support/tune-page.mjs';

const LONG = '第二段说得很细，细到不必要。';
const SHORT = '第二段。';
const DOC = `# 题\n\n第一段。\n\n${LONG}\n\n第三段。\n\n第四段。\n`;
// 0.6 只把第二段说短，1 连第三段也说短。
const COMPUTE = `(inputs, artifact, kit) => [
  ...(inputs.brief > 0.5 ? kit.replace(${JSON.stringify(LONG)}, ${JSON.stringify(SHORT)}) : []),
  ...(inputs.brief > 0.8 ? kit.replace('第三段。', '三。') : []),
]`;
const short = (text) => text.replace(LONG, SHORT);
const shortest = (text) => short(text).replace('第三段。', '三。');
const early = (text) => text.replace('第四段。', '第四段。早。');
const titled = (text) => text.replace('# 题', '# 题目');

const setup = (t) => tunePage(t, { content: DOC, compute: COMPUTE, anchor: '第一段。', real: true, controls: [{ id: 'brief', kind: 'slider', label: '详略', min: 0, max: 1, step: 0.1, value: 0 }] });

async function draw(page, brief) {
  const drawn = page.draws();
  page.panel.set({ brief });
  await waitFor(() => page.draws() > drawn && page.panel.state().ready, '效果画出来');
}
/** 回答没丢的那一份，前面做的一样。 */
async function normal(t) {
  const env = await setup(t);
  const page = await env.open();
  page.type(early(page.value()));
  await env.onDisk(early(DOC));
  await draw(page, 1);
  await page.panel.adopt();
  return {
    ...env, page,
    async is(text) {
      await waitFor(() => page.value() === text, `正文没到：${JSON.stringify(page.value())}`);
      await env.onDisk(text);
    },
  };
}
/** 采纳而回答都丢了（`commits`：到底写没写成）。人先在第四段打过字。`unheard`：写进去的字这一页也还没听说。 */
async function unsure(t, commits, { brief = 1, unheard = false } = {}) {
  const env = await setup(t);
  const page = await env.open();
  page.type(early(page.value()));
  await env.onDisk(early(DOC));
  await draw(page, brief);
  const outage = env.net.outage(commits);
  page.deaf = unheard;
  await page.panel.adopt();
  assert.deepEqual([page.panel.state().busy, page.panel.state().unsure, page.panel.state().problem], [false, 1, null]);
  return {
    ...env, page, outage,
    async known() {
      outage.over();
      await waitFor(() => page.panel.state().unsure === 0, '弄清了', 15_000);
    },
    /** 正文、文件里都是 `text`。 */
    async is(text) {
      await waitFor(() => page.value() === text, `正文没到：${JSON.stringify(page.value())}`);
      await env.onDisk(text);
    },
  };
}

test('写成了：不确定期间打的字照常存；查到后撤销先退字、再退采纳，重做回得来', async (t) => {
  const { page, known, is } = await unsure(t, 'written');
  await is(shortest(early(DOC)));
  page.type(titled(page.value()));
  await is(titled(shortest(early(DOC))));
  assert.equal(page.panel.unsure, '还不确定写进去没有，连上就查');
  await known();
  assert.deepEqual([page.panel.state().adopted, page.panel.state().problem], [{ brief: 1 }, null]);
  page.undo();
  await is(shortest(early(DOC)));
  page.undo();
  await is(early(DOC));
  page.undo();
  await is(DOC);
  assert.deepEqual(page.can(), { undo: false, redo: true });
  page.redo();
  page.redo();
  await is(shortest(early(DOC)));
  page.redo();
  await is(titled(shortest(early(DOC))));
  assert.equal(page.can().redo, false);
});

test('没写成：打的字照常存；说没写进去，撤销只退打过的字，占的那一步不为它亮按钮；再点照样采纳', async (t) => {
  const { page, known, is } = await unsure(t, 'never');
  page.type(titled(page.value()));
  await is(titled(early(DOC)));
  await known();
  assert.equal(page.panel.state().news, format.words.lost);
  page.undo();
  await is(early(DOC));
  page.undo();
  await is(DOC);
  assert.equal(page.can().undo, false);
  page.redo();
  page.redo();
  await is(titled(early(DOC)));
  assert.equal(page.can().redo, false);
  await draw(page, 1);
  await page.panel.adopt();
  await is(titled(shortest(early(DOC))));
  page.undo();
  await is(titled(early(DOC)));
});

test('一直查不到：打字、撤销、重做照常，字一直在存；面板能用，也能关掉', async (t) => {
  const { page, is, net } = await unsure(t, 'written');
  net.refuse('/adoptions');
  await is(shortest(early(DOC)));
  for (const mark of ['甲', '乙', '丙']) {
    page.type(page.value().replace('# 题', `# 题${mark}`));
    await is(page.value());
  }
  const typed = page.value();
  page.undo();
  await is(typed.replace('丙', ''));
  page.redo();
  await is(typed);
  // 改动已经在正文里：撤到占的那一步停下等，不越过它去退更早的；按重做取消。
  for (let n = 0; n < 4; n += 1) page.undo();
  await is(shortest(early(DOC)));
  assert.deepEqual(page.can(), { undo: true, redo: true });
  page.redo();
  assert.equal(page.can().redo, true); // 打过的三个字还能重做
  for (const mark of ['甲', '乙', '丙']) page.redo();
  await is(typed);
  assert.equal(page.can().redo, false);
  assert.equal(page.panel.state().unsure, 1);
  page.panel.reset();
  assert.equal(page.panel.state().busy, false);
  page.panel.close();
});

/** 改动还没到这一页时撤过了占的那一步（退的是更早打的字），随后字到了。 */
async function passedIt(t) {
  const env = await unsure(t, 'written', { unheard: true });
  env.page.undo();
  env.page.hear();
  await env.is(shortest(DOC));
  return env;
}

test('查清之前撤到了占的那一步之前：这一下退前面打的字；查到后重做过来，再撤退的是采纳', async (t) => {
  const { page, known, is } = await passedIt(t);
  await known();
  page.redo();
  await is(shortest(early(DOC)));
  assert.equal(page.can().redo, false);
  page.undo();
  await is(early(DOC));
  page.undo();
  await is(DOC);
});

test('撤过占的那一步又打了字，它从历史里没了：查到后补在最上面', async (t) => {
  const { page, known, is } = await passedIt(t);
  page.type(titled(page.value()));
  await is(titled(shortest(DOC)));
  await known();
  page.undo();
  await is(titled(DOC));
  page.undo();
  await is(DOC);
});

/** 写进去的字后来被别处改过一处，撤销采纳退成什么样：查清后和平常的采纳得一字不差。 */
async function undoneAfterRewrite({ page, is, agent }) {
  await agent('三。', '第三段另写了一句。');
  await is(shortest(early(DOC)).replace('三。', '第三段另写了一句。'));
  page.undo();
  await waitFor(() => page.value().includes(LONG), '第二段换回来了');
  const text = page.value();
  assert.ok(text.includes('另写了一句'), text);
  return text;
}
async function usual(t) {
  const env = await normal(t);
  await env.is(shortest(early(DOC)));
  return undoneAfterRewrite(env);
}

test('查到时还有能重做的步子：那时换不了，重做那一摞一空就换成平常的一步', async (t) => {
  const env = await unsure(t, 'written');
  const { page, known, is } = env;
  await is(shortest(early(DOC)));
  page.type(titled(page.value()));
  await is(titled(shortest(early(DOC))));
  page.undo();
  await is(shortest(early(DOC)));
  await known();
  page.type(titled(page.value()));
  await is(titled(shortest(early(DOC))));
  page.undo();
  await is(shortest(early(DOC)));
  assert.equal(await undoneAfterRewrite(env), await usual(t));
});

test('占的那一步重做回来、是最后一步重做：也换成平常的一步', async (t) => {
  const env = await passedIt(t);
  const { page, known, is } = env;
  await known();
  page.redo();
  await is(shortest(early(DOC)));
  assert.equal(await undoneAfterRewrite(env), await usual(t));
});

test('查清之前撤过占的那一步、查清之后才打字：采纳补在最上面，撤得掉', async (t) => {
  const { page, known, is } = await passedIt(t);
  await known();
  page.type(titled(page.value()));
  await is(titled(shortest(DOC)));
  page.undo();
  await is(titled(DOC));
  page.undo();
  await is(DOC);
  assert.equal(page.can().undo, false);
});

test('撤到它时改到的几处挤着能重做的步子：照样整次退掉，重做先放回采纳，再放回那一步', async (t) => {
  const { page, known, is } = await unsure(t, 'written');
  await is(shortest(early(DOC)));
  page.type(page.value().replace('三。', '三改。'));
  await is(shortest(early(DOC)).replace('三。', '三改。'));
  page.undo();
  await is(shortest(early(DOC)));
  await known();
  page.undo();
  await is(early(DOC));
  page.redo();
  await is(shortest(early(DOC)));
  page.redo();
  await is(shortest(early(DOC)).replace('三。', '三改。'));
  assert.equal(page.can().redo, false);
  for (const text of [shortest(early(DOC)), early(DOC), DOC]) {
    page.undo();
    await is(text);
  }
  assert.equal(page.can().undo, false);
});

test('查到之后和平常的采纳一样：写进去的字后来被改过一处，撤销的结果两条路一字不差', async (t) => {
  const after = async (lost) => {
    const env = await (lost ? unsure(t, 'written') : normal(t));
    const { page, is, agent } = env;
    await is(shortest(early(DOC)));
    if (lost) await env.known();
    await agent('三。', '第三段另写了一句。');
    await is(shortest(early(DOC)).replace('三。', '第三段另写了一句。'));
    page.undo();
    await waitFor(() => page.value().includes(LONG), '第二段换回来了');
    const text = page.value();
    assert.ok(text.includes('另写了一句'), text);
    return text;
  };
  assert.equal(await after(true), await after(false));
});

test('不确定的时候关掉气泡，查清了再打开：停在采纳的取值上，撤销那一步也在', async (t) => {
  const { page, outage, net, is } = await unsure(t, 'written');
  await is(shortest(early(DOC)));
  page.panel.close();
  const asked = net.calls.length;
  outage.over();
  await waitFor(() => net.calls.slice(asked).some((path) => path.includes('/operations/')), '关着的时候查过了', 15_000);
  page.reopen();
  await waitFor(() => page.panel.state().unsure === 0, '弄清了', 15_000);
  assert.deepEqual([page.panel.state().adopted, page.panel.state().inputs, page.panel.state().dirty, page.panel.state().news], [{ brief: 1 }, { brief: 1 }, false, null]);
  page.undo();
  await is(early(DOC));
});

test('不确定的时候又采纳一次（先的那次写成了）：各退各的', async (t) => {
  const { page, outage, is } = await unsure(t, 'written', { brief: 0.6 });
  await is(short(early(DOC)));
  outage.over(); // 第一次还没查到
  await draw(page, 1);
  await page.panel.adopt();
  // 弹指之间第一次也查到了：效果重画过，面板请人再看一眼。
  if (page.panel.state().news === format.words.stale) await page.panel.adopt();
  await is(shortest(early(DOC)));
  await waitFor(() => page.panel.state().unsure === 0, '弄清了', 15_000);
  assert.deepEqual(page.panel.state().adopted, { brief: 1 });
  page.undo();
  await is(short(early(DOC)));
  page.undo();
  await is(early(DOC));
});

test('提交堵在路上，查过说没写进去之后才落进去：补上撤销的那一步', async (t) => {
  const { page, outage, known, is } = await unsure(t, 'late');
  await known();
  assert.equal(page.panel.state().news, format.words.lost);
  await outage.deliver();
  await is(shortest(early(DOC)));
  await waitFor(() => page.panel.state().adopted?.brief === 1 && page.panel.state().unsure === 0, '认出来了', 15_000);
  page.undo();
  await is(early(DOC));
});

for (const commits of ['written', 'never']) {
  test(`提交还按着时打的字和采纳改到同一处，回答又丢了（其实${commits === 'written' ? '写成了' : '没写成'}）：打的字一个不少`, async (t) => {
    const env = await setup(t);
    const page = await env.open();
    await draw(page, 1);
    const outage = env.net.outage(commits);
    const release = env.net.holdBefore('/commit');
    const adopting = page.panel.adopt();
    await waitFor(() => env.net.calls.some((path) => path.endsWith('/commit')), '交了');
    page.type(page.value().replace('第三段。', '第三段！人改的。'));
    release();
    await adopting;
    assert.equal(page.panel.state().unsure, 1);
    await waitFor(async () => (await env.stored()) === page.value() && page.value().includes('人改的'), '打的字存进去了');
    outage.over();
    await waitFor(() => page.panel.state().unsure === 0, '弄清了', 15_000);
    await waitFor(async () => (await env.stored()) === page.value(), '两边一致');
    const merged = commits === 'written' ? shortest(DOC).replace('三。', '三！人改的。') : DOC.replace('第三段。', '第三段！人改的。');
    assert.equal(page.value(), merged);
    while (page.can().undo) page.undo();
    await env.onDisk(DOC);
    while (page.can().redo) page.redo();
    await env.onDisk(merged);
  });
}
