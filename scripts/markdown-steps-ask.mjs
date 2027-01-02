// 文档测试台里「请助手做」那几步（harness-markdown.mjs 跑，名字都以 ask- 开头）：真的模块，助手那一头照工具接口自己调。两种尺寸都走。
import assert from 'node:assert/strict';
import { itemsIn } from './start-rig.mjs';

const FILL = (from, n) => Array.from({ length: n }, (_, k) => `补充第 ${from + k} 条：现场有人带路，跟着走就行，走散了回停车场等。`).join('\n\n');
const PLAN = `# 周末露营

两天一夜，周六早上八点出发，一共二十个名额，报满为止，没报上的排到下个月。

## 花多少

车和营地合租，一共去十六个人，平摊下来每人一百二十五元，炉子大家公用，水和睡袋自己带。

| 名目 | 花费 |
| --- | --- |
| 营地 | 1200 |
| 租车 | 800 |

${FILL(1, 6)}

## 怎么报名

\`\`\`mermaid
flowchart LR
  A[填表] --> B[审核]
  B --> C[付款]
\`\`\`

先填表，审核过了再付款，付完款才算报上，没付款的位置留两天，过后让给后面排队的人。

${FILL(7, 8)}
`;
const COST = '车和营地合租，一共去十六个人，平摊下来每人一百二十五元';

