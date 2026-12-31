// 图片页面的随机测试：人的八样和助手的改动混着做，每一步补出来的画面等于整张重算，一路撤到头和刚打开的逐点一样。走法在 support/image-desk.mjs。
import assert from 'node:assert/strict';
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';
import { pathToFileURL } from 'node:url';
import { frame, imageWorld, openPage, rounds, until } from './support/image-desk.mjs';
import { picture } from './support/image-fake.mjs';
import { tempDir } from './support/mock-coda.mjs';
import { createThumbs } from '../vendor/open-artifacts/packages/image-editor/src/thumbs.ts';

const SEEDS = Number(process.env.IMAGE_SEEDS ?? 3);
const FROM = Number(process.env.IMAGE_FROM ?? 1);
for (const [agent, title] of [[null, '只有人：每一步补几格等于整张重算；撤到头，图层和画面都和刚打开的一样'], ['own', '混着助手的：人一路撤到头，剩下的只有助手的那几层；助手的也拿掉就是刚打开的'], ['any', '助手连人加的也改：画面始终等于整张重算']]) {
  test(title, async (t) => {
    for (let seed = FROM; seed < FROM + SEEDS; seed += 1) await rounds(t, { seed, agent });
  });
}

for (const [agent, title] of [[null, '裁剪也混着改：补出来的等于整张重算；一路撤到头，和刚打开的一样'], ['any', '裁剪也混着改，助手也来改：画面始终等于整张重算']]) {
  test(title, async (t) => {
    const hits = {};
    for (let seed = FROM; seed < FROM + SEEDS; seed += 1) for (const [name, n] of Object.entries((await rounds(t, { seed, agent, crop: true })).hits)) hits[name] = (hits[name] ?? 0) + n;
    t.diagnostic(JSON.stringify(hits));
    for (const [name, n] of Object.entries(hits)) assert.ok(SEEDS < 3 || agent || n > 0, `「${name}」一次也没碰到`);
  });
}

test('小图也圈一块（圈着照片的、圈着自己的，按像素存的、反过来的）：补出来的等于整张重算，裁过的也是', async (t) => {
  const hits = {};
  for (let seed = FROM; seed < FROM + SEEDS * 2; seed += 1) for (const [name, n] of Object.entries((await rounds(t, { seed: 1_093_000 + seed, agent: seed % 3 === 0 ? 'any' : null, crop: seed % 2 === 0, masked: true, ringed: true })).hits)) hits[name] = (hits[name] ?? 0) + n;
  t.diagnostic(JSON.stringify(hits));
  for (const name of ['小图圈着照片', '小图圈着自己']) assert.ok(SEEDS < 3 || hits[name] > 2, `「${name}」只碰到 ${hits[name] ?? 0} 次`);
});

test('这一档的原图还在路上：不算画好了、也没画出来过；到了才算，问不到的不等，但也没画出来', async (t) => {
  const it = await imageWorld(t, { 'a.png': picture(600, 300) });
  const { layers } = await it.open('a.png');
  for (const refused of [false, true]) {
    let open;
    const gate = new Promise((resolve) => { open = resolve; });
    const slow = { ...layers, bytes: async (...all) => {
      await gate;
      if (refused) throw Object.assign(new Error('这一块没有了'), { code: 'not_found', said: true });
      return layers.bytes(...all);
    } };
    const page = openPage(slow);
    for (let i = 0; i < 30; i += 1) await frame();
    assert.deepEqual([page.stage.shown(), page.stage.painted(), page.firsts()], [false, false, 0], '一块都没到');
    open();
    await until(() => page.stage.shown(), '到了也不算');
    assert.deepEqual([page.stage.painted(), page.firsts()], refused ? [false, 0] : [true, 1]);
    page.stop();
  }
});

