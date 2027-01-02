// 音乐走查里「请助手做」那几节：harness-music.mjs 带着它的帮手（`h`）来叫，`--only=请助手` 是全部，`--only=请助手整首` 只走那一节。
// 助手那一头照工具接口自己调；样本和单测、真的助手考试是同一份（test/support/music-asks.mjs）：两分多钟、四条轨、按段命名，埋着空白、爆音、忽然小下去的一段。
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { BAR, PARTS, PLANTED, SECOND, song, TAKE, take } from '../test/support/music-asks.mjs';
import { itemsIn } from './start-rig.mjs';

const J = JSON.stringify;
const CARD = '.ask[data-size=full]', SMALL = '.ask[data-size=small]';

export function askSteps(h) {
  const { rig, IOS, M, SESSION, width, height, check, visit, layout, now, spotOf, click, press, circle, bring, clear, chosen, shot, sleep, plans, errors } = h;
  let file = '';
  const has = (selector) => rig.ask(`Boolean(find(${J(selector)}))`);
  const hit = async (selector, wait = 350) => click(await rig.until(`点得着 ${selector}`, () => rig.ask(`touchable(find(${J(selector)}))`)), {}, wait);
  const about = (card = CARD) => rig.ask(`find(${J(`${card} .ask-head b`)})?.textContent ?? null`);
  const written = (card = CARD) => rig.ask(`find(${J(`${card} textarea`)})?.value ?? null`);
  const rows = () => rig.ask(`find(${J(`${CARD} .ask-row`)}, true).map((e) => [...e.querySelectorAll('.ask-word')].map((one) => one.dataset.word))`);
  const big = () => rig.ask(`find(${J(`${CARD} .ask-big [data-do]`)}, true).map((e) => e.dataset.do)`);
  const word = (id) => hit(`${CARD} [data-word="${id}"]`);
  const type = async (text, card = CARD) => { await hit(`${card} textarea`, 200); await rig.page.act({ type: 'text', text }); await sleep(250); };
  /** 手从框里拿开：点卡片头上的名字。 */
  const aside = () => hit(`${CARD} .ask-head b`);
  const open = async () => {
    await hit('.ca-chrome [data-id="ask"]');
    await rig.until('卡片开了', () => has(CARD));
    await sleep(500);
  };
  const shut = async () => {
    await hit(`${CARD} [data-do=shut]`);
    await rig.until('卡片关了', async () => !(await has(CARD)));
    await sleep(300);
  };
  /** 交出去，等卡片收了；回来的是条目编号。 */
  const send = async () => {
    const before = rig.told.length;
    await hit(`${CARD} [data-cds-part=send]`);
    await rig.until('交到了，卡片收了', async () => rig.told.length > before && !(await has(CARD)), 15_000);
    return itemsIn(rig.told.at(-1))[0];
  };
  const strip = (state) => rig.until(`小条：${state}`, () => rig.ask(`find(${J(`.ask-strip[data-state=${state}]`)})?.textContent ?? null`), 15_000);
  /** 点小条上的一颗。被时间条盖着的记一条没过，照样点下去，好走完后面的。 */
  const act = async (name, wait = 350) => {
    await rig.until(`小条上有 ${name}`, () => has(`.ask-strip [data-act=${name}]`), 15_000);
    await sleep(300);
    const over = await pressed(['.ask-strip', '.td-time']);
    check(over.length === 0, `小条不压时间条，「${name}」点得着`, over.join('；'));
    if (over.length === 0) return hit(`.ask-strip [data-act=${name}]`, wait);
    await rig.ask(`(find('.ask-strip [data-act=${name}]').click(), true)`);
    return sleep(wait);
  };
  const threadOf = async (item) => (await rig.tool('threads', { file, thread: item })).thread;
  const noteOf = async (item) => (await threadOf(item)).messages.findLast(({ author }) => author.kind === 'person').pluginNote;
  const version = async () => (await rig.plugin.buffer.snapshot((await rig.plugin.buffer.open({ session: SESSION, path: file })).id)).version;
  /** 框住的几样在页面上的位置；没露着的不在里头。 */
  const rects = (names) => rig.ask(`Object.fromEntries(${J(names)}.flatMap((q) => { const r = find(q)?.getBoundingClientRect(); return r ? [[q, [r.x, r.y, r.right, r.bottom].map(Math.round)]] : []; }))`);
  const apart = (a, b) => a[2] <= b[0] || a[0] >= b[2] || a[3] <= b[1] || a[1] >= b[3];
  /** 露着的几样两两不压；压着的说是哪两样。 */
  const pressed = async (names) => {
    const all = Object.entries(await rects(names));
    return all.flatMap(([a, one], n) => all.slice(n + 1).flatMap(([b, other]) => (apart(one, other) ? [] : [`${a} ${one} 压着 ${b} ${other}`])));
  };
  const quiet = async () => check((await errors()).length === 0, '页面里没有报错', (await errors()).join('；').slice(0, 400));
  async function start(name, made) {
    file = name;
    await writeFile(join(rig.workspace, file), made.bytes);
    await visit(file);
  }
  const pick = (n) => layout(`[l.head / 4, l.y(${n}) + l.lane / 2]`).then((p) => click(p, {}, 500));
  const same = (got, want) => J(got) === J(want);

  /** 没选开卡片 → 点词 → 交 → 小条一路到做完 → 回到之前；再交一条撤回来。 */
  async function whole() {
    await start('请助手一.dawproject', song());
    if (!IOS) check(await rig.ask("document.querySelector('.ca-chrome .cc-bar > [data-id]')?.dataset.id") === 'ask', '「请助手做」在底边最左');
    await open();
    check(await about() === '整首', '没选就是整首', await about());
    // 有没有空白要等波形：到了它自己出来。
    await rig.until('波形到了，「去掉空白」出来了', async () => J(await rows()).includes('length.gaps'), 60_000);
    check(same(await rows(), [['length.half', 'length.gaps', 'length.pick'], ['level.voice'], ['check.clip', 'check.jump']]) && same(await big(), ['dials']), '该出的词都出了，没有「空得太久」', J([await rows(), await big()]));
    await shot('请助手-整首');
    await word('level.voice');
    check(await written() === '人声突出来。', '点一个词，写进去一句', await written());
    const item = await send(), note = await noteOf(item);
    check(/做法见技能 music 的 references\/asks\.md「.+」/.test(note) && note.match(/做法见技能/g).length === 1, '附注里就这一个词，写着做法在哪', note.split('\n').find((line) => line.includes('做法')));
    await strip('doing');
    await shot('请助手-在做');
    const { tracks } = await rig.tool('read', { file }), hash = (key) => tracks.find(({ at }) => at.includes(`#tracks/${key}`)).hash;
    const wrote = await rig.tool('write', { file, item, writes: ['drm', 'bas', 'pno'].map((key) => ({ op: 'update', path: `tracks/${key}`, patch: { gain: 0.7 }, ifMatch: hash(key) })) });
    check(wrote.written === true, '助手把伴奏压低了一档', J(wrote).slice(0, 300));
    await rig.tool('reply', { file, thread: item, result: 'done', text: '伴奏三条各小了 3 分贝，人声没动。' });
    check(/伴奏三条各小了 3 分贝.*回到这条之前/.test(await strip('done')), '小条写着它回的话，能回到之前');
    await sleep(500);
    await shot('请助手-人声突出来做完');
    await act('back');
    await rig.until('在看之前那一版，小条、按钮先收着', async () => (await rig.ask(`Boolean(${M}.versions.past())`)) && !(await has('.ask-strip')) && !(await has('.ca-chrome [data-id="ask"]')), 15_000);
    check(true, '「回到这条之前」看的是以前那一版，小条和「请助手做」都先收着');
    await rig.ask(`(${M}.versions.leave(), true)`);
    await rig.until('回来小条还在', () => has('.ask-strip[data-state=done]'));

    await open();
    await rig.until('波形到了', () => has(`${CARD} [data-word="length.gaps"]`), 60_000);
    await word('length.gaps');
    await send();
    await strip('waits');
    await sleep(500);
    await act('withdraw');
    await rig.until('撤回来，卡片又开了', () => has(CARD));
    check(await written() === '去掉没声音的空白。' && await about() === '整首', '撤回：话和词回到卡片里，说的还是整首', J([await written(), await about()]));
    await quiet();
  }

  /** 说着的换来换去：轨、片段、一段、外面一圈；字跟着走，小号也一样；看旧版本先收起来。 */
  async function aimed() {
    await start('请助手二.dawproject', song());
    await pick(3);
    await open();
    check(await about() === '一条轨「人声」' && same(await rows(), [['check.clip', 'check.jump']]) && same(await big(), []), '选着一条轨：只有「挑毛病」', J([await about(), await rows(), await big()]));
    await shot('请助手-一条轨');
    await type('先这样');
    await aside();
    await hit(`${CARD} [data-do=outer]`, 500);
    check(await about() === '整首' && await written() === '先这样' && (await chosen()).length === 0, '点「整首」：说的换成整首，字还在', J([await about(), await written()]));
    const [, from, to] = PARTS[1];
    await bring(from * BAR, to * BAR);
    await click(await spotOf((from + 2) * BAR, 3), {}, 600);
    check(/^片段「人声 · 主歌」$/.test(await about()) && await written() === '先这样', '开着卡片点一个片段：说的换成它，字还在', J([await about(), await written()]));
    await shot('请助手-一个片段');
    const box = await rects([CARD, '.ms-box[data-look=sel]']);
    check((await pressed([CARD, '.ms-box[data-look=sel]'])).length === 0 && Object.keys(box).length === 2, '说着的那一块没被卡片盖住', J(box));
    await hit(`${CARD} [data-do=outer]`, 500);
    check(await about() === '一条轨「人声」', '片段外面一圈是它那条轨', await about());
    await shut();
    await clear();
    await circle([from * BAR, 1], [(from + 4) * BAR, 2]);
    await open();
    check(/^一段时间「贝斯、琴　第 9–12 小节」$/.test(await about()), '圈着两条轨的一段：说得出哪几条、第几小节', await about());
    check(await written() === '先这样' || await written() === '', '换了选中再开', await written());
    await shot('请助手-一段时间');
    await shut();
    await press('说一句');
    await rig.until('小号开了', () => has(SMALL));
    await sleep(400);
    await shot('请助手-说一句');
    await hit(`${SMALL} textarea`, 200);
    await rig.page.act({ type: 'text', text: '这里轻一点' });
    await sleep(200);
    await click(await spotOf((from + 6) * BAR, 0), {}, 600);
    check(await has(SMALL) && /这里轻一点/.test(await written(SMALL)), '小号开着点另一处：还开着，字还在', J(await written(SMALL)));
    await hit(`${SMALL} [data-do=more]`, 600);
    check(await has(CARD) && /这里轻一点/.test(await written()), '小号换成大的，字带过去', J(await written()));
    await shot('请助手-说一句换成大的');

    // 有两版才看得了旧的。
    const { tracks } = await rig.tool('read', { file });
    await rig.tool('write', { file, writes: [{ op: 'update', path: 'tracks/bas', patch: { gain: 0.9 }, ifMatch: tracks.find(({ at }) => at.includes('#tracks/bas')).hash }] });
    await rig.until('有两版了', async () => (await rig.tool('versions', { file })).versions.length > 1);
    if (!(await has(CARD))) await open();
    await rig.ask(`(${M}.versions.again(1), true)`);
    await rig.until('看着旧版本，卡片收了', async () => (await rig.ask(`Boolean(${M}.versions.past())`)) && !(await has(CARD)), 15_000);
    await rig.ask(`(${M}.versions.leave(), true)`);
    await rig.until('回到现在', () => rig.ask(`!${M}.versions.viewing()`));
    await sleep(500);
    await open();
    check(/这里轻一点/.test(await written()), '看过旧版本回来，写了一半的字还在', J(await written()));
    await quiet();
  }

  /** 放着的时候开卡片、点词、写字、关：声音不断，位置一直往前。 */
  async function playing() {
    await start('请助手三.dawproject', song({ plain: true }));
    await rig.ask(`(${M}.tracks.seek(36), true)`);
    await click(await rig.ask("middle(find('.td-play'))"), {}, 0);
    await rig.until('放起来了', async () => { const one = await now(); return one.playing && !one.waiting && one.at > 36.3; });
    await rig.ask('(async () => { await rig.sent; return true; })()');
    rig.heard();
    const spots = [], look = async (what) => { const { playing: on, at, waiting } = await now(); spots.push([what, on && !waiting, at]); };
    await look('放着');
    await open();
    await look('开了卡片');
    await word('check.jump');
    await look('点了词');
    await type('听着像是小了');
    await look('写了字');
    await shot('请助手-放着开卡片');
    await pick(3);
    await look('换了一条轨');
    await shut();
    await sleep(600);
    await look('关了卡片');
    await rig.ask(`(async () => { ${M}.tracks.pause(); await new Promise((done) => setTimeout(done, 400)); await rig.sent; return true; })()`);
    check(spots.every(([, on, at], n) => on && (n === 0 || at > spots[n - 1][2])), '放着时开卡片、点词、写字、换说的、关：一直在放，没从头来', J(spots.map(([what, on, at]) => `${what}${on ? '' : '停了'} ${at.toFixed(1)}`)));
    // 这份样本从头到尾都响：头一声到最后一声，中间每一块（128 帧）都该有声。起播以前、停了以后收到的是静的，不算。
    const rate = await rig.ask('rig.context.sampleRate'), blocks = rig.heard().map(({ data }) => data.reduce((top, x) => Math.max(top, Math.abs(x)), 0)), loud = (top) => top > 0.01;
    const [first, last] = [blocks.findIndex(loud), blocks.findLastIndex(loud)], holes = blocks.flatMap((top, n) => (n > first && n < last && !loud(top) ? [n] : [])), seconds = ((last - first) * 128) / rate;
    check(seconds > 2.5 && holes.length === 0, '收回来的声音里一处断口都没有', `${seconds.toFixed(1)} 秒，起播前静着 ${first} 块，中间断在第 [${holes}] 块`);
    await quiet();
  }

  /** 挑毛病：助手指出两处，小条带着去看，答一处少一处。 */
  async function faults() {
    await start('请助手四.dawproject', song());
    await open();
    await word('check.clip');
    const item = await send(), at = `${file}@${await version()}`;
    await noteOf(item);
    const beats = ([from, to]) => `[${(from * SECOND).toFixed(2)}b:${(to * SECOND).toFixed(2)}b]`;
    await rig.tool('point', { file, item, at: [`${at}#tracks/drm${beats(PLANTED.clipped)}`], say: '录音本身顶了 0.5 秒，调小救不回来', choices: ['剪掉这一下', '就这样'] });
    await rig.tool('point', { file, item, at: [`${at}#time${beats(PLANTED.over)}`], say: '贝斯和琴叠起来超了', choices: ['这两条小一点', '就这样'] });
    await rig.tool('reply', { file, thread: item, result: 'done', text: '有两处：一处录音本身顶了，一处叠超。' });
    check(/有两处.*看第一处/.test(await strip('done')), '小条说有两处，带着去看', await strip('done'));
    await sleep(600);
    await shot('请助手-爆音做完');
    await act('see', 900);
    await rig.until('开着头一处，答法都在', () => rig.ask("words().includes('录音本身顶了 0.5 秒') && Boolean(named('剪掉这一下')) && Boolean(named('就这样'))"));
    await shot('请助手-爆音看第一处');
    await press('就这样', 900);
    const first = async () => (await rig.tool('threads', { file, status: 'all' })).threads.find((one) => J(one).includes('就这样') && one.last?.text === '就这样');
    check(Boolean(await rig.until('答记下了', first, 6000).catch(() => null)), '点一个答法，记成一句话');
    await rig.ask(`(${M}.remarks.putAway(), true)`);
    check(/有两处.*看第一处/.test(await strip('done')), '还有一处没答，小条再出来');
    await quiet();
  }

  /** 单条录音：说的是这条录音，没有「长短」「音量」；助手只指不改。 */
  async function alone() {
    await start('哼唱.wav', take());
    await open();
    await rig.until('波形到了，「空得太久」出来了', async () => J(await rows()).includes('check.empty'), 60_000);
    check(await about() === '一条录音「哼唱」' && same(await rows(), [['check.clip', 'check.jump', 'check.empty']]) && same(await big(), []), '单条录音：只有「挑毛病」，三个词都在', J([await about(), await rows(), await big()]));
    await shot('请助手-一条录音');
    await shut();
    await circle([TAKE.middle[0] - 4, 0], [TAKE.middle[1] + 2, 0]);
    await open();
    check(/^一段时间「16–26 秒」$/.test(await about()), '圈着一段：说几秒到几秒', await about());
    check(await rig.ask(`find(${J(`${CARD} [data-do=outer]`)})?.textContent ?? null`) === '整条录音', '外面一圈是整条录音');
    await shot('请助手-录音一段');
    await rig.until('波形到了', () => has(`${CARD} [data-word="check.empty"]`), 60_000);
    await word('check.empty');
    const item = await send(), at = `${file}@${await version()}`;
    await noteOf(item);
    await rig.tool('point', { file, item, at: [`${at}#time[${TAKE.middle[0]}s:${TAKE.middle[1]}s]`], say: '这儿空了 4 秒', choices: ['记下了', '就这样'] });
    await rig.tool('reply', { file, thread: item, result: 'done', text: '有一处：空了 4 秒。' });
    await strip('done');
    await sleep(600);
    await shot('请助手-录音空得太久');
    await quiet();
  }

  /** 底边那几样：按钮、时间条、＋、小条、卡片，两种宽度上谁也不压谁。 */
  async function room() {
    const low = ['.td-time', '.ca-chrome [data-id="ask"]', '.cc-plus', '.cc-pop', '.ask-strip', '.td-said'];
    for (const [wide, high] of IOS ? [[width, height], [320, 568]] : [[width, height], [900, 700]]) {
      await start(`请助手 ${wide}.dawproject`, song()); // 各开一份：上一种宽度留下的小条会接住「点空白」那一下
      await rig.page.act({ type: 'size', x: wide, y: high });
      await sleep(600);
      await clear();
      check((await pressed(low)).length === 0 && await has('.ca-chrome [data-id="ask"]'), `${wide} 宽，没选：底边几样谁也不压谁`, (await pressed(low)).join('；') || J(await rects(low)));
      await shot(`请助手-底边-${wide}`);
      await pick(3);
      check((await pressed(low)).length === 0 && await has('.cc-pop'), `${wide} 宽，选着一条轨：选中条也不压`, (await pressed(low)).join('；') || J(await rects(low)));
      await shot(`请助手-底边-选着-${wide}`);
      await clear();
      await open();
      const over = await pressed([CARD, '.td-time']), { [CARD]: card } = await rects([CARD]);
      check(over.length === 0 && card[0] >= 0 && card[2] <= wide && card[3] <= high && card[1] >= 0, `${wide} 宽，开着卡片：整张露着，不压时间条`, over.join('；') || J(card));
      await shot(`请助手-最挤-${wide}`);
      const bottom = await layout('l.body.y + l.lane');
      check(bottom < card[1] || !IOS, `${wide} 宽：卡片上面至少看得见一条轨`, `头一条轨底 ${Math.round(bottom)}，卡片顶 ${card[1]}`);
      await word('check.clip');
      const item = await send();
      await noteOf(item);
      await strip('doing');
      await sleep(500);
      check((await pressed(low)).length === 0, `${wide} 宽：小条不压底边那几样`, (await pressed(low)).join('；') || J(await rects(low)));
      await shot(`请助手-小条-${wide}`);
      await rig.tool('reply', { file, thread: item, result: 'done', text: '没有爆音。' });
      await strip('done');
      await pick(3);
      const both = await pressed(low);
      check(both.length === 0 && await has('.cc-pop') && await has('.ask-strip'), `${wide} 宽，小条还在又选着一条轨：都不压`, both.join('；') || J(await rects(low)));
    }
    await rig.page.act({ type: 'size', x: width, y: height });
    await quiet();
  }

  /** 一节一份文件，互不相干：一节卡住了记下来，接着走下一节。 */
  const each = (name, step) => [name, async () => {
    try {
      await step();
    } catch (error) {
      console.error(error.stack, await rig.ask('window.rig.errors').catch(() => []));
      check(false, `${name}走完`, error.message);
      await shot(`卡住-${name}`);
    }
  }];
  return Object.fromEntries(Object.entries({ 请助手整首: whole, 请助手指着: aimed, 请助手放着: playing, 请助手挑毛病: faults, 请助手单条: alone, 请助手让开: room }).map(([name, step]) => each(name, step)));
}
