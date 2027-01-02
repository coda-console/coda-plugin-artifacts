// 音乐走查里「动手」那一段：圈、剪、挪、静音、音量、撤、重做，断网、助手插手、旧版本、和现在比都走一遍。harness-music.mjs 带着它的帮手（`h`）来叫。
// 声音不看样子，收回来逐点比：剪掉以后，接缝前一秒是原来的前一秒，后一秒是原来剪口后头的那一秒。
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { single, song } from './music-bench.mjs';

/** 圈着两条轨的第 5–8 小节。 */
const FIRST = [16, 32];
const J = JSON.stringify;

/** 一节一份文件，互不相干：harness-music.mjs 的 `--only=剪` 只走那一节，几节可以分开同时跑。 */
export function handSteps(h) {
  const { rig, IOS, M, at, check, visit, layout, now, spotOf, click, press, there, circle, bring, clear, lit, chosen, hinted, says, shot, swipe, sleep, plans, handed, errors } = h;
  let file = '', fresh = [];
  /** 一条轨上现在的片段：[[起, 止], …]。 */
  const blocks = (n) => rig.ask(`${M}.score().rows[${n}].blocks.map(({ from, to }) => [from, to])`);
  const all = () => rig.ask(`${M}.score().rows.map(({ blocks }) => blocks.map(({ from, to }) => [from, to]))`);
  const length = () => rig.ask(`${M}.score().length`);
  /** 画面画的就是模块记的，不是页面自己以为的。 */
  const agrees = async () => {
    await rig.until('交完了', () => rig.ask(`${M}.tracks.documents().size > 0`));
    const { lanes } = await plans(file), want = [...lanes.values()].map((list) => list.map(({ now: span }) => span)), got = await rig.ask(`[...${M}.tracks.plan().lanes.values()].map((list) => list.map(({ now }) => now))`);
    return J(got) === J(want);
  };
  const acts = (list) => list.filter((path) => path.endsWith('act')).length;
  const undoable = () => rig.ask(`${M}.tracks.steps().undo !== null`);
  /** 撤销、重做：Mac 按底边那颗，iPhone 先点开 ＋。 */
  const turn = async (label) => {
    if (IOS) await press('加东西');
    await press(label, 500);
  };
  /** 点轨名。Mac 上指着时右边半截是那两颗小钮，所以点左边。 */
  const pick = (n) => layout(`[l.head / 4, l.y(${n}) + l.lane / 2]`).then((p) => click(p));
  const finger = {
    down: async (p) => (IOS ? (await rig.page.act({ type: 'touch', how: 'touchStart', points: [Object.values(at(p))] }), sleep(500)) : rig.page.act({ type: 'down', ...at(p) })),
    move: (p) => (IOS ? rig.page.act({ type: 'touch', how: 'touchMove', points: [Object.values(at(p))] }) : rig.page.act({ type: 'move', how: 'down', ...at(p) })),
    up: (p) => (IOS ? rig.page.act({ type: 'touch', how: 'touchEnd', points: [] }) : rig.page.act({ type: 'up', ...at(p) })),
  };
  /** 按住第 `from` 拍，照着拍子一处一处拖过去；`until` 是松手以前做的。 */
  async function carry(lane, from, stops, before = async () => {}, quick = false) {
    let p = await spotOf(from, lane), last = from;
    await (quick && IOS ? rig.page.act({ type: 'touch', how: 'touchStart', points: [Object.values(at(p))] }) : finger.down(p));
    for (const stop of stops) {
      for (let i = 1; i <= 4; i += 1) { p = await spotOf(last + ((stop - last) * i) / 4, lane); await finger.move(p); }
      last = stop;
      await sleep(80);
    }
    await before();
    await finger.up(p);
    await sleep(500);
  }
  /** 放 [from, to) 拍，收回来的声音：{ rate, data（左声道） }。提前一拍放起来。 */
  async function listen(from, to, during = async () => {}) {
    const mark = () => rig.ask(`(() => { const c = rig.context, clock = () => (c ? Math.round(c.currentTime * c.sampleRate) : 0); let a, s; do { a = clock(); s = ${M}.state(); } while (clock() !== a); return { c: a, at: s.at, playing: s.playing, waiting: s.waiting, rate: c?.sampleRate }; })()`);
    await rig.ask(`(${M}.tracks.pause(), ${M}.tracks.seek(${from - 1}), true)`);
    await sleep(250);
    rig.heard();
    await click(await rig.ask("middle(find('.td-play'))"), {}, 0);
    const began = await rig.until('放起来了', async () => { const one = await mark(); return one.playing && !one.waiting && one.at > from - 0.8 && one; });
    await during();
    await rig.until('放过去了', async () => (await now()).at > to + 0.4, 15_000);
    await rig.ask(`(${M}.tracks.pause(), true)`);
    await rig.ask('(async () => { await new Promise((done) => setTimeout(done, 500)); await rig.sent; return true; })()');
    const { rate } = began, zero = began.c - Math.round(began.at * 0.5 * rate), [a, b] = [from, to].map((beat) => zero + Math.round(beat * 0.5 * rate)), data = new Float32Array(b - a).fill(NaN);
    for (const { frame, data: got } of rig.heard()) for (let j = 0; j < got.length / 2; j += 1) if (frame + j >= a && frame + j < b) data[frame + j - a] = got[2 * j];
    return { rate, data };
  }
  /** 两串声音错开几帧以内最像的那一下差多少：点播放那一刻的钟读得有一两帧出入。 */
  function apart(one, two) {
    let best = Infinity;
    for (let slide = -3; slide <= 3; slide += 1) {
      let most = 0;
      for (let i = 8; i < Math.min(one.length, two.length) - 8 && most < best; i += 1) { const off = Math.abs(one[i] - two[i + slide]); most = Number.isNaN(off) ? Infinity : Math.max(most, off); }
      best = Math.min(best, most);
    }
    return best;
  }
  const near = (one) => one < 2e-3;

  /** 开一份新的，原样记在 `fresh`。名字就是标题，别和钮上的字一样：找钮照字找。 */
  async function open(name, more) {
    file = `${name}.dawproject`;
    await writeFile(join(rig.workspace, file), song(more));
    await visit(file);
    await rig.page.act({ type: 'click', ...at(await layout('[l.head + 60, l.body.y + l.body.h + 10]')) });
    await sleep(600);
    fresh = await all();
  }
  const done = () => rig.requests.filter(({ path, method, status }) => method === 'POST' && path.endsWith('/act') && status === 200).length, edits = async () => (await plans(file)).edits.length;
  /** 助手写一步：`data` 里的地址照现在这一版写。 */
  const agent = async (name, data) => {
    const { version } = await rig.plugin.buffer.snapshot((await rig.plugin.buffer.open({ session: h.SESSION, path: file })).id), line = (spot) => `${file}@${version}${spot}`, before = await rig.ask(`${M}.tracks.version()`);
    await rig.tool('read', { file });
    await rig.tool('write', { file, writes: [{ op: 'set', path: `edits/${name}`, data: Object.fromEntries(Object.entries(data).map(([key, spot]) => [key, line(spot)])) }] });
    await rig.until('助手那一步到了页面上', () => rig.ask(`${M}.tracks.version() > ${before}`));
    await sleep(300);
  };
  const fine = async () => check((await errors()).length === 0, '页面里没有报错', (await errors()).join('；').slice(0, 400));

  async function cutting() {
    await open('剪一剪');
    const old = { before: await listen(14, 16), after: await listen(32, 34), later: await listen(42, 46) };

    await circle([FIRST[0], 0], [FIRST[1], 1]);
    check(await there(IOS ? '剪掉留空' : '剪掉，这几条轨留空') && await there('挪'), '圈着两条轨：钮上写明剪掉以后留空');
    await shot('18-圈着两条轨的一段');
    const sent = await handed(() => press(IOS ? '剪掉留空' : '剪掉，这几条轨留空'));
    check(acts(sent) === 1, '剪一刀交一次', sent.join('、'));
    check(J(await blocks(0)) === '[[0,16],[32,64],[72,96]]' && J(await blocks(1)) === '[[8,16],[32,40],[48,80]]' && J((await all()).slice(2)) === J(fresh.slice(2)) && await length() === 96, '剪完那几小节空着，后面的不动，别的轨不动', J((await all()).slice(0, 2)));
    check((await chosen()).length === 0 && !(await there('说一句')), '剪没了的选中收起来');
    check(await agrees(), '画面画的就是模块记的');
    await shot('19-剪完');
    await turn('撤销');
    await rig.until('撤回来了', async () => J(await all()) === J(fresh));
    check(true, '撤销：回到原样');
    await circle([FIRST[0], -1], [FIRST[1], -1]);
    check(await there(IOS ? '剪掉合拢' : '剪掉，后面往前合'), '圈着全部轨：钮上写明后面往前合');
    await press(IOS ? '剪掉合拢' : '剪掉，后面往前合', 500);
    check(await length() === 80 && J(await blocks(0)) === '[[0,16],[16,48],[56,80]]', '全部轨剪掉，后面往前合', J(await blocks(0)));
    const joined = await listen(14, 18), half = Math.round(joined.data.length / 2), jump = (from, to) => { let most = 0; for (let i = from; i < to; i += 1) most = Math.max(most, Math.abs(joined.data[i] - joined.data[i - 1])); return most; };
    const [head, tail] = [apart(joined.data.subarray(0, half), old.before.data), apart(joined.data.subarray(half), old.after.data)];
    check(near(head) && near(tail), '接缝前一秒、后一秒和原来的逐点一样：不断，不少一帧', `最多差 ${head.toExponential(1)}、${tail.toExponential(1)}`);
    const [seam, other] = [jump(half - 4, half + 5), Math.max(jump(1, half - 4), jump(half + 5, joined.data.length))];
    check(seam < other, '接缝那一下不比这两秒里别处更跳', `${seam.toFixed(3)}，别处最大 ${other.toFixed(3)}`);

    // 整首都剪掉：模块收，页面空着也站得住，撤得回来
    await turn('撤销');
    await rig.until('撤回来了', async () => J(await all()) === J(fresh));
    await rig.ask(`(${M}.tracks.act({ do: 'cut', time: [0, 96] }), true)`);
    await sleep(600);
    check(await length() === 0 && (await errors()).length === 0, '整首都剪掉：空着，不报错', (await errors()).join('；').slice(0, 300));
    await shot('24-整首剪掉');

    // 放着的时候改前头：这一秒接着响，和没改过的一样
    await turn('撤销');
    await rig.until('撤回来了', async () => J(await all()) === J(fresh));
    const live = await listen(42, 46, async () => { await rig.ask(`(${M}.tracks.act({ do: 'cut', time: [4, 8] }), true)`); await rig.until('合上了', async () => await length() === 92); await rig.ask(`(${M}.tracks.undo(), true)`); await rig.until('又回来了', async () => await length() === 96); });
    check(near(apart(live.data, old.later.data)), '放着时前头剪一刀、又撤回来：手底下这几秒一点没断', `最多差 ${apart(live.data, old.later.data).toExponential(1)}`);

    // 正放着的那一截剪掉：只听「和声」那条平滑的长音，硬断开跳得出来
    await rig.ask(`(${M}.tracks.solo(['t6']), true)`);
    const smooth = (data) => { let most = 0; for (let i = 1; i < data.length; i += 1) { const step = Math.abs(data[i] - data[i - 1]); most = Number.isNaN(step) ? Infinity : Math.max(most, step); } return most; };
    const calm = smooth((await listen(44, 52)).data);
    let spot = null;
    const cutUnder = await listen(44, 52, async () => {
      await rig.until('放到那一截里了', async () => (await now()).at > 46.6);
      await rig.ask(`(${M}.tracks.act({ do: 'cut', time: [46, 50] }), true)`);
      spot = { at: (await now()).at, playing: (await now()).playing, long: await length() };
    });
    check(spot.playing && spot.long === 92 && spot.at < 47.5, '正放着的那一截剪掉：接着放，从合上的地方往下', J(spot));
    check(calm > 0 && smooth(cutUnder.data) < calm * 2, '没有断开，也没有爆一声', `相邻两点最多差 ${smooth(cutUnder.data).toFixed(4)}，没剪时 ${calm.toFixed(4)}`);
    await rig.ask(`(${M}.tracks.solo([]), true)`);

    await fine();
  }

  async function moving() {
    await open('挪一挪');
    await bring(36, 68);
    await circle([40, 2], [44, 2]);
    const still = await handed(() => carry(2, 42, [50, 42]));
    check(acts(still) === 0 && J(await all()) === J(fresh), '挪出去又挪回原处：不成一步，什么都不交', still.join('、'));
    if ((await chosen()).length === 0) await circle([40, 2], [44, 2]);
    let word = '';
    const moved = await handed(() => carry(2, 42, [62], async () => { word = (await hinted()).find((one) => one.startsWith('放到')) ?? ''; await shot('22-挪着'); }));
    check(word.includes('盖住「扫弦」的一截'), '挪到盖得住别的地方：松手以前就说盖住谁', word);
    check(acts(moved) === 1 && J(await blocks(2)) === '[[0,40],[44,48],[56,60],[60,64],[64,96]]' && await agrees(), '松手照模块的回答放：原处空着，盖住的那一截听不到了', J(await blocks(2)));
    await turn('撤销');
    await turn('重做');
    check(J(await blocks(2)) === '[[0,40],[44,48],[56,60],[60,64],[64,96]]', '撤销再重做，还是挪过的样子', J(await blocks(2)));
    await turn('撤销');
    await clear();

    // 按了「挪」再拖：不用先按住，也不用按在圈着的里头
    await circle([40, 2], [44, 2]);
    await press('挪');
    check(await there('取消') && !(await there('说一句')), '按「挪」：选中条换成「拖到哪，就放到哪」，能取消');
    await shot('25-按了挪');
    await press('取消');
    check(!(await there('取消')) && (await chosen()).length === 1 && J(await all()) === J(fresh), '取消：还圈着，什么都没动');
    await press('挪');
    const armed = await handed(() => carry(4, 50, [62], async () => {}, true));
    check(acts(armed) === 1 && J(await blocks(2)) === '[[0,40],[44,48],[52,56],[56,96]]', '接着按在哪儿拖都是挪，没按住也不会变成走', J(await blocks(2)));
    await turn('撤销');
    await clear();
    if (!IOS) {
      await circle([40, 2], [44, 2]);
      await rig.page.act({ type: 'down', ...at(await spotOf(42, 2)) });
      for (const beat of [46, 54]) await rig.page.act({ type: 'move', how: 'down', ...at(await spotOf(beat, 2)) });
      await rig.page.act({ type: 'key', key: 'Escape' });
      await rig.page.act({ type: 'up', ...at(await spotOf(54, 2)) });
      await sleep(400);
      check(J(await all()) === J(fresh) && (await chosen()).length === 1, '拖到一半按 Esc：不挪，还圈着');
      await rig.page.act({ type: 'key', key: 'Delete' });
      await rig.until('剪掉了', async () => J(await blocks(2)) === '[[0,40],[44,48],[56,96]]');
      await rig.page.act({ type: 'key', key: 'z', meta: true });
      await rig.until('撤回来了', async () => J(await all()) === J(fresh));
      check(true, '圈着按删除键就剪，⌘Z 撤回来');
      const mini = await layout('[l.head / 2, l.y(2) + l.lane / 2]');
      await rig.page.act({ type: 'move', ...at(mini) });
      await sleep(200);
      await click(await rig.until('露出来了', () => rig.ask("middle(named('静音「吉他」'))")));
      check(await rig.ask(`${M}.score().lanes[2].muted`) && (await chosen()).length === 0, '指着轨名露出的那颗：不圈也能静音');
    }

    await fine();
  }

  async function offline() {
    await open('断网');
    const [was, had] = [done(), await edits()];
    rig.cut(true);
    await circle([4, 0], [8, 0]);
    await press(IOS ? '剪掉留空' : '剪掉，这里留空');
    await bring(44, 64);
    await circle([48, 1], [52, 1]);
    await press(IOS ? '剪掉留空' : '剪掉，这里留空');
    await pick(3);
    await press('静音');
    const painted = await all();
    check(painted[0][0][1] === 4 && painted[1][1][0] === 52 && await rig.ask(`${M}.score().lanes[3].muted`) && await edits() === had, '断着网做三步：画面当场就是做完的样子，一步都还没到模块', J(painted.slice(0, 2)));
    await sleep(1200);
    rig.cut(false);
    await rig.until('三步都交上了', async () => await edits() === had + 2 && done() - was >= 3, 30_000);
    await sleep(800);
    check(J(await all()) === J(painted) && await agrees() && await edits() === had + 2 && done() - was === 3, '接上以后：画面没动过，三步各只算一次', `模块收了 ${done() - was} 次`);
    await turn('撤销');
    const [unmuted, one] = [await rig.ask(`!${M}.score().lanes[3].muted`), J(await all()) === J(painted)];
    await turn('撤销');
    const two = J(await blocks(1)) === J(fresh[1]) && (await blocks(0))[0][1] === 4;
    await turn('撤销');
    check(unmuted && one && two && J(await all()) === J(fresh), '次序没变：倒着撤，先静音，再贝斯那一刀，最后鼓那一刀');
    await clear();

    await fine();
  }

  async function between() {
    await open('助手插手');
    await bring(36, 64);
    await circle([40, 0], [44, 0]);
    await press(IOS ? '剪掉留空' : '剪掉，这里留空');
    await agent('theirs', { cut: '#tracks/t2[56b:60b]' });
    await turn('撤销');
    check(J(await blocks(0)) === J(fresh[0]) && J(await blocks(1)) === '[[8,40],[48,56],[60,80]]', '人剪、助手剪、人撤：助手那刀还在原来那几拍', J((await all()).slice(0, 2)));
    await pick(5);
    await press('静音');
    await clear();
    const quiet = () => rig.ask(`${M}.score().lanes[5].muted`);
    check(await quiet() === true, '先静音「和声」，当更早的那一步');
    await bring(0, 36);
    await circle([4, 0], [8, 0]);
    await carry(0, 6, [22]);
    await agent('held', { move: '#tracks/t1[30b:34b]', before: '#time[4b]' });
    const stuck = await all();
    await turn('撤销');
    const why = (await hinted()).find((text) => text.includes('后来放了别的')) ?? '';
    check(await quiet() === true && J(await all()) === J(stuck) && /「鼓」原来的第 4～8 拍后来放了别的.*占着的那一步：/.test(why) && await there('看看'), '老地方被占：画面不动，说清哪一步占着哪几拍', why || (await hinted()).slice(-6).join('｜'));
    await shot('21-撤不掉');
    await press('看看', 600);
    check(!(await there('看看')) && await layout('l.x(4) >= l.head && l.x(8) <= l.body.x + l.body.w'), '点「看看」到占着的那一处');
    check(await undoable(), '撤销那颗不变灰');
    await turn('撤销');
    const back = (await hinted()).find((text) => text.startsWith('撤销了')) ?? '';
    check(await quiet() === false && back.includes('「和声」静音') && J(await all()) === J(stuck), '再按一次，退的是更早的一步', back);

    await fine();
  }

  async function dragging() {
    await open('正拖着');
    await bring(36, 68);
    await circle([40, 2], [44, 2]);
    let holding = null;
    await carry(2, 42, [52], async () => {
      await agent('ahead', { cut: '#time[0b:4b]' });
      holding = { says: (await hinted()).find((one) => one.startsWith('放到')) ?? '', marks: await rig.ask(`${M}.edits.marks().filter(({ look }) => look === 'drag').flatMap(({ targets }) => targets.map(({ now }) => now))`) };
    });
    const landed = holding.marks[0];
    check(Boolean(landed) && landed[1] - landed[0] === 4, '拖着时助手在前头剪掉四拍：不断手，虚框还跟着', J(holding));
    const after = await blocks(2);
    check(after.some(([from]) => from === landed?.[0]) && after.some(([, to]) => to === 36) && after.some(([from]) => from === 40) && await agrees(), '松手照现在的编排算：抽走的还是圈着的那四拍，落在虚框那儿', J(after));

    await fine();
  }

  async function resting() {
    await open('动不了', { moving: 't2' });
    const disabled = (label) => rig.ask(`(() => { const e = named(${J(label)}); return Boolean(e) && (e.disabled || e.getAttribute('aria-disabled') === 'true'); })()`);
    /** 灰着的那颗为什么：Mac 停在上面看得到，iPhone 点了说。 */
    const reason = async (label, text) => {
      if (IOS) { await press(label, 0); return says(text); }
      if (!(await disabled(label))) return false;
      await rig.page.act({ type: 'move', ...at(await rig.ask(`middle(named(${J(label)}))`)) });
      return rig.until('说了原因', async () => (await hinted()).some((one) => one.includes(text)) || rig.ask(`find('*', true).some((e) => [e.title, e.getAttribute('aria-label'), e.getAttribute('aria-description')].some((one) => one?.includes(${J(text)})))`), 4000).then(() => true, () => false);
    };
    await pick(1);
    check(await reason('音量', '「贝斯」的音量有自动化管着'), '音量有自动化管着的：那颗动不了，说得出为什么', (await hinted()).slice(-3).join('｜'));
    await shot('26-音量有自动化');
    check(!(await disabled('静音')), '静音照样能按');
    await clear();
    await circle([4, 0], [8, 0]);
    await press(IOS ? '剪掉留空' : '剪掉，这里留空', 800);
    check(await undoable(), '剪过一刀，撤得了');
    await bring(36, 68);
    await circle([40, 2], [48, 2]);
    await agent('split', { move: '#tracks/t3[42b:44b]', before: '#time[60b]' });
    check((await lit('sel'))[0]?.now.length === 3 && await reason(IOS ? '剪掉留空' : '剪掉，这里留空', '这一处断成了几段') && await reason('挪', '这一处断成了几段'), '圈着的被助手抽走一截、散成三处：剪、挪动不了，说得出为什么', J(await lit('sel')));
    await clear();
    await rig.ask(`(${M}.versions.again(1), true)`);
    await rig.until('看着旧版本', () => rig.ask(`Boolean(${M}.versions.past())`));
    await sleep(400);
    await pick(0);
    check(!(await there('撤销')) && !(await there('静音')) && !(await there('挪')) && (await chosen()).length === 0, '看着旧版本：没有这几颗');
    if (IOS) await press('看现在的');
    else await rig.page.act({ type: 'key', key: 'Escape' });
    await rig.until('回到现在', () => rig.ask(`!${M}.versions.viewing()`));
    await writeFile(join(rig.workspace, file), song({ loud: 0.7 }));
    await rig.until('外面换了原件', async () => J(await all()) === J(fresh), 20_000);
    await sleep(500);
    if (IOS) await press('加东西');
    check(!(await undoable()) && await rig.ask("Boolean(named('撤销')) && (named('撤销').disabled || named('撤销').getAttribute('aria-disabled') === 'true')"), '外面换了原件：之前的步撤不了，撤销灰着');
    if (IOS) await press('关闭');

    await fine();
  }

  async function volume() {
    await open('响一点');
    await pick(1);
    check(await there('静音') && await there('音量'), '不圈一段，点轨名就有静音、音量');
    await press('音量', 600);
    const slider = await rig.until('音量那一条出来了', () => rig.ask("(() => { const e = find('.ms-vol input'); if (!e) return null; const r = e.getBoundingClientRect(); return { x: r.x, y: r.y + r.height / 2, w: r.width, value: Number(e.value), max: Number(e.max) }; })()"));
    check(slider.value === 100, '「贝斯」原件里是 0.8，音量那一条停在 100：原来那么响', J(slider));
    await shot('20-打开音量');
    const spot = (value) => at([slider.x + 9 + ((slider.w - 18) * value) / slider.max, slider.y]);
    const gain = () => rig.ask(`${M}.score().lanes[1].times`);
    const turned = await handed(async () => {
      if (IOS) {
        for (const [how, value] of [['touchStart', 100], ['touchMove', 85], ['touchMove', 70], ['touchMove', 60]]) await rig.page.act({ type: 'touch', how, points: [Object.values(spot(value))] });
        await rig.page.act({ type: 'touch', how: 'touchEnd', points: [] });
      } else await rig.page.act({ type: 'drag', ...spot(100), toX: spot(60).x, toY: spot(60).y });
      await sleep(400);
    });
    check(acts(turned) === 1 && Math.abs(await gain() - 0.6) < 0.04, '拖一下音量：松手才交，只交一次', `${acts(turned)} 次，现在 ${await gain()}`);
    await shot('23-拨过音量');
    await clear();
    await turn('撤销');
    check(await gain() === 1, '撤销：回到原来那么响', `${await gain()}`);
    await turn('重做');
    check(Math.abs(await gain() - 0.6) < 0.04, '重做：又是拨过的', `${await gain()}`);
    await turn('撤销');
    if (!IOS) { // 一回圈着两条整轨：⇧ 点轨名，Mac 才有
      await clear();
      await pick(0);
      await click(await layout('[l.head / 4, l.y(2) + l.lane / 2]'), { shift: true });
      await press('音量', 600);
      const both = await rig.ask("(() => { const r = find('.ms-vol input').getBoundingClientRect(); return [r.x, r.y + r.height / 2, r.width]; })()"), to = (value) => at([both[0] + 9 + ((both[2] - 18) * value) / 130, both[1]]);
      const once = await handed(async () => { await rig.page.act({ type: 'drag', ...to(100), toX: to(50).x, toY: to(50).y }); await sleep(400); });
      const [drums, guitar] = await rig.ask(`['t1', 't3'].map((key) => ${M}.tracks.documents().get('tracks/' + key).gain)`);
      check(acts(once) === 1 && Math.abs(drums / 0.9 - 0.5) < 0.04 && Math.abs(drums / 0.9 - guitar / 0.6) < 0.001, '两条轨一起拨：一步，各照各原来的那么响算', J([drums, guitar]));
      await clear();
      await turn('撤销');
      await rig.until('都回到原来', () => rig.ask(`${M}.score().lanes.every(({ times }) => times === 1)`));
    }
    if (IOS) {
      await clear();
      await bring(8, 32);
      const [view, before] = [await layout('l.view.from'), await all()];
      const swiped = await handed(async () => { await swipe(await spotOf(24, 1), -90); await sleep(700); });
      check((await chosen()).length === 0 && acts(swiped) === 0 && await layout('l.view.from') > view, '横着划：只是走，不误圈');
      await circle([16, 0], [28, 0]);
      const [held, kept] = [await layout('l.view.from'), J(await chosen())];
      const slid = await handed(async () => { await swipe(await spotOf(24, 0), -90); await sleep(700); });
      check(J(await chosen()) === kept && kept !== '[]' && acts(slid) === 0 && J(await all()) === J(before) && await layout('l.view.from') !== held, '从圈着的里头横着划：也只是走，不误挪');
    }

    await fine();
  }

  async function alone() {
    await writeFile(join(rig.workspace, '哼的.wav'), single());
    await visit('哼的.wav');
    await circle([10, 0], [20, 0]);
    if (IOS) await press('加东西');
    check((await chosen()).length === 1 && !(await there('挪')) && !(await there('撤销')) && !(await there('剪掉合拢')) && !(await there('剪掉，后面往前合')), '单条录音：能圈能说，没有剪、挪、撤销');
    await fine();
  }

  /** 看旧版时和现在比：标出来的、切过去停在哪、接不接得上，窄屏上底边那条放不放得下。 */
  async function versions() {
    await open('听两版');
    const id = (await rig.plugin.buffer.open({ session: h.SESSION, path: file })).id;
    const write = async (writes) => {
      const before = await rig.ask(`${M}.tracks.version()`);
      await rig.plugin.buffer.write(id, writes, { actor: 'agent', session: h.SESSION });
      await rig.until('到了页面上', () => rig.ask(`${M}.tracks.version() > ${before}`));
      await sleep(250);
    };
    // 第 2 版比现在少第 23 小节；现在的少了第 3–4 小节、贝斯的一段，和声挪早了两小节，鼓轻了。
    await agent('back', { cut: '#time[88b:92b]' });
    const old = await rig.ask(`${M}.tracks.version()`);
    await write([{ op: 'delete', path: 'edits/back' }]);
    await agent('bars', { cut: '#time[8b:16b]' });
    await agent('bass', { cut: '#tracks/t2[24b:28b]' });
    await agent('choir', { move: '#clips/' + await rig.ask(`${M}.score().rows[5].blocks[0].clip`), before: '#time[24b]' });
    const see = async (n) => { await rig.ask(`(${M}.versions.again(${n}), true)`); await rig.until('看着旧版本', () => rig.ask(`Boolean(${M}.versions.past())`)); await sleep(500); };
    /** 底边那条：一样都不用划就看得到，点得着。 */
    const fits = async (what) => {
      const bar = await rig.ask("(() => { const b = find('.cc-bar'), r = b.getBoundingClientRect(), l = named('看现在的').getBoundingClientRect(); return { over: b.scrollWidth - b.clientWidth, in: l.right <= r.right + 0.5 && l.left >= r.left && r.right <= innerWidth && r.left >= 0, hit: Boolean(touchable(named('看现在的'))) }; })()");
      check(bar.over <= 0 && bar.in && bar.hit, `${what}：底边那条放得下，不用划就看得到、点得着「看现在的」`, J(bar));
    };
    /** 那一小条整个露着，不压时间条。 */
    const strip = () => rig.ask("(() => { const e = find('.cc-notice'); if (!e) return null; const r = e.getBoundingClientRect(), t = find('.td-time').getBoundingClientRect(); return { text: e.querySelector('.cc-text').textContent.replaceAll('\\u2060', '').replaceAll('\\u00a0', ' '), act: [...e.querySelectorAll('button')].map((one) => one.textContent.trim()).join(), above: t.top - r.bottom, in: r.left >= 0 && r.right <= innerWidth }; })()");
    /** 画面上的颜色块：{ 样子: 几块 }。 */
    const drawn = (look) => rig.ask(`find('.ms-box[data-look=${look}]', true).map((e) => { const r = e.getBoundingClientRect(); return [Math.round(r.width), Math.round(r.height)]; })`);
    const seeing = async () => Object.fromEntries(await Promise.all(['gone', 'more', 'moved'].map(async (look) => [look, (await lit(look)).flatMap(({ now: list, tracks }) => list.map(([from, to]) => `${tracks.join('+') || '全部'} ${from}–${to}`))])));

    await see(old);
    await fits('看旧版');
    check((await strip()) === null && (await drawn('gone')).length === 0, '没开「和现在比」：不标，也没有那一小条');
    const plain = await listen(65, 71); // 这几拍两版里每条轨都一样
    await press('和现在比', 700);
    await fits('开着「和现在比」');
    const was = await strip();
    check(was?.text === '没了 2 段　挪了 1 段　多了 1 段' && was.act === '听现在的' && was.above >= 0 && was.in, '时间条上面写着差几处，和「听现在的」', J(was));
    check(await layout('l.x(0) >= l.head - 1 && l.x(l.view.from + 1) > 0 && Math.abs(l.view.scale - l.all().scale) < 1e-6'), '打开就看整首，标的都在眼前');
    const left = await seeing(), red = await drawn('gone');
    check(J(left.gone) === J(['全部 8–16', 't2 32–36']) && left.moved.length === 1 && left.moved[0].startsWith('t6 ') && left.more.length === 0, '旧的一边：标没了的、挪走的', J(left));
    check(red.length === 9 && (await drawn('moved')).length === 1, '没写轨的画满八条轨，一条轨一块', J(red));
    await rig.ask(`(${M}.tracks.seek(50), true)`);
    await shot('27-旧的一边标出来的');

    // 放着切：来回两次，手底下这几秒和没切过的是同一截声音。
    /** 放过第 `from` 拍以后切过去、再切回来；`turns` 是两次切完各在旧版的第几拍。 */
    let turns = [];
    const turning = (from) => async () => {
      turns = [];
      await rig.until('放到那一截里了', async () => (await now()).at > from);
      for (const [label, version, off] of [['听现在的', null, 8], ['听旧的', old, 0]]) {
        await press(label, 0);
        turns.push(await rig.until('换过去了', async () => { const one = await now(); return one.version === version && one.playing && one.at + off; }));
      }
    };
    const crossed = await listen(65, 71, turning(65.6));
    check(turns.every((spot) => spot > 65 && spot < 71) && near(apart(crossed.data, plain.data)), '放着来回切：接着放的和没切过的是同一截声音，不断、不爆', `在第 ${turns.map((spot) => spot.toFixed(1)).join('、')} 拍切的，最多差 ${apart(crossed.data, plain.data).toExponential(1)}`);
    check((await now()).at > 71, '没有从头来');
    // 切的那一下正响着的不一样：只听挪过的「和声」那条长音，硬断开跳得出来
    await rig.ask(`(${M}.tracks.solo(['t6']), true)`);
    const smooth = (data) => data.reduce((most, one, i) => Math.max(most, i === 0 ? 0 : Number.isNaN(one - data[i - 1]) ? Infinity : Math.abs(one - data[i - 1])), 0);
    const calm = smooth((await listen(43, 53)).data), jumped = smooth((await listen(43, 53, turning(44))).data);
    check(turns.every((spot) => spot > 43 && spot < 53) && calm > 0 && jumped < calm * 2, '切的时候正响着的两版不一样：也没有爆一声', `在第 ${turns.map((spot) => spot.toFixed(1)).join('、')} 拍切的，相邻两点最多差 ${jumped.toFixed(4)}，没切时 ${calm.toFixed(4)}`);
    await rig.ask(`(${M}.tracks.solo([]), true)`);

    await press('听现在的', 700);
    const right = await seeing(), there = await strip();
    check(there?.act === '听旧的' && there.text === was.text && await rig.ask(`${M}.score().length`) === 88, '切到现在的：画换成现在的，那一颗换成「听旧的」', J(there));
    check(J(right.gone) === J(['全部 8–8', 't2 24–28']) && J(right.more) === J(['全部 80–84']) && right.moved.length === 1, '现在的一边：多了的、挪来的，没了的那处留一道缝', J(right));
    check((await drawn('gone')).filter(([w]) => w === 4).length === 8, '那道缝每条轨上都看得见', J(await drawn('gone')));
    await fits('听着现在的');
    await shot('28-现在的一边标出来的');
    await click(await spotOf(70, 1));
    check((await chosen()).length === 0, '比着的时候切到现在的：照样不能圈');

    // 切过去没有对应的那一刻
    await press('听旧的', 400);
    await rig.ask(`(${M}.tracks.seek(8.5), true)`);
    await click(await rig.ask("middle(find('.td-play'))"), {}, 0);
    await rig.until('放起来了', async () => (await now()).playing && (await now()).at > 9);
    await press('听现在的', 0);
    check(await says('第 3–4 小节现在剪掉了，停在第 3 小节'), '切过去没有这一刻：说哪几小节剪掉了、停在哪');
    const stood = await now();
    check(!stood.playing && stood.at === 8, '停住了，播放头就在那道缝上', J({ at: stood.at, playing: stood.playing }));
    await shot('29-切过去停住那一句');
    await press('看现在的', 500);
    check(!(await rig.ask(`${M}.versions.viewing()`)) && (await now()).version === null && (await strip()) === null && (await drawn('gone')).length === 0, '看现在的：标记、那一小条都收掉');

    // 只改了音量
    const drums = await rig.ask(`${M}.tracks.documents().get('tracks/t1')`), last = await rig.ask(`${M}.tracks.version()`);
    await write([{ op: 'set', path: 'tracks/t1', data: { ...drums, gain: 0.5 } }]);
    await see(last);
    await press('和现在比', 700);
    check((await strip())?.text === '1 条轨的音量改过' && Object.values(await seeing()).every((one) => one.length === 0), '只改了音量：说几条轨，一段都不标', J(await strip()));
    await press('看现在的', 400);

    // 回到第一版，再撤回来
    const disk = async () => { await rig.plugin.buffer.flush(id); return readFile(join(rig.workspace, file)); }, ours = await disk(), mine = await all();
    await see(1);
    await press('回到这一版', 900);
    await rig.until('回到了现在', async () => !(await rig.ask(`${M}.versions.viewing()`)));
    check((await hinted()).some((one) => one.startsWith('已回到')) && J(await all()) === J(fresh) && await agrees(), '回到这一版：画的就是第一版，说了一句', J(await hinted()));
    check((await disk()).equals(song()), '文件和第一版一个字节不差');
    await shot('29b-回到第一版');
    await turn('撤销');
    await rig.until('撤回来了', async () => J(await all()) === J(mine));
    check((await disk()).equals(ours), '撤回来：又是刚才的样子，一个字节不差');
    await fine();
  }

  /** 助手给三个方案，轮着听，挑一个采纳；再来一刀、有一步收不了、滑杆、旧版本。 */
  async function choosing() {
    await open('挑一个');
    const line = (spot) => `${file}@1${spot}`, mark = (id) => `[data-comment-pin="${id}"][data-opens="tune"]`;
    const offer = (at, more) => rig.tool('propose', { file, at: line(at), say: '进副歌前给你三种，听听看', ...more });
    const label = '点哪个放哪个', options = [['as', '原来的'], ['early', '早一小节进'], ['rest', '前面两拍全停'], ['drums', '鼓轻一半']].map(([value, name]) => ({ value, label: name }));
    const { thread } = await offer('#time[48b:56b]', {
      title: '进副歌前',
      controls: [{ id: 'pick', kind: 'choice', label, look: 'cards', options, value: 'as' }],
      compute: `({ pick }, artifact, { 剪, 音量 }) => ({ as: [], early: 剪('${line('#time[44b:48b]')}'), rest: ['t1', 't2', 't3', 't4', 't5', 't6', 't7'].map((key) => 剪(\`${line('#tracks/${key}[46b:48b]')}\`)), drums: 音量('tracks/t1', 0.5) })[pick]`,
    });
    const corner = (id = 'tune') => rig.ask(`(find('.cc-tr [data-id="${id}"]')?.textContent ?? '').trim()`);
    check(await rig.until('右上出来了', async () => /1$/.test(await corner()), 8000).catch(() => false), '助手给了方案：右上「调整」亮着 1', await corner());
    await rig.ask("(window.option = (name) => find('[data-tune-panel] label', true).find((e) => e.textContent.trim() === name), true)");
    await bring(40, 60);
    await click(await rig.until('图钉点得着', () => rig.ask(`showing(find('${mark(thread)}'))`)), {}, 700);
    const open_ = () => rig.ask("Boolean(find('[data-tune-panel]'))"), panel = () => rig.ask("find('[data-tune-panel]')?.innerText ?? ''");
    check(await open_() && (await panel()).includes(label) && await rig.ask(`${J(options.map((one) => one.label))}.every((name) => option(name))`), '点图钉：面板开了，四个选项都在', J(await panel()));
    /** 面板开着：播放、时间条、选项和采纳都点得着，时间条和轨都没被盖住。 */
    const reach = async (what) => {
      const got = await rig.ask(`(() => { const box = (e) => { const r = e.getBoundingClientRect(); return [r.left, r.top, r.right, r.bottom].map(Math.round); }, t = find('.td-time'), p = find('[data-tune-panel]'), own = box(t), over = box(p); return { time: own, panel: over, play: Boolean(touchable(find('.td-play'))), bar: Boolean(touchable(t)), picks: ${J(options.map((one) => one.label))}.filter((one) => !touchable(option(one))), in: own[0] >= 0 && own[2] <= innerWidth, apart: own[3] <= over[1] || own[2] <= over[0] }; })()`);
      const lanes = await layout(`l.y(8) <= ${got.time[1]} && l.lane >= ${IOS ? 30 : 60}`); // 八条都在时间条上面，也没挤成细条
      check(got.play && got.bar && got.in && got.apart && got.picks.length === 0 && lanes, `${what}：时间条在面板外面，播放、每个选项都点得着，轨看得见`, J(got));
    };
    await reach('面板开着');
    await shot('30-三个方案的面板');

    /* 轮着听 */
    const bytes = await readFile(join(rig.workspace, file)), kept = await rig.ask(`${M}.tracks.version()`), went = rig.requests.length;
    const pickIt = async (name, ok) => { await click(await rig.until(`「${name}」点得着`, () => rig.ask(`touchable(option(${J(name)}))`)), {}, 0); await rig.until(`「${name}」画出来了`, ok); };
    const long = (beats) => async () => (await rig.ask(`${M}.tracks.laid().plan.length`)) === beats;
    // 没在放：点一个就从那一处前面放起
    await pickIt('早一小节进', long(92));
    const begun = await rig.until('自己放起来了', async () => { const one = await now(); return one.playing && one; }, 6000).catch(() => null);
    check(begun && begun.at >= 43 && begun.at < 50, '没在放时点一个：从那一处前面放起来', J(begun && { at: begun.at }));
    await rig.ask(`(${M}.tracks.pause(), true)`);
    await pickIt('原来的', long(96));
    await rig.ask(`(${M}.tracks.pause(), true)`);
    const plain = await listen(65, 71); // 剪掉的在前头，这几拍两边一样
    let turns = [];
    const crossed = await listen(65, 71, async () => {
      turns = [];
      await rig.until('放到那一截里了', async () => (await now()).at > 65.3);
      for (const [name, beats, off] of [['早一小节进', 92, 4], ['原来的', 96, 0]]) {
        await pickIt(name, long(beats));
        const one = await now();
        turns.push(one.playing ? one.at + off : NaN);
      }
    });
    check(turns.every((spot) => spot > 65 && spot < 71.5) && near(apart(crossed.data, plain.data)), '放着换方案：停在原处接着放，和没换过的是同一截声音', `在第 ${turns.map((spot) => spot.toFixed(1)).join('、')} 拍换的，最多差 ${apart(crossed.data, plain.data).toExponential(1)}`);
    await pickIt('前面两拍全停', () => rig.ask(`${M}.score().rows[0].blocks.some(({ to }) => to === 46)`));
    await rig.ask(`(${M}.tracks.pause(), true)`);
    const hush = (await listen(44, 49)).data, loudest = (from, to) => hush.subarray(Math.round((from - 44) * hush.length / 5), Math.round((to - 44) * hush.length / 5)).reduce((most, one) => Math.max(most, Math.abs(one)), 0);
    check(loudest(46.1, 47.9) < 1e-3 && loudest(44.1, 45.9) > 0.05 && loudest(48.1, 48.9) > 0.05, '「前面两拍全停」：那两拍真没声，前后都有', [loudest(44.1, 45.9), loudest(46.1, 47.9), loudest(48.1, 48.9)].map((one) => one.toFixed(4)).join());
    await rig.ask(`(${M}.tracks.seek(44), ${M}.tracks.play(), true)`);
    await rig.until('放着', async () => (await now()).at > 44.8);
    await reach('听着方案');
    await shot('31-听着方案');
    await rig.ask(`(${M}.tracks.pause(), true)`);
    const sent = rig.requests.slice(went).filter(({ path, method }) => method !== 'GET' && /(act|commit|write)$/.test(path)).map(({ path }) => path);
    check(sent.length === 0 && await rig.ask(`${M}.tracks.version()`) === kept && !(await undoable()) && (await readFile(join(rig.workspace, file))).equals(bytes), '听了一圈没采纳：没往上交，版本号、撤销、文件都没动', J(sent));

    /* 采纳 */
    const settled = (n) => async () => { const { length } = (await plans(file)).edits; return n === true ? length > 0 : length === n; };
    await press('采纳', 300);
    await rig.until('采纳写进去了', settled(true));
    await sleep(700);
    check(await agrees() && (await panel()).includes('已采纳') && await undoable(), '采纳：写进工程，面板上写着「已采纳」', J(await panel()));
    await shot('32-采纳以后');
    const shut = async () => { if (await open_()) await press('关闭', 600); };
    await shut();
    await turn('撤销');
    await rig.until('撤回去了', settled(0));
    await sleep(400);
    check(J(await all()) === J(fresh) && !(await undoable()), '采纳算一步：撤一次，几条轨一起回来');

    /* 面板开着，助手在前面剪了一小节 */
    await click(await rig.ask('middle(find(\'.cc-tr [data-id="tune"]\'))'), {}, 700);
    check(await open_(), '点右上「调整」：面板又开了');
    await pickIt('早一小节进', long(92));
    await rig.ask(`(${M}.tracks.pause(), true)`);
    await agent('head', { cut: '#time[0b:4b]' });
    await rig.until('效果照新的重算了', long(88));
    await press('采纳', 300);
    await rig.until('采纳写进去了', settled(2));
    await sleep(500);
    const whole = (await plans(file)).edits.map(({ data, ...one }) => data ?? one);
    check(J(await blocks(1)) === J([[4, 36], [40, 72]]) && await agrees(), '面板开着时前面剪了一刀：采纳的还是原来那一小节', `${J(await blocks(1))} ${J(whole).slice(0, 200)}`);
    await shut();

    /* 有一步收不了：说第几步、哪一段、为什么，采纳不了 */
    const openPin = async (id) => click(await rig.until('图钉点得着', () => rig.ask(`showing(find('${mark(id)}'))`)), {}, 700);
    await bring(20, 30);
    const bad = await offer('#tracks/t2[24b:28b]', { title: '试一试', controls: [{ id: 'on', kind: 'toggle', label: '挪一段', value: false }], compute: `({ on }, artifact, { 剪, 挪 }) => (on ? [剪('${line('#tracks/t2[20b:24b]')}'), 挪('${line('#tracks/t2[32b:36b]')}', '${line('#time[2b]')}')] : [])` });
    await openPin(bad.thread);
    const before = await all();
    await click(await rig.until('开关点得着', () => rig.ask("touchable(find('[data-tune-panel] [role=switch]'))")), {}, 300);
    const why = await rig.until('说收不了', async () => { const text = await panel(); return text.includes('第 2 步') && text; }, 6000).catch(panel);
    check(/第 2 步（把「贝斯」第 .+ 拍挪到第 .+ 拍）：要挪到的那几拍/.test(why), '有一步收不了：说是第几步、哪一段、为什么', J(why));
    check(J(await all()) === J(before) && !(await rig.ask("Boolean(find('button', true).find((e) => e.textContent.trim() === '采纳' && !e.disabled && e.getAttribute('aria-disabled') !== 'true'))")), '收不了的一样都不画，也采纳不了');
    await shot('33-有一步收不了');
    await shut();

    /* 滑杆：拖着画面当场跟，声音不断 */
    const slide = await offer('#tracks/t3[24b:28b]', { title: '剪几拍', controls: [{ id: 'many', kind: 'slider', label: '剪几拍', min: 0, max: 12, step: 1, value: 0 }], compute: `({ many }, artifact, { 剪 }) => (many > 0 ? 剪(\`${line('#time[56b:${56 + many}b]')}\`) : [])` });
    await openPin(slide.thread);
    const rail = await rig.ask("(() => { const e = find('[data-tune-panel] .cds-tune-slider'), r = e.getBoundingClientRect(), t = e.querySelector('.cds-tune-slider-thumb').getBoundingClientRect(); return [t.x + t.width / 2, r.x + r.width * 0.95, r.y + r.height / 2]; })()");
    const long0 = await rig.ask(`${M}.tracks.laid().plan.length`);
    await rig.ask(`(${M}.tracks.seek(4), ${M}.tracks.play(), true)`);
    await rig.until('放着', async () => (await now()).at > 4.5);
    const lengths = new Set(), spots = [];
    await (IOS ? rig.page.act({ type: 'touch', how: 'touchStart', points: [Object.values(at([rail[0], rail[2]]))] }) : finger.down([rail[0], rail[2]]));
    for (let n = 1; n <= 8; n += 1) { await finger.move([rail[0] + (rail[1] - rail[0]) * n / 8, rail[2]]); await sleep(60); lengths.add(await rig.ask(`${M}.tracks.laid().plan.length`)); spots.push(await now()); }
    await finger.up([rail[1], rail[2]]);
    await rig.until('拖到头了', async () => (await rig.ask(`${M}.tracks.laid().plan.length`)) <= long0 - 11);
    await sleep(600);
    const after = await now();
    check(lengths.size > 2 && spots.every(({ playing }) => playing) && after.playing && spots.every((one, i) => i === 0 || one.at >= spots[i - 1].at) && after.at > spots.at(-1).at, '拖滑杆：画面一路跟着变，声音一直放，没从头来', `${[...lengths].join('、')}；${after.at.toFixed(1)}`);
    await rig.ask(`(${M}.tracks.pause(), true)`);
    await press('还原', 500);
    check((await rig.ask(`${M}.tracks.laid().plan.length`)) === long0, '还原：回到没拨的样子');
    await finger.down([rail[0], rail[2]]);
    await finger.move([rail[1], rail[2]]);
    await finger.up([rail[1], rail[2]]);
    await rig.until('又盖上了', async () => (await rig.ask(`${M}.score().length`)) <= long0 - 11);

    /* 看旧版本：面板收着，画的是那一版 */
    await rig.ask(`(${M}.versions.again(1), true)`);
    await rig.until('看着旧版本', () => rig.ask(`Boolean(${M}.versions.past())`));
    await sleep(600);
    check(await rig.ask(`${M}.score().length`) === 96 && !(await open_()), '盖着方案去看旧版本：画的是那一版，没盖方案，面板收着');
    await press('看现在的', 600);
    check(await rig.ask(`${M}.score().length`) === long0 && await rig.ask(`${M}.tune.panels.trying()`) === null, '回来是现在的，方案也放下了');
    await fine();
  }

  return { 方案: choosing, 看旧版: versions, 剪: cutting, 挪: moving, 断网: offline, 助手插手: between, 正拖着: dragging, 动不了: resting, 音量: volume, 单条: alone };
}
