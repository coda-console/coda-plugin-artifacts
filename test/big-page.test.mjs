// 大网页：版本记录里同一大段只存一份、每一版读回来一字不差；助手读的时候大段折起来、写的时候换回原文；太大的说清多大。
import assert from 'node:assert/strict';
import { readFile, readdir, rename, rm, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';
import * as main from '../plugin/main.mjs';
import { blobStore, decode, forgetBlobs } from '../plugin/lib/blobs.mjs';
import { sha256 } from '../plugin/lib/files.mjs';
import { MAX_PAGE_BYTES, htmlFormat } from '../plugin/lib/formats/html.mjs';
import { markdownFormat } from '../plugin/lib/formats/markdown.mjs';
import { TEXT_PATH } from '../plugin/lib/formats/text-file.mjs';
import { readHistory, stateAt } from '../plugin/lib/history.mjs';
import { heavy } from '../plugin/lib/html/folds.mjs';
import { SPLIT_CHARS, pieces } from '../plugin/lib/pieces.mjs';
import { ARTIFACT_KIND, TEXT_KIND } from '../plugin/lib/protocols.mjs';
import { seenFor } from '../plugin/lib/seen.mjs';
import { folded, foldsOf, unfold } from '../plugin/lib/folds.mjs';
import { applyEdits } from '../plugin/lib/text/edits.mjs';
import { setup, tempDir } from './support/mock-coda.mjs';
import { random } from './support/random.mjs';

const NAME = 'big.html';
const BASE64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
const noise = (rng, length) => Array.from({ length }, () => BASE64[rng.int(64)]).join('');
const image = (rng, length = 40_000 + rng.int(60_000)) => `<img src="data:image/png;base64,${noise(rng, length)}">`;
const library = (rng, count) => Array.from({ length: count }, (_, n) => `function f${n}(a){return a.${noise(rng, 24).replace(/[+/]/g, '_')}+${n}}`).join('\n');
const how = (like, format = htmlFormat) => ({ like, diff: format.diffText, split: format.splitText });

async function sizes(dir) {
  const files = (await readdir(dir, { withFileTypes: true, recursive: true })).filter((one) => one.isFile());
  let bytes = 0;
  for (const one of files) bytes += (await stat(join(one.parentPath, one.name))).size;
  return { bytes, names: files.map((one) => one.name) };
}

test('切块：接起来是原文，不切开占两个位置的字；前面多几个字、挪了位置，中间的块还是那几块', () => {
  const rng = random(11);
  for (let n = 0; n < 60; n += 1) {
    const text = Array.from({ length: 1 + rng.int(6) }, () => rng.pick([() => noise(rng, rng.int(90_000)), () => '😀'.repeat(rng.int(90_000)), () => 'A'.repeat(rng.int(300_000)), () => '汉字\r\n'.repeat(rng.int(20_000))])()).join(rng.pick(['', '\n', '😀', 'x']));
    const list = pieces(text);
    assert.equal(list.join(''), text);
    assert.ok(list.every((one) => one.isWellFormed() && one.length > 0 && one.length <= 128 * 1024 + 1), `第 ${n} 份`);
  }
  const body = noise(rng, 1_000_000);
  const was = new Set(pieces(body));
  for (const moved of [`多几个字${body}`, `${body.slice(500_000)}${body.slice(0, 500_000)}`, `${noise(rng, 77_777)}${body}尾`]) {
    const same = pieces(moved).filter((one) => was.has(one)).join('').length;
    assert.ok(same > 700_000, `只认出 ${same} 字`);
  }
});

// 随机一串改动：改字、换图、删图、同一张图用两次、挪位置、改回以前的样子、换行和 BOM 各种。
function* history(rng, count) {
  const images = Array.from({ length: 4 }, () => image(rng));
  const script = `<script>${library(rng, 4000)}</script>`;
  const eol = () => rng.pick(['\n', '\r\n', '\r', '\n\r\n']);
  let text = `<!doctype html>${eol()}<title>页</title>${eol()}${images[0]}${eol()}${script}${eol()}<p>说明 😀</p>${images[1]}`;
  const earlier = [text];
  yield text;
  for (let n = 1; n < count; n += 1) {
    const at = rng.int(text.length + 1);
    const found = [...text.matchAll(/<img src="[^"]*">/g)];
    const one = found.length > 0 ? rng.pick(found) : null;
    const without = one ? text.slice(0, one.index) + text.slice(one.index + one[0].length) : text;
    text = rng.pick([
      () => `${text.slice(0, at)}第 ${n} 版${eol()}${text.slice(at)}`,
      () => `${n}${eol()}${text}${eol()}${n}`,
      () => (one ? text.slice(0, one.index) + rng.pick(images) + text.slice(one.index + one[0].length) : text + images[0]),
      () => without,
      () => text + eol() + rng.pick(images),
      () => `${without.slice(0, 40)}${one?.[0] ?? ''}${without.slice(40)}`,
      () => `${text}<script>${noise(rng, SPLIT_CHARS + rng.int(9000))}😀</script>`,
      () => rng.pick(earlier),
      () => (text.startsWith('\uFEFF') ? text.slice(1) : `\uFEFF${text}`),
      () => text.replaceAll(rng.pick(['\r\n', '\n']), '\r\n'),
      () => text.slice(0, rng.int(5000)) || '空',
    ])().toWellFormed();
    earlier.push(text);
    yield text;
  }
}

test('随机一串改动：每一版读回来和当时一字不差；一半用旧写法存过、中途丢了缓存也一样', async () => {
  for (let seed = 1; seed <= 6; seed += 1) {
    const rng = random(seed);
    const dir = await tempDir('big-page-');
    const store = blobStore(dir, 'f');
    const lines = [];
    let before = null;
    for (const text of history(rng, 60)) {
      const old = seed % 2 === 0 && lines.length < 30; // 旧写法：不切块；再早的连差异也没有
      const like = { after: before === null ? null : { text: before } };
      lines.push([await store.encode({ after: { text } }, old ? (lines.length < 10 ? undefined : { like, diff: htmlFormat.diffText }) : how(like)), sha256(text)]);
      if (rng.int(8) === 0) forgetBlobs();
      before = text;
    }
    for (const [n, [line, hash]] of lines.entries()) {
      if (n % 7 === 0) forgetBlobs();
      assert.equal(sha256((await store.resolve(decode(line))).after.text), hash, `种子 ${seed} 第 ${n} 版`);
    }
    await rm(dir, { recursive: true, force: true });
  }
});

test('同一大段只存一份：两张图来回换、删了加回、再用一次、挪位置，记录几乎不涨；文档格式的写法不变', async () => {
  const rng = random(21);
  const [a, b] = [image(rng, 200_000), image(rng, 200_000)];
  const rest = `<script>${library(rng, 12_000)}</script>`;
  const page = (n, top, end = '') => `<title>${n}</title>\n${top}\n${rest}\n${end}<p>${n}</p>`;
  const run = async (format, count) => {
    const dir = await tempDir('big-page-');
    const store = blobStore(dir, 'f');
    let before = null;
    let first = 0;
    for (let n = 0; n < count; n += 1) {
      const text = [() => page(n, a), () => page(n, b), () => page(n, '无'), () => page(n, a, a), () => `${rest}\n${page(n, a).replace(rest, '')}`][n % 5]();
      await store.encode({ after: { text } }, how({ after: before === null ? null : { text: before } }, format));
      before = text;
      if (n === 4) first = (await sizes(dir)).bytes; // 五种样子都存过一遍
    }
    const { bytes, names } = await sizes(dir);
    await rm(dir, { recursive: true, force: true });
    return { grown: bytes - first, names };
  };
  const html = await run(htmlFormat, 50);
  assert.ok(html.names.some((one) => one.endsWith('.parts')));
  const markdown = await run(markdownFormat, 50);
  assert.ok(html.grown * 6 < markdown.grown && html.grown < 45 * 50_000, `四十五版涨了 ${html.grown} 字节，不切块 ${markdown.grown}`);
  assert.ok(markdown.names.every((one) => /^[0-9a-f]{64}(\.delta)?$/.test(one)));
});

test('少了一块：用到它的那几版读不了、说清是哪一块，别的照常；再写出同样的内容就修好', async () => {
  const rng = random(31);
  const dir = await tempDir('big-page-');
  const store = blobStore(dir, 'f');
  const [text, other] = [`<p>${noise(rng, 300_000)}</p>`, `<p>${noise(rng, 300_000)}</p>`];
  const line = await store.encode({ text }, how(undefined));
  const fine = await store.encode({ text: other }, how(undefined));
  const blobs = join(dir, 'files', 'f', 'blobs');
  const { parts } = JSON.parse(await readFile(join(blobs, `${line.text.$blob}.parts`), 'utf8'));
  await rm(join(blobs, parts[2]));
  forgetBlobs();
  await assert.rejects(store.resolve(decode(line)), (error) => error.code === 'bad_file' && error.message.includes(parts[2]));
  assert.equal((await store.resolve(decode(fine))).text, other);
  await store.encode({ text }, how(undefined));
  forgetBlobs();
  assert.equal((await store.resolve(decode(line))).text, text);
  await writeFile(join(blobs, `${fine.text.$blob}.parts`), '{"parts":"坏的"}');
  forgetBlobs();
  await assert.rejects(store.resolve(decode(fine)), { code: 'bad_file' });
  await rm(dir, { recursive: true, force: true });
});

test('这一趟里刚存过也一样：块没了，再存同样的内容照样补上，整份的、差异里的都是', async () => {
  const rng = random(33);
  const dir = await tempDir('big-page-');
  const store = blobStore(dir, 'f');
  const blobs = join(dir, 'files', 'f', 'blobs');
  const before = `<p>${noise(rng, 500_000)}</p>`;
  const after = before.replace('<p>', `<p>${noise(rng, 150_000)}`);
  const partsOf = {
    '.parts': (manifest) => manifest.parts,
    '.delta': (delta) => delta.splices.find((one) => one[2]?.parts)[2].parts,
  };
  for (const [kind, text, like] of [['.parts', before, undefined], ['.delta', after, { text: before }]]) {
    const line = await store.encode({ text }, how(like));
    const [gone] = partsOf[kind](JSON.parse(await readFile(join(blobs, `${line.text.$blob}${kind}`), 'utf8')));
    await rm(join(blobs, gone));
    await store.encode({ text }, how(like));
    forgetBlobs();
    assert.equal((await store.resolve(decode(line))).text, text, kind);
  }
  await rm(dir, { recursive: true, force: true });
});

async function start(t, content) {
  const env = await setup();
  const file = join(env.workspace, NAME);
  await writeFile(file, content);
  await main.activate(env.mock.coda);
  const { buffer } = main;
  t.after(async () => {
    await buffer.close().catch(() => {});
    await seenFor(buffer, env.state).settled(); // 读取位置在后台写，close 不等它
    await Promise.all([env.workspace, env.state].map((dir) => rm(dir, { recursive: true, force: true })));
  });
  const call = (kind, operation, input) => env.mock.invoke(kind, operation, { file: NAME, ...input }, 's1');
  const world = {
    ...env, file, buffer,
    read: (input = {}) => call(TEXT_KIND, 'read', input),
    write: (input) => call(TEXT_KIND, 'write', input),
    artifact: (operation, input = {}) => call(ARTIFACT_KIND, operation, input),
  };
  world.open = async () => (world.id = (await buffer.open({ session: 's1', path: NAME })).id);
  world.now = async () => (await buffer.snapshot(world.id)).documents[0].data.text;
  return world;
}

test('走整条路：人改、助手改、外部改交错，每一版从盘上读回来都和当时一样，文件也一字不差', async (t) => {
  const rng = random(41);
  const steps = [...history(rng, 14)];
  const env = await start(t, steps[0]);
  await env.open();
  const bare = (text) => text.replace(/^\uFEFF+/, '');
  const seen = new Map();
  const note = async () => seen.set((await env.buffer.snapshot(env.id)).version, await env.now());
  await note();
  for (const [n, text] of steps.slice(1).entries()) {
    const was = await env.now();
    if (bare(text) === was) continue;
    if (n % 3 === 0) {
      await env.buffer.flush(env.id);
      await writeFile(env.file, text);
      await env.buffer.snapshot(env.id, { checkDisk: true });
    } else if (n % 3 === 1) await env.buffer.write(env.id, [{ op: 'set', path: TEXT_PATH, data: { text } }], { actor: 'person', session: 's1' });
    else {
      await env.read();
      await env.write({ edits: [{ old: was, new: bare(text) }] });
    }
    await note();
  }
  await env.buffer.flush(env.id);
  assert.ok(seen.size > 8, `只有 ${seen.size} 版`);
  assert.equal(bare(await readFile(env.file, 'utf8')), await env.now());
  for (const [v, text] of seen) {
    forgetBlobs();
    assert.equal((await stateAt(env.state, env.id, v)).get(TEXT_PATH).text === text, true, `第 ${v} 版`);
  }
});

test('助手读：大段折起来，一次就读到底；写的时候占位换回原文，别的字节不动', async (t) => {
  const rng = random(51);
  const [pic, other] = [noise(rng, 70_000), noise(rng, 5000)];
  const lib = library(rng, 6000);
  const PAGE = `<title>图</title>\r\n<img id="a" src="data:image/png;base64,${pic}">\r\n<script>\n${lib}\n</script>\r\n<img id="b" src="data:image/png;base64,${other}">\r\n<p>说明</p>\r\n`;
  const env = await start(t, PAGE);
  const read = await env.read();
  await env.open();
  const mark = (text) => `⟦省略:${sha256(text).slice(0, 12)}:${text.length}字⟧`;
  const total = PAGE.split('\n').length - 1;
  assert.deepEqual(read.text.split('\n'), [
    '1\t<title>图</title>', `2\t<img id="a" src="data:image/png;base64,${mark(pic)}">`, `3\t<script>${mark(`\n${lib}\n`)}</script>`,
    `${total - 1}\t<img id="b" src="data:image/png;base64,${mark(other)}">`, `${total}\t<p>说明</p>`,
  ]);
  assert.deepEqual([read.totalLines, read.next, read.truncated], [total, undefined, undefined]);
  assert.match(read.folded, /原样带着它就会换回原文/);
  // 从折起来的那几行中间读起：给原文。
  assert.equal((await env.read({ from: 10, to: 11 })).text, `10\t${lib.split('\n')[6]}\n11\t${lib.split('\n')[7]}`);
  assert.equal((await env.read({ from: total, to: total })).folded, undefined);

  const swapped = await env.write({ edits: [{ old: `<img id="a" src="data:image/png;base64,${mark(pic)}">`, new: `<figure><img id="a" src="data:image/png;base64,${mark(other)}"></figure>` }, { old: '说明', new: '说明二' }] });
  assert.equal(swapped.written, true, JSON.stringify(swapped).slice(0, 300));
  const next = PAGE.replace(`<img id="a" src="data:image/png;base64,${pic}">`, () => `<figure><img id="a" src="data:image/png;base64,${other}"></figure>`).replace('说明', '说明二');
  assert.equal(await env.now(), next);
  // 从旧版本里抄来的占位也认得；整份重写照样能带。
  const back = await env.write({ content: (await env.read()).text.replace(/^\d+\t/gm, '').replace(mark(other), mark(pic)), hash: swapped.hash });
  assert.equal(back.written, true, JSON.stringify(back).slice(0, 300));
  assert.equal(await env.now(), next.replace(other, () => pic));
  const { version } = back;
  const full = await env.artifact('versions', { version, full: true });
  assert.ok(full.text.length < 1000 && full.text.includes(mark(pic)) && full.folded);
});

test('换不回原文的占位一律不写；网页里本来就有这几个字的照旧能改', async (t) => {
  const rng = random(61);
  const pic = noise(rng, 9000);
  const literal = '⟦省略:0123456789ab:12字⟧';
  const env = await start(t, `<img src="data:image/png;base64,${pic}">\n<p>占位长这样：${literal}</p>\n<p>说明</p>\n`);
  const { text, hash } = await env.read();
  await env.open();
  const was = await env.now();
  const mark = text.match(/⟦省略:[^⟧]+⟧/)[0];
  for (const wrong of ['⟦省略:ffffffffffff:9000字⟧', mark.replace('9000', '9001'), mark.slice(0, -1), mark.toUpperCase(), '⟦省略:图片⟧', '⟦省略:']) {
    const edits = await env.write({ edits: [{ old: '说明', new: `<img src="data:image/png;base64,${wrong}">` }] });
    assert.deepEqual([edits.written, /换不回原文/.test(edits.message)], [false, true], wrong);
    const whole = await env.write({ content: `<p>${wrong}</p>`, hash });
    assert.deepEqual([whole.written, /换不回原文/.test(whole.message)], [false, true], wrong);
  }
  assert.equal(await env.now(), was);
  assert.equal((await env.write({ edits: [{ old: `长这样：${literal}`, new: `就是这样：${literal}` }] })).written, true);
  assert.equal(await env.now(), was.replace('长这样', '就是这样'));
});

test('照行抄回来：读到的各行去掉行号接起来，占位换回去就是原文（折的一段停在行首、行尾、跨行都一样）', async (t) => {
  const rng = random(81);
  for (let n = 0; n < 6; n += 1) {
    const eol = rng.pick(['\n', '\r\n']);
    const edge = () => rng.pick(['', eol, ' ', `${eol}${eol}`]);
    const parts = [() => `<script>${edge()}${library(rng, 4500).replaceAll('\n', eol)}${edge()}</script>`, () => image(rng, 3000), () => '<p>字</p>'];
    const text = `${Array.from({ length: 6 }, () => rng.pick(parts)() + edge()).join('')}<p>尾</p>${rng.pick(['', eol])}`;
    const env = await start(t, text);
    const rows = [];
    for (let from = 1; from; ) {
      const part = await env.read({ from });
      rows.push(...part.text.split('\n').map((row) => row.replace(/^\d+\t/, '')));
      from = part.next;
    }
    await env.open();
    const { hash } = await env.read();
    const same = await env.write({ content: `${rows.join('\n')}<p>加</p>`, hash });
    assert.equal(same.written, true, JSON.stringify(same).slice(0, 300));
    const now = await env.now();
    const plain = (one) => one.replaceAll('\r\n', '\n').trimEnd();
    assert.equal(plain(now) === `${plain(text)}<p>加</p>`, true, `第 ${n} 份`);
    await env.buffer.close();
  }
});

test('折起来再展开：随便什么网页都一字不差；折的几段按先后、不重叠', async () => {
  const rng = random(71);
  for (let n = 0; n < 40; n += 1) {
    const parts = [
      () => image(rng, 500 + rng.int(3000)), () => `<style>@font-face{src:url(data:font/woff2;base64,${noise(rng, 2000)})}</style>`, () => `<script>const x="${noise(rng, 3000 + rng.int(3000))}"</script>`,
      () => `<script>${library(rng, 5000)}</script>`, () => `<style>${'.a{color:red}\r\n'.repeat(16_000)}`, () => '<p>字 😀</p>\r\n', () => '\n', () => `<svg><script>${noise(rng, 210_000)}</svg>`, () => `<!-- data:image/png;base64,${noise(rng, 1500)}`,
    ];
    const text = Array.from({ length: 1 + rng.int(8) }, () => rng.pick(parts)()).join('');
    const folds = foldsOf(text, heavy);
    folds.forEach((one, k) => assert.ok(one.start < one.end && one.end <= text.length && one.start >= (folds[k - 1]?.end ?? 0), `第 ${n} 份`));
    const { texts } = await unfold([folded(text, folds)], text, heavy, () => []);
    assert.equal(texts[0] === text, true, `第 ${n} 份`);
  }
});

test('删掉、挪动几百万字的一段：改动段套回去正好是新的，两头没改的不算进去', () => {
  const rng = random(91);
  const lib = `${library(rng, 60_000)}\t😀`;
  const text = `<title>题</title>\n<script>${lib}</script><p>尾</p>\n<p>后面</p>\n`;
  const { ok, text: next, hunks } = applyEdits(text, [{ old: `<script>${lib}</script>`, new: '<script></script>' }, { old: '<title>题</title>', new: `<title>题</title><style>${lib}</style>` }]);
  assert.equal(ok, true);
  assert.equal(next, `<title>题</title><style>${lib}</style>\n<script></script><p>尾</p>\n<p>后面</p>\n`);
  assert.equal(hunks.toReversed().reduce((was, { oldStart, oldEnd, newStart, newEnd }) => was.slice(0, oldStart) + next.slice(newStart, newEnd) + was.slice(oldEnd), text) === next, true);
  assert.deepEqual(hunks.map(({ oldStart, oldEnd }) => [oldStart, oldEnd]), [[16, 16], [25, 25 + lib.length]]);
});

// 换掉打开着的文件：写好再整个换上。直接写会先清空，机器慢时模块恰好在中间读到空文件，照规矩多记一版。
async function swap(file, content) {
  await writeFile(`${file}.new`, content);
  await rename(`${file}.new`, file);
}

test('太大的：码还是 bad_file，另带现在多大、最多多大；打开着的长过了头，文件状态里也有', async (t) => {
  const big = 'x'.repeat(MAX_PAGE_BYTES + 5);
  const env = await start(t, big);
  const service = env.mock.services.get('files');
  const ask = async () => (await service(new Request('http://s/open', { method: 'POST', body: JSON.stringify({ session: 's1', path: NAME, format: 'html' }) }), { caller: { local: true }, signal: new AbortController().signal })).json();
  const { error } = await ask();
  assert.deepEqual([error.code, error.tooLarge], ['bad_file', { bytes: MAX_PAGE_BYTES + 5, max: MAX_PAGE_BYTES }]);
  assert.match(error.message, /8 MB/);
  await writeFile(env.file, '<p>小</p>');
  await env.open();
  await swap(env.file, big);
  const { problem } = await env.buffer.snapshot(env.id, { checkDisk: true });
  assert.deepEqual([problem.code, problem.tooLarge], ['bad_file', { bytes: MAX_PAGE_BYTES + 5, max: MAX_PAGE_BYTES }]);
  assert.equal(await env.now(), '<p>小</p>');
  await swap(env.file, new Uint8Array([0xff, 0xfe, 0x3c, 0]));
  assert.equal((await env.buffer.snapshot(env.id, { checkDisk: true })).problem.tooLarge, undefined);
  assert.equal((await readHistory(env.state, env.id, htmlFormat)).versions.length, 1);
});
