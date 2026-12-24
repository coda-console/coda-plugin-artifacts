// 默认取值就会改内容的面板：刚给时打开直接看到效果（只看不写），给了以后内容又变过、采纳过、以前没记版本的不画。
// 用文档面板的测试页（真的缓冲层和服务、能力、控制器）；白板走的是同一段共用代码。
import assert from 'node:assert/strict';
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';
import { sleep, waitFor } from './support/mock-coda.mjs';
import { tunePage } from './support/tune-page.mjs';

const LONG = '第二段说得很细，细到不必要。';
const SHORT = '第二段。';
const DOC = `# 题\n\n第一段。\n\n${LONG}\n\n第三段。\n`;
const COMPUTE = `(inputs, artifact, kit) => (inputs.brief > 0.5 ? kit.replace(${JSON.stringify(LONG)}, ${JSON.stringify(SHORT)}) : [])`;
const short = DOC.replace(LONG, SHORT);

/** `value`：控件默认停在哪；过半就改内容。 */
const setup = (t, value = 0.8) => tunePage(t, { content: DOC, compute: COMPUTE, anchor: '第一段。', controls: [{ id: 'brief', kind: 'slider', label: '详略', min: 0, max: 1, step: 0.1, value }] });
const offered = (page) => waitFor(() => page.panel.state().ready, '打开就画出来');
/** 该做的都做完了，仍然什么都没画。 */
async function nothing(page) {
  await sleep(150);
  const { dirty, ready, problem } = page.panel.state();
  assert.deepEqual([dirty, ready, problem, page.painted()], [false, false, null, 0]);
}

test('刚给的面板打开就看到默认取值的效果，能直接采纳；看的时候不写', async (t) => {
  const { net, open, stored, onDisk } = await setup(t);
  const page = await open();
  await offered(page);
  assert.equal(page.effect(), short);
  assert.equal(page.value(), DOC);
  assert.equal(await stored(), DOC);
  assert.deepEqual(net.calls.filter((path) => path.endsWith('/write') || path.endsWith('/commit')), []);
  await page.panel.adopt();
  await onDisk(short);
  assert.deepEqual(page.panel.state().adopted, { brief: 0.8 });
});

test('默认取值什么都不改：打开和以前一样，还原、采纳都没得点', async (t) => {
  const { open } = await setup(t, 0.2);
  const page = await open();
  await nothing(page);
});

test('默认取值什么都不改：打开全程不算“正在调”，画面一下都不碰', async (t) => {
  const { open } = await setup(t, 0.2);
  const page = await open();
  // 气泡给要调的那一片让位、批注标记藏不藏，都看“正在调”：一闪而过也不行。
  const seen = [page.panel.state().dirty];
  const stop = page.panel.subscribe(() => seen.push(page.panel.state().dirty));
  page.reopen();
  page.panel.subscribe(() => seen.push(page.panel.state().dirty));
  const drawn = page.draws();
  await sleep(300);
  stop();
  assert.deepEqual([...new Set(seen)], [false]);
  assert.equal(page.draws(), drawn);
});

test('给了以后内容又变过：打开不画', async (t) => {
  const { open, person, stored } = await setup(t);
  const changed = `${DOC}\n第四段。\n`;
  await person(changed);
  const page = await open();
  await waitFor(() => page.value() === changed, '读到新的正文');
  await nothing(page);
  assert.equal(await stored(), changed);
});

/** 算一次要几百毫秒的面板（算法里拿不到时间，按次数空转）。 */
const slow = async (t) => {
  const compute = `(inputs, artifact, kit) => { let x = 0; for (let i = 0; i < 3e7; i += 1) x = (x + i) % 7; return x < 0 ? [] : (${COMPUTE})(inputs, artifact, kit); }`;
  const set = await tunePage(t, { content: DOC, compute, anchor: '第一段。', controls: [{ id: 'brief', kind: 'slider', label: '详略', min: 0, max: 1, step: 0.1, value: 0.8 }] });
  const page = await set.open();
  await waitFor(() => page.sandbox.started === 1, '打开的试算开跑');
  return { ...set, page };
};
/** 这一页什么都没画，也不算“正在调”。 */
const untouched = async (page) => {
  await sleep(100);
  const { dirty, ready, problem } = page.panel.state();
  assert.deepEqual([dirty, ready, problem, page.painted()], [false, false, null, 0]);
};

