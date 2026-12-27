// 先看再选（editor-kit/src/proposals.ts 的 peek）：鼠标停在选项上，画面先是选了它的样子；移开一字节不差地回到选着的那一档，
// 取值、「动过的控件」、清单都没动过。白板、文档、网页各从头接到尾（真的模块、视图能力、面板、沙盒）。
import assert from 'node:assert/strict';
import test from 'node:test';
import { adoptPage, core, useSelection } from './support/adopt-page.mjs';
import { waitFor } from './support/mock-coda.mjs';
import { random } from './support/random.mjs';
import { opening } from './support/real-panel.mjs';
import { tunePage } from './support/tune-page.mjs';
import { CANNOT, webPage } from './support/tune-web.mjs';

const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
/** 看着的那一下算完、画完了（没在看也算）。 */
const looked = (panel) => {
  assert.ok('glancing' in panel, '没有 glancing：拿到的不是面板本身，这么等当场就过');
  return waitFor(() => !panel.glancing, '看过了');
};

/* ---- 白板 ---- */
const note = (x, text) => ({ type: 'note', x, y: 0, w: 160, h: 120, text, color: 'yellow' });
const ELEMENTS = { 'elements/a': note(0, '甲 🎈'), 'elements/b': note(200, '乙'), 'elements/c': note(400, '丙') };
const COLORS = ['yellow', 'blue', 'green'];
const BOARD = {
  elements: ELEMENTS,
  controls: [
    { id: 'gap', kind: 'choice', label: '间距', options: [{ value: 'near', label: '近' }, { value: 'mid', label: '中' }, { value: 'far', label: '远' }], value: 'mid' },
    { id: 'paint', kind: 'color', label: '颜色', swatches: COLORS.map((value) => ({ value, label: value })), value: 'yellow' },
    { id: 'extra', kind: 'toggle', label: '多一张', value: false },
  ],
  compute: `(inputs, artifact) => {
    const step = { near: 180, mid: 200, far: 400 }[inputs.gap];
    const writes = [];
    const a = artifact.docs['elements/a'];
    ['a', 'b', 'c'].forEach((id, index) => {
      const now = artifact.docs['elements/' + id];
      const patch = {};
      if (now.x !== a.x + step * index) patch.x = a.x + step * index;
      if (now.color !== inputs.paint) patch.color = inputs.paint;
      if (Object.keys(patch).length) writes.push({ op: 'update', path: 'elements/' + id, patch });
    });
    if (inputs.extra) writes.push({ op: 'set', path: 'elements/d', data: { ...a, x: a.x, y: 300, text: '丁' } });
    return writes;
  }`,
};
const START = `(artifact) => {
  const at = (id) => artifact.docs['elements/' + id];
  const step = at('b').x - at('a').x;
  const gap = { 180: 'near', 200: 'mid', 400: 'far' }[step];
  return { ...(gap && at('c').x - at('b').x === step ? { gap } : {}), ...(at('a').color === at('b').color && at('b').color === at('c').color ? { paint: at('a').color } : {}), extra: false };
}`;
const xs = (content) => content.elements.filter((one) => 'abc'.includes(one.id)).map((one) => one.x);
/** 面板存着的几样：先看时一样都不该动。 */
const held = (page) => JSON.stringify([page.state(), page.adopted(), page.history()]);
const settled = (page, start) => waitFor(() => page.idle() && !page.panel().glancing && (!start || page.state().measured), '歇下来');

test('白板：停上去画面先变，移开一字节不差；取值、动过的控件、清单、撤销都没动', async (t) => {
  for (const start of [undefined, START]) {
    const { open, docs } = await adoptPage(t, { ...BOARD, start });
    const page = await open();
    await settled(page, start);
    // 一样都没拨过时。
    let [drawn, kept, stored] = [JSON.stringify(page.drawn()), held(page), await docs()];
    page.panel().peek({ gap: 'far' });
    await waitFor(() => same(xs(page.drawn()), [0, 400, 800]), '先看');
    assert.equal(held(page), kept);
    page.panel().peek(null);
    await waitFor(() => JSON.stringify(page.drawn()) === drawn, '回去');
    // 拨过一个以后。
    page.move({ paint: 'blue' });
    await waitFor(() => page.state().ready, '算好');
    await settled(page);
    [drawn, kept] = [JSON.stringify(page.drawn()), held(page)];
    page.panel().peek({ extra: true });
    await waitFor(() => page.drawn().elements.length === 4, '先看多一张');
    assert.equal(page.drawn().elements.find((one) => one.id === 'd').color, 'yellow');
    assert.ok(page.drawn().elements.filter((one) => one.id !== 'd').every((one) => one.color === 'blue'), '拨过的还在');
    assert.equal(held(page), kept);
    page.panel().peek(null);
    await waitFor(() => JSON.stringify(page.drawn()) === drawn, '回去');
    await settled(page);
    assert.deepEqual([held(page), await docs()], [kept, stored]);
  }
});

