// 图片测试台里「请助手做」那几步（harness-image.mjs 跑，名字都以 ask- 开头）：真的模块，助手那一头照工具接口自己调。
// 点的词只用「明暗」「颜色」两行：这两行不会从词表里拿掉。每个词都点一遍的是 ask-words- 那五步，照下面这张表对。
import assert from 'node:assert/strict';
import { askReads, CARD, SMALL } from './ask-rig.mjs';
import { itemsIn } from './start-rig.mjs';

/**
 * 词表定下来时的样子，照设计抄的，不从产品代码里取：两边对不上，这里就红。
 * 每一行：编号、行名、悬停的专业叫法，再是一个个词 [编号, 写着什么, 填进那句话的]。
 */
const PICK = '给几个我挑';
const LIGHT = ['light', '明暗', '曝光、高光、阴影、对比'], COLOR = ['color', '颜色', '白平衡、饱和度、色调'], FOCUS = ['focus', '突出', '视觉重心、主次、暗角'], PLACE = ['位置', '对齐、留白、避让'];
const CLEAR = ['clear', '更通透', '画面更通透'], WARM = ['warm', '偏暖', '颜色偏暖'], COOL = ['cool', '偏冷', '颜色偏冷'], COLORS = ['pick', PICK, '颜色给几个我挑'], CUT = [['cut', '抠出来', '把主体抠出来'], ['swap', '换个背景', '换个背景']];
const WHOLE = [
  ['crop', '裁剪', '构图、比例、水平', [['level', '摆平', '把画面摆平'], ['tight', '裁紧一点', '裁紧一点'], ['pick', PICK, '裁几个给我挑']]],
  [...LIGHT, [['lift', '救回暗处', '把暗的地方救回来'], ['hold', '压住过亮', '把太亮的地方压住'], CLEAR]],
  [...COLOR, [WARM, COOL, ['vivid', '更鲜', '颜色更鲜'], ['sky', '把天提蓝一点', '把天提蓝一点'], ['mono', '黑白', '变成黑白'], COLORS]],
  [...FOCUS, [['star', '托出主角', '把主角托出来'], ['corners', '四角压暗', '四角压暗'], ...CUT]],
  ['title', '字', '标题、文案、排版', [['line', '配一行标题', '配一行标题'], ['pick', PICK, '标题给几个我挑']]],
];
const WORDS = {
  whole: WHOLE,
  photo: WHOLE,
  text: [
    ['words', '字句', '文案', [['short', '短一点', '字句短一点'], ['lively', '活泼一点', '字句活泼一点'], ['pick', PICK, '字句给几个我挑']]],
    ['look', '样子', '字号、粗细、颜色、光晕', [['bold', '更显眼', '字更显眼'], ['calm', '更安静', '字更安静'], ['suit', '和画面更配', '字和画面更配'], ['pick', PICK, '字的样子给几个我挑']]],
    ['spot', ...PLACE, [['dodge', '躲开主角', '躲开主角'], ['align', '和别的字对齐', '和别的字对齐']]],
  ],
  picture: [
    ['place', ...PLACE, [['aside', '挪到不挡的地方', '挪到不挡的地方'], ['corner', '放角上', '放到角上']]],
    ['blend', '融进去', '匹配颜色、投影', [['match', '光色跟上底图', '光色跟上底图'], ['shadow', '加点影子', '加点影子']]],
  ],
  area: [
    [...LIGHT, [['up', '提亮', '这一块提亮'], ['down', '压暗', '这一块压暗'], CLEAR]],
    [...COLOR, [WARM, COOL, ['fade', '褪成黑白', '褪成黑白'], COLORS]],
    [...FOCUS, [['loud', '更抢眼', '让它更抢眼'], ['quiet', '别抢眼', '让它别抢眼'], ['backdrop', '只调背景', '只把背景压暗一点'], ...CUT]],
  ],
};

