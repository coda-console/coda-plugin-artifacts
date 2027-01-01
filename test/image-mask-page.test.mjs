// 按像素存的圈在页面这一头：灰度 PNG 编得出、模块收得下、解回来一格不差（area-png.ts、png.ts）；舞台、小图照它画（masks.ts、stage.ts、thumbs.ts）。
import assert from 'node:assert/strict';
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';
import { pathToFileURL } from 'node:url';
import { ringOf } from '../plugin/lib/image/doc.mjs';
import { followed, planeOf } from '../plugin/lib/image/frame.mjs';
import { maskOf } from '../plugin/lib/image/mask.mjs';
import { greyOf } from '../plugin/lib/image/png.mjs';
import { greyPng } from '../vendor/open-artifacts/packages/image-editor/src/area-png.ts';
import { createMasks } from '../vendor/open-artifacts/packages/image-editor/src/masks.ts';
import { decodeGrey } from '../vendor/open-artifacts/packages/image-editor/src/png.ts';
import { createThumbs } from '../vendor/open-artifacts/packages/image-editor/src/thumbs.ts';
import { randomMask } from './support/image-cells.mjs';
import { frame, imageWorld, openPage, rounds, until } from './support/image-desk.mjs';
import { picture } from './support/image-fake.mjs';
import { tempDir } from './support/mock-coda.mjs';
import { random } from './support/random.mjs';
import { spoilt } from './support/spoilt.mjs';

const SEEDS = Number(process.env.IMAGE_SEEDS ?? 3), FROM = Number(process.env.IMAGE_FROM ?? 1070001);

/** 没有压缩的浏览器里跑一趟。 */
async function plainly(run) {
  const had = globalThis.CompressionStream;
  delete globalThis.CompressionStream;
  try {
    return await run();
  } finally {
    globalThis.CompressionStream = had;
  }
}
/** 模块真收蒙版的那一段核过、模块和页面各解一遍，都等于照框抄出来的。 */
async function good(mask, box, encode = greyPng) {
  const bytes = await encode(mask, box), [w, h] = [box[2] - box[0], box[3] - box[1]], path = join(await tempDir(), 'mask.png');
  await writeFile(path, bytes);
  assert.deepEqual(await maskOf(path), { of: [w, h] });
  const wanted = new Uint8Array(w * h);
  for (let y = 0; y < mask.h; y += 1) for (let x = 0; x < mask.w; x += 1) {
    const [u, v] = [x + mask.at[0] - box[0], y + mask.at[1] - box[1]];
    if (u >= 0 && v >= 0 && u < w && v < h) wanted[v * w + u] = mask.data[y * mask.w + x];
  }
  for (const [who, made] of [['模块', greyOf(Buffer.from(bytes))], ['页面', await decodeGrey(bytes)]]) {
    assert.deepEqual([made.w, made.h], [w, h], who);
    assert.ok(Buffer.from(made.data).equals(wanted), `${who}解出来的不一样`);
  }
  return bytes.length;
}

test('编成的灰度 PNG：模块核得过，模块、页面解回来都一格不差；浏览器不会压的也存得下', async (t) => {
  for (let seed = FROM; seed < FROM + 30; seed += 1) {
    const r = random(seed), [w, h] = [1 + r.int(400), 1 + r.int(400)], at = [r.int(60) - 30, r.int(60) - 30], mask = { at, ...randomMask(r, w, h) };
    const box = [at[0] - r.int(4), at[1] - r.int(4), at[0] + w + r.int(4), at[1] + h + r.int(4)];
    if (r.int(4) === 0) [box[0], box[3]] = [Math.min(box[2] - 1, at[0] + r.int(w)), Math.max(box[1] + 1, at[1] + r.int(h))]; // 比蒙版小的框
    const small = await good(mask, box);
    const large = await plainly(() => good(mask, box));
    assert.ok(w * h < 4000 || large > small, '不压的和压过的一样大：不是两种写法');
  }
  // 一段最多装 65535 字节、一边最多 4896 格：正好在上面、贴着上面的。
  for (const [w, h] of [[4896, 40], [64_999 % 4896, 30], [1, 4896], [4896, 1], [999, 65]]) {
    const r = random(w), mask = { at: [0, 0], w, h, data: Uint8Array.from({ length: w * h }, () => r.int(256)) };
    await good(mask, [0, 0, w, h]);
    t.diagnostic(`${w}×${h} 全噪点不压 ${await plainly(() => good(mask, [0, 0, w, h]))} 字节`);
  }
});

