// 一轮一轮地画图（editor-kit 的 paper/rounds.ts）：先后、等人停手、画之前记一笔。接的是真的起跑（frame/start.ts）和真的记录（plugin/lib/frames.mjs），钟是假的。
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';
import { FRAMES_FILE, GRACE_MS, createFrames } from '../plugin/lib/frames.mjs';
import { createPages } from '../plugin/lib/pages.mjs';
import { editorSource } from './support/editor.mjs';
import { tempDir } from './support/mock-coda.mjs';
import { random } from './support/random.mjs';

const { createRounds } = await editorSource()('editor-kit/src/paper/rounds');
const { ASK_MS, createStarter } = await editorSource()('editor-kit/src/frame/start');

/** 一台机器：一本记录、一个钟；`open()` 开一页。 */
async function machine() {
  const state = await tempDir('coda-artifacts-figures-');
  let now = 1_000_000;
  const timers = new Set();
  let going = 0;
  /** 问模块的都有了回答，才往前走钟：写盘是真的，要多久不一定。 */
  const settle = async () => {
    for (let quiet = 0; quiet < 3;) {
      await new Promise((done) => setImmediate(done));
      quiet = going === 0 ? quiet + 1 : 0;
    }
  };
  const during = (asked) => { going += 1; return asked.finally(() => { going -= 1; }); };
  const frames = createFrames({ state, now: () => now });
  const pages = createPages({ buffer: null, state, frames });
  const pass = async (ms) => {
    for (const end = now + ms; ; ) {
      await settle();
      const next = [...timers].filter(({ at }) => at <= end).sort((a, b) => a.at - b.at)[0];
      if (!next) return void (now = end);
      timers.delete(next);
      now = Math.max(now, next.at);
      next.callback();
    }
  };
  let count = 0;
  const open = ({ offline = false, hosted = true, mute = false } = {}) => {
    const run = `page${String((count += 1)).padStart(4, '0')}`;
    const page = { log: [], asked: [], busy: false, offline, stuck: null, dead: false };
    const mine = new Set();
    const host = {
      here: 'yes',
      async start(body) {
        page.asked.push(`${body.key.slice(0, 6)}${body.force ? '!' : ''}`);
        if (mute) return new Promise(() => {});
        if (page.offline) throw new Error('没有后台');
        const answer = await during(pages.start(body));
        return answer.go ? { ...answer, url: '' } : answer;
      },
      watch: (body) => (page.offline ? Promise.reject(new Error('没有后台')) : during(frames.watch(body))),
      pulse: (body) => during(frames.pulse(body)),
      hold: () => () => {},
    };
    const clock = { now: () => now, clearTimeout: (timer) => timers.delete(timer), setTimeout(callback, ms) {
        const timer = { at: now + ms, callback: () => { if (!page.dead) callback(); } };
        timers.add(timer);
        mine.add(timer);
        return timer;
      } };
    const rounds = createRounds({ ledger: (tell) => createStarter({ host: async () => (hosted ? host : null), tell, clock, run }), busy: () => page.busy, clock });
    /** `far`：离眼前多远。画到 `page.stuck` 那一张就再也不回来，整页停住。 */
    const job = (code, far = 0) => ({
      code, far: () => far, load: async () => { page.log.push(`取 ${code}`); await page.slow; }, held: () => page.log.push(`先不画 ${code}`),
      draw: () => { page.log.push(`画 ${code}`); page.after?.(); if (page.stuck !== code) return Promise.resolve(); page.dead = true; return new Promise(() => {}); },
    });
    return Object.assign(page, { rounds, job, start: rounds.start, take: () => page.log.splice(0), kill() { page.dead = true; for (const one of mine) timers.delete(one); } });
  };
  const saved = async () => JSON.parse(await readFile(join(state, FRAMES_FILE), 'utf8').catch(() => '{"runs":{},"stuck":{}}'));
  /** 机器忙得整页停了 `ms`：钟走了，该到点的一个都没轮上，回过神来才一起补。 */
  const stall = (ms) => { now += ms; };
  return { open, pass, stall, saved, frames };
}

