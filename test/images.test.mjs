// 图片：agent 工具交回的元素内容里不出现 data URL（换成 { mime, bytes, sha256 }），把摘要当 src 写回会被拒，原图经读的流 image 取。
// 示例白板的 e12 是 OA 存成文字形式的 SVG（data:image/svg+xml,<svg…>，几百字节，history.mjs 的 brief 不截它），另加一张大的 PNG。
import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { registerHooks } from 'node:module';
import test from 'node:test';
import { parseBoardText } from '../plugin/lib/board-format.mjs';
import { elementForAgent, imageDigest } from '../plugin/lib/formats/board-elements.mjs';
import { createBuffer } from '../plugin/lib/buffer.mjs';
import { createComments } from '../plugin/lib/comments.mjs';
import { normalizeImageSource } from '../plugin/lib/oa/board-core.mjs';
import { ARTIFACT_KIND, registerTools } from '../plugin/lib/tools.mjs';
import { kindOf, setup } from './support/mock-coda.mjs';

const FILE = 'board.board.json';
const PNG_BYTES = randomBytes(70_000); // base64 后约 93 KB
const PNG = `data:image/png;base64,${PNG_BYTES.toString('base64')}`;
const OTHER_SVG = 'data:image/svg+xml;base64,PHN2Zy8+';
const sha = (bytes) => createHash('sha256').update(bytes).digest('hex');
const noDataUrl = (value, what) => assert.equal(JSON.stringify(value).includes('data:image'), false, `${what} 里有 data URL`);

async function start(t) {
  const env = await setup();
  const buffer = createBuffer({ host: env.mock.host, state: env.state, writeDelayMs: 60_000, idleMs: 60_000, heartbeatMs: 60_000, watchDelayMs: 20 });
  t.after(() => buffer.close());
  const comments = createComments({ host: env.mock.host, state: env.state, buffer });
  await registerTools(env.mock.host, { buffer, comments });
  const { id } = await buffer.open({ session: 's1', path: FILE });
  // 人贴了一张 PNG（p1），版本 2。
  await buffer.write(id, [{ op: 'set', path: 'elements/p1', data: { type: 'image', x: 0, y: 800, w: 200, h: 150, src: PNG }, ifMatch: null }], { actor: 'person', session: 's1' });
  const call = (operation, input, session = 's1') => env.mock.invoke(kindOf(operation), operation, input, session);
  const image = ({ file, id }, session = 's1') => env.mock.openStream(ARTIFACT_KIND, 'look', { file, only: id }, session);
  const doc = async (path) => (await buffer.snapshot(id)).documents.find((one) => one.path === path);
  return { ...env, buffer, id, call, image, doc };
}

// Node 直接加载编辑器源码，按 vendor 包的入口解析 OA 内部引用，无需安装构建依赖。
const hooks = registerHooks({
  resolve(name, context, next) {
    const match = /^@openartifactsai\/([^/]+)(?:\/(.+))?$/.exec(name);
    if (!match) return next(name, context);
    return next(new URL(`../vendor/open-artifacts/packages/${match[1]}/src/${match[2] ?? 'index'}.ts`, import.meta.url).href, context);
  },
});
const { drawnImageSrc, UNREADABLE_DRAWING_SVG } = await import('../vendor/open-artifacts/packages/whiteboard-editor/src/export/drawn-svg.ts');
const { refuseDocument } = await import('../vendor/open-artifacts/packages/whiteboard-core/src/codec.ts');
hooks.deregister();

test('摘要：data URL 换成 { mime, bytes, sha256 }，bytes、sha256 按解开后的字节算；别的值原样；只换图片元素的', () => {
  assert.deepEqual(imageDigest(PNG), { mime: 'image/png', bytes: PNG_BYTES.length, sha256: sha(PNG_BYTES) });
  for (const value of ['https://example.com/a.png', '/_blob/0123456789abcdef0123456789abcdef', '', undefined, null]) assert.equal(imageDigest(value), value);
  assert.deepEqual(elementForAgent({ type: 'image', src: 'https://example.com/a.png', w: 1 }), { type: 'image', src: 'https://example.com/a.png', w: 1 });
  assert.deepEqual(elementForAgent({ type: 'note', text: 'x', src: PNG }), { type: 'note', text: 'x', src: PNG });
  assert.equal(elementForAgent(null), null);
});

