// 网页的一句话说着几处（html-editor 的 remarks.ts、pointing.ts）：框一片、⇧ 点、加减、走圈、卡片贴着谁、文件变了跟着走。
// 共用的加减规矩在 comment-many.test.mjs；这里管网页接得对不对。
import assert from 'node:assert/strict';
import test from 'node:test';
import { pageTools } from '../plugin/view/host/capabilities/page-comments.mjs';
import { htmlPicks, moduleSide, tick } from './support/html-picks.mjs';
import { random } from './support/random.mjs';

/** 两层：每张卡片一个 section，里面一行字。`dup` 张卡片的字一模一样。 */
const cards = (words) => `<!doctype html><html><body>${words.map((one) => `<section><p>${one}</p></section>`).join('')}</body></html>`;
const WORDS = ['两天一夜', '自己带水', '周六出发', '有热水', '满了为止', '下雨改期', '炉子公用', '带上睡袋'];
const nth = (w, k) => w.elements().filter((one) => one.tag === 'p')[k].n;
const at = (w, anchors) => anchors.map((anchor) => w.elements()[w.at(anchor)]?.words ?? null);
const chosen = (w) => at(w, w.now().chosen.map((one) => one.anchor));
const open = (w) => w.now().open && at(w, w.now().open.places.map((one) => one.anchor));
const picked = (w) => { const { picked: one } = w.pointing.get(); return one && at(w, [one.anchor])[0]; };
const near = (w) => { const { place } = w.remarks.spot.get(); const all = [...w.now().chosen, ...(w.now().open?.places ?? []), ...w.now().threads.flatMap((one) => w.remarks.comments.placesOf(one))]; return at(w, all.filter((one) => one.id === place).map((one) => one.anchor))[0] ?? null; };
async function started(t, own = {}) {
  const w = await htmlPicks(t, { text: cards(WORDS), ...own });
  w.pointing.point(true);
  return w;
}

test('框一片：停在几处选着，条贴着离松手最近的那处；再点一样换成它，框到空的全放掉', async (t) => {
  const w = await started(t);
  w.area([nth(w, 0), nth(w, 1), nth(w, 2)], 1);
  w.measure();
  assert.deepEqual([chosen(w), picked(w), near(w), w.now().open], [WORDS.slice(0, 3), null, WORDS[1], null]);
  assert.deepEqual(w.marks('picks').map((one) => one.tone), ['held', 'held near', 'held'], '贴着的那一处归 spot 描，这里只交给框里认、不画');
  w.tap(nth(w, 4));
  assert.deepEqual([chosen(w), picked(w)], [[], WORDS[4]]);
  w.area([nth(w, 0), nth(w, 1)]);
  w.area([]);
  assert.deepEqual([chosen(w), picked(w)], [[], null]);
  w.area([nth(w, 3)]);
  assert.deepEqual([chosen(w), picked(w)], [[], WORDS[3]], '只框到一样，就是选中一处');
});

test('贴着的那处滚出去了，换看得见的最后一处；都看不见就收着', async (t) => {
  const w = await started(t);
  w.area([nth(w, 0), nth(w, 1), nth(w, 7)], 2);
  w.measure();
  assert.equal(near(w), WORDS[1], '最后一处在画面外面');
  w.top = 600;
  w.measure();
  assert.equal(near(w), WORDS[7]);
});

test('没在加减时，框里说点到了选着的一处（按着 ⇧）：去掉它；剩一处就是平常选中，再去掉就没有了；写着的、开着的不归这里去', async (t) => {
  const w = await started(t);
  w.area([nth(w, 0), nth(w, 1), nth(w, 2)], 1);
  w.measure();
  const press = (words) => { const { anchor, id } = w.now().chosen.find((one) => at(w, [one.anchor])[0] === words); assert.ok(anchor); w.tap(nth(w, WORDS.indexOf(words)), { add: true, on: [id] }); w.measure(); };
  press(WORDS[1]);
  assert.deepEqual([chosen(w), picked(w), near(w)], [[WORDS[0], WORDS[2]], null, WORDS[2]], '贴着条的那一处也去得掉，条换到别处');
  press(WORDS[0]);
  assert.deepEqual([chosen(w), picked(w)], [[], WORDS[2]]);
  const only = w.marks('picks');
  assert.deepEqual(only.map((one) => [one.tone, one.at.n]), [['held near only', nth(w, 2)]], '只选中一处的也交给框里认，从它的字上拖是选字');
  w.tap(nth(w, 2), { add: true, on: [only[0].id] });
  assert.deepEqual([picked(w), w.marks('picks'), w.pointing.get().on], [null, [], true]);
  w.area([nth(w, 0), nth(w, 1)]);
  w.picks.say();
  w.measure();
  assert.deepEqual(w.marks('picks').map((one) => one.tone), ['pick'], '说着的几处：贴着的那处照旧不交');
});

