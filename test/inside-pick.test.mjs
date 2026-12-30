// 点在一个地方选哪一样（frame/inside-pick.ts），和两边说的话怎么认（frame/inside-talk.ts）。真的浏览器里的检查见 scripts/harness-inside.mjs。
import assert from 'node:assert/strict';
import test from 'node:test';
import { beneath, choose, isPiece, outOf, rings } from '../vendor/open-artifacts/packages/editor-kit/src/frame/inside-pick.ts';
import { random } from './support/random.mjs';
import { readInside } from '../vendor/open-artifacts/packages/editor-kit/src/frame/inside-talk.ts';

/** 没写的几样照常见的补：有底色边框的不铺满；里面写着字的那一层，点在它的字上。 */
const thing = (own) => ({ control: false, art: false, inline: false, box: false, framed: own.box ?? false, piece: true, prose: false, near: own.prose ?? false, bare: !own.arts && !own.art, arts: false, words: '', full: (own.words ?? '') !== '' || own.arts === true || own.art === true, width: 300, height: 24, ...own });
const text = (words, own) => ({ words, prose: true, ...own });
/** 从最里层往外写；回答选中的那一层的名字，空处在后面加「里」；一层都没有合适的是「整页」。 */
const pick = (...chain) => {
  const things = chain.map(([, own]) => thing(own));
  const { at, empty } = choose((i) => things[i]);
  return `${chain[at]?.[0] ?? '整页'}${empty ? '里' : ''}`;
};
const page = ['main', { words: '一整页的字，很多很多', height: 2000 }];

test('按钮、链接里的字，选按钮、链接', () => {
  assert.equal(pick(['span', { inline: true, words: '好' }], ['button', { control: true, box: true, words: '好' }], page), 'button');
  assert.equal(pick(['b', { words: '标题' }], ['chip', { box: true, words: '新' }], ['card', { control: true, words: '标题 新' }], page), 'card');
  assert.equal(pick(['a', { control: true, inline: true, words: '链接' }], ['p', { words: '有链接的一段' }], page), 'a');
});

test('图：里面点哪都是整张；按钮里的小图标算按钮，只包着大图的链接选图', () => {
  assert.equal(pick(['rect', { inline: true }], ['g', { inline: true, words: '甲' }], ['svg', { art: true, words: '甲 乙', height: 300 }], page), 'svg');
  assert.equal(pick(['path', { inline: true }], ['svg', { art: true, width: 16, height: 16 }], ['button', { control: true }], page), 'button');
  assert.equal(pick(['img', { art: true, width: 200, height: 200 }], ['a', { control: true, arts: true }], page), 'img');
  assert.equal(pick(['img', { art: true, width: 200, height: 200 }], ['a', { control: true, arts: true, words: '看大图' }], page), 'a');
});

test('一段话里的加粗、代码选这段话；有底色的小块、带图标的一项选它自己', () => {
  assert.equal(pick(['b', text('重', { inline: true })], ['i', { inline: true, words: '很重' }], ['p', text('这件事很重要')], page), 'p');
  assert.equal(pick(['code', text('x', { inline: true, box: true })], ['p', text('变量 x')], page), 'code');
  assert.equal(pick(['span', text('木头×3', { inline: true, arts: true })], ['row', { words: '木头×3 石头×4', arts: true }], page), 'span');
  assert.equal(pick(['b', text('直接写在外面', { inline: true })]), 'b');
});

test('单独一个箭头选那一行；框里只有这几个字的连框一起', () => {
  assert.equal(pick(['i', text('▶', { width: 10, height: 18 })], ['row', { words: '▶ 第一步', height: 40 }], page), 'row');
  assert.equal(pick(['i', text('▶', { height: 18 })], page), 'i');
  assert.equal(pick(['td', text('0', { height: 18 })], ['tr', { words: '甲 0', height: 20 }], page), 'td');
  assert.equal(pick(['t', text('节点', { height: 14 })], ['node', { box: true, words: '节点', height: 26 }], page), 'node');
  assert.equal(pick(['t', text('节点', { height: 14 })], ['card', { box: true, words: '节点', height: 200 }], page), 't');
  assert.equal(pick(['t', text('节点', { height: 14 })], ['card', { box: true, words: '节点 说明', height: 26 }], page), 't');
});

