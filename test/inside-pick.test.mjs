// 点在一个地方选哪一样（frame/inside-pick.ts），和两边说的话怎么认（frame/inside-talk.ts）。真的浏览器里的检查见 scripts/harness-inside.mjs。
import assert from 'node:assert/strict';
import test from 'node:test';
import { choose } from '../vendor/open-artifacts/packages/editor-kit/src/frame/inside-pick.ts';
import { readInside } from '../vendor/open-artifacts/packages/editor-kit/src/frame/inside-talk.ts';

const thing = (own) => ({ control: false, art: false, inline: false, box: false, arts: false, words: '', full: (own.words ?? '') !== '' || own.arts === true || own.art === true, width: 300, height: 24, ...own });
/** 从最里层往外写；回答选中的那一层的名字。 */
const pick = (...chain) => {
  const things = chain.map(([, own]) => thing(own));
  return chain[choose((i) => things[i])]?.[0] ?? null;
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
  assert.equal(pick(['b', { inline: true, words: '重' }], ['i', { inline: true, words: '很重' }], ['p', { words: '这件事很重要' }], page), 'p');
  assert.equal(pick(['code', { inline: true, box: true, words: 'x' }], ['p', { words: '变量 x' }], page), 'code');
  assert.equal(pick(['span', { inline: true, arts: true, words: '木头×3' }], ['row', { words: '木头×3 石头×4', arts: true }], page), 'span');
  assert.equal(pick(['b', { inline: true, words: '直接写在外面' }]), 'b');
});

test('单独一个箭头选那一行；框里只有这几个字的连框一起', () => {
  assert.equal(pick(['i', { words: '▶', width: 10, height: 18 }], ['row', { words: '▶ 第一步', height: 40 }], page), 'row');
  assert.equal(pick(['i', { words: '▶', height: 18 }], page), 'i');
  assert.equal(pick(['td', { words: '0', height: 18 }], ['tr', { words: '甲 0', height: 20 }], page), 'td');
  assert.equal(pick(['t', { words: '节点', height: 14 }], ['node', { box: true, words: '节点', height: 26 }], page), 'node');
  assert.equal(pick(['t', { words: '节点', height: 14 }], ['card', { box: true, words: '节点', height: 200 }], page), 't');
  assert.equal(pick(['t', { words: '节点', height: 14 }], ['card', { box: true, words: '节点 说明', height: 26 }], page), 't');
});

test('空白处选最近的有东西的一层；小色块自己算一样；什么都没有是没选中', () => {
  assert.equal(pick(['gap', {}], ['row', { words: '甲' }], page), 'row');
  assert.equal(pick(['row', { words: '甲 乙' }], page), 'row');
  assert.equal(pick(['swatch', { box: true, width: 20, height: 20 }], ['row', { words: '蓝' }], page), 'swatch');
  assert.equal(pick(['cover', { box: true, width: 800, height: 600 }], ['wrap', { words: '甲' }], page), 'wrap');
  assert.equal(choose(() => undefined), -1);
  assert.equal(pick(['gap', {}]), null);
});

test('框里说的话：缺了东西、不认得的不收', () => {
  const rect = { x: 0, y: 0, width: 1, height: 1 };
  const at = { n: 3, words: '甲', tag: 'p', drawn: true, rect, trail: [['li', 0, 2]], near: [1, '甲 乙'] };
  for (const good of [{ kind: 'ready' }, { kind: 'pointed', at }, { kind: 'where', select: null, places: [{ id: 'a', rect }, { id: 'b', rect: null }] }, { kind: 'patched', id: 1, ok: false },
    { kind: 'scrolled', x: 0, y: 1, maxX: 0, maxY: 9, by: 'person' }, { kind: 'words', at: null, text: '', before: '', after: '' }]) assert.equal(readInside(good), good);
  for (const bad of [null, 'ready', {}, { kind: 'press' }, { kind: 'pointed', at: { ...at, n: '3' } }, { kind: 'pointed', at: { ...at, trail: [['li']] } }, { kind: 'where', select: null, places: [{ id: 'a' }] },
    { kind: 'scrolled', x: NaN, y: 1, maxX: 0, maxY: 9, by: 'person' }, { kind: 'mark', id: 'a', rect: null }]) assert.equal(readInside(bad), undefined);
});
