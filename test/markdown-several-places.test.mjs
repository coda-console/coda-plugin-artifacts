// 文档的一句话说着几处（markdown-editor 的 remarks.ts、posting.ts、titles.ts）：选字和点一下、加减、卡片贴着谁、什么时候滚、字变了跟着走。
// 共用的加减规矩在 comment-many.test.mjs；这里管文档接得对不对。
import assert from 'node:assert/strict';
import test from 'node:test';
import { ROW, docPicks, moduleSide, tick } from './support/doc-picks.mjs';
import { random } from './support/random.mjs';
import { textTools as tools } from '../plugin/view/host/capabilities/text-comments.mjs';

const LINES = ['第一段说两天一夜。', '第二段说自己带水。', '第三段说周六出发。', '第四段说有热水。', '第五段说满了为止。'];
const FAR = 40;
/** 前五段在一起，中间隔开一屏多，最后还有一段。 */
const DOC = `${LINES.join('\n')}${'\n'.repeat(FAR)}最后一段说下雨改期。\n`;
const LAST = '最后一段说下雨改期。';
const LAST_LINE = LINES.length - 1 + FAR;
const started = (t, own = {}) => docPicks(t, { text: DOC, ...own });

test('再指一处：选着的几个字是头一处；点一下加整段，再点去掉；几个字和包含它的整段两处都留', async (t) => {
  const w = await started(t);
  w.gather('两天一夜');
  assert.deepEqual([w.now().adding, w.chosenWords()], [true, ['两天一夜']]);
  w.tap(1);
  w.more('周六');
  assert.deepEqual(w.chosenWords(), ['两天一夜', LINES[1], '周六']);
  w.tap(1);
  assert.deepEqual(w.chosenWords(), ['两天一夜', '周六'], '点到已经指着的就是去掉');
  w.more(LINES[0]);
  assert.deepEqual(w.chosenWords(), ['两天一夜', '周六', LINES[0]]);
  assert.deepEqual(w.lights, [['两天一夜', '周六', LINES[0]], null], '加减时一样深');
  assert.equal(w.remarks.layout.getState().checks.length, 3);
  assert.deepEqual(w.pins(), [], '还没说话，边上没有标记');
  w.picks.cancel();
  assert.deepEqual([w.now().adding, w.chosenWords(), w.lights[0], w.moves], [false, [], [], 0]);
});

test('说一句：一个像素不动，卡片贴着眼前最后加上的那处；去掉头一处还是同一份话；记下以后还贴着它', async (t) => {
  const w = await started(t);
  w.gather('两天一夜');
  w.tap(1);
  w.tap(2);
  w.say();
  assert.deepEqual([w.openWords(), w.chosenWords(), w.near(), w.moves], [['两天一夜', LINES[1], LINES[2]], [], LINES[2], 0]);
  assert.deepEqual(w.lights, [['两天一夜', LINES[1], LINES[2]], LINES[2]], '贴着的那段深一点');
  const { id } = w.now().open;
  w.now().writeWords(id, '这几处改一改');
  w.picks.drop(w.now().open.places[0].id);
  assert.deepEqual([w.now().open.id, w.now().open.text, w.openWords(), w.near(), w.moves], [id, '这几处改一改', LINES.slice(1, 3), LINES[2], 0]);
  await w.remarks.comments.create(w.now().draft, w.now().open.text, { draft: id });
  assert.deepEqual(w.side.threads.map((one) => [one.anchor, ...one.places.map((each) => each.anchor)].map(w.words)), [LINES.slice(1, 3)]);
  assert.deepEqual([w.now().drafts, w.now().open, w.now().active, w.near(), w.moves], [[], null, 't1', LINES[2], 0]);
});

test('最后加上的滚出去了，贴看得见的最后一处；都看不见才贴最后加上的，滚过去', async (t) => {
  const w = await started(t);
  w.gather('两天一夜');
  w.top = (LAST_LINE - 5) * ROW;
  w.tap(LAST_LINE);
  w.top = 0;
  w.say();
  assert.deepEqual([w.near(), w.top], ['两天一夜', 0]);
  w.remarks.dismiss();
  w.gather('两天一夜');
  w.tap(1);
  w.top = 20 * ROW;
  w.say();
  assert.equal(w.near(), LINES[1]);
  assert.ok(w.top <= ROW, `滚到看得见：${w.top}`);
});