test('白板：停上去画的和点下去画的一模一样', async (t) => {
  for (const start of [undefined, START]) {
    const { open } = await adoptPage(t, { ...BOARD, start });
    const page = await open();
    await settled(page, start);
    for (const inputs of [{ gap: 'near' }, { paint: 'green' }, { extra: true }, { gap: 'far', paint: 'blue' }]) {
      page.panel().peek(inputs);
      await waitFor(() => page.panel().glimpse !== null, '先看');
      const looked = JSON.stringify(page.drawn());
      page.move(inputs);
      assert.equal(JSON.stringify(page.drawn()), looked, '点下去到算好之间不闪回');
      await waitFor(() => page.state().ready && page.idle(), '算好');
      assert.equal(JSON.stringify(page.drawn()), looked);
    }
  }
});

test('白板：停在甲上马上点采纳，写进去的是选着的那一档', async (t) => {
  for (const start of [undefined, START]) {
    const { open, docs } = await adoptPage(t, { ...BOARD, start });
    const page = await open();
    page.move({ paint: 'blue' });
    await waitFor(() => page.state().ready && page.idle(), '算好');
    page.panel().peek({ gap: 'far' });
    await waitFor(() => same(xs(page.drawn()), [0, 400, 800]), '先看');
    const done = page.adopt();
    assert.deepEqual(xs(page.drawn()), [0, 200, 400], '一点就回到选着的');
    page.panel().peek({ gap: 'near' });
    assert.deepEqual([xs(page.drawn()), page.panel().peeking], [[0, 200, 400], false], '正在写时不先看');
    await done;
    await page.quiet();
    const now = await docs();
    assert.deepEqual(['a', 'b', 'c'].map((id) => [now[`elements/${id}`].x, now[`elements/${id}`].color]), [[0, 'blue'], [200, 'blue'], [400, 'blue']]);
    assert.deepEqual([page.state().last?.inputs ?? page.state().adopted?.inputs ?? { gap: 'mid' }].map((inputs) => inputs.gap), ['mid']);
  }
});

test('白板：先看着时别人改了，看的照新内容重画，移开是新内容', async (t) => {
  const { open, others, docs } = await adoptPage(t, { ...BOARD, start: START });
  const page = await open();
  await settled(page, START);
  page.panel().peek({ gap: 'far' });
  await waitFor(() => same(xs(page.drawn()), [0, 400, 800]), '先看');
  await others({ op: 'update', path: 'elements/a', patch: { x: 50, text: '别人改的' } });
  await waitFor(() => same(xs(page.drawn()), [50, 450, 850]), '照新的重画');
  page.panel().peek(null);
  await waitFor(() => same(xs(page.drawn()), [50, 200, 400]), '回到新内容');
  assert.equal(page.drawn().elements.find((one) => one.id === 'a').text, '别人改的');
  assert.deepEqual([page.state().dirty, page.state().touched ?? []], [false, []]);
  assert.equal((await docs())['elements/b'].x, 200);
});

test('白板：从一项挪到旁边那项，中间不弹回去；只认最后停的', async (t) => {
  const { open } = await adoptPage(t, { ...BOARD, start: START });
  const page = await open();
  await settled(page, START);
  const seen = [];
  page.panel().peek({ gap: 'far' });
  await waitFor(() => page.panel().glimpse !== null, '先看');
  const { panel } = page;
  const { format } = panel().deps;
  const [show, clear] = [format.show, format.clear];
  format.show = (changes, over) => (seen.push(Object.keys(changes).length ? 'show' : 'none'), show(changes, over));
  format.clear = () => (seen.push('clear'), clear());
  t.after(() => Object.assign(format, { show, clear }));
  for (const gap of ['near', 'far', 'near']) {
    panel().peek(null);
    panel().peek({ gap });
  }
  await waitFor(() => same(xs(page.drawn()), [0, 180, 360]), '最后停的那一项');
  await settled(page);
  assert.deepEqual([xs(page.drawn()), seen], [[0, 180, 360], ['show']]);
});

