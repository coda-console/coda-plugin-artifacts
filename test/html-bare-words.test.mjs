// 网页里的一处要么落在某个标签里，要么是整个网页：外面没有标签的几个字指不到，助手指它当场退回、什么都不记。
// 账上还有只记着字的旧记录：助手照样说得出原话，页面当整页画。
import assert from 'node:assert/strict';
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';
import { htmlFormat } from '../plugin/lib/formats/html.mjs';
import { wordsSpot } from '../plugin/lib/formats/text-places.mjs';
import { anchorOf } from '../plugin/lib/html/anchor.mjs';
import { pageOf } from '../plugin/lib/html/page.mjs';
import { pageComments, pageTools } from '../plugin/view/host/capabilities/page-comments.mjs';
import { loadLib, startEnv } from './support/env.mjs';
import { htmlPicks, moduleSide } from './support/html-picks.mjs';
import { setup, workspaceOf } from './support/mock-coda.mjs';

const lib = await loadLib();
const FILE = 'bare.html';
const PAGE = '<!doctype html>\n<meta charset="utf-8">\n这是一行不套任何标签的字。\n<p>另一段，套了标签。</p>\n';
const WORDS = '不套任何标签';
const NOWHERE = { code: 'invalid', message: /^「不套任何标签」外面没有标签，网页里指不到。先给它套一层标签，或者指整个网页（at 写「文件名#」）。什么都没记/ };
const PANEL = { title: '间距', compute: '() => []', controls: [{ id: 'gap', kind: 'toggle', label: '间距', value: false }] };
/** 账上的旧记录：只记着字。 */
const old = () => wordsSpot(PAGE, { start: PAGE.indexOf(WORDS), end: PAGE.indexOf(WORDS) + WORDS.length });
const paragraph = () => anchorOf(PAGE, pageOf(PAGE).elements.find((one) => one.tag === 'p').n);

async function opened(t) {
  const { workspace, state } = await setup();
  await writeFile(join(workspace, FILE), PAGE);
  const env = await startEnv({ lib, workspace, state, threads: { s1: workspaceOf(workspace) }, open: false });
  t.after(() => env.buffer.close().catch(() => {}));
  const { id } = await env.buffer.open({ session: 's1', path: FILE });
  return { ...env, id, threads: async () => (await env.call('threads', { file: FILE })).threads };
}

test('助手指外面没有标签的几个字：提问、给面板、指一下都退回，一条批注都不新开', async (t) => {
  const env = await opened(t);
  const at = [WORDS];
  await assert.rejects(env.call('point', { file: FILE, at, say: '要改吗', choices: ['改', '不改'] }), NOWHERE);
  await assert.rejects(env.call('propose', { file: FILE, at: WORDS, ...PANEL }), NOWHERE);
  await assert.rejects(env.call('point', { file: FILE, at }), NOWHERE);
  // 照旧记录的地址指、给面板，也一样。
  await env.comments.create(env.id, { anchor: '', label: old().label, location: old().location, text: '早先说的' });
  const [{ places: [{ at: address }] }] = await env.threads();
  assert.match(address, /text\/body\[\d+:\d+\]「不套任何标签」$/);
  for (const given of [address, `${(await env.threads())[0].id}:1`]) {
    await assert.rejects(env.call('point', { file: FILE, at: given, say: '要改吗', choices: ['改', '不改'] }), NOWHERE);
  }
  assert.equal((await env.threads()).length, 1);
  // 退回那句话里给的另一条路走得通。
  await env.call('point', { file: FILE, at: `${FILE}#`, say: '要改吗', choices: ['改', '不改'] });
  assert.equal((await env.threads()).length, 2);
});

test('只记着字、外面有标签的旧记录：和手写地址一样落在包住它的元素上，指得回', async (t) => {
  const env = await opened(t);
  const at = PAGE.indexOf('另一段');
  const record = wordsSpot(PAGE, { start: at, end: at + 3 });
  const { id } = await env.comments.create(env.id, { anchor: '', label: record.label, location: record.location, text: '早先说的' });
  // 单纯指一下：亮在那几个字上，不是整个网页。画面报着开着这份文件，指的才亮得出来。
  await env.svc('POST', `/files/${env.id}/focus`, { view: 'v1', n: 1, session: 's1', visible: true, idle: 0, version: 1 });
  assert.equal((await env.call('point', { file: FILE, at: `${id}:1` })).shown, true);
  const [spot, ...others] = (await env.svc('GET', `/files/${env.id}/focus?session=s1&view=v1`)).body.point.spots;
  const written = htmlFormat.tell(spot.location, new Map([['text/body', { text: PAGE }]]));
  assert.deepEqual([others.length, written.path, written.words], [0, ['dom', 'n1'], '另一段']);
  assert.equal(PAGE.slice(PAGE.indexOf('<p>')).slice(...written.blocks[0].split(':').map(Number)), '另一段', '圈的是那几个字，不是整段');
  await env.call('point', { file: FILE, at: `${id}:1`, say: '要改吗', choices: ['改', '不改'] });
  const asked = (await env.threads()).find((one) => one.id !== id);
  assert.match(asked.places[0].at, /^bare\.html@\d+#dom\/n1\[\d+:\d+\]「另一段」$/);
  // 记下以后前面添了字：照它现在在正文里的位置认，不照记着的数。
  const now = PAGE.replace('<p>', '<p>开头添的字。</p>\n<p>');
  const documents = new Map([['text/body', { text: now }]]);
  const told = htmlFormat.tell(htmlFormat.readPlace([{ location: record.location }], documents).location, documents);
  assert.deepEqual([told.path, told.words], [['dom', 'n2'], '另一段']);
});

test('账上的旧记录：页面当整个网页，列表里哪一条都不少、不报错', async (t) => {
  const side = moduleSide();
  const thread = (id, label, location, places) => ({ id, label, location, ...(places ? { places } : {}), status: 'open', messages: [{ id: 'm', author: { kind: 'person', name: '我' }, text: '看这里', at: '' }] });
  const stored = [
    thread('t1', old().label, old().location),
    thread('t2', '「另一段」 等 2 处', paragraph(), [old().location]),
    thread('t3', '正文', paragraph()),
  ];
  side.threads.push(...await pageComments({ list: async () => stored, onChange: () => () => {} }).list());
  assert.deepEqual(side.threads.map((one) => one.anchor === ''), [true, false, false]);
  assert.equal(side.threads[1].places[0].anchor, '');
  const w = await htmlPicks(t, { text: PAGE, side });
  for (const one of w.now().threads) {
    assert.deepEqual(w.remarks.notes(w.remarks.placesOf(one)), [], one.id);
    assert.deepEqual([w.remarks.said(one), w.remarks.cardNotes(one)], [null, []], one.id);
    for (const anchor of w.remarks.placesOf(one)) assert.doesNotThrow(() => pageTools.target(PAGE, anchor));
  }
  assert.deepEqual(pageTools.target(PAGE, side.threads[0].anchor), { sure: 'exact', at: null });
  // 助手指着旧记录那一处时，画面照位置直接认（html-editor 的 focus.ts），不经批注那一路。
  assert.deepEqual(pageTools.target(PAGE, JSON.stringify(old().location)), { sure: 'exact', at: null });
});