test('圈挪一个点、羽化差 1、整圈挪开：该重画的格子都重画，别的不动；看着的那一档跨着两块蒙版', async (t) => {
  const it = await imageWorld(t, { 'a.png': picture(1040, 256) }), { id, layers, again, matter } = await it.open('a.png'), { px } = layers.docs().get('layers/photo');
  const area = { type: 'polygon', points: [[700, 40], [1036, 60], [1000, 230], [720, 200]], feather: 9, about: [{ layer: 'photo', was: [1, 0, 0, 1, 0, 0], saw: { px } }] };
  const put = async (more) => {
    await it.buffer.write(id, [{ op: 'set', path: 'layers/ring', data: { kind: 'adjust', name: '圈', by: 'agent', place: { in: null, ord: '5' }, adjust: { type: 'invert' }, area: { ...area, ...more } } }], { actor: 'agent', session: 's1' });
    await again();
  };
  await put({});
  const page = openPage(layers);
  await page.settled();
  const right = async (why) => assert.ok(page.pixels().equals(Buffer.from((await it.fake.flat(layers.docs(), matter)).data)), why);
  await right('刚打开');
  for (const [why, more, most] of [
    ['一个点挪 1', { points: [[699, 40], ...area.points.slice(1)] }, 5], ['羽化差 1', { feather: 10 }, 5], ['没变', { feather: 10 }, 0], ['挪到左边去', { points: area.points.map(([x, y]) => [x - 690, y]) }, 10],
  ]) {
    const was = page.stage.facts().drawn, seen = page.pixels();
    await put(more);
    await page.settled();
    await right(why);
    assert.equal(page.pixels().equals(seen), most === 0, why);
    const drew = page.stage.facts().drawn - was;
    assert.ok(drew <= most, `${why}：重画了 ${drew} 格`); // 垫底的那一档也算在里面
  }
  page.stop();
});

/** 换了裁法、裁好的还没到：先拿没裁的小图顶着，眼前不空；到了换成取好的，和写进文件的一样。 */
async function standsIn(t, made) {
  const it = await imageWorld(t, { 'a.png': picture(2400, 1600) }), { layers, matter, again } = await it.open('a.png');
  const tiles = () => it.fake.asked.filter(({ body }) => body?.do === 'tiles').map(({ body }) => body);
  let gate = null;
  const slow = { ...layers, made: async (body, ...more) => (body.box && await gate, layers.made(body, ...more)), docs: layers.docs };
  const page = openPage(slow, { zoom: 0.5, made });
  await page.settled();
  assert.deepEqual(tiles().map(({ n, tiles: which, slot, ...rest }) => [n, Object.keys(rest).sort(), slot]), tiles().map(({ n }) => [n, ['do', 'src'], `${layers.page}-tiles-${n}`]), '没裁过的，请求和从前一字不差');
  page.stop();
  const near = openPage(slow, { made });
  await near.settled();
  let open;
  gate = new Promise((resolve) => { open = resolve; });
  const box = { at: [700, 400], size: [900, 600], tilt: 8 };
  void near.desk.act({ do: 'frame', set: { box, pad: [0, 40, 0, 0], fill: '#204060' } });
  await until(() => near.pixels().length === 940 * 600 * 4 && near.pixels().every((v, i) => i % 4 !== 3 || v === 255), '一直空着');
  for (let i = 0; i < 20; i += 1) await frame();
  assert.equal(near.stage.settled(), false, '顶着的不算画完了');
  const rough = near.pixels();
  open();
  await until(() => layers.caughtUp(), '没写成', again);
  await near.settled();
  const whole = async () => Buffer.from((await it.fake.flat(layers.docs(), matter)).data);
  assert.ok(near.pixels().equals(await whole()), '到了还是顶着的那一份');
  assert.ok(!rough.equals(near.pixels()), '顶着的那份本来就一样，这一条就白测了');
  const cut = tiles().filter(({ box: at }) => at);
  assert.ok(cut.length > 0 && cut.every((one) => JSON.stringify(one.box) === JSON.stringify(box) && !('pose' in one) && one.slot === `${layers.page}-cut-${one.n}`));
  // 四边、圆角、底色、多大：照片还是那几块，一块也不重新要。
  for (const set of [{ pad: [30, 0, 0, 20] }, { round: 12 }, { fill: '#ffffff', size: { w: 300 } }]) {
    void near.desk.act({ do: 'frame', set });
    await until(() => layers.caughtUp(), '没写成', again);
    await near.settled();
    assert.ok(near.pixels().equals(await whole()), JSON.stringify(set));
  }
  assert.equal(tiles().filter(({ box: at }) => at).length, cut.length);
  near.stop();
}
test('换了裁法：小图先顶着，眼前不空；裁好的到了换上。改四边、圆角、底色、多大，不再要照片', (t) => standsIn(t));

