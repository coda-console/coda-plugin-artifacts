// 底边、选中条、右键各有什么：每一种东西、一样和几样、宽和窄、锁着、正在打字、有没有面板、只能看。
import assert from 'node:assert/strict';
import test from 'node:test';
import { SAMPLES, boardMenu, bottomTools, checkGroups, checkRows, core, facts, hands, idsOf, itemMenu, laidOut, marks, penTools, plusRows, pressAll, reachable, sample, selectionTools, snapshot, spots } from './support/board-tools.mjs';
import { MOVES, pathTo } from './support/board-tools-moves.mjs';
import { random } from './support/random.mjs';

const FAR = sample('note', 'far', { x: 3000 });
const TYPED = { bold: true, italic: false, list: false, link: false, canBold: true, canMark: true, canList: true };
const bar = (elements, ids, more) => {
  const hand = hands();
  const made = selectionTools(snapshot(elements, ids, more), hand);
  if (made) checkGroups(made.tools, ids.join());
  return made && { ...made, hand, face: (wide) => laidOut(made.tools, wide).face.map(({ id }) => id).join(' '), layer: (id) => idsOf(made.tools.flat().find((item) => item.id === id).rows()).join(' ') };
};

// ---- 每一种东西 ----

/** 手写的：选中这一样，窄的地方面上有哪几颗；宽的地方在副本前面多哪几颗。 */
const ONE = {
  note: ['color text duplicate delete more', 'bold align lock'],
  shape: ['color text duplicate delete more', 'bold align lock'],
  text: ['color text duplicate delete more', 'bold align lock'],
  table: ['color text duplicate delete more', 'align lock'],
  container: ['color rename duplicate delete more', 'lock'],
  stroke: ['color duplicate delete more', 'lock'],
  arrow: ['color line duplicate delete more', 'lock'],
  image: ['crop link duplicate delete more', 'lock'],
  video: ['duplicate delete more', 'lock'], // 旧文件里的视频放不了：没有播放和进度
  sticker: ['duplicate delete more', 'lock'],
  html: ['duplicate delete more', 'lock'],
  timer: ['duplicate delete more', 'lock'],
  link: ['open duplicate delete more', 'lock'],
};
const LINKS = { link: [{ href: 'https://example.com/', label: 'example.com', inBoard: false }] };

test('每一种东西选中时有哪几颗：窄的几颗照表，宽的只在副本前面多几颗', () => {
  assert.deepEqual(new Set(Object.keys(ONE)), new Set([...core.ELEMENT_TYPES, 'video']), '每一种都写了');
  for (const [what, [narrow, wide]] of Object.entries(ONE)) {
    const made = bar([sample(what, 'a'), FAR], ['a'], { links: LINKS[what] ?? [] });
    assert.equal(made.face(false), narrow, what);
    assert.equal(made.face(true), narrow.replace('duplicate', `${wide} duplicate`), what);
    assert.ok(made.say && !made.panel, what);
    assert.ok(bar([sample(what, 'a')], ['a'], { panel: true }).panel, `${what} 有面板时多一颗`);
  }
});

test('锁着的只有解锁；链接还能开', () => {
  for (const what of Object.keys(ONE)) {
    const made = bar([sample(what, 'a', { locked: true })], ['a'], { links: LINKS[what] ?? [] });
    assert.equal(made.face(true), { link: 'open lock' }[what] ?? 'lock', what);
    const menu = pressAll(checkRows(itemMenu(snapshot([sample(what, 'a', { locked: true })], ['a']), made.hand, null, null), what), made.hand).map((one) => one.do);
    assert.deepEqual(menu, ['lock', 'copy', 'paste', 'duplicate', 'copy-link', 'zoom-selection'], what);
  }
  assert.equal(bar([sample('note', 'a', { locked: true }), sample('shape', 'b', { locked: true })], ['a', 'b']).face(true), 'lock');
});

