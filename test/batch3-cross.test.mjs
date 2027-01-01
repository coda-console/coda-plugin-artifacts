// 三样东西凑到一起的地方：断网时的规矩、网页卡片、对几个字说一句。每一条都同时用到其中两样。
import assert from 'node:assert/strict';
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';
import { cellName, pageKey, partText, withBoot } from '../plugin/lib/oa/board-core.mjs';
import { fileDir } from '../plugin/lib/files.mjs';
import { boardFormat } from '../plugin/lib/formats/board.mjs';
import { normalizedElement } from '../plugin/lib/formats/board-elements.mjs';
import { locate, makeAnchor, saidBefore, saying } from '../plugin/lib/text/anchor.mjs';
import { createCapabilities } from '../plugin/view/host/capabilities/index.mjs';
import { textTools } from '../plugin/view/host/capabilities/words.mjs';
import { ArtifactError } from '../plugin/view/host/errors.mjs';
import { baselineEnv } from './support/baseline.mjs';
import { editorSource } from './support/editor.mjs';
import { loadLib, startEnv } from './support/env.mjs';
import { setup, workspaceOf } from './support/mock-coda.mjs';
import { start } from './support/view-db.mjs';
import { linesOf } from '../plugin/lib/place.mjs';

const person = (env, writes, more = {}) => env.buffer.write(env.id, writes, { actor: 'person', session: 's1', ...more });
const update = (id, patch) => ({ op: 'update', path: `elements/${id}`, patch });
const documentOf = async (env, path) => (await env.buffer.snapshot(env.id)).documents.find((one) => one.path === path)?.data;
const element = async (env, id) => {
  const data = await documentOf(env, `elements/${id}`);
  return data && normalizedElement(id, data);
};
const threadOf = async (env, thread) => (await env.comments.list(env.id)).threads.find((one) => one.id === thread.id);
/** 账上这条指着的几个字现在是什么。 */
async function points(env, thread) {
  const { location } = await threadOf(env, thread);
  const text = partText(await element(env, location.ids[0]), location.part);
  const found = text === null ? null : locate(text, location.text);
  const words = found && text.slice(found.start, found.end);
  return { words, said: found ? saidBefore(location.text, words) : location.text.said, lost: location.text.lost === true };
}

const PAGE = '<!doctype html><title>进度</title><p>本周完成两项</p><script>document.body.dataset.ran = 1</script>';
const NOTE = { type: 'note', x: 1200, y: 0, w: 260, h: 220, color: 'yellow', text: '我们下周三发版' };
const CARD = { type: 'html', x: 1600, y: 0, w: 480, h: 320, html: PAGE };

async function board(t) {
  const env = await baselineEnv(t);
  await person(env, [{ op: 'set', path: 'elements/wn', data: NOTE, ifMatch: null }, { op: 'set', path: 'elements/wh', data: CARD, ifMatch: null }]);
  return env;
}
async function aboutWords(env, words) {
  const text = partText(await element(env, 'wn'), 'text');
  const at = text.indexOf(words);
  return env.comments.create(env.id, { anchor: '#wb-wn', label: words, location: { ids: ['wn'], part: 'text', text: saying(makeAnchor(text, at, at + words.length), words) }, text: '定了吗' });
}
const aboutCard = (env) => env.comments.create(env.id, { anchor: '#wb-wh', label: '网页「进度」', location: { ids: ['wh'] }, text: '数字对吗' });

