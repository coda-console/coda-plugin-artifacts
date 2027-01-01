// 音乐页面的走查（头一趟）：真的插件模块、真的宿主页、真的编辑器产物，合成的工程。
// 用法：node scripts/harness-music.mjs [--ios] [--width=390] [--height=760] [--dark] [--speed] [--shots=目录]。--speed 只量四十条轨、两千个片段横着走。
// 模块还没有给音乐接 /made（转录音），这里照 harness-sound.mjs 补上那两项；接好以后这几行就用不着了。
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { registerFormat } from '../plugin/lib/formats/index.mjs';
import { musicFormat } from '../plugin/lib/formats/music.mjs';
import { soundBusy, soundOf } from '../plugin/lib/music/sound.mjs';
import { crowd, single, song } from './music-bench.mjs';
import { sleep, soundRig } from './sound-rig.mjs';

const has = (name) => process.argv.includes(`--${name}`), given = (name, other) => process.argv.find((one) => one.startsWith(`--${name}=`))?.slice(name.length + 3) ?? other;
const IOS = has('ios'), DARK = has('dark'), width = Number(given('width', IOS ? 390 : 1180)), height = Number(given('height', IOS ? 760 : 800)), SHOTS = given('shots', null);
const bad = [];
const check = (ok, what, more = '') => {
  console.log(`${ok ? '✔' : '✖'} ${what}${more === '' ? '' : `：${more}`}`);
  if (!ok) bad.push(what);
};

const state = await mkdtemp(join(tmpdir(), 'coda-artifacts-music-state-'));
/** 接下来几次转录音是做不成的。 */
let failing = 0;
const made = async (body, documents, hand) => {
  if (failing > 0) throw new Error(`走查：还要做不成 ${(failing -= 1)} 次`);
  return soundOf(documents, body.media, hand);
};
const unregister = musicFormat.made ? () => {} : registerFormat({ ...musicFormat, made, busy: (store) => soundBusy(store) });
const rig = await soundRig({ state, width, height, touch: IOS, dark: DARK });
const M = 'window.__codaArtifacts.music';
/** 框里的一点换成页面上的：框不一定贴着左上角。 */
let corner = [0, 0];
const at = ([x, y]) => ({ x: corner[0] + x, y: corner[1] + y });
const layout = (code) => rig.ask(`((l) => ${code})(${M}.layout())`);
const now = () => rig.ask(`${M}.state()`);
const errors = () => rig.ask('window.rig.errors');
/** 除了请模块转录音，凡是往上交的都算：改文件、说话、报圈着哪。 */
const writes = () => rig.requests.filter(({ path, method }) => method !== 'GET' && !path.endsWith('/made')).map(({ path }) => path.split('/').filter((step) => step && !/^[0-9a-f]{20,}$/.test(step)).slice(1).join('/'));
async function visit(path) {
  await rig.visit(path);
  await rig.until('音乐画出来了', () => rig.ask(`Boolean(${M} && ${M}.painted() > 0)`, 4000).catch(() => false), 30_000);
  corner = JSON.parse(await rig.page.evaluate("(() => { const r = document.getElementById('view').getBoundingClientRect(); return JSON.stringify([r.x, r.y]); })()"));
  await rig.until('波形都到了', async () => { const before = await rig.ask(`${M}.painted()`); await sleep(400); return before === await rig.ask(`${M}.painted()`); }, 30_000);
}
async function shot(name) {
  if (!SHOTS) return;
  await mkdir(SHOTS, { recursive: true });
  await writeFile(join(SHOTS, `${IOS ? 'ios' : 'mac'}${width}-${DARK ? 'dark' : 'light'}-${name}.png`), await rig.page.shot());
}
/** 一指划：按下、分几步挪、抬起。 */
async function swipe([x, y], dx, { rest = 0 } = {}) {
  const points = (px) => [[at([px, y]).x, at([px, y]).y]];
  await rig.page.act({ type: 'touch', how: 'touchStart', points: points(x) });
  for (let i = 1; i <= 8; i += 1) await rig.page.act({ type: 'touch', how: 'touchMove', points: points(x + (dx * i) / 8) });
  if (rest) await sleep(rest);
  await rig.page.act({ type: 'touch', how: 'touchEnd', points: [] });
}

