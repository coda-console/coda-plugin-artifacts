// 读、写、看是哪种文件都用的一套（0.2.10 改的名）：发给助手的每一处拼出来的工具名都在清单里，插件里不再提旧名，新的几种回答。
import assert from 'node:assert/strict';
import { mkdir, readFile, readdir, rm, symlink, writeFile } from 'node:fs/promises';
import { dirname, join, relative } from 'node:path';
import test from 'node:test';
import { TELL_LIMIT, askText, deliveryText } from '../plugin/lib/comments.mjs';
import { ARTIFACT_KIND, TEXT_KIND } from '../plugin/lib/protocols.mjs';
import { formatOf } from '../plugin/lib/formats/index.mjs';
import { RENAMED_FILE, RENAMED_LINE, createRenamed } from '../plugin/lib/renamed.mjs';
import * as main from '../plugin/main.mjs';
import { baselineEnv } from './support/baseline.mjs';
import { failRead, failReaddir } from './support/faults.mjs';
import { FILE, loadLib, startEnv } from './support/env.mjs';
import { PLUGIN, mockCoda, request, setup, tempDir, workspaceOf } from './support/mock-coda.mjs';

const manifest = JSON.parse(await readFile(join(PLUGIN, 'package.json'), 'utf8'));
// 自己写的部分：view、lib/oa、lib/parse5 是构建出来的和第三方的。
const BUILT = new Set(['view', 'lib/oa', 'lib/parse5']);
async function sources(dir = PLUGIN) {
  const found = [];
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (BUILT.has(relative(PLUGIN, path))) continue;
    if (entry.isDirectory()) found.push(...await sources(path));
    else if (/\.(mjs|json|md)$/.test(entry.name)) found.push([relative(PLUGIN, path), await readFile(path, 'utf8')]);
  }
  return found;
}
/** 旧名：三个白板工具、单数的读线程和读版本、那个协议。 */
const OLD = /(?<![A-Za-z0-9])board_(read|write|image|\*)|artifact_thread(?![s_])|artifact_version(?!s)|coda-artifacts\/board@|BOARD_KIND/;

test('插件里除了「旧名 → 新名」那一行，搜不到旧的工具名和旧协议', async () => {
  const found = (await sources()).flatMap(([file, text]) => text.replaceAll(RENAMED_LINE, '').split('\n').map((line, n) => (OLD.test(line) ? `${file}:${n + 1}: ${line.trim().slice(0, 100)}` : null)).filter(Boolean));
  assert.deepEqual(found, []);
});

test('代码里按协议和操作拼给助手的每个工具名，清单里都有、也开给会话', async () => {
  const opened = new Map(manifest.contributes.protocols.map((protocol) => [protocol.name, Object.values(protocol.permissions).flatMap((one) => (one.sessions ? [...one.operations ?? [], ...one.streams ?? []] : []))]));
  const kinds = { ARTIFACT_KIND, TEXT_KIND };
  const named = (await sources()).flatMap(([file, text]) => [...text.matchAll(/toolName\((\w+_KIND),\s*'(\w+)'\)/g)].map(([, kind, operation]) => ({ file, kind, operation })));
  assert.ok(named.length >= 10, `只扫到 ${named.length} 处`);
  for (const { file, kind, operation } of named) assert.ok(opened.get(kinds[kind])?.includes(operation), `${file}：${kind} 的 ${operation} 不是清单里开给会话的工具`);
});

test('看：只给 only 取得到图片元素的原图；整张、别的元素说白板还画不出来', async (t) => {
  const env = await baselineEnv(t);
  const look = (input) => env.mock.openStream(ARTIFACT_KIND, 'look', input, 's1');
  assert.equal((await look({ file: FILE, only: 'e12' })).status, 200);
  await assert.rejects(look({ file: FILE }), { code: 'invalid', message: /白板还画不出来/ });
  await assert.rejects(look({ file: FILE, only: 'e3' }), { code: 'invalid', message: /白板还画不出来/ });
  await assert.rejects(look({ file: FILE, only: 'zz' }), { code: 'not_found', message: '没有这个元素：zz' });
});

