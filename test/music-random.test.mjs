// 随手改坏：只许回「读不了」，或者认出一份站得住的；不抛、不卡。轮数 MUSIC_ROUNDS，MUSIC_TRACE=1 每例先印种子。
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { AFCONVERT, measure, sniff } from '../plugin/lib/music/media.mjs';
import { index, read } from '../plugin/lib/music/read.mjs';
import { audio, clip, daw, lane, passes, project, room, track, transport, warps, wav, xml, zip } from './fixtures/music/make.mjs';
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const ROUNDS = Number(process.env.MUSIC_ROUNDS ?? 300);

const random = (seed) => {
  let state = seed >>> 0 || 1;
  const next = () => {
    state ^= state << 13;
    state >>>= 0;
    state ^= state >>> 17;
    state ^= state << 5;
    state >>>= 0;
    return state / 2 ** 32;
  };
  return { next, int: (n) => Math.floor(next() * n), pick: (list) => list[Math.floor(next() * list.length)], maybe: (p) => next() < p };
};
const each = async (salt, run, rounds = ROUNDS) => {
  for (let i = 0; i < rounds; i += 1) {
    const seed = salt * 1_000_003 + i;
    if (process.env.MUSIC_TRACE) console.log('种子', seed);
    try {
      await run(random(seed), seed);
    } catch (error) {
      error.message = `种子 ${seed}：${error.message}`;
      throw error;
    }
  }
};

const finite = (value) => {
  if (typeof value === 'number') return Number.isFinite(value);
  if (value === undefined) return false;
  if (value !== null && typeof value === 'object') return Object.values(value).every(finite);
  return true;
};

/** 读成了的那一份要站得住。 */
function sound(out) {
  if (out.problem !== undefined) {
    assert.equal(typeof out.problem, 'string');
    assert.ok(out.problem.length > 0);
    assert.equal(out.documents.size, 0);
    return false;
  }
  const t = index(out.documents);
  const timeline = out.documents.get('timeline');
  for (const [path, data] of out.documents) assert.ok(finite(data), `${path} 里有不是数的数`);
  assert.equal(new Set(t.tracks.map((one) => one.key)).size, t.tracks.length, '轨的键重了');
  assert.equal(new Set(t.clips.map((one) => one.key)).size, t.clips.length, '片段的键重了');
  for (const key of timeline.order) assert.match(key, /^[A-Za-z0-9_][A-Za-z0-9_-]*$/);
  for (const one of t.clips) {
    assert.ok(one.at[0] >= 0 && one.at[0] < one.at[1] && one.at[1] <= t.length, `位置 ${one.at}`);
    if (one.loop) {
      assert.ok(one.loop[0] < one.loop[1], `循环 ${one.loop}`);
      // 公共时间线一遍遍数：遍数不能是几百万。按生成器里最快、最慢的速度放宽着估。
      const span = one.at[1] - one.at[0];
      const used = span * (one.stretch ?? (one.media === undefined || t.unit === 's' ? 1 : 2));
      assert.ok(used / (one.loop[1] - one.loop[0]) < 100_000, `遍数约 ${used / (one.loop[1] - one.loop[0])}`);
    }
    if (one.media !== undefined) assert.ok(Object.hasOwn(timeline.media, one.media));
    if (one.stretch !== undefined) assert.ok(one.stretch > 0);
  }
  return true;
}

const SECOND = wav({ frames: 8000, rate: 8000 });
const PACK = { 'audio/a.wav': SECOND };
const sample = audio('audio/a.wav', 1, { rate: 8000 });

