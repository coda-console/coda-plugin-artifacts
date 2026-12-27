// 面板停上去时描哪几处（`ProposalFormat.outline`）：每种格式自己答「差在哪」「管着哪几样」。
import assert from 'node:assert/strict';
import test from 'node:test';
import { adoptPage } from './support/adopt-page.mjs';
import { editorSource } from './support/editor.mjs';
import { outlines, paragraphs } from './support/markdown-tools.mjs';
import { waitFor } from './support/mock-coda.mjs';
import { random } from './support/random.mjs';
import { tunePage } from './support/tune-page.mjs';
import { webPage } from './support/tune-web.mjs';

const load = editorSource();
const { outlinesOf } = await load('whiteboard-editor/src/collab/tune-outlines');
const { apart, governed, onto } = outlines;
const { cellsOf } = paragraphs;

/* ---- 白板：按元素 ---- */
const note = (x, more = {}) => ({ type: 'note', x, y: 0, w: 160, h: 120, text: '甲', color: 'yellow', ...more });
const over = { docs: { 'elements/a': note(0), 'elements/b': note(200), 'elements/c': note(400), 'elements/l': { type: 'arrow', x: 0, y: 0, dx: 9, dy: 9 }, 'board/meta': { order: ['a', 'b', 'c', 'l'] } }, boxes: {} };
const kinds = (what) => outlinesOf({ over, ...what }, (element) => ({ w: element.w, h: 7 })).map(({ kind, element, measure }) => [kind, element.id, element.x, ...(measure ? [measure.h] : [])]);

test('白板：加、改、去掉各描各的；线不描，只换先后不描；换回去的不算', () => {
  const from = { 'elements/a': note(5), 'elements/b': null };
  const to = { 'elements/a': note(9), 'elements/c': null, 'elements/d': note(600), 'elements/l': { type: 'arrow', x: 1, y: 1, dx: 9, dy: 9 }, 'board/meta': { order: ['c', 'b', 'a', 'l'] } };
  assert.deepEqual(kinds({ what: 'differs', from, to: [to] }), [['changed', 'a', 9], ['added', 'b', 200], ['removed', 'c', 400, 7], ['added', 'd', 600]]);
  assert.deepEqual(kinds({ what: 'differs', from: {}, to: [{ 'board/meta': { order: ['c', 'b', 'a', 'l'] } }] }), []);
  assert.deepEqual(kinds({ what: 'differs', from: to, to: [to] }), []);
  // 字段的先后不一样不算改了。
  assert.deepEqual(kinds({ what: 'differs', from: {}, to: [{ 'elements/a': Object.fromEntries(Object.entries(note(0)).reverse()) }] }), []);
});

test('白板：名字管着的，是换成哪一档会变的都算上，各描一次；描在现在的样子上', () => {
  assert.deepEqual(kinds({ what: 'governed', from: { 'elements/a': note(5) }, to: [{ 'elements/a': note(5), 'elements/b': note(210) }, { 'elements/b': note(220), 'elements/d': note(600) }] }), [['governed', 'b', 200], ['governed', 'a', 5], ['governed', 'd', 600]]);
});

/* ---- 文档：按段，表格按格 ---- */
const says = (found, text) => found.map(({ kind, from, to, text: gone }) => [kind, gone ?? text.slice(from, to)]);

test('文档：加、改、去掉各描各的；只挪了先后不描；表格只描变了的那几格', () => {
  const from = '# 题\n\n第一段说的是甲乙丙丁。\n\n第二段要去掉。\n\n末段。\n';
  const to = '# 题\n\n第一段说的是甲乙丙丁戊。\n\n末段。\n\n新加的一段。\n';
  assert.deepEqual(says(apart(from, to), to), [['changed', '第一段说的是甲乙丙丁戊。'], ['removed', '第二段要去掉。'], ['added', '新加的一段。']]);
  assert.equal(apart(from, to)[1].from, to.indexOf('末段'), '去掉的在下一段前面');
  assert.deepEqual(apart('甲段在前面。\n\n乙段在后面。\n', '乙段在后面。\n\n甲段在前面。\n'), []);
  const table = (a, b) => `前。\n\n| 名 | 价 |\n| --- | --: |\n| 苹果 | ${a} |\n| 梨 |${b}|\n\n后。\n`;
  assert.deepEqual(says(apart(table('3', ' 5 '), table('4', ' ')), table('4', ' ')), [['changed', '4'], ['changed', ' ']]);
  // 多了一行：说不出是哪几格，整张表算一处。
  const more = table('3', ' 5 ').replace('| 梨 |', '| 桃 | 6 |\n| 梨 |');
  assert.deepEqual(says(apart(table('3', ' 5 '), more), more).map(([kind, text]) => [kind, text.split('\n').length]), [['changed', 5]]);
  assert.equal(cellsOf('一段话 | 带竖线'), null);
  assert.deepEqual(cellsOf('a | b\n--|--\nc | d').map((row) => row.length), [2, 2]);
});