test('核得出坏的：校验数错了、少一行、行头漏了，都过不了', async () => {
  const at = new URL('../vendor/open-artifacts/packages/image-editor/src/area-png.ts', import.meta.url), code = await readFile(at, 'utf8');
  for (const [name, from, to] of [['校验数', 'a = (a + v) % 65521;', 'a = (a + v + 1) % 65521;'], ['少一行', 'for (let y = top; y < bottom; y += many)', 'for (let y = top + 1; y < bottom; y += many)'], ['行头', 'j * line + 1 + from - left', 'j * line + from - left'], ['长短', '~some.length & 255', 'some.length & 255']]) {
    assert.equal(code.split(from).length, 2, name);
    const path = join(await tempDir(), 'area-png.ts');
    await writeFile(path, code.replace(from, () => to));
    const { greyPng: bad } = await import(pathToFileURL(path).href);
    const mask = { at: [0, 0], ...randomMask(random(9), 300, 300) };
    mask.data.fill(200, 0, 900);
    await assert.rejects(plainly(() => good(mask, [0, 0, 300, 300], bad)), name);
  }
});

for (const [title, how] of [['只有人', {}], ['裁剪也混着改', { crop: true }], ['助手也来改', { agent: 'any', toned: true }]]) {
  test(`随机：像素圈、反过来、抠过的照片混着做，补出来的等于整张重算（${title}）`, async (t) => {
    const hits = {};
    for (let seed = FROM; seed < FROM + SEEDS; seed += 1) for (const [name, n] of Object.entries((await rounds(t, { seed, masked: true, ...how })).hits)) hits[name] = (hits[name] ?? 0) + n;
    t.diagnostic(JSON.stringify(hits));
    if (SEEDS >= 3) for (const name of ['抠过', '像素圈', '反过来']) assert.ok(hits[name] > 0, `「${name}」一次也没碰到`);
  });
}

const BROKEN = {
  '抠了照片当没变': ['layer.blend, layer.mask?.px]);', 'layer.blend]);'],
  '底图不认蒙版': ['pieceOf: pieces.low, maskOf: masks.of, was: bases });\n    else', 'pieceOf: pieces.low, maskOf: () => null, was: bases });\n    else'],
};
for (const [name, swap] of Object.entries(BROKEN)) {
  test(`写坏的一份会红：${name}`, async (t) => {
    const made = { stage: await spoilt('stage.ts', 'createStage', swap) };
    for (let seed = FROM; seed < FROM + 12; seed += 1) {
      const error = await rounds(t, { seed, steps: 14, toned: true, masked: true, made }).then(() => null, (one) => one);
      if (!error) continue;
      assert.match(error.message, /补出来的和整张算的|撤到头|放下再画的|一直没画完/, error.stack);
      return t.diagnostic(`第 ${seed - FROM + 1} 颗：${error.message.slice(0, 90)}`);
    }
    assert.fail('十二颗种子都没红');
  });
}

async function late(t, made) {
  const it = await imageWorld(t, { 'a.png': picture(500, 300, { seed: 2 }) });
  const { layers, matter } = await it.open('a.png');
  let open, held = null;
  const page = openPage({ ...layers, async bytes(key, more) {
    if (held) await held;
    return layers.bytes(key, more);
  } }, { made });
  t.after(page.stop);
  await page.settled();
  const { of } = createThumbs(layers.code, page.pieces, page.masks);
  const thumb = () => of(page.desk.docs(), page.desk.layer('photo'));
  const [plain, first] = [page.pixels(), thumb()];
  assert.ok(first);
  const cut = async (seed) => {
    const { key } = await layers.upload(new Blob([await greyPng({ at: [0, 0], ...randomMask(random(seed), 250, 150) }, [0, 0, 250, 150])]), { as: 'mask' });
    return { type: 'pixels', px: key, of: [250, 150], box: [0, 0, 500, 300], feather: 1 };
  };
  held = new Promise((done) => { open = done; });
  await page.desk.act({ do: 'set', layer: 'photo', set: { area: await cut(1) } });
  for (let i = 0; i < 40; i += 1) await frame();
  assert.ok(page.pixels().equals(plain), '蒙版没到就动了画面');
  assert.deepEqual([page.stage.settled(), page.stage.small(50), thumb()], [false, null, null]);
  open();
  held = null;
  await page.settled();
  const one = page.pixels(), flat = async () => Buffer.from((await it.fake.flat(layers.docs(), matter)).data);
  assert.ok(!one.equals(plain));
  assert.ok(one.equals(await flat()));
  const second = thumb();
  assert.ok(second && second !== first);
  await page.desk.act({ do: 'set', layer: 'photo', set: { area: await cut(2) } });
  await page.settled();
  assert.ok(!page.pixels().equals(one) && page.pixels().equals(await flat()));
  await until(() => thumb() !== null, '小图没换上');
  assert.notEqual(thumb(), second);
  assert.equal(thumb(), thumb(), '没变的给同一张');
}
test('蒙版还在路上：眼前的照原样留着，不闪一下没圈着的；到了才换。小图也等它，换了蒙版就换一张', (t) => late(t));
test('写坏的一份会红：蒙版没到就画', async (t) => {
  const stage = await spoilt('stage.ts', 'createStage', ['masks.coming(docs!) || ', '']);
  await assert.rejects(late(t, { stage }), /蒙版没到就动了画面/);
});

