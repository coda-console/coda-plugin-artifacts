// 撤销和重做的随机测试：两个标签页加一个助手，挪、藏、换先后、改字、调几样、加层、删层、放图、采纳、恢复、外面换图、撤、重做、刷新、断线重交混着来。
// 对照的笨办法（world 里的 Naive）：把每一次改动都留着，退掉的划掉，现在的样子 = 从头把没划掉的重放一遍；一项归谁 = 没划掉的里面最后写它的那一次。
// 不用产品的归属、步子、栈，每一步都从头算。核对：
// 1. 内存里的文档和笨办法重放的一样；栈顶是哪一步、退了没退成、哪几项没退成、各是谁动过的，都和笨办法一样；
// 2. 撤销变了的每一项，之前最后写它的是自己这条栈；重做变了的，现在归谁和刚退掉那一刻一样；
// 3. 账从头重建一遍，和跟着记的那本算出来的一样；重启以后也一样；
// 4. 同一个写入编号重交：文件不变，栈不变；
// 5. 收尾：一路撤到头，全退成了的话，剩下的正好是只重放别人的改动。
import assert from 'node:assert/strict';
import { appendFileSync } from 'node:fs';
import { groupVersions, readHistory } from '../../plugin/lib/history.mjs';
import { layersOf } from '../../plugin/lib/image/doc.mjs';
import { ledgerOf } from '../../plugin/lib/steps.mjs';
import { random } from './random.mjs';

const plain = (value) => JSON.parse(JSON.stringify(value));
const equal = (a, b) => { try { assert.deepStrictEqual(a, b); return true; } catch { return false; } };

/** 笨办法。`format`：只用它的切项、放项、圈着谁、没有时当什么；`fits(文档)`：要看全部文档才知道收不收的，由叫的人另算一遍。 */
class Naive {
  constructor(format, documents, fits = () => true) {
    this.format = format;
    this.fits = fits;
    this.reset(documents);
  }

  reset(documents) {
    this.start = new Map(documents);
    this.log = []; // { step, path, item（'' 是整份）, value, off }，按先后
    this.stacks = new Map();
    this.touches = []; // { path, stack, at }：哪条栈（助手的是 null）什么时候动到哪一份，退和重做也算
    this.clock = 0;
  }

  stack(name) {
    if (!this.stacks.has(name)) this.stacks.set(name, { undo: [], redo: [] });
    return this.stacks.get(name);
  }

  /** 没有这份时当什么；没有这回事的是 null。 */
  blank(path) {
    return this.format.blankOf?.(path) ?? null;
  }

  items(path, data) {
    const it = data ?? this.blank(path);
    return it === null ? new Map() : this.format.itemsOf(path, it);
  }

  documents(events = this.log) {
    const now = new Map(this.start);
    for (const { path, item, value, off } of events) {
      if (off) continue;
      if (item === '') value === null ? now.delete(path) : now.set(path, value);
      else if (now.has(path) || this.blank(path)) now.set(path, this.format.putItem(path, now.get(path) ?? this.blank(path), item, value));
    }
    for (const [path, data] of now) if (equal(data, this.blank(path))) now.delete(path);
    return now;
  }

  /** 这一项最后是哪一次写的：最近一次整份的，和那之后单写它的。 */
  last(path, item) {
    return this.log.findLast((one) => !one.off && one.path === path && (one.item === '' || one.item === item));
  }

  /** 这份文档上每一项各是谁最后写的。 */
  holders(path) {
    const whole = this.last(path, '');
    const from = whole ? this.log.indexOf(whole) : -1;
    const names = new Set(this.log.slice(from + 1).filter((one) => !one.off && one.path === path).map(({ item }) => item));
    return [...(whole ? [whole] : []), ...[...names].map((item) => this.last(path, item))];
  }

  /** 这一项（整份的是里面每一项）现在归哪几次。 */
  under({ path, item }) {
    return item === '' ? this.holders(path) : [this.last(path, item)];
  }

  /** 又写了一批：before → after。`stack` 为 null 是助手的。 */
  wrote(before, after, stack, actor) {
    const step = { stack, actor, at: this.clock += 1 };
    for (const path of new Set([...before.keys(), ...after.keys()])) {
      const [was, now] = [before.get(path) ?? this.blank(path), after.get(path) ?? this.blank(path)];
      if (equal(was, now)) continue;
      this.touches.push({ path, stack, at: step.at });
      const [a, b] = [this.items(path, was), this.items(path, now)];
      if (was === null || now === null || was.kind !== now.kind || !equal(a.get(''), b.get(''))) this.log.push({ step, path, item: '', value: now, off: false });
      else for (const item of new Set([...a.keys(), ...b.keys()])) if (!equal(a.get(item), b.get(item))) this.log.push({ step, path, item, value: b.get(item), off: false });
    }
    if (stack === null || !this.log.some((one) => one.step === step)) return;
    const mine = this.stack(stack);
    mine.undo.push({ events: this.log.filter((one) => one.step === step) });
    mine.redo = [];
  }

