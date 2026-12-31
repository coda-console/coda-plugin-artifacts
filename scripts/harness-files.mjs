// 「全部文件」这一页单独的测试台：真的模块（boards 服务）、真的页面（view/host/files-page.mjs）、和插件视图一样的内容安全策略。
//   node scripts/harness-files.mjs                    全部步骤（自己造一个工作目录，跑完删掉）
//   node scripts/harness-files.mjs --only=找回       只跑名字以它开头的
//   node scripts/harness-files.mjs --shots <目录> [--dir <工作目录>]   只截图；--dir 指一个现成的目录，只读；再带 --lost 只截「找回」，带 --opening 只截正在打开，带 --pictures 只截图片那几张
// 图片那几步的小图是算图进程真画的：先在 plugin/ 里装好依赖。
// 首页怎么进来、打开以后怎样，在 harness.mjs、harness-markdown.mjs 里。
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdir, mkdtemp, readFile, realpath, rm, utimes, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, extname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { boardsHandler } from '../plugin/lib/boards.mjs';
import { createBuffer } from '../plugin/lib/buffer.mjs';
import { createComments } from '../plugin/lib/comments.mjs';
import { imageFormatOn } from '../plugin/lib/formats/image.mjs';
import { registerFormat } from '../plugin/lib/formats/index.mjs';
import { deskFor } from '../plugin/lib/image/desk.mjs';
import { createLost } from '../plugin/lib/lost.mjs';
import { sharedMade } from '../plugin/lib/matter.mjs';
import { picture } from '../test/support/image-fake.mjs';
import { mockCoda, workspaceOf } from '../test/support/mock-coda.mjs';
import { launch } from './cdp.mjs';
import { TYPES, VIEW_POLICY, spent } from './harness-host.mjs';

const PLUGIN = fileURLToPath(new URL('../plugin/', import.meta.url));
const option = (name) => (process.argv.includes(name) ? process.argv[process.argv.indexOf(name) + 1] : null);
const SHOTS = option('--shots');
const DIR = option('--dir');
const ONLY = process.argv.find((arg) => arg.startsWith('--only='))?.slice(7) ?? '';

const board = (title, items = [], format = 'open-artifacts-whiteboard') => JSON.stringify({ format, version: 1, title, items }, null, 1);
const note = (id, x, y, color = 'yellow') => ({ type: 'note', id, x, y, w: 180, h: 180, text: '一', color });
const EVIL = '<img src=x onerror="document.title=1">';
const FILES = {
  '项目/路线图.board.json': board('路线图', [note('a', 0, 0), note('b', 300, 0, 'blue'), { type: 'arrow', id: 'c', from: 'a', to: 'b' }]),
  '画布.json.board.json': board('画布.json'),
  '坏的.board.json': '{"title": "半截',
  '怪名字.board.json': board(EVIL, [note('a', 0, 0, EVIL)]),
  'README.md': '# 总览 **一**\n',
  'docs/计划.md': '# 十二月的计划\n',
  'docs/没有标题.md': '只有正文\n',
  'docs/说明.md': `# ${EVIL}\n`,
  'test/fixtures/样本.md': '# 样本文档\n',
  'skills/a/SKILL.md': '# 技能\n',
  '导出的.json': board('导出来的', [note('a', 0, 0)], 'open-artifact-whiteboard'),
  'package.json': '{"name":"x"}\n',
};

const root = await realpath(await mkdtemp(join(tmpdir(), 'harness-files-')));
const state = join(root, 'state');
let workspace = DIR ? await realpath(DIR) : join(root, 'workspace');
// 图片格式和产品里一样在起来时登记，小图真的由算图进程画。
const desk = deskFor(mockCoda({ state, threads: {} }).host);
registerFormat(imageFormatOn(desk, { made: sharedMade(state) }));
async function fill(files) {
  workspace = join(root, `workspace-${Math.random().toString(36).slice(2, 8)}`);
  await mkdir(workspace, { recursive: true });
  for (const [path, text] of Object.entries(files)) {
    await mkdir(dirname(join(workspace, path)), { recursive: true });
    await writeFile(join(workspace, path), text);
  }
}

const worlds = []; // 开过的，跑完一起关（那一步没过也关得掉）
/**
 * 一个真的仓库，`files` 都在归档了的会话里：各写一句、留一条批注，工作树收走；`days`：过了几天，`kept`：不倒计时的几个，`seen`：只打开看过、没留批注的几个，`same`：这里已经有的同名文件，`commit`：这里已经提交的。
 * 回答 { handler, said(path)（那份的批注）, clock（现在是几时）, tidy（到期的清掉）, close }，工作目录换成它。
 */
async function archived(files, { days = 0, kept = [], seen = [], same = {}, commit = {} } = {}) {
  await fill(commit);
  const git = (...args) => promisify(execFile)('git', ['-c', 'user.name=test', '-c', 'user.email=test@example.com', '-c', 'commit.gpgsign=false', ...args], { cwd: workspace });
  await git('init', '-q', '-b', 'main');
  await git('add', '-A');
  await git('commit', '-qm', '开头', '--allow-empty');
  const state = await mkdtemp(join(root, 'lost-'));
  const threads = { s: workspaceOf(workspace) };
  const { host } = mockCoda({ state, threads });
  const buffer = createBuffer({ host, state, writeDelayMs: 5, watchDelayMs: 1000, idleMs: 60_000 });
  const comments = createComments({ host, state, buffer });
  const clock = { now: Date.now() };
  const trees = [];
  for (const [path, text] of Object.entries(files)) {
    const session = `t${trees.length}`;
    const tree = join(root, `${state.split('/').pop()}-${session}`);
    trees.push(tree);
    await git('worktree', 'add', '-q', '-b', session, tree);
    threads[session] = workspaceOf(tree);
    await mkdir(dirname(join(tree, path)), { recursive: true });
    await writeFile(join(tree, path), text);
    const { id } = await buffer.open({ session, path, only: undefined });
    if (!seen.includes(path)) await comments.create(id, { anchor: '', label: '一处', location: { note: 1 }, text: '先别删', session });
    if (kept.includes(path)) { // 旧的登记没有那几样，从不倒计时
      const file = join(state, 'files', id, 'meta.json');
      const { seat: _seat, ...meta } = JSON.parse(await readFile(file, 'utf8'));
      await writeFile(file, JSON.stringify(meta));
    }
  }
  await buffer.close();
  for (const tree of trees) await git('worktree', 'remove', '--force', tree);
  const fresh = createBuffer({ host, state, writeDelayMs: 5, watchDelayMs: 1000, idleMs: 60_000 });
  const found = createLost({ host, state, buffer: fresh, now: () => clock.now });
  await found.list('s'); // 从这里起算
  await found.settled();
  clock.now += days * 86_400_000;
  for (const [path, text] of Object.entries(same)) {
    await mkdir(dirname(join(workspace, path)), { recursive: true });
    await writeFile(join(workspace, path), text);
  }
  const world = {
    handler: boardsHandler(host, join(PLUGIN, 'fixtures/sample.board.json'), state, { lost: found }),
    clock,
    /** 到期的收拾干净（页面不知道）。 */
    async tidy() {
      await found.list('s');
      await found.settled();
    },
    async said(path) {
      const { id } = await fresh.open({ session: 's', path });
      return (await createComments({ host, state, buffer: fresh }).list(id)).threads.map((one) => one.messages[0].text);
    },
    async close() {
      await found.settled();
      await fresh.close();
    },
  };
  worlds.push(world);
  return world;
}

