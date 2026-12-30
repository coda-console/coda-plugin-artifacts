// 图片测试台里裁剪那几步（harness-image.mjs 跑，名字都以 crop- 开头）：真的模块、真的算图进程。
import assert from 'node:assert/strict';

export const cropSteps = ({ DESK, PW, PH, plugin, SESSION, run, until, shot, layered, visit, settled, patchOf, onPage, stored, bar, click, stroke, line, has, each, press, page, blankFile, IOS, WEBKIT }) => {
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
  /** 镜头滑到头、画面画好了。 */
  async function still() {
    let last = '';
    await until('停稳了', async () => {
      const now = JSON.stringify(await frameAt());
      const same = now === last;
      last = now;
      return same;
    });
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
  return [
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
        const act = (what) => page().act(what);
        /** 按住、挪、松开，中间能插别的事。 */
        const hand = IOS
          ? { down: (at) => act({ type: 'touch', how: 'touchStart', points: [at] }), move: (at) => act({ type: 'touch', how: 'touchMove', points: [at] }), up: () => act({ type: 'touch', how: 'touchEnd', points: [] }) }
          : { down: async ([x, y]) => { await act({ type: 'move', x, y }); await act({ type: 'down', x, y }); }, move: ([x, y]) => act({ type: 'move', how: 'down', x, y }), up: ([x, y]) => act({ type: 'up', x, y }) };
        const [l, t, r, b] = await frameAt();
        const to = [r - (r - l) * 0.3, b - (b - t) * 0.3];
        if (WEBKIT) return '两指、按着不放的没走：这个浏览器的驱动没有';
        if (IOS) {
          await hand.down([r, b]);
          await hand.move([r - 20, b - 20]);
          await hand.move(to);
          await until('框在动', async () => (await crop('rect()'))[2] < PW * 0.8);
          await act({ type: 'touch', how: 'touchStart', points: [to, [to[0] - 90, to[1] - 90]] });
          await act({ type: 'touch', how: 'touchMove', points: [to, [to[0] - 60, to[1] - 60]] });
          await act({ type: 'touch', how: 'touchEnd', points: [] });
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
