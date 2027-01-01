// 一段录音转成页面放得了的：采样率对得上的直接用，别的转；声音从哪起、有多长、波形；放不了的说清楚。
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { shelfAt } from '../plugin/lib/matter.mjs';
import { AFCONVERT } from '../plugin/lib/music/media.mjs';
import { read } from '../plugin/lib/music/read.mjs';
import { PEAKS, soundBusy, soundOf } from '../plugin/lib/music/sound.mjs';
import { audio, clip, daw, lane, project, room, sha, track, wav } from './fixtures/music/make.mjs';
import { besideIn } from './support/music-beside.mjs';
import { random } from './support/random.mjs';

const here = room();
after(() => here.done());
const tmp = join(here.dir, 'tmp');
mkdirSync(tmp);
const committed = (name) => readFileSync(fileURLToPath(new URL(`./fixtures/music/${name}`, import.meta.url)));
const NONE = join(here.dir, 'no-such-afconvert');
const skip = !existsSync(AFCONVERT) && '这台机器上没有 afconvert';

let count = 0;
/** 一份音乐打开以后，要它里面的录音。 */
async function opened(bytes, ext, { beside } = {}) {
  const source = here.put(bytes, `in-${count += 1}.${ext}`), { documents, problem } = await read(source, ext, { beside });
  assert.equal(problem, undefined);
  const store = shelfAt(join(here.dir, `made-${count}`)), { media } = documents.get('timeline');
  const hand = { store, beside, asked: 0, from: async (src, run) => { hand.asked += 1; assert.equal(src, source.hash); return run(() => source.path); } };
  return { documents, media: Object.keys(media), store, hand, ask: (key, options) => soundOf(documents, key, hand, { tmp, ...options }) };
}
/** 做好的那份：声音从 `from` 起，逐个读出来。 */
function samples(store, { key, size, from, channels, frames }) {
  const bytes = readFileSync(store.path(key));
  assert.equal(bytes.length, size);
  assert.equal(from + frames * channels * 2 <= size, true);
  return Array.from({ length: frames * channels }, (_, i) => bytes.readInt16LE(from + i * 2));
}
const shape = (store, { peaks }) => { const bytes = readFileSync(store.path(peaks)); return Array.from({ length: bytes.length / 4 }, (_, i) => [bytes.readInt16LE(i * 4), bytes.readInt16LE(i * 4 + 2)]); };
const pcm = (bytes, { bits }) => { const at = bytes.indexOf('data') + 8, step = bits / 8; return Array.from({ length: (bytes.length - at) / step }, (_, i) => bytes.readIntLE(at + i * step, step)); };
/** 波形照样本重数一遍。 */
function peaksOf(all, { rate, channels, frames }) {
  const out = [];
  for (let n = 0; n < frames; n += 1) {
    const slot = Math.floor((n * PEAKS) / rate), mine = all.slice(n * channels, (n + 1) * channels);
    out[slot] = [Math.min(...mine, ...(out[slot] ?? [])), Math.max(...mine, ...(out[slot] ?? []))];
  }
  return out;
}

test('16 位、采样率对得上的 WAV：一个样本都不变，不经 afconvert；波形 10 毫秒一对', async () => {
  for (const given of [{ frames: 44_100, channels: 2, junk: 4053 }, { frames: 5001, rate: 22_050 }]) {
    const { rate = 44_100, channels = 1, frames } = given, bytes = wav(given), next = random(frames), data = bytes.indexOf('data') + 8;
    for (let at = data; at < bytes.length; at += 2) bytes.writeInt16LE(next.int(40_000) - 20_000, at);
    // 每一格头一帧最高、一格比一格高：格子的界差一帧，波形就不一样。
    for (let slot = 0, n = 0; n < frames; slot += 1, n = Math.ceil((slot * rate) / PEAKS)) bytes.writeInt16LE(25_000 + slot, data + n * channels * 2);
    const one = await opened(bytes, 'wav'), got = await one.ask(one.media[0], { afconvert: NONE });
    assert.deepEqual({ rate: got.rate, channels: got.channels, frames: got.frames }, { rate, channels, frames });
    const all = samples(one.store, got);
    assert.equal(all.join(), pcm(bytes, { bits: 16 }).join());
    assert.deepEqual(shape(one.store, got), peaksOf(all, got));
  }
});

