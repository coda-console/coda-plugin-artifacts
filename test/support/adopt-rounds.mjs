// 随机地采纳、改动、撤销或再调一块面板，拿一个不看实现的模型核对（view-adopt-random.test.mjs 里跑一组；多跑：node test/support/adopt-rounds.mjs <起始种子> <秒数> [等待缩短几倍] [每次都走的路线]）。
// 模型同时推着两块白板走：「现在」，和「这次采纳没发生过、别的改动都照样做」的那块。后来的改动写的都是定死的值，所以两块上能照样做：
// - 撤销采纳：应该到「没发生过」的那块，外加采纳新建、之后又有人动过的；再重做，回到撤销之前；
// - 再调：应该等于在「没发生过」的那块（从第一次采纳之前算起）上用新取值算一遍；采纳改到的那几处后来有人动过的，从现在算、控件回默认；
// - 自己的步数一步不少，撤销、重做到底都走得通。
// 页面自己撑高的形状（只认这个元素按自己现在的文字算出来的高）、模块补上的先后不算差别；贴纸跟着宿主走，两边都先跟到位再比。
// 采纳的回答有时一直丢到总时限（写成了的、没写成的都有），面板不确定，连上之后才查清：写成了的和平常一样，没写成的不留空步、不重交。
// 哪些是采纳挪的，看算法里写着要挪谁，不问产品代码；几笔采纳谁先谁后，看发起的先后。
import { fileURLToPath } from 'node:url';
import { adoptPage, core, hurry, panel, quicken } from './adopt-page.mjs';
import { waitFor } from './mock-coda.mjs';

const META = 'board/meta';
const pathOf = (id) => `elements/${id}`;
const COLORS = ['yellow', 'blue', 'green', 'pink'];
const LONG = '长长的一行\n'.repeat(24);

/* ---------- 面板的算法：都是相对的，在采纳过的样子上再算就会叠上去 ---------- */

/** 一份计划（算法要做的几件事）→ 算法源码；模型用的也是这一份。 */
const computeOf = (plan) => `(inputs, artifact) => {
  const n = inputs.times;
  const docs = artifact.docs;
  const writes = [];
  let order = null;
  const has = (id) => ("elements/" + id) in docs;
  for (const one of ${JSON.stringify(plan)}) {
    const path = "elements/" + one.id;
    if (one.do === "make") {
      const data = { ...one.data, x: one.data.x + n * 10 };
      const host = one.on && docs["elements/" + one.on];
      if (host) Object.assign(data, { x: host.x + 40 + n * 10, y: host.y + 40, on: [one.on, host.x, host.y, host.x + 40 + n * 10, host.y + 40] });
      writes.push({ op: "set", path, data });
      continue;
    }
    if (!has(one.id)) continue;
    const now = docs[path];
    if (one.do === "take") writes.push({ op: "delete", path });
    if (one.do === "x") writes.push({ op: "update", path, patch: { x: now.x + one.by * n } });
    if (one.do === "h") writes.push({ op: "update", path, patch: { h: now.h + one.by * n } });
    if (one.do === "text") writes.push({ op: "update", path, patch: { text: now.text + one.add.repeat(n) } });
    if (one.do === "color") writes.push({ op: "update", path, patch: { color: one.colors[n % one.colors.length] } });
    if (one.do === "front" || one.do === "back" || one.do === "up") {
      order = order || docs["board/meta"].order.slice();
      const at = order.indexOf(one.id);
      order.splice(at, 1);
      order.splice(one.do === "front" ? order.length : one.do === "back" ? 0 : Math.min(order.length, at + n), 0, one.id);
    }
  }
  if (order) {
    const gone = new Set(writes.filter((one) => one.op === "delete").map((one) => one.path.slice(9)));
    writes.push({ op: "update", path: "board/meta", patch: { order: order.filter((id) => !gone.has(id)) } });
  }
  return writes;
}`;

/* ---------- 模型 ---------- */