test('决定了就不换：打字、滚走、窗口变窄都不换；自己被去掉才换，那时也不滚；点卡片里一行才过去', async (t) => {
  const w = await started(t);
  w.gather('两天一夜');
  w.tap(1);
  w.top = (LAST_LINE - 5) * ROW;
  w.tap(LAST_LINE);
  w.say();
  assert.equal(w.near(), LAST);
  const { top } = w;
  w.now().writeWords(w.now().open.id, '写');
  w.remarks.sized(120);
  w.flush();
  assert.deepEqual([w.near(), w.top], [LAST, top]);
  w.picks.drop(w.now().open.places[2].id);
  w.remarks.sized(100);
  w.flush();
  assert.deepEqual([w.near(), w.top], [LINES[1], top], '换了贴着的，画面不动');
  w.remarks.comments.adapter.reveal(w.now().open.places[0].anchor);
  w.flush();
  assert.equal(w.near(), '两天一夜');
  assert.ok(w.top < top, '点了那一行才过去');
});

test('从列表打开：贴着头一处，滚过去；点第二处的小点开，贴着第二处，不动', async (t) => {
  const w = await started(t);
  w.gather('两天一夜');
  w.tap(1);
  w.top = (LAST_LINE - 5) * ROW;
  w.tap(LAST_LINE);
  w.say();
  w.now().writeWords(w.now().open.id, '改');
  await w.remarks.comments.create(w.now().draft, '改', { draft: w.now().open.id });
  w.remarks.dismiss();
  w.flush();
  const [main, ...dots] = w.pins();
  assert.deepEqual([main.spare, main.of, dots.map((one) => [one.spare, one.of])], [false, 't1', [[true, 't1'], [true, 't1']]]);
  const { top } = w;
  w.remarks.press(dots[1]);
  w.flush();
  assert.deepEqual([w.now().active, w.near(), w.top], ['t1', LAST, top]);
  w.remarks.press(dots[1]);
  assert.equal(w.now().active, null, '再点一下收起');
  w.remarks.comments.show(w.now().threads[0]);
  w.flush();
  assert.equal(w.near(), '两天一夜');
  assert.ok(w.top <= ROW);
});

test('卡片开着时点另一处的小点或完整的标记：挪过去不收、画面不动；点贴着的那一处才收', async (t) => {
  const w = await started(t);
  w.gather('两天一夜');
  w.tap(1);
  w.tap(2);
  w.say();
  w.now().writeWords(w.now().open.id, '改');
  await w.remarks.comments.create(w.now().draft, '改', { draft: w.now().open.id });
  w.remarks.dismiss();
  w.flush();
  const [main, second, third] = w.pins();
  const { top, moves } = w;
  const press = (pin) => { w.remarks.press(pin); w.flush(); return w.now().active === null ? [null] : [w.near(), w.lights[1]]; };
  assert.deepEqual(press(main), ['两天一夜', '两天一夜']);
  assert.deepEqual(press(second), [LINES[1], LINES[1]], '点另一处的小点：挪过去，深一点的底色跟着换');
  assert.deepEqual(press(third), [LINES[2], LINES[2]], '再点一处：接着挪');
  assert.deepEqual(press(main), ['两天一夜', '两天一夜'], '完整的标记也是其中一处');
  assert.deepEqual(press(main), [null], '点贴着的那一处：收起');
  assert.deepEqual(press(third), [LINES[2], LINES[2]], '收着的时候从小点开');
  assert.deepEqual(press(third), [null]);
  assert.deepEqual([w.top, w.moves], [top, moves]);
});

test('从卡片进来加减：Esc 等于完成，同一份话；没完成就收着卡片，让出来的那一截归零', async (t) => {
  const w = await started(t, { touch: true, width: 390 });
  w.gather('两天一夜');
  w.say();
  const { id } = w.now().open;
  w.now().writeWords(id, '写到一半');
  w.picks.begin();
  w.flush();
  assert.deepEqual([w.near(), w.room, w.remarks.layout.getState().quote], [null, 0, null]);
  w.tap(1);
  assert.equal(w.picks.escape(), true);
  w.flush();
  assert.deepEqual([w.now().adding, w.now().open.id, w.now().open.text, w.openWords(), w.near()], [false, id, '写到一半', ['两天一夜', LINES[1]], LINES[1]]);
});

