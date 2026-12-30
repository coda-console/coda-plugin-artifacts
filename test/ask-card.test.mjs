// 「请助手做」页面这边的几样纯函数：词表怎么认词、加词、拿词、搜词；交出去以后小条写什么、摆在哪儿。
import assert from 'node:assert/strict';
import test from 'node:test';
import { editorSource } from './support/editor.mjs';

const load = editorSource();
const { addTo, createAsks, dropFrom, PICK, WHOLE_ASKS } = await load('editor-kit/src/ask/table');
const { IMAGE_ASKS } = await load('editor-kit/src/ask/image');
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
