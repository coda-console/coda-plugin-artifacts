// 一句话说着几处（vendor 的 html-editor：remarks.ts、pointing.ts，框里的 inside.ts）：框选、一处一处加减、卡片上去掉、留下以后。由 harness-html.mjs 跑。
// 圈、勾、小点画在封闭的影子里，外面看不见：看交给框里的那一份和截图。
import assert from 'node:assert/strict';
import { talking } from './html-talking.mjs';
import { LOOK, WIDTHS, fits } from './picking-bar.mjs';

export function steps(h) {
  const { run, inside, until, click, sleep, DESK, IOS, WEBKIT } = h;
  const { store, WORDS, POINT, picked, pointAt, choose, field, saved, card, marks, markSpot, openId, pressMark, heard, fromStrip, seenDone } = talking(h);
  const MAC = !IOS;
  const labels = (list) => run(`${list}.map(({ anchor }) => ${DESK}.page.tools.label(${DESK}.page.file().text, anchor))`);
  /** 管着的那一列：写着的那句话的，不然是选着的几处。 */
  const now = () => labels(`${DESK}.comments.picks.places()`);
  const draft = () => labels(`(${store}.open?.places ?? [])`);
  const bar = async () => (await h.each('.ca-chrome [data-id="picked"], .ca-chrome [data-id="bigger"], .ca-chrome [data-id="smaller"], .ca-chrome [data-id^="pick-"]')).join('|');
  const says = (words) => until(`底下写着「${words}」`, async () => { const got = await bar(); if (got !== words) throw new Error(got); return true; });
  const popup = () => h.each('.ca-chrome .cc-pop [data-id]', '(n) => n.dataset.id');
  const rings = async () => (await run('__rig.sent.marks?.marks ?? []')).filter(({ look }) => look === 'ring').map(({ tone }) => tone);
  const rows = () => h.each('[data-place-go]');
  const top = () => inside('scrollY');
  /** 进去一处一处加减。那一条刚换上来的 0.4 秒里不认点按（防连点），人没这么快。 */
  const adding = async (button) => { await click(button); await sleep(450); };
  /** 不滚，量现在在哪。 */
  const box = async (selector, n = 0) => {
    const r = await inside(`(({ x, y, width, height }) => ({ x, y, width, height }))(document.querySelectorAll(${JSON.stringify(selector)})[${n}].getBoundingClientRect())`);
    const at = await run("(({ x, y }) => ({ x, y }))(document.querySelector('.hp-page').getBoundingClientRect())");
    return { left: at.x + r.x, top: at.y + r.y, right: at.x + r.x + r.width, bottom: at.y + r.y + r.height };
  };
  /** 从空处拖，框住第 `from` 到第 `to` 张卡片。 */
  async function sweep(from, to, more = {}) {
    await h.spotOf('.card', from);
    const all = [];
    for (let n = from; n <= to; n += 1) all.push(await box('.card', n));
    const edge = (side, pick) => pick(...all.map((one) => one[side])); // 窄了会折成两行：按这几张合起来的范围拉
    await h.act({ type: 'drag', x: edge('left', Math.min) - 10, y: edge('top', Math.min) - 10, toX: edge('right', Math.max) + 10, toY: edge('bottom', Math.max) + 10, ...more });
  }
  const shift = async (selector, n, { fx = 0.5, fy = 0.5 } = {}) => {
    await heard();
    const at = await h.spotOf(selector, n);
    const [x, y] = [at.left + at.width * fx, at.top + at.height * fy];
    await h.act({ type: 'move', x, y, shift: true });
    await h.act({ type: 'click', x, y, shift: true });
  };
  /** 指一处，把这几样收成选着的（正在加减）。 */
  async function gather(...all) {
    await pointAt();
    const [first, ...rest] = all;
    await choose(...first);
    await adding('.ca-chrome [data-id="again"]');
    await says(ONE);
    for (const [n, one] of rest.entries()) {
      await h.touch(...one);
      await until(`加上第 ${n + 2} 处`, async () => (await now()).length === n + 2);
    }
  }
  /** iPhone 上带着「大一圈」，长句放不下，换成短的。 */
  const ONE = `已选 1 处${IOS ? '' : '，再点别处加上'}|大一圈|取消|说一句`;
  const H3 = (n) => ['.card h3', n, WORDS];
  /** 卡片四周的留白：点它就是整张卡片。 */
  const PAD = (n) => ['.card', n, { fx: 0.5, fy: 0.9 }];
  const ART = '<svg class="art" width="72" height="40" viewBox="0 0 72 40"><rect width="72" height="40" fill="#cfe3d4"/></svg>';
  const LONG = '溪边晨走沿着溪水走三公里，回来吃早饭，吃完去草地上晒太阳，再慢慢收拾帐篷。';
  /** 卡片里有图、有折成几行的字。 */
  const pictured = () => h.samplePage({ cards: [['两天一夜', `${LONG}</p>${ART}<p>营地`], ['只待一天', `午餐和一段步道</p>${ART}<p>步道`], ['带上孩子', `帐篷和手工</p>${ART}<p>星星`]] });
  const count = (n, what) => until(what, async () => { const all = await now(); if (all.length !== n) throw new Error(all.join('｜')); return true; });
  /** 一处右上角的蓝勾：圈在外面 3 像素，勾的中心在那个角上。 */
  const tick = async (selector, n) => { await h.spotOf(selector, n); const at = await box(selector, n); return [at.right + 3, at.top - 3]; };
  /** 扣住说给框里的「画哪几圈」，像它还没忙到那里；回答放行的办法。 */
  const late = async () => {
    await run(`(() => {
      const tell = MessagePort.prototype.postMessage, held = [];
      MessagePort.prototype.postMessage = function (message, ...rest) { message?.inside?.kind === 'marks' ? held.push([this, message, ...rest]) : tell.call(this, message, ...rest); };
      window.__letGo = () => { MessagePort.prototype.postMessage = tell; for (const [port, ...rest] of held) port.postMessage(...rest); };
    })()`);
    return () => run('window.__letGo()');
  };
  /** 指针旁边是加号还是减号：光标写在网页自己的样式表里。 */
  const sign = () => inside("(([all]) => (/copy/.test(all) ? 'plus' : /default/.test(all) ? 'minus' : ''))([[...document.adoptedStyleSheets].map((one) => [...one.cssRules].map((rule) => rule.style.cursor).join()).join()])");

  return [
    {
      id: 'several', title: '几处一起说：框三样，再去一样、加一样、走一圈，说一句；写一半再加减，字和光标都在；记下、重开、点哪一行画面过去',
      async run() {
        const name = await h.open();
        await pointAt();
        if (MAC) {
          await sweep(0, 2);
          await until('框了三样', async () => (await now()).length === 3);
          assert.equal((await picked()).picked, null);
          assert.deepEqual(await until('贴着的条', async () => { const all = await popup(); return all.length > 0 && all; }), ['say', 'again'], '几处选着，只有这两颗');
          assert.deepEqual((await rings()).sort(), ['held', 'held', 'held near'], '贴着的那一处由选中的那一圈描，这里只交给框里认');
          assert.equal(await field(), null, '停在选中，不弹卡片');
          await h.shot('several-held');
          await adding('.ca-chrome [data-id="again"]');
        } else {
          await choose(...H3(0));
          await adding('.ca-chrome [data-id="again"]');
          await says(ONE);
          for (const n of [1, 2]) await h.touch('.card', n, { fx: 0.5, fy: 0.88 });
        }
        await until('三处', async () => (await now()).length === 3);
        await until('每处一圈打着勾', async () => (await rings()).filter((one) => one.startsWith('multi')).length === 3);
        await h.touch('.card', 1, { fx: 0.5, fy: 0.88 });
        await until('去掉一样', async () => (await now()).length === 2);
        await h.touch('#plan li', 1, WORDS);
        await says('已选 3 处|大一圈|取消|说一句');
        await click('.ca-chrome [data-id="bigger"]');
        await until('刚加上的那处换成外一圈', async () => (await now()).length === 3 && !/16:00/.test((await now())[2]));
        await says('已选 3 处|大一圈|小一圈|取消|说一句');
        assert.equal((await rings()).filter((one) => one === 'multi fresh').length, 1, '管着的那处画粗');
        await h.shot('several-adding');
        const chosen = await now();
        const before = await top();
        await click('.ca-chrome [data-id="pick-say"]');
        await until('光标在留话框里', async () => (await field()) === '');
        assert.deepEqual([await draft(), await now()], [chosen, []]);
        assert.deepEqual(await rows(), chosen);
        assert.match((await card()).join(), /说的是 3 处/);
        assert.ok(Math.abs((await top()) - before) < 2 || IOS, `画面没动：${before} → ${await top()}`);
        await h.type('这几处写短');
        await h.shot('several-writing');
        await adding('[data-place-add]');
        await says('已选 3 处|完成');
        assert.deepEqual(await card(), [], '加减的时候卡片收着');
        await h.shot('several-from-card');
        const first = await h.spotOf(...(MAC ? ['.card', 0] : ['.card h3', 0]));
        await h.press(first.left + 6, MAC ? first.top + first.height - 14 : first.y);
        await says('已选 2 处|完成');
        await click('.ca-chrome [data-id="pick-done"]');
        await until('字和光标都还在', async () => (await field()) === '这几处写短');
        assert.deepEqual(await run("(() => { let at = document.activeElement; while (at?.shadowRoot?.activeElement) at = at.shadowRoot.activeElement; return [at.selectionStart, at.selectionEnd]; })()"), [5, 5], '光标在原来的地方');
        assert.deepEqual(await rows(), chosen.slice(1));
        await adding('[data-place-add]');
        await h.key('Escape');
        await until('Esc 就是完成', async () => (await field()) === '这几处写短');
        assert.deepEqual(await draft(), chosen.slice(1));
        await adding('[data-place-add]');
        await h.touch(...H3(0));
        await until('又加回三处', async () => (await draft()).length === 3);
        await click('.ca-chrome [data-id="pick-done"]');
        await click('button', '先记下');
        const [one] = await saved(1);
        assert.equal(one.label, `${(await labels(`[{ anchor: ${JSON.stringify(one.anchor)} }]`))[0]} 等 3 处`);
        const places = await run(`${store}.threads[0].places`);
        assert.equal(places.length, 2, '头一处在锚上，别的在 places');
        assert.deepEqual((await marks()).map(({ tone }) => tone.replace(/^(spare )?person.*/, '$1')).sort(), ['', 'spare ', 'spare '], '一个标记、两个小点');
        assert.ok((await picked()).on && (await picked()).picked === null, '还在指，手上放下了');
        await h.visit(name);
        const [again] = await saved(1);
        assert.equal(again.id, one.id);
        await run(`void ${store}.setActive(${JSON.stringify(one.id)})`);
        await until('卡片上三行', async () => (await rows()).length === 3);
        await inside("void scrollTo({ top: 9999, behavior: 'instant' })");
        await click('[data-place-go]', '两天一夜');
        const seen = "(() => { const r = document.querySelectorAll('.card h3')[0].getBoundingClientRect(); return r.top >= 0 && r.bottom <= innerHeight; })()";
        await until('画面过去了', () => inside(seen));
        await sleep(600);
        const [h3, talk] = [await box('.card h3', 0), await run("(() => { const all = []; const walk = (root) => { for (const one of root.querySelectorAll('*')) { if (one.matches('[data-comment-card]')) all.push(one); if (one.shadowRoot) walk(one.shadowRoot); } }; walk(document); const r = all[0].getBoundingClientRect(); return { left: r.left, top: r.top, right: r.right, bottom: r.bottom }; })()")];
        assert.ok(h3.bottom <= talk.top || h3.top >= talk.bottom || h3.right <= talk.left || h3.left + 60 >= talk.right, `卡片没盖住去的那一处：${JSON.stringify([h3, talk])}`);
        await h.shot('several-kept');
      },
    },
    {
      id: 'several-off', title: '取消、Esc 把几处全放掉；一处没选时「说一句」按不动；没写字就接着指；普通点一下是换成那处，点空处全放掉',
      async run() {
        await h.open();
        for (const how of IOS ? ['取消'] : ['取消', 'Esc']) {
          await gather(H3(0), H3(1));
          await says('已选 2 处|大一圈|取消|说一句');
          await (how === 'Esc' ? h.key('Escape') : click('.ca-chrome [data-id="pick-cancel"]'));
          await until(`${how}：全放掉`, async () => (await now()).length === 0 && (await bar()) === '');
          assert.deepEqual([await rings(), (await picked()).on, (await picked()).picked], [[], true, null]);
          await click(POINT);
        }
        await gather(H3(0));
        await h.touch(...H3(0));
        await says('点一下加上，再点去掉|取消|说一句');
        assert.deepEqual(await h.each('.ca-chrome [data-id="pick-say"], .ca-chrome [data-id="pick-cancel"]', "(n) => n.disabled || n.getAttribute('aria-disabled') === 'true'"), [false, true]);
        await h.touch(...H3(2));
        await click('.ca-chrome [data-id="pick-say"]');
        await until('留话框', async () => (await field()) === '');
        await adding('[data-place-add]');
        await says('已选 1 处，再点别处加上|完成');
        await h.touch(...H3(1));
        await h.touch(...H3(0));
        await says('已选 3 处|大一圈|完成');
        await click('.ca-chrome [data-id="pick-done"]');
        await until('三行', async () => (await rows()).length === 3);
        // 去到只剩一行就回到一处的样子，再去不掉。
        for (const left of [2, 1]) {
          await click('[data-place-drop]');
          await until(`剩 ${left} 处`, async () => (await draft()).length === left);
        }
        assert.deepEqual(await rows(), [], '只有一处：没有那几行');
        assert.match((await card()).join(), /标题「只待一天」|标题「两天一夜」/);
        await h.key('Escape');
        if (MAC) {
          await until('收了', async () => (await field()) === null);
          await sweep(0, 1);
          await until('两样', async () => (await now()).length === 2);
          await choose(...H3(2));
          assert.deepEqual([await now(), (await picked()).picked.label], [[], '标题「带上孩子」']);
          await sweep(0, 1);
          await until('又是两样', async () => (await now()).length === 2);
          await h.key('Escape');
          await until('Esc 全放掉，还在指', async () => (await now()).length === 0 && (await picked()).on);
        }
      },
    },
    {
      id: 'several-area', title: '拖一下：空处、没点中过的字上都是框；⇧ 点加减、⇧ 拖加上；按着 ⇧ 条变淡；空处一个圆点；按钮、链接不被按到',
      async run() {
        if (IOS) return '手指没有框选、没有 ⇧';
        await h.open();
        await pointAt();
        const p = await h.spotOf('header p');
        const c1 = await box('.card', 1);
        await h.act({ type: 'drag', x: p.left + 4, y: p.y, toX: c1.right + 8, toY: c1.bottom + 8 });
        await until('字上起手也是框', async () => (await now()).length > 0);
        assert.equal((await picked()).picked?.words ?? null, null);
        await sweep(0, 1);
        await until('两样', async () => (await now()).length === 2);
        await shift('#cta', 0);
        await until('⇧ 点加上按钮', async () => (await now()).length === 3);
        await shift('#map', 0);
        await until('⇧ 点加上链接', async () => (await now()).length === 4);
        await shift('#cta', 0);
        await until('⇧ 再点去掉', async () => (await now()).length === 3);
        assert.equal(await inside("document.getElementById('cta').textContent"), '立即报名', '按钮没被按下');
        if (!WEBKIT) { // 同一样上快点两下：加上又去掉，不当双击；再快点一下又加上
          const { x, y } = await h.spotOf('#cta', 0);
          for (const [count, n] of [[1, 4], [2, 3], [3, 4], [4, 3]]) {
            await h.act({ type: 'click', x, y, shift: true, count });
            await until(`⇧ 紧接着的第 ${count} 下`, async () => (await now()).length === n);
          }
        }
        await sweep(2, 2, { shift: true });
        await until('⇧ 拖加上', async () => (await now()).length === 4);
        await h.act({ type: 'move', x: 300, y: 60 }); // 松开 ⇧：系统 WebKit 的台子没有抬键那一下
        if (!WEBKIT) {
          const dim = () => run("[...document.querySelectorAll('.ca-chrome .cc-pop')].some((one) => one.classList.contains('cc-aside'))");
          await h.act({ type: 'shift', how: 'down' });
          await until('按着 ⇧ 条变淡', dim);
          await h.shot('several-shift');
          await h.act({ type: 'shift', how: 'up' });
          await until('松开又回来', async () => !(await dim()));
        }
        await adding('.ca-chrome [data-id="again"]');
        await says('已选 4 处|取消|说一句');
        const join = await h.spotOf('#join');
        const [x, y] = [join.left + join.width * 0.7, join.top + join.height * 0.75];
        await h.press(x, y);
        await until('空处也算一处', async () => (await now()).length === 5);
        assert.match((await now())[4], /空白处/);
        await h.shot('several-blank');
        await h.press(x + 4, y - 3);
        await until('点在圆点上去掉', async () => (await now()).length === 4);
        await h.press(x, y);
        await until('又加上', async () => (await now()).length === 5);
        await h.press(x + 40, y);
        await until('旁边再来一个', async () => (await now()).length === 6);
        await click('.ca-chrome [data-id="pick-cancel"]');
      },
    },
    {
      id: 'several-inside', title: '点到已经指着的一处里面（图、标题、说明、蓝勾）就是去掉它；几圈叠着的先去最里头的；折行的几个字只在字上算',
      async run() {
        await h.open(pictured());
        if (MAC) {
          await pointAt();
          await sweep(0, 2);
          await count(3, '框了三张');
          await adding('.ca-chrome [data-id="again"]');
        } else await gather(PAD(0), PAD(1), PAD(2));
        const all = await now();
        for (const [what, ...at] of [['图', '.card .art', 1], ['标题字', '.card h3', 1, WORDS], ['说明字', '.card p', 2, WORDS]]) {
          if (MAC) {
            const { x, y } = await h.spotOf('.card', 1);
            await h.act({ type: 'move', x, y: y - 4 });
            const spot = await h.spotOf(at[0], at[1]);
            await h.act({ type: 'move', x: spot.left + spot.width * (at[2]?.fx ?? 0.5), y: spot.y });
            await until(`停在${what}上是减号`, async () => (await sign()) === 'minus');
          }
          await h.touch(...at);
          await count(2, `点${what}：去掉那一张`);
          assert.deepEqual(await now(), [all[0], all[2]], what);
          await h.touch(...PAD(1));
          await count(3, '再加回来');
          all.splice(0, 3, ...(await now())); // 加回来的排在最后
          all.splice(1, 0, all.pop());
        }
        await h.shot('several-inside');
        await h.press(...(await tick('.card', 1)));
        await count(2, '点蓝勾：去掉那一张');
        assert.deepEqual(await now(), [all[0], all[2]], '蓝勾');
        await h.press(...(await tick('.card', 0)));
        await h.press(...(await tick('.card', 2)));
        await count(0, '三张都从蓝勾去掉了');
        // 先指标题，再加整张卡片：点标题先去掉标题，再点才轮到卡片，再点又是加上标题。
        await h.touch(...H3(0));
        await h.touch(...PAD(0));
        await count(2, '标题和它的卡片');
        const [, card] = await now();
        const at = await h.touch(...H3(0));
        await count(1, '先去掉标题');
        assert.deepEqual(await now(), [card]);
        if (MAC) await until('手没动，底下还有一圈：还是减号', async () => (await sign()) === 'minus');
        await h.press(at.x, at.y);
        await count(0, '再点才是卡片');
        if (MAC) await until('手没动，一圈也没有了：加号', async () => (await sign()) === 'plus');
        await h.press(at.x, at.y);
        await count(1, '又加上标题');
        assert.match((await now())[0], /两天一夜/);
        await click('.ca-chrome [data-id="pick-cancel"]');
        if (!MAC) return;
        // 折成几行的几个字：在字上才是它们，同一段别的地方是加上整段。
        await choose('.card p', 0, WORDS);
        const word = (from, to) => inside(`(() => { const range = document.createRange(), text = document.querySelector('.card p').firstChild; range.setStart(text, ${from}); range.setEnd(text, ${to}); return [...range.getClientRects()].map(({ left, top, right, bottom }) => ({ left, top, right, bottom })); })()`);
        const page = await run("(({ x, y }) => ({ x, y }))(document.querySelector('.hp-page').getBoundingClientRect())");
        const lines = (await word(5, 25)).filter((one) => one.right - one.left > 1);
        assert.ok(lines.length >= 2, `要折行：${JSON.stringify(lines)}`);
        const [first, last] = [lines[0], lines.at(-1)];
        await h.act({ type: 'drag', x: page.x + first.left + 1, y: page.y + (first.top + first.bottom) / 2, toX: page.x + last.right - 1, toY: page.y + (last.top + last.bottom) / 2 });
        await until('选着几个字', async () => (await picked()).picked?.words);
        await adding('.ca-chrome [data-id="again"]');
        await count(1, '几个字进了多选');
        await until('画出来了', async () => (await rings()).length === 1);
        await h.shot('several-words');
        await h.press(page.x + first.left - 30, page.y + (first.top + first.bottom) / 2);
        await count(2, '同一行、字的左边：加上整段');
        await h.press(page.x + last.left + 8, page.y + (last.top + last.bottom) / 2);
        await count(1, '点在字上：先去掉这几个字');
        assert.doesNotMatch((await now())[0], /^「/, '留下的是整段');
        await click('.ca-chrome [data-id="pick-cancel"]');
      },
    },
    {
      id: 'several-late', title: '框里的圈晚一拍才撤：去掉一处马上再点原处，加得回来；多选里、按着 ⇧ 都是',
      async run() {
        await h.open();
        await gather(PAD(0), PAD(1), PAD(2));
        const all = await now();
        await until('三圈都画着', async () => (await rings()).length === 3);
        await heard();
        const back = await late();
        const { x, y } = await h.touch(...PAD(1));
        await count(2, '去掉一张');
        await h.press(x, y);
        await count(3, '圈还没撤，再点原处：加回来');
        assert.deepEqual(await now(), [all[0], all[2], all[1]]);
        await h.press(x, y);
        await count(2, '圈还是老的那一号，再点又去掉');
        await back();
        await heard();
        await h.press(x, y);
        await count(3, '圈跟上以后照旧');
        // 标题和它的卡片都指着：里头那一圈还没撤，再点也轮到外面那一圈。
        for (const [at, n, what] of [[PAD(1), 2, '先去掉这张卡片'], [H3(1), 3, '指它的标题'], [PAD(1), 4, '再加整张卡片']]) {
          await heard();
          await h.touch(...at);
          await count(n, what);
        }
        await heard();
        const inner = await late();
        const title = await h.touch(...H3(1));
        await count(3, '先去掉标题');
        await h.press(title.x, title.y);
        await count(2, '标题那一圈还没撤，马上再点：轮到卡片');
        await h.press(title.x, title.y);
        await count(3, '两圈都还没撤，再点：都不在手上了，加上标题');
        await inner();
        await click('.ca-chrome [data-id="pick-cancel"]');
        if (!MAC) return;
        await sweep(0, 2);
        await count(3, '框了三张');
        await heard();
        const again = await late();
        for (const [n, what] of [[2, '⇧ 点去掉'], [3, '⇧ 马上再点：加回来']]) {
          await h.act({ type: 'click', x, y, shift: true });
          await count(n, what);
        }
        await again();
        await choose(...PAD(1));
        const last = await late();
        await h.act({ type: 'click', x, y, shift: true });
        await until('只选中一处的也去掉', async () => (await picked()).picked === null);
        await h.act({ type: 'click', x, y, shift: true });
        await until('马上再点又选中', async () => /只待一天/.test((await picked()).picked?.label ?? ''));
        await last();
      },
    },
    {
      id: 'several-under', title: '加减时，别的批注的标记（带小点的也算）不接点按：点它压着的那一样照样加得上；退出来又点得开自己那条',
      async run() {
        await h.open();
        await gather(H3(1), H3(2));
        await click('.ca-chrome [data-id="pick-say"]');
        await until('光标在留话框里', async () => (await field()) === '');
        await h.type('这两张写短');
        await click('button', '先记下');
        const [one] = await saved(1);
        await until('在指的时候留下，不另开卡片', async () => (await card()).length === 0);
        assert.equal((await marks()).length, 2, '一个标记、一个小点');
        await choose(...H3(0));
        await adding('.ca-chrome [data-id="again"]');
        await says(ONE);
        for (const [n, title] of [[1, '只待一天'], [2, '带上孩子']]) {
          await pressMark('.card h3', n);
          await count(n + 1, `点${n === 1 ? '标记' : '小点'}压着的，加上了`);
          assert.ok((await now())[n].includes(title), (await now())[n]);
        }
        await h.shot('several-under');
        assert.equal((await marks()).length, 2, '标记还看得见');
        await click('.ca-chrome [data-id="pick-cancel"]');
        await until('全放掉', async () => (await now()).length === 0);
        for (const n of [1, 2]) {
          await heard();
          await pressMark('.card h3', n);
          await until('开了自己那条', async () => (await openId()) === one.id);
          await h.key('Escape');
          await until('又收了', async () => (await openId()) === null);
        }
      },
    },
    {
      id: 'several-shift', title: '不进多选，按着 ⇧ 点进已经选着的一处里面也是去掉：手里几处、只有一处、几个字；开着的卡片贴着的那处不算',
      async run() {
        if (IOS) return '手指没有 ⇧';
        const name = await h.open(pictured());
        await pointAt();
        await sweep(0, 2);
        await count(3, '框了三张');
        await shift('.card h3', 1, WORDS);
        await count(2, '⇧ 点标题：去掉那一张');
        assert.equal(await run(`${store}.adding`), false);
        await shift('.card .art', 2);
        await until('⇧ 点图：只剩一张，就是选中一处', async () => (await now()).length === 0 && (await picked()).picked !== null);
        assert.match((await picked()).picked.label, /两天一夜/);
        await shift('.card .art', 0);
        await until('一处也去掉了', async () => (await now()).length === 0 && (await picked()).picked === null);
        assert.deepEqual([(await picked()).on, await popup()], [true, []], '还在指，条没了');
        // 最后贴着条的那一处也一样
        await sweep(0, 1);
        await count(2, '两张');
        for (const n of [0, 1]) await shift('.card h3', n, WORDS);
        await until('两张都去掉了', async () => (await now()).length === 0 && (await picked()).picked === null);
        // 几个字：⇧ 点别处是加上，字还在；⇧ 点在字上是去掉
        const words = async () => {
          const { left, top, width, height } = await h.spotOf('.card h3', 0);
          await choose(...H3(0));
          await h.act({ type: 'drag', x: left + 2, y: top + height / 2, toX: left + Math.min(width, 34), toY: top + height / 2 });
          await until('选着两个字', async () => (await picked()).picked?.words);
          await heard();
          return [left + 14, top + height / 2];
        };
        const [x, y] = await words();
        await h.act({ type: 'click', x, y, shift: true });
        await until('⇧ 点在字上：去掉', async () => (await now()).length === 0 && (await picked()).picked === null);
        await words();
        await shift(...PAD(1));
        await count(2, '⇧ 点别处：几个字还在，加上一张');
        await h.key('Escape');
        // 开着一条批注，手上没有选着的：⇧ 点它里面是选上点到的，不是把它的卡片收成「去掉」
        await choose(...PAD(1));
        await click('button', '说一句');
        await until('留话框', async () => (await field()) === '');
        await h.type('这张');
        await click('button', '先记下');
        const [one] = await saved(1);
        await run(`void ${store}.setActive(${JSON.stringify(one.id)})`);
        await until('卡片开着', async () => (await card()).length > 0);
        await shift('.card h3', 1, WORDS);
        await until('选上标题', async () => /只待一天/.test((await picked()).picked?.label ?? '') && /标题/.test((await picked()).picked.label));
        await h.visit(name);
      },
    },
    {
      id: 'several-text', title: '从哪拖是选字，只看手上是不是只选着那一处：框出来只剩一处、走过大一圈、正选着它里面几个字都算；放下了、选着空处一点，都是框选',
      async run() {
        if (IOS) return '手指没有框选';
        await h.open();
        await pointAt();
        const few = async () => (await picked()).picked?.words ?? null;
        /** 在一段字上横着拖一小截。 */
        const over = async (selector, n, from = 4, by = 60) => {
          const { left, y } = await h.spotOf(selector, n);
          await h.act({ type: 'drag', x: left + from, y, toX: left + from + by, toY: y });
        };
        await sweep(0, 0);
        await until('框出来只有一张', async () => (await picked()).picked !== null);
        await over('.card h3', 0);
        await until('框出来的那一处：拖着是选字', async () => /两天/.test(await few() ?? ''));
        await choose(...H3(1));
        await click('.ca-chrome [data-id="bigger"]');
        await until('走了一圈', async () => (await picked()).picked?.up === 1);
        await over('.card p', 1);
        await until('走过大一圈：外面那一圈的字上也是选字', few);
        const first = await few();
        await over('.card p', 1, 40);
        await until('正选着几个字：改选另外几个', async () => { const now = await few(); return now !== null && now !== first; });
        // 放下以后：同一段字上起手，又是框选。
        await choose('header p', 0, WORDS);
        await h.key('Escape');
        await until('放下了', async () => (await picked()).picked === null);
        const wide = async () => {
          const head = await h.spotOf('header p');
          const to = await box('.card', 0);
          await h.act({ type: 'drag', x: head.left + 4, y: head.top + 4, toX: Math.max(to.right, head.left + head.width) + 8, toY: to.bottom + 8 });
          await until('是框选', async () => (await now()).length > 0);
          assert.equal(await few(), null);
          await h.key('Escape');
          await until('又放下了', async () => (await now()).length === 0);
        };
        await wide();
        // 空处的一个点：装着它的那一块没有选着。
        const join = await h.spotOf('#join');
        const [x, y] = [join.left + join.width * 0.7, join.top + join.height * 0.75];
        await h.press(x, y);
        await until('选着空处一点', async () => /空白处/.test((await picked()).picked?.label ?? ''));
        const title = await h.spotOf('#join h2');
        await h.act({ type: 'drag', x: title.left + 4, y: title.y, toX: title.left + 24, toY: title.y });
        await until('框到了空的，那一点放下了', async () => (await picked()).picked === null);
        assert.equal(await few(), null, '空处一点：拖着是框选');
      },
    },
    {
      id: 'several-quit', title: '加减时拖着框按 Esc 退出来，松手什么都不加、不换',
      async run() {
        if (IOS) return '手指没有框选';
        await h.open();
        await gather(H3(0));
        const [from, to] = [await box('.card', 1), await box('.card', 2)];
        const path = [[from.left - 10, from.top - 10], [from.left + 60, from.top + 60], [to.right + 10, to.bottom + 10]];
        await h.act({ type: 'move', x: path[0][0], y: path[0][1] });
        await h.act({ type: 'down', x: path[0][0], y: path[0][1] });
        for (const [x, y] of path.slice(1)) await h.act({ type: 'move', x, y, how: 'down' });
        await sleep(200);
        await h.shot('several-quit');
        await h.key('Escape');
        await until('退出来了', async () => (await bar()) === '');
        await h.act({ type: 'up', x: path[2][0], y: path[2][1] });
        await sleep(400);
        assert.deepEqual([await now(), await picked()], [[], { on: true, picked: null }], '松手什么都没选上');
        // 手还好使：接着框一片。
        await sweep(1, 2);
        await until('再框照样行', async () => (await now()).length === 2);
      },
    },
    {
      id: 'several-ground', title: '页面底色上的空白点也算一处：能接着加、能当头一处，留得下来',
      async run() {
        await h.open(h.samplePage({ head: '<style>body { padding: 0 28px }</style>' })); // 两边各露出一条底色
        await gather(H3(0));
        const ground = await inside("(() => { for (let y = 60; y < innerHeight - 90; y += 6) for (const x of [12, innerWidth - 14]) if (/^(BODY|HTML)$/.test(document.elementsFromPoint(x, y).find((one) => one.contains(document.body) || document.body.contains(one))?.tagName)) return { x, y }; return null; })()");
        assert.ok(ground, '样子页上有露着底色的地方');
        const at = await run("(({ x, y }) => ({ x, y }))(document.querySelector('.hp-page').getBoundingClientRect())");
        await h.press(at.x + ground.x, at.y + ground.y);
        await count(2, '底色上的一点加上了');
        assert.match((await now())[1], /空白处/);
        await h.shot('several-ground');
        await click('.ca-chrome [data-id="pick-cancel"]');
        await h.press(at.x + ground.x, at.y + ground.y);
        await until('只选着这一点', async () => /空白处/.test((await picked()).picked?.label ?? ''));
        await adding('.ca-chrome [data-id="again"]');
        await h.touch(...H3(1));
        await count(2, '从它接着加');
        await click('.ca-chrome [data-id="pick-say"]');
        await until('光标在留话框里', async () => (await field()) === '');
        await h.type('这里空着');
        await click('button', '先记下');
        const [one] = await saved(1);
        assert.match(one.label, /空白处.* 等 2 处/);
      },
    },
    {
      id: 'several-fit', title: '底下那一条在 320、375、390、430 宽都放得下：先换短句、再收紧，蓝的那颗和「取消」不用横着滑',
      async run() {
        if (MAC) return '只有手机有这么窄';
        await h.open();
        const seen = {};
        const every = async (what, last) => {
          for (const width of WIDTHS) {
            await h.act({ type: 'size', x: width, y: h.height });
            await sleep(250);
            const now = await run(LOOK);
            fits(now, last, `${what}，${width} 宽`);
            (seen[what] ??= []).push(now.words[0]);
            if (width === 320 || width === 390) await h.shot(`several-fit-${what}-${width}`);
          }
        };
        try {
          await gather(H3(0));
          await every('一处', ['大一圈', '取消', '说一句']);
          await click('.ca-chrome [data-id="bigger"]');
          await until('两颗都在', async () => (await bar()).includes('大一圈|小一圈'));
          await every('走过一圈', ['大一圈', '小一圈', '取消', '说一句']);
          await h.act({ type: 'size', x: h.width, y: h.height });
          await sleep(250);
          await click('.ca-chrome [data-id="smaller"]');
          await until('回来了', async () => !(await bar()).includes('小一圈'));
          await h.touch(...H3(0));
          await until('一处也没有', async () => (await bar()).startsWith('点一下'));
          await every('没有选着的', ['取消', '说一句']);
          // 最宽的：两位数，又走过一圈，两颗都在。
          await h.act({ type: 'size', x: h.width, y: h.height });
          await click('.ca-chrome [data-id="pick-cancel"]');
          await h.open(h.samplePage({ cards: Array.from({ length: 11 }, (_, n) => [`第 ${n + 1} 天`, '走一段']) }));
          await gather(H3(0));
          for (let n = 1; n < 11; n += 1) await h.touch(...H3(n));
          await until('十一处', async () => (await bar()).startsWith('已选 11 处'));
          await click('.ca-chrome [data-id="bigger"]');
          await until('两颗都在', async () => (await bar()).includes('大一圈|小一圈'));
          await every('十一处', ['大一圈', '小一圈', '取消', '说一句']);
          return JSON.stringify(seen);
        } finally {
          await h.act({ type: 'size', x: h.width, y: h.height });
          await sleep(250);
        }
      },
    },
    {
      id: 'several-away', title: '多选到一半、几处选着、再指一处到一半，换走再回来：不在多选里、没有东西选着；写了一半的话还说着那几处，光标不抢',
      async run() {
        const there = await h.open();
        const here = await h.open();
        const clean = async (what) => {
          await sleep(300); // 等迟到的
          assert.deepEqual([await now(), await bar(), await popup(), await rings(), (await picked()).picked, await field()], [[], '', [], [], null, null], `${what}：没有东西选着，也不在多选里`);
          assert.equal(await run(`${store}.adding`), false, what);
        };
        const away = async (what) => {
          await h.go(there);
          await clean(`${what}，换走`);
          assert.equal(await run(`${store}.drafts.length`), 0, '话没落到另一份头上');
          await h.go(here);
          await clean(`${what}，换回来`);
        };
        const drafts = () => run(`${store}.drafts.length`);
        await gather(H3(0), H3(1));
        await away('多选到一半');
        assert.equal(await drafts(), 0, '没写字的不留');
        if (MAC) {
          await pointAt();
          await sweep(0, 2);
          await until('三样选着', async () => (await now()).length === 3);
          await away('几处选着');
          assert.equal(await drafts(), 0);
        }
        await gather(H3(0), H3(1));
        await click('.ca-chrome [data-id="pick-say"]');
        await until('光标在留话框里', async () => (await field()) === '');
        await adding('[data-place-add]');
        await away('没写字就再指一处');
        assert.equal(await drafts(), 0);
        await gather(H3(0), H3(1));
        await click('.ca-chrome [data-id="pick-say"]');
        await until('光标在留话框里', async () => (await field()) === '');
        await h.type('这几处一起');
        await adding('[data-place-add]');
        await h.touch(...H3(2));
        await until('三处', async () => (await draft()).length === 3);
        const said = await draft();
        await away('再指一处到一半');
        const kept = async (what) => {
          assert.equal(await drafts(), 1, `${what}：写了一半的留着`);
          await run(`void ${store}.openDraft(${store}.drafts[0].id)`);
          await until(`${what}：打开还是那几处`, async () => JSON.stringify(await rows()) === JSON.stringify(said));
          assert.deepEqual([await draft(), await bar()], [said, ''], `${what}：打开时不在多选里`);
          assert.equal((await h.each('textarea', '(n) => n.value')).includes('这几处一起'), true, `${what}：字还在`);
        };
        await kept('换回来');
        await h.visit(here);
        await clean('整页重开');
        await kept('整页重开');
      },
    },
    {
      id: 'several-twenty', title: '一次最多 12 处：框多了说一声、手上不变；第十三样加不上',
      async run() {
        const cards = Array.from({ length: 20 }, (_, n) => [`第${'一二三四五六七八九十'[n % 10]}${n < 10 ? '' : '加'}样`, '']);
        await h.open(h.samplePage({ cards, gap: 4 }).replace('</style>', '.cards { grid-template-columns: repeat(5, 1fr) } .card { padding: 4px } .card h3 { margin: 0; font-size: 12px }\n</style>'));
        await pointAt();
        const toast = (words) => until(`说「${words}」`, async () => (await h.each('[data-sonner-toast], [role="status"], [role="alert"], [data-toast]')).join().includes(words));
        if (MAC) {
          await sweep(0, 1);
          await until('两样', async () => (await now()).length === 2);
          await sweep(0, 14); // 二十张全框进去的，收成外面那一样
          await toast('框到 15 处，一次最多 12 处');
          assert.equal((await now()).length, 2, '手上不变');
          await sweep(0, 9);
          await until('十样都在', async () => (await now()).length === 10);
          await adding('.ca-chrome [data-id="again"]');
        } else {
          await choose('.card h3', 0);
          await adding('.ca-chrome [data-id="again"]');
        }
        for (let n = (await now()).length; n < 12; n += 1) {
          await h.touch('.card h3', n);
          await until(`第 ${n + 1} 处`, async () => (await now()).length === n + 1);
        }
        await h.touch('.card h3', 15);
        await toast('一次最多 12 处，去掉一处再加');
        assert.equal((await now()).length, 12);
        await click('.ca-chrome [data-id="pick-say"]');
        await until('先露三行', async () => (await rows()).length === 3);
        await click('[data-place-more]');
        await until('十二行', async () => (await rows()).length === 12);
        await h.shot('several-twelve');
        await h.key('Escape');
      },
    },
    {
      id: 'several-bottom', title: '滚到最底加最后一样：底下那条不挡着；从第二处去掉头一处，卡片不动、第二个 × 不点空',
      async run() {
        await h.open();
        await gather(H3(0), H3(1));
        await inside("void scrollTo({ top: 99999, behavior: 'instant' })");
        await sleep(200);
        const end = await box('footer');
        const under = await run("document.querySelector('.ca-chrome [data-id=\"picked\"]').closest('.cc-bar, .cc-bottom, .cc-pill, [class*=\"cc-\"]').getBoundingClientRect().top");
        assert.ok(end.top + 20 < under, `最后一样露在那一条上面：${end.top} ${under}`);
        await h.press(end.left + 60, end.top + 16);
        await until('最后一样也加上了', async () => (await now()).length === 3);
        await h.shot('several-bottom');
        await click('.ca-chrome [data-id="pick-say"]');
        await until('留话框', async () => (await field()) === '');
        await sleep(400);
        const place = () => run(`(() => { const all = []; const walk = (root) => { for (const one of root.querySelectorAll('*')) { if (one.matches('[data-comment-card]')) all.push(one); if (one.shadowRoot) walk(one.shadowRoot); } }; walk(document); const card = all[0], drop = card.querySelector('[data-place-drop]').getBoundingClientRect(); const r = card.getBoundingClientRect(); return { left: r.left, top: r.top, bottom: r.bottom, x: drop.x + drop.width / 2, y: drop.y + drop.height / 2 }; })()`);
        const was = await place();
        await h.press(was.x, was.y);
        await until('去掉一行', async () => (await draft()).length === 2);
        await sleep(400);
        const then = await place();
        assert.ok(Math.abs(then.left - was.left) < 2, `卡片没横着跑：${JSON.stringify([was, then])}`);
        assert.ok(Math.abs(then.x - was.x) < 2 && (IOS || Math.abs(then.y - was.y) < 2), `× 还在手底下：${JSON.stringify([was, then])}`);
        await h.key('Escape');
      },
    },
    {
      id: 'several-done', title: '说着几处的那条，助手做完、人还没关：标记和小点照画，重开也在，打开还是几行；关掉才都没有',
      async run() {
        const name = await h.open();
        await gather(H3(0), H3(1), H3(2));
        await click('.ca-chrome [data-id="pick-say"]');
        await until('留话框', async () => (await field()) === '');
        await h.type('三处写短');
        const letters = h.told.length;
        await click('button', '发给助手');
        const [one] = await saved(1);
        await until('助手收到了', () => h.told.length > letters);
        const drawn = async (what) => {
          await until(`${what}：一个标记、两个小点`, async () => {
            const all = (await marks()).map(({ tone }) => tone.includes('spare'));
            return JSON.stringify(all.sort()) === '[false,true,true]';
          });
        };
        await fromStrip(one.id);
        await drawn('交出去，从小条打开');
        await seenDone(name, one.id, '都写短了。');
        await run(`void ${store}.setActive(null)`);
        await sleep(300); // 等迟到的
        await drawn('做完以后');
        await h.shot('several-done');
        await h.visit(name);
        await saved(1);
        await pointAt(); // 平时标记藏着，指着的时候才画
        await drawn('重开以后');
        await run(`void ${store}.setActive(${JSON.stringify(one.id)})`);
        await until('打开还是三行，回话也在', async () => (await rows()).length === 3 && (await card()).join().includes('都写短了'));
        await h.artifact('resolve', { file: name, thread: one.id });
        await run(`void ${store}.setActive(null)`); // 处理完的，卡片开着时还画着它在哪
        await until('关掉就都没有了', async () => (await marks()).length === 0);
      },
    },
    {
      id: 'several-lost', title: '助手删了一处：选着的、写着的少一处并说一声；留下的那条，那一行写「已经没了」，头一处没了标记跟到还在的',
      async run() {
        const name = await h.open();
        const card3 = /\n<div class="card"><h3>带上孩子<\/h3>.*?<\/div>/;
        const text = () => run(`${DESK}.page.file().text`);
        const rewrite = async (change) => { const next = change(await text()); await h.write(name, next); await h.showing(next); };
        const full = await text();
        await gather(H3(0), H3(2));
        await rewrite((all) => all.replace(card3, ''));
        await says('已选 1 处，再点别处加上|取消|说一句');
        await rewrite(() => full);
        await h.touch(...H3(2));
        await until('两处', async () => (await now()).length === 2);
        await h.touch(...H3(1));
        await click('.ca-chrome [data-id="pick-say"]');
        await until('留话框', async () => (await field()) === '');
        await h.type('都写短');
        await rewrite((all) => all.replace(card3, ''));
        await until('写着的也少一处', async () => (await draft()).length === 2);
        assert.equal(await field(), '都写短', '字还在');
        await rewrite(() => full);
        await click('button', '先记下');
        const [one] = await saved(1);
        await rewrite((all) => all.replace(/<div class="card"><h3>两天一夜<\/h3>.*?<\/div>\n/, ''));
        await run(`void ${store}.setActive(${JSON.stringify(one.id)})`);
        await until('那一行写着没了', async () => (await h.each('[data-place-line]')).some((line) => line.includes('已经没了')));
        assert.equal((await h.each('[data-comment-note]')).includes('原来那一处没了'), false, '还有别处在');
        await until('完整的标记在还在的那处', async () => { const all = (await marks()); return all.length === 1 && !all[0].tone.includes('spare') && all[0].id === one.id; });
        await h.shot('several-lost');
      },
    },
    {
      id: 'several-windows', title: '两个窗口：一边说着几处的留了，另一边标记、小点一样；助手问得到人选着几处',
      async run() {
        const name = await h.open();
        await gather(H3(0), H3(2));
        await until('助手看得到选着两处', async () => { const { selected } = (await h.artifact('focus', { file: name })).open[0] ?? {}; if (selected?.places?.length !== 2) throw new Error(JSON.stringify(selected)); return true; });
        await click('.ca-chrome [data-id="pick-say"]');
        await until('留话框', async () => (await field()) === '');
        await h.type('两处一起改');
        const before = h.told.length;
        await click('button', '发给助手');
        const [one] = await saved(1);
        await until('助手收到了', () => h.told.length > before);
        if (process.env.SHOW_LETTER) console.log(JSON.stringify(h.told.at(-1), null, 2));
        if (!h.second) return;
        const other = await h.second(name);
        try {
          await pointAt(other);
          const drawn = (one) => one.run("(__rig.sent.marks?.marks ?? []).filter(({ look }) => look === 'mark').map(({ id, tone }) => [id, tone])");
          const strips = (side) => side.each('.ask-strip');
          await until('两边都是小条说着它，不另画标记', async () => (await strips(h)).length === 1 && (await strips(other)).length === 1 && (await drawn(h)).length + (await drawn(other)).length === 0);
          for (const side of [h, other]) await side.run(`void ${store}.setActive(${JSON.stringify(one.id)})`);
          await until('打开以后两边画得一样', async () => { const [a, b] = [await drawn(h), await drawn(other)]; return a.length === 2 && JSON.stringify(a) === JSON.stringify(b); });
        } finally {
          await other.close();
        }
      },
    },
    {
      id: 'several-move', title: '卡片开着时点另一处的小点：卡片挪过去不收；点贴着的那一处才收起',
      async run() {
        await h.open();
        // 手机上卡片从底下升着：两处都要在它上面。
        const [a, b] = IOS ? [0, 1] : [0, 2];
        await gather(H3(a), H3(b));
        await click('.ca-chrome [data-id="pick-say"]');
        await until('光标在留话框里', async () => (await field()) === '');
        await h.type('这两张写短');
        await click('button', '先记下');
        const [one] = await saved(1);
        await until('在指的时候留下，不另开卡片', async () => (await card()).length === 0);
        /** 框里描着圈的是卡片没贴着的那一处（贴着的那一处另一层画）。 */
        const ringed = async () => (await run("(__rig.sent.marks?.marks ?? []).filter(({ look, tone }) => look === 'ring' && tone === 'pick').map(({ at }) => at.n)")).join();
        const rect = () => h.each('[data-comment-card]', '(n) => { const r = n.getBoundingClientRect(); return [r.left, r.top, r.right, r.bottom]; }');
        /** 点第 `n` 张标题上的标记或小点；那颗不能被开着的卡片盖着。 */
        const press = async (n) => {
          const spot = await markSpot('.card h3', n);
          const [open] = await rect();
          if (open) assert.ok(!(spot.x >= open[0] && spot.x <= open[2] && spot.y >= open[1] && spot.y <= open[3]), `要点的那颗没被卡片盖着：${JSON.stringify([spot, open])}`);
          await heard();
          await h.press(spot.x, spot.y);
        };
        const stuck = (other, what) => until(what, async () => { const got = [await openId(), await ringed()]; if (got[0] !== one.id || got[1] === '' || got[1] === other) throw new Error(JSON.stringify(got)); return got[1]; });
        await press(a);
        const second = await stuck('', '从标记开，贴着第一处');
        // 挪过去是同一张卡：这中间一下都没收起过（收了马上在新处重开，看着一样，写着的回话会没）。
        await run(`void (window.__closed = 0, ${DESK}.comments.store.subscribe((now, was) => { if (now.active === null && was.active !== null) __closed += 1; }))`);
        await press(b);
        const first = await stuck(second, '点第二处的小点：贴过去');
        assert.equal(await run('__closed'), 0, '挪过去的那一下卡片没有先收起');
        await h.shot('several-move');
        if (MAC) {
          const gap = async (n) => { const [{ x, y }, [[left, top, right, bottom]]] = [await markSpot('.card h3', n), await rect()]; return Math.round(Math.hypot(Math.max(left - x, 0, x - right), Math.max(top - y, 0, y - bottom))); };
          await until('卡片在第二处旁边', async () => { const got = [await gap(b), await gap(a)]; if (got[0] > 40 || got[1] <= 40) throw new Error(`离第二处、第一处：${got}`); return true; });
        }
        await press(b);
        await until('点贴着的那一处：收起', async () => (await openId()) === null);
        await press(b);
        await stuck(second, '收着的时候从小点开');
        await press(a);
        await until('完整的标记也是其中一处：挪回来', async () => (await openId()) === one.id && (await ringed()) === second);
        assert.notEqual(first, second);
        await press(a);
        await until('再点它：收起', async () => (await openId()) === null);
      },
    },
    {
      id: 'several-draft', title: '话写到一半、两处离得很远：点另一处那一行，写话的卡片跟过去，字和光标不丢',
      async run() {
        const name = await h.open();
        await gather(H3(0), ['#plan li', 1, WORDS]);
        await click('.ca-chrome [data-id="pick-say"]');
        await until('光标在留话框里', async () => (await field()) === '');
        await h.type('这两处写短一点');
        await run("(() => { let at = document.activeElement; while (at?.shadowRoot?.activeElement) at = at.shadowRoot.activeElement; at.setSelectionRange(4, 4); })()");
        const caret = () => run("(() => { let at = document.activeElement; while (at?.shadowRoot?.activeElement) at = at.shadowRoot.activeElement; return at.tagName === 'TEXTAREA' ? at.selectionStart : at.tagName; })()");
        await until('光标在中间', async () => (await caret()) === 4);
        const all = await run(`${DESK}.page.file().text`);
        const next = all.replace(/<(\w+)[^>]*\bid="plan"/, '<div style="height:2400px"></div>$&');
        assert.notEqual(next, all);
        await h.write(name, next);
        await h.showing(next);
        const near = async (row, selector, n, what) => {
          await click('[data-place-go]', (await rows())[row]);
          await until(what, async () => {
            const at = await box(selector, n);
            const view = await run("(({ top, bottom }) => ({ top, bottom }))(document.querySelector('.hp-page').getBoundingClientRect())");
            const [card] = await h.each('[data-comment-card]', '(node) => { const r = node.getBoundingClientRect(); return getComputedStyle(node).visibility === \'hidden\' ? null : { top: r.top, bottom: r.bottom }; }');
            if (!card) throw new Error('卡片看不见');
            const far = Math.max(card.top - at.bottom, at.top - card.bottom, 0);
            if (at.top < view.top || at.top > view.bottom || (MAC ? far > 40 : at.top >= card.top)) throw new Error(JSON.stringify({ at, view, card, far }));
            return true;
          });
          assert.deepEqual([await field(), await caret()], ['这两处写短一点', 4], `${what}：字和光标`);
        };
        await near(1, '#plan li', 1, '点第二行');
        await h.shot('several-draft');
        await near(0, '.card h3', 0, '点回第一行');
        await near(1, '#plan li', 1, '再点第二行');
      },
    },
  ];
}
