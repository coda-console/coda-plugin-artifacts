// 三维测试台里「请助手做」那几步（harness-three-d.mjs 跑，名字都以 ask- 开头）：真的模块，助手那一头照工具接口自己调。
import assert from 'node:assert/strict';
import { itemsIn } from './start-rig.mjs';

export function askSteps({ WEBKIT, width, height, size, scheme, IOS, M, run, json, until, click, press, shot, sleep, type, dine, listed, tap, called, framed, still, tool, threads, told, requests, readFile, at, swapped, renumbered, middleOf, acts, commits, canAdopt, haul, undoStep, everywhere, add, choose, walker, painted }) {
  const CARD = '.ask[data-size=full]';
  const SMALL = '.ask[data-size=small]';
  const find = (selector) => `find(${JSON.stringify(selector)})`;
  const has = (selector) => json(`Boolean(${find(selector)})`);
  const point = (selector) => until(`有 ${selector}`, () => json(`middle(${find(selector)})`));
  const hit = async (selector, wait) => click(await point(selector), wait);
  const about = (card = CARD) => json(`${find(`${card} .ask-head b`)}?.textContent ?? null`);
  const written = (card = CARD) => json(`${find(`${card} textarea`)}?.value ?? null`);
  const word = (id, card = CARD) => hit(`${card} [data-word="${id}"]`);
  /** 卡片里的词：一行一行，灰的、亮着的各是哪几个。 */
  const words = (card = CARD) => json(`({ rows: find(${JSON.stringify(`${card} .ask-row`)}, true).map((e) => e.dataset.row), all: find(${JSON.stringify(`${card} .ask-word`)}, true).map((e) => e.dataset.word), off: find(${JSON.stringify(`${card} .ask-word[aria-disabled=true]`)}, true).map((e) => e.dataset.word), lit: find(${JSON.stringify(`${card} .ask-word[aria-pressed=true]`)}, true).map((e) => e.dataset.word) })`);
  const chosen = () => json(`${M}.chosen()`);
  /** 底边那颗：Mac 在底边最左，iPhone 在左下。 */
  const button = async () => {
    return until('有「请助手做」那颗', () => json(`(() => { const e = ${find('.ca-chrome [data-id="ask"]')}; return e && { at: middle(e), off: e.disabled || e.getAttribute('aria-disabled') === 'true' }; })()`));
  };
  const open = async () => {
    await click((await button()).at);
    await until('卡片开了', () => has(CARD));
    await sleep(500);
  };
  const write = async (text, card = CARD) => {
    await hit(`${card} textarea`, 200);
    await type(text);
  };
  /** 手从框里拿开：点卡片头上的名字。正中是「换成整个模型」，别点到它。 */
  const aside = () => hit(`${CARD} .ask-head b`);
  /** 交出去，回来的是条目编号。 */
  const given = async (send) => {
    const letters = told.length;
    await send();
    await until('交到了', () => told.length > letters);
    return itemsIn(told.at(-1))[0];
  };
  const send = () => given(() => hit(`${CARD} [data-cds-part=send]`));
  const noteOf = async (file, item) => (await tool('threads', { file, thread: item })).thread.messages.findLast(({ author }) => author.kind === 'person').pluginNote;
  const strip = (state) => until(`小条：${state}`, () => json(`${find(`.ask-strip[data-state=${state}]`)}?.textContent ?? null`), 15_000);
  /** 说着的那几件在卡片上面露着，说的是中间那一点。 */
  const clear = async (ids) => until('说着的没被卡片盖住', () => json(`(() => {
    const card = document.querySelector('.ca-chrome .cc-near:not([hidden])')?.getBoundingClientRect(), s = ${M}.stage, home = s.paint ? document.querySelector('.td-stage').getBoundingClientRect() : null;
    return Boolean(card) && ${JSON.stringify(ids)}.every((id) => { const b = s.frame(s.world().part(id)); if (!b) return false; const [x, y] = [home.x + (b[0] + b[2]) / 2, home.y + (b[1] + b[3]) / 2]; return y > 40 && !(x > card.x && x < card.right && y > card.y && y < card.bottom); });
  })()`));
  const pick = async (name) => {
    await listed(name);
    await sleep(300);
  };
  /** 两把椅子：Mac 在清单里按着 ⇧ 点，选着的是两整把；手机上「多选」开着时没有清单，点的是两块座面。 */
  const both = async () => {
    if (!IOS) {
      await listed('椅子 1');
      return listed('椅子 2', { shift: true });
    }
    await tap('椅子 1 › 座面');
    await add('椅子 2 › 座面');
    await press('完成');
  };
  const spotOf = (label) => until(`点得到「${label}」`, () => json(`partAt(${JSON.stringify(label)})`));
  const step = (id, title, walk) => ({ id: `ask-${id}`, title, walk });

  return [
    step('whole', '没选就是整个模型：只出「颜色」一行；交出去的说的是整个模型', async () => {
      const file = '请助手一.glb';
      await dine(file);
      await framed();
      await open();
      assert.equal(await about(), '整个模型');
      const { rows, all } = await words();
      assert.deepEqual(rows, ['color']);
      assert.ok(!all.some((id) => /^(size|place|finish)\./.test(id)), all.join());
      await still();
      await shot('没选开着卡片');
      await word('color.darker');
      assert.equal(await written(), '颜色更暗。');
      const item = await send();
      await until('送到了卡片才收', async () => !(await has(CARD)));
      const thread = (await tool('threads', { file, thread: item })).thread;
      assert.match(await noteOf(file, item), /颜色·更暗：做法见技能 three-d 的 references\/asks\.md「颜色」/);
      const kept = await everywhere(file, '颜色更暗。');
      assert.deepEqual(kept.map(({ part, point }) => [part, point]), [['model', undefined]]);
      return thread.places[0].at;
    }),
    step('several', '选着两件点「靠拢」：批注说着两件，附注里就这一个词；发出后选着的不变；助手交的面板从那一排打开，拨、采纳、撤销走一遍', async () => {
      const file = '请助手二.glb';
      await dine(file);
      await framed();
      await both();
      const two = await chosen();
      assert.equal(two.length, 2);
      await open();
      assert.match(await about(), /椅子 1.* 等 2 件$/);
      await clear(two);
      await word('place.closer');
      await word('color.darker');
      assert.deepEqual((await words()).lit.sort(), ['color.darker', 'place.closer']);
      await shot('选着两件开着卡片');
      await word('color.darker');
      assert.equal(await written(), '靠拢一点。');
      const item = await send();
      await until('卡片收了', async () => !(await has(CARD)));
      assert.deepEqual(await chosen(), two);
      const note = await noteOf(file, item);
      assert.equal(note.match(/做法见技能/g).length, 1, note);
      assert.match(note, /摆放·靠拢：做法见技能 three-d 的 references\/asks\.md「摆放」/);
      const { thread } = await tool('threads', { file, thread: item });
      for (const id of two) assert.ok(JSON.stringify(thread).includes(`#${id}`), JSON.stringify(thread).slice(0, 600));
      await strip('doing');
      const was = await Promise.all(two.map(middleOf));
      requests.length = 0;
      await tool('propose', {
        file, thread: item, title: '两把椅子离多近', controls: [{ id: 'near', kind: 'slider', label: '靠拢', min: 0, max: 0.5, step: 0.01, value: 0.2, unit: '米' }],
        compute: `(inputs, artifact, kit) => inputs.near ? kit.merge(kit.move('${two[0]}', [inputs.near, 0, 0]), kit.move('${two[1]}', [-inputs.near, 0, 0])) : []`,
      });
      await tool('reply', { file, thread: item, result: 'done', text: '给了一颗旋钮，往右拨更近。' });
      await until('那一排写着它回的话', async () => /给了一颗旋钮.*拨一拨/.test(await strip('done')));
      await sleep(500);
      await shot('助手做完以后那条批注');
      await hit('.ask-strip [data-act=dials]');
      await until('打开的就是它', () => json(`Boolean(find('[data-tune-panel]')) && words().includes('两把椅子离多近')`));
      const gone = async () => (await middleOf(two[0]))[0] - was[0][0];
      const saved = await readFile(at(file));
      await until('开着就画出来了', async () => Math.abs((await gone()) - 0.2) < 1e-3);
      const [x, y, w, thumb] = await json(`(() => { const node = find('[data-tune-panel] .cds-tune-slider'), { x, y, width, height } = node.getBoundingClientRect(), t = node.querySelector('.cds-tune-slider-thumb').getBoundingClientRect(); return [x, y + height / 2, width, t.x + t.width / 2]; })()`);
      await haul([thumb, y], [x + w * 0.8, y]);
      await until('跟着拨的走', async () => (await gone()) > 0.3);
      assert.ok((await readFile(at(file))).equals(saved), '没采纳，文件不动');
      await canAdopt();
      await press('采纳');
      await until('写进了文件', async () => !(await readFile(at(file))).equals(saved), 15_000);
      assert.deepEqual([acts(), commits()], [0, 1]);
      await until('采纳了，那一条收掉', async () => !(await has('.ask-strip')));
      await until('标记是一条平常的批注，不再领到面板', () => json(`(() => { const pin = find('[data-comment-pin]'); return Boolean(pin) && pin.dataset.opens !== 'tune'; })()`));
      if (IOS) await press('关闭');
      await undoStep();
      await until('一步撤回去', async () => Math.abs(await gone()) < 1e-3);
      return '靠拢：两件、一个词、一块面板';
    }),
    step('back', '交出去又撤回：话和词回到卡片里，说的还是它；助手直接改好的，那一排能「回到这条之前」，看完回来还在；人动了别的就收', async () => {
      const file = '请助手六.glb';
      await dine(file);
      await framed();
      await pick('碗');
      const bowl = await called('碗');
      await open();
      await word('color.darker');
      await send();
      await strip('waits');
      await sleep(500);
      await hit('.ask-strip [data-act=withdraw]');
      await until('卡片又开了', () => has(CARD));
      assert.deepEqual([await written(), (await words()).lit, await chosen()], ['颜色更暗。', ['color.darker'], [bowl]]);
      const item = await send();
      await noteOf(file, item);
      const dye = () => json(`${M}.now().part(${JSON.stringify(bowl)}).all.map((one) => one.material.color.getHexString())`);
      const was = await dye();
      const { parts } = await tool('read', { file });
      const { hash } = parts.find((one) => one.at.includes(`#${bowl}@`) || one.at.includes(`#${bowl}「`));
      const wrote = await tool('write', { file, item, writes: [{ op: 'update', path: bowl, patch: { paint: { 0: { color: '#203040' } } }, ifMatch: hash }] });
      assert.equal(wrote.written, true, JSON.stringify(wrote).slice(0, 400));
      await until('画面上改了', async () => String(await dye()) !== String(was));
      await tool('reply', { file, thread: item, result: 'done', text: '碗暗了一档。' });
      await until('那一排写着它回的话', async () => /碗暗了一档.*回到这条之前/.test(await strip('done')));
      await sleep(500);
      await hit('.ask-strip [data-act=back]');
      await until('在看之前那一版，那一排先收着', async () => (await run(`${M}.versions.n()`)) !== null && !(await has('.ask-strip')), 15_000);
      await run(`(${M}.versions.leave(), true)`);
      await until('回来还在', () => has('.ask-strip[data-state=done]'));
      await pick('碗');
      await press('颜色');
      await press('蓝');
      await until('人动了别的，收了', async () => !(await has('.ask-strip')));
      return '撤回、做完、回到之前、收掉';
    }),
    step('flowers', '带花纹的件：「更鲜」不出；打字打出来也不算这个词', async () => {
      const file = '请助手三.glb';
      await dine(file);
      await framed();
      await pick('地毯');
      await open();
      const { off, all } = await words();
      assert.ok(!all.includes('color.vivid') && all.includes('color.darker') && off.length === 0, JSON.stringify({ all, off }));
      await shot('带花纹的件');
      await write('颜色更鲜，颜色更暗。');
      await aside();
      await until('只有「更暗」亮着', async () => (await words()).lit.join() === 'color.darker');
      const item = await send();
      const note = await noteOf(file, item);
      assert.ok(note.includes('更暗') && !note.includes('更鲜'), note);
      return note.split('\n')[1];
    }),
    step('turn', '开着卡片点另一件：说的换成那一件，写了一半的字还在；「说一句」开着也一样；同一件上换个点不多出一份', async () => {
      const file = '请助手四.glb';
      await dine(file);
      await framed();
      const [bowl, rug] = [await called('碗'), await called('地毯')];
      await pick('地毯');
      await open();
      await write('先这样');
      await aside();
      await click(await spotOf('桌子 › 碗'), 500);
      await until('说的换成碗', async () => /碗$/.test((await about()) ?? ''));
      assert.deepEqual([await written(), await chosen()], ['先这样', [bowl]]);
      await sleep(500); // 词少了几行，画面跟着重新摆过
      const [x, y] = await spotOf('桌子 › 碗');
      await click([x + 3, y + 2], 500);
      assert.deepEqual([await written(), await chosen()], ['先这样', [bowl]], '同一件上换个点，话还是一份');
      await clear([bowl]);
      await hit(`${CARD} [data-do=shut]`);
      await until('关了', async () => !(await has(CARD)));
      await open();
      assert.equal(await written(), '先这样', '关了再开还在');
      await hit(`${CARD} [data-do=shut]`);
      await press('说一句');
      await until('小号开了', () => has(SMALL));
      await sleep(500);
      assert.equal(await written(SMALL), '先这样');
      assert.ok(await json(`Boolean(find('[data-place-add]'))`), '还能再指一处');
      await shot('说一句的小号');
      await click(await spotOf('椅子 2 › 座面'), 600);
      assert.ok(await has(SMALL), '小号还开着');
      assert.equal(await written(SMALL), '先这样');
      assert.notEqual(await json(`${M}.remarks.talking()?.part`), bowl);
      return `${rug} → ${bowl}`;
    }),
    step('moment', '停着动画：大号卡片写着会带上的那一刻，× 去掉；没停着动画的不写', async () => {
      await walker();
      await tap('Head');
      await open();
      assert.equal(await has(`${CARD} [data-when]`), false, '没停着动画，不该写');
      await hit(`${CARD} [data-do=shut]`);
      await choose('Walking');
      await run(`(${M}.stage.seek(0.8), true)`);
      await sleep(300);
      await tap('Head');
      await open();
      const when = () => json(`${find(`${CARD} [data-when]`)}?.textContent ?? null`);
      await until('写着那一刻', async () => /Walking 0\.8 秒/.test((await when()) ?? ''));
      await shot('大号写着那一刻');
      await write('抬高一点');
      const letters = () => everywhere('走路.glb', '抬高一点');
      await send();
      const kept = await until('记下了', async () => { const all = await letters(); return all.length === 1 && all; });
      assert.deepEqual([kept[0].clip, kept[0].time], ['Walking', 0.8]);
      await tap('Head');
      await open();
      await until('又写着', async () => (await when()) !== null);
      await hit(`${CARD} [data-when]`);
      await until('去掉了', async () => (await when()) === null);
      await write('整段都这样');
      assert.equal(await when(), null, '打了字也不再写');
      await send();
      const plain = await until('记下了', async () => { const all = await everywhere('走路.glb', '整段都这样'); return all.length === 1 && all; });
      assert.deepEqual([plain[0].clip, plain[0].time], [undefined, undefined]);
      return 'Walking 0.8 秒';
    }),
    step('strip', '会动的开着卡片：时间条整条露着，没选、选着一件、点着脚说一句都一样', async () => {
      if (IOS) return '手机上卡片是底下的抽屉，时间条让开';
      await walker();
      await choose('Walking');
      await run(`(${M}.stage.play(false), ${M}.stage.seek(0.8), true)`);
      const boxes = () => json(`(() => { const of = (s) => { const r = document.querySelector(s)?.getBoundingClientRect(); return r && r.width > 0 ? [r.x, r.y, r.right, r.bottom].map(Math.round) : null; }; return { card: of('.ca-chrome .cc-near:not([hidden])'), strip: of('.td-time:not([hidden])') }; })()`);
      const clears = async (when) => {
        await sleep(400);
        const { card, strip } = await boxes();
        assert.ok(card && strip, `${when}：${JSON.stringify({ card, strip })}`);
        assert.ok(card[2] <= strip[0] || card[0] >= strip[2] || card[3] <= strip[1] || card[1] >= strip[3], `${when}：卡片 ${card} 压着时间条 ${strip}`);
        return card;
      };
      await open();
      await still();
      await shot('时间条和卡片-没选');
      const whole = await clears('没选');
      await hit(`${CARD} [data-do=shut]`);
      await tap('Head');
      await open();
      await still();
      await shot('时间条和卡片-选着一件');
      await clears('选着一件');
      await hit(`${CARD} [data-do=shut]`);
      await tap('Foot.L');
      await press('说一句');
      await until('小号开了', () => has(SMALL));
      await still();
      await shot('时间条和卡片-小号');
      await clears('点着脚说一句');
      return `卡片底边 ${whole[3]}`;
    }),
    step('above', '会动的模型、没选零件交出去：那一排整条露在时间条上面，「回到这条之前」点得着', async () => {
      await walker();
      await choose('Walking');
      await run(`(${M}.stage.play(false), ${M}.stage.seek(0.8), true)`);
      await open();
      assert.equal(await about(), '整个模型');
      await word('color.darker');
      const file = '走路.glb', item = await send();
      await noteOf(file, item);
      /** 那一排、时间条各在哪；那一排的正中、`act` 那一颗的正中，点下去是不是它自己。 */
      const seen = (act) => json(`(() => {
        const of = (e) => { const r = e.getBoundingClientRect(); return [r.x, r.y, r.right, r.bottom].map(Math.round); };
        const own = (e) => { const r = e.getBoundingClientRect(), at = [r.x + r.width / 2, r.y + r.height / 2]; let top = document.elementFromPoint(...at); while (top?.shadowRoot) { const inner = top.shadowRoot.elementFromPoint(...at); if (!inner || inner === top) break; top = inner; } return e.contains(top); };
        const row = find('.ask-strip'), bar = document.querySelector('.td-time:not([hidden])'), key = ${act ? `find('.ask-strip [data-act=${act}]')` : 'row'};
        return { row: of(row), bar: bar && of(bar), own: own(row) && Boolean(key) && own(key) };
      })()`);
      const clears = async (when, act) => {
        await still();
        await sleep(400);
        await shot(`时间条和那一排-${when}`);
        const { row, bar, own } = await seen(act);
        assert.ok(bar && bar[2] > bar[0], `${when}：时间条在`);
        assert.ok(row[3] <= bar[1] || row[1] >= bar[3] || row[2] <= bar[0] || row[0] >= bar[2], `${when}：那一排 ${row} 压着时间条 ${bar}`);
        assert.ok(own, `${when}：点得着`);
        return `${when}：排底 ${row[3]}，时间条顶 ${bar[1]}`;
      };
      await strip('doing');
      const said = [await clears('在做')];
      const head = await called('Head'), { parts } = await tool('read', { file }), { hash } = parts.find((one) => one.at.includes(`#${head}@`) || one.at.includes(`#${head}「`));
      assert.equal((await tool('write', { file, item, writes: [{ op: 'update', path: head, patch: { paint: { 0: { color: '#203040' } } }, ifMatch: hash }] })).written, true);
      await tool('reply', { file, thread: item, result: 'done', text: '整个暗了一档。' });
      await until('那一排写着它回的话', async () => /整个暗了一档.*回到这条之前/.test(await strip('done')));
      said.push(await clears('做完', 'back'));
      await hit('.ask-strip [data-act=back]');
      await until('在看之前那一版', async () => (await run(`${M}.versions.n()`)) !== null, 15_000);
      // 后面的步骤还开这一份：看着旧版本走开，再打开还停在旧版本上。
      await run(`(${M}.versions.leave(), true)`);
      await until('回来了', async () => (await run(`${M}.versions.n()`)) === null);
      return said.join('；');
    }),
    step('place', IOS ? '「请助手做」在左下，会动的时间条升到它上面自成一排；刚改了东西撤销排在它右边；390、320 宽都谁也不压谁' : '「请助手做」在底边最左，窄了也在', async () => {
      const boxes = (names) => json(`Object.fromEntries(${JSON.stringify(names)}.map((q) => { const r = document.querySelector(q + ':not([hidden])')?.getBoundingClientRect(); return [q, r && r.width > 0 ? [r.x, r.y, r.right, r.bottom] : null]; }))`);
      const apart = (a, b) => a[2] <= b[0] || a[0] >= b[2] || a[3] <= b[1] || a[1] >= b[3];
      if (!IOS) {
        const file = '请助手七.glb';
        await dine(file);
        await framed();
        const first = () => json(`(() => { const [one, line] = [...document.querySelector('.ca-chrome .cc-bar').children].filter((node) => node.getClientRects().length); return [one.dataset.id, line.className]; })()`);
        assert.deepEqual(await first(), ['ask', 'cc-sep']);
        await shot('请助手做-底边-宽');
        if (WEBKIT) return '宽的对';
        await size(440, height);
        assert.equal((await first())[0], 'ask');
        await shot('请助手做-底边-窄');
        await size(width, height);
        return '宽窄都在最左';
      }
      await walker();
      await choose('Walking');
      // 改两笔、撤一笔：撤销、重做都有。
      const head = await called('Head');
      for (const color of ['#a04030', '#3050a0']) {
        await run(`(${M}.desk.attempt({ ${JSON.stringify(head)}: { paint: { 0: { color: '${color}' } } } }), ${M}.desk.settle(), true)`);
        await until('记下了', () => json(`!${M}.desk.trying()`));
      }
      await run(`(${M}.desk.undo(), true)`);
      await until('撤得了也重做得了', () => json(`(({ undo, redo }) => Boolean(undo && redo))(${M}.desk.steps())`));
      const said = [];
      for (const [wide, high] of [[width, height], [320, 568]]) {
        await size(wide, high);
        await run('(window.__codaArtifacts.chrome.changed(), true)');
        await sleep(300);
        const now = await boxes(['.td-time', '.cc-ask', '.cc-plus', '.cc-undo']);
        const [time, ask, plus, undo] = Object.values(now);
        assert.ok(undo && undo[0] >= ask[2] && undo[2] <= plus[0] && Math.abs(undo[1] - ask[1]) < 1 && Math.abs(undo[3] - ask[3]) < 1, `撤销夹在两颗中间、一样高：${JSON.stringify(now)}`);
        assert.deepEqual(await json("[...document.querySelectorAll('.cc-undo button')].map((e) => [e.dataset.id, e.textContent.trim()])"), (wide === width ? ['undo', 'redo'] : ['undo']).map((id) => [id, '']), `${wide} 宽`);
        assert.ok(time && ask && plus, JSON.stringify(now));
        assert.ok(time[3] <= ask[1] && Math.abs(ask[1] - plus[1]) < 1 && Math.abs(ask[3] - plus[3]) < 1 && ask[0] === 16 && apart(ask, plus), JSON.stringify(now));
        await shot(`请助手做-左下-${wide}`);
        if (wide === width && !WEBKIT) {
          await scheme('dark');
          await sleep(300);
          await shot('请助手做-左下-深');
          await scheme('light');
        }
        await tap('Head');
        await until('选中条出来了', async () => (await boxes(['.cc-pop']))['.cc-pop']);
        await sleep(300);
        const low = await boxes(['.cc-pop', '.td-time', '.cc-ask', '.cc-plus', '.td-said']);
        const all = Object.entries(low).filter(([, box]) => box);
        for (const [n, [a, one]] of all.entries()) for (const [b, other] of all.slice(n + 1)) assert.ok(apart(one, other), `${wide} 宽：${a} 压着 ${b} ${JSON.stringify(low)}`);
        await shot(`请助手做-选着一件-${wide}`);
        // 认不出件来的（只能看的）：那颗灰着、还在，时间条照样在上面，选中条也得跟着让。
        await run(`(() => { const model = ${M}.stage.world().facts.get('model'); window.__looks = model.looks; delete model.looks; window.__codaArtifacts.chrome.changed(); return true; })()`);
        await size(wide, high - 1);
        assert.equal(await json(`${M}.desk.mayEdit()`), false);
        const bare = Object.entries(await boxes(['.cc-pop', '.td-time', '.cc-ask', '.cc-plus', '.td-said'])).filter(([, box]) => box);
        assert.ok(bare.some(([name]) => name === '.cc-pop') && bare.some(([name]) => name === '.cc-ask'), JSON.stringify(bare));
        for (const [n, [a, one]] of bare.entries()) for (const [b, other] of bare.slice(n + 1)) assert.ok(apart(one, other), `${wide} 宽、不能改：${a} 压着 ${b} ${JSON.stringify(bare)}`);
        const gap = (now) => now['.td-time'][1] - now['.cc-pop'][3];
        assert.ok(Math.abs(gap(Object.fromEntries(bare)) - gap(low)) < 1, `${wide} 宽、不能改：选中条离时间条 ${gap(Object.fromEntries(bare))}，能改时 ${gap(low)}`);
        await run(`(${M}.stage.world().facts.get('model').looks = window.__looks, true)`);
        await size(wide, high);
        said.push(`${wide}：时间条底 ${Math.round(time[3])}，钮顶 ${Math.round(ask[1])}`);
      }
      await size(width, height);
      return said.join('；');
    }),
    step('away', '换着看旧版本、外面换了原件：卡片收起，写了一半的字不丢；看旧版本时没有那颗钮', async () => {
      const file = '请助手五.glb';
      await dine(file);
      await framed();
      const bytes = await readFile(at(file));
      // 只有一版时第 1 版就是现在，点了会当场退回来：先让助手改一笔，真有两版。
      const [table, { parts }] = [await called('桌子'), await tool('read', { file })];
      const { hash } = parts.find((one) => one.at.includes(`#${table}@`) || one.at.includes(`#${table}「`));
      assert.equal((await tool('write', { file, writes: [{ op: 'update', path: table, patch: { paint: { 0: { color: '#806040' } } }, ifMatch: hash }] })).written, true);
      await until('有两版了', async () => (await tool('versions', { file })).versions.length > 1);
      await pick('碗');
      await open();
      await write('写到一半');
      await aside();
      await run(`(${M}.versions.open(1), true)`);
      await until('看着旧版本，卡片收了', async () => (await run(`${M}.versions.n()`)) === 1 && !(await has(CARD)), 15_000);
      await until('那颗钮也收了', async () => !(await has('.ca-chrome [data-id="ask"]')));
      await sleep(500);
      assert.equal(await run(`${M}.versions.n()`), 1, '还看着旧版本，不是一闪就回来了');
      await run(`(${M}.versions.leave(), true)`);
      await until('回来了', async () => (await run(`${M}.versions.n()`)) === null && (await json(`!document.querySelector('.td-blank:not([hidden])')`)));
      await sleep(500);
      await pick('碗');
      await open();
      assert.equal(await written(), '写到一半');
      // 认得准的还选着，认不准的放下（一直是这样）；话都跟到碗上。
      for (const [other, stays] of [[painted(bytes, [0.3, 0.5, 0.4]), true], [renumbered(bytes), false]]) {
        await swapped(file, other);
        await until('换了原件，卡片收了', async () => !(await has(CARD)));
        assert.deepEqual(await chosen(), stays ? [await called('碗')] : []);
        if (!stays) await pick('碗');
        await open();
        assert.deepEqual([await written(), /碗$/.test(await about())], ['写到一半', true]);
      }
      return '三回都收了，字还在';
    }),
  ];
}
