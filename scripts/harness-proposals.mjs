// 测试台里方案面板的检查（harness.mjs 引入，默认的 Mac 尺寸和 --ios 都跑）：真的编辑器、真的 Worker、真的鼠标、手指和键盘，
// 面板用助手的 propose 工具交，采纳走真的提交路由。白板换成方案例子的那一张（fixtures/proposals/launch-plan.board.json），做完放回原来的样子。
import { readdirSync } from 'node:fs';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { READY } from './harness-look.mjs';
import { checkProposal } from '../plugin/lib/proposal/schema.mjs';
import { openTunePanel } from './chrome-steps.mjs';

// 拿一批真面板走一遍（验收用，平时不跑）：HARNESS_PANELS=<目录>，每个 <名字>.json 是一张白板和一块面板：
// { items, at: 批注放在哪个元素上, ask: 人说的话, say, panel, show: 截图前怎么拨 }。检查的编号是 proposal-real-<名字>。
const REAL = process.env.HARNESS_PANELS ? readdirSync(process.env.HARNESS_PANELS).filter((name) => name.endsWith('.json')).map((name) => name.slice(0, -5)).sort() : [];

export const PROPOSAL_CHECKS = ['proposal-redo-recipient', 'proposal-open', 'proposal-head', 'proposal-head-line', 'proposal-preview', 'proposal-adopt', 'proposal-again', 'proposal-reload', 'proposal-readopt', 'proposal-remeasure', 'proposal-sight', 'proposal-offer', 'proposal-undo-kept', 'proposal-undo-order', 'proposal-outside', 'proposal-gone', 'proposal-unreadable', 'proposal-stale', 'proposal-lost-answer', 'proposal-unsure', 'proposal-reopen', 'proposal-locked', 'proposal-linked-lock', 'proposal-pad', 'proposal-cards', 'proposal-peek', 'proposal-outline', 'proposal-asides', 'proposal-grab', 'proposal-entry', 'proposal-grab-comment', 'proposal-swipe', 'proposal-toast', 'proposal-tone', 'proposal-old-version', 'proposal-version-stays', 'proposal-late', 'proposal-replaced', 'proposal-agent-thread', 'proposal-controls', 'proposal-frames', 'proposal-shapes'];

const FILE = 'sample.board.json';
const example = async (name) => JSON.parse(await readFile(new URL(`../plugin/fixtures/proposals/${name}.json`, import.meta.url), 'utf8'));
const source = (fn) => fn.toString();

/** 八种控件各一个（看样子、键盘和点按区用），带只在某种排法下有用的控件和「保持现在的颜色」。 */
function everyControl() {
  return {
    title: '八种控件',
    controls: [
      { id: 'order', kind: 'choice', label: '排法', options: [{ value: 'row', label: '一行' }, { value: 'grid', label: '网格' }, { value: 'column', label: '一列' }], value: 'row' },
      { id: 'count', kind: 'stepper', label: '每行几个', min: 1, max: 3, value: 2, when: { id: 'order', is: ['grid'] } },
      { id: 'gap', kind: 'slider', label: '间距', min: 16, max: 120, step: 1, unit: 'px', value: 48 },
      { id: 'feel', kind: 'pad', label: '便签', x: { ends: ['紧凑', '疏朗'] }, y: { ends: ['规整', '随意'] }, value: { x: 0.5, y: 0 } },
      { id: 'again', kind: 'seed', label: '便签的摆放', value: 0 },
      { id: 'tone', kind: 'color', label: '第二步的颜色', swatches: [{ value: 'same', label: '现在的颜色', asIs: true }, { value: 'yellow', label: '黄' }, { value: 'peach', label: '杏' }, { value: 'pink', label: '粉' }, { value: 'green', label: '绿' }, { value: 'purple', label: '紫' }], value: 'same' },
      { id: 'name', kind: 'text', label: '第二步的名字', maxLength: 24, placeholder: '不超过 24 个字', value: '内测' },
      { id: 'dashed', kind: 'toggle', label: '虚线箭头', value: false },
    ],
    compute: source(function (inputs, artifact, kit) {
      const cards = ['c1', 'c2', 'c3', 'c4'];
      const notes = ['n1', 'n2', 'n3', 'n4'];
      const { gap } = inputs;
      const laid = inputs.order === 'column' ? kit.column(cards, { gap }) : inputs.order === 'grid' ? kit.grid(cards, { columns: inputs.count, gap }) : kit.row(cards, { gap, align: 'keep' });
      const spaced = kit.row(notes, { gap: kit.lerp(8, 40, inputs.feel.x), align: 'keep' });
      const loose = kit.after(spaced).jitter(notes, { amount: Math.max(inputs.feel.y, inputs.again ? 0.4 : 0), seed: 7 + inputs.again, shift: 6, turn: 3 });
      const name = kit.element('c2').text.replace(/^.*/, inputs.name);
      return kit.merge(laid, spaced, loose,
        inputs.tone === 'same' ? [] : kit.recolor(['c2'], inputs.tone),
        name === kit.element('c2').text ? [] : kit.texts({ c2: name }),
        inputs.dashed ? kit.merge(...['a1', 'a2', 'a3'].map((id) => kit.set(id, { dash: true }))) : []);
    }),
    presets: [{ label: '紧凑', inputs: { gap: 20 } }, { label: '竖着排', inputs: { order: 'column' } }],
  };
}

