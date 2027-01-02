// 焦点：助手问人看着哪、选着什么（focus），在人的画面上指几处（point）。白板的由 harness.mjs 调（HARNESS_ONLY=focus），
// 文档的由 harness-markdown.mjs 调（--only=focus）。每一步都核对：光标没动、画面没滚、正写着的话没丢。
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { toolHands } from './board-hands.mjs';
import { away, drag, fingerTap, openTunePanel } from './chrome-steps.mjs';
import { boardPages } from './harness-look.mjs';
import { boardFormat } from '../plugin/lib/formats/board.mjs';
import { idsIn, said, wordsIn } from '../test/support/place-said.mjs';

/** 人去了聊天框、选区被系统清掉，两种先后：`cleared` 先清掉（隔 20 毫秒才失焦），`first` 先失焦。`back`：焦点回来。 */
const LEFT = {
  cleared: `(async () => { getSelection().removeAllRanges(); await new Promise((go) => setTimeout(go, 20)); document.hasFocus = () => false; window.dispatchEvent(new Event('blur')); })()`,
  first: `(() => { document.hasFocus = () => false; window.dispatchEvent(new Event('blur')); getSelection().removeAllRanges(); })()`,
  back: 'void (delete document.hasFocus)',
};

export const FOCUS_CHECKS = ['focus-ask', 'focus-point', 'focus-outside', 'focus-typing', 'focus-talking', 'focus-dragging', 'focus-tuning', 'focus-put-away', 'focus-changed', 'focus-old', 'focus-offline', 'focus-flash', 'focus-flash-quiet', 'focus-corners', 'focus-work', 'focus-question', 'focus-reply', 'focus-empty', 'focus-spots', 'focus-spots-reply', 'focus-spots-far', 'focus-spots-tool', 'focus-spots-typing'];

const must = (ok, what, seen) => {
  if (!ok) throw new Error(`${what}${seen === undefined ? '' : `：${JSON.stringify(seen)}`}`);
};
const cross = (a, b) => Math.min(a.right, b.right) - Math.max(a.left, b.left) > 0.5 && Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > 0.5;

/** 页面里：画着的圈、那句话、边上那几条、浮着的东西各在哪。 */
const DRAWN = `(() => {
  const box = (n) => { const r = n.getBoundingClientRect(); return { left: r.left, top: r.top, right: r.right, bottom: r.bottom }; };
  const shown = (n) => n.getClientRects().length > 0;
  const say = document.querySelector('[data-ca-pointed] > .ca-point-say:not(.ca-point-edge)');
  const cards = [...document.querySelectorAll('[data-comment-layer], [data-comments-layer], [data-md-cards]')].flatMap((host) => [...(host.shadowRoot?.querySelectorAll('[data-comment-card]') ?? [])]);
  return {
    rings: [...document.querySelectorAll('.ca-point-ring')].filter(shown).map(box),
    say: say && shown(say) ? { text: say.textContent, nodes: say.querySelectorAll('a, b, strong, code').length, ...box(say) } : null,
    edges: [...document.querySelectorAll('.ca-point-edge')].filter(shown).map((n) => ({ text: n.textContent, side: n.dataset.side, ...box(n) })),
    floats: [...[...document.querySelectorAll('.ca-chrome > :not(style)')].filter((n) => shown(n) && getComputedStyle(n).opacity !== '0'), ...cards].map((n) => ({ is: typeof n.className === 'string' && n.className.startsWith('cc-') ? n.className : 'card', ...box(n) })).filter((r) => r.right - r.left > 1 && r.bottom - r.top > 1),
    page: { left: 0, top: 0, right: innerWidth, bottom: innerHeight },
  };
})()`;

/** 页面里：「我在改这儿」的虚框、框上那一句、边上那几条。 */
const WORKED = `(() => {
  const all = (selector) => [...document.querySelectorAll(selector)].filter((n) => n.getClientRects().length > 0).map((n) => {
    const r = n.getBoundingClientRect();
    return { text: n.textContent, left: r.left, top: r.top, right: r.right, bottom: r.bottom };
  });
  return { rings: all('.ca-work-ring'), says: all('.ca-work-say:not(.ca-work-edge)'), edges: all('.ca-work-edge'), page: { right: innerWidth, bottom: innerHeight } };
})()`;
/** `outer` 把 `inner` 整个套在里面。 */
const holds = (outer, inner) => outer.left <= inner.left + 1 && outer.top <= inner.top + 1 && outer.right >= inner.right - 1 && outer.bottom >= inner.bottom - 1;

/** 页面里：助手刚改过、正闪着的那几圈各在哪（由路径算回页面坐标），还有画法。 */
const FLASHED = `(() => {
  const svgs = [...document.querySelectorAll('.wb-flash > svg')];
  return {
    boxes: svgs.flatMap((svg) => {
      const origin = svg.getBoundingClientRect();
      return (svg.firstElementChild.getAttribute('d').match(/M[^M]+/g) ?? []).map((part) => {
        const [, x, y, w, r, h] = /^M([-\\d.]+) ([-\\d.]+)h([-\\d.]+)a([\\d.]+) .*?v([-\\d.]+)/.exec(part).map(Number);
        return { left: origin.left + x - r, top: origin.top + y, right: origin.left + x + w + r, bottom: origin.top + y + h + r * 2 };
      });
    }),
    look: svgs.map((svg) => { const style = getComputedStyle(svg.firstElementChild); return { width: style.strokeWidth, stroke: style.stroke, fill: style.fill, press: style.pointerEvents, opacity: Number(getComputedStyle(svg).opacity) }; }),
  };
})()`;

/** 那句话和边上那几条在页面里、没压着浮着的东西。 */
function clearOf(seen, what) {
  for (const one of [seen.say, ...seen.edges].filter(Boolean)) {
    must(one.left >= -0.5 && one.top >= -0.5 && one.right <= seen.page.right + 0.5 && one.bottom <= seen.page.bottom + 0.5, `${what}：出了页面`, one);
    const under = seen.floats.find((float) => cross(float, one));
    must(!under, `${what}：压着外框或卡片`, { one, under });
  }
}

/** 还指着：话贴着，或者边上有一条。 */
const pointing = (seen) => seen.say !== null || seen.edges.length > 0;
/** 有一条批注的气泡开着。 */
const carded = (seen) => seen.floats.some((one) => one.is === 'card' || one.is.split(' ').includes('cc-near'));

/** Mac 收起、放回，和收着时底边正中那一条（连「展开」那一颗长出来的样子）、那一句各在哪。`press(选择器)` 点一下。 */
function corners({ ev, until, press }) {
  const tucked = () => ev(`document.querySelector('.ca-chrome .cc-bar').matches('.cc-tucked')`);
  const node = (selector) => ev(`(() => { const n = document.querySelector('.ca-chrome ${selector}'); if (!n?.getClientRects().length) return null; const r = n.getBoundingClientRect(); return { text: n.textContent, left: r.left, top: r.top, right: r.right, bottom: r.bottom }; })()`);
  return {
    tuck: async () => { await press('.ca-chrome [data-id="tuck"]'); await until('收着了', tucked); },
    // 收着的按格式记着，会带到后面的步骤：不管停在哪一步都放回来。
    restore: () => ev(`(() => { const { chrome } = window.__codaArtifacts; if (chrome.state.get().tucked) chrome.toggleTucked(); })()`),
    tucked,
    news: () => node('.cc-news'),
    strip: async () => [await node('.cc-strip'), await node('.cc-strip-pill'), await node('.cc-news')].filter(Boolean),
  };
}

// ---- 白板 ----

const BOARD = 'focus.board.json';
const OTHER = 'focus-other.board.json';
const ITEMS = [
  { type: 'note', id: 'n1', x: 0, y: 0, w: 220, h: 150, color: 'yellow', text: '缓冲层负责合并\n写回文件由它排队', tilt: 0 },
  { type: 'note', id: 'n2', x: 0, y: 260, w: 220, h: 150, color: 'green', text: '视图只画画面', tilt: 0 },
  { type: 'table', id: 'b1', x: 330, y: 0, w: 260, h: 120, color: 'blue', head: true, cols: { c1: { at: 1 }, c2: { at: 2 } }, rows: { r1: { at: 1, c1: '月份', c2: '收入' }, r2: { at: 2, c1: '三月', c2: '12 万' } } },
  { type: 'note', id: 'far', x: 3000, y: 60, w: 220, h: 150, color: 'blue', text: '远处的一张', tilt: 0 },
  { type: 'note', id: 'low', x: 40, y: 2400, w: 220, h: 150, color: 'pink', text: '下面的一张', tilt: 0 },
];