test('拿文档和网页去读、写、看：码还是 not_board，话里指到 text 那一对；那一对也不收的（链接两头不是一种）、别的文件照旧', async (t) => {
  const env = await baselineEnv(t);
  const workspace = dirname(env.file);
  await writeFile(join(workspace, 'a.md'), '# 一\n');
  await writeFile(join(workspace, 'b.html'), '<!doctype html><p>一</p>');
  for (const file of ['a.md', 'b.html', '还没有.md']) {
    await assert.rejects(env.call('read', { file }), { code: 'not_board', message: '文档和网页用 coda-artifacts_text_read' }, file);
    await assert.rejects(env.call('write', { file, writes: [{ op: 'delete', path: 'elements/e3' }] }), { code: 'not_board', message: '文档和网页用 coda-artifacts_text_write' }, file);
    await assert.rejects(env.mock.openStream(ARTIFACT_KIND, 'look', { file, only: 'e1' }, 's1'), { code: 'not_board', message: '文档和网页用 coda-artifacts_text_read' }, file);
  }
  // 写的是一种、链接指过去的是另一种：文字那一对同样不收，不指过去。
  await symlink(join(workspace, 'a.md'), join(workspace, 'alias.board.json'));
  await symlink(env.file, join(workspace, 'alias.md'));
  for (const file of ['alias.board.json', 'alias.md']) {
    const refused = { code: 'not_board', message: /不是白板文件，只收 \.board\.json$/ };
    await assert.rejects(env.call('read', { file }), refused, file);
    await assert.rejects(env.call('write', { file, writes: [{ op: 'delete', path: 'elements/e3' }] }), refused, file);
    await assert.rejects(env.mock.openStream(ARTIFACT_KIND, 'look', { file, only: 'e1' }, 's1'), refused, file);
    await assert.rejects(env.mock.invoke(TEXT_KIND, 'read', { file }, 's1'), { code: 'not_board' }, file);
  }
  await writeFile(join(workspace, 'c.txt'), '一');
  await assert.rejects(env.call('read', { file: 'c.txt' }), { code: 'not_board', message: '只能打开 .board.json 文件' });
});

test('读版本：给 version 没给 file 说清楚；线程和版本的两种读法按给没给那一项分', async (t) => {
  const env = await baselineEnv(t);
  await assert.rejects(env.call('versions', { version: 1 }), { code: 'invalid', message: /file/ });
  await env.call('read', { file: FILE });
  assert.equal((await env.call('versions', { file: FILE, version: 1 })).version, 1);
  assert.ok(Array.isArray((await env.call('versions', { file: FILE })).versions));
  const thread = await env.comments.create(env.id, { anchor: '', label: 'Whole board', text: '看看' });
  assert.equal((await env.call('threads', { file: FILE, thread: thread.id })).thread.id, thread.id);
  // 给了 thread 就是读那一条，status 不管。
  assert.equal((await env.call('threads', { file: FILE, thread: `${thread.id}#1`, status: 'resolved' })).thread.id, thread.id);
  assert.equal((await env.call('threads', { file: FILE })).threads.length, 1);
});

// ---- 老对话：换版后发给它的第一封信末尾带一次「旧名 → 新名」 ----

test('每份技能开头放一行「旧名 → 新名」', async () => {
  for (const skill of ['board', 'markdown', 'html']) {
    const text = await readFile(join(PLUGIN, 'skills', skill, 'SKILL.md'), 'utf8');
    assert.equal(text.split(/^---$/m)[2].split('\n').find((line) => line.trim()), RENAMED_LINE, skill);
  }
});

const lib = await loadLib();
const SESSIONS = ['s1', 'view', 'read', 'seen', 'basis', 'looked', 'fresh'];

/**
 * 换版前的状态目录：`read` 真读过一次白板；`seen`、`basis` 只在一种记录里有；`looked` 只在视图的读取位置里有（不是助手读的）。
 * `before` 在起 0.2.10 之前再动一下状态目录。回答起模块、发信的几样。
 */