export function askSteps(h) {
  const { check, ev, until, sleep, click, pick, each, shot, open, mode, frames, agent, artifact, starts, viewVersion, resize, settled, DEVICE, IOS, onDisk, writeFile, at } = h;
  const CARD = '.ask[data-size=full]';
  const SMALL = '.ask[data-size=small]';
  const PAGE = '.md-preview';
  const POP = IOS ? '.ca-chrome :is(.cc-pop, .cc-bar[data-mode="words"]):not([hidden])' : '.ca-chrome .cc-pop:not([hidden])';
  const has = async (selector) => (await each(selector, '() => true')).length > 0;
  const gone = (selector) => until(`没有 ${selector}`, async () => !(await has(selector)));
  const there = (selector) => until(`有 ${selector}`, () => has(selector));
  const about = async () => (await each(`${CARD} .ask-head b`))[0] ?? null;
  const written = async (card = CARD) => (await each(`${card} textarea`, '(node) => node.value'))[0] ?? null;
  const wordsOf = (more = '') => each(`${CARD} .ask-word${more}`, '(node) => node.dataset.word');
  const out = async () => (await each(`${CARD} [data-do=outer]`))[0] ?? null;
  const press = (id) => click(`${CARD} [data-word="${id}"]`);
  const button = () => click(`.ca-chrome [data-id="ask"]`);
  const openCard = async () => {
    await button();
    await there(CARD);
    await frames(4);
  };
  const shut = async () => {
    await click(`${CARD} [data-do=shut]`);
    await gone(CARD);
  };
  /** 正文里这几个字（画出来的头一处）在屏幕上哪里，不滚。 */
  const where = (words, within = PAGE) => settled(`() => {
    const walk = document.createTreeWalker(document.querySelector(${JSON.stringify(within)}), NodeFilter.SHOW_TEXT);
    while (walk.nextNode()) {
      const n = walk.currentNode.data.indexOf(${JSON.stringify(words)});
      if (n < 0) continue;
      const range = document.createRange();
      range.setStart(walk.currentNode, n);
      range.setEnd(walk.currentNode, n + ${words.length});
      const { left, top, bottom, width, height } = range.getBoundingClientRect();
      if (width === 0) continue; // 藏着的图源码里也有这几个字
      return { x: left + Math.min(width, 60) / 2, y: top + Math.min(height, 24) / 2, top, bottom };
    }
    return null;
  }`);
  const scrollTo = async (words, block = 'center') => {
    await ev(`(() => { const all = [...document.querySelectorAll('${PAGE} :is(h1, h2, p, td, figure, .md-figure)')]; all.find((one) => one.textContent.includes(${JSON.stringify(words)})).scrollIntoView({ block: '${block}' }); })()`);
    await frames(3);
  };
  /** 真的点一下（手机上是手指）那几个字。 */
  const tap = async (words) => {
    const { x, y } = await until(`看得见「${words}」`, () => where(words));
    if (!IOS) await h.frame.click(x, y);
    else {
      await sleep(350); // 隔开，免得当成双击
      await h.frame.call('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] });
      await h.frame.call('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    }
    await frames(3);
  };
  const top = () => ev(`Math.round(document.querySelector('${PAGE}').scrollTop)`);
  /** 选着这几个字开卡片。手机上选着字时底下换成那一条，左下那颗让开：从「说一句」的小号里点「请助手做」换成大的。 */
  const openHere = async (words) => {
    await pick(words, PAGE);
    await there(`${POP} [data-id="say"]`);
    if (!IOS) return openCard();
    await click(`${POP} [data-id="say"]`);
    await click(`${SMALL} [data-do=more]`);
    await there(CARD);
    await frames(4);
  };
  const openOn = async (words) => {
    await scrollTo(words.slice(0, 8));
    await openHere(words);
  };
  /** 说着的那几个字整个露着：不在卡片底下，也不在屏幕外。 */
  const clear = (words) => until(`「${words}」没被卡片盖住`, async () => {
    const spot = await where(words);
    return spot && ev(`(() => {
      const card = document.querySelector('.ca-chrome .cc-near:not([hidden])').getBoundingClientRect();
      const [x, top, bottom] = [${spot.x}, ${spot.top}, ${spot.bottom}];
      return top >= 0 && bottom <= innerHeight && !(x > card.x && x < card.right && bottom > card.y && top < card.bottom);
    })()`);
  });
  /** 标着的：字的底色是哪几个字、画了几个框、图上的圈有没有。 */
  const marked = async () => ({
    words: await ev(`[...CSS.highlights.get('md-quoted') ?? []].filter((range) => [...range.getClientRects()].some(({ width, height }) => width > 1 && height > 1)).map(String).join('|')`), // 图的源码藏着，底色落在上面看不见
    frames: (await each('.md-asked', '() => true')).length,
    rings: (await each('.md-ring-quoted', '() => true')).length,
  });
  const given = async (act) => {
    const { taken } = starts.world;
    const had = taken.length;
    await act();
    await until('交到了', () => taken.length > had);
    return itemsIn(taken.at(-1).message)[0];
  };
  const send = () => given(() => click(`${CARD} [data-cds-part=send]`));
  const strip = (state, words) => until(`小条：${state}${words ? `「${words}」` : ''}`, async () => {
    const [now] = await each(`.ask-strip[data-state=${state}]`);
    if (now === undefined || (words && !now.includes(words))) throw new Error(JSON.stringify(await each('.ask-strip', '(node) => [node.dataset.state, node.textContent]')));
    return now;
  });
  /** 点小条上的一颗：正文刚改过，重画完小条还会跟着挪，等它停稳了再点；点到了谁记下来。 */
  const act = async (name) => {
    await h.still();
    await ev(`void document.addEventListener('click', (event) => { const all = event.composedPath(); window.hitStrip = all.find((one) => one.dataset?.act)?.dataset.act ?? all[0].tagName; }, { once: true, capture: true })`);
    await click(`.ask-strip [data-act=${name}]`);
    const hit = await until('点到了', () => ev('window.hitStrip ?? null')).finally(() => ev('void delete window.hitStrip'));
    assert.equal(hit, name, '点小条点空了');
  };
  const threadOf = async (file, item) => (await artifact('threads', { file, thread: item })).thread;
  const noteOf = async (file, item) => (await threadOf(file, item)).messages.findLast(({ author }) => author.kind === 'person').pluginNote;
  const files = [];
  /** 开一份新的，停在预览。 */
  const fresh = async () => {
    const name = `露营-${files.length + 1}.md`;
    files.push(name);
    await open(PLAN, { name, editing: false, shown: null });
    await until('图画好了', () => ev(`Boolean(document.querySelector('${PAGE} svg'))`), 30_000);
    return name;
  };
  const step = (id, title, run) => check(`ask-${id}`, title, async () => {
    try {
      return await run();
    } catch (error) {
      await shot(`failed-ask-${id}-当时`).catch(() => {}); // 下面会把卡片收掉，先照一张
      throw error;
    } finally {
      if (DEVICE.width !== await ev('innerWidth')) await resize();
      if (await has(CARD)) await shut().catch(() => {});
      starts.reset();
    }
  });

  step('kinds', '整篇、一段字、标题、一节、一张表、一张图：各说的是谁、出哪几行，正文上标着它，卡片不压着它；每一类一张图', async () => {
    await fresh();
    const seen = {};
    const look = async (name, { outer, rows, words }) => {
      const now = { about: await about(), rows: await each(`${CARD} .ask-row`, '(node) => node.dataset.row') };
      assert.deepEqual([now.rows, await out()], [rows, outer], name);
      if (words) await clear(words);
      await h.still();
      await shot(`请助手做-${name}`);
      seen[name] = now.about;
      return wordsOf();
    };
    await openCard();
    const whole = await look('整篇', { outer: null, rows: ['order', 'text', 'check', 'copy'] });
    assert.ok(whole.includes('copy.english'));
    await shut();

    await openOn(COST);
    await look('一段字', { outer: '这一节', rows: ['line', 'form'], words: COST });
    assert.deepEqual(await marked(), { words: COST, frames: 0, rings: 0 });
    await click(`${CARD} [data-do=outer]`);
    await until('说的是这一节', async () => (await out()) === '整篇');
    await look('一节', { outer: '整篇', rows: ['text', 'add', 'check'], words: '花多少' });
    assert.deepEqual(await marked(), { words: '', frames: 1, rings: 0 });

    await tap('花多少');
    await until('说的是标题', async () => (await about()).includes('花多少') && (await out()) === '这一节');
    const title = await look('标题', { outer: '这一节', rows: ['line', 'form'] });
    for (const id of ['form.list', 'form.table', 'form.diagram']) assert.ok(!title.includes(id), `标题不该出 ${id}`);
    assert.ok(!(await has(`${CARD} [data-do=dials]`)), '标题没有旋钮');

    await shut();
    await openOn('1200');
    assert.equal(await out(), '整张表');
    await click(`${CARD} [data-do=outer]`);
    await until('说的是整张表', async () => (await out()) === '这一节');
    const table = await look('一张表', { outer: '这一节', rows: ['grid'], words: '租车' });
    assert.ok(table.includes('grid.total'));
    assert.equal((await marked()).frames, 1);

    await shut();
    await scrollTo('怎么报名', 'start');
    await openCard();
    await tap('审核');
    await until('说的是图里那一格', async () => (await about()).includes('审核') && (await out()) === '整张图');
    assert.deepEqual(await wordsOf(), [], '图里的一格没有词，只能打字');
    await click(`${CARD} [data-do=outer]`);
    await until('说的是这张图', async () => (await out()) === '这一节');
    await look('一张图', { outer: '这一节', rows: ['chart'] });
    assert.deepEqual(await marked(), { words: '', frames: 0, rings: 1 });
    await shut();
    assert.deepEqual(await marked(), { words: '', frames: 0, rings: 0 });
    return Object.values(seen).join('；');
  });

  step('moves', '点词写进那句话；换成外面一圈、点别处，话都跟着走；点进框里说的不变；关了再开还在', async () => {
    await fresh();
    await openOn(COST);
    await press('line.short');
    assert.equal(await written(), '说短一点。');
    await click(`${CARD} textarea`);
    await h.frame.type('别动数字');
    await until('打进去了', async () => (await written()) === '说短一点。别动数字');
    assert.equal(await out(), '这一节', '点进框里，说的还是那一段');
    await click(`${CARD} .ask-head b`); // 手从框里拿开
    await click(`${CARD} [data-do=outer]`);
    await until('说的是这一节', async () => (await out()) === '整篇');
    assert.equal(await written(), '说短一点。别动数字');
    await tap('两天一夜');
    await until('说的换成那一段', async () => (await about()).includes('两天一夜'));
    assert.equal(await written(), '说短一点。别动数字');
    assert.deepEqual(await wordsOf('[aria-pressed=true]'), ['line.short']);
    await shut();
    await openOn('两天一夜，周六早上八点出发，一共二十个名额，报满为止，没报上的排到下个月。');
    assert.equal(await written(), '说短一点。别动数字', '关了再开还在');
    return about();
  });

  step('follows', '开着时助手改了别处、改了这一段：说的还是它，话还在', async () => {
    const name = await fresh();
    await openOn(COST);
    await press('line.short');
    await agent(name, '两天一夜，', '两天一夜，风雨无阻。\n\n集合在东门，');
    await agent(name, '一共去十六个人', '一共去十七个人');
    const now = COST.replace('十六', '十七');
    await until('说的跟着它走', async () => (await marked()).words === now);
    assert.equal(await written(), '说短一点。');
    await clear(now);
    return now;
  });

  step('send', '↑ 交出去：附注里有词和做法，小条从「交给它了」到「在做」到做完；回话里给了新文件的有「打开」', async () => {
    const name = await fresh();
    await openOn(COST);
    await press('line.short');
    const item = await send();
    await gone(CARD);
    await strip('waits');
    assert.deepEqual(await each('[data-mark]', '(node) => node.dataset.mark'), [], '小条说着它，边上不再画标记');
    const note = await noteOf(name, item);
    assert.match(note, /说法·短一点：做法见技能 markdown 的 references\/asks\.md「说法」/);
    await strip('doing');
    await h.still();
    await shot('请助手做-小条-在做');
    await agent(name, COST, '十六个人合租，每人一百二十五元', item);
    await writeFile(at('camping.md'), '# Weekend camping\n\nTwo days.\n');
    await artifact('reply', { file: name, thread: item, result: 'done', text: '短了一半，数字没动。另存了一份英文的：[camping.md](camping.md)' });
    await strip('done', '短了一半');
    await h.still();
    await shot('请助手做-小条-做完');
    await act('open');
    await until('打开了新的那份', () => ev(`document.querySelector('.ca-path').textContent === 'camping.md'`));
    assert.ok((await onDisk(name)).includes('十六个人合租，每人一百二十五元，炉子'));
    return note.split('\n').find((line) => line.includes('短一点'));
  });

  step('back', '交出去又撤回：话、词、说的那一处都回来；做完以后「回到这条之前」看得到原来的，人动了正文小条就收', async () => {
    const name = await fresh();
    await openOn(COST);
    await press('line.short');
    await send();
    await strip('waits');
    await act('withdraw');
    await there(CARD);
    assert.deepEqual([await written(), await wordsOf('[aria-pressed=true]'), (await marked()).words], ['说短一点。', ['line.short'], COST]);
    const item = await send();
    await noteOf(name, item);
    await agent(name, COST, '十六个人合租，每人一百二十五元', item);
    await artifact('reply', { file: name, thread: item, result: 'done', text: '短了一半。' });
    await strip('done', '短了一半');
    await act('back');
    await until('看着之前那一版', () => ev(`Boolean(document.querySelector('.md-old')) && document.querySelector('.md-old').textContent.includes(${JSON.stringify(COST)})`));
    await gone('.ask-strip');
    await viewVersion(0);
    await there('.ask-strip[data-state=done]');
    await mode('编辑');
    await h.caret('十六个人合租');
    await h.frame.type('一起');
    await gone('.ask-strip');
    return '撤回、回到之前、收掉';
  });

  step('point', '「前后矛盾」只指出来：小条上「看第一处」带过去，点一颗答法就交给它；两处都答了小条收掉', async () => {
    const name = await fresh();
    await openCard();
    await press('check.clash');
    const item = await send();
    const note = await noteOf(name, item);
    assert.match(note, /挑毛病·前后矛盾/);
    for (const [spot, say] of [['一共二十个名额', '这里说二十个名额，下面说去十六个人'], ['没付款的位置留两天', '前面说报满为止，这里又留两天']]) {
      await artifact('point', { file: name, at: spot, say, choices: ['改掉', '不用动'], item });
    }
    await artifact('reply', { file: name, thread: item, result: 'done', text: '找到两处对不上，都指出来了。' });
    await strip('done', '找到两处');
    await ev(`void (document.querySelector('${PAGE}').scrollTop = 0)`);
    await until('指出来的画着紫框', async () => (await each('.ask-see', '() => true')).length >= 1);
    await h.still();
    await shot('请助手做-指出来的几处');
    const framed = () => until('紫框套着那几个字', async () => {
      const [[x, y]] = await each('.ask-see > i', '(node) => { const box = node.getBoundingClientRect(); return [box.x, box.y]; }');
      const spot = await where('一共二十个名额');
      return Math.abs(y + 3 - spot.top) < 6 && x <= spot.x;
    });
    await framed();
    await ev(`void (document.querySelector('${PAGE}').scrollTop = 40)`);
    await framed(); // 滚了，框跟着走
    await act('see');
    await until('第一处开着，带着答法', async () => (await each('[data-comment-choice]')).join() === '改掉,不用动');
    await h.still();
    await shot('请助手做-看第一处');
    await given(() => click('[data-comment-choice]', '改掉'));
    return `${(await artifact('threads', { file: name, status: 'all' })).threads.length} 条`;
  });

  step('small', '「说一句」也是这张卡片，小的：写到一半点「请助手做」换成大的，还是那一处，话都带着；手机上大小都露着说的那几个字', async () => {
    await fresh();
    await scrollTo('车和营地');
    await pick(COST, PAGE);
    await click(`${POP} [data-id="say"]`);
    await there(SMALL);
    await h.write('先这样');
    await h.still();
    await shot('请助手做-小号');
    await click(`${SMALL} [data-do=more]`);
    await there(CARD);
    assert.deepEqual([await written(), (await marked()).words, await out()], ['先这样', COST, '这一节']);
    await clear(COST.slice(0, 8));
    await shut();
    await until('收了边上有草稿的标记', async () => (await each('[data-mark]', '(node) => node.dataset.mark')).join() === 'parked');
    return '小换大';
  });

  /** 「说一句」那张小的，写上一句。 */
  const sayOn = async (words, said) => {
    await scrollTo(words.slice(0, 8));
    await pick(words, PAGE);
    await click(`${POP} [data-id="say"]`);
    await there(`${SMALL} textarea`);
    await h.frame.type(said);
    await until('字写进去了', async () => (await written(SMALL)) === said);
  };
  const wrong = async (card) => (await each(`${card} [data-wrong]`))[0] ?? null;
  const topLeft = async () => (await each('.ca-chrome .cc-problem .cc-what'))[0] ?? '';
  const calls = () => starts.world.calls.length;
  const threads = async (file) => (await artifact('threads', { file, status: 'all' })).threads;

  step('silent', '没听到回音：卡片不收、写明再试一次不会多出一条，话还在；再点一次还是那一份，听到了才收，小条接着说', async () => {
    const name = await fresh();
    const from = calls();
    starts.world.answers = () => 'mute';
    await sayOn('两天一夜', '这里短一点');
    await click(`${SMALL} [data-cds-part=send]`);
    await until('写明没听到回音', async () => (await wrong(SMALL)) === '没听到回音。它可能已经收到了。再试一次不会多出一条；换一个会话再交，两边可能都会做。');
    await until('左上也写着', async () => (await topLeft()) === '没听到回音，先记下了');
    assert.deepEqual([await written(SMALL), (await threads(name)).length, calls() - from], ['这里短一点', 1, 1]);
    await shot('请助手做-没回音');
    starts.world.answers = () => 'ok';
    await click(`${SMALL} [data-cds-part=send]`);
    await gone(SMALL);
    await strip('waits', '这里短一点');
    await until('左上那句没了', async () => (await topLeft()) === '');
    const sent = starts.world.calls.slice(from);
    assert.deepEqual([sent.length, new Set(sent.map(({ id, message }) => `${id} ${message}`)).size, (await threads(name)).length], [2, 1, 1], '再点一次应该还是那一份');
    return '一条、一封';
  });

  step('refused', '会话归档了、平台没收：卡片写明没交成和原因，话和点的词都在，不留下批注；能交了再点就好', async () => {
    const name = await fresh();
    await openOn(COST);
    await press('line.short');
    const { SESSION } = h;
    for (const [why, on, off] of [
      ['没交成。这个会话归档了，换一个。', () => starts.archived.add(SESSION), () => starts.archived.clear()],
      ['没交成。', () => (starts.world.answers = () => 'refuse'), () => (starts.world.answers = () => 'ok')],
    ]) {
      on();
      await click(`${CARD} [data-cds-part=send]`);
      await until(`写明「${why}」`, async () => { const now = await wrong(CARD); return now?.startsWith(why) || Promise.reject(new Error(now)); });
      assert.deepEqual([await written(), await wordsOf('[aria-pressed=true]'), (await threads(name)).length], ['说短一点。', ['line.short'], 0]);
      off();
    }
    await shot('请助手做-没交成');
    await send();
    await gone(CARD);
    await strip('waits');
    return (await threads(name)).length;
  });

  step('scroll', '说的那一段在卡片会盖住的地方：开了滚到卡片上面，收了回到原来停的地方；人自己滚开的不拉回来', async () => {
    await fresh();
    const last = '补充第 3 条：现场有人带路';
    await ev(`(() => { const one = [...document.querySelectorAll('${PAGE} p')].find((p) => p.textContent.includes('补充第 3 条')); const box = document.querySelector('${PAGE}'); box.scrollTop += one.getBoundingClientRect().bottom - innerHeight + 130; })()`);
    await frames(3);
    const was = await top();
    await openHere(last);
    await clear(last);
    const moved = await top();
    if (IOS) assert.ok(moved > was, `没滚：${was} → ${moved}`);
    await shut();
    await until('回到原来停的地方', async () => Math.abs((await top()) - was) <= 2);
    await openHere(last);
    await clear(last);
    await ev(`void (document.querySelector('${PAGE}').scrollTop = 0)`);
    await frames(6);
    assert.equal(await top(), 0, '人滚开了又被拉回去');
    await shut();
    await frames(6);
    assert.equal(await top(), 0, '人滚开了，收起时不该再挪');
    return `${was} → ${moved} → ${was}`;
  });

  step('edit', '编辑里：光标停在标题上开的是标题；没动过光标是整篇；选着字开的是那几个字，点别的一行换过去；Esc 收起', async () => {
    await fresh();
    await mode('编辑');
    // iPhone 上编辑时底下是贴着键盘的那一排，没有这颗：点「完成」回到预览再开。
    if (IOS) return (await has('.ca-chrome [data-id="ask"]')) ? '编辑时也有' : '编辑时没有这颗';
    await openCard();
    assert.equal(await about(), '整篇');
    await shut();
    await h.frame.click(...Object.values(await where('花多少', '.cm-content')).slice(0, 2));
    await openCard();
    assert.ok((await about()).includes('花多少'));
    assert.ok(!(await wordsOf()).includes('form.list'));
    await h.frame.click(...Object.values(await where('两天一夜', '.cm-content')).slice(0, 2));
    await until('说的换成那一行', async () => (await about()).includes('两天一夜'));
    await shot('请助手做-编辑');
    await h.frame.key('Escape');
    await gone(CARD);
    return '标题、那一行';
  });

  step('away', '看旧版本时卡片收起、钮点不开，写了一半的字还在', async () => {
    const name = await fresh();
    await agent(name, '两天一夜，', '两天两夜，');
    await until('改到了', () => where('两天两夜'));
    await openOn(COST);
    await press('line.short');
    await viewVersion(1);
    await gone(CARD);
    assert.ok(!(await has('.ca-chrome [data-id="ask"]:not([aria-disabled=true], :disabled)')), '看旧版本时这颗还点得动');
    await viewVersion(0);
    await openOn(COST);
    assert.equal(await written(), '说短一点。');
    return '字还在';
  });

  step('narrow', '320 宽：钮在，一段字、整篇的卡片都放得下，说的露着', async () => {
    await fresh();
    await click(`${PAGE} h1`); // 单跑这一步时框还没有焦点，先点一下再选字
    await resize(320, IOS ? 568 : DEVICE.height);
    await openOn(COST);
    await clear(COST.slice(0, 6));
    const fits = async (name) => {
      const over = await each(`${CARD} *`, '(node) => { const box = node.getBoundingClientRect(); return box.width > 1 && (box.right > innerWidth + 1 || box.left < -1 || (box.bottom > innerHeight + 1 && !node.closest(".ask-list"))) ? node.className : ""; }');
      assert.deepEqual(over.filter(Boolean), [], name);
      await h.still();
      await shot(`请助手做-${name}-320`);
    };
    await fits('一段字');
    await shut();
    await openCard();
    assert.equal(await about(), '整篇');
    await fits('整篇'); // 行最多，最挤
    return `${await ev('innerWidth')} 宽`;
  });
}