test('框里的圈撤得晚一拍：点到的那一号已经不在手上了，就是点了这一处；认不到别的一处头上', async (t) => {
  const w = await started(t);
  const id = (words) => w.picks.places().find(({ anchor }) => at(w, [anchor])[0] === words)?.id;
  // 按着 ⇧
  w.area([nth(w, 0), nth(w, 1), nth(w, 2)]);
  const old = id(WORDS[1]);
  w.tap(nth(w, 1), { add: true, on: [old] });
  assert.deepEqual(chosen(w), [WORDS[0], WORDS[2]]);
  w.tap(nth(w, 1), { add: true, on: [old] });
  assert.deepEqual(chosen(w), [WORDS[0], WORDS[2], WORDS[1]], '马上再点原处：加回来');
  w.tap(nth(w, 1), { add: true, on: [old] });
  assert.deepEqual(chosen(w), [WORDS[0], WORDS[2]], '圈还是老的那一号：照旧去得掉');
  // 只选中一处
  w.tap(nth(w, 3));
  const [{ id: only }] = w.marks('picks');
  w.tap(nth(w, 3), { add: true, on: [only] });
  assert.equal(picked(w), null);
  w.tap(nth(w, 3), { add: true, on: [only] });
  assert.equal(picked(w), WORDS[3]);
  w.tap(nth(w, 4));
  w.tap(nth(w, 3), { add: true, on: [only] });
  assert.deepEqual(chosen(w), [WORDS[4], WORDS[3]], '换了一处以后，点在旧的那一圈里不会去掉新的');
  // 多选
  w.remarks.gather();
  const gone = id(WORDS[4]);
  w.tap(nth(w, 4), { on: [gone] });
  w.tap(nth(w, 4), { on: [gone] });
  assert.deepEqual(chosen(w), [WORDS[3], WORDS[4]]);
  // 叠着的两圈：里头那一处不在手上了，轮到外面那一处；都不在了才是点了这一处
  const outer = nth(w, 5) - 1;
  w.tap(nth(w, 5));
  w.tap(outer);
  const both = w.picks.places().slice(-2).map((one) => one.id);
  assert.equal(chosen(w).length, 4);
  for (const left of [3, 2, 3]) {
    w.tap(nth(w, 5), { on: both });
    assert.equal(chosen(w).length, left);
  }
  assert.equal(chosen(w).at(-1), WORDS[5]);
});

test('框到太多：手上不变，说一声', async (t) => {
  const many = Array.from({ length: 20 }, (_, n) => `第 ${n + 1} 条`);
  const w = await started(t, { text: cards(many) });
  w.area([nth(w, 0), nth(w, 1)]);
  w.area(many.map((_, n) => nth(w, n)));
  assert.deepEqual([chosen(w), w.said], [many.slice(0, 2), ['框到 20 处，一次最多 12 处']]);
  w.tap(nth(w, 5));
  w.area(many.map((_, n) => nth(w, n)), 0, { add: true });
  assert.deepEqual([chosen(w), picked(w)], [[], many[5]], '平常选着的一处也还在');
});

test('按着 ⇧：点是加上或去掉，拖是只加不减；剩一处回到平常选着', async (t) => {
  const w = await started(t);
  w.tap(nth(w, 0));
  w.tap(nth(w, 1), { add: true });
  assert.deepEqual([chosen(w), picked(w)], [WORDS.slice(0, 2), null]);
  w.area([nth(w, 1), nth(w, 2)], 0, { add: true });
  assert.deepEqual(chosen(w), WORDS.slice(0, 3));
  w.tap(nth(w, 0), { add: true });
  w.tap(nth(w, 1), { add: true });
  assert.deepEqual([chosen(w), picked(w)], [[], WORDS[2]]);
});