async function upgraded(t, { before } = {}) {
  const { workspace, state } = await setup();
  const threads = Object.fromEntries(SESSIONS.map((session) => [session, workspaceOf(workspace)]));
  const old = await startEnv({ lib, workspace, state, threads });
  await old.call('read', { file: FILE }, 'read');
  await old.buffer.close();
  const dir = join(state, 'files', old.id);
  const at = new Date().toISOString();
  const seen = JSON.parse(await readFile(join(dir, 'seen.json'), 'utf8'));
  const basis = JSON.parse(await readFile(join(dir, 'runtime.json'), 'utf8'));
  seen.agents.seen = { version: 1, at };
  seen.views.looked = { version: 1, at };
  basis.sessions.basis = {};
  await writeFile(join(dir, 'seen.json'), JSON.stringify(seen));
  await writeFile(join(dir, 'runtime.json'), JSON.stringify(basis));
  await before?.({ state, dir });

  // `gone`：再也收不到的会话（归档了）。`receipt(会话, 信)`：回执什么时候来、送到了没有。
  const world = { told: [], reach: true, gone: new Set(), receipt: () => true, id: old.id };
  const mock = mockCoda({ state, threads, tell: async (session, text) => {
    const told = world.reach && !world.gone.has(session) && await world.receipt(session, text);
    if (told) world.told.push({ session, text });
    return { told };
  } });
  const post = (path, body) => request(mock.services.get('files'), 'POST', `/files/${old.id}/${path}`, body);
  world.start = async () => {
    await main.activate(mock.coda);
    await main.buffer.open({ session: 'view', path: FILE });
  };
  world.stop = async () => {
    await main.deactivate();
    await main.buffer.close();
  };
  /** 发一条批注给会话 `to`（视图开在会话 view 里），回答它收到的那封信。 */
  world.comment = async (to, text = '看看') => {
    const { thread } = await (await post('comments/create', { anchor: '', label: 'Whole board', text })).json();
    await post('comments/send', { thread: thread.id, session: 'view', to });
    return world.told.at(-1);
  };
  world.ask = async (to, text = '帮个忙') => {
    await post('ask', { session: 'view', to, request: { text } });
    return world.told.at(-1);
  };
  /** 助手 `asker` 问一句，人点了答法：这条交出时先给它。 */
  world.marked = async (asker) => {
    const { thread } = await mock.invoke(ARTIFACT_KIND, 'point', { file: FILE, at: ['e3'], say: `${asker} 问：这个还要吗？`, choices: ['保留'] }, asker);
    await post('comments/reply', { thread, text: '保留', choice: true, operation: `op-${asker}` });
    return thread;
  };
  /** 「全部发给助手」：没带记号的另写一条（`plain` 为真时），和给的几条一起交给 `to`；回答这一下各会话收到的信。 */
  world.handout = async (marked, to, { plain = false } = {}) => {
    const others = plain ? [(await (await post('comments/create', { anchor: '', label: 'Whole board', text: '顺带看看' })).json()).thread.id] : [];
    const threads = [...marked, ...others];
    await post('queue/add', { threads, session: 'view' });
    const from = world.told.length;
    const answer = await post('queue/handout', { threads, session: 'view', to });
    assert.equal(answer.status, 200, await answer.clone().text());
    return world.told.slice(from);
  };
  await world.start();
  t.after(() => world.stop().catch(() => {}));
  return world;
}
const tailed = (letter) => letter.text.endsWith(`\n\n${RENAMED_LINE}`);
const mentions = (letter) => letter.text.includes('旧名 → 新名');

