// 文档面板随机核对的模型（tune-rounds.mjs 开着页面跑，text-origin.test.mjs 只跑「采纳后再调从哪里算起」的纯函数，用同一份）。
// 同时推着两份文字走：「现在」和「这次采纳没发生过、别的改动都照样做」的那一份。后来的改动按段、按句写定死的值，两份上能照样做。
// 算法全是相对的（在后面接字、插一段），在采纳后的样子上再算就会叠上去。

import { adoptionOf, standing } from '../../plugin/lib/text/origin.mjs';

/* ---------- 文字：一个标题，几段，每段一个记号和几句话 ---------- */

/** 整份文字 ↔ { eol, paragraphs: [{ key, sentences }] }。算法和模型用同一份（下面把源码送进 Worker）。 */
export function parse(text) {
  const eol = text.includes('\r\n') ? '\r\n' : '\n';
  const [title, ...rest] = text.trimEnd().split(eol + eol);
  return {
    eol,
    title,
    paragraphs: rest.map((one) => {
      const at = one.indexOf('：');
      return { key: one.slice(0, at), sentences: one.slice(at + 1).split(/(?<=。)/) };
    }),
  };
}
export function write({ eol, title, paragraphs }) {
  return [title, ...paragraphs.map(({ key, sentences }) => `${key}：${sentences.join('')}`)].join(eol + eol) + eol;
}
/** 算法要做的几件事套在文字上。 */
function apply(text, times, plan) {
  const doc = parse(text);
  for (const job of plan) {
    const at = doc.paragraphs.findIndex((one) => one.key === job.key);
    if (at < 0) continue;
    const found = doc.paragraphs[at];
    if (job.do === 'cut') doc.paragraphs.splice(at, 1);
    if (job.do === 'tail') found.sentences.push(`附${'又'.repeat(times)}。`);
    if (job.do === 'head') found.sentences[0] = found.sentences[0].replace('。', `${'再'.repeat(times)}。`);
    if (job.do === 'add') doc.paragraphs.splice(at + 1, 0, { key: job.made, sentences: [`插进来的${'话'.repeat(times)}。`] });
    if (job.do === 'top') doc.paragraphs.unshift(...doc.paragraphs.splice(at, 1));
  }
  return write(doc);
}
export const computeOf = (plan) => `(inputs, artifact) => {
  ${parse}
  ${write}
  ${apply}
  const now = artifact.docs['text/body'].text;
  const next = apply(now, inputs.times, ${JSON.stringify(plan)});
  return next === now ? [] : [{ op: 'update', path: 'text/body', patch: { text: next } }];
}`;

/** 插过两次的那一段会有一模一样的两份：各段的名字带上第几份。 */
function named(text) {
  const times = new Map();
  return parse(text).paragraphs.map(({ key, sentences }) => {
    times.set(key, (times.get(key) ?? 0) + 1);
    return { key, name: `${key}#${times.get(key)}`, sentences };
  });
}
/** 两份之间动过的地方：某段的第几句、整段（多了、少了、同名的多出一份）、换了先后的那几段。 */
export function places(before, after) {
  const [a, b] = [named(before), named(after)];
  const found = new Set();
  const at = (list, one) => list.findIndex(({ name }) => name === one.name);
  for (const [list, others] of [[a, b], [b, a]]) for (const one of list) if (at(others, one) < 0) found.add(one.key);
  const both = a.filter((one) => at(b, one) >= 0);
  both.forEach((one, i) => {
    const other = b[at(b, one)];
    for (let index = 0; index < Math.max(one.sentences.length, other.sentences.length); index += 1) if (one.sentences[index] !== other.sentences[index]) found.add(`${one.key}.${index}`);
    for (const next of both.slice(i + 1)) if (at(b, next) < at(b, one)) found.add(one.key).add(next.key);
  });
  return found;
}
/** 这一段（或者里面的一句）有一模一样的两份：动的是哪一份，按差异认不出。 */
const twins = (text, key) => {
  const same = parse(text).paragraphs.filter((one) => one.key === key);
  return same.length > 1 || same.some(({ sentences }) => new Set(sentences).size < sentences.length);
};
/** 从一份到另一份，有没有哪一段删掉了、挪走了：留下的空档旁边再整段地删，原样该插回哪说不准。 */
const holes = (before, after) => {
  const [a, b] = [before, after].map((text) => named(text).map(({ name }) => name));
  return a.filter((name) => b.includes(name)).join() !== b.filter((name) => a.includes(name)).join() || a.some((name) => !b.includes(name));
};

/** 段一样、只是先后不同。 */
const sameParagraphs = (one, other) => named(one).map((each) => JSON.stringify(each)).sort().join() === named(other).map((each) => JSON.stringify(each)).sort().join();

