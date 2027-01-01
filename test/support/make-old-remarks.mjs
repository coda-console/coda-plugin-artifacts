// 造旧版本页面会写下的批注账：用那一版自己的代码开文件、建批注，把文件内容和 comments.json 存成样本。
// 走查（scripts/harness-back.mjs 的 back-old）拿它看：新版打开就看得见、位置没变、助手拿得到地址。
// 怎么跑：旧提交 `git archive <提交> plugin test | tar -x -C 旧目录`，旧目录的 plugin/node_modules 链到本仓的；
// `node test/support/make-old-remarks.mjs 旧目录 版本号`，写到 test/fixtures/old-remarks/<版本号>.json。
// 各版创建批注交的是什么：白板是它自己编的锚串加 location，文档、网页、图片的锚串是空的、只有 location。
import assert from 'node:assert/strict';
import { mkdir, readFile, realpath, stat, writeFile } from 'node:fs/promises';
import { homedir, tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const [, , dir, version] = process.argv;
assert.ok(dir && version, '用法：node make-old-remarks.mjs 旧目录 版本号');
const old = resolve(dir);
const from = (path) => import(pathToFileURL(join(old, path)).href);
const { loadLib, startEnv } = await from('test/support/env.mjs');
const { setup, workspaceOf } = await from('test/support/mock-coda.mjs');
const lib = await loadLib(join(old, 'plugin'));
// 网页样张里带着走查台子和框说话的那一小段（台子靠它问元素的编号）。
const { TALK } = await import(new URL('../../scripts/html-sample.mjs', import.meta.url));
const nth = (all, wanted, n) => { let at = -1; for (let i = 0; i < n; i += 1) at = all.indexOf(wanted, at + 1); return at; };

const NOTE = '同意就写同意，\n不同意写再议';
const BOARD = `${JSON.stringify({
  format: 'open-artifacts-whiteboard', version: 1, title: '评审',
  items: [
    { type: 'note', id: 'n1', x: 0, y: 0, w: 220, h: 180, color: 'yellow', text: NOTE, tilt: 0 },
    { type: 'note', id: 'n2', x: 0, y: 260, w: 220, h: 100, color: 'blue', text: '下周复查', tilt: 0 },
  ],
}, null, 2)}\n`;
const DOC = '# 周报\n\n第一段：图片上传还慢。\n\n第二段：图片上传还慢，要查。\n\n末尾一行。\n';
const PAGE = `<!doctype html>\n<meta charset="utf-8">\n<meta name="viewport" content="width=device-width, initial-scale=1">\n<script>${TALK}</script>\n<style>body{margin:0;font:16px/1.6 sans-serif}h1,p,section{margin:0;padding:24px}h1{padding-top:72px}</style>\n<h1>周末去露营</h1>\n<p>周日下午回，满了就不再收。</p>\n<section><p>名额二十个</p></section>\n`;

/** 每种文件：文件名、内容、照那一版页面的样子建哪几条。load 是旧版自己的模块。 */
const WORLDS = [
  {
    name: 'old.board.json', content: BOARD,
    async spots() {
      const [{ encodeCommentAnchor }, { makeAnchor }] = [await from('plugin/lib/oa/board-core.mjs'), await from('plugin/lib/text/anchor.mjs')];
      const at = nth(NOTE, '同意', 2);
      return [
        ['element', { anchor: '#wb-n2', location: { ids: ['n2'] } }],
        ['words', { anchor: '#wb-n1', location: { ids: ['n1'], part: 'text', text: { ...makeAnchor(NOTE, at, at + 2) } } }],
        ['point', { anchor: encodeCommentAnchor({ kind: 'board', x: 120, y: 220 }), location: { x: 120, y: 220 } }],
      ];
    },
  },
  {
    name: 'old.md', content: DOC,
    async spots() {
      const { makeAnchor } = await from('plugin/lib/text/anchor.mjs');
      const at = nth(DOC, '图片上传还慢', 2);
      return [['words', { anchor: '', location: { text: makeAnchor(DOC, at, at + 6) } }]];
    },
  },
  {
    name: 'old.html', content: PAGE,
    async spots() {
      const [{ anchorOf }, { pageOf }, { wordsIn }] = [await from('plugin/lib/html/anchor.mjs'), await from('plugin/lib/html/page.mjs'), await from('plugin/lib/html/words.mjs')];
      const n = (tag, i = 0) => pageOf(PAGE).byTag.get(tag)[i].n;
      const part = wordsIn(PAGE, { n: n('p'), tag: 'p' }, { text: '周日下午回', before: '', after: '' });
      assert.ok(part, '旧版认不出那几个字');
      return [
        ['element', { anchor: '', location: anchorOf(PAGE, n('h1')) }],
        ['words', { anchor: '', location: anchorOf(PAGE, n('p'), { from: part.start, to: part.end }) }],
      ];
    },
  },
];

const files = [];
for (const { name, content, spots } of WORLDS) {
  const room = await setup();
  await writeFile(join(room.workspace, name), content);
  const env = await startEnv({ lib, workspace: room.workspace, state: room.state, threads: { s1: workspaceOf(room.workspace) }, open: false });
  const { id } = await env.buffer.open({ session: 's1', path: name });
  const what = [];
  for (const [kind, place] of await spots()) {
    const { id: thread } = await env.comments.create(id, { ...place, label: '一处', text: `旧批注：${kind}`, session: 's1' });
    what.push([thread, kind]);
  }
  await env.comments.list(id);
  await env.buffer.flush(id);
  const book = JSON.parse(await readFile(join(room.state, 'files', id, 'comments.json'), 'utf8'));
  await env.buffer.close();
  files.push({ name, content, what, book });
}

// 图片：那一版自己的图片台子（还不认图片的版本没有）。样张是两块平色，三百乘二百。
if (await stat(join(old, 'test/support/image-env.mjs')).catch(() => null)) {
  const { imageEnv } = await from('test/support/image-env.mjs');
  const { pngOf } = await from('test/support/image-files.mjs');
  const { random } = await from('test/support/random.mjs');
  const [w, h] = [300, 200];
  const samples = Uint8Array.from({ length: w * h * 4 }, (_, i) => {
    const [x, c] = [Math.floor(i / 4) % w, i % 4];
    return c === 3 ? 255 : x < w / 2 ? [214, 226, 240][c] : [240, 226, 214][c];
  });
  const png = pngOf({ w, h, bits: 8, type: 6, samples }, random(1));
  const after = [];
  const env = await imageEnv({ after: (run) => after.push(run) }, { 'old.png': png });
  await env.open();
  await env.call('read');
  const src = (await env.documents()).get('canvas').src.slice(0, 16);
  const on = (p) => ({ layer: 'photo', p, at: p, src });
  const what = [];
  for (const [kind, location] of [
    ['point', on([75, 60])],
    ['area', { ...on([270, 120]), area: { type: 'polygon', points: [[180, 120], [270, 120], [270, 170], [180, 170]] } }],
  ]) {
    const { id: thread } = await env.comments.create(env.id, { anchor: '', label: '一处', location, text: `旧批注：${kind}` });
    what.push([thread, kind]);
  }
  await env.comments.list(env.id);
  await env.buffer.flush(env.id);
  const book = JSON.parse(await readFile(join(env.state, 'files', env.id, 'comments.json'), 'utf8'));
  for (const run of after.reverse()) await run();
  files.push({ name: 'old.png', base64: Buffer.from(png).toString('base64'), what, book });
}

const out = `${JSON.stringify({ version, files }, null, 1)}\n`;
for (const private_ of [homedir(), await realpath(tmpdir()), tmpdir()]) assert.ok(!out.includes(private_), `样本里带着本机路径 ${private_}`);
const target = fileURLToPath(new URL(`../fixtures/old-remarks/${version}.json`, import.meta.url));
await mkdir(join(target, '..'), { recursive: true });
await writeFile(target, out);
console.log(`写好 ${version}：${files.map((one) => `${one.name} ${one.book.threads.length} 条`).join('、')}`);
process.exit(0);