test('iPhone：选着就有「加上」，拖着时也不收；没点它直接点说一句也加上；点别处是不要了', async (t) => {
  const w = await started(t, { touch: true });
  const acts = () => w.picks.many.acts([]).map((one) => one.label);
  let drawn = 0;
  w.gather('两天一夜');
  w.remarks.onActs(() => { drawn += 1; });
  w.chosen = w.range('自己带水');
  w.remarks.offer(w.chosen);
  assert.deepEqual([acts(), drawn], [['加上'], 1], '一选着就有，不等');
  for (const words of ['自己带水。', '自己带', '自己带水']) {
    w.remarks.offer(w.chosen = w.range(words));
    assert.deepEqual(acts(), ['加上']);
  }
  assert.equal(drawn, 1, '拖着的时候底下那一条不重画');
  w.picks.many.acts([])[0].run();
  assert.deepEqual([w.chosenWords(), acts(), w.chosen], [['两天一夜', '自己带水'], [], null]);
  w.chosen = w.range('周六');
  w.remarks.offer(w.chosen);
  w.say();
  assert.deepEqual(w.openWords(), ['两天一夜', '自己带水', '周六']);
  w.picks.begin();
  w.remarks.offer(w.chosen = w.range('有热水'));
  assert.equal(w.remarks.putDown(), true, '这一下只是放下它');
  w.remarks.offer(w.chosen = null);
  w.picks.done();
  assert.equal(w.openWords().length, 3, '点了别处就不算');
});

test('手上那一颗照按下去那一刻的选区办：画的时候写着「加上」，拖到已经在列里的那段上就是去掉', async (t) => {
  const w = await started(t, { touch: true });
  w.gather('两天一夜');
  w.remarks.offer(w.range('自己带水'));
  const [act] = w.picks.many.acts([]);
  w.remarks.offer(w.range('两天一夜'));
  assert.deepEqual(w.picks.many.acts([]).map((one) => one.label), ['去掉']);
  act.run();
  assert.deepEqual(w.chosenWords(), []);
});

test('手指选着的还没加上，正文动了：跟着挪；挪没了就当没选', async (t) => {
  const w = await started(t, { touch: true });
  const acts = () => w.picks.many.acts([]).map((one) => one.label);
  w.gather('两天一夜');
  w.remarks.offer(w.range('有热水'));
  w.write(`前面另加一行。\n${w.file}`);
  w.remarks.offer(null); // 预览重画，浏览器把蓝的收走了
  assert.deepEqual(acts(), ['加上']);
  w.write(`再加一行。\n${w.file}`);
  w.say();
  assert.deepEqual(w.openWords(), ['两天一夜', '有热水']);
  w.picks.begin();
  w.remarks.offer(w.range('满了为止'));
  w.write(`又一行。\n${w.file}`);
  w.picks.done();
  assert.deepEqual(w.openWords(), ['两天一夜', '有热水', '满了为止'], '直接按完成，也算选着的');
  w.picks.begin();
  w.remarks.offer(w.range('自己带水'));
  w.write(w.file.replace('自己带水', ''));
  assert.deepEqual(acts(), [], '那几个字没了');
  w.picks.done();
  assert.equal(w.openWords().length, 3);
});

test('Mac 上键盘选的字照旧：停住才出「加上」，正文动了从头等，挪没了就没有', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const w = await started(t);
  const acts = () => w.picks.many.acts([]).map((one) => one.label);
  w.gather('两天一夜');
  w.remarks.offer(w.range('有热水'));
  assert.deepEqual(acts(), [], '刚选着，还没有');
  w.write(`前面另加一行。\n${w.file}`);
  t.mock.timers.tick(400);
  assert.deepEqual(acts(), ['加上'], '挪了以后照样等它停够');
  w.remarks.offer(w.range('雨改期'));
  assert.deepEqual(acts(), [], '换了一段，从头等');
  w.write(w.file.replace('雨改期', ''));
  t.mock.timers.tick(400);
  assert.deepEqual(acts(), []);
});

test('正文动过、蓝的没了，再点别处就是不要了，那一下不另外加一处', async (t) => {
  const w = await started(t, { touch: true });
  w.gather('两天一夜');
  w.remarks.offer(w.range('有热水'));
  w.write(`前面另加一行。\n${w.file}`);
  w.remarks.offer(null);
  assert.equal(w.remarks.putDown(), true, '这一下只是放下它');
  w.say();
  assert.deepEqual(w.openWords(), ['两天一夜']);
});

test('一模一样的再选一次就是去掉：拖着选、手指选都算；按说一句、完成时还选着的只加不减', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const w = await started(t, { touch: true });
  const acts = () => w.picks.many.acts([]);
  const hold = (words) => { w.remarks.offer(w.range(words)); t.mock.timers.tick(400); };
  w.gather('两天一夜');
  w.more('有热水');
  w.more('第四段说有热水');
  assert.deepEqual(w.chosenWords(), ['两天一夜', '有热水', '第四段说有热水'], '包含着的各算各的');
  w.more('有热水');
  assert.deepEqual(w.chosenWords(), ['两天一夜', '第四段说有热水']);
  hold('两天一夜');
  assert.deepEqual(acts().map((one) => one.label), ['去掉']);
  acts()[0].run();
  assert.deepEqual([w.chosenWords(), acts()], [['第四段说有热水'], []]);
  hold('两天一夜');
  assert.deepEqual(acts().map((one) => one.label), ['加上']);
  acts()[0].run();
  hold('两天一夜');
  w.say();
  assert.deepEqual(w.openWords(), ['第四段说有热水', '两天一夜'], '还选着已有的那段：说一句不少一处');
  w.picks.begin();
  hold('两天一夜');
  w.picks.done();
  assert.equal(w.openWords().length, 2, '完成也一样');
});

