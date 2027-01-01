// 单条录音：三种文件时长都和转好的帧数一样；改了扩展名的、截断的拒掉；没有 afconvert 说清楚；打开工程里指着的一段。
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { AFCONVERT, measure, MEDIA_LIMITS, open, SAY, wavInfo } from '../plugin/lib/music/media.mjs';
import { index, read } from '../plugin/lib/music/read.mjs';
import { besideIn } from './support/music-beside.mjs';
import { daw, room, sha, TONE, wav } from './fixtures/music/make.mjs';

const here = room();
after(() => here.done());

const committed = (name) => readFileSync(fileURLToPath(new URL(`./fixtures/music/${name}`, import.meta.url)));
const FILES = { wav: wav(TONE), mp3: committed('tone.mp3'), m4a: committed('tone.m4a') };
const converts = existsSync(AFCONVERT);
const NONE = join(here.dir, 'no-such-afconvert');

const opened = async (bytes, ext, options) => read(here.put(bytes, `rec-${sha(bytes).slice(0, 12)}`), ext, options);
const framesOf = (out) => Object.values(out.documents.get('timeline').media)[0].frames;
const says = async (bytes, ext, what, options) => {
  const out = await opened(bytes, ext, options);
  assert.match(out.problem ?? '（打开了）', what);
  assert.equal(out.documents.size, 0);
};
/** 不经我们的代码，自己转、自己数帧。 */
function independent(bytes, ext) {
  const input = here.put(bytes, `ind.${ext}`).path;
  const output = join(here.dir, `ind-${ext}.wav`);
  execFileSync(AFCONVERT, ['-f', 'WAVE', '-d', 'LEI16', input, output]);
  const out = readFileSync(output);
  let at = 12;
  while (out.toString('latin1', at, at + 4) !== 'data') at += 8 + out.readUInt32LE(at + 4);
  return out.readUInt32LE(at + 4) / (2 * TONE.channels);
}

test('.wav 一条轨一个片段，按秒；不经 afconvert', async () => {
  const out = await opened(FILES.wav, 'wav', { afconvert: NONE });
  assert.equal(out.problem, undefined);
  const hash = sha(FILES.wav);
  assert.deepEqual(out.documents.get('timeline'), {
    src: hash, by: 1, unit: 's', length: 0.680272, tempo: [], meter: [], marks: [],
    media: { [hash]: { in: 'self', size: FILES.wav.length, seconds: 0.680272, rate: 44100, channels: 1, frames: 30000 } },
    order: ['t1'],
  });
  assert.deepEqual(index(out.documents), {
    src: hash, unit: 's', length: 0.680272, tempo: [], tracks: [{ key: 't1', name: '' }],
    clips: [{ key: 't1-1', track: 't1', at: [0, 0.680272], media: hash, in: 0, out: 30000 / 44100 }],
  });
});

test('同一首歌的三种文件，时长都和转好的帧数一样；认两遍字节一样', { skip: !converts && '没有 afconvert' }, async () => {
  for (const [ext, bytes] of [...Object.entries(FILES), ['mp3', committed('tone-bare.mp3')]]) {
    const first = await opened(bytes, ext);
    assert.equal(first.problem, undefined, ext);
    const frames = independent(bytes, ext);
    assert.equal(framesOf(first), frames, ext);
    assert.equal(first.documents.get('timeline').length, Math.round((frames / TONE.rate) * 1e6) / 1e6, ext);
    assert.equal(JSON.stringify([...(await opened(bytes, ext)).documents]), JSON.stringify([...first.documents]), ext);
  }
  // 写了总帧数的 mp3、m4a 和原来一帧不差；没写的头尾多出静音，长度照转出来的认。
  assert.deepEqual([FILES.wav, FILES.mp3, FILES.m4a].map((b, i) => independent(b, ['wav', 'mp3', 'm4a'][i])), [30000, 30000, 30000]);
  assert.ok(independent(committed('tone-bare.mp3'), 'mp3') > 30000);
});