test('看得见的先画；一轮只记一笔，画完半秒划掉；没有要画的不记', async () => {
  const { open, pass, saved } = await machine();
  const page = open();
  page.start([page.job('甲', 900), page.job('乙'), page.job('丙', 300)]);
  await pass(50);
  assert.deepEqual(page.take(), ['取 甲', '取 乙', '取 丙', '画 乙', '画 丙', '画 甲']);
  assert.equal(page.asked.length, 1);
  assert.equal(Object.keys((await saved()).runs).length, 1);
  await pass(600);
  assert.deepEqual(await saved(), { v: 1, runs: {}, stuck: {} });
  page.start([]);
  await pass(1000);
  assert.equal(page.asked.length, 1);
});

test('人在滚、在拖：等停下来；字接连在变：停一停再画，中间几轮不记、不画', async () => {
  const { open, pass } = await machine();
  const page = open();
  page.busy = true;
  page.start([page.job('甲')]);
  await pass(2000);
  assert.deepEqual([page.take(), page.asked.length], [[], 0]);
  page.busy = false;
  // 脚本来得晚，等它的时候人又滚起来了：还是等停下来。
  const slow = Promise.withResolvers();
  page.slow = slow.promise;
  await pass(200);
  page.busy = true;
  slow.resolve();
  await pass(500);
  assert.deepEqual(page.take(), ['取 甲']);
  page.busy = false;
  await pass(200);
  assert.deepEqual(page.take(), ['画 甲']);
  await pass(10_000);
  for (const code of ['一', '一二', '一二三', '一二三四']) {
    page.start([page.job(code)]);
    await pass(60);
  }
  await pass(300);
  assert.deepEqual(page.take().filter((one) => one.startsWith('画')), ['画 一', '画 一二三四']);
  assert.equal(page.asked.length, 4, '甲记了两回：等人停手时划掉了头一笔');
});

test('画图的脚本十几秒才到、这一阵整页停着没报到：回过神来照画，不当它上次没画完', async () => {
  const { open, pass, stall, saved } = await machine();
  const page = open();
  const slow = Promise.withResolvers();
  page.slow = slow.promise;
  page.start([page.job('甲')]);
  await pass(100);
  stall(GRACE_MS + 2000);
  slow.resolve();
  await pass(1000);
  assert.deepEqual(page.take(), ['取 甲', '画 甲']);
  assert.deepEqual(await saved(), { v: 1, runs: {}, stuck: {} });
});

/** 画了哪几张、说了先不画的哪几张，各自排好。 */
const told = (page) => {
  const log = page.take();
  const of = (what) => log.filter((one) => one.startsWith(`${what} `)).map((one) => one.slice(what.length + 1)).sort().join('');
  return { drawn: of('画'), held: of('先不画') };
};
/** 画 `codes`（一起一笔），画到 `stuck` 卡死、关掉，过了时限。 */
async function dies({ open, pass }, codes, stuck) {
  const page = open();
  page.stuck = stuck;
  page.start(codes.map((code) => page.job(code)));
  await pass(500);
  assert.equal(page.dead, true, '没卡死，这一条是空的');
  page.kill();
  await pass(GRACE_MS + 100);
}