/** 一帧一帧横着走，量每帧画多久。 */
async function speed() {
  await writeFile(join(rig.workspace, '很多.dawproject'), crowd());
  await visit('很多.dawproject');
  const lanes = await layout('({ seen: l.seen().length, blocks: l.seen().reduce((n, { blocks }) => n + blocks.length, 0), lane: l.lane, tall: l.tall })');
  /** `wheel(第几帧)` → 这一帧的滚轮；不给就什么都不动，当底数。机器忙时两帧之间隔多久说明不了页面，看自己画一帧用多久。 */
  const run = (wheel) => rig.ask(`new Promise((done) => {
    const box = document.querySelector('.ms-stage'), wheel = ${wheel}, gaps = [], spent = [];
    let last = 0, n = 0;
    const step = (time) => {
      if (last) gaps.push(time - last);
      last = time;
      if (wheel && n > 1) spent.push(${M}.spent());
      if (n++ >= 120) return done({ gaps, spent });
      if (wheel) box.dispatchEvent(new WheelEvent('wheel', { clientX: 300, clientY: 200, bubbles: true, cancelable: true, ...wheel(n) }));
      requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
  })`);
  const rank = (list, k) => list.toSorted((a, b) => a - b)[Math.floor((list.length - 1) * k)].toFixed(1);
  console.log(`四十条轨、两千个片段：眼前 ${lanes.seen} 条轨、${lanes.blocks} 个片段，轨高 ${lanes.lane}`);
  for (const [what, wheel] of [['什么都不动', null], ['横着走', '(n) => ({ deltaX: n % 60 < 30 ? 24 : -24 })'], ['上下滚', '(n) => ({ deltaY: n % 40 < 20 ? 12 : -12 })'], ['缩放', '(n) => ({ metaKey: true, deltaY: n % 40 < 20 ? -30 : 30 })']]) {
    const { gaps, spent } = await run(wheel);
    console.log(`  ${what}：${spent.length ? `画一帧中位 ${rank(spent, 0.5)}、第 95 百分位 ${rank(spent, 0.95)}、最慢 ${rank(spent, 1)} 毫秒；` : ''}两帧之间中位 ${rank(gaps, 0.5)} 毫秒`);
  }
  await shot('四十条轨');
}