/** 看一版裁法不一样的旧版本再回来：两边画面都等于各自整张算的；旧版本那几块还在路上就回来了，到得晚也不许贴进现在这一份。 */
async function comesBack(t, made) {
  const it = await imageWorld(t, { 'a.png': picture(900, 600) }), { layers, matter, again } = await it.open('a.png');
  let gate = null;
  const page = openPage({ ...layers, made: async (body, ...more) => (body.box && await gate, layers.made(body, ...more)), docs: layers.docs }, { made });
  await page.settled();
  void page.desk.act({ do: 'frame', set: { box: { at: [250, 150], size: [360, 240], tilt: 8 } } });
  await until(() => layers.caughtUp(), '没写成', again);
  await page.settled();
  const flat = async (docs) => Buffer.from((await it.fake.flat(docs, matter)).data), now = await flat(layers.docs());
  const older = (at, size, tilt) => new Map(layers.docs()).set('frame', { box: { at, size, tilt } });
  const first = older([100, 100], [480, 320], -6);
  page.desk.see(first);
  await page.settled();
  assert.ok(page.pixels().equals(await flat(first)), '看旧版本');
  page.desk.see(null);
  await page.settled();
  assert.ok(page.pixels().equals(now), '回来');
  let release;
  gate = new Promise((resolve) => { release = resolve; });
  page.desk.see(older([40, 30], [600, 400], 11));
  for (let i = 0; i < 20; i += 1) await frame();
  page.desk.see(null);
  for (let i = 0; i < 20; i += 1) await frame();
  release();
  await page.settled();
  for (let i = 0; i < 20; i += 1) await frame();
  assert.ok(page.pixels().equals(now), '旧版本的照片块到得晚，贴进来了');
  page.stop();
}
test('看旧版本再回来：两边的照片块都贴得对，旧版本的到得晚也不贴进来', (t) => comesBack(t));

test('图层的小图照裁过的样子：换了框重画，只改四边、圆角的还是同一张', async (t) => {
  const it = await imageWorld(t, { 'a.png': picture(600, 300) }), { layers, matter } = await it.open('a.png'), page = openPage(layers);
  await page.settled();
  const { of } = createThumbs(layers.code, page.pieces, page.masks);
  const thumb = () => of(page.desk.docs(), { id: 'photo', ...layers.docs().get('layers/photo') });
  const whole = thumb();
  void page.desk.act({ do: 'frame', set: { box: { at: [100, 20], size: [160, 200], tilt: 0 }, pose: { turn: 1 } } });
  await page.settled();
  const cut = thumb();
  assert.notEqual(cut, whole);
  // 200 × 160 的一张，中间偏上取 144 见方，隔一点取一个。
  const { data } = await it.fake.flat(layers.docs(), matter);
  assert.deepEqual([...cut.data.subarray(0, 8)], [0, 2].flatMap((x) => [...data.subarray((Math.round(16 * 0.42) * 200 + 28 + x) * 4, (Math.round(16 * 0.42) * 200 + 28 + x) * 4 + 4)]));
  void page.desk.act({ do: 'frame', set: { pad: [40, 0, 0, 40], round: 20 } });
  await page.settled();
  assert.equal(thumb(), cut);
  page.stop();
});

