// 图片测试台里「圈一块」那几步（harness-image.mjs 跑，名字都以 area- 开头）：真的模块、真的后台线程、真的手指和鼠标。
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { look } from '../test/support/image-files.mjs';

/** 页里的几样工具：蒙版的编号、前后差在哪、离一处最近的边。屏幕上的都是页面坐标。 */
const TOOLS = (DESK) => `(() => {
  const D = ${DESK}, R = D.ring, box = () => document.querySelector('.im-stage').getBoundingClientRect();
  const toPage = (at) => { const p = R.ground().toPlane(at), b = box(), q = D.camera.toScreen(p); return [b.x + q[0], b.y + q[1]]; };
  const own = (m) => ({ at: [...m.at], w: m.w, h: m.h, data: m.data.slice() });
  const value = (m, x, y) => { const [i, j] = [x - m.at[0], y - m.at[1]]; return i < 0 || j < 0 || i >= m.w || j >= m.h ? 0 : m.data[j * m.w + i]; };
  let was = null;
  window.__area = {
    sum: () => { const m = R.ring()?.mask; if (!m) return 0; let h = 2166136261 ^ m.at[0] ^ (m.at[1] << 12) ^ m.w; for (let i = 0; i < m.data.length; i += 1) h = Math.imul(h ^ m.data[i], 16777619) ^ (h >>> 13); return h >>> 0; },
    size: () => R.ring()?.size ?? 0,
    keep: () => { was = own(R.ring().mask); return null; },
    // 变了的格子：多几格、少几格，和它们在页面上的外框。
    diff: () => { const a = was, b = R.ring().mask, [l, t, r, d] = [Math.min(a.at[0], b.at[0]), Math.min(a.at[1], b.at[1]), Math.max(a.at[0] + a.w, b.at[0] + b.w), Math.max(a.at[1] + a.h, b.at[1] + b.h)]; let more = 0, less = 0, e = [1e9, 1e9, -1, -1];
      for (let y = t; y < d; y += 1) for (let x = l; x < r; x += 1) { const k = value(b, x, y) - value(a, x, y); if (!k) continue; if (k > 0) more += 1; else less += 1; e = [Math.min(e[0], x), Math.min(e[1], y), Math.max(e[2], x + 1), Math.max(e[3], y + 1)]; }
      return { more, less, box: more + less ? [...toPage([e[0], e[1]]), ...toPage([e[2], e[3]])] : null }; },
    edge: (x, y) => { let best = [1e9, 0, 0]; for (const line of R.drawn(R.ring()).rings) for (let i = 0; i < line.length; i += 1) { const [a, b] = [toPage(line[i]), toPage(line[(i + 1) % line.length])], [dx, dy] = [b[0] - a[0], b[1] - a[1]], k = Math.max(0, Math.min(1, ((x - a[0]) * dx + (y - a[1]) * dy) / (dx * dx + dy * dy || 1))), p = [a[0] + dx * k, a[1] + dy * k], far = Math.hypot(p[0] - x, p[1] - y); if (far < best[0]) best = [far, ...p]; } return best; },
    // 正跟着手走的那一处（要去的点），页面上的。
    tip: () => { const t = R.tugging()?.what; return t?.got ? toPage(t.got.tip) : null; },
    has: (x, y) => { const b = box(), at = R.ground().toCells(D.camera.fromScreen([x - b.x, y - b.y])), { mask, invert } = R.ring(); return (value(mask, Math.floor(at[0]), Math.floor(at[1])) >= 128) !== invert; },
    line: () => document.querySelector('.im-ring .im-loop').getAttribute('d') ?? '',
    part: (name) => document.querySelector('.im-ring .' + name)?.getAttribute('d') ?? '',
    say: () => [...document.querySelectorAll('.ca-chrome .cc-hint:not([hidden])')].map((one) => one.textContent).join(),
  };
  return null;
})()`;

/** 只有点名才跑，慢；`AREA_SLOW=4` 是主线程慢几倍（Chrome）。 */
const [SPEED, SLOW] = [process.argv.some((one) => /^--only=.*area-speed/.test(one)), Number(process.env.AREA_SLOW ?? 0)];

