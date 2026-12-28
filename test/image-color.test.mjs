// 页面上的颜色：合成照文件自己的数，只在画到屏幕那一下换。带 Adobe RGB 的小图是这里用代码画的。
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { writeFile } from 'node:fs/promises';
import test from 'node:test';
import { BufferError } from '../plugin/lib/errors.mjs';
import { P3, SRGB, convert, packProfile, profileOf, tablesOf } from '../plugin/lib/image/icc.mjs';
import { colorOf } from '../vendor/open-artifacts/packages/image-editor/src/color.ts';
import { createThumbs } from '../vendor/open-artifacts/packages/image-editor/src/thumbs.ts';
import { imageWorld, openPage, screen } from './support/image-desk.mjs';
import { imageEnv } from './support/image-env.mjs';
import { picture } from './support/image-fake.mjs';
import { iccOf, pngOf } from './support/image-files.mjs';
import { random } from './support/random.mjs';

const ADOBE = iccOf(), SCREENS = { srgb: SRGB, 'display-p3': P3 };
/** 系统自带的 sips 把带 Adobe RGB 的色块换过去是这些数：[Adobe RGB, sRGB, Display P3]。 */
const KNOWN = [
  [[200, 100, 50], [227, 100, 42], [212, 108, 59]], [[60, 140, 90], [0, 141, 87], [21, 139, 91]], [[128, 128, 128], [129, 129, 129], [129, 129, 129]],
  [[30, 60, 120], [0, 57, 123], [13, 56, 118]], [[230, 220, 180], [234, 221, 179], [232, 221, 184]], [[90, 40, 110], [103, 35, 112], [95, 40, 109]],
  [[255, 0, 0], [255, 0, 0], [255, 61, 43]], [[20, 25, 15], [9, 18, 6], [10, 18, 7]],
];
/** 隔着路由传过去的样子。 */
const sent = (from, to) => {
  const { light, m, back } = tablesOf(from, SCREENS[to]);
  return JSON.parse(JSON.stringify({ light: light.map((one) => [...one]), m, back: [...back[0]] }));
};
const same = (a, b, message) => assert.ok(Buffer.from(a).equals(Buffer.from(b)), message);

test('页面换颜色：和模块的 convert 一个数都不差，和系统换出来的差不过 1；全透明的不动', () => {
  const r = random(7), data = Uint8ClampedArray.from({ length: 40_000 }, (_, i) => (i % 4 === 3 ? r.pick([0, 90, 255]) : r.int(256)));
  const odd = iccOf({ red: [0.454, 0.242, 0.015], green: [0.353, 0.674, 0.091], blue: [0.157, 0.084, 0.72], power: 1.8 });
  for (const icc of [ADOBE, odd]) for (const to of Object.keys(SCREENS)) {
    const from = profileOf(icc);
    assert.equal(from.name, 'other');
    const color = colorOf(sent(from, to), to), mine = color.paint(data.slice());
    assert.equal(color.space, to);
    same(mine, convert(data, from, SCREENS[to]), to);
    assert.notDeepEqual(mine, data);
  }
  KNOWN.forEach(([from, ...wanted]) => ['srgb', 'display-p3'].forEach((to, i) => {
    const got = colorOf(sent(profileOf(ADOBE), to), to).paint(Uint8ClampedArray.of(...from, 255));
    got.subarray(0, 3).forEach((v, c) => assert.ok(Math.abs(v - wanted[i][c]) <= 1, `${from} → ${to}：${[...got]}，该是 ${wanted[i]}`));
  }));
  const none = colorOf(null, 'display-p3');
  assert.equal(none.space, 'srgb');
  same(none.paint(data.slice()), data);
});

const small = (icc, w = 16, h = 8) => pngOf({ w, h, bits: 8, type: 2, samples: Array.from({ length: w * h * 3 }, (_, i) => (i * 37) % 256), extra: icc ? [['iCCP', packProfile(icc)]] : [] }, random(2));

