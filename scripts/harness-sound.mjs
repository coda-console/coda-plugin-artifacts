// 放音走查：真的宿主页和框、真的模块转录音按块给、真的 tracks 能力和走带，放出来的声音收回来，和照编排混的逐点比。
// 用法：node scripts/harness-sound.mjs [--webkit] [--long]。--long 先整整放一分钟。
// 音乐还没有编辑器，也没有登记格式：格式在这里登一个最小的（打开、记改动、/made 转录音），编辑器那一页借图片的，走带和按钮是这里加上去的。
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { stripTypeScriptTypes } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { crc32, deflateSync } from 'node:zlib';
import { registerFormat } from '../plugin/lib/formats/index.mjs';
import { index, read } from '../plugin/lib/music/read.mjs';
import { soundBusy, soundOf } from '../plugin/lib/music/sound.mjs';
import { project as plan } from '../plugin/lib/timeline/plan.mjs';
import { record } from '../plugin/lib/timeline/record.mjs';
import { derivedFormat } from '../test/support/derived-format.mjs';
import { audio, clip, daw, lane, project, sha, track, wav } from '../test/fixtures/music/make.mjs';
import { SESSION, sleep, soundRig } from './sound-rig.mjs';

const WEBKIT = process.argv.includes('--webkit'), LONG = process.argv.includes('--long');
const RATE = 44_100, SECONDS = 90, BEAT = RATE / 2, NAMES = ['t1', 't2', 't3', 't4', 't5', 't6'];
const bad = [];
const check = (ok, what, more = '') => {
  console.log(`${ok ? '✔' : '✖'} ${what}${more === '' ? '' : `：${more}`}`);
  if (!ok) bad.push(what);
};

// ---- 样本：六条轨，各是各的音加一点杂音，每条轨每秒在错开的时候响一下；最后一条 48k，要转 ----

function recording(n) {
  const rate = n === 5 ? 48_000 : RATE, channels = n % 2 ? 2 : 1, frames = rate * SECONDS, bytes = wav({ frames, rate, channels }), from = bytes.length - frames * channels * 2;
  let x = n + 1;
  for (let i = 0; i < frames * channels; i += 1) {
    x = (Math.imul(x, 1_103_515_245) + 12_345) >>> 0;
    const at = Math.floor(i / channels), tone = 1500 * Math.sin((2 * Math.PI * (220 + 70 * n + (i % channels) * 35) * at) / rate);
    bytes.writeInt16LE(Math.round(tone + ((x >>> 16) % 400) - 200 + (at % rate === Math.round((0.05 + n * 0.1) * rate) ? 4000 : 0)), from + i * 2);
  }
  return bytes;
}
const sounds = NAMES.map((_, n) => recording(n));
const song = daw(project({
  tracks: NAMES.map((id) => track({ id })).join(''),
  lanes: NAMES.map((id, n) => lane(id, clip({ time: 0, duration: SECONDS * 2 }, audio(`${id}.wav`, SECONDS, { rate: n === 5 ? 48_000 : RATE, channels: n % 2 ? 2 : 1 })))).join(''),
}), Object.fromEntries(NAMES.map((id, n) => [`${id}.wav`, sounds[n]])));

const music = Object.freeze({
  ...derivedFormat(), name: 'music', extensions: ['.dawproject'], typed: ['.dawproject'], ranged: true,
  labels: { file: '音乐', entity: '轨', persistedPaths: 'timeline、tracks/<键>、edits/<编号>', at: '位置' },
  isPath: (path) => /^(timeline|tracks\/.+|edits\/.+)$/.test(path), isPersisted: () => true, entityId: () => null, countEntities: () => 0,
  async parse(source) {
    const { documents, problem } = await read(source, 'dawproject', {});
    if (problem) throw new Error(problem);
    return { documents, context: undefined };
  },
  validate: () => undefined, factsFit: () => undefined, pieces: (data) => (data.src && data.order ? [data.src] : []), baseOf: (documents) => documents.get('timeline')?.src, untouched: () => true,
  made: (body, documents, hand) => soundOf(documents, body.media, hand),
  busy: (store) => soundBusy(store),
});