test('点开的一层：颜色、文字、线条、更多', () => {
  const note = bar([sample('note', 'a'), FAR], ['a']);
  assert.equal(note.layer('color'), 'fill');
  assert.equal(note.layer('text'), 'size size-px bold italic list text-align link');
  assert.equal(note.layer('more'), 'front back lock copy-link');
  const shape = bar([sample('shape', 'a'), FAR], ['a']);
  assert.equal(shape.layer('color'), 'fill line');
  assert.match(shape.layer('more'), /^(kind-\w+ ){13}front back lock copy-link$/);
  assert.equal(bar([sample('text', 'a')], ['a']).layer('color'), 'text-color');
  assert.equal(bar([sample('table', 'a')], ['a']).layer('text'), 'size size-px text-align');
  assert.equal(bar([sample('arrow', 'a')], ['a']).layer('line'), 'arrow-line head-start head-end');
  assert.match(bar([sample('html', 'a')], ['a']).layer('more'), /^code /);
  assert.match(bar([sample('note', 'a')], ['a'], { links: LINKS.link }).layer('more'), /^open-0 /);
  assert.equal(bar([sample('link', 'a'), FAR], ['a'], { links: LINKS.link }).layer('more'), 'front back lock copy-link', '链接卡的打开已经在条上');
});

test('颜色那颗是现在的颜色：没有填充是棋盘格，几样不一样是虚线圆', () => {
  const icon = (elements) => bar(elements, elements.map(({ id }) => id)).tools.flat()[0].icon;
  assert.deepEqual(icon([sample('note', 'a', { color: 'pink' })]), { swatch: core.blockColorHex('pink') });
  assert.match(icon([sample('shape', 'a', { hollow: true, stroke: 'ink' })]).swatch, /conic/);
  assert.match(icon([sample('table', 'a', { head: false })]).swatch, /conic/);
  assert.match(icon([sample('note', 'a'), sample('note', 'b', { color: 'pink' })]).svg, /dasharray/);
  assert.deepEqual(icon([sample('note', 'a', { color: '#123456' })]), { swatch: '#123456' }, '调色板外的颜色也认');
});

test('一个字也没有的时候，粗体、斜体、列表是灰的', () => {
  const marks = (text) => bar([sample('note', 'a', { text })], ['a']).tools.flat().find(({ id }) => id === 'text').rows()[1].map(({ disabled }) => disabled);
  assert.deepEqual([marks(''), marks('有字')], [[true, true, true], [false, false, false]]);
});

test('两头挂着别的东西的箭头复制不了，条上没有副本，右键里按了说为什么', () => {
  const arrow = sample('arrow', 'a', { from: 'n', to: [500, 0] });
  assert.equal(bar([sample('note', 'n'), arrow], ['a']).face(false), 'color line delete more');
  assert.ok(bar([sample('note', 'n'), arrow], ['n', 'a']), '连着的东西一起选就能复制');
  assert.ok(idsOf(itemMenu(snapshot([sample('note', 'n'), arrow], ['a']), hands(), null, null)).includes('duplicate'));
});

test('已经在最上面的置顶是灰的，最下面的置底是灰的', () => {
  const pile = [sample('note', 'a'), sample('shape', 'b'), sample('text', 'c')];
  const grey = (id) => bar(pile, [id]).tools.flat().find((item) => item.id === 'more').rows().flat().filter(({ disabled }) => disabled).map((act) => act.id);
  assert.deepEqual([grey('a'), grey('b'), grey('c')], [['back'], [], ['front']]);
  const ridden = [sample('shape', 'b'), sample('note', 'a'), sample('sticker', 's', { x: 50, y: 30, on: ['a', 0.5, 0.5, 160, 100] })];
  assert.ok(idsOf(itemMenu(snapshot(ridden, ['a']), hands(), null, null).map((row) => row.filter(({ id, disabled }) => id === 'front' && disabled))).length, '上面只有骑着它的贴纸，也算最上面');
});

// ---- 图里的一层、打字、不该出 ----

test('有图层的图多一颗图层；选中一层时条换成这一层的', () => {
  assert.match(bar([sample('image', 'a')], ['a'], { layered: true }).face(false), /^crop layers link/);
  const layer = bar([sample('image', 'a')], ['a'], { layered: true, layer: { forward: '已在最上层', front: '已在最上层' } });
  assert.equal(layer.face(true), 'layers forward backward hide more');
  assert.equal(layer.layer('more'), 'front back');
  assert.deepEqual(layer.tools.flat().map((item) => item.disabled === true), [false, true, false, false, false]);
});