  /** 退（重做）一步：回答 { done, skipped: Map(「路径 项」 → 可能是谁动过的，说不准的为 null), under（重做的：刚退掉那一刻，每一项归哪几次） }，没有可退的为 null。 */
  turn(name, redo) {
    const mine = this.stack(name);
    const entry = mine[redo ? 'redo' : 'undo'].pop();
    if (!entry) return null;
    const before = this.documents();
    const foreign = (one) => one.step.stack !== name;
    const good = [];
    const skipped = new Map();
    const skip = ({ path, item }, those) => skipped.set(`${path} ${item}`, those && [...new Set(those.map((one) => one.step.actor))]);
    for (const event of entry.events) {
      const { path, item } = event;
      const at = this.log.indexOf(event);
      // 那一层整个不在了：加它的人撤掉时，盖在底下的这一笔早就跟着划掉了，再划一遍什么也没退。
      if (item !== '' && !before.has(path) && !this.blank(path)) {
        skip(event, null);
        continue;
      }
      if (!redo) {
        // 划掉它之前：这一项现在得正好是它写的。
        const later = this.log.slice(at + 1).filter((one) => !one.off && one.path === path && (item === '' || one.item === '' || one.item === item));
        const adding = item === '' && !this.documents(this.log.slice(0, at)).has(path);
        const holders = adding ? this.holders(path).filter((one) => this.log.indexOf(one) > at && foreign(one)) : later;
        const gone = adding && later.some((one) => one.item === '');
        if (gone) skip(event, [this.last(path, '')]);
        else if (holders.length > 0) skip(event, item === '' ? holders : [this.last(path, item)]);
        else good.push(event);
      } else {
        // 重新算上它之前：这一项现在归谁，得和刚退掉那一刻一样。中间别人退掉了自己的、露出更早的一次，也算变过。
        const removing = item === '' && event.value === null;
        const under = entry.under.get(event);
        const now = this.under(event);
        // 要去掉整份的：换了手的几项，现在归别人的才算（别人退掉自己的、露出来的又是别人的，也算）；从头就有、没人写过的不归自己。
        const whole = (list) => (list[0]?.item === '' ? list[0] : undefined);
        const of = (list, one) => list.findLast(({ item: each }) => each === one) ?? whole(list);
        const blocked = removing
          ? whole(now) !== whole(under) || [...now, ...under].some(({ item: one }) => of(now, one) !== of(under, one) && of(now, one)?.step.stack !== name)
          : now.some((one) => !under.includes(one)) || under.some((one) => !now.includes(one));
        if (blocked) skip(event, null);
        else good.push(event);
      }
    }
    // 去掉的层有别人的一块圈着。
    // 整份划掉的，之后写在它上面的（到这里只剩自己的）跟着没了；重新算上的时候一起回来。
    if (!redo) for (const event of good) if (event.item === '') event.along = this.log.slice(this.log.indexOf(event) + 1).filter((one) => !one.off && one.path === event.path);
    const flip = (events, off) => { for (const one of events) for (const each of [one, ...(one.along ?? [])]) each.off = off; };
    const at = this.clock += 1;
    for (let again = true; again;) {
      again = false;
      flip(good, !redo);
      const after = this.documents();
      flip(good, redo);
      for (const event of good.filter(({ item, path }) => item === '' && before.has(path) && !after.has(path))) {
        const since = (path) => this.touches.some((one) => one.path === path && one.stack !== name && one.at > entry.at);
        const holding = this.format.heldBy(after, event.path).filter((path) => !redo || since(path)).flatMap((path) => this.holders(path)).filter(foreign);
        if (holding.length === 0) continue;
        skip(event, holding);
        good.splice(good.indexOf(event), 1);
        again = true;
      }
    }
    flip(good, !redo);
    const after = this.documents();
    if (!this.fits(after) || [...after].some(([path, data]) => !equal(data, before.get(path)) && this.format.validate(path, data, data) !== undefined)) {
      flip(good, redo);
      for (const event of good.splice(0)) skip(event, null);
    }
    for (const path of new Set([...before.keys(), ...after.keys()])) if (good.length > 0 && !equal(before.get(path), after.get(path))) this.touches.push({ path, stack: name, at });
    if (good.length > 0) mine[redo ? 'undo' : 'redo'].push({ events: good, at, under: new Map(good.map((event) => [event, this.under(event)])) });
    return { done: good.length > 0, skipped, under: entry.under };
  }
}

/**
 * 「每一样都碰到了」。平时当场就查。分成好几份一起跑时（scripts/steps-many.mjs 会给 STEPS_TALLY）只把这一份的数记下来，
 * 由它把整批加起来再查：少见的那几样，几百颗的一份里没轮到很平常，几千颗里一次都没有才是没考到。
 */
export function everyKind(t, total, names) {
  t.diagnostic(JSON.stringify(total));
  if (process.env.STEPS_TALLY) return appendFileSync(process.env.STEPS_TALLY, `${JSON.stringify({ names, total })}\n`);
  const missing = names.filter((name) => !(total[name] > 0));
  assert.deepEqual(missing, [], `一次都没有：${missing.join('、')}`);
}

/**
 * 一轮。`env`：world(…) 给的那一套：{ format, fits?, documents()（Map）, act(tab, action, more), adopt, restore, agent(writes), outside(), restart(), steps(stack), log()（版本记录） }；
 * `moves(随机, 文档)`：编这种格式的动作，见下面。
 */