const ends = (doc) => (doc.type === 'arrow' ? [doc.from, doc.to] : []);
/** 整份内容照文件存取一遍的样子：少了一头的箭头去掉，缺的字段补齐，先后里去掉不在的、没列的按编号排在后面。 */
function filed(all) {
  const docs = Object.fromEntries(Object.entries(all).filter(([, doc]) => ends(doc).every((id) => all[pathOf(id)])));
  const there = Object.keys(docs).filter((path) => path !== META).map((path) => path.slice('elements/'.length));
  const order = docs[META].order.filter((id) => there.includes(id));
  order.push(...there.filter((id) => !order.includes(id)).sort());
  const { title, content } = core.composeBoard(new Map(Object.entries({ ...docs, [META]: { ...docs[META], order } })));
  const result = Object.fromEntries(core.decomposeBoard({ title, content: core.parseBoardContent(content) }));
  return followed(result);
}
function written(docs, writes) {
  const next = { ...docs };
  for (const { op, path, data, patch } of writes) {
    if (op === 'delete') delete next[path];
    else if (op === 'set') next[path] = data;
    else if (next[path]) next[path] = { ...next[path], ...patch };
  }
  return filed(next);
}
/** 贴纸跟着宿主走到位、记下宿主现在的位置（页面过一会儿才存）。 */
function followed(docs) {
  const next = { ...docs };
  for (const [path, doc] of Object.entries(docs)) {
    const host = doc.type === 'sticker' && doc.on && docs[pathOf(doc.on[0])];
    if (!host) continue;
    const [id, hostX, hostY, atX, atY] = doc.on;
    const still = doc.x === atX && doc.y === atY;
    const [x, y] = still ? [doc.x + host.x - hostX, doc.y + host.y - hostY] : [doc.x, doc.y];
    next[path] = { ...doc, x, y, on: [id, host.x, host.y, x, y] };
  }
  return next;
}
const orderOf = (docs) => docs[META].order;
/** 算法新建的（n 开头）排在哪不比：再调时它已经在白板上，就留在原位，不像头一次那样排到最后。 */
const placed = (docs) => orderOf(docs).filter((id) => !id.startsWith('n')).join();
const same = (a, b) => core.canonicalValuesEqual(a, b);
const texts = new Map();
function grown(doc) {
  const key = `${doc.kind} ${doc.w} ${doc.h} ${doc.text}`;
  if (!texts.has(key)) texts.set(key, core.createFontFitContent()(core.parseBoardContent({ elements: [{ ...doc, id: 'one' }] })).elements[0]);
  return texts.get(key);
}
/** 一样；或者形状只差高，高的那个正好是它自己按现在的文字从矮的那个撑出来的。`was`：这一页还没读到采纳时手里的它，存进去的是照那时的文字撑的。 */
const alike = (a, b, was) => {
  if (same(a, b)) return true;
  if (a?.type !== 'shape' || b?.type !== 'shape' || !same({ ...a, h: 0 }, { ...b, h: 0 })) return false;
  const [low, high] = a.h < b.h ? [a, b] : [b, a];
  return grown(low).h === high.h || (was?.type === 'shape' && [low.h, high.h].includes(grown(was).h));
};
/** 两份内容差在哪（空的就是一样）。 */
function differences(is, want, { order = true, loose, stale } = {}) {
  [is, want] = [followed(is), followed(want)];
  const found = [];
  for (const path of new Set([...Object.keys(is), ...Object.keys(want)])) {
    if (path === META) continue;
    // 没有宿主的贴纸，页面会把它贴到底下的上面；宿主刚挪走就没了的，跟着走的那段还没存，也算不出来了。
    if (want[path]?.type === 'sticker' && is[path] && !want[pathOf(want[path].on?.[0])]) {
      const loose = (doc) => ({ ...doc, on: null, ...(want[path].on ? { x: 0, y: 0 } : {}) });
      if (same(loose(is[path]), loose(want[path]))) continue;
    }
    // 贴纸落到了宿主底下（撤销过挪层级的一步，整份先后跟着退）：再动它，白板就不当它还贴着。
    const under = want[path]?.type === 'sticker' && want[path].on && orderOf(is).indexOf(want[path].on[0]) > orderOf(is).indexOf(path.slice('elements/'.length));
    if (under && is[path] && same({ ...is[path], on: null }, { ...want[path], on: null })) continue;
    if (alike(is[path], want[path], stale?.[path])) continue;
    if (loose?.has(path) && same({ ...is[path], h: 0 }, { ...want[path], h: 0 })) continue;
    found.push(`${path} 是 ${JSON.stringify(is[path])?.slice(0, 140)}，应该是 ${JSON.stringify(want[path])?.slice(0, 140)}`);
  }
  if (order && placed(is) !== placed(want)) found.push(`先后是 ${placed(is)}，应该是 ${placed(want)}`);
  return found;
}
/** 后来的一步在一份内容上怎么写；这份内容里没有那个元素就没有可写的。 */
function writesOf(step, docs) {
  if (step.do === 'make') return [{ op: 'set', path: pathOf(step.id), data: step.data }];
  if (!docs[pathOf(step.id)]) return [];
  if (step.do === 'take') return Object.keys(docs).filter((path) => path === pathOf(step.id) || ends(docs[path]).includes(step.id)).map((path) => ({ op: 'delete', path }));
  if (step.do === 'set') return [{ op: 'update', path: pathOf(step.id), patch: step.patch }];
  const rest = orderOf(docs).filter((id) => id !== step.id);
  return [{ op: 'update', path: META, patch: { order: step.do === 'front' ? [...rest, step.id] : [step.id, ...rest] } }];
}

/* ---------- 一轮 ---------- */

