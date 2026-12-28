// 接着用上一份的记录（docs/module-api.md 第 17 节）：什么时候自动接、什么时候等人点；不能出的事；换掉以后内存里不留旧的。
// 随机的一套在 carry-random.test.mjs，真的 git 工作树走一遍在 carry-worktree.test.mjs。
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { appendFile, chmod, mkdir, readFile, readdir, rename, rm, symlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { createBuffer } from '../plugin/lib/buffer.mjs';
import { createComments } from '../plugin/lib/comments.mjs';
import { createProposals } from '../plugin/lib/proposals.mjs';
import { fileIdOf } from '../plugin/lib/files.mjs';
import { runtimeFor } from '../plugin/lib/runtime.mjs';
import { seenFor } from '../plugin/lib/seen.mjs';
import { filesHandler } from '../plugin/lib/service.mjs';
import { ARTIFACT_KIND, TEXT_KIND } from '../plugin/lib/protocols.mjs';
import { registerTools } from '../plugin/lib/tools.mjs';
import { swapIn, writeIn } from '../plugin/lib/turns.mjs';
import { treeOf } from './support/carry-world.mjs';
import { SAMPLE, mockCoda, readLines, request, tempDir, waitFor, workspaceOf } from './support/mock-coda.mjs';

const START = '# 说明\n\n先备份。\n';
const NAMES = ['notes.md', 'page.html', 'plan.board.json'];
const startOf = async (name) => (name.endsWith('.json') ? readFile(SAMPLE, 'utf8') : name.endsWith('.html') ? '<!doctype html>\n<html><body>\n<h1>说明</h1>\n</body></html>\n' : START);

/** 上一份在 `old`（会话 s1），这一份在 `here`（会话 s2），同一个项目。`boot()` 换一个进程。 */
async function desk(t, { name = 'notes.md', project } = {}) {
  const [state, old, here] = [await tempDir(), await tempDir(), await tempDir()];
  const start = await startOf(name);
  for (const dir of [old, here]) await writeFile(join(dir, name), start);
  const threads = { s1: workspaceOf(old), s2: workspaceOf(here) };
  if (project !== undefined) threads.s2.project = project;
  const told = [];
  const env = { state, old, here, name, start, told, ids: { s1: fileIdOf(old, name), s2: fileIdOf(here, name) } };
  env.boot = async (options = {}) => {
    await env.buffer?.close();
    env.mock = mockCoda({ state, threads, tell: (session, text) => { told.push(text); return { told: true }; } });
    env.buffer = createBuffer({ host: env.mock.host, state, writeDelayMs: 5, watchDelayMs: 5, idleMs: 60_000, ...options });
    env.comments = createComments({ host: env.mock.host, state, buffer: env.buffer });
    env.handler = filesHandler(env.buffer, env.comments, state);
  };
  await env.boot();
  t.after(() => env.buffer.close().catch(() => {}));
  env.join = (session, dir) => { // 又一个检出
    threads[session] = workspaceOf(dir);
    env.ids[session] = fileIdOf(dir, name);
  };
  env.open = (session) => env.buffer.open({ session, path: name });
  env.fileOf = (session) => join(session === 's1' ? old : here, name);
  env.linesOf = (session) => readLines(join(state, 'files', env.ids[session], 'ops.jsonl'));
  env.ledgerOf = async (session) => JSON.parse(await readFile(join(state, 'files', env.ids[session], 'comments.json'), 'utf8'));
  env.write = async (session, word, actor = 'agent') => {
    const { documents } = await env.buffer.snapshot(env.ids[session]);
    const doc = name.endsWith('.json') ? documents.find((one) => one.path === 'elements/e3') : documents[0];
    const next = name.endsWith('.json') ? word : name.endsWith('.html') ? doc.data.text.replace('</body>', `<p>${word}</p>\n</body>`) : `${doc.data.text}${word}\n`;
    const receipt = await env.buffer.write(env.ids[session], [{ op: 'set', path: doc.path, data: { ...doc.data, text: next } }], { actor, session });
    await env.buffer.flush(env.ids[session]);
    return receipt;
  };
  env.say = (session, text) => env.comments.create(env.ids[session], { anchor: '', label: '一处', location: { note: 1 }, text, session });
  env.listed = async (session) => (await env.comments.list(env.ids[session])).threads.map((one) => one.messages.map((said) => said.text).join('｜'));
  env.versions = async (session) => (await env.linesOf(session)).filter((line) => line.type === undefined && line.v && line.actor !== 'external').length;
  env.leave = async () => { // 上一份的会话归档，工作树收走
    await env.boot();
    await rename(old, join(await tempDir(), 'gone'));
  };
  env.replaced = () => readdir(join(state, 'replaced')).catch(() => []);
  return env;
}
const offered = async (env, session = 's2') => (await (await request(env.handler, 'GET', `/files/${env.ids[session]}/carry`)).json()).found;
/** 照那一行说的点一下（`from` 不给就先问一次）。 */
const click = async (env, session = 's2', from) => request(env.handler, 'POST', `/files/${env.ids[session]}/carry`, { from: from ?? (await offered(env, session))?.from ?? '没有' });

for (const name of NAMES) {
  test(`${name}：目录没了，打开同一个文件就接上；两边一个字节不变，接着能批、能改、能恢复旧版`, async (t) => {
    const env = await desk(t, { name });
    await env.open('s1');
    const first = await env.say('s1', '第一条');
    await env.write('s1', '定稿');
    await env.comments.reply(env.ids.s1, first.id, '又说一句');
    await env.boot();
    const final = await readFile(env.fileOf('s1'), 'utf8');
    await env.leave();
    await writeFile(env.fileOf('s2'), final); // 合并过来了
    const source = await treeOf(join(env.state, 'files', env.ids.s1));

    await env.open('s2');
    assert.deepEqual(await env.listed('s2'), ['第一条｜又说一句']);
    assert.equal(await env.versions('s2'), 1);
    await env.buffer.flush(env.ids.s2);
    assert.equal(await readFile(env.fileOf('s2'), 'utf8'), final, '新文件不动');
    assert.deepEqual(await treeOf(join(env.state, 'files', env.ids.s1)), source, '上一份不动');
    assert.deepEqual(await env.replaced(), [], '刚登记的一份没有东西可留');
    assert.deepEqual(await readdir(join(env.state, 'carrying')), [], '备齐用的文件夹不留');
    assert.equal(await offered(env), null, '接过了就不再问');

    await env.say('s2', '接着批');
    await env.write('s2', '接着改');
    const { version } = await env.buffer.restore(env.ids.s2, { version: 1, actor: 'person', session: 's2' });
    assert.ok(version > 0, '能恢复旧版');
    await env.boot();
    await env.open('s2');
    assert.deepEqual(await env.listed('s2'), ['第一条｜又说一句', '接着批']);
    assert.deepEqual(await treeOf(join(env.state, 'files', env.ids.s1)), source, '之后也不动上一份');
  });
}

test('大字段：链过来的那几份内容都在，读得回旧版', async (t) => {
  const env = await desk(t);
  await env.open('s1');
  const long = '长'.repeat(6000);
  await env.write('s1', long);
  await env.write('s1', '短');
  await env.leave();
  await writeFile(env.fileOf('s2'), `${START}${long}\n短\n`);
  await env.open('s2');
  const answer = await (await request(env.handler, 'GET', `/files/${env.ids.s2}/history/2`)).json();
  assert.equal(answer.documents['text/body'].text, `${START}${long}\n`);
});

test('自动接还是等人点：没了的自动接，除非这里还是它起头的样子；还在的，一样才自动', async (t) => {
  const cases = [
    // [那边走了, 那边改过字, 这里的内容, 自动]
    [true, true, 'final', true],
    [true, true, 'other', true],
    [true, true, 'start', false],
    [true, false, 'start', true],
    [false, true, 'final', true],
    [false, true, 'start', false],
    [false, false, 'start', true],
  ];
  for (const [gone, wrote, here, auto] of cases) {
    const what = `${gone ? '没了' : '还在'}、${wrote ? '改过字' : '只有批注'}、这里是 ${here}`;
    const env = await desk(t);
    await env.open('s1');
    await env.say('s1', '一条');
    if (wrote) await env.write('s1', '定稿');
    const final = await readFile(env.fileOf('s1'), 'utf8');
    if (gone) await env.leave();
    else await env.boot();
    await writeFile(env.fileOf('s2'), { final, start: START, other: `${final}合并时又添的\n` }[here]);
    await env.open('s2');
    assert.deepEqual(await env.listed('s2'), auto ? ['一条'] : [], what);
    assert.deepEqual(await offered(env), auto ? null : { from: env.ids.s1, threads: 1, versions: wrote ? 2 : 1 }, what);
    if (auto) continue;
    const before = await readFile(env.fileOf('s2'), 'utf8');
    assert.equal((await click(env)).status, 200, what);
    assert.deepEqual(await env.listed('s2'), ['一条'], what);
    assert.equal(await readFile(env.fileOf('s2'), 'utf8'), before, what);
    assert.equal(await offered(env), null, what);
  }
});

test('还在的那边，文件换成了指到外面的链接：不读外面的来比，不自动接', async (t) => {
  const env = await desk(t);
  await env.open('s1');
  await env.say('s1', '一条');
  await env.write('s1', '定稿');
  const final = await readFile(env.fileOf('s1'), 'utf8');
  await env.boot();
  const outside = join(await tempDir(), env.name);
  await writeFile(outside, final);
  await rm(env.fileOf('s1'));
  await symlink(outside, env.fileOf('s1'));
  await writeFile(env.fileOf('s2'), final);
  await env.open('s2');
  assert.deepEqual(await env.listed('s2'), []);
  assert.equal((await offered(env)).from, env.ids.s1);
});

test('那边只在外面改过、没经过这里写的，字没合并过来：也等人点', async (t) => {
  const env = await desk(t);
  await env.open('s1');
  await env.say('s1', '一条');
  await writeFile(env.fileOf('s1'), `${START}外面写的\n`);
  await env.buffer.snapshot(env.ids.s1, { checkDisk: true });
  await env.leave();
  await env.open('s2');
  assert.deepEqual(await env.listed('s2'), []);
  assert.deepEqual(await offered(env), { from: env.ids.s1, threads: 1, versions: 1 });
});

test('不接：别的项目、没有项目、两边都动过、上一份读不懂、目录没权限看', async (t) => {
  const say = async (env) => {
    await env.open('s1');
    await env.say('s1', '一条');
    await env.leave();
  };
  for (const project of [{ id: 'project-2', name: '别的' }, null]) {
    const env = await desk(t, { project });
    await say(env);
    await env.open('s2');
    assert.equal(await offered(env), null);
  }
  const both = await desk(t);
  await both.open('s1');
  await both.open('s2');
  await both.say('s2', '这边的');
  await say(both);
  await both.open('s2');
  assert.equal(await offered(both), null);
  assert.deepEqual(await both.listed('s2'), ['这边的']);
  assert.equal((await click(both)).status, 409);
  assert.deepEqual(await both.listed('s2'), ['这边的'], '点了也不动');

  const broken = await desk(t);
  await say(broken);
  await writeFile(join(broken.state, 'files', broken.ids.s1, 'comments.json'), '{"rev":');
  await broken.open('s2');
  assert.equal(await offered(broken), null);

  const locked = await desk(t);
  await locked.open('s1');
  await locked.say('s1', '一条');
  await locked.write('s1', '定稿');
  await locked.boot();
  const parent = await tempDir();
  await mkdir(join(parent, 'in'));
  const meta = join(locked.state, 'files', locked.ids.s1, 'meta.json');
  await writeFile(meta, JSON.stringify({ ...JSON.parse(await readFile(meta, 'utf8')), checkout: join(parent, 'in') }));
  await chmod(parent, 0);
  t.after(() => chmod(parent, 0o700));
  await writeFile(locked.fileOf('s2'), '不一样\n');
  await locked.open('s2');
  assert.deepEqual(await locked.listed('s2'), [], '看不了不等于没了');
  assert.deepEqual(await offered(locked), { from: locked.ids.s1, threads: 1, versions: 2 });
  await chmod(parent, 0o700);
});

test('来回：工作树接主目录的，主目录再接回来；中间主目录又动过就不接', async (t) => {
  for (const again of [false, true]) {
    const env = await desk(t);
    await env.open('s1'); // 主目录
    const { id } = await env.say('s1', '一条');
    await env.open('s2'); // 工作树：两边一样，自动
    assert.deepEqual(await env.listed('s2'), ['一条']);
    await env.comments.setResolved(env.ids.s2, id, true);
    await env.comments.reply(env.ids.s2, id, '改好了');
    await env.write('s2', '定稿');
    if (again) await env.comments.reply(env.ids.s1, id, '主目录又说');
    await env.boot();
    await writeFile(env.fileOf('s1'), await readFile(env.fileOf('s2'), 'utf8'));
    await env.open('s1');
    assert.deepEqual(await env.listed('s1'), [again ? '一条｜主目录又说' : '一条｜改好了']);
    if (again) continue;
    assert.equal((await env.replaced()).length, 1, '换下来的留着');
    assert.match((await env.replaced())[0], new RegExp(`^${env.ids.s1}-\\d{8}T\\d{9}Z$`));
    assert.deepEqual(JSON.parse(await readFile(join(env.state, 'replaced', (await env.replaced())[0], 'comments.json'), 'utf8')).threads.map((one) => one.status), ['open']);
    assert.equal((await env.linesOf('s1')).filter((line) => line.type === 'carried').length, 2, '来历一次一行，都在');
  }
});

test('接过来以后说了一句、又删掉，而那一句已经被抄走：不当没动过，删掉的不会回来', async (t) => {
  const env = await desk(t);
  await env.open('s1');
  await env.say('s1', '一条');
  await env.open('s2');
  const extra = await env.say('s2', '说错了');
  await env.boot();
  await env.open('s1'); // 主目录接回来，带着「说错了」
  assert.deepEqual(await env.listed('s1'), ['一条', '说错了']);
  await env.comments.reply(env.ids.s1, extra.id, '主目录接着说');
  await env.boot();
  await env.open('s2').catch(() => {});
  const other = await desk(t); // 另起一桌：删在接回来之后、那边接着说之前
  await other.open('s1');
  await other.say('s1', '一条');
  await other.open('s2');
  const wrong = await other.say('s2', '说错了');
  await other.boot({ idleMs: 60_000 });
  await other.open('s1');
  await other.open('s2');
  await other.comments.remove(other.ids.s2, wrong.id);
  await other.comments.reply(other.ids.s1, wrong.id, '主目录接着说');
  await other.boot();
  await other.open('s2');
  assert.deepEqual(await other.listed('s2'), ['一条']);
  assert.equal(await offered(other), null);
});

test('还在的那边，没走完的不带：信不重送，送到过的几句仍不能改字，再交是新的一轮', async (t) => {
  const env = await desk(t);
  await env.open('s1');
  const sent = await env.say('s1', '交出去的');
  await env.say('s1', '还排着队');
  await env.comments.send(env.ids.s1, sent.id, { session: 's1' });
  await env.comments.reply(env.ids.s1, sent.id, '交出去以后又说的');
  await env.comments.enqueue(env.ids.s1, { session: 's1', threads: [(await env.comments.list(env.ids.s1)).threads[1].id] });
  assert.equal(env.told.length, 1);
  await env.boot();
  await env.open('s2');
  const { queue, threads } = await env.comments.queue(env.ids.s2);
  assert.deepEqual(queue, []);
  assert.deepEqual(Object.values(threads).map((one) => one.state), ['draft', 'draft']);
  assert.deepEqual((await env.comments.items(env.ids.s2)).items, []);
  assert.equal(env.told.length, 1, '接的时候不送信');
  const { threads: [one] } = await env.comments.list(env.ids.s2);
  await assert.rejects(env.comments.edit(env.ids.s2, sent.id, one.messages[0].id, '改字'), { code: 'conflict' });
  await env.comments.edit(env.ids.s2, sent.id, one.messages[1].id, '没送过的能改');
  assert.equal((await env.comments.queue(env.ids.s1)).queue.length, 1, '那边照旧排着');
  await env.comments.send(env.ids.s2, sent.id, { session: 's2' });
  assert.equal(env.told.length, 2, '人再点才再交');
});

test('没了的那边，没走完的原样带来：不会自己送出去', async (t) => {
  const env = await desk(t);
  await env.open('s1');
  const sent = await env.say('s1', '交出去的');
  await env.comments.send(env.ids.s1, sent.id, { session: 's1', operation: undefined });
  await env.leave();
  await env.open('s2');
  assert.deepEqual(Object.values((await env.comments.queue(env.ids.s2)).threads).map((one) => one.state), ['delivered']);
  assert.equal((await env.comments.deliveries(env.ids.s2)).threads[sent.id].result, 'told', '送到过也看得见');
  assert.equal(env.told.length, 1);
});

test('接的时候断在哪一步都行：当场断开的照旧打开，进程没了的下次重新来；最后总能接全，上一份和这里的文件不动', async (t) => {
  for (const mine of [false, true]) { // 这里有没有自己的一本要挪开
    let steps = 0;
    for (let stop = 0; stop <= steps; stop += 1) {
      const env = await desk(t);
      if (mine) { // 这里先有一条，那边接过去之后又往前走了
        await env.open('s2');
        await env.say('s2', '起头');
      }
      await env.open('s1');
      await env.say('s1', '一条');
      await env.write('s1', '长'.repeat(3000));
      const listed = await env.listed('s1');
      await env.boot();
      await writeFile(env.fileOf('s2'), await readFile(env.fileOf('s1'), 'utf8'));
      const source = await treeOf(join(env.state, 'files', env.ids.s1));
      const file = await readFile(env.fileOf('s2'), 'utf8');
      if (stop === 0) { // 先数一共几步
        const names = [];
        await env.boot({ carrying: (step) => names.push(step) });
        await env.open('s2');
        assert.deepEqual(await env.listed('s2'), listed);
        steps = names.length;
        assert.ok(names.includes('away') && names.includes('in'));
      } else if (stop % 2 === 1) { // 出错
        let seen = 0;
        await env.boot({ carrying: () => { if (++seen === stop) throw new Error('断'); } });
        const warn = t.mock.method(console, 'warn', () => {});
        await env.open('s2');
        warn.mock.restore();
        assert.deepEqual(await env.listed('s2'), mine ? ['起头'] : [], `第 ${stop} 步出错：没接`);
        assert.deepEqual(await readdir(join(env.state, 'carrying')).catch(() => []), []);
      }
      if (stop > 0) { // 进程没了
        await env.boot();
        const code = await new Promise((resolve) => execFile(process.execPath, [fileURLToPath(new URL('support/crash-carry.mjs', import.meta.url)), env.state, env.here, env.name, String(stop - 1)], (error) => resolve(error?.code ?? 0)));
        assert.equal(code, 7, `第 ${stop} 步退出`);
      }
      await env.boot();
      await env.open('s2');
      assert.deepEqual(await env.listed('s2'), listed, `第 ${stop} 步之后再打开`);
      assert.equal(await env.versions('s2'), 1);
      assert.equal(await readFile(env.fileOf('s2'), 'utf8'), file);
      assert.deepEqual(await treeOf(join(env.state, 'files', env.ids.s1)), source);
      assert.equal((await env.replaced()).length, mine || stop % 2 === 1 ? 1 : 0, '开过一次的已经有载入版本，也留');
    }
    assert.ok(steps >= 10, `数到 ${steps} 步`);
  }
});

test('换掉以后内存里不留旧的：批注、方案、依据、读到哪、走到第几版', async (t) => {
  const env = await desk(t);
  await env.open('s1');
  const { id: thread } = await env.say('s1', '一条');
  for (const word of ['一', '二', '三']) await env.write('s1', word);
  await env.boot();
  await env.open('s2');
  const id = env.ids.s2;
  const runtime = runtimeFor(env.buffer, env.state);
  const seen = seenFor(env.buffer, env.state);
  // 都先读进内存：批注（空的）、依据、读到哪
  await writeFile(env.fileOf('s2'), `${START}这里外面改的\n`);
  await runtime.snapshot(id, { session: 's2' });
  await seen.step(id, 'agents', 's2', () => ({ to: 2, persist: true }));
  runtime.staleAgain(id, 's2');
  assert.deepEqual(await env.listed('s2'), []);
  assert.equal((await runtime.basisOf(id, 's2')).version, 2);

  const before = (await env.buffer.snapshot(id)).epoch;
  assert.equal((await click(env)).status, 200);
  const now = await env.buffer.snapshot(id);
  assert.notEqual(now.epoch, before, '页面据此重取');
  assert.equal(await runtime.basisOf(id, 's2'), null, '旧那本的依据不算');
  assert.equal(await seen.get(id, 'agents', 's2'), null, '旧那本的位置不算');
  assert.equal(runtime.staleAgain(id, 's2'), 1);
  assert.deepEqual(await env.listed('s2'), ['一条']);
  // 马上写批注、改字、恢复
  const [said, , ] = await Promise.all([env.comments.reply(id, thread, '接着说'), env.say('s2', '新的一条')]);
  assert.equal(said.messages.length, 2);
  await env.write('s2', '接着改', 'person');
  await env.buffer.restore(id, { version: 2, actor: 'person', session: 's2' });
  await env.boot();
  await env.open('s2');
  assert.deepEqual(await env.listed('s2'), ['一条｜接着说', '新的一条']);
  assert.equal(await readFile(env.fileOf('s2'), 'utf8'), `${START}一\n`);
  assert.equal(await readFile(env.fileOf('s1'), 'utf8'), `${START}一\n二\n三\n`);
});

test('重启以后页面拿着编号直接写批注：先接上再写，不会因为这一句接不上', async (t) => {
  const env = await desk(t);
  await env.open('s2');
  await env.open('s1');
  await env.say('s1', '一条');
  await env.boot();
  assert.deepEqual(await env.listed('s2'), [], '只看不载入');
  await env.say('s2', '同时写的');
  assert.deepEqual(await env.listed('s2'), ['一条', '同时写的']);
});

test('换的当口正在写批注：照新的重来一次，不盖掉接来的，也不丢', async (t) => {
  // `order` 定「接」和六句批注的先后，回答 `{ carried }`。怎么排都查：话没丢，要么全接上、要么一条没有。
  const collide = async (what, order) => {
    const env = await desk(t);
    await env.open('s1');
    await env.say('s1', '一条');
    await env.write('s1', '定稿');
    await env.boot();
    await env.open('s2');
    // 正常走路由是排着队的；这里绕过去，让它们真的撞上。
    const says = [];
    const say = () => {
      const n = says.length;
      says.push(env.say('s2', `第 ${n} 句`).then(() => n));
      return says[n];
    };
    const carry = () => env.buffer.carry(env.ids.s2, env.ids.s1).then(() => true, (error) => (assert.equal(error.code, 'conflict'), false));
    const { carried } = await order(say, carry);
    const writing = await Promise.allSettled(says);
    const done = await carried;
    const listed = await env.listed('s2');
    assert.equal(writing.length, 6);
    for (const one of writing) {
      assert.equal(one.status, 'fulfilled', `${what}：${one.reason?.message}`);
      assert.ok(listed.includes(`第 ${one.value} 句`), `${what}：第 ${one.value} 句丢了`);
    }
    assert.equal(listed.includes('一条'), done, `${what}：接上了就全在，没接上就一条也没有`);
    return done;
  };
  for (let round = 0; round < 12; round += 1) {
    await collide(`第 ${round} 轮`, async (say, carry) => {
      const carried = carry();
      for (let n = 0; n < 6; n += 1) {
        await new Promise((resolve) => setTimeout(resolve, round / 2));
        say();
      }
      return { carried };
    });
  }
  // 撞上的那几轮落在哪一边看机器快慢，两边各再摆死一轮。
  assert.equal(await collide('接完了才写', async (say, carry) => {
    const carried = carry();
    await carried;
    for (let n = 0; n < 6; n += 1) say();
    return { carried };
  }), true, '接完了才写：要接上');
  assert.equal(await collide('写在接之前', async (say, carry) => {
    await say();
    const carried = carry();
    for (let n = 1; n < 6; n += 1) say();
    return { carried };
  }), false, '写在接之前：不接');
});

test('自己有没写回的字：先照常恢复，这次不自动接', async (t) => {
  const env = await desk(t);
  await env.open('s2');
  await env.write('s2', '这里写的');
  await env.boot();
  await env.open('s1');
  assert.equal(await env.versions('s1'), 0, '字不一样，等人点');
  assert.equal((await click(env, 's1')).status, 200);
  await env.say('s1', '一条');
  await env.boot();
  // 标记去掉：就像写回之前进程没了
  const log = join(env.state, 'files', env.ids.s2, 'ops.jsonl');
  const kept = (await readFile(log, 'utf8')).split('\n').filter((line) => line && !['written', 'writing'].includes(JSON.parse(line).type));
  await writeFile(log, `${kept.slice(0, 1).join('\n')}\n`);
  const [load] = await readLines(log);
  await appendFile(log, `${JSON.stringify({ type: 'written', at: load.at, hash: 'x', v: load.v })}\n${kept.slice(1).join('\n')}\n`);
  await env.open('s2');
  assert.deepEqual(await env.listed('s2'), []);
  assert.deepEqual(await offered(env), { from: env.ids.s1, threads: 1, versions: 3 }, '恢复好了，让人点');
});

test('两个页面同时打开：只接一次', async (t) => {
  const env = await desk(t);
  await env.open('s1');
  await env.say('s1', '一条');
  await env.leave();
  const all = await Promise.all([env.open('s2'), env.open('s2'), env.open('s2')]);
  assert.equal(new Set(all.map((one) => one.id)).size, 1);
  assert.equal((await env.linesOf('s2')).filter((line) => line.type === 'carried').length, 1);
  assert.deepEqual(await env.listed('s2'), ['一条']);
});

test('点的时候开着的页面：流断开，重新连上就是新的一份；两个人同时点，只接一次', async (t) => {
  const env = await desk(t);
  await env.open('s1');
  await env.say('s1', '一条');
  await env.write('s1', '定稿');
  await env.boot();
  await env.open('s2');
  const heard = [];
  await env.buffer.connect(env.ids.s2, {}, { send: ({ type }) => heard.push(type), end: () => heard.push('结束') });
  const { from } = await offered(env);
  const answers = await Promise.all([click(env, 's2', from), click(env, 's2', from)]);
  assert.deepEqual(answers.map((one) => one.status), [200, 409]);
  assert.deepEqual(heard.slice(-2), ['reset', '结束'], '先叫页面重取再断，页面才不说「和插件断开了」');
  assert.deepEqual(await env.listed('s2'), ['一条']);
});

test('助手没打开过文件：直接看批注、版本，也看得到上一份；没有上一份的照旧说没有，不登记', async (t) => {
  const env = await desk(t);
  await assert.rejects(env.buffer.recorded({ session: 's2', path: env.name }), { code: 'not_found' });
  assert.deepEqual(await readdir(join(env.state, 'files')).catch(() => []), []);
  await env.open('s1');
  await env.say('s1', '一条');
  await env.leave();
  const { id } = await env.buffer.recorded({ session: 's2', path: env.name });
  assert.equal(id, env.ids.s2);
  assert.deepEqual(await env.listed('s2'), ['一条']);
});

test('ops.jsonl 只往后追加：写、恢复、外面改、崩溃后载入都不动写过的字节；接过来的开头就是上一份的，来历行一直在', async (t) => {
  const env = await desk(t);
  const log = (session) => readFile(join(env.state, 'files', env.ids[session], 'ops.jsonl')).catch(() => Buffer.alloc(0));
  let before = await log('s1');
  const kept = async (what) => {
    await env.buffer.flush(env.ids.s1);
    const after = await log('s1');
    assert.ok(after.subarray(0, before.length).equals(before), what);
    before = after;
  };
  await env.open('s1');
  await kept('打开');
  await env.write('s1', '一');
  await kept('写');
  await env.buffer.restore(env.ids.s1, { version: 1, actor: 'person', session: 's1' });
  await kept('恢复旧版');
  await writeFile(env.fileOf('s1'), `${START}外面\n`);
  await env.buffer.snapshot(env.ids.s1, { checkDisk: true });
  await kept('外面改');
  await env.boot();
  await appendFile(join(env.state, 'files', env.ids.s1, 'ops.jsonl'), '{"半行');
  before = await log('s1');
  await env.open('s1');
  await env.write('s1', '二');
  await kept('停在半行以后接着写');
  await env.boot();
  await writeFile(env.fileOf('s2'), await readFile(env.fileOf('s1'), 'utf8'));
  await env.open('s2');
  const taken = await log('s2');
  assert.ok(taken.subarray(0, before.length).equals(before), '接来的开头是上一份的');
  await env.write('s2', '三');
  await env.boot();
  await env.open('s2');
  await env.write('s2', '四');
  const now = await log('s2');
  assert.ok(now.subarray(0, taken.length).equals(taken));
  assert.equal((await env.linesOf('s2')).filter((line) => line.type === 'carried').length, 1);
});

test('抄来的版本记录里有只写了一半的批：不当版本，标记不越过它', async (t) => {
  const env = await desk(t);
  await env.open('s1');
  await env.write('s1', '一');
  await env.boot();
  const lines = await env.linesOf('s1');
  const last = lines.findLast((line) => line.v && line.type === undefined);
  await appendFile(join(env.state, 'files', env.ids.s1, 'ops.jsonl'), `${JSON.stringify({ ...last, v: last.v + 1, b: 'half00half00', i: 0, n: 2 })}\n`);
  await writeFile(env.fileOf('s2'), await readFile(env.fileOf('s1'), 'utf8'));
  await env.open('s2');
  const taken = await env.linesOf('s2');
  assert.equal(taken.find((line) => line.type === 'carried').v, last.v);
  await env.write('s2', '二');
  await waitFor(async () => (await env.buffer.snapshot(env.ids.s2)).saved, '存上');
  assert.equal(await env.buffer.version(env.ids.s2), last.v + 1);
});

test('判完到抄完，上一份的账、方案、版本记录有一样变过：这次不接，什么都不动；自动接的下次照新的样子再判', async (t) => {
  const said = '又一句';
  const cases = {
    批注: (env, id) => env.comments.reply(env.ids.s1, id, said),
    正文: (env) => env.write('s1', '又改了'),
    面板: (env, id) => env.comments.agentReport(env.ids.s1, id, null, said, 'done', { session: 's1', attach: ({ item, latest }) => env.panels.add(env.ids.s1, { thread: id, item, latest, session: 's1', panel: { title: '第二块', controls: [] }, hold: true }) }),
  };
  for (const [what, change] of Object.entries(cases)) {
    for (const at of ['folder', 'ledger', 'proposals', 'log', 'meta']) {
      const env = await desk(t);
      let cut = null;
      await env.boot({ carrying: async (step) => {
        if (step !== cut?.at) return;
        const { run } = cut;
        cut = null;
        await run();
      } });
      env.panels = createProposals({ state: env.state, buffer: env.buffer });
      await env.open('s1');
      const { thread } = await env.comments.agentCreate(env.ids.s1, { anchor: '', label: '一处', location: { note: 1 }, text: '一条' }, { attach: ({ thread: on }) => env.panels.add(env.ids.s1, { thread: on, session: 's1', panel: { title: '第一块', controls: [] }, hold: true }) });
      cut = { at, run: () => change(env, thread.id) };
      await env.open('s2'); // 还在、文件一样：本来自动接
      assert.equal(cut, null, '真的插进去了');
      assert.deepEqual(await env.listed('s2'), [], `${what}在「${at}」变了：不接`);
      assert.deepEqual(await env.replaced(), []);
      assert.deepEqual(await readdir(join(env.state, 'carrying')), []);
      assert.equal((await offered(env)).from, env.ids.s1, '那一行还在');

      cut = { at, run: () => change(env, thread.id) };
      const answer = await click(env);
      assert.deepEqual([answer.status, (await answer.json()).error.code], [409, 'conflict'], '人点的也不接');
      assert.equal((await click(env)).status, 200, '没再变，就接上了');
      assert.deepEqual(await env.listed('s2'), await env.listed('s1'));
      const { panelId } = (await env.ledgerOf('s2')).threads[0];
      assert.ok(await env.panels.get(env.ids.s2, panelId), '账上指着的面板抄来了');
    }
  }
});

test('点的是哪一份就接哪一份：这当口换成了另一份，不接，那一行说的是现在这一份；没说哪一份的不收', async (t) => {
  const env = await desk(t);
  const third = await tempDir();
  await writeFile(join(third, env.name), env.start);
  env.join('s3', third);
  await env.open('s2');
  await env.open('s3');
  await env.write('s3', '第三份');
  await env.open('s1');
  await env.say('s1', '看到的是这一份');
  await env.write('s1', '定稿');
  const seen = await offered(env);
  assert.equal(seen.from, env.ids.s1);
  await env.say('s3', '后来又写了一句'); // 最后写过的变成它
  const answer = await click(env, 's2', seen.from);
  assert.deepEqual([answer.status, (await answer.json()).error.code], [409, 'conflict']);
  assert.deepEqual(await env.listed('s2'), []);
  assert.equal((await offered(env)).from, env.ids.s3);
  assert.equal((await request(env.handler, 'POST', `/files/${env.ids.s2}/carry`, {})).status, 400);
  assert.equal((await click(env)).status, 200);
  assert.deepEqual(await env.listed('s2'), ['后来又写了一句']);
});

test('人把批注从一格拖到同一张表的另一格：算动过，不会被换回去；只是跟着内容挪的不算', async (t) => {
  const TABLE = { type: 'table', x: 1200, y: 300, head: true, cols: { c1: { at: 1, w: 120 }, c2: { at: 2, w: 180 } }, rows: { r1: { at: 1, c1: '月份', c2: '收入' }, r2: { at: 2, c1: '三月', c2: '120 万' } } };
  const cell = (part) => ({ ids: ['tb'], part });
  for (const dragged of [true, false]) {
    const env = await desk(t, { name: 'plan.board.json' });
    await env.open('s1');
    await env.buffer.write(env.ids.s1, [{ op: 'set', path: 'elements/tb', data: TABLE, ifMatch: null }], { actor: 'person', session: 's1' });
    await env.buffer.flush(env.ids.s1);
    const { id } = await env.comments.create(env.ids.s1, { anchor: '#wb-tb', label: '一格', location: cell('rows/r2/c1'), text: '看这一格', session: 's1' });
    await writeFile(env.fileOf('s2'), await readFile(env.fileOf('s1'), 'utf8'));
    await env.open('s2');
    assert.deepEqual(await env.listed('s2'), ['看这一格'], '接来了');
    const moved = { thread: id, anchor: '#wb-tb', location: cell('rows/r2/c2'), ...(dragged ? {} : { was: cell('rows/r2/c1') }) };
    const answer = await (await request(env.handler, 'POST', `/files/${env.ids.s2}/comments/move`, moved)).json();
    assert.equal(answer.thread.movedAt, undefined, '不交给页面');
    await env.comments.reply(env.ids.s1, id, '那边又说一句');
    await env.boot();
    await env.open('s2');
    const [thread] = (await env.comments.list(env.ids.s2)).threads;
    assert.deepEqual([thread.location.part, thread.messages.length], dragged ? ['rows/r2/c2', 1] : ['rows/r2/c1', 2]);
    assert.equal(await offered(env), null, '两边各有新东西，也不让人点');
  }
});

test('两边的送达记录并在一起按时间排：最近一次是这里后来问的，不是上一份更早问的', async (t) => {
  const env = await desk(t);
  await env.open('s1');
  await env.comments.ask(env.ids.s1, { session: 's1', request: { text: '先问的' } });
  await env.write('s1', '定稿');
  await env.open('s2');
  await new Promise((resolve) => setTimeout(resolve, 3));
  await env.comments.ask(env.ids.s2, { session: 's2', request: { text: '后问的' } });
  await appendFile(join(env.state, 'files', env.ids.s1, 'deliveries.jsonl'), '{"at":17}\n读不出\n');
  await env.leave();
  await env.open('s2');
  assert.equal((await click(env)).status, 200);
  assert.equal((await env.comments.deliveries(env.ids.s2)).ask.to, 's2');
  const rows = (await readFile(join(env.state, 'files', env.ids.s2, 'deliveries.jsonl'), 'utf8')).split('\n');
  assert.deepEqual(rows.slice(0, 2).sort(), ['{"at":17}', '读不出'].sort(), '读不出时刻的在最前');
  assert.deepEqual(rows.slice(2, -1).map((row) => JSON.parse(row).request.text), ['先问的', '后问的']);
});

test('同一拍里来的：先换后追加，追加等换完、写进新的那本；两个换一个接一个', async () => {
  const dir = await tempDir();
  const did = [];
  const swap = (name) => swapIn(dir, async (flip) => {
    did.push(`${name} 开始`);
    await new Promise(setImmediate);
    flip();
    did.push(`${name} 换上`);
  });
  await Promise.all([swap('一'), writeIn(dir, null, () => did.push('追加')), swap('二'), writeIn(dir, null, () => did.push('又追加'))]);
  assert.deepEqual(did.filter((one) => /[一二]/.test(one)), ['一 开始', '一 换上', '二 开始', '二 换上']);
  const swapping = (what) => did.slice(0, did.indexOf(what)).filter((one) => one.endsWith('开始')).length - did.slice(0, did.indexOf(what)).filter((one) => one.endsWith('换上')).length;
  for (const what of ['追加', '又追加']) assert.deepEqual([did.indexOf(what) > did.indexOf('一 换上'), swapping(what)], [true, 0], `${what}：${did}`);
});

for (const [name, kind] of [['plan.board.json', 'board'], ['notes.md', 'text']]) {
  test(`${name}：带着不存在的条目去写，文件在这里没登记过：说没有这个条目，不打开、不登记、不接`, async (t) => {
    const env = await desk(t, { name });
    await env.open('s1');
    await env.say('s1', '那边有，能自动接');
    await env.boot();
    const state = await treeOf(env.state);
    await registerTools(env.mock.host, { buffer: env.buffer, comments: env.comments });
    const [protocol, input] = kind === 'board'
      ? [ARTIFACT_KIND, { writes: [{ op: 'update', path: 'elements/e3', patch: { text: '改' } }] }]
      : [TEXT_KIND, { edits: [{ old: '先备份', new: '先停机' }] }];
    await assert.rejects(env.mock.invoke(protocol, 'write', { file: name, item: 't-000000000000#1', ...input }, 's2'), { code: 'not_found', message: /没有这个条目/ });
    assert.deepEqual(await treeOf(env.state), state, '状态目录里什么都没多');
    assert.deepEqual(env.buffer.loaded(), []);
  });
}

test('只问画面开着没有：文件在这里没登记过，照没有画面开着答，不登记、不接', async (t) => {
  const env = await desk(t);
  await env.open('s1');
  await env.say('s1', '那边有，能自动接');
  await env.boot();
  const state = await treeOf(env.state);
  await registerTools(env.mock.host, { buffer: env.buffer, comments: env.comments });
  assert.deepEqual(await env.mock.invoke(ARTIFACT_KIND, 'focus', { file: 'notes.md' }, 's2'), { open: [] });
  assert.deepEqual(await treeOf(env.state), state, '状态目录里什么都没多');
  assert.deepEqual(env.buffer.loaded(), []);
});

test('接过来前后版本号一样：拿接之前的依据交，算过期；重启以后本的编号不变', async (t) => {
  const env = await desk(t);
  await env.open('s1');
  await env.write('s1', '一起有的');
  await writeFile(env.fileOf('s2'), await readFile(env.fileOf('s1'), 'utf8'));
  await env.open('s2'); // 从这里起两份是同一段来的，第一版那一批也一样
  await env.write('s1', '那边又写');
  await writeFile(env.fileOf('s2'), await readFile(env.fileOf('s1'), 'utf8'));
  const before = await env.buffer.snapshot(env.ids.s2, { checkDisk: true });
  assert.equal((await click(env)).status, 200);
  const after = await env.buffer.snapshot(env.ids.s2);
  assert.equal(after.version, before.version, '版本号碰巧一样');
  const commit = ({ version, log }, operation) => request(env.handler, 'POST', `/files/${env.ids.s2}/commit`, {
    session: 's2', operation, basis: { kind: 'artifact', version, log }, writes: [{ op: 'set', path: 'text/body', data: { text: '新的\n' } }],
  });
  const old = await commit(before, 'old');
  assert.deepEqual([old.status, (await old.json()).error.code], [409, 'stale']);
  await env.boot();
  await env.open('s2');
  assert.equal((await env.buffer.snapshot(env.ids.s2)).log, after.log);
  assert.equal((await commit(after, 'new')).status, 200);
});