/** 随手搭一份工程：套着的片段、时间对照、循环、编组。 */
function made(r) {
  let ids = 0;
  const shared = [];
  const number = () => r.pick([0, 0.5, 1, 2, 3, 4, 7.25, 8, 16]);
  const content = (depth) => {
    const kind = r.int(depth > 2 ? 3 : 6);
    if (kind === 0) return sample;
    if (kind === 1) return '<Notes><Note time="0" duration="1" key="60" channel="0"/></Notes>';
    if (kind === 2) return warps(sample, [[0, 0], [1 + r.int(4), 0.5], [6 + r.int(4), 1]]);
    if (kind === 3) return warps(`<Clips>${one(depth + 1)}${one(depth + 1)}</Clips>`, [[0, 0], [4, r.pick([2, 4, 8])]], { contentUnit: r.pick(['seconds', 'beats']) });
    ids += 1;
    const id = `c${ids}`;
    const made = `<Clips id="${id}">${Array.from({ length: 1 + r.int(3) }, () => one(depth + 1)).join('')}</Clips>`;
    shared.push(id);
    return made;
  };
  const one = (depth) => {
    const attrs = { time: number(), duration: r.maybe(0.005) ? 100_000 : r.pick([0.5, 1, 4, 9, 17]) };
    if (r.maybe(0.3)) attrs.contentTimeUnit = r.pick(['beats', 'seconds']);
    if (r.maybe(0.3)) attrs.playStart = number();
    if (r.maybe(0.2)) attrs.playStop = number();
    if (r.maybe(0.4)) Object.assign(attrs, { loopStart: r.pick([0, 0.5, 1]), loopEnd: r.pick([1.5, 2, 4, 1.000002, 0.501]) });
    if (r.maybe(0.05)) delete attrs.duration;
    if (shared.length > 0 && r.maybe(0.15)) return clip({ ...attrs, reference: r.pick(shared) });
    return clip(attrs, content(depth));
  };
  const tracks = Array.from({ length: 1 + r.int(3) }, (_, i) => `a${i}`);
  const after = r.maybe(0.3) ? `<TempoAutomation unit="bpm"${r.maybe(0.5) ? ` timeUnit="${r.pick(['beats', 'seconds'])}"` : ''}><Target parameter="tempo"/><RealPoint time="0" value="${r.pick([60, 120, 174])}" interpolation="linear"/><RealPoint time="${1 + r.int(9)}" value="${r.pick([30, 90, 200])}" interpolation="${r.pick(['linear', 'hold'])}"/></TempoAutomation>` : '';
  return project({
    tracks: tracks.map((id) => track({ id: r.maybe(0.1) ? 'dup' : id })).join(''),
    lanes: tracks.map((id) => lane(r.maybe(0.1) ? 'dup' : id, Array.from({ length: r.int(4) }, () => one(0)).join(''))).join(''),
    unit: r.maybe(0.2) ? 'seconds' : 'beats',
    bpm: r.pick([60, 120, 150]),
    after,
  });
}

const here = room();
test.after(() => here.done());
const open = (bytes, ext = 'dawproject') => read(here.put(bytes, 'case.bin'), ext);

test('随手搭的工程：认出来的都站得住，认两遍一样', async () => {
  let fine = 0;
  await each(1, async (r) => {
    const bytes = daw(made(r), PACK);
    const out = await open(bytes);
    if (sound(out)) {
      fine += 1;
      assert.equal(JSON.stringify([...(await open(bytes)).documents]), JSON.stringify([...out.documents]));
    }
  });
  assert.ok(fine > ROUNDS * 0.8, `大多数应当读得出来：${fine}/${ROUNDS}`);
});

const NASTY = ['', ' ', 'NaN', 'Infinity', '-1', '0', '1e308', '-1e308', '9999999', '10000000', '0.000001', '0x10', 'true', 'me', 'c1', 'a0', '../x', '/etc/passwd', '&amp;', '&x;', '<', '"', 'beats', 'seconds', '1e-9', '__proto__', 'constructor'];
const EXTRA = ['<Clips>', '</Clips>', '<Lanes>', '<Track id="a0">', '</Track>', '<Warp time="0" contentTime="0"/>', '<!DOCTYPE x>', '<!--', '<![CDATA[', '\u0000', '中', 'reference="c1"', 'timeUnit="seconds"', 'track="a0"'];

