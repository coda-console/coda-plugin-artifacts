// 图片测试台里裁剪那几步（harness-image.mjs 跑，名字都以 crop- 开头）：真的模块、真的算图进程。
import assert from 'node:assert/strict';
import { photo, wall } from '../test/support/leaning.mjs';

export const cropSteps = ({ DESK, PW, PH, plugin, SESSION, run, until, shot, layered, visit, settled, patchOf, onPage, stored, bar, click, stroke, line, has, each, press, page, blankFile, paintedFile, said, hintSeen, told, IOS, WEBKIT }) => {
  const u = (x, y) => [Math.round(x * PW), Math.round(y * PH)];
  /** 别处写下的裁法（助手、另一台设备）。`null` 是还原。 */
  const cut = (id, data) => plugin.buffer.write(id, [data ? { op: 'set', path: 'frame', data } : { op: 'delete', path: 'frame' }], { actor: 'agent', session: SESSION });
  /** 眼前那张画布上，页面坐标的一点什么颜色。 */
  const colorAt = async ([x, y]) => run(`(() => { const c = document.querySelector('.im-canvas'), box = c.getBoundingClientRect(), k = c.width / box.width; return [...c.getContext('2d').getImageData(Math.round((${x} - box.x) * k), Math.round((${y} - box.y) * k), 1, 1).data]; })()`);
  const plane = () => run(`(() => { const { w, h } = ${DESK}.plane(); return [w, h]; })()`);
  const crop = (what) => run(`(${DESK}.crop.${what})`);
  const frameOf = async (id) => (await stored(id)).frame ?? null;
  /** 框此刻在页面的哪儿。 */
  const frameAt = () => run(`(() => { const { x, y } = document.querySelector('.im-stage').getBoundingClientRect(), [l, t, r, b] = ${DESK}.camera.boxToScreen(${DESK}.crop.rect()); return [x + l, y + t, x + r, y + b]; })()`);
  /**
   * 镜头滑到头、底边那一条排好了、画面画好了。数的是画了几帧：框、那一条、窗口都连着四帧没动才算停稳。
   * 连看两眼一样不作数：刚按下去的头一帧，什么都还没开始动。
   */
  async function still() {
    await until('停稳了', () => run(`(async () => {
      const look = () => {
        const { x, y } = document.querySelector('.im-stage').getBoundingClientRect(), bar = document.querySelector('.ca-chrome .cc-bar');
        const spots = [...bar?.querySelectorAll('button') ?? []].filter((one) => one.getClientRects().length).map((one) => [one.dataset.id, one.getBoundingClientRect().x]);
        return JSON.stringify([innerWidth, x, y, ${DESK}.camera.boxToScreen(${DESK}.crop.rect()), spots]);
      };
      const was = look();
      for (let k = 0; k < 4; k += 1) {
        await new Promise((next) => requestAnimationFrame(next));
        if (look() !== was) return false;
      }
      return true;
    })()`));
    await settled();
  }
  async function enter() {
    await bar('crop');
    await until('进了裁剪', () => crop('on()'));
    await still();
  }
  const undo = () => click('.ca-chrome [data-id="undo"]');
  /** 面板里的一颗；iPhone 上在底边那一条的哪一层里。 */
  async function tap(id, layer) {
    if (!IOS) return click(`[data-crop-panel] [data-id="${id}"]`);
    if (!(await has(`.ca-chrome [data-layer] [data-id="${id}"]`))) await click(`.ca-chrome .cc-bar [data-id="${layer}"]`);
    await click(`.ca-chrome [data-layer] [data-id="${id}"]`);
  }
  /** 一排里挑一个：面板里照编号，iPhone 那一层里照字。 */
  async function choose(id, label, layer) {
    if (!IOS) return click(`[data-crop-panel] [data-id="${id}"]`);
    await click(`.ca-chrome .cc-bar [data-id="${layer}"]`);
    await click('.ca-chrome [data-layer] button', label);
  }
  /** 尺子的正中。iPhone 上先点开「拉直」。 */
  async function dialAt() {
    if (IOS) await click('.ca-chrome .cc-bar [data-id="level"]');
    return (await until('尺子', () => each(`${IOS ? '.ca-chrome' : '[data-crop-panel]'} .im-rule-dial`, '(node) => { const { x, y, width, height } = node.getBoundingClientRect(); return [x + width / 2, y + height / 2]; }')))[0];
  }
  /** 面板里的一个数：点进去、打字、回车。 */
  async function write(id, value) {
    await click(`[data-crop-panel] [data-id="${id}"]`);
    await page().act({ type: 'text', text: String(value) });
    await page().act({ type: 'key', key: 'Enter' });
  }
  /** 只写动到的那一项：这一步前后别的项一个字没变。 */
  async function changes(id, what, items, go) {
    const was = await frameOf(id);
    await go();
    const now = await until(`${what}写进文档`, async () => {
      const next = await frameOf(id);
      return JSON.stringify(next) !== JSON.stringify(was) && (next ?? {});
    });
    const moved = [...new Set([...Object.keys(was ?? {}), ...Object.keys(now)])].filter((item) => JSON.stringify(was?.[item]) !== JSON.stringify(now[item])).sort();
    assert.deepEqual(moved, [...items].sort(), `${what}：动的是 ${moved}`);
    await still();
    return now;
  }
  const act = (what) => page().act(what);
  /** 页里造的一根根手指，接连几个事件都落在同一处：系统的 WebKit 里没有送手指的驱动。 */
  const finger = (type, id, [x, y]) => run(`(() => { const at = [${x}, ${y}]; let node = window.__finger; if ('${type}' === 'pointerdown' && ${id} === 41) { node = document.elementFromPoint(...at); while (node.shadowRoot?.elementFromPoint(...at) && node.shadowRoot.elementFromPoint(...at) !== node) node = node.shadowRoot.elementFromPoint(...at); window.__finger = node; }
    node.dispatchEvent(new PointerEvent('${type}', { bubbles: true, composed: true, cancelable: true, clientX: at[0], clientY: at[1], pointerId: ${id}, pointerType: 'touch', isPrimary: ${id} === 41, button: '${type}' === 'pointermove' ? -1 : 0, buttons: '${type}' === 'pointerup' ? 0 : 1 })); return null; })()`);
  /** 按住、挪、松开，中间能插别的事。`second` 是第二指落下、跟着挪、两指都抬起。 */
  const hand = IOS && WEBKIT
    ? { down: (at) => finger('pointerdown', 41, at), move: (at) => finger('pointermove', 41, at), up: (at) => finger('pointerup', 41, at), cancel: (at) => finger('pointercancel', 41, at), async second(one, from, to) { await finger('pointerdown', 42, from); await finger('pointermove', 42, to); await finger('pointerup', 42, to); await finger('pointerup', 41, one); } }
    : IOS
      ? { down: (at) => act({ type: 'touch', how: 'touchStart', points: [at] }), move: (at) => act({ type: 'touch', how: 'touchMove', points: [at] }), up: () => act({ type: 'touch', how: 'touchEnd', points: [] }), cancel: () => act({ type: 'touch', how: 'touchCancel', points: [] }), async second(one, from, to) { await act({ type: 'touch', how: 'touchStart', points: [one, from] }); await act({ type: 'touch', how: 'touchMove', points: [one, to] }); await act({ type: 'touch', how: 'touchEnd', points: [] }); } }
      : { down: async ([x, y]) => { await act({ type: 'move', x, y }); await act({ type: 'down', x, y }); }, move: ([x, y]) => act({ type: 'move', how: 'down', x, y }), up: ([x, y]) => act({ type: 'up', x, y }) };
  /** iPhone 上开着哪一层。 */
  const more = async (id) => { if (!(await has(`.ca-chrome [data-layer] [data-id="${id}"]`))) await click('.ca-chrome .cc-bar [data-id="crop-more"]'); return `.ca-chrome [data-layer] [data-id="${id}"]`; };
  /** 点「自动摆平」。iPhone 上在尺子那一层里。 */
  async function flat() {
    await said(true);
    if (IOS && !(await has('.ca-chrome .im-rule-dial'))) await click('.ca-chrome .cc-bar [data-id="level"]');
    await click(IOS ? '.ca-chrome [data-id="auto-level"]' : '[data-crop-panel] [data-id="level"]');
  }
  /** 回的那句整句看得见：没被开着的那一层盖住，也没出屏幕。 */
  const plainly = (words) => until(`看得见「${words}」`, async () => (await said()).some((one) => one.includes(words)) && (await hintSeen()));
  /** 层里的每一颗、每一格都整个在层里、在屏幕里，谁也不叠谁；打进去的数没被格子切掉。 */
  async function roomy() {
    const [all] = await each('.ca-chrome [data-layer]', `(layer) => { const box = (node) => { const { left, top, right, bottom } = node.getBoundingClientRect(); return [left, top, right, bottom]; };
      const inside = [...layer.querySelectorAll('.cc-b, .cc-field')].filter((node) => !node.parentElement.closest('.cc-b'));
      return { layer: box(layer), wide: innerWidth, items: inside.map((node) => [node.dataset.id ?? node.dataset.value ?? node.textContent, box(node)]), cut: [...layer.querySelectorAll('.cc-field input')].filter((input) => input.scrollWidth > input.clientWidth).map((input) => input.value), across: layer.scrollWidth - layer.clientWidth }; }`);
    const { layer: [left, , right], wide, items, cut, across } = all;
    assert.ok(left >= 0 && right <= wide && across <= 0, `层出了屏幕：${left}～${right}／${wide}，横着多 ${across}`);
    for (const [i, [name, [l, t, r, b]]] of items.entries()) {
      assert.ok(l >= left - 0.5 && r <= right + 0.5, `${name} 出了层`);
      for (const [other, [l2, t2, r2, b2]] of items.slice(i + 1)) assert.ok(Math.min(r, r2) - Math.max(l, l2) < 0.5 || Math.min(b, b2) - Math.max(t, t2) < 0.5, `${name} 和 ${other} 叠住了`);
    }
    assert.deepEqual(cut, [], '数被格子切掉了');
  }
  /** 最窄的手机：「完成」不用滑就整颗看得见；放不下的「底色」在「更多」里，点开是它自己那一层。 */
  async function narrowest() {
    const [w, h] = await run('[innerWidth, innerHeight]');
    await act({ type: 'size', x: 320, y: h });
    await until('窗口窄了', () => run('innerWidth === 320'));
    await still();
    const at = await run("(() => { const bar = document.querySelector('.ca-chrome .cc-bar'), box = bar.getBoundingClientRect(), done = bar.querySelector('.cc-solid').getBoundingClientRect(); return { over: bar.scrollWidth - bar.clientWidth, seen: done.left >= box.left && done.right <= Math.min(box.right, innerWidth), ids: [...bar.querySelectorAll('button')].filter((one) => one.getClientRects().length).map((one) => one.dataset.id) }; })()");
    await shot('裁剪-最窄');
    assert.ok(at.over <= 0 && at.seen, `「完成」没露全：${JSON.stringify(at)}`);
    await click(await more('fill'));
    await until('底色那一层', () => has('.ca-chrome [data-layer] [data-id="fill-own"] input'));
    await roomy();
    await shot('裁剪-最窄-底色');
    await act({ type: 'size', x: w, y: h });
    await until('窗口回来了', () => run(`innerWidth === ${w}`));
    await still();
  }
  /** iPhone 上：四边分开加、补成正方形以后再填、自己挑底色。系统的 WebKit 里打字、取色都是填值再派事件。 */
  async function sidesAndColor(id) {
    const layer = '.ca-chrome [data-layer]';
    const sides = async () => JSON.stringify((await frameOf(id)).pad);
    // 眼前的和写进文档的都要到：写比画晚一步。文档记的是没转时的四边，只比是哪四个数。
    const ordered = (list) => JSON.stringify([...list].sort((a, b) => a - b));
    const becomes = (what, pad) => until(what, async () => JSON.stringify(await crop('look().pad')) === JSON.stringify(pad) && ordered((await frameOf(id)).pad ?? []) === ordered(pad));
    async function fill(which, value) {
      await more(which);
      const input = `${layer} .cc-field[data-id="${which}"] input`;
      if (WEBKIT) return void (await each(input, `(node) => { node.value = '${value}'; node.dispatchEvent(new Event('change', { bubbles: true })); return true; }`));
      await click(input);
      await each(input, '(node) => (node.select(), true)');
      await page().act({ type: 'text', text: String(value) });
      await page().act({ type: 'key', key: 'Enter' });
      await each(input, '(node) => (node.blur(), true)');
    }
    const boxes = () => each(`${layer} .cc-field[data-id^="pad"] input`, '(node) => [node.value, node.placeholder]');
    /** 开、收底边那一条上的一层。 */
    const flip = (which) => click(`.ca-chrome .cc-bar [data-id="${which}"]`);
    // 补成正方形以后填「四边扩」：还是四边一起。
    const before = await sides();
    await click(await more('square'));
    await until('补成了正方形', async () => (await sides()) !== before && (await crop('look().square')));
    await fill('pad', 60);
    await becomes('补方以后四边一起', [60, 60, 60, 60]);
    // 只填一边。
    await fill('pad-1', 30);
    await becomes('只改右边', [60, 30, 60, 60]);
    await until('四边扩空着', async () => JSON.stringify(await boxes()) === JSON.stringify([['', '各不同'], ['60', ''], ['30', ''], ['60', ''], ['60', '']]));
    await fill('pad-3', 1200);
    await becomes('左边一千二', [60, 30, 60, 1200]);
    await roomy();
    assert.equal(new Set(await each(`${layer} .cc-field[data-id^="pad-"]`, '(node) => Math.round(node.getBoundingClientRect().top)')).size, 1, '四格不在一行');
    await shot('裁剪-四边各填');
    await flip('crop-more'); // 收起这一层，撤销那两颗才露出来
    await undo();
    await becomes('撤一步', [60, 30, 60, 60]);
    await still();
    // 自己挑底色。
    await flip('fill');
    const own = `${layer} [data-id="fill-own"]`;
    const look = async () => (await each(own, `(node) => ({ on: node.classList.contains('cc-on'), dot: node.querySelector('.cc-swatch').style.background, color: node.querySelector('.cc-swatch').style.backgroundColor, size: [node.offsetWidth, node.offsetHeight], other: [node.closest('[data-layer]').querySelector('[data-value]').offsetWidth, node.closest('[data-layer]').querySelector('[data-value]').offsetHeight], hit: (() => { const input = node.querySelector('input'), { x, y, width, height } = input.getBoundingClientRect(); return input.getRootNode().elementFromPoint(x + width / 2, y + height / 2) === input && width >= node.offsetWidth - 1 && height >= node.offsetHeight - 1; })() })`))[0];
    const first = await until('有「自己挑颜色」', look);
    assert.deepEqual([first.on, first.size, first.hit], [false, first.other, true], JSON.stringify(first));
    assert.ok(first.dot.startsWith('conic-gradient'), first.dot);
    await roomy();
    await shot('裁剪-底色没挑');
    const pick = (colors) => each(`${own} input`, `(node) => { node.focus(); for (const value of ${JSON.stringify(colors)}) { node.value = value; node.dispatchEvent(new Event('input', { bubbles: true })); } return true; }`);
    const edge = () => each('.im-bed', '(node) => node.style.backgroundColor').then((all) => all[0]);
    const filled = async () => (await frameOf(id)).fill;
    await pick(['#aa3322', '#3366cc']);
    await until('边上跟着换', async () => (await edge()) === 'rgb(51, 102, 204)');
    assert.deepEqual([await run(`(${DESK}.trial()?.held ?? false)`), await filled()], [true, 'blur'], '还挑着，没写');
    await each(`${own} input`, `(node) => { const had = node.getRootNode().activeElement === node; node.blur(); if (!had) node.dispatchEvent(new FocusEvent('blur')); return true; }`);
    await until('收起取色板才写', async () => (await filled()) === '#3366cc');
    await until('这一颗亮着', async () => { const now = await look(); return now.on && now.color === 'rgb(51, 102, 204)'; });
    assert.deepEqual(await each(`${layer} [data-value][aria-pressed=true], ${layer} [data-id="blur"].cc-on`, '(node) => 1'), []);
    await flip('fill');
    await undo();
    await until('撤一步回到模糊', async () => (await filled()) === 'blur');
    await flip('fill');
    await until('这一颗灭了', async () => { const now = await look(); return !now.on && now.dot.startsWith('conic-gradient'); });
    // 取色板还没收就把这一层收了：也算上一步。
    await pick(['#22aa44']);
    await flip('fill');
    await until('收层也写', async () => (await filled()) === '#22aa44');
    await flip('fill');
    await until('再开还亮着', async () => (await look()).color === 'rgb(34, 170, 68)');
    await shot('裁剪-自己挑底色');
    if (page().dark) {
      await page().dark(true);
      await still();
      await shot('裁剪-自己挑底色-深色');
      await flip('fill');
      await more('pad-0');
      await shot('裁剪-四边各填-深色');
      await flip('crop-more');
      await page().dark(false);
    } else await flip('fill');
    await still();
  }
  return [
    {
      id: 'crop-level', title: '自动摆平：点一下就转，照着的那条线亮着，再点一次不动；量不准时 Mac 接着画线，iPhone 停在尺子上，都说一句',
      async run() {
        const name = '歪着的墙.png', id = await paintedFile(name, photo(wall, { lean: 4 }));
        await visit(name);
        await enter();
        await flat();
        const found = await until('摆平了', () => frameOf(id));
        await plainly('摆平了');
        assert.deepEqual(Object.keys(found), ['box']);
        assert.ok(Math.abs(Math.abs(found.box.tilt) - 4) < 0.5, JSON.stringify(found));
        await still();
        const vertical = (await said()).includes('照着画面里的竖边摆平了');
        assert.equal(await has('.im-over .im-along'), !vertical, '照着的那条亮着');
        await shot('裁剪-自动摆平');
        await flat();
        await until('已经是平的', async () => (await said()).includes('已经是平的了'));
        assert.deepEqual(await frameOf(id), found, '再点一次不动');
        if (IOS) await click('.ca-chrome .cc-bar [data-id="level"]'); // 收起这一层，撤销那两颗才露出来
        await undo();
        await until('撤一步就回来', async () => (await frameOf(id)) === null);
        // 一片光的，量不准。
        const dull = '没有直线.png', other = await paintedFile(dull, photo((x, y) => 120 + 40 * Math.sin(x / 90) * Math.cos(y / 70)));
        await visit(dull);
        await enter();
        await flat();
        const words = IOS ? '量不准，拉尺子转' : '量不准，照着地平线画一条线';
        await plainly(words);
        assert.deepEqual([await crop('state.get().tool'), await has(`${IOS ? '.ca-chrome' : '[data-crop-panel]'} .im-rule-dial`), await frameOf(other)], [IOS ? null : 'line', true, null]);
        await shot('裁剪-量不准');
        return `${found.box.tilt} 度`;
      },
    },
    {
      id: 'crop-helper', title: '「请助手裁几个给我挑」：只把话写好，人按了才走；再点一次不会拿掉；底边「请助手做」里点的是同一句',
      async run() {
        const { name } = await layered();
        await visit(name);
        const letters = told.length, SAY = '裁几个给我挑', WORDS = `${SAY}。`, CARD = '.ask[data-size=full]';
        const written = () => each(`${CARD} textarea`, '(node) => node.value').then(([one]) => one);
        await bar('ask');
        await until('卡片开了', () => has(CARD));
        await click(`${CARD} [data-word="crop.pick"]`);
        await until('写上了', async () => (await written()) === WORDS);
        await settled();
        await shot('请助手做-裁剪那一行');
        for (const again of [false, true]) {
          if (IOS) await click(`${CARD} [data-do=shut]`); // 卡片占着底边，＋ 收着
          await enter();
          const at = IOS ? await more('helper') : '[data-crop-panel] [data-id="helper"]';
          assert.deepEqual(await each(at, '(node) => node.textContent.trim()'), [`请助手${SAY}`]);
          if (!again) await shot('裁剪-请助手裁');
          await click(at);
          await until('出来了', async () => !(await crop('on()')) && (await has(CARD)));
          await settled();
          assert.deepEqual([await written(), await each(`${CARD} [aria-pressed=true]`, '(node) => node.dataset.word')], [WORDS, ['crop.pick']]);
        }
        assert.equal(told.length, letters, '人没按，一封也没发');
        await click(`${CARD} [data-cds-part=send]`);
        await until('按了才走', () => told.length === letters + 1);
        assert.ok(told.at(-1).includes(WORDS), told.at(-1));
        return SAY;
      },
    },
    {
      id: 'crop-hand', title: '进裁剪：拖角、拖框、撤销、比例、转、拉正、扩边，一步一步都写进文档',
      async run() {
        const { name, id } = await layered();
        await visit(name);
        await enter();
        await shot('裁剪-刚进');
        const [l, t, r, b] = await frameAt();
        const one = await changes(id, '拖角', ['box'], () => stroke(line([r, b], [r - (r - l) * 0.3, b - (b - t) * 0.3])));
        assert.ok(one.box.size[0] < PW * 0.8 && one.box.at.join() === '0,0', JSON.stringify(one));
        await shot('裁剪-拖了角');
        // 按着框里拖：照片跟着手，框在屏幕上不动。
        const held = await frameAt();
        const [x, y] = [(held[0] + held[2]) / 2, (held[1] + held[3]) / 2];
        const two = await changes(id, '拖框里', ['box'], () => stroke(line([x, y], [x - 50, y - 30])));
        assert.ok(two.box.at[0] > 20 && two.box.at[1] > 20 && two.box.size.join() === one.box.size.join(), JSON.stringify(two));
        await undo();
        await until('撤一步', async () => JSON.stringify(await frameOf(id)) === JSON.stringify(one));
        await still();
        // 比例、角度、方向。
        const wide = await changes(id, '16:9', ['box'], () => choose('16:9', '16:9', 'ratio'));
        assert.ok(Math.abs(wide.box.size[0] / wide.box.size[1] - 16 / 9) < 0.01, JSON.stringify(wide));
        await shot('裁剪-十六比九');
        const dial = await dialAt();
        const turned = await changes(id, '拨尺子', ['box'], () => stroke(line(dial, [dial[0] - 80, dial[1]])));
        assert.ok(turned.box.tilt !== 0 && (await crop('look().tilt')) > 5, JSON.stringify(turned));
        await shot('裁剪-歪着');
        const posed = await changes(id, '左右翻', ['pose'], () => tap('turn-mirror', 'turn'));
        assert.deepEqual(posed.pose, { turn: 0, mirror: true });
        await changes(id, '左转', ['pose'], () => tap('turn-left', 'turn'));
        await shot('裁剪-翻了又转');
        // 扩边、底色、圆角、成品多大。
        if (IOS) {
          await click('.ca-chrome .cc-bar [data-id="crop-more"]');
          await shot('裁剪-更多');
        }
        await crop('pad(0, 120, true), window.__codaArtifacts.desk.crop.done()');
        await still();
        await changes(id, '照片模糊', ['fill'], () => tap(IOS ? 'blur' : 'fill-blur', 'fill'));
        await crop('round(30, true), window.__codaArtifacts.desk.crop.done()');
        await still();
        await shot('裁剪-扩边模糊圆角');
        if (IOS && !WEBKIT) await narrowest(); // WebKit 的驱动改不了视口
        if (IOS) await sidesAndColor(id);
        if (!IOS) {
          const sized = await changes(id, '成品宽 800', ['size'], () => write('out-w', 800));
          assert.deepEqual(sized.size, { h: 800 }, '转过的，眼前的宽是记着的高');
        }
        // 手还按着的样子：参考线、多大、放大镜。
        await crop('hold({ what: "corner", spot: [200, 300], hand: [-1, 0] }), window.__codaArtifacts.desk.crop.tilt(-5, true)');
        await until('画了参考线', () => has('.im-over [data-guide]'));
        await settled();
        await shot('裁剪-手按着');
        await crop('drop(false)');
        await still();
        // 拉四个角。
        await tap('quad', 'crop-more');
        await still();
        await shot('裁剪-拉四个角');
        await click(IOS ? '.ca-chrome .cc-bar [data-id="quad-stop"]' : '[data-crop-panel] [data-id="quad-stop"]');
        await still();
        const kept = await frameOf(id);
        await click('.ca-chrome .cc-bar .cc-solid');
        await until('出来了', async () => !(await crop('on()')));
        await still();
        assert.deepEqual(await frameOf(id), kept);
        await shot('裁剪-完成');
        if (!IOS) {
          // 关掉右边那一栏：底边换成五样，一层里拨尺子；深色也看一眼。
          await enter();
          await click('[data-id="shut"]');
          await still();
          await click('.ca-chrome .cc-bar [data-id="level"]');
          await until('尺子', () => has('.ca-chrome .im-rule-dial'));
          await shot('裁剪-没有面板');
          const first = await more('pad-0');
          await until('四格也在', () => has(first));
          await roomy();
          await shot('裁剪-没有面板-更多');
          await click('.ca-chrome .cc-bar [data-id="fill"]');
          await until('自己挑颜色', () => has('.ca-chrome [data-layer] [data-id="fill-own"] input'));
          await roomy();
          await shot('裁剪-没有面板-底色');
          // 没有右栏，「看原来的」「请助手裁」都在「更多」里：点一下看，再点一下回来。
          await click(await more('original'));
          await until('看着原来的', () => crop('state.get().peek'));
          await until('底下只剩它和完成', async () => (await each('.ca-chrome .cc-bar button', '(node) => node.dataset.id')).join() === 'original,done');
          await settled();
          await shot('裁剪-没有面板看原来的');
          await click('.ca-chrome .cc-bar [data-id="original"]');
          await until('回来了', async () => !(await crop('state.get().peek')));
          await still();
          assert.ok(await has(await more('helper')));
          await click('.ca-chrome .cc-bar [data-id="crop-panel"]');
          await still();
          if (page().dark) {
            await page().dark(true);
            await still();
            await shot('裁剪-深色');
            await page().dark(false);
          }
        }
        return JSON.stringify(one);
      },
    },
    {
      id: 'crop-more', title: '裁剪里：第二指下来那一下作废；拖着时助手也改了，两样都在账上；照着画线摆平；按住看原来的；Delete 不删层；去掉四周的空白',
      async run() {
        const { name, id } = await layered();
        await visit(name);
        await enter();
        const [l, t, r, b] = await frameAt();
        const to = [r - (r - l) * 0.3, b - (b - t) * 0.3];
        if (IOS) {
          await hand.down([r, b]);
          await hand.move([r - 20, b - 20]);
          await hand.move(to);
          await until('框在动', async () => (await crop('rect()'))[2] < PW * 0.8);
          await hand.second(to, [to[0] - 90, to[1] - 90], [to[0] - 60, to[1] - 60]);
          await still();
          assert.equal(await frameOf(id), null, '第二指下来，那一下不算');
          assert.deepEqual(await crop('rect()'), [0, 0, PW, PH]);
          await crop('state.get(), window.__codaArtifacts.desk.camera.fit()');
          await still();
        }
        // 人正拖着，助手也写了框：松手照人的，撤一步回到助手的。
        const now = await frameAt();
        const theirs = { box: { at: u(0.1, 0.1), size: u(0.5, 0.5), tilt: 0 } };
        await hand.down([now[2], now[3]]);
        await hand.move([now[2] - 20, now[3] - 20]);
        await hand.move([now[2] - 90, now[3] - 70]);
        await until('框在动', async () => (await crop('rect()'))[2] < PW);
        // 同一回里改个层名：页面上手底下那份框盖着，看层名才知道到了没有。
        await plugin.buffer.write(id, [{ op: 'set', path: 'frame', data: theirs }, { op: 'set', path: 'layers/title', data: { ...(await stored(id)).title, name: '到了' } }], { actor: 'agent', session: SESSION });
        await until('助手的到了', () => run(`(${DESK}.still('title')?.name === '到了')`));
        await hand.move([now[2] - 100, now[3] - 80]);
        await hand.up([now[2] - 100, now[3] - 80]);
        const mine = await until('松手写下的是人的', async () => { const next = await frameOf(id); return next?.box.at.join() === '0,0' && next; });
        await undo();
        await until('撤回到助手的', async () => JSON.stringify(await frameOf(id)) === JSON.stringify(theirs));
        await still();
        if (!IOS) {
          await click('[data-crop-panel] [data-id="line"]');
          const [x0, y0, x1, y1] = await frameAt(), [x, y] = [(x0 + x1) / 2, (y0 + y1) / 2];
          const level = await changes(id, '照着画线摆平', ['box'], () => stroke(line([x - 80, y], [x + 80, y + 14])));
          assert.ok(Math.abs(Math.abs(level.box.tilt) - 5) < 0.3, JSON.stringify(level));
          const eye = (await each('.ca-chrome .cc-bar [data-id="before"]', '(node) => { const { x, y, width, height } = node.getBoundingClientRect(); return [x + width / 2, y + height / 2]; }'))[0];
          await hand.down(eye);
          await until('看着原来的', () => crop('state.get().peek'));
          await settled();
          await shot('裁剪-看原来的');
          await hand.up(eye);
          await until('松开就回来', async () => !(await crop('state.get().peek')));
          await still();
          assert.deepEqual(await frameOf(id), level);
          const layers = Object.keys(await stored(id)).join();
          await act({ type: 'key', key: 'Backspace' });
          await still();
          assert.equal(Object.keys(await stored(id)).join(), layers);
        }
        else {
          // iPhone 上点一下看，再点一下回来。
          const was = await frameOf(id);
          await click(await more('original'));
          await until('看着原来的', () => crop('state.get().peek'));
          await settled();
          assert.deepEqual(await each('.ca-chrome .cc-bar button', '(node) => node.dataset.id ?? node.textContent.trim()'), ['original', 'done']);
          await shot('裁剪-看原来的');
          await click('.ca-chrome .cc-bar [data-id="original"]');
          await until('回来了', async () => !(await crop('state.get().peek')));
          await still();
          assert.deepEqual([await frameOf(id), await crop('on()')], [was, true]);
        }
        // 去掉四周的空白。
        const plain = '四周留白.png', white = await blankFile(plain, [40, 90, 60, 120]);
        await visit(plain);
        await enter();
        if (IOS) {
          await click('.ca-chrome .cc-bar [data-id="crop-more"]');
          await click('.ca-chrome [data-layer] [data-id="blank"]');
        } else await click('[data-crop-panel] [data-id="blank"]');
        const bare = await until('去掉了', () => frameOf(white));
        assert.deepEqual(bare, { box: { at: [120, 40], size: [590, 500], tilt: 0 } });
        await still();
        await shot('裁剪-去空白');
        return `人拖成 ${mine.box.size.join('×')}`;
      },
    },
    {
      id: 'crop-grab', title: '手上的一下：拖到一半按撤销、被系统收走、离开裁剪，后面再动、再松都不写；「自己填」的名字拖不动；四个角拖成打结的，画的和存的是同一圈',
      async run() {
        const { name, id } = await layered();
        await visit(name);
        await enter();
        const full = [0, 0, PW, PH];
        /** 手还在动、再松开：框和文档都停在 `was`。 */
        async function lets(what, path, was, rect) {
          for (const at of path) await hand.move(at);
          await hand.up(path.at(-1));
          await still();
          assert.deepEqual([await frameOf(id), await crop('rect()'), await run(`${DESK}.trial()`)], [was, rect, null], what);
        }
        const [l, t, r, b] = await frameAt();
        const along = (k) => [r - (r - l) * k, b - (b - t) * k];
        await hand.down([r, b]);
        await hand.move(along(0.05));
        await hand.move(along(0.3));
        await until('框在动', async () => (await crop('rect()'))[2] < PW * 0.8);
        if (IOS) {
          await hand.cancel(along(0.3));
          await until('系统收走的不算', async () => (await crop('rect()')).join() === full.join());
          await still();
          assert.equal(await frameOf(id), null);
        } else {
          await act({ type: 'key', key: 'z', meta: true });
          await until('撤掉了这一下', async () => (await crop('rect()')).join() === full.join());
          await lets('角拖到一半撤销', [along(0.35), along(0.4)], null, full);
          /** 数字框前面的名字在哪儿、拖不拖得动。 */
          const label = async (which) => (await each(`[data-crop-panel] [data-id="${which}"]`, "(node) => { const name = node.closest('label').querySelector('span'), { x, y, width, height } = name.getBoundingClientRect(); return { at: [x + width / 2, y + height / 2], drag: 'drag' in name.dataset }; }"))[0];
          const [own, width] = [await label('own-a'), await label('width')];
          assert.deepEqual([own.drag, width.drag], [false, true]);
          await stroke(line(own.at, [own.at[0] - 40, own.at[1]]));
          await still();
          assert.deepEqual([await frameOf(id), await crop('rect()'), await crop('look().own')], [null, full, [null, null]], '「自己填」拖不动');
          const slide = (far) => [width.at[0] - far, width.at[1]];
          for (const [what, stop] of [['撤销', () => act({ type: 'key', key: 'z', meta: true })], ['离开', () => crop('leave()')]]) {
            await hand.down(slide(0));
            await hand.move(slide(10));
            await hand.move(slide(60));
            await until('宽在变', async () => (await crop('rect()'))[2] < PW);
            await stop();
            if (what === '撤销') {
              await until('撤掉了这一下', async () => (await crop('rect()')).join() === full.join());
              await lets('宽拖到一半撤销', [slide(80), slide(120)], null, full);
            } else {
              const kept = await until('走之前的写下了', () => frameOf(id));
              await hand.move(slide(120));
              await hand.up(slide(120));
              await still();
              assert.deepEqual([await crop('on()'), await frameOf(id)], [false, kept], '走了以后不再写');
            }
          }
          await undo();
          await until('撤一步回到整张', async () => (await frameOf(id)) === null);
          await still();
          await enter();
        }
        // 左上那一点拖过右边那条线：手上的次序打了结，圈照理顺了的画，按得下去，存的就是它。
        await tap('quad', 'crop-more');
        await still();
        const dots = () => each('.im-over [data-corner]', "(node) => { const { x, y, width, height } = node.getBoundingClientRect(); return [x + width / 2, y + height / 2]; }");
        const [from, right, low] = await dots();
        const to = [right[0] + 25, (right[1] + low[1]) / 2];
        await stroke(line(from, to));
        await until('点到了', async () => Math.hypot(...(await dots())[0].map((v, i) => v - to[i])) < 2);
        await settled();
        await shot('裁剪-四角打结');
        // 圈画在哪儿，按下去以前先记着；存下的照那时的镜头换到屏幕上比。
        const drawn = await each('.im-over .im-f', "(node) => node.getAttribute('d').match(/-?[\\d.]+/g).map(Number)");
        const [[x0, y0], [x1]] = await run(`[${DESK}.camera.toScreen([0, 0]), ${DESK}.camera.toScreen([1000, 0])]`);
        const hands = await crop('state.get().quad');
        assert.equal(await has('.im-over .im-bad'), false);
        const { box: { quad } } = await changes(id, '拉正', ['box'], () => click(IOS ? '.ca-chrome .cc-bar [data-id="quad-go"]' : '[data-crop-panel] [data-id="quad-go"]'));
        assert.notDeepEqual(quad, hands, '没打结，这一步没考到');
        const kept = quad.flatMap(([x, y]) => [x0 + x * (x1 - x0) / 1000, y0 + y * (x1 - x0) / 1000]);
        assert.ok(drawn[0].length === 8 && drawn[0].every((v, i) => Math.abs(v - kept[i]) < 0.6), `画的和存的不是同一圈：${JSON.stringify([drawn, kept])}`);
        await shot('裁剪-四角打结拉正');
        return quad.join('；');
      },
    },
    {
      id: 'crop-seen', title: '裁过的图照成品画：照片一点不差，边上是底色，角是切掉的；换裁法那一下不空',
      async run() {
        const { name, id } = await layered();
        await visit(name);
        const [x, y] = u(0.2, 0.2);
        const [w, h] = [Math.round(PW * 0.6), Math.round(PH * 0.6)];
        const was = await patchOf([x + 200, y + 200]);
        const edge = Math.round(PW * 0.08);
        await cut(id, { box: { at: [x, y], size: [w, h], tilt: 0 }, pad: [edge, edge, edge, edge], fill: '#204060', round: 20 });
        await until('换成裁过的', async () => (await plane()).join() === [w + 2 * edge, h + 2 * edge].join());
        await settled();
        assert.equal(await patchOf([edge + 200, edge + 200]), was, '裁过以后照片那一块变了');
        const [border, corner, photo] = [await colorAt(await onPage([edge / 2, h / 2 + edge])), await colorAt(await onPage([2, 2])), await colorAt(await onPage([edge + w / 2, edge + h / 2]))];
        assert.deepEqual([border, corner[3], photo[3]], [[0x20, 0x40, 0x60, 255], 0, 255]);
        await shot('裁过-加边圆角');
        // 换成歪的：从换的那一刻起，照片那一块每一帧都有东西。
        await run(`(() => { const c = document.querySelector('.im-canvas'); window.__empty = 0; window.__frames = 0; const look = () => { if (!window.__watch) return; const now = document.querySelector('.im-canvas'), { data } = now.getContext('2d').getImageData(now.width >> 1, now.height >> 1, 1, 1); window.__frames += 1; window.__empty += data[3] === 0; requestAnimationFrame(look); }; window.__watch = true; requestAnimationFrame(look); return null; })()`);
        await cut(id, { box: { at: [x, y], size: [w, h], tilt: 8 }, pose: { turn: 1 }, fill: 'blur' });
        await until('换成歪的', async () => (await plane()).join() === [h, w].join());
        await settled();
        const [frames, empty] = await run('(window.__watch = false, [window.__frames, window.__empty])');
        assert.ok(frames > 3 && empty === 0, `${frames} 帧里空了 ${empty} 帧`);
        await shot('裁过-歪着转了一下');
        await cut(id, null);
        await until('还原', async () => (await plane()).join() === [PW, PH].join());
        await settled();
        assert.equal(await patchOf([x + 200, y + 200]), was);
        return `${frames} 帧，一帧没空`;
      },
    },
  ];
};