test('打字时换成打字用的几颗，最后还是「说一句」；格子里多行列', () => {
  for (const what of ['note', 'shape', 'text']) {
    const made = bar([sample(what, 'a')], ['a'], { editing: { kind: 'element', id: 'a' }, typed: TYPED });
    assert.equal(made.face(true), 'bold italic list link text color', what);
    assert.equal(made.layer('text'), 'size size-px text-align', '条上有的不再摆一遍');
    assert.ok(made.say, what);
    assert.equal(made.tools[0][0].on, true, '粗体看正在打的地方');
  }
  const cell = (row) => bar([sample('table', 'a')], ['a'], { editing: { kind: 'cell', id: 'a', row, col: 'c1' }, typed: { ...TYPED, canList: false } });
  assert.equal(cell('r2').face(true), 'bold italic link text color cells');
  assert.equal(cell('r2').layer('color'), 'fill cell-fill heat-cols heat-rows');
  assert.equal(cell('r1').layer('color'), 'fill heat-cols', '表头那一行没有单元格颜色和行热力图');
  assert.ok(bar([sample('note', 'a')], ['a'], { editing: { kind: 'element', id: 'a' } }).tools[0].slice(0, 2).every((act) => act.disabled), '还没落进去时粗斜是灰的');
});

test('右键、长按一格有「在这里说一句」，说的是那一格', () => {
  const made = bar([sample('table', 'a')], ['a']);
  const cell = { table: 'a', row: 'r2', col: 'c1' };
  const rows = checkRows(itemMenu(snapshot([sample('table', 'a')], ['a']), made.hand, null, cell), 'table');
  assert.deepEqual(pressAll(rows, made.hand).filter((one) => one.do === 'say'), [{ do: 'say', at: null, cell }]);
  assert.ok(!idsOf(itemMenu(snapshot([sample('table', 'a')], ['a']), made.hand, null, null)).includes('say'), '不在格子上没有');
});

test('不该出条的时候不出', () => {
  const note = [sample('note', 'a'), sample('arrow', 'b')];
  assert.equal(bar(note, []), null);
  assert.equal(bar(note, ['gone']), null, '选中的已经被别人删了');
  assert.equal(bar(note, ['a'], { busy: true }), null);
  assert.equal(bar(note, ['a'], { tool: { tool: 'pen', ink: 'ink' } }), null);
  assert.ok(bar(note, ['b'], { tool: { tool: 'arrow', ink: 'ink' } }), '拿着箭头工具时刚画的箭头照样有条');
  assert.equal(bar(note, ['b'], { editing: { kind: 'arrow-label', id: 'b' } }), null);
  assert.equal(bar([sample('container', 'a')], ['a'], { editing: { kind: 'element', id: 'a' } }), null, '分区改名没有打字的条');
  const hint = [sample('text', 'a', { text: '', placeholder: '写点什么' })];
  assert.equal(bar(hint, ['a'], { editing: { kind: 'element', id: 'a' }, typed: TYPED }), null);
  assert.ok(bar(hint, ['a'], { editing: { kind: 'element', id: 'a', formatted: true }, typed: TYPED }));
});

test('只能看的人：没有条；右键只有看和复制', () => {
  for (const what of Object.keys(ONE)) {
    const made = bar([sample(what, 'a')], ['a'], { editable: false });
    assert.equal(made, null, what);
    assert.deepEqual(idsOf(itemMenu(snapshot([sample(what, 'a')], ['a'], { editable: false }), hands(), null, null)), ['copy', 'copy-link', 'zoom-selection']);
  }
  const { groups, phone } = bottomTools(snapshot([], [], { editable: false }), hands());
  assert.deepEqual([idsOf(checkGroups(groups, '只读')), phone.id], [['zoom-out', 'fit', 'zoom-in'], 'fit']);
  assert.deepEqual(idsOf(boardMenu(snapshot([sample('note', 'a')], [], { editable: false }), hands(), null)), ['select-all', 'letterKeys', 'wheelZooms']);
});

// ---- 几样 ----