// wait：扣住一条路由（hold 做的那道闸），`held` 数真的挂上来几个请求；trickle：小图一次只答头一张，别的说还没轮到（stuck：一张都不答）；missed：这几张小图说这会儿没做成；dropped：页面中途不要了的请求数。
// lag：这条路由的下一个请求到了服务端先拖着，还没挂闸；台子问起「挂上没」、或换了一道闸（go），它才往下走，不靠钟。
const net = { fail: new Set(), wait: null, lag: null, go: null, trickle: false, stuck: false, missed: new Set(), dropped: 0 };
let handler = boardsHandler({ workspace: async () => ({ path: workspace, project: null }) }, join(PLUGIN, 'fixtures/sample.board.json'), state);
const PAGE = `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1, maximum-scale=1, viewport-fit=cover">
<meta http-equiv="Content-Security-Policy" content="POLICY"><title>全部文件</title><link rel="icon" href="data:,"><link rel="stylesheet" href="./host/files-page.css"><style>html,body{margin:0;height:100%}</style></head><body><div id="here" style="position:fixed;inset:0"></div><script type="module">
import { filesPage } from './host/files-page.mjs';
import { FORMATS } from './host/formats/index.mjs';
import { pathOfInput } from './host/entry.mjs';
const three = location.hash.includes('three');
window.icons = FORMATS.map((one) => one.icon);
window.did = { opened: [], failed: [], asked: [], answered: [], strays: [] };
const ask = async (route, body, until) => {
  did.asked.push([route, body]);
  let response, answer;
  try {
    response = await fetch('/service/boards/' + route, { method: 'POST', body: JSON.stringify({ session: 's', ...body }), signal: until });
    answer = await response.json();
  } finally {
    did.answered.push(route);
  }
  if (!response.ok) throw Object.assign(new Error(answer.error.message), { code: answer.error.code });
  return answer;
};
const plain = { ...FORMATS[1], name: 'plain', extensions: ['.note'], typed: ['.note'], words: { file: '便笺', one: '这张便笺' }, home: { look: 'rows', create: true } };
window.page = filesPage({
  container: document.getElementById('here'), phone: location.hash.includes('phone'), formats: three ? [...FORMATS, plain] : FORMATS,
  load: (body) => ask('files', body), thumbs: (paths, until) => ask('thumbs', { paths }, until), plan: (body) => ask('new', { ...body, dry: true }), create: (body) => ask('new', body),
  adopt: (body) => ask('adopt', body), sample: () => ask('sample', {}), lost: () => ask('lost', {}), putBack: (body) => ask('back', body), pathOf: pathOfInput,
  open: async (path) => (path === did.bad ? page.complain('打不开：坏了') : did.opened.push(path)), diagnose: () => did.opened.push('诊断'),
  viewed: { watch: (draw) => { window.saw = draw; } },
  pointed: { rows: () => window.leading ?? [], onChange: (run) => { window.lead = (rows) => { window.leading = rows; run(); }; return () => {}; }, watch: () => {} },
  ...(location.hash.includes('back') && { back: { path: 'docs/说明.md', name: '说明', run: () => {} } }),
  ...(location.hash.includes('several') && { opened: { rows: () => [{ id: 'm', name: '十二月的计划', path: 'docs/计划.md', icon: '' }], taken: () => [], off: () => {}, onChange: () => () => {}, watch: () => {} } }),
  strays: { watch: (draw) => { window.stray = draw; }, drop: (id) => did.strays.push(['不要了', id]), open: async (path, id) => did.strays.push([path, id]) },
  failed: (error, retry) => { did.failed.push(error.message); page.say('列不出文件：' + error.message, { label: '再试一次', run: retry }); },
});
await page.refresh();
window.ready = true;
</script></body></html>`;
// 首页原样：视图的 index.html 里那段正文和两张样式表，加上真的 chooseFile（entry.mjs）。
const HOME = `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<meta http-equiv="Content-Security-Policy" content="POLICY"><title>Coda Artifacts</title><link rel="icon" href="data:,">LINKS<style>html,body{height:100%}</style></head><body>BODY<script type="module">
import { chooseFile } from './host/entry.mjs';
import { SERVICE } from './host/service.mjs';
import { createTurn } from './host/turn-to.mjs';
const real = window.fetch.bind(window);
window.fetch = (input, init) => real(String(input).replace(SERVICE, '/service/'), init);
window.did = { opened: [], answer: {} };
// 打开一直不回答，等 did.answer[路径](没开成的原因) 放行：首页留在原地，点过的看得出点过。single 是一份文件一个标签的页。
const open = (path) => (did.opened.push(path), new Promise((done, fail) => { did.answer[path] = (why) => (why ? fail(Object.assign(new Error(why), { said: true })) : done(path)); }));
const turn = location.hash.includes('single') ? { turn: createTurn({ one: true, coda: { open: async () => {} }, ask: async (_, { path }) => ({ absolute: '/w/' + await open(path) }) }) } : {};
chooseFile({ ...turn, session: location.hash.includes('nosession') ? null : 's', open, diagnose: () => did.opened.push('诊断') });
window.ready = true;
</script></body></html>`;
const server = createServer(async (req, res) => {
  const { pathname } = new URL(req.url, 'http://x');
  const origin = `http://${req.headers.host}`;
  const send = (status, type, body) => res.writeHead(status, { 'content-type': type, 'cache-control': 'no-store' }).end(body);
  if (pathname.startsWith('/service/boards/')) {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const route = pathname.slice('/service/boards'.length);
    if (net.fail.has(route)) return send(503, TYPES['.json'], '{"error":{"code":"unavailable","message":"模块不在"}}');
    const gone = new AbortController();
    res.on('close', () => {
      if (res.writableEnded) return;
      net.dropped += 1;
      gone.abort();
    });
    if (net.lag === route) {
      net.lag = null;
      await new Promise((go) => { net.go = go; });
    }
    const gate = net.wait?.route === route ? net.wait : null;
    if (gate) {
      gate.held += 1;
      await gate.until;
    }
    let body = Buffer.concat(chunks);
    const asked = route === '/thumbs' && (net.trickle || net.stuck) ? JSON.parse(body) : null;
    if (asked) body = JSON.stringify({ ...asked, paths: net.stuck ? [] : asked.paths.slice(0, 1) });
    const response = await handler(new Request(`http://x${route}`, { method: 'POST', body }), { signal: gone.signal });
    if (route === '/thumbs' && net.missed.size > 0) {
      const { paths } = JSON.parse(body), answer = await response.json(), failed = paths.flatMap((path, at) => (net.missed.has(path) ? [at] : []));
      return send(200, TYPES['.json'], JSON.stringify({ ...answer, thumbs: answer.thumbs.map((one, at) => (failed.includes(at) ? null : one)), failed }));
    }
    if (!asked) return send(response.status, TYPES['.json'], await response.text());
    const { thumbs } = await response.json();
    return send(200, TYPES['.json'], JSON.stringify({ thumbs: asked.paths.map((_, at) => thumbs[at] ?? null), later: asked.paths.map((_, at) => at).slice(thumbs.length) }));
  }
  if (pathname === '/view/home.html') {
    const real = await readFile(join(PLUGIN, 'view/index.html'), 'utf8');
    const links = real.match(/<link rel="stylesheet"[^>]*>/g).join('').replaceAll('./host/', '../view/host/');
    const markup = real.slice(real.indexOf('<body>') + 6, real.indexOf('</body>'));
    return send(200, TYPES['.html'], HOME.replace('POLICY', VIEW_POLICY.replaceAll('coda-view:', origin)).replace('LINKS', () => links).replace('BODY', () => markup));
  }
  if (pathname === '/view/files.html') return send(200, TYPES['.html'], PAGE.replace('POLICY', VIEW_POLICY.replaceAll('coda-view:', origin)));
  const file = join(PLUGIN, normalize(decodeURIComponent(pathname)));
  const body = file.startsWith(PLUGIN) ? await readFile(file).catch(() => null) : null;
  return body ? send(200, TYPES[extname(file)] ?? 'application/octet-stream', body) : send(404, 'text/plain', '');
});
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
const origin = `http://127.0.0.1:${server.address().port}`;
const url = `${origin}/view/files.html`;
/** 扣住一条路由，换掉上一道闸。页面那边记了「问过了」不算数：请求可能还在路上，要等它挂上来用 {@link hung}。 */
function hold(route) {
  let release;
  const gate = { route, held: 0, until: new Promise((resolve) => { release = resolve; }), release: () => release() };
  net.wait = gate;
  net.go?.();
  return gate;
}
/** 等到有请求真的挂在这道闸上。 */
const hung = (gate) => until('请求挂上闸', () => {
  net.go?.();
  return gate.held > 0;
});
const chrome = await launch({ args: process.env.HARNESS_GPU ? ['--use-angle=metal', '--enable-gpu-rasterization', '--ignore-gpu-blocklist'] : ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'], ...(SHOTS && { scale: 2 }) });

async function until(what, probe, ms = 8000) {
  let left = ms;
  for (let last = Date.now(); ;) {
    const answer = await probe();
    if (answer) return answer;
    const now = Date.now();
    left -= spent(now - last, 25);
    last = now;
    if (left <= 0) throw new Error(`没有等到：${what}`);
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
}
async function start({ hash = '', at = url, ...view }) {
  const tab = await chrome.page(view);
  await tab.goto(`${at}#${hash}`);
  await until('画出来', () => tab.evaluate('Boolean(window.ready)'));
  // 等第一帧画完：宽屏还是窄屏在那一帧里才量出来，之前点，按下和松开之间会重排，落在两样东西上。
  await tab.evaluate('new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)))');
  const { evaluate } = tab;
  const text = JSON.stringify;
  return Object.assign(tab, {
    all: (selector) => evaluate(`[...document.querySelectorAll(${text(selector)})].filter((one) => one.getClientRects().length).map((one) => one.innerText)`),
    async tap(selector) {
      const at = await until(`有 ${selector}`, () => evaluate(`(() => { const one = document.querySelector(${text(selector)}); if (!one) return null; one.scrollIntoView({ block: 'center' }); const box = one.getBoundingClientRect(); return { x: box.x + box.width / 2, y: box.y + box.height / 2 }; })()`));
      await tab.click(at.x, at.y);
    },
    async fill(selector, value) {
      await evaluate(`document.querySelector(${text(selector)}).focus()`);
      await evaluate(`document.querySelector(${text(selector)}).select()`);
      await tab.insert(value);
    },
    opened: (count) => until(`打开第 ${count} 个`, async () => { const paths = await evaluate('did.opened'); return paths.length >= count && paths.at(-1); }),
    pictures: () => until('缩略图都有了答案', () => evaluate('![...document.querySelectorAll(".ca-files-wait")].some((one) => !one.children.length)')),
    overflow: () => evaluate(`(() => { const box = document.querySelector('.ca-files-scroll'); return box.scrollWidth - box.clientWidth; })()`),
  });
}
const FIND = '.ca-files-find input';
const NAME = '.ca-files-layer input';
const SAYS = '.ca-files-foot small';
const has = (path) => readFile(join(workspace, path), 'utf8').catch(() => null);

const failures = [];
let passed = 0;
async function step(name, run) {
  if (!name.startsWith(ONLY)) return;
  const began = Date.now();
  try {
    await chrome.during(run());
    passed += 1;
    console.log(`✓ ${name}（${Date.now() - began} 毫秒）`);
  } catch (error) {
    failures.push(name);
    console.log(`✗ ${name}\n  ${error.stack}`);
    if (chrome.lost) throw new Error(`停在第 ${passed + failures.length} 步「${name}」，后面的没跑：${chrome.lost.message}`);
  }
}

async function steps() {
  await fill(FILES);
  let tab = await start({ width: 320, height: 680 });
  await step('分段列出来：标题当名字，怪标题只是字；缩略图后补，坏的留占位', async () => {
    assert.deepEqual(await tab.all('h2'), ['白板\n4', '文档\n4']);
    const names = await tab.all('.ca-files-name');
    for (const name of ['路线图', '画布', '坏的', EVIL, '总览 一', '十二月的计划', '没有标题']) assert.ok(names.includes(name), `${name}：${names}`);
    await tab.pictures();
    assert.deepEqual(await tab.evaluate(`['项目/路线图.board.json', '画布.json.board.json', '坏的.board.json'].map((path) => { const box = document.querySelector('[data-path="' + path + '"] .ca-files-pic'); return [box.className.includes('wait'), box.className.includes('blank'), box.querySelectorAll('svg rect').length]; })`), [[false, false, 2], [false, true, 0], [true, false, 0]]);
    assert.equal(await tab.evaluate('document.title'), '全部文件');
    assert.match(await tab.evaluate(`document.querySelector('[data-path="docs/计划.md"]').getAttribute('aria-label')`), /^文档，十二月的计划，\d\d:\d\d$/);
    assert.equal(await tab.overflow(), 0);
  });
  await step('换到「文档」点一篇；其他点开', async () => {
    await tab.tap('[data-kind="markdown"]');
    assert.deepEqual([await tab.all('h2'), (await tab.all('.ca-files-card')).length], [[], 0]);
    await tab.tap('[data-path="docs/计划.md"]');
    assert.equal(await tab.opened(1), 'docs/计划.md');
    await tab.tap('.ca-files-more');
    assert.deepEqual((await tab.all('section ~ .ca-files-row .ca-files-name')).sort(), ['技能', '样本文档']);
    await tab.tap('[data-kind=""]');
  });
  await step('搜索搜得到收起来的，回车打开第一个；清掉回到分段', async () => {
    await tab.fill(FIND, '样本');
    await until('搜到', async () => (await tab.all('.ca-files-body .ca-files-name')).join() === '样本文档');
    assert.deepEqual(await tab.all('.ca-files-name mark'), ['样本']);
    await tab.key('Enter');
    assert.equal(await tab.opened(2), 'test/fixtures/样本.md');
    await tab.tap('.ca-files-clear');
    await until('回到分段', async () => (await tab.all('h2')).length === 2);
  });
  await step('没搜到：给新建，写明存成什么；刚搜出来时回车不建，看见了再按才建', async () => {
    await tab.fill(FIND, '季度复盘');
    await tab.key('Enter');
    await until('给新建', async () => (await tab.all('.ca-files-do .ca-files-name')).length === 2);
    assert.deepEqual(await tab.all('.ca-files-do .ca-files-sub'), ['存成 季度复盘.board.json', '存成 季度复盘.md']);
    assert.equal(await has('季度复盘.board.json'), null);
    await tab.tap('[data-make="季度复盘.md"]');
    assert.equal(await tab.opened(3), '季度复盘.md');
    assert.equal(await has('季度复盘.md'), '# 季度复盘\n');
    await tab.tap('.ca-files-clear');
    await until('回到分段', async () => (await tab.all('h2')).length === 2);
  });
  await step('新建：多打的扩展名去掉，写明存成什么；.md 换成文档；没有的文件夹说没有', async () => {
    await tab.tap('.ca-files-new');
    assert.equal(await tab.evaluate('document.activeElement.placeholder'), '名字');
    await tab.fill(NAME, '登录流程.json');
    await until('写明存成什么', async () => (await tab.all(SAYS))[0] === '存成 登录流程.board.json');
    await tab.fill(NAME, 'docs/会议.md');
    await until('换成文档', async () => (await tab.all('.ca-files-layer .ca-files-on'))[0] === '文档' && (await tab.all(SAYS))[0] === '存成 docs/会议.md');
    await tab.fill(NAME, '设计/首页');
    await until('说没有', async () => (await tab.all(SAYS))[0] === '没有 设计 这个文件夹');
    assert.equal(await tab.evaluate(`document.querySelector('.ca-files-foot button').disabled`), true);
    await tab.fill(NAME, '登录流程.json');
    await until('能按', async () => (await tab.all(SAYS))[0] === '存成 登录流程.board.json');
    await tab.tap('.ca-files-foot button');
    assert.equal(await tab.opened(4), '登录流程.board.json');
    assert.equal(JSON.parse(await has('登录流程.board.json')).title, '登录流程');
    assert.equal(await tab.evaluate(`document.querySelector('.ca-files-layer')`), null);
  });
  await step('同名的已经有了：变成「打开它」，不覆盖', async () => {
    const before = await has('画布.json.board.json');
    await tab.tap('.ca-files-new');
    await tab.fill(NAME, '画布');
    await until('打开它', async () => (await tab.all('.ca-files-foot button'))[0] === '打开它');
    assert.deepEqual(await tab.all(SAYS), ['已经有 画布.json.board.json']);
    await tab.key('Enter');
    assert.equal(await tab.opened(5), '画布.json.board.json');
    assert.equal(await has('画布.json.board.json'), before);
  });
  await step('点旁边、按 Esc 收掉新建，那一下不打开下面的文件', async () => {
    await tab.tap('.ca-files-new');
    await tab.tap('[data-path="docs/没有标题.md"]');
    assert.deepEqual([await tab.evaluate(`document.querySelector('.ca-files-layer')`), await tab.evaluate('did.opened.length')], [null, 5]);
    await tab.tap('.ca-files-new');
    await tab.evaluate(`document.activeElement.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))`);
    assert.equal(await tab.evaluate(`document.querySelector('.ca-files-layer')`), null);
  });
  await step('粘贴普通 .json：是白板就另存并打开，再来是「打开它」；不是的说清楚', async () => {
    const before = await has('导出的.json');
    await tab.fill(FIND, `"${workspace}/导出的.json"`);
    await until('给另存', async () => (await tab.all('.ca-files-do')).join() === '存成白板并打开\n另存成 导出的.board.json，原来的文件不动');
    await tab.tap('.ca-files-do');
    assert.equal(await tab.opened(6), '导出的.board.json');
    assert.deepEqual([JSON.parse(await has('导出的.board.json')).title, await has('导出的.json')], ['导出来的', before]);
    await tab.fill(FIND, './导出的.json');
    await until('打开它', async () => (await tab.all('.ca-files-do .ca-files-name')).includes('打开它'));
    await tab.fill(FIND, 'package.json');
    await until('说清楚', async () => (await tab.all('.ca-files-no')).join() === 'package.json 不是白板，打不开');
    assert.deepEqual(await tab.all('.ca-files-do'), []);
    await tab.fill(FIND, '没有这个.json');
    await until('照常给新建', async () => (await tab.all('.ca-files-do .ca-files-sub')).join() === '存成 没有这个.board.json');
  });
  await step('写明路径：正好是它的排第一，回车打开；有这个文件、列表里没有的在最上面给「打开 …」，没有这个文件就不给；打不开写明原因，再打字收起', async () => {
    await writeFile(join(workspace, 'docs/README.md'), '# 新的\n');
    for (const [n, typed] of ['README.md', `"${workspace}/README.md"`, `file://${workspace}/README.md`].entries()) {
      await tab.fill(FIND, typed);
      await tab.key('Enter');
      assert.equal(await tab.opened(7 + n), 'README.md', typed);
    }
    await mkdir(join(workspace, 'a/x/docs'), { recursive: true });
    await writeFile(join(workspace, 'a/x/docs/计划.tune.md'), '# 深的\n');
    await tab.fill(FIND, 'x/docs/计划.tune');
    await until('没有这个文件，只有搜到的', async () => (await tab.all('.ca-files-body .ca-files-name')).join() === '深的');
    await mkdir(join(workspace, 'x/docs'), { recursive: true });
    await writeFile(join(workspace, 'x/docs/计划.tune'), '{}\n');
    await tab.evaluate("did.bad = 'x/docs/计划.tune'");
    await tab.fill(FIND, './x/docs/计划.tune');
    await until('两行', async () => (await tab.all('.ca-files-body .ca-files-name')).join() === '打开 x/docs/计划.tune,深的');
    await tab.key('Enter');
    await until('写明原因', async () => (await tab.all('.ca-files-fault')).join() === '打不开：坏了');
    await tab.fill(FIND, '计划');
    await until('收起', async () => (await tab.all('.ca-files-fault')).length === 0);
    await rm(join(workspace, 'a'), { recursive: true });
    await rm(join(workspace, 'x'), { recursive: true });
    await rm(join(workspace, 'docs/README.md'));
  });
  await step('列不出来交给调用方，再试一次就好；缩略图要不到不报错', async () => {
    net.fail.add('/files').add('/thumbs');
    await tab.evaluate(`document.querySelector('${FIND}').value = ''; page.refresh()`);
    assert.deepEqual([await tab.evaluate('did.failed'), await tab.all('.ca-files-note')], [['模块不在'], ['列不出文件：模块不在\n再试一次']]);
    net.fail.clear();
    await tab.tap('.ca-files-note button');
    await until('列出来了，那句原因收掉', () => tab.evaluate(`document.querySelector('.ca-files-note[role="status"]').hidden && Boolean(document.querySelector('[data-path]'))`));
    assert.deepEqual(tab.problems.filter((one) => !/503/.test(one)), []);
    await tab.close();
    net.fail.add('/thumbs');
    tab = await start({ width: 760, height: 680 });
    await until('要过小图，没要到', () => tab.evaluate(`did.answered.includes('thumbs')`)); // 没要到的不记，占位一直空着
    net.fail.clear();
    assert.ok((await tab.evaluate(`document.querySelectorAll('.ca-files-wait').length`)) >= 4);
    await tab.tap('[data-path="项目/路线图.board.json"]');
    assert.deepEqual([await tab.opened(1), await tab.overflow(), (await tab.all('.ca-files-note')).length], ['项目/路线图.board.json', 0, 0]);
    await tab.close();
  });
  await step('缩略图还没到时列表就能点', async () => {
    const gate = hold('/thumbs');
    tab = await start({ width: 320, height: 680 });
    await hung(gate);
    await tab.tap('[data-path="README.md"]');
    assert.equal(await tab.opened(1), 'README.md');
    gate.release();
    net.wait = null;
    await until('缩略图补上', () => tab.evaluate(`Boolean(document.querySelector('.ca-files-pic svg rect'))`));
    assert.deepEqual(tab.problems, []);
    await tab.close();
  });
  await step('按着一行时新的结果才到：一样都不动，开的就是按着的那一个；松手以后换上新的，一直不松手也不会卡住', async () => {
    await fill({ 'a/README.md': '# 第一篇\n', 'b/README.md': '# 第二篇\n', 'c/README.md': '# 第三篇\n' });
    for (const view of [{ width: 760, height: 680 }, { width: 390, height: 780, mobile: true, hash: 'phone' }]) {
      tab = await start(view);
      const paths = async () => (await tab.evaluate(`[...document.querySelectorAll('.ca-files-body [data-path]')].map((one) => one.dataset.path)`)).join();
      const finger = (down, { x, y } = {}) => (view.mobile
        ? tab.call('Input.dispatchTouchEvent', { type: down ? 'touchStart' : 'touchEnd', touchPoints: down ? [{ x, y }] : [] })
        : tab.call('Input.dispatchMouseEvent', { type: down ? 'mousePressed' : 'mouseReleased', x, y, button: 'left', clickCount: 1 }));
      /** 按住第一行，这时搜 \`query\` 的回答才到。回答按在哪。 */
      const pressAcross = async (query) => {
        const gate = hold('/files');
        const answered = await tab.evaluate('did.answered.length');
        await tab.fill(FIND, query);
        await hung(gate);
        const at = await tab.evaluate(`(() => { const box = document.querySelector('.ca-files-body [data-path]').getBoundingClientRect(); return { x: box.x + box.width / 2, y: box.y + box.height / 2 }; })()`);
        await finger(true, at);
        net.wait = null;
        gate.release();
        await until('回答到了', () => tab.evaluate(`did.answered.length > ${answered}`));
        await tab.evaluate('new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)))');
        return at;
      };
      await tab.fill(FIND, 'readme');
      await until('三篇', async () => (await tab.all('.ca-files-name mark, .ca-files-path mark')).length === 3);
      const before = await paths();
      const [first, , last] = before.split(',');
      const at = await pressAcross(last);
      await tab.evaluate(`page.say('插件还没回应')`);
      assert.deepEqual([await paths(), await tab.all('.ca-files-note')], [before, []], '手指还按着，这一页就动了');
      await finger(false, at);
      assert.equal(await tab.opened(1), first);
      await until('松手以后换上新的', async () => (await paths()) === last && (await tab.all('.ca-files-note')).join() === '插件还没回应');
      const held = await pressAcross('readme');
      assert.equal(await paths(), last);
      await until('按着不放也会换上', async () => (await paths()) === before);
      await finger(false, held);
      assert.deepEqual(tab.problems, []);
      await tab.close();
    }
    await fill(FILES);
  });
  await step('手机：点按够大，手指一拖收键盘，不横着超出', async () => {
    tab = await start({ width: 390, height: 780, mobile: true, hash: 'phone' });
    const small = await tab.evaluate(`[...document.querySelectorAll('.ca-files button')].filter((one) => one.getClientRects().length).map((one) => { const after = getComputedStyle(one, '::after'); const more = after.content === 'none' || after.position !== 'absolute' ? 0 : -2 * Math.min(0, parseFloat(after.top) || 0); return [one.innerText, one.getBoundingClientRect().height + more]; }).filter(([, height]) => height < 44)`);
    assert.deepEqual(small, []);
    await tab.evaluate(`document.querySelector('${FIND}').focus()`);
    for (const [type, points] of [['touchStart', [{ x: 200, y: 500 }]], ['touchMove', [{ x: 200, y: 440 }]], ['touchMove', [{ x: 200, y: 380 }]], ['touchEnd', []]]) await tab.call('Input.dispatchTouchEvent', { type, touchPoints: points });
    assert.equal(await tab.evaluate(`document.activeElement === document.querySelector('${FIND}')`), false);
    assert.equal(await tab.overflow(), 0);
    await tab.close();
  });
  for (const phone of [false, true]) await step(`旧格子里的字，${phone ? '手机' : 'Mac'}：搜索框下一份一行，在这一页里打开；读不出的只说原因，没有了的才能不要；名字只是字；没了就收起来`, async () => {
    tab = await start(phone ? { width: 390, height: 780, mobile: true, hash: 'phone' } : { width: 320, height: 680 });
    assert.deepEqual(await tab.all('.ca-files-strays'), []);
    await tab.evaluate(`stray(${JSON.stringify([{ id: 'a', path: 'docs/计划.md', name: `${EVIL} ${'很长的名字'.repeat(12)}` }, { id: 'b', why: '一时读不出' }, { id: 'c', gone: true, words: ['第一句', EVIL, '第二句'.repeat(400)] }])})`);
    const rows = await tab.all('.ca-files-strays .ca-files-note');
    assert.equal(rows.length, 3);
    assert.ok(rows[0].includes(EVIL) && rows[0].includes('只在这一页里找得回来') && rows[0].trim().endsWith('打开'), rows[0]);
    assert.equal(rows[1], '一份文件有没交上的字，现在打不开：一时读不出');
    assert.ok(rows[2].startsWith('一份打不开的文件有没交上的字：\n第一句\n') && rows[2].includes(EVIL) && rows[2].includes('第二句第二句') && rows[2].trim().endsWith('不要了'), rows[2].slice(0, 200));
    assert.ok(await tab.evaluate(`(() => { const one = document.querySelector('[data-stray="c"] span'); return one.scrollHeight > one.clientHeight && one.clientHeight <= innerHeight * 0.31 && getComputedStyle(one).webkitUserSelect === 'text'; })()`), '太长的在那一条里滚，能选能拷');
    assert.equal(await tab.overflow(), 0);
    const [box, find] = await tab.evaluate(`['.ca-files-strays', '.ca-files-find'].map((one) => document.querySelector(one).getBoundingClientRect().top)`);
    assert.ok(box > find, '在搜索框下面');
    if (phone) assert.deepEqual(await tab.evaluate(`[...document.querySelectorAll('.ca-files-strays button')].map((one) => { const after = getComputedStyle(one, '::after'); return one.getBoundingClientRect().height + (after.content === 'none' || after.position !== 'absolute' ? 0 : -2 * Math.min(0, parseFloat(after.top) || 0)); }).filter((height) => height < 44)`), []);
    await tab.tap('[data-stray="a"] button');
    await tab.tap('[data-stray="c"] button');
    await until('都办了', () => tab.evaluate('did.strays.length === 2'));
    assert.deepEqual(await tab.evaluate('did.strays'), [['docs/计划.md', 'a'], ['不要了', 'c']]);
    await tab.evaluate('stray([])');
    await until('收起来了', async () => (await tab.all('.ca-files-strays')).length === 0);
    await tab.close();
  });
  await step('多登记一种格式：不改这一页就有它的段、小图和新建；三种以上最上面有「最近」', async () => {
    const off = registerFormat({ name: 'plain', extensions: ['.note'], typed: ['.note'], labels: { file: '便笺' }, home: { headBytes: 100, titleOf: (text) => text.split('\n')[0] || null, blank: (title) => `${title}\n` } });
    try {
      await writeFile(join(workspace, '想法.note'), '第一行就是标题\n');
      tab = await start({ width: 320, height: 680, hash: 'three' });
      assert.deepEqual((await tab.all('h2')).map((one) => one.split('\n')[0]), ['最近', '白板', '文档', '便笺']);
      assert.ok(await tab.evaluate(`Boolean(document.querySelector('[data-section="plain"] [data-path="想法.note"] svg'))`));
      await tab.tap('.ca-files-new');
      await tab.fill(NAME, '新想法.note');
      await until('存成便笺', async () => (await tab.all(SAYS))[0] === '存成 新想法.note');
      await tab.key('Enter');
      assert.deepEqual([await tab.opened(1), await has('新想法.note')], ['新想法.note', '新想法\n']);
      assert.deepEqual(tab.problems, []);
    } finally {
      off();
      await tab.close();
    }
  });
  await step('参数文件不列：首页没有这一段，搜不到，贴它的路径打得开；新建里没有它，打它的名字说不能建', async () => {
    await fill({ '路线图.board.json': FILES['画布.json.board.json'], 'game/feel.tune': '{"gravity":1800}\n', 'game/feel.md': '# 手感\n', '跳.tune': '{"height":3}\n', '跳.tune.md': '# 跳多高\n' });
    tab = await start({ width: 320, height: 680 });
    assert.deepEqual(await tab.all('.ca-files-kinds button'), ['全部', '白板', '文档']);
    assert.deepEqual(await tab.evaluate(`[...document.querySelectorAll('[data-path]')].map((one) => one.dataset.path).sort()`), ['game/feel.md', '路线图.board.json', '跳.tune.md']);
    await tab.fill(FIND, '跳.tune');
    await until('搜到了别的，写全了的参数文件也给一行打开它，排最前', async () => (await tab.evaluate(`[...document.querySelectorAll('[data-path]')].map((one) => one.dataset.path).join()`)) === '跳.tune,跳.tune.md');
    await tab.key('Enter');
    assert.equal(await tab.opened(1), '跳.tune');
    await rm(join(workspace, '跳.tune'));
    await tab.fill(FIND, 'feel');
    await until('搜到的只有文档', async () => (await tab.evaluate(`[...document.querySelectorAll('[data-path]')].map((one) => one.dataset.path).join()`)) === 'game/feel.md');
    await tab.fill(FIND, 'game/feel.tune');
    await until('贴路径给一行打开它', async () => await tab.evaluate(`Boolean(document.querySelector('[data-path="game/feel.tune"]'))`));
    await tab.tap('[data-path="game/feel.tune"]');
    assert.equal(await tab.opened(2), 'game/feel.tune');
    await tab.fill(FIND, '跳.tune');
    await until('那个参数文件不在了，只剩文档', async () => (await tab.evaluate(`[...document.querySelectorAll('[data-path]')].map((one) => one.dataset.path).join()`)) === '跳.tune.md');
    await tab.key('Enter');
    assert.equal(await tab.opened(3), '跳.tune.md');
    await tab.tap('.ca-files-new');
    assert.deepEqual(await tab.all('.ca-files-layer [data-kind]'), ['白板', '文档']);
    await tab.fill(NAME, 'x.tune');
    await until('说不能新建', async () => (await tab.all(SAYS))[0] === '不能新建参数文件');
    await tab.key('Enter');
    await tab.tap('.ca-files-layer [data-kind="markdown"]');
    await until('换成文档，去掉打的扩展名', async () => (await tab.all(SAYS))[0] === '存成 x.md');
    assert.deepEqual([await has('x.tune'), await has('x.md'), await has('x.tune.md')], [null, null, null]);
    assert.deepEqual(tab.problems, []);
    await tab.close();
  });
  await step('首页按 Tab 走一圈：停到的每一颗都看得见、点了有反应', async () => {
    await fill(FILES);
    const at = `${origin}/view/home.html`;
    const WHAT = `((one) => one.getAttribute('aria-label') || one.textContent.trim() || one.tagName + '.' + one.className)`;
    for (const view of [{ width: 320, height: 680 }, { width: 760, height: 680 }, { width: 390, height: 720, mobile: true }, { width: 390, height: 720, hash: 'nosession' }]) {
      const open = async () => {
        const home = await start({ ...view, at });
        if (!view.hash) {
          await until('列出来', () => home.evaluate(`Boolean(document.querySelector('#ca-entry [data-path]'))`));
          await home.pictures();
        }
        return home;
      };
      const size = `${view.width}${view.mobile ? ' 手机' : ''}${view.hash ? ' 没有会话' : ''}`;
      const walk = await open();
      assert.deepEqual(await walk.evaluate(`[...document.querySelectorAll('[hidden]')].filter((one) => getComputedStyle(one).display !== 'none').map(${WHAT})`), [], `${size}：藏着的却画出来了`);
      const stops = [];
      for (;;) {
        await walk.key('Tab');
        const stop = await walk.evaluate(`(() => {
          const one = document.activeElement;
          if (!one || one === document.body || one.dataset.walked) return null;
          one.dataset.walked = '1';
          const box = one.getBoundingClientRect();
          const hit = document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2);
          return { nth: [...document.querySelectorAll('*')].indexOf(one), what: ${WHAT}(one), seen: box.width > 0 && box.height > 0 && one.contains(hit) };
        })()`);
        if (!stop) break;
        stops.push(stop);
        assert.ok(stops.length < 100, `${size}：Tab 走不完一圈`);
      }
      await walk.close();
      assert.ok(stops.length >= (view.hash ? 1 : 5), `${size}：只停到 ${stops.map((one) => one.what)}`);
      assert.deepEqual(stops.filter((one) => !one.seen).map((one) => one.what), [], `${size}：Tab 停到了看不见的`);
      for (const { nth, what } of stops) {
        const home = await open();
        const spot = await home.evaluate(`(() => {
          const one = document.querySelectorAll('*')[${nth}];
          one.scrollIntoView({ block: 'center' });
          window.changed = 0;
          new MutationObserver((all) => { window.changed += all.length; }).observe(document.body, { subtree: true, childList: true, attributes: true, characterData: true });
          const box = one.getBoundingClientRect();
          return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
        })()`);
        await home.click(spot.x, spot.y);
        await until(`${size}：点「${what}」有反应`, () => home.evaluate(`window.changed > 0 || did.opened.length > 0 || document.activeElement.tagName === 'INPUT'`), 2000);
        assert.deepEqual(home.problems, []);
        await home.close();
      }
    }
  });
  /** 每一样东西在哪、多大；藏着的、「正在打开…」那几个字和它换下来的不算。 */
  const places = (tab) => tab.evaluate(`[...document.querySelectorAll('.ca-files button, .ca-files h2, .ca-files-note, .ca-files-name, .ca-files-pic, .ca-files-losts, .ca-files-lost')].filter((one) => one.getClientRects().length).map((one) => { const box = one.getBoundingClientRect(); return [one.className + ' ' + (one.dataset.goes ?? one.closest('[data-goes]')?.dataset.goes ?? ''), box.x, box.y, box.width, box.height].join('|'); })`);
  const busy = (tab) => tab.evaluate(`[...document.querySelectorAll('[aria-busy="true"]')].map((one) => [one.dataset.goes, one.querySelector('.ca-files-going').innerText].join('|'))`);
  for (const [size, view] of [['320', { width: 320, height: 680 }], ['760', { width: 760, height: 680 }], ['iPhone', { width: 390, height: 780, mobile: true }]]) {
    await step(`正在打开，${size}：写在点的那一行上，紧接着点第二份也点得准，各写各的，别的一个点都不动；开成了、没开成都换回来`, async () => {
      await fill(FILES);
      const home = await start({ ...view, at: `${origin}/view/home.html`, hash: 'single' });
      await until('列出来', () => home.evaluate(`Boolean(document.querySelector('#ca-entry [data-path="docs/计划.md"]'))`));
      await home.pictures();
      const [plan, card] = ['docs/计划.md', '项目/路线图.board.json'];
      await home.evaluate(`document.querySelector('[data-path="${plan}"]').scrollIntoView({ block: 'center' })`);
      const before = await places(home);
      const at = await home.evaluate(`['${plan}', '${card}'].map((path) => { const box = document.querySelector('[data-path="' + path + '"]').getBoundingClientRect(); return [box.x + box.width / 2, box.y + box.height / 2]; })`);
      await home.click(...at[0]);
      await until('写着正在打开', async () => (await busy(home)).join() === `${plan}|正在打开…`);
      assert.deepEqual(await places(home), before);
      await home.click(...at[1]);
      await until('两份各写各的', async () => (await busy(home)).sort().join() === [`${plan}|正在打开…`, `${card}|正在打开…`].sort().join());
      assert.deepEqual([await places(home), await home.evaluate('did.opened')], [before, [plan, card]]);
      assert.match(await home.evaluate(`document.querySelector('.ca-files-heard[role="status"]').textContent`), /^正在打开 .+、.+…$/);
      await home.evaluate(`did.answer['${card}']()`);
      await until('开成的换回来', async () => (await busy(home)).join() === `${plan}|正在打开…`);
      assert.deepEqual(await places(home), before);
      await home.evaluate(`did.answer['${plan}']('坏了')`);
      await until('没开成的换回来，原因写在搜索框下面', async () => (await busy(home)).length === 0 && (await home.all('.ca-files-fault')).join() === '没能打开「计划」：坏了');
      assert.deepEqual([await home.all('.ca-files-going'), home.problems], [[], []]);
      await home.close();
      // 一页里换着看的：同一种写法
      const many = await start({ ...view, at: `${origin}/view/home.html` });
      await until('列出来', () => many.evaluate(`Boolean(document.querySelector('#ca-entry [data-path="${plan}"]'))`));
      await many.tap(`[data-path="${plan}"]`);
      await until('写着正在打开', async () => (await busy(many)).join() === `${plan}|正在打开…`);
      assert.deepEqual(await many.all('.ca-files-note'), []);
      await many.evaluate(`did.answer['${plan}']('坏了')`);
      await until('没开成的换回来', async () => (await busy(many)).length === 0 && (await many.all('.ca-files-fault')).join() === '「计划」打不开：坏了');
      await many.close();
    });
    await step(`正在打开，${size}：指着的、上次看过的、开着的几份、旧格子里的、回去那一行、搜到的，高和宽都不变，话不出格`, async () => {
      await fill(FILES);
      tab = await start({ ...view, hash: `${view.mobile ? 'phone ' : ''}back several` });
      await tab.evaluate(`(() => {
        lead([{ id: 'a', path: 'docs/计划.md', name: '十二月的计划', say: '好' }, { id: 'b', path: 'README.md', name: '总览', say: '这一段说得很长，要折成好几行才写得下，'.repeat(4) }]);
        saw([{ id: 'c', path: 'docs/说明.md', name: '周', icon: '' }, { id: 'd', path: 'docs/计划.md', name: '计划', icon: '' }, { id: 'e', path: 'README.md', name: '一个很长很长的名字'.repeat(6), icon: '' }]);
        stray([{ id: 'f', path: 'docs/计划.md', name: '很长的名字'.repeat(12) }, { id: 'g', why: '一时读不出' }]);
      })()`);
      await tab.pictures();
      for (const query of ['', '计划']) {
        await tab.fill(FIND, query || ' ');
        if (query) await until('搜到了', async () => (await tab.all('.ca-files-body mark')).length > 0);
        else await tab.evaluate(`document.querySelector('.ca-files-clear').click()`);
        await until('都画完了', () => tab.evaluate('did.asked.length === did.answered.length'));
        const before = await places(tab);
        const goes = await tab.evaluate(`[...document.querySelectorAll('[data-goes]')].map((one) => one.dataset.goes)`);
        assert.ok(goes.length >= (query ? 3 : 14), goes.join());
        await tab.evaluate(`window.offs = ${JSON.stringify([...new Set(goes)])}.map((path) => page.opening(path))`);
        assert.equal((await busy(tab)).length, goes.length);
        assert.deepEqual([await places(tab), await tab.overflow()], [before, 0]);
        assert.deepEqual(await tab.evaluate(`[...document.querySelectorAll('.ca-files-going')].filter((one) => {
          const [word, box] = [one.getBoundingClientRect(), one.closest('[data-goes]').getBoundingClientRect()];
          const beside = [...one.closest('[data-goes]').querySelectorAll('*')].filter((other) => other !== one && !other.closest('.ca-files-pic') && !other.children.length && other.getClientRects().length && getComputedStyle(other).visibility === 'visible').map((other) => other.getBoundingClientRect());
          return beside.some((other) => other.left < word.right - 0.5 && other.right > word.left + 0.5 && other.top < word.bottom - 0.5 && other.bottom > word.top + 0.5) || word.left < box.left || word.right > box.right || word.top < box.top || word.bottom > box.bottom || one.scrollWidth > one.clientWidth + 1 || parseFloat(getComputedStyle(one).fontSize) < 11;
        }).map((one) => one.closest('[data-goes]').className)`), [], '字要整个写在那一行里，不压着别的');
        await tab.evaluate('offs.forEach((off) => off())');
        assert.deepEqual([await busy(tab), await places(tab)], [[], before]);
      }
      assert.deepEqual(tab.problems, []);
      await tab.close();
    });
  }
  const LOST = '.ca-files-losts .ca-files-more';
  const rows = (tab) => tab.evaluate(`[...document.querySelectorAll('.ca-files-lost')].map((one) => [one.querySelector('.ca-files-name').textContent, ...[...one.querySelectorAll('.ca-files-sub > :not(time)')].map((part) => part.textContent), one.querySelector('button')?.textContent ?? ''].join('|'))`);
  const usual = handler;
  for (const [size, view] of [['Mac', { width: 760, height: 680 }], ['iPhone', { width: 390, height: 780, mobile: true, hash: 'phone' }]]) {
    await step(`找回，${size}：收着只有一行；只打开看过的也列；点开放回来，能打开、批注还在；有同名的换个名字放，那一份不动；过期的说清楚`, async () => {
      const world = await archived({ '旧/计划.md': '# 发布计划\n\n先备份。\n', 'docs/会议.md': '# 会议记录\n', '草图.board.json': board('草图', [note('a', 0, 0)]), '看过.md': '# 竞品对比\n\n助手写好的。\n', '手感.tune': '{\n  "速度": 3\n}\n' },
        { days: 28, seen: ['草图.board.json', '看过.md', '手感.tune'], same: { 'docs/会议.md': '# 新写的\n' }, commit: { 'README.md': '# 总览\n' }, kept: ['docs/会议.md'] });
      handler = world.handler;
      tab = await start(view);
      await until('有这一段', async () => (await tab.all(LOST)).length === 1);
      assert.deepEqual([(await tab.all(LOST))[0].replace(/\s+/g, ' '), await rows(tab)], ['找回 4 没提交就归档的', []]);
      await tab.tap(LOST);
      assert.deepEqual((await rows(tab)).sort(), ['草图|草图.board.json|还剩 2 天|放回来', '会议记录|那里已经有同名文件|一直留着|换个名字放', '发布计划|旧/计划.md|还剩 2 天|放回来', '竞品对比|看过.md|还剩 2 天|放回来'].sort());
      assert.equal((await tab.all('.ca-files-losts .ca-files-hint')).join(), '放回来的是在 Artifacts 里最后看到的样子，批注和版本都在。');
      const act = (title) => tab.tap(`.ca-files-lost button[aria-label$="：${title}"]`);
      const row = async (title) => (await rows(tab)).find((one) => one.startsWith(`${title}|`));
      const next = `document.querySelector('.ca-files-lost button[aria-label$="：草图"]').getBoundingClientRect().top`;
      await tab.evaluate(`document.querySelector('.ca-files-lost button[aria-label$="：发布计划"]').scrollIntoView({ block: 'center' })`); // 和 tap 里一样，先滚好再量
      const top = await tab.evaluate(next);
      await act('发布计划');
      await until('放回来了', async () => (await row('发布计划')) === '发布计划|旧/计划.md|放回来了|打开');
      await until('上面也列出来', () => tab.evaluate(`Boolean(document.querySelector('.ca-files-row[data-path="旧/计划.md"]'))`));
      assert.ok(Math.abs(await tab.evaluate(next) - top) < 1, '上面多了一行，别的几行不该挪地方');
      assert.equal(await has('旧/计划.md'), '# 发布计划\n\n先备份。\n');
      const still = await places(tab);
      await tab.evaluate(`window.off = page.opening('旧/计划.md')`);
      assert.deepEqual([(await busy(tab)).sort(), await row('发布计划'), await places(tab)], [['旧/计划.md|正在打开…', '旧/计划.md|正在打开…'], '发布计划|旧/计划.md|放回来了|正在打开…|打开', still], '上面的列表和放回来的那一行都写');
      await tab.evaluate('off()');
      await act('发布计划');
      assert.equal(await tab.opened(1), '旧/计划.md');
      await act('会议记录');
      await until('换了名字', async () => (await row('会议记录')) === '会议记录|docs/会议 2.md|放回来了|打开');
      assert.deepEqual([await has('docs/会议.md'), await has('docs/会议 2.md')], ['# 新写的\n', '# 会议记录\n']);
      // 列着的时候接着放下一份：上面那段列得全
      await act('竞品对比');
      await until('只看过的也放回来了', async () => (await row('竞品对比')) === '竞品对比|看过.md|放回来了|打开');
      await until('上面三份都有了，问的都有了回答', () => tab.evaluate(`['旧/计划.md', 'docs/会议 2.md', '看过.md'].every((path) => document.querySelector('.ca-files-row[data-path="' + path + '"]')) && did.asked.length === did.answered.length`));
      assert.equal(await has('看过.md'), '# 竞品对比\n\n助手写好的。\n');
      assert.equal((await tab.all(LOST))[0].replace(/\s+/g, ' '), '找回 1 没提交就归档的');
      world.clock.now += 3 * 86_400_000; // 要在列表都问完以后：晚到的一份里没有这一行了，正要点的就没了
      await world.tidy();
      await act('草图');
      await until('说过期', async () => (await row('草图')) === '草图|已经过期，找不回了|');
      assert.deepEqual([await tab.overflow(), tab.problems], [0, []]);
      await tab.close();
      assert.deepEqual([await world.said('旧/计划.md'), await world.said('docs/会议 2.md')], [['先别删'], ['先别删']]);
    });
    await step(`找回，${size}：一个文件都没有时放在底下，点开能滚到底、不和上面叠着；模块没有这一条就不出这一段；手机上按钮够大`, async () => {
      const world = await archived(Object.fromEntries(Array.from({ length: 12 }, (_, n) => [`很深的/一层/一份名字特别特别长长长长长长长长长长长长长长长长长 ${n}.md`, `# 第 ${n} 份\n`])));
      handler = world.handler;
      tab = await start(view);
      await until('有这一段', async () => (await tab.all(LOST)).length === 1);
      await tab.tap(LOST);
      assert.equal((await rows(tab)).length, 12);
      const boxes = await tab.evaluate(`['.ca-files-zero > .ca-files-plain', '.ca-files-losts', '.ca-files-quiet'].map((one) => { const box = document.querySelector(one).getBoundingClientRect(); return [box.top, box.bottom]; })`);
      assert.ok(boxes[0][1] <= boxes[1][0] && boxes[1][1] <= boxes[2][1] && boxes[1][1] <= boxes[2][0] + 1, JSON.stringify(boxes));
      assert.ok(await tab.evaluate(`(() => { const box = document.querySelector('.ca-files-scroll'); box.scrollTop = 1e6; return box.scrollTop > 0 && document.querySelector('.ca-files-quiet').getBoundingClientRect().bottom <= innerHeight; })()`));
      if (view.mobile) assert.deepEqual(await tab.evaluate(`[...document.querySelectorAll('.ca-files-lost button')].map((one) => one.getBoundingClientRect().height - 2 * parseFloat(getComputedStyle(one, '::after').top)).filter((height) => height < 44)`), []);
      assert.deepEqual([await tab.overflow(), tab.problems], [0, []]);
      await tab.close();
      net.fail.add('/lost');
      tab = await start(view);
      await until('问过了', () => tab.evaluate(`did.answered.includes('lost')`));
      assert.deepEqual([await tab.all(LOST), await tab.all('.ca-files-note')], [[], []]);
      net.fail.clear();
      await tab.close();
    });
  }
  handler = usual;
  await pictureSteps();
  await step('一个文件都没有：两个新建、看一块示例', async () => {
    await fill({});
    tab = await start({ width: 320, height: 680 });
    assert.deepEqual(await tab.all('.ca-files-zero p, .ca-files-zero button'), ['这里还没有白板、文档、网页和图片', '新建白板', '新建文档', '看一块示例', '连接和诊断']);
    await tab.tap('[data-create="markdown"]');
    assert.deepEqual(await tab.all('.ca-files-layer .ca-files-on'), ['文档']);
    await tab.evaluate(`document.querySelector('${NAME}').dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))`);
    await tab.tap('[data-sample]');
    assert.equal(await tab.opened(1), 'sample.board.json');
    assert.deepEqual(tab.problems, []);
    await tab.close();
  });
}

/** 一张画出来的照片（没有人）：天、地、几团东西，`hue` 换个颜色。 */
async function drawn(width, height, hue, type = 'image/jpeg') {
  const { createCanvas } = createRequire(join(PLUGIN, 'package.json'))('@napi-rs/canvas');
  const canvas = createCanvas(width, height), pen = canvas.getContext('2d');
  pen.fillStyle = `hsl(${hue}, 60%, 72%)`;
  pen.fillRect(0, 0, width, height);
  pen.fillStyle = `hsl(${hue + 100}, 40%, 38%)`;
  pen.fillRect(0, height * 0.6, width, height * 0.4);
  pen.fillStyle = `hsl(${hue + 200}, 75%, 62%)`;
  pen.beginPath();
  pen.arc(width * 0.7, height * 0.3, Math.min(width, height) * 0.16, 0, 7);
  pen.fill();
  return canvas.encode(type === 'image/png' ? 'png' : type === 'image/webp' ? 'webp' : 'jpeg');
}

const LONG = '照片/一张名字起得特别特别长、一行怎么也放不下的照片.png';
/** 四种格式都有；图片新的在前：风景、a.png、a.jpg、海边、长名字、竖的、坏的，另有一个图标收着。 */
async function pictureWorld() {
  const files = {
    '风景.jpg': await drawn(1600, 1000, 200), 'a.png': await drawn(900, 900, 20, 'image/png'), 'a.jpg': await drawn(900, 700, 290), '照片/海边.webp': await drawn(1200, 800, 170, 'image/webp'),
    [LONG]: picture(640, 480, { seed: 4 }), '照片/竖的.jpg': await drawn(700, 1400, 60), '照片/坏的.png': Buffer.from('不是图'), 'icons/1.png': picture(32, 32),
    '路线图.board.json': FILES['画布.json.board.json'], 'README.md': '# 总览\n', '页面.html': '<title>页面</title>',
  };
  await fill(files);
  const names = Object.keys(files);
  for (const [at, path] of names.entries()) await utimes(join(workspace, path), new Date(), new Date(Date.now() - at * 60_000));
}
const PICTURE_VIEWS = { 'Mac 宽': { width: 960, height: 760 }, 'Mac 窄': { width: 420, height: 760 }, 'iPhone 390': { width: 390, height: 780, mobile: true, hash: 'phone' }, 'iPhone 320': { width: 320, height: 680, mobile: true, hash: 'phone' } };
const PICTURES = '[data-section="image"] .ca-files-card';
/** 图片那一段里每张卡：名字、第二行、小图（'图' 是画出来了、'图标' 是画不了、'空' 是还没有）。 */
const cardsOf = (tab) => tab.evaluate(`[...document.querySelectorAll('${PICTURES}')].map((card) => {
  const box = card.querySelector('.ca-files-pic'), img = box.querySelector('img');
  return [card.querySelector('.ca-files-name').textContent, card.querySelector('.ca-files-path')?.textContent ?? '', img ? (img.complete && img.naturalWidth > 0 ? '图' : '空') : box.querySelector('svg') ? '图标' : '空'];
})`);
const painted = (tab, count) => until(`${count} 张小图都有了`, async () => (await cardsOf(tab)).filter(([, , state]) => state !== '空').length === count);

async function pictureSteps() {
  for (const [size, view] of Object.entries(PICTURE_VIEWS)) {
    await step(`图片，${size}：五颗切换钮放得下、点得到；排在最后一段；名字带扩展名，第二行是文件夹；小图铺满裁中间，坏的留图标`, async () => {
      await pictureWorld();
      const tab = await start(view);
      const kinds = await tab.evaluate(`[...document.querySelectorAll('.ca-files-kinds button')].map((one) => {
        const box = one.getBoundingClientRect(), hit = document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2);
        return [one.textContent, hit === one && box.left >= 0 && box.right <= innerWidth && one.scrollWidth <= one.clientWidth];
      })`);
      assert.deepEqual(kinds, ['全部', '白板', '文档', '网页', '图片'].map((name) => [name, true]));
      assert.equal(await tab.evaluate(`[...document.querySelectorAll('[data-section]')].at(-1).dataset.section`), 'image');
      assert.deepEqual(await tab.all('[data-section="image"] h2'), ['图片\n7\n看全部']);
      const room = view.width >= 640 ? 4 : 2;
      await painted(tab, room);
      assert.deepEqual(await cardsOf(tab), [['风景.jpg', '', '图'], ['a.png', '', '图'], ['a.jpg', '', '图'], ['海边.webp', '照片', '图']].slice(0, room));
      await tab.tap('[data-kind="image"]');
      await painted(tab, 7);
      assert.deepEqual((await cardsOf(tab)).slice(4), [[LONG.slice(3), '照片', '图'], ['竖的.jpg', '照片', '图'], ['坏的.png', '照片', '图标']]);
      assert.deepEqual(await tab.evaluate(`[...document.querySelectorAll('${PICTURES} img')].map((img) => {
        const [mine, box] = [img, img.parentElement].map((one) => one.getBoundingClientRect());
        return Math.abs(mine.width - box.width) < 1 && Math.abs(mine.height - box.height) < 1 && Math.abs(box.width / box.height - 1.6) < 0.05 && getComputedStyle(img).objectFit === 'cover';
      })`), Array(6).fill(true));
      assert.equal(await tab.overflow(), 0);
      await tab.tap('[data-path="照片/海边.webp"]');
      assert.equal(await tab.opened(1), '照片/海边.webp');
      await tab.fill(FIND, 'a.');
      await until('搜到两份', async () => (await tab.all('.ca-files-body .ca-files-name')).join() === 'a.png,a.jpg');
      await until('行里的小图', () => tab.evaluate(`[...document.querySelectorAll('.ca-files-body .ca-files-small img')].filter((img) => img.naturalWidth > 0).length === 2`));
      assert.deepEqual([tab.problems, await tab.evaluate(`document.querySelector('.ca-files-scroll').scrollWidth - document.querySelector('.ca-files-scroll').clientWidth`)], [[], 0]);
      await tab.close();
    });
  }
  await step('图片：模块说还没轮到的接着要，一轮一张也要得全；一张都不答就停，不一直问', async () => {
    await pictureWorld();
    net.trickle = true;
    const tab = await start(PICTURE_VIEWS['Mac 窄']);
    await tab.tap('[data-kind="image"]');
    await painted(tab, 7);
    assert.ok((await tab.evaluate(`did.asked.filter(([route]) => route === 'thumbs').length`)) >= 7);
    assert.ok(!(await cardsOf(tab)).some(([name, , state]) => state === '图标' && name !== '坏的.png'), '没轮到的没当成没有');
    await tab.close();
    Object.assign(net, { trickle: false, stuck: true });
    const still = await start(PICTURE_VIEWS['Mac 窄']);
    await until('问过一次', () => still.evaluate(`did.answered.includes('thumbs')`));
    await new Promise((resolve) => setTimeout(resolve, 500));
    assert.equal(await still.evaluate(`did.asked.filter(([route]) => route === 'thumbs').length`), 1);
    assert.deepEqual((await cardsOf(still)).map(([, , state]) => state), ['空', '空']);
    net.stuck = false;
    await still.close();
  });
  await step('图片：要小图没要到（模块一时连不上），这一批不记成「没有」，下回画列表再要；不自己一直问', async () => {
    await pictureWorld();
    net.fail.add('/thumbs');
    const tab = await start(PICTURE_VIEWS['Mac 窄']);
    await until('问过一次', () => tab.evaluate(`did.answered.includes('thumbs')`));
    await new Promise((resolve) => setTimeout(resolve, 500));
    assert.equal(await tab.evaluate(`did.asked.filter(([route]) => route === 'thumbs').length`), 1);
    assert.deepEqual((await cardsOf(tab)).map(([, , state]) => state), ['空', '空']);
    net.fail.clear();
    await tab.tap('[data-kind="image"]');
    await painted(tab, 7);
    assert.deepEqual((await cardsOf(tab)).slice(0, 2).map(([, , state]) => state), ['图', '图']);
    assert.deepEqual(tab.problems.filter((one) => !/503/.test(one)), []);
    await tab.close();
  });
  await step('图片：有一张这会儿没做成，别的照样给全；它占着位、这一趟不再问，下回画列表再要就有', async () => {
    await pictureWorld();
    net.missed.add('a.png');
    const tab = await start(PICTURE_VIEWS['Mac 窄']);
    const asked = () => tab.evaluate(`did.asked.filter(([route, body]) => route === 'thumbs' && body.paths.includes('a.png')).length`);
    const stateOf = async (path) => (await cardsOf(tab)).find(([name]) => name === path)?.[2];
    await until('头一趟答了', () => tab.evaluate(`did.answered.includes('thumbs')`));
    await tab.tap('[data-kind="image"]');
    await painted(tab, 6);
    await new Promise((resolve) => setTimeout(resolve, 500));
    assert.deepEqual([await asked(), await stateOf('a.png'), await stateOf('坏的.png')], [2, '空', '图标'], '画了两回列表，各问一次');
    net.missed.clear();
    await tab.evaluate('page.refresh()');
    await painted(tab, 7);
    assert.deepEqual([await asked(), await stateOf('a.png'), tab.problems], [3, '图', []]);
    await tab.close();
  });
  for (const [what, turn] of [['有一张没做成', (on) => net.missed[on ? 'add' : 'delete']('a.png')], ['一张都没轮到', (on) => { net.stuck = on; }]]) for (const slow of [false, true]) {
    await step(`图片：小图还在路上时又画了一回列表，那一批回来说${what}${slow ? '（头一个请求晚到闸前）' : ''}：照新画的这一回再要，不落下`, async () => {
      await pictureWorld();
      net.lag = slow ? '/thumbs' : null;
      const first = hold('/thumbs'), tab = await start(PICTURE_VIEWS['Mac 窄']);
      const asks = () => tab.evaluate(`did.asked.filter(([route]) => route === 'thumbs').length`);
      await hung(first);
      await tab.tap('[data-kind="image"]');
      await until('换到只看图片', async () => (await cardsOf(tab)).length === 7);
      assert.equal(await asks(), 1, '头一批还没回来，不另起一串');
      const second = hold('/thumbs');
      turn(true);
      first.release();
      await hung(second);
      assert.equal(await asks(), 2, '又要了一批');
      turn(false);
      net.wait = null;
      second.release();
      await painted(tab, 7);
      assert.deepEqual([(await cardsOf(tab)).find(([name]) => name === 'a.png')[2], tab.problems], ['图', []]);
      await tab.close();
    });
  }
  for (const [what, leave] of [['换了搜索的字', (tab) => tab.fill(FIND, '海边')], ['离开首页', (tab) => tab.evaluate('page.close()')]]) {
    await step(`图片：${what}，没画完的那一批不接着要，也不记成「没有」`, async () => {
      await pictureWorld();
      const gate = hold('/thumbs');
      const tab = await start(PICTURE_VIEWS['Mac 窄']);
      await hung(gate);
      const before = net.dropped;
      await leave(tab);
      await until('那一个请求放掉了', () => net.dropped > before);
      net.wait = null;
      gate.release();
      if (what === '换了搜索的字') {
        await until('搜到的那一行有小图', () => tab.evaluate(`document.querySelector('.ca-files-body .ca-files-small img')?.naturalWidth > 0`));
        await tab.tap('.ca-files-clear');
        await painted(tab, 2);
        assert.deepEqual((await cardsOf(tab)).map(([, , state]) => state), ['图', '图'], '放掉的那一批回头还要得到');
      }
      assert.deepEqual(tab.problems, []);
      await tab.close();
    });
  }
}

/** 图片那几张：「全部」和「图片」，Mac 和 iPhone，浅色深色。 */
async function pictureShots(save) {
  if (!DIR) await pictureWorld();
  for (const [size, view] of Object.entries({ Mac: { width: 960, height: 900 }, iPhone: { width: 390, height: 844, mobile: true, hash: 'phone' } })) {
    for (const dark of [false, true]) {
      const tab = await start({ ...view, dark });
      for (const kind of ['', 'image']) {
        await tab.tap(`[data-kind="${kind}"]`);
        await until('小图都画好了', () => tab.evaluate(`![...document.querySelectorAll('.ca-files-wait')].some((one) => !one.children.length) && [...document.querySelectorAll('.ca-files-pic img')].every((img) => img.complete && img.naturalWidth > 0)`), 60_000);
        await tab.evaluate('document.activeElement.blur()');
        const height = Math.max(view.height, await tab.evaluate(`document.querySelector('.ca-files-scroll').scrollHeight + document.querySelector('.ca-files-scroll').offsetTop`));
        await tab.call('Emulation.setDeviceMetricsOverride', { width: view.width, height, deviceScaleFactor: 0, mobile: Boolean(view.mobile) });
        await tab.pictures();
        await save(tab, `${size}-${kind ? '图片' : '全部'}${dark ? '-深色' : ''}`);
        await tab.call('Emulation.setDeviceMetricsOverride', { width: view.width, height: view.height, deviceScaleFactor: 0, mobile: Boolean(view.mobile) });
      }
      await tab.close();
    }
  }
}

/** 找回那几张：收着、点开、放过以后、空页面，浅色深色，Mac 和 iPhone。 */
async function lostShots(views, save) {
  const usual = handler;
  const files = { '发布/上线计划.md': '# 上线计划\n\n先备份。\n', '图/登录流程.board.json': board('登录流程', [note('a', 0, 0)]), 'docs/会议记录.md': '# 十二月会议记录\n', '调研/竞品对比.md': '# 竞品对比\n', '参数/手感.tune': '{\n  "速度": 3\n}\n' };
  for (const [size, view] of Object.entries(views)) {
    for (const empty of [false, true]) {
      const world = await archived(files, { days: 27, kept: ['调研/竞品对比.md'], ...(!empty && { same: { 'docs/会议记录.md': '# 新的\n' }, commit: { 'README.md': '# 总览\n', 'docs/说明.md': '# 使用说明\n', '图/架构.board.json': board('架构', [note('a', 0, 0), note('b', 300, 0, 'blue')]) } }) });
      handler = world.handler;
      for (const dark of [false, true]) {
        const tab = await start({ ...view, dark });
        const toggle = '.ca-files-losts .ca-files-more';
        const shot = async (name) => {
          await tab.pictures();
          await tab.evaluate(`document.activeElement.blur(); document.querySelector('.ca-files-scroll').scrollTop = 1e6`);
          await save(tab, `找回-${size}${empty ? '-空的' : ''}-${name}${dark ? '-深色' : ''}`);
        };
        await until('有这一段', async () => (await tab.all(toggle)).length === 1);
        await shot('收着');
        await tab.tap(toggle);
        await shot('点开');
        if (dark && !empty) {
          await tab.tap('.ca-files-lost button[aria-label="放回来：上线计划"]');
          await tab.tap('.ca-files-lost button[aria-label="换个名字放：十二月会议记录"]');
          await until('都放好了', async () => (await tab.all('.ca-files-lost button')).filter((one) => one === '打开').length === 2);
          await shot('放过以后');
        }
        await tab.close();
      }
    }
  }
  handler = usual;
}

/** 正在打开的几张：平时的样子，和两份正开着、另有一份页面上没有它那一行的样子。 */
async function openingShots(views, save) {
  await fill({ '产品/路线图.board.json': FILES['项目/路线图.board.json'], '产品/登录流程.board.json': board('登录流程', [note('a', 0, 0, 'green'), note('b', 260, 60, 'pink')]), 'README.md': '# 总览\n', 'docs/计划.md': '# 季度计划\n', 'docs/周报.md': '# 周报\n', 'docs/会议记录.md': '# 会议记录\n' });
  for (const [size, view] of Object.entries(views)) for (const dark of [false, true]) {
    const tab = await start({ ...view, dark });
    if (view.mobile) await tab.evaluate(`(lead([{ id: 'a', path: 'README.md', name: '总览', say: '第三季度的目标，先看这一段再改' }]), saw([{ id: 'c', path: 'docs/计划.md', name: '季度计划', icon: icons[1] }, { id: 'd', path: '产品/登录流程.board.json', name: '登录流程', icon: icons[0] }]))`);
    await tab.pictures();
    const name = `正在打开-${size}${dark ? '-深色' : ''}`;
    await save(tab, `${name}-之前`);
    await tab.evaluate(`['docs/计划.md', '产品/路线图.board.json', 'README.md'].forEach((path) => page.opening(path))`);
    await save(tab, name);
    await tab.evaluate(`page.opening('../别处/季度复盘.md', '季度复盘')`);
    await save(tab, `${name}-没有它那一行`);
    await tab.close();
  }
}

async function shots() {
  await mkdir(SHOTS, { recursive: true });
  if (!DIR && !process.argv.includes('--pictures')) await fill(FILES);
  const full = workspace;
  const views = { 320: { width: 320, height: 680 }, 760: { width: 760, height: 680 }, iPhone: { width: 390, height: 720, mobile: true, hash: 'phone' } };
  const save = async (tab, name) => writeFile(join(SHOTS, `${name}.png`), await tab.screenshot());
  if (process.argv.includes('--opening')) return openingShots(views, save);
  if (process.argv.includes('--pictures')) return pictureShots(save);
  if (process.argv.includes('--lost')) return lostShots({ Mac: { width: 760, height: 620 }, iPhone: views.iPhone }, save);
  for (const [size, view] of Object.entries(views)) {
    for (const dark of [false, true]) {
      const tab = await start({ ...view, dark });
      await tab.pictures();
      await save(tab, `${size}${dark ? '-深色' : ''}`);
      if (!dark) {
        await tab.tap('.ca-files-new');
        await tab.fill(NAME, '登录流程.json');
        await until('写明存成什么', async () => /^存成/.test((await tab.all(SAYS))[0] ?? ''));
        await new Promise((resolve) => setTimeout(resolve, 250));
        await save(tab, `${size}-新建`);
        await tab.evaluate(`document.querySelector('${NAME}').dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))`);
        for (const [name, query] of [['搜索', 'readme'], ['搜不到', '季度复盘']]) {
          await tab.fill(FIND, query);
          await until(name, () => tab.evaluate(`Boolean(document.querySelector('.ca-files-body ${name === '搜索' ? 'mark' : '.ca-files-do'}'))`));
          await tab.pictures();
          await save(tab, `${size}-${name}`);
        }
        // 写明的路径列表里没有，打开又没成：最上面一行「打开 …」，搜索框下写着原因。
        await tab.evaluate("did.bad = 'node_modules/x/README.md'");
        await tab.fill(FIND, 'node_modules/x/README.md');
        await until('给「打开 …」', async () => ((await tab.all('.ca-files-body .ca-files-name'))[0] ?? '').startsWith('打开 '));
        await tab.key('Enter');
        await until('写明原因', async () => (await tab.all('.ca-files-fault')).length > 0);
        await save(tab, `${size}-打不开`);
        await tab.tap('.ca-files-clear');
        await until('回到分段', async () => (await tab.all('h2')).length > 0);
        const height = await tab.evaluate(`document.querySelector('.ca-files-scroll').scrollHeight`);
        await tab.call('Emulation.setDeviceMetricsOverride', { width: view.width, height, deviceScaleFactor: 0, mobile: Boolean(view.mobile) });
        await tab.tap('.ca-files-more').catch(() => {});
        await tab.pictures();
        await tab.evaluate(`document.activeElement.blur()`);
        await save(tab, `${size}-整页`);
      }
      await tab.close();
    }
    net.fail.add('/thumbs');
    const none = await start(view);
    await none.pictures();
    await save(none, `${size}-没有缩略图`);
    await none.close();
    net.fail.clear();
    await fill({});
    const empty = await start(view);
    await save(empty, `${size}-空的`);
    await empty.close();
    workspace = full;
  }
}

try {
  await (SHOTS ? shots() : steps());
} catch (error) {
  if (!chrome.lost || failures.length === 0) failures.push('没跑完');
  console.error('测试台没跑完：', error.message);
  if (!chrome.lost) console.error(error.stack);
} finally {
  await chrome.close();
  server.close();
  await desk.close();
  for (const world of worlds) await world.close();
  await rm(root, { recursive: true, force: true });
}
if (failures.length > 0) {
  console.log(`${passed} 步通过，没过的 ${failures.length} 步：${failures.join('、')}`);
  process.exitCode = 1;
}