test('空处：答装着这一点的最里面那个有内容的一层；小色块自己算一样；一层都没有就是整页里的一点', () => {
  assert.equal(pick(['gap', {}], ['row', { words: '甲' }], page), 'row里');
  assert.equal(pick(['row', { words: '甲 乙' }], page), 'row里');
  assert.equal(pick(['swatch', { box: true, width: 20, height: 20 }], ['row', { words: '蓝' }], page), 'swatch');
  assert.equal(pick(['cover', { box: true, piece: false, width: 800, height: 600 }], ['wrap', { words: '甲' }], page), 'cover里');
  assert.deepEqual(choose(() => undefined), { at: -1, empty: true });
  assert.equal(pick(['gap', {}]), '整页里');
});

test('有底色边框的一块：点留白是选它，中间隔着排版的几层也是；铺满一行的那种是空处，也不越过它去选外面那一块', () => {
  const card = ['card', { box: true, words: '甲 乙', width: 200, height: 160 }];
  assert.equal(pick(['gap', {}], ['row', { words: '甲' }], card, page), 'card');
  assert.equal(pick(['gap', {}], ['bar', { box: true, piece: false, words: '甲' }], ['window', { box: true, words: '甲 乙' }], page), 'bar里');
  assert.equal(pick(['line', { box: true, framed: false, words: '只在下面画一条线' }], ['side', { box: true, words: '几行' }], page), 'side');
});

test('一段字：点在字上或紧挨着是它；离得远，独占一行的标题算外面那一块的空处，在卡片里算卡片', () => {
  const far = { near: false };
  assert.equal(pick(['h2', text('报名')], ['section', { words: '报名 名额有限' }], page), 'h2');
  assert.equal(pick(['h2', text('报名', far)], ['section', { words: '报名 名额有限' }], page), 'section里');
  assert.equal(pick(['p', text('说明', far)], ['card', { box: true, words: '标题 说明' }], page), 'card');
  assert.equal(pick(['li', text('一项', { ...far, bare: false })], ['ul', { words: '一项 两项' }], page), 'li里', '带着按钮的一行，它自己就是那一块');
  assert.equal(pick(['tag', text('新', { ...far, box: true })], page), 'tag', '有底色的一小块，留白也是它');
});

test('算不算一块：左右都贴着外面那一层的是铺满；只贴一边、留着一点的不是；占了大半个画面的不是', () => {
  const view = { width: 1000, height: 700 };
  const box = (x, y, width, height) => ({ x, y, width, height });
  const all = box(0, 0, 1000, 700);
  assert.equal(isPiece(box(0, 0, 1000, 60), all, view), false);
  assert.equal(isPiece(box(4, 0, 992, 60), all, view), false);
  assert.equal(isPiece(box(8, 0, 984, 60), all, view), true, '两边各留 8 像素');
  assert.equal(isPiece(box(0, 0, 240, 700), all, view), true, '侧栏只贴一边');
  assert.equal(isPiece(box(100, 100, 400, 40), box(100, 100, 400, 300), view), false, '标题栏铺满的是一个窗口');
  assert.equal(isPiece(box(50, 50, 900, 600), all, view), false);
  assert.equal(isPiece(box(50, 600, 900, 600), all, view), true, '只算看得见的那一片');
});