test('贴着的那一处没了：留下了的去还在的第一处，还写着的去眼前最后加上的', async (t) => {
  for (const [keeps, to] of [[false, LINES[2]], [true, LINES[1]]]) {
    const w = await started(t);
    w.gather(LINES[0]);
    for (const n of [1, 2]) w.tap(n);
    w.say();
    const { id, places } = w.now().open;
    w.now().writeWords(id, '改');
    w.remarks.comments.adapter.reveal(places[0].anchor);
    w.flush();
    if (keeps) await w.remarks.comments.create(w.now().draft, '改', { draft: id });
    assert.equal(w.near(), LINES[0]);
    w.write(DOC.replace(`${LINES[0]}\n`, ''));
    assert.equal(w.near(), to, keeps ? '留下了' : '还写着');
    if (keeps) assert.equal(w.words(w.now().threads[0].places[0].anchor), LINES[1]);
  }
});

test('话留下了那一下不重挑：头一处不在眼前，卡片不动、画面不滚', async (t) => {
  const w = await started(t);
  w.gather('两天一夜');
  w.top = (LAST_LINE - 5) * ROW;
  w.tap(LAST_LINE);
  w.tap(LAST_LINE - 1);
  w.say();
  const [{ top }, { id }] = [w, w.now().open];
  const was = w.near();
  w.now().writeWords(id, '改');
  await w.remarks.comments.create(w.now().draft, '改', { draft: id });
  assert.deepEqual([w.now().active, w.near(), w.top], ['t1', was, top]);
  // 这以后它没了，才去还在的第一处：那一处远在上面，也不滚过去
  w.write(w.file.replace(LAST, ''));
  assert.deepEqual([w.near(), w.top], ['两天一夜', top]);
});

test('别人改了字：选着的、写着的都跟着；被删的那处存下以后去掉，说一声；剪下来还没贴回去的不算', async (t) => {
  const w = await started(t);
  w.gather('两天一夜');
  w.tap(1);
  w.tap(2);
  w.say();
  w.now().writeWords(w.now().open.id, '写');
  const whole = w.file;
  w.write(w.file.replace(`${LINES[2]}\n`, ''), { byPerson: true, hold: true });
  assert.equal(w.now().open.places.length, 3);
  w.write(whole, { byPerson: true });
  assert.deepEqual([w.openWords(), w.said], [['两天一夜', LINES[1], LINES[2]], []]);
  w.write(`新的开头\n${w.file.replace(LINES[1], '第二段说自己带水和杯子。')}`);
  assert.deepEqual(w.openWords(), ['两天一夜', '第二段说自己带水和杯子。', LINES[2]]);
  w.write(w.file.replace(`${LINES[2]}\n`, ''));
  assert.deepEqual([w.openWords(), w.said, w.near()], [['两天一夜', '第二段说自己带水和杯子。'], ['有 1 处已经没了'], '第二段说自己带水和杯子。']);
});

test('一样的话有几句，说着的那句被别人改了：重开以后还是那一句，不认到隔壁；重开时才找来的不写死，再开一次照原来的锚找', async (t) => {
  const lines = ['有热水。', '自己带水。', ...Array(4).fill('报名要早。'), '自己带水。', '报名要早。', '带上睡袋。', '报名要早。', '自己带水。', '报名要早。', '有热水。'];
  const textOf = (all) => `${all.join('\n\n')}\n`;
  const at = 7;
  const changed = textOf(lines.with(at, '报名要早，改过。'));
  const begin = async () => {
    const w = await docPicks(t, { text: textOf(lines) });
    w.gather('报名要早。', 4);
    w.tap(16);
    w.say();
    w.now().writeWords(w.now().open.id, '写了一半');
    return w;
  };
  const again = (w, text) => (w.stop(), docPicks(t, { text, scope: w.scope }));
  const said = (w) => w.now().drafts[0].places.map((one) => w.words(one.anchor));
  const w = await begin();
  w.write(changed);
  assert.deepEqual(said(w), ['报名要早，改过。', '带上睡袋。']);
  const next = await again(w, w.file);
  assert.deepEqual(said(next), ['报名要早，改过。', '带上睡袋。']);
  assert.equal(next.pins()[0].top, at * 2 * ROW, '标记在原来那一行');

  // 关着的时候改的：这一页没跟过，存着的锚不动。
  const other = await begin();
  const kept = other.now().drafts[0].anchor;
  const found = await again(other, changed);
  found.write(`开头。\n\n${changed}`);
  found.now().writeWords(found.now().drafts[0].id, '接着写');
  assert.equal((await again(found, found.file)).now().drafts[0].anchor, kept);
});