test('画到一半没了：重开先都不画，点哪张画哪张；画出来一张划掉一张', async () => {
  const { open, pass, saved } = await machine();
  await dies({ open, pass }, ['甲', '乙', '丙'], '乙');
  const next = open();
  const jobs = ['甲', '乙', '丙'].map((code) => next.job(code));
  next.start(jobs);
  await pass(500);
  assert.deepEqual(told(next), { drawn: '', held: ['甲', '乙', '丙'].sort().join('') });
  // 别处改了字，正文重画一遍：照旧先不画，后面点着画完一样划得掉。
  next.start(jobs);
  assert.deepEqual(next.take(), ['先不画 甲', '先不画 乙', '先不画 丙']);
  next.rounds.force(jobs[2]);
  await pass(50);
  assert.deepEqual(next.take(), ['取 丙', '画 丙']);
  assert.equal(Object.keys((await saved()).stuck).length, 2, '还有两张没画的');
  await pass(600);
  next.rounds.force(jobs[0]);
  await pass(600);
  next.rounds.force(jobs[1]);
  await pass(3000);
  assert.deepEqual(next.take(), ['取 甲', '画 甲', '取 乙', '画 乙']);
  assert.deepEqual(await saved(), { v: 1, runs: {}, stuck: {} });
  const last = open();
  last.start(['甲', '乙', '丙'].map((code) => last.job(code)));
  await pass(50);
  assert.equal(told(last).drawn.length, 3, '下次打开不再拦');
});

test('卡片只露出一截、整页打开露出全部：哪一边卡死过，另一边碰到那几张都先不画，别的照画；在一边画好了，另一边也放行', async () => {
  const one = await machine();
  await dies(one, ['甲', '乙'], '乙');
  const whole = one.open();
  const jobs = ['甲', '乙', '丙', '丁'].map((code) => whole.job(code));
  whole.start(jobs);
  await one.pass(3000);
  assert.deepEqual(told(whole), { drawn: ['丙', '丁'].sort().join(''), held: ['甲', '乙'].sort().join('') });
  whole.rounds.force(jobs[1]);
  await one.pass(3000);
  whole.take();
  const card = one.open();
  card.rounds.add([card.job('乙')]);
  await one.pass(1000);
  assert.deepEqual(told(card), { drawn: '乙', held: '' });

  const two = await machine();
  await dies(two, ['甲', '乙', '丙', '丁'], '丁');
  const part = two.open();
  part.rounds.add([part.job('甲')]);
  part.rounds.add([part.job('戊')]);
  await two.pass(3000);
  assert.deepEqual(told(part), { drawn: '戊', held: '甲' }, '别的卡照画');
});

test('几组一起来：一组画完接着下一组，中间不多等；真卡死了只怪那一组；收掉一组，它剩下的不画', async () => {
  const { open, pass, saved } = await machine();
  const page = open();
  for (const code of ['甲', '乙', '丙', '丁', '戊']) page.rounds.add([page.job(code)]);
  await pass(500);
  assert.equal(told(page).drawn.length, 5);
  await pass(1000);
  assert.deepEqual(await saved(), { v: 1, runs: {}, stuck: {} });
  page.stuck = '己';
  page.busy = true;
  const gone = page.rounds.add([page.job('庚'), page.job('辛')]);
  page.rounds.add([page.job('己')]);
  page.rounds.add([page.job('壬')]);
  await pass(300);
  gone();
  page.busy = false;
  await pass(1000);
  assert.deepEqual([page.dead, told(page).drawn], [true, '己']);
  page.kill();
  await pass(GRACE_MS + 100);
  const next = open();
  for (const code of ['己', '壬']) next.rounds.add([next.job(code)]);
  await pass(1000);
  assert.deepEqual(told(next), { drawn: '壬', held: '己' });
});

test('人在拖的时候不占着那一笔：别的（网页）轮得到；一笔最多写五十张，画到后面的再记', async () => {
  const { open, pass, saved } = await machine();
  const page = open();
  page.after = () => { page.busy = true; };
  page.start([page.job('甲'), page.job('乙')]);
  await pass(300);
  assert.deepEqual([told(page).drawn, (await saved()).runs], ['甲', {}]);
  page.after = undefined;
  page.busy = false;
  await pass(1000);
  assert.equal(told(page).drawn, '乙');
  page.asked.length = 0;
  page.start(Array.from({ length: 120 }, (_, n) => page.job(`第${n}`, n)));
  await pass(3000);
  assert.deepEqual([page.take().filter((one) => one.startsWith('画')).length, page.asked.length], [120, 3]);
});