async function gone(t, made) {
  const it = await imageWorld(t, { 'a.png': picture(500, 300, { seed: 2 }) });
  const { layers } = await it.open('a.png');
  let lost = null;
  const page = openPage({ ...layers, async bytes(key, more) {
    if (key === lost) throw Object.assign(new Error('那张蒙版不见了'), { code: 'not_found' });
    return layers.bytes(key, more);
  } }, { made });
  t.after(page.stop);
  await page.settled();
  const [plain, why] = [page.pixels(), '圈着的一块画不出来：那张蒙版不见了'];
  ({ key: lost } = await layers.upload(new Blob([await greyPng({ at: [0, 0], ...randomMask(random(1), 250, 150) }, [0, 0, 250, 150])]), { as: 'mask' }));
  const hide = async (hidden) => {
    await page.desk.act({ do: 'hide', layer: 'ring', hidden });
    await page.settled();
  };
  await page.desk.act({ do: 'add', layer: 'ring', data: { kind: 'adjust', name: '圈', adjust: { type: 'invert' }, area: { type: 'pixels', px: lost, of: [250, 150], box: [0, 0, 500, 300], feather: 1 } } });
  await page.settled();
  for (let i = 0; i < 20; i += 1) await frame();
  assert.ok(page.pixels().equals(plain), '那一层不画，别的照旧');
  assert.equal(page.stage.shown(), false, '不能说人眼前是这一版');
  assert.deepEqual(page.said, [why]);
  assert.ok(page.stage.look(1, 0, 0, 50, 50) === null && page.stage.small(50), '成品什么样说不准；裁剪照眼前这一张');
  await hide(true);
  assert.deepEqual([page.stage.shown(), page.said], [true, [why]], '藏起来就什么也没少');
  await hide(false);
  for (let i = 0; i < 20; i += 1) await frame();
  assert.deepEqual([page.stage.shown(), page.said], [false, [why, why]]);
}
test('蒙版怎么也取不到：那一层不画，说一声，不说人眼前是这一版；那一层藏着就不作声', (t) => gone(t));
test('写坏的一份会红：蒙版不会来了就当画全了', async (t) => {
  const stage = await spoilt('stage.ts', 'createStage', ['lacking(n) || masks.coming(docs) || masks.lost(docs) !== null) return false;', 'lacking(n) || masks.coming(docs)) return false;']);
  await assert.rejects(gone(t, { stage }), /不能说人眼前是这一版/);
});

test('蒙版说还在路上的，当场就真的去要了；要过的不重复要', (t) => {
  const asked = [], code = { doc: { shown: (_, layer) => !layer.hidden } };
  const masks = createMasks({ layers: { code, bytes(px) { asked.push(px); return new Promise(() => {}); } }, budget: 32, arrived() {} });
  t.after(masks.stop);
  const docs = new Map([['layers/x', { area: { type: 'pixels', px: 'a', of: [4, 4], box: [0, 0, 4, 4], feather: 0 } }]]);
  assert.equal(masks.coming(docs), true);
  assert.deepEqual(asked, ['a'], '说在路上，可没人去要');
  assert.equal(masks.coming(docs), true);
  assert.deepEqual(asked, ['a']);
});