/** 换掉几处字的一份（`swaps`：一对对的原文和新文）：相对的引用照原来的地方找。 */
async function spoilt(file, ...swaps) {
  const at = new URL(file, import.meta.url);
  let code = await readFile(at, 'utf8');
  for (const [from, to] of swaps) {
    assert.equal(code.split(from).length, 2, `${file} 里要正好有一处「${from}」`);
    code = code.replace(from, () => to);
  }
  const path = join(await tempDir(), file.split('/').pop());
  await writeFile(path, code.replace(/(from ')(\.[^']+)(')/g, (_, a, link, z) => a + new URL(link, at).href + z));
  return import(pathToFileURL(path).href);
}
const SRC = '../vendor/open-artifacts/packages/image-editor/src';
const stage = async (...swaps) => ({ stage: (await spoilt(`${SRC}/stage.ts`, ...swaps)).createStage });
const pieces = async (...swaps) => ({ pieces: (await spoilt(`${SRC}/pieces.ts`, ...swaps)).createPieces });
const desk = async (from, to) => ({ desk: (await spoilt(`${SRC}/desk.ts`, [from, to])).createDesk });
// 手按着时画多粗照刚才花的时间算，机器快慢一变就碰不上；要看「粗的补没补」就一律画粗。
const COARSE = ['[1, 2, 4].find((one) => (took / count) * points(one) <= 24 - (began - woke)) ?? 4', '4'];
test('手按着时一律画粗：松手以后都补回来', async (t) => {
  const made = await stage(COARSE);
  for (let seed = 1; seed <= 3; seed += 1) await rounds(t, { seed, steps: 16, made });
});
const BROKEN = {
  '换了先后不重画': () => stage(['look !== right[i]?.look', 'false']),
  '拿走的那块不重画': () => stage(['...before.filter(({ look }) => !now.has(look)), ...after', '...after']),
  '光晕伸出去的不重画': () => stage(['part.box = [left - more', 'if (more < 0) part.box = [left - more']),
  '松手以后粗的不补': () => stage(COARSE, ['(cell.rough && !held)', 'false']),
  '手上不要了的还盖着': () => desk('const from = [old ?? layers.docs(), effect, trial, peeking, mender];', 'if (last && !trial && last.from[2]) return last.out;\n    const from = [old ?? layers.docs(), effect, trial, peeking, mender];'),
  '拖角只交了大小': () => desk("{ do: 'set', layer: id, set };", "{ do: 'set', layer: id, set: Object.fromEntries(Object.entries(set).slice(1)) };"),
};
for (const [name, make] of Object.entries(BROKEN)) {
  test(`写坏的一份会红：${name}`, async (t) => {
    const made = await make();
    for (let seed = 1; seed <= 12; seed += 1) {
      const error = await rounds(t, { seed, steps: 16, made }).then(() => null, (one) => one);
      if (!error) continue;
      assert.match(error.message, /补出来的和整张算的|撤到头|放下再画的|松手以后/, error.stack);
      return;
    }
    assert.fail('十二个种子都没看出来');
  });
}
const CROPPED = {
  '模糊的底变了不重画': () => stage(["${soft ? ` 垫 ${bed?.id ?? 0}` : ''}", '']),
  '小图、字不照裁过的挪': () => stage(['framed: true, sizeOf,', 'framed: true, sizeOf: () => null,']),
  '取的还是上一种裁法的': () => pieces(['if (key === (kept?.key ?? null)) return;', 'if (kept && key) return;']),
  '少交一样朝向': () => pieces(['...(pose ? { pose } : {})', '']),
};
for (const [name, make] of Object.entries(CROPPED)) {
  test(`裁剪写坏的一份会红：${name}`, async (t) => {
    const made = await make();
    for (let seed = 1; seed <= 16; seed += 1) {
      const error = await rounds(t, { seed, steps: 16, crop: true, made }).then(() => null, (one) => one);
      if (!error) continue;
      t.diagnostic(`第 ${seed} 颗：${error.message.slice(0, 60)}`);
      return;
    }
    assert.fail('十六个种子都没看出来');
  });
}
test('裁剪写坏的一份会红：顶着的没换下来；只改四边，旧格子没清', async (t) => {
  await assert.rejects(standsIn(t, await stage(['for (const kept of [levels, parts]) kept.clear();', ''])), /pad/);
  await assert.rejects(standsIn(t, await pieces([`${'$'}{n === coarse && standing() ? \` 顶着 ${'$'}{small!.n}\` : ''}`, ''])), /到了还是顶着的/);
});
test('裁剪写坏的一份会红：看旧版本回来，晚到的旧块写进现在这一份', async (t) => {
  await assert.rejects(comesBack(t, await pieces(['if (from !== which() || signal.aborted', 'const into = which() ?? from;\n        if (signal.aborted'],
    ['if (!from.got.has(n)) from.got.set(n, new Map());\n        from.got.get(n)!.set(', 'if (!into.got.has(n)) into.got.set(n, new Map());\n        into.got.get(n)!.set('])), /到得晚/);
});