test('预览还没重画时不照旧画面量：卡片、标记留在原处，画完才一起跟过去、底色重新标', async (t) => {
  const w = await started(t);
  w.gather('两天一夜');
  w.tap(1);
  w.tap(3);
  w.say();
  w.now().writeWords(w.now().open.id, '写');
  const layout = () => { const { quote, place, pins } = w.remarks.layout.getState(); return JSON.stringify([quote, place, pins.map((one) => one.top)]); };
  w.flush();
  const before = layout();
  // 贴着的那处没了，第一段后面还多了很长的一行：照旧画面量，第二段像是到了眼前看不见的地方。
  w.write(w.file.replace(`${LINES[3]}\n`, '').replace(`${LINES[0]}\n`, `${LINES[0]}\n${'长'.repeat(500)}\n`), { late: true });
  assert.deepEqual([layout(), w.openWords()], [before, ['两天一夜', LINES[1]]]);
  w.lights = [[], null]; // 重画换掉了标着的那几块
  w.redraw();
  assert.deepEqual([w.near(), w.lights, w.remarks.layout.getState().quote.top, w.moves], [LINES[1], [['两天一夜', LINES[1]], LINES[1]], 2 * ROW, 0]);
  // 只说一处的也一样；画之前打开的，画完再滚过去。
  w.remarks.dismiss();
  w.gather(LAST);
  w.say();
  w.now().writeWords(w.now().open.id, '写');
  w.remarks.dismiss();
  w.top = 0;
  w.write(`零\n${w.file}`, { late: true });
  w.now().openDraft(w.now().drafts.find((one) => one.places.length === 1).id);
  w.flush();
  assert.equal(w.top, 0);
  w.redraw();
  assert.deepEqual([w.near(), w.lights[0]], [LAST, [LAST]]);
  assert.ok(w.top > 0, '画完滚过去了');
});

test('留下以后：头一处没了、别处还在，完整的标记换到还在的第一处；全没了才说没了；标题说现在的字', async (t) => {
  const w = await started(t);
  w.gather('两天一夜');
  w.tap(1);
  w.say();
  w.now().writeWords(w.now().open.id, '改');
  await w.remarks.comments.create(w.now().draft, '改', { draft: w.now().open.id });
  w.remarks.dismiss();
  const [thread] = w.now().threads;
  const title = () => w.remarks.comments.adapter.useTitles()(thread);
  assert.equal(title(), '「两天一夜」 等 2 处');
  w.write(w.file.replace(`${LINES[0]}\n`, ''));
  assert.deepEqual([w.pins().map((one) => [one.id, one.spare]), w.remarks.detached(thread), w.remarks.note(thread)], [[['t1:1', false]], false, null]);
  assert.equal(w.remarks.comments.adapter.useSaidNote(thread), null, '不说整条没了');
  w.write(w.file.replace(`${LINES[1]}\n`, ''));
  assert.deepEqual([w.pins(), w.remarks.detached(thread)], [[], true]);
});

test('贴着的那处露着大半就不滚；记下的时候人已经滚到别处，还贴着原来那处，不重挑', async (t) => {
  const w = await started(t);
  w.gather('两天一夜');
  w.tap(1);
  w.top = ROW + ROW / 2 - 4;
  w.say();
  assert.deepEqual([w.near(), w.top], [LINES[1], ROW + ROW / 2 - 4], '上半截在外面，也不为它滚');
  w.remarks.dismiss();
  w.gather('两天一夜');
  w.top = (LAST_LINE - 5) * ROW;
  w.tap(LAST_LINE);
  w.say();
  const { id } = w.now().open;
  w.now().writeWords(id, '改');
  w.top = 0;
  await w.remarks.comments.create(w.now().draft, '改', { draft: id });
  assert.deepEqual([w.now().active, w.near()], ['t1', LAST]);
});

test('iPhone：贴着的那处被去掉，换到眼前没有的一处，键盘、卡片高矮再变也不滚', async (t) => {
  const w = await started(t, { touch: true, width: 390 });
  w.gather('两天一夜');
  w.tap(1);
  w.top = (LAST_LINE - 5) * ROW;
  w.tap(LAST_LINE);
  w.say();
  w.remarks.sized(120);
  w.flush();
  const { top } = w;
  w.picks.drop(w.now().open.places[2].id);
  for (const height of [100, 180]) {
    w.remarks.sized(height);
    w.flush();
  }
  assert.deepEqual([w.near(), w.top], [LINES[1], top]);
});