export async function round(seed, env, moves, { steps = 40 } = {}) {
  const dice = random(seed);
  const { int, pick, next } = dice;
  const chance = (p) => next() < p;
  const tabs = ['a', 'b'].map((name) => ({ stack: `s-${name}`, origin: `p-${name}`, last: null }));
  const naive = new Naive(env.format, await env.documents(), env.fits);
  const trail = [];
  const counts = { undo: 0, partial: 0, passed: 0, redo: 0, again: 0, invalid: 0, unfit: 0, kinds: 0 };
  let serial = 0;
  let clean = true; // 到现在为止没有哪一步没退成

  const agree = async (where) => {
    assert.deepEqual(plain(Object.fromEntries(await env.documents())), plain(Object.fromEntries(naive.documents())), `${where}：和笨办法重放的不一样`);
    const history = await env.log();
    const rebuilt = ledgerOf(history);
    for (const { stack } of tabs) {
      const live = await env.steps(stack);
      assert.deepEqual(rebuilt.top(stack), live, `${where}：重建的账和跟着记的不一样`);
      const mine = naive.stack(stack);
      assert.deepEqual([live.undo !== null, live.redo !== null], [mine.undo.length > 0, mine.redo.length > 0], `${where}：栈里还有没有，和笨办法不一样`);
    }
  };

  const turn = async (tab, redo) => {
    const what = redo ? 'redo' : 'undo';
    const before = await env.documents();
    const holders = new Map([...before.keys()].map((path) => [path, new Map(naive.items(path, before.get(path)).keys().map((item) => {
      const last = naive.last(path, item);
      return [item, last];
    }))]));
    // 没有时当空的那几份：现在没有的那几项也看，凭空多出来的也得是自己的。
    for (const { path, item } of naive.log) if (naive.blank(path)) holders.set(path, (holders.get(path) ?? new Map()).set(item, naive.last(path, item)));
    const mine = naive.stack(tab.stack);
    const gone = new Set((redo ? mine.redo : mine.undo).at(-1)?.events.filter(({ item }) => item === '').map(({ path }) => path));
    const saying = (await env.steps(tab.stack))[what]?.say ?? null;
    const rebuilt = ledgerOf(await env.log());
    const want = naive.turn(tab.stack, redo);
    const id = `w${serial += 1}`;
    const answer = await env.act(tab, { do: what }, { writeId: id });
    tab.last = { action: { do: what }, id, answer };
    const { done, say, skipped } = answer.undone;
    assert.equal(say, saying);
    assert.deepEqual(rebuilt.top(tab.stack)[what]?.say ?? null, saying);
    if (want === null) return assert.deepEqual([done, say, skipped], [false, null, []]);
    counts[what] += 1;
    trail.push(`  产品：${JSON.stringify(answer.undone)}\n  笨办法：${JSON.stringify([want.done, ...want.skipped])}`);
    if (!done) counts.passed += 1;
    else if (skipped.length > 0) counts.partial += 1;
    if (skipped.length > 0) clean = false;
    if (skipped.some(({ why }) => why.startsWith('退了就不合格'))) counts.unfit += 1;
    assert.equal(done, want.done, `${what}：退成没退成，和笨办法不一样`);
    const told = new Map(skipped.map(({ layer, item, by }) => [`${env.format.isPath(layer) ? layer : `layers/${layer}`} ${item ?? ''}`, by]));
    assert.deepEqual([...told.keys()].sort(), [...want.skipped.keys()].sort(), `${what}：没退成的几项，和笨办法不一样`);
    for (const [name, by] of told) assert.ok(want.skipped.get(name) === null || want.skipped.get(name).includes(by), `${what}：${name} 说是 ${by} 动的，笨办法说是 ${want.skipped.get(name)}`);
    if (done) assert.deepEqual(Object.keys(answer.documents).length > 0, true);
    else assert.deepEqual([answer.documents, answer.named], [{}, []]);
    // 变了的每一项：撤销的，之前最后写它的是自己；重做的，现在归谁和刚退掉那一刻一样。
    const under = new Set([...(want.under ?? new Map()).values()].flat());
    const after = await env.documents();
    for (const [path, items] of holders) {
      const now = naive.items(path, after.get(path) ?? null);
      const was = naive.items(path, before.get(path) ?? null);
      if (gone.has(path)) continue; // 整份放回、去掉的，靠和笨办法比
      for (const [item, holder] of items) if (!equal(now.get(item), was.get(item))) assert.ok(redo ? under.has(holder) : holder?.step.stack === tab.stack, `${what} 动了别人的：${path} ${item}`);
    }
    return undefined;
  };

  try {
    for (let i = 0; i < steps; i += 1) {
      const tab = pick(tabs);
      const before = await env.documents();
      const roll = next();
      const wrote = async (stack, actor) => naive.wrote(before, await env.documents(), stack, actor);
      const refused = (error) => {
        if (!['invalid', 'missing_document', 'too_many_elements', 'locked', 'missing_pieces'].includes(error.code)) throw error;
        counts.invalid += 1;
        trail.push(`  没收：${error.code} ${error.message}`);
      };
      if (roll < 0.3) {
        const action = moves.person(dice, before);
        if (!action) continue;
        const id = `w${serial += 1}`;
        trail.push(`${tab.stack} ${JSON.stringify(action)}`);
        try {
          const answer = await env.act(tab, action, { writeId: id });
          tab.last = { action, id, answer };
          await wrote(tab.stack, 'person');
        } catch (error) {
          refused(error);
        }
      } else if (roll < 0.5) {
        const writes = moves.agent(dice, before);
        if (writes.length === 0) continue;
        trail.push(`助手 ${JSON.stringify(writes)}`);
        await env.agent(writes).then(() => wrote(null, 'agent'), refused);
      } else if (roll < 0.76) {
        const redo = naive.stack(tab.stack).redo.length > 0 && chance(0.6);
        trail.push(`${tab.stack} ${redo ? '重做' : '撤'}`);
        await turn(tab, redo);
      } else if (roll < 0.82) {
        const writes = moves.adopt(dice, before);
        if (writes.length === 0) continue;
        trail.push(`${tab.stack} 采纳 ${JSON.stringify(writes)}`);
        await env.adopt(tab, writes).then(() => wrote(tab.stack, 'person'), refused);
      } else if (roll < 0.87) {
        const { head } = await env.log();
        const version = 1 + int(head);
        const agent = chance(0.3);
        trail.push(`${agent ? '助手' : tab.stack} 恢复到 ${version}`);
        const target = await env.at(version);
        for (const [path, data] of target) if (before.has(path) && before.get(path).kind !== data.kind) counts.kinds += 1;
        await env.restore(agent ? null : tab, version).then(() => wrote(agent ? null : tab.stack, agent ? 'agent' : 'person'), refused);
      } else if (roll < 0.9) {
        trail.push('外面换图');
        await env.outside(dice);
        naive.reset(await env.documents());
        clean = true;
        for (const one of tabs) {
          one.last = null; // 换图以前没写进文件的那几步，编号不再认（本来就当没写进去）
          assert.deepEqual(await env.steps(one.stack), { undo: null, redo: null }, '外面换过图，栈没清空');
        }
      } else if (roll < 0.95) {
        trail.push('刷新');
        await env.restart();
      } else if (tab.last) {
        const { action, id, answer } = tab.last;
        trail.push(`${tab.stack} 重交 ${id}`);
        counts.again += 1;
        const [was, top] = [await env.documents(), await env.steps(tab.stack)];
        const head = (await env.log()).head;
        const again = await env.act(tab, action, { writeId: id });
        assert.deepEqual([...await env.documents()], [...was], '重交又做了一遍');
        assert.deepEqual(await env.steps(tab.stack), top, '重交动了栈');
        assert.equal((await env.log()).head, head);
        assert.deepEqual(again.steps, top, '重交答的栈顶不是现在的');
        if (again.epoch === answer.epoch) assert.deepEqual({ ...plain(again), steps: null }, { ...plain(answer), steps: null }); // 同一次启动里，回执是原来那一份
        else assert.equal(again.recorded, true);
        tab.last.answer = again;
      }
      await agree(`第 ${i + 1} 下`);
    }
    // 撤到头。
    const only = [];
    for (const tab of tabs) {
      trail.push(`${tab.stack} 撤到头`);
      while ((await env.steps(tab.stack)).undo) {
        await turn(tab, false);
        await agree('撤到头');
      }
      only.push(tab.stack);
    }
    if (clean) {
      const others = naive.documents(naive.log.filter(({ step }) => !only.includes(step.stack)));
      assert.deepEqual(plain(Object.fromEntries(await env.documents())), plain(Object.fromEntries(others)), '撤到头，剩下的不是别人的那些改动');
      counts.clean = 1;
    }
    await env.restart();
    await agree('收尾重启');
    const history = await env.log();
    const listed = groupVersions(history);
    assert.equal(listed.reduce((sum, { from, version }) => sum + version - from + 1, 0), history.versions.length, '版本列表少了几版');
    return counts;
  } catch (error) {
    throw new Error(`种子 ${seed}：${error.message}\n${trail.join('\n')}`, { cause: error });
  }
}