test('文字形式的 SVG 按 OA 的规则解（只解 %XX，字面的 % 原样）：流 image 的字节和摘要的 sha256 与等价的 base64 形式相同，等于 OA 解出的字节', async (t) => {
  const { call, buffer, id, image } = await start(t);
  const svg = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10" width="100%"><rect width="10" height="10" fill="#fff"/></svg>';
  const text = `data:image/svg+xml,${svg.replace('#', '%23')}`;
  const base64 = `data:image/svg+xml;base64,${Buffer.from(svg).toString('base64')}`;
  const oa = normalizeImageSource(text);
  const oaBytes = Buffer.from(oa.slice(oa.indexOf(',') + 1), 'base64');
  assert.equal(oaBytes.toString('utf8'), svg);
  const box = { type: 'image', x: 0, y: 0, w: 10, h: 10 };
  await buffer.write(id, [
    { op: 'set', path: 'elements/t1', data: { ...box, src: text }, ifMatch: null },
    { op: 'set', path: 'elements/t2', data: { ...box, src: base64 }, ifMatch: null },
  ], { actor: 'person', session: 's1' });
  const { full } = await call('read', { file: FILE, ids: ['t1', 't2'] });
  for (const one of full) {
    const bytes = Buffer.from(await (await image({ file: FILE, id: one.id })).arrayBuffer());
    assert.deepEqual(bytes, oaBytes, `${one.id} 的字节`);
    assert.deepEqual(one.data.src, { mime: 'image/svg+xml', bytes: oaBytes.length, sha256: sha(oaBytes) }, `${one.id} 的摘要`);
  }
});

test('只认图片元素：便签多带的 src，image 回 invalid、{"src": null} 能清掉；把图片的摘要写回 src 仍拒绝', async (t) => {
  const { call, buffer, id, image, doc } = await start(t);
  await buffer.write(id, [{ op: 'set', path: 'elements/n1', data: { type: 'note', x: 0, y: 0, w: 100, h: 100, text: '便签', src: PNG }, ifMatch: null }], { actor: 'person', session: 's1' });
  await assert.rejects(image({ file: FILE, id: 'n1' }), { code: 'invalid', effects: 'none', message: /不是图片/ });
  await call('read', { file: FILE });
  const cleared = await call('write', { file: FILE, writes: [{ op: 'update', path: 'elements/n1', patch: { src: null }, ifMatch: (await doc('elements/n1')).sha256 }] });
  assert.equal(cleared.written, true);
  assert.equal('src' in (await doc('elements/n1')).data, false);
  const { full: [p1] } = await call('read', { file: FILE, ids: ['p1'] });
  await assert.rejects(call('write', { file: FILE, writes: [{ op: 'update', path: 'elements/p1', patch: { src: p1.data.src }, ifMatch: p1.hash }] }), { code: 'invalid', message: /update/ });
  await assert.rejects(call('write', { file: FILE, writes: [{ op: 'update', path: 'elements/p1', patch: { src: null }, ifMatch: p1.hash }] }), { code: 'invalid', message: /update/ });
  assert.equal((await doc('elements/p1')).data.src, PNG);
});

test('read：摘要不带 src，给 ids 的完整内容里 src 是摘要；整份结果里没有 data URL', async (t) => {
  const { call, doc } = await start(t);
  const answer = await call('read', { file: FILE, ids: ['e12', 'p1', 'e3'] });
  noDataUrl(answer, 'read');
  const [e12, p1, e3] = answer.full;
  assert.deepEqual(p1.data.src, { mime: 'image/png', bytes: PNG_BYTES.length, sha256: sha(PNG_BYTES) });
  assert.equal(p1.hash, (await doc('elements/p1')).sha256, 'hash 还是原文档的，拿它作 ifMatch');
  assert.deepEqual(e12.data.src, imageDigest((await doc('elements/e12')).data.src));
  assert.equal(e12.data.src.mime, 'image/svg+xml');
  assert.deepEqual(e3.data, (await doc('elements/e3')).data, '别的元素原样');
});

