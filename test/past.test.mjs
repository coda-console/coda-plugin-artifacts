// 从版本记录里拼出来交出去的一版只有一道门（lib/past.mjs）：直接叫 stateAt 的只有写回、恢复、对账的那几处；老认法的照原件重认，别的一个字节都不多读。
import assert from 'node:assert/strict';
import { readFile, readdir, unlink } from 'node:fs/promises';
import { join } from 'node:path';
import { test } from 'node:test';
import { BlobRef } from '../plugin/lib/blobs.mjs';
import { musicFormat } from '../plugin/lib/formats/music.mjs';
import { threeDFormat } from '../plugin/lib/formats/three-d.mjs';
import { readHistory } from '../plugin/lib/history.mjs';
import { pastAt, pastDocumentAt, shownAt } from '../plugin/lib/past.mjs';
import { placeHistory } from '../plugin/lib/place-history.mjs';
import { wav } from './fixtures/music/make.mjs';
import { env } from './support/three-d-env.mjs';

const plugin = new URL('../plugin/', import.meta.url);
const fixture = (name) => readFile(new URL(`./fixtures/three-d/${name}`, import.meta.url));
const ROBOT = await fixture('robot.glb');
const OLD = new Map(JSON.parse(await fixture('robot-0.4.0.json')));
const NOW = threeDFormat.parse(ROBOT).documents;