test('再指一处：从选着的那处接着加；大一圈管刚加上的；取消全放掉', async (t) => {
  const w = await started(t);
  w.tap(nth(w, 0));
  assert.equal(w.remarks.more(), true);
  w.remarks.gather();
  assert.deepEqual([w.now().adding, chosen(w)], [true, [WORDS[0]]]);
  w.tap(nth(w, 1));
  assert.deepEqual(chosen(w), WORDS.slice(0, 2));
  assert.deepEqual(w.marks('picks').map((one) => one.tone), ['multi', 'multi fresh']);
  w.pointing.step(1);
  await tick();
  assert.deepEqual(w.now().chosen.map((one) => w.elements()[w.at(one.anchor)].tag), ['p', 'section'], '只有刚加上的换了');
  await w.pointing.step(1);
  assert.deepEqual(w.now().chosen.map((one) => w.elements()[w.at(one.anchor)].tag), ['p', 'section'], '走不到整页');
  assert.deepEqual(w.picks.many.acts([]).map((one) => one.label), ['小一圈']);
  await w.pointing.step(-1);
  assert.deepEqual(chosen(w), WORDS.slice(0, 2));
  w.tap(nth(w, 1));
  assert.deepEqual([chosen(w), w.picks.many.acts([])], [[WORDS[0]], []]);
  w.picks.cancel();
  assert.deepEqual([w.now().adding, chosen(w), picked(w), w.pointing.get().on], [false, [], null, true]);
});

test('走到的那一圈已经在列里：接着往外走，不会按了没反应', async (t) => {
  const text = '<!doctype html><html><body><main><section><p>两天一夜</p></section></main></body></html>';
  const w = await started(t, { text });
  const [section, p] = ['section', 'p'].map((tag) => w.elements().find((one) => one.tag === tag).n);
  w.tap(section);
  w.remarks.gather();
  w.tap(p);
  await w.pointing.step(1);
  await tick();
  await tick();
  assert.deepEqual(w.now().chosen.map((one) => w.elements()[w.at(one.anchor)].tag), ['section', 'main']);
});

test('整个网页不和别的一起说', async (t) => {
  const w = await started(t);
  w.tap(nth(w, 0));
  await w.pointing.step(1);
  await w.pointing.step(1);
  assert.equal(w.elements()[w.at(w.pointing.get().picked.anchor)].tag, 'body');
  assert.equal(w.remarks.more(), false);
});

test('页面底色上的一个点不是整个网页：能接着加，也能从它接着加', async (t) => {
  const w = await started(t);
  const { n } = w.elements().find((one) => one.tag === 'body');
  const ground = (at) => ({ at: { n, tag: 'body', words: '', empty: true, spot: [at, 0.5], size: [800, 600], wide: 800, rect: { x: 0, y: 0, width: 800, height: 600 } } });
  w.tap(nth(w, 0));
  w.remarks.gather();
  w.tap(n, ground(0.1));
  assert.deepEqual([w.now().chosen.length, w.said], [2, []]);
  w.picks.cancel();
  w.tap(n, ground(0.1));
  assert.equal(w.remarks.more(), true);
  assert.deepEqual(w.marks('picks').map((one) => one.at.empty), [true], '框里认得出它是空处的一点');
  w.remarks.gather();
  w.tap(nth(w, 1));
  assert.equal(w.now().chosen.length, 2);
  w.tap(n);
  assert.deepEqual([w.now().chosen.length, w.said], [2, ['整个网页要单独说']], '真是整个网页的照旧不收');
});

test('只选着一处才从它的字上拖着选字：几处的、开着的都不是', async (t) => {
  const w = await started(t);
  const only = () => w.marks('picks').filter((one) => / only$/.test(one.tone)).map((one) => one.at.n);
  w.area([nth(w, 0)]);
  assert.deepEqual(only(), [nth(w, 0)], '框出来只剩一处');
  await w.pointing.step(1);
  assert.deepEqual(only(), [w.elements()[nth(w, 0)].parent.n], '走过大一圈');
  w.pointing.escape();
  assert.deepEqual(only(), [], '放下了');
  w.area([nth(w, 0), nth(w, 1)]);
  assert.deepEqual(only(), []);
  w.tap(nth(w, 2));
  w.remarks.begin();
  assert.deepEqual(only(), [], '在写着的不算');
});

test('说一句：几处都带上，卡片贴着刚才那处；去掉头一处还是同一份话；回去接着指再完成，字都在', async (t) => {
  const w = await started(t);
  w.area([nth(w, 0), nth(w, 1), nth(w, 2)], 2);
  w.measure();
  w.remarks.begin();
  w.measure();
  assert.deepEqual([open(w), chosen(w), near(w)], [WORDS.slice(0, 3), [], WORDS[2]]);
  const { id } = w.now().open;
  w.now().writeWords(id, '这几处改一改');
  w.picks.drop(w.now().open.places[0].id);
  w.measure();
  assert.deepEqual([w.now().open.id, open(w), w.now().open.text, near(w)], [id, WORDS.slice(1, 3), '这几处改一改', WORDS[2]]);
  w.pointing.point(false);
  w.picks.begin();
  assert.equal(w.pointing.get().on, true, '为了接着指开的');
  w.tap(nth(w, 3));
  w.tap(nth(w, 1));
  w.picks.done();
  w.measure();
  assert.deepEqual([w.pointing.get().on, w.now().open.id, open(w), w.now().open.text, near(w)], [false, id, [WORDS[2], WORDS[3]], '这几处改一改', WORDS[3]]);
  await w.remarks.comments.create(w.now().draft, w.now().open.text, { draft: id });
  assert.deepEqual(w.side.threads.map((one) => [at(w, [one.anchor, ...one.places.map((each) => each.anchor)]), one.messages[0].text]), [[[WORDS[2], WORDS[3]], '这几处改一改']]);
  assert.deepEqual(w.now().drafts, []);
});