/** 手写的：每一种东西各受得了什么。几样一起选，颜色和文字只摆每一样都受得了的；箭头跟着别的东西时不算它。 */
const TAKES = {
  note: 'fill words marks', shape: 'fill border words marks', text: 'textcolor words marks +fill +border', table: 'fill words', container: 'fill', stroke: 'ink', arrow: 'line',
  image: '', video: '', sticker: '', html: '', timer: '', link: '',
};
const kindOf = (element) => (element.video ? 'video' : element.type);
/** 笨办法：一样一样问过去，回答颜色那一层该有哪几排、有没有文字、有没有线条。 */
function expected(elements) {
  const free = elements.some((one) => !one.locked) ? elements.filter((one) => !one.locked) : elements;
  const rest = free.filter((one) => one.type !== 'arrow');
  const kinds = (rest.length > 0 ? rest : free).map(kindOf);
  const arrows = free.length - rest.length;
  const every = (word, others) => kinds.some((kind) => TAKES[kind].split(' ').includes(word)) && kinds.every((kind) => TAKES[kind].split(' ').some((one) => one === word || others.includes(one)));
  const rows = [];
  if (every('fill', ['+fill'])) rows.push('fill');
  if (every('border', arrows ? ['+border'] : ['+border']) || every('ink', ['border']) || every('line', []) || (arrows > 0 && rest.length > 0 && kinds.every((kind) => kind === 'text'))) rows.push('line');
  if (kinds.every((kind) => kind === 'text')) rows.push('text-color');
  return { rows, words: every('words', []), line: rest.length === 0 };
}

test('几样一起选：两两配对，颜色只有都受得了的几排，对齐、组合、删除在', () => {
  const kinds = Object.keys(SAMPLES);
  for (const a of kinds)
    for (const b of kinds)
      for (const locked of [false, true]) {
        const elements = [sample(a, 'a'), sample(b, 'b', { x: 1000, ...(locked ? { locked } : {}) })];
        const made = bar(elements, ['a', 'b']);
        const want = expected(elements);
        const face = made.face(true).split(' ');
        const say = `${a} 和 ${b}${locked ? '（锁着）' : ''}`;
        assert.deepEqual(face.includes('color') ? made.layer('color').split(' ') : [], want.rows, say);
        assert.equal(face.includes('text'), want.words, say);
        assert.equal(face.includes('line'), want.line, say);
        assert.ok(face.includes('delete') && !face.includes('more'), say);
      }
  const three = [sample('note', 'a'), sample('shape', 'b'), sample('note', 'c', { y: 300 })];
  assert.equal(bar(three, ['a', 'b', 'c']).face(true), 'color text edges group delete');
  assert.match(bar(three, ['a', 'b', 'c']).layer('edges'), /^edge-left edge-hcenter edge-right edge-top edge-vcenter edge-bottom tidy$/);
  assert.equal(bar(three.map((one) => ({ ...one, groups: ['g'] })), ['a', 'b', 'c']).face(true), 'color text ungroup delete', '已经是一组：只能取消，也没有别的可对齐');
});

// ---- 底边、＋、画笔 ----

test('底边：窄了先收文件、再收图片，表格和分区收进形状；没有选择和抓手', () => {
  const { groups, phone } = bottomTools(snapshot([], []), hands());
  checkGroups(groups, '底边');
  const face = (wide, drop) => laidOut(groups, wide, drop).face.map(({ id }) => id).join(' ');
  assert.equal(face(true), 'note text shape pen image files table frame undo redo zoom-out fit zoom-in');
  assert.equal(face(false), 'note text shape pen image files undo redo fit');
  assert.equal(face(false, 1), 'note text shape pen image undo redo fit', '最窄时第一个收的是文件');
  assert.equal(face(false, 2), 'note text shape pen undo redo fit');
  assert.ok(['files', 'table', 'frame'].every((id) => idsOf(laidOut(groups, false, 1).layers.get('shape')).includes(id)));
  assert.ok(['files', 'upload', 'stickers', 'table', 'frame'].every((id) => idsOf(laidOut(groups, false, 2).layers.get('shape')).includes(id)));
  assert.equal(phone, 'add');
  assert.deepEqual(groups[1].map(({ disabled }) => disabled), [false, true], '没得重做就是灰的');
});