test('直接从记录里拼一版的就这几处；要交出去看、比、认位置的走 past.mjs，别再开一扇门', async () => {
  const names = (await readdir(plugin, { recursive: true })).filter((name) => name.endsWith('.mjs') && !/^(node_modules|view)\//.test(name) && !/^lib\/(oa|parse5)\//.test(name));
  assert.ok(names.includes('lib/past.mjs') && names.length > 100);
  const found = { stateAt: {}, documentAt: {}, compactStateAt: {} };
  for (const name of names) {
    const code = (await readFile(new URL(name, plugin), 'utf8')).replace(/^\s*(\/\/|\/?\*).*$/gm, '');
    for (const [callee, files] of Object.entries(found)) {
      // 除了它自己的定义，名字出现在哪都算（换个名字引进来、当参数递出去的也躲不过）；引进来的那一行不另算。
      const count = code.replace(/^import [^;]*;/gm, (line) => (new RegExp(`\\b${callee} as\\b`).test(line) ? line : '')).replace(new RegExp(`export (const|async function) ${callee}\\b`), '').match(new RegExp(`(?<![\\w$.])${callee}\\b`, 'g'))?.length ?? 0;
      if (count > 0) files[name] = count;
    }
  }
  assert.deepEqual(found, {
    stateAt: {
      'lib/buffer.mjs': 4, // 载入时和磁盘对账三处，恢复到某一版一处（成品的格式在 derived.mjs 里另外重认）
      'lib/carry.mjs': 1, // 接来的记录和文件对不对得上
      'lib/derived.mjs': 1, // whole：进内存之前再过 stood
      'lib/lost.mjs': 1, // 找回时写出文件
      'lib/past.mjs': 1,
    },
    documentAt: {
      'lib/buffer.mjs': 1, // 重交回执：要和当时的哈希对得上
      'lib/past.mjs': 1,
    },
    compactStateAt: { // 大段内容还是引用的那一种：只拿来对账、补记
      'lib/buffer.mjs': 1,
      'lib/carry.mjs': 3,
      'lib/derived.mjs': 2,
      'lib/history.mjs': 1,
      'lib/past.mjs': 1, // 只问是不是老认法的
      'lib/place-history.mjs': 1, // 只问从哪一份快照起
    },
  });
});

/** 记录里那一版是 0.4.0 认的；`parsed()` 数着认了几回原件。 */
async function recorded(t) {
  let parsed = 0;
  const format = { ...threeDFormat, refresh: undefined, stale: undefined, parse: () => ({ documents: structuredClone(OLD), viewOnly: { message: '只能看', saveAs: false } }) };
  const e = await env(t, { 'a.glb': ROBOT }, { format });
  await e.open('a.glb');
  Object.assign(format, { refresh: threeDFormat.refresh, stale: threeDFormat.stale, parse: (bytes) => {
    parsed += 1;
    return threeDFormat.parse(bytes);
  } });
  const id = e.id('a.glb');
  return { e, id, format, parsed: () => parsed, log: () => readHistory(e.state, id, format), raw: () => e.at('a.glb', 1) };
}
const plain = (documents) => Object.fromEntries(documents);

test('老认法的一版照原件重认，和现在打开认的一样；一次调用里原件只解析一遍；记录不动', async (t) => {
  const one = await recorded(t), log = await one.log(), { state } = one.e;
  assert.deepEqual(plain(await pastAt(state, one.id, 1, log)), plain(NOW));
  const history = await placeHistory(state, one.id, log);
  assert.deepEqual(plain(await history.at(1)), plain(NOW));
  await Promise.all(['parts/13', 'model', 'parts/0'].map(async (path) => assert.deepEqual(await pastDocumentAt(state, one.id, 1, path, log), NOW.get(path) ?? null)));
  assert.equal(one.parsed(), 1);
  assert.deepEqual(plain(await one.raw()), plain(OLD));
});

test('头一版之前是空的，不去找原件', async (t) => {
  const one = await recorded(t);
  assert.equal((await pastAt(one.e.state, one.id, 0, await one.log())).size, 0);
  assert.equal(await pastDocumentAt(one.e.state, one.id, 0, 'model', await one.log()), null);
  assert.equal(one.parsed(), 0);
});

test('前面缺了一截、从手上这一版退回去拼出来的，也重认', async (t) => {
  const one = await recorded(t), log = await one.log();
  const [first] = log.versions, entries = [...OLD].map(([path, after], i) => ({ ...first.entries[0], v: 3, b: 'later', i, n: OLD.size, path, before: after, after: NOW.get(path) }));
  // 第 1 版没了，第 2、3 版在：第 2 版只能从第 3 版退回去。
  const broken = { ...log, head: 3, snapshots: [], versions: [{ ...first, v: 2, entries: [{ ...first.entries[0], v: 2, before: null }] }, { ...first, v: 3, entries }] };
  const history = await placeHistory(one.e.state, one.id, broken, { v: 3, documents: NOW });
  assert.deepEqual(plain(await history.at(2)), plain(NOW));
  assert.equal(one.parsed(), 1);
});

test('原件没留着的原样交出去；只是这一次没读成的抛出来，不当成没留着', async (t) => {
  const one = await recorded(t), { state } = one.e, kept = join(state, 'files', one.id, 'matter', OLD.get('model').src);
  one.format.parse = () => { throw Object.assign(new Error('没读成'), { code: 'EMFILE' }); };
  await assert.rejects(pastAt(state, one.id, 1, await one.log()), { code: 'EMFILE' });
  await unlink(kept);
  assert.deepEqual(plain(await pastAt(state, one.id, 1, await one.log())), plain(OLD));
});

test('不老的一版只读要的那一个文档：别的文档引着的大段内容丢了，不连累它；要整版才报读不了', async (t) => {
  const e = await env(t, { 'a.glb': ROBOT });
  await e.open('a.glb');
  const id = e.id('a.glb'), log = await readHistory(e.state, id, threeDFormat), [first] = log.versions;
  const lost = (entry) => (entry.path === 'parts/4' ? { ...entry, after: { ...entry.after, name: new BlobRef('0'.repeat(64)) } } : entry);
  const holed = { ...log, snapshots: [], versions: [{ ...first, entries: first.entries.map(lost) }] };
  assert.deepEqual(await pastDocumentAt(e.state, id, 1, 'model', holed), NOW.get('model'));
  await assert.rejects(pastDocumentAt(e.state, id, 1, 'parts/4', holed), { code: 'bad_file' });
  await assert.rejects(pastAt(e.state, id, 1, holed), { code: 'bad_file' });
});

test('不老的、没有老认法这回事的，原件碰都不碰', async (t) => {
  const e = await env(t, { 'a.glb': ROBOT });
  await e.open('a.glb');
  const id = e.id('a.glb'), never = () => assert.fail('不该读原件');
  const unread = { ...threeDFormat, parse: never };
  // 最后一种只在载入时换（音乐：认的时候还靠着旁边的录音），从前的一版照记录里的交。
  for (const format of [{ ...unread, refresh: never }, { ...unread, baseOf: never, stale: undefined, refresh: undefined }, { ...unread, baseOf: never, stale: undefined, refresh: never }]) {
    const log = await readHistory(e.state, id, format);
    assert.deepEqual(plain(await pastAt(e.state, id, 1, log)), plain(NOW));
    assert.deepEqual(await pastDocumentAt(e.state, id, 1, 'model', log), NOW.get('model'));
  }
});

test('音乐从前的一版照记录里的交，几百兆的原件不整份读', async (t) => {
  const parse = (source, options) => {
    assert.ok(!Buffer.isBuffer(source), '原件整份读进来了');
    return musicFormat.parse(source, options);
  };
  const format = { ...musicFormat, parse }, e = await env(t, { 'a.wav': wav() }, { format });
  await e.open('a.wav');
  const id = e.id('a.wav'), log = await readHistory(e.state, id, format), raw = await e.at('a.wav', 1);
  assert.ok(raw.size > 1);
  assert.deepEqual(plain(await pastAt(e.state, id, 1, log)), plain(raw));
  assert.deepEqual(await pastDocumentAt(e.state, id, 1, 'timeline', log), raw.get('timeline'));
  assert.deepEqual(plain(await shownAt(e.state, id, 1)), plain(raw));
});
