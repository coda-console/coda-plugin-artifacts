// 白板上选几样、一起说一句（harness.mjs 的一部分，两种跑法都做）：拖框、多选、写到一半再指一处、一处一行、Esc 一层一层退，
// 挪画面的几条路，看旧版本时框几样恢复，别人同时在改。单独跑：HARNESS_ONLY=picks node scripts/harness.mjs [--ios]。
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { toolHands } from './board-hands.mjs';
import { boardPages } from './harness-look.mjs';
import { LOOK, WIDTHS, fits } from './picking-bar.mjs';

const IPHONE = process.argv.includes('--ios');
export const PICKS_CHECKS = ['picks-walk', ...(IPHONE ? [] : ['picks-walk-narrow', 'picks-band', 'picks-keys']), 'picks-escape', 'picks-mode', 'picks-inert', 'picks-tick', ...(IPHONE ? ['picks-fit'] : []), 'picks-pan', ...(IPHONE ? ['picks-pencil'] : []), 'picks-old', 'picks-others', 'picks-spare-gone', 'picks-spare-away', 'picks-spare-list', ...(IPHONE ? [] : ['picks-spare-draft', 'picks-spare-big', 'picks-spare-big-head', 'picks-spare-big-list', 'picks-spare-edge']), 'picks-spare-stack', 'picks-spare-beside', 'picks-spare-hidden', 'picks-away', 'picks-handed', 'picks-sizes'];

const BOARD = 'picks.board.json';
const NEXT = 'picks-next.board.json';
const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAQAAAAECAYAAACp8Z5+AAAAEklEQVR4nGNoOPD/PzJmIF0AANZ+M+E/zPHJAAAAAElFTkSuQmCC';
const card = (id, x, y, text, color = 'blue') => ({ type: 'shape', kind: 'rounded', id, x, y, w: 130, h: 76, color, text });
const ITEMS = [
  card('c0', 0, 0, '出发清单'), card('c1', 170, 0, '帐篷', 'green'), card('c2', 340, 0, '睡袋', 'pink'),
  card('c3', 0, 120, '炉子'), card('c4', 170, 120, '头灯', 'green'), card('c5', 340, 120, '雨衣', 'pink'),
  { type: 'container', id: 'f', x: 0, y: 270, w: 300, h: 180, color: 'blue', text: '还没买' }, card('in', 20, 300, '气罐', 'yellow'),
  { type: 'link', id: 'web', x: 340, y: 240, href: 'https://example.com/card', title: '天气预报', kind: 'web' },
  { type: 'link', id: 'doc', x: 340, y: 330, href: 'plan.md', title: '行程' },
  { type: 'note', id: 'words', x: 340, y: 400, w: 130, h: 60, color: 'yellow', tilt: 0, text: '[装备表](https://example.com/words)' },
];
const MOD = process.platform === 'darwin' ? 4 : 2;
const SHIFT = 8;

const must = (ok, what, seen) => {
  if (!ok) throw new Error(`${what}${seen === undefined ? '' : `：${JSON.stringify(seen)}`}`);
};
const same = (seen, wanted, what) => must(JSON.stringify(seen) === JSON.stringify(wanted), `${what}（要 ${JSON.stringify(wanted)}）`, seen);