function damage(r, text) {
  let out = text;
  for (let n = 1 + r.int(5); n > 0; n -= 1) {
    const kind = r.int(8);
    const values = [...out.matchAll(/="([^"]*)"/g)];
    const tags = [...out.matchAll(/<[^>]*>/g)];
    if (kind <= 2 && values.length) {
      const hit = r.pick(values);
      out = out.slice(0, hit.index + 2) + r.pick(NASTY) + out.slice(hit.index + 2 + hit[1].length);
    } else if (kind === 3 && tags.length) {
      const hit = r.pick(tags);
      out = out.slice(0, hit.index) + out.slice(hit.index + hit[0].length);
    } else if (kind === 4 && tags.length) {
      const hit = r.pick(tags);
      out = out.slice(0, hit.index) + hit[0].repeat(r.pick([2, 3, 50, 400])) + out.slice(hit.index + hit[0].length);
    } else if (kind === 5) {
      const at = r.int(out.length);
      out = out.slice(0, at) + r.pick(EXTRA) + out.slice(at);
    } else if (kind === 6 && values.length) {
      // 属性整个换个名字。
      const hit = r.pick(values);
      out = out.slice(0, hit.index) + r.pick(['', 'x']) + out.slice(hit.index);
    } else {
      const from = r.int(out.length);
      out = out.slice(0, from) + out.slice(from + 1 + r.int(40));
    }
  }
  return out;
}

test('整遍放完的循环，从 `T` 里数出来正好那么多遍', async () => {
  const six = (x) => Math.round(x * 1e6) / 1e6;
  await each(7, async (r) => {
    const bpm = r.pick([87, 97.3, 110, 120, 133, 143.7]);
    const beats = r.pick([2 / 3, 4 / 3, 3, 4, 7]); // 一遍几拍
    const seconds = r.pick([(beats * 60) / bpm, (beats * 60) / bpm, 2, 0.7]); // 一遍几秒素材：原速或拉伸
    const n = 2 + r.int(r.maybe(0.1) ? 400 : 12);
    const written = r.maybe(0.5) ? six : (x) => x; // 原件里只写到六位，或写全
    const skip = r.pick([0, 0, 0.25, 0.5]); // 从第一遍的几成处放起
    const attrs = { time: r.pick([0, 1 / 3, 5, 7.25]), duration: written((n - skip) * beats) };
    const direct = seconds === (beats * 60) / bpm && r.maybe(0.4); // 按秒直接放着
    const inside = direct ? sample : warps(sample, [[0, 0], [written(beats), written(seconds)]]);
    const own = direct ? written(seconds) : written(beats);
    Object.assign(attrs, { loopStart: 0, loopEnd: own, playStart: written(skip * own) }, direct ? { contentTimeUnit: 'seconds' } : {});
    const out = await open(daw(project({ tracks: track({ id: 'a' }), lanes: lane('a', clip(attrs, inside)), bpm }), PACK));
    sound(out);
    const t = index(out.documents);
    assert.equal(t.clips.length, 1, '应当是一个片段');
    const [one] = t.clips;
    const got = passes(t, one);
    assert.equal(got.length, n, `遍数 ${got.length}，应当是 ${n}`);
    assert.equal(got.at(-1)[1], one.at[1]);
    for (const [from, to] of got.slice(1)) assert.ok(Math.abs(to - from - beats) < 1e-3, `这一遍长 ${to - from}`);
  });
});

test('改坏的 project.xml 包在好的 zip 里', async () => {
  let fine = 0;
  await each(2, async (r) => {
    const text = damage(r, made(r));
    if (sound(await open(daw(text, PACK)))) fine += 1;
  });
  // 改坏的里面也得有读得过去的，不然认的那层没考到。
  assert.ok(fine > ROUNDS * 0.05, `读过去的太少：${fine}/${ROUNDS}`);
});

const mangle = (r, bytes) => {
  let out = Buffer.from(bytes);
  for (let n = 1 + r.int(4); n > 0; n -= 1) {
    const kind = r.int(5);
    const at = r.int(Math.max(1, out.length));
    if (kind === 0 && out.length) out[at] = r.int(256);
    else if (kind === 1) out = out.subarray(0, at);
    else if (kind === 2) out = Buffer.concat([out.subarray(0, at), out.subarray(r.int(out.length + 1))]);
    else if (out.length >= 8) {
      // 长度、偏移那样的数换成离谱的。末尾的目录最要紧，多往那儿打。
      const where = r.maybe(0.7) ? Math.max(0, out.length - 1 - r.int(Math.min(200, out.length))) : at;
      const from = Math.min(where, out.length - 4);
      out.writeUInt32LE(r.pick([0, 1, 0xffff, 0xffffffff, 0x7fffffff, out.length, out.length - 1, r.int(out.length)]) >>> 0, from);
    }
  }
  return out;
};