test('防误写：set 整个图片元素、update 的补丁里带 src 时，src 是摘要（对象或转成的文字）、不是字符串，整批以 invalid 拒绝并说明改用 update', async (t) => {
  const { call, doc } = await start(t);
  const { full: [p1] } = await call('read', { file: FILE, ids: ['p1'] });
  const reject = (writes) => assert.rejects(call('write', { file: FILE, writes }), (error) => {
    assert.equal(error.code, 'invalid');
    assert.equal(error.effects, 'none');
    assert.match(error.message, /update/);
    return true;
  });
  await reject([{ op: 'set', path: 'elements/p1', data: { ...p1.data, x: 50 }, ifMatch: p1.hash }]);
  await reject([{ op: 'set', path: 'elements/p2', data: { type: 'image', x: 0, y: 0, w: 10, h: 10 } }]);
  await reject([{ op: 'set', path: 'elements/p2', data: { type: 'image', x: 0, y: 0, w: 10, h: 10, src: 42 } }]);
  // 摘要转成文字写回（字符串，但不是图片）：同样拒绝，原图不动。
  await reject([{ op: 'set', path: 'elements/p1', data: { ...p1.data, src: JSON.stringify(p1.data.src) }, ifMatch: p1.hash }]);
  await reject([{ op: 'update', path: 'elements/p1', patch: { src: JSON.stringify(p1.data.src) }, ifMatch: p1.hash }]);
  await reject([
    { op: 'update', path: 'elements/e3', patch: { text: '这条也不写' }, ifMatch: (await doc('elements/e3')).sha256 },
    { op: 'update', path: 'elements/p1', patch: { x: 50, src: p1.data.src }, ifMatch: p1.hash },
  ]);
  assert.equal((await doc('elements/e3')).data.text, '文件');
  assert.equal((await doc('elements/p1')).data.src, PNG);
  // 照提示改：update 只给要改的字段，src 不动。
  const moved = await call('write', { file: FILE, writes: [{ op: 'update', path: 'elements/p1', patch: { x: 50, w: 300 }, ifMatch: p1.hash }] });
  assert.equal(moved.written, true);
  assert.deepEqual([(await doc('elements/p1')).data.x, (await doc('elements/p1')).data.w, (await doc('elements/p1')).data.src], [50, 300, PNG]);
  // 换图：写新的 data URL 照常。
  const now = (await doc('elements/p1')).sha256;
  assert.equal((await call('write', { file: FILE, writes: [{ op: 'update', path: 'elements/p1', patch: { src: OTHER_SVG }, ifMatch: now }] })).written, true);
});

test('write 冲突交回的 current 里 src 是摘要', async (t) => {
  const { call, buffer, id, doc } = await start(t);
  const { full: [p1] } = await call('read', { file: FILE, ids: ['p1'] });
  await buffer.write(id, [{ op: 'update', path: 'elements/p1', patch: { y: 900 }, ifMatch: p1.hash }], { actor: 'person', session: 's1' });
  await call('read', { file: FILE }); // 别人改过：重读后才有新依据，拿旧 hash 写仍逐文档冲突
  const answer = await call('write', { file: FILE, writes: [{ op: 'update', path: 'elements/p1', patch: { x: 10 }, ifMatch: p1.hash }] });
  assert.equal(answer.written, false);
  noDataUrl(answer, 'write 的冲突');
  assert.deepEqual(answer.conflicts[0].current, { ...(await doc('elements/p1')).data, src: p1.data.src });
});

