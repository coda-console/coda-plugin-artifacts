// 「请助手做」页面这边的几样纯函数：词表怎么认词、加词、拿词、搜词；交出去以后小条写什么、摆在哪儿。
import assert from 'node:assert/strict';
import test from 'node:test';
import { editorSource } from './support/editor.mjs';

const load = editorSource();
const { addTo, clash, createAsks, dropFrom, PICK, WHOLE_ASKS } = await load('editor-kit/src/ask/table');
const { IMAGE_ASKS } = await load('editor-kit/src/ask/image');
const { makeRoom } = await load('editor-kit/src/ask/cover');
const { askedIn, placeStrip, stripOf } = await load('editor-kit/src/ask/strip');

const image = createAsks(IMAGE_ASKS);
const ids = (words) => words.map(({ id }) => id);

test('词表：图片那张写得对；写错的每一样都说得出来', () => {
  assert.deepEqual(image.check(), []);
  const word = (name, more) => ({ name, title: name, ...more });
  const row = (name, words, more) => ({ name, title: name, description: name, on: ['photo'], words, ...more });
  const wrong = (rows) => createAsks(rows).check();
  assert.deepEqual(wrong([row('a', [word('x', { say: '甲' }), word('x', { say: '乙' })])]), ['编号 a.x 有两个']);
  assert.deepEqual(wrong([row('a', [word('x', { say: '甲' }), word('y', { say: '甲' })])]), ['说法「甲」有两个']);
  assert.deepEqual(wrong([row('a', [word('x', { say: '甲，乙' })])]), ['a.x 的说法「甲，乙」里有标点']);
  assert.deepEqual(wrong([row('a', [word('x', { one: 'only' })])]), ['a 里 one 是 only 的只有一个词']);
  assert.deepEqual(wrong([row('a', ['1', '2', '3', '4', '5', '6'].map((one) => word(one)), { pick: '给' })]), ['photo 的 a 超过 5 个词']);
  assert.deepEqual(wrong(['1', '2', '3', '4', '5', '6', '7'].map((one) => row(one, [word('x')]))), ['photo 有 7 行']);
});

test('认词：按标点切开，有一截一字不差才算；夹在别的话里的不算', () => {
  assert.deepEqual(ids(image.wordsIn('把主角托出来，颜色偏暖。')), ['color.warm', 'focus.star'], '照表的次序，不照写的次序');
  for (const text of ['不要让颜色偏暖', '不要让颜色偏暖。', '颜色偏暖一点', '颜色 偏暖', '']) assert.deepEqual(ids(image.wordsIn(text)), [], text);
  for (const mark of ['，', '。', '、', '；', '！', ', ', '\n']) assert.deepEqual(ids(image.wordsIn(`先别动字${mark}颜色偏暖`)), ['color.warm'], JSON.stringify(mark));
});

test('随那句话存的词：这一类用不上的不算；一字不差是两颗整的才是它，加了话就是一句普通的话', () => {
  const line = '配一行标题，颜色偏暖。';
  assert.deepEqual(image.asksIn(line, 'photo'), { on: 'photo', words: ['color.warm', 'title.line'] });
  assert.deepEqual(image.asksIn(line, 'area'), { on: 'area', words: ['color.warm'] });
  assert.deepEqual(image.asksIn('随便改改', 'photo'), { on: 'photo', words: [] });
  assert.deepEqual(image.asksIn(WHOLE_ASKS.see, 'text'), { on: 'text', words: ['see'] });
  assert.deepEqual(image.asksIn(` ${WHOLE_ASKS.dials}\n`, 'photo'), { on: 'photo', words: ['dials'] });
  assert.deepEqual(image.asksIn(`${WHOLE_ASKS.see}，颜色偏暖`, 'photo'), { on: 'photo', words: ['color.warm'] });
});