test('文档：名字管着的几段；画着的和算的不是同一份时，换到画着的那一份里', () => {
  const from = '甲：1\n\n乙：1\n\n丙：1\n';
  assert.deepEqual(says(governed(from, [from.replace('甲：1', '甲：2'), from.replace('甲：1', '甲：3').replace('丙：1', '丙：2'), `${from}\n新的。\n`]), from), [['governed', '甲：1'], ['governed', '丙：1']]);
  const shown = '开头多一段，别处改的。\n\n甲：1\n\n乙：9\n\n丙：1\n';
  assert.deepEqual(says(onto(governed(from, [from.replace(/丙：1/, '丙：2')]), from, shown), shown), [['governed', '丙：1']]);
});

test('文档：随机改几段，描出来的和改的对得上', () => {
  for (let seed = 1; seed <= 200; seed += 1) {
    const rand = random(seed);
    const words = Array.from({ length: 3 + rand.int(5) }, (_, n) => `第${n}段🎈${'天地玄黄宇宙洪荒日月盈昃'.split('').sort(() => rand.int(3) - 1).join('')}`);
    const fate = words.map(() => rand.pick(['same', 'same', 'changed', 'removed', 'added']));
    // 挨着的两段都动时，对不对得上本来就是猜；这里只查隔开的。
    fate.forEach((one, n) => { if (one !== 'same' && fate[n - 1] !== undefined && fate[n - 1] !== 'same') fate[n] = 'same'; });
    const out = words.flatMap((one, n) => ({ same: [one], changed: [`${one}改`], removed: [], added: [one, `全新${n}：abcdefg`] })[fate[n]]);
    const [from, to] = [words, out].map((list) => `${list.join('\n\n')}\n`);
    const wanted = words.flatMap((one, n) => ({ same: [], changed: [['changed', `${one}改`]], removed: [['removed', one]], added: [['added', `全新${n}：abcdefg`]] })[fate[n]]);
    assert.deepEqual(says(apart(from, to), to), wanted, `种子 ${seed}`);
  }
});

/* ---- 什么时候描、什么时候收 ---- */
const CARDS = {
  elements: { 'elements/a': note(0), 'elements/b': note(200), 'elements/c': note(400) },
  controls: [
    { id: 'gap', kind: 'choice', label: '间距', options: ['near', 'mid', 'far'].map((value) => ({ value, label: value })), value: 'mid' },
    { id: 'paint', kind: 'color', label: '颜色', swatches: ['yellow', 'blue'].map((value) => ({ value, label: value })), value: 'yellow' },
    { id: 'more', kind: 'stepper', label: '多几张', min: 0, max: 60, value: 0 },
  ],
  compute: `(inputs, artifact) => {
    const step = { near: 180, mid: 200, far: 400 }[inputs.gap];
    const writes = [];
    ['b', 'c'].forEach((id, index) => { if (artifact.docs['elements/' + id].x !== step * (index + 1)) writes.push({ op: 'update', path: 'elements/' + id, patch: { x: step * (index + 1) } }); });
    if (artifact.docs['elements/a'].color !== inputs.paint) writes.push({ op: 'update', path: 'elements/a', patch: { color: inputs.paint } });
    for (let n = 0; n < inputs.more; n += 1) writes.push({ op: 'set', path: 'elements/m' + n, data: { ...artifact.docs['elements/a'], x: 200 * n, y: 400 } });
    return writes;
  }`,
};
/** 把描的每一次记下来。 */
function watch(t, panel) {
  const { format } = panel.deps;
  const { outline } = format;
  const seen = [];
  format.outline = (what) => {
    const count = outline(what);
    seen.push(what && [what.what, what.ms ?? null, outlinesOf(what, () => undefined).map(({ kind, element }) => `${kind}:${element.id}`).join(' ')]);
    return count;
  };
  t.after(() => (format.outline = outline));
  return seen;
}