/** 假格式的动作。编号只有几个，撞得多；同一个编号删了会再加成别的种类。 */
export const pictureMoves = (() => {
  const IDS = ['a', 'b', 'c', 'd'];
  const COLORS = ['红', '绿', '蓝'];
  const layerIds = (documents) => [...documents.keys()].filter((path) => path.startsWith('layers/') && path !== 'layers/base').map((path) => path.slice(7));
  const fresh = ({ int, pick, next }, documents) => {
    const kind = pick(['stroke', 'text', 'text', 'ring', 'pic']);
    const at = pick(['l', 'n', 'p', 'q']);
    const around = layerIds(documents).filter(() => next() < 0.5);
    return {
      kind, at,
      ...(kind === 'stroke' ? { color: pick(COLORS) } : {}),
      ...(kind === 'text' ? { text: pick([{ t: '字'.repeat(12), size: 2 + int(3) }, { t: '字'.repeat(2 + int(2)), size: 14 }, { t: '字'.repeat(5), size: 5 }]) } : {}),
      ...(kind === 'ring' ? { around: around.length > 0 ? around : ['base'], color: pick(COLORS) } : {}),
      ...(kind === 'pic' ? { px: pick(['p1', 'p2']), of: [1 + int(3), 2] } : {}),
    };
  };
  /** 这一层上能单改的一样，换个值。 */
  const change = ({ int, pick, next }, { kind }) => {
    const ways = {
      color: () => (next() < 0.2 ? null : pick(COLORS)), spot: () => [int(3), int(3)], at: () => pick(['l', 'n', 'p', 'q']), opacity: () => (next() < 0.2 ? null : int(4)),
      ...(kind === 'text' ? { 'text.t': () => '字'.repeat(pick([2, 3, 12, 14])), 'text.size': () => pick([2, 3, 4, 14, 18]), 'text.weight': () => (next() < 0.3 ? null : int(3)) } : {}),
      ...(kind === 'ring' ? { around: () => [pick([...IDS, 'base'])] } : {}),
    };
    const names = kind === 'text' && next() < 0.4 ? [pick(['text.t', 'text.size'])] : Object.keys(ways).filter(() => next() < 0.35);
    return Object.fromEntries((names.length > 0 ? names : ['color']).map((name) => [name, ways[name]()]));
  };
  const patchOf = (set) => {
    const patch = {};
    for (const [item, value] of Object.entries(set)) {
      const [name, key] = item.split('.');
      if (key === undefined) patch[name] = value;
      else (patch[name] ??= {})[key] = value;
    }
    return patch;
  };
  return {
    person(dice, documents) {
      const { int, pick, next } = dice;
      const ids = layerIds(documents);
      const free = IDS.filter((id) => !ids.includes(id));
      if (free.length > 0 && (ids.length === 0 || next() < 0.3)) return { do: 'add', layer: pick(free), data: fresh(dice, documents) };
      if (next() < 0.1) return { do: 'hide', layer: 'base', hidden: next() < 0.5 };
      const layer = pick(ids);
      return pick([
        () => ({ do: 'move', layer, to: [int(4), int(4)] }), () => ({ do: 'order', layer, after: pick(['l', 'n', 'p', 'q']) }),
        () => ({ do: 'hide', layer, hidden: next() < 0.6 }), () => ({ do: 'remove', layer }),
        ...Array(3).fill(() => ({ do: 'set', layer, set: change(dice, documents.get(`layers/${layer}`)) })),
      ])();
    },
    agent(dice, documents) {
      const { pick, next, int } = dice;
      const writes = [];
      for (const id of IDS.filter(() => next() < 0.35)) {
        const now = documents.get(`layers/${id}`);
        const path = `layers/${id}`;
        if (!now) writes.push({ op: 'set', path, data: fresh(dice, documents) });
        else if (next() < 0.2) writes.push({ op: 'delete', path });
        else if (next() < 0.15) writes.push({ op: 'set', path, data: fresh(dice, documents) }); // 整份换掉，常常连种类都换了
        else writes.push({ op: 'update', path, patch: patchOf(change(dice, now)) });
      }
      if (next() < 0.05) writes.push({ op: 'set', path: 'canvas', data: { w: int(9), h: 1 + int(3) } });
      return next() < 0.05 ? [...writes, { op: 'update', path: 'layers/base', patch: { hidden: pick([true, null]) } }] : writes;
    },
    adopt(dice, documents) {
      return layerIds(documents).filter(() => dice.next() < 0.6).map((id) => ({ op: 'update', path: `layers/${id}`, patch: patchOf(change(dice, documents.get(`layers/${id}`))) }));
    },
  };
})();