test('卡片贴着谁：决定了就不换，自己被去掉才换；点卡片里一行才过去', async (t) => {
  const w = await started(t);
  w.area([nth(w, 0), nth(w, 1), nth(w, 7)], 1);
  w.measure();
  w.remarks.begin();
  w.measure();
  assert.equal(near(w), WORDS[1]);
  w.top = 500;
  w.measure();
  w.now().writeWords(w.now().open.id, '写着');
  w.picks.drop(w.now().open.places[0].id);
  w.measure();
  assert.deepEqual([near(w), w.reveals], [WORDS[1], []]);
  w.picks.drop(w.now().open.places[0].id);
  w.measure();
  assert.deepEqual([near(w), w.reveals], [WORDS[7], []]);
  w.remarks.comments.adapter.reveal(w.now().open.places[0].anchor);
  await tick();
  assert.equal(w.reveals.length, 1);
});

test('留下以后：头一处没了，完整的标记换到还在的第一处；点小点开同一条，卡片贴着点的那处；全没了才说没了', async (t) => {
  const w = await started(t);
  w.area([nth(w, 0), nth(w, 1), nth(w, 2)]);
  w.remarks.begin();
  await w.remarks.comments.create(w.now().draft, '看这里', { draft: w.now().open.id });
  w.pointing.point(false);
  w.now().setActive(null);
  const [thread] = w.now().threads;
  w.remarks.hide(false);
  const marks = () => w.marks('talk').map((one) => [w.elements()[one.at.n].words, one.tone.replace(' unsure', '')]);
  assert.deepEqual(marks(), [[WORDS[0], 'person'], [WORDS[1], 'spare person'], [WORDS[2], 'spare person']]);
  w.press('talk', w.marks('talk')[2].id);
  w.measure();
  assert.deepEqual([w.now().active, near(w)], [thread.id, WORDS[2]]);
  w.now().setActive(null);
  w.write(cards(WORDS.slice(1)));
  assert.deepEqual(marks(), [[WORDS[1], 'person'], [WORDS[2], 'spare person']]);
  assert.equal(w.remarks.notes(w.remarks.placesOf(thread)).includes('原来那一处没了'), false);
  w.write(cards(WORDS.slice(3)));
  assert.deepEqual([marks(), w.remarks.notes(w.remarks.placesOf(thread))], [[], ['原来那一处没了']]);
});

test('贴着的那一处没了：留下了的去还在的第一处，还写着的去眼前最后加上的', async (t) => {
  for (const [keeps, to] of [[false, WORDS[2]], [true, WORDS[1]]]) {
    const w = await started(t);
    w.area([nth(w, 0), nth(w, 1), nth(w, 2)], 0);
    w.measure();
    w.remarks.begin();
    w.now().writeWords(w.now().open.id, '看这里');
    w.pointing.point(false); // 没在指：留下以后卡片还开着
    if (keeps) await w.remarks.comments.create(w.now().draft, '看这里', { draft: w.now().open.id });
    w.measure();
    assert.equal(near(w), WORDS[0], '话留下了也不重挑');
    w.write(cards(WORDS.slice(1)));
    w.measure();
    assert.equal(near(w), to, keeps ? '留下了' : '还写着');
  }
});

test('话留下了那一下，贴着的那处滚出去了也不换', async (t) => {
  const w = await started(t);
  w.area([nth(w, 0), nth(w, 1), nth(w, 7)], 1);
  w.measure();
  w.remarks.begin();
  w.now().writeWords(w.now().open.id, '看这里');
  w.pointing.point(false);
  w.top = 600;
  w.measure();
  assert.equal(near(w), WORDS[1]);
  await w.remarks.comments.create(w.now().draft, '看这里', { draft: w.now().open.id });
  w.measure();
  assert.deepEqual([near(w), w.reveals], [WORDS[1], []]);
});