test('看穿盖层：没有内容的几层叠着也看穿；底下只有装着它自己的那几层时不越过去', () => {
  // 每一层：[名字, 装着它的各层, 样子]
  const under = (layers, covers = () => false) => layers[beneath((i) => layers[i] && { veil: false, sheet: false, ...layers[i][2] }, (a, b) => layers[b][1].includes(layers[a][0]), covers)][0];
  const veil = { veil: true };
  assert.equal(under([['button', ['body']], ['body', []]]), 'button');
  assert.equal(under([['glow', ['body'], veil], ['button', ['main', 'body']], ['main', ['body']], ['body', []]]), 'button');
  assert.equal(under([['glow', ['body'], veil], ['tint', ['body'], veil], ['p', ['body']], ['body', []]]), 'p');
  assert.equal(under([['dim', ['body']], ['button', ['body']], ['body', []]]), 'dim', '分不清、收点按的不看穿');
  assert.equal(under([['blank', ['card', 'body'], veil], ['card', ['body']], ['body', []]]), 'blank', '一块占位图');
  assert.equal(under([['blank', ['card', 'body'], veil], ['card', ['body']], ['body', []]], () => true), 'card', '盖满了装着它的那一层');
  assert.equal(under([['hero', ['body'], { sheet: true }], ['h1', ['hero', 'body']], ['body', []]]), 'h1', '用伪元素盖在自己里面的字上');
  assert.equal(under([['hero', ['body'], { sheet: true }], ['aside', ['body']], ['body', []]]), 'hero', '伪元素只管自己里面的，不看到旁边去');
  assert.equal(under([['glow', [], veil]]), 'glow');
});

test('一圈一圈：框一样大的算一层，没装下里面那一圈的跳过，最外面总是整页；和笨办法比', () => {
  const box = (x, y, width, height) => ({ x, y, width, height });
  const all = box(0, 0, 1000, 700);
  assert.deepEqual(rings([box(10, 10, 50, 20), box(8, 8, 54, 24), box(0, 0, 200, 100), box(1, 0, 199, 100), all]), [0, 2, 4]);
  assert.deepEqual(rings([box(10, 10, 50, 20), box(400, 400, 5, 5), null, box(0, 0, 200, 100), all]), [0, 3, 4], '浮层挂在别处的一个小盒子里');
  assert.deepEqual(rings([box(50, 50, 0, 0), box(40, 40, 100, 100), all]), [0, 1, 2], '空处的一点往外就是装着它的那一块');
  assert.deepEqual(rings([box(10, 10, 50, 20), box(0, 0, 1000, 699), all]), [0, 2], '和整页一样大的不另算');
  assert.deepEqual([rings([all]), rings([box(1, 1, 999, 699), all])], [[0], [0]]);
  const { int, pick: any } = random(7);
  for (let round = 0; round < 3000; round += 1) {
    const list = [box(300 + int(100), 300 + int(50), int(60), int(30))];
    for (let i = int(8); i > 0; i -= 1) {
      const last = list.at(-1) ?? list[0];
      const grow = () => any([0, 0, 1, 3, 5, 40, -9]);
      const [left, top] = [grow(), grow()];
      list.push(int(9) === 0 ? null : box(last.x - left, last.y - top, Math.max(0, last.width + left + grow()), Math.max(0, last.height + top + grow())));
    }
    list.push(all);
    const kept = rings(list);
    assert.deepEqual([kept[0], kept.at(-1)], [0, list.length - 1]);
    const edges = (one) => [-one.x, -one.y, one.x + one.width, one.y + one.height];
    const fits = (a, b) => edges(a).every((edge, i) => edge <= edges(b)[i] + 1) && edges(a).some((edge, i) => edges(b)[i] - edge >= 4);
    let now = 0;
    for (let i = 1; i < list.length - 1; i += 1) { // 每一层：留下的就是装得下前一圈、又大得看得出来的
      const should = list[i] !== null && fits(list[now], list[i]);
      assert.equal(kept.includes(i), should, JSON.stringify([list, kept, i]));
      if (should) now = i;
    }
  }
});

