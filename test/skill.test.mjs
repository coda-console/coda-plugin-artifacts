// 技能 board（plugin/skills/board/SKILL.md）里给 agent 的元素模板：逐个过 OA 的 normalizeElement，要原样收下（规整前后一样）；
// SKILL 和发给会话的知会里提到的工具名都是清单生成的会话工具。
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { boardText, parseBoardText } from '../plugin/lib/board-format.mjs';
import { askText, deliveryText } from '../plugin/lib/comments.mjs';
import { boardFormat } from '../plugin/lib/formats/board.mjs';
import { markdownFormat } from '../plugin/lib/formats/markdown.mjs';
import { anchorMessage, changeMessage, troubleMessage } from '../plugin/lib/notice.mjs';
import { DRAWING_STYLES, elementLayers, normalizeElement } from '../plugin/lib/oa/board-core.mjs';
import { editorSource } from './support/editor.mjs';
import { toolName } from './support/mock-coda.mjs';

const { restylable } = await editorSource()('whiteboard-editor/src/export/drawn-svg');

const SKILL = new URL('../plugin/skills/board/SKILL.md', import.meta.url);
/** 清单里带的全部技能的全文。 */
async function skillTexts() {
  const { contributes } = JSON.parse(await readFile(new URL('../plugin/package.json', import.meta.url), 'utf8'));
  return Promise.all(contributes.skills.map((dir) => readFile(new URL(`../plugin/${dir}/SKILL.md`, import.meta.url), 'utf8')));
}

test('SKILL 的元素模板（note、shape、text、arrow、container、table、stroke、sticker、html、timer 各一份，link 大小卡各一份）都是 OA 规整后原样不变的写法，写进文件再读回也原样', async () => {
  const text = await readFile(SKILL, 'utf8');
  const section = text.slice(text.indexOf('## 常用元素的模板'), text.indexOf('\n## ', text.indexOf('## 常用元素的模板') + 1));
  const templates = [...section.matchAll(/```json\n([\s\S]*?)\n```/g)].map(([, json]) => JSON.parse(json));
  assert.deepEqual(templates.map((data) => data.type), ['note', 'shape', 'text', 'arrow', 'container', 'table', 'stroke', 'sticker', 'link', 'link', 'html', 'timer']);
  for (const data of templates) {
    assert.equal('id' in data, false, `${data.type}：data 不带 id`);
    assert.deepEqual(normalizeElement({ ...data, id: 'n1' }), { ...data, id: 'n1' }, `${data.type} 规整后变了`);
  }
  // 照模板写的一整块白板（箭头两端是便签和形状）：存成文件、读回来，每个元素还是写的那样。
  const paths = templates.map((_, index) => `elements/n${index + 1}`);
  const documents = new Map([['board/meta', { v: 1, title: '模板', order: paths.map((path) => path.slice('elements/'.length)) }], ...templates.map((data, index) => [paths[index], { ...data, id: `n${index + 1}` }])]);
  const read = parseBoardText(boardText(documents)).documents;
  for (const path of paths) {
    const { id: _, ...stored } = read.get(path);
    const { id: __, ...written } = documents.get(path);
    assert.deepEqual(stored, written, `${written.type} 写进文件再读回变了`);
  }
});

test('references/drawing.md 的例子照抄就能交：写进一块板再读回来字段都在，分层的认得出层，带画风的换得动', async () => {
  const skill = await readFile(SKILL, 'utf8');
  assert.match(skill, /\]\(references\/drawing\.md\)/);
  const text = await readFile(new URL('references/drawing.md', SKILL), 'utf8');
  const examples = [...text.matchAll(/```json\n([\s\S]*?)\n```/g)].map(([, json]) => JSON.parse(json));
  assert.deepEqual(examples.map((data) => data.type), ['image', 'image', 'table', 'arrow', 'shape', 'shape']);
  const ids = examples.map((_, index) => `n${index + 1}`);
  const documents = new Map([['board/meta', { v: 1, title: '例子', order: ids }], ...examples.map((data, index) => [`elements/${ids[index]}`, { ...data, id: ids[index] }])]);
  for (const [path, data] of documents) assert.equal(boardFormat.validate(path, data), undefined, path);
  const read = parseBoardText(boardText(documents)).documents;
  const svgOf = (src) => (src.includes(';base64,') ? Buffer.from(src.split(';base64,')[1], 'base64').toString() : decodeURIComponent(src.slice(src.indexOf(',') + 1)));
  for (const id of ids) {
    const written = documents.get(`elements/${id}`);
    const stored = read.get(`elements/${id}`);
    for (const [key, value] of Object.entries(written)) {
      if (key === 'id') continue;
      if (key === 'src') assert.equal(svgOf(stored.src), svgOf(value), `${id} 的图`);
      else assert.deepEqual(stored[key], value, `${id}（${written.type}）的 ${key}`);
    }
  }
  // 白板读进来会规整一遍，SVG 文字地址换成 base64：认层、换画风看的是规整后的。
  const element = (id) => normalizeElement({ ...read.get(`elements/${id}`), id });
  const layers = (id) => elementLayers(element(id)).layers.map((layer) => layer.id);
  assert.deepEqual(layers('n1'), ['天空', '山', '地面']);
  assert.deepEqual(layers('n2'), ['机房', '网关']);
  assert.deepEqual(boardFormat.anchorFor(['n1/layers/天空'], read).location.part, 'layers/天空');
  assert.deepEqual([...text.matchAll(/^\| `(\w+)`/gm)].map(([, style]) => style).filter((style) => style !== 'style').sort(), [...DRAWING_STYLES].sort(), '画风一个不少');
  for (const id of ['n1', 'n2']) assert.equal(restylable(element(id)), true, `${id} 换得动画风`);
  assert.doesNotMatch(text, /\blay\b/);
});