test('问那一处现在什么样：写着的那句、开着的那条，文件改过几版以后都照跟到的位置问', async (t) => {
  const w = await started(t);
  w.tap(nth(w, 1));
  w.remarks.begin();
  const turn = (one) => w.write(cards(WORDS.with(1, one)));
  for (const one of ['自己带水和饭', '自带水和饭', '自带饭菜']) turn(one);
  await tick();
  const asked = () => w.elements()[w.at(w.asked.at(-1))]?.words;
  assert.deepEqual([w.asked.at(-1), asked()], [w.now().draft, '自带饭菜']);
  await w.remarks.comments.create(w.now().draft, '改', { draft: w.now().open.id });
  const [thread] = w.now().threads;
  w.now().setActive(thread.id);
  for (const one of ['自带饭菜和水', '带饭菜和水', '带饭和水']) turn(one);
  await w.remarks.comments.reply(thread.id, '再改');
  assert.equal(thread.messages.length, 2);
  assert.notEqual(w.asked.at(-1), thread.anchor);
  assert.equal(asked(), '带饭和水');
});

test('写着的时候有一处被删了：从那句话里去掉，说一声；只剩一处的不动它', async (t) => {
  const w = await started(t);
  w.area([nth(w, 0), nth(w, 1), nth(w, 2)]);
  w.remarks.begin();
  w.now().writeWords(w.now().open.id, '写着');
  w.write(cards(WORDS.slice(1)));
  assert.deepEqual([open(w), w.said], [WORDS.slice(1, 3), ['有 1 处已经没了']]);
  w.write(cards(WORDS.slice(3)));
  assert.equal(w.now().open.places.length, 1);
  assert.deepEqual([w.now().open.text, w.remarks.notes(w.now().open.places.map((one) => one.anchor))], ['写着', ['原来那一处没了']]);
});

test('正在加减时网页停了：从卡片进来的回到卡片，不是的全放掉', async (t) => {
  const w = await started(t);
  w.tap(nth(w, 0));
  w.remarks.gather();
  w.pointing.point(false);
  assert.deepEqual([w.now().adding, chosen(w)], [false, []]);
  w.pointing.point(true);
  w.tap(nth(w, 0));
  w.remarks.begin();
  w.picks.begin();
  w.tap(nth(w, 1));
  w.pointing.point(false);
  assert.deepEqual([w.now().adding, open(w)], [false, WORDS.slice(0, 2)]);
});

test('加减时别的批注的标记、小点都让开，不接点按；退出来照旧', async (t) => {
  const w = await started(t);
  const aside = () => w.marks('talk').map((one) => one.tone.split(' ').includes('aside'));
  w.area([nth(w, 0), nth(w, 1)]);
  w.remarks.begin();
  await w.remarks.comments.create(w.now().draft, '这两处', { draft: w.now().open.id });
  w.now().setActive(null);
  assert.deepEqual(aside(), [false, false]);
  w.tap(nth(w, 2));
  w.remarks.gather();
  assert.deepEqual([w.now().adding, aside()], [true, [true, true]]);
  w.picks.cancel();
  assert.deepEqual([w.now().adding, aside()], [false, [false, false]]);
});

test('从卡片去加减、再回来：本来就在指的接着指，本来没在指的不留着指；写着的那句都在', async (t) => {
  const w = await started(t);
  w.tap(nth(w, 0));
  w.remarks.begin();
  for (const on of [true, false]) {
    w.pointing.point(on);
    assert.deepEqual([w.pointing.get().on, open(w)?.[0]], [on, WORDS[0]]);
    w.picks.begin();
    w.tap(nth(w, on ? 1 : 2));
    assert.deepEqual([w.now().adding, w.pointing.get().on], [true, true]);
    w.picks.done();
    assert.deepEqual([w.now().adding, w.pointing.get().on, open(w)], [false, on, WORDS.slice(0, on ? 2 : 3)]);
  }
});

