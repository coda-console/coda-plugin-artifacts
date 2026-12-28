// 开头的元数据块（--- 围起来的）不算正文。哪儿算、到哪儿为止只有一条规则（vendor 的 editor-kit/src/paper/front-matter.ts）：
// 打开文档看到的、白板卡面、列表里的标题、按标题定位、方案里的现成算法、按段对比，都得一致。
import assert from 'node:assert/strict';
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';
import { createBuffer } from '../plugin/lib/buffer.mjs';
import { createFaces } from '../plugin/lib/faces.mjs';
import { markdownFormat } from '../plugin/lib/formats/markdown.mjs';
import { markdownKit } from '../plugin/lib/proposal/kits/markdown.mjs';
import { headings, titleOfText } from '../plugin/lib/text/title.mjs';
import { editorSource } from './support/editor.mjs';
import { paragraphs } from './support/markdown-tools.mjs';
import { setup } from './support/mock-coda.mjs';
import { random } from './support/random.mjs';

const load = editorSource();
const { frontMatterEnd } = await load('editor-kit/src/paper/front-matter');
const { unwritten } = await load('markdown-editor/src/opening');
const [from, to] = (process.env.FRONT_SEEDS ?? '1-300').split('-').map(Number);

const BODY = '# 发布计划\n\n正文\n';
/** 名字 → [整份, 正文从哪起（剩下的就是人看到的）]。 */
const CASES = {
  '没有元数据': [BODY, BODY],
  '开头一条水平线，后面再没有': [`---\n\n${BODY}`, `---\n\n${BODY}`],
  '只有那条线': ['---', '---'],
  '只有那条线，带换行': ['---\n', '---\n'],
  '--- 收尾': [`---\ntitle: 甲\n---\n${BODY}`, BODY],
  '... 收尾': [`---\ntitle: 甲\n...\n${BODY}`, BODY],
  '空的一块': [`---\n---\n${BODY}`, BODY],
  '整份只有元数据': ['---\ntitle: 甲\n---\n', ''],
  '整份只有元数据，末尾没换行': ['---\ntitle: 甲\n---', ''],
  '隔很远又有一条水平线：中间都算元数据，和打开时一样': [`---\n\n# 上半\n\n${'一段字\n\n'.repeat(3000)}---\n\n${BODY}`, `\n${BODY}`],
  '长得像收尾的不算': [`---\ntitle: 甲\n--- \n----\n ---\n....\n${BODY}`, `---\ntitle: 甲\n--- \n----\n ---\n....\n${BODY}`],
  '不在第一行的不算': [`\n---\ntitle: 甲\n---\n${BODY}`, `\n---\ntitle: 甲\n---\n${BODY}`],
  '元数据后面接着又是两条线夹着的正文': [`---\ntitle: 甲\n---\n---\n里面\n---\n${BODY}`, `---\n里面\n---\n${BODY}`],
};
const ends = (text) => [text, text.replaceAll('\n', '\r\n')];
/** 方案里的现成算法认出来的标题，按先后。 */
const named = ({ title, children }) => [...(title === null ? [] : [title]), ...children.flatMap(named)];
const cardText = async (text, at) => (await markdownFormat.face({ text, at })).data.text;

test('卡面从哪起画，和打开那份文档看到的一样；两种换行都认', async () => {
  for (const [name, [whole, body]] of Object.entries(CASES)) {
    for (const [n, text] of ends(whole).entries()) {
      const wanted = ends(body)[n];
      assert.equal(text.slice(frontMatterEnd(text)), wanted, `${name}：打开`);
      const face = await markdownFormat.face({ text });
      assert.ok(wanted.startsWith(face.data.text) && (face.cut || face.data.text === wanted), `${name}：卡面 ${JSON.stringify(face.data.text.slice(0, 60))}`);
      assert.equal(face.data.text === '', wanted === '', name);
      assert.equal(await cardText(`\uFEFF${text}`), face.data.text, `${name}：带 BOM`);
    }
  }
});

