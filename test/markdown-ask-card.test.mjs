// 「请助手做」接到文档页面上的那一侧（markdown-editor/src/ask.ts、remarks.ts）：说的是哪一处、外面一圈点过去话跟不跟着走、
// 正文改了它在哪、什么时候开不了。卡片背后、批注的草稿、认位置的算法、有没有用（lib/markdown/useful.mjs）都是真的；画面是替身。
import assert from 'node:assert/strict';
import test from 'node:test';
import { docAsk, ROW } from './support/doc-picks.mjs';

const TEXT = [
  '# 产品说明', '', '这份说明写给第一次用的人看，先讲为什么要做它，再讲怎么用。', '',
  '## 价格', '', '价格按人数算，十个人以内一个价，超过十个人另外谈，签了年付再便宜两成。', '',
  '| 名目 | 花费 |', '| --- | --- |', '| 场地 | 1200 |', '| 餐费 | 800 |', '',
  '## 以后', '', '明年再加两样：离线能用，还有把几份合成一份。', '',
].join('\n');
const PRICE = '价格按人数算，十个人以内一个价，超过十个人另外谈，签了年付再便宜两成。';
const LATER = '明年再加两样：离线能用，还有把几份合成一份。';
const SECTION = TEXT.slice(TEXT.indexOf('## 价格'), TEXT.indexOf('\n\n## 以后'));

test('没选开着的是整篇；选着字开的是那一段，选蓝的放掉；开着时点到别处，说的换过去，点空处回整篇', async (t) => {
  const w = await docAsk(t, { text: TEXT });
  w.openOn();
  assert.deepEqual([w.full().kind, w.full().name, w.full().anchor, w.opened], ['whole', '整篇', '', 1]);
  w.ask.close();
  w.openOn(PRICE);
  assert.deepEqual([w.full().kind, w.about(), w.opened], ['words', PRICE, 2]);
  w.point(LATER);
  assert.equal(w.about(), LATER);
  w.point(null);
  assert.deepEqual([w.full().kind, w.about()], ['whole', '']);
});

test('开着时手上选的变了不算：说的不跟着选区走，只听点过来的', async (t) => {
  const w = await docAsk(t, { text: TEXT });
  w.openOn(PRICE);
  const before = w.full();
  w.hand = null; // 点进输入框，选着的字没了
  w.ask.tick();
  assert.equal(w.full(), before);
  w.hand = w.range(LATER);
  w.ask.tick();
  assert.equal(w.full(), before);
});

test('一模一样的话有两处：点后一处，说的、标的都是后一处', async (t) => {
  const twice = '同一句话。\n\n同一句话。\n\n同一句话。\n';
  const w = await docAsk(t, { text: twice });
  w.hand = w.range('同一句话。', 1);
  w.ask.open();
  assert.deepEqual([w.full().kind, w.remarks.rangeOf(w.full().anchor)], ['words', w.range('同一句话。', 1)]);
  w.ask.point(w.range('同一句话。', 2));
  assert.deepEqual([w.full().kind, w.remarks.rangeOf(w.full().anchor)], ['words', w.range('同一句话。', 2)]);
});

test('停在标题上开：有词，没有条目、表格、一张图；同一节里的正文都有', async (t) => {
  const w = await docAsk(t, { text: TEXT });
  const shapes = () => w.ask.rowsOf(w.full()).flatMap(({ words }) => words).map(({ id }) => id).filter((id) => id.startsWith('form.') && id !== 'form.english');
  w.openOn('价格');
  assert.deepEqual(shapes(), []);
  assert.ok(w.rowNames().length > 0);
  w.point(PRICE);
  assert.equal(shapes().length, 3);
});

