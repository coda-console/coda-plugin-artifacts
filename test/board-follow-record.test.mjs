// 指着几个字的批注和版本记录对得上：账写不成、记录读不了、进程停在中间、关着的时候文件被改，位置都照版本记录补齐，一版不漏。
// 账上的 followed 说这些位置照的是文件第几版（docs/module-api.md 第 10 节）。
import assert from 'node:assert/strict';
import { readFile, readdir, unlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';
import { forgetBlobs } from '../plugin/lib/blobs.mjs';
import { createBuffer } from '../plugin/lib/buffer.mjs';
import { createComments } from '../plugin/lib/comments.mjs';
import { boardFormat } from '../plugin/lib/formats/board.mjs';
import { TEXT_PATH } from '../plugin/lib/formats/markdown.mjs';
import { normalizedElement } from '../plugin/lib/formats/board-elements.mjs';
import { partText } from '../plugin/lib/oa/board-core.mjs';
import { locate, makeAnchor, saidBefore, saying } from '../plugin/lib/text/anchor.mjs';
import { baselineEnv, editFile } from './support/baseline.mjs';
import { failAppend, failRead, failRename } from './support/faults.mjs';
import { onElement, versionOf, writeText } from './support/items.mjs';
import { setup } from './support/mock-coda.mjs';
import { ledgerOf, ledgerPath, reopen } from './support/queue.mjs';

const NOTE = '一：同意\n二：同意\n三：再议';
const LONG = `${'开头垫一段很长的话。'.repeat(150)}\nalpha bravo charlie`; // 四千多字节：版本记录里只放引用
const person = (env, writes) => env.buffer.write(env.id, writes, { actor: 'person', session: 's1' });
const retext = (env, text) => person(env, [{ op: 'update', path: 'elements/wn', patch: { text } }]);
const noteOf = async (env) => (await env.buffer.snapshot(env.id)).documents.find((one) => one.path === 'elements/wn').data;
const textOf = async (env) => partText(normalizedElement('wn', await noteOf(env)), 'text');
async function board(t, text = NOTE) {
  const env = await baselineEnv(t);
  await person(env, [{ op: 'set', path: 'elements/wn', data: { type: 'note', x: 1200, y: 0, w: 260, h: 220, color: 'yellow', text }, ifMatch: null }]);
  return env;
}
/** 照视图的做法，对便签里第 `nth` 处 `words` 说一句。`text`：说的时候画面上的字。 */
function say(env, text, words, nth = 1) {
  let at = -1;
  for (let i = 0; i < nth; i += 1) at = text.indexOf(words, at + 1);
  assert.ok(at >= 0, `便签里没有「${words}」`);
  return env.comments.create(env.id, { anchor: '#wb-wn', label: words, location: { ids: ['wn'], part: 'text', text: saying(makeAnchor(text, at, at + words.length), words) }, text: '看看' });
}
const about = async (env, words, nth) => say(env, await textOf(env), words, nth);
const anchorsIn = (threads) => threads.filter((one) => one.location.text).map((one) => one.location.text);
/** 列出来的 { rev, threads }：照的是第几版（followed）不比，它每一版都往前。 */
const said = async (env, listed) => (({ rev, threads }) => ({ rev, threads }))(listed ?? await env.comments.list(env.id));
/** 列出来的、盘上的：这几条批注的锚。 */
const anchors = async (env) => anchorsIn((await env.comments.list(env.id)).threads);
const stored = async (env) => anchorsIn((await ledgerOf(env)).threads);
/** 现在指着的字（认不出为 null）、写着原来说的是什么、记没记「改掉了」。 */
async function points(env, at = 0) {
  const anchor = (await anchors(env))[at];
  const text = await textOf(env);
  const found = locate(text, anchor);
  const words = found && text.slice(found.start, found.end);
  return { words, said: found ? saidBefore(anchor, words) : anchor.said, lost: anchor.lost === true };
}
/** 指着的那几个字前后各几个字。 */
async function around(env, at, left, right) {
  const text = await textOf(env);
  const { start, end } = locate(text, (await anchors(env))[at]);
  return text.slice(Math.max(0, start - left), end + right);
}
const open = async (t, env) => {
  const next = Object.assign(await reopen(env), { file: env.file });
  t.after(() => next.buffer.close().catch(() => {}));
  return next;
};
const again = async (t, env) => {
  await env.buffer.close();
  return open(t, env);
};
const quietly = async (t, run) => {
  const warned = [];
  const mock = t.mock.method(console, 'warn', (line) => warned.push(line));
  try {
    await run();
  } finally {
    mock.mock.restore();
  }
  return warned;
};

/** 从现在起页面收到的「批注变了」：每次的 rev。 */
async function heard(t, env) {
  const revs = [];
  t.after(await env.buffer.connect(env.id, {}, { send: (event) => event.type === 'comments' && revs.push(event.rev), end() {} }));
  return revs;
}
const move = (env, x) => person(env, [{ op: 'update', path: 'elements/wn', patch: { x } }]);

test('账写不成：页面照样知道、拿到的是跟过的；能写了以后，下一次改动（哪怕没碰到它）就补进盘上', async (t) => {
  const env = await board(t);
  await about(env, '二：同意');
  const { rev, followed } = await ledgerOf(env);
  assert.equal(followed, await versionOf(env));
  const revs = await heard(t, env);
  const fixed = failRename(ledgerPath(env));
  const warned = await quietly(t, async () => {
    await retext(env, '一：同意\n三：再议');
    assert.deepEqual(await points(env), { words: null, said: '二：同意', lost: true });
    await move(env, 1300); // 还写不成：位置没变，不再说一遍
    assert.deepEqual([(await env.comments.list(env.id)).rev, revs], [rev + 1, [rev + 1]]);
  });
  fixed();
  assert.equal(warned.filter((line) => /没写进账，下一次改动再写/.test(line)).length, 2);
  assert.deepEqual([(await stored(env))[0].lost, (await ledgerOf(env)).rev], [undefined, rev], '盘上还是老的');
  await move(env, 1400);
  const { rev: listed } = await env.comments.list(env.id);
  const now = await ledgerOf(env);
  assert.deepEqual([anchorsIn(now.threads)[0].lost, now.rev, now.followed, listed, revs], [true, rev + 1, await versionOf(env), rev + 1, [rev + 1]]);
  // 写自己的一句也会把落下的带上。
  const again = failRename(ledgerPath(env));
  await quietly(t, async () => {
    await retext(env, NOTE);
    await anchors(env);
  });
  again();
  await env.comments.create(env.id, onElement(['e3'], '别处说一句'));
  assert.deepEqual([(await stored(env))[0].lost, (await ledgerOf(env)).rev, revs], [undefined, rev + 3, [rev + 1, rev + 2, rev + 3]]);
});

test('账写不成就重开：补出来的 rev 和页面见过的对得上，一个 rev 只说一份', async (t) => {
  const env = await board(t);
  await about(env, '二：同意');
  const { rev } = await ledgerOf(env);
  const fixed = failRename(ledgerPath(env));
  let seen;
  await quietly(t, async () => {
    await retext(env, '一：同意\n二：不同意\n三：再议');
    await move(env, 1300);
    await retext(env, '一：同意\n三：再议');
    seen = await env.comments.list(env.id);
  });
  assert.equal(seen.rev, rev + 2);
  const next = await again(t, env);
  fixed();
  assert.deepEqual(await said(next), await said(env, seen));
  assert.equal((await ledgerOf(next)).rev, rev, '只是打开看看，不写盘');
  await move(next, 1400);
  assert.deepEqual(await said(next), await said(env, seen));
  assert.deepEqual([(await stored(next))[0].lost, (await ledgerOf(next)).rev], [true, rev + 2]);
});

test('没写回文件的几版，重开时接回来：位置不多挪一遍', async (t) => {
  const env = await board(t);
  await about(env, '二：同意');
  await env.buffer.flush(env.id);
  const { rev, followed } = await ledgerOf(env);
  // 进程停在「改动进了版本记录、还没写回文件」：文件停在老的那一版。
  const stuck = failRename(env.file);
  for (const text of ['一：同意\n二：不同意\n三：再议', '二：不同意\n一：同意\n三：再议']) await retext(env, text);
  await anchors(env);
  await assert.rejects(env.buffer.close(), /没写回/);
  stuck();
  const next = await open(t, env);
  const listed = await next.comments.list(next.id);
  assert.equal(listed.rev, rev + 2, '两版各挪一次');
  assert.deepEqual(await points(next), { words: '二：不同意', said: '二：同意', lost: false });
  assert.equal(await around(next, 0, 9, 1), '二：不同意\n');
  await move(next, 1300);
  assert.deepEqual(await said(next), await said(next, listed));
  const now = await ledgerOf(next);
  assert.deepEqual([now.rev, anchorsIn(now.threads)], [rev + 2, anchorsIn(listed.threads)]);
  assert.ok(now.followed >= followed + 2, '写进账时记下是第几版');
});

test('账写不成、又出了几版、进程没了：重开照版本记录一版一版补上', async (t) => {
  const env = await board(t);
  await about(env, '同意', 2);
  await about(env, '三：再议');
  const fixed = failRename(ledgerPath(env));
  let before;
  await quietly(t, async () => {
    await retext(env, '二：同意\n一：同意\n三：再议'); // 对调：第二处「同意」到了前面
    await retext(env, '二：不同意\n一：同意\n三：再议');
    await retext(env, '二：不同意\n一：同意');
    before = await anchors(env);
  });
  fixed();
  assert.notDeepEqual(await stored(env), before);
  const next = await again(t, env);
  assert.deepEqual(await anchors(next), before);
  assert.equal(await around(next, 0, 3, 1), '二：不同意\n');
  assert.deepEqual(await points(next, 1), { words: null, said: '三：再议', lost: true });
});

// 同一串改动走两遍：一遍账照常写，一遍说完那几句以后账一直写不成、最后重开。两边记的位置要一字不差。
async function twice(t, text, says, steps, prepare = () => {}) {
  const run = async (broken) => {
    const env = await board(t, text);
    const threads = [];
    for (const say of says) threads.push(await about(env, ...say));
    await prepare(env, threads);
    const fixed = broken ? failRename(ledgerPath(env)) : null;
    try {
      for (const step of steps) await step(env, threads);
      await env.comments.list(env.id);
    } finally {
      fixed?.();
    }
    return anchors(broken ? await again(t, env) : env);
  };
  const plain = await run(false);
  let mended;
  await quietly(t, async () => (mended = await run(true)));
  assert.deepEqual(mended, plain);
  return plain;
}

test('照记录补的和当场跟的一字不差：同一批里同一样写两次、处理这一条的助手改的、外部改的、撤销回来的', async (t) => {
  const says = [['同意', 2], ['一：同意'], ['再议']];
  const both = (env) => person(env, [
    { op: 'update', path: 'elements/wn', patch: { text: '零\n一：同意\n二：同意\n三：再议' } },
    { op: 'update', path: 'elements/wn', patch: { text: '零\n二：同意\n一：同意\n三：再议' } },
  ]);
  const [second] = await twice(t, NOTE, says, [both]);
  assert.deepEqual([second.start, second.prefix.endsWith('二：')], [4, true], '第二处「同意」跟着「二：」走');
  // 原来那一行一字不差挪了地方：跟着它走，助手处理的就是这一条也一样。
  const sent = (env, [one]) => env.comments.send(env.id, one.id, { session: 's1', to: 's1' });
  const own = (env, [one]) => writeText(env, '二：同意了\n一：同意了', { elem: 'wn', item: `${one.id}#1` });
  const [mine] = await twice(t, '一：同意了\n三：再议\n四：再议', [['同意']], [own], sent);
  const [other] = await twice(t, '一：同意了\n三：再议\n四：再议', [['同意']], [(env) => writeText(env, '二：同意了\n一：同意了', { elem: 'wn' })], sent);
  assert.deepEqual([mine.prefix, other.prefix], ['二：同意了\n一：', '二：同意了\n一：']);
  const outside = async (env) => {
    await env.buffer.flush(env.id);
    await editFile(env, (value) => (value.items.find((item) => item.id === 'wn').text = '一：同意\n三：再议两天'));
  };
  await twice(t, NOTE, says, [own, outside, (env) => retext(env, NOTE)], sent);
});

test('长便签（版本记录里只放引用）：关着的时候文件里改了，打开时照样跟上，不会当成改掉了', async (t) => {
  const env = await board(t, LONG);
  assert.ok(Buffer.byteLength(LONG) > 4096);
  await about(env, 'bravo');
  await env.buffer.flush(env.id);
  await env.buffer.close();
  const value = JSON.parse(await readFile(env.file, 'utf8'));
  const item = value.items.find((one) => one.id === 'wn');
  item.text = item.text.replace('bravo', 'DELTA');
  await writeFile(env.file, JSON.stringify(value, null, 2));
  const next = await again(t, env);
  assert.deepEqual(await points(next), { words: 'DELTA', said: 'bravo', lost: false });
  // 开着的时候改、账写不成、重开补：也要把引用解开。
  const mended = await twice(t, LONG, [['bravo'], ['charlie']], [(one) => retext(one, LONG.replace('bravo', 'ECHO')), (one) => retext(one, LONG.replace('bravo ', ''))]);
  assert.deepEqual(mended.map((anchor) => anchor.lost === true), [true, false]);
});

test('长便签的引用文件丢了：照样打得开、列得出，认得出的不会当成改掉了，之后的改动接着跟', async (t) => {
  const env = await board(t, LONG);
  await about(env, 'bravo');
  await retext(env, `前面加几个字${LONG}`); // 位置不用重记，账没写：重开时要照记录补
  await env.buffer.flush(env.id);
  await env.buffer.close();
  const blobs = join(env.state, 'files', env.id, 'blobs');
  for (const name of await readdir(blobs)) await unlink(join(blobs, name));
  forgetBlobs();
  const value = JSON.parse(await readFile(env.file, 'utf8'));
  const item = value.items.find((one) => one.id === 'wn');
  item.text = `再加几个字${item.text}`;
  await writeFile(env.file, JSON.stringify(value, null, 2));
  let next;
  const warned = await quietly(t, async () => {
    next = await again(t, env);
    assert.deepEqual(await points(next), { words: 'bravo', said: null, lost: false });
  });
  assert.match(warned.join('\n'), /读不出来的改动/);
  await retext(next, LONG.replace('bravo', 'DELTA'));
  assert.deepEqual(await points(next), { words: 'DELTA', said: 'bravo', lost: false });
});

test('重开时版本记录读不了：批注照样列得出；读得了以后先补落下的几版，不跳过', async (t) => {
  const env = await board(t);
  await about(env, '二：同意');
  const fixed = failRename(ledgerPath(env));
  await quietly(t, async () => {
    await retext(env, '一：同意\n二：不同意\n三：再议');
    await anchors(env);
  });
  fixed();
  const unread = failRead(join(env.state, 'files', env.id, 'ops.jsonl'), 'EACCES');
  let next;
  await quietly(t, async () => {
    try {
      next = await again(t, env);
      assert.deepEqual([(await points(next)).words, (await points(next)).lost], [null, false], '停在原处，没有乱认');
    } finally {
      unread();
    }
  });
  await retext(next, '一：同意\n二：不同意\n三：再议\n四：以后再说');
  assert.deepEqual(await points(next), { words: '二：不同意', said: '二：同意', lost: false });
  await retext(next, NOTE);
  assert.deepEqual(await points(next), { words: '二：同意', said: null, lost: false });
});

test('账比版本记录快（停在两次写盘之间、记录换过）：从记录里有的那一版算起，之后的改动照样跟', async (t) => {
  const env = await board(t);
  await about(env, '二：同意');
  await env.buffer.close();
  const ledger = await ledgerOf(env);
  await writeFile(ledgerPath(env), JSON.stringify({ ...ledger, followed: ledger.followed + 50 }));
  const next = await again(t, env);
  await retext(next, '一：同意\n三：再议');
  assert.deepEqual(await points(next), { words: null, said: '二：同意', lost: true });
  assert.equal((await ledgerOf(next)).followed, await versionOf(next));
});

test('账一时读不了：读得了以后先补上，不用等下一次改动', async (t) => {
  const env = await board(t);
  await about(env, '二：同意');
  const next = await again(t, env);
  const unread = failRead(ledgerPath(env));
  const warned = await quietly(t, async () => {
    await retext(next, '一：同意\n二：不同意\n三：再议');
    await assert.rejects(anchors(next), /模拟 readFile 失败/);
  });
  unread();
  assert.match(warned.join('\n'), /批注没跟上这次改动/);
  assert.deepEqual(await points(next), { words: '二：不同意', said: '二：同意', lost: false });
});

test('说这一句的时候后面已经排着新的一版：账上记的是队列走到的那一版，排着的照样挪它', async (t) => {
  const env = await board(t);
  let open;
  const slow = env.comments.exclusive(env.id, () => new Promise((resolve) => (open = resolve))); // 队里前面有一件慢的
  const made = say(env, await textOf(env), '二：同意');
  await retext(env, '一：同意\n二：不同意\n三：再议');
  open();
  await Promise.all([slow, made]);
  assert.deepEqual(await points(env), { words: '二：不同意', said: '二：同意', lost: false });
  assert.equal((await ledgerOf(env)).followed, await versionOf(env));
});

test('载入时已经照记录补过的那一版，它的事件晚到也不再走一遍', async (t) => {
  const env = await board(t);
  await about(env, '二：同意');
  await retext(env, '一：同意\n二：不同意\n三：再议');
  const held = await anchors(env);
  let late;
  const cold = createComments({ host: env.mock.host, state: env.state, buffer: { version: env.buffer.version, onCommit: (listener) => (late = listener), onRelease() {}, publish() {} } });
  const listed = async () => anchorsIn((await cold.list(env.id)).threads);
  assert.deepEqual(await listed(), held);
  const version = await versionOf(env);
  const note = await noteOf(env);
  const wiped = [{ path: 'elements/wn', before: note, after: { ...note, text: '一：同意\n三：再议' } }];
  late({ id: env.id, format: boardFormat, version, changes: wiped, item: null });
  assert.deepEqual(await listed(), held);
  late({ id: env.id, format: boardFormat, version: version + 1, changes: wiped, item: null });
  assert.equal((await listed())[0].lost, true);
});

for (const tail of [7, null]) test(`有一条的位置写坏了（页面交来的是原样的 JSON，tail 是 ${tail}）：只有它停在原处，别的照跟，账上的版本照样往前`, async (t) => {
  const env = await board(t);
  const text = { quote: '同意', prefix: '', suffix: '', start: 2, tail };
  await env.comments.create(env.id, { anchor: '#wb-wn', label: '坏的', location: { ids: ['wn'], part: 'text', text }, text: '看看' });
  await about(env, '二：同意');
  const warned = await quietly(t, async () => {
    await retext(env, '一：同意\n二：不同意\n三：再议');
    assert.deepEqual(await points(env, 1), { words: '二：不同意', said: '二：同意', lost: false });
  });
  assert.match(warned.join('\n'), /没跟上改动/);
  assert.deepEqual([(await stored(env))[0], (await ledgerOf(env)).followed], [text, await versionOf(env)]);
});

test('没有指着字的批注，账上不记版本；没记版本的账（旧版本写过一次就丢了）落下的几版只照引文认，从现在起照样跟', async (t) => {
  const env = await board(t);
  await env.comments.create(env.id, onElement(['wn'], '整张说一句'));
  await retext(env, '改一改');
  await env.comments.create(env.id, onElement(['e3'], '再说一句'));
  assert.equal('followed' in await ledgerOf(env), false);
  await retext(env, NOTE);
  const one = await about(env, '二：同意');
  const { followed, ...ledger } = await ledgerOf(env);
  assert.ok(followed > 0);
  await retext(env, `先说一句\n${NOTE}`);
  await env.buffer.close();
  await writeFile(ledgerPath(env), JSON.stringify(ledger));
  const next = await again(t, env);
  assert.deepEqual([(await next.comments.list(next.id)).rev, await points(next)], [ledger.rev, { words: '二：同意', said: null, lost: false }]);
  await retext(next, '先说一句\n一：同意\n二：不同意\n三：再议');
  assert.deepEqual(await points(next), { words: '二：不同意', said: '二：同意', lost: false });
  assert.equal((await ledgerOf(next)).followed, await versionOf(next));
  await next.comments.remove(next.id, one.id);
  assert.equal('followed' in await ledgerOf(next), false);
});

test('版本记录里「换了哪几处」坏了：照两份字现比，批注不跳过这一版', async (t) => {
  let env = await board(t);
  await about(env, '再议');
  const old = JSON.stringify(await ledgerOf(env));
  await retext(env, NOTE.replace('再议', '不议'));
  await env.comments.list(env.id);
  await env.buffer.flush(env.id);
  await env.buffer.close();
  await writeFile(ledgerPath(env), old); // 账还停在这一版以前
  const log = join(env.state, 'files', env.id, 'ops.jsonl');
  for (const s of [{ incomplete: true }, [[0, 1]], [[0, 0, 3]]]) {
    const lines = (await readFile(log, 'utf8')).split('\n').filter(Boolean).map((line) => JSON.parse(line));
    assert.ok(lines.some((one) => one.path === 'elements/wn' && one.after?.text?.includes('不议')));
    await writeFile(log, lines.map((one) => `${JSON.stringify(one.path === 'elements/wn' && one.after?.text?.includes('不议') ? { ...one, s } : one)}\n`).join(''));
    env = await open(t, env);
    assert.deepEqual(await points(env), { words: '不议', said: '再议', lost: false }, JSON.stringify(s));
    await env.buffer.close();
    await writeFile(ledgerPath(env), old);
  }
});

/** 旧版本把「是」记成了没了（只写 lost）时，便签上是 `away`；再改成 `then`。 */
async function longLost(t, away, then) {
  let env = await board(t, '是');
  await about(env, '是');
  const ledger = await ledgerOf(env);
  await retext(env, away);
  const { followed } = await env.comments.list(env.id).then(() => ledgerOf(env));
  await env.buffer.flush(env.id);
  await env.buffer.close();
  ledger.threads.find((one) => one.location.text).location.text.lost = true;
  await writeFile(ledgerPath(env), JSON.stringify({ ...ledger, followed }));
  env = await open(t, env);
  assert.equal((await points(env)).lost, true);
  await retext(env, then);
  return points(env);
}

test('旧版本记的「没了」照它从前的规矩认：原样回来、两边也和当初一样，多短、改之前有没有都算；只是夹在别的字里不算', async (t) => {
  assert.deepEqual(await longLost(t, '否', '是'), { words: '是', said: null, lost: false });
  assert.deepEqual(await longLost(t, '不是', '是'), { words: '是', said: null, lost: false });
  assert.equal((await longLost(t, '否', '是否待定')).lost, true);
});

test('关着时改的那一版没记成：账比记录新，再打开位置原样留着，不拿旧的一版去对', async (t) => {
  const { state, workspace, mock: { host } } = await setup();
  const [quote, old] = ['暂定为项目承担', '暂定为团队承担'];
  const before = `小组审批安排及相关注意事项。\n审批说明：运输费用目前${old}，交接会议周二举行。\n请在会议前发出。\n`;
  await writeFile(join(workspace, 'notes.md'), before);
  let env;
  const start = async () => {
    const buffer = createBuffer({ host, state, writeDelayMs: 60_000 });
    const comments = createComments({ host, state, buffer });
    env = { buffer, comments, id: (await buffer.open({ session: 's1', path: 'notes.md' })).id };
  };
  t.after(() => env.buffer.close());
  await start();
  const at = before.indexOf(old);
  await env.comments.create(env.id, { anchor: '', label: 'x', location: { text: makeAnchor(before, at, at + old.length) }, text: '看看' });
  await env.buffer.write(env.id, [{ op: 'set', path: TEXT_PATH, data: { text: before.replace(old, quote) } }], { actor: 'agent', session: 's1' });
  assert.equal((await anchors(env))[0].at.soft, true, '是推的');
  await env.buffer.flush(env.id);
  await env.buffer.close();
  const last = before.replace(old, quote).replace('审批说明：', '补写这段说明。\n审批说明：');
  await writeFile(join(workspace, 'notes.md'), last);
  t.after(failAppend(join(state, 'files', env.id, 'ops.jsonl'), 'batch'));
  for (const round of [1, 2]) {
    await start();
    const [{ start: from, at: notes }] = await anchors(env);
    assert.deepEqual([from, notes?.soft], [last.indexOf(quote), true], `第 ${round} 次打开`);
    await env.comments.reply(env.id, (await env.comments.list(env.id)).threads[0].id, '再记一笔'); // 账写下来了
    if (round === 1) await env.buffer.close();
  }
});