export async function proposalChecks(h) {
  const { evaluate, view, until, sleep, net, buffer } = h;
  const id = h.fileId();
  const DEEP = h.DEEP;
  const MOD = process.platform === 'darwin' ? 4 : 2;
  const SHIFT = 8;

  // ---- 小工具 ----

  const shot = async (name) => {
    const dir = process.env.HARNESS_SHOTS_DIR || join(h.WORK, 'proposal-shots');
    await mkdir(dir, { recursive: true });
    await sleep(250);
    const { data } = await h.cdp.send('Page.captureScreenshot', { format: 'png' }, h.page);
    const file = join(dir, `${name}-${h.IOS ? 'phone' : 'desktop'}.png`);
    await writeFile(file, Buffer.from(data, 'base64'));
    return file;
  };
  const equal = (what, a, b) => {
    // 一组元素的样子太长：只说第一个不一样的。
    const plain = (one) => typeof one === 'object' && one !== null && !Array.isArray(one);
    const odd = plain(a) && plain(b) && Object.keys({ ...b, ...a }).find((key) => JSON.stringify(a[key]) !== JSON.stringify(b[key]));
    if (odd) return equal(`${what}（${odd}）`, a[odd] ?? null, b[odd] ?? null);
    if (JSON.stringify(a) !== JSON.stringify(b)) throw new Error(`${what}：应为 ${JSON.stringify(b)}，实际 ${JSON.stringify(a)}`);
  };
  /**
   * 画面上每个元素的样子：整段标记（位置、大小、颜色、文字、线的路径都在里面；样式不分先后）。
   * 分区只取外框和文字：标题的字号随缩放变，视角动过之后也要能比。给读屏的先后不算：别的元素挪了它也会变。`ids` 只看这几个。
   */
  const drawn = (ids = null) => evaluate(view(), `(() => {
    const wanted = ${JSON.stringify(ids)};
    return Object.fromEntries([...document.querySelectorAll('#root .wb-surface [data-wb-id]')].filter((node) => !wanted || wanted.includes(node.dataset.wbId)).map((node) => {
      const whole = node.closest('[data-wb-type]') ?? node.closest('g') ?? node;
      const look = whole.dataset.wbType === 'container' ? whole.cloneNode(false).outerHTML + whole.textContent : whole.outerHTML;
      return [node.dataset.wbId, (look.includes(' data-wb-cut=') ? '字没露全 ' : '') + look.replace(/ data-wb-cut="true"/g, '').replace(/ aria-label="[^"]*"| aria-(posinset|setsize)="\\d+"/g, '').replace(/_r_[0-9a-z]+_/g, '_r_').replace(/ style="([^"]*)"/g, (_, style) => ' style="' + style.split(/;(?![^(]*\\))/).map((one) => one.trim()).filter(Boolean).sort().join('; ') + '"')];
    }));
  })()`);
  /** 视角：画白板的那一层的位移和缩放。 */
  const cameraNow = () => evaluate(view(), "[...document.querySelectorAll('#root .wb-surface *')].find((node) => node.style?.transform?.includes('scale'))?.style.transform ?? ''");
  /** 等视角停下来：真的画过几帧都一样才算（软件渲染时一帧可能卡几百毫秒）。 */
  const still = async () => {
    let last = await cameraNow();
    for (let same = 0; same < 3;) {
      await evaluate(view(), 'new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(done, 40))))');
      const now = await cameraNow();
      same = now === last ? same + 1 : 0;
      last = now;
    }
    return last;
  };
  /** 这些元素里没全露出来的（出了画面、压在工具栏或面板下面）。 */
  const outOfSight = (ids) => evaluate(view(), `(() => {
    const surface = document.querySelector('#root .wb-surface').getBoundingClientRect(), card = document.querySelector('.ca-chrome [data-block="tune"]')?.getBoundingClientRect(), bar = [...document.querySelectorAll('.ca-chrome :is(.cc-bar, .cc-plus)')].find((node) => node.getClientRects().length)?.getBoundingClientRect();
    const over = (a, b) => b && a.left < b.right - 1 && a.right > b.left + 1 && a.top < b.bottom - 1 && a.bottom > b.top + 1;
    return ${JSON.stringify(ids)}.filter((id) => { const box = document.querySelector('#root .wb-surface [data-wb-id="' + id + '"]')?.getBoundingClientRect(); return box && (box.left < surface.left - 1 || box.right > surface.right + 1 || box.top < surface.top - 1 || box.bottom > surface.bottom + 1 || over(box, card) || over(box, bar)); });
  })()`);
  const leftOf = async (elem) => evaluate(view(), `Math.round(document.querySelector('#root .wb-surface [data-wb-id="${elem}"]').getBoundingClientRect().left * 10) / 10`);
  /** 写进去多少：写请求数、提交数、版本号、文件里的内容、还没存下的处数。 */
  const written = async () => ({
    writes: net.writes.length, commits: net.commits.length, version: await buffer.version(id), file: await readFile(join(h.WORKSPACE, 'sample.board.json'), 'utf8'),
    pending: await evaluate(view(), 'window.__openArtifactsSync?.pending ?? 0'),
  });
  const panelText = () => h.deepText('[data-tune-panel]');
  /** 调整那一块（外框的格子）、里头的内容和会滚的那一片。 */
  const BLOCK = `document.querySelector('.ca-chrome [data-block="tune"]')`;
  const TUNE = `${h.DEEP}('.cds-tune-block')[0]`;
  const REGION = `${h.DEEP}('.cds-tune-block-scroll')[0]`;
  const blockOpen = () => evaluate(view(), `Boolean(${BLOCK}?.getClientRects().length)`);
  /** 按钮栏里那一行小字；立着的采纳前面带「已采纳」。 */
  const note = () => evaluate(view(), `(() => {
    const tune = ${TUNE}; if (!tune) return '';
    const said = tune.querySelector('.cds-tune-block-note')?.textContent ?? '';
    return tune.querySelector('.cds-tune-done') ? ['已采纳', said].filter(Boolean).join(' · ') : said;
  })()`);
  const value = () => h.deepText('[data-tune-panel] .cds-tune-value');
  const gapNow = async () => Number.parseInt(await value(), 10); // 「24 px」→ 24
  const canAdopt = () => evaluate(view(), `${h.DEEP}('[data-tune-panel] .cds-tune-actions button').some((node) => node.textContent.includes('采纳') && !node.disabled)`);
  /** 把面板里的一个控件（页面里的表达式）滚到面板中间：只滚面板，scrollIntoView 会连画布一起滚。 */
  const reveal = (node) => evaluate(view(), `(() => { const node = ${node}, region = node?.closest('.cds-tune-block-scroll'); if (!region) return; const at = node.getBoundingClientRect(), seen = region.getBoundingClientRect(); region.scrollTop += (at.top + at.bottom - seen.top - seen.bottom) / 2; })()`);
  // 底下的「还原」「采纳」一直在；别的按钮先滚到看得见的地方。
  const press = async (text) => {
    await reveal(`${h.DEEP}('[data-tune-panel] button').find((node) => node.textContent.includes(${JSON.stringify(text)}) && !node.closest('.cds-tune-actions'))`);
    await h.clickDeep('[data-tune-panel] button', text);
  };
  const adopt = async () => {
    await until('「采纳」可点', canAdopt);
    await press('采纳');
  };
  const key = async (key, code, keyCode, modifiers = 0, commands = []) => {
    await h.cdp.send('Input.dispatchKeyEvent', { type: 'rawKeyDown', key, code, windowsVirtualKeyCode: keyCode, modifiers, commands }, h.viewInput());
    await h.cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', key, code, windowsVirtualKeyCode: keyCode, modifiers }, h.viewInput());
  };
  const undo = () => key('z', 'KeyZ', 90, MOD, ['undo']);
  const redo = () => key('z', 'KeyZ', 90, MOD | SHIFT, ['redo']);
  const cards = () => h.deepHas('[data-comment-card]');
  const close = async () => {
    for (let i = 0; i < 4 && ((await cards()) || (await blockOpen())); i++) {
      await key('Escape', 'Escape', 27);
      await sleep(80);
    }
    await until('气泡和面板都收了', async () => !(await cards()) && !(await blockOpen()), 3000);
    await h.center('#root [data-wb-id]'); // 白板滑回去，停稳了再往下
  };
  /** 重新载入这一页，等第一眼的视角定下来（之前上面盖着一层，点不到）、标记画出来；标记在画面外（手机上打开从左上角看起）就先看全部。 */
  const reload = async (thread) => {
    await h.reload();
    await until('白板可以交互', () => evaluate(view(), READY), 8000);
    const drawn = () => h.deepHas(`[data-comment-pin="${thread}"]`);
    await until('画出标记', drawn, 1000).catch(async () => {
      await fit();
      await until('画出标记', drawn, 8000);
    });
  };
  const open = async (n) => {
    await close();
    // 上一步留下的提示条固定在右下，会盖住停在右边的面板的按钮栏。
    await evaluate(view(), `${h.DEEP}('[data-toast] button').forEach((button) => button.click())`);
    const proposal = (await h.proposals.list(id)).proposals.find((one) => one.thread === threads[n])?.id;
    await openTunePanel({ press: (selector) => h.clickDeep(selector), has: (selector) => h.deepHas(selector), until }, 'board', threads[n], proposal);
    await until('面板里是一块能调的', () => h.deepHas('.cds-tune-block[data-state="panel"]'));
    await h.deepCenter('[data-tune-panel]');
  };
  const rectOf = (selector, index = 0) => evaluate(view(), `(({ left, top, right, bottom, width, height }) => ({ left, top, right, bottom, width, height }))(${h.DEEP}(${JSON.stringify(selector)})[${index}].getBoundingClientRect())`);
  /** 用鼠标（iPhone 尺寸用手指）从 `from` 拖到 `to`，每走一步等一帧，回答每步 `probe` 的结果。 */
  const drag = async (from, to, steps, probe = async () => null) => {
    const seen = [];
    const send = h.IOS
      ? (type, at) => h.cdp.send('Input.dispatchTouchEvent', { type: { down: 'touchStart', move: 'touchMove', up: 'touchEnd' }[type], touchPoints: type === 'up' ? [] : [{ x: at.x, y: at.y }] }, h.viewInput())
      : (type, at) => h.cdp.send('Input.dispatchMouseEvent', { type: { down: 'mousePressed', move: 'mouseMoved', up: 'mouseReleased' }[type], x: at.x, y: at.y, button: 'left', buttons: type === 'up' ? 0 : 1, clickCount: 1 }, h.viewInput());
    await send('down', from);
    for (let n = 1; n <= steps; n++) {
      await send('move', { x: from.x + ((to.x - from.x) * n) / steps, y: from.y + ((to.y - from.y) * n) / steps });
      await evaluate(view(), 'new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)))');
      seen.push(await probe());
    }
    await send('up', to);
    return seen;
  };
  /** 把第一根滑块拖到 `part`（0 到 1）。 */
  const slideTo = async (part, { steps = 6, probe } = {}) => {
    const thumb = await h.deepCenter('[data-tune-panel] .cds-tune-slider-thumb');
    const track = await rectOf('[data-tune-panel] .cds-tune-slider');
    return drag(thumb, { x: track.left + track.width * part, y: thumb.y }, steps, probe);
  };
  /** 右上「批注」：打开或收起全部批注。 */
  const commentList = () => h.hands.comments();
  /**
   * 等模块里也成了 `probe` 说的样子，`seen()` 是页面画出来的。没等到时把两边各自的样子和最近的写打出来，再多等一分钟，分清是晚到还是丢了。
   */
  const stored = (what, probe, seen) => until(what, probe).catch(async (error) => {
    const both = async () => JSON.stringify({ 页面: await seen(), 没写完: await evaluate(view(), 'window.__openArtifactsSync?.pending ?? null'), 栏上: await h.statusText() });
    const then = await both();
    const late = await until(what, probe, 60_000).then(() => '后来自己到了', () => '再等一分钟也没到');
    throw new Error(`${error.message}；当时 ${then}；${late}，${await both()}；最近的写 ${JSON.stringify(net.sent)}`);
  });
  const settled = () => until('都存下了', async () => (await evaluate(view(), 'window.__openArtifactsSync?.pending ?? 0')) === 0 && (await h.statusText()) === '已保存');

  // 截图用：HARNESS_SCHEME=light 或 dark 指定白板的深浅色，不给就跟这台机器走。
  if (process.env.HARNESS_SCHEME) {
    for (const target of new Set([h.page, h.viewInput()])) await h.cdp.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: process.env.HARNESS_SCHEME }] }, target);
  }

  // ---- 干净的起点 ----

  const before = new Map((await buffer.snapshot(id)).documents.map((doc) => [doc.path, doc.data]));
  const boardOf = async (name) => JSON.parse(await readFile(new URL(`../plugin/fixtures/proposals/${name}.board.json`, import.meta.url), 'utf8')).items;
  const fixture = await boardOf('launch-plan');
  const personWrite = async (writes) => {
    for (let i = 0; i < writes.length; i += 100) await h.personWrite(writes.slice(i, i + 100));
  };
  /** 白板放成例子的样子（叠放的次序也是），等编辑器画的和它一样多。 */
  const startOver = async (items = fixture) => {
    const now = (await buffer.snapshot(id)).documents.filter((doc) => doc.path.startsWith('elements/'));
    const wanted = new Map(items.map(({ id: elem, ...data }) => [`elements/${elem}`, data]));
    await personWrite([...now.filter((doc) => !wanted.has(doc.path)).map((doc) => ({ op: 'delete', path: doc.path })), ...[...wanted].filter(([path, data]) => JSON.stringify(now.find((doc) => doc.path === path)?.data) !== JSON.stringify(data)).map(([path, data]) => ({ op: 'set', path, data }))]);
    await h.personWrite([{ op: 'update', path: 'board/meta', patch: { order: items.map((one) => one.id) } }]);
    await until('画出例子的白板', async () => JSON.stringify(await h.shownIds()) === JSON.stringify(items.map((one) => one.id).sort()));
    await settled();
    await sleep(100);
  };
  const threads = {};
  const panels = { spacing: await example('spacing'), feel: await example('feel'), layout: await example('layout'), tone: await example('tone'), every: checkProposal(everyControl()), long: checkProposal(everyControl()) };
  /** 每条批注换上一块没碰过的面板（只换面板，不多一条回复）；`own`：{ 名字: 面板 } 换掉其中几块。 */
  const setProposals = async (own = {}) => {
    for (const [name, panel] of Object.entries({ ...panels, ...own })) await h.proposals.add(id, { thread: threads[name], item: null, session: h.SESSION, panel: { presets: [], ...panel } });
    await until('页面拿到新的面板', async () => (await evaluate(view(), "fetch('coda-view://service/files/files/" + id + "/proposals').then((answer) => answer.json()).then(({ proposals }) => proposals.length)")) >= Object.keys(threads).length);
    await sleep(80);
  };
  const fit = async () => {
    await evaluate(view(), "document.activeElement?.blur?.(); document.querySelector('.wb-surface')?.focus()");
    await key('0', 'Digit0', 48, MOD);
    await sleep(400);
  };
  await close().catch(() => {});
  await startOver();
  // 人留下批注、发给助手，助手交一块面板当作回答。
  for (const [name, elem, text, say] of [
    ['spacing', 'c2', '这几张卡片太挤了吧', '做了一块能调的面板，拖一拖看看。'],
    ['feel', 'n2', '便签太死板了，也分不出轻重', '松紧、随意、主次都可以调。'],
    ['layout', 's1', '这一行换个排法会不会更清楚', '给你三种排法。'],
  ]) {
    const one = await h.comments.create(id, { anchor: `#wb-${elem}`, label: elem, location: { ids: [elem] }, text, session: h.SESSION });
    await h.comments.send(id, one.id, { session: h.SESSION });
    await h.tool('propose', { file: FILE, thread: one.id, say, ...panels[name] });
    threads[name] = one.id;
  }
  // 从对话提的要求：助手自己新开一条批注放面板，第一条就是助手写的。
  threads.tone = (await h.tool('propose', { file: FILE, at: 't3', say: '公告的语气给你三档，中间是现在的原文。', ...panels.tone })).thread;
  threads.every = (await h.comments.create(id, { anchor: '#wb-c3', label: 'c3', location: { ids: ['c3'] }, text: '全部控件', session: h.SESSION })).id;
  await h.comments.agentReply(id, threads.every, '都在这里。');
  // 话说得长一些：打开时面板前面的话会先滚过去。
  threads.long = (await h.comments.create(id, { anchor: '#wb-c4', label: 'c4', location: { ids: ['c4'] }, text: '这一行的间距、便签的松紧、第二步的颜色和名字我都想自己试一试，最好能放在一起调。排成一行还是网格也没想好，先都给我看看吧。', session: h.SESSION })).id;
  await h.comments.agentReply(id, threads.long, '都放在一块面板里了：上面三个管排法和间距，中间两个管便签，下面是第二步的颜色、名字和箭头的样子。拖一拖就能在白板上看到效果，合适了再点「采纳」。');
  await fit();
  const step = (name, label, run) => h.step(name, label, async () => {
    try {
      return await run();
    } catch (error) {
      throw new Error(`${error.message}；面板：${(await panelText().catch(() => '')).replace(/\s+/g, ' ')}；截图 ${await shot(`fail-${name}`).catch(() => '没有')}`);
    } finally {
      net.beforeCommit = null;
      net.loseCommit = false;
      await close().catch(() => {});
    }
  });

  await step('proposal-open', '打开面板：写着来自哪条批注，没碰控件前「采纳」「还原」都不可点、白板没变，面板不挡住要调的那一片', async () => {
    const [was, counts] = [await drawn(), await written()];
    const looking = await evaluate(view(), "JSON.stringify(document.querySelector('#root [data-wb-id=\"c1\"]').getBoundingClientRect())");
    await open('spacing');
    const from = await h.deepText('.cds-tune-from');
    if (!from.includes('这几张卡片太挤了吧')) throw new Error(`没写来自哪条批注：${from}`);
    const off = await evaluate(view(), `${h.DEEP}('[data-tune-panel] .cds-tune-actions button').map((node) => node.disabled)`);
    equal('「还原」「采纳」不可点', off, [true, true]);
    equal('白板没变', await drawn(), was);
    equal('没有写入', await written(), counts);
    await sleep(500); // iPhone 上白板让到面板上面，走一小段
    const card = await rectOf('.ca-chrome [data-block="tune"]');
    const hidden = [];
    for (const elem of ['c1', 'c2', 'c3', 'c4']) {
      const box = await evaluate(view(), `(({ left, top, right, bottom }) => ({ left, top, right, bottom }))(document.querySelector('#root .wb-surface [data-wb-id="${elem}"]').getBoundingClientRect())`);
      if (box.left < card.right && box.right > card.left && box.top < card.bottom && box.bottom > card.top) hidden.push(elem);
      if (box.top < 0 || box.left < 0) hidden.push(`${elem} 出了画面`);
    }
    if (hidden.length > 0) throw new Error(`面板挡住了 ${hidden.join('、')}`);
    const picture = await shot('1-open');
    const sight = () => evaluate(view(), "JSON.stringify(document.querySelector('#root [data-wb-id=\"c1\"]').getBoundingClientRect())");
    const aside = await sight();
    await close();
    await until('关掉面板，视角回到打开前', async () => (await sight()) === looking);
    const shifted = aside !== looking;
    // 从标记打开，焦点跟到面板上；画得慢、那一帧来之前人已经点进里面的滑杆，就留在滑杆上：抢走的话接着按的键没处去。
    const focused = () => evaluate(view(), `(() => { let at = document.activeElement; while (at?.shadowRoot?.activeElement) at = at.shadowRoot.activeElement; return at?.getAttribute('role') === 'slider' ? '滑杆' : at?.matches('[data-tune-panel]') ? '面板' : at?.outerHTML.slice(0, 80); })()`);
    for (const [quick, wanted] of [[false, '面板'], [true, '滑杆']]) {
      await close();
      const pin = await h.deepCenter(`[data-comment-pin="${threads.spacing}"]`);
      await evaluate(view(), 'window.__frame = requestAnimationFrame, window.__held = [], window.requestAnimationFrame = (run) => window.__frame((now) => (window.__held ? window.__held.push(run) : run(now))), true');
      try {
        await h.mouseClick(pin);
        await until('面板画出来了', () => h.deepHas('[data-tune-panel] [role="slider"]'));
        await sleep(100);
        if (quick) await evaluate(view(), `${h.DEEP}('[data-tune-panel] [role="slider"]')[0].focus()`);
      } finally {
        await evaluate(view(), '(() => { const held = window.__held; window.__held = null; window.requestAnimationFrame = window.__frame; for (const run of held) run(performance.now()); return held.length; })()');
      }
      await sleep(100);
      equal(quick ? '人已经点进滑杆，焦点不挪' : '焦点跟到面板上', await focused(), wanted);
    }
    await open('spacing');
    if (await evaluate(view(), `Boolean(document.querySelector('#root [data-wb-inspector], #root aside'))`)) throw new Error('多出了侧栏');
    return `面板 ${Math.round(card.width)}×${Math.round(card.height)}，四张卡片都露着${shifted ? '（视角让了一下，关掉就回来）' : ''}；截图 ${picture}`;
  });

  await step('proposal-head', '长面板：名字那一排、关闭和按钮栏不跟着滚，一直看得见、点得到', async () => {
    await startOver();
    await setProposals();
    await open('every');
    await sleep(400);
    const at = (scroll) => evaluate(view(), `(() => {
      const region = ${REGION}; region.scrollTop = ${scroll};
      const look = (node) => {
        const box = node.getBoundingClientRect(), x = box.left + box.width / 2, y = box.top + box.height / 2;
        let hit = document.elementFromPoint(x, y);
        while (hit?.shadowRoot) { const inner = hit.shadowRoot.elementFromPoint(x, y); if (!inner || inner === hit) break; hit = inner; }
        return { top: Math.round(box.top), ok: node.contains(hit) && box.top >= 0 && box.bottom <= innerHeight + 1 };
      };
      return { scrolled: Math.round(region.scrollTop), room: region.scrollHeight - region.clientHeight, close: look(${BLOCK}.querySelector('[data-id="close-block"]')), from: look(${TUNE}.querySelector('.cds-tune-from')) };
    })()`);
    const [top, end] = [await at(0), await at(1e6)];
    const picture = await shot('1-head');
    for (const one of [top, end]) if (!one.close.ok || !one.from.ok || one.close.top !== top.close.top || one.from.top !== top.from.top) throw new Error(`滚动之后「关闭」或按钮栏挪了地方、点不到：${JSON.stringify([top, one])}`);
    await h.clickDeep('.ca-chrome [data-block="tune"] [data-id="close-block"]');
    await until('面板收了', async () => !(await blockOpen()), 3000);
    return `能滚 ${end.scrolled}；滚到头「关闭」和按钮栏原地不动；截图 ${picture}`;
  });

  await step('proposal-head-line', '气泡的头下面：滚过去的内容在顶上淡出；不用滚的短气泡没有，长气泡滚动前没有，滚回来又没有', async () => {
    // 滚到 `scroll`（null：不动），画过两帧后顶上淡出多高（像素），还能滚多少。
    const line = (scroll) => evaluate(view(), `(async () => {
      const region = ${h.DEEP}('[data-comment-card] [data-cds-part="conversation"]')[0];
      if (${scroll} !== null) region.scrollTop = ${scroll};
      await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)));
      // 看真正画出来的遮罩：第一个不透明的色标离顶上多远。
      const mask = getComputedStyle(region).maskImage;
      const stop = /rgb\\(0, 0, 0\\) ([0-9.]+)(?:px|%)?/.exec(mask);
      // 滚不动时滚动时间线不起作用，整条遮罩不成立（none）：就是没有淡出。
      return { fade: mask === 'none' ? 0 : stop ? Number(stop[1]) : -1, room: region.scrollHeight - region.clientHeight, mask };
    })()`);
    const talk = async (elem, text, replies) => {
      const { id: thread } = await h.comments.create(id, { anchor: `#wb-${elem}`, label: elem, location: { ids: [elem] }, text, session: h.SESSION });
      for (let i = 0; i < replies; i += 1) await h.comments.reply(id, thread, `再说一句：${'这一行的间距、便签的松紧、第二步的颜色和名字我都想自己试一试。'.repeat(3)}`);
      await close();
      await until('画出批注的标记', () => h.deepHas(`[data-comment-pin="${thread}"]`));
      await h.clickDeep(`[data-comment-pin="${thread}"]`);
      await until('气泡显出来', async () => (await cards()) && evaluate(view(), `${h.DEEP}('[data-comment-card]')[0].style.opacity !== '0'`));
      await h.deepCenter('[data-comment-card]');
      return thread;
    };
    const pictures = [];
    const made = [];
    try {
      made.push(await talk('n1', '这张先留着', 0));
      const short = await line(null);
      pictures.push(await shot('1-head-line-short'));
      if (short.room > 0) throw new Error(`这条短批注的气泡也要滚，量不出来：${JSON.stringify(short)}`);
      if (short.fade !== 0) throw new Error(`短气泡不用滚，顶上却淡出了一截：${JSON.stringify(short)}`);
      await close();
      made.push(await talk('n2', '这条话说得长', 8));
      const [top, under] = [await line(0), await line(60)];
      pictures.push(await shot('1-head-line-long'));
      const back = await line(0);
      if (under.room < 60) throw new Error(`长气泡没有滚的余地，量不出来：${JSON.stringify(under)}`);
      if (top.fade !== 0 || under.fade <= 0 || back.fade !== 0) throw new Error(`长气泡顶上的淡出应该只在滚过去时有：${JSON.stringify([top, under, back])}`);
      return `短气泡没有淡出；长气泡滚动前 ${top.fade}、滚过 60 后 ${under.fade}px、滚回来 ${back.fade}；截图 ${pictures.join('、')}`;
    } finally {
      await close().catch(() => {});
      for (const thread of made) await h.comments.remove(id, thread);
    }
  });

  await step('proposal-preview', '拖滑块：白板跟着变（箭头也走），没有写入、不进撤销；「还原」后一点不差', async () => {
    // 先做一步真的改动：看完效果后撤销键退的应该是它，不是效果。
    const [was, version] = [await drawn(), await buffer.version(id)];
    await evaluate(view(), "document.querySelector('.wb-surface').focus()");
    await h.mouseClick(await h.center(`#root [data-wb-id="${await h.visibleElement(['n1', 'c1'])}"]`));
    await sleep(150);
    await key('ArrowUp', 'ArrowUp', 38);
    await until('人自己的一步写进去了', async () => (await buffer.version(id)) > version);
    await settled();
    await key('Escape', 'Escape', 27);
    await open('spacing');
    await sleep(500);
    const [start, counts] = [await drawn(), await written()];
    const scroll = await evaluate(view(), `[scrollX, scrollY, ${REGION}.scrollTop, getComputedStyle(document.querySelector('.wb-surface')).transform]`);
    const seen = await slideTo(0.95, { steps: 8, probe: async () => [await leftOf('c4'), (await drawn(['a3'])).a3, await value()] });
    const lefts = seen.map(([left]) => left);
    if (new Set(lefts).size < 5 || lefts.some((left, i) => i > 0 && left < lefts[i - 1])) throw new Error(`拖的时候右边的框没有一路跟着走：${lefts}`);
    if (new Set(seen.map(([, path]) => path)).size < 5) throw new Error('箭头没有跟着走');
    equal('拖滑块没带着页面、面板滚', await evaluate(view(), `[scrollX, scrollY, ${REGION}.scrollTop, getComputedStyle(document.querySelector('.wb-surface')).transform]`), scroll);
    await until('「采纳」亮了', canAdopt);
    await sleep(300);
    equal('看效果没有写入', await written(), counts);
    const picture = await shot('2-preview');
    await press('还原');
    await until('回到原样', async () => JSON.stringify(await drawn()) === JSON.stringify(start));
    equal('滑块回到 48', await value(), '48 px');
    equal('还原没有写入', await written(), counts);
    await until('还原之后「采纳」灰了', async () => !(await canAdopt())); // 按钮跟着面板画，比白板晚一帧
    await close();
    await undo();
    await until('撤销退的是人自己的那一步', async () => JSON.stringify(await drawn()) === JSON.stringify(was));
    await settled();
    return `右边的卡片 ${lefts[0]} → ${lefts.at(-1)}，中间 ${new Set(lefts).size} 个位置；写请求、版本号、文件、没存下的都没动；截图 ${picture}`;
  });

  await step('proposal-adopt', '采纳：和看到的一样地写进去，成一个版本，画面不闪；撤销一次全退、当没采纳过，重做一次全回', async () => {
    await open('spacing');
    const unadopted = await note();
    const start = await drawn();
    const counts = await written();
    await slideTo(0.2);
    await until('「采纳」亮了', canAdopt);
    await sleep(100);
    const effect = await drawn();
    // 每一帧记下右边框的位置，点下「采纳」到落定之间不能有别的样子。
    await evaluate(view(), `(() => { const seen = window.__seen = []; const look = () => { seen.push(document.querySelector('#root .wb-surface [data-wb-id="c4"]').closest('[data-wb-type]').style.cssText); window.__look = requestAnimationFrame(look); }; look(); })()`);
    await adopt();
    const said = await until('写着已采纳', async () => (await note()).startsWith('已采纳') && note());
    await settled();
    await sleep(200);
    const frames = await evaluate(view(), '(cancelAnimationFrame(window.__look), [window.__seen.length, [...new Set(window.__seen)]])');
    if (frames[1].length !== 1) throw new Error(`采纳时画面闪了：${JSON.stringify(frames[1])}`);
    equal('写进去的和看到的一样', await drawn(), effect);
    const after = await written();
    equal('正好一个版本、一次提交，没有别的写', [after.version - counts.version, after.commits - counts.commits, after.writes - counts.writes], [1, 1, 0]);
    const { body } = net.commits.at(-1);
    equal('交的是最少的改动，没有多带的字段', body.writes.every((one) => one.op === 'update' && Object.keys(one.patch).every((field) => ['x', 'w'].includes(field))), true);
    equal('依据是点之前的版本，带快照给的版本记录编号', body.basis, { kind: 'artifact', version: counts.version, log: (await buffer.snapshot(id)).log });
    await until('采纳之后没再动控件，「采纳」灰着', async () => !(await canAdopt()));
    const picture = await shot('3-adopted');
    // 焦点留在点过的地方，直接按撤销。
    await undo();
    await until('撤销一次就全退回去', async () => JSON.stringify(await drawn()) === JSON.stringify(start));
    await until('撤掉了当没采纳过：小字回到采纳前，滑块回到采纳之前', async () => (await note()) === unadopted && (await value()) === '48 px');
    await settled();
    await redo();
    await until('重做一次就全回来', async () => JSON.stringify(await drawn()) === JSON.stringify(effect));
    await until('又写着已采纳', async () => (await note()) === said);
    await settled();
    return `「${said}」；${frames[0]} 帧里只有一种样子；${body.writes.length} 处改动一个版本；截图 ${picture}`;
  });

  await step('proposal-again', '采纳之后再调：在采纳之前的样子上算，不越叠越多；按「还原」回到采纳的那一档', async () => {
    await startOver();
    await setProposals();
    await open('spacing');
    await slideTo(0.2);
    await adopt();
    await until('已采纳', async () => (await note()).startsWith('已采纳'));
    const [start, now, nowGap] = [await drawn(), await value(), await gapNow()];
    await slideTo((88 - 16) / 104);
    await until('「采纳」亮了', canAdopt);
    const wanted = await gapNow();
    const docs = async () => Object.fromEntries((await buffer.snapshot(id)).documents.map((doc) => [doc.path, doc.data]));
    await press('还原');
    equal('还原回到采纳的那一档', await value(), now);
    equal('白板也回到采纳后的样子', await drawn(), start);
    await slideTo((88 - 16) / 104);
    await adopt();
    await until('写着新的取值', async () => (await note()) === `已采纳 · 间距：${wanted} px`);
    const { 'elements/c1': c1, 'elements/c4': c4 } = await docs();
    equal('间距正好是滑块上的数', c4.x - c1.x - 3 * 200, wanted * 3);
    await undo();
    await until('撤销一次回到上一次采纳的', async () => (await h.moduleDoc('elements/c4')).x === 40 + 3 * (200 + nowGap));
    await undo();
    await until('再撤销一次回到最初', async () => (await h.moduleDoc('elements/c4')).x === 784);
    await settled();
    return `${now} → ${wanted}，四张卡片的间距就是 ${wanted}；两次采纳是两步撤销`;
  });

  await step('proposal-reload', '重新载入之后：文件还是采纳后的那一版写「已采纳」，又变过写「上次采纳」，退回去了当没采纳过', async () => {
    await startOver();
    await setProposals();
    await open('spacing');
    const unadopted = await note();
    await slideTo(0.2);
    await adopt();
    const said = await until('写着已采纳', async () => (await note()).startsWith('已采纳') && note());
    const [stood, before] = [await value(), said.replace('已采纳', '上次采纳')];
    await settled();
    await close();
    const again = async () => {
      await reload(threads.spacing);
      await fit();
      await open('spacing');
    };
    await again();
    equal('没变过：还是「已采纳」，控件停在采纳的那一档', [await note(), await value(), await canAdopt()], [said, stood, false]);
    // 别处变了一点：不再是那一版了，可采纳的那些还在，控件不挪。
    await h.agentWrite('elements/t2', { x: 6 });
    await until('变过了：改写「上次采纳」', async () => (await note()) === before);
    equal('控件没挪', await value(), stood);
    await close();
    await again();
    await sleep(400);
    equal('重新载入后也这样写，控件也停在那一档', [await note(), await value()], [before, stood]);
    await close();
    // 采纳被退回去了（重新载入之后撤销记录没了，照着原来的样子写回去，和撤销写的一样）。
    await startOver();
    await again();
    await until('退回去了：当没采纳过，控件回到原来的 48', async () => (await note()) === unadopted && (await value()) === '48 px');
    return `「${said}」→「${before}」；退回去之后控件在 ${await value()}，不再提采纳`;
  });

  await step('proposal-readopt', '按比例算的面板：采纳后重新载入再调，从采纳之前算，不叠加；连着采纳、撤销重做、别处改过之后也一样；那几处自己被改过才从现在的样子算', async () => {
    await startOver();
    // 间距是现在的几倍：在采纳后的样子上再算一遍就会翻倍。
    const times = { id: 'times', kind: 'slider', label: '几倍', min: 1, max: 5, step: 1, value: 1 };
    await setProposals({ spacing: { ...panels.spacing, presets: [], controls: [times], compute: source((inputs, artifact, kit) => {
      const cards = ['c1', 'c2', 'c3', 'c4'];
      const gap = kit.box('c2').x - kit.box('c1').x - kit.box('c1').w;
      return kit.row(cards, { gap: gap * inputs.times, align: 'keep' });
    }) } });
    const gap = async () => { const [a, b] = await Promise.all(['c1', 'c2'].map((one) => h.moduleDoc(`elements/${one}`))); return b.x - a.x - a.w; };
    const seen = () => evaluate(view(), `(() => { const [a, b] = ['c1', 'c2'].map((one) => document.querySelector('#root .wb-surface [data-wb-id="' + one + '"]').closest('[data-wb-type]').style); return parseFloat(b.left) - parseFloat(a.left) - parseFloat(a.width); })()`);
    const at = () => evaluate(view(), `${DEEP}('[data-tune-panel] [role="slider"]')[0].getAttribute('aria-valuenow')`);
    const turn = async (times) => {
      await evaluate(view(), `${DEEP}('[data-tune-panel] [role="slider"]')[0].focus()`);
      for (let n = Math.abs(times); n > 0; n--) await key(...(times > 0 ? ['ArrowRight', 'ArrowRight', 39] : ['ArrowLeft', 'ArrowLeft', 37]));
    };
    const shows = (what, wanted) => until(`${what}：画出来的间距是 ${wanted}`, async () => (await seen()) === wanted, 3000).catch(async (error) => { throw new Error(`${error.message}，实际 ${await seen()}`); });
    const again = async () => {
      await settled();
      await close();
      await reload(threads.spacing);
      await fit();
      await open('spacing');
    };
    const one = await gap();
    await open('spacing');
    await turn(2);
    await shows('拨到 3 倍', 3 * one);
    await adopt();
    await until('已采纳', async () => (await note()).startsWith('已采纳'));
    await again();
    equal('控件停在采纳的 3 倍，不显示改动', [await at(), await seen(), await canAdopt()], ['3', 3 * one, false]);
    await turn(1);
    await shows('重新载入后拨到 4 倍', 4 * one);
    await turn(-1);
    await shows('拨回 3 倍', 3 * one);
    await sleep(200);
    equal('和现在一样，没有可采纳的', await canAdopt(), false);
    await turn(-1);
    await shows('拨到 2 倍', 2 * one);
    await adopt();
    await until('写着新的取值', async () => (await note()) === '已采纳 · 几倍：2');
    equal('写进去的是 2 倍', await gap(), 2 * one);
    // 第二次是从最早那一版算的：再重新载入，还是从那里算。
    await again();
    equal('停在 2 倍', [await at(), await canAdopt()], ['2', false]);
    await turn(3);
    await shows('拨到 5 倍', 5 * one);
    await adopt();
    await until('写着新的取值', async () => (await note()) === '已采纳 · 几倍：5');
    // 撤销、重做：白板回到哪一次采纳的样子，就从那一次的起点算。
    await undo();
    await stored('撤销回到 2 倍', async () => (await gap()) === 2 * one, seen);
    await redo();
    await stored('重做回到 5 倍', async () => (await gap()) === 5 * one, seen);
    await settled();
    await turn(-1);
    await shows('重做之后拨到 4 倍', 4 * one);
    await press('还原');
    await shows('还原', 5 * one);
    // 别处改过：还是从采纳之前算，控件停在采纳的取值；重新载入也一样。
    await h.agentWrite('elements/t2', { x: 6 });
    await sleep(300);
    equal('别处改过，控件不动', await at(), '5');
    await turn(-3);
    await shows('别处改过之后拨到 2 倍', 2 * one);
    await press('还原');
    await again();
    equal('重新载入后控件还停在那里', await at(), '5');
    await turn(-3);
    await shows('重新载入后拨到 2 倍', 2 * one);
    await press('还原');
    // 采纳改到的那几处自己又被改过：从现在的样子算，控件回到默认。
    await h.agentWrite('elements/c2', { text: '后来改的' });
    await until('控件回到默认', async () => (await at()) === '1');
    await turn(1);
    await shows('从现在的 5 倍算', 10 * one);
    await press('还原');
    equal('还原到默认', await at(), '1');
    await again();
    // 重新载入后，采纳记录和那几版内容读回来之前，控件先停在上次采纳的取值上（5）；读齐了才看得出它不立着了。
    await until('重新载入后也在默认', async () => (await at()) === '1', 8000);
    return `间距 ${one}：3 倍采纳 → 重新载入 → 4、3、2 倍都从 ${one} 算；连着采纳两次、撤销重做、别处改过之后也是；那几处自己被改过才从现在的样子算`;
  });

  await step('proposal-remeasure', '靠文字和便签量出来的大小算的面板：撤销后再拨、重新载入后再拨，都和第一次一样', async () => {
    await startOver();
    // t2 折行、n1 换字，都会让自己变样；c1 放在哪由它们原来的宽高定。
    await setProposals({ spacing: { ...panels.spacing, presets: [], controls: [{ id: 'n', kind: 'slider', label: '几档', min: 0, max: 4, step: 1, value: 0 }], compute: source((inputs, artifact, kit) => {
      if (inputs.n === 0) return [];
      const [text, note] = [kit.box('t2'), kit.box('n1')];
      return [
        { op: 'update', path: 'elements/t2', patch: { wrap: 100 + 20 * inputs.n } },
        { op: 'update', path: 'elements/n1', patch: { text: '换成很长的一段话，'.repeat(12 * inputs.n) } },
        { op: 'update', path: 'elements/c1', patch: { x: text.w + 10 * inputs.n, y: text.h + 2 * note.h } },
      ];
    }) } });
    const place = () => evaluate(view(), `(() => { const { left, top } = document.querySelector('#root .wb-surface [data-wb-id="c1"]').closest('[data-wb-type]').style; return [parseFloat(left), parseFloat(top)]; })()`);
    const turn = async (way) => {
      const was = await place();
      await evaluate(view(), `${DEEP}('[data-tune-panel] [role="slider"]')[0].focus()`);
      await key(...(way > 0 ? ['ArrowRight', 'ArrowRight', 39] : ['ArrowLeft', 'ArrowLeft', 37]));
      await until('c1 挪了', async () => JSON.stringify(await place()) !== JSON.stringify(was));
      await sleep(300);
      return place();
    };
    const begin = await place();
    await open('spacing');
    const first = await turn(1);
    const second = await turn(1);
    equal('每档只挪 10', [second[0] - first[0], second[1]], [10, first[1]]);
    await turn(-1);
    await adopt();
    await until('已采纳', async () => (await note()).startsWith('已采纳'));
    await undo();
    await until('一步退回', async () => JSON.stringify(await place()) === JSON.stringify(begin));
    await settled();
    equal('撤销后再拨', await turn(1), first);
    await adopt();
    await until('又已采纳', async () => (await note()).startsWith('已采纳'));
    await settled();
    await close();
    await reload(threads.spacing);
    await fit();
    await open('spacing');
    equal('重新载入后再拨', await turn(1), second);
    equal('拨回来', await turn(-1), first);
    await sleep(200);
    equal('和现在一样，没有可采纳的', await canAdopt(), false);
    await close();
    return `c1 按量出来的宽高放在 ${first.join('、')}`;
  });

  await step('proposal-sight', '效果跑出画面：拖的时候视角不动，松手后缩到看得全、不压在工具栏和面板下面；收回来又放回打开时的大小；标记和选中框一直让开；关掉都回到原处', async () => {
    await startOver();
    // 间距能拉到画面外面去的一块。
    const wide = { ...panels.spacing, controls: panels.spacing.controls.map((control) => ({ ...control, max: 900 })) };
    await setProposals({ spacing: wide });
    await fit();
    const home = await still();
    /** 看得见的批注标记；开着的那条的选中框还在就加 100。 */
    const pins = () => evaluate(view(), `${DEEP}('[data-comment-pin]').filter((node) => getComputedStyle(node).visibility !== 'hidden').length + ${DEEP}('[data-comment-target]').filter((node) => getComputedStyle(node).opacity !== '0').length * 100`);
    await sleep(200);
    const all = await pins();
    if (all < 3) throw new Error(`一开始就只有 ${all} 个标记`);
    await open('spacing');
    await still();
    equal('打开时标记都在', await pins(), all);
    const zoom = (camera) => Number(camera.match(/scale\(([\d.]+)/)[1]);
    const opened = await cameraNow();
    const seen = await slideTo(1, { steps: 10, probe: async () => [await cameraNow(), await pins()] });
    equal('拖的时候视角一点没动', [...new Set(seen.map(([camera]) => camera))], [opened]);
    // 头几步标记正在淡出。
    equal('拖起来标记和选中框就让开，不闪', [...new Set(seen.slice(-5).map(([, count]) => count))], [0]);
    await until('松手后视角才动', async () => (await cameraNow()) !== opened);
    const after = await still();
    if (!(zoom(after) < zoom(opened))) throw new Error(`没有缩小：${opened} → ${after}`);
    equal('改到的都看得全', await outOfSight(['c1', 'c2', 'c3', 'c4', 's1']), []);
    const picture = await shot('20-sight');
    const back = await slideTo(0.5, { steps: 6, probe: async () => [await cameraNow(), await pins()] });
    equal('再拖一次：视角不动，标记也没回来过', [...new Set(back.map((one) => one.join()))], [`${after},0`]);
    const half = await still();
    if (!(zoom(half) > zoom(after) && zoom(half) < zoom(opened))) throw new Error(`收回一半，视角该放回来一些：${after} → ${half}`);
    equal('放回来也看得全', await outOfSight(['c1', 'c2', 'c3', 'c4', 's1']), []);
    await slideTo(0);
    await sleep(200);
    equal('够看全就回到打开时的大小和位置，不更大', await still(), opened);
    await slideTo(1);
    await sleep(200);
    equal('再拉开，和上次一样', await still(), after);
    await press('还原');
    await until('还原之后标记回来', async () => (await pins()) === all);
    equal('视角也回到打开时', await still(), opened);
    // 人自己挪过，就从人挪到的地方算：不拉回去，关掉也不动。
    await slideTo(1);
    await sleep(200);
    await still();
    const wheel = await evaluate(view(), `(() => { const surface = document.querySelector('#root .wb-surface').getBoundingClientRect(); return { x: surface.left + surface.width / 2, y: surface.top + Math.min(100, surface.height / 2) }; })()`);
    await h.cdp.send('Input.dispatchMouseEvent', { type: 'mouseWheel', x: wheel.x, y: wheel.y, deltaX: 0, deltaY: 12 }, h.viewInput());
    await sleep(200);
    const own = await still();
    if (own === after) throw new Error('滚轮没挪动视角');
    await slideTo(0);
    await sleep(200);
    equal('从人挪到的地方算', await still(), own);
    await press('还原');
    await sleep(200);
    equal('还原也不拉走', await still(), own);
    await close();
    await sleep(200);
    equal('关掉也留在人挪到的地方', await still(), own);
    await fit();
    equal('回到最初', await still(), home);
    await open('spacing');
    await still();
    await close();
    equal('关掉面板回到原处', await still(), home);
    // 看着效果直接关掉：标记回来，视角也回来。
    await open('spacing');
    await slideTo(1);
    await still();
    equal('又让开了', await pins(), 0);
    await close();
    await until('标记回来', async () => (await pins()) === all);
    equal('视角回到原处', await still(), home);
    // 只改到一头的时候，另一头原来看得见的也留着：不能为了露出它，把和它一起看的挤出去。
    const far = { id: 'far', kind: 'choice', label: '最后一张', value: 'no', options: [{ value: 'no', label: '不动' }, { value: 'last', label: '挪远' }, { value: 'all', label: '一起降一点' }] };
    await setProposals({ spacing: { ...panels.spacing, presets: [], controls: [far], compute: source((inputs) => (inputs.far === 'no' ? [] : inputs.far === 'last' ? [{ op: 'update', path: 'elements/c4', patch: { x: 2600 } }] : ['c1', 'c2', 'c3', 'c4'].map((one) => ({ op: 'update', path: `elements/${one}`, patch: { y: 210 } })))) } });
    await open('spacing');
    await still();
    await sleep(400);
    await h.clickDeep('.cds-tune-segment, .cds-tune-card', '挪远');
    await until('「采纳」亮了', canAdopt);
    await sleep(200);
    await still();
    equal('挪远的看得见，没动的也还在', await outOfSight(['c1', 'c2', 'c3', 'c4']), []);
    const both = await shot('22-sight-kept');
    await close();
    equal('视角又回到原处', await still(), home);
    return `${Math.round(zoom(home) * 100)}% → 松手后 ${Math.round(zoom(after) * 100)}%，关掉回到 ${Math.round(zoom(home) * 100)}%；${all} 个标记让开又回来；截图 ${picture}、${both}`;
  });

  await step('proposal-offer', '默认取值就改白板的面板：打开直接看到效果、不写，「还原」「采纳」可点，改到的不压在面板下面；Esc 一下收掉，白板和视角回原样', async () => {
    await startOver();
    await fit();
    await setProposals({ spacing: { ...panels.spacing, controls: panels.spacing.controls.map((control) => ({ ...control, value: 112 })) } });
    const [was, counts, home] = [await drawn(), await written(), await still()];
    // 打开就画着效果时也一样：焦点在面板里（点过按钮）或落空（什么都没点），Esc 一下就收。
    const shut = async () => {
      await key('Escape', 'Escape', 27);
      await until('Esc 一下就收了', async () => !(await blockOpen()), 3000);
      await h.center('#root [data-wb-id]');
    };
    await open('spacing');
    await until('没碰控件就画出效果', canAdopt);
    await sleep(500);
    await still();
    equal('「还原」「采纳」可点', await evaluate(view(), `${h.DEEP}('[data-tune-panel] .cds-tune-actions button').map((node) => node.disabled)`), [false, false]);
    if (JSON.stringify(await drawn(['c4'])) === JSON.stringify({ c4: was.c4 })) throw new Error('白板没有变');
    equal('改到的都看得全', await outOfSight(['c1', 'c2', 'c3', 'c4', 's1']), []);
    equal('只是看，没有写入', await written(), counts);
    const picture = await shot('21-offer');
    await press('还原');
    await until('还原之后白板回原样', async () => JSON.stringify(await drawn()) === JSON.stringify(was));
    await shut();
    await open('spacing');
    await until('重开又画出来', canAdopt);
    await shut();
    // 焦点不在面板里（落在页面上）也一样。
    await open('spacing');
    await until('又画出来', canAdopt);
    await sleep(200);
    await evaluate(view(), "(() => { let at = document.activeElement; while (at?.shadowRoot?.activeElement) at = at.shadowRoot.activeElement; at?.blur?.(); })()");
    await shut();
    equal('关掉白板回原样', await drawn(), was);
    equal('视角回到打开前', await still(), home);
    equal('一直没有写入', await written(), counts);
    await setProposals();
    return `打开就看到间距 112 的效果，四张卡片和分区都露着；截图 ${picture}`;
  });

  await step('proposal-undo-kept', '采纳之后别人又改了其中一处：撤销只退没再被改过的，别人的留着；重做也不盖掉', async () => {
    await startOver();
    await setProposals();
    await open('spacing');
    await slideTo(0.9);
    await adopt();
    await until('已采纳', async () => (await note()).startsWith('已采纳'));
    const adopted = await h.moduleDoc('elements/c2');
    await h.agentWrite('elements/c4', { x: 1100, text: '助手改过' });
    await until('助手的改动画出来了', async () => (await drawn(['c4'])).c4.includes('助手改过'));
    await undo();
    await until('没被改过的退回去了', async () => (await h.moduleDoc('elements/c2')).x === 288);
    const [s1, c4] = [await h.moduleDoc('elements/s1'), await h.moduleDoc('elements/c4')];
    equal('助手后来改的留着', [c4.x, c4.text], [1100, '助手改过']);
    equal('分区退回去了', s1.w, 992);
    await redo();
    await until('重做回来了', async () => (await h.moduleDoc('elements/c2')).x === adopted.x);
    equal('重做没盖掉助手的', (await h.moduleDoc('elements/c4')).x, 1100);
    return `撤销后第二张卡片 ${adopted.x} → 288，最后一张留在助手放的 1100；重做后仍是 1100`;
  });

  await step('proposal-undo-order', '只换叠放先后的采纳：撤销一次回到采纳前（退的不是更早那一笔），重做回来；同时挪了东西也只是一步', async () => {
    // 一块盖在第一张卡片上的底牌（排在最后，画在最上面），面板把它放到最下面。
    const covered = [...fixture, { type: 'shape', id: 'bg', kind: 'rounded', x: 30, y: 190, w: 220, h: 140, color: 'pink', text: '' }];
    const under = (moved) => ({
      title: '底牌放到下面', controls: [{ id: 'under', kind: 'toggle', label: '放到最下面', value: false }],
      compute: source(function (inputs, artifact) {
        if (!inputs.under) return [];
        const order = artifact.docs['board/meta'].order;
        return [{ op: 'update', path: 'board/meta', patch: { order: ['bg', ...order.filter((one) => one !== 'bg')] } }];
      }).replace('return [{', moved ? "return [{ op: 'update', path: 'elements/c4', patch: { x: 900 } }, {" : 'return [{'),
    });
    const order = async () => (await h.moduleDoc('board/meta')).order;
    const facts = [];
    for (const moved of [false, true]) {
      await close();
      await startOver(covered);
      await setProposals({ spacing: under(moved) });
      // 人先做一步：撤销键要是退掉了它，就是采纳没有记成自己的一步。
      const version = await buffer.version(id);
      await evaluate(view(), "document.querySelector('.wb-surface').focus()");
      await h.mouseClick(await h.center(`#root [data-wb-id="${await h.visibleElement(['n1', 'n2'])}"]`));
      await sleep(150);
      await key('ArrowUp', 'ArrowUp', 38);
      await until('人自己的一步写进去了', async () => (await buffer.version(id)) > version);
      await settled();
      await key('Escape', 'Escape', 27);
      const state = async () => [await order(), (await h.moduleDoc('elements/c4')).x, await h.moduleDoc('elements/n1'), await h.moduleDoc('elements/n2')];
      const before = await state();
      await open('spacing');
      await h.clickDeep('[data-tune-panel] .cds-tune-switch');
      await adopt();
      await until('已采纳', async () => (await note()).startsWith('已采纳'));
      await settled();
      const after = await state();
      equal('底牌排到了最前', after[0][0], 'bg');
      await undo();
      await until('撤销一次回到采纳前', async () => JSON.stringify(await state()) === JSON.stringify(before));
      await settled();
      await redo();
      await until('重做一次回到采纳后', async () => JSON.stringify(await state()) === JSON.stringify(after));
      await settled();
      facts.push(moved ? '挪卡片加换先后是一步' : '只换先后是一步');
    }
    return facts.join('；');
  });

  await step('proposal-redo-recipient', '白板请重做：更换助手后同一条消息交给新会话', async () => {
    await startOver();
    await setProposals();
    const thread = threads.spacing;
    const before = h.told.length;
    await evaluate(view(), `(async () => {
      const host = await openartifacts.use('proposals');
      const recipients = await openartifacts.use('recipients');
      await recipients.refresh();
      if (!recipients.choose(${JSON.stringify(h.SESSION)})) throw Error('选不到本会话');
      const panel = host.list().find((p) => p.thread === ${JSON.stringify(thread)});
      if (!await host.askRedo(panel.id)) throw Error('第一次没有送到');
      if (!recipients.choose(${JSON.stringify(h.OTHER)})) throw Error('选不到第二个会话');
      if (!await host.askRedo(panel.id)) throw Error('第二次没有送到');
      recipients.choose(${JSON.stringify(h.SESSION)});
    })()`);
    equal('收件人', h.told.slice(before).map(({ session }) => session), [h.SESSION, h.OTHER]);
  });

  await step('proposal-outside', '看效果时助手改了白板：按现在的样子重算，写一行小字；人自己动了也一样', async () => {
    await startOver();
    await setProposals();
    await open('spacing');
    await slideTo(0.2);
    await until('「采纳」亮了', canAdopt);
    const gap = await gapNow();
    await h.agentWrite('elements/c1', { x: 30, text: '提前冻结' });
    await until('小字写着重算了', async () => (await note()).includes('白板变了，效果已按现在的样子重算'));
    const shown = await drawn(['c1', 'c2']);
    if (!shown.c1.includes('提前冻结')) throw new Error('助手的改动没画出来');
    equal('按新的位置重新排', [await h.moduleDoc('elements/c2').then((one) => one.x), shown.c2.includes(`${230 + gap}px`)], [288, true]);
    const picture = await shot('4-recomputed');
    await adopt();
    await until('已采纳', async () => (await note()).startsWith('已采纳'));
    equal('采纳的是重算后的', (await h.moduleDoc('elements/c2')).x, 230 + gap);
    return `第一张卡片挪到 30 之后，第二张跟到 ${230 + gap}；截图 ${picture}`;
  });

  await step('proposal-gone', '要动的元素没了：写明算不出来，白板照真的样子画，不能采纳；放回来又能调', async () => {
    await startOver();
    await setProposals();
    await open('spacing');
    await slideTo(0.2);
    await until('「采纳」亮了', canAdopt);
    const c4 = await h.moduleDoc('elements/c4');
    await h.personWrite([{ op: 'delete', path: 'elements/c4' }]);
    const said = await until('写明算不出来', async () => (await note()).startsWith('算不出来') && note());
    await until('算不出来，「采纳」灰了', async () => !(await canAdopt()));
    equal('第二张卡片回到真的位置', (await drawn(['c2'])).c2.includes('288px'), true);
    equal('报给模块一次', net.troubles.filter((one) => one.message.includes('c4')).length, 1);
    const { trouble } = await until('模块记下了', async () => (await h.proposals.list(id)).proposals.find((one) => one.thread === threads.spacing && one.trouble));
    equal('记的是出错和那一刻的取值', [trouble.reason, trouble.inputs.gap], ['error', await gapNow()]);
    const picture = await shot('5-problem');
    await h.personWrite([{ op: 'set', path: 'elements/c4', data: c4 }]);
    await until('又算出来了', canAdopt);
    return `「${said}」；截图 ${picture}`;
  });

  await step('proposal-unreadable', '算法交回白板放不进的元素：不画，写明是哪个，报给模块；歪一点的按规整后的样子画，也照这样写进去', async () => {
    await startOver();
    const by = { id: 'by', kind: 'slider', label: '挪多少', min: 0, max: 100, step: 1, value: 0 };
    const crooked = (compute) => ({ ...panels.spacing, controls: [by], compute: source(compute) });
    await setProposals({
      spacing: crooked((inputs) => (inputs.by === 0 ? [] : [{ op: 'update', path: 'elements/c1', patch: { x: 40 - inputs.by } }, { op: 'set', path: 'elements/link9', data: { type: 'arrow', from: 'c1' } }])),
      layout: crooked((inputs) => (inputs.by === 0 ? [] : [{ op: 'update', path: 'elements/n1', patch: { turn: 725, h: 1 } }, { op: 'set', path: 'elements/new1', data: { type: 'note', x: 900, y: 480, text: '新加的' } }])),
    });
    const [start, troubles] = [await drawn(), net.troubles.length];
    await open('spacing');
    await slideTo(0.8);
    const said = await until('写明算不出来', async () => (await note()).includes('放不进白板') && note());
    if (!said.includes('新加的箭头')) throw new Error(`没说是哪个：${said}`);
    equal('一点没画，也不能采纳', [await drawn(), await canAdopt()], [start, false]);
    equal('报给模块一次', net.troubles.slice(troubles).map((one) => one.message.includes('elements/link9')), [true]);
    const picture = await shot('21-unreadable');
    await open('layout');
    await slideTo(0.8);
    await until('「采纳」亮了', canAdopt);
    const effect = await drawn();
    await adopt();
    await until('已采纳', async () => (await note()).startsWith('已采纳'));
    await settled();
    equal('写进去的和看到的一样', await drawn(), effect);
    const [n1, made] = [await h.moduleDoc('elements/n1'), await h.moduleDoc('elements/new1')];
    return `「${said}」；歪的那张写成 turn ${n1.turn}、高 ${n1.h}，新的补成 ${made.w}×${made.h}；截图 ${picture}`;
  });

  await step('proposal-stale', '点「采纳」的当口白板变了：不写，重画，请人再看一眼；再点一次才写进去', async () => {
    await startOver();
    await setProposals();
    await open('spacing');
    await slideTo(0.2);
    await until('「采纳」亮了', canAdopt);
    const gap = await gapNow();
    net.beforeCommit = async () => {
      net.beforeCommit = null;
      await h.agentWrite('elements/c1', { x: 30 });
    };
    await adopt();
    await until('请人再看一眼', async () => (await note()).includes('白板刚变了，效果已经重画，再看一眼'));
    equal('没有写进去', (await h.moduleDoc('elements/c2')).x, 288);
    await until('效果按新的样子重画了', async () => (await drawn(['c2'])).c2.includes(`${230 + gap}px`));
    const picture = await shot('6-stale');
    await adopt();
    await until('已采纳', async () => (await note()).startsWith('已采纳'));
    equal('写进去的是重画后的', (await h.moduleDoc('elements/c2')).x, 230 + gap);
    return `第一次回答 409，第二次写成；截图 ${picture}`;
  });

  await step('proposal-lost-answer', '提交写成了而回答丢了：用同一个编号重交，不写两遍', async () => {
    await startOver();
    await setProposals();
    await open('spacing');
    await slideTo(0.9);
    const [version, commits] = [await buffer.version(id), net.commits.length];
    net.loseCommit = true;
    await adopt();
    await until('已采纳', async () => (await note()).startsWith('已采纳'));
    const sent = net.commits.slice(commits);
    equal('交了两次、同一个编号、只写了一版', [sent.length, new Set(sent.map((one) => one.body.operation)).size, (await buffer.version(id)) - version], [2, 1, 1]);
    return '第二次交回的是原来的回执';
  });

  await step('proposal-unsure', '一直没有回答：先写不确定，不占着人；连上以后写成了的一步退回，没写成的说一声、能再点；都不重交', async () => {
    // 页面里：提交没有回答（sent：写成了，回答丢在路上；不然没送出去），钟拨过总时限；头一次查回执（查的就是这次提交）挂到 lit() 才回答。
    const dark = (sent) => evaluate(view(), `(() => {
      const real = window.fetch, clock = performance.now, gate = Promise.withResolvers();
      let asked = false;
      window.__lit = () => { window.fetch = real; gate.resolve(); };
      window.fetch = async (input, init) => {
        if (!asked && String(input).includes('/operations/')) { asked = true; await gate.promise; }
        if (!String(input).endsWith('/commit')) return real(input, init);
        if (${sent}) await real(input, init).catch(() => {});
        performance.now = () => clock.call(performance) + 60000;
        setTimeout(() => { delete performance.now; }, 50);
        throw new TypeError('断开');
      };
    })()`);
    const lit = () => evaluate(view(), 'window.__lit()');
    const unsure = '还不确定写进去没有，连上就查';
    await startOver();
    await setProposals();
    const start = await drawn();
    await open('spacing');
    await slideTo(0.9);
    const commits = net.commits.length;
    await dark(true);
    await adopt();
    await until('写着不确定', async () => (await note()) === unsure);
    const picture = await shot('9-unsure');
    await lit();
    await until('查到了，写着已采纳', async () => (await note()).startsWith('已采纳'));
    equal('只交过一次', net.commits.length - commits, 1);
    await undo();
    await until('一步退回', async () => JSON.stringify(await drawn()) === JSON.stringify(start));
    await settled();
    await slideTo(0.9);
    await dark(false);
    await adopt();
    await until('又写着不确定', async () => (await note()) === unsure);
    await lit();
    await until('说没写进去', async () => (await note()) === '刚才那次没写进去，可以再点「采纳」');
    equal('没有重交', net.commits.length - commits, 1);
    await adopt();
    await until('再点就采纳了', async () => (await note()).startsWith('已采纳'));
    await undo();
    await until('还是一步退回', async () => JSON.stringify(await drawn()) === JSON.stringify(start));
    return `截图 ${picture}`;
  });

  await step('proposal-reopen', '关掉面板恢复原样；再打开，控件停在上次的位置，效果也还在', async () => {
    await startOver();
    await setProposals();
    const start = await drawn();
    await open('spacing');
    await slideTo(0.85);
    await until('「采纳」亮了', canAdopt);
    const [effect, stood] = [await drawn(), await value()];
    await close();
    await until('关掉就恢复原样', async () => JSON.stringify(await drawn()) === JSON.stringify(start));
    await open('spacing');
    equal('控件停在上次的位置', await value(), stood);
    await until('效果也还在', async () => JSON.stringify(await drawn()) === JSON.stringify(effect));
    await press('还原');
    await until('还原', async () => JSON.stringify(await drawn()) === JSON.stringify(start));
    return `停在 ${stood}`;
  });

  await step('proposal-locked', '锁着的不动，写明有几个', async () => {
    await startOver();
    await setProposals();
    await h.agentWrite('elements/c4', { locked: true });
    await until('锁上了', () => h.deepHas('.wb-lock-mark, [data-wb-lock]').catch(() => true));
    await open('spacing');
    await sleep(400);
    const at = (await drawn(['c4'])).c4;
    await slideTo(0.2);
    const said = await until('写明有锁着的', async () => (await note()).includes('有 1 个锁着的没动') && note());
    equal('锁着的没动', (await drawn(['c4'])).c4, at);
    await adopt();
    await until('已采纳', async () => (await note()).includes('有 1 个锁着的没动') || (await note()).startsWith('已采纳'));
    equal('写进去的也没动它', (await h.moduleDoc('elements/c4')).x, 784);
    return `「${said}」；截图 ${await shot('7-locked')}`;
  });

  await step('proposal-linked-lock', '要连带删掉的箭头锁着：整批不写，照实说；解锁之后再点就写进去', async () => {
    await startOver();
    await setProposals({ spacing: {
      title: '删掉灰度这一步', controls: [{ id: 'keep', kind: 'choice', label: '灰度', options: [{ value: 'keep', label: '留着', writes: [] }, { value: 'drop', label: '去掉', writes: [{ op: 'delete', path: 'elements/c3' }] }], value: 'keep' }],
    } });
    await h.agentWrite('elements/a3', { locked: true });
    await open('spacing');
    await sleep(300);
    const [version, was] = [await buffer.version(id), await h.moduleElements()];
    await h.clickDeep('.cds-tune-segment', '去掉');
    await until('「采纳」亮了', canAdopt);
    await adopt();
    const said = await until('说明没写', async () => (await note()).startsWith('没能采纳') && note());
    equal('回答是 locked', [net.commits.at(-1).status, net.commits.at(-1).answer.error.code], [409, 'locked']);
    equal('什么都没写', [await buffer.version(id), await h.moduleElements()], [version, was]);
    const missing = async () => {
      const there = new Set((await h.moduleElements()).map((one) => one.path));
      return ['c3', 'a2', 'a3'].filter((elem) => !there.has(`elements/${elem}`));
    };
    const picture = await shot('12-linked-lock');
    await h.agentWrite('elements/a3', { locked: false });
    await sleep(600); // 等效果照解了锁的重算：没重算就点，算别处刚改了要删的那一个，会请人再看一眼
    await adopt();
    await until('解锁之后写进去了', async () => (await note()).startsWith('已采纳'));
    equal('卡片和连着的箭头都没了', await missing(), ['c3', 'a2', 'a3']);
    await undo();
    await until('撤销一次，卡片和箭头都回来', async () => (await missing()).length === 0);
    await settled();
    return `「${said}」；截图 ${picture}`;
  });

  await step('proposal-pad', '方块加滑块：拖方块两个感觉一起变，箭头键也能调', async () => {
    await startOver();
    await setProposals();
    await open('feel');
    await sleep(400);
    const start = await drawn();
    const area = await rectOf('[data-tune-pad]');
    const seen = await drag({ x: area.left + area.width / 2, y: area.bottom - 2 }, { x: area.left + area.width * 0.85, y: area.top + area.height * 0.3 }, 6, () => leftOf('n4'));
    if (new Set(seen).size < 4) throw new Error(`方块拖动时白板没跟着变：${seen}`);
    await slideTo(0.8);
    await until('「采纳」亮了', canAdopt);
    const picture = await shot('8-pad');
    const names = await evaluate(view(), `${h.DEEP}('[data-tune-panel] [role="slider"]').map((node) => node.getAttribute('aria-label'))`);
    equal('每个方向都有名字', names, ['版面，从紧凑到疏朗', '版面，从规整到随意', '主次，从一视同仁到突出第一个']);
    await evaluate(view(), `${h.DEEP}('[data-tune-pad] [role="slider"]')[0].focus()`);
    const now = () => evaluate(view(), `${h.DEEP}('[data-tune-pad] [role="slider"]').map((node) => Number(node.getAttribute('aria-valuenow')))`);
    const [x, y] = await now();
    await key('ArrowLeft', 'ArrowLeft', 37);
    await key('ArrowDown', 'ArrowDown', 40);
    await until('箭头键左右、上下各动一格', async () => JSON.stringify(await now()) === JSON.stringify([x - 2, y - 2]));
    await adopt();
    await until('已采纳', async () => (await note()).startsWith('已采纳'));
    const said = await note();
    await undo();
    await until('一步退回', async () => JSON.stringify(await drawn()) === JSON.stringify(start));
    return `「${said}」；截图 ${picture}`;
  });

  await step('proposal-cards', '三选一的卡片：点哪个就看到哪个，回到「一行」就是原样', async () => {
    await startOver();
    await setProposals();
    await open('layout');
    await sleep(400);
    const start = await drawn();
    await h.clickDeep('.cds-tune-card', '两行');
    await until('白板变了', async () => (await drawn(['c3'])).c3 !== start.c3);
    await until('「采纳」亮了', canAdopt);
    const picture = await shot('9-cards');
    await evaluate(view(), `${h.DEEP}('.cds-tune-card input')[1].focus()`);
    await key('ArrowUp', 'ArrowUp', 38);
    await until('箭头键选回「一行」，就是原样', async () => JSON.stringify(await drawn()) === JSON.stringify(start));
    await until('和现在一样，「采纳」灰了', async () => !(await canAdopt()));
    return `截图 ${picture}`;
  });

  if (!h.IOS) await step('proposal-peek', '鼠标停在选项上：画面先是它的样子，挪到旁边那项直接换过去，移开一点不差地回来；没有写入，「采纳」不亮', async () => {
    await startOver();
    await setProposals();
    await open('layout');
    await sleep(400);
    const [start, counts] = [await drawn(), await written()];
    const hover = async ({ x, y }) => h.cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y }, h.viewInput());
    const cards = await evaluate(view(), `${h.DEEP}('.cds-tune-card').map((card) => { const { left, top, width, height } = card.getBoundingClientRect(); return { x: left + width / 2, y: top + height / 2 }; })`);
    const looks = [];
    for (const card of cards.slice(1)) {
      await hover(card);
      const last = looks.at(-1) ?? JSON.stringify(start);
      await until('停上去白板先变', async () => JSON.stringify(await drawn()) !== last);
      // 记着的就是这一档定下来的样子。
      await sleep(150);
      looks.push(JSON.stringify(await drawn()));
    }
    const picture = await shot('9-peek');
    equal('选着的还是第一项', await evaluate(view(), `${h.DEEP}('.cds-tune-card input').findIndex((one) => one.checked)`), 0);
    equal('「采纳」没亮', await canAdopt(), false);
    await hover({ x: cards[0].x, y: 5 });
    await until('移开就回来', async () => JSON.stringify(await drawn()) === JSON.stringify(start));
    equal('没有写入', await written(), counts);
    // 停上去看的和点下去的一样。
    await h.mouseClick(cards.at(-1));
    await until('点下去', canAdopt);
    equal('和先看的一样', JSON.stringify(await drawn()), looks.at(-1));
    return `先看过 ${looks.length} 档；截图 ${picture}`;
  });

  await step('proposal-outline', '描出动了哪几处：停在选项上（iPhone 点一下）描它和选着的那一档差在哪，停在名字上描它管着的；框正好套着；移开、到点就收', async () => {
    await startOver();
    await setProposals({ every: { title: '描边', controls: [
      { id: 'order', kind: 'choice', label: '排法', options: [{ value: 'row', label: '一行' }, { value: 'low', label: '压低' }], value: 'row' },
      { id: 'card', kind: 'choice', label: '卡片', options: [{ value: 'same', label: '四张' }, { value: 'less', label: '去掉一张' }], value: 'same' },
    ], compute: `(inputs, artifact, kit) => kit.merge(inputs.order === 'low' ? kit.moveTo({ c1: { y: 260 }, c2: { y: 260 } }) : [], inputs.card === 'less' ? [{ op: 'delete', path: 'elements/c4' }, { op: 'set', path: 'elements/new1', data: { type: 'note', x: 40, y: 700, w: 160, h: 120, text: '新的', color: 'yellow' } }] : [])` } });
    await open('every');
    await sleep(400);
    // 描的框和它那样东西差多远（像素）；去掉的那样板上没有了，只报在哪。
    const rings = () => evaluate(view(), `[...document.querySelectorAll('#root [data-tune-outline]')].map((ring) => {
      const at = ring.getBoundingClientRect(), id = ring.dataset.wbFor;
      const node = document.querySelector('#root .wb-surface [data-wb-id="' + id + '"]'), its = (node?.closest('[data-wb-type]') ?? node)?.getBoundingClientRect();
      const off = its ? Math.max(Math.abs(at.left + at.width / 2 - its.left - its.width / 2), Math.abs(at.top + at.height / 2 - its.top - its.height / 2)) : null;
      return [ring.dataset.tuneOutline, id, off !== null && off < 3 ? 'on' : off, at.width > 20 && at.height > 20];
    }).sort((a, b) => (a[1] < b[1] ? -1 : 1))`);
    const at = (selector, label) => evaluate(view(), `(() => { const node = ${h.DEEP}('${selector}').find((one) => one.textContent.includes('${label}')); const { left, top, width, height } = node.getBoundingClientRect(); return { x: left + width / 2, y: top + height / 2 }; })()`);
    const go = async (selector, label) => {
      const spot = await at(selector, label);
      if (!h.IOS) return h.cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', ...spot }, h.viewInput());
      // 亮一下只认手指。
      await h.cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [spot] }, h.viewInput());
      await h.cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] }, h.viewInput());
    };
    const shows = async (what, wanted) => {
      let now;
      await until(what, async () => JSON.stringify(now = await rings()) === JSON.stringify(wanted), 5000).catch(() => { throw new Error(`${what}：${JSON.stringify(now)}`); });
    };
    await go('.cds-tune-segment', '压低');
    await shows('描压低的两张', [['changed', 'c1', 'on', true], ['changed', 'c2', 'on', true]]);
    const picture = await shot('9-outline');
    if (h.IOS) await shows('到点收了', []);
    await go('.cds-tune-segment', '去掉一张');
    // iPhone 上「压低」已经选着了：描的还是只有这一下换的。
    await shows('去掉的、新加的', [['removed', 'c4', null, true], ['added', 'new1', 'on', true]]);
    const other = await shot('9-outline-gone');
    if (h.IOS) await shows('到点收了', []);
    await go('.cds-tune-name', '排法');
    await shows('名字管着的', [['governed', 'c1', 'on', true], ['governed', 'c2', 'on', true]]);
    if (!h.IOS) await h.cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 5, y: 5 }, h.viewInput());
    await shows('收了', []);
    return `截图 ${picture} ${other}`;
  });

  await step('proposal-asides', '停手以后面板说的两句：拨了却不起作用的那一项底下写听谁的；合起来压住了提醒一行，点「看看」那两样亮一下、在看得见的地方；放回去都没', async () => {
    await startOver();
    await setProposals({ every: { title: '两句', controls: [
      { id: 'gap', kind: 'choice', label: '间距', options: [{ value: 'as', label: '原样' }, { value: 'wide', label: '拉开' }], value: 'as' },
      { id: 'density', kind: 'choice', label: '密度', options: [{ value: 'as', label: '不管' }, { value: 'tight', label: '紧凑' }], value: 'as' },
      { id: 'grow', kind: 'toggle', label: '放大头一张', value: false },
    ], compute: `(inputs, artifact, kit) => kit.merge(inputs.density === 'tight' ? kit.moveTo({ c2: { x: 246 } }) : inputs.gap === 'wide' ? kit.moveTo({ c2: { x: 310 } }) : [], inputs.grow ? kit.set('c1', { w: 235 }) : [])` } });
    await open('every');
    await sleep(400);
    const lines = () => evaluate(view(), `[...${h.DEEP}('.cds-tune-idle'), ...${h.DEEP}('.cds-tune-trouble > span')].filter((one) => one.getClientRects().length > 0).map((one) => one.textContent)`);
    const says = async (what, wanted) => {
      let now;
      const from = Date.now();
      await until(what, async () => JSON.stringify(now = await lines()) === JSON.stringify(wanted), 5000).catch(() => { throw new Error(`${what}：${JSON.stringify(now)}`); });
      return Date.now() - from;
    };
    await h.clickDeep('.cds-tune-segment', '拉开');
    await h.clickDeep('.cds-tune-segment', '紧凑');
    const idle = '这会儿不起作用，「紧凑」在管同一处';
    const took = await says('间距底下写了', [idle]);
    equal('写在间距那一项底下，照样能拨', await evaluate(view(), `(() => { const one = ${h.DEEP}('.cds-tune-idle')[0].closest('.cds-tune-control'); return [one.textContent.includes('间距'), one.dataset.off ?? null]; })()`), [true, null]);
    if (!h.IOS) await h.cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 5, y: 5 }, h.viewInput());
    await sleep(300);
    const picture = await shot('9-idle');
    await h.clickDeep('.cds-tune-switch');
    const names = (await evaluate(view(), "['c1', 'c2'].map((one) => document.querySelector('#root .wb-surface [data-wb-id=\"' + one + '\"]').textContent.trim().split('\\n')[0])"));
    let trouble;
    await until('提醒', async () => (trouble = (await lines()).find((one) => one.startsWith('这样拨，')))?.endsWith('压住了'));
    if (!h.IOS) await h.cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 5, y: 5 }, h.viewInput());
    await sleep(300);
    const other = await shot('9-trouble');
    equal('采纳照样能点', await canAdopt(), true);
    await h.clickDeep('.cds-tune-trouble .cds-tune-link');
    let rings;
    await until('那两样亮了', async () => (rings = await evaluate(view(), `[...document.querySelectorAll('#root [data-tune-outline]')].map((ring) => { const { left, top, right, bottom } = ring.getBoundingClientRect(); return [ring.dataset.wbFor, right > 0 && bottom > 0 && left < innerWidth && top < innerHeight]; }).sort()`)).length > 0);
    equal('亮的是压住的两张', rings, [['c1', true], ['c2', true]]);
    await until('到点收了', () => evaluate(view(), "document.querySelectorAll('#root [data-tune-outline]').length === 0"));
    await h.clickDeep('.cds-tune-segment', '不管');
    await says('放回去都没了', []);
    return `「${trouble}」（${names.join('、')}）；停手到那行字 ${took} 毫秒；截图 ${picture} ${other}`;
  });

  await step('proposal-grab', '看着效果拖一张被挪过的卡片：只写手上这一张，落点是看到的位置加拖动的距离', async () => {
    await startOver();
    // 第二张画在第四张真的位置上，第四张画在第二张的。
    await setProposals({ layout: { title: '换个位置', controls: [{ id: 'swap', kind: 'toggle', label: '二四对调', value: false }], compute: "(inputs, artifact, kit) => inputs.swap ? kit.moveTo({ c2: { x: 784, y: 200 }, c4: { x: 288, y: 200 } }) : []" } });
    await open('layout');
    await sleep(400);
    const start = await drawn();
    await h.clickDeep('.cds-tune-switch');
    await until('换了位置', async () => (await drawn(['c2'])).c2 !== start.c2);
    await still();
    const boxes = () => evaluate(view(), "['c1', 'c2'].map((one) => { const node = document.querySelector('#root .wb-surface [data-wb-id=\"' + one + '\"]'); const { left, top, width, height } = (node.closest('[data-wb-type]') ?? node).getBoundingClientRect(); return { left, top, width, height }; })");
    /** 画着这张卡片的地方里，上面没盖别的东西的一点。 */
    const onCard = (card) => evaluate(view(), `(() => {
      const node = document.querySelector('#root .wb-surface [data-wb-id="${card}"]'); const box = (node.closest('[data-wb-type]') ?? node).getBoundingClientRect();
      for (const fy of [0.5, 0.25, 0.75]) for (const fx of [0.5, 0.25, 0.75]) {
        const x = box.left + box.width * fx, y = box.top + box.height * fy;
        if (document.elementFromPoint(x, y)?.closest('[data-wb-id]')?.dataset.wbId === '${card}') return { x, y };
      }
      return null;
    })()`);
    const [one, two] = await boxes();
    const zoom = one.width / 200; // c1 没被挪：拿它当尺子
    const seen = { x: 40 + (two.left - one.left) / zoom, y: 200 + (two.top - one.top) / zoom };
    const from = await onCard('c2');
    if (!from) throw new Error('画出来的第二张被别的东西盖住，按不到');
    const docs = async () => Object.fromEntries((await buffer.snapshot(id)).documents.filter((doc) => doc.path.startsWith('elements/')).map((doc) => [doc.path.slice(9), doc.data]));
    const was = await docs();
    const by = { x: 30, y: 60 };
    const frame = () => evaluate(view(), 'new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)))');
    if (h.IOS) {
      const touch = (type, at) => h.cdp.send('Input.dispatchTouchEvent', { type, touchPoints: at ? [{ x: at.x, y: at.y }] : [], modifiers: type === 'touchStart' ? 0 : MOD }, h.viewInput());
      await touch('touchStart', from);
      await sleep(700); // 按住拿起来
      for (let n = 1; n <= 6; n++) await touch('touchMove', { x: from.x + (by.x * n) / 6, y: from.y + (by.y * n) / 6 }), await frame();
      await touch('touchEnd');
    } else {
      const mouse = (type, at, modifiers) => h.cdp.send('Input.dispatchMouseEvent', { type, x: at.x, y: at.y, button: 'left', buttons: type === 'mouseReleased' ? 0 : 1, clickCount: 1, modifiers }, h.viewInput());
      await mouse('mousePressed', from, 0);
      for (let n = 1; n <= 6; n++) await mouse('mouseMoved', { x: from.x + (by.x * n) / 6, y: from.y + (by.y * n) / 6 }, MOD), await frame();
      await mouse('mouseReleased', { x: from.x + by.x, y: from.y + by.y }, MOD);
    }
    await sleep(300);
    await settled();
    const now = await docs();
    const changed = Object.keys({ ...was, ...now }).filter((one) => JSON.stringify(was[one]) !== JSON.stringify(now[one]));
    equal('文件里只有手上那张变了', changed, ['c2']);
    const want = { x: seen.x + by.x / zoom, y: seen.y + by.y / zoom };
    if (Math.abs(now.c2.x - want.x) > 1 || Math.abs(now.c2.y - want.y) > 1) throw new Error(`落点：应为 (${want.x.toFixed(1)}, ${want.y.toFixed(1)})，实际 (${now.c2.x}, ${now.c2.y})`);
    const said = `c2 写到 (${Math.round(now.c2.x)}, ${Math.round(now.c2.y)})，其余没动`;
    if (h.IOS) return said;
    // 效果按现在的样子重算过了，c2 又画在第四张的位置上：按住 ⌥ 拖出一份，再用方向键挪第四张。
    await sleep(500);
    await still();
    const [first, second] = await boxes();
    const scale = first.width / 200;
    const shown = { x: 40 + (second.left - first.left) / scale, y: 200 + (second.top - first.top) / scale };
    const grab = await onCard('c2');
    const mouse = (type, at, modifiers) => h.cdp.send('Input.dispatchMouseEvent', { type, x: at.x, y: at.y, button: 'left', buttons: type === 'mouseReleased' ? 0 : 1, clickCount: 1, modifiers }, h.viewInput());
    await mouse('mousePressed', grab, 1);
    for (let n = 1; n <= 6; n++) await mouse('mouseMoved', { x: grab.x + (by.x * n) / 6, y: grab.y + (by.y * n) / 6 }, 1 | MOD), await frame();
    await mouse('mouseReleased', { x: grab.x + by.x, y: grab.y + by.y }, 1 | MOD);
    await sleep(300);
    await settled();
    const copied = await docs();
    const added = Object.keys(copied).filter((one) => !(one in now));
    equal('原来的都没动，只多一张', [added.length, Object.keys(now).filter((one) => JSON.stringify(now[one]) !== JSON.stringify(copied[one]))], [1, []]);
    const copy = copied[added[0]];
    if (Math.abs(copy.x - shown.x - by.x / scale) > 1 || Math.abs(copy.y - shown.y - by.y / scale) > 1) throw new Error(`副本落点：应在 (${(shown.x + by.x / scale).toFixed(1)}, ${(shown.y + by.y / scale).toFixed(1)})，实际 (${copy.x}, ${copy.y})`);
    // 第四张画在 (288, 200)，真的在 (784, 200)。
    await sleep(500);
    await still();
    await h.mouseClick(await onCard('c4'));
    // 焦点还在面板的开关上：交还给白板，方向键才归它。
    await evaluate(view(), "document.activeElement?.blur?.(); document.querySelector('.wb-surface')?.focus()");
    await key('ArrowRight', 'ArrowRight', 39);
    await sleep(300);
    await settled();
    const nudged = await docs();
    equal('微移只写那一张，从看到的位置挪一步', [Object.keys(nudged).filter((one) => JSON.stringify(copied[one]) !== JSON.stringify(nudged[one])), nudged.c4.x, nudged.c4.y], [['c4'], 289, 200]);
    return `${said}；⌥ 复制落在看到的位置，方向键从看到的位置挪`;
  });

  await step('proposal-entry', '选中归面板管的那样：贴着的那一条最前面是滑杆，点了开那一块；看着效果拖开它，算法按放下处排', async () => {
    await startOver();
    await fit();
    // 拖过就带着放下处：c1 排在 c2 放下处往下一截；没拖过排在原地往下一截。
    const gap = { id: 'gap', kind: 'slider', label: '往下', min: 0, max: 40, step: 10, value: 0 };
    const { thread } = await h.tool('propose', { file: FILE, at: 'c2', say: '往下挪一点。', title: '跟着走', controls: [gap], compute: '(inputs, artifact) => [{ op: "update", path: "elements/c1", patch: { y: (artifact.arranged ? artifact.arranged.after.c2.y : 200) + inputs.gap } }]' });
    const slider = `document.querySelector('.ca-chrome .cc-pop [data-id="panel"]')`;
    const rectIn = (card) => evaluate(view(), `(() => { const node = document.querySelector('#root .wb-surface [data-wb-id="${card}"]'); const { left, top, width, height } = (node.closest('[data-wb-type]') ?? node).getBoundingClientRect(); return { left, top, width, x: left + width / 2, y: top + height / 2 }; })()`);
    const middle = (node) => evaluate(view(), `(() => { const { left, top, width, height } = (${node}).getBoundingClientRect(); return { x: left + width / 2, y: top + height / 2 }; })()`);
    await until('页面拿到这块面板', () => h.deepHas(`[data-comment-pin="${thread}"]`));
    await h.mouseClick(await rectIn('n1'));
    await sleep(300);
    equal('不归面板管的没有滑杆', await evaluate(view(), `Boolean(${slider})`), false);
    await evaluate(view(), "document.querySelector('.wb-surface')?.focus()");
    await key('Escape', 'Escape', 27);
    const handles = () => evaluate(view(), "[...document.querySelectorAll('.wb-handle')].filter((node) => node.getClientRects().length).length");
    await h.mouseClick(await rectIn('c2'));
    await until('贴着的那一条上有滑杆', () => evaluate(view(), `Boolean(${slider}?.getClientRects().length)`));
    equal('没在看效果时有把手', (await handles()) > 0, true);
    equal('它排在最前面', await evaluate(view(), `${slider} === [...document.querySelector('.ca-chrome .cc-pop').querySelectorAll('button')].find((node) => node.getClientRects().length)`), true);
    await h.mouseClick(await middle(slider));
    await until('开了那一块', blockOpen);
    await until('开的是它的面板', async () => (await panelText()).includes('往下'));
    await slideTo(1);
    /** c1 画在比 c2 低多少（白板单位）。 */
    const lower = async () => {
      const [one, two] = [await rectIn('c1'), await rectIn('c2')];
      return Math.round((one.top - two.top) / (two.width / 200));
    };
    await until('效果画着', async () => Math.abs((await lower()) - 40) <= 2);
    await still();
    const from = await rectIn('c2');
    const by = 90;
    const frame = () => evaluate(view(), 'new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)))');
    if (h.IOS) {
      const touch = (type, at) => h.cdp.send('Input.dispatchTouchEvent', { type, touchPoints: at ? [{ x: at.x, y: at.y }] : [] }, h.viewInput());
      await touch('touchStart', from);
      await sleep(700); // 按住拿起来
      for (let n = 1; n <= 6; n++) await touch('touchMove', { x: from.x, y: from.y + (by * n) / 6 }), await frame();
      await touch('touchEnd');
    } else {
      const mouse = (type, at) => h.cdp.send('Input.dispatchMouseEvent', { type, x: at.x, y: at.y, button: 'left', buttons: type === 'mouseReleased' ? 0 : 1, clickCount: 1, modifiers: type === 'mousePressed' ? 0 : MOD }, h.viewInput());
      await mouse('mousePressed', from);
      for (let n = 1; n <= 6; n++) await mouse('mouseMoved', { x: from.x, y: from.y + (by * n) / 6 }), await frame();
      await mouse('mouseReleased', { x: from.x, y: from.y + by });
    }
    await sleep(300);
    await settled();
    const dropped = (await buffer.snapshot(id)).documents.find((doc) => doc.path === 'elements/c2').data.y;
    if (dropped <= 220) throw new Error(`c2 没拖下去：${dropped}`);
    await until('按放下处重排，c1 还在它下面那么多', async () => Math.abs((await lower()) - 40) <= 2);
    // 看着效果时画得小的卡片不出把手（免得拖成改大小）。
    const narrow = (await rectIn('c2')).width < 80;
    equal('画得窄于 80 的不出把手', (await handles()) === 0, narrow);
    await close();
    const said = `c2 放在 y=${Math.round(dropped)}，预览里 c1 跟着排；看着效果时卡片宽 ${Math.round(from.width)}${narrow ? '，没有把手' : ''}`;
    await h.comments.remove(id, thread);
    return said;
  });

  await step('proposal-grab-comment', '看着效果放批注：落在看到的那张上', async () => {
    await startOver();
    await setProposals({ layout: { title: '换个位置', controls: [{ id: 'swap', kind: 'toggle', label: '二四对调', value: false }], compute: "(inputs, artifact, kit) => inputs.swap ? kit.moveTo({ c2: { x: 784, y: 200 }, c4: { x: 288, y: 200 } }) : []" } });
    await open('layout');
    await sleep(400);
    const start = await drawn();
    await h.clickDeep('.cds-tune-switch');
    await until('换了位置', async () => (await drawn(['c2'])).c2 !== start.c2);
    await still();
    await h.mouseClick(await h.center('#root .wb-surface [data-wb-id="c2"]'));
    if ((await drawn(['c2'])).c2 === start.c2) return '选中时效果已经收起：走不到';
    await h.hands.pop('say');
    await until('批注的输入框出现', () => h.deepHas('textarea'));
    await h.clickDeep('textarea');
    await h.cdp.send('Input.insertText', { text: '看着效果放的批注' }, h.viewInput());
    await sleep(150);
    // 只记下（回车是发给助手，发出去会在底下多一行进行中的请求，后面的项量不准高度）。
    await h.clickDeep('[data-cds-part=keep]');
    const thread = await until('模块里有这条批注', async () => (await h.comments.list(id)).threads.find((one) => one.messages[0]?.text === '看着效果放的批注'));
    await h.comments.setResolved(id, thread.id, true);
    // 新批注的气泡还开着：点「关闭」，不留给后面的项。
    if (await cards()) await h.clickDeep('[data-comment-card] button[aria-label="关闭"]');
    await until('气泡收了', async () => !(await cards()), 3000);
    equal('批注挂在看到的那张上', thread.anchor.split(' ')[0], '#wb-c2');
    return `挂在 ${thread.anchor}`;
  });

  await step('proposal-toast', '提示条不盖住面板上的「采纳」，也不盖住那一块：停在右边、停在底边都是', async () => {
    await startOver();
    await setProposals();
    await open('spacing');
    await press('紧凑');
    await until('「采纳」可点', canAdopt);
    await sleep(400);
    // 弄一条提示条出来：拖进来一个放不下的文件。
    await evaluate(view(), `(() => {
      const data = new DataTransfer();
      data.items.add(new File(['x'], '资料.zip', { type: 'application/zip' }));
      const surface = document.querySelector('#root .wb-surface'), at = surface.getBoundingClientRect();
      surface.dispatchEvent(new DragEvent('drop', { dataTransfer: data, bubbles: true, cancelable: true, clientX: at.left + 40, clientY: at.top + 120 }));
    })()`);
    await until('提示条出来了', () => h.deepHas('[data-toast]'));
    await sleep(600);
    const toast = await rectOf('[data-toast]');
    const block = await rectOf('.ca-chrome [data-block="tune"]');
    const adoptAt = await evaluate(view(), `(({ left, top, right, bottom }) => ({ left, top, right, bottom }))(${h.DEEP}('[data-tune-panel] .cds-tune-actions button').find((node) => node.textContent.includes('采纳')).getBoundingClientRect())`);
    const all = JSON.stringify({ toast, block, adopt: adoptAt });
    const picture = await shot('toast');
    if (!(toast.bottom <= adoptAt.top || toast.top >= adoptAt.bottom || toast.right <= adoptAt.left || toast.left >= adoptAt.right)) throw new Error(`提示条压着「采纳」：${all}`);
    if (!(toast.bottom <= block.top + 1 || toast.right <= block.left + 1)) throw new Error(`提示条压着那一块：${all}`);
    if (toast.top < 0 || toast.left < 0) throw new Error(`提示条出了屏：${all}`);
    await evaluate(view(), `${h.DEEP}('[data-toast] button').forEach((button) => button.click())`);
    return `提示条 ${Math.round(toast.top)}–${Math.round(toast.bottom)}，「采纳」${Math.round(adoptAt.top)}–${Math.round(adoptAt.bottom)}；截图 ${picture}`;
  });

  await step('proposal-swipe', '触屏上在滑杆上竖着滑是滚动，值不动；横着拖、点一下照常取值', async () => {
    if (!h.IOS) return '只在 iPhone 尺寸查';
    await startOver();
    await setProposals();
    await open('every');
    await sleep(400);
    const touch = (type, at) => h.cdp.send('Input.dispatchTouchEvent', { type, touchPoints: at ? [{ x: at.x, y: at.y }] : [] }, h.viewInput());
    const swipe = async (from, dx, dy) => {
      await touch('touchStart', from);
      for (let n = 1; n <= 8; n++) await touch('touchMove', { x: from.x + (dx * n) / 8, y: from.y + (dy * n) / 8 }), await sleep(16);
      await touch('touchEnd');
      await sleep(500);
    };
    const gap = () => evaluate(view(), `Number(${DEEP}('[data-tune-panel] .cds-tune-slider-thumb')[0].getAttribute('aria-valuenow'))`);
    const scrolled = () => evaluate(view(), `${REGION}.scrollTop`);
    /** 滑杆滚到面板中间，回答它上面靠右的一点（离现在的值远）。 */
    const onSlider = async () => {
      await reveal(`${DEEP}('[data-tune-panel] .cds-tune-slider')[0]`);
      await sleep(200);
      const track = await rectOf('[data-tune-panel] .cds-tune-slider');
      return { x: track.left + track.width * 0.8, y: track.top + track.height / 2, width: track.width, left: track.left };
    };
    let at = await onSlider();
    const [value0, scroll0] = [await gap(), await scrolled()];
    await swipe(at, 4, -90);
    equal('竖着滑不改值', await gap(), value0);
    if (!((await scrolled()) > scroll0)) throw new Error(`竖着滑没有滚动：${scroll0} → ${await scrolled()}`);
    at = await onSlider();
    await swipe(at, -at.width * 0.5, 3);
    const dragged = await gap();
    if (dragged === value0) throw new Error('横着拖没改值');
    at = await onSlider();
    await swipe(at, 0, 0);
    if ((await gap()) === dragged) throw new Error('点一下没取值');
    return `${value0} → 竖滑不动 → 横拖 ${dragged} → 点 ${await gap()}`;
  });

  await step('proposal-tone', '语气：在写好的几档之间换，白板上的字跟着换', async () => {
    await startOver();
    await setProposals();
    await open('tone');
    await sleep(400);
    const start = await drawn();
    await h.clickDeep('.cds-tune-segment', '轻松');
    await until('字换成轻松的', async () => (await drawn(['t3'])).t3.includes('断网也能接着干活啦'));
    const picture = await shot('13-tone');
    await adopt();
    await until('已采纳', async () => (await note()).startsWith('已采纳'));
    equal('写进去了', (await h.moduleDoc('elements/t3')).text.includes('断网也能接着干活啦'), true);
    await undo();
    await until('一步退回', async () => JSON.stringify(await drawn()) === JSON.stringify(start));
    await settled();
    return `「${await note() || '撤销后小字收了'}」；截图 ${picture}`;
  });

  await step('proposal-old-version', '开着面板去看旧版本：面板和效果都收起；点右上「调整」先回到现在再打开，拨到一半的还在', async () => {
    await startOver();
    await setProposals();
    const start = await drawn();
    const home = await still();
    await open('spacing');
    await slideTo(0.9);
    await until('「采纳」亮了', canAdopt);
    const tried = await value();
    const effect = JSON.stringify(await drawn());
    if (effect === JSON.stringify(start)) throw new Error('没画出效果');
    const sight = await still();
    await h.hands.look((await h.hands.versions()).at(-1).n);
    await until('面板收起了', async () => !(await blockOpen()));
    // 进旧版本位置和缩放不变：以点进去那一刻眼前的为准，不先跳回开面板之前。
    await sleep(600);
    equal('进旧版本时画面停在原处', await still(), sight);
    await h.clickDeep('.ca-chrome .cc-tr [data-id="tune"]');
    await until('回到现在、面板开了', async () => !(await h.hands.reviewing()) && (await blockOpen()));
    // 一次给了好几块，先开的是没看过的那块（docs/design.md「右上」）：按名字切回刚才那块。
    const mine = (await h.proposals.list(id)).proposals.find((one) => one.thread === threads.spacing).id;
    const tab = `.ca-chrome [data-block="tune"] [data-id="${mine}"]`;
    await evaluate(view(), `document.querySelector(${JSON.stringify(tab)}).scrollIntoView({ block: 'nearest', inline: 'center' })`);
    await h.clickDeep(tab);
    await until('拨到一半的还在', async () => (await value()) === tried && (await canAdopt()));
    await until('效果又画着', async () => JSON.stringify(await drawn()) === effect);
    // 再去看一次，这回自己回来：面板没开，白板是原样的。
    await h.hands.look((await h.hands.versions()).at(-1).n);
    await h.hands.back();
    equal('自己回来不带面板', await blockOpen(), false);
    await until('效果停掉了', async () => JSON.stringify(await drawn()) === JSON.stringify(start));
    return `拨到 ${tried}，看完旧版本点「调整」还是 ${tried}${sight === home ? '' : '；开面板时挪过的画面，进旧版本时没有跳回去'}`;
  });

  await step('proposal-version-stays', '窄屏上开着面板、画面被带过去了，从名字里点一版：画面停在点的那一刻眼前的地方', async () => {
    if (await evaluate(view(), 'innerWidth >= 640')) return '宽屏上块停右边，点版本不先收它';
    await startOver();
    await setProposals();
    // 卡片挪到下半屏：停在底下的块要盖住它们，打开面板就得把画面带过去。
    const low = await evaluate(view(), "({ bottom: document.querySelector('#root .wb-surface [data-wb-id=\"c1\"]').getBoundingClientRect().bottom, height: innerHeight })");
    await h.cdp.send('Input.dispatchMouseEvent', { type: 'mouseWheel', x: 30, y: Math.round(low.height / 2), deltaX: 0, deltaY: Math.round(low.bottom - (low.height - 130)) }, h.viewInput());
    const home = await still();
    await open('spacing');
    await sleep(600);
    const sight = await still();
    if (sight === home) throw new Error(`开面板时画面没挪，这一步没摆成：${sight}`);
    await h.hands.look((await h.hands.versions()).at(-1).n);
    await until('面板收起了', async () => !(await blockOpen()));
    await sleep(600);
    equal('进旧版本时画面停在原处', await still(), sight);
    await h.hands.back();
    return `开面板把画面带过去了（${home} → ${sight}），进旧版本没有跳回去`;
  });

  await step('proposal-late', '停在底下的那一块内容画得晚：先只有标题、说的那几张露着，画出来盖住了就让到看得见的地方，关掉回到原处；等的时候人滚过就不挪', async () => {
    const [width, height] = await evaluate(view(), '[innerWidth, innerHeight]');
    const size = async (to) => {
      if (h.IOS) return;
      await h.cdp.send('Emulation.setDeviceMetricsOverride', { width: to, height, deviceScaleFactor: 0, mobile: false }, h.page);
      await until(`视图宽 ${to}`, () => evaluate(view(), `innerWidth === ${to}`));
    };
    const ABOUT = ['c1', 'c2', 'c3', 'c4', 's1'];
    const top = () => evaluate(view(), `${BLOCK}.getBoundingClientRect().top`);
    const low = () => evaluate(view(), `Math.max(...${JSON.stringify(ABOUT)}.map((id) => document.querySelector('#root .wb-surface [data-wb-id="' + id + '"]').getBoundingClientRect().bottom))`);
    const wheel = (by) => h.cdp.send('Input.dispatchMouseEvent', { type: 'mouseWheel', x: 30, y: Math.round(height / 4), deltaX: 0, deltaY: Math.round(by) }, h.viewInput());
    const painted = () => h.deepHas('.cds-tune-block[data-state="panel"]');
    /** 过这么多帧：产品是数着帧等让位、再滑过去的，一帧多长不一定。 */
    const frames = (count) => evaluate(view(), `new Promise((done) => { let left = ${count}; const next = () => (left-- > 0 ? requestAnimationFrame(next) : done()); next(); })`);
    /** 用代码打开（点按里打开时 React 当场画完），扣住 React 排的活：外框只有标题。回答的函数放行，等里头画出来。 */
    const openBare = async (proposal) => {
      await evaluate(view(), `(() => {
        const post = MessagePort.prototype.postMessage, held = [];
        MessagePort.prototype.postMessage = function (...args) { args[0] === null ? held.push(() => post.apply(this, args)) : post.apply(this, args); };
        window.__late = () => { MessagePort.prototype.postMessage = post; for (const run of held.splice(0)) run(); };
        document.activeElement?.blur();
        window.__codaArtifacts.chrome.open('tune', ${JSON.stringify(proposal)});
      })()`);
      await until('那一块开了', blockOpen);
      return async () => {
        await evaluate(view(), 'window.__late()');
        await until('里头画出来了', painted);
      };
    };
    let release;
    try {
      await size(560);
      await startOver();
      await setProposals();
      await fit();
      const proposal = (await h.proposals.list(id)).proposals.find((one) => one.thread === threads.spacing).id;
      // 先照常开一次，量整块画出来以后停到哪。
      await open('spacing');
      await still();
      const edge = await top();
      await close();
      await still();
      // 说的那一片底下放到它的上沿往下一点：只有标题时露着，整块画出来就盖住。
      await wheel((await low()) - edge - 40);
      const home = await still();
      release = await openBare(proposal);
      await sleep(700); // 比「一直算不出是哪几张」的时限还长
      await frames(12);
      const bare = { top: await top(), low: await low(), painted: await painted() };
      if (bare.painted || !(bare.low <= bare.top && bare.low > edge)) throw new Error(`场面没摆出来：整块上沿 ${edge}，${JSON.stringify(bare)}`);
      equal('只有标题时露着，不挪', await still(), home);
      await release();
      release = null;
      await until('画出来以后让开、都露着', async () => (await cameraNow()) !== home && (await outOfSight(ABOUT)).length === 0).catch(async (error) => {
        await shot('late-covered');
        throw new Error(`${error.message}：${home} → ${await cameraNow()}，没露着的 ${await outOfSight(ABOUT)}，那一块上沿 ${await top()}`);
      });
      await still();
      const picture = await shot('late');
      await close();
      equal('关掉回到原处', await still(), home);
      // 等的时候人滚过：留在人滚到的地方。
      release = await openBare(proposal);
      await wheel(12);
      const own = await still();
      if (own === home) throw new Error('滚轮没挪动视角');
      await release();
      release = null;
      await frames(40);
      equal('人滚过就不挪', await still(), own);
      await close();
      equal('关掉也留在那里', await still(), own);
      return `只有标题时上沿 ${Math.round(bare.top)}，整块 ${Math.round(edge)}，说的那一片底边 ${Math.round(bare.low)}；截图 ${picture}`;
    } finally {
      if (release) await evaluate(view(), 'window.__late()').catch(() => {});
      await close().catch(() => {});
      await size(width);
      await fit();
    }
  });

  await step('proposal-replaced', '正开着旧面板，助手换了一块新的：效果先恢复原样，只显示新的', async () => {
    await startOver();
    await setProposals();
    const start = await drawn();
    await open('spacing');
    await slideTo(0.9);
    await until('「采纳」亮了', canAdopt);
    const cornersAway = () => evaluate(view(), 'window.__codaArtifacts.chrome.state.get().away');
    if (h.IOS) {
      await evaluate(view(), `(() => {
        const track = ${DEEP}('[data-tune-panel] .cds-tune-slider')[0];
        const { left, top, width, height } = track.getBoundingClientRect();
        for (const [type, offset] of [['pointerdown', 0], ['pointermove', 12]]) {
          track.dispatchEvent(new PointerEvent(type, { pointerId: 41, pointerType: 'touch',
            clientX: left + width * 0.7 + offset, clientY: top + height / 2, button: 0,
            bubbles: true, composed: true, cancelable: true }));
        }
      })()`);
      await until('按住滑杆藏起四角', cornersAway);
    }
    await h.tool('propose', { file: FILE, thread: threads.spacing, say: '再给一块。', ...panels.spacing, title: '再宽一档的间距' });
    // 名字在那一块的头上（几块时是一排名字里选中的那个）。
    await until('换成了新的', () => evaluate(view(), `(() => { const block = ${BLOCK}; return (block?.querySelector('[role="tab"][aria-selected="true"]') ?? block)?.textContent.includes('再宽一档的间距') ?? false; })()`));
    equal('只有一块', await evaluate(view(), `${h.DEEP}('[data-tune-panel]').length`), 1);
    await until('效果恢复原样', async () => JSON.stringify(await drawn()) === JSON.stringify(start));
    equal('新的一块还没碰过', [await value(), await canAdopt()], ['48 px', false]);
    if (h.IOS) await until('旧控件没有松手事件，四角也能回来', async () => !(await cornersAway()));
    await slideTo(0.2);
    await until('新的能调', canAdopt);
    return `截图 ${await shot('14-replaced')}`;
  });

  await step('proposal-agent-thread', '助手自己新开的批注（第一条就是助手写的）：滑杆形的标记、面板、批注列表都画得对', async () => {
    await startOver();
    await setProposals();
    const pin = await rectOf(`[data-comment-pin="${threads.tone}"]`);
    if (!(pin.width > 10)) throw new Error('没有画标记');
    equal('标记是滑杆形的', await h.deepHas(`[data-comment-pin="${threads.tone}"][data-opens="tune"]`), true);
    await open('tone');
    const text = (await h.deepText('[data-tune-panel]')).replace(/\s+/g, ' ');
    const from = await h.deepText('.cds-tune-from');
    if (!from.includes('公告的语气给你三档') || from.includes('占位')) throw new Error(`来自哪条批注写得不对：${from}`);
    const card = await shot('15-agent-thread');
    await close();
    await commentList();
    await until('打开批注列表', () => h.deepHas('[data-comments-panel]'));
    const rows = (await h.deepText('[data-comments-panel]')).replace(/\s+/g, ' ');
    if (!rows.includes('公告的语气给你三档') || rows.includes('占位')) throw new Error(`列表里那一条不对：${rows}`);
    const count = () => evaluate(view(), `Number(${h.DEEP}('[data-comments-send-all]')[0]?.dataset.count ?? 0)`);
    equal('最后一句是助手说的，没有要发的', await count(), 0);
    const list = await shot('16-agent-thread-list');
    /** 标着「还没发给助手」的几条说的话。 */
    const marked = () => evaluate(view(), `${h.DEEP}('[data-comments-panel] [aria-label="还没发给助手"]').map((node) => node.closest('[data-comment-row]').textContent)`);
    // 行上写的是最后一句。
    const unsentMark = async () => (await marked()).some((row) => row.includes('再正式一点'));
    equal('助手自己开的、发过的都没标「还没发」', await marked(), []);
    const said = await h.comments.reply(id, threads.tone, '再正式一点');
    await until('人回了一句，就能发了', async () => (await count()) === 1);
    equal('回了还没发，行上有点', await unsentMark(), true);
    await h.comments.remove(id, threads.tone, said.messages.at(-1).id);
    await until('那句删了又没有要发的', async () => (await count()) === 0);
    await commentList();
    await until('关上批注列表', async () => !(await h.deepHas('[data-comments-panel]')));
    // 从列表点开那一条，回一句、勾「发给助手」，照常送到会话。
    await close();
    await commentList();
    await h.clickDeep(`[data-comments-panel] [data-comment-row="${threads.tone}"]`);
    await until('点开了那一条', cards);
    // 气泡里不画面板，只有一张指过去的小卡片：点了开「调整」、气泡收起。
    equal('气泡里没有面板', await h.deepHas('[data-comment-card] [data-tune-panel]'), false);
    await until('气泡里有小卡片', () => h.deepHas(`[data-comment-card] [data-comment-panel]`));
    await h.clickDeep('[data-comment-card] [data-comment-panel]');
    await until('「调整」开了、气泡收起', async () => (await blockOpen()) && !(await cards()));
    await close();
    await commentList();
    await h.clickDeep(`[data-comments-panel] [data-comment-row="${threads.tone}"]`);
    await until('又点开了那一条', cards);
    const letters = h.told.length;
    await h.clickDeep('[data-comment-card] textarea');
    await h.cdp.send('Input.insertText', { text: '第三档再活泼一点' }, h.viewInput());
    await key('Enter', 'Enter', 13);
    await until('送到了会话', () => h.told.length === letters + 1 && h.told.at(-1).text.includes('第三档再活泼一点'));
    return `面板「${text.slice(0, 90)}」；截图 ${card}、${list}`;
  });

  await step('proposal-controls', '八种控件都在，键盘都能操作、都有名字；窄屏上点按区不小于 44px', async () => {
    await startOver();
    await setProposals();
    await open('every');
    await sleep(400);
    const picture = await shot('10-controls');
    const start = await drawn();
    // 装不下时按钮栏上沿有一道淡出，滚到底就没了。
    const below = () => h.deepHas('.cds-tune-block-foot[data-more]');
    const overflow = await evaluate(view(), `${REGION}.scrollHeight - ${REGION}.clientHeight`);
    equal('装不下才说下面还有', await below(), overflow > 8);
    await evaluate(view(), `${REGION}.scrollTop = 1e6`);
    await until('滚到底就不说了', async () => !(await below()));
    equal('到底了，最后一个控件露出来', await evaluate(view(), `${DEEP}('.cds-tune-control').at(-1).getBoundingClientRect().bottom <= ${DEEP}('.cds-tune-block-foot')[0].getBoundingClientRect().top + 8`), true);
    // 按钮不可点的时候量不出来：都弄成可点的。
    await press('紧凑');
    await reveal(`${h.DEEP}('.cds-tune-segment')[0]`);
    await h.clickDeep('.cds-tune-segment', '网格');
    await press('换一版');
    await until('「采纳」亮了', canAdopt);
    const small = await evaluate(view(), `(async () => {
      const all = ${h.DEEP};
      const region = all('.cds-tune-block-scroll')[0];
      const hit = (x, y) => { let at = document.elementFromPoint(x, y); while (at?.shadowRoot) { const inner = at.shadowRoot.elementFromPoint(x, y); if (!inner || inner === at) break; at = inner; } return at; };
      const bad = [];
      region.scrollTop = 0;
      await new Promise((done) => setTimeout(done, 100));
      for (const node of [...all('.cds-tune-from'), ...all('[data-tune-panel] .cds-tune-slider, [data-tune-pad], .cds-tune-segment, .cds-tune-row:has(.cds-tune-switch), .cds-tune-step, .cds-tune-swatch, .cds-tune-text, .cds-tune-presets button, .cds-tune-seed button, .cds-tune-card, .cds-tune-actions button')]) {
        { const at = node.getBoundingClientRect(), seen = region.getBoundingClientRect(); if (!node.closest('.cds-tune-block-foot')) region.scrollTop += (at.top + at.bottom - seen.top - seen.bottom) / 2; }
        for (let n = 0; n < 3; n++) await new Promise(requestAnimationFrame);
        const box = node.getBoundingClientRect(), x = box.left + box.width / 2, y = box.top + box.height / 2;
        const reach = (dx, dy) => { let n = 0; while (n < 40) { const at = hit(x + dx * (n + 1), y + dy * (n + 1)); if (!at || !(node === at || node.contains(at))) break; n++; } return n; };
        const size = [reach(-1, 0) + reach(1, 0) + 1, reach(0, -1) + reach(0, 1) + 1];
        if (Math.min(...size) < 43.5) bad.push((node.textContent.trim() || node.className) + ' ' + size.join('×'));
      }
      return bad;
    })()`);
    if (h.IOS && small.length > 0) throw new Error(`点按区不到 44px：${small.join('、')}`);
    const nameless = await evaluate(view(), `${h.DEEP}('[data-tune-panel] :is(button, input, [role="slider"], [role="spinbutton"])').filter((node) => !(node.getAttribute('aria-label') || node.textContent.trim() || node.closest('label')?.textContent.trim())).map((node) => node.outerHTML.slice(0, 120))`);
    equal('没有名字的控件', nameless, []);
    const focus = (selector, index = 0) => evaluate(view(), `${h.DEEP}(${JSON.stringify(selector)})[${index}].focus()`);
    await press('还原');
    await until('还原', async () => JSON.stringify(await drawn()) === JSON.stringify(start));
    /** 画面停下来的样子：隔一会儿读两次一样。上一步的余波（算得慢、机器忙）不算在这一步头上。 */
    const steady = async () => {
      let last = await drawn();
      await until('画面停下来', async () => {
        await sleep(150);
        const [before, now] = [last, await drawn()];
        last = now;
        return JSON.stringify(before) === JSON.stringify(now);
      });
      return last;
    };
    const changes = async (what, run) => {
      const was = await steady();
      await run();
      await until(`${what}后白板变了`, async () => JSON.stringify(await drawn()) !== JSON.stringify(was));
      await steady();
    };
    await focus('.cds-tune-slider-thumb');
    await changes('滑块按右箭头', () => key('ArrowRight', 'ArrowRight', 39));
    const off = () => evaluate(view(), `${h.DEEP}('.cds-tune-count')[0].closest('[data-off]') !== null && ${h.DEEP}('.cds-tune-step').every((node) => node.disabled) && ${h.DEEP}('.cds-tune-count')[0].tabIndex === -1`);
    const place = async () => { const [count, slider] = [await rectOf('.cds-tune-count'), await rectOf('.cds-tune-slider')]; return [count.left - slider.left, count.top - slider.top, count.width]; };
    const [grey, stood] = [await off(), await place()];
    equal('排成一行时「每行几个」置灰、点不动', grey, true);
    await focus('.cds-tune-segment input');
    await changes('分段按右箭头', () => key('ArrowRight', 'ArrowRight', 39));
    equal('排成网格时能用了，位置没变', [await off(), await place()], [false, stood]);
    await focus('.cds-tune-count');
    await changes('个数按上箭头', () => key('ArrowUp', 'ArrowUp', 38));
    await focus('.cds-tune-segment input', 1);
    await changes('再按一次右箭头', () => key('ArrowRight', 'ArrowRight', 39));
    equal('又用不上了：置灰，取值留着', [await off(), await h.deepText('.cds-tune-count')], [true, '3']);
    await focus('.cds-tune-switch');
    await h.cdp.send('Input.dispatchKeyEvent', { type: 'keyDown', key: ' ', code: 'Space', windowsVirtualKeyCode: 32, text: ' ' }, h.viewInput());
    await h.cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', key: ' ', code: 'Space', windowsVirtualKeyCode: 32 }, h.viewInput());
    equal('空格拨动开关', await evaluate(view(), `${h.DEEP}('.cds-tune-switch')[0].checked`), true);
    await focus('.cds-tune-swatch input');
    await changes('颜色按右箭头', () => key('ArrowRight', 'ArrowRight', 39));
    equal('「现在的颜色」画成文字，不是某个颜色', await evaluate(view(), `${h.DEEP}('.cds-tune-swatch[data-as-is] > span').map((node) => [node.textContent, node.style.backgroundColor])`), [['原样', '']]);
    const hasBack = () => evaluate(view(), `${h.DEEP}('[data-tune-panel] button').some((node) => node.textContent === '上一版')`);
    equal('一版都没换过，没有「上一版」', await hasBack(), false);
    await changes('换一版', () => press('换一版'));
    const first = await drawn();
    await changes('再换一版', () => press('换一版'));
    await changes('退回上一版', () => press('上一版'));
    equal('退回的就是刚才那一版', await drawn(), first);
    await changes('再退一次回到没换过', () => press('上一版'));
    equal('退到头就没有「上一版」了，焦点在「换一版」', [await hasBack(), await evaluate(view(), `(() => { let at = document.activeElement; while (at?.shadowRoot?.activeElement) at = at.shadowRoot.activeElement; return at?.textContent; })()`)], [false, '换一版']);
    await changes('换一版', () => press('换一版'));
    await focus('.cds-tune-text');
    await changes('打字', () => h.cdp.send('Input.insertText', { text: '新' }, h.viewInput()));
    const typed = () => evaluate(view(), `${h.DEEP}('.cds-tune-text')[0].value`);
    equal('打字进了面板，没进白板', (await typed()).includes('新'), true);
    // 输入法：没选定的字只在框里，选定了才算，而且只算一遍。
    const [before, words] = [await steady(), await typed()];
    for (const text of ['b', 'ban', 'ban shi']) {
      await h.cdp.send('Input.imeSetComposition', { text, selectionStart: text.length, selectionEnd: text.length }, h.viewInput());
      await sleep(250);
      equal(`组字到「${text}」：框里看得到`, (await typed()).length, words.length + text.length);
      equal(`组字到「${text}」：白板没动`, await drawn(), before);
    }
    await changes('选定', () => h.cdp.send('Input.insertText', { text: '版式' }, h.viewInput()));
    equal('框里是选定的字', (await typed()).replace('版式', ''), words);
    const again = await evaluate(view(), `${h.DEEP}('[data-tune-panel] button').find((node) => node.textContent.includes('换一版')).getAttribute('aria-label')`);
    const later = await shot('11-controls-used');
    await until('「采纳」亮了', canAdopt);
    await press('还原');
    await until('还原', async () => JSON.stringify(await drawn()) === JSON.stringify(start));
    return `「${again}」；${h.IOS ? '点按区都够 44px' : `Mac 上不到 44px 的 ${small.length} 处（鼠标用，不要求）`}；截图 ${picture}、${later}`;
  });

  // 平时的测试台用软件渲染，画得慢不算编辑器的：这时只看主线程每帧用掉多少（线程时间，被别的活挤掉的、换页等着的不算）。
  // HARNESS_GPU=1 用显卡画，才看帧率；空着也不到 45 帧时是屏幕没给够帧（熄屏、机器忙），看不出是不是编辑器慢。
  await step('proposal-frames', '200 个元素、同时动 30 个：拖面板上的滑块，主线程赶得上每秒 60 帧；用显卡画时每秒不低于 30 帧', async () => {
    await startOver();
    const extra = [];
    for (let i = 0; i < 160; i++) {
      const type = ['note', 'shape', 'text', 'shape'][i % 4];
      extra.push({ op: 'set', path: `elements/b${i}`, data: { type, ...(type === 'shape' ? { kind: i % 8 < 4 ? 'rounded' : 'diamond' } : {}), x: (i % 16) * 260, y: 900 + Math.floor(i / 16) * 260, ...(type === 'text' ? { size: 'body', color: 'ink' } : { w: 180, h: 140, color: 'yellow' }), text: `元素 ${i} 的说明文字` } });
    }
    for (let i = 0; i < 28; i++) extra.push({ op: 'set', path: `elements/link${i}`, data: { type: 'arrow', from: `b${i}`, to: `b${i + 1}`, head: 'end', dash: false, color: 'ink' } });
    await personWrite(extra);
    const total = fixture.length + extra.length;
    await until('都画出来', async () => (await h.shownIds()).length === total);
    await setProposals({ spacing: {
      title: '三十个一起挪', controls: [{ id: 'by', kind: 'slider', label: '挪多远', min: 0, max: 200, step: 1, value: 0 }],
      compute: `function (inputs, artifact) { return Array.from({ length: 30 }, (_, i) => ({ op: 'update', path: 'elements/b' + i, patch: { y: artifact.docs['elements/b' + i].y + inputs.by * (1 + i % 3) } })); }`,
    } });
    await fit();
    await open('spacing');
    await sleep(600);
    const FRAMES = process.env.HARNESS_GPU ? 240 : 100;
    await h.cdp.send('Performance.enable', { timeDomain: 'threadTicks' }, h.viewInput());
    const spent = async () => Object.fromEntries((await h.cdp.send('Performance.getMetrics', {}, h.viewInput())).metrics.map((one) => [one.name, one.value]));
    const from = await spent();
    // 在页面里按帧拖：每帧一次指针移动，记下帧间隔，以及白板真的换了几种样子。
    const seen = await evaluate(view(), `(async () => {
      const area = ${h.DEEP}('[data-tune-panel] .cds-tune-slider')[0], box = area.getBoundingClientRect();
      const node = document.querySelector('#root .wb-surface [data-wb-id="b1"]').closest('[data-wb-type]');
      const fire = (type, part) => area.dispatchEvent(new PointerEvent(type, { bubbles: true, composed: true, cancelable: true, pointerId: 7, pointerType: 'mouse', button: type === 'pointermove' ? -1 : 0, buttons: type === 'pointerup' ? 0 : 1, clientX: box.left + box.width * part, clientY: box.top + box.height / 2 }));
      const measure = async (frames, act) => {
        const gaps = [], looks = new Set(); let last = performance.now();
        for (let i = 0; i < frames; i++) {
          act(i);
          await new Promise(requestAnimationFrame);
          const now = performance.now(); gaps.push(now - last); last = now;
          looks.add(node.style.cssText);
        }
        const sorted = [...gaps].sort((a, b) => a - b), at = (p) => Math.round(sorted[Math.floor(sorted.length * p)] * 10) / 10;
        return { fps: Math.round(10000 * frames / gaps.reduce((a, b) => a + b, 0)) / 10, middle: at(0.5), p95: at(0.95), p99: at(0.99), looks: looks.size };
      };
      const idle = await measure(60, () => {});
      fire('pointerdown', 0);
      const moving = await measure(${FRAMES}, (i) => fire('pointermove', Math.abs(Math.sin(i / 38)) * 0.95 + 0.02));
      fire('pointerup', 0.5);
      return { idle, moving };
    })()`);
    const to = await spent();
    const each = (name) => Math.round(((to[name] - from[name]) * 10000) / (FRAMES + 60)) / 10;
    const words = `${total} 个元素，空着 ${seen.idle.fps} 帧/秒；拖着（每帧动一次，30 个元素加 28 条箭头）${seen.moving.fps} 帧/秒，帧间隔中位 ${seen.moving.middle}、95% ${seen.moving.p95}、99% ${seen.moving.p99} 毫秒，${FRAMES} 帧里画出 ${seen.moving.looks} 种样子；主线程每帧脚本 ${each('ScriptDuration')}、排版和样式 ${Math.round((each('LayoutDuration') + each('RecalcStyleDuration')) * 10) / 10}、合计 ${each('TaskDuration')} 毫秒`;
    if (each('TaskDuration') > 16 || seen.moving.looks < FRAMES / 2 || (process.env.HARNESS_GPU && seen.idle.fps >= 45 && seen.moving.fps < 30)) throw new Error(words);
    return words;
  });

  await step('proposal-shapes', '挑形状：选「原样」时后面两个控件置灰、点不动，挑了形状才能用；位置和取值都不变', async () => {
    for (const [name, thread] of Object.entries(threads)) {
      await h.comments.remove(id, thread);
      delete threads[name];
    }
    await startOver(await boardOf('camping'));
    await fit();
    threads.shapes = (await h.tool('propose', { file: FILE, at: 't2', say: '挑一种形状，再调松紧。', ...await example('shapes') })).thread;
    await until('画出标记', () => h.deepHas(`[data-comment-pin="${threads.shapes}"]`));
    await open('shapes');
    await sleep(400);
    const start = await drawn();
    const sliders = () => evaluate(view(), `${h.DEEP}('.cds-tune-slider').map((node) => { const thumb = node.querySelector('[role="slider"]'); return [Boolean(node.closest('[data-off]')), thumb.getAttribute('aria-disabled'), thumb.tabIndex, thumb.getAttribute('aria-valuenow')]; })`);
    equal('选「原样」时两根滑块都置灰', await sliders(), [[true, 'true', -1, '24'], [true, 'true', -1, '0.2']]);
    await slideTo(0.9);
    equal('置灰的拖不动', [(await sliders())[0][3], await drawn()], ['24', start]);
    const card = await evaluate(view(), `(() => {
      const region = ${REGION}, last = ${DEEP}('.cds-tune-control').at(-1).getBoundingClientRect(), foot = ${DEEP}('.cds-tune-block-foot')[0].getBoundingClientRect();
      const columns = new Set(${DEEP}('.cds-tune-card').map((node) => Math.round(node.getBoundingClientRect().left))).size;
      return { scrolled: region.scrollTop, hidden: Math.max(0, Math.round(last.bottom - foot.top)), columns, tall: Math.min(...${DEEP}('.cds-tune-card').flatMap((node) => [node.getBoundingClientRect().height, node.getBoundingClientRect().width])) >= ${h.IOS ? 44 : 0} };
    })()`);
    // 停在下面的那一块最多四成高，装不下就滚：打开时停在顶上、说下面还有，滚到底最后一个控件在按钮栏上面。
    const { hidden, ...rest } = card;
    equal('打开时停在顶上，形状排成两列，点按区够高', rest, { scrolled: 0, columns: 2, tall: true });
    if (!h.IOS) equal('停右边时不用滚就看全', hidden, 0);
    equal('装不下才说下面还有', await h.deepHas('.cds-tune-block-foot[data-more]'), hidden > 8);
    equal('滚到底，最后一个控件露在按钮栏上面', await evaluate(view(), `(() => {
      const region = ${REGION};
      region.scrollTop = 1e6;
      const open = ${DEEP}('.cds-tune-control').at(-1).getBoundingClientRect().bottom <= ${DEEP}('.cds-tune-block-foot')[0].getBoundingClientRect().top + 8;
      region.scrollTop = 0;
      return open;
    })()`), true);
    const grey = await shot('17-shapes-off');
    await h.clickDeep('.cds-tune-card', '圆圈');
    await until('便签围成圈', async () => (await drawn(['n4'])).n4 !== start.n4);
    equal('挑了形状，两根都能用，取值还在', await sliders(), [[false, null, 0, '24'], [false, null, 0, '0.2']]);
    await slideTo(0.6);
    await until('「采纳」亮了', canAdopt);
    const circle = await shot('18-shapes-circle');
    await adopt();
    const said = await until('已采纳', async () => (await note()).startsWith('已采纳') && note());
    await undo();
    await until('一步退回', async () => JSON.stringify(await drawn()) === JSON.stringify(start));
    await settled();
    return `「${said}」；截图 ${grey}、${circle}`;
  });

  // ---- 真面板 ----

  for (const name of REAL) await step(`proposal-real-${name}`, `真面板 ${name}：交出、打开、每个控件和预设都拨一遍、采纳、撤销`, async () => {
    const { items, at, ask, say, panel, show } = JSON.parse(await readFile(join(process.env.HARNESS_PANELS, `${name}.json`), 'utf8'));
    for (const [key, thread] of Object.entries(threads)) {
      await h.comments.remove(id, thread);
      delete threads[key];
    }
    await startOver(items);
    await fit();
    // 另外两条批注：看效果时该让开的。
    for (const one of items.filter((item) => item.type === 'note' || item.type === 'shape').slice(-2)) threads[`other-${one.id}`] = (await h.comments.create(id, { anchor: `#wb-${one.id}`, label: one.id, location: { ids: [one.id] }, text: '另一条', session: h.SESSION })).id;
    const thread = await h.comments.create(id, { anchor: `#wb-${at}`, label: at, location: { ids: [at] }, text: ask, session: h.SESSION });
    threads.real = thread.id;
    await h.comments.send(id, thread.id, { session: h.SESSION });
    await h.tool('propose', { file: FILE, thread: thread.id, say, ...panel });
    await until('画出标记', () => h.deepHas(`[data-comment-pin="${thread.id}"]`));
    const troubles = net.troubles.length;
    const begin = await drawn();
    let home = await still();
    const boxes = items.filter((item) => item.type !== 'arrow').map((item) => item.id);
    const facts = [];
    const zoomOf = (camera) => Math.round(Number(camera.match(/scale\(([\d.]+)/)?.[1] ?? 0) * 100);
    await open('real');
    const opened = await still();
    equal('打开没动白板', await drawn(), begin);
    const room = await evaluate(view(), `(() => { const region = ${REGION}, foot = ${DEEP}('.cds-tune-block-foot')[0].getBoundingClientRect(), last = ${DEEP}('.cds-tune-control').at(-1).getBoundingClientRect(); return [Math.round(${TUNE}.getBoundingClientRect().height), region.scrollHeight - region.clientHeight, Math.round(last.bottom - foot.top)]; })()`);
    facts.push(`视角 ${zoomOf(home)}% → 打开 ${zoomOf(opened)}%；面板高 ${room[0]}，要滚 ${room[1]}，最后一个控件被盖 ${Math.max(0, room[2])}`);
    const pic = [await shot(`real-${name}-open`)];
    const looks = async (what) => {
      await sleep(350);
      await still();
      const now = await drawn();
      const moved = boxes.filter((one) => now[one] !== begin[one] && now[one]);
      const hidden = await outOfSight(moved);
      const said = await note();
      facts.push(`${what}：动了 ${moved.length} 个，视角 ${zoomOf(await cameraNow())}%${hidden.length ? `，看不全 ${hidden.join(' ')}` : ''}${said ? `，「${said}」` : ''}`);
      return moved.length;
    };
    const act = {
      slide: async (index, part) => {
        await reveal(`${DEEP}('[data-tune-panel] .cds-tune-slider')[${index}]`);
        const [thumb, track] = [await h.deepCenter(`[data-tune-panel] [data-real-slider="${index}"] .cds-tune-slider-thumb`), await rectOf('[data-tune-panel] .cds-tune-slider', index)];
        const cameras = new Set(await drag(thumb, { x: track.left + track.width * part, y: thumb.y }, 6, cameraNow));
        if (cameras.size !== 1) throw new Error(`拖的时候视角动了：${[...cameras]}`);
      },
      pick: async (label) => {
        const at = await evaluate(view(), `${DEEP}('.cds-tune-segment, .cds-tune-card, .cds-tune-swatch').findIndex((node) => (node.querySelector('.cds-tune-option')?.textContent ?? node.querySelector('input').getAttribute('aria-label') ?? node.textContent) === ${JSON.stringify(label)})`);
        await reveal(`${DEEP}('.cds-tune-segment, .cds-tune-card, .cds-tune-swatch')[${at}]`);
        await h.clickDeep('.cds-tune-segment, .cds-tune-card, .cds-tune-swatch', '', at);
      },
      flip: () => h.clickDeep('.cds-tune-switch'),
      preset: (label) => press(label),
      type: async (text) => {
        await h.clickDeep('.cds-tune-text');
        await key('a', 'KeyA', 65, MOD, ['selectAll']);
        await h.cdp.send('Input.insertText', { text }, h.viewInput());
      },
    };
    const mark = () => evaluate(view(), `${DEEP}('[data-tune-panel] .cds-tune-slider').forEach((node, index) => { node.dataset.realSlider = index; node.parentElement.dataset.realSlider = index; })`);
    await mark();
    // 每个控件单独拨一遍，再逐个点预设；拨完一个就还原。
    let slider = 0;
    for (const control of panel.controls) {
      const off = await evaluate(view(), `${DEEP}('.cds-tune-control')[${panel.controls.indexOf(control)}].hasAttribute('data-off')`);
      if (control.kind === 'slider') {
        const index = slider++;
        if (off) facts.push(`${control.label}：先是灰的`);
        else for (const part of [0.5, 1]) {
          await act.slide(index, part);
          await looks(`${control.label} 拖到 ${part}`);
        }
      } else if (control.kind === 'choice' || control.kind === 'color') {
        for (const option of control.options ?? control.swatches) {
          if (option.value === control.value) continue;
          await act.pick(option.asIs ? '原样' : option.label);
          await looks(option.label);
        }
      } else if (control.kind === 'toggle') {
        await act.flip();
        await looks(control.label);
      } else if (control.kind === 'text') {
        await act.type('改过的标题');
        await looks(control.label);
      }
      if (await evaluate(view(), `${DEEP}('[data-tune-panel] .cds-tune-actions button').some((node) => node.textContent.includes('还原') && !node.disabled)`)) await press('还原');
      await until(`「${control.label}」还原`, async () => JSON.stringify(await drawn()) === JSON.stringify(begin)).catch(async (error) => {
        const now = await drawn();
        const odd = Object.keys(begin).find((one) => now[one] !== begin[one]);
        throw new Error(`${error.message}；${odd} 原来 ${begin[odd]?.slice(0, 900)}；现在 ${now[odd]?.slice(0, 900)}`);
      });
    }
    for (const { label } of panel.presets ?? []) {
      await act.preset(label);
      await looks(`预设 ${label}`);
    }
    if (await evaluate(view(), `${DEEP}('[data-tune-panel] .cds-tune-actions button').some((node) => node.textContent.includes('还原') && !node.disabled)`)) await press('还原');
    await until('还原', async () => JSON.stringify(await drawn()) === JSON.stringify(begin));
    // 关掉再打开：截图是第一次就这样拨的样子，视角没被前面拨到头的那几下缩小过。
    await close();
    await still();
    await open('real');
    await still();
    await mark();
    for (const [what, ...rest] of show) {
      await act[what](...rest);
      await sleep(300);
    }
    await until('「采纳」亮了', canAdopt);
    await looks('截图时');
    await evaluate(view(), `${REGION}.scrollTop = 0`);
    pic.push(await shot(`real-${name}`));
    const effect = await drawn();
    // 再拨开一点又拨回来，记下拨开时的样子：第一根滑块按五下箭头；没有滑块就换一个选项。
    const picked = show.find(([what]) => what === 'pick')?.[1];
    let toward = 1;
    const nudge = async (way) => {
      if (await h.deepHas('[data-tune-panel] [role="slider"]')) {
        // 往有余地的那一边拨：顶到头就回不来了。
        const [now, max] = await evaluate(view(), `(() => { const node = ${DEEP}('[data-tune-panel] [role="slider"]')[0]; node.focus(); return [node.ariaValueNow, node.ariaValueMax].map(Number); })()`);
        const { step } = panel.controls.find((control) => control.kind === 'slider');
        if (way > 0) toward = now + 5 * step <= max + step / 100 ? 1 : -1;
        for (let n = 0; n < 5; n++) await key(...(way * toward > 0 ? ['ArrowRight', 'ArrowRight', 39] : ['ArrowLeft', 'ArrowLeft', 37]));
      } else await act.pick(way > 0 ? panel.controls.find((control) => control.kind === 'choice').options.find((option) => option.label !== picked && option.value !== 'keep').label : picked);
      await sleep(500);
      await still();
      return drawn();
    };
    const far = await nudge(1);
    if (JSON.stringify(far) === JSON.stringify(effect)) throw new Error('拨开了却没变，下面的比对没有意义');
    equal('拨回来就是刚才那样', await nudge(-1), effect);
    await adopt();
    const said = await until('已采纳', async () => (await note()).startsWith('已采纳') && note());
    equal('写进去的和看到的一样', await drawn(), effect);
    await undo();
    await until('一步退回', async () => JSON.stringify(await drawn()) === JSON.stringify(begin));
    await settled();
    // 再照样拨一遍、采纳：这一次不撤销，直接重新载入。
    for (const [what, ...rest] of show) {
      await act[what](...rest);
      await sleep(300);
    }
    await until('「采纳」亮了', canAdopt);
    await until('和上次拨的一样', async () => JSON.stringify(await drawn()) === JSON.stringify(effect)).catch(async () => equal('和上次拨的一样', await drawn(), effect));
    await adopt();
    await until('又已采纳', async () => (await note()) === said);
    // 重新载入再调：拨开、拨回来，和第一次调时一模一样，不叠加。
    await settled();
    await close();
    await reload(thread.id);
    await fit();
    await open('real');
    equal('重新载入后还是那样', await drawn(), effect);
    equal('写着已采纳，没有可采纳的', [await note(), await canAdopt()], [said, false]);
    const further = await nudge(1);
    equal('重新载入后再拨，和第一次拨到那里一样', further, far);
    equal('拨回来，和采纳的一样', await nudge(-1), effect);
    await sleep(200);
    equal('没有可采纳的', await canAdopt(), false);
    facts.push(`重新载入再拨：不叠加`);
    await press('还原').catch(() => {});
    await close();
    if (name === 'a4') {
      const at = async () => { const [a, b] = await Promise.all(['k1', 'k2'].map((one) => h.moduleDoc(`elements/${one}`))); return b.x - a.x - a.w; };
      facts.push(`文件里 k1、k2 间距 ${await at()}`);
    }
    // 载入后撤销记录没了：照原来的样子写回去。
    await startOver(items);
    await until('写回原样', async () => JSON.stringify(await drawn()) === JSON.stringify(begin));
    await fit();
    home = await still();
    await open('real');
    facts.push(`「${said}」；退回去后「${await note()}」`);
    await close();
    const back = await still();
    facts.push(back === home ? '关掉回到原处' : `关掉没回原处：${home} → ${back}`);
    if (net.troubles.length > troubles) facts.push(`报了问题：${JSON.stringify(net.troubles.slice(troubles))}`);
    if (process.env.HARNESS_ONLY) console.log(`  ${facts.join('\n  ')}`);
    return `${facts.join('；')}；截图 ${pic.join('、')}`;
  });

  // ---- 放回原来的样子 ----

  await close().catch(() => {});
  for (const thread of Object.values(threads)) await h.comments.remove(id, thread);
  const now = new Map((await buffer.snapshot(id)).documents.map((doc) => [doc.path, doc.data]));
  await personWrite([...[...now.keys()].filter((path) => !before.has(path)).map((path) => ({ op: 'delete', path })), ...[...before].filter(([path, data]) => JSON.stringify(now.get(path)) !== JSON.stringify(data)).map(([path, data]) => ({ op: 'set', path, data }))]);
  const ids = [...before.keys()].filter((path) => path.startsWith('elements/')).map((path) => path.slice('elements/'.length)).sort();
  await until('放回原来的白板', async () => JSON.stringify(await h.shownIds()) === JSON.stringify(ids)).catch(() => {});
  await settled().catch(() => {});
}