test('外面一圈：一段字外面是这一节，再外面是整篇；写着的话和点过的词跟着走，正文里只标一处', async (t) => {
  const w = await docAsk(t, { text: TEXT });
  w.openOn(PRICE);
  w.ask.press(w.word('line.short'), w.full());
  w.type(`${w.typed()}别动数字`);
  const words = w.typed();
  assert.equal(w.ask.host.outer(w.full()).short, '这一节');
  w.out();
  assert.deepEqual([w.full().kind, w.about(), w.typed()], ['section', SECTION, words]);
  // 点过的词还在那句话里；说一段字的词，说一节时用不上，交的时候不算它。
  const { lit, off } = w.ask.read(words, w.full());
  assert.deepEqual([lit, off].map((all) => all.map(({ id }) => id)), [['line.short'], ['line.short']]);
  assert.deepEqual([w.held.framed, w.lit, w.remarks.layout.getState().frames.length], [true, [], 1]);
  assert.equal(w.ask.host.outer(w.full()).short, '整篇');
  w.out();
  assert.deepEqual([w.full().kind, w.typed(), w.ask.host.outer(w.full())], ['whole', words, null]);
  w.point(PRICE);
  assert.deepEqual([w.typed(), w.now().drafts.filter(({ text }) => text !== '').length], [words, 1]);
});

test('表里的一格：外面是整张表，再外面才是这一节', async (t) => {
  const w = await docAsk(t, { text: TEXT });
  w.openOn('1200');
  assert.equal(w.full().kind, 'words');
  const went = [];
  while (went.length < 5 && w.ask.host.outer(w.full())) went.push(w.ask.host.outer(w.full()).short), w.out();
  assert.deepEqual(went, ['整张表', '这一节', '整篇']);
});

test('正文改了：上面插几行、说着的字里改几个，它跟着走，话还在；一节里加了一段也算这一节的', async (t) => {
  const w = await docAsk(t, { text: TEXT });
  w.openOn(PRICE);
  w.type('再短一点');
  w.edit(TEXT.replace('先讲为什么', '插进来的\n\n先讲为什么'), { byPerson: true });
  assert.deepEqual([w.about(), w.typed(), w.lit], [PRICE, '再短一点', [w.range(PRICE)]]);
  // 还没存下就跟着。
  w.edit(w.file.replace('先讲为什么', '又一段\n\n先讲为什么'), { byPerson: true, hold: true });
  assert.deepEqual(w.lit, [w.range(PRICE)]);
  w.edit(w.file.replace('十个人以内', '二十个人以内'), { byPerson: true });
  assert.deepEqual([w.about(), w.typed(), w.lights[0]], [PRICE.replace('十个人以内', '二十个人以内'), '再短一点', [w.about()]]);
  w.out();
  w.edit(w.file.replace('| 名目', '多出来的一段话。\n\n| 名目'));
  assert.deepEqual([w.full().kind, w.about().includes('多出来的一段话。'), w.typed()], ['section', true, '再短一点']);
});

test('说着的字没了：不替人换成整篇，没有词，只能打字；外面一圈是整篇', async (t) => {
  const w = await docAsk(t, { text: TEXT });
  w.openOn(LATER);
  w.type('写到一半');
  w.edit(TEXT.replace(`${LATER}\n`, ''), { byPerson: true });
  assert.deepEqual([w.full().kind, w.ask.rowsOf(w.full()), w.ask.wholeOf(w.full()), w.typed()], ['gone', [], [], '写到一半']);
  w.out();
  assert.deepEqual([w.full().kind, w.typed()], ['whole', '写到一半']);
});

test('「说一句」写到一半换成大的：还是那一处，话在；同一处重新选一遍也认得是它', async (t) => {
  const w = await docAsk(t, { text: TEXT });
  w.chosen = w.range(PRICE);
  w.remarks.begin();
  w.store.getState().writeDraft(w.now().open.anchor, '小的里写的');
  w.hand = w.range(LATER); // 手上的不算：小的开着
  w.ask.open();
  w.flush();
  assert.deepEqual([w.about(), w.typed(), w.now().open, w.now().drafts.length], [PRICE, '小的里写的', null, 1]);
  assert.ok(!w.loans.includes('close'), '换成大的，正文不先滚回去一下');
  assert.deepEqual(w.pins(), []); // 写在卡片里，边上不另画一颗
  w.ask.close();
  w.flush();
  assert.equal(w.pins().length, 1);
  w.openOn(PRICE);
  assert.equal(w.typed(), '小的里写的');
});

