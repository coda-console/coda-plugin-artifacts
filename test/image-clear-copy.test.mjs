// JPG 抠过、切了圆角、加了边以后另存成 PNG：空着的地方是透明的，不垫白。写回去的 JPG、看一眼照旧垫白。
import assert from 'node:assert/strict';
import test from 'node:test';
import { look } from './support/image-files.mjs';
import { fileOf, inside, maskFile, opened } from './support/image-inside.mjs';
import { another, blob, reddens } from './support/image-world.mjs';
import { random } from './support/random.mjs';

const [W, H, CELL] = [240, 180, 2], SEED = 1_071_001, STILL = [1, 0, 0, 1, 0, 0];
const FRAME = { box: { at: [30, 20], size: [180, 140], tilt: 0 }, round: 30, pad: [12, 8, 20, 16] };
const adjust = (light) => ({ kind: 'adjust', name: '调色', by: 'person', place: { in: null, ord: '5' }, adjust: { type: 'tone', light, contrast: 12, warm: 20, saturation: 0 } });

/** 一张图加一层调色；`cut` 是照片只露正中一个圆。 */
async function world(r, { kind = 'jpeg', cut = true, frame, hidden = false, shadows = false } = {}) {
  const it = opened(await fileOf(kind, { w: W, h: H, data: blob(r, W, H, true) }, 0)), { documents, canvas, pieces } = it, [w, h] = [W / CELL, H / CELL];
  const disc = Uint8Array.from({ length: w * h }, (_, i) => (Math.hypot((i % w) - w / 2, Math.floor(i / w) - h / 2) < 28 ? 255 : 0)), { px, path } = maskFile(r, { w, h, data: disc });
  pieces[px] = path;
  const area = { type: 'pixels', px, of: [w, h], box: [0, 0, W, H], feather: 1, about: [{ layer: 'photo', was: STILL, saw: { px: canvas.src } }] };
  documents.set('layers/photo', { ...documents.get('layers/photo'), ...(cut && { area }), ...(hidden && { hidden }) });
  documents.set('layers/warm', { ...adjust(15), ...(shadows && { adjust: { ...adjust(15).adjust, shadows: 40 } }) });
  if (frame) documents.set('frame', frame);
  return { ...it, from: pieces[canvas.src] };
}
/** 另存的，和写回前合成好的那一张（JPG 的空处垫着白）。 */
async function both(tasks, { from, ...it }) {
  const [copy, flat] = await Promise.all([await tasks.look({ ...it, from }), await tasks.look(it)].map(({ bytes }) => look(bytes)));
  assert.deepEqual([copy.w, copy.h], [flat.w, flat.h]);
  const at = (x, y) => [...copy.data.subarray((y * copy.w + x) * 4, (y * copy.w + x) * 4 + 4)];
  return { copy, flat, at };
}
/** 实着的点和 `flat` 一模一样；回实的、空的各多少点。 */
function solid({ copy, flat }) {
  let [full, none] = [0, 0];
  for (let i = 0; i < copy.data.length; i += 4) {
    if (copy.data[i + 3] === 0) none += 1;
    if (copy.data[i + 3] !== 255) continue;
    full += 1;
    for (let k = 0; k < 4; k += 1) assert.equal(copy.data[i + k], flat.data[i + k], `第 ${i / 4} 点`);
  }
  return [full, none];
}

async function cutOut(tasks) {
  const seen = await both(tasks, await world(random(SEED), { shadows: true })), [full, none] = solid(seen);
  for (const [x, y] of [[3, 3], [W - 4, 3], [3, H - 4], [W >> 1, 20], [40, H >> 1]]) assert.equal(seen.at(x, y)[3], 0, `圈外 (${x}, ${y})`);
  assert.equal(seen.at(W >> 1, H >> 1)[3], 255);
  assert.ok(full > 8000 && none > 25_000 && full + none < W * H, `实 ${full} 空 ${none}`); // 羽化那一圈半透
}
async function framed(tasks) {
  for (const cut of [true, false]) {
    const seen = await both(tasks, await world(random(SEED + 1), { cut, frame: FRAME })), { w, h } = seen.copy, [t, r, b, l] = FRAME.pad;
    assert.deepEqual([w, h], [180 + r + l, 140 + t + b]);
    for (const [x, y] of [[0, 0], [w - 1, h - 1], [w >> 1, t >> 1], [l >> 1, h >> 1], [w - 2, h >> 1], [w >> 1, h - 3]]) assert.equal(seen.at(x, y)[3], 0, `${cut ? '抠过' : '没抠'}，边上 (${x}, ${y})`);
    const [full] = solid(seen);
    assert.ok(full > (cut ? 8000 : 24_000), String(full));
  }
}
async function filled(tasks) {
  const { at, copy: { w, h } } = await both(tasks, await world(random(SEED + 2), { frame: { ...FRAME, fill: '#204060' } }));
  for (const [x, y] of [[w >> 1, 4], [4, h >> 1], [40, h >> 1]]) assert.deepEqual(at(x, y), [32, 64, 96, 255], `(${x}, ${y})`); // 边上、圈外都垫着写明的颜色
  assert.equal(at(0, 0)[3], 0, '圆角外面');
}