test('白板：停在一档上、停在名字上时切出窗口，当作移开；回来鼠标在原处动一下又看得见', async (t) => {
  const { open, docs } = await adoptPage(t, BOARD);
  const page = await open();
  await settled(page);
  page.move({ paint: 'blue' });
  await waitFor(() => page.state().ready && page.idle(), '选中的一档画好');
  const [picked, kept, stored] = [JSON.stringify(page.drawn()), held(page), await docs()];
  const away = () => window.dispatchEvent(new Event('blur'));
  const stir = (pointerType) => window.dispatchEvent(Object.assign(new Event('pointermove'), { pointerType }));
  const looking = () => waitFor(() => same(xs(page.drawn()), [0, 400, 800]), '先看着');
  const back = () => assert.equal(JSON.stringify(page.drawn()), picked);
  page.panel().peek({ gap: 'far' });
  await looking();
  // 焦点进了这一页里网页那个框：窗口也报失焦，整页其实还有焦点。
  globalThis.document = { hasFocus: () => true };
  away();
  delete globalThis.document;
  assert.deepEqual(xs(page.drawn()), [0, 400, 800]);
  away();
  back();
  assert.deepEqual([held(page), await docs()], [kept, stored]);
  stir('touch');
  back();
  stir('mouse');
  await looking();
  // 回来之前鼠标已经挪开了：不再自己冒出来。
  away();
  page.panel().peek(null);
  stir('mouse');
  await settled(page);
  back();
  // 名字上的描边。
  page.panel().name('gap');
  await waitFor(() => page.panel().outlined === 'governed', '描上');
  away();
  assert.equal(page.panel().outlined, null);
  stir('mouse');
  await waitFor(() => page.panel().outlined === 'governed', '又描上');
});

test('白板：正在编辑文字时没有先看', async (t) => {
  const { open } = await adoptPage(t, { ...BOARD });
  const page = await open();
  await settled(page);
  useSelection.setState({ editing: { id: 'a' } });
  t.after(() => useSelection.setState({ editing: null }));
  page.panel().peek({ gap: 'far' });
  await looked(page.panel());
  assert.deepEqual([xs(page.drawn()), page.panel().peeking], [[0, 200, 400], false]);
});

test('白板：随便停、挪、点、移开，最后画着的总是最后点的那几下', async (t) => {
  for (const seed of [11, 12, 13]) {
    const rand = random(seed);
    const { open } = await adoptPage(t, { ...BOARD, start: seed % 2 ? START : undefined });
    const page = await open();
    await settled(page);
    const picked = { gap: 'mid', paint: 'yellow', extra: false };
    const some = () => rand.pick([{ gap: rand.pick(['near', 'mid', 'far']) }, { paint: rand.pick(COLORS) }, { extra: rand.pick([true, false]) }]);
    for (let step = 0; step < 40; step += 1) {
      const kind = rand.pick(['peek', 'peek', 'leave', 'pick', 'wait']);
      const inputs = some();
      if (kind === 'peek') page.panel().peek(inputs);
      if (kind === 'leave') page.panel().peek(null);
      if (kind === 'pick') page.move(Object.assign(picked, inputs));
      if (kind === 'wait') await new Promise((resolve) => setTimeout(resolve, rand.int(60)));
    }
    page.panel().peek(null);
    await waitFor(() => !page.panel().peeking, '移开了');
    await settled(page);
    const spread = { near: 180, mid: 200, far: 400 }[picked.gap];
    assert.deepEqual(xs(page.drawn()), [0, spread, 2 * spread], `种子 ${seed}`);
    assert.deepEqual([...new Set(page.drawn().elements.filter((one) => one.id !== 'd').map((one) => one.color))], [picked.paint], `种子 ${seed}`);
    assert.equal(page.drawn().elements.length, picked.extra ? 4 : 3, `种子 ${seed}`);
    assert.ok(core.canonicalValuesEqual(page.state().inputs, picked), `种子 ${seed}`);
  }
});

/* ---- 文档 ---- */
const DOC = '# 题 🎈\n\n语气：平\n\n长短：中\n';
const TEXT = {
  content: DOC,
  anchor: '语气',
  controls: [
    { id: 'tone', kind: 'choice', label: '语气', options: ['平', '热', '冷'].map((value) => ({ value, label: value })), value: '平' },
    { id: 'size', kind: 'choice', label: '长短', options: ['短', '中', '长'].map((value) => ({ value, label: value })), value: '中' },
  ],
  compute: `(inputs, artifact) => {
    const text = artifact.docs['text/body'].text;
    const next = text.replace(/^语气：.*$/m, '语气：' + inputs.tone).replace(/^长短：.*$/m, '长短：' + inputs.size);
    return next === text ? [] : [{ op: 'update', path: 'text/body', patch: { text: next } }];
  }`,
};
const TEXT_START = `(artifact) => {
  const read = (name) => new RegExp('^' + name + '：(.*)$', 'm').exec(artifact.docs['text/body'].text)?.[1];
  const values = {};
  if (['平', '热', '冷'].includes(read('语气'))) values.tone = read('语气');
  if (['短', '中', '长'].includes(read('长短'))) values.size = read('长短');
  return values;
}`;