test('开不了：按了没反应；开着时变成这样的收起来，写了一半的字还在，正文上不再标着', async (t) => {
  const w = await docAsk(t, { text: TEXT });
  w.no = '正在看旧版本，回到现在再改';
  w.ask.toggle();
  assert.deepEqual([w.full(), w.ask.refusal()], [null, w.no]);
  w.no = null;
  w.openOn(PRICE);
  w.type('写到一半');
  assert.deepEqual(w.lights[0], [PRICE]);
  w.no = '正在看旧版本，回到现在再改';
  w.ask.tick();
  assert.deepEqual([w.full(), w.held, w.lights[0]], [null, null, []]);
  w.no = null;
  w.openOn(PRICE);
  assert.equal(w.typed(), '写到一半');
});

test('一份正文、一处，每个词只问一次；正文变了、说的换了才重问', async (t) => {
  const w = await docAsk(t, { text: TEXT });
  w.openOn(PRICE);
  const look = () => { w.rowNames(); w.ask.wholeOf(w.full()); };
  look();
  const once = w.counted;
  look(), look();
  assert.equal(w.counted, once);
  w.edit(TEXT.replace('年付', '三年'), { byPerson: true });
  look();
  assert.ok(w.counted > once);
});

test('交出去的是现在的字：改过正文再交，锚指着改过的那几个字，带着认出来的词', async (t) => {
  const w = await docAsk(t, { text: TEXT });
  w.openOn(PRICE);
  w.ask.press(w.word('line.short'), w.full());
  w.edit(TEXT.replace('十个人以内', '二十个人以内'), { byPerson: true });
  await w.ask.submit(w.full(), w.typed(), { send: true });
  const [made] = w.side.threads;
  assert.deepEqual(made.asks, { on: 'words', words: ['line.short'] });
  assert.ok(made.anchor.includes('二十个人以内'));
  assert.deepEqual([w.full(), w.now().drafts.length], [null, 0]);
});

test('改一句交过的话：词照现在的正文重认，眼下用不上的不算', async (t) => {
  const w = await docAsk(t, { text: TEXT });
  const say = w.word('line.short').say;
  const again = (quote) => w.remarks.comments.adapter.asks(say, 'words', { anchor: anchor(w, quote) });
  assert.deepEqual(again(PRICE), { on: 'words', words: ['line.short'] });
  assert.deepEqual(again('离线能用').words, []); // 不到二十个字
});
function anchor(w, quote) {
  w.openOn(quote);
  const { anchor: made } = w.full();
  w.ask.close();
  return made;
}

test('撤回来：手上空着就选中那一处、打开卡片、话和词都在；正忙着，话留在那一处', async (t) => {
  const w = await docAsk(t, { text: TEXT });
  const at = anchor(w, PRICE);
  w.ask.restore(at, '再短一点', ['line.short']);
  assert.deepEqual([w.about(), w.typed()], [PRICE, '再短一点']);
  w.ask.close();
  w.still = false;
  const other = anchor(w, LATER);
  w.ask.restore(other, '以后再说', []);
  assert.equal(w.full(), null);
  w.openOn(LATER);
  assert.equal(w.typed(), '以后再说');
});

test('说着的那一处被卡片盖住就滚出来，收了让它回到原处', async (t) => {
  const long = `${'一行。\n\n'.repeat(12)}${PRICE}\n\n${'一行。\n\n'.repeat(40)}`;
  const w = await docAsk(t, { text: long, touch: true, width: 390 });
  w.openOn(PRICE); // 第 24 行，在屏幕上 480 那么高
  assert.equal(w.top, 0);
  w.remarks.cover(300);
  w.flush();
  const bottom = (24 + 1) * ROW - w.top;
  assert.ok(w.top > 0 && bottom <= 300, `底边在 ${bottom}`);
  assert.deepEqual(w.loans, ['open', 'move']);
  w.ask.close();
  w.flush();
  assert.deepEqual([w.loans.at(-1), w.room], ['close', 0]);
  w.openOn(PRICE);
  w.remarks.cover(300); // 再开一次，一样高
  assert.ok(w.room > 0, '正文底下也让出来');
});
