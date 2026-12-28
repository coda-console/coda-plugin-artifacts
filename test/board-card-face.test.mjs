// 白板卡里画的那块板：模块给什么（formats/board-face.mjs）、画法（export/paint.ts，在没有页面的 Node 里接着假画布跑）、
// 换行、像素账。页面上那一层在测试台。随机的按种子重放：CARD_SEEDS=起-止。
import assert from 'node:assert/strict';
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';
import { createBuffer } from '../plugin/lib/buffer.mjs';
import { createComments } from '../plugin/lib/comments.mjs';
import { createFaces } from '../plugin/lib/faces.mjs';
import { FACE_BYTES, boardFace } from '../plugin/lib/formats/board-face.mjs';
import { filesHandler } from '../plugin/lib/service.mjs';
import { editorSource } from './support/editor.mjs';
import { request, setup } from './support/mock-coda.mjs';
import { random } from './support/random.mjs';

const load = editorSource();
const { paintBoard } = await load('whiteboard-editor/src/export/paint');
const { wrapRichText } = await load('whiteboard-editor/src/export/text-layout');
const { ALL_PIXELS, CARD_PIXELS, pixelBudget } = await load('whiteboard-editor/src/export/pixel-budget');
const [from, to] = (process.env.CARD_SEEDS ?? '1-40').split('-').map(Number);

const file = (items) => JSON.stringify({ format: 'open-artifacts-whiteboard', version: 1, title: '板', items });
const note = (id, text, more = {}) => ({ type: 'note', id, x: 0, y: 0, w: 200, h: 120, color: 'yellow', tilt: 0, text, ...more });
const image = (id, bytes, more = {}) => ({ type: 'image', id, x: 0, y: 0, w: 160, h: 100, src: `data:image/png;base64,${'A'.repeat(bytes)}`, ...more });
const sizeOf = (value) => Buffer.byteLength(JSON.stringify(value));

/** 每种元素各一个。 */
const ALL = [
  { type: 'text', id: 't1', x: 0, y: -90, text: '大标题在这里', size: 'title', color: 'ink' },
  { type: 'container', id: 's1', x: 0, y: 0, w: 640, h: 420, color: 'blue', text: '分区的名字' },
  note('n1', '便签上的字', { x: 24, y: 40, author: '某人' }),
  { type: 'shape', id: 'p1', x: 24, y: 250, w: 180, h: 110, kind: 'rounded', color: 'green', text: '形状里的字' },
  { type: 'table', id: 'tb', x: 720, y: 40, head: true, color: 'blue', cols: { a: { at: 1, w: 120 } }, rows: { r1: { at: 1, a: '表头' }, r2: { at: 2, a: '格子' } } },
  image('i1', 40, { x: 720, y: 230 }),
  { type: 'sticker', id: 'k1', x: 1120, y: 230, w: 64, h: 64, glyph: '🎉' },
  { type: 'sticker', id: 'k2', x: 1190, y: 240, w: 60, h: 60, glyph: '👍', art: 'icon-thumbs-up' },
  { type: 'stroke', id: 'st', x: 900, y: 320, points: [0, 0, 10, -14, 22, 6], color: 'ink', width: 4 },
  { type: 'arrow', id: 'a1', from: 'n1', to: 'p1', head: 'end', dash: false, color: 'ink', label: '连线标签' },
  { type: 'html', id: 'h1', x: 580, y: 450, w: 240, h: 130, html: '<!doctype html><title>网页的名字</title><p>网页正文不该出现</p><script>parent.boom()</script>' },
  { type: 'link', id: 'l1', x: 850, y: 450, href: 'https://example.com/page', title: '外链标题' },
  { type: 'link', id: 'l2', x: 850, y: 540, w: 480, h: 360, href: '里面的另一块.board.json' },
  { type: 'timer', id: 'tm', x: 0, y: 560, durationMs: 300000 },
];

/** 只记调用的画布：一个字宽算字号的六成，够看换行和画了什么。 */
function canvas() {
  const said = [];
  const did = [];
  /** 每段字画出来时，一个单位是几个像素（跟着 save、restore、scale 走）。 */
  const sizes = new Map();
  const scales = [1];
  const follow = { save: () => scales.push(scales.at(-1)), restore: () => scales.pop(), scale: (x) => (scales[scales.length - 1] *= x), setTransform: (a) => (scales[scales.length - 1] = a) };
  const state = { font: '10px x' };
  const ctx = new Proxy(state, {
    get(target, key) {
      if (key in target) return target[key];
      if (key === 'measureText') return (text) => ({ width: [...text].length * Number(/([\d.]+)px/.exec(target.font)[1]) * 0.6 });
      return (...args) => {
        did.push(key);
        follow[key]?.(...args);
        if (key === 'fillText') said.push(args[0]);
        if (key === 'fillText') sizes.set(args[0], scales.at(-1));
      };
    },
  });
  return { ctx, said, did, sizes };
}
const paint = (elements, more = {}) => {
  const board = canvas();
  const scale = paintBoard(board.ctx, { elements, scheme: 'light', width: 960, height: 640, ratio: 2, path: () => ({}), ...more });
  return { ...board, scale, words: board.said.join('') };
};