test('文档：先看、移开、别人改了、停着点采纳', async (t) => {
  for (const start of [undefined, TEXT_START]) {
    const { open, onDisk, person } = await tunePage(t, { ...TEXT, start });
    const page = await open();
    await waitFor(() => (!start || page.panel.state().measured) && page.sandbox.started === page.sandbox.finished, '歇下来');
    const kept = JSON.stringify([page.panel.state(), page.adopted()]);
    page.panel.peek({ tone: '热' });
    await waitFor(() => page.effect() === DOC.replace('平', '热'), '先看');
    assert.equal(JSON.stringify([page.panel.state(), page.adopted()]), kept);
    page.panel.peek(null);
    await waitFor(() => page.effect() === null, '回去');
    page.panel.set({ size: '长' });
    const picked = DOC.replace('中', '长');
    await waitFor(() => page.effect() === picked && page.panel.state().ready, '拨了');
    page.panel.peek({ tone: '冷' });
    await waitFor(() => page.effect() === picked.replace('平', '冷'), '拨过的上面先看');
    // 别人在上面添一行。
    await person(DOC.replace('# 题 🎈', '# 新题 🎈'));
    await waitFor(() => page.effect() === picked.replace('平', '冷').replace('题', '新题'), '照新的重画');
    await waitFor(() => page.panel.state().ready, '拨过的也重算了');
    const done = page.panel.adopt();
    assert.equal(page.effect(), picked.replace('题', '新题'), '一点就回到选着的');
    await done;
    await onDisk(picked.replace('题', '新题'));
  }
});

/* ---- 网页 ---- */
const PAGE = '<!doctype html>\n<meta charset="utf-8">\n<style>\n  .card { padding: 20px; color: red; }\n</style>\n<div class="card">内容</div>\n<script>let n = 1;</script>\n';
const WEB = {
  at: '内容',
  controls: [
    { id: 'pad', kind: 'choice', label: '留白', options: ['8', '20', '40'].map((value) => ({ value, label: value })), value: '20' },
    { id: 'count', kind: 'toggle', label: '从二数起', value: false },
  ],
  compute: `function (inputs, artifact, kit) {
    const text = artifact.docs['text/body'].text;
    const next = text.replace(/padding: \\d+px/, 'padding: ' + inputs.pad + 'px').replace(/let n = \\d/, 'let n = ' + (inputs.count ? 2 : 1));
    return next === text ? [] : [{ op: 'update', path: 'text/body', patch: { text: next } }];
  }`,
};
const padded = (px) => PAGE.replace('padding: 20px', `padding: ${px}px`);
const face = (panel) => JSON.stringify([panel.state(), panel.note?.() ?? null]);

test('网页：先看、移开；停着点采纳写的是选着的；换不了现成画面的那一档什么都不变、不提示', async (t) => {
  const env = await webPage(t, { content: PAGE, panels: [WEB], frame: { patchMs: 30 } });
  const page = await env.open();
  const [panel, inside] = opening(() => page.panel());
  const before = face(panel);
  panel.peek({ pad: '40' });
  await waitFor(() => page.seen() === padded(40), '先看');
  assert.equal(face(panel), before);
  panel.peek(null);
  await waitFor(() => page.seen() === PAGE, '回去');
  const { length } = page.drawn;
  panel.peek({ count: true });
  await looked(inside);
  assert.deepEqual([page.seen(), page.drawn.length, face(panel)], [PAGE, length, before], '动了脚本的那一档');
  // 从看得了的挪到看不了的：回到选着的。
  panel.peek({ pad: '40' });
  await waitFor(() => page.seen() === padded(40), '又看');
  panel.peek({ count: true });
  await waitFor(() => page.seen() === PAGE, '回到选着的');
  // 停着点采纳。
  panel.set('pad', '8');
  await waitFor(() => panel.state().ready && page.seen() === padded(8), '选了 8');
  panel.peek({ pad: '40' });
  await waitFor(() => page.seen() === padded(40), '再看 40');
  panel.adopt();
  await waitFor(async () => (await env.stored()) === padded(8), '写的是选着的');
  await waitFor(() => page.seen() === padded(8), '画面也是');
  assert.equal(page.started(), 1);
  assert.ok(!JSON.stringify(panel.state()).includes(CANNOT));
});

test('网页：看着旧版本时没有先看', async (t) => {
  const env = await webPage(t, { content: PAGE, panels: [WEB] });
  const page = await env.open();
  const [panel, inside] = opening(() => page.panel());
  await env.agent('内容', '新内容');
  await waitFor(() => page.seen()?.includes('新内容'), '换新');
  await page.old.look(1);
  await waitFor(() => page.seen() === PAGE, '看第一版');
  panel.peek({ pad: '40' });
  await looked(inside);
  assert.deepEqual([page.seen(), inside.peeking], [PAGE, false]);
});