test('点一下拿起，再点当前的放下；手指点一下直接放，只有笔是拿起来', () => {
  const press = (tool, touch, id, layerOpen = false) => {
    const hand = hands();
    const item = bottomTools(snapshot([], [], { touch, tool: { ...tool, ink: 'ink' } }), hand).groups.flat().flatMap((one) => (one.kind === 'open' && one.id === 'shape' ? [one, ...one.rows().flat()] : [one])).find((one) => one.id === id);
    (item.toggleOff ?? (layerOpen ? item.dismiss : item.press ?? item.run))?.();
    return [item.on, hand.sent[0]];
  };
  assert.deepEqual(press({ tool: 'select' }, false, 'note'), [false, { do: 'take', pick: { tool: 'note' } }]);
  assert.deepEqual(press({ tool: 'note' }, false, 'note'), [true, { do: 'take', pick: { tool: 'select' } }]);
  assert.deepEqual(press({ tool: 'shape', kind: 'diamond' }, false, 'shape-diamond'), [true, { do: 'take', pick: { tool: 'select' } }]);
  assert.deepEqual(press({ tool: 'shape', kind: 'diamond' }, false, 'shape-cloud'), [false, { do: 'take', pick: { tool: 'shape', kind: 'cloud' } }]);
  assert.deepEqual(press({ tool: 'arrow' }, false, 'shape'), [true, { do: 'take', pick: { tool: 'select' } }]);
  assert.deepEqual(press({ tool: 'sticker' }, false, 'image'), [true, { do: 'take', pick: { tool: 'select' } }]);
  assert.deepEqual(press({ tool: 'pen' }, false, 'pen'), [true, undefined]);
  assert.deepEqual(press({ tool: 'pen' }, false, 'pen', true), [true, { do: 'take', pick: { tool: 'select' } }]);
  assert.deepEqual(press({ tool: 'select' }, true, 'note'), [false, { do: 'put', pick: { tool: 'note' } }]);
  assert.deepEqual(press({ tool: 'select' }, true, 'pen'), [false, { do: 'take', pick: { tool: 'pen' } }]);
});

test('底边亮着的都是正拿着的工具（收着时底下那一条靠它留着）；没拿着的一颗也不亮', () => {
  const held = (one, touch) => bottomTools(snapshot([], [], { touch, tool: { ink: 'ink', ...one } }), hands()).groups.flat().filter((item) => item.on === true).map((item) => [item.id, item.tool]);
  for (const [one, id] of [[{ tool: 'note' }, 'note'], [{ tool: 'text' }, 'text'], [{ tool: 'shape', kind: 'cloud' }, 'shape'], [{ tool: 'arrow' }, 'shape'], [{ tool: 'pen' }, 'pen'], [{ tool: 'pen', erasing: true }, 'pen'], [{ tool: 'sticker' }, 'image'], [{ tool: 'table' }, 'table'], [{ tool: 'container' }, 'frame']]) {
    assert.deepEqual(held(one, false), [[id, true]], one.tool);
  }
  for (const touch of [false, true]) assert.deepEqual(held({ tool: 'select' }, touch), []);
  assert.deepEqual(held({ tool: 'pen' }, true), [['pen', true]]);
});

test('iPhone 的 ＋ 里每一样都用得了；拿着笔时底下是颜色和撤销，完成就放下', () => {
  const hand = hands();
  const touch = (more) => snapshot([], [], { touch: true, ...more });
  const sent = pressAll(plusRows(bottomTools(touch(), hand).groups), hand);
  const puts = sent.filter((one) => one.do === 'put').map(({ pick }) => pick.kind ?? pick.tool);
  assert.deepEqual(new Set(puts), new Set(['note', 'text', 'arrow', 'table', 'container', ...core.SHAPE_KINDS]));
  assert.ok(sent.some((one) => one.block?.[0] === 'stickers') && sent.some((one) => one.do === 'fit'));
  assert.ok(sent.some((one) => one.block?.[0] === 'files'), '＋ 里的「文件」点开是它自己那一层');
  for (const touched of [false, true]) {
    const looking = bottomTools(snapshot([], [], { touch: touched, editable: false }), hands()).groups.flat().map(({ id }) => id);
    assert.ok(!looking.includes('files'), '只能看的板上没有「文件」');
  }
  assert.equal(penTools(touch(), hand), null);
  const pen = penTools(touch({ tool: { tool: 'pen', ink: 'blue' } }), hand);
  assert.deepEqual(idsOf(checkGroups(pen.groups, '笔')), ['pen-ink', 'eraser', 'undo', 'redo']);
  pen.done();
  assert.deepEqual(hand.sent.at(-1), { do: 'take', pick: { tool: 'select' } });
});

