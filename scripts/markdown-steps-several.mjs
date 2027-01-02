// 一句话说着几处（vendor 的 markdown-editor：remarks.ts、document.tsx、preview.ts、sheet.ts）：再指一处、点整段、去掉、说一句不滚、留下以后。
// 由 harness-markdown.mjs 跑，两种尺寸都走。
import assert from 'node:assert/strict';
import { choose } from './words-page.mjs';
import { LOOK, WIDTHS, fits } from './picking-bar.mjs';

const PIXEL = `data:image/svg+xml,${encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="220" height="120"><rect width="220" height="120" fill="#cfe3d4"/></svg>')}`;
const FILL = Array.from({ length: 14 }, (_, n) => `补充第 ${n + 1} 条：现场有人带路，跟着走就行。`).join('\n\n');
export const PLAN = `# 周末露营

两天一夜，周六早上出发，满了为止。

自己带水和睡袋，炉子大家公用。

| 项目 | 谁来 |
| --- | --- |
| 帐篷 | 小组自带 |
| 炉子 | 公用两台 |

![营地](${PIXEL})

- 防潮垫
- 头灯
  - 电池多带一副

更多见[说明](https://example.com/plan)这一页。

${FILL}

下雨就改到下一周。
`;

export function severalSteps(h) {
  const { check, ev, until, sleep, click, pick, write, cards, each, shot, open, go, visit, mode, frames, artifact, markIds, menu, IOS, settled, fold, onDisk, writeFile, at, ALL } = h;
  /** 选中的那一条：手机上选着字时在底下。 */
  const POP = IOS ? '.ca-chrome :is(.cc-pop, .cc-bar[data-mode="words"], .cc-bar[data-mode="phone"]):not([hidden])' : '.ca-chrome .cc-pop:not([hidden])';
  const bar = async () => (await each('.ca-chrome [data-id="picked"], .ca-chrome [data-id="add-words"], .ca-chrome [data-id^="pick-"]')).join('|');
  const says = (words) => until(`底下写着「${words}」`, async () => { const got = await bar(); if (got !== words) throw new Error(got); return true; });
  const NONE = '点一下加上，再点去掉|取消|说一句';
  const ONE = '已选 1 处，再点别处加上|取消|说一句';
  const some = (n, more = '取消|说一句') => `已选 ${n} 处|${more}`;
  const rows = () => each('[data-place-go]');
  const top = (editing = false) => ev(`Math.round(document.querySelector('${editing ? '.cm-scroller' : '.md-preview'}').scrollTop)`);
  const checks = () => ev(`document.querySelectorAll('[data-picked-check]').length`);
  const field = async () => (await each('[data-comment-card] textarea', '(node) => node.value'))[0] ?? null;
  const focused = () => each('[data-comment-card] textarea', '(node) => node.getRootNode().activeElement === node && document.hasFocus()').then((all) => all[0] === true);
  const dots = () => each('[data-comment-spare]', '(node) => node.dataset.commentSpare');
  /** 底下那一条刚换上来的 0.4 秒里不认点按（防连点），人没这么快。 */
  const adding = async (button) => { await click(button); await sleep(450); };
  const again = () => adding(`${POP} [data-id="again"]`);
  const push = (id) => click(`.ca-chrome [data-id="${id}"]`);
  /** 正文里这几个字现在在屏幕上哪里，不滚。 */
  const where = (words, within) => settled(`() => {
    const root = document.querySelector(${JSON.stringify(within)});
    const walk = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    while (walk.nextNode()) {
      const n = walk.currentNode.data.indexOf(${JSON.stringify(words)});
      if (n < 0) continue;
      const range = document.createRange();
      range.setStart(walk.currentNode, n);
      range.setEnd(walk.currentNode, n + ${words.length});
      const { left, top, width, height } = range.getBoundingClientRect();
      return { x: left + width / 2, y: top + height / 2, top };
    }
    throw new Error('没有「' + ${JSON.stringify(words)} + '」');
  }`);
  /** 手机上是真的手指：按鼠标算的话，选字是「松手就算」那一套。 */
  const tap = async ({ x, y }) => {
    if (!IOS) return h.frame.click(x, y);
    await sleep(350); // 隔开，免得浏览器当成双击；快点几下另有一步（several-quick）
    await h.frame.call('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] });
    await h.frame.call('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  };
  /** 真的点一下（手机上是手指）那几个字，不滚。 */
  const touch = async (words, within) => { const spot = await where(words, within); await tap(spot); await frames(2); };
  const picture = async () => {
    const spot = await settled(`() => { const node = document.querySelector('.md-preview img'); const { x, y, width, height } = node.getBoundingClientRect(); return node.complete && width > 50 && { x: x + width / 2, y: y + height / 2 }; }`);
    await tap(spot);
    await frames(2);
  };
  const scroll = async (to, editing = false) => { await ev(`document.querySelector('${editing ? '.cm-scroller' : '.md-preview'}').scrollTop = ${to}`); await frames(3); };
  /** 标着的字：一样深的几段｜卡片贴着的那段。 */
  const quoted = () => ev(`[...CSS.highlights.get('md-quoted') ?? [], '｜', ...CSS.highlights.get('md-quoted-main') ?? []].map(String).join('')`);
  /** 存下的那一条，照助手读到的：`places` 是每一处一句。 */
  const thread = async (file, words) => {
    const { threads } = await artifact('threads', { file, status: 'all' });
    const one = threads.find((each) => JSON.stringify(each).includes(words));
    return one && (await artifact('threads', { file, thread: one.id })).thread;
  };

  for (const editing of [false, true]) {
    const within = editing ? '.cm-content' : '.md-preview';
    const said = editing ? '编辑' : '预览';
    check(editing ? 'several-source' : 'several', `一句话说几处（${said}）：选几个字、再指一处、点整段${editing ? '' : '、一格、一张图'}，滚到别处再加，说一句不滚；去掉头一处、回去接着指，记下、重开`, async () => {
      const name = await open(PLAN, { editing, shown: null });
      await pick('周六早上出发', within);
      if (!editing) assert.deepEqual(await until('选中的那一条', async () => { const all = await each(`${POP} [data-id]`, '(node) => node.dataset.id'); return all.includes('say') && all; }), ['copy', 'say', 'again'], '再指一处在说一句右边');
      await again();
      await says(ONE);
      assert.deepEqual([await cards(), await ev('String(getSelection())')], [[], ''], '选蓝的放下了');
      await touch('自己带水', within);
      await says(some(2));
      if (!editing) {
        await touch('公用两台', within);
        await picture();
      } else {
        await touch('头灯', within);
        await touch('防潮垫', within);
      }
      await says(some(4));
      await until('每处一个勾', async () => (await checks()) === 4);
      await shot(editing ? 'several-source-adding' : 'several-adding');
      await touch('自己带水', within);
      await says(some(3));
      await touch('自己带水', within);
      await says(some(4));
      // 链接只加减，不打开。
      await touch('说明', within);
      await says(some(5));
      const chosen = await ev(`document.querySelectorAll('.md-image-lit').length`);
      if (!editing) assert.equal(chosen, 1, '图描了一圈');
      await scroll(600, editing);
      await until('滚到了', async () => (await top(editing)) > 300);
      await touch('补充第 6 条', within);
      await says(some(6));
      const before = await top(editing);
      const line = (await where('补充第 6 条', within)).top;
      await push('pick-say');
      await until('光标在留话框里', focused);
      await frames(6);
      assert.equal((await rows()).length, 3, '多的先折着');
      if (!IOS) assert.deepEqual([await top(editing), (await where('补充第 6 条', within)).top], [before, line], '页面一个像素没动');
      assert.match(await ev(`[...document.querySelectorAll('.md-quoted-main')].map((node) => node.textContent).join('')`), editing ? /补充第 6 条/ : /^$/);
      await write('这几处写短一点');
      await frames(4);
      if (!IOS) assert.equal(await top(editing), before, '打字也不动');
      await shot(editing ? 'several-source-writing' : 'several-writing');
      const full = await each('[data-place-more]');
      assert.deepEqual(full, ['还有 3 处']);
      const first = (await rows())[0];
      await click('[data-place-drop]');
      await until('头一处去掉了', async () => (await rows())[0] !== first);
      if (!IOS) assert.equal(await top(editing), before, '去掉一行也不动');
      assert.equal(await field(), '这几处写短一点');
      await adding('[data-place-add]');
      await says(some(5, '完成'));
      assert.deepEqual([await cards(), await markIds()], [[], []], '加减的时候卡片收着，自己的标记也不画');
      await shot(editing ? 'several-source-from-card' : 'several-from-card');
      await touch('补充第 7 条', within);
      await says(some(6, '完成'));
      const kept = await top(editing);
      await push('pick-done');
      await until('字还在', async () => (await field()) === '这几处写短一点' && focused());
      await frames(6);
      if (!IOS) assert.equal(await top(editing), kept);
      await click('[data-cds-part=keep]');
      const one = await until('记下了', () => thread(name, '这几处写短一点'));
      assert.match(one.label, / 等 6 处$/);
      assert.equal(one.places?.length, 6, JSON.stringify(one).slice(0, 600));
      await until('五个小点', async () => (await dots()).length === 5);
      if (!IOS) assert.equal(await top(editing), kept, '记下也不动');
      await shot(editing ? 'several-source-kept' : 'several-kept');
      await visit(name);
      await until('重开以后还是一个标记、五个小点', async () => (await markIds()).length === 1 && (await dots()).length === 5);
      await until('载入完', async () => (await top()) >= 0);
      const [main] = await markIds();
      await scroll(0, editing); // 重开停在上次看的地方，小点可能正在右上那几颗底下
      await click(`[data-comment-spare="${main}"]`);
      await until('点小点开的是同一条', async () => (await cards()).some((words) => words.includes('这几处写短一点')));
      await fold();
      return `${name}：${one.label}`;
    });
  }

  check('several-off', '取消、Esc 全放掉；一处都没选时「说一句」按不动；从卡片进来 Esc 等于完成，至少留一处；满十二处说一声', async () => {
    await open(PLAN, { editing: false, shown: null });
    const P = '.md-preview';
    for (const how of IOS ? ['取消'] : ['取消', 'Esc']) {
      await pick('周六早上出发', P);
      await again();
      await touch('自己带水', P);
      await says(some(2));
      await (how === 'Esc' ? h.frame.key('Escape') : push('pick-cancel'));
      await until(`${how}：全放掉`, async () => (await bar()) === '' && (await checks()) === 0 && (await cards()).length === 0);
      assert.deepEqual([await markIds(), await ev(`CSS.highlights.has('md-quoted')`)], [[], false]);
      await until('底边原来的回来', async () => (await each('.ca-chrome .cc-bar [data-id="mode"], .ca-chrome .cc-plus [data-id="edit"]')).length > 0);
    }
    await pick('周六早上出发', P);
    await again();
    await touch('周六早上出发', P);
    await says(NONE);
    assert.deepEqual(await each('.ca-chrome [data-id="pick-say"]', '(node) => node.disabled || node.getAttribute("aria-disabled") === "true"'), [true]);
    await shot('several-none');
    await touch('自己带水', P);
    await push('pick-say');
    await until('留话框', focused);
    await adding('[data-place-add]');
    await touch('自己带水', P);
    await until('至少留一处', async () => (await each('[data-toast]')).join().includes('至少留一处'));
    await touch('下雨就改', P).catch(() => {});
    await h.frame.key('Escape');
    await until('回到卡片', focused);
    await adding('[data-place-add]');
    for (let n = 1; n <= 14; n += 1) {
      await ev(`[...document.querySelectorAll('.md-preview p')].find((one) => one.textContent.startsWith('补充第 ${n} 条')).scrollIntoView({ block: 'center' })`);
      await touch(`补充第 ${n} 条`, P);
    }
    await until('满了说一声', async () => (await each('[data-toast]')).join().includes('一次最多 12 处'));
    await says(some(12, '完成'));
  });

  check('several-quick', '同一段快点两下：加上又去掉，不选中一个词；快点三下是加上；两下落在挨着的两段上，各算各的', async () => {
    /** 紧接着点几下，中间不等：[[x, y]…]。 */
    const quick = async (spots) => {
      if (IOS) await sleep(350); // 和上一次隔开
      for (const [n, { x, y }] of spots.entries()) {
        if (IOS) {
          await h.frame.call('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] });
          await h.frame.call('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
        } else for (const type of ['mousePressed', 'mouseReleased']) await h.frame.call('Input.dispatchMouseEvent', { type, x, y, button: 'left', clickCount: n + 1 });
      }
      await sleep(300); // 等迟到的
    };
    const clean = async (what) => assert.deepEqual([await ev('String(getSelection())'), await cards()], ['', []], `${what}：没有选中词，也没开卡片`);
    for (const editing of [false, true]) {
      const within = editing ? '.cm-content' : '.md-preview';
      const on = editing ? '编辑' : '预览';
      await open(PLAN, { editing, shown: null });
      await pick('周六早上出发', within);
      await again();
      await says(ONE);
      await ev(`(window.__details ? null : document.addEventListener('click', (event) => window.__details.push(event.detail), true), window.__details = [], null)`);
      const same = await where('自己带水', within);
      await quick([same, same]);
      assert.deepEqual(await ev('window.__details'), [1, 2], `${on}：浏览器认作双击`);
      await says(ONE);
      assert.equal(await checks(), 1);
      await clean(`${on}快点两下`);
      await quick([same, same, same]);
      await says(some(2));
      await clean(`${on}快点三下`);
      await quick([same, same]);
      await says(some(2));
      await clean(`${on}选着的那段快点两下`);
      // 挨着的两行，两下离得很近，一下在上一行的底边，一下在下一行的顶边。
      const [up, low] = [await where('防潮垫', within), await where('头灯', within)];
      const edge = (up.y + low.y) / 2;
      const border = [{ x: up.x, y: edge - 3 }, { x: up.x, y: edge + 3 }];
      await quick(border);
      await says(some(4));
      await clean(`${on}快点在交界`);
      await quick(border);
      await says(some(2));
      await clean(`${on}交界再快点两下`);
    }
  });

  check('several-nested', '同一段里先选几个字、再加整段：点在字上先去掉字，再点才是整段；点蓝勾也是去掉', async () => {
    for (const editing of [false, true]) {
      const within = editing ? '.cm-content' : '.md-preview';
      const on = editing ? '编辑' : '预览';
      await open(PLAN, { editing, shown: null });
      await pick('周六早上出发', within);
      await again();
      await says(ONE);
      await touch('两天一夜', within);
      await says(some(2));
      await until(`${on}：每处一个勾`, async () => (await checks()) === 2);
      await touch('早上', within);
      await says(ONE);
      const left = async (want) => assert.equal(await ev(editing ? `[...document.querySelectorAll('.md-quoted')].map((node) => node.textContent).join('')` : `[...CSS.highlights.get('md-quoted') ?? []].map(String).join('')`), want, `${on}：留下的是整段`);
      await left('两天一夜，周六早上出发，满了为止。');
      await touch('早上', within);
      await says(NONE);
      await touch('自己带水', within);
      await says(ONE);
      const tick = await settled(`() => { const node = document.querySelector('[data-picked-check]'); if (!node) return null; const { x, y, width, height } = node.getBoundingClientRect(); return { x: x + width / 2, y: y + height / 2 }; }`);
      await tap(tick);
      await says(NONE);
    }
  });

  check('several-same', '一模一样的再选一次就是去掉：鼠标拖两次（预览、源码）；iPhone 底下那颗写着「去掉」，直接点「说一句」不少一处，正文动了跟着挪', async () => {
    if (!IOS) {
      // 源码那边编辑器自己也会报选区变了：拖一次只算一回。
      for (const editing of [false, true]) {
        const within = editing ? '.cm-content' : '.md-preview';
        await open(PLAN, { editing, shown: null });
        await pick('周六早上出发', within);
        await again();
        await pick('炉子大家公用', within);
        await says(some(2));
        await pick('炉子大家公用', within);
        await says(ONE);
      }
      return;
    }
    const name = await open(PLAN, { editing: false, shown: null });
    const P = '.md-preview';
    await pick('周六早上出发', P);
    await again();
    const offers = (what) => until(`有「${what}」`, async () => (await bar()).includes(`|${what}|`));
    await pick('炉子大家公用', P);
    await offers('加上');
    await push('add-words');
    await says(some(2));
    await pick('炉子大家公用', P);
    await offers('去掉');
    await shot('several-same');
    await push('add-words');
    await says(ONE);
    await pick('满了为止', P);
    await offers('加上');
    await push('add-words');
    await says(some(2));
    await pick('满了为止', P);
    await offers('去掉');
    await push('pick-say');
    await until('一处没少', async () => (await rows()).length === 2 && focused());
    await adding('[data-place-add]');
    await pick('防潮垫', P);
    await writeFile(at(name), PLAN.replace('# 周末露营', '# 周末露营\n\n先看这一句，再看下面的。'));
    await until('预览换了', () => ev(`document.querySelector('.md-preview').textContent.includes('先看这一句')`));
    await push('pick-done');
    await until('三处', async () => (await rows()).length === 3);
    assert.match((await rows())[2], /防潮垫/);
  });

  check('several-done', '说着几处的那条交出去、做完：小条说着，标记和小点先不画；重开以后人还没关的照画，打开还是几行；关掉才都没有', async () => {
    const P = '.md-preview';
    const name = await open(PLAN, { editing: false, shown: null });
    await pick('周六早上出发', P);
    await again();
    await touch('自己带水', P);
    await touch('防潮垫', P);
    await push('pick-say');
    await until('光标在留话框里', focused);
    await write('这几处写短');
    await click('[data-cds-part=send]');
    const one = await until('交给了会话', async () => { const found = await thread(name, '这几处写短'); return found?.agent && found; });
    const drawn = async (what) => { await until(`${what}：一个标记、两个小点`, async () => JSON.stringify([await markIds(), await dots()]) === JSON.stringify([[one.id], [one.id, one.id]])); };
    const told = (what, ...states) => until(`${what}：小条说着，标记和小点不画`, async () => (await each(`.ask-strip[data-thread="${one.id}"]`, '(node) => node.dataset.state')).filter((one) => states.includes(one)).length === 1 && (await markIds()).length + (await dots()).length === 0);
    await told('交出去以后', 'waits', 'doing'); // 上面读过这一条，助手就算看到了
    await artifact('reply', { file: name, thread: `${one.id}#1`, text: '都写短了。', result: 'done' });
    await until('回话到了', async () => (await artifact('threads', { file: name, thread: one.id })).thread.agent?.status === 'replied');
    await sleep(300); // 等迟到的
    await told('做完以后', 'done');
    await shot('several-done');
    await visit(name);
    await drawn('重开以后');
    await click(`[data-mark="${one.id}"]`);
    await until('打开还是三行，回话也在', async () => (await rows()).length === 3 && (await cards()).join().includes('都写短了'));
    await artifact('resolve', { file: name, thread: one.id });
    await fold(); // 处理完的，卡片开着时还画着它在哪
    await until('关掉就都没有了', async () => (await markIds()).length + (await dots()).length === 0);
  });

  check('several-marks', '标记和小点让开时（藏起来、一处一处加减）：点不到，键盘也走不到；回来以后都行，手指点得到的一圈没变小', async () => {
    const P = '.md-preview';
    const name = await open(PLAN, { editing: false, shown: null });
    await pick('周六早上出发', P);
    await again();
    await touch('自己带水', P);
    await push('pick-say');
    await until('光标在留话框里', focused);
    await write('这两处写短');
    await click('[data-cds-part=keep]');
    const one = await until('记下了', () => thread(name, '这两处写短'));
    await until('页面也收到了，卡片收了', async () => (await markIds())[0] === one.id && (await cards()).length === 0);
    /** 每一个：[点在正中落在它身上吗, 光标停得上去吗, 标记左边再往外 8 像素还是它吗]。 */
    const reach = () => ev(`(() => {
      const deep = (root) => [...root.querySelectorAll('*')].flatMap((node) => [node, ...(node.shadowRoot ? deep(node.shadowRoot) : [])]);
      const hit = (x, y) => { let at = document.elementFromPoint(x, y); while (at?.shadowRoot?.elementFromPoint(x, y)) at = at.shadowRoot.elementFromPoint(x, y); return at; };
      return deep(document).filter((node) => node.matches('[data-mark], [data-comment-spare]')).map((node) => {
        const { left, top, right, bottom } = node.getBoundingClientRect();
        const [x, y] = [(left + right) / 2, (top + bottom) / 2];
        const mine = (x, y) => node.contains(hit(x, y));
        node.focus();
        const stopped = node.getRootNode().activeElement === node;
        node.blur();
        return [mine(x, y), stopped, !node.matches('[data-mark]') || mine(left - 8, y)];
      });
    })()`);
    const all = (yes) => until(yes ? '都点得到、走得到' : '都点不到、走不到', async () => { const got = await reach(); if (got.length !== 2 || got.some(([hit, stopped, wide]) => hit !== yes || stopped !== yes || (yes && !wide))) throw new Error(JSON.stringify(got)); return true; });
    await all(true);
    await menu('隐藏批注标记');
    await all(false);
    await menu('隐藏批注标记');
    await all(true);
    await pick('周六早上出发', P);
    await again();
    await says(ONE);
    await all(false);
    await shot('several-marks');
    await push('pick-cancel');
    await all(true);
  });

  check('several-away', '多选到一半、没写字就再指一处、再指一处到一半，换走再回来：不在多选里、没有东西选着；写了一半的话还说着那几处', async () => {
    const there = await open(PLAN, { editing: false, shown: null });
    const here = await open(PLAN, { editing: false, shown: null });
    const P = '.md-preview';
    const parked = () => each('[data-mark="parked"]');
    const clean = async (what, left) => {
      await sleep(300); // 等迟到的
      assert.deepEqual([await bar(), await each(`${POP} [data-id]`), await checks(), await cards(), await quoted(), await ev(`String(getSelection())`)], ['', [], 0, [], '｜', ''], `${what}：没有东西选着，也不在多选里`);
      assert.equal(await ev(`document.querySelectorAll('[data-choosing], .md-image-lit').length`), 0, what);
      assert.equal((await parked()).length, left, `${what}：留着没写完的几份`);
    };
    const to = async (name) => {
      await go(name);
      await until(`换到 ${name}`, () => ev(`document.querySelector('.ca-path').textContent === ${JSON.stringify(name)} && Boolean(document.querySelector('.cm-content')) && Boolean(document.querySelector('.md-preview p'))`));
      await frames(4);
    };
    const away = async (what, left = 0) => {
      await to(there);
      await clean(`${what}，换走`, 0);
      await to(here);
      await clean(`${what}，换回来`, left);
    };
    const two = async () => {
      await pick('周六早上出发', P);
      await again();
      await touch('自己带水', P);
      await says(some(2));
    };
    await two();
    await away('多选到一半');
    await two();
    await push('pick-say');
    await until('光标在留话框里', focused);
    await adding('[data-place-add]');
    await away('没写字就再指一处');
    await two();
    await push('pick-say');
    await until('光标在留话框里', focused);
    await write('这几处一起');
    await adding('[data-place-add]');
    await touch('防潮垫', P);
    await says(some(3, '完成'));
    await away('再指一处到一半', 1);
    const kept = async (what) => {
      await click('[data-mark="parked"]');
      await until(`${what}：打开还是三处`, async () => (await rows()).length === 3);
      assert.deepEqual([await field(), await bar()], ['这几处一起', ''], `${what}：字还在，不在多选里`);
      assert.match((await rows())[2], /防潮垫/);
    };
    await kept('换回来');
    await visit(here);
    await until('重开', async () => (await parked()).length + (await cards()).length > 0);
    await clean('整页重开', 1);
    await kept('整页重开');
  });

  check('several-moved', '写着的时候别处改了字：几处都跟着；有一处被删了就去掉，说一声', async () => {
    const name = await open(PLAN, { editing: false, shown: null });
    const P = '.md-preview';
    await pick('周六早上出发', P);
    await again();
    await touch('自己带水', P);
    await touch('头灯', P);
    await says(some(3));
    await push('pick-say');
    await write('改一改');
    const next = PLAN.replace('# 周末露营', '# 周末露营\n\n先看这一句。').replace('自己带水和睡袋', '自己带足水和睡袋').replace('- 头灯\n  - 电池多带一副\n', '');
    await writeFile(at(name), next);
    await until('没了的那处去掉了', async () => (await rows()).length === 2);
    await until('说了一声', async () => (await each('[data-toast]')).join().includes('有 1 处已经没了'));
    assert.match((await rows())[1], /自己带足水和睡袋/);
    await until('重画以后底色还在', async () => (await quoted()) === '周六早上出发｜自己带足水和睡袋，炉子大家公用。');
    await shot('several-moved');
    await click('[data-cds-part=keep]');
    const one = await until('记下了', () => thread(name, '改一改'));
    assert.equal(one.places?.length, 2, JSON.stringify(one).slice(0, 600));
    assert.match(one.label, /周六早上出发.* 等 2 处$/);
    // 头一处没了，别处还在：标记换到还在的那处，不说整条没了。
    await writeFile(at(name), next.replace('两天一夜，周六早上出发，满了为止。\n\n', ''));
    await until('标记还有一个，小点没了', async () => (await markIds()).length === 1 && (await dots()).length === 0 && !(await ev(`document.querySelector('.md-preview').textContent`)).includes('两天一夜'));
    assert.equal(await onDisk(name), next.replace('两天一夜，周六早上出发，满了为止。\n\n', ''));
  });

  check('several-stay', '卡片贴着哪一处，打字、窗口变窄（iPhone 是键盘起落）都不跳回头一处，换了看法点第二处的小点还开在那里；iPhone 上加减时眼前那一行不跳', async () => {
    await open(`${PLAN}\n${FILL.replaceAll('补充', '另外')}\n\n${FILL.replaceAll('补充', '还有')}\n`, { editing: false, shown: null });
    const P = '.md-preview';
    const FAR = '补充第 9 条';
    await touch('自己带水', P); // 先让框有焦点：整篇很长，`pick` 点正中点不到
    await pick('周六早上出发', P);
    await again();
    await scroll(600);
    await touch(FAR, P);
    await push('pick-say');
    await until('留话框', focused);
    await write('挪一挪');
    const near = async (when) => until(`${when}：还贴着第二处，看得见`, async () => {
      const [words, { top }, room] = [await quoted(), await where(FAR, P), await ev('innerHeight')];
      if (words !== `周六早上出发｜${FAR}：现场有人带路，跟着走就行。` || top < 0 || top > room) throw new Error(`${words} ${top}/${room}`);
      return true;
    });
    await near('打字');
    const { width, height } = h.DEVICE;
    try {
      if (IOS) {
        const keyboard = async (up) => { await h.resize(width, up ? height - 336 : height); await sleep(400); };
        await keyboard(true);
        await near('键盘上来');
        const line = async () => (await where(FAR, P)).top;
        const before = await line();
        await adding('[data-place-add]');
        await keyboard(false);
        const during = await line();
        await push('pick-done');
        await until('回到卡片', focused);
        await keyboard(true);
        await near('再上来');
        assert.deepEqual([during, await line()].map((one) => Math.abs(one - before) <= 1), [true, true], `眼前那一行：${before} → ${during} → ${await line()}`);
      } else {
        for (const narrow of [860, 480]) {
          await h.resize(narrow);
          await sleep(300);
          await near(`${narrow} 宽`);
          await shot(`several-stay-${narrow}`);
        }
      }
    } finally {
      await h.resize();
      await sleep(300);
    }
    if (IOS) return;
    await mode('编辑'); // 点别处，卡片先收起来
    const from = await top(true);
    await click('[data-comment-spare]');
    await until('源码里也贴着第二处', async () => (await ev(`[...document.querySelectorAll('.md-quoted-main')].map((node) => node.textContent).join('')`)).startsWith(FAR));
    assert.equal(await top(true), from, '本来就看得见，不滚');
    assert.equal(await field(), '挪一挪');
  });

  if (!IOS) check('several-keys', 'Mac 上一处一处加减时用键盘选字：停住了出「加上」，鼠标点它加得上（预览、编辑）', async () => {
    for (const editing of [false, true]) {
      const within = editing ? '.md-source .cm-content' : '.md-preview .md-body';
      await open(PLAN, { editing, shown: null });
      await pick('周六早上出发', editing ? '.cm-content' : '.md-preview');
      await again();
      await ev(choose(within, ['自己带水', 0], ['自己带水', 4]));
      await until('有加上', async () => (await bar()).includes('|加上|'));
      await click('.ca-chrome [data-id="add-words"]');
      await until(`${editing ? '编辑' : '预览'}里加上了`, async () => (await bar()).startsWith('已选 2 处'));
      await click('.ca-chrome [data-id="pick-cancel"]');
    }
  });

  if (IOS) check('several-fit', '底下那一条在 320、375、390、430 宽都放得下，带着「加上」也一样：先换短句、再收紧', async () => {
    await open(PLAN, { editing: false, shown: null });
    const P = '.md-preview';
    const size = async (wide) => { await h.resize(wide); await sleep(300); };
    const seen = [];
    try {
      for (const wide of WIDTHS) {
        await size(wide);
        await pick('周六早上出发', P);
        await again();
        fits(await ev(LOOK), ['取消', '说一句'], `一处，${wide} 宽`);
        await pick('炉子大家公用', P);
        await until('有加上', async () => (await bar()).includes('|加上|'));
        const now = await ev(LOOK);
        fits(now, ['加上', '取消', '说一句'], `带「加上」，${wide} 宽`);
        seen.push(now.words[0]);
        // 最宽的一种：一处没选、手上又选着几个字，那一句没有更短的可换。
        await touch('周六早上出发', P); // 头一下只是放开选着的字
        await until('放开了', async () => !(await bar()).includes('|加上|'));
        await touch('周六早上出发', P);
        await until('一处没选', async () => (await bar()).startsWith('点一下'));
        await pick('炉子大家公用', P);
        await until('有加上', async () => (await bar()).includes('|加上|'));
        const none = await ev(LOOK);
        fits(none, ['加上', '取消', '说一句'], `一处没选、带「加上」，${wide} 宽`);
        assert.match(none.words[0], /^点一下/);
        await shot(`several-fit-${wide}`);
        await push('pick-cancel');
        await until('退出来了', async () => (await bar()) === '');
      }
      return seen.join('｜');
    } finally {
      await size();
    }
  });

  if (IOS) check('several-handles', 'iPhone：选着字就有「加上」；没点它直接点「说一句」「完成」也加上；点别处是不要了', async () => {
    await open(PLAN, { editing: false, shown: null });
    const P = '.md-preview';
    await pick('周六早上出发', P);
    await again();
    await pick('炉子大家公用', P);
    await says('已选 1 处，再点别处加上|加上|取消|说一句');
    await shot('several-add-words');
    await push('add-words');
    await says(some(2));
    assert.equal(await ev('String(getSelection())'), '');
    await pick('满了为止', P);
    await push('pick-say');
    await until('三行', async () => (await rows()).length === 3 && focused());
    assert.match((await rows())[2], /满了为止/);
    await adding('[data-place-add]');
    await pick('防潮垫', P);
    await push('pick-done');
    await until('四处', async () => (await each('[data-place-more]')).join() === '还有 1 处');
    await adding('[data-place-add]');
    await pick('头灯', P);
    await until('有加上', async () => (await bar()).includes('加上'));
    await touch('电池多带', P);
    await until('点别处只是放下', async () => (await bar()) === some(4, '完成'));
    await push('pick-done');
  });

  check('several-draft', '话写到一半、两处离得很远：点另一处那一行，写话的卡片还看得见，字和光标不丢', async () => {
    const P = '.md-preview';
    const [A, B] = ['周六早上出发', '下雨就改到下一周'];
    await open(PLAN, { editing: false, shown: null });
    await pick(A, P);
    await again();
    await says(ONE);
    await scroll(99999);
    await touch(B, P);
    await says(some(2));
    await push('pick-say');
    await until('光标在留话框里', focused);
    await write('这两处写短一点');
    const caret = () => each('[data-comment-card] textarea', '(node) => (node.getRootNode().activeElement === node ? node.selectionStart : null)').then((all) => all[0]);
    await ev(`${ALL}('[data-comment-card] textarea')[0].setSelectionRange(4, 4)`);
    const near = async (words, what) => {
      await click('[data-place-go]', words);
      await until(what, async () => {
        const at = await where(words, P);
        const [card] = await each('[data-comment-card]', '(node) => { const r = node.getBoundingClientRect(); return getComputedStyle(node).visibility === \'hidden\' ? null : { top: r.top, bottom: r.bottom }; }');
        if (!card) throw new Error('卡片看不见');
        const height = await ev('innerHeight');
        if (at.y < 0 || at.y > height || card.top < -1 || card.bottom > height + 1 || (IOS && at.y >= card.top)) throw new Error(JSON.stringify({ at, card, height }));
        return true;
      });
      assert.deepEqual([await field(), await caret()], ['这两处写短一点', 4], `${what}：字和光标`);
    };
    await near(A, '点第一行');
    await shot('several-draft');
    await near(B, '点回第二行');
    await near(A, '再点第一行');
  });

  check('several-move', '卡片开着时点另一处的小点：卡片挪过去不收、页面不动；点贴着的那一处才收起', async () => {
    const P = '.md-preview';
    // 手机上卡片从底下升着：第二处要在它上面。
    const [A, B] = ['周六早上出发', IOS ? '公用两台' : '电池多带一副'];
    const name = await open(PLAN, { editing: false, shown: null });
    await pick(A, P);
    await again();
    await touch(B, P);
    await push('pick-say');
    await until('光标在留话框里', focused);
    await write('这两处写短');
    await click('[data-comment-card] button', '先记下');
    const one = await until('记下了', () => thread(name, '这两处写短'));
    await until('一个标记、一个小点', async () => JSON.stringify([await markIds(), await dots()]) === JSON.stringify([[one.id], [one.id]]));
    await fold();
    await until('卡收着', async () => (await cards()).length === 0);
    const from = await top();
    /** 卡片开着、深一点的那段是哪几个字。 */
    const stuck = (words, what) => until(what, async () => {
      const got = [(await cards()).length, await ev(`[...CSS.highlights.get('md-quoted-main') ?? []].map(String).join('')`)];
      if (got[0] !== 1 || got[1] !== words) throw new Error(JSON.stringify(got));
      return true;
    });
    const press = async (selector) => { await click(selector); await frames(4); };
    const gone = (what) => until(what, async () => (await cards()).length === 0);
    await press('[data-mark]');
    await stuck(A, '从标记开，贴着第一处');
    await press('[data-comment-spare]');
    await stuck(B, '点第二处的小点：贴过去，卡片没收');
    await shot('several-move');
    const card = await settled(`() => { const r = ${ALL}('[data-comment-card]')[0].getBoundingClientRect(); return { top: r.top, bottom: r.bottom }; }`);
    const gap = async (words) => { const { y } = await where(words, P); return Math.round(Math.max(card.top - y, 0, y - card.bottom)); };
    const [near, far] = [await gap(B), await gap(A)];
    if (IOS) assert.ok((await where(B, P)).y < card.top, `第二处没被卡片盖住：${JSON.stringify([await where(B, P), card])}`);
    else assert.ok(near <= 40 && far > 40, `卡片在第二处旁边：离第二处 ${near}、离第一处 ${far}`);
    await press('[data-comment-spare]');
    await gone('点贴着的那一处：收起');
    await press('[data-comment-spare]');
    await stuck(B, '收着的时候从小点开');
    await press('[data-mark]');
    await stuck(A, '完整的标记也是其中一处：挪回来');
    await press('[data-mark]');
    await gone('再点它：收起');
    assert.equal(await top(), from, '页面没动');
  });
}