test('等模块收下的时候前面插了字：几处都按交的这一刻认位置', async (t) => {
  const w = await started(t);
  let answer;
  w.answers = new Promise((done) => { answer = done; });
  w.gather('两天一夜');
  w.tap(1);
  w.say();
  const { id } = w.now().open;
  w.now().writeWords(id, '改');
  const going = w.remarks.comments.create(w.now().draft, '改', { draft: id });
  await tick();
  w.write(`新的开头\n${w.file}`, { byPerson: true });
  answer(true);
  await going;
  const [{ anchor, places }] = w.side.threads;
  assert.deepEqual([anchor, places[0].anchor].map(w.row), [1, 2]);
});

test('等模块收下的时候去掉了头一处：还是认得这份话，照交；收起来了就不交', async (t) => {
  const w = await started(t);
  let answer;
  w.answers = new Promise((done) => { answer = done; });
  w.gather('两天一夜');
  w.tap(1);
  w.tap(2);
  w.say();
  const { id } = w.now().open;
  w.now().writeWords(id, '改');
  const going = w.remarks.comments.create(w.now().draft, '改', { draft: id });
  await tick();
  w.picks.drop(w.now().open.places[0].id);
  await tick();
  answer(true);
  assert.equal(await going, true);
  assert.equal(w.side.threads.length, 1);
  assert.deepEqual(w.openWords(), LINES.slice(1, 3), '又改过的那份话留着');
  w.answers = new Promise(() => {});
  const again = w.remarks.comments.create(w.now().draft, '改', { draft: id });
  await tick();
  w.remarks.dismiss();
  assert.equal(await again, false);
  assert.equal(w.side.threads.length, 1);
});

/**
 * 随机：有几行一模一样的字。每一处另外照「第几行」记一份账（文件怎么改由这里定，行挪到哪、删没删都知道），
 * 编辑器说的位置要和账对得上；写的字一个不丢；交出去的就是眼前的几处；没人叫它滚就一点不滚。
 */
