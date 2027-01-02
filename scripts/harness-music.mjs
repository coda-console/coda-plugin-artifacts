// 音乐页面的走查：真的插件模块、真的宿主页、真的编辑器产物，合成的工程。
// 用法：node scripts/harness-music.mjs [--ios] [--width=390] [--height=760] [--dark] [--speed] [--only=look,talk,请助手（或 请助手整首,请助手指着,请助手放着,请助手挑毛病,请助手单条,请助手让开）,方案,看旧版,剪,挪,断网,助手插手,正拖着,动不了,音量,单条,change,swap,back,home] [--shots=目录]。--speed 只量四十条轨、两千个片段横着走。
// 格式包了一层：转录音能做不成几次，录音能当没留着。别的都是产品那一份。
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { registerFormat } from '../plugin/lib/formats/index.mjs';
import { musicFormat } from '../plugin/lib/formats/music.mjs';
import { index } from '../plugin/lib/music/documents.mjs';
import { project } from '../plugin/lib/timeline/plan.mjs';
import { record } from '../plugin/lib/timeline/record.mjs';
import { sameComposer } from './composer-shape.mjs';
import { crowd, single, song } from './music-bench.mjs';
import { handSteps } from './music-hands.mjs';
import { askSteps } from './music-steps-ask.mjs';
import { SESSION, sleep, soundRig } from './sound-rig.mjs';

const has = (name) => process.argv.includes(`--${name}`), given = (name, other) => process.argv.find((one) => one.startsWith(`--${name}=`))?.slice(name.length + 3) ?? other;
const IOS = has('ios'), DARK = has('dark'), width = Number(given('width', IOS ? 390 : 1180)), height = Number(given('height', IOS ? 760 : 800)), SHOTS = given('shots', null), ONLY = given('only', null)?.split(',');
const bad = [];
const check = (ok, what, more = '') => {
  console.log(`${ok ? '✔' : '✖'} ${what}${more === '' ? '' : `：${more}`}`);
  if (!ok) bad.push(what);
};