test('version、compare：完整内容和逐字段的前后值里 src 是摘要（短的 SVG 也是）；整份结果里没有 data URL', async (t) => {
  const { call, buffer, id, doc } = await start(t);
  // 版本 3：人把 e12 换成另一张小 SVG、把 p1 换成别的 PNG。
  const other = `data:image/png;base64,${randomBytes(300).toString('base64')}`;
  await buffer.write(id, [
    { op: 'update', path: 'elements/e12', patch: { src: OTHER_SVG }, ifMatch: (await doc('elements/e12')).sha256 },
    { op: 'update', path: 'elements/p1', patch: { src: other }, ifMatch: (await doc('elements/p1')).sha256 },
  ], { actor: 'person', session: 's1' });
  const { current } = await call('versions', { file: FILE });
  assert.equal(current, 3);
  for (const version of [1, 2, 3]) {
    noDataUrl(await call('versions', { file: FILE, version, full: true }), `version ${version} full`);
    noDataUrl(await call('versions', { file: FILE, version }), `version ${version}`);
  }
  const full = await call('versions', { file: FILE, version: 3, full: true });
  assert.deepEqual(full.elements.find((one) => one.id === 'p1').data.src, imageDigest(other));
  const compared = await call('compare', { file: FILE, from: 1, to: 3 });
  noDataUrl(compared, 'compare');
  assert.deepEqual(compared.added.map((one) => one.id), ['p1']);
  const e12 = compared.changed.find((one) => one.id === 'e12');
  assert.equal(e12.type, 'image');
  const first = (await call('versions', { file: FILE, version: 1, full: true })).elements.find((one) => one.id === 'e12').data.src;
  assert.deepEqual(Object.keys(first), ['mime', 'bytes', 'sha256']);
  assert.deepEqual(e12.fields, [{ field: 'src', before: first, after: imageDigest(OTHER_SVG) }]);
  const p1 = (await call('compare', { file: FILE, from: 2, to: 3 })).changed.find((one) => one.id === 'p1');
  assert.deepEqual(p1.fields, [{ field: 'src', before: imageDigest(PNG), after: imageDigest(other) }]);
});

test('流 image：原图的字节和类型，sha256 与摘要一致；不是图片、没有元素、不是会话调的各有错误码', async (t) => {
  const { call, buffer, id, image, doc } = await start(t);
  const { full: [p1, e12] } = await call('read', { file: FILE, ids: ['p1', 'e12'] });
  const png = await image({ file: FILE, id: 'p1' });
  assert.equal(png.status, 200);
  assert.equal(png.headers.get('content-type'), 'image/png');
  const bytes = Buffer.from(await png.arrayBuffer());
  assert.deepEqual(bytes, PNG_BYTES);
  assert.equal(png.headers.get('content-length'), String(p1.data.src.bytes));
  assert.equal(sha(bytes), p1.data.src.sha256);
  const svg = await image({ file: FILE, id: 'e12' });
  assert.equal(svg.headers.get('content-type'), 'image/svg+xml');
  const svgBytes = Buffer.from(await svg.arrayBuffer());
  assert.match(svgBytes.toString('utf8'), /^<svg /);
  assert.deepEqual({ bytes: svgBytes.length, sha256: sha(svgBytes) }, { bytes: e12.data.src.bytes, sha256: e12.data.src.sha256 });
  await assert.rejects(image({ file: FILE, id: 'e3' }), { code: 'invalid', effects: 'none', message: /不是图片/ });
  await assert.rejects(image({ file: FILE, id: 'nope' }), { code: 'not_found', effects: 'none' });
  await assert.rejects(image({ file: '../board.board.json', id: 'p1' }), { code: 'not_found', effects: 'none' });
  await assert.rejects(image({ file: FILE, id: 'p1' }, null), { code: 'no_session', effects: 'none' });
  // src 是上传的 blob 路径（不是内嵌的图片）：插件没有原图。
  await buffer.write(id, [{ op: 'update', path: 'elements/p1', patch: { src: '/_blob/0123456789abcdef0123456789abcdef' }, ifMatch: (await doc('elements/p1')).sha256 }], { actor: 'person', session: 's1' });
  await assert.rejects(image({ file: FILE, id: 'p1' }), { code: 'invalid', message: /_blob/ });
  assert.equal((await call('read', { file: FILE, ids: ['p1'] })).full[0].data.src, '/_blob/0123456789abcdef0123456789abcdef', '不是 data URL 的 src 原样给');
});

