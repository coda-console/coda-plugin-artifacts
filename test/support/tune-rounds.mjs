// 文档面板的随机核对（view-tune-random.test.mjs 里跑一组；多跑：node test/support/tune-rounds.mjs <起始种子> <秒数> [等待缩短几倍]）。
// 和白板那一套（adopt-rounds.mjs）同一个做法：模型同时推着两份文字走，「现在」和「这次采纳没发生过、别的改动都照样做」的那一份。
// 后来的改动按段、按句写定死的值，两份上能照样做：
// - 撤销采纳：应该到「没发生过」的那一份，再重做回到撤销之前（别处的改动没碰到采纳改过的地方时，编辑器才退得干净，只在这时核对）；
// - 再调：应该等于在「没发生过」的那一份上用新取值算一遍；采纳改到的那几处后来有人动过的，从现在算、控件回默认。
// 算法全是相对的（在后面接字、插一段），在采纳后的样子上再算就会叠上去。
import { waitFor } from './mock-coda.mjs';
import { computeOf, parse, places, tuneModel, write } from './tune-model.mjs';
import { rng, roundsCli, runRounds } from './rounds.mjs';
import { format, tunePage } from './tune-page.mjs';

/** 跑一轮；回答 { problems, log, tags }。 */
export async function round(t, seed) {
  const { random, chance, pick } = rng(seed);
  const log = [];
  const tags = new Set();
  const problems = [];
  const check = (what, is, want) => {
    if (is !== want) problems.push(`${what}：是 ${JSON.stringify(is)}，应该是 ${JSON.stringify(want)}`);
  };

  const world = tuneModel({ random, chance, pick });
  const { first, plan, crossed, effectOn, later, count, landed } = world;
  const moves = plan.some((one) => one.do === 'top');
  log.push(`文字 ${JSON.stringify(first)}`, `算法 ${JSON.stringify(plan)}`);

  const env = await tunePage(t, { content: first, compute: computeOf(plan), anchor: '# 周报', controls: [{ id: 'times', kind: 'slider', label: '几倍', min: 1, max: 9, step: 1, value: 1 }] });
  let page = await env.open();
  const toEditor = (text) => text.replace(/\r\n/g, '\n');
  const settled = async (what) => {
    try {
      await waitFor(async () => {
        const stored = await env.stored();
        return !page.panel.state().busy && page.binding.caughtUp() && toEditor(stored) === page.value();
      }, what);
    } catch (error) {
      problems.push(`${what}：停不下来（${page.panel.state().problem ?? error.message}）`);
    }
    return env.stored();
  };
  /** 机器忙时「采纳之前的样子」一时读不到，面板先收起效果、读到了自己再算：这不是结果，接着等。 */
  const retrying = () => page.panel.state().problem === format.words.unread;
  /** 动控件，等这一次算完画出来。`changes`：这一下该有改动，要等到能采纳（只看画过一笔不够，清掉旧效果也算一笔）。 */
  const turn = async (times, changes = false) => {
    const before = page.draws();
    page.panel.set({ times });
    await waitFor(() => page.draws() > before && !retrying() && (page.panel.state().ready || (!changes && page.effect() === null)), '效果算出来').catch(() => problems.push(`没算出来：${page.panel.state().problem}`));
  };
  const adopt = async () => {
    await page.panel.adopt();
    if (page.panel.state().problem || page.panel.state().news) problems.push(`没采纳成：${page.panel.state().problem ?? page.panel.state().news}`);
  };

  /** 别人写进文件；等这一页读到。 */
  const elsewhere = async (step = later()) => {
    const next = step.on(world.now);
    if (next === world.now) return;
    log.push(`别人 ${step.what} ${step.touches[0]}`);
    count(step);
    await env.person(next);
    await settled('读到别人的');
  };
  /** 人自己在这一页改。 */
  const here = async (step = later()) => {
    const next = step.on(world.now);
    if (next === world.now) return false;
    log.push(`自己 ${step.what} ${step.touches[0]}`);
    count(step);
    page.type(toEditor(next));
    await settled('存下自己的');
    return true;
  };

  /* 采纳一到三次 */
  let last = null;
  let adoptions = 0;
  for (let left = 1 + random(3); left > 0 && problems.length === 0; left -= 1) {
    if (chance(30) && (await here())) last = null; // 自己又打了字：撤销先退这几个字
    const times = 2 + random(6);
    const start = world.start();
    if (effectOn(start, times) === world.now) break;
    // 先前就说不准的（挪过段落、别人又改过），这一次采纳从哪里算起几种都说得通；站回更早那次采纳的，模型没推着它走。
    const unsure = world.vague || world.earlier();
    const route = pick(['here', 'here', 'window', 'typing']);
    log.push(`采纳 ${times}（${route}）`);
    tags.add(`采纳 ${route}`);
    adoptions += 1;
    if (route === 'window') {
      // 有一半：采纳记录先扣着，面板不能在采纳后的样子上算。
      const release = chance(50) ? env.net.hold('/adoptions') : () => {};
      await env.window(times, effectOn(start, times));
      landed(times);
      last = null;
      await settled('别的窗口采纳的到了');
      if (chance(50) && !unsure) {
        const again = 2 + random(6);
        const wanted = effectOn(world.without, again);
        // 这一页原来就画着一笔效果的话，那一笔这时还算「能采纳」：等到按新取值画出来的再核对，不然读到的是旧取值的样子。
        // 正好调到别的窗口采纳的那个数：没有改动可画，等原来那一笔收掉。
        const drawn = page.draws();
        page.panel.set({ times: again });
        setTimeout(release, 30);
        await waitFor(() => (wanted === world.now ? page.effect() === null : page.draws() > drawn && page.panel.state().ready), '别的窗口采纳后再调').catch(() => {});
        check(`别的窗口采纳后马上再调 ${again}`, page.effect() ?? page.value(), toEditor(wanted));
        page.panel.reset();
      }
      release();
    } else if (route === 'here') {
      await turn(times, !unsure);
      await adopt();
      last = landed(times);
      await settled('采纳之后');
    } else {
      // 写成之前人接着在别的段里打字：两样都留下。采纳挪过去时越过的段不挑：在那里打字按合并的约定标成冲突、两份都留。
      await turn(times, !unsure);
      // 说不准、又认成上一次还立着的：调到同样的值没有改动，没有东西可采纳，也就等不到它写进去。
      if (unsure && !page.panel.state().ready) {
        if (!world.earlier() && !world.right(page.value(), (text) => toEditor(effectOn(text, times)))) problems.push(`没有可采纳的，可现在的样子不该是「采纳 ${times}」：${JSON.stringify(page.value())}`);
        return { problems, log, tags: tags.add('说不准') };
      }
      const changing = [...places(world.now, effectOn(start, times))];
      const free = parse(effectOn(start, times)).paragraphs.filter((one) => !crossed.has(one.key) && !world.spots.has(one.key) && !changing.some((place) => place === one.key || place.startsWith(`${one.key}.`)) && parse(world.now).paragraphs.some((two) => two.key === one.key));
      const release = env.net.hold('/commit');
      const adopting = page.panel.adopt();
      await waitFor(async () => (await env.stored()) !== world.now, '写进去了').catch(() => problems.push(`没写成：${page.panel.state().problem ?? page.panel.state().news}`));
      let typed = null;
      if (free.length > 0) {
        const found = pick(free);
        const added = `打字时加的${world.serial()}。`;
        typed = (text) => {
          const next = parse(text);
          next.paragraphs.find((one) => one.key === found.key)?.sentences.push(added);
          return write(next);
        };
        log.push(`提交时打字 ${found.key}`);
        page.type(toEditor(typed(world.now)));
      }
      release();
      await adopting;
      if (page.panel.state().problem) problems.push(`没采纳成：${page.panel.state().problem}`);
      landed(times);
      last = null;
      if (typed) world.both(typed);
      await settled('采纳之后');
    }
    // 说不准的时候不核对这一步，这一轮到此为止。
    if (unsure || world.vague) {
      world.now = await env.stored();
      return { problems, log, tags: tags.add('说不准') };
    }
    check(`采纳 ${times} 之后`, await env.stored(), world.now);
    if (left > 1 && chance(50) && problems.length === 0) {
      await elsewhere();
      last = null;
    }
  }
  if (world.without === null || problems.length > 0) return { problems, log, tags };

  /* 后来的改动，再撤销或再调 */
  let undone = last ? last.previous : null; // 最后这次采纳没发生过的那一份
  let clean = last !== null; // 后来的改动都没碰到这次改过的地方
  for (let left = random(4); left > 0; left -= 1) {
    const step = later();
    if (step.on(world.now) === world.now) continue;
    if (step.touches.some((place) => world.spots.has(place) || crossed.has(place))) clean = false;
    if (undone !== null) undone = step.on(undone);
    await elsewhere(step);
  }
  check('后来的改动', await env.stored(), world.now);
  if (problems.length > 0) return { problems, log, tags };

  if (clean && !page.tangled() && chance(45)) {
    tags.add('撤销');
    const before = world.now;
    log.push('撤销采纳');
    page.undo();
    check('撤销', await settled('撤销'), undone);
    if (adoptions === 1 && chance(50)) {
      tags.add('撤销后再调');
      const times = 1 + random(8);
      await turn(times);
      check(`撤销后再调 ${times}`, page.effect() ?? page.value(), toEditor(effectOn(undone, times)));
      page.panel.reset();
    }
    log.push('重做');
    page.redo();
    check('重做', await settled('重做'), before);
    return { problems, log, tags };
  }

  const route = pick(['same', 'reload', 'reconnect']);
  const times = 1 + random(8);
  log.push(`再调 ${times}（${route}）`);
  tags.add(`再调 ${route}${world.touched ? '（动过）' : ''}`);
  if (route === 'reload') page = await env.open();
  if (route === 'reconnect') {
    page.deaf = true;
    const step = later();
    if (step.on(world.now) !== world.now && !step.touches.some((place) => world.spots.has(place) || crossed.has(place))) {
      log.push(`没听说的改动 ${step.what} ${step.touches[0]}`);
      count(step);
      await env.person(world.now);
    }
    page.panel.set({ times });
    page.hear();
    await settled('重连');
  }
  const of = (text) => toEditor(effectOn(text, times));
  const want = of(world.start());
  await turn(times);
  const is = () => page.effect() ?? page.value();
  await waitFor(() => !retrying() && is() === want, '再调').catch(() => {});
  // 说不准的（挪过段落、别人又改过，改的是一模一样的两份之一）：几种结果都算对。
  if (is() !== want && world.right(is(), of)) return { problems, log, tags: tags.add('说不准') };
  if (world.earlier()) return { problems, log, tags: tags.add('站回更早的') };
  if (page.panel.state().problem) problems.push(`没算出来：${page.panel.state().problem}`); // 机器卡住时计算会到时限，和算错分得开
  check(`再调 ${times} 的效果`, is(), want);
  if (!world.vague) check('控件停在', page.panel.state().adopted?.times ?? null, world.touched ? null : world.resting);
  if (page.panel.state().ready) {
    await adopt();
    check('再调之后', await settled('再调之后'), effectOn(world.start(), times));
  }
  return { problems, log, tags };
}

export const rounds = (seed, more) => runRounds(round, seed, more);

await roundsCli(import.meta.url, round);
