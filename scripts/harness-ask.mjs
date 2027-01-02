// 白板上的「请助手做」（harness.mjs 的一部分，两种跑法都做）：真的模块，助手那一头照工具接口自己调。
// 单独跑：node scripts/harness.mjs --only=ask [--ios]。HARNESS_SHOTS_DIR 给了就每一类拍一张。
import assert from 'node:assert/strict';
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { pngOf } from '../test/support/image-files.mjs';
import { random } from '../test/support/random.mjs';
import { askReads, CARD, SMALL } from './ask-rig.mjs';
import { toolHands } from './board-hands.mjs';
import { boardPages } from './harness-look.mjs';
import { itemsIn } from './start-rig.mjs';

const IPHONE = process.argv.includes('--ios');
export const ASK_CHECKS = ['ask-whole', 'ask-note', 'ask-words', 'ask-kinds', 'ask-follow', 'ask-point', 'ask-copy', 'ask-back', 'ask-small', 'ask-old', 'ask-fit', ...(IPHONE ? ['ask-keyboard'] : [])];

const BOARD = 'ask.board.json';
/** 一张画着三个框、两条线的图。 */
function drawn(w = 240, h = 80) {
  const samples = Array(w * h * 4).fill(255), ink = (x, y) => samples.splice((y * w + x) * 4, 3, 60, 66, 74);
  for (const left of [10, 90, 170]) {
    for (let x = left; x <= left + 60; x += 1) for (const y of [20, 21, 59, 60]) ink(x, y);
    for (let y = 20; y <= 60; y += 1) for (const x of [left, left + 1, left + 59, left + 60]) ink(x, y);
    for (let x = left + 18; x < left + 42; x += 1) for (const y of [36, 37, 44, 45]) ink(x, y);
  }
  for (const left of [70, 150]) for (let x = left; x < left + 20; x += 1) for (const y of [40, 41]) ink(x, y);
  return `data:image/png;base64,${pngOf({ w, h, bits: 8, type: 6, samples }, random(1)).toString('base64')}`;
}
const note = (id, x, y, text, color = 'yellow', more = {}) => ({ type: 'note', id, x, y, w: 170, h: 110, color, text, tilt: 0, ...more });
const ITEMS = [
  { type: 'container', id: 'z', x: 0, y: 0, w: 420, h: 330, color: 'blue', text: '发版' },
  note('long', 30, 50, '大家反复商量以后，定在 1 月 15 日发版，甲组负责，测试没全过不得发布'), note('same', 220, 50, '1 月 15 日发版', 'peach'),
  note('back', 30, 190, '回滚办法还没定', 'pink'), note('doc', 220, 190, '帮助页要跟着改', 'green'),
  note('out1', 480, 20, '发版改到 1 月 20 日', 'pink'), note('out2', 480, 160, '先找五个人试用', 'green'),
  { type: 'image', id: 'pic', x: 690, y: 20, w: 240, h: 80, src: drawn() },
  { type: 'text', id: 'head', x: 690, y: 160, text: '要商量的事', size: 'large' },
  { type: 'arrow', id: 'arrow', from: 'same', to: 'doc' },
];