const state = await mkdtemp(join(tmpdir(), 'coda-artifacts-music-state-'));
/** 接下来几次转录音是做不成的。 */
let failing = 0;
/** 这段录音没留着：转它的都答没有了。 */
let lost = null;
const unregister = registerFormat({
  ...musicFormat,
  async made(...given) {
    if (failing > 0) throw new Error(`走查：还要做不成 ${(failing -= 1)} 次`);
    if (lost !== null && given[0]?.media === lost) return { problem: 'missing', say: '这段录音没有留着' };
    return musicFormat.made(...given);
  },
});
const rig = await soundRig({ state, width, height, touch: IOS, dark: DARK });
/** 页里找钮、找字都进影子树，只认看得见的。 */
const TOOLS = `(() => {
  window.find = (q, all) => { const got = [], walk = (n) => { for (const e of n.querySelectorAll('*')) { if (e.shadowRoot) walk(e.shadowRoot); if (e.matches(q)) got.push(e); } }; walk(document); const on = got.filter((e) => { const r = e.getBoundingClientRect(), s = getComputedStyle(e); return r.width > 0 && r.height > 0 && s.visibility !== 'hidden' && s.opacity !== '0'; }); return all ? on : on[0]; };
  window.named = (t) => find('button', true).find((e) => e.textContent.trim() === t || e.getAttribute('aria-label') === t);
  window.middle = (e) => { if (!e) return null; const r = e.getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2]; };
  window.words = () => find('*', true).flatMap((e) => [...e.childNodes].filter((c) => c.nodeType === 3).map((c) => c.data)).join('|');
  window.touchable = (e, spot = middle(e)) => { if (!spot) return null; for (let n = e; n; n = n.parentElement ?? n.getRootNode().host) if (Number(getComputedStyle(n).opacity) < 0.9) return null; let top = document.elementFromPoint(...spot); while (top?.shadowRoot?.elementFromPoint(...spot) && top.shadowRoot.elementFromPoint(...spot) !== top) top = top.shadowRoot.elementFromPoint(...spot); return e.contains(top) ? spot : null; };
  /** 标记正中被旁边那颗挡着，就点露着的左边。 */
  window.showing = (e) => touchable(e) ?? (e && touchable(e, [e.getBoundingClientRect().x + 8, middle(e)[1]]));
  return true;
})()`;
const M = 'window.__codaArtifacts.music';
/** 框里的一点换成页面上的：框不一定贴着左上角。 */
let corner = [0, 0];
const at = ([x, y]) => ({ x: corner[0] + x, y: corner[1] + y });
const layout = (code) => rig.ask(`((l) => ${code})(${M}.layout())`);
const now = () => rig.ask(`${M}.state()`);
const errors = () => rig.ask('window.rig.errors');
/** 除了请模块转录音，凡是往上交的都算：改文件、说话、报圈着哪。 */
const writes = () => rig.requests.filter(({ path, method }) => method !== 'GET' && !path.endsWith('/made')).map(({ path }) => path.split('/').filter((step) => step && !/^[0-9a-f]{20,}$/.test(step)).slice(1).join('/'));
/** 做 `run` 的前后往上交了什么：等前头的都交完再做，做完也等一等。 */
async function handed(run) {
  await sleep(900);
  const before = writes().length;
  await run();
  await sleep(900);
  return writes().slice(before);
}
/** 刚画出来时页上的字：打开时说的那句只闪一会儿。 */
let greeted = [];
async function visit(path, more) {
  await rig.visit(path, more);
  await rig.ask(TOOLS);
  await rig.until('音乐画出来了', () => rig.ask(`Boolean(${M} && ${M}.painted() > 0)`, 4000).catch(() => false), 30_000);
  greeted = await hinted();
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
  // 页面头一次得到焦点时，宿主照规矩记一次停在哪：先点一下空处，让它记完。
  await rig.page.act({ type: 'click', ...at(await layout('[l.head + 60, l.body.y + l.body.h + 10]')) });
  await sleep(900);
  let opened = writes().length;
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
    for (let n = 0; n < 10 && slid < 5; n += 1) {
      const from = await layout('l.view.from');
      await swipe([n % 2 ? 190 : 250, spot[1]], n % 2 ? 60 : -60); // 一来一回，走不到头
      await sleep(700);
      slid = Math.abs((await layout('l.view.from')) - from) * first.view.scale - 60;
      // 机器再忙一点，按下到头一挪隔了 350 毫秒，那就是按住起圈：放下、重来，圈着哪报上去的那几条不算在这一段里。
      if ((await chosen()).length > 0) {
        console.log(`  第 ${n + 1} 次划慢了，成了按住：放下重来`);
        await click(await layout('[l.head + 60, l.body.y + l.body.h + 10]'), {}, 900);
        opened = writes().length;
        slid = 0;
      }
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
  await click(await rig.ask("middle(find('.td-play'))"), {}, 0);
  await rig.until('放起来了', async () => { const s = await now(); return s.playing && !s.waiting && s.at > 0.5; });
  const began = { ...(await now()), painted: await rig.ask(`${M}.painted()`) };
  await sleep(1500);
  const later = { ...(await now()), painted: await rig.ask(`${M}.painted()`) };
  check(later.at - began.at > 2 && later.at - began.at < 4.5, '放起来了，一秒两拍', `走了 ${(later.at - began.at).toFixed(2)} 拍`);
  check(later.painted === began.painted, '放着的时候轨一次都没重画', `${later.painted - began.painted} 次`);
  // 页面画完那一帧当场量：隔一会儿再量，量到的是机器慢了多少。
  const needle = await rig.ask(`new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(() => { const r = document.querySelector('.ms-now').getBoundingClientRect(); done(Math.abs(r.x + 1 - ${M}.layout().x(${M}.state().at))); })))`);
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
  await circle([10, 0], [20, 0]);
  check((await chosen())[0]?.name === '10–20 秒', '单条录音上圈的说几秒到几秒', (await chosen())[0]?.name);
  await shot('4-单条录音');
  // 关掉再开：还在原来看着、听着的地方
  await rig.ask(`(${M}.showing([{ now: [60, 70] }]), ${M}.tracks.seek(64), true)`);
  await sleep(600);
  const stood = await layout('l.view');
  await rig.away(true);
  await sleep(900);
  await visit('哼的旋律.wav', { keeps: true });
  const again = await layout('l.view');
  check(Math.abs(again.from - stood.from) < 0.5 && Math.abs(again.scale / stood.scale - 1) < 0.01 && Math.abs((await now()).at - 64) < 0.5, '关掉再开，还在原来看着、听着的地方', `${J(again)} ${(await now()).at}`);
  check((await errors()).length === 0, '页面里没有报错', (await errors()).join('；').slice(0, 400));
}

/* ---- 手 ---- */

const J = JSON.stringify;
const spotOf = (beat, lane) => layout(`[l.x(${beat}), ${lane < 0 ? 'l.ruler.y + l.ruler.h / 2' : `l.y(${lane}) + l.lane / 2`}]`);
const click = async (p, more = {}, wait = 300) => { await rig.page.act({ type: 'click', ...at(p), ...more }); await sleep(wait); };
/** 页上名字是 `label` 的那颗，框里的坐标。 */
const press = async (label, wait = 350) => {
  let was = '';
  // 有的是滑进来、淡进来的：停稳了、点得着了再点。
  await click(await rig.until(`有「${label}」这颗`, async () => { const spot = await rig.ask(`touchable(named(${J(label)}))`), same = spot && J(spot) === was; was = J(spot); if (!same) await sleep(80); return same && spot; }), {}, wait);
};
const there = (label) => rig.ask(`Boolean(named(${J(label)}))`);
/** 让这一段到眼前：窄屏一屏放不下。 */
const bring = async (from, to) => { if (await layout(`l.x(${from}) < l.head || l.x(${to}) > l.body.x + l.body.w - 30`)) { await rig.ask(`(${M}.showing([{ now: [${from}, ${to}] }]), true)`); await sleep(500); } };
/** 圈一段：Mac 直接拖，iPhone 按住再拖。 */
async function circle([from, top], [to, bottom]) {
  await bring(Math.max(0, from - 4), to + 4);
  const [a, b] = [await spotOf(from + 0.15, top), await spotOf(to - 0.15, bottom)];
  const points = (k) => [at([a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k])].map(({ x, y }) => [x, y]);
  if (IOS) {
    await rig.page.act({ type: 'touch', how: 'touchStart', points: points(0) });
    await sleep(500);
    for (let i = 1; i <= 6; i += 1) await rig.page.act({ type: 'touch', how: 'touchMove', points: points(i / 6) });
    await rig.page.act({ type: 'touch', how: 'touchEnd', points: [] });
  } else {
    const [[x, y], [toX, toY]] = [points(0)[0], points(1)[0]];
    await rig.page.act({ type: 'drag', x, y, toX, toY });
  }
  await sleep(400);
}
/** 圈着的、正说着的、助手指着的现在亮在哪：{ look, now: [[起, 止], …], tracks }。 */
const lit = (look) => rig.ask(`${M}.lit().filter((one) => one.look === ${J(look)}).map(({ targets }) => ({ now: targets.map((one) => one.now), tracks: [...new Set(targets.flatMap((one) => one.track ?? []))] }))`);
const chosen = () => rig.ask(`${M}.chosen().map((one) => ({ name: ${M}.places.name(one), ...JSON.parse(one) }))`);
const boxes = (look) => rig.ask(`find('.ms-box[data-look=${look}]', true).map((e) => { const r = e.getBoundingClientRect(); return [r.x, r.y, r.width, r.height].map(Math.round); })`);
const hinted = () => rig.ask("find('*', true).flatMap((e) => [...e.childNodes].filter((c) => c.nodeType === 3).map((c) => c.data.trim())).filter(Boolean)");
const says = (text, ms = 4000) => rig.until(`说「${text}」`, async () => (await hinted()).some((one) => one.includes(text)), ms).then(() => true, () => false);
const clear = async () => { for (let n = 0; n < 3; n += 1) await rig.ask(`(${M}.chosen().length > 0 || ${M}.remarks.talking().length > 0) && (${M}.remarks.dismiss(), true)`); if ((await chosen()).length > 0) await click(await layout(`[l.head + 60, l.body.y + l.body.h + ${IOS ? 38 : 10}]`)); }; // iPhone 上选中条压着轨底下那一点
async function say() {
  await press('说一句');
  await rig.until('留话框出来了', () => rig.ask('Boolean(find(\'[data-cds="CommentComposer"]\'))'));
  await sleep(300);
}
/** 写好交给助手；`keep`：先记下，不交。 */
async function send(text, keep = false) {
  await rig.page.act({ type: 'text', text });
  await sleep(200);
  const spot = await rig.ask(keep ? "middle(find('button', true).find((e) => e.textContent.trim() === '先记下'))" : 'middle(find(\'[data-cds-part="send"]\'))');
  if (keep && !spot) throw new Error('没有「先记下」');
  if (spot) await click(spot, {}, 500);
  else await rig.page.act({ type: 'key', key: 'Enter' });
  await rig.until(`「${text}」交上了`, () => threads().then((all) => all.some((one) => one.last?.text === text)));
  await sleep(300);
}
let file = '合唱.dawproject';
const threads = async () => (await rig.tool('threads', { file, status: 'all' })).threads;
const idOf = async (path = file) => (await rig.plugin.buffer.open({ session: SESSION, path })).id;
const about = async (text) => rig.plugin.comments.thread(await idOf(), (await threads()).find((one) => one.last?.text === text).id);
/** 点开那条批注，和人一样：`by` 是 'pin' 点画面上的，是 'row' 从批注列表里点它那一行。画面上的：交给助手、小条还在的不另画标记，点那条小条；别的点它那颗标记。 */
async function goBack(text, by = 'pin') {
  await rig.ask(`(${M}.remarks.putAway(), true)`);
  await sleep(300);
  if (by === 'pin') {
    const { id, location } = await about(text), { hear, words, ...bare } = location;
    await rig.ask(`((found) => (found && ${M}.showing([found.now ? { now: found.now } : found]), true))(${M}.places.where(${J(J(bare))}))`);
    await sleep(500);
    const [strip, pin] = await rig.ask(`['.ask-strip[data-thread="${id}"]', '[data-comment-pin="${id}"]'].map((one) => Boolean(find(one)))`);
    check(strip !== pin, `「${text}」在画面上只有一样：小条还在就是小条，不在就是标记`, strip ? '小条' : pin ? '标记' : '都没有');
    await click(await rig.until(`画面上点得着「${text}」`, () => rig.ask(`touchable(find('[data-comment-pin="${id}"]') ?? find('.ask-strip[data-thread="${id}"] .ask-say'))`)), {}, 600);
  } else {
    // 画面上的标记名字也以「批注」开头，跳过它们；iPhone 上钮的字只有个数。Mac 上列表一直开着，再按就收了。
    if (!(await rig.ask(`${M}.remarks.comments.store.getState().listOpen`))) await click(await rig.until('有批注那颗', () => rig.ask("middle(find('button', true).find((e) => !e.hasAttribute('data-comment-pin') && /^批注\\s*\\d*$/.test(e.getAttribute('aria-label') || e.textContent.trim())))")), {}, 600);
    await click(await rig.until(`列表里有「${text}」`, () => rig.ask(`touchable(find('*', true).filter((e) => e.children.length === 0 && e.textContent.includes(${J(text)})).at(-1))`)), {}, 700);
  }
}
/** 照模块手上的文档现算的编排。 */
async function plans(path) {
  const documents = new Map((await rig.plugin.buffer.snapshot(await idOf(path))).documents.map(({ path, data }) => [path, data]));
  const had = [...documents].filter(([path]) => path.startsWith('edits/')).map(([, edit]) => edit);
  return { ...project(index(documents), had), edits: had };
}
/** 助手剪一刀、挪一段：真的写进这份文件。 */
let edits = 0;
async function change(ask) {
  const plan = await plans(), id = await idOf(), edit = record(plan, ask, `e${edits += 1}`, plan.edits), before = await rig.ask(`${M}.tracks.version()`);
  await rig.plugin.buffer.write(id, [{ op: 'set', path: `edits/${edit.id}`, data: edit }], { actor: 'agent', session: SESSION });
  await rig.until('页面换上了新的一版', () => rig.ask(`${M}.tracks.version() > ${before}`));
  await sleep(250);
}
const spans = (all) => all.flatMap(({ now: list }) => list.map(([from, to]) => `${from}–${to}`)).join('、');

/** 圈、说、再指一处、循环、独听、助手指过来。 */
async function talk() {
  await writeFile(join(rig.workspace, file), song());
  await visit(file);
  check(greeted.some((one) => one.includes('插件和效果不会执行')), '挂着效果的工程，打开时说一次');

  // 点一段、点空心的、拖边线
  await bring(64, 72);
  await click(await spotOf(64, 2));
  check((await chosen())[0]?.name.startsWith('「扫弦」') && (await chosen())[0].clip, '点一段，圈着的是那一段', (await chosen())[0]?.name);
  await shot('0-点一段');
  await click(await layout('[l.head + 60, l.body.y + l.body.h + 10]'));
  check((await chosen()).length === 0, '点空处放下');
  await bring(36, 44);
  await click(await spotOf(40, 6));
  check(await says('这一段没有录音'), '点空心的那一段，说为什么不出声');
  await circle([64, 2], [72, 2]);
  await bring(64, 84);
  const [edge, farther] = [await spotOf(72, 2), await spotOf(79.8, 2)];
  if (IOS) await swipe(edge, farther[0] - edge[0], { rest: 200 });
  else await rig.page.act({ type: 'drag', ...at(edge), toX: at(farther).x, toY: at(farther).y });
  await sleep(300);
  check(spans(await lit('sel')) === '64–80', '拖圈好的边线改长短，另一头不动', spans(await lit('sel')));
  await clear();

  // 圈空白：贝斯第 41–48 拍什么都没有
  await circle([40, 1], [48, 1]);
  let [one] = await chosen();
  check(one?.name === '贝斯　第 11–12 小节' || one?.name === '贝斯　第 11 小节第 1 拍到第 12 小节第 4 拍', '圈空白也指得出是哪条轨哪段', one?.name ?? '什么都没圈着');
  check((await boxes('sel')).length === 1 && await there('说一句') && await there('循环') && !(await there('独听')), '选中条：循环、说一句、再指一处', `亮着 ${spans(await lit('sel'))}`);
  await shot('5-圈着一段');
  const [looping, soloing] = [[], []];
  looping.push(...await handed(() => press('循环')));
  await rig.until('循环着放', async () => { const s = await now(); return s.playing && s.loop?.join() === '40,48' && s.at >= 40 && s.at < 48; });
  check(true, '按循环：圈着的那一段循环起来，从头上放');

  // 整条轨：独听
  await click(await layout('[l.head / 4, l.y(4) + l.lane / 2]'));
  // 圈着一段时点轨名是加一条轨；先清掉再点。
  check((await chosen())[0]?.name.startsWith('贝斯、主唱'), '圈着一段时点轨名，是把那条轨加上', (await chosen())[0]?.name);
  await clear();
  await click(await layout('[l.head / 4, l.y(4) + l.lane / 2]'));
  check((await chosen())[0]?.name === '整条「主唱」' && await there('独听') && !(await there('循环')), '点轨名圈的是整条，选中条换成独听');
  await shot('6-圈着整条轨');
  soloing.push(...await handed(() => press('独听')));
  check((await now()).solo.join() === 't5', '按独听：只听这一条', (await now()).solo.join());
  check(await says('循环着第 11–12 小节，只听着主唱'), '底边上头常驻一句：循环着哪、只听着谁');
  check([...looping, ...soloing].length === 0, '按循环、按独听，什么都没往上交', [...looping, ...soloing].join('、'));

  // 说一句：带着循环和独听
  await circle([40, 4], [48, 4]);
  await say();
  check(await rig.ask("Boolean(find('[data-hearing]'))"), '留话框头上带着当时怎么听的', await rig.ask("find('[data-hearing]')?.textContent ?? ''"));
  // 照记下的尺寸量：改了窗口大小的不比。
  if (!process.argv.some((one) => /^--(?:width|height)=/.test(one))) {
    const other = await sameComposer((code) => rig.ask(code), `音乐 ${IOS ? 'iPhone' : 'Mac'} 空的`).then(() => '', (error) => error.message);
    check(other === '', '留话框的样子和记下的一样', other.slice(0, 400));
  }
  await shot('7-说一句');
  await send('这里气口断了');
  const thread = await about('这里气口断了');
  check(Boolean(thread.location.hear && thread.location.parts), '批注记着原件上的哪一段，和当时怎么听的', J(thread.location).slice(0, 220));
  const line = (await threads()).find((each) => each.last?.text === '这里气口断了');
  check(J(line).includes('tracks/t5[40b:48b]'), '助手读到的地址指着主唱那一段', J(line).slice(0, 300));

  await rig.ask(`(${M}.remarks.putAway(), true)`);
  await sleep(300);
  await press('都放开');
  let heard = await now();
  check(heard.loop === null && heard.solo.length === 0, '按「都放开」，循环和独听都没了');
  // 另一条：什么都没开着时说的
  await clear();
  await circle([64, 2], [72, 2]);
  await say();
  check(!(await rig.ask("Boolean(find('[data-hearing]'))")), '什么都没开着时，留话框头上没有那一颗');
  await send('这段扫弦轻一点');

  for (const [by, where] of [['pin', '画面上的标记'], ['row', '批注列表里那一行']]) {
    await goBack('这里气口断了', by);
    heard = await now();
    check(heard.loop?.join() === '40,48' && heard.solo.join() === 't5', `点${where}回到那条批注，循环和独听照着回来`, J([heard.loop, heard.solo]));
    await shot(`8-点回批注-${by}`);
    await goBack('这段扫弦轻一点', by);
    heard = await now();
    check(heard.loop === null && heard.solo.length === 0, `点${where}到那条没开着说的：都放开`, J([heard.loop, heard.solo]));
    await goBack('这里气口断了', by);
    heard = await now();
    check(heard.loop?.join() === '40,48' && heard.solo.join() === 't5', `从别的批注点${where}过来，也照着回来`, J([heard.loop, heard.solo]));
    await rig.ask(`(${M}.remarks.putAway(), true)`);
    await press('都放开');
  }
  if ((await now()).playing) await rig.ask(`(${M}.tracks.pause(), true)`);

  // 拖播放头：从指针那儿拖，再从时间条上拖
  await clear();
  await rig.ask(`(${M}.tracks.seek(12), ${M}.showing([{ now: [8, 24] }]), true)`);
  await sleep(500);
  const pull = async (a, b) => {
    if (!IOS) return rig.page.act({ type: 'drag', ...a, toX: b.x, toY: b.y });
    await rig.page.act({ type: 'touch', how: 'touchStart', points: [[a.x, a.y]] });
    for (let i = 1; i <= 6; i += 1) await rig.page.act({ type: 'touch', how: 'touchMove', points: [[a.x + ((b.x - a.x) * i) / 6, a.y + ((b.y - a.y) * i) / 6]] });
    await rig.page.act({ type: 'touch', how: 'touchEnd', points: [] });
  };
  const stops = [];
  const dragged = await handed(async () => {
    await pull(at(await spotOf(12, -1)), at(await spotOf(20, -1)));
    await sleep(300);
    stops.push((await now()).at);
    const [x, y, w] = await rig.ask("(() => { const r = find('.td-time [role=slider]').getBoundingClientRect(); return [r.x, r.y + r.height / 2, r.width]; })()");
    await pull(at([x + w * 0.25, y]), at([x + w * 0.6, y]));
    await sleep(300);
    stops.push((await now()).at, (96 * (w * 0.6 - 8)) / (w - 16));
  });
  check(Math.abs(stops[0] - 20) < 0.6 && Math.abs(stops[1] - stops[2]) < 1, '拖指针、拖时间条，播放头都跟着手', stops.map((one) => one.toFixed(1)).join('、'));
  check(dragged.length === 0 && (await chosen()).length === 0, '拖播放头，什么都没往上交', dragged.join('、'));

  // 再指一处
  await clear();
  await circle([8, 1], [16, 1]);
  await press('再指一处');
  await circle([72, 0], [80, 0]);
  check((await chosen()).length === 2, '再指一处：圈着两处', (await chosen()).map(({ name }) => name).join('；'));
  check((await rig.ask("find('.td-play')?.getBoundingClientRect().top ?? null")) === null || !IOS, '手机上「再指一处」那一条不压着时间条');
  await shot('9-再指一处');
  await say();
  await send('这两处拍子对不上');
  const both = await about('这两处拍子对不上');
  check(both.places?.length === 1, '一条批注说着两处', `${1 + (both.places?.length ?? 0)} 处`);
  await rig.ask(`(${M}.remarks.putAway(), true)`);
  await sleep(300);

  // 助手指过来：先放大、走开，让它不在眼前
  const look = async (beat) => { await rig.ask(`(() => { const l = ${M}.layout(), box = document.querySelector('.ms-stage').getBoundingClientRect(); for (let n = 0; n < 6; n += 1) document.querySelector('.ms-stage').dispatchEvent(new WheelEvent('wheel', { deltaY: -120, metaKey: true, clientX: box.x + l.x(${beat}), clientY: box.y + l.y(1), bubbles: true, cancelable: true })); return true; })()`); await sleep(500); };
  await look(4);
  const off = async (beat) => layout(`l.x(${beat}) > l.body.x + l.body.w || l.x(${beat}) < l.head`);
  check(await off(80), '先放大到开头，第 80 拍不在眼前');
  const from = writes().length;
  await rig.tool('point', { file, at: `${file}@1#tracks/t6[72b:88b]`, say: '和声从这里进来' });
  await rig.until('紫框亮了', async () => (await lit('point')).length > 0);
  check(spans(await lit('point')) === '72–88' && await off(80), '助手指过来：亮着，不把人的画面抢走', spans(await lit('point')));
  await shot('10-助手指着眼外');
  await click(await rig.until('边上有一颗', () => rig.ask("middle(find('[data-pointed], [data-pointed-chip], .fc-chip, .ca-pointed button, [data-out]'))")), {}, 800);
  check(!(await off(80)) && spans(await lit('point')) === '72–88', '点一下就到了那儿，紫框还亮着', spans(await lit('point')));
  await shot('11-助手指着');
  await click(await spotOf(80, 3), {}, 600); // 贝斯那儿手机上停着刚交的那条小条
  check((await lit('point')).length === 0, '点别处，收掉');
  check(writes().slice(from).every((path) => /point|focus|seen|boards\/keep/.test(path)), '助手指过来、走过去，没动文件', [...new Set(writes().slice(from))].join('、'));
  check((await errors()).length === 0, '页面里没有报错', (await errors()).join('；').slice(0, 400));
}

/** 放着时外面换了文件；旧版本。 */
async function changeIt() {
  file = '改着.dawproject';
  await writeFile(join(rig.workspace, file), song());
  await visit(file);
  await rig.ask(`(${M}.tracks.seek(20), true)`);
  await click(await rig.ask("middle(find('.td-play'))"));
  await rig.until('放起来了', async () => (await now()).playing);

  // 正写着的在前、圈着的在后：两样都要跟。
  await circle([24, 3], [40, 3]);
  await say();
  await rig.page.act({ type: 'text', text: '写了一半' });
  await sleep(300);
  await change({ do: 'cut', time: [4, 8] });
  check(spans(await lit('talk')) === '20–36', '放着时前头剪掉四拍：正写着的那一处跟着走', spans(await lit('talk')));
  // 走开就停在原处，回来接着放
  const left = (await now()).at;
  await rig.away(true);
  await sleep(700);
  const gone0 = await now();
  await sleep(500);
  check(Math.abs((await now()).at - gone0.at) < 0.01 && gone0.at - left < 3, '走开：停在原处', `${left.toFixed(1)} → ${(await now()).at.toFixed(1)}`);
  await rig.away(false);
  await rig.until('接着放', async () => (await now()).at > gone0.at + 0.2);
  check((await now()).playing, '回来：声音接着放', J(await now()).slice(0, 200));
  check((await rig.ask('find(\'[data-cds="CommentComposer"]\')?.textContent ?? ""')).includes('写了一半'), '写的字还在');
  await change({ do: 'move', time: [24, 28], to: 80 });
  const broken = await lit('talk');
  check(broken.length === 1 && broken[0].now.length >= 2, '中间挪走一截：断成几段，几段都亮', spans(broken));
  const drawn = await rig.ask(`${M}.layout().boxes(${M}.lit().find((one) => one.look === 'talk').targets).filter((box) => ${M}.layout().clip(box)).length`);
  check((await boxes('talk')).length === drawn && (IOS || drawn === 2), '画面上也是几块', J(await boxes('talk')));
  await shot('12-断成几段');
  await rig.ask(`(${M}.remarks.putAway(), true)`);
  await sleep(300);

  await circle([40, 2], [44, 2]);
  const was = spans(await lit('sel'));
  await change({ do: 'cut', time: [8, 12] });
  check(was === '40–44' && spans(await lit('sel')) === '36–40', '圈着的也跟着走', `${was} 到 ${spans(await lit('sel'))}`);
  const first = await rig.ask(`${M}.tracks.version()`);
  await change({ do: 'cut', time: [36, 40] });
  check((await chosen()).length === 0 && await says('这一处没了'), '圈着的整段剪掉了：放下，说「这一处没了」');

  // 正写着的那一处整个没了
  await circle([44, 0], [48, 0]);
  await say();
  await rig.page.act({ type: 'text', text: '这里太响' });
  await sleep(300);
  await change({ do: 'cut', time: [44, 48] });
  await sleep(300);
  const words = await hinted();
  check(words.some((one) => one.includes('这一处没了')) && (await lit('talk')).length === 0, '正写着的那一处没了：说「这一处没了」，不亮别的地方', words.slice(-8).join('｜'));
  check((await rig.ask('find(\'[data-cds="CommentComposer"]\')?.textContent ?? ""')).includes('这里太响'), '留话框留在原地，写的字还在');
  await shot('12-正写着的没了');
  await rig.ask(`(${M}.remarks.putAway(), true)`);

  // 助手照旧版本的地址指
  const at1 = (n, spot) => rig.tool('point', { file, at: `${file}@${n}#${spot}`, say: '这里' });
  await at1(1, 'tracks/t5[40b:44b]');
  await rig.until('紫框亮了', async () => (await lit('point')).length > 0);
  const old = spans(await lit('point'));
  const { lanes: kept } = await plans(), should = spans([{ now: kept.get('t5').filter(({ was }) => was[0] < 44 && 40 < was[1]).map(({ was, now: [from] }) => [from + Math.max(was[0], 40) - was[0], from + Math.min(was[1], 44) - was[0]]) }]);
  check(old === should && old !== '40–44', '只给了旧版地址的：亮在现在的对应处', `第 1 版的 40–44 拍，现在亮在 ${old}，照改动算是 ${should}`);
  await shot('13-旧地址');
  const gone = await at1(first, 'tracks/t3[36b:40b]');
  check(gone.shown === false && gone.places[0].gone && spans(await lit('point')) === old, '对应处没了：答助手说没了，页面上不亮别的地方', gone.message);
  // 正指着，外面把那一处剪掉了
  const [head, tail] = old.split('–').map(Number);
  await change({ do: 'cut', time: [head, tail] });
  check(await says('助手指的那一处没了') && (await lit('point')).length === 0, '正指着的那一处剪掉了：说没了，不亮别的地方', `${spans(await lit('point'))}`);
  await shot('14-指的没了');

  // 旧版本
  await clear();
  await rig.ask(`(${M}.versions.again(1), true)`);
  await rig.until('看着第 1 版', () => rig.ask(`Boolean(${M}.versions.past())`));
  await sleep(500);
  const past = { lane: await rig.ask(`${M}.score().rows[0].blocks.at(-1).to`), version: (await now()).version };
  check(past.lane === 96 && past.version === 1, '看旧版本：画的是那一版的编排，听的也是那一版', J(past));
  await circle([8, 1], [16, 1]);
  check((await chosen()).length === 0 && !(await there('说一句')), '看着旧版本：能听，不能圈、不能说');
  const under = await rig.ask("(() => { const a = find('.td-time').getBoundingClientRect(), b = named('看现在的').getBoundingClientRect(); return b.top - a.bottom; })()");
  check(under >= 0, '版本条不压着时间条，旧的也放得了', `隔 ${under.toFixed(0)} 点`);
  await shot('15-旧版本');
  if (IOS) await press('看现在的');
  else await rig.page.act({ type: 'key', key: 'Escape' });
  await rig.until('回到现在', () => rig.ask(`!${M}.versions.viewing()`));
  await sleep(300);
  check(await rig.ask(`${M}.score().rows[0].blocks.at(-1).to`) < 96 && (await now()).version === null, '回到现在这一版');

  // 旧版里有一段录音，现在的编排里没有它，原件也没留着
  file = '少一段录音.dawproject';
  await writeFile(join(rig.workspace, file), song());
  await visit(file);
  lost = await rig.ask(`${M}.score().rows[7].blocks[0].media`);
  await change({ do: 'cut', time: [80, 96] });
  await visit(file);
  await rig.ask(`(${M}.versions.again(1), true)`);
  await rig.until('看着第 1 版', () => rig.ask(`Boolean(${M}.versions.past())`));
  await bring(80, 92);
  const holes = await rig.until('知道那一段没有了', async () => { const { gaps } = await now(); const found = gaps.filter(({ track }) => track === 't8'); return found.length > 0 && found; });
  check(holes[0].say.includes('没有留着'), '旧版的录音没留着：说得出是哪一段', J(holes));
  await click(await spotOf(86, 7));
  check(await says('这段录音没有留着'), '它画成空心，点它说为什么不出声');
  await shot('16-旧版少一段录音');
  lost = null;
  check((await errors()).length === 0, '页面里没有报错', (await errors()).join('；').slice(0, 400));
}
/** 真产品里外面换文件是换了一份原件：还没有凭据说哪儿对哪儿，只说说不准，不猜。再看首页：音乐自己一段，一行一份。 */
/** 开着页面，单条录音在外面换了一份：一样长的，说过的都还在原来那几秒；不一样长的说不准；换回来是准的。 */
async function swapped() {
  file = '哼的一遍.wav';
  const at = join(rig.workspace, file), put = async (bytes) => {
    const before = await rig.ask(`${M}.tracks.version()`);
    await writeFile(at, bytes);
    await rig.until('页面换上了新的一份', () => rig.ask(`${M}.tracks.version() > ${before}`), 20_000);
    await sleep(600);
  };
  const first = single();
  await writeFile(at, first);
  await visit(file);
  await circle([20, 0], [30, 0]);
  await press('循环');
  await rig.until('循环着放', async () => (await now()).playing);
  await say();
  await send('这几秒闷', true); // 先记下的一直画着标记；交出去的，小条还在时不画
  const { id } = await about('这几秒闷'), pin = `find('[data-comment-pin="${id}"]')`;
  await rig.ask(`(${M}.remarks.putAway(), true)`);
  await rig.tool('point', { file, at: `${file}@1#time[36s:40s]`, say: '这里进来晚了' });
  await rig.until('紫框亮了', async () => (await lit('point')).length > 0);
  await circle([24, 0], [34, 0]);
  await say();
  await rig.page.act({ type: 'text', text: '还没写完' });
  await sleep(300);
  const look = async () => ({ pin: (await rig.ask(`middle(${pin})`))?.map(Math.round), talk: spans(await lit('talk')), loop: (await now()).loop, view: await layout('[Math.round(l.view.from * 10) / 10, Math.round(l.view.scale * 10) / 10]') });
  const was = await look();
  check(Boolean(was.pin && was.talk && was.loop) && spans(await lit('point')) === '36–40', '换以前：标记、正写着的、助手指着的、循环都在', J(was));
  // 说过的话只闪一会儿：换的前后一直听着。
  const heard = [];
  let listening = true;
  const listened = (async () => { while (listening) { heard.push(...await hinted()); await sleep(150); } })();
  await put(single({ seconds: 92.45, loud: 0.4 }));
  listening = false;
  await listened;
  const same = await look();
  check(J(same) === J(was), '换了一份一样长的：标记、正写着的、循环、看到哪都在原处', J(same));
  check((await lit('point')).length === 0, '助手指着的内容变了：照各格式的规矩收掉');
  check((await now()).playing && !(heard.some((one) => one.includes('说不准'))) && !(await hinted()).some((one) => one.includes('说不准')), '声音接着放，没有说「说不准」');
  check((await rig.ask('find(\'[data-cds="CommentComposer"]\')?.textContent ?? ""')).includes('还没写完'), '没写完的那句话还在');
  await rig.ask(`(${M}.remarks.putAway(), true)`);
  await sleep(300);
  const open = async () => { await click(await rig.until('点得着那颗标记', () => rig.ask(`showing(${pin})`)), {}, 600); };
  await open();
  check(await says('录音换过，指的还是原来这几秒'), '点开那条：说录音换过，指的还是原来这几秒');
  check((await now()).loop?.join() === was.loop.join(), '点开以后，当时循环的那几秒也照着回来', J((await now()).loop));
  await shot('17-录音换过');
  await rig.ask(`(${M}.remarks.putAway(), true)`);
  await put(single({ seconds: 80 }));
  check((await rig.ask(`Boolean(${pin})`)) === false && (await now()).loop === null && (await lit('point')).length === 0, '换成不一样长的：标记收起来，不循环，不亮别的地方', J(await now()));
  await put(first);
  await open();
  check(!(await hinted()).some((one) => one.includes('录音换过') || one.includes('说不准')) && (await rig.ask(`middle(${pin})`)).map(Math.round).join() === was.pin.join(), '换回原件：标记回到原处，不再说换过');
  await rig.ask(`(${M}.remarks.putAway(), true)`);
  await clear();
  await circle([20, 0], [30, 0]);
  const held = spans(await lit('sel'));
  await put(single({ seconds: 92.35, loud: 0.5 }));
  check(held !== '' && spans(await lit('sel')) === held && (await chosen()).length === 1, '圈着的也留在原来那几秒', `${held} 到 ${spans(await lit('sel'))}`);
  // 交出去的那条画的是小条，不画标记：换了一份一样长的，它也还在原处，点开说的还是原来那几秒。
  await say();
  await send('这一段交给它');
  const { id: given } = await about('这一段交给它');
  await rig.ask(`(${M}.remarks.putAway(), true)`);
  await sleep(600);
  const stands = () => rig.ask(`((e) => { const r = e?.getBoundingClientRect(); return r ? [r.x, r.y, r.right, r.bottom].map(Math.round) : null; })(find('.ask-strip[data-thread="${given}"]'))`);
  const stood = await stands();
  await put(single({ seconds: 92.35, loud: 0.3 }));
  check(stood !== null && J(await stands()) === J(stood), '交出去、小条还在的那条：换了一份一样长的，小条还在原处', `${stood} 到 ${await stands()}`);
  await click(await rig.until('点得着那条小条', () => rig.ask(`touchable(find('.ask-strip[data-thread="${given}"] .ask-say'))`)), {}, 600);
  check(spans(await lit('talk')) === held, '点开那条小条：说的还是原来那几秒', `${held} 到 ${spans(await lit('talk'))}`);
  check((await errors()).length === 0, '页面里没有报错', (await errors()).join('；').slice(0, 400));
}

/** 录音换过（采样率也换了），关掉页面又打开，翻回旧版点播放：真有声音出来。再切回现在的，放的是新的。页面不重开的话，换以前要过的那份还在手上，考不到。 */
async function turnBack() {
  file = '换过的一遍.wav';
  await writeFile(join(rig.workspace, file), single({ seconds: 20, loud: 0.5 }));
  await visit(file);
  const before = await rig.ask(`${M}.tracks.version()`);
  await writeFile(join(rig.workspace, file), single({ seconds: 20, loud: 0.3, rate: 44_100 }));
  await rig.until('页面换上了新的一份', () => rig.ask(`${M}.tracks.version() > ${before}`), 20_000);
  await visit(file);
  /** 点播放，放两秒：收到的最响多少，页面说了什么。 */
  const plays = async () => {
    await rig.ask(`(${M}.tracks.seek(3), true)`);
    await sleep(300);
    rig.heard();
    await click(await rig.ask("middle(find('.td-play'))"));
    await rig.until('放起来了', async () => { const { playing, waiting, at } = await now(); return playing && !waiting && at > 3.2; }, 15_000);
    await sleep(2000);
    const { gaps, at, version } = await now(), words = (await hinted()).filter((one) => /没取到|不见了|放不了/.test(one));
    await rig.ask('(async () => { await rig.sent; return true; })()');
    const top = rig.heard().reduce((most, { data }) => data.reduce((high, x) => Math.max(high, Math.abs(x)), most), 0);
    const rate = await rig.ask('rig.context?.sampleRate ?? null');
    await click(await rig.ask("middle(find('.td-play'))"));
    return { top: Math.round(top * 100) / 100, rate, gaps, words, at: Math.round(at * 10) / 10, version };
  };
  const sounds = ({ top, gaps, words }, loud) => Math.abs(top - loud * 30_000 / 32_768) < 0.05 && gaps.length === 0 && words.length === 0;
  await rig.ask(`(${M}.versions.again(${before}), true)`);
  await rig.until('看着换以前那一版', () => rig.ask(`Boolean(${M}.versions.past())`));
  await rig.until('旧版的波形到了', async () => { const painted = await rig.ask(`${M}.painted()`); await sleep(400); return painted === await rig.ask(`${M}.painted()`); });
  const old = await plays();
  check(old.version === before && old.rate === 22_050 && sounds(old, 0.5), '录音换过以后翻回旧版点播放：真有声音，是旧的那一份', J(old));
  await shot('18-旧版放得出');
  await rig.ask(`(${M}.versions.leave(), true)`);
  await rig.until('回到现在', () => rig.ask(`!${M}.versions.viewing()`));
  await sleep(300);
  const fresh = await plays();
  check(fresh.version === null && fresh.rate === 44_100 && sounds(fresh, 0.3), '切回现在的：放的是新的那一份', J(fresh));
  check((await errors()).length === 0, '页面里没有报错', (await errors()).join('；').slice(0, 400));
}

async function home() {
  file = '换过.dawproject';
  await writeFile(join(rig.workspace, file), song());
  await visit(file);
  await circle([24, 3], [28, 3]);
  await writeFile(join(rig.workspace, file), song({ loud: 0.5 }));
  check(await says('音乐换过，说不准这一处在哪了', 15_000) && (await chosen()).length === 0, '外面换了一份原件：圈着的说不准在哪，放下，不亮错地方');
  check((await errors()).length === 0, '页面里没有报错', (await errors()).join('；').slice(0, 400));
  await writeFile(join(rig.workspace, '小样 3.dawproject'), song());
  await writeFile(join(rig.workspace, '哼的旋律.wav'), single());
  await rig.visit(null);
  await rig.ask(TOOLS);
  const listed = await rig.until('首页列出来了', async () => { const all = await hinted(); return all.some((one) => one.includes('哼的旋律.wav')) && all; }, 15_000).catch(() => hinted());
  check(listed.some((one) => one.includes('小样 3.dawproject')) && listed.some((one) => one.includes('哼的旋律.wav')), '首页列着工程和录音，名字带扩展名');
  check(listed.includes('音乐'), '首页有「音乐」这一段');
  await shot('16-首页');
}

try {
  if (has('speed')) await speed();
  else {
    const hands = { rig, IOS, M, SESSION, at, check, visit, layout, now, spotOf, click, press, there, circle, bring, clear, lit, chosen, hinted, says, shot, swipe, sleep, plans, handed, errors, width, height };
    const steps = { look: walk, talk, ...askSteps(hands), ...handSteps(hands), change: changeIt, swap: swapped, back: turnBack, home };
    for (const [name, step] of Object.entries(steps)) if (!ONLY || ONLY.some((one) => one === name || (one === '请助手' && name.startsWith(one)))) await step();
  }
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