/** 跑一轮；回答 { problems, tags }：差在哪，这一轮走到了什么。`always`：每次采纳都走这条路线。 */
export async function round(t, seed, always) {
  let state = (seed * 7919 + 17) % 2147483647;
  const random = (n) => (state = (state * 48271) % 2147483647) % n;
  const chance = (percent) => random(100) < percent;
  const pick = (list) => list[random(list.length)];
  const log = [];
  const tags = new Set();
  const problems = [];
  const check = (what, found) => problems.push(...found.map((one) => `${what}：${one}`));

  const fresh = (() => {
    let count = 0;
    return (prefix) => `${prefix}${(count += 1)}`;
  })();
  const element = (index) => {
    const at = { x: index * 1000, y: random(3) * 10, w: 160, h: 50 + random(3) * 20 };
    return chance(45) ? { type: 'shape', kind: 'rect', text: chance(60) ? LONG : '短', ...at } : { type: 'note', text: '便签', color: pick(COLORS), ...at };
  };
  const board = Object.fromEntries(Array.from({ length: 3 + random(4) }, (_, index) => [pathOf('abcdefg'[index]), element(index)]));
  const names = Object.keys(board).map((path) => path.slice('elements/'.length));
  // 有时有一支箭头：拿掉它的一头，它跟着没了。
  if (chance(40)) board['elements/z'] = { type: 'arrow', from: names[0], to: names[1], fromSide: 'r', toSide: 'l', color: 'gray' };
  // 有时有两个叠在一起的便签，一张贴纸贴在其中一个上（或者由算法来贴）。
  const HOSTS = ['p', 'q'];
  const stuck = chance(40);
  if (stuck) for (const id of HOSTS) board[pathOf(id)] = { type: 'note', x: 90_000, y: 0, w: 300, h: 300, text: '垫子', color: 'pink' };
  if (stuck && chance(50)) board['elements/s'] = { type: 'sticker', x: 90_040, y: 40, size: 48, art: 'star', on: ['p', 90_000, 0, 90_040, 40] };
  const anyone = Object.keys(board).map((path) => path.slice('elements/'.length)).filter((id) => !HOSTS.includes(id) && id !== 's');
  const plan = Array.from({ length: 1 + random(4) }, () => {
    const what = pick(['make', 'take', 'x', 'h', 'text', 'color', 'front', 'back', 'up']);
    if (what === 'make' && stuck && chance(50)) return { do: what, id: fresh('n'), on: 'p', data: { type: 'sticker', x: 0, y: 0, size: 48, art: 'star' } };
    if (what === 'make') return { do: what, id: fresh('n'), data: element(20 + random(9)) };
    return { do: what, id: pick(['take', 'front', 'back', 'up'].includes(what) ? anyone : names), by: 10 + random(5) * 10, add: chance(50) ? '。' : '再来一行\n'.repeat(3), colors: COLORS.slice(0, 3) };
  });
  // 一个元素既拿掉又改的不算数：拿掉的那件事说了算。
  const taken = new Set(plan.filter((one) => one.do === 'take').map((one) => one.id));
  const jobs = plan.filter((one) => one.do === 'take' || !taken.has(one.id)).filter((one, index, all) => one.do !== 'take' || all.findIndex((other) => other.do === 'take' && other.id === one.id) === index);
  const compute = computeOf(jobs);
  const model = (0, eval)(compute);
  const movers = new Set(jobs.filter((one) => ['front', 'back', 'up'].includes(one.do)).map((one) => one.id)); // 算法写着要挪层级的
  const renewed = jobs.filter((one) => one.do === 'make').map((one) => one.id); // 算法自己新建的：再采纳时可能重新排到最上面
  // 第二块面板只做一件写死的事：给一个元素换个高低，或者把它放到最上面。
  const side = { id: pick(names), front: chance(40) };
  const second = `(inputs, artifact) => {
    const order = artifact.docs["board/meta"].order, id = ${JSON.stringify(side.id)};
    if (inputs.times === 1 || !order.includes(id)) return [];
    return [${side.front} ? { op: "update", path: "board/meta", patch: { order: [...order.filter((one) => one !== id), id] } } : { op: "update", path: "elements/" + id, patch: { y: 7777 } }];
  }`;
  const effectOn = (docs, times) => written(docs, model({ times }, { docs }));
  log.push(`算法 ${JSON.stringify(jobs.map(({ data, by, add, colors, ...one }) => (data ? { ...one, type: data.type, long: data.text === LONG } : one)))}`);

  const env = await adoptPage(t, { compute, second, elements: board });
  let now = await env.docs();
  /** 没采纳过的那块；没站在哪次采纳上时是 null。 */
  let without = null;
  let touched = false; // 采纳改到的那几处后来有人动过；null：说不准（只挪了先后的采纳，后来又有人挪）
  let vague = false; // 后来有人挪了先后：谁挪的说不准时，先后只按「没挪过的之间不变」核对
  let mixed = false; // 同上，从第一次采纳算起
  let spots = new Set();
  let resting = 1;
  const roamed = new Set(); // 最后一次采纳之后又被人挪了层级的
  let jumbled = false; // 自己挪层级的一步撤销过，整份先后都跟着退了
  let left = {}; // 最后一次采纳留下的样子
  const lefts = []; // 每一次采纳留下的样子
  let origin = null; // 最后一次采纳时，没采纳过的那块
  let mine = 0; // 撤销栈上应该有几步
  let redo = 0; // 能重做的应该有几步
  const swallowed = new Set(); // 改过高、文字照样撑得更高的：存进文件的只有撑出来的高，看不出改过
  let edited = new Set(); // 最后一次采纳之后真有人改过的元素
  const turned = new Set(); // 贴纸里换了宿主、没换回来的（换回来就和没动过一样）
  let firm = false; // 采纳改到的那几处，除了换宿主还有人动过

  let view = await env.open();
  /** 后来的一步：别人的写进模块，自己的在这一页上改。 */
  const later = () => {
    for (;;) {
      const step = anything();
      // 做了等于没做的不算一步；正好改回哪次采纳留下的那个值，和没动过（或站回那一次）分不出来，也不要。
      const next = written(now, writesOf(step, now));
      const path = pathOf(step.id);
      if (step.do === 'set' && !step.bind && spots.has(path) && lefts.some((docs) => alike(next[path], docs[path]))) continue;
      if (!same(now, next)) return step;
    }
  };
  const anything = () => {
    const ids = orderOf(now);
    const what = ids.length === 0 ? 'make' : pick(['make', 'take', 'set', 'set', 'set', 'set', 'front', 'back', ...(stuck ? ['bind', 'bind'] : [])]);
    if (what === 'bind') {
      // 贴纸在原地换到叠着的另一个便签上。
      const id = pick(ids.filter((one) => now[pathOf(one)].type === 'sticker').concat('没有'));
      const sticker = now[pathOf(id)];
      const to = HOSTS.find((one) => one !== sticker?.on?.[0]);
      const [host, was] = [now[pathOf(to)], now[pathOf(sticker?.on?.[0])]];
      return host && was && host.x === was.x && host.y === was.y ? { do: 'set', id, bind: true, patch: { x: sticker.x, y: sticker.y, on: [to, host.x, host.y, sticker.x, sticker.y] } } : { do: 'set', id: '没有', patch: {} };
    }
    if (what === 'make') return { do: what, id: fresh('m'), data: element(40 + random(9)) };
    if (what !== 'set') return { do: what, id: pick(what === 'take' ? ids : ids.filter((one) => !HOSTS.includes(one) && now[pathOf(one)].type !== 'sticker').concat('没有')) };
    const id = pick(ids);
    if (now[pathOf(id)].type === 'sticker') return { do: what, id, patch: { size: 40 + random(3) } };
    if (HOSTS.includes(id)) return { do: what, id, patch: pick([{ x: 90_000 + random(5) * 100 }, { text: `垫${random(9)}` }]) };
    if (now[pathOf(id)].type === 'arrow') return { do: what, id, patch: { label: `线${random(9)}` } };
    return { do: what, id, patch: pick([{ x: 5000 + random(9) * 100 }, { h: 90 + random(9) * 10 }, { text: chance(40) ? LONG + random(9) : `字${random(9)}` }, { y: 700 + random(9) }]) };
  };
  /** 自己改一个撑高了的形状：手里看到的就是撑高的样子，高度跟着这一步存进去。 */
  const own = (step) => {
    const doc = now[pathOf(step.id)];
    return step.do === 'set' && doc?.type === 'shape' ? { ...step, patch: { h: grown(doc).h, ...step.patch } } : step;
  };
  /** 自己删掉垫着的便签，或者删掉贴纸又放回来，贴纸会贴到底下的另一个上：这样的一步撤销了不算等于没改。 */
  const sticks = (step) => step.do === 'take' && (HOSTS.includes(step.id) || now[pathOf(step.id)]?.type === 'sticker');
  const count = (step) => {
    const path = pathOf(step.id);
    const next = written(now, writesOf(step, now));
    const real = !same(now[path], next[path]);
    if (step.patch?.h && next[path].type === 'shape' && grown(next[path]).h !== next[path].h) swallowed.add(path);
    // 撑高的大小存进过文件（或者采纳过不止一次），文字又被改：高退不净，不核对。
    if (step.patch?.text && next[path].type === 'shape' && spots.has(path) && (lefts.length > 1 || now[path].h !== left[path]?.h)) swallowed.add(path);
    if (step.bind) turned.has(path) ? turned.delete(path) : turned.add(path);
    else if (real) edited.add(path);
    if (step.do === 'front' || step.do === 'back') {
      // 先后本来就说不准时，和手里的一样不等于文件里也一样。
      if (!mixed && String(orderOf(next)) === String(orderOf(now))) return;
      vague = true;
      mixed = true;
      roamed.add(step.id);
      if (spots.size === 0) touched = null;
    } else if (real && spots.has(path)) {
      if (!step.bind) firm = true;
      touched = firm || [...turned].some((one) => spots.has(one));
    }
    if (without) without = written(without, writesOf(step, without));
    // 换回来的贴纸和没动过一样。
    const back = step.bind && !turned.has(path) && !edited.has(path);
    if (back && without?.[path] && origin?.[path]) without = { ...without, [path]: origin[path] };
    if (back && world?.[path] && last?.previous[path]) world = { ...world, [path]: last.previous[path] };
    now = next;
  };
  const elsewhere = async (step) => {
    log.push(`别人 ${JSON.stringify(step).slice(0, 120)}`);
    const writes = writesOf(step, now);
    count(step);
    await env.others(...writes);
  };
  const here = (step) => {
    if (step.bind) return false; // 界面上没有这个动作，只有别人（助手）会写
    log.push(`自己 ${JSON.stringify(step).slice(0, 120)}`);
    const was = view.shown().elements;
    if (step.do !== 'make' && !was.some(({ id }) => id === step.id)) return false; // 自己刚拿掉的
    const edit = (elements) => {
      if (step.do === 'make') return [...elements, core.normalizeElement({ ...step.data, id: step.id })];
      if (step.do === 'take') return elements.filter((one) => one.id !== step.id && !ends(one).includes(step.id));
      if (step.do === 'set') return elements.map((one) => (one.id === step.id ? core.normalizeElement({ ...one, ...step.patch }) : one));
      const rest = elements.filter(({ id }) => id !== step.id);
      const one = elements.find(({ id }) => id === step.id);
      return step.do === 'front' ? [...rest, one] : [one, ...rest];
    };
    const wanted = edit(was);
    const changed = view.edit(edit);
    // 改成一样的不记步。
    const real = changed && !same(was, wanted);
    if (real) (mine += 1), (redo = 0);
    return real;
  };
  const back = () => (view.undo(), (mine -= 1), (redo += 1));
  const forth = () => (view.redo(), (mine += 1), (redo -= 1));
  const steps = async (what) => {
    // 说过没写成的，白板越过它的依据时再占一次位置、查最后一次：等它有着落。
    await waitFor(() => view.places() === 0, '占的位置都有着落').catch(() => {});
    const { canUndo, canRedo, redoDepth } = view.history();
    if (view.places() !== 0) problems.push(`${what}：撤销栈里还占着 ${view.places()} 个位置`);
    if (canUndo !== mine > 0 || canRedo !== redo > 0 || redoDepth !== redo) problems.push(`${what}：应该能撤销 ${mine} 步、重做 ${redo} 步，是 ${canUndo ? '能' : '不能'}撤销、重做 ${redoDepth} 步`);
  };
  /** 提交到了模块，做得慢，到总时限还没做完；这时已经查得了，模块要等它做完才答。 */
  /** 回答都丢了：连不上，或者以桥接层的 502 回来。 */
  const outageOf = (commits, options) => {
    const bridge = chance(50);
    if (bridge) tags.add('回答成了 502');
    return env.outage(commits, { ...options, bridge });
  };
  const dawdle = () => {
    tags.add('不确定（还在做）');
    env.stick(new Promise((resolve) => setTimeout(resolve, 1500)).then(() => env.stick(null)));
    return outageOf('slow', { lookups: false });
  };
  /** 不确定的都查清了，占的位置都有了着落。 */
  const cleared = () => waitFor(() => view.places() === 0 && !(view.state().unsure > 0), '查清了').catch(() => {}); // 没等到的，下面查步数时会说
  const settled = async (what) => {
    try {
      await view.quiet();
    } catch (error) {
      problems.push(`${what}：停不下来（${view.state().problem ?? error.message}）`);
    }
    return env.docs();
  };
  let last = null; // 最后一次采纳：{ previous, made, moved }
  let world = null; // 最后这次采纳没发生过的那块
  let stale = null; // 重读期间这一页手里的那一份
  /** 和模型核对；往下以文件里的为准：撑高可能已经存进去了，相对的算法从那儿算。 */
  const agreed = async (what) => {
    const is = await settled(what);
    check(what, differences(is, now, { order: !(mixed && without), stale }));
    if (problems.length > 0) return is;
    // 页面给贴纸换了宿主，也算有人动过。
    for (const path of spots) if (is[path]?.type === 'sticker' && is[path].on?.[0] !== now[path]?.on?.[0]) (firm = touched = true), edited.add(path);
    now = is;
    const synced = (docs) => docs && { ...docs, ...Object.fromEntries(Object.keys(is).filter((path) => path !== META && !spots.has(path) && docs[path]).map((path) => [path, is[path]])) };
    without = synced(without);
    world = synced(world);
    if (last) last.previous = synced(last.previous);
    return is;
  };
  /** 采纳之后模型往前走一步。 */
  const landed = (times) => {
    const start = touched === false && without ? without : now;
    const after = effectOn(start, times);
    // 调回了第一次采纳之前、这次又没动它的，不算采纳改到的。
    spots = new Set(Object.keys({ ...now, ...start, ...after }).filter((path) => path !== META && (!same(start[path], after[path]) || (start !== now && !same(now[path], after[path])))));
    const previous = now;
    if (start === now) mixed = false;
    without = start;
    now = after;
    left = after;
    lefts.push(after);
    origin = start;
    resting = times;
    touched = false;
    vague = false;
    edited = new Set();
    turned.clear();
    roamed.clear();
    jumbled = false;
    firm = false;
    return { previous, made: Object.keys(after).filter((path) => !previous[path]), moved: new Set([...movers, ...renewed]) };
  };

  // 先有几步自己的，撤销栈不是空的。
  for (let count = random(3); count > 0; count -= 1) {
    const step = later();
    if (here(step)) now = written(now, writesOf(own(step), now));
  }
  await agreed('开头');

  /* 采纳一到三次 */
  let adoptions = 0;
  for (let more = 1 + random(3); more > 0 && problems.length === 0; more -= 1) {
    const times = 2 + random(6);
    let start = touched === false && without ? without : now;
    if (touched === null || differences(now, effectOn(start, times), { order: !mixed }).length === 0) break;
    const picked = pick(['here', 'here', 'window', 'waiting', 'overlap', 'lost']);
    const route = always ?? picked;
    log.push(`采纳 ${times}（${route}）`);
    tags.add(`采纳 ${route}`);
    let chained = start === without ? spots : new Set();
    let from = await env.docs();
    adoptions += 1;
    if (route === 'window') {
      const target = effectOn(start, times);
      const writes = Object.keys({ ...from, ...target }).filter((path) => !alike(from[path], target[path])).map((path) => (target[path] ? { op: 'set', path, data: target[path] } : { op: 'delete', path }));
      const release = chance(50) ? env.hold('/proposals') : () => {};
      await env.window(times, writes);
      landed(times);
      last = null;
      // 这一页听到了、方案列表可能还没刷新。
      await waitFor(() => view.doc.caughtUp() && differences(Object.fromEntries(core.decomposeBoard(view.doc.value())), now).length === 0, '白板到了').catch(() => problems.push('别的窗口采纳的没到这一页'));
      if (chance(50)) {
        const again = 2 + random(6);
        await view.turn(again);
        await waitFor(() => view.state().problem === null && !panel.open.running, '读到采纳记录');
        const want = effectOn(without, again);
        const is = written(await env.docs(), Object.entries(view.effect() ?? {}).map(([path, data]) => (data ? { op: 'set', path, data } : { op: 'delete', path })));
        check(`别的窗口采纳后马上再调 ${again}`, differences(is, want, { order: !mixed }));
      }
      setTimeout(release, 30);
      await settled('别的窗口采纳后');
    } else {
      await view.turn(times);
      if (route === 'here') {
        await view.adopt();
        if (view.state().problem || view.state().news) problems.push(`没采纳成：${view.state().problem ?? view.state().news}`);
        last = landed(times);
        mine += 1;
        redo = 0;
      } else if (route === 'lost') {
        // 没送到模块，回答也一直没有：接着改几步、撤销几步，查清了占的位置归还，再点一次。
        const outage = outageOf('never');
        await view.adopt();
        const [sent, early] = [env.sent(), chance(50)];
        if (early) outage.over();
        const made = [];
        for (let count = random(3); count > 0; count -= 1) {
          const step = later();
          // 采纳改到的形状被文字撑高了，再改高存进去的还是撑出来的，看不出改过。
          if (sticks(step) || (step.patch?.h && spots.has(pathOf(step.id)))) continue;
          if (here(step)) made.push(step);
        }
        const undone = random(made.length + 1);
        for (let count = 0; count < undone; count += 1) back();
        for (const step of made.slice(0, made.length - undone)) count(own(step));
        if (made.length > undone) last = null; // 栈顶不再是上一次采纳
        if (!early) outage.over();
        await cleared();
        log.push(`没写成，自己改了 ${made.length} 步、撤销了 ${undone} 步`);
        tags.add('不确定（没写成）');
        if (env.sent() !== sent) problems.push('没写成：弄清之后又交了一次');
        if (!/没写进去/.test(view.state().news)) problems.push(`没写成：面板没说，写着 ${view.state().problem ?? view.state().news}`);
        await agreed('没写成');
        await steps('没写成');
        // 别人改过高、文字又撑得更高的，自己动过一步就把撑出来的高存回去了：说不准算不算动过。
        if (made.length > 0 && [...spots].some((path) => swallowed.has(path))) touched = null;
        start = touched === false && without ? without : now;
        if (problems.length > 0 || touched === null || differences(now, effectOn(start, times), { order: !mixed }).length === 0) {
          adoptions -= 1;
          break;
        }
        chained = start === without ? spots : new Set();
        from = await env.docs();
        await view.turn(times);
        await view.adopt();
        if (view.state().problem || view.state().news) problems.push(`没写成，再点也没采纳成：${view.state().problem ?? view.state().news}`);
        last = landed(times);
        mine += 1;
        redo = 0;
      } else if (route === 'overlap') {
        // 回执还没到，又在另一块面板上采纳；两个回执按任意先后到。后采纳的在上面，一次撤销退的是它。
        // 先的那笔有时一直没有回答，后的那笔都写成了才查清。
        const dropped = chance(40);
        const slow = dropped && chance(50) && dawdle();
        const releases = [dropped ? (slow || outageOf('written'), () => outage.over()) : env.hold('/commit')];
        const adoptions = [view.adopt()];
        if (dropped) await adoptions[0];
        const outage = dropped && env.outage('through');
        await waitFor(() => view.doc.caughtUp() && differences(Object.fromEntries(core.decomposeBoard(view.doc.value())), effectOn(start, times), { order: !mixed }).length === 0, '第一笔到了编辑器').catch(() => problems.push('第一笔没到编辑器'));
        await env.sleep(20);
        last = landed(times);
        const settledAt = { now, without };
        view.swap();
        await view.turn(2);
        const added = view.effect() !== null && Object.keys(view.effect()).length > 0;
        if (added) {
          releases.push(env.hold('/commit'));
          const was = JSON.stringify(await env.docs());
          adoptions.push(view.adopt());
          await waitFor(async () => JSON.stringify(await env.docs()) !== was, '第二笔写成').catch(() => problems.push('第二笔没写成'));
          await env.sleep(20);
        }
        const reversed = added && chance(50);
        for (const index of reversed ? [1, 0] : added ? [0, 1] : [0]) {
          releases[index]();
          await adoptions[index];
        }
        mine += added ? 2 : 1;
        redo = 0;
        await cleared();
        if (dropped) tags.add('重叠（先的不确定）');
        log.push(added ? `又在另一块上采纳 ${JSON.stringify(side)}，${dropped ? '先的不确定，' : ''}回执${reversed ? '倒着' : '按先后'}到` : '另一块没有可采纳的');
        await steps('两笔都到了');
        if (added) {
          tags.add(`重叠${reversed ? '（倒着到）' : ''}`);
          now = written(now, writesOf(side.front ? { do: 'front', id: side.id } : { do: 'set', id: side.id, patch: { y: 7777 } }, now));
          check('两笔都到了', differences(await settled('两笔都到了'), now, { order: !mixed }));
          back();
          ({ now, without } = settledAt);
          await agreed('撤掉后采纳的那笔');
        }
        view.swap(false);
      } else {
        // 写成之后这一页还没读到（重连，重读一直没回）：接着改几步、撤销几步，再让它读到。
        stale = now;
        view.cut();
        // 有时回答一直丢到总时限，读到之前或之后才查清。
        const dropped = chance(45);
        const slow = dropped && chance(50);
        const outage = dropped && ((!slow && chance(50) && dawdle()) || outageOf('written'));
        const release = dropped ? outage.over : env.hold('/commit');
        const adopting = view.adopt();
        await waitFor(async () => !same(await env.docs(), now) && differences(await env.docs(), effectOn(start, times), { order: !mixed }).length === 0, '模块写成').catch(() => problems.push(`没写成：${view.state().problem ?? view.state().news}`));
        const made = [];
        // 先后的应得，不看模型算的：从文件里现在的一整份起，别人怎么挪、自己留下的几步怎么挪，照着做一遍。
        let due = orderOf(await env.docs());
        const moves = (step) => ['make', 'front', 'back'].includes(step.do);
        const moving = (order, step) => ((order = order.filter((id) => id !== step.id)), step.do === 'back' ? [step.id, ...order] : [...order, step.id]);
        // 还没听说采纳写成了（不知道自己落后）：这时在最上面新建，马上存，不能把别人换过的先后盖回去。
        if (chance(35)) {
          const step = { do: 'make', id: fresh('m'), data: element(40 + random(9)) };
          if (here(step)) {
            made.push(step);
            await view.doc.flush();
            const saved = orderOf(await env.docs());
            if (String(saved) !== String(moving(due, step))) problems.push(`没听说采纳时新建：先后是 ${saved}，应该是 ${moving(due, step)}`);
            tags.add('没听说时新建');
          }
        }
        const read = await view.resync();
        if (dropped) {
          tags.add('不确定（写成了）');
          log.push(`回答丢了，读到${slow ? '之后' : '之前'}才能查`);
          await adopting;
          if (!slow) release();
        } else {
          const restore = hurry(60);
          release();
          await adopting;
          restore();
        }
        last = landed(times);
        let settledAt = { now, without };
        for (let count = random(3); count > 0; count -= 1) {
          // 这一页还停在采纳之前：只挑采纳没碰过的改，或者新建、放到最上面最下面（和边上那个互换的不算：分不清挪的是哪个）。
          const free = orderOf(now).filter((id) => /^[a-g]$/.test(id) && !movers.has(id));
          const step = chance(35) && free.length > 0 ? { do: pick(['front', 'back']), id: pick(free) } : later();
          const there = view.shown().elements.map(({ id }) => id).filter((id) => !made.some((one) => one.do === 'make' && one.id === id));
          const hops = Math.abs(there.indexOf(step.id) - (step.do === 'front' ? there.length - 1 : 0));
          // 挪宿主也不行：贴纸跟着走，等于改了它。
          const ridden = HOSTS.includes(step.id) && [...spots].some((path) => now[path]?.type === 'sticker');
          if (step.do === 'take' || (step.do === 'set' && ridden) || (step.do === 'set' && spots.has(pathOf(step.id))) || (['front', 'back'].includes(step.do) && (hops < 2 || movers.has(step.id)))) continue;
          if (step.do === 'make' && movers.size > 0) tags.add('重读时新建（采纳换了层级）');
          if (here(step)) made.push(step);
        }
        if (made.length === 0) redo = 0; // 中间没动过：和平常记一步一样
        const undone = made.length > 0 ? random(made.length + 1) : 0;
        for (let count = 0; count < undone; count += 1) back();
        const stayed = made.slice(0, made.length - undone);
        // 已经发起的存，读完总要结束，哪怕最后没有要写的。
        let flushed = false;
        const flushing = view.doc.flush().then(() => (flushed = true));
        // 还没读到时，别人也调先后：挪另一个，或者正好调成和自己要的一样。
        const wishes = stayed.filter(moves);
        const others = chance(60) ? pick(['一样', '一样', 'front', 'back']) : null;
        const theirs = others === '一样' ? wishes.filter(({ do: what }) => what !== 'make') : others ? [{ do: others, id: pick(orderOf(now).filter((id) => /^[a-g]$/.test(id) && !movers.has(id)).concat('没有')) }] : [];
        for (const step of theirs) {
          if (!now[pathOf(step.id)] || writesOf(step, now).length === 0) continue;
          log.push(`别人 ${JSON.stringify(step)}`);
          due = moving(due, step);
          count(step);
          await env.others({ op: 'update', path: META, patch: { order: due } });
          settledAt = { now, without };
          tags.add(`重读时别人也调先后${others === '一样' ? '（一样的）' : ''}`);
        }
        const crossed = roamed.size > 0;
        for (const step of stayed) count(own(step));
        log.push(`撤销了 ${undone} 步，再读到`);
        read();
        await waitFor(() => flushed, '存完').catch(() => problems.push(`重读完了，先前发起的 flush() 还没结束（待存 ${view.doc.getSnapshot().pending}）`));
        if (flushed) await flushing;
        mine += 1;
        if (slow) release();
        await cleared();
        // 自己真挪过的不超过一个时，挪的是哪个没有歧义：整份先后一个不差。
        if (wishes.filter(({ do: what }) => what !== 'make').length < 2) {
          const saved = orderOf(await settled('重读之后'));
          const wanted = wishes.reduce(moving, due);
          if (String(saved) !== String(wanted)) problems.push(`重读之后：先后是 ${saved}，应该是 ${wanted}`);
        }
        await agreed('重读之后');
        await steps('重读之后');
        // 把等的时候做的都撤掉，栈顶就是这次采纳。
        for (let count = 0; count < made.length - undone; count += 1) back();
        ({ now, without } = settledAt);
        touched = crossed && spots.size === 0 ? null : false;
        vague = crossed;
        edited = new Set();
        turned.clear();
        firm = false;
        // 人自己挪层级的一步，撤销时把当时的整份先后都退回去（白板原有的规矩），采纳挪的也在里面。
        if (made.some((step) => step.do === 'front' || step.do === 'back')) (vague = mixed = jumbled = true), (touched = spots.size === 0 ? null : touched);
        await agreed('撤掉等的时候做的');
      }
    }
    await steps('采纳之后');
    // 改到了哪几处以文件里的为准：只差在撑高里面的没有写。
    const after = await settled(`采纳 ${times} 之后`);
    spots = new Set([...spots].filter((path) => !same(from[path], after[path]) || (chained.has(path) && !same(after[path], without[path]))));
    await agreed(`采纳 ${times} 之后`);
    stale = null;
    if (more > 1 && chance(50) && problems.length === 0) {
      const step = later();
      await elsewhere(step);
      last = null;
      await agreed('两次采纳之间');
    }
  }
  if (without === null || problems.length > 0) return { problems, log, tags };

  /* 后来的改动，再撤销或再调 */
  world = last?.previous ?? null;
  for (let count = random(4); count > 0; count -= 1) {
    const step = later();
    if (world) world = written(world, writesOf(step, world));
    await elsewhere(step);
  }
  await agreed('后来的改动');
  if (problems.length > 0) return { problems, log, tags };

  if (world && chance(50)) {
    tags.add(vague ? '撤销（先后也动过）' : '撤销');
    // 自己又改了几步，先撤掉：等于没改，撑高的大小可能存了进去。
    let own = 0;
    for (let count = random(3); count > 0; count -= 1) {
      const step = later();
      if (!sticks(step) && here(step)) own += 1;
    }
    for (let count = 0; count < own; count += 1) back();
    const before = await agreed('撤掉自己后来的');
    log.push(`撤掉自己后来的 ${own} 步，撤销采纳`);
    back();
    const undone = await settled('撤销');
    // 采纳改到的几处一处也没退成（如拿掉的箭头，一头后来被别人删了），只退了先后：和别人把层级挪回去分不出来，不算动过。
    const onlyOrder = spots.size > 0 && [...spots].every((path) => same(undone[path], before[path]));
    // 只挪了先后的采纳，互换的那对后来被删了一个：剩下的在采纳前后先后一样，看不出退没退。
    const [prior, since] = [last.previous, left].map((docs) => orderOf(docs).filter((id) => undone[pathOf(id)]).join());
    const blurred = spots.size === 0 && prior === since;
    if (adoptions === 1 && !onlyOrder && !blurred && differences(undone, before).length > 0 && view.state().adopted !== null) problems.push(`撤销：控件应该回默认，还停在 ${JSON.stringify(view.state().adopted)}`);
    // 采纳新建、之后有人动过的留着。
    const kept = last.made.filter((path) => now[path] && (edited.has(path) || turned.has(path)) && (undone[path] || !swallowed.has(path)));
    check('撤销', differences(undone, { ...world, ...Object.fromEntries(kept.map((path) => [path, now[path]])) }, { order: false, loose: swallowed }));
    const order = (docs, among) => orderOf(docs).filter((id) => among.includes(id)).join();
    const both = orderOf(undone).filter((id) => world[pathOf(id)]);
    if (!vague && order(undone, both) !== order(world, both)) problems.push(`撤销：先后是 ${order(undone, both)}，应该是 ${order(world, both)}`);
    // 采纳只让相邻的两个互换了，分不清挪的是哪个：后来又有人挪过时，可能把那个或者边上的一起退回去。
    const at = (docs, id) => orderOf(docs).filter((one) => last.previous[pathOf(one)] && left[pathOf(one)]).indexOf(id);
    const swapped = [...movers].some((id) => Math.abs(at(last.previous, id) - at(left, id)) === 1);
    const still = orderOf(now).filter((id) => !last.moved.has(id) && undone[pathOf(id)]);
    // 后来的人挪的，从结果看也可能是没动的那些之一（只让相邻的两个互换了，挪了两个正好整个倒过来），同样分不清。
    const [was, is] = [left, now].map((docs) => orderOf(docs).filter((one) => left[pathOf(one)] && now[pathOf(one)]));
    const stays = (id) => {
      // 不动的最多能有几个；给了 id 就要有它。
      const length = [];
      const places = is.map((one) => was.indexOf(one)).filter((at) => id === undefined || (at - was.indexOf(id)) * (is.indexOf(was[at]) - is.indexOf(id)) > 0 || at === was.indexOf(id));
      places.forEach((at, index) => (length[index] = 1 + Math.max(0, ...length.slice(0, index).filter((_, before) => places[before] < at))));
      return Math.max(0, ...length);
    };
    const hopped = [...roamed].some((id) => is.includes(id) && stays(id) === stays());
    const told = !jumbled && !hopped && !(swapped && roamed.size > 0);
    // 后来没被人挪过的，先后回到采纳前。
    const calm = both.filter((id) => !roamed.has(id));
    if (told && order(undone, calm) !== order(world, calm)) problems.push(`撤销：没被别人挪过的之间先后是 ${order(undone, calm)}，应该是 ${order(world, calm)}`);
    // 后来没人挪过先后的，上面已经整份和采纳前比过；这次采纳自己把它们换了的（之前撤销过挪层级的一步，整份先后跟着退过），撤销就该换回去。
    if (told && vague && order(undone, still) !== order(now, still)) problems.push(`撤销：没被采纳挪过的之间先后变了：${order(now, still)} → ${order(undone, still)}`);
    log.push('重做');
    forth();
    check('重做', differences(await settled('重做'), before));
    await steps('重做');
    // 一路撤销到底、重做到底，步数对得上。
    const total = mine;
    for (let count = 0; count < total; count += 1) back();
    await steps('撤销到底');
    await settled('撤销到底');
    for (let count = 0; count < total; count += 1) forth();
    await steps('重做到底');
    return { problems, log, tags };
  }

  if (touched === null) return { problems, log, tags };
  const route = pick(['same', 'reload', 'reconnect']);
  const times = 1 + random(8);
  log.push(`再调 ${times}（${route}）`);
  tags.add(`再调 ${route}${touched ? '（动过）' : ''}`);
  if (route === 'reload') view = await env.open();
  let read = null;
  if (route === 'reconnect') {
    view.cut();
    const step = later();
    if (!spots.has(pathOf(step.id)) && !movers.has(step.id)) await elsewhere(step);
    // 只挪了层级的采纳，这时又有人挪：说不准。
    if (touched === null) return (await view.resync())(), { problems, log, tags };
    read = await view.resync();
  }
  if (!read) await agreed('再调之前');
  const start = touched ? now : without;
  const want = effectOn(start, times);
  await view.turn(times);
  read?.();
  await settled('再调');
  // 碰巧还是更早那次采纳之后的样子：站回那一次。
  if (touched && adoptions > 1 && view.state().adopted !== null) return { problems, log, tags: tags.add('站回更早的') };
  if (touched && view.state().adopted !== null) problems.push(`控件应该回默认，还停在 ${JSON.stringify(view.state().adopted)}`);
  const at = view.state().adopted?.times;
  // 两档算出来一样的，停在哪一档都对。
  if (!touched && at !== resting && !(at && differences(effectOn(without, at), effectOn(without, resting)).length === 0)) problems.push(`控件应该停在采纳的 ${resting}，是 ${JSON.stringify(view.state().adopted)}`);
  if (view.state().ready) {
    await view.adopt();
    if (view.state().problem || view.state().news) problems.push(`再调没采纳成：${view.state().problem ?? view.state().news}`);
  }
  check('再调', differences(await settled('再调之后'), want, { order: !mixed }));
  return { problems, log, tags };
}