test('模块给的是规整过的元素：网页卡只留名字，空白板照旧，读不成说读不成', () => {
  const { data, cut } = boardFace(file(ALL));
  assert.equal(cut, false);
  assert.deepEqual(data.elements.map((element) => element.id), ALL.map((item) => item.id));
  assert.equal(data.elements.find((element) => element.id === 'h1').html, '<title>网页的名字</title>');
  assert.doesNotMatch(JSON.stringify(data), /网页正文|script/);
  assert.deepEqual(boardFace(file([])), { data: { blank: true }, cut: false });
  for (const bad of ['{', '[]', file([{ type: '不认得', id: 'x' }])]) assert.throws(() => boardFace(bad), { code: 'bad_file' });
});

test('超过上限从最大的图片丢起，丢完换成灰底框，别的不动', () => {
  const items = [note('n1', '留着'), image('small', 1000), image('big', 250_000), image('mid', 200_000), image('less', 150_000), { type: 'arrow', id: 'a1', from: 'big', to: 'n1', head: 'end', dash: false, color: 'ink' }];
  const { data, cut } = boardFace(file(items));
  assert.equal(cut, true);
  assert.ok(sizeOf(data) <= FACE_BYTES);
  const by = new Map(data.elements.map((element) => [element.id, element]));
  assert.deepEqual(['small', 'big', 'mid', 'less'].map((id) => by.get(id).src === ''), [false, true, false, false]);
  assert.deepEqual([by.get('big').w, by.get('big').h], [160, 100]);
  assert.equal(by.get('a1').from, 'big');
});

test('图片换完还超就接着换别的大东西；东西实在太多就只要前面的', () => {
  const wordy = [...Array.from({ length: 60 }, (_, n) => note(`n${n}`, '很长的一段字'.repeat(1000))), note('short', '短的')];
  const one = boardFace(file(wordy));
  assert.ok(one.cut && sizeOf(one.data) <= FACE_BYTES);
  assert.equal(one.data.elements.length, 61);
  assert.equal(one.data.elements.find((element) => element.id === 'short').text, '短的');
  assert.ok(one.data.elements.some((element) => element.type === 'image' && element.src === ''));
  // 分区和连线换不出灰底框：靠它们超了的，只要排在前面的。
  const titled = boardFace(file(Array.from({ length: 800 }, (_, n) => ({ type: 'container', id: `s${n}`, x: 0, y: 0, w: 200, h: 120, color: 'blue', text: '长标题'.repeat(100) }))));
  assert.ok(titled.cut && sizeOf(titled.data) <= FACE_BYTES);
  assert.ok(titled.data.elements.length > 0 && titled.data.elements.length < 800);
  assert.deepEqual(titled.data.elements.slice(0, 3).map((element) => element.id), ['s0', 's1', 's2']);
});

test(`随机的板：给出去的不超过上限，顺序不变，每个元素要么原样要么换成灰底框（种子 ${from}–${to}）`, () => {
  for (let seed = from; seed <= to; seed += 1) {
    const { int, pick, next } = random(seed);
    const items = Array.from({ length: 1 + int(30) }, (_, n) => {
      const kind = pick(['note', 'image', 'html', 'stroke']);
      const size = Math.floor(next() ** 3 * 200_000);
      if (kind === 'note') return note(`e${n}`, '字'.repeat(1 + (size >> 8)));
      if (kind === 'image') return image(`e${n}`, 4 + size);
      if (kind === 'html') return { type: 'html', id: `e${n}`, x: 0, y: 0, w: 100, h: 100, html: `<title>页${n}</title>${'x'.repeat(size)}` };
      return { type: 'stroke', id: `e${n}`, x: 5, y: 5, points: Array.from({ length: 2 * (2 + (size >> 6)) }, () => int(400)), color: 'ink', width: 4 };
    });
    const { data, cut } = boardFace(file(items));
    const say = `种子 ${seed}`;
    assert.ok(sizeOf(data) <= FACE_BYTES, say);
    assert.deepEqual(data.elements.map((element) => element.id), items.slice(0, data.elements.length).map((item) => item.id), say);
    assert.equal(data.elements.length === items.length || cut, true, say);
    if (!cut) assert.equal(data.elements.filter((element) => element.type === 'image' && element.src === '').length, 0, say);
  }
});