// ---- 右键 ----

test('还没复制过东西时，右键的粘贴是灰的，说得出为什么', () => {
  const paste = (rows) => rows.flat().find(({ id }) => id === 'paste').disabled;
  const note = sample('note');
  for (const [noPaste, want] of [[null, false], ['先复制', '先复制']]) {
    const facts = snapshot([note], ['note'], { noPaste });
    assert.deepEqual([paste(boardMenu(facts, hands(), null)), paste(itemMenu(facts, hands(), null, null))], [want, want]);
  }
});

test('这一列没有两个数字时，热力图的开关是灰的；已经开着的还关得掉', () => {
  const heat = (more) => {
    const facts = snapshot([sample('table', 'a', more)], ['a']);
    return itemMenu(facts, hands(), null, { table: 'a', row: 'r2', col: 'c1' }).flat().find(({ id }) => id === 'heat-cols').disabled;
  };
  const words = { r1: { at: 1, c1: '甲' }, r2: { at: 2, c1: '乙' }, r3: { at: 3, c1: '丙' } };
  assert.deepEqual([heat({}), heat({ rows: words }), heat({ rows: words, heat: { cols: { c1: 'green' } } })], [false, '热力图需要两个同类型的数字', false]);
});

test('右键空白处：平铺，分区一条一个；手机上没有键盘和滚轮的两个开关', () => {
  const board = [sample('container', 's'), sample('arrow', 'b', { dash: true, flow: true })];
  const rows = (touch) => idsOf(checkRows(boardMenu(snapshot(board, [], { touch, sections: [{ id: 's', title: '分区' }] }), hands(), null), '空白')).join(' ');
  assert.equal(rows(false), 'say paste select-all go-s letterKeys wheelZooms animateLines');
  assert.equal(rows(true), 'say paste select-all go-s animateLines');
  assert.deepEqual(idsOf(boardMenu(snapshot([], []), hands(), null)), ['say', 'paste', 'letterKeys', 'wheelZooms']);
});

test('右键一样东西：「⋯」里有的都有，加上剪切、复制、粘贴、副本、删除；没选中什么就没有', () => {
  for (const what of Object.keys(ONE)) {
    const made = bar([sample(what, 'a'), FAR], ['a']);
    const menu = idsOf(checkRows(itemMenu(snapshot([sample(what, 'a'), FAR], ['a']), hands(), null, null), what));
    for (const id of [...made.layer('more').split(' '), 'cut', 'copy', 'paste', 'duplicate', 'delete']) assert.ok(menu.includes(id), `${what}：${id}`);
  }
  assert.deepEqual(itemMenu(snapshot([], ['gone']), hands(), null, null), []);
  const table = [sample('table', 'a')];
  assert.ok(!idsOf(itemMenu(snapshot(table, ['a']), hands(), null, { table: 'other', row: 'r1', col: 'c1' })).includes('row-above'), '指着的不是这张表');
  assert.ok(!idsOf(itemMenu(snapshot(table, ['a']), hands(), null, { table: 'a', row: 'gone', col: 'c1' })).includes('heat-cols'), '那一行刚被删掉');
});

// ---- 旧入口 ----

for (const [place, moves] of Object.entries(MOVES))
  test(`旧${place}里的每一样都还够得着，或者说清楚为什么去掉`, () => {
    for (const { was, where, want, phone, gone, elsewhere } of moves) {
      if (gone ?? elsewhere) continue;
      for (const touch of [false, true]) {
        if (touch && phone) continue;
        const path = pathTo(where, touch, want);
        assert.ok(path, `${was}（${where}，${touch ? 'iPhone' : 'Mac'}）够不着了`);
        assert.ok(path.clicks <= 3, `${was}：要点 ${path.clicks} 下`);
      }
    }
  });

