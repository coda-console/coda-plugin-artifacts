// 图片测试台里「请助手做」那几步（harness-image.mjs 跑，名字都以 ask- 开头）：真的模块，助手那一头照工具接口自己调。
// 点的词只用「明暗」「颜色」两行：这两行不会从词表里拿掉。
import assert from 'node:assert/strict';

export function askSteps(h) {
  const { IOS, WEBKIT, DESK, store, run, until, has, each, click, press, bar, shot, type, field, stroke, onPage, tapPaper, inkOf, layered, visit, u, sleep, page, keyboard, KEYS, height, width, told, plugin, threads, net, asks, tool, stored, agent, service, pins } = h;
  const CARD = '.ask[data-size=full]';
  const SMALL = '.ask[data-size=small]';
  const box = (selector) => each(selector, '(node) => { const { x, y, width, height } = node.getBoundingClientRect(); return [x, y, width, height]; }').then(([one]) => one);
  const apart = (a, b) => a[0] >= b[0] + b[2] || b[0] >= a[0] + a[2] || a[1] >= b[1] + b[3] || b[1] >= a[1] + a[3];
  const steady = async (selector = CARD) => { let last = ''; return until(`${selector} 停稳了`, async () => { const now = await box(selector); const same = now && JSON.stringify(now) === last; last = JSON.stringify(now); return same && now; }); };
  /** 画面让开、让回来都停了。 */
  const calm = async () => { let last = ''; return until('画面停稳了', async () => { const now = JSON.stringify([await onPage([0, 0]), await onPage(u(1, 1))]); const same = now === last; last = now; await sleep(60); return same; }); };
  /** 说的是谁。 */
  const about = (card = CARD) => each(`${card} .ask-head > b`).then(([one]) => one);
  const written = (card = CARD) => each(`${card} textarea`, '(node) => node.value').then(([one]) => one);
  const lit = (card = CARD) => each(`${card} [aria-pressed=true]`, '(node) => node.dataset.word');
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
  /** 交出去，回来的是条目编号。 */
  const given = async (press) => {
    const letters = told.length;
    await press();
    await until('信到了', () => told.length > letters);
    return /条目：(\S+)/.exec(told.at(-1))[1];
  };
  const send = () => given(() => click(`${CARD} [data-cds-part=send]`));
  const threadOf = (item) => item.slice(0, item.indexOf('#'));
  /** 助手拿编号读了这一条。替身：模块还不记，记下以后借一个表情让页面再取一遍。 */
  const reads = async (id, item) => {
    asks.readBy(item);
    const thread = threadOf(item), message = (await service('GET', `/files/${id}/comments`)).threads.find((one) => one.id === thread).messages[0].id;
    for (const on of [true, false]) await service('POST', `/files/${id}/comments/react`, { thread, message, emoji: '👀', on });
  };

  return [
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
    step('type', '打字：词表收成一行只留对得上的；点中它，打的那几个字换成它的说法；iPhone 上键盘不收', async () => {
      const { name } = await layered();
      await visit(name);
      await open();
      await click(`${CARD} textarea`);
      if (WEBKIT && IOS) await run(`(${h.ALL}('${CARD} textarea')[0].focus(), null)`);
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
      if (IOS) await click('.ca-chrome [data-id="done"]');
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
    step('small', '「说一句」是小号：光标在里面，上面一行四个词；点画面上另一样，说的换成它，话跟着走；底边那颗换成大的', async () => {
      const { name } = await layered();
      await visit(name);
      await tapPaper(await inkOf('title'));
      await click('.ca-chrome .cc-pop button', '说一句');
      await until('光标在里面', async () => (await has(SMALL)) && (await caret()) === '');
      assert.equal(await about(SMALL), '标题');
      const words = await each(`${SMALL} .ask-word`);
      assert.equal(words.length, 4, words.join());
      const inside = await each(`${SMALL} .ask-word`, '(node) => { const box = node.closest(".ask").getBoundingClientRect(), { right } = node.getBoundingClientRect(); return right <= box.right; }');
      assert.ok(inside.every(Boolean), `一行摆得下：${words.join()}`);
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
      if (IOS) return;
      await bar('ask');
      await until('换成大的，说的还是角标', async () => (await has(CARD)) && (await about()) === '角标' && !(await has(SMALL)));
      assert.equal(await written(), '靠左一点');
    }),
    step('hand', '交出去：没回音时卡片不收、`↑` 不再接；送到了才收，带上认出来的词；两颗整的直接交，要旋钮的说明要面板；先记下的不惊动助手', async () => {
      const { name } = await layered();
      await visit(name);
      await open();
      await word('light.lift');
      await word('color.warm');
      let arrive;
      net.mail = new Promise((resolve) => { arrive = resolve; });
      const letters = told.length;
      await click(`${CARD} [data-cds-part=send]`);
      await until('在交', () => run(`${store}.writing.includes('send')`));
      assert.deepEqual([await has(CARD), await written(), await run(`(${h.ALL}('${CARD} [data-do=see]')[0].disabled)`), await h.pins()], [true, '把暗的地方救回来，颜色偏暖。', true, []]);
      await shot('请助手做-在交');
      if (IOS) assert.equal(await caret(), null, '交的时候不把键盘叫出来');
      arrive();
      net.mail = null;
      await until('送到了才收', async () => !(await has(CARD)));
      assert.equal(told.length, letters + 1);
      assert.deepEqual([asks.sent.at(-1).asks, asks.sent.at(-1).wants], [{ on: 'whole', words: ['light.lift', 'color.warm'] }, undefined]);
      assert.equal(await run(`${store}.active`), null, '不另开一张批注卡片');
      await open();
      assert.equal(await written(), '', '交出去的字清掉了');
      await word('light.lift');
      await click(`${CARD} [data-do=dials]`);
      await until('要旋钮的也交了', async () => !(await has(CARD)));
      assert.deepEqual([asks.sent.at(-1).text, asks.sent.at(-1).asks, asks.sent.at(-1).wants], ['给我几颗旋钮', { on: 'whole', words: ['dials'] }, 'panel']);
      await open();
      assert.equal(await written(), '把暗的地方救回来。', '没交的那句还在');
      await click(`${CARD} button`, '先记下');
      await until('记下了就收', async () => !(await has(CARD)));
      assert.deepEqual([asks.sent.at(-1).asks.words, told.length], [['light.lift'], letters + 2]);

      // 小号也算从卡片交的：说的是哪一类跟着走，自己打的话一个词都没认出来也带着。
      await calm();
      await tapPaper(await inkOf('title'));
      await click('.ca-chrome .cc-pop button', '说一句');
      await until('小号开了', () => has(SMALL));
      await type('换个可爱一点的字体');
      await click(`${SMALL} [data-cds-part=send]`);
      await until('小号也收了', async () => !(await has(SMALL)));
      assert.deepEqual(asks.sent.at(-1).asks, { on: 'text', words: [] });
      assert.equal(told.length, letters + 3);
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
    step('strip', '小条：它下一轮会读到 → 在做 → 做完；重开还在；回到这条之前；人动了别的就收，重开不再出', async () => {
      const { name, id } = await layered();
      await visit(name);
      await open();
      await word('light.lift');
      await word('color.warm');
      const item = await send();
      await strip('交到了', 'waits', '它下一轮会读到', 'withdraw');
      assert.equal(await has(CARD), false);
      const at = await steady('.ask-strip');
      assert.ok(apart(at, await box(IOS ? '.ca-chrome .cc-plus' : '.ca-chrome .cc-bar')) && at[1] > height / 2, `停在底边那条上面：${at}`);
      await shot('小条-交到了');
      await visit(name);
      await strip('重开还在', 'waits', '它下一轮会读到', 'withdraw');
      await reads(id, item);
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
      assert.deepEqual(await pins(), [], '做完了的不留气泡');
      await visit(name);
      await sleep(600);
      assert.deepEqual(await strips(), []);
    }),
    step('back', '撤回：贴着说的那样东西；收回来以后批注没了，话和点过的词回到卡片里；做不成的照它的原话写，点开就是那条批注', async () => {
      const { name } = await layered();
      await visit(name);
      await run(`(${DESK}.hold({ picked: { id: 'title', p: null } }), null)`);
      await open();
      const [first] = await each(`${CARD} .ask-row .ask-word`, '(node) => node.dataset.word');
      await word(first);
      const said = await written();
      await send();
      await strip('交到了', 'waits', '它下一轮会读到', 'withdraw');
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
      assert.deepEqual([await written(), await lit(), (await threads()).length], [said, [first], 0]);
      await until('小条没了', async () => (await strips()).length === 0);
      const item = await send();
      await tool('reply', { file: name, thread: item, result: 'failed', text: '标题在另一份文件里，改不了。' });
      await strip('没做成', 'failed', '标题在另一份文件里，改不了。');
      await click('.ask-strip .ask-say');
      await until('打开那条批注', () => run(`${store}.active === ${JSON.stringify(threadOf(item))}`));
      await until('点开看过就收', async () => (await strips()).length === 0);
    }),
    step('dials', '「给我几颗旋钮」：做完了小条上有「拨一拨」，点开就是那块面板', async () => {
      const { name } = await layered();
      await visit(name);
      await open();
      const item = await given(() => click(`${CARD} [data-do=dials]`));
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
      const { name } = await layered();
      await visit(name);
      await open();
      const item = await given(() => click(`${CARD} [data-do=see]`));
      for (const [at, say] of [['title', '字有点挤'], ['logo', '角标太抢眼'], ['photo', '照片偏暗']]) asks.askedFor((await tool('point', { file: name, at: [at], say, choices: ['改掉', '不用动'] })).thread, item);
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
    step('many', '几条一起：最多三条，不叠；做完的多于两条旧的先收，iPhone 上前一条缩成一行；手按着的时候不变', async () => {
      const { name, id } = await layered();
      await visit(name);
      const items = [];
      for (const which of ['light.lift', 'color.warm', 'color.vivid']) {
        await open();
        await word(which);
        items.push(await send());
        await until('收了', async () => !(await has(CARD)));
      }
      await until('三条', async () => (await strips()).length === 3);
      const all = async () => each('.ask-strip', '(node) => { const { x, y, width, height } = node.getBoundingClientRect(); return [x, y, width, height]; }');
      await steady('.ask-strip');
      const boxes = await all();
      assert.ok(boxes.every((one, i) => boxes.slice(i + 1).every((other) => apart(one, other))), `叠着：${JSON.stringify(boxes)}`);
      await shot('小条-三条');
      const done = (n) => tool('reply', { file: name, thread: items[n], result: 'done', text: `第 ${n + 1} 件做完了，写长一点好看出缩没缩。` });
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
      if (IOS) {
        await until('前一条缩成一行', async () => (await each('.ask-strip[data-fold] .ask-say')).join().startsWith('第 1 件'));
        await steady('.ask-strip');
        await shot('小条-缩成一行');
      }
      await done(2);
      await until('旧的先收', async () => (await strips()).map(([, words]) => words.slice(0, 5)).join() === '第 2 件,第 3 件');
      return id;
    }),
  ];
}