test('停在选项上描它和选着的那一档差在哪，移开就收；停在名字上描它管着的；拨、关掉都收', async (t) => {
  const { open } = await adoptPage(t, CARDS);
  const page = await open();
  await waitFor(() => page.idle(), '歇下来');
  const seen = watch(t, page.panel());
  page.panel().peek({ gap: 'far' });
  await waitFor(() => seen.at(-1), '描了');
  assert.deepEqual(seen, [['differs', null, 'changed:b changed:c']]);
  page.panel().peek(null);
  await waitFor(() => seen.at(-1) === null, '收了');
  // 拨过颜色以后，停在间距上只描间距那几样。
  page.move({ paint: 'blue' });
  await waitFor(() => page.state().ready && page.idle(), '算好');
  page.panel().peek({ gap: 'near' });
  await waitFor(() => seen.at(-1), '又描');
  assert.deepEqual(seen.at(-1), ['differs', null, 'changed:b changed:c']);
  page.panel().name('paint');
  await waitFor(() => seen.at(-1)?.[0] === 'governed', '名字');
  assert.deepEqual([seen.at(-1), page.panel().glimpse], [['governed', null, 'governed:a'], null]);
  page.panel().peek({ gap: 'near' });
  assert.equal(seen.at(-1), null, '从名字挪到选项：先收了名字的');
  page.panel().name('gap');
  await waitFor(() => seen.at(-1)?.[0] === 'governed', '名字');
  page.move({ gap: 'far' });
  await waitFor(() => page.state().ready && page.idle(), '算好');
  assert.equal(seen.at(-1), null, '拨了不描');
  // 名字管着哪几样还没算出来，人就拨了：算出来也不描。
  const { length } = seen;
  page.panel().name('paint');
  page.move({ gap: 'mid' });
  await waitFor(() => page.panel().shown === null || page.idle(), '算好');
  await new Promise((resolve) => setTimeout(resolve, 100));
  assert.deepEqual(seen.slice(length).filter(Boolean), []);
});

test('手指点一个选项：画出来以后亮一下差在哪；连点很快时说最后一次点的前后；名字也亮一下', async (t) => {
  const { open } = await adoptPage(t, CARDS);
  const page = await open();
  await waitFor(() => page.idle(), '歇下来');
  const seen = watch(t, page.panel());
  const tap = (inputs) => (page.panel().tapped(), page.move(inputs));
  tap({ gap: 'far' });
  tap({ paint: 'blue' });
  await waitFor(() => seen.at(-1), '亮了');
  assert.deepEqual(seen.at(-1), ['differs', 1500, 'changed:a']);
  await waitFor(() => seen.at(-1) === null, '到点收', 3000);
  page.panel().name('gap', true);
  await waitFor(() => seen.at(-1), '名字');
  assert.deepEqual(seen.at(-1), ['governed', 1200, 'governed:b governed:c']);
  await waitFor(() => seen.at(-1) === null, '到点收', 3000);
  // 不是手指点的不亮。
  const { length } = seen;
  page.move({ gap: 'mid' });
  await waitFor(() => page.state().ready && page.idle(), '算好');
  await new Promise((resolve) => setTimeout(resolve, 60));
  assert.deepEqual(seen.slice(length).filter(Boolean), []);
});

test('48 处：一处也不描，面板上说有几处；移开就不说了，存着的状态里没有这一句', async (t) => {
  const { open } = await adoptPage(t, CARDS);
  const page = await open();
  await waitFor(() => page.idle(), '歇下来');
  const kept = JSON.stringify(page.state());
  page.panel().peek({ more: 48 });
  await waitFor(() => page.panel().asides.many === 48, '说了');
  assert.equal(JSON.stringify(page.state()), kept);
  page.panel().peek(null);
  await waitFor(() => page.panel().asides.many === null, '不说了');
});

