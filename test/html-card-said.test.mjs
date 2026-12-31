// 网页批注指的东西改了、没了，卡片上说原来是什么：和助手听到的（formats/html-places.mjs 的 tell）同一处、同一句。
// 卡片那一行、下面各占一行的提示是 html-editor 的 remarks.ts 答的；换算和认锚是真的，框和模块是假的（support/html-picks.mjs）。
import assert from 'node:assert/strict';
import test from 'node:test';
import { htmlFormat } from '../plugin/lib/formats/html.mjs';
import { anchorAround, anchorOf } from '../plugin/lib/html/anchor.mjs';
import { pageOf } from '../plugin/lib/html/page.mjs';
import { TEXT_PATH } from '../plugin/lib/formats/text-file.mjs';
import { pageTools } from '../plugin/view/host/capabilities/page-comments.mjs';
import { htmlPicks, moduleSide } from './support/html-picks.mjs';

const PAGE = `<!doctype html>
<html><body>
<section><h3>团队版</h3><p>十个人以内，共用一份账单。</p></section>
<section><h3>个人版</h3><p>只给自己用。</p></section>
<div class="note">今天十八点以前订的，当晚发货。</div>
</body></html>`;
const without = (part) => PAGE.replace(part, '');
const element = (tag, times = 1) => pageOf(PAGE).elements.filter((one) => one.tag === tag)[times - 1];
const words = (quote) => anchorAround(PAGE, PAGE.indexOf(quote), PAGE.indexOf(quote) + quote.length);
const heading = (times = 1) => anchorOf(PAGE, element('h3', times).n);
/** 点在一块里面的空处。 */
const blank = (tag) => anchorOf(PAGE, element(tag).n, { view: { empty: true, at: [0.5, 0.5], of: [300, 40], wide: 700 } });
const GONE = '原来那一处没了';
const REWORDED = '这几个字已经改掉了';

/** 页面上留着一条指着 `locations` 的批注，然后网页改成 `next`：卡片上的那一行、下面的提示，「全部批注」里那一行后面接的话。 */
async function card(t, locations, next) {
  const [anchor, ...others] = locations.map((one) => JSON.stringify(one));
  const side = moduleSide();
  side.threads.push({
    id: 't1', anchor, label: pageTools.label(PAGE, anchor), ...(others.length > 0 ? { places: others.map((one) => ({ anchor: one })) } : {}),
    location: {}, status: 'open', messages: [{ id: 'm', author: { kind: 'person', name: '我' }, text: '看这里', at: '' }],
  });
  const w = await htmlPicks(t, { text: PAGE, side });
  const [thread] = w.now().threads;
  if (next !== undefined) w.write(next);
  const line = w.remarks.said(thread);
  return { line: line && line.before + line.said + line.after, notes: w.remarks.cardNotes(thread), row: w.remarks.notes(w.remarks.placesOf(thread)), title: pageTools.label(w.file, next === undefined ? anchor : pageTools.kept(anchor, PAGE, next, anchor)) };
}
const told = (location, text) => htmlFormat.tell(location, new Map([[TEXT_PATH, { text }]]));

test('指着几个字，字删掉了、装着它的元素还在：卡片和助手都说这几个字没了，不说「可能是这一处」', async (t) => {
  const location = words('共用一份账单');
  const next = without('，共用一份账单');
  assert.deepEqual([told(location, next).gone, told(location, next).note.split('；')[0]], [true, '原来说的是「共用一份账单」']);
  assert.deepEqual(await card(t, [location], next), { line: REWORDED, notes: [], row: [REWORDED], title: '「共用一份账单」' });
});

test('指着几个字，连元素一起删掉了：只有那一行，不另说「原来那一处没了」', async (t) => {
  const next = without('<p>十个人以内，共用一份账单。</p>');
  assert.deepEqual(await card(t, [words('共用一份账单')], next), { line: REWORDED, notes: [], row: [REWORDED], title: '「共用一份账单」' });
});

test('指着几个字，字改过了：卡片写原来说的是什么', async (t) => {
  const next = PAGE.replace('共用一份账单', '共用一张账单');
  const got = await card(t, [words('共用一份账单')], next);
  assert.deepEqual([got.line, got.title], ['原来说的是「共用一份账单」', '「共用一张账单」']);
});

test('字里有实体：卡片上照画面上看到的写', async (t) => {
  const page = PAGE.replace('只给自己用', '只给自己 &amp; 家人用');
  const at = page.indexOf('自己 &amp; 家人');
  const location = anchorAround(page, at, at + '自己 &amp; 家人'.length);
  assert.equal(pageTools.was(page.replace('自己 &amp; 家人', ''), JSON.stringify(location)).words, '自己 & 家人');
});

test('没改过的、整份网页的不说', async (t) => {
  assert.equal((await card(t, [words('共用一份账单')])).line, null);
  assert.equal((await card(t, [heading()])).line, null);
  assert.equal(pageTools.was(PAGE, ''), null);
});

test('指着整个元素，它没了：标题里已经引着它的字，不再重复一遍', async (t) => {
  const next = without('<section><h3>团队版</h3><p>十个人以内，共用一份账单。</p></section>');
  assert.deepEqual(await card(t, [heading()], next), { line: null, notes: [GONE], row: [GONE], title: '标题「团队版」' });
});

test('指着整个元素，它没了、标题里没有它的字：说和助手听到的同一句', async (t) => {
  const location = blank('div');
  const next = without('<div class="note">今天十八点以前订的，当晚发货。</div>');
  const line = '原来是 <div>「今天十八点以前订的，当晚发货。」';
  assert.ok(told(location, next).note.split('；').includes(line), told(location, next).note);
  const got = await card(t, [location], next);
  assert.deepEqual([got.line, got.notes], [line, [GONE]]);
  assert.match(got.title, /^第 \d+ 行 <div> 的空白处$/);
});

test('说着几处的：头一处没了、别处还在，卡片上不说整条没了；全没了才说头一处原来是什么', async (t) => {
  const div = '<div class="note">今天十八点以前订的，当晚发货。</div>';
  const locations = [blank('div'), heading(2)];
  const some = await card(t, locations, without(div));
  assert.deepEqual([some.line, some.notes.includes(GONE)], [null, false]);
  assert.deepEqual(await card(t, locations, without(div).replace(/<section><h3>个人版.*<\/section>\n/, '')).then((got) => [got.line, got.notes]), ['原来是 <div>「今天十八点以前订的，当晚发货。」', [GONE]]);
});

test('说着几处的：头一处的几个字没了、元素还在，卡片头是「说的是几处」，那一行引着原话才认得出是哪一处', async (t) => {
  const got = await card(t, [words('共用一份账单'), heading(2)], without('，共用一份账单'));
  assert.deepEqual([got.line, got.notes.includes(GONE)], ['原来说的是「共用一份账单」，这几个字已经改掉了', false]);
});

test('说着几处的几个字都没了：那一行说了，下面不重说；「全部批注」那一行也说字改掉了', async (t) => {
  const got = await card(t, [words('共用一份账单'), words('只给自己用')], without('，共用一份账单').replace('只给自己用', ''));
  assert.deepEqual([got.line, got.notes, got.row], ['原来说的是「共用一份账单」，这几个字已经改掉了', [], [REWORDED]]);
});