export const areaSteps = ({ tool, putImage, noPick, DESK, PW, PH, sleep, run, until, shot, layered, visit, settled, onPage, stored, bar, click, each, has, press, page, hold, tapPaper, say, paintedFile, jpgFile, savedFile, said, plugin, SESSION, IOS, WEBKIT, width, height }) => {
  const u = (x, y) => [Math.round(x * PW), Math.round(y * PH)];
  const RING = `${DESK}.ring`;
  const act = (what) => page().act(what);
  const area = (what) => run(`window.__area.${what}`);
  /** 手上的都算完了、画上去了。 */
  async function calm() {
    await until('算完了', () => run(`!${RING}.busy() && ${RING}.tugging() === null && !${RING}.asking()`));
    await run('new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(() => done(null))))');
  }
  const finger = (type, id, [x, y]) => run(`(() => { const at = [${x}, ${y}]; let node = window.__finger; if ('${type}' === 'pointerdown' && ${id} === 41) { node = document.elementFromPoint(...at); while (node.shadowRoot?.elementFromPoint(...at) && node.shadowRoot.elementFromPoint(...at) !== node) node = node.shadowRoot.elementFromPoint(...at); window.__finger = node; }
    node.dispatchEvent(new PointerEvent('${type}', { bubbles: true, composed: true, cancelable: true, clientX: at[0], clientY: at[1], pointerId: ${id}, pointerType: 'touch', isPrimary: ${id} === 41, button: '${type}' === 'pointermove' ? -1 : 0, buttons: '${type}' === 'pointerup' ? 0 : 1 })); return null; })()`);
  /** 按住、挪、松开；`second` 是第二指落下，两指都抬起；`cancel` 是系统收走。 */
  const hand = IOS && WEBKIT
    ? { down: (at) => finger('pointerdown', 41, at), move: (at) => finger('pointermove', 41, at), up: (at) => finger('pointerup', 41, at), cancel: (at) => finger('pointercancel', 41, at), async second(one, two) { await finger('pointerdown', 42, two); await finger('pointerup', 42, two); await finger('pointerup', 41, one); } }
    : IOS
      ? { down: (at) => act({ type: 'touch', how: 'touchStart', points: [at] }), move: (at) => act({ type: 'touch', how: 'touchMove', points: [at] }), up: () => act({ type: 'touch', how: 'touchEnd', points: [] }), cancel: () => act({ type: 'touch', how: 'touchCancel', points: [] }), async second(one, two) { await act({ type: 'touch', how: 'touchStart', points: [one, two] }); await act({ type: 'touch', how: 'touchEnd', points: [] }); } }
      : { down: async ([x, y]) => { await act({ type: 'move', x, y }); await act({ type: 'down', x, y }); }, move: ([x, y]) => act({ type: 'move', how: 'down', x, y }), up: ([x, y]) => act({ type: 'up', x, y }) };
  /** 一路拖过去；`mid` 是按着的时候看一眼。 */
  async function pull(from, to, mid = null, steps = 10) {
    await hand.down(from);
    for (let i = 1; i <= steps; i += 1) await hand.move([from[0] + ((to[0] - from[0]) * i) / steps, from[1] + ((to[1] - from[1]) * i) / steps]);
    let seen = null;
    if (mid) {
      await run('new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(() => done(null))))');
      seen = await mid();
    }
    await hand.up(to);
    await calm();
    return seen;
  }
  /** iPhone 上「＋」「这一层」收下去，画面跟着让回来：连着二十帧不动才算停稳，早点下去会偏。 */
  const still = () => run(`new Promise((done) => { let last = '', same = 0; const look = () => { const { x, y, zoom } = ${DESK}.camera.get(), now = [x, y, zoom].join(); same = now === last ? same + 1 : 0; last = now; if (same < 20) requestAnimationFrame(look); else done(null); }; look(); })`);
  async function enter() {
    await bar('area');
    await until('拿着圈', () => run(`${DESK}.hand.get().tool === 'area'`));
    await still();
    await noPick();
    await run(TOOLS(DESK));
  }
  async function start(name) {
    const file = name ? { name } : await layered();
    await visit(file.name);
    await enter();
    return file;
  }
  /** 点一下照片上的一处（画布坐标）。 */
  async function tap(point) {
    await noPick();
    await press(...await onPage(point));
    await calm();
  }
  async function frame(from, to, mid) { return pull(await onPage(from), await onPage(to), mid); }
  /** 选着照片上的一处，说一句、先记下。 */
  async function remark(point, text) {
    await tapPaper(point);
    await say(text);
    await run(`(${DESK}.remarks.comments.store.getState().setActive(null), null)`);
    await run(`(${DESK}.hold({}), null)`);
  }
  const words = (label) => click('.ca-chrome .cc-bar button', label);
  const undo = async () => { await click('.ca-chrome [data-id="undo"]'); await calm(); };
  /** 撤了那一步，圈回到手上。底边跟着换成圈的那一条，等它换完、画面停稳：早量的位置，手落下去已经是别的按钮。 */
  const undoToRing = async () => {
    await undo();
    await until('圈回到手上', () => run(`${RING}.ring() !== null`));
    await until('底边是圈的那一条', () => has('.ca-chrome .cc-bar [data-id="bigger"]'));
    await still();
  };
  const redo = async () => { await click('.ca-chrome [data-id="redo"]'); await calm(); };
  /** 重做了那一步，圈收走。底边又换回平常的，一样等换完。 */
  const redoAway = async () => {
    await redo();
    await until('手上收走', () => run(`${RING}.ring() === null`));
    await until('底边换回来了', async () => !(await has('.ca-chrome .cc-bar [data-id="bigger"]')));
    await still();
  };
  /** 圈好以后接着做的几颗在哪一条：Mac 贴着圈，iPhone 和撤销、重做一排。 */
  const NEXT = IOS ? '.cc-beside' : '.cc-pop';
  /** 收掉「这一层」那一块。 */
  async function closed() {
    await run('(window.__codaArtifacts.chrome.close(), null)');
    await until('收起来了', async () => !(await has('[data-tune-panel]')));
    await sleep(300);
  }
  /** 拿手上这一圈加一层调色，回它的编号。 */
  async function spotted(id) {
    await click(`.ca-chrome ${NEXT} [data-id="spot"]`);
    return until('加上了', async () => Object.keys(await stored(id)).find((one) => one.startsWith('spot-')));
  }
  /** 选中这一层，点「改圈」。 */
  async function fix(key) {
    await run(`(${DESK}.hold({ picked: { id: '${key}', p: null } }), null)`);
    if (IOS) await closed();
    await click('.ca-chrome .cc-pop [data-id="mend"]');
    await until('圈在手上', () => run(`${RING}.mend.now()?.layer === '${key}' && ${RING}.ring() !== null`));
    await run(TOOLS(DESK));
    await calm();
    await sleep(300);
  }
  const near = (a, b, slack, what) => assert.ok(a && b && Math.hypot(a[0] - b[0], a[1] - b[1]) <= slack, `${what}：${a} 离 ${b} 太远`);
  /** 看得见的一颗在哪，按字。 */
  const boxes = (within) => each(`${within} button`, '(node) => { const { left, top, right, bottom } = node.getBoundingClientRect(), look = getComputedStyle(node); return [node.textContent.trim() || node.getAttribute("aria-label"), [left, top, right, bottom], look.visibility !== "hidden" && look.display !== "none" && right > left && bottom > top]; }');
  const step = (id, title, walk, more = {}) => ({ id: `area-${id}`, title: `圈一块：${title}`, run: walk, ...more });

  return [
    step('box', '拖出一个框，四角四边能拖，按在里面整个挪；画着的在后台线程里算', async () => {
      await start();
      assert.equal(await run(`${RING}.where()`), 'thread', '后台线程没起来');
      assert.ok((await each('.ca-chrome .cc-bar', '(node) => node.textContent')).join().includes('拖出一个框'));
      await shot('圈一块-0-刚进来');
      const [a, b] = [u(0.3, 0.3), u(0.6, 0.55)];
      await frame(a, b, () => shot('圈一块-1-正拖着框'));
      const live = await run(`${RING}.live()`);
      assert.ok(live.every((v, i) => Math.abs(v - [...a, ...b][i]) <= 3 / 0.2), `框在 ${live}`);
      assert.notEqual(await area("part('im-f-grip')"), '', '四角的把手');
      await shot('圈一块-2-框');
      const sums = [await area('sum()')];
      const changed = async (what) => { const now = await area('sum()'); assert.ok(!sums.includes(now), `${what}没变`); sums.push(now); };
      const corner = await onPage([live[2], live[3]]);
      await pull(corner, [corner[0] + 24, corner[1] + 18]);
      await changed('拉角');
      const wide = await run(`${RING}.live()`), side = await onPage([wide[0], (wide[1] + wide[3]) / 2]);
      await pull(side, [side[0] - 20, side[1] + 30]);
      await changed('拉边');
      const next = await run(`${RING}.live()`);
      assert.deepEqual([next[1], next[2], next[3]], [wide[1], wide[2], wide[3]], '拉一条边，别的三条不动');
      const middle = await onPage([(next[0] + next[2]) / 2, (next[1] + next[3]) / 2]);
      await pull(middle, [middle[0] + 15, middle[1] - 25]);
      await changed('整个挪');
      const slid = await run(`${RING}.live()`);
      assert.ok(Math.abs(slid[2] - slid[0] - next[2] + next[0]) < 1e-6 && Math.abs(slid[3] - slid[1] - next[3] + next[1]) < 1e-6, '挪了大小不变');
      for (let i = sums.length - 2; i >= 0; i -= 1) { await undo(); assert.equal(await area('sum()'), sums[i], `撤到第 ${i} 步`); }
      assert.deepEqual(await run(`${RING}.live()`), live, '撤回来还是一个能拉的框');
      await undo();
      assert.equal(await run(`${RING}.ring()`), null, '第一步也撤得掉');
      assert.equal(await run(`${DESK}.hand.get().tool`), 'area');
    }),
    step('tap', '点一下就圈住，说一次怎么拖；点圈外换一处；撤回上一处', async () => {
      await start();
      await said(true);
      await tap(u(0.4, 0.4));
      const one = await area('sum()');
      assert.ok(one !== 0 && (await run(`${RING}.live()`)) === null);
      assert.ok((await said()).includes('按住边线拖，能往外拉、往里推'), (await said()).join('／'));
      if (IOS) assert.notEqual(await area("part('im-f-grip')"), '', '线上有短条');
      await shot('圈一块-3-点出来的');
      await until('那一句收了', async () => (await area('say()')) === '', 15_000);
      await said(true);
      await tap(u(0.85, 0.85));
      assert.notEqual(await area('sum()'), one);
      assert.ok(!(await said()).includes('按住边线拖，能往外拉、往里推'), '只说一次');
      await undo();
      assert.equal(await area('sum()'), one);
    }),
    step('edge', '按住边线拖：线跟手，松手不跳，没碰到的一格不变；拖出去又拖回来是原样；来回十趟边不变宽', async () => {
      await start();
      await tap(u(0.5, 0.5));
      const [cx, cy] = await onPage(u(0.5, 0.5));
      const first = await area('sum()');
      for (const [what, side, by, off] of [['往外拉', [-1, 0], [-34, 6], [-5, 3]], ['往里推', [0, -1], [6, 30], [3, 4]], ['往外拉一大截', [1, 0], [58, -20], [4, -3]]]) {
        await area('keep()');
        const [, ex, ey] = await area(`edge(${cx + side[0] * 300}, ${cy + side[1] * 300})`);
        const from = [ex + off[0], ey + off[1]], to = [from[0] + by[0], from[1] + by[1]];
        const seen = await pull(from, to, async () => { await shot(`圈一块-4-${what}`); return { tip: await area('tip()'), line: await area("part('im-live')"), pop: await each(`.ca-chrome ${NEXT}`, '(node) => getComputedStyle(node).opacity'), glass: await each('.im-glass:not([hidden])', '() => 1') }; });
        // 起手先吃掉一小段，后来追上：线和手指差的就是按下时差的。
        near(seen.tip, [to[0] - off[0], to[1] - off[1]], 6, `${what}：线跟着手`);
        assert.ok(seen.line.length > 20, `${what}：会动的那一段描着`);
        assert.equal(seen.glass.length, IOS ? 1 : 0, '放大镜');
        const { more, less, box } = await area('diff()');
        if (what === '往里推') assert.ok(less > 50 && more * 200 < less, `推：多 ${more} 少 ${less}`);
        else assert.ok(more > 50, `拉：多 ${more} 少 ${less}`);
        const reach = Math.hypot(...by) + 130;
        assert.ok(box[0] > from[0] - reach && box[2] < from[0] + reach && box[1] > from[1] - reach && box[3] < from[1] + reach, `${what}：变到 ${box}，手在 ${from}`);
        const [far] = await area(`edge(${to[0] - off[0]}, ${to[1] - off[1]})`);
        assert.ok(far < 6, `${what}：松手以后线离手 ${far}`);
      }
      await shot('圈一块-5-拖过三处');
      assert.notEqual(await area('sum()'), first);
      // 拖出去又拖回来。
      const before = await area('sum()'), [, x, y] = await area(`edge(${cx}, ${cy + 300})`), n = await run(`${RING}.steps().undo`);
      await hand.down([x, y]);
      for (const k of [10, 25, 40, 25, 10, 2, 0]) await hand.move([x, y + k]);
      await hand.up([x, y]);
      await calm();
      const after = await area('sum()');
      assert.ok(n);
      if (after !== before) { await area('keep()'); await undo(); const { more, less } = await area('diff()'); assert.ok(more + less < 40, `拖回原处差了 ${more + less} 格`); }
      return null;
    }),
    step('cancel', '又来一根手指、系统收走、Esc：手上的一下不算，线回到按下以前', async () => {
      await start();
      await tap(u(0.5, 0.5));
      const [cx, cy] = await onPage(u(0.5, 0.5)), sum = await area('sum()'), line = await area('line()');
      const half = async (after) => {
        const [, x, y] = await area(`edge(${cx - 300}, ${cy})`);
        await hand.down([x, y]);
        for (let i = 1; i <= 6; i += 1) await hand.move([x - i * 6, y]);
        await until('正拖着', () => run(`${RING}.tugging() !== null`));
        await after([x - 36, y]);
        await calm();
        assert.equal(await area('sum()'), sum);
      };
      if (IOS) {
        await half((at) => hand.second(at, [at[0] + 120, at[1] + 90]));
        await half((at) => hand.cancel(at));
      } else await half(async (at) => { await act({ type: 'key', key: 'Escape' }); assert.equal(await run(`${RING}.tugging()`), null); await hand.up(at); });
      if (!IOS) assert.equal(await area('line()'), line, '线回到按下以前');
      // 还能接着拖。
      const [, x, y] = await area(`edge(${cx - 300}, ${cy})`);
      await pull([x, y], [x - 30, y]);
      assert.notEqual(await area('sum()'), sum, '以后的拖不动了');
    }),
    step('fix', '加一块、减一块、大一圈、小一圈、反过来，一步一步退到底再重做回来', async () => {
      await start();
      await tap(u(0.4, 0.45));
      const sums = [await area('sum()')], look = [await run(`${RING}.ring().invert`)];
      const mark = async (what, same = false) => { const now = await area('sum()'); assert.equal(now === sums.at(-1), same, `${what}：${same ? '圈不该变' : '没变'}`); sums.push(now); look.push(await run(`${RING}.ring().invert`)); };
      await words('加一块');
      await until('亮着', () => run(`${RING}.mode() === 'add'`));
      assert.equal(await area('say()'), '点一样东西，或拖个框，加进来');
      await shot('圈一块-6-加一块亮着');
      await frame(u(0.7, 0.2), u(0.85, 0.35), () => shot('圈一块-7-正加着'));
      await mark('加一块');
      assert.equal(await run(`${RING}.mode()`), null, '加完自己灭');
      const [ax, ay] = await onPage(u(0.78, 0.28));
      assert.ok(await area(`has(${ax}, ${ay})`), '加进来的那一处');
      await words('减一块');
      await until('亮着', () => run(`${RING}.mode() === 'sub'`));
      const cut = await frame(u(0.3, 0.4), u(0.42, 0.5), async () => { await shot('圈一块-8-正减着'); return area("part('im-more')"); });
      assert.notEqual(cut, '', '正减着的框');
      await mark('减一块');
      const [bx, by] = await onPage(u(0.36, 0.45));
      assert.ok(!(await area(`has(${bx}, ${by})`)), '减掉的那一处');
      await words('大一圈'); await calm(); await mark('大一圈');
      await words('大一圈'); await calm(); await mark('再大一圈');
      await words('小一圈'); await calm();
      assert.equal(await area('sum()'), sums.at(-2), '大两圈再小一圈，就是大一圈');
      sums.push(await area('sum()')); look.push(false);
      await words('小一圈'); await calm(); await words('小一圈'); await calm();
      sums.push(null, await area('sum()')); look.push(null, false);
      await words('反过来'); await calm(); await mark('反过来', true);
      assert.equal(look.at(-1), true);
      await shot('圈一块-9-反过来');
      await shot('圈一块-9-加减过');
      for (let i = sums.length - 2; i >= 0; i -= 1) {
        await undo();
        if (sums[i] !== null) assert.deepEqual([await area('sum()'), await run(`${RING}.ring().invert`)], [sums[i], look[i]], `撤到第 ${i} 步`);
      }
      for (let i = 1; i < sums.length; i += 1) {
        await redo();
        if (sums[i] !== null) assert.deepEqual([await area('sum()'), await run(`${RING}.ring().invert`)], [sums[i], look[i]], `重做到第 ${i} 步`);
      }
      assert.equal(await run(`${RING}.steps().redo`), false);
    }),
    step('flip', '反过来：抠出来、撤销；反过来以后加一块、减一块、大一圈，一直是反着的', async () => {
      const { id } = await start();
      const flipped = async () => {
        await tap(u(0.5, 0.45));
        await words('反过来'); await calm();
        assert.equal(await run(`${RING}.ring().invert`), true);
        const [x, y] = await onPage(u(0.5, 0.45));
        assert.equal(await area(`has(${x}, ${y})`), false, '点着的那一处到了圈外');
      };
      await flipped();
      await shot('圈一块-30-反过来');
      await click(`.ca-chrome ${NEXT} [data-id="keep"]`);
      const cut = await until('抠出来了', async () => (await stored(id)).photo.area);
      assert.equal(cut.invert, true);
      await settled();
      await shot('圈一块-31-反着抠出来');
      await click('.ca-chrome [data-id="undo"]');
      await until('撤掉了', async () => (await stored(id)).photo.area === undefined);
      await until('反着的那一圈回到手上', () => run(`${RING}.ring()?.invert === true`));
      await until('底边是圈的那一条', () => has('.ca-chrome .cc-bar [data-id="invert"]'));
      await still();
      let sum = await area('sum()');
      // 加减、大一圈以后「反着的」化进蒙版里了，看圈住的还是不是外面那一片。
      const ringed = async (at) => area(`has(${(await onPage(at)).join(', ')})`);
      const changed = async (what) => { const now = await area('sum()'); assert.notEqual(now, sum, `${what}：没变`); assert.equal(await ringed(u(0.85, 0.2)), true, `${what}以后外面那一片还圈着`); sum = now; };
      await words('加一块');
      await until('亮着', () => run(`${RING}.mode() === 'add'`));
      await frame(u(0.45, 0.4), u(0.55, 0.5));
      await changed('加一块');
      assert.equal(await ringed(u(0.5, 0.45)), true, '加进来的那一处');
      await words('减一块');
      await until('亮着', () => run(`${RING}.mode() === 'sub'`));
      await frame(u(0.1, 0.65), u(0.25, 0.85));
      await changed('减一块');
      assert.equal(await ringed(u(0.17, 0.75)), false, '减掉的那一处');
      await words('大一圈'); await calm();
      await changed('大一圈');
      await shot('圈一块-32-反过来以后加减过');
    }),
    step('narrow', '最窄的手机：那一排横着滑、露出半个字，「取消」一直看得到，字和按的地方不缩；横过来一排放得下', async () => {
      await start();
      await tap(u(0.5, 0.45));
      const row = () => each('.ca-chrome .cc-bar', '(bar) => { const box = bar.getBoundingClientRect(); return { over: bar.scrollWidth - bar.clientWidth, left: box.left, right: box.right, hint: bar.classList.contains("cc-more-r"), items: Object.fromEntries([...bar.querySelectorAll("button")].map((one) => { const { left, right, top, height } = one.getBoundingClientRect(); return [one.textContent.trim(), { left, right, top, height, font: getComputedStyle(one).fontSize }]; })) }; }').then(([one]) => one);
      const size = async (wide, tall) => { await act({ type: 'size', x: wide, y: tall }); await sleep(300); await settled(); await still(); };
      const sound = ({ items }) => {
        assert.deepEqual(Object.keys(items), ['大一圈', '小一圈', '加一块', '减一块', '反过来', '取消']);
        for (const [label, one] of Object.entries(items)) {
          assert.deepEqual([one.height, one.font, one.top], [44, '15px', items['取消'].top], `「${label}」缩了或换了行`);
          assert.ok(one.right - one.left >= 44, `「${label}」按的地方窄了`);
        }
      };
      const inside = (bar, label) => assert.ok(bar.items[label].left >= bar.left - 0.5 && bar.items[label].right <= bar.right + 0.5, `「${label}」没整个露着：${JSON.stringify(bar.items[label])}`);
      await size(320, 568);
      const narrow = await row();
      await shot('圈一块-33-窄屏');
      sound(narrow);
      assert.ok(narrow.over > 0 && narrow.hint, '该能滑，右头该渐隐');
      inside(narrow, '取消');
      const { '反过来': last, '取消': cancel } = narrow.items;
      assert.ok(last.left + 15 < cancel.left && last.right > cancel.left + 4, `「反过来」该露出一半：${last.left}～${last.right}，「取消」从 ${cancel.left}`);
      await run(`(${'(bar) => { bar.scrollLeft = bar.scrollWidth; }'})([...document.querySelectorAll('*')].flatMap((one) => [...(one.shadowRoot?.querySelectorAll('.cc-bar') ?? [])]).concat([...document.querySelectorAll('.cc-bar')])[0])`);
      await sleep(200);
      const end = await row();
      await shot('圈一块-34-窄屏滑到头');
      inside(end, '取消');
      assert.ok(end.items['反过来'].right <= end.items['取消'].left + 0.5 && !end.hint, '滑到头「反过来」该整个露着');
      await words('反过来'); await calm();
      assert.equal(await run(`${RING}.ring().invert`), true);
      await size(844, 390);
      const wide = await row();
      await shot('圈一块-35-横屏');
      sound(wide);
      assert.ok(wide.over <= 0, '横过来放得下');
      for (const label of Object.keys(wide.items)) inside(wide, label);
      assert.equal(await run(`${RING}.ring().invert`), true, '转屏以后圈还在');
      await size(width, height);
    }, { skip: !IOS || WEBKIT }),
    step('creep', '放大以后把边拖到屏幕边上：画面自己跟着挪，线一直在手底下；松手就停', async () => {
      await start();
      await tap(u(0.5, 0.5));
      await run(`(${DESK}.camera.zoomTo(${DESK}.camera.get().zoom * 3, [(document.querySelector(".im-stage").clientWidth) / 2, 300]), null)`);
      await settled();
      await run('new Promise((done) => setTimeout(() => done(null), 400))');
      const view = () => run(`${DESK}.camera.get()`), wide = await run("document.querySelector('.im-stage').getBoundingClientRect().right");
      // 右边那段边（再往右就出圈了）：不在屏幕里就把照片往左挪着找。
      const [top, bottom] = [height * 0.3, height * 0.65];
      const seek = () => run(`(() => { const { edge, has } = window.__area; let best = null; for (let y = ${top}; y < ${bottom}; y += 12) for (let x = 60; x < ${wide} - 90; x += 12) { const [far, ex, ey] = edge(x, y); if (ex > 60 && ex < ${wide} - 90 && ey > ${top} && ey < ${bottom} && has(ex - 12, ey) && !has(ex + 12, ey) && (!best || far < best[0])) best = [far, ex, ey]; } return best; })()`);
      let spot = await seek();
      for (let i = 0; i < 6 && !spot; i += 1) {
        await run(`(${DESK}.camera.pan(${DESK}.camera.get(), -80, 0), null)`);
        await settled();
        spot = await seek();
      }
      assert.ok(spot, '边不在屏幕里');
      const from = [spot[1], spot[2]], to = [wide - 5, from[1]], first = await view();
      await hand.down(from);
      for (let i = 1; i <= 10; i += 1) await hand.move([from[0] + ((to[0] - from[0]) * i) / 10, from[1]]);
      await until('画面自己挪了', async () => (await view()).x < first.x - 30);
      const [tip, now] = await run(`[window.__area.tip(), ${DESK}.camera.get()]`);
      near(tip, to, 8, '挪着的时候线在手底下');
      assert.ok(Math.abs(now.zoom - first.zoom) < 1e-9, '只挪，不放大缩小');
      await shot('圈一块-17-拖到屏幕边上');
      await hand.up(to);
      await calm();
      const stopped = await view();
      await sleep(300);
      assert.deepEqual(await view(), stopped, '松手就停');
      assert.ok((await area(`edge(${to.join(', ')})`))[0] < 8, '松手以后线还在那儿');
    }),
    step('keys', '指针换样子、线边上描粗；⇧ 加、⌘Z 退；Esc 一层一层退', async () => {
      await start();
      await tap(u(0.5, 0.5));
      const [cx, cy] = await onPage(u(0.5, 0.5)), sum = await area('sum()'), [, x, y] = await area(`edge(${cx - 300}, ${cy})`);
      const over = async (at) => { await act({ type: 'move', x: at[0], y: at[1] }); await sleep(60); return run("getComputedStyle(document.querySelector('.im-stage')).cursor"); };
      assert.equal(await over([x - 4, y]), 'grab');
      assert.ok((await area("part('im-live')")).length > 20, '描粗了一段');
      await shot('圈一块-10-停在线上');
      assert.equal(await over([cx, cy]), 'move');
      assert.equal(await area("part('im-live')"), '');
      assert.notEqual(await over([x - 60, y]), 'grab');
      await act({ type: 'shift', how: 'down' });
      await until('按着 ⇧ 亮着「加一块」', () => run(`${RING}.mode() === 'add'`));
      const [a, b] = [await onPage(u(0.94, 0.95)), await onPage(u(0.8, 0.78))];
      await act({ type: 'drag', x: a[0], y: a[1], toX: b[0], toY: b[1], shift: true });
      await act({ type: 'shift', how: 'up' });
      await calm();
      assert.notEqual(await area('sum()'), sum);
      assert.equal(await run(`${RING}.mode()`), null);
      await act({ type: 'key', key: 'z', meta: true });
      await calm();
      assert.equal(await area('sum()'), sum, '⌘Z 退一步');
      await words('减一块');
      const escape = () => act({ type: 'key', key: 'Escape' });
      await escape();
      assert.deepEqual([await run(`${RING}.mode()`), await area('sum()')], [null, sum], '先灭灯');
      await escape();
      assert.deepEqual([await run(`${RING}.ring()`), await run(`${DESK}.hand.get().tool`)], [null, 'area'], '再放下圈');
      await escape();
      assert.equal(await run(`${DESK}.hand.get().tool`), null, '最后放下「圈一块」');
    }, { skip: IOS || WEBKIT }),
    step('bars', '两条按钮都放得下、互不叠着，「取消」看得见；提示条让手穿过去；批注标记让开，放下又回来', async () => {
      const { name } = await layered();
      await visit(name);
      const pinned = `([...document.querySelectorAll('*')].flatMap((one) => (one.shadowRoot ? [...one.shadowRoot.querySelectorAll('[data-comment-pin]')] : [])).concat([...document.querySelectorAll('[data-comment-pin]')]).filter((one) => { const look = getComputedStyle(one); return one.getClientRects().length > 0 && look.visibility !== 'hidden'; }).length)`;
      await remark(u(0.2, 0.7), '这儿再亮一点');
      await until('有标记', async () => (await run(pinned)) === 1);
      await enter();
      await until('标记让开了', async () => (await run(pinned)) === 0);
      await tap(u(0.5, 0.5));
      await sleep(300);
      const [bottom, around] = [await boxes('.ca-chrome .cc-bar'), await boxes(`.ca-chrome ${NEXT}`)];
      const shown = [...bottom, ...around].filter(([, , on]) => on);
      const names = shown.map(([label]) => label);
      for (const label of ['大一圈', '小一圈', '加一块', '减一块', '取消', '抠出来', '说一句', '反过来']) assert.ok(names.some((one) => one.includes(label)), `没有「${label}」：${names}`);
      assert.ok(names.some((one) => /^只调这(一)?块/.test(one)), names.join());
      assert.ok(!names.some((one) => one === '完成'), '这里只有「取消」');
      for (const [label, [l, t, r, b]] of shown) assert.ok(l >= 0 && t >= 0 && r <= width && b <= height, `「${label}」出了屏幕：${[l, t, r, b]}`);
      // 手指按的地方：底边那一条上每一颗宽高都不小于 44。
      if (IOS) for (const [label, [l, t, r, b]] of bottom.filter(([, , on]) => on)) assert.ok(r - l >= 44 && b - t >= 44, `「${label}」按的地方只有 ${r - l}×${b - t}`);
      // 最窄的手机上那一条横着滑，「取消」钉在右头、盖着滑到它底下的：只放过这一处。
      const pinned_ = await has('.ca-chrome .cc-bar.cc-pin');
      for (const [i, [one, p]] of shown.entries()) for (const [two, q] of shown.slice(i + 1)) if (!(pinned_ && two === '取消')) assert.ok(Math.min(p[2], q[2]) - Math.max(p[0], q[0]) < 1 || Math.min(p[3], q[3]) - Math.max(p[1], q[1]) < 1, `「${one}」和「${two}」叠着`);
      // 几条之间也不叠，条里的每一颗都整个露着（放不下的条会自己滚，那也算放不下）。
      const rows = await each('.ca-chrome :is(.cc-bar, .cc-pop, .cc-undo, .cc-beside):not([hidden])', '(node) => { const { left, top, right, bottom } = node.getBoundingClientRect(); return [node.className, [left, top, right, bottom], node.scrollWidth - node.clientWidth]; }');
      await shot('圈一块-11-两条按钮');
      assert.equal(rows.length, IOS ? 3 : 2, rows.map(([what]) => what).join());
      for (const [i, [one, p, more]] of rows.entries()) {
        assert.ok(more <= 0 || (pinned_ && one.includes('cc-bar')), `${one} 里还有 ${more} 点露不出来`);
        for (const [two, q] of rows.slice(i + 1)) assert.ok(Math.min(p[2], q[2]) - Math.max(p[0], q[0]) <= 0 || Math.min(p[3], q[3]) - Math.max(p[1], q[1]) <= 0, `${one} 和 ${two} 叠着：${p} ${q}`);
      }
      if (IOS) { const [a, b] = ['cc-undo', 'cc-beside'].map((name) => rows.find(([what]) => what.includes(name))[1]); assert.ok(Math.abs(a[1] + a[3] - b[1] - b[3]) <= 3, `撤销和接着做的那几颗不在一排：${a} ${b}`); }
      if (page().dark) {
        await page().dark(true);
        await sleep(200);
        await shot('圈一块-11-两条按钮-深色');
        await page().dark(false);
      }
      await run(`(${DESK}.say?.('试一句，看手穿不穿得过去'), null)`);
      await words('加一块');
      await until('有一句提示', async () => (await area('say()')) !== '');
      assert.deepEqual(await each('.ca-chrome .cc-hint', '(node) => getComputedStyle(node).pointerEvents'), ['none']);
      await words('加一块');
      await words('取消');
      await until('放下了', () => run(`${DESK}.hand.get().tool === null`));
      await until('标记回来了', async () => (await run(pinned)) === 1);
      await until('线也收了', () => run(`document.querySelector('.im-ring').style.display === 'none'`));
    }),
    step('save', '只调这一块：框照旧存一圈点，改过形状的存蒙版；画着的就是写进文件的；撤了圈回到手上，重做又收走', async () => {
      const { name, id } = await start();
      const spots = async () => Object.entries(await stored(id)).filter(([key]) => key.startsWith('spot-'));
      await frame(u(0.55, 0.3), u(0.8, 0.5));
      await words('大一圈'); await calm();
      assert.ok(await run(`${RING}.live() !== null`), '框大一圈还是框');
      await click(`.ca-chrome ${NEXT} [data-id="spot"]`);
      const [, plain] = (await until('加上了', async () => { const all = await spots(); return all.length === 1 && all; }))[0];
      assert.ok(plain.area.type === 'polygon' && plain.area.points.length === 4);
      const [xs, ys] = [0, 1].map((i) => plain.area.points.map((p) => p[i]));
      assert.ok(Math.min(...xs) < 0.55 * PW && Math.max(...xs) > 0.8 * PW && Math.min(...ys) < 0.3 * PH && Math.max(...ys) > 0.5 * PH, '大过一圈的框');
      await until('开了「这一层」', () => has('[data-id="flip"]'));
      await shot('圈一块-12-只调这一块');
      if (IOS) await closed();
      await undoToRing();
      assert.deepEqual([(await spots()).length, await run(`${RING}.live() !== null`)], [0, true]);
      await words('减一块');
      await frame(u(0.9, 0.56), u(0.74, 0.46)); // 右下角：上面压着贴身那条
      assert.equal(await run(`${RING}.ring().area`), null, '减掉一角就不是框了');
      const sum = await area('sum()');
      await click(`.ca-chrome ${NEXT} [data-id="spot"]`);
      const [[key, made]] = await until('加上了', async () => { const all = await spots(); return all.length === 1 && all; });
      assert.deepEqual([made.area.type, /^[0-9a-f]{64}$/.test(made.area.px)], ['pixels', true]);
      await settled();
      // 存下的描出来的线，和手上那条是同一条：放在同一个镜头底下比。
      const drawnLine = () => run(`(() => { const D = ${DESK}, all = ${RING}.rims.layer(D.docs(), D.layer('${key}')); return all && JSON.stringify(all); })()`);
      if (IOS) await closed();
      await settled();
      const first = await until('描好了', drawnLine);
      await undoToRing();
      assert.equal(await area('sum()'), sum);
      await redoAway();
      await until('重做了', async () => (await spots()).length === 1);
      await visit(name);
      await until('图层在', () => run(`Boolean(${DESK}.layer('${key}'))`));
      await settled();
      assert.equal(await until('描好了', drawnLine), first, '关掉再打开，线不是同一条');
    }),
    step('crop', '圈一块做完再去裁剪，在裁剪那一屏里一直撤到加它的那一步：层撤掉了，圈不跑到裁剪后面的手上', async () => {
      const { id } = await start();
      const spots = async () => Object.keys(await stored(id)).filter((key) => key.startsWith('spot-')).length;
      await tap(u(0.35, 0.4));
      await click(`.ca-chrome ${NEXT} [data-id="spot"]`);
      await until('加上了', async () => (await spots()) === 1);
      if (IOS) await closed();
      await still();
      await bar('crop');
      await until('进了裁剪', () => run(`${DESK}.crop.on()`));
      await still();
      await click('.ca-chrome [data-id="undo"], [data-crop-panel] [data-id="undo"]');
      await until('撤了', async () => (await spots()) === 0);
      await settled();
      await shot('圈一块-27-裁剪里撤');
      const now = () => run(`[${DESK}.crop.on(), ${DESK}.hand.get().tool, ${RING}.ring() === null]`);
      assert.deepEqual(await now(), [true, null, true]);
      await run(`(${DESK}.crop.leave(), null)`);
      await until('出来了', () => run(`!${DESK}.crop.on()`));
      assert.deepEqual(await now(), [false, null, true]);
    }),
    step('again', '在一处连着点撤销，底下换了几条也一直是撤销：圈一格没被改，撤到头就停；重做一路回到最后。没圈、有圈、改圈，撤销待在同一处', async () => {
      const { id } = await start();
      const spots = async () => Object.entries(await stored(id)).filter(([key]) => key.startsWith('spot-'));
      const pair = () => run(`[...document.querySelectorAll('.ca-chrome .cc-undo button')].map((node) => { const { x, y, width, height } = node.getBoundingClientRect(); return [node.textContent, x, y, width, height].join(); })`);
      const places = IOS ? [await pair()] : [];
      await frame(u(0.5, 0.3), u(0.75, 0.5));
      const sums = [await area('sum()')];
      await words('大一圈'); await calm();
      sums.push(await area('sum()'));
      await words('减一块');
      await frame(u(0.88, 0.58), u(0.69, 0.46));
      sums.push(await area('sum()'));
      await words('减一块');
      if (IOS) places.push(await pair());
      await click(`.ca-chrome ${NEXT} [data-id="spot"]`);
      const [key] = (await until('加上了', async () => { const all = await spots(); return all.length === 1 && all; }))[0];
      await until('开了「这一层」', () => has('[data-id="flip"]'));
      await run(`(${DESK}.attempt('${key}', { 'adjust.light': 37 }, false), ${DESK}.settle(), null)`);
      await until('拨了', async () => (await spots())[0][1].adjust.light === 37);
      await settled();
      const made = JSON.stringify((await spots())[0]);
      const line = () => run(`(() => { const all = ${RING}.rims.layer(${DESK}.docs(), ${DESK}.layer('${key}')); return all && JSON.stringify(all); })()`);
      const rim = await until('描好了', line);
      /** 在一颗撤销正中隔 120 毫秒连着点，点到头还多点几下。`late` 是后台答得慢，头九百毫秒的都扣着。回答手上的圈先后换成过哪几个样子；机器忙、有两下隔远了的是 `null`。 */
      async function hammer(selector, late) {
        const [x, y] = await run(`(() => { const { x, y, width, height } = document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect(); return [x + width / 2, y + height / 2]; })()`);
        await run("(window.__ups = [], window.__upping ??= (addEventListener('pointerup', (event) => window.__ups.push(event.timeStamp), true), true), null)");
        await run(`(window.__rings = [], window.__ringing = ${DESK}.hand.subscribe(({ ring }) => { const sum = ring ? window.__area.sum() : 0; if (sum !== window.__rings.at(-1)) window.__rings.push(sum); }), null)`);
        if (late) setTimeout(hold('/act'), 900);
        for (let i = 0; i < 16 + (late ? 8 : 0); i += 1) {
          await press(x, y);
          await sleep(120);
        }
        await calm();
        const seen = await run('(window.__ringing(), window.__rings)');
        const ups = await run('window.__ups');
        return ups.some((t, i) => i > 0 && t - ups[i - 1] > 450) ? null : seen;
      }
      async function back() {
        for (let i = 0; i < 12 && await run(`Boolean(${RING}.steps().redo || ${DESK}.steps().redo)`); i += 1) {
          await click('.ca-chrome [data-id="redo"]');
          await calm();
          await until('重做办完了', () => run(`${DESK}.layers.caughtUp()`));
        }
        await until('重做回到最后', async () => JSON.stringify((await spots())[0]) === made);
        await settled();
        assert.equal(await until('描好了', line), rim, '重做回来，线不是同一条');
      }
      async function all(selector, name, late = false) {
        for (let i = 0; ; i += 1) {
          assert.ok(await has(selector), `${name}：没有那颗撤销`);
          const seen = await hammer(selector, late);
          if (seen) {
            assert.deepEqual(seen.filter((sum, i) => i > 0 || sum !== 0), [...sums.toReversed(), 0], `${name}：圈一步一步退，不多不少，没被改成别的样子`);
            assert.deepEqual([(await spots()).length, await run(`[${DESK}.hand.get().tool, ${RING}.ring() === null, ${RING}.steps().undo]`)], [0, ['area', true, false]], `${name}：没撤到头`);
            await shot(`圈一块-28-${name}`);
            return back();
          }
          assert.ok(i < 4, `${name}：机器太忙，五回都有两下隔了半秒`);
          await back();
          if (selector.includes('im-foot') && !(await has(selector))) await opened();
        }
      }
      async function opened() {
        await run(`(${DESK}.hold({ picked: { id: '${key}', p: null } }), window.__codaArtifacts.chrome.open('layers'), null)`);
        await until('开着', () => has('.im-foot [data-id="undo"]'));
        await sleep(300);
      }
      if (IOS) {
        await opened();
        await all('.im-foot [data-id="undo"]', '从「这一层」底下连着撤');
        if (await has('.im-foot [data-id="undo"]')) await closed();
        await still();
        await until('撤销在左下', () => has('.ca-chrome .cc-undo [data-id="undo"]'));
        await all('.ca-chrome .cc-undo [data-id="undo"]', '从左下角连着撤');
        await still();
        await all('.ca-chrome .cc-undo [data-id="undo"]', '后台答得慢，从左下角连着撤', true);
        await fix(key);
        places.push(await pair());
        assert.deepEqual(places, Array(3).fill(places[0]), '撤销、重做挪了地方');
        assert.ok(places[0].length === 2 && places[0].every((one) => one.startsWith(',')), `带着字：${places[0]}`);
      } else await all('.ca-chrome .cc-bar [data-id="undo"]', '在底边连着撤');
    }),
    step('mend', '改圈：拖着改画面跟着，取消什么都不留；完成是一步，撤得回去；改着时 ⌘Z 退到改之前就停', async () => {
      const { id } = await start();
      await tap(u(0.35, 0.4));
      const key = await spotted(id), was = (await stored(id))[key];
      await fix(key);
      await shot('圈一块-18-改圈');
      if (IOS) assert.deepEqual(await each('.ca-chrome .cc-beside button', '(node) => node.textContent.trim()'), ['取消', '完成']);
      const [cx, cy] = await onPage(u(0.35, 0.4)), sum = await area('sum()');
      const outward = async () => { const [, x, y] = await area(`edge(${cx + 300}, ${cy})`); await pull([x + (IOS ? 4 : 1), y], [x + 34, y + 4]); };
      await outward();
      const pulled = await area('sum()');
      assert.notEqual(pulled, sum);
      assert.deepEqual((await stored(id))[key], was, '没按完成就写了');
      await undo();
      assert.deepEqual([await area('sum()'), await run(`${DESK}.steps().undo`), (await stored(id))[key] !== undefined], [sum, false, true]);
      await redo();
      assert.equal(await area('sum()'), pulled);
      await shot('圈一块-19-改圈拖过');
      await click('.ca-chrome button', '取消');
      await until('放下了', () => run(`${DESK}.hand.get().tool === null`));
      assert.deepEqual((await stored(id))[key], was);
      await fix(key);
      assert.equal(await area('sum()'), sum, '再拿起来还是原来那一圈');
      await click('.ca-chrome button', '完成');
      await until('放下了', () => run(`${DESK}.hand.get().tool === null`));
      assert.deepEqual((await stored(id))[key], was, '没改过也写了');
      await fix(key);
      await outward();
      await click('.ca-chrome button', '完成');
      const now = await until('写回去了', async () => { const one = (await stored(id))[key]; return one.area.type === 'pixels' && one; });
      assert.deepEqual([now.area.about, now.area.feather], [was.area.about, was.area.feather]);
      await settled();
      await shot('圈一块-20-改好了');
      await until('选中着那一层', () => run(`${DESK}.hand.get().picked?.id === '${key}'`));
      await undo();
      await until('撤回去了', async () => (await stored(id))[key].area.type === 'polygon');
      assert.deepEqual((await stored(id))[key], was);
      // 改到一半去开别的一块，算完成。
      await fix(key);
      await outward();
      await click('.ca-chrome .cc-tr button', '批注');
      await until('写回去了', async () => (await stored(id))[key].area.type === 'pixels');
      await until('放下了', () => run(`${DESK}.hand.get().tool === null && ${RING}.mend.now() === null`));
    }),
    step('keep', '抠出来：外面没了；改圈时先整张显出来；回到整张；JPG 说得出外面是白的（重开还在，回到整张没了），另存成 PNG，原来那份没动', async () => {
      const { id } = await start();
      await tap(u(0.5, 0.5));
      await words('大一圈'); await calm();
      await click(`.ca-chrome ${NEXT} [data-id="keep"]`);
      const cut = await until('抠出来了', async () => (await stored(id)).photo.area);
      assert.deepEqual([cut.type, cut.feather], ['pixels', 1]);
      await settled();
      await shot('圈一块-21-抠出来');
      assert.equal(await area('say()'), '', '圈放下了，还挂着怎么拖');
      assert.ok(!(await has('.ca-chrome [data-id="as-png"]')));
      await fix('photo');
      await settled();
      await shot('圈一块-22-改抠过的');
      await click('.ca-chrome button', '取消');
      await until('放下了', () => run(`${DESK}.hand.get().tool === null`));
      await closed();
      await click('.ca-chrome .cc-pop button', '回到整张');
      await until('整张了', async () => (await stored(id)).photo.area === undefined);

      const jpg = '抠它.jpg', other = await jpgFile(jpg);
      await visit(jpg);
      await enter();
      await tap(u(0.5, 0.5));
      await words('大一圈'); await calm();
      await click(`.ca-chrome ${NEXT} [data-id="keep"]`);
      await until('抠出来了', async () => (await stored(other)).photo.area);
      await until('说得出外面是白的', async () => (await each('.ca-chrome .cc-notice')).join().includes('JPG 的外面是白的，要透明就另存成 PNG'));
      await settled();
      await shot('圈一块-24-抠出来-JPG');
      await undoToRing();
      await until('撤了就不说了', async () => !(await each('.ca-chrome .cc-notice')).join().includes('白的'));
      await redoAway();
      await until('重做了', async () => (await stored(other)).photo.area);
      await until('重做回来又说', async () => (await each('.ca-chrome .cc-notice')).join().includes('白的'));
      await undoToRing();
      await click(`.ca-chrome ${NEXT} [data-id="keep"]`);
      await until('又说', async () => (await each('.ca-chrome .cc-notice')).join().includes('白的'));
      // 照图现在的样子给：重开还在，回到整张就没了，撤回来又有。
      await plugin.buffer.flush(other);
      await visit(jpg);
      await until('重开还说', async () => (await each('.ca-chrome .cc-notice')).join().includes('白的'));
      await tapPaper(u(0.5, 0.5));
      await click('.ca-chrome .cc-pop button', '回到整张');
      await until('整张了就不说了', async () => !(await each('.ca-chrome .cc-notice')).join().includes('白的'));
      await undo();
      await until('撤回来又说', async () => (await each('.ca-chrome .cc-notice')).join().includes('白的'));
      await plugin.buffer.flush(other);
      const before = await savedFile(jpg);
      await click('.ca-chrome .cc-notice button', '另存');
      await until('换到新的那份', () => run(`${DESK}?.paper()?.kind === 'png'`), 15_000);
      await settled();
      await shot('圈一块-25-另存成了PNG');
      assert.ok((await savedFile(jpg)).equals(before), '原来那份动了');
      // 新的那份：圈里实着，圈外面是空的。
      const { w, h, data } = await look(await savedFile('抠它 2.png'));
      const alpha = ([x, y]) => data[(y * w + x) * 4 + 3];
      assert.deepEqual([[w >> 1, h >> 1], [4, 4], [w - 5, h - 5], [w >> 1, 4]].map(alpha), [255, 0, 0, 0], '圈里、圈外几处有多实');
    }),
    step('remark', '拿这一圈说一句：存下的是真的那一圈；重开以后点开它，画出来的还是那几条线；反过来的多画外面一圈', async () => {
      const { name } = await start();
      await tap(u(0.5, 0.45));
      const [, x, y] = await area(`edge(${(await onPage(u(0.5, 0.45))).map((v, i) => v + (i ? 0 : 300)).join(', ')})`);
      await pull([x + (IOS ? 4 : 1), y], [x + 30, y + 3]);
      await words('反过来'); await calm();
      await shot('圈一块-23-说一句');
      await say('这一块再亮一点', false, NEXT);
      const lines = () => each('.im-over .im-area, .im-ring .im-loop', '(node) => node.getAttribute("d") ?? `M${node.getAttribute("points") ?? ""}`').then((all) => all.filter((d) => d.length > 100));
      await visit(name);
      const thread = await until('批注在', () => run(`(() => { const all = ${DESK}.remarks.comments.store.getState(); const text = JSON.stringify(all); const at = text.indexOf('"type":"pixels"'); return at < 0 ? null : text.slice(at - 40, at + 260); })()`));
      assert.match(thread, /"px":"[0-9a-f]{64}"/);
      assert.match(thread, /"invert":true/);
      await run(`(${DESK}.remarks.comments.store.getState().setActive(${DESK}.remarks.comments.store.getState().threads?.[0]?.id ?? Object.keys(${DESK}.remarks.comments.store.getState().threads ?? {})[0]), null)`);
      const [line] = await until('画着那一圈', async () => { const all = await lines(); return all.length > 0 && all; });
      assert.equal((line.match(/M/g) ?? []).length, 2, '反过来的是两圈');
      await shot('圈一块-26-批注点开');
    }),
    step('cut', '裁过、右转、左右翻、歪着的画面上：点、框、拖都落在手底下；拖过四边的框正好盖住露着的照片', async () => {
      const { name, id } = await layered();
      await plugin.buffer.write(id, [{ op: 'set', path: 'frame', data: { box: { at: u(0.2, 0.1), size: u(0.6, 0.7), tilt: 5 }, pose: { turn: 1, mirror: true }, pad: [40, 60, 40, 60] } }], { actor: 'agent', session: SESSION });
      await visit(name);
      await enter();
      const [w, h] = await run(`(() => { const { w, h } = ${DESK}.plane(); return [w, h]; })()`);
      const p = (x, y) => [w * x, h * y];
      await frame(p(0.35, 0.3), p(0.65, 0.6));
      const [a, b] = [await onPage(p(0.35, 0.3)), await onPage(p(0.65, 0.6))];
      for (const [x, y] of [a, b, [a[0], b[1]], [b[0], a[1]]]) assert.ok((await area(`edge(${x}, ${y})`))[0] < 2, '框的角在手划过的地方');
      await shot('圈一块-13-裁过的');
      await tap(p(0.7, 0.75));
      const at = await onPage(p(0.7, 0.75));
      assert.ok(await area(`has(${at.join(', ')})`));
      const [, x, y] = await area(`edge(${at[0] - 300}, ${at[1]})`);
      const tip = await pull([x + 3, y], [x - 27, y + 12], () => area('tip()'));
      near(tip, [x - 30, y + 12], 6, '线跟着手');
      assert.ok((await area(`edge(${x - 30}, ${y + 12})`))[0] < 6, '松手以后还在那儿');
      await shot('圈一块-14-裁过的拖过');
      // 从左上外面拖到右下外面。
      const before = await run(`${RING}.ground().bounds`);
      await frame([1, 1], [w - 1, h - 1]);
      const live = await run(`${RING}.live()`);
      assert.ok(live.every((v, i) => Math.abs(v - before[i]) < 2), `框 ${live}，露着的 ${before}`);
      const misses = await run(`(() => { const g = ${RING}.ground(), m = ${RING}.ring().mask; let out = 0; for (const [i, a] of g.shown.entries()) { const b = g.shown[(i + 1) % g.shown.length], mid = g.shown.reduce(([x, y], q) => [x + q[0] / g.shown.length, y + q[1] / g.shown.length], [0, 0]); for (let k = 0.02; k < 1; k += 0.02) { const e = [a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k], far = Math.hypot(mid[0] - e[0], mid[1] - e[1]), c = g.toCells([e[0] + (mid[0] - e[0]) / far, e[1] + (mid[1] - e[1]) / far]), [X, Y] = [Math.floor(c[0]) - m.at[0], Math.floor(c[1]) - m.at[1]]; if (!(m.data[Y * m.w + X] > 250)) out += 1; } } return out; })()`);
      assert.equal(misses, 0, '最外一圈没圈实');
      await shot('圈一块-15-盖满');
    }),
    step('big', '长边 8000 的照片，一格是两个点：线和手划的地方差不超过一格', async () => {
      const [w, h] = [8000, 1200], data = new Uint8Array(w * h * 4);
      for (let y = 0; y < h; y += 1) for (let x = 0; x < w; x += 1) { const i = (y * w + x) * 4; data[i] = 60 + ((x >> 6) & 127); data[i + 1] = 90 + ((y >> 4) & 63); data[i + 2] = 130; data[i + 3] = 255; }
      const name = '长照片.png';
      await paintedFile(name, { w, h, data });
      await visit(name);
      await enter();
      const off = (want) => run(`(() => { const want = ${want}; let most = 0; for (const line of ${RING}.drawn(${RING}.ring()).rings) for (const q of line) most = Math.max(most, want(${RING}.ground().toPlane(q))); return most; })()`);
      await tap([3000, 600]);
      assert.equal(await run(`${RING}.ground().cell`), 2);
      const round = await off('([x, y]) => Math.abs(Math.hypot(x - 3000, y - 600) - 240)');
      assert.ok(round > 0 && round <= 2, `圆差了 ${round} 个点`);
      const { zoom } = await run(`${DESK}.camera.get()`);
      await frame([1001, 201], [2101, 901]);
      const box = await run(`${RING}.live()`), square = await off(`([x, y]) => { const [l, t, r, b] = ${JSON.stringify(box)}; return Math.min(Math.hypot(Math.max(0, l - x, x - r), Math.max(0, t - y, y - b)) || 1e9, Math.min(Math.abs(x - l), Math.abs(x - r), Math.abs(y - t), Math.abs(y - b))); }`);
      assert.ok(square <= 2 && Math.abs(box[0] - 1001) <= 1 / zoom + 1, `框差了 ${square} 个点：${box}`);
      await shot('圈一块-16-一格两个点');
    }),
    step('handed', '助手交进来一张抠图：看得见边，人减一块，助手读到减过的、改完写回，撤销只退自己的', async () => {
      // 画的一朵花，绿底；助手的抠图是同一个形状，照透明度。
      const [w, h, name] = [1200, 900, '花.png'];
      const petal = (x, y) => Math.max(...[0, 1, 2, 3, 4, 5].map((k) => { const a = (k * Math.PI) / 3, [cx, cy] = [600 + 190 * Math.cos(a), 450 + 190 * Math.sin(a)]; return (1 - Math.hypot(x - cx, y - cy) / 130) * 130; }), 150 - Math.hypot(x - 600, y - 450));
      const cover = (x, y) => Math.round(255 * Math.max(0, Math.min(1, petal(x, y) / 2 + 0.5)));
      const paint = (colour) => {
        const data = new Uint8Array(w * h * 4);
        for (let y = 0, o = 0; y < h; y += 1) for (let x = 0; x < w; x += 1, o += 4) data.set(colour(x, y), o);
        return { w, h, data };
      };
      const id = await paintedFile(name, paint((x, y) => {
        const a = cover(x + 0.5, y + 0.5) / 255, core = Math.hypot(x - 600, y - 450) < 90;
        const back = [60 + ((x + y) % 23), 120 + (x % 31), 70], front = core ? [240, 190, 40] : [225, 90 + (y % 40), 140];
        return [...back.map((v, i) => Math.round(v + (front[i] - v) * a)), 255];
      }));
      await putImage('花-抠图.png', paint((x, y) => [200, 80, 130, cover(x + 0.5, y + 0.5)]));
      const read = () => tool('read', { file: name, ids: ['photo'] });
      const hand = async (area) => {
        const { layers } = await read();
        const wrote = await tool('write', { file: name, writes: [{ op: 'update', path: 'layers/photo', ifMatch: layers.find((one) => one.id === 'photo').hash, patch: { area } }] });
        assert.equal(wrote.written, true, JSON.stringify(wrote));
        return wrote;
      };
      const wrote = await hand({ src: '花-抠图.png' });
      assert.ok(wrote.picked.photo.percent > 5);
      const px = async () => (await stored(id)).photo.area.px;
      const handed = await px();
      /** 现在助手读到的那一圈在原图 [x, y] 处是多少。 */
      const ringAt = async ([x, y]) => {
        const { ring } = (await read()).full[0], grey = await look(await readFile(ring.src)), [i, j] = [x - ring.box[0], y - ring.box[1]];
        return i < 0 || j < 0 || i >= grey.w || j >= grey.h ? 0 : grey.data[(j * grey.w + i) * 4];
      };
      const [cut, kept, other] = [[790, 450], [600, 450], [410, 450]]; // 右边那一瓣、花心、左边那一瓣
      assert.deepEqual([await ringAt(cut), await ringAt(kept), await ringAt(other)], [255, 255, 255]);
      const done = async () => {
        const before = await px();
        await click('.ca-chrome button', '完成');
        await until('写回去了', async () => (await px()) !== before);
        await until('放下了', () => run(`${DESK}.hand.get().tool === null`));
        await settled();
      };
      const subtract = async (from, to) => {
        await fix('photo');
        await words('减一块');
        await until('亮着', () => run(`${RING}.mode() === 'sub'`));
        await frame(from, to);
      };
      await visit(name);
      await fix('photo');
      assert.notEqual(await area("part('im-loop')") || await area('line()'), '', '看得见边');
      await shot('圈一块-29-助手交的圈');
      await click('.ca-chrome button', '取消');
      await until('放下了', () => run(`${DESK}.hand.get().tool === null`));
      await subtract([700, 300], [900, 600]);
      await done();
      assert.deepEqual([await ringAt(cut), await ringAt(kept), await ringAt(other)], [0, 255, 255], '助手读到的是减过的');
      const reduced = await px();
      assert.notEqual(reduced, handed);
      // 助手从这张接着改（不是自己上回那张）：在减掉的那一块里补回一个圆点，写回。
      const { ring } = (await read()).full[0], grey = await look(await readFile(ring.src));
      const [bx, by] = ring.box;
      await putImage('花-改过.png', { w: grey.w, h: grey.h, data: Uint8Array.from(grey.data, (v, i) => (i % 4 === 3 ? 255 : Math.hypot((i >> 2) % grey.w + bx - cut[0], Math.floor((i >> 2) / grey.w) + by - cut[1]) < 30 ? 255 : v)) });
      await hand({ src: '花-改过.png', box: ring.box });
      assert.deepEqual([await ringAt(cut), await ringAt([840, 450]), await ringAt(other)], [255, 0, 255], '补回的圆点在，别处还是人减过的');
      const refined = await px();
      await until('页面换上了', async () => (await run(`${DESK}.docs().get('layers/photo').area.px`)) === refined);
      await settled();
      // 人撤自己那一下：那一圈后来又改过，不把助手的退掉。
      await undo();
      await sleep(800);
      assert.equal(await px(), refined, '撤销没有退掉助手改的');
      await shot('圈一块-30-撤销留着助手改的');
      await subtract([300, 300], [500, 600]);
      await done();
      assert.equal(await ringAt(other), 0);
      await undo();
      await until('只退了自己这一下', async () => (await px()) === refined);
      assert.deepEqual([await ringAt(cut), await ringAt(other)], [255, 255]);
    }),
    step('speed', '4096×3072、差不多整张、几万个点的毛边圈：拖一帧、松手、大一圈、小一圈各多久（只报数，不判红）', async () => {
      const [w, h] = [4096, 3072], data = new Uint8Array(w * h * 4);
      for (let i = 0; i < w * h; i += 1) { data[i * 4] = 60 + ((i >> 5) & 63); data[i * 4 + 1] = 100; data[i * 4 + 2] = 130 + ((i >> 14) & 63); data[i * 4 + 3] = 255; }
      const name = '毛边.png';
      await paintedFile(name, { w, h, data });
      await visit(name);
      await enter();
      await run(`(async () => {
        const [w, h] = [${w}, ${h}], R = ${RING}, m = { at: [0, 0], w, h, data: new Uint8Array(w * h) };
        // 波浪边的椭圆，毛边上全是半透的格子。
        for (let y = 0; y < h; y += 1) for (let x = 0; x < w; x += 1) { const u = (x + 0.5 - w / 2) / (0.429 * w), v = (y + 0.5 - h / 2) / (0.429 * h), far = Math.hypot(u, v); if (far > 1.12) continue; if (far < 0.88) { m.data[y * w + x] = 255; continue; } const t = Math.atan2(v, u), k = 1 + 0.07 * Math.sin(90 * t) + 0.025 * Math.sin(233 * t); m.data[y * w + x] = Math.max(0, Math.min(255, Math.round(128 + (k - far) * 1500))); }
        const frame = () => new Promise((done) => requestAnimationFrame(done)), idle = async () => { while (R.busy()) await frame(); await frame(); };
        await R.tap([w / 2, h / 2], null); await idle();
        R.turn(() => R.pull(m)); await idle(); await idle(); return null;
      })()`);
      if (SLOW && page().slow) await page().slow(SLOW);
      return run(`(async () => {
        const h = ${h}, R = ${RING}, D = ${DESK}, frame = () => new Promise((done) => requestAnimationFrame(done)), idle = async () => { while (R.busy()) await frame(); await frame(); };
        const real = window.requestAnimationFrame, busy = []; let on = false;
        window.requestAnimationFrame = (run) => real((now) => { const t = performance.now(); run(now); if (on) busy.push(performance.now() - t); });
        const middle = (all) => +[...all].sort((a, b) => a - b)[all.length >> 1].toFixed(1), top = (all) => +Math.max(...all).toFixed(1);
        const stage = document.querySelector('.im-stage'), box = stage.getBoundingClientRect(), points = R.drawn(R.ring()).rings.reduce((n, line) => n + line.length, 0);
        const send = (type, x, y) => stage.dispatchEvent(new PointerEvent(type, { bubbles: true, composed: true, cancelable: true, clientX: x, clientY: y, pointerId: 41, pointerType: '${IOS ? 'touch' : 'mouse'}', isPrimary: true, button: type === 'pointermove' ? -1 : 0, buttons: type === 'pointerup' ? 0 : 1 }));
        const out = { 点: points, 倍数: +D.camera.get().zoom.toFixed(3), 在哪算: R.where(), 按下: [], 拖一帧隔: [], 拖一帧算: [], 松手: [], 松手最长一卡: [], 大: [], 小: [] };
        const timed = async (go) => { let most = 0, last = performance.now(), run = true; const watch = () => { const now = performance.now(); most = Math.max(most, now - last); last = now; if (run) setTimeout(watch, 0); }; const t = last; go(); watch(); await idle(); run = false; return [performance.now() - t, most]; };
        for (let n = 0; n < ${SLOW ? 2 : 7}; n += 1) {
          const line = R.drawn(R.ring()).rings.sort((a, b) => b.length - a.length)[0]; let best = null;
          for (const q of line) if (Math.abs(q[1] - h / 2) < 150 && (!best || q[0] > best[0])) best = q;
          const [px, py] = D.camera.toScreen(R.ground().toPlane(best)), [x, y] = [box.x + px, box.y + py];
          const t = performance.now(); send('pointerdown', x, y); send('pointermove', x - 4, y); await frame(); await frame(); out.按下.push(+(performance.now() - t).toFixed(1));
          let last = await frame(); on = true; busy.length = 0; const gaps = [];
          for (let i = 1; i <= ${SLOW ? 10 : 24}; i += 1) { send('pointermove', x - 4 - i, y + (i % 5)); const now = await frame(); gaps.push(now - last); last = now; }
          on = false; out.拖一帧隔.push(middle(gaps)); out.拖一帧算.push(middle(busy));
          const [up, stuck] = await timed(() => send('pointerup', x - 28, y)); out.松手.push(+up.toFixed(0)); out.松手最长一卡.push(+stuck.toFixed(0));
          const press = async (id) => { const node = document.querySelector('.ca-chrome .cc-bar [data-id="' + id + '"]'); return +(await timed(() => node.click()))[0].toFixed(0); };
          out.大.push(await press('bigger')); out.小.push(await press('smaller'));
        }
        window.requestAnimationFrame = real;
        return JSON.stringify(out);
      })()`);
    }, { skip: !SPEED }),
  ];
};
