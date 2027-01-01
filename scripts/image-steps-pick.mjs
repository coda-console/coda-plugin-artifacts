// 图片测试台里「点一下就圈上」那几步（harness-image.mjs 跑，名字都以 pick- 开头，下载那几步除外）：真的模块、真的后台线程，认东西的进程是假的（pick-fake.mjs，照颜色连成一片）。
import assert from 'node:assert/strict';

/** 只有点名才跑，慢；`AREA_SLOW=4` 是主线程慢几倍（Chrome）。 */
const [SPEED, SLOW] = [process.argv.some((one) => /^--only=.*pick-speed/.test(one)), Number(process.env.AREA_SLOW ?? 0)];
const [W, H] = [1600, 1200];
/** 照片上的几样东西，照片坐标：一个身子，里面一只浅色的耳朵；远处一颗球。 */
const SHAPES = {
  body: '(x, y) => Math.hypot((x - 640) / 380, (y - 680) / 320) < 1',
  ear: '(x, y) => Math.hypot(x - 500, y - 540) < 90',
  ball: '(x, y) => Math.hypot(x - 1310, y - 330) < 130',
};
const [body, ear, ball] = Object.values(SHAPES).map((one) => eval(one));
const [BODY, EAR, BALL, NONE] = [[780, 760], [500, 540], [1310, 330], [1250, 900]];

