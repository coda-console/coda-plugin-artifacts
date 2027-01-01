// 视图侧的格式说明（plugin/view/host/formats/）和文字能力（capabilities/text.mjs）：说明和模块的适配器对得上；
// 文字的保存、合并、重发、卸下时收尾接着真的缓冲层跑。真编辑器、真浏览器的在 scripts/harness-markdown.mjs。
import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { access, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';
import { createBuffer } from '../plugin/lib/buffer.mjs';
import { createComments } from '../plugin/lib/comments.mjs';
import { formatNamed, formatOf } from '../plugin/lib/formats/index.mjs';
import { TEXT_PATH } from '../plugin/lib/formats/text-file.mjs';
import { filesHandler } from '../plugin/lib/service.mjs';
import { connectText } from '../plugin/view/host/capabilities/text.mjs';
import { FORMATS, formatFor, listedName } from '../plugin/view/host/formats/index.mjs';
import { html, loadTitle } from '../plugin/view/host/formats/html.mjs';
import { markdown } from '../plugin/view/host/formats/markdown.mjs';
import { leaveNotice } from '../plugin/view/host/reload.mjs';
import { saveState } from '../plugin/view/host/save-state.mjs';
import { withImages } from './support/image-listed.mjs';
import { withMusic } from './support/music-listed.mjs';
import { withThreeD } from './support/three-d-listed.mjs';
import { slot } from './support/kept.mjs';
import { PLUGIN, setup, tempDir, workspaceOf } from './support/mock-coda.mjs';
import { viaModule } from './support/view-host.mjs';

withImages();
withThreeD();
withMusic();

test('「最近改过的」和白板「文件」里的名字和首页同一个：图片带扩展名，左上正开着的那个名字不带', () => {
  const named = (path, title) => listedName(formatFor(path), path, title);
  assert.equal(named('照片/风景.jpg', '风景.jpg'), '风景.jpg');
  assert.equal(formatFor('照片/风景.jpg').nameOf('照片/风景.jpg'), '风景');
  assert.equal(named('接口.json.board.json', '接口.json'), '接口');
  assert.equal(named('docs/a.md', '计划'), '计划');
  assert.equal(named('feel.tune', '手感'), 'feel');
  // 模块还没给标题时：没有标题的格式是带扩展名的文件名，别的照它自己的叫法。
  assert.equal(named('照片/风景.jpg'), '风景.jpg');
  assert.equal(named('docs/a.md'), 'a');
  assert.equal(named('feel.tune'), 'feel');
  assert.equal(listedName(undefined, 'a/名单.xlsx'), '名单.xlsx');
});

test('每份说明都有对应的适配器：名字、扩展名、文字的路径一致，编辑器的入口页在；不认得的没有', async () => {
  for (const format of FORMATS) {
    for (const extension of format.extensions) assert.equal(formatOf(`x${extension}`), formatNamed(format.name));
    await access(join(PLUGIN, 'view', format.editor.page));
    if (format.editor.workers) await access(join(PLUGIN, 'view', format.editor.workers));
  }
  assert.equal(markdown.path, TEXT_PATH);
  assert.equal(html.path, TEXT_PATH);
  assert.deepEqual(['docs/a.md', 'a.board.json', 'a.html', 'b.htm', 'c.png', 'a.txt', ''].map((path) => formatFor(path)?.name), ['markdown', 'board', 'html', 'html', 'image', undefined, undefined]);
});

test('扩展名不分大小写：页面和模块认的是同一种（Coda 的菜单也这样匹配）', () => {
  for (const [path, name] of [['README.MD', 'markdown'], ['图.Board.JSON', 'board'], ['Index.HTML', 'html'], ['A.Htm', 'html']]) {
    assert.deepEqual([formatFor(path)?.name, formatOf(path).name], [name, name], path);
  }
  assert.equal(formatFor('BOARD.JSON'), undefined, '前面没有名字的不算白板');
});

test('清单里「在 Artifacts 中打开」：一种格式一条、各有各的图标，合起来正好是首页列的几种的扩展名', async () => {
  const { contributes, engines } = JSON.parse(await readFile(join(PLUGIN, 'package.json'), 'utf8'));
  const actions = contributes.fileActions;
  const takes = FORMATS.filter((format) => format.home);
  const suffixesOf = (format) => format.extensions.map((extension) => extension.slice(1)).toSorted();
  // 不去重：一个后缀写进两条，菜单里就有两项
  assert.deepEqual(actions.flatMap((action) => action.suffixes).toSorted(), takes.flatMap(suffixesOf).toSorted());
  // 标签前面的图标跟着后缀走，所以一条只管一种格式
  const formatOf = (action) => formatFor(`x.${action.suffixes[0]}`);
  for (const action of actions) assert.deepEqual(action.suffixes.toSorted(), suffixesOf(formatOf(action)), action.id);
  assert.deepEqual(Object.fromEntries(actions.map((action) => [formatOf(action).name, [action.id, action.icon]])), {
    board: ['open-artifact', 'rectangle.on.rectangle'],
    markdown: ['open-document', 'doc.text'],
    html: ['open-web', 'macwindow'],
    image: ['open-image', 'photo'],
    'three-d': ['open-model', 'cube'],
    music: ['open-music', 'music.note'],
  });
  // 四条的名字、视图、要的东西都一样：人看到的是同一个动作
  for (const { title, view, needs } of actions) assert.deepEqual({ title, view, needs }, { title: '在 Artifacts 中打开', view: 'board', needs: ['path', 'write'] });
  assert.deepEqual(contributes.views.find((view) => view.id === 'board')?.in, ['side']);
  assert.equal(formatFor('猫.JPG').home.look, 'cards', '首页列图片');
  assert.ok(engines.coda >= 115, '把话交给会话的 wake 从 API Level 115 起才有；一份文件一个标签 113 起，这一项（连同 icon）106 起');
});

test('点开时带的行号：只有文档说得出那一处，别的格式不管', () => {
  assert.deepEqual(FORMATS.filter((format) => format.spotOfLine).map((format) => [format.name, format.spotOfLine(41)]), [['markdown', 'L41']]);
});

test('网页叫什么：<title>，没有就第一个大标题，再没有是文件名；改了跟着变，别的改动不算', async () => {
  await loadTitle();
  const opened = (text) => html.titleOf({ type: 'snapshot', documents: [{ path: TEXT_PATH, data: { text } }] });
  assert.equal(opened('<!doctype html><title> 周末\n露营 </title><h1>大标题</h1>'), '周末 露营');
  assert.equal(opened('<title></title><svg><title>图里的</title></svg><h1>大<b>标题</b></h1>'), '大标题');
  assert.equal(opened('<p>没有标题</p>'), '');
  assert.equal(html.nameOf('docs/plan.html', ''), 'plan');
  assert.equal(html.nameOf('docs/plan.htm', '周末露营'), '周末露营');
  assert.equal(html.titleOf({ type: 'change', changes: { [TEXT_PATH]: { text: '<title>新的</title>' } } }), '新的');
  assert.equal(html.titleOf({ type: 'change', changes: { other: {} } }), undefined);
});

const DOC = '# 题\n\n第一段。\n\n第二段。\n';
const until = async (what, probe, ms = 4000) => {
  const end = Date.now() + ms;
  while (!(await probe())) {
    if (Date.now() > end) throw new Error(`没有等到：${what}`);
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
};

/**
 * 真的缓冲层和服务，加一个只有字符串的编辑器；`net.fail` 给了就由它决定这次请求怎么坏：'request' 没送到，'answer' 做了没回答，
 * 'late' 做了、回答扣着，放进 `net.late`（一个函数，给它 Response 或错误就照它回答）。`live()`：接上真的事件流。
 */
async function start(t, { content = DOC, timing = {}, writeDelayMs = 5, client = slot() } = {}) {
  const env = await setup();
  await writeFile(join(env.workspace, 'a.md'), content);
  const options = { host: env.mock.host, state: env.state, writeDelayMs, idleMs: 60_000, heartbeatMs: 60_000, watchDelayMs: 20 };
  const load = () => {
    env.buffer = createBuffer(options);
    env.handler = filesHandler(env.buffer, createComments({ host: env.mock.host, state: env.state, buffer: env.buffer }), env.state);
  };
  load();
  t.after(() => env.buffer.close().catch(() => {}));
  const { id } = await env.buffer.open({ session: 's1', path: 'a.md' });
  const net = { fail: null };
  const real = globalThis.fetch;
  viaModule(t, env);
  const module = globalThis.fetch;
  t.after(() => { globalThis.fetch = real; });
  globalThis.fetch = async (url, init) => {
    const body = String(url).endsWith('/write') ? JSON.parse(init.body) : null;
    if (body) net.origin = body.origin;
    const how = body && net.fail?.(body);
    if (how === 'request') throw new TypeError('没送到');
    const response = await module(url, init);
    if (how === 'answer') throw new TypeError('没有回答');
    if (how === 'late') return new Promise((resolve, reject) => { net.late = (answer = response) => (answer instanceof Error ? reject(answer) : resolve(answer)); });
    return response;
  };
  const status = saveState();
  const reports = [];
  const report = (event) => {
    reports.push(event);
    status.take(event);
  };
  const page = client.page();
  page.unsent.opened(id, 's1');
  const text = connectText({ id, session: 's1', path: TEXT_PATH, report, unsent: page.unsent, timing: { idleMs: 10, maxMs: 50, retryMs: 10, ...timing } });
  const take = (event) => {
    status.take(event);
    text.take(event);
  };
  const subscribe = async () => {
    const snapshot = await env.buffer.snapshot(id);
    take({ type: 'snapshot', ...snapshot });
  };
  await subscribe();
  const editor = {
    value: text.capability.current(),
    composing: () => false,
    text: () => editor.value,
    apply: (changes) => { for (const { from, to, insert } of changes.toReversed()) editor.value = editor.value.slice(0, from) + insert + editor.value.slice(to); },
    replace: (from, to, insert) => editor.apply([{ from, to, insert }]),
  };
  const seen = [];
  const binding = text.capability.attach(editor, (state) => seen.push(state));
  return {
    ...env, id, net, client, page, text, take, subscribe, editor, binding, seen, reports, status,
    live: async () => {
      const stop = await env.buffer.connect(id, {}, { send: take, end: () => {} });
      t.after(stop);
      return stop;
    },
    restart: async () => {
      await env.buffer.close();
      load();
      await env.buffer.open({ session: 's1', path: 'a.md' });
    },
    now: async () => (await env.buffer.snapshot(id)).documents[0].data.text,
    /** 视图写入时带的记号；模块现在那份，照事件的形状。 */
    origin: () => net.origin,
    written: async () => {
      const { documents: [{ path, data, sha256 }], seq, epoch, version } = await env.buffer.snapshot(id);
      return { changes: { [path]: data }, hashes: { [path]: sha256 }, seq, epoch, version };
    },
    disk: () => readFile(join(env.workspace, 'a.md'), 'utf8'),
    agent: async (find, next) => {
      const document = (await env.buffer.snapshot(id)).documents[0];
      const receipt = await env.buffer.write(id, [{ op: 'set', path: TEXT_PATH, data: { text: document.data.text.replace(find, next) }, ifMatch: document.sha256 }], { actor: 'agent', session: 's1' });
      return { type: 'change', actor: 'agent', session: 's1', origin: null, changes: receipt.documents, hashes: receipt.hashes, seq: receipt.seq, epoch: receipt.epoch };
    },
    edit(find, next) {
      editor.value = editor.value.replace(find, next);
      binding.edited();
    },
  };
}

test('依据对不上：合并后重交，两边都在；一直算「保存中」，不说成出错', async (t) => {
  const env = await start(t);
  await env.agent('第二段', '第二段（助手）'); // 这条改动的事件还没到视图
  env.edit('第一段', '第一段（我）');
  const lines = new Set();
  await until('合并后写进去', async () => {
    lines.add(env.status.text());
    return (await env.now()).includes('（我）');
  });
  assert.equal(await env.now(), '# 题\n\n第一段（我）。\n\n第二段（助手）。\n');
  assert.equal(env.editor.value, await env.now());
  assert.ok(env.reports.some((one) => one.type === 'write-failed' && one.merging));
  assert.ok([...lines].every((line) => ['保存中', '已保存'].includes(line)), [...lines].join('；'));
});

test('写的时候带着底稿的哈希，不带后来见到的：还没套进编辑器的改动不会被盖掉', async (t) => {
  const env = await start(t);
  const composing = { now: true };
  env.editor.composing = () => composing.now;
  env.take(await env.agent('第二段', '第二段（助手）')); // 组字中：先不套
  assert.ok(!env.editor.value.includes('助手'));
  env.editor.value = env.editor.value.replace('第一段', '第一段（我）');
  composing.now = false;
  env.binding.composed();
  await until('都在', async () => (await env.now()) === '# 题\n\n第一段（我）。\n\n第二段（助手）。\n');
});

test('没收到回答：栏上写明正在核对，用同一个编号重发，只写进去一次；答复来了就收起', async (t) => {
  const env = await start(t);
  const ids = [];
  env.net.fail = ({ writeId }) => {
    ids.push(writeId);
    return ids.length < 3 ? 'answer' : null;
  };
  env.edit('第一段', '第一段（我）');
  await until('重发', () => ids.length === 2);
  assert.match(env.status.text(), /正在核对/);
  await until('有了答复', () => env.reports.some((one) => one.type === 'checked'));
  assert.equal(new Set(ids).size, 1);
  assert.equal((await env.buffer.snapshot(env.id)).version, 2);
  assert.doesNotMatch(env.status.text(), /核对/);
});

// 平台替模块回答的 503：不知道写没写进去。
const lost = () => new Response('', { status: 503 });
const MINE = DOC.replace('第一段', '第一段（我）');

test('同一笔写入，事件流和请求的回答谁先确认都算数：503、断开、正常回答，先到后到都停在「已保存」，不再重发', async (t) => {
  const answers = { 503: lost, 断开: () => new TypeError('断了'), 正常: () => undefined };
  for (const [name, answer] of Object.entries(answers)) {
    // 事件先到，回答后到。
    const env = await start(t);
    await env.live();
    let sent = 0;
    env.net.fail = () => (sent++ === 0 ? 'late' : null);
    env.edit('第一段', '第一段（我）');
    await until(`${name}：回答还没来，事件已经确认`, () => env.net.late && env.status.text() === '已保存');
    assert.equal(env.status.unsaved(), null);
    env.net.late(answer());
    await new Promise((resolve) => setTimeout(resolve, 60));
    assert.deepEqual([name, env.status.text(), env.status.unsaved(), sent, await env.disk()], [name, '已保存', null, 1, MINE]);
    assert.equal(env.reports.filter((one) => one.type === 'write-end').length, 1, '一笔只结一次');
    assert.ok(!env.reports.some((one) => one.type === 'write-failed'), '确认过了的又说成不明');
  }
});

test('回答先丢了，事件后到：核对随事件收起，不靠重发', async (t) => {
  const env = await start(t, { timing: { retryMs: 2000 } });
  let sent = 0;
  env.net.fail = () => (sent++ === 0 ? 'late' : null);
  env.edit('第一段', '第一段（我）');
  await until('发出去了', () => env.net.late);
  env.net.late(lost());
  await until('说不清', () => /正在核对/.test(env.status.text()));
  assert.equal(env.status.unsaved().settling, true);
  const event = { type: 'change', actor: 'person', session: 's1', origin: env.origin(), ...(await env.written()) };
  env.take(event);
  env.take({ type: 'saved', seq: event.seq, epoch: event.epoch });
  assert.deepEqual([env.status.text(), env.status.unsaved(), sent], ['已保存', null, 1]);
  // 后面的写入照常，自己丢了回答照样说。
  env.net.fail = () => 'late';
  env.net.late = null;
  env.edit('第二段', '第二段（我）');
  await until('又发了一次', () => env.net.late);
  assert.equal(env.status.text(), '保存中', '上一笔多结了一次');
  env.net.late(lost());
  await until('这一笔又说不清', () => /正在核对/.test(env.status.text()));
  // 事件一直没来：重发问到了也收起。
  env.net.fail = null;
  await until('重发问到了', () => !/核对/.test(env.status.text()));
  assert.equal(await env.now(), MINE.replace('第二段', '第二段（我）'));
});

test('回答丢了又断了线：连上后用同一个编号问到了就收起；连上后补来的是事件也一样', async (t) => {
  for (const how of ['快照', '事件']) {
    const env = await start(t, { timing: { retryMs: how === '快照' ? 200 : 2000 } });
    const ids = [];
    env.net.fail = ({ writeId }) => (ids.push(writeId) === 1 ? 'answer' : null);
    env.take({ type: 'connection', connected: false });
    env.edit('第一段', '第一段（我）');
    await until('说不清', () => /正在核对/.test(env.status.text()));
    if (how === '快照') {
      await env.subscribe();
      env.take({ type: 'connection', connected: true });
    } else {
      env.take({ type: 'change', actor: 'person', session: 's1', origin: env.origin(), ...(await env.written()) });
      env.take({ type: 'connection', connected: true });
      await env.subscribe();
    }
    await until(`${how}：收起`, () => !/核对/.test(env.status.text()));
    await env.buffer.flush(env.id);
    await env.subscribe();
    assert.deepEqual([env.status.text(), env.status.unsaved(), new Set(ids).size, await env.disk()], ['已保存', null, 1, MINE]);
    if (how === '事件') assert.equal(ids.length, 1);
  }
});

/* ---------- 超过 2 MB ---------- */

const LONG = 1_100_000; // 两行各这么长：各自没超，合起来超了
const X = 'X'.repeat(LONG);
const Y = 'Y'.repeat(LONG);
const OVER = `${X}\n${Y}\n`;

/** 人改第一行、外部改第二行，合起来超了，模块停着不写；视图已经是合起来的那份。 */
async function over(t) {
  const env = await start(t, { content: 'A\nB\n', writeDelayMs: 100 });
  await env.live();
  await env.buffer.write(env.id, [{ op: 'set', path: TEXT_PATH, data: { text: `${X}\nB\n` } }], { actor: 'person', session: 's1' });
  writeFileSync(join(env.workspace, 'a.md'), `A\n${Y}\n`); // 还没写回，外部先改了
  await until('停在超限上', () => env.status.problem()?.code === 'unwritable' && env.editor.value === OVER);
  const leave = () => leaveNotice({ info: env.status.unsaved(), status: env.status.text(), waiting: false, file: '文档' });
  return { ...env, leave, set: (value) => ((env.editor.value = value), env.binding.edited()) };
}
const HELD = '文档超过 2 MB，暂时没写进文件；删短就会自己写进去';

test('合起来超过 2 MB：名字旁、重新打开前的确认都说清没写进文件、删短就好，离开不丢；删短后自己写回', async (t) => {
  const env = await over(t);
  assert.equal(env.status.text(), HELD);
  assert.deepEqual(env.leave(), {
    text: `改动已由插件收下，还没写进文档文件。现在重新打开不会丢它们（${HELD}）。`,
    choices: [{ id: 'discard', label: '重新打开' }, { id: 'cancel', label: '取消' }],
  });
  // 模块收下了，批注照样能建。
  assert.equal(await env.binding.settled(), true);
  env.set(`X\n${Y}\n`);
  await until('自己写回', () => env.status.text() === '已保存');
  assert.deepEqual([env.status.unsaved(), await env.disk()], [null, `X\n${Y}\n`]);
});

for (const late of [false, true]) {
  test(`超过 2 MB 又接着打字，当场不收${late ? '，回答还在路上时助手已经删短' : ''}：说清没存下；别处删短了，不用再打字就自己交上`, async (t) => {
    const env = await over(t);
    let sent = 0;
    if (late) env.net.fail = () => (sent++ === 0 ? 'late' : null);
    env.set(`${OVER}多打的\n`);
    if (late) await until('回答扣着', () => env.net.late);
    else {
      const note = `${HELD} · 刚写的还没存上，接着改会再试：文档超过 2 MB`;
      await until('说没存下', () => env.status.text() === note);
      assert.deepEqual(env.leave(), {
        text: `刚写的还没存上。现在重新打开，这些没存上的改动会丢掉；另有改动已由插件收下，还没写进文档文件，不会丢（${note}）。`,
        choices: [{ id: 'discard', label: '放弃改动，现在重新打开' }, { id: 'cancel', label: '取消' }],
      });
      assert.equal(await env.binding.settled(), false);
    }
    await env.agent(X, 'X');
    if (late) env.net.late();
    await until('自己交上', async () => env.status.text() === '已保存' && (await env.now()) === `X\n${Y}\n多打的\n`);
    assert.deepEqual([env.status.unsaved(), await env.disk(), await env.binding.settled()], [null, `X\n${Y}\n多打的\n`, true]);
  });
}

test('打字打到超过 2 MB，当场不收：不说「已保存」，不说不再重试；回答丢过、重发才被拒也一样，删短就存上', async (t) => {
  for (const lose of [false, true]) {
    const env = await start(t, { content: `${X}\nB\n` });
    await env.live();
    let sent = 0;
    env.net.fail = () => (lose && sent++ === 0 ? 'request' : null);
    env.editor.value = OVER;
    env.binding.edited();
    await until('说没存下', () => env.status.text() === '刚写的还没存上，接着改会再试：文档超过 2 MB');
    assert.deepEqual(env.status.unsaved(), { settling: false, lost: 1, held: false, again: true });
    assert.equal(await env.binding.settled(), false);
    env.editor.value = `${X}\n短\n`;
    env.binding.edited();
    await until('存上', () => env.status.text() === '已保存');
    assert.deepEqual([env.status.unsaved(), await env.disk()], [null, `${X}\n短\n`]);
  }
});

test('模块重启：写在途时没送到、送到了没回答，都不丢也不多一份', async (t) => {
  for (const how of ['request', 'answer']) {
    const env = await start(t);
    let lost = 0;
    env.net.fail = () => (lost++ === 0 ? how : null);
    env.edit('第一段', '第一段改过了');
    await until('丢了一次', () => lost === 1);
    await env.restart();
    await env.subscribe();
    env.edit('第二段', '第二段也改了');
    await until(`${how}：写进去`, async () => (await env.now()) === '# 题\n\n第一段改过了。\n\n第二段也改了。\n');
    assert.equal(env.editor.value, await env.now());
  }
});

test('同一处两边都改：冲突带着是谁改的；选一份后只剩那份', async (t) => {
  const env = await start(t);
  env.edit('第一段。', '第一段我改的。');
  env.take(await env.agent('第一段。', '第一段助手改的。'));
  await until('有冲突', () => env.seen.at(-1)?.conflicts.length === 1);
  const [conflict] = env.binding.conflicts();
  assert.equal(conflict.by, 'agent');
  await until('两份都存下', async () => /我改的[^]*助手改的|助手改的[^]*我改的/.test(await env.now()));
  env.binding.resolve(env.binding.conflicts()[0].id, 'theirs');
  await until('只剩助手的', async () => (await env.now()) === '# 题\n\n第一段助手改的。\n\n第二段。\n');
  assert.deepEqual(env.binding.conflicts(), []);
});

test('编辑器卸下时没交的字接着交完，不再报给外壳；卸下后可以再接一个', async (t) => {
  const env = await start(t, { timing: { idleMs: 300, maxMs: 2000 } });
  let tries = 0;
  env.net.fail = () => (tries++ < 2 ? 'request' : null);
  await env.agent('第二段', '第二段（助手）');
  env.edit('第一段', '第一段（最后）');
  const reported = env.reports.length;
  env.binding.detach();
  env.editor.value = '卸下之后编辑器里是什么都不该再看';
  await until('写进去', async () => (await env.now()) === '# 题\n\n第一段（最后）。\n\n第二段（助手）。\n');
  assert.equal(env.reports.length, reported);
  await env.subscribe();
  const again = { ...env.editor, value: '' };
  env.text.capability.attach(again).detach();
});

test('放弃的期限到了：不再重试', async (t) => {
  const env = await start(t, { timing: { closeMs: 40 } });
  let tries = 0;
  env.net.fail = () => {
    tries += 1;
    return 'request';
  };
  env.edit('第一段', '第一段（最后）');
  env.binding.detach();
  await new Promise((resolve) => setTimeout(resolve, 150));
  const then = tries;
  await new Promise((resolve) => setTimeout(resolve, 150));
  assert.ok(then > 0);
  assert.equal(tries, then);
});

/** 同一台设备上又载入一页，打开同一份文档：`session` 的会话。回答补交的结果。 */
/** 新开一页。`expected`：这一页该补交出几份——有该补的就等它说完，没有的只能看一小会儿。 */
async function reopen(env, session = 's1', id = env.id, expected = 0) {
  const page = env.client.page();
  page.unsent.opened(id, session);
  const text = connectText({ id, session, path: TEXT_PATH, report: () => {}, unsent: page.unsent });
  if (expected) await until('补交完', () => page.told.length >= expected);
  else await new Promise((resolve) => setTimeout(resolve, 100));
  text.close();
  return page.told;
}

test('刚打的字在客户端留一份底：一改就存，只有打的字；交上了就清；没交上页面就没了，下次打开补上，别的会话不拿', async (t) => {
  const env = await start(t, { timing: { idleMs: 60_000, maxMs: 60_000, closeMs: 20 } });
  t.after(() => env.binding.detach()); // 那一页早就没了：停掉它
  env.edit('第一段', '第一段（我）');
  const [entry] = env.client.entries();
  assert.deepEqual([entry.session, entry.file, entry.steps.map(({ changes }) => changes.map(({ insert }) => insert))], ['s1', env.id, [['（我）']]]);
  assert.ok(!JSON.stringify(env.client.kept).includes('第二段'), '没改的字不在');
  await env.agent('第二段', '第二段（助手）');
  await env.restart();
  const others = await reopen(env, 's2');
  assert.deepEqual(others, []);
  assert.equal(await env.now(), DOC.replace('第二段', '第二段（助手）'));
  assert.deepEqual(await reopen(env, 's1', env.id, 1), [{ id: env.id, restored: 1, lost: 0, stuck: null }]);
  assert.equal(await env.now(), DOC.replace('第一段', '第一段（我）').replace('第二段', '第二段（助手）'));
  assert.equal(env.client.kept, null);
});

test('同一个会话换了工作目录：没交上的不补到那边同名的文档里；回到原来那份才补', async (t) => {
  const env = await start(t, { timing: { idleMs: 60_000, maxMs: 60_000, closeMs: 20 } });
  t.after(() => env.binding.detach()); // 那一页早就没了：停掉它
  env.edit('第一段', '第一段（我）');
  const there = await tempDir('coda-artifacts-ws-');
  await writeFile(join(there, 'a.md'), DOC);
  env.mock.threads.s1 = workspaceOf(there);
  const { id } = await env.buffer.open({ session: 's1', path: 'a.md' });
  assert.notEqual(id, env.id);
  assert.deepEqual(await reopen(env, 's1', id), []);
  assert.equal((await env.buffer.snapshot(id)).documents[0].data.text, DOC);
  assert.deepEqual(await reopen(env, 's1', env.id, 1), [{ id: env.id, restored: 1, lost: 0, stuck: null }]);
  assert.equal(await env.now(), DOC.replace('第一段', '第一段（我）'));
  assert.equal(env.client.kept, null);
});

test('页面要走时不等停手，先发出去；到了就不留底，没到（断网）底子还在；换文件交完了也不留', async (t) => {
  const env = await start(t, { timing: { idleMs: 1500, maxMs: 1500, retryMs: 1500 } });
  env.edit('第一段', '第一段（我）');
  env.page.unsent.leave();
  await until('写进去了', async () => (await env.now()).includes('（我）'));
  await until('底子清掉', () => env.client.kept === null);
  env.net.fail = () => 'request';
  env.edit('第二段', '第二段（断网）');
  env.page.unsent.leave();
  await until('没送到', () => env.status.text().includes('重试') || env.status.text().includes('核对'));
  assert.equal(env.client.entries()[0].steps[0].changes[0].insert, '（断网）');
  env.net.fail = null;
  env.binding.detach(); // 换文件：接过去接着交，重发
  await until('写进去了', async () => (await env.now()).includes('（断网）'));
  await until('底子清掉', () => env.client.kept === null);
});

test('选了放弃、还没跳走：停手到点了也不送；没走成就接着送', async (t) => {
  const env = await start(t, { timing: { idleMs: 20, maxMs: 40, retryMs: 20 } });
  env.edit('第一段', '第一段（还是要的）');
  const undo = env.page.unsent.discard(env.id);
  await new Promise((resolve) => setTimeout(resolve, 150));
  assert.equal(await env.now(), DOC);
  undo();
  await until('接着送', async () => (await env.now()).includes('还是要的'));
  await until('底子清掉', () => env.client.kept === null);
});

test('人选了放弃再换文件：攒着的字不再送出去，底也清了，下次打开不会补回来；没选放弃的照旧接着交', async (t) => {
  const env = await start(t, { timing: { idleMs: 60_000, maxMs: 60_000, closeMs: 200 } });
  env.edit('第一段', '第一段（不要了）');
  assert.equal(env.client.entries().length, 1);
  env.page.unsent.discard(env.id);
  env.page.unsent.leave();
  env.binding.detach();
  assert.equal(env.client.kept, null);
  await new Promise((resolve) => setTimeout(resolve, 100));
  assert.equal(await env.now(), DOC);
  assert.deepEqual(await reopen(env), []);
  assert.equal(await env.now(), DOC);
});