/** 拉得很斜的一种裁法：照片靠左的那一大截落在消失线另一头。 */
const FAR = { box: { at: [0, -21], size: [77, 86], tilt: 0, quad: [[496, 104], [571, 106], [599, 155], [496, 133]] }, pose: { turn: 1, mirror: true } };
test('拉正以后按像素存的一圈整个落在消失线另一头：合成单子用不到它的蒙版，重开这一页照样画得完', async (t) => {
  for (const [what, invert] of [['抠照片', false], ['圈一块', false], ['圈一块', true], ['换背景', true]]) {
    const it = await imageWorld(t, { 'a.png': picture(1040, 256, { seed: 2 }) });
    const { layers, matter } = await it.open('a.png');
    const { key } = await layers.upload(new Blob([await greyPng({ at: [0, 0], ...randomMask(random(1), 100, 60) }, [0, 0, 100, 60])]), { as: 'mask' });
    const area = { type: 'pixels', px: key, of: [100, 60], box: [0, 0, 200, 120], feather: 1, ...(invert ? { invert } : {}) };
    const first = openPage(layers);
    await first.settled();
    const back = what === '换背景' && { kind: 'picture', name: '背景', px: (await layers.upload(new Blob([picture(40, 10, { seed: 5 })]))).key, of: [40, 10], at: [-20, -5], size: [1080, 270], area };
    await first.desk.act(back ? { do: 'add', layer: 'ring', data: back } : what === '抠照片' ? { do: 'set', layer: 'photo', set: { area } }
      : { do: 'add', layer: 'ring', data: { kind: 'adjust', name: '圈', adjust: { type: 'invert' }, area } });
    await first.desk.act({ do: 'frame', set: FAR });
    first.stop();
    const docs = layers.docs(), layer = docs.get(what === '抠照片' ? 'layers/photo' : 'layers/ring');
    assert.equal(followed(docs, planeOf(docs.get('canvas'), docs.get('frame')), { ...layer, id: 'ring' }, () => null).ring(ringOf(layer.area)), null, '这一圈没落到另一头，考的不是要考的');
    const page = openPage(layers); // 重新打开：手上一张蒙版都没有
    t.after(page.stop);
    await page.settled();
    assert.ok(page.stage.painted(), `${what}：一次也没画出来`);
    assert.ok(page.pixels().equals(Buffer.from((await it.fake.flat(layers.docs(), matter)).data)), `${what}：画着的和写进文件的不一样`);
  }
});

