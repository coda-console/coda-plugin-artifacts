// 点着谁（image-editor/src/sight.ts 的 under）：真点到笔画、小图的在前，落在字缝里的随后，照片垫底。
import assert from 'node:assert/strict';
import test from 'node:test';
import * as doc from '../plugin/lib/image/doc.mjs';
import * as frame from '../plugin/lib/image/frame.mjs';
import { editorSource } from './support/editor.mjs';

const { createSight } = await editorSource()('image-editor/src/sight');

/** 一块像素：`rows` 里 `#` 是看得见的，一格 10 点见方；`at` 是它的左上角离这一层的原点多远。 */
function block(rows, at = [0, 0]) {
  const [w, h] = [rows[0].length * 10, rows.length * 10];
  const data = new Uint8Array(w * h * 4);
  let ink = [w, h, 0, 0];
  for (let y = 0; y < h; y += 1) for (let x = 0; x < w; x += 1) {
    if (rows[Math.floor(y / 10)][Math.floor(x / 10)] !== '#') continue;
    data[(y * w + x) * 4 + 3] = 255;
    ink = [Math.min(ink[0], x), Math.min(ink[1], y), Math.max(ink[2], x + 1), Math.max(ink[3], y + 1)];
  }
  return { n: 1, ink, block: { w, h, at, data }, same: true, full: { at, w, h } };
}
const text = (ord, at, more = {}) => ({ kind: 'text', name: '字', by: 'person', place: { in: null, ord }, at, text: { t: '字', size: 40, weight: 400, color: '#000000', align: 'left', line: 1.2 }, ...more });
const pic = (ord, at, size, more = {}) => ({ kind: 'picture', name: '图', by: 'person', place: { in: null, ord }, px: 'x', of: size, at, size, ...more });
const [W, H] = [400, 300];
/** 一张图上这几层，`held` 是手上有像素的那几层。 */
function look(layers, held) {
  const docs = new Map([
    ['canvas', { w: W, h: H, src: 's', space: 'srgb' }],
    ['layers/photo', { kind: 'photo', name: '照片', place: { in: null, ord: '1' }, px: 's' }],
    ...Object.entries(layers).map(([id, layer]) => [`layers/${id}`, layer]),
  ]);
  const sight = createSight({ doc, frame }, { held: ({ id }) => held[id] ?? null });
  return { docs, sight, at: (x, y, slack = 2) => sight.under(docs, [x, y], slack) };
}

// 两个字隔着一条缝；第二行只有半行。
const WORDS = ['##..##', '......', '##....'];

test('字缝里、两行中间、短行右边的空处都算这段字；真出了框才是照片', () => {
  const { at, sight, docs } = look({ words: text('5', [100, 100]) }, { words: block(WORDS) });
  assert.deepEqual(sight.box(docs, 'words'), [100, 100, 160, 130]);
  assert.deepEqual(at(105, 105), ['words', 'photo'], '笔画上');
  assert.deepEqual(at(130, 105), ['words', 'photo'], '两个字的缝里');
  assert.deepEqual(at(110, 115), ['words', 'photo'], '两行中间');
  assert.deepEqual(at(145, 125), ['words', 'photo'], '短行右边');
  assert.deepEqual(at(95, 115), ['photo'], '框外不另加容差');
  assert.deepEqual(at(145, 131), ['photo']);
  assert.deepEqual(at(161, 105), ['words', 'photo'], '挨着笔画的容差照旧');
});

test('字的框照看得见的那一块算：四周的空、描边留的边都不算', () => {
  const { at } = look({ words: text('5', [100, 100]) }, { words: block(['......', '.#..#.', '......'], [-30, -10]) });
  assert.deepEqual(at(100, 105), ['words', 'photo'], '缝里');
  assert.deepEqual(at(100, 95), ['photo']);
  assert.deepEqual(at(72, 105, 0), ['photo']);
});

test('真点到的排在前面：字的框里压着的、垫着的小图，点到小图还是小图，下面有那段字', () => {
  const held = { words: block(WORDS), pic: block(['#']), under: block(['######', '######', '######']) };
  const over = look({ words: text('5', [100, 100]), pic: pic('6', [125, 100], [10, 10]) }, held);
  assert.deepEqual(over.at(130, 105), ['pic', 'words', 'photo']);
  const below = look({ words: text('5', [100, 100]), under: pic('4', [100, 100], [60, 30]) }, held);
  assert.deepEqual(below.at(130, 105), ['under', 'words', 'photo'], '缝里露着的是垫着的那张');
  assert.deepEqual(below.at(105, 105), ['words', 'under', 'photo'], '笔画上先后不变');
});

test('两段字的框叠着：都没点到笔画，上面那段在前', () => {
  const { at } = look({ low: text('5', [100, 100]), high: text('6', [110, 100]) }, { low: block(WORDS), high: block(['##..##', '......', '##..##']) });
  assert.deepEqual(at(135, 115), ['high', 'low', 'photo']);
});

test('藏起来的、透明的、像素还没到的字，缝里不算；照片藏了也还选得到字', () => {
  const held = { words: block(WORDS) };
  assert.deepEqual(look({ words: text('5', [100, 100], { hidden: true }) }, held).at(130, 105), ['photo']);
  assert.deepEqual(look({ words: text('5', [100, 100], { opacity: 0 }) }, held).at(130, 105), ['photo']);
  assert.deepEqual(look({ words: text('5', [100, 100]) }, {}).at(130, 105), ['photo']);
  const { docs, at } = look({ words: text('5', [100, 100]) }, held);
  docs.set('layers/photo', { ...docs.get('layers/photo'), hidden: true });
  assert.deepEqual(at(130, 105), ['words']);
});

test('字伸到画外的那一截照旧点不中', () => {
  const { at } = look({ words: text('5', [-30, 100]) }, { words: block(WORDS) });
  assert.deepEqual(at(5, 115), ['words', 'photo']);
  assert.deepEqual(at(-5, 105), []);
});