test('加一个词、再拿掉：别的字、别的标点一个不动', () => {
  assert.equal(addTo('', '颜色偏暖'), '颜色偏暖。');
  assert.equal(addTo('  \n', '颜色偏暖'), '颜色偏暖。');
  assert.equal(addTo('颜色偏暖。', '更通透'), '颜色偏暖，更通透。');
  assert.equal(addTo('字别动， ', '更通透'), '字别动，更通透。');
  assert.equal(addTo('行不行？', '更通透'), '行不行？，更通透。');
  const line = '颜色偏暖，把主角托出来；字别动！';
  assert.equal(dropFrom(line, '颜色偏暖'), '把主角托出来；字别动！');
  assert.equal(dropFrom(line, '把主角托出来'), '颜色偏暖，字别动！');
  assert.equal(dropFrom('字别动，颜色偏暖。', '颜色偏暖'), '字别动。');
  assert.equal(dropFrom('颜色偏暖。', '颜色偏暖'), '');
  assert.equal(dropFrom('不要让颜色偏暖。', '颜色偏暖'), '不要让颜色偏暖。', '夹在话里的不拿');
  for (const { say } of image.all) {
    assert.equal(dropFrom(addTo('字别动。', say), say), '字别动。', say);
    assert.ok(image.wordsIn(addTo('字别动。', say)).some((one) => one.say === say), say);
  }
});

test('打字时找词：找最后一个标点后面那一截；别的叫法、专业叫法都找得到，光是虚字的不找', () => {
  assert.equal(image.typingOf('颜色偏暖，发灰'), '发灰');
  assert.equal(image.typingOf('颜色偏暖'), '', '已经是一个词');
  assert.equal(image.typingOf('颜色偏暖。'), '');
  assert.equal(image.match('发灰')[0].id, 'light.clear');
  assert.equal(image.match('暗角')[0].id, 'focus.corners');
  assert.ok(image.match('白平衡').every(({ row }) => row === 'color'));
  for (const bit of ['', '的', '把它', '一点', '不要让']) assert.deepEqual(image.match(bit), [], bit);
  assert.ok(image.match('太暗').length <= 5);
});

test('一类东西有哪几行：选中字没有「明暗」，行尾的「给几个我挑」跟着行走', () => {
  const rows = (kind) => image.rowsFor(kind).map(({ name }) => name);
  assert.ok(rows('photo').includes('light'));
  assert.ok(!rows('text').includes('light'));
  assert.ok(image.rowsFor('photo').find(({ name }) => name === 'color').words.at(-1).title === PICK);
  assert.deepEqual(rows('不认识的'), []);
});

// 小条

const said = (text, asks = { on: 'photo', words: [] }) => ({ id: 'm1', text, author: { kind: 'person', name: '我' }, ...(asks ? { asks } : {}) });
const answer = (text) => ({ id: 'm2', text, author: { kind: 'agent', name: '助手' } });
const round = (more) => ({ item: 't1#1', state: 'delivered', sentAt: '1', readAt: null, endedAt: null, reason: null, before: null, ...more });
const strip = ({ messages = [said('颜色偏暖。')], status = 'open', agent = { status: 'delivered' }, ...more } = {}) => stripOf({ thread: { status, messages, agent }, round: round(), missed: false, panel: null, left: 0, ...more });

test('小条：没读到时照这一轮怎么交的说，没记的是以前留的话；会话还没开始就说那一句，不带紫点；读到了、动了手才说在做', () => {
  assert.deepEqual(strip(), { state: 'waits', lead: '它下一轮会读到：', text: '颜色偏暖。', acts: ['withdraw'] });
  assert.deepEqual(strip({ round: round({ how: 'tell' }) }), strip());
  assert.deepEqual(strip({ round: round({ how: 'start' }) }), { state: 'waits', lead: '交给它了：', text: '颜色偏暖。', acts: ['withdraw'], busy: true });
  const asleep = '「架构梳理」还没开始。在会话里发一句话，它就会接着做';
  assert.deepEqual(strip({ round: round({ how: 'start' }), asleep }), { state: 'waits', lead: '', text: asleep, acts: ['withdraw'] });
  assert.deepEqual(strip({ round: null, agent: { status: 'delivered', how: 'start' }, asleep }), { state: 'waits', lead: '', text: asleep, acts: [] });
  assert.equal(strip({ round: round({ how: 'start', readAt: '2' }), asleep }).state, 'doing', '它读到了，那一句还没换下来');
  assert.equal(strip({ round: round({ how: 'start', readAt: '2' }) }).state, 'doing');
  const doing = { state: 'doing', lead: '在做：', text: '颜色偏暖。', acts: [], busy: true };
  assert.deepEqual(strip({ round: round({ readAt: '2' }) }), doing);
  assert.deepEqual(strip({ round: round({ state: 'processing' }) }), doing, '没读就动手的也算');
  for (const more of [{ readAt: '2' }, { how: 'start' }, { how: 'tell' }]) { // 三种没结束的一个写法
    assert.equal(strip({ messages: [said('暗'.repeat(31))], round: round(more) }).text, `${'暗'.repeat(30)}…`);
    assert.equal(strip({ messages: [said('暗'.repeat(30))], round: round(more) }).text, '暗'.repeat(30));
    assert.equal(strip({ messages: [said('给我几颗旋钮')], round: round(more) }).text, '给我几颗旋钮');
  }
});