export async function focusBoardChecks(h) {
  const { until, sleep, cdp, IOS, key } = h;
  const { shot, settled, go, camera } = boardPages(h);
  const ui = toolHands(h);
  const { ev } = ui;
  const kind = IOS ? 'iphone' : 'mac';
  const MOD = process.platform === 'darwin' ? 4 : 2;
  const input = () => h.viewInput();
  let fileId = null;

  if (process.env.HARNESS_SCHEME) for (const target of new Set([h.page, input()])) await cdp.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: process.env.HARNESS_SCHEME }] }, target);

  const at = (id) => ev(`(() => { const r = document.querySelector('#root .wb-surface [data-wb-id="${id}"]')?.getBoundingClientRect(); return r ? { left: r.left, top: r.top, right: r.right, bottom: r.bottom } : null; })()`);
  const middle = (r) => ({ x: (r.left + r.right) / 2, y: (r.top + r.bottom) / 2 });
  const frames = () => ev('new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(() => done(true))))');
  /** 等画着的停稳（连着两次量出来一样）。 */
  const drawn = async () => {
    for (let last = '', tries = 0; tries < 60; tries += 1) {
      await sleep(150);
      const now = await ev(DRAWN);
      if (JSON.stringify(now) === last) return now;
      last = JSON.stringify(now);
    }
    throw new Error('画着的一直在动');
  };
  /** 滚轮把 `id` 的左上角挪到页面的 (x, y)。 */
  const put = async (id, x, y) => {
    for (let i = 0; i < 6; i += 1) {
      const now = await at(id);
      const [dx, dy] = [now.left - x, now.top - y];
      if (Math.abs(dx) < 2 && Math.abs(dy) < 2) break;
      await cdp.send('Input.dispatchMouseEvent', { type: 'mouseWheel', x: 200, y: 330, deltaX: dx, deltaY: dy }, input());
      await sleep(250);
    }
    await settled();
  };
  const point = async (ids, say) => {
    const answer = await h.tool('point', { file: BOARD, at: ids, ...(say === undefined ? {} : { say }) });
    must(ids.length === 0 || answer.shown === true, '模块说没亮', answer);
    return answer;
  };
  const ask = async () => (await h.tool('focus', {})).open.find((one) => one.file === BOARD);
  const nothing = async () => { const seen = await ev(DRAWN); return seen.rings.length === 0 && !seen.say && seen.edges.length === 0; };
  const rings = (count) => until(`画着 ${count} 个圈`, async () => (await ev(DRAWN)).rings.length === count);
  /** 圈在元素外面一圈 6 像素。 */
  const around = async (seen, ids) => {
    for (const id of ids) {
      const box = await at(id);
      must(seen.rings.some((ring) => ['left', 'top'].every((side) => Math.abs(box[side] - ring[side] - 6) < 1.5) && ['right', 'bottom'].every((side) => Math.abs(ring[side] - box[side] - 6) < 1.5)), `圈没套在 ${id} 外面`, { box, rings: seen.rings });
    }
  };
  const fresh = async () => {
    if (fileId === null) {
      await writeFile(join(h.WORKSPACE, BOARD), JSON.stringify({ format: 'open-artifacts-whiteboard', version: 1, title: '焦点', items: ITEMS }, null, 2));
      await go(BOARD);
      fileId = (await h.buffer.open({ session: h.SESSION, path: BOARD })).id;
      await key(')', 'Digit0', 48, 8); // 100%
      await settled();
    }
    for (let i = 0; i < 4; i += 1) await ui.escape();
    await point([]);
    for (const thread of (await h.comments.list(fileId)).threads) await h.comments.remove(fileId, thread.id);
    await h.buffer.write(fileId, ITEMS.map(({ id, type, ...data }) => ({ op: 'set', path: `elements/${id}`, data: { type, ...data } })), { actor: 'agent', session: h.SESSION });
    await until('干净了', nothing);
    await put('n1', IOS ? 60 : 180, 160);
  };
  const step = (id, label, run) => h.step(id, label, async () => {
    try {
      await fresh();
      return await run();
    } catch (error) {
      await shot(`没过-${id}-${kind}`);
      throw error;
    } finally {
      h.net.blocked = false;
      for (let i = 0; i < 3; i += 1) await ui.escape().catch(() => {});
    }
  });
  const pick = async (id) => h.mouseClick(middle(await at(id)));

  await step('focus-ask', '问：看着哪一片、选着哪样、打字时选中的哪几个字；页面没了焦点还是刚才选的', async () => {
    await pick('n1');
    const one = await until('问得到选中的', async () => { const now = await ask(); return idsIn(now?.selected)?.join() === 'n1' && now; });
    must(one.seeing.ids.includes('n1') && !one.seeing.ids.includes('far') && one.here === true && one.ago < 30, '眼前的不对', one);
    await put('n1', 100, 260);
    await until('挪了画面，说的那一片跟着变', async () => (await ask()).seeing.y !== one.seeing.y);
    await pick('n1');
    if (!(await ev(`Boolean(document.querySelector('#root .wb-edit'))`))) await key('Enter', 'Enter', 13);
    await until('在打字', () => ev(`Boolean(document.querySelector('#root .wb-edit'))`));
    await ev(`(() => { const node = document.createTreeWalker(document.querySelector('#root .wb-edit'), NodeFilter.SHOW_TEXT).nextNode(); getSelection().setBaseAndExtent(node, 0, node, 3); })()`);
    await until('问得到选中的字', async () => wordsIn((await ask()).selected) === '缓冲层').catch(async (error) => { throw new Error(`${error.message}：${JSON.stringify((await ask()).selected)}`); });
    // 人去别处打字：页面没了焦点，浏览器把选区清了。两种先后都有：iPhone 上先清掉、紧接着才失焦。
    await sleep(600);
    await ev(LEFT.cleared);
    try {
      await sleep(900);
      must(wordsIn((await ask()).selected) === '缓冲层', '先清掉、后失焦：忘了刚才选的', await ask());
      await ev(LEFT.back);
      await ev(`(() => { const node = document.createTreeWalker(document.querySelector('#root .wb-edit'), NodeFilter.SHOW_TEXT).nextNode(); getSelection().setBaseAndExtent(node, 0, node, 3); })()`);
      await sleep(900);
      await ev(LEFT.first);
      await sleep(900);
      must(wordsIn((await ask()).selected) === '缓冲层', '失焦以后忘了刚才选的', await ask());
    } finally {
      await ev(LEFT.back);
    }
    return JSON.stringify((await ask()).selected);
  });

  await step('focus-point', '指三处：看得见的两处各一圈，那句话贴着头一处、只当文字画；外面的一处写在边上，点了带过去；画面、选中都没动', async () => {
    await pick('n1');
    await until('贴身条出来', () => ui.has('.ca-chrome .cc-pop'));
    const before = await camera();
    await point(['n1', 'n2', 'far'], '是说**这张**？<b>');
    await rings(3);
    const seen = await drawn();
    await around(seen, ['n1', 'n2']);
    must(seen.say?.text === '是说**这张**？<b>' && seen.say.nodes === 0, '那句话不是原样的文字', seen.say);
    must(seen.edges.length === 1 && seen.edges[0].text === '还有 1 处 →' && seen.edges[0].side === 'right', '边上没说外面还有', seen.edges);
    clearOf(seen, '指着');
    must((await camera()) === before && (await ui.popIds()) !== null, '画面或选中动了', [before, await camera()]);
    await shot(`focus-point-${kind}`);
    await h.mouseClick(middle(seen.edges[0]));
    await settled();
    const there = await at('far');
    must(there.left > 0 && there.right < seen.page.right && there.top > 0, '点了边上没带过去', there);
    const then = await drawn();
    await around(then, ['far']);
    must(then.say !== null && then.edges.length === 1 && then.edges[0].side === 'left', '带过去以后没说另外两处在左边', then);
    clearOf(then, '带过去以后');
    // 两头都连着东西的箭头也套得上圈。
    await put('n1', IOS ? 60 : 180, 160);
    await h.buffer.write(fileId, [{ op: 'set', path: 'elements/line', data: { type: 'arrow', from: 'n1', to: 'n2' } }], { actor: 'agent', session: h.SESSION });
    await until('箭头画出来', () => at('line'));
    await point(['line'], '这一条呢？');
    await rings(1);
    await h.buffer.write(fileId, [{ op: 'delete', path: 'elements/line' }], { actor: 'agent', session: h.SESSION });
    return `${seen.edges[0].text}；${then.edges[0].text}`;
  });

  await step('focus-outside', '全在外面：话挪到那一边的边上，带箭头；点了带过去，话贴回那一处', async () => {
    await point(['low'], '最后一步在这');
    await until('边上有一条', async () => (await ev(DRAWN)).edges.length === 1);
    const seen = await drawn();
    must(seen.edges[0].text === '↓ 最后一步在这' && seen.say === null, '边上那句不对', seen);
    clearOf(seen, '全在外面');
    await shot(`focus-outside-${kind}`);
    await h.mouseClick(middle(seen.edges[0]));
    await settled();
    const then = await drawn();
    await around(then, ['low']);
    must(then.say?.text === '最后一步在这' && then.edges.length === 0, '带过去以后话没贴回来', then);
    return '↓ 点了就到';
  });

  await step('focus-typing', '打着字时来指：光标没动、画面没动、字没丢，那句话让开正打的那一张；打的字照样进去', async () => {
    await pick('n2');
    await key('Enter', 'Enter', 13);
    await until('在打字', () => ev(`Boolean(document.querySelector('#root .wb-edit'))`));
    await ev(`(() => { const node = document.createTreeWalker(document.querySelector('#root .wb-edit'), NodeFilter.SHOW_TEXT).nextNode(); getSelection().collapse(node, 2); })()`);
    const caret = () => ev(`(() => { const s = getSelection(); return s.focusNode?.data + '@' + s.focusOffset; })()`);
    await cdp.send('Input.insertText', { text: '甲' }, input());
    const [was, before] = [await caret(), await camera()];
    await point(['n1', 'b1'], '这两处我都改过');
    await rings(2);
    const seen = await drawn();
    clearOf(seen, '打着字');
    must((await caret()) === was && (await camera()) === before, '光标或画面动了', [was, await caret()]);
    must(!cross(seen.say, await at('n2')), '那句话压着正打的那一张', seen.say);
    await cdp.send('Input.insertText', { text: '乙' }, input());
    must((await caret()).startsWith('视图甲乙'), '字没接着进去', await caret());
    must((await ev(DRAWN)).rings.length === 2, '打字把指着的收掉了');
    await ui.escape();
    await until('存下了', async () => (await h.buffer.snapshot(fileId)).documents.find((doc) => doc.path === 'elements/n2').data.text.startsWith('视图甲乙'));
    return '光标、画面、字都在';
  });

  await step('focus-talking', '开着留话框、写了半句时来指：框还开着、半句还在、焦点没走，那句话不压着它', async () => {
    await pick('n1');
    await ui.pop('say');
    await until('留话框', () => h.deepHas('textarea'));
    await h.mouseClick(await h.deepCenter('textarea'));
    await cdp.send('Input.insertText', { text: '写了半句' }, input());
    const box = () => ev(`${h.DEEP}('textarea')[0]?.value ?? null`);
    const focused = () => ev(`(() => { let node = document.activeElement; while (node?.shadowRoot?.activeElement) node = node.shadowRoot.activeElement; return node?.tagName ?? null; })()`);
    await until('写进去了', async () => (await box()) === '写了半句');
    const before = await camera();
    await point(['n1', 'n2'], '是这张吗');
    await rings(2);
    const seen = await drawn();
    await shot(`focus-talking-${kind}`);
    must(seen.floats.some((one) => one.is === 'card' || one.is.includes('cc-near')), '没认出留话框', seen.floats);
    clearOf(seen, '开着留话框');
    must((await box()) === '写了半句' && (await focused()) === 'TEXTAREA' && (await camera()) === before, '话丢了、焦点走了或画面动了', [await box(), await focused()]);
    // 收干净：留着的半句会在 n1 旁边占一颗标记，挡住下一步的。
    await key('a', 'KeyA', 65, MOD, ['selectAll']);
    await key('Backspace', 'Backspace', 8);
    await until('半句清掉了', async () => (await box()) === '');
    return '半句还在';
  });

  await step('focus-dragging', '拖着一张时来指：拖照样跟手，圈跟着被指的走；放手以后改过的那一处收掉，别处还在', async () => {
    const from = middle(await at('n1'));
    const mouse = (type, x, y) => cdp.send('Input.dispatchMouseEvent', { type, x, y, button: 'left', buttons: type === 'mouseReleased' ? 0 : 1, clickCount: 1, pointerType: 'mouse' }, input());
    await mouse('mousePressed', from.x, from.y);
    for (let n = 1; n <= 4; n += 1) await mouse('mouseMoved', from.x + n * 8, from.y + n * 4);
    await frames();
    await point(['n2', 'b1'], '看这两张');
    await rings(2);
    for (let n = 5; n <= 10; n += 1) await mouse('mouseMoved', from.x + n * 8, from.y + n * 4);
    await frames();
    await until('元素跟到手上', async () => Math.abs(middle(await at('n1')).x - from.x - 80) < 12);
    // 正拖着的这一张也被指：拖着的时候就在写文件了，改过的这一处收掉，手上不断。
    await point(['n1', 'b1'], '是这张吗');
    for (let n = 11; n <= 16; n += 1) await mouse('mouseMoved', from.x + n * 8, from.y + n * 4);
    await until('照样跟手', async () => Math.abs(middle(await at('n1')).x - from.x - 128) < 12);
    await mouse('mouseReleased', from.x + 128, from.y + 64);
    await rings(1);
    await around(await drawn(), ['b1']);
    must(Math.abs(middle(await at('n1')).x - from.x - 128) < 12, '放手以后没停在手上');
    return '收掉的只有挪过的那一张';
  });

  await step('focus-tuning', '拖着滑杆看效果时来指：先不画，答着正套着哪个面板；收起效果就亮出来', async () => {
    const { thread, proposal } = (await h.tool('propose', { file: BOARD, at: 'n1', say: '拖一拖', title: '便签宽窄', controls: [{ id: 'w', kind: 'slider', label: '宽', min: 160, max: 320, step: 4, value: 220 }], compute: "(inputs) => [{ op: 'update', path: 'elements/n1', patch: { w: inputs.w } }]" }));
    await until('标记出来', async () => (await ev(`${h.DEEP}('[data-comment-pin="${thread}"]').length`)) > 0);
    await openTunePanel({ press: (selector) => h.clickDeep(selector), has: (selector) => h.deepHas(selector), until }, 'board', thread, proposal);
    await point(['n2'], '面板开着也看得见');
    await rings(1);
    await h.mouseClick(await h.deepCenter('.cds-tune-slider-track'));
    await until('套着效果时不画', nothing);
    const tried = await until('答着正看哪个面板', async () => { const now = await ask(); return now.trying === '便签宽窄' && now; });
    must(tried.version === undefined && tried.note === '正在试「便签宽窄」的效果，画面不是任何一版' && tried.seeing.ids.includes('n1'), '试着效果时答得不对', tried);
    const dark = await h.tool('point', { file: BOARD, at: ['n2'], say: '收起再看' });
    must(dark.shown === false && dark.views[0].trying === '便签宽窄' && dark.message.includes('正套着「便签宽窄」的效果'), '没照实说没亮', dark);
    await sleep(400);
    must(await nothing(), '套着效果时画出来了');
    await ui.escape();
    for (let i = 0; i < 3 && await ui.has('.ca-chrome [data-block="tune"]'); i += 1) await ui.escape();
    await until('收起效果就亮', async () => (await ev(DRAWN)).say?.text === '收起再看');
    await until('又说得出是第几版', async () => { const now = await ask(); return now.trying === undefined && now.note === undefined && now.version > 0; }); // 页面歇一下才报；没报到就指，回答的是没亮
    return JSON.stringify(tried);
  });

  await step('focus-put-away', '收掉：滚动、缩放、拖画面不算；Esc 先取消选中、再收它；点空白当场收，模块也记下', async () => {
    await pick('n1');
    await until('问得到选中的', async () => idsIn((await ask())?.selected)?.join() === 'n1');
    await point(['n1', 'n2'], '看这里');
    await rings(2);
    await cdp.send('Input.dispatchMouseEvent', { type: 'mouseWheel', x: 200, y: 400, deltaX: 20, deltaY: 30 }, input());
    await sleep(200);
    await cdp.send('Input.dispatchMouseEvent', { type: 'mouseWheel', x: 200, y: 400, deltaX: 0, deltaY: 10, modifiers: MOD }, input());
    await settled();
    must((await ev(DRAWN)).rings.length === 2, '滚动、缩放把它收掉了');
    await around(await drawn(), ['n1', 'n2']);
    await ui.escape();
    await sleep(200);
    must((await ev(DRAWN)).rings.length === 2, '头一下 Esc 该只取消选中');
    await until('选中没了', async () => (await ui.popIds()) === null);
    await ui.escape();
    await until('第二下 Esc 收掉', nothing);
    await put('n1', IOS ? 60 : 180, 160); // 上面滚过、缩过：整张挪回页面里再点
    await point(['n1'], '再看一次');
    await rings(1);
    await pick('n1');
    await sleep(300);
    must((await ev(DRAWN)).rings.length === 1, '点在被指的那一样上不该收');
    const box = await at('n1');
    await h.mouseClick({ x: box.right + 40, y: box.bottom + 40 });
    await until('点空白就收', nothing);
    await until('模块也收了', async () => (await h.files(`files/${fileId}/focus`)).point === null);
    return 'Esc 两下、点空白一下';
  });

  await step('focus-changed', '指着的哪一张被改了就收哪一张；换一批、收掉都跟着变', async () => {
    await point(['n1', 'n2', 'b1'], '三处');
    await rings(3);
    await h.buffer.write(fileId, [{ op: 'update', path: 'elements/n1', patch: { color: 'pink' } }], { actor: 'agent', session: h.SESSION });
    await rings(2);
    await around(await drawn(), ['n2', 'b1']);
    await h.buffer.write(fileId, [{ op: 'delete', path: 'elements/n2' }], { actor: 'agent', session: h.SESSION });
    await rings(1);
    await point(['n1'], '换到这张');
    await until('换了', async () => (await ev(DRAWN)).say?.text === '换到这张');
    await point([]);
    await until('助手收了', nothing);
    return '3 → 2 → 1 → 换一处 → 收';
  });

  await step('focus-old', '看旧版本时不画，问的时候说是旧版本；回到现在又亮，画面还在原处', async () => {
    await h.buffer.write(fileId, [{ op: 'update', path: 'elements/n2', patch: { text: '视图只画画面，不存' } }], { actor: 'agent', session: h.SESSION });
    await point(['n1'], '这一张');
    await rings(1);
    await ui.look((await ui.versions()).at(-1).n);
    await until('旧版本上不画', nothing);
    await until('答着在看旧版本', async () => (await ask()).old === true);
    await ui.back();
    await rings(1);
    await around(await drawn(), ['n1']);
    return '回来又亮';
  });

  await step('focus-offline', '断线时来指、断线时收掉：连上以后都对得上', async () => {
    h.net.blocked = true;
    h.net.drop();
    await sleep(300);
    const answer = await h.tool('point', { file: BOARD, at: ['n1'], say: '断线时指的' });
    h.net.blocked = false;
    await until('连上以后亮出来', async () => (await ev(DRAWN)).say?.text === '断线时指的', 30_000);
    h.net.blocked = true;
    h.net.drop();
    await sleep(200);
    await ui.escape();
    await until('当场收掉', nothing);
    h.net.blocked = false;
    await until('连上以后模块也收了', async () => (await h.files(`files/${fileId}/focus`)).point === null, 30_000);
    await sleep(500);
    must(await nothing(), '收掉的又亮了');
    return `断线时指：shown ${answer.shown}`;
  });

  await step('focus-flash', '助手刚改过的：外圈一道细的，只画眼前的，3.2 秒淡掉；不挡点按、不动选中；正指着的、手里拖着的让开；人改的、旧版本上不闪；减弱动态效果时到点直接没', async () => {
    const write = (writes, actor = 'agent') => h.buffer.write(fileId, writes, { actor, session: h.SESSION });
    const say = (id, text) => ({ op: 'update', path: `elements/${id}`, patch: { text } });
    const flashed = () => ev(FLASHED);
    let lit = false; // 上次闪完以后又亮过
    const calm = async () => { await until('闪完了', async () => (await flashed()).look.length === 0); lit = false; };
    /** 正闪着的正好是 `ids`，每一圈都在元素外面 4 像素。 */
    const flashing = async (ids) => {
      let last = null; // 最后一次画着、却没对上的样子
      await until(`闪着 ${ids}`, async () => {
        const { boxes, look } = await flashed();
        if (lit && look.length === 0) throw Object.assign(new Error('没对上就灭了'), { late: true });
        lit ||= look.length > 0;
        const places = await Promise.all(ids.map(at));
        const fits = (box, place) => ['left', 'top'].every((side) => Math.abs(place[side] - box[side] - 4) < 1.5) && ['right', 'bottom'].every((side) => Math.abs(box[side] - place[side] - 4) < 1.5);
        if (boxes.length === ids.length && places.every((place) => boxes.some((box) => fits(box, place)))) return true;
        if (boxes.length > 0) last = { boxes, places };
        return false;
      }).catch((error) => { throw Object.assign(new Error(`${error.message}：${JSON.stringify(last)}`), { late: error.late === true }); });
    };
    /** 圈只亮 3.2 秒：机器忙得一轮没走完就灭了的，再来一轮，至多三轮；画错了的每一轮都对不上，照样红。 */
    const inTime = async (run) => {
      for (let round = 1; ; round += 1) {
        await calm();
        try { await run(round); return await calm(); } catch (error) { if (!error.late || round === 3) throw error; }
      }
    };
    /** 半秒里一直没有新的一圈。 */
    const still = async (what) => { for (let n = 0; n < 5; n += 1) { await sleep(100); must((await flashed()).boxes.length === 0, `${what}也闪了`); } };
    await calm();

    // 一圈从画出来到拿掉有多久、最淡到多少，由页面自己记：从这里看着它算，机器一忙就少算了。
    const timing = () => ev(`(() => { const layer = document.querySelector('.wb-flash'); const seen = (window.__flashed = { low: 1 });
      const watch = new MutationObserver(() => { if (layer.children.length > 0) seen.from ??= performance.now(); else if (seen.from) { seen.to ??= performance.now(); watch.disconnect(); } }); watch.observe(layer, { childList: true });
      const tick = () => { const svg = layer.firstElementChild; if (svg) seen.low = Math.min(seen.low, Number(getComputedStyle(svg).opacity)); if (!seen.to) requestAnimationFrame(tick); }; tick(); })()`);
    const timed = () => until('这一圈拿掉了', () => ev('window.__flashed.to ? { low: window.__flashed.low, ms: window.__flashed.to - window.__flashed.from } : null'), 30_000);
    await timing();
    const [before, picked] = [await camera(), await ui.popIds()];
    await write([say('n1', '缓冲层先合并，再排队写回'), { op: 'update', path: 'elements/b1', patch: { color: 'green' } }, say('far', '远处也改了'), { op: 'set', path: 'elements/new', data: { type: 'note', x: 250, y: 260, w: 120, h: 100, color: 'orange', text: '新加的', tilt: 0 } }]);
    await flashing(['n1', 'b1', 'new']);
    const { look } = await flashed();
    must(look.length === 1 && look[0].width === '1.5px' && look[0].fill === 'none' && look[0].press === 'none' && look[0].opacity === 1, '画法不对', look);
    must((await camera()) === before && (await ui.popIds()) === picked, '画面或选中动了');
    await shot(`focus-flash-${kind}`);
    await pick('n1');
    await until('闪着的照样点得中', async () => (await ui.popIds()) !== null);
    await calm();
    const { ms: lasted } = await timed();
    must(lasted > 3100, '没闪够 3.2 秒', lasted); // 多久拿掉由单测管（假的钟）：这里机器一忙就拿得晚

    // 缩小了线还是一样粗，圈跟着元素。
    await inTime(async (round) => {
      await write([say('n1', `改一次 ${round}`), say('n2', `改一次 ${round}`)]);
      await cdp.send('Input.dispatchMouseEvent', { type: 'mouseWheel', x: 200, y: 330, deltaX: 0, deltaY: round % 2 ? 60 : -60, modifiers: MOD }, input());
      await flashing(['n1', 'n2']);
      must((await flashed()).look.every((one) => one.width === '1.5px'), '线跟着缩放变了');
    });
    await key(')', 'Digit0', 48, 8);
    await settled();
    await put('n1', IOS ? 60 : 180, 160);

    // 正指着的只画指着的圈，收掉了接着闪完。
    await inTime(async (round) => {
      await point([]);
      await write([say('n1', `改两次 ${round}`), say('n2', `改两次 ${round}`)]);
      await point(['n1'], '是这张吗？');
      await flashing(['n2']);
      await point([]);
      await flashing(['n1', 'n2']);
    });

    // 手里拖着的不闪，放下了也不补。
    const mouse = (type, x, y) => cdp.send('Input.dispatchMouseEvent', { type, x, y, button: 'left', buttons: type === 'mouseReleased' ? 0 : 1, clickCount: 1, pointerType: 'mouse' }, input());
    await inTime(async (round) => {
      const from = middle(await at('n2'));
      await mouse('mousePressed', from.x, from.y);
      try {
        for (let n = 1; n <= 5; n += 1) await mouse('mouseMoved', from.x + n * 6, from.y + n * 3);
        await frames();
        await write([say('n1', `改三次 ${round}`), { op: 'update', path: 'elements/n2', patch: { color: round % 2 ? 'pink' : 'orange' } }]);
        await flashing(['n1']);
      } finally {
        await mouse('mouseReleased', from.x + 30, from.y + 15);
      }
      await sleep(200);
      await flashing(['n1']);
    });

    // 人改的（别的窗口）、看着旧版本时改的都不闪。
    await write([say('n1', '人改的')], 'person');
    await until('人改的到了', () => ev(`document.querySelector('#root .wb-surface [data-wb-id="n1"]').textContent.includes('人改的')`));
    await still('人改的');
    await ui.look((await ui.versions()).at(-1).n);
    await write([say('n1', '看旧版本时改的')]);
    await still('看旧版本时');
    await ui.back();
    await still('回到现在');

    // 减弱动态效果：不淡，到点直接没。
    const media = (value) => Promise.all([...new Set([h.page, input()])].map((target) => cdp.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value }, { name: 'prefers-color-scheme', value: process.env.HARNESS_SCHEME ?? '' }] }, target)));
    await media('reduce');
    try {
      await calm();
      await timing();
      await write([say('n1', '最后一次')]);
      const seen = await timed();
      must(seen.low === 1 && seen.ms > 3100, '减弱动态效果时淡了，或没留够', seen);
    } finally {
      await media('');
    }
    return `${Math.round(lasted)} ms`;
  });

  await step('focus-flash-quiet', '不是正在发生的不闪：断线后补来的、换到别的白板时改的；正闪着就换走，那边同编号的元素不闪，回来也不接着闪', async () => {
    const say = (id, text) => h.buffer.write(id, [{ op: 'update', path: 'elements/n1', patch: { text } }], { actor: 'agent', session: h.SESSION });
    const words = (text) => until(`画着「${text}」`, () => ev(`document.querySelector('#root .wb-surface [data-wb-id="n1"]')?.textContent.includes(${JSON.stringify(text)}) === true`), 30_000);
    // 每一帧数一次，一闪而过的也漏不掉。
    await ev(`(() => { window.__marks = 0; const tick = () => { window.__marks += document.querySelectorAll('.wb-flash > svg').length; requestAnimationFrame(tick); }; tick(); })()`);
    const calm = async () => { await until('闪完了', () => ev(`document.querySelectorAll('.wb-flash > svg').length === 0`)); await ev('window.__marks = 0'); };
    const dark = async (what) => { await sleep(500); must((await ev('window.__marks')) === 0, `${what}也闪了`); };
    const flashes = () => until('正在改的闪', () => ev(`document.querySelectorAll('.wb-flash > svg').length > 0`));
    await calm();

    h.net.blocked = true;
    h.net.drop();
    await sleep(200);
    await say(fileId, '断线时改的');
    h.net.blocked = false;
    await words('断线时改的');
    await dark('断线后补来的');

    await say(fileId, '换走以前改的');
    await flashes();
    await writeFile(join(h.WORKSPACE, OTHER), JSON.stringify({ format: 'open-artifacts-whiteboard', version: 1, title: '另一块', items: [{ ...ITEMS[0], text: '另一块上的' }] }, null, 2));
    await go(OTHER);
    await words('另一块上的');
    must((await ev('window.__marks')) > 0, '换走以前闪的没数到（换白板时页面换新了，计数要重装）');
    await ev('window.__marks = 0');
    await dark('换过去以后，同编号的');
    await say(fileId, '离开时改的');
    await go(BOARD);
    await words('离开时改的');
    await dark('换回来以后');

    await say(fileId, '回来以后正在改的');
    await flashes();
    must(await ev(`new Promise((done) => setTimeout(() => done(window.__marks > 0), 200))`), '每一帧数的那个没数到');
    return '只闪了正在改的两次';
  });

  const alive = (what, count = 1) => ev(DRAWN).then((now) => must(now.rings.length === count, what, now));
  const flashes = async (what) => {
    await h.buffer.write(fileId, [{ op: 'update', path: 'elements/n2', patch: { text: what } }], { actor: 'agent', session: h.SESSION });
    await until(`${what}照样闪`, () => ev(`document.querySelectorAll('.wb-flash > svg').length > 0`));
  };
  const touching = { ev, touch: (type, touchPoints) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints }, input()) };
  if (!IOS) await step('focus-corners', '整套收着时来指：照常画，让开的四角底下当露着的算；边上那一条、那句话不压细条和「助手回了一句」；放回来又让开；收着时改了照样闪', async () => {
    const around4 = corners({ ev, until, press: async (selector) => h.mouseClick(await h.center(selector)) });
    try {
      await put('n1', 180, 60); // 上面只剩左上那一块的高
      await point(['n1'], '看这张');
      await rings(1);
      const say = async () => { const now = await drawn(); return now.say && { above: now.say.bottom < (await at('n1')).top, ...now.say }; };
      must((await say()).above === false, '左上、右上露着时，那句话该让到下面', await say());
      const before = await camera();
      await around4.tuck();
      await until('那句话用上了让开的地方', async () => (await say()).above, 4000);
      await alive('收起来把它收掉了');
      must((await camera()) === before, '收起来画面动了');
      await flashes('收着时改的');
      await shot('focus-corners-tucked');

      // 只在让开的那一截里露着：算看得见。
      const { top, bottom } = await at('n1');
      await put('n1', 180, 30 - (bottom - top));
      await until('让开的地方露着的算看得见', async () => (await ev(DRAWN)).edges.length === 0, 4000);
      await around4.restore(); // 对照：四角回来了，同一处就算看不见
      await until('压在四角底下算看不见', async () => (await ev(DRAWN)).edges[0]?.side === 'up', 4000);
      await around4.tuck();

      // 底下正中：细条、「展开」那一颗、「助手回了一句」都让开。
      const { width } = await ev('({ width: innerWidth })');
      await put('n1', Math.round(width / 2) - 150, 160); // low 的中间正对着细条
      const thread = await h.comments.create(fileId, { anchor: '#wb-b1', label: '表格', location: { ids: ['b1'] }, text: '这一张呢', session: h.SESSION });
      await sleep(1800); // 刚打开时的数不算新来的
      await point(['low'], '最后一步在这');
      const clear = async (what) => { const now = await drawn(); must(now.edges.length === 1 && now.edges[0].text === '↓ 最后一步在这', `${what}：边上那一条不对`, now); clearOf(now, what); const under = (await around4.strip()).find((one) => cross(one, now.edges[0])); must(!under, `${what}：边上那一条压着细条`, { under, edge: now.edges[0] }); return now; };
      const low = await clear('收着');
      must(low.edges[0].bottom > low.page.bottom - 80, '底边让开了，边上那一条没有落下来', low.edges[0]);
      await h.tool('reply', { file: BOARD, thread: thread.id, text: '就是它' });
      await until('细条变成那一句', async () => (await around4.news())?.text.includes('助手回了一句'), 6000);
      await clear('助手回了一句');
      await shot('focus-corners-news');
      await h.mouseClick(await h.center('.ca-chrome .cc-news'));
      await until('整套回来，开着那一条', async () => !(await around4.tucked()) && carded(await ev(DRAWN)));
      const back = await drawn();
      must(pointing(back), '点那一句把指着的收掉了', back);
      clearOf(back, '放回来，开着那一条');
    } finally {
      await around4.restore();
    }
    return '收着、来了一句、放回来，都在也都不压着';
  });
  else await step('focus-corners', '藏着的四角：点边上那一条带人过去不算人划的；划了藏着时点空处只放出四角，指着的还在，再点才收；点到别的东西照旧收；藏着时改了照样闪', async () => {
    /** 画布上一处没有东西的地方，离画着的也远。 */
    const blank = () => until('画布上一处空处', () => ev(`(() => { for (const fy of [0.45, 0.3, 0.6, 0.2, 0.7, 0.14, 0.8]) for (const fx of [0.5, 0.1, 0.9, 0.25, 0.75, 0.03, 0.97]) {
      const x = Math.round(innerWidth * fx), y = Math.round(innerHeight * fy), node = document.elementFromPoint(x, y);
      if (node?.closest('#root') && !node.closest('[data-wb-id], [data-wb-chrome], .ca-chrome, [data-ca-pointed]') && [...document.querySelectorAll('.ca-point-ring')].every((n) => { const r = n.getBoundingClientRect(); return x < r.left - 12 || x > r.right + 12 || y < r.top - 12 || y > r.bottom + 12; })) return { x, y }; } return null; })()`));
    const tapBlank = async () => { const { x, y } = await blank(); await fingerTap(touching, x, y); };
    const swipe = async () => { const { x, y } = await blank(); await drag(touching, x, y, -30, 0); await until('划了就藏', () => away(touching), 3000); await settled(); };
    const outside = async () => { const now = await until('边上有一条', async () => { const seen = await drawn(); return seen.edges.length === 1 && seen; }); return middle(now.edges[0]); };

    await point(['low'], '最后一步在这');
    let { x, y } = await outside();
    await fingerTap(touching, x, y);
    await settled();
    must(!(await away(touching)), '带人过去把四角藏起来了');
    await alive('带过去以后没了');

    await put('n1', 60, 160);
    await point(['n1'], '看这张');
    await rings(1);
    await swipe();
    await alive('划了一下把它收掉了');
    await flashes('藏着时改的');
    await tapBlank();
    await until('点空处放出四角', async () => !(await away(touching)), 3000);
    await sleep(700); // 白板 500 毫秒内的两下算双击，会开一个空文本框
    await alive('放出四角的那一下把指着的收掉了');
    await tapBlank();
    await until('露着时再点空处才收', nothing);
    await sleep(700); // 下面从同一处空白开始划，挨得近也算双击

    // 藏着时点边上那一条：带过去，四角还藏着。
    await put('n1', 60, 160);
    await point(['low'], '最后一步在这');
    await swipe();
    ({ x, y } = await outside());
    await fingerTap(touching, x, y);
    await settled();
    must(await away(touching), '点边上那一条把四角放出来了');
    await alive('藏着时带过去以后没了');

    // 点到别的东西：四角不出来，指着的照旧收。
    await put('n1', 60, 160);
    await point(['n1'], '看这张');
    await rings(1);
    if (!(await away(touching))) await swipe();
    await until('没有开着的打字框', () => ev(`(() => { let node = document.activeElement; while (node?.shadowRoot?.activeElement) node = node.shadowRoot.activeElement; return !node?.isContentEditable && !['TEXTAREA', 'INPUT'].includes(node?.tagName); })()`), 3000);
    const other = middle(await at('n2'));
    await fingerTap(touching, other.x, other.y);
    await until('点别的东西照旧收', nothing, 3000);
    must(await away(touching), '点别的东西把四角放出来了');
    await ui.escape();
    await tapBlank();
    await until('四角回来', async () => !(await away(touching)), 3000);
    return '带过去、放出来都不算；露着时点空处才收';
  });

  await step('focus-work', '在改这儿：虚框套住圈的两张、左上一句；近处新添的框进去；两句话不叠；整片在画面外时边上一条，点了带过去；这一轮结束框收掉', async () => {
    const worked = async () => {
      let last = '';
      for (let tries = 0; tries < 60; tries += 1) {
        await sleep(150);
        const now = await ev(WORKED);
        if (JSON.stringify(now) === last) return now;
        last = JSON.stringify(now);
      }
      throw new Error('画着的一直在动');
    };
    const answer = await h.tool('point', { file: BOARD, at: ['n1', 'n2'], work: true, say: '在整理这两张' });
    must(answer.framed === true && answer.shown === true, '模块说没圈上', answer);
    await until('虚框画出来', async () => (await ev(WORKED)).rings.length === 1);
    let seen = await worked();
    for (const id of ['n1', 'n2']) must(holds(seen.rings[0], await at(id)), `虚框没套住 ${id}`, seen);
    must(seen.says.length === 1 && seen.says[0].text === '在整理这两张' && seen.edges.length === 0, '那一句不对', seen);
    await h.buffer.write(fileId, [{ op: 'set', path: 'elements/n3', data: { type: 'note', x: 0, y: 440, w: 220, h: 100, color: 'blue', text: '刚添的一张', tilt: 0 } }], { actor: 'agent', session: h.SESSION });
    await until('新添的那张画出来', () => at('n3'));
    seen = await worked();
    must(holds(seen.rings[0], await at('n3')), '近处新添的没框进去', { ring: seen.rings[0], n3: await at('n3') });
    await point(['n1'], '先看这一张');
    await rings(1);
    const said = (await drawn()).say;
    seen = await worked();
    must(seen.says.length === 1 && said && !cross(seen.says[0], said), '两句话叠着', { work: seen.says, point: said });
    await shot(`focus-work-${kind}`);
    await point([]);
    await put('far', 60, 200);
    await until('整片在画面外时只剩边上一条', async () => { const now = await ev(WORKED); return now.rings.length === 0 && now.says.length === 0 && now.edges.length === 1; });
    seen = await worked();
    must(seen.edges[0].text === '← 在整理这两张' && seen.edges[0].left >= 0, '边上那一条不对', seen.edges);
    await h.mouseClick(middle(seen.edges[0]));
    await settled();
    await until('带过去以后框又画着', async () => (await ev(WORKED)).rings.length === 1);
    must(await at('n1') && (await at('n1')).right > 0, '没带到', await at('n1'));
    h.turns.end();
    await until('这一轮结束框收掉', async () => { const now = await ev(WORKED); return now.rings.length + now.says.length + now.edges.length === 0; });
    return seen.edges[0].text;
  });

  /** 这个台子的 iPhone 模式只改视口：要按手指的尺寸量时另开触屏（`pointer: coarse`），量完关掉。 */
  const finger = async (on) => {
    if (!IOS) return;
    await cdp.send('Emulation.setTouchEmulationEnabled', { enabled: on, maxTouchPoints: on ? 5 : 1 }, input());
    await until('指针换了', async () => (await ev(`matchMedia('(pointer: coarse)').matches`)) === on);
  };

  await step('focus-question', '想问你：图钉里是问号；点开一个答法就交给提问的会话，卡片照实说什么时候读到，答法不能再点', async () => {
    /** 卡片在影子树里：答法、「先记下」、送达那一行。 */
    const ASKED = `(() => {
      const all = (selector) => ${h.DEEP}(selector).filter((node) => node.getClientRects().length > 0);
      return {
        choices: all('[data-comment-choice]').map((node) => ({ text: node.textContent, off: node.disabled, on: node.getAttribute('aria-pressed') === 'true', h: node.getBoundingClientRect().height })),
        keep: all('[data-cds-part=keep]').length,
        status: all('[data-comment-status]').map((node) => node.textContent).join(),
      };
    })()`;
    await finger(true);
    const answer = await h.tool('point', { file: BOARD, at: ['n1'], say: '这一张还要留着吗？', choices: ['留着', '删掉', '改一改'] });
    must(typeof answer.thread === 'string', '没钉上', answer);
    await until('图钉里是问号', () => h.deepHas('[data-comment-pin] [data-ask-mark]'));
    await h.mouseClick(await h.deepCenter('[data-comment-pin]'));
    await until('答法出来', async () => (await ev(ASKED)).choices.length === 3);
    let card = await ev(ASKED);
    must(card.choices.every((one) => !one.off && !one.on && one.h >= (IOS ? 44 : 24)) && card.keep === 0, '答法点不了或太小，或还给了「先记下」', card);
    await shot(`focus-question-${kind}`);
    const before = h.told.length;
    await h.mouseClick(await h.deepCenter('[data-comment-choice]:nth-of-type(2)'));
    await until('交出去了', () => h.told.length === before + 1);
    const { session, text } = h.told.at(-1);
    const letter = await h.learnt(text, session, fileId);
    must(session === h.SESSION && text.includes('选了它给的：「删掉」') && letter.includes('给过的答法：「留着」「删掉」「改一改」'), '交的不对', letter);
    card = await until('卡片说了交给谁', async () => { const now = await ev(ASKED); return now.status.includes('已交给提问的会话') && now; });
    must(card.choices.every((one) => one.off) && card.choices.map((one) => one.on).join() === 'false,true,false', '答过以后答法还能点，或看不出点的哪个', card);
    must(!(await h.deepHas('[data-comment-pin] [data-ask-mark]')), '答过了图钉还是问号');
    await shot(`focus-answered-${kind}`);
    await finger(false);
    return card.status;
  });

  await step('focus-reply', '两句话点得开：就地起一句，上面是助手那句话；写着时那处被改了、圈没了，字还在、照发；再点同一句开原来那条', async () => {
    const SAYS = `[...document.querySelectorAll('button.ca-point-say:not(.ca-point-edge), button.ca-work-say:not(.ca-work-edge)')].filter((n) => n.getClientRects().length > 0).map((n) => {
      const r = n.getBoundingClientRect(); const after = getComputedStyle(n, '::after');
      return { work: n.className.startsWith('ca-work'), text: n.textContent, title: n.title, left: r.left, top: r.top, right: r.right, bottom: r.bottom, hit: r.height - 2 * (after.content === 'none' ? 0 : parseFloat(after.top)) };
    })`;
    const CARD = `(() => { const field = ${h.DEEP}('textarea').find((node) => node.getClientRects().length > 0); if (!field) return null; const r = field.closest('[data-comment-card]')?.getBoundingClientRect(); return { words: field.getRootNode().textContent, value: field.value, keep: ${h.DEEP}('[data-cds-part=keep]').length, box: r && { left: r.left, top: r.top, right: r.right, bottom: r.bottom }, host: [...(field.getRootNode().host?.attributes ?? [])].map((a) => a.name).join() }; })()`;
    const card = (name, holds) => until(name, async () => { const now = await ev(CARD); return now && holds(now) && now; });
    const said = async (work) => (await ev(SAYS)).find((one) => one.work === work);
    const send = async (words) => {
      const before = h.told.length;
      await cdp.send('Input.insertText', { text: words }, input());
      await h.mouseClick(await h.deepCenter('[data-cds-part=send]'));
      await until('发出去了', () => h.told.length === before + 1);
      return h.learnt(h.told.at(-1).text, h.told.at(-1).session, fileId);
    };
    await finger(true);
    await h.tool('point', { file: BOARD, at: ['n1'], work: true, say: '在整理这张' });
    await point(['n2'], '看看这张');
    await until('两句话都画出来', async () => (await ev(SAYS)).length === 2);
    await settled();
    const says = await ev(SAYS);
    must(says.every((one) => one.hit >= (IOS ? 44 : 24) && one.title === '回一句'), '那句话太小，或没说能回', says);
    await h.mouseClick(middle(await said(false)));
    const open = await card('输入框出来，上面是那句话', (now) => now.words.includes('「看看这张」') && now.words.includes('回给说这句话的会话'));
    must(open.keep === 0, '还给了「先记下」', open);
    await cdp.send('Input.insertText', { text: '这张先' }, input());
    await h.buffer.write(fileId, [{ op: 'update', path: 'elements/n2', patch: { text: '改过了' } }], { actor: 'agent', session: h.SESSION });
    await until('圈没了', async () => (await drawn()).rings.length === 0);
    await settled();
    await card('圈没了字还在', (now) => now.value === '这张先');
    await shot(`focus-reply-${kind}`);
    // 写着的时候那一张整个删了：框子和字都还在，照样发得出。
    await h.buffer.write(fileId, [{ op: 'delete', path: 'elements/n2' }], { actor: 'agent', session: h.SESSION });
    await until('那一张没了', async () => !(await at('n2')));
    await settled();
    await card('那一张删了框子还在', (now) => now.value === '这张先' && now.box);
    let letter = await send('留着');
    must(letter.includes('你在这里写过：“看看这张”') && letter.includes('这张先留着'), '信不对', letter);
    await ui.escape();

    // 眼睛关着时点开：标记回来；键盘走到那句话上按回车也开得出；虚框里不再套批注自己的框。
    await h.mouseClick(await h.deepCenter('.ca-chrome [aria-label="隐藏批注标记"]'));
    await until('标记藏起来了', () => h.deepHas('.ca-chrome [aria-label="显示批注标记"]'));
    await ev(`document.querySelector('button.ca-work-say').focus()`);
    for (const type of ['keyDown', 'keyUp']) await cdp.send('Input.dispatchKeyEvent', { type, key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, text: '\r' }, input());
    await card('虚框那一句也点得开', (now) => now.words.includes('「在整理这张」'));
    await until('标记回来了', () => h.deepHas('.ca-chrome [aria-label="隐藏批注标记"]'));
    await settled();
    must(!(await h.deepHas('[data-comment-target]')), '虚框里又套了一圈批注的框');
    must((await ev(`document.querySelector('button.ca-work-say').getAttribute('aria-label')`)) === '助手：在整理这张', '读屏念不出是谁');
    const [words, shown] = [await said(true), await ev(CARD)];
    must(shown.box && !cross(shown.box, words), '气泡盖住了那句话', { words, shown });
    await shot(`focus-reply-work-${kind}`);
    letter = await send('这张不用动');
    must(letter.includes('你在这里写过：“在整理这张”'), '信不对', letter);
    await ui.escape();
    const pins = await ev(`${h.DEEP}('[data-comment-pin]').length`);
    await h.mouseClick(middle(await said(true)));
    await card('再点同一句开原来那条', (now) => now.words.includes('这张不用动') && now.value === '' && !now.words.includes('「在整理这张」'));
    must((await ev(`${h.DEEP}('[data-comment-pin]').length`)) === pins, '多出一颗图钉');
    await ui.escape();
    h.turns.end();
    await until('框收掉', async () => (await ev(WORKED)).rings.length === 0);
    await finger(false);
    return '两句都点得开';
  });
  // 指到里面：便签里的几个字、表格一格、空地一点、一块。位置照模块接口的样子给（boardFormat.readPlace 读拆好的地址），直接交给焦点。
  const inside = (id, span) => ({ path: ['elements', id, 'text'], blocks: [span], v: null });
  const cell = { path: ['elements', 'b1', 'rows', 'r2', 'c2'], blocks: [], v: null };
  const bare = (block) => ({ path: [], blocks: [block], v: null });
  const LONG = '第一行写得很长好让它在便签里自己折成两三行来看清楚\n第二段接着写';
  const turned = { op: 'set', path: 'elements/turn', data: { type: 'note', x: 300, y: 200, w: 200, h: 200, color: 'yellow', text: LONG, tilt: 0, turn: 14 } };
  /** 照现在模块里的内容读出这几处，亮给人看。 */
  const spot = async (entries, say) => {
    // 先收掉上一处、等画面空了：下面认到的圈和底色一定是这一次的。
    h.focus.unpoint(fileId, h.SESSION);
    await until('上一处收掉了', async () => (await nothing()) && (await pointedNow()).words === '' && (await pointedNow()).typed === '');
    const { documents } = await h.buffer.snapshot(fileId, { checkDisk: true });
    const docs = new Map(documents.map((doc) => [doc.path, doc.data]));
    const spots = entries.map((entry) => boardFormat.readPlace([entry], docs));
    const views = h.focus.point(fileId, { session: h.SESSION, say: say ?? '是这处吗', spots });
    must(views.length > 0, '没有画面开着', views);
    return spots;
  };
  /** 画面上指着的：加了底色的字（每一行一个框）、打字框里加了底色的字、圈。 */
  const POINTED = `(() => {
    const box = (r) => ({ left: r.left, top: r.top, right: r.right, bottom: r.bottom });
    const spans = [...document.querySelectorAll('#root .wb-said[data-kind~="pointed"]')];
    return {
      words: spans.map((n) => n.textContent).join(''),
      rows: spans.flatMap((n) => [...n.getClientRects()].map(box)),
      tint: spans.map((n) => getComputedStyle(n).backgroundColor)[0] ?? null,
      typed: [...(CSS.highlights.get('wb-pointed') ?? [])].map(String).join(''),
      rings: [...document.querySelectorAll('.ca-point-ring')].filter((n) => n.getClientRects().length > 0).map((n) => box(n.getBoundingClientRect())),
    };
  })()`;
  const pointedNow = () => ev(POINTED);
  const cellAt = () => ev(`(() => { const r = document.querySelector('#root .wb-surface [data-wb-id="b1"] [data-wb-row="r2"][data-wb-col="c2"]').getBoundingClientRect(); return { left: r.left, top: r.top, right: r.right, bottom: r.bottom }; })()`);
  /** 白板坐标里的一块现在在页面哪里（n1 在 0,0，宽 220，没有歪）。 */
  const onScreen = async (x, y, w, h_) => {
    const n1 = await at('n1');
    const scale = (n1.right - n1.left) / 220;
    return { left: n1.left + x * scale, top: n1.top + y * scale, right: n1.left + (x + w) * scale, bottom: n1.top + (y + h_) * scale };
  };
  const ringed = (ring, box, what) => must(['left', 'top'].every((side) => Math.abs(box[side] - ring[side] - 6) < 2) && ['right', 'bottom'].every((side) => Math.abs(ring[side] - box[side] - 6) < 2), `${what}：圈的不是那一处`, { ring, box });
  /** 空地一点：圈的正中是那一点，和图片上的一点一样大（各往外 22，再加圈离它的 6）。 */
  const dotted = async (ring, x, y) => {
    const spotAt = await onScreen(x, y, 0, 0);
    const [cx, cy] = [(ring.left + ring.right) / 2, (ring.top + ring.bottom) / 2];
    must(Math.abs(cx - spotAt.left) < 2 && Math.abs(cy - spotAt.top) < 2 && Math.abs(ring.right - ring.left - 56) < 2, '点上的圈不对', { ring, spotAt });
  };
  /** 截图前等「助手刚改过」那几圈闪完，免得和指着的混在一起。 */
  const quiet = () => until('改动闪完了', () => ev(`!document.querySelector('.wb-flash > svg')`), 20_000);
  const look = async (name) => {
    await quiet();
    await shot(`${name}-${kind}`);
  };
  /** 点了边上那一条以后：那一条没了，圈整个在画面里（只对得上圈不算，画面外的也对得上）。 */
  const brought = () => until('带过去了，整个在画面里', async () => {
    const seen = await drawn();
    const [width, height] = await ev('[innerWidth, innerHeight]');
    return seen.edges.length === 0 && seen.rings.length === 1 && seen.rings.every((ring) => ring.left >= 0 && ring.top >= 0 && ring.right <= width && ring.bottom <= height);
  });
  const said = (words) => until(`字上加了底色：${words}`, async () => (await pointedNow()).words === words).catch(async (error) => { throw new Error(`${error.message}：${JSON.stringify(await pointedNow())}`); });

  await step('focus-spots', '指到里面：几个字加底色不套圈，歪着、折了行的照字走；一格、空地一点、一块圈在那一处；混着整样东西的只圈整样的', async () => {
    await h.buffer.write(fileId, [turned], { actor: 'agent', session: h.SESSION });
    await until('歪着的那张出来了', () => ev(`Boolean(document.querySelector('#root [data-wb-id="turn"]'))`));
    await spot([inside('n1', '5:10')]);
    await said('合并写回');
    let seen = await pointedNow();
    must(seen.rings.length === 0 && seen.tint !== 'rgba(0, 0, 0, 0)' && seen.rows.length >= 2, '几个字不该套圈，该跨两行', seen);
    const n1 = await at('n1');
    must(seen.rows.every((row) => row.left >= n1.left - 1 && row.right <= n1.right + 1 && row.top >= n1.top && row.bottom <= n1.bottom), '底色出了便签', { rows: seen.rows, n1 });
    must((await drawn()).say !== null, '那句话没出来');
    await look('spots-words');
    const from = 18;
    await spot([inside('turn', `${from}:${from + 14}`)]);
    await said(LONG.slice(from, from + 14).replace('\n', ''));
    seen = await pointedNow();
    must(seen.rings.length === 0 && new Set(seen.rows.map((row) => Math.round(row.top / 8))).size >= 2, '歪着的便签里跨行没分开框', seen.rows);
    await look('spots-turned');
    await spot([cell]);
    await rings(1);
    await drawn();
    seen = await pointedNow();
    must(seen.words === '', '指格子时还留着上一处的底色', seen.words);
    ringed(seen.rings[0], await cellAt(), '表格一格');
    await look('spots-cell');
    await spot([{ ...cell, blocks: ['0:2'] }]);
    await said('12');
    seen = await pointedNow();
    const box = await cellAt();
    must(seen.rings.length === 0 && seen.rows.every((row) => row.left >= box.left - 1 && row.right <= box.right + 1 && row.top >= box.top && row.bottom <= box.bottom), '格子里的几个字：套了圈，或底色出了格', { seen, box });
    await spot([bare('260,170')]);
    await rings(1);
    await drawn();
    await dotted((await pointedNow()).rings[0], 260, 170);
    await look('spots-point');
    await spot([bare('20,180,200,60')]);
    await rings(1);
    await drawn();
    ringed((await pointedNow()).rings[0], await onScreen(20, 180, 200, 60), '空地一块');
    await look('spots-area');
    // 盖着东西的一块（位置里带着那几样的编号）：还是圈这一块，不改圈那几样。
    const [over] = await spot([bare('100,40,300,60')]);
    must(over.location.ids.length >= 2, '这一块该盖着便签和表格', over.location);
    await rings(1);
    await drawn();
    ringed((await pointedNow()).rings[0], await onScreen(100, 40, 300, 60), '盖着东西的一块');
    await spot([inside('n2', '0:2'), { short: 'n1' }]);
    await said('视图');
    await rings(1);
    await drawn();
    await around(await drawn(), ['n1']);
    // 点在指着的字上不收，点别处收掉，底色跟着走。
    const word = (await pointedNow()).rows[0];
    await h.mouseClick(middle(word));
    await sleep(300);
    must((await pointedNow()).words === '视图', '点在指着的字上被收掉了');
    await ui.escape();
    await ui.escape();
    await until('收掉以后底色没了', async () => (await pointedNow()).words === '' && (await nothing()));
    return '几个字、歪着跨行的、一格、一点、一块、字和整样混着';
  });

  await step('focus-spots-reply', '指着的空地一块：点那句话就地回一句，批注落在这一块上', async () => {
    const [asked] = await spot([bare('20,180,200,60')], '这里放得下吗');
    await rings(1);
    await drawn();
    const say = await until('那句话能点', () => ev(`(() => { const r = [...document.querySelectorAll('button.ca-point-say:not(.ca-point-edge)')].find((n) => n.getClientRects().length > 0)?.getBoundingClientRect(); return r ? { left: r.left, top: r.top, right: r.right, bottom: r.bottom } : null; })()`));
    await h.mouseClick(middle(say));
    const card = () => ev(`(() => { const field = ${h.DEEP}('textarea').find((node) => node.getClientRects().length > 0); return field ? field.getRootNode().textContent : null; })()`);
    await until('输入框出来，上面是那句话', async () => (await card())?.includes('「这里放得下吗」'));
    await settled();
    await look('spots-reply');
    const before = h.told.length;
    await cdp.send('Input.insertText', { text: '放得下' }, input());
    await h.mouseClick(await h.deepCenter('[data-cds-part=send]'));
    await until('发出去了', () => h.told.length === before + 1);
    const letter = await h.learnt(h.told.at(-1).text, h.told.at(-1).session, fileId);
    must(letter.includes('你在这里写过：“这里放得下吗”') && letter.includes('放得下'), '信不对', letter);
    const { threads } = await h.comments.list(fileId);
    const made = threads.find((thread) => thread.messages.some((one) => one.text === '放得下'));
    const { x, y, w, h: high } = made?.location ?? {};
    must(made?.anchor === asked.anchor && [x, y, w, high].join() === '20,180,200,60', '批注没落在这一块上', made ? { anchor: made.anchor, location: made.location } : threads.map((one) => one.anchor));
    await ui.escape();
    return '回得出，批注落在这一块上';
  });

  await step('focus-spots-far', '画面外的字和空地：写在边上，点了带过去；缩放换了还套在原处', async () => {
    await spot([inside('far', '0:2')]);
    const edge = await until('边上说在外面', async () => (await drawn()).edges[0]);
    must(edge.side === 'right', '方向不对', edge);
    // 前一步弹在右下角的提示可能正盖着边上这一颗：等它自己收了再点。
    await until('提示条都收了', async () => (await ev(`${h.DEEP}('[data-toast]').filter((node) => node.getClientRects().length > 0).length`)) === 0);
    await h.mouseClick(middle(edge));
    await settled();
    await until('带过去了', async () => (await drawn()).edges.length === 0);
    await drawn();
    let seen = await pointedNow();
    must(seen.words === '远处' && seen.rows[0].left > 0 && seen.rows[0].right < (await ev('innerWidth')), '带过去以后看不到那几个字', seen);
    await put('n1', IOS ? 60 : 180, 160);
    await spot([bare('2600,900,200,120')]);
    const away = await until('空地那一块写在边上', async () => (await drawn()).edges[0]);
    await h.mouseClick(middle(away));
    await settled();
    await brought();
    ringed((await pointedNow()).rings[0], await onScreen(2600, 900, 200, 120), '带过去的空地');
    const width = async () => { const box = await at('n1'); return box.right - box.left; };
    const full = await width();
    for (let i = 0; i < 2; i += 1) await key('-', 'Minus', 189, MOD);
    await settled();
    must((await width()) < full * 0.9, '缩放没变', [full, await width()]);
    await drawn();
    ringed((await pointedNow()).rings[0], await onScreen(2600, 900, 200, 120), '缩小以后');
    await put('n1', IOS ? 60 : 180, 160);
    await spot([inside('n1', '0:3')]);
    await said('缓冲层');
    const rows = (await pointedNow()).rows;
    const n1 = await at('n1');
    must(rows.every((row) => row.left >= n1.left - 1 && row.right <= n1.right + 1 && row.top >= n1.top && row.bottom <= n1.bottom), '缩小以后底色出了便签', { rows, n1 });
    await look('spots-small');
    for (let i = 0; i < 2; i += 1) await key('=', 'Equal', 187, MOD);
    await settled();
    await until('放大回来，底色还套在那几个字上', async () => {
      const [now, box] = [(await pointedNow()).rows, await at('n1')];
      return now.length > 0 && now.every((row) => row.left >= box.left - 1 && row.right <= box.right + 1 && row.top >= box.top && row.bottom <= box.bottom);
    });
    return '边上带过去、缩放后仍在原处';
  });

  await step('focus-spots-tool', '助手用 point 指：空地一块、格子里几个字、四样删了第二样只指第四样，亮的都在原处', async () => {
    const answered = async (at, say) => {
      h.focus.unpoint(fileId, h.SESSION);
      await until('上一处收掉了', async () => (await nothing()) && (await pointedNow()).words === '');
      return h.tool('point', { file: BOARD, at, say });
    };
    const lit = async (at, say) => {
      const answer = await answered(at, say);
      must(answer.shown === true, '没亮', answer);
      return answer;
    };
    await put('n1', IOS ? 60 : 180, 160);
    await lit([[20, 180, 200, 60]], '这一块');
    await rings(1);
    await drawn();
    ringed((await pointedNow()).rings[0], await onScreen(20, 180, 200, 60), '空地一块');
    await lit([`${BOARD}#elements/b1/rows/r2/c2[0:2]「12」`], '这个数');
    await said('12');
    const [seen, box] = [await pointedNow(), await cellAt()];
    must(seen.rings.length === 0 && seen.rows.every((row) => row.left >= box.left - 1 && row.right <= box.right + 1 && row.top >= box.top && row.bottom <= box.bottom), '格子里的几个字：套了圈，或底色出了格', { seen, box });
    // 四样一起说一句，删掉第二样：第四样在画面外，只指它。
    const places = [[0, 440], [260, 440], [520, 440], [2600, 1400]];
    const ids = places.map((_, n) => `q${n + 1}`);
    await h.buffer.write(fileId, places.map(([x, y], n) => ({ op: 'set', path: `elements/q${n + 1}`, data: { type: 'note', x, y, w: 200, h: 120, color: 'blue', text: `第${n + 1}处待定`, tilt: 0 } })), { actor: 'agent', session: h.SESSION });
    const { documents } = await h.buffer.snapshot(fileId, { checkDisk: true });
    const asked = boardFormat.readPlace(ids.map((short) => ({ short })), new Map(documents.map((doc) => [doc.path, doc.data])));
    const thread = await h.comments.create(fileId, { ...asked, text: '这四处都是待定', session: h.SESSION });
    await h.buffer.write(fileId, [{ op: 'delete', path: 'elements/q2' }], { actor: 'agent', session: h.SESSION });
    const gone = await answered([`${thread.id}:2`], '第二处');
    must(gone.shown === false && (await nothing()), '删掉的那一处不该亮', gone);
    const answer = await lit([`${thread.id}:4`], '第四处');
    must(answer.places.length === 1 && answer.places[0].at.includes('elements/q4'), '回的不是第四处', answer.places);
    const away = await until('第四处写在边上', async () => (await drawn()).edges[0]);
    await h.mouseClick(middle(away));
    await settled();
    await brought();
    await around(await drawn(), ['q4']);
    await look('spots-fourth');
    await h.buffer.write(fileId, ['q1', 'q3', 'q4'].map((id) => ({ op: 'delete', path: `elements/${id}` })), { actor: 'agent', session: h.SESSION });
    await put('n1', IOS ? 60 : 180, 160);
    return '三样都走了真工具';
  });

  await step('focus-spots-typing', '人正打字、字还没存：再指一次，底色落在原来那几个字上，接着打也跟着走', async () => {
    await pick('n1');
    if (!(await ev(`Boolean(document.querySelector('#root .wb-edit'))`))) await key('Enter', 'Enter', 13);
    await until('在打字', () => ev(`Boolean(document.querySelector('#root .wb-edit'))`));
    const home = () => ev(`(() => { const walker = document.createTreeWalker(document.querySelector('#root .wb-edit'), NodeFilter.SHOW_TEXT); getSelection().collapse(walker.nextNode(), 0); })()`);
    const stored = async () => (await h.buffer.snapshot(fileId)).documents.find((doc) => doc.path === 'elements/n1').data.text;
    h.net.holdWrite = true;
    try {
      await home();
      await cdp.send('Input.insertText', { text: '注意：' }, input());
      await until('这一笔压住了', () => h.net.heldWrites.length > 0);
      must((await stored()).startsWith('缓冲层'), '压着的字不该进模块', await stored());
      // 模块照它那份（没有「注意：」）给位置，页面自己挪。
      await spot([inside('n1', '5:7')]);
      await until('打字框里加了底色', async () => (await pointedNow()).typed === '合并');
      await home();
      await cdp.send('Input.insertText', { text: '另外' }, input());
      await sleep(300);
      must((await pointedNow()).typed === '合并', '接着打字，底色没跟着走', await pointedNow());
      await drawn();
      await look('spots-typing');
    } finally {
      h.net.holdWrite = false;
      h.net.releaseWrites();
    }
    await until('字交上了', async () => (await stored()).startsWith('另外注意：'), 30_000);
    return '没存时照旧亮在「合并」上';
  });

  await step('focus-empty', '空白板上圈了一片：起步提示收掉，框收了再回来；别的会话的框也算', async () => {
    const BLANK = 'focus-blank.board.json';
    await writeFile(join(h.WORKSPACE, BLANK), JSON.stringify({ format: 'open-artifacts-whiteboard', version: 1, title: '空的', items: [] }));
    await go(BLANK);
    const up = () => ev(`document.querySelectorAll('.wb-empty-tip[data-up]').length`);
    const rings = async () => (await ev(WORKED)).rings.length;
    await until('起步提示出来', async () => (await up()) === 1);
    for (const [who, session] of [['自己', h.SESSION], ['别的会话', h.OTHER]]) {
      await h.tool('point', { file: BLANK, at: [0, 0, 600, 400], work: true, say: '这里放流程图' }, session);
      await until(`${who}的虚框画出来`, async () => (await rings()) === 1);
      await until(`${who}圈着时起步提示收掉`, async () => (await ev(`document.querySelectorAll('.wb-empty-tip').length`)) === 0);
      await h.tool('point', { file: BLANK, at: [], work: true }, session);
      await until(`${who}收了框，提示回来`, async () => (await rings()) === 0 && (await up()) === 1);
    }
    return '自己的、别的会话的都收得掉、回得来';
  });
  // 后面的步骤接着用示例白板。
  await go('sample.board.json');
}

