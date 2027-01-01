// 不开浏览器也能走的图片页面：模块那边是真缓冲层接假图片模块（image-fake.mjs），页面这边是真的图层能力、桌面（desk.ts）、像素（pieces.ts）和舞台（stage.ts），画布是假的。
// `rounds` 照种子随机地弄：人的八样、助手的改动混着来，每一步都看一格格补出来的和整张重算的一样不一样。
import assert from 'node:assert/strict';
import { mkdir, readFile, realpath, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { createBuffer } from '../../plugin/lib/buffer.mjs';
import { createComments } from '../../plugin/lib/comments.mjs';
import { registerFormat } from '../../plugin/lib/formats/index.mjs';
import * as core from '../../plugin/lib/image/core.mjs';
import * as doc from '../../plugin/lib/image/doc.mjs';
import * as geometry from '../../plugin/lib/image/frame.mjs';
import * as scene from '../../plugin/lib/image/scene.mjs';
import * as base from '../../plugin/lib/image/base.mjs';
import * as items from '../../plugin/lib/image/items.mjs';
import * as area from '../../plugin/lib/image/area.mjs';
import * as warp from '../../plugin/lib/image/warp.mjs';
import { filesHandler } from '../../plugin/lib/service.mjs';
import { connectLayers } from '../../plugin/view/host/capabilities/layers.mjs';
import { createLink } from '../../plugin/view/host/link.mjs';
import { failureOf } from '../../plugin/view/host/service.mjs';
import { createUnsent } from '../../plugin/view/host/unsent.mjs';
import { createCamera } from '../../vendor/open-artifacts/packages/image-editor/src/camera.ts';
import { createDesk } from '../../vendor/open-artifacts/packages/image-editor/src/desk.ts';
import { createMasks } from '../../vendor/open-artifacts/packages/image-editor/src/masks.ts';
import { createPieces } from '../../vendor/open-artifacts/packages/image-editor/src/pieces.ts';
import { createSight, FRAME } from '../../vendor/open-artifacts/packages/image-editor/src/sight.ts';
import { createStage } from '../../vendor/open-artifacts/packages/image-editor/src/stage.ts';
import { greyPng } from '../../vendor/open-artifacts/packages/image-editor/src/area-png.ts';
import { PATIENT } from './derived-env.mjs';
import { randomBox, randomMask } from './image-cells.mjs';
import { randomFrame } from './frame-rounds.mjs';
import { fakeImages, picture, png } from './image-fake.mjs';
import { mockCoda, tempDir, workspaceOf } from './mock-coda.mjs';
import { random } from './random.mjs';
import { randomTone } from './image-world.mjs';

/** 真缓冲层接假图片模块。`fakes`：换一份写坏的假模块。 */
export async function imageWorld(t, files, fakes = fakeImages) {
  const root = await realpath(await tempDir());
  const [state, work] = [join(root, 'state'), join(root, 'work')];
  await Promise.all([mkdir(state), mkdir(work)]);
  for (const [name, bytes] of Object.entries(files)) await writeFile(join(work, name), bytes);
  const { host } = mockCoda({ state, threads: { s1: workspaceOf(work) } });
  const buffer = createBuffer({ host, state, writeDelayMs: 60_000, watchDelayMs: 60_000, heartbeatMs: 60_000, derived: PATIENT });
  const fake = fakes({ state, buffer: () => buffer });
  const unregister = registerFormat(fake.format);
  const handler = fake.wrap(filesHandler(buffer, createComments({ host, state, buffer }), state));
  t.after(async () => {
    await buffer.close();
    unregister();
  });
  const fetched = async (path, body) => {
    const answer = await handler(new Request(`http://service/${path.replace(/^files\//, '')}`, body === undefined ? {} : { method: 'POST', body }), { caller: { local: true }, signal: new AbortController().signal });
    if (!answer.ok) throw await failureOf(answer);
    return answer;
  };
  const ask = (path, body) => fetched(path, body === undefined ? undefined : JSON.stringify(body));
  return {
    ask, fake, buffer, disk: (name) => readFile(join(work, name)), put: (name, bytes) => writeFile(join(work, name), bytes),
    async open(name) {
      const { id } = await (await ask('files/open', { session: 's1', path: name, format: 'image' })).json();
      const part = connectLayers({ id, session: 's1', link: createLink(), code: { doc, core, scene, frame: geometry, warp, base, items, area }, unsent: createUnsent(), timing: { retryMs: [1], conflictMs: 1 }, ask: async (...args) => (await ask(...args)).json(), raw: async (path, body, { read }) => read(await fetched(path, body)) });
      const again = async () => part.take({ type: 'snapshot', ...await (await ask(`files/files/${id}/snapshot`)).json() });
      await again();
      return {
        id, part, again, layers: part.capability, at: (one) => part.capability.docs().get(`layers/${one}`),
        /** 一份原料的字节，照模块自己的取法；页面拿不到没留底的原图。 */
        matter: (key) => buffer.original(id, key, readFile),
      };
    },
  };
}

/* ---- 假画布 ---- */

/** `wide`：这个浏览器的画布开得成 Display P3。 */
export const screen = { wide: true };
/** 只会贴图和清空，点对点地贴；一张图上的格子不重叠，所以照抄就是盖上去。 */
function fakeCanvas(clientWidth = 0, clientHeight = 0) {
  let [w, h, data] = [0, 0, new Uint8ClampedArray(0)];
  const clear = () => { data = new Uint8ClampedArray(w * h * 4); };
  const canvas = {
    clientWidth, clientHeight, dataset: {}, style: {},
    ownerDocument: { defaultView: { devicePixelRatio: 1 }, createElement: () => fakeCanvas() },
    get width() { return w; }, set width(next) { w = next; clear(); },
    get height() { return h; }, set height(next) { h = next; clear(); },
    get data() { return data; },
    cloneNode: () => fakeCanvas(clientWidth, clientHeight), replaceWith(next) { canvas.now = next; },
    getContext: (_, { colorSpace = 'srgb' } = {}) => ((canvas.space ??= screen.wide ? colorSpace : 'srgb'), {
      getContextAttributes: () => ({ colorSpace: canvas.space }),
      clearRect: clear,
      putImageData(image) {
        assert.equal(image.colorSpace, canvas.space, '贴的数和画布是两种颜色');
        data.set(image.data);
      },
      drawImage(from, ...at) {
        const [sx, sy, sw, sh, l, t, W, H] = at.length === 8 ? at : [0, 0, from.width, from.height, ...at];
        for (let y = Math.max(0, t); y < Math.min(h, t + H); y += 1) for (let x = Math.max(0, l); x < Math.min(w, l + W); x += 1) {
          const [u, v] = [Math.floor(sx + ((x - l + 0.5) * sw) / W), Math.floor(sy + ((y - t + 0.5) * sh) / H)];
          data.set(from.data.subarray((v * from.width + u) * 4, (v * from.width + u + 1) * 4), (y * w + x) * 4);
        }
      },
    }),
  };
  return canvas;
}
const latest = (canvas) => (canvas.now ? latest(canvas.now) : canvas);
globalThis.ImageData ??= class { constructor(data, width, height, { colorSpace = 'srgb' } = {}) { Object.assign(this, { data, width, height, colorSpace }); } };
globalThis.document ??= { createElement: () => fakeCanvas() };
globalThis.requestAnimationFrame ??= (run) => setImmediate(run);
globalThis.cancelAnimationFrame ??= (id) => globalThis.clearImmediate(id);

/** 一页：镜头停在左上角，`zoom` 是一或二分之一，画布正好铺满；给了 `view`（[宽, 高]）就只开这么大，看得见一部分，`camera.take` 挪着看。 */
export function openPage(layers, { zoom = 1, made = {}, waits, view } = {}) {
  const { stage: stageOf = createStage, desk: deskOf = createDesk, pieces: piecesOf = createPieces } = made;
  let { w, h } = geometry.planeOf(layers.docs().get('canvas'), layers.docs().get('frame'));
  const camera = createCamera({ paper: () => ({ w, h }), room: () => ({ w: w * zoom, h: h * zoom, top: 0, bottom: 0, side: 0 }) });
  camera.take([0, 0], [0, 0], zoom);
  const said = [];
  let stage, firsts = 0, drews = 0, near = null;
  const pieces = piecesOf({ layers, budget: 64 * 1024 * 1024, arrived: () => stage.arrived(), failed: (why) => said.push(why) });
  const masks = createMasks({ layers, budget: 1e6, ...(waits ? { waits } : {}), arrived: () => { stage.arrived(); show(); } });
  const sight = createSight(layers.code, pieces, undefined, masks.of);
  const desk = deskOf({ layers, sight, camera, touch: false, say: (text) => said.push(text), changed() {} });
  let canvas = fakeCanvas(...(view ?? [w * zoom, h * zoom]));
  stage = createStageFor();
  function createStageFor() {
    return stageOf({ canvas, paper: { style: {} }, code: layers.code, pieces, masks, sight, camera, most: 80, first: () => { firsts += 1; }, drew: () => { drews += 1; }, failed: (why) => said.push(why) });
  }
  const show = () => {
    masks.keep(desk.docs());
    stage.show(desk.docs(), { held: desk.trial()?.held ?? false, near });
    const now = sight.plane(desk.docs());
    if (now.w === w && now.h === h) return;
    ({ w, h } = now); // 眼前的那一张换了大小：画布跟着铺满
    if (view) return;
    Object.assign(latest(canvas), { clientWidth: w * zoom, clientHeight: h * zoom });
    camera.take([0, 0], [0, 0], zoom);
    stage.resize();
  };
  desk.onChange(show);
  show();
  return {
    desk, stage, pieces, masks, said, sight, camera,
    /** 人就要在这一层上拨了。 */
    near(id) {
      near = id;
      show();
    },
    /** 说过几回「头一回画出来了」。 */
    firsts: () => firsts,
    /** 答过「还没画完」以后，说过几回「画完了」。 */
    drews: () => drews,
    async settled() {
      await until(() => stage.settled(), '画面一直没画完');
    },
    pixels: () => Buffer.from(latest(canvas).data),
    /** 那块地方变了大小，或随便什么叫它再量一遍。 */
    resize: () => stage.resize(),
    /** 屏幕上那张画布开的是哪一种颜色。 */
    space: () => latest(canvas).space,
    stop() {
      desk.stop();
      stage.stop();
      pieces.stop();
      masks.stop();
    },
  };
}
export const frame = () => new Promise((done) => setImmediate(() => setImmediate(done)));

/** 等到 `ok()`，每圈先做一遍 `step`。数圈数，不数毫秒：一圈至少读一次盘，机器忙、盘慢时一圈跟着变长。平常几十圈，到了上限就是真的不会来了。 */
export async function until(ok, what, step = () => {}) {
  for (let n = 0; !ok(); n += 1) {
    assert.ok(n < 50_000, what);
    await step();
    await stat(import.meta.filename);
    await frame();
  }
}

/* ---- 随机地弄 ---- */

const plain = (docs) => Object.fromEntries([...docs].sort(([a], [b]) => (a < b ? -1 : 1)));
const differ = (a, b) => {
  if (a.equals(b)) return null;
  let count = 0;
  for (let i = 0; i < a.length; i += 1) count += a[i] !== b[i];
  return `差 ${count} 个数`;
};

/**
 * 照 `seed` 走 `steps` 步，走完一路撤到头。
 * `agent`：`null` 只有人；`'own'` 助手只动自己加的几层（连让开别人的层也不：让开过的，人退自己那一步会被说「后来又改过」）；`'any'` 什么都动（那时撤到头说不出该是什么样，只看画得对不对）。
 * `crop`：裁剪也混着改。`toned`：调色带上阴影、高光、鲜艳度、按颜色调的。
 * `masked`：圈也有按像素存的、反过来的，照片也抠。`ringed`：小图也只露一块，圈着照片的、圈着自己的都有。
 * `made`：换上写坏的那几份。
 */
export async function rounds(t, { seed, steps = 14, agent = null, crop = false, toned = false, masked = false, ringed = false, made = {} }) {
  const r = random(seed);
  const [W, H] = [1040, 256];
  const it = await imageWorld(t, { 'a.png': picture(W, H, { seed: seed % 40, clear: seed % 3 === 0, kind: crop && seed % 2 ? 'jpeg' : undefined }) }, made.fake);
  const { id, again, layers, matter } = await it.open('a.png');
  const whole = async () => Buffer.from((await it.fake.flat(layers.docs(), matter)).data);
  const page = openPage(layers, { made });
  const { desk } = page;
  const color = () => `#${[0, 0, 0].map(() => r.int(256).toString(16).padStart(2, '0')).join('')}`;
  const point = () => [r.int(W), r.int(H)];
  const text = () => ({ t: r.pick(['周末', '领养日', 'AB 猫', '好\n的']), size: 16 + r.int(60), weight: r.pick([400, 700]), color: color(), align: r.pick(['left', 'center', 'right']), line: 1.2 });
  const tone = () => (toned ? randomTone(r) : { type: 'tone', light: r.int(160) - 80, contrast: r.int(80) - 40, warm: r.int(80) - 40, saturation: r.int(100) - 50 });
  const glow = () => ({ color: color(), blur: r.int(50), opacity: (40 + r.int(60)) / 100, dx: r.int(9) - 4, dy: r.int(9) - 4 });
  /** 收得下的一种裁法，眼前那一张不太大；每样轮流保证碰到。 */
  function framed() {
    const must = r.pick([({ box }) => box?.tilt, ({ box }) => box?.quad, ({ pose }) => pose, ({ pad }) => pad, ({ fill }) => fill === 'blur', ({ fill }) => fill && fill !== 'blur']);
    for (;;) {
      const one = randomFrame(r, layers.docs().get('canvas'), { calm: true }), { w, h } = geometry.planeOf(layers.docs().get('canvas'), one);
      if (one.fill && one.fill !== 'blur') one.fill = color();
      if (must(one) && w * h < 600_000 && Math.max(w, h) < 2400) return one;
    }
  }
  const done = [];
  const hits = {};
  let count = 0;

  /** 手上的都写成了，写成的也都从模块那边回来了（这里没接事件流，取一份快照当它到了）。 */
  const arrive = () => until(() => layers.caughtUp(), '那几步一直没写成', again);
  /** 画出来的 ＝ 从头整张算的 ＝ 写进文件的。 */
  async function right(what) {
    done.push(what);
    await arrive();
    await page.settled();
    // 模糊的底照看着的那一档做，和写进文件的差一点：和刚打开的比。
    let soft = null;
    if (layers.docs().get('frame')?.fill === 'blur') {
      const fresh = openPage(layers);
      await fresh.settled();
      soft = fresh.pixels();
      fresh.stop();
    }
    const cut = layers.docs().get('frame') ?? {};
    if (ringed) for (const id of picks('picture')) { const it = desk.still(id).area; if (it) hits[it.about[0].layer === 'photo' ? '小图圈着照片' : '小图圈着自己'] = (hits[it.about[0].layer === 'photo' ? '小图圈着照片' : '小图圈着自己'] ?? 0) + 1; }
    for (const [name, yes] of Object.entries({ 裁了还有字: cut.box && picks('text').some((id) => page.sight.box(layers.docs(), id) && !page.sight.cropped(layers.docs(), { ...layers.docs().get(`layers/${id}`), id })), 裁过: cut.box, 歪着: cut.box?.tilt, 拉正: cut.box?.quad, 翻转: cut.pose, 加边: cut.pad, 圆角: cut.round, 模糊: soft, 底色: cut.fill && !soft, ...(masked ? { 抠过: picks('photo').some((id) => layers.docs().get(`layers/${id}`).area), 像素圈: [...layers.docs().values()].some(({ area }) => area?.type === 'pixels'), 反过来: [...layers.docs().values()].some(({ area }) => area?.invert) } : {}) })) hits[name] = (hits[name] ?? 0) + (yes ? 1 : 0);
    const wrong = differ(page.pixels(), soft ?? await whole());
    assert.equal(wrong, null, `种子 ${seed}，走到「${done.join('、')}」：补出来的和整张算的${wrong}`);
    if (r.int(4)) return;
    // 换一档看：整页重开、缩小一半，和一直开着的那一档各算各的。
    const [near, far] = [openPage(layers, { zoom: 0.5, made }), openPage(layers, { zoom: 0.5 })];
    await near.settled();
    if (r.int(2)) near.desk.attempt(...(picks('text')[0] ? [picks('text')[0], { at: point() }, true] : ['none', {}, true]));
    await frame();
    near.desk.land(false);
    await Promise.all([near.settled(), far.settled()]);
    const two = differ(near.pixels(), far.pixels());
    near.stop();
    far.stop();
    assert.equal(two, null, `种子 ${seed}，走到「${done.join('、')}」，缩小一半：放下再画的和刚打开的${two}`);
  }
  const mine = (one) => !one.startsWith('a-');
  const picks = (...kinds) => [...layers.docs().keys()].filter((path) => path.startsWith('layers/')).map((path) => path.slice(7)).filter((one) => (agent !== 'own' || mine(one)) && kinds.includes(desk.still(one).kind));
  /** 按像素存的一圈，蒙版照页面自己的写法编好、交上去。 */
  async function cells() {
    const { of: [w, h], box } = randomBox(r, { w: W, h: H });
    const { key } = await layers.upload(new Blob([await greyPng({ at: [0, 0], ...randomMask(r, w, h) }, [0, 0, w, h])]), { as: 'mask' });
    return { type: 'pixels', px: key, of: [w, h], box, feather: r.pick([0, 1, r.int(20)]), ...(r.int(3) ? {} : { invert: true }) };
  }
  /** 手按着动几帧再松手。 */
  async function drag(one, values) {
    for (let i = 0; i < 1 + r.int(3); i += 1) {
      desk.attempt(one, values(), true);
      await frame();
    }
    const [keep, shown, was] = [r.int(6) > 0, desk.layer(one), desk.still(one)];
    desk.land(keep);
    assert.deepEqual(desk.layer(one), keep ? shown : was, `种子 ${seed}：松手以后和手按着时看到的不一样`);
  }
  const PERSON = {
    加字: () => void desk.act({ do: 'add', layer: desk.newId('text'), data: { kind: 'text', name: desk.named('字'), at: point(), text: text(), ...(r.int(2) ? { glow: glow() } : {}) } }),
    async 放图() {
      const [w, h] = [20 + r.int(60), 20 + r.int(60)];
      const data = new Uint8Array(w * h * 4).map((_, i) => (i % 4 === 3 ? r.pick([255, 255, 120]) : (i * 7 + seed) % 256));
      const { key } = await layers.upload(new Blob([png({ w, h, data })]));
      void desk.act({ do: 'add', layer: desk.newId('pic'), data: { kind: 'picture', name: desk.named('图'), px: key, of: [w, h], at: point(), size: [w * 2, h * 2] } });
    },
    圈一块: () => void desk.act({ do: 'add', layer: desk.newId('spot'), data: { kind: 'adjust', name: desk.named('圈的'), adjust: tone(), area: { type: 'polygon', points: [point(), point(), point(), point()], feather: r.int(20) } } }),
    整张调色: () => void desk.act({ do: 'add', layer: desk.newId('tone'), data: { kind: 'adjust', name: desk.named('调色'), adjust: tone() }, ...(r.int(2) ? { after: 'photo' } : {}) }),
    改字(one = r.pick(picks('text'))) { void desk.act({ do: 'set', layer: one, set: { 'text.t': r.pick(['换了', '又换一句', 'C']) } }); },
    挪: async () => drag(r.pick(picks('text', 'picture')), () => ({ at: point() })),
    拖角: async () => {
      const one = r.pick(picks('text', 'picture'));
      const { kind, size } = desk.still(one);
      await drag(one, () => (kind === 'text' ? { at: point(), 'text.size': 12 + r.int(80) } : { at: point(), size: size.map((v) => Math.max(1, Math.round((v * (4 + r.int(9))) / 8))) }));
    },
    拨: async () => {
      const one = r.pick(picks('text', 'picture', 'adjust'));
      const { kind, area, adjust } = desk.still(one);
      const values = () => (kind === 'text' ? r.pick([{ 'text.color': color() }, { glow: glow() }, { glow: null }, { 'text.align': r.pick(['left', 'right']), at: point() }])
        : kind === 'picture' || adjust.type !== 'tone' ? { opacity: r.int(101) / 100 } : area ? r.pick([{ 'area.feather': r.int(30) }, { 'adjust.light': r.int(120) - 60 }, ...dials()]) : toned ? r.pick([{ 'adjust.warm': r.int(120) - 60 }, ...dials()]) : { 'adjust.warm': r.int(120) - 60 });
      // 拨到 0 的有时交 null，有时就交 0：存着的写法只有一种。
      const dials = () => (toned ? [{ 'adjust.shadows': r.int(201) - 100 }, { 'adjust.highlights': r.pick([null, 0, 70]) }, { 'adjust.greens': r.pick([null, { hue: 0, saturation: 0, lightness: 0 }, { hue: 40, saturation: r.int(200) - 100, lightness: 0 }]) }] : []);
      if (r.int(2)) return drag(one, values);
      desk.peek(one, values()); // 停在一个选项上看看，再挪开
      await frame();
      desk.peek(one, null);
      desk.attempt(one, values(), false);
      if (r.int(2)) desk.settle(); // 不然等下一件事把它算完
    },
    删: () => desk.remove(r.pick(picks('text', 'picture', 'adjust'))),
    藏: () => {
      const one = r.pick(picks('photo', 'text', 'picture', 'adjust'));
      void desk.act({ do: 'hide', layer: one, hidden: !desk.still(one).hidden });
    },
    换先后: () => {
      const one = r.pick(picks('text', 'picture', 'adjust'));
      void desk.act({ do: 'order', layer: one, after: r.pick([...layers.docs().keys()].filter((path) => path.startsWith('layers/') && path !== `layers/${one}`)).slice(7) });
    },
    ...(masked ? {
      async 圈成像素() {
        void desk.act({ do: 'add', layer: desk.newId('spot'), data: { kind: 'adjust', name: desk.named('圈的'), adjust: tone(), area: await cells() } });
      },
      async 抠照片() {
        void desk.act({ do: 'set', layer: 'photo', set: { area: r.int(3) ? await cells() : { type: 'polygon', points: [point(), point(), point()], feather: 1 } } });
      },
      回到整张: () => desk.still('photo').area && void desk.act({ do: 'set', layer: 'photo', set: { area: null } }),
      async 换圈() {
        const one = r.pick(picks('photo', 'adjust').filter((id) => desk.still(id).area));
        const area = await cells();
        if (one && desk.still(one)?.area) void desk.act({ do: 'set', layer: one, set: r.int(2) ? { area } : { 'area.invert': !desk.still(one).area.invert } });
      },
    } : {}),
    ...(ringed ? {
      async 小图圈一块() {
        const one = r.pick(picks('picture'));
        const shape = r.int(2) ? await cells() : { type: 'polygon', points: [point(), point(), point(), point()], feather: r.pick([0, 2, 30]), ...(r.int(2) ? { invert: true } : {}) };
        if (one && desk.still(one)) void desk.act({ do: 'set', layer: one, set: { area: r.int(5) ? { ...shape, ...(r.int(2) ? { about: [{ layer: one }] } : {}) } : null } });
      },
    } : {}),
    撤: () => desk.undo(),
    重做: () => desk.redo(),
    ...(crop ? { 裁: async () => {
      const values = () => {
        const [now, whole] = [desk.docs().get('frame') ?? {}, framed()], one = r.pick(['pad', 'round', 'fill']);
        const next = r.int(2) ? whole : { ...now, [one]: whole[one] }; // 一半时候只动一样，照片还是那几块
        const set = Object.fromEntries(['box', 'pose', 'pad', 'round', 'size', 'fill'].filter((item) => JSON.stringify(now[item]) !== JSON.stringify(next[item])).map((item) => [item, next[item] ?? null]));
        return Object.keys(set).length > 0 ? set : { round: now.round === 7 ? 8 : 7 };
      };
      if (r.int(2)) return void desk.act({ do: 'frame', set: values() });
      for (let i = 0; i < 1 + r.int(3); i += 1) {
        desk.attempt(FRAME, values(), true);
        await frame();
      }
      desk.land(r.int(6) > 0);
    } } : {}),
  };
  /** 助手写一批：照模块那边现在的写，页面上还没写成的它看不见。 */
  async function helps() {
    const there = new Map((await it.buffer.snapshot(id)).documents.map(({ path, data }) => [path, data]));
    if (crop && r.int(4) === 0) {
      await it.buffer.write(id, [there.has('frame') && r.int(3) === 0 ? { op: 'delete', path: 'frame' } : { op: 'set', path: 'frame', data: { round: 1 + r.int(9), ...framed() } }], { actor: 'agent', session: 's1' });
      return again();
    }
    const own = [...there.keys()].filter((path) => (agent === 'any' ? path.startsWith('layers/') && path !== 'layers/photo' : path.startsWith('layers/a-')));
    const path = own.length > 0 && r.int(2) ? r.pick(own) : null;
    const was = path && there.get(path);
    const to = path ?? `layers/a-${count += 1}`;
    /** 放到哪一层上面：算法是模块的，让开的几层一起写。 */
    const [[, place], ...others] = doc.placesOver(there, to.slice(7), r.pick(doc.layersOf(there).filter(({ id: one }) => `layers/${one}` !== to)).id);
    if (agent === 'own' && others.some(([one]) => !one.startsWith('layers/a-'))) return;
    const data = !path ? { name: `助手 ${count}`, by: 'agent', place, ...r.pick([{ kind: 'text', at: point(), text: text(), glow: glow() }, { kind: 'adjust', adjust: tone() }]) }
      : r.pick([null, { ...was, place }, was.at ? { ...was, at: point() } : { ...was, opacity: r.int(100) / 100 }, was.text ? { ...was, text: { ...was.text, t: '助手改的' } } : { ...was, hidden: true }]);
    await it.buffer.write(id, [data ? { op: 'set', path: to, data } : { op: 'delete', path: to }, ...(data?.place === place ? others.map(([one, where]) => ({ op: 'set', path: one, data: { ...there.get(one), place: where } })) : [])], { actor: 'agent', session: 's1' });
    await again();
  }

  const first = [plain(layers.docs()), await whole()];
  for (const name of ['加字', '放图', '圈一块']) {
    await PERSON[name]();
    await right(name);
  }
  for (let i = 0; i < steps; i += 1) {
    if (agent && r.int(3) === 0) {
      if (r.int(2)) await arrive(); // 有时候人的那一步还在路上
      await helps();
      desk.settle(); // 人刚拨的那一下可能还等着算完：没写的不能拿来和写了的比
      await right('助手');
      continue;
    }
    const might = Object.keys(PERSON).filter((name) => (name === '改字' ? picks('text').length > 0 : ['挪', '拖角'].includes(name) ? picks('text', 'picture').length > 0 : !['拨', '删', '换先后'].includes(name) || picks('text', 'picture', 'adjust').length > 0));
    const name = crop && r.int(5) < 2 ? '裁' : ringed && r.int(4) === 0 && picks('picture').length > 0 ? '小图圈一块' : r.pick(might);
    await PERSON[name]();
    if (r.int(3) === 0) {
      done.push(name); // 不等画完就接着弄下一件
      continue;
    }
    desk.settle();
    await right(name);
  }
  desk.settle();
  for (let i = 0; i < 80; i += 1) {
    await arrive();
    if (!desk.steps().undo) break;
    desk.undo();
    if (r.int(4) === 0) await right('一路撤');
  }
  await right('撤到头');
  assert.equal(desk.steps().undo, false);
  if (agent !== 'any') {
    if (agent) {
      const theirs = [...layers.docs().keys()].filter((path) => path.startsWith('layers/a-'));
      if (theirs.length > 0) {
        await it.buffer.write(id, theirs.map((path) => ({ op: 'delete', path })), { actor: 'agent', session: 's1' });
        await again();
      }
      await right('助手的也拿掉');
    }
    assert.deepEqual(plain(layers.docs()), first[0], `种子 ${seed}，「${done.join('、')}」：撤到头和刚打开的不一样`);
    assert.equal(differ(page.pixels(), first[1]), null, `种子 ${seed}：撤到头，画面和刚打开的不一样`);
  }
  const { said } = page;
  page.stop();
  return { done, said, hits };
}
