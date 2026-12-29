// 一句话说着几处（vendor 的 html-editor：remarks.ts、pointing.ts，框里的 inside.ts）：框选、一处一处加减、卡片上去掉、留下以后。由 harness-html.mjs 跑。
// 圈、勾、小点画在封闭的影子里，外面看不见：看交给框里的那一份和截图。
import assert from 'node:assert/strict';
import { talking } from './html-talking.mjs';

export function steps(h) {
  const { run, inside, until, click, sleep, DESK, IOS, WEBKIT } = h;
  const { store, WORDS, POINT, picked, pointAt, choose, field, saved, card, marks, openId } = talking(h);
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
  const ONE = '已选 1 处，再点别处加上|大一圈|取消|说一句';
  const H3 = (n) => ['.card h3', n, WORDS];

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
          assert.deepEqual(await rings(), ['held', 'held'], '贴着的那一处由选中的那一圈描');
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
        await drawn('交出去以后');
        await h.artifact('reply', { file: name, thread: `${one.id}#1`, text: '都写短了。', result: 'done' });
        await until('回话到了', () => run(`${store}.threads[0].agent?.status === 'replied'`));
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
        await saved(1);
        await until('助手收到了', () => h.told.length > before);
        if (process.env.SHOW_LETTER) console.log(JSON.stringify(h.told.at(-1), null, 2));
        if (!h.second) return;
        const other = await h.second(name);
        try {
          await pointAt(other);
          const drawn = (one) => one.run("(__rig.sent.marks?.marks ?? []).filter(({ look }) => look === 'mark').map(({ id, tone }) => [id, tone])");
          await until('两边一样', async () => { const [a, b] = [await drawn(h), await drawn(other)]; return a.length === 2 && JSON.stringify(a) === JSON.stringify(b); });
        } finally {
          await other.close();
        }
      },
    },
  ];
}