export async function picksChecks(h) {
  const { until, sleep, cdp, IOS, DEEP } = h;
  const { shot, size, ownSize, camera, settled, go } = boardPages(h);
  const ui = toolHands(h);
  const { ev } = ui;
  const own = IOS ? [390, 760] : [860, 700];
  const node = (id) => `#root .wb-surface [data-wb-id="${id}"]`;
  const input = () => h.viewInput();
  const finger = (type, x, y) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] : [{ x, y }] }, input());
  const mouse = (type, x, y, more = {}) => cdp.send('Input.dispatchMouseEvent', { type, x, y, button: 'left', buttons: type === 'mousePressed' ? 1 : 0, clickCount: 1, ...more }, input());
  const move = (x, y, more = {}) => cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y, ...more }, input());
  const tap = async ({ x, y }, modifiers = 0) => {
    if (IOS) return void (await Promise.all([finger('touchStart', x, y), finger('touchEnd')]));
    await move(x, y, { modifiers });
    await mouse('mousePressed', x, y, { modifiers });
    await mouse('mouseReleased', x, y, { modifiers });
  };
  /** 从 `from` 拖到 `to`，松手前叫一次 `during`。`button`、`buttons`：右键、中键。 */
  const drag = async (from, to, { modifiers = 0, hold = 0, during = null, button = 'left', buttons = 1 } = {}) => {
    if (IOS) await finger('touchStart', from.x, from.y);
    else {
      await move(from.x, from.y, { modifiers });
      await mouse('mousePressed', from.x, from.y, { modifiers, button, buttons });
    }
    if (hold) await sleep(hold);
    for (let n = 1; n <= 8; n += 1) {
      const [x, y] = [from.x + ((to.x - from.x) * n) / 8, from.y + ((to.y - from.y) * n) / 8];
      if (IOS) await finger('touchMove', x, y);
      else await move(x, y, { button, buttons, modifiers });
    }
    await during?.();
    if (IOS) await finger('touchEnd');
    else await mouse('mouseReleased', to.x, to.y, { modifiers, button });
  };
  const box = (id) => ev(`(() => { const r = document.querySelector('${node(id)}').getBoundingClientRect(); return { l: r.left, t: r.top, r: r.right, b: r.bottom, x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`);
  /** 从 `a` 的左上外面拖到 `b` 里面。`gap`：离多远起手；选着几样时大框四角有改大小的把手，要离远些。 */
  const across = async (a, b, gap = 9) => { const [from, to] = [await box(a), await box(b)]; return [{ x: from.l - gap, y: from.t - gap }, { x: to.x, y: to.y }]; };
  /** 区域里空着的地方、四张卡片当中的空白。 */
  const inside = async () => { const [f, it] = [await box('f'), await box('in')]; return { x: (it.r + f.r) / 2, y: f.b - 12 }; };
  const outside = async () => { const [a, b] = [await box('c0'), await box('c4')]; return { x: (a.r + b.l) / 2, y: (a.b + b.t) / 2 }; };

  let fileId = null;
  const docs = async () => Object.fromEntries((await h.buffer.snapshot(fileId)).documents.filter((one) => one.path.startsWith('elements/')).map((one) => [one.path.slice('elements/'.length), one.data]));
  let origin = null;
  const threads = async () => (await h.comments.list(fileId)).threads;
  const fresh = async (at) => {
    await size(at);
    if (fileId === null) {
      await writeFile(join(h.WORKSPACE, 'plan.md'), '# 行程\n\n周六出发。\n');
      await writeFile(join(h.WORKSPACE, BOARD), JSON.stringify({ format: 'open-artifacts-whiteboard', version: 1, title: '露营', items: ITEMS }, null, 2));
      await go(BOARD);
      fileId = (await h.buffer.open({ session: h.SESSION, path: BOARD })).id;
      origin = await docs();
    }
    await ui.back();
    for (let i = 0; i < 4; i += 1) await ui.escape();
    await until('改动都存下了', async () => (await ev('window.__openArtifactsSync?.pending ?? 0')) === 0);
    for (const thread of await threads()) await h.comments.remove(fileId, thread.id);
    const now = await docs();
    const writes = [
      ...Object.keys(now).filter((id) => !(id in origin)).map((id) => ({ op: 'delete', path: `elements/${id}` })),
      ...Object.entries(origin).filter(([id, one]) => JSON.stringify(now[id]) !== JSON.stringify(one)).map(([id, data]) => ({ op: 'set', path: `elements/${id}`, data })),
    ];
    if (writes.length) await h.buffer.write(fileId, writes, { actor: 'agent', session: h.SESSION });
    await until('画面是开头的样子', async () => (await h.shownIds()).sort().join() === Object.keys(origin).sort().join());
    await until('没有批注', async () => !(await h.deepHas('[data-comment-pin]')));
    // 上一步写了没记下的：打开、清空、收起来。
    for (let i = 0; i < 6 && await h.deepHas('[data-comment-parked]'); i += 1) {
      await h.mouseClick(await h.deepCenter('[data-comment-parked]'));
      await until('打开了没写完的那句', async () => (await words())?.[2]);
      await h.key('a', 'KeyA', 65, MOD, ['selectAll']);
      await h.key('Backspace', 'Backspace', 8);
      await until('清空了', async () => (await words())?.[0] === '');
      await ui.escape();
    }
    await ev(`document.querySelector('#ca-notice [data-action="dismiss"]')?.click()`);
    await ui.bar('fit');
    if (IOS) await ui.noLayer();
    await settled();
  };
  const step = (id, label, run, at = own) => h.step(id, label, async () => {
    try {
      await fresh(at);
      return await run();
    } catch (error) {
      await shot(`没过-${id}`);
      throw error;
    } finally {
      await ui.back().catch(() => {});
      for (let i = 0; i < 4; i += 1) await ui.escape().catch(() => {});
      await ownSize();
    }
  });

  /** 画出来的：每样一圈几条、打勾几个、有没有拖着的框、写着时每样一圈几条、大框在不在、底下那一条。 */
  const seen = () => ev(`(() => {
    const count = (selector) => document.querySelectorAll('#root ' + selector).length;
    const bar = document.querySelector('.ca-chrome .cc-bar'), show = (n) => n?.getClientRects().length > 0;
    return { lines: count('.wb-sel-hairline'), phase: document.querySelector('#root .wb-sel-hairline')?.dataset.phase ?? null, checks: count('[data-wb-check]'), band: count('.wb-sel-marquee'), about: count('.wb-comment-pick'), frame: count('.wb-sel-frame'), pop: show(document.querySelector('.ca-chrome .cc-pop')),
      bar: bar.dataset.mode === 'pick' ? [...bar.querySelectorAll('[data-id]')].filter(show).map((n) => n.innerText.trim()).join('｜') : null };
  })()`);
  const picked = (n, last = '说一句｜完成') => until(`底下写着 ${n} 处`, async () => { const { bar } = await seen(); return bar === (n === 0 ? `点一下加上，再点去掉｜${last}` : `${n === 1 ? '已选 1 处，再点别处加上' : `已选 ${n} 处`}｜${last}`); }, 4000).catch(async (error) => { throw new Error(`${error.message}；现在 ${JSON.stringify(await seen())}`); });
  const press = (id) => ui.click(`.ca-chrome .cc-bar[data-mode="pick"] [data-id="${id}"]`);
  /** 点进 `多选`，等那一条接得住点按。 */
  const start = async () => {
    await ui.bar('many');
    await until('底下换成多选那一条', async () => (await seen()).bar !== null);
    await sleep(450);
  };
  const write = '[data-cds="CommentComposer"] textarea';
  /** 卡片上一处一行写着什么；超过三行的先展开。 */
  const rows = () => ev(`(() => { ${DEEP}('[data-place-more][aria-expanded="false"]')[0]?.click(); return new Promise((done) => requestAnimationFrame(() => done(${DEEP}('[data-place-go]').map((n) => n.textContent.trim())))); })()`);
  const words = () => ev(`(() => { const t = ${DEEP}('${write}')[0]; let at = document.activeElement; while (at?.shadowRoot?.activeElement) at = at.shadowRoot.activeElement; return t ? [t.value, t.selectionStart, at === t] : null; })()`);
  const type = async (text) => {
    await until('光标在写话的框里', async () => (await words())?.[2]);
    await cdp.send('Input.insertText', { text }, input());
    await until(`写着「${text}」`, async () => (await words())?.[0].includes(text));
  };
  const save = async (count = 1) => {
    await h.clickDeep('[data-cds="CommentComposer"] button', '先记下');
    return until('记下了', async () => { const all = await threads(); return all.length === count && all.at(-1); });
  };
  const named = (thread) => /wg:([^:]+):/.exec(thread.anchor)?.[1].split(',') ?? thread.location.ids;
  const inView = async (id) => { const [r, root] = [await box(id), await ev(`(({ left, top, right, bottom }) => ({ left, top, right, bottom }))(document.getElementById('root').getBoundingClientRect())`)]; return r.x > root.left && r.x < root.right && r.y > root.top + 40 && r.y < root.bottom - 60; };
  const wheel = (dx, dy, x = own[0] / 2, y = own[1] / 2) => cdp.send('Input.dispatchMouseEvent', { type: 'mouseWheel', x, y, deltaX: dx, deltaY: dy }, input());

  const walk = async (name) => {
    const before = await camera();
    const [from, to] = await across('c0', 'c2');
    if (IOS) {
      await shot(`${name}-1a-加号里`).catch(() => {});
      await ui.open('add', '.cc-plus');
      await shot(`${name}-1-加号里`);
      await start();
      for (const id of ['c0', 'c1', 'c2']) await tap(await box(id));
      await picked(3);
    } else {
      await shot(`${name}-1-底边`);
      await drag(from, to, { during: async () => {
        await until('框着', async () => (await seen()).band === 1 && (await seen()).lines === 3);
        const now = await seen();
        same([now.phase, now.checks, now.frame, now.pop], ['framing', 0, 0, false], '拖着框时只有每样一圈细的，条收着');
        await shot(`${name}-2-拖着框`);
      } });
      await until('三样选上了，条在', async () => { const now = await seen(); return now.lines === 3 && now.frame === 1 && now.pop && now.phase === 'held'; });
      same(await settled(), before, '框选时画面没动');
      await shot(`${name}-3-选着三样`);
      await start();
      await picked(3);
    }
    const now = await seen();
    same([now.phase, now.checks, now.frame, now.pop, now.band], ['picking', 3, 0, false, 0], '多选时每样一圈、打勾，没有把手，条不在');
    await tap(await box('c1'));
    await picked(2);
    const [a, b] = await across('c3', 'c4');
    await drag(a, b);
    await picked(4);
    await shot(`${name}-4-多选`);
    await press('pick-say');
    await until('卡片上四行', async () => (await rows()).length === 4);
    same((await rows()).map((one) => /「?([^「」"]+)["」]?$/.exec(one)?.[1]), ['出发清单', '睡袋', '炉子', '头灯'], '一处一行，按选的先后');
    await until('写着时每样一圈', async () => { const { about, lines, frame } = await seen(); return about === 4 && lines === 0 && frame === 0; });
    await type('这几样都要带齐');
    for (let i = 0; i < 3; i += 1) await h.key('ArrowLeft', 'ArrowLeft', 37);
    await until('光标在中间', async () => (await words())[1] === 4);
    await shot(`${name}-5-写着四处`);
    await h.mouseClick(await h.deepCenter('[data-place-add]'));
    await picked(4, '完成');
    same(await words(), null, '加减的时候卡片让开');
    await sleep(450);
    await tap(await box('c5'));
    await picked(5, '完成');
    await tap(await box('c0'));
    await picked(4, '完成');
    await press('pick-done');
    await until('回到卡片', async () => (await rows()).length === 4);
    same(await words(), ['这几样都要带齐', 4, true], '字和光标还在');
    await type('一');
    const thread = await save();
    same([named(thread), thread.messages[0].text, thread.places], [['c2', 'c3', 'c4', 'c5'], '这几样都一要带齐', undefined], '记下的几样和字');
    // 记下就收：点标记打开。
    if (!(await rows()).length) await h.mouseClick(await h.deepCenter(`[data-comment-pin="${thread.id}"]`));
    await until('点开一处一行', async () => (await rows()).length === 4);
    await until('每样一圈', async () => (await seen()).about === 4);
    must((await ev(`${DEEP}('[data-comment-spare]').length`)) === 3, '别的三样各有一颗小点');
    await shot(`${name}-6-点开一条`);
    // 挪到看不见头灯的地方，点第三行，画面过去。
    if (!IOS) {
      // 横着挪：标记还在画面上，卡片就还在。
      for (let i = 0; i < 12 && await inView('c4'); i += 1) await wheel(50, 0, 40, 600);
      must(!(await inView('c4')), '没能把头灯挪出画面');
      await settled();
      await h.mouseClick(await h.deepCenter('[data-place-line]:nth-child(3) [data-place-go]'));
    } else await h.mouseClick(await h.deepCenter('[data-place-line]:nth-child(3) [data-place-go]'));
    await settled();
    await until('第三行说的那样露出来了', () => inView('c4'));
    return `${name}：框或点选 3 → 减 1 → 又框 2 → 说一句 4 行 → 加 1 去头一样 → 记下 ${named(thread).join('、')}`;
  };

  await step('picks-walk', '选几样、写到一半再加减、记下、点开、点一行画面过去', () => walk(IOS ? 'iPhone' : 'Mac-860'));
  if (!IOS) await step('picks-walk-narrow', '同一趟，窄的窗口（480）', () => walk('Mac-480'), [480, 700]);

  if (!IOS) await step('picks-band', '拖框：⇧ 只加、空白处点一下全放开、头两次说怎么挪画面；多选连点两下没退出，停在「完成」上看得见字', async () => {
    await ev(`localStorage.removeItem('ca-told:board-pan')`);
    await h.reload();
    await settled();
    await ui.bar('fit');
    await settled();
    const [from, to] = await across('c0', 'c1');
    await drag(from, to);
    const hint = await until('说了一句', ui.hint, 1500);
    same(hint, '挪画面：两指滑，或按住右键拖', '提示');
    const [a, b] = await across('c3', 'c4', 18);
    await drag(a, b, { modifiers: SHIFT });
    await until('⇧ 接着加', async () => (await seen()).lines === 4);
    await drag(...await across('c0', 'c1', 28), { modifiers: SHIFT });
    same((await seen()).lines, 4, '⇧ 框到选过的不去掉');
    await drag(await inside(), { x: (await box('in')).l + 4, y: (await box('in')).t + 4 });
    await until('区域里空着的地方也能框', async () => (await ui.popIds()) !== null && (await seen()).lines === 0);
    await tap(await outside());
    await until('都放开了', async () => (await ui.popIds()) === null);
    same(JSON.stringify(await docs()), JSON.stringify(origin), '框来框去，白板没变');
    // 连点两下：第二下落在换上来的那一条上，不算。
    const many = await ev(`(() => { const r = document.querySelector('.ca-chrome .cc-bar [data-id="many"]').getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()`);
    await tap(many);
    await tap(many);
    await sleep(500);
    await picked(0);
    const done = await ev(`(() => { const r = document.querySelector('.ca-chrome .cc-bar [data-id="pick-done"]').getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()`);
    await move(done.x, done.y);
    await sleep(300);
    const contrast = await ev(`(() => {
      const n = document.querySelector('.ca-chrome .cc-bar [data-id="pick-done"]'), s = getComputedStyle(n), c = document.createElement('canvas').getContext('2d');
      const lum = (color) => { c.clearRect(0, 0, 1, 1); c.fillStyle = color; c.fillRect(0, 0, 1, 1); const [r, g, b] = [...c.getImageData(0, 0, 1, 1).data].map((v) => (v /= 255) <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
      const [x, y] = [lum(s.color), lum(s.backgroundColor)].sort((one, two) => two - one); return [(x + 0.05) / (y + 0.05), n.matches(':hover')];
    })()`);
    must(contrast[1] && contrast[0] >= 4.5, '停在「完成」上字看不清', contrast);
    await shot('Mac-860-7-停在完成上');
    await press('pick-done');
    await until('退出来了', async () => (await seen()).bar === null);
    return `提示：${hint}；停着时字和底的对比 ${contrast[0].toFixed(1)}`;
  });

  if (!IOS) await step('picks-keys', '键盘：Tab 走、回车加减、⌘A 全加、删除不管用；说一句以后光标在框里', async () => {
    await start();
    await h.key('Tab', 'Tab', 9);
    await until('走到头一样，还没选', () => ui.has('#root .wb-sel-focus'));
    await picked(0);
    await h.key('Enter', 'Enter', 13);
    await picked(1);
    await h.key('Tab', 'Tab', 9);
    await h.key('Enter', 'Enter', 13);
    await picked(2);
    await h.key('Backspace', 'Backspace', 8);
    await h.key('a', 'KeyA', 65, MOD);
    await picked(ITEMS.length);
    same(Object.keys(await docs()).length, ITEMS.length, '退格没删东西');
    await press('pick-say');
    await until('一样一行', async () => (await rows()).length > 0);
    await type('都看看');
    // ⌘K 就是底下那颗：从卡片进来回到卡片，不另开一张说整块白板。
    await h.mouseClick(await h.deepCenter('[data-place-add]'));
    await picked(ITEMS.length, '完成');
    await sleep(450);
    await tap(await box('c0'));
    await picked(ITEMS.length - 1, '完成');
    await h.key('k', 'KeyK', 75, MOD);
    await until('⌘K 回到卡片，少一行，字和光标还在', async () => { const now = await words(); return now?.[0] === '都看看' && now[2] && (await rows()).length === ITEMS.length - 1 && (await seen()).bar === null; });
    return 'Tab、回车、⌘A、⌘K 都对';
  });

  await step('picks-escape', 'Esc 一下只退一层：层、再指一处、卡片、多选、选中', async () => {
    await start();
    for (const id of ['c0', 'c1']) await tap(await box(id));
    await picked(2);
    await press('pick-say');
    await type('写一半');
    await h.mouseClick(await h.deepCenter('[data-place-add]'));
    await picked(2, '完成');
    await sleep(450);
    await tap(await box('c2'));
    await picked(3, '完成');
    await ui.open('name', '.cc-tl');
    const layers = [];
    const now = async () => [await ui.has('.ca-chrome [data-layer="name"]'), (await seen()).bar !== null, Boolean(await words()), await ui.popIds() !== null];
    layers.push(await now());
    await ui.escape();
    await until('层收了，还在加减', async () => { const [layer, bar] = await now(); return !layer && bar; });
    await ui.escape();
    await until('回到卡片，字还在', async () => (await words())?.[0] === '写一半' && (await rows()).length === 3 && (await seen()).bar === null);
    must((await words())[2], '光标没回到框里');
    // 按住拖着框的时候按 Esc：回到卡片，框作废，松手后那句话和选中都没动。
    await h.mouseClick(await h.deepCenter('[data-place-add]'));
    await picked(3, '完成');
    await sleep(450);
    await drag(...await across('c3', 'c4'), { during: async () => {
      await until('框着', async () => (await seen()).band === 1);
      await ui.escape();
      await until('框没了，回到卡片', async () => { const now = await seen(); return now.band === 0 && now.bar === null; });
    } });
    await sleep(300);
    same([(await seen()).lines, await ui.popIds(), (await rows()).length, (await words())?.[0]], [0, null, 3, '写一半'], '松手后选着的、说着的都没动');
    await ui.escape();
    await until('卡片收了', async () => (await words()) === null);
    // iPhone 上手指划过，四角就藏着：点一下空处叫回来。
    if (IOS) {
      await tap(await outside());
      await until('四角回来了', () => ev(`!document.querySelector('.cc-away')`));
    }
    // 写了一半的留着：点选几样进多选，再退。
    await start();
    await tap(await box('c4'));
    await tap(await box('c5'));
    await picked(2);
    await ui.escape();
    await until('退出多选，两样还选着', async () => { const { bar, lines } = await seen(); return bar === null && lines === 2; });
    await ui.escape();
    await until('放开了', async () => (await ui.popIds()) === null);
    return '五层，一下一层';
  });

  /**
   * 批注模式只有一条进法：右键菜单里打开「单键快捷键」，再按 C。iPhone 的菜单里没有那个开关，偏好又只活在这一页里，
   * 眼下进不去；这里在页面起来之前替它垫好，看两种状态在手指底下也不同时开着。
   */
  const LETTERS = 'open-artifacts-whiteboard-letter-keys';
  let planted = null;
  const letterKeys = async (on) => {
    if (IOS) {
      if (planted) await cdp.send('Page.removeScriptToEvaluateOnNewDocument', { identifier: planted }, input());
      planted = null;
      if (on) {
        const source = `(() => { const items = new Map([['${LETTERS}', '1']]); Object.defineProperty(window, 'localStorage', { configurable: true, value: { get length() { return items.size; }, key: (n) => [...items.keys()][n] ?? null, getItem: (key) => items.get(String(key)) ?? null, setItem: (key, value) => void items.set(String(key), String(value)), removeItem: (key) => void items.delete(String(key)), clear: () => items.clear() } }); })()`;
        await cdp.send('Page.enable', {}, input());
        planted = (await cdp.send('Page.addScriptToEvaluateOnNewDocument', { source }, input())).identifier;
      }
      await h.reload();
      await settled();
      // 重开以后键盘不在白板上：先点一下空白。
      return tap(await outside());
    }
    const { x, y } = await outside();
    for (const [type, buttons] of [['mousePressed', 2], ['mouseReleased', 0]]) await cdp.send('Input.dispatchMouseEvent', { type, x, y, button: 'right', buttons, clickCount: 1 }, input());
    await ui.click(`${ui.layer('menu')} [data-id="letterKeys"]`);
    await ui.noLayer();
  };
  const commenting = () => ui.has('#root .wb-surface.wb-commenting');
  const comment = async () => {
    await h.key('c', 'KeyC', 67);
    await until('在批注模式里', commenting, 4000);
  };

  const modeWalk = async () => {
    await letterKeys(true);
    const wrong = [];
    /** 一条走法，从点进批注模式起，记下来为止；`wanted`：最后说着哪几样。 */
    const way = async (name, wanted, run, mode = true) => {
      try {
        for (const thread of await threads()) await h.comments.remove(fileId, thread.id);
        if (mode) await comment();
        await run();
        same([(await words())?.[0], (await rows()).length], ['先看这儿', wanted.length], '回到卡片，字一个没少');
        must(!(await commenting()), '批注模式又开回来了');
        const thread = await save();
        same([named(thread), thread.messages[0].text], [wanted, '先看这儿'], '记下的');
      } catch (error) {
        wrong.push(`${name}：${error.message}`);
        await shot(`${IOS ? 'iPhone' : 'Mac-860'}-批注模式-${wrong.length}`);
      }
      for (let i = 0; i < 5; i += 1) await ui.escape();
      if (await commenting()) await h.key('c', 'KeyC', 67);
      if (IOS && await ui.has('.cc-away')) await tap(await outside());
      await sleep(300);
    };
    const wrote = async (id) => {
      await tap(await box(id));
      await type('先看这儿');
    };
    const again = async (n = 1) => {
      await h.mouseClick(await h.deepCenter('[data-place-add]'));
      await picked(n, '完成');
      must(!(await commenting()), '加减和批注模式同时开着');
      await sleep(450);
    };
    const back = async (n) => {
      await picked(n, '完成');
      await press('pick-done');
      await until('回到卡片', async () => (await seen()).bar === null && Boolean(await words()));
    };
    await way('再指一处，点一下', ['c0', 'c4'], async () => {
      await wrote('c0');
      await again();
      await tap(await box('c4'));
      await shot(`${IOS ? 'iPhone' : 'Mac-860'}-批注模式里再指一处`);
      await back(2);
    });
    await way('再指一处，拖一个框', ['c0', 'c1', 'c2'], async () => {
      await wrote('c0');
      await again();
      await drag(...await across('c1', 'c2'));
      await back(3);
    });
    if (!IOS) await way('再指一处，按着 ⇧ 点', ['c0', 'c4'], async () => {
      await wrote('c0');
      await again();
      await tap(await box('c4'), SHIFT);
      await back(2);
    });
    await way('再指一处，Esc 回卡片', ['c0', 'c5'], async () => {
      await wrote('c0');
      await again();
      await tap(await box('c5'));
      await picked(2, '完成');
      await ui.escape();
      await until('回到卡片', async () => (await seen()).bar === null && Boolean(await words()));
    });
    if (!IOS) await way('底边的多选', ['c0', 'c4'], async () => {
      await wrote('c0');
      await start();
      await picked(1, '完成');
      must(!(await commenting()), '加减和批注模式同时开着');
      await tap(await box('c4'));
      await back(2);
    });
    if (!IOS) await way('不在批注模式里，底边的多选', ['c0', 'c4'], async () => {
      await tap(await box('c0'));
      await h.key('k', 'KeyK', 75, MOD);
      await type('先看这儿');
      await start();
      await picked(1, '完成');
      await tap(await box('c4'));
      await back(2);
    }, false);
    // 圈出来的是一片地方。
    try {
      for (const thread of await threads()) await h.comments.remove(fileId, thread.id);
      await comment();
      const [from, to] = await across('c0', 'c3');
      await drag(from, { x: to.x + 60, y: to.y + 30 });
      await type('先看这儿');
      // 一片地方不是整样的东西：这张卡上本来就没有「再指一处」，点「多选」是另选几样，写了一半的搁在原处。
      must(!(await h.deepHas('[data-place-add]')), '圈出来的一片上有「再指一处」');
      if (!IOS) {
        await start();
        await picked(0);
        must(!(await commenting()), '多选和批注模式同时开着');
        await press('pick-done');
        await until('写了一半的搁着', () => h.deepHas('[data-comment-parked]'));
      }
    } catch (error) {
      wrong.push(`圈出来的一片：${error.message}`);
    }
    for (let i = 0; i < 5; i += 1) await ui.escape();
    if (await commenting()) await h.key('c', 'KeyC', 67);
    // 没写着话：给选着的几样加减。正在加减时按 C：加减退出来，进批注模式。
    try {
      for (const thread of await threads()) await h.comments.remove(fileId, thread.id);
      if (IOS && await ui.has('.cc-away')) await tap(await outside());
      await comment();
      await start();
      await picked(0);
      must(!(await commenting()), '多选和批注模式同时开着');
      await tap(await box('c1'));
      await picked(1);
      await comment();
      same((await seen()).bar, null, '进了批注模式，加减还开着');
    } catch (error) {
      wrong.push(`没写着话：${error.message}`);
    }
    same(wrong, [], '走不通的');
    return '点、框、⇧ 点、Esc、多选都加到那句话上；没写着话时照旧；按 C 退出加减';
  };

  await step('picks-mode', '批注模式里写到一半点「再指一处」、点底边的「多选」：加到这句话上，字一个没少；两种状态不同时开着', async () => {
    try {
      return await modeWalk();
    } finally {
      if (await commenting()) await h.key('c', 'KeyC', 67);
      await letterKeys(false);
    }
  });

  // 剪切、复制、粘贴、拖文件：事件照浏览器的样子发在焦点上，不碰这台机器的剪贴板。
  const clip = (type, from = {}) => ev(`(() => { const data = new DataTransfer(); for (const [kind, text] of Object.entries(${JSON.stringify(from)})) data.setData(kind, text); (document.activeElement ?? document.body).dispatchEvent(new ClipboardEvent('${type}', { clipboardData: data, bubbles: true, cancelable: true })); return Object.fromEntries([...data.types].map((kind) => [kind, data.getData(kind)])); })()`);
  /** 拖一张图到画布上放开：回答拖着的时候画布亮没亮、鼠标显示放不放得下。 */
  const dropPicture = () => ev(`(() => {
    const data = new DataTransfer(), bytes = Uint8Array.from(atob('${PNG.split(',')[1]}'), (one) => one.charCodeAt(0));
    data.items.add(new File([bytes], '一张图.png', { type: 'image/png' }));
    // 自己造的这一份，浏览器不让改 dropEffect：接住页面写的。
    Object.defineProperty(data, 'dropEffect', { value: '', writable: true });
    const surface = document.querySelector('#root .wb-surface'), r = surface.getBoundingClientRect(), at = { dataTransfer: data, bubbles: true, cancelable: true, clientX: r.x + r.width / 2, clientY: r.y + r.height / 2 };
    for (const type of ['dragenter', 'dragover']) surface.dispatchEvent(new DragEvent(type, at));
    const lit = [surface.classList.contains('wb-drop-over'), data.dropEffect];
    surface.dispatchEvent(new DragEvent('drop', at));
    return lit;
  })()`);
  /** 两根手指一起点一下：iPhone 上的撤销。 */
  const twoTaps = async ({ x, y }) => {
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y, id: 0 }, { x: x + 60, y, id: 1 }] }, input());
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] }, input());
  };
  const stored = async () => { await until('改动都存下了', async () => (await ev('window.__openArtifactsSync?.pending ?? 0')) === 0); return JSON.stringify(await docs()); };

  /** 多选里只改选着的是哪几样：剪切、粘贴、拖文件、撤销、表格边上的钮、链接卡，一样一样来，白板和选着的都不变；退出来都管用。 */
  const untouched = async () => {
    const wrong = [];
    try {
      await untouchedWays(wrong);
    } catch (error) {
      wrong.push(error.message);
    }
    same(wrong, [], '多选里改得动白板的');
    await fresh(own);
  };
  const untouchedWays = async (wrong) => {
    let copied = null;
    const blank = await outside();
    const tries = {
      '⌘X': async () => { await h.key('x', 'KeyX', 88, MOD); await clip('cut'); },
      '⌘V 一段字': async () => { await h.key('v', 'KeyV', 86, MOD); await clip('paste', { 'text/plain': '贴进来的一段字' }); },
      '⌘V 元素': async () => { must(copied?.['text/html'], '没有拷到元素'); await clip('paste', copied); },
      '⌘Z': () => h.key('z', 'KeyZ', 90, MOD),
      '⇧⌘Z': () => h.key('z', 'KeyZ', 90, MOD | SHIFT),
      ...(IOS ? { 两指点一下: () => twoTaps(blank) } : {}),
      拖文件: dropPicture,
    };
    const all = async (where, last) => {
      const now = async () => [await stored(), (await seen()).bar, (await seen()).lines];
      let before = await now();
      for (const [name, run] of Object.entries(tries)) {
        const said = await run();
        await sleep(name === '拖文件' ? 1200 : 350);
        const after = await now();
        if (JSON.stringify(after) !== JSON.stringify(before)) wrong.push(`${where} ${name}`);
        if (name === '拖文件' && JSON.stringify(said) !== JSON.stringify([false, 'none'])) wrong.push(`${where} 拖着经过时 ${said}`);
        before = after;
      }
      same((await seen()).bar?.split('｜').at(-1), last, `${where}：还在多选里`);
    };
    // 先改一下，留一步可撤的。
    await tap(await box('c5'));
    await h.key('ArrowRight', 'ArrowRight', 39);
    await until('挪了一点', async () => (await docs()).c5.x === origin.c5.x + 1);
    await ui.escape();
    await start();
    for (const id of ['c0', 'c1']) await tap(await box(id));
    await picked(2);
    copied = await clip('copy');
    await all('从底边进来', '完成');
    let had = 0;
    const count = async () => Object.keys(await docs()).length;
    const works = async () => {
      await press('pick-done').catch(() => {});
      // 复制照旧能用：完成以后贴得出来，别的几样也都管用了。
      for (let i = 0; i < 3; i += 1) await ui.escape();
      had = await count();
      await tries['⌘V 元素']();
      await until('退出来贴得出两样', async () => (await count()) === had + 2);
      await tries['⌘X']();
      await until('剪得掉', async () => (await count()) === had);
      await tries['⌘Z']();
      await until('撤得了', async () => (await count()) === had + 2);
      if (IOS) {
        await twoTaps(blank);
        await until('两指点一下撤得了', async () => (await count()) === had);
      }
      had = await count();
      await tries['⌘V 一段字']();
      await until('贴得进字', async () => (await count()) === had + 1);
      for (let i = 0; i < 3; i += 1) await ui.escape();
      const lit = await dropPicture();
      same(lit, [true, 'copy'], '退出来以后拖着经过时亮');
      await until('拖得进图', async () => (await count()) === had + 2);
    };
    // 已经改乱了的话，退出来那几样对不上数：不走了。
    if (wrong.length === 0) await works();
    // 从卡片进来加减。
    await fresh(own);
    await tap(await box('c5'));
    await h.key('ArrowRight', 'ArrowRight', 39);
    await until('挪了一点', async () => (await docs()).c5.x === origin.c5.x + 1);
    await ui.escape();
    await start();
    for (const id of ['c0', 'c1']) await tap(await box(id));
    await picked(2);
    await press('pick-say');
    await type('这两样');
    await h.mouseClick(await h.deepCenter('[data-place-add]'));
    await picked(2, '完成');
    await sleep(450);
    await all('从卡片进来', '完成');
    copied = await clip('copy');
    if (!copied['text/html']) wrong.push('从卡片进来 ⌘C 没拷到');
    await press('pick-done');
    await until('回到卡片', async () => (await words())?.[0] === '这两样');
    if (copied['text/html']) {
      for (let i = 0; i < 4; i += 1) await ui.escape();
      had = await count();
      await ev(`document.querySelector('#root .wb-surface').focus()`);
      await clip('paste', copied);
      await until('贴得出那两样', async () => (await count()) === had + 2);
    }
    // 只选着一张表格：平时边上有加行、加列、拖列宽的，多选里都收着。
    await fresh(own);
    await h.buffer.write(fileId, [{ op: 'set', path: 'elements/grid', data: { type: 'table', x: 0, y: 500, head: true, cols: { a: { at: 1, w: 120 }, b: { at: 2, w: 120 } }, rows: { r1: { at: 1, a: '带什么', b: '几个' }, r2: { at: 2, a: '绳子', b: '2' } } } }], { actor: 'agent', session: h.SESSION });
    await until('表格画出来了', async () => (await h.shownIds()).includes('grid'));
    await ui.bar('fit');
    if (IOS) await ui.noLayer();
    await settled();
    await start();
    await tap(await box('grid'));
    await picked(1);
    if (await ui.has('#root .wb-table-add')) wrong.push('多选里表格边上还有加行、加列的钮');
    await shot(`${IOS ? 'iPhone' : 'Mac-860'}-多选里只选着表格`);
    await press('pick-done');
    await until('退出来那几颗回来', () => ui.has('#root .wb-table-add'));
    if (!IOS) {
      // 停在带链接的字上：平时出一张卡，上面能改链接；多选里不出。
      for (let i = 0; i < 3; i += 1) await ui.escape();
      const link = `${node('words')} .wb-text-link`;
      const hover = async () => { await move(...Object.values(await outside())); await sleep(500); const { x, y } = await h.center(link); await move(x - 1, y); await move(x, y); };
      await start();
      await hover();
      await sleep(1500);
      if (await ui.has('[data-wb-link-card]')) wrong.push('多选里停在链接上出了能改链接的卡');
      await press('pick-done');
      await hover();
      await until('退出来停一下就出', () => ui.has('[data-wb-link-card]'), 5000);
    }
  };

  /** 一样东西正中盖着别的批注的标记：多选时点得到它，标记、小点、页边的「更多批注」都让开；`完成` 以后回到原处，几样还选着也点得开。 */
  const under = async () => {
    const MARKS = '[data-comment-pin], [data-comment-spare], [data-comment-edge-pile]';
    /** 看得见的几颗各在哪。 */
    const marks = () => ev(`${DEEP}('${MARKS}').filter((n) => { const s = getComputedStyle(n); return s.visibility !== 'hidden' && s.opacity !== '0' && s.pointerEvents !== 'none'; }).map((n) => { const r = n.getBoundingClientRect(); return [n.dataset.commentPin ?? n.dataset.commentSpare ?? '更多', Math.round(r.left), Math.round(r.top)].join(); }).sort()`);
    /** 这一点上最前面的是哪一条的标记。 */
    const over = ({ x, y }) => ev(`(() => { let at = document.elementFromPoint(${x}, ${y}); while (at?.shadowRoot?.elementFromPoint(${x}, ${y})) at = at.shadowRoot.elementFromPoint(${x}, ${y}); return at?.closest('[data-comment-pin]')?.dataset.commentPin ?? null; })()`);
    for (let i = 0; i < 3; i += 1) await ui.escape();
    const write = (y, x = 0) => h.buffer.write(fileId, [{ op: 'set', path: 'elements/plain', data: { type: 'shape', kind: 'rounded', x, y, w: 130, h: 76, color: 'blue' } }], { actor: 'agent', session: h.SESSION });
    await write(860);
    await until('没字的那张画出来了', async () => (await h.shownIds()).includes('plain'));
    await ui.bar('fit');
    if (IOS) await ui.noLayer();
    await settled();
    const say = (anchor, location, text) => h.comments.create(fileId, { anchor, label: '白板', location, text, session: h.SESSION });
    const mine = await say('wp0000006500000898:nth-of-type(1)', { x: 65, y: 898 }, '这儿先空着');
    await say('#wb-c0 > wg:c0,c3:nth-of-type(1)', { ids: ['c0', 'c3'] }, '这两样挨着');
    await say('wp0000900000000200:nth-of-type(1)', { x: 9000, y: 200 }, '远处的一句');
    const pin = `[data-comment-pin="${mine.id}"]`;
    await until('标记、小点、页边的都画出来了', async () => (await h.deepHas(pin)) && (await h.deepHas('[data-comment-spare]')) && (await h.deepHas('[data-comment-edge-pile]')));
    await settled();
    // 标记站在落点旁边：把那张挪到标记正底下。
    const [at, mark] = [await box('plain'), await h.deepCenter(pin)];
    const zoom = (at.r - at.l) / 130;
    await write(860 + (mark.y - at.y) / zoom, (mark.x - at.x) / zoom);
    await until('标记盖在正中', async () => { const now = await box('plain'); return Math.abs(now.x - mark.x) < 2 && Math.abs(now.y - mark.y) < 2 && (await over(now)) === mine.id; });
    const before = await marks();
    same(before.length, 4, '两颗标记、一颗小点、页边一颗');
    await start();
    same(await marks(), [], '多选时都让开了');
    await tap(await box('plain'));
    await picked(1);
    must(!(await h.deepHas('[data-comment-card]')), '多选里打开了批注的卡片');
    await tap(await box('c4'));
    await picked(2);
    await shot(`${IOS ? 'iPhone' : 'Mac-860'}-多选里标记让开`);
    await press('pick-done');
    await until('标记回到原处', async () => JSON.stringify(await marks()) === JSON.stringify(before)).catch(async (error) => { throw new Error(`${error.message}：${JSON.stringify([before, await marks()])}`); });
    await until('完成以后两样还选着', async () => { const { lines, phase } = await seen(); return lines === 2 && phase === 'held'; });
    await shot(`${IOS ? 'iPhone' : 'Mac-860'}-完成以后标记回来`);
    await tap(await h.deepCenter(pin));
    await until('点标记开卡', async () => (await h.deepHas('[data-comment-card]')) && (await h.deepText('[data-cds]')).includes('这儿先空着'));
    // 光标停在标记上，Esc 照样一下退一层：卡片、选着的几样，光标回到画布。
    const focused = () => ev(`(() => { let at = document.activeElement; while (at?.shadowRoot?.activeElement) at = at.shadowRoot.activeElement; return at?.matches('.wb-surface') ? '画布' : at?.dataset.commentPin ? '标记' : at?.dataset.commentSpare ? '小点' : at?.tagName; })()`);
    const loose = async () => { const { lines, frame } = await seen(); return lines === 0 && frame === 0; };
    const shut = async (where) => {
      await ui.escape();
      await until('卡片收了', async () => !(await h.deepHas('[data-comment-card]')));
      same(await focused(), where, '光标停在哪');
    };
    await shut('标记');
    same((await seen()).lines, 2, '只收了卡片');
    await ui.escape();
    await until('再按一次 Esc，选着的放开了', loose);
    same(await focused(), '画布', '放开以后光标在哪');
    // 光标停在标记、小点上进多选：Esc 等于「完成」，几样都还选着。
    for (const [where, mark] of [['标记', pin], ['小点', '[data-comment-spare]']]) {
      await h.mouseClick(await h.deepCenter(mark));
      await until(`点${where}开卡`, () => h.deepHas('[data-comment-card]'));
      await shut(where);
      await start();
      for (const id of ['plain', 'c4']) await tap(await box(id));
      await picked(2);
      // 标记、小点一藏，光标自己就离开了，要它停也停不住。
      await ev(`${DEEP}('${mark}')[0].focus()`);
      must(await focused() !== where, `${where}藏起来了，光标还停得住`);
      await ui.escape();
      await until(`光标在${where}上按 Esc 退出多选，两样还选着`, async () => { const { bar, lines, phase } = await seen(); return bar === null && lines === 2 && phase === 'held'; });
      await ui.escape();
      await until('再按一次放开', loose);
    }
    // 从卡片进来的：回到卡片，字和光标都在。
    await start();
    await tap(await box('c4'));
    await picked(1);
    await press('pick-say');
    await type('写一半');
    await h.mouseClick(await h.deepCenter('[data-place-add]'));
    await picked(1, '完成');
    await until('小点藏好了', () => ev(`${DEEP}('[data-comment-spare]').every((n) => getComputedStyle(n).visibility === 'hidden')`));
    await ev(`${DEEP}('[data-comment-spare]')[0].focus()`);
    must(await focused() !== '小点', '小点藏起来了，光标还停得住');
    await ui.escape();
    await until('回到卡片，字和光标还在', async () => { const now = await words(); return now?.[0] === '写一半' && now[2]; });
  };

  await step('picks-inert', '多选里点网页卡、文件卡、文件大卡、带链接的字、区域和空白：只加减，不打开、不进去、不挪；⇧ 点（连箭头上）、框选碰到它们也一样；剪切、粘贴、拖文件、撤销都不管用', async () => {
    await untouched();
    const opened = h.bridgeOpens.length;
    const path = await ev(`document.querySelector('#ca-shell .ca-path').textContent`);
    await start();
    let n = 0;
    for (const id of ['web', 'doc', 'words', 'c0']) {
      await tap(await box(id));
      await picked(n += 1);
      await sleep(120);
    }
    await tap(await outside());
    await tap(await inside());
    await picked(4);
    // 连点两下：加上又去掉，不进去打字。
    await tap(await box('c1'));
    await tap(await box('c1'));
    await picked(4);
    must(!(await ui.has('#root .wb-edit')), '双击进去打字了');
    const at = await box('c4');
    await drag({ x: at.x, y: at.y }, { x: at.x + 6, y: at.y + 40 });
    await picked(5);
    await sleep(700);
    same([h.bridgeOpens.length - opened, await ev(`document.querySelector('#ca-shell .ca-path').textContent`)], [0, path], '没有打开什么');
    same(JSON.stringify(await docs()), JSON.stringify(origin), '白板一个字没变');
    if (!IOS) {
      await cdp.send('Input.dispatchMouseEvent', { type: 'mousePressed', ...(await box('c1')), button: 'right', buttons: 2, clickCount: 1 }, input());
      await cdp.send('Input.dispatchMouseEvent', { type: 'mouseReleased', ...(await box('c1')), button: 'right', clickCount: 1 }, input());
      await sleep(200);
      must(!(await ui.has(ui.layer('menu'))), '多选里出了右键菜单');
      await move((await box('c1')).x, (await box('c1')).y);
      await until('没选的上面是加号', () => ev(`document.querySelector('#root [data-wb-many]')?.dataset.wbMany === 'plus'`));
      await move((await box('c4')).x, (await box('c4')).y);
      await until('选了的上面是减号', () => ev(`document.querySelector('#root [data-wb-many]')?.dataset.wbMany === 'minus'`));
    }
    await press('pick-done');
    // 摊开的文件大卡：多选里点它、连点两下，⇧ 点它和小卡（连箭头上），框到它们，都只是加减。
    for (let i = 0; i < 3; i += 1) await ui.escape();
    await h.buffer.write(fileId, [{ op: 'set', path: 'elements/big', data: { ...(await docs()).doc, id: 'big', x: 0, y: 500, w: 420, h: 300 } }], { actor: 'agent', session: h.SESSION });
    await until('大卡画出来了', async () => (await h.shownIds()).includes('big'));
    await ui.bar('fit');
    if (IOS) await ui.noLayer();
    await settled();
    await until('大卡里有字了', () => ev(`(() => { const all = (root) => [...root.querySelectorAll('*')].flatMap((one) => [one, ...(one.shadowRoot ? all(one.shadowRoot) : [])]); return all(document.querySelector('${node('big')}')).some((one) => one.childElementCount === 0 && one.textContent.includes('周六出发')); })()`));
    await start();
    await tap(await box('big'));
    await picked(1);
    await tap(await box('web'));
    await picked(2);
    await tap(await box('big'));
    await tap(await box('big'));
    await picked(2);
    await shot(`${IOS ? 'iPhone' : 'Mac-860'}-多选里有大卡`);
    await press('pick-done');
    const held = (count, what) => until(`${what}：选着 ${count} 样`, async () => (await seen()).lines === count);
    if (!IOS) {
      for (let i = 0; i < 3; i += 1) await ui.escape();
      const arrow = (id) => ev(`(() => { const r = document.querySelector('${node(id)} [data-wb-opens]').getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`);
      await tap(await box('c0'));
      for (const [count, id] of [[2, 'web'], [3, 'doc'], [4, 'big']]) {
        await tap(await box(id), SHIFT);
        await held(count, `⇧ 点 ${id}`);
      }
      await tap(await arrow('web'), SHIFT);
      await held(3, '⇧ 点箭头是去掉');
      await tap(await arrow('web'), SHIFT);
      await held(4, '⇧ 点箭头是加上');
      for (let i = 0; i < 3; i += 1) await ui.escape();
      const [web, doc] = [await box('web'), await box('doc')];
      await drag({ x: web.r + 14, y: web.t - 10 }, { x: doc.x, y: doc.y });
      await held(2, '框到两张小卡');
    }
    await sleep(700);
    same([h.bridgeOpens.length - opened, await ev(`document.querySelector('#ca-shell .ca-path').textContent`)], [0, path], '碰到链接卡、大卡也没有打开什么');
    await under();
    return `剪切、粘贴、拖文件、撤销、表格的钮都不管用，复制照旧；加了 ${n + 1} 样，大卡、⇧ 点、框选都试过，打开 0 个；标记盖着的那样也加得上，完成以后标记回到原处`;
  });

  await step('picks-tick', '点那颗蓝勾就是去掉（伸在外面的一半也算）；勾压着旁边另一样时，点旁边那样是加上那一样', async () => {
    const side = { ...origin.c0, id: 'side', x: 136, y: -70, w: 100, h: 110, text: '' };
    await h.buffer.write(fileId, [{ op: 'set', path: 'elements/side', data: side }], { actor: 'agent', session: h.SESSION });
    await until('旁边那样出来了', async () => (await h.shownIds()).includes('side'));
    await ui.bar('fit');
    if (IOS) await ui.noLayer();
    await settled();
    await start();
    for (const id of ['c0', 'c3', 'c5']) await tap(await box(id));
    await picked(3);
    const corner = async (id, dx, dy) => { const { r, t } = await box(id); return { x: r + dx, y: t + dy }; };
    /** 停在这一点上，指针旁边是什么。 */
    const over = async (at, want) => { if (IOS) return; await move(at.x, at.y); await until(`停着是 ${want}`, async () => (await ev(`document.querySelector('#root .wb-surface').dataset.wbMany`)) === want); };
    const outer = await corner('c5', 6, -6);
    await over(outer, 'minus');
    await shot(`${IOS ? 'iPhone' : 'Mac'}-蓝勾`);
    await tap(outer);
    await picked(2);
    const at = await corner('c0', 5, -5);
    await over(at, 'minus');
    await tap(at);
    await picked(1);
    await tap(await box('c0'));
    await picked(2);
    // 离勾 17 像素、在旁边那样上：手指放宽了也还是旁边那样。
    const near = await corner('c0', 13, -11);
    const its = await box('side');
    must(near.x > its.l && near.x < its.r && near.y > its.t && near.y < its.b, '这一点该在旁边那样上', [near, its]);
    await over(near, 'plus');
    await tap(near);
    await picked(3);
    await press('pick-done');
    return '外面那一半、压着别的一半都去掉；旁边那样照加';
  });

  if (IOS) await step('picks-fit', '底下那一条在 320、375、390、430 宽都放得下', async () => {
    const words = [];
    for (const wide of WIDTHS) {
      await size([wide, own[1]]);
      await ui.bar('fit');
      await ui.noLayer();
      await settled();
      await start();
      await tap(await box('c0'));
      await until('选着一处', async () => (await seen()).bar?.startsWith('已选 1 处'));
      const now = await ev(LOOK);
      fits(now, ['说一句', '完成'], `一处，${wide} 宽`);
      words.push(now.words[0]);
      await tap(await box('c0'));
      await picked(0);
      fits(await ev(LOOK), ['说一句', '完成'], `没有选着的，${wide} 宽`);
      await press('pick-done');
    }
    return words.join('｜');
  });

  await step('picks-pan', IOS ? '一指拖空白处挪画面，按住再拖是框，松手就在多选里；多选里两指挪画面' : '挪画面的四条路；拖标题挪区域；⇧ 点、⇧ 从东西上拖、右键、双击、⌘A 照旧', async () => {
    const before = await settled();
    const blank = await outside();
    if (IOS) {
      await drag(blank, { x: blank.x - 40, y: blank.y + 60 });
      const moved = await settled();
      must(moved !== before, '一指拖空白没有挪画面');
      await drag(await outside(), { x: (await outside()).x + 40, y: (await outside()).y - 60 });
      await settled();
      const [from, to] = await across('c0', 'c1');
      await drag({ x: Math.max(4, from.x), y: from.y }, to, { hold: 700 });
      await picked(2);
      const still = await settled();
      const two = (y) => [{ x: 120, y, id: 1 }, { x: 240, y, id: 2 }];
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: two(400) }, input());
      for (let i = 1; i <= 6; i += 1) await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: two(400 + i * 8) }, input());
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] }, input());
      must((await settled()) !== still, '多选里两指没有挪画面');
      await picked(2);
      return '一指、按住再拖、两指都对';
    }
    const ways = {
      两指滑: () => wheel(40, 60, blank.x, blank.y),
      右键拖: () => drag(blank, { x: blank.x + 50, y: blank.y + 30 }, { button: 'right', buttons: 2 }),
      中键拖: () => drag(blank, { x: blank.x + 50, y: blank.y + 30 }, { button: 'middle', buttons: 4 }),
      空格拖: async () => {
        await cdp.send('Input.dispatchKeyEvent', { type: 'rawKeyDown', key: ' ', code: 'Space', windowsVirtualKeyCode: 32 }, input());
        await drag(blank, { x: blank.x + 50, y: blank.y + 30 });
        await cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', key: ' ', code: 'Space', windowsVirtualKeyCode: 32 }, input());
      },
    };
    const reset = async () => { await h.key('0', 'Digit0', 48, MOD); await until('回到开头的画面', async () => (await settled()) === before); };
    for (const picking of [false, true]) {
      if (picking) { await start(); await tap(await box('c0')); await picked(1); }
      for (const [way, run] of Object.entries(ways)) {
        await run();
        must((await settled()) !== before, `${way}${picking ? '（多选里）' : ''}没有挪画面`);
        must(!(await ui.has(ui.layer('menu'))), `${way}弹出了菜单`);
        if (picking) await picked(1);
        else must((await ui.popIds()) === null, `${way}选中了东西`);
        await reset();
      }
      if (picking) await press('pick-done');
    }
    await ui.escape();
    // 挪一整块区域：拖标题。
    const f = await box('f');
    await drag({ x: f.l + 24, y: f.t - 10 }, { x: f.l + 24, y: f.t + 20 });
    await until('区域和里面的一起挪了', async () => { const now = await docs(); return now.f.y !== origin.f.y && now.in.y !== origin.in.y; });
    // ⇧ 从东西上拖：沿直线挪，不是框。
    await ui.escape();
    const c0 = await box('c0');
    await drag({ x: c0.x, y: c0.y }, { x: c0.x + 7, y: c0.y - 60 }, { modifiers: SHIFT });
    await until('⇧ 挪直线', async () => { const now = await docs(); return now.c0.y !== origin.c0.y && now.c0.x === origin.c0.x; });
    await tap(await box('c1'), SHIFT);
    await until('⇧ 点加上', async () => (await seen()).lines === 2);
    await sleep(600);
    await tap(await box('c1'), SHIFT);
    await until('⇧ 再点去掉', async () => (await seen()).lines < 2);
    await h.key('a', 'KeyA', 65, MOD);
    await until('⌘A 全选', async () => (await seen()).lines === ITEMS.length);
    await tap(await outside());
    await h.mouseClick(await box('c3'), 2);
    await until('双击进去打字', () => ui.has('#root .wb-edit'));
    return '四条路平时、多选里都行；标题挪区域；⇧ 点、⇧ 挪直线、⌘A、双击照旧';
  });

  // 触控笔（iPad 一类）：从空白处圈几样照旧；多选里笔和手指一样，点一下加减、拖是框。
  if (IOS) await step('picks-pencil', '笔：从空白处圈两样，接着点一样加上；多选里点一下加减、拖一下只加', async () => {
    const pen = (type, { x, y }) => cdp.send('Input.dispatchMouseEvent', { type, x, y, button: 'left', buttons: type === 'mouseReleased' ? 0 : 1, clickCount: type === 'mouseMoved' ? 0 : 1, pointerType: 'pen' }, input());
    const draw = async (points) => {
      await pen('mousePressed', points[0]);
      for (let n = 1; n < points.length; n += 1) for (let i = 1; i <= 6; i += 1) await pen('mouseMoved', { x: points[n - 1].x + ((points[n].x - points[n - 1].x) * i) / 6, y: points[n - 1].y + ((points[n].y - points[n - 1].y) * i) / 6 });
      await pen('mouseReleased', points.at(-1));
    };
    // 带触屏的才当触控笔：页面要认得出有触屏（手写板那种照鼠标算）。
    await cdp.send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 }, input());
    await until('页面认得出触屏', () => ev('navigator.maxTouchPoints > 0'));
    const before = await settled();
    const [a, b] = [await box('c0'), await box('c1')];
    const [l, t, r, d] = [a.l - 8, a.t - 8, b.r + 8, a.b + 8];
    await draw([{ x: l, y: t }, { x: r, y: t }, { x: r, y: d }, { x: l, y: d }, { x: l, y: t + 4 }]);
    await until('圈中两样', async () => (await seen()).lines === 2 && (await ui.popIds()) !== null);
    same([await settled(), (await seen()).bar], [before, null], '圈的时候画面没动，也没进多选');
    await sleep(600);
    await draw([await box('c2'), await box('c2')]);
    await until('圈完接着点一样，加上', async () => (await seen()).lines === 3);
    await start();
    await picked(3);
    await draw([await box('c1'), await box('c1')]);
    await picked(2);
    await draw(await across('c3', 'c4'));
    await picked(4);
    same(await settled(), before, '画面没动');
    await press('pick-done');
    await until('退出来，四样还选着', async () => { const { bar, lines } = await seen(); return bar === null && lines === 4; });
    return '圈两样、加一样；多选里减一样、框两样';
  });

  await step('picks-old', IOS ? '看旧版本：一指照旧挪画面，点一样恢复一样' : '看旧版本：拖框选三样，一起恢复', async () => {
    const { rev, version } = await h.tool('versions', { file: BOARD }).then(({ current }) => ({ version: current }));
    await h.buffer.write(fileId, ['c0', 'c1', 'c2'].map((id) => ({ op: 'update', path: `elements/${id}`, patch: { text: `改过的 ${id}` } })), { actor: 'agent', session: h.SESSION });
    await until('新字到了', () => ev(`document.querySelector('${node('c2')}').innerText.includes('改过的')`));
    await ui.look(version);
    await until('画的是那一版', () => ev(`document.querySelector('${node('c2')}').innerText.includes('睡袋')`));
    const before = await settled();
    if (IOS) {
      const blank = await outside();
      await drag(blank, { x: blank.x - 30, y: blank.y + 50 });
      must((await settled()) !== before, '一指拖没有挪画面');
      await tap(await box('c0'));
    } else {
      const [from, to] = await across('c0', 'c2');
      await drag(from, to);
      same(await settled(), before, '框的时候画面没动');
      must(!(await ui.has('.ca-chrome .cc-bar [data-id="many"]')), '看旧版本时出了多选');
    }
    await until('贴着的条是恢复', async () => (await ui.popIds()) !== null);
    await shot(`${IOS ? 'iPhone' : 'Mac-860'}-8-看旧版本`);
    const [id] = (await ui.popIds()).split(' ');
    await ui.pop(id);
    const back = IOS ? ['c0'] : ['c0', 'c1', 'c2'];
    await until('恢复了', async () => { const now = await docs(); return back.every((one) => now[one].text === origin[one].text); });
    const now = await docs();
    same(['c0', 'c1', 'c2'].filter((one) => now[one].text === origin[one].text), back, '恰好恢复了这几样');
    return `恢复了 ${back.join('、')}${rev ?? ''}`;
  });

  await step('picks-others', '别人删了正说着的一样：少一行、说一声、字还在；助手在改别的，不打断', async () => {
    // 数每删一样说了几声：提示会自己收，所以数它冒出来几次，不数现在还剩几条。
    await ev(`(() => { const heard = window.__goneHeard = { n: 0, stop: () => watch.disconnect() }; const watch = new MutationObserver((all) => { for (const { addedNodes } of all) for (const one of addedNodes) if (one.nodeType === 1) heard.n += (one.textContent.match(/有 \\d+ 处已经没了/g) ?? []).length; }); watch.observe(document.body, { childList: true, subtree: true }); })()`);
    const heard = async (n, what) => { await until(`${what}：说了 ${n} 声`, async () => (await ev('window.__goneHeard.n')) >= n); await sleep(300); same(await ev('window.__goneHeard.n'), n, `${what}：一共说了几声`); };
    await start();
    for (const id of ['c0', 'c1', 'c2']) await tap(await box(id));
    await picked(3);
    await h.buffer.write(fileId, [{ op: 'delete', path: 'elements/c1' }], { actor: 'agent', session: h.SESSION });
    await picked(2);
    const say = (text) => until(`弹出「${text}」`, async () => (await h.deepText('body')).includes(text) || ev(`document.body.innerText.includes(${JSON.stringify(text)})`), 4000);
    await say('有 1 处已经没了');
    await heard(1, '多选时删了一样');
    await press('pick-say');
    await type('助手一边在改');
    for (let i = 0; i < 4; i += 1) await h.buffer.write(fileId, [{ op: 'update', path: 'elements/c4', patch: { text: `头灯 ${i}` } }, { op: 'update', path: 'elements/c2', patch: { x: 340 + i * 4 } }], { actor: 'agent', session: h.SESSION });
    await until('改的到了', () => ev(`document.querySelector('${node('c4')}').innerText.includes('头灯 3')`));
    same([await words(), (await rows()).length], [['助手一边在改', 6, true], 2], '写着的没被打断');
    await h.mouseClick(await h.deepCenter('[data-place-add]'));
    await picked(2, '完成');
    await sleep(450);
    await tap(await box('c5'));
    await picked(3, '完成');
    await h.buffer.write(fileId, [{ op: 'delete', path: 'elements/c0' }], { actor: 'agent', session: h.SESSION });
    await picked(2, '完成');
    await heard(2, '再指一处时又删了一样');
    await press('pick-done');
    await until('回到卡片', async () => (await rows()).length === 2);
    const thread = await save();
    same([named(thread), thread.messages[0].text], [['c2', 'c5'], '助手一边在改'], '记下的');
    // 已经记下的那条：说的几样没了一样，那一行写着没了，不再弹提示。等页面上也存完了再删：还在存的时候它仍算正说着，会说一声。
    await until('页面上也存完了', async () => (await words()) === null || !(await ev(`${DEEP}('[data-place-add]').length`)));
    await h.buffer.write(fileId, [{ op: 'delete', path: 'elements/c2' }], { actor: 'agent', session: h.SESSION });
    if (!(await rows()).length) await h.mouseClick(await h.deepCenter(`[data-comment-pin="${thread.id}"]`));
    await until('没了的那一行写着没了', () => ev(`${DEEP}('[data-place-lost]').length === 1`));
    await shot(`${IOS ? 'iPhone' : 'Mac-860'}-9-没了一样`);
    await sleep(300);
    same(await ev('window.__goneHeard.n'), 2, '记下以后再删，一共还是两声');
    // 卡片收了、也没有东西选着：再删一样，不说。
    for (let i = 0; i < 4 && (await rows()).length; i += 1) await ui.escape();
    await ui.escape();
    await until('都收了', async () => !(await rows()).length && (await ui.popIds()) === null);
    await h.buffer.write(fileId, [{ op: 'delete', path: 'elements/c5' }], { actor: 'agent', session: h.SESSION });
    await until('删的那样不见了', async () => !(await h.shownIds()).includes('c5'));
    await sleep(300);
    same(await ev('window.__goneHeard.n'), 2, '没选着、没在说时删了一样，不用说');
    await ev('window.__goneHeard.stop()');
    return `少一行、字还在，记下的那条写着没了；说着的时候删两次说了两声，记下以后再删不说`;
  });

  /** 一条批注说着头一样和 c3、c5，回答它的标记怎么找。 */
  const three = async (first) => {
    const { id } = await h.comments.create(fileId, { anchor: `#wb-${first} > wg:${first},c3,c5:nth-of-type(1)`, label: '三样', location: { ids: [first, 'c3', 'c5'] }, text: '这三样一起看', session: h.SESSION });
    return `[data-comment-pin="${id}"]`;
  };
  /** 等小点恰好落在这几样的右上角。 */
  const spares = async (wanted, what) => {
    const now = async () => {
      const at = await ev(`${DEEP}('[data-comment-spare]').map((n) => { const r = n.getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2]; })`);
      const corners = await Promise.all((await h.shownIds()).map(async (id) => ({ id, ...(await box(id)) })));
      return at.map(([x, y]) => corners.find((one) => Math.hypot(one.r - x, one.t - y) < 12)?.id ?? '别处').sort().join();
    };
    await until(what, async () => (await now()) === wanted, 4000).catch(async (error) => { throw new Error(`${error.message}（要 ${wanted}）：${await now()}`); });
  };
  /** 台子的 iPhone 模式只改视口：要照手指的尺寸来，另开触屏（`pointer: coarse`），量完关掉。 */
  const touch = async (on) => {
    if (!IOS) return;
    await cdp.send('Emulation.setTouchEmulationEnabled', { enabled: on, maxTouchPoints: on ? 5 : 1 }, input());
    await until('指针换了', async () => (await ev(`matchMedia('(pointer: coarse)').matches`)) === on);
  };
  /** 小点一颗一颗在哪、最前面点到的是谁。 */
  const dots = () => ev(`${DEEP}('[data-comment-spare]').map((n) => { const r = n.getBoundingClientRect(), x = r.x + r.width / 2, y = r.y + r.height / 2; let at = document.elementFromPoint(x, y); while (at?.shadowRoot?.elementFromPoint(x, y)) at = at.shadowRoot.elementFromPoint(x, y); return { id: n.dataset.commentSpare, x, y, hit: at === n }; })`);
  const pair = async (ids, text) => (await h.comments.create(fileId, { anchor: `#wb-${ids[0]} > wg:${ids.join()}:nth-of-type(1)`, label: '两样', location: { ids }, text, session: h.SESSION })).id;
  // 开着的那一条的小点可能整颗在画面外、没画：那就认它展开着的标记。
  const opened = () => ev(`${DEEP}('[data-comment-spare][data-open]')[0]?.dataset.commentSpare ?? ${DEEP}('[data-comment-pin][aria-expanded="true"]')[0]?.dataset.commentPin ?? null`);
  /** 每一颗点一下，开的正好是它那一条。给了 `bad` 就记进去，走完一起报。 */
  const eachOpens = async (what, count, bad = null) => {
    const now = await dots();
    same(now.length, count, `${what}：几颗小点`);
    const wrong = [];
    for (const dot of now) {
      await tap(dot);
      await until('开了一条', async () => (await h.deepHas('[data-comment-card]')) && (await opened()) !== null, 3000).catch(() => {});
      const got = await opened();
      if (got !== dot.id) wrong.push(`第 ${now.indexOf(dot) + 1} 颗开的是第 ${now.findIndex((one) => one.id === got) + 1} 颗那一条`);
      for (let i = 0; i < 3 && await h.deepHas('[data-comment-card]'); i += 1) await ui.escape();
      await until('收了', async () => !(await h.deepHas('[data-comment-card]')));
    }
    if (bad && wrong.length) bad.push(`${what}：${wrong.join('、')}`);
    else same(wrong, [], what);
  };
  /**
   * 标记和一颗小点站在同一个角上：每颗小点看得见的地方（正中，上、下、左、右各 4 点；那儿被标记画着就 2 点）点下去，开的都是它自己那一条；
   * 点标记正中，开的是标记那一条。`side`：标记该在那一点的哪一边。不对的记进 `bad`，走完一起报。
   */
  const bothReach = async (what, pin, side, bad) => {
    const find = `[data-comment-pin="${pin}"]`;
    const mark = () => ev(`(({ left, top, right, bottom }) => ({ left, top, right, bottom }))(${DEEP}(${JSON.stringify(find)})[0].getBoundingClientRect())`);
    const shut = async () => {
      for (let i = 0; i < 3 && await h.deepHas('[data-comment-card]'); i += 1) await ui.escape();
      await until('收了', async () => !(await h.deepHas('[data-comment-card]')));
    };
    const press = async (at) => {
      await tap(at);
      await until('开了一条', async () => (await h.deepHas('[data-comment-card]')) && (await opened()) !== null, 3000).catch(() => {});
      const got = await opened();
      await shut();
      return got;
    };
    /** 现在各在哪。手机上开卡片会把画面抬起来，关了也不落回：每点一下都重新量。 */
    const look = async () => {
      await settled();
      const [at, all, corner] = [await mark(), await dots(), await box('c4')];
      must(side === 'above' ? at.bottom <= corner.t : at.top >= corner.t, `${what}：标记没摆到要的那一边`, { at, corner });
      return { at, all, corner };
    };
    const { all: every, corner } = await look();
    // 画面往下挪过以后，下面那一样的角可能到了底边那条底下，看不见：同一个角这一排的三颗必须在。
    const all = every.filter((one) => one.y < own[1] - 80);
    must(all.filter((one) => Math.abs(one.y - corner.t) < 1).length === 3, `${what}：同一个角这一排不是三颗`, { all, corner });
    must(all.some((one) => Math.hypot(one.x - corner.r, one.y - corner.t) < 1), `${what}：没有小点和标记在同一个角`, all);
    const wrong = [];
    let pressed = 0, right = 0;
    for (const [n, dot] of all.entries()) {
      let bad = 0;
      for (const [name, dx, dy] of [['正中', 0, 0], ['上', 0, -4], ['下', 0, 4], ['左', -4, 0], ['右', 4, 0]]) {
        const now = await look(), { at } = now;
        const here = now.all.find((one) => one.id === dot.id);
        // 标记自己画着的地方归标记：4 点那儿被它画着，就点近一半、还看得见的那儿。
        const spot = [1, 0.5].map((part) => ({ x: here.x + dx * part, y: here.y + dy * part })).find(({ x, y }) => !(x >= at.left && x <= at.right && y >= at.top && y <= at.bottom));
        if (!spot) { must(name !== '正中', `${what}：第 ${n + 1} 颗小点的正中画在标记底下`, { here, at }); continue; }
        pressed += 1;
        const got = await press(spot);
        if (got !== dot.id) { bad += 1; wrong.push(`第 ${n + 1} 颗的${name}开的是${got === pin ? '标记那条' : got === null ? '没有' : '别的小点'}`); }
      }
      if (!bad) right += 1;
    }
    if (wrong.length) bad.push(`${what}：${all.length} 颗里只有 ${right} 颗处处点得开，${wrong.join('、')}`);
    const { at } = await look();
    if ((await press({ x: (at.left + at.right) / 2, y: (at.top + at.bottom) / 2 })) !== pin) bad.push(`${what}：点标记正中没开标记那一条`);
    return `${what} ${right} 颗、${pressed} 处`;
  };
  const stackWalk = async () => {
    const gap = IOS ? 26 : 20;
    for (const [n, head] of ['c0', 'c1', 'c3'].entries()) await pair([head, 'c4'], `第 ${n + 1} 条`);
    // 标记也站在这个角上：两样都点得到。
    const pin = await pair(['c4', 'f'], '标记在这一样上');
    const count = 4;
    await until('小点都在', async () => (await dots()).length === count);
    await settled();
    const name = `${IOS ? 'iPhone' : 'Mac-860'}-小点错开`;
    await shot(name);
    const bad = [];
    await eachOpens('原来大小', count, bad);
    const reached = [await bothReach('标记在点下面', pin, 'below', bad)];
    /** 挨着头灯那三颗离它的角各多远。 */
    const row = async () => { const [all, at] = [await dots(), await box('c4')]; return all.filter((one) => one.id !== pin).map((one) => [Math.round(one.x - at.r), Math.round(one.y - at.t)]); };
    const wanted = [[0, 0], [gap, 0], [-gap, 0]];
    same(await row(), wanted, '头一颗在角上，后来的先右再左');
    if (!IOS) {
      for (let i = 0; i < 8; i += 1) {
        await wheel(-15, i % 2 ? 10 : -6);
        same(await row(), wanted, `挪着画面，第 ${i + 1} 下`);
      }
      await h.key('=', 'Equal', 187, MOD);
      await settled();
      same(await row(), wanted, '放大以后');
      await ui.bar('fit');
      await settled();
      // 角挪到画面右边：都还在画面里、点得到。
      for (let i = 0; i < 60 && (await box('c4')).r < own[0] - 24; i += 1) await wheel(-10, 0);
      await settled();
      must((await dots()).filter((one) => one.id !== pin).every((one) => one.x + 6 <= own[0] && one.hit), '挨着右边时有小点出去了', await dots());
      await ui.bar('fit');
      await settled();
    }
    // 两样的角挨得很近。
    const { c4 } = await docs();
    await h.buffer.write(fileId, [{ op: 'set', path: 'elements/c5', data: { ...(await docs()).c5, x: c4.x + 6, y: c4.y - 8 } }], { actor: 'agent', session: h.SESSION });
    const near = await pair(['in', 'c5'], '挨得很近的那一样');
    await until('又多一颗', async () => (await dots()).length === count + 1);
    await settled();
    await shot(`${name}-两个角`);
    await eachOpens('两个角挨着', count + 1, bad);
    // 角挪到画面底下：标记翻到点上面。挨过来的那一样先放回原处、它那条批注删掉，上面那一样挪开（标记不压着它的字才翻得上去）。
    await h.comments.remove(fileId, near);
    const [back, clear] = [await docs(), ITEMS.find((one) => one.id === 'c5')];
    await h.buffer.write(fileId, [{ op: 'set', path: 'elements/c5', data: { ...back.c5, x: clear.x, y: clear.y } }, { op: 'set', path: 'elements/c2', data: { ...back.c2, x: back.c2.x + 200 } }], { actor: 'agent', session: h.SESSION });
    await until('又是四颗', async () => (await dots()).length === count);
    const above = async () => (await ev(`${DEEP}('[data-comment-pin="${pin}"]')[0].getBoundingClientRect().bottom`)) <= (await box('c4')).t;
    /** 画面往下挪这么多：触屏下滚轮不管用，拿手指拖空白处。 */
    const down = async (by) => {
      if (IOS) { const from = await outside(); await drag(from, { x: from.x, y: from.y + by }); } else await wheel(0, -by);
      await settled();
    };
    for (let i = 0; i < 12 && !(await above()); i += 1) await down(Math.max(20, own[1] - 160 - (await box('c4')).t));
    await shot(`${name}-标记在上面`);
    reached.push(await bothReach('标记在点上面', pin, 'above', bad));
    must(bad.length === 0, bad.join('；'));
    return `隔 ${gap}，各开各的；${reached.join('，')}`;
  };
  await step('picks-spare-stack', '三条批注都说到同一样：三颗小点各开各的；挪画面、缩放时一起走，不换先后', async () => {
    await touch(true);
    try {
      return await stackWalk();
    } finally {
      await touch(false);
    }
  });
  await step('picks-spare-beside', '一样东西旁边已经有别人的一条标记，再有两条都说到它：小点让开标记，三样各点各的', async () => {
    await touch(true);
    try {
      // 头灯压扁：贴着那一行的标记正好挡在它右上角旁边。雨衣挪开，标记不用躲它的字。
      const now = await docs();
      await h.buffer.write(fileId, [{ op: 'set', path: 'elements/c4', data: { ...now.c4, h: 30 } }, { op: 'set', path: 'elements/c5', data: { ...now.c5, x: now.c5.x + 400 } }], { actor: 'agent', session: h.SESSION });
      const { id: other } = await h.comments.create(fileId, { anchor: '#wb-c4 > wx99990000:nth-of-type(1)', label: '头灯', location: { ids: ['c4'], part: 'text' }, text: '换个亮一点的', session: h.SESSION });
      const find = (id) => `[data-comment-pin="${id}"]`;
      const both = [await pair(['c0', 'c4'], '第一条'), await pair(['c1', 'c4'], '第二条')];
      await until('标记和两颗小点都在', async () => (await h.deepHas(find(other))) && (await dots()).length === 2);
      await settled();
      const name = `${IOS ? 'iPhone' : 'Mac-860'}-小点让开标记`;
      await shot(name);
      const mark = () => ev(`(({ left, top, right, bottom }) => ({ left, top, right, bottom }))(${DEEP}(${JSON.stringify(find(other))})[0].getBoundingClientRect())`);
      const gap = IOS ? 26 : 20;
      const [at, corner] = [await mark(), await box('c4')];
      must(at.left < corner.r + gap && at.right > corner.r + gap && at.top < corner.t && at.bottom > corner.t, '标记没挡在角的右边，这一步没摆成', { at, corner });
      /** 开着的是哪一条：标记自己说。 */
      const whose = () => ev(`${DEEP}('[data-comment-pin][aria-expanded="true"]')[0]?.dataset.commentPin ?? null`);
      const wrong = [];
      for (const id of [...both, other]) {
        // 手机上开卡片会把画面抬起来：每点一下都重新量。
        await settled();
        const spot = id === other ? await h.deepCenter(find(other)) : (await dots()).find((one) => one.id === id);
        await tap(spot);
        await until('开了一条', async () => (await h.deepHas('[data-comment-card]')) && (await whose()) !== null, 3000).catch(() => {});
        const got = await whose();
        const called = (one) => (one === other ? '标记那条' : one === null ? '没有' : `第 ${both.indexOf(one) + 1} 颗那条`);
        if (got !== id) wrong.push(`点${id === other ? '标记' : `第 ${both.indexOf(id) + 1} 颗`}开的是${called(got)}`);
        for (let i = 0; i < 3 && await h.deepHas('[data-comment-card]'); i += 1) await ui.escape();
        await until('收了', async () => !(await h.deepHas('[data-comment-card]')));
      }
      same(wrong, [], '三样各点各的');
      return `小点离角 ${JSON.stringify((await dots()).map((one) => Math.round(one.x - corner.r)))}`;
    } finally {
      await touch(false);
    }
  });
  await step('picks-spare-hidden', '藏起批注标记、在多选里：小点按 Tab 走不到，按回车也开不出来；标记回来就点得开', async () => {
    await pair(['c0', 'c4'], '两样');
    await until('小点在', async () => (await dots()).length === 1);
    /** 从画布起连着按 Tab，光标都停过哪儿。 */
    const round = async () => {
      const been = new Set();
      await ev(`${DEEP}('[data-comment-spare]')[0].focus()`);
      for (let i = 0; i < 40; i += 1) {
        const at = await ev(`(() => { let at = document.activeElement; while (at?.shadowRoot?.activeElement) at = at.shadowRoot.activeElement; return at?.dataset.commentSpare ? '小点' : at?.dataset.commentPin ? '标记' : at?.getAttribute('aria-label') ?? at?.dataset.id ?? at?.className ?? at?.tagName ?? null; })()`);
        been.add(at);
        if (at === '小点') {
          await h.key('Enter', 'Enter', 13, 0, ['insertNewline']);
          await sleep(250);
          if (await h.deepHas('[data-comment-card]')) been.add('开了卡片');
          await ui.escape();
        }
        await h.key('Tab', 'Tab', 9);
      }
      return [...been];
    };
    const off = (been) => !been.some((one) => ['小点', '标记', '开了卡片'].includes(one));
    await ui.marks();
    await sleep(400);
    const hidden = await round();
    must(off(hidden), '藏起来以后光标还到得了', hidden);
    must(hidden.length > 2, '没走动', hidden);
    await ui.marks();
    await sleep(400);
    await eachOpens('再打开标记', 1);
    await start();
    const adding = await round();
    must(off(adding), '多选里光标还到得了', adding);
    await press('pick-done').catch(() => {});
    await sleep(400);
    await eachOpens('退出多选', 1);
    return `藏起来时停过 ${hidden.length} 处`;
  });
  await step('picks-spare-gone', '说着三样，头一样没了：标记挪到下一样上，那儿不再叠一颗小点', async () => {
    const pin = await three('c0');
    await until('标记在', () => h.deepHas(pin));
    await spares('c3,c5', '别的两样各一颗');
    await h.buffer.write(fileId, [{ op: 'delete', path: 'elements/c0' }], { actor: 'agent', session: h.SESSION });
    await until('头一样没了', async () => !(await h.shownIds()).includes('c0'));
    await spares('c5', '标记挪到 c3 上，那儿没有小点');
    must(await h.deepHas(pin), '标记没了');
    await shot(`${IOS ? 'iPhone' : 'Mac-860'}-头一样没了`);
    return '标记在 c3，小点只剩 c5 一颗';
  });
  /** 卡片在哪、看不看得见。 */
  const cardNow = () => ev(`(() => { const n = ${DEEP}('[data-comment-card]')[0]; if (!n) return null; const r = n.getBoundingClientRect(); return { shown: getComputedStyle(n).visibility !== 'hidden' && r.width > 0, l: r.left, t: r.top, r: r.right, b: r.bottom, w: innerWidth, h: innerHeight }; })()`);
  await step('picks-spare-away', '说着三样，头一样在屏外：眼前的两样小点照样在，点得开', async () => {
    await h.buffer.write(fileId, [{ op: 'set', path: 'elements/far', data: { ...origin.c0, x: -4000 } }], { actor: 'agent', session: h.SESSION });
    const pin = await three('far');
    await until('标记收在页边', () => h.deepHas('[data-comment-edge-pile]'));
    must(!(await h.deepHas(pin)), '标记还在画面上');
    await spares('c3,c5', '眼前的两样各一颗');
    await shot(`${IOS ? 'iPhone' : 'Mac-860'}-头一样在屏外`);
    const spot = await box('c5');
    await tap({ x: spot.r, y: spot.t });
    await until('点小点开得了卡，说着三样', async () => (await h.deepHas('[data-comment-card]')) && (await rows()).length === 3);
    await settled();
    const card = await ev(`(() => { const r = ${DEEP}('[data-comment-card]')[0].getBoundingClientRect(); return [r.left, r.top, innerWidth - r.right, innerHeight - r.bottom].map(Math.round); })()`);
    await shot(`${IOS ? 'iPhone' : 'Mac-860'}-头一样在屏外-点开`);
    must(card.every((gap) => gap >= -1), '卡片没有整张在画面里（左、上、右、下各离边多远）', card);

    // 头一样挪到画面上方很远：点小点，卡片贴着点的那一样，不跟着标记出屏。
    await ui.escape();
    await until('卡收了', async () => !(await h.deepHas('[data-comment-card]')));
    await h.buffer.write(fileId, [{ op: 'set', path: 'elements/far', data: { ...origin.c0, y: -4000 } }], { actor: 'agent', session: h.SESSION });
    await until('标记收在页边', () => h.deepHas('[data-comment-edge-pile]'));
    await spares('c3,c5', '眼前的两样各一颗');
    const corner = async (id) => { const at = await box(id); return { x: at.r, y: at.t }; };
    /** 卡片看得见、整张在画面里；Mac 上还要挨着这一样的右上角（手机上卡片从底下升着）。 */
    const by = async (id, what) => {
      await settled();
      const seenCard = await cardNow();
      must(seenCard?.shown, `${what}：卡片看不见`, seenCard);
      must(seenCard.l >= -1 && seenCard.t >= -1 && seenCard.r <= seenCard.w + 1 && seenCard.b <= seenCard.h + 1, `${what}：卡片没有整张在画面里`, seenCard);
      if (IOS) return;
      const at = await corner(id);
      const far = Math.round(Math.hypot(Math.max(seenCard.l - at.x, 0, at.x - seenCard.r), Math.max(seenCard.t - at.y, 0, at.y - seenCard.b)));
      must(far <= 24, `${what}：卡片没挨着它，离它右上角 ${far}`, seenCard);
    };
    const dot = async (id) => tap(await corner(id));
    /** 从标记开的贴着标记（它自己挑在角的哪一边）：离标记那一颗多远。 */
    const markGap = async (what) => {
      await settled();
      const seenCard = await cardNow();
      must(seenCard?.shown, `${what}：卡片看不见`, seenCard);
      const mark = await ev(`(({ left, top, right, bottom }) => ({ left, top, right, bottom }))(${DEEP}('${pin}')[0].getBoundingClientRect())`);
      const far = Math.round(Math.hypot(Math.max(seenCard.l - mark.right, 0, mark.left - seenCard.r), Math.max(seenCard.t - mark.bottom, 0, mark.top - seenCard.b)));
      return { far, seenCard, mark };
    };
    const byMark = async (what) => {
      const gap = await markGap(what);
      must(gap.far <= 12, `${what}：卡片没挨着标记`, gap);
    };
    const gone = (what) => until(what, async () => !(await h.deepHas('[data-comment-card]')), 4000);
    await dot('c5');
    await until('点小点开得了卡', async () => (await h.deepHas('[data-comment-card]')) && (await rows()).length === 3);
    await by('c5', '标记在画面上方，点第二样的小点');
    await shot(`${IOS ? 'iPhone' : 'Mac-860'}-头一样在上面-点开`);
    if (!IOS) {
      await dot('c5');
      await gone('再点同一颗：收起');
      await dot('c5');
      await by('c5', '收起再点开');
      await dot('c3');
      await by('c3', '开着时点另一颗小点');
      // 点卡片里的一行：卡片跟到那一处，画面挪过去了也还在。
      const line = async (n) => h.mouseClick(await h.deepCenter(`[data-place-line]:nth-child(${n}) [data-place-go]`));
      await line(3);
      await by('c5', '点第三行');
      await line(1);
      await until('画面去第一样', () => inView('far'));
      await byMark('点第一行');
      // 头一样在眼前时：从小点开着的，点标记是挪回来；再点才收。
      await h.buffer.write(fileId, [{ op: 'set', path: 'elements/far', data: { ...origin.c0, x: -170 } }], { actor: 'agent', session: h.SESSION });
      await ui.escape();
      await ui.bar('fit');
      await settled();
      await until('标记在眼前', () => h.deepHas(pin));
      await dot('c3');
      await by('c3', '从小点开');
      must((await markGap('从小点开')).far > 12, '从小点开的卡片不该挨着标记');
      await h.mouseClick(await h.deepCenter(pin));
      await byMark('点标记挪回来');
      await h.mouseClick(await h.deepCenter(pin));
      await gone('再点标记：收起');
    }
    return `c3、c5 都在，点开的卡离四边 ${card.join('、')}`;
  });

  await step('picks-spare-list', '说着三样、彼此离得很远：从全部批注点进去，画面去标记站着的那一样、卡片在；一屏放得下的照旧都放进画面', async () => {
    const put = (id, at) => ({ op: 'set', path: `elements/${id}`, data: { ...origin[id], ...at } });
    const layOut = async (c0, c3, c5) => {
      await h.buffer.write(fileId, [put('c0', c0), put('c3', c3), put('c5', c5)], { actor: 'agent', session: h.SESSION });
      await until('三样都不在眼前', async () => !(await inView('c0')) && !(await inView('c3')) && !(await inView('c5')));
    };
    await layOut({ x: -4000, y: 0 }, { x: 0, y: 4000 }, { x: 4000, y: -4000 });
    const pin = await three('c0');
    const fromList = async (what) => {
      if (!(await h.deepHas('[data-comments-panel]'))) await ui.comments();
      await until(`${what}：列表里有它`, () => h.deepHas('[data-comment-row]'));
      await h.mouseClick(await h.deepCenter(`[data-comment-row="${pin.split('"')[1]}"]`));
      await until(`${what}：点开了，说着三样`, async () => (await h.deepHas('[data-comment-card]')) && (await rows()).length === 3);
      await settled();
      const card = await cardNow();
      await shot(`${IOS ? 'iPhone' : 'Mac-860'}-${what}`);
      must(card?.shown, `${what}：卡片看不见`, card);
      must(card.l >= -1 && card.t >= -1 && card.r <= card.w + 1 && card.b <= card.h + 1, `${what}：卡片没有整张在画面里`, card);
      return card;
    };
    const card = await fromList('离得很远');
    must(await inView('c0'), '离得很远：标记站着的那一样不在画面里', await box('c0'));
    must(await h.deepHas(pin), '离得很远：标记不在画面上');
    if (IOS) must((await box('c0')).y < card.t, '离得很远：那一样被底下的卡片盖住了', { c0: await box('c0'), card });
    else {
      const mark = await ev(`(({ left, top, right, bottom }) => ({ left, top, right, bottom }))(${DEEP}('${pin}')[0].getBoundingClientRect())`);
      const far = Math.round(Math.hypot(Math.max(card.l - mark.right, 0, mark.left - card.r), Math.max(card.t - mark.bottom, 0, mark.top - card.b)));
      must(far <= 12, `离得很远：卡片没挨着标记，离 ${far}`, { card, mark });
    }
    // 三样挨着、整个在别处：一屏放得下，照旧都放进画面。
    await ui.escape();
    await until('卡收了', async () => !(await h.deepHas('[data-comment-card]')));
    await layOut({ x: 3000, y: 0 }, { x: 3000, y: 120 }, { x: 3170, y: 120 });
    await fromList('放得下');
    for (const id of ['c0', 'c3', 'c5']) must(await inView(id), `放得下：${id} 不在画面里`, await box(id));
    return '离得很远：画面去头一样、卡片在；放得下：三样都在';
  });

  /* 开着的卡片贴着的标记、小点出了画面，那样东西还露着（东西比画面大，或者小点刚出上沿）。 */
  const sized = (id, more) => h.buffer.write(fileId, [{ op: 'set', path: `elements/${id}`, data: { ...origin[id], ...more } }], { actor: 'agent', session: h.SESSION });
  const two = async (a, b) => {
    const { id } = await h.comments.create(fileId, { anchor: `#wb-${a} > wg:${a},${b}:nth-of-type(1)`, label: '两样', location: { ids: [a, b] }, text: '这两样一起看', session: h.SESSION });
    return id;
  };
  const cardOpen = (what) => until(what, async () => (await h.deepHas('[data-comment-card]')) && (await rows()).length === 2);
  const line = async (n) => h.mouseClick(await h.deepCenter(`[data-place-line]:nth-child(${n}) [data-place-go]`));
  const seenWhole = async (what) => {
    await settled();
    const card = await cardNow();
    await shot(what);
    must(card?.shown, `${what}：卡片看不见`, card);
    must(card.l >= -1 && card.t >= -1 && card.r <= card.w + 1 && card.b <= card.h + 1, `${what}：卡片没有整张在画面里`, card);
    return card;
  };
  const surface = () => ev(`(({ left, top, width, height }) => ({ left, top, width, height }))(document.querySelector('#root .wb-surface').getBoundingClientRect())`);
  /** 这一样的右上角不在画面里了。 */
  const cornerOut = async (id) => { const [it, view] = [await box(id), await surface()]; return it.r > view.left + view.width || it.t < view.top; };
  /** 比画面大的一样。 */
  const HUGE = { w: 1800, h: 1400 };
  /** 上一步改过大小：`fresh` 只认东西齐了，量视角时画的可能还是旧的大小。画对了再看全一次。 */
  const refit = async () => {
    const wide = async (id) => { const it = await box(id); return it.r - it.l; };
    await until('大小都回来了', async () => Math.abs((await wide('c0')) / (await wide('c4')) - 1) < 0.01 && Math.abs((await wide('c5')) / (await wide('c4')) - 1) < 0.01);
    await ui.bar('fit');
    await settled();
  };
  if (!IOS) await step('picks-spare-draft', '话写到一半、说着两样离得很远：点另一样那一行，写话的卡片跟过去，字和光标不丢', async () => {
    const before = (await threads()).length;
    await start();
    for (const id of ['c0', 'c5']) await tap(await box(id));
    await picked(2);
    await press('pick-say');
    await type('这两样一起看看');
    for (let i = 0; i < 3; i += 1) await h.key('ArrowLeft', 'ArrowLeft', 37);
    await until('光标在中间', async () => (await words())[1] === 4);
    await h.buffer.write(fileId, [{ op: 'set', path: 'elements/c5', data: { ...origin.c5, x: 4000, y: -4000 } }], { actor: 'agent', session: h.SESSION });
    await until('第二样出了画面', async () => !(await inView('c5')));
    const near = async (id, what) => {
      await line(id === 'c0' ? 1 : 2);
      await settled();
      await until(`${what}：画面过去了`, () => inView(id));
      const card = await seenWhole(what);
      const it = await box(id);
      const far = Math.round(Math.hypot(Math.max(card.l - it.r, 0, it.l - card.r), Math.max(card.t - it.b, 0, it.t - card.b)));
      must(far <= 40, `${what}：卡片没挨着那一样，离 ${far}`, { card, it });
      same(await words(), ['这两样一起看看', 4, true], `${what}：字和光标`);
    };
    await near('c5', '写着-点第二行');
    await near('c0', '写着-点回第一行');
    await near('c5', '写着-再点第二行');
    must((await threads()).length === before, '点行不该记下');
    // 视角停在挪远的那一样上：摆回来、看全，下一步开头才点得到这句没写完的话。
    await h.buffer.write(fileId, [{ op: 'set', path: 'elements/c5', data: origin.c5 }], { actor: 'agent', session: h.SESSION });
    await ui.escape();
    await ui.bar('fit');
    await settled();
    return '两行各点一下，卡片都在那一样旁边，字和光标不动';
  });
  if (!IOS) await step('picks-spare-big', '说着两样、第二样比画面大：点哪一行卡片都看得见；那一样整个出了画面，卡片跟着走', async () => {
    await refit();
    await sized('c5', { x: 700, y: -200, ...HUGE });
    const id = await two('c0', 'c5');
    await until('标记在', () => h.deepHas(`[data-comment-pin="${id}"]`));
    await h.mouseClick(await h.deepCenter(`[data-comment-pin="${id}"]`));
    await cardOpen('点开');
    await line(2);
    await settled();
    must(await cornerOut('c5'), '那一样的右上角应当在画面外', await box('c5'));
    await seenWhole('大的那一行');
    await line(1);
    await seenWhole('点回第一行');
    must(await inView('c0'), '第一样在画面里', await box('c0'));
    await line(2);
    await seenWhole('再点大的那一行');
    for (let i = 0; i < 20 && (await box('c5')).l <= (await surface()).width; i += 1) await wheel(-400, 0, 40, 600);
    await until('那一样整个出去了', async () => (await box('c5')).l > (await surface()).width);
    await settled();
    await until('卡片跟着走掉', async () => !(await cardNow())?.shown);
    return '两行都看得见；整样出去才不见';
  });
  /** 头一样向左下伸出画面很远，右上角（标记）还在原来的位置附近。 */
  const bigHead = async () => {
    await refit();
    await sized('c0', { x: 130 - HUGE.w, y: 0, ...HUGE });
    const id = await two('c0', 'c1');
    await until('标记在', () => h.deepHas(`[data-comment-pin="${id}"]`));
    return id;
  };
  if (!IOS) await step('picks-spare-big-head', '说着两样、头一样比画面大：从标记开、点它那一行，卡片都看得见', async () => {
    const id = await bigHead();
    await h.mouseClick(await h.deepCenter(`[data-comment-pin="${id}"]`));
    await cardOpen('从标记开');
    await seenWhole('从标记开');
    await line(1);
    await settled();
    must(await cornerOut('c0'), '标记站着的角应当在画面外', await box('c0'));
    await seenWhole('点大的那一行');
    return '两样都看得见';
  });
  if (!IOS) await step('picks-spare-big-list', '说着两样、头一样比画面大：从「全部批注」点开，卡片看得见', async () => {
    const id = await bigHead();
    await ui.comments();
    await until('列表里有它', () => h.deepHas(`[data-comment-row="${id}"]`));
    await h.mouseClick(await h.deepCenter(`[data-comment-row="${id}"]`));
    await cardOpen('从列表点开');
    await settled();
    must(await cornerOut('c0'), '标记站着的角应当在画面外', await box('c0'));
    await seenWhole('从列表点开');
    return '看得见';
  });
  if (!IOS) await step('picks-spare-edge', '小点正中刚出上沿：整颗在外面的不画、点不到；还露着一截的点得开，卡片看得见；开着时它出去了，卡片不跳回标记', async () => {
    await refit();
    const view = await surface();
    const start = await box('c4');
    const zoom = (start.r - start.l) / origin.c4.w;
    /** 把第二样挪到它右上角（小点）的正中在画面上沿下 `dy`（屏幕像素）。 */
    const dotAt = async (dy) => {
      const y = origin.c4.y + (view.top + dy - start.t) / zoom;
      await sized('c4', { y });
      await until(`小点的正中到了上沿下 ${dy}`, async () => Math.abs((await box('c4')).t - view.top - dy) < 1.5);
      await settled();
    };
    const id = await two('c0', 'c4');
    await until('标记在', () => h.deepHas(`[data-comment-pin="${id}"]`));
    const x = start.r;
    const hit = () => ev(`(() => { let at = document.elementFromPoint(${x}, ${view.top + 2}); while (at?.shadowRoot) { const inner = at.shadowRoot.elementFromPoint(${x}, ${view.top + 2}); if (!inner || inner === at) break; at = inner; } return at?.closest('[data-comment-spare]') ? '小点' : '别的'; })()`);
    await dotAt(-10);
    must((await hit()) === '别的', '整颗在画面外的小点还接着点按', await hit());
    await dotAt(-4);
    await until('露着一截的照画', () => h.deepHas('[data-comment-spare]'));
    must((await hit()) === '小点', '露着的那一截点不到', await hit());
    await tap({ x, y: view.top + 1 });
    await cardOpen('点露着的那一截');
    await seenWhole('点露着的那一截');
    await dotAt(-30);
    const card = await seenWhole('开着时小点出去了');
    // 第二样露着的那一截在顶上：卡片在它底下（让开顶上那排按钮），横着罩住小点原来那一列；跳回标记的话在第一样旁边。
    const mark = await ev(`(({ right, top }) => ({ right, top }))(${DEEP}('[data-comment-pin="${id}"]')[0].getBoundingClientRect())`);
    must(card.l <= x && x <= card.r && card.t - view.top <= 72 && card.t < mark.top, '卡片还贴着第二样露着的地方', { card, x, mark });
    return '不画的点不到；露着的点得开；出去了不跳回标记';
  });

  await step('picks-away', '多选到一半、几处选着、再指一处到一半，换走再回来：不在多选里、没有东西选着，写了一半的话还说着那几处；助手中途来指，不打断', async () => {
    // 换去的那份里有同名的几样：上一份选着的不能落到它头上。
    await writeFile(join(h.WORKSPACE, NEXT), JSON.stringify({ format: 'open-artifacts-whiteboard', version: 1, title: '另一份', items: ITEMS.slice(0, 6) }, null, 2));
    const clean = async (what) => {
      const { lines, checks, band, about, frame, pop, bar } = await seen();
      same({ lines, checks, band, about, frame, pop, bar }, { lines: 0, checks: 0, band: 0, about: 0, frame: 0, pop: false, bar: null }, `${what}：没有东西选着，也不在多选里`);
      must(!(await ev('Boolean(document.querySelector("#root [data-wb-many]"))')), `${what}：指针旁边还留着加减号`);
    };
    const away = async (what) => {
      await go(NEXT);
      await clean(`${what}，换走`);
      await go(BOARD);
      await clean(`${what}，换回来`);
    };
    const pickThree = async () => {
      await start();
      for (const id of ['c0', 'c1', 'c2']) await tap(await box(id));
      await picked(3);
    };
    await pickThree();
    await h.tool('point', { file: BOARD, at: ['c4'], say: '先看这一样' });
    await until('指着的画出来了', () => ev(`${DEEP}('.ca-point-say, .ca-point-edge').some((n) => n.textContent.includes('先看这一样'))`));
    await picked(3);
    await shot(`${IOS ? 'iPhone' : 'Mac-860'}-助手中途指一处`);
    await away('多选到一半');
    await pickThree();
    await press('pick-done');
    await until('三样选着', async () => (await seen()).lines === 3);
    await away('几处选着');
    await pickThree();
    await press('pick-say');
    await type('这三样一起');
    await h.mouseClick(await h.deepCenter('[data-place-add]'));
    await picked(3, '完成');
    await sleep(450);
    await tap(await box('c5'));
    await picked(4, '完成');
    await away('再指一处到一半');
    const parked = async (what) => {
      await until(`${what}：没写完的留在原处`, () => h.deepHas('[data-comment-parked]'));
      await h.mouseClick(await h.deepCenter('[data-comment-parked]'));
      await until(`${what}：打开还是四处`, async () => (await rows()).length === 4);
      same((await words())?.[0], '这三样一起', `${what}：字还在`);
      must((await seen()).bar === null, `${what}：打开时不在多选里`);
    };
    await parked('换回来');
    await shot(`${IOS ? 'iPhone' : 'Mac-860'}-换回来接着写`);
    await h.reload();
    await settled();
    if (!(await rows()).length) await parked('整页重来');
    else same([(await rows()).length, (await words())?.[0]], [4, '这三样一起'], '整页重来：写着的还是四处');
    const thread = await save();
    same([named(thread), thread.messages[0].text], [['c0', 'c1', 'c2', 'c5'], '这三样一起'], '接着记下的');
    return '三种半截换走都收干净；写了一半的那句换回来、整页重来都还是四处';
  });

  await step('picks-handed', '几处一起说的那条：按 ↑、先记下再全部发、没听到回音再试一次、后端不收退回留话，交到助手手里几处都在', async () => {
    const { starts } = h;
    const { world } = starts;
    /** 选这几样、写一句，停在卡片上。 */
    const compose = async (ids, text) => {
      await start();
      for (const id of ids) await tap(await box(id));
      await picked(ids.length);
      await press('pick-say');
      await type(text);
    };
    /** 助手拿编号来读的那一条，几处都在。 */
    const read = async (item, ids, text) => {
      const { thread } = await h.tool('threads', { file: BOARD, thread: item });
      same([[...thread.location.ids].sort(), thread.messages.at(0).text], [[...ids].sort(), text], `助手读 ${item}`);
      return thread;
    };
    /** 记下的那条自己开着气泡：后台记下在先，页面开它在后，等开了再收，不然收早了它又冒出来盖住别的。 */
    const stow = async () => {
      await until('记下的那条开着', () => h.deepHas('[data-comment-card] [data-comment-status]'));
      await until('气泡收了，说着的几样也放开了', async () => { await ui.escape(); return !(await h.deepHas('[data-comment-card]')) && (await seen()).lines === 0; });
    };
    starts.on();
    try {
      let from = world.taken.length;
      await compose(['c0', 'c1', 'c2'], '这三样排齐');
      await h.clickDeep('[data-cds="CommentComposer"] [data-cds-part=send]');
      await until('按 ↑ 叫到了', () => world.taken.length === from + 1);
      const sent = world.taken.at(-1).message;
      const [first] = await threads();
      must(sent.split('\n')[0].includes('3') && sent.includes('这三样排齐') && sent.includes(`[Coda Artifacts 批注 ${first.id}#1]`), '聊天里那条没写明是几处', sent);
      await read(`${first.id}#1`, ['c0', 'c1', 'c2'], '这三样排齐');
      await stow();

      await compose(['c3', 'c4'], '这两样靠左');
      const second = await save(2);
      await stow();
      await compose(['c1', 'c5'], '这两样换个颜色');
      const third = await save(3);
      await stow();
      from = world.taken.length;
      const calls = world.calls.length;
      world.answers = () => 'lost';
      await ui.click('.ca-chrome .cc-tr [data-id="comments"]');
      await until('按钮上写着两条', async () => (await ev(`${DEEP}('[data-comments-send-all]')[0]?.innerText ?? ''`)).includes('（2）'));
      await h.clickDeep('[data-comments-send-all]');
      await until('叫了三次没有回音', () => world.calls.length === calls + 3);
      const again = '.ca-chrome .cc-problem .cc-b:not(.cc-what)';
      await until('左上能再试一次', () => ui.has(again));
      if (await h.deepHas('[data-comments-panel]')) await ui.comments();
      world.answers = () => 'ok';
      await ui.click(again);
      await until('再试一次叫到了', () => world.calls.length === calls + 4);
      const letters = new Set(world.calls.slice(calls).map(({ id, message }) => `${id} ${message}`));
      same(letters.size, 1, '再试一次还是原来那封');
      const letter = world.calls.at(-1).message;
      must([second, third].every((one) => letter.includes(`${one.id}#1`)) && letter.includes('这两样靠左') && letter.includes('这两样换个颜色'), '信里少了一条', letter);
      await read(`${second.id}#1`, ['c3', 'c4'], '这两样靠左');
      await read(`${third.id}#1`, ['c1', 'c5'], '这两样换个颜色');

      // 后端不收，退回留话的那封整信：几样都写着。
      world.answers = () => 'refuse';
      const told = starts.told.length;
      await compose(['c2', 'c3', 'c4'], '这三样留着');
      await h.clickDeep('[data-cds="CommentComposer"] [data-cds-part=send]');
      await until('留了话', () => starts.told.length === told + 1);
      const left = starts.told.at(-1)[1];
      must(['睡袋', '炉子', '头灯', '这三样留着'].every((one) => left.includes(one)), '留的话里少了一样', left);
      return `${sent}；${letter}；${left}`.replaceAll('\\n', ' ⏎ ');
    } finally {
      starts.off();
    }
  });

  await step('picks-sizes', '换过大小以后标记点得到、开得对；同一样东西上搁着两条，各开各的', async () => {
    const made = [];
    for (const [ids, text] of [[['c0', 'c1'], '头一条'], [['c0', 'c4'], '第二条']]) {
      await start();
      for (const id of ids) await tap(await box(id));
      await picked(2);
      await press('pick-say');
      await type(text);
      made.push(await save(made.length + 1));
      for (let i = 0; i < 4 && (await words() || (await rows()).length || (await ui.popIds()) !== null); i += 1) await ui.escape();
    }
    const check = async (what) => {
      await settled();
      for (const [n, thread] of made.entries()) {
        await h.mouseClick(await h.deepCenter(`[data-comment-pin="${thread.id}"]`));
        await until(`${what}：第 ${n + 1} 条开了`, async () => (await ev(`${DEEP}('[data-place-lost], [data-place-line]').length`)) === 2 && (await h.deepText('[data-cds]')).includes(n === 0 ? '头一条' : '第二条'));
        await ui.escape();
        await until('收了', async () => (await rows()).length === 0);
      }
      // 小点也开得了那一条。
      await h.mouseClick(await h.deepCenter(`[data-comment-spare="${made[1].id}"]`));
      await until(`${what}：点小点开第二条`, async () => (await h.deepText('[data-cds]')).includes('第二条') && (await rows()).length === 2);
      await ui.escape();
      await until('收了', async () => (await rows()).length === 0);
    };
    await check('原来大小');
    await size(IOS ? [390, 560] : [520, 640]);
    await h.key('0', 'Digit0', 48, MOD);
    await check('换小以后');
    // 开着多选时换大小：那一条还在、点得到。
    await start();
    await tap(await box('c2'));
    await picked(1);
    await size(own);
    await settled();
    await tap(await box('c3'));
    await picked(2);
    await press('pick-done');
    return '两种大小下两条标记、小点都开得对；多选中换大小不断';
  });
}