/** 从 `seed` 起跑到 `more(跑了几轮)` 说停；回答 { rounds, failed: [{ seed, problems, log }], tags }。`always` 见 round。 */
export async function rounds(seed, more, always) {
  const failed = [];
  const tags = new Map();
  let count = 0;
  for (; more(count); count += 1) {
    const cleanups = [];
    let result;
    try {
      result = await round({ after: (run) => cleanups.unshift(run) }, seed + count, always);
    } catch (error) {
      result = { problems: [`出错：${error.stack}`], log: [], tags: [] };
    }
    for (const run of cleanups) await run();
    for (const tag of result.tags) tags.set(tag, (tags.get(tag) ?? 0) + 1);
    if (result.problems.length > 0) failed.push({ seed: seed + count, ...result });
  }
  return { rounds: count, failed, tags };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const [seed, seconds, times = 10] = process.argv.slice(2, 5).map(Number);
  quicken(times);
  const until = performance.now() + seconds * 1000;
  const { rounds: count, failed, tags } = await rounds(seed, () => performance.now() < until, process.argv[5]);
  for (const { seed, problems, log } of failed) console.log(`✖ ${seed}\n  ${[...log, ...problems.map((one) => `→ ${one}`)].join('\n  ')}`);
  console.log(`从 ${seed} 起 ${count} 轮，${failed.length} 轮不对；${[...tags].map(([tag, times]) => `${tag} ${times}`).join('，')}`);
  process.exit(failed.length > 0 ? 1 : 0);
}
