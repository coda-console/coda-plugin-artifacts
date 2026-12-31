// 圈一块从头到尾随机地弄：圈、改、存、抠、改圈、撤、重做混着来，蒙版有时扣在路上。
// 每停一下都看：画着的 ＝ 写进文件的；手上看着的 ＝ 按完成以后的；撤得了就真的退了一步，撤不了就什么都不动；一路撤到头和刚打开的一样。
import assert from 'node:assert/strict';
import test from 'node:test';
import { linesOf } from '../vendor/open-artifacts/packages/image-editor/src/area-edge.ts';
import { at as cellsAt } from './support/image-area-look.mjs';
import { areaWorld } from './support/image-area-desk.mjs';
import { frame, until } from './support/image-desk.mjs';
import { picture } from './support/image-fake.mjs';
import { random } from './support/random.mjs';
import { spoilt } from './support/spoilt.mjs';

const SEEDS = Number(process.env.IMAGE_SEEDS ?? 6), FROM = Number(process.env.IMAGE_FROM ?? 1070001), STEPS = 20;
const [W, H] = [480, 320];
const FRAMES = [{}, { box: { at: [60, 40], size: [360, 240], tilt: 0 } }, { pose: { turn: 1 } }, { box: { at: [40, 30], size: [380, 250], tilt: 7 } }];

async function walk(t, seed, { made = {}, hits = {} } = {}) {
  const r = random(seed), world = await areaWorld(t, picture(W, H, { seed: seed % 40, clear: seed % 3 === 0 }), { made }), { page, whole, layers } = world, { desk, draft, mend, keep } = page;
  const done = [], plain = () => JSON.stringify([...layers.docs()].sort(([a], [b]) => (a < b ? -1 : 1))), hit = (name) => { hits[name] = (hits[name] ?? 0) + 1; };
  const what = () => `种子 ${seed}，走到「${done.join('、')}」：`;
  const first = plain(), size = () => desk.plane(), point = () => [20 + r.int(size().w - 40), 20 + r.int(size().h - 40)];
  const ring = () => draft.ring(), adjusts = () => page.spots();
  const ours = new Map(); // 拿哪一圈做的：层 → 手上那一圈
  let light = 0;

  const act = {
    async 拖框() { if (ring() && r.int(3)) return false; if (mend.now()) return false; desk.hold({ tool: 'area' }); const [a, b] = [point(), point()]; await page.drag([a, [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2], b]); },
    async 点圆() { if (mend.now()) return false; desk.hold({ tool: 'area' }); await page.tap(point()); },
    async 加减() { if (!ring()) return false; const [a, b] = [point(), point()]; await page.drag([a, [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2], b], () => {}, r.int(3) ? { shiftKey: true } : { altKey: true }); },
    async 拉边() {
      if (!ring()) return false;
      const line = linesOf(ring().mask)[0], n = r.int(line.length / 2);
      const from = draft.ground().toPlane([line[n * 2], line[n * 2 + 1]]);
      if (!from || from.some((v, i) => v < 4 || v > [size().w, size().h][i] - 4)) return false;
      const to = from.map((v) => v + r.int(80) - 40);
      await page.drag([from, [(from[0] + to[0]) / 2, (from[1] + to[1]) / 2], to]);
    },
    大小() { if (!ring()) return false; draft.turn(() => draft.resize(r.pick([1, 1, -1]))); },
    反() { if (!ring()) return false; draft.turn(draft.invert); },
    只调() { if (!ring() || mend.now()) return false; const now = ring(), had = adjusts().length; keep.take('spot'); return () => { if (adjusts().length > had) ours.set(adjusts().at(-1), now); }; },
    抠() { if (!ring() || mend.now()) return false; keep.take('keep'); },
    整张() { if (!page.layerOf('photo').area || mend.now()?.photo) return false; keep.whole(); },
    async 改圈() {
      const id = r.pick([...adjusts(), 'photo'].filter((one) => page.layerOf(one)?.area));
      if (!id || mend.now()) return false;
      mend.open(id);
      await until(() => ring() && mend.now(), `${what()}拿不起来`);
    },
    async 完成() {
      if (!mend.now()) return false;
      await page.calm();
      await page.settled();
      const { photo, layer } = mend.now(), [seen, now] = [page.pixels(), ring()];
      mend.done();
      await page.calm();
      await page.settled();
      assert.equal(mend.now(), null, `${what()}完成了还拿着`);
      const { area } = page.layerOf(layer);
      if (area.type === 'pixels') assert.deepEqual([await cellsAt(page.masks, area), Boolean(area.invert)], [cellsAt.ring(now), now.invert], `${what()}存下的和手上的差了格子`);
      if (!photo) assert.ok(page.pixels().equals(seen), `${what()}改的时候看到的和按完成以后的不一样`);
    },
    async 取消() { if (!mend.now()) return false; mend.cancel(); },
    颜色() { const id = mend.now()?.layer ?? r.pick(adjusts()); if (!id || id === 'photo') return false; light += 1; void desk.act({ do: 'set', layer: id, set: r.int(2) ? { 'adjust.light': 20 + (light % 60) } : { 'area.feather': light % 25 } }); },
    裁() { if (mend.now()) return false; const next = r.pick(FRAMES), now = layers.docs().get('frame') ?? {}; const set = Object.fromEntries(['box', 'pose'].filter((key) => JSON.stringify(now[key]) !== JSON.stringify(next[key])).map((key) => [key, next[key] ?? null])); if (Object.keys(set).length === 0) return false; desk.hold({}); void desk.act({ do: 'frame', set }); },
    放下() { desk.hold(r.int(2) ? {} : { picked: { id: 'photo', p: null } }); },
    async 撤() { await turned('undo'); },
    async 重做() { await turned('redo'); },
  };
  /** 说撤得了的真退了一步；说撤不了的什么都不动。 */
  async function turned(way) {
    await page.calm();
    const before = [plain(), ring(), keep.putting()], can = desk.steps()[way], gone = adjusts();
    desk[way]();
    await page.calm();
    const moved = plain() !== before[0] || ring() !== before[1] || before[2] || /撤不了|重做不了/.test(page.last());
    assert.equal(moved, can, `${what()}${way}：说${can ? '得了，没动' : '不了，动了'}`);
    if (way !== 'undo') return;
    for (const id of gone.filter((one) => !adjusts().includes(one))) {
      if (!ours.has(id) || !ring()) continue;
      hit('圈回到手上');
      assert.deepEqual([cellsAt.ring(ring()), ring().invert], [cellsAt.ring(ours.get(id)), ours.get(id).invert], `${what()}回到手上的不是那一圈`);
    }
  }

  const names = Object.keys(act);
  for (let i = 0, tries = 0; i < STEPS && tries < 400; tries += 1) {
    const name = mend.now() && r.int(4) ? r.pick(['加减', '拉边', '大小', '反', '反', '颜色', '撤', '重做', '完成', '完成', '取消', '放下']) : r.pick([...names, '加减', '加减', '拉边', '拉边', '大小', '只调', '只调', '抠', '改圈', '改圈', '完成']);
    const late = r.int(2) === 0 && ['只调', '抠'].includes(name);
    if (late) page.sending.hold();
    const sent = page.sending.count;
    const more = await act[name]();
    if (more === false) { if (late) page.sending.open(); continue; }
    i += 1;
    done.push(name + (late ? '（扣着）' : ''));
    hit(name);
    if (late) {
      await page.rest();
      // 要交蒙版的，等它编好、交到门口；不用交的当场就做完了。
      await until(() => !keep.putting() || page.sending.count > sent, `${what()}蒙版一直没编好交上来`);
      const [going, before] = [keep.putting(), plain()];
      if (going) hit('扣在路上');
      const next = r.pick(['放下', '大小', '反', '只调', '抠', '等着']);
      if (next !== '等着') { act[next](); done.push(next); }
      await page.rest();
      page.sending.open();
      await page.landed();
      await frame();
      await page.calm();
      if (going && ['放下', '反'].includes(next)) assert.equal(plain(), before, `${what()}那一按不算了，晚到的还是做了`);
    }
    await page.calm();
    if (typeof more === 'function' && !late) more();
    if (mend.now()) continue;
    await page.settled();
    assert.ok(page.pixels().equals(await whole()), `${what()}画着的和写进文件的不一样`);
  }
  if (r.int(2)) mend.cancel(); else desk.hold({});
  await page.calm();
  done.push('一路撤');
  for (let i = 0; i < 300 && desk.steps().undo; i += 1) await turned('undo');
  assert.equal(plain(), first, `${what()}撤到头和刚打开的不一样`);
  return done;
}