async function walk() {
  await writeFile(join(rig.workspace, '小样 3.dawproject'), song());
  await visit('小样 3.dawproject');
  const opened = writes().length;
  await shot('1-打开');
  const first = await layout('({ seen: l.seen().map(({ blocks }) => blocks.length), head: l.head, lane: l.lane, view: l.view, lines: l.lines().filter(({ say }) => say).length, body: l.body })');
  check(first.seen.length === 8, '八条轨都在眼前', `轨名列 ${first.head}，轨高 ${first.lane}，片段 ${first.seen.join('、')}，尺子上 ${first.lines} 个数`);
  const names = await rig.ask("[...document.querySelectorAll('.ms-head')].map((one) => one.textContent)");
  check(names.join() === '鼓,贝斯,吉他,键盘,主唱,和声,弦乐,氛围', '轨名照原件的次序', names.join('、'));
  /** 一条轨的第几拍到第几拍，画布上有几种颜色的像素：空的轨只有底色和格线。 */
  const ink = (lane, from, to) => rig.ask(`((l) => { const c = document.querySelector('.ms-canvas'), k = c.width / c.clientWidth, d = c.getContext('2d').getImageData(l.x(${from}) * k, (l.y(${lane}) + 16) * k, (l.x(${to}) - l.x(${from})) * k, (l.lane - 20) * k).data, seen = new Map(); for (let i = 0; i < d.length; i += 4) { const s = d[i] + ',' + d[i + 1] + ',' + d[i + 2] + ',' + d[i + 3]; seen.set(s, (seen.get(s) ?? 0) + 1); } const all = [...seen.values()]; return { kinds: seen.size, most: Math.max(...all) / (d.length / 4) }; })(${M}.layout())`);
  const [drums, empty] = [await ink(0, 1, 7), await ink(1, 1, 7)];
  check(drums.kinds > 3 && drums.most < 0.97 && empty.most > 0.85, '有片段的地方画着波形，空着的地方没有', `鼓 ${drums.kinds} 种颜色，空处占 ${(empty.most * 100).toFixed(0)}% 是底`);
  if (first.view.scale * 2 * 48 < 2000) check(Math.abs(await layout('l.x(0)') - first.head) < 0.01, '从头看起');

  // 缩放、走
  const spot = [first.head + 150, first.body.y + first.lane * 1.5];
  if (IOS) {
    await swipe([300, spot[1]], -160, { rest: 200 });
    const moved = (await layout('l.view.from')) - first.view.from;
    check(Math.abs(moved * first.view.scale - 160) < 12, '一指横着划是走，划多少走多少', `走了 ${(moved * first.view.scale).toFixed(1)} 点`);
    // 机器一忙，抬手比最后一挪晚到，那就是停住了再松手，不该滑：换一下再来。
    let slid = 0;
    for (let n = 0; n < 4 && slid < 5; n += 1) {
      const from = await layout('l.view.from');
      await swipe([250, spot[1]], -60);
      await sleep(700);
      slid = ((await layout('l.view.from')) - from) * first.view.scale - 60;
    }
    check(slid > 5, '松手还滑一点', `又走了 ${slid.toFixed(0)} 点`);
    const before = await layout(`({ at: l.at(200), scale: l.view.scale })`);
    const fingers = (d) => [[at([200 - d, spot[1]]).x, at([0, spot[1]]).y], [at([200 + d, spot[1]]).x, at([0, spot[1]]).y]];
    await rig.page.act({ type: 'touch', how: 'touchStart', points: fingers(40) });
    for (let d = 45; d <= 80; d += 5) await rig.page.act({ type: 'touch', how: 'touchMove', points: fingers(d) });
    await rig.page.act({ type: 'touch', how: 'touchEnd', points: [] });
    const after = await layout(`({ at: l.at(200), scale: l.view.scale })`);
    check(Math.abs(after.scale / before.scale - 2) < 0.1 && Math.abs(after.at - before.at) < 0.6, '两指捏开一倍就大一倍，手底下那一刻不动', `${(after.scale / before.scale).toFixed(2)} 倍，差 ${Math.abs(after.at - before.at).toFixed(3)} 拍`);
  } else {
    const aim = await layout(`l.at(${spot[0]})`);
    for (let i = 0; i < 5; i += 1) await rig.ask(`document.querySelector('.ms-stage').dispatchEvent(new WheelEvent('wheel', { deltaY: -120, metaKey: true, clientX: ${spot[0]}, clientY: ${spot[1]}, bubbles: true, cancelable: true }))&&0`);
    const big = await layout(`({ at: l.at(${spot[0]}), scale: l.view.scale, from: l.view.from })`);
    check(big.scale > first.view.scale * 2 && Math.abs(big.at - aim) < 1e-6, '⌘ 滚轮放大，指针底下那一刻不动', `${(big.scale / first.view.scale).toFixed(2)} 倍`);
    await rig.page.act({ type: 'wheel', ...at(spot), by: 200 });
    await rig.until('走了', async () => (await layout('l.view.from')) > big.from + 1);
    check(true, '滚轮是走', `走到第 ${(await layout('l.view.from')).toFixed(1)} 拍`);
  }
  await shot('2-放大');
  // 双击空处回到整首
  const twice = async (p) => { for (let n = 1; n <= 2; n += 1) { await (IOS ? rig.page.act({ type: 'click', ...at(p) }) : rig.page.act({ type: 'click', ...at(p), shift: true, count: n })); await sleep(60); } await sleep(500); };
  await twice([first.head + 40, await layout('l.body.y + l.body.h + 12')]);
  const whole = await layout('({ now: l.view.scale, all: l.all().scale })');
  check(Math.abs(whole.now / whole.all - 1) < 1e-6, '双击空处看全部', `一拍 ${whole.now.toFixed(2)} 点，整首是 ${whole.all.toFixed(2)}`);

  check((await layout('l.seen()[6].blocks.map(({ hollow }) => hollow)')).join() === 'true', '音符那条是空心的');

  // 放
  const go = await rig.ask("(() => { const find = (n) => { for (const e of n.querySelectorAll('*')) { if (e.classList.contains('td-play')) return e; if (e.shadowRoot) { const got = find(e.shadowRoot); if (got) return got; } } return null; }; const r = find(document).getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2]; })()");
  await rig.page.act({ type: 'click', ...at(go) });
  await rig.until('放起来了', async () => { const s = await now(); return s.playing && !s.waiting && s.at > 0.5; });
  const began = { ...(await now()), painted: await rig.ask(`${M}.painted()`) };
  await sleep(1500);
  const later = { ...(await now()), painted: await rig.ask(`${M}.painted()`) };
  check(later.at - began.at > 2 && later.at - began.at < 4.5, '放起来了，一秒两拍', `走了 ${(later.at - began.at).toFixed(2)} 拍`);
  check(later.painted === began.painted, '放着的时候轨一次都没重画', `${later.painted - began.painted} 次`);
  const needle = await rig.ask(`(() => { const r = document.querySelector('.ms-now').getBoundingClientRect(); return Math.abs(r.x + 1 - ${M}.layout().x(${M}.state().at)); })()`);
  check(needle < 3, '播放头在版面说的那儿', `差 ${needle.toFixed(2)} 点`);
  check((await rig.ask('(async () => { await rig.sent; return rig.started; })()')) > 0, '真的起了声音');
  await shot('3-放着');
  if (!IOS) {
    await rig.page.act({ type: 'click', ...at(await layout('[l.head + 200, l.body.y + l.body.h + 10]')) });
    await rig.page.act({ type: 'key', key: ' ' });
    await sleep(200);
    check(!(await now()).playing, '空格停住');
  }
  const target = await layout('(() => { const at = Math.round(l.at(l.head + 120)); return { at, spot: [l.x(at), l.ruler.y + 8] }; })()');
  await rig.page.act({ type: 'click', ...at(target.spot) });
  await sleep(150);
  const sought = await now();
  check(Math.abs(sought.at - target.at) < (sought.playing ? 1.5 : 0.2), '点尺子，换到那儿听', `点第 ${target.at} 拍，到了第 ${sought.at.toFixed(2)} 拍`);

  check(writes().length === opened, '走、缩放、放、换到那儿听，什么都没往上交', writes().slice(opened).join('、') || `打开时宿主自己交过 ${opened} 条：${writes().join('、') || '没有'}`);
  await writeFile(join(rig.workspace, '哼的旋律.wav'), single());
  failing = 1;
  await visit('哼的旋律.wav');
  const alone = await layout('({ head: l.head, rows: l.seen().length, hidden: document.querySelector(".ms-heads").hidden, right: l.x(1e9) > 0 })');
  check(alone.rows === 1 && alone.hidden, '单条录音：一条波形，没有轨名列');
  const drawn = async () => (await ink(0, 1, 3)).most < 0.97;
  const without = await drawn();
  await rig.until('波形又要了一次', drawn, 9000).then(() => true, () => false).then((again) => check(!without && again, '波形头一次没要到，过几秒自己再要'));
  await shot('4-单条录音');
  check((await errors()).length === 0, '页面里没有报错', (await errors()).join('；').slice(0, 400));
}

try {
  await (has('speed') ? speed() : walk());
} catch (error) {
  // 卡在哪一步，画面和页里的报错一起留下来。
  bad.push(error.message);
  console.error(error, rig.page?.problems, await rig.ask('({ errors: window.rig?.errors, words: document.body.innerText.slice(0, 300) })', 3000).catch((other) => other.message));
  await shot('卡住');
} finally {
  await rig.close();
  unregister();
  await rm(state, { recursive: true, force: true });
}
console.log(bad.length === 0 ? '都对' : `没过的 ${bad.length} 条：${bad.join('；')}`);
process.exit(bad.length === 0 ? 0 : 1);