async function walk(t, seed, steps = 60) {
  const { int, pick } = random(seed);
  let made = 0;
  const line = () => ({ key: (made += 1), words: pick(['报名要早。', '报名要早。', '自己带水。', '有热水。', '带上睡袋。']) });
  let lines = Array.from({ length: 12 }, line);
  const textOf = (list) => list.map((one) => `${one.words}\n`).join('\n');
  let side = moduleSide();
  let w = await docPicks(t, { text: textOf(lines), side });
  /** 每一处说的是哪一行（按 `Place.id`）。 */
  const book = new Map();
  let texts = new Map();
  const seen = { file: 0, several: 0, sent: 0, sentSeveral: 0, twoDrafts: 0, dropped: 0, reload: 0, gone: 0, stay: 0, placed: 0, shelved: 0, late: 0, back: 0 };
  const rowOf = (key) => lines.findIndex((one) => one.key === key) * 2;
  const keyAt = (row) => lines[row / 2].key;
  const held = () => { const { drafts, open, chosen } = w.now(); return [...chosen, ...[...drafts, ...(open ? [open] : [])].flatMap((one) => one.places)]; };
  /** 人加上的：这一刻在哪一行就记哪一行。 */
  const learn = () => { for (const [id, row] of w.rows()) if (!book.has(id)) book.set(id, keyAt(row)); };
  /** 编辑器说过没了的几处。 */
  const lost = new Set();
  /** 这一处的原话，连锚里记着的前后文，正好在这一行。 */
  const exact = (id, row) => { const { anchor } = held().find((one) => one.id === id); const from = w.file.split('\n').slice(0, row).join('\n').length + (row ? 1 : 0); return tools.near(w.file, anchor, from)?.from === from; };
  const check = (what) => {
    const label = `种子 ${seed}：${what}`;
    const now = w.now();
    const rows = w.rows();
    for (const one of held()) if (w.picks.many.gone(one.anchor)) lost.add(one.id);
    // 搁着的那几份画面上没有，照它现在的锚认；字刚被别人换掉的说不出在哪，跳过。
    const shelved = held().filter((one) => !rows.has(one.id)).map((one) => [one.id, w.row(w.picks.many.now(one.anchor))]).filter(([, row]) => row !== null);
    for (const [id, row] of [...rows, ...shelved]) if (book.has(id) && rowOf(book.get(id)) >= 0) {
      const [a, b] = [row, rowOf(book.get(id))].sort((one, other) => one - other);
      // 挨着的几行一模一样，添掉、删掉的是哪一行，谁也看不出来：认到哪一行都算对，照它的记。
      if (a !== b && lines.slice(a / 2, b / 2 + 1).every((one) => one.words === lines[a / 2].words)) book.set(id, keyAt(row));
      // 那一行已经被改了，或几行一样的删掉一行、当成是它没了；别处又有一句连前后文都一字不差的原话：当它就是原话，认过去。
      else if ((lost.has(id) || lines[rowOf(book.get(id)) / 2].words.endsWith('，改过。')) && exact(id, row)) { book.set(id, keyAt(row)); seen.back += 1; }
      else assert.equal(row, rowOf(book.get(id)), `${label}：跟到的位置`);
      seen[rows.has(id) ? 'placed' : 'shelved'] += 1;
    }
    for (const draft of now.drafts) assert.equal(draft.text, texts.get(draft.id), `${label}：写的字`);
    assert.equal(now.drafts.length, [...texts.values()].filter(Boolean).length, `${label}：话没有少`);
    if (!now.adding) assert.equal(now.chosen.length, 0, `${label}：不在加减，手上没有选着的`);
    const places = now.open?.places ?? now.chosen;
    assert.equal(new Set(rows.values()).size, rows.size, `${label}：没有两处一样的`);
    assert.ok(places.length <= 12);
    if (now.open && !now.adding) assert.ok(w.near() !== null, `${label}：卡片贴着其中一处`);
    if (places.length > 1) seen.several += 1;
    if (now.drafts.length > 1) seen.twoDrafts += 1;
  };
  for (let n = 0; n < steps; n += 1) {
    const now = w.now();
    const what = pick(['gather', 'gather', 'tap', 'tap', 'tap', 'tap', 'more', 'say', 'say', 'done', 'cancel', 'type', 'type', 'drop', 'card', 'esc', 'file', 'file', 'file', 'mark', 'mark', 'send', 'send', 'send', 'reload', 'scroll', 'grow']);
    if (now.open && !now.adding && !now.open.text && int(2)) { texts.set(now.open.id, `第 ${n} 句`); now.writeWords(now.open.id, `第 ${n} 句`); }
    const row = () => { const one = pick(lines); const from = textOf(lines.slice(0, lines.indexOf(one))).length + (lines.indexOf(one) ? 1 : 0); return { line: lines.indexOf(one) * 2, range: { from, to: from + one.words.length } }; };
    const before = { top: w.top, near: now.open?.places.length > 1 && !now.adding ? w.near() : null, moves: w.moves };
    if (what === 'gather' && !now.open && !now.adding && !now.active) { w.remarks.gather(row().range); w.flush(); }
    if (what === 'tap' && now.adding) w.tap(row().line);
    if (what === 'more' && now.adding) { w.remarks.pickMore(row().range); w.flush(); }
    if (what === 'say' && now.adding) w.say();
    if (what === 'done' && now.adding && now.open) w.picks.done();
    if (what === 'cancel' && now.adding) w.picks.cancel();
    if (what === 'type' && now.open && !now.adding) { const text = `第 ${n} 句`; texts.set(now.open.id, text); now.writeWords(now.open.id, text); }
    if (what === 'drop' && now.open?.places.length > 1) { w.picks.drop(pick(now.open.places).id); seen.dropped += 1; }
    if (what === 'card' && now.open && !now.adding) w.picks.begin();
    if (what === 'esc') w.picks.escape() || w.remarks.dismiss();
    if (what === 'scroll') w.top = int(12) * ROW;
    if (what === 'grow') w.remarks.sized(40 + int(200));
    w.flush();
    if (['type', 'drop', 'grow'].includes(what) && before.near !== null) { assert.equal(w.top, before.top, `种子 ${seed}：${what} 时画面动了`); seen.stay += 1; }
    if (what === 'mark' && !now.adding) { const all = w.pins().filter((each) => each.of.startsWith('draft:')); const one = all.length > 0 && pick(all); if (one) w.remarks.press(one); }
    if (what === 'file') {
      learn();
      const at = int(lines.length);
      const turn = int(4);
      if (turn === 0 && lines.length > 5) lines = lines.toSpliced(at, 1);
      else if (turn === 1) lines = lines.with(at, { key: lines[at].key, words: `${lines[at].words.slice(0, -1)}，改过。` });
      else lines = lines.toSpliced(at, 0, line());
      const had = held().length;
      const late = int(3) === 0;
      w.write(textOf(lines), { late });
      if (late) { w.redraw(); seen.late += 1; }
      if (held().length < had) seen.gone += 1;
      seen.file += 1;
    }
    if (what === 'send' && now.open?.text && !now.adding) {
      const { id, places, text, anchor } = now.open;
      side.deaf = int(4) === 0;
      const had = side.threads.length;
      const rows = [...w.rows().values()];
      await w.remarks.comments.create(anchor, text, { draft: id });
      const got = side.threads[had]; // 没有：上一回其实到了，认成同一句
      if (side.deaf) side.deaf = false;
      else {
        if (got) {
          // 字刚被别人改过、模块还没说到的，锚照原来的交，由模块照版本记录推：这里对不了，跳过。
          const sent = [got.anchor, ...(got.places ?? []).map((one) => one.anchor)].map(w.row);
          assert.deepEqual([sent.length, got.messages[0].text], [places.length, text]);
          if (rows.length === sent.length) assert.deepEqual(sent.map((one, n) => one ?? rows[n]), rows, `种子 ${seed}：交出去的几处`);
        }
        else assert.ok(side.threads.some((one) => one.messages[0].text === text), `种子 ${seed}：上一回到了的那条在`);
        texts.delete(id);
        seen.sent += 1;
        if (places.length > 1) seen.sentSeveral += 1;
      }
      w.remarks.dismiss();
      side.threads.length = 0; // 留下的由 many-places 那边管；这里不让它们认账
      w.store.setState({ threads: [] });
    }
    if (what === 'reload' && int(4) === 0) {
      const kept = w.now().drafts.map((one) => [one.text, one.places.map((each) => w.words(each.anchor))]);
      const keys = w.now().drafts.map((one) => one.places.map((each) => book.get(each.id)));
      w.stop();
      side = moduleSide();
      w = await docPicks(t, { text: w.file, side, scope: w.scope });
      assert.deepEqual(w.now().drafts.map((one) => [one.text, one.places.map((each) => w.words(each.anchor))]), kept, `种子 ${seed}：重开以后写的字、说的几处`);
      texts = new Map(w.now().drafts.map((one) => [one.id, one.text]));
      book.clear();
      w.now().drafts.forEach((one, n) => one.places.forEach((each, k) => { if (keys[n][k] !== undefined) book.set(each.id, keys[n][k]); }));
      seen.reload += 1;
    }
    for (const id of [...texts.keys()]) if (!w.now().drafts.some((one) => one.id === id)) assert.equal(texts.get(id), '', `种子 ${seed}：${what} 以后少了一份话`);
    w.flush();
    check(what);
    learn();
  }
  w.stop();
  return seen;
}