test('改了那块板，卡片要到的跟着换；没改只说没变', async (t) => {
  const { workspace, state, mock: { host } } = await setup();
  const buffer = createBuffer({ host, state, writeDelayMs: 60_000 });
  t.after(() => buffer.close());
  const { id } = await buffer.open({ session: 's1', path: 'board.board.json' });
  const faces = createFaces({ host, state, buffer });
  t.after(() => faces.close());
  const handler = filesHandler(buffer, createComments({ host, state, buffer }), state, { faces });
  const ask = async (more) => (await request(handler, 'POST', `/files/${id}/face`, { session: 's1', view: 'v1', width: 512, height: 384, dark: false, path: 'inner.board.json', ...more })).json();
  await writeFile(join(workspace, 'inner.board.json'), file([note('n1', '原来的字')]));
  const first = await ask();
  assert.deepEqual([first.kind, first.format, first.data.elements[0].text], ['drawn', 'board', '原来的字']);
  assert.equal((await ask({ have: first.rev })).kind, 'same');
  await writeFile(join(workspace, 'inner.board.json'), file([note('n1', '改过的字')]));
  const second = await ask({ have: first.rev });
  assert.deepEqual([second.kind, second.data.elements[0].text, second.rev === first.rev], ['drawn', '改过的字', false]);
});

test('画法不要页面：每种元素都画得出来，字一个不少', () => {
  assert.equal(typeof globalThis.document, 'undefined');
  const { words, scale } = paint(boardFace(file(ALL)).data.elements);
  assert.ok(scale > 0 && scale <= 2);
  for (const text of ['大标题在这里', '分区的名字', '便签上的字', '某人', '形状里的字', '表头', '格子', '🎉', '连线标签', '网页的名字', '外链标题', '里面的另一块.board.json', '05:00']) {
    assert.ok(words.includes(text), `没画出「${text}」`);
  }
});

test('板里还有卡：文件大卡只写文件名，网页卡只写名字，里面的东西不画、不载入', () => {
  const elements = boardFace(file([ALL.find((item) => item.id === 'l2'), ALL.find((item) => item.id === 'h1')])).data.elements;
  const { said, did } = paint(elements);
  assert.deepEqual(said, ['里面的另一块.board.json', '网页的名字']);
  assert.ok(!did.includes('drawImage'));
});

test('分区标题跟着内容缩：缩得再小，和便签字的比例都和 1:1 时一样，也不因此把整块板挤小', () => {
  const at = (title, far) => paint(boardFace(file([
    { type: 'container', id: 's1', x: 0, y: 0, w: 320, h: 240, color: 'blue', text: title },
    note('n1', '便签上的字', { x: 40, y: 40 }),
    ...(far ? [note('n2', '远处', { x: 3800, y: 2400 })] : []),
  ])).data.elements);
  const share = ({ sizes }) => sizes.get('分区的名字') / sizes.get('便签上的字');
  const [near, small] = [at('分区的名字', false), at('分区的名字', true)];
  assert.equal(near.scale, 2, '近处这块是 1:1（ratio 2）');
  assert.ok(small.scale < 0.3, `这块板要缩得很小：${small.scale}`);
  assert.ok(Math.abs(share(small) - share(near)) < 1e-9, `${share(small)} 对 ${share(near)}`);
  // 标题只在分区上面占一行字高，不按屏幕上的大小占地方。
  assert.ok(small.scale > at('', true).scale * 0.98);
});

test('小板不放大过头：一个单位最多画成给定的那么多像素', () => {
  const elements = boardFace(file([note('n1', '小')])).data.elements;
  assert.equal(paint(elements).scale, 2);
  assert.equal(paint(elements, { most: 3 }).scale, 3);
  assert.equal(paintBoard(canvas().ctx, { elements: [], scheme: 'dark', width: 100, height: 100, ratio: 1 }), 0);
});

test('换行照浏览器：标点不起行，长网址在斜杠后断，断不开的才按字拆', () => {
  const lines = (text, width) => wrapRichText([[{ kind: 'text', text }]], width, (run) => [...run].length).map((line) => line.pieces.map((piece) => piece.text).join(''));
  assert.deepEqual(lines('一二三四五，六七。', 5), ['一二三四', '五，六七。']);
  assert.deepEqual(lines('说（括号里）完', 3), ['说（括', '号里）', '完']);
  assert.deepEqual(lines('见 https://example.com/a/very/long', 20), ['见 https://', 'example.com/a/very/', 'long']);
  assert.deepEqual(lines('12/28 或者 a/b', 4), ['12/2', '8 或者', 'a/b']);
  assert.deepEqual(lines('abcdefgh', 3), ['abc', 'def', 'gh']);
});

test('像素账：一张卡不超过上限，合起来超了大家按同一个比例降', () => {
  assert.deepEqual(pixelBudget([{ width: 800, height: 600 }]), [{ width: 800, height: 600 }]);
  const [huge] = pixelBudget([{ width: 4000, height: 3000 }]);
  assert.ok(huge.width * huge.height <= CARD_PIXELS && huge.width * huge.height > CARD_PIXELS * 0.99);
  const many = pixelBudget(Array.from({ length: 12 }, () => ({ width: 2000, height: 1500 })));
  assert.ok(many.reduce((sum, one) => sum + one.width * one.height, 0) <= ALL_PIXELS);
  assert.equal(new Set(many.map((one) => `${one.width}x${one.height}`)).size, 1);
  assert.ok(Math.abs(many[0].width / many[0].height - 4 / 3) < 0.01);
});
