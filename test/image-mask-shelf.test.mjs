// 圈的蒙版架子（scene.mjs 的 masks、keepMasks）：页面上只留眼前这几份合成单子用着的。旧的不攒，用着的不扔，画出来的不变。
import assert from 'node:assert/strict';
import test from 'node:test';
import { shelf } from '../plugin/lib/image/core.mjs';
import { aboutOf } from '../plugin/lib/image/doc.mjs';
import { masks } from '../plugin/lib/image/scene.mjs';
import { frame, imageWorld, openPage } from './support/image-desk.mjs';
import { picture } from './support/image-fake.mjs';
import { random } from './support/random.mjs';
import { spoilt } from './support/spoilt.mjs';

const SEED = Number(process.env.IMAGE_FROM ?? 1077001), [W, H] = [1040, 256]; // 比一块宽一点：看着的是一档，垫底的是另一档
const RINGS = ['r0', 'r1', 'r2'], ALL = 2 * (RINGS.length + 1); // 三个圈、抠过的照片，两档各一块

test('架子只留点了名的：别的当场扔，占多少跟着减；留下的不重做，扔了的再要就重做', () => {
  const one = shelf(9, 1000), make = (n, of) => () => ({ px: new Uint8Array(n), of });
  for (const [key, n] of [['甲 1', 10], ['甲 2', 20], ['乙 1', 40], ['丙 1', 80]]) one.take(key, make(n, key[0]));
  one.only((key, { of }) => of === '甲' || key === '丙 1');
  assert.deepEqual([one.size, one.bytes], [3, 110]);
  for (const key of ['甲 1', '甲 2', '丙 1']) one.take(key, () => assert.fail('点了名的还在，不该重做'));
  one.take('乙 1', make(40, '乙'));
  assert.deepEqual([one.size, one.bytes], [4, 150]);
  one.only(() => false);
  assert.deepEqual([one.size, one.bytes], [0, 0]);
});

/** 开一张：照片抠过、叠着三个圈、一行字，字上还可以跟着一个圈。`made()` 是上回问过以后做了哪几块。 */
async function opened(t, { how, onWords = false } = {}) {
  masks.only(() => false);
  const r = random(SEED), it = await imageWorld(t, { 'a.png': picture(W, H, { seed: SEED % 40 }) }), { layers, again, id, matter } = await it.open('a.png');
  const ring = (x, y, feather) => ({ type: 'polygon', points: Array.from({ length: 20 }, (_, i) => [x + (60 + r.int(30)) * Math.cos(i * 0.314), y + (60 + r.int(30)) * Math.sin(i * 0.314)].map(Math.round)), feather });
  const put = async (path, data) => {
    if (data.area) data.area.about = aboutOf(layers.docs(), data.area);
    await it.buffer.write(id, [{ op: 'set', path: `layers/${path}`, data: { name: path, by: 'agent', ...data } }], { actor: 'agent', session: 's1' });
    await again();
  };
  const tone = { type: 'tone', light: 20, contrast: 0, warm: 0, saturation: 0 };
  for (const [i, name] of RINGS.entries()) await put(name, { kind: 'adjust', place: { in: null, ord: `5${i}1` }, adjust: tone, area: { ...ring(300 + i * 60, 128, 9), about: [{ layer: 'photo' }] } });
  if (onWords) {
    await put('words', { kind: 'text', place: { in: null, ord: '31' }, at: [500, 60], text: { t: '周末', size: 60, weight: 700, color: '#ffffff', align: 'left', line: 1.2 } });
    await put('on', { kind: 'adjust', place: { in: null, ord: '71' }, adjust: tone, area: { ...ring(540, 100, 4), about: [{ layer: 'words' }] } });
  }
  let keys = [];
  const { take } = masks;
  t.mock.method(masks, 'take', (key, make) => take(key, () => {
    keys.push(key);
    return make();
  }));
  const page = openPage(layers, how ? { made: { stage: how } } : {});
  t.after(() => page.stop());
  await page.settled();
  await page.desk.act({ do: 'set', layer: 'photo', set: { area: { type: 'polygon', points: [[10, 10], [900, 0], [1000, 250], [0, 240]], feather: 3 } } });
  await page.settled();
  assert.notEqual(page.stage.facts().n, page.pieces.coarse(), '两档成了一档，下面的数就不对了');
  const was = new Set(keys);
  return {
    page, layers, flat: async () => Buffer.from((await it.fake.flat(layers.docs(), matter)).data),
    /** 上回问过以后：新做了几块，一开头就有、又重做了几块。 */
    made() {
      const out = { fresh: keys.filter((key) => !was.has(key)).length, again: keys.filter((key) => was.has(key)).length };
      keys = [];
      return out;
    },
    /** 改一回圈，画完。 */
    async change(i) {
      await page.desk.act({ do: 'set', layer: 'r1', set: { 'area.feather': 10 + i } });
      await page.settled();
    },
  };
}