/** 随机：有几句一模一样的字。每一处另外单独跟着文件走一遍，要一字不差；写的字一个不丢；交出去的就是眼前的几处。 */
async function walk(t, seed, steps = 60) {
  const { int, pick } = random(seed);
  let words = Array.from({ length: 9 }, () => pick(['报名', '报名', '自带水', '热水', '睡袋']));
  let side = moduleSide();
  let w = await started(t, { text: cards(words), side });
  /** 每一处自己单独跟到哪了。 */
  const alone = new Map();
  /** 每份话写到哪了，按编号。 */
  let texts = new Map();
  let merged = false;
  let drawn = [];
  const seen = { file: 0, several: 0, sent: 0, sentSeveral: 0, twoDrafts: 0, dropped: 0, reload: 0, gone: 0, lateRing: 0, twoRings: 0 };
  const held = () => { const { drafts, open: one, chosen: loose } = w.now(); return [...loose, ...[...drafts, ...(one ? [one] : [])].flatMap((draft) => draft.places)]; };
  const learn = () => { for (const { id, anchor } of held()) alone.set(id, anchor); };
  const check = (what) => {
    const label = `种子 ${seed}：${what}`;
    const now = w.now();
    for (const { id, anchor } of held()) if (alone.has(id)) assert.ok(what === 'file' ? anchor === alone.get(id) : what === 'ring' || pageTools.same(w.file, anchor, alone.get(id)), `${label}：跟到的位置`);
    for (const draft of now.drafts) assert.equal(draft.text, texts.get(draft.id), `${label}：写的字`);
    assert.equal(now.drafts.length, [...texts.values()].filter(Boolean).length, `${label}：话没有少`);
    if (now.adding) assert.equal(w.pointing.get().on, true, `${label}：加减时在指`);
    else assert.notEqual(now.chosen.length, 1, `${label}：一处的归平常选中`);
    if (now.open) assert.equal(now.chosen.length, 0, `${label}：开着卡片，手上没有选着的`);
    if (now.chosen.length > 1 && !now.adding) assert.equal(w.pointing.get().picked, null, `${label}：同时只有一样`);
    const places = now.open?.places ?? now.chosen;
    // 文件变了，一模一样的两句删掉一句，两处可能认到同一句上（单开两条也这样）；人加的不会加出两处一样的。
    const twins = (list) => list.some((one, n) => list.slice(n + 1).some((other) => pageTools.same(w.file, one.anchor, other.anchor)));
    if (what !== 'file' && !merged) assert.equal(twins(places), false, `${label}：没有两处一样的`);
    merged ||= [places, ...now.drafts.map((one) => one.places)].some(twins);
    assert.ok(places.length <= 12);
    const { place } = w.remarks.spot.get();
    if (!now.adding && places.length > 1) assert.ok(places.some((one) => one.id === place), `${label}：条、卡片贴着其中一处`);
    const kept = JSON.parse(localStorage.getItem([...Object.keys(localStorage)].find((key) => key.includes(w.scope)) ?? '') ?? 'null');
    if (kept) assert.deepEqual(kept.drafts.map((one) => [one.anchor, ...(one.places ?? []).map((each) => each.anchor)]), now.drafts.map((one) => one.places.map((each) => each.anchor)), `${label}：留底`);
    if (places.length > 1) seen.several += 1;
    if (now.drafts.length > 1) seen.twoDrafts += 1;
  };
  const spots = () => w.elements().filter((one) => /^(?:p|section)$/.test(one.tag)).map((one) => one.n);
  for (let n = 0; n < steps; n += 1) {
    const now = w.now();
    const what = pick(['tap', 'tap', 'tap', 'shift', 'area', 'area+', 'gather', 'say', 'done', 'cancel', 'type', 'type', 'drop', 'card', 'esc', 'file', 'file', 'file', 'ring', 'mark', 'mark', 'send', 'send', 'send', 'reload', 'on']);
    if (now.open && !now.adding && !now.open.text && int(2)) { texts.set(now.open.id, `第 ${n} 句`); now.writeWords(now.open.id, `第 ${n} 句`); }
    // 框里照画着的圈说落在几号里；圈可能是前几步的。
    if (int(3) === 0) drawn = w.marks('picks').map((one) => [one.id, one.at.n]);
    if (what === 'tap' || what === 'shift') {
      const add = what === 'shift';
      let n = drawn.length > 0 && int(3) ? pick(drawn)[1] : pick(spots());
      if (int(3) === 0) n += w.elements()[n].tag === 'p' ? -1 : 1; // 字和装着它的卡片挨着，好让两圈叠起来
      // 从里到外：点中的那样，再是装着它的那张卡片。
      const card = w.elements()[n].tag === 'p' ? n - 1 : undefined;
      const on = now.adding || add ? [n, card].flatMap((each) => drawn.filter((one) => one[1] === each).map((one) => one[0])) : [];
      if (on.length > 0 && !w.marks('picks').some((one) => one.id === on[0])) seen.lateRing += 1;
      if (on.length > 1) seen.twoRings += 1;
      const inHand = () => JSON.stringify([w.picks.places().map((one) => one.id), w.now().adding ? null : w.pointing.get().picked?.root ?? null, w.said.length]);
      const before = inHand();
      const live = w.pointing.get().on;
      const ids = () => w.picks.places().map((one) => one.id);
      const [had, gone] = [ids(), on.find((one) => ids().includes(one))];
      w.tap(n, { ...(add ? { add } : {}), ...(on.length === 0 ? {} : { on }) });
      if (live && now.adding && gone) assert.deepEqual(ids(), had.length === 1 && now.open ? had : had.filter((one) => one !== gone), `种子 ${seed} 第 ${n} 样：去掉头一个还在手上的（写着的话留着最后一处）`);
      // 手上变了，或者说了一声为什么不行。
      if (live && (now.adding || add)) assert.notEqual(inHand(), before, `种子 ${seed} 第 ${n} 样：点一下总有反应`);
    }
    if (what.startsWith('area')) w.area([...new Set(Array.from({ length: int(5) }, () => pick(spots())))], 0, what === 'area+' ? { add: true } : {});
    if (what === 'gather' && !now.open && !now.adding && (w.pointing.get().picked || now.chosen.length > 1) && w.remarks.more()) w.remarks.gather();
    if (what === 'say') now.adding ? w.picks.say() : w.remarks.begin();
    if (what === 'done' && now.adding && now.open) w.picks.done();
    if (what === 'cancel' && now.adding) w.picks.cancel();
    if (what === 'type' && now.open && !now.adding) { const text = `第 ${n} 句`; texts.set(now.open.id, text); now.writeWords(now.open.id, text); }
    if (what === 'drop' && now.open?.places.length > 1) { w.picks.drop(pick(now.open.places).id); seen.dropped += 1; }
    if (what === 'card' && now.open && !now.adding) w.picks.begin();
    if (what === 'esc') w.picks.escape() || w.remarks.dismiss() || w.pointing.escape();
    if (what === 'on') w.pointing.point(true);
    if (what === 'ring' && w.pointing.get().picked) { void w.pointing.step(pick([1, 1, -1])); await tick(); await tick(); }
    if (what === 'mark') { const [one] = w.marks('talk').filter((each) => each.id.startsWith('draft:')); if (one) w.press('talk', one.id); }
    if (what === 'file') {
      learn();
      const before = w.file;
      const at = int(words.length);
      const turn = int(5);
      if (turn < 2 && words.length > 4) words = words.toSpliced(at, 1);
      else if (turn === 2) words = words.with(at, pick(['报名', '热水', '新的一句']));
      else words = words.toSpliced(at, 0, pick(['报名', '睡袋']));
      const had = held().length;
      w.write(cards(words));
      drawn = w.marks('picks').map((one) => [one.id, one.at.n]); // 编号变了，圈照新的重画
      for (const [id, anchor] of alone) alone.set(id, pageTools.follow(anchor, before, w.file));
      if (held().length < had) seen.gone += 1;
      seen.file += 1;
    }
    if (what === 'send' && now.open?.text && !now.adding) {
      const { id, places, text, anchor } = now.open;
      side.deaf = int(4) === 0;
      const had = side.threads.length;
      await w.remarks.comments.create(anchor, text, { draft: id });
      const got = side.threads[had]; // 没有：上一回其实到了，认成同一句
      if (side.deaf) side.deaf = false;
      else {
        if (got) assert.deepEqual([got.anchor, ...(got.places ?? []).map((one) => one.anchor), got.messages[0].text], [...places.map((one) => one.anchor), text], `种子 ${seed}：交出去的几处`);
        else assert.ok(side.threads.some((one) => one.messages[0].text === text), `种子 ${seed}：上一回到了的那条在`);
        texts.delete(id);
        seen.sent += 1;
        if (places.length > 1) seen.sentSeveral += 1;
      }
    }
    if (what === 'reload' && int(4) === 0) {
      const said = w.now().drafts.map((one) => one.text);
      w.stop();
      side = Object.assign(moduleSide(), { threads: side.threads });
      w = await htmlPicks(t, { text: w.file, side, scope: w.scope });
      w.pointing.point(true);
      assert.deepEqual(w.now().drafts.map((one) => one.text), said, `种子 ${seed}：重开以后写的字`);
      texts = new Map(w.now().drafts.map((one) => [one.id, one.text]));
      alone.clear();
      drawn = []; // 框也是新的
      seen.reload += 1;
    }
    for (const id of [...texts.keys()]) if (!w.now().drafts.some((one) => one.id === id)) assert.equal(texts.get(id), '', `种子 ${seed}：${what} 以后少了一份话`);
    w.measure();
    check(what);
    learn();
  }
  w.stop();
  return seen;
}