export const pickSteps = ({ DESK, SESSION, plugin, pick, fake, run, until, sleep, shot, visit, settled, paintedFile, onPage, stored, bar, click, each, has, press, stroke, line, said, page, IOS }) => {
  const RING = `${DESK}.ring`, NEXT = IOS ? '.cc-beside' : '.cc-pop';
  let made = 0;
  const painted = (() => {
    const data = new Uint8Array(W * H * 4);
    for (let y = 0, i = 0; y < H; y += 1) for (let x = 0; x < W; x += 1, i += 4) data.set(ear(x, y) ? [240, 226, 200, 255] : body(x, y) ? [206, 112, 50, 255] : ball(x, y) ? [190, 40, 60, 255] : [70, 110 + (y >> 6), 120, 255], i);
    return { w: W, h: H, data };
  })();
  const CARD = '.im-dl:not([hidden])';
  const calm = () => until('算完了', () => run(`!${RING}.busy() && ${RING}.tugging() === null && !${RING}.asking()`));
  /** iPhone 上底下换一条，画面跟着滑：连着二十帧不动才算停稳。 */
  const still = () => run(`new Promise((done) => { let last = '', same = 0; const look = () => { const { x, y, zoom } = ${DESK}.camera.get(), now = [x, y, zoom].join(); same = now === last ? same + 1 : 0; last = now; if (same < 20) requestAnimationFrame(look); else done(null); }; look(); })`);
  const hint = () => each('.ca-chrome .cc-hint:not([hidden])').then((all) => all.join());
  const spoken = (what) => until(`说「${what}」`, async () => (await said()).includes(what));
  const quiet = () => until('那一句收了', async () => (await hint()) === '', 15_000);
  const words = (label) => click('.ca-chrome .cc-bar button', label);
  const tap = async (point) => press(...await onPage(point));
  const ringed = () => run(`${RING}.ring() !== null`);
  /** 问的是哪一处：屏幕换过来的有零头，抹掉。 */
  const sent = ({ points: { on, not }, every }) => ({ points: { on: on.map((at) => at.map(Math.round)), not }, every });
  const count = () => fake.heard.filter(({ points }) => points).length;
  /**
   * 手上这一圈和该是的那一块差多少：露着的照片上每隔 `step` 个点问一处，离边太近的不问。`want` 是照片坐标上的一句判断。
   * 回答 [该在里面的不在, 不该在里面的在, 对上了几处在里面的]。
   */
  const off = (want, step = 12) => run(`(() => {
    const { body, ear, ball } = { ${Object.entries(SHAPES).map(([name, of]) => `${name}: ${of}`).join(', ')} }, want = ${want};
    const D = ${DESK}, G = ${RING}.ground(), { mask, invert } = ${RING}.ring(), { w, h } = D.plane(), out = [0, 0, 0];
    for (let y = 2; y < h; y += ${step}) for (let x = 2; x < w; x += ${step}) {
      const at = G.photo([x, y]);
      if (!at) continue;
      const it = want(...at);
      if ([[-7, 0], [7, 0], [0, -7], [0, 7]].some(([a, b]) => want(at[0] + a, at[1] + b) !== it)) continue;
      const [i, j] = G.toCells([x, y]).map(Math.floor), [u, v] = [i - mask.at[0], j - mask.at[1]];
      const has = (u >= 0 && v >= 0 && u < mask.w && v < mask.h && mask.data[v * mask.w + u] >= 128) !== Boolean(invert);
      out[has === it ? it ? 2 : 3 : it ? 0 : 1] += 1;
    }
    return out.slice(0, 3);
  })()`);
  async function is(want, what) {
    await calm();
    const [less, more, good] = await off(want);
    assert.ok(less === 0 && more === 0 && good > 20, `${what}：该圈的少了 ${less} 处，多圈了 ${more} 处，对上 ${good} 处`);
  }
  async function enter() {
    await bar('area');
    await until('拿着圈', () => run(`${DESK}.hand.get().tool === 'area'`));
    await still();
  }
  /** 点选下好了（`before` 可以换成别的），开一张新画的，拿起「圈一块」。`frame` 是裁法。 */
  async function start(frame, before = () => pick.ready()) {
    await before();
    fake.heard.length = 0;
    painted.data[4] = made += 1; // 每张都不一样：一样的照片、一样的一点，模块拿记着的答，不再问
    const name = `点一下-${made}.png`, id = await paintedFile(name, painted);
    if (frame) await plugin.buffer.write(id, [{ op: 'set', path: 'frame', data: frame }], { actor: 'agent', session: SESSION });
    await visit(name);
    await enter();
    await said(true);
    return { name, id };
  }
  /** 又点了一下，隔开，不算双击。 */
  const apart = () => sleep(IOS ? 420 : 600);
  const step = (id, title, walk, more = {}) => ({ ...more, id: `pick-${id}`, title: `点一下就圈上：${title}`, async run() {
    try {
      return await walk();
    } finally {
      fake.free();
      await pick.reset(); // 后面的步骤照旧从没下过开始
    }
  } });

  return [
    step('one', '头一下等久了说一句，来了就收；整个身子连耳朵一圈；点别处换过去，撤得回来', async () => {
      const go = fake.hold();
      await start();
      assert.match((await each('.ca-chrome .cc-bar', '(node) => node.textContent')).join(), /点一样东西，或拖出一个框/);
      await until('拿起来就先看一遍', () => fake.heard.length === 1 && fake.heard[0].points === null);
      await tap(BODY);
      await until('点着的地方等着', () => run(`${RING}.asking() !== null && ${RING}.asking() !== false`));
      await until('说了一句', async () => (await hint()) === '头一下要先看一遍照片，稍等');
      await shot('点一下-1-等着');
      assert.equal(await ringed(), false);
      go();
      await until('圈上了', ringed);
      await is('body', '身子连耳朵');
      assert.doesNotMatch(await hint(), /稍等/);
      assert.deepEqual(sent(fake.heard[1]), { points: { on: [BODY], not: [] }, every: false }, '只发这一点');
      await shot('点一下-2-圈上了');
      await apart();
      await tap(BALL);
      await until('换成球', async () => (await off('ball'))[2] > 20 && (await off('ball'))[1] === 0);
      await is('ball', '球');
      await click('.ca-chrome [data-id="undo"]');
      await is('body', '撤回身子');
      await click('.ca-chrome [data-id="redo"]');
      await is('ball', '重做到球');
    }),
    step('fix', '减一块点耳朵只减耳朵，加一块点球把球加进来；点错边的当场说，灯不灭；一步一步撤得回去', async () => {
      await start();
      await tap(BODY);
      await until('圈上了', ringed);
      await is('body', '身子');
      await words('减一块');
      await until('亮着', () => run(`${RING}.mode() === 'sub'`));
      const asked = count();
      await tap(BALL);
      await spoken('这儿本来就不在里面');
      assert.deepEqual([count(), await run(`${RING}.mode()`)], [asked, 'sub'], '不用问，灯不灭');
      await apart();
      await tap(EAR);
      await until('减完自己灭', () => run(`${RING}.mode() === null`));
      await is('(x, y) => body(x, y) && !ear(x, y)', '减掉耳朵');
      assert.deepEqual(sent(fake.heard.at(-1)), { points: { on: [EAR], not: [] }, every: true });
      await shot('点一下-3-减掉耳朵');
      await words('加一块');
      await until('亮着', () => run(`${RING}.mode() === 'add'`));
      await tap(BODY);
      await spoken('这儿已经在里面了');
      await apart();
      await tap(BALL);
      await until('加完自己灭', () => run(`${RING}.mode() === null`));
      await is('(x, y) => ball(x, y) || (body(x, y) && !ear(x, y))', '加上球');
      await shot('点一下-4-加上球');
      await click('.ca-chrome [data-id="undo"]');
      await is('(x, y) => body(x, y) && !ear(x, y)', '撤掉球');
      await click('.ca-chrome [data-id="undo"]');
      await is('body', '撤回耳朵');
    }),
    step('miss', '没认出来：手上没圈放一个圆，有圈的还是原来那块，加减的灯不灭；没做成的说再点一下，再点就成', async () => {
      await start();
      await tap(NONE);
      await until('放了一个圆', ringed);
      await spoken('没认出来，先放个圆，拖边改');
      await calm();
      await shot('点一下-5-没认出来');
      await click('.ca-chrome [data-id="undo"]');
      await until('撤掉圆', async () => !(await ringed()));
      await still();
      await tap(BODY);
      await until('圈上了', ringed);
      await is('body', '身子');
      await apart();
      await tap(NONE);
      await spoken('没认出来，还是原来这一块');
      await is('body', '还是身子');
      await words('加一块');
      await until('亮着', () => run(`${RING}.mode() === 'add'`));
      await tap(NONE);
      await spoken('没认出来，拖个框加进来');
      assert.equal(await run(`${RING}.mode()`), 'add');
      await words('减一块');
      await until('亮着', () => run(`${RING}.mode() === 'sub'`));
      await tap(BODY); // 给的两种都是大半个身子
      await spoken('这儿分不出来，拖个框减掉');
      assert.equal(await run(`${RING}.mode()`), 'sub');
      await is('body', '一格没动');
      await words('减一块');
      await until('灭了', () => run(`${RING}.mode() === null`));
      fake.fail(1);
      await tap(BALL);
      await spoken('这一下没做成，再点一下');
      await is('body', '没做成，圈不动');
      await apart();
      await tap(BALL);
      await is('ball', '再点就成');
    }),
    step('last', '等着的时候又点了别处，只认最后一下；等着的时候拖出一个框，那一下作废，晚到的不动手上的框', async () => {
      const { id } = await start();
      const seen = await run(`(window.__sizes = [], ${DESK}.hand.subscribe(({ ring }) => ring && window.__sizes.push(ring.size)), null)`);
      assert.equal(seen, null);
      let go = fake.hold();
      await tap(BODY);
      await until('等着', () => run(`Boolean(${RING}.asking())`));
      await apart();
      await tap(EAR);
      await apart();
      await tap(BALL);
      await sleep(200);
      go();
      await until('圈上了', ringed);
      await is('ball', '最后那一下');
      await sleep(400);
      assert.equal(new Set(await run('window.__sizes')).size, 1, '闪过别的圈');
      assert.deepEqual((await said()).filter((one) => /没|再点/.test(one)), [], '被顶掉的不说话');
      await apart();
      go = fake.hold();
      await tap([700, 840]); // 换一点：刚才那一点后来算完了，记着呢，不用等
      await until('等着', () => run(`Boolean(${RING}.asking())`));
      await stroke(line(await onPage([1180, 760]), await onPage([1480, 1000])));
      await until('框在手上', () => run(`${RING}.live() !== null`));
      const box = await run(`${RING}.live()`);
      go();
      await sleep(500);
      await calm();
      assert.deepEqual(await run(`${RING}.live()`), box, '晚到的动了手上的框');
      await click(`.ca-chrome ${NEXT} [data-id="spot"]`);
      await until('加上了', async () => Object.keys(await stored(id)).some((one) => one.startsWith('spot-')));
    }),
    step('turn', '裁过、右转、左右翻、歪着的画面上：点在哪一样上就圈哪一样，露在外头的那截收掉', async () => {
      await start({ box: { at: [240, 200], size: [1240, 900], tilt: 5 }, pose: { turn: 1, mirror: true }, pad: [40, 60, 40, 60] });
      /** 照片上的一处现在在平面的哪儿：照每一处问回来。 */
      const seat = ([x, y]) => run(`(() => { const G = ${RING}.ground(), { w, h } = ${DESK}.plane(); let best = null, far = 1e9; for (let j = 0; j < h; j += 4) for (let i = 0; i < w; i += 4) { const at = G.photo([i, j]); if (!at) continue; const d = Math.hypot(at[0] - ${x}, at[1] - ${y}); if (d < far) { far = d; best = [i, j]; } } return far < 6 ? best : null; })()`);
      await tap(await seat(BODY));
      await until('圈上了', ringed);
      await is('body', '身子');
      await shot('点一下-6-裁过转过的');
      await words('减一块');
      await until('亮着', () => run(`${RING}.mode() === 'sub'`));
      await tap(await seat(EAR));
      await until('减完自己灭', () => run(`${RING}.mode() === null`));
      await is('(x, y) => body(x, y) && !ear(x, y)', '减掉耳朵');
      await apart();
      await tap(await seat(BALL));
      await is('ball', '球');
    }),
    step('first', '没下过：点一下出小卡，按下载；下好以后不用再点，刚才那一下自己认出来、画上线', async () => {
      await start(null, () => pick.reset());
      assert.deepEqual(fake.heard, [], '没下好就去看照片了');
      await tap(BODY);
      await click(`${CARD} [data-id="pick-start"]`);
      await until('下好收掉', async () => !(await has(CARD)), 20_000);
      await until('圈上了', ringed);
      await is('body', '刚才点的那一处');
      await until('线画上了', async () => (await each('.im-ring .im-loop', '(node) => node.getAttribute("d") ?? ""')).join().length > 200);
      assert.equal(count(), 1, '只问了一回');
      await shot('点一下-9-下好就圈上');
      await apart();
      await tap(BALL);
      await is('ball', '再点就是认，不出小卡');
    }),
    step('corner', '正在下的那一条缩在角上：看旧版本不压着东西，叉得掉；开着裁剪时收起来（手机上裁竖长的图，会盖住左上角的把手），出来又在', async () => {
      const { name, id } = await start(null, () => pick.reset([[{ send: 23.6e6, hold: true }]]));
      await tap(BODY);
      await click(`${CARD} [data-id="pick-start"]`);
      await until('下了 23 MB', async () => (await each(CARD)).join().includes('23 / 60 MB'));
      await run(`(${DESK}.hold({}), null)`);
      const strip = async (where) => {
        await still();
        const it = await until('角上一条', () => run(`(() => {
          const card = document.querySelector('${CARD}');
          if (card?.dataset.state !== 'side') return null;
          const box = (node) => { const { left, top, right, bottom } = node.getBoundingClientRect(); return [left, top, right, bottom].map(Math.round); }, mine = box(card);
          const over = [...document.querySelectorAll('button, input, .cc-bar, .cc-tr, .cc-tl, .cc-pop, .im-foot, [data-crop-panel]')].filter((node) => !card.contains(node) && node.checkVisibility({ opacityProperty: true, visibilityProperty: true })).map((node) => [node.className + ' ' + node.textContent.trim().slice(0, 20), box(node)])
            .filter(([, [l, t, r, b]]) => r > l && b > t && l < mine[2] && r > mine[0] && t < mine[3] && b > mine[1]);
          const [no] = card.querySelectorAll('button'), at = no.getBoundingClientRect();
          return { mine, over, hit: no.contains(document.elementFromPoint((at.left + at.right) / 2, (at.top + at.bottom) / 2)) };
        })()`));
        await shot(`点一下-角上-${where}`);
        return it;
      };
      const seen = { 平常: await strip('平常') };
      await bar('crop');
      await until('进了裁剪', () => run(`${DESK}.crop.on()`));
      await until('收起来了', async () => !(await has(CARD)));
      await still();
      await shot('点一下-角上-裁剪');
      await run(`(${DESK}.crop.leave(), null)`);
      await until('出来了', () => run(`!${DESK}.crop.on()`));
      seen.出来 = await strip('出来');
      await plugin.buffer.write(id, [{ op: 'set', path: 'layers/warm', data: { kind: 'adjust', name: '暖一点', by: 'agent', place: { in: null, ord: '5' }, adjust: { type: 'tone', light: 0, contrast: 0, warm: 30, saturation: 0 } } }], { actor: 'agent', session: SESSION });
      await until('加上了', () => run(`${DESK}.layer('warm') !== null`));
      await settled();
      const rows = '.ca-chrome [data-layer="name"] .cc-versions button';
      if (IOS) await run('(window.__codaArtifacts.chrome.motion.tapped(), null)');
      await click('.ca-chrome .cc-tl [data-opens="name"]');
      await until('版本列出来', async () => (await each(rows)).length >= 2);
      const listed = await each(rows, '(node) => node.dataset.id');
      await click(`${rows}[data-id="${listed.at(-1)}"]`);
      await until('看着旧版本', () => run(`${DESK}.viewing()`));
      seen.旧版本 = await strip('旧版本');
      const bad = Object.entries(seen).filter(([, { over, hit }]) => over.length > 0 || !hit);
      assert.deepEqual(bad, [], `${name}：角上那一条压着东西`);
      assert.equal((await pick.now()).state, 'loading', '一直在下');
    }),
    step('gone', '下好的文件没了：点一下转成小卡，那一点等着；下好了当场补上，补的是刚才要减的那一处', async () => {
      await start();
      await tap(BODY);
      await until('圈上了', ringed);
      await is('body', '身子');
      await words('减一块');
      await until('亮着', () => run(`${RING}.mode() === 'sub'`));
      await pick.reset();
      await tap(EAR);
      await until('小卡出来', () => has(`${CARD} [data-id="pick-start"]`));
      await shot('点一下-7-文件没了');
      await click(`${CARD} [data-id="pick-start"]`);
      await until('下好收掉', async () => !(await has(CARD)), 20_000);
      await until('减完自己灭', () => run(`${RING}.mode() === null`));
      await is('(x, y) => body(x, y) && !ear(x, y)', '补的是减耳朵');
    }),
    step('say', '「请助手做」来圈的：点一下认出来，存好了回到卡片，说的是那一块；「突出」里有「换个背景」', async () => {
      await start();
      await run(`(${DESK}.hold({}), null)`);
      await quiet();
      await still();
      await bar('ask');
      const ASK = '.ask[data-size=full]';
      await until('卡片开了', () => has(ASK));
      await sleep(400);
      await click(`${ASK} [data-do=circle]`);
      await until('拿着圈', () => run(`${DESK}.hand.get().tool === 'area'`));
      await still();
      await tap(BODY);
      const area = await until('存好了', async () => { const { area } = await run(`(({ area }) => ({ area: area ?? null }))(${DESK}.hand.get())`); return area?.type === 'pixels' && area; });
      assert.match(area.px, /^[0-9a-f]{64}$/);
      await until('卡片回来', () => has(ASK));
      await settled();
      const [swap] = await each(`${ASK} [data-word="focus.swap"]`);
      assert.equal(swap?.trim(), '换个背景');
      await shot('点一下-8-回到请助手做');
    }),
    step('speed', '4096×3072 的一张，边上全是波浪：蒙版到了以后多久画出来、主线程最长卡多久（只报数，不判红）', async () => {
      const [w, h] = [4096, 3072], data = new Uint8Array(w * h * 4), blob = (x, y, cx, cy, r, n) => Math.hypot(x - cx, y - cy) < r * (1 + 0.05 * Math.sin(n * Math.atan2(y - cy, x - cx)));
      for (let y = 0, i = 0; y < h; y += 1) for (let x = 0; x < w; x += 1, i += 4) data.set(blob(x, y, 1200, 1300, 260, 20) ? [240, 226, 200, 255] : blob(x, y, 1600, 1600, 1250, 90) ? [206, 112, 50, 255] : blob(x, y, 3500, 700, 380, 40) ? [190, 40, 60, 255] : [70, 110, 120, 255], i);
      await pick.ready();
      await paintedFile('快慢.png', { w, h, data });
      await visit('快慢.png');
      await enter();
      if (SLOW && page().slow) await page().slow(SLOW);
      return run(`(async () => {
        const D = ${DESK}, R = ${RING}, frame = () => new Promise((done) => requestAnimationFrame(done)), real = Response.prototype.arrayBuffer, realBlob = Response.prototype.blob;
        let came = [], wait = 0, most = 0, last = performance.now(), on = true;
        const mark = (get) => async function () { const out = await get.call(this); if (/\\/matter\\//.test(this.url)) came.push(performance.now()); return out; };
        Response.prototype.arrayBuffer = mark(real); Response.prototype.blob = mark(realBlob);
        const watch = () => { const now = performance.now(); most = Math.max(most, now - last); last = now; if (on) setTimeout(watch, 0); }; watch();
        const out = { 在哪算: R.where(), 圈上: [], 减: [], 加: [], 卡: [] };
        const one = async (name, mode, p) => {
          if (mode) R.light(mode);
          await frame(); came = []; const was = R.ring();
          await R.tap(p, mode);
          while (R.ring() === was || R.busy() || R.asking()) { if (!came.length) { most = 0; last = performance.now(); } await frame(); if (performance.now() - (came[0] ?? performance.now()) > 10000) break; }
          await frame();
          out[name].push(Math.round(performance.now() - came[0])); out.卡.push(Math.round(most));
          await new Promise((done) => setTimeout(done, 200));
        };
        for (let n = 0; n < ${SLOW ? 3 : 5}; n += 1) {
          await one('圈上', null, [1700 + n * 40, 1900]); await one('减', 'sub', [1200 + n * 10, 1300]); await one('加', 'add', [3500 + n * 10, 700]);
          R.clear(); await frame();
        }
        on = false; Response.prototype.arrayBuffer = real; Response.prototype.blob = realBlob;
        return JSON.stringify(out);
      })()`);
    }, { skip: !SPEED }),
  ];
};
