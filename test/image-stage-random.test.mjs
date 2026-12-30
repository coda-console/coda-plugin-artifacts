// 图片页面的随机测试：人的八样和助手的改动混着做，每一步补出来的画面等于整张重算，一路撤到头和刚打开的逐点一样。走法在 support/image-desk.mjs。
import assert from 'node:assert/strict';
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';
import { pathToFileURL } from 'node:url';
import { frame, imageWorld, openPage, rounds, until } from './support/image-desk.mjs';
import { picture } from './support/image-fake.mjs';
import { tempDir } from './support/mock-coda.mjs';

const SEEDS = Number(process.env.IMAGE_SEEDS ?? 3);
const FROM = Number(process.env.IMAGE_FROM ?? 1);
for (const [agent, title] of [[null, '只有人：每一步补几格等于整张重算；撤到头，图层和画面都和刚打开的一样'], ['own', '混着助手的：人一路撤到头，剩下的只有助手的那几层；助手的也拿掉就是刚打开的'], ['any', '助手连人加的也改：画面始终等于整张重算']]) {
  test(title, async (t) => {
    for (let seed = FROM; seed < FROM + SEEDS; seed += 1) await rounds(t, { seed, agent });
  });
}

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
const desk = async (from, to) => ({ desk: (await spoilt(`${SRC}/desk.ts`, [from, to])).createDesk });
// 手按着时画多粗照刚才花的时间算，机器快慢一变就碰不上；要看「粗的补没补」就一律画粗。
const COARSE = ['[1, 2, 4].find((one) => (cost / one ** 2) * list.length <= 24) ?? 4', '4'];
test('手按着时一律画粗：松手以后都补回来', async (t) => {
  const made = await stage(COARSE);
  for (let seed = 1; seed <= 3; seed += 1) await rounds(t, { seed, steps: 16, made });
});
const BROKEN = {
  '换了先后不重画': () => stage(['look !== right[i]?.look', 'false']),
  '拿走的那块不重画': () => stage(['...before.filter(({ look }) => !now.has(look)), ...after', '...after']),
  '光晕伸出去的不重画': () => stage(['part.box = [left - more', 'if (more < 0) part.box = [left - more']),
  '松手以后粗的不补': () => stage(COARSE, ['(cell.rough && !held)', 'false']),
  '手上不要了的还盖着': () => desk('const from = [old ?? layers.docs(), effect, trial, peeking];', 'if (last && !trial && last.from[2]) return last.out;\n    const from = [old ?? layers.docs(), effect, trial, peeking];'),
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