test('小条：做完写回话的第一行；有没处理的、有面板、有上一版才给那颗按钮', () => {
  const done = (more, facts) => strip({ messages: [said('颜色偏暖。'), answer('\n 暖了一点。\n第二行')], agent: { status: 'replied' }, round: round({ state: 'done', endedAt: '3', ...more }), ...facts });
  assert.deepEqual(done(), { state: 'done', lead: '', text: '暖了一点。', acts: [] });
  assert.deepEqual(done({ before: 0 }).acts, ['back'], '第 0 版也是一版');
  assert.deepEqual(done({ before: 4 }, { panel: 'dials', left: 2 }).acts, ['see', 'dials', 'back']);
  assert.deepEqual(done({}, { panel: 'pick' }).acts, ['pick']);
  assert.equal(strip({ round: round({ state: 'done', endedAt: '3' }), agent: { status: 'replied' } }).text, '做完了', '没有回话');
  const failed = (reason, messages) => strip({ round: round({ state: 'failed', endedAt: '3', reason }), agent: { status: 'replied' }, ...(messages ? { messages } : {}) });
  assert.equal(failed('这张读不出来\n细节').text, '这张读不出来');
  assert.equal(failed(null, [said('颜色偏暖。'), answer('没法做')]).text, '没法做');
  assert.equal(failed(null).text, '没做成');
});

test('小条：不是从卡片交的、处理掉的、撤回的、没交出去的都没有；账还没到手时先照交到了说，不给撤回', () => {
  assert.equal(strip({ messages: [said('颜色偏暖。', null)] }), null);
  assert.equal(strip({ messages: [said('颜色偏暖。'), said('再说一句', null)] }), null, '照人的最后一句认');
  assert.equal(strip({ status: 'resolved' }), null);
  assert.equal(strip({ round: round({ state: 'withdrawn', endedAt: '3' }), agent: null }), null);
  assert.equal(strip({ round: null, agent: null }), null);
  const first = { state: 'waits', lead: '它下一轮会读到：', text: '颜色偏暖。', acts: [] };
  assert.deepEqual(strip({ round: null }), first);
  for (const how of ['start', 'tell']) assert.equal(strip({ round: null, agent: { status: 'delivered', how } }).lead, how === 'start' ? '交给它了：' : '它下一轮会读到：', '账还没到手，照这一次怎么交的说');
  for (const more of [{}, { round: round({ state: 'processing' }) }, { round: null }]) assert.equal(strip({ ...more, missed: true }), null, '补的那句没交成，由气泡说，不说还在做');
  assert.deepEqual(strip({ round: round({ state: 'done', endedAt: '3' }) }), first, '到手的还是上一轮的');
  assert.equal(askedIn({ messages: [answer('先问一句')] }), null);
});

test('小条摆哪儿：先贴着说的那样东西下面，再上面；太大、占着了就停在底边，一条条往上摞；左右不出去', () => {
  const room = { x: 10, y: 10, w: 380, h: 580 };
  const put = (about, busy = []) => placeStrip({ w: 200, h: 36, about, room, busy });
  const about = { x: 100, y: 200, w: 100, h: 50 };
  assert.deepEqual(put(about), { x: 50, y: 258, w: 200, h: 36 });
  assert.deepEqual(put(about, [put(about)]), { x: 50, y: 156, w: 200, h: 36 }, '下面有一条了');
  const low = { x: 100, y: 540, w: 100, h: 40 };
  assert.equal(put(low).y, 540 - 8 - 36, '下面出去了');
  assert.equal(put({ ...about, x: 0, w: 20 }).x, 10);
  assert.equal(put({ ...about, x: 380, w: 20 }).x, 190);
  const bottom = { x: 100, y: 554, w: 200, h: 36 };
  assert.deepEqual(put(null), bottom);
  assert.deepEqual(put({ ...room }), bottom, '整张不贴着');
  const second = put(null, [bottom]);
  assert.equal(second.y, bottom.y - 42);
  assert.equal(put(null, [bottom, second]).y, bottom.y - 84);
});