test('换版前读过的会话，第一封信末尾带一次，批注和请求都算；没读过的不带', async (t) => {
  const world = await upgraded(t);
  for (const [session, send] of [['read', world.comment], ['seen', world.ask], ['basis', world.comment]]) {
    const first = await send(session);
    assert.equal(first.session, session);
    assert.ok(tailed(first), `${session} 的第一封信末尾没有那一行`);
    assert.ok(!mentions(await world.comment(session)), `${session} 的第二封批注信又带了`);
    assert.ok(!mentions(await world.ask(session)), `${session} 的请求又带了`);
  }
  // 只开着视图看过的、换版前没出现过的、发信的那一方，都不算。
  for (const session of ['looked', 'fresh', 'view']) assert.ok(!mentions(await world.comment(session)), session);
});

test('没送到的不算带过；重启以后照记着的来，新读过的会话不算老会话', async (t) => {
  const world = await upgraded(t);
  assert.ok(tailed(await world.comment('read')));
  world.reach = false;
  await world.comment('seen').catch(() => {});
  await world.ask('seen').catch(() => {});
  await world.stop();
  await world.start();
  world.reach = true;
  assert.ok(!mentions(await world.comment('read')), '带过的重启后又带了');
  assert.ok(tailed(await world.ask('seen')), '没送到过的，重启后该带');
  assert.ok(!mentions(await world.ask('seen')));
});

test('长到要截断的信带上那一行也不超过上限', async (t) => {
  const world = await upgraded(t);
  const long = 'long text '.repeat(400); // 一条批注至多 4096 字节
  for (const letter of [await world.comment('read', long), await world.ask('seen', long)]) {
    assert.ok(letter.text.length <= TELL_LIMIT, `${letter.text.length} 字`);
    assert.ok(tailed(letter));
  }
});

test('记录读不了的文件当没有会话，模块照起', async (t) => {
  const world = await upgraded(t, { before: async ({ dir }) => {
    await writeFile(join(dir, 'seen.json'), '{');
    await rm(join(dir, 'runtime.json'));
  } });
  assert.ok(!mentions(await world.comment('seen')));
});

test('固定部分刚好放得下、再加那一行放不下的信：照发，不带那一行', () => {
  const thread = { id: 't-1', anchor: '', label: 'x', location: {}, messages: [{ id: 'm', author: { kind: 'person' }, text: '看' }] };
  const letter = (length, footer) => deliveryText({
    letter: 'l-1', toolName: (kind, operation) => `tool_${operation}`, footer,
    items: [{ item: 't-1#1', path: 'p'.repeat(length), thread, documents: null, format: formatOf('a.board.json') }],
  });
  const fits = (length) => {
    try {
      return letter(length);
    } catch {
      return null;
    }
  };
  let low = 0;
  let high = TELL_LIMIT;
  while (low < high) {
    const mid = Math.ceil((low + high) / 2);
    if (fits(mid)) low = mid;
    else high = mid - 1;
  }
  assert.equal(letter(low, RENAMED_LINE), letter(low));
  assert.ok(letter(10, RENAMED_LINE).endsWith(`\n\n${RENAMED_LINE}`));
});

test('请求信：加上那一行正文就没处放的（文件路径极长），照发、不带那一行', () => {
  const letter = (length, footer, more) => askText({ path: `${'长'.repeat(length)}.board.json`, request: { text: '看', ...more }, format: formatOf('a.board.json'), toolName: (kind, operation) => `coda-artifacts_${kind.split('/')[1].split('@')[0]}_${operation}`, footer });
  assert.ok(letter(10, RENAMED_LINE).endsWith(`\n\n${RENAMED_LINE}`));
  let left = 0;
  for (let length = 3000; letter(length).length <= TELL_LIMIT; length += 1) for (const more of [{}, { context: { selected: ['e1', 'e2'], view: { selected: ['e1'] } } }]) {
    const plain = letter(length, undefined, more);
    if (plain.length > TELL_LIMIT) continue;
    const text = letter(length, RENAMED_LINE, more);
    assert.ok(text.length <= TELL_LIMIT, `路径 ${length} 字，信 ${text.length} 字`);
    assert.ok(text.includes('请求：看'), `路径 ${length} 字，请求没了`);
    if (text === plain) left += 1;
    else assert.ok(text.endsWith(`\n\n${RENAMED_LINE}`));
  }
  assert.ok(left > 0, '没走到放不下的那一段');
});