test('没有 afconvert：.mp3、.m4a 打不开，说清楚；不是 PCM 的 .wav 也一样', async () => {
  for (const ext of ['mp3', 'm4a']) await says(FILES[ext], ext, /没有 afconvert.*\.wav 能打开/, { afconvert: NONE });
  await says(wav({ tag: 6, bits: 8 }), 'wav', /没有 afconvert.*这种写法的 \.wav/, { afconvert: NONE });
});

test('改了扩展名的不收', async () => {
  for (const [real, bytes] of Object.entries(FILES)) {
    for (const ext of ['wav', 'mp3', 'm4a']) if (ext !== real) await says(bytes, ext, new RegExp(`扩展名是 \\.${ext}，内容却是 \\.${real}`), { afconvert: NONE });
  }
  await says(daw('<Project/>'), 'mp3', /内容不是 \.mp3/);
  await says(Buffer.from('这不是录音'), 'wav', /内容不是 \.wav/);
  await says(Buffer.alloc(0), 'm4a', /内容不是/);
  await says(FILES.wav, 'aiff', /认不得 \.aiff/);
});

test('截断的录音不收', async () => {
  const none = { afconvert: NONE };
  for (const length of [12, 30, 44, 100, FILES.wav.length - 1]) await says(FILES.wav.subarray(0, length), 'wav', /没写完/, none);
  // 边录边写、长度还留着 0 的。
  const open = Buffer.from(FILES.wav);
  open.writeUInt32LE(0, open.indexOf('data') + 4);
  await says(open, 'wav', /没写完/, none);
  for (const length of [200, FILES.mp3.length >> 1, FILES.mp3.length - 100]) await says(FILES.mp3.subarray(0, length), 'mp3', /没写完/, none);
  for (const length of [20, 100, FILES.m4a.length >> 1, FILES.m4a.length - 1]) await says(FILES.m4a.subarray(0, length), 'm4a', /没写完/, none);
  // 正好断在一个盒子后面：没有 moov。
  await says(FILES.m4a.subarray(0, FILES.m4a.readUInt32BE(0)), 'm4a', /没写完/, none);
});

test('mp3 后面接了别的标签、前面带 ID3 的不算没写完', { skip: !converts && '没有 afconvert' }, async () => {
  const id3 = Buffer.concat([Buffer.from('ID3\u0004\u0000\u0000\u0000\u0000\u0000\u0020', 'latin1'), Buffer.alloc(32), FILES.mp3]);
  const tail = Buffer.concat([FILES.mp3, Buffer.from('TAG'), Buffer.alloc(125)]);
  for (const bytes of [id3, tail]) assert.equal((await opened(bytes, 'mp3')).problem, undefined);
});

test('空的、坏的、超长的', { skip: !converts && '没有 afconvert' }, async () => {
  await says(wav({ frames: 0 }), 'wav', /没有声音/);
  const junk = Buffer.concat([Buffer.from([0, 0, 0, 20]), Buffer.from('ftypM4A \u0000\u0000\u0000\u0000isom'), Buffer.from([0, 0, 0, 8]), Buffer.from('moov')]);
  await says(junk, 'm4a', /解不开/);
  await says(FILES.mp3, 'mp3', /太长/, { limits: { ...MEDIA_LIMITS, wav: 1000 } });
});

test('超过 500 MB 的，读都不读', async () => {
  const untouchable = () => {
    throw new Error('不该读');
  };
  for (const ext of ['wav', 'dawproject']) {
    const out = await read({ path: '/nowhere', hash: '', size: 600 * 1024 * 1024, read: untouchable }, ext);
    assert.equal(out.problem, '文件超过 500 MB');
  }
});

test('data 前面垫着别的块、多声道、24 位的 .wav 照样数得对', () => {
  const info = wavInfo(here.put(wav({ frames: 100, channels: 2, junk: 4053 })));
  assert.deepEqual([info.frames, info.channels, info.from], [100, 2, 12 + 24 + 8 + 4054 + 8]);
  assert.equal(wavInfo(here.put(wav({ frames: 7, bits: 24 }))).frames, 7);
});