test('24 位、浮点的 WAV 自己换成 16 位，也不经 afconvert', async () => {
  const fine = wav({ frames: 3000, bits: 24 });
  for (let i = 0; i < 3000; i += 1) fine.writeIntLE(((i * 7_654_321) % 16_777_216) - 8_388_608, fine.length - 9000 + i * 3, 3);
  const one = await opened(fine, 'wav'), got = await one.ask(one.media[0], { afconvert: NONE });
  assert.equal(samples(one.store, got).join(), pcm(fine, { bits: 24 }).map((x) => Math.min(32_767, Math.round(x / 256))).join());
  const loud = wav({ frames: 4, bits: 32, tag: 3 });
  [0.5, -1, 1.5, -2].forEach((x, i) => loud.writeFloatLE(x, loud.length - 16 + i * 4));
  const two = await opened(loud, 'wav');
  assert.deepEqual(samples(two.store, await two.ask(two.media[0], { afconvert: NONE })), [16_384, -32_768, 32_767, -32_768]);
});

test('mp3、m4a：转出来的长度和认的时候数的一样，声音从哪起找得准', { skip }, async () => {
  for (const ext of ['mp3', 'm4a']) {
    const one = await opened(committed(`tone.${ext}`), ext), got = await one.ask(one.media[0]);
    const { frames, rate, channels } = one.documents.get('timeline').media[one.media[0]];
    assert.deepEqual([got.frames, got.rate, got.channels], [frames, rate, channels]);
    const all = samples(one.store, got);
    assert.ok(Math.max(...all) > 1000 && Math.max(...all) < 32_767, '是声音，不是文件头');
    assert.deepEqual(shape(one.store, got), peaksOf(all, got));
  }
});

test('换采样率不挪位置：一下一下的响声，换完还在原来那一刻', { skip }, async () => {
  const clicks = wav({ frames: 44_100, hz: 0 }), from = clicks.length - 88_200, when = [0.1, 0.5, 0.9];
  for (const at of when) clicks.writeInt16LE(20_000, from + Math.round(at * 44_100) * 2);
  const files = [{ name: 'a.wav', data: wav({ frames: 48_000, rate: 48_000 }), seconds: 1, rate: 48_000 }, { name: 'b.wav', data: clicks, seconds: 1 }];
  const one = await opened(song(files), 'dawproject'), all = samples(one.store, await one.ask(sha(clicks)));
  for (const at of when) {
    const near = all.slice((at - 0.05) * 48_000, (at + 0.05) * 48_000), top = near.indexOf(Math.max(...near)) + (at - 0.05) * 48_000;
    assert.ok(Math.abs(top - at * 48_000) <= 1, `${at} 秒那一下在第 ${top} 帧`);
  }
});

const song = (files) => daw(project({
  tracks: files.map((_, i) => track({ id: `t${i}` })).join(''),
  lanes: files.map(({ name, seconds, rate, external }, i) => lane(`t${i}`, clip({ time: 0, duration: 1 }, audio(name, seconds, { rate, external })))).join(''),
}), Object.fromEntries(files.filter(({ data }) => data).map(({ name, data }) => [name, data])));