export async function askChecks(h) {
  const { until, sleep, cdp, IOS, tool, told } = h;
  const { shot, size, ownSize, settled, go } = boardPages(h);
  const ui = toolHands(h);
  const { ev } = ui;
  const own = IOS ? [390, 760] : [1200, 800];
  const ALL = h.DEEP;
  const input = () => h.viewInput();
  const { has, about, written, strip } = askReads((selector, look = '(node) => node.textContent') => ev(`${ALL}(${JSON.stringify(selector)}).filter((node) => node.getClientRects().length > 0).map(${look})`), until);
  const text = (selector) => ev(`${ALL}(${JSON.stringify(selector)})[0]?.textContent ?? null`);
  const press = async (selector, wait = 250) => {
    await until(`有 ${selector}`, () => has(selector));
    await h.mouseClick(await h.deepCenter(selector));
    await sleep(wait);
  };
  /** 卡片里：几行、哪些词、亮着的、灰着的。 */
  const words = (card = CARD) => ev(`(() => { const all = (q) => ${ALL}(${JSON.stringify(card)} + ' ' + q); return { rows: all('.ask-row').map((e) => e.dataset.row), all: all('.ask-word').map((e) => e.dataset.word), lit: all('.ask-word[aria-pressed=true]').map((e) => e.dataset.word), off: all('.ask-word[aria-disabled=true]').map((e) => e.dataset.word) }; })()`);
  const word = (id, card = CARD) => press(`${card} [data-word="${id}"]`);
  const write = async (said, card = CARD) => {
    await press(`${card} textarea`);
    await cdp.send('Input.insertText', { text: said }, input());
    if (card === CARD) await aside();
  };
  /** 写完放下：手机上收起键盘（打着字时只留一行词，收了才是整张）。 */
  const aside = async () => {
    await press(`${CARD} .ask-head b`);
    if (!IOS) return;
    await ev(`(() => { ${ALL}(${JSON.stringify(`${CARD} textarea`)})[0].blur(); return true; })()`);
    await until('整张回来了', () => ev(`${ALL}(${JSON.stringify(CARD)})[0].querySelector('.ask-line') === null`));
  };
  const open = async () => {
    await ui.click('.ca-chrome [data-id="ask"]');
    await until('卡片开了', () => has(CARD));
    await sleep(450);
  };
  const shut = async () => {
    if (!(await has(CARD))) return;
    await press(`${CARD} [data-do=shut]`);
    await until('卡片关了', async () => !(await has(CARD)));
  };
  const node = (id) => `#root .wb-surface [data-wb-id="${id}"]`;
  const box = (id) => ev(`(() => { const r = document.querySelector('${node(id)}').getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2, l: r.left, t: r.top, r: r.right, b: r.bottom }; })()`);
  /** 点一样：点在它上半截，中间的字、图不挡。 */
  const tap = async (id, modifiers = 0) => {
    const at = await box(id);
    const [x, y] = [at.x, at.t + (at.b - at.t) * 0.8];
    if (modifiers) for (const type of ['mousePressed', 'mouseReleased']) await cdp.send('Input.dispatchMouseEvent', { type, x, y, button: 'left', buttons: type === 'mousePressed' ? 1 : 0, clickCount: 1, modifiers }, input());
    else await h.mouseClick({ x, y });
    await sleep(250);
  };
  const popped = () => until('选中条在', () => ev(`Boolean(document.querySelector('.ca-chrome .cc-pop')?.getClientRects().length)`));
  const several = async (...ids) => {
    if (!IOS) {
      for (const [n, id] of ids.entries()) await tap(id, n ? 8 : 0);
      return;
    }
    await ui.bar('many');
    await sleep(450);
    for (const id of ids) await tap(id);
    await ui.click('.ca-chrome .cc-bar[data-mode="pick"] [data-id="pick-done"]');
    await sleep(300);
  };
  /** 卡片摆着的地方，页面里的。 */
  const card = () => ev(`(() => { const near = [...document.querySelectorAll('.ca-chrome .cc-near:not([hidden])')].find((one) => one.getClientRects().length); const r = near?.getBoundingClientRect(); return r ? { l: r.left, t: r.top, r: r.right, b: r.bottom } : null; })()`);
  /** 说着的那一样中间露着，没被卡片盖住，也没出屏。 */
  const clear = (...ids) => until(`说着的 ${ids.join('、')} 露着`, async () => {
    const over = await card(), [w, tall] = await ev('[innerWidth, innerHeight]');
    if (!over) return false;
    for (const id of ids) { const { x, y } = await box(id); if (x < 0 || x > w || y < 30 || y > tall || (x > over.l && x < over.r && y > over.t && y < over.b)) return false; }
    return true;
  }, 5000).catch(async (error) => { throw new Error(`${error.message}：卡片 ${JSON.stringify(await card())}，它 ${JSON.stringify(await Promise.all(ids.map(box)))}`); });
  const send = async (from = CARD) => {
    const letters = told.length;
    await press(`${from} [data-cds-part=send]`);
    await until('交到了', () => told.length > letters);
    return itemsIn(told.at(-1).text)[0];
  };
  const act = (name) => press(`.ask-strip [data-act=${name}]`);
  const gone = (selector) => until(`${selector} 收了`, async () => !(await has(selector)));
  const noteOf = async (item) => (await tool('threads', { file: BOARD, thread: item })).thread.messages.findLast(({ author }) => author.kind === 'person').pluginNote;
  const hashes = async (...ids) => {
    const { elements } = await tool('read', { file: BOARD, ids });
    return (id) => elements.find((one) => one.id === id)?.hash;
  };
  /** 眼前没被卡片盖住的头一张。 */
  const bareOne = async (...ids) => {
    const over = await card(), [w, tall] = await ev('[innerWidth, innerHeight]');
    for (const id of ids) { const { x, t, b } = await box(id), y = t + (b - t) * 0.8; if (x > 0 && x < w && t > 60 && y < tall - 80 && !(x > over.l - 4 && x < over.r + 4 && y > over.t - 4 && y < over.b + 4)) return id; }
    throw new Error('都被盖住了');
  };

  let fileId = null, origin = null;
  const docs = async () => Object.fromEntries((await h.buffer.snapshot(fileId)).documents.filter((one) => one.path.startsWith('elements/')).map((one) => [one.path.slice('elements/'.length), one.data]));
  /** 一块干净的板：内容是开头的样子，没有批注，卡片收着、没写着字。 */
  const fresh = async (at) => {
    await size(at);
    if (fileId === null) {
      await writeFile(join(h.WORKSPACE, BOARD), JSON.stringify({ format: 'open-artifacts-whiteboard', version: 1, title: '发版', items: ITEMS }, null, 2));
      await go(BOARD);
      fileId = (await h.buffer.open({ session: h.SESSION, path: BOARD })).id;
      origin = await docs();
    }
    await ui.back();
    if (await has(`${CARD} textarea`)) await shut();
    for (let i = 0; i < 4; i += 1) await ui.escape();
    await until('改动都存下了', async () => (await ev('window.__openArtifactsSync?.pending ?? 0')) === 0);
    for (const { id } of (await h.comments.list(fileId)).threads) await h.comments.remove(fileId, id);
    const now = await docs();
    const writes = [
      ...Object.keys(now).filter((id) => !(id in origin)).map((id) => ({ op: 'delete', path: `elements/${id}` })),
      ...Object.entries(origin).filter(([id, one]) => JSON.stringify(now[id]) !== JSON.stringify(one)).map(([id, data]) => ({ op: 'set', path: `elements/${id}`, data })),
    ];
    if (writes.length) await h.buffer.write(fileId, writes, { actor: 'agent', session: h.SESSION });
    await until('画面是开头的样子', async () => (await h.shownIds()).sort().join() === Object.keys(origin).sort().join());
    await until('没有批注、没有小条', async () => !(await h.deepHas('[data-comment-pin]')) && !(await has('.ask-strip')));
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
      for (const one of [CARD, SMALL]) if (await has(one).catch(() => false)) await wipe(one).catch(() => {});
      await shut().catch(() => {});
      await ownSize();
    }
  });
  const device = IOS ? 'iPhone' : 'Mac';
  /** 把卡片里写着的清掉再收，免得下一步开着时还有。 */
  const wipe = async (from = CARD) => {
    for (const id of (await words(from)).lit) await word(id, from);
    await press(`${from} textarea`);
    await h.key('a', 'KeyA', 65, process.platform === 'darwin' ? 4 : 2, ['selectAll']);
    await h.key('Backspace', 'Backspace', 8);
    await until('清空了', async () => (await written(from)) === '');
  };

  await step('ask-whole', '没选就是整块白板：出的行、词照表，两颗整的都在；点词、↑ 交出去，附注指到做法；小条一路变到做完；人动了别的才收', async () => {
    await open();
    assert.equal(await about(), '整块白板');
    const { rows, all } = await words();
    assert.deepEqual(rows, ['tidy', 'clear', 'check', 'copy']);
    assert.ok(all.includes('tidy.sort') && !all.includes('tidy.merge') && !all.includes('line.short'), all.join());
    assert.deepEqual([await has(`${CARD} [data-do=see]`), await has(`${CARD} [data-do=dials]`), await has(`${CARD} [data-do=outer]`)], [true, true, false]);
    await settled();
    await shot(`${device}-整块白板`);
    await word('tidy.dedupe');
    assert.equal(await written(), '把重复的并掉。');
    const item = await send();
    await gone(CARD);
    await strip('waits');
    assert.match(await noteOf(item), /整理·并掉重复的：做法见技能 board 的 references\/asks\.md「整理」/);
    await strip('doing');
    await shot(`${device}-小条-在做`);
    const hash = await hashes('same', 'arrow');
    const wrote = await tool('write', { file: BOARD, item, writes: [{ op: 'update', path: 'elements/arrow', patch: { from: 'long' }, ifMatch: hash('arrow') }, { op: 'delete', path: 'elements/same', ifMatch: hash('same') }] });
    assert.equal(wrote.written, true, JSON.stringify(wrote).slice(0, 400));
    await tool('reply', { file: BOARD, thread: item, result: 'done', text: '并了一组：发版日期。' });
    await until('小条写着它回的话', async () => /并了一组：发版日期/.test(await strip('done')));
    await shot(`${device}-小条-做完`);
    await tap('doc');
    await h.key('ArrowRight', 'ArrowRight', 39);
    if (IOS) await h.buffer.write(fileId, [{ op: 'update', path: 'elements/doc', patch: { x: 222 } }], { actor: 'agent', session: h.SESSION });
    else await until('人动了别的，收了', async () => !(await has('.ask-strip')));
    return `${rows.length} 行 ${all.length} 个词`;
  });

  await step('ask-note', '选着一张：出说法、往下想；点词以后换成外面一圈，一步是分区，再一步是整块，话跟着走；那一类没有的词划掉，点回去又算', async () => {
    await tap('long');
    await popped();
    await open();
    assert.match(await about(), /^便签「大家反复商量以后/);
    assert.deepEqual((await words()).rows, ['line', 'think']);
    await clear('long');
    await word('line.short');
    await shot(`${device}-一张便签`);
    await write('别丢了日期。');
    const wrote = await written();
    await press(`${CARD} [data-do=outer]`);
    assert.equal(await about(), '一个分区「发版」');
    assert.deepEqual((await words()).rows, ['tidy', 'clear', 'copy']);
    assert.equal(await written(), wrote, '话跟过来了');
    assert.ok(await ev(`${ALL}(${JSON.stringify(CARD)})[0].hasAttribute('data-dim')`), '没有的那一项划掉');
    await settled();
    await shot(`${device}-一个分区`);
    await press(`${CARD} [data-do=outer]`);
    assert.deepEqual([await about(), await written(), await has(`${CARD} [data-do=outer]`)], ['整块白板', wrote, false]);
    await wipe();
    return wrote;
  });

  await step('ask-words', '正打着字、选着几个字时打开：说的是那几个字，没有词，只能打字；外面一圈是整张便签', async () => {
    const at = await box('long');
    await h.mouseClick({ x: at.x, y: at.y }, 2);
    await until('在打字', () => ev(`Boolean(document.querySelector('#root [contenteditable="true"], #root [contenteditable="plaintext-only"]'))`));
    await ev(`(() => { const root = document.querySelector('#root [contenteditable="true"], #root [contenteditable="plaintext-only"]'), walk = document.createTreeWalker(root, NodeFilter.SHOW_TEXT), one = walk.nextNode(), range = document.createRange(); range.setStart(one, 2); range.setEnd(one, 6); const all = getSelection(); all.removeAllRanges(); all.addRange(range); return true; })()`);
    await sleep(300);
    if (IOS) { // 手机上打字时底下是改字的那一条：从「说一句」进来
      await ui.pop('say');
      await press(`${SMALL} [data-do=more]`);
      await until('换成大的', () => has(CARD));
      await settled();
    } else await open();
    assert.match(await about(), /反复商量/);
    assert.deepEqual([(await words()).all, await has(`${CARD} .ask-big button`)], [[], false]);
    await clear('long');
    await shot(`${device}-几个字`);
    await write('换个说法。');
    await press(`${CARD} [data-do=outer]`);
    assert.match(await about(), /^便签「大家反复/);
    assert.deepEqual([(await words()).rows, await written()], [['line', 'think'], '换个说法。']);
    await wipe();
    return '四个字 → 整张';
  });

  await step('ask-kinds', '几样、一张图各出各的；箭头没有词，只能打字', async () => {
    await several('out1', 'out2', 'head');
    await open();
    assert.equal(await about(), '选中的 3 样');
    assert.deepEqual((await words()).rows, ['tidy', 'clear', 'think']);
    await clear('out1', 'out2', 'head');
    await shot(`${device}-几样`);
    await shut();
    for (let i = 0; i < 3; i += 1) await ui.escape();
    await tap('pic');
    await open();
    assert.equal(await about(), '图片');
    assert.deepEqual([(await words()).rows, await has(`${CARD} [data-do=see]`), await has(`${CARD} [data-do=dials]`)], [['photo'], true, false]);
    await clear('pic');
    await shot(`${device}-一张图片`);
    await shut();
    return '几样、图片';
  });

  await step('ask-follow', '开着卡片选别的，说的换成它、写了一半的字还在；点空白是整块；关了再开还在', async () => {
    await tap('out2');
    await open();
    await write('先这样');
    // 手机上卡片占着下半截：换一张还露着的点。
    await clear('out2');
    await tap('out1');
    await until('说的换成那一张', async () => /^便签「发版改到/.test(await about()));
    assert.equal(await written(), '先这样');
    await clear('out1');
    await shut();
    await open();
    assert.equal(await written(), '先这样');
    await wipe();
    return '跟着换';
  });

  await step('ask-point', '「说不通的」只指不改：指出来的是紫框紫字，去看，点一句现成的答法；答过了小条不再出', async () => {
    await open();
    await word('check.clash');
    const item = await send();
    assert.match(await noteOf(item), /只指/);
    const before = JSON.stringify(await docs());
    await tool('point', { file: BOARD, item, at: ['same', 'out1'], say: '一张说 15 日，一张说 20 日', choices: ['都改成 20 日', '就这样'] });
    await tool('reply', { file: BOARD, thread: item, result: 'done', text: '指了 1 处。' });
    await until('小条说指了', async () => /指了 1 处/.test(await strip('done')));
    await until('紫字写着', async () => (await text('.ask-see button')) === '一张说 15 日，一张说 20 日');
    await shot(`${device}-指出来的`);
    await act('see');
    await until('打开了，答法在', () => ev(`${ALL}('button').some((one) => one.textContent.trim() === '都改成 20 日')`));
    await settled();
    await shot(`${device}-去看`);
    const letters = told.length;
    await h.clickDeep('button', '都改成 20 日');
    await until('答法交给了助手', () => told.length > letters);
    await until('答过的不再画框', async () => !(await has('.ask-see')));
    assert.equal(JSON.stringify(await docs()), before, '白板一个字没动');
    return '指、看、答';
  });

  await step('ask-copy', '「写成文档」另存一份：白板不动，小条上「打开」开的是新文件', async () => {
    await open();
    await word('copy.doc');
    const item = await send();
    await noteOf(item);
    await writeFile(join(h.WORKSPACE, 'ask-文档.md'), '# 发版\n');
    await tool('reply', { file: BOARD, thread: item, result: 'done', text: '写好了：[ask-文档](ask-文档.md)' });
    await strip('done');
    await shot(`${device}-小条-打开`);
    const opens = h.bridgeOpens.length;
    await act('open');
    const went = await until('开了新文件', async () => h.bridgeOpens.length > opens ? h.bridgeOpens.at(-1) : await ev(`document.querySelector('#ca-shell .ca-path')?.textContent === 'ask-文档.md' && 'ask-文档.md'`), 15_000);
    if (await ev(`document.querySelector('#ca-shell .ca-path')?.textContent !== ${JSON.stringify(BOARD)}`)) await go(BOARD);
    return String(went);
  });

  await step('ask-back', '交出去又撤回，话和词回到卡片里，说的还是它；助手改好的能「回到这条之前」，看完回来还在', async () => {
    await tap('out1');
    await open();
    await word('line.pick').catch(() => word('think.more'));
    const wrote = await written(), lit = (await words()).lit;
    await send();
    await strip('waits');
    await act('withdraw');
    await until('卡片又开了', () => has(CARD));
    assert.deepEqual([await written(), (await words()).lit, /^便签「发版改到/.test(await about())], [wrote, lit, true]);
    const item = await send();
    await noteOf(item);
    const hash = await hashes('out1');
    const wroteBack = await tool('write', { file: BOARD, item, writes: [{ op: 'update', path: 'elements/out1', patch: { text: '改到 1 月 20 日' }, ifMatch: hash('out1') }] });
    assert.equal(wroteBack.written, true, JSON.stringify(wroteBack).slice(0, 300));
    await tool('reply', { file: BOARD, thread: item, result: 'done', text: '短了一点。' });
    await until('能回到之前', async () => /回到这条之前/.test(await strip('done')));
    await act('back');
    await until('在看旧版本，小条先收着', async () => (await ui.reviewing()) && !(await has('.ask-strip')), 15_000);
    await ui.back();
    await until('回来还在', () => has('.ask-strip[data-state=done]'));
    return '撤回、做完、回到之前';
  });

  await step('ask-small', '「说一句」的小号：没有词，一颗「请助手做」换成大的，话带过去；开着小号选了另一样，说的换成它', async () => {
    await tap('out1');
    await ui.pop('say');
    await until('小号开了', () => has(SMALL));
    await sleep(400);
    assert.deepEqual((await words(SMALL)).all, []);
    await cdp.send('Input.insertText', { text: '改短' }, input());
    await until('写上了', async () => (await written(SMALL)) === '改短');
    await shot(`${device}-小号`);
    const other = await bareOne('out2', 'back', 'doc', 'same', 'long');
    await tap(other);
    await until('还开着，字还在', async () => (await has(SMALL)) && (await written(SMALL)) === '改短');
    await shot(`${device}-小号换了一张`);
    await press(`${SMALL} [data-do=more]`);
    await until('换成大的', () => has(CARD));
    assert.deepEqual([await written(), (await about()).slice(0, 5)], ['改短', `便签「${origin[other].text.slice(0, 2)}`]);
    await wipe();
    return '小 → 大';
  });

  await step('ask-old', '看旧版本：卡片收起、那颗不在或灰着；回来字还在', async () => {
    await h.buffer.write(fileId, [{ op: 'update', path: 'elements/doc', patch: { text: '帮助页要跟着改一改' } }], { actor: 'agent', session: h.SESSION });
    await tap('out1');
    await open();
    await write('写到一半');
    const { current } = await tool('versions', { file: BOARD });
    await ui.look(current - 1).catch(async (error) => { if (await has(CARD)) { await shut(); await ui.look(current - 1); } else throw error; });
    await until('卡片收了', async () => !(await has(CARD)));
    assert.equal(await ui.has('.ca-chrome [data-id="ask"]:not(:disabled):not([aria-disabled="true"])'), false, '那颗点不了');
    await ui.back();
    if (!(await has('.ca-chrome .cc-pop'))) await tap('out1');
    await open();
    assert.equal(await written(), '写到一半');
    await wipe();
    return '字还在';
  });

  await step('ask-fit', IOS ? '390、375、320 宽：左下「请助手做」、右下 ＋、选中条谁也不压谁、都在屏里；＋ 那一层也是' : '底边「请助手做」在最左；宽窄四档笔和工具都没被挤出屏外', async () => {
    const seen = [];
    for (const [w, tall] of IOS ? [[390, 844], [375, 667], [320, 568]] : [[1200, 800], [860, 700], [480, 700], [320, 640]]) {
      await size([w, tall]);
      await sleep(500); // 底边下一帧才照新的宽重新摆
      await ui.bar('fit');
      if (IOS) await ui.noLayer();
      await settled();
      const out = () => ev(`(() => { const show = (n) => n.getClientRects().length > 0 && getComputedStyle(n).visibility !== 'hidden'; const rect = (n) => { const r = n.getBoundingClientRect(); return [n.dataset.id ?? n.className, Math.round(r.left), Math.round(r.top), Math.round(r.right), Math.round(r.bottom)]; }; return [...document.querySelectorAll('.ca-chrome .cc-bar [data-id], .ca-chrome .cc-bar [data-opens], .ca-chrome .cc-ask, .ca-chrome .cc-plus, .ca-chrome .cc-pop, .ca-chrome [data-layer]')].filter(show).map(rect); })()`);
      const fine = (all, what) => {
        for (const [id, l, t, r, b] of all) assert.ok(l >= 0 && t >= 0 && r <= w && b <= tall, `${w} 宽 ${what}：${id} 出了屏 ${[l, t, r, b]}`);
        for (const [n, a] of all.entries()) for (const c of all.slice(n + 1)) assert.ok(a[3] <= c[1] || a[1] >= c[3] || a[4] <= c[2] || a[2] >= c[4], `${w} 宽 ${what}：${a} 压着 ${c}`);
      };
      const all = await out();
      fine(all, '平常');
      if (!IOS) {
        const first = await ev(`(() => { const [one] = [...document.querySelector('.ca-chrome .cc-bar').children].filter((node) => node.getClientRects().length); return one.dataset.id; })()`);
        assert.equal(first, 'ask');
        assert.ok(await ev(`(() => { const bar = document.querySelector('.ca-chrome .cc-bar'); return bar.scrollWidth <= bar.clientWidth + 1; })()`), `${w} 宽：底边要横着滑`);
      } else {
        await ui.open('add', '.cc-plus');
        await sleep(300);
        const layer = (await out()).filter(([id]) => !/cc-|ask/.test(id));
        for (const [id, l, t, r, b] of layer) assert.ok(l >= 0 && t >= 0 && r <= w && b <= tall, `${w} 宽 ＋ 里：${id} 出了屏 ${[l, t, r, b]}`);
        await shot(`${device}-加号里-${w}`);
        await ui.noLayer();
      }
      await shot(`${device}-底边-${w}`);
      if (!IOS && w === 320) {
        // 放不下的折进「形状」那一层：在里面点得到，点了拿起来的就是它。
        for (const id of ['note', 'text']) {
          assert.equal(await ui.has(`.ca-chrome .cc-bar [data-id="${id}"]`), false, `${id} 没折进去`);
          await ui.bar(id, 'shape');
          await ui.noLayer();
          await ui.open('shape', '.cc-bar');
          await until(`拿着的是 ${id}`, () => ev(`document.querySelector('.ca-chrome [data-layer="shape"] [data-id="${id}"]')?.getAttribute('aria-pressed') === 'true'`));
          await ui.noLayer();
          await ui.escape();
        }
      }
      await tap('out1');
      await popped();
      await settled();
      if (IOS) fine((await out()).filter(([id]) => /cc-/.test(id)), '选着一张');
      await open();
      await clear('out1');
      if (w === 320) await shot(`${device}-一张便签-320`);
      await shut();
      await ui.escape();
      if (w === 320) {
        await open();
        await settled();
        await shot(`${device}-整块白板-320`);
        await shut();
      }
      seen.push(`${w}：${all.length} 颗`);
    }
    return seen.join('；');
  });

  if (IOS) await step('ask-keyboard', '手机上键盘弹出来（屏幕矮到 430）：大号、小号都让到键盘上面，说着的那一张露着，↑ 点得到', async () => {
    for (const small of [false, true]) {
      await tap('out1');
      if (small) await ui.pop('say');
      else await open();
      const now = small ? SMALL : CARD;
      await until('开了', () => has(now));
      await press(`${now} textarea`);
      await cdp.send('Input.insertText', { text: '说短一点，日期别丢' }, input());
      await sleep(600); // 卡片先缩成短的、停稳，键盘才上来：这时盖住的高没变，矮的是画面
      await size([390, 430]);
      await sleep(600);
      const send = await h.deepCenter(`${now} [data-cds-part=send]`), at = await card();
      assert.ok(send.y < 430 && at.t >= 0 && at.b <= 431, JSON.stringify({ send, at }));
      await clear('out1');
      await shot(`${device}-键盘上来-${small ? '小号' : '大号'}`);
      await size(own);
      await sleep(400);
      await wipe(now);
      if (small) await ui.escape();
      else await shut();
      await ui.escape();
    }
    return '大小两张都让开';
  });
}