export function askSteps(h) {
  const { IOS, WEBKIT, DESK, store, run, until, has, each, click, press, bar, shot, type, field, stroke, onPage, tapPaper, inkOf, layered, visit, u, sleep, page, keyboard, KEYS, height, width, told, plugin, threads, net, tool, stored, settled, agent, service, pins, hold, retype, typed, escape, starts, SESSION, blankFile } = h;
  const { about, written, lit } = askReads(each, until);
  const box = (selector) => each(selector, '(node) => { const { x, y, width, height } = node.getBoundingClientRect(); return [x, y, width, height]; }').then(([one]) => one);
  const apart = (a, b) => a[0] >= b[0] + b[2] || b[0] >= a[0] + a[2] || a[1] >= b[1] + b[3] || b[1] >= a[1] + a[3];
  const steady = async (selector = CARD) => { let last = ''; return until(`${selector} 停稳了`, async () => { const now = await box(selector); const same = now && JSON.stringify(now) === last; last = JSON.stringify(now); return same && now; }); };
  /** 画面让开、让回来都停了。 */
  const calm = async () => { let last = ''; return until('画面停稳了', async () => { const now = JSON.stringify([await onPage([0, 0]), await onPage(u(1, 1))]); const same = now === last; last = now; await sleep(60); return same; }); };
  /** 光标放进卡片里写字的那一格。系统的 WebKit 里造的手指放不进光标，另放一下。 */
  const intoWords = async () => {
    await click(`${CARD} textarea`);
    if (WEBKIT && IOS) await run(`(${h.ALL}('${CARD} textarea')[0].focus(), null)`);
  };
  const word = (id, card = CARD) => click(`${card} [data-word="${id}"]`);
  const open = async () => {
    await bar('ask');
    await until('卡片开了', () => has(CARD));
    return steady();
  };
  const step = (id, title, walk) => ({ id: `ask-${id}`, title, run: walk });
  const caret = () => run(field);
  /** 画面上的小条：在哪个状态，写着什么，带哪几颗。 */
  const strips = () => run(`${h.ALL}('.ask-strip').filter((node) => getComputedStyle(node).visibility !== 'hidden').map((node) => [node.dataset.state, node.querySelector('.ask-say').textContent, [...node.querySelectorAll('[data-act]')].map((one) => one.dataset.act).join()])`);
  const strip = async (what, state, words, acts = '') => {
    const want = JSON.stringify([state, words, acts]);
    await until(`${what}：${want}`, async () => { const all = await strips(); if (all.some((one) => JSON.stringify(one) === want)) return true; throw new Error(JSON.stringify(all)); });
  };
  const act = (name) => click(`.ask-strip [data-act=${name}]`);
  /** 没结束的那条：只占一行，按钮整颗在小条里、在屏幕上、点得到。回答话是不是省略了。 */
  const oneLine = async (acts) => {
    await steady('.ask-strip');
    const seen = await run(`(() => {
      const node = ${h.ALL}('.ask-strip')[0], box = node.getBoundingClientRect(), said = node.querySelector('.ask-say span'), lead = node.querySelector('.ask-say b');
      const buttons = [...node.querySelectorAll('[data-act]')].map((one) => {
        const r = one.getBoundingClientRect(), hit = one.getRootNode().elementFromPoint(r.x + r.width / 2, r.y + r.height / 2);
        return r.left >= box.left && r.right <= box.right && r.right <= innerWidth && one.scrollWidth <= one.clientWidth && one.contains(hit);
      });
      return { left: box.left, right: innerWidth - box.right, height: box.height, lead: lead.scrollWidth <= lead.clientWidth || lead.clientWidth === 0, said: said.clientWidth, cut: said.scrollWidth > said.clientWidth, buttons };
    })()`);
    assert.ok(seen.height <= (IOS ? 52 : 38) && seen.left >= 0 && seen.right >= 0 && seen.lead && seen.said >= 45, `一行，话至少看得见三个字：${JSON.stringify(seen)}`);
    assert.deepEqual(seen.buttons, Array(acts).fill(true), JSON.stringify(seen));
    return seen.cut;
  };
  /** 交出去，回来的是条目编号。 */
  const given = async (press) => {
    const letters = told.length;
    await press();
    await until('交到了', () => told.length > letters);
    return itemsIn(told.at(-1))[0];
  };
  const send = () => given(() => click(`${CARD} [data-cds-part=send]`));
  const threadOf = (item) => item.slice(0, item.indexOf('#'));
  /** 助手拿编号读了这一条，回来的是照人点的词写的那份附注；点了哪几个词本身不给它。 */
  const reads = async (file, item) => {
    const answer = await tool('threads', { file, thread: item });
    assert.ok(!JSON.stringify(answer).includes('"asks"'), JSON.stringify(answer));
    const { pluginNote } = answer.thread.messages.findLast(({ author }) => author.kind === 'person');
    assert.match(pluginNote, /^插件附注（Coda Artifacts 写的/, '头里是这一轮的约定');
    const own = pluginNote.indexOf('\n插件附注（插件');
    return own < 0 ? undefined : pluginNote.slice(own + 1);
  };
  /** 模块存下的、人最后说的那一句：词、要不要面板、原话。 */
  const said = async (id) => {
    const all = (await service('GET', `/files/${id}/comments`)).threads.flatMap(({ wants, messages }) => messages.filter(({ author }) => author.kind === 'person').map((one) => ({ ...one, wants })));
    const { asks, wants, text } = all.reduce((last, one) => (one.at >= last.at ? one : last));
    return { asks, wants, text };
  };
  const HEARD = '插件附注（插件照人点的词写的，不是人的原话；对不上时听原话）：';

  /** 选中的五种：叫什么、怎么选上。 */
  const PICKS = {
    whole: ['没选中', '整张图', async () => {}],
    photo: ['照片', '照片', () => tapPaper(u(0.12, 0.6))],
    text: ['一行字', '标题', async () => tapPaper(await inkOf('title'))],
    picture: ['一张小图', '角标', () => tapPaper(u(0.12, 0.1))],
    area: ['圈着一块', '圈的一块', async () => {
      await bar('area');
      await until('拿着圈', () => run(`${DESK}.hand.get().tool === 'area'`));
      const [[x, y], [r, b]] = [await onPage(u(0.35, 0.2)), await onPage(u(0.7, 0.45))];
      await stroke(IOS ? Array.from({ length: 9 }, (_, i) => [x + ((r - x) * i) / 8, y + ((b - y) * i) / 8]) : [[x, y], [r, b]]);
      await until('圈好了', () => run(`${DESK}.ring.ring() !== null`));
      await run(`(${DESK}.hold({ area: { type: 'polygon', points: ${DESK}.ring.ring().area } }), null)`); // 按「说一句」放下「圈一块」以后，圈就这样留在手上
    }],
  };
  /** 那一类列出来的每个词各点一遍，再点拿掉；人先打了字的、交出去的、两颗整的各验一回。对不上的攒着，最后一起说。 */
  const everyWord = (kind) => {
    const [how, name, choose] = PICKS[kind];
    const rows = WORDS[kind], words = rows.flatMap(([row, , , all]) => all.map(([id, title, say]) => ({ id: `${row}.${id}`, title, say })));
    return step(`words-${kind}`, `每个词点一遍（${how}，${words.length} 个）：列得对、填得对、指得对；人先打的字不盖掉；交出去带的是它`, async () => {
      const wrong = [];
      const same = (what, got, want) => { if (JSON.stringify(got) !== JSON.stringify(want)) wrong.push(`${what}：是 ${JSON.stringify(got)}，该是 ${JSON.stringify(want)}`); };
      const { name: file, id } = await layered();
      await visit(file);
      await choose();
      await open();
      same('卡片写的指着哪', await about(), name);
      same('列出来的', await each(`${CARD} .ask-row`, '(node) => [node.dataset.row, node.firstChild.textContent, node.firstChild.title, [...node.querySelectorAll(".ask-word")].map((one) => [one.dataset.word, one.textContent])]'),
        rows.map(([row, title, more, all]) => [row, title, more, all.map(([one, says]) => [`${row}.${one}`, says])]));
      same('两颗整的', await each(`${CARD} .ask-big button`, '(node) => [node.dataset.do, node.textContent]'), [['see', '帮我看看哪里能更好'], ['dials', '给我几颗旋钮']]);
      await shot(`每个词-${how}`);
      const now = () => Promise.all([written(), lit(), about(), each(`${CARD} .ask-dim s`)]);
      for (const { id: one, title, say } of words) {
        await word(one);
        same(`「${title}」点了`, await now(), [`${say}。`, [one], name, []]);
        await word(one);
        same(`「${title}」再点`, await now(), ['', [], name, []]);
      }
      // 人先打了几个字再点：接在后面。
      const [{ id: first, title, say }] = words;
      await intoWords();
      await until('光标在里面', async () => (await caret()) === '');
      await type('眼睛别动，');
      await word(first);
      same(`先打了字再点「${title}」`, await written(), `眼睛别动，${say}。`);
      const pointed = await about(), item = await send();
      await until('交了就收', async () => !(await has(CARD)));
      const sent = await said(id);
      same('交出去的', [pointed, sent], [name, { asks: { on: kind, words: [first] }, wants: undefined, text: `眼睛别动，${say}。` }]);
      const { anchor } = (await threads()).find((one) => one.id === threadOf(item));
      const [layer, ring] = { whole: [null, false], photo: ['photo', false], area: ['photo', true], text: ['title', false], picture: ['logo', false] }[kind];
      same('批注记在哪', [anchor?.layer ?? null, Boolean(anchor?.area)], [layer, ring]);
      for (const [which, text] of [['see', '帮我看看哪里能更好'], ['dials', '给我几颗旋钮']]) {
        await open();
        same(`点「${text}」以前`, await about(), name);
        await given(() => click(`${CARD} [data-do=${which}]`));
        await until('整颗的交了', async () => !(await has(CARD)));
        same(`「${text}」交出去的`, await said(id), { asks: { on: kind, words: [which] }, wants: which === 'dials' ? 'panel' : undefined, text });
      }
      assert.deepEqual(wrong, [], `${wrong.length} 处对不上\n${wrong.join('\n')}`);
      return `${words.length} 个词、两颗整的都对`;
    });
  };

  return [
    ...Object.keys(PICKS).map(everyWord),
    step('card', '底边那张：点词写进那句话，互相矛盾的换掉，再点拿掉；点画面换选不收，话跟着走，用不上的标灰；关掉再开还在', async () => {
      const { name } = await layered();
      await visit(name);
      const card = await open();
      assert.equal(await about(), '整张图');
      assert.equal(await caret(), null, '不抢键盘');
      if (IOS) assert.ok(!(await has('.ca-chrome [data-layer="add"]')), '＋ 那一层换成了它');
      else {
        assert.ok(card[3] <= 340, `不超过 340：${card}`);
        assert.ok(apart(card, await box('.ca-chrome .cc-bar')), '不压底边那条');
      }
      const paper = async () => { const [[x, y], [r, b]] = [await onPage([0, 0]), await onPage(u(1, 1))]; return [x, y, r - x, b - y]; };
      if (IOS) await until('画面让到卡片上面', async () => (await paper())[1] + (await paper())[3] <= card[1] + 1);
      await shot('请助手做-整张');
      await word('light.lift');
      await word('color.warm');
      assert.equal(await written(), '把暗的地方救回来，颜色偏暖。');
      await word('color.vivid');
      await word('color.cool');
      assert.equal(await written(), '把暗的地方救回来，颜色更鲜，颜色偏冷。');
      assert.deepEqual((await lit()).sort(), ['color.cool', 'color.vivid', 'light.lift']);
      await shot('请助手做-点了词');
      await word('color.vivid');
      assert.equal(await written(), '把暗的地方救回来，颜色偏冷。');

      // 选上一行字（Mac 上卡片正盖着它，从图层里选）：说的换成它，话跟着过去；词表里没有的标灰，只剩这些就交不出去。
      if (IOS) await tapPaper(await inkOf('title'));
      else {
        if (!(await has('.im-layers'))) await bar('layers');
        await click('.im-row[data-layer-id="title"] b');
      }
      await until('说的是标题', async () => (await about()) === '标题');
      assert.equal(await written(), '把暗的地方救回来，颜色偏冷。');
      assert.equal(await has(`${CARD} [data-word="light.lift"]`), false, '词表跟着换');
      assert.deepEqual(await each(`${CARD} .ask-dim s`), ['把暗的地方救回来', '颜色偏冷']);
      assert.equal((await each(`${CARD} .ask-note`))[0], '这样东西没有这一项');
      assert.equal(await run(`(${h.ALL}('${CARD} [data-cds-part=send]')[0].disabled)`), true);
      const [l, t, r, b] = await run(`${DESK}.sight.box(${DESK}.docs(), 'title')`);
      const [a, z] = [await onPage([l, t]), await onPage([r, b])];
      const at = await steady();
      assert.ok(apart(at, [...a, z[0] - a[0], z[1] - a[1]]), `让开标题：${at}`);
      await shot('请助手做-标灰');
      await click(`${CARD} [data-do=whole]`);
      await until('回到整张', async () => (await about()) === '整张图' && !(await has(`${CARD} .ask-dim`)));
      assert.equal(await written(), '把暗的地方救回来，颜色偏冷。');

      // 关了再开，还在；底边那颗再点就是收。
      await click(`${CARD} [data-do=shut]`);
      await until('收了', async () => !(await has(CARD)));
      await open();
      assert.equal(await written(), '把暗的地方救回来，颜色偏冷。');
      if (!IOS) {
        await bar('ask');
        await until('再点底边那颗就收', async () => !(await has(CARD)));
        await open();
        await page.current().act({ type: 'key', key: 'Escape' });
        await until('Esc 收', async () => !(await has(CARD)));
      }
    }),
    step('place', IOS ? '「请助手做」在左下，和右下那颗一样高，不在 ＋ 里；刚改了东西撤销、重做排它右边、只留图标，几秒后淡；320 宽只出撤销；手碰画面、底下换成别的一条时一起让开；矮屏上大卡片放到七成六' : '「请助手做」在底边最左，后面一道分隔；窄了它的字最后收', async () => {
      const { name } = await layered();
      await visit(name);
      const size = async (x, y) => { await page.current().act({ type: 'size', x, y }); await sleep(400); };
      const ASK = '.ca-chrome .cc-ask', PLUS = '.ca-chrome .cc-plus', UNDO = '.ca-chrome .cc-undo';
      const shows = async (selector) => (await each(selector, '(node) => node.getClientRects().length > 0 && getComputedStyle(node).opacity !== "0"'))[0] === true;
      if (!IOS) {
        if (await has('.im-layers')) await bar('layers');
        const row = () => run("[...document.querySelector('.ca-chrome .cc-bar').children].filter((node) => !node.hidden && node.getClientRects().length).map((node) => node.dataset.id ? [node.dataset.id, node.textContent.trim() !== ''] : ['|'])");
        const first = await row();
        assert.deepEqual(first.slice(0, 2), [['ask', true], ['|']], JSON.stringify(first));
        await shot('请助手做-底边-宽');
        if (WEBKIT) return;
        let bare = null;
        for (const wide of [880, 760, 700, 640, 600, 520, 440, 400, 360, 320]) {
          await size(wide, height);
          const now = await row(), [[id, named]] = now;
          assert.equal(id, 'ask', `${wide} 宽`);
          const others = now.slice(1).filter(([, text]) => text === true).map(([one]) => one);
          assert.ok(named || others.length === 0, `${wide} 宽：它的字收了，${others} 的还在`);
          if (!named) bare ??= wide;
          if (wide === 440) await shot('请助手做-底边-窄');
        }
        await size(width, height);
        return bare ? `${bare} 宽才只留图标` : '320 宽字还在';
      }
      const level = async () => {
        const [a, p] = [await box(ASK), await box(PLUS)];
        assert.ok(Math.abs(a[1] - p[1]) < 1 && Math.abs(a[3] - p[3]) < 1 && a[3] >= 44 && a[0] === 16, `左下、一样高：${a}；${p}`);
        return [a, p];
      };
      const edit = async (to) => { await run(`(${DESK}.act({ do: 'move', layer: 'title', to: ${JSON.stringify(u(0.5, to))} }), window.__codaArtifacts.chrome.changed(), null)`); await until('左下出来了', () => shows(UNDO)); };
      await level();
      await shot('请助手做-左下');
      await click(`${PLUS} button`, '');
      await until('＋ 开了', () => has('.ca-chrome [data-layer="add"]'));
      assert.equal(await has('.ca-chrome [data-layer="add"] [data-id="ask"]'), false, '不进 ＋');
      await run('(window.__codaArtifacts.chrome.close(), null)');
      await until('＋ 收了', async () => !(await has('.ca-chrome [data-layer="add"]')));
      const beside = async (ids) => {
        const [a, p] = await level(), undo = await box(UNDO);
        assert.deepEqual(await each(`${UNDO} button`, '(node) => [node.dataset.id, node.textContent.trim()]'), ids.map((id) => [id, '']), '只留图标');
        assert.ok(undo[0] >= a[0] + a[2] && undo[0] + undo[2] <= p[0], `夹在中间，不压两边：${[a, undo, p].join('；')}`);
        assert.ok(Math.abs(undo[1] - a[1]) < 1 && Math.abs(undo[3] - a[3]) < 1, `同一排一样高：${a}；${undo}`);
      };
      const both = async (to) => { // 改两次、撤一次：撤销、重做都有
        await edit(to);
        await edit(to + 0.02);
        await run(`(${DESK}.undo(), window.__codaArtifacts.chrome.changed(), null)`);
        await until('都有了', () => run(`(({ undo, redo }) => undo && redo)(${DESK}.steps())`));
        await sleep(200);
      };
      await both(0.5);
      await beside(['undo', 'redo']);
      await shot('请助手做-撤销排右边');
      await until('几秒后淡', async () => !(await shows(UNDO)), 8000);
      await level();
      await size(320, 568);
      await both(0.55);
      await beside(['undo']);
      await shot('请助手做-320');
      await open();
      const card = await steady();
      assert.ok(card[3] > 568 * 0.6 && card[3] <= 568 * 0.76 + 1, `矮屏放到七成六：${card}`);
      await shot('请助手做-320-卡片');
      await click(`${CARD} [data-do=shut]`);
      await until('收了', async () => !(await has(CARD)));
      await size(width, height);
      await bar('area');
      await until('底下换成圈一块那一条', async () => !(await shows(PLUS)));
      assert.equal(await shows(ASK), false, '一起让开');
      await click('.ca-chrome [data-id="cancel"]');
      await until('一起回来', async () => (await shows(PLUS)) && (await shows(ASK)));
    }),
    step('type', '打字：词表收成一行只留对得上的；点中它，打的那几个字换成它的说法；iPhone 上键盘不收', async () => {
      const { name } = await layered();
      await visit(name);
      await open();
      await intoWords();
      await until('光标在里面', async () => (await caret()) === '');
      if (IOS) {
        await until('只剩一行词', async () => (await has(`${CARD} .ask-line`)) && !(await has(`${CARD} .ask-list`)));
        await keyboard(true);
        await until('让到键盘上面', async () => { const up = await box(CARD); return up[1] + up[3] <= height - KEYS + 1; });
      }
      await type('太暗');
      await until('只留对得上的', async () => (await has(`${CARD} .ask-line [data-word="light.lift"]`)) && !(await has(`${CARD} .ask-list`)));
      await shot('请助手做-打字');
      await word('light.lift');
      await until('换成它的说法', async () => (await written()) === '把暗的地方救回来。');
      assert.equal(await caret(), '把暗的地方救回来。', '光标还在');
      if (IOS) await keyboard(false);
      await run(`(${h.ALL}('${CARD} textarea')[0].blur(), null)`);
      await until('整张词表又出来', () => has(`${CARD} .ask-list`));
    }),
    step('circle', '圈一块：卡片先收着，圈完回来说的是那块，话还在；不圈了也回来', async () => {
      const { name } = await layered();
      await visit(name);
      await open();
      await word('light.lift');
      await word('color.warm');
      await click(`${CARD} [data-do=circle]`);
      await until('拿着圈，卡片收着', async () => (await run(`${DESK}.hand.get().tool === 'area'`)) && !(await has(CARD)));
      const drag = async (from, to) => { const [a, b] = [await onPage(from), await onPage(to)]; await stroke([a, [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2], b]); };
      if (IOS) await click('.ca-chrome [data-id="cancel"]');
      else await page.current().act({ type: 'key', key: 'Escape' });
      await until('不圈了，回来', () => has(CARD));
      assert.deepEqual([await about(), await written()], ['整张图', '把暗的地方救回来，颜色偏暖。']);
      await steady();
      await click(`${CARD} [data-do=circle]`);
      await until('又拿着圈', async () => (await run(`${DESK}.hand.get().tool === 'area'`)) && !(await has(CARD)));
      await sleep(300);
      await drag(u(0.35, 0.2), u(0.7, 0.45));
      await until('圈完回来，说的是那块', async () => (await about()) === '圈的一块');
      assert.equal(await written(), '把暗的地方救回来，颜色偏暖。');
      assert.deepEqual(await each(`${CARD} .ask-dim s`), ['把暗的地方救回来'], '偏暖那块也有');
      assert.ok(await has(`${CARD} [data-word="light.up"]`));
      const at = await steady();
      if (!IOS) { const [a, b] = [await onPage(u(0.35, 0.2)), await onPage(u(0.7, 0.45))]; assert.ok(apart(at, [...a, b[0] - a[0], b[1] - a[1]]), `让开圈的那块：${at}`); }
      await shot('请助手做-圈一块');
    }),
    ...(IOS ? [step('raise', 'iPhone 圈一块以后写字：键盘上来，圈的那块还露在卡片上面，不缩小；键盘下去、卡片收了，画面回到原来', async () => {
      const { name } = await layered();
      await visit(name);
      const view = () => run(`${DESK}.camera.get()`);
      const first = await view(), [from, to] = [u(0.3, 0.6), u(0.75, 0.95)]; // 圈在下半张：不挪的话整块在卡片底下
      await bar('area');
      await until('拿着圈', () => run(`${DESK}.hand.get().tool === 'area'`));
      await until('画面四边让出一圈', async () => (await view()).zoom < first.zoom * 0.95); // 停稳了再算手指落在哪
      await calm();
      const [a, b] = [await onPage(from), await onPage(to)];
      await stroke(Array.from({ length: 9 }, (_, i) => [a[0] + ((b[0] - a[0]) * i) / 8, a[1] + ((b[1] - a[1]) * i) / 8]));
      await until('圈好了', () => run(`${DESK}.ring.ring() !== null`));
      const ringed = await run(`((all) => [Math.min(...all.map(([x]) => x)), Math.min(...all.map(([, y]) => y)), Math.max(...all.map(([x]) => x)), Math.max(...all.map(([, y]) => y))])(${DESK}.ring.ring().area)`);
      assert.ok(ringed.every((v, n) => Math.abs(v - [...from, ...to][n]) < u(1, 1)[0] * 0.02), `圈到的就是要圈的那块：${ringed}；要 ${[from, to]}`);
      await run(`(${DESK}.hold({ area: { type: 'polygon', points: ${DESK}.ring.ring().area } }), null)`); // 按「说一句」放下「圈一块」以后，圈就这样留在手上
      await open();
      await calm();
      const was = await view();
      const shown = (what) => until(`${what}，圈的那块露着`, async () => {
        const [low, high, card, corner] = [await onPage(from), await onPage(to), await box(CARD), await box('.ca-chrome .cc-tl')];
        if (low[1] >= corner[1] + corner[3] && high[1] <= card[1] && low[0] >= 0 && high[0] <= width) return true;
        throw new Error(JSON.stringify([low, high, card, corner]));
      });
      await intoWords();
      await until('光标在里面', async () => (await caret()) === '');
      await keyboard(true);
      await shown('键盘上来');
      await type('亮一点');
      await calm();
      await shown('打了字');
      assert.ok(Math.abs((await view()).zoom - was.zoom) < 1e-3, `放得下就不缩：${(await view()).zoom}，原来 ${was.zoom}`);
      await shot('请助手做-圈一块-键盘');
      // 光标离开，整张词表展开，卡片高了一截，键盘还没下去：照样露着。
      await run(`(${h.ALL}('${CARD} textarea')[0].blur(), null)`);
      await until('整张词表出来', () => has(`${CARD} .ask-list`));
      await calm();
      await shown('词表展开');
      await shot('请助手做-圈一块-词表展开');
      await keyboard(false);
      await until('键盘下去，整张放回卡片上面', async () => { const [now, card, end] = [await view(), await box(CARD), await onPage(u(1, 1))]; return now.fitted && end[1] <= card[1]; });
      await keyboard(true);
      await shown('键盘又上来');
      await run(`(${DESK}.ask.close(), null)`);
      await until('卡片收了，画面回到原来', async () => { const now = await view(); return now.fitted && Math.abs(now.zoom - first.zoom) < 1e-3 && Math.abs(now.y - first.y) < 1; });
      await keyboard(false);
    })] : []),
    step('small', '「说一句」是小号：光标在里面，没有词，旁边一颗「请助手做」；点画面上另一样，说的换成它，话跟着走；点那一颗换成大的', async () => {
      const { name } = await layered();
      await visit(name);
      await tapPaper(await inkOf('title'));
      await click('.ca-chrome .cc-pop button', '说一句');
      await until('光标在里面', async () => (await has(SMALL)) && (await caret()) === '');
      assert.equal(await about(SMALL), '标题');
      assert.deepEqual([await has(`${SMALL} .ask-word`), await each(`${SMALL} [data-do=more]`)], [false, ['请助手做']]);
      const at = await steady(SMALL);
      const [l, t, r, b] = await run(`(() => { const s = ${DESK}.sight.box(${DESK}.docs(), 'title'); return s; })()`);
      const [a, z] = [await onPage([l, t]), await onPage([r, b])];
      assert.ok(apart(at, [...a, z[0] - a[0], z[1] - a[1]]), `不压着标题：${at}`);
      await shot('说一句');
      await type('靠左一点');
      await tapPaper(u(0.12, 0.1));
      await until('说的换成角标，话还在', async () => (await about(SMALL)) === '角标' && (await written(SMALL)) === '靠左一点');
      await steady(SMALL);
      await shot('说一句-换选');
      // 正打着字、打的正好是一个词的说法：小号还是没有词，换成大的才亮着。
      await click(`${SMALL} textarea`);
      if (WEBKIT && IOS) await run(`(${h.ALL}('${SMALL} textarea')[0].focus(), null)`);
      await type('，放到角上');
      await until('打进去了', async () => (await written(SMALL)) === '靠左一点，放到角上' && (await caret()) !== null);
      assert.equal(await has(`${SMALL} .ask-word`), false, '打着字也没有词');
      await click(`${SMALL} [data-do=more]`);
      await until('换成大的，说的还是角标', async () => (await has(CARD)) && (await about()) === '角标' && !(await has(SMALL)));
      assert.deepEqual([await written(), await lit()], ['靠左一点，放到角上', ['place.corner']]);
    }),
    step('hand', '交出去：没回音时卡片不收、`↑` 不再接；送到了才收，带上认出来的词；两颗整的直接交，要旋钮的说明要面板；先记下的不惊动助手', async () => {
      const { name, id } = await layered();
      await visit(name);
      await open();
      await word('light.lift');
      await word('color.warm');
      let arrive;
      net.mail = new Promise((resolve) => { arrive = resolve; });
      const letters = told.length;
      await click(`${CARD} [data-cds-part=send]`);
      await until('在交', () => run(`${store}.writing.some((one) => one.startsWith('send:'))`));
      assert.deepEqual([await has(CARD), await written(), await run(`(${h.ALL}('${CARD} [data-do=see]')[0].disabled)`), await h.pins()], [true, '把暗的地方救回来，颜色偏暖。', true, []]);
      await shot('请助手做-在交');
      if (IOS) assert.equal(await caret(), null, '交的时候不把键盘叫出来');
      arrive();
      net.mail = null;
      await until('送到了才收', async () => !(await has(CARD)));
      assert.equal(told.length, letters + 1);
      assert.deepEqual(await said(id), { asks: { on: 'whole', words: ['light.lift', 'color.warm'] }, wants: undefined, text: '把暗的地方救回来，颜色偏暖。' });
      assert.equal(await run(`${store}.active`), null, '不另开一张批注卡片');
      await open();
      assert.equal(await written(), '', '交出去的字清掉了');
      await word('light.lift');
      await click(`${CARD} [data-do=dials]`);
      await until('要旋钮的也交了', async () => !(await has(CARD)));
      assert.deepEqual(await said(id), { asks: { on: 'whole', words: ['dials'] }, wants: 'panel', text: '给我几颗旋钮' });
      await open();
      assert.equal(await written(), '把暗的地方救回来。', '没交的那句还在');
      await click(`${CARD} button`, '先记下');
      await until('记下了就收', async () => !(await has(CARD)));
      assert.deepEqual([(await said(id)).asks.words, told.length], [['light.lift'], letters + 2]);

      // 小号也算从卡片交的：说的是哪一类跟着走，自己打的话一个词都没认出来也带着。
      await calm();
      await tapPaper(await inkOf('title'));
      await click('.ca-chrome .cc-pop button', '说一句');
      await until('小号开了', () => has(SMALL));
      await type('换个可爱一点的字体');
      await click(`${SMALL} [data-cds-part=send]`);
      await until('小号也收了', async () => !(await has(SMALL)));
      assert.deepEqual((await said(id)).asks, { on: 'text', words: [] });
      assert.equal(told.length, letters + 3);
      assert.equal(await reads(name, itemsIn(told.at(-1))[0]), undefined, '一个词都没认出来的，没有做法');
    }),
    step('lost', '没交成：卡片不收，话还在，写明为什么，不多出一条批注；再点一次就好。没听到准话、其实送到了的，看见以后自己收', async () => {
      const { name } = await layered();
      await visit(name);
      await open();
      await word('light.lift');
      const wrong = () => each(`${CARD} [data-wrong]`).then(([one]) => one);
      const send = () => click(`${CARD} [data-cds-part=send]`);
      const count = async () => (await threads()).length;
      const letters = told.length;
      net.deaf = true;
      await send();
      await until('写明没交成', async () => /没交成/.test(await wrong()));
      assert.deepEqual([await written(), await count()], ['把暗的地方救回来。', 0]);
      await shot('请助手做-没交成');
      await word('color.warm');
      await until('字改了，那句原因就过去了', async () => !(await wrong()));
      net.deaf = false;
      net.lose = '/comments/create'; // 记下了，回答丢了
      await send();
      await until('说不准记下没有', async () => /不确定/.test(await wrong()));
      await send();
      await until('再点一次就交成了', async () => !(await has(CARD)));
      assert.deepEqual([await count(), told.length], [1, letters + 1]);
      await open();
      await word('color.warm');
      net.lose = '/comments/send'; // 送到了，回答丢了
      await send();
      await until('看见它到了，自己收', async () => told.length === letters + 2 && !(await has(CARD)));
      await open();
      assert.deepEqual([await written(), await count()], ['', 2]);
    }),
    step('strip', '小条：交给它了（带那句话）→ 在做 → 做完；重开还在；回到这条之前；人动了别的就收，重开不再出', async () => {
      const { name } = await layered();
      await visit(name);
      await open();
      await word('light.lift');
      await word('color.warm');
      const item = await send();
      await strip('交到了', 'waits', '交给它了：把暗的地方救回来，颜色偏暖。', 'withdraw');
      await until('卡片收了', async () => !(await has(CARD))); // 小条随推送先出来，卡片等「发送」的回答到了才关
      const at = await steady('.ask-strip');
      assert.ok(apart(at, await box(IOS ? '.ca-chrome .cc-plus' : '.ca-chrome .cc-bar')) && at[1] > height / 2, `停在底边那条上面：${at}`);
      await shot('小条-交到了');
      await visit(name);
      await strip('重开还在', 'waits', '交给它了：把暗的地方救回来，颜色偏暖。', 'withdraw');
      assert.equal(await reads(name, item), [HEARD, '- 明暗·救回暗处：做法见技能 image 的 references/asks.md「明暗」；改好，再留旋钮，留几颗照做法里写的', '- 颜色·偏暖：做法见 references/asks.md「颜色」；改好，再留旋钮，留几颗照做法里写的', '从上往下做，每样只动自己那一方面，动到哪为止照做法里写的，做法没写的只动说的那一处，后做的保住前面做好的。旋钮合进同一块面板。'].join('\n'));
      await strip('它读到了', 'doing', '在做：把暗的地方救回来，颜色偏暖。');
      const wrote = await tool('write', { file: name, item, writes: [{ op: 'set', path: 'layers/up', data: { kind: 'adjust', name: '暗处救回来', adjust: { type: 'tone', light: 30, contrast: 0, warm: 20, saturation: 0 } } }] });
      assert.equal(wrote.written, true, JSON.stringify(wrote));
      await until('画面上有了', () => run(`${DESK}.layer('up') !== null`));
      await strip('还在做', 'doing', '在做：把暗的地方救回来，颜色偏暖。');
      await shot('小条-在做');
      await tool('reply', { file: name, thread: item, result: 'done', text: '暗处救回来了，整张暖了一点。\n第二行不放在小条上。' });
      await strip('做完了', 'done', '暗处救回来了，整张暖了一点。', 'back');
      await steady('.ask-strip');
      await shot('小条-做完');
      await act('back');
      await until('在看之前那一版', () => run(`${DESK}.viewing()`));
      assert.equal(await run(`${DESK}.layer('up')`), null, '之前没有那一层');
      await until('看旧版本时不画', async () => (await strips()).length === 0);
      await run(`(${DESK}.versions.leave(), null)`);
      if (IOS) await run('(window.__codaArtifacts.chrome.close(), null)'); // 看旧版本时图层那一块开着
      await strip('回来还在', 'done', '暗处救回来了，整张暖了一点。', 'back');
      await run(`(${DESK}.act({ do: 'hide', layer: 'logo', hidden: true }), null)`);
      await until('人动了别的，收了', async () => (await strips()).length === 0);
      assert.deepEqual(await pins(), [], '说的是整张，没有哪一处可以画标记');
      await visit(name);
      await sleep(600);
      assert.deepEqual(await strips(), []);
    }),
    step('copy', '要另一个尺寸：助手另存一份，小条上「打开」开的就是它，名字里的空格和百分号也对', async () => {
      const { name } = await layered();
      await visit(name);
      await open();
      await intoWords();
      await until('光标在里面', async () => (await caret()) === '');
      await type('另存一份竖版');
      const item = await send();
      await until('卡片收了', async () => !(await has(CARD)));
      await reads(name, item);
      const next = `竖 版 50%-${name}`;
      await blankFile(next, [10, 10, 10, 10]);
      await tool('reply', { file: name, thread: item, result: 'done', text: `竖版另存好了：[竖版](${next.split('/').map(encodeURIComponent).join('/')})` });
      await until('有「打开」', async () => (await strips()).some(([state, , acts]) => state === 'done' && acts.split(',').includes('open')));
      await steady('.ask-strip');
      await act('open');
      await until('换到了那一份', async () => (await run(`document.querySelector('#ca-shell .ca-path')?.textContent ?? ''`)) === next, 20_000);
      return next;
    }),
    step('how', '账上写着这一轮是怎么交的：当场叫的写「交给它了」、前面有紫点；以前留的话写「它下一轮会读到」、没有点，账上没有这一项的也是。后面都带那句话，只占一行，摆不下就省略，「撤回」总点得到', async () => {
      const dot = () => has('.ask-strip .ask-say i');
      try {
        for (const [how, says, busy] of [['start', '交给它了', true], ['tell', '它下一轮会读到', false], ['none', '它下一轮会读到', false]]) {
          net.how = how;
          const { name } = await layered();
          await visit(name);
          await open();
          for (const one of ['light.lift', 'color.vivid', 'color.cool']) await word(one);
          const words = '把暗的地方救回来，颜色更鲜，颜色偏冷。';
          const item = await send();
          await strip(`how 是 ${how}`, 'waits', `${says}：${words}`, 'withdraw');
          assert.equal(await dot(), busy, `how 是 ${how}：紫点`);
          await calm();
          assert.equal(await oneLine(1), IOS, '手机上摆不下，省略了');
          await shot(`小条-怎么交的-${how === 'none' ? '旧账' : how}`);
          if (how === 'none') {
            await act('withdraw');
            await until('撤得回来，话还是整句', async () => (await has(CARD)) && (await written()) === words);
            continue;
          }
          await reads(name, item);
          await strip('读到了都一样', 'doing', `在做：${words}`);
          assert.ok(await dot(), '在做的前面有紫点');
          await oneLine(0);
          await shot('小条-怎么交的-在做');
        }
      } finally { net.how = null; }
    }),
    step('asleep', '那个会话收下了、还没开始：小条写是哪个会话、要怎么办，没有紫点，撤回点得到；它一开始就写回「交给它了」', async () => {
      const { name } = await layered();
      await visit(name);
      await open();
      await word('light.lift');
      starts.turns.rest();
      starts.world.old.add(SESSION);
      try {
        await send();
        const said = await until('写了还没开始', async () => (await strips()).find(([, words]) => /^「.+」还没开始。在会话里发一句话，它就会接着做$/.test(words)));
        assert.deepEqual([said[0], said[2]], ['waits', 'withdraw']);
        assert.equal(await has('.ask-strip .ask-say i'), false, '不带紫点');
        await calm();
        const [seen] = await each('.ask-strip', '(node) => { const r = node.getBoundingClientRect(), words = [...node.querySelector(".ask-say span").getClientRects()], hit = node.querySelector("[data-act]"), b = hit.getBoundingClientRect(); return { inside: r.left >= 0 && r.right <= innerWidth && words.every((one) => one.left >= r.left && one.right <= r.right), act: hit.contains(hit.getRootNode().elementFromPoint(b.x + b.width / 2, b.y + b.height / 2)) }; }');
        assert.deepEqual(seen, { inside: true, act: true }, '整句看得到，撤回点得到');
        await shot('小条-还没开始');
        starts.world.old.clear();
        starts.turns.end();
        await strip('开始了', 'waits', '交给它了：把暗的地方救回来。', 'withdraw');
        assert.ok(await has('.ask-strip .ask-say i'), '紫点又有了');
      } finally { starts.reset(); }
    }),
    step('back', '撤回：贴着说的那样东西；收回来以后批注没了，话和点过的词回到卡片里；做不成的照它的原话写，点开就是那条批注', async () => {
      const { name } = await layered();
      await visit(name);
      await run(`(${DESK}.hold({ picked: { id: 'title', p: null } }), null)`);
      await open();
      const [first] = await each(`${CARD} .ask-row .ask-word`, '(node) => node.dataset.word');
      await word(first);
      const words = await written();
      const taken = await send();
      await strip('交到了', 'waits', `交给它了：${words}`, 'withdraw');
      assert.deepEqual(await pins(), [], '有小条的不画气泡');
      await calm();
      const [l, t, r, b] = await run(`${DESK}.sight.box(${DESK}.docs(), 'title')`);
      const [a, z] = [await onPage([l, t]), await onPage([r, b])];
      const at = await steady('.ask-strip');
      assert.ok(apart(at, [...a, z[0] - a[0], z[1] - a[1]]), `不压着标题：${at}`);
      assert.ok(Math.min(Math.abs(at[1] - z[1]), Math.abs(at[1] + at[3] - a[1])) < 60, `贴着标题：${at}，标题 ${[...a, ...z]}`);
      await shot('小条-贴着标题');
      await act('withdraw');
      await until('卡片回来了', async () => (await has(CARD)) && (await about()) === '标题');
      assert.deepEqual([await written(), await lit(), (await threads()).length], [words, [first], 0]);
      await until('小条没了', async () => (await strips()).length === 0);
      await assert.rejects(reads(name, taken), /人把这一条收回或删掉了，聊天里那句不用做/, '助手拿着编号来，知道不用做');
      const item = await send();
      await tool('reply', { file: name, thread: item, result: 'failed', text: '标题在另一份文件里，改不了。' });
      await strip('没做成', 'failed', '标题在另一份文件里，改不了。');
      await calm(); // 卡片刚收，画面还在落回去，小条跟着它走
      await steady('.ask-strip');
      await click('.ask-strip .ask-say');
      await until('打开那条批注', () => run(`${store}.active === ${JSON.stringify(threadOf(item))}`));
      await until('点开看过就收', async () => (await strips()).length === 0);
    }),
    step('take', '撤回的回答晚到，人已经在打字了：框不收、卡片不开；话留在原处，点那颗标记就在', async () => {
      const { name, id } = await layered();
      await visit(name);
      await run(`(${DESK}.hold({ picked: { id: 'logo', p: null } }), null)`);
      await open();
      await intoWords();
      await type('角标小一点');
      await send();
      await until('小条在', async () => (await strips()).length === 1);
      const free = hold('/withdraw');
      await until('卡片收了', async () => !(await has(CARD)));
      await calm(); // 卡片刚收，画面还在落回去，小条跟着它走
      await steady('.ask-strip');
      await act('withdraw');
      await until('在撤，还没回音', () => run(`${DESK}.strips.store.getState().withdrawing !== null`));
      await retype('title');
      await type('第一截');
      const first = await typed();
      free();
      await until('批注收回来了', async () => (await threads()).length === 0);
      await until('说一句', async () => (await h.said()).includes('撤回来了，话还留在「角标」那儿'));
      assert.deepEqual([await typed(), await has(CARD), await run(`${DESK}.hand.get().picked.id`)], [first, false, 'title']);
      await type('第二截');
      await until('接着打', async () => (await typed()).includes('第一截第二截'));
      await escape();
      await until('字都在', async () => (await stored(id)).title.text.t.includes('第一截第二截'));
      await settled();
      const [spot] = await until('画面上有一颗标记', async () => { const all = await each('[data-comment-parked]', '(node) => { const { x, y, width, height } = node.getBoundingClientRect(); return [x + width / 2, y + height / 2]; }'); return all.length === 1 && all; });
      await press(...spot);
      await until('话在里面', async () => (await each('.ask textarea', '(node) => node.value'))[0] === '角标小一点');
    }),
    step('switch', '交出去、还没回音时换了选中：交成了照样收；没交成写着为什么，话跟到新的那样上，再交只有一条', async () => {
      const { name } = await layered();
      await visit(name);
      const away = async () => {
        if (!IOS && !(await has('.im-layers'))) await bar('layers');
        if (IOS) await run(`(${DESK}.hold({ picked: { id: 'title', p: null } }), null)`);
        else await click('.im-row[data-layer-id="title"] b');
        await until('选中了', () => run(`${DESK}.hand.get().picked?.id === 'title'`));
      };
      for (const when of ['回音以前换', '回音以后换']) {
        await run(`(${DESK}.hold({}), null)`);
        await open();
        await word('light.lift');
        const letters = told.length;
        let arrive;
        net.mail = new Promise((resolve) => { arrive = resolve; });
        await click(`${CARD} [data-cds-part=send]`);
        await until('在交', () => run(`${DESK}.ask.store.getState().going !== null`));
        if (when === '回音以前换') {
          await away();
          await sleep(200);
          assert.deepEqual([await about(), await written()], ['整张图', '把暗的地方救回来。'], '话先不搬');
        }
        net.mail = null;
        arrive();
        await until('交到了', () => told.length === letters + 1);
        await until(`${when}：卡片收了`, async () => !(await has(CARD)));
        if (when === '回音以后换') await away();
        assert.equal((await threads()).filter((one) => one.text === '把暗的地方救回来。' && one.anchor).length, 0, '没有以标题的名义再交');
        // 点开标题的，是空的。
        await open();
        assert.deepEqual([await about(), await written()], ['标题', '']);
        await click(`${CARD} [data-do=shut]`);
      }

      await run(`(${DESK}.hold({}), null)`);
      await open();
      await intoWords();
      await type('改得好看点');
      net.deaf = true;
      let arrive;
      net.mail = new Promise((resolve) => { arrive = resolve; });
      const count = (await threads()).length;
      await click(`${CARD} [data-cds-part=send]`);
      await until('在交', () => run(`${DESK}.ask.store.getState().going !== null`));
      await away();
      net.mail = null;
      arrive();
      await until('写着为什么', async () => ((await each(`${CARD} [data-wrong]`))[0] ?? '').startsWith('没交成。'));
      assert.deepEqual([await about(), await written(), (await threads()).length], ['标题', '改得好看点', count], '跟到现在选中的那样');
      net.deaf = false;
      await send();
      await until('收了', async () => !(await has(CARD)));
      const mine = (await threads()).filter((one) => one.text === '改得好看点');
      assert.deepEqual([mine.length, mine[0].anchor.layer], [1, 'title']);
    }),
    step('dials', '「给我几颗旋钮」：做完了小条上有「拨一拨」，点开就是那块面板', async () => {
      const { name } = await layered();
      await visit(name);
      await open();
      const item = await given(() => click(`${CARD} [data-do=dials]`));
      await strip('带的就是那颗写出来的那句', 'waits', '交给它了：给我几颗旋钮', 'withdraw');
      assert.match(await reads(name, item), /^插件附注（插件写的，不是人的原话）：这一条只摆旋钮：画面一点都不许变，没有能调的层就先加一层全是 0 的。/);
      await strip('它读到了', 'doing', '在做：给我几颗旋钮');
      const { proposal } = await tool('propose', { file: name, thread: item, title: '标题的大小', controls: [{ id: 'size', kind: 'slider', label: '字号', min: 20, max: 400, step: 1, value: 80 }], compute: "(inputs, artifact, kit) => kit.set('title', { 'text.size': inputs.size })" });
      await tool('reply', { file: name, thread: item, result: 'done', text: '留了一颗：标题的字号。' });
      await strip('留了旋钮', 'done', '留了一颗：标题的字号。', 'dials');
      await shot('小条-拨一拨');
      await act('dials');
      await until('面板开了', () => has('[data-tune-panel]'));
      if (IOS) await until('面板开着，小条让开', async () => (await strips()).length === 0);
      return proposal;
    }),
    step('see', '「帮我看看」：指出来的几处是紫框紫字，不另画气泡；看第一处；开着时小条先收，都处理完不再出', async () => {
      const { name, id } = await layered();
      await visit(name);
      await open();
      const item = await given(() => click(`${CARD} [data-do=see]`));
      await strip('带的就是那颗写出来的那句', 'waits', '交给它了：帮我看看哪里能更好', 'withdraw');
      assert.match(await reads(name, item), /^插件附注（插件写的，不是人的原话）：这一条只看，不许写作品。/);
      for (const [at, say] of [['title', '字有点挤'], ['logo', '角标太抢眼'], ['photo', '照片偏暗']]) await tool('point', { file: name, at: [at], say, choices: ['改掉', '不用动'], ...(at === 'title' ? {} : { item }) }); // 头一处不写：只有一件没做完的「帮我看看」，模块替它补上
      assert.deepEqual((await service('GET', `/files/${id}/comments`)).threads.flatMap(({ mark }) => (mark ? [mark.item] : [])), [item, item, item]);
      await tool('reply', { file: name, thread: item, result: 'done', text: '看完了，指了 3 处。' });
      await strip('看完了', 'done', '看完了，指了 3 处。', 'see');
      await until('紫框紫字', async () => (await each('.ask-see button')).join() === '字有点挤,角标太抢眼,照片偏暗');
      assert.deepEqual(await pins(), []);
      const boxes = await each('.ask-see button', '(node) => { const { x, y, width, height } = node.getBoundingClientRect(); return [x, y, width, height]; }');
      assert.ok(boxes.every((one, i) => boxes.slice(i + 1).every((other) => apart(one, other))), '紫字不叠');
      await shot('指出来的几处');
      const active = () => run(`${store}.threads.find((one) => one.id === ${store}.active)?.messages[0].text ?? null`);
      await act('see');
      await until('打开第一处', async () => (await active()) === '字有点挤');
      await until('它带路的活干完了', async () => (await strips()).length === 0);
      assert.equal(await has('[data-comment-target]'), false, '不再画琥珀框');
      assert.deepEqual(await pins(), []);
      await sleep(400);
      await shot('打开第一处');
      const answer = async (words) => {
        await click('.cds-talk-choice', words);
        await until('答了', () => run(`${store}.threads.find((one) => one.id === ${store}.active)?.messages.length === 2`));
        await run(`(${store}.setActive(null), null)`);
      };
      await answer('改掉');
      await strip('还有没处理的，再出来', 'done', '看完了，指了 3 处。', 'see');
      for (const words of ['角标太抢眼', '照片偏暗']) {
        await click('.ask-see button', words);
        await until(`打开「${words}」`, async () => (await active()) === words);
        await answer('不用动');
      }
      await until('都处理完了', async () => (await each('.ask-see')).length === 0);
      await sleep(300);
      assert.deepEqual(await strips(), []);
    }),
    step('many', '几条一起：Mac 最多三条，不叠，做完的多于两条旧的先收；iPhone 只留最近交的一条，旧的收成标记；手按着的时候不变', async () => {
      const { name, id } = await layered();
      await visit(name);
      const items = [];
      const each3 = async (after) => {
        for (const which of ['light.lift', 'color.warm', 'color.vivid']) {
          await open();
          await word(which);
          items.push(await send());
          await until('收了', async () => !(await has(CARD)));
          await after?.();
        }
      };
      const only = () => until('只有最近交的那一条', async () => (await each('.ask-strip', '(node) => node.dataset.thread')).join() === threadOf(items.at(-1)));
      const done = (n) => tool('reply', { file: name, thread: items[n], result: 'done', text: `第 ${n + 1} 件做完了，写长一点好看出缩没缩。` });
      if (IOS) {
        await tapPaper(u(0.12, 0.6)); // 指着一处说的才有标记
        await each3(only);
        const marked = async () => (await each('[data-comment-pin]', '(node) => node.dataset.commentPin')).sort().join();
        await until('前两条各收成一个标记，眼前那条不另画', async () => (await marked()) === items.slice(0, 2).map(threadOf).sort().join());
        await steady('.ask-strip');
        await shot('小条-只留最近一条');
        // 旧的做完了也不冒出来；最近的做完了，就是它那一排。
        await done(0);
        await sleep(500);
        await only();
        await done(2);
        await strip('最近的做完了', 'done', '第 3 件做完了，写长一点好看出缩没缩。');
        assert.equal((await strips()).length, 1);
        await click('.ask-strip .ask-say');
        await until('点开看过就收，旧的不回来', async () => (await run(`${store}.active === ${JSON.stringify(threadOf(items[2]))}`)) && !(await has(".ask-strip")));
        return id;
      }
      await each3();
      await until('三条', async () => (await strips()).length === 3);
      const all = async () => each('.ask-strip', '(node) => { const { x, y, width, height } = node.getBoundingClientRect(); return [x, y, width, height]; }');
      await steady('.ask-strip');
      const boxes = await all();
      assert.ok(boxes.every((one, i) => boxes.slice(i + 1).every((other) => apart(one, other))), `叠着：${JSON.stringify(boxes)}`);
      await shot('小条-三条');
      await done(0);
      await strip('第一件', 'done', '第 1 件做完了，写长一点好看出缩没缩。');
      // 手正按着第一条：又做完一件，它不缩、不挪；松开这一下算点到了。
      const node = `${h.ALL}('.ask-strip[data-thread="${threadOf(items[0])}"]')[0]`;
      const held = await run(`JSON.stringify(${node}.getBoundingClientRect())`);
      await run(`(${node}.querySelector('.ask-say').dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, composed: true })), null)`);
      await done(1);
      await sleep(500);
      assert.equal(await run(`JSON.stringify(${node}.getBoundingClientRect())`), held, '按着时不变');
      await run(`(dispatchEvent(new PointerEvent('pointerup')), null)`);
      await strip('松手才换', 'done', '第 2 件做完了，写长一点好看出缩没缩。');
      await done(2);
      await until('旧的先收', async () => (await strips()).map(([, words]) => words.slice(0, 5)).join() === '第 2 件,第 3 件');
      return id;
    }),
    step('walk', '从头走一遍：点词交出去、在做、做完，拨一拨；给几个样子挑一个；帮我看看，看第一处', async () => {
      const { name, id } = await layered();
      await agent(id, { face: null, warm: null, logo: null });
      await visit(name);
      await calm();
      const look = async (n, what) => { await sleep(300); await shot(`走-${String(n).padStart(2, '0')}-${what}`); };
      const quiet = async () => { await until('卡片收了', async () => !(await has(CARD))); await calm(); await steady('.ask-strip'); };
      const adopt = async () => {
        await until('能采纳', async () => (await each('button', '(node) => node.textContent.trim() === "采纳" && !node.disabled')).includes(true));
        await click('button', '采纳');
        await settled();
        await until('面板收了，或能收了', async () => { if (await has('[data-tune-panel]')) await run('(window.__codaArtifacts.chrome.close(), null)'); return !(await has('[data-tune-panel]')) || !IOS; });
      };

      // 一、整张：点两个词。
      await open();
      await word('light.lift');
      await word('color.warm');
      await calm();
      await look(1, '点词');
      const first = await send();
      await strip('交到了', 'waits', '交给它了：把暗的地方救回来，颜色偏暖。', 'withdraw');
      await quiet();
      await look(2, '交出去');
      await reads(name, first);
      await strip('它读到了', 'doing', '在做：把暗的地方救回来，颜色偏暖。');
      await look(3, '在做');
      const tone = (light, contrast, warm, saturation) => ({ type: 'tone', light, contrast, warm, saturation });
      const writes = Object.entries({ // 调色放在字的下面，字不跟着变
        lift: { kind: 'adjust', name: '暗处救回来', place: { in: null, ord: '3' }, adjust: { type: 'curves', rgb: [[0, 8], [32, 66], [80, 114], [130, 145], [180, 184], [255, 255]] }, opacity: 0.7 },
        color: { kind: 'adjust', name: '颜色', place: { in: null, ord: '5' }, adjust: tone(0, 0, 24, 12) },
      }).map(([layer, data]) => ({ op: 'set', path: `layers/${layer}`, data }));
      const wrote = await tool('write', { file: name, item: first, writes });
      assert.equal(wrote.written, true, JSON.stringify(wrote));
      await tool('propose', {
        file: name, thread: first, say: '暗处救回来了，整张暖了一点。留了三颗旋钮。', title: '暗处和冷暖',
        controls: [{ id: 'strength', kind: 'slider', label: '暗处', min: 0, max: 1, step: 0.05, value: 0.7 }, { id: 'warm', kind: 'slider', label: '冷暖', min: -60, max: 60, step: 1, value: 24 }, { id: 'saturation', kind: 'slider', label: '浓淡', min: -40, max: 40, step: 1, value: 12 }],
        compute: "({ strength, warm, saturation }, artifact, kit) => kit.merge(kit.fade('lift', strength), kit.adjust('color', { warm, saturation }))",
      });
      await until('画面上有了', () => run(`${DESK}.layer('lift') !== null`));
      await strip('做完了，留了旋钮', 'done', '暗处救回来了，整张暖了一点。留了三颗旋钮。', 'dials,back');
      await sleep(1500); // 「刚改过」亮的那一下过去
      await quiet();
      await look(4, '做完');
      await act('dials');
      await until('面板开了', () => has('[data-tune-panel]'));
      const [x, y, w, thumb] = (await until('有「冷暖」', async () => (await each('[data-tune-panel] .cds-tune-slider', '(node) => { const { x, y, width, height } = node.getBoundingClientRect(), thumb = node.querySelector(".cds-tune-slider-thumb").getBoundingClientRect(); return [node.closest(".cds-tune-field").textContent, x, y + height / 2, width, thumb.x + thumb.width / 2]; }')).find(([words]) => words.includes('冷暖')))).slice(1);
      await stroke([[thumb, y], [(thumb + x + w * 0.9) / 2, y], [x + w * 0.9, y]]);
      await until('画面跟着拨', async () => (await run(`${DESK}.layer('color').adjust.warm`)) > 40);
      await calm();
      await look(5, '拨一拨');
      await adopt();
      await until('采纳的写进去了', async () => (await stored(id)).color.adjust.warm > 40);
      await until('采纳了，那条小条到头了', async () => (await strips()).length === 0);

      // 二、标题：给几个样子挑。
      await run(`(${DESK}.hold({ picked: { id: 'title', p: null } }), null)`);
      await open();
      await until('说的是标题', async () => (await about()) === '标题');
      await word('look.pick');
      await calm();
      await look(6, '点给几个我挑');
      const second = await send();
      assert.match(await reads(name, second), /- 样子·给几个我挑：.*给几个差别明显的样子，给几个照做法里写的/);
      await strip('它读到了', 'doing', '在做：字的样子给几个我挑。');
      const { size } = (await stored(id)).title.text;
      const LOOKS = { bold: { 'text.size': Math.round(size * 1.2), 'text.weight': 900, 'text.color': '#ffffff', glow: { color: '#3a1c08', blur: 24, opacity: 0.6, dx: 0, dy: 0 } }, fine: { 'text.size': Math.round(size * 0.8), 'text.weight': 300 }, eyes: { 'text.weight': 700, 'text.color': '#1f6f86' } };
      await tool('propose', {
        file: name, thread: second, say: '三个样子：粗大、细巧、眼睛的蓝。', title: '标题的样子',
        controls: [{ id: 'look', kind: 'choice', label: '样子', options: [{ value: 'now', label: '原样' }, { value: 'bold', label: '粗大' }, { value: 'fine', label: '细巧' }, { value: 'eyes', label: '眼睛的蓝' }], value: 'now' }],
        compute: `({ look }, artifact, kit) => { const all = ${JSON.stringify(LOOKS)}; return all[look] ? kit.set('title', all[look]) : []; }`,
      });
      await strip('给了几个', 'done', '三个样子：粗大、细巧、眼睛的蓝。', 'pick');
      await quiet();
      await look(7, '给了几个');
      await act('pick');
      await until('面板开了', () => has('[data-tune-panel]'));
      await until('有「粗大」', async () => (await each('[data-tune-panel] label, [data-tune-panel] button')).some((one) => one.trim() === '粗大'));
      await click('[data-tune-panel] label, [data-tune-panel] button', '粗大');
      await until('画面跟着换', async () => (await run(`${DESK}.layer('title').text.weight`)) === 900);
      await calm();
      await look(8, '挑一个');
      await adopt();
      await until('采纳的写进去了', async () => (await stored(id)).title.text.weight === 900);
      await until('这条也到头了', async () => (await strips()).length === 0);

      // 三、帮我看看。
      await run(`(${DESK}.hold({ picked: null }), null)`);
      await open();
      const third = await given(() => click(`${CARD} [data-do=see]`));
      await reads(name, third);
      for (const [at, say] of [['title', '字压在胸口的白毛上，有点抢'], [[...u(0.24, 0.02), ...u(0.18, 0.2)], '左耳尖贴着上边，挤']]) await tool('point', { file: name, at: Array.isArray(at) ? at : [at], say, choices: ['照你说的改', '不用动'] });
      await tool('reply', { file: name, thread: third, result: 'done', text: '看完了，指了 2 处。' });
      await strip('看完了', 'done', '看完了，指了 2 处。', 'see');
      await until('指出来的两处', async () => (await each('.ask-see button')).length === 2);
      await quiet();
      await look(9, '看完了');
      await act('see');
      await until('打开第一处', () => run(`${store}.active !== null`));
      await until('小条收了', async () => (await strips()).length === 0);
      await sleep(500);
      await look(10, '看第一处');
    }),
  ];
}