test('模块给的表：照文件里的色彩配置；认不得的回 null，写错的是 invalid；旧版本里那张也问得到，字照它的色彩画', async (t) => {
  const env = await imageEnv(t, { 'a.png': small(ADOBE) });
  const made = async (body) => {
    const answer = await env.ask('POST', `/files/${env.id}/made`, body);
    return { status: answer.status, ...await answer.json() };
  };
  await env.open();
  const { src, space } = (await env.documents()).get('canvas');
  assert.equal(space, 'other');
  for (const to of Object.keys(SCREENS)) assert.deepEqual((await made({ do: 'screen', src, to })).tables, sent(profileOf(ADOBE), to));
  assert.deepEqual(env.spawned, [], '只看文件头，不用起算图的进程');
  for (const body of [{ src, to: 'rec2020' }, { src }, { src: 'b'.repeat(64), to: 'srgb' }, { to: 'srgb' }]) assert.equal((await made({ do: 'screen', ...body })).status, 400, JSON.stringify(body));

  const TITLE = { kind: 'text', name: '标题', at: [2, 6], text: { t: '好', size: 8, weight: 700, color: '#d08040', align: 'left', line: 1.2 } };
  const inks = async (one) => {
    const { key } = await made({ do: 'text', n: 1, src: one, text: { ...TITLE.text, size: 60 } });
    return key;
  };
  const adobe = await inks(src);
  await env.call('write', { writes: [{ op: 'set', path: 'layers/t', data: TITLE }] });
  await env.buffer.flush();
  await writeFile(env.file, small(iccOf({ more: [['A2B0', Buffer.alloc(32)]] })));
  await env.buffer.snapshot(env.id, { checkDisk: true });
  const now = (await env.documents()).get('canvas');
  assert.notEqual(now.src, src);
  assert.equal((await made({ do: 'screen', src: now.src, to: 'srgb' })).tables, null);
  assert.deepEqual((await made({ do: 'screen', src, to: 'srgb' })).tables, sent(profileOf(ADOBE), 'srgb'));
  assert.equal(await inks(src), adobe);
  assert.notEqual(await inks(now.src), adobe);
  assert.equal(await inks(undefined), await inks(now.src), '不说照哪张就照现在这张');
});

/** 打开一张，`hold(请求)` 说这一样要等到什么时候。 */
async function pageOf(t, note, hold = () => null) {
  const it = await imageWorld(t, { 'a.png': picture(600, 300, { seed: 3, ...note }) });
  const { layers, id, again } = await it.open('a.png');
  const asked = [];
  const page = openPage({ ...layers, async made(body, more) {
    asked.push(body);
    await hold(body);
    return layers.made(body, more);
  } });
  t.after(page.stop);
  const flat = async (docs = layers.docs()) => (await it.fake.flat(docs, async (key) => Buffer.from(await layers.bytes(key)))).data;
  /** 手上的都写成、也都回来了（这里没接事件流）。 */
  const arrive = async () => {
    for (const end = Date.now() + 10_000; !layers.caughtUp(); await turns(2)) {
      assert.ok(Date.now() < end, '那几步一直没写成');
      await again();
    }
  };
  return { it, id, again, layers, page, asked, flat, arrive };
}
const gate = () => {
  let open;
  const shut = new Promise((done) => { open = done; });
  return { shut, open };
};
const turns = async (n = 60) => {
  for (let i = 0; i < n; i += 1) await new Promise(setImmediate);
};

for (const [title, late] of [['先到颜色、后到原图', 'tiles'], ['先到原图、后到颜色', 'screen']]) {
  test(`Adobe RGB 的图画到屏幕上是换过的；没到齐之前什么都不画（${title}）`, async (t) => {
    const { shut, open } = gate();
    const { page, flat, layers } = await pageOf(t, { space: 'other', icc: ADOBE }, (body) => (body.do === late ? shut : null));
    const thumb = createThumbs(layers.code, page.pieces);
    const photo = () => thumb(layers.docs(), { id: 'photo', ...layers.docs().get('layers/photo') });
    // 先到的那一样确实到了，还等着的那一样确实没到，再看。
    const come = () => [Boolean(page.pieces.color()), page.pieces.has(1, [0, 0])];
    for (const end = Date.now() + 5000; !come().includes(true); await turns(2)) assert.ok(Date.now() < end, '先到的一直没到');
    await turns();
    assert.deepEqual(come(), late === 'tiles' ? [true, false] : [false, true]);
    assert.equal(page.stage.settled(), false);
    assert.ok(page.pixels().every((v) => v === 0), '还没到齐就画了');
    assert.equal(photo(), null);
    open();
    await page.settled();
    const wanted = convert(await flat(), profileOf(ADOBE), P3);
    assert.equal(page.space(), 'display-p3');
    same(page.pixels(), wanted, '画布上的数');
    const small = photo();
    assert.equal(small.space, 'display-p3');
    const plain = new Set(Array.from({ length: wanted.length / 4 }, (_, i) => wanted.subarray(i * 4, i * 4 + 3).join()));
    for (let i = 0; i < small.data.length; i += 4) assert.ok(plain.has(small.data.subarray(i, i + 3).join()), '小图上的颜色都是换过的');
  });
}