// 会话里的工具名：清单里 sessions 组的操作和流，按平台的规则 <命名空间>_<协议短名>_<操作或流名> 生成（[A-Za-z0-9_-] 以外换成 _）。
const MANIFEST = new URL('../plugin/package.json', import.meta.url);
async function sessionTools() {
  const { contributes } = JSON.parse(await readFile(MANIFEST, 'utf8'));
  const names = new Set();
  for (const protocol of contributes.protocols) {
    const [namespace, rest] = protocol.name.split('/');
    const prefix = `${namespace}_${rest.slice(0, rest.indexOf('@'))}`.replace(/[^A-Za-z0-9_-]/g, '_');
    for (const group of Object.values(protocol.permissions ?? {})) {
      if (!group.sessions) continue;
      for (const name of [...(group.operations ?? []), ...(group.streams ?? [])]) names.add(`${prefix}_${name}`.replace(/[^A-Za-z0-9_-]/g, '_'));
    }
  }
  return names;
}
// 以 _ 结尾的是通配的写法（如 coda-artifacts_board_*），不算工具名。
const mentioned = (text) => new Set([...text.matchAll(/coda-artifacts_[A-Za-z0-9_-]+/g)].map(([name]) => name).filter((name) => !name.endsWith('_')));

test('技能和发给会话的知会里提到的工具名都在清单里；会话的每个工具都有技能讲到；工具名不超过 53 个字符', async () => {
  const tools = await sessionTools();
  assert.ok(tools.size >= 11);
  const { contributes } = JSON.parse(await readFile(MANIFEST, 'utf8'));
  for (const { name } of contributes.protocols) {
    const prefix = `${name.split('/')[0]}_${name.slice(name.indexOf('/') + 1, name.indexOf('@'))}_`;
    assert.ok([...tools].some((tool) => tool.startsWith(prefix)), `协议 ${name} 没有给会话的工具`);
  }
  for (const name of tools) assert.ok(name.length <= 53, `${name} 超过 53 个字符`);
  const skill = await readFile(SKILL, 'utf8');
  const skills = await skillTexts();
  for (const text of skills) for (const name of mentioned(text)) assert.ok(tools.has(name), `技能提到的 ${name} 不是会话的工具`);
  // 各讲各的：白板和批注版本的工具在技能 board 里齐全，文档的读写在技能 markdown 里齐全。
  const documentSkill = await readFile(new URL('../plugin/skills/markdown/SKILL.md', import.meta.url), 'utf8');
  for (const name of tools) {
    const [text, owner] = name.startsWith('coda-artifacts_text_') ? [documentSkill, 'markdown'] : [skill, 'board'];
    assert.ok(mentioned(text).has(name), `技能 ${owner} 没讲到 ${name}`);
  }
  const thread = { id: 't-1', anchor: '', label: 'Whole board', location: {}, messages: [{ author: { kind: 'person' }, text: 'x'.repeat(5000) }] };
  const letter = deliveryText({ letter: 'l-0123456789ab', items: [{ item: 't-1#1', path: 'a.board.json', thread, documents: new Map(), format: boardFormat }], toolName });
  // 改动告知、锚点提示的说明文字里的工具名也要是会话的工具。
  const body = { since: 1, version: 5, others: [{}], truncated: true, earlierGone: { oldest: 3 } };
  const document = { letter: 'l-0123456789ab', items: [{ item: 't-1#1', path: 'a.md', thread, documents: null, format: markdownFormat }], toolName };
  const texts = [letter, deliveryText(document), askText({ path: 'a.md', request: { text: '做点什么' }, format: markdownFormat, toolName }), askText({ path: 'a.board.json', request: { text: '做点什么' }, format: boardFormat, toolName }), changeMessage(body, toolName), anchorMessage({ item: 't-1#1', base: 1, total: 2 }, toolName), troubleMessage([{ proposal: 'p-1', thread: 't-1', title: '间距', reason: 'error' }], 2, toolName)];
  for (const text of texts) {
    assert.ok(mentioned(text).size > 0);
    for (const name of mentioned(text)) assert.ok(tools.has(name), `知会里的 ${name} 不是会话的工具`);
  }
  // SKILL 里的知会示例：标记行、约定、怎么改白板这些固定的行和真的知会逐字一样（信编号、条目、文件、锚点是示意的，不比）。
  const lines = letter.split('\n');
  const fixed = [lines[0], ...lines.slice(2, 7), ...lines.slice(8, 10)];
  assert.equal(fixed.length, 8);
  assert.match(lines[7], /^例（第 1 条）：item 填 t-1#1；回报时 thread 填 t-1#1，result 填 done。$/, '约定里有带这封信真实条目编号的示例');
  assert.ok(skill.includes('\n例（第 1 条）：item 填 t-…#1；回报时 thread 填 t-…#1，result 填 done。\n'));
  for (const line of fixed) assert.ok(skill.includes(`\n${line}\n`), `SKILL 的知会示例里没有这一行：${line}`);
  assert.ok(skill.includes('\n信：l-…，共 1 条。\n') && skill.includes('\n条目：t-…#1\n'));
  // 技能要讲清 item 和 result 怎么用。
  for (const word of ['`item`', '`result`', '`not_found`', '`inferred`', '`notice`', '`changeNotice`', '`anchorNotice`', '`earlierGone`', '`troubleNotice`']) assert.ok(skill.includes(word), `SKILL 没讲到 ${word}`);
});