test('改坏的 zip', async () => {
  const text = project({ tracks: track({ id: 'a' }), lanes: lane('a', clip({ time: 0, duration: 2 }, warps(sample, [[0, 0], [2, 1]]))) });
  const files = [{ name: 'project.xml', data: text }, { name: 'audio/a.wav', data: SECOND }];
  const bases = [zip(files), zip(files, { zip64: true }), zip(files.map((f) => ({ ...f, descriptor: true }))), zip(files.map((f) => ({ ...f, method: 0 })))];
  // 有一条录音本来就坏着的：在这上头再改坏。
  for (const fault of [{ flags: 0x801 }, { method: 12 }, { method: 0, size: 5 }, { crc: 1 }]) bases.push(zip(files.map((f, i) => (i === 1 ? { ...f, ...fault } : f))));
  for (const bytes of bases) assert.ok(sound(await open(bytes)));
  await each(3, async (r) => {
    sound(await open(mangle(r, r.pick(bases))));
  });
});

test('改坏的录音头', async () => {
  const committed = (name) => readFileSync(fileURLToPath(new URL(`./fixtures/music/${name}`, import.meta.url)));
  const bases = { wav: wav({ frames: 500, junk: 5 }), mp3: committed('tone.mp3'), m4a: committed('tone.m4a') };
  const none = { afconvert: '/no/such/afconvert' };
  await each(4, async (r) => {
    const ext = r.pick(['wav', 'mp3', 'm4a']);
    const bytes = mangle(r, bases[ext]);
    const source = here.put(bytes, 'case.bin');
    sniff(source);
    const out = await measure(source, ext, none);
    if (out.problem) assert.equal(typeof out.say, 'string');
    else assert.ok(out.frames > 0 && out.rate > 0 && out.channels > 0);
  });
});

/** 在开头之后垫一大块，让录音的头越过先看的那 64 KB。 */
const pad = (ext, bytes) => {
  const filler = Buffer.alloc(70_000);
  if (ext === 'mp3') {
    // ID3v2：长度每字节 7 位。
    const head = Buffer.from('ID3\u0004\u0000\u0000\u0000\u0000\u0000\u0000', 'latin1');
    for (let i = 0; i < 4; i += 1) head[6 + i] = (filler.length >> (7 * (3 - i))) & 0x7f;
    return Buffer.concat([head, filler, bytes]);
  }
  const first = bytes.readUInt32BE(0);
  filler.writeUInt32BE(filler.length, 0);
  filler.write('free', 4, 'latin1');
  return Buffer.concat([bytes.subarray(0, first), filler, bytes.subarray(first)]);
};

test('包里的录音改坏了，包本身是好的', async () => {
  const committed = (name) => readFileSync(fileURLToPath(new URL(`./fixtures/music/${name}`, import.meta.url)));
  const bases = {
    wav: [wav({ frames: 500, junk: 5 }), wav({ frames: 500, junk: 70_000 })],
    mp3: [committed('tone.mp3'), pad('mp3', committed('tone.mp3'))],
    m4a: [committed('tone.m4a'), pad('m4a', committed('tone.m4a'))],
  };
  let fine = 0;
  await each(6, async (r) => {
    const ext = r.pick(['wav', 'mp3', 'm4a']);
    const name = `audio/a.${ext}`;
    const text = project({ tracks: track({ id: 'a' }), lanes: lane('a', clip({ time: 0, duration: 2 }, warps(audio(name, 1), [[0, 0], [2, 1]]))) });
    if (sound(await open(daw(text, { [name]: mangle(r, r.pick(bases[ext])) })))) fine += 1;
  });
  // 录音坏了不连累工程：校验对得上的包都读得出来。
  assert.equal(fine, ROUNDS);
});

test('改坏的录音交给 afconvert 也只回问题', { skip: !existsSync(AFCONVERT) && '没有 afconvert' }, async () => {
  const committed = (name) => readFileSync(fileURLToPath(new URL(`./fixtures/music/${name}`, import.meta.url)));
  const bases = { mp3: committed('tone-bare.mp3'), m4a: committed('tone.m4a') };
  await each(5, async (r) => {
    const ext = r.pick(['mp3', 'm4a']);
    const out = await read(here.put(mangle(r, bases[ext]), 'case.bin'), ext);
    sound(out);
  }, Math.ceil(ROUNDS / 20));
});
