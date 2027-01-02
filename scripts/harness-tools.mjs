// 白板动手的地方（harness.mjs 的一部分，两种跑法都做）：底边、＋、贴着选中的那一条、右键，在真的页面上一样样点过。
// 单独跑：HARNESS_ONLY=tools node scripts/harness.mjs [--ios]。给了 HARNESS_SHOTS_DIR 才逐张截图。
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { POP, toolHands } from './board-hands.mjs';
import { boardPages } from './harness-look.mjs';
import { MOVES, SCENES, pathTo } from '../test/support/board-tools-moves.mjs';

export const TOOLS_CHECKS = ['tools-bar', 'tools-put', 'tools-follow', 'tools-steps', 'tools-review-fits', ...(process.argv.includes('--ios') ? ['tools-undo-clear'] : []), 'tools-typing', 'tools-link', 'tools-others', 'tools-menu', 'tools-drag', 'tools-pen', 'tools-steady', 'tools-sticker', 'tools-eye', 'tools-moves', 'tools-look', 'tools-layer'];

const BOARD = 'tools.board.json';
const shape = (id, x, y, more = {}) => ({ type: 'shape', kind: 'rounded', id, x, y, w: 180, h: 100, color: 'blue', text: `形状 ${id}`, ...more });
const ITEMS = [
  { type: 'note', id: 'n1', x: 0, y: 0, w: 180, h: 140, color: 'yellow', text: '便签一二三', tilt: 0 },
  shape('s1', 240, 20),
  shape('s2', 240, 180, { color: 'green' }),
  { type: 'text', id: 't1', x: 0, y: 200, text: '一段文字', color: 'ink' },
  { type: 'table', id: 'b1', x: 0, y: 340, w: 300, h: 120, color: 'blue', head: true, cols: { c1: { at: 1 }, c2: { at: 2 } }, rows: { r1: { at: 1, c1: '甲', c2: '乙' }, r2: { at: 2, c1: '1', c2: '2' } } },
];
const MOD = process.platform === 'darwin' ? 4 : 2;
/** 挪画面：手指照旧一指拖，鼠标按住右键拖（左键拖空白处是框选）。 */
const PAN = { right: !process.argv.includes('--ios') };

const must = (ok, what, seen) => {
  if (!ok) throw new Error(`${what}${seen === undefined ? '' : `：${JSON.stringify(seen)}`}`);
};

