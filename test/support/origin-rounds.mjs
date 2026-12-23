// 「采纳后再调从哪里算起」（lib/text/origin.mjs）的随机核对：和 tune-rounds.mjs 同一个模型，不开页面，一秒几千轮。
// 多跑：node test/support/origin-rounds.mjs <起始种子> <轮数>。
import { fileURLToPath } from 'node:url';
import { standing, startOf } from '../../plugin/lib/text/origin.mjs';
import { rng } from './rounds.mjs';
import { tuneModel } from './tune-model.mjs';

/** 跑一轮；回答 { problem, log, tag }，`problem` 没有问题时是 null。 */
export function originRound(seed) {
  const { random, chance, pick } = rng(seed);
  const world = tuneModel({ random, chance, pick });
  const log = [`文字 ${JSON.stringify(world.first)}`, `算法 ${JSON.stringify(world.plan)}`];
  const step = () => {
    const next = world.later();
    if (next.on(world.now) === world.now) return;
    log.push(`${next.what} ${next.touches[0]}`);
    world.count(next);
  };
  const judge = () => {
    if (world.adoptions.length === 0 || world.earlier()) return null;
    const stood = standing(world.adoptions, world.now);
    const is = stood ? startOf(stood, world.now) : world.now;
    if (!world.vague && (stood !== undefined) === world.touched) return stood ? '动过了却还立着' : '没动过却不立了';
    return world.right(is, (text) => text) ? null : `起点是 ${JSON.stringify(is)}，应该是 ${JSON.stringify(world.start())}`;
  };
  const done = (problem) => ({ problem, log: problem ? [...log, `现在 ${JSON.stringify(world.now)}`] : log, tag: world.vague ? '说不准' : world.touched ? '动过' : '没动过' });
  for (let left = 1 + random(3); left > 0; left -= 1) {
    const times = 2 + random(6);
    if (world.effectOn(world.start(), times) === world.now) break;
    const problem = judge();
    if (problem || world.vague || world.earlier()) return done(problem);
    world.landed(times);
    log.push(`采纳 ${times}`);
    for (let steps = random(4); steps > 0; steps -= 1) step();
  }
  return done(judge());
}

export function originRounds(seed, count) {
  const failed = [];
  const tags = {};
  for (let at = seed; at < seed + count; at += 1) {
    const { problem, log, tag } = originRound(at);
    tags[tag] = (tags[tag] ?? 0) + 1;
    if (problem) failed.push(`✖ ${at}\n  ${[...log, `→ ${problem}`].join('\n  ')}`);
  }
  return { failed, tags };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const [seed, count] = process.argv.slice(2).map(Number);
  const { failed, tags } = originRounds(seed, count);
  for (const one of failed) console.log(one);
  console.log(`从 ${seed} 起 ${count} 轮，${failed.length} 轮不对；${JSON.stringify(tags)}`);
  process.exit(failed.length > 0 ? 1 : 0);
}