// ---- 随机 ----

test('随机选、改、删、锁：条始终对得上，窄了什么也不少', () => {
  const kinds = Object.keys(SAMPLES);
  for (let seed = 1; seed <= 400; seed += 1) {
    const r = random(seed);
    let next = 0;
    let elements = Array.from({ length: 6 }, () => sample(r.pick(kinds), `e${(next += 1)}`, { ...(r.int(4) === 0 ? { locked: true } : {}) }));
    let ids = [];
    for (let step = 0; step < 12; step += 1) {
      const turn = r.int(6);
      if (turn === 0) elements = elements.filter(() => r.int(4) > 0);
      else if (turn === 1) elements = [...elements, sample(r.pick(kinds), `e${(next += 1)}`)];
      else if (turn === 2) elements = elements.map((one) => (r.int(3) === 0 ? { ...one, locked: !one.locked } : one));
      else if (turn === 3 && elements.length > 1) elements = elements.map((one) => (one.type === 'note' || one.type === 'shape' ? { ...one, color: r.pick(core.NOTE_COLORS), groups: r.int(2) ? ['g'] : undefined } : one));
      else ids = elements.filter(() => r.int(3) === 0).map(({ id }) => id);
      // ids 里可能有刚被别处删掉的，这正是要看的。
      const chosen = elements.filter(({ id }) => ids.includes(id));
      const made = bar(elements, ids, { panel: r.int(2) === 0 });
      const say = `种子 ${seed} 第 ${step} 步`;
      if (chosen.length === 0) {
        assert.equal(made, null, say);
        continue;
      }
      const locked = chosen.every((one) => one.locked);
      const face = made.face(true).split(' ');
      assert.equal(made.panel !== undefined && chosen.length > 1, false, say);
      if (locked) assert.ok(face.includes('lock') && !face.includes('delete') && !face.includes('color'), say);
      else {
        const want = expected(chosen);
        assert.deepEqual(face.includes('color') ? made.layer('color').split(' ') : [], want.rows, say);
        assert.deepEqual([face.includes('text'), face.includes('line'), face.includes('delete')], [want.words, want.line, true], say);
        const fill = made.tools.flat().find(({ id }) => id === 'color')?.rows().flat().find(({ id }) => id === 'fill');
        if (fill) {
          const free = chosen.filter((one) => !one.locked && ['note', 'shape', 'container', 'table'].includes(one.type));
          assert.equal(fill.value, new Set(free.map(({ color }) => color)).size === 1 ? free[0].color : null, say);
        }
      }
      const commands = (wide, drop) => new Set(reachable(made.tools, made.hand, wide, drop).map((one) => JSON.stringify(one)));
      const all = commands(true, 0);
      for (const drop of [0, 1, 2]) assert.deepEqual([...commands(false, drop)].sort(), [...all].sort(), `${say}：窄了少了东西`);
      for (const { id } of [...all].map((one) => JSON.parse(one))) assert.ok(id === undefined || chosen.some((one) => one.id === id), `${say}：命令指着没选中的`);
      checkRows(itemMenu(snapshot(elements, ids), made.hand, null, null), say);
    }
  }
});

// ---- 放在哪 ----