/** 假格式的一套，交给 round。`env`：derived-env.mjs 的 pictures()，已经 start、open 过。 */
export function pictureWorld(env, { runtimeFor, photo }) {
  let serial = 0;
  const documents = async () => new Map((await env.buffer.snapshot(env.id)).documents.filter(({ path }) => path !== 'cursor').map(({ path, data }) => [path, data]));
  return {
    format: env.format,
    documents,
    act: (tab, action, more) => env.act({ stack: tab.stack, origin: tab.origin }, action, more),
    steps: (stack) => env.steps(stack),
    log: () => readHistory(env.state, env.id, env.format),
    at: async (v) => new Map(Object.entries(await env.at(v))),
    agent: (writes) => env.buffer.write(env.id, writes, { actor: 'agent', session: 's1', waitForLanding: false }),
    async adopt({ stack }, writes) {
      const { version, log } = await env.buffer.snapshot(env.id);
      const operation = `op-${serial += 1}`;
      return runtimeFor(env.buffer, env.state).commit(env.id, { session: 's1', stack, basis: { kind: 'artifact', version, log }, operation, proposal: 'p1', inputs: {}, writes },
        { comments: { exclusive: (_id, run) => run() }, proposals: { get: async () => ({ title: `面板 ${operation}`, session: 's1' }), adopted: async () => {} } });
    },
    restore: (tab, version) => env.buffer.restore(env.id, tab ? { version, actor: 'person', session: 's1', stack: tab.stack } : { version, actor: 'agent', session: 's1' }),
    async outside({ next }) {
      if (next() < 0.5) await env.buffer.flush(env.id);
      await env.put(photo(`外面 ${serial += 1}`));
      await env.check();
    },
    async restart() {
      await env.buffer.close();
      env.start();
      await env.open();
    },
  };
}

/** 图片适配器的一套（image-env.mjs 的 imageEnv，已经打开过）。 */
export function imageWorld(env, { createBuffer, runtimeFor, readHistory: read, stateAt, outside }) {
  let serial = 0;
  const now = async () => new Map((await env.buffer.snapshot(env.id)).documents.map(({ path, data }) => [path, data]));
  const placed = { over: 0, aside: 0, whole: 0, topped: 0, tiedByUndo: 0 }; // 放到哪一层的紧上面几次；其中有几层让开的、整摞重新编号的；助手新加的没给先后、别的层让开的；一次撤销、重做以后有两层先后一样的
  const sent = new Set(); // 重交的不再核对
  const ordsOf = (documents) => [...documents.values()].filter((data) => data.kind && data.kind !== 'photo' && data.place).map(({ place }) => place.ord);
  const ties = (documents) => ordsOf(documents).length - new Set(ordsOf(documents)).size;
  /** 放完以后：正好在那一层的紧上面，别的层相互的先后没变；没有夹不进去的就只动它自己。 */
  const settled = async (action, before) => {
    const after = await now();
    if (['undo', 'redo'].includes(action.do) && ties(after) > ties(before)) placed.tiedByUndo += 1;
    if (action.do !== 'order' && action.do !== 'add') return;
    const left = layersOf(before).map(({ id }) => id).filter((id) => id !== action.layer);
    left.splice(action.after === undefined ? left.length : left.indexOf(action.after) + 1, 0, action.layer);
    assert.deepEqual(layersOf(after).map(({ id }) => id), left, `${JSON.stringify(action)}：没放到指定的地方`);
    if (action.after === undefined) return;
    placed.over += 1;
    const moved = left.filter((id) => id !== action.layer && !equal(before.get(`layers/${id}`), after.get(`layers/${id}`)));
    if (moved.length > 0) placed.aside += 1;
    if (moved.some((id) => left.indexOf(id) < left.indexOf(action.layer))) placed.whole += 1;
  };
  return {
    placed,
    format: env.format,
    documents: now,
    async act({ stack, origin }, action, { writeId }) {
      const before = await now(), { src } = before.get('canvas');
      const receipt = await env.buffer.act(env.id, { session: 's1', stack, origin, src, writeId, action, ready: (one) => env.format.ready(one, { held: async (key) => (await env.matter.hold(env.id, key))?.path ?? null }) });
      if (!sent.has(writeId)) await settled(action, before);
      sent.add(writeId);
      return receipt;
    },
    steps: (stack) => env.buffer.steps(env.id, stack),
    log: () => read(env.state, env.id, env.format),
    at: async (v) => stateAt(env.state, env.id, v, await read(env.state, env.id, env.format)),
    async agent(writes) {
      const before = await now(), receipt = await env.buffer.write(env.id, writes, { actor: 'agent', session: 's1', waitForLanding: false }), after = await now();
      // 新加的没给先后：照写的先后在最上面。没写到的层顶多挪了先后。
      const loose = writes.filter(({ op, path, data }) => op === 'set' && path.startsWith('layers/') && !before.has(path) && !data.place).map(({ path }) => path.slice(7)), order = layersOf(after).map(({ id }) => id);
      assert.deepEqual(order.slice(order.length - loose.length), loose, '没给先后的不在最上面');
      const moved = [...before].filter(([path, data]) => !writes.some((one) => one.path === path) && !equal(data, after.get(path)));
      for (const [path, data] of moved) assert.deepEqual({ ...after.get(path), place: data.place }, data, `${path} 没写到却变了`);
      if (moved.length > 0) placed.topped += 1;
      return receipt;
    },
    async adopt({ stack }, writes) {
      const { version, log } = await env.buffer.snapshot(env.id);
      const operation = `op-${serial += 1}`;
      return runtimeFor(env.buffer, env.state).commit(env.id, { session: 's1', stack, basis: { kind: 'artifact', version, log }, operation, proposal: 'p1', inputs: {}, writes },
        { comments: { exclusive: (_id, run) => run() }, proposals: { get: async () => ({ title: `面板 ${operation}`, session: 's1' }), adopted: async () => {} } });
    },
    restore: (tab, version) => env.buffer.restore(env.id, tab ? { version, actor: 'person', session: 's1', stack: tab.stack } : { version, actor: 'agent', session: 's1' }),
    async outside({ next }) {
      if (next() < 0.5) await env.buffer.flush(env.id);
      await outside(serial += 1);
      await env.buffer.snapshot(env.id, { checkDisk: true });
    },
    async restart() {
      await env.buffer.close();
      env.buffer = createBuffer({ host: env.host, state: env.state, writeDelayMs: 60_000, idleMs: 60_000, heartbeatMs: 60_000, watchDelayMs: 60_000 });
      await env.buffer.open({ session: 's1', path: env.path });
    },
  };
}