test('一份工程里采样率不一样：都转成用得最多的那个；长短不变', { skip }, async () => {
  const files = [{ name: 'audio/a.wav', data: wav({ frames: 48_000, rate: 48_000, hz: 300 }), seconds: 1, rate: 48_000 }, { name: 'audio/b.wav', data: wav({ frames: 48_000, rate: 48_000, hz: 200 }), seconds: 1, rate: 48_000 }, { name: 'audio/c.wav', data: wav({ frames: 44_100, hz: 441 }), seconds: 1 }];
  const one = await opened(song(files), 'dawproject');
  for (const { data } of files) {
    const got = await one.ask(sha(data));
    assert.deepEqual([got.rate, got.channels], [48_000, 1]);
    assert.ok(Math.abs(got.frames - 48_000) <= 1, `${got.frames} 帧`);
  }
});

test('没有 afconvert：只放得了采样率对得上的 WAV，别的说清楚', async () => {
  const [a, b, c] = [wav({ frames: 4800, rate: 48_000, hz: 300 }), wav({ frames: 4800, rate: 48_000, hz: 200 }), wav({ frames: 4410 })];
  const one = await opened(song([{ name: 'a.wav', data: a, seconds: 0.1, rate: 48_000 }, { name: 'b.wav', data: b, seconds: 0.1, rate: 48_000 }, { name: 'c.wav', data: c, seconds: 0.1 }]), 'dawproject');
  assert.equal((await one.ask(sha(a), { afconvert: NONE })).frames, 4800);
  const got = await one.ask(sha(c), { afconvert: NONE });
  assert.equal(got.problem, 'undecodable');
  assert.match(got.say, /没有 afconvert.*采样率/);
  assert.equal(readdirSync(tmp).length, 0, '临时的都收走了');
  assert.equal(soundBusy(one.store), false);
});

test('做过的直接给，不再碰原件；清掉了重做一份一样的', async () => {
  const one = await opened(wav({ frames: 3000 }), 'wav'), first = await one.ask(one.media[0]);
  assert.deepEqual(await one.ask(one.media[0]), first);
  assert.equal(one.hand.asked, 1);
  const before = readFileSync(one.store.path(first.key));
  rmSync(one.store.path(first.key));
  assert.deepEqual(await one.ask(one.media[0]), first);
  assert.deepEqual([one.hand.asked, readFileSync(one.store.path(first.key)).equals(before)], [2, true]);
});

test('外链：丢了、换过了、工作区外面，各说各的；不认识的编号当没有', async () => {
  const dir = join(here.dir, 'work');
  mkdirSync(dir);
  const data = wav({ frames: 2000 }), where = join(dir, 'x.wav');
  writeFileSync(where, data);
  const one = await opened(song([{ name: 'x.wav', seconds: 2000 / 44_100, external: true }]), 'dawproject', { beside: besideIn(dir) });
  assert.equal((await one.ask(sha(data))).frames, 2000);
  for (const { key, peaks } of [await one.ask(sha(data))]) for (const name of [key, peaks]) rmSync(one.store.path(name));
  writeFileSync(where, wav({ frames: 2000, hz: 100 }));
  assert.equal((await one.ask(sha(data))).problem, 'changed');
  rmSync(where);
  assert.equal((await one.ask(sha(data))).problem, 'missing');
  delete one.hand.beside;
  writeFileSync(where, data);
  assert.equal((await one.ask(sha(data))).problem, 'missing', '缓冲层没给 beside，一个外链都不读');
  assert.equal((await one.ask('0'.repeat(64))).problem, 'missing');
  await assert.rejects(one.ask(7), { code: 'invalid' });
});

test('做到一半不要了：抛 AbortError，一个文件都不留', async () => {
  const one = await opened(wav({ frames: 400_000 }), 'wav'), stop = new AbortController();
  one.hand.signal = stop.signal;
  const made = one.ask(one.media[0]);
  const end = assert.rejects(made, { name: 'AbortError' });
  while (!existsSync(one.store.dir) || readdirSync(one.store.dir).length === 0) await new Promise((done) => setImmediate(done));
  assert.equal(soundBusy(one.store), true);
  stop.abort();
  await end;
  assert.deepEqual([readdirSync(one.store.dir), readdirSync(tmp), soundBusy(one.store)], [[], [], false]);
});