test('随机：加、减、框、去掉头一处、走圈、文件被别人改、两份话来回、交出没听到回音、重开', { timeout: 180_000 }, async (t) => {
  const total = {};
  const [first, rounds] = [Number(process.env.SEED ?? 1), Number(process.env.ROUNDS ?? 400)];
  for (let seed = first; seed < first + rounds; seed += 1) for (const [key, count] of Object.entries(await walk(t, seed))) total[key] = (total[key] ?? 0) + count;
  for (const [key, count] of Object.entries(total)) assert.ok(count > 10, `${key} 只碰到 ${count} 次`);
  if (process.env.SHOW) console.log(total);
});

test('卡片开着时点另一处的小点或完整的标记：挪过去不收；点贴着的那一处才收', async (t) => {
  const w = await started(t);
  w.area([nth(w, 0), nth(w, 1), nth(w, 2)]);
  w.remarks.begin();
  await w.remarks.comments.create(w.now().draft, '这三处', { draft: w.now().open.id });
  w.now().setActive(null);
  const [thread] = w.now().threads;
  const press = (n) => { w.press('talk', w.marks('talk')[n].id); w.measure(); return [w.now().active === thread.id, w.now().active === null ? null : near(w)]; };
  w.measure();
  const keeps = () => w.marks('talk').map((one) => w.keeps('talk', one.id));
  assert.deepEqual(keeps(), [false, false, false], '卡收着：点标记照旧算点旁边');
  assert.deepEqual(press(0), [true, WORDS[0]]);
  assert.deepEqual(keeps(), [true, true, true], '开着的这一条自己的几颗，外框不替它收');
  assert.deepEqual(press(1), [true, WORDS[1]], '点另一处的小点：挪过去');
  assert.deepEqual(press(2), [true, WORDS[2]], '再点一处：接着挪');
  assert.deepEqual(press(0), [true, WORDS[0]], '完整的标记也是其中一处');
  assert.deepEqual(press(0), [false, null], '点贴着的那一处：收起');
  assert.deepEqual(press(2), [true, WORDS[2]], '收着的时候从小点开');
  assert.deepEqual(press(2), [false, null]);
});