// 每种格式都用的几样

const one = (name, more) => ({ name, title: name, say: `要${name}`, back: 'edit', ...more });
const rowOf = (name, words, more) => ({ name, title: name, description: name, on: ['photo'], words, ...more });

test('两个词能不能一起要：同一行标着同一个 one 的不能；另存一份的和谁都不能；和自己不算', () => {
  const { all } = createAsks([rowOf('a', [one('热', { one: 'temp' }), one('冷', { one: 'temp' }), one('亮')]), rowOf('b', [one('暖', { one: 'temp' }), one('存', { back: 'copy' }), one('另存', { back: 'copy' })])]);
  const word = (id) => all.find((found) => found.id === id);
  const both = (a, b) => { assert.equal(clash(word(a), word(b)), clash(word(b), word(a))); return clash(word(a), word(b)); };
  assert.deepEqual([both('a.热', 'a.冷'), both('a.热', 'a.亮'), both('a.热', 'b.暖'), both('a.亮', 'b.存'), both('b.存', 'b.另存'), both('b.存', 'b.存')], [true, false, false, true, true, false]);
});

test('表最多几行几词由表自己给；不给的是六行五词', () => {
  const rows = (n, words) => Array.from({ length: n }, (_, r) => rowOf(`r${r}`, Array.from({ length: words }, (_, w) => one(`${r}${w}`))));
  const four = { most: { rows: 4, words: 4 } };
  assert.deepEqual(createAsks(rows(4, 4), four).check(), []);
  assert.deepEqual(createAsks(rows(5, 4), four).check(), ['photo 有 5 行']);
  assert.deepEqual(createAsks(rows(1, 5), four).check(), ['photo 的 r0 超过 4 个词']);
  assert.deepEqual(createAsks(rows(6, 5)).check(), []);
  assert.deepEqual(createAsks([{ ...rowOf('copy', [one('甲')]), title: '另存一份' }]).check(), ['copy 的行名「另存一份」过了三个字，卡片上要折行']);
});

test('三种回答：用不上的不出，一行都用不上就没有这一行；差一步的照摆，可是不算认出来', () => {
  const table = createAsks([rowOf('a', [one('能'), one('不能'), one('差一步')]), rowOf('b', [one('也不能')])]);
  const useful = (id) => ({ 'a.能': true, 'a.差一步': '先选一段字' })[id] ?? false;
  assert.deepEqual(table.rowsFor('photo', useful).map(({ name, words }) => [name, ids(words)]), [['a', ['a.能', 'a.差一步']]]);
  assert.equal(table.rowsFor('photo').length, 2, '不问就都在');
  assert.deepEqual(table.asksIn('要能，要不能，要差一步。', 'photo', useful).words, ['a.能']);
});

test('两颗整的：哪一类有哪颗由表给；用不上的不出；没有的那颗，打一样的字也只是一句话', () => {
  const table = createAsks([rowOf('a', [one('能')])], { see: ['photo', 'whole'], dials: ['photo'] });
  assert.deepEqual([table.wholeFor('photo'), table.wholeFor('whole'), table.wholeFor('text')], [['see', 'dials'], ['see'], []]);
  assert.deepEqual(table.wholeFor('photo', (id) => id !== 'see'), ['dials']);
  assert.deepEqual(table.wholeFor('photo', (id) => (id === 'dials' ? '先选一块' : false)), ['dials'], '差一步的照摆');
  assert.deepEqual([table.asksIn(WHOLE_ASKS.dials, 'photo').words, table.asksIn(WHOLE_ASKS.dials, 'whole').words], [['dials'], []]);
  assert.deepEqual(table.asksIn(WHOLE_ASKS.see, 'photo', () => '差一步').words, []);
  assert.deepEqual(createAsks([rowOf('a', [one('能')])]).wholeFor('photo'), ['see', 'dials'], '不给的两颗都有');
});