test('分成几封信交出：带不带那一行，按收到这一封的会话定；没收到信的不划掉', async (t) => {
  const world = await upgraded(t);
  // 两个老会话，各收一封、各带各的。
  const both = await world.handout([await world.marked('read')], 'seen', { plain: true });
  assert.deepEqual(both.map((letter) => [letter.session, tailed(letter)]).toSorted(), [['read', true], ['seen', true]]);
  for (const session of ['read', 'seen']) assert.ok(!mentions(await world.comment(session)), session);
  // 提问的是新会话、选中的是老会话：问话那一封不带，另一封带。
  const mixed = await world.handout([await world.marked('fresh')], 'basis', { plain: true });
  assert.deepEqual(mixed.map((letter) => [letter.session, mentions(letter)]).toSorted(), [['basis', true], ['fresh', false]]);
});

test('选中的会话这一次没收到信：它还欠着那一行', async (t) => {
  const world = await upgraded(t);
  // 全是带记号的：只有提问的那个收到信，选中的 `seen` 只是备用。
  const letters = await world.handout([await world.marked('read')], 'seen');
  assert.deepEqual(letters.map((letter) => [letter.session, tailed(letter)]), [['read', true]]);
  assert.ok(tailed(await world.comment('seen')), '备用的那个没收到过，却被划掉了');
});

test('提问的会话归档了、改投选中的：划掉的是实际收到的那个', async (t) => {
  const world = await upgraded(t);
  const marked = await world.marked('read');
  world.gone.add('read');
  const letters = await world.handout([marked], 'seen');
  assert.deepEqual(letters.map((letter) => [letter.session, tailed(letter)]), [['seen', true]]);
  assert.ok(!mentions(await world.comment('seen')), '收到过的又带了');
  world.gone.clear();
  assert.ok(tailed(await world.comment('read')), '一封都没收到过的被划掉了');
});

test('改投给另一个会话：带不带那一行看实际收到的那个，不看先给的那个', async (t) => {
  const world = await upgraded(t);
  // 提问的是新会话，归档了；改投的是老会话：它的第一封，要带。
  const fresh = await world.marked('fresh');
  world.gone.add('fresh');
  const toOld = await world.handout([fresh], 'seen');
  assert.deepEqual(toOld.map((letter) => [letter.session, tailed(letter)]), [['seen', true]]);
  assert.ok(!mentions(await world.comment('seen')), '收到过的又带了');
  // 提问的是老会话，归档了；改投的那个已经收过：不带，提问的那个也不划掉。
  const read = await world.marked('read');
  world.gone.add('read');
  const toTold = await world.handout([read], 'seen');
  assert.deepEqual(toTold.map((letter) => [letter.session, mentions(letter)]), [['seen', false]]);
  world.gone.clear();
  assert.ok(tailed(await world.comment('read')), '一封都没收到过的被划掉了');
});

test('同时发给一个会话的两封，大的放不下那一行：小的带；大的不占这个名额', async () => {
  const state = await tempDir();
  await writeFile(join(state, RENAMED_FILE), JSON.stringify({ v: 1, pending: ['old'] }));
  const renamed = await createRenamed(state);
  const sent = [];
  /** 发一封：`fits` 是那一行放不放得下。回音扣着，两封都发出去了才一起给。 */
  let release;
  const both = new Promise((resolve) => { release = resolve; });
  const letter = (name, fits) => renamed.carry('old', (line) => {
    const words = line && fits ? `${name}\n\n${line}` : name;
    return { words, carries: words !== name };
  }, async ({ words }) => {
    if (sent.push(words) === 2) release();
    await both;
    return { result: 'told', words };
  });
  await Promise.all([letter('大信', false), letter('小信', true)]);
  assert.deepEqual(sent, ['大信', `小信\n\n${RENAMED_LINE}`]);
  await letter('下一封', true);
  assert.equal(sent.at(-1), '下一封', '收到过的又带了');
});