test('只说着一处的：开着那条自己的标记不算点旁边，点它收起；别的批注的标记照旧算', async (t) => {
  const w = await started(t);
  w.tap(nth(w, 0));
  w.remarks.begin();
  await w.remarks.comments.create(w.now().draft, '一处', { draft: w.now().open.id });
  w.area([nth(w, 1), nth(w, 2)]);
  w.remarks.begin();
  await w.remarks.comments.create(w.now().draft, '两处', { draft: w.now().open.id });
  const [one, two] = w.now().threads;
  const keeps = (of) => w.marks('talk').filter((mark) => mark.id === of).map((mark) => w.keeps('talk', mark.id));
  w.now().setActive(one.id);
  w.measure();
  assert.deepEqual([keeps(one.id), keeps(two.id)], [[true], [false]]);
  w.press('talk', w.marks('talk').find((mark) => mark.id === one.id).id);
  assert.equal(w.now().active, null, '点它自己的标记：收起');
  assert.deepEqual(keeps(one.id), [false], '卡收着了');
});

test('两条批注头一处相同：从列表打开哪一条，就只在这一条里找还在的第一处', async (t) => {
  const w = await started(t);
  for (const [other, words] of [[1, '甲和乙'], [2, '甲和丙']]) {
    w.area([nth(w, 0), nth(w, other)]);
    w.remarks.begin();
    await w.remarks.comments.create(w.now().draft, words, { draft: w.now().open.id });
  }
  w.pointing.point(false);
  w.remarks.hide(false);
  const [first, second] = w.now().threads;
  /** 不收卡直接打开这一条：画面去了哪、卡片贴着哪。 */
  const go = async (thread) => {
    w.reveals.length = 0;
    w.remarks.comments.reveal(thread);
    await tick();
    w.measure();
    assert.equal(w.now().active, thread.id);
    const { place } = w.remarks.spot.get();
    const stuck = w.remarks.comments.placesOf(thread).filter((one) => one.id === place).map((one) => one.anchor);
    return [w.reveals.map((n) => w.elements()[n].words), at(w, stuck)];
  };
  const openFromList = (thread) => { w.now().setActive(null); w.measure(); return go(thread); };
  assert.deepEqual(await openFromList(first), [[WORDS[0]], [WORDS[0]]]);
  assert.deepEqual(await openFromList(second), [[WORDS[0]], [WORDS[0]]], '头一处还在，两条都去它');
  w.write(cards(WORDS.slice(1)));
  assert.deepEqual(await openFromList(second), [[WORDS[2]], [WORDS[2]]], '头一处没了：去这一条自己的下一处');
  assert.deepEqual(await openFromList(first), [[WORDS[1]], [WORDS[1]]]);
  // 一条开着时直接打开另一条：不先收卡。
  assert.deepEqual(await go(second), [[WORDS[2]], [WORDS[2]]]);
});