test('框里说的话：缺了东西、不认得的不收', () => {
  const rect = { x: 0, y: 0, width: 1, height: 1 };
  const at = { n: 3, words: '甲', tag: 'p', drawn: true, rect, size: [1, 1], wide: 1200, trail: [['li', 0, 2]], near: [1, '甲 乙'] };
  for (const good of [{ kind: 'ready' }, { kind: 'pointed', at }, { kind: 'pointed', at, add: true, on: ['a', 'b'] }, { kind: 'where', select: null, places: [{ id: 'a', rect }, { id: 'b', rect: null }] }, { kind: 'patched', id: 1, ok: false },
    { kind: 'down' }, { kind: 'swiped' }, { kind: 'pressed', at: [3, 4.5], on: 'empty' }, { kind: 'pressed', on: 'unsure' }, { kind: 'seen', at: [0, 12] }, { kind: 'seen', at: [] }, { kind: 'words', at: null, text: '', before: '', after: '' },
    { kind: 'pointed', at: { ...at, spot: [0.5, 1], empty: true, beside: { tag: 'a', words: '' } } }, { kind: 'ring', at, up: 1, more: true }, { kind: 'ring', at: null, up: 0, more: false }, { kind: 'pressed' },
    { kind: 'tuck' }, { kind: 'escape' }, { kind: 'where', select: null, places: [{ id: 'a', rect: { ...rect, out: 'down' } }] }, { kind: 'where', select: { ...rect, spot: { x: 1, y: 2, taken: false } }, places: [{ id: 'a', rect: { ...rect, spot: null } }] }]) assert.equal(readInside(good), good);
  for (const bad of [null, 'ready', {}, { kind: 'pointed', at, on: 'a' }, { kind: 'pointed', at, on: [3] }, { kind: 'press' }, { kind: 'pointed', at: { ...at, n: '3' } }, { kind: 'pointed', at: { ...at, trail: [['li']] } }, { kind: 'where', select: null, places: [{ id: 'a' }] },
    { kind: 'where', select: null, places: [{ id: 'a', rect: { ...rect, out: '下' } }] }, { kind: 'pressed', on: 'link' }, { kind: 'pressed', at: [1] }, { kind: 'seen' }, { kind: 'seen', at: ['1'] }, { kind: 'seen', at: Array(201).fill(1) }, { kind: 'mark', id: 'a', rect: null },
    { kind: 'pointed', at: { ...at, size: [1] } }, { kind: 'pointed', at: { ...at, wide: undefined } }, { kind: 'pointed', at: { ...at, empty: true } }, { kind: 'pointed', at: { ...at, spot: [0.5] } }, { kind: 'pointed', at: { ...at, beside: 'a' } },
    { kind: 'ring', at, up: 1 }, { kind: 'where', select: { ...rect, spot: { x: 1, y: 2 } }, places: [] }]) assert.equal(readInside(bad), undefined);
});