/** 一轮的文字、算法和两份世界。随机数按这里的先后取，改动了次序旧种子就对不上了。 */
export function tuneModel({ random, chance, pick }) {
  let serial = 0;
  const words = () => pick(['说得很细，细到不必要', '先讲结论', '留给下周再看', '这句带个表情 🙂', '数字是 1.5 倍', '很长的一句话，长到手机上要折好几行才放得下，读的人得来回找', '好']);
  const sentence = () => `${words()}${(serial += 1)}。`;
  const eol = chance(25) ? '\r\n' : '\n';
  const first = write({ eol, title: '# 周报', paragraphs: Array.from({ length: 3 + random(4) }, (_, index) => ({ key: `段${index + 1}`, sentences: Array.from({ length: 1 + random(3) }, sentence) })) });
  const keys = parse(first).paragraphs.map(({ key }) => key);
  const plan = [];
  for (let left = 1 + random(4); left > 0; left -= 1) {
    const what = pick(['cut', 'cut', 'tail', 'head', 'head', 'add', 'top']);
    const key = pick(keys);
    // 挪到最前的段不再做别的：挪了又改，按差异认不出是同一段，模型也说不准。
    if (plan.some((one) => one.key === key && (one.do === what || one.do === 'cut' || one.do === 'top' || what === 'top' || what === 'cut'))) continue;
    plan.push({ do: what, key, ...(what === 'add' ? { made: `新${key}` } : {}) });
  }
  // 挪到最前时和它换了先后的那几段（它自己和原来在它前面的）：按差异认成挪的是哪一段都行。
  const crossed = new Set(plan.filter((one) => one.do === 'top').flatMap((one) => keys.slice(0, keys.indexOf(one.key) + 1)));
  const effectOn = (text, times) => apply(text, times, plan);

  const world = {
    first,
    plan,
    crossed,
    effectOn,
    serial: () => (serial += 1),
    now: first,
    /** 没采纳过的那一份；没站在哪次采纳上时是 null。 */
    without: null,
    /** 采纳改到的那几处后来有人动过。 */
    touched: false,
    spots: new Set(),
    /**
     * 按差异说不准，几种结果都说得通：挪过段落、别人又改过；紧挨着删掉、挪走的地方整段整段地删，认不出原样该插回哪；
     * 改的是一模一样的两份里的一份，认不出是不是采纳的那一份。
     */
    vague: false,
    resting: 1,
    /** 每次采纳记下的（origin.mjs 的）。 */
    adoptions: [],
    /** 最后一次采纳动过了，可是碰巧又是更早那次采纳之后的样子：站回那一次，从它之前算起。这份模型只推着最后一次的走，不核对。 */
    earlier: () => world.touched && world.adoptions.length > 1 && standing(world.adoptions.slice(0, -1), world.now) !== undefined,
    /** 下一次采纳、再调从哪一份算起。 */
    start: () => (!world.touched && world.without !== null ? world.without : world.now),
    /** 后来的一步：改某段的一句、删一段、末尾添一段。`on` 回答它在一份文字上怎么做；`same`：按原话找那一句，不按第几句；一字不差的有几句，改的是哪一句就有几种，都列出来。 */
    later() {
      const doc = parse(world.now);
      const what = doc.paragraphs.length === 0 ? 'new' : pick(['set', 'set', 'set', 'set', 'drop', 'new']);
      if (what === 'new') {
        const made = { key: `后${(serial += 1)}`, sentences: [sentence()] };
        const on = (text) => {
          const next = parse(text);
          next.paragraphs.push(structuredClone(made));
          return write(next);
        };
        return { what, touches: [made.key], on, same: (text) => [on(text)] };
      }
      const found = pick(doc.paragraphs);
      const step = (change) => (text) => {
        const next = parse(text);
        const at = next.paragraphs.findIndex((one) => one.key === found.key);
        if (at >= 0) change(next.paragraphs, at);
        return write(next);
      };
      if (what === 'drop') {
        const on = step((paragraphs, at) => paragraphs.splice(at, 1));
        return { what, touches: [found.key, ...found.sentences.map((_, index) => `${found.key}.${index}`)], on, same: (text) => [on(text)] };
      }
      const index = random(found.sentences.length);
      const next = sentence().replace('。', '改。');
      const put = (which) => step((paragraphs, at) => {
        const { sentences } = paragraphs[at];
        if (which(sentences) in sentences) sentences[which(sentences)] = next;
      });
      const same = (text) => {
        const there = parse(text).paragraphs.find((one) => one.key === found.key)?.sentences ?? [];
        return there.flatMap((one, k) => (one === found.sentences[index] ? [put(() => k)(text)] : []));
      };
      return { what, touches: [found.key, `${found.key}.${index}`], on: put(() => index), same };
    },
    count(step) {
      if (step.touches.some((place) => world.spots.has(place))) world.touched = true;
      if (world.spots.size > 0 && (step.touches.some((place) => crossed.has(place)) || (gaps && step.what === 'drop') || [world.now, ...bases].some((text) => twins(text, step.touches[0])))) world.vague = true;
      if (world.without !== null) world.without = step.on(world.without);
      others = [...new Set(others.flatMap((text) => [step.on(text), ...step.same(text)]))];
      world.now = step.on(world.now);
    },
    /** 和采纳没有关系的一步：几份上都做。 */
    both(change) {
      [world.now, world.without] = [change(world.now), change(world.without)];
      others = others.map(change);
    },
    /** 采纳之后往前走一步。 */
    landed(times) {
      const previous = world.now;
      const start = world.start();
      const after = effectOn(start, times);
      world.spots = new Set([...places(start, after), ...places(previous, after)]);
      bases = [start, previous];
      gaps = bases.some((text) => holes(text, after));
      others = [start];
      world.adoptions.push(adoptionOf({ version: world.adoptions.length + 1, inputs: { times } }, previous, after, standing(world.adoptions, previous)));
      Object.assign(world, { without: start, now: after, resting: times, touched: false, vague: false });
      return { previous };
    },
    /** `text`（从 `of(起点)` 算出来的）对不对；说不准的时候几种都行，段的先后也不挑。 */
    right: (text, of) => text === of(world.start()) || (world.vague && [world.now, ...others].some((one) => sameParagraphs(text, of(one)))),
  };
  let gaps = false; // 这次采纳删掉了、挪走了整段
  let bases = []; // 这次采纳写在哪份上、从哪份算起
  let others = []; // 说不准的时候，「没发生过」的那一份还可能是哪几种
  return world;
}