test('文档：停上去、点名字，交给画面的是哪几段', async (t) => {
  const DOC = '# 题\n\n甲：1\n\n乙：1\n';
  const { open } = await tunePage(t, {
    content: DOC, anchor: '甲',
    controls: ['a', 'b'].map((id) => ({ id, kind: 'choice', label: id, options: ['1', '2', '3'].map((value) => ({ value, label: value })), value: '1' })),
    compute: `(inputs, artifact) => {
      const text = artifact.docs['text/body'].text;
      const next = text.replace(/甲：./, '甲：' + inputs.a).replace(/乙：./, '乙：' + inputs.b);
      return next === text ? [] : [{ op: 'update', path: 'text/body', patch: { text: next } }];
    }`,
  });
  const page = await open();
  await waitFor(() => page.outlined !== undefined, '接上');
  page.panel.set({ b: '2' });
  await waitFor(() => page.panel.state().ready, '算好');
  page.panel.peek({ a: '3' });
  await waitFor(() => page.outlined(), '描');
  const { what, from, to } = page.outlined();
  assert.deepEqual([what, says(apart(from, to[0]), to[0])], ['differs', [['changed', '甲：3']]]);
  page.panel.name('b');
  await waitFor(() => page.outlined()?.what === 'governed', '名字');
  assert.deepEqual(says(governed(page.outlined().from, page.outlined().to), page.outlined().from), [['governed', '乙：2']]);
});

test('网页：停上去问框里选中了哪几样，画上了才问；移开就收；答得晚的、三十处以上的不描', async (t) => {
  const PAGE = '<!doctype html>\n<style>.card{padding:20px;color:red}</style>\n<p class="card">甲</p>\n<p class="card">乙</p>\n';
  const asked = [];
  let answer = [2, 3];
  const env = await webPage(t, {
    content: PAGE,
    panels: [{
      at: '甲',
      controls: [
        { id: 'pad', kind: 'choice', label: '留白', options: ['20px', '30px', '40px'].map((value) => ({ value, label: value })), value: '20px' },
        { id: 'ink', kind: 'color', label: '颜色', swatches: ['red', 'blue'].map((value) => ({ value, label: value })), value: 'red' },
      ],
      compute: "function (inputs, artifact, kit) { return [kit.set('.card', 'padding', inputs.pad), kit.set('.card', 'color', inputs.ink)]; }",
    }],
    frame: { said: (ask, text) => ('flaws' in ask ? null : asked.push([ask.picks, /padding:(\d+)/.exec(text)[1]]) && [answer]) },
  });
  const page = await env.open();
  const panel = page.panel();
  await new Promise((resolve) => setTimeout(resolve, 50));
  const last = () => page.rings.at(-1);
  panel.peek({ pad: '40px' });
  await waitFor(() => last(), '描');
  assert.deepEqual([asked, last()], [[[[{ s: '.card' }], '40']], { at: [2, 3], kind: 'changed', ms: undefined, text: PAGE.replace('20px', '40px') }]);
  panel.peek(null);
  await waitFor(() => last() === null && page.seen() === PAGE, '收');
  panel.name('ink');
  await waitFor(() => last()?.kind === 'governed', '名字');
  assert.equal(page.seen(), PAGE);
  panel.name(null);
  await waitFor(() => last() === null, '收');
  // 问着的时候移开了：答来了也不描。
  const { length } = page.rings;
  panel.peek({ pad: '30px' });
  await waitFor(() => asked.length === 3, '问了');
  panel.peek(null);
  await waitFor(() => page.seen() === PAGE, '回来');
  await new Promise((resolve) => setTimeout(resolve, 60));
  assert.equal(last(), null);
  answer = Array.from({ length: 48 }, (_, n) => n);
  panel.peek({ pad: '30px' });
  await waitFor(() => panel.asides().many === 48, '说有几处');
  assert.deepEqual(page.rings.slice(length).filter((one) => one && one.at.length > 30), []);
});