test('只有一张、点了又没画完：下次还拦；改过那一段就算新的，没改的照旧先不画', async () => {
  const { open, pass } = await machine();
  const first = open();
  first.stuck = '甲';
  first.start([first.job('甲')]);
  await pass(50);
  first.kill();
  await pass(GRACE_MS + 100);
  const next = open();
  next.stuck = '甲';
  const one = next.job('甲');
  next.start([one]);
  await pass(50);
  assert.deepEqual(next.take(), ['取 甲', '先不画 甲']);
  next.start([next.job('甲'), next.job('乙')]);
  await pass(500);
  assert.deepEqual(next.take(), ['先不画 甲', '取 乙', '画 乙'], '改了别的一段：甲还是不画，乙照画');
  next.rounds.force(one);
  await pass(50);
  next.kill();
  await pass(GRACE_MS + 100);
  const last = open();
  last.start([last.job('甲')]);
  await pass(50);
  assert.deepEqual(last.take(), ['取 甲', '先不画 甲']);
});

test('记不上照画：没有这个能力、后台报错、一直不回答；后来答了也不重画', async () => {
  const { open, pass } = await machine();
  const bare = open({ hosted: false });
  bare.start([bare.job('甲')]);
  await pass(50);
  assert.deepEqual(bare.take(), ['取 甲', '画 甲']);
  const off = open({ offline: true });
  off.start([off.job('甲'), off.job('乙')]);
  await pass(100);
  assert.deepEqual(off.take(), ['取 甲', '取 乙', '画 甲', '画 乙']);
  off.offline = false;
  await pass(60_000);
  assert.deepEqual(off.take(), []);
  const mute = open({ mute: true });
  mute.start([mute.job('甲')]);
  await pass(ASK_MS - 100);
  assert.deepEqual(mute.take(), ['取 甲']);
  await pass(1000);
  assert.deepEqual(mute.take(), ['画 甲']);
});

test('好好关掉的、画到一半换了一轮的：不拦下一次', async () => {
  const { open, pass, saved } = await machine();
  const page = open();
  page.start([page.job('甲')]);
  await pass(20);
  page.rounds.end();
  await pass(100);
  assert.deepEqual((await saved()).runs, {});
  const next = open();
  next.start([next.job('甲')]);
  await pass(20);
  next.start([next.job('乙')]);
  await pass(300);
  next.rounds.leave();
  await pass(100);
  const last = open();
  last.start([last.job('甲')]);
  await pass(50);
  assert.deepEqual(last.take(), ['取 甲', '画 甲']);
});

test('两台设备一起画同一份：后到的那台等一两秒，不是等到算它卡死', async () => {
  const { open, pass } = await machine();
  const [one, two] = [open(), open()];
  one.start([one.job('甲')]);
  await pass(10);
  two.start([two.job('甲')]);
  await pass(1200);
  assert.deepEqual([one.take(), two.take()], [['取 甲', '画 甲'], ['取 甲', '画 甲']]);
});

/** 拖了很久才画到卡死的那张：重开还是先不画。`wait(page)` 让它停着，回答放开的办法。 */
async function dragged(wait) {
  const { open, pass } = await machine();
  const page = open();
  page.stuck = '乙';
  const go = wait(page);
  page.start([page.job('甲'), page.job('乙', 500)]);
  await pass(15_000);
  assert.equal(page.dead, false);
  go();
  await pass(1000);
  assert.equal(page.dead, true, '没画到卡死的那张，这一条是空的');
  page.kill();
  await pass(GRACE_MS + 100);
  const next = open();
  next.start([next.job('甲'), next.job('乙')]);
  await pass(1000);
  assert.equal(told(next).held.includes('乙'), true);
}
test('画了一张，人滚了很久、切去编辑很久，接着画的那张卡死：那一笔还在', () => dragged((page) => {
  page.after = () => { page.busy = true; };
  return () => { page.busy = false; };
}));
test('脚本来得很慢，来了一画就卡死：那一笔还在', () => dragged((page) => {
  const slow = Promise.withResolvers();
  page.slow = slow.promise;
  return () => slow.resolve();
}));