test('小条：回话里给了新文件才有「打开」，话里的链接只写字；人又说过话、只提到文件的没有', () => {
  const done = (messages, facts) => strip({ messages, agent: { status: 'replied' }, round: round({ state: 'done', endedAt: '3', before: 2 }), ...facts });
  const made = { ...answer('放在[横版](稿/横版.png)里了，https://example.com。'), files: [{ path: '稿/横版.png' }] };
  assert.deepEqual(done([said('另存一份'), made]), { state: 'done', lead: '', text: '放在横版里了，https://example.com。', acts: ['open', 'back'] });
  assert.deepEqual(done([said('另存一份'), made], { left: 1, panel: 'pick' }).acts, ['see', 'pick', 'open', 'back']);
  assert.deepEqual(done([said('另存一份'), answer('照着[原来的](原来.png)改的')]), { state: 'done', lead: '', text: '照着[原来的](原来.png)改的', acts: ['back'] });
  assert.deepEqual(done([said('另存一份'), made, said('再改一下'), answer('改了')]).acts, ['back']);
  assert.deepEqual(done([said('另存一份'), made, answer('又补了一句')]).acts, ['back'], '只看最后一句');
});

test('小条：回话照正在说的那一轮挑：上一轮迟到的那句、它给的新文件不算这一轮的；没记轮次的老话照位置认', () => {
  const ask = said('另存一份'), of = (n, text, path) => ({ ...answer(text), item: `t1#${n}`, ...(path ? { files: [{ path }] } : {}) });
  const done = (messages, n = 2) => { const { text, acts } = strip({ messages, agent: { status: 'replied' }, round: round({ item: `t1#${n}`, state: 'done', endedAt: '3' }) }); return [text, acts.join()]; };
  const [first, second, late] = [of(1, '甲好了'), of(2, '乙好了', '乙.md'), of(1, '甲在这儿', '甲.md')];
  assert.deepEqual(done([ask, first, ask, second, late]), ['乙好了', 'open']);
  assert.deepEqual(done([ask, first, ask, of(2, '乙好了'), late]), ['乙好了', '']);
  assert.deepEqual(done([ask, first, ask, late]), ['做完了', ''], '这一轮还没有回话');
  assert.deepEqual(done([ask, first, ask, late, second]), ['乙好了', 'open']);
  assert.deepEqual(done([ask, late, ask], 1), ['甲在这儿', 'open'], '还说着第一轮，人又说了一句也是它的');
  const old = { ...answer('老话'), files: [{ path: '老.md' }] };
  assert.deepEqual(done([ask, first, ask, old, late]), ['老话', 'open']);
  assert.deepEqual(done([ask, old, ask, late]), ['做完了', '']);
});

test('底下那张卡片盖多高：手机和窄窗算，宽窗不算；差一点的不重摆；说着的那处露出来', (t) => {
  const none = class { observe() {} unobserve() {} disconnect() {} }, kept = [globalThis.ResizeObserver, globalThis.window];
  t.after(() => { [globalThis.ResizeObserver, globalThis.window] = kept; });
  [globalThis.ResizeObserver, globalThis.window] = [none, {}];
  let full = null, top = null, high = 800; // 卡片的上边在哪，没有卡片是 null；内容多高
  const log = [], ask = { store: { getState: () => ({ full }) } };
  const card = { getBoundingClientRect: () => ({ top }) }, content = { ownerDocument: { querySelector: () => (top === null ? null : card) }, getBoundingClientRect: () => ({ bottom: 800, height: high }) };
  const look = (room) => { log.length = 0; room.look(); return [room.covers(), ...log]; };
  const open = (touch, wide) => makeRoom({ ask, chrome: { layout: { get: () => ({ wide }) } }, content, touch, who: ({ anchor }) => anchor, again: () => log.push('摆'), expose: (said) => log.push(said.anchor) });
  for (const [touch, wide, covers] of [[true, false, true], [false, false, true], [false, true, false]]) {
    [full, top] = [null, null];
    const room = open(touch, wide);
    assert.deepEqual(look(room), [0], '没开着');
    [full, top] = [{ anchor: '甲' }, 500];
    assert.deepEqual(look(room), covers ? [300, '摆', '甲'] : [0]);
    top = 490;
    assert.deepEqual(look(room), covers ? [300] : [0], '差十点');
    top = 450;
    assert.deepEqual(look(room), covers ? [350, '摆', '甲'] : [0]);
    high = 500;
    assert.deepEqual(look(room), covers ? [350, '甲'] : [0], '键盘上来，画面矮了：再露一次');
    high = 800;
    look(room);
    full = { anchor: '乙' };
    assert.deepEqual(look(room), covers ? [350, '乙'] : [0], '说的换了');
    full = { anchor: '' };
    assert.deepEqual(look(room), covers ? [350] : [0], '整份的没有哪儿要露');
    full = null;
    assert.deepEqual(look(room), covers ? [0, '摆'] : [0]);
    room.stop();
  }
});