/**
 * 图片的动作里再混进裁剪：`moves` 是 imageMoves 给的那一套。框有挨着右边的、歪的、拉正的，在它那张图上都收得下；挨着右边的换到窄一点的底图上就落在外面了。
 */
export function cropMoves(moves) {
  const VALUES = {
    box: ({ int }, { w, h }) => [
      { at: [int(w - 16), int(h - 16)], size: [16 + int(60), 16 + int(60)], tilt: 0 }, { at: [w - 10, 2], size: [16 + int(20), h - 4], tilt: 0 },
      { at: [5, 5], size: [30, 20], tilt: (int(901) - 450) / 10 }, { at: [0, 0], size: [20, 20], tilt: int(4), quad: [[5, 3], [45, 5], [43, 33], [6, 34]] },
    ][int(4)],
    pose: ({ int }) => [{ turn: 1 }, { turn: 2 }, { turn: 3 }, { turn: int(4), mirror: true }][int(4)],
    pad: ({ int }) => [int(9), 0, int(9), 200_000 * int(2)],
    round: ({ int }) => 1 + int(100),
    size: ({ int, pick }) => ({ [pick(['w', 'h'])]: 1 + int(2000) }),
    fill: ({ pick }) => pick(['#ffffff', '#102030', 'blur']),
  };
  /** 换一两项，有时一项都不剩、有时把有的全去掉又放上别的。 */
  const setOf = (dice, documents, { loose = false } = {}) => {
    const { pick, next, int } = dice, now = Object.keys(documents.get('frame') ?? {}), set = {}, names = Object.keys(VALUES);
    if (now.length > 0 && next() < 0.35) for (const item of now) set[item] = null;
    for (let i = now.length > 0 && next() < 0.3 ? 0 : 1 + int(2); i > 0; i -= 1) {
      const item = pick(names);
      set[item] = !loose && next() < 0.15 ? null : VALUES[item](dice, documents.get('canvas'));
    }
    return Object.keys(set).length > 0 ? set : { round: null };
  };
  const kept = (set) => Object.fromEntries(Object.entries(set).filter(([, value]) => value !== null));
  /** 合并补丁里换整项：对象里原来有、现在没有的键要写明去掉。 */
  const patchOf = (set, now = {}) => Object.fromEntries(Object.entries(set).map(([item, value]) => [item,
    value && typeof value === 'object' && !Array.isArray(value) ? { ...Object.fromEntries(Object.keys(now[item] ?? {}).map((key) => [key, null])), ...value } : value]));
  return {
    person: (dice, documents) => (dice.next() < 0.45 ? { do: 'frame', set: setOf(dice, documents) } : moves.person(dice, documents)),
    agent(dice, documents) {
      const { next } = dice;
      if (next() < 0.5) return moves.agent(dice, documents);
      const now = documents.get('frame'), roll = next();
      const write = now && roll < 0.15 ? { op: 'delete', path: 'frame' } : roll < 0.4 ? { op: 'set', path: 'frame', data: roll < 0.2 ? {} : kept(setOf(dice, documents, { loose: true })) }
        : { op: 'update', path: 'frame', patch: patchOf(setOf(dice, documents), now) };
      return next() < 0.3 ? [...moves.agent(dice, documents), write] : [write];
    },
    adopt(dice, documents) {
      const now = documents.get('frame'), writes = moves.adopt(dice, documents), roll = dice.next();
      if (roll > 0.7) return writes;
      if (now && roll < 0.1) return [...writes, { op: 'delete', path: 'frame' }];
      return [...writes, !now && roll < 0.35 ? { op: 'set', path: 'frame', data: kept(setOf(dice, documents, { loose: true })) } : { op: 'update', path: 'frame', patch: patchOf(setOf(dice, documents), now) }];
    },
  };
}

/**
 * 图片的动作里再混进调色后加的几样：阴影、高光、鲜艳度、单独一种颜色。`moves` 是 imageMoves 给的那一套。
 * 写法有正的也有歪的：写 0、写 null、颜色少写几个数、三个都是 0；助手只改一种颜色里的一个数。每次挑的层、项少，好让几边撞在同一项上。
 */
export function toneMoves(moves) {
  const LATER = ['shadows', 'highlights'], COLOURS = ['greens', 'blues'];
  const tones = (documents) => [...documents].filter(([, data]) => data.adjust?.type === 'tone').map(([path]) => path.slice(7));
  const colour = ({ int, next }, whole) => Object.fromEntries(['hue', 'saturation', 'lightness'].filter(() => whole || next() < 0.6).map((key) => [key, next() < 0.35 ? 0 : int(61) - 30]));
  /** { 'adjust.shadows': 数, 'adjust.greens': 一整种 }，一到三项。`loose`：助手的写法。 */
  const setOf = (dice, loose) => {
    const { next, pick, int } = dice, set = {};
    for (let i = 1 + int(3); i > 0; i -= 1) {
      if (next() < 0.5) set[`adjust.${pick(LATER)}`] = next() < 0.35 ? pick([0, null]) : int(81) - 40;
      else set[`adjust.${pick(COLOURS)}`] = next() < 0.25 ? null : colour(dice, !loose && next() < 0.8);
    }
    return set;
  };
  /** 助手的合并补丁：一种颜色里可以只写一个数，也可以把一个数写成 null。 */
  const patchOf = (dice) => {
    const adjust = Object.fromEntries(Object.entries(setOf(dice, true)).map(([item, value]) => [item.slice(7), value]));
    for (const value of Object.values(adjust)) if (value && typeof value === 'object' && dice.next() < 0.2) value.hue = null;
    return { adjust };
  };
  return {
    person(dice, documents) {
      const layers = tones(documents);
      return layers.length > 0 && dice.next() < 0.55 ? { do: 'set', layer: dice.pick(layers), set: setOf(dice) } : moves.person(dice, documents);
    },
    agent(dice, documents) {
      const layers = tones(documents);
      return layers.length > 0 && dice.next() < 0.6 ? [{ op: 'update', path: `layers/${dice.pick(layers)}`, patch: patchOf(dice) }] : moves.agent(dice, documents);
    },
    adopt(dice, documents) {
      const layers = tones(documents);
      return layers.length > 0 && dice.next() < 0.7 ? [{ op: 'update', path: `layers/${dice.pick(layers)}`, patch: patchOf(dice) }] : moves.adopt(dice, documents);
    },
  };
}