test('框里说的话：长得离谱、多得离谱的也不收；手说得出来的最长的都收', () => {
  const rect = { x: 0, y: 0, width: 1, height: 1 };
  const at = { n: 3, words: '甲', tag: 'p', drawn: true, rect, size: [1, 1], wide: 1200 };
  const text = (length) => 'x'.repeat(length);
  const places = (length) => Array.from({ length }, (_, i) => ({ id: `批注\n${i}`, rect }));
  const steps = (length) => Array.from({ length }, () => ['div', 0, 1]);
  const by = (more) => ({ in: 'tag', n: 1, prop: 'color', value: 'red', long: ['color', 'red'], ...more });
  const why = (more) => ({ kind: 'why', id: 1, found: [{ prop: 'color', now: 'red', by: by(more), up: 0, vars: [], later: [] }], unread: [] });
  for (const good of [
    { kind: 'words', at, text: text(2000), before: text(40), after: text(40) }, { kind: 'where', select: null, places: places(3000) },
    { kind: 'pointed', at: { ...at, trail: steps(1500), words: text(120) } }, { kind: 'revealed', id: 7, ok: true }, why({ whole: `background:url(data:image/png;base64,${text(500_000)})` }),
  ]) assert.equal(readInside(good), good);
  for (const bad of [
    { kind: 'words', at, text: text(1e6), before: '', after: '' }, { kind: 'where', select: null, places: places(20_000) }, { kind: 'mark', id: text(1e5), rect },
    { kind: 'pointed', at: { ...at, trail: steps(50_000) } }, { kind: 'pointed', at: { ...at, tag: text(1e5) } }, { kind: 'pointed', at: { ...at, near: [1, text(1e5)] } },
    { kind: 'revealed', ok: true }, { kind: 'added', name: text(1e5), ok: true }, why({ whole: text(3e6) }),
  ]) assert.equal(readInside(bad), undefined, JSON.stringify(bad).slice(0, 80));
});

test('在里层的滚动框里滚出去的：往哪边滚就出来', () => {
  const box = (x, y, width, height) => ({ x, y, width, height });
  const hold = (at, { x = false, y = true } = {}) => [at, x, y];
  const view = [box(0, 0, 800, 600), true, true];
  const list = box(100, 100, 300, 200);
  assert.equal(outOf(box(110, 400, 50, 20), [hold(list), view]), 'down', '框还在画面里，也是滚出去了');
  assert.equal(outOf(box(110, 40, 50, 20), [hold(list), view]), 'up');
  assert.equal(outOf(box(500, 120, 50, 20), [hold(list, { x: true, y: false }), view]), 'right');
  assert.equal(outOf(box(20, 120, 50, 20), [hold(list, { x: true }), view]), 'left');
  assert.equal(outOf(box(500, 400, 50, 20), [hold(list, { x: true }), view]), 'down', '两边都要滚，先说上下');
  assert.equal(outOf(box(110, 300, 50, 20), [hold(list), view]), 'down', '正好贴着边，一点没露');
  assert.equal(outOf(box(110, 299, 50, 20), [hold(list), view]), undefined, '露着一点就不是滚出去了');
});

test('滚不过去的不算滚出去：裁掉的、收成零高的、固定在画面外面的', () => {
  const box = (x, y, width, height) => ({ x, y, width, height });
  const view = [box(0, 0, 800, 600), true, true];
  const list = box(100, 100, 300, 200);
  assert.equal(outOf(box(500, 120, 50, 20), [[list, false, true], view]), undefined, '轮播没翻到的一张');
  assert.equal(outOf(box(500, 400, 50, 20), [[list, false, true], view]), undefined, '往下滚得动，横着还是出不来');
  assert.equal(outOf(box(110, 120, 50, 20), [[box(100, 100, 300, 0), true, true], view]), undefined);
  assert.equal(outOf(box(-250, 700, 50, 20), [[box(-300, 0, 300, 600), false, true], [view[0], false, false]]), undefined, '抽屉收在外面');
});

test('套着几层的：说最外面要先滚的那一层', () => {
  const box = (x, y, width, height) => ({ x, y, width, height });
  const view = [box(0, 0, 800, 600), true, true];
  const inner = [box(100, 900, 300, 200), false, true];
  assert.equal(outOf(box(110, 700, 50, 20), [inner, view]), 'down', '在里层是往上，里层自己还在画面下面');
  const shell = [box(0, 60, 800, 480), false, false]; // 外壳不滚，里面那一层滚
  assert.equal(outOf(box(110, 3000, 50, 20), [[box(0, 60, 800, 480), false, true], shell, view]), 'down', '外壳裁掉的不算数：滚出来就在外壳里');
  assert.equal(outOf(box(110, 700, 50, 20), [inner, shell, view]), undefined, '里层整个被外壳裁掉了');
});