async function tenTimes(t, how) {
  const it = await opened(t, { how });
  assert.equal(masks.size, ALL, '刚打开');
  it.made();
  const { bytes } = masks;
  for (let i = 0; i < 10; i += 1) {
    await it.change(i);
    assert.deepEqual([it.made(), masks.size], [{ fresh: 2, again: 0 }, ALL], `第 ${i + 1} 回：只算改了的那个圈，架子上只有眼前的`);
  }
  assert.ok(masks.bytes < bytes * 1.2, `占的从 ${bytes} 涨到了 ${masks.bytes}`);
}
test('改十回圈：架子里只有眼前那一份的几块，没改的两个圈和抠过的照片一块也不重算', (t) => tenTimes(t));

for (const [name, values] of [['改圈', (i) => ({ 'area.feather': 10 + i })], ['只拨杆', (i) => ({ 'adjust.light': 20 + i })]]) {
  test(`按着${name}几帧再松手，来三回：没改的一块也不重算，垫底那一档的也一样`, async (t) => {
    const it = await opened(t), { page } = it;
    it.made();
    for (let round = 0; round < 3; round += 1) {
      for (let i = 1; i <= 4; i += 1) {
        page.desk.attempt('r1', values(round * 4 + i), true);
        await frame();
        assert.ok(masks.size <= ALL + 1, `按着时架子上有 ${masks.size} 块`);
      }
      page.desk.land(true);
      await page.settled();
      assert.deepEqual([it.made().again, masks.size], [0, ALL], `第 ${round + 1} 回松手`);
    }
  });
}

const LINE = 'if (done > 0 && done === list.length) keepMasks([...scenes.values()].map(([doc]) => doc).concat(far ?? []));';
for (const [name, to, says] of [['不扔', '', /只算改了的/], ['每次全扔', 'if (done > 0 && done === list.length) keepMasks([]);', /刚打开/], ['只认调色层', LINE.replace('=> doc)', "=> ({ layers: doc.layers.filter((layer) => layer.kind === 'adjust') }))"), /刚打开/]]) {
  test(`写坏的一份会红：${name}`, async (t) => {
    const how = await spoilt('stage.ts', 'createStage', [LINE, to]);
    await assert.rejects(tenTimes(t, how), (error) => error.code === 'ERR_ASSERTION' && says.test(error.message));
    if (name === '不扔') return;
    // 每次全扔的，再看一眼重算了几回：没改的也跟着重算。
    const it = await opened(t, { how });
    it.made();
    await it.change(1);
    assert.ok(it.made().again > 0, '该重算的没重算，上面那条数的就不是它');
  });
}

async function panned(t, how) {
  const it = await opened(t, { how }), { page } = it, only = t.mock.method(masks, 'only', masks.only);
  it.made();
  const drawn = page.stage.facts().drawn;
  for (let i = 1; i <= 6; i += 1) {
    page.camera.follow(i % 2 ? 40 : -40, 8);
    if (i % 3 === 0) page.resize();
    await frame();
  }
  await page.settled();
  assert.deepEqual([page.stage.facts().drawn, only.mock.callCount(), masks.size, it.made()], [drawn, 0, ALL, { fresh: 0, again: 0 }], '只挪画面');
  page.camera.release();
  await it.change(1);
  assert.deepEqual(it.made(), { fresh: 2, again: 0 });
}
test('没有要算的那一帧不收：来回挪画面、再量一遍大小，用着的都在；接着改，没改的还是不重算', (t) => panned(t));
test('写坏的一份会红：没有要算的也收', async (t) => {
  const how = await spoilt('stage.ts', 'createStage', ['if (done > 0 && done === list.length) keep', 'if (done === list.length) keep']);
  await assert.rejects(panned(t, how), (error) => error.code === 'ERR_ASSERTION' && /只挪画面/.test(error.message));
});

test('拖着跟着圈的字：一帧一份，架子不涨，别的圈不重算', async (t) => {
  const it = await opened(t, { onWords: true }), { page } = it;
  assert.equal(masks.size, ALL + 2, '刚打开');
  it.made();
  const sizes = [];
  for (let i = 1; i <= 12; i += 1) {
    page.desk.attempt('words', { at: [500 - i * 11, 60 + i] }, true);
    await frame();
    assert.deepEqual(it.made(), { fresh: 1, again: 0 }, `第 ${i} 帧：只有跟着字的那个圈是新的`);
    sizes.push(masks.size);
  }
  assert.ok(Math.max(...sizes) <= ALL + 2, sizes.join());
  page.desk.land(true);
  await page.settled();
  assert.equal(masks.size, ALL + 2);
  // 收过的和从没收过的画得一样。
  assert.ok(page.pixels().equals(await it.flat()));
});