test('改了其中一张才卡死：重开时整份一起画，只拦那一张', async () => {
  const { open, pass } = await machine();
  const page = open();
  page.start([page.job('甲'), page.job('乙')]);
  await pass(10_000);
  page.stuck = '乙2';
  page.start([page.job('乙2')]);
  await pass(500);
  assert.equal(page.take().at(-1), '画 乙2');
  page.kill();
  await pass(GRACE_MS + 100);
  const next = open();
  next.start([next.job('甲'), next.job('乙2')]);
  await pass(500);
  assert.deepEqual(told(next), { drawn: '甲', held: '乙2' });
});

test('随机：改字、滚、点、卡死、断线混着来。没卡死的最后不是画了就是说了先不画；卡死那一刻的那一份，重开一定先不画', async () => {
  const seen = { died: 0, forced: 0, held: 0, drawn: 0 };
  for (let seed = 1; seed <= 300; seed += 1) {
    const { next: rand, int } = random(seed);
    const { open, pass } = await machine();
    let codes = ['甲', '乙', '丙'];
    for (let visit = 0; visit < 3; visit += 1) {
      const page = open({ offline: rand() < 0.15 });
      const done = new Set();
      const held = new Map();
      const cards = rand() < 0.5;
      const groups = [];
      let fatal = null;
      const show = () => {
        held.clear();
        const all = [...codes];
        const jobs = all.filter((code) => !done.has(code)).map((code) => {
          const job = page.job(code, int(500));
          const { draw } = job;
          return Object.assign(job, {
            async draw() { fatal = code; await draw(); done.add(code); held.delete(code); seen.drawn += 1; },
            held() { held.set(code, job); seen.held += 1; },
          });
        });
        // 一半照文档那样整份来，一半照白板那样一张卡一组。
        if (!cards) return page.start(jobs);
        for (const leave of groups.splice(0)) leave();
        for (const job of jobs) groups.push(page.rounds.add([job]));
      };
      if (rand() < 0.4) page.stuck = codes[int(3)];
      show();
      for (let step = 0; step < 8 && !page.dead; step += 1) {
        await pass(rand() < 0.1 ? 4000 + int(12_000) : int(400));
        if (page.dead) break;
        const roll = rand();
        if (roll < 0.3) {
          codes = codes.map((code) => (rand() < 0.4 ? `${code}${int(10)}` : code));
          if (rand() < 0.3) page.stuck = codes[int(3)];
          show();
        } else if (roll < 0.45) page.busy = !page.busy;
        else if (roll < 0.6 && held.size > 0) {
          const job = [...held.values()][int(held.size)];
          job.forced = true;
          seen.forced += 1;
          page.rounds.force(job);
        }
      }
      page.busy = false;
      await pass(30_000);
      if (!page.dead) {
        assert.deepEqual(codes.filter((code) => !done.has(code) && !held.has(code)), [], `种子 ${seed}：没画也没说先不画`);
        page.rounds.end();
        await pass(100);
        continue;
      }
      page.kill();
      await pass(GRACE_MS + 100);
      if (page.offline) continue;
      seen.died += 1;
      const again = open();
      // 单独一张，或夹在别的里面：都拦得住，别的照样有着落。
      const others = rand() < 0.5 ? [] : ['新一', '新二'];
      again.start([fatal, ...others].map((code) => again.job(code)));
      await pass(3000);
      const log = again.take();
      assert.deepEqual([log.includes(`画 ${fatal}`), others.filter((code) => !log.includes(`画 ${code}`))], [false, []], `种子 ${seed}：卡死过的又画了`);
      again.rounds.end();
      await pass(100);
    }
  }
  assert.ok(Object.values(seen).every((count) => count > 60), JSON.stringify(seen));
});
