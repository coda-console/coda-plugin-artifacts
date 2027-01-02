// 音乐接进协作：真的缓冲层、批注账、版本记录、工具和路由。打得开、指得到、说得了；写一律不收。
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { readFile, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { formatFor, registerFormat } from '../plugin/lib/formats/index.mjs';
import { musicFormat, musicFormatOn } from '../plugin/lib/formats/music.mjs';
import { LISTEN_ONLY } from '../plugin/lib/music/edit.mjs';
import { AFCONVERT } from '../plugin/lib/music/media.mjs';
import { LIMITS } from '../plugin/lib/music/read.mjs';
import { readAt, writeAt } from '../plugin/lib/place.mjs';
import { MAX_FIELD } from '../plugin/lib/places.mjs';
import { audio, clip, daw, lane, project, track, warps, wav } from './fixtures/music/make.mjs';
import { activate, deactivate } from '../plugin/main.mjs';
import { mockCoda, tempDir } from './support/mock-coda.mjs';
import { env } from './support/three-d-env.mjs';

const committed = (name) => readFile(fileURLToPath(new URL(`./fixtures/music/${name}`, import.meta.url)));
const music = (t, files, format = musicFormat) => env(t, files, { format });
const SONG = wav({ frames: 44100 * 20 }); // 20 秒

const LOOP = wav({ frames: 44100 * 2, hz: 220 }); // 2 秒，120 bpm 下 4 拍
const PACK = { 'audio/loop.wav': LOOP };
const straight = warps(audio('audio/loop.wav', 2), [[0, 0], [4, 2]]);
const at = (time, more = {}, inside = straight) => clip({ time, duration: 4, ...more }, inside);
const looped = clip({ time: 8, duration: 12, playStart: 0, loopStart: 0, loopEnd: 4 }, straight);
const BAND = {
  tracks: track({ id: 'drums', name: '鼓' }) + track({ id: 'bass', name: '贝斯' }) + track({ id: 'keys', name: '键盘', type: 'notes' }),
  lanes: lane('drums', at(0) + looped) + lane('bass', at(4) + at(12)) + lane('keys', clip({ time: 0, duration: 4 }, '<Notes id="n1"><Note time="0" duration="1" key="60"/></Notes>')),
};
const band = (more = {}, files = PACK) => daw(project({ ...BAND, ...more }), files);

const opened = async (t, files, path) => {
  const e = await music(t, files);
  await e.open(path);
  return e;
};
const documents = (e, path) => e.documents(path);
const versionOf = async (e, path) => {
  await e.open(path);
  return (await e.call('versions', { file: path })).versions[0].version;
};
/** 一行地址 → 位置。 */
const placeOf = (line, path, docs) => musicFormat.readPlace([readAt(line, [path])], docs).location;
const addressOf = (location, path, v, docs) => {
  const told = musicFormat.tell(location, docs);
  return told.path && writeAt({ file: path, v, path: told.path, blocks: told.blocks });
};
const rejects = (work, code, what) => assert.rejects(work, (error) => {
  assert.equal(error.code, code, error.message);
  assert.match(error.message, what);
  return true;
});

// ---- 打得开 ----

test('read 回目录：整份、每条轨一行整行地址，片段数、音量、认不了的', async (t) => {
  const e = await opened(t, { '曲.dawproject': band() }, '曲.dawproject');
  const got = await e.call('read', { file: '曲.dawproject' });
  assert.equal(got.at, '曲.dawproject@1');
  assert.deepEqual(got.music, { length: 20, unit: 'b', tempo: [[0, 120, 'hold']] });
  assert.deepEqual(got.tracks.map(({ at: line, name, level, mute, clips }) => [line, name, level, mute, clips]), [
    ['曲.dawproject@1#tracks/drums', '鼓', 1, undefined, 2],
    ['曲.dawproject@1#tracks/bass', '贝斯', 1, undefined, 2],
    ['曲.dawproject@1#tracks/keys', '键盘', 1, undefined, 1],
  ]);
  for (const one of got.tracks) assert.match(one.hash, /^[0-9a-f]{64}$/);
  assert.deepEqual([got.problem, got.note], [undefined, undefined]);
});

test('read 给的每一行抄回来都读得回同一处：轨、片段、循环的每一遍、一段里各轨', async (t) => {
  const e = await opened(t, { '曲.dawproject': band() }, '曲.dawproject');
  const read = (ids) => e.call('read', { file: '曲.dawproject', ...(ids ? { ids } : {}) });
  const tracks = await read((await read()).tracks.map((one) => one.at));
  assert.equal(tracks.clips.length, 2 + 2 + 1 + 2); // 鼓的循环分三遍
  assert.deepEqual(tracks.clips.filter((one) => one.pass).map(({ at: line, now, pass }) => [line, now, pass]), [
    ['曲.dawproject@1#clips/drums-2/1', [8, 12], 1],
    ['曲.dawproject@1#clips/drums-2/2', [12, 16], 2],
    ['曲.dawproject@1#clips/drums-2/3', [16, 20], 3],
  ]);
  assert.equal(tracks.clips[0].media, 'loop.wav');
  const within = await read(['曲.dawproject@1#time[4b:12b]']);
  assert.deepEqual(within.within.map((one) => [one.at, one.clips.map((c) => c.now)]), [
    ['曲.dawproject@1#tracks/drums[4b:12b]', [[8, 12]]],
    ['曲.dawproject@1#tracks/bass[4b:12b]', [[4, 8]]],
    ['曲.dawproject@1#tracks/keys[4b:12b]', []],
  ]);
  const docs = await documents(e, '曲.dawproject');
  const lines = [tracks.at, ...[...tracks.tracks, ...tracks.clips, ...within.within].map((one) => one.at)];
  for (const line of lines) {
    const location = placeOf(line, '曲.dawproject', docs);
    const again = addressOf(location, '曲.dawproject', 1, docs);
    assert.ok(again !== undefined, line);
    assert.deepEqual(placeOf(again, '曲.dawproject', docs), location, line);
    // 拿这一行再问 read，答得出来
    assert.ok((await read([line])).music, line);
  }
  // 单给一个片段、一遍、一刻
  assert.deepEqual((await read(['曲.dawproject@1#clips/drums-2/2'])).clips.map((one) => one.now), [[12, 16]]);
  assert.equal((await read(['曲.dawproject@1#clips/bass-1'])).tracks[0].name, '贝斯');
  assert.deepEqual((await read(['曲.dawproject@1#time[5b]'])).within.map((one) => one.clips.length), [0, 1, 0]);
  assert.deepEqual((await read(['曲.dawproject@1#tracks/bass+drums[0b:4b]'])).within.map((one) => one.at), ['曲.dawproject@1#tracks/drums[0b:4b]', '曲.dawproject@1#tracks/bass[0b:4b]']);
  assert.deepEqual((await read(['贝斯'])).tracks.map((one) => one.name), ['贝斯']);
});

test('写错的答 invalid，没有的答 not_found', async (t) => {
  const e = await opened(t, { '曲.dawproject': band() }, '曲.dawproject');
  const read = (id) => e.call('read', { file: '曲.dawproject', ids: [id] });
  for (const id of ['曲.dawproject@1#time[8b:4b]', '曲.dawproject@1#time[八拍]', '曲.dawproject@1#lanes/drums', '曲.dawproject#tracks/drums', '曲.dawproject@7#tracks/drums', 't-0123456789ab:1']) await rejects(read(id), 'invalid', /./);
  for (const id of ['曲.dawproject@1#tracks/flute', '曲.dawproject@1#clips/drums-9', '曲.dawproject@1#time[19b:21b]', '曲.dawproject@1#clips/drums-2/4']) await rejects(read(id), 'not_found', /./);
});

test('两条轨换先后，同一处还是同一处', async (t) => {
  const e = await opened(t, { '曲.dawproject': band() }, '曲.dawproject');
  const docs = await documents(e, '曲.dawproject');
  const turned = new Map(docs).set('timeline', { ...docs.get('timeline'), order: [...docs.get('timeline').order].reverse() });
  for (const line of ['曲.dawproject@1#tracks/drums+bass[4b:8b]', '曲.dawproject@1#time[4b:8b]', '曲.dawproject@1#clips/bass-1']) {
    assert.deepEqual(placeOf(line, '曲.dawproject', turned), placeOf(line, '曲.dawproject', docs), line);
  }
  assert.deepEqual(placeOf('曲.dawproject@1#tracks/bass+drums[4b:8b]', '曲.dawproject', docs), placeOf('曲.dawproject@1#tracks/drums+bass[4b:8b]', '曲.dawproject', docs));
});

test('单条录音圈 12.5 到 18 秒，写成 歌.wav@1#time[12.5s:18s]，又读回同一处', async (t) => {
  const e = await opened(t, { '歌.wav': SONG }, '歌.wav');
  const docs = await documents(e, '歌.wav');
  const location = placeOf('歌.wav@1#time[12.5s:18s]', '歌.wav', docs);
  assert.equal(addressOf(location, '歌.wav', 1, docs), '歌.wav@1#time[12.5s:18s]');
  assert.deepEqual(placeOf(addressOf(location, '歌.wav', 1, docs), '歌.wav', docs), location);
  const got = await e.call('read', { file: '歌.wav' });
  assert.deepEqual([got.music.unit, got.music.length, got.tracks.length, got.tracks[0].clips], ['s', 20, 1, 1]);
  assert.equal((await e.call('read', { file: '歌.wav', ids: [got.tracks[0].at] })).clips[0].media, '歌.wav');
});

test('认不全的照样打得开：整份的、轨上的、片段上的话分得开，十个片段同一句只说一遍', async (t) => {
  const ten = Array.from({ length: 10 }, (_, n) => at(n * 4, { fadeInTime: 1 })).join('');
  const bytes = daw(project({
    tracks: track({ id: 'a' }) + track({ id: 'keys', type: 'notes' }),
    lanes: lane('a', ten) + lane('keys', clip({ time: 0, duration: 4 }, '<Notes id="n1"><Note time="0" duration="1" key="60"/></Notes>')),
    scenes: '<Scenes><Scene id="s1"><Clips><Clip time="0" duration="4"/></Clips></Scene></Scenes>',
  }), PACK);
  const e = await opened(t, { '曲.dawproject': bytes }, '曲.dawproject');
  const got = await e.call('read', { file: '曲.dawproject' });
  assert.match(got.music.lacks.join('\n'), /场景/);
  const [a, keys] = got.tracks;
  assert.deepEqual(a.lacks, ['片段里（10 个）：淡入淡出没有照着放']);
  assert.match(keys.lacks.join('\n'), /音符轨/);
  assert.equal(JSON.stringify(got).split('淡入淡出').length - 1, 1);
  assert.equal(got.sharedLacks, undefined);
  // 列开十个片段也只说一遍，说清是哪几个；单问一个就挂在它自己那一行。
  const listed = await e.call('read', { file: '曲.dawproject', ids: [a.at] });
  assert.deepEqual(listed.clips.map((one) => one.lacks), Array.from({ length: 10 }, () => undefined));
  assert.deepEqual(listed.sharedLacks, [`几个片段都有（${Array.from({ length: 10 }, (_, n) => `a-${n + 1}`).join('、')}）：淡入淡出没有照着放`]);
  const single = await e.call('read', { file: '曲.dawproject', ids: ['曲.dawproject@1#clips/a-3'] });
  assert.deepEqual([single.clips[0].lacks, single.sharedLacks], [['淡入淡出没有照着放'], undefined]);
});

test('十条轨同一句只说一遍，带上是哪几条', async (t) => {
  const names = Array.from({ length: 10 }, (_, n) => `t${n}`);
  const gone = warps(audio('loop.wav', 2, { external: true }), [[0, 0], [4, 2]]);
  const bytes = daw(project({
    tracks: names.map((id) => track({ id })).join('') + track({ id: 'fine' }),
    lanes: names.map((id) => lane(id, at(0, {}, gone))).join('') + lane('fine', at(0)),
  }), PACK);
  const e = await opened(t, { '曲.dawproject': bytes }, '曲.dawproject');
  const got = await e.call('read', { file: '曲.dawproject' });
  assert.equal(JSON.stringify(got).split('录音不见了').length - 1, 1);
  assert.equal(got.sharedLacks.length, 1);
  assert.match(got.sharedLacks[0], /^几条轨的片段里都有（t0 1 个、t1 1 个、.*t9 1 个）：.*录音不见了/);
  assert.doesNotMatch(got.sharedLacks[0], /fine/);
  const within = await e.call('read', { file: '曲.dawproject', ids: ['曲.dawproject@1#time[0b:4b]'] });
  assert.equal(JSON.stringify(within).split('录音不见了').length - 1, 1);
  assert.match(within.sharedLacks[0], /^几个片段都有（/);
});

// ---- 说得了 ----

const post = async (e, path, action, body) => {
  const res = await e.ask('POST', `/files/${e.id(path)}/comments/${action}`, { session: 's1', ...body });
  return { status: res.status, ...await res.json() };
};
const said = async (e, path, spots, words = '这几处') => {
  const [first, ...more] = spots;
  const done = await post(e, path, 'create', { anchor: first.anchor, label: first.label, location: first.location, ...(more.length ? { places: more.map((one) => one.location) } : {}), text: words });
  assert.equal(done.status, 200, JSON.stringify(done));
  return done.thread;
};

test('一条批注说六处，经真的批注账存下来，每处都在 4,096 字以内', async (t) => {
  const e = await opened(t, { '曲.dawproject': band() }, '曲.dawproject');
  const docs = await documents(e, '曲.dawproject');
  const lines = ['tracks/drums', 'tracks/keys', 'time[4b:12b]', 'clips/bass-1', 'clips/drums-2', 'tracks/bass[8b:12b]'].map((one) => `曲.dawproject@1#${one}`);
  const spots = lines.map((line) => musicFormat.readPlace([readAt(line, ['曲.dawproject'])], docs));
  const thread = await said(e, '曲.dawproject', spots);
  await e.restart();
  await e.open('曲.dawproject');
  const [stored] = (await e.comments.list(e.id('曲.dawproject'))).threads;
  assert.equal(stored.id, thread.id);
  const places = [stored.location, ...stored.places];
  assert.deepEqual(places, spots.map((one) => one.location));
  const sizes = places.map((one) => JSON.stringify(one).length);
  // 带 as 的（换过原件、有凭据时才有）：照同样大小手造一份。
  const moved = places.map((one) => JSON.stringify({ ...one, as: { src: 'f'.repeat(64), ...(one.parts ? { parts: one.parts } : one.tracks ? { tracks: one.tracks } : { clip: one.clip }) } }).length);
  t.diagnostic(`六处各 ${sizes.join('、')} 字；带 as 各 ${moved.join('、')} 字；上限 ${MAX_FIELD}`);
  assert.ok(Math.max(...moved) < MAX_FIELD);
  const got = await e.call('threads', { file: '曲.dawproject', thread: thread.id });
  assert.deepEqual(got.thread.places.map((one) => one.at), lines);
});

test('随机取的处经批注账存下、重开、换原件再换回：读出来还是那一处，工程和单条录音各一遍', async (t) => {
  let seed = 20270101;
  const pick = (n) => (seed = (seed * 48271) % 2147483647) % n;
  const span = (unit, end) => {
    const from = pick(end * 2 - 1);
    return `${from / 2}${unit}:${(from + 1 + pick(end * 2 - from)) / 2}${unit}`;
  };
  for (const { path, first, second, unit, tracks, clips } of [
    { path: '曲.dawproject', first: band(), second: band({ bpm: 90 }), unit: 'b', tracks: ['drums', 'bass', 'keys'], clips: ['drums-1', 'drums-2', 'bass-1', 'bass-2', 'keys-1'] },
    { path: '歌.wav', first: SONG, second: wav({ frames: 44100 * 20, hz: 220 }), unit: 's', tracks: ['t1'], clips: ['t1-1'] },
  ]) {
    const e = await opened(t, { [path]: first }, path);
    const docs = await documents(e, path);
    const some = () => tracks.filter(() => pick(2)).join('+') || tracks[pick(tracks.length)];
    const make = [
      () => `time[${span(unit, 20)}]`,
      () => `tracks/${some()}`,
      () => `tracks/${some()}[${span(unit, 20)}]`,
      () => `clips/${clips[pick(clips.length)]}`,
    ];
    const posted = [];
    for (let n = 0; n < 4; n += 1) {
      const spots = Array.from({ length: 6 }, () => musicFormat.readPlace([readAt(`${path}@1#${make[pick(make.length)]()}`, [path])], docs));
      posted.push({ thread: await said(e, path, spots), places: spots.map((one) => one.location) });
    }
    const check = async (v, what) => {
      const now = await documents(e, path);
      for (const { thread, places } of posted) {
        const got = (await e.call('threads', { file: path, thread: thread.id })).thread.places;
        for (const [i, one] of got.entries()) {
          assert.ok(one.at.startsWith(`${path}@${v}`), `${what} ${one.at}`);
          assert.deepEqual(placeOf(one.at, path, now), places[i], `${what} ${one.at}`);
        }
      }
    };
    await check(1, '刚记下');
    await e.restart();
    await e.open(path);
    await check(1, '重开');
    await e.replace(path, second);
    await e.replace(path, first);
    await check(3, '换回来');
    await e.restart();
    await e.open(path);
    await check(3, '换回来再重开');
    const { changes, levels, unsure, replaced } = await e.call('compare', { file: path, from: 1, to: 3 });
    assert.deepEqual([changes, levels, unsure, replaced], [[], [], undefined, undefined], path);
    await e.close();
  }
});

test('一处就超 4,096 字的当场拒，说人话；账上什么都没记', async (t) => {
  const many = Array.from({ length: 100 }, (_, n) => at(n * 4)).join('');
  const e = await opened(t, { '曲.dawproject': daw(project({ tracks: track({ id: 'a' }) + track({ id: 'b' }), lanes: lane('a', many) }), PACK) }, '曲.dawproject');
  const docs = await documents(e, '曲.dawproject');
  assert.throws(() => musicFormat.readPlace([readAt('曲.dawproject@1#tracks/a[0b:400b]', ['曲.dawproject'])], docs), (error) => error.code === 'invalid' && /片段太多.*记下|片段太多.*记不下/.test(error.message));
  await rejects(e.call('point', { file: '曲.dawproject', at: '曲.dawproject@1#tracks/a[0b:400b]', say: '看', choices: ['好'] }), 'invalid', /记不下/);
  assert.deepEqual((await e.comments.list(e.id('曲.dawproject'))).threads, []);
  // read 认地址不设这条线：圈多大都答得出。
  assert.equal((await e.call('read', { file: '曲.dawproject', ids: ['曲.dawproject@1#tracks/a[0b:400b]'] })).within[0].clips.length, 100);
});

test('换了原件：说不准，一样长的单条录音是推的；换回来还是原处；重开以后一样', async (t) => {
  for (const [path, first, second, lines, sure] of [
    ['曲.dawproject', band(), band({ bpm: 90 }), ['tracks/drums[8b:12b]', 'clips/bass-1', 'time[4b:8b]'], 'guess'],
    ['歌.wav', SONG, wav({ frames: 44100 * 21, hz: 220 }), ['time[12.5s:18s]', 'clips/t1-1', 'tracks/t1'], 'guess'],
    ['歌.wav', SONG, wav({ frames: 44100 * 20, hz: 220 }), ['time[12.5s:18s]', 'clips/t1-1', 'tracks/t1'], 'likely'],
  ]) {
    const e = await opened(t, { [path]: first }, path);
    const docs = await documents(e, path);
    const asked = lines.map((line) => `${path}@1#${line}`);
    const thread = await said(e, path, asked.map((line) => musicFormat.readPlace([readAt(line, [path])], docs)));
    const places = async () => (await e.call('threads', { file: path, thread: thread.id })).thread.places;
    await e.replace(path, second);
    assert.deepEqual((await places()).map((one) => one.sure), [sure, sure, sure], path);
    await e.replace(path, first);
    const back = asked.map((line) => line.replace('@1#', '@3#'));
    assert.deepEqual((await places()).map((one) => one.at), back, path);
    await e.restart();
    await e.open(path);
    assert.deepEqual((await places()).map((one) => one.at), back, path);
    await e.close();
  }
});

test('换过的原件只留最近两份', async (t) => {
  const songs = [220, 330, 440, 550].map((hz) => wav({ frames: 44100, hz }));
  const e = await opened(t, { '歌.wav': songs[0] }, '歌.wav');
  const kept = [(await documents(e, '歌.wav')).get('timeline').src];
  for (const song of songs.slice(1)) {
    await e.replace('歌.wav', song);
    kept.push((await documents(e, '歌.wav')).get('timeline').src);
  }
  const status = async (src) => (await e.ask('GET', `/files/${e.id('歌.wav')}/matter/${src}`)).status;
  assert.deepEqual([await status(kept[0]), await status(kept[2]), await status(kept[3])], [404, 200, 200]);
});

test('说在一条轨上的，别的轨变了不算碰过；没有整份文档可看时说不准，不抛', async (t) => {
  const e = await opened(t, { '曲.dawproject': band() }, '曲.dawproject');
  const docs = await documents(e, '曲.dawproject');
  const location = placeOf('曲.dawproject@1#tracks/drums[0b:4b]', '曲.dawproject', docs);
  const change = (key, item) => {
    const after = new Map(docs).set(`tracks/${key}`, { ...docs.get(`tracks/${key}`), ...item });
    return musicFormat.follow(location, { path: `tracks/${key}`, before: docs.get(`tracks/${key}`), after: after.get(`tracks/${key}`), documents: { before: docs, after } });
  };
  assert.deepEqual(change('bass', { mute: true }), { location, touched: false });
  assert.equal(change('drums', { mute: true }).touched, true);
  const short = new Map(docs);
  short.delete('tracks/bass');
  for (const documents of [undefined, { before: short, after: docs }]) {
    const went = musicFormat.follow(location, { path: 'timeline', before: docs.get('timeline'), after: docs.get('timeline'), documents });
    assert.deepEqual([went.location, went.touched, went.rough], [location, true, true]);
  }
  assert.equal(musicFormat.tell(location, short).sure, 'guess');
  assert.equal(musicFormat.tell(location).wide, true);
});

// ---- 只看不改 ----

test('单条录音只听只说：写、恢复、提议、另存、改动的路由都不收，文件和版本一个不动', async (t) => {
  const path = '歌.wav', file = { file: path }, second = Buffer.from(wav({ frames: 4000, rate: 8000 }));
  const e = await opened(t, { [path]: SONG }, path);
  await e.replace(path, second); // 有了能恢复过去的一版
  const docs = await documents(e, path), before = await e.disk(path);
  const { mtimeMs } = await stat(join(e.checkout, path));
  const [key] = [...docs.keys()].filter((one) => one.startsWith('tracks/')), { hash, at: line } = (await e.call('read', file)).tracks[0];
  for (const writes of [
    [{ op: 'update', path: key, patch: { mute: true }, ifMatch: hash }],
    [{ op: 'set', path: 'edits/cut', data: { cut: `${path}@2#time[0s:0.1s]` } }],
  ]) await rejects(e.call('write', { ...file, writes }), 'read_only', new RegExp(LISTEN_ONLY));
  await rejects(e.call('restore', { ...file, version: 1, current: 2 }), 'read_only', new RegExp(LISTEN_ONLY));
  await rejects(e.call('propose', { ...file, at: line, title: '音量', controls: [] }), 'invalid', /./);
  const route = async (url, body) => (await (await e.ask('POST', `/files/${e.id(path)}/${url}`, { session: 's1', ...body })).json()).error?.message;
  const { src } = docs.get('timeline');
  for (const body of [{ do: 'level', track: key.slice('tracks/'.length), set: { mute: true } }, { do: 'edit', edit: { src, id: 'x', op: { cut: [[0, 0.1]] } } }]) assert.equal(await route('act', { writeId: body.do, stack: 'st', src, ...body }), LISTEN_ONLY);
  assert.equal(await route('write', { writeId: 'w', writes: [{ op: 'set', path: key, data: { ...docs.get(key), mute: true } }] }), '这种文件不收 /write，人的改动走 /act');
  assert.equal(await route('history/restore', { version: 1, current: 2 }), LISTEN_ONLY);
  assert.equal((await stat(join(e.checkout, path))).mtimeMs, mtimeMs);
  assert.ok((await e.disk(path)).equals(before));
  assert.deepEqual([...(await documents(e, path))], [...docs]);
  assert.equal((await e.call('versions', file)).versions[0].version, 2);
});

test('单条录音不能改是说明，不是毛病；来信里不教怎么写，也不提交面板。工程都教', async (t) => {
  const e = await opened(t, { '歌.wav': SONG, '曲.dawproject': band() }, '歌.wav');
  await e.open('曲.dawproject');
  for (const [path, note, writes] of [['歌.wav', LISTEN_ONLY, false], ['曲.dawproject', undefined, true]]) {
    const got = await e.call('read', { file: path });
    assert.deepEqual([got.problem, got.note], [undefined, note], path);
    const { thread } = await (await e.ask('POST', `/files/${e.id(path)}/comments/create`, { anchor: '', label: '整首', location: { whole: true }, text: '听听' })).json();
    for (const [url, body] of [['queue/add', { threads: [thread.id] }], ['queue/handout', {}]]) assert.equal((await e.ask('POST', `/files/${e.id(path)}/${url}`, { session: 's1', ...body })).status, 200);
    const { messages } = (await e.call('threads', { file: path, thread: thread.id })).thread;
    const told = messages.map((one) => one.pluginNote ?? '').join();
    assert.deepEqual([/写入工具的 item/.test(told), /交了面板就算回报/.test(told)], [writes, writes], path);
  }
});

test('看图还没有，说清楚', async (t) => {
  const e = await opened(t, { '歌.wav': SONG }, '歌.wav');
  await assert.rejects(Promise.resolve().then(() => musicFormat.agent.look(new Map(), {})), /音乐还没有图可看/);
  assert.equal((await e.call('versions', { file: '歌.wav', version: 1 })).music.unit, 's');
});

// ---- 从「在 Artifacts 中打开」进来 ----

test('清单的文件菜单和格式认同样四种扩展名，上限和认文件的那边一样', () => {
  const manifest = JSON.parse(readFileSync(new URL('../plugin/package.json', import.meta.url), 'utf8'));
  const { suffixes } = manifest.contributes.fileActions.find((one) => one.id === 'open-music');
  assert.deepEqual(suffixes.map((one) => `.${one}`).sort(), [...musicFormat.extensions].sort());
  assert.ok(manifest.contributes.skills.includes('skills/music'));
  assert.equal(musicFormat.ceiling.bytes, LIMITS.bytes);
  assert.ok(readFileSync(new URL('../plugin/skills/music/SKILL.md', import.meta.url)).length <= 9216);
});

test('模块起来时登记四种扩展名，停掉就取消', async (t) => {
  const root = await tempDir();
  const mock = mockCoda({ state: root });
  assert.equal(formatFor('a.mp3'), undefined);
  await activate(mock.coda ?? mock, {});
  t.after(deactivate);
  for (const path of ['a.dawproject', 'b.MP3', 'c.wav', 'd.m4a']) assert.equal(formatFor(path)?.name, 'music', path);
});

test('模块起来不载 zip、XML', () => {
  const script = `
    import { registerHooks } from 'node:module';
    const seen = [];
    registerHooks({ resolve(specifier, context, next) { const out = next(specifier, context); seen.push(out.url); return out; } });
    await import(${JSON.stringify(new URL('../plugin/main.mjs', import.meta.url).href)});
    console.log(seen.filter((url) => /\\/music\\/(pack|xml|read|media)\\.mjs$/.test(url)).length, seen.some((url) => url.endsWith('/formats/music.mjs')));`;
  assert.equal(execFileSync(process.execPath, ['--input-type=module', '-e', script], { encoding: 'utf8' }).trim(), '0 true');
});

test('没有 afconvert：.mp3、.m4a 说清楚打不开，.wav 和工程照开', async (t) => {
  const none = musicFormatOn({ afconvert: '/nowhere/afconvert' });
  const e = await music(t, { 'a.mp3': await committed('tone.mp3'), 'a.m4a': await committed('tone.m4a'), 'a.wav': SONG, 'a.dawproject': band() }, none);
  for (const path of ['a.mp3', 'a.m4a']) await rejects(e.open(path), 'bad_file', /afconvert.*\.wav 能打开/);
  for (const path of ['a.wav', 'a.dawproject']) assert.equal(await versionOf(e, path), 1, path);
});

test('有 afconvert 时四种都开', { skip: !existsSync(AFCONVERT) && '没有 afconvert' }, async (t) => {
  const e = await music(t, { 'a.mp3': await committed('tone.mp3'), 'a.m4a': await committed('tone.m4a') });
  for (const path of ['a.mp3', 'a.m4a']) {
    await e.open(path);
    assert.equal((await e.call('read', { file: path })).music.unit, 's', path);
  }
});

test('认哪一种看内容：认不出的、读到一半的说清楚；原件页面取得到', async (t) => {
  const e = await music(t, { 'x.wav': Buffer.from('这不是录音'), 'y.dawproject': band().subarray(0, 60), 'z.m4a': SONG, '歌.wav': SONG });
  await rejects(e.open('x.wav'), 'bad_file', /认不出内容/);
  await rejects(e.open('y.dawproject'), 'bad_file', /./);
  // 按段读的 parse 拿不到文件名：扩展名写错的照内容开（music/read.mjs 本来要拒）。
  assert.equal(await versionOf(e, 'z.m4a'), 1);
  await e.open('歌.wav');
  const { src } = (await documents(e, '歌.wav')).get('timeline');
  const res = await e.ask('GET', `/files/${e.id('歌.wav')}/matter/${src}`);
  assert.equal(res.status, 200);
  assert.ok(Buffer.from(await res.arrayBuffer()).equals(SONG));
});
