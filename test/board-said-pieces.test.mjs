// 白板上给几个字上底色时，一个记号怎么切（elements/said-pieces.ts），和卡片上那一行（editor-kit 的 said-note.ts）。
import assert from 'node:assert/strict';
import test from 'node:test';
import { editorSource } from './support/editor.mjs';
import { random } from './support/random.mjs';
import { textTools } from '../plugin/view/host/capabilities/text-comments.mjs';

const load = editorSource({});
const { rawOffset, saidPieces, wholeGraphemes } = await load('whiteboard-editor/src/elements/said-pieces');
const { saidNote } = await load('editor-kit/src/collab/said-note');
const { dropArrowJoiners } = await load('whiteboard-core/src/text/text-arrows');

const tinted = (pieces) => pieces.filter((one) => one.kinds).map((one) => `${one.kinds}:${one.text}`);

test('只切碰到的记号；重叠的地方两样都记着', () => {
  assert.equal(saidPieces('下周三发版', '下周三发版', 0, [{ from: 5, to: 9, kind: 'said' }]), null);
  const pieces = saidPieces('下周三发版', '下周三发版', 2, [{ from: 2, to: 5, kind: 'said' }, { from: 4, to: 99, kind: 'found' }]);
  assert.deepEqual(pieces, [{ text: '下周', kinds: 'said' }, { text: '三', kinds: 'found said' }, { text: '发版', kinds: 'found' }]);
});

test('画出来的占位字符不算数，切口照样对', () => {
  // `-‌>` 中间的 U+200C 画在页面上，数字数时不算。
  const raw = 'a-\u200c>b';
  const words = dropArrowJoiners(raw);
  assert.equal(words, 'a->b');
  assert.equal(rawOffset(raw, words, 2), 2);
  assert.deepEqual(tinted(saidPieces(raw, words, 0, [{ from: 2, to: 3, kind: 'said' }])), ['said:\u200c>']);
});

test('随机：切出来的接回去是原样，上了底色的字正好是指着的那几个', () => {
  const rng = random(7);
  for (let round = 0; round < 3000; round += 1) {
    const raw = Array.from({ length: 1 + rng.int(12) }, () => rng.pick(['甲', '乙', 'x', '-', '>', '\u200c', ' '])).join('');
    const words = dropArrowJoiners(raw);
    const at = rng.int(5);
    const ranges = Array.from({ length: 1 + rng.int(3) }, () => {
      const from = rng.int(14);
      return { from, to: from + rng.int(6), kind: rng.pick(['said', 'open', 'found']) };
    });
    const pieces = saidPieces(raw, words, at, ranges);
    const covered = [...words].map((_, i) => ranges.some((one) => one.from <= at + i && at + i < one.to));
    if (!pieces) {
      assert.ok(!covered.includes(true), JSON.stringify({ raw, at, ranges }));
      continue;
    }
    assert.equal(pieces.map((one) => one.text).join(''), raw);
    // 笨办法：逐字对着数出来的字走一遍（占位字符跳过）。
    let seen = 0;
    for (const piece of pieces) {
      for (const char of piece.text) {
        if (char !== words[seen]) continue;
        assert.equal(piece.kinds !== '', covered[seen], JSON.stringify({ raw, at, ranges, pieces }));
        seen += 1;
      }
    }
    assert.equal(seen, words.length);
  }
});

test('不从表情中间切开', () => {
  const text = '甲👨‍👩‍👧乙';
  assert.deepEqual(wholeGraphemes(text, 3, 4), { from: 1, to: text.length - 1 });
  assert.deepEqual(wholeGraphemes(text, 0, 1), { from: 0, to: 1 });
});

test('卡片上那一行：改过了写原话，没了另说一句；没记原话的引文就是原话，改过、没了都一样写', () => {
  const anchor = textTools.anchor('我们下周三发版', { from: 2, to: 5 });
  assert.equal(saidNote(textTools, anchor, '下周三'), null);
  assert.deepEqual(saidNote(textTools, anchor, '尽快'), { before: '原来说的是「', said: '下周三', after: '」' });
  assert.deepEqual(saidNote(textTools, anchor, null), { before: '原来说的是「', said: '下周三', after: '」，这几个字已经改掉了' });
  const old = JSON.stringify({ quote: '下周三', prefix: '', suffix: '', start: 0 });
  assert.equal(saidNote(textTools, old, '下周三'), null);
  assert.deepEqual(saidNote(textTools, old, '尽快'), { before: '原来说的是「', said: '下周三', after: '」' });
  assert.deepEqual(saidNote(textTools, old, null), { before: '原来说的是「', said: '下周三', after: '」，这几个字已经改掉了' });
});