// ---- 文档 ----

const SECTIONS = Array.from({ length: 12 }, (_, n) => `## 第 ${n + 1} 节\n\n${['写回文件由缓冲层排队。', '出错时先回滚，再告诉值班的人，由当天值班的人决定要不要重放。', '视图只画画面，不存东西。', '每次发布前核对清单，少一项都不发。'].map((line) => `${line}（${n + 1}）`).join('\n\n')}`).join('\n\n');
const DOC = `# 值守手册\n\n先读这一段。\n\n${SECTIONS}\n`;

/** 回答 [编号, 标题, 做什么] 的清单；`t` 是 harness-markdown.mjs 的那套工具。 */
export function focusTextChecks(t) {
  const { ev, until, sleep, IOS, open, mode, caret, pick, shot, frame, agent, artifact, artifactAs, net, viewVersion, reviewing, remark, say, write, ALL, text, turns } = t;
  const drawn = async () => {
    for (let last = '', tries = 0; tries < 60; tries += 1) {
      await sleep(150);
      const now = await ev(DRAWN);
      if (JSON.stringify(now) === last) return now;
      last = JSON.stringify(now);
    }
    throw new Error('画着的一直在动');
  };
  /** 亮着的是哪几段字：编辑里是装饰，预览里是高亮。 */
  const lit = () => ev(`(() => {
    if (document.querySelector('.md-source').hidden) return [...(CSS.highlights.get('md-pointed') ?? [])].map(String);
    return [...document.querySelectorAll('.md-source > .cm-editor .md-pointed')].map((node) => node.textContent);
  })()`);
  const litIs = (words) => until(`亮着 ${JSON.stringify(words)}`, async () => JSON.stringify(await lit()) === JSON.stringify(words) || Promise.reject(new Error(JSON.stringify(await lit()))));
  const nothing = async () => { const seen = await ev(DRAWN); return !seen.say && seen.edges.length === 0 && (await lit()).length === 0; };
  const point = async (file, at, words, from = artifact) => {
    const answer = await from('point', { file, at, ...(words === undefined ? {} : { say: words }) });
    must(answer.shown === true || [at].flat().length === 0, '模块说没亮', answer);
    return answer;
  };
  const ask = async (file) => (await artifact('focus', {})).open.find((one) => one.file === file);
  const scrolled = () => ev(`[...document.querySelectorAll('.md-source .cm-scroller, .md-preview')].find((node) => node.getClientRects().length > 0).scrollTop`);
  const press = async (box) => frame().click((box.left + box.right) / 2, (box.top + box.bottom) / 2);
  const kind = IOS ? 'iphone' : 'mac';
  /** 指到眼前这几处：头两节里的。 */
  const NEAR = ['写回文件由缓冲层排队。（1）', '由当天值班的人决定要不要重放。（1）'];

  return [
    ['focus-ask', '问：露着第几行到第几行、在哪一节、选着哪段字；失焦以后还是刚才选的', async () => {
      const name = await open(DOC, { shown: null });
      await pick('由当天值班的人决定');
      const one = await until('问得到选中的', async () => { const now = await ask(name); return wordsIn(now?.selected) === '由当天值班的人决定' && now; });
      must(one.seeing.from <= 2 && one.seeing.to > 8 && one.seeing.to < 40 && said(one.selected.places[0]).line === 9, '行号不对', one);
      await mode('预览');
      await pick('先读这一段', '.md-preview .md-body');
      await until('预览里选的也问得到', async () => wordsIn((await ask(name)).selected) === '先读这一段');
      const there = await ask(name);
      try {
        for (const how of ['cleared', 'first']) {
          await sleep(600);
          await ev(LEFT[how]);
          await sleep(900);
          must(wordsIn((await ask(name)).selected) === '先读这一段', `失焦以后忘了刚才选的（${how}）`, await ask(name));
          await ev(LEFT.back);
          if (how === 'first') continue;
          await pick('先读这一段', '.md-preview .md-body');
          await until('又选上了', async () => wordsIn((await ask(name)).selected) === '先读这一段');
        }
      } finally {
        await ev(LEFT.back);
      }
      await ev(`document.querySelector('.md-preview').scrollTop = 900`);
      await until('滚下去跟着变', async () => (await ask(name)).seeing.from > there.seeing.from + 10);
      return JSON.stringify(await ask(name));
    }],
    ['focus-point', '指三处：字上紫底加线，那句话只当文字画；外面的写在边上，点了带过去；编辑、预览都一样', async () => {
      const name = await open(DOC, { shown: null });
      const said = [];
      for (const [how, side] of [['编辑', '.cm-scroller'], ['预览', '.md-preview']]) {
        await mode(how);
        await ev(`document.querySelector('${side}').scrollTop = 0`);
        await sleep(200);
        const at = await scrolled();
        await point(name, [...NEAR, '视图只画画面，不存东西。（9）'], '是说**这段**？<b>');
        if (how === '编辑') await litIs(NEAR); // 没画出来的那一处还没有节点
        else await litIs([...NEAR, '视图只画画面，不存东西。（9）']);
        const seen = await drawn();
        must(seen.say?.text === '是说**这段**？<b>' && seen.say.nodes === 0, '那句话不是原样的文字', seen.say);
        must(seen.edges.length === 1 && seen.edges[0].text === '↓ 还有 1 处', '边上没说外面还有', seen.edges);
        must(seen.rings.length === 0, '文档里不该有圈');
        clearOf(seen, how);
        must((await scrolled()) === at, '正文滚了');
        await shot(`focus-point-${how === '编辑' ? 'edit' : 'preview'}`);
        await press(seen.edges[0]);
        await until('带过去了', async () => (await scrolled()) > at + 200);
        const then = await drawn();
        must(then.edges.length === 1 && then.edges[0].text === '↑ 还有 2 处' && then.say !== null, '带过去以后边上不对', then);
        clearOf(then, `${how}带过去以后`);
        said.push(how);
      }
      // 换看法：亮着的跟过去。
      await mode('编辑');
      await until('编辑里也亮着', async () => (await lit()).includes('视图只画画面，不存东西。（9）'));
      return said.join('、');
    }],
    ['focus-outside', '全在外面：话挪到边上带箭头，点了到那儿', async () => {
      const name = await open(DOC, { editing: false, shown: null });
      await point(name, '每次发布前核对清单，少一项都不发。（11）', '改了这一条');
      const seen = await until('边上有一条', async () => { const now = await drawn(); return now.edges.length === 1 && now; });
      must(seen.edges[0].text === '↓ 改了这一条' && seen.say === null, '边上那句不对', seen);
      clearOf(seen, '全在外面');
      await shot('focus-outside');
      await press(seen.edges[0]);
      const then = await until('话贴回去', async () => { const now = await drawn(); return now.say?.text === '改了这一条' && now; });
      must(then.edges.length === 0, '边上还在', then.edges);
      return '↓ 点了就到';
    }],
    ['focus-typing', '打着字、组着字时来指：光标没动、正文没滚、字没丢；上面插了行，亮着的跟着走', async () => {
      const name = await open(DOC, { shown: null });
      await caret('先读这一段');
      await frame().type('甲');
      const where = () => ev(`(() => { const s = getSelection(); return s.focusNode.data + '@' + s.focusOffset; })()`);
      const [was, top] = [await where(), await scrolled()];
      await point(name, NEAR, '这两处我改过');
      await litIs(NEAR);
      const seen = await drawn();
      clearOf(seen, '打着字');
      must((await where()) === was && (await scrolled()) === top, '光标或正文动了', [was, await where()]);
      await frame().type('乙\n丙');
      await litIs(NEAR);
      must((await where()).startsWith('丙'), '字没接着进去', await where());
      await point(name, []);
      await until('收了', nothing);
      // 组着字：字先不标，上屏再标，组的字一个不少。
      await frame().compose('ding');
      await point(name, [NEAR[0]], '组字时指的');
      await until('话先出来', async () => (await ev(DRAWN)).say?.text === '组字时指的');
      await frame().compose('dingding');
      await frame().insert('定');
      await litIs([NEAR[0]]);
      await until('字都存下了', async () => (await t.onDisk(name)).includes('先读这一段甲乙\n丙定。'));
      return '光标、正文、组着的字都在';
    }],
    ['focus-talking', '开着留话框、写了半句时来指：框还开着、半句还在、焦点没走，那句话不压着它', async () => {
      const name = await open(DOC, { shown: null });
      await pick('先读这一段');
      await say();
      await write('写了半句');
      const box = () => ev(`(() => { const node = ${ALL}('textarea')[0]; return node ? [node.value, node.getRootNode().activeElement === node] : null; })()`);
      await point(name, NEAR, '是这段吗');
      await until('话出来', async () => (await ev(DRAWN)).say !== null || (await ev(DRAWN)).edges.length > 0);
      const seen = await drawn();
      clearOf(seen, '开着留话框');
      must(JSON.stringify(await box()) === '["写了半句",true]', '半句丢了或焦点走了', await box());
      await shot('focus-talking');
      await frame().key('Escape');
      await frame().key('Escape');
      return '半句还在';
    }],
    ['focus-tuning', '拖着滑杆看效果时来指：先不画，答着正套着哪个面板；收起效果就亮', async () => {
      const name = await open(DOC, { shown: null });
      const thread = await remark('先读这一段', '短一点');
      await artifact('propose', { file: name, thread, say: '给你一块', title: '长短', controls: [{ id: 'n', kind: 'slider', label: '详略', min: 0, max: 10, step: 1, value: 0 }], compute: "(inputs, artifact, kit) => inputs.n > 0 ? kit.replace('先读这一段。', '先读'.repeat(inputs.n) + '。') : []" });
      await openTunePanel({ press: (selector) => t.click(selector), has: async (selector) => (await t.each(selector)).length > 0, until }, 'markdown', thread);
      await point(name, [NEAR[0]], '面板开着也看得见');
      await litIs([NEAR[0]]);
      await t.click('.cds-tune-slider-track');
      await until('套着效果', () => ev(`Boolean([...document.querySelectorAll('.md-effect')].find((one) => !one.hidden && one.getClientRects().length))`));
      await until('不画了', async () => { const now = await ev(DRAWN); return !now.say && now.edges.length === 0; });
      const tried = await until('答着正看哪个面板', async () => { const now = await ask(name); return now.trying === '长短' && now; });
      must(tried.note === '正在试「长短」的效果，画面不是任何一版' && ['version', 'seeing', 'selected'].every((key) => tried[key] === undefined), '试着效果时答得不对', tried);
      const dark = await artifact('point', { file: name, at: [NEAR[1]], say: '收起再看' });
      must(dark.shown === false && dark.message.includes('正套着「长短」的效果'), '没照实说没亮', dark);
      await sleep(400);
      must((await ev(DRAWN)).say === null, '套着效果时画出来了');
      for (let i = 0; i < 3 && (await ev(DRAWN)).say === null; i += 1) { await frame().key('Escape'); await sleep(300); }
      await until('收起效果就亮', async () => { const now = await ev(DRAWN); return now.say?.text === '收起再看' || now.edges.some((one) => one.text.includes('收起再看')); });
      await until('又说得出看着哪', async () => { const now = await ask(name); return now.trying === undefined && now.version > 0 && now.seeing; });
      return JSON.stringify(tried);
    }],
    ['focus-put-away', '收掉：滚动、打字不算；Esc 收、点别处收，点在亮着的字上不收；模块也记下', async () => {
      const name = await open(DOC, { editing: false, shown: null });
      await point(name, NEAR, '看这里');
      await until('亮了', async () => (await ev(DRAWN)).say !== null);
      await ev(`document.querySelector('.md-preview').scrollTop = 60`);
      await sleep(300);
      must((await ev(DRAWN)).say !== null, '滚动把它收掉了');
      await frame().key('Escape');
      await until('Esc 收掉', nothing);
      await point(name, NEAR, '再看一次');
      await until('又亮了', async () => (await ev(DRAWN)).say !== null);
      const on = await ev(`(() => { const r = [...CSS.highlights.get('md-pointed')][0].getClientRects()[0]; return { left: r.left, top: r.top, right: r.right, bottom: r.bottom }; })()`);
      await press(on);
      await sleep(300);
      must((await lit()).length === 2, '点在亮着的字上不该收');
      const other = await ev(`(() => { const r = [...document.querySelectorAll('.md-preview h2')][1].getBoundingClientRect(); return { left: r.left, top: r.top, right: r.left + 60, bottom: r.bottom }; })()`);
      await press(other);
      await until('点别处就收', nothing);
      const { id } = await t.buffer.open({ session: t.SESSION, path: name });
      await until('模块也收了', async () => (await artifact('focus', {})).open.length > 0 && !(await t.pointed(id)));
      await pick('先读这一段', '.md-preview .md-body');
      await until('问得到选中的', async () => wordsIn((await ask(name)).selected) === '先读这一段');
      return 'Esc 一下、点别处一下';
    }],
    ['focus-changed', '指着的哪一处被改了就收哪一处；两个会话都在指：只亮后来的，前面写会话名', async () => {
      const name = await open(DOC, { shown: null });
      await point(name, NEAR, '两处');
      await litIs(NEAR);
      await agent(name, NEAR[0], '写回文件由队列排着。（1）');
      await litIs([NEAR[1]]);
      await point(name, NEAR[1], '另一个会话说的', artifactAs(t.SIBLING));
      await until('写着谁指的', async () => (await ev(DRAWN)).say?.text === '「另一个会话」另一个会话说的').catch(async (error) => { throw new Error(`${error.message}：${JSON.stringify((await ev(DRAWN)).say)}`); });
      await artifact('point', { file: name, at: [] }); // 不是自己指的，收不掉
      await sleep(400);
      must((await lit()).length === 1, '收掉了别的会话指的');
      await artifactAs(t.SIBLING)('point', { file: name, at: [] });
      await until('它自己收得掉', nothing);
      return '2 → 1 → 换会话 → 收';
    }],
    ['focus-old', '看旧版本时不画，问的时候说是旧版本；回到现在又亮', async () => {
      const name = await open(DOC, { shown: null });
      await agent(name, '先读这一段。', '先读这一段，再动手。');
      await point(name, NEAR, '这两段');
      await litIs(NEAR);
      await viewVersion(-1);
      await until('旧版本上不画', async () => { const now = await ev(DRAWN); return !now.say && now.edges.length === 0; });
      await until('答着在看旧版本', async () => (await ask(name)).old === true);
      await reviewing('leave');
      await until('回来又亮', async () => (await ev(DRAWN)).say?.text === '这两段');
      await litIs(NEAR);
      return '回来又亮';
    }],
    ['focus-offline', '断线时来指、断线时收掉：连上以后都对得上；字比指的晚到，到了就亮', async () => {
      const name = await open(DOC, { shown: null });
      const cut = async () => { net.offline = true; for (const stream of net.streams) stream.destroy(); await sleep(200); };
      await cut();
      await agent(name, '先读这一段。', '先读这一段，再动手。');
      await artifact('point', { file: name, at: ['再动手'], say: '断线时指的' });
      net.offline = false;
      await until('连上以后亮出来', async () => (await ev(DRAWN)).say?.text === '断线时指的', 30_000);
      await litIs(['再动手']);
      await cut();
      await frame().key('Escape');
      await until('当场收掉', nothing);
      net.offline = false;
      const { id } = await t.buffer.open({ session: t.SESSION, path: name });
      await until('连上以后模块也收了', async () => !(await t.pointed(id)), 30_000);
      await sleep(500);
      must(await nothing(), '收掉的又亮了');
      return '两样都对得上';
    }],
    ...(IOS ? [['focus-corners', '藏着的四角：点边上那一条带人过去不算人划的；划了藏着时点空处只放出四角，指着的还在，再点才收；藏着时改了照样亮', async () => {
      const name = await open(DOC, { editing: false, shown: null });
      const touching = { ev, touch: (type, touchPoints) => frame().call('Input.dispatchTouchEvent', { type, touchPoints }) };
      const rested = () => until('正文停稳', async () => { const was = await scrolled(); await sleep(400); return (await scrolled()) === was; });
      const tap = async (box) => fingerTap(touching, (box.left + box.right) / 2, (box.top + box.bottom) / 2);
      /** 眼前没在指着的一段字：预览里点它不做别的事，就是空处。 */
      const plain = () => ev(`(() => { const marks = [...CSS.highlights.get('md-pointed') ?? []].flatMap((one) => [...one.getClientRects()]); const says = [...document.querySelectorAll('.ca-point-say')].map((n) => n.getBoundingClientRect());
        for (const n of document.querySelectorAll('.md-preview p')) { const r = n.getBoundingClientRect(); if (r.top > 120 && r.bottom < innerHeight - 120 && [...marks, ...says].every((m) => m.bottom + 12 < r.top || m.top - 12 > r.bottom)) return { left: r.left, top: r.top, right: r.left + 80, bottom: r.bottom }; } return null; })()`);
      await point(name, '每次发布前核对清单，少一项都不发。（11）', '改了这一条');
      const outside = async () => (await until('边上有一条', async () => { const now = await drawn(); return now.edges.length === 1 && now; })).edges[0];
      await tap(await outside());
      await rested();
      must(!(await away(touching)), '带人过去把四角藏起来了');
      await until('话贴回去', async () => (await ev(DRAWN)).say?.text === '改了这一条');

      await drag(touching, 195, 420, 0, 60);
      await until('划了就藏', () => away(touching), 3000);
      await rested();
      must((await lit()).length === 1, '划了一下把它收掉了');
      await tap(await plain());
      await until('点空处放出四角', async () => !(await away(touching)), 3000);
      await sleep(400);
      must((await lit()).length === 1, '放出四角的那一下把指着的收掉了');
      await tap(await plain());
      await until('露着时再点才收', nothing);

      await ev(`document.querySelector('.md-preview').scrollTop = 0`);
      await point(name, '每次发布前核对清单，少一项都不发。（11）', '再看一次');
      await drag(touching, 195, 420, 0, -40);
      await until('又藏了', () => away(touching), 3000);
      await rested();
      await tap(await outside());
      await rested();
      must(await away(touching), '点边上那一条把四角放出来了');
      must((await lit()).length === 1, '藏着时带过去以后没了');
      await tap(await plain());
      await until('四角回来', async () => !(await away(touching)), 3000);
      await point(name, []);
      await mode('编辑');
      await ev(`document.querySelector('.cm-scroller').scrollTop = 0`);
      await drag(touching, 195, 420, 0, -30);
      await until('编辑里划了也藏', () => away(touching), 3000);
      await agent(name, '先读这一段。', '藏着时改的。');
      await until('藏着时改了照样亮', () => ev(`document.querySelectorAll('.md-source > .cm-editor .md-fresh').length > 0`));
      return '带过去、放出来都不算；露着时点空处才收';
    }]] : [['focus-corners', '整套收着时来指：照常画，让开的四角底下当露着的算；边上那一条不压细条和「助手回了一句」；收着时改了照样亮', async () => {
      const name = await open(DOC, { shown: null });
      const four = corners({ ev, until, press: t.click });
      const thread = await remark('视图只画画面，不存东西。（1）', '这一条呢');
      try {
        await frame().key('Escape');
        await sleep(1800); // 刚打开时的数不算新来的
        // 滚到那段字只露在最顶上那一截里。
        await ev(`document.querySelector('.cm-scroller').scrollTop = 0`);
        await point(name, NEAR[0], '看这一句');
        await litIs([NEAR[0]]);
        await ev(`(() => { const box = document.querySelector('.cm-scroller'); box.scrollTop += document.querySelector('.md-source .md-pointed').getBoundingClientRect().top - 10; })()`);
        await until('压在四角底下算看不见', async () => { const now = await drawn(); return now.say === null && now.edges[0]?.side === 'up'; });
        const top = await scrolled();
        await four.tuck();
        await until('让开了就算看得见', async () => { const now = await drawn(); return now.say?.text === '看这一句' && now.edges.length === 0; }, 4000);
        must((await scrolled()) === top, '收起来正文滚了');
        await agent(name, '先读这一段。', '收着时改的。');
        await ev(`document.querySelector('.cm-scroller').scrollTop = 0`);
        await until('收着时改了照样亮', () => ev(`document.querySelectorAll('.md-source > .cm-editor .md-fresh').length > 0`));

        await point(name, '每次发布前核对清单，少一项都不发。（11）', '改了这一条');
        const clear = async (what) => { const now = await drawn(); must(now.edges.length === 1 && now.edges[0].text === '↓ 改了这一条', `${what}：边上那一条不对`, now); clearOf(now, what); const under = (await four.strip()).find((one) => cross(one, now.edges[0])); must(!under, `${what}：边上那一条压着细条`, { under, edge: now.edges[0] }); return now; };
        const low = await clear('收着');
        must(low.edges[0].bottom > low.page.bottom - 80, '底边让开了，边上那一条没有落下来', low.edges[0]);
        await artifact('reply', { file: name, thread, text: '就是它' });
        await until('细条变成那一句', async () => (await four.news())?.text.includes('助手回了一句'), 6000);
        await clear('助手回了一句');
        await shot('focus-corners-news');
        await t.click('.ca-chrome .cc-news');
        await until('整套回来，开着那一条', async () => !(await four.tucked()) && carded(await ev(DRAWN)));
        const back = await drawn();
        must(pointing(back), '点那一句把指着的收掉了', back);
        clearOf(back, '放回来，开着那一条');
      } finally {
        await four.restore();
        for (let i = 0; i < 2; i += 1) await frame().key('Escape');
      }
      return '收着、来了一句、放回来，都在也都不压着';
    }]]),
    ['focus-fresh', '「刚改过的行」只亮正在发生的：断线期间改的、刚打开时夹在中间的、换到别的文件时改的、看旧版本时改的都不亮；正亮着时离开再回来也不亮', async () => {
      const name = await open(DOC, { shown: null });
      // 每一帧记下亮着的行，一闪而过的也漏不掉。
      await ev(`(() => { window.__fresh = new Set(); const tick = () => { for (const line of document.querySelectorAll('.md-source > .cm-editor .md-fresh')) window.__fresh.add(line.textContent); window.__freshTick = requestAnimationFrame(tick); }; cancelAnimationFrame(window.__freshTick); tick(); })()`);
      const seen = () => ev('[...window.__fresh]');
      const reset = async () => { await until('暗下去', () => ev(`document.querySelectorAll('.md-fresh').length === 0`)); await ev('window.__fresh.clear()'); };
      const here = (words) => until(`正文里有「${words}」`, async () => (await text()).includes(words), 30_000);
      const dark = async (what) => { await sleep(400); const now = await seen(); must(now.length === 0, `${what}也亮了`, now); };
      let line = '先读这一段。';
      const change = async (next) => { await agent(name, line, next); line = next; };

      await change('正在改的。');
      await until('正在改的亮', async () => (await seen()).includes('正在改的。'));
      await reset();

      net.offline = true;
      for (const stream of net.streams) stream.destroy();
      await sleep(200);
      await change('断线时改的。');
      net.offline = false;
      await here('断线时改的。');
      await dark('断线后补来的');

      // 换到别的文件：离开期间改一次；回来时快照已经取到、事件流还没连上，再改一次。
      const other = await open('# 另一份\n\n随便写点。\n', { shown: null });
      await agent(name, line, '离开时改的。');
      line = '离开时改的。';
      t.hold('/events', { before: true });
      await t.go(name);
      await here('离开时改的。');
      await change('刚打开时改的。');
      await dark('刚打开、还没连上时改的');
      net.held.release();
      await here('刚打开时改的。');
      await dark('打开时夹在中间的');
      must(other !== name, '没有换文件');

      await mode('编辑');
      await viewVersion(-1);
      await change('看旧版本时改的。');
      await here('看旧版本时改的。').catch(() => {});
      await reviewing('leave');
      await until('回到现在', () => ev(`!document.querySelector('.md-old')`));
      await here('看旧版本时改的。');
      await dark('看旧版本时改的');

      // 正亮着时去看旧版本，马上回来。
      await change('又正在改的。');
      await until('亮着', async () => (await seen()).includes('又正在改的。'));
      await viewVersion(-1);
      await until('去看旧版本就灭', () => ev(`document.querySelectorAll('.md-source > .cm-editor .md-fresh').length === 0`), 2500); // 自己淡掉要 3.2 秒
      await ev('window.__fresh.clear()');
      await reviewing('leave');
      await until('回到现在', () => ev(`!document.querySelector('.md-old')`));
      await dark('回来以后');
      await ev('cancelAnimationFrame(window.__freshTick)');
      return '只亮了正在改的两次';
    }],
    ['focus-work', '在改这儿：虚框套住那一段，改了里面的字框还在；这一轮结束框收掉', async () => {
      const name = await open(DOC, { shown: null });
      const answer = await artifact('point', { file: name, at: '写回文件由缓冲层排队。（1）', work: true, say: '在改这一句' });
      must(answer.framed === true && answer.shown === true, '模块说没圈上', answer);
      const framed = () => until('虚框画出来', async () => { const now = await ev(WORKED); return now.rings.length === 1 && now.says.length === 1 && now; });
      let seen = await framed();
      must(seen.says[0].text === '在改这一句' && seen.edges.length === 0, '那一句不对', seen);
      await shot('focus-work-doc');
      await agent(name, '写回文件由缓冲层排队。（1）', '写回文件改由缓冲层按顺序排队，一次一批。（1）');
      await until('改过的字画出来', () => ev(`document.querySelector('.md-source > .cm-editor .cm-content')?.textContent.includes('一次一批') || document.querySelector('.md-preview')?.textContent.includes('一次一批')`));
      await sleep(800);
      seen = await framed();
      turns.end();
      await until('这一轮结束框收掉', async () => { const now = await ev(WORKED); return now.rings.length + now.says.length + now.edges.length === 0; });
      return '框住、跟着走、收掉';
    }],
    ['focus-question', '想问你：页边是问号；点开一个答法就交出去，卡片照实说什么时候读到', async () => {
      const name = await open(DOC, { shown: null });
      await artifact('point', { file: name, at: '写回文件由缓冲层排队。（1）', say: '这一句还这么定吗？', choices: ['是', '改一下'] });
      const DEEP = `((selector) => { const found = []; const walk = (root) => { found.push(...root.querySelectorAll(selector)); for (const node of root.querySelectorAll('*')) if (node.shadowRoot) walk(node.shadowRoot); }; walk(document); return found.filter((node) => node.getClientRects().length > 0); })`;
      const box = (selector) => ev(`(() => { const r = ${DEEP}(${JSON.stringify(selector)})[0]?.getBoundingClientRect(); return r ? { left: r.left, top: r.top, right: r.right, bottom: r.bottom } : null; })()`);
      await until('页边是问号', () => box('[data-mark] [data-ask-mark]'));
      await press(await box('[data-mark]'));
      await until('答法出来', () => box('[data-comment-choice]'));
      await sleep(400);
      await shot('focus-question-doc');
      await press(await box('[data-comment-choice]'));
      const status = await until('卡片说了交给谁', () => ev(`${DEEP}('[data-comment-status]').map((node) => node.textContent).join().includes('已交给提问的会话')`));
      must(await ev(`${DEEP}('[data-comment-choice]').every((node) => node.disabled)`), '答过以后答法还能点');
      return String(status);
    }],
    ['focus-reply', '回一句：虚框那一句点开就地写，上面是那句话，字不底色；写着时那段被改了字还在、照发', async () => {
      const name = await open(DOC, { shown: null });
      await artifact('point', { file: name, at: '写回文件由缓冲层排队。（1）', work: true, say: '在改这一句' });
      const DEEP = `((selector) => { const found = []; const walk = (root) => { found.push(...root.querySelectorAll(selector)); for (const node of root.querySelectorAll('*')) if (node.shadowRoot) walk(node.shadowRoot); }; walk(document); return found.filter((node) => node.getClientRects().length > 0); })`;
      const CARD = `(() => { const field = ${DEEP}('textarea')[0]; return field ? { words: field.getRootNode().textContent, value: field.value } : null; })()`;
      const card = (label, holds) => until(label, async () => { const now = await ev(CARD); return now && holds(now) && now; });
      const say = await until('虚框那一句出来', async () => (await ev(WORKED)).says[0]);
      await press(say);
      await card('输入框出来，上面是那句话', (now) => now.words.includes('「在改这一句」') && now.words.includes('回给说这句话的会话'));
      await sleep(600);
      const seen = await ev(`({ lit: document.querySelectorAll('.md-quoted').length + (CSS.highlights.get('md-quoted')?.size ?? 0), cards: ${DEEP}('[data-comment-card]').map((node) => { const r = node.getBoundingClientRect(); return { left: r.left, top: r.top, right: r.right, bottom: r.bottom }; }) })`);
      const now = (await ev(WORKED)).says[0];
      must(seen.lit === 0, '框着的字又上了底色', seen.lit);
      must(now && seen.cards.every((one) => !(one.left < now.right && one.right > now.left && one.top < now.bottom && one.bottom > now.top)), '气泡盖住了那句话', { now, seen });
      await frame().call('Input.insertText', { text: '这样改' });
      await agent(name, '写回文件由缓冲层排队。（1）', '写回文件改由缓冲层按顺序排队，一次一批。（1）');
      await until('改过的字画出来', () => ev(`document.querySelector('.md-source > .cm-editor .cm-content')?.textContent.includes('一次一批') || document.querySelector('.md-preview')?.textContent.includes('一次一批')`));
      await sleep(800);
      await card('改了以后字还在', (one) => one.value === '这样改');
      await shot('focus-reply-doc');
      await press(await ev(`(() => { const r = ${DEEP}('[data-cds-part=send]')[0].getBoundingClientRect(); return { left: r.left, top: r.top, right: r.right, bottom: r.bottom }; })()`));
      await until('发出去了', async () => (await ev(`${DEEP}('[data-comment-status]').map((node) => node.textContent).join()`)).includes('已交给说这句话的会话'));
      turns.end();
      return '点得开、发得出';
    }],
  ];
}
