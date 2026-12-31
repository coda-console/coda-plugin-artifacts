// 图片测试台里「小图只露一块」那几步（harness-image.mjs 跑，名字都以 piece- 开头）：换好背景的一张，点、拖、放大、说一句。样本全是画出来的：一个看得出边的主体、一块背景、一张蒙版。
import assert from 'node:assert/strict';
import { readFile, writeFile } from 'node:fs/promises';
import { greyPng } from '../vendor/open-artifacts/packages/image-editor/src/area-png.ts';
import { decodePng } from '../vendor/open-artifacts/packages/image-editor/src/png.ts';

const [W, H] = [1600, 1200], K = 4;
/** 主体：一个头、一副肩膀，画布上的。背景要挖空的就是它。 */
const inBody = (x, y) => Math.hypot((x - 800) / 170, (y - 440) / 210) < 1 || Math.hypot((x - 800) / 430, (y - 1250) / 560) < 1;
const [ON_BODY, ON_BACK] = [[800, 900], [250, 300]];

export const pieceSteps = ({ DESK, plugin, SESSION, run, until, sleep, shot, visit, settled, paintedFile, onPage, onPaper, tapPaper, stored, click, stroke, line, each, say, pins, store, tool, said, at, png, IOS, width, height }) => {
  let made = 0;
  /** 换好背景的一张：背景比画布大一成（`box` 可以另给），照片里的主体露着。回答 { name, id }，页面开着它。 */
  async function swapped(box = { at: [-80, -60], size: [1760, 1320] }, back = {}) {
    const name = `换背景-${made += 1}.png`, photo = new Uint8Array(W * H * 4), mask = new Uint8Array((W / K) * (H / K));
    for (let y = 0, i = 0; y < H; y += 1) for (let x = 0; x < W; x += 1, i += 4) photo.set(inBody(x, y) ? [206, 92 + (((x >> 4) + (y >> 4)) & 1) * 30, 70, 255] : [120, 130 + (y >> 5), 140, 255], i);
    for (let y = 0; y < H / K; y += 1) for (let x = 0; x < W / K; x += 1) mask[y * (W / K) + x] = inBody((x + 0.5) * K, (y + 0.5) * K) ? 255 : 0;
    const id = await paintedFile(name, { w: W, h: H, data: photo });
    const [w, h] = [880, 660], sky = new Uint8Array(w * h * 4);
    for (let y = 0, i = 0; y < h; y += 1) for (let x = 0; x < w; x += 1, i += 4) sky.set(y > 420 + 30 * Math.sin(x / 60) ? [70, 140 + ((x >> 3) & 1) * 14, 84, 255] : [96 + (y >> 2), 168 + (y >> 4), 226, 255], i);
    await writeFile(at('背景.png'), png({ w, h, data: sky }));
    await visit(name);
    const bytes = Buffer.from(await greyPng({ at: [0, 0], w: W / K, h: H / K, data: mask }, [0, 0, W / K, H / K])).toString('base64');
    const px = await run(`${DESK}.layers.upload(new Blob([Uint8Array.from(atob('${bytes}'), (one) => one.charCodeAt(0))]), { as: 'mask' }).then(({ key }) => key)`);
    const wrote = await tool('write', { file: name, writes: [{ op: 'set', path: 'layers/back', data: { kind: 'picture', name: '背景', src: '背景.png', ...box, area: { type: 'pixels', px, of: [W / K, H / K], box: [0, 0, W, H], invert: true, feather: 2 }, ...back } }] });
    assert.equal(wrote.written, true, JSON.stringify(wrote));
    await until('背景到了', () => run(`Boolean(${DESK}.layer('back'))`));
    await settled();
    return { name, id };
  }
  const picked = () => run(`${DESK}.hand.get().picked?.id ?? null`);
  const done = async () => { await until('写成了', () => run(`${DESK}.layers.caughtUp()`)); await settled(); };
  const boxOf = () => run(`${DESK}.sight.box(${DESK}.docs(), 'back')`);
  /** 屏幕上画布的一点是什么颜色。 */
  const colorAt = async (point) => {
    const [x, y] = await onPage(point);
    return run(`(() => { const c = document.querySelector('.im-canvas'), box = c.getBoundingClientRect(), k = c.width / box.width; return [...c.getContext('2d').getImageData(Math.round((${x} - box.x) * k), Math.round((${y} - box.y) * k), 1, 1).data].slice(0, 3); })()`);
  };
  const near = (a, b, slack, why) => a.forEach((one, i) => assert.ok(Math.abs(one - b[i]) <= slack, `${why}：${a} 该是 ${b}`));
  const [BODY, SKY] = [(c) => c[0] > 180 && c[1] < 140, (c) => c[2] > 200 && c[0] < 200];
  /** 页面不缩的那一档整张拼出来，和写进文件的一个字节不差。 */
  async function onFile(name, id, why) {
    await plugin.buffer.flush(id);
    const { w, h, data } = await decodePng(await readFile(at(name)));
    const got = Buffer.from(await until(`${why}：料到齐`, () => run(`(() => {
      ${DESK}.pieces.want(1, [[0, 0], [1, 0], [0, 1], [1, 1]]);
      const back = ${DESK}.layer('back');
      ${DESK}.pieces.of(1, back);
      if (!${DESK}.layers.caughtUp() || !${DESK}.pieces.fresh(1, back)) return null;
      const all = ${DESK}.stage.look(1, 0, 0, ${w}, ${h});
      if (!all) return null;
      let out = '';
      for (let i = 0; i < all.length; i += 32768) out += String.fromCharCode(...all.subarray(i, i + 32768));
      return btoa(out);
    })()`), 20_000), 'base64');
    let off = 0;
    for (let i = 0; i < data.length; i += 1) off += got[i] !== data[i];
    assert.deepEqual([got.length, off], [data.length, 0], `${why}：有 ${off} 个数不一样`);
  }

  return [
    {
      id: 'piece-pick', title: '换好背景的一张：点人像选中的是照片，点背景选中的是背景；背景描的是整张的框；存出来的和画面逐点一样',
      async run() {
        const { name, id } = await swapped();
        assert.ok(BODY(await colorAt(ON_BODY)) && SKY(await colorAt(ON_BACK)), [await colorAt(ON_BODY), await colorAt(ON_BACK)].join('；'));
        await tapPaper(ON_BODY);
        await until('选中照片', async () => (await picked()) === 'photo');
        await until('选中条', async () => (await each('.ca-chrome .cc-pop button')).length > 0);
        await shot('换背景-点人像');
        await sleep(600); // 两下隔开，不算双击
        await tapPaper(ON_BACK);
        await until('选中背景', async () => (await picked()) === 'back');
        const corners = await until('四个角画出来', async () => { const all = await each('.im-grab', '(node) => { const { x, y, width, height } = node.getBoundingClientRect(); return [x + width / 2, y + height / 2]; }'); return all.length === 4 && all; });
        const box = await boxOf();
        assert.deepEqual(box, [-80, -60, 1680, 1260]);
        near(corners[0], await onPage([box[0], box[1]]), 2, '左上角');
        near(corners[2], await onPage([box[2], box[3]]), 2, '右下角');
        const buttons = await each('.ca-chrome .cc-pop button');
        assert.ok(!buttons.some((words) => words.includes('回到整张')), buttons.join());
        await shot('换背景-点背景');
        await onFile(name, id, '换好背景');
      },
    },
    {
      id: 'piece-drag', title: '拖背景的角、挪背景：洞留在人像上，不跟着走；撤销、重做都对；存出来的一样',
      async run() {
        const { name, id } = await swapped({ at: [80, 60], size: [1440, 1080] });
        await tapPaper(ON_BACK);
        await until('选中背景', async () => (await picked()) === 'back');
        const first = await stored(id);
        const pull = async (from, to) => { const [a, b] = [await onPage(from), await onPage(to)]; await stroke(line(a, b)); await done(); };
        await pull([1520, 1140], [1320, 990]);
        const small = (await stored(id)).back;
        near([...small.at, ...small.size], [80, 60, 1240, 930], 12, '右下角往里拉，左上角钉着');
        assert.deepEqual(small.area, first.back.area, '圈没动');
        assert.ok(BODY(await colorAt(ON_BODY)), '人像还在洞里');
        await pull([250, 300], [350, 360]);
        const moved = (await stored(id)).back;
        near(moved.at, [180, 120], 12, '挪了');
        assert.ok(BODY(await colorAt(ON_BODY)));
        assert.equal(await picked(), 'back');
        await shot('换背景-拖过');
        await onFile(name, id, '拖过以后');
        for (const [how, want] of [['undo', small], ['undo', first.back], ['redo', small]]) {
          await run(`(${DESK}.${how}(), null)`);
          await done();
          assert.deepEqual((await stored(id)).back, want, how);
        }
        await onFile(name, id, '撤了又重做');
      },
    },
    {
      id: 'piece-close', title: '放大到 100% 看主体的边；挪着看一圈，画面一直是满的，和存出来的一样',
      async run() {
        const { name, id } = await swapped();
        const look = async (point) => { await run(`(${DESK}.camera.zoomTo(1, [${width / 2}, ${height / 2}]), ${DESK}.camera.center([${point}]), null)`); await settled(); };
        for (const [where, point] of [['头边上', [970, 440]], ['肩膀上', [500, 900]], ['右下角', [1500, 1100]], ['左上角', [100, 100]]]) {
          await look(point);
          const seen = await colorAt(point);
          assert.ok(BODY(seen) || SKY(seen) || seen[1] > seen[0], `${where} ${seen}`);
          if (where === '头边上') await shot('换背景-放大看边');
        }
        await onFile(name, id, '挪过一圈');
      },
    },
    {
      id: 'piece-large', title: '背景画得很大（6000×4500）：细的那一档从来没去要过，一句话没弹；放大看、拖角都画得出来，拖角不缩回去',
      async run() {
        await swapped({ at: [-2200, -1650], size: [6000, 4500] });
        await run(`(() => { const { layers } = ${DESK}, { made } = layers; window.__asked = []; layers.made = (body, ...more) => { if (body.do === 'scale') window.__asked.push([body.n, ...body.size]); return made(body, ...more); }; return null; })()`);
        await said(true);
        await run(`(${DESK}.camera.zoomTo(1, [${width / 2}, ${height / 2}]), ${DESK}.camera.center([970, 440]), null)`);
        await settled();
        assert.ok(SKY(await colorAt([1060, 300])), String(await colorAt([1060, 300])));
        await shot('换背景-很大的放大看');
        const was = await run(`${DESK}.layer('back').size`);
        await run(`(${DESK}.hold({ picked: { id: 'back', p: null } }), null)`);
        await run(`(async () => { for (let i = 1; i < 12; i += 1) { ${DESK}.attempt('back', { size: [6000 + i * 30, 4500 + Math.round(i * 22.5)] }, true); await new Promise((next) => requestAnimationFrame(next)); } ${DESK}.land(); return null; })()`);
        await done();
        const now = await run(`${DESK}.layer('back').size`);
        assert.ok(now[0] > was[0] && now[1] > was[1], `${was} → ${now}`);
        const asked = await run('window.__asked');
        assert.ok(asked.length > 0 && asked.every(([n]) => n > 1), JSON.stringify(asked));
        assert.ok(asked.length <= 4, `拖了十一帧，要了 ${asked.length} 回`);
        assert.deepEqual(await each('.ca-chrome .cc-hint'), []);
      },
    },
    {
      id: 'piece-remark', title: '背景上写一条、人像上写一条：各归各的；图钉落在露着的地方，背景挪了、那一点进了洞里，图钉让到洞外面',
      async run() {
        const { id } = await swapped();
        await tapPaper(ON_BACK);
        const one = await say('天再蓝一点');
        assert.equal(one.anchor.layer, 'back');
        await run(`(${store}.setActive(null), null)`);
        await sleep(600);
        await tapPaper(ON_BODY);
        const two = await say('人往左一点');
        assert.equal(two.anchor.layer, 'photo');
        await run(`(${store}.setActive(null), null)`);
        const where = async () => Promise.all((await until('两颗标记', async () => { const all = await pins(); return all.length === 2 && all; })).map((at) => onPaper(at)));
        const holed = ([x, y]) => inBody(x, y);
        assert.deepEqual((await where()).map(holed).sort(), [false, true]);
        await shot('换背景-两条批注');
        // 说的那一点挪到人像背后。
        const { p } = one.anchor, back = (await stored(id)).back;
        const to = [ON_BODY[0] - (p[0] * back.size[0]) / back.of[0], ON_BODY[1] - (p[1] * back.size[1]) / back.of[1]].map(Math.round);
        await run(`(${DESK}.act({ do: 'set', layer: 'back', set: { at: [${to}], size: [2400, 1800] } }), null)`);
        await done();
        assert.deepEqual((await where()).map(holed).sort(), [false, true], '背景那颗让到露着的地方，人像那颗不动');
        await plugin.buffer.flush(id);
      },
    },
    {
      id: 'piece-mend', title: '背景露出来的边，人自己改：改圈时背景先收起来、照片整张显着；边线往外拉一道，完成是一步，撤得回去；取消什么都不留；羽化拨得到',
      async run() {
        const { name, id } = await swapped();
        const RING = `${DESK}.ring`, was = (await stored(id)).back, SPOT = [1040, 440]; // 头右边、背景盖着的一处
        const calm = async () => { await until('算完了', () => run(`!${RING}.busy() && ${RING}.tugging() === null && !${RING}.asking()`)); await settled(); };
        /** iPhone 上底下换一条，画面跟着滑一下：连着二十帧不动才算停稳。 */
        const still = () => run(`new Promise((done) => { let last = '', same = 0; const look = () => { const { x, y, zoom } = ${DESK}.camera.get(), now = [x, y, zoom].join(); same = now === last ? same + 1 : 0; last = now; if (same < 20) requestAnimationFrame(look); else done(null); }; look(); })`);
        const take = async () => {
          await run(`(${DESK}.hold({ picked: { id: 'back', p: null } }), null)`);
          await until('选中条', async () => (await each('.ca-chrome .cc-pop [data-id="mend"]')).length > 0);
          await click('.ca-chrome .cc-pop [data-id="mend"]');
          await until('圈在手上', () => run(`${RING}.mend.now()?.layer === 'back' && ${RING}.ring() !== null`));
          await calm();
          await still();
        };
        const outward = async () => { const [a, b] = [await onPage([970, 440]), await onPage([1130, 450])]; await stroke(line(a, b)); await calm(); };
        const free = () => until('放下了', () => run(`${DESK}.hand.get().tool === null && ${RING}.mend.now() === null`)).then(still);
        assert.ok(SKY(await colorAt(SPOT)));
        await take();
        const plain = await colorAt(SPOT);
        assert.ok(!SKY(plain), `背景该收起来：${plain}`);
        assert.equal(await run(`${RING}.ring().invert`), false, '手上拿的是主体那一块');
        await shot('换背景-改圈');
        const size = await run(`${RING}.ring().size`);
        await outward();
        assert.ok(await run(`${RING}.ring().size`) > size, '往外拉，露着的照片多了');
        assert.deepEqual((await stored(id)).back, was, '没按完成就写了');
        await shot('换背景-改圈拖过');
        await click('.ca-chrome button', '取消');
        await free();
        await settled();
        assert.deepEqual((await stored(id)).back, was);
        assert.ok(SKY(await colorAt(SPOT)));
        await take();
        await outward();
        await click('.ca-chrome button', '完成');
        const now = await until('写回去了', async () => { const { back } = await stored(id); return back.area.px !== was.area.px && back; });
        await free();
        await done();
        assert.deepEqual([now.area.invert, now.area.feather, now.area.about, now.at, now.size], [true, 2, was.area.about, was.at, was.size]);
        near(await colorAt(SPOT), plain, 2, '拉出去的那一道露着照片');
        await shot('换背景-改好了');
        await onFile(name, id, '改过圈');
        await run(`(${DESK}.undo(), null)`);
        await done();
        assert.deepEqual((await stored(id)).back, was);
        await run(`(${DESK}.act({ do: 'set', layer: 'back', set: { 'area.feather': 12 } }), null)`);
        await done();
        await onFile(name, id, '羽化拨大');
      },
    },
  ];
};
