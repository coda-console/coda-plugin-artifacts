// 音乐和缓冲层、放音那几处的接头：真模块、真工程、真路由。
// 工程旁边的录音经缓冲层给的 beside 找；页面经 /made 要声音，按块取。
import assert from 'node:assert/strict';
import { mkdir, rm, symlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { test } from 'node:test';
import { besideOf } from '../plugin/lib/files.mjs';
import { musicFormat } from '../plugin/lib/formats/music.mjs';
import { readAt } from '../plugin/lib/place.mjs';
import { audio, clip, daw, lane, project, sha, track, warps, wav } from './fixtures/music/make.mjs';
import { env } from './support/three-d-env.mjs';

const LOOP = wav({ frames: 44100 * 2, hz: 220 }); // 2 秒
const pcm = LOOP.subarray(LOOP.indexOf('data') + 8);
/** 一个工程，每段外链录音各占一条轨。 */
const song = (paths) => daw(project({
  tracks: paths.map((_, i) => track({ id: `t${i}` })).join(''),
  lanes: paths.map((path, i) => lane(`t${i}`, clip({ time: 0, duration: 4 }, warps(audio(path, 2, { external: true }), [[0, 0], [4, 2]])))).join(''),
}));

/** 一个目录里摆好工程和它旁边的东西：`at` 是放工程的那个根。回 { path（对外叫什么）, dir（工程所在的目录）, id }。 */
async function place(e, { uploads = false }, paths) {
  const root = uploads ? e.uploads : e.checkout, dir = join(root, 'song');
  await mkdir(join(dir, 'takes'), { recursive: true });
  await writeFile(join(dir, 'takes/in.wav'), LOOP);
  await writeFile(join(dir, '曲.dawproject'), song(paths));
  const path = uploads ? join(dir, '曲.dawproject') : 'song/曲.dawproject';
  const { id } = await e.open(path);
  return { path, dir, id };
}
const made = async (e, id, body) => {
  const res = await e.ask('POST', `/files/${id}/made`, body);
  return { status: res.status, ...await res.json() };
};
const piece = async (e, id, key, at, size) => {
  const res = await e.ask('GET', `/files/${id}/matter/${key}?at=${at}&size=${size}`);
  assert.equal(res.status, 200);
  return Buffer.from(await res.arrayBuffer());
};
const documentsOf = async (e, id) => Object.fromEntries((await e.buffer.snapshot(id)).documents.map((doc) => [doc.path, doc.data]));
const start = async (t, { files = {}, ...options } = {}) => env(t, files, { format: musicFormat, ...options });

for (const uploads of [false, true]) {
  const where = uploads ? '上传目录' : '工作目录';
  test(`${where}里的工程：旁边的录音有名有长度；外面的、没有的、链接指到外面的各说各的`, async (t) => {
    const e = await start(t, { uploads });
    const root = uploads ? e.uploads : e.checkout, outer = join(root, '..');
    await writeFile(join(outer, 'secret.wav'), LOOP);
    await mkdir(join(root, 'song/takes'), { recursive: true });
    await symlink(join(outer, 'secret.wav'), join(root, 'song/takes/link.wav'));
    const paths = ['takes/in.wav', '../../secret.wav', 'takes/none.wav', 'takes/link.wav', join(outer, 'secret.wav'), '../../nowhere.wav', join(root, 'song/takes/in.wav')];
    const { path, id } = await place(e, { uploads }, paths);
    const { timeline, ...documents } = await documentsOf(e, id);
    // 助手读得到名字和长度。
    const first = (await e.call('read', { file: path, ids: [`${path}@1#tracks/t0`] })).clips[0];
    assert.deepEqual([first.media, first.now, first.lacks], ['in.wav', [0, 4], undefined]);
    const said = paths.map((_, i) => (documents[`tracks/t${i}`].clips[0].lacks ?? []).join().match(/工作目录外面|不见了/)?.[0]);
    // 根外面没有的（nowhere）和有的一样说：外面有什么不让问出来。
    assert.deepEqual(said, [undefined, '工作目录外面', '不见了', '工作目录外面', '工作目录外面', '工作目录外面', undefined]);
    assert.deepEqual([timeline.media[sha(LOOP)].seconds, timeline.media[sha(LOOP)].in], [2, 'outside']);
  });

  test(`${where}里的工程：/made 转得出旁边那段录音，按块取回来一个样本不差；换过了、删了照实说`, async (t) => {
    const e = await start(t, { uploads });
    const { dir, id } = await place(e, { uploads }, ['takes/in.wav']);
    const key = sha(LOOP);
    const got = await made(e, id, { do: 'sound', media: key });
    assert.deepEqual([got.status, got.rate, got.channels, got.frames, got.problem], [200, 44100, 1, 88200, undefined]);
    const first = await piece(e, id, got.key, got.from, 4096);
    assert.ok(first.equals(pcm.subarray(0, 4096)));
    const last = await piece(e, id, got.key, got.size - 100, 4096);
    assert.ok(last.equals(pcm.subarray(pcm.length - 100)));
    assert.equal((await piece(e, id, got.peaks, 0, 4)).length, 4);
    // 做好的照内容认：原来那个文件换了，还放原来这一段。清掉以后再要，说换过了。
    await writeFile(join(dir, 'takes/in.wav'), wav({ frames: 44100 * 2, hz: 330 }));
    assert.equal((await made(e, id, { do: 'sound', media: key })).key, got.key);
    await rm(e.matter.made(id).dir, { recursive: true });
    assert.deepEqual([(await made(e, id, { do: 'sound', media: key })).problem], ['changed']);
    await rm(join(dir, 'takes/in.wav'));
    assert.deepEqual([(await made(e, id, { do: 'sound', media: key })).problem], ['missing']);
  });
}

test('认的时候没读到的，/made 答 missing；别的做法、别的写法不认', async (t) => {
  const e = await start(t);
  const { id } = await place(e, {}, ['takes/none.wav']);
  const { timeline } = await documentsOf(e, id);
  const [key] = Object.keys(timeline.media);
  assert.equal((await made(e, id, { do: 'sound', media: key })).problem, 'missing');
  for (const body of [{ do: 'text' }, {}, { do: 'sound' }, { do: 'sound', media: 7 }]) {
    const got = await made(e, id, body);
    assert.deepEqual([got.status, got.error.code], [400, 'invalid'], JSON.stringify(body));
  }
});

test('打开时缺的录音后来放回来了：再载入就有名有长度、要得到声音，不算一版；原来读到的后来删了，仍记着它是哪一段', async (t) => {
  const e = await start(t);
  const { path, dir, id } = await place(e, {}, ['takes/none.wav', 'takes/in.wav']);
  const versions = async () => (await e.call('versions', { file: path })).versions.length;
  const before = await versions();
  assert.match((await documentsOf(e, id))['tracks/t0'].clips[0].lacks.join(), /不见了/);
  await writeFile(join(dir, 'takes/none.wav'), wav({ frames: 44100 * 2, hz: 330 }));
  await rm(join(dir, 'takes/in.wav'));
  await e.restart();
  const again = (await e.open(path)).id, { timeline, ...documents } = await documentsOf(e, again);
  const [back, kept] = ['t0', 't1'].map((key) => documents[`tracks/${key}`].clips[0]);
  assert.deepEqual([back.lacks, timeline.media[back.media].in, timeline.media[back.media].seconds], [undefined, 'outside', 2]);
  assert.deepEqual([kept.media, kept.lacks], [sha(LOOP), undefined]);
  assert.equal((await made(e, again, { do: 'sound', media: back.media })).frames, 88200);
  assert.equal(await versions(), before);
});

test('旁边的录音换了内容：再载入时照眼前的认，长短、放得出的都是新的，不算一版；指着那一段说的话还在原处', async (t) => {
  const e = await start(t);
  const { path, dir, id } = await place(e, {}, ['takes/in.wav']), take = join(dir, 'takes/in.wav');
  const note = musicFormat.readPlace([readAt(`${path}@1#clips/t0-1`, [path])], new Map(Object.entries(await documentsOf(e, id))));
  const { id: thread } = await e.comments.create(id, { ...note, text: '这一段' });
  /** 换上 `bytes` 再载入：那个片段和它的录音现在什么样。 */
  const reopened = async (bytes) => {
    if (bytes) await writeFile(take, bytes);
    await e.restart();
    await e.open(path);
    const { timeline, 'tracks/t0': { clips: [clip] } } = await documentsOf(e, id), { location } = await e.comments.thread(id, thread);
    assert.deepEqual([(await e.call('versions', { file: path })).versions.length, location], [1, note.location]);
    assert.deepEqual(Object.keys(timeline.media), [clip.media]);
    return { media: clip.media, lacks: clip.lacks, seconds: timeline.media[clip.media].seconds, sound: await made(e, id, { do: 'sound', media: clip.media }) };
  };
  const other = wav({ frames: 44100 * 2, hz: 330 }), brief = wav({ frames: 44100, hz: 330 }), junk = Buffer.from('这不是录音');
  const now = await reopened(other);
  assert.deepEqual([now.media, now.lacks, now.seconds, now.sound.frames], [sha(other), undefined, 2, 88200]);
  const less = await reopened(brief);
  assert.deepEqual([less.media, less.lacks, less.seconds, less.sound.frames], [sha(brief), ['录音比这一段短'], 1, 44100]);
  const back = await reopened(LOOP);
  assert.deepEqual([back.media, back.lacks, back.seconds, back.sound.frames], [sha(LOOP), undefined, 2, 88200]);
  // 换成认不出的：也照眼前的，说认不出。没了的才仍指着原来那一段。
  const bad = await reopened(junk);
  assert.deepEqual([bad.media, bad.lacks, bad.sound.problem], [sha(junk), ['认不出是什么录音'], 'undecodable']);
  await reopened(LOOP);
  await rm(take);
  const gone = await reopened();
  assert.deepEqual([gone.media, gone.lacks, gone.seconds], [sha(LOOP), undefined, 2]);
});

test('正在转的时候 busy 是真的，转完是假的：清 made/ 之前问得到', async (t) => {
  const e = await start(t);
  const { dir, id } = await place(e, {}, ['takes/in.wav']);
  const documents = new Map((await e.buffer.snapshot(id)).documents.map((doc) => [doc.path, doc.data]));
  const store = e.matter.made(id), seen = [];
  const got = await musicFormat.made({ do: 'sound', media: sha(LOOP) }, documents, {
    store, beside: besideOf({ checkout: dir, path: '曲.dawproject' }),
    from: (src, run) => { seen.push(musicFormat.busy(store)); return run(() => join(dir, '曲.dawproject')); },
  });
  assert.equal(got.frames, 88200);
  assert.deepEqual([seen, musicFormat.busy(store)], [[true], false]);
});

test('录音是文件夹、路径写得不成样子：当没有，不抛', async (t) => {
  const e = await start(t);
  const dir = join(e.checkout, 'a');
  await mkdir(join(dir, 'takes'), { recursive: true });
  const beside = besideOf({ checkout: e.checkout, path: 'a/曲.dawproject' });
  for (const path of ['takes', '.', '..', 'takes/\0', 'x'.repeat(5000)]) assert.deepEqual(await beside(path), { lack: 'missing' }, path.slice(0, 20));
  assert.deepEqual(await beside('../..'), { lack: 'outside' });
  await writeFile(join(dir, 'takes/in.wav'), LOOP);
  assert.deepEqual(await beside('takes/in.wav'), { path: join(e.checkout, 'a/takes/in.wav'), size: LOOP.length });
  // 登记时的那个根现在是个链接（目录被换过了）：里面有什么都当外面。
  const swapped = join(e.checkout, '..', 'swapped');
  await symlink(e.checkout, swapped);
  assert.deepEqual(await besideOf({ checkout: swapped, path: 'a/曲.dawproject' })('takes/in.wav'), { lack: 'outside' });
});

/** 录音里头那些样本。 */
const inside = (bytes) => bytes.subarray(bytes.indexOf('data') + 8);
/** `/made` 回的那一段，整份取回来。 */
const whole = (e, id, got) => piece(e, id, got.key, got.from, got.frames * got.channels * 2);

for (const [name, wrap] of [['单条录音', (bytes) => bytes], ['.dawproject 里头带的录音', (bytes) => daw(project({ tracks: track({ id: 'a' }), lanes: lane('a', clip({ time: 0, duration: 4 }, audio('a.wav', 2, { rate: bytes.readUInt32LE(24) }))) }), { 'a.wav': bytes })]]) {
  test(`${name}在外面换过、采样率也换了：带着版本号要的是那一版的，不带的是现在的；原件清掉了说清掉了，没有这一版照实说`, async (t) => {
    const first = wav({ frames: 44100, hz: 220 }), second = wav({ frames: 48000, hz: 330, rate: 48000 }), third = wav({ frames: 48000, hz: 440, rate: 48000 });
    const path = name === '单条录音' ? '哼.wav' : '曲.dawproject';
    const e = await start(t, { files: { [path]: wrap(first) } });
    const { id } = await e.open(path), src = (await documentsOf(e, id)).timeline.src;
    await e.replace(path, wrap(second));
    const ask = (bytes, version) => made(e, id, { do: 'sound', media: sha(bytes), ...(version === undefined ? {} : { version }) });
    const old = await ask(first, 1);
    assert.deepEqual([old.status, old.problem, old.rate, old.frames], [200, undefined, 44100, 44100]);
    assert.ok((await whole(e, id, old)).equals(inside(first)));
    const now = await ask(second);
    assert.deepEqual([now.status, now.problem, now.rate, now.frames], [200, undefined, 48000, 48000]);
    assert.ok((await whole(e, id, now)).equals(inside(second)));
    // 不带版本号的只照现在这份找；两头各认各的。
    assert.deepEqual([(await ask(first)).problem, (await ask(second, 1)).problem], ['missing', 'missing']);
    for (const none of [9, 0, '1', null]) {
      const got = await ask(first, none);
      assert.deepEqual([got.status, got.error?.code], [404, 'not_found'], String(none));
    }
    const copy = await e.ask('POST', `/files/${id}/save-as`, { version: 1 });
    assert.deepEqual([copy.status, (await copy.json()).error.code], [400, 'invalid']);
    // 再换一回，头一版的原件清掉了。做好的那份还在就照样给；清了以后说没留着。
    await e.replace(path, wrap(third));
    assert.equal(await e.matter.hold(id, src), null);
    assert.equal((await ask(first, 1)).key, old.key);
    await rm(e.matter.made(id).dir, { recursive: true });
    const gone = await ask(first, 1);
    assert.deepEqual([gone.status, gone.problem, gone.say], [200, 'missing', musicFormat.originals.gone]);
    assert.ok((await whole(e, id, await ask(second, 2))).equals(inside(second)));
  });
}