test('打开试算还没算完正文就变了：这一次不画', async (t) => {
  const { page, person } = await slow(t);
  const changed = `${DOC}\n第四段。\n`;
  await person(changed);
  await waitFor(() => page.value() === changed, '读到新的正文');
  await waitFor(() => page.sandbox.finished === 1, '试算算完');
  await untouched(page);
  assert.equal(page.sandbox.started, 1, '也不拿新正文再试一次');
});

test('打开试算还没算完就拨了一下又还原：什么都不画', async (t) => {
  const { page } = await slow(t);
  page.panel.set({ brief: 0.9 });
  page.panel.reset();
  await waitFor(() => page.sandbox.finished === 1, '试算算完');
  await untouched(page);
});

test('打开试算时拨了一下，拨的那次还在算就点还原：效果不回来', async (t) => {
  const { page } = await slow(t);
  page.panel.set({ brief: 0.9 });
  await waitFor(() => page.sandbox.started === 2, '轮到拨过的取值开算');
  page.panel.reset();
  await waitFor(() => page.sandbox.finished === 2, '两次都算完');
  await untouched(page);
});

test('以前存下的面板没记版本：打开不画，照原来的办法', async (t) => {
  const { env, id, restart, open } = await setup(t);
  const path = join(env.state, 'files', id, 'proposals.json');
  const data = JSON.parse(await readFile(path, 'utf8'));
  assert.equal(typeof data.proposals[0].givenVersion, 'number');
  delete data.proposals[0].givenVersion;
  await writeFile(path, JSON.stringify(data));
  await restart();
  const page = await open();
  await nothing(page);
});

test('打开看了一眼没动就关：不当成人拨过的；之后内容变了，再打开不画', async (t) => {
  const { open, person } = await setup(t);
  const page = await open();
  await offered(page);
  page.panel.close();
  assert.equal(page.panel.state().dirty, false);
  // 内容没变时再打开还看得到。
  page.reopen();
  await offered(page);
  page.panel.close();
  const changed = `${DOC}\n第四段。\n`;
  await person(changed);
  await waitFor(() => page.value() === changed, '读到新的正文');
  const before = page.painted();
  page.reopen();
  await sleep(150);
  assert.deepEqual([page.panel.state().dirty, page.painted()], [false, before]);
});

test('打开后自己拨过：关掉取值停着，内容变了再打开照样画', async (t) => {
  const { open, person } = await setup(t);
  const page = await open();
  await offered(page);
  page.panel.set({ brief: 0.9 });
  await offered(page);
  page.panel.close();
  assert.deepEqual([page.panel.state().dirty, page.panel.state().inputs], [true, { brief: 0.9 }]);
  const changed = `${DOC}\n第四段。\n`;
  await person(changed);
  await waitFor(() => page.value() === changed, '读到新的正文');
  page.reopen();
  await waitFor(() => page.effect() === changed.replace(LONG, SHORT), '按新的正文画');
});

test('点了还原：效果收掉；重新打开又看得到', async (t) => {
  const { open } = await setup(t);
  const page = await open();
  await offered(page);
  page.panel.reset();
  assert.deepEqual([page.panel.state().dirty, page.effect()], [false, null]);
  page.reopen();
  await offered(page);
});

test('在别处采纳过、撤销了再打开：不画', async (t) => {
  const { open, window: elsewhere, person, onDisk } = await setup(t);
  await elsewhere(0.8, short);
  await onDisk(short);
  await person(DOC);
  await onDisk(DOC);
  const page = await open();
  await waitFor(() => page.value() === DOC, '读到正文');
  await nothing(page);
});

test('采纳过、但那次没改出新版本：打开也不画', async (t) => {
  const { env, id, open, window: elsewhere } = await setup(t);
  const { version } = await env.buffer.snapshot(id);
  await elsewhere(0.2, DOC);
  assert.equal((await env.buffer.snapshot(id)).version, version);
  const page = await open();
  await waitFor(() => page.value() === DOC, '读到正文');
  await nothing(page);
});