const svgUrl = (svg) => `data:image/svg+xml;base64,${Buffer.from(svg).toString('base64')}`;
const prototypeSvg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 390 728">
<defs><clipPath id="clip"><rect width="390" height="728"/></clipPath><circle id="dot" r="8"/></defs>
<g clip-path="url(#clip)"><use href="#dot" x="20" y="20"/><text x="20" y="60" font-family="sans-serif" style="fill:currentColor">原型</text></g>
</svg>`;
const picture = { type: 'image', x: 0, y: 0, w: 390, h: 728 };

test('带文字和引用的原型 SVG：文本和 Base64 均能写入、读回，画笔和画风保留原图', async (t) => {
  const { call, doc } = await start(t);
  const svg = prototypeSvg.replace('currentColor', '#456').replace('</svg>', '<!--' + 'a'.repeat(180_000) + '--></svg>');
  const base64 = svgUrl(svg);
  const text = 'data:image/svg+xml,' + encodeURIComponent(svg);
  for (const [id, src] of [['base', base64], ['text', text]]) {
    const path = 'elements/' + id;
    const result = await call('write', { file: FILE, writes: [{ op: 'set', path, data: { ...picture, src } }] });
    assert.equal(result.written, true);
    const { data } = await doc(path);
    assert.equal(normalizeImageSource(data.src), base64);
    assert.equal(refuseDocument(path, { ...data, src: base64 }, 0), undefined);
    for (const style of ['plain', 'draft']) {
      assert.equal(drawnImageSrc({ src, style }, 'ink'), src);
      assert.equal(drawnImageSrc({ src: base64, style }, 'chalk'), base64);
    }
  }
});

test('解码失败、非 SVG 和破损 XML 都用占位图', () => {
  for (const src of ['data:image/svg+xml;base64,!', 'data:image/svg+xml;base64,A', svgUrl('<html/>'), svgUrl('<svg xmlns="http://www.w3.org/2000/svg"><g></svg>')]) {
    for (const style of ['plain', 'comic']) assert.equal(drawnImageSrc({ src, style }, 'ink'), svgUrl(UNREADABLE_DRAWING_SVG));
  }
});

test('纯几何 SVG 仍按画笔着色、按蓝图画风重绘', () => {
  const src = svgUrl('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100"><rect x="5" y="5" width="90" height="90" fill="currentColor"/></svg>');
  const draw = (style, pen) => Buffer.from(drawnImageSrc({ src, style }, pen).split(',')[1], 'base64').toString();
  assert.match(draw('plain', 'ink'), /^<svg color="#0B0B0B"/);
  assert.notEqual(draw('plain', 'chalk'), draw('plain', 'ink'));
  assert.match(draw('blueprint', 'ink'), /fill="#1E4E8C"/);
});

test('带渐变定义的几何 SVG 保留定义和说明，其余几何图形仍按画笔与画风重绘', () => {
  const src = svgUrl(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100">
    <title>渐变</title><desc>色块和线段</desc>
    <defs><linearGradient id="sky"><stop stop-color="#123"/></linearGradient></defs>
    <circle cx="10" cy="10" r="5" fill="url(#sky)"/>
    <rect x="20" y="20" width="60" height="60" fill="#abc"/>
    <line x1="10" y1="90" x2="90" y2="90" stroke="currentColor"/>
  </svg>`);
  const draw = (style, pen) => Buffer.from(drawnImageSrc({ src, style }, pen).split(',')[1], 'base64').toString();
  const ink = draw('plain', 'ink');
  assert.match(ink, /<title>渐变<\/title><desc>色块和线段<\/desc>/);
  assert.match(ink, /<linearGradient id="sky"><stop stop-color="#123"/);
  assert.match(ink, /<path [^>]*stroke="#abc"/);
  assert.match(ink, /<path [^>]*fill="currentColor"/);
  assert.match(draw('plain', 'chalk'), /<svg [^>]*color="#EFEFEF"/);
  assert.match(draw('draft', 'ink'), /fill="#F5F0E4"/);
  assert.match(draw('comic', 'ink'), /color="#141414"/);
  assert.match(draw('blueprint', 'ink'), /fill="#1E4E8C"/);
});

test('不能重绘的原型 SVG 在深色白板只补 currentColor 的根颜色', () => {
  const src = svgUrl(prototypeSvg);
  const chalk = svgUrl(prototypeSvg.replace('<svg ', '<svg color="#EFEFEF" '));
  for (const style of ['plain', 'draft']) assert.equal(drawnImageSrc({ src, style }, 'chalk'), chalk);
});