test('没有收尾的不是元数据：里面的标题照样认，按标题定位找得到，名字也取得到', async () => {
  const text = `---\n\n${BODY}\n## 第二节\n\n二\n`;
  assert.deepEqual(headings(text).titles.map(({ line, text }) => [line, text]), [[3, '发布计划'], [7, '第二节']]);
  assert.equal(titleOfText(text), '发布计划');
  assert.equal(await cardText(text, '第二节'), '## 第二节\n\n二\n');
  const kit = markdownKit({ docs: { 'text/body': { text } } });
  assert.deepEqual(named(kit.outline()), ['发布计划', '第二节']);
  assert.equal(unwritten('---\n\n一句话\n'), false);
});

test('名字只看开头一截：到那里元数据还没收尾就不猜，不拿元数据里的注释当标题', () => {
  const long = `---\n# 注释\n${'k: v\n'.repeat(2000)}---\n# 真标题\n`;
  assert.equal(titleOfText(long), null);
});

test('随机：几处认得一样', async () => {
  const ROWS = ['---', '...', '--- ', '', 'title: 甲', '# 一', '## 二', '正文', '- 项', '```', '===', '\u2028x'];
  for (let seed = from; seed <= to; seed += 1) {
    const rand = random(seed);
    const rows = Array.from({ length: 1 + rand.int(9) }, () => rand.pick(ROWS));
    if (rand.next() < 0.7) rows[0] = '---';
    const text = rows.join(rand.next() < 0.5 ? '\n' : '\r\n') + (rand.next() < 0.5 ? '\n' : '');
    const said = `种子 ${seed} ${JSON.stringify(text)}`;
    // 规则本身照行说一遍：第一行是 ---，后面头一个整行的 --- 或 ... 收尾，没有就都是正文。
    const lines = text.match(/[^\n]*\n|[^\n]+$/g) ?? [];
    const plain = lines.map((line) => line.replace(/\r?\n$/, ''));
    const close = plain[0] === '---' ? plain.findIndex((line, n) => n > 0 && (line === '---' || line === '...')) : -1;
    const start = lines.slice(0, close + 1).join('').length;
    assert.equal(frontMatterEnd(text), start, said);
    assert.equal(await cardText(text), text.slice(start), said);
    const titles = headings(text).titles;
    assert.ok(titles.every(({ line }) => line > close + 1), said);
    assert.deepEqual(headings(`\n${text.slice(start)}`).titles.map(({ line, text }) => [line + close, text]), titles.map(({ line, text }) => [line, text]), said);
    const kit = markdownKit({ docs: { 'text/body': { text } } });
    assert.deepEqual(named(kit.outline()), titles.map(({ text }) => text), said);
    if (!text.includes('\r') && close > 0) assert.equal(paragraphs.piecesOf(text)[0].to, text.slice(0, start).replace(/\n$/, '').length, said);
  }
});

test('没打开的文档只读开头一截：到那里元数据还没收尾，就读到底再说，和打开看到的一样', async (t) => {
  const { workspace, state, mock: { host } } = await setup();
  const buffer = createBuffer({ host, state, writeDelayMs: 60_000 });
  t.after(() => buffer.close());
  const { id: file } = await buffer.open({ session: 's1', path: 'board.board.json' });
  const faces = createFaces({ host, state, buffer });
  t.after(() => faces.close());
  const ask = async (name, text) => {
    await writeFile(join(workspace, name), text);
    return faces.ask(file, { session: 's1', view: 'v-one', width: 256, height: 192, dark: false, path: name }, new AbortController().signal);
  };
  const filler = '一段字\n\n'.repeat(9000); // 约 100 KB
  assert.ok(Buffer.byteLength(filler) > 64 * 1024);
  const far = await ask('far.md', `---\n\n# 上半\n\n${filler}---\n\n${BODY}`);
  assert.deepEqual([far.data, far.cut], [{ text: `\n${BODY}` }, false]);
  const open = await ask('open.md', `---\n\n# 上半\n\n${filler}`);
  assert.ok(open.data.text.startsWith('---\n\n# 上半\n\n一段字') && open.cut);
  const short = await ask('short.md', `---\nt: 1\n---\n# 甲\n\n${filler}`);
  assert.ok(short.data.text.startsWith('# 甲\n') && short.cut);
  const huge = await ask('huge.md', `---\n${'字'.repeat(1024 ** 2)}`);
  assert.equal(huge.problem.code, 'too_large', '太大打不开的，直接说');
});