test('同一块板上卡片的批注和字上的批注：一批改动里两样都动，撤销以后都回到原样', async (t) => {
  const env = await board(t);
  const [words, card] = [await aboutWords(env, '下周三'), await aboutCard(env)];
  const before = [await threadOf(env, words), await threadOf(env, card)];

  await person(env, [update('wn', { text: '我们尽快发版' }), update('wh', { html: PAGE.replace('两项', '三项'), x: 1700 })]);
  assert.deepEqual(await points(env, words), { words: '尽快', said: '下周三', lost: false });
  assert.deepEqual((await threadOf(env, card)).location, before[1].location, '卡片当一样东西说，里面的字变了批注不记东西');
  assert.deepEqual(boardFormat.tell((await threadOf(env, card)).location), { docs: ['elements/wh'], moves: false, path: ['elements', 'wh'] });

  await person(env, [update('wn', { text: NOTE.text }), update('wh', { html: PAGE, x: CARD.x })]);
  assert.deepEqual(await points(env, words), { words: '下周三', said: null, lost: false });
  assert.deepEqual((await threadOf(env, card)).location, before[1].location);
  // 给助手的那封信：字上的说字，卡片的说元素。
  const documents = new Map([['elements/wn', await element(env, 'wn')], ['elements/wh', await element(env, 'wh')]]);
  const where = async (thread) => linesOf(boardFormat, await threadOf(env, thread), { file: 'board.board.json', v: 1, documents });
  assert.match((await where(words))[0].at, /#elements\/wn\/text\[\d+:\d+\]「下周三」$/);
  const [said] = await where(card);
  assert.equal(said.at, 'board.board.json@1#elements/wh');
  assert.doesNotMatch(said.note, /本周完成两项」|现在是/);
});

test('断网时的原样重发，中间模块停过一回：认出写进去过，字上的批注不往回挪', async (t) => {
  const { workspace, state, file } = await setup();
  const lib = await loadLib();
  const threads = { s1: workspaceOf(workspace) };
  const first = { ...(await startEnv({ lib, workspace, state, threads })), file };
  await person(first, [{ op: 'set', path: 'elements/wn', data: NOTE, ifMatch: null }]);
  const words = await aboutWords(first, '下周三');
  const batch = [update('wn', { text: '我们下周四发版' })];
  await person(first, batch, { writeId: 'view-a-1' });
  assert.equal((await points(first, words)).words, '下周四');
  await person(first, [update('wn', { text: '我们下周五发版' })]);
  await first.buffer.flush(first.id);
  await first.buffer.close();

  const again = await startEnv({ lib, workspace, state, threads });
  t.after(() => again.buffer.close().catch(() => {}));
  const receipt = await person(again, batch, { writeId: 'view-a-1' });
  assert.equal(receipt.recorded, true);
  assert.equal((await documentOf(again, 'elements/wn')).text, '我们下周五发版', '重发不把别人之后的改动盖回去');
  assert.deepEqual(await points(again, words), { words: '下周五', said: '下周三', lost: false });
});

test('批注账读坏了：跟着改动挪时和列出时的报错都不带账里的正文', async (t) => {
  const { workspace, state, file } = await setup();
  const lib = await loadLib();
  const threads = { s1: workspaceOf(workspace) };
  const first = { ...(await startEnv({ lib, workspace, state, threads })), file };
  await person(first, [{ op: 'set', path: 'elements/wn', data: NOTE, ifMatch: null }, { op: 'set', path: 'elements/wh', data: CARD, ifMatch: null }]);
  await aboutCard(first);
  await first.buffer.flush(first.id);
  await first.buffer.close();
  const path = join(fileDir(state, first.id), 'comments.json');
  await writeFile(path, `机密正文 ${await readFile(path, 'utf8')}`);
  const again = await startEnv({ lib, workspace, state, threads });
  t.after(() => again.buffer.close().catch(() => {}));
  const warned = [];
  t.mock.method(console, 'warn', (...args) => warned.push(args.join(' ')));
  await person(again, [update('wn', { text: '我们下周四发版' })]);
  await assert.rejects(again.comments.list(again.id), (error) => !error.message.includes('机密正文'));
  assert.ok(warned.some((line) => line.includes('批注没跟上')), '挪的那一路确实读了账');
  assert.ok(!warned.some((line) => line.includes('机密正文')), warned.join('\n'));
});

test('接能力的那一处几套都在：网页卡片向服务要地址，链接按认好的类别开，读图失败照旧是编辑器认得的错', async (t) => {
  const { db, id, buffer } = await start(t);
  await buffer.write(id, [{ op: 'set', path: 'elements/wh', data: CARD, ifMatch: null }], { actor: 'person', session: 's1' });
  const before = globalThis.window;
  t.after(() => { globalThis.window = before; });
  const opened = [];
  globalThis.window = { coda: { embed: async (address) => ({ url: address }), open: async (address) => void opened.push(address) } };
  // 网页自己的 page 能力，和「开着的是哪个文件」（链接用）各是各的。
  const page = {};
  const { frames, links, localFiles, page: own } = createCapabilities({ db: db.capability, comments: null, id, session: 's1', page, opened: { path: 'a/b.html' } });
  assert.deepEqual([own === page, links.path], [true, 'a/b.html']);
  await links.open({ kind: 'web', url: 'https://example.com/' });
  assert.deepEqual(opened, ['https://example.com/']);
  const answer = await frames.start({ card: 'wh', run: 'pageaaaa', turn: 1, key: pageKey(PAGE), watching: [] });
  assert.match(answer.url, /\/cards\/wh\//);
  await assert.rejects(localFiles.readImage('/nowhere.png'), (error) => error instanceof ArtifactError);
});

test('产物里两套都在：卡片的引导脚本和指纹，指字的部件算法', () => {
  assert.ok(withBoot(PAGE, {}).length > PAGE.length);
  assert.match(pageKey(PAGE), /^[0-9a-z]{8,32}$/);
  assert.equal(partText(normalizedElement('wn', NOTE), 'text'), NOTE.text);
  assert.equal(partText(normalizedElement('wh', CARD), 'text'), null, '网页卡片没有可指的字');
  // 链接那支多认的几种地址，带字的链接照显示出来的字指。
  for (const url of ['coda://threads/abc', 'mailto:a@example.com', 'docs/plan.md']) {
    assert.equal(partText(normalizedElement('wl', { ...NOTE, text: `见 [清单](${url}) 吧` }), 'text'), '见 清单 吧', url);
  }
  assert.equal(typeof cellName, 'function');
});

// ---- 断线时对几个字说一句：话留着，关掉再开，补发时照锚的老规矩认 ----

const SHARED = 'globalThis.__batch3';
const at = (file) => `whiteboard-editor/src/${file}`;
const posting = editorSource({
  [at('services/session')]: `export const maybeSession = () => ${SHARED}.session;`,
  [at('services/sync')]: `export const syncForProposals = () => ${SHARED}.sync;`,
  [at('services/table-edits')]: 'export const flushTableCell = () => {};',
  [at('services/text-format')]: 'export const typingRoot = () => null;',
  [at('tools/gesture')]: 'export const elementIdAt = () => null;',
  [at('elements/surface-words')]: 'export const surfaceWords = () => null;',
  [at('state/board')]: `export const useBoard = { getState: () => ({ byId: ${SHARED}.byId }) };`,
  [at('state/camera')]: 'export const useCamera = { getState: () => ({ camera: { zoom: 1 } }) };',
  [at('state/measures')]: 'export const shownMeasures = () => new Map();',
  [at('state/shown-board')]: 'export const seenBoard = () => ({ elements: [], byId: new Map() });',
});
const { postingWords } = await posting(at('collab/say-words'));
const { createComments, localDrafts } = await editorSource({ 'runtime/src/index': 'export const useCapability = async () => null;' })('editor-kit/src/collab/comments');

/** 一页：控制器按白板的接法接着宿主，草稿走产品自己的那份存取（localStorage，外壳再兜到客户端）。 */
async function view(made) {
  const comments = createComments({
    parse: (anchor) => ({ anchor }),
    serialize: (anchor) => `${anchor.anchor}/${anchor.location?.part ?? ''}`,
    label: (anchor) => anchor.label,
    location: (anchor) => anchor.location ?? {},
    canComment: () => true,
    canSendToAgent: () => false,
    draftStore: () => localDrafts('batch3'),
  });
  const capability = {
    list: async () => [], onChange: () => () => {},
    create: async (input) => (made.push(input), { id: `t${made.length}`, anchor: input.anchor, status: 'open', location: input.location, messages: [] }),
  };
  await comments.start({ ...capability, create: postingWords(capability.create, () => comments.store.getState().draft?.location) });
  return comments;
}
const world = (text, taken) => (globalThis.__batch3 = {
  session: { words: textTools },
  byId: new Map([['wn', { id: 'wn', type: 'note', text }]]),
  sync: { settle: async () => taken },
});

test('断线时对几个字说一句：不建、话留着；关掉再开、别人改过字以后补发，跟到新字上；删掉了照原来的锚交', async (t) => {
  const kept = new Map();
  const had = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: { getItem: (key) => kept.get(key) ?? null, setItem: (key, value) => kept.set(key, value), removeItem: (key) => kept.delete(key) } });
  t.after(() => (had ? Object.defineProperty(globalThis, 'localStorage', had) : delete globalThis.localStorage));
  for (const [now, expected] of [
    ['我们尽快发版', { quote: '尽快', said: '下周三', lost: false }],
    ['我们发版', { quote: '下周三', said: '下周三', lost: false }], // 照原来的锚交，没了由模块照版本记录说（view-text-remarks.test.mjs）
  ]) {
    const seen = '我们下周三发版';
    const draft = { anchor: '#wb-wn', label: '便签里的「下周三」', location: { ids: ['wn'], part: 'text', text: JSON.parse(textTools.anchor(seen, { from: 2, to: 5 })), seen } };
    const made = [];
    world(seen, false); // 断着线：字交不上去
    let comments = await view(made);
    comments.store.getState().setDraft(draft);
    comments.store.getState().writeDraft(draft, '这个日子定了吗');
    assert.equal(await comments.create(comments.store.getState().draft, '这个日子定了吗', { send: false }), false);
    assert.equal(made.length, 0, '没存上不建');
    comments.stop();

    world(now, true); // 重开：连上了，字已经被别人改过
    comments = await view(made);
    const [restored] = comments.store.getState().drafts;
    assert.equal(restored?.text, '这个日子定了吗', '话还在');
    comments.store.getState().setDraft(restored.anchor);
    assert.equal(await comments.create(comments.store.getState().draft, restored.text, { send: false }), true);
    const { text } = made[0].location;
    assert.deepEqual({ quote: text.quote, said: text.said, lost: text.lost === true }, expected);
    assert.ok(!('seen' in made[0].location));
    assert.equal(typeof made[0].operation, 'string', '等字存上的那一层把编号带过去');
    comments.stop();
    kept.clear();
  }
});

test('断网时一批写要很久才放弃：指字那一句最多等 10 秒就说没存上，之后存上了也不补发', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const made = [];
  let finish;
  world('我们下周三发版', true);
  globalThis.__batch3.sync = { settle: () => new Promise((done) => { finish = done; }) };
  const location = { ids: ['wn'], part: 'text', text: JSON.parse(textTools.anchor('我们下周三发版', { from: 2, to: 5 })), seen: '我们下周三发版' };
  const send = postingWords(async (input) => made.push(input), () => location);
  let outcome = null;
  const sent = send({ text: '定了吗', location }).then(() => (outcome = '发了'), (error) => (outcome = error.message));
  const turn = () => new Promise((done) => setImmediate(done));
  await turn();
  t.mock.timers.tick(9_999);
  await turn();
  assert.equal(outcome, null, '10 秒以内接着等');
  t.mock.timers.tick(1);
  await turn();
  assert.match(outcome ?? '还在等', /字还没存上/);
  finish(true);
  await sent;
  await turn();
  assert.equal(made.length, 0);
});