/** 一个状态目录：两份文件，各有一个读过的会话。 */
async function scanned() {
  const state = await tempDir();
  const at = new Date().toISOString();
  for (const [id, file, stored] of [['a'.repeat(24), 'seen.json', { v: 1, agents: { seen: { version: 1, at } }, views: {} }], ['b'.repeat(24), 'runtime.json', { v: 1, sessions: { basis: {} } }]]) {
    await mkdir(join(state, 'files', id), { recursive: true });
    await writeFile(join(state, 'files', id, file), JSON.stringify(stored));
  }
  const owes = async (renamed, session) => {
    let line;
    await renamed.carry(session, (given) => ({ carries: (line = given) !== undefined }), async () => ({ result: 'told' }));
    return line !== undefined;
  };
  const stored = () => readFile(join(state, RENAMED_FILE), 'utf8').then(JSON.parse, () => null);
  return { state, owes, stored };
}
for (const [what, broken, still] of [
  ['一份读取位置', (state) => failRead(join(state, 'files', 'a'.repeat(24), 'seen.json')), ['basis']],
  ['一份写入依据', (state) => failRead(join(state, 'files', 'b'.repeat(24), 'runtime.json'), 'EIO'), ['seen']],
  ['文件的目录', (state) => failReaddir(join(state, 'files')), []],
]) {
  test(`头一次扫老会话时${what}没读成：这一次照扫到的来，名单不落盘；下次起模块再扫，一个不少`, async () => {
    const { state, owes, stored } = await scanned();
    const restore = broken(state);
    let first;
    try {
      first = await createRenamed(state);
    } finally {
      restore();
    }
    assert.equal(await stored(), null, '名单不全就写死了');
    for (const session of ['seen', 'basis']) assert.equal(await owes(first, session), still.includes(session), session);
    assert.equal(await stored(), null, '划掉一个的时候把不全的名单写下了');
    const next = await createRenamed(state);
    assert.deepEqual((await stored()).pending.toSorted(), ['basis', 'seen']);
    for (const session of ['seen', 'basis']) assert.ok(await owes(next, session), session);
  });
}

test('记着的名单这一次没读成：不拿新扫的盖掉它', async () => {
  const { state, owes, stored } = await scanned();
  await writeFile(join(state, RENAMED_FILE), JSON.stringify({ v: 1, pending: ['seen'] }));
  const restore = failRead(join(state, RENAMED_FILE));
  let renamed;
  try {
    renamed = await createRenamed(state);
  } finally {
    restore();
  }
  assert.ok(await owes(renamed, 'seen'));
  assert.deepEqual((await stored()).pending, ['seen']);
});

test('几封信同时发给一个会话（一封直投、一封改投）、回执都还没到：只有一封带；带着的那封没送到，下一封再带', async (t) => {
  const world = await upgraded(t);
  /** 给 `to` 的两封都发出去了才一起回执，`lands(信)` 说哪封送到。 */
  const together = (to, lands) => {
    const sent = [];
    let release;
    const both = new Promise((resolve) => { release = resolve; });
    world.receipt = async (session, text) => {
      if (session !== to) return true;
      if (sent.push(text) === 2) release();
      await both;
      return lands(text);
    };
    return sent;
  };
  for (const [asker, to, lands] of [['fresh', 'seen', () => true], ['looked', 'basis', (text) => !text.includes(RENAMED_LINE)]]) {
    const marked = await world.marked(asker);
    world.gone.add(asker);
    const sent = together(to, lands);
    await world.handout([marked], to, { plain: true });
    assert.equal(sent.length, 2);
    assert.equal(sent.filter((text) => text.endsWith(`\n\n${RENAMED_LINE}`)).length, 1, `${to} 的两封里带那一行的`);
    world.receipt = () => true;
    assert.equal(mentions(await world.comment(to)), to === 'basis', `${to} 的下一封`);
    assert.ok(!mentions(await world.comment(to)), `${to} 收到过的又带了`);
  }
});