test('随机：圈、存、抠、改圈、撤、重做混着来', async (t) => {
  const hits = {};
  for (let seed = FROM; seed < FROM + SEEDS; seed += 1) await walk(t, seed, { hits });
  t.diagnostic(JSON.stringify(hits));
  if (SEEDS >= 40) for (const name of ['圈回到手上', '扣在路上', '完成', '取消', '抠', '整张', '裁', '反']) assert.ok(hits[name] > 2, `「${name}」太少`);
});

for (const [name, file, make, from, to] of [
  ['晚到的蒙版不核是不是这一按', 'area-keep.ts', 'createAreaKeep', "        if (putting !== mine) return;\n        putting = null;\n        if (!desk", "        putting = null;\n        if (!desk"],
  ['改圈看着的那一份漏了反没反', 'area-mend.ts', 'createAreaMend', ", ...(ring.invert ? { invert: true } : {}) } as PictureArea", ' } as PictureArea'],
]) {
  test(`写坏的一份会红：${name}`, async (t) => {
    const made = { [file === 'area-keep.ts' ? 'keep' : 'mend']: await spoilt(file, make, [from, to]) };
    for (let seed = FROM; seed < FROM + 40; seed += 1) {
      const error = await walk(t, seed, { made }).then(() => null, (one) => one);
      if (error) return t.diagnostic(`第 ${seed - FROM + 1} 颗：${error.message.slice(0, 90)}`);
    }
    assert.fail('四十颗种子都没红');
  });
}