test('蒙版的架子：一时取不到的再试，被拒的记下为什么、不再问；用着的不丢，用不着的多了从最早的丢起；放进来的不去取', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const bytes = await greyPng({ at: [0, 0], w: 4, h: 4, data: new Uint8Array(16).fill(9) }, [0, 0, 4, 4]);
  const asked = [], answers = {};
  let arrived = 0;
  const code = { doc: { shown: (_, layer) => !layer.hidden } };
  const masks = createMasks({ layers: { code, async bytes(px) { asked.push(px); const now = answers[px]?.shift(); if (now) throw now; return bytes; } }, budget: 32, arrived: () => { arrived += 1; } });
  const area = (px) => ({ type: 'pixels', px, of: [4, 4], box: [0, 0, 4, 4], feather: 0 }), docs = (...all) => new Map(all.map(([id, px, more]) => [`layers/${id}`, { area: area(px), ...more }]));
  // 让排着的回调走完：取不成、歇着等重试的都不碰线程池，一拍就到。要解压的那种不数拍子，用 until 等到它到了。
  const turn = () => new Promise(setImmediate);
  answers.a = [Object.assign(new Error('当前离线'), { code: 'unavailable' })];
  assert.equal(masks.of({ area: area('a') }), null);
  assert.equal(masks.coming(docs(['x', 'a'])), true);
  assert.equal(masks.coming(docs(['x', 'a', { hidden: true }])), false, '看不见的不等');
  await turn();
  t.mock.timers.tick(300);
  await until(() => arrived === 1, '重试的那一张一直没解出来');
  assert.deepEqual([asked, arrived, masks.of({ area: area('a') })?.data[0], masks.lost(docs(['x', 'a']))], [['a', 'a'], 1, 9, null]);
  answers.b = [Object.assign(new Error('那张蒙版不见了'), { code: 'not_found' })];
  masks.of({ area: area('b') });
  await until(() => arrived === 2, '说没有的那一张一直没回话');
  assert.deepEqual([arrived, masks.coming(docs(['x', 'b'])), masks.lost(docs(['x', 'b'])), masks.of({ area: area('b') })], [2, false, '那张蒙版不见了', null]);
  assert.equal(masks.lost(docs(['x', 'b', { hidden: true }], ['y', 'a'])), null, '看不见的不算少了');
  assert.equal(asked.filter((px) => px === 'b').length, 1, '被拒的不许一直问');
  const grid = { w: 4, h: 4, data: new Uint8Array(16) };
  for (const px of ['c', 'd', 'e']) masks.put(px, { ...grid });
  masks.keep(docs(['x', 'a']));
  assert.deepEqual(['a', 'c', 'd', 'e'].map((px) => masks.coming(docs(['x', px]))), [false, true, false, false], '最早的、没用着的先丢');
  assert.deepEqual(asked.slice(3), ['c'], '放进来的不用取；丢掉了的那张，一说它在路上就去要');
  await until(masks.settled, '重新去要的那一张一直没解出来');
  assert.equal(await masks.wait({ type: 'polygon', points: [], feather: 0 }), null);
  // 人等着的：断了五回还在接着取，等满了先回一声；连上就到，不用人再按。
  const tick = async (ms) => { t.mock.timers.tick(ms); await turn(); };
  answers.f = Array.from({ length: 7 }, () => Object.assign(new Error('当前离线'), { code: 'unavailable' }));
  let heard;
  void masks.wait(area('f')).then((one) => { heard = one; });
  await turn();
  for (let i = 0; i < 40 && heard === undefined; i += 1) await tick(250);
  assert.deepEqual([heard, masks.lost(docs(['x', 'f'])), masks.coming(docs(['x', 'f']))], [null, null, true], '等满了还没到，不算取不到');
  const count = (one) => asked.filter((px) => px === one).length;
  for (let i = 0; i < 200 && count('f') < 8; i += 1) await tick(250);
  await until(() => masks.of({ area: area('f') }), '连上以后那一张一直没解出来');
  assert.deepEqual([masks.of({ area: area('f') })?.data[0], count('f')], [9, 8]);
  // 明确说没有的：人再按一次就再问一回，还是没有就还是没有；有了就到。别的地方照旧不问。
  answers.b = [Object.assign(new Error('还是不见'), { code: 'not_found' })];
  assert.deepEqual([await masks.wait(area('b')), masks.coming(docs(['x', 'b'])), masks.of({ area: area('b') })], [null, false, null]);
  assert.equal(asked.filter((px) => px === 'b').length, 2);
  assert.equal((await masks.wait(area('b')))?.data[0], 9);
  assert.equal(masks.of({ area: area('b') })?.data[0], 9);
  // 没人用了的（撤掉了那一层）不再接着取；又用上了照样从头取得到。还用着的一直取。
  const away = () => Array.from({ length: 30 }, () => Object.assign(new Error('当前离线'), { code: 'unavailable' }));
  [answers.h, answers.i] = [away(), away()];
  for (const px of ['h', 'i']) masks.of({ area: area(px) });
  await turn();
  masks.keep(docs(['x', 'i']));
  for (let i = 0; i < 20; i += 1) await tick(1000);
  const [h, i] = [count('h'), count('i')];
  assert.ok(h === 1 && i > 5, `没人用的取了 ${h} 回，用着的 ${i} 回`);
  answers.h = away().slice(0, 1);
  masks.keep(docs(['x', 'h'], ['y', 'i']));
  masks.of({ area: area('h') });
  for (let n = 0; n < 4; n += 1) await tick(1000);
  await until(() => masks.of({ area: area('h') }), '又用上的那一张一直没解出来');
  assert.equal(masks.of({ area: area('h') })?.data[0], 9);
  // 刚收掉、还没歇完又用上了：接着取，不当没有。
  answers.j = away().slice(0, 1);
  masks.of({ area: area('j') });
  await turn();
  masks.keep(docs(['x', 'i']));
  masks.keep(docs(['x', 'i'], ['y', 'j']));
  for (let n = 0; n < 4; n += 1) await tick(1000);
  await until(() => masks.of({ area: area('j') }), '接着取的那一张一直没解出来');
  assert.equal(masks.of({ area: area('j') })?.data[0], 9);
  // 停了就不再取。
  answers.g = Array.from({ length: 9 }, () => Object.assign(new Error('当前离线'), { code: 'unavailable' }));
  masks.of({ area: area('g') });
  await turn();
  masks.stop();
  for (let i = 0; i < 20; i += 1) await tick(1000);
  assert.equal(asked.filter((px) => px === 'g').length, 1);
});
