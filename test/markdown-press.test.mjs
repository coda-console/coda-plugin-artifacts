// 文档底边、选中条、手机上打字时那一排各有什么（markdown-editor/src/chrome/bar.ts），和点了以后怎么写进正文（press.ts）。
import assert from 'node:assert/strict';
import test from 'node:test';
import { bar, pressing, SAID, stateOf } from './support/markdown-tools.mjs';

const facts = (source, more = {}) => ({ editing: source !== null, format: source === null ? null : stateOf(source), undo: true, redo: false, picked: source?.includes('‹') ?? false, say: true, panel: false, talking: false, touch: false, apple: true, ...more });
const made = (now) => {
  const sent = [];
  const send = (wish) => sent.push(wish);
  return { sent, bottom: bar.bottomTools(now, send), typing: bar.typingTools(now, send), selection: bar.selectionTools(now, send) };
};
const ids = (groups) => groups.map((group) => group.map(({ id }) => id));
const find = (groups, id) => groups.flat().find((item) => item.id === id);
const opened = (groups, id) => find(groups, id).rows();

test('底边：预览时只有看法、撤销重做和查找，编辑时中间多一组；手机上平时一颗「编辑」，编辑时换成一排', () => {
  assert.deepEqual(ids(made(facts(null)).bottom.groups), [['mode'], ['undo', 'redo'], ['find']]);
  const { bottom, typing, sent } = made(facts('甲¦'));
  assert.deepEqual(ids(bottom.groups), [['mode'], ['heading', 'bold', 'list', 'link'], ['undo', 'redo'], ['find']]);
  assert.equal(typing, null, 'Mac 上没有键盘上那一排');
  assert.deepEqual([find(bottom.groups, 'undo').disabled, find(bottom.groups, 'redo').disabled, find(bottom.groups, 'undo').keys], [false, true, '⌘Z']);
  assert.equal(find(bottom.groups, 'mode').value, 'edit');
  // 窄的时候都收进标题那一层：先链接，再列表、粗体。
  assert.deepEqual(bottom.groups[1].map(({ id, fold }) => [id, fold?.into, fold?.rank]), [['heading', undefined, undefined], ['bold', 'heading', 3], ['list', 'heading', 2], ['link', 'heading', 1]]);
  find(bottom.groups, 'mode').pick('preview');
  bottom.phone.run();
  assert.deepEqual(sent, [{ do: 'view', mode: 'preview' }, { do: 'view', mode: 'edit' }]);
  const phone = made(facts('甲¦', { touch: true }));
  assert.deepEqual(ids(phone.typing.groups), [['heading', 'bold', 'list', 'link'], ['undo', 'redo']]);
  phone.typing.done();
  assert.deepEqual(phone.sent, [{ do: 'view', mode: 'preview' }]);
  assert.equal(made(facts(null, { touch: true })).typing, null);
});

test('「请助手做」交给外框摆：开着没有、为什么开不了照实交，点了说一声；没有这件事的不交', () => {
  const { bottom, sent } = made(facts(null, { ask: { on: true, why: null } }));
  assert.deepEqual([bottom.ask.on, bottom.ask.why, ids(bottom.groups)], [true, null, [['mode'], ['undo', 'redo'], ['find']]]);
  bottom.ask.toggle();
  assert.deepEqual(sent, [{ do: 'ask' }]);
  assert.equal(made(facts('甲¦', { ask: { on: false, why: '正在选几处，先选完' } })).bottom.ask.why, '正在选几处，先选完');
  assert.equal('ask' in made(facts(null, { ask: null })).bottom, false);
});

test('选中条：没选字没有；预览里说一句、复制，编辑时是粗体、链接；手机上不重复摆', () => {
  assert.equal(made(facts('甲¦')).selection, null);
  assert.deepEqual(ids(made(facts(null, { picked: true })).selection.tools), [['copy']]);
  assert.equal(made(facts(null, { picked: true, say: false })).selection.say, undefined, '不能批注时照样能复制');
  assert.deepEqual(ids(made(facts('‹甲›')).selection.tools), [['bold', 'link']]);
  assert.deepEqual(made(facts('‹甲›', { touch: true })).selection.tools, []);
  assert.equal(made(facts('‹甲›', { touch: true, say: false })).selection, null);
  assert.equal(made(facts('‹甲›', { say: false })).selection.say, undefined);
  const { selection, sent } = made(facts('‹甲›'));
  selection.say();
  find(selection.tools, 'bold').run();
  assert.deepEqual(sent, [{ do: 'say' }, { do: 'bold' }]);
});

test('选中条：这段字有面板才给外框「打开面板」那一下；别的都没有时它也撑得起这一条', () => {
  assert.equal(made(facts('‹甲›')).selection.panel, undefined);
  const { selection, sent } = made(facts('‹甲›', { panel: true, say: false, touch: true }));
  assert.deepEqual(selection.tools, []);
  selection.panel();
  assert.deepEqual(sent, [{ do: 'panel' }]);
});