test('超出单元素 JSON 预算的图片写入提示字节上限', async (t) => {
  const { call } = await start(t);
  const tooLarge = [
    'data:image/png;base64,' + 'A'.repeat(262_144),
    // Base64 本身放得下，规整成文本后 JSON 转义引号超限。
    svgUrl(prototypeSvg.replace('</svg>', '<!--' + '"'.repeat(132_000) + '--></svg>')),
    'data:image/svg+xml,' + prototypeSvg.replaceAll('#', '%23').replace('</svg>', ' '.repeat(200_000) + '</svg>'),
  ];
  for (const src of tooLarge) {
    const writes = [{ op: 'set', path: 'elements/huge', data: { ...picture, src } }];
    await assert.rejects(call('write', { file: FILE, writes }), { code: 'invalid', message: /elements\/huge.*262144 字节/ });
  }
});

const BLOB = '/_blob/0123456789abcdef0123456789abcdef';

test('上传库地址（/_blob/…）画不出来：助手新带上、换成它都拒收，说明要用内嵌数据，整批没写', async (t) => {
  const { call, doc } = await start(t);
  const hash = async (id) => (await doc(`elements/${id}`)).sha256;
  const before = await hash('p1');
  const refused = { code: 'invalid', message: /内嵌的图片数据：data:image\/png;base64/ };
  for (const src of [BLOB, BLOB.slice(1)]) {
    await assert.rejects(call('write', { file: FILE, writes: [{ op: 'set', path: 'elements/new', data: { ...picture, src } }] }), refused, `新建 ${src}`);
    await assert.rejects(call('write', { file: FILE, writes: [{ op: 'update', path: 'elements/p1', patch: { src }, ifMatch: before }] }), refused, `换成 ${src}`);
  }
  // 同一批里前一条合规也一起不写。
  await assert.rejects(call('write', { file: FILE, writes: [
    { op: 'update', path: 'elements/p1', patch: { x: 9 }, ifMatch: before },
    { op: 'set', path: 'elements/new', data: { ...picture, src: BLOB } },
  ] }), refused);
  assert.equal(await doc('elements/new'), undefined);
  assert.equal(await hash('p1'), before);
});

test('文件里本来就是上传库地址的图片（含视频的封面）：打得开，挪动、缩放、原样写回照常；换成内嵌数据可以；换成另一个上传库地址不行', async (t) => {
  const { call, buffer, id, doc } = await start(t);
  const video = '/_blob/' + 'f'.repeat(32);
  await buffer.write(id, [{ op: 'set', path: 'elements/old', data: { ...picture, src: BLOB, video }, ifMatch: null }], { actor: 'person', session: 's1' });
  const hash = async () => (await doc('elements/old')).sha256;
  const write = async (op, rest) => call('write', { file: FILE, writes: [{ op, path: 'elements/old', ...rest, ifMatch: await hash() }] });
  await call('read', { file: FILE });
  assert.equal((await write('update', { patch: { x: 40, w: 300 } })).written, true);
  assert.equal((await write('set', { data: { ...(await doc('elements/old')).data, y: 7 } })).written, true);
  assert.equal((await write('update', { patch: { src: BLOB.slice(1) } })).written, true, '同一个地址的另一种写法');
  assert.deepEqual([(await doc('elements/old')).data.x, (await doc('elements/old')).data.y, (await doc('elements/old')).data.video], [40, 7, video]);
  await assert.rejects(write('update', { patch: { src: '/_blob/' + '1'.repeat(32) } }), { code: 'invalid' });
  assert.equal((await write('update', { patch: { src: PNG.slice(0, 22) + 'iVBORw0KGgo=' } })).written, true);
});

test('http(s) 地址的图片：写不进（工具拒收）；手写进文件的那一份整块不载入、写明是哪个元素，不会悄悄丢掉它', async (t) => {
  const { call } = await start(t);
  await assert.rejects(call('write', { file: FILE, writes: [{ op: 'set', path: 'elements/web', data: { ...picture, src: 'https://example.com/a.png' } }] }), { code: 'invalid' });
  const file = (src) => JSON.stringify({ format: 'open-artifacts-whiteboard', version: 1, title: '图', items: [{ id: 'web', type: 'image', x: 0, y: 0, w: 10, h: 10, src }] });
  assert.throws(() => parseBoardText(file('https://example.com/a.png')), { code: 'bad_file', message: /有元素读不了.*web/ });
  assert.equal(parseBoardText(file(BLOB)).documents.get('elements/web').src, BLOB);
});