/**
 * 图片的动作里再混进圈：点的、像素的互相换，反过来，只拨羽化、反过来，照片只露一块、回到整张。`moves` 是 imageMoves 给的那一套；`masks`：已经交上来的蒙版 [{ px, of }]。
 * 助手有时整份写（带着读来的 `about`），有时只给几样；字、小图也试着圈，一律不收。
 */
export function areaMoves(moves, masks, pictures) {
  const POINTS = [[[1, 1], [9, 1], [9, 9]], [[2, 2], [20, 2], [20, 30]], [[-5, 10], [70, 10], [70, 50], [-5, 50]]];
  const circled = (documents) => [...documents].filter(([, { kind }]) => ['adjust', 'photo', 'picture'].includes(kind)).map(([path, data]) => [path.slice(7), data]);
  /** 小图的圈：一半明写着圈自己，一半不写（就是照片）；偶尔写别的一层，该不收。人圈过的换一圈，圈着谁不换。 */
  const whose = ({ next, pick }, layer, { kind }, documents) => {
    if (kind !== 'picture') return {};
    const roll = next();
    if (roll < 0.05) return { about: [{ layer: pick([...documents.keys()].filter((path) => path.startsWith('layers/')))?.slice(7) }] };
    return roll < 0.55 ? { about: [{ layer }] } : {};
  };
  /** 多动几下带圈的小图：挪、改大小、换一份原料。洞跟不跟着走，看圈着谁。 */
  const stirred = ({ next, int, pick }, documents) => {
    const holed = [...documents].filter(([, { kind, area }]) => kind === 'picture' && area);
    if (holed.length === 0 || next() > 0.2) return null;
    return { layer: pick(holed)[0].slice(7), change: pick([{ at: [int(60), int(40)] }, { size: [3 + int(40), 3 + int(30)] }]), px: pick(pictures) };
  };
  /** 圈的形状。像素的一格一到三个点，可以伸到画外。 */
  const shape = ({ next, int, pick }) => {
    const extra = { feather: int(12), ...(next() < 0.3 ? { invert: true } : {}) };
    if (next() < 0.35) return { type: 'polygon', points: pick(POINTS), ...extra };
    const { px, of } = pick(masks), k = 1 + int(3);
    return { type: 'pixels', px, box: [(int(20) - 6) * k, (int(14) - 5) * k, of[0] * k, of[1] * k], ...extra };
  };
  const turned = ({ next, int, pick }) => (next() < 0.5 ? { 'area.feather': int(40) } : { 'area.invert': pick([true, false, null]) });
  /** 人的一下。调色层的整张圈一块、再拨一根，和别的几样混着来。 */
  const setOf = (dice, layer, data, documents) => {
    const { area, kind } = data, { next, int } = dice;
    if (area && next() < 0.45) return turned(dice);
    if (area && next() < 0.25) return { area: null };
    return { area: { ...shape(dice), ...whose(dice, layer, data, documents) }, ...(kind === 'picture' && next() < 0.3 ? { size: [3 + int(40), 3 + int(30)] } : {}) }; // 大小和圈一起改
  };
  const patchOf = (dice, layer, data, documents) => {
    const { area } = data;
    const { next, int, pick } = dice, roll = next();
    if (area && roll < 0.35) return { area: next() < 0.5 ? { feather: int(40) } : { invert: pick([true, null]) } };
    if (area && roll < 0.5) return { area: null };
    return { area: { ...shape(dice), ...whose(dice, layer, data, documents) } };
  };
  return {
    person(dice, documents) {
      const { next, pick } = dice, some = stirred(dice, documents), roll = next();
      if (some) return { do: 'set', layer: some.layer, set: some.change };
      if (roll > 0.55) return moves.person(dice, documents);
      const others = [...documents].filter(([, { kind }]) => kind === 'text');
      if (roll < 0.03 && others.length > 0) return { do: 'set', layer: pick(others)[0].slice(7), set: { area: shape(dice) } };
      const [layer, data] = pick(circled(documents));
      return { do: 'set', layer, set: setOf(dice, layer, data, documents) };
    },
    agent(dice, documents) {
      const { next, pick } = dice, some = stirred(dice, documents);
      if (some) return [{ op: 'update', path: `layers/${some.layer}`, patch: next() < 0.6 ? { px: some.px } : some.change }];
      if (next() > 0.5) return moves.agent(dice, documents);
      const [layer, data] = pick(circled(documents)), path = `layers/${layer}`;
      if (next() < 0.35) return [{ op: 'set', path, data: { ...data, area: { ...(data.area?.about && next() < 0.6 ? { about: data.area.about } : {}), ...shape(dice), ...whose(dice, layer, data, documents) } } }];
      return [{ op: 'update', path, patch: patchOf(dice, layer, data, documents) }];
    },
    adopt(dice, documents) {
      const { next, int } = dice, ringed = circled(documents).filter(([layer, { area }]) => area && layer !== 'photo');
      if (ringed.length === 0 || next() > 0.6) return moves.adopt(dice, documents);
      return ringed.filter(() => next() < 0.7).map(([layer]) => ({ op: 'update', path: `layers/${layer}`, patch: { area: next() < 0.5 ? { feather: int(40) } : { invert: next() < 0.5 ? true : null } } }));
    },
  };
}