test('拿去量的还是文件自己的数；叠上字和调色、拖过以后，画的还是整张算好再换的', async (t) => {
  const { page, flat, arrive } = await pageOf(t, { space: 'other', icc: ADOBE });
  const { desk, stage } = page;
  void desk.act({ do: 'add', layer: 'text-1', data: { kind: 'text', name: '字', at: [80, 120], text: { t: '周末', size: 60, weight: 700, color: '#d08040', align: 'left', line: 1.2 } } });
  void desk.act({ do: 'add', layer: 'tone-1', data: { kind: 'adjust', name: '暖一点', adjust: { type: 'tone', light: 10, contrast: 0, warm: 40, saturation: 0 } } });
  await page.settled();
  desk.attempt('text-1', { at: [120, 160] }, true);
  await turns();
  desk.land(true);
  await arrive();
  await page.settled();
  const raw = await flat();
  same(page.pixels(), convert(raw, profileOf(ADOBE), P3));
  const seen = stage.look(1, 0, 0, 600, 100);
  same(seen, raw.subarray(0, seen.length), '量的时候不换');
});

test('sRGB、Display P3 的图：不问模块，数照贴', async (t) => {
  for (const [note, space] of [[{}, 'srgb'], [{ space: 'p3' }, 'display-p3']]) {
    const { page, flat, asked } = await pageOf(t, note);
    await page.settled();
    assert.equal(page.space(), space);
    same(page.pixels(), await flat());
    assert.deepEqual([...new Set(asked.map((one) => one.do))], ['tiles']);
  }
});

test('认不得的配置：照 sRGB 画，不报错；问不出来的也照 sRGB，说一句；一时没答的再问；画布开不成 P3 的换成 sRGB', async (t) => {
  const none = await pageOf(t, { space: 'other' });
  await none.page.settled();
  assert.deepEqual([none.page.space(), none.page.said], ['srgb', []]);
  same(none.page.pixels(), await none.flat());

  const broken = await pageOf(t, { space: 'other', icc: ADOBE }, (body) => {
    if (body.do === 'screen') throw new BufferError('invalid', '没有这张图');
  });
  await broken.page.settled();
  assert.deepEqual([broken.page.space(), broken.page.said], ['srgb', ['没有这张图']]);
  same(broken.page.pixels(), await broken.flat());

  let times = 0;
  t.after(() => { screen.wide = true; });
  screen.wide = false;
  const slow = await pageOf(t, { space: 'other', icc: ADOBE }, (body) => {
    if (body.do === 'screen' && (times += 1) === 1) throw new BufferError('unavailable', '忙');
  });
  await slow.page.settled();
  assert.deepEqual([times, slow.page.space()], [2, 'srgb']);
  same(slow.page.pixels(), convert(await slow.flat(), profileOf(ADOBE), SRGB));
});

test('图在外面换过、看旧版本：各照各的配置，晚到的不会用到别的图上；字跟着重画', async (t) => {
  const OTHER = iccOf({ power: 1.4 }), { shut, open } = gate();
  let first = null;
  const { it, id, again, layers, page, asked, flat, arrive } = await pageOf(t, { space: 'other', icc: ADOBE }, (body) => (body.do === 'screen' && body.src === first ? shut : null));
  await page.settled();
  const add = () => void page.desk.act({ do: 'add', layer: 'text-1', data: { kind: 'text', name: '字', at: [80, 120], text: { t: '周末', size: 60, weight: 700, color: '#d08040', align: 'left', line: 1.2 } } });
  add();
  await arrive();
  await it.buffer.flush();
  const old = new Map(layers.docs()), before = await flat(old);
  const next = picture(600, 300, { seed: 30, space: 'other', icc: OTHER });
  first = createHash('sha256').update(next).digest('hex');
  await it.put('a.png', next);
  await it.buffer.snapshot(id, { checkDisk: true });
  await again(); // 新的那张在等颜色
  await turns();
  assert.equal(layers.docs().get('canvas').src, first);
  assert.equal(page.space(), 'display-p3');
  page.desk.see(old);
  const wanted = Buffer.from(convert(before, profileOf(ADOBE), P3));
  for (const end = Date.now() + 5000; !page.pixels().equals(wanted); await turns(2)) assert.ok(Date.now() < end, '旧版本没照旧的那张换');
  open(); // 看着旧的时候，新的那张的颜色才到
  await turns();
  await page.settled();
  same(page.pixels(), wanted, '旧版本照旧的那张');
  assert.ok(asked.filter((one) => one.do === 'text').every((one) => one.src === old.get('canvas').src));
  page.desk.see(null);
  await page.settled();
  same(page.pixels(), convert(await flat(), profileOf(OTHER), P3), '现在这张照新的');
  add(); // 一模一样的一行字，放到新的这张上
  await arrive();
  await page.settled();
  assert.ok(asked.some((one) => one.do === 'text' && one.src === first), '换了底图，字要照新的色彩重画');
  assert.equal(asked.filter((one) => one.do === 'screen').length, 2, '一张问一回');
});
