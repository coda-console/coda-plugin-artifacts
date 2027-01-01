// 图片测试台里点选要先下载的那几步（harness-image.mjs 跑，名字都以 pick-get- 开头）：几张小卡长什么样、摆在哪、手机上按不按得到，那一点补没补。
// 下载全在本机（pick-rig.mjs）。认出来的圈对不对不归这几步：补上了的样子是手上有了圈，或者说没认出来。
import assert from 'node:assert/strict';

const CARD = '.im-dl:not([hidden])';

export const pickGetSteps = ({ opened, DESK, PW, PH, pick, run, until, sleep, shot, layered, visit, settled, onPage, bar, click, each, has, press, stroke, line, said, IOS, width, height }) => {
  const u = (x, y) => [Math.round(x * PW), Math.round(y * PH)];
  const RING = `${DESK}.ring`;
  const kind = async () => (await each(CARD, '(node) => node.dataset.state'))[0] ?? null;
  const words = async () => (await each(CARD))[0] ?? '';
  const card = (want) => until(`小卡是「${want}」`, async () => (await kind()) === want);
  const gone = () => until('小卡收掉了', async () => !(await has(CARD)));
  const bottom = async () => (await each('.ca-chrome .cc-bar [data-id]', '(node) => node.textContent.trim()')).join('｜');
  const hint = () => each('.ca-chrome .cc-hint:not([hidden])').then((all) => all.join());
  /** iPhone 上底下换一条，画面跟着滑：连着二十帧不动才算停稳。 */
  const still = () => run(`new Promise((done) => { let last = '', same = 0; const look = () => { const { x, y, zoom } = ${DESK}.camera.get(), now = [x, y, zoom].join(); same = now === last ? same + 1 : 0; last = now; if (same < 20) requestAnimationFrame(look); else done(null); }; look(); })`);
  async function enter() {
    await visit((await layered()).name);
    await settled();
    await bar('area');
    await until('拿着圈', () => run(`${DESK}.hand.get().tool === 'area'`));
    await still();
  }
  const tap = async (point) => press(...await onPage(point));
  const release = async () => run(`(${DESK}.hold({}), null)`);
  /** 等着的那一点有了下文：手上有了圈，或者说没认出来。 */
  const answered = () => until('那一点补做了', async () => (await run(`!${RING}.asking() && !${RING}.busy()`)) && ((await run(`${RING}.ring() !== null`)) || /没认出来/.test(await hint())));
  const drawn = () => run('new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(() => done(null))))');

  /** 小卡和它的按钮都在画面里，没压着底边，按得到；手机上每颗够高。`p` 是它贴着的那一点。 */
  async function placed(p = null) {
    await drawn();
    const it = await run(`(() => {
      const box = (node) => { const { left, top, right, bottom } = node.getBoundingClientRect(); return { left, top, right, bottom }; };
      const card = document.querySelector('${CARD}'), bars = [...document.querySelectorAll('.ca-chrome .cc-bar, .ca-chrome [data-id="undo"], .ca-chrome [data-id="redo"]')].filter((node) => node.getClientRects().length > 0).map(box);
      return { card: box(card), bars, buttons: [...card.querySelectorAll('button')].map((node) => { const at = box(node), top = document.elementFromPoint((at.left + at.right) / 2, (at.top + at.bottom) / 2); return { ...at, id: node.dataset.id, hit: node.contains(top) }; }) };
    })()`);
    const { card: { left, top, right, bottom: low } } = it;
    assert.ok(left >= 0 && top >= 0 && right <= width && low <= height, `小卡出了画面：${JSON.stringify(it.card)}`);
    for (const one of it.bars) assert.ok(one.right <= left || one.left >= right || one.bottom <= top || one.top >= low, `压着底边：${JSON.stringify([it.card, one])}`);
    for (const { id, hit, ...at } of it.buttons) {
      assert.ok(hit, `「${id}」被盖住了`);
      if (IOS) assert.ok(at.bottom - at.top >= 40, `「${id}」才 ${at.bottom - at.top} 高`);
    }
    if (p) {
      const [x, y] = await onPage(p);
      assert.ok(x >= left && x <= right, `小卡没对着那一点：${x} 不在 ${left}～${right}`);
      assert.ok(Math.min(Math.abs(top - y), Math.abs(low - y)) <= 24, `小卡离那一点太远：${JSON.stringify([y, top, low])}`);
    }
    return it.card;
  }
  const half = { send: 23.6e6, hold: true };
  const step = (id, title, walk) => ({ id: `pick-get-${id}`, title, run: walk });

  return [
    step('first', '没下过：点一下，小卡贴着那一点；下载，进度跟着走；下好了当场补上那一点', async () => {
      await pick.reset([[half]]);
      await enter();
      assert.equal(await has(CARD), false);
      assert.match(await bottom(), /点一样东西，或拖出一个框/);
      const spot = u(0.4, 0.4);
      await tap(spot);
      await card('absent');
      assert.equal(await words(), '点一下选中一整样要先下载 60 MB，只下一次。不下也能拖框，再拖边改形状。下载');
      await placed(spot);
      await shot('点选-没下过');
      const near = await placed(spot);
      await run(`(${DESK}.camera.zoomTo(1, [${width / 2}, ${height / 2}]), ${DESK}.camera.center([${u(0.42, 0.42)}]), null)`);
      await drawn();
      assert.notDeepEqual(await placed(), near, '画面动了，小卡跟着走');
      await run(`(${DESK}.camera.fit(), null)`);
      await still();
      await click(`${CARD} [data-id="pick-start"]`);
      await card('loading');
      await until('下了 23 MB', async () => (await words()).includes('23 / 60 MB'));
      const [wide] = await each(`${CARD} .im-dl-bar i`, '(node) => node.offsetWidth / node.parentElement.offsetWidth');
      assert.ok(Math.abs(wide - 23 / 59.5) < 0.02, `进度条 ${wide}`);
      await placed(spot);
      await shot('点选-正在下');
      (await pick.held()).finish();
      await gone();
      await answered();
      assert.doesNotMatch((await said()).join(), /下载|下好/);
      await release();
    }),
    step('edges', '点在四个角上：小卡都不出画面、不压底边', async () => {
      await pick.reset();
      await enter();
      for (const spot of [u(0.02, 0.02), u(0.98, 0.03), u(0.03, 0.97), u(0.97, 0.98)]) {
        await tap(spot);
        await card('absent');
        await placed();
        await sleep(IOS ? 350 : 600); // 两下隔开，不算双击
      }
      await release();
      await gone();
      await bar('area');
      await until('拿着圈', () => run(`${DESK}.hand.get().tool === 'area'`));
      await until('放下不算「先不下」', async () => /点一样东西/.test(await bottom()));
      await release();
    }),
    step('no', '叉掉：点一下就是圆，底边多一颗「下载点选」；按了它，小卡摆在底边上面，按别处收掉', async () => {
      await pick.reset([[half]]);
      await enter();
      await tap(u(0.4, 0.4));
      await card('absent');
      await click(`${CARD} [data-id="pick-close"]`);
      await gone();
      const free = /拖出一个框｜下载点选/;
      await until('底边换了', async () => free.test(await bottom()));
      assert.doesNotMatch(await bottom(), /点一样东西/);
      await shot('点选-说过先不下');
      const get = '.ca-chrome .cc-bar [data-id="get"]';
      await click(get);
      await card('absent');
      const { bottom: low } = await placed();
      const top = Math.min(...await each('.ca-chrome .cc-bar, .ca-chrome [data-id="undo"]', '(node) => node.getBoundingClientRect().top || 1e9'));
      assert.ok(top - low < 40, `离底边 ${top - low}`);
      await shot('点选-从底边来');
      if (IOS) await click(`${CARD} [data-id="pick-close"]`);
      else assert.equal(await run(`${DESK}.ring && (document.activeElement ?? document.body).dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })), document.querySelector('${CARD}') === null`), true, 'Esc 收小卡');
      await gone();
      assert.equal(await run(`${DESK}.hand.get().tool`), 'area', 'Esc 只收小卡');
      await click(get);
      await card('absent');
      await tap(u(0.4, 0.4));
      await gone();
      await until('当场一个圆', () => run(`!${RING}.busy() && (${RING}.ring()?.size ?? 0) > 0`));
      await release();
    }),
    step('side', '正在下的时候去拖框：缩到角上，那一点不补；又点一下，小卡回到那处；从角上叉掉，整件事停', async () => {
      await pick.reset([[half, half]]);
      await enter();
      await tap(u(0.4, 0.4));
      await click(`${CARD} [data-id="pick-start"]`);
      await until('下了 23 MB', async () => (await words()).includes('23 / 60 MB'));
      const [from, to] = [await onPage(u(0.3, 0.3)), await onPage(u(0.6, 0.6))];
      await stroke(line(from, to));
      await card('side');
      assert.equal(await words(), '下载 23 / 60 MB');
      await until('框在手上', () => run(`!${RING}.busy() && ${RING}.ring() !== null`));
      await placed();
      await shot('点选-缩在角上');
      const box = await run(`${RING}.ring().size`);
      await sleep(600);
      const again = u(0.7, 0.72);
      await tap(again);
      await card('loading');
      await placed(again);
      assert.equal(await run(`${RING}.ring().size`), box, '等着的时候圈不动');
      await release();
      await card('side');
      await click(`${CARD} [data-id="pick-close"]`);
      await gone();
      await until('真的停了', async () => (await pick.now()).state === 'absent');
      assert.equal(await hint(), '');
    }),
    step('fail', '没下下来：说为什么；再试、Mac 上自己挑文件都行，交对的划掉，不对的说是哪个，齐了就补上', async () => {
      await pick.reset([[{ status: 404 }, { status: 404 }]]);
      await enter();
      const spot = u(0.4, 0.4);
      await tap(spot);
      await click(`${CARD} [data-id="pick-start"]`);
      await card('failed');
      assert.match(await words(), /没下下来服务器没给这个文件/);
      assert.equal(await has(`${CARD} [data-id="pick-files"]`), !IOS);
      await placed(spot);
      await shot('点选-没下下来');
      if (!IOS) {
        await click(`${CARD} [data-id="pick-files"]`);
        await card('files');
        await placed(spot);
        assert.deepEqual(await each(`${CARD} li`), ['mobile_sam_image_encoder.onnx28 MB', 'sam_mask_decoder_multi.onnx16 MB', 'ort-wasm-simd-threaded.wasm15 MB']);
        await shot('点选-自己挑文件');
        // 点名字：叫 Coda 在浏览器里打开那个文件的地址。
        opened.length = 0;
        await click(`${CARD} [data-id="pick-get"]`);
        await until('叫去开了', () => opened.length > 0);
        assert.deepEqual(opened, [pick.files[0].urls[0]]);
        await card('files');
        /** 像人在系统的窗口里挑的：几份一起。`wrong` 是一样大、内容不对。 */
        const give = (...which) => run(`(async () => {
          const [input, all] = [document.querySelector('input[type="file"][multiple]'), new DataTransfer()];
          for (const { name, size, text } of ${JSON.stringify(which.map(([index, wrong]) => ({ name: wrong ?? pick.files[index].name, size: pick.files[index].size, text: wrong ? 'x' : `点选 ${index} ` })))}) {
            const seed = new TextEncoder().encode(text), bytes = new Uint8Array(size);
            bytes.set(seed.subarray(0, size));
            for (let n = seed.length; n < size; n *= 2) bytes.copyWithin(n, 0, Math.min(n, size - n));
            all.items.add(new File([bytes], name));
          }
          input.files = all.files;
          input.dispatchEvent(new Event('change', { bubbles: true }));
          return null;
        })()`);
        await run(`(() => { const make = HTMLInputElement.prototype.click; HTMLInputElement.prototype.click = function () { if (this.type !== 'file') make.call(this); }; return null; })()`); // 系统的窗口走查开不了
        await click(`${CARD} [data-id="pick-choose"]`);
        await give([0], [1, '另一个.onnx']);
        await until('收完', async () => /这不是要的文件：另一个\.onnx/.test(await words()) && !(await each(`${CARD} [data-main]`, '(node) => node.disabled'))[0]);
        await until('头一份划掉', async () => JSON.stringify(await each(`${CARD} li`, '(node) => node.hasAttribute("data-done")')) === '[true,false,false]');
        await placed(spot);
        await shot('点选-挑了两份');
        await give([1], [2]);
      } else await click(`${CARD} [data-id="pick-start"]`).then(() => card('failed')).then(() => click(`${CARD} [data-id="pick-start"]`));
      await until('收掉、补上', async () => !(await has(CARD)), 20_000);
      await answered();
      await release();
    }),
    step('two', '别的页面正在下时打开：什么都不出，点了才出「正在下载」；那边停了，换回头一张，一句话不弹', async () => {
      await pick.reset([[half]]);
      await pick.post('start');
      await pick.held();
      await enter();
      await sleep(300);
      assert.equal(await has(CARD), false);
      await said(true);
      await tap(u(0.4, 0.4));
      await card('loading');
      await pick.post('stop');
      await card('absent');
      await placed(u(0.4, 0.4));
      assert.deepEqual((await said()).filter((one) => /下|停/.test(one)), []);
      assert.match(await bottom(), /点一样东西/, '不算「先不下」');
      await click(`${CARD} [data-id="pick-start"]`);
      await gone();
      await answered();
      await release();
    }),
  ];
};