/** 图片的动作。`pictures`：已经交上来的两张小图的编号。 */
export function imageMoves(pictures) {
  const IDS = ['a', 'b', 'c', 'd'];
  const TONE = { type: 'tone', light: 0, contrast: 0, warm: 0, saturation: 0 };
  const POINTS = [[[1, 1], [9, 1], [9, 9]], [[2, 2], [20, 2], [20, 30]]];
  const OF = [[6, 4], [3, 9]];
  const layerIds = (documents) => [...documents.keys()].filter((path) => path.startsWith('layers/') && path !== 'layers/photo').map((path) => path.slice(7));
  /** 放到哪一层上面：有先后一样的，多半挑它俩里下面的那一层；先后写到头的也是。 */
  const tiedOf = (documents) => layersOf(documents).filter(({ kind, place }, i, all) => kind !== 'photo' && (all[i + 1]?.place.ord === place.ord || place.ord.length === 400));
  const onto = ({ next, pick }, documents) => {
    const tied = tiedOf(documents);
    return pick(tied.length > 0 && next() < 0.7 ? tied : layersOf(documents)).id;
  };
  const spot = ({ int }) => [int(60), int(40)];
  const say = ({ pick }) => pick(['周末', '去哪儿玩', '一二三四五六七八九十', '好']);
  /** 新的一层，还没填该由模块填的。 */
  const fresh = (dice, person, documents) => {
    const { int, pick, next } = dice;
    const kind = pick(['text', 'text', 'picture', 'adjust', 'ring']);
    const t = say(dice);
    if (kind === 'text') return { kind, name: next() < 0.6 ? [...t].length > 9 ? `${[...t].slice(0, 8).join('')}…` : t : '标题', at: spot(dice), text: { t, size: 8 + int(20), weight: 500, color: '#ffffff', align: 'left', line: 1.3 } };
    if (kind === 'picture') {
      const which = int(2);
      return { kind, name: '小图', px: pictures[which], ...(person ? { fit: [int(9), int(9), 1 + int(30), 1 + int(30)] } : { of: OF[which], at: spot(dice), size: [1 + int(30), 1 + int(30)] }) };
    }
    const about = layerIds(documents).filter((id) => documents.get(`layers/${id}`).kind !== 'adjust' && next() < 0.5).map((layer) => ({ layer }));
    return { kind: 'adjust', name: '调色', adjust: TONE, ...(kind === 'ring' ? { area: { type: 'polygon', points: pick(POINTS), feather: int(9), ...(person || about.length === 0 ? {} : { about }) } } : {}) };
  };
  const change = (dice, data) => {
    const { int, pick, next } = dice;
    const ways = {
      text: { at: () => spot(dice), 'text.t': () => say(dice), 'text.size': () => 8 + int(20), 'text.color': () => pick(['#ff0000', '#00ff00']), glow: () => (next() < 0.4 ? null : { color: '#000000', blur: int(9), opacity: 0.5, dx: 0, dy: 0 }) },
      picture: { at: () => spot(dice), size: () => [1 + int(30), 1 + int(30)], opacity: () => (next() < 0.3 ? null : pick([0.2, 0.7])) },
      adjust: { opacity: () => (next() < 0.3 ? null : pick([0.2, 0.7])), 'adjust.light': () => int(50), 'adjust.warm': () => int(50), ...(data.area ? { 'area.feather': () => int(40) } : {}) },
    }[data.kind];
    const names = Object.keys(ways).filter(() => next() < 0.4);
    return Object.fromEntries((names.length > 0 ? names : [Object.keys(ways)[0]]).map((name) => [name, ways[name]()]));
  };
  const patchOf = (set) => {
    const patch = {};
    for (const [item, value] of Object.entries(set)) {
      const [name, key] = item.split('.');
      if (key === undefined) patch[name] = value;
      else (patch[name] ??= {})[key] = value;
    }
    return patch;
  };
  return {
    person(dice, documents) {
      const { pick, next } = dice;
      const ids = layerIds(documents);
      const free = IDS.filter((id) => !ids.includes(id));
      if (free.length > 0 && (ids.length === 0 || next() < 0.3)) return { do: 'add', layer: pick(free), data: fresh(dice, true, documents), ...(next() < 0.4 ? { after: onto(dice, documents) } : {}) };
      if (next() < 0.1) return { do: 'hide', layer: 'photo', hidden: next() < 0.5 };
      const tied = tiedOf(documents).map(({ id }) => id), after = pick(tied.length > 0 ? tied : ids), third = ids.filter((id) => id !== after);
      if (tied.length > 0 && ids.length > 2 && next() < 0.6) return { do: 'order', layer: pick(third), after };
      const layer = pick(ids);
      return pick([
        () => ({ do: 'move', layer, to: spot(dice) }), () => ({ do: 'order', layer, after: onto(dice, documents) }),
        () => ({ do: 'hide', layer, hidden: next() < 0.6 }), () => ({ do: 'remove', layer }),
        ...Array(3).fill(() => ({ do: 'set', layer, set: change(dice, documents.get(`layers/${layer}`)) })),
      ])();
    },
    agent(dice, documents) {
      const { next, pick } = dice;
      const writes = [];
      for (const id of IDS.filter(() => next() < 0.35)) {
        const now = documents.get(`layers/${id}`);
        const path = `layers/${id}`;
        const others = layerIds(documents).filter((one) => one !== id), alike = () => { // 先后写成和别的层一样、只差最后一位、顶到头、小得前面全是 0
          const { ord } = documents.get(`layers/${pick(others)}`).place;
          return pick([ord, ord, ord, `${ord.padEnd(399, '0').slice(0, 399)}${1 + dice.int(9)}`, '9'.repeat(400), '9'.repeat(400), `${'0'.repeat(399)}1`]);
        };
        if (!now) writes.push({ op: 'set', path, data: { ...fresh(dice, false, documents), ...(others.length > 0 && next() < 0.4 ? { place: { in: null, ord: alike() } } : {}) } });
        else if (next() < 0.25) writes.push({ op: 'delete', path });
        else if (next() < 0.1) writes.push({ op: 'update', path, patch: { locked: now.locked ? null : true } });
        else if (others.length > 0 && next() < 0.3) writes.push({ op: 'update', path, patch: { place: { ord: alike() } } });
        else writes.push({ op: 'update', path, patch: patchOf(change(dice, now)) });
      }
      return writes;
    },
    adopt: (dice, documents) => layerIds(documents).filter(() => dice.next() < 0.6).map((id) => ({ op: 'update', path: `layers/${id}`, patch: patchOf(change(dice, documents.get(`layers/${id}`))) })),
  };
}