test('随机：加、减、去掉头一处、别人改字、两份话来回、交出没听到回音、重开', { timeout: 180_000 }, async (t) => {
  const total = {};
  const [first, rounds] = [Number(process.env.SEED ?? 1), Number(process.env.ROUNDS ?? 150)];
  for (let seed = first; seed < first + rounds; seed += 1) for (const [key, count] of Object.entries(await walk(t, seed))) total[key] = (total[key] ?? 0) + count;
  for (const [key, count] of Object.entries(total)) assert.ok(count > 10 || key === 'back', `${key} 只碰到 ${count} 次`);
  if (process.env.SHOW) console.log(total);
});

test('两条批注头一处相同：开着一条时从列表打开另一条，照另一条的去', async (t) => {
  const w = await started(t);
  // 第二条是 甲→丙→乙：也说着第一条的乙，画面不能因为刚才停在那儿就留在那儿。
  for (const [lines, words] of [[[1], '甲和乙'], [[2, 1], '甲和丙乙']]) {
    w.gather('两天一夜');
    for (const line of lines) w.tap(line);
    w.say();
    w.now().writeWords(w.now().open.id, words);
    await w.remarks.comments.create(w.now().draft, words, { draft: w.now().open.id });
    w.remarks.dismiss();
  }
  w.flush();
  const [first, second] = w.now().threads;
  /** 两次点列表之间隔一拍：打开时记下的东西要先放掉。 */
  const openFromList = async (thread) => { await tick(); w.top = (LAST_LINE - 5) * ROW; w.remarks.comments.reveal(thread); w.flush(); return [w.now().active, w.near(), w.top <= 3 * ROW]; };
  assert.deepEqual(await openFromList(first), [first.id, '两天一夜', true]);
  assert.deepEqual(await openFromList(second), [second.id, '两天一夜', true], '头一处还在：去第二条的头一处');
  assert.deepEqual(await openFromList(first), [first.id, '两天一夜', true]);
  w.write(DOC.replace(`${LINES[0]}\n`, ''));
  assert.deepEqual(await openFromList(second), [second.id, LINES[2], true], '头一处没了：去第二条自己还在的第一处');
  assert.deepEqual(await openFromList(first), [first.id, LINES[1], true]);
});
