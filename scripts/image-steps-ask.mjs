// 图片测试台里「请助手做」那几步（harness-image.mjs 跑，名字都以 ask- 开头）：真的模块，助手那一头照工具接口自己调。
// 点的词只用「明暗」「颜色」两行：这两行不会从词表里拿掉。
import assert from 'node:assert/strict';

export function askSteps(h) {
  const { IOS, WEBKIT, DESK, store, run, until, has, each, click, press, bar, shot, type, field, stroke, onPage, tapPaper, inkOf, layered, visit, u, sleep, page, keyboard, KEYS, height, width, told, plugin, threads, net, asks, hint } = h;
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
  ];
}