test('转码卡住的到点停掉；不要了能中止，临时文件不留', { skip: process.platform === 'win32' }, async () => {
  const stuck = join(here.dir, 'stuck.sh');
  writeFileSync(stuck, '#!/bin/sh\nexec sleep 60\n');
  chmodSync(stuck, 0o755);
  const tmp = join(here.dir, 'tmp');
  mkdirSync(tmp);
  const source = here.put(FILES.mp3);
  const slow = await measure(source, 'mp3', { tmp, afconvert: stuck, limits: { ...MEDIA_LIMITS, time: 300 } });
  assert.equal(slow.say, SAY.undecodable);
  await assert.rejects(measure(source, 'mp3', { tmp, afconvert: stuck, signal: AbortSignal.timeout(100) }));
  assert.deepEqual(readdirSync(tmp), []);
});

test('打开工程里指着的一段：自己、包里、外面；换了的、丢了的', async () => {
  const LOOP = wav({ frames: 100 });
  const hash = sha(LOOP);
  const project = here.put(daw('<Project/>', { 'audio/a.wav': LOOP }));
  const into = join(here.dir, 'into');
  mkdirSync(into);
  const pack = await open({ source: project, media: { in: 'pack', path: 'audio/a.wav' }, into }, hash);
  assert.equal(pack.hash, hash);
  assert.ok(readFileSync(pack.path).equals(LOOP));
  assert.ok(Buffer.from(pack.read(0, 4)).equals(LOOP.subarray(0, 4)));
  assert.equal((await open({ source: project, media: { in: 'pack', path: 'audio/a.wav' }, into }, 'f'.repeat(64))).problem, 'changed');
  assert.equal((await open({ source: project, media: { in: 'pack', path: 'audio/b.wav' }, into }, hash)).problem, 'missing');
  assert.equal((await open({ source: here.put(Buffer.from('坏的')), media: { in: 'pack', path: 'audio/a.wav' }, into }, hash)).problem, 'undecodable');
  assert.deepEqual(readdirSync(into), [hash]);

  const single = here.put(LOOP);
  assert.equal(await open({ source: single, media: { in: 'self' } }, hash), single);
  assert.equal((await open({ source: single, media: { in: 'self' } }, '0')).problem, 'changed');

  writeFileSync(join(here.dir, 'out.wav'), LOOP);
  const ref = { source: project, media: { in: 'outside', path: 'out.wav' }, beside: besideIn(here.dir) };
  assert.equal((await open(ref, hash)).size, LOOP.length);
  assert.equal((await open(ref, '0')).problem, 'changed');
  assert.equal((await open({ ...ref, beside: besideIn(into) }, hash)).problem, 'missing');
  assert.equal((await open({ ...ref, media: { in: 'outside', path: 'gone.wav' } }, hash)).problem, 'missing');
});

test('同一段录音同时打开两次，两次都成', async () => {
  const big = Buffer.concat([wav({ frames: 10 }), Buffer.alloc(4 << 20)]);
  const project = here.put(daw('<Project/>', { 'audio/a.wav': big }));
  const into = join(here.dir, 'twice');
  mkdirSync(into);
  const ref = { source: project, media: { in: 'pack', path: 'audio/a.wav' }, into };
  const both = await Promise.all([open(ref, sha(big)), open(ref, sha(big))]);
  assert.deepEqual(both.map((one) => one.problem ?? one.size), [big.length, big.length]);
  assert.deepEqual(readdirSync(into), [sha(big)]);
});

test('没读到的那一项交给 open：回 missing，不去解包', async () => {
  // 太大没读的录音，包里其实有这一条。
  const pack = here.put(daw('<Project/>', { 'audio/big.wav': wav({ frames: 10 }) }));
  const out = await open({ source: pack, media: { in: 'unread', path: 'audio/big.wav' }, into: here.dir }, 'unread:p:audio/big.wav');
  assert.equal(out.problem, 'missing');
});