export async function toolsChecks(h) {
  const { until, sleep, cdp, IOS } = h;
  const { shot, size, ownSize, settled, go } = boardPages(h);
  const ui = toolHands(h);
  const { ev } = ui;
  const own = IOS ? [390, 760] : [1200, 760];
  const kind = IOS ? '手机' : '电脑';
  const at = (id) => h.center(`#root .wb-surface [data-wb-id="${id}"]`);
  const input = () => h.viewInput();
  const finger = (type, x, y) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] : [{ x, y }] }, input());
  const mouse = (type, x, y, more = {}) => cdp.send('Input.dispatchMouseEvent', { type, x, y, button: 'left', buttons: type === 'mouseReleased' ? 0 : 1, clickCount: 1, ...more }, input());
  /** 从 `from` 拖过去；`during` 在半路上叫。 */
  const drag = async (from, dx, dy, { modifiers = 0, during = null, touch = IOS, hold = 0, right: secondary = false } = {}) => {
    const by = secondary ? { button: 'right', buttons: 2 } : { button: 'left', buttons: 1 };
    if (touch) await finger('touchStart', from.x, from.y);
    else {
      await cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: from.x, y: from.y, modifiers }, input());
      await mouse('mousePressed', from.x, from.y, { modifiers, ...by });
    }
    if (hold) await sleep(hold);
    for (let n = 1; n <= 10; n += 1) {
      const [x, y] = [from.x + (dx * n) / 10, from.y + (dy * n) / 10];
      if (touch) await finger('touchMove', x, y);
      else await cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y, ...by, modifiers }, input());
      if (n % 5 === 0) await during?.();
    }
    if (touch) await finger('touchEnd');
    else await mouse('mouseReleased', from.x + dx, from.y + dy, { modifiers, button: by.button });
  };
  const right = async ({ x, y }) => {
    if (IOS) {
      await finger('touchStart', x, y);
      await sleep(700);
      await finger('touchEnd');
      return;
    }
    await mouse('mousePressed', x, y, { button: 'right', buttons: 2 });
    await mouse('mouseReleased', x, y, { button: 'right' });
  };
  const file = async () => (await h.buffer.open({ session: h.SESSION, path: BOARD })).id;
  const docs = async () => Object.fromEntries((await h.buffer.snapshot(await file())).documents.filter((one) => one.path.startsWith('elements/')).map((one) => [one.path.slice('elements/'.length), one.data]));
  const agent = async (...writes) => h.buffer.write(await file(), writes, { actor: 'agent', session: h.SESSION });
  /** 开头的样子，头一次打开时照模块读出来的记下。 */
  let origin = null;
  /** 每一步都从同一块白板、什么都没选开始。 */
  const fresh = async () => {
    await size(own);
    if (origin === null) {
      await writeFile(join(h.WORKSPACE, BOARD), JSON.stringify({ format: 'open-artifacts-whiteboard', version: 1, title: '工具', items: ITEMS }, null, 2));
      await go(BOARD);
      origin = await docs();
    }
    for (let i = 0; i < 4; i += 1) await ui.escape();
    await until('改动都存下了', async () => (await ev('window.__openArtifactsSync?.pending ?? 0')) === 0);
    const now = await docs();
    const writes = [
      ...Object.keys(now).filter((id) => !(id in origin)).map((id) => ({ op: 'delete', path: `elements/${id}` })),
      ...Object.entries(origin).filter(([id, one]) => JSON.stringify(now[id]) !== JSON.stringify(one)).map(([id, data]) => ({ op: 'set', path: `elements/${id}`, data })),
    ];
    if (writes.length) await agent(...writes);
    await until('画面是开头的样子', async () => (await h.shownIds()).sort().join() === Object.keys(origin).sort().join());
    await ev(`document.querySelector('#ca-notice [data-action="dismiss"]')?.click()`);
    // 上一步可能平移、缩放过：看全部。
    await h.key('0', 'Digit0', 48, MOD);
    await until('什么都没选', async () => (await ui.popIds()) === null);
    await settled();
  };
  const step = (id, label, run) => h.step(id, label, async () => {
    try {
      await fresh();
      return await run();
    } catch (error) {
      await shot(`没过-${id}-${kind}`);
      throw error;
    } finally {
      await ui.noLayer().catch(() => {});
      for (let i = 0; i < 3; i += 1) await ui.escape().catch(() => {});
      await ownSize();
    }
  });
  const select = async (id) => {
    await h.mouseClick(await at(id));
    await until(`${id} 的条出来了`, async () => (await ui.popIds()) !== null);
  };
  /** 条贴着 `id`：不压住它、在内容里面、离它不远。 */
  const beside = async (id, when) => {
    const seen = await ev(`new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(() => {
      const r = (n) => { const b = n?.getBoundingClientRect(); return b && b.width ? { l: b.left, t: b.top, r: b.right, b: b.bottom } : null; };
      done({ pop: r(document.querySelector('.ca-chrome .cc-pop:not([hidden])')), it: r(document.querySelector('#root .wb-surface [data-wb-id="${id}"]')), root: r(document.getElementById('root')) });
    })))`);
    const { pop, it, root } = seen;
    // 东西快出画面了，没有地方贴。
    if (it.b < root.t + 90 || it.t > root.b - 90 || it.r < root.l + 20 || it.l > root.r - 20) return 18;
    must(pop, `${when}：条不见了`, seen);
    must(pop.l >= root.l && pop.r <= root.r && pop.t >= root.t && pop.b <= root.b, `${when}：条出了内容`, seen);
    const gap = Math.max(it.t - pop.b, pop.t - it.b);
    must(gap >= 4, `${when}：条压住了东西`, { ...seen, gap });
    must(gap < 60, `${when}：条离得太远`, { ...seen, gap });
    return Math.round(gap);
  };
  const enter = async () => {
    await cdp.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, text: '\r' }, input());
    await cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13 }, input());
  };
  const undo = async () => h.key('z', 'KeyZ', 90, MOD, ['undo']);
  /** 视图里正在打字的地方：字、选中了哪几个字、焦点在不在。 */
  const typing = () => ev(`(() => {
    const node = document.querySelector('#root .wb-edit'), picked = getSelection();
    return node && { text: node.innerText, picked: picked.toString(), focus: node.contains(document.activeElement) || document.activeElement === node, bold: Boolean(node.querySelector('b, strong, [style*="font-weight"]')) };
  })()`);
  /** 手机上选着字时那一条换到屏幕底下：换好了再点，人没这么快。 */
  const inPlace = async () => { if (IOS) await until('条换到了底下', () => ui.has('.ca-chrome .cc-bar[data-mode="words"]')); };
  const edit = async (id) => {
    await h.mouseClick(await at(id), 2);
    if (!(await typing())) await h.key('Enter', 'Enter', 13);
    await until(`${id} 在打字`, typing);
  };

  await step('tools-bar', '底边和 ＋：各种宽窄都在页面里、点得到，只有一排', async () => {
    const said = [];
    for (const now of IOS ? [[390, 760], [390, 380]] : [[320, 640], [480, 640], [760, 640], [1200, 760]]) {
      await size(now);
      await h.key('0', 'Digit0', 48, MOD);
      await settled();
      const name = now.join('x');
      await shot(`平时-${name}`);
      if (IOS) await ui.open('add', '.cc-plus');
      const seen = await ev(`(() => {
        const host = document.querySelector('.ca-chrome ${IOS ? '[data-layer="add"]' : '.cc-bar'}'), box = host.getBoundingClientRect();
        return { box: [box.left, box.top, box.right, box.bottom], w: innerWidth, h: innerHeight, buttons: [...host.querySelectorAll('button')].filter((n) => n.getClientRects().length).map((n) => {
          const r = n.getBoundingClientRect();
          return { id: n.dataset.id ?? n.dataset.value ?? n.getAttribute('aria-label'), l: r.left, r: r.right, t: r.top, w: r.width, h: r.height };
        }) };
      })()`);
      must(seen.box[0] >= 0 && seen.box[1] >= 0 && seen.box[2] <= seen.w && seen.box[3] <= seen.h, `${name}：出了页面`, seen.box);
      if (!IOS) {
        must(new Set(seen.buttons.map(({ t }) => Math.round(t))).size === 1, `${name}：底边折成了几排`, seen.buttons);
        // 320 宽放不下的折进「形状」那一层，点不点得到 `ask-fit` 看。
        const folded = now[0] > 320 ? [] : ['note', 'text', 'image'];
        for (const id of ['note', 'text', 'shape', 'pen', 'image', 'undo', 'redo', 'fit'].filter((one) => !folded.includes(one))) must(seen.buttons.some((one) => one.id === id), `${name}：底边没有 ${id}`, seen.buttons.map((one) => one.id));
      }
      const small = seen.buttons.filter((one) => Math.min(one.w, one.h) < (IOS ? 44 : 24));
      must(small.length === 0, `${name}：太小`, small);
      if (IOS) await shot(`加东西-${name}`);
      await ui.noLayer();
      if (!IOS && now[0] !== 480) {
        await ui.open('shape', '.cc-bar');
        await shot(`形状-${name}`);
        await ui.noLayer();
      }
      said.push(`${name} ${seen.buttons.length} 颗`);
    }
    return said.join('；');
  });

  await step('tools-put', IOS ? '从 ＋ 里点便签：放在眼前的空处、接着打字，撤销就没了' : '底边的便签：拿起来、点哪放哪、接着打字；再点一下放下', async () => {
    const before = await docs();
    await ui.bar('note');
    if (!IOS) {
      const held = () => ev(`document.querySelector('.ca-chrome .cc-bar [data-id="note"]').getAttribute('aria-pressed')`);
      await until('便签拿起来了', async () => (await held()) === 'true');
      await ui.bar('note');
      await until('再点一下放下了', async () => (await held()) === 'false');
      await ui.bar('note');
      const root = await ev(`(({ right, bottom }) => ({ right, bottom }))(document.getElementById('root').getBoundingClientRect())`);
      await h.mouseClick({ x: root.right - 150, y: root.bottom - 220 });
    }
    await until('新便签在打字', typing);
    await shot(`放一张便签-打字-${kind}`);
    await cdp.send('Input.insertText', { text: '刚加的' }, input());
    await ui.escape();
    const id = await until('文件里多了一张便签', async () => Object.keys(await docs()).find((one) => !(one in before)));
    await until('选中了它', async () => (await ui.popIds()) !== null);
    await settled();
    await beside(id, '刚放下');
    const now = await docs();
    const [x, y, w, height] = [now[id].x, now[id].y, now[id].w, now[id].h];
    for (const [other, one] of Object.entries(before)) if (one.w) must(x + w <= one.x || one.x + one.w <= x || y + height <= one.y || one.y + one.h <= y, `放在了 ${other} 上面`, now[id]);
    await shot(`放一张便签-${kind}`);
    // 放下连着写字：最多两步（放、写字）。按一下等它写进文件再按下一下。
    let steps = 0;
    for (let was = JSON.stringify(now); id in (await docs()) && steps < 2; steps += 1) {
      await undo();
      const step = await until(`第 ${steps + 1} 下撤销写进文件`, async () => {
        const one = JSON.stringify((await docs())[id] ?? null);
        return one !== was && one;
      });
      was = step;
    }
    must(!(id in (await docs())), '撤销两步还在', now[id]);
    return `${id} 放在 (${Math.round(x)}, ${Math.round(y)})，不压别的，写着「${now[id].text}」；撤销 ${steps} 步就没了`;
  });

  await step('tools-follow', '贴着选中的那一条：平移、缩放、拖动、改窗口、右边停一块时都贴着，不压住东西', async () => {
    await select('s1');
    const gaps = [await beside('s1', '刚选中')];
    await shot(`选中一样-${own.join('x')}`);
    // 滚轮平移、捏合缩放。
    const { x, y } = await at('s1');
    for (const [what, more] of [['平移', { deltaX: 30, deltaY: 50 }], ['放大', { deltaX: 0, deltaY: -60, modifiers: 2 }], ['缩小', { deltaX: 0, deltaY: 90, modifiers: 2 }]]) {
      for (let i = 0; i < 4; i += 1) {
        await cdp.send('Input.dispatchMouseEvent', { type: 'mouseWheel', x, y, ...more }, input());
        gaps.push(await beside('s1', `${what}第 ${i + 1} 下`));
      }
    }
    await settled();
    const from = await at('s1');
    await drag(from, 40, 60, { touch: false, during: async () => {
      // 拖着的时候条可以收起来；没收就得贴着。
      if (await ui.popIds()) await beside('s1', '拖着');
    } });
    gaps.push(await beside('s1', '拖完'));
    for (const now of IOS ? [[390, 380], [390, 760]] : [[760, 640], [320, 640], [1200, 760]]) {
      await size(now);
      await settled();
      await sleep(150);
      if (await ev(`(() => { const r = document.querySelector('#root .wb-surface [data-wb-id="s1"]').getBoundingClientRect(); return r.right > 0 && r.left < innerWidth && r.bottom > 60 && r.top < innerHeight - 60; })()`)) {
        gaps.push(await beside('s1', `窗口 ${now.join('×')}`));
        await shot(`选中一样-${now.join('x')}`);
      }
    }
    await ui.click('.ca-chrome .cc-tr [data-id="comments"]');
    await until('批注那一块开了', () => ui.has('.ca-chrome [data-block="comments"]'));
    await sleep(400);
    await settled();
    gaps.push(await beside('s1', '让位以后'));
    await shot(`让位-${kind}`);
    await ui.click('.ca-chrome .cc-tr [data-id="comments"], .ca-chrome [data-id="close-block"]').catch(() => ui.click('.ca-chrome [data-id="close-block"]'));
    return `离它 ${Math.min(...gaps)}–${Math.max(...gaps)}`;
  });

  await step('tools-steps', '点颜色、字号、形状，删除、副本：各是撤销一步；层开着，换了的那个亮着', async () => {
    const before = await docs();
    const said = [];
    const once = async (what, act, changed) => {
      const was = JSON.stringify(await docs());
      await act();
      await until(`${what}写进了文件`, async () => changed(await docs()));
      await sleep(250);
      await ui.noLayer();
      await undo();
      await until(`${what}撤销一步就回去`, async () => JSON.stringify(await docs()) === was).catch(async (error) => { throw new Error(`${error.message}：${JSON.stringify((await docs()).s1)}`); });
      said.push(what);
    };
    await select('s1');
    await once('颜色', async () => {
      await ui.open('color', '.cc-pop');
      await shot(`颜色-${kind}`);
      await ui.click(`${ui.layer('color')} [data-value="pink"]`);
      await until('粉色亮着', () => ui.has(`${ui.layer('color')} [data-value="pink"][aria-pressed="true"]`));
    }, (now) => now.s1.color === 'pink');
    await once('字号', async () => {
      await ui.open('text', '.cc-pop');
      await shot(`文字-${kind}`);
      await ui.click(`${ui.layer('text')} [data-value="large"]`);
    }, (now) => now.s1.size !== before.s1.size || now.s1.fontSize !== before.s1.fontSize);
    await once('副本', () => (IOS ? ui.pop('duplicate').catch(() => ui.pop('duplicate', 'more')) : ui.pop('duplicate')), (now) => Object.keys(now).length === ITEMS.length + 1);
    await select('s1');
    await once('删除', () => ui.pop('delete'), (now) => !('s1' in now));
    // 几样一起。
    await h.key('a', 'KeyA', 65, MOD);
    await until('选中了几样', async () => (await ui.popIds())?.includes('edges'));
    await shot(`选中几样-${own.join('x')}`);
    if (!IOS) for (const now of [[760, 640], [320, 640]]) {
      await size(now);
      await settled();
      await shot(`选中几样-${now.join('x')}`);
    }
    await size(own);
    await ui.open('edges', '.cc-pop');
    await shot(`对齐-${kind}`);
    await ui.noLayer();
    await once('几样一起换颜色', () => ui.pop('color', 'color').catch(() => ui.click(`${ui.layer('color')} [data-value="pink"]`)), (now) => now.s1.color === 'pink' && now.n1.color === 'pink');
    return `${said.join('、')}：都是一步`;
  });

  await step('tools-review-fits', '看旧版本那一条：宽窄各种尺寸下「回到这一版」「看现在的」不用滑就看得到', async () => {
    // 不经 ui.click：它会先把按钮滚进来，滑得出的那种放不下就看不出了。
    await agent({ op: 'update', path: 'elements/s1', patch: { text: '旧版本' } });
    await until('有两版可看', async () => (await ui.versions()).length >= 2);
    await ui.look((await ui.versions()).at(-1).n);
    const said = [];
    for (const now of IOS ? [[390, 760], [390, 380]] : [[320, 640], [480, 640], [760, 640], [1200, 760]]) {
      await size(now);
      await settled();
      await sleep(200);
      const seen = await ev(`(() => {
        const bar = document.querySelector('.ca-chrome .cc-bar[data-mode="review"]'), box = bar.getBoundingClientRect();
        const out = [...bar.querySelectorAll('[data-id]')].filter((n) => n.getClientRects().length).filter((n) => { const r = n.getBoundingClientRect(); return r.left < box.left - 0.5 || r.right > box.right + 0.5 || r.left < 0 || r.right > innerWidth; }).map((n) => n.dataset.id);
        const small = [...bar.querySelectorAll('button')].filter((n) => n.getClientRects().length && (n.offsetWidth < 44 || n.offsetHeight < 44)).map((n) => n.dataset.id);
        return { out, small, over: bar.scrollWidth - bar.clientWidth, said: bar.innerText.replace(/\\s+/g, ' ') };
      })()`);
      await shot(`旧版本条-${now.join('x')}`);
      must(seen.out.length === 0 && seen.over <= 0, `${now.join('x')}：要滑才看得全`, seen);
      if (IOS) must(seen.small.length === 0, `${now.join('x')}：手指点的按钮缩小了`, seen);
      said.push(`${now.join('x')}「${seen.said}」`);
    }
    await ui.back();
    return said.join('；');
  });

  if (IOS) await step('tools-undo-clear', '撤销那一条和贴着选中的那一条不相压：贴身条落到最低处、底部有安全区时也是', async () => {
    await size([390, 380]);
    await settled();
    await select('s1');
    await ui.open('color', '.cc-pop');
    await ui.click(`${ui.layer('color')} [data-value="pink"]`);
    await ui.noLayer();
    await until('出了撤销那一条', () => ui.has('.ca-chrome .cc-undo'));
    const rect = (selector) => ev(`(() => { const n = document.querySelector(${JSON.stringify(selector)}); if (!n || !n.getClientRects().length) return null; const r = n.getBoundingClientRect(); return { l: r.left, t: r.top, r: r.right, b: r.bottom }; })()`);
    const sheet = `[...document.querySelectorAll('style')].find((one) => one.textContent.includes('.cc-chip {'))`;
    const written = await ev(`${sheet}.textContent`);
    const said = [];
    try {
      // 视图在内嵌页面里，env() 改不动：把外框样式里的那个值换掉来当底部安全区。
      for (const inset of [0, 34]) {
        await ev(`${sheet}.textContent = ${JSON.stringify(written)}.replaceAll('env(safe-area-inset-bottom, 0px)', '${inset}px')`);
        await size([390, 381]);
        await size([390, 380]);
        await settled();
        let gap = Infinity;
        // 离底几个高度，再加一种又高又大、贴身条只能压在最低处的。
        for (const [up, tall] of [[90, false], [120, false], [150, false], [180, false], [300, true]]) {
          const doc = (await docs()).s1;
          const seen = await rect('#root .wb-surface [data-wb-id="s1"]');
          const scale = (seen.r - seen.l) / doc.w;
          const height = tall ? Math.round(700 / scale) : doc.h;
          await agent({ op: 'update', path: 'elements/s1', patch: { x: doc.x + (20 - seen.l) / scale, y: doc.y + (380 - up - seen.t) / scale, h: height } });
          await until('东西挪好了', async () => Math.abs((await rect('#root .wb-surface [data-wb-id="s1"]')).t - (380 - up)) < 3);
          await sleep(200);
          await ev('window.__codaArtifacts.chrome.changed()');
          await sleep(200);
          const [undoAt, popAt] = [await rect('.ca-chrome .cc-undo'), await rect('.ca-chrome .cc-pop')];
          must(undoAt, `离底 ${up}：撤销那一条没出来`, { popAt });
          await shot(`撤销和贴身条-${inset}-${up}`);
          await agent({ op: 'update', path: 'elements/s1', patch: { h: doc.h } });
          if (!popAt) continue;
          must(popAt.b <= undoAt.t || popAt.t >= undoAt.b || popAt.l >= undoAt.r || popAt.r <= undoAt.l, `安全区 ${inset}、离底 ${up}：两条压在一起`, { undoAt, popAt });
          gap = Math.min(gap, undoAt.t - popAt.b);
        }
        must(gap < 60, `安全区 ${inset}：贴身条没落到靠近撤销条的地方，这一步没查到东西`, { gap });
        said.push(`安全区 ${inset}：最近时还隔 ${Math.round(gap)}px`);
      }
    } finally {
      await ev(`${sheet}.textContent = ${JSON.stringify(written)}`);
    }
    return said.join('；');
  });

  await step('tools-typing', '打字时点条上的粗体、列表、颜色：还在打字，选中的字不丢；接着打还在原处', async () => {
    await edit('n1');
    await until('打字的条出来了', async () => (await ui.popIds())?.includes('bold'));
    const ids = await ui.popIds();
    await h.key('a', 'KeyA', 65, MOD, ['selectAll']);
    await until('选中了全部字', async () => (await typing())?.picked.includes('一二三'));
    await shot(`打字-${kind}`);
    await ui.pop('bold');
    await until('变粗了', async () => (await typing())?.bold);
    must((await typing()).focus && (await typing()).picked.includes('一二三'), '点了粗体丢了焦点或选区', await typing());
    await until('粗体那颗亮了', () => ui.has(`${POP} [data-id="bold"][aria-pressed="true"]`));
    await ui.pop('list');
    await sleep(150);
    must((await typing())?.focus, '点了列表就不在打字了', await typing());
    await ui.pop('list');
    await ui.open('color', '.cc-pop');
    await ui.click(`${ui.layer('color')} [data-value="green"]`);
    await until('便签变绿', async () => (await docs()).n1.color === 'green');
    must((await typing())?.focus, '换了颜色就不在打字了', await typing());
    await ui.escape();
    await until('Esc 先收层', async () => !(await ui.has('.ca-chrome [data-layer]')));
    must((await typing())?.focus, 'Esc 一下收了层还停了打字', await typing());
    await h.key('ArrowRight', 'ArrowRight', 39);
    // 组字打到一半点粗体：没打完的那几个字母还在，打完落在原处。
    await cdp.send('Input.imeSetComposition', { text: 'ni', selectionStart: 2, selectionEnd: 2 }, input());
    await until('在组字', async () => (await typing()).text.includes('ni'));
    await ui.pop('bold');
    await sleep(150);
    must((await typing())?.focus, '组字时点粗体就不在打字了', await typing());
    await cdp.send('Input.insertText', { text: '你' }, input());
    await until('字打完了', async () => (await typing()).text.includes('你') && !(await typing()).text.includes('ni')).catch(async (error) => { throw new Error(`${error.message}：${JSON.stringify(await typing())}`); });
    await ui.escape();
    await until('不打字了', async () => !(await typing()));
    await until('字存进了文件', async () => (await docs()).n1.text.includes('你'));
    must((await ui.popIds())?.includes('delete'), '停了打字，条没换回选中的那一条', await ui.popIds());
    return `条上是 ${ids}；存成「${(await docs()).n1.text}」`;
  });

  await step('tools-link', '打字时贴链接：框里填地址，字还选着，回车连上；整段的、⌘K 的也行', async () => {
    await edit('t1');
    await h.key('a', 'KeyA', 65, MOD, ['selectAll']);
    await inPlace();
    await ui.open('link', '.cc-pop');
    await until('地址那一格拿着焦点', () => ev(`document.activeElement?.closest('.ca-chrome [data-layer="link"]') !== null && document.activeElement?.tagName === 'INPUT'`));
    await shot(`贴链接-${kind}`);
    must(await typing(), '打开链接框就停了打字');
    await cdp.send('Input.insertText', { text: 'example.com/a?b=1' }, input());
    await enter();
    await until('连上以后层收了', async () => !(await ui.has('.ca-chrome [data-layer]')));
    await until('回到字上', async () => (await typing())?.focus);
    await ui.escape();
    await until('文件里有链接', async () => (await docs()).t1.text.includes('example.com/a?b=1'));
    const linked = (await docs()).t1.text;
    await edit('s2');
    await h.key('a', 'KeyA', 65, MOD, ['selectAll']);
    await inPlace();
    await ui.open('link', '.cc-pop');
    await until('地址那一格又拿着焦点', () => ev(`document.activeElement?.closest('.ca-chrome [data-layer="link"]') != null && document.activeElement.tagName === 'INPUT'`));
    await cdp.send('Input.insertText', { text: 'example.com/ok' }, input());
    // 手机上那一层是从底下升上来的：停稳了再点，不然点在升上来之前的地方。
    await ev(`(async () => { for (let last = '', same = 0; same < 4;) { const { y } = document.querySelector('.ca-chrome [data-layer="link"] .wb-tools-button').getBoundingClientRect(); same = y === last ? same + 1 : 0; last = y; await new Promise((done) => requestAnimationFrame(done)); } })()`);
    await ui.click('.ca-chrome [data-layer="link"] .wb-tools-button[data-main]');
    await until('点「好」以后层收了', async () => !(await ui.has('.ca-chrome [data-layer]')));
    await ui.escape();
    await until('点「好」也连上了', async () => (await docs()).s2.text.includes('example.com/ok'));
    if (!IOS) {
      await edit('s1');
      await h.key('a', 'KeyA', 65, MOD, ['selectAll']);
      await h.key('k', 'KeyK', 75, MOD);
      await until('⌘K 开了链接框', () => ev(`document.activeElement?.closest('.ca-chrome [data-layer="menu"]') != null && document.activeElement.tagName === 'INPUT'`));
      await cdp.send('Input.insertText', { text: 'example.com/k' }, input());
      await enter();
      await until('回到字上', async () => (await typing())?.focus);
      await ui.escape();
      await until('文件里有 ⌘K 的链接', async () => (await docs()).s1.text.includes('example.com/k'));
    }
    return linked;
  });

  await step('tools-others', '选着的东西被助手锁了、改了、删了：条马上跟着变', async () => {
    await select('s2');
    const free = await ui.popIds();
    await ui.open('color', '.cc-pop');
    await agent({ op: 'update', path: 'elements/s2', patch: { color: 'pink' } });
    await until('层里亮着的换成粉色', () => ui.has(`${ui.layer('color')} [data-value="pink"][aria-pressed="true"]`));
    await agent({ op: 'update', path: 'elements/s2', patch: { locked: true } });
    await until('锁了：只剩解锁', async () => (await ui.popIds())?.split(' ').filter((id) => id !== 'say').join() === 'lock').catch(async (error) => { throw new Error(`${error.message}：${await ui.popIds()}`); });
    must(!(await ui.has('.ca-chrome [data-layer]')), '锁了，颜色那一层还开着');
    await shot(`被锁了-${kind}`);
    await ui.pop('lock');
    await until('解了锁，条回来了', async () => (await ui.popIds()) === free);
    await until('文件里也解了锁', async () => (await docs()).s2.locked !== true);
    await ui.open('color', '.cc-pop');
    await agent({ op: 'delete', path: 'elements/s2' });
    await until('删了：条和层都没了', async () => (await ui.popIds()) === null && !(await ui.has('.ca-chrome [data-layer]')));
    return `平时 ${free}；锁了只剩解锁；删了就没有`;
  });

  await step('tools-menu', `${IOS ? '长按' : '右键'}：东西上、空白处各一层；Esc 一下只收它`, async () => {
    await right(await at('n1'));
    await until('菜单开了', () => ui.has(ui.layer('menu')));
    await shot(`菜单-东西-${kind}`);
    const items = await ev(`[...document.querySelectorAll('.ca-chrome [data-layer="menu"] [data-id]')].map((n) => n.dataset.id).join(' ')`);
    for (const id of ['cut', 'copy', 'paste', 'duplicate', 'front', 'back', 'copy-link', 'delete', 'lock']) must(items.split(' ').includes(id), `菜单里没有 ${id}`, items);
    must((await ui.popIds()) === null, '菜单开着，条还在', await ui.popIds());
    await ui.escape();
    await until('Esc 收了菜单', async () => !(await ui.has('.ca-chrome [data-layer]')));
    must((await ui.popIds()) !== null, 'Esc 一下把选中的也放开了');
    await right(await at('n1'));
    await ui.menu('duplicate');
    await until('多了一张副本', async () => Object.keys(await docs()).length === ITEMS.length + 1);
    await undo();
    await until('撤销了副本', async () => Object.keys(await docs()).length === ITEMS.length);
    await ui.escape();
    const root = await ev(`(({ right, bottom }) => ({ x: right - 40, y: bottom - 130 }))(document.getElementById('root').getBoundingClientRect())`);
    await right(root);
    await until('空白处的菜单开了', () => ui.has(ui.layer('menu')));
    await shot(`菜单-空白-${kind}`);
    const blank = await ev(`[...document.querySelectorAll('.ca-chrome [data-layer="menu"] [data-id]')].map((n) => n.dataset.id).join(' ')`);
    must(blank.includes('select-all') && !blank.includes('delete'), '空白处的菜单不对', blank);
    await ui.menu('select-all');
    await until('全选了', async () => (await ui.popIds())?.includes('edges'));
    if (!IOS) {
      await right(await at('b1'));
      await until('格子上的菜单开了', () => ui.has(ui.layer('menu')));
    }
    return `东西上：${items}；空白处：${blank}`;
  });

  await step('tools-drag', IOS ? '一指拖空白处平移，按住再拖是框选' : '按住右键拖空白处平移，左键拖是框选', async () => {
    const empty = await ev(`(() => {
      const root = document.getElementById('root').getBoundingClientRect(), it = document.querySelector('#root .wb-surface [data-wb-id="n1"]').getBoundingClientRect();
      return { x: it.left - 12, y: it.top - 12, root: root.left };
    })()`);
    const before = await settled();
    const start = { x: Math.max(6, empty.x), y: empty.y };
    await drag(start, 60, 40, PAN);
    const moved = await settled();
    must(moved !== before, '拖空白处没有平移', moved);
    must((await ui.popIds()) === null, '拖空白处选中了东西');
    must(!(await ui.has(ui.layer('menu'))), '右键拖完弹出了菜单');
    await drag({ x: start.x + 60, y: start.y + 40 }, -60, -40, PAN);
    must((await settled()) === before, '拖回来没回到原处', await settled());
    // 框住 n1。
    const it = await ev(`(({ width, height }) => ({ width, height }))(document.querySelector('#root .wb-surface [data-wb-id="n1"]').getBoundingClientRect())`);
    await drag(start, it.width + 14, it.height + 14, IOS ? { hold: 700 } : {});
    if (IOS) {
      // 手指按住再框的，框完就在 `多选` 里：条收着，底下说选了几处。
      await until('框选中了，底下换成多选那一条', () => ev(`document.querySelector('.ca-chrome .cc-bar[data-mode="pick"]')?.textContent.includes('已选 1 处') ?? false`));
      await sleep(450); // 刚换上来的那一条先不接点按，免得连点两下按到它
      await ui.click('.ca-chrome .cc-bar[data-mode="pick"] [data-id="pick-done"]');
    }
    await until('框选中了', async () => (await ui.popIds()) !== null);
    must((await settled()) === before, '框选时画面动了');
    return '平移后又拖回原处；框选中了';
  });

  await step('tools-pen', '画笔：画一笔，换粗细，橡皮整笔擦掉；撤销一步一笔', async () => {
    await ui.bar('pen');
    const inks = IOS ? 'pen-ink' : 'pen';
    if (IOS) await until('底下换成笔的那一条', () => ui.has('.ca-chrome .cc-bar[data-mode="phone"] [data-id="done"]'));
    await shot(`画笔-${kind}`);
    await ui.noLayer();
    const root = await ev(`(({ left, right, bottom }) => ({ x: right - 150, y: bottom - 260 }))(document.getElementById('root').getBoundingClientRect())`);
    const strokes = async () => Object.entries(await docs()).filter(([, one]) => one.type === 'stroke');
    await drag(root, 80, 30);
    const [[first, thin]] = await until('画出一笔', async () => ((await strokes()).length === 1 ? strokes() : null));
    if (await ui.has(`.ca-chrome .cc-bar [data-id="${inks}"]`)) await ui.click(`.ca-chrome .cc-bar [data-id="${inks}"]`);
    if (!(await ui.has(ui.layer(inks)))) await ui.click(`.ca-chrome .cc-bar [data-id="${inks}"]`);
    await until('笔的那一层开了', () => ui.has(ui.layer(inks)));
    await ui.click(`${ui.layer(inks)} [data-id="width"] [data-value="8"]`);
    await shot(`笔的一层-${kind}`);
    await ui.noLayer();
    await drag({ x: root.x, y: root.y + 40 }, 80, 30);
    const thick = await until('画出第二笔', async () => (await strokes()).find(([id]) => id !== first));
    must(thin.width === 4 && thick[1].width === 8, '粗细不对', [thin.width, thick[1].width]);
    if (IOS) await ui.click('.ca-chrome .cc-bar [data-id="eraser"]');
    else {
      await ui.click('.ca-chrome .cc-bar [data-id="pen"]');
      if (!(await ui.has(ui.layer('pen')))) await ui.click('.ca-chrome .cc-bar [data-id="pen"]');
      await ui.click(`${ui.layer('pen')} [data-id="eraser"]`);
      await ui.noLayer();
    }
    const line = await at(first);
    await drag({ x: line.x, y: line.y - 14 }, 0, 24);
    await until('擦掉了第一笔', async () => (await strokes()).map(([id]) => id).join() === thick[0]).catch(async (error) => { throw new Error(`${error.message}：还有 ${(await strokes()).length} 笔`); });
    await undo();
    await until('撤销一步，那一笔回来', async () => (await strokes()).length === 2);
    if (IOS) {
      await ui.click('.ca-chrome .cc-bar [data-id="done"]');
      await until('右下那颗回来了', () => ui.has('.ca-chrome .cc-plus button'));
    }
    return `细的宽 ${thin.width}、粗的宽 ${thick[1].width}；橡皮擦掉一笔，撤销回来`;
  });

  await step('tools-steady', '点开一层以后，里面的按钮不挪地方：贴纸、加颜色这些自己画的块一次画好', async () => {
    const watch = (button, layer, inside) => ev(`new Promise((done) => {
      document.querySelector(${JSON.stringify('.ca-chrome ')} + ${JSON.stringify(button)}).click();
      const seen = [], start = performance.now();
      const look = () => {
        const b = document.querySelector(${JSON.stringify(`.ca-chrome [data-layer="${layer}"] ${inside}`)})?.getBoundingClientRect();
        if (b) seen.push([Math.round(b.x), Math.round(b.y)].join());
        // 看半秒；机器忙时半秒画不出几帧，就多看一会儿凑够。
        const spent = performance.now() - start;
        if (spent < 500 || (seen.length < 5 && spent < 10000)) requestAnimationFrame(look); else done(seen);
      };
      requestAnimationFrame(look);
    })`);
    const still = async (what, ...where) => {
      const seen = await watch(...where);
      must(seen.length > 3, `${what}：十秒里没画出几帧`, seen);
      must(new Set(seen).size === 1, `${what}：打开以后挪了`, [...new Set(seen)]);
      await ui.noLayer();
    };
    if (IOS) await still('＋', '.cc-plus button', 'add', '[data-id="pen"]');
    else await still('图片', '.cc-bar [data-opens="image"]', 'image', '[data-id="upload"]');
    await select('s1');
    await still('颜色', '.cc-pop [data-opens="color"]', 'color', '[data-value]');
    return '半秒里每一帧都在原处';
  });

  await step('tools-sticker', '贴纸：搜一下、点一个，放到白板上，撤销一步', async () => {
    const before = await docs();
    if (IOS) await ui.open('add', '.cc-plus');
    else await ui.open('image', '.cc-bar');
    const cell = `.ca-chrome [data-layer] ${IOS ? '.wb-tools-strip [aria-label="贴纸 · 点赞"]' : '[data-sticker-cell]'}`;
    await until('有贴纸可挑', () => ui.has(cell));
    await shot(`贴纸-${kind}`);
    await ui.click(cell);
    if (!IOS) {
      await until('层收了', async () => !(await ui.has('.ca-chrome [data-layer]')));
      const root = await ev(`(({ right, bottom }) => ({ x: right - 150, y: bottom - 260 }))(document.getElementById('root').getBoundingClientRect())`);
      await h.mouseClick(root);
    }
    const id = await until('多了一个贴纸', async () => Object.entries(await docs()).find(([one, { type }]) => !(one in before) && type === 'sticker')?.[0]);
    await undo();
    await until('撤销一步就没了', async () => !(id in (await docs())));
    return `${id} 放上又撤销`;
  });

  // 对照表（test/support/board-tools-moves.mjs）逐行在真页面上走一遍：照它说的一颗颗点过去，最后那颗露在外面、点得到，几下和表里一样。最后一下不点，办得成办不成别的步骤和单测查。
  await step('tools-eye', '右上的眼睛藏、显批注标记：有标记或正藏着才在；点了当场生效，气泡和正在打的字不动；不和左上叠', async () => {
    const path = 'eye.board.json';
    await writeFile(join(h.WORKSPACE, path), JSON.stringify({ format: 'open-artifacts-whiteboard', version: 1, title: '一块名字起得很长很长、用来看左上会不会和右上叠住的白板', items: ITEMS }, null, 2));
    await go(path);
    const id = (await h.buffer.open({ session: h.SESSION, path })).id;
    const EYE = '.ca-chrome .cc-tr [data-id="marks"]';
    const eye = () => ev(`(() => { const node = document.querySelector('${EYE}'); return node?.getClientRects().length ? node.getAttribute('aria-label') : null; })()`);
    const pins = () => ev(`${h.DEEP}('[data-comment-pin]').filter((node) => getComputedStyle(node).visibility !== 'hidden').length`);
    const count = () => ev(`document.querySelector('.ca-chrome .cc-tr [data-id="comments"] .cc-count')?.textContent ?? ''`);
    /** 又画过两帧：左上让多宽是下一帧才重算的；要是有图钉正要冒出来，这时算出来的样子也已经不是藏着了。 */
    const drawnTwice = () => ev('new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(() => done(true))))');
    /** 「批注」那颗的右边缘和上边：它上面的数一出来按钮会变宽，这两样不该动。 */
    const corner = () => ev(`((r) => Math.round(r.right) + ',' + Math.round(r.top))(document.querySelector('.ca-chrome .cc-tr [data-id="comments"]').getBoundingClientRect())`);
    const card = () => h.deepHas('[data-comment-near-layer]');
    const fold = async () => { for (let i = 0; i < 3 && await card(); i += 1) await ui.escape(); await until('气泡收了', async () => !(await card())); };
    const say = (ids, more = '') => ev(`codaBoard.say({ kind: 'elements', ids: ${JSON.stringify(ids)} }${more})`);
    const note = (text) => `, { text: '${text}', send: false }`;
    /** 正在打字的那个框（在影子树里也找得到）里是什么；焦点不在框里回答 null。 */
    const typing = () => ev(`(() => { let node = document.activeElement; while (node?.shadowRoot?.activeElement) node = node.shadowRoot.activeElement; return node?.matches('textarea') ? node.value : null; })()`);
    const threads = async () => (await h.comments.list(id)).threads;
    const rows = () => h.deepHas('[data-comment-row]');
    const openFromList = async () => {
      if (!(await rows())) await ui.comments();
      await until('列表里有这一条', rows);
      await h.mouseClick(await h.deepCenter('[data-comment-row]'));
    };
    const closeList = async () => {
      if (await ui.has('.ca-chrome [data-id="close-block"]')) await ui.click('.ca-chrome [data-id="close-block"]');
    };
    try {
      await until('右上出来了', () => ui.has('.ca-chrome .cc-tr [data-id="comments"]'));
      // 一条批注都没有：没有眼睛。
      must(await eye() === null, '没有批注也摆着眼睛', await eye());
      const before = await corner();
      // 正在写的第一条不算；记下以后才出，另两颗不挪位置。
      await say(['s1']);
      await until('开出留话框', async () => (await typing()) !== null);
      await sleep(300);
      must(await eye() === null, '第一条还在写，就摆出了眼睛');
      await ui.escape();
      await say(['s1'], note('第一条'));
      await until('记下以后出了眼睛', async () => (await eye()) === '隐藏批注标记');
      await fold();
      await closeList();
      must(await corner() === before, '眼睛出来以后「批注」挪了位置', [before, await corner()]);
      const shape = await ev(`(() => {
        const node = document.querySelector('${EYE}'), r = node.getBoundingClientRect(), next = document.querySelector('.ca-chrome .cc-tr [data-id="comments"]').getBoundingClientRect();
        const reach = [-21, 0, 21].map((dy) => node.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2 + dy)));
        return { text: node.textContent, pressed: node.hasAttribute('aria-pressed'), title: node.title, width: r.width, leftOfComments: r.right <= next.left + 1, reach };
      })()`);
      must(shape.text === '' && !shape.pressed && shape.title === '隐藏批注标记' && shape.leftOfComments, '眼睛的样子不对', shape);
      if (IOS) must(shape.width >= 44 && shape.reach.every(Boolean), 'iPhone 上眼睛点得到的地方不够 44', shape);
      await until('有图钉', async () => (await pins()) === 1);

      // 藏掉，再从列表点开一条：标记和眼睛都回来。
      await ui.click(EYE);
      await until('图钉藏起来了', async () => (await pins()) === 0 && (await eye()) === '显示批注标记');
      await openFromList();
      await until('从列表点开一条，标记和眼睛都回来', async () => (await pins()) === 1 && (await eye()) === '隐藏批注标记');
      // 气泡开着时点眼睛：只藏图钉，气泡还在；再从列表点同一条也回得来。
      await until('气泡开着', card);
      await ui.click(EYE);
      await until('图钉藏了', async () => (await pins()) === 0);
      await sleep(300);
      must(await card(), '点眼睛把开着的气泡收掉了');
      await openFromList();
      await until('开着的那一条再点一次，标记回来', async () => (await pins()) === 1 && (await eye()) === '隐藏批注标记');
      await fold();
      await closeList();

      // 正在打字时点眼睛：焦点和字都在。
      await say(['s2']);
      await until('开出留话框', async () => (await typing()) !== null);
      await cdp.send('Input.insertText', { text: '写到一半' }, h.viewInput());
      await ui.click(EYE);
      await until('藏了', async () => (await eye()) === '显示批注标记');
      await sleep(300);
      must(await typing() === '写到一半', '点眼睛抢了正在打字的焦点', await typing());
      must(await card(), '点眼睛把留话框收掉了');
      // 收掉它，另起一条：标记回来。
      await fold();
      await say(['t1']);
      await until('另起一条，标记和眼睛都回来', async () => (await eye()) === '隐藏批注标记');
      await fold();

      // 藏着的时候助手回话、来了新批注：不自己冒出来，数照样变。
      const [first] = await threads();
      await ui.click(EYE);
      // 眼睛当场就变，图钉要等淡出走完才算藏好；机器忙时那一下可能大半秒才画出来。藏好以后再来新的，冒没冒出来才说得准。
      await until('又藏了', async () => (await pins()) === 0 && (await eye()) === '显示批注标记');
      await h.tool('reply', { file: path, thread: first.id, text: '助手回了一句' });
      await h.comments.create(id, { anchor: first.anchor, label: first.label, location: first.location, text: '后来的一条', session: h.SESSION });
      await until('数变了', async () => (await count()) === '2');
      await sleep(600);
      await drawnTwice();
      must(await eye() === '显示批注标记' && (await pins()) === 0, '藏着的标记自己冒出来了', [await eye(), await pins()]);
      await ui.click(EYE);
      await until('点回来', async () => (await pins()) > 0 && (await eye()) === '隐藏批注标记');
      await shot(`眼睛-${kind}`);

      // 看旧版本时本来就不画标记，也不摆眼睛。
      await h.buffer.write(id, [{ op: 'update', path: 'elements/s1', patch: { text: '改过' } }], { actor: 'agent', session: h.SESSION });
      await until('有两版可看', async () => (await ui.versions()).length >= 2);
      await ui.look((await ui.versions()).at(-1).n);
      await until('看旧版本时没有眼睛', async () => (await eye()) === null);
      await ui.back();
      await until('回来又有了', async () => (await eye()) === '隐藏批注标记');

      // 左上右上挤在一起的最坏情形：名字长、出事那一句加重试、右上三颗、两位数。
      await h.setTell({ told: false });
      await h.comments.send(id, first.id, { session: h.SESSION }).catch(() => {});
      await until('名字旁写明没送到', () => ev(`Boolean(document.querySelector('.ca-chrome .cc-problem')?.getClientRects().length)`), 15_000);
      const crowded = [];
      for (const now of IOS ? [[390, 760], [350, 640], [320, 640]] : [[320, 640], [760, 640]]) {
        await size(now);
        await settled();
        await sleep(200);
        await ev(`__codaArtifacts.chrome.assistant({ tune: { count: 12, fresh: true }, comments: { count: 34 } })`);
        await drawnTwice();
        const seen = await ev(`(() => {
          const box = (selector) => document.querySelector(selector).getBoundingClientRect();
          const tl = box('.ca-chrome .cc-tl'), tr = box('.ca-chrome .cc-tr'), name = box('.ca-chrome .cc-name');
          return { tl: [tl.left, tl.right], tr: [tr.left, tr.right], name: name.width, word: box('.ca-chrome .cc-name .cc-text').width, retry: box('.ca-chrome .cc-problem .cc-b:not(.cc-what)').right, three: [...document.querySelectorAll('.ca-chrome .cc-tr [data-id]')].filter((n) => n.getClientRects().length).map((n) => n.dataset.id).join(' '), inner: innerWidth };
        })()`);
        await shot(`眼睛-挤-${now.join('x')}`);
        crowded.push(`${now[0]} 宽：名字 ${Math.round(seen.name)}、看得见的字 ${Math.round(seen.word)}，离右上 ${Math.round(seen.tr[0] - seen.tl[1])}`);
        must(seen.word >= 24, `${now.join('x')}：名字一个字都看不见了（${crowded.join('；')}）`, seen);
        must(seen.three === 'marks tune comments' && seen.tl[1] <= seen.tr[0] && seen.tr[1] <= seen.inner && seen.retry <= seen.tl[1] + 0.5 && seen.name >= 28, `${now.join('x')}：左上和右上叠住了（${crowded.join('；')}）`, seen);
      }

      // 只改窗口大小、别的什么都没动：左上让出来的宽度跟着重算，宽回去也不留着窄时的限制。
      const corners = () => ev(`(() => { const a = document.querySelector('.ca-chrome .cc-tl').getBoundingClientRect(), b = document.querySelector('.ca-chrome .cc-tr').getBoundingClientRect(); return { width: a.width, right: a.right, left: b.left }; })()`);
      const resized = async (now) => { await size(now); await settled(); await drawnTwice(); return corners(); };
      const [wideSize, narrowSize] = IOS ? [[390, 760], [320, 640]] : [[760, 640], [320, 640]];
      const wide = await resized(wideSize);
      const narrow = await resized(narrowSize);
      const again = await resized(wideSize);
      must([wide, narrow, again].every((one) => one.right <= one.left) && narrow.width < wide.width && Math.abs(again.width - wide.width) < 1, '只改窗口大小时左上的宽度没跟着重算', { wide, narrow, again });

      // 全处理完、又没藏着：眼睛不在；正藏着的话还在，点回来才走。
      await ownSize();
      await ui.click(EYE);
      await until('藏了', async () => (await eye()) === '显示批注标记');
      for (const thread of await threads()) await h.tool('resolve', { file: path, thread: thread.id });
      await until('数没了', async () => (await count()) === '');
      must(await eye() === '显示批注标记', '全处理完了，藏着时眼睛得还在', await eye());
      // 留话框里写了没记下的两个字还搁着：它是个标记。
      await ui.click(EYE);
      await until('搁着的草稿也算标记', async () => (await eye()) === '隐藏批注标记');
      await say(['s2']);
      await until('搁着的话回来了', async () => (await typing()) === '写到一半');
      await ev(`(() => { let node = document.activeElement; while (node?.shadowRoot?.activeElement) node = node.shadowRoot.activeElement; node.select(); })()`);
      await h.key('Backspace', 'Backspace', 8);
      await until('删空了', async () => (await typing()) === '');
      await ui.escape();
      await fold();
      await closeList();
      await until('一个标记都没有了，眼睛收掉', async () => (await eye()) === null);

      // 带面板的那种滑杆形标记也算：只有它一个，眼睛照样出、照样藏得住。
      const gap = { id: 'gap', kind: 'slider', label: '往下', min: 0, max: 40, step: 10, value: 0 };
      await h.tool('propose', { file: path, at: 's2', say: '往下挪一点。', title: '挪一挪', controls: [gap], compute: '(inputs) => [{ op: "update", path: "elements/s2", patch: { y: 180 + inputs.gap } }]' });
      const sliders = () => ev(`${h.DEEP}('[data-comment-pin][aria-label^="调整 ·"]').filter((node) => getComputedStyle(node).visibility !== 'hidden').length`);
      await until('滑杆形标记出来，眼睛也出来', async () => (await sliders()) === 1 && (await pins()) === 1 && (await eye()) === '隐藏批注标记');
      await ui.click(EYE);
      await until('滑杆形标记藏了', async () => (await pins()) === 0 && (await eye()) === '显示批注标记');
      await ui.click(EYE);
      await until('滑杆形标记回来', async () => (await sliders()) === 1 && (await eye()) === '隐藏批注标记');
      return `没批注时没有；记下一条就出；藏、显、从列表点开回来；气泡和打字不受影响；看旧版本时收起；左上右上不叠（${crowded.join('；')}）`;
    } finally {
      h.setTell({ told: true });
      await ev(`localStorage.removeItem('open-artifacts-whiteboard-hide-comment-marks')`).catch(() => {});
      await ui.noLayer().catch(() => {});
      await ownSize();
      await go(BOARD);
    }
  });

  await h.step('tools-moves', '旧界面里的每一样，照对照表在真页面上点得到，几下也一样', async () => {
    const LAYERED = `data:image/svg+xml;base64,${Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 200 120"><g id="back"><rect width="200" height="120" fill="#cde"/></g><g id="front"><circle cx="100" cy="60" r="40" fill="#e54"/></g></svg>').toString('base64')}`;
    const rows = new Map();
    for (const move of Object.values(MOVES).flat()) {
      if (move.gone || move.elsewhere || (IOS && move.phone)) continue;
      const path = pathTo(move.where, IOS, move.want);
      rows.set(JSON.stringify([move.where, path.keys]), { ...move, path });
    }
    const wheres = Map.groupBy(rows.values(), (one) => one.where);
    const target = (selector) => ev(`(() => {
      const node = [...document.querySelectorAll(${JSON.stringify(selector)})].find((one) => one.getClientRects().length);
      if (!node) return '没有';
      node.scrollIntoView({ block: 'nearest', inline: 'nearest' });
      const r = node.getBoundingClientRect(), x = r.x + r.width / 2, y = r.y + r.height / 2, hit = document.elementFromPoint(x, y);
      if (!hit || !(node.contains(hit) || hit.contains(node))) return '被盖着';
      const small = Math.min(r.width, r.height);
      return ${JSON.stringify(IOS)} && small < 32 && !node.querySelector('button, input') ? '太小 ' + small : '';
    })()`);
    /** 画布上一处空白。 */
    const blank = () => ev(`(() => {
      const root = document.getElementById('root').getBoundingClientRect();
      for (let fy = 0.2; fy < 0.8; fy += 0.05) for (let fx = 0.1; fx < 0.9; fx += 0.05) {
        const x = root.x + root.width * fx, y = root.y + root.height * fy, hit = document.elementFromPoint(x, y);
        if (hit?.closest('.wb-surface') && !hit.closest('[data-wb-id], button')) return { x, y };
      }
      throw new Error('没有空白处');
    })()`);
    const bad = [];
    const seen = [];
    let file = 0;
    for (const [where, moves] of wheres) {
      const [place, name] = where.includes(':') ? where.split(':') : ['bar', where];
      const scene = place === 'bottom' ? [[], []] : name === 'board' ? SCENES.arrows : SCENES[name];
      const items = scene[0].map((one) => ({ ...one, ...(name === 'layered' || name === 'layer' ? (one.type === 'image' ? { src: LAYERED, style: 'draft' } : {}) : {}), ...(name === 'linked' && one.id === 'a' ? { text: '[网页](https://example.com/)' } : {}) }));
      if (name === 'board') items.push({ type: 'arrow', id: 'flow', from: [0, 900], to: [200, 900], color: 'ink', head: 'end', dash: true, flow: true }, { type: 'container', id: 's', x: 300, y: 600, w: 300, h: 200, color: 'green', text: '分区' });
      const board = `moves-${(file += 1)}.board.json`;
      await writeFile(join(h.WORKSPACE, board), JSON.stringify({ format: 'open-artifacts-whiteboard', version: 1, title: where, items: items.filter((one) => one.id !== 'z') }, null, 2));
      await go(board);
      // 大家加的颜色不进文件，打开以后再写。
      if (where === 'bottom:pen') await h.buffer.write((await h.buffer.open({ session: h.SESSION, path: board })).id, [{ op: 'set', path: 'board/inks', data: { colors: { 112233: 1 } } }], { actor: 'agent', session: h.SESSION });
      await h.key('0', 'Digit0', 48, MOD);
      await settled();
      /** 从什么也没开回到这个场面开头；回答开头算几下。 */
      const start = async () => {
        await ui.noLayer();
        if (place === 'menu') {
          // 嵌着的网页选中以后，右键归网页自己，所以从没选中的开始；箭头特意先选中，右键点在盖着它的那条线上。
          for (let i = 0; i < 3 && (await ui.popIds()) !== null; i += 1) await ui.escape();
          if (name === 'arrow') {
            // 不用点的：接连点两下是改箭头上的字。
            await h.key('a', 'KeyA', 65, MOD, ['selectAll']);
            await until('选中了', async () => (await ui.popIds()) !== null);
          }
          await right(name === 'board' ? await blank() : name === 'many' ? (await h.key('a', 'KeyA', 65, MOD, ['selectAll']), await at('a')) : name === 'table' ? await h.center('#root [data-wb-id="a"] [data-wb-row="r2"][data-wb-col="c1"]') : await at('a'));
          await until('右键那一层开了', () => ui.has(ui.layer('menu')));
          return 1;
        }
        if (where === 'bottom:pen') {
          if (IOS && !(await ui.has('.ca-chrome .cc-bar[data-mode="phone"]'))) await ui.bar('pen');
          return 0;
        }
        if (place === 'bottom') return 0;
        if (name === 'typing' || name === 'cell') {
          if (!(await typing())) {
            await h.mouseClick(name === 'cell' ? await h.center('#root [data-wb-id="a"] [data-wb-row="r2"][data-wb-col="c1"]') : await at('a'), 2);
            await until('在打字', typing);
          }
          return 0;
        }
        if ((await ui.popIds()) === null) {
          if (['many', 'grouped', 'arrows'].includes(name)) await h.key('a', 'KeyA', 65, MOD, ['selectAll']);
          else await h.mouseClick(await at('a'));
          await until('条出来了', async () => (await ui.popIds()) !== null);
          if (name === 'layer') {
            await h.mouseClick(await at('a'), 2);
            await until('选中一层', async () => (await ui.popIds())?.includes('hide'));
          }
        }
        return 1;
      };
      const root = place === 'menu' ? ui.layer('menu') : place === 'bar' ? '.ca-chrome .cc-pop' : IOS && where === 'bottom:' ? ui.layer('add') : '.ca-chrome .cc-bar';
      for (const { was, path } of moves) {
        try {
          let clicks = await start();
          // 只有笔正是共享颜色时才有「去掉这种颜色」。
          if (path.keys.at(-1) === 'forget-ink') {
            const pens = IOS ? 'pen-ink' : 'pen';
            await ui.open(pens, '.cc-bar');
            await ui.click(`${ui.layer(pens)} [data-value="#112233"]`);
            await ui.noLayer();
          }
          let inside = root;
          if (IOS && where === 'bottom:') {
            await ui.open('add', '.cc-plus');
            clicks += 1;
          }
          for (const key of path.keys.slice(0, -1)) {
            await ui.click(`${inside} [data-opens="${key}"]`);
            await until(`「${key}」那一层开了`, () => ui.has(ui.layer(key)));
            inside = ui.layer(key);
            clicks += 1;
          }
          const [id, value] = [path.keys.at(-1)].flat();
          const selector = `${inside} [data-id="${id}"]${value === undefined ? '' : ` [data-value="${value}"]`}`;
          let why = '没有';
          await until('最后那颗在', async () => (why = await target(selector)) === '', 3000).catch(() => {});
          clicks += 1;
          if (why) bad.push(`${was}（${where}）：${path.keys.flat().join(' › ')} ${why}`);
          else if (clicks !== path.clicks) bad.push(`${was}（${where}）：真点 ${clicks} 下，表里 ${path.clicks} 下`);
          seen.push([was, where, clicks]);
        } catch (error) {
          bad.push(`${was}（${where}）：${path.keys.flat().join(' › ')}：${error.message.slice(0, 300)}`);
        }
      }
      await ui.noLayer();
      for (let i = 0; i < 3; i += 1) await ui.escape();
    }
    if (origin !== null) await go(BOARD);
    must(bad.length === 0, `${bad.length} 行不对`, bad);
    return `${seen.length} 行都点得到，几下和表里一样；最多 ${Math.max(...seen.map(([, , clicks]) => clicks))} 下`;
  });

  // 下面两步用自己的分层插图板（画风、图里的一层），不动上面那块。
  const layered = (...groups) => `data:image/svg+xml;base64,${Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 200 120">${groups.join('')}</svg>`).toString('base64')}`;
  const block = (id, x, y, w, h, fill) => `<g id="${id}"><rect x="${x}" y="${y}" width="${w}" height="${h}" fill="${fill}"/></g>`;
  const SKY = block('天空', 4, 4, 192, 66, '#bfe0f5');
  const HOUSE = block('房子', 40, 62, 40, 44, '#d9734e');
  const TREE = block('树', 120, 56, 30, 50, '#4a8f55');
  const ART = '#root .wb-surface [data-wb-id="art"]';
  const rectOf = (selector) => ev(`((r) => r ? { l: r.left, t: r.top, r: r.right, b: r.bottom } : null)(document.querySelector(${JSON.stringify(selector)})?.getBoundingClientRect())`);
  /** 插图上按图里坐标的一点。 */
  const onArt = async (x, y) => {
    const r = await rectOf(ART);
    return { x: r.l + ((r.r - r.l) * x) / 200, y: r.t + ((r.b - r.t) * y) / 120 };
  };
  const openArt = async (path) => {
    await writeFile(join(h.WORKSPACE, path), JSON.stringify({ format: 'open-artifacts-whiteboard', version: 1, title: '插图', items: [{ type: 'image', id: 'art', x: 0, y: 0, w: 300, h: 180, src: layered(SKY, HOUSE, TREE) }] }, null, 2));
    await go(path);
    const { id } = await h.buffer.open({ session: h.SESSION, path });
    return { id, saved: async () => JSON.parse(await readFile(join(h.WORKSPACE, path), 'utf8')).items.find((one) => one.id === 'art') };
  };
  const own2 = (id, label, run) => h.step(id, label, async () => {
    try {
      await size(own);
      return await run();
    } catch (error) {
      await shot(`没过-${id}-${kind}`);
      throw error;
    } finally {
      await ui.noLayer().catch(() => {});
      for (let i = 0; i < 4; i += 1) await ui.escape().catch(() => {});
      await ownSize();
    }
  });

  await own2('tools-look', '插图的画风：那一层不盖住图（矮窗口也是），换一种写进文件，撤销变回来', async () => {
    /** 在现在的窗口里开一份新板（图在正中）、点中插图、开画风。`spot` 每次换一处：同一个点紧接着点两下算双击，会进到层里。 */
    const openLooks = async (path, spot) => {
      const art = await openArt(path);
      await h.mouseClick(await onArt(...spot));
      await until('条上有「画风」', async () => (await ui.popIds())?.includes('look'));
      await ui.open('look', '.cc-pop');
      await until('七张小图都画出来了', () => ev(`document.querySelectorAll('${ui.layer('look')} .wb-looks img').length === 7`));
      return art;
    };
    const close = async () => {
      await ui.noLayer();
      for (let i = 0; i < 2; i += 1) await ui.escape();
    };
    /** 画风那一层现在摆得对不对；回答它在图的哪边。 */
    const clear = async (name) => {
      const layer = await rectOf(ui.layer('look'));
      const image = await rectOf(ART);
      const seen = await ev(`({ w: innerWidth, h: innerHeight, height: document.querySelector('${ui.layer('look')}').offsetHeight, buttons: [...document.querySelectorAll('${ui.layer('look')} [data-look]')].map((node) => [node.offsetWidth, node.offsetHeight]) })`);
      must(layer.l >= 0 && layer.t >= 0 && layer.r <= seen.w && layer.b <= seen.h, '画风那一层出了页面', { layer, seen });
      must(layer.r <= image.l || layer.l >= image.r || layer.b <= image.t || layer.t >= image.b, '画风那一层盖住了图', { layer, image });
      must(seen.height <= 156, '画风那一层高过 156', seen.height);
      if (IOS) must(seen.buttons.every(([w, height]) => w >= 44 && height >= 44), '画风的钮不到 44', seen.buttons);
      return `${name} 高 ${seen.height}，在图${layer.b <= image.t ? '上面' : layer.t >= image.b ? '下面' : '旁边'}`;
    };
    const short = IOS ? [375, 667] : [760, 640];
    await size(short);
    await openLooks('look-short.board.json', [150, 30]);
    await shot(`画风-${short.join('x')}`);
    const said = [await clear(short.join('×'))];
    await close();
    await size(own);
    const art = await openLooks('look.board.json', [60, 90]);
    await shot(`画风-${own.join('x')}`);
    said.push(await clear(own.join('×')));
    await ui.click(`${ui.layer('look')} [data-look="comic"]`);
    await until('文件里换成了漫画', async () => (await art.saved()).style === 'comic');
    await ui.noLayer();
    await undo();
    await until('撤销以后文件里没有画风了', async () => (await art.saved()).style === undefined);
    return `${said.join('；')}；换成漫画写进了文件，撤销变回来`;
  });

  await own2('tools-layer', '图里的一层：双击进去说一句，批注记的是这一层；这层删了，卡片写找不到了，不挂到旁边那层', async () => {
    const art = await openArt('layer.board.json');
    await h.key('0', 'Digit0', 48, MOD);
    await settled();
    await h.mouseClick(await onArt(60, 90), 2);
    await until('进到了层里', async () => (await ui.popIds())?.includes('hide'));
    await ui.pop('say');
    const typed = () => ev(`(() => { let node = document.activeElement; while (node?.shadowRoot?.activeElement) node = node.shadowRoot.activeElement; return node?.matches('textarea') ? node.value : null; })()`);
    await until('开出留话框', async () => (await typed()) !== null);
    await cdp.send('Input.insertText', { text: '房子窄一点' }, input());
    await until('字进了框', async () => (await typed()) === '房子窄一点');
    await enter();
    const thread = async () => (await h.comments.list(art.id)).threads.find((one) => JSON.stringify(one).includes('房子窄一点'));
    const made = await until('批注记下了', thread);
    must(made.location?.part === 'layers/房子', '批注记的不是这一层', made.location);
    // 发完由小条说着，点它开气泡。就让它开着，层删掉以后看它当场改口。
    await h.mouseClick(await h.deepCenter(`.ask-strip[data-thread="${made.id}"] .ask-say`));
    await until('气泡开了', () => ev(`${h.DEEP}('[data-comment-card] [data-comment-status]').length > 0`));
    /** 图钉离图里 (x, y) 那一点多远。 */
    const away = async (x, y) => {
      const pin = await h.deepCenter(`[data-comment-pin="${made.id}"]`);
      const at = await onArt(x, y);
      return Math.round(Math.hypot(pin.x - at.x, pin.y - at.y));
    };
    await until('图钉贴着房子的角', async () => (await away(80, 62)) < 40);
    await h.buffer.write(art.id, [{ op: 'update', path: 'elements/art', patch: { src: layered(SKY, TREE) } }], { actor: 'agent', session: h.SESSION });
    await until('图钉退到整张图的角上', async () => (await away(200, 0)) < 40);
    must((await away(150, 56)) > 60, '图钉挂到了旁边那层');
    const line = () => ev(`${h.DEEP}('[data-comment-said]')[0]?.textContent ?? null`);
    await until('卡片上写着找不到了', async () => (await line()) === '原来说的那一层找不到了').catch(async (error) => {
      const seen = await ev(`({ cards: ${h.DEEP}('[data-comment-card]').map((node) => node.innerText.slice(0, 200)), lines: ${h.DEEP}('[data-comment-said]').map((node) => node.textContent) })`);
      throw new Error(`${error.message}；${JSON.stringify(seen)}`);
    });
    await shot(`层没了-${kind}`);
    const kept = await thread();
    must(kept.location?.part === 'layers/房子', '批注改记到别处了', kept.location);
    return `批注记的是 ${made.location.part}；删掉以后卡片写「${await line()}」，图钉在整张图的角上`;
  });

  if (process.env.HARNESS_SHOTS_DIR) {
    await cdp.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: 'dark' }] }, input());
    try {
      await fresh();
      await select('s1');
      await ui.open('color', '.cc-pop');
      await shot(`深色-${kind}`);
      await ui.noLayer();
    } catch (error) {
      console.log(`深色那张没截成：${error.message}`);
    } finally {
      await cdp.send('Emulation.setEmulatedMedia', { features: [] }, input());
      await ownSize();
    }
  }
  await go('sample.board.json');
}