test('JPG 抠过的另存：圈外面是空的，圈里和写回前合成的一个字不差', async () => cutOut(await inside()));
test('JPG 裁过、带圆角、四边加了一点：圆角外面、加出来的边都是空的', async () => framed(await inside()));
test('JPG 明写了底色的：另存照画那个颜色', async () => filled(await inside()));

test('别的都不变：没抠过的 JPG、PNG 和 WebP 原图，另存的和看一眼的一样；看一眼、写回的 JPG 空处还是白的', async () => {
  const tasks = await inside();
  for (const [kind, how] of [['jpeg', { cut: false }], ['jpeg', { cut: false, frame: { box: FRAME.box, pose: { turn: 1 } } }], ['png', {}], ['png', { frame: FRAME }], ['webp', { frame: { ...FRAME, fill: '#204060' } }]]) {
    const { copy, flat } = await both(tasks, await world(random(SEED + 3), { kind, ...how }));
    assert.ok(Buffer.from(copy.data).equals(Buffer.from(flat.data)), `${kind} ${JSON.stringify(how)}`);
  }
  for (const frame of [undefined, FRAME]) {
    const { from, ...it } = await world(random(SEED + 4), { frame });
    it.documents.delete('layers/warm');
    for (const what of ['look', 'out']) {
      const { w, data } = await look((await tasks[what](it)).bytes);
      assert.ok([...data.subarray((3 * w + 3) * 4, (3 * w + 3) * 4 + 4)].every((v) => v >= 252), `${what}：空处不是白的`);
      assert.ok(data.every((v, i) => i % 4 < 3 || v === 255), what);
    }
  }
});

test('照片藏了的 JPG 另存：没有东西的地方也是空的', async () => {
  const it = await world(random(SEED + 5), { cut: false, hidden: true }), { copy } = await both(await inside(), it);
  assert.ok(copy.data.every((v, i) => i % 4 < 3 || v === 0));
});

test('故意写坏的几份，上面得红', async () => {
  const bare = [["  const canvas = documents.get('canvas'), { kind } = canvas, bare = flat ??", "  const canvas = documents.get('canvas'), { kind } = canvas, bare ="]];
  for (const [name, changes, scene, holds] of [
    ['整张的没带下去', [['bases, pieces, to, flat });', 'bases, pieces, to });']], [], cutOut],
    ['裁过的没带下去', [['size: sheet, flat }) }),', 'size: sheet }) }),']], [], framed],
    ['只看原图是哪一种', [], bare, cutOut],
    ['底下那张纸照旧垫', [], [["layer.kind === 'photo' && bare &&", "layer.kind === 'photo' && kind === 'jpeg' &&"]], cutOut],
    ['没写底色的照旧垫白', [], [["fill = bare ? '#ffffff' : null", "fill = kind === 'jpeg' ? '#ffffff' : null"]], framed],
    ['圆角外面照旧填白', [], [['flat: bare };', "flat: kind === 'jpeg' };"]], framed],
    ['写明的底色也不画', [], [["= frame ?? {};\n  if (plane)", "= { ...frame, ...(flat === false && { fill: null }) };\n  if (plane)"]], filled],
  ]) {
    const tasks = await inside(changes, scene.length > 0 ? { './scene.mjs': (await another('scene.mjs', scene)).url } : {});
    await reddens(async () => holds(tasks), name);
  }
});