test('按下的样子、变灰和原因；点开的一层里也写原因', () => {
  const look = (source) => {
    const { groups } = made(facts(source)).bottom;
    return ['heading', 'bold', 'list', 'link'].map((id) => find(groups, id).on);
  };
  assert.deepEqual(look('# 甲¦'), [true, false, false, false]);
  assert.deepEqual(look('- **甲¦**'), [false, true, true, false]);
  assert.deepEqual(look('[甲¦](u)'), [false, false, false, true]);
  const { bottom: { groups } } = made(facts('```\n甲¦\n```'));
  assert.deepEqual([find(groups, 'bold').disabled, find(groups, 'list').disabled], ['代码块里不能用', '代码块里不能用']);
  for (const id of ['heading', 'link']) assert.deepEqual(opened(groups, id).flat().map(({ label, disabled }) => [label, disabled]), [['代码块里不能用', true]]);
});

test('标题点开挑一级；链接点开填网址，已经是链接的能打开、去掉', () => {
  const { bottom: { groups }, sent } = made(facts('## 甲¦'));
  const [[level]] = opened(groups, 'heading');
  assert.deepEqual([level.value, level.options.map(({ label }) => label)], ['2', ['正文', '一级', '二级', '三级']]);
  level.pick('0');
  const [[field], ...rest] = opened(groups, 'link');
  assert.deepEqual([field.value, rest], ['', []]);
  field.commit('a.com');
  assert.deepEqual(sent, [{ do: 'heading', level: 0 }, { do: 'link', url: 'a.com' }]);
  const at = (source) => {
    const [[{ value }], acts = []] = opened(made(facts(source)).bottom.groups, 'link');
    return [value, acts.map(({ label }) => label)];
  };
  assert.deepEqual(at('[甲¦](https://a.com)'), ['https://a.com', ['打开', '去掉链接']]);
  assert.deepEqual(at('[甲¦](./b.md)'), ['./b.md', ['打开', '去掉链接']]);
  // 认不出是什么链接的不摆「打开」。
  assert.deepEqual(at('[甲¦](ftp://a.com)'), ['ftp://a.com', ['去掉链接']]);
  assert.deepEqual(at('https://a.c¦om'), ['https://a.com', ['打开']]);
  assert.deepEqual(at('‹mailto:me@a.com›'), ['mailto:me@a.com', ['打开']]);
  assert.equal(opened(made(facts('‹# 甲\n### 乙›')).bottom.groups, 'heading')[0][0].value, null);
});

test('点一下是撤销的一步：前后接着打的字不并进去；撤销以后选的还是原来那几个字，重做回得来', () => {
  for (const [source, what, after] of [
    ['甲‹乙›丙', { do: 'bold' }, '甲**‹乙›**丙'], ['甲¦', { do: 'heading', level: 2 }, '## 甲¦'], ['‹甲\n乙›', { do: 'list' }, '- ‹甲\n- 乙›'], ['看‹这›', { do: 'link', url: 'a.com' }, '看[‹这›](https://a.com)'],
  ]) {
    const page = pressing(source);
    const before = page.text();
    assert.equal(page.press(what), null);
    assert.equal(page.shown(), after);
    page.undo();
    assert.equal(page.shown(), source);
    assert.equal(page.text(), before);
    page.redo();
    assert.equal(page.shown(), after);
    page.type('新');
    page.undo();
    assert.equal(page.shown(), after, '打的字和点的那一下并成了一步');
    page.undo();
    assert.equal(page.text(), before);
  }
  // 紧挨着点的那一处打字，也不并进去。
  for (const [what, after] of [[{ do: 'bold' }, '**¦**'], [{ do: 'list' }, '- ¦'], [{ do: 'heading', level: 1 }, '# ¦']]) {
    const empty = pressing('¦');
    empty.press(what);
    empty.type('字');
    empty.undo();
    assert.equal(empty.shown(), after);
  }
  const page = pressing('¦');
  page.type('甲');
  page.press({ do: 'list' });
  page.type('乙');
  assert.equal(page.text(), '- 甲乙');
  page.undo();
  assert.equal(page.text(), '- 甲');
  page.undo();
  assert.equal(page.text(), '甲');
});

test('从后往前选的，点完还是那个方向；再点一下回到原样', () => {
  const page = pressing('甲‹乙›丙', { backwards: true });
  page.press({ do: 'bold' });
  assert.ok(page.selection().anchor > page.selection().head);
  page.press({ do: 'bold' });
  assert.equal(page.shown(), '甲‹乙›丙');
});

test('没做成的说一句，正文一个字不动：不能用的地方、会带动旁边的字、语法树还没算完', () => {
  const said = (source, what, more) => {
    const page = pressing(source, more);
    const before = page.text();
    const words = page.press(what);
    assert.equal(page.text(), before);
    assert.ok(!page.undo(), '没做成也留了一步撤销');
    return words;
  };
  assert.equal(said('`甲¦`', { do: 'bold' }), '代码、网址里不能用');
  assert.equal(said('甲¦', { do: 'link', url: ' ' }), '先填网址');
  assert.equal(said('甲¦', { do: 'heading', level: 0 }), null);
  assert.equal(said('甲¦', { do: 'bold' }, { slow: true }), SAID.slow);
  assert.equal(said('**甲*乙**‹丙*›丁', { do: 'bold' }), SAID.failed);
  assert.equal(said('***“甲‹”乙，* **丙。****›！', { do: 'bold' }), SAID.failed, '粗体里又套着粗体，去掉外面一层还是粗的');
});