/** 一张空白的图：借它的页面。 */
function blank() {
  const part = (name, data) => { const body = Buffer.concat([Buffer.from(name), data]), out = Buffer.alloc(8); out.writeUInt32BE(data.length, 0); out.writeUInt32BE(crc32(body), 4); return Buffer.concat([out.subarray(0, 4), body, out.subarray(4)]); };
  const head = Buffer.from([0, 0, 0, 64, 0, 0, 0, 64, 8, 2, 0, 0, 0]);
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), part('IHDR', head), part('IDAT', deflateSync(Buffer.alloc(64 * 193, 255))), part('IEND', Buffer.alloc(0))]);
}

const state = await mkdtemp(join(tmpdir(), 'coda-artifacts-sound-state-')), unregister = registerFormat(music);
const transport = stripTypeScriptTypes(await readFile(new URL('../vendor/open-artifacts/packages/music-editor/src/transport.ts', import.meta.url), 'utf8'));
let broken = null; // 哪一块要不到：{ key, at }
const rig = await soundRig({
  system: WEBKIT, state, files: { '/bench/transport.js': transport },
  fault: (url) => (broken && url.pathname.endsWith(broken.key) && Number(url.searchParams.get('at')) === broken.at ? { status: 503 } : null),
});
try {
  await writeFile(join(rig.workspace, 'page.png'), blank());
  await writeFile(join(rig.workspace, 'song.dawproject'), song);
  const { id } = await rig.plugin.buffer.open({ session: SESSION, path: 'song.dawproject' });
  const documents = new Map((await rig.plugin.buffer.snapshot(id)).documents.map(({ path, data }) => [path, data])), t = index(documents);

  await rig.visit('page.png');
  await rig.ask(`(async () => {
    const [{ connectTracks }, { createLink }, { call }, { createTransport }] = await Promise.all(${JSON.stringify(['/view/view/host/capabilities/tracks.mjs', '/view/view/host/link.mjs', '/view/view/host/service.mjs', '/bench/transport.js'].map((path) => rig.origin + path))}.map((one) => import(one)));
    const tracks = connectTracks({ id: ${JSON.stringify(id)}, session: ${JSON.stringify(SESSION)}, link: createLink(), report() {} }), page = tracks.capability;
    const bench = window.bench = { page, said: [], made: 0, async pull() { const now = await call('files/files/${id}/snapshot'); tracks.take({ type: 'snapshot', ...now }); return page.version(); } };
    page.onChange((event) => { if (event.said) bench.said.push(event.said); });
    // 走带自己不知道收声这回事：接扬声器的地方台子已经换过。
    page.player((options) => { bench.made += 1; return createTransport({ ...options }); });
    bench.mark = () => { // WebKit 的钟在同一段代码里也往前走：前后看到的一样，这两个数才对得上
      const context = rig.context, clock = () => (context ? Math.round(context.currentTime * ${RATE}) : 0);
      let c, now; do { c = clock(); now = page.state(); } while (clock() !== c);
      const { at, ...more } = now; return { c, p: Math.round(at * ${BEAT}), power: context?.state, ...more }; };
    bench.seek = async (at) => {
      const c = bench.mark().c; page.seek(at);
      for (;;) { await new Promise((done) => setTimeout(done, 5)); const now = bench.mark(); if (!now.waiting && now.p > at * ${BEAT}) return Math.round(((at * ${BEAT} - now.p + now.c - c) / ${RATE}) * 1000); }
    };
    const button = document.createElement('button');
    button.textContent = '放'; button.style.cssText = 'position:fixed;left:0;top:0;width:120px;height:80px;z-index:2147483647';
    button.onclick = () => { bench.clicked = performance.now(); page.play(); };
    document.body.append(button);
    await bench.pull();
    return true;
  })()`);
  const mark = () => rig.ask('bench.mark()'), page = (code) => rig.ask(`(bench.page.${code}, true)`);

  // 模块做好的那几份，当样本比。没转过的那几条先和原来的录音对一遍。
  const pcm = [], keys = [];
  for (const [n, bytes] of sounds.entries()) {
    const info = await rig.ask(`fetch('coda-view://service/files/files/${id}/made', { method: 'POST', body: JSON.stringify({ do: 'sound', media: '${sha(bytes)}' }) }).then((one) => one.json())`);
    if (info.problem) throw new Error(info.say);
    const file = await readFile(join(state, 'files', id, 'made', info.key));
    const all = new Int16Array(file.buffer.slice(file.byteOffset + info.from, file.byteOffset + info.from + info.frames * info.channels * 2));
    if (n < 5) check(Buffer.from(all.buffer).equals(bytes.subarray(bytes.length - all.byteLength)), `第 ${n + 1} 条录音：模块给的就是原来那些样本`);
    pcm.push({ all, ...info });
    keys.push(info);
  }

  const heard = new Map(); // 第几帧 → 收到的 [左, 右]，按 4096 帧一格放
  async function gather() {
    await rig.ask('(async () => { await new Promise((done) => setTimeout(done, 450)); await rig.sent; return true; })()');
    for (const { frame, data } of rig.heard()) {
      for (let j = 0; j < data.length / 2; j += 1) {
        const slot = (frame + j) >> 12;
        if (!heard.has(slot)) heard.set(slot, new Float32Array(8192).fill(NaN));
        heard.get(slot).set(data.subarray(2 * j, 2 * j + 2), ((frame + j) & 4095) * 2);
      }
    }
  }
  /** 声音时钟 [a, b) 收到的，是不是这几条轨混的；`where(c, 第几条)` 是录音的第几帧，null 是没声。 */
  async function same(what, a, b, where, tracks = pcm.map((_, n) => n)) {
    await gather();
    let [wrong, worst, first, missed] = [0, 0, null, 0];
    for (let c = a; c < b; c += 1) {
      const got = heard.get(c >> 12), at = (c & 4095) * 2;
      if (!got || Number.isNaN(got[at])) { missed += 1; continue; }
      for (const side of [0, 1]) {
        let want = 0;
        for (const n of tracks) { const p = where(c, n), { all, channels } = pcm[n]; if (p !== null && p >= 0) want += (all[p * channels + (channels > 1 ? side : 0)] ?? 0) / 32_768; }
        const off = Math.abs(got[at + side] - want);
        worst = Math.max(worst, off);
        if (off > 2e-6) { wrong += 1; first ??= ((c - a) / RATE).toFixed(3); }
      }
    }
    check(wrong === 0 && missed === 0, what, `${((b - a) / RATE).toFixed(1)} 秒，不符 ${wrong}，没收到 ${missed}，最大差 ${worst.toExponential(1)}${first === null ? '' : `，头一处在 ${first} 秒`}`);
  }
  const straight = ({ c, p }) => (now) => now - c + p;

  await rig.page.act({ type: 'click', x: 40, y: 40 });
  await rig.until('点一下就放', () => mark().then(({ p }) => p > 0), 15_000);
  const begin = await mark();
  await sleep(LONG ? 60_000 : 4000);
  let end = await mark();
  check(end.playing && end.gaps.length === 0, LONG ? '放一分钟，没有缺口' : '放几秒，没有缺口', JSON.stringify(end.gaps));
  await same('放出来的就是照编排混的', begin.c - begin.p, end.c, straight(begin));

  const took = [];
  for (const at of [75, 10, 142, 24, 100]) {
    took.push(await rig.ask(`bench.seek(${at})`));
    const from = await mark();
    await sleep(700);
    end = await mark();
    await same(`拖到第 ${at} 拍`, from.c, end.c, straight(from));
  }
  check(Math.max(...took) < 300, '拖动 0.3 秒内出声', `${took.join('、')} 毫秒`);

  // 剪一刀：播放头后面 2 秒起剪掉 4 拍，放着不停。
  await rig.ask('bench.seek(20)');
  const before = await mark();
  const edit = record(plan(t, []), { do: 'cut', time: [26, 30] }, 'e1', []);
  await rig.plugin.buffer.write(id, [{ op: 'set', path: 'edits/e1', data: edit }], { actor: 'agent', session: SESSION });
  const version = await rig.ask('bench.pull()');
  await sleep(4500);
  end = await mark();
  await same('放着的时候剪一刀：剪口两边逐点对得上', before.c, end.c, (c) => { const p = c - before.c + before.p; return p < 26 * BEAT ? p : p + 4 * BEAT; });

  // 切回剪以前的那一版，再切回来。
  await page(`hear(${version - 1})`);
  await rig.until('换到旧版', () => mark().then(({ version: now }) => now === version - 1));
  let now = await mark();
  const [was, slid] = [end, now.p - (end.p + now.c - end.c)];
  check(Math.abs(slid - 4 * BEAT) <= 2, '切到旧版：播放头落在同一处内容上', `挪了 ${(slid / BEAT).toFixed(4)} 拍`);
  await sleep(1500);
  end = await mark();
  await same('切过去声音不断，后面的就是旧版的', was.c, end.c, straight(now));
  await page('hear(null)');
  await rig.until('换回来', () => mark().then(({ version: one }) => one === null));

  await page('solo(["t2", "t5"])');
  await sleep(300);
  now = await mark();
  await sleep(1200);
  end = await mark();
  await same('独听两条轨', now.c, end.c, (c) => c - now.c + now.p + 4 * BEAT, [1, 4]);
  await page('solo([])');

  await page('loop([50, 53])');
  await rig.ask('bench.seek(50)');
  now = await mark();
  await sleep(5000);
  end = await mark();
  await same('循环三拍，接口逐点对得上', now.c, end.c, (c) => ((c - now.c + now.p - 50 * BEAT) % (3 * BEAT)) + 54 * BEAT);
  await page('loop(null)');

  // 一块要不到：第三条轨的第 68～70 秒。离刚才放的地方远，还没取过。
  broken = { key: keys[2].key, at: keys[2].from + 34 * 2 * RATE * keys[2].channels * 2 };
  await rig.ask('bench.seek(131)'); // 现在的第 131 拍是录音的第 135 拍，67.5 秒
  now = await mark();
  await sleep(4000);
  end = await mark();
  check(end.gaps.length === 1 && end.gaps[0].track === 't3' && end.gaps[0].span.join() === '132,136', '一块要不到：报的是哪条轨、哪两秒', JSON.stringify(end.gaps));
  await same('只有那条轨缺那两秒', now.c, end.c, (c, n) => { const p = c - now.c + now.p + 4 * BEAT; return n === 2 && p >= 68 * RATE && p < 70 * RATE ? null : p; });
  broken = null;

  // 走开、回来。
  await rig.ask('bench.seek(80)');
  await sleep(500);
  now = await mark();
  await rig.away(true);
  await rig.until('停了', () => mark().then(({ power }) => power === 'suspended'), 3000);
  const gone = await mark();
  await sleep(4000);
  const still = await mark();
  check(still.p === gone.p && still.playing, '走开就停在原处', `第 ${(still.p / BEAT).toFixed(2)} 拍`);
  await rig.away(false);
  await rig.until('接上了', () => mark().then(({ p }) => p > gone.p + RATE), 5000);
  end = await mark();
  check(end.gaps.length === 0, '回来自己接上，没有缺口');
  await same('走开前后接得上，一个采样不差', now.c, end.c, (c) => c - now.c + now.p + 4 * BEAT);

  if (WEBKIT) { // 系统把声音停住、放开
    await rig.page.act({ type: 'media', how: 'stop' });
    await sleep(1500);
    const stopped = await mark();
    await rig.page.act({ type: 'media', how: 'go' });
    await rig.until('系统放开以后接上', () => mark().then(({ p }) => p > stopped.p + RATE / 2), 5000);
    check(true, '系统停住再放开，自己接上', stopped.power);
  }

  for (let n = 0; n < 50; n += 1) { await page(`seek(${(n * 37) % 160})`); await sleep(40); }
  const last = await rig.ask('bench.seek(44)');
  check(last < 300, '连着拖五十次，末了那下照样 0.3 秒内出声', `${last} 毫秒`);
  now = await mark();
  await sleep(600);
  end = await mark();
  await same('连着拖五十次以后照样对', now.c, end.c, (c) => c - now.c + now.p + 4 * BEAT);
  await page('pause()');
  await sleep(700);
  const [started, ended] = await rig.ask('[rig.started, rig.ended]');
  check(started > 100 && started === ended, '停下以后，起过的源全放完了，没有占着内存的', `起了 ${started} 个，放完 ${ended} 个`);

  const shape = await rig.ask(`bench.page.peaks('${sha(sounds[0])}').then(({ pairs, seconds, perSecond }) => [pairs.length, pairs.byteLength, seconds, perSecond, Math.max(...pairs)])`);
  check(shape[0] === SECONDS * 200 && shape[2] === SECONDS && shape[4] > 1500, '波形取得到', `${SECONDS} 秒 ${shape[1]} 字节`);
  const said = await rig.ask('bench.said'), errors = await rig.ask('rig.errors');
  check(said.length === 0 && errors.length === 0, '页面没有报错', JSON.stringify([said, errors]));
  check(await rig.ask('bench.made') === 1, '走带从头到尾是同一个');
} finally {
  await rig.close();
  unregister();
  await rm(state, { recursive: true, force: true });
}
console.log(`${WEBKIT ? 'WebKit' : 'Chrome'}：${bad.length === 0 ? '都对' : `不对 ${bad.length} 处：${bad.join('；')}`}`);
process.exit(bad.length === 0 ? 0 : 1);