test('直接放：离眼前中间最近的空处，一格一格试的笨办法找不到更近的', () => {
  let below = 0;
  for (let seed = 1; seed <= 300; seed += 1) {
    const r = random(seed);
    const even = (n) => r.int(n) * 2;
    const view = { x: even(20) - 20, y: even(20) - 20, w: 40 + even(20), h: 40 + even(20) };
    const size = { w: 6 + even(12), h: 6 + even(12) };
    const gap = r.int(4);
    const boxes = Array.from({ length: r.int(seed % 2 ? 8 : 40) }, () => ({ x: view.x - 10 + r.int(view.w + 20), y: view.y - 10 + r.int(view.h + 20), w: r.int(30), h: r.int(30) }));
    const free = (x, y) => boxes.every((box) => x >= box.x + box.w + gap || x + size.w <= box.x - gap || y >= box.y + box.h + gap || y + size.h <= box.y - gap);
    const middle = [view.x + (view.w - size.w) / 2, view.y + (view.h - size.h) / 2];
    let best = Infinity;
    for (let x = view.x; x <= view.x + view.w - size.w; x += 1) for (let y = view.y; y <= view.y + view.h - size.h; y += 1) if (free(x, y)) best = Math.min(best, Math.hypot(x - middle[0], y - middle[1]));
    const spot = spots.freeSpot(size, view, boxes, gap);
    assert.ok(free(spot.x, spot.y), `种子 ${seed}：压着东西`);
    assert.equal(spot.seen, best < Infinity, `种子 ${seed}`);
    if (spot.seen) assert.ok(Math.abs(Math.hypot(spot.x - middle[0], spot.y - middle[1]) - best) < 1e-9, `种子 ${seed}：有更近的`);
    else {
      below += 1;
      let y = middle[1];
      while (!free(middle[0], y)) y += 1;
      assert.deepEqual([spot.x, spot.y], [middle[0], y], `种子 ${seed}：没放在往下第一块空处`);
    }
  }
  assert.ok(below > 20, '塞满了的也试到了');
});

test('占着的地方：画的线不算，包住眼前的分区不算，箭头只算它走的线', () => {
  const view = { x: 0, y: 0, w: 300, h: 300 };
  const taken = (element) => spots.takenBoxes([element], view, new Map(), 1);
  assert.equal(taken(sample('stroke', 'a')).length, 0);
  assert.equal(taken(sample('container', 'a', { x: -100, y: -100, w: 900, h: 900 })).length, 0);
  assert.equal(taken(sample('container', 'a', { x: 50, y: 50, w: 100, h: 100 })).length, 1);
  const boxes = taken(sample('arrow', 'a', { from: [0, 0], to: [300, 300] }));
  assert.ok(boxes.every((box) => box.w < 40 || box.h < 40), '拐弯的箭头只占它走的几段');
  assert.ok(spots.freeSpot({ w: 100, h: 100 }, view, boxes, 8).seen, '箭头旁边还放得下');
  const slant = spots.lineBoxes([0, 0, 320, 160]);
  assert.ok(slant.length === 10 && slant.every((box) => box.w === 32 && box.h === 16), '斜的切成小段');
  assert.equal(taken(sample('arrow', 'a', { label: '下一步' })).length, taken(sample('arrow', 'a')).length + 1, '线上的字也占地方');
});

// ---- 整段的链接 ----

test('整段贴链接：都连上，再贴一个就改，移除以后字还在；代码不动', () => {
  const profile = core.DEFAULT_TEXT_PROFILE;
  const link = (text, href, label) => marks.linkWholeText(text, profile, href, label);
  assert.equal(link('看这里', 'https://a.com/'), '[看这里](https://a.com/)');
  assert.equal(link('[看这里](https://a.com/)', 'https://b.com/'), '[看这里](https://b.com/)');
  assert.equal(link('[看这里](https://a.com/)', null), '看这里');
  assert.equal(link('没有链接', null), undefined);
  assert.equal(link('', 'https://a.com/', '网页'), '[网页](https://a.com/)');
  assert.equal(link('- 一\n- 二', 'https://a.com/'), '- [一](https://a.com/)\n- [二](https://a.com/)');
  assert.match(link('先 `npm i` 再跑', 'https://a.com/'), /^\[先\]\(.*\) `npm i` \[再跑\]\(.*\)$/);
  assert.equal(link('字'.repeat(profile.cap - 3), 'https://a.com/'), 'long');
  assert.deepEqual(marks.linksInText('[a](https://a.com/) 和 [b](https://a.com/) [c](https://c.com/)', profile), ['https://a.com/', 'https://c.com/']);
});

test('选中的在白板上占多大：分区连标题，几样合起来', () => {
  const box = (elements) => facts.chosenBounds(snapshot(elements, elements.map(({ id }) => id)), 1);
  assert.deepEqual(box([sample('shape', 'a'), sample('image', 'b')]), { x: 200, y: 0, w: 360, h: 500 });
  assert.ok(box([sample('container', 'a')]).y < 0);
});
